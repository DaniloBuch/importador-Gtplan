/**
 * basesEditor.js — consulta e edição de motivos, hospitais, mapa de motivos e frases (aba "Consultar bases").
 * Fornece as linhas e colunas para a tabela do adminModal e trata os botões de edição.
 */
import { INTENT_SLUGS, normalizeText } from '../core/motiveResolver.js';
import { CHAVE_BASE, excluirDaBase, listarBase, restaurarNaBase, salvarNaBase } from '../core/baseEdits.js';
import { newId } from '../storage/repository.js';

const esc = (v) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const situacao = (slug) => INTENT_SLUGS.find((s) => s.slug === slug)?.label || slug || '—';

export const BASES_EDITAVEIS = {
  motivos: {
    titulo: 'Motivos por cliente',
    um: 'motivo',
    colunas: [
      { k: 'codCliente', label: 'Cód. Cliente', mono: true, req: true },
      { k: 'cliente', label: 'Cliente' },
      { k: 'codigo', label: 'Código GTplan', mono: true, req: true },
      { k: 'desc', label: 'Descrição do motivo no portal', req: true }
    ]
  },
  hospitais: {
    titulo: 'Hospitais / lojas',
    um: 'hospital',
    dica: 'Quem não está nesta lista usa o prazo do estado, em <strong>Prazos e feriados</strong>.',
    colunas: [
      { k: 'estab', label: 'Estabelecimento (Estab.)', req: true },
      { k: 'nome', label: 'Nome / razão' },
      { k: 'codCliente', label: 'Cliente TOTVS', mono: true },
      { k: 'loja', label: 'Loja TOTVS', mono: true },
      { k: 'uf', label: 'UF', mono: true },
      { k: 'sla', label: 'Prazo (dias úteis)', mono: true, req: true, tipo: 'dias' }
    ]
  },
  motiveSlugMap: {
    titulo: 'Mapa de motivos',
    um: 'item do mapa',
    dica: 'Quando o cliente tem um motivo com exatamente esta descrição, ele é usado para a situação ao lado.',
    colunas: [
      { k: 'desc', label: 'Descrição do motivo', req: true },
      { k: 'slug', label: 'Situação', req: true, tipo: 'situacao' }
    ]
  },
  frases: {
    titulo: 'Frases padrão',
    um: 'frase',
    colunas: [
      { k: 'frase', label: 'Frase', req: true },
      { k: 'slug', label: 'Situação', tipo: 'situacao' }
    ]
  }
};

const ORIGEM = { novo: ['chip-info', 'Novo'], editado: ['chip-info', 'Editado'], excluido: ['chip-neutral', 'Excluído'] };

export class BasesEditor {
  /** @param {{getConfig, getBaseOriginal:(nome)=>Array, onConfigChanged, showToast, redesenhar}} deps */
  constructor(deps) {
    Object.assign(this, deps);
    this.fechar();
    this.verExcluidos = false;
  }

  fechar() {
    this.editando = null; // chave da linha em edição, ou '+' para uma nova
  }

  linhas(nome, { comExcluidos = false } = {}) {
    const config = this.getConfig();
    if (nome === 'frases') return (config.frases || []).map((f, i) => ({ ...f, _key: String(i), _origem: 'original' }));
    return listarBase(nome, this.getBaseOriginal(nome), config.baseEdits, { comExcluidos });
  }

  /** Dados para a tabela: linhas filtradas, cabeçalho e desenho de cada linha. */
  tabela(nome, { busca = '', cliente = '' } = {}) {
    const def = BASES_EDITAVEIS[nome];
    const todas = this.linhas(nome, { comExcluidos: true });
    const excluidas = todas.filter((r) => r._origem === 'excluido').length;
    if (!excluidas) this.verExcluidos = false;
    const q = normalizeText(busca);
    const rows = todas.filter((r) => {
      if ((r._origem === 'excluido') !== this.verExcluidos) return false;
      if (cliente && r.codCliente !== cliente) return false;
      return !q || normalizeText(def.colunas.map((c) => (c.tipo === 'situacao' ? situacao(r[c.k]) : r[c.k])).join(' ')).includes(q);
    });
    return {
      rows,
      columnsHtml: `${def.colunas.map((c) => `<th>${c.label}</th>`).join('')}<th></th>`,
      renderRowHtml: (r) => this._linhaHtml(def, r),
      novaLinhaHtml: this.editando === '+' ? this._edicaoHtml(def, { _key: '+', codCliente: cliente }) : '',
      barraHtml: `
        <div class="bases-barra">
          ${def.dica ? `<span class="sub-line">${def.dica}</span>` : ''}
          <span class="bases-barra-acoes">
            ${excluidas ? `<button type="button" class="btn btn-xs ${this.verExcluidos ? 'btn-primary' : ''}" data-be-excluidos>${this.verExcluidos ? 'Voltar à lista' : `Ver excluídos (${excluidas})`}</button>` : ''}
            <button type="button" class="btn btn-xs btn-primary" data-be-novo>+ Adicionar ${def.um}</button>
          </span>
        </div>`
    };
  }

  _linhaHtml(def, r) {
    if (this.editando === r._key) return this._edicaoHtml(def, r);
    const [cls, rotulo] = ORIGEM[r._origem] || [];
    const chip = rotulo ? ` <span class="chip ${cls}">${rotulo}</span>` : '';
    const k = esc(r._key);
    const acoes =
      r._origem === 'excluido'
        ? `<button type="button" class="btn btn-xs" data-be-restaurar="${k}">Restaurar</button>`
        : `<button type="button" class="btn btn-xs" data-be-editar="${k}">Editar</button>
           ${r._origem === 'editado' ? `<button type="button" class="btn btn-xs" data-be-restaurar="${k}" title="Desfazer a edição">Original</button>` : ''}
           <button type="button" class="btn btn-xs btn-danger-ghost" data-be-excluir="${k}">Excluir</button>`;
    return `<tr class="${r._origem === 'excluido' ? 'row-hidden' : ''}">${def.colunas
      .map((c, i) => `<td class="${c.mono ? 'mono' : ''}">${esc(c.tipo === 'situacao' ? situacao(r[c.k]) : r[c.k])}${i === 0 ? chip : ''}</td>`)
      .join('')}<td class="row-actions">${acoes}</td></tr>`;
  }

  _edicaoHtml(def, r) {
    const ctl = (c) => {
      if (c.tipo === 'situacao') {
        return `<select class="cell-input" data-be="${c.k}" aria-label="${c.label}"><option value="">${c.req ? 'Escolha…' : 'Nenhuma em especial'}</option>${INTENT_SLUGS.map(
          (s) => `<option value="${s.slug}" ${s.slug === r[c.k] ? 'selected' : ''}>${esc(s.label)}</option>`
        ).join('')}</select>`;
      }
      return `<input class="cell-input ${c.mono ? 'mono' : ''}" ${c.tipo === 'dias' ? 'type="number" min="1" max="90"' : ''} data-be="${c.k}" value="${esc(r[c.k])}" aria-label="${c.label}" />`;
    };
    return `<tr class="row-editing">${def.colunas.map((c) => `<td>${ctl(c)}</td>`).join('')}
      <td class="row-actions"><button type="button" class="btn btn-xs btn-primary" data-be-salvar="${esc(r._key)}">Salvar</button>
      <button type="button" class="btn btn-xs btn-ghost" data-be-cancelar>Cancelar</button></td></tr>`;
  }

  /** Lê e confere a linha em edição. @returns {{rec?:object, erro?:string}} */
  _ler(nome, tr, key) {
    const def = BASES_EDITAVEIS[nome];
    const rec = {};
    for (const c of def.colunas) {
      const v = tr.querySelector(`[data-be="${c.k}"]`).value.trim();
      if (c.req && !v) return { erro: `Preencha "${c.label}".` };
      if (c.tipo === 'dias') {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 90) return { erro: 'Prazo: use de 1 a 90 dias úteis.' };
        rec[c.k] = n;
      } else rec[c.k] = c.k === 'uf' ? v.toUpperCase() : v;
    }
    if (nome === 'hospitais') {
      if (rec.uf && !/^[A-Z]{2}$/.test(rec.uf)) return { erro: 'UF: use a sigla com 2 letras.' };
      rec.concat2 = ''; // código antigo cliente+loja da planilha: refeito a partir dos campos acima
    }
    const chave = nome === 'frases' ? (f) => normalizeText(f.frase) : CHAVE_BASE[nome];
    if (this.linhas(nome).some((r) => r._key !== key && chave(r) === chave(rec))) return { erro: `Já existe ${def.um} com esses dados.` };
    return { rec };
  }

  ligar(root, nome) {
    const config = this.getConfig();
    const def = BASES_EDITAVEIS[nome];
    const gravar = async (msg) => {
      this.fechar();
      await this.onConfigChanged(config, true);
      this.showToast(msg, 'success');
      this.redesenhar();
    };
    const on = (sel, fn) => root.querySelectorAll(sel).forEach((b) => b.addEventListener('click', () => fn(b)));
    const editar = (k) => {
      this.editando = k;
      this.redesenhar();
      root.querySelector('.row-editing [data-be]')?.focus();
    };
    on('[data-be-novo]', () => {
      this.verExcluidos = false;
      editar('+');
    });
    on('[data-be-editar]', (b) => editar(b.dataset.beEditar));
    on('[data-be-cancelar]', () => {
      this.fechar();
      this.redesenhar();
    });
    on('[data-be-excluidos]', () => {
      this.verExcluidos = !this.verExcluidos;
      this.fechar();
      this.redesenhar();
    });
    on('[data-be-salvar]', async (b) => {
      const key = b.dataset.beSalvar;
      const { rec, erro } = this._ler(nome, b.closest('tr'), key);
      if (erro) {
        this.showToast(erro, 'error');
        return;
      }
      if (nome === 'frases') {
        const f = { ...rec, descSimples: rec.frase };
        if (key === '+') config.frases.push(f);
        else config.frases[Number(key)] = f;
      } else config.baseEdits = salvarNaBase(config.baseEdits, nome, key === '+' ? '' : key, rec, newId());
      await gravar(key === '+' ? 'Adicionado e lote recalculado.' : 'Alteração salva e lote recalculado.');
    });
    on('[data-be-excluir]', async (b) => {
      const key = b.dataset.beExcluir;
      const r = this.linhas(nome).find((x) => x._key === key);
      if (!r) return;
      const some = nome === 'frases' || r._origem === 'novo';
      const texto = r.desc || r.frase || r.estab;
      if (!window.confirm(`Excluir ${def.um} "${texto}"?${some ? '' : '\n\nDá para restaurar depois em "Ver excluídos".'}`)) return;
      if (nome === 'frases') config.frases.splice(Number(key), 1);
      else config.baseEdits = excluirDaBase(config.baseEdits, nome, key);
      await gravar('Excluído e lote recalculado.');
    });
    on('[data-be-restaurar]', async (b) => {
      config.baseEdits = restaurarNaBase(config.baseEdits, nome, b.dataset.beRestaurar);
      await gravar('Voltou ao original.');
    });
  }
}
