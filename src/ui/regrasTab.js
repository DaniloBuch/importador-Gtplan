/**
 * regrasTab.js — aba "Regras personalizadas": lista na ordem em que valem, editor e prévia nas linhas carregadas.
 */
import { INTENT_SLUGS } from '../core/motiveResolver.js';
import { CAMPOS_REGRA, OPERADORES_REGRA, VARS_OBSERVACAO, descreverRegra, operadoresDoCampo, validarRegra } from '../core/regrasCustom.js';
import { newId } from '../storage/repository.js';

const esc = (v) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');
const opt = (v, label, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(label)}</option>`;
const semValor = (op) => Boolean(OPERADORES_REGRA.find((o) => o.id === op)?.semValor);
const tipoDe = (campo) => CAMPOS_REGRA.find((c) => c.id === campo)?.tipo;

const novaRegra = () => ({
  id: newId(),
  nome: '',
  ativa: true,
  combinar: 'todas',
  condicoes: [{ campo: 'desc_item', op: 'contem', valor: '' }],
  acoes: { motivo: null, observacao: '', prazo: null }
});

export class RegrasTab {
  /** @param {{getConfig, getMotiveResolver, onConfigChanged, showToast, previaRegra, contarRegras}} deps */
  constructor(deps) {
    Object.assign(this, deps);
    this.rascunho = null; // regra em edição (cópia; só entra na configuração ao salvar)
    this.timer = null;
  }

  render(container) {
    this.root = document.createElement('div');
    this.root.className = 'regras-tab';
    container.replaceChildren(this.root);
    this.root.addEventListener('click', (e) => this._onClick(e));
    this.root.addEventListener('input', (e) => this._onInput(e));
    this.root.addEventListener('change', (e) => this._onChange(e));
    this._desenhar();
  }

  _desenhar() {
    clearTimeout(this.timer);
    this.root.innerHTML = this.rascunho ? this._editorHtml() : this._listaHtml();
    if (this.rascunho) this._previa();
  }

  // ---------- Lista ----------

  _listaHtml() {
    const regras = this.getConfig().regras || [];
    const { total, porId } = this.contarRegras();
    const itens = regras
      .map((r, i) => {
        const d = descreverRegra(r);
        const n = porId.get(r.id) || 0;
        const ativa = r.ativa !== false;
        return `
        <li class="regra-item ${ativa ? '' : 'is-off'}">
          <div class="regra-ordem">
            <button type="button" class="btn btn-xs btn-ghost" data-mover="${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir a regra ${esc(r.nome)}" title="Subir">↑</button>
            <span class="mono">${i + 1}</span>
            <button type="button" class="btn btn-xs btn-ghost" data-mover="${i}:1" ${i === regras.length - 1 ? 'disabled' : ''} aria-label="Descer a regra ${esc(r.nome)}" title="Descer">↓</button>
          </div>
          <div class="regra-corpo">
            <strong>${esc(r.nome)}</strong>
            <div class="sub-line"><b>Se</b> ${esc(d.se)}</div>
            <div class="sub-line"><b>Então</b> ${esc(d.entao)}</div>
          </div>
          <div class="regra-acoes">
            ${total ? `<span class="chip ${ativa && n ? 'chip-info' : 'chip-neutral'}">${ativa ? `${fmt(n)} linha${n === 1 ? '' : 's'}` : 'Desligada'}</span>` : ''}
            <label class="regra-liga"><input type="checkbox" data-ligar="${i}" ${ativa ? 'checked' : ''} /> Ligada</label>
            <button type="button" class="btn btn-xs" data-editar="${i}">Editar</button>
            <button type="button" class="btn btn-xs btn-danger-ghost" data-excluir="${i}">Excluir</button>
          </div>
        </li>`;
      })
      .join('');
    return `
      <div class="regras-topo">
        <div class="sub-line">
          As regras são aplicadas depois do cálculo automático. Se mais de uma servir para a mesma linha, vale a que está mais acima.
          Linhas que você editou à mão não mudam.
        </div>
        <button type="button" class="btn btn-primary" data-nova>+ Nova regra</button>
      </div>
      ${
        regras.length
          ? `<ol class="regras-lista">${itens}</ol>`
          : `<div class="regras-vazio"><strong>Nenhuma regra criada</strong>
               <div class="sub-line">Exemplo: se <b>Desc. Item</b> contém "luva" e o <b>Cód. Cliente</b> é 113, usar um motivo e uma observação específicos.</div></div>`
      }`;
  }

  async _salvarLista(regras, msg) {
    const config = this.getConfig();
    config.regras = regras;
    await this.onConfigChanged(config, true);
    this.showToast(msg, 'success');
    this._desenhar();
  }

  // ---------- Editor ----------

  _editorHtml() {
    const r = this.rascunho;
    const grupos = [...new Set(CAMPOS_REGRA.map((c) => c.grupo))];
    const campos = (sel) =>
      grupos.map((g) => `<optgroup label="${g}">${CAMPOS_REGRA.filter((c) => c.grupo === g).map((c) => opt(c.id, c.label, sel)).join('')}</optgroup>`).join('');
    const valor = (c, i) => {
      if (semValor(c.op)) return '<span></span>';
      const tipo = tipoDe(c.campo);
      if (tipo === 'situacao') {
        return `<select data-cond="${i}:valor" aria-label="Valor">${opt('', 'Escolha…', c.valor)}${INTENT_SLUGS.map((s) => opt(s.slug, s.label, c.valor)).join('')}</select>`;
      }
      const dica = { numero: 'Ex.: 10', data: 'dd/mm/aaaa', texto: 'Vários: separe com ;' }[tipo];
      return `<input data-cond="${i}:valor" value="${esc(c.valor)}" placeholder="${dica}" aria-label="Valor" />`;
    };
    const m = r.acoes.motivo;
    const p = r.acoes.prazo;
    return `
      <div class="form-field">
        <label for="regra-nome">Nome da regra</label>
        <input id="regra-nome" data-nome value="${esc(r.nome)}" placeholder="Ex.: Luvas do cliente 113" />
      </div>

      <section class="regra-bloco">
        <div class="regra-bloco-titulo"><strong>Se</strong>
          <select data-combinar aria-label="Como juntar as condições">
            ${opt('todas', 'todas as condições baterem', r.combinar)}${opt('qualquer', 'qualquer condição bater', r.combinar)}
          </select>
        </div>
        ${r.condicoes
          .map(
            (c, i) => `
          <div class="regra-cond">
            <select data-cond="${i}:campo" aria-label="Campo">${campos(c.campo)}</select>
            <select data-cond="${i}:op" aria-label="Comparação">${operadoresDoCampo(c.campo).map((o) => opt(o.id, o.label, c.op)).join('')}</select>
            ${valor(c, i)}
            <button type="button" class="btn btn-xs btn-ghost" data-tirar-cond="${i}" ${r.condicoes.length === 1 ? 'disabled' : ''} aria-label="Remover condição">×</button>
          </div>`
          )
          .join('')}
        <div><button type="button" class="btn btn-xs" data-mais-cond>+ Condição</button>
          <span class="sub-line">Maiúsculas e acentos não fazem diferença.</span></div>
      </section>

      <section class="regra-bloco">
        <div class="regra-bloco-titulo"><strong>Então</strong></div>
        <div class="regra-acao">
          <label for="regra-motivo">Motivo</label>
          <select id="regra-motivo" data-motivo-tipo>
            ${opt('', 'Não mudar', m?.tipo || '')}${opt('situacao', 'Pela situação (serve para vários clientes)', m?.tipo)}${opt('codigo', 'Um motivo exato do cliente', m?.tipo)}
          </select>
          ${this._motivoHtml(m)}
        </div>
        <div class="regra-acao">
          <label for="regra-obs">Observação</label>
          <div class="regra-obs">
            <input id="regra-obs" data-obs value="${esc(r.acoes.observacao)}" placeholder="Vazio: não mudar. A data dd/mm: entra sozinha na frente" />
            <div class="regra-vars"><span class="sub-line">Inserir:</span>${VARS_OBSERVACAO.map((v) => `<button type="button" class="btn btn-xs btn-ghost mono" data-var="${v}">{${v}}</button>`).join('')}</div>
          </div>
        </div>
        <div class="regra-acao">
          <label for="regra-prazo">Prazo de entrega</label>
          <select id="regra-prazo" data-prazo-tipo>
            ${opt('', 'Não mudar', p?.tipo || '')}${opt('fixo', 'Usar um prazo fixo', p?.tipo)}${opt('somar', 'Somar ou tirar dias', p?.tipo)}
          </select>
          ${p ? `<span class="regra-dias"><input type="number" data-prazo-dias value="${Number.isFinite(p.dias) ? p.dias : ''}" aria-label="Dias úteis" /> dias úteis</span>` : ''}
        </div>
      </section>

      <section class="regra-bloco regra-previa" data-previa aria-live="polite"></section>

      <div class="regra-rodape">
        <button type="button" class="btn btn-ghost" data-cancelar>Cancelar</button>
        <button type="button" class="btn btn-primary" data-salvar>Salvar regra</button>
      </div>`;
  }

  /** Clientes citados em "Cód. Cliente é igual a". */
  _clientesDaRegra() {
    return this.rascunho.condicoes
      .filter((c) => c.campo === 'cod_cliente' && c.op === 'igual')
      .flatMap((c) => String(c.valor).split(';'))
      .map((s) => s.trim())
      .filter(Boolean);
  }

  _motivoHtml(m) {
    if (!m) return '';
    if (m.tipo === 'situacao') {
      return `<select data-motivo-valor aria-label="Situação">${opt('', 'Escolha…', m.valor)}${INTENT_SLUGS.map((s) => opt(s.slug, s.label, m.valor)).join('')}</select>`;
    }
    const clientes = this._clientesDaRegra();
    const resolver = this.getMotiveResolver();
    const lista = clientes.flatMap((c) => resolver.getClientMotives(c));
    if (!lista.length) {
      return `<span class="sub-line">${clientes.length ? `Não há motivos cadastrados para o cliente ${esc(clientes.join(', '))}.` : 'Inclua a condição <b>Cód. Cliente é igual a</b> para ver os motivos dele.'}</span>`;
    }
    const fora = m.valor && !lista.some((x) => x.codigo === m.valor) ? opt(m.valor, `${m.valor} (não é deste cliente)`, m.valor) : '';
    return `<select data-motivo-valor aria-label="Motivo do cliente">${opt('', 'Escolha…', m.valor)}${fora}${lista
      .map((x) => opt(x.codigo, `${clientes.length > 1 ? `${x.codCliente}: ` : ''}${x.codigo} — ${x.desc}`, m.valor))
      .join('')}</select>`;
  }

  // ---------- Prévia ----------

  _agendarPrevia() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this._previa(), 350);
  }

  _previa() {
    const el = this.root?.querySelector('[data-previa]');
    if (!el || !this.rascunho) return;
    const erro = validarRegra({ ...this.rascunho, nome: this.rascunho.nome || 'x' });
    if (erro) {
      el.innerHTML = `<div class="sub-line">Prévia: ${esc(erro)}</div>`;
      return;
    }
    const v = this.previaRegra(this._comRascunho(), this.rascunho.id);
    if (!v) {
      el.innerHTML = '<div class="sub-line">Carregue o CSV do GTplan para ver quantas linhas esta regra muda. Dá para salvar mesmo assim.</div>';
      return;
    }
    const notas = [
      v.acima ? `Outras ${fmt(v.acima)} também batem, mas uma regra mais acima já decide.` : '',
      v.editadas ? `${fmt(v.editadas)} foram editadas à mão e ficam como estão.` : '',
      v.semMotivo ? `${fmt(v.semMotivo)} ficam sem motivo: o cliente não tem o motivo escolhido.` : ''
    ].filter(Boolean);
    const mudou = (a, b) => (a === b ? `<span class="muted">${esc(b || '—')}</span>` : `<span class="muted antes">${esc(a || 'vazio')}</span><br>${esc(b || 'vazio')}`);
    el.innerHTML = `
      <div><strong>Esta regra vale para ${fmt(v.afetadas)} de ${fmt(v.total)} linhas carregadas</strong>${this.rascunho.ativa === false ? ' <span class="chip chip-neutral">Desligada: só vale quando ligar</span>' : ''}</div>
      ${notas.map((n) => `<div class="sub-line">${n}</div>`).join('')}
      ${
        v.exemplos.length
          ? `<div class="regra-exemplos"><table class="triage-table">
              <thead><tr><th>Linha</th><th>Item</th><th>Motivo</th><th>Observação</th><th>Nova Prev.</th></tr></thead>
              <tbody>${v.exemplos
                .map(
                  (x) => `<tr><td class="mono">${x.linha}</td><td>${esc(x.item)}<div class="sub-line">${esc(x.cliente)}</div></td>
                    <td>${mudou(x.antes.motivo, x.depois.motivo)}</td><td>${mudou(x.antes.obs, x.depois.obs)}</td><td class="mono">${mudou(x.antes.prev, x.depois.prev)}</td></tr>`
                )
                .join('')}</tbody></table></div>
             ${v.afetadas > v.exemplos.length ? `<div class="sub-line">Mostrando as ${v.exemplos.length} primeiras.</div>` : ''}`
          : ''
      }`;
  }

  /** Lista de regras com o rascunho no lugar (nova: no fim). */
  _comRascunho() {
    const regras = this.getConfig().regras || [];
    return regras.some((r) => r.id === this.rascunho.id)
      ? regras.map((r) => (r.id === this.rascunho.id ? this.rascunho : r))
      : [...regras, this.rascunho];
  }

  // ---------- Eventos ----------

  async _onClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    const regras = this.getConfig().regras || [];
    const r = this.rascunho;
    if ('nova' in d) {
      this.rascunho = novaRegra();
      this._desenhar();
      this.root.querySelector('[data-nome]').focus();
    } else if (d.editar) {
      this.rascunho = structuredClone(regras[Number(d.editar)]);
      this._desenhar();
    } else if (d.mover) {
      const [i, passo] = d.mover.split(':').map(Number);
      const nova = [...regras];
      nova.splice(i + passo, 0, ...nova.splice(i, 1));
      await this._salvarLista(nova, 'Ordem das regras atualizada.');
    } else if (d.excluir) {
      const alvo = regras[Number(d.excluir)];
      if (!window.confirm(`Excluir a regra "${alvo.nome}"?`)) return;
      await this._salvarLista(regras.filter((x) => x.id !== alvo.id), 'Regra excluída.');
    } else if ('cancelar' in d) {
      this.rascunho = null;
      this._desenhar();
    } else if ('salvar' in d) {
      const erro = validarRegra(r);
      if (erro) {
        this.showToast(erro, 'error');
        return;
      }
      r.nome = r.nome.trim();
      const lista = this._comRascunho();
      this.rascunho = null;
      await this._salvarLista(lista, `Regra "${r.nome}" salva.`);
    } else if ('maisCond' in d) {
      r.condicoes.push({ campo: 'cod_cliente', op: 'igual', valor: '' });
      this._desenhar();
    } else if (d.tirarCond) {
      r.condicoes.splice(Number(d.tirarCond), 1);
      this._desenhar();
    } else if (d.var) {
      const inp = this.root.querySelector('[data-obs]');
      inp.setRangeText(`{${d.var}}`, inp.selectionStart, inp.selectionEnd, 'end');
      r.acoes.observacao = inp.value;
      inp.focus();
      this._agendarPrevia();
    }
  }

  _onInput(e) {
    const { target: t } = e;
    const r = this.rascunho;
    if (!r || t.tagName !== 'INPUT') return;
    if ('nome' in t.dataset) {
      r.nome = t.value;
      return;
    }
    if ('obs' in t.dataset) r.acoes.observacao = t.value;
    else if ('prazoDias' in t.dataset) r.acoes.prazo.dias = t.value === '' ? NaN : Number(t.value);
    else if (t.dataset.cond) r.condicoes[parseInt(t.dataset.cond, 10)].valor = t.value;
    else return;
    this._agendarPrevia();
  }

  async _onChange(e) {
    const { target: t } = e;
    if (t.dataset.ligar) {
      const regras = this.getConfig().regras.map((x, i) => (i === Number(t.dataset.ligar) ? { ...x, ativa: t.checked } : x));
      await this._salvarLista(regras, t.checked ? 'Regra ligada.' : 'Regra desligada.');
      return;
    }
    const r = this.rascunho;
    if (!r) return;
    if (t.tagName === 'INPUT') {
      // Trocar o cliente muda a lista de motivos dele (sem redesenhar a tela, para não perder o foco)
      const c = t.dataset.cond && r.condicoes[parseInt(t.dataset.cond, 10)];
      if (c?.campo === 'cod_cliente' && r.acoes.motivo?.tipo === 'codigo') this._atualizarMotivo();
      return;
    }
    if ('combinar' in t.dataset) r.combinar = t.value;
    else if (t.dataset.cond) {
      const [i, prop] = t.dataset.cond.split(':');
      const c = r.condicoes[Number(i)];
      const tipoAntes = tipoDe(c.campo);
      c[prop] = t.value;
      if (prop === 'campo') {
        if (tipoDe(c.campo) !== tipoAntes) c.valor = '';
        const ops = operadoresDoCampo(c.campo);
        if (!ops.some((o) => o.id === c.op)) c.op = ops[0].id;
      }
      if (prop !== 'valor') this._desenhar();
    } else if ('motivoTipo' in t.dataset) {
      r.acoes.motivo = t.value ? { tipo: t.value, valor: '' } : null;
      this._desenhar();
    } else if ('motivoValor' in t.dataset) {
      r.acoes.motivo.valor = t.value;
      r.acoes.motivo.desc = t.selectedOptions[0].text; // só para mostrar na lista
    }
    else if ('prazoTipo' in t.dataset) {
      r.acoes.prazo = t.value ? { tipo: t.value, dias: r.acoes.prazo?.dias ?? NaN } : null;
      this._desenhar();
    }
    this._agendarPrevia();
  }

  _atualizarMotivo() {
    const sel = this.root.querySelector('[data-motivo-tipo]');
    while (sel.nextSibling) sel.nextSibling.remove();
    sel.insertAdjacentHTML('afterend', this._motivoHtml(this.rascunho.acoes.motivo));
  }
}
