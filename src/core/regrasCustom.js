/**
 * regrasCustom.js
 * Regras criadas pela equipe na tela: "se estas condições baterem, usar este motivo / observação / prazo".
 *
 * Regra: { id, nome, ativa, combinar: 'todas'|'qualquer',
 *          condicoes: [{ campo, op, valor }],
 *          acoes: { motivo: {tipo:'situacao'|'codigo', valor}|null, observacao: string,
 *                   prazo: {tipo:'fixo'|'somar', dias}|null } }
 * Vale a ordem da lista: para cada coisa (motivo, observação, prazo) fica a primeira regra que bater.
 */
import { formatShortBRDate, parseAnyDate } from './dates.js';
import { INTENT_SLUGS, normalizeText } from './motiveResolver.js';
import { camposInvalidos, preencher } from './parametros.js';

const c = (id, label, grupo, tipo = 'texto', extra = {}) => ({ id, label, grupo, tipo, ...extra });
export const CAMPOS_REGRA = [
  c('cod_cliente', 'Cód. Cliente', 'GTplan'),
  c('cliente', 'Nome do cliente', 'GTplan'),
  c('estab', 'Estabelecimento', 'GTplan'),
  c('cod_item', 'Cód. Item', 'GTplan'),
  c('desc_item', 'Desc. Item', 'GTplan'),
  c('num_oc', 'Núm. OC', 'GTplan'),
  c('qtd_pendente', 'Qtd. Pendente', 'GTplan', 'numero'),
  c('val_unit', 'Val. Unit.', 'GTplan', 'numero'),
  c('dt_oc', 'Dt. OC', 'GTplan', 'data'),
  c('dt_original', 'Dt. Entrega Original', 'GTplan', 'data'),
  c('prev_atual', 'Prev. Entrega Atual', 'GTplan', 'data'),
  c('obs_atual', 'Observação que veio no CSV', 'GTplan'),
  c('motivo_atual', 'Motivo que veio no CSV', 'GTplan'),
  c('cbs', 'Código CBS', 'TOTVS'),
  c('desc_totvs', 'Descrição no TOTVS', 'TOTVS'),
  c('pedido', 'Pedido TOTVS', 'TOTVS'),
  c('nf', 'Nota Fiscal', 'TOTVS'),
  c('uf', 'Estado (UF)', 'TOTVS'),
  c('cidade', 'Cidade', 'TOTVS'),
  c('saldo', 'Saldo disponível', 'TOTVS', 'numero'),
  c('bloqueio', 'Bloq. Estoque', 'TOTVS'),
  c('valor_totvs', 'Valor no TOTVS', 'TOTVS', 'numero'),
  c('situacao_totvs', 'Situação do pedido', 'TOTVS'),
  c('transportadora', 'Transportadora', 'TOTVS'),
  c('status_transp', 'Status da transportadora', 'TOTVS'),
  // Só existem depois da decisão automática; por isso não servem para regra que muda o prazo
  c('situacao', 'Situação calculada pelo app', 'Calculado', 'situacao', { depois: true }),
  c('nova_prev', 'Nova Prev. Entrega', 'Calculado', 'data', { depois: true })
];
const CAMPO = new Map(CAMPOS_REGRA.map((x) => [x.id, x]));

const TODOS = ['texto', 'numero', 'data', 'situacao'];
export const OPERADORES_REGRA = [
  { id: 'contem', label: 'contém', tipos: ['texto'] },
  { id: 'nao_contem', label: 'não contém', tipos: ['texto'] },
  { id: 'igual', label: 'é igual a', tipos: TODOS },
  { id: 'diferente', label: 'é diferente de', tipos: TODOS },
  { id: 'comeca', label: 'começa com', tipos: ['texto'] },
  { id: 'maior', label: 'é maior que', tipos: ['numero', 'data'] },
  { id: 'menor', label: 'é menor que', tipos: ['numero', 'data'] },
  { id: 'vazio', label: 'está vazio', tipos: TODOS, semValor: true },
  { id: 'preenchido', label: 'está preenchido', tipos: TODOS, semValor: true }
];
const OPERADOR = new Map(OPERADORES_REGRA.map((x) => [x.id, x]));
export const operadoresDoCampo = (campo) => OPERADORES_REGRA.filter((o) => o.tipos.includes(CAMPO.get(campo)?.tipo));

/** Campos que podem ser usados no texto da observação. */
export const VARS_OBSERVACAO = ['previsao', 'nf', 'pedido', 'cbs', 'item', 'oc', 'cliente', 'cidade'];

function numero(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').trim().replace(/^R\$\s*/, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return Number(s);
}
const dataMs = (v) => parseAnyDate(v)?.getTime() ?? NaN;
const semZeros = (s) => (/^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s);

/** Texto e situação aceitam vários valores separados por ";" (basta um deles). */
function valoresDe(cond) {
  const campo = CAMPO.get(cond.campo);
  if (campo.tipo === 'numero') return [numero(cond.valor)];
  if (campo.tipo === 'data') return [dataMs(cond.valor)];
  if (campo.tipo === 'situacao') return [String(cond.valor ?? '')];
  return String(cond.valor ?? '').split(';').map(normalizeText).filter(Boolean);
}

function compilar(cond) {
  const campo = CAMPO.get(cond.campo);
  if (!campo || !OPERADOR.has(cond.op)) return () => false;
  const vs = valoresDe(cond);
  const ler = {
    numero,
    data: dataMs,
    situacao: (v) => String(v ?? ''),
    texto: normalizeText
  }[campo.tipo];
  const vazio = (x) => x === '' || Number.isNaN(x);
  const igual = (x) => vs.some((v) => v === x || (campo.tipo === 'texto' && semZeros(v) === semZeros(x)));
  return (linha) => {
    const x = ler(linha[cond.campo]);
    switch (cond.op) {
      case 'vazio': return vazio(x);
      case 'preenchido': return !vazio(x);
      case 'contem': return vs.some((v) => x.includes(v));
      case 'nao_contem': return !vs.some((v) => x.includes(v));
      case 'comeca': return vs.some((v) => x.startsWith(v));
      case 'igual': return igual(x);
      case 'diferente': return !igual(x);
      case 'maior': return x > vs[0];
      case 'menor': return x < vs[0];
      default: return false;
    }
  };
}

/** Problema da regra em texto para o usuário, ou '' se estiver certa. */
export function validarRegra(r) {
  if (!String(r?.nome ?? '').trim()) return 'Dê um nome para a regra.';
  if (!r.condicoes?.length) return 'Inclua pelo menos uma condição.';
  for (const cond of r.condicoes) {
    const campo = CAMPO.get(cond.campo);
    if (!campo) return 'Escolha o campo de cada condição.';
    if (!operadoresDoCampo(cond.campo).some((o) => o.id === cond.op)) return `"${campo.label}": escolha a comparação.`;
    if (OPERADOR.get(cond.op).semValor) continue;
    const vs = valoresDe(cond);
    if (!vs.length || vs.some((v) => v === '')) return `"${campo.label}": preencha o valor.`;
    if (vs.some((v) => Number.isNaN(v))) return `"${campo.label}": ${campo.tipo === 'data' ? 'use uma data dd/mm/aaaa' : 'use um número'}.`;
  }
  const a = r.acoes || {};
  if (!a.motivo && !a.observacao && !a.prazo) return 'Escolha o que a regra faz: motivo, observação ou prazo.';
  if (a.motivo && !String(a.motivo.valor ?? '').trim()) return 'Escolha o motivo.';
  if (a.motivo?.tipo === 'situacao' && !INTENT_SLUGS.some((s) => s.slug === a.motivo.valor)) return 'Escolha o motivo.';
  const ruins = camposInvalidos(a.observacao, VARS_OBSERVACAO);
  if (ruins.length) return `Observação: não conheço {${ruins[0]}}.`;
  if (a.prazo) {
    const d = a.prazo.dias;
    const [min, max] = a.prazo.tipo === 'fixo' ? [1, 90] : [-30, 60];
    if (!Number.isInteger(d) || d < min || d > max || (a.prazo.tipo !== 'fixo' && d === 0)) {
      return a.prazo.tipo === 'fixo' ? 'Prazo fixo: use de 1 a 90 dias.' : 'Somar ao prazo: use de -30 a 60 dias, diferente de zero.';
    }
    const depois = r.condicoes.map((x) => CAMPO.get(x.campo)).find((x) => x.depois);
    if (depois) return `"${depois.label}" depende do prazo, então não pode ser condição de uma regra que muda o prazo.`;
  }
  return '';
}

/** Prepara as regras ativas e válidas. */
export function compilarRegras(regras = []) {
  return (regras || [])
    .filter((r) => r && r.ativa !== false && !validarRegra(r))
    .map((r) => {
      const testes = r.condicoes.map(compilar);
      return {
        ...r,
        bate: (linha) => (r.combinar === 'qualquer' ? testes.some((t) => t(linha)) : testes.every((t) => t(linha)))
      };
    });
}

/** Observação da regra, com "dd/mm:" na frente. */
export function textoDaRegra(modelo, vars, hoje) {
  const corpo = preencher(modelo, vars).replace(/\s+/g, ' ').trim();
  return /^\d{2}\/\d{2}\s*:/.test(corpo) ? corpo : `${formatShortBRDate(hoje)}: ${corpo}`;
}

/** Frase que resume a regra para a lista. */
export function descreverRegra(r) {
  const situ = (slug) => INTENT_SLUGS.find((s) => s.slug === slug)?.label || slug;
  const cond = (r.condicoes || []).map((x) => {
    const campo = CAMPO.get(x.campo);
    const op = OPERADOR.get(x.op);
    if (!campo || !op) return '?';
    if (op.semValor) return `${campo.label} ${op.label}`;
    const v = campo.tipo === 'situacao' ? situ(x.valor) : String(x.valor).split(';').map((s) => s.trim()).filter(Boolean).join('" ou "');
    return `${campo.label} ${op.label} "${v}"`;
  });
  const a = r.acoes || {};
  const faz = [];
  if (a.motivo) faz.push(`motivo ${a.motivo.tipo === 'situacao' ? `de "${situ(a.motivo.valor)}"` : `"${a.motivo.desc || a.motivo.valor}"`}`);
  if (a.observacao) faz.push(`observação "${a.observacao}"`);
  if (a.prazo) faz.push(a.prazo.tipo === 'fixo' ? `prazo de ${a.prazo.dias} dia(s) útil(eis)` : `prazo ${a.prazo.dias > 0 ? '+' : ''}${a.prazo.dias} dia(s) útil(eis)`);
  return { se: cond.join(r.combinar === 'qualquer' ? ' OU ' : ' E '), entao: faz.join(' · ') };
}
