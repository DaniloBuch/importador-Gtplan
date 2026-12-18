// Rastreio da transportadora e situação do pedido (aba "Bimestre" do bimestreamil.xlsx).
import test from 'node:test';
import assert from 'node:assert/strict';

import { SEED_DATA } from '../src/data/seedData.js';
import { GTPLAN_COLUMNS } from '../src/core/csv.js';
import { formatBRDate, parseBRDate } from '../src/core/dates.js';
import { MotiveResolver, inferSlugFromObservationText } from '../src/core/motiveResolver.js';
import { readWorkbookSheets } from '../src/core/xlsxReader.js';
import {
  TOTVS_SHEET_NAMES,
  buildDeParaIndex,
  buildHospitalIndex,
  classifyCarrierStatus,
  indexTotvsWorkbook,
  parseRupturaDate,
  processFollowUpBatch,
  totvsSheetsToObjects
} from '../src/core/ruleEngine.js';

test('transportadora: classifica os status vistos na planilha', () => {
  const d = parseBRDate('17/12/2026');
  const cases = [
    ['Entrega realizada', { entregueEm: d }, 'entregue'],
    ['Entrega/Coleta Realizada Normalmente - recebido por Nao identificado', { entregueEm: d }, 'entregue'],
    ['MERCADORIA ENTREGUE (01)', {}, 'entregue'],
    ['ANEXADO COMPROVANTE DE ENTREGA COMPLEMENTAR (01)', {}, 'entregue'],
    ['Mercadoria entregue em 17/12/2026 13:31 - Recebido por: JANA', {}, 'entregue'],
    ['INFORMACOES (97)', { entregueEm: d }, 'entregue'],
    ['Entrega/Coleta com restrição ou parcial - recebido por Nao identificado', { entregueEm: d }, 'ressalva'],
    ['ENTREGA REALIZADA COM RESSALVA (81)', {}, 'ressalva'],
    // Quick preenche "Entregue Em" na recusa: a recusa vence
    ['Cliente se recusou a receber', { entregueEm: d }, 'recusa'],
    ['MERCAD EM DEVOLUCAO EM OUTRA OPERACAO (36)', {}, 'devolucao'],
    ['REMETENTE RECUSA RECEBER DEVOLUCAO (36)', {}, 'devolucao'],
    ['PEDIDO CANCELADO (67)', {}, 'ocorrencia'],
    ['Ainda não entregue', { previsao: d }, 'em_transito'],
    ['Chegada na cidade ou filial do despacho', {}, 'em_transito'],
    ['SAIDA PARA ENTREGA (86)', {}, 'em_transito'],
    ['DOCUMENTO DE TRANSPORTE EMITIDO (45)', {}, 'em_transito'],
    ['Emissão de CTe', {}, 'em_transito'],
    ['Conferida no descarregamento', { previsao: d }, 'em_transito'],
    ['Sem NF para rastrear', {}, 'sem_info'],
    ['Falha na consulta (abra o portal)', {}, 'sem_info'],
    ['Sem ocorrências no SSW', {}, 'sem_info'],
    ['Não localizada na Quick', {}, 'sem_info'],
    ['Transportadora não mapeada', {}, 'sem_info'],
    // A consulta devolveu outra NF: não é desta, mesmo com a palavra "devolveu"
    ['CONFERIR: SSW devolveu a NF 1815625', {}, 'sem_info'],
    ['', {}, 'sem_info']
  ];
  for (const [status, opts, expected] of cases) {
    assert.equal(classifyCarrierStatus(status, opts), expected, status);
  }
});

test('ruptura: lê "23/dez", "05/01" e "Previsto 17/12" e vira o ano quando preciso', () => {
  const today = parseBRDate('18/12/2026');
  assert.equal(formatBRDate(parseRupturaDate('23/dez', today)), '23/12/2026');
  assert.equal(formatBRDate(parseRupturaDate('01/jan', today)), '01/01/2027');
  assert.equal(formatBRDate(parseRupturaDate('05/01', today)), '05/01/2027');
  assert.equal(formatBRDate(parseRupturaDate('Previsto 17/12 ', today)), '17/12/2026');
  assert.equal(parseRupturaDate('', today), null);
  assert.equal(parseRupturaDate('sem previsão', today), null);
});

test('motivos: intenções novas resolvem pelo mapa padrão e pelo texto da observação', () => {
  const motivos = [
    ['90001', '1. Fornecedor: Entrega no prazo'],
    ['90002', '2. Fornecedor: Atraso na entrega'],
    ['90011', '11. Fornecedor: Entrega parcial'],
    ['90012', '12. Unidade: Recusa no recebimento'],
    ['90013', '13. Fornecedor: Recusa por endereco divergente']
  ].map(([codigo, desc]) => ({ codCliente: 'T1', cliente: 'Teste', codigo, desc }));
  const resolver = new MotiveResolver({ motivos, motiveSlugMap: SEED_DATA.motiveSlugMap });
  assert.deepEqual(
    ['desc_entrega_parcial', 'desc_recusa', 'desc_transportadora'].map((s) => {
      const r = resolver.resolve('T1', s);
      return [r.codigo, r.confidence];
    }),
    [['90011', 'exact'], ['90012', 'exact'], ['90002', 'exact']]
  );

  assert.equal(inferSlugFromObservationText('18/12: Entrega parcial em 10/12, sob NF 1. Saldo restante em falta'), 'desc_entrega_parcial');
  assert.equal(inferSlugFromObservationText('18/12: Entrega recusada no recebimento em 16/12, NF 1'), 'desc_recusa');
  assert.equal(inferSlugFromObservationText('18/12: NF 1 em devolucao pela transportadora'), 'desc_recusa');
  assert.equal(inferSlugFromObservationText('18/12: Em transito com atraso na transportadora, entrega prevista para 21/12'), 'desc_transportadora');
  // Frase antiga de recusa comercial continua sendo cancelamento
  assert.equal(inferSlugFromObservationText('O pedido foi recusado, conforme acordado com o planejamento'), 'desc_cancelado');
});

// ---------------------------------------------------------------------------------------------
// Cenários do motor com a aba Bimestre. Hoje = sexta 18/12/2026; SP = 1 dia útil de SLA.

const NOW = new Date(2026, 11, 18, 10, 0);

function dsRow({ pedido, oc, nf = '', emissao = '', saldo = '10', bloq = '10', ruptura = '' }) {
  return {
    Pedido: pedido,
    Cliente: '000001',
    Loja: '0001',
    Produto: '005953',
    'Descr.Produt': 'SONDA URETRAL N 06 MARK MED (10)',
    'Saldo Disp.': saldo,
    'Bloq.Estoque': bloq,
    'Emissao NF': emissao,
    'Nota Fiscal': nf,
    'Data Entrega': '',
    'Msg. Nota': oc,
    Estado: 'SP',
    OC: oc,
    'Valor Unit': '0,59',
    'Qntd Embalagem': '1',
    Ruptura: ruptura
  };
}

function bimRow({ pedido, nf = '', situacao = 'Faturado', status = '', previsao = '', entregueEm = '', ultima = '' }) {
  return {
    Pedido: pedido,
    Produto: '005953',
    'Nota Fiscal': nf,
    Transportadora: '314 MEDICALOG LOGISTICA INTEGRADA LTDA',
    Situação: situacao,
    'Status Transportadora': status,
    'Última Ocorrência': ultima,
    'Previsão Entrega': previsao,
    'Entregue Em': entregueEm,
    Rastreio: 'Abrir',
    Comprovante: '',
    __links: { Rastreio: `https://rastreio.example/${nf}` }
  };
}

function runScenarios(scenarios) {
  const totvsIdx = indexTotvsWorkbook({
    'Dados Simplificados': scenarios.map((s) => dsRow(s.ds)),
    Bimestre: scenarios.filter((s) => s.bim).map((s) => bimRow(s.bim)),
    AjusteRemessa: [],
    SemContrato: [],
    LojasNoGtplan: [],
    leadtime: [{ Estado: 'SP', SLA: '1' }]
  });
  const motivos = [
    ['90001', '1. Fornecedor: Entrega no prazo'],
    ['90002', '2. Fornecedor: Atraso na entrega'],
    ['90009', '9. FUP: Pedido Cancelado'],
    ['90011', '11. Fornecedor: Entrega parcial'],
    ['90012', '12. Unidade: Recusa no recebimento'],
    ['90020', 'Fornecedor: Pedido faturado']
  ].map(([codigo, desc]) => ({ codCliente: 'T1', cliente: 'Teste', codigo, desc }));
  const rows = scenarios.map((s, i) => {
    const raw = {};
    for (const col of GTPLAN_COLUMNS) raw[col] = '';
    Object.assign(raw, {
      'Cód. Cliente': 'T1',
      Cliente: 'Teste',
      'Núm. OC': s.ds.oc,
      'Cód. Item': 'IT1',
      'Desc. Item': 'sonda uretral 06',
      'Val. Unit.': '0.59',
      'Qtd. Total': '10',
      'Qtd. Pendente': '10',
      'Dt. OC': '01/12/2026',
      'Dt. Entrega Original': '20/12/2026',
      'Prev. Entrega Atual': '20/12/2026',
      ...(s.raw || {})
    });
    return { rowIndex: i + 1, raw };
  });
  return processFollowUpBatch(rows, {
    totvsIdx,
    deParaIdx: buildDeParaIndex([{ codItem: 'IT1', descItem: 'sonda uretral 06', codCBS: '005953', mult: 1 }]),
    hospitalIdx: buildHospitalIndex([]),
    motiveResolver: new MotiveResolver({ motivos, motiveSlugMap: SEED_DATA.motiveSlugMap }),
    holidays: [],
    now: NOW
  });
}

const pick = (r) => ({
  slug: r.meta.slug,
  obs: r.output['Observação'],
  prev: r.output['Nova Prev. Entrega'],
  alertas: r.meta.alertas.map((a) => a.tipo)
});

test('motor: entrega confirmada usa a data real; em trânsito usa a previsão da transportadora', () => {
  const [entregue, transito, ressalva] = runScenarios([
    {
      ds: { pedido: 'A1', oc: 'OC1', nf: '000001001', emissao: '15/12/2026' },
      bim: { pedido: 'A1', nf: '000001001', status: 'Entrega realizada', previsao: '16/12/2026', entregueEm: '46373.55' }
    },
    {
      ds: { pedido: 'A2', oc: 'OC2', nf: '000001002', emissao: '17/12/2026' },
      bim: { pedido: 'A2', nf: '000001002', status: 'Chegada na cidade ou filial do despacho', previsao: '22/12/2026' }
    },
    {
      ds: { pedido: 'A3', oc: 'OC3', nf: '000001003', emissao: '14/12/2026' },
      bim: { pedido: 'A3', nf: '000001003', status: 'ENTREGA REALIZADA COM RESSALVA (81)', previsao: '15/12/2026', ultima: '15/12/2026' }
    }
  ]);

  assert.deepEqual(pick(entregue), {
    slug: 'desc_entregue',
    obs: '18/12: Entregue em 17/12, sob NF 000001001',
    prev: '17/12/2026',
    alertas: []
  });
  assert.equal(entregue.output['Motivo'], '90001'); // mapa da aba Parametros: entregue -> "1. Entrega no prazo"
  assert.equal(entregue.meta.logistica.rastreioUrl, 'https://rastreio.example/000001001');
  assert.equal(entregue.meta.logistica.transportadora, 'MEDICALOG LOGISTICA INTEGRADA LTDA');

  assert.deepEqual(pick(transito), {
    slug: 'desc_faturado',
    obs: '18/12: Entrega prevista para 22/12',
    prev: '22/12/2026',
    alertas: []
  });

  assert.deepEqual(pick(ressalva), {
    slug: 'desc_entregue',
    obs: '18/12: Entregue com ressalva em 15/12, sob NF 000001003',
    prev: '15/12/2026',
    alertas: ['ressalva']
  });
});

test('motor: previsão vencida há poucos dias é atraso; há muitos dias é status parado (conferir)', () => {
  const [atraso, parado] = runScenarios([
    {
      ds: { pedido: 'B1', oc: 'OC1', nf: '000002001', emissao: '14/12/2026' },
      bim: { pedido: 'B1', nf: '000002001', status: 'Ainda não entregue', previsao: '15/12/2026' }
    },
    {
      ds: { pedido: 'B2', oc: 'OC2', nf: '000002002', emissao: '27/11/2026' },
      bim: { pedido: 'B2', nf: '000002002', status: 'Ainda não entregue', previsao: '30/11/2026' }
    }
  ]);

  // Sexta 18/12 + 1 dia útil = segunda 21/12
  assert.deepEqual(pick(atraso), {
    slug: 'desc_transportadora',
    obs: '18/12: Em transito com atraso na transportadora, entrega prevista para 21/12',
    prev: '21/12/2026',
    alertas: ['atraso']
  });
  assert.equal(atraso.output['Motivo'], '90002');

  // 18 dias sem baixa: volta para a regra de prazo (entrega presumida) e pede conferência
  assert.equal(parado.meta.slug, 'desc_entregue');
  assert.equal(parado.output['Observação'], '18/12: Entregue, sob NF 000002002');
  assert.deepEqual(pick(parado).alertas, ['conferir']);
});

test('motor: recusa, devolução, faturamento parcial e saldo eliminado', () => {
  const [recusa, devolucao, parcial, parcialTransito, residuo] = runScenarios([
    {
      ds: { pedido: 'C1', oc: 'OC1', nf: '000003001', emissao: '15/12/2026' },
      bim: { pedido: 'C1', nf: '000003001', status: 'Cliente se recusou a receber', previsao: '16/12/2026', entregueEm: '16/12/2026', ultima: '16/12/2026' }
    },
    {
      ds: { pedido: 'C2', oc: 'OC2', nf: '000003002', emissao: '10/12/2026' },
      bim: { pedido: 'C2', nf: '000003002', status: 'MERCAD EM DEVOLUCAO EM OUTRA OPERACAO (36)', previsao: '15/12/2026' }
    },
    {
      // Faturado parcial; o saldo está sem estoque com previsão de normalização na coluna Ruptura
      ds: { pedido: 'C3', oc: 'OC3', nf: '000003003', emissao: '09/12/2026', saldo: '0', bloq: '02', ruptura: '23/dez' },
      bim: {
        pedido: 'C3',
        nf: '000003003',
        situacao: 'Faturado parcial; Sem saldo em estoque',
        status: 'Entrega realizada',
        previsao: '10/12/2026',
        entregueEm: '10/12/2026'
      }
    },
    {
      ds: { pedido: 'C4', oc: 'OC4', nf: '000003004', emissao: '17/12/2026' },
      bim: {
        pedido: 'C4',
        nf: '000003004',
        situacao: 'Faturado parcial; Aguardando separação',
        status: 'Saída para Entrega',
        previsao: '21/12/2026'
      }
    },
    {
      ds: { pedido: 'C5', oc: 'OC5', saldo: '0', bloq: '' },
      bim: { pedido: 'C5', situacao: 'Resíduo eliminado', status: 'Sem NF para rastrear' }
    }
  ]);

  assert.deepEqual(pick(recusa), {
    slug: 'desc_recusa',
    obs: '18/12: Entrega recusada no recebimento em 16/12, NF 000003001',
    prev: '16/12/2026', // sem entrega confirmada: segue a estimativa por prazo (emissão + SLA)
    alertas: ['recusa']
  });
  assert.equal(recusa.output['Motivo'], '90012');

  assert.equal(devolucao.meta.slug, 'desc_recusa');
  assert.equal(devolucao.output['Observação'], '18/12: NF 000003002 em devolucao pela transportadora');
  assert.deepEqual(pick(devolucao).alertas, ['devolucao']);

  // Antes caía em "Item em falta"; agora informa a parte entregue e a previsão do saldo (23/12 + 1 dia útil)
  assert.deepEqual(pick(parcial), {
    slug: 'desc_entrega_parcial',
    obs: '18/12: Entrega parcial em 10/12, sob NF 000003003. Saldo restante em falta, previsao de normalizacao para 23/12',
    prev: '24/12/2026',
    alertas: ['parcial']
  });
  assert.equal(parcial.output['Motivo'], '90011');

  assert.equal(
    parcialTransito.output['Observação'],
    '18/12: Faturamento parcial sob NF 000003004, em transito com previsao para 21/12. Saldo restante em separacao'
  );

  // Antes: "Entrega prevista" para um item que não vai sair
  assert.deepEqual(pick(residuo), {
    slug: 'desc_cancelado',
    obs: '18/12: Item nao sera atendido (saldo eliminado), favor cancelar a OC',
    prev: '21/12/2026',
    alertas: ['residuo']
  });
});

test('motor: rastreio de outra NF é ignorado; sem aba Bimestre o comportamento antigo se mantém', () => {
  const [outraNf, semBimestre] = runScenarios([
    {
      ds: { pedido: 'D1', oc: 'OC1', nf: '000004001', emissao: '17/12/2026' },
      bim: { pedido: 'D1', nf: '000004999', status: 'Entrega realizada', entregueEm: '17/12/2026' }
    },
    { ds: { pedido: 'D2', oc: 'OC2', nf: '000004002', emissao: '01/12/2026' } }
  ]);
  assert.equal(outraNf.meta.slug, 'desc_faturado');
  assert.equal(outraNf.meta.logistica.categoria, 'sem_info');
  assert.equal(semBimestre.meta.slug, 'desc_entregue');
  assert.equal(semBimestre.output['Observação'], '18/12: Entregue, sob NF 000004002');
  assert.equal(semBimestre.meta.logistica, null);
  assert.deepEqual(semBimestre.meta.alertas, []);
});

// ---------------------------------------------------------------------------------------------
// xlsx mínimo (ZIP sem compressão) para testar cabeçalho na linha 2 e hyperlinks de verdade.

function storedZip(files) {
  const enc = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;

test('xlsx: aba Bimestre com cabeçalho na linha 2 e links de Rastreio/Comprovante', async () => {
  const headers = ['Pedido', 'Produto', 'Nota Fiscal', 'Situação', 'Status Transportadora', 'Entregue Em', 'Rastreio', 'Comprovante'];
  const letters = 'ABCDEFGH';
  const sheetXml =
    '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>' +
    `<row r="1">${cell('A1', 'Atualizado em 18/12')}</row>` +
    `<row r="2">${headers.map((h, i) => cell(`${letters[i]}2`, h)).join('')}</row>` +
    `<row r="3">${['A1', '005953', '001807291', 'Faturado', 'Entrega realizada', '', 'Abrir', 'Ver PDF']
      .map((v, i) => (v ? cell(`${letters[i]}3`, v) : `<c r="${letters[i]}3"><v>46373.5</v></c>`))
      .join('')}</row>` +
    '</sheetData><hyperlinks><hyperlink ref="G3" r:id="rId1"/><hyperlink ref="H3" r:id="rId2"/><hyperlink ref="A1" location="Bimestre!A1"/></hyperlinks></worksheet>';
  const bytes = storedZip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Bimestre" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheetXml,
    'xl/worksheets/_rels/sheet1.xml.rels':
      '<Relationships>' +
      '<Relationship Id="rId1" Type="hyperlink" Target="https://quick.example/tracking?doc=1&amp;number=1807291" TargetMode="External"/>' +
      '<Relationship Id="rId2" Type="hyperlink" Target="https://s3.example/comprovante.pdf" TargetMode="External"/>' +
      '</Relationships>'
  });

  const raw = await readWorkbookSheets(bytes, TOTVS_SHEET_NAMES, { maxCols: 40 });
  const sheets = totvsSheetsToObjects(raw);
  assert.equal(sheets.Bimestre.length, 1);
  const row = sheets.Bimestre[0];
  assert.equal(row['Status Transportadora'], 'Entrega realizada');
  assert.deepEqual(row.__links, {
    Rastreio: 'https://quick.example/tracking?doc=1&number=1807291',
    Comprovante: 'https://s3.example/comprovante.pdf'
  });
  assert.deepEqual(sheets['Dados Simplificados'], []);
});
