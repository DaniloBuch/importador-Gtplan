/**
 * parametrosTab.js — aba "Parâmetros do cálculo": números, listas de palavras e textos que antes eram fixos no código.
 */
import { INTENT_SLUGS } from '../core/motiveResolver.js';
import { DEFAULT_PARAMETROS, PARAM_DEFS, getParametros, lerParametro } from '../core/parametros.js';

const esc = (v) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const situacao = (slug) => INTENT_SLUGS.find((s) => s.slug === slug)?.label || slug;
const emTexto = (v) => (Array.isArray(v) ? v.join('; ') : String(v ?? ''));

const pesosEmTexto = (l) => (l || []).map(([p, n]) => `${p} = ${n}`).join('\n');
function lerPesos(s, nome) {
  const out = [];
  for (const linha of String(s).split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = linha.match(/^(.+?)\s*=\s*(\d+)$/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 10) return { erro: `${nome}: escreva "palavra = peso", com peso de 1 a 10 ("${linha}").` };
    out.push([m[1], Number(m[2])]);
  }
  return { valor: out };
}

export function renderParametrosTab(container, { getConfig, onConfigChanged, showToast }) {
  const config = getConfig();
  const P = getParametros(config);
  const slugsTexto = [...new Set([...Object.keys(DEFAULT_PARAMETROS.palavrasTexto), ...INTENT_SLUGS.map((s) => s.slug)])];

  const campo = (d) => {
    const mudou = !igual(P[d.chave], d.padrao);
    const ctl =
      d.tipo === 'numero'
        ? `<input type="number" step="any" min="${d.min}" max="${d.max}" id="p-${d.chave}" data-param="${d.chave}" value="${esc(P[d.chave])}" />`
        : `<input id="p-${d.chave}" data-param="${d.chave}" value="${esc(emTexto(P[d.chave]))}" />`;
    const ajuda = [d.ajuda, d.vars?.length ? `Pode usar ${d.vars.map((v) => `{${v}}`).join(', ')}.` : ''].filter(Boolean).join(' ');
    return `
      <div class="form-field param-campo">
        <label for="p-${d.chave}">${esc(d.label)} ${mudou ? '<span class="chip chip-info">Alterado</span>' : ''}</label>
        ${ctl}
        ${ajuda ? `<span class="sub-line">${esc(ajuda)}</span>` : ''}
        ${mudou ? `<span class="sub-line">Padrão: ${esc(emTexto(d.padrao))} <button type="button" class="btn btn-xs btn-ghost" data-padrao="${d.chave}">Usar o padrão</button></span>` : ''}
      </div>`;
  };
  const grupo = (g) => PARAM_DEFS.filter((d) => d.grupo === g).map(campo).join('');

  const root = document.createElement('div');
  root.className = 'param-tab';
  root.innerHTML = `
    <div class="sub-line">Estes valores valem para todas as linhas. Para um caso específico (um cliente, um item), use <strong>Regras personalizadas</strong>.</div>
    <section><h3>Números</h3><div class="param-grid">${grupo('numeros')}</div></section>
    <section><h3>Palavras e códigos</h3><div class="sub-line">Separe com ponto e vírgula.</div><div class="param-grid">${grupo('listas')}</div></section>
    <section><h3>Textos da observação</h3><div class="sub-line">A data dd/mm: entra sozinha na frente.</div><div class="param-grid">${grupo('textos')}</div></section>
    <details><summary>Palavras na observação que indicam a situação</summary>
      <div class="sub-line">Usadas ao digitar uma observação, para sugerir o motivo. Vale a primeira situação da lista que tiver uma palavra no texto.</div>
      <div class="param-grid">${slugsTexto
        .map((s) => `<div class="form-field"><label for="pt-${s}">${esc(situacao(s))}</label><input id="pt-${s}" data-pal-texto="${s}" value="${esc(emTexto(P.palavrasTexto[s] || []))}" /></div>`)
        .join('')}</div></details>
    <details><summary>Palavras no nome do motivo do cliente</summary>
      <div class="sub-line">Usadas quando o cliente não tem um motivo revisado nem no mapa. Uma por linha, com peso de 1 a 10: ganha o motivo de maior peso.</div>
      <div class="param-grid">${INTENT_SLUGS.map(
        ({ slug, label }) => `<div class="form-field"><label for="pm-${slug}">${esc(label)}</label><textarea rows="5" class="cell-input" id="pm-${slug}" data-pal-motivo="${slug}">${esc(pesosEmTexto(P.palavrasMotivo[slug]))}</textarea></div>`
      ).join('')}</div></details>
    <div class="regra-rodape">
      <button type="button" class="btn btn-danger-ghost" data-tudo-padrao>Voltar tudo ao padrão</button>
      <button type="button" class="btn btn-primary" data-salvar>Salvar parâmetros</button>
    </div>`;
  container.replaceChildren(root);

  const gravar = async (parametros, msg) => {
    config.parametros = parametros;
    await onConfigChanged(config, true);
    showToast(msg, 'success');
    renderParametrosTab(container, { getConfig, onConfigChanged, showToast });
  };

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.padrao) {
      const def = PARAM_DEFS.find((d) => d.chave === b.dataset.padrao);
      root.querySelector(`[data-param="${def.chave}"]`).value = emTexto(def.padrao);
      showToast('Valor padrão preenchido. Clique em "Salvar parâmetros" para valer.');
    } else if ('tudoPadrao' in b.dataset) {
      if (!window.confirm('Voltar todos os números, palavras e textos desta tela ao padrão?')) return;
      // As exceções por estabelecimento ficam em outra tela e não são tocadas
      const { excecoesEstab } = config.parametros || {};
      await gravar(excecoesEstab ? { excecoesEstab } : {}, 'Parâmetros de volta ao padrão.');
    } else if ('salvar' in b.dataset) {
      // Guarda só o que é diferente do padrão
      const { excecoesEstab } = config.parametros || {};
      const novo = excecoesEstab ? { excecoesEstab } : {};
      const erro = (msg, el) => {
        showToast(msg, 'error');
        const det = el.closest('details');
        if (det) det.open = true;
        el.focus();
      };
      for (const d of PARAM_DEFS) {
        const el = root.querySelector(`[data-param="${d.chave}"]`);
        const r = lerParametro(d, el.value);
        if (r.erro) return erro(r.erro, el);
        if (!igual(r.valor, d.padrao)) novo[d.chave] = r.valor;
      }
      const grupoSlug = (attr, chave, ler) => {
        const difs = {};
        for (const el of root.querySelectorAll(`[data-${attr}]`)) {
          const slug = el.getAttribute(`data-${attr}`);
          const r = ler(el.value, situacao(slug));
          if (r.erro) {
            erro(r.erro, el);
            return false;
          }
          if (!igual(r.valor, DEFAULT_PARAMETROS[chave][slug] || [])) difs[slug] = r.valor;
        }
        if (Object.keys(difs).length) novo[chave] = difs;
        return true;
      };
      if (!grupoSlug('pal-texto', 'palavrasTexto', (s) => lerParametro({ tipo: 'lista' }, s))) return;
      if (!grupoSlug('pal-motivo', 'palavrasMotivo', lerPesos)) return;
      await gravar(novo, 'Parâmetros salvos e lote recalculado.');
    }
  });
}
