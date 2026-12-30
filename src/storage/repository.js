/**
 * Camada de Repositório / Persistência (DataRepository).
 * No protótipo usa IndexedDB (com fallback em memória para testes Node).
 * Futuramente basta trocar esta implementação por um adaptador HTTP/SQL sem alterar o motor.
 */

import { DEFAULT_PRAZOS_UF } from '../core/prazosUf.js';

const DB_NAME = 'gtplan_followup_db';
const DB_VERSION = 1;
const STORE_NAME = 'kv_store';
const STATE_KEY = 'app_config_v1';

/** Identificador único para registros (vínculos De-Para etc.). */
export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  // Fallback (contexto sem randomUUID): UUID v4 com Math.random
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Garante que todo vínculo De-Para tenha id (necessário para sincronizar com a nuvem). */
export function ensureDeParaIds(list) {
  return (list || []).map((d) => (d.id ? d : { ...d, id: newId() }));
}

/** Bases de referência embutidas no app. Só ficam salvas no navegador se o usuário importar versões novas. */
const BASE_KEYS = ['todasBases', 'hospitais', 'motivos', 'motiveSlugMap'];

/**
 * Frases podem vir como texto puro (seed) ou objeto { frase, slug }. Normaliza sempre para objeto.
 */
export function normalizeFrases(list) {
  const out = [];
  const seen = new Set();
  for (const f of list || []) {
    const frase = String(typeof f === 'string' ? f : f?.frase ?? '').trim();
    if (!frase || seen.has(frase.toLowerCase())) continue;
    seen.add(frase.toLowerCase());
    out.push({ frase, descSimples: frase, slug: (typeof f === 'object' && f?.slug) || '' });
  }
  return out;
}

export function createDefaultConfig(seedData) {
  return {
    version: 1,
    basesImportedAt: null, // preenchido só quando o usuário importa bases novas (XLSM / CSV de motivos)
    todasBasesImportedAt: null, // quando a base de itens (aba todasBases do XLSM) foi importada; decide qual base vai para a nuvem
    todasBases: seedData.todasBases || [],
    hospitais: seedData.hospitais || [],
    frases: normalizeFrases(seedData.frases),
    motiveSlugMap: seedData.motiveSlugMap || [],
    motivos: seedData.motivos || [],
    // Dados personalizáveis pelo usuário (futuro Banco de Dados)
    customDePara: [],       // [{ id, codCliente, codItem, descItem, codCBS, mult }]
    cbsMult: {},            // { [codCBS]: múltiplo } definido pelo usuário (vale para todos os vínculos do CBS)
    deParaHidden: [],       // chaves 'codItem|codCBS' de itens da todasBases excluídos/substituídos pelo usuário
    motiveOverrides: {},    // { [codCliente]: { [slug]: codigo } }
    prazosUF: structuredClone(DEFAULT_PRAZOS_UF), // prazo por estado (capital/interior) de quem não está em Hospitais
    regras: [],             // regras personalizadas, na ordem em que valem (ver core/regrasCustom.js)
    parametros: {},         // só o que foi mudado em relação ao padrão (ver core/parametros.js)
    baseEdits: {},          // edições sobre hospitais, motivos e mapa de motivos (ver core/baseEdits.js)
    holidays: [],           // feriados nacionais: ['2026-11-20', '2026-12-25']
    feriadosRegionais: [],  // estaduais e municipais: [{ data, uf, cidade, nome }] (ver core/feriados.js)
    localFaturamento: null, // { uf, cidade } de onde os pedidos são faturados; null = só feriados nacionais
    clientRules: {
      enableLegacyExceptions: true,
      byClient: {},
      byEstab: {}
    }
  };
}

export class MemoryRepository {
  constructor(seedData) {
    this.seedData = seedData;
    this.state = createDefaultConfig(seedData);
  }
  async load() {
    return this.state;
  }
  async save(nextState) {
    this.state = nextState;
    return this.state;
  }
  async reset() {
    this.state = createDefaultConfig(this.seedData);
    return this.state;
  }
}

export class IndexedDbRepository {
  constructor(seedData) {
    this.seedData = seedData;
    this.dbPromise = null;
  }

  _openDb() {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB indisponível neste ambiente.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  async load() {
    try {
      const db = await this._openDb();
      const saved = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(STATE_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      if (saved && saved.version === 1) {
        const merged = { ...createDefaultConfig(this.seedData), ...saved };
        // Versões antigas gravavam uma cópia das bases embutidas e ela "congelava" para sempre.
        // Agora só mantemos bases salvas se o usuário as importou explicitamente.
        if (!saved.basesImportedAt) {
          for (const k of BASE_KEYS) merged[k] = this.seedData[k] || [];
        }
        merged.frases = normalizeFrases(merged.frases);
        merged.customDePara = ensureDeParaIds(merged.customDePara);
        return merged;
      }
      const initial = createDefaultConfig(this.seedData);
      await this.save(initial);
      return initial;
    } catch {
      return createDefaultConfig(this.seedData);
    }
  }

  async save(state) {
    try {
      const db = await this._openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(state, STATE_KEY);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // Silencioso se storage estiver bloqueado
    }
    return state;
  }

  async reset() {
    const initial = createDefaultConfig(this.seedData);
    await this.save(initial);
    return initial;
  }
}
