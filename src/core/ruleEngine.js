/**
 * Motor de Regras de Negócio GTplan (Client-Side Pure Engine).
 * Refatora integralmente a lógica dos Botões 1-4 para processamento multi-cliente em memória.
 */

import {
  addWorkdays,
  addCalendarDays,
  diffCalendarDays,
  formatBRDate,
  formatShortBRDate,
  makeUtcDate,
  maxDate,
  parseAnyDate,
  todayUtc
} from './dates.js';
import { GTPLAN_COLUMNS } from './csv.js';
import { contemAlguma, normalizeText } from './motiveResolver.js';
import { DEFAULT_PARAMETROS, preencher } from './parametros.js';
import { criarCalendario, localDoFeriado } from './feriados.js';
import { resolvePrazoUf } from './prazosUf.js';
import { compilarRegras, textoDaRegra } from './regrasCustom.js';
import { findHeaderRow, rowsToObjects } from './xlsxReader.js';

/** Abas da planilha bimestreamil.xlsx usadas pelo app. */
export const TOTVS_SHEET_NAMES = ['Dados Simplificados', 'AjusteRemessa', 'SemContrato', 'LojasNoGtplan', 'leadtime', 'Bimestre'];

/**
 * Converte as abas lidas pelo xlsxReader em objetos por cabeçalho.
 * A "Bimestre" tem título acima do cabeçalho (linha 2); as demais começam na linha 1.
 */
export function totvsSheetsToObjects(sheetsRaw = {}) {
  const out = {};
  for (const name of TOTVS_SHEET_NAMES) {
    const rows = sheetsRaw[name] || [];
    const header = name === 'Bimestre' ? findHeaderRow(rows, ['Pedido', 'Produto', 'Nota Fiscal']) ?? 2 : 1;
    out[name] = rowsToObjects(rows, header);
  }
  return out;
}

function parsePtBrNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  const s = String(val ?? '').trim();
  if (!s) return NaN;
  // Se tiver vírgula e ponto: decide qual é separador decimal
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      return Number(s.replace(/\./g, '').replace(',', '.'));
    }
    return Number(s.replace(/,/g, ''));
  }
  if (s.includes(',')) return Number(s.replace(',', '.'));
  return Number(s);
}

function formatMoney(num, decimals = 2) {
  if (!Number.isFinite(num)) return '';
  return num.toFixed(decimals).replace('.', ',');
}

function pad6(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/^\d+$/.test(s)) return s.padStart(6, '0');
  return s;
}

function stripLeadingZeros(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  return s.replace(/^0+/, '') || '0';
}

function normalizeOcToken(val) {
  const s = String(val ?? '').trim();
  if (!s || s === '0') return '';
  return s;
}

/**
 * OCs citadas na "Msg. Nota" do TOTVS (Dasa e outros clientes que não preenchem a coluna OC).
 * Formatos vistos: "OC 593248", "594464", "OC 594409 - 594406" (várias OCs), "OC 533265 BKP".
 * Ignora números logo após "NF"/"NOTA" (ex.: "COMPLEMENTO ICMS NF 1800260").
 */
export function extractOcsFromMsgNota(text) {
  const s = String(text ?? '');
  const out = [];
  for (const m of s.matchAll(/\d{5,12}/g)) {
    const before = s.slice(Math.max(0, m.index - 8), m.index).toUpperCase();
    if (/\b(NF|NFE|NOTA)\W*$/.test(before)) continue;
    if (!out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

/**
 * Extrai conteúdo da observação ignorando prefixo de data "dd/mm: " (ou primeiros 7 chars).
 */
export function stripDatePrefix(obs) {
  const s = String(obs ?? '').trim();
  if (!s) return '';
  const m = s.match(/^\d{2}\/\d{2}\s*:\s*(.*)$/);
  if (m) return m[1].trim();
  return s;
}

/**
 * Classifica o texto livre do "Status Transportadora" (Medicalog, Quick, SSW, Minuano...).
 * @returns {'entregue'|'ressalva'|'recusa'|'devolucao'|'em_transito'|'ocorrencia'|'sem_info'}
 *   entregue    entrega confirmada ("Entregue Em" preenchido ou texto de entrega realizada)
 *   ressalva    entregue com restrição, ressalva ou parcial
 *   recusa      cliente recusou o recebimento
 *   devolucao   mercadoria voltando (devolução)
 *   em_transito NF com a transportadora, ainda não entregue
 *   ocorrencia  problema no transporte (avaria, extravio, pedido cancelado na transportadora...)
 *   sem_info    sem NF, consulta falhou, NF não localizada ou status não confiável
 */
export function classifyCarrierStatus(status, { entregueEm = null, previsao = null } = {}) {
  const s = normalizeText(status);
  if (!s) return entregueEm ? 'entregue' : 'sem_info';
  // "CONFERIR: SSW devolveu a NF 123": a consulta trouxe outra NF, então o status não é desta
  if (/^conferir\b/.test(s)) return 'sem_info';
  if (/\bdevoluc|\bdevolvid/.test(s)) return 'devolucao';
  if (/\brecus/.test(s)) return 'recusa';
  if (/ressalva|restricao|parcial/.test(s)) return 'ressalva';
  if (entregueEm) return 'entregue';
  if (/avaria|extravi|sinistr|roubo|cancelad|retid|apreendid|endereco|ausente|fechad|reentrega|impedid/.test(s)) return 'ocorrencia';
  if (/entrega realizada|mercadoria entregue|realizada normalmente|comprovante de entrega|^entregue\b/.test(s)) return 'entregue';
  if (/sem nf|falha na consulta|sem ocorrencia|nao localizad|nao mapead|nao encontrad/.test(s)) return 'sem_info';
  if (/ainda nao entregue|chegada|saida|rota|transferencia|transporte|conhecimento|\bcte\b|despacho|transbordo|coleta|transito|unidade|embarque|descarregamento/.test(s)) {
    return 'em_transito';
  }
  return previsao ? 'em_transito' : 'sem_info';
}

/** Acha o nome real de cada coluna no cabeçalho, sem depender de acento ou maiúsculas. */
function pickColumns(rows, aliases) {
  const byNorm = new Map(Object.keys(rows[0] || {}).map((k) => [normalizeText(k), k]));
  const out = {};
  for (const [field, names] of Object.entries(aliases)) {
    out[field] = names.map((n) => byNorm.get(normalizeText(n))).find(Boolean) || null;
  }
  return out;
}

const BIMESTRE_COLUMNS = {
  pedido: ['Pedido'],
  produto: ['Produto'],
  nf: ['Nota Fiscal'],
  situacao: ['Situação'],
  transportadora: ['Transportadora'],
  cidade: ['Cidade', 'Município'],
  status: ['Status Transportadora'],
  ultimaOcorrencia: ['Última Ocorrência'],
  previsao: ['Previsão Entrega', 'Previsão de Entrega'],
  entregueEm: ['Entregue Em'],
  rastreio: ['Rastreio'],
  comprovante: ['Comprovante']
};

/**
 * Aba "Bimestre": situação do pedido no TOTVS e rastreio da transportadora, por Pedido|Produto.
 * @returns {Map<string, object[]>}
 */
export function indexLogistica(bimestreRows = []) {
  const out = new Map();
  if (!bimestreRows.length) return out;
  const col = pickColumns(bimestreRows, BIMESTRE_COLUMNS);
  const get = (row, f) => (col[f] ? String(row[col[f]] ?? '').trim() : '');
  const link = (row, f) => (col[f] && row.__links?.[col[f]]) || '';

  for (const row of bimestreRows) {
    const pedido = get(row, 'pedido');
    const produto = pad6(get(row, 'produto'));
    if (!pedido || !produto) continue;
    const status = get(row, 'status');
    const entregueEm = parseAnyDate(get(row, 'entregueEm'));
    const previsao = parseAnyDate(get(row, 'previsao'));
    const nfDigits = stripLeadingZeros(get(row, 'nf'));
    const info = {
      nf: /^\d+$/.test(nfDigits) && nfDigits !== '0' ? nfDigits : '',
      situacao: get(row, 'situacao'),
      transportadora: get(row, 'transportadora').replace(/^\d+\s+/, ''),
      cidade: get(row, 'cidade'),
      status,
      ultimaOcorrencia: parseAnyDate(get(row, 'ultimaOcorrencia')),
      previsao,
      entregueEm,
      rastreioUrl: link(row, 'rastreio'),
      comprovanteUrl: link(row, 'comprovante'),
      categoria: classifyCarrierStatus(status, { entregueEm, previsao })
    };
    const k = `${pedido}|${produto}`;
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(info);
  }
  return out;
}

/** Cidade de cada loja (cliente|loja), para o item que não está na aba Bimestre. */
function indexCidades(bimestreRows = []) {
  const col = pickColumns(bimestreRows, { cliente: ['Cliente'], loja: ['Loja'], cidade: ['Cidade', 'Município'] });
  const out = new Map();
  if (!col.cliente || !col.loja || !col.cidade) return out;
  for (const row of bimestreRows) {
    const k = `${stripLeadingZeros(row[col.cliente])}|${stripLeadingZeros(row[col.loja])}`;
    const cidade = String(row[col.cidade] ?? '').trim();
    if (cidade && !out.has(k)) out.set(k, cidade);
  }
  return out;
}

/** Mesma OC/produto pode ter mais de um item no pedido: fica com o da mesma NF. */
function pickLogistica(list, notaFiscal) {
  if (!list?.length) return null;
  const nf = stripLeadingZeros(notaFiscal);
  const nfKey = /^\d+$/.test(nf) && nf !== '0' ? nf : '';
  return list.find((l) => l.nf === nfKey) || list[0];
}

export function indexTotvsWorkbook(sheets) {
  const dadosSimp = sheets['Dados Simplificados'] || [];
  const ajusteRem = sheets['AjusteRemessa'] || [];
  const semContrato = sheets['SemContrato'] || [];
  const lojasGtplan = sheets['LojasNoGtplan'] || [];
  const leadtimeSheet = sheets['leadtime'] || [];
  const logByPedProd = indexLogistica(sheets['Bimestre'] || []);

  const byProdOc = new Map();
  const byProdToken = new Map();
  const byOc = new Map();
  const descByProduto = new Map(); // CBS -> descrição no TOTVS (para o múltiplo "(N)")

  for (const row of dadosSimp) {
    const pedido = String(row['Pedido'] ?? '').trim();
    const produto = pad6(row['Produto']);
    if (!pedido && !produto) continue;

    const oc = normalizeOcToken(row['OC']);
    const msgNota = String(row['Msg. Nota'] ?? '').trim();
    const parsedRow = {
      pedido,
      cliente: String(row['Cliente'] ?? '').trim(),
      loja: String(row['Loja'] ?? '').trim(),
      produto,
      descrProdut: String(row['Descr.Produt'] ?? '').trim(),
      saldoDisp: parsePtBrNumber(row['Saldo Disp.']),
      bloqEstoque: String(row['Bloq.Estoque'] ?? '').trim(),
      emissaoNf: parseAnyDate(row['Emissao NF']),
      notaFiscal: String(row['Nota Fiscal'] ?? '').trim(),
      dataEntrega: parseAnyDate(row['Data Entrega']),
      msgNota,
      estado: String(row['Estado'] ?? '').trim().toUpperCase(),
      oc,
      valorUnit: parsePtBrNumber(row['Valor Unit']),
      qntdEmbalagem: Math.max(1, parsePtBrNumber(row['Qntd Embalagem']) || 1),
      rupturaRaw: String(row['Ruptura'] ?? '').trim(),
      logistica: null
    };
    parsedRow.logistica = pickLogistica(logByPedProd.get(`${pedido}|${produto}`), parsedRow.notaFiscal);

    if (produto && parsedRow.descrProdut && !descByProduto.has(produto)) {
      descByProduto.set(produto, parsedRow.descrProdut);
    }

    // Índice por OC (para sugerir qual CBS o TOTVS faturou quando a linha não cruza)
    const addToOc = (ocKey) => {
      if (!byOc.has(ocKey)) byOc.set(ocKey, []);
      const list = byOc.get(ocKey);
      if (!list.includes(parsedRow)) list.push(parsedRow);
    };

    // 1º a coluna OC (Amil)
    if (produto && oc) {
      const k = `${produto}|${oc}`;
      if (!byProdOc.has(k)) byProdOc.set(k, []);
      byProdOc.get(k).push(parsedRow);
      addToOc(oc);
    }

    // 2º as OCs escritas na Msg. Nota (Dasa: coluna OC vazia; pode haver mais de uma OC)
    if (produto && msgNota) {
      for (const tok of extractOcsFromMsgNota(msgNota)) {
        const k = `${produto}|${tok}`;
        if (!byProdToken.has(k)) byProdToken.set(k, []);
        byProdToken.get(k).push(parsedRow);
        addToOc(tok);
      }
    }
  }

  const ajusteRemessaByNf = new Map();
  for (const row of ajusteRem) {
    const nfRaw = String(row['NOTA FISCAL'] ?? '').trim();
    const dataAj = parseAnyDate(row['DATA AJUSTADA']);
    if (!nfRaw || !dataAj) continue;
    const nfNoZero = stripLeadingZeros(nfRaw);
    const existing = ajusteRemessaByNf.get(nfNoZero);
    if (existing) {
      existing.duplicate = true;
    } else {
      ajusteRemessaByNf.set(nfNoZero, { date: dataAj, duplicate: false });
    }
  }

  const semContratoByCbs = new Map();
  for (const row of semContrato) {
    const cbs = pad6(row['MATERIAL_CBS']);
    const preco = parsePtBrNumber(row['PRECO_LISTA']);
    if (cbs && Number.isFinite(preco) && preco > 0) {
      semContratoByCbs.set(cbs, preco);
    }
  }

  const lojasByClienteLoja = new Map();
  for (const row of lojasGtplan) {
    const lk = String(row['LK'] ?? '').trim();
    const matriz = String(row['MATRIZ'] ?? '').trim();
    const loja = String(row['LOJA'] ?? '').trim();
    const estab = String(row['ESTAB'] ?? '').trim();
    const nomeCli = String(row['CLIENTE'] ?? '').trim();
    if (lk) lojasByClienteLoja.set(lk, { estab, nomeCli });
    if (matriz && loja) {
      lojasByClienteLoja.set(`${matriz.padStart(9, '0')}${loja.padStart(4, '0')}`, { estab, nomeCli });
      lojasByClienteLoja.set(`${stripLeadingZeros(matriz)}|${stripLeadingZeros(loja)}`, { estab, nomeCli });
    }
  }

  const leadtimeUF = {};
  for (const row of leadtimeSheet) {
    const uf = String(row['Estado'] ?? '').trim().toUpperCase();
    const sla = Number(row['SLA']);
    if (uf && Number.isFinite(sla)) leadtimeUF[uf] = sla;
  }

  return {
    byProdOc,
    byProdToken,
    byOc,
    descByProduto,
    ajusteRemessaByNf,
    semContratoByCbs,
    lojasByClienteLoja,
    leadtimeUF,
    cidadeByLoja: indexCidades(sheets['Bimestre'] || []),
    hasLogistica: logByPedProd.size > 0,
    stats: {
      dadosSimplificados: dadosSimp.length,
      ajusteRemessa: ajusteRem.length,
      semContrato: semContrato.length,
      bimestre: (sheets['Bimestre'] || []).length
    }
  };
}

/** Chave estável de um item da base todasBases (usada para ocultar/editar itens da base). */
export function baseDeParaKey(entry) {
  return `${String(entry?.codItem ?? '').trim()}|${pad6(entry?.codCBS)}`;
}

/** Valor mais frequente de uma lista de números (empate: o que apareceu primeiro). */
function modeOf(values) {
  const count = new Map();
  for (const v of values) count.set(v, (count.get(v) || 0) + 1);
  let best = null;
  let bestN = 0;
  for (const [v, n] of count) {
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return best;
}

/**
 * Múltiplo escrito na descrição do produto CBS, entre parênteses: "SONDA ... MARK MED (10)" -> 10,
 * "LANCETA SAFE-T PRO UNO ACCU-CHEK (200)" -> 200, "TORNEIRA ... (100)(CA)" -> 100.
 * Só vale número puro entre parênteses (usa o último). Números soltos no fim são ignorados
 * de propósito: costumam ser a referência do item, não a caixaria. "(24MIN)" também é ignorado.
 */
export function multFromDescription(desc) {
  const all = [...String(desc ?? '').matchAll(/\(\s*(\d{1,5})\s*\)/g)];
  if (!all.length) return null;
  const n = Number(all[all.length - 1][1]);
  return n >= 1 ? n : null;
}

/**
 * Múltiplo (caixaria) é uma propriedade do CÓDIGO CBS, não de cada vínculo.
 * Ordem de decisão:
 *   1. valor definido pelo usuário para o CBS (cbsMult)
 *   2. planilha todasBases (valor mais frequente)
 *   3. "(N)" no fim da descrição do produto CBS (planilha ou TOTVS)
 *   4. vínculos manuais (valor mais frequente)
 *   5. nenhum → na linha usa o "(N)" da descrição do TOTVS ou a "Qntd Embalagem"
 * Assim um vínculo cadastrado por engano com múltiplo errado não "vence" a base.
 * Quando planilha, descrição e vínculos discordam, o CBS fica marcado como divergente.
 *
 * @param {Map<string,string>|Object} [extraDescByCbs] descrições extras por CBS (ex.: do TOTVS)
 * @returns {Map<string, {mult:number|null, source:string, values:number[], conflict:boolean, descMult:number|null}>}
 */
export function resolveCbsMultipliers(todasBases = [], customDePara = [], cbsMult = {}, extraDescByCbs = null) {
  const fromBase = new Map();
  const fromCustom = new Map();
  const descByCbs = new Map();
  const push = (map, e) => {
    const cbs = pad6(e?.codCBS);
    const m = Number(e?.mult);
    if (!cbs || !Number.isFinite(m) || m < 1) return;
    if (!map.has(cbs)) map.set(cbs, []);
    map.get(cbs).push(Math.round(m));
  };
  for (const b of todasBases) {
    push(fromBase, b);
    const cbs = pad6(b?.codCBS);
    if (cbs && b.descCBS && !descByCbs.has(cbs)) descByCbs.set(cbs, b.descCBS);
  }
  for (const c of customDePara) push(fromCustom, c);
  const extra = extraDescByCbs instanceof Map ? extraDescByCbs : new Map(Object.entries(extraDescByCbs || {}));
  for (const [cbs, d] of extra) if (d && !descByCbs.has(pad6(cbs))) descByCbs.set(pad6(cbs), d);

  const all = new Set([
    ...fromBase.keys(),
    ...fromCustom.keys(),
    ...Object.keys(cbsMult || {}).map(pad6),
    ...[...descByCbs.keys()].filter((c) => multFromDescription(descByCbs.get(c)) != null)
  ]);
  const out = new Map();
  for (const cbs of all) {
    const baseVals = fromBase.get(cbs) || [];
    const customVals = fromCustom.get(cbs) || [];
    const descMult = multFromDescription(descByCbs.get(cbs));
    const values = [...new Set([...baseVals, ...(descMult != null ? [descMult] : []), ...customVals])];
    const override = Number(cbsMult?.[cbs]);
    let mult = null;
    let source = '';
    if (Number.isFinite(override) && override >= 1) {
      mult = Math.round(override);
      source = 'definido';
    } else if (baseVals.length) {
      mult = modeOf(baseVals);
      source = 'todasBases';
    } else if (descMult != null) {
      mult = descMult;
      source = 'descricao';
    } else if (customVals.length) {
      mult = modeOf(customVals);
      source = 'manual';
    }
    // Se o usuário já definiu o múltiplo do CBS, a divergência está resolvida
    out.set(cbs, { mult, source, values, descMult, conflict: values.length > 1 && source !== 'definido' });
  }
  return out;
}

export function buildDeParaIndex(todasBases = [], customDePara = [], { cbsMult = {}, hiddenBase = [], totvsDescByCbs = null } = {}) {
  // Itens da base que o usuário excluiu/substituiu em "Consultar bases"
  const hidden = new Set(hiddenBase);
  const visibleBase = hidden.size ? todasBases.filter((b) => !hidden.has(baseDeParaKey(b))) : todasBases;
  const multByCbs = resolveCbsMultipliers(visibleBase, customDePara, cbsMult, totvsDescByCbs);
  const byClientItem = new Map(); // codCliente|codItem -> item
  const byConcat = new Map();     // codItem+descItem -> item[]
  const byCodItem = new Map();    // codItem -> item[]
  const byDesc = new Map();       // normDesc -> item[]
  const byCbs = new Map();        // codCBS6 -> item
  const validCbsSet = new Set();

  const registerBase = (entry, manual = false) => {
    const codCBS = pad6(entry.codCBS);
    if (!codCBS) return;
    const item = {
      codItem: String(entry.codItem ?? '').trim(),
      descItem: String(entry.descItem ?? '').trim(),
      normDesc: normalizeText(entry.descItem),
      codCBS,
      descCBS: String(entry.descCBS ?? '').trim(),
      // Múltiplo vem do CÓDIGO CBS (mesmo valor em todos os vínculos); null = usar TOTVS
      mult: multByCbs.get(codCBS)?.mult ?? null,
      codCliente: entry.codCliente ? String(entry.codCliente).trim() : '',
      manual,
      criadoEm: manual ? Date.parse(entry.createdAt) || 0 : 0
    };
    validCbsSet.add(codCBS);
    if (!byCbs.has(codCBS)) byCbs.set(codCBS, item);

    if (item.codCliente && item.codItem) {
      const ck = `${item.codCliente}|${item.codItem}`;
      if (!byClientItem.has(ck)) byClientItem.set(ck, []);
      // Um item GTplan pode ter vários CBS (ex.: TOTVS fatura com código substituto)
      if (!byClientItem.get(ck).some((x) => x.codCBS === codCBS)) byClientItem.get(ck).push(item);
      // Vínculo exclusivo de um cliente não pode valer para os outros
      return;
    }

    if (item.codItem && item.descItem) {
      const cKey = `${item.codItem}|${item.normDesc}`;
      if (!byConcat.has(cKey)) byConcat.set(cKey, []);
      byConcat.get(cKey).push(item);
    }
    if (item.codItem) {
      if (!byCodItem.has(item.codItem)) byCodItem.set(item.codItem, []);
      byCodItem.get(item.codItem).push(item);
    }
    if (item.normDesc) {
      if (!byDesc.has(item.normDesc)) byDesc.set(item.normDesc, []);
      byDesc.get(item.normDesc).push(item);
    }
  };

  // Os vínculos do usuário entram primeiro: quando o item também está na planilha, vale o do usuário
  // (inclusive o vínculo "para todos os clientes"; o exclusivo de um cliente vem antes de todos)
  for (const c of customDePara) registerBase(c, true);
  for (const b of visibleBase) registerBase(b);

  return { byClientItem, byConcat, byCodItem, byDesc, byCbs, validCbsSet, multByCbs };
}

export function buildHospitalIndex(hospitais = [], customRules = {}) {
  const byClientLoja = new Map();
  const byEstab = new Map();

  for (const h of hospitais) {
    const entry = {
      estab: String(h.estab ?? '').trim(),
      nome: String(h.nome ?? '').trim(),
      uf: String(h.uf ?? '').trim().toUpperCase(),
      sla: Math.max(1, Number(h.sla) || 1)
    };
    if (h.concat2) byClientLoja.set(String(h.concat2).trim(), entry);
    if (h.codCliente && h.loja) {
      const k = `${stripLeadingZeros(h.codCliente)}|${stripLeadingZeros(h.loja)}`;
      byClientLoja.set(k, entry);
      byClientLoja.set(`${String(h.codCliente).padStart(9, '0')}${String(h.loja).padStart(4, '0')}`, entry);
    }
    if (entry.estab) byEstab.set(normalizeText(entry.estab), entry);
    if (entry.nome) byEstab.set(normalizeText(entry.nome), entry);
  }

  return { byClientLoja, byEstab, customRules };
}

function resolveSlaAndRule({ codCliente, estab, totvsRow, hospitalIdx, leadtimeUF, prazosUF = null, cidadeByLoja = null, clientRules = {}, parametros = DEFAULT_PARAMETROS }) {
  let sla = parametros.prazoPadrao;
  let uf = totvsRow?.estado || '';
  let source = 'default';
  let origem = 'padrão (sem cadastro do cliente nem do estado)';

  // 1. Tenta regra customizada por Cód. Cliente + Estab ou só Estab
  const estabNorm = normalizeText(estab);
  const cliKey = String(codCliente ?? '').trim();

  if (totvsRow) {
    const kPad = `${totvsRow.cliente.padStart(9, '0')}${totvsRow.loja.padStart(4, '0')}`;
    const kUnpad = `${stripLeadingZeros(totvsRow.cliente)}|${stripLeadingZeros(totvsRow.loja)}`;
    const hosp = hospitalIdx.byClientLoja.get(kPad) || hospitalIdx.byClientLoja.get(kUnpad);
    if (hosp) {
      sla = hosp.sla;
      uf = hosp.uf || uf;
      source = 'hospitais_cnpj';
      origem = 'aba Hospitais';
    }
  }

  if (source === 'default' && estabNorm) {
    const hosp = hospitalIdx.byEstab.get(estabNorm);
    if (hosp) {
      sla = hosp.sla;
      uf = hosp.uf || uf;
      source = 'hospitais_estab';
      origem = 'aba Hospitais';
    }
  }

  if (source === 'default' && uf) {
    const log = totvsRow?.logistica;
    const cidade = log?.cidade
      || cidadeByLoja?.get(`${stripLeadingZeros(totvsRow?.cliente)}|${stripLeadingZeros(totvsRow?.loja)}`)
      || '';
    const prazo = resolvePrazoUf(prazosUF, { uf, cidade, transportadora: log?.transportadora });
    if (prazo) {
      sla = prazo.dias;
      source = 'prazos_uf';
      const porque = { cidade, transportadora: log?.transportadora, sem_cidade: 'cidade não informada' }[prazo.motivo];
      origem = `${uf} ${prazo.local} (${porque})`;
    } else if (leadtimeUF[uf]) {
      // Estado fora da tabela de prazos: vale a aba "leadtime" da planilha TOTVS
      sla = leadtimeUF[uf];
      source = 'leadtime_uf';
      origem = `${uf} (aba leadtime)`;
    }
  }

  // Exceções configuráveis por estabelecimento/cliente (Decisão 5)
  const ruleEstab = clientRules?.byEstab?.[estabNorm] || null;
  const ruleClient = clientRules?.byClient?.[cliKey] || null;

  let extraSla = 0;
  let shortForaLtObs = false;

  // Exceções pelo nome do estabelecimento (lista editável em Prazos e feriados)
  if (clientRules?.enableLegacyExceptions !== false) {
    for (const ex of parametros.excecoesEstab || []) {
      const trecho = normalizeText(ex.contem);
      if (!trecho || !estabNorm.includes(trecho)) continue;
      extraSla += Number(ex.extraSla) || 0;
      if (ex.textoCurto) shortForaLtObs = true;
    }
  }

  if (ruleClient) {
    if (Number.isFinite(ruleClient.slaOverride)) sla = ruleClient.slaOverride;
    if (Number.isFinite(ruleClient.extraSla)) extraSla = ruleClient.extraSla;
    if (typeof ruleClient.shortForaLtObs === 'boolean') shortForaLtObs = ruleClient.shortForaLtObs;
  }
  if (ruleEstab) {
    if (Number.isFinite(ruleEstab.slaOverride)) sla = ruleEstab.slaOverride;
    if (Number.isFinite(ruleEstab.extraSla)) extraSla = ruleEstab.extraSla;
    if (typeof ruleEstab.shortForaLtObs === 'boolean') shortForaLtObs = ruleEstab.shortForaLtObs;
  }

  const fixo = Number.isFinite(ruleEstab?.slaOverride) || Number.isFinite(ruleClient?.slaOverride);
  if (fixo) origem = 'regra do cliente/estabelecimento';
  if (extraSla) origem += `, ${extraSla > 0 ? '+' : ''}${extraSla} por exceção`;

  return { sla: Math.max(1, sla + extraSla), uf, shortForaLtObs, source, origem };
}

// Tamanhos que decidem o item (fralda M x G, luva P x M...): mantidos mesmo com 1-2 letras
const SIZE_TOKENS = new Set(['pp', 'p', 'm', 'g', 'gg', 'eg', 'xg', 'xgg']);
// Palavras que aparecem em quase toda descrição e não ajudam a diferenciar
const STOP_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'para', 'und', 'un', 'unid', 'unidade', 'pct', 'cx', 'caixa', 'rolo', 'rl']);

/** Quebra a descrição em termos comparáveis. Exportado para testes. */
export function descTokens(text) {
  let s = String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  // "c/po" -> "com po" e "s/po" -> "sem po" (luva com pó x sem pó)
  s = s.replace(/\bc\//g, ' com ').replace(/\bs\//g, ' sem ');
  // medidas "08cmx15m" -> "08cm x 15m"
  s = s.replace(/x(?=\d)/g, ' x ');
  const UNIT = { cm: 'cm', mm: 'mm', m: 'm', mt: 'm', mts: 'm', ml: 'ml', l: 'l', lt: 'l', lts: 'l', g: 'g', gr: 'g', kg: 'kg' };
  const out = [];
  // número (com decimal e unidade opcionais) ou palavra
  const re = /(\d+(?:[.,]\d+)?)\s*(cm|mm|mts|mt|ml|m|lts|lt|l|kg|gr|g)?(?![a-z])|[a-z]+/g;
  for (const m of s.matchAll(re)) {
    if (m[1] !== undefined) {
      const raw = m[1].replace(',', '.');
      if (/^\d{6,}$/.test(raw)) continue; // referência / código do fornecedor (ex.: -10280983)
      const n = String(Number(raw)); // "08" = "8", "6,5" = "6.5"
      out.push({ t: m[2] ? `${n}${UNIT[m[2]]}` : n, num: true });
      continue;
    }
    const w = m[0];
    if (STOP_WORDS.has(w)) continue;
    if (w.length >= 3 || SIZE_TOKENS.has(w)) out.push({ t: w, num: false, size: SIZE_TOKENS.has(w) });
  }
  // sem repetidos
  const seen = new Set();
  return out.filter((x) => (seen.has(x.t) ? false : seen.add(x.t)));
}

/**
 * Semelhança entre descrições (0..1): termos em comum ponderados pela descrição mais curta.
 * Números e tamanhos valem mais (diferenciam "sonda n 16" de "sonda n 18");
 * abreviações contam parcialmente ("desc" ~ "descartavel", "gastr" ~ "gastrica").
 */
export function descSimilarity(a, b) {
  const ta = descTokens(a);
  const tb = descTokens(b);
  if (!ta.length || !tb.length) return 0;
  const weight = (x) => (x.num || x.size ? 1.5 : 1);
  const total = (list) => list.reduce((s, x) => s + weight(x), 0);
  const bSet = new Set(tb.map((x) => x.t));
  const bWords = tb.filter((x) => !x.num && x.t.length >= 3).map((x) => x.t);
  let hit = 0;
  for (const x of ta) {
    if (bSet.has(x.t)) {
      hit += weight(x);
    } else if (!x.num && x.t.length >= 3) {
      // abreviação: um começa com o outro (mínimo 3 letras)
      if (bWords.some((w) => w.startsWith(x.t) || x.t.startsWith(w))) hit += 0.75;
    }
  }
  return Math.min(1, hit / Math.min(total(ta), total(tb)));
}

/**
 * O vínculo com um código "fora do portfólio" (ex.: 999999) não é definitivo: se o item também tem um
 * CBS de verdade, decide qual dos dois vale agora.
 *   - código fora do portfólio vindo da planilha: perde para qualquer CBS de verdade
 *   - vindo da equipe: perde para um CBS que a equipe vinculou depois (ou só para este cliente);
 *     na mesma data, vale o CBS de verdade
 */
function escolherVinculo(primary, vinculos, codigosFora) {
  if (!primary) return primary;
  const ehFora = (m) => codigosFora.has(m.codCBS);
  if (ehFora(primary)) {
    return vinculos.find((m) => !ehFora(m) && (!primary.manual || (m.manual && m.criadoEm >= primary.criadoEm))) || primary;
  }
  if (primary.manual) {
    return vinculos.find((m) => ehFora(m) && m.manual && m.criadoEm > primary.criadoEm && (m.codCliente || !primary.codCliente)) || primary;
  }
  return primary;
}

function resolveDeParaAndTotvs({ raw, deParaIdx, totvsIdx, codigosFora }) {
  const codCliente = raw['Cód. Cliente'];
  const codItem = raw['Cód. Item'];
  const descItem = raw['Desc. Item'];
  const normDesc = normalizeText(descItem);
  const codItemForn = pad6(raw['Cód. Item Fornecedor']);

  // Ordem de candidatos De-Para
  const clientScoped = (codItem && deParaIdx.byClientItem.get(`${codCliente}|${codItem}`)) || [];
  const concatMatches = codItem && normDesc ? (deParaIdx.byConcat.get(`${codItem}|${normDesc}`) || []) : [];
  // Só pelo código: códigos curtos se repetem entre clientes (ex.: Dasa 3670 = luva, outro cliente 3670 = malha).
  // Aceita só se a descrição for parecida (ou se a base não tiver descrição para comparar).
  const codItemMatches = codItem
    ? (deParaIdx.byCodItem.get(codItem) || []).filter(
        (m) => !m.descItem || !descItem || m.normDesc === normDesc || descSimilarity(descItem, m.descItem) >= 0.3
      )
    : [];
  const descMatches = normDesc ? (deParaIdx.byDesc.get(normDesc) || []) : [];

  let primaryItem =
    clientScoped[0] ||
    concatMatches[0] ||
    codItemMatches[0] ||
    descMatches[0] ||
    null;

  const vinculos = [...clientScoped, ...concatMatches, ...codItemMatches, ...descMatches];
  primaryItem = escolherVinculo(primaryItem, vinculos, codigosFora);

  // Coleta todos os codCBS candidatos para buscar no TOTVS (espelhando FILTER + VSTACK do scripts.txt)
  const candidateCbs = [];
  const seenCbs = new Set();
  const pushCbs = (c) => {
    const p = pad6(c);
    if (p && !seenCbs.has(p)) {
      seenCbs.add(p);
      candidateCbs.push(p);
    }
  };

  for (const m of clientScoped) pushCbs(m.codCBS);
  for (const m of concatMatches) pushCbs(m.codCBS);
  for (const m of codItemMatches) pushCbs(m.codCBS);
  for (const m of descMatches) pushCbs(m.codCBS);
  // Só aceita Cód. Item Fornecedor como candidato CBS se ele existir validado na lista CBS
  if (codItemForn && deParaIdx.validCbsSet.has(codItemForn)) {
    pushCbs(codItemForn);
    if (!primaryItem) primaryItem = deParaIdx.byCbs.get(codItemForn) || null;
  }

  // Ordem de OC: 1º Núm. OC -> 2º Cód. OC Externo (Decisão 2)
  const ocCandidates = [];
  const numOc = normalizeOcToken(raw['Núm. OC']);
  const extOc = normalizeOcToken(raw['Cód. OC Externo']);
  if (numOc) ocCandidates.push(numOc);
  if (extOc && extOc !== numOc) ocCandidates.push(extOc);

  let totvsRow = null;
  let matchedOc = '';

  // Busca exata (codCBS + OC na coluna OC do Dados Simplificados)
  outer: for (const oc of ocCandidates) {
    for (const cbs of candidateCbs) {
      const hits = totvsIdx?.byProdOc?.get(`${cbs}|${oc}`);
      if (hits && hits.length > 0) {
        totvsRow = hits[0];
        matchedOc = oc;
        break outer;
      }
    }
  }

  // Fallback para tokens em Msg. Nota (útil p/ DASA quando OC não está na coluna N)
  if (!totvsRow) {
    outer2: for (const oc of ocCandidates) {
      for (const cbs of candidateCbs) {
        const hits = totvsIdx?.byProdToken?.get(`${cbs}|${oc}`);
        if (hits && hits.length > 0) {
          totvsRow = hits[0];
          matchedOc = oc;
          break outer2;
        }
      }
    }
  }

  // Se o TOTVS cruzou por um CBS alternativo, ele passa a ser o item principal (caixaria/mult. corretos)
  if (totvsRow?.produto) {
    const matchedItem = vinculos.find((m) => m.codCBS === totvsRow.produto);
    if (matchedItem) primaryItem = matchedItem;
    // Faturado com um código de verdade: deixa de valer o "fora do portfólio"
    else if (primaryItem && codigosFora.has(primaryItem.codCBS)) primaryItem = null;
  }

  if (!primaryItem && totvsRow?.produto && deParaIdx.validCbsSet.has(totvsRow.produto)) {
    primaryItem = deParaIdx.byCbs.get(totvsRow.produto) || null;
  }

  // Sem cruzamento: lista o que o TOTVS tem nas mesmas OCs (o usuário pode vincular com 1 clique)
  const ocSuggestions = [];
  if (!totvsRow && totvsIdx?.byOc) {
    const seen = new Set();
    for (const oc of ocCandidates) {
      for (const t of totvsIdx.byOc.get(oc) || []) {
        if (seen.has(t.produto) || seenCbs.has(t.produto)) continue;
        seen.add(t.produto);
        ocSuggestions.push({
          oc,
          codCBS: t.produto,
          desc: t.descrProdut,
          pedido: t.pedido,
          nf: t.notaFiscal,
          score: descSimilarity(descItem, t.descrProdut)
        });
      }
    }
    ocSuggestions.sort((a, b) => b.score - a.score);
  }

  return {
    primaryItem,
    codCBS: primaryItem?.codCBS || (totvsRow?.produto && deParaIdx.validCbsSet.has(totvsRow.produto) ? totvsRow.produto : ''),
    multiplicador: primaryItem?.mult || multFromDescription(totvsRow?.descrProdut) || totvsRow?.qntdEmbalagem || 1,
    totvsRow,
    matchedOc,
    candidateCbs,
    ocSuggestions,
    foraPortfolio: !totvsRow && codigosFora.has(primaryItem?.codCBS)
  };
}

function formatRupturaObs(rupturaRaw, today, P) {
  const s = String(rupturaRaw ?? '').trim();
  const data = parseRupturaDate(s, today);
  // Previsão que já passou não é previsão
  if (!s || (data && data.getTime() < today.getTime())) return `${formatShortBRDate(today)}: ${P.txtFalta}`;
  // Data completa vira dd/mm; texto como "01/jan" vai como está na planilha
  const volta = parseAnyDate(s) ? formatShortBRDate(data) : s;
  return `${formatShortBRDate(today)}: ${preencher(P.txtFaltaPrevisao, { volta })}`;
}

/** true se a observação é um dos textos de falta gerados pelo app (o configurado ou o de fábrica). */
function ehTextoFaltaDoApp(obs, P) {
  const corpo = normalizeText(stripDatePrefix(obs));
  return [P, DEFAULT_PARAMETROS].flatMap((x) => [x.txtFalta, x.txtFaltaPrevisao]).some((modelo) => {
    const partes = normalizeText(preencher(modelo, { volta: 'xxvoltaxx' })).split('xxvoltaxx');
    return new RegExp(`^${partes.join('.{1,16}')}$`).test(corpo);
  });
}

/**
 * Observação do item em falta: refeita com a Ruptura atual do TOTVS (se o texto não mudar, a data antiga fica).
 * Texto de falta escrito à mão é mantido, e sem linha no TOTVS não há dado novo para refazer.
 */
function obsDeFalta(obsAntiga, totvsRow, today, P) {
  const jaInforma = normalizeText(obsAntiga).includes('falta');
  if (jaInforma && (!totvsRow || !ehTextoFaltaDoApp(obsAntiga, P))) return obsAntiga;
  return formatRupturaObs(totvsRow?.rupturaRaw, today, P);
}

const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };

/**
 * Data de normalização da coluna "Ruptura" ("23/dez", "05/01", "Previsto 17/12").
 * Sem ano: escolhe o ano que deixa a data entre 90 dias atrás e 9 meses à frente (virada de ano):
 * em dezembro "05/01" é do ano seguinte; em janeiro "30/dez" é do ano que passou.
 */
export function parseRupturaDate(text, today) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s) return null;
  const full = parseAnyDate(s);
  if (full) return full;
  const m = s.match(/(\d{1,2})\s*\/\s*(\d{1,2}|[a-zç]{3})/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) : MESES[m[2]];
  if (!month || !today) return null;
  let d = makeUtcDate(today.getUTCFullYear(), month, day);
  if (d && diffCalendarDays(today, d) > 90) d = makeUtcDate(today.getUTCFullYear() + 1, month, day);
  else if (d && diffCalendarDays(d, today) > 275) d = makeUtcDate(today.getUTCFullYear() - 1, month, day);
  return d;
}

/** Complemento da observação de faturamento parcial: o que aconteceu com o saldo. */
function saldoParcialText(situacaoNorm, rupturaRaw, today, P) {
  if (situacaoNorm.includes('eliminad')) return P.txtSaldoCancelado;
  if (situacaoNorm.includes('sem saldo')) {
    const volta = parseRupturaDate(rupturaRaw, today);
    return volta && volta.getTime() >= today.getTime()
      ? preencher(P.txtSaldoFaltaPrevisao, { volta: formatShortBRDate(volta) })
      : P.txtSaldoFalta;
  }
  if (/separa|conferencia|faturar|liberacao/.test(situacaoNorm)) return P.txtSaldoSeparacao;
  return P.txtSaldoPendente;
}

const ALERTAS = {
  recusa: { nivel: 'danger', label: 'Recusa', help: 'A transportadora informa recusa no recebimento.' },
  devolucao: { nivel: 'danger', label: 'Devolução', help: 'A transportadora informa mercadoria em devolução.' },
  residuo: { nivel: 'danger', label: 'Saldo eliminado', help: 'O TOTVS eliminou o saldo deste item: ele não será entregue.' },
  parcial: { nivel: 'warn', label: 'Fat. parcial', help: 'Parte da OC saiu em NF e o saldo ficou pendente no TOTVS.' },
  ressalva: { nivel: 'warn', label: 'Ressalva', help: 'Entrega com ressalva, restrição ou parcial na transportadora.' },
  atraso: { nivel: 'warn', label: 'Atraso transp.', help: 'A previsão de entrega da transportadora já passou.' },
  ocorrencia: { nivel: 'warn', label: 'Ocorrência transp.', help: 'A transportadora registrou um problema no transporte.' },
  conferir: { nivel: 'info', label: 'Conferir entrega', help: 'O rastreio diz "não entregue", mas a previsão venceu há muitos dias: confira no rastreio.' }
};

/**
 * Processa todo o lote CSV na memória aplicando o motor de regras completo.
 */
export function processFollowUpBatch(csvRows, context) {
  const {
    totvsIdx,
    deParaIdx,
    hospitalIdx,
    motiveResolver,
    holidays = [], // feriados nacionais (datas aaaa-mm-dd)
    feriadosRegionais = [], // estaduais e municipais (ver feriados.js)
    localFaturamento = null, // { uf, cidade } de onde o pedido é faturado
    clientRules = {},
    prazosUF = null,
    regras = [], // regras personalizadas, na ordem em que valem
    parametros = {},
    now = new Date()
  } = context;

  const P = { ...DEFAULT_PARAMETROS, ...parametros };
  const regrasAtivas = compilarRegras(regras);
  const codigosFora = new Set((P.codigosForaPortfolio || []).map(pad6));
  const sufixosFalta = (P.sufixosFalta || []).map((s) => `(${String(s).toLowerCase()})`);

  const today = todayUtc(now);
  const todayShort = formatShortBRDate(today);
  const texto = (chave, vars) => `${todayShort}: ${preencher(P[chave], vars)}`;
  const calendario = criarCalendario(holidays, feriadosRegionais);
  const feriadosFaturar = calendario.para(localFaturamento);
  const leadtimeUF = {
    SP: 1, RJ: 2, DF: 4, PE: 8, CE: 8, RN: 10, PR: 2,
    ...(totvsIdx?.leadtimeUF || {})
  };

  // Pedido ainda sem NF: antes do prazo de entrega vem o prazo interno para faturar
  const diasFaturar = prazosUF?.diasFaturar || 0;

  const processed = csvRows.map(({ rowIndex, raw }) => {
    const codCliente = raw['Cód. Cliente'];
    const estab = raw['Estab.'];
    const qtdPendente = parsePtBrNumber(raw['Qtd. Pendente']) || 0;
    const valUnitGtplan = parsePtBrNumber(raw['Val. Unit.']);
    const dtOc = parseAnyDate(raw['Dt. OC']);
    const dtOrig = parseAnyDate(raw['Dt. Entrega Original']);
    const prevAtual = parseAnyDate(raw['Prev. Entrega Atual']);
    const obsAntiga = raw['Observação'] || '';
    const motivoAntigoRaw = raw['Motivo'] || '';

    const { primaryItem, codCBS, multiplicador, totvsRow, matchedOc, candidateCbs, ocSuggestions, foraPortfolio } = resolveDeParaAndTotvs({
      raw,
      deParaIdx,
      totvsIdx,
      codigosFora
    });

    const hasDePara = Boolean(codCBS);
    const hasTotvs = Boolean(totvsRow);

    let { sla, uf, shortForaLtObs, source: prazoFonte, origem: prazoOrigem } = resolveSlaAndRule({
      codCliente,
      estab,
      totvsRow,
      hospitalIdx,
      leadtimeUF,
      prazosUF,
      cidadeByLoja: totvsIdx?.cidadeByLoja,
      clientRules,
      parametros: P
    });

    const logLinha = totvsRow?.logistica;
    const cidade = logLinha?.cidade || totvsIdx?.cidadeByLoja?.get(`${stripLeadingZeros(totvsRow?.cliente)}|${stripLeadingZeros(totvsRow?.loja)}`) || '';
    // Dias úteis de entrega: feriados nacionais + os do estado e da cidade de destino
    const destino = { uf, cidade };
    const feriadosEntrega = calendario.para(destino);

    // Regras personalizadas: o que cada campo vale nesta linha
    const linha = {
      cod_cliente: codCliente,
      cliente: raw['Cliente'],
      estab,
      cod_item: raw['Cód. Item'],
      desc_item: raw['Desc. Item'],
      num_oc: raw['Núm. OC'],
      qtd_pendente: qtdPendente,
      val_unit: valUnitGtplan,
      dt_oc: dtOc,
      dt_original: dtOrig,
      prev_atual: prevAtual,
      obs_atual: obsAntiga,
      motivo_atual: motivoAntigoRaw,
      cbs: codCBS,
      desc_totvs: totvsRow?.descrProdut,
      pedido: totvsRow?.pedido,
      nf: stripLeadingZeros(totvsRow?.notaFiscal).replace(/^0$/, ''),
      uf,
      cidade,
      saldo: totvsRow?.saldoDisp,
      bloqueio: totvsRow?.bloqEstoque,
      valor_totvs: totvsRow?.valorUnit,
      situacao_totvs: logLinha?.situacao,
      transportadora: logLinha?.transportadora,
      status_transp: logLinha?.status
    };
    const regrasUsadas = new Map();
    const usarRegra = (r, o) => {
      if (!regrasUsadas.has(r.id)) regrasUsadas.set(r.id, { id: r.id, nome: r.nome, fez: [] });
      regrasUsadas.get(r.id).fez.push(o);
    };
    const regraPrazo = regrasAtivas.find((r) => r.acoes.prazo && r.bate(linha));
    if (regraPrazo) {
      const { tipo, dias } = regraPrazo.acoes.prazo;
      sla = tipo === 'fixo' ? dias : Math.max(1, sla + dias);
      prazoFonte = 'regra';
      prazoOrigem = tipo === 'fixo' ? `regra "${regraPrazo.nome}"` : `${prazoOrigem}, ${dias > 0 ? '+' : ''}${dias} pela regra "${regraPrazo.nome}"`;
      usarRegra(regraPrazo, 'prazo');
    }

    // 1. Núm. NF / Pedido & Dt. NF
    let numNfNum = 0;
    let numNfOut = raw['Núm. NF'] || '';
    let dtNfDate = parseAnyDate(raw['Dt. NF']);

    if (totvsRow) {
      const nfDigits = stripLeadingZeros(totvsRow.notaFiscal);
      numNfNum = nfDigits && /^\d+$/.test(nfDigits) ? Number(nfDigits) : 0;
      if (numNfNum > 0) {
        numNfOut = String(numNfNum).padStart(9, '0');
      } else if (totvsRow.pedido) {
        numNfOut = totvsRow.pedido;
      }
      if (totvsRow.emissaoNf) dtNfDate = totvsRow.emissaoNf;
    }
    const dtNfOut = dtNfDate ? formatBRDate(dtNfDate) : (raw['Dt. NF'] || '');

    // 1b. Logística (aba Bimestre): situação do pedido no TOTVS + rastreio da transportadora.
    //     O rastreio só vale se for da mesma NF que vai na resposta.
    const log = totvsRow?.logistica || null;
    const situacaoNorm = normalizeText(log?.situacao);
    const isParcial = situacaoNorm.startsWith('faturado parcial');
    const isResiduo = !isParcial && situacaoNorm.includes('residuo eliminado');
    const rastreio = log && numNfNum > 0 && log.nf === String(numNfNum) ? log : null;
    let carrierCat = rastreio?.categoria || 'sem_info';
    let carrierLate = false;
    let carrierStaleDays = 0;
    if (carrierCat === 'em_transito' && rastreio.previsao) {
      const lateDays = diffCalendarDays(today, rastreio.previsao);
      if (lateDays > P.diasRastreioParado) {
        // Previsão vencida há muito tempo sem baixa: status parado, decide pela regra de prazo
        carrierStaleDays = lateDays;
        carrierCat = 'sem_info';
      } else if (lateDays > 0) {
        carrierLate = true;
      }
    }
    const delivered = carrierCat === 'entregue' || carrierCat === 'ressalva';
    const deliveredAt = delivered ? rastreio.entregueEm || rastreio.ultimaOcorrencia || null : null;

    // 1c. Estoque: item em falta e, se o TOTVS souber, quando normaliza
    const obsNorm = normalizeText(obsAntiga);
    // Só o bloqueio decide: no bloqueio manual (03) o "Saldo Disp." do TOTVS repete a quantidade do
    // pedido, então comparar com o saldo fazia o item em falta sair como "entrega prevista"
    const saldoIndisponivel = Boolean(totvsRow) && P.bloqueiosSemEstoque.includes(totvsRow.bloqEstoque);
    const descTotvs = (totvsRow?.descrProdut || '').trim().toLowerCase();
    const descEndsBoCa = sufixosFalta.some((s) => descTotvs.endsWith(s));
    const faltaIndustria = (descEndsBoCa && saldoIndisponivel) || contemAlguma(obsNorm, P.palavrasFornecedor);
    const ruptura = saldoIndisponivel || faltaIndustria ? parseRupturaDate(totvsRow?.rupturaRaw, today) : null;
    const voltaEstoque = ruptura && ruptura.getTime() >= today.getTime() ? ruptura : null;

    // 2. Nova Prev. Entrega
    let novaPrevDate = prevAtual;
    let contagem = null; // de quando a quando o prazo foi contado (para mostrar os feriados que pesaram)
    const contarPrazo = (inicio, semNf) => {
      const saida = semNf ? addWorkdays(inicio, diasFaturar, feriadosFaturar) : inicio;
      const fim = addWorkdays(saida, sla, feriadosEntrega);
      contagem = { inicio, saida, fim };
      return fim;
    };
    if (totvsRow) {
      const aj = numNfNum > 0 ? totvsIdx?.ajusteRemessaByNf?.get(String(numNfNum)) : null;
      if (isParcial && numNfNum > 0) {
        // O que falta entregar é o saldo: previsão de normalização + SLA, ou a de um pedido ainda sem NF
        const volta = parseRupturaDate(totvsRow.rupturaRaw, today);
        novaPrevDate = volta && volta.getTime() >= today.getTime()
          ? contarPrazo(volta, false)
          : maxDate(contarPrazo(today, true), totvsRow.dataEntrega) || prevAtual;
      } else if (deliveredAt) {
        // Entrega confirmada pela transportadora: a data real vence qualquer estimativa
        novaPrevDate = deliveredAt;
      } else if (aj) {
        novaPrevDate = aj.date;
      } else if (carrierCat === 'em_transito' && rastreio.previsao) {
        // Previsão da própria transportadora; se já venceu, próximo dia útil
        novaPrevDate = carrierLate ? addWorkdays(today, 1, feriadosEntrega) : rastreio.previsao;
      } else if (numNfNum > 0) {
        const dtTrab = dtNfDate ? contarPrazo(dtNfDate, false) : null;
        novaPrevDate = maxDate(dtTrab, totvsRow.dataEntrega) || prevAtual;
      } else if (numNfOut !== '') {
        // Em falta com previsão: o prazo só começa a contar quando o estoque normalizar
        const dtFat = contarPrazo(voltaEstoque || today, true);
        novaPrevDate = maxDate(dtFat, totvsRow.dataEntrega) || prevAtual;
      } else if (totvsRow.dataEntrega) {
        novaPrevDate = totvsRow.dataEntrega;
      }
    }
    // Feriados estaduais/municipais que empurraram a data (só quando a data saiu mesmo desta conta)
    const feriadosNoPrazo = [];
    if (contagem?.fim && novaPrevDate?.getTime() === contagem.fim.getTime()) {
      const { inicio, saida, fim } = contagem;
      const pesaram = [...calendario.entre(localFaturamento, inicio, saida), ...calendario.entre(destino, saida, fim)];
      for (const f of pesaram) feriadosNoPrazo.push(`${formatShortBRDate(parseAnyDate(f.data))} ${localDoFeriado(f)}`);
      if (!cidade && calendario.municipaisEntre(uf, saida, fim).length) {
        feriadosNoPrazo.push('cidade não informada: feriado municipal não foi considerado');
      }
    }
    const novaPrevOut = novaPrevDate ? formatBRDate(novaPrevDate) : (raw['Nova Prev. Entrega'] || '');
    const novaPrevShort = novaPrevDate ? formatShortBRDate(novaPrevDate) : '';

    // 3. Validação de Caixaria (obsCaixaria)
    let obsCaixaria = '';
    if (hasDePara && !foraPortfolio && multiplicador > 0 && qtdPendente > 0) {
      const ratio = qtdPendente / multiplicador;
      // Tolerância de ponto flutuante
      if (Math.abs(ratio - Math.round(ratio)) > 1e-6) {
        obsCaixaria = texto('txtEmbalagem', { multiplo: multiplicador });
      }
    }

    // 4. Validação de Valor e Spot SemContrato (obsValor)
    let obsValor = '';
    let isSpot = false;
    if (totvsRow && Number.isFinite(totvsRow.valorUnit) && Number.isFinite(valUnitGtplan) && valUnitGtplan > 0) {
      const valorMaxPermitido = valUnitGtplan * (1 + P.toleranciaValorPct / 100);
      if (totvsRow.valorUnit > valorMaxPermitido) {
        const valorAjustado = totvsRow.valorUnit * totvsRow.qntdEmbalagem;
        obsValor = texto('txtValor', { valor: formatMoney(valorAjustado, 4) });
      }
    } else if (!totvsRow && codCBS) {
      const precoSpotRaw = totvsIdx?.semContratoByCbs?.get(codCBS);
      if (Number.isFinite(precoSpotRaw) && precoSpotRaw > 0) {
        isSpot = true;
        let valorSpot = Math.round(precoSpotRaw * 100) / 100;
        if (valorSpot < 1) valorSpot += 0.005;
        obsValor = texto('txtSpot', { valor: formatMoney(valorSpot, 2) });
      }
    }

    // 5. Indicadores de estoque e prazos
    const temPedidoOuNota = Boolean(numNfOut);
    const descontinuado = contemAlguma(obsNorm, P.palavrasDescontinuado);
    const foiCancelado = !temPedidoOuNota && contemAlguma(obsNorm, P.palavrasCancelado);
    const naoRecebido = !temPedidoOuNota && contemAlguma(obsNorm, P.palavrasNaoRecebido);
    // Item que não cruzou com o TOTVS: não há dado novo que desminta a falta já informada no portal
    const faltaInformada = !totvsRow && contemAlguma(obsNorm, P.palavrasTexto.desc_falta);

    // no_prazo & foi_entregue
    let noPrazo = false;
    if (dtOc && prevAtual) {
      const dataMinima = addWorkdays(dtOc, sla, feriadosEntrega);
      noPrazo = Boolean(dataMinima && dataMinima.getTime() < prevAtual.getTime());
    }

    let foiEntregue = false;
    if (numNfNum > 0 && dtNfDate) {
      const dataMaxima = addCalendarDays(addWorkdays(dtNfDate, sla, feriadosEntrega), P.diasEntregaPresumida);
      foiEntregue = Boolean(dataMaxima && dataMaxima.getTime() < today.getTime());
    }

    // 6. Árvore de Decisão: a ordem é a relevância dos motivos (a mesma do IFS da coluna S no Excel).
    //    Falta e indisponibilidade vêm antes de qualquer regra que prometa entrega.
    let slug = '';
    let generatedObs = '';
    const nfRef = numNfOut;
    const em = (d) => (d ? ` em ${formatShortBRDate(d)}` : '');

    if (descontinuado) {
      slug = 'desc_descontinuado';
      generatedObs = obsAntiga;
    } else if (foiCancelado) {
      slug = 'desc_cancelado';
      generatedObs = obsAntiga;
    } else if (foraPortfolio && !temPedidoOuNota) {
      slug = 'desc_cancelado';
      generatedObs = texto('txtForaPortfolio');
    } else if (naoRecebido) {
      slug = 'desc_nao_recebido';
      generatedObs = texto('txtNaoRecebido');
    } else if (isResiduo && numNfNum === 0) {
      // TOTVS eliminou o saldo: o item não vai ser entregue
      slug = 'desc_cancelado';
      generatedObs = /cancel|elimin|fora de contrato|portfolio/.test(obsNorm)
        ? obsAntiga
        : texto('txtSaldoEliminado');
    } else if (obsCaixaria) {
      slug = 'desc_embalagem';
      generatedObs = obsValor ? `${obsCaixaria} e ${obsValor}` : obsCaixaria;
    } else if (obsValor) {
      slug = 'desc_valor';
      generatedObs = obsValor;
    } else if (carrierCat === 'recusa') {
      slug = 'desc_recusa';
      generatedObs = texto('txtRecusa', { em_data: em(rastreio.ultimaOcorrencia || rastreio.entregueEm), nf: nfRef });
    } else if (carrierCat === 'devolucao') {
      slug = 'desc_recusa';
      generatedObs = texto('txtDevolucao', { nf: nfRef });
    } else if (isParcial && numNfNum > 0) {
      slug = 'desc_entrega_parcial';
      const transito = carrierCat === 'em_transito' && rastreio.previsao
        ? `, em transito com previsao para ${formatShortBRDate(carrierLate ? addWorkdays(today, 1, feriadosEntrega) : rastreio.previsao)}`
        : '';
      const head = delivered
        ? preencher(P.txtParcialEntregue, { em_data: em(deliveredAt), nf: nfRef })
        : preencher(P.txtParcialFaturado, { nf: nfRef, transito });
      generatedObs = `${todayShort}: ${head}. ${saldoParcialText(situacaoNorm, totvsRow.rupturaRaw, today, P)}`;
    } else if (delivered) {
      slug = 'desc_entregue';
      generatedObs = carrierCat === 'ressalva'
        ? texto('txtRessalva', { em_data: em(deliveredAt), nf: nfRef })
        : texto('txtEntregue', { em_data: em(deliveredAt), nf: nfRef });
    } else if (faltaIndustria) {
      slug = 'desc_falta';
      generatedObs = obsDeFalta(obsAntiga, totvsRow, today, P);
    } else if (saldoIndisponivel) {
      slug = 'desc_indisponivel';
      generatedObs = obsDeFalta(obsAntiga, totvsRow, today, P);
    } else if (faltaInformada) {
      slug = 'desc_falta';
      generatedObs = obsAntiga;
    } else if (carrierLate) {
      slug = 'desc_transportadora';
      generatedObs = texto('txtAtrasoTransp', { previsao: novaPrevShort, nf: nfRef });
    } else if (numNfNum > 0 && foiEntregue && carrierCat === 'sem_info') {
      // Sem rastreio confiável: entrega presumida pelo prazo (SLA + diasEntregaPresumida)
      slug = 'desc_entregue';
      generatedObs = texto('txtEntregue', { em_data: '', nf: nfRef });
    } else if (numNfNum > 0 && !noPrazo) {
      slug = 'desc_fora_lt';
      generatedObs = shortForaLtObs
        ? texto('txtPrevisao', { previsao: novaPrevShort, nf: nfRef })
        : texto('txtForaLeadtime', { previsao: novaPrevShort, nf: nfRef });
    } else if (numNfNum === 0 && dtOrig && diffCalendarDays(dtOrig, today) > P.diasNaData) {
      slug = 'desc_na_data';
      generatedObs = texto('txtPrevisao', { previsao: novaPrevShort, nf: nfRef });
    } else if (numNfNum > 0) {
      slug = 'desc_faturado';
      generatedObs = texto('txtPrevisao', { previsao: novaPrevShort, nf: nfRef });
    } else if (temPedidoOuNota) {
      slug = 'desc_faturamento';
      generatedObs = texto('txtPrevisao', { previsao: novaPrevShort, nf: nfRef });
    }

    // 6b. Regras personalizadas: a primeira que bater define o motivo e a primeira que bater define a observação
    linha.situacao = slug;
    linha.nova_prev = novaPrevDate;
    const batem = regrasAtivas.filter((r) => (r.acoes.motivo || r.acoes.observacao) && r.bate(linha));
    const regraMotivo = batem.find((r) => r.acoes.motivo);
    const regraObs = batem.find((r) => r.acoes.observacao);
    if (regraMotivo) {
      usarRegra(regraMotivo, 'motivo');
      if (regraMotivo.acoes.motivo.tipo === 'situacao') slug = regraMotivo.acoes.motivo.valor;
    }
    if (regraObs) {
      usarRegra(regraObs, 'observacao');
      generatedObs = textoDaRegra(
        regraObs.acoes.observacao,
        { previsao: novaPrevShort, nf: nfRef, pedido: totvsRow?.pedido || '', cbs: codCBS, item: raw['Desc. Item'], oc: raw['Núm. OC'], cliente: raw['Cliente'], cidade: linha.cidade },
        today
      );
    }

    // 7. Regra Anti-Repetição (mantém data original se o texto pós-data não mudou)
    let finalObs = generatedObs;
    let unchanged = false;

    if (!generatedObs) {
      // Sem texto novo: preserva observação existente
      finalObs = obsAntiga;
      if (motivoAntigoRaw && obsAntiga) unchanged = true;
    } else if (obsAntiga) {
      const oldBody = stripDatePrefix(obsAntiga);
      const newBody = stripDatePrefix(generatedObs);
      if (oldBody && newBody && oldBody.toLowerCase() === newBody.toLowerCase()) {
        finalObs = obsAntiga;
        unchanged = true;
      }
    }

    // 8. Resolução dinâmica do Motivo para o Cód. Cliente
    let resolvedMotive = slug
      ? motiveResolver.resolve(codCliente, slug)
      : { codigo: '', desc: '', confidence: 'missing', candidates: [] };

    // Motivo escolhido numa regra. Se o cliente não tem esse motivo, fica em branco para a pessoa escolher.
    if (regraMotivo?.acoes.motivo.tipo === 'codigo') {
      const m = motiveResolver.findByCodeOrDesc(codCliente, regraMotivo.acoes.motivo.valor);
      resolvedMotive = { codigo: m?.codigo || '', desc: m?.desc || '', confidence: m ? 'confirmed' : 'missing', candidates: [] };
    }

    // Se já veio motivo no CSV e não houve alteração ou não achamos slug automático, preserva motivo existente
    let finalMotivo = resolvedMotive.codigo;
    let motiveConfidence = resolvedMotive.confidence;

    if (regraMotivo) {
      // A regra manda no motivo; só é "sem alteração" se o do portal já for o mesmo
      const atual = motivoAntigoRaw && motiveResolver.findByCodeOrDesc(codCliente, motivoAntigoRaw);
      unchanged = unchanged && Boolean(atual) && atual.codigo === finalMotivo;
    } else if (!slug && motivoAntigoRaw) {
      const existing = motiveResolver.findByCodeOrDesc(codCliente, motivoAntigoRaw);
      finalMotivo = existing ? existing.codigo : motivoAntigoRaw;
      motiveConfidence = existing ? 'confirmed' : 'manual';
    } else if (unchanged && motivoAntigoRaw) {
      const existing = motiveResolver.findByCodeOrDesc(codCliente, motivoAntigoRaw);
      if (existing) {
        finalMotivo = existing.codigo;
        motiveConfidence = 'confirmed';
      }
    }

    const needsMotivo = !finalMotivo;

    // Alertas de logística (aparecem como chips e no cartão "Ocorrências")
    const alertas = [];
    const addAlerta = (tipo, detalhe) => alertas.push({ tipo, ...ALERTAS[tipo], title: detalhe ? `${ALERTAS[tipo].help} ${detalhe}` : ALERTAS[tipo].help });
    const statusTxt = rastreio?.status ? `Transportadora: "${rastreio.status}".` : '';
    if (carrierCat === 'recusa') addAlerta('recusa', statusTxt);
    if (carrierCat === 'devolucao') addAlerta('devolucao', statusTxt);
    if (isResiduo) addAlerta('residuo', `Situação no TOTVS: ${log.situacao}.`);
    if (isParcial) addAlerta('parcial', `Situação no TOTVS: ${log.situacao}.`);
    if (carrierCat === 'ressalva') addAlerta('ressalva', statusTxt);
    if (carrierLate) addAlerta('atraso', `Previsão era ${formatShortBRDate(rastreio.previsao)}. ${statusTxt}`);
    if (carrierCat === 'ocorrencia') addAlerta('ocorrencia', statusTxt);
    if (carrierStaleDays) addAlerta('conferir', `Previsão ${formatShortBRDate(rastreio.previsao)} (há ${carrierStaleDays} dias). ${statusTxt}`);

    // Monta linha de saída com exatamente as 24 colunas
    const output = {};
    for (const col of GTPLAN_COLUMNS) {
      output[col] = raw[col] ?? '';
    }
    output['Nova Prev. Entrega'] = novaPrevOut;
    output['Núm. NF'] = numNfOut;
    output['Dt. NF'] = dtNfOut;
    output['Motivo'] = finalMotivo;
    output['Observação'] = finalObs;

    return {
      rowIndex,
      raw,
      output,
      meta: {
        codCliente,
        cliente: raw['Cliente'],
        estab,
        codCBS,
        multiplicador,
        hasDePara,
        hasTotvs,
        foraPortfolio,
        regras: [...regrasUsadas.values()], // regras personalizadas que mudaram esta linha
        totvsPedido: totvsRow?.pedido || '',
        totvsKey: totvsRow ? `${totvsRow.produto}|${matchedOc}` : '',
        candidateCbs,
        ocSuggestions,
        slug,
        resolvedMotiveDesc: resolvedMotive.desc || '',
        motiveConfidence, // 'confirmed' | 'exact' | 'review' | 'suggested' | 'missing' | 'manual'
        motiveCandidates: resolvedMotive.candidates || [],
        needsMotivo,
        hasCaixaria: Boolean(obsCaixaria),
        hasValor: Boolean(obsValor && !isSpot),
        hasSpot: isSpot,
        logistica: log
          ? {
              situacao: log.situacao,
              // Categoria efetiva (status parado vira 'sem_info'); a original fica em categoriaOriginal
              categoria: rastreio ? carrierCat : 'sem_info',
              categoriaOriginal: log.categoria,
              status: log.status,
              transportadora: log.transportadora,
              previsao: log.previsao ? formatShortBRDate(log.previsao) : '',
              entregueEm: deliveredAt ? formatShortBRDate(deliveredAt) : '',
              rastreioUrl: log.rastreioUrl,
              comprovanteUrl: log.comprovanteUrl
            }
          : null,
        alertas,
        hasOcorrencia: alertas.length > 0,
        prazo: totvsRow ? { dias: sla, faturar: numNfNum > 0 ? 0 : diasFaturar, fonte: prazoFonte, origem: prazoOrigem, feriados: feriadosNoPrazo, desde: numNfNum === 0 && voltaEstoque ? formatShortBRDate(voltaEstoque) : '' } : null,
        unchanged,
        editedByUser: false
      }
    };
  });

  // Remove das sugestões os itens TOTVS que já cruzaram com outra linha do CSV
  const claimed = new Set(processed.map((r) => r.meta.totvsKey).filter(Boolean));
  for (const r of processed) {
    if (r.meta.ocSuggestions?.length) {
      r.meta.ocSuggestions = r.meta.ocSuggestions.filter((s) => !claimed.has(`${s.codCBS}|${s.oc}`));
    }
  }
  return processed;
}
