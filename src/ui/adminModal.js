import { INTENT_SLUGS, normalizeText } from '../core/motiveResolver.js';
import { formatBRDate, formatShortBRDate, parseAnyDate, todayUtc } from '../core/dates.js';
import { parseCsvLine } from '../core/csv.js';
import { readWorkbookSheets, rowsToObjects } from '../core/xlsxReader.js';
import { baseDeParaKey, resolveCbsMultipliers } from '../core/ruleEngine.js';
import { buildDeParaExport } from '../core/deparaExport.js';
import { buildXlsx } from '../core/xlsxWriter.js';
import { chaveRegional, incluirLista, juntarRegionais, lerListaFeriados, nomeNacional } from '../core/feriados.js';
import { DEFAULT_PRAZOS_UF, UFS, normalizeCidade, parseDias, parseDiasFaturar, parsePrazosSheets } from '../core/prazosUf.js';
import { newId } from '../storage/repository.js';
import { DEFAULT_PARAMETROS, getParametros } from '../core/parametros.js';
import { BASES_EDITAVEIS, BasesEditor } from './basesEditor.js';
import { renderParametrosTab } from './parametrosTab.js';
import { RegrasTab } from './regrasTab.js';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const brDate = (iso) => formatBRDate(parseAnyDate(iso)) || iso;

export class AdminModalController {
  constructor({
    backdropEl,
    titleEl,
    tabsEl,
    bodyEl,
    closeBtn,
    getConfig,
    getMotiveResolver,
    getLoadedClients,
    onConfigChanged,
    onResetConfig,
    showToast,
    getTotvsDescByCbs,
    getBaseOriginal,
    previaRegra,
    contarRegras,
    getCidades,
    cloud
  }) {
    this.backdropEl = backdropEl;
    this.titleEl = titleEl;
    this.tabsEl = tabsEl;
    this.bodyEl = bodyEl;
    this.closeBtn = closeBtn;
    this.getConfig = getConfig;
    this.getMotiveResolver = getMotiveResolver;
    this.getLoadedClients = getLoadedClients;
    this.onConfigChanged = onConfigChanged;
    this.onResetConfig = onResetConfig;
    this.showToast = showToast;
    this.cloud = cloud || null;
    this.getCidades = getCidades || null;
    this.getTotvsDescByCbs = getTotvsDescByCbs || null;

    this.regrasTab = new RegrasTab({ getConfig, getMotiveResolver, onConfigChanged, showToast, previaRegra, contarRegras });
    this.basesEditor = new BasesEditor({ getConfig, getBaseOriginal, onConfigChanged, showToast, redesenhar: () => this.render() });

    this.activeTab = 'motives';
    this.prefillDePara = null;
    this.onlyReviewFilter = false;
    this.motiveClientFilter = '';
    this.motiveSearchQuery = '';
    this.explorerSubTab = 'itens';
    this.explorerSearch = '';
    this.explorerClientFilter = '';
    this.explorerPage = 1;
    this.explorerItemFilter = 'all'; // all | manual | conflict | hidden
    this.editingDeParaKey = null;
    this.editingMultCbs = null;
    this.editingFeriado = null; // chave do feriado aberto no formulário
    this.tipoFeriado = 'nacional';

    this._bindEvents();
  }

  _bindEvents() {
    this.closeBtn.addEventListener('click', () => this.close());
    this.backdropEl.addEventListener('click', (e) => {
      if (e.target === this.backdropEl) this.close();
    });
    this.tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn) return;
      this.activeTab = btn.dataset.tab;
      this.render();
    });
  }

  open(tab = 'motives', prefillDePara = null) {
    // Configurações ainda carregando (ex.: buscando da nuvem logo após abrir a página)
    if (!this.getConfig()) {
      this.showToast('Carregando configurações… tente de novo em um instante.');
      return;
    }
    this.activeTab = tab;
    this.editingFeriado = null;
    this.prefillDePara = prefillDePara;
    this.backdropEl.classList.remove('hidden');
    this.render();
  }

  close() {
    this.backdropEl.classList.add('hidden');
    this.prefillDePara = null;
  }

  render() {
    this.tabsEl.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === this.activeTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const titles = {
      motives: 'Motivos por cliente',
      regras: 'Regras personalizadas',
      parametros: 'Parâmetros do cálculo',
      rules: 'Prazos e feriados',
      depara: 'Vínculos de itens e frases',
      bases: 'Atualizar bases e backup',
      explorer: 'Consultar e editar bases',
      cloud: 'Nuvem (equipe)'
    };
    if (this.titleEl) this.titleEl.textContent = titles[this.activeTab] || 'Configurações';

    if (this.activeTab === 'motives') this._renderMotivesTab();
    else if (this.activeTab === 'regras') this.regrasTab.render(this.bodyEl);
    else if (this.activeTab === 'parametros') renderParametrosTab(this.bodyEl, this);
    else if (this.activeTab === 'rules') this._renderRulesTab();
    else if (this.activeTab === 'depara') this._renderDeParaFrasesTab();
    else if (this.activeTab === 'bases') this._renderBasesBackupTab();
    else if (this.activeTab === 'explorer') this._renderExplorerTab();
    else if (this.activeTab === 'cloud') this._renderCloudTab();
  }

  _renderMotivesTab() {
    const config = this.getConfig();
    const resolver = this.getMotiveResolver();
    const loadedClients = this.getLoadedClients();
    const allDictClients = Array.from(resolver.byClient.keys()).sort((a, b) => Number(a) - Number(b));
    const targetClients = loadedClients.length > 0 ? loadedClients : allDictClients.slice(0, 12);

    const flatRows = resolver.buildFlatReviewRows(targetClients);
    const frasesBySlug = new Map();
    for (const f of config.frases || []) {
      if (!f.slug) continue;
      if (!frasesBySlug.has(f.slug)) frasesBySlug.set(f.slug, []);
      frasesBySlug.get(f.slug).push(f.frase);
    }

    const q = this.motiveSearchQuery.trim().toLowerCase();
    const filtered = flatRows.filter((m) => {
      if (this.motiveClientFilter && m.codCliente !== this.motiveClientFilter) return false;
      if (this.onlyReviewFilter && !['review', 'suggested', 'missing'].includes(m.confidence)) return false;
      if (q) {
        const hay = `${m.codCliente} ${m.cliente} ${m.label} ${m.slug} ${m.trigger} ${m.obsExample} ${m.codigo} ${m.desc}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const todayShort = formatShortBRDate(todayUtc());
    const statusBadge = {
      confirmed: '<span class="chip chip-success">Confirmado</span>',
      exact: '<span class="chip chip-success">Automático</span>',
      review: '<span class="chip chip-warn" title="O cliente tem mais de um código para esta situação">Revisar</span>',
      suggested: '<span class="chip chip-info" title="Escolhido por semelhança de texto">Sugerido</span>',
      missing: '<span class="chip chip-danger">Sem código</span>'
    };

    const clientOptions = [
      `<option value="">Todos (${targetClients.length} clientes)</option>`,
      ...targetClients.map((c) => {
        const name = resolver.getClientName(c);
        return `<option value="${esc(c)}" ${c === this.motiveClientFilter ? 'selected' : ''}>${esc(c)} — ${esc(name || 'Cliente')}</option>`;
      })
    ].join('');

    this.bodyEl.innerHTML = `
      <div class="callout">
        <strong>O que é esta tela:</strong> cada cliente do GTplan tem a própria lista de códigos de motivo. Aqui você confere qual código o app vai usar em cada situação (ex.: <em>Pedido entregue</em>). Linhas marcadas <strong>Revisar</strong> são as que o cliente tem mais de um código parecido — escolha o certo uma vez e ele fica salvo para as próximas importações. A observação sempre começa com a data de hoje (<span class="mono">${todayShort}:</span>).
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <select id="sel-motive-client" class="cell-input" style="width:230px;">${clientOptions}</select>
          <input type="text" id="inp-motive-search" class="cell-input" style="width:240px;" value="${esc(this.motiveSearchQuery)}" placeholder="Filtrar situação, observação ou motivo..." />
        </div>
        <label style="font-size:12px;display:flex;align-items:center;gap:6px;cursor:pointer;">
          <input type="checkbox" id="chk-only-review" ${this.onlyReviewFilter ? 'checked' : ''} />
          Mostrar apenas Revisão / Sugeridos / Ausentes
        </label>
      </div>

      <div style="max-height:430px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
        <table class="triage-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Situação / Regra</th>
              <th>Quando Aplica &amp; Observação Gerada</th>
              <th>Status</th>
              <th>Motivo Selecionado no Portal</th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered.length === 0
                ? '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:24px;">Nenhuma regra corresponde ao filtro atual.</td></tr>'
                : filtered
                    .map((item) => {
                      const clientMotives = resolver.getClientMotives(item.codCliente);
                      const frasesSlug = frasesBySlug.get(item.slug) || [];
                      const obsFormatted = item.obsExample.replace(/^dd\/mm:/, `${todayShort}:`);
                      const opts = [
                        '<option value="">-- Nenhum / Manual --</option>',
                        ...clientMotives.map(
                          (cm) =>
                            `<option value="${esc(cm.codigo)}" ${cm.codigo === item.codigo ? 'selected' : ''}>${esc(cm.codigo)} — ${esc(cm.desc)}</option>`
                        )
                      ].join('');
                      return `
                        <tr>
                          <td style="min-width:130px;">
                            <span class="chip chip-neutral mono">${esc(item.codCliente)}</span>
                            <div class="sub-line">${esc(item.cliente)}</div>
                          </td>
                          <td style="min-width:160px;">
                            <strong>${esc(item.label)}</strong>
                          </td>
                          <td style="min-width:270px;max-width:340px;">
                            <div><strong>Quando:</strong> ${esc(item.trigger)}</div>
                            <div class="sub-line"><strong>Obs:</strong> <span class="mono">${esc(obsFormatted)}</span></div>
                            ${
                              frasesSlug.length > 0
                                ? `<div class="sub-line" title="${esc(frasesSlug.join(' | '))}"><strong>Frases vinculadas:</strong> ${esc(frasesSlug.slice(0, 2).join(' • '))}${frasesSlug.length > 2 ? ` (+${frasesSlug.length - 2})` : ''}</div>`
                                : ''
                            }
                          </td>
                          <td>${statusBadge[item.confidence] || ''}</td>
                          <td style="min-width:230px;">
                            <select class="cell-input" data-motive-override data-cli="${esc(item.codCliente)}" data-slug="${esc(item.slug)}">
                              ${opts}
                            </select>
                          </td>
                        </tr>`;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    `;

    this.bodyEl.querySelector('#sel-motive-client').addEventListener('change', (e) => {
      this.motiveClientFilter = e.target.value;
      this.render();
    });

    this.bodyEl.querySelector('#inp-motive-search').addEventListener('input', (e) => {
      this.motiveSearchQuery = e.target.value;
      const caret = e.target.selectionStart;
      this.render();
      const el = this.bodyEl.querySelector('#inp-motive-search');
      if (el) {
        el.focus();
        el.setSelectionRange(caret, caret);
      }
    });

    this.bodyEl.querySelector('#chk-only-review').addEventListener('change', (e) => {
      this.onlyReviewFilter = e.target.checked;
      this.render();
    });

    this.bodyEl.querySelectorAll('[data-motive-override]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const cli = sel.dataset.cli;
        const slug = sel.dataset.slug;
        const val = sel.value;
        if (!config.motiveOverrides[cli]) config.motiveOverrides[cli] = {};
        if (val) config.motiveOverrides[cli][slug] = val;
        else delete config.motiveOverrides[cli][slug];
        await this.onConfigChanged(config, true);
        this.showToast(`Motivo salvo para cliente ${cli} (${slug}).`);
        this.render();
      });
    });
  }

  _renderRulesTab() {
    const config = this.getConfig();
    const rules = config.clientRules || { enableLegacyExceptions: true, byClient: {}, byEstab: {} };

    const clientEntries = Object.entries(rules.byClient || {});
    const estabEntries = Object.entries(rules.byEstab || {});

    this.bodyEl.innerHTML = `
      ${this._excecoesHtml(config)}

      ${this._prazosUfHtml(config)}

      <div>
        <strong>Prazo de entrega diferente para um cliente ou estabelecimento</strong>
        <div class="sub-line">O prazo normal vem da aba Hospitais ou, para os demais, da tabela por estado acima. Só cadastre aqui as exceções.</div>
        <form id="form-add-rule" class="form-grid" style="margin-top:8px;">
          <div class="form-field">
            <label>Escopo</label>
            <select name="scope">
              <option value="estab">Estabelecimento (Estab.)</option>
              <option value="client">Cód. Cliente</option>
            </select>
          </div>
          <div class="form-field">
            <label>Nome do estabelecimento ou Cód. Cliente</label>
            <input name="key" required placeholder="Nome do estab. ou código" />
          </div>
          <div class="form-field">
            <label>Prazo fixo em dias úteis (opcional)</label>
            <input name="slaOverride" type="number" min="1" placeholder="Ex: 3" />
          </div>
          <div class="form-field">
            <label>Somar/subtrair dias úteis</label>
            <input name="extraSla" type="number" placeholder="Ex: 2" />
          </div>
          <div class="form-field">
            <label>Texto curto fora do leadtime?</label>
            <select name="shortForaLtObs">
              <option value="">Padrão</option>
              <option value="true">Sim (texto curto)</option>
              <option value="false">Não (texto completo)</option>
            </select>
          </div>
          <button type="submit" class="btn btn-primary">+ Adicionar Regra</button>
        </form>

        <div style="margin-top:10px;max-height:170px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
          <table class="triage-table">
            <thead>
              <tr><th>Tipo</th><th>Cliente / Estab.</th><th>Prazo fixo</th><th>+/- dias</th><th>Texto curto</th><th></th></tr>
            </thead>
            <tbody>
              ${
                clientEntries.length + estabEntries.length === 0
                  ? '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">Nenhuma exceção cadastrada aqui.</td></tr>'
                  : [
                      ...clientEntries.map(([k, v]) => `<tr><td>Cód. Cliente</td><td class="mono">${esc(k)}</td><td>${v.slaOverride ?? '-'}</td><td>${v.extraSla ?? 0}</td><td>${v.shortForaLtObs === true ? 'Sim' : v.shortForaLtObs === false ? 'Não' : 'Padrão'}</td><td><button type="button" class="btn btn-xs" data-del-rule="client:${esc(k)}">Remover</button></td></tr>`),
                      ...estabEntries.map(([k, v]) => `<tr><td>Estab.</td><td>${esc(k)}</td><td>${v.slaOverride ?? '-'}</td><td>${v.extraSla ?? 0}</td><td>${v.shortForaLtObs === true ? 'Sim' : v.shortForaLtObs === false ? 'Não' : 'Padrão'}</td><td><button type="button" class="btn btn-xs" data-del-rule="estab:${esc(k)}">Remover</button></td></tr>`)
                    ].join('')
              }
            </tbody>
          </table>
        </div>
      </div>

      ${this._feriadosHtml(config)}
    `;

    this._bindPrazosUf(config);

    this._bindExcecoes(config);

    this.bodyEl.querySelector('#form-add-rule').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const scope = fd.get('scope');
      const rawKey = String(fd.get('key') || '').trim();
      if (!rawKey) return;
      const ruleObj = {};
      if (fd.get('slaOverride')) ruleObj.slaOverride = Number(fd.get('slaOverride'));
      if (fd.get('extraSla')) ruleObj.extraSla = Number(fd.get('extraSla'));
      if (fd.get('shortForaLtObs') === 'true') ruleObj.shortForaLtObs = true;
      if (fd.get('shortForaLtObs') === 'false') ruleObj.shortForaLtObs = false;

      config.clientRules = config.clientRules || { enableLegacyExceptions: true, byClient: {}, byEstab: {} };
      if (scope === 'client') {
        config.clientRules.byClient[rawKey] = ruleObj;
      } else {
        config.clientRules.byEstab[normalizeText(rawKey)] = ruleObj;
      }
      await this.onConfigChanged(config, true);
      this.showToast('Regra salva e lote reprocessado.');
      this.render();
    });

    this.bodyEl.querySelectorAll('[data-del-rule]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [scope, key] = btn.dataset.delRule.split(':');
        if (scope === 'client') delete config.clientRules.byClient[key];
        else delete config.clientRules.byEstab[key];
        await this.onConfigChanged(config, true);
        this.render();
      });
    });

    this._bindFeriados(config);
  }

  /** Feriados separados em nacionais, estaduais e municipais. */
  _feriadosHtml(config) {
    const nacionais = config.holidays || [];
    const regionais = config.feriadosRegionais || [];
    const itens = [
      ...nacionais.map((data) => ({ tipo: 'nacional', chave: data, data, uf: '', cidade: '', nome: nomeNacional(data) })),
      ...juntarRegionais(regionais).map((f) => ({ ...f, tipo: f.cidade ? 'municipal' : 'estadual', chave: chaveRegional(f) }))
    ];
    const ed = itens.find((f) => f.chave === this.editingFeriado) || null;
    const tipo = ed?.tipo || this.tipoFeriado;
    const conferir = itens.filter((f) => f.tipo === 'nacional' && !f.nome).length;
    const local = config.localFaturamento || {};
    const opcoesUf = (atual, vazio) => `<option value="">${vazio}</option>${UFS.map((s) => `<option ${s === atual ? 'selected' : ''}>${s}</option>`).join('')}`;
    const linha = (f) => `<tr${ed === f ? ' style="outline:2px solid var(--cbs-azul-700);outline-offset:-2px;"' : ''}>
        <td class="mono">${esc(brDate(f.data))}</td>
        <td>${f.tipo === 'nacional' ? 'Todo o país' : esc(f.cidade ? `${f.cidade} / ${f.uf}` : f.uf)}</td>
        <td>${esc(f.nome) || (f.tipo === 'nacional' ? '<span class="chip chip-warn">Conferir: não é feriado nacional de lei</span>' : '-')}</td>
        <td style="white-space:nowrap;"><button type="button" class="btn btn-xs" data-edit-feriado="${esc(f.chave)}">Mudar</button>
          <button type="button" class="btn btn-xs btn-danger-ghost" data-del-feriado="${esc(f.chave)}">Remover</button></td></tr>`;
    const grupo = (t, titulo) => {
      const lista = itens.filter((f) => f.tipo === t);
      return `<tr><th colspan="4" scope="rowgroup" style="text-align:left;padding:10px 12px 4px;">${titulo} (${lista.length})</th></tr>
        ${lista.map(linha).join('') || '<tr><td colspan="4" style="color:var(--text-muted);">Nenhum cadastrado.</td></tr>'}`;
    };
    return `
      <div id="feriados">
        <strong>Feriados</strong>
        <div class="sub-line">Não contam como dia útil. O nacional vale para todos os pedidos; o estadual, só para entregas no estado; o municipal, só para entregas na cidade (coluna Cidade da aba Bimestre).</div>
        ${conferir ? `<div class="callout" style="margin-top:8px;">${conferir === 1 ? '1 data está' : `${conferir} datas estão`} como nacional, mas não ${conferir === 1 ? 'é feriado nacional' : 'são feriados nacionais'} de lei. Se for estadual ou municipal, clique em <strong>Mudar</strong>.</div>` : ''}
        <form id="form-feriado" class="form-grid" style="margin-top:8px;">
          <div class="form-field">
            <label for="fer-data">Data</label>
            <input id="fer-data" type="date" name="data" required value="${esc(ed?.data || '')}" />
          </div>
          <div class="form-field">
            <label for="fer-tipo">Abrangência</label>
            <select id="fer-tipo" name="tipo">
              ${[['nacional', 'Nacional'], ['estadual', 'Estadual'], ['municipal', 'Municipal']].map(([v, l]) => `<option value="${v}" ${v === tipo ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          <div class="form-field" data-so="estadual municipal">
            <label for="fer-uf">Estado</label>
            <select id="fer-uf" name="uf">${opcoesUf(ed?.uf, 'Escolha')}</select>
          </div>
          <div class="form-field" data-so="municipal">
            <label for="fer-cidade">Cidade</label>
            <input id="fer-cidade" name="cidade" list="lista-cidades" autocomplete="off" value="${esc(ed?.cidade || '')}" placeholder="Ex.: Campinas" />
            <datalist id="lista-cidades"></datalist>
          </div>
          <div class="form-field" data-so="estadual municipal">
            <label for="fer-nome">Nome (opcional)</label>
            <input id="fer-nome" name="nome" value="${esc(ed && ed.tipo !== 'nacional' ? ed.nome || '' : '')}" placeholder="Ex.: Aniversário da cidade" />
          </div>
          <button type="submit" class="btn btn-primary">${ed ? 'Salvar mudança' : '+ Feriado'}</button>
          ${ed ? '<button type="button" class="btn btn-ghost" id="fer-cancelar">Cancelar</button>' : ''}
        </form>
        <details style="margin-top:10px;">
          <summary style="cursor:pointer;">Colar uma lista de feriados</summary>
          <form id="form-lista-feriados" style="margin-top:8px;">
            <label class="sub-line" for="fer-lista">Copie do Excel e cole aqui, nesta ordem: Data, Esfera (Nacional, Estadual ou Municipal), UF, Cidade, Nome. Com cabeçalho, a ordem é livre.</label>
            <textarea id="fer-lista" class="cell-input" rows="6" style="width:100%;margin-top:6px;" spellcheck="false"></textarea>
            <div id="fer-lista-previa" class="sub-line" aria-live="polite" style="margin:6px 0;"></div>
            <button type="submit" class="btn btn-primary" disabled>Incluir lista</button>
          </form>
        </details>
        <div style="margin-top:10px;max-height:300px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
          <table class="triage-table">
            <thead><tr><th>Data</th><th>Onde vale</th><th>Feriado</th><th></th></tr></thead>
            <tbody>${grupo('nacional', 'Nacionais')}${grupo('estadual', 'Estaduais')}${grupo('municipal', 'Municipais')}</tbody>
          </table>
        </div>
        <form id="form-local-faturamento" class="form-grid" style="margin-top:12px;">
          <div class="form-field">
            <label for="fat-uf">Estado de onde a CBS fatura</label>
            <select id="fat-uf" name="uf">${opcoesUf(local.uf, 'Não informado')}</select>
          </div>
          <div class="form-field">
            <label for="fat-cidade">Cidade de onde a CBS fatura</label>
            <input id="fat-cidade" name="cidade" value="${esc(local.cidade || '')}" />
          </div>
          <button type="submit" class="btn">Salvar local</button>
        </form>
        <div class="sub-line">Os dias para faturar (pedido sem NF) seguem os feriados deste local. Sem ele, contam só os nacionais.</div>
      </div>`;
  }

  _bindFeriados(config) {
    const $ = (sel) => this.bodyEl.querySelector(sel);
    const form = $('#form-feriado');
    const semUf = (cidade) => String(cidade || '').replace(/\s*[-/]\s*[A-Za-z]{2}\s*$/, '').trim().toUpperCase();
    const cidadesDoEstado = (uf) => {
      const capital = config.prazosUF?.ufs?.[uf]?.capital || DEFAULT_PRAZOS_UF.ufs[uf]?.capital;
      const dosPedidos = (this.getCidades?.() || []).filter((c) => new RegExp(`[-/]\\s*${uf}\\s*$`, 'i').test(c)).map(semUf);
      return { dosPedidos, todas: [...new Set([capital, ...dosPedidos].filter(Boolean))].sort() };
    };
    const ajustar = () => {
      const { tipo, uf, cidade } = form.elements;
      form.querySelectorAll('[data-so]').forEach((el) => {
        el.style.display = el.dataset.so.split(' ').includes(tipo.value) ? '' : 'none';
      });
      uf.required = tipo.value !== 'nacional';
      cidade.required = tipo.value === 'municipal';
      $('#lista-cidades').innerHTML = uf.value ? cidadesDoEstado(uf.value).todas.map((c) => `<option value="${esc(c)}"></option>`).join('') : '';
    };
    form.elements.tipo.addEventListener('change', ajustar);
    form.elements.uf.addEventListener('change', ajustar);
    ajustar();

    const salvar = async (msg, tipoMsg = 'success') => {
      this.editingFeriado = null;
      await this.onConfigChanged(config, true);
      this.showToast(msg, tipoMsg);
      this.render();
    };
    // Tira o feriado de onde ele estiver (a chave do nacional é a própria data)
    const semFeriado = (chave) => ({
      holidays: (config.holidays || []).filter((h) => h !== chave),
      feriadosRegionais: (config.feriadosRegionais || []).filter((f) => chaveRegional(f) !== chave)
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form));
      const { data, tipo } = fd;
      const novo = { data, uf: fd.uf, cidade: tipo === 'municipal' ? semUf(fd.cidade) : '', nome: String(fd.nome || '').trim() };
      if (tipo === 'municipal' && !novo.cidade) {
        form.elements.cidade.focus();
        this.showToast('Informe a cidade do feriado municipal.', 'error');
        return;
      }
      const resto = semFeriado(this.editingFeriado);
      if (resto.holidays.includes(data)) {
        this.showToast(`${brDate(data)} já está nos nacionais e vale para todos. Para trocar a abrangência, clique em Mudar na lista.`, 'error');
        return;
      }
      if (tipo !== 'nacional' && resto.feriadosRegionais.some((f) => chaveRegional(f) === chaveRegional(novo))) {
        this.showToast('Este feriado já está cadastrado.', 'error');
        return;
      }
      config.holidays = tipo === 'nacional' ? [...resto.holidays, data].sort() : resto.holidays;
      config.feriadosRegionais = tipo === 'nacional' ? resto.feriadosRegionais : juntarRegionais(resto.feriadosRegionais, [novo]);
      this.tipoFeriado = tipo;

      const { dosPedidos } = cidadesDoEstado(novo.uf);
      const semPedido = novo.cidade && dosPedidos.length && !dosPedidos.some((c) => normalizeCidade(c) === normalizeCidade(novo.cidade));
      if (semPedido) await salvar(`Feriado salvo. Nenhum pedido carregado é de ${novo.cidade}/${novo.uf}: confira se o nome está como na aba Bimestre.`, 'info');
      else await salvar('Feriado salvo e prazos recalculados.');
    });

    const formLista = $('#form-lista-feriados');
    const lerLista = () => {
      const lido = lerListaFeriados($('#fer-lista').value);
      return { ...lido, ...incluirLista(config, lido) };
    };
    const resumo = ({ novos }) => `${novos.nacional} nacionais, ${novos.estadual} estaduais e ${novos.municipal} municipais`;
    $('#fer-lista').addEventListener('input', () => {
      const r = lerLista();
      const soma = r.novos.nacional + r.novos.estadual + r.novos.municipal;
      // Com erro não inclui nada: um feriado faltando passaria despercebido
      formLista.querySelector('button').disabled = !soma || r.erros.length > 0;
      const mais = r.erros.length > 5 ? ` e mais ${r.erros.length - 5}` : '';
      $('#fer-lista-previa').textContent = r.erros.length
        ? `Corrija antes de incluir: ${r.erros.slice(0, 5).join('; ')}${mais}.`
        : $('#fer-lista').value.trim()
          ? `Vai incluir ${resumo(r)}.${r.ignorados ? ` ${r.ignorados} ficam de fora: já cadastrados, repetidos ou em data de feriado nacional.` : ''}`
          : '';
    });
    formLista.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = lerLista();
      if (r.erros.length) return;
      config.holidays = r.holidays;
      config.feriadosRegionais = r.feriadosRegionais;
      await salvar(`Feriados incluídos: ${resumo(r)}.`);
    });

    $('#fer-cancelar')?.addEventListener('click', () => {
      this.editingFeriado = null;
      this.render();
    });
    this.bodyEl.querySelectorAll('[data-edit-feriado]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingFeriado = btn.dataset.editFeriado;
        this.render();
        const tipo = this.bodyEl.querySelector('#fer-tipo');
        tipo.scrollIntoView({ block: 'center' });
        tipo.focus();
      });
    });
    this.bodyEl.querySelectorAll('[data-del-feriado]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        Object.assign(config, semFeriado(btn.dataset.delFeriado));
        await salvar('Feriado removido e prazos recalculados.');
      });
    });

    $('#form-local-faturamento').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const [uf, cidade] = [fd.get('uf'), semUf(fd.get('cidade'))];
      if (cidade && !uf) {
        this.showToast('Escolha também o estado de onde a CBS fatura.', 'error');
        return;
      }
      config.localFaturamento = uf ? { uf, cidade } : null;
      await salvar('Local de faturamento salvo e prazos recalculados.');
    });
  }

  /** Exceções por trecho do nome do estabelecimento (as que vieram da planilha antiga e as novas). */
  _excecoesHtml(config) {
    const lista = getParametros(config).excecoesEstab;
    const mudou = JSON.stringify(lista) !== JSON.stringify(DEFAULT_PARAMETROS.excecoesEstab);
    return `
      <div>
        <strong>Exceções pelo nome do estabelecimento</strong>
        <div class="sub-line">Vale para todo estabelecimento cujo nome contém o texto. As primeiras vieram da planilha antiga.</div>
        <label style="display:flex;align-items:center;gap:8px;margin:8px 0;cursor:pointer;">
          <input type="checkbox" id="chk-legacy-exc" ${config.clientRules?.enableLegacyExceptions !== false ? 'checked' : ''} /> Usar estas exceções
        </label>
        <table class="triage-table">
          <thead><tr><th>Nome contém</th><th>Somar dias úteis</th><th>Texto curto fora do leadtime</th><th></th></tr></thead>
          <tbody>
            ${lista.map((x, i) => `<tr>
              <td><input class="cell-input" data-exc="${i}:contem" value="${esc(x.contem)}" aria-label="Nome contém" /></td>
              <td><input class="cell-input mono" type="number" min="-30" max="60" data-exc="${i}:extraSla" value="${esc(x.extraSla || 0)}" aria-label="Somar dias úteis" style="width:80px;" /></td>
              <td><input type="checkbox" data-exc="${i}:textoCurto" ${x.textoCurto ? 'checked' : ''} aria-label="Texto curto" /></td>
              <td><button type="button" class="btn btn-xs btn-danger-ghost" data-exc-del="${i}">Remover</button></td></tr>`).join('')
              || '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);">Nenhuma exceção.</td></tr>'}
          </tbody>
        </table>
        <form id="form-exc" class="combo-row" style="margin-top:8px;max-width:420px;">
          <input name="contem" class="cell-input" required placeholder="Parte do nome. Ex.: santa helena" aria-label="Parte do nome do estabelecimento" />
          <button type="submit" class="btn">+ Exceção</button>
          ${mudou ? '<button type="button" class="btn btn-ghost" data-exc-padrao>Voltar ao padrão</button>' : ''}
        </form>
      </div>`;
  }

  _bindExcecoes(config) {
    const salvar = async (lista, msg) => {
      const { excecoesEstab, ...resto } = config.parametros || {};
      config.parametros = lista ? { ...resto, excecoesEstab: lista } : resto;
      await this.onConfigChanged(config, true);
      this.showToast(msg, 'success');
      this.render();
    };
    const lista = getParametros(config).excecoesEstab;
    this.bodyEl.querySelector('#chk-legacy-exc').addEventListener('change', async (e) => {
      config.clientRules = config.clientRules || { byClient: {}, byEstab: {} };
      config.clientRules.enableLegacyExceptions = e.target.checked;
      await this.onConfigChanged(config, true);
      this.showToast(e.target.checked ? 'Exceções ligadas.' : 'Exceções desligadas.', 'success');
    });
    this.bodyEl.querySelectorAll('[data-exc]').forEach((el) => {
      el.addEventListener('change', async () => {
        const [i, k] = el.dataset.exc.split(':');
        const v = k === 'textoCurto' ? el.checked : k === 'extraSla' ? Number(el.value) : el.value.trim();
        if (k === 'contem' && !v) {
          this.showToast('Escreva parte do nome ou remova a exceção.', 'error');
          return;
        }
        if (k === 'extraSla' && (!Number.isInteger(v) || v < -30 || v > 60)) {
          this.showToast('Somar dias: use um número inteiro de -30 a 60.', 'error');
          return;
        }
        await salvar(lista.map((x, j) => (j === Number(i) ? { ...x, [k]: v } : x)), 'Exceção salva e lote recalculado.');
      });
    });
    this.bodyEl.querySelectorAll('[data-exc-del]').forEach((b) => {
      b.addEventListener('click', () => salvar(lista.filter((_, j) => j !== Number(b.dataset.excDel)), 'Exceção removida.'));
    });
    this.bodyEl.querySelector('[data-exc-padrao]')?.addEventListener('click', () => salvar(null, 'Exceções de volta ao padrão.'));
    this.bodyEl.querySelector('#form-exc').addEventListener('submit', async (e) => {
      e.preventDefault();
      const contem = String(new FormData(e.target).get('contem') || '').trim();
      if (!contem) return;
      await salvar([...lista, { contem, extraSla: 0, textoCurto: false }], 'Exceção incluída: ajuste os dias ou o texto na tabela.');
    });
  }

  _prazosUfHtml(config) {
    const prazos = { ...DEFAULT_PRAZOS_UF, ...config.prazosUF };
    const dias = (sigla, campo, nome) => `<input class="cell-input mono" type="number" min="1" max="90" step="1" data-uf="${sigla}" data-campo="${campo}" value="${esc(prazos.ufs[sigla]?.[campo] ?? '')}" aria-label="${nome}, ${sigla}" style="width:76px;" />`;
    return `
      <div>
        <strong>Prazo por estado (dias úteis)</strong>
        <div class="sub-line">Vale para quem não está na aba Hospitais. É <strong>capital</strong> quando a cidade do pedido (aba Bimestre) é a capital da linha ou a transportadora está na lista abaixo; o resto é interior, inclusive quando a cidade não vem informada.</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:8px;">
          <label class="btn" style="cursor:pointer;">
            Importar planilha de prazos
            <input type="file" id="inp-prazos-uf" accept=".xlsx,.xlsm" style="display:none;" />
          </label>
          <span class="sub-line">Colunas UF, Capital, Dias úteis capital e Dias úteis interior. Os feriados da planilha são somados aos daqui: ao lado da coluna Feriados, as colunas UF e Cidade (opcionais) dizem se é estadual ou municipal.</span>
        </div>
        <form id="form-prazos-uf" novalidate style="margin-top:8px;">
          <div style="max-height:260px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
            <table class="triage-table">
              <thead><tr><th>UF</th><th>Capital</th><th>Dias capital</th><th>Dias interior</th></tr></thead>
              <tbody>
                ${UFS.map((s) => `<tr><td class="mono"><strong>${s}</strong></td><td><input class="cell-input" data-uf="${s}" data-campo="capital" value="${esc(prazos.ufs[s]?.capital || '')}" aria-label="Capital, ${s}" /></td><td>${dias(s, 'diasCapital', 'Dias capital')}</td><td>${dias(s, 'diasInterior', 'Dias interior')}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-top:8px;">
            <div class="form-field" style="flex:1;min-width:240px;">
              <label for="inp-transp-capital">Transportadoras que contam como capital (separe por vírgula)</label>
              <input id="inp-transp-capital" value="${esc((prazos.transportadorasCapital || []).join(', '))}" placeholder="Ex: MEDICALOG" />
            </div>
            <div class="form-field">
              <label for="inp-dias-faturar">Dias úteis para faturar (pedido sem NF, todos os clientes)</label>
              <input id="inp-dias-faturar" type="number" min="0" max="30" step="1" value="${esc(prazos.diasFaturar)}" />
            </div>
            <button type="submit" class="btn btn-primary">Salvar prazos</button>
          </div>
        </form>
      </div>`;
  }

  _bindPrazosUf(config) {
    this.bodyEl.querySelector('#form-prazos-uf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const atual = { ...DEFAULT_PRAZOS_UF, ...config.prazosUF };
      const ufs = {};
      let primeiroErro = null;
      for (const s of UFS) {
        const campo = (nome) => e.target.querySelector(`[data-uf="${s}"][data-campo="${nome}"]`);
        const inputs = ['capital', 'diasCapital', 'diasInterior'].map(campo);
        const [capital, diasCapital, diasInterior] = [inputs[0].value.trim().toUpperCase(), parseDias(inputs[1].value), parseDias(inputs[2].value)];
        [capital, diasCapital, diasInterior].forEach((v, i) => {
          inputs[i].classList.toggle('is-invalid', !v);
          if (!v) primeiroErro = primeiroErro || inputs[i];
        });
        ufs[s] = { ...atual.ufs[s], capital, diasCapital, diasInterior };
      }
      if (primeiroErro) {
        primeiroErro.focus();
        this.showToast('Preencha a capital e os dias (1 a 90) nos campos marcados.', 'error');
        return;
      }
      const transportadorasCapital = this.bodyEl.querySelector('#inp-transp-capital').value.split(',').map((t) => t.trim()).filter(Boolean);
      const inpFaturar = this.bodyEl.querySelector('#inp-dias-faturar');
      const diasFaturar = parseDiasFaturar(inpFaturar.value);
      if (diasFaturar === null) {
        inpFaturar.focus();
        this.showToast('Dias para faturar: use um número de 0 a 30.', 'error');
        return;
      }
      config.prazosUF = { ...atual, ufs, transportadorasCapital, diasFaturar };
      await this.onConfigChanged(config, true);
      this.showToast('Prazos por estado salvos.', 'success');
      this.render();
    });

    this.bodyEl.querySelector('#inp-prazos-uf').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      let lido;
      try {
        lido = parsePrazosSheets(await readWorkbookSheets(new Uint8Array(await file.arrayBuffer())));
      } catch (err) {
        this.showToast(`Erro ao ler ${file.name}: ${err.message}`, 'error');
        return;
      }
      // Com erro não importa nada: um prazo pela metade passaria despercebido
      if (lido.erros.length) {
        this.showToast(`Nada foi importado. Corrija na planilha: ${lido.erros.slice(0, 3).join('; ')}${lido.erros.length > 3 ? ` e mais ${lido.erros.length - 3}` : ''}.`, 'error');
        return;
      }
      const n = Object.keys(lido.ufs).length;
      if (!n) {
        this.showToast(`Não achei a tabela UF / Dias úteis capital / Dias úteis interior em ${file.name}.`, 'error');
        return;
      }
      const atual = { ...DEFAULT_PRAZOS_UF, ...config.prazosUF };
      config.prazosUF = {
        ufs: { ...atual.ufs, ...lido.ufs },
        transportadorasCapital: lido.transportadorasCapital ?? atual.transportadorasCapital,
        diasFaturar: lido.diasFaturar ?? atual.diasFaturar
      };
      const antes = new Set(config.holidays || []);
      const regionais = juntarRegionais(config.feriadosRegionais || []);
      // Data já separada como estadual/municipal não volta a ser nacional só porque a planilha não diz a UF
      const separadas = new Set(regionais.map((f) => f.data));
      const mantidas = lido.feriados.filter((f) => !antes.has(f) && separadas.has(f) && !nomeNacional(f));
      const novos = lido.feriados.filter((f) => !antes.has(f) && !mantidas.includes(f));
      config.holidays = [...antes, ...novos].sort();
      config.feriadosRegionais = juntarRegionais(regionais, lido.feriadosRegionais);
      const novosRegionais = config.feriadosRegionais.length - regionais.length;
      await this.onConfigChanged(config, true);
      this.showToast(`Prazos de ${n} estados importados. Feriados novos: ${novos.length} nacionais e ${novosRegionais} estaduais/municipais.${mantidas.length ? ` ${mantidas.length} já separados por estado ou cidade ficaram como estavam.` : ''}`, 'success');
      this.render();
    });
  }

  _renderDeParaFrasesTab() {
    const config = this.getConfig();
    const customDePara = config.customDePara || [];
    const multInfo = this._multInfo(config);
    const frases = config.frases || [];
    const pre = this.prefillDePara || {};

    this.bodyEl.innerHTML = `
      <div class="callout">
        <strong>Para que serve:</strong> quando um item do GTplan aparece como <em>Sem De-Para</em>, informe aqui qual é o código CBS (TOTVS) dele.
        O vínculo vale nas próximas importações. Tudo fica salvo neste navegador — para levar para outro computador use
        <em>Atualizar bases &amp; backup → Baixar backup</em>.
      </div>

      <div>
        <strong>Vincular item do GTplan a um código CBS</strong>
        <form id="form-add-depara" class="form-grid" style="margin-top:8px;">
          <div class="form-field">
            <label>Só para o Cód. Cliente (opcional)</label>
            <input name="codCliente" value="${esc(pre.codCliente || '')}" placeholder="Vazio = todos os clientes" />
          </div>
          <div class="form-field">
            <label>Cód. Item GTplan *</label>
            <input name="codItem" required value="${esc(pre.codItem || '')}" placeholder="Ex: 109596" />
          </div>
          <div class="form-field">
            <label>Desc. Item GTplan</label>
            <input name="descItem" value="${esc(pre.descItem || '')}" placeholder="Descrição no portal" />
          </div>
          <div class="form-field">
            <label>Cód. CBS (TOTVS) * — vários? separe por vírgula</label>
            <input name="codCBS" required placeholder="Ex: 005958, 000445" />

          </div>
          <div class="form-field">
            <label>Unidades por caixa (vazio = automático)</label>
            <input name="mult" type="number" min="1" placeholder="auto" />
          </div>
          <button type="submit" class="btn btn-primary">+ Salvar vínculo</button>
        </form>

        <div style="margin-top:10px;">${this._exportDeParaHtml(config)}</div>
        <div style="margin-top:8px;max-height:180px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
          <table class="triage-table">
            <thead><tr><th>Cliente</th><th>Cód. Item</th><th>Desc. Item</th><th>CBS</th><th title="Unidades por caixa. Vale para o código CBS inteiro">Mult. do CBS</th><th></th></tr></thead>
            <tbody>
              ${
                customDePara.length === 0
                  ? '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">Nenhum vínculo manual ainda. Os itens da planilha todasBases já são reconhecidos automaticamente.</td></tr>'
                  : customDePara
                      .map(
                        (d, idx) => `<tr><td class="mono">${esc(d.codCliente || 'Todos')}</td><td class="mono">${esc(d.codItem)}</td><td>${esc(d.descItem)}</td><td class="mono"><strong>${esc(d.codCBS)}</strong></td><td>${this._multCellHtml(String(d.codCBS).padStart(6, '0'), multInfo)}</td><td><button type="button" class="btn btn-xs" data-del-depara="${idx}">Remover</button></td></tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <strong>Frases prontas para a Observação</strong>
        <div class="sub-line">Aparecem como sugestão na Observação das linhas sem motivo (escolher já define o motivo) e no botão <em>Inserir frase padrão</em> das demais. A data de hoje é colocada na frente automaticamente.</div>
        <form id="form-add-frase" class="form-grid" style="margin-top:8px;">
          <div class="form-field" style="grid-column:span 2;">
            <label>Texto da frase *</label>
            <input name="frase" required placeholder="Ex: Pedido aguardando liberação comercial" />
          </div>
          <div class="form-field">
            <label>Situação (opcional)</label>
            <select name="slug">
              <option value="">Nenhuma em especial</option>
              ${INTENT_SLUGS.map((s) => `<option value="${s.slug}">${esc(s.label)}</option>`).join('')}
            </select>
          </div>
          <button type="submit" class="btn btn-primary">+ Adicionar frase</button>
        </form>

        <div style="margin-top:8px;max-height:170px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
          <table class="triage-table">
            <thead><tr><th>Frase</th><th>Situação</th><th></th></tr></thead>
            <tbody>
              ${frases
                .map(
                  (f, idx) => `<tr><td>${esc(f.frase)}</td><td>${esc(INTENT_SLUGS.find((s) => s.slug === f.slug)?.label || '—')}</td><td><button type="button" class="btn btn-xs" data-del-frase="${idx}">Remover</button></td></tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.bodyEl.querySelector('#form-add-depara').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const codes = String(fd.get('codCBS') || '')
        .split(/[,;\s]+/)
        .map((c) => c.replace(/\D/g, ''))
        .filter(Boolean)
        .map((c) => c.padStart(6, '0'));
      if (!codes.length) return;
      const base = {
        codCliente: String(fd.get('codCliente') || '').trim(),
        codItem: String(fd.get('codItem') || '').trim(),
        descItem: String(fd.get('descItem') || '').trim(),
        mult: Number(fd.get('mult')) >= 1 ? Math.round(Number(fd.get('mult'))) : null
      };
      let added = 0;
      for (const codCBS of codes) {
        const dup = config.customDePara.some(
          (d) => d.codItem === base.codItem && d.codCBS === codCBS && (d.codCliente || '') === base.codCliente
        );
        if (dup) continue;
        config.customDePara.push({ ...base, codCBS, createdAt: new Date().toISOString() });
        added++;
      }
      this.prefillDePara = null;
      await this.onConfigChanged(config, true);
      this.showToast(added ? `${added} vínculo(s) salvo(s) e lote recalculado.` : 'Esses vínculos já existiam.');
      this.render();
    });

    this._bindExportDePara(config);
    this._bindMultEditing(config, async (msg) => {
      await this.onConfigChanged(config, true);
      if (msg) this.showToast(msg, 'success');
      this.render();
    });

    this.bodyEl.querySelectorAll('[data-del-depara]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        config.customDePara.splice(Number(btn.dataset.delDepara), 1);
        await this.onConfigChanged(config, true);
        this.render();
      });
    });

    this.bodyEl.querySelector('#form-add-frase').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const frase = String(fd.get('frase') || '').trim();
      const slug = String(fd.get('slug') || '').trim();
      if (!frase) return;
      config.frases.push({ frase, descSimples: frase, slug });
      await this.onConfigChanged(config, false);
      this.showToast('Frase padrão adicionada.');
      this.render();
    });

    this.bodyEl.querySelectorAll('[data-del-frase]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        config.frases.splice(Number(btn.dataset.delFrase), 1);
        await this.onConfigChanged(config, false);
        this.render();
      });
    });
  }

  // ---------- Exportar somente os vínculos (Excel) ----------

  _exportDeParaHtml(config) {
    const manual = (config.customDePara || []).length;
    return `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <strong>Exportar somente os vínculos (Excel):</strong>
        <button type="button" class="btn btn-sm" data-export-depara="manual" ${manual ? '' : 'disabled'} title="Só os vínculos cadastrados pela equipe no app">Vínculos manuais (${manual.toLocaleString('pt-BR')})</button>
        <button type="button" class="btn btn-sm" data-export-depara="all" title="Vínculos manuais + base original, sem os itens excluídos">Lista completa</button>
      </div>`;
  }

  _bindExportDePara(config) {
    this.bodyEl.querySelectorAll('[data-export-depara]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scope = btn.dataset.exportDepara;
        const { columns, rows } = buildDeParaExport(config, { scope, totvsDescByCbs: this.getTotvsDescByCbs?.() || null });
        const blob = new Blob([buildXlsx({ sheetName: 'Vínculos', columns, rows })], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `vinculos_${scope === 'manual' ? 'manuais' : 'completo'}_${new Date().toISOString().slice(0, 10)}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.showToast(`${rows.length.toLocaleString('pt-BR')} vínculo(s) exportado(s).`, 'success');
      });
    });
  }

  // ---------- Múltiplo por código CBS (usado em "Vínculos de itens e frases" e em "Consultar bases") ----------

  /** Múltiplo efetivo de cada CBS, com a mesma regra do motor (inclui "(N)" das descrições do TOTVS). */
  _multInfo(config) {
    const hidden = new Set(config.deParaHidden || []);
    const visibleBase = (config.todasBases || []).filter((b) => !hidden.has(baseDeParaKey(b)));
    return resolveCbsMultipliers(visibleBase, config.customDePara || [], config.cbsMult || {}, this.getTotvsDescByCbs?.() || null);
  }

  _multCellHtml(cbs, multInfo) {
    const info = multInfo.get(cbs) || { mult: null, source: '', values: [], conflict: false };
    if (this.editingMultCbs === cbs) {
      return `
        <div class="inline-edit">
          <input type="number" min="1" class="cell-input mono" data-mult-input value="${esc(info.mult ?? '')}" style="width:70px;" />
          <button type="button" class="btn btn-xs btn-primary" data-mult-save="${esc(cbs)}">OK</button>
          <button type="button" class="btn btn-xs btn-ghost" data-mult-cancel>×</button>
        </div>
        <div class="sub-line">Muda para todos os itens com CBS ${esc(cbs)}</div>`;
    }
    const srcLabel =
      {
        definido: 'definido por você',
        todasBases: 'da planilha',
        descricao: `da descrição (${esc(info.descMult)})`,
        manual: 'dos vínculos manuais'
      }[info.source] || 'usa TOTVS';
    return `
      <button type="button" class="mult-btn mono" data-mult-edit="${esc(cbs)}" title="Clique para definir o múltiplo deste CBS (vale para todos os itens)">${info.mult ?? '—'}</button>
      <div class="sub-line">${srcLabel}</div>
      ${
        info.conflict
          ? `<span class="chip chip-warn" title="Valores encontrados para este CBS (planilha, descrição e vínculos): ${esc(info.values.join(', '))}. Está valendo ${esc(info.mult ?? '—')}. Clique no número para confirmar o certo.">Divergente: ${esc(info.values.join(' / '))}</span>`
          : ''
      }
      ${info.source === 'definido' ? `<button type="button" class="btn btn-xs btn-ghost" data-mult-clear="${esc(cbs)}" title="Voltar ao valor automático">automático</button>` : ''}`;
  }

  _bindMultEditing(config, saveAndRender) {
    const pad = (c) => {
      const s = String(c ?? '').replace(/\D/g, '');
      return s ? s.padStart(6, '0') : '';
    };
    this.bodyEl.querySelectorAll('[data-mult-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingMultCbs = btn.dataset.multEdit;
        this.render();
        const input = this.bodyEl.querySelector('[data-mult-input]');
        input?.focus();
        input?.select();
      });
    });

    this.bodyEl.querySelectorAll('[data-mult-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingMultCbs = null;
        this.render();
      });
    });

    const saveMult = async (cbs, input) => {
      const n = Math.round(Number(input?.value));
      if (!Number.isFinite(n) || n < 1) {
        this.showToast('Informe um múltiplo inteiro, 1 ou maior.', 'error');
        return;
      }
      config.cbsMult = { ...(config.cbsMult || {}), [cbs]: n };
      // Valores antigos dos vínculos manuais desse CBS deixam de existir (evita nova divergência)
      for (const d of config.customDePara || []) if (pad(d.codCBS) === cbs) d.mult = null;
      this.editingMultCbs = null;
      await saveAndRender(`Múltiplo do CBS ${cbs} definido como ${n} (vale para todos os itens com esse código).`);
    };
    this.bodyEl.querySelectorAll('[data-mult-save]').forEach((btn) => {
      btn.addEventListener('click', () => saveMult(btn.dataset.multSave, btn.parentElement.querySelector('[data-mult-input]')));
    });
    this.bodyEl.querySelectorAll('[data-mult-input]').forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveMult(this.editingMultCbs, input);
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.editingMultCbs = null;
          this.render();
        }
      });
    });

    this.bodyEl.querySelectorAll('[data-mult-clear]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = { ...(config.cbsMult || {}) };
        delete next[btn.dataset.multClear];
        config.cbsMult = next;
        await saveAndRender(`Múltiplo do CBS ${btn.dataset.multClear} voltou a ser automático.`);
      });
    });
  }

  _renderCloudTab() {
    if (!this.cloud) {
      this.bodyEl.innerHTML = '<div class="callout">Nuvem indisponível nesta versão.</div>';
      return;
    }
    const { cfg, user, status, builtIn, baseInfo } = this.cloud.getState();
    const nVinculos = (this.getConfig().customDePara || []).length;

    const statusBox =
      status.mode === 'cloud'
        ? `<div class="callout callout-success"><strong>Conectado como ${esc(user?.email || '')}.</strong> Vínculos De-Para, motivos revisados, frases, feriados e prazos são compartilhados com a equipe.</div>`
        : status.mode === 'error'
          ? `<div class="callout callout-warn"><strong>Problema com a nuvem:</strong> ${esc(status.message || '')}. Os dados continuam salvos neste navegador.</div>`
          : `<div class="callout"><strong>Hoje tudo fica só neste navegador.</strong> Se limpar os dados do navegador ou trocar de computador, os ${nVinculos} vínculo(s) e as configurações se perdem (a não ser que tenha um backup). Conecte a nuvem para guardar com segurança e compartilhar com a equipe.</div>`;

    this.bodyEl.innerHTML = `
      ${statusBox}

      ${
        user
          ? `
        <div style="display:flex;flex-wrap:wrap;gap:10px;">
          <button type="button" class="btn btn-primary" id="btn-cloud-upload" title="Envia para a nuvem os vínculos e configurações que existem só neste navegador (não apaga nada lá)">Enviar dados deste navegador para a nuvem</button>
          <button type="button" class="btn" id="btn-cloud-reload">Atualizar da nuvem</button>
          <button type="button" class="btn" id="btn-cloud-base" title="Substitui a base original de vínculos na nuvem pela deste navegador. É ela que aparece no Excel (visão vw_depara_completo).">Enviar base original para a nuvem</button>
          <button type="button" class="btn btn-danger-ghost" id="btn-cloud-logout" style="margin-left:auto;">Sair</button>
        </div>
        <div class="sub-line">Projeto: <span class="mono">${esc(cfg.url)}</span></div>
        <div class="sub-line">${
          baseInfo
            ? `Base original na nuvem: ${Number(baseInfo.itens || 0).toLocaleString('pt-BR')} itens, enviada em ${esc(new Date(baseInfo.enviadoEm).toLocaleString('pt-BR'))}${baseInfo.enviadoPor ? ` por ${esc(baseInfo.enviadoPor)}` : ''}. É a lista completa (base + vínculos manuais) que o Excel lê.`
            : 'A base original ainda não está na nuvem. Ela é enviada sozinha depois que o administrador rodar supabase/vinculos_excel.sql.'
        }</div>`
          : `
        <form id="form-cloud" class="form-grid" autocomplete="on">
          ${
            builtIn
              ? `<input type="hidden" name="url" value="${esc(cfg.url)}" />
          <input type="hidden" name="anonKey" value="${esc(cfg.anonKey)}" />`
              : `<div class="form-field" style="grid-column:span 2;">
            <label>URL do projeto Supabase</label>
            <input name="url" required value="${esc(cfg.url)}" placeholder="https://xxxx.supabase.co" />
          </div>
          <div class="form-field" style="grid-column:span 2;">
            <label>Chave pública (anon key)</label>
            <input name="anonKey" required value="${esc(cfg.anonKey)}" placeholder="sb_publishable_…" />
          </div>`
          }
          <div class="form-field">
            <label>E-mail</label>
            <input name="email" type="email" required autocomplete="username" />
          </div>
          <div class="form-field">
            <label>Senha</label>
            <input name="password" type="password" required autocomplete="current-password" />
          </div>
          <button type="submit" class="btn btn-primary">Entrar</button>
        </form>
        ${
          builtIn
            ? '<div class="sub-line">Ainda não tem login? Peça para o administrador criar o seu no Supabase (Authentication → Users → Add user).</div>'
            : cfg.url
              ? '<button type="button" class="btn btn-xs btn-ghost" id="btn-cloud-forget">Esquecer este projeto</button>'
              : ''
        }`
      }

      ${
        builtIn
          ? '<div class="sub-line">Os arquivos CSV e a planilha TOTVS nunca vão para a nuvem: continuam sendo lidos só no seu navegador.</div>'
          : `<details>
        <summary><strong>Como configurar a nuvem (uma vez só)</strong></summary>
        <ol class="sub-line" style="line-height:1.6;">
          <li>Crie um projeto gratuito em supabase.com.</li>
          <li>No <em>SQL Editor</em>, rode o arquivo <span class="mono">supabase/schema.sql</span> deste projeto. Ele cria as tabelas e a regra de segurança que só libera usuários logados.</li>
          <li>Em <em>Authentication → Providers → Email</em>, desligue o cadastro aberto, e em <em>Users → Add user</em> crie um login para cada pessoa da equipe.</li>
          <li>Em <em>Project Settings → API</em>, copie a <em>Project URL</em> e a <em>anon public key</em> para os campos acima.</li>
          <li>Depois de entrar, clique em <em>Enviar dados deste navegador para a nuvem</em> para levar os vínculos que você já cadastrou.</li>
        </ol>
        <div class="sub-line">Os arquivos CSV e a planilha TOTVS nunca vão para a nuvem: continuam sendo lidos só no seu navegador.</div>
      </details>`
      }
    `;

    const run = async (btn, fn) => {
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Aguarde…';
      try {
        await fn();
      } catch (err) {
        this.showToast(`Nuvem: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = label;
        this.render();
      }
    };

    const form = this.bodyEl.querySelector('#form-cloud');
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      run(form.querySelector('button[type=submit]'), async () => {
        const u = await this.cloud.connect({
          url: fd.get('url'),
          anonKey: fd.get('anonKey'),
          email: fd.get('email'),
          password: fd.get('password')
        });
        this.showToast(`Conectado como ${u?.email || 'usuário'}.`, 'success');
      });
    });
    const on = (id, fn) => {
      const b = this.bodyEl.querySelector(id);
      b?.addEventListener('click', () => run(b, fn));
    };
    on('#btn-cloud-upload', async () => {
      const r = await this.cloud.uploadLocal();
      this.showToast(`Enviado: ${r.vinculos} vínculo(s) e ${r.configuracoes} configuração(ões) que faltavam na nuvem.`, 'success');
    });
    on('#btn-cloud-base', async () => {
      const info = await this.cloud.uploadBase();
      this.showToast(`Base original enviada: ${Number(info.itens).toLocaleString('pt-BR')} itens.`, 'success');
    });
    on('#btn-cloud-reload', async () => {
      await this.cloud.reload();
      this.showToast("Dados atualizados da nuvem.", "success");
    });
    on('#btn-cloud-logout', async () => {
      await this.cloud.logout();
      this.showToast('Você saiu da nuvem. Os dados seguem salvos neste navegador.');
    });
    on('#btn-cloud-forget', async () => {
      await this.cloud.forget();
    });
  }

  _renderBasesBackupTab() {
    const config = this.getConfig();
    this.bodyEl.innerHTML = `
      <div class="callout">
        <strong>Normalmente você não precisa mexer aqui.</strong> O app já vem com as bases de itens, hospitais e motivos.
        Use esta tela só quando cadastrar itens novos no <span class="mono">importador_gtplan.xlsm</span> ou quando o GTplan mudar a lista de motivos.
      </div>
      <div class="sub-line">
        Em uso agora: <strong>${config.todasBases.length.toLocaleString('pt-BR')}</strong> itens De-Para,
        <strong>${config.motivos.length.toLocaleString('pt-BR')}</strong> motivos de clientes,
        <strong>${config.hospitais.length}</strong> hospitais,
        <strong>${config.customDePara.length}</strong> vínculos manuais.
        ${config.basesImportedAt ? `Bases importadas por você em ${esc(new Date(config.basesImportedAt).toLocaleString('pt-BR'))}.` : 'Usando as bases que vêm com o app.'}
      </div>

      <div class="ingest-grid">
        <div class="dropzone" style="cursor:default;flex-direction:column;align-items:flex-start;">
          <div class="dropzone-title">Atualizar itens e hospitais</div>
          <div class="dropzone-meta">Selecione o <span class="mono">importador_gtplan.xlsm</span> (lê as abas todasBases e Hospitais)</div>
          <input type="file" id="inp-import-xlsm" accept=".xlsm,.xlsx" style="display:block;margin-top:6px;" />
        </div>
        <div class="dropzone" style="cursor:default;flex-direction:column;align-items:flex-start;">
          <div class="dropzone-title">Atualizar lista de motivos dos clientes</div>
          <div class="dropzone-meta">Selecione o <span class="mono">motivos_follow_up_todos_os_clientes.csv</span></div>
          <input type="file" id="inp-import-motivos" accept=".csv" style="display:block;margin-top:6px;" />
        </div>
      </div>

      <div style="padding-top:8px;border-top:1px solid var(--border-soft);">${this._exportDeParaHtml(config)}</div>

      <div style="display:flex;flex-wrap:wrap;gap:10px;padding-top:8px;border-top:1px solid var(--border-soft);">
        <button type="button" class="btn btn-primary" id="btn-export-backup" title="Salva vínculos, frases, motivos revisados e prazos num arquivo para levar a outro computador">Baixar backup</button>
        <label class="btn" style="cursor:pointer;">
          Carregar backup
          <input type="file" id="inp-import-backup" accept=".json" style="display:none;" />
        </label>
        <button type="button" class="btn btn-danger-ghost" id="btn-reset-seed" style="margin-left:auto;">Voltar ao padrão de fábrica…</button>
      </div>
    `;

    this._bindExportDePara(config);
    this.bodyEl.querySelector('#inp-import-motivos').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
      const nextMotivos = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i], ';');
        if (cols.length >= 4 && cols[0] && cols[2]) {
          nextMotivos.push({
            codCliente: cols[0].trim(),
            cliente: cols[1].trim(),
            codigo: cols[2].trim(),
            desc: cols[3].trim()
          });
        }
      }
      if (nextMotivos.length === 0) {
        this.showToast('Nenhum motivo válido encontrado no CSV.');
        return;
      }
      config.motivos = nextMotivos;
      config.basesImportedAt = new Date().toISOString();
      await this.onConfigChanged(config, true);
      this.showToast(`${nextMotivos.length} motivos importados e salvos!`);
      this.render();
    });

    this.bodyEl.querySelector('#inp-import-xlsm').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      let sheetsRaw;
      try {
        sheetsRaw = await readWorkbookSheets(new Uint8Array(await file.arrayBuffer()), ['todasBases', 'Hospitais']);
      } catch (err) {
        this.showToast(`Erro ao ler ${file.name}: ${err.message}`, 'error');
        return;
      }
      // Lê colunas pelo nome, ignorando acentos/maiúsculas/espaços ("Cód Cliente" = "COD CLIENTE")
      const pick = (row, ...names) => {
        const wanted = names.map(normalizeText);
        for (const [k, v] of Object.entries(row)) {
          if (wanted.includes(normalizeText(k)) && String(v ?? '').trim() !== '') return String(v).trim();
        }
        return '';
      };
      let nItens = 0;
      let nHosp = 0;
      if (sheetsRaw.todasBases?.length) {
        const mapped = rowsToObjects(sheetsRaw.todasBases, 1)
          .filter((r) => pick(r, 'Cod CBS'))
          .map((r) => ({
            codSap: pick(r, 'Cod Item C SAP'),
            codItem: pick(r, 'Cod Item C Gtplan'),
            descItem: pick(r, 'Desc Item C'),
            codCBS: pick(r, 'Cod CBS').padStart(6, '0'),
            descCBS: pick(r, 'Descrição CBS', 'Desc CBS'),
            mult: Math.max(1, Number(pick(r, 'Multiplicador')) || 1)
          }));
        if (mapped.length) {
          config.todasBases = mapped;
          config.todasBasesImportedAt = new Date().toISOString();
          nItens = mapped.length;
        }
      }
      if (sheetsRaw.Hospitais?.length) {
        const mappedH = rowsToObjects(sheetsRaw.Hospitais, 1)
          .map((r) => ({
            estab: pick(r, 'Estab'),
            codCliente: pick(r, 'Cód Cliente', 'Cliente'),
            loja: pick(r, 'Loja'),
            concat2: pick(r, 'Concatenar2', 'Concat2'),
            nome: pick(r, 'Nome Fantasia', 'Nome'),
            uf: pick(r, 'UF').toUpperCase(),
            sla: Math.max(1, Number(pick(r, 'SLA')) || 1)
          }))
          .filter((h) => h.estab || h.nome);
        if (mappedH.length) {
          config.hospitais = mappedH;
          nHosp = mappedH.length;
        }
      }
      if (!nItens && !nHosp) {
        this.showToast(`Não encontrei as abas todasBases/Hospitais em ${file.name}.`, 'error');
        return;
      }
      config.basesImportedAt = new Date().toISOString();
      await this.onConfigChanged(config, true);
      this.showToast(`Bases atualizadas: ${nItens.toLocaleString('pt-BR')} itens e ${nHosp} hospitais.`, 'success');
      this.render();
    });

    this.bodyEl.querySelector('#btn-export-backup').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gtplan_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    this.bodyEl.querySelector('#inp-import-backup').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        await this.onConfigChanged(parsed, true);
        this.showToast('Backup JSON restaurado com sucesso!');
        this.render();
      } catch (err) {
        this.showToast(`Erro no backup: ${err.message}`);
      }
    });

    this.bodyEl.querySelector('#btn-reset-seed').addEventListener('click', async () => {
      const ok = window.confirm(
        'Restaurar os dados de fábrica apaga De-Paras customizados, frases, revisões de motivos, regras personalizadas, parâmetros, edições das bases, prazos e feriados salvos neste navegador.\n\nRecomendado: exporte um Backup JSON antes.\n\nContinuar?'
      );
      if (!ok) return;
      await this.onResetConfig();
      this.showToast('Configurações restauradas ao padrão inicial.');
      this.render();
    });
  }

  _renderExplorerTab() {
    const config = this.getConfig();
    const hiddenSet = new Set(config.deParaHidden || []);
    const customItems = (config.customDePara || []).map((d) => ({ ...d, source: 'Manual', key: `c:${d.id}` }));
    const baseItems = (config.todasBases || []).map((b) => {
      const bk = baseDeParaKey(b);
      return { ...b, source: 'todasBases', baseKey: bk, key: `b:${bk}`, hidden: hiddenSet.has(bk) };
    });
    const visibleBase = baseItems.filter((b) => !b.hidden);
    const allItems = [...customItems, ...visibleBase];
    // Múltiplo efetivo de cada CBS (mesma regra do motor) e quais têm valores divergentes
    const multInfo = this._multInfo(config);
    const pad = (c) => {
      const s = String(c ?? '').replace(/\D/g, '');
      return s ? s.padStart(6, '0') : '';
    };
    const conflictCount = [...multInfo.values()].filter((i) => i.conflict).length;
    const hiddenCount = baseItems.length - visibleBase.length;

    const base = BASES_EDITAVEIS[this.explorerSubTab] ? this.explorerSubTab : null;
    const motivos = this.basesEditor.linhas('motivos');

    const clientMap = new Map();
    for (const m of motivos) {
      if (m.codCliente && !clientMap.has(m.codCliente)) {
        clientMap.set(m.codCliente, m.cliente || '');
      }
    }

    const q = this.explorerSearch.trim().toLowerCase();
    let rows = [];
    let columnsHtml = '';
    let renderRowHtml = () => '';
    let barraHtml = '';
    let novaLinhaHtml = '';

    if (this.explorerSubTab === 'itens') {
      const f = this.explorerItemFilter;
      const pool =
        f === 'hidden'
          ? baseItems.filter((b) => b.hidden)
          : f === 'manual'
            ? customItems
            : f === 'conflict'
              ? allItems.filter((it) => multInfo.get(pad(it.codCBS))?.conflict)
              : allItems;
      rows = pool.filter((it) => {
        if (!q) return true;
        return `${it.codCliente || ''} ${it.codSap || ''} ${it.codItem || ''} ${it.descItem || ''} ${it.codCBS || ''} ${it.descCBS || ''}`
          .toLowerCase()
          .includes(q);
      });
      if (f === 'conflict') rows.sort((a, b) => pad(a.codCBS).localeCompare(pad(b.codCBS)));
      columnsHtml =
        '<th>Origem</th><th>Cliente</th><th>Cód. GTplan / SAP</th><th>Desc. Item</th><th>Cód. CBS</th><th title="Unidades por caixa. Vale para o código CBS inteiro">Mult. do CBS</th><th></th>';

      const multCell = (it) => this._multCellHtml(pad(it.codCBS), multInfo);

      renderRowHtml = (it) => {
        const editing = this.editingDeParaKey === it.key;
        const isManual = it.source === 'Manual';
        if (editing) {
          return `
            <tr class="row-editing" data-key="${esc(it.key)}">
              <td><span class="chip ${isManual ? 'chip-info' : 'chip-neutral'}">${esc(it.source)}</span></td>
              <td><input class="cell-input mono" data-ed="codCliente" value="${esc(it.codCliente || '')}" placeholder="Todos" style="width:70px;" /></td>
              <td><input class="cell-input mono" data-ed="codItem" value="${esc(it.codItem || '')}" style="width:100px;" /></td>
              <td><input class="cell-input" data-ed="descItem" value="${esc(it.descItem || '')}" /></td>
              <td><input class="cell-input mono" data-ed="codCBS" value="${esc(pad(it.codCBS))}" style="width:90px;" /></td>
              <td>${multCell(it)}</td>
              <td class="row-actions">
                <button type="button" class="btn btn-xs btn-primary" data-ed-save="${esc(it.key)}">Salvar</button>
                <button type="button" class="btn btn-xs btn-ghost" data-ed-cancel>Cancelar</button>
                ${isManual ? '' : '<div class="sub-line">Salvar cria uma cópia manual e tira a original da planilha de uso.</div>'}
              </td>
            </tr>`;
        }
        return `
          <tr data-key="${esc(it.key)}" class="${it.hidden ? 'row-hidden' : ''}">
            <td><span class="chip ${isManual ? 'chip-info' : 'chip-neutral'}">${esc(it.source)}</span>${it.hidden ? '<div class="sub-line">excluído</div>' : ''}</td>
            <td class="mono">${esc(it.codCliente || 'Todos')}</td>
            <td class="mono"><strong>${esc(it.codItem)}</strong>${it.codSap ? `<div class="sub-line">SAP: ${esc(it.codSap)}</div>` : ''}</td>
            <td>${esc(it.descItem)}${it.descCBS ? `<div class="sub-line">CBS: ${esc(it.descCBS)}</div>` : ''}</td>
            <td class="mono"><strong>${esc(pad(it.codCBS))}</strong></td>
            <td>${it.hidden ? `<span class="mono">${esc(it.mult ?? '—')}</span>` : multCell(it)}</td>
            <td class="row-actions">
              ${
                it.hidden
                  ? `<button type="button" class="btn btn-xs" data-ed-restore="${esc(it.baseKey)}">Restaurar</button>`
                  : `<button type="button" class="btn btn-xs" data-ed-edit="${esc(it.key)}">Editar</button>
                     <button type="button" class="btn btn-xs btn-danger-ghost" data-ed-del="${esc(it.key)}">Excluir</button>`
              }
            </td>
          </tr>`;
      };
    } else {
      ({ rows, columnsHtml, renderRowHtml, barraHtml, novaLinhaHtml } = this.basesEditor.tabela(base, {
        busca: q,
        cliente: base === 'motivos' ? this.explorerClientFilter : ''
      }));
    }

    const pageSize = 50;
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    this.explorerPage = Math.max(1, Math.min(this.explorerPage, totalPages));
    const start = (this.explorerPage - 1) * pageSize;
    const pageRows = rows.slice(start, start + pageSize);

    const clientOpts = this.explorerSubTab === 'motivos'
      ? `
        <select id="exp-client-filter" class="cell-input" style="width:230px;">
          <option value="">Todos os clientes (${clientMap.size})</option>
          ${Array.from(clientMap.entries())
            .sort((a, b) => Number(a[0]) - Number(b[0]))
            .map(([cod, nm]) => `<option value="${esc(cod)}" ${cod === this.explorerClientFilter ? 'selected' : ''}>${esc(cod)} — ${esc(nm)}</option>`)
            .join('')}
        </select>`
      : '';

    const itemFilterBtn = (key, label, n, cls = '') =>
      `<button type="button" class="btn btn-xs ${this.explorerItemFilter === key ? 'btn-primary' : 'btn-ghost'} ${cls}" data-item-filter="${key}">${label}${
        n !== undefined ? ` (${n.toLocaleString('pt-BR')})` : ''
      }</button>`;
    const itemFilters =
      this.explorerSubTab === 'itens'
        ? `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
            <span class="sub-line">Mostrar:</span>
            ${itemFilterBtn('all', 'Todos', allItems.length)}
            ${itemFilterBtn('manual', 'Vínculos manuais', customItems.length)}
            ${itemFilterBtn('conflict', 'Múltiplo divergente', conflictCount, conflictCount ? 'has-warn' : '')}
            ${itemFilterBtn('hidden', 'Excluídos da planilha', hiddenCount)}
            <span class="sub-line" style="margin-left:auto;">O múltiplo pertence ao código CBS: mudar em uma linha muda em todas com o mesmo CBS.</span>
          </div>`
        : '';

    this.bodyEl.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button type="button" class="btn btn-xs ${this.explorerSubTab === 'itens' ? 'btn-primary' : ''}" data-exp-sub="itens">Itens De-Para (${allItems.length})</button>
        ${Object.entries(BASES_EDITAVEIS)
          .map(([k, d]) => `<button type="button" class="btn btn-xs ${base === k ? 'btn-primary' : ''}" data-exp-sub="${k}">${d.titulo} (${this.basesEditor.linhas(k).length})</button>`)
          .join('')}
      </div>

      ${barraHtml}
      ${itemFilters}

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <input type="text" id="exp-search" class="cell-input" style="flex:1;min-width:220px;" value="${esc(this.explorerSearch)}" placeholder="Pesquisar na base selecionada..." />
        ${clientOpts}
        <span class="sub-line">${rows.length.toLocaleString('pt-BR')} registro(s) encontrado(s)</span>
      </div>

      <div style="max-height:380px;overflow:auto;border:1px solid var(--border-soft);border-radius:8px;">
        <table class="triage-table">
          <thead><tr>${columnsHtml}</tr></thead>
          <tbody>
            ${
              novaLinhaHtml}${
              pageRows.length === 0 && !novaLinhaHtml
                ? '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:20px;">Nenhum registro encontrado.</td></tr>'
                : pageRows.map(renderRowHtml).join('')
            }
          </tbody>
        </table>
      </div>

      <div class="pagination-bar" style="border-radius:8px;border:1px solid var(--border-soft);">
        <div>Exibindo <strong>${rows.length === 0 ? 0 : start + 1}</strong>–<strong>${Math.min(start + pageRows.length, rows.length)}</strong> de <strong>${rows.length}</strong></div>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="btn btn-xs" id="exp-prev" ${this.explorerPage <= 1 ? 'disabled' : ''}>← Anterior</button>
          <span>Página ${this.explorerPage} de ${totalPages}</span>
          <button type="button" class="btn btn-xs" id="exp-next" ${this.explorerPage >= totalPages ? 'disabled' : ''}>Próxima →</button>
        </div>
      </div>
    `;

    // ---- Edição dos itens De-Para direto na consulta ----
    const saveAndRender = async (msg) => {
      await this.onConfigChanged(config, true);
      if (msg) this.showToast(msg, 'success');
      this.render();
    };
    const findItem = (key) => [...customItems, ...baseItems].find((it) => it.key === key);

    this.bodyEl.querySelectorAll('[data-item-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.explorerItemFilter = btn.dataset.itemFilter;
        this.explorerPage = 1;
        this.editingDeParaKey = null;
        this.editingMultCbs = null;
        this.render();
      });
    });

    this.bodyEl.querySelectorAll('[data-ed-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingDeParaKey = btn.dataset.edEdit;
        this.editingMultCbs = null;
        this.render();
        this.bodyEl.querySelector('.row-editing [data-ed="codCBS"]')?.focus();
      });
    });

    this.bodyEl.querySelectorAll('[data-ed-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingDeParaKey = null;
        this.render();
      });
    });

    this.bodyEl.querySelectorAll('[data-ed-save]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const it = findItem(btn.dataset.edSave);
        const tr = btn.closest('tr');
        if (!it || !tr) return;
        const val = (k) => String(tr.querySelector(`[data-ed="${k}"]`)?.value ?? '').trim();
        const next = {
          codCliente: val('codCliente'),
          codItem: val('codItem'),
          descItem: val('descItem'),
          codCBS: pad(val('codCBS'))
        };
        if (!next.codItem || !next.codCBS) {
          this.showToast('Cód. GTplan e Cód. CBS são obrigatórios.', 'error');
          return;
        }
        const changed =
          next.codCliente !== (it.codCliente || '') ||
          next.codItem !== String(it.codItem || '') ||
          next.descItem !== String(it.descItem || '') ||
          next.codCBS !== pad(it.codCBS);
        this.editingDeParaKey = null;
        if (!changed) {
          this.render();
          return;
        }
        if (it.source === 'Manual') {
          const target = config.customDePara.find((d) => d.id === it.id);
          // mult null: o múltiplo vem do CBS (planilha / definido por você / TOTVS)
          if (target) Object.assign(target, next, { mult: null, updatedAt: new Date().toISOString() });
        } else {
          // Item da planilha: tira o original de uso e grava a versão corrigida como vínculo manual
          config.deParaHidden = [...new Set([...(config.deParaHidden || []), it.baseKey])];
          config.customDePara.push({ id: newId(), ...next, mult: null, createdAt: new Date().toISOString() });
        }
        await saveAndRender('Vínculo atualizado e lote recalculado.');
      });
    });

    this.bodyEl.querySelectorAll('[data-ed-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const it = findItem(btn.dataset.edDel);
        if (!it) return;
        const label = `${it.codItem} → ${pad(it.codCBS)}`;
        if (it.source === 'Manual') {
          if (!window.confirm(`Excluir o vínculo manual ${label}?`)) return;
          config.customDePara = config.customDePara.filter((d) => d.id !== it.id);
        } else {
          if (!window.confirm(`Deixar de usar o item da planilha ${label}?\n\nEle não é apagado da planilha: fica em "Excluídos da planilha" e pode ser restaurado.`)) return;
          config.deParaHidden = [...new Set([...(config.deParaHidden || []), it.baseKey])];
        }
        await saveAndRender(`Vínculo ${label} excluído.`);
      });
    });

    this.bodyEl.querySelectorAll('[data-ed-restore]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        config.deParaHidden = (config.deParaHidden || []).filter((k) => k !== btn.dataset.edRestore);
        await saveAndRender('Item da planilha restaurado.');
      });
    });

    this._bindMultEditing(config, saveAndRender);
    if (base) this.basesEditor.ligar(this.bodyEl, base);

    this.bodyEl.querySelectorAll('[data-exp-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.explorerSubTab = btn.dataset.expSub;
        this.basesEditor.fechar();
        this.basesEditor.verExcluidos = false;
        this.editingDeParaKey = null;
        this.editingMultCbs = null;
        this.explorerPage = 1;
        this.explorerSearch = '';
        this.render();
      });
    });

    this.bodyEl.querySelector('#exp-search').addEventListener('input', (e) => {
      this.explorerSearch = e.target.value;
      this.explorerPage = 1;
      const caret = e.target.selectionStart;
      this.render();
      const el = this.bodyEl.querySelector('#exp-search');
      if (el) {
        el.focus();
        el.setSelectionRange(caret, caret);
      }
    });

    const cliSel = this.bodyEl.querySelector('#exp-client-filter');
    if (cliSel) {
      cliSel.addEventListener('change', () => {
        this.explorerClientFilter = cliSel.value;
        this.explorerPage = 1;
        this.render();
      });
    }

    this.bodyEl.querySelector('#exp-prev').addEventListener('click', () => {
      this.explorerPage--;
      this.render();
    });
    this.bodyEl.querySelector('#exp-next').addEventListener('click', () => {
      this.explorerPage++;
      this.render();
    });
  }
}
