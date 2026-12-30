// Feriados nacionais, estaduais e municipais no cálculo dos prazos.
import test from 'node:test';
import assert from 'node:assert/strict';

import { criarCalendario, incluirLista, juntarRegionais, lerListaFeriados, nomeNacional } from '../src/core/feriados.js';
import { DEFAULT_PRAZOS_UF, parsePrazosSheets } from '../src/core/prazosUf.js';
import { buildXlsx } from '../src/core/xlsxWriter.js';
import { readWorkbookSheets } from '../src/core/xlsxReader.js';
import { GTPLAN_COLUMNS } from '../src/core/csv.js';
import { MotiveResolver } from '../src/core/motiveResolver.js';
import { buildDeParaIndex, buildHospitalIndex, indexTotvsWorkbook, processFollowUpBatch } from '../src/core/ruleEngine.js';
import { createDefaultConfig } from '../src/storage/repository.js';
import { SYNCED_SETTING_KEYS } from '../src/storage/cloudRepository.js';

const f = (data, uf, cidade = '', nome = '') => ({ data, uf, cidade, nome });

test('feriados: cada lugar enxerga os nacionais, os do estado e os da cidade', () => {
  const cal = criarCalendario(['2026-12-25'], [f('2026-07-09', 'SP'), f('2026-01-25', 'SP', 'SAO PAULO'), f('2026-04-23', 'RJ')]);
  assert.deepEqual([...cal.para({ uf: 'sp', cidade: 'São Paulo - SP' })].sort(), ['2026-01-25', '2026-07-09', '2026-12-25']);
  assert.deepEqual([...cal.para({ uf: 'SP', cidade: 'SANTOS' })].sort(), ['2026-07-09', '2026-12-25']);
  assert.deepEqual([...cal.para({ uf: 'SP' })].sort(), ['2026-07-09', '2026-12-25'], 'sem cidade: só o estadual');
  assert.deepEqual([...cal.para(null)], ['2026-12-25']);
});

test('feriados: a mesma data vale em vários lugares, sem repetir', () => {
  const lista = juntarRegionais([f('2026-12-08', 'MG', 'BELO HORIZONTE')], [f('2026-12-08', 'mg', 'Belo Horizonte'), f('2026-12-08', 'AM')]);
  assert.equal(lista.length, 2);
});

test('feriados: reconhece os nacionais de lei, inclusive a Sexta-feira Santa', () => {
  assert.equal(nomeNacional('2026-04-03'), 'Sexta-feira Santa');
  assert.equal(nomeNacional('2027-03-26'), 'Sexta-feira Santa');
  assert.equal(nomeNacional('2026-11-20'), 'Consciência Negra');
  assert.equal(nomeNacional('2026-07-09'), '');
});

test('feriados: as chaves novas vêm vazias e vão para a nuvem', () => {
  const cfg = createDefaultConfig({});
  assert.deepEqual([cfg.feriadosRegionais, cfg.localFaturamento], [[], null]);
  for (const k of ['feriadosRegionais', 'localFaturamento']) assert.ok(SYNCED_SETTING_KEYS.includes(k));
});

test('feriados: lista colada do Excel', () => {
  const lido = lerListaFeriados([
    'Data\tEsfera\tUF\tCidade/Abrangência\tNome do Feriado',
    '21/04/2027\tNacional\tBR\tBrasil\tTiradentes',
    '21/04/2027\tDistrital\tDF\tBrasília\tAniversário de Brasília',
    '30/11/2027\tDistrital\tDF\tBrasília\tDia do Evangélico',
    '09/07/2027\tEstadual\tSP\tSão Paulo\tRevolução',
    '08/12/2027\tMunicipal\tMA\tSão Luís\tConceição',
    '08/12/2027\tMunicipal\tMA\tSão Luís\tConceição', ''
  ].join('\r\n'));
  assert.deepEqual(lido.erros, []);
  const r = incluirLista({ holidays: ['2027-01-01'], feriadosRegionais: [f('2027-07-09', 'SP')] }, lido);
  assert.deepEqual(r.holidays, ['2027-01-01', '2027-04-21']);
  assert.deepEqual(r.novos, { nacional: 1, estadual: 1, municipal: 1 });
  assert.equal(r.ignorados, 3, 'DF em data nacional, SP já cadastrado e São Luís repetido');
  assert.deepEqual(r.feriadosRegionais.map((x) => `${x.uf}|${x.cidade}`), ['SP|', 'DF|', 'MA|SÃO LUÍS']);
});

test('feriados: lista colada sem cabeçalho e com erros', () => {
  assert.deepEqual(lerListaFeriados('25/01/2027;Municipal;SP;São Paulo;Aniversário').regionais, [f('2027-01-25', 'SP', 'SÃO PAULO', 'Aniversário')]);
  const { erros } = lerListaFeriados('32/01/2027\tNacional\n01/02/2027\tMunicipal\tSP\n01/02/2027\tEstadual\tXX\n01/02/2027\tOutro\tSP');
  assert.equal(erros.length, 4);
  assert.match(erros[0], /linha 1/);
});

test('feriados: planilha com UF e Cidade ao lado da data', async () => {
  const ler = async (rows) => parsePrazosSheets(await readWorkbookSheets(buildXlsx({
    sheetName: 'P',
    columns: ['UF', 'Capital', 'Dias úteis capital', 'Dias úteis interior', 'Feriados', 'Nome', 'UF', 'Cidade'].map((header) => ({ header })),
    rows
  })));
  const ok = await ler([
    ['SP', 'SAO PAULO', '1', '3', '25/12/2026', 'Natal', '', ''],
    ['', '', '', '', '09/07/2026', 'Revolução', 'SP', ''],
    ['', '', '', '', '25/01/2027', 'Aniversário', 'sp', 'São Paulo']
  ]);
  assert.deepEqual(ok.erros, []);
  assert.deepEqual(ok.feriados, ['2026-12-25']);
  assert.deepEqual(ok.feriadosRegionais, [f('2026-07-09', 'SP', '', 'Revolução'), f('2027-01-25', 'SP', 'SÃO PAULO', 'Aniversário')]);
  const ruim = await ler([['SP', 'SAO PAULO', '1', '3', '09/07/2026', '', 'XX', ''], ['', '', '', '', '10/07/2026', '', '', 'Santos']]);
  assert.equal(ruim.erros.length, 2);
});

// 15/12/2026 é terça. PR interior = 5 dias úteis, capital = 2.
const processar = (extra, comNf = true) => {
  const pedidos = [['1001', '1', 'MARINGA - PR'], ['1002', '2', 'CURITIBA - PR'], ['1003', '3', ''], ['1004', '4', 'SANTOS - SP']];
  const totvsIdx = indexTotvsWorkbook({
    'Dados Simplificados': pedidos.map(([Pedido, Loja, cid]) => ({
      Pedido, Cliente: '1', Loja, Produto: '005953', 'Descr.Produt': 'SONDA', 'Saldo Disp.': '100', 'Emissao NF': comNf ? '15/12/2026' : '',
      'Nota Fiscal': comNf ? `00${Pedido}` : '', Estado: cid.endsWith('SP') ? 'SP' : 'PR', OC: Pedido, 'Valor Unit': '1', 'Qntd Embalagem': '1'
    })),
    Bimestre: pedidos.filter((p) => p[2]).map(([Pedido, Loja, Cidade]) => ({ Pedido, Produto: '005953', Cliente: '1', Loja, 'Nota Fiscal': comNf ? `00${Pedido}` : '', Cidade }))
  });
  return processFollowUpBatch(pedidos.map(([oc], i) => ({
    rowIndex: i + 1,
    raw: { ...Object.fromEntries(GTPLAN_COLUMNS.map((c) => [c, ''])), 'Núm. OC': oc, 'Cód. Item': 'A', 'Qtd. Pendente': '1', 'Val. Unit.': '1' }
  })), {
    totvsIdx,
    prazosUF: DEFAULT_PRAZOS_UF,
    deParaIdx: buildDeParaIndex([{ codItem: 'A', descItem: 'A', codCBS: '005953', mult: 1 }]),
    hospitalIdx: buildHospitalIndex([]),
    motiveResolver: new MotiveResolver({ motivos: [], motiveSlugMap: [] }),
    now: new Date(2026, 11, 15),
    ...extra
  });
};
const datas = (rows) => rows.map((r) => r.output['Nova Prev. Entrega'].slice(0, 5));

test('motor: estadual só muda o estado e municipal só muda a cidade', () => {
  assert.deepEqual(datas(processar({})), ['22/12', '17/12', '22/12', '18/12']);
  assert.deepEqual(datas(processar({ holidays: ['2026-12-16'] })), ['23/12', '18/12', '23/12', '21/12']);
  assert.deepEqual(datas(processar({ feriadosRegionais: [f('2026-12-16', 'PR')] })), ['23/12', '18/12', '23/12', '18/12']);

  const municipal = processar({ feriadosRegionais: [f('2026-12-16', 'PR', 'Maringá', 'Aniversário')] });
  assert.deepEqual(datas(municipal), ['23/12', '17/12', '22/12', '18/12']);
  assert.deepEqual(municipal[0].meta.prazo.feriados, ['16/12 Aniversário (Maringá/PR)']);
  assert.deepEqual(municipal[1].meta.prazo.feriados, []);
  assert.match(municipal[2].meta.prazo.feriados[0], /cidade não informada/);
});

test('motor: data nacional e regional ao mesmo tempo conta uma vez só', () => {
  const r = processar({ holidays: ['2026-12-16'], feriadosRegionais: [f('2026-12-16', 'PR')] });
  assert.deepEqual(datas(r), ['23/12', '18/12', '23/12', '21/12']);
  assert.deepEqual(r[0].meta.prazo.feriados, []);
});

test('motor: os dias para faturar seguem o local de faturamento, não o destino', () => {
  // Sem NF: 1 dia para faturar (16/12) + entrega
  const feriadosRegionais = [f('2026-12-16', 'SP')];
  assert.deepEqual(datas(processar({}, false)), ['23/12', '18/12', '23/12', '21/12']);
  assert.deepEqual(datas(processar({ feriadosRegionais }, false)), ['23/12', '18/12', '23/12', '21/12']);
  const comLocal = processar({ feriadosRegionais, localFaturamento: { uf: 'SP', cidade: '' } }, false);
  assert.deepEqual(datas(comLocal), ['24/12', '21/12', '24/12', '22/12']);
  assert.deepEqual(comLocal[0].meta.prazo.feriados, ['16/12 SP']);
});
