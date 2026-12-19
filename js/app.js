// Inicialização, menu, roteamento e re-render automático quando os dados mudam.
import * as S from './store.js';
import * as nav from './nav.js';
import { icon, esc, hasOpenModal, toast } from './ui.js';

// Cada módulo exporta `view = { id, label, icon, group, badge?(), render(root) }`
const MODULES = [
  ['dashboard', 'Painel'], ['alunos', 'Alunos'], ['experimentais', 'Experimentais'], ['mensalidades', 'Mensalidades'], ['cobranca', 'Cobrança'],
  ['turmas', 'Turmas'], ['presenca', 'Presença'], ['uniformes', 'Uniformes'], ['quadras', 'Quadras'], ['torneios', 'Torneios'],
  ['financeiro', 'Financeiro'], ['relatorios', 'Relatórios'], ['config', 'Configurações'],
];
const views = [];
let current = null;
let dirty = false;
const $ = (s) => document.querySelector(s);

async function loadViews() {
  await Promise.all(MODULES.map(async ([file, label], i) => {
    try {
      const mod = await import(`./views/${file}.js`);
      views[i] = mod.view;
      if (mod.css) { const st = document.createElement('style'); st.dataset.view = file; st.textContent = mod.css; document.head.appendChild(st); }
    } catch (e) {
      console.error('Falha ao carregar', file, e);
      views[i] = { id: file, label, icon: 'alert', group: 'Erro', render: (root) => { root.innerHTML = `<div class="card"><div class="card-b"><h3>Não foi possível abrir ${esc(label)}</h3><p class="muted small">${esc(e?.message || e)}</p></div></div>`; } };
    }
  }));
}

const GROUP_ORDER = ['Visão geral', 'Alunos', 'Dinheiro', 'Aulas', 'Loja', 'Quadras e eventos', 'Sistema', 'Erro'];
function renderSide() {
  const cfg = S.config();
  const groups = {};
  views.filter(Boolean).forEach((v) => (groups[v.group] ||= []).push(v));
  const order = GROUP_ORDER.filter((g) => groups[g]);
  $('#side').innerHTML = `
    <div class="brand"><div class="brand-mark">${icon('ball', 22)}</div><div><b>${esc(cfg.arena || 'Arena')}</b><span>Gestão da arena</span></div></div>
    ${order.map((g) => `<div class="nav-group">${esc(g)}</div>${groups[g].map((v) => {
      let b = '';
      try { const n = v.badge?.(); if (n) b = `<span class="nav-badge">${esc(n)}</span>`; } catch { /* ignora */ }
      return `<button type="button" class="nav-a${current?.id === v.id ? ' on' : ''}" data-go="${esc(v.id)}">${icon(v.icon, 18)}<span>${esc(v.label)}</span>${b}</button>`;
    }).join('')}`).join('')}
    <div style="flex:1"></div>
    <div class="small muted" style="padding:8px 10px">${S.state.mode === 'local' ? 'Dados salvos só neste navegador' : 'Dados salvos na nuvem'}</div>`;
}

function route() {
  const id = (location.hash || '#dashboard').slice(1).split('-')[0] || 'dashboard';
  const v = views.find((x) => x?.id === id) || views[0];
  const changed = current !== v;
  current = v;
  if (changed) window.scrollTo(0, 0);
  document.body.classList.remove('menu-open');
  $('#topTitle').textContent = v.label;
  render(true);
}

function render(force = false) {
  if (!current || !S.state.ready) return;
  const main = $('#main');
  const a = document.activeElement;
  if (!force && (hasOpenModal() || (a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))) { dirty = true; return; }
  dirty = false;
  const tema = S.config().tema;
  if (tema) document.documentElement.dataset.theme = tema; else delete document.documentElement.dataset.theme;
  const top = window.scrollY;
  try { current.render(main); }
  catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card"><div class="card-b stack-sm"><h3>Algo deu errado nesta tela</h3><p class="muted small">${esc(e?.message || e)}</p><div><button type="button" class="btn btn-primary" id="retry">Tentar de novo</button></div></div></div>`;
    $('#retry')?.addEventListener('click', () => render(true));
  }
  renderSide();
  renderBanner();
  if (!force) window.scrollTo(0, top);
}

function renderBanner() {
  const b = $('#banner');
  if (S.state.mode === 'local') b.innerHTML = `<div class="banner">${icon('alert', 18)}<span>Modo local: os dados ficam apenas neste navegador e não são compartilhados com outras pessoas. Abra o link publicado e entre na sua conta para salvar na nuvem.</span></div>`;
  else if (S.state.error) b.innerHTML = `<div class="banner">${icon('alert', 18)}<span>Parte dos dados não carregou. Você pode estar sem acesso de edição ou sem conexão.</span></div>`;
  else if (S.state.slow && !S.state.ready) b.innerHTML = `<div class="banner">${icon('clock', 18)}<span>Os dados estão demorando para carregar. Verifique a conexão.</span></div>`;
  else b.innerHTML = '';
}

function bind() {
  $('#menuBtn').innerHTML = icon('menu', 20);
  $('#menuBtn').addEventListener('click', () => document.body.classList.toggle('menu-open'));
  $('#scrim').addEventListener('click', () => document.body.classList.remove('menu-open'));
  $('#side').addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) nav.go(b.dataset.go);
  });
  window.addEventListener('hashchange', route);
  S.subscribe(() => { dirty = true; });
  setInterval(() => { if (dirty && !hasOpenModal()) render(false); }, 300);
}

async function boot() {
  window.__arena = { S, nav, demo: () => import('./demo.js') };
  bind();
  await loadViews();
  await S.init();
  nav.register('toast', toast);
  // páginas pedem o primeiro uso (assistente) pelo módulo de configurações
  route();
  if (!S.config().onboarded) setTimeout(() => nav.open('onboarding'), 150);
}
boot().catch((e) => {
  console.error(e);
  $('#main').innerHTML = `<div class="card"><div class="card-b"><h3>Não foi possível iniciar</h3><p class="muted small">${esc(e?.message || e)}</p></div></div>`;
});
