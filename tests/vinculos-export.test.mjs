import test from 'node:test';
import assert from 'node:assert/strict';

import { buildDeParaExport } from '../src/core/deparaExport.js';
import { buildXlsx } from '../src/core/xlsxWriter.js';
import { readWorkbookSheets, rowsToObjects } from '../src/core/xlsxReader.js';
import { MotiveResolver } from '../src/core/motiveResolver.js';
import { buildDeParaIndex, buildHospitalIndex, indexTotvsWorkbook, processFollowUpBatch } from '../src/core/ruleEngine.js';

const config = {
  todasBases: [
    { codSap: '77', codItem: '0010', descItem: 'sonda <n16> & "cia"', codCBS: '5958', descCBS: 'SONDA N16', mult: 10 },
    { codItem: '20', descItem: 'excluido', codCBS: '000099', descCBS: 'X', mult: 1 }
  ],
  deParaHidden: ['20|000099'],
  cbsMult: {},
  customDePara: [
    { codCliente: '', codItem: '30', descItem: 'luva', codCBS: '005958', mult: null, createdAt: '2026-12-10T12:00:00Z' },
    { codCliente: '113', codItem: '40', descItem: '', codCBS: '000445', mult: null }
  ]
};

test('exportação: só manuais ou lista completa (sem os itens excluídos)', () => {
  assert.equal(buildDeParaExport(config, { scope: 'manual' }).rows.length, 2);
  const all = buildDeParaExport(config, { scope: 'all' }).rows;
  assert.equal(all.length, 3);
  assert.ok(!all.some((r) => r[3] === '20'));
});

test('exportação: o XLSX mantém zeros à esquerda, acentos e caracteres especiais', async () => {
  const { columns, rows } = buildDeParaExport(config);
  const sheets = await readWorkbookSheets(buildXlsx({ sheetName: 'Vínculos', columns, rows }));
  const [luva, exclusivo, sonda] = rowsToObjects(sheets['Vínculos']);
  assert.equal(luva['Cód. Cliente'], 'Todos');
  assert.equal(luva['Cód. CBS'], '005958');
  assert.equal(luva['Desc. CBS'], 'SONDA N16', 'descrição vem da base pelo CBS');
  assert.equal(luva['Múltiplo'], '10');
  assert.equal(luva['Criado em'], '10/12/2026');
  assert.equal(exclusivo['Cód. Cliente'], '113');
  assert.equal(sonda['Cód. Item GTplan'], '0010');
  assert.equal(sonda['Desc. Item GTplan'], 'sonda <n16> & "cia"');
});

test('vínculo para todos os clientes vence a planilha; o exclusivo do cliente vence os dois', () => {
  const run = (codCliente, custom) =>
    processFollowUpBatch(
      [{ rowIndex: 1, raw: { 'Cód. Cliente': codCliente, 'Cód. Item': '836661', 'Desc. Item': 'sonda uretral n16', 'Qtd. Pendente': '1' } }],
      {
        totvsIdx: indexTotvsWorkbook({}),
        deParaIdx: buildDeParaIndex([{ codItem: '836661', descItem: 'sonda uretral n16', codCBS: '005958', mult: 1 }], custom),
        hospitalIdx: buildHospitalIndex([]),
        motiveResolver: new MotiveResolver({})
      }
    )[0].meta.codCBS;
  const todos = { codCliente: '', codItem: '836661', descItem: 'sonda uretral n16', codCBS: '000445' };
  const so113 = { ...todos, codCliente: '113', codCBS: '000777' };
  assert.equal(run('113', []), '005958');
  assert.equal(run('200', [todos]), '000445');
  assert.equal(run('113', [todos, so113]), '000777');
  assert.equal(run('200', [todos, so113]), '000445');
});
