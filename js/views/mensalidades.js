// Mensalidades: cobranças dos alunos (mensalidade, matrícula, uniforme, avulso), baixa, recibo, renegociação.
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, num, fmtDate, fmtMonth, fmtMonthShort, norm, debounce, today, addMonths, addDays, monthKey, dueDate, diffDays, round2, sum, byName, uid,
} from '../util.js';
import {
  icon, pageHead, kpi, pill, empty, btn, on, formModal, confirmBox, toast, modal, avatar, waButton, copyText, exportCSV,
} from '../ui.js';
import * as R from '../rules.js';

const PAGE = 100;
const TIPOS = { mensalidade: 'Mensalidade', matricula: 'Matrícula', uniforme: 'Uniforme', avulso: 'Avulso' };
const EPS = 0.005;

// ---------------- estado do módulo ----------------
let ym = monthKey(today());
let modo = 'mes'; // 'mes' | 'atrasos'
let fStatus = 'todas';
let fTipo = '';
let fPlano = '';
let q = '';
let limite = PAGE;
const sel = new Set();
let curRoot = null;
const bound = new WeakSet();

// ---------------- abertura para outros módulos ----------------
nav.register('baixaMensalidade', (id) => baixa(id));
nav.register('novaCobranca', (alunoId) => novaCobranca(alunoId));
nav.register('recibo', (id) => recibo(id));
nav.register('editarMensalidade', (id) => editar(id));
nav.register('gerarMensalidades', (mes) => gerarMes(mes));
nav.register('renegociar', (ids) => renegociar(Array.isArray(ids) ? ids : [ids]));

// ---------------- helpers ----------------
function ctx() {
  const alunos = S.all('alunos');
  return {
    alunos,
    mapA: new Map(alunos.map((a) => [a.id, a])),
    planos: S.all('planos'),
    mapP: new Map(S.all('planos').map((p) => [p.id, p])),
    mens: S.all('mensalidades'),
    cfg: S.config(),
    hoje: today(),
  };
}
const joinObs = (...p) => p.filter((x) => x && String(x).trim()).join(' | ');
const n2 = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');
const fmtCPF = (s) => {
  const d = String(s || '').replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : String(s || '');
};
const nomeAluno = (a) => (a ? a.nome : 'Aluno removido');
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

// n-ésima parcela mensal a partir de uma data, respeitando o último dia do mês (31 -> 28 em fevereiro)
const venceNaParcela = (venc, i) => dueDate(addMonths(monthKey(venc), i), Number(String(venc).slice(8, 10)));
// divide um valor em N parcelas em centavos; a última absorve a diferença
function dividir(valor, n) {
  const base = round2(valor / n);
  const out = Array(n).fill(base);
  out[n - 1] = round2(valor - base * (n - 1));
  return out;
}

// valor por extenso (R$), até 999.999,99
const U = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CT = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
function ate999(n) {
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100, p = [];
  if (c) p.push(CT[c]);
  if (r) p.push(r < 20 ? U[r] : DZ[Math.floor(r / 10)] + (r % 10 ? ' e ' + U[r % 10] : ''));
  return p.join(' e ');
}
function inteiroExtenso(n) {
  if (n === 0) return 'zero';
  const mil = Math.floor(n / 1000), r = n % 1000;
  let s = '';
  if (mil) s = mil === 1 ? 'mil' : `${ate999(mil)} mil`;
  if (r) s += (s ? (r < 100 || r % 100 === 0 ? ' e ' : ' ') : '') + ate999(r);
  return s;
}
export function valorExtenso(v) {
  const t = Math.round((Number(v) || 0) * 100), r = Math.floor(t / 100), c = t % 100;
  if (r > 999999) return '';
  const p = [];
  if (r) p.push(`${inteiroExtenso(r)} ${r === 1 ? 'real' : 'reais'}`);
  if (c) p.push(`${inteiroExtenso(c)} ${c === 1 ? 'centavo' : 'centavos'}`);
  return p.join(' e ') || 'zero real';
}

// detalhamento do valor devido numa data (para baixa e tooltips)
function detalhe(m, dataPag, cfg) {
  const d = R.calcDevido({ ...m, status: 'aberta' }, dataPag, cfg);
  const dias = d.diasAtraso;
  const linhas = [`<div><span>Valor da cobrança</span><b>${money(d.principal)}</b></div>`];
  if (d.desconto > 0) linhas.push(`<div class="ok-t"><span>Desconto de pontualidade <small>(pagando até o vencimento)</small></span><b>− ${money(d.desconto)}</b></div>`);
  else if (Number(m.descontoPontualidade) > 0) linhas.push(`<div class="muted"><span>Desconto de pontualidade <small>(vale só até o vencimento)</small></span><b>${money(0)}</b></div>`);
  if (d.multa > 0) linhas.push(`<div class="warn-t"><span>Multa por atraso <small>(${Math.min(Number(cfg.multaPct) || 0, 2)}% uma vez)</small></span><b>+ ${money(d.multa)}</b></div>`);
  if (d.juros > 0) linhas.push(`<div class="warn-t"><span>Juros <small>(${String(cfg.jurosMesPct).replace('.', ',')}% ao mês, ${dias} dias)</small></span><b>+ ${money(d.juros)}</b></div>`);
  linhas.push(`<div class="mens-tot"><span>Total devido em ${fmtDate(dataPag)}</span><b>${money(d.total)}</b></div>`);
  let nota = '';
  if (dias > (cfg.diasTolerancia || 0)) nota = `${dias} dias de atraso: multa e juros aplicados.`;
  else if (dias > 0) nota = `${dias} dia(s) de atraso, dentro da tolerância de ${cfg.diasTolerancia} dias: sem multa e sem juros, mas sem o desconto de pontualidade.`;
  else if (d.desconto > 0) nota = 'Pagamento em dia: o desconto de pontualidade foi aplicado.';
  return { d, html: `<div class="mens-det">${linhas.join('')}</div>${nota ? `<p class="small muted mens-nota">${esc(nota)}</p>` : ''}` };
}

function tooltipDevido(d, m) {
  const p = [`Valor ${money(d.principal)}`];
  if (d.desconto) p.push(`desconto de pontualidade −${money(d.desconto)}`);
  if (d.multa) p.push(`multa +${money(d.multa)}`);
  if (d.juros) p.push(`juros +${money(d.juros)}`);
  p.push(`= ${money(d.total)}`);
  if (d.diasAtraso) p.push(`(${d.diasAtraso} dias de atraso)`);
  return p.join(' ');
}

async function withProgress(title, fn) {
  const m = modal({ title, size: 'sm', body: `<p class="muted small" data-pt>Preparando…</p><div class="bar"><i class="bar-brand" data-pb style="width:0%"></i></div>` });
  m.el.querySelector('[data-close]')?.remove();
  const upd = (i, n) => {
    const t = m.el.querySelector('[data-pt]'), b = m.el.querySelector('[data-pb]');
    if (t) t.textContent = `${i} de ${n}`;
    if (b) b.style.width = `${n ? Math.round((i / n) * 100) : 100}%`;
  };
  try { return await fn(upd); } finally { m.close(); }
}

// ---------------- filtros e cálculo da lista ----------------
function calcular(c) {
  const qq = norm(q.trim());
  const base = [];
  for (const m of c.mens) {
    const st = R.statusMensalidade(m, c.hoje);
    if (modo === 'atrasos') { if (st !== 'atrasada') continue; } else if (monthKey(m.vencimento) !== ym) continue;
    if (fTipo && m.tipo !== fTipo) continue;
    const a = c.mapA.get(m.alunoId);
    if (fPlano === '__sem' ? (a && a.planoId) : (fPlano && a?.planoId !== fPlano)) continue;
    if (qq && !norm(`${nomeAluno(a)} ${m.descricao || ''}`).includes(qq)) continue;
    base.push({ m, a, st, d: R.calcDevido(m, c.hoje, c.cfg) });
  }
  const counts = { todas: base.length, abertas: 0, atrasadas: 0, pagas: 0, canceladas: 0, negociadas: 0 };
  for (const r of base) {
    if (r.st === 'aberta' || r.st === 'vence-hoje') counts.abertas++;
    else if (r.st === 'atrasada') counts.atrasadas++;
    else if (r.st === 'paga') counts.pagas++;
    else if (r.st === 'cancelada') counts.canceladas++;
    else if (r.st === 'negociada') counts.negociadas++;
  }
  const passa = (r) => {
    if (modo === 'atrasos' || fStatus === 'todas') return true;
    if (fStatus === 'abertas') return r.st === 'aberta' || r.st === 'vence-hoje';
    if (fStatus === 'atrasadas') return r.st === 'atrasada';
    if (fStatus === 'pagas') return r.st === 'paga';
    if (fStatus === 'canceladas') return r.st === 'cancelada';
    if (fStatus === 'negociadas') return r.st === 'negociada';
    return true;
  };
  const rows = base.filter(passa).sort((x, y) => x.m.vencimento.localeCompare(y.m.vencimento) || nomeAluno(x.a).localeCompare(nomeAluno(y.a), 'pt-BR'));
  return { rows, counts };
}

// ---------------- HTML da tela ----------------
const statusOpts = [
  { id: 'todas', l: 'Todas' }, { id: 'abertas', l: 'Em aberto' }, { id: 'atrasadas', l: 'Atrasadas' },
  { id: 'pagas', l: 'Pagas' }, { id: 'canceladas', l: 'Canceladas' }, { id: 'negociadas', l: 'Negociadas' },
];

function sugestoesHTML(c) {
  const out = [];
  const mesAtual = monthKey(c.hoje);
  const prox = addMonths(mesAtual, 1);
  const args = { alunos: c.alunos, planos: c.planos, mensalidades: c.mens, cfg: c.cfg };
  const dias = diffDays(`${prox}-01`, c.hoje);
  const atual = R.planejarMensalidades(mesAtual, args).novas.length;
  if (atual) {
    out.push(`<div class="alert alert-warn mens-sug">${icon('alert', 18)}<div class="grow"><b>${atual} aluno(s) ativo(s) sem mensalidade de ${esc(fmtMonth(mesAtual))}</b><br><span class="small">Gere agora para não esquecer de cobrar.</span></div>${btn('Ver prévia', { act: 'gerar', kind: 'primary', small: true, data: { mes: mesAtual } })}</div>`);
  }
  if (dias <= 7) {
    const n = R.planejarMensalidades(prox, args).novas.length;
    if (n) {
      out.push(`<div class="alert alert-info mens-sug">${icon('calendar', 18)}<div class="grow"><b>Faltam ${dias} dia(s) para ${esc(fmtMonth(prox))}</b><br><span class="small">${n} mensalidade(s) ainda não foram geradas. Veja a prévia e confirme.</span></div>${btn('Gerar o mês seguinte', { act: 'gerar', kind: 'primary', small: true, data: { mes: prox } })}</div>`);
    }
  }
  return out.join('');
}

function kpisHTML(c) {
  if (modo === 'atrasos') {
    const at = c.mens.filter((m) => R.statusMensalidade(m, c.hoje) === 'atrasada');
    const dv = at.map((m) => R.calcDevido(m, c.hoje, c.cfg));
    const alunos = new Set(at.map((m) => m.alunoId)).size;
    const maior = at.reduce((mx, m) => Math.max(mx, diffDays(c.hoje, m.vencimento)), 0);
    const base = sum(at, (m) => m.valorBase), tot = sum(dv, (d) => d.total);
    return `<div class="mens-kpis">
      ${kpi({ label: 'Cobranças em atraso', value: String(at.length), sub: `${alunos} aluno(s)`, kind: at.length ? 'danger' : 'ok', icon: 'alert' })}
      ${kpi({ label: 'Valor original', value: money(base), sub: 'sem multa e juros', kind: 'info' })}
      ${kpi({ label: 'Valor atualizado hoje', value: money(tot), sub: `multa e juros: ${money(round2(tot - base))}`, kind: 'danger', icon: 'cash' })}
      ${kpi({ label: 'Maior atraso', value: `${maior} dias`, sub: maior > (c.cfg.bloquearAposDias || 15) ? 'acima do prazo de suspensão' : 'dentro do prazo', kind: maior > (c.cfg.bloquearAposDias || 15) ? 'danger' : 'warn', icon: 'clock' })}
    </div>`;
  }
  const ind = R.indicadores(ym, { alunos: c.alunos, planos: c.planos, mensalidades: c.mens, lancamentos: S.all('lancamentos') }, c.hoje, c.cfg);
  const doMes = c.mens.filter((m) => m.tipo === 'mensalidade' && monthKey(m.vencimento) === ym);
  const pagas = doMes.filter((m) => m.status === 'paga');
  const recebido = sum(pagas, (m) => m.valorPago);
  const abertas = doMes.filter((m) => ['aberta', 'vence-hoje'].includes(R.statusMensalidade(m, c.hoje)));
  const aReceber = sum(abertas, (m) => R.calcDevido(m, c.hoje, c.cfg).total);
  const atrasadas = doMes.filter((m) => R.statusMensalidade(m, c.hoje) === 'atrasada');
  const atrasoAtual = sum(atrasadas, (m) => R.calcDevido(m, c.hoje, c.cfg).total);
  const pctKind = ind.inadimplenciaPct >= 15 ? 'danger' : ind.inadimplenciaPct >= 5 ? 'warn' : 'ok';
  return `<p class="small muted mens-cap">Indicadores das mensalidades com vencimento em ${esc(fmtMonth(ym))}</p><div class="mens-kpis">
    ${kpi({ label: 'Faturado', value: money(ind.faturado), sub: `${doMes.filter((m) => m.status !== 'cancelada').length} mensalidades`, kind: 'brand', icon: 'receipt' })}
    ${kpi({ label: 'Recebido', value: money(recebido), sub: `${pagas.length} paga(s)`, kind: 'ok', icon: 'check' })}
    ${kpi({ label: 'A receber', value: money(aReceber), sub: `${abertas.length} ainda no prazo`, kind: 'info', icon: 'clock' })}
    ${kpi({ label: 'Em atraso', value: money(ind.valorAtraso), sub: atrasadas.length ? `${atrasadas.length} cobrança(s); com multa e juros: ${money(atrasoAtual)}` : 'nenhuma em atraso', kind: atrasadas.length ? 'danger' : 'ok', icon: 'alert' })}
    ${kpi({ label: 'Inadimplência', value: `${String(ind.inadimplenciaPct).replace('.', ',')}%`, sub: 'valor em atraso ÷ faturado', kind: pctKind })}
  </div>`;
}

function navHTML() {
  const mes = modo === 'mes';
  return `<div class="toolbar mens-nav">
    <div class="seg" role="group" aria-label="Visão">
      <button type="button" class="seg-b${mes ? ' on' : ''}" data-modo="mes">Por mês</button>
      <button type="button" class="seg-b${!mes ? ' on' : ''}" data-modo="atrasos">Todos os atrasos</button>
    </div>
    ${mes ? `<div class="row mens-mesnav">
      <button type="button" class="btn btn-ghost btn-icon" data-mnav="-1" aria-label="Mês anterior" title="Mês anterior">${icon('chevL', 18)}</button>
      <span class="mens-mes" aria-live="polite">${esc(fmtMonth(ym))}</span>
      <button type="button" class="btn btn-ghost btn-icon" data-mnav="1" aria-label="Próximo mês" title="Próximo mês">${icon('chevR', 18)}</button>
      <button type="button" class="btn btn-ghost" data-act="hoje">Hoje</button>
      <input type="month" id="mens-jump" value="${esc(ym)}" aria-label="Ir para o mês" title="Ir para o mês">
    </div>` : `<span class="muted small">Cobranças vencidas de qualquer mês, das mais antigas para as mais novas.</span>`}
  </div>`;
}

function filtrosHTML(c) {
  const planos = [...c.planos].sort(byName);
  return `<div class="toolbar">
    <div class="search">${icon('search', 16)}<input id="mens-q" type="text" inputmode="search" placeholder="Buscar aluno ou descrição" value="${esc(q)}" aria-label="Buscar aluno ou descrição" autocomplete="off"></div>
    <select id="mens-tipo" aria-label="Filtrar por tipo"><option value="">Todos os tipos</option>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}"${fTipo === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
    <select id="mens-plano" aria-label="Filtrar por plano"><option value="">Todos os planos</option>${planos.map((p) => `<option value="${esc(p.id)}"${fPlano === p.id ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}<option value="__sem"${fPlano === '__sem' ? ' selected' : ''}>Sem plano</option></select>
  </div>`;
}

function statusPill(r, c) {
  const { st, d } = r;
  if (st === 'atrasada') {
    const tol = d.diasAtraso <= (c.cfg.diasTolerancia || 0);
    return pill(`${tol ? 'Tolerância' : 'Atrasada'} · ${d.diasAtraso} d`, tol ? 'warn' : 'danger');
  }
  return pill(R.STATUS_MENS_LABEL[st], R.STATUS_MENS_KIND[st]);
}

function devidoCell(r) {
  const { m, st, d } = r;
  if (st === 'paga') {
    const enc = (Number(m.multaPaga) || 0) + (Number(m.jurosPagos) || 0);
    return `<td class="num mens-c-dev"><b>${money(m.valorPago)}</b><span class="mens-sub">pago em ${esc(fmtDate(m.pagoEm))} · ${esc(R.formaLabel(m.forma))}${enc > 0 ? ' · com encargos' : ''}</span></td>`;
  }
  if (st === 'cancelada' || st === 'negociada') return '<td class="num muted mens-c-dev">—</td>';
  let sub = '';
  if (d.multa || d.juros) sub = `multa ${money(d.multa)} + juros ${money(d.juros)}`;
  else if (st === 'atrasada') sub = 'em tolerância: sem multa';
  else if (d.desconto) sub = `cheio ${money(d.principal)} − desc. pontual. ${money(d.desconto)}`;
  return `<td class="num mens-c-dev" title="${esc(tooltipDevido(d, m))}"><b>${money(d.total)}</b>${sub ? `<span class="mens-sub">${esc(sub)}</span>` : ''}</td>`;
}

const DOTS = '<svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

function rowHTML(r, c) {
  const { m, a, st } = r;
  const checked = sel.has(m.id) ? ' checked' : '';
  const plano = a ? (c.mapP.get(a.planoId)?.nome || 'Sem plano') : '';
  const aberta = st === 'aberta' || st === 'vence-hoje' || st === 'atrasada';
  const refMes = m.tipo === 'mensalidade' || m.tipo === 'uniforme' ? ` · ref. ${fmtMonthShort(m.competencia || monthKey(m.vencimento))}` : '';
  const who = `<span class="who">${avatar(nomeAluno(a), 34)}<span><b>${esc(nomeAluno(a))}</b><small>${esc(plano || (a ? '' : 'cadastro apagado'))}</small></span></span>`;
  const acoes = [];
  if (aberta) {
    acoes.push(btn('Dar baixa', { act: 'baixa', kind: 'primary', small: true, data: { id: m.id } }));
    if (a) acoes.push(btn('', { act: 'cobrar', ic: 'whats', small: true, title: 'Cobrar no WhatsApp', data: { id: m.id } }));
  } else if (st === 'paga') {
    acoes.push(btn('Recibo', { act: 'recibo', small: true, ic: 'receipt', data: { id: m.id } }));
  }
  acoes.push(`<button type="button" class="btn btn-ghost btn-sm btn-icon" data-act="menu" data-id="${esc(m.id)}" title="Mais ações" aria-label="Mais ações">${DOTS}</button>`);
  return `<tr data-row="${esc(m.id)}"${checked ? ' class="mens-sel"' : ''}>
    <td class="mens-c-chk"><input type="checkbox" class="mens-chk" data-id="${esc(m.id)}"${checked} aria-label="Selecionar cobrança de ${esc(nomeAluno(a))}"></td>
    <td class="nowrap mens-c-venc">${esc(fmtDate(m.vencimento))}</td>
    <td class="mens-c-who">${a ? `<button type="button" class="mens-who" data-act="aluno" data-aluno="${esc(a.id)}" title="Abrir ficha do aluno">${who}</button>` : who}
      <span class="mens-mid">${esc(m.descricao || TIPOS[m.tipo])}</span><span class="mens-mob">${esc(fmtDate(m.vencimento))} · ${esc(R.STATUS_MENS_LABEL[st])}${st === 'atrasada' ? ` (${r.d.diasAtraso} d)` : ''}</span></td>
    <td class="mens-c-desc">${esc(m.descricao || '—')}<span class="mens-sub">${esc(TIPOS[m.tipo] || m.tipo)}${esc(refMes)}${m.obs ? ' · ' + esc(m.obs) : ''}</span></td>
    <td class="num mens-c-base">${money(m.valorBase)}${st !== 'paga' && Number(m.descontoPontualidade) > 0 ? `<span class="mens-sub">desc. ${money(m.descontoPontualidade)} até o venc.</span>` : ''}</td>
    ${devidoCell(r)}
    <td class="mens-c-st">${statusPill(r, c)}</td>
    <td class="mens-c-act"><div class="mens-act">${acoes.join('')}</div></td>
  </tr>`;
}

function totaisHTML(rows) {
  const vivas = rows.filter((r) => !['cancelada', 'negociada'].includes(r.st));
  const base = sum(vivas, (r) => r.m.valorBase);
  const receber = sum(vivas.filter((r) => r.st !== 'paga'), (r) => r.d.total);
  const recebido = sum(rows.filter((r) => r.st === 'paga'), (r) => r.m.valorPago);
  return `<div class="mens-foot" aria-label="Totais do filtro">
    <span><b>${rows.length}</b> cobrança(s)</span>
    <span>Valor das cobranças <b>${money(base)}</b></span>
    <span>A receber hoje <b>${money(receber)}</b></span>
    <span>Recebido <b>${money(recebido)}</b></span>
  </div>`;
}

function bulkHTML() {
  if (!sel.size) return '';
  return `<div class="mens-bulk" role="region" aria-label="Ações em lote">
    <b>${sel.size} selecionada(s)</b>
    <button type="button" class="btn btn-ghost btn-sm" data-bulk="venc">${icon('calendar', 14)}<span>Mudar vencimento</span></button>
    <button type="button" class="btn btn-ghost btn-sm" data-bulk="renegociar">${icon('swap', 14)}<span>Renegociar</span></button>
    <button type="button" class="btn btn-ghost btn-sm danger-t" data-bulk="cancelar">${icon('x', 14)}<span>Cancelar cobranças</span></button>
    <button type="button" class="btn btn-link btn-sm" data-bulk="limpar">Limpar seleção</button>
  </div>`;
}

function resultadoHTML(c) {
  const { rows, counts } = calcular(c);
  const seg = modo === 'atrasos' ? '' : `<div class="mens-segs"><div class="seg" role="group" aria-label="Situação">${statusOpts.filter((o) => o.id === 'todas' || o.id === fStatus || counts[o.id]).map((o) => `<button type="button" class="seg-b${fStatus === o.id ? ' on' : ''}" data-st="${o.id}">${esc(o.l)}${counts[o.id] ? ` <span class="mens-n">${counts[o.id]}</span>` : ''}</button>`).join('')}</div></div>`;
  let corpo;
  if (!rows.length) {
    const filtrando = q || fTipo || fPlano || (modo === 'mes' && fStatus !== 'todas');
    corpo = empty(
      modo === 'atrasos' ? (filtrando ? 'Nenhum atraso com esses filtros' : 'Nenhuma cobrança em atraso') : (filtrando ? 'Nada encontrado com esses filtros' : `Nenhuma cobrança em ${fmtMonth(ym)}`),
      modo === 'atrasos' ? (filtrando ? 'Limpe os filtros para ver todos os atrasos.' : 'Todos os alunos estão em dia. Bom trabalho!') : (filtrando ? 'Limpe os filtros ou troque de mês.' : 'Gere as mensalidades do mês para começar a cobrar.'),
      filtrando ? btn('Limpar filtros', { act: 'limpar', kind: 'ghost' }) : (modo === 'mes' ? btn('Gerar mensalidades do mês', { act: 'gerar', kind: 'primary', ic: 'plus', data: { mes: ym } }) : ''),
    );
    return `<div id="mens-bulk">${bulkHTML()}</div>${seg}<section class="card">${corpo}</section>`;
  }
  const vis = rows.slice(0, limite);
  const todosSel = rows.length && rows.every((r) => sel.has(r.m.id));
  corpo = `<div class="scroll-x"><table class="tbl mens-tbl">
    <thead><tr>
      <th class="mens-c-chk"><input type="checkbox" id="mens-all" aria-label="Selecionar todas as cobranças do filtro"${todosSel ? ' checked' : ''}></th>
      <th class="mens-c-venc">Vencimento</th><th>Aluno</th><th class="mens-c-desc">Descrição</th><th class="num mens-c-base">Valor</th><th class="num">Devido hoje</th><th class="mens-c-st">Situação</th><th><span class="mens-sr">Ações</span></th>
    </tr></thead>
    <tbody>${vis.map((r) => rowHTML(r, c)).join('')}</tbody></table></div>
    ${rows.length > vis.length ? `<div class="mens-more">${btn(`Mostrar mais ${Math.min(PAGE, rows.length - vis.length)} (faltam ${rows.length - vis.length})`, { act: 'mais', kind: 'ghost' })}</div>` : ''}
    ${totaisHTML(rows)}`;
  return `<div id="mens-bulk">${bulkHTML()}</div>${seg}<section class="card card-flush">${corpo}</section>`;
}

// ---------------- view ----------------
export const view = {
  id: 'mensalidades', label: 'Mensalidades', icon: 'cash', group: 'Dinheiro',
  badge: () => {
    const hoje = today();
    return S.all('mensalidades').reduce((n, m) => n + (m.tipo === 'mensalidade' && R.statusMensalidade(m, hoje) === 'atrasada' ? 1 : 0), 0);
  },
  render(root) {
    curRoot = root;
    const c = ctx();
    const acoes = btn('Nova cobrança', { act: 'nova', kind: 'ghost', ic: 'plus' }) + btn('Gerar mensalidades', { act: 'gerar', kind: 'primary', ic: 'refresh', data: { mes: modo === 'mes' ? ym : monthKey(c.hoje) } }) + btn('Exportar CSV', { act: 'csv', ic: 'download' });
    root.innerHTML = pageHead('Mensalidades', 'Cobranças dos alunos: mensalidade, matrícula, uniforme e avulsas. Dê baixa, cobre no WhatsApp e emita recibos.', acoes)
      + sugestoesHTML(c) + navHTML() + kpisHTML(c) + filtrosHTML(c) + `<div id="mens-res">${resultadoHTML(c)}</div>`;
    if (bound.has(root)) return;
    bound.add(root);
    bindEventos(root);
  },
};

function redraw() { if (curRoot) view.render(curRoot); }
function redrawRes() { const el = curRoot?.querySelector('#mens-res'); if (el) el.innerHTML = resultadoHTML(ctx()); }
function resetSel() { sel.clear(); limite = PAGE; }

function bindEventos(root) {
  root.addEventListener('input', debounce((e) => {
    if (e.target.id === 'mens-q') { q = e.target.value; limite = PAGE; sel.clear(); redrawRes(); }
  }, 120));
  on(root, 'change', '#mens-tipo', (e, el) => { fTipo = el.value; resetSel(); redraw(); });
  on(root, 'change', '#mens-plano', (e, el) => { fPlano = el.value; resetSel(); redraw(); });
  on(root, 'change', '#mens-jump', (e, el) => { if (/^\d{4}-\d{2}$/.test(el.value)) { ym = el.value; resetSel(); redraw(); } });
  on(root, 'click', '[data-mnav]', (e, el) => { ym = addMonths(ym, Number(el.dataset.mnav)); resetSel(); redraw(); });
  on(root, 'click', '[data-act="hoje"]', () => { ym = monthKey(today()); resetSel(); redraw(); });
  on(root, 'click', '[data-modo]', (e, el) => { modo = el.dataset.modo; resetSel(); redraw(); });
  on(root, 'click', '[data-st]', (e, el) => { fStatus = el.dataset.st; resetSel(); redraw(); });
  on(root, 'click', '[data-act="limpar"]', () => { q = ''; fTipo = ''; fPlano = ''; fStatus = 'todas'; resetSel(); redraw(); });
  on(root, 'click', '[data-act="mais"]', () => { limite += PAGE; redrawRes(); });
  on(root, 'click', '[data-act="gerar"]', (e, el) => gerarMes(el.dataset.mes || ym));
  on(root, 'click', '[data-act="nova"]', () => novaCobranca());
  on(root, 'click', '[data-act="csv"]', () => exportar());
  on(root, 'click', '[data-act="baixa"]', (e, el) => baixa(el.dataset.id));
  on(root, 'click', '[data-act="cobrar"]', (e, el) => nav.open('cobrarWhats', el.dataset.id));
  on(root, 'click', '[data-act="recibo"]', (e, el) => recibo(el.dataset.id));
  on(root, 'click', '[data-act="menu"]', (e, el) => menuLinha(el.dataset.id));
  on(root, 'click', '[data-act="aluno"]', (e, el) => nav.open('aluno', el.dataset.aluno));
  on(root, 'change', '.mens-chk', (e, el) => {
    if (el.checked) sel.add(el.dataset.id); else sel.delete(el.dataset.id);
    el.closest('tr')?.classList.toggle('mens-sel', el.checked);
    const b = root.querySelector('#mens-bulk'); if (b) b.innerHTML = bulkHTML();
    const all = root.querySelector('#mens-all');
    if (all) all.checked = calcular(ctx()).rows.every((r) => sel.has(r.m.id));
  });
  on(root, 'change', '#mens-all', (e, el) => {
    const { rows } = calcular(ctx());
    if (el.checked) rows.forEach((r) => sel.add(r.m.id)); else rows.forEach((r) => sel.delete(r.m.id));
    redrawRes();
  });
  on(root, 'click', '[data-bulk]', (e, el) => {
    const ids = [...sel];
    const k = el.dataset.bulk;
    if (k === 'limpar') { sel.clear(); redrawRes(); }
    else if (k === 'cancelar') cancelar(ids);
    else if (k === 'venc') mudarVencimento(ids);
    else if (k === 'renegociar') renegociar(ids);
  });
}

// ---------------- menu da linha ----------------
function menuLinha(id) {
  const m = S.get('mensalidades', id);
  if (!m) return;
  const c = ctx();
  const st = R.statusMensalidade(m, c.hoje);
  const a = c.mapA.get(m.alunoId);
  const it = [];
  const add = (k, l, ic, danger = false) => it.push({ k, l, ic, danger });
  if (st === 'aberta' || st === 'vence-hoje' || st === 'atrasada') {
    add('baixa', 'Dar baixa (registrar pagamento)', 'check');
    if (a) add('cobrar', 'Cobrar no WhatsApp', 'whats');
    add('editar', 'Editar valor, vencimento ou descrição', 'edit');
    if (st === 'atrasada') add('renegociar', 'Renegociar dívida', 'swap');
    add('cancelar', 'Cancelar cobrança', 'x', true);
    add('excluir', 'Excluir cobrança', 'trash', true);
  } else if (st === 'paga') {
    add('recibo', 'Ver recibo', 'receipt');
    add('confirmacao', 'Enviar confirmação de pagamento', 'whats');
    add('estornar', 'Estornar pagamento', 'refresh', true);
  } else if (st === 'cancelada') {
    add('reativar', 'Reativar cobrança', 'refresh');
  } else if (st === 'negociada') {
    add('desfazer', 'Desfazer renegociação', 'refresh', true);
  }
  if (a) add('aluno', 'Abrir ficha do aluno', 'user');
  const acoes = {
    baixa, editar, recibo, renegociar: (x) => renegociar([x]), estornar, reativar, desfazer: desfazerAcordo,
    cobrar: (x) => nav.open('cobrarWhats', x), cancelar: (x) => cancelar([x]), excluir,
    confirmacao: (x) => confirmacaoModal(x), aluno: () => nav.open('aluno', m.alunoId),
  };
  modal({
    title: nomeAluno(a), subtitle: `${m.descricao || TIPOS[m.tipo]} · vence em ${fmtDate(m.vencimento)} · ${money(m.valorBase)}`, size: 'sm',
    body: `<div class="stack-sm">${it.map((i) => `<button type="button" class="btn btn-ghost mens-mi${i.danger ? ' danger-t' : ''}" data-m="${i.k}">${icon(i.ic, 16)}<span>${esc(i.l)}</span></button>`).join('')}</div>`,
    actions: [{ label: 'Fechar' }],
    onOpen: (el, close) => {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        close();
        acoes[b.dataset.m]?.(id);
      });
    },
  });
}

// ---------------- DAR BAIXA ----------------
function baixa(id) {
  const m = S.get('mensalidades', id);
  if (!m) return toast('Cobrança não encontrada.', 'warn');
  if (m.status !== 'aberta') return toast(m.status === 'paga' ? 'Esta cobrança já foi paga.' : 'Só cobranças em aberto podem receber baixa.', 'warn');
  const cfg = S.config();
  const hoje = today();
  const a = S.get('alunos', m.alunoId);
  const { d } = detalhe(m, hoje, cfg);
  const cab = `<div class="who mens-baixa-h">${avatar(nomeAluno(a), 40)}<span><b>${esc(nomeAluno(a))}</b><small>${esc(m.descricao || TIPOS[m.tipo])} · vence em ${esc(fmtDate(m.vencimento))}</small></span></div><div id="mb-det"></div>`;
  const fields = [
    { name: 'data', label: 'Data do pagamento', type: 'date', required: true, value: hoje, max: hoje },
    { name: 'forma', label: 'Forma de pagamento', type: 'select', required: true, options: R.FORMAS, value: 'pix' },
    { name: 'valor', label: 'Valor recebido', type: 'money', required: true, value: d.total.toFixed(2) },
    { name: 'obs', label: 'Observação', type: 'text', placeholder: 'Opcional' },
  ];
  formModal({
    title: 'Dar baixa', subtitle: 'Registrar o pagamento desta cobrança', fields, cols: 2, size: 'md', submitLabel: 'Registrar pagamento',
    bodyBefore: cab, bodyAfter: '<div id="mb-dif"></div>',
    onOpen: (el) => {
      const dataEl = el.querySelector('#f_data'), valEl = el.querySelector('#f_valor');
      let editado = false;
      const dif = () => {
        const tot = detalhe(m, dataEl.value || hoje, cfg).d.total;
        const rec = num(valEl.value);
        const df = round2(tot - rec);
        const box = el.querySelector('#mb-dif');
        if (dataEl.value > hoje) box.innerHTML = `<div class="alert alert-warn">${icon('alert', 16)}<span>A data do pagamento não pode ser no futuro.</span></div>`;
        else if (df > EPS) box.innerHTML = `<div class="alert alert-warn">${icon('alert', 16)}<span>Faltam ${money(df)} para quitar. Ao salvar, vou perguntar o que fazer com a diferença.</span></div>`;
        else if (df < -EPS) box.innerHTML = `<div class="alert alert-info">${icon('info', 16)}<span>O valor recebido é ${money(-df)} maior que o devido.</span></div>`;
        else box.innerHTML = '';
      };
      const upd = () => {
        const dp = dataEl.value || hoje;
        const r = detalhe(m, dp, cfg);
        el.querySelector('#mb-det').innerHTML = r.html;
        if (!editado) valEl.value = r.d.total.toFixed(2).replace('.', ',');
        dif();
      };
      dataEl.addEventListener('input', upd);
      dataEl.addEventListener('change', upd);
      valEl.addEventListener('input', () => { editado = true; dif(); });
      upd();
    },
    onSave: (v) => salvarBaixa(m, v, cfg, hoje),
  });
}

function askParcial({ total, recebido, diff }) {
  return new Promise((resolve) => {
    let decided = false;
    const venc0 = addDays(today(), 7);
    modal({
      title: 'Pagamento menor que o devido', size: 'md',
      body: `<p>Total devido: <b>${money(total)}</b>. Recebido: <b>${money(recebido)}</b>. Diferença: <b>${money(diff)}</b>.</p>
        <div class="stack-sm mens-opts" style="margin-top:12px">
          <label class="check"><input type="radio" name="mp-modo" value="desconto" checked><span><b>Foi um abatimento ou desconto.</b> A cobrança fica quitada e a diferença é anotada na observação.</span></label>
          <label class="check"><input type="radio" name="mp-modo" value="saldo"><span><b>Manter a diferença em aberto.</b> A cobrança fica paga pelo valor recebido e uma nova cobrança avulsa de ${money(diff)} é criada.</span></label>
          <div class="field" id="mp-venc-box" hidden><label for="mp-venc">Vencimento do saldo</label><input type="date" id="mp-venc" value="${venc0}"></div>
        </div>`,
      actions: [
        { label: 'Voltar', kind: 'ghost', onClick: () => { decided = true; resolve(null); } },
        {
          label: 'Continuar', kind: 'primary',
          onClick: (close, el) => {
            const modoSel = el.querySelector('input[name="mp-modo"]:checked')?.value || 'desconto';
            const venc = el.querySelector('#mp-venc').value;
            if (modoSel === 'saldo' && !venc) { toast('Informe o vencimento do saldo.', 'warn'); return false; }
            decided = true;
            resolve({ modo: modoSel, venc });
          },
        },
      ],
      onOpen: (el) => {
        el.addEventListener('change', (e) => { if (e.target.name === 'mp-modo') el.querySelector('#mp-venc-box').hidden = e.target.value !== 'saldo'; });
      },
      onClose: () => { if (!decided) resolve(null); },
    });
  });
}

async function salvarBaixa(m, v, cfg, hoje) {
  const fresh = S.get('mensalidades', m.id);
  if (!fresh || fresh.status !== 'aberta') { toast('Esta cobrança mudou. Feche e abra de novo.', 'warn'); return false; }
  if (!v.data) { toast('Informe a data do pagamento.', 'warn'); return false; }
  if (v.data > hoje) { toast('A data do pagamento não pode ser no futuro.', 'warn'); return false; }
  const d = R.calcDevido(fresh, v.data, cfg);
  const recebido = round2(v.valor === '' ? d.total : v.valor);
  if (!(recebido > 0)) { toast('Informe o valor recebido (maior que zero).', 'warn'); return false; }
  if (!v.forma) { toast('Escolha a forma de pagamento.', 'warn'); return false; }
  const diff = round2(d.total - recebido);
  let multa = d.multa, juros = d.juros;
  const notas = [];
  let saldoDoc = null;
  if (diff > EPS) {
    const esc1 = await askParcial({ total: d.total, recebido, diff });
    if (!esc1) return false;
    if (esc1.modo === 'desconto') {
      // o abatimento perdoa primeiro os juros, depois a multa, depois o principal
      let resto = diff;
      const j = Math.min(juros, resto); juros = round2(juros - j); resto = round2(resto - j);
      const mu = Math.min(multa, resto); multa = round2(multa - mu); resto = round2(resto - mu);
      notas.push(`Abatimento de ${money(diff)} concedido no pagamento (devido ${money(d.total)}, recebido ${money(recebido)})`);
    } else {
      // o valor recebido quita primeiro juros e multa, depois o principal
      let rest = recebido;
      const j = Math.min(juros, rest); rest = round2(rest - j);
      const mu = Math.min(multa, rest);
      juros = j; multa = mu;
      const uni = fresh.tipo === 'uniforme';
      saldoDoc = {
        id: `${fresh.id}_saldo_${Date.now().toString(36)}`,
        alunoId: fresh.alunoId, tipo: uni ? 'uniforme' : 'avulso', competencia: monthKey(esc1.venc), vencimento: esc1.venc,
        valorBase: diff, descontoPontualidade: 0, descricao: `Saldo de ${fresh.descricao || TIPOS[fresh.tipo]}`, status: 'aberta',
        obs: `Saldo de pagamento parcial (cobrança de ${fmtDate(fresh.vencimento)}; recebido ${money(recebido)} de ${money(d.total)})`,
        origemId: fresh.id,
        ...(uni && fresh.refId ? { refId: fresh.refId } : {}),
      };
      notas.push(`Pagamento parcial: recebido ${money(recebido)} de ${money(d.total)}; saldo de ${money(diff)} em nova cobrança`);
    }
  } else if (diff < -EPS) {
    const ok = await confirmBox({ title: 'Valor maior que o devido', message: `Você informou ${money(recebido)}, que é ${money(-diff)} a mais que o devido (${money(d.total)}). Registrar mesmo assim?`, confirmLabel: 'Registrar mesmo assim' });
    if (!ok) return false;
    notas.push(`Recebido ${money(-diff)} a mais que o devido (${money(d.total)})`);
  }
  const doc = {
    ...S.clone(fresh), status: 'paga', pagoEm: v.data, forma: v.forma, valorPago: recebido,
    descontoAplicado: d.desconto, multaPaga: multa, jurosPagos: juros,
    obs: joinObs(fresh.obs, ...notas, v.obs),
  };
  if (saldoDoc) doc.saldoId = saldoDoc.id;
  try {
    if (saldoDoc) await S.save('mensalidades', saldoDoc);
    await S.save('mensalidades', doc);
  } catch (e) {
    console.error(e);
    toast('Não foi possível salvar o pagamento. Tente de novo.', 'danger');
    return false;
  }
  toast(`Pagamento de ${money(recebido)} registrado.`);
  confirmacaoModal(doc.id, true);
  return undefined;
}

function msgPagamento(m, a, cfg) {
  const pg = a ? R.pagador(a) : { nome: '' };
  const vars = {
    nome: R.primeiroNome(pg.nome), arena: cfg.arena, pix: cfg.pix || '',
    mes: m.tipo === 'mensalidade' ? fmtMonth(m.competencia) : (m.descricao || 'cobrança'),
    vencimento: fmtDate(m.vencimento), valor: money(m.valorPago), valor_atualizado: money(m.valorPago),
    principal: money(m.valorBase), multa: money(m.multaPaga || 0), juros: money(m.jurosPagos || 0),
  };
  return R.renderTemplate(cfg.templates.pagamento, vars);
}

function confirmacaoModal(id, recemPago = false) {
  const m = S.get('mensalidades', id);
  if (!m || m.status !== 'paga') return;
  const cfg = S.config();
  const a = S.get('alunos', m.alunoId);
  const pg = a ? R.pagador(a) : null;
  const msg = msgPagamento(m, a, cfg);
  modal({
    title: recemPago ? 'Pagamento registrado' : 'Confirmação de pagamento', size: 'sm',
    body: `${recemPago ? `<div class="alert alert-ok">${icon('check', 18)}<span>${money(m.valorPago)} de ${esc(nomeAluno(a))} (${esc(R.formaLabel(m.forma))}) em ${esc(fmtDate(m.pagoEm))}.</span></div>` : ''}
      <p class="small muted" style="margin:12px 0 6px">Mensagem para ${esc(pg?.nome || 'o pagador')}:</p>
      <div class="mens-msg">${esc(msg)}</div>
      <div class="row" style="margin-top:12px">${waButton(pg?.telefone, msg, 'Enviar confirmação', { small: false, kind: 'primary' })}</div>`,
    actions: [{ label: 'Fechar' }, { label: 'Ver recibo', kind: 'ghost', onClick: () => { recibo(id); } }],
  });
}

// ---------------- RECIBO ----------------
function reciboTexto(m, a, cfg) {
  const pg = a ? R.pagador(a) : { nome: 'Aluno removido', cpf: '', responsavel: false };
  const num_ = `${String(m.pagoEm).replace(/-/g, '')}-${String(m.id).slice(-5).toUpperCase()}`;
  const venda = Number(m.valorBase) || 0, desc = Number(m.descontoAplicado) || 0, mu = Number(m.multaPaga) || 0, ju = Number(m.jurosPagos) || 0;
  const esperado = round2(venda - desc + mu + ju);
  const dif = round2(esperado - (Number(m.valorPago) || 0));
  const saldo = m.saldoId ? S.get('mensalidades', m.saldoId) : null;
  const L = [];
  L.push(`RECIBO Nº ${num_}`, '', cfg.arena || 'Arena');
  const end = [cfg.endereco, cfg.cidade].filter(Boolean).join(' - ');
  if (end) L.push(end);
  if (cfg.whatsapp) L.push(`WhatsApp: ${cfg.whatsapp}`);
  L.push('', '------------------------------', '');
  L.push(`Recebemos de ${pg.nome}${pg.cpf ? ` (CPF ${fmtCPF(pg.cpf)})` : ''}`);
  L.push(`a quantia de ${money(m.valorPago)} (${valorExtenso(m.valorPago)}),`);
  L.push(`referente a: ${m.descricao || TIPOS[m.tipo]}${m.tipo === 'mensalidade' ? ` - competência ${fmtMonth(m.competencia)}` : ''}.`);
  if (a) L.push(`Aluno(a): ${a.nome}`);
  L.push('', `Valor da cobrança: ${money(venda)}`);
  if (desc > 0) L.push(`(-) Desconto de pontualidade: ${money(desc)}`);
  if (mu > 0) L.push(`(+) Multa por atraso: ${money(mu)}`);
  if (ju > 0) L.push(`(+) Juros: ${money(ju)}`);
  if (saldo) L.push(`(-) Saldo em aberto em outra cobrança: ${money(saldo.valorBase)}`);
  else if (dif > EPS) L.push(`(-) Abatimento concedido: ${money(dif)}`);
  else if (dif < -EPS) L.push(`(+) Valor adicional recebido: ${money(-dif)}`);
  L.push(`VALOR RECEBIDO: ${money(m.valorPago)}`);
  L.push(`Forma de pagamento: ${R.formaLabel(m.forma)}`);
  L.push(`Data do pagamento: ${fmtDate(m.pagoEm)}`, '');
  L.push(saldo ? `Pagamento parcial. O saldo de ${money(saldo.valorBase)} segue em aberto (vencimento ${fmtDate(saldo.vencimento)}).` : 'Declaramos quitada a cobrança acima.');
  L.push('', cfg.arena || 'Arena');
  return L.join('\n');
}

function recibo(id) {
  const m = S.get('mensalidades', id);
  if (!m) return toast('Cobrança não encontrada.', 'warn');
  if (m.status !== 'paga') return toast('Só cobranças pagas têm recibo. Dê baixa primeiro.', 'warn');
  const cfg = S.config();
  const a = S.get('alunos', m.alunoId);
  const pg = a ? R.pagador(a) : null;
  const texto = reciboTexto(m, a, cfg);
  const msgWa = `${texto}`;
  modal({
    title: 'Recibo', subtitle: `${nomeAluno(a)} · ${money(m.valorPago)}`, size: 'md',
    body: `<div class="mens-recibo" tabindex="0" aria-label="Texto do recibo">${esc(texto)}</div>
      <div class="row" style="margin-top:12px">${pg?.responsavel ? `<span class="small muted">Pagador: responsável ${esc(pg.nome)}</span>` : ''}${waButton(pg?.telefone, msgWa, 'Enviar no WhatsApp', { small: false })}</div>`,
    actions: [
      { label: 'Fechar', kind: 'ghost' },
      { label: 'Copiar recibo', kind: 'primary', onClick: async () => { await copyText(texto, 'Recibo copiado'); return false; } },
    ],
  });
}

// ---------------- ESTORNAR / CANCELAR / REATIVAR / EXCLUIR / EDITAR ----------------
async function estornar(id) {
  const m = S.get('mensalidades', id);
  if (!m || m.status !== 'paga') return toast('Só pagamentos registrados podem ser estornados.', 'warn');
  const saldo = m.saldoId ? S.get('mensalidades', m.saldoId) : null;
  if (saldo && saldo.status === 'paga') return toast('O saldo desta cobrança já foi pago. Estorne primeiro o pagamento do saldo.', 'warn');
  const ok = await confirmBox({
    title: 'Estornar pagamento',
    message: `O pagamento de ${money(m.valorPago)} (${fmtDate(m.pagoEm)}) será desfeito e a cobrança volta para "em aberto".${saldo && saldo.status === 'aberta' ? ` O saldo de ${money(saldo.valorBase)} criado no pagamento parcial também será cancelado.` : ''}`,
    confirmLabel: 'Estornar pagamento', danger: true,
  });
  if (!ok) return;
  try {
    const c = S.clone(m);
    ['pagoEm', 'forma', 'valorPago', 'descontoAplicado', 'multaPaga', 'jurosPagos', 'saldoId'].forEach((k) => delete c[k]);
    c.status = 'aberta';
    c.obs = joinObs(m.obs, `Pagamento de ${money(m.valorPago)} estornado em ${fmtDate(today())}`);
    if (saldo && saldo.status === 'aberta') await S.save('mensalidades', { ...S.clone(saldo), status: 'cancelada', obs: joinObs(saldo.obs, `Cancelada: pagamento original estornado em ${fmtDate(today())}`) });
    await S.save('mensalidades', c);
    toast('Pagamento estornado. A cobrança voltou para em aberto.');
  } catch (e) { console.error(e); toast('Não foi possível estornar. Tente de novo.', 'danger'); }
}

function cancelar(ids) {
  const ms = ids.map((i) => S.get('mensalidades', i)).filter(Boolean);
  const ab = ms.filter((m) => m.status === 'aberta');
  if (!ab.length) return toast(ms.some((m) => m.status === 'paga') ? 'Cobranças pagas não podem ser canceladas. Estorne o pagamento antes.' : 'Nenhuma cobrança em aberto para cancelar.', 'warn');
  const ignoradas = ms.length - ab.length;
  modal({
    title: ab.length === 1 ? 'Cancelar cobrança' : `Cancelar ${ab.length} cobranças`, size: 'md',
    body: `<div class="alert alert-warn">${icon('alert', 16)}<span>Total que deixa de ser cobrado: <b>${money(sum(ab, (m) => m.valorBase))}</b>. A cobrança continua no histórico como "cancelada".${ignoradas ? ` ${ignoradas} selecionada(s) não está(ão) em aberto e será(ão) ignorada(s).` : ''}</span></div>
      <div class="field" style="margin-top:12px"><label for="mc-motivo">Motivo do cancelamento <i class="req">*</i></label><textarea id="mc-motivo" rows="3" placeholder="Ex.: aluno trancou a matrícula, cobrança lançada por engano"></textarea></div>`,
    actions: [
      { label: 'Voltar', kind: 'ghost' },
      {
        label: ab.length === 1 ? 'Cancelar cobrança' : 'Cancelar cobranças', kind: 'danger',
        onClick: async (close, el) => {
          const motivo = el.querySelector('#mc-motivo').value.trim();
          if (!motivo) { toast('Escreva o motivo do cancelamento.', 'warn'); return false; }
          const docs = ab.map((m) => ({ ...S.clone(m), status: 'cancelada', obs: joinObs(m.obs, `Cancelada em ${fmtDate(today())}: ${motivo}`) }));
          try {
            if (docs.length > 3) await withProgress('Cancelando cobranças', (u) => S.saveMany('mensalidades', docs, u)); else await S.saveMany('mensalidades', docs);
            sel.clear();
            toast(docs.length === 1 ? 'Cobrança cancelada.' : `${docs.length} cobranças canceladas.`);
          } catch (e) { console.error(e); toast('Não foi possível cancelar. Tente de novo.', 'danger'); return false; }
          return undefined;
        },
      },
    ],
  });
}

async function reativar(id) {
  const m = S.get('mensalidades', id);
  if (!m || m.status !== 'cancelada') return;
  const ok = await confirmBox({ title: 'Reativar cobrança', message: `A cobrança de ${money(m.valorBase)} volta para "em aberto" e passa a ser cobrada de novo.`, confirmLabel: 'Reativar' });
  if (!ok) return;
  await S.save('mensalidades', { ...S.clone(m), status: 'aberta', obs: joinObs(m.obs, `Reativada em ${fmtDate(today())}`) });
  toast('Cobrança reativada.');
}

async function excluir(id) {
  const m = S.get('mensalidades', id);
  if (!m) return;
  if (m.status !== 'aberta' || m.pagoEm) return toast('Só cobranças em aberto e sem pagamento podem ser excluídas. Para as demais, cancele ou estorne.', 'warn');
  const ok = await confirmBox({
    title: 'Excluir cobrança',
    message: `Excluir de vez a cobrança "${m.descricao || TIPOS[m.tipo]}" de ${money(m.valorBase)}? Isso não pode ser desfeito.${m.refId ? ' Ela está ligada a um pedido de uniforme, que ficará sem cobrança.' : ''} Se só quer parar de cobrar, prefira cancelar.`,
    confirmLabel: 'Excluir', danger: true,
  });
  if (!ok) return;
  try { await S.remove('mensalidades', id); sel.delete(id); toast('Cobrança excluída.'); } catch (e) { console.error(e); toast('Não foi possível excluir.', 'danger'); }
}

function editar(id) {
  const m = S.get('mensalidades', id);
  if (!m) return toast('Cobrança não encontrada.', 'warn');
  if (m.status !== 'aberta') return toast(m.status === 'paga' ? 'Cobrança paga não pode ser editada. Estorne o pagamento antes.' : 'Só cobranças em aberto podem ser editadas.', 'warn');
  const a = S.get('alunos', m.alunoId);
  const mens = m.tipo === 'mensalidade';
  const fields = [
    { name: 'descricao', label: 'Descrição', type: 'text', required: true, span: 2 },
    { name: 'valorBase', label: 'Valor da cobrança', type: 'money', required: true, value: undefined },
    { name: 'vencimento', label: 'Vencimento', type: 'date', required: true },
    ...(mens ? [{ name: 'descontoPontualidade', label: 'Desconto de pontualidade (R$)', type: 'money', hint: 'Vale só se pagar até o vencimento. Deixe 0 para sem desconto.' }] : []),
    { name: 'obs', label: 'Observação', type: 'textarea', rows: 2, span: 2 },
  ];
  formModal({
    title: 'Editar cobrança', subtitle: `${nomeAluno(a)} · ${TIPOS[m.tipo] || m.tipo}`, fields, cols: 2,
    values: { descricao: m.descricao || '', valorBase: Number(m.valorBase).toFixed(2), vencimento: m.vencimento, descontoPontualidade: (Number(m.descontoPontualidade) || 0).toFixed(2), obs: m.obs || '' },
    onSave: async (v) => {
      const cur = S.get('mensalidades', id);
      if (!cur || cur.status !== 'aberta') { toast('Esta cobrança mudou. Feche e abra de novo.', 'warn'); return false; }
      if (!(v.valorBase > 0)) { toast('Informe um valor maior que zero.', 'warn'); return false; }
      const desc = mens ? (v.descontoPontualidade === '' ? 0 : v.descontoPontualidade) : 0;
      if (desc < 0 || desc >= v.valorBase) { toast('O desconto de pontualidade deve ser menor que o valor da cobrança.', 'warn'); return false; }
      await S.save('mensalidades', { ...S.clone(cur), descricao: v.descricao, valorBase: round2(v.valorBase), vencimento: v.vencimento, descontoPontualidade: round2(desc), obs: v.obs });
      toast('Cobrança atualizada.');
      return undefined;
    },
  });
}

function mudarVencimento(ids) {
  const ab = ids.map((i) => S.get('mensalidades', i)).filter((m) => m && m.status === 'aberta');
  if (!ab.length) return toast('Selecione cobranças em aberto para mudar o vencimento.', 'warn');
  formModal({
    title: 'Mudar vencimento', subtitle: `${ab.length} cobrança(s) em aberto`, cols: 1, size: 'sm', submitLabel: 'Aplicar novo vencimento',
    fields: [{ name: 'venc', label: 'Novo vencimento', type: 'date', required: true, value: addDays(today(), 7) }],
    bodyBefore: ids.length > ab.length ? `<p class="small muted" style="margin-bottom:10px">${ids.length - ab.length} selecionada(s) não está(ão) em aberto e será(ão) ignorada(s).</p>` : '',
    onSave: async (v) => {
      const docs = ab.map((m) => ({ ...S.clone(m), vencimento: v.venc, obs: joinObs(m.obs, `Vencimento alterado de ${fmtDate(m.vencimento)} para ${fmtDate(v.venc)}`) }));
      if (docs.length > 3) await withProgress('Atualizando vencimentos', (u) => S.saveMany('mensalidades', docs, u)); else await S.saveMany('mensalidades', docs);
      sel.clear();
      toast(`Vencimento atualizado em ${docs.length} cobrança(s).`);
      return undefined;
    },
  });
}

// ---------------- NOVA COBRANÇA ----------------
function novaCobranca(alunoId) {
  const cfg = S.config();
  const alunos = S.all('alunos').filter((a) => a.status !== 'cancelado' || a.id === alunoId).sort(byName);
  if (!alunos.length) return toast('Cadastre um aluno antes de criar uma cobrança.', 'warn');
  const planoAvulso = S.all('planos').find((p) => p.tipo === 'avulsa' && p.ativo !== false);
  const padrao = {
    matricula: { descricao: 'Matrícula', valor: Number(cfg.valorMatricula) || '' },
    aula: { descricao: 'Aula avulsa', valor: Number(planoAvulso?.valor) || '' },
    outro: { descricao: '', valor: '' },
  };
  const f = (x) => (x === '' ? '' : Number(x).toFixed(2));
  const fields = [
    { name: 'alunoId', label: 'Aluno', type: 'select', required: true, placeholder: 'Escolha o aluno', span: 2, options: alunos.map((a) => ({ v: a.id, l: a.nome + (a.status === 'cancelado' ? ' (cancelado)' : '') })) },
    { name: 'tipoSel', label: 'Tipo de cobrança', type: 'select', required: true, options: [{ v: 'matricula', l: 'Matrícula' }, { v: 'aula', l: 'Aula avulsa' }, { v: 'outro', l: 'Outro' }] },
    { name: 'vencimento', label: 'Vencimento', type: 'date', required: true },
    { name: 'descricao', label: 'Descrição', type: 'text', required: true, span: 2, placeholder: 'Ex.: Matrícula, Aula avulsa, Taxa de evento' },
    { name: 'valor', label: 'Valor total', type: 'money', required: true },
    { name: 'parcelas', label: 'Repetir em parcelas mensais', type: 'number', min: 1, max: 24, step: 1, hint: '1 = cobrança única' },
    { name: 'jaPago', label: 'Já recebi este valor agora', type: 'checkbox', hint: 'Só para cobrança única: já registra como paga.' },
    { name: 'forma', label: 'Forma de pagamento', type: 'select', options: R.FORMAS },
    { name: 'obs', label: 'Observação', type: 'textarea', rows: 2, span: 2 },
  ];
  formModal({
    title: 'Nova cobrança', subtitle: 'Matrícula, aula avulsa ou outra cobrança de aluno', fields, cols: 2, submitLabel: 'Criar cobrança',
    values: { alunoId: alunoId || '', tipoSel: 'matricula', vencimento: today(), descricao: padrao.matricula.descricao, valor: f(padrao.matricula.valor), parcelas: 1, forma: 'pix' },
    bodyAfter: '<div id="nc-prev" class="small muted" style="margin-top:10px"></div>',
    onOpen: (el) => {
      const g = (n) => el.querySelector(`#f_${n}`);
      let tocouDesc = false, tocouValor = false;
      g('descricao').addEventListener('input', () => { tocouDesc = true; });
      g('valor').addEventListener('input', () => { tocouValor = true; });
      const prev = () => {
        const n = Math.max(1, Math.min(24, Math.floor(Number(g('parcelas').value) || 1)));
        const val = num(g('valor').value);
        const ja = g('jaPago');
        ja.disabled = n > 1;
        if (n > 1) ja.checked = false;
        g('forma').disabled = !ja.checked;
        const box = el.querySelector('#nc-prev');
        if (n > 1 && val > 0 && g('vencimento').value) {
          const ps = dividir(val, n);
          box.textContent = `${n} parcelas de ${money(ps[0])}${ps[n - 1] !== ps[0] ? ` (a última de ${money(ps[n - 1])})` : ''}, de ${fmtDate(g('vencimento').value)} a ${fmtDate(venceNaParcela(g('vencimento').value, n - 1))}.`;
        } else box.textContent = '';
      };
      g('tipoSel').addEventListener('change', () => {
        const p = padrao[g('tipoSel').value];
        if (!tocouDesc) g('descricao').value = p.descricao;
        if (!tocouValor) g('valor').value = p.valor === '' ? '' : f(p.valor).replace('.', ',');
        prev();
      });
      ['parcelas', 'valor', 'vencimento', 'jaPago'].forEach((n) => { g(n).addEventListener('input', prev); g(n).addEventListener('change', prev); });
      prev();
    },
    onSave: async (v) => {
      if (!v.alunoId) { toast('Escolha o aluno.', 'warn'); return false; }
      if (!v.vencimento) { toast('Informe o vencimento.', 'warn'); return false; }
      if (!(v.valor > 0)) { toast('Informe um valor maior que zero.', 'warn'); return false; }
      const n = Math.floor(Number(v.parcelas) || 1);
      if (n < 1 || n > 24) { toast('O número de parcelas deve ficar entre 1 e 24.', 'warn'); return false; }
      const tipo = v.tipoSel === 'matricula' ? 'matricula' : 'avulso';
      const ps = dividir(round2(v.valor), n);
      const jaPago = v.jaPago && n === 1;
      const grp = Date.now().toString(36);
      const docs = ps.map((valor, i) => {
        const venc = venceNaParcela(v.vencimento, i);
        return {
          ...(n > 1 ? { id: `cob_${grp}_${i + 1}` } : {}),
          alunoId: v.alunoId, tipo, competencia: monthKey(venc), vencimento: venc, valorBase: valor, descontoPontualidade: 0,
          descricao: n > 1 ? `${v.descricao} — Parcela ${i + 1}/${n}` : v.descricao, status: jaPago ? 'paga' : 'aberta', obs: v.obs || '',
          ...(jaPago ? { pagoEm: today(), forma: v.forma || 'pix', valorPago: valor, descontoAplicado: 0, multaPaga: 0, jurosPagos: 0 } : {}),
        };
      });
      try {
        let ultimoId = '';
        if (docs.length > 3) await withProgress('Criando parcelas', (u) => S.saveMany('mensalidades', docs, u));
        else for (const d of docs) { const r = await S.save('mensalidades', d); ultimoId = r.id; }
        toast(n > 1 ? `${n} parcelas criadas.` : jaPago ? 'Cobrança criada e baixada.' : 'Cobrança criada.');
        if (jaPago && ultimoId) confirmacaoModal(ultimoId, true);
      } catch (e) { console.error(e); toast('Não foi possível criar a cobrança. Tente de novo.', 'danger'); return false; }
      ym = monthKey(docs[0].vencimento);
      modo = 'mes';
      redraw();
      return undefined;
    },
  });
}

// ---------------- GERAR MENSALIDADES ----------------
function planoArgs() {
  return { alunos: S.all('alunos'), planos: S.all('planos'), mensalidades: S.all('mensalidades'), cfg: S.config() };
}
function gerarMes(mesIni) {
  let gym = /^\d{4}-\d{2}$/.test(mesIni || '') ? mesIni : (modo === 'mes' ? ym : monthKey(today()));
  const excl = new Set();
  let plano = { novas: [], ignorados: [] };
  modal({
    title: 'Gerar mensalidades', subtitle: 'Confira a prévia. Nada é criado até você confirmar.', size: 'lg',
    body: `<div class="toolbar"><div class="field"><label for="mg-ym">Mês das mensalidades</label><input type="month" id="mg-ym" value="${esc(gym)}"></div></div><div id="mg-body"></div>`,
    actions: [
      { label: 'Cancelar', kind: 'ghost' },
      {
        label: 'Gerar mensalidades', kind: 'primary',
        onClick: async () => {
          const args = planoArgs();
          const novas = R.planejarMensalidades(gym, args).novas.filter((n) => !excl.has(n.alunoId));
          if (!novas.length) { toast('Nenhuma mensalidade nova para gerar neste mês.', 'warn'); return false; }
          const docs = novas.map((n) => {
            const base = `mens_${n.alunoId}_${gym}`;
            return { ...n, id: S.get('mensalidades', base) ? `${base}_${Date.now().toString(36)}` : base };
          });
          try {
            await withProgress('Gerando mensalidades', (u) => S.saveMany('mensalidades', docs, u));
          } catch (e) { console.error(e); toast('Algumas mensalidades não foram salvas. Abra a prévia de novo para conferir.', 'danger'); return false; }
          toast(`${docs.length} mensalidade(s) de ${fmtMonth(gym)} geradas (${money(sum(docs, (d) => d.valorBase))}).`);
          ym = gym; modo = 'mes'; fStatus = 'todas'; resetSel(); redraw();
          return undefined;
        },
      },
    ],
    onOpen: (el) => {
      const draw = () => {
        plano = R.planejarMensalidades(gym, planoArgs());
        const ap = new Map(S.all('alunos').map((a) => [a.id, a]));
        const planos = S.all('planos');
        const novas = plano.novas.map((n) => ({ ...n, a: ap.get(n.alunoId) })).sort((x, y) => nomeAluno(x.a).localeCompare(nomeAluno(y.a), 'pt-BR'));
        const marcadas = novas.filter((n) => !excl.has(n.alunoId));
        const total = sum(marcadas, (n) => n.valorBase);
        const prorata = marcadas.filter((n) => n.obs === 'Primeiro mês proporcional');
        const btnOk = el.querySelector('footer [data-i="1"]');
        if (btnOk) btnOk.textContent = marcadas.length ? `Gerar ${marcadas.length} mensalidade(s)` : 'Gerar mensalidades';
        let h = '';
        if (gym < monthKey(today())) h += `<div class="alert alert-warn" style="margin-bottom:12px">${icon('alert', 16)}<span>Este mês já passou. As cobranças geradas aparecerão como atrasadas.</span></div>`;
        if (!novas.length) {
          h += `<div class="alert alert-ok">${icon('check', 18)}<span>Nada a gerar: todos os alunos ativos já têm mensalidade de ${esc(fmtMonth(gym))}.</span></div>`;
        } else {
          h += `<div class="mens-resumo">
            <div><b>${marcadas.length}</b><span>mensalidade(s) a criar</span></div>
            <div><b>${money(total)}</b><span>valor total</span></div>
            <div><b>${prorata.length}</b><span>pró-rata do 1º mês</span></div>
          </div>
          <div class="scroll-x mens-prev"><table class="tbl"><thead><tr><th class="mens-c-chk"><input type="checkbox" id="mg-all" aria-label="Marcar todas"${marcadas.length === novas.length ? ' checked' : ''}></th><th>Aluno</th><th>Descrição</th><th class="num">Valor</th><th>Vencimento</th></tr></thead><tbody>
          ${novas.map((n) => {
            const pr = n.obs === 'Primeiro mês proporcional';
            const cheio = n.a ? R.valorMensalAluno(n.a, planos) : n.valorBase;
            return `<tr class="${pr ? 'mens-prorata' : ''}"><td class="mens-c-chk"><input type="checkbox" class="mg-chk" data-a="${esc(n.alunoId)}"${excl.has(n.alunoId) ? '' : ' checked'} aria-label="Gerar para ${esc(nomeAluno(n.a))}"></td>
              <td>${esc(nomeAluno(n.a))}</td>
              <td>${esc(n.descricao)}${pr ? ` ${pill('Pró-rata', 'warn')}<span class="mens-sub">valor cheio ${money(cheio)}; cobra só os dias a partir da matrícula (${esc(fmtDate(n.a?.matriculaEm))})</span>` : ''}</td>
              <td class="num"><b>${money(n.valorBase)}</b></td><td class="nowrap">${esc(fmtDate(n.vencimento))}</td></tr>`;
          }).join('')}</tbody></table></div>`;
        }
        if (plano.ignorados.length) {
          h += `<details class="mens-ign"><summary>${plano.ignorados.length} aluno(s) ignorado(s)</summary><ul>${plano.ignorados.map((i) => `<li><b>${esc(nomeAluno(i.aluno))}</b>: ${esc(i.motivo)}</li>`).join('')}</ul></details>`;
        }
        h += `<p class="small muted" style="margin-top:12px">Alunos que já têm mensalidade neste mês não são repetidos. Valores e vencimentos vêm do plano e do dia de vencimento de cada aluno.</p>`;
        el.querySelector('#mg-body').innerHTML = h;
      };
      el.addEventListener('change', (e) => {
        if (e.target.id === 'mg-ym') { if (/^\d{4}-\d{2}$/.test(e.target.value)) { gym = e.target.value; excl.clear(); draw(); } }
        else if (e.target.classList.contains('mg-chk')) { if (e.target.checked) excl.delete(e.target.dataset.a); else excl.add(e.target.dataset.a); draw(); }
        else if (e.target.id === 'mg-all') { if (e.target.checked) excl.clear(); else plano.novas.forEach((n) => excl.add(n.alunoId)); draw(); }
      });
      draw();
    },
  });
}

// ---------------- RENEGOCIAR ----------------
function renegociar(ids) {
  const c = ctx();
  const ms = ids.map((i) => S.get('mensalidades', i)).filter(Boolean);
  const atras = ms.filter((m) => R.statusMensalidade(m, c.hoje) === 'atrasada');
  if (!atras.length) return toast('Só é possível renegociar cobranças em atraso.', 'warn');
  const alunosIds = new Set(atras.map((m) => m.alunoId));
  if (alunosIds.size > 1) return toast('Selecione cobranças de um único aluno para renegociar.', 'warn');
  const alunoId = atras[0].alunoId;
  const a = c.mapA.get(alunoId);
  const cand = c.mens.filter((m) => m.alunoId === alunoId && R.statusMensalidade(m, c.hoje) === 'atrasada').sort((x, y) => x.vencimento.localeCompare(y.vencimento));
  const marc = new Set(atras.map((m) => m.id));
  const venc0 = addDays(c.hoje, 7);
  modal({
    title: 'Renegociar dívida', subtitle: nomeAluno(a), size: 'lg',
    body: `<p class="small muted">Escolha as cobranças em atraso, defina o valor combinado e as parcelas. As cobranças antigas ficam como "negociadas" e novas cobranças avulsas são criadas.</p>
      <div class="scroll-x" style="margin-top:10px"><table class="tbl"><thead><tr><th class="mens-c-chk"></th><th>Cobrança</th><th>Vencimento</th><th class="num">Valor</th><th class="num">Multa + juros</th><th class="num">Atualizado hoje</th></tr></thead><tbody>
      ${cand.map((m) => { const d = R.calcDevido(m, c.hoje, c.cfg); return `<tr><td class="mens-c-chk"><input type="checkbox" class="rn-chk" data-id="${esc(m.id)}"${marc.has(m.id) ? ' checked' : ''} aria-label="Incluir ${esc(m.descricao || '')} no acordo"></td><td>${esc(m.descricao || TIPOS[m.tipo])}<span class="mens-sub">${esc(TIPOS[m.tipo])} · ${d.diasAtraso} dias de atraso</span></td><td class="nowrap">${esc(fmtDate(m.vencimento))}</td><td class="num">${money(d.principal)}</td><td class="num">${money(round2(d.multa + d.juros))}</td><td class="num"><b>${money(d.total)}</b></td></tr>`; }).join('')}
      </tbody></table></div>
      <div class="mens-resumo" style="margin-top:12px"><div><b id="rn-prin">—</b><span>principal</span></div><div><b id="rn-enc">—</b><span>multa e juros</span></div><div><b id="rn-tot">—</b><span>total atualizado hoje</span></div></div>
      <form class="form form-3" style="margin-top:14px" novalidate>
        <div class="field"><label for="rn-valor">Valor combinado</label><div class="money"><span>R$</span><input id="rn-valor" type="text" inputmode="decimal" data-money></div></div>
        <div class="field"><label for="rn-n">Número de parcelas</label><input id="rn-n" type="number" min="1" max="12" step="1" value="1"></div>
        <div class="field"><label for="rn-venc">Vencimento da 1ª parcela</label><input id="rn-venc" type="date" value="${venc0}"></div>
      </form>
      <div class="row" style="margin-top:8px"><button type="button" class="btn btn-ghost btn-sm" id="rn-cheio">Valor atualizado (com multa e juros)</button><button type="button" class="btn btn-ghost btn-sm" id="rn-sem">Perdoar multa e juros</button></div>
      <div id="rn-info" class="small" style="margin-top:10px"></div>
      <div id="rn-prev" class="mens-parcelas"></div>`,
    actions: [
      { label: 'Cancelar', kind: 'ghost' },
      {
        label: 'Fechar acordo', kind: 'primary',
        onClick: async (close, el) => {
          const est = ler(el);
          if (!est.itens.length) { toast('Marque ao menos uma cobrança.', 'warn'); return false; }
          if (!(est.valor > 0)) { toast('Informe o valor combinado.', 'warn'); return false; }
          if (est.valor > est.total + EPS) { toast(`O valor combinado não pode passar do valor atualizado (${money(est.total)}).`, 'warn'); return false; }
          if (est.n < 1 || est.n > 12) { toast('Use de 1 a 12 parcelas.', 'warn'); return false; }
          if (!est.venc) { toast('Informe o vencimento da primeira parcela.', 'warn'); return false; }
          if (est.valor < est.principal - EPS) {
            const ok = await confirmBox({ title: 'Desconto sobre o principal', message: `O valor combinado (${money(est.valor)}) é menor que o principal da dívida (${money(est.principal)}). Fechar o acordo mesmo assim?`, confirmLabel: 'Fechar acordo' });
            if (!ok) return false;
          }
          const acordo = uid('ac');
          const ps = dividir(est.valor, est.n);
          const novos = ps.map((valor, i) => ({
            id: `${acordo}_${i + 1}`, alunoId, tipo: 'avulso', competencia: monthKey(venceNaParcela(est.venc, i)), vencimento: venceNaParcela(est.venc, i),
            valorBase: valor, descontoPontualidade: 0, descricao: `Acordo de renegociação (${i + 1}/${est.n})`, status: 'aberta', acordoId: acordo,
            obs: `Acordo de ${fmtDate(today())}: ${est.itens.length} cobrança(s) em atraso, total atualizado ${money(est.total)}, combinado ${money(est.valor)}${est.total - est.valor > EPS ? ` (desconto de ${money(round2(est.total - est.valor))})` : ''}`,
          }));
          try {
            await S.saveMany('mensalidades', novos);
            for (const m of est.itens) {
              await S.save('mensalidades', { ...S.clone(m), status: 'negociada', negociadaPara: novos[0].id, acordoId: acordo, obs: joinObs(m.obs, `Negociada em ${fmtDate(today())}: acordo em ${est.n}x de ${money(ps[0])}`) });
            }
          } catch (e) { console.error(e); toast('Não foi possível concluir o acordo. Confira as cobranças e tente de novo.', 'danger'); return false; }
          sel.clear();
          toast(`Acordo fechado: ${est.n}x, total ${money(est.valor)}.`);
          return undefined;
        },
      },
    ],
    onOpen: (el) => {
      let editou = false;
      const porId = new Map(cand.map((m) => [m.id, m]));
      function ler(root) {
        const itens = [...root.querySelectorAll('.rn-chk:checked')].map((i) => porId.get(i.dataset.id)).filter(Boolean);
        const ds = itens.map((m) => R.calcDevido(m, c.hoje, c.cfg));
        return {
          itens, principal: round2(sum(ds, (d) => d.principal)), total: round2(sum(ds, (d) => d.total)),
          valor: round2(num(root.querySelector('#rn-valor').value)), n: Math.floor(Number(root.querySelector('#rn-n').value) || 0), venc: root.querySelector('#rn-venc').value,
        };
      }
      // `ler` é usada também no onClick: expõe no elemento
      el._ler = ler;
      const upd = (resetValor) => {
        const e = ler(el);
        el.querySelector('#rn-prin').textContent = money(e.principal);
        el.querySelector('#rn-enc').textContent = money(round2(e.total - e.principal));
        el.querySelector('#rn-tot').textContent = money(e.total);
        const vEl = el.querySelector('#rn-valor');
        if (resetValor || !editou) vEl.value = e.total.toFixed(2).replace('.', ',');
        const e2 = ler(el);
        const info = el.querySelector('#rn-info');
        const desc = round2(e2.total - e2.valor);
        info.innerHTML = e2.valor > e2.total + EPS ? `<span class="danger-t">O valor combinado não pode passar de ${money(e2.total)}.</span>`
          : desc > EPS ? `Desconto concedido: <b>${money(desc)}</b> (${e2.total ? Math.round((desc / e2.total) * 100) : 0}% do valor atualizado).` : 'Sem desconto: o aluno paga o valor atualizado.';
        const box = el.querySelector('#rn-prev');
        if (e2.valor > 0 && e2.n >= 1 && e2.n <= 12 && e2.venc) {
          const ps = dividir(e2.valor, e2.n);
          box.innerHTML = `<ul>${ps.map((v, i) => `<li><span>Acordo de renegociação (${i + 1}/${e2.n})</span><b>${money(v)}</b><span class="muted">vence em ${esc(fmtDate(venceNaParcela(e2.venc, i)))}</span></li>`).join('')}</ul>`;
        } else box.innerHTML = '';
      };
      bindMoney(el);
      el.addEventListener('change', (e) => { if (e.target.classList.contains('rn-chk')) { editou = false; upd(true); } else if (e.target.id === 'rn-venc' || e.target.id === 'rn-n') upd(false); });
      el.addEventListener('input', (e) => { if (e.target.id === 'rn-valor') { editou = true; upd(false); } else if (e.target.id === 'rn-n') upd(false); });
      el.querySelector('#rn-cheio').addEventListener('click', () => { editou = false; upd(true); });
      el.querySelector('#rn-sem').addEventListener('click', () => {
        const e = ler(el);
        editou = true;
        el.querySelector('#rn-valor').value = e.principal.toFixed(2).replace('.', ',');
        upd(false);
      });
      upd(true);
    },
  });
  // o onClick precisa da função `ler`: recupera do elemento do modal
  function ler(el) { return el._ler(el); }
}

function bindMoney(el) {
  el.addEventListener('blur', (e) => {
    const t = e.target;
    if (t?.matches?.('[data-money]') && t.value.trim() !== '') t.value = num(t.value).toFixed(2).replace('.', ',');
  }, true);
}

async function desfazerAcordo(id) {
  const m = S.get('mensalidades', id);
  if (!m || m.status !== 'negociada') return;
  const todas = S.all('mensalidades');
  const orig = todas.filter((x) => x.status === 'negociada' && (m.acordoId ? x.acordoId === m.acordoId : x.negociadaPara === m.negociadaPara));
  const novas = todas.filter((x) => (m.acordoId ? x.acordoId === m.acordoId : x.id === m.negociadaPara) && x.status !== 'negociada');
  if (novas.some((x) => x.status === 'paga')) return toast('Já há parcela paga neste acordo. Estorne os pagamentos antes de desfazer.', 'warn');
  const ok = await confirmBox({
    title: 'Desfazer renegociação',
    message: `As ${novas.filter((x) => x.status === 'aberta').length} parcela(s) do acordo serão canceladas e ${orig.length} cobrança(s) original(is) voltam para "em aberto", com multa e juros do atraso original.`,
    confirmLabel: 'Desfazer acordo', danger: true,
  });
  if (!ok) return;
  try {
    for (const n of novas.filter((x) => x.status === 'aberta')) await S.save('mensalidades', { ...S.clone(n), status: 'cancelada', obs: joinObs(n.obs, `Acordo desfeito em ${fmtDate(today())}`) });
    for (const o of orig) {
      const cl = S.clone(o); delete cl.negociadaPara; delete cl.acordoId; cl.status = 'aberta';
      cl.obs = joinObs(o.obs, `Renegociação desfeita em ${fmtDate(today())}`);
      await S.save('mensalidades', cl);
    }
    toast('Renegociação desfeita.');
  } catch (e) { console.error(e); toast('Não foi possível desfazer. Tente de novo.', 'danger'); }
}

// ---------------- EXPORTAR ----------------
function exportar() {
  const c = ctx();
  const { rows } = calcular(c);
  if (!rows.length) return toast('Não há cobranças neste filtro para exportar.', 'warn');
  const cab = ['Vencimento', 'Aluno', 'Telefone', 'Tipo', 'Competência', 'Descrição', 'Valor base', 'Desconto de pontualidade', 'Multa', 'Juros', 'Total (devido ou pago)', 'Situação', 'Pago em', 'Forma', 'Observação'];
  const linhas = rows.map(({ m, a, st, d }) => {
    const pago = st === 'paga';
    return [
      fmtDate(m.vencimento), nomeAluno(a), a ? R.pagador(a).telefone || '' : '', TIPOS[m.tipo] || m.tipo, m.competencia || '', m.descricao || '',
      n2(m.valorBase), n2(d.desconto), n2(d.multa), n2(d.juros), n2(pago ? m.valorPago : (st === 'cancelada' || st === 'negociada' ? 0 : d.total)),
      R.STATUS_MENS_LABEL[st], pago ? fmtDate(m.pagoEm) : '', pago ? R.formaLabel(m.forma) : '', m.obs || '',
    ];
  });
  exportCSV(`cobrancas-${modo === 'atrasos' ? `atrasos-${today()}` : ym}.csv`, [cab, ...linhas]);
}

// ---------------- estilos ----------------
export const css = `
.mens-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 16px; }
#mens-q { padding-left: 34px; }
.mens-cap { margin: 4px 0 8px; }
.mens-sug { margin-bottom: 12px; align-items: center; }
.mens-nav { justify-content: space-between; }
.mens-mesnav { gap: 6px; }
.mens-mes { font: 600 21px var(--f-display); min-width: 170px; text-align: center; display: inline-block; }
.mens-mes::first-letter { text-transform: uppercase; }
.mens-segs { margin-bottom: 12px; overflow-x: auto; }
.mens-n { display: inline-block; margin-left: 4px; font-size: 11.5px; background: var(--surface-2); border: 1px solid var(--line); border-radius: 99px; padding: 0 6px; color: var(--ink-2); }
.seg-b.on .mens-n { background: var(--brand-soft); border-color: transparent; color: var(--brand-2); }
.mens-who { background: none; border: 0; padding: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; min-width: 0; border-radius: 8px; }
.mens-who:hover b { text-decoration: underline; }
.mens-sub { display: block; font-size: 12.5px; color: var(--muted); font-weight: 400; line-height: 1.3; }
.mens-tbl th, .mens-tbl td { padding: 10px 9px; }
.mens-tbl td { vertical-align: middle; }
.mens-tbl .who b { white-space: nowrap; }
.mens-c-desc { max-width: 230px; }
.mens-tbl td .mens-sub { max-width: 210px; white-space: normal; }
.mens-tbl td.num .mens-sub { margin-left: auto; }
.mens-c-venc { width: 1%; }
.mens-tbl tr.mens-sel { background: var(--brand-soft); }
.mens-c-chk { width: 34px; padding-right: 0 !important; }
.mens-c-chk input, .mens-chk, #mens-all { width: 18px; height: 18px; accent-color: var(--brand); }
.mens-mid { display: none; font-size: 12.5px; color: var(--muted); }
.mens-mob { display: none; font-size: 12.5px; color: var(--muted); }
.mens-act { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
.mens-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.mens-more { padding: 12px; text-align: center; border-top: 1px solid var(--line); }
.mens-foot { display: flex; flex-wrap: wrap; gap: 6px 22px; padding: 12px 16px; border-top: 1px solid var(--line); background: var(--surface-2); border-radius: 0 0 var(--r) var(--r); font-size: 14px; color: var(--ink-2); }
.mens-foot b { color: var(--ink); font-variant-numeric: tabular-nums; }
.mens-bulk { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 14px; margin-bottom: 12px; background: var(--brand-soft); border: 1px solid var(--line-2); border-radius: 10px; position: sticky; top: 8px; z-index: 5; }
.mens-det { display: flex; flex-direction: column; gap: 2px; margin: 12px 0; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); padding: 6px 14px; }
.mens-det > div { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px dashed var(--line); font-size: 14.5px; }
.mens-det > div:last-child { border-bottom: 0; }
.mens-det small { color: var(--muted); font-size: 12px; }
.mens-det b { font-variant-numeric: tabular-nums; white-space: nowrap; }
.mens-det .mens-tot { font-size: 17px; font-weight: 600; padding-top: 9px; }
.mens-nota { margin: -4px 0 12px; }
.mens-baixa-h { margin: 4px 0 4px; }
.mens-msg, .mens-recibo { white-space: pre-wrap; background: var(--surface-2); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; font-size: 14px; line-height: 1.5; }
.mens-recibo { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 13px; max-height: 52vh; overflow-y: auto; }
.mens-mi { justify-content: flex-start; width: 100%; min-height: 40px; }
.mens-resumo { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.mens-resumo > div { border: 1px solid var(--line); background: var(--surface-2); border-radius: 10px; padding: 8px 12px; }
.mens-resumo b { display: block; font: 600 22px var(--f-display); font-variant-numeric: tabular-nums; }
.mens-resumo span { font-size: 12.5px; color: var(--muted); }
.mens-prev { max-height: 38vh; overflow-y: auto; border: 1px solid var(--line); border-radius: 10px; }
.mens-prorata { background: var(--warn-soft); }
.mens-ign { margin-top: 12px; font-size: 14px; }
.mens-ign summary { cursor: pointer; color: var(--ink-2); font-weight: 500; }
.mens-ign ul { margin: 8px 0 0; padding-left: 20px; max-height: 20vh; overflow-y: auto; }
.mens-parcelas ul { list-style: none; margin: 10px 0 0; padding: 0; border: 1px solid var(--line); border-radius: 10px; }
.mens-parcelas li { display: flex; gap: 12px; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: 14px; flex-wrap: wrap; }
.mens-parcelas li:last-child { border-bottom: 0; }
@media (max-width: 1499px) { .mens-c-desc { display: none; } .mens-mid { display: block; } }
@media (max-width: 640px) {
  .mens-nav { flex-direction: column; align-items: stretch; }
  .mens-mesnav { justify-content: space-between; }
  .mens-mes { min-width: 0; flex: 1; font-size: 19px; }
  #mens-jump { display: none; }
  .mens-c-venc, .mens-c-desc, .mens-c-base, .mens-c-st { display: none; }
  .mens-tbl, .mens-tbl tbody { display: block; }
  .mens-tbl thead { display: none; }
  .mens-tbl tr { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 4px 8px; padding: 12px 12px; border-bottom: 1px solid var(--line); align-items: start; }
  .mens-tbl tr:last-child { border-bottom: 0; }
  .mens-tbl td { padding: 0 !important; border: 0 !important; }
  .mens-tbl .mens-c-chk { padding-top: 8px !important; }
  .mens-tbl .mens-c-dev { text-align: right; }
  .mens-tbl td.mens-c-act { grid-column: 1 / -1; }
  .mens-tbl .who b { white-space: normal; }
  .mens-tbl td .mens-sub { max-width: 125px; margin-left: auto; }
  .mens-tbl .mens-who { width: 100%; }
  .mens-tbl .who { gap: 8px; }
  .mens-mob { display: block; }
  .mens-mid { display: none !important; }
  .mens-tbl th, .mens-tbl td { padding: 9px 8px; }
  .mens-act .btn { min-height: 36px; }
  .mens-resumo { grid-template-columns: 1fr; }
  .mens-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mens-bulk { top: 56px; }
}
`;
