import test from 'node:test';
import assert from 'node:assert/strict';

import { MotiveResolver } from '../src/core/motiveResolver.js';
import {
  buildDeParaIndex,
  buildHospitalIndex,
  descSimilarity,
  indexTotvsWorkbook,
  processFollowUpBatch
} from '../src/core/ruleEngine.js';
import { MemoryRepository } from '../src/storage/repository.js';
import { HybridRepository, SupabaseClient } from '../src/storage/cloudRepository.js';

// localStorage mínimo para o cliente Supabase rodar no Node
globalThis.localStorage ??= (() => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  };
})();

const NOW = new Date(Date.UTC(2026, 10, 17));

function csvRow(rowIndex, over = {}) {
  return {
    rowIndex,
    raw: {
      'Cód. Cliente': '113',
      Cliente: 'H TESTE',
      'ID Ordem': `'X.${rowIndex}`,
      'Núm. OC': '4504923713',
      'Cód. Item': '836661',
      'Desc. Item': 'sonda uretral n16',
      'Estab.': 'AMICO TESTE',
      'Cód. Item Fornecedor': '',
      'Val. Unit.': '1.10',
      'Qtd. Pendente': '90',
      'Dt. OC': '09/10/2026',
      'Dt. Entrega Original': '16/10/2026',
      'Prev. Entrega Atual': '16/10/2026',
      Observação: '',
      Motivo: '',
      'Cód. OC Externo': '',
      ...over
    }
  };
}

function totvs(rows) {
  return indexTotvsWorkbook({
    'Dados Simplificados': rows.map(([Produto, desc, OC]) => ({
      Pedido: 'A56283',
      Cliente: '051722957',
      Loja: '0001',
      Produto,
      'Descr.Produt': desc,
      'Saldo Disp.': '100',
      'Bloq.Estoque': '10',
      'Emissao NF': '19/10/2026',
      'Nota Fiscal': '001796629',
      'Data Entrega': '19/10/2026',
      OC,
      'Valor Unit': '1.10',
      'Qntd Embalagem': '1'
    }))
  });
}

const motiveResolver = new MotiveResolver({
  motivos: [{ codCliente: '113', cliente: 'H TESTE', codigo: '1', desc: 'Pedido entregue' }],
  motiveSlugMap: [{ desc: 'Pedido entregue', slug: 'desc_entregue' }]
});

const run = (rows, totvsIdx, custom) =>
  processFollowUpBatch(rows, {
    totvsIdx,
    deParaIdx: buildDeParaIndex(
      [{ codItem: '836661', descItem: 'sonda uretral n16', codCBS: '005958', mult: 1 }],
      custom
    ),
    hospitalIdx: buildHospitalIndex([]),
    motiveResolver,
    now: NOW
  });

test('depara: sem cruzamento, sugere o CBS que o TOTVS faturou na mesma OC (mais parecido primeiro)', () => {
  const idx = totvs([
    ['002375', 'ESPECULO VAGINAL ESTERIL P', '4504923713'],
    ['000445', 'SONDA URETRAL N 16 CPL', '4504923713']
  ]);
  const [row] = run([csvRow(1)], idx, []);
  assert.equal(row.meta.hasTotvs, false);
  assert.equal(row.meta.needsMotivo, true);
  assert.deepEqual(row.meta.ocSuggestions.map((s) => s.codCBS), ['000445', '002375']);
  assert.ok(row.meta.ocSuggestions[0].score > 0);
  assert.equal(row.meta.ocSuggestions[1].score, 0);
});

test('depara: vários CBS no mesmo item GTplan (por cliente) cruzam com o TOTVS e preenchem a linha', () => {
  const idx = totvs([['000445', 'SONDA URETRAL N 16 CPL', '4504923713']]);
  const custom = [
    { codCliente: '113', codItem: '836661', codCBS: '009991', mult: 1 },
    { codCliente: '113', codItem: '836661', codCBS: '000445', mult: 1 }
  ];
  const [row] = run([csvRow(1)], idx, custom);
  assert.equal(row.meta.hasTotvs, true);
  assert.equal(row.meta.codCBS, '000445', 'o CBS exibido é o que cruzou');
  assert.equal(row.output['Núm. NF'], '001796629');
  assert.ok(row.output['Motivo']);
  assert.ok(row.meta.candidateCbs.includes('005958') && row.meta.candidateCbs.includes('009991'));
});

test('depara: vínculo de outro cliente não vale para este', () => {
  const idx = totvs([['000445', 'SONDA URETRAL N 16 CPL', '4504923713']]);
  const [row] = run([csvRow(1)], idx, [{ codCliente: '999', codItem: '836661', codCBS: '000445', mult: 1 }]);
  assert.equal(row.meta.hasTotvs, false);
});

test('depara: sugestão não oferece item TOTVS que já cruzou com outra linha do CSV', () => {
  const idx = totvs([
    ['000445', 'SONDA URETRAL N 16 CPL', '4504923713'],
    ['002375', 'ESPECULO VAGINAL ESTERIL P', '4504923713']
  ]);
  const rows = [
    csvRow(1),
    csvRow(2, { 'Cód. Item': '001253', 'Desc. Item': 'especulo vaginal pequeno', 'Cód. Item Fornecedor': '' })
  ];
  const custom = [{ codItem: '001253', codCBS: '002375', mult: 1 }];
  const out = run(rows, idx, custom);
  assert.equal(out[1].meta.hasTotvs, true);
  assert.deepEqual(out[0].meta.ocSuggestions.map((s) => s.codCBS), ['000445']);
});

test('descSimilarity: palavras em comum', () => {
  assert.ok(descSimilarity('sonda uretral n16', 'SONDA URETRAL N 16 CPL') > 0.5);
  assert.equal(descSimilarity('lanceta accu-check', 'FRALDA ADULTO'), 0);
});

/** Supabase falso em memória: implementa só o que o app usa. */
function fakeSupabase() {
  const db = { depara_vinculos: new Map(), app_settings: new Map() };
  const calls = [];
  const json = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method || 'GET'} ${u.pathname}${u.search}`);
    if (u.pathname === '/auth/v1/token') {
      const body = JSON.parse(opts.body);
      if (body.password !== 'certa') return json(400, { error_description: 'Invalid login credentials' });
      return json(200, { access_token: 'tok', refresh_token: 'ref', expires_in: 3600, user: { id: 'u1', email: body.email } });
    }
    if (opts.headers?.Authorization !== 'Bearer tok') return json(401, { message: 'JWT inválido' });
    const table = u.pathname.replace('/rest/v1/', '');
    if (table === 'rpc/substituir_depara_base') {
      if (db.semFuncao) return json(404, { code: 'PGRST202', message: 'Could not find the function' });
      const body = JSON.parse(opts.body);
      db.depara_base = body.itens;
      db.app_settings.set('depara_base_info', { key: 'depara_base_info', value: body.info });
      return json(200, body.itens.length);
    }
    const store = db[table];
    const pk = table === 'app_settings' ? 'key' : 'id';
    if (opts.method === 'GET') return json(200, [...store.values()]);
    if (opts.method === 'POST') {
      for (const r of JSON.parse(opts.body)) store.set(r[pk], { ...store.get(r[pk]), ...r });
      return json(201);
    }
    if (opts.method === 'DELETE') {
      const ids = decodeURIComponent(u.searchParams.get('id')).replace(/^in\.\(|\)$/g, '').split(',');
      ids.forEach((id) => store.delete(id));
      return json(204);
    }
    return json(405, { message: 'método' });
  };
  return { db, calls, fetchImpl };
}

const SEED = { todasBases: [], hospitais: [], motivos: [], motiveSlugMap: [], frases: ['Frase A'] };

test('nuvem: login errado mostra a mensagem do Supabase', async () => {
  const sb = fakeSupabase();
  const client = new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'anon', fetchImpl: sb.fetchImpl });
  await assert.rejects(client.signIn('a@b.com', 'errada'), /E-mail ou senha incorretos/);
});

test('nuvem: sem login funciona só local; com login grava vínculos e configurações e outro navegador recebe', async () => {
  const sb = fakeSupabase();
  const mk = () => new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'anon', fetchImpl: sb.fetchImpl });

  // Navegador 1: sem login → local
  const statuses = [];
  const repo1 = new HybridRepository({ local: new MemoryRepository(SEED), seedData: SEED, client: mk(), onStatus: (s) => statuses.push(s.mode) });
  repo1.client.signOut();
  let cfg = await repo1.load();
  assert.equal(statuses.at(-1), 'local');

  // Login e cadastro de 2 CBS para o mesmo item + um feriado
  await repo1.client.signIn('ana@cbs.com', 'certa');
  cfg = await repo1.load();
  assert.equal(statuses.at(-1), 'cloud');
  cfg.customDePara.push({ codCliente: '113', codItem: '836661', codCBS: '005958', mult: 1 });
  cfg.customDePara.push({ codCliente: '113', codItem: '836661', codCBS: '000445', mult: 1 });
  cfg.holidays = ['2026-11-20'];
  cfg = await repo1.save(cfg);
  assert.equal(sb.db.depara_vinculos.size, 2);
  assert.deepEqual(sb.db.app_settings.get('holidays').value, ['2026-11-20']);
  assert.ok(cfg.customDePara.every((d) => d.id), 'vínculos recebem id');

  // Salvar de novo sem mudanças não reenvia nada
  const before = sb.calls.length;
  await repo1.save(cfg);
  assert.equal(sb.calls.length, before);

  // Navegador 2 enxerga os mesmos dados
  const repo2 = new HybridRepository({ local: new MemoryRepository(SEED), seedData: SEED, client: mk() });
  const cfg2 = await repo2.load();
  assert.deepEqual(cfg2.customDePara.map((d) => d.codCBS).sort(), ['000445', '005958']);
  assert.deepEqual(cfg2.holidays, ['2026-11-20']);

  // Remover um vínculo no navegador 2 apaga só ele na nuvem
  cfg2.customDePara = cfg2.customDePara.filter((d) => d.codCBS !== '005958');
  await repo2.save(cfg2);
  assert.deepEqual([...sb.db.depara_vinculos.values()].map((r) => r.cod_cbs), ['000445']);
});

test('nuvem: "enviar dados deste navegador" sobe só o que falta', async () => {
  const sb = fakeSupabase();
  const local = new MemoryRepository(SEED);
  const localCfg = await local.load();
  localCfg.customDePara = [
    { id: 'a', codCliente: '', codItem: '1', codCBS: '000001', mult: 1 },
    { id: 'b', codCliente: '', codItem: '2', codCBS: '000002', mult: 1 }
  ];
  await local.save(localCfg);
  sb.db.depara_vinculos.set('z', { id: 'z', cod_cliente: '', cod_item: '1', cod_cbs: '000001', mult: 1 });

  const client = new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'anon', fetchImpl: sb.fetchImpl });
  await client.signIn('ana@cbs.com', 'certa');
  const repo = new HybridRepository({ local, seedData: SEED, client });
  const r = await repo.uploadLocal();
  assert.equal(r.vinculos, 1);
  assert.equal(sb.db.depara_vinculos.size, 2);
});

test('nuvem: falha de rede não perde o dado (fica salvo localmente) e avisa', async () => {
  const sb = fakeSupabase();
  const client = new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'anon', fetchImpl: sb.fetchImpl });
  await client.signIn('ana@cbs.com', 'certa');
  const local = new MemoryRepository(SEED);
  const statuses = [];
  const repo = new HybridRepository({ local, seedData: SEED, client, onStatus: (s) => statuses.push(s) });
  const cfg = await repo.load();
  client.fetch = async () => {
    throw new Error('Failed to fetch');
  };
  cfg.customDePara.push({ codItem: '9', codCBS: '000009', mult: 1 });
  await repo.save(cfg);
  assert.equal((await local.load()).customDePara.length, 1);
  assert.equal(statuses.at(-1).mode, 'error');
});

// ---------- Múltiplo por código CBS ----------
import { resolveCbsMultipliers, baseDeParaKey } from '../src/core/ruleEngine.js';

test('múltiplo: vínculo manual com múltiplo errado não vence a planilha', () => {
  const base = [
    { codItem: '688484', codCBS: '005934', mult: 10 },
    { codItem: '610434', codCBS: '005934', mult: 10 }
  ];
  const custom = [{ codCliente: '23', codItem: '737004', codCBS: '005934', mult: 1 }];
  const info = resolveCbsMultipliers(base, custom, {}).get('005934');
  assert.equal(info.mult, 10);
  assert.equal(info.source, 'todasBases');
  assert.equal(info.conflict, true);
  assert.deepEqual(info.values.sort((a, b) => a - b), [1, 10]);

  // No motor: o item manual do cliente 23 usa 10, não 1
  const idx = buildDeParaIndex(base, custom);
  assert.equal(idx.byClientItem.get('23|737004')[0].mult, 10);
});

test('múltiplo: valor definido pelo usuário para o CBS vale para todos os itens', () => {
  const base = [{ codItem: '688484', codCBS: '005934', mult: 10 }];
  const custom = [{ codItem: '737004', codCBS: '005934', mult: null }];
  const idx = buildDeParaIndex(base, custom, { cbsMult: { '005934': 20 } });
  assert.ok(idx.byCodItem.get('688484').every((i) => i.mult === 20));
  assert.ok(idx.byCodItem.get('737004').every((i) => i.mult === 20));
});

test('múltiplo: sem base nem valor manual, usa a Qntd Embalagem do TOTVS', () => {
  const idx = totvs([['000445', 'SONDA URETRAL N 16 CPL', '4504923713']]);
  // Qntd Embalagem = 1 no helper; troca para 10
  for (const rows of idx.byProdOc.values()) rows.forEach((r) => (r.qntdEmbalagem = 10));
  const [row] = run([csvRow(1)], idx, [{ codCliente: '113', codItem: '836661', codCBS: '000445', mult: null }]);
  assert.equal(row.meta.codCBS, '000445');
  assert.equal(row.meta.multiplicador, 10);
});

test('base: item excluído pelo usuário deixa de ser usado e pode ser substituído', () => {
  const base = [{ codItem: '836661', descItem: 'sonda', codCBS: '005958', mult: 1 }];
  const hiddenBase = [baseDeParaKey(base[0])];
  assert.equal(hiddenBase[0], '836661|005958');
  const idx = buildDeParaIndex(base, [{ codItem: '836661', codCBS: '000445', mult: null }], { hiddenBase });
  assert.deepEqual(idx.byCodItem.get('836661').map((i) => i.codCBS), ['000445']);
});

test('nuvem: múltiplo vazio (automático) vai como null, não como 1', async () => {
  const { deParaToDb, deParaFromDb } = await import('../src/storage/cloudRepository.js');
  assert.equal(deParaToDb({ id: 'x', codItem: '1', codCBS: '000001', mult: null }).mult, null);
  assert.equal(deParaFromDb({ id: 'x', cod_item: '1', cod_cbs: '000001', mult: null }).mult, null);
  assert.equal(deParaToDb({ id: 'x', codItem: '1', codCBS: '000001', mult: 12 }).mult, 12);
});

// ---------- OCs na Msg. Nota (Dasa), semelhança e múltiplo "(N)" ----------
import { extractOcsFromMsgNota, multFromDescription, descSimilarity as sim } from '../src/core/ruleEngine.js';

test('Msg. Nota: lê uma ou várias OCs e ignora número de NF', () => {
  assert.deepEqual(extractOcsFromMsgNota('OC 593248'), ['593248']);
  assert.deepEqual(extractOcsFromMsgNota('594464'), ['594464']);
  assert.deepEqual(extractOcsFromMsgNota('OC 594409 - 594406'), ['594409', '594406']);
  assert.deepEqual(extractOcsFromMsgNota('OC 533265 BKP'), ['533265']);
  assert.deepEqual(extractOcsFromMsgNota('COMPLEMENTO ICMS NF 1800260'), []);
  assert.deepEqual(extractOcsFromMsgNota('VERBAL - DEVAIR'), []);
});

test('Dasa: coluna OC vazia, OC na Msg. Nota → cruza pelo vínculo e sugere pela descrição', () => {
  const idx = indexTotvsWorkbook({
    'Dados Simplificados': [
      ['008984', 'FRALDA ADULTO TENA CONFORT  M C/ 8', 'OC 594409 - 594406'],
      ['005213', 'FRALDA ADULTO TENA CONFORT  G C/ 8', 'OC 594409 - 594406'],
      ['000999', 'COMPLEMENTO', 'COMPLEMENTO ICMS NF 594406']
    ].map(([Produto, desc, msg]) => ({
      Pedido: 'A1', Cliente: '060884855', Loja: '0001', Produto, 'Descr.Produt': desc, 'Saldo Disp.': '10',
      'Bloq.Estoque': '10', 'Emissao NF': '01/12/2026', 'Nota Fiscal': '001900001', 'Data Entrega': '02/12/2026',
      'Msg. Nota': msg, OC: '', 'Valor Unit': '1', 'Qntd Embalagem': '1'
    }))
  });
  const row = (rowIndex, oc, item, desc) => csvRow(rowIndex, { 'Cód. Cliente': '3', 'Núm. OC': oc, 'Cód. Item': item, 'Desc. Item': desc, 'Cód. OC Externo': '0' });
  const deParaIdx = buildDeParaIndex([], [{ codCliente: '3', codItem: '132013', codCBS: '005213' }]);
  const out = processFollowUpBatch(
    [row(1, '594406', '132013', 'fralda desc tam g ad tena confort-10200020'), row(2, '594409', '132009', 'fralda desc tam m ad tena confort-10280983')],
    { totvsIdx: idx, deParaIdx, hospitalIdx: buildHospitalIndex([]), motiveResolver, now: NOW }
  );
  // Linha 1: tem vínculo → cruza pela OC escrita na Msg. Nota
  assert.equal(out[0].meta.hasTotvs, true);
  assert.equal(out[0].meta.codCBS, '005213');
  // Linha 2: sem vínculo → sugestão vem das OCs da Msg. Nota; tamanho M primeiro; NF 594406 não vira OC
  assert.equal(out[1].meta.hasTotvs, false);
  assert.equal(out[1].meta.ocSuggestions[0].codCBS, '008984');
  assert.ok(!out[1].meta.ocSuggestions.some((s) => s.codCBS === '000999'));
});

test('semelhança: letra+número, medidas, decimais, com/sem pó e tamanhos', () => {
  assert.ok(sim('sonda uretral n16', 'SONDA URETRAL N 16 CPL') > 0.9);
  assert.ok(sim('malha tubular 15 cm rolo c/15mt', 'MALHA TUBULAR ALGODAO 15CMX15M MSO') > sim('malha tubular 15 cm rolo c/15mt', 'MALHA TUBULAR ALGODAO 08CMX15M MSO'));
  assert.ok(sim('luva latex c/po sensitex 7,5', 'LUVA CIRURGICA SENSITEX 7,5') > sim('luva latex c/po sensitex 7,5', 'LUVA CIRURGICA SENSITEX 6,5'));
  assert.ok(sim('fralda tam m tena', 'FRALDA TENA M C/ 8') > sim('fralda tam m tena', 'FRALDA TENA G C/ 8'));
  assert.ok(sim('coletor perfurocortante 3l', 'COLETOR PERFURO CORTANTE 03L') > sim('coletor perfurocortante 3l', 'COLETOR PERFURO CORTANTE 7L'));
});

test('múltiplo "(N)": só número puro entre parênteses', () => {
  assert.equal(multFromDescription('SONDA NASOGASTRICA LONGA N 20 MARK MED (10)'), 10);
  assert.equal(multFromDescription('LANCETA SAFE-T PRO UNO ACCU-CHEK (200)'), 200);
  assert.equal(multFromDescription('TORNEIRA 3 VIAS MARK MED(100)(CA)'), 100);
  assert.equal(multFromDescription('INDICADOR BIOLOGICO ATTEST 1295 (24MIN) 3M'), null);
  assert.equal(multFromDescription('FITA MICROPORE BRANCA 50MMX10M 1530'), null); // número solto = referência
});

test('múltiplo: planilha > descrição "(N)" > vínculo manual; divergência é sinalizada', () => {
  // Sem planilha: vale a descrição (do TOTVS), não o vínculo manual digitado errado
  let info = resolveCbsMultipliers([], [{ codItem: '1', codCBS: '006173', mult: 1 }], {}, { '006173': 'COLETOR PERFURO CORTANTE 03L PREMIUM DESCARBOX (20)' }).get('006173');
  assert.equal(info.mult, 20);
  assert.equal(info.source, 'descricao');
  assert.equal(info.conflict, true);
  // Com planilha: a planilha vale; descrição diferente marca divergência para revisar
  info = resolveCbsMultipliers([{ codItem: '9', codCBS: '005391', mult: 1000, descCBS: 'LUVA NITRILICA AZUL G MEDIX C/100 (10)' }], []).get('005391');
  assert.equal(info.mult, 1000);
  assert.equal(info.source, 'todasBases');
  assert.deepEqual(info.values.sort((a, b) => a - b), [10, 1000]);
  assert.equal(info.conflict, true);
});

test('De-Para: mesmo código de item de outro cliente com descrição diferente não é usado', () => {
  const base = [{ codItem: '3670', descItem: 'malha tubular 20cm x 15m', codCBS: '006990', mult: 1 }];
  const idx = totvs([['000583', 'LUVA CIRURGICA SENSITEX 7,5 MUCAMBO', '4504923713']]);
  const [row] = processFollowUpBatch([csvRow(1, { 'Cód. Item': '3670', 'Desc. Item': '(r)luva cirurgica esteril latex c/po sensitex 7,5' })], {
    totvsIdx: idx, deParaIdx: buildDeParaIndex(base, []), hospitalIdx: buildHospitalIndex([]), motiveResolver, now: NOW
  });
  assert.equal(row.meta.codCBS, '');
  assert.equal(row.meta.ocSuggestions[0].codCBS, '000583');
});

// ---------- Base original espelhada na nuvem (lista completa para o Excel) ----------
import { baseFingerprint, shouldPushBase, baseToDb } from '../src/storage/cloudRepository.js';

const BASE = [
  { codItem: '718619', descItem: 'cateter 22g', codCBS: '1742', descCBS: 'CATETER INSYTE 22G', mult: 1 },
  { codItem: '30035', descItem: 'torneira 3 vias', codCBS: '006186', descCBS: 'TORNEIRA (100)(CA)', mult: 100 }
];

test('base: impressão digital muda quando a base muda e o CBS vai com 6 dígitos', () => {
  assert.equal(baseFingerprint(BASE), baseFingerprint(BASE.map((b) => ({ ...b }))));
  assert.notEqual(baseFingerprint(BASE), baseFingerprint([BASE[0]]));
  assert.equal(baseToDb(BASE[0], 0).cod_cbs, '001742');
  assert.equal(baseToDb({ codCBS: '1', mult: 0 }, 3).mult, null);
});

test('base: só sobrescreve a nuvem se ela estiver vazia ou se a base local foi importada depois', () => {
  const cfg = { todasBases: BASE, todasBasesImportedAt: null };
  assert.equal(shouldPushBase(cfg, null), true);
  assert.equal(shouldPushBase(cfg, { hash: baseFingerprint(BASE) }), false);
  assert.equal(shouldPushBase(cfg, { hash: 'outra', importedAt: '2026-12-01T00:00:00Z' }), false, 'base embutida não vence');
  assert.equal(shouldPushBase({ ...cfg, todasBasesImportedAt: '2026-12-10T00:00:00Z' }, { hash: 'outra', importedAt: '2026-12-01T00:00:00Z' }), true);
  assert.equal(shouldPushBase({ todasBases: [] }, null), false);
});

test('nuvem: ao entrar, a base original vai uma vez só para a nuvem', async () => {
  const sb = fakeSupabase();
  const seed = { ...SEED, todasBases: BASE };
  const client = new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'anon', fetchImpl: sb.fetchImpl });
  await client.signIn('ana@cbs.com', 'certa');
  const repo = new HybridRepository({ local: new MemoryRepository(seed), seedData: seed, client });
  const cfg = await repo.load();
  assert.equal(sb.db.depara_base.length, 2);
  assert.equal(sb.db.depara_base[0].cod_cbs, '001742');
  assert.equal(repo.cloudBaseInfo.itens, 2);
  assert.equal(repo.cloudBaseInfo.enviadoPor, 'ana@cbs.com');

  const rpcCalls = () => sb.calls.filter((c) => c.includes('rpc/')).length;
  await repo.save(cfg);
  const repo2 = new HybridRepository({ local: new MemoryRepository(seed), seedData: seed, client });
  await repo2.load();
  assert.equal(rpcCalls(), 1, 'outro navegador com a mesma base não reenvia');

  // Importar uma base nova (xlsm) troca a base da nuvem no próximo salvamento
  cfg.todasBases = [...BASE, { codItem: '9', codCBS: '000009', mult: 2 }];
  cfg.todasBasesImportedAt = new Date().toISOString();
  await repo.save(cfg);
  assert.equal(sb.db.depara_base.length, 3);
  assert.equal(rpcCalls(), 2);
});

test('nuvem: banco sem a função da base segue funcionando sem erro', async () => {
  const sb = fakeSupabase();
  sb.db.semFuncao = true;
  const seed = { ...SEED, todasBases: BASE };
  const client = new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'anon', fetchImpl: sb.fetchImpl });
  await client.signIn('ana@cbs.com', 'certa');
  const statuses = [];
  const repo = new HybridRepository({ local: new MemoryRepository(seed), seedData: seed, client, onStatus: (s) => statuses.push(s.mode) });
  const cfg = await repo.load();
  assert.equal(statuses.at(-1), 'cloud');
  cfg.holidays = ['2026-12-25'];
  await repo.save(cfg);
  assert.equal(statuses.at(-1), 'cloud');
  assert.equal(sb.calls.filter((c) => c.includes('rpc/')).length, 1, 'não insiste depois do primeiro 404');
  await assert.rejects(repo.uploadBase(), /vinculos_excel\.sql/);
});
