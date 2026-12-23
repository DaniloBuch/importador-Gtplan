/**
 * baseEdits.js
 * Edições da equipe sobre as bases que vêm com o app (hospitais, motivos, mapa de motivos).
 * Ficam guardadas separadas da base: importar uma base nova não apaga o que foi editado, e
 * só as edições (poucas) vão para a nuvem.
 *
 * config.baseEdits = { [base]: { set: { [chaveOriginal]: registro }, del: [chave], add: [registro com id] } }
 */
import { normalizeText } from './motiveResolver.js';

const zeros = (v) => String(v ?? '').trim().replace(/^0+(?=.)/, '');

export const CHAVE_BASE = {
  hospitais: (h) => `${zeros(h.codCliente)}|${zeros(h.loja)}|${normalizeText(h.estab)}`,
  motivos: (m) => `${String(m.codCliente ?? '').trim()}|${String(m.codigo ?? '').trim()}`,
  motiveSlugMap: (m) => `${m.slug}|${normalizeText(m.desc)}`
};

/**
 * Base com as edições aplicadas.
 * @returns {Array<object & {_key:string, _origem:'original'|'editado'|'novo'|'excluido'}>}
 */
export function listarBase(nome, base = [], edits = {}, { comExcluidos = false } = {}) {
  const e = edits?.[nome] || {};
  const set = e.set || {};
  const del = new Set(e.del || []);
  const vistos = new Set();
  const out = [];
  for (const rec of base) {
    const k = CHAVE_BASE[nome](rec);
    if (vistos.has(k)) continue; // repetido na planilha
    vistos.add(k);
    if (del.has(k)) {
      if (comExcluidos) out.push({ ...rec, _key: k, _origem: 'excluido' });
    } else if (set[k]) out.push({ ...rec, ...set[k], _key: k, _origem: 'editado' });
    else out.push({ ...rec, _key: k, _origem: 'original' });
  }
  // Editado aqui e que saiu da planilha numa importação: continua valendo
  for (const [k, rec] of Object.entries(set)) {
    if (!vistos.has(k) && !del.has(k)) out.push({ ...rec, _key: k, _origem: 'editado' });
  }
  for (const rec of e.add || []) out.push({ ...rec, _key: `novo:${rec.id}`, _origem: 'novo' });
  return out;
}

function comBase(edits, nome, fn) {
  const atual = edits?.[nome] || {};
  const b = { set: { ...atual.set }, del: [...(atual.del || [])], add: [...(atual.add || [])] };
  fn(b);
  return { ...edits, [nome]: b };
}

/** Grava um registro editado (ou novo, sem `key`). Não altera o objeto recebido. */
export function salvarNaBase(edits, nome, key, rec, novoId) {
  return comBase(edits, nome, (b) => {
    if (!key) b.add.push({ ...rec, id: novoId });
    else if (key.startsWith('novo:')) {
      const id = key.slice(5);
      b.add = b.add.map((r) => (r.id === id ? { ...rec, id } : r));
    } else b.set[key] = rec;
  });
}

export function excluirDaBase(edits, nome, key) {
  return comBase(edits, nome, (b) => {
    if (key.startsWith('novo:')) b.add = b.add.filter((r) => r.id !== key.slice(5));
    else if (!b.del.includes(key)) b.del.push(key);
  });
}

/** Volta ao registro original da base (desfaz edição ou exclusão). */
export function restaurarNaBase(edits, nome, key) {
  return comBase(edits, nome, (b) => {
    delete b.set[key];
    b.del = b.del.filter((k) => k !== key);
  });
}
