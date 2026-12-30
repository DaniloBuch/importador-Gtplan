/**
 * prazosUf.js
 * Prazo de entrega por estado (dias úteis), separado em capital e interior.
 * Usado para os clientes que não estão na aba Hospitais.
 *
 * Capital = a cidade do pedido é a capital cadastrada para o estado OU a transportadora está na
 * lista das que contam como capital. Todo o resto (inclusive cidade desconhecida) é interior.
 */
import { parseAnyDate, toIsoKey } from './dates.js';
import { normalizeText } from './motiveResolver.js';

export const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
  'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'
];

const uf = (capital, diasCapital, diasInterior, transportadora) => ({ capital, diasCapital, diasInterior, transportadora });

/** Tabela de fábrica: planilha "prazos 26.xlsx" (dezembro/2026). */
export const DEFAULT_PRAZOS_UF = {
  ufs: {
    AC: uf('RIO BRANCO', 9, 15, 'PACÍFICO'),
    AL: uf('MACEIO', 7, 13, 'PACÍFICO'),
    AM: uf('MANAUS', 18, 25, 'PACÍFICO'),
    AP: uf('MACAPA', 14, 20, 'PACÍFICO'),
    BA: uf('SALVADOR', 7, 13, 'PACÍFICO'),
    CE: uf('FORTALEZA', 8, 14, 'PACÍFICO'),
    DF: uf('BRASILIA', 5, 5, 'MANDALA'),
    ES: uf('VITORIA', 3, 5, 'PAJUÇARA'),
    GO: uf('GOIANIA', 4, 7, 'MANDALA'),
    MA: uf('SAO LUIS', 10, 17, 'PACÍFICO'),
    MG: uf('BELO HORIZONTE', 2, 6, 'PAJUÇARA'),
    MS: uf('CAMPO GRANDE', 4, 7, 'MANDALA'),
    MT: uf('CUIABA', 5, 9, 'MANDALA'),
    PA: uf('BELEM', 10, 15, 'PACÍFICO'),
    PB: uf('JOAO PESSOA', 8, 14, 'PACÍFICO'),
    PE: uf('RECIFE', 7, 13, 'PACÍFICO'),
    PI: uf('TERESINA', 10, 17, 'PACÍFICO'),
    PR: uf('CURITIBA', 2, 5, 'MINUANO'),
    RJ: uf('RIO DE JANEIRO', 2, 5, 'PAJUÇARA'),
    RN: uf('NATAL', 8, 13, 'PACÍFICO'),
    RO: uf('PORTO VELHO', 9, 10, 'PACÍFICO'),
    RR: uf('BOA VISTA', 25, 26, 'PACÍFICO'),
    RS: uf('PORTO ALEGRE', 3, 8, 'MINUANO'),
    SC: uf('FLORIANOPOLIS', 4, 5, 'MINUANO'),
    SE: uf('ARACAJU', 7, 12, 'PACÍFICO'),
    SP: uf('SAO PAULO', 1, 3, 'ATIVA'),
    TO: uf('PALMAS', 10, 16, 'PACÍFICO')
  },
  transportadorasCapital: ['MEDICALOG'],
  diasFaturar: 1 // dias úteis até faturar um pedido sem NF (somados ao prazo de entrega, para todos os clientes)
};

/** "MARINGA - PR" -> "maringa" */
export function normalizeCidade(cidade) {
  return normalizeText(String(cidade ?? '').replace(/\s*[-/]\s*[A-Za-z]{2}\s*$/, ''));
}

/**
 * Prazo do estado para um pedido.
 * @returns {{dias:number, local:'capital'|'interior', motivo:'cidade'|'transportadora'|'sem_cidade'}|null} null = estado fora da tabela
 */
export function resolvePrazoUf(prazos, { uf: sigla, cidade = '', transportadora = '' }) {
  const linha = prazos?.ufs?.[String(sigla ?? '').trim().toUpperCase()];
  if (!linha) return null;
  const cid = normalizeCidade(cidade);
  if (cid && cid === normalizeCidade(linha.capital)) return { dias: linha.diasCapital, local: 'capital', motivo: 'cidade' };
  const transp = normalizeText(transportadora);
  const contaComoCapital = (prazos.transportadorasCapital || []).some((t) => {
    const nome = normalizeText(t);
    return nome && transp.includes(nome);
  });
  if (contaComoCapital) return { dias: linha.diasCapital, local: 'capital', motivo: 'transportadora' };
  return { dias: linha.diasInterior, local: 'interior', motivo: cid ? 'cidade' : 'sem_cidade' };
}

// Array.from: o leitor de XLSX deixa buracos nas células vazias e map() os pularia
const normCells = (row) => Array.from(row.cells, normalizeText);

/** Dias úteis válidos: inteiro de 1 a 90. */
export function parseDias(val) {
  const n = Number(String(val ?? '').trim().replace(',', '.'));
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : null;
}

/** Dias úteis para faturar: inteiro de 0 a 30 (0 = não soma nada). */
export function parseDiasFaturar(val) {
  const s = String(val ?? '').trim();
  const n = Number(s.replace(',', '.'));
  return s && Number.isInteger(n) && n >= 0 && n <= 30 ? n : null;
}

/**
 * Lê a planilha de prazos em qualquer aba: tabela "UF | Capital | Dias úteis capital | Dias úteis interior",
 * lista "Transportadoras que contam como capital", "Prazo interno para faturar" e coluna "Feriados"
 * (com "Nome", "UF" e "Cidade" opcionais à direita dela: sem UF = nacional, só UF = estadual, UF + cidade = municipal).
 * @param {Object<string, {excelRowNum:number, cells:any[]}[]>} sheetsRaw saída de readWorkbookSheets
 * @returns {{ufs:Object, transportadorasCapital:string[]|null, diasFaturar:number|null, feriados:string[], feriadosRegionais:Object[], erros:string[]}}
 */
export function parsePrazosSheets(sheetsRaw = {}) {
  for (const rows of Object.values(sheetsRaw)) {
    const headIdx = rows.findIndex((r) => {
      const c = normCells(r);
      return c.includes('uf') && c.some((t) => t.startsWith('dias') && t.includes('capital')) && c.some((t) => t.startsWith('dias') && t.includes('interior'));
    });
    if (headIdx < 0) continue;

    const head = normCells(rows[headIdx]);
    const col = {
      uf: head.indexOf('uf'),
      capital: head.findIndex((t) => t.startsWith('capital')),
      diasCapital: head.findIndex((t) => t.startsWith('dias') && t.includes('capital')),
      diasInterior: head.findIndex((t) => t.startsWith('dias') && t.includes('interior')),
      transportadora: head.findIndex((t) => t.startsWith('transportadora')),
      feriados: head.findIndex((t) => t.startsWith('feriado'))
    };
    // As colunas do feriado ficam à direita da data (a "UF" da tabela de prazos é outra)
    const depois = (teste) => (col.feriados < 0 ? -1 : head.findIndex((t, i) => i > col.feriados && i !== col.uf && teste(t)));
    const colFeriado = {
      nome: depois((t) => t.startsWith('nome')),
      uf: depois((t) => t === 'uf' || t.startsWith('estado')),
      cidade: depois((t) => t.startsWith('cidade') || t.startsWith('municipio'))
    };
    const text = (row, i) => (i < 0 ? '' : String(row.cells[i] ?? '').trim());

    const ufs = {};
    const erros = [];
    const feriados = new Set();
    const feriadosRegionais = [];
    for (const row of rows.slice(headIdx + 1)) {
      const sigla = text(row, col.uf).toUpperCase();
      if (sigla) {
        const linha = {
          capital: text(row, col.capital).toUpperCase(),
          diasCapital: parseDias(text(row, col.diasCapital)),
          diasInterior: parseDias(text(row, col.diasInterior)),
          transportadora: text(row, col.transportadora)
        };
        if (!UFS.includes(sigla)) erros.push(`linha ${row.excelRowNum}: estado "${sigla}" não existe`);
        else if (ufs[sigla]) erros.push(`linha ${row.excelRowNum}: ${sigla} repetido`);
        else if (!linha.capital) erros.push(`linha ${row.excelRowNum}: ${sigla} sem o nome da capital`);
        else if (!linha.diasCapital || !linha.diasInterior) erros.push(`linha ${row.excelRowNum}: ${sigla} com dias inválidos`);
        else ufs[sigla] = linha;
      }
      const feriado = text(row, col.feriados);
      if (feriado) {
        const d = parseAnyDate(feriado);
        const ufTexto = text(row, colFeriado.uf).toUpperCase();
        const ufFeriado = ['BR', 'NACIONAL', '-'].includes(ufTexto) ? '' : ufTexto;
        const cidade = text(row, colFeriado.cidade).toUpperCase();
        if (!d) erros.push(`linha ${row.excelRowNum}: feriado "${feriado}" não é uma data`);
        else if (ufFeriado && !UFS.includes(ufFeriado)) erros.push(`linha ${row.excelRowNum}: feriado com estado "${ufFeriado}", que não existe`);
        else if (cidade && !ufFeriado) erros.push(`linha ${row.excelRowNum}: feriado de ${cidade} sem a UF`);
        else if (ufFeriado) feriadosRegionais.push({ data: toIsoKey(d), uf: ufFeriado, cidade, nome: text(row, colFeriado.nome) });
        else feriados.add(toIsoKey(d));
      }
    }

    // Lista logo abaixo do título (na planilha original: 5 linhas, a partir da seguinte)
    let transportadorasCapital = null;
    for (const row of rows) {
      const c = normCells(row).findIndex((v) => v.startsWith('transportadoras que contam como capital'));
      if (c < 0) continue;
      transportadorasCapital = rows
        .filter((r) => r.excelRowNum > row.excelRowNum && r.excelRowNum <= row.excelRowNum + 5)
        .map((r) => text(r, c))
        .filter(Boolean);
      break;
    }
    // "Prazo interno para faturar…": o valor fica na célula ao lado
    let diasFaturar = null;
    for (const row of rows) {
      const c = normCells(row).findIndex((v) => v.startsWith('prazo interno para faturar'));
      if (c < 0) continue;
      diasFaturar = parseDiasFaturar(text(row, c + 1));
      if (diasFaturar === null) erros.push(`linha ${row.excelRowNum}: prazo interno para faturar inválido`);
      break;
    }
    return { ufs, transportadorasCapital, diasFaturar, feriados: [...feriados].sort(), feriadosRegionais, erros };
  }
  return { ufs: {}, transportadorasCapital: null, diasFaturar: null, feriados: [], feriadosRegionais: [], erros: [] };
}
