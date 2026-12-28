/**
 * Resolvedor dinâmico de Motivos por Cód. Cliente + Sugestão Semântica + Revisão.
 */

export const INTENT_SLUGS = [
  {
    slug: 'desc_entregue',
    label: 'Pedido Entregue',
    trigger: 'Transportadora confirmou a entrega (sem rastreio: NF emitida e prazo SLA + 3 dias já vencido)',
    obsExample: 'dd/mm: Entregue em dd/mm, sob NF XXXXX'
  },
  {
    slug: 'desc_entrega_parcial',
    label: 'Entrega / Faturamento Parcial',
    trigger: 'Situação no TOTVS "Faturado parcial": parte da OC saiu em NF e o saldo ficou pendente',
    obsExample: 'dd/mm: Entrega parcial em dd/mm, sob NF XXXXX. Saldo restante em falta, sem previsao de normalizacao'
  },
  {
    slug: 'desc_recusa',
    label: 'Recusa / Devolução',
    trigger: 'Transportadora informa recusa no recebimento ou mercadoria em devolução',
    obsExample: 'dd/mm: Entrega recusada no recebimento em dd/mm, NF XXXXX'
  },
  {
    slug: 'desc_transportadora',
    label: 'Atraso na Transportadora',
    trigger: 'NF em trânsito e a previsão da transportadora venceu há até 7 dias',
    obsExample: 'dd/mm: Em transito com atraso na transportadora, entrega prevista para dd/mm'
  },
  {
    slug: 'desc_faturado',
    label: 'Faturado / Em Rota',
    trigger: 'NF emitida no TOTVS e entrega dentro do prazo da loja',
    obsExample: 'dd/mm: Entrega prevista para dd/mm'
  },
  {
    slug: 'desc_faturamento',
    label: 'Em Faturamento',
    trigger: 'Pedido localizado no TOTVS, ainda sem NF emitida',
    obsExample: 'dd/mm: Entrega prevista para dd/mm'
  },
  {
    slug: 'desc_na_data',
    label: 'Será Entregue na Data',
    trigger: 'Sem NF e Data Entrega Original > 12 dias à frente',
    obsExample: 'dd/mm: Entrega prevista para dd/mm'
  },
  {
    slug: 'desc_embalagem',
    label: 'Ajuste de Quantidade / Embalagem',
    trigger: 'Qtd. Pendente não é múltipla da caixaria (Multiplicador)',
    obsExample: 'dd/mm: Ajustar quantidade, item multiplo de X unidades'
  },
  {
    slug: 'desc_valor',
    label: 'Ajuste de Valor / Contrato',
    trigger: 'Valor TOTVS > 3% acima do GTplan ou item Spot (SemContrato)',
    obsExample: 'dd/mm: Ajustar valor para R$ X,XXXX (ou Item fora de contrato...)'
  },
  {
    slug: 'desc_falta',
    label: 'Item em Falta (Fabricante)',
    trigger: 'Produto (BO)/(CA) sem saldo, observação menciona fornecedor, ou item não achado no TOTVS que já estava em falta no portal',
    obsExample: 'dd/mm: Produto em falta / previsao dd/mm'
  },
  {
    slug: 'desc_indisponivel',
    label: 'Indisponibilidade de Estoque',
    trigger: 'Bloq. Estoque 02 (sem saldo) ou 03 (bloqueio manual) no TOTVS',
    obsExample: 'dd/mm: Indisponibilidade de estoque / ruptura'
  },
  {
    slug: 'desc_cancelado',
    label: 'Pedido Cancelado / Recusado',
    trigger: 'Sem NF e Obs contém "cancelado", "fora de contrato", "portfolio", "formalizacao"',
    obsExample: 'Mantém a observação de cancelamento'
  },
  {
    slug: 'desc_nao_recebido',
    label: 'Pedido Não Recebido / Não Migrou',
    trigger: 'Sem pedido/NF e Obs contém "migrou"',
    obsExample: 'dd/mm: Pedido nao migrou no ARIBA'
  },
  {
    slug: 'desc_descontinuado',
    label: 'Item Descontinuado',
    trigger: 'Observação contém "descontinuado"',
    obsExample: 'Mantém a observação de descontinuação'
  },
  {
    slug: 'desc_fora_lt',
    label: 'Pedido Fora do Lead Time',
    trigger: 'Com NF, porém Data Entrega Original menor que o SLA da loja',
    obsExample: 'dd/mm: OC fora do leadtime, entrega prevista para dd/mm'
  }
];

export function normalizeText(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Motivos que valem como correspondência exata para as intenções criadas com o rastreio da transportadora.
 * Complementam o mapa da aba Parametros (que não tem essas intenções); o mapa do usuário continua valendo.
 */
export const DEFAULT_SLUG_MAP = [
  { slug: 'desc_entrega_parcial', desc: '11. Fornecedor: Entrega parcial' },
  { slug: 'desc_entrega_parcial', desc: '11 - Entrega parcial' },
  { slug: 'desc_recusa', desc: '12. Unidade: Recusa no recebimento' },
  { slug: 'desc_recusa', desc: '12 - Recusa no recebimento' },
  { slug: 'desc_transportadora', desc: '2. Fornecedor: Atraso na entrega' },
  { slug: 'desc_transportadora', desc: '2 - Atraso do Fornecedor' },
  { slug: 'desc_transportadora', desc: 'Fornecedor - Problemas com transportadora' },
  { slug: 'desc_transportadora', desc: 'Fornecedor: Problemas com Transportadora (Informar o Prazo)' }
];

/** Palavras procuradas no nome do motivo do cliente, com peso, para sugerir o motivo de cada situação. */
export const DEFAULT_PALAVRAS_MOTIVO = {
  desc_entrega_parcial: [
    ['entrega parcial', 10],
    ['faturamento parcial', 10],
    ['recebido parcial', 9],
    ['recebimento parcial', 9],
    ['parcialmente', 8],
    ['atendimento em rateio', 7],
    ['parcial', 6]
  ],
  desc_recusa: [
    ['recusa no recebimento', 10],
    ['nf recusada', 10],
    ['devolucao recusa', 10],
    ['recusado devolvido', 10],
    ['processo de devolucao', 9],
    ['devolucao', 8],
    ['recusa', 7]
  ],
  desc_transportadora: [
    ['problemas com transportadora', 10],
    ['problemas com a transportadora', 10],
    ['atraso na entrega', 8],
    ['atraso do fornecedor', 7],
    ['transportadora', 6],
    ['atraso', 5]
  ],
  desc_entregue: [
    ['produto entregue', 10],
    ['pedido entregue', 10],
    ['material entregue', 10],
    ['entrega realizada', 9],
    ['entrega no prazo', 7],
    ['ja entregue', 8],
    ['recebimento recebido', 5],
    ['recebido total', 6],
    ['entregue', 5]
  ],
  desc_faturado: [
    ['pedido faturado', 10],
    ['produto faturado', 10],
    ['em rota de entrega', 9],
    ['em rota', 8],
    ['transito', 7],
    ['transportadora', 5],
    ['faturado', 6]
  ],
  desc_faturamento: [
    ['processo de faturamento', 10],
    ['em faturamento', 9],
    ['entrega no prazo', 8],
    ['pedido confirmado', 7],
    ['entrega programada', 7],
    ['atraso da operacao interna', 5],
    ['atraso na entrega', 4]
  ],
  desc_na_data: [
    ['sera entregue na data', 10],
    ['entregue na data', 9],
    ['entrega no prazo', 8],
    ['pedido confirmado', 7],
    ['entrega programada', 7],
    ['na data acordada', 8]
  ],
  desc_embalagem: [
    ['ajuste de quantidade', 10],
    ['adequacao oc quantidade', 10],
    ['adequacao embalagem', 10],
    ['caixaria', 10],
    ['ajustar quantidade', 9],
    ['qtde', 6],
    ['quantidade', 5],
    ['embalagem', 6]
  ],
  desc_valor: [
    ['ajuste de valor', 10],
    ['adequacao oc preco', 10],
    ['adequacao preco', 10],
    ['divergencia de valor', 9],
    ['erro no contrato', 7],
    ['ajustar valor', 9],
    ['valor', 6],
    ['preco', 6]
  ],
  desc_falta: [
    ['falta no fabricante', 10],
    ['item em falta', 10],
    ['produto em falta', 10],
    ['em falta', 8],
    ['ruptura', 7],
    ['falta', 5]
  ],
  desc_indisponivel: [
    ['indisponibilidade de estoque', 10],
    ['indisponibilidade do produto', 9],
    ['sem estoque', 9],
    ['estoque insuficiente', 8],
    ['falta no estoque', 8],
    ['item em falta', 6],
    ['indisponib', 6]
  ],
  desc_cancelado: [
    ['pedido cancelado', 10],
    ['cancelar oc', 10],
    ['oc cancelada', 10],
    ['cancelar pedido', 9],
    ['cancelado', 7],
    ['erro no contrato', 6],
    ['recusa', 5]
  ],
  desc_nao_recebido: [
    ['nao recebemos o pedido', 10],
    ['nao recebeu o pedido', 10],
    ['ordem de compra nao recebida', 10],
    ['nao localizado', 9],
    ['nao recebido', 9],
    ['nao localiza a oc', 9],
    ['nao integrado', 8],
    ['falha no envio', 7]
  ],
  desc_descontinuado: [
    ['item descontinuado', 10],
    ['produto descontinuado', 10],
    ['descontinuado', 9]
  ],
  desc_fora_lt: [
    ['fora do lt', 10],
    ['fora do lead time', 10],
    ['fora do leadtime', 10],
    ['atraso da operacao interna', 6],
    ['fora da janela', 7],
    ['nova data de entrega', 6],
    ['atraso na entrega', 5]
  ]
};

/** Palavras que, na observação, indicam a situação. A ordem importa: vale a primeira que aparecer. */
export const DEFAULT_PALAVRAS_TEXTO = {
  desc_descontinuado: ['descontinuado'],
  desc_entrega_parcial: ['entrega parcial', 'faturamento parcial'],
  desc_recusa: ['entrega recusada', 'recusada no recebimento', 'devolucao'],
  desc_transportadora: ['atraso na transportadora'],
  desc_cancelado: ['fora de contrato', 'portfolio', 'portifolio', 'fora de sp', 'formalizacao', 'cancelado', 'recusado'],
  desc_nao_recebido: ['migrou', 'nao recebido', 'nao localizado'],
  desc_embalagem: ['multiplo', 'caixaria', 'ajustar quantidade'],
  desc_valor: ['ajustar valor', 'valor correto'],
  desc_falta: ['em falta', 'sem previsao', 'normalizacao'],
  desc_entregue: ['entregue'],
  desc_fora_lt: ['fora do leadtime', 'fora do lt'],
  desc_faturamento: ['entrega prevista']
};

/** true se o texto (já normalizado) contém alguma das palavras. */
export const contemAlguma = (norm, palavras = []) =>
  palavras.some((p) => {
    const n = normalizeText(p);
    return n && norm.includes(n);
  });

/**
 * Detecta intenção/slug provável a partir de uma frase de observação (ex: digitada ou escolhida no combobox).
 */
export function inferSlugFromObservationText(text, palavras = DEFAULT_PALAVRAS_TEXTO) {
  const norm = normalizeText(text);
  if (!norm) return null;
  return Object.keys(palavras).find((slug) => contemAlguma(norm, palavras[slug])) || null;
}

export class MotiveResolver {
  /**
   * @param {Object} params
   * @param {Array<{codCliente:string, cliente:string, codigo:string, desc:string}>} params.motivos
   * @param {Array<{desc:string, slug:string}>} params.motiveSlugMap
   * @param {Array<{desc:string, slug:string}>} [params.mapaPadrao] complemento de fábrica; o app passa [] porque já o inclui no mapa editável
   * @param {Object<string, Object<string, string>>} params.overrides  // { [codCliente]: { [slug]: codigo } }
   */
  constructor({ motivos = [], motiveSlugMap = [], mapaPadrao = DEFAULT_SLUG_MAP, overrides = {}, parametros = {} } = {}) {
    this.palavrasMotivo = parametros.palavrasMotivo || DEFAULT_PALAVRAS_MOTIVO;
    this.palavrasTexto = parametros.palavrasTexto || DEFAULT_PALAVRAS_TEXTO;
    this.byClient = new Map();
    this.byClientCode = new Map();
    this.clientNames = new Map();
    this.overrides = overrides || {};

    // Mapa normalizado desc -> Set<slug> vindo da aba Parametros
    this.exactDescToSlugs = new Map();
    for (const item of [...mapaPadrao, ...(motiveSlugMap || [])]) {
      const n = normalizeText(item.desc);
      if (!n || !item.slug) continue;
      if (!this.exactDescToSlugs.has(n)) this.exactDescToSlugs.set(n, new Set());
      this.exactDescToSlugs.get(n).add(item.slug);
    }

    for (const m of motivos) {
      const cli = String(m.codCliente ?? '').trim();
      const codigo = String(m.codigo ?? '').trim();
      const desc = String(m.desc ?? '').trim();
      if (!cli || !codigo) continue;

      if (!this.byClient.has(cli)) this.byClient.set(cli, []);
      if (!this.byClientCode.has(cli)) this.byClientCode.set(cli, new Map());
      if (m.cliente && !this.clientNames.has(cli)) this.clientNames.set(cli, m.cliente);

      const entry = {
        codCliente: cli,
        cliente: m.cliente || '',
        codigo,
        desc,
        normDesc: normalizeText(desc)
      };
      this.byClient.get(cli).push(entry);
      this.byClientCode.get(cli).set(codigo, entry);
      if (desc) {
        this.byClientCode.get(cli).set(entry.normDesc, entry);
      }
    }
  }

  /** Situação indicada pelo texto da observação, com as palavras configuradas pela equipe. */
  inferSlug(text) {
    return inferSlugFromObservationText(text, this.palavrasTexto);
  }

  getClientMotives(codCliente) {
    return this.byClient.get(String(codCliente ?? '').trim()) || [];
  }

  getClientName(codCliente) {
    return this.clientNames.get(String(codCliente ?? '').trim()) || '';
  }

  findByCodeOrDesc(codCliente, codeOrDesc) {
    const cli = String(codCliente ?? '').trim();
    const map = this.byClientCode.get(cli);
    if (!map) return null;
    const raw = String(codeOrDesc ?? '').trim();
    if (!raw) return null;
    const direct = map.get(raw) || map.get(normalizeText(raw));
    if (direct) return direct;
    const dashMatch = raw.match(/^(\d+)\s*-\s*(.+)$/);
    if (dashMatch) {
      return map.get(dashMatch[1]) || map.get(normalizeText(dashMatch[2])) || null;
    }
    return null;
  }

  /**
   * Resolve o motivo para `(codCliente, slug)`:
   * - 'confirmed': existe override salvo pelo usuário
   * - 'exact': correspondência exata pela tabela Parametros (única)
   * - 'review': correspondência exata porém com códigos duplicados no CSV do cliente
   * - 'suggested': sugestão semântica por palavras-chave (para o usuário revisar)
   * - 'missing': cliente ou motivo não encontrado
   */
  resolve(codCliente, slug) {
    const cli = String(codCliente ?? '').trim();
    if (!cli || !slug) {
      return { codigo: '', desc: '', confidence: 'missing', candidates: [] };
    }

    const clientMotives = this.getClientMotives(cli);
    if (clientMotives.length === 0) {
      return { codigo: '', desc: '', confidence: 'missing', candidates: [] };
    }

    // 1. Override confirmado pelo usuário
    const overrideCode = this.overrides?.[cli]?.[slug];
    if (overrideCode) {
      const found = clientMotives.find((m) => m.codigo === String(overrideCode));
      if (found) {
        return {
          codigo: found.codigo,
          desc: found.desc,
          confidence: 'confirmed',
          candidates: [found]
        };
      }
    }

    // 2. Match exato via Parametros
    const exactMatches = clientMotives.filter((m) => {
      const slugs = this.exactDescToSlugs.get(m.normDesc);
      return slugs && slugs.has(slug);
    });

    if (exactMatches.length === 1) {
      return {
        codigo: exactMatches[0].codigo,
        desc: exactMatches[0].desc,
        confidence: 'exact',
        candidates: exactMatches
      };
    }

    if (exactMatches.length > 1) {
      return {
        codigo: exactMatches[0].codigo,
        desc: exactMatches[0].desc,
        confidence: 'review',
        candidates: exactMatches
      };
    }

    // 3. Sugestão semântica por palavras-chave
    const rules = this.palavrasMotivo[slug] || [];
    const scored = [];
    for (const m of clientMotives) {
      let score = 0;
      for (const [kw, weight] of rules) {
        if (m.normDesc.includes(normalizeText(kw))) {
          score = Math.max(score, weight);
        }
      }
      if (score > 0) scored.push({ motive: m, score });
    }

    if (scored.length > 0) {
      scored.sort((a, b) => b.score - a.score || a.motive.desc.length - b.motive.desc.length);
      const best = scored[0].motive;
      return {
        codigo: best.codigo,
        desc: best.desc,
        confidence: 'suggested',
        candidates: scored.slice(0, 5).map((s) => s.motive)
      };
    }

    return { codigo: '', desc: '', confidence: 'missing', candidates: [] };
  }

  /**
   * Gera mapa de revisão por cliente para um conjunto de pares (codCliente, slug) usados no lote.
   */
  buildReviewMatrix(clientCodes) {
    const matrix = [];
    for (const cli of clientCodes) {
      const motives = this.getClientMotives(cli);
      if (motives.length === 0) continue;
      const clientName = this.getClientName(cli);
      const slugs = {};
      for (const { slug } of INTENT_SLUGS) {
        slugs[slug] = this.resolve(cli, slug);
      }
      matrix.push({ codCliente: cli, cliente: clientName, slugs, totalMotives: motives.length });
    }
    return matrix;
  }

  /**
   * Versão tabular detalhada para a tela de Revisão de Motivos (1 linha por par Cliente x Intenção).
   */
  buildFlatReviewRows(clientCodes) {
    const rows = [];
    for (const rawCli of clientCodes) {
      const cli = String(rawCli ?? '').trim();
      const motives = this.getClientMotives(cli);
      const clientName = this.getClientName(cli);
      for (const intent of INTENT_SLUGS) {
        const res = motives.length > 0
          ? this.resolve(cli, intent.slug)
          : { codigo: '', desc: '', confidence: 'missing', candidates: [] };
        rows.push({
          codCliente: cli,
          cliente: clientName,
          slug: intent.slug,
          label: intent.label,
          trigger: intent.trigger || '',
          obsExample: intent.obsExample || '',
          codigo: res.codigo,
          desc: res.desc,
          confidence: res.confidence,
          candidates: res.candidates
        });
      }
    }
    return rows;
  }
}
