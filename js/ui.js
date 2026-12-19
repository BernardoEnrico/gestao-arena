// Componentes de interface reutilizáveis. Todas as funções que devolvem HTML já escapam os valores.
import { esc, money, num, onlyDigits, waLink } from './util.js';

// ---------------- ícones (traço 24x24) ----------------
const P = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 010 6.8"/><path d="M18 14.3c2.1.7 3.5 2.6 3.5 5.7"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.8"/><path d="M6 9.5v.01M18 14.5v.01"/>',
  shirt: '<path d="M8 3l-5 3 2 4 3-1v12h8V9l3 1 2-4-5-3a4 4 0 01-8 0z"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9.5h18M8 3v3M16 3v3"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  checkSquare: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M8 12.5l3 3 5-6"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 01-10 0z"/><path d="M7 6H4v2a3 3 0 003 3M17 6h3v2a3 3 0 01-3 3"/><path d="M12 14v4M8 21h8M9 18h6"/>',
  chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
  whats: '<path d="M4 20l1.3-4.2A8 8 0 118 18.8z"/><path d="M9 9c0 3 3 6 6 6l1.2-1.4-2-1-1 .6c-.9-.4-1.7-1.2-2.100-2.100l.6-1-1-2z"/>',
  alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.500M12 17.200v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  rain: '<path d="M7 15a4.500 4.500 0 01.5-9 6 6 0 0111.500 1.500A3.500 3.500 0 0118 15z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>',
  box: '<path d="M3.500 7.500L12 3l8.500 4.500v9L12 21l-8.500-4.500z"/><path d="M3.500 7.500L12 12l8.500-4.500M12 12v9"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 8.500V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7.500a2 2 0 002 2h2.500"/>',
  chevL: '<path d="M14.500 5l-7 7 7 7"/>',
  chevR: '<path d="M9.500 5l7 7-7 7"/>',
  chevD: '<path d="M5 9.500l7 7 7-7"/>',
  menu: '<path d="M4 6.500h16M4 12h16M4 17.500h16"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  star: '<path d="M12 3.500l2.700 5.500 6 .9-4.400 4.200 1 6-5.300-2.800-5.300 2.800 1-6L3.300 9.900l6-.9z"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="M12 3c3 3 3 15 0 18M3 12h18M5.500 6c4 2 9 2 13 0M5.500 18c4-2 9-2 13 0"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  refresh: '<path d="M20 11a8 8 0 00-14.500-3.500L4 9M4 4v5h5M4 13a8 8 0 0014.500 3.500L20 15M20 20v-5h-5"/>',
  pin: '<path d="M12 21s7-6.200 7-11.500A7 7 0 005 9.500C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.500" cy="8.500" r="1.200"/>',
  file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  swap: '<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  heart: '<path d="M12 20s-8-5-8-11a4.500 4.500 0 018-2.500A4.500 4.500 0 0120 9c0 6-8 11-8 11z"/>',
};
export const icon = (n, size = 18, cls = '') =>
  `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || P.info}</svg>`;

// ---------------- pequenos blocos ----------------
export const pill = (text, kind = 'muted') => `<span class="pill pill-${kind}">${esc(text)}</span>`;
export const avatar = (nome, size = 36) => {
  const ini = String(nome || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('');
  let h = 0; for (const c of String(nome)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="avatar" style="--sz:${size}px;--h:${h}">${esc(ini)}</span>`;
};
export const empty = (title, text = '', actionHtml = '') =>
  `<div class="empty"><div class="empty-ic">${icon('ball', 28)}</div><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${actionHtml}</div>`;
export const kpi = ({ label, value, sub = '', kind = '', icon: ic = '' }) =>
  `<div class="kpi ${kind ? 'kpi-' + kind : ''}"><div class="kpi-top"><span>${esc(label)}</span>${ic ? icon(ic, 16) : ''}</div><div class="kpi-val">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
export const section = (title, bodyHtml, actionsHtml = '', cls = '') =>
  `<section class="card ${cls}"><header class="card-h"><h2>${esc(title)}</h2><div class="card-a">${actionsHtml}</div></header><div class="card-b">${bodyHtml}</div></section>`;
export const pageHead = (title, subtitle = '', actionsHtml = '') =>
  `<div class="page-h"><div><h1>${esc(title)}</h1>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div><div class="page-a">${actionsHtml}</div></div>`;
export const btn = (label, { act = '', kind = 'ghost', ic = '', data = {}, title = '', small = false, type = 'button' } = {}) => {
  const d = Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
  return `<button type="${type}" class="btn btn-${kind}${small ? ' btn-sm' : ''}"${act ? ` data-act="${esc(act)}"` : ''}${d}${title ? ` title="${esc(title)}"` : ''}>${ic ? icon(ic, small ? 14 : 16) : ''}${label ? `<span>${esc(label)}</span>` : ''}</button>`;
};
// link para WhatsApp: abre fora da página (window.open não funciona no frame)
export const waButton = (tel, msg, label = 'WhatsApp', { small = true, kind = 'ghost' } = {}) => {
  const href = waLink(tel, msg);
  if (!href) return `<span class="muted small">sem telefone</span>`;
  return `<a class="btn btn-${kind}${small ? ' btn-sm' : ''}" href="${esc(href)}" target="_blank" rel="noopener">${icon('whats', small ? 14 : 16)}<span>${esc(label)}</span></a>`;
};
export const tabsHTML = (tabs, active) =>
  `<div class="tabs" role="tablist">${tabs.map((t) => `<button type="button" role="tab" class="tab${t.id === active ? ' on' : ''}" data-tab="${esc(t.id)}" aria-selected="${t.id === active}">${esc(t.label)}${t.badge ? `<span class="tab-b">${esc(t.badge)}</span>` : ''}</button>`).join('')}</div>`;
export const segmented = (opts, active, attr = 'seg') =>
  `<div class="seg">${opts.map((o) => `<button type="button" class="seg-b${o.id === active ? ' on' : ''}" data-${attr}="${esc(o.id)}">${esc(o.label)}</button>`).join('')}</div>`;
export const bar = (value, max, kind = 'brand') =>
  `<div class="bar"><i class="bar-${kind}" style="width:${max ? Math.min(100, Math.round((value / max) * 100)) : 0}%"></i></div>`;

// delegação de eventos: on(root, 'click', '[data-act="x"]', (ev, el) => {})
export function on(root, type, selector, handler) {
  const fn = (ev) => {
    const el = ev.target.closest(selector);
    if (el && root.contains(el)) handler(ev, el);
  };
  root.addEventListener(type, fn);
  return () => root.removeEventListener(type, fn);
}

// ---------------- toast ----------------
export function toast(msg, kind = 'ok', ms = 3200) {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, ms);
}

// ---------------- modal ----------------
let openModals = 0;
export const hasOpenModal = () => openModals > 0;
/**
 * modal({ title, body: html|Element, actions:[{label, kind, onClick(close, el) }], size:'sm'|'md'|'lg'|'xl', onOpen(el, close), onClose() })
 * onClick pode devolver false para manter o modal aberto. Retorna { close, el }.
 */
export function modal({ title = '', body = '', actions = [], size = 'md', onOpen, onClose, subtitle = '' } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal modal-${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="modal-h"><div><h2>${esc(title)}</h2>${subtitle ? `<p class="muted small">${esc(subtitle)}</p>` : ''}</div><button type="button" class="btn btn-ghost btn-icon" data-close aria-label="Fechar">${icon('x', 18)}</button></header>
    <div class="modal-b"></div>
    ${actions.length ? `<footer class="modal-f">${actions.map((a, i) => `<button type="button" class="btn btn-${a.kind || 'ghost'}" data-i="${i}">${esc(a.label)}</button>`).join('')}</footer>` : ''}
  </div>`;
  const bodyEl = back.querySelector('.modal-b');
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
  document.body.appendChild(back);
  openModals++;
  document.body.classList.add('no-scroll');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openModals = Math.max(0, openModals - 1);
    back.remove();
    if (!openModals) document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && back === Array.from(document.querySelectorAll('.modal-back')).pop()) close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back) back._down = true; });
  back.addEventListener('click', async (e) => {
    if (e.target === back && back._down) { back._down = false; return close(); }
    if (e.target.closest('[data-close]')) return close();
    const b = e.target.closest('footer [data-i]');
    if (b) {
      const a = actions[Number(b.dataset.i)];
      b.disabled = true;
      try { const r = await a.onClick?.(close, back); if (r !== false) close(); }
      catch (err) { console.error(err); toast(err?.message || 'Algo deu errado', 'danger'); }
      finally { b.disabled = false; }
    }
  });
  onOpen?.(back, close);
  setTimeout(() => { const f = back.querySelector('input:not([type=hidden]),select,textarea'); f?.focus(); }, 30);
  return { close, el: back };
}

export function confirmBox({ title = 'Confirmar', message = '', confirmLabel = 'Confirmar', danger = false } = {}) {
  return new Promise((resolve) => {
    let decided = false;
    modal({
      title, size: 'sm', body: `<p>${esc(message)}</p>`,
      actions: [
        { label: 'Cancelar', kind: 'ghost', onClick: () => { decided = true; resolve(false); } },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => { decided = true; resolve(true); } },
      ],
      onClose: () => { if (!decided) resolve(false); },
    });
  });
}

// ---------------- formulários ----------------
/**
 * Campo: { name, label, type, options:[{v,l}], required, placeholder, hint, span:1|2|3, min, max, step, rows, readonly, value }
 * types: text number money date time tel email select textarea checkbox month password(não usar) 
 */
export function fieldHTML(f, values = {}) {
  const v = f.value !== undefined && values[f.name] === undefined ? f.value : values[f.name];
  const id = `f_${f.name}`;
  const req = f.required ? ' required' : '';
  const ro = f.readonly ? ' readonly' : '';
  const span = f.span ? ` span-${f.span}` : '';
  const hint = f.hint ? `<small class="hint">${esc(f.hint)}</small>` : '';
  let input = '';
  switch (f.type) {
    case 'select':
      input = `<select id="${id}" name="${esc(f.name)}"${req}${f.readonly ? ' disabled' : ''}>${f.placeholder !== undefined ? `<option value="">${esc(f.placeholder)}</option>` : ''}${(f.options || []).map((o) => `<option value="${esc(o.v)}"${String(o.v) === String(v ?? '') ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
      break;
    case 'textarea':
      input = `<textarea id="${id}" name="${esc(f.name)}" rows="${f.rows || 3}"${req}${ro} placeholder="${esc(f.placeholder || '')}">${esc(v ?? '')}</textarea>`;
      break;
    case 'checkbox':
      return `<div class="field field-check${span}"><label class="check"><input type="checkbox" id="${id}" name="${esc(f.name)}"${v ? ' checked' : ''}${f.readonly ? ' disabled' : ''}><span>${esc(f.label)}</span></label>${hint}</div>`;
    case 'money':
      input = `<div class="money"><span>R$</span><input id="${id}" name="${esc(f.name)}" type="text" inputmode="decimal" data-money value="${v === undefined || v === null || v === '' ? '' : esc(String(v).replace('.', ','))}"${req}${ro} placeholder="${esc(f.placeholder || '0,00')}"></div>`;
      break;
    case 'number':
      input = `<input id="${id}" name="${esc(f.name)}" type="number" inputmode="decimal" value="${esc(v ?? '')}"${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''}${f.step ? ` step="${f.step}"` : ''}${req}${ro} placeholder="${esc(f.placeholder || '')}">`;
      break;
    default: {
      const t = ['text', 'date', 'time', 'tel', 'email', 'month'].includes(f.type) ? f.type : 'text';
      input = `<input id="${id}" name="${esc(f.name)}" type="${t}" value="${esc(v ?? '')}"${req}${ro}${f.min ? ` min="${esc(f.min)}"` : ''}${f.max ? ` max="${esc(f.max)}"` : ''} placeholder="${esc(f.placeholder || '')}"${t === 'tel' ? ' inputmode="tel" autocomplete="off"' : ''}>`;
    }
  }
  return `<div class="field${span}"><label for="${id}">${esc(f.label)}${f.required ? ' <i class="req">*</i>' : ''}</label>${input}${hint}</div>`;
}
export const formHTML = (fields, values = {}, cols = 2) =>
  `<form class="form form-${cols}" novalidate>${fields.map((f) => (f.type === 'heading' ? `<h3 class="form-sec">${esc(f.label)}</h3>` : fieldHTML(f, values))).join('')}</form>`;

// lê valores do <form> conforme os campos. money/number viram Number; checkbox vira boolean; vazio vira ''.
export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'heading') continue;
    const el = form.elements[f.name];
    if (!el) continue;
    if (f.type === 'checkbox') out[f.name] = !!el.checked;
    else if (f.type === 'money') out[f.name] = el.value.trim() === '' ? '' : num(el.value);
    else if (f.type === 'number') out[f.name] = el.value === '' ? '' : Number(el.value);
    else out[f.name] = (el.value ?? '').trim();
  }
  return out;
}
// valida campos required; devolve lista de mensagens
export function validate(values, fields) {
  const errs = [];
  for (const f of fields) {
    if (f.required && (values[f.name] === '' || values[f.name] === undefined || values[f.name] === null)) errs.push(`Preencha: ${f.label}`);
  }
  return errs;
}
// máscara simples de dinheiro (vírgula decimal)
export function bindMoneyInputs(root) {
  root.addEventListener('blur', (e) => {
    const el = e.target;
    if (el?.matches?.('[data-money]') && el.value.trim() !== '') el.value = num(el.value).toFixed(2).replace('.', ',');
  }, true);
}
/**
 * Abre modal com formulário. onSave(values, close) pode lançar erro (mostrado em toast) ou devolver false para manter aberto.
 */
export function formModal({ title, subtitle, fields, values = {}, cols = 2, size = 'md', submitLabel = 'Salvar', onSave, extraActions = [], bodyBefore = '', bodyAfter = '', onOpen }) {
  const m = modal({
    title, subtitle, size,
    body: bodyBefore + formHTML(fields, values, cols) + bodyAfter,
    actions: [
      { label: 'Cancelar', kind: 'ghost' },
      ...extraActions,
      {
        label: submitLabel, kind: 'primary',
        onClick: async (close, el) => {
          const form = el.querySelector('form');
          const vals = readForm(form, fields);
          const errs = validate(vals, fields);
          if (errs.length) { toast(errs[0], 'warn'); return false; }
          return onSave(vals, close, el);
        },
      },
    ],
    onOpen: (el, close) => {
      bindMoneyInputs(el);
      el.querySelector('form')?.addEventListener('submit', (e) => e.preventDefault());
      onOpen?.(el, close);
    },
  });
  return m;
}

// ---------------- copiar / exportar ----------------
export async function copyText(text, okMsg = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return true; }
  catch {
    modal({ title: 'Copiar texto', size: 'md', body: `<p class="muted small">Selecione e copie o texto abaixo.</p><textarea class="copybox" rows="8" readonly>${esc(text)}</textarea>`, actions: [{ label: 'Fechar', kind: 'primary' }], onOpen: (el) => el.querySelector('textarea')?.select() });
    return false;
  }
}
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita injeção de fórmula em planilhas
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCSV = (rows) => '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
// salva arquivo usando a capability downloads; se indisponível, mostra o texto para copiar
export async function saveFile(filename, text, mime = 'text/csv') {
  try {
    const dl = await self.claude?.use?.('downloads');
    if (dl) { await dl.save({ filename, data: new Blob([text], { type: mime + ';charset=utf-8' }) }); toast('Arquivo pronto'); return true; }
  } catch (e) { if (e?.code !== 'cancelled') console.warn(e); }
  copyText(text, 'Conteúdo copiado');
  return false;
}
export const exportCSV = (filename, rows) => saveFile(filename, toCSV(rows), 'text/csv');

// ---------------- helpers de tabela ----------------
export const th = (label, cls = '') => `<th class="${cls}">${esc(label)}</th>`;
export const moneyCell = (v, cls = '') => `<td class="num ${cls}">${money(v)}</td>`;
export { esc, money };
