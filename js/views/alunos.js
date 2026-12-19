// Módulo ALUNOS: lista, formulário de matrícula/edição, ficha completa e ações (trancar, reativar, cancelar, converter, excluir).
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, num, fmtDate, fmtDM, fmtMonth, norm, debounce, today, addDays, monthKey, diffDays, parseISO, byName,
  onlyDigits, fmtPhone, DIAS_CURTO, age as ageOf, sum, round2,
} from '../util.js';
import {
  icon, pageHead, kpi, pill, avatar, empty, btn, on, modal, formModal, confirmBox, toast, tabsHTML, fieldHTML, readForm,
  bindMoneyInputs, exportCSV, waButton, bar,
} from '../ui.js';
import * as R from '../rules.js';

/* ======================================================================
   Pequenos utilitários
   ====================================================================== */
const STATUS_KIND = { ativo: 'ok', experimental: 'info', trancado: 'warn', cancelado: 'muted' };
const FIN_SHORT = { 'em-dia': 'Em dia', tolerancia: 'Tolerância', atraso: 'Em atraso', bloqueio: 'Suspenso' };
const UNI_SHORT = { com: 'Com uniforme', sem: 'Sem uniforme', 'pendente-entrega': 'Entrega pendente', 'pendente-pagamento': 'Pagto. pendente' };
const pillT = (text, kind, title) => `<span class="pill pill-${kind}" title="${esc(title)}">${esc(text)}</span>`;
const AT_SHORT = { ok: 'Em dia', vencendo: 'Vencendo', vencido: 'Vencido', ausente: 'Ausente' };
const AT_KIND = { ok: 'ok', vencendo: 'warn', vencido: 'danger', ausente: 'muted' };
const TIPO_COBRANCA = { mensalidade: 'Mensalidade', matricula: 'Matrícula', uniforme: 'Uniforme', avulso: 'Avulso' };
const PEDIDO_KIND = { solicitado: 'info', encomendado: 'warn', pronto: 'brand', entregue: 'ok', cancelado: 'muted' };
const PEDIDO_LABEL = { solicitado: 'Solicitado', encomendado: 'Encomendado', pronto: 'Pronto para retirar', entregue: 'Entregue', cancelado: 'Cancelado' };
const MOTIVOS = ['Mudou de cidade', 'Falta de tempo', 'Lesão ou saúde', 'Financeiro', 'Mudou de horário', 'Não gostou das aulas', 'Outro'];
const ORIGENS = ['Indicação', 'Instagram', 'Passou na frente', 'Google', 'Wellhub', 'TotalPass', 'Evento', 'Aula experimental', 'Outro'];
const PARENTESCOS = ['Mãe', 'Pai', 'Avó', 'Avô', 'Tio(a)', 'Responsável legal', 'Outro'];

const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
const diasTxt = (t) => (t.dias || []).map((d) => DIAS_CURTO[d]).join('/');
const turmaTxt = (t) => `${diasTxt(t)} ${t.inicio || ''}${t.fim ? '–' + t.fim : ''}`.trim();
const idadeTxt = (i) => (i === null || i === undefined || i < 0 ? '—' : plural(i, 'ano', 'anos'));
const dowTxt = (d) => (d ? DIAS_CURTO[parseISO(d).getDay()] : '');
const clean = (o) => { const c = { ...o }; Object.keys(c).forEach((k) => { if (c[k] === undefined) delete c[k]; }); return c; };
const fmtCpf = (s) => { const d = onlyDigits(s); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : String(s || ''); };

function cpfValido(s) {
  const d = onlyDigits(s);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  let t = 0;
  for (let i = 0; i < 9; i++) t += Number(d[i]) * (10 - i);
  let c = ((t * 10) % 11) % 10;
  if (c !== Number(d[9])) return false;
  t = 0;
  for (let i = 0; i < 10; i++) t += Number(d[i]) * (11 - i);
  c = ((t * 10) % 11) % 10;
  return c === Number(d[10]);
}

// "2 anos e 3 meses", "5 meses", "12 dias"
function tempoCasa(desde, ate = today()) {
  if (!desde) return '—';
  const a = parseISO(desde), b = parseISO(ate);
  let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) m--;
  if (m < 0) return 'Ainda não começou';
  if (m < 1) { const d = Math.max(0, diffDays(ate, desde)); return d <= 1 ? 'Começou agora' : `${d} dias`; }
  if (m < 12) return plural(m, 'mês', 'meses');
  const y = Math.floor(m / 12), r = m % 12;
  return plural(y, 'ano', 'anos') + (r ? ` e ${plural(r, 'mês', 'meses')}` : '');
}

/* ======================================================================
   Contexto da lista (calculado uma vez por mudança nos dados)
   ====================================================================== */
let ver = 0, ctxVer = -1, ctx = null;
S.subscribe(() => { ver++; });

function buildRow(a, c) {
  const { cfg, hoje } = c;
  const ms = c.mBy.get(a.id) || [], ps = c.pBy.get(a.id) || [];
  const plano = c.planoBy.get(a.planoId) || null;
  const turmas = (a.turmaIds || []).map((id) => c.turmaBy.get(id)).filter(Boolean);
  let venc = '';
  for (const m of ms) if (m.status === 'aberta' && m.vencimento && (!venc || m.vencimento < venc)) venc = m.vencimento;
  const fin = R.situacaoFinanceira(a, ms, hoje, cfg);
  return {
    a, plano, turmas, venc, fin,
    valor: R.valorMensalAluno(a, c.planos),
    uni: R.uniformeStatus(a, ps, ms),
    at: R.atestadoStatus(a, hoje, cfg),
    idade: R.idade(a),
    menor: R.menorDeIdade(a),
    hay: norm([a.nome, a.email, a.responsavel?.nome, a.responsavel?.email].filter(Boolean).join(' ')),
    dig: onlyDigits(`${a.telefone || ''} ${a.responsavel?.telefone || ''}`),
    digs: [onlyDigits(a.telefone), onlyDigits(a.responsavel?.telefone)],
  };
}

function getCtx() {
  const hoje = today();
  if (ctx && ctxVer === ver && ctx.hoje === hoje) return ctx;
  const c = { cfg: S.config(), hoje, alunos: S.all('alunos'), planos: S.all('planos'), turmas: S.all('turmas'), mens: S.all('mensalidades'), pedidos: S.all('alunoItens') };
  c.planoBy = new Map(c.planos.map((p) => [p.id, p]));
  c.turmaBy = new Map(c.turmas.map((t) => [t.id, t]));
  c.mBy = new Map(); c.pBy = new Map();
  for (const m of c.mens) { let l = c.mBy.get(m.alunoId); if (!l) c.mBy.set(m.alunoId, (l = [])); l.push(m); }
  for (const p of c.pedidos) { let l = c.pBy.get(p.alunoId); if (!l) c.pBy.set(p.alunoId, (l = [])); l.push(p); }
  c.rows = c.alunos.map((a) => buildRow(a, c));
  c.rowBy = new Map(c.rows.map((r) => [r.a.id, r]));
  ctx = c; ctxVer = ver;
  return c;
}

/* ======================================================================
   Estado da lista
   ====================================================================== */
const F0 = { q: '', status: 'vigentes', turma: '', nivel: '', plano: '', fin: '', uni: '', at: '', ordem: 'nome' };
const F = { ...F0 };
const quick = new Set(); // semUni, atraso, atVenc, semTurma, menor
let limit = 100;
let showFilters = false;
const bound = new WeakSet();

const CHIPS = [
  { k: 'semUni', l: 'Sem uniforme', t: 'Alunos que ainda não têm uniforme' },
  { k: 'atraso', l: 'Em atraso', t: 'Alunos com alguma mensalidade vencida' },
  { k: 'atVenc', l: 'Atestado vencendo', t: 'Atestado vencendo ou já vencido' },
  { k: 'semTurma', l: 'Sem turma', t: 'Alunos que não estão em nenhuma turma' },
  { k: 'menor', l: 'Menores de idade', t: 'Alunos com menos de 18 anos' },
];

function filtrar(c) {
  const terms = norm(F.q).split(/\s+/).filter(Boolean);
  let list = c.rows.filter((r) => {
    const a = r.a;
    if (F.status === 'vigentes') { if (a.status === 'cancelado') return false; }
    else if (F.status !== 'todos' && a.status !== F.status) return false;
    if (F.turma === '__sem') { if (r.turmas.length) return false; }
    else if (F.turma && !(a.turmaIds || []).includes(F.turma)) return false;
    if (F.nivel && a.nivel !== F.nivel) return false;
    if (F.plano === '__sem') { if (a.planoId) return false; }
    else if (F.plano && a.planoId !== F.plano) return false;
    if (F.fin) {
      const n = r.fin.nivel;
      if (F.fin === 'em-dia' && n !== 'em-dia') return false;
      if (F.fin === 'tolerancia' && n !== 'tolerancia') return false;
      if (F.fin === 'atraso' && n !== 'atraso') return false;
      if (F.fin === 'bloqueio' && n !== 'bloqueio') return false;
      if (F.fin === 'qualquer' && n === 'em-dia') return false;
    }
    if (F.uni && r.uni !== F.uni) return false;
    if (F.at && r.at !== F.at) return false;
    if (quick.has('semUni') && r.uni !== 'sem') return false;
    if (quick.has('atraso') && r.fin.nivel === 'em-dia') return false;
    if (quick.has('atVenc') && !['vencendo', 'vencido'].includes(r.at)) return false;
    if (quick.has('semTurma') && r.turmas.length) return false;
    if (quick.has('menor') && !r.menor) return false;
    for (const t of terms) {
      if (/^\d{2,}$/.test(t)) { if (!r.dig.includes(t) && !r.hay.includes(t)) return false; }
      else if (!r.hay.includes(t)) return false;
    }
    return true;
  });
  const cmpNome = (x, y) => byName(x.a, y.a);
  if (F.ordem === 'nome') list.sort(cmpNome);
  else if (F.ordem === 'matricula') list.sort((x, y) => String(y.a.matriculaEm || '').localeCompare(String(x.a.matriculaEm || '')) || cmpNome(x, y));
  else if (F.ordem === 'matricula-asc') list.sort((x, y) => String(x.a.matriculaEm || '9999').localeCompare(String(y.a.matriculaEm || '9999')) || cmpNome(x, y));
  else if (F.ordem === 'vencimento') list.sort((x, y) => (x.venc || '9999').localeCompare(y.venc || '9999') || cmpNome(x, y));
  else if (F.ordem === 'atraso') list.sort((x, y) => y.fin.diasMaior - x.fin.diasMaior || cmpNome(x, y));
  return list;
}

const filtrosAtivos = () => Object.keys(F0).some((k) => k !== 'ordem' && F[k] !== F0[k]) || quick.size > 0;
const resetFiltros = () => { Object.assign(F, F0); quick.clear(); limit = 100; };

/* ======================================================================
   Lista: HTML
   ====================================================================== */
function pillsFin(r) {
  const a = r.a, n = r.fin.nivel;
  if (n === 'em-dia' && (a.status === 'cancelado' || a.status === 'experimental')) return '<span class="muted">—</span>';
  return pillT(FIN_SHORT[n], R.NIVEL_FIN_KIND[n], R.NIVEL_FIN_LABEL[n]);
}

function linhaHTML(r) {
  const a = r.a;
  const turmasNomes = r.turmas.map((t) => t.nome);
  const tHtml = turmasNomes.length
    ? `<span title="${esc(turmasNomes.join(', '))}">${esc(turmasNomes.slice(0, 2).join(', '))}${turmasNomes.length > 2 ? ` <span class="muted">+${turmasNomes.length - 2}</span>` : ''}</span>`
    : '<span class="muted">Sem turma</span>';
  const planoHtml = r.plano
    ? `<b class="al-plano">${esc(r.plano.nome)}</b><small class="muted">${money(r.valor)}${a.valorPersonalizado !== undefined && a.valorPersonalizado !== '' && a.valorPersonalizado !== null ? ' (personalizado)' : ''}${a.diaVencimento ? ` · dia ${esc(a.diaVencimento)}` : ''}</small>`
    : '<span class="muted">Sem plano</span>';
  const sub = [r.plano ? r.plano.nome : 'Sem plano', turmasNomes.length ? turmasNomes.slice(0, 2).join(', ') : 'Sem turma'].join(' · ');
  const resp = r.menor && a.responsavel?.nome ? `<small class="muted al-resp-l">Resp.: ${esc(a.responsavel.nome)}</small>` : '';
  const fone = a.telefone ? fmtPhone(a.telefone) : 'sem telefone';
  return `<tr class="clickable" data-id="${esc(a.id)}">
    <td class="al-c-nome"><div class="who">${avatar(a.nome || '?', 36)}<div class="al-who-t"><b class="al-name" title="${esc(a.nome)}">${esc(a.nome || '(sem nome)')}</b><small>${esc(fone)}${r.menor ? ' · menor de idade' : ''}</small>${resp}<small class="al-sub-m">${esc(sub)}</small></div></div></td>
    <td class="al-hide-m">${tHtml}</td>
    <td class="al-hide-m">${planoHtml}</td>
    <td>${pill(R.statusAlunoLabel(a.status), STATUS_KIND[a.status] || 'muted')}</td>
    <td>${pillsFin(r)}</td>
    <td>${a.status === 'cancelado' ? '<span class="muted">—</span>' : pillT(UNI_SHORT[r.uni], R.UNIFORME_KIND[r.uni], R.UNIFORME_LABEL[r.uni])}</td>
    <td>${a.status === 'cancelado' ? '<span class="muted">—</span>' : pillT(AT_SHORT[r.at], AT_KIND[r.at], R.ATESTADO_LABEL[r.at])}</td>
  </tr>`;
}

function resultadoHTML(c) {
  if (!c.alunos.length) {
    return empty('Nenhum aluno cadastrado ainda', 'Cadastre o primeiro aluno para começar a controlar mensalidades, turmas e uniformes.', btn('Novo aluno', { act: 'novo', kind: 'primary', ic: 'plus' }));
  }
  const list = filtrar(c);
  const head = `<div class="al-count"><span class="muted small" id="al-n">${plural(list.length, 'aluno', 'alunos')}${filtrosAtivos() ? ' com os filtros atuais' : ''}</span>${filtrosAtivos() ? btn('Limpar filtros', { act: 'limpar', kind: 'link', small: true }) : ''}</div>`;
  if (!list.length) return head + empty('Nenhum aluno encontrado', 'Tente outro nome ou telefone, ou limpe os filtros.', btn('Limpar filtros', { act: 'limpar', kind: 'ghost' }));
  const shown = list.slice(0, limit);
  return `${head}<div class="card"><div class="scroll-x"><table class="tbl al-tbl">
    <thead><tr><th>Aluno</th><th class="al-hide-m">Turmas</th><th class="al-hide-m">Plano</th><th>Status</th><th>Financeiro</th><th>Uniforme</th><th>Atestado</th></tr></thead>
    <tbody>${shown.map(linhaHTML).join('')}</tbody></table></div></div>
    ${list.length > shown.length ? `<div class="center al-more">${btn(`Mostrar mais (${list.length - shown.length} restantes)`, { act: 'mais', kind: 'ghost' })}</div>` : ''}`;
}

function kpisHTML(c) {
  const ym = monthKey(c.hoje);
  let ativos = 0, exp = 0, tranc = 0, canc = 0, semUni = 0, venc = 0, vencido = 0;
  for (const r of c.rows) {
    const a = r.a;
    if (a.status === 'ativo') { ativos++; if (r.uni === 'sem') semUni++; }
    else if (a.status === 'experimental') exp++;
    else if (a.status === 'trancado') tranc++;
    if (a.canceladoEm && monthKey(a.canceladoEm) === ym) canc++;
    if (a.status === 'ativo' || a.status === 'experimental' || a.status === 'trancado') {
      if (r.at === 'vencendo') venc++;
      if (r.at === 'vencido') vencido++;
    }
  }
  const k = (key, o) => `<button type="button" class="al-kpibtn" data-act="kpi" data-k="${key}" aria-label="Filtrar: ${esc(o.label)}">${kpi(o)}</button>`;
  return `<div class="al-kpis">
    ${k('ativo', { label: 'Alunos ativos', value: ativos, kind: 'brand', icon: 'users' })}
    ${k('experimental', { label: 'Experimentais', value: exp, kind: 'info', icon: 'star' })}
    ${k('trancado', { label: 'Trancados', value: tranc, kind: 'warn', icon: 'lock' })}
    ${k('cancelado', { label: 'Cancelados no mês', value: canc, kind: canc ? 'danger' : '', icon: 'x' })}
    ${k('semUni', { label: 'Sem uniforme', value: semUni, sub: 'entre os ativos', kind: semUni ? 'warn' : 'ok', icon: 'shirt' })}
    ${k('atestado', { label: 'Atestados a renovar', value: venc + vencido, sub: `${vencido} vencido${vencido === 1 ? '' : 's'} · ${venc} vencendo`, kind: vencido ? 'danger' : venc ? 'warn' : 'ok', icon: 'file' })}
  </div>`;
}

function selectHTML(key, label, options, value) {
  return `<label class="al-sel"><span class="small muted">${esc(label)}</span><select data-f="${key}" aria-label="${esc(label)}">${options.map((o) => `<option value="${esc(o.v)}"${String(o.v) === String(value) ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select></label>`;
}

function telaHTML(c) {
  const turmas = [...c.turmas].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  const niveis = c.cfg.niveis || [];
  const planos = [...c.planos].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  const extra = F.turma || F.nivel || F.plano || F.fin || F.uni || F.at;
  const open = showFilters || extra;
  return pageHead('Alunos', `${plural(c.alunos.length, 'aluno cadastrado', 'alunos cadastrados')}`,
    btn('Exportar CSV', { act: 'csv', ic: 'download' }) + btn('Novo aluno', { act: 'novo', kind: 'primary', ic: 'plus' })) +
    kpisHTML(c) +
    `<div class="toolbar al-toolbar">
      <div class="search al-search">${icon('search', 16)}<input id="al-q" type="text" enterkeyhint="search" placeholder="Buscar nome, telefone ou e-mail" value="${esc(F.q)}" aria-label="Buscar aluno" autocomplete="off"></div>
      ${selectHTML('status', 'Status', [{ v: 'vigentes', l: 'Todos (sem cancelados)' }, { v: 'todos', l: 'Todos, com cancelados' }, { v: 'ativo', l: 'Ativos' }, { v: 'experimental', l: 'Experimentais' }, { v: 'trancado', l: 'Trancados' }, { v: 'cancelado', l: 'Cancelados' }], F.status)}
      ${selectHTML('ordem', 'Ordenar por', [{ v: 'nome', l: 'Nome (A–Z)' }, { v: 'matricula', l: 'Matrícula (mais recentes)' }, { v: 'matricula-asc', l: 'Matrícula (mais antigas)' }, { v: 'vencimento', l: 'Próximo vencimento' }, { v: 'atraso', l: 'Maior atraso' }], F.ordem)}
      <button type="button" class="btn btn-ghost" data-act="filtros" aria-expanded="${open ? 'true' : 'false'}">${icon('chevD', 16)}<span>${open ? 'Menos filtros' : 'Mais filtros'}</span></button>
    </div>
    ${open ? `<div class="toolbar al-toolbar al-filters">
      ${selectHTML('turma', 'Turma', [{ v: '', l: 'Todas' }, { v: '__sem', l: 'Sem turma' }, ...turmas.map((t) => ({ v: t.id, l: t.nome }))], F.turma)}
      ${selectHTML('nivel', 'Nível', [{ v: '', l: 'Todos' }, ...niveis.map((n) => ({ v: n, l: n }))], F.nivel)}
      ${selectHTML('plano', 'Plano', [{ v: '', l: 'Todos' }, { v: '__sem', l: 'Sem plano' }, ...planos.map((p) => ({ v: p.id, l: p.nome }))], F.plano)}
      ${selectHTML('fin', 'Financeiro', [{ v: '', l: 'Todos' }, { v: 'em-dia', l: 'Em dia' }, { v: 'tolerancia', l: 'Em tolerância' }, { v: 'atraso', l: 'Em atraso' }, { v: 'bloqueio', l: 'Suspenso por atraso' }, { v: 'qualquer', l: 'Qualquer atraso' }], F.fin)}
      ${selectHTML('uni', 'Uniforme', [{ v: '', l: 'Todos' }, { v: 'com', l: 'Com uniforme' }, { v: 'sem', l: 'Sem uniforme' }, { v: 'pendente-entrega', l: 'Entrega pendente' }, { v: 'pendente-pagamento', l: 'Pagamento pendente' }], F.uni)}
      ${selectHTML('at', 'Atestado', [{ v: '', l: 'Todos' }, { v: 'ok', l: 'Em dia' }, { v: 'vencendo', l: 'Vencendo' }, { v: 'vencido', l: 'Vencido' }, { v: 'ausente', l: 'Ausente' }], F.at)}
    </div>` : ''}
    <div class="chips al-chips" role="group" aria-label="Atalhos de filtro">${CHIPS.map((ch) => `<button type="button" class="chip${quick.has(ch.k) ? ' on' : ''}" data-act="chip" data-k="${ch.k}" aria-pressed="${quick.has(ch.k)}" title="${esc(ch.t)}">${esc(ch.l)}</button>`).join('')}</div>
    <div id="al-res">${resultadoHTML(c)}</div>`;
}

function exportarCSV() {
  const c = getCtx();
  const list = filtrar(c);
  const rows = [['Aluno', 'Telefone', 'Status', 'Plano', 'Turmas', 'Situação financeira', 'Uniforme', 'Atestado']];
  for (const r of list) {
    rows.push([
      r.a.nome || '', fmtPhone(r.a.telefone), R.statusAlunoLabel(r.a.status), r.plano?.nome || 'Sem plano', r.turmas.map((t) => t.nome).join(' | '),
      R.NIVEL_FIN_LABEL[r.fin.nivel], R.UNIFORME_LABEL[r.uni], R.ATESTADO_LABEL[r.at],
    ]);
  }
  if (rows.length === 1) { toast('Não há alunos para exportar com os filtros atuais', 'warn'); return; }
  exportCSV(`alunos-${today()}.csv`, rows);
}

/* ======================================================================
   Formulário de aluno (novo / editar)
   ====================================================================== */
const fieldsHTML = (fields, vals) => fields.map((f) => fieldHTML(f, vals)).join('');

function opcoesTamanho() {
  return [...R.TAMANHOS.adulto.map((t) => ({ v: t, l: t })), ...R.TAMANHOS.infantil.map((t) => ({ v: t, l: `Infantil ${t}` }))];
}
function comAtual(options, atual) {
  return atual && !options.some((o) => String(o.v) === String(atual)) ? [...options, { v: atual, l: atual }] : options;
}

function abrirForm(alunoId, prefill = {}) {
  const edit = alunoId ? S.get('alunos', alunoId) : null;
  if (alunoId && !edit) { toast('Aluno não encontrado', 'danger'); return null; }
  const cfg = S.config(), hoje = today();
  const callback = typeof prefill?._aoSalvar === 'function' ? prefill._aoSalvar : null;
  const pf = Object.fromEntries(Object.entries(prefill || {}).filter(([k]) => !k.startsWith('_')));
  const base = edit ? S.clone(edit) : {
    status: 'ativo', diaVencimento: cfg.diaVencimentoPadrao || 10, matriculaEm: hoje, turmaIds: [], usoImagem: false, ...pf,
    saude: { ...(pf.saude || {}) }, responsavel: pf.responsavel ? { ...pf.responsavel } : undefined,
  };
  if (!edit && !['ativo', 'experimental'].includes(base.status)) base.status = 'ativo';
  const planos = S.all('planos').filter((p) => p.ativo !== false || p.id === base.planoId).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  const turmasAll = S.all('turmas').filter((t) => t.ativa !== false || (base.turmaIds || []).includes(t.id))
    .sort((a, b) => ((a.dias || [9])[0] - (b.dias || [9])[0]) || String(a.inicio).localeCompare(String(b.inicio)));
  const alunosAll = S.all('alunos');
  const quadras = new Map((cfg.quadras || []).map((q) => [q.id, q.nome]));

  const v = {
    nome: base.nome || '', nascimento: base.nascimento || '', telefone: fmtPhone(base.telefone), email: base.email || '', cpf: fmtCpf(base.cpf), origem: base.origem || '',
    resp_nome: base.responsavel?.nome || '', resp_parentesco: base.responsavel?.parentesco || '', resp_telefone: fmtPhone(base.responsavel?.telefone), resp_email: base.responsavel?.email || '', resp_cpf: fmtCpf(base.responsavel?.cpf),
    resp_lgpd: base.responsavel?.consentimentoLgpd ?? !!(base.lgpdConsentimentoEm && base.responsavel?.nome),
    status: base.status, planoId: base.planoId || '', valorPersonalizado: base.valorPersonalizado ?? '', diaVencimento: base.diaVencimento ?? '', matriculaEm: base.matriculaEm || '', nivel: base.nivel || '',
    atestadoValidade: base.saude?.atestadoValidade || '', parq: !!base.saude?.parq, restricoes: base.saude?.restricoes || '',
    emerg_nome: base.saude?.contatoEmergencia?.nome || '', emerg_telefone: fmtPhone(base.saude?.contatoEmergencia?.telefone),
    termoAssinadoEm: base.termoAssinadoEm || '', lgpdConsentimentoEm: base.lgpdConsentimentoEm || '', usoImagem: !!base.usoImagem,
    tamanhoCamisa: base.tamanhoCamisa || '', tamanhoShort: base.tamanhoShort || '', observacoes: base.observacoes || '',
  };

  const optPlanos = planos.map((p) => ({ v: p.id, l: `${p.nome} — ${money(p.valor)}${p.ativo === false ? ' (inativo)' : ''}` }));
  const statusOpts = edit ? R.STATUS_ALUNO : R.STATUS_ALUNO.filter((s) => ['experimental', 'ativo'].includes(s.v));
  const fPessoais = [
    { name: 'nome', label: 'Nome completo', type: 'text', required: true, span: 2 },
    { name: 'nascimento', label: 'Data de nascimento', type: 'date', required: true, max: hoje },
    { name: 'telefone', label: 'Telefone / WhatsApp', type: 'tel', required: true, placeholder: '(31) 99999-9999' },
    { name: 'email', label: 'E-mail', type: 'email', placeholder: 'nome@exemplo.com' },
    { name: 'cpf', label: 'CPF (opcional)', type: 'text', placeholder: '000.000.000-00' },
    { name: 'origem', label: 'Como conheceu a arena', type: 'select', placeholder: 'Não informado', options: comAtual(ORIGENS.map((o) => ({ v: o, l: o })), v.origem) },
  ];
  const fResp = [
    { name: 'resp_nome', label: 'Nome do responsável', type: 'text', required: true, span: 2 },
    { name: 'resp_parentesco', label: 'Parentesco', type: 'select', placeholder: 'Selecione', options: comAtual(PARENTESCOS.map((o) => ({ v: o, l: o })), v.resp_parentesco) },
    { name: 'resp_telefone', label: 'Telefone do responsável', type: 'tel', required: true, placeholder: '(31) 99999-9999' },
    { name: 'resp_email', label: 'E-mail do responsável', type: 'email' },
    { name: 'resp_cpf', label: 'CPF do responsável', type: 'text', placeholder: '000.000.000-00' },
    { name: 'resp_lgpd', label: 'O responsável autoriza o uso dos dados do aluno (LGPD)', type: 'checkbox', span: 3 },
  ];
  const fPlano = [
    { name: 'status', label: 'Situação da matrícula', type: 'select', options: statusOpts.map((s) => ({ v: s.v, l: s.l })), readonly: !!edit, hint: edit ? 'Para trancar, reativar ou cancelar, use as ações na ficha do aluno.' : 'Experimental ainda não paga mensalidade.' },
    { name: 'planoId', label: 'Plano', type: 'select', placeholder: 'Sem plano definido', options: optPlanos },
    { name: 'valorPersonalizado', label: 'Valor personalizado (opcional)', type: 'money', hint: ' ' },
    { name: 'diaVencimento', label: 'Dia do vencimento', type: 'number', min: 1, max: 31, step: 1 },
    { name: 'matriculaEm', label: 'Data da matrícula', type: 'date' },
    { name: 'nivel', label: 'Nível', type: 'select', placeholder: 'Não definido', options: comAtual((cfg.niveis || []).map((n) => ({ v: n, l: n })), v.nivel) },
  ];
  const fSaude = [
    { name: 'atestadoValidade', label: 'Validade do atestado médico', type: 'date', hint: 'Data de validade do atestado entregue pelo aluno.' },
    { name: 'parq', label: 'PAR-Q (questionário de prontidão) respondido', type: 'checkbox' },
    { name: 'restricoes', label: 'Restrições e observações de saúde', type: 'textarea', rows: 2, span: 3, placeholder: 'Lesões, alergias, medicamentos, limitações…' },
    { name: 'emerg_nome', label: 'Contato de emergência (nome)', type: 'text' },
    { name: 'emerg_telefone', label: 'Contato de emergência (telefone)', type: 'tel', placeholder: '(31) 99999-9999' },
    { name: 'termoAssinadoEm', label: 'Termo de responsabilidade assinado em', type: 'date' },
    { name: 'lgpdConsentimentoEm', label: 'Consentimento LGPD em', type: 'date' },
    { name: 'usoImagem', label: 'Autoriza o uso de imagem (fotos e vídeos)', type: 'checkbox', span: 2 },
  ];
  const fUni = [
    { name: 'tamanhoCamisa', label: 'Tamanho da camisa', type: 'select', placeholder: 'Não informado', options: comAtual(opcoesTamanho(), v.tamanhoCamisa) },
    { name: 'tamanhoShort', label: 'Tamanho do short', type: 'select', placeholder: 'Não informado', options: comAtual(opcoesTamanho(), v.tamanhoShort) },
  ];
  const fObs = [{ name: 'observacoes', label: 'Observações', type: 'textarea', rows: 3, span: 3 }];
  const ALL = [...fPessoais, ...fResp, ...fPlano, ...fSaude, ...fUni, ...fObs];

  const selTurmas = new Set(base.turmaIds || []);
  const turmaRows = turmasAll.map((t) => {
    const membro = !!edit && (edit.turmaIds || []).includes(t.id);
    const vagas = R.vagasDaTurma(t, alunosAll, cfg);
    const lotada = vagas <= 0 && !membro;
    const checked = selTurmas.has(t.id) && !lotada;
    const q = quadras.get(t.quadraId);
    return `<div class="al-turma${lotada ? ' al-lotada' : ''}" data-tid="${esc(t.id)}">
      <label class="check"><input type="checkbox" name="turma" value="${esc(t.id)}"${checked ? ' checked' : ''}${lotada ? ' disabled' : ''}>
        <span class="al-turma-t"><b>${esc(t.nome)}</b><small class="muted">${esc(turmaTxt(t))}${t.nivel ? ' · ' + esc(t.nivel) : ''}${q ? ' · ' + esc(q) : ''}</small></span></label>
      <span class="al-vagas">${lotada ? pill('Lotada', 'danger') : pill(plural(Math.max(0, vagas), 'vaga', 'vagas'), vagas <= 1 ? 'warn' : 'ok')}</span>
      ${lotada ? `<span class="al-turma-b"><button type="button" class="chip" data-esp="${esc(t.id)}" aria-pressed="false">Lista de espera</button><button type="button" class="chip" data-force="${esc(t.id)}" aria-pressed="false" title="Matricular mesmo sem vaga">Matricular mesmo assim</button></span>` : ''}
    </div>`;
  }).join('');

  const body = `<form class="form form-2 al-form" novalidate>
    <h3 class="form-sec">Dados pessoais</h3>
    ${fieldsHTML(fPessoais, v)}
    <div class="field span-3"><small class="hint al-idade" id="al-idade" aria-live="polite"></small></div>
    <div id="al-resp" class="al-resp span-3" hidden><div class="form form-2">
      <h3 class="form-sec">Responsável (obrigatório para menores de 18 anos)</h3>
      ${fieldsHTML(fResp, v)}
    </div></div>
    <h3 class="form-sec">Plano e cobrança</h3>
    ${fieldsHTML(fPlano, v)}
    <div class="field span-3"><small class="hint">${Number(cfg.descontoPontualidadePct) > 0 ? `Desconto de pontualidade: ${esc(cfg.descontoPontualidadePct)}% para quem paga até o vencimento (vem das Configurações).` : 'Nenhum desconto de pontualidade configurado (veja em Configurações).'}</small></div>
    <h3 class="form-sec">Turmas</h3>
    <div class="span-3">${turmasAll.length ? `<div class="al-turmas" id="al-turmas">${turmaRows}</div>` : '<p class="muted small">Ainda não há turmas cadastradas. Você pode matricular o aluno agora e escolher as turmas depois.</p>'}<small class="hint" id="al-turmas-hint" aria-live="polite"></small></div>
    <h3 class="form-sec">Saúde e documentos</h3>
    ${fieldsHTML(fSaude, v)}
    <div class="field span-3"><div><button type="button" class="btn btn-ghost btn-sm" data-act="hoje">${icon('check', 14)}<span>Marcar termo e LGPD como assinados hoje</span></button></div></div>
    <h3 class="form-sec">Uniforme</h3>
    ${fieldsHTML(fUni, v)}
    <div class="field span-3"><small class="hint">Os tamanhos ficam salvos para facilitar os pedidos. Comprar uniforme é opcional e nunca é condição para a matrícula.</small></div>
    <h3 class="form-sec">Observações</h3>
    ${fieldsHTML(fObs, v)}
  </form>`;

  const espera = new Set(), forcadas = new Set();

  return modal({
    title: edit ? 'Editar aluno' : 'Novo aluno', subtitle: edit ? edit.nome : 'Preencha os dados da matrícula', size: 'lg', body,
    actions: [
      { label: 'Cancelar', kind: 'ghost' },
      { label: edit ? 'Salvar alterações' : 'Salvar aluno', kind: 'primary', onClick: (close, el) => salvarForm({ edit, el, ALL, espera, forcadas, turmasAll, alunosAll, planos, callback, cfg, hoje }) },
    ],
    onOpen: (el) => {
      bindMoneyInputs(el);
      const form = el.querySelector('form');
      form.addEventListener('submit', (e) => e.preventDefault());
      const $ = (n) => form.elements[n];
      const hintValor = $('valorPersonalizado').closest('.field').querySelector('.hint');
      const updIdade = () => {
        const n = $('nascimento').value;
        const i = n ? ageOf(n) : null;
        const menor = i !== null && i >= 0 && i < 18;
        el.querySelector('#al-resp').hidden = !menor;
        el.querySelector('#al-idade').textContent = !n ? '' : i < 0 ? 'A data de nascimento está no futuro. Confira.' : `Idade: ${idadeTxt(i)}${menor ? ' — menor de idade: preencha os dados do responsável abaixo.' : ''}`;
      };
      const totalAulasSemana = () => [...form.querySelectorAll('input[name=turma]:checked')].reduce((t, cb) => t + ((turmasAll.find((x) => x.id === cb.value)?.dias || []).length || 1), 0);
      const updPlano = () => {
        const p = planos.find((x) => x.id === $('planoId').value);
        hintValor.textContent = p ? `Valor do plano: ${money(p.valor)}${p.aulasSemana ? ` (${p.aulasSemana}x por semana)` : ''}. Deixe em branco para cobrar este valor.` : 'Escolha um plano para ver o valor. Deixe em branco para usar o valor do plano.';
        const h = el.querySelector('#al-turmas-hint');
        if (!h) return;
        const n = totalAulasSemana();
        h.textContent = p && p.aulasSemana > 0 && n > p.aulasSemana ? `Atenção: as turmas marcadas somam ${plural(n, 'aula', 'aulas')} por semana e o plano permite ${p.aulasSemana}.` : '';
      };
      updIdade(); updPlano();
      form.addEventListener('input', (e) => { if (e.target.name === 'nascimento') updIdade(); });
      form.addEventListener('change', (e) => {
        if (e.target.name === 'nascimento') updIdade();
        if (e.target.name === 'planoId' || e.target.name === 'turma') updPlano();
        if (e.target.name === 'resp_lgpd' && e.target.checked && !$('lgpdConsentimentoEm').value) $('lgpdConsentimentoEm').value = today();
      });
      form.addEventListener('blur', (e) => {
        const t = e.target;
        if (!t?.name) return;
        if (['telefone', 'resp_telefone', 'emerg_telefone'].includes(t.name) && onlyDigits(t.value).length >= 10) t.value = fmtPhone(t.value);
        if (['cpf', 'resp_cpf'].includes(t.name) && onlyDigits(t.value).length === 11) t.value = fmtCpf(t.value);
      }, true);
      el.addEventListener('click', (e) => {
        const esp = e.target.closest('[data-esp]');
        if (esp) { const id = esp.dataset.esp; const on_ = !espera.has(id); on_ ? espera.add(id) : espera.delete(id); esp.classList.toggle('on', on_); esp.setAttribute('aria-pressed', String(on_)); esp.textContent = on_ ? 'Na lista de espera ✓' : 'Lista de espera'; return; }
        const fo = e.target.closest('[data-force]');
        if (fo) {
          const id = fo.dataset.force; const on_ = !forcadas.has(id); on_ ? forcadas.add(id) : forcadas.delete(id);
          const cb = form.querySelector(`input[name=turma][value="${CSS.escape(id)}"]`);
          if (cb) { cb.disabled = !on_; cb.checked = on_; }
          fo.classList.toggle('on', on_); fo.setAttribute('aria-pressed', String(on_)); fo.textContent = on_ ? 'Matriculado sem vaga ✓' : 'Matricular mesmo assim';
          if (on_) { espera.delete(id); const b = form.querySelector(`[data-esp="${CSS.escape(id)}"]`); if (b) { b.classList.remove('on'); b.textContent = 'Lista de espera'; b.setAttribute('aria-pressed', 'false'); } }
          updPlano(); return;
        }
        if (e.target.closest('[data-act="hoje"]')) {
          const h = today();
          if (!$('termoAssinadoEm').value) $('termoAssinadoEm').value = h;
          if (!$('lgpdConsentimentoEm').value) $('lgpdConsentimentoEm').value = h;
        }
      });
    },
  });
}

async function salvarForm({ edit, el, ALL, espera, forcadas, turmasAll, alunosAll, planos, callback, cfg, hoje }) {
  const form = el.querySelector('form');
  const v = readForm(form, ALL);
  const fail = (msg, campo) => { toast(msg, 'warn'); if (campo) form.elements[campo]?.focus(); return false; };

  v.nome = v.nome.replace(/\s+/g, ' ');
  if (!v.nome) return fail('Preencha o nome do aluno.', 'nome');
  if (!v.nascimento) return fail('Informe a data de nascimento: ela define se o aluno precisa de responsável.', 'nascimento');
  const idade = ageOf(v.nascimento);
  if (idade === null || idade < 0 || idade > 110) return fail('Data de nascimento inválida. Confira o dia, o mês e o ano.', 'nascimento');
  const telDig = onlyDigits(v.telefone);
  if (telDig.length < 10 || telDig.length > 13) return fail('Telefone inválido. Informe o DDD e o número, por exemplo (31) 99999-9999.', 'telefone');
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return fail('E-mail inválido. Confira se tem @ e o final (.com, .com.br).', 'email');
  if (v.cpf && !cpfValido(v.cpf)) return fail('CPF do aluno inválido. Confira os números ou deixe em branco.', 'cpf');
  const menor = idade < 18;
  if (menor) {
    if (!v.resp_nome) return fail('Aluno menor de 18 anos: informe o nome do responsável.', 'resp_nome');
    const rd = onlyDigits(v.resp_telefone);
    if (rd.length < 10 || rd.length > 13) return fail('Informe um telefone válido do responsável, com DDD.', 'resp_telefone');
    if (v.resp_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.resp_email)) return fail('E-mail do responsável inválido.', 'resp_email');
    if (v.resp_cpf && !cpfValido(v.resp_cpf)) return fail('CPF do responsável inválido. Confira os números ou deixe em branco.', 'resp_cpf');
    if (!v.resp_lgpd) return fail('Para menores, o consentimento LGPD do responsável é obrigatório. Marque a opção na seção do responsável.', 'resp_lgpd');
  }
  if (v.emerg_telefone && onlyDigits(v.emerg_telefone).length < 10) return fail('Telefone do contato de emergência inválido.', 'emerg_telefone');
  let dia = v.diaVencimento === '' ? (cfg.diaVencimentoPadrao || 10) : Math.round(Number(v.diaVencimento));
  if (!(dia >= 1 && dia <= 31)) return fail('O dia do vencimento deve ficar entre 1 e 31.', 'diaVencimento');
  if (v.valorPersonalizado !== '' && !(Number(v.valorPersonalizado) >= 0)) return fail('Valor personalizado inválido.', 'valorPersonalizado');

  const turmaIds = [...form.querySelectorAll('input[name=turma]:checked')].map((cb) => cb.value);
  const novasTurmas = turmaIds.filter((id) => !(edit?.turmaIds || []).includes(id));
  for (const id of novasTurmas) {
    const t = turmasAll.find((x) => x.id === id);
    if (t && R.vagasDaTurma(t, alunosAll, cfg) <= 0 && !forcadas.has(id)) return fail(`A turma ${t.nome} está lotada. Use a lista de espera ou "Matricular mesmo assim".`);
  }
  const status = edit ? edit.status : v.status || 'ativo';

  if (!v.planoId && status === 'ativo') {
    const ok = await confirmBox({ title: 'Salvar sem plano?', message: 'Sem plano, não dá para gerar a mensalidade deste aluno. Você pode escolher o plano agora ou salvar assim e definir depois.', confirmLabel: 'Salvar sem plano' });
    if (!ok) { form.elements.planoId?.focus(); return false; }
  }
  const outros = alunosAll.filter((a) => a.id !== edit?.id && a.status !== 'cancelado');
  const dupTel = outros.find((a) => onlyDigits(a.telefone) === telDig && norm(a.nome) !== norm(v.nome) && !(a.responsavel?.nome));
  const dupNome = outros.find((a) => norm(a.nome) === norm(v.nome));
  if (dupNome || dupTel) {
    const quem = dupNome || dupTel;
    const ok = await confirmBox({ title: 'Possível cadastro repetido', message: dupNome ? `Já existe um aluno chamado ${quem.nome} (${fmtPhone(quem.telefone)}). Deseja salvar mesmo assim?` : `O telefone ${fmtPhone(v.telefone)} já está cadastrado para ${quem.nome}. Deseja salvar mesmo assim?`, confirmLabel: 'Salvar mesmo assim' });
    if (!ok) return false;
  }

  const doc = edit ? S.clone(edit) : { creditos: [] };
  Object.assign(doc, {
    nome: v.nome, nascimento: v.nascimento, telefone: telDig, email: v.email, cpf: v.cpf ? fmtCpf(v.cpf) : '', origem: v.origem,
    status, planoId: v.planoId, diaVencimento: dia, matriculaEm: v.matriculaEm || (status === 'ativo' ? hoje : ''), nivel: v.nivel,
    turmaIds, tamanhoCamisa: v.tamanhoCamisa, tamanhoShort: v.tamanhoShort, observacoes: v.observacoes,
    termoAssinadoEm: v.termoAssinadoEm, lgpdConsentimentoEm: v.lgpdConsentimentoEm, usoImagem: v.usoImagem,
    saude: {
      ...(edit?.saude || {}), atestadoValidade: v.atestadoValidade, parq: v.parq, restricoes: v.restricoes,
      contatoEmergencia: { nome: v.emerg_nome, telefone: onlyDigits(v.emerg_telefone) },
    },
  });
  if (v.valorPersonalizado === '') delete doc.valorPersonalizado; else doc.valorPersonalizado = Number(v.valorPersonalizado);
  if (menor) {
    doc.responsavel = { nome: v.resp_nome, parentesco: v.resp_parentesco, telefone: onlyDigits(v.resp_telefone), email: v.resp_email, cpf: v.resp_cpf ? fmtCpf(v.resp_cpf) : '', consentimentoLgpd: true };
    if (!doc.lgpdConsentimentoEm) doc.lgpdConsentimentoEm = hoje;
  }
  if (!doc.responsavel) delete doc.responsavel;
  if (!doc.matriculaEm) delete doc.matriculaEm;

  let rec;
  try {
    rec = await S.save('alunos', clean(doc));
    // lista de espera e vínculos
    const lista = S.all('listaEspera');
    for (const tid of espera) {
      if (turmaIds.includes(tid)) continue;
      if (lista.some((w) => w.turmaId === tid && w.alunoId === rec.id && ['aguardando', 'chamado'].includes(w.status))) continue;
      await S.save('listaEspera', { turmaId: tid, nome: rec.nome, telefone: rec.telefone, alunoId: rec.id, status: 'aguardando', obs: '' });
    }
    for (const w of lista) if (w.alunoId === rec.id && turmaIds.includes(w.turmaId) && ['aguardando', 'chamado'].includes(w.status)) await S.patch('listaEspera', w.id, { status: 'matriculado' });
  } catch (e) {
    console.error(e);
    toast('Não foi possível salvar o aluno. Verifique a conexão e tente de novo.', 'danger');
    return false;
  }
  toast(edit ? 'Alterações salvas' : 'Aluno cadastrado');
  if (espera.size) toast(`${rec.nome} entrou na lista de espera de ${plural(espera.size, 'turma', 'turmas')}`, 'ok', 4000);
  if (callback) { try { await callback(rec); } catch (e) { console.error(e); } }
  if (!edit && rec.status === 'ativo') setTimeout(() => perguntarCobrancas(rec, { matricula: true, titulo: 'Aluno cadastrado' }), 50);
  return true;
}

/* ======================================================================
   Depois de matricular: gerar cobranças e abrir pedido de uniforme
   ====================================================================== */
function perguntarCobrancas(aluno, { matricula = true, titulo = 'Matrícula concluída', uniforme = true } = {}) {
  return new Promise((resolve) => {
    const cfg = S.config(), hoje = today(), ym = monthKey(hoje);
    const fresh = S.get('alunos', aluno.id) || aluno;
    const plan = R.planejarMensalidades(ym, { alunos: [fresh], planos: S.all('planos'), mensalidades: S.all('mensalidades'), cfg });
    const nova = plan.novas[0] || null;
    const jaTem = S.all('mensalidades').some((m) => m.alunoId === fresh.id && m.tipo === 'mensalidade' && m.competencia === ym && m.status !== 'cancelada');
    const motivo = plan.ignorados[0]?.motivo || (jaTem ? 'Este mês já tem mensalidade gerada' : 'Sem informações para gerar a mensalidade');
    const taxa = matricula && Number(cfg.valorMatricula) > 0 && !S.all('mensalidades').some((m) => m.alunoId === fresh.id && m.tipo === 'matricula' && m.status !== 'cancelada') ? Number(cfg.valorMatricula) : 0;
    const linhas = [];
    linhas.push(nova
      ? `<label class="check al-ck"><input type="checkbox" id="al-gm" checked><span><b>Gerar a mensalidade de ${esc(fmtMonth(ym))}</b><small class="muted al-blk">${esc(nova.descricao)}: ${money(nova.valorBase)} com vencimento em ${esc(fmtDate(nova.vencimento))}${nova.obs ? ' (' + esc(nova.obs.toLowerCase()) + ')' : ''}</small></span></label>`
      : `<div class="alert alert-info">${icon('info', 16)}<span>Mensalidade deste mês não será gerada agora: ${esc(motivo)}.</span></div>`);
    if (taxa) linhas.push(`<label class="check al-ck"><input type="checkbox" id="al-gt" checked><span><b>Cobrar a taxa de matrícula</b><small class="muted al-blk">${money(taxa)} com vencimento hoje (${esc(fmtDate(hoje))})</small></span></label>`);
    if (uniforme) linhas.push(`<label class="check al-ck"><input type="checkbox" id="al-gu"><span><b>Registrar um pedido de uniforme agora</b><small class="muted al-blk">Opcional. O uniforme nunca é condição para a matrícula.</small></span></label>`);
    modal({
      title: titulo, subtitle: fresh.nome, size: 'md',
      body: `<div class="stack-sm al-post">${linhas.join('')}</div>`,
      actions: [
        { label: 'Agora não', kind: 'ghost' },
        {
          label: 'Concluir', kind: 'primary',
          onClick: async (close, el) => {
            const gm = el.querySelector('#al-gm')?.checked, gt = el.querySelector('#al-gt')?.checked, gu = el.querySelector('#al-gu')?.checked;
            try {
              if (gm && nova) await S.save('mensalidades', { ...nova });
              if (gt && taxa) await S.save('mensalidades', { alunoId: fresh.id, tipo: 'matricula', competencia: ym, vencimento: hoje, valorBase: taxa, descontoPontualidade: 0, descricao: 'Taxa de matrícula', status: 'aberta', obs: '' });
            } catch (e) { console.error(e); toast('Não foi possível gerar as cobranças. Tente de novo.', 'danger'); return false; }
            const n = (gm && nova ? 1 : 0) + (gt && taxa ? 1 : 0);
            if (n) toast(`${plural(n, 'cobrança gerada', 'cobranças geradas')}`);
            close();
            if (gu) setTimeout(() => nav.open('pedidoUniforme', fresh.id), 60);
          },
        },
      ],
      onClose: () => resolve(),
    });
  });
}

/* ======================================================================
   Ações do aluno (ficha)
   ====================================================================== */
function acaoTrancar(id) {
  const a = S.get('alunos', id); if (!a) return;
  const cfg = S.config(), hoje = today(), max = cfg.trancamentoMaxDias || 30;
  formModal({
    title: 'Trancar matrícula', subtitle: a.nome, size: 'sm', cols: 1, submitLabel: 'Trancar matrícula',
    fields: [
      { name: 'desde', label: 'Trancada a partir de', type: 'date', required: true },
      { name: 'ate', label: 'Volta em', type: 'date', required: true, hint: `O limite configurado é de ${plural(max, 'dia', 'dias')}.` },
    ],
    values: { desde: hoje, ate: addDays(hoje, max) },
    bodyBefore: '<p class="muted small al-mb">Enquanto estiver trancado, o aluno não gera novas mensalidades e libera a vaga na turma. Cobranças que já estão abertas continuam valendo.</p>',
    onSave: async (v) => {
      if (v.ate < v.desde) { toast('A data de volta precisa ser depois do início do trancamento.', 'warn'); return false; }
      const dias = diffDays(v.ate, v.desde);
      if (dias > max) {
        const ok = await confirmBox({ title: 'Passa do limite de trancamento', message: `Esse trancamento tem ${plural(dias, 'dia', 'dias')} e o limite configurado é de ${max}. Deseja trancar mesmo assim?`, confirmLabel: 'Trancar mesmo assim' });
        if (!ok) return false;
      }
      try { await S.patch('alunos', id, { status: 'trancado', trancadoDesde: v.desde, trancadoAte: v.ate }); }
      catch (e) { console.error(e); toast('Não foi possível trancar a matrícula.', 'danger'); return false; }
      toast(`Matrícula de ${primeiroNome(a.nome)} trancada até ${fmtDate(v.ate)}`);
    },
  });
}

async function acaoReativar(id) {
  const a = S.get('alunos', id); if (!a) return;
  const cfg = S.config();
  const turmas = (a.turmaIds || []).map((t) => S.get('turmas', t)).filter(Boolean);
  const alunos = S.all('alunos');
  const cheias = turmas.filter((t) => R.vagasDaTurma(t, alunos, cfg) <= 0);
  let msg = `${a.nome} voltará a ficar com a matrícula ativa.`;
  if (a.status === 'cancelado' && !turmas.length) msg += ' Como a matrícula foi cancelada, ele está sem turma: depois escolha as turmas em Editar.';
  if (cheias.length) msg += ` Atenção: ${cheias.map((t) => t.nome).join(', ')} ${cheias.length > 1 ? 'estão lotadas' : 'está lotada'}.`;
  if (!a.planoId) msg += ' O aluno está sem plano definido.';
  const ok = await confirmBox({ title: 'Reativar matrícula', message: msg, confirmLabel: 'Reativar' });
  if (!ok) return;
  try {
    const c = S.clone(a);
    const hist = [...(c.historicoStatus || [])];
    if (a.status === 'trancado') hist.push({ tipo: 'trancamento', desde: a.trancadoDesde || '', ate: a.trancadoAte || '', reativadoEm: today() });
    if (a.status === 'cancelado') hist.push({ tipo: 'cancelamento', em: a.canceladoEm || '', motivo: a.motivoCancelamento || '', reativadoEm: today() });
    c.historicoStatus = hist;
    c.status = 'ativo';
    ['trancadoDesde', 'trancadoAte', 'canceladoEm', 'motivoCancelamento'].forEach((k) => delete c[k]);
    if (a.status === 'cancelado' && (!c.turmaIds || !c.turmaIds.length) && c.turmaIdsAnteriores?.length) {
      c.turmaIds = c.turmaIdsAnteriores.filter((t) => S.get('turmas', t));
    }
    delete c.turmaIdsAnteriores;
    const rec = await S.save('alunos', clean(c));
    toast(`${primeiroNome(a.nome)} foi reativado`);
    await perguntarCobrancas(rec, { matricula: false, titulo: 'Gerar cobrança do mês?', uniforme: false });
  } catch (e) { console.error(e); toast('Não foi possível reativar a matrícula.', 'danger'); }
}

function acaoCancelar(id) {
  const a = S.get('alunos', id); if (!a) return;
  const hoje = today();
  formModal({
    title: 'Cancelar matrícula', subtitle: a.nome, size: 'sm', cols: 1, submitLabel: 'Cancelar matrícula',
    fields: [
      { name: 'motivo', label: 'Motivo', type: 'select', required: true, placeholder: 'Selecione o motivo', options: MOTIVOS.map((m) => ({ v: m, l: m })) },
      { name: 'detalhe', label: 'Detalhes (opcional)', type: 'textarea', rows: 2 },
      { name: 'em', label: 'Data do cancelamento', type: 'date', required: true },
    ],
    values: { em: hoje },
    onSave: async (v) => {
      const abertas = S.all('mensalidades').filter((m) => m.alunoId === id && m.status === 'aberta');
      const futuras = abertas.filter((m) => ['mensalidade', 'matricula'].includes(m.tipo) && m.vencimento > hoje);
      const vencidas = abertas.filter((m) => m.vencimento <= hoje);
      const nTurmas = (a.turmaIds || []).length;
      const partes = [`${a.nome} vai sair ${nTurmas ? `de ${plural(nTurmas, 'turma', 'turmas')} e ` : ''}da lista de alunos ativos.`];
      if (futuras.length) partes.push(`${plural(futuras.length, 'cobrança futura em aberto será cancelada', 'cobranças futuras em aberto serão canceladas')} (${money(sum(futuras, (m) => m.valorBase))}).`);
      if (vencidas.length) partes.push(`${plural(vencidas.length, 'cobrança vencida continua', 'cobranças vencidas continuam')} em aberto (${money(sum(vencidas, (m) => R.calcDevido(m).total))}).`);
      partes.push('Cobranças de uniforme não são alteradas.');
      const ok = await confirmBox({ title: 'Cancelar a matrícula?', message: partes.join(' '), confirmLabel: 'Cancelar matrícula', danger: true });
      if (!ok) return false;
      try {
        const c = S.clone(a);
        c.turmaIdsAnteriores = a.turmaIds || [];
        c.turmaIds = [];
        c.status = 'cancelado';
        c.canceladoEm = v.em;
        c.motivoCancelamento = v.detalhe ? `${v.motivo} — ${v.detalhe}` : v.motivo;
        delete c.trancadoDesde; delete c.trancadoAte;
        await S.save('alunos', clean(c));
        for (const m of futuras) await S.patch('mensalidades', m.id, { status: 'cancelada', obs: [m.obs, 'Cancelada junto com a matrícula'].filter(Boolean).join(' · ') });
        for (const w of S.all('listaEspera')) if (w.alunoId === id && ['aguardando', 'chamado'].includes(w.status)) await S.patch('listaEspera', w.id, { status: 'desistiu' });
      } catch (e) { console.error(e); toast('Não foi possível concluir o cancelamento.', 'danger'); return false; }
      toast(`Matrícula de ${primeiroNome(a.nome)} cancelada`);
    },
  });
}

function acaoConverter(id) {
  const a = S.get('alunos', id); if (!a) return;
  const cfg = S.config(), hoje = today();
  if (R.menorDeIdade(a) && !a.responsavel?.nome) {
    toast('Aluno menor de idade: cadastre o responsável em Editar antes de matricular.', 'warn');
    return;
  }
  const planos = S.all('planos').filter((p) => p.ativo !== false || p.id === a.planoId);
  formModal({
    title: 'Converter experimental em aluno ativo', subtitle: a.nome, size: 'sm', cols: 1, submitLabel: 'Matricular aluno',
    fields: [
      { name: 'planoId', label: 'Plano', type: 'select', required: true, placeholder: 'Escolha o plano', options: planos.map((p) => ({ v: p.id, l: `${p.nome} — ${money(p.valor)}` })) },
      { name: 'diaVencimento', label: 'Dia do vencimento', type: 'number', min: 1, max: 31, step: 1, required: true },
      { name: 'matriculaEm', label: 'Data da matrícula', type: 'date', required: true },
    ],
    values: { planoId: a.planoId || '', diaVencimento: a.diaVencimento || cfg.diaVencimentoPadrao || 10, matriculaEm: hoje },
    onSave: async (v) => {
      const dia = Math.round(Number(v.diaVencimento));
      if (!(dia >= 1 && dia <= 31)) { toast('O dia do vencimento deve ficar entre 1 e 31.', 'warn'); return false; }
      let rec;
      try {
        rec = await S.patch('alunos', id, { status: 'ativo', planoId: v.planoId, diaVencimento: dia, matriculaEm: v.matriculaEm });
        for (const e of S.all('aulasExperimentais')) if (e.alunoId === id && e.status !== 'matriculou') await S.patch('aulasExperimentais', e.id, { status: 'matriculou' });
      } catch (e) { console.error(e); toast('Não foi possível matricular o aluno.', 'danger'); return false; }
      toast(`${primeiroNome(a.nome)} agora é aluno ativo`);
      setTimeout(() => perguntarCobrancas(rec, { matricula: true, titulo: 'Matrícula concluída' }), 50);
    },
  });
}

async function acaoExcluir(id) {
  const a = S.get('alunos', id); if (!a) return;
  const mens = S.all('mensalidades').filter((m) => m.alunoId === id);
  const pagas = mens.filter((m) => m.status === 'paga' || m.status === 'negociada');
  const pedidos = S.all('alunoItens').filter((p) => p.alunoId === id);
  if (pagas.length || pedidos.length) {
    const m = modal({
      title: 'Não é possível excluir', size: 'sm',
      body: `<p>${esc(a.nome)} tem ${[pagas.length ? plural(pagas.length, 'cobrança paga ou negociada', 'cobranças pagas ou negociadas') : '', pedidos.length ? plural(pedidos.length, 'pedido de uniforme', 'pedidos de uniforme') : ''].filter(Boolean).join(' e ')}. Excluir apagaria o histórico financeiro.</p><p class="muted small al-mt">Recomendamos <b>cancelar a matrícula</b>: o aluno sai das listas ativas e o histórico fica guardado.</p>`,
      actions: [{ label: 'Fechar', kind: 'ghost' }, a.status === 'cancelado' ? null : { label: 'Cancelar matrícula', kind: 'primary', onClick: () => { setTimeout(() => acaoCancelar(id), 60); } }].filter(Boolean),
    });
    return m;
  }
  const ok = await confirmBox({ title: 'Excluir aluno', message: `Excluir ${a.nome} para sempre? Cobranças em aberto, avisos e lista de espera dele também serão apagados. Isso não pode ser desfeito.`, confirmLabel: 'Excluir aluno', danger: true });
  if (!ok) return;
  try {
    for (const m of mens) await S.remove('mensalidades', m.id);
    for (const x of S.all('avisos')) if (x.alunoId === id) await S.remove('avisos', x.id);
    for (const w of S.all('listaEspera')) if (w.alunoId === id) await S.remove('listaEspera', w.id);
    await S.remove('alunos', id);
  } catch (e) { console.error(e); toast('Não foi possível excluir o aluno.', 'danger'); return; }
  toast('Aluno excluído');
}

function acaoAtestado(id) {
  const a = S.get('alunos', id); if (!a) return;
  const cfg = S.config(), hoje = today();
  const d = new Date(); d.setMonth(d.getMonth() + (cfg.atestadoValidadeMeses || 12));
  const sugestao = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  formModal({
    title: 'Registrar atestado médico', subtitle: a.nome, size: 'sm', cols: 1, submitLabel: 'Salvar atestado',
    fields: [{ name: 'validade', label: 'Válido até', type: 'date', required: true, hint: `Sugestão: ${plural(cfg.atestadoValidadeMeses || 12, 'mês', 'meses')} a partir de hoje.` }],
    values: { validade: a.saude?.atestadoValidade && a.saude.atestadoValidade > hoje ? a.saude.atestadoValidade : sugestao },
    onSave: async (v) => {
      await S.patch('alunos', id, { saude: { ...(a.saude || {}), atestadoValidade: v.validade } });
      toast('Atestado atualizado');
    },
  });
}

/* ======================================================================
   Ficha do aluno
   ====================================================================== */
const TABS = [
  { id: 'resumo', label: 'Resumo' }, { id: 'financeiro', label: 'Financeiro' }, { id: 'uniforme', label: 'Uniforme' },
  { id: 'presenca', label: 'Presença' }, { id: 'saude', label: 'Saúde e termos' }, { id: 'historico', label: 'Histórico' },
];

const alerta = (kind, ic, html) => `<div class="alert alert-${kind}">${icon(ic, 16)}<div class="grow">${html}</div></div>`;

function rowDe(a) {
  const c = getCtx();
  return c.rowBy.get(a.id) || buildRow(a, c);
}

function fichaAlertas(a, r, c) {
  const out = [];
  const hoje = c.hoje;
  if (r.menor && !a.responsavel?.nome) out.push(alerta('danger', 'alert', `<b>Menor de idade sem responsável.</b> Edite a ficha e informe o responsável: ele recebe as cobranças e dá o consentimento LGPD. ${btn('Informar responsável', { act: 'editar', small: true })}`));
  if (r.menor && a.responsavel?.nome && !a.lgpdConsentimentoEm) out.push(alerta('warn', 'alert', '<b>Consentimento LGPD do responsável pendente.</b> Registre a data em Editar.'));
  if (a.status !== 'cancelado') {
    if (r.at === 'ausente') out.push(alerta('warn', 'file', '<b>Sem atestado médico registrado.</b> ' + btn('Registrar atestado', { act: 'atestado', small: true })));
    else if (r.at === 'vencido') out.push(alerta('danger', 'file', `<b>Atestado vencido em ${esc(fmtDate(a.saude.atestadoValidade))}.</b> Peça um novo ao aluno. ${btn('Registrar atestado', { act: 'atestado', small: true })}`));
    else if (r.at === 'vencendo') out.push(alerta('warn', 'file', `<b>Atestado vence em ${plural(diffDays(a.saude.atestadoValidade, hoje), 'dia', 'dias')}</b> (${esc(fmtDate(a.saude.atestadoValidade))}). ${btn('Registrar atestado', { act: 'atestado', small: true })}`));
  }
  if (r.fin.nivel === 'bloqueio') out.push(alerta('danger', 'lock', `<b>Suspenso por atraso:</b> ${plural(r.fin.qtd, 'mensalidade vencida', 'mensalidades vencidas')} há até ${plural(r.fin.diasMaior, 'dia', 'dias')}. Total atualizado: ${money(r.fin.total)}.`));
  else if (r.fin.nivel === 'atraso') out.push(alerta('danger', 'cash', `<b>Mensalidade em atraso</b> há ${plural(r.fin.diasMaior, 'dia', 'dias')}. Total atualizado: ${money(r.fin.total)}.`));
  else if (r.fin.nivel === 'tolerancia') out.push(alerta('warn', 'clock', `<b>Mensalidade venceu há ${plural(r.fin.diasMaior, 'dia', 'dias')}</b> (ainda dentro da tolerância, sem multa).`));
  if (a.status === 'trancado') {
    if (a.trancadoAte && a.trancadoAte < hoje) out.push(alerta('warn', 'lock', `<b>O trancamento terminou em ${esc(fmtDate(a.trancadoAte))}.</b> Reative a matrícula ou prorrogue o trancamento. ${btn('Reativar', { act: 'reativar', small: true })}`));
    else out.push(alerta('info', 'lock', `<b>Matrícula trancada</b> desde ${esc(fmtDate(a.trancadoDesde))}${a.trancadoAte ? ` até ${esc(fmtDate(a.trancadoAte))}` : ''}.`));
  }
  if (a.status === 'cancelado') out.push(alerta('info', 'x', `<b>Matrícula cancelada${a.canceladoEm ? ' em ' + esc(fmtDate(a.canceladoEm)) : ''}.</b>${a.motivoCancelamento ? ' Motivo: ' + esc(a.motivoCancelamento) + '.' : ''}`));
  if (a.status === 'experimental') out.push(alerta('info', 'star', `<b>Aluno experimental.</b> ${btn('Converter em ativo', { act: 'converter', small: true, kind: 'primary' })}`));
  if (a.status === 'ativo' && !a.planoId) out.push(alerta('warn', 'tag', '<b>Sem plano definido.</b> Não é possível gerar mensalidade. ' + btn('Definir plano', { act: 'editar', small: true })));
  if (a.status === 'ativo' && !r.turmas.length) out.push(alerta('info', 'calendar', '<b>Sem turma.</b> O aluno ainda não está em nenhuma turma. ' + btn('Escolher turmas', { act: 'editar', small: true })));
  const cred = R.creditosValidos(a, hoje);
  if (cred.length) {
    const prox = cred.map((x) => x.validoAte).filter(Boolean).sort()[0];
    out.push(alerta('info', 'swap', `<b>${plural(cred.length, 'crédito de reposição válido', 'créditos de reposição válidos')}</b>${prox ? ` (o primeiro vence em ${esc(fmtDate(prox))})` : ''}.`));
  }
  const ev = R.riscoEvasao(a, S.all('presencas').filter((p) => (a.turmaIds || []).includes(p.turmaId)), hoje);
  if (ev) out.push(alerta('warn', 'clock', `<b>Sem presença há ${plural(ev.dias, 'dia', 'dias')}.</b> Vale entrar em contato para saber se está tudo bem.`));
  if (a.status === 'ativo' && !a.termoAssinadoEm) out.push(alerta('warn', 'file', '<b>Termo de responsabilidade não assinado.</b>'));
  return out.join('');
}

function tabResumo(a, r, c) {
  const planoTxt = r.plano ? `${esc(r.plano.nome)}${!r.plano.aulasSemana && r.plano.tipo === 'mensal' && !/ilimitad/i.test(r.plano.nome) ? ' · aulas ilimitadas' : r.plano.aulasSemana && !String(r.plano.nome).includes(r.plano.aulasSemana + 'x') ? ` · ${r.plano.aulasSemana}x por semana` : ''}` : '<span class="muted">Sem plano</span>';
  const personalizado = a.valorPersonalizado !== undefined && a.valorPersonalizado !== '' && a.valorPersonalizado !== null;
  const abertasA = (c.mBy.get(a.id) || []).filter((m) => m.status === 'aberta').sort((x, y) => x.vencimento.localeCompare(y.vencimento));
  const prox = abertasA.find((m) => m.tipo === 'mensalidade') || abertasA[0];
  const turmas = r.turmas.length
    ? `<div class="list al-list">${r.turmas.map((t) => `<div class="li clickable" data-act="turma" data-id="${esc(t.id)}" role="button" tabindex="0"><div class="grow"><b>${esc(t.nome)}</b><div class="small muted">${esc(turmaTxt(t))}${t.nivel ? ' · ' + esc(t.nivel) : ''}</div></div>${icon('chevR', 16)}</div>`).join('')}</div>`
    : '<p class="muted small">Sem turma.</p>';
  const resp = a.responsavel?.nome
    ? `<dl class="kv al-kv"><dt>Responsável</dt><dd>${esc(a.responsavel.nome)}${a.responsavel.parentesco ? ` <span class="muted">(${esc(a.responsavel.parentesco)})</span>` : ''}</dd><dt>Telefone</dt><dd>${esc(fmtPhone(a.responsavel.telefone) || '—')}</dd>${a.responsavel.email ? `<dt>E-mail</dt><dd>${esc(a.responsavel.email)}</dd>` : ''}${a.responsavel.cpf ? `<dt>CPF</dt><dd>${esc(a.responsavel.cpf)}</dd>` : ''}</dl>` : '';
  return `${fichaAlertas(a, r, c)}
  <div class="grid g2 al-gap">
    <section class="card"><header class="card-h"><h3>Plano e cobrança</h3></header><div class="card-b"><dl class="kv al-kv">
      <dt>Plano</dt><dd>${planoTxt}</dd>
      <dt>Valor mensal</dt><dd><b>${money(r.valor)}</b>${personalizado ? ' <span class="pill pill-info">Valor personalizado</span>' : ''}</dd>
      <dt>Vencimento</dt><dd>${a.diaVencimento ? `Todo dia ${esc(a.diaVencimento)}` : '—'}</dd>
      <dt>Próxima cobrança</dt><dd>${prox ? `${esc(prox.descricao || 'Cobrança')} · ${money(R.calcDevido(prox).total)} · vence ${esc(fmtDate(prox.vencimento))}` : '<span class="muted">Nenhuma cobrança em aberto</span>'}</dd>
      <dt>Matrícula</dt><dd>${esc(fmtDate(a.matriculaEm))}</dd>
      <dt>Tempo de casa</dt><dd>${esc(tempoCasa(a.matriculaEm, a.status === 'cancelado' && a.canceladoEm ? a.canceladoEm : c.hoje))}</dd>
      <dt>Nível</dt><dd>${esc(a.nivel || '—')}</dd>
      <dt>Veio por</dt><dd>${esc(a.origem || '—')}</dd>
    </dl></div></section>
    <section class="card"><header class="card-h"><h3>Contato</h3></header><div class="card-b"><dl class="kv al-kv">
      <dt>Telefone</dt><dd>${esc(fmtPhone(a.telefone) || '—')}</dd>
      <dt>E-mail</dt><dd>${esc(a.email || '—')}</dd>
      <dt>Nascimento</dt><dd>${esc(fmtDate(a.nascimento))}${r.idade !== null ? ` (${esc(idadeTxt(r.idade))})` : ''}</dd>
      <dt>CPF</dt><dd>${esc(a.cpf || '—')}</dd>
    </dl>${resp ? `<hr class="al-hr">${resp}` : ''}</div></section>
    <section class="card"><header class="card-h"><h3>Turmas</h3></header><div class="card-b al-flush">${turmas}</div></section>
    <section class="card"><header class="card-h"><h3>Observações</h3></header><div class="card-b">${a.observacoes ? `<p class="al-pre">${esc(a.observacoes)}</p>` : '<p class="muted small">Nenhuma observação.</p>'}</div></section>
  </div>`;
}

function tabFinanceiro(a, r, c) {
  const ms = S.all('mensalidades').filter((m) => m.alunoId === a.id).sort((x, y) => String(y.vencimento).localeCompare(String(x.vencimento)));
  const emAberto = ms.filter((m) => m.status === 'aberta');
  const total = round2(sum(emAberto, (m) => R.calcDevido(m, c.hoje, c.cfg).total));
  const atrasadas = emAberto.filter((m) => R.statusMensalidade(m, c.hoje) === 'atrasada');
  const pago = sum(ms.filter((m) => m.status === 'paga'), (m) => m.valorPago);
  const linhas = ms.map((m) => {
    const st = R.statusMensalidade(m, c.hoje);
    const d = R.calcDevido(m, c.hoje, c.cfg);
    const devido = m.status === 'paga'
      ? `<b>${money(m.valorPago)}</b><small class="muted al-blk">pago em ${esc(fmtDate(m.pagoEm))}${m.forma ? ' · ' + esc(R.formaLabel(m.forma)) : ''}</small>`
      : m.status === 'aberta' ? `<b>${money(d.total)}</b>${d.multa || d.juros ? `<small class="muted al-blk">com multa e juros</small>` : d.desconto ? `<small class="muted al-blk">com desconto</small>` : ''}` : '<span class="muted">—</span>';
    let acoes = '';
    if (m.status === 'aberta') acoes = btn('Dar baixa', { act: 'baixa', data: { id: m.id }, kind: 'soft', small: true, ic: 'check' }) + btn('Cobrar', { act: 'cobrar', data: { id: m.id }, small: true, ic: 'whats', title: 'Mensagem de cobrança pelo WhatsApp' });
    else if (m.status === 'paga') acoes = btn('Recibo', { act: 'recibo', data: { id: m.id }, small: true, ic: 'receipt' });
    return `<tr><td><b>${esc(m.descricao || TIPO_COBRANCA[m.tipo] || 'Cobrança')}</b><small class="muted al-blk">${esc(TIPO_COBRANCA[m.tipo] || m.tipo)}${m.competencia ? ' · ' + esc(fmtMonth(m.competencia)) : ''}</small></td>
      <td class="nowrap">${esc(fmtDate(m.vencimento))}</td><td class="num">${money(m.valorBase)}</td><td class="num">${devido}</td>
      <td>${pill(R.STATUS_MENS_LABEL[st] || st, R.STATUS_MENS_KIND[st] || 'muted')}</td><td><div class="cell-actions">${acoes}</div></td></tr>`;
  }).join('');
  return `<div class="al-fin-top">
      <div class="al-fin-k"><span class="muted small">Total em aberto hoje</span><b class="${atrasadas.length ? 'danger-t' : ''}">${money(total)}</b></div>
      <div class="al-fin-k"><span class="muted small">Em atraso</span><b>${plural(atrasadas.length, 'cobrança', 'cobranças')}</b></div>
      <div class="al-fin-k"><span class="muted small">Total já pago</span><b>${money(pago)}</b></div>
      <div class="grow"></div>${btn('Nova cobrança', { act: 'novaCobranca', kind: 'primary', ic: 'plus', small: true })}
    </div>
    ${ms.length ? `<div class="scroll-x"><table class="tbl al-tbl2"><thead><tr><th>Cobrança</th><th>Vencimento</th><th class="num">Valor</th><th class="num">Devido hoje / pago</th><th>Situação</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>`
    : empty('Nenhuma cobrança ainda', 'As cobranças deste aluno aparecem aqui assim que forem geradas.', btn('Nova cobrança', { act: 'novaCobranca', kind: 'primary', ic: 'plus' }))}`;
}

function tabUniforme(a, r, c) {
  const pedidos = S.all('alunoItens').filter((p) => p.alunoId === a.id).sort((x, y) => String(y.data).localeCompare(String(x.data)));
  const mens = S.all('mensalidades').filter((m) => m.alunoId === a.id && m.tipo === 'uniforme');
  const linhas = pedidos.map((p) => {
    const itens = (p.itens || []).map((it) => `${esc(it.qtd || 1)}× ${esc(it.nome)}${it.tamanho ? ` (${esc(it.tamanho)})` : ''}`).join(', ') || '—';
    const pg = p.pagamento || {};
    const pgTxt = pg.forma === 'cortesia' ? 'Cortesia' : `${pg.forma === 'parcelado' ? `Parcelado em ${esc(pg.parcelas || 1)}x` : 'À vista'} · ${money(pg.valorTotal)}`;
    const abertas = mens.filter((m) => m.refId === p.id && m.status === 'aberta').length;
    return `<div class="li al-ped"><div class="grow"><div class="row-between"><b>Pedido de ${esc(fmtDate(p.data))}</b>${pill(PEDIDO_LABEL[p.status] || p.status, PEDIDO_KIND[p.status] || 'muted')}</div>
      <div class="small">${itens}</div>
      <div class="small muted">${pgTxt}${abertas ? ` · ${plural(abertas, 'parcela em aberto', 'parcelas em aberto')}` : ''}${p.status === 'entregue' && p.entregueEm ? ` · entregue em ${esc(fmtDate(p.entregueEm))}` : ''}${p.previsaoEntrega && p.status !== 'entregue' ? ` · previsão ${esc(fmtDate(p.previsaoEntrega))}` : ''}</div></div>
      <div class="al-ped-a">${btn('Ver pedido', { act: 'pedido', data: { id: p.id }, small: true })}${p.status === 'pronto' ? btn('Avisar que está pronto', { act: 'avisarUni', data: { id: p.id }, small: true, ic: 'whats', kind: 'soft' }) : ''}</div></div>`;
  }).join('');
  return `<div class="al-fin-top">
      <div class="al-fin-k"><span class="muted small">Situação</span><b>${pill(R.UNIFORME_LABEL[r.uni], R.UNIFORME_KIND[r.uni])}</b></div>
      <div class="al-fin-k"><span class="muted small">Camisa</span><b>${esc(a.tamanhoCamisa || '—')}</b></div>
      <div class="al-fin-k"><span class="muted small">Short</span><b>${esc(a.tamanhoShort || '—')}</b></div>
      <div class="grow"></div>${btn('Novo pedido de uniforme', { act: 'novoPedido', kind: 'primary', ic: 'plus', small: true })}
    </div>
    ${pedidos.length ? `<div class="card"><div class="list">${linhas}</div></div>` : empty('Sem pedidos de uniforme', 'Este aluno ainda não tem uniforme. A compra é opcional e nunca é exigida para a matrícula.', btn('Novo pedido de uniforme', { act: 'novoPedido', kind: 'primary', ic: 'plus' }))}`;
}

const PRES_LABEL = { presente: ['Presente', 'ok'], falta: ['Falta', 'danger'], 'falta-just': ['Falta justificada', 'warn'], reposicao: ['Reposição', 'info'] };
function tabPresenca(a, r, c) {
  const regs = [];
  for (const p of S.all('presencas')) {
    const pres = (p.presentes || []).includes(a.id);
    const fal = (p.faltas || []).find((f) => f.alunoId === a.id);
    const rep = (p.reposicoes || []).includes(a.id);
    if (!pres && !fal && !rep) continue;
    regs.push({ data: p.data, turmaId: p.turmaId, tipo: pres ? (rep ? 'reposicao' : 'presente') : fal ? (fal.justificada ? 'falta-just' : 'falta') : 'reposicao' });
  }
  regs.sort((x, y) => String(y.data).localeCompare(String(x.data)));
  const desde = addDays(c.hoje, -30);
  const rec = regs.filter((x) => x.data >= desde && x.data <= c.hoje);
  const pres30 = rec.filter((x) => x.tipo === 'presente' || x.tipo === 'reposicao').length;
  const falt30 = rec.filter((x) => x.tipo === 'falta' || x.tipo === 'falta-just').length;
  const total30 = pres30 + falt30;
  const freq = total30 ? Math.round((pres30 / total30) * 100) : null;
  const ult = regs.find((x) => x.tipo === 'presente' || x.tipo === 'reposicao');
  const cred = R.creditosValidos(a, c.hoje).length;
  const ult5 = regs.filter((x) => x.tipo === 'presente' || x.tipo === 'reposicao').slice(0, 5);
  const lista = regs.slice(0, 20).map((x) => {
    const t = c.turmaBy.get(x.turmaId);
    const [lb, kd] = PRES_LABEL[x.tipo];
    return `<div class="li"><div class="grow"><b>${esc(dowTxt(x.data))} ${esc(fmtDate(x.data))}</b><div class="small muted">${esc(t?.nome || 'Turma removida')}</div></div>${pill(lb, kd)}</div>`;
  }).join('');
  return `<div class="al-fin-top">
      <div class="al-fin-k"><span class="muted small">Frequência (30 dias)</span><b>${freq === null ? '—' : freq + '%'}</b>${freq === null ? '' : `<span class="small muted">${pres30} de ${total30} aulas</span>`}</div>
      <div class="al-fin-k"><span class="muted small">Última presença</span><b>${ult ? esc(fmtDate(ult.data)) : '—'}</b>${ult ? `<span class="small muted">há ${plural(Math.max(0, diffDays(c.hoje, ult.data)), 'dia', 'dias')}</span>` : ''}</div>
      <div class="al-fin-k"><span class="muted small">Créditos de reposição</span><b>${cred}</b></div>
    </div>
    ${freq !== null ? `<div class="al-freq">${bar(pres30, total30, freq >= 75 ? 'brand' : freq >= 50 ? 'warn' : 'danger')}</div>` : ''}
    ${ult5.length ? `<p class="small muted al-mb">Últimas presenças: ${ult5.map((x) => esc(fmtDM(x.data))).join(' · ')}</p>` : ''}
    ${regs.length ? `<div class="card"><div class="list">${lista}</div></div><p class="small muted al-mt">Mostrando as ${Math.min(20, regs.length)} aulas mais recentes com registro.</p>` : empty('Sem registros de presença', 'Quando a chamada for feita nas turmas, a presença e as faltas do aluno aparecem aqui.')}`;
}

function tabSaude(a, r, c) {
  const s = a.saude || {};
  const dias = s.atestadoValidade ? diffDays(s.atestadoValidade, c.hoje) : null;
  const sim = (x) => (x ? pill('Sim', 'ok') : pill('Não', 'muted'));
  const em = (d) => (d ? `${pill('Assinado', 'ok')} <span class="small muted">em ${esc(fmtDate(d))}</span>` : pill('Pendente', 'warn'));
  return `<div class="grid g2 al-gap">
    <section class="card"><header class="card-h"><h3>Atestado médico</h3><div class="card-a">${btn('Registrar atestado', { act: 'atestado', small: true })}</div></header><div class="card-b"><dl class="kv al-kv">
      <dt>Situação</dt><dd>${pill(R.ATESTADO_LABEL[r.at], AT_KIND[r.at])}</dd>
      <dt>Válido até</dt><dd>${s.atestadoValidade ? esc(fmtDate(s.atestadoValidade)) : '—'}${dias !== null ? ` <span class="muted small">(${dias < 0 ? 'venceu há ' + plural(-dias, 'dia', 'dias') : dias === 0 ? 'vence hoje' : 'faltam ' + plural(dias, 'dia', 'dias')})</span>` : ''}</dd>
      <dt>PAR-Q respondido</dt><dd>${sim(s.parq)}</dd>
      <dt>Restrições de saúde</dt><dd>${s.restricoes ? `<span class="al-pre">${esc(s.restricoes)}</span>` : '<span class="muted">Nenhuma informada</span>'}</dd>
    </dl></div></section>
    <section class="card"><header class="card-h"><h3>Termos e consentimentos</h3><div class="card-a">${btn('Editar', { act: 'editar', small: true, ic: 'edit' })}</div></header><div class="card-b"><dl class="kv al-kv">
      <dt>Termo de responsabilidade</dt><dd>${em(a.termoAssinadoEm)}</dd>
      <dt>Consentimento LGPD${r.menor ? ' (responsável)' : ''}</dt><dd>${em(a.lgpdConsentimentoEm)}</dd>
      <dt>Uso de imagem</dt><dd>${a.usoImagem ? pill('Autorizado', 'ok') : pill('Não autorizado', 'muted')}</dd>
      <dt>Contato de emergência</dt><dd>${s.contatoEmergencia?.nome || s.contatoEmergencia?.telefone ? `${esc(s.contatoEmergencia.nome || '')} ${s.contatoEmergencia.telefone ? '· ' + esc(fmtPhone(s.contatoEmergencia.telefone)) : ''}` : '<span class="muted">Não informado</span>'}</dd>
    </dl></div></section></div>`;
}

function tabHistorico(a, r, c) {
  const ev = [];
  const add = (data, ic, html, kind = '') => { if (data) ev.push({ data: String(data).slice(0, 10), ic, html, kind }); };
  add(a.matriculaEm, 'check', `<b>Matrícula</b>${a.status === 'experimental' ? ' (experimental)' : ''}`, 'ok');
  for (const h of a.historicoStatus || []) {
    if (h.tipo === 'trancamento') { add(h.desde, 'lock', `<b>Trancamento</b> até ${esc(fmtDate(h.ate))}`, 'warn'); add(h.reativadoEm, 'refresh', '<b>Matrícula reativada</b>', 'ok'); }
    if (h.tipo === 'cancelamento') { add(h.em, 'x', `<b>Matrícula cancelada</b>${h.motivo ? ' · ' + esc(h.motivo) : ''}`, 'danger'); add(h.reativadoEm, 'refresh', '<b>Matrícula reativada</b>', 'ok'); }
  }
  if (a.status === 'trancado') add(a.trancadoDesde, 'lock', `<b>Matrícula trancada</b>${a.trancadoAte ? ' até ' + esc(fmtDate(a.trancadoAte)) : ''}`, 'warn');
  if (a.status === 'cancelado') add(a.canceladoEm, 'x', `<b>Matrícula cancelada</b>${a.motivoCancelamento ? ' · ' + esc(a.motivoCancelamento) : ''}`, 'danger');
  for (const m of S.all('mensalidades')) {
    if (m.alunoId !== a.id) continue;
    if (m.status === 'paga') add(m.pagoEm, 'cash', `<b>Pagamento recebido</b> · ${esc(m.descricao || TIPO_COBRANCA[m.tipo])} · ${money(m.valorPago)}${m.forma ? ' · ' + esc(R.formaLabel(m.forma)) : ''}`, 'ok');
    if (m.status === 'cancelada') add(m.atualizadoEm, 'x', `<b>Cobrança cancelada</b> · ${esc(m.descricao || '')}`, '');
  }
  for (const p of S.all('alunoItens')) {
    if (p.alunoId !== a.id) continue;
    add(p.data, 'shirt', `<b>Pedido de uniforme</b> · ${(p.itens || []).map((it) => `${esc(it.qtd || 1)}× ${esc(it.nome)}`).join(', ')}`, '');
    if (p.entregueEm) add(p.entregueEm, 'box', `<b>Uniforme entregue</b> · ${(p.itens || []).map((it) => `${esc(it.nome)}${it.tamanho ? ' ' + esc(it.tamanho) : ''}`).join(', ')}`, 'ok');
  }
  for (const v of S.all('avisos')) {
    if (v.alunoId !== a.id) continue;
    const etapa = R.ETAPAS.find((e) => e.id === v.etapa)?.l || v.etapa || 'Aviso';
    add(v.data || v.em, 'whats', `<b>Aviso enviado</b> · ${esc(etapa)} · WhatsApp`, '');
  }
  for (const cr of a.creditos || []) { add(cr.geradoEm, 'swap', '<b>Crédito de reposição gerado</b>', ''); if (cr.usadoEm) add(cr.usadoEm, 'swap', '<b>Crédito de reposição usado</b>', ''); }
  add(a.criadoEm, 'user', '<b>Cadastro criado no sistema</b>', '');
  ev.sort((x, y) => y.data.localeCompare(x.data));
  if (!ev.length) return empty('Sem histórico ainda');
  return `<div class="al-tl">${ev.slice(0, 80).map((e) => `<div class="al-tl-i al-tl-${e.kind || 'n'}"><span class="al-tl-d">${icon(e.ic, 14)}</span><div><div class="small muted">${esc(fmtDate(e.data))}</div><div>${e.html}</div></div></div>`).join('')}</div>${ev.length > 80 ? '<p class="small muted al-mt">Mostrando os 80 eventos mais recentes.</p>' : ''}`;
}

function fichaHTML(a, tab) {
  const c = getCtx();
  const r = rowDe(a);
  const pg = R.pagador(a);
  const atrasadas = r.fin.qtd;
  const tabs = TABS.map((t) => ({ ...t, badge: t.id === 'financeiro' && atrasadas ? atrasadas : t.id === 'saude' && ['vencido', 'ausente'].includes(r.at) && a.status !== 'cancelado' ? '!' : '' }));
  const wa = waButton(pg.telefone, `Oi, ${primeiroNome(pg.nome)}! `, pg.responsavel ? `WhatsApp do responsável` : 'WhatsApp', { small: false });
  const items = [];
  const it = (act, label, ic, danger = false) => items.push(`<button type="button" class="al-mi${danger ? ' al-danger' : ''}" data-act="${act}">${icon(ic, 16)}<span>${esc(label)}</span></button>`);
  if (a.status === 'experimental') it('converter', 'Converter em aluno ativo', 'check');
  if (a.status === 'ativo') it('trancar', 'Trancar matrícula', 'lock');
  if (a.status === 'trancado' || a.status === 'cancelado') it('reativar', 'Reativar matrícula', 'refresh');
  it('atestado', 'Registrar atestado', 'file');
  it('novaCobranca', 'Nova cobrança', 'cash');
  it('novoPedido', 'Novo pedido de uniforme', 'shirt');
  if (a.status !== 'cancelado') it('cancelar', 'Cancelar matrícula', 'x', true);
  it('excluir', 'Excluir aluno', 'trash', true);
  const body = tab === 'financeiro' ? tabFinanceiro(a, r, c) : tab === 'uniforme' ? tabUniforme(a, r, c) : tab === 'presenca' ? tabPresenca(a, r, c)
    : tab === 'saude' ? tabSaude(a, r, c) : tab === 'historico' ? tabHistorico(a, r, c) : tabResumo(a, r, c);
  return `<div class="al-fh">
      ${avatar(a.nome || '?', 56)}
      <div class="grow al-fh-t"><h2 class="al-fname">${esc(a.nome || '(sem nome)')}</h2>
        <div class="muted small">${esc(idadeTxt(r.idade))}${r.menor ? ' · menor de idade' : ''}${a.telefone ? ' · ' + esc(fmtPhone(a.telefone)) : ''}${a.email ? ' · ' + esc(a.email) : ''}</div>
        <div class="al-fh-p">${pill(R.statusAlunoLabel(a.status), STATUS_KIND[a.status] || 'muted')}${pillsFin(r)}${a.status === 'cancelado' ? '' : pill(R.UNIFORME_LABEL[r.uni], R.UNIFORME_KIND[r.uni])}${a.status === 'cancelado' ? '' : pill(R.ATESTADO_LABEL[r.at], AT_KIND[r.at])}</div>
      </div>
      <div class="al-fh-a">${wa}${btn('Editar', { act: 'editar', ic: 'edit' })}${a.status === 'experimental' ? btn('Converter em ativo', { act: 'converter', kind: 'primary', ic: 'check' }) : ''}
        <details class="al-more-d"><summary class="btn btn-ghost" aria-label="Mais ações">Mais ações ${icon('chevD', 14)}</summary><div class="al-menu">${items.join('')}</div></details></div>
    </div>
    ${tabsHTML(tabs, tab)}
    <div class="al-tabbody">${body}</div>`;
}

function abrirFicha(id, aba = 'resumo') {
  if (!S.get('alunos', id)) { toast('Aluno não encontrado', 'danger'); return null; }
  let tab = TABS.some((t) => t.id === aba) ? aba : 'resumo';
  let unsub = null;
  const m = modal({ title: 'Ficha do aluno', size: 'xl', body: '', actions: [{ label: 'Fechar', kind: 'ghost' }], onClose: () => { unsub?.(); } });
  const body = m.el.querySelector('.modal-b');
  const desenhar = () => {
    const a = S.get('alunos', id);
    if (!a) { m.close(); return; }
    const top = body.scrollTop;
    try { body.innerHTML = fichaHTML(a, tab); }
    catch (e) { console.error(e); body.innerHTML = `<div class="alert alert-danger">${icon('alert', 16)}<span>Não foi possível montar a ficha: ${esc(e?.message || e)}</span></div>`; }
    body.scrollTop = top;
  };
  desenhar();
  unsub = S.subscribe(desenhar);
  m.el.addEventListener('click', (e) => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { tab = tb.dataset.tab; desenhar(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || !body.contains(el)) return;
    const act = el.dataset.act, did = el.dataset.id;
    el.closest('details')?.removeAttribute('open');
    if (act === 'editar') nav.open('editarAluno', id);
    else if (act === 'trancar') acaoTrancar(id);
    else if (act === 'reativar') acaoReativar(id);
    else if (act === 'cancelar') acaoCancelar(id);
    else if (act === 'converter') acaoConverter(id);
    else if (act === 'excluir') acaoExcluir(id).then(() => { if (!S.get('alunos', id)) m.close(); });
    else if (act === 'atestado') acaoAtestado(id);
    else if (act === 'baixa') nav.open('baixaMensalidade', did);
    else if (act === 'recibo') nav.open('recibo', did);
    else if (act === 'cobrar') nav.open('cobrarWhats', did);
    else if (act === 'novaCobranca') nav.open('novaCobranca', id);
    else if (act === 'novoPedido') nav.open('pedidoUniforme', id);
    else if (act === 'pedido') nav.open('pedido', did);
    else if (act === 'avisarUni') nav.open('avisarUniforme', did);
    else if (act === 'turma') nav.open('turma', did);
  });
  m.el.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
  });
  return m;
}

/* ======================================================================
   Aberturas (nav) e view
   ====================================================================== */
nav.register('aluno', (id, aba) => abrirFicha(id, aba));
nav.register('novoAluno', (prefill) => abrirForm(null, prefill || {}));
nav.register('editarAluno', (id) => abrirForm(id));

function desenhar(root) {
  const c = getCtx();
  root.innerHTML = telaHTML(c);
}

export const view = {
  id: 'alunos', label: 'Alunos', icon: 'users', group: 'Alunos',
  badge: () => 0,
  render(root) {
    desenhar(root);
    if (bound.has(root)) return;
    bound.add(root);
    const atualizaRes = () => { const r = root.querySelector('#al-res'); if (r) r.innerHTML = resultadoHTML(getCtx()); };
    root.addEventListener('input', debounce((e) => {
      if (e.target?.id !== 'al-q') return;
      F.q = e.target.value; limit = 100; atualizaRes();
    }, 120));
    root.addEventListener('change', (e) => {
      const k = e.target?.dataset?.f;
      if (!k) return;
      F[k] = e.target.value; limit = 100; desenhar(root);
      root.querySelector(`[data-f="${k}"]`)?.focus();
    });
    on(root, 'click', 'tr[data-id]', (e, el) => nav.open('aluno', el.dataset.id));
    on(root, 'click', '[data-act="novo"]', () => nav.open('novoAluno'));
    on(root, 'click', '[data-act="csv"]', () => exportarCSV());
    on(root, 'click', '[data-act="filtros"]', () => { showFilters = !(showFilters || F.turma || F.nivel || F.plano || F.fin || F.uni || F.at); desenhar(root); });
    on(root, 'click', '[data-act="chip"]', (e, el) => { const k = el.dataset.k; quick.has(k) ? quick.delete(k) : quick.add(k); limit = 100; desenhar(root); });
    on(root, 'click', '[data-act="limpar"]', () => { resetFiltros(); desenhar(root); });
    on(root, 'click', '[data-act="mais"]', () => { limit += 100; atualizaRes(); });
    on(root, 'click', '[data-act="kpi"]', (e, el) => {
      const k = el.dataset.k;
      resetFiltros();
      if (['ativo', 'experimental', 'trancado', 'cancelado'].includes(k)) F.status = k;
      else if (k === 'semUni') { F.status = 'ativo'; quick.add('semUni'); }
      else if (k === 'atestado') quick.add('atVenc');
      desenhar(root);
    });
  },
};

export const css = `
.al-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-bottom: 16px; }
.al-kpibtn { all: unset; display: block; cursor: pointer; border-radius: var(--r); min-width: 0; box-sizing: border-box; }
.al-kpibtn:hover .kpi { background: var(--surface-2); }
.al-kpibtn:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
.al-kpibtn .kpi { height: 100%; text-align: left; }
.al-toolbar { align-items: flex-end; }
.al-search input[type=text] { padding-left: 34px; }
.al-sel { display: flex; flex-direction: column; gap: 2px; }
.al-sel select { min-width: 150px; max-width: 100%; }
.al-filters { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); padding: 10px 12px; }
.al-chips { margin-bottom: 12px; }
.al-count { display: flex; align-items: center; gap: 10px; margin: 2px 0 8px; min-height: 28px; flex-wrap: wrap; }
.al-who-t { min-width: 0; max-width: 190px; }
.al-who-t small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.al-name { max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
.al-plano { display: block; font-weight: 600; max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.al-tbl td { white-space: nowrap; padding: 9px 10px; }
.al-tbl th { padding: 9px 10px; }
.al-tbl td:nth-child(2) { max-width: 135px; overflow: hidden; text-overflow: ellipsis; }
.al-sub-m { display: none !important; }
.al-resp-l { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.al-more { margin-top: 12px; }
.al-form [hidden], .al-resp[hidden] { display: none !important; }
.al-resp { border-top: 1px solid var(--line); padding-top: 8px; }
.al-resp .form-sec { border-top: 0; margin-top: 0; }
.al-idade { min-height: 1em; }
.al-turmas { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
.al-turma { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--line); flex-wrap: wrap; min-height: 44px; }
.al-turma:last-child { border-bottom: 0; }
.al-turma .check { flex: 1; min-width: 200px; }
.al-turma-t { display: flex; flex-direction: column; min-width: 0; }
.al-turma-t small { font-size: 12.5px; }
.al-lotada { background: var(--surface-2); }
.al-turma-b { display: flex; gap: 6px; flex-wrap: wrap; }
.al-turma-b .chip { min-height: 32px; }
.al-ck { align-items: flex-start; padding: 8px 0; }
.al-ck .al-blk, .al-blk { display: block; }
.al-mb { margin-bottom: 10px; } .al-mt { margin-top: 10px; }
.al-hr { border: 0; border-top: 1px solid var(--line); margin: 12px 0; }
.al-pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.al-fh { display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 14px; }
.al-fh-t { min-width: 220px; }
.al-fname { font-size: 26px; overflow-wrap: anywhere; }
.al-fh-p { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.al-fh-a { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; position: relative; }
.al-more-d { position: relative; }
.al-more-d summary { list-style: none; cursor: pointer; }
.al-more-d summary::-webkit-details-marker { display: none; }
.al-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 5; background: var(--surface); border: 1px solid var(--line-2); border-radius: 10px; box-shadow: var(--shadow); min-width: 240px; padding: 4px; display: flex; flex-direction: column; }
.al-mi { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border: 0; background: none; color: var(--ink); font: 500 14.5px var(--f-body); text-align: left; border-radius: 7px; cursor: pointer; min-height: 38px; }
.al-mi:hover { background: var(--surface-2); }
.al-danger { color: var(--danger); }
.al-tabbody > .alert { margin-bottom: 8px; }
.al-gap { margin-top: 12px; }
.al-kv { margin: 0; }
.al-kv dd { overflow-wrap: anywhere; }
.al-flush { padding: 4px 0 0; }
.al-list .li { padding: 10px 16px; }
.al-fin-top { display: flex; gap: 22px; align-items: flex-end; flex-wrap: wrap; margin-bottom: 14px; }
.al-fin-k { display: flex; flex-direction: column; min-width: 0; }
.al-fin-k b { font: 600 24px/1.15 var(--f-display); font-variant-numeric: tabular-nums; }
.al-fin-k .pill { font-size: 13px; }
.al-tbl2 td { vertical-align: middle; }
.al-tbl2 td small { font-size: 12.5px; }
.al-freq { margin-bottom: 10px; max-width: 420px; }
.al-ped { align-items: flex-start; flex-wrap: wrap; }
.al-ped-a { display: flex; gap: 6px; flex-wrap: wrap; }
.al-tl { display: flex; flex-direction: column; }
.al-tl-i { display: flex; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
.al-tl-i:last-child { border-bottom: 0; }
.al-tl-d { width: 28px; height: 28px; border-radius: 50%; background: var(--surface-2); border: 1px solid var(--line-2); display: grid; place-items: center; flex: none; color: var(--muted); }
.al-tl-ok .al-tl-d { background: var(--ok-soft); color: var(--ok); border-color: transparent; }
.al-tl-warn .al-tl-d { background: var(--warn-soft); color: var(--warn); border-color: transparent; }
.al-tl-danger .al-tl-d { background: var(--danger-soft); color: var(--danger); border-color: transparent; }
@media (max-width: 700px) {
  .al-hide-m { display: none !important; }
  .al-tbl thead { display: none; }
  .al-tbl, .al-tbl tbody { display: block; }
  .al-tbl tr { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding: 10px 12px; border-bottom: 1px solid var(--line); }
  .al-tbl tr:last-child { border-bottom: 0; }
  .al-tbl td { display: block; padding: 0; border: 0; }
  .al-tbl td.al-c-nome { flex: 1 1 100%; margin-bottom: 4px; }
  .al-sub-m { display: block !important; }
  .al-name, .al-resp-l, .al-who-t { max-width: calc(100vw - 110px); }
  .al-sel { flex: 1 1 45%; }
  .al-sel select { width: 100%; min-width: 0; }
  .al-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .al-fh-a { width: 100%; }
  .al-menu { left: 0; right: auto; }
  .al-fname { font-size: 22px; }
  .al-turma .check { min-width: 0; flex: 1 1 100%; }
  .al-fin-top { gap: 14px; }
}
`;
