/**
 * Lista de vínculos De-Para para exportação (mesmas regras da visão vw_depara_completo do Supabase).
 */
import { baseDeParaKey, resolveCbsMultipliers } from './ruleEngine.js';

const COLUMNS = [
  { header: 'Origem', width: 14 },
  { header: 'Cód. Cliente', width: 13 },
  { header: 'Cód. SAP', width: 13 },
  { header: 'Cód. Item GTplan', width: 18 },
  { header: 'Desc. Item GTplan', width: 48 },
  { header: 'Cód. CBS', width: 11 },
  { header: 'Desc. CBS', width: 48 },
  { header: 'Múltiplo', width: 10 },
  { header: 'Origem do múltiplo', width: 24 },
  { header: 'Criado em', width: 12 }
];

const MULT_SOURCE = {
  definido: 'Definido pelo usuário',
  todasBases: 'Planilha',
  descricao: 'Descrição do CBS',
  manual: 'Vínculo manual'
};

const text = (v) => String(v ?? '').trim();
const padCbs = (v) => (/^\d+$/.test(text(v)) ? text(v).padStart(6, '0') : text(v));

function formatDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('pt-BR') : '';
}

/**
 * @param {object} config configuração do app
 * @param {{scope?: 'manual'|'all', totvsDescByCbs?: Map<string,string>|null}} [options]
 *   manual = só os vínculos cadastrados no app; all = manuais + base original (sem os excluídos)
 */
export function buildDeParaExport(config, { scope = 'all', totvsDescByCbs = null } = {}) {
  const hidden = new Set(config.deParaHidden || []);
  const base = (config.todasBases || []).filter((b) => !hidden.has(baseDeParaKey(b)));
  const manual = config.customDePara || [];
  const mults = resolveCbsMultipliers(base, manual, config.cbsMult || {}, totvsDescByCbs);

  const descByCbs = new Map(totvsDescByCbs || []);
  for (const b of base) if (text(b.descCBS)) descByCbs.set(padCbs(b.codCBS), text(b.descCBS));

  const toRow = (origem, d) => {
    const cbs = padCbs(d.codCBS);
    const mult = mults.get(cbs);
    return [
      origem,
      text(d.codCliente) || 'Todos',
      text(d.codSap),
      text(d.codItem),
      text(d.descItem),
      cbs,
      text(d.descCBS) || descByCbs.get(cbs) || '',
      mult?.mult ?? '',
      MULT_SOURCE[mult?.source] || 'TOTVS (na hora do cruzamento)',
      formatDate(d.createdAt)
    ];
  };

  const rows = manual.map((d) => toRow('Manual', d));
  if (scope === 'all') rows.push(...base.map((b) => toRow('Base original', b)));
  return { columns: COLUMNS, rows };
}
