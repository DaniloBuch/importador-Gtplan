/**
 * feriados.js
 * Feriados separados por abrangência: nacional, estadual (UF) e municipal (UF + cidade).
 *
 * Nacionais ficam em config.holidays (lista de datas, como sempre foi: versões antigas do app e backups
 * continuam funcionando). Estaduais e municipais ficam em config.feriadosRegionais:
 *   [{ data: 'aaaa-mm-dd', uf: 'SP', cidade: '' | 'SAO PAULO', nome: '' }]   cidade vazia = estado todo
 */
import { addCalendarDays, makeUtcDate, parseAnyDate, toIsoKey } from './dates.js';
import { normalizeText } from './motiveResolver.js';
import { UFS, normalizeCidade } from './prazosUf.js';

const siglaDe = (uf) => String(uf ?? '').trim().toUpperCase();

/** Identifica um feriado regional: a mesma data pode valer em vários estados e cidades. */
export function chaveRegional({ data, uf, cidade }) {
  return `${data}|${siglaDe(uf)}|${normalizeCidade(cidade)}`;
}

/** Junta listas de feriados regionais, sem repetir, em ordem de data. O primeiro de cada chave fica. */
export function juntarRegionais(...listas) {
  const porChave = new Map();
  for (const f of listas.flat()) {
    if (f?.data && siglaDe(f.uf) && !porChave.has(chaveRegional(f))) porChave.set(chaveRegional(f), f);
  }
  return [...porChave.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, f]) => f);
}

/**
 * Feriados que valem em cada lugar.
 * @param {Iterable<string>} nacionais datas aaaa-mm-dd
 * @param {Array} regionais ver o topo do arquivo
 */
export function criarCalendario(nacionais = [], regionais = []) {
  const base = new Set(nacionais);
  const lista = juntarRegionais(regionais || []);
  const cache = new Map();

  /** Estaduais do estado + municipais da cidade. Sem cidade, só os estaduais. */
  const regionaisDe = (local) => {
    const cid = normalizeCidade(local?.cidade);
    return lista.filter((f) => siglaDe(f.uf) === siglaDe(local?.uf) && (!f.cidade || normalizeCidade(f.cidade) === cid));
  };
  // Só interessa o que realmente mudou a conta: dia de semana que não é feriado nacional
  const noPeriodo = (fs, de, ate) => {
    const [ini, fim] = [toIsoKey(de), toIsoKey(ate)];
    return fs.filter((f) => {
      const dia = new Date(`${f.data}T00:00:00Z`).getUTCDay();
      return ini && f.data > ini && f.data <= fim && dia !== 0 && dia !== 6 && !base.has(f.data);
    });
  };

  return {
    /** Set de datas que não são dia útil no lugar (nacionais + regionais dele). */
    para(local) {
      const k = `${siglaDe(local?.uf)}|${normalizeCidade(local?.cidade)}`;
      if (!cache.has(k)) cache.set(k, new Set([...base, ...regionaisDe(local).map((f) => f.data)]));
      return cache.get(k);
    },
    /** Regionais do lugar que caíram depois de `de` e até `ate`. */
    entre: (local, de, ate) => noPeriodo(regionaisDe(local), de, ate),
    /** Municipais do estado no período: servem de aviso quando a cidade do pedido não veio. */
    municipaisEntre: (uf, de, ate) => noPeriodo(lista.filter((f) => f.cidade && siglaDe(f.uf) === siglaDe(uf)), de, ate)
  };
}

/** Domingo de Páscoa (algoritmo de Meeus/Butcher). */
function pascoa(ano) {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return makeUtcDate(ano, Math.floor(n / 31), (n % 31) + 1);
}

const NACIONAIS_FIXOS = {
  '01-01': 'Confraternização Universal',
  '04-21': 'Tiradentes',
  '05-01': 'Dia do Trabalho',
  '09-07': 'Independência',
  '10-12': 'Nossa Senhora Aparecida',
  '11-02': 'Finados',
  '11-15': 'Proclamação da República',
  '11-20': 'Consciência Negra',
  '12-25': 'Natal'
};

/** Nome do feriado nacional na data, ou '' quando a data não é um feriado nacional de lei. */
export function nomeNacional(iso) {
  const fixo = NACIONAIS_FIXOS[String(iso).slice(5)];
  if (fixo) return fixo;
  return iso === toIsoKey(addCalendarDays(pascoa(Number(String(iso).slice(0, 4))), -2)) ? 'Sexta-feira Santa' : '';
}

/**
 * Lê uma lista colada do Excel (colunas separadas por tabulação ou ";"):
 * Data | Esfera | UF | Cidade/Abrangência | Nome do Feriado. Com cabeçalho, a ordem das colunas é livre.
 * @returns {{nacionais:string[], regionais:Array, erros:string[]}}
 */
export function lerListaFeriados(texto) {
  const linhas = String(texto ?? '').split(/\r?\n/)
    .map((l, i) => ({ n: i + 1, cels: l.split(l.includes('\t') ? '\t' : ';').map((c) => c.trim().replace(/^"(.*)"$/, '$1')) }))
    .filter((l) => l.cels.some(Boolean));
  let col = { data: 0, esfera: 1, uf: 2, cidade: 3, nome: 4 };
  const head = (linhas[0]?.cels || []).map(normalizeText);
  if (head.includes('data')) {
    const achar = (...inicios) => head.findIndex((t) => inicios.some((x) => t.startsWith(x)));
    col = { data: head.indexOf('data'), esfera: achar('esfera', 'abrangencia', 'tipo'), uf: achar('uf', 'estado'), cidade: achar('cidade', 'municipio'), nome: achar('nome', 'feriado') };
    linhas.shift();
  }

  const nacionais = new Set();
  const regionais = [];
  const erros = [];
  for (const { n, cels } of linhas) {
    const cel = (k) => cels[col[k]] || '';
    const d = parseAnyDate(cel('data'));
    let uf = siglaDe(cel('uf'));
    if (['BR', 'BRASIL', 'NACIONAL', '-'].includes(uf)) uf = '';
    let esfera = normalizeText(cel('esfera'));
    if (!esfera) esfera = !uf ? 'nacional' : cel('cidade') ? 'municipal' : 'estadual';
    const cidade = esfera === 'municipal' ? cel('cidade').replace(/\s*[-/]\s*[A-Za-z]{2}$/, '').toUpperCase() : '';

    if (!d) erros.push(`linha ${n}: "${cel('data')}" não é uma data`);
    else if (!['nacional', 'estadual', 'distrital', 'municipal'].includes(esfera)) erros.push(`linha ${n}: esfera "${cel('esfera')}" não reconhecida`);
    else if (esfera === 'nacional') nacionais.add(toIsoKey(d));
    else if (!UFS.includes(uf)) erros.push(`linha ${n}: estado "${cel('uf')}" não existe`);
    else if (esfera === 'municipal' && !cidade) erros.push(`linha ${n}: feriado municipal sem cidade`);
    else regionais.push({ data: toIsoKey(d), uf, cidade, nome: cel('nome') });
  }
  return { nacionais: [...nacionais].sort(), regionais, erros };
}

/**
 * Soma a lista lida ao que já está cadastrado. Repetido não entra de novo, nem o regional que cai em data nacional.
 * @returns {{holidays:string[], feriadosRegionais:Array, novos:{nacional:number, estadual:number, municipal:number}, ignorados:number}}
 */
export function incluirLista(config, lido) {
  const antesNac = new Set(config.holidays || []);
  const antesReg = juntarRegionais(config.feriadosRegionais || []);
  const holidays = [...new Set([...antesNac, ...lido.nacionais])].sort();
  const nacionais = new Set(holidays);
  const feriadosRegionais = juntarRegionais(antesReg, lido.regionais.filter((f) => !nacionais.has(f.data)));
  const municipais = (l) => l.filter((f) => f.cidade).length;
  const novos = {
    nacional: holidays.length - antesNac.size,
    municipal: municipais(feriadosRegionais) - municipais(antesReg)
  };
  novos.estadual = feriadosRegionais.length - antesReg.length - novos.municipal;
  const total = lido.nacionais.length + lido.regionais.length;
  return { holidays, feriadosRegionais, novos, ignorados: total - novos.nacional - novos.estadual - novos.municipal };
}

/** "Aniversário (SAO PAULO/SP)", "SP" etc. */
export function localDoFeriado(f) {
  const lugar = f.cidade ? `${f.cidade}/${siglaDe(f.uf)}` : siglaDe(f.uf);
  return f.nome ? `${f.nome} (${lugar})` : lugar;
}
