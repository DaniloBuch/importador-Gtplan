// Prazo por estado (capital/interior) para clientes fora da aba Hospitais.
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_PRAZOS_UF, UFS, parsePrazosSheets, resolvePrazoUf } from '../src/core/prazosUf.js';
import { buildXlsx } from '../src/core/xlsxWriter.js';
import { readWorkbookSheets } from '../src/core/xlsxReader.js';
import { GTPLAN_COLUMNS } from '../src/core/csv.js';
import { MotiveResolver } from '../src/core/motiveResolver.js';
import { buildDeParaIndex, buildHospitalIndex, indexTotvsWorkbook, processFollowUpBatch } from '../src/core/ruleEngine.js';
import { createDefaultConfig } from '../src/storage/repository.js';
import { SYNCED_SETTING_KEYS } from '../src/storage/cloudRepository.js';

const prazo = (uf, cidade, transportadora) => resolvePrazoUf(DEFAULT_PRAZOS_UF, { uf, cidade, transportadora });

test('prazos: os 27 estados vêm de fábrica e vão para a nuvem', () => {
  assert.deepEqual(Object.keys(DEFAULT_PRAZOS_UF.ufs).sort(), [...UFS].sort());
  assert.deepEqual(createDefaultConfig({}).prazosUF, DEFAULT_PRAZOS_UF);
  assert.ok(SYNCED_SETTING_KEYS.includes('prazosUF'));
});

test('prazos: capital pela cidade ou pela transportadora; o resto é interior', () => {
  assert.deepEqual(prazo('PR', 'Curitiba - PR'), { dias: 2, local: 'capital', motivo: 'cidade' });
  assert.deepEqual(prazo('PR', 'MARINGA - PR'), { dias: 5, local: 'interior', motivo: 'cidade' });
  assert.equal(prazo('SP', 'SÃO PAULO - SP').dias, 1);
  assert.deepEqual(prazo('SP', 'SANTOS - SP', 'MEDICALOG LOGISTICA INTEGRADA LTDA'), { dias: 1, local: 'capital', motivo: 'transportadora' });
  assert.equal(prazo('SP', 'SANTOS - SP', 'ATIVA').dias, 3);
  assert.deepEqual(prazo('MG', ''), { dias: 6, local: 'interior', motivo: 'sem_cidade' });
  assert.equal(prazo('XX', 'X'), null);
  assert.equal(resolvePrazoUf(null, { uf: 'SP' }), null);
});

const planilha = (linhas) => readWorkbookSheets(buildXlsx({
  sheetName: 'Planilha1',
  columns: ['UF', 'Capital (cidade)', 'Dias úteis capital', 'Dias úteis interior', 'Transportadora (tabela)', '', 'Ajustes', '', '', 'Feriados', 'Nome'].map((header) => ({ header })),
  rows: linhas
}));

test('prazos: lê a tabela, as transportadoras e os feriados da planilha', async () => {
  const lido = parsePrazosSheets(await planilha([
    ['MG', 'Belo Horizonte', '2', '6', 'PAJUÇARA', '', 'Transportadoras que contam como capital', '', '', '46381', 'Natal'],
    ['SP', 'SAO PAULO', '1', '3', 'ATIVA', '', 'MEDICALOG', '', '', '25/12/2026', 'Natal'],
    ['', '', '', '', '', '', '', 'Prazo interno para faturar pedido SLA (dias úteis)', '2', '46388', 'Confraternização']
  ]));
  assert.deepEqual(lido.erros, []);
  assert.deepEqual(lido.ufs.MG, { capital: 'BELO HORIZONTE', diasCapital: 2, diasInterior: 6, transportadora: 'PAJUÇARA' });
  assert.deepEqual(lido.transportadorasCapital, ['MEDICALOG']);
  assert.equal(lido.diasFaturar, 2);
  assert.deepEqual(lido.feriados, ['2026-12-25', '2027-01-01']);
});

test('prazos: linhas inválidas são apontadas com o número da linha', async () => {
  const { erros } = parsePrazosSheets(await planilha([
    ['MG', 'BH', '2', 'seis'], ['ZZ', 'X', '1', '1'], ['SP', 'SAO PAULO', '1', '3'], ['SP', 'SAO PAULO', '1', '3']
  ]));
  assert.equal(erros.length, 3);
  assert.match(erros[0], /linha 2: MG com dias/);
  assert.deepEqual(parsePrazosSheets({ Outra: [{ excelRowNum: 1, cells: ['A'] }] }).ufs, {});
});

test('motor: Hospitais vence o estado, a tabela vence a aba leadtime e a exceção do cliente vence tudo', () => {
  const ds = (Pedido, Loja, Estado, Produto = '005953') => ({
    Pedido, Cliente: '000001', Loja, Produto, 'Descr.Produt': 'SONDA', 'Saldo Disp.': '100', 'Emissao NF': '14/12/2026',
    'Nota Fiscal': `00${Pedido}`, Estado, OC: Pedido, 'Valor Unit': '1', 'Qntd Embalagem': '1'
  });
  const totvsIdx = indexTotvsWorkbook({
    'Dados Simplificados': [ds('1001', '0001', 'PR'), ds('1002', '0002', 'PR'), ds('1003', '0001', 'PR', '005954')],
    Bimestre: [{ Pedido: '1001', Produto: '005953', Cliente: '000001', Loja: '0001', 'Nota Fiscal': '001001', Cidade: 'MARINGA - PR', Transportadora: '268 MINUANO' }],
    leadtime: [{ Estado: 'PR', SLA: '2' }]
  });
  const rows = [['1001', '005953'], ['1002', '005953'], ['1003', '005954']].map(([oc, cbs], i) => {
    const raw = Object.fromEntries(GTPLAN_COLUMNS.map((c) => [c, '']));
    Object.assign(raw, { 'Cód. Cliente': 'T1', 'Núm. OC': oc, 'Cód. Item': cbs, 'Qtd. Pendente': '1', 'Val. Unit.': '1', 'Dt. OC': '10/12/2026' });
    return { rowIndex: i + 1, raw };
  });
  const run = (extra) => processFollowUpBatch(rows, {
    totvsIdx,
    deParaIdx: buildDeParaIndex(['005953', '005954'].map((c) => ({ codItem: c, descItem: c, codCBS: c, mult: 1 }))),
    hospitalIdx: buildHospitalIndex([{ estab: 'H', codCliente: '1', loja: '2', uf: 'PR', sla: 4 }]),
    motiveResolver: new MotiveResolver({ motivos: [], motiveSlugMap: [] }),
    now: new Date(2026, 11, 15),
    ...extra
  });

  const com = run({ prazosUF: DEFAULT_PRAZOS_UF });
  assert.deepEqual(com.map((r) => r.meta.prazo.dias), [5, 4, 5], 'a 3ª linha usa a cidade da mesma loja');
  assert.equal(com[0].output['Nova Prev. Entrega'], '21/12/2026');
  assert.match(com[0].meta.prazo.origem, /PR interior \(MARINGA/);
  assert.deepEqual(run({}).map((r) => r.meta.prazo.dias), [2, 4, 2]);
  assert.equal(run({ prazosUF: DEFAULT_PRAZOS_UF, clientRules: { byClient: { T1: { slaOverride: 9 } } } })[0].meta.prazo.dias, 9);
});

test('motor: pedido sem NF soma o prazo para faturar; com NF não', () => {
  const ds = (Pedido, nf) => ({
    Pedido, Cliente: '1', Loja: '1', Produto: '005953', 'Descr.Produt': 'SONDA', 'Saldo Disp.': '100', 'Emissao NF': nf ? '15/12/2026' : '',
    'Nota Fiscal': nf, Estado: 'DF', OC: Pedido, 'Valor Unit': '1', 'Qntd Embalagem': '1'
  });
  const totvsIdx = indexTotvsWorkbook({ 'Dados Simplificados': [ds('1001', ''), ds('1002', '001002')] });
  const rows = ['1001', '1002'].map((oc, i) => ({
    rowIndex: i + 1,
    raw: { ...Object.fromEntries(GTPLAN_COLUMNS.map((c) => [c, ''])), 'Núm. OC': oc, 'Cód. Item': 'A', 'Qtd. Pendente': '1', 'Val. Unit.': '1' }
  }));
  const prev = (prazosUF) => processFollowUpBatch(rows, {
    totvsIdx,
    prazosUF,
    deParaIdx: buildDeParaIndex([{ codItem: 'A', descItem: 'A', codCBS: '005953', mult: 1 }]),
    hospitalIdx: buildHospitalIndex([]),
    motiveResolver: new MotiveResolver({ motivos: [], motiveSlugMap: [] }),
    holidays: ['2026-12-21'],
    now: new Date(2026, 11, 15)
  }).map((r) => r.output['Nova Prev. Entrega']);
  // DF = 5 dias úteis; 15/12 é terça e 21/12 está como feriado
  assert.deepEqual(prev(DEFAULT_PRAZOS_UF), ['24/12/2026', '23/12/2026']);
  assert.deepEqual(prev({ ...DEFAULT_PRAZOS_UF, diasFaturar: 0 }), ['23/12/2026', '23/12/2026']);
});
