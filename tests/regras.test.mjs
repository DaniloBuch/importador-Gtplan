// Regras personalizadas, item fora do portfólio, parâmetros e edições das bases.
import test from 'node:test';
import assert from 'node:assert/strict';

import { GTPLAN_COLUMNS } from '../src/core/csv.js';
import { DEFAULT_SLUG_MAP, MotiveResolver } from '../src/core/motiveResolver.js';
import { excluirDaBase, listarBase, restaurarNaBase, salvarNaBase } from '../src/core/baseEdits.js';
import { DEFAULT_PARAMETROS, PARAM_DEFS, getParametros, lerParametro } from '../src/core/parametros.js';
import { compilarRegras, descreverRegra, validarRegra } from '../src/core/regrasCustom.js';
import { buildDeParaIndex, buildHospitalIndex, indexTotvsWorkbook, processFollowUpBatch } from '../src/core/ruleEngine.js';
import { SYNCED_SETTING_KEYS } from '../src/storage/cloudRepository.js';

const now = new Date('2026-12-23T12:00:00');
const motivos = [
  { codCliente: '113', cliente: 'AMIL', codigo: '10', desc: 'Item cancelado' },
  { codCliente: '113', cliente: 'AMIL', codigo: '20', desc: 'Item em falta' },
  { codCliente: '33', cliente: 'DASA', codigo: '99', desc: 'Outro motivo' }
];
const base = [
  { codItem: 'A1', descItem: 'LUVA NITRILICA M', codCBS: '000111', mult: 1 },
  { codItem: 'F1', descItem: 'ITEM ANTIGO', codCBS: '999999', mult: 5 }
];
const linha = (over = {}) => ({
  rowIndex: 1,
  raw: {
    ...Object.fromEntries(GTPLAN_COLUMNS.map((c) => [c, ''])),
    'Cód. Cliente': '113', Cliente: 'AMIL', 'Núm. OC': '500', 'Cód. Item': 'A1', 'Desc. Item': 'Luva Nitrílica M',
    'Qtd. Pendente': '3', 'Val. Unit.': '10,00', 'Dt. OC': '20/12/2026', 'Dt. Entrega Original': '24/12/2026', 'Prev. Entrega Atual': '24/12/2026', ...over
  }
});
const totvs = (produto = '111', over = {}) =>
  indexTotvsWorkbook({ 'Dados Simplificados': [{ Pedido: 'P1', Produto: produto, OC: '500', Cliente: '1', Loja: '1', Estado: 'SP', 'Valor Unit': 10, 'Saldo Disp.': 100, 'Descr.Produt': 'LUVA CBS', ...over }] });
const rodar = (rows, { regras = [], parametros, custom = [], totvsIdx = totvs(), clientRules = {}, extra = [] } = {}) =>
  processFollowUpBatch(rows, {
    totvsIdx, regras, clientRules, now,
    deParaIdx: buildDeParaIndex([...base, ...extra], custom),
    hospitalIdx: buildHospitalIndex([]),
    motiveResolver: new MotiveResolver({ motivos, parametros: getParametros({ parametros }) }),
    parametros: getParametros({ parametros })
  });
const regra = (over = {}) => ({
  id: 'r1', nome: 'Luvas 113', ativa: true, combinar: 'todas',
  condicoes: [{ campo: 'desc_item', op: 'contem', valor: 'LUVA' }, { campo: 'cod_cliente', op: 'igual', valor: '113' }],
  acoes: { motivo: { tipo: 'codigo', valor: '10' }, observacao: 'Falar com {cliente}, previsão {previsao}', prazo: null }, ...over
});

test('regra: "se Desc. Item contém luva e o cliente é 113" troca motivo e observação só nessas linhas', () => {
  const [a, b, c] = rodar([linha(), linha({ 'Cód. Cliente': '33' }), linha({ 'Cód. Item': 'Z', 'Desc. Item': 'Seringa' })], { regras: [regra()] });
  assert.equal(a.output['Motivo'], '10');
  assert.match(a.output['Observação'], /^23\/12: Falar com AMIL, previsão \d\d\/\d\d$/);
  assert.deepEqual(a.meta.regras, [{ id: 'r1', nome: 'Luvas 113', fez: ['motivo', 'observacao'] }]);
  assert.deepEqual([b.meta.regras, c.meta.regras], [[], []]);
});

test('regra: vale a ordem da lista, e a desligada não conta', () => {
  const obs = (id, observacao, over = {}) => regra({ id, nome: id, acoes: { motivo: null, observacao, prazo: null }, ...over });
  const um = obs('um', 'primeira');
  const dois = obs('dois', 'segunda');
  assert.equal(rodar([linha()], { regras: [um, dois] })[0].output['Observação'], '23/12: primeira');
  assert.equal(rodar([linha()], { regras: [dois, um] })[0].output['Observação'], '23/12: segunda');
  assert.equal(rodar([linha()], { regras: [{ ...um, ativa: false }, dois] })[0].output['Observação'], '23/12: segunda');
  // Motivo de uma e observação de outra se completam
  const mista = rodar([linha()], { regras: [um, regra({ id: 'x' })] })[0];
  assert.deepEqual([mista.output['Motivo'], mista.output['Observação']], ['10', '23/12: primeira']);
});

test('regra: motivo que o cliente não tem fica em branco para escolher', () => {
  const r = regra({ condicoes: [{ campo: 'desc_item', op: 'contem', valor: 'luva' }] });
  const [row] = rodar([linha({ 'Cód. Cliente': '33' })], { regras: [r] });
  assert.deepEqual([row.output['Motivo'], row.meta.needsMotivo], ['', true]);
});

test('regra: prazo muda a previsão e aparece na origem', () => {
  const prazo = (p) => rodar([linha()], { regras: [regra({ acoes: { motivo: null, observacao: '', prazo: p } })] })[0];
  assert.equal(prazo({ tipo: 'fixo', dias: 5 }).meta.prazo.dias, 5);
  const s = prazo({ tipo: 'somar', dias: 2 });
  assert.equal(s.meta.prazo.dias, 3);
  assert.match(s.meta.prazo.origem, /regra "Luvas 113"/);
  assert.notEqual(prazo({ tipo: 'fixo', dias: 5 }).output['Nova Prev. Entrega'], rodar([linha()])[0].output['Nova Prev. Entrega']);
});

test('regra: comparações de texto, número, data, vazio e vários valores', () => {
  const bate = (campo, op, valor, v) =>
    compilarRegras([regra({ condicoes: [{ campo, op, valor }] })])[0].bate({ [campo]: v });
  assert.ok(bate('cbs', 'igual', '111', '000111'));
  assert.ok(bate('desc_item', 'contem', 'seringa; PÓ', 'Luva com po'));
  assert.ok(bate('desc_item', 'nao_contem', 'seringa', 'Luva'));
  assert.ok(bate('val_unit', 'maior', '1.234,50', 1300));
  assert.ok(!bate('saldo', 'menor', '5', undefined));
  assert.ok(bate('dt_oc', 'menor', '10/12/2026', new Date(Date.UTC(2026, 11, 9))));
  assert.ok(bate('pedido', 'vazio', '', undefined));
  assert.ok(!bate('pedido', 'preenchido', '', ''));
});

test('regra: a validação explica o que falta', () => {
  assert.equal(validarRegra(regra()), '');
  assert.match(validarRegra(regra({ nome: ' ' })), /nome/);
  assert.match(validarRegra(regra({ condicoes: [{ campo: 'desc_item', op: 'contem', valor: ' ' }] })), /preencha/);
  assert.match(validarRegra(regra({ condicoes: [{ campo: 'dt_oc', op: 'maior', valor: 'ontem' }] })), /data/);
  assert.match(validarRegra(regra({ acoes: { motivo: null, observacao: '', prazo: null } })), /o que a regra faz/);
  assert.match(validarRegra(regra({ acoes: { motivo: null, observacao: 'oi {xpto}', prazo: null } })), /xpto/);
  const circular = { condicoes: [{ campo: 'nova_prev', op: 'preenchido' }], acoes: { motivo: null, observacao: '', prazo: { tipo: 'fixo', dias: 2 } } };
  assert.match(validarRegra(regra(circular)), /depende do prazo/);
  assert.match(descreverRegra(regra()).se, /Desc\. Item contém "LUVA" E Cód\. Cliente é igual a "113"/);
});

test('fora do portfólio: 999999 gera cancelamento, mas perde para um CBS de verdade', () => {
  const f1 = linha({ 'Cód. Item': 'F1', 'Desc. Item': 'ITEM ANTIGO' });
  const semTotvs = { totvsIdx: totvs('777') };
  const link = (codCBS, dia, codCliente = '') => ({ id: codCBS + dia, codItem: 'F1', descItem: 'ITEM ANTIGO', codCBS, codCliente, createdAt: `2026-12-${dia}T10:00:00Z` });

  const [fora] = rodar([f1], semTotvs);
  assert.ok(fora.meta.foraPortfolio);
  assert.deepEqual([fora.meta.slug, fora.output['Observação'], fora.output['Motivo']], ['desc_cancelado', '23/12: Item nao faz parte do portfolio', '10']);
  assert.equal(fora.meta.hasCaixaria, false);

  // Entrou em linha: o vínculo novo vence, mesmo sem pedido ainda
  const cbs = (custom, opts = semTotvs) => rodar([f1], { ...opts, custom })[0].meta;
  assert.deepEqual([cbs([link('000555', '10')]).codCBS, cbs([link('000555', '10')]).foraPortfolio], ['000555', false]);
  assert.equal(cbs([link('999999', '10'), link('000555', '11')]).codCBS, '000555');
  // Saiu de linha depois: o 999999 mais novo vence
  assert.equal(cbs([link('000555', '10'), link('999999', '11')]).foraPortfolio, true);
  // Exclusivo do cliente continua valendo para ele
  assert.equal(cbs([link('000555', '10', '113'), link('999999', '11')]).codCBS, '000555');
  // Se o TOTVS faturou com o outro código, é ele que vale
  const faturado = cbs([link('000555', '10'), link('999999', '11')], { totvsIdx: totvs('555') });
  assert.deepEqual([faturado.codCBS, faturado.hasTotvs, faturado.foraPortfolio], ['000555', true, false]);
});

test('parâmetros: tolerância, textos, palavras e exceções por estabelecimento são configuráveis', () => {
  const caro = { totvsIdx: totvs('111', { 'Valor Unit': 10.5 }) };
  assert.equal(rodar([linha()], caro)[0].meta.hasValor, true);
  assert.equal(rodar([linha()], { ...caro, parametros: { toleranciaValorPct: 10 } })[0].meta.hasValor, false);
  assert.equal(rodar([linha()], { ...caro, parametros: { txtValor: 'Corrigir: {valor}' } })[0].output['Observação'], '23/12: Corrigir: 10,5000');

  const dias = (parametros, clientRules) => rodar([linha({ 'Estab.': 'Hosp. Santa Helena' })], { parametros, clientRules })[0].meta.prazo.dias;
  assert.equal(dias(), 3);
  assert.equal(dias({ excecoesEstab: [{ contem: 'Santa Helena', extraSla: 4 }] }), 5);
  assert.equal(dias({ excecoesEstab: [] }), 1);
  assert.equal(dias(undefined, { enableLegacyExceptions: false }), 1);

  const res = new MotiveResolver({ motivos, parametros: getParametros({ parametros: { palavrasTexto: { desc_falta: ['zerado'] } } }) });
  assert.equal(res.inferSlug('Estoque ZERADO'), 'desc_falta');
  assert.equal(res.inferSlug('descontinuado'), 'desc_descontinuado');
});

test('parâmetros: o padrão passa na própria conferência e valores ruins são recusados', () => {
  for (const d of PARAM_DEFS) {
    const v = Array.isArray(d.padrao) ? d.padrao.join('; ') : d.padrao;
    assert.deepEqual(lerParametro(d, v), { valor: DEFAULT_PARAMETROS[d.chave] }, d.chave);
  }
  const def = (k) => PARAM_DEFS.find((d) => d.chave === k);
  assert.ok(lerParametro(def('diasNaData'), '1,5').erro);
  assert.ok(lerParametro(def('txtValor'), 'x {preco}').erro);
  assert.deepEqual(lerParametro(def('codigosForaPortfolio'), '999999; 12').valor, ['999999', '000012']);
});

test('bases: editar, excluir, restaurar e incluir sem mexer na base original', () => {
  const lista = (e) => listarBase('motivos', motivos, e).map((m) => `${m.codigo}:${m.desc}:${m._origem}`);
  let e = salvarNaBase({}, 'motivos', '113|10', { codCliente: '113', cliente: 'AMIL', codigo: '10', desc: 'Novo nome' });
  e = excluirDaBase(e, 'motivos', '113|20');
  e = salvarNaBase(e, 'motivos', '', { codCliente: '113', codigo: '30', desc: 'Criado' }, 'id1');
  assert.deepEqual(lista(e), ['10:Novo nome:editado', '99:Outro motivo:original', '30:Criado:novo']);
  assert.equal(listarBase('motivos', motivos, e, { comExcluidos: true }).length, 4);
  // Importar uma base nova não apaga a edição
  assert.deepEqual(listarBase('motivos', [], e).map((m) => m.desc), ['Novo nome', 'Criado']);
  e = restaurarNaBase(restaurarNaBase(e, 'motivos', '113|10'), 'motivos', '113|20');
  e = excluirDaBase(e, 'motivos', 'novo:id1');
  assert.deepEqual(lista(e), lista({}));
  assert.equal(motivos[0].desc, 'Item cancelado');
  assert.equal(new MotiveResolver({ motivos: [], mapaPadrao: [] }).exactDescToSlugs.size, 0);
  assert.ok(DEFAULT_SLUG_MAP.length);
});

test('nuvem: regras, parâmetros e edições das bases são compartilhados com a equipe', () => {
  for (const k of ['regras', 'parametros', 'baseEdits']) assert.ok(SYNCED_SETTING_KEYS.includes(k), k);
});
