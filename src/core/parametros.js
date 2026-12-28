/**
 * parametros.js
 * Números, listas e textos que o cálculo automático usa. Antes ficavam escritos no código;
 * agora têm um padrão aqui e a equipe muda em Configurações → Parâmetros do cálculo.
 * Em config.parametros fica só o que foi mudado.
 */
import { DEFAULT_PALAVRAS_MOTIVO, DEFAULT_PALAVRAS_TEXTO } from './motiveResolver.js';

const num = (chave, label, padrao, min, max, ajuda) => ({ grupo: 'numeros', tipo: 'numero', chave, label, padrao, min, max, ajuda });
const lista = (chave, label, padrao, ajuda) => ({ grupo: 'listas', tipo: 'lista', chave, label, padrao, ajuda });
const texto = (chave, label, padrao, vars = []) => ({ grupo: 'textos', tipo: 'texto', chave, label, padrao, vars });

export const PARAM_DEFS = [
  num('toleranciaValorPct', 'Tolerância de valor (%)', 3, 0, 100, 'Acima disso, o valor do TOTVS vira "Ajustar valor".'),
  num('diasEntregaPresumida', 'Entrega presumida: dias corridos após o prazo', 3, 0, 60, 'NF sem rastreio é dada como entregue depois do prazo mais estes dias.'),
  num('diasNaData', '"Será entregue na data": dias à frente', 12, 0, 120, 'Sem NF e com entrega original mais distante que isso.'),
  num('prazoPadrao', 'Prazo sem cadastro nem estado (dias úteis)', 1, 1, 60, 'Usado quando o local não está em Hospitais e o estado não está na tabela de prazos.'),
  num('diasRastreioParado', 'Rastreio parado: dias após a previsão', 7, 0, 60, 'Depois disso o rastreio é considerado desatualizado.'),

  lista('codigosForaPortfolio', 'Códigos CBS que significam "fora do portfólio"', ['999999'], 'Item vinculado a um destes códigos aparece como fora do portfólio.'),
  lista('bloqueiosSemEstoque', 'Bloq. Estoque que indica falta de saldo', ['02', '03'], 'Valores da coluna Bloq.Estoque do TOTVS. O item sai como em falta, mesmo que o Saldo Disp. mostre quantidade.'),
  lista('sufixosFalta', 'Marcas de falta no fim da descrição do TOTVS', ['BO', 'CA'], 'Ex.: "LUVA ... (BO)".'),
  lista('palavrasDescontinuado', 'Observação atual indica descontinuado', ['descontinuado'], 'Mantém a observação que já está no GTplan.'),
  lista('palavrasCancelado', 'Observação atual indica cancelado (só sem pedido)', ['fora de contrato', 'portfolio', 'portifolio', 'fora de sp', 'formalizacao', 'cancelado'], 'Mantém a observação que já está no GTplan.'),
  lista('palavrasNaoRecebido', 'Observação atual indica pedido não recebido (só sem pedido)', ['migrou'], ''),
  lista('palavrasFornecedor', 'Observação atual indica falta no fabricante', ['fornecedor'], ''),

  texto('txtForaPortfolio', 'Item fora do portfólio', 'Item nao faz parte do portfolio'),
  texto('txtNaoRecebido', 'Pedido não recebido', 'Pedido nao migrou no ARIBA'),
  texto('txtSaldoEliminado', 'Saldo eliminado no TOTVS', 'Item nao sera atendido (saldo eliminado), favor cancelar a OC'),
  texto('txtEmbalagem', 'Quantidade fora do múltiplo', 'Ajustar quantidade, item multiplo de {multiplo} unidades', ['multiplo']),
  texto('txtValor', 'Valor divergente', 'Ajustar valor para R$ {valor}', ['valor']),
  texto('txtSpot', 'Item fora de contrato (Spot)', 'Item fora de contrato, ajustar valor para R$ {valor}', ['valor']),
  texto('txtFalta', 'Em falta, sem previsão', 'Item em falta, sem previsao de normalizacao'),
  texto('txtFaltaPrevisao', 'Em falta, com previsão', 'Item em falta. Previsao de normalizacao para {volta}', ['volta']),
  texto('txtEntregue', 'Entregue', 'Entregue{em_data}, sob NF {nf}', ['em_data', 'nf']),
  texto('txtParcialEntregue', 'Entrega parcial', 'Entrega parcial{em_data}, sob NF {nf}', ['em_data', 'nf']),
  texto('txtParcialFaturado', 'Faturamento parcial', 'Faturamento parcial sob NF {nf}{transito}', ['nf', 'transito']),
  texto('txtSaldoCancelado', 'Parcial: saldo cancelado', 'Saldo restante cancelado'),
  texto('txtSaldoFalta', 'Parcial: saldo em falta', 'Saldo restante em falta, sem previsao de normalizacao'),
  texto('txtSaldoFaltaPrevisao', 'Parcial: saldo em falta, com previsão', 'Saldo restante em falta, previsao de normalizacao para {volta}', ['volta']),
  texto('txtSaldoSeparacao', 'Parcial: saldo em separação', 'Saldo restante em separacao'),
  texto('txtSaldoPendente', 'Parcial: saldo pendente', 'Saldo restante pendente'),
  texto('txtRessalva', 'Entregue com ressalva', 'Entregue com ressalva{em_data}, sob NF {nf}', ['em_data', 'nf']),
  texto('txtRecusa', 'Entrega recusada', 'Entrega recusada no recebimento{em_data}, NF {nf}', ['em_data', 'nf']),
  texto('txtDevolucao', 'Em devolução', 'NF {nf} em devolucao pela transportadora', ['nf']),
  texto('txtAtrasoTransp', 'Atraso na transportadora', 'Em transito com atraso na transportadora, entrega prevista para {previsao}', ['previsao', 'nf']),
  texto('txtForaLeadtime', 'OC fora do leadtime', 'OC fora do leadtime, entrega prevista para {previsao}', ['previsao', 'nf']),
  texto('txtPrevisao', 'Entrega prevista', 'Entrega prevista para {previsao}', ['previsao', 'nf'])
];

export const DEFAULT_PARAMETROS = {
  ...Object.fromEntries(PARAM_DEFS.map((d) => [d.chave, d.padrao])),
  // Estabelecimento cujo nome contém o texto: soma dias ao prazo e/ou usa o texto curto fora do leadtime
  excecoesEstab: [
    { contem: 'santa helena', extraSla: 2, textoCurto: false },
    { contem: 'santa joana', extraSla: 0, textoCurto: true }
  ],
  palavrasMotivo: DEFAULT_PALAVRAS_MOTIVO,
  palavrasTexto: DEFAULT_PALAVRAS_TEXTO
};

/** Padrão + o que a equipe mudou. */
export function getParametros(config) {
  const p = config?.parametros || {};
  return {
    ...DEFAULT_PARAMETROS,
    ...p,
    palavrasMotivo: { ...DEFAULT_PALAVRAS_MOTIVO, ...p.palavrasMotivo },
    palavrasTexto: { ...DEFAULT_PALAVRAS_TEXTO, ...p.palavrasTexto }
  };
}

/** Troca {nome} pelos valores; o que não existir em vars fica como está. */
export function preencher(modelo, vars = {}) {
  return String(modelo ?? '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

/** Campos {x} do texto que não estão na lista permitida. */
export function camposInvalidos(modelo, permitidos) {
  return [...String(modelo ?? '').matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter((k) => !permitidos.includes(k));
}

/** Lê um campo da tela. @returns {{valor?:any, erro?:string}} */
export function lerParametro(def, bruto) {
  const s = String(bruto ?? '').trim();
  if (def.tipo === 'numero') {
    const n = Number(s.replace(',', '.'));
    if (!s || !Number.isFinite(n) || n < def.min || n > def.max) return { erro: `${def.label}: use um número de ${def.min} a ${def.max}.` };
    if (def.chave !== 'toleranciaValorPct' && !Number.isInteger(n)) return { erro: `${def.label}: use um número inteiro.` };
    return { valor: n };
  }
  if (def.tipo === 'lista') {
    let itens = s.split(/[;,\n]/).map((x) => x.trim()).filter(Boolean);
    if (def.chave === 'codigosForaPortfolio') {
      if (itens.some((x) => !/^\d{1,6}$/.test(x))) return { erro: `${def.label}: só números, até 6 dígitos.` };
      itens = itens.map((x) => x.padStart(6, '0'));
    }
    return { valor: [...new Set(itens)] };
  }
  if (!s) return { erro: `${def.label}: o texto não pode ficar vazio.` };
  const ruins = camposInvalidos(s, def.vars);
  if (ruins.length) return { erro: `${def.label}: não conheço {${ruins[0]}}.${def.vars.length ? ` Use ${def.vars.map((v) => `{${v}}`).join(', ')}.` : ''}` };
  return { valor: s };
}
