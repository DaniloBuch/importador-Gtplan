// Ordem de relevância dos motivos: quando várias regras batem na mesma linha, vale a mais importante.
import test from 'node:test';
import assert from 'node:assert/strict';

import { GTPLAN_COLUMNS } from '../src/core/csv.js';
import { MotiveResolver } from '../src/core/motiveResolver.js';
import { getParametros } from '../src/core/parametros.js';
import { buildDeParaIndex, buildHospitalIndex, indexTotvsWorkbook, processFollowUpBatch } from '../src/core/ruleEngine.js';

const hoje = new Date('2026-12-22T12:00:00');
const motivos = [
  ['1', 'Fornecedor: Entrega no prazo'], ['3', 'Fornecedor: Item em falta'], ['4', 'Fornecedor: Indisponibilidade de estoque'],
  ['20', 'Compras: Ajuste de quantidade'], ['21', 'Compras: Ajuste de valor']
].map(([codigo, desc]) => ({ codCliente: '113', cliente: 'AMIL', codigo, desc }));

/** Uma linha sem NF com entrega original em 20 dias (a regra "na data" sempre bate) e o que mudar. */
function linhaCalculada({ gt = {}, tv = {}, parametros, semTotvs = false, now = hoje } = {}) {
  const raw = {
    ...Object.fromEntries(GTPLAN_COLUMNS.map((c) => [c, ''])),
    'Cód. Cliente': '113', Cliente: 'AMIL', 'Núm. OC': '500', 'Cód. Item': 'A1', 'Desc. Item': 'Gel ultrassom',
    'Qtd. Pendente': '24', 'Val. Unit.': '10,00', 'Dt. OC': '01/12/2026',
    'Dt. Entrega Original': '11/01/2027', 'Prev. Entrega Atual': '11/01/2027', ...gt
  };
  const dados = { Pedido: 'P1', Produto: '000217', OC: semTotvs ? '999' : '500', Cliente: '1', Loja: '1', Estado: 'SP', 'Valor Unit': 10,
    'Qntd Embalagem': 1, 'Saldo Disp.': 24, 'Bloq.Estoque': '0', 'Data Entrega': '11/01/2027', 'Descr.Produt': 'GEL ULTRASSOM', ...tv };
  const p = getParametros({ parametros });
  const [r] = processFollowUpBatch([{ rowIndex: 1, raw }], {
    now, parametros: p,
    totvsIdx: indexTotvsWorkbook({ 'Dados Simplificados': [dados] }),
    deParaIdx: buildDeParaIndex([{ codItem: 'A1', descItem: 'GEL ULTRASSOM', codCBS: '000217', mult: 1 }], []),
    hospitalIdx: buildHospitalIndex([]),
    motiveResolver: new MotiveResolver({ motivos, parametros: p })
  });
  return r;
}
const calcular = (op) => {
  const r = linhaCalculada(op);
  return [r.meta.slug, r.output['Motivo'], r.output['Observação']];
};

test('relevância: item em falta nunca sai como "será entregue na data"', () => {
  assert.deepEqual(calcular(), ['desc_na_data', '1', '22/12: Entrega prevista para 11/01']);
  const semPrevisao = ['desc_indisponivel', '4', '22/12: Item em falta, sem previsao de normalizacao'];
  assert.deepEqual(calcular({ tv: { 'Bloq.Estoque': '02', 'Saldo Disp.': 0 } }), semPrevisao);
  // Bloqueio manual: o TOTVS repete a quantidade do pedido no Saldo Disp.
  assert.deepEqual(calcular({ tv: { 'Bloq.Estoque': '03' } }), semPrevisao);
  assert.deepEqual(calcular({ tv: { 'Bloq.Estoque': '03', Ruptura: '01/jan' } }),
    ['desc_indisponivel', '4', '22/12: Item em falta. Previsao de normalizacao para 01/jan']);
  assert.equal(calcular({ tv: { 'Bloq.Estoque': '03', 'Descr.Produt': 'GEL ULTRASSOM (BO)' } })[0], 'desc_falta');
});

test('relevância: item que não cruzou com o TOTVS mantém a falta já informada no portal', () => {
  const gt = { 'Motivo': 'Fornecedor: Indisponibilidade de estoque', 'Observação': '18/12: Item em falta, sem previsao de normalizacao' };
  assert.deepEqual(calcular({ semTotvs: true, gt }), ['desc_falta', '4', gt['Observação']]);
  assert.deepEqual(calcular({ semTotvs: true, gt: { ...gt, 'Motivo': '' } }), ['desc_falta', '3', gt['Observação']]);
  // Sem falta informada, continua valendo a regra "na data"
  assert.equal(calcular({ semTotvs: true })[0], 'desc_na_data');
  // Cruzou e o TOTVS liberou o estoque: a falta antiga deixa de valer
  assert.deepEqual(calcular({ gt }), ['desc_na_data', '1', '22/12: Entrega prevista para 11/01']);
});

test('relevância: embalagem > valor > falta', () => {
  const falta = { 'Bloq.Estoque': '03' };
  assert.equal(calcular({ tv: { ...falta, 'Valor Unit': 12 } })[0], 'desc_valor');
  const quantidadeQuebrada = { tv: { ...falta, 'Valor Unit': 12 }, gt: { 'Qtd. Pendente': '24,5' } };
  assert.equal(calcular(quantidadeQuebrada)[0], 'desc_embalagem');
});

test('relevância: a lista de bloqueios que contam como falta é editável', () => {
  assert.equal(calcular({ tv: { 'Bloq.Estoque': '03' }, parametros: { bloqueiosSemEstoque: ['02'] } })[0], 'desc_na_data');
});

const emFalta = (Ruptura, over = {}) => ({ 'Bloq.Estoque': '02', 'Saldo Disp.': 0, 'Data Entrega': '23/12/2026', Ruptura, ...over });
const SEM = 'Item em falta, sem previsao de normalizacao';
const COM = (d) => `Item em falta. Previsao de normalizacao para ${d}`;

test('falta: a Nova Prev. Entrega conta a partir da normalização do estoque', () => {
  const prev = (tv, extra = {}) => linhaCalculada({ tv, ...extra }).output['Nova Prev. Entrega'];
  // Prazo padrão de SP: 1 dia útil, contado de quinta 31/12 (com a Data Entrega do TOTVS já vencida)
  assert.equal(prev(emFalta('31/dez')), '01/01/2027');
  assert.equal(linhaCalculada({ tv: emFalta('31/dez') }).meta.prazo.desde, '31/12');
  // Data Entrega do TOTVS depois da normalização continua valendo
  assert.equal(prev(emFalta('31/dez', { 'Data Entrega': '11/01/2027' })), '11/01/2027');
  // Sem previsão, ou com previsão vencida, conta de hoje
  assert.equal(prev(emFalta('')), '23/12/2026');
  assert.equal(prev(emFalta('20/dez')), '23/12/2026');
  // Com estoque liberado, a Ruptura não segura a entrega
  assert.equal(prev(emFalta('31/dez', { 'Bloq.Estoque': '0', 'Saldo Disp.': 24 })), '23/12/2026');
});

test('falta: a observação acompanha a Ruptura atual do TOTVS', () => {
  const obs = (antiga, ruptura, extra = {}) => calcular({ gt: { 'Observação': antiga }, tv: emFalta(ruptura), ...extra })[2];
  assert.equal(obs(`18/12: ${SEM}`, '30/dez'), `22/12: ${COM('30/dez')}`);
  assert.equal(obs(`18/12: ${COM('23/dez')}`, '01/jan'), `22/12: ${COM('01/jan')}`);
  assert.equal(obs(`18/12: ${COM('30/dez')}`, ''), `22/12: ${SEM}`);
  // Nada mudou: fica a data em que foi informado
  assert.equal(obs(`18/12: ${COM('30/dez')}`, '30/dez'), `18/12: ${COM('30/dez')}`);
  // Escrito à mão: mantém
  const mao = '18/12: Item em falta no fornecedor, sem previsão no momento';
  assert.equal(obs(mao, '30/dez'), mao);
  // Texto de falta mudado pela equipe em Parâmetros também é reconhecido
  const parametros = { txtFalta: 'Produto em falta (sem data)' };
  assert.equal(obs('18/12: Produto em falta (sem data)', '30/dez', { parametros }), `22/12: ${COM('30/dez')}`);
});

test('falta: Ruptura vencida vira "sem previsao", inclusive na virada do ano', () => {
  const em = (now, ruptura, antiga = '') => calcular({ now: new Date(`${now}T12:00:00`), gt: { 'Observação': antiga }, tv: emFalta(ruptura) })[2];
  assert.equal(em('2026-12-28', '25/dez'), `28/12: ${SEM}`);
  assert.equal(em('2026-12-28', '25/dez', `21/12: ${COM('25/dez')}`), `28/12: ${SEM}`);
  assert.equal(em('2026-12-28', '28/dez'), `28/12: ${COM('28/dez')}`);
  assert.equal(em('2027-01-05', '30/dez'), `05/01: ${SEM}`);
  assert.equal(em('2026-12-28', '20/12/2026'), `28/12: ${SEM}`);
});
