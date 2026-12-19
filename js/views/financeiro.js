// Financeiro: quanto entrou, quanto saiu, quanto sobrou, o que ainda vem e se o caixa fecha.
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, fmtDate, fmtDM, norm, debounce, today, addDays, addMonths, monthKey, dueDate, fmtMonth, fmtMonthShort,
  round2, sum, groupBy, uid, daysInMonth, dow, DIAS_CURTO, diffDays,
} from '../util.js';
import {
  icon, pageHead, kpi, pill, empty, btn, on, formModal, confirmBox, toast, modal, section, tabsHTML, segmented, bar,
  copyText, exportCSV, bindMoneyInputs, hasOpenModal,
} from '../ui.js';
import * as R from '../rules.js';

// ------------------------------------------------------------------ estado do módulo
let ym = monthKey(today());
let tab = 'geral';
let curRoot = null;
const F = {
  fluxo: { tipo: 'todos', grupo: '', forma: '' },
  desp: { status: 'todas', cat: '', q: '', vista: 'lista', dia: '' },
  rec: { status: 'todas', origem: '' },
  proj: { dias: 60, perda: 0, estimar: true },
  cf: { data: '', valor: '' },
};
const bound = new WeakSet();

const TABS = [
  { id: 'geral', label: 'Visão geral' }, { id: 'fluxo', label: 'Fluxo de caixa' }, { id: 'despesas', label: 'Despesas' },
  { id: 'receitas', label: 'Receitas avulsas' }, { id: 'projecao', label: 'Projeção' }, { id: 'resultado', label: 'Resultado (DRE)' },
  { id: 'fechamento', label: 'Fechamento' },
];
const GRUPOS_ORIGEM = [
  ['mensalidades', R.ORIGEM_LABEL.mensalidades], ['uniformes', R.ORIGEM_LABEL.uniformes], ['quadra', R.ORIGEM_LABEL.quadra],
  ['torneio', R.ORIGEM_LABEL.torneio], ['loja', 'Loja e outros'],
];
const grupoOrigem = (o) => (['mensalidades', 'uniformes', 'quadra', 'torneio'].includes(o) ? o : 'loja');
const TIPOS_RECEITA = [
  { v: 'loja', l: 'Loja e bar', origem: 'loja' }, { v: 'dayuse', l: 'Day use', origem: 'outros' }, { v: 'patrocinio', l: 'Patrocínio', origem: 'outros' },
  { v: 'aula', l: 'Aula avulsa', origem: 'outros' }, { v: 'outros', l: 'Outros', origem: 'outros' },
];
const FIXAS_PADRAO = /alug|energia|luz|internet|professor|salari|impost|taxa|contab|seguro|limpeza|agua/;

// ------------------------------------------------------------------ utilidades
const ctx = () => ({
  mensalidades: S.all('mensalidades'), lancamentos: S.all('lancamentos'), alunos: S.all('alunos'), planos: S.all('planos'),
  presencas: S.all('presencas'), professores: S.all('professores'), reservas: S.all('reservas'), inscricoes: S.all('inscricoes'), torneios: S.all('torneios'),
});
const mapBy = (arr) => new Map(arr.map((x) => [x.id, x]));
const dec1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
function compact(v, withR = true) {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  let t;
  if (a >= 999500) t = `${dec1.format(a / 1e6)} mi`;
  else if (a >= 1000) t = `${dec1.format(a / 1e3)} mil`;
  else t = String(Math.round(a));
  return s + (withR ? 'R$ ' : '') + t;
}
const kshort = (v) => (v >= 1000 ? `${dec1.format(v / 1000)}k` : String(Math.round(v)));
const txt = (s) => String(s).replace(/\u00a0/g, ' ');
const numCsv = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const dataRef = (l) => l.vencimento || l.pagoEm || '';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const toastErr = (e) => { console.error(e); toast(e?.message || 'Não foi possível salvar. Tente de novo.', 'danger'); };

function totaisMes(m, c) {
  const ent = R.entradasDoMes(m, c), sai = R.saidasDoMes(m, c);
  const e = round2(sum(ent, (x) => x.valor)), s = round2(sum(sai, (x) => x.valor));
  return { ent, sai, e, s, r: round2(e - s) };
}
function porOrigem(ent) {
  const o = Object.fromEntries(GRUPOS_ORIGEM.map(([k]) => [k, 0]));
  for (const x of ent) o[grupoOrigem(x.origem)] += x.valor;
  for (const k in o) o[k] = round2(o[k]);
  return o;
}
function categoriaDe(s, lMap) { return (lMap.get(s.refId)?.categoria || '').trim() || 'Sem categoria'; }
function porCategoria(sai, lMap) {
  const m = new Map();
  for (const s of sai) { const k = categoriaDe(s, lMap); m.set(k, (m.get(k) || 0) + s.valor); }
  return [...m].map(([cat, valor]) => ({ cat, valor: round2(valor) })).sort((a, b) => b.valor - a.valor);
}
const margemPct = (t) => (t.e > 0 ? (t.r / t.e) * 100 : null);

function variacao(cur, prev, boaSubindo = true) {
  if (!prev && !cur) return `<span class="muted">sem variação</span>`;
  if (!prev) return `<span class="muted">sem base no mês anterior</span>`;
  const p = ((cur - prev) / Math.abs(prev)) * 100;
  if (Math.abs(p) < 0.05) return `<span class="muted">igual ao mês anterior</span>`;
  const sobe = p > 0, bom = sobe === boaSubindo;
  return `<span class="${bom ? 'ok-t' : 'warn-t'}">${sobe ? '▲' : '▼'} ${esc(dec1.format(Math.abs(p)))}% <span class="muted">vs. mês anterior</span></span>`;
}

// saldo do sistema (ancorado no saldo informado pelo gestor)
function movimentosCaixa() {
  const out = [];
  for (const m of S.all('mensalidades')) if (m.status === 'paga' && m.pagoEm) out.push({ data: m.pagoEm, v: Number(m.valorPago) || 0 });
  for (const l of S.all('lancamentos')) if (l.status === 'pago' && l.pagoEm) out.push({ data: l.pagoEm, v: (l.tipo === 'receita' ? 1 : -1) * (Number(l.valor) || 0) });
  return out;
}
const temSaldoBase = (cfg = S.config()) => cfg.saldoInicial !== undefined && cfg.saldoInicial !== '' && cfg.saldoInicial !== null && Number.isFinite(Number(cfg.saldoInicial));
function saldoEm(alvo, cfg = S.config(), mov = movimentosCaixa()) {
  if (!temSaldoBase(cfg)) return null;
  const base = Number(cfg.saldoInicial), ref = cfg.saldoInicialEm || today();
  let s = base;
  if (alvo >= ref) for (const x of mov) { if (x.data > ref && x.data <= alvo) s += x.v; }
  else for (const x of mov) { if (x.data > alvo && x.data <= ref) s -= x.v; }
  return round2(s);
}

function fixasSet(cats) {
  const cfg = S.config();
  const set = new Set();
  const salvo = Array.isArray(cfg.categoriasFixas) ? new Set(cfg.categoriasFixas) : null;
  for (const c of cats) { if (salvo ? salvo.has(c) : FIXAS_PADRAO.test(norm(c))) set.add(c); }
  return set;
}

// ------------------------------------------------------------------ badge
const despesasVencidas = (hoje = today()) => S.all('lancamentos').filter((l) => l.tipo === 'despesa' && l.status === 'previsto' && l.vencimento && l.vencimento < hoje);

// ------------------------------------------------------------------ gráficos SVG
function niceScale(min, max, n = 4) {
  if (max <= min) max = min + 1;
  const raw = (max - min) / n, mag = 10 ** Math.floor(Math.log10(raw)), nr = raw / mag;
  const step = (nr <= 1 ? 1 : nr <= 2 ? 2 : nr <= 2.5 ? 2.5 : nr <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return { lo, hi, ticks };
}
const f1 = (n) => Math.round(n * 10) / 10;

function chartMeses(serie, W) {
  const H = 280, narrow = W < 560;
  const ml = 64, mr = 10, mt = narrow ? 60 : 30, mb = 48;
  const pw = W - ml - mr, ph = H - mt - mb;
  const maxV = Math.max(0, ...serie.flatMap((x) => [x.e, x.s, x.r])), minV = Math.min(0, ...serie.map((x) => x.r));
  const sc = niceScale(minV, maxV, 4);
  const y = (v) => mt + ph - ((v - sc.lo) / (sc.hi - sc.lo)) * ph;
  const gw = pw / serie.length, bw = Math.min(30, gw * 0.34);
  let g = '';
  for (const t of sc.ticks) {
    g += `<line class="${t === 0 ? 'z' : 'g'}" x1="${ml}" x2="${W - mr}" y1="${f1(y(t))}" y2="${f1(y(t))}"/><text class="t-muted" x="${ml - 7}" y="${f1(y(t) + 4)}" text-anchor="end">${esc(compact(t))}</text>`;
  }
  let bars = '', pts = [];
  serie.forEach((d, i) => {
    const cx = ml + gw * i + gw / 2, sel = i === serie.length - 1;
    if (sel) bars += `<rect class="fin-sel" x="${f1(ml + gw * i)}" y="${mt}" width="${f1(gw)}" height="${ph}" rx="6"/>`;
    const lab = (v, x, cls) => {
      if (!v) return '';
      const yt = y(v) - 4;
      return narrow
        ? `<text class="lbl ${cls}" x="${f1(x)}" y="${f1(yt)}" transform="rotate(-90 ${f1(x)} ${f1(yt)})" text-anchor="start" dominant-baseline="central">${esc(compact(v))}</text>`
        : `<text class="lbl ${cls}" x="${f1(x)}" y="${f1(yt)}" text-anchor="middle">${esc(compact(v))}</text>`;
    };
    const x1 = cx - bw - 1.5, x2 = cx + 1.5;
    const yz = y(0);
    bars += `<rect class="fin-b-in" x="${f1(x1)}" y="${f1(y(d.e))}" width="${f1(bw)}" height="${f1(Math.max(0, yz - y(d.e)))}" rx="3"><title>${esc(fmtMonthShort(d.m))}: entradas ${esc(money(d.e))}</title></rect>`;
    bars += `<rect class="fin-b-out" x="${f1(x2)}" y="${f1(y(d.s))}" width="${f1(bw)}" height="${f1(Math.max(0, yz - y(d.s)))}" rx="3"><title>${esc(fmtMonthShort(d.m))}: saídas ${esc(money(d.s))}</title></rect>`;
    bars += lab(d.e, x1 + bw / 2, 'l-in') + lab(d.s, x2 + bw / 2, 'l-out');
    bars += `<text class="${sel ? 'strong' : 't-muted'}" x="${f1(cx)}" y="${H - 27}" text-anchor="middle">${esc(fmtMonthShort(d.m))}</text>`;
    pts.push([cx, y(d.r), d]);
  });
  const line = `<polyline class="fin-line" points="${pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ')}"/>`;
  const dots = pts.map((p) => `<circle class="fin-dot" cx="${f1(p[0])}" cy="${f1(p[1])}" r="4.5"><title>${esc(fmtMonthShort(p[2].m))}: resultado ${esc(money(p[2].r))}</title></circle>`).join('');
  const lastLab = `<text class="t-muted" x="${ml - 7}" y="${H - 9}" text-anchor="end">Resultado</text>` + pts.map((p) => `<text class="lbl l-res" x="${f1(p[0])}" y="${H - 9}" text-anchor="middle">${esc(compact(p[2].r, false))}</text>`).join('');
  const aria = `Entradas, saídas e resultado dos últimos ${serie.length} meses. ` + serie.map((d) => `${fmtMonthShort(d.m)}: entradas ${money(d.e)}, saídas ${money(d.s)}, resultado ${money(d.r)}`).join('; ');
  return `<svg class="fin-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${g}${bars}${line}${dots}${lastLab}</svg>`;
}

function chartProjecao(proj, W) {
  const dias = proj.dias, n = dias.length;
  const H = 270, ml = 64, mr = 16, mt = 24, mb = 30;
  const pw = W - ml - mr, ph = H - mt - mb;
  const vals = dias.map((d) => d.saldo);
  const sc = niceScale(Math.min(0, ...vals), Math.max(0, ...vals), 4);
  const x = (i) => ml + (n > 1 ? (i / (n - 1)) * pw : 0);
  const y = (v) => mt + ph - ((v - sc.lo) / (sc.hi - sc.lo)) * ph;
  const y0 = y(0);
  let g = '';
  for (const t of sc.ticks) g += `<line class="${t === 0 ? 'z' : 'g'}" x1="${ml}" x2="${W - mr}" y1="${f1(y(t))}" y2="${f1(y(t))}"/><text class="t-muted" x="${ml - 7}" y="${f1(y(t) + 4)}" text-anchor="end">${esc(compact(t))}</text>`;
  const step = n - 1 <= 30 ? 5 : n - 1 <= 60 ? 10 : 15;
  const stepX = W < 520 ? step * 2 : step;
  for (let i = 0; i < n; i += stepX) g += `<text class="t-muted" x="${f1(x(i))}" y="${H - 9}" text-anchor="middle">${i === 0 ? 'hoje' : esc(fmtDM(dias[i].data))}</text>`;
  const pts = dias.map((d, i) => `${f1(x(i))},${f1(y(d.saldo))}`);
  const area = `M${f1(x(0))},${f1(y0)} L${pts.join(' L')} L${f1(x(n - 1))},${f1(y0)} Z`;
  const defs = `<defs><clipPath id="fin-cp-pos"><rect x="${ml}" y="${mt}" width="${pw}" height="${Math.max(0, f1(y0 - mt))}"/></clipPath><clipPath id="fin-cp-neg"><rect x="${ml}" y="${f1(y0)}" width="${pw}" height="${Math.max(0, f1(mt + ph - y0))}"/></clipPath></defs>`;
  const shapes = `<path d="${area}" class="fin-ar-pos" clip-path="url(#fin-cp-pos)"/><path d="${area}" class="fin-ar-neg" clip-path="url(#fin-cp-neg)"/>
    <polyline points="${pts.join(' ')}" class="fin-ln-pos" clip-path="url(#fin-cp-pos)"/><polyline points="${pts.join(' ')}" class="fin-ln-neg" clip-path="url(#fin-cp-neg)"/>`;
  let marks = '';
  const fim = dias[n - 1];
  marks += `<circle class="fin-dot" cx="${f1(x(n - 1))}" cy="${f1(y(fim.saldo))}" r="4.5"><title>${esc(fmtDate(fim.data))}: ${esc(money(fim.saldo))}</title></circle>`;
  marks += `<text class="lbl" x="${f1(x(n - 1))}" y="${f1(y(fim.saldo) + (fim.saldo >= 0 ? -10 : 18))}" text-anchor="end">${esc(compact(fim.saldo))}</text>`;
  if (proj.primeiroNeg) {
    const i = dias.findIndex((d) => d.data === proj.primeiroNeg.data);
    marks += `<line class="fin-neg-l" x1="${f1(x(i))}" x2="${f1(x(i))}" y1="${mt}" y2="${mt + ph}"/><text class="lbl l-neg" x="${f1(x(i) + (i > n * 0.6 ? -5 : 5))}" y="${mt + 11}" text-anchor="${i > n * 0.6 ? 'end' : 'start'}">negativo em ${esc(fmtDM(proj.primeiroNeg.data))}</text>`;
  }
  if (proj.min && proj.min.i > 0 && proj.min.i < n - 1) {
    marks += `<circle class="fin-dot fin-dot-min" cx="${f1(x(proj.min.i))}" cy="${f1(y(proj.min.valor))}" r="4.5"><title>Menor saldo: ${esc(money(proj.min.valor))} em ${esc(fmtDate(proj.min.data))}</title></circle><text class="lbl" x="${f1(x(proj.min.i))}" y="${f1(y(proj.min.valor) + 18)}" text-anchor="middle">menor: ${esc(compact(proj.min.valor))}</text>`;
  }
  const aria = `Saldo de caixa projetado para os próximos ${n - 1} dias. Saldo hoje ${money(vals[0])}, no fim ${money(fim.saldo)}, menor saldo ${money(proj.min.valor)}.`;
  return `<svg class="fin-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${defs}${g}${shapes}${marks}</svg>`;
}

// ------------------------------------------------------------------ CSS do módulo
export const css = `
.fin-month { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:14px; }
.fin-month-l { font:600 24px var(--f-display); min-width:176px; text-align:center; }
.fin-month input[type=month] { width:auto; }
.fin-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.fin-kpis { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin-bottom:16px; }
@media (min-width:1500px) { .fin-kpis { grid-template-columns:repeat(6,minmax(0,1fr)); } }
@media (max-width:560px) { .fin-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; } }
.fin-kpis .kpi-val { font-size:26px; overflow-wrap:anywhere; }
.fin-kpis .kpi-val.fin-sm { font-size:21px; }
@media (max-width:560px) { .fin-kpis .kpi-val { font-size:22px; } .fin-kpis .kpi-val.fin-sm { font-size:18px; } .fin-kpis .kpi { padding:11px 12px; } }
.fin-svg { width:100%; height:auto; display:block; }
.fin-svg text { font-family:var(--f-body); fill:var(--ink-2); font-size:11px; }
.fin-svg text.t-muted { fill:var(--muted); }
.fin-svg text.strong { fill:var(--ink); font-weight:600; }
.fin-svg text.lbl { font-size:10.5px; font-weight:600; fill:var(--ink); paint-order:stroke; stroke:var(--surface); stroke-width:3px; stroke-linejoin:round; }
.fin-svg text.l-res { fill:var(--info); }
.fin-svg text.l-neg { fill:var(--danger); }
.fin-svg .g { stroke:var(--line); stroke-width:1; }
.fin-svg .z { stroke:var(--line-2); stroke-width:1.5; }
.fin-b-in { fill:var(--brand); } .fin-b-out { fill:var(--sun); }
.fin-sel { fill:var(--surface-2); }
.fin-line { fill:none; stroke:var(--info); stroke-width:2.5; stroke-linejoin:round; }
.fin-dot { fill:var(--info); stroke:var(--surface); stroke-width:2; }
.fin-dot-min { fill:var(--danger); }
.fin-ar-pos { fill:var(--brand-soft); } .fin-ar-neg { fill:var(--danger-soft); }
.fin-ln-pos { fill:none; stroke:var(--brand); stroke-width:2.5; stroke-linejoin:round; }
.fin-ln-neg { fill:none; stroke:var(--danger); stroke-width:2.5; stroke-linejoin:round; }
.fin-neg-l { stroke:var(--danger); stroke-width:1.5; stroke-dasharray:4 3; }
.fin-legend { display:flex; gap:14px; flex-wrap:wrap; font-size:13px; color:var(--ink-2); margin-bottom:6px; }
.fin-legend i { display:inline-block; width:12px; height:12px; border-radius:3px; margin-right:6px; vertical-align:-2px; }
.fin-legend i.ln { height:3px; border-radius:2px; vertical-align:3px; width:16px; }
.fin-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 12px; margin-bottom:12px; }
.fin-row .bar { grid-column:1 / -1; }
.fin-row b { font-weight:600; }
.fin-tools { display:flex; gap:10px; align-items:flex-end; flex-wrap:wrap; margin-bottom:14px; }
.fin-fl { display:flex; flex-direction:column; gap:3px; font-size:12.5px; color:var(--muted); min-width:0; }
.fin-fl select, .fin-fl input { width:auto; min-width:140px; max-width:100%; color:var(--ink); }
.fin-fl input[type=range] { padding:0; min-width:180px; accent-color:var(--brand); min-height:36px; }
.fin-day td { background:var(--surface-2); font-weight:600; border-bottom:1px solid var(--line-2) !important; }
.fin-day .small { font-weight:400; }
.fin-cut { text-decoration:line-through; color:var(--muted); }
.fin-cal { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:4px; margin-bottom:14px; }
.fin-cal-h { font-size:12px; color:var(--muted); text-align:center; font-weight:600; }
.fin-cal button { min-height:54px; border:1px solid var(--line); background:var(--surface); border-radius:8px; padding:3px 2px; display:flex; flex-direction:column; align-items:center; justify-content:space-between; cursor:pointer; color:var(--ink); font:500 13px var(--f-body); }
.fin-cal button:hover { background:var(--surface-2); }
.fin-cal button.on { outline:2px solid var(--brand); }
.fin-cal button small { font-size:10.5px; font-weight:600; border-radius:6px; padding:0 4px; }
.fin-cal .c-late small { background:var(--danger-soft); color:var(--danger); }
.fin-cal .c-open small { background:var(--sun-soft); color:var(--warn); }
.fin-cal .c-paid small { background:var(--ok-soft); color:var(--ok); }
.fin-cal .c-today { border-color:var(--brand); }
.fin-cal .fin-void { border:0; background:none; min-height:0; }
.fin-sum { display:flex; gap:18px; flex-wrap:wrap; font-size:14px; margin-bottom:10px; }
.fin-sum b { font-weight:600; }
.fin-check { display:flex; gap:10px; padding:10px 0; border-bottom:1px solid var(--line); align-items:flex-start; }
.fin-check:last-child { border-bottom:0; }
.fin-check .ic { margin-top:2px; }
.fin-dre td, .fin-dre th { padding:8px 12px; }
.fin-dre .sub td { background:var(--surface-2); font-weight:600; }
.fin-dre .tot td { font-weight:700; border-top:2px solid var(--line-2); }
.fin-tight td, .fin-tight th { padding:8px 8px; }
.fin-tight td:first-child, .fin-tight th:first-child { padding-left:2px; }
.fin-gr { display:flex; justify-content:space-between; gap:10px; padding:3px 0; font-size:13px; }
.fin-gr span { min-width:0; }
.fin-gr b { white-space:nowrap; }
.card-flush .fin-tools, .card-flush .fin-sum { padding-left:14px; padding-right:14px; }
.card-flush .fin-sum { padding-left:0 !important; }
.fin-mo { display:none; }
@media (max-width:640px) { .fin-hm { display:none; } .fin-mo { display:block; } }
.fin-sumtxt { width:100%; font-family:ui-monospace,Menlo,monospace; font-size:13px; }
.fin-mini .kpi-val { font-size:24px; overflow-wrap:anywhere; }
@media (max-width:560px) { .fin-mini .kpi-val { font-size:19px; } }
.fin-mini { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin-bottom:14px; }
@media (max-width:900px) { .fin-mini { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.fin-btnrow { display:flex; gap:6px; flex-wrap:wrap; }
.fin-quick { display:grid; grid-template-columns:140px minmax(160px,1fr) minmax(140px,1fr) 140px auto; gap:10px; align-items:end; }
@media (max-width:900px) { .fin-quick { grid-template-columns:repeat(2,minmax(0,1fr)); } .fin-quick .fin-qb { grid-column:1 / -1; } }
`;

// ------------------------------------------------------------------ pedaços de HTML
const origemNome = (k) => (k === 'loja' ? 'Loja e outros' : R.ORIGEM_LABEL[k] || k);

function barraLinha(label, valor, total, max, kind, extra = '') {
  const p = total ? Math.round((valor / total) * 100) : 0;
  return `<div class="fin-row"><div>${label}${extra}</div><div class="num"><b>${esc(money(valor))}</b> <span class="muted small">${p}%</span></div>${bar(valor, max, kind)}</div>`;
}

function statusLanc(l, hoje = today()) {
  const rec = l.tipo === 'receita';
  if (l.status === 'cancelado') return pill('Cancelada', 'muted');
  if (l.status === 'pago') return pill(`${rec ? 'Recebida' : 'Paga'}${l.pagoEm ? ' em ' + fmtDM(l.pagoEm) : ''}`, 'ok');
  if (l.vencimento && l.vencimento < hoje) return pill(`${rec ? 'Atrasada' : 'Vencida'} há ${diffDays(hoje, l.vencimento)} d`, 'danger');
  if (l.vencimento === hoje) return pill('Vence hoje', 'warn');
  return pill(rec ? 'A receber' : 'A pagar', 'info');
}
const recTag = (l) => (l.recorrenciaId ? ` <span class="pill pill-muted" title="Lançamento repetido todo mês">${l.parcela && l.parcelas ? `${l.parcela}/${l.parcelas}` : 'Recorrente'}</span>` : '');

// ------------------------------------------------------------------ render principal
export const view = {
  id: 'financeiro', label: 'Financeiro', icon: 'chart', group: 'Dinheiro',
  badge: () => despesasVencidas().length,
  render(root) {
    curRoot = root;
    consumeParams();
    if (!bound.has(root)) bind(root);
    const c = ctx();
    const T = totaisMes(ym, c), P = totaisMes(addMonths(ym, -1), c);
    const prev = R.previstoDoMes(ym, c);
    const saldoPrev = round2(T.r + prev.aReceber - prev.aPagar);
    const W = clamp(root.clientWidth - 34, 300, 960);
    const venc = despesasVencidas();
    const kp = (o) => kpi({ ...o, value: esc(money(o.raw)) }).replace('class="kpi-val"', `class="kpi-val${money(o.raw).length > 11 ? ' fin-sm' : ''}"`);
    const kpis = `<div class="fin-kpis" aria-label="Resumo do mês">
      ${kp({ label: 'Entradas', raw: T.e, kind: 'ok', icon: 'download', sub: variacao(T.e, P.e, true) })}
      ${kp({ label: 'Saídas', raw: T.s, kind: 'warn', icon: 'upload', sub: variacao(T.s, P.s, false) })}
      ${kp({ label: 'Resultado do mês', raw: T.r, kind: T.r >= 0 ? 'brand' : 'danger', icon: 'chart', sub: T.r < 0 ? '<span class="danger-t">gastou mais do que recebeu</span>' : variacao(T.r, P.r, true) })}
      ${kp({ label: 'A receber', raw: prev.aReceber, kind: 'info', icon: 'clock', sub: 'em aberto com vencimento no mês' })}
      ${kp({ label: 'A pagar', raw: prev.aPagar, kind: prev.aPagar ? 'warn' : '', icon: 'receipt', sub: 'despesas previstas no mês' })}
      ${kp({ label: 'Saldo previsto', raw: saldoPrev, kind: saldoPrev >= 0 ? 'ok' : 'danger', icon: 'cash', sub: 'resultado + a receber − a pagar' })}
    </div>`;
    const abas = TABS.map((t) => ({ ...t, badge: t.id === 'despesas' && venc.length ? venc.length : 0 }));
    let body = '';
    if (tab === 'geral') body = viewGeral(c, T, P, W);
    else if (tab === 'fluxo') body = viewFluxo(c, T);
    else if (tab === 'despesas') body = viewDespesas(c);
    else if (tab === 'receitas') body = viewReceitas(c);
    else if (tab === 'projecao') body = viewProjecao(c, W);
    else if (tab === 'resultado') body = viewDRE(c, T, P);
    else body = viewFechamento(c, T, P);
    root.innerHTML = `<div class="fin">
      ${pageHead('Financeiro', 'Quanto entrou, quanto saiu, quanto sobrou e o que ainda vem pela frente.',
        btn('Nova despesa', { act: 'nova-despesa', kind: 'primary', ic: 'plus' }) + btn('Nova receita', { act: 'nova-receita', ic: 'plus' }) + btn('Fechar o mês', { act: 'fechar', ic: 'checkSquare' }))}
      <div class="fin-month">
        ${btn('', { act: 'mes-ant', ic: 'chevL', title: 'Mês anterior' }).replace('<button', '<button aria-label="Mês anterior"')}
        <div class="fin-month-l" aria-live="polite">${esc(cap(fmtMonth(ym)))}</div>
        ${btn('', { act: 'mes-prox', ic: 'chevR', title: 'Próximo mês' }).replace('<button', '<button aria-label="Próximo mês"')}
        <label class="fin-fl"><span class="fin-sr">Ir para o mês</span><input type="month" id="fin-mes" value="${esc(ym)}" aria-label="Ir para o mês"></label>
        ${ym !== monthKey(today()) ? btn('Mês atual', { act: 'mes-hoje', small: true }) : ''}
      </div>
      ${kpis}
      ${tabsHTML(abas, tab)}
      <div id="fin-body">${body}</div>
    </div>`;
  },
};

function consumeParams() {
  const p = nav.params;
  if (!p || (!p.tab && !p.mes)) return;
  if (p.tab && TABS.some((t) => t.id === p.tab)) tab = p.tab;
  if (p.mes && /^\d{4}-\d{2}$/.test(p.mes)) ym = p.mes;
  if (p.filtro && tab === 'despesas') F.desp.status = p.filtro;
  delete p.tab; delete p.mes; delete p.filtro;
}
const redraw = () => { if (curRoot) view.render(curRoot); };

// ------------------------------------------------------------------ VISÃO GERAL
function viewGeral(c, T, P, W) {
  const lMap = mapBy(c.lancamentos);
  const meses = Array.from({ length: 6 }, (_, i) => addMonths(ym, i - 5));
  const serie = meses.map((m) => { const t = m === ym ? T : totaisMes(m, c); return { m, e: t.e, s: t.s, r: t.r }; });
  const temDados = serie.some((x) => x.e || x.s);
  const venc = despesasVencidas();
  const alerta = venc.length ? `<div class="alert alert-danger" role="alert">${icon('alert', 18)}<div><b>${venc.length} ${venc.length === 1 ? 'despesa vencida' : 'despesas vencidas'}</b> sem pagamento, somando ${esc(money(sum(venc, (l) => l.valor)))}. <button type="button" class="btn btn-link" data-act="ver-vencidas">Ver despesas vencidas</button></div></div>` : '';
  const tabela = `<details class="small" style="margin-top:8px"><summary style="cursor:pointer">Ver os valores em tabela</summary><div class="scroll-x"><table class="tbl"><thead><tr><th>Mês</th><th class="num">Entradas</th><th class="num">Saídas</th><th class="num">Resultado</th></tr></thead><tbody>${serie.map((d) => `<tr><td>${esc(cap(fmtMonth(d.m)))}</td><td class="num">${esc(money(d.e))}</td><td class="num">${esc(money(d.s))}</td><td class="num ${d.r < 0 ? 'danger-t' : ''}">${esc(money(d.r))}</td></tr>`).join('')}</tbody></table></div></details>`;
  const grafico = temDados
    ? `<div class="fin-legend"><span><i style="background:var(--brand)"></i>Entradas</span><span><i style="background:var(--sun)"></i>Saídas</span><span><i class="ln" style="background:var(--info)"></i>Resultado (entradas − saídas)</span></div>${chartMeses(serie, W)}<p class="muted small">Valores em reais (R$); "mil" = milhares. O mês escolhido é o último, destacado.</p>${tabela}`
    : empty('Ainda não há movimento nestes 6 meses', 'Quando uma mensalidade for paga ou uma despesa for lançada como paga, o gráfico aparece aqui.', btn('Lançar uma despesa', { act: 'nova-despesa', kind: 'primary', ic: 'plus' }));

  const po = porOrigem(T.ent), poP = porOrigem(P.ent);
  const maxO = Math.max(0, ...Object.values(po));
  const origens = T.e
    ? GRUPOS_ORIGEM.map(([k, l]) => barraLinha(esc(l), po[k], T.e, maxO, 'brand', ` <span class="small">${variacao(po[k], poP[k], true)}</span>`)).join('')
    : empty('Nada entrou neste mês', 'As entradas aparecem aqui quando mensalidades, uniformes, quadras ou torneios forem pagos.');
  const compraUni = round2(sum(T.sai.filter((s) => norm(categoriaDe(s, lMap)).includes('uniforme')), (s) => s.valor));
  const notaUni = compraUni > 0 ? `<p class="small muted">Uniformes: entrou ${esc(money(po.uniformes))} e foram gastos ${esc(money(compraUni))} em compras, sobra de <b class="${po.uniformes - compraUni < 0 ? 'danger-t' : ''}">${esc(money(po.uniformes - compraUni))}</b>.</p>` : '';

  const cats = porCategoria(T.sai, lMap), maxC = Math.max(0, ...cats.map((x) => x.valor));
  const despesas = cats.length
    ? cats.map((x) => barraLinha(esc(x.cat), x.valor, T.s, maxC, 'warn')).join('')
    : empty('Nenhuma despesa paga neste mês', 'Lance uma despesa e marque como paga para ver para onde o dinheiro foi.');

  const mg = margemPct(T), mgP = margemPct(P);
  const linha = (nome, a, b, boa) => `<tr><td>${esc(nome)}</td><td class="num">${esc(money(a))}</td><td class="num">${esc(money(b))}</td><td>${variacao(a, b, boa).replace(/ <span class="muted">vs\. mês anterior<\/span>/, '')}</td></tr>`;
  const comp = `<div class="scroll-x"><table class="tbl"><thead><tr><th>Indicador</th><th class="num">${esc(fmtMonthShort(ym))}</th><th class="num">${esc(fmtMonthShort(addMonths(ym, -1)))}</th><th>Variação</th></tr></thead><tbody>
    ${linha('Entradas', T.e, P.e, true)}${linha('Saídas', T.s, P.s, false)}${linha('Resultado', T.r, P.r, true)}
    <tr><td>Margem (resultado ÷ entradas)</td><td class="num">${mg === null ? '—' : esc(dec1.format(mg)) + '%'}</td><td class="num">${mgP === null ? '—' : esc(dec1.format(mgP)) + '%'}</td><td>${mg !== null && mgP !== null ? `<span class="${mg >= mgP ? 'ok-t' : 'warn-t'}">${mg >= mgP ? '▲' : '▼'} ${esc(dec1.format(Math.abs(mg - mgP)))} p.p.</span>` : '<span class="muted">—</span>'}</td></tr>
  </tbody></table></div>`;
  return `<div class="stack">${alerta}
    ${section('Entradas × saídas dos últimos 6 meses', grafico)}
    <div class="grid g2">
      ${section('De onde veio o dinheiro', origens + notaUni)}
      ${section('Para onde o dinheiro foi', despesas)}
    </div>
    ${section('Comparativo com o mês anterior', comp)}
  </div>`;
}

// ------------------------------------------------------------------ FLUXO DE CAIXA
function linkOrigem(l) {
  if (!l) return null;
  if (l.id.startsWith('lt_')) { const i = S.get('inscricoes', l.refId || l.id.slice(3)) || S.get('inscricoes', l.id.slice(3)); return i ? { nome: 'torneio', id: i.torneioId } : null; }
  if (l.id.startsWith('lqm_')) return { nome: 'reserva', id: l.refId || l.id.slice(4, -8) };
  if (l.id.startsWith('lq_')) return { nome: 'reserva', id: l.refId || l.id.slice(3) };
  if (l.origem === 'torneio' && l.refId) { const i = S.get('inscricoes', l.refId); return { nome: 'torneio', id: i?.torneioId || l.refId }; }
  if (l.origem === 'quadra' && l.refId) return { nome: 'reserva', id: l.refId };
  return null;
}
function fluxoLinhas(c, ymSel) {
  const lMap = mapBy(c.lancamentos), mMap = mapBy(c.mensalidades), aMap = mapBy(c.alunos);
  const rows = [];
  for (const e of R.entradasDoMes(ymSel, c)) {
    const isM = !!e.alunoId && mMap.has(e.refId);
    const l = isM ? null : lMap.get(e.refId);
    const aluno = isM ? aMap.get(e.alunoId) : null;
    rows.push({
      kind: 'in', data: e.data, valor: e.valor, forma: e.forma || l?.forma || '', alunoId: isM ? e.alunoId : '',
      desc: isM ? `${aluno?.nome || 'Aluno removido'} · ${e.desc || 'Cobrança'}` : (e.desc || 'Receita'),
      grupoKey: 'o:' + e.origem, grupo: origemNome(grupoOrigem(e.origem) === 'loja' && e.origem !== 'loja' ? (l?.categoria || 'outros') : e.origem) || '', link: l ? linkOrigem(l) : null,
    });
  }
  for (const s of R.saidasDoMes(ymSel, c)) {
    const l = lMap.get(s.refId); const cat = categoriaDe(s, lMap);
    rows.push({ kind: 'out', data: s.data, valor: s.valor, forma: l?.forma || '', desc: s.desc + (s.fornecedor ? ` · ${s.fornecedor}` : ''), grupoKey: 'c:' + cat, grupo: cat, alunoId: '', link: null });
  }
  rows.sort((a, b) => a.data.localeCompare(b.data) || (a.kind === b.kind ? 0 : a.kind === 'in' ? -1 : 1));
  return rows;
}
function totaisPorForma(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = r.forma || '';
    const o = m.get(k) || { e: 0, s: 0 };
    if (r.kind === 'in') o.e += r.valor; else o.s += r.valor;
    m.set(k, o);
  }
  return [...m].map(([forma, o]) => ({ forma, e: round2(o.e), s: round2(o.s), liq: round2(o.e - o.s) })).sort((a, b) => (b.e + b.s) - (a.e + a.s));
}
const formaNome = (f) => (f ? R.formaLabel(f) : 'Não informada');

function viewFluxo(c, T) {
  const todas = fluxoLinhas(c, ym);
  const fl = F.fluxo;
  if (fl.grupo && !todas.some((r) => r.grupoKey === fl.grupo)) fl.grupo = '';
  if (fl.forma !== '' && fl.forma !== '__' && !todas.some((r) => r.forma === fl.forma)) fl.forma = '';
  const rows = todas.filter((r) => (fl.tipo === 'todos' || (fl.tipo === 'in') === (r.kind === 'in')) && (!fl.grupo || r.grupoKey === fl.grupo) && (!fl.forma || (fl.forma === '__' ? !r.forma : r.forma === fl.forma)));
  const filtrado = rows.length !== todas.length;
  const gOrig = [...new Map(todas.filter((r) => r.kind === 'in').map((r) => [r.grupoKey, r.grupo])).entries()];
  const gCat = [...new Map(todas.filter((r) => r.kind === 'out').map((r) => [r.grupoKey, r.grupo])).entries()];
  const formas = [...new Set(todas.map((r) => r.forma))];
  const sel = (v, cur) => (v === cur ? ' selected' : '');
  const tools = `<div class="fin-tools">
    ${segmented([{ id: 'todos', label: 'Tudo' }, { id: 'in', label: 'Entradas' }, { id: 'out', label: 'Saídas' }], fl.tipo, 'ftipo')}
    <label class="fin-fl">Origem ou categoria<select data-f="fluxo-grupo" aria-label="Filtrar por origem ou categoria"><option value="">Todas</option>
      ${gOrig.length ? `<optgroup label="Entradas">${gOrig.map(([k, l]) => `<option value="${esc(k)}"${sel(k, fl.grupo)}>${esc(l)}</option>`).join('')}</optgroup>` : ''}
      ${gCat.length ? `<optgroup label="Saídas">${gCat.map(([k, l]) => `<option value="${esc(k)}"${sel(k, fl.grupo)}>${esc(l)}</option>`).join('')}</optgroup>` : ''}</select></label>
    <label class="fin-fl">Forma de pagamento<select data-f="fluxo-forma" aria-label="Filtrar por forma de pagamento"><option value="">Todas</option>
      ${formas.map((f) => `<option value="${esc(f || '__')}"${sel(f || '__', fl.forma)}>${esc(formaNome(f))}</option>`).join('')}</select></label>
    <div class="grow"></div>${btn('Exportar movimentos (CSV)', { act: 'exp-mov', ic: 'download', small: true })}
  </div>`;
  let lista;
  if (!todas.length) lista = empty('Nenhum dinheiro entrou ou saiu neste mês', 'Aqui aparecem mensalidades pagas, receitas recebidas e despesas pagas, dia a dia.');
  else if (!rows.length) lista = empty('Nada com este filtro', 'Troque os filtros para ver os movimentos.', btn('Limpar filtros', { act: 'limpar-fluxo', kind: 'primary' }));
  else {
    const dias = groupBy(rows, (r) => r.data);
    let acc = 0, html = '';
    for (const d of Object.keys(dias).sort()) {
      const it = dias[d];
      const liq = round2(sum(it, (r) => (r.kind === 'in' ? r.valor : -r.valor)));
      acc = round2(acc + liq);
      const wd = DIAS_CURTO[dow(d)];
      html += `<tr class="fin-day"><td colspan="3">${esc(wd)}, ${esc(fmtDate(d))}</td><td class="num small" colspan="2">no dia ${esc(money(liq))}</td><td class="num ${acc < 0 ? 'danger-t' : ''}" title="Acumulado do mês até o fim deste dia">${esc(money(acc))}</td></tr>`;
      for (const r of it) {
        const nome = r.alunoId
          ? `<button type="button" class="btn btn-link" style="padding:0;text-align:left;white-space:normal" data-act="abrir-aluno" data-id="${esc(r.alunoId)}">${esc(r.desc)}</button>`
          : r.link ? `${esc(r.desc)} <button type="button" class="btn btn-link btn-sm" data-act="abrir-origem" data-nome="${esc(r.link.nome)}" data-id="${esc(r.link.id)}">ver origem</button>` : esc(r.desc);
        html += `<tr><td></td><td>${nome}</td><td>${esc(r.grupo)}</td><td>${esc(formaNome(r.forma))}</td><td class="num ${r.kind === 'in' ? 'ok-t' : ''}">${r.kind === 'in' ? '+ ' + esc(money(r.valor)) : ''}${r.kind === 'out' ? '<span class="warn-t">− ' + esc(money(r.valor)) + '</span>' : ''}</td><td></td></tr>`;
      }
    }
    lista = `<div class="scroll-x"><table class="tbl"><thead><tr><th></th><th>Descrição</th><th>Origem / categoria</th><th>Forma</th><th class="num">Valor</th><th class="num">Acumulado</th></tr></thead><tbody>${html}</tbody></table></div>
      <p class="small muted" style="padding:10px 14px 0">Total do período${filtrado ? ' (com filtro)' : ''}: entradas ${esc(money(sum(rows.filter((r) => r.kind === 'in'), (r) => r.valor)))}, saídas ${esc(money(sum(rows.filter((r) => r.kind === 'out'), (r) => r.valor)))}. O acumulado soma o que entrou e saiu desde o dia 1${filtrado ? ', só com os itens filtrados' : ''}.</p>`;
  }

  const formasTot = totaisPorForma(todas);
  const tForma = formasTot.length ? `<div class="scroll-x"><table class="tbl fin-tight"><thead><tr><th>Forma</th><th class="num">Entrou</th><th class="num">Saiu</th><th class="num">Líquido</th></tr></thead><tbody>
    ${formasTot.map((f) => `<tr><td>${esc(formaNome(f.forma))}</td><td class="num">${esc(money(f.e))}</td><td class="num">${esc(money(f.s))}</td><td class="num ${f.liq < 0 ? 'danger-t' : ''}">${esc(money(f.liq))}</td></tr>`).join('')}
    <tr class="fin-dre tot"><td>Total</td><td class="num">${esc(money(T.e))}</td><td class="num">${esc(money(T.s))}</td><td class="num">${esc(money(T.r))}</td></tr></tbody></table></div><p class="small muted" style="margin-top:8px">Use para conferir com o extrato: o Pix do sistema deve bater com o Pix que caiu na conta.</p>`
    : `<p class="muted">Sem movimento neste mês.</p>`;

  return `<div class="stack">
    ${section('Entradas e saídas, dia a dia', tools + lista, '', 'card-flush')}
    <div class="grid g2">
      ${section('Total por forma de pagamento', tForma)}
      ${section('Conferir com o banco', conferirHTML())}
    </div>
  </div>`;
}

function conferirHTML() {
  const cfg = S.config();
  const hoje = today();
  const dataPad = F.cf.data || (monthKey(hoje) === ym ? hoje : dueDate(ym, 31));
  const base = temSaldoBase(cfg);
  return `<div class="stack-sm">
    <p class="muted small">Olhe o saldo do extrato do banco em um dia, digite aqui e veja se o sistema chega no mesmo valor.</p>
    <div class="fin-tools" style="margin:0">
      <label class="fin-fl">Dia do extrato<input type="date" id="fin-cf-data" value="${esc(dataPad)}"></label>
      <label class="fin-fl">Saldo no extrato (R$)<input type="text" inputmode="decimal" data-money id="fin-cf-valor" value="${esc(F.cf.valor)}" placeholder="0,00"></label>
      ${btn('Conferir', { act: 'conferir', kind: 'primary' })}
    </div>
    <div id="fin-cf-res">${conferirResultado()}</div>
    <p class="small muted">${base ? `Base do sistema: ${esc(money(cfg.saldoInicial))} informado em ${esc(fmtDate(cfg.saldoInicialEm || hoje))}. Entradas e saídas pagas depois disso são somadas.` : 'Ainda não há saldo base. Ao conferir, você pode usar o saldo do extrato como ponto de partida.'}</p>
  </div>`;
}
function conferirResultado() {
  if (!F.cf.data || F.cf.valor === '') return '';
  const cfg = S.config();
  const ext = parseMoney(F.cf.valor);
  const sis = saldoEm(F.cf.data, cfg);
  const usar = btn('Usar o saldo do extrato como base', { act: 'cf-base', small: true });
  if (sis === null) return `<div class="alert alert-info">${icon('info', 18)}<div>O sistema ainda não tem um saldo base para comparar. ${usar}</div></div>`;
  const dif = round2(ext - sis);
  if (Math.abs(dif) < 0.005) return `<div class="alert alert-ok">${icon('check', 18)}<div><b>Bateu certinho.</b> Em ${esc(fmtDate(F.cf.data))} o sistema calcula ${esc(money(sis))}, igual ao extrato.</div></div>`;
  const msg = dif > 0
    ? `O banco tem ${esc(money(dif))} a mais. Pode haver dinheiro recebido que não foi lançado, ou despesa marcada como paga que ainda não saiu.`
    : `O banco tem ${esc(money(-dif))} a menos. Pode haver pagamento lançado que não caiu na conta, ou despesa paga que não foi lançada.`;
  return `<div class="alert alert-warn">${icon('alert', 18)}<div><b>Diferença de ${esc(money(dif))}</b> (extrato ${esc(money(ext))} − sistema ${esc(money(sis))}).<br>${msg}<br>${usar}</div></div>`;
}
function parseMoney(v) { const s = String(v ?? '').trim().replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return Number.isFinite(n) ? n : 0; }

// ------------------------------------------------------------------ DESPESAS
function listaDespesasMes(c) {
  return c.lancamentos.filter((l) => l.tipo === 'despesa' && dataRef(l) && monthKey(dataRef(l)) === ym);
}
function despFiltradas(c) {
  const d = F.desp, hoje = today(), q = norm(d.q);
  return listaDespesasMes(c).filter((l) => {
    if (d.status === 'pagas' && l.status !== 'pago') return false;
    if (d.status === 'apagar' && l.status !== 'previsto') return false;
    if (d.status === 'vencidas' && !(l.status === 'previsto' && l.vencimento < hoje)) return false;
    if (d.cat && ((l.categoria || '').trim() || '__') !== d.cat) return false;
    if (d.dia && l.vencimento !== d.dia) return false;
    if (q && !norm(`${l.descricao} ${l.fornecedor || ''} ${l.categoria || ''} ${l.obs || ''}`).includes(q)) return false;
    return true;
  }).sort((a, b) => dataRef(a).localeCompare(dataRef(b)) || String(a.descricao).localeCompare(String(b.descricao), 'pt-BR'));
}
function despesasResultado(c) {
  const list = despFiltradas(c), hoje = today();
  const ativos = list.filter((l) => l.status !== 'cancelado');
  const tot = round2(sum(ativos, (l) => l.valor)), pagas = round2(sum(ativos.filter((l) => l.status === 'pago'), (l) => l.valor));
  const aPagar = round2(sum(ativos.filter((l) => l.status === 'previsto'), (l) => l.valor));
  const venc = ativos.filter((l) => l.status === 'previsto' && l.vencimento < hoje);
  if (!list.length) {
    const algum = listaDespesasMes(c).length > 0;
    return empty(algum ? 'Nenhuma despesa com este filtro' : `Nenhuma despesa em ${fmtMonth(ym)}`, algum ? 'Limpe os filtros para ver todas.' : 'Lance a primeira despesa do mês: aluguel, energia, areia, bolas.',
      algum ? btn('Limpar filtros', { act: 'limpar-desp', kind: 'primary' }) : btn('Nova despesa', { act: 'nova-despesa', kind: 'primary', ic: 'plus' }));
  }
  const resumo = `<div class="fin-sum" style="padding:0 14px"><span>Total: <b>${esc(money(tot))}</b></span><span>Pago: <b class="ok-t">${esc(money(pagas))}</b></span><span>A pagar: <b>${esc(money(aPagar))}</b></span>${venc.length ? `<span class="danger-t">Vencidas: <b>${venc.length}</b> (${esc(money(sum(venc, (l) => l.valor)))})</span>` : ''}</div>`;
  const rows = list.map((l) => {
    const cut = l.status === 'cancelado';
    const acao = l.status === 'previsto' ? btn('Pagar', { act: 'pagar', kind: 'soft', small: true, data: { id: l.id }, ic: 'check' })
      : l.status === 'pago' ? btn('Desfazer', { act: 'desfazer', small: true, data: { id: l.id } }) : '';
    return `<tr${l.status === 'previsto' && l.vencimento < hoje ? ' style="background:var(--danger-soft)"' : ''}>
      <td class="nowrap">${esc(fmtDM(dataRef(l)))}</td>
      <td><div class="${cut ? 'fin-cut' : ''}"><b>${esc(l.descricao || 'Sem descrição')}</b>${recTag(l)}</div>${l.fornecedor ? `<div class="small muted">${esc(l.fornecedor)}</div>` : ''}<div class="small muted fin-mo">${l.categoria ? esc(l.categoria) : 'Sem categoria'}</div></td>
      <td class="fin-hm">${l.categoria ? esc(l.categoria) : '<span class="muted">Sem categoria</span>'}</td>
      <td class="num ${cut ? 'fin-cut' : ''}">${esc(money(l.valor))}</td>
      <td>${statusLanc(l, hoje)}</td>
      <td><div class="cell-actions">${acao}
        ${btn('', { act: 'editar-lanc', ic: 'edit', small: true, data: { id: l.id }, title: 'Editar' }).replace('<button', '<button aria-label="Editar"')}
        ${btn('', { act: 'duplicar', ic: 'copy', small: true, data: { id: l.id }, title: 'Duplicar' }).replace('<button', '<button aria-label="Duplicar"')}
        ${btn('', { act: 'excluir-lanc', ic: 'trash', small: true, data: { id: l.id }, title: 'Excluir' }).replace('<button', '<button aria-label="Excluir"')}</div></td></tr>`;
  }).join('');
  return `${resumo}<div class="scroll-x"><table class="tbl"><thead><tr><th>Vence</th><th>Descrição</th><th class="fin-hm">Categoria</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function calendarioHTML(c) {
  const hoje = today();
  const list = listaDespesasMes(c).filter((l) => l.status !== 'cancelado' && l.vencimento);
  const dias = groupBy(list, (l) => l.vencimento);
  const first = `${ym}-01`, lead = dow(first), n = daysInMonth(ym);
  let h = DIAS_CURTO.map((d) => `<div class="fin-cal-h">${d}</div>`).join('') + '<div class="fin-void"></div>'.repeat(lead);
  for (let d = 1; d <= n; d++) {
    const key = `${ym}-${String(d).padStart(2, '0')}`, it = dias[key] || [];
    const tot = round2(sum(it, (l) => l.valor));
    const late = it.some((l) => l.status === 'previsto' && l.vencimento < hoje), open = it.some((l) => l.status === 'previsto');
    const cls = !it.length ? '' : late ? 'c-late' : open ? 'c-open' : 'c-paid';
    h += `<button type="button" class="${cls}${F.desp.dia === key ? ' on' : ''}${key === hoje ? ' c-today' : ''}" data-act="dia" data-dia="${key}" aria-label="Dia ${d}${it.length ? `: ${it.length} despesa(s), ${money(tot)}` : ': sem despesas'}"><span>${d}</span>${it.length ? `<small>${esc(kshort(tot))}</small>` : '<small>&nbsp;</small>'}</button>`;
  }
  return `<div class="fin-cal">${h}</div><div class="fin-legend"><span><i style="background:var(--danger-soft);border:1px solid var(--danger)"></i>Vencida</span><span><i style="background:var(--sun-soft);border:1px solid var(--sun)"></i>A pagar</span><span><i style="background:var(--ok-soft);border:1px solid var(--ok)"></i>Paga</span><span class="muted">Toque em um dia para ver só as contas dele.</span></div>`;
}
function viewDespesas(c) {
  const d = F.desp;
  const cfg = S.config();
  const cats = [...new Set([...(cfg.categoriasDespesa || []), ...c.lancamentos.filter((l) => l.tipo === 'despesa' && l.categoria).map((l) => l.categoria)])];
  const catOpts = `<option value="">Todas as categorias</option>${cats.map((x) => `<option value="${esc(x)}"${x === d.cat ? ' selected' : ''}>${esc(x)}</option>`).join('')}<option value="__"${d.cat === '__' ? ' selected' : ''}>Sem categoria</option>`;
  const quick = `<form class="fin-quick" data-form="quick" novalidate>
    <label class="fin-fl">Valor (R$)<input type="text" inputmode="decimal" data-money id="fin-qv" placeholder="0,00" required></label>
    <label class="fin-fl">Categoria<select id="fin-qc"><option value="">Sem categoria</option>${cats.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}</select></label>
    <label class="fin-fl">O que foi (opcional)<input type="text" id="fin-qd" placeholder="Ex.: 2 bolas"></label>
    <label class="fin-fl">Forma<select id="fin-qf">${R.FORMAS.map((f) => `<option value="${f.v}">${esc(f.l)}</option>`).join('')}</select></label>
    <div class="fin-qb">${btn('Lançar como paga hoje', { kind: 'primary', ic: 'check', type: 'submit' })}</div></form>`;
  const tools = `<div class="fin-tools">
    ${segmented([{ id: 'todas', label: 'Todas' }, { id: 'apagar', label: 'A pagar' }, { id: 'vencidas', label: 'Vencidas' }, { id: 'pagas', label: 'Pagas' }], d.status, 'dstatus')}
    <label class="fin-fl">Categoria<select data-f="desp-cat" aria-label="Filtrar por categoria">${catOpts}</select></label>
    <label class="fin-fl">Buscar<input type="text" id="fin-dq" value="${esc(d.q)}" placeholder="Descrição ou fornecedor" aria-label="Buscar despesa" style="min-width:200px"></label>
    ${segmented([{ id: 'lista', label: 'Lista' }, { id: 'calendario', label: 'Calendário' }], d.vista, 'dvista')}
    <div class="grow"></div>${btn('Exportar CSV', { act: 'exp-desp', ic: 'download', small: true })}</div>`;
  const outros = despesasVencidas().filter((l) => monthKey(l.vencimento) !== ym);
  const aviso = outros.length ? `<div class="alert alert-danger" style="margin-bottom:12px">${icon('alert', 18)}<div>Há ${outros.length} ${outros.length === 1 ? 'despesa vencida' : 'despesas vencidas'} em outros meses (${esc(money(sum(outros, (l) => l.valor)))}). <button type="button" class="btn btn-link" data-act="ver-vencidas">Ver todas</button></div></div>` : '';
  const dia = d.dia ? `<div class="chips" style="margin-bottom:10px"><button type="button" class="chip on" data-act="dia" data-dia="${esc(d.dia)}">Dia ${esc(fmtDate(d.dia))} ✕</button></div>` : '';
  return `<div class="stack">
    ${section('Lançamento rápido', quick)}
    ${section(`Despesas de ${fmtMonth(ym)}`, aviso + tools + (d.vista === 'calendario' ? calendarioHTML(c) : '') + dia + `<div id="fin-desp-res">${despesasResultado(c)}</div>`, '', 'card-flush')}
  </div>`;
}

// ------------------------------------------------------------------ RECEITAS AVULSAS
const ehSistema = (l) => l.tipo === 'receita' && (['quadra', 'torneio'].includes(l.origem) || /^(lq_|lqm_|lt_)/.test(l.id));
function viewReceitas(c) {
  const r = F.rec, hoje = today();
  const todas = c.lancamentos.filter((l) => l.tipo === 'receita' && dataRef(l) && monthKey(dataRef(l)) === ym);
  const list = todas.filter((l) => {
    if (r.status === 'pagas' && l.status !== 'pago') return false;
    if (r.status === 'apagar' && l.status !== 'previsto') return false;
    if (r.origem === 'avulsa' && ehSistema(l)) return false;
    if (r.origem === 'sistema' && !ehSistema(l)) return false;
    return true;
  }).sort((a, b) => dataRef(a).localeCompare(dataRef(b)));
  const ativos = list.filter((l) => l.status !== 'cancelado');
  const tools = `<div class="fin-tools">
    ${segmented([{ id: 'todas', label: 'Todas' }, { id: 'apagar', label: 'A receber' }, { id: 'pagas', label: 'Recebidas' }], r.status, 'rstatus')}
    ${segmented([{ id: 'todas', label: 'Todas as origens' }, { id: 'avulsa', label: 'Avulsas' }, { id: 'sistema', label: 'Quadras e torneios' }], r.origem || 'todas', 'rorigem')}
    <div class="grow"></div>${btn('Exportar CSV', { act: 'exp-rec', ic: 'download', small: true })}</div>`;
  let corpo;
  if (!list.length) {
    corpo = empty(todas.length ? 'Nenhuma receita com este filtro' : `Nenhuma receita avulsa em ${fmtMonth(ym)}`, 'Venda na loja, day use, patrocínio e aula avulsa entram aqui. Mensalidades e uniformes ficam em Mensalidades.', btn('Nova receita', { act: 'nova-receita', kind: 'primary', ic: 'plus' }));
  } else {
    const rows = list.map((l) => {
      const sis = ehSistema(l), lk = linkOrigem(l), cut = l.status === 'cancelado';
      const acao = sis ? (lk ? btn('Ver origem', { act: 'abrir-origem', small: true, data: { nome: lk.nome, id: lk.id } }) : '<span class="muted small">gerada pelo sistema</span>')
        : `${l.status === 'previsto' ? btn('Receber', { act: 'pagar', kind: 'soft', small: true, data: { id: l.id }, ic: 'check' }) : l.status === 'pago' ? btn('Desfazer', { act: 'desfazer', small: true, data: { id: l.id } }) : ''}
          ${btn('', { act: 'editar-lanc', ic: 'edit', small: true, data: { id: l.id }, title: 'Editar' }).replace('<button', '<button aria-label="Editar"')}
          ${btn('', { act: 'duplicar', ic: 'copy', small: true, data: { id: l.id }, title: 'Duplicar' }).replace('<button', '<button aria-label="Duplicar"')}
          ${btn('', { act: 'excluir-lanc', ic: 'trash', small: true, data: { id: l.id }, title: 'Excluir' }).replace('<button', '<button aria-label="Excluir"')}`;
      return `<tr><td class="nowrap">${esc(fmtDM(dataRef(l)))}</td>
        <td><div class="${cut ? 'fin-cut' : ''}"><b>${esc(l.descricao || 'Sem descrição')}</b>${recTag(l)}</div>${l.fornecedor ? `<div class="small muted">${esc(l.fornecedor)}</div>` : ''}</td>
        <td>${sis ? `${esc(origemNome(l.origem || 'outros'))} ${pill('somente leitura', 'muted')}` : esc(l.categoria || origemNome(l.origem || 'outros'))}</td>
        <td class="num ${cut ? 'fin-cut' : ''}">${esc(money(l.valor))}</td><td>${statusLanc(l, hoje)}</td><td><div class="cell-actions">${acao}</div></td></tr>`;
    }).join('');
    corpo = `<div class="fin-sum" style="padding:0 14px"><span>Total: <b>${esc(money(sum(ativos, (l) => l.valor)))}</b></span><span>Recebido: <b class="ok-t">${esc(money(sum(ativos.filter((l) => l.status === 'pago'), (l) => l.valor)))}</b></span><span>A receber: <b>${esc(money(sum(ativos.filter((l) => l.status === 'previsto'), (l) => l.valor)))}</b></span></div>
      <div class="scroll-x"><table class="tbl"><thead><tr><th>Data</th><th>Descrição</th><th>Origem</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  return `<div class="stack">${section(`Receitas de ${fmtMonth(ym)} fora das mensalidades`, tools + corpo, btn('Nova receita', { act: 'nova-receita', kind: 'primary', ic: 'plus', small: true }), 'card-flush')}
    <p class="small muted">Receitas geradas por aluguel de quadra e torneios aparecem aqui só para consulta. Para alterar, abra a origem (reserva ou torneio).</p></div>`;
}

// ------------------------------------------------------------------ PROJEÇÃO
function projetar(c, nDias, perdaPct, estimar) {
  const hoje = today(), fim = addDays(hoje, nDias), cfg = S.config();
  const atraso = addDays(hoje, 7);
  const alunos = mapBy(c.alunos);
  const itens = [];
  const add = (it) => { if (it.data <= fim && it.data >= hoje) itens.push({ ...it, valor: round2(it.valor) }); };
  const fator = clamp(perdaPct, 0, 100) / 100;
  let perdaValor = 0, atrasadosTotal = 0;

  for (const m of c.mensalidades) {
    if (m.status !== 'aberta') continue;
    const venc = m.vencimento < hoje;
    const dev = R.calcDevido(m, venc ? hoje : m.vencimento, cfg).total;
    const nome = alunos.get(m.alunoId)?.nome || 'Aluno';
    if (venc) {
      atrasadosTotal += dev; perdaValor += dev * fator;
      add({ data: atraso, valor: dev * (1 - fator), kind: 'in', grupo: 'Cobranças atrasadas', desc: `${nome} · ${m.descricao || 'Cobrança'} (venceu ${fmtDM(m.vencimento)})` });
    } else add({ data: m.vencimento, valor: dev, kind: 'in', grupo: m.tipo === 'mensalidade' ? 'Mensalidades em aberto' : 'Uniformes e avulsos em aberto', desc: `${nome} · ${m.descricao || 'Cobrança'}` });
  }
  for (const l of c.lancamentos) {
    if (l.status !== 'previsto') continue;
    const v = l.vencimento || hoje;
    if (l.tipo === 'receita') add({ data: v < hoje ? atraso : v, valor: l.valor, kind: 'in', grupo: 'Receitas previstas', desc: l.descricao || 'Receita' });
    else if (l.tipo === 'despesa') add({ data: v < hoje ? hoje : v, valor: l.valor, kind: 'out', grupo: 'Despesas previstas', desc: `${l.descricao || 'Despesa'}${l.fornecedor ? ' · ' + l.fornecedor : ''}`, vencida: v < hoje });
  }
  if (estimar) {
    const lIds = new Set(c.lancamentos.filter((l) => l.status !== 'cancelado').map((l) => l.id));
    const meses = []; for (let k = monthKey(hoje); k <= monthKey(fim); k = addMonths(k, 1)) meses.push(k);
    for (const mk of meses) {
      const { novas } = R.planejarMensalidades(mk, { alunos: c.alunos, planos: c.planos, mensalidades: c.mensalidades, cfg });
      for (const n of novas) add({ data: n.vencimento < hoje ? atraso : n.vencimento, valor: n.valorBase - n.descontoPontualidade, kind: 'in', grupo: 'Mensalidades ainda não geradas (estimativa)', desc: `${alunos.get(n.alunoId)?.nome || 'Aluno'} · mensalidade de ${fmtMonth(mk)}`, estimado: true });
      for (const r of c.reservas) {
        if (r.tipo !== 'mensalista' || r.status === 'cancelada') continue;
        if ((r.inicioSerie && r.inicioSerie > dueDate(mk, 31)) || (r.fimSerie && r.fimSerie < `${mk}-01`)) continue;
        if (lIds.has(`lqm_${r.id}_${mk}`)) continue;
        const v = Number(r.valorMensal || r.valor) || 0; if (!v) continue;
        const dt = dueDate(mk, cfg.diaVencimentoPadrao || 10);
        add({ data: dt < hoje ? atraso : dt, valor: v, kind: 'in', grupo: 'Quadras e torneios (estimativa)', desc: `Mensalista: ${r.cliente?.nome || 'cliente'} (${fmtMonthShort(mk)})`, estimado: true });
      }
    }
    for (const r of c.reservas) {
      if (r.tipo === 'mensalista' || r.tipo === 'bloqueio' || !['confirmada', 'pre'].includes(r.status) || r.pago || !r.data || r.data < hoje || lIds.has(`lq_${r.id}`)) continue;
      const v = Math.max(0, (Number(r.valor) || 0) - (Number(r.sinal) || 0));
      if (v) add({ data: r.data, valor: v, kind: 'in', grupo: 'Quadras e torneios (estimativa)', desc: `Reserva: ${r.cliente?.nome || 'cliente'} (${fmtDM(r.data)})`, estimado: true });
    }
    const tMap = mapBy(c.torneios);
    for (const i of c.inscricoes) {
      const t = tMap.get(i.torneioId);
      if (i.pago || i.status !== 'inscrita' || !t || t.status === 'encerrado' || !t.data || t.data < hoje || lIds.has(`lt_${i.id}`)) continue;
      add({ data: t.data, valor: Number(i.valor) || 0, kind: 'in', grupo: 'Quadras e torneios (estimativa)', desc: `Inscrição: ${i.atleta1?.nome || 'dupla'} em ${t.nome}`, estimado: true });
    }
  }
  const dias = Array.from({ length: nDias + 1 }, (_, i) => ({ data: addDays(hoje, i), e: 0, s: 0, saldo: 0 }));
  for (const it of itens) { const d = dias[diffDays(it.data, hoje)]; if (d) { if (it.kind === 'in') d.e += it.valor; else d.s += it.valor; } }
  const base = saldoEm(hoje, cfg);
  const saldo0 = base ?? 0;
  let acc = saldo0, min = null, primeiroNeg = null;
  dias.forEach((d, i) => {
    acc = round2(acc + d.e - d.s); d.saldo = acc;
    if (!min || acc < min.valor) min = { valor: acc, data: d.data, i };
    if (acc < 0 && !primeiroNeg) primeiroNeg = { data: d.data, valor: acc };
  });
  const ent = itens.filter((i) => i.kind === 'in'), sai = itens.filter((i) => i.kind === 'out');
  const grupos = new Map();
  for (const i of ent) grupos.set(i.grupo, (grupos.get(i.grupo) || 0) + i.valor);
  return {
    hoje, fim, dias, itens, saldo0, temBase: base !== null, min, primeiroNeg, totalE: round2(sum(ent, (i) => i.valor)), totalS: round2(sum(sai, (i) => i.valor)),
    final: dias[dias.length - 1].saldo, perdaValor: round2(perdaValor), atrasadosTotal: round2(atrasadosTotal), grupos: [...grupos].map(([g, v]) => [g, round2(v)]).sort((a, b) => b[1] - a[1]),
    maioresSaidas: sai.slice().sort((a, b) => b.valor - a.valor).slice(0, 6), maioresEntradas: ent.slice().sort((a, b) => b.valor - a.valor).slice(0, 6),
  };
}
function viewProjecao(c, W) {
  const p = F.proj, cfg = S.config();
  const base = temSaldoBase(cfg);
  const controles = `<div class="fin-tools">
    ${segmented([{ id: '30', label: '30 dias' }, { id: '60', label: '60 dias' }, { id: '90', label: '90 dias' }], String(p.dias), 'pdias')}
    <label class="fin-fl">Saldo em caixa hoje (R$)<input type="text" inputmode="decimal" data-money id="fin-saldo" value="${base ? esc(String(Number(cfg.saldoInicial).toFixed(2)).replace('.', ',')) : ''}" placeholder="Ex.: 5000,00"></label>
    ${btn('Salvar saldo', { act: 'salvar-saldo', small: true, kind: 'primary' })}
  </div>
  <div class="fin-tools">
    <label class="fin-fl">E se os atrasados não pagarem? <b style="color:var(--ink)" id="fin-perda-l">${p.perda}% não paga</b><input type="range" id="fin-perda" min="0" max="100" step="5" value="${p.perda}" aria-label="Porcentagem dos atrasados que não pagam"></label>
    <div class="fin-btnrow">${[0, 10, 20, 30, 50].map((v) => `<button type="button" class="chip${p.perda === v ? ' on' : ''}" data-act="perda" data-v="${v}">${v}%</button>`).join('')}</div>
    <label class="check" style="font-size:13.5px"><input type="checkbox" data-f="proj-estimar"${p.estimar ? ' checked' : ''}><span>Incluir estimativas (mensalidades ainda não geradas, mensalistas, reservas e inscrições)</span></label>
  </div>`;
  return `<div class="stack">${section('Quanto vai sobrar nos próximos dias', controles + `<div id="fin-proj-res">${projecaoResultado(c, W)}</div>`)}</div>`;
}
function projecaoResultado(c, W) {
  const p = F.proj, pj = projetar(c, p.dias, p.perda, p.estimar);
  let alerta;
  if (pj.primeiroNeg) alerta = `<div class="alert alert-danger" role="alert">${icon('alert', 18)}<div><b>O caixa fica negativo em ${esc(fmtDate(pj.primeiroNeg.data))}</b> (${esc(money(pj.primeiroNeg.valor))}). O menor saldo é ${esc(money(pj.min.valor))} em ${esc(fmtDate(pj.min.data))}. ${pj.temBase ? '' : 'Informe o saldo em caixa para uma conta mais fiel.'}</div></div>`;
  else alerta = `<div class="alert alert-ok">${icon('check', 18)}<div><b>O caixa não fica negativo nos próximos ${p.dias} dias.</b> O menor saldo é ${esc(money(pj.min.valor))} em ${esc(fmtDate(pj.min.data))}.</div></div>`;
  const semDesp = pj.totalS === 0 ? `<div class="alert alert-warn" style="margin-top:10px">${icon('alert', 18)}<div>Não há despesas previstas lançadas. Cadastre aluguel, energia e internet em <b>Nova despesa</b> com "repetir por N meses" para a projeção ficar realista.</div></div>` : '';
  const semBase = semDesp + (pj.temBase ? '' : `<div class="alert alert-info" style="margin-top:10px">${icon('info', 18)}<div>Você ainda não informou o saldo em caixa. A projeção parte de R$ 0,00 e mostra só a diferença entre o que entra e o que sai.</div></div>`);
  const mini = `<div class="fin-mini" style="margin-top:14px">
    ${kpi({ label: 'Entradas previstas', value: esc(money(pj.totalE)), kind: 'ok' })}${kpi({ label: 'Saídas previstas', value: esc(money(pj.totalS)), kind: 'warn' })}
    ${kpi({ label: 'Saldo no fim do período', value: esc(money(pj.final)), kind: pj.final >= 0 ? 'brand' : 'danger', sub: `começa em ${esc(money(pj.saldo0))}` })}
    ${kpi({ label: 'Perda considerada', value: esc(money(pj.perdaValor)), kind: pj.perdaValor ? 'danger' : '', sub: pj.atrasadosTotal ? `de ${esc(money(pj.atrasadosTotal))} em atraso` : 'sem cobranças atrasadas' })}</div>`;
  const grafico = `<div class="fin-legend"><span><i class="ln" style="background:var(--brand)"></i>Saldo previsto de caixa</span><span><i class="ln" style="background:var(--danger)"></i>Abaixo de zero</span></div>${chartProjecao(pj, W)}<p class="muted small">Valores em reais (R$). Cobranças atrasadas entram 7 dias após hoje; despesas vencidas contam como saída de hoje.</p>`;
  const lista = (arr, nome) => (arr.length ? arr.map((i) => `<div class="li" style="padding:8px 0"><div class="grow"><b class="small">${esc(i.desc)}</b><div class="small muted">${esc(fmtDate(i.data))} · ${esc(i.grupo)}${i.vencida ? ' · já vencida' : ''}</div></div><div class="num strong">${esc(money(i.valor))}</div></div>`).join('') : `<p class="muted small">Sem ${nome} previstas.</p>`);
  const grupos = pj.grupos.length ? pj.grupos.map(([g, v]) => `<div class="fin-gr"><span>${esc(g)}</span><b>${esc(money(v))}</b></div>`).join('') : '<p class="muted small">Nada a receber previsto.</p>';
  return `${alerta}${semBase}${mini}${grafico}
    <div class="grid g3" style="margin-top:14px">
      <div><h3 style="margin-bottom:6px">De onde vem a entrada</h3>${grupos}</div>
      <div><h3 style="margin-bottom:6px">Maiores contas a pagar</h3>${lista(pj.maioresSaidas, 'saídas')}</div>
      <div><h3 style="margin-bottom:6px">Maiores a receber</h3>${lista(pj.maioresEntradas, 'entradas')}</div>
    </div>`;
}

// ------------------------------------------------------------------ RESULTADO (DRE)
function dreDados(c, T) {
  const lMap = mapBy(c.lancamentos);
  const po = {}; for (const e of T.ent) po[e.origem || 'outros'] = (po[e.origem || 'outros'] || 0) + e.valor;
  const ordem = Object.keys(R.ORIGEM_LABEL), origens = Object.keys(po).sort((a, b) => (ordem.indexOf(a) + 99) % 99 - (ordem.indexOf(b) + 99) % 99);
  const cats = porCategoria(T.sai, lMap);
  const fixas = fixasSet([...new Set([...(S.config().categoriasDespesa || []), ...cats.map((x) => x.cat)])]);
  const dFix = round2(sum(cats.filter((x) => fixas.has(x.cat)), (x) => x.valor)), dVar = round2(T.s - dFix);
  const ind = R.indicadores(ym, c);
  const aulas = c.presencas.filter((p) => p.status === 'realizada' && p.data && monthKey(p.data) === ym).length;
  let be = null, motivo = '';
  if (T.s === 0) motivo = 'Sem despesas pagas neste mês: não há o que cobrir.';
  else if (T.e > 0) {
    const mc = 1 - dVar / T.e;
    if (mc <= 0) motivo = 'As despesas que variam com o movimento já passam de tudo o que entrou. Revise esses gastos antes de calcular o equilíbrio.';
    else be = { receita: round2(dFix / mc), mc };
  } else be = { receita: dFix, mc: 1 };
  return { po, origens, cats, fixas, dFix, dVar, ind, aulas, be, motivo };
}
function viewDRE(c, T, P) {
  const D = dreDados(c, T);
  const pc = (v) => (T.e ? `${dec1.format((v / T.e) * 100)}%` : '—');
  const mg = margemPct(T);
  const linhasR = D.origens.map((o) => `<tr><td style="padding-left:24px">${esc(R.ORIGEM_LABEL[o] || 'Outras receitas')}</td><td class="num">${esc(money(D.po[o]))}</td><td class="num muted">${pc(D.po[o])}</td></tr>`).join('');
  const linhasD = D.cats.map((x) => `<tr><td style="padding-left:24px">${esc(x.cat)} ${D.fixas.has(x.cat) ? pill('fixa', 'muted') : ''}</td><td class="num">− ${esc(money(x.valor))}</td><td class="num muted">${pc(x.valor)}</td></tr>`).join('');
  const dre = (T.e || T.s) ? `<div class="scroll-x"><table class="tbl fin-dre"><thead><tr><th>Demonstrativo de ${esc(fmtMonth(ym))}</th><th class="num">Valor</th><th class="num">% da receita</th></tr></thead><tbody>
    <tr class="sub"><td>Receita bruta (tudo que entrou)</td><td class="num">${esc(money(T.e))}</td><td class="num">${T.e ? '100%' : '—'}</td></tr>${linhasR || '<tr><td colspan="3" class="muted" style="padding-left:24px">Nenhuma receita no mês</td></tr>'}
    <tr class="sub"><td>(−) Despesas pagas</td><td class="num">− ${esc(money(T.s))}</td><td class="num">${pc(T.s)}</td></tr>${linhasD || '<tr><td colspan="3" class="muted" style="padding-left:24px">Nenhuma despesa no mês</td></tr>'}
    <tr class="tot"><td>(=) Resultado do mês</td><td class="num ${T.r < 0 ? 'danger-t' : 'ok-t'}">${esc(money(T.r))}</td><td class="num">${mg === null ? '—' : esc(dec1.format(mg)) + '%'}</td></tr></tbody></table></div>
    <p class="small muted" style="padding:10px 14px 0">Margem é a parte da receita que sobrou depois das despesas. Considera só dinheiro que de fato entrou e saiu no mês.</p>`
    : empty('Sem movimento neste mês', 'Quando houver entradas e despesas pagas, o demonstrativo é montado sozinho.');

  const chips = D.cats.length ? `<div class="chips" style="margin-top:6px">${D.cats.map((x) => `<button type="button" class="chip${D.fixas.has(x.cat) ? ' on' : ''}" data-act="fixa" data-cat="${esc(x.cat)}" aria-pressed="${D.fixas.has(x.cat)}">${esc(x.cat)}</button>`).join('')}</div>` : '';
  let eq;
  if (D.be) {
    const t = D.ind.ticket, alunos = t ? Math.ceil(D.be.receita / t) : null;
    eq = `<p>Para não ter prejuízo, a arena precisa faturar <b>${esc(money(D.be.receita))}</b> por mês.</p>
      <p class="small muted">Conta: despesas fixas ${esc(money(D.dFix))} ÷ margem de contribuição ${esc(dec1.format(D.be.mc * 100))}% (o que sobra de cada real depois das despesas variáveis).</p>
      ${alunos ? `<p style="margin-top:8px">No ticket médio de ${esc(money(t))}, isso equivale a <b>${alunos} alunos</b>. Hoje são ${D.ind.ativos} ativos: ${D.ind.ativos >= alunos ? `<span class="ok-t">folga de ${D.ind.ativos - alunos}</span>` : `<span class="danger-t">faltam ${alunos - D.ind.ativos}</span>`}.</p>` : '<p class="small muted" style="margin-top:8px">Sem alunos ativos com plano para calcular o ticket médio.</p>'}
      <p class="small muted">Marque abaixo quais categorias são despesas fixas (as que existem mesmo sem alunos):</p>${chips}`;
  } else eq = `<p class="muted">${esc(D.motivo)}</p>${chips}`;
  const custo = D.aulas ? `<p><b>${esc(money(T.s / D.aulas))}</b> por aula realizada</p><p class="small muted">${esc(money(T.s))} de despesas ÷ ${D.aulas} aulas realizadas em ${esc(fmtMonth(ym))}.</p><p class="small muted" style="margin-top:6px">Para comparar: cada aula rendeu ${esc(money(T.e / D.aulas))} de entradas.</p>`
    : `<p class="muted">Nenhuma aula registrada como realizada em ${esc(fmtMonth(ym))}. Faça a chamada na tela Presença para calcular o custo por aula.</p>`;
  return `<div class="stack">
    ${section('Resultado do mês (DRE simples)', dre, btn('Exportar resumo (CSV)', { act: 'exp-dre', ic: 'download', small: true }) + btn('Exportar movimentos (CSV)', { act: 'exp-mov', ic: 'download', small: true }), 'card-flush')}
    <div class="grid g2">${section('Ponto de equilíbrio', eq)}${section('Custo por aula', custo)}</div>
  </div>`;
}

// ------------------------------------------------------------------ FECHAMENTO
function checklist(c, T) {
  const hoje = today(), fimMes = dueDate(ym, 31);
  const itens = [];
  const sb = c.mensalidades.filter((m) => m.status === 'aberta' && monthKey(m.vencimento) === ym);
  const sbVenc = sb.filter((m) => m.vencimento < hoje), aVencer = sb.length - sbVenc.length;
  itens.push({ ok: !sbVenc.length, titulo: 'Cobranças do mês com baixa em dia', detalhe: sbVenc.length ? `${sbVenc.length} ${sbVenc.length === 1 ? 'cobrança vencida' : 'cobranças vencidas'} sem pagamento (${money(sum(sbVenc, (m) => m.valorBase))}).${aVencer ? ` Mais ${aVencer} ainda a vencer.` : ''}` : `Nenhuma cobrança vencida sem baixa.${aVencer ? ` ${aVencer} ainda a vencer.` : ''}`, acao: sbVenc.length ? { act: 'ir-mensalidades', label: 'Ver mensalidades' } : null });
  const dv = c.lancamentos.filter((l) => l.tipo === 'despesa' && l.status === 'previsto' && l.vencimento && l.vencimento < hoje && l.vencimento <= fimMes);
  itens.push({ ok: !dv.length, titulo: 'Despesas vencidas pagas', detalhe: dv.length ? `${dv.length} ${dv.length === 1 ? 'despesa vencida' : 'despesas vencidas'} sem pagar (${money(sum(dv, (l) => l.valor))}).` : 'Nenhuma despesa vencida em aberto.', acao: dv.length ? { act: 'ver-vencidas', label: 'Ver despesas' } : null });
  const rep = c.lancamentos.filter((l) => l.tipo === 'despesa' && l.status !== 'cancelado' && dataRef(l) && (monthKey(dataRef(l)) === ym || (l.pagoEm && monthKey(l.pagoEm) === ym)) && /professor|repasse/.test(norm(`${l.categoria} ${l.descricao}`)));
  const aulas = c.presencas.filter((p) => p.status === 'realizada' && p.data && monthKey(p.data) === ym);
  let est = 0, temPerc = false;
  for (const pr of c.professores.filter((x) => x.ativo !== false)) {
    const t = pr.pagamento?.tipo, v = Number(pr.pagamento?.valor) || 0;
    if (t === 'porAula') est += v * aulas.filter((a) => a.professorId === pr.id).length;
    else if (t === 'fixo') est += v; else if (t === 'percentual') temPerc = true;
  }
  const precisa = aulas.length > 0 || est > 0;
  itens.push({ ok: rep.length > 0 || !precisa, titulo: 'Repasse dos professores lançado', detalhe: rep.length ? `${rep.length} ${rep.length === 1 ? 'lançamento' : 'lançamentos'} de professores somando ${money(sum(rep, (l) => l.valor))}.` : precisa ? `Nenhuma despesa de professores neste mês.${est ? ` Pelo cadastro, o repasse seria cerca de ${money(est)}${temPerc ? ' (sem os professores pagos por percentual)' : ''}.` : ''}` : 'Sem aulas registradas neste mês.', acao: !rep.length && precisa ? { act: 'nova-despesa-prof', label: 'Lançar repasse' } : null });
  const semData = c.lancamentos.filter((l) => l.status === 'pago' && !l.pagoEm);
  itens.push({ ok: !semData.length, titulo: 'Lançamentos pagos têm data de pagamento', detalhe: semData.length ? `${semData.length} lançamentos pagos sem data não entram nas entradas e saídas. Edite e informe a data.` : 'Tudo certo.' });
  const semCat = T.sai.filter((s) => !(S.get('lancamentos', s.refId)?.categoria || '').trim());
  itens.push({ ok: !semCat.length, titulo: 'Despesas pagas com categoria', detalhe: semCat.length ? `${semCat.length} ${semCat.length === 1 ? 'despesa' : 'despesas'} sem categoria (${money(sum(semCat, (s) => s.valor))}).` : 'Todas as despesas pagas têm categoria.' });
  const semForma = T.ent.filter((e) => !e.forma);
  itens.push({ ok: !semForma.length, titulo: 'Entradas com forma de pagamento', detalhe: semForma.length ? `${semForma.length} entradas sem forma de pagamento, o que atrapalha a conferência com o extrato.` : 'Todas as entradas têm forma de pagamento.' });
  return itens;
}
function checklistHTML(itens, acoes) {
  return itens.map((i) => `<div class="fin-check">${icon(i.ok ? 'check' : 'alert', 18, i.ok ? 'ok-t' : 'warn-t')}<div class="grow"><b>${esc(i.titulo)}</b><div class="small ${i.ok ? 'muted' : 'warn-t'}">${esc(i.detalhe)}</div></div>${acoes && i.acao ? btn(i.acao.label, { act: i.acao.act, small: true }) : ''}</div>`).join('');
}
function resumoTexto(c, T, P, itens) {
  const cfg = S.config(), lMap = mapBy(c.lancamentos);
  const po = porOrigem(T.ent), cats = porCategoria(T.sai, lMap), prev = R.previstoDoMes(ym, c), ind = R.indicadores(ym, c);
  const mg = margemPct(T);
  const L = [];
  L.push(`FECHAMENTO DE ${fmtMonth(ym).toUpperCase()} - ${cfg.arena || 'Arena'}`, '');
  L.push(`Entradas: ${money(T.e)}`);
  for (const [k, l] of GRUPOS_ORIGEM) if (po[k]) L.push(`  - ${l}: ${money(po[k])}`);
  L.push(`Saídas: ${money(T.s)}`);
  for (const x of cats) L.push(`  - ${x.cat}: ${money(x.valor)}`);
  L.push(`Resultado do mês: ${money(T.r)}${mg === null ? '' : ` (margem de ${dec1.format(mg)}%)`}`);
  L.push(`Mês anterior (${fmtMonthShort(addMonths(ym, -1))}): entradas ${money(P.e)}, saídas ${money(P.s)}, resultado ${money(P.r)}`, '');
  L.push(`Ainda a receber no mês: ${money(prev.aReceber)}`, `Ainda a pagar no mês: ${money(prev.aPagar)}`);
  L.push(`Alunos ativos: ${ind.ativos} (ticket médio ${money(ind.ticket)})`);
  if (ind.alunosInadimplentes) L.push(`Cobranças em atraso: ${money(ind.atrasoTotal)} de ${ind.alunosInadimplentes} ${ind.alunosInadimplentes === 1 ? 'aluno' : 'alunos'}`);
  const pend = itens.filter((i) => !i.ok);
  L.push('', pend.length ? 'Pendências:' : 'Sem pendências para o fechamento.');
  for (const p of pend) L.push(`  - ${p.titulo}: ${p.detalhe}`);
  L.push('', `Gerado em ${fmtDate(today())}.`);
  return txt(L.join('\n'));
}
function viewFechamento(c, T, P) {
  const itens = checklist(c, T), pend = itens.filter((i) => !i.ok).length;
  const aviso = pend ? `<div class="alert alert-warn" style="margin-bottom:10px">${icon('alert', 18)}<div><b>${pend} ${pend === 1 ? 'ponto' : 'pontos'} para olhar.</b> Nada impede o fechamento: você pode gerar o resumo mesmo assim e continuar editando depois.</div></div>` : `<div class="alert alert-ok" style="margin-bottom:10px">${icon('check', 18)}<div><b>Tudo em ordem para fechar ${esc(fmtMonth(ym))}.</b></div></div>`;
  return `<div class="stack">${section(`Conferência de ${fmtMonth(ym)}`, aviso + checklistHTML(itens, true))}
    ${section('Resumo para enviar ao contador ou sócio', `<textarea class="fin-sumtxt" id="fin-resumo" rows="18" readonly aria-label="Resumo do mês">${esc(resumoTexto(c, T, P, itens))}</textarea>`, btn('Copiar resumo', { act: 'copiar-resumo', kind: 'primary', ic: 'copy', small: true }))}</div>`;
}
function abrirFechamento() {
  const c = ctx(), T = totaisMes(ym, c), P = totaisMes(addMonths(ym, -1), c);
  const itens = checklist(c, T), texto = resumoTexto(c, T, P, itens);
  modal({
    title: `Fechar ${fmtMonth(ym)}`, subtitle: 'Confira os pontos abaixo. Nada é bloqueado: você continua podendo editar.', size: 'lg',
    body: `${checklistHTML(itens, false)}<h3 style="margin:14px 0 6px">Resumo para copiar</h3><textarea class="copybox" rows="12" readonly aria-label="Resumo do mês">${esc(texto)}</textarea>`,
    actions: [{ label: 'Fechar', kind: 'ghost' }, { label: 'Copiar resumo', kind: 'primary', onClick: async () => { await copyText(texto, 'Resumo copiado'); return false; } }],
  });
}

// ------------------------------------------------------------------ formulários: despesas e receitas
function docBase(tipo, v, extra = {}) {
  const status = v.status || 'previsto';
  const d = { tipo, categoria: v.categoria || '', descricao: v.descricao, fornecedor: v.fornecedor || '', valor: round2(v.valor), vencimento: v.vencimento, status, forma: v.forma || '', obs: v.obs || '', ...extra };
  if (status === 'pago') d.pagoEm = v.pagoEm || today();
  return d;
}
function validarLanc(v) {
  if (!(v.valor > 0)) { toast('Informe um valor maior que zero.', 'warn'); return false; }
  if (!v.vencimento) { toast('Informe a data de vencimento.', 'warn'); return false; }
  if (v.status === 'pago' && v.pagoEm && v.pagoEm < '2000-01-01') { toast('Confira a data do pagamento.', 'warn'); return false; }
  return true;
}
function datasRecorrentes(venc, n) {
  const dia = Number(venc.slice(8, 10)), base = monthKey(venc);
  return Array.from({ length: n }, (_, i) => (i === 0 ? venc : dueDate(addMonths(base, i), dia)));
}
async function criarLancamentos(tipo, v, extraDoc) {
  const n = clamp(parseInt(v.repetir, 10) || 1, 1, 60);
  const rid = n > 1 ? uid('rec') : null;
  const datas = datasRecorrentes(v.vencimento, n);
  const docs = datas.map((dt, i) => {
    const vi = i === 0 ? { ...v, vencimento: dt } : { ...v, vencimento: dt, status: 'previsto', pagoEm: '' };
    return docBase(tipo, vi, { ...(extraDoc || {}), ...(rid ? { recorrenciaId: rid, parcela: i + 1, parcelas: n } : {}) });
  });
  if (docs.length === 1) await S.save('lancamentos', docs[0]); else await S.saveMany('lancamentos', docs);
  return { n, primeiro: docs[0] };
}
function irParaMes(doc) {
  const m = monthKey(dataRef(doc));
  if (m && m !== ym) { ym = m; F.desp.dia = ''; }
}

function camposLanc(tipo, { cats, criar, recorrente }) {
  const rec = tipo === 'receita';
  const f = [{ name: 'descricao', label: 'Descrição', type: 'text', required: true, span: 2, placeholder: rec ? 'Ex.: Venda de bebidas do sábado' : 'Ex.: Aluguel do terreno' }];
  if (rec) f.push({ name: 'tipoReceita', label: 'Tipo de receita', type: 'select', options: TIPOS_RECEITA.map((t) => ({ v: t.v, l: t.l })) }, { name: 'fornecedor', label: 'De quem (opcional)', type: 'text', placeholder: 'Cliente ou patrocinador' });
  else f.push({ name: 'categoria', label: 'Categoria', type: 'select', placeholder: 'Sem categoria', options: cats.map((x) => ({ v: x, l: x })) }, { name: 'fornecedor', label: 'Fornecedor (opcional)', type: 'text' });
  f.push(
    { name: 'valor', label: 'Valor', type: 'money', required: true },
    { name: 'vencimento', label: rec ? 'Data prevista' : 'Vencimento', type: 'date', required: true },
    { name: 'status', label: 'Situação', type: 'select', options: [{ v: 'previsto', l: rec ? 'A receber' : 'A pagar' }, { v: 'pago', l: rec ? 'Já recebida' : 'Já paga' }, { v: 'cancelado', l: 'Cancelada (não conta nos totais)' }] },
    { name: 'pagoEm', label: rec ? 'Data do recebimento' : 'Data do pagamento', type: 'date', hint: 'Só se já foi pago. Em branco com "Já paga" vale hoje.' },
    { name: 'forma', label: 'Forma de pagamento', type: 'select', placeholder: 'Não informada', options: R.FORMAS.map((x) => ({ v: x.v, l: x.l })) },
    { name: 'obs', label: 'Observação', type: 'textarea', rows: 2, span: 2 },
  );
  if (criar) f.push({ name: 'repetir', label: 'Repetir por quantos meses?', type: 'number', min: 1, max: 60, step: 1, span: 2, hint: `1 = só este lançamento. Para um valor que se repete todo mês, digite quantos meses (ex.: 12). Cada mês vira um lançamento "${rec ? 'a receber' : 'a pagar'}"; no dia 31, os meses mais curtos usam o último dia.` });
  if (recorrente) f.push({ name: 'escopo', label: 'Aplicar a', type: 'select', span: 2, options: [{ v: 'este', l: 'Só este lançamento' }, { v: 'proximos', l: 'Este e os próximos meses' }], hint: 'Ao escolher "este e os próximos", valor, categoria, descrição e o dia do vencimento mudam nos lançamentos seguintes que ainda não foram pagos.' });
  return f;
}
function abrirLancamento(tipo, { id = null, prefill = {} } = {}) {
  const rec = tipo === 'receita';
  const cur = id ? S.get('lancamentos', id) : null;
  if (id && !cur) { toast('Este lançamento não existe mais.', 'warn'); return; }
  if (cur && ehSistema(cur)) { toast('Este lançamento é gerado por quadras ou torneios. Altere pela origem.', 'warn'); return; }
  const cfg = S.config();
  const cats = [...(cfg.categoriasDespesa || [])];
  if (cur?.categoria && !cats.includes(cur.categoria)) cats.push(cur.categoria);
  if (prefill.categoria && !cats.includes(prefill.categoria)) cats.push(prefill.categoria);
  const recorrente = !!cur?.recorrenciaId;
  const vals = cur ? { ...cur } : { status: 'previsto', vencimento: today(), repetir: 1, forma: '', ...prefill };
  if (rec) vals.tipoReceita = (TIPOS_RECEITA.find((t) => t.l === vals.categoria) || TIPOS_RECEITA.find((t) => t.origem === 'loja' && vals.origem === 'loja') || TIPOS_RECEITA[0]).v;
  if (rec && !cur && prefill.tipoReceita) vals.tipoReceita = prefill.tipoReceita;
  if (recorrente) vals.escopo = 'este';
  const fields = camposLanc(tipo, { cats, criar: !cur, recorrente });
  formModal({
    title: cur ? (rec ? 'Editar receita' : 'Editar despesa') : (rec ? 'Nova receita' : 'Nova despesa'), size: 'lg', fields, values: vals, submitLabel: cur ? 'Salvar alterações' : (rec ? 'Salvar receita' : 'Salvar despesa'),
    onSave: async (v) => {
      if (!validarLanc(v)) return false;
      let extra = {};
      if (rec) { const t = TIPOS_RECEITA.find((x) => x.v === v.tipoReceita) || TIPOS_RECEITA[0]; extra = { origem: t.origem }; v.categoria = t.l; }
      try {
        if (!cur) {
          const r = await criarLancamentos(tipo, v, extra);
          irParaMes(r.primeiro);
          toast(r.n > 1 ? `${r.n} lançamentos criados, de ${fmtMonthShort(monthKey(v.vencimento))} em diante.` : (rec ? 'Receita lançada.' : 'Despesa lançada.'));
        } else {
          const novo = docBase(tipo, v, { ...extra, id: cur.id, ...(cur.recorrenciaId ? { recorrenciaId: cur.recorrenciaId, ...(cur.parcela ? { parcela: cur.parcela, parcelas: cur.parcelas } : {}) } : {}), ...(cur.refId ? { refId: cur.refId } : {}) });
          if (cur.criadoEm) novo.criadoEm = cur.criadoEm;
          if (cur.demo) novo.demo = true;
          await S.save('lancamentos', novo);
          let seguintes = 0;
          if (v.escopo === 'proximos' && cur.recorrenciaId) {
            const dia = Number(v.vencimento.slice(8, 10)), diaAntes = Number(cur.vencimento.slice(8, 10));
            for (const s of S.all('lancamentos')) {
              if (s.recorrenciaId !== cur.recorrenciaId || s.id === cur.id || s.vencimento <= cur.vencimento || s.status === 'pago') continue;
              const mudaDia = dia !== diaAntes;
              await S.save('lancamentos', { ...s, categoria: novo.categoria, descricao: novo.descricao, fornecedor: novo.fornecedor, valor: novo.valor, forma: novo.forma, obs: novo.obs, ...(extra.origem ? { origem: extra.origem } : {}), ...(mudaDia ? { vencimento: dueDate(monthKey(s.vencimento), dia) } : {}) });
              seguintes++;
            }
          }
          toast(seguintes ? `Lançamento e mais ${seguintes} seguintes atualizados.` : 'Alterações salvas.');
          irParaMes(novo);
        }
      } catch (e) { toastErr(e); return false; }
    },
  });
}
async function lancarRapido(valor, categoria, desc, forma) {
  if (!(valor > 0)) { toast('Informe o valor da despesa.', 'warn'); return false; }
  try {
    const hoje = today();
    await S.save('lancamentos', { tipo: 'despesa', categoria: categoria || '', descricao: desc || categoria || 'Despesa', fornecedor: '', valor: round2(valor), vencimento: hoje, status: 'pago', pagoEm: hoje, forma: forma || '', obs: '' });
    ym = monthKey(hoje);
    toast(`Despesa de ${money(valor)} lançada como paga hoje.`);
    return true;
  } catch (e) { toastErr(e); return false; }
}
function abrirBaixa(id) {
  const l = S.get('lancamentos', id); if (!l) return;
  if (ehSistema(l)) { toast('Altere o pagamento pela reserva ou torneio de origem.', 'warn'); return; }
  const rec = l.tipo === 'receita';
  formModal({
    title: rec ? 'Marcar como recebida' : 'Marcar como paga', subtitle: l.descricao,
    fields: [{ name: 'pagoEm', label: rec ? 'Data do recebimento' : 'Data do pagamento', type: 'date', required: true }, { name: 'forma', label: 'Forma de pagamento', type: 'select', placeholder: 'Não informada', options: R.FORMAS.map((x) => ({ v: x.v, l: x.l })) }, { name: 'valor', label: 'Valor', type: 'money', required: true, hint: 'Mude só se o valor real foi diferente (juros, desconto).' }],
    values: { pagoEm: today(), forma: l.forma || 'pix', valor: l.valor }, submitLabel: rec ? 'Confirmar recebimento' : 'Confirmar pagamento',
    onSave: async (v) => {
      if (!(v.valor > 0)) { toast('Informe um valor maior que zero.', 'warn'); return false; }
      try { await S.save('lancamentos', { ...S.get('lancamentos', id), status: 'pago', pagoEm: v.pagoEm, forma: v.forma || '', valor: round2(v.valor) }); toast(rec ? 'Recebimento registrado.' : 'Pagamento registrado.'); }
      catch (e) { toastErr(e); return false; }
    },
  });
}
async function desfazerBaixa(id) {
  const l = S.get('lancamentos', id); if (!l) return;
  const ok = await confirmBox({ title: 'Desfazer pagamento', message: `"${l.descricao}" volta para ${l.tipo === 'receita' ? 'a receber' : 'a pagar'} e sai dos totais de ${l.pagoEm ? fmtMonth(monthKey(l.pagoEm)) : 'caixa'}.`, confirmLabel: 'Desfazer' });
  if (!ok) return;
  try {
    const { pagoEm, ...resto } = S.get('lancamentos', id);
    await S.save('lancamentos', { ...resto, status: 'previsto' });
    toast('Pagamento desfeito.');
  } catch (e) { toastErr(e); }
}
function duplicar(id) {
  const l = S.get('lancamentos', id); if (!l) return;
  const prox = dueDate(addMonths(monthKey(l.vencimento || today()), 1), Number((l.vencimento || today()).slice(8, 10)));
  abrirLancamento(l.tipo, { prefill: { categoria: l.categoria, descricao: l.descricao, fornecedor: l.fornecedor || '', valor: l.valor, forma: l.forma || '', obs: l.obs || '', vencimento: prox, status: 'previsto', repetir: 1, origem: l.origem, tipoReceita: l.tipo === 'receita' ? (TIPOS_RECEITA.find((t) => t.l === l.categoria)?.v || (l.origem === 'loja' ? 'loja' : 'outros')) : undefined } });
}
async function excluir(id) {
  const l = S.get('lancamentos', id); if (!l) return;
  if (ehSistema(l)) { toast('Este lançamento é gerado por quadras ou torneios. Cancele pela origem.', 'warn'); return; }
  const irmaos = l.recorrenciaId ? S.all('lancamentos').filter((x) => x.recorrenciaId === l.recorrenciaId && x.id !== l.id && x.vencimento > l.vencimento && x.status !== 'pago') : [];
  const aviso = l.status === 'pago' ? ` Ele já está pago e conta no caixa de ${l.pagoEm ? fmtMonth(monthKey(l.pagoEm)) : 'um mês'}; ao excluir, o caixa muda.` : '';
  const rm = async (ids, msg) => { try { await S.removeMany('lancamentos', ids); toast(msg); } catch (e) { toastErr(e); } };
  if (!irmaos.length) {
    const ok = await confirmBox({ title: 'Excluir lançamento', message: `Excluir "${l.descricao}" (${money(l.valor)})? Não dá para desfazer.${aviso}`, confirmLabel: 'Excluir', danger: true });
    if (ok) await rm([l.id], 'Lançamento excluído.');
    return;
  }
  modal({
    title: 'Excluir lançamento repetido', size: 'sm',
    body: `<p>"${esc(l.descricao)}" se repete todo mês. Há mais ${irmaos.length} ${irmaos.length === 1 ? 'lançamento seguinte' : 'lançamentos seguintes'} ainda não pagos.${esc(aviso)}</p>`,
    actions: [
      { label: 'Cancelar', kind: 'ghost' },
      { label: 'Só este', kind: 'danger', onClick: async () => { await rm([l.id], 'Lançamento excluído.'); } },
      { label: 'Este e os próximos', kind: 'danger', onClick: async () => { await rm([l.id, ...irmaos.map((x) => x.id)], `${irmaos.length + 1} lançamentos excluídos.`); } },
    ],
  });
}

// ------------------------------------------------------------------ exportações
function csvMovimentos(c) {
  const rows = [['Data', 'Tipo', 'Origem ou categoria', 'Descrição', 'Forma de pagamento', 'Entrada (R$)', 'Saída (R$)']];
  for (const r of fluxoLinhas(c, ym)) rows.push([fmtDate(r.data), r.kind === 'in' ? 'Entrada' : 'Saída', r.grupo, r.desc, r.forma ? R.formaLabel(r.forma) : '', r.kind === 'in' ? numCsv(r.valor) : '', r.kind === 'out' ? numCsv(r.valor) : '']);
  return rows;
}
function csvLanc(list, tipo) {
  const rows = [[tipo === 'despesa' ? 'Vencimento' : 'Data prevista', 'Descrição', tipo === 'despesa' ? 'Fornecedor' : 'De quem', 'Categoria', 'Valor (R$)', 'Situação', 'Pago em', 'Forma', 'Observação']];
  for (const l of list) rows.push([fmtDate(l.vencimento), l.descricao, l.fornecedor || '', l.categoria || 'Sem categoria', numCsv(l.valor), { previsto: 'A pagar/receber', pago: 'Pago', cancelado: 'Cancelado' }[l.status] || l.status, l.pagoEm ? fmtDate(l.pagoEm) : '', l.forma ? R.formaLabel(l.forma) : '', l.obs || '']);
  return rows;
}

// ------------------------------------------------------------------ eventos
function bind(root) {
  bound.add(root);
  bindMoneyInputs(root);
  const A = {
    'mes-ant': () => { ym = addMonths(ym, -1); F.desp.dia = ''; redraw(); },
    'mes-prox': () => { ym = addMonths(ym, 1); F.desp.dia = ''; redraw(); },
    'mes-hoje': () => { ym = monthKey(today()); F.desp.dia = ''; redraw(); },
    'nova-despesa': () => abrirLancamento('despesa'),
    'nova-despesa-prof': () => abrirLancamento('despesa', { prefill: { categoria: (S.config().categoriasDespesa || []).find((x) => norm(x).includes('professor')) || '', descricao: 'Repasse dos professores' } }),
    'nova-receita': () => abrirLancamento('receita'),
    fechar: () => abrirFechamento(),
    'ver-vencidas': () => { tab = 'despesas'; F.desp.status = 'vencidas'; F.desp.cat = ''; F.desp.q = ''; F.desp.dia = ''; const v = despesasVencidas().map((l) => l.vencimento).sort(); if (v.length && !v.some((d) => monthKey(d) === ym)) ym = monthKey(v[0]); redraw(); },
    'ir-mensalidades': () => nav.go('mensalidades'),
    'abrir-aluno': (el) => nav.open('aluno', el.dataset.id),
    'abrir-origem': (el) => nav.open(el.dataset.nome, el.dataset.id),
    'limpar-fluxo': () => { F.fluxo = { tipo: 'todos', grupo: '', forma: '' }; redraw(); },
    'limpar-desp': () => { F.desp = { ...F.desp, status: 'todas', cat: '', q: '', dia: '' }; redraw(); },
    dia: (el) => { F.desp.dia = F.desp.dia === el.dataset.dia ? '' : el.dataset.dia; redraw(); },
    pagar: (el) => abrirBaixa(el.dataset.id),
    desfazer: (el) => desfazerBaixa(el.dataset.id),
    'editar-lanc': (el) => { const l = S.get('lancamentos', el.dataset.id); if (l) abrirLancamento(l.tipo, { id: l.id }); },
    duplicar: (el) => duplicar(el.dataset.id),
    'excluir-lanc': (el) => excluir(el.dataset.id),
    'exp-mov': () => exportCSV(`movimentos-${ym}.csv`, csvMovimentos(ctx())),
    'exp-desp': () => exportCSV(`despesas-${ym}.csv`, csvLanc(despFiltradas(ctx()), 'despesa')),
    'exp-rec': () => exportCSV(`receitas-avulsas-${ym}.csv`, csvLanc(ctx().lancamentos.filter((l) => l.tipo === 'receita' && dataRef(l) && monthKey(dataRef(l)) === ym).sort((a, b) => dataRef(a).localeCompare(dataRef(b))), 'receita')),
    'exp-dre': () => {
      const c = ctx(), T = totaisMes(ym, c), D = dreDados(c, T);
      const rows = [[`Resultado de ${fmtMonth(ym)}`, 'Valor (R$)', '% da receita'], ['Receita bruta', numCsv(T.e), T.e ? '100' : '']];
      const p = (v) => (T.e ? dec1.format((v / T.e) * 100) : '');
      for (const o of D.origens) rows.push([`  ${R.ORIGEM_LABEL[o] || 'Outras receitas'}`, numCsv(D.po[o]), p(D.po[o])]);
      rows.push(['(-) Despesas pagas', numCsv(-T.s), p(T.s)]);
      for (const x of D.cats) rows.push([`  ${x.cat}${D.fixas.has(x.cat) ? ' (fixa)' : ''}`, numCsv(-x.valor), p(x.valor)]);
      rows.push(['(=) Resultado do mês', numCsv(T.r), T.e ? dec1.format(margemPct(T)) : '']);
      if (D.be) rows.push(['Receita de equilíbrio', numCsv(D.be.receita), '']);
      if (D.aulas) rows.push(['Custo por aula realizada', numCsv(T.s / D.aulas), '']);
      exportCSV(`resultado-${ym}.csv`, rows);
    },
    conferir: () => { lerConferencia(root); const r = root.querySelector('#fin-cf-res'); if (r) r.innerHTML = F.cf.valor === '' ? '<div class="alert alert-warn">Digite o saldo do extrato.</div>' : conferirResultado(); },
    'cf-base': async () => {
      lerConferencia(root);
      try { await S.saveConfig({ ...S.config(), saldoInicial: round2(parseMoney(F.cf.valor)), saldoInicialEm: F.cf.data || today() }); toast('Saldo do extrato definido como base do sistema.'); }
      catch (e) { toastErr(e); }
    },
    'salvar-saldo': async () => {
      const v = root.querySelector('#fin-saldo')?.value ?? '';
      if (String(v).trim() === '') { toast('Digite o saldo atual da conta.', 'warn'); return; }
      try { await S.saveConfig({ ...S.config(), saldoInicial: round2(parseMoney(v)), saldoInicialEm: today() }); toast('Saldo salvo. A projeção foi recalculada.'); }
      catch (e) { toastErr(e); }
    },
    perda: (el) => { F.proj.perda = Number(el.dataset.v) || 0; redraw(); },
    fixa: async (el) => {
      const c = ctx(), T = totaisMes(ym, c), D = dreDados(c, T);
      const todas = [...new Set([...(S.config().categoriasDespesa || []), ...D.cats.map((x) => x.cat)])];
      const set = new Set(todas.filter((x) => D.fixas.has(x)));
      if (set.has(el.dataset.cat)) set.delete(el.dataset.cat); else set.add(el.dataset.cat);
      try { await S.saveConfig({ ...S.config(), categoriasFixas: [...set] }); } catch (e) { toastErr(e); }
    },
    'copiar-resumo': () => { const t = root.querySelector('#fin-resumo'); if (t) copyText(t.value, 'Resumo copiado'); },
  };
  on(root, 'click', '[data-act]', (ev, el) => { const fn = A[el.dataset.act]; if (fn) fn(el, ev); });
  on(root, 'click', '[data-tab]', (ev, el) => { tab = el.dataset.tab; redraw(); });
  on(root, 'click', '[data-ftipo]', (ev, el) => { F.fluxo.tipo = el.dataset.ftipo; redraw(); });
  on(root, 'click', '[data-dstatus]', (ev, el) => { F.desp.status = el.dataset.dstatus; redraw(); });
  on(root, 'click', '[data-dvista]', (ev, el) => { F.desp.vista = el.dataset.dvista; redraw(); });
  on(root, 'click', '[data-rstatus]', (ev, el) => { F.rec.status = el.dataset.rstatus; redraw(); });
  on(root, 'click', '[data-rorigem]', (ev, el) => { F.rec.origem = el.dataset.rorigem === 'todas' ? '' : el.dataset.rorigem; redraw(); });
  on(root, 'click', '[data-pdias]', (ev, el) => { F.proj.dias = Number(el.dataset.pdias); redraw(); });

  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'fin-mes') { if (/^\d{4}-\d{2}$/.test(t.value)) { ym = t.value; F.desp.dia = ''; redraw(); } return; }
    const f = t.dataset?.f;
    if (f === 'fluxo-grupo') { F.fluxo.grupo = t.value; redraw(); }
    else if (f === 'fluxo-forma') { F.fluxo.forma = t.value; redraw(); }
    else if (f === 'desp-cat') { F.desp.cat = t.value; redraw(); }
    else if (f === 'proj-estimar') { F.proj.estimar = t.checked; redraw(); }
  });
  root.addEventListener('input', debounce((e) => {
    const t = e.target;
    if (t.id === 'fin-dq') { F.desp.q = t.value; const r = root.querySelector('#fin-desp-res'); if (r) r.innerHTML = despesasResultado(ctx()); }
  }, 120));
  root.addEventListener('input', (e) => {
    if (e.target.id === 'fin-perda') {
      F.proj.perda = Number(e.target.value) || 0;
      const l = root.querySelector('#fin-perda-l'); if (l) l.textContent = `${F.proj.perda}% não paga`;
      const r = root.querySelector('#fin-proj-res'); if (r) r.innerHTML = projecaoResultado(ctx(), clamp(root.clientWidth - 34, 300, 960));
    }
  });
  root.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-form="quick"]'); if (!form) return;
    e.preventDefault();
    const val = parseMoney(root.querySelector('#fin-qv').value);
    const ok = await lancarRapido(val, root.querySelector('#fin-qc').value, root.querySelector('#fin-qd').value.trim(), root.querySelector('#fin-qf').value);
    if (ok) { form.reset(); redraw(); }
  });
  let lastW = window.innerWidth;
  window.addEventListener('resize', debounce(() => {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    const a = document.activeElement;
    if (!root.isConnected || !root.querySelector('.fin') || hasOpenModal() || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    redraw();
  }, 250));
}
function lerConferencia(root) {
  F.cf.data = root.querySelector('#fin-cf-data')?.value || F.cf.data;
  F.cf.valor = (root.querySelector('#fin-cf-valor')?.value ?? F.cf.valor).trim();
}

// aberturas extras (outros módulos podem chamar)
nav.register('novaDespesa', (prefill) => abrirLancamento('despesa', { prefill: prefill || {} }));
nav.register('novaReceita', (prefill) => abrirLancamento('receita', { prefill: prefill || {} }));
