// Relatórios gerenciais: saúde do negócio em linguagem simples (alunos, receita, ocupação, funil, uniformes, exportação).
// Todos os cálculos ficam em funções puras (objeto `calc`, exportado como `_calc` para teste) e a tela só desenha o resultado.
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, fmtDate, fmtDM, fmtMonth, fmtMonthShort, monthKey, addMonths, addDays, diffDays, today, daysInMonth, DIAS, DIAS_CURTO, onlyDigits, norm, sum,
} from '../util.js';
import { icon, pageHead, pill, empty, btn, on, modal, toast, section, tabsHTML, segmented, exportCSV, copyText, bar } from '../ui.js';
import * as R from '../rules.js';

// ---------------------------------------------------------------- estado
let periodo = 'mes', aba = 'alunos', mesResumo = '';
const bound = new WeakSet();
const EXPORTS = new Map();
let lastRoot = null;

const PERIODOS = [{ id: 'mes', label: 'Mês atual' }, { id: '3', label: '3 meses' }, { id: '6', label: '6 meses' }, { id: '12', label: '12 meses' }];
const PERIODO_TXT = { mes: 'no mês atual', 3: 'nos últimos 3 meses', 6: 'nos últimos 6 meses', 12: 'nos últimos 12 meses' };

// ---------------------------------------------------------------- datas e contas básicas
const mesesDoPeriodo = (p, hoje) => { const n = p === 'mes' ? 1 : Number(p); const cur = monthKey(hoje); return Array.from({ length: n }, (_, i) => addMonths(cur, i - (n - 1))); };
const mesesSerie = (p, hoje) => mesesDoPeriodo(p === 'mes' ? '3' : p, hoje); // gráficos de série precisam de pelo menos 3 pontos
const iniMes = (ym) => `${ym}-01`;
const fimDoMes = (ym) => `${ym}-${String(daysInMonth(ym)).padStart(2, '0')}`;
const ultimoDia = (ym, hoje) => { const f = fimDoMes(ym); return f > hoje ? hoje : f; };
const diaAntes = (ym) => addDays(iniMes(ym), -1);
const noMes = (d, ym) => !!d && monthKey(d) === ym;
const emMeses = (d, meses) => !!d && meses.includes(monthKey(d));
const pc = (a, b) => (b ? (a / b) * 100 : null);
const avg = (arr) => (arr.length ? arr.reduce((t, x) => t + x, 0) / arr.length : null);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const MES_DIAS = 30.4375;

function mkCtx() {
  return {
    hoje: today(), cfg: S.config(), alunos: S.all('alunos'), planos: S.all('planos'), turmas: S.all('turmas'), mensalidades: S.all('mensalidades'),
    lancamentos: S.all('lancamentos'), presencas: S.all('presencas'), reservas: S.all('reservas'), experimentais: S.all('aulasExperimentais'),
    produtos: S.all('produtos'), movimentos: S.all('movimentos'), pedidos: S.all('alunoItens'),
  };
}

// ---------------------------------------------------------------- cálculos: ALUNOS
// Matrícula vigente numa data: já matriculado (sem data = desde antes do histórico), ainda não cancelado e não é só experimental.
function vigenteEm(a, d) {
  if (a.status === 'experimental') return false;
  if (a.status === 'cancelado' && !a.canceladoEm) return false;
  if (a.matriculaEm && a.matriculaEm > d) return false;
  if (a.status === 'cancelado' && a.canceladoEm && a.canceladoEm <= d) return false;
  return true;
}
function trancadoEm(a, d, hoje) {
  if (a.status !== 'trancado') return false;
  if (!a.trancadoDesde) return d >= hoje;
  return a.trancadoDesde <= d && (!a.trancadoAte || a.trancadoAte >= d);
}
const paganteEm = (a, d, hoje) => vigenteEm(a, d) && !trancadoEm(a, d, hoje);
const mrrEm = (d, c) => c.alunos.reduce((t, a) => t + (paganteEm(a, d, c.hoje) ? R.valorMensalAluno(a, c.planos) : 0), 0);

// Primeiro mês com matrícula registrada: antes de fechar 1 mês inteiro de histórico não existe churn nem retenção.
function mesInicioHistorico(c) {
  if (c._h0 === undefined) c._h0 = c.alunos.reduce((mn, x) => (x.status !== 'experimental' && x.matriculaEm && (!mn || x.matriculaEm < mn) ? x.matriculaEm : mn), '');
  return c._h0 ? monthKey(c._h0) : '9999-12';
}
function baseMes(ym, c) {
  const inicio = c.alunos.filter((a) => vigenteEm(a, diaAntes(ym))).length;
  const ref = ultimoDia(ym, c.hoje);
  const fim = c.alunos.filter((a) => vigenteEm(a, ref)).length;
  const novos = c.alunos.filter((a) => a.status !== 'experimental' && noMes(a.matriculaEm, ym) && a.matriculaEm <= c.hoje).length;
  const cancelados = c.alunos.filter((a) => a.status === 'cancelado' && noMes(a.canceladoEm, ym) && a.canceladoEm <= c.hoje).length;
  const semHist = ym <= mesInicioHistorico(c);
  const churn = semHist ? null : pc(cancelados, inicio);
  return { ym, inicio, fim, novos, cancelados, churn, retencao: churn == null ? null : 100 - churn, parcial: ym === monthKey(c.hoje) };
}
function churnPeriodo(meses, c) {
  const use = meses.map((m) => baseMes(m, c)).filter((r) => r.inicio > 0 && r.churn != null);
  if (!use.length) return null;
  const canc = sum(use, (r) => r.cancelados), ini = sum(use, (r) => r.inicio);
  return { pct: (canc / ini) * 100, meses: use.length, cancelados: canc, parcial: use.length === 1 && use[0].parcial };
}
function retencaoPeriodo(meses, c) {
  if (meses[0] <= mesInicioHistorico(c)) return null;
  const ini = diaAntes(meses[0]), fim = ultimoDia(meses[meses.length - 1], c.hoje);
  const base = c.alunos.filter((a) => vigenteEm(a, ini));
  if (!base.length) return null;
  const seguem = base.filter((a) => vigenteEm(a, fim)).length;
  return { pct: (seguem / base.length) * 100, base: base.length, seguem };
}
function mrrAtual(c) {
  const ativos = c.alunos.filter((a) => a.status === 'ativo');
  const vals = ativos.map((a) => R.valorMensalAluno(a, c.planos));
  const mrr = vals.reduce((t, v) => t + v, 0);
  const comValor = vals.filter((v) => v > 0).length;
  return { mrr, ativos: ativos.length, comValor, semValor: ativos.length - comValor, ticket: comValor ? mrr / comValor : null };
}
function permanencia(c) {
  const ms = [];
  for (const a of c.alunos) {
    if (a.status === 'experimental' || !a.matriculaEm || a.matriculaEm > c.hoje) continue;
    let fim = c.hoje;
    if (a.status === 'cancelado') { if (!a.canceladoEm) continue; fim = a.canceladoEm > c.hoje ? c.hoje : a.canceladoEm; }
    if (fim < a.matriculaEm) continue;
    ms.push(diffDays(fim, a.matriculaEm) / MES_DIAS);
  }
  return ms.length >= 3 ? { meses: avg(ms), n: ms.length } : null;
}
function ltv(c) {
  const t = mrrAtual(c).ticket, p = permanencia(c);
  return t != null && p ? { valor: t * p.meses, ticket: t, meses: p.meses } : null;
}
function motivos(meses, c) {
  const m = new Map();
  for (const a of c.alunos) {
    if (a.status !== 'cancelado' || !emMeses(a.canceladoEm, meses) || a.canceladoEm > c.hoje) continue;
    const label = String(a.motivoCancelamento || '').trim() || 'Não informado';
    const k = norm(label);
    const cur = m.get(k) || { label, n: 0 };
    cur.n++; m.set(k, cur);
  }
  return [...m.values()].sort((x, y) => y.n - x.n || x.label.localeCompare(y.label, 'pt-BR'));
}
const FAIXAS = ['Até 12 anos', '13 a 17 anos', '18 a 25 anos', '26 a 35 anos', '36 a 45 anos', '46 anos ou mais', 'Sem data de nascimento'];
function faixaEtaria(a) {
  const i = R.idade(a);
  if (i == null || i < 0 || i > 110) return FAIXAS[6];
  return i <= 12 ? FAIXAS[0] : i <= 17 ? FAIXAS[1] : i <= 25 ? FAIXAS[2] : i <= 35 ? FAIXAS[3] : i <= 45 ? FAIXAS[4] : FAIXAS[5];
}
function distrib(lista, f, ordem) {
  const m = new Map();
  for (const a of lista) for (const k of [].concat(f(a))) m.set(k, (m.get(k) || 0) + 1);
  const out = [...m].map(([label, n]) => ({ label, n }));
  return ordem ? out.sort((x, y) => ordem.indexOf(x.label) - ordem.indexOf(y.label)) : out.sort((x, y) => y.n - x.n || x.label.localeCompare(y.label, 'pt-BR'));
}
function distribuicoes(c) {
  const ativos = c.alunos.filter((a) => a.status === 'ativo');
  const turmaNome = (id) => c.turmas.find((t) => t.id === id)?.nome;
  return {
    total: ativos.length,
    nivel: distrib(ativos, (a) => String(a.nivel || '').trim() || 'Não informado'),
    plano: distrib(ativos, (a) => R.planoDoAluno(a, c.planos)?.nome || 'Sem plano'),
    turma: distrib(ativos, (a) => { const ns = (a.turmaIds || []).map(turmaNome).filter(Boolean); return ns.length ? ns : ['Sem turma']; }),
    faixa: distrib(ativos, faixaEtaria, FAIXAS),
    origem: distrib(ativos, (a) => String(a.origem || '').trim() || 'Não informado'),
  };
}
function risco(c) {
  const lista = [];
  for (const a of c.alunos) {
    const r = R.riscoEvasao(a, c.presencas, c.hoje);
    if (r) lista.push({ aluno: a, dias: r.dias, ultima: r.ultima, valor: R.valorMensalAluno(a, c.planos) });
  }
  lista.sort((x, y) => y.dias - x.dias || x.aluno.nome.localeCompare(y.aluno.nome, 'pt-BR'));
  return { lista, valorTotal: sum(lista, (x) => x.valor), semPresencas: c.presencas.length === 0 };
}
function qualidade(c) {
  const out = [];
  const ativos = c.alunos.filter((a) => a.status === 'ativo');
  const n = (x, msg) => { if (x) out.push(`${x} ${msg}`); };
  n(ativos.filter((a) => !R.planoDoAluno(a, c.planos) && !(Number(a.valorPersonalizado) > 0)).length, 'aluno(s) ativo(s) sem plano (ficam de fora do ticket médio e do MRR).');
  n(c.alunos.filter((a) => a.status !== 'experimental' && !a.matriculaEm).length, 'aluno(s) sem data de matrícula (ficam de fora da permanência).');
  n(c.alunos.filter((a) => a.matriculaEm && a.matriculaEm > c.hoje && a.status !== 'experimental').length, 'aluno(s) com data de matrícula no futuro (ainda não contam como novos).');
  n(c.alunos.filter((a) => a.status === 'cancelado' && !a.canceladoEm).length, 'aluno(s) cancelado(s) sem data de cancelamento (não entram no churn).');
  n(c.alunos.filter((a) => a.status === 'cancelado' && a.canceladoEm && a.matriculaEm && a.canceladoEm < a.matriculaEm).length, 'aluno(s) com cancelamento anterior à matrícula (confira as datas).');
  return out;
}

// ---------------------------------------------------------------- cálculos: funil (experimentais) e origem
const origemKey = (o) => norm(String(o || '').trim());
const origemLabel = (o) => String(o || '').trim() || 'Não informado';
function funil(list, hoje) {
  const passadas = list.filter((e) => e.data && e.data <= hoje);
  const cnt = (s) => passadas.filter((e) => e.status === s).length;
  const compareceu = cnt('compareceu'), matriculou = cnt('matriculou'), faltou = cnt('faltou'), perdido = cnt('perdido');
  const semResultado = passadas.filter((e) => e.status === 'agendada' && e.data < hoje).length;
  const compareceram = compareceu + matriculou;
  const decididas = passadas.filter((e) => e.status !== 'agendada').length;
  return {
    total: list.length, futuras: list.filter((e) => e.data > hoje).length, agendadasPassadas: passadas.length, compareceu, matriculou, faltou, perdido, semResultado,
    compareceram, decididas, taxaComp: pc(compareceram, compareceram + faltou), convComp: pc(matriculou, compareceram), convGeral: pc(matriculou, decididas),
  };
}
const expDoPeriodo = (meses, c) => c.experimentais.filter((e) => emMeses(e.data, meses));
function funilPorMes(meses, c) { return meses.map((ym) => ({ ym, ...funil(c.experimentais.filter((e) => noMes(e.data, ym)), c.hoje) })); }
function funilPorOrigem(meses, c) {
  const g = new Map();
  for (const e of expDoPeriodo(meses, c)) { const k = origemKey(e.origem); (g.get(k) || g.set(k, { label: origemLabel(e.origem), list: [] }).get(k)).list.push(e); }
  return [...g.values()].map((x) => ({ label: x.label, ...funil(x.list, c.hoje) })).sort((a, b) => b.total - a.total);
}
function origemAlunos(meses, c) {
  const g = new Map();
  const ent = (o) => { const k = origemKey(o); return g.get(k) || g.set(k, { label: origemLabel(o), ativos: 0, novos: 0, exps: [] }).get(k); };
  for (const a of c.alunos) {
    if (a.status === 'ativo') ent(a.origem).ativos++;
    if (a.status !== 'experimental' && emMeses(a.matriculaEm, meses) && a.matriculaEm <= c.hoje) ent(a.origem).novos++;
  }
  for (const e of expDoPeriodo(meses, c)) ent(e.origem).exps.push(e);
  return [...g.values()].map((x) => { const f = funil(x.exps, c.hoje); return { label: x.label, ativos: x.ativos, novos: x.novos, experimentais: f.agendadasPassadas, matricularam: f.matriculou, conversao: f.convGeral, decididas: f.decididas }; })
    .sort((a, b) => b.ativos - a.ativos || b.novos - a.novos);
}
function tempoAteMatricula(meses, c) {
  const dias = []; let semVinculo = 0, incoerentes = 0;
  for (const e of expDoPeriodo(meses, c)) {
    if (e.status !== 'matriculou') continue;
    let a = e.alunoId ? S.get('alunos', e.alunoId) || c.alunos.find((x) => x.id === e.alunoId) : null;
    if (!a && onlyDigits(e.telefone).length >= 8) a = c.alunos.find((x) => onlyDigits(x.telefone) === onlyDigits(e.telefone));
    if (!a || !a.matriculaEm || !e.data) { semVinculo++; continue; }
    const d = diffDays(a.matriculaEm, e.data);
    if (d < 0) { incoerentes++; continue; }
    dias.push(d);
  }
  return { media: avg(dias), n: dias.length, semVinculo, incoerentes };
}

// ---------------------------------------------------------------- cálculos: RECEITA
function receitaMeses(meses, c) {
  return meses.map((ym) => {
    const por = {};
    for (const e of R.entradasDoMes(ym, c)) por[e.origem] = (por[e.origem] || 0) + e.valor;
    return { ym, por, total: sum(Object.values(por)) };
  });
}
function mensPagasNoPeriodo(meses, c) { return c.mensalidades.filter((m) => m.tipo === 'mensalidade' && m.status === 'paga' && emMeses(m.pagoEm, meses)); }
function receitaPorPlano(meses, c) {
  const g = new Map();
  for (const m of mensPagasNoPeriodo(meses, c)) {
    const a = c.alunos.find((x) => x.id === m.alunoId);
    const label = a ? (R.planoDoAluno(a, c.planos)?.nome || 'Sem plano') : 'Aluno removido';
    const cur = g.get(label) || { label, valor: 0, n: 0 };
    cur.valor += Number(m.valorPago) || 0; cur.n++; g.set(label, cur);
  }
  return [...g.values()].sort((a, b) => b.valor - a.valor);
}
function receitaPorTurma(meses, c) {
  const g = new Map();
  const add = (label, v) => { const cur = g.get(label) || { label, valor: 0 }; cur.valor += v; g.set(label, cur); };
  for (const m of mensPagasNoPeriodo(meses, c)) {
    const a = c.alunos.find((x) => x.id === m.alunoId);
    const ts = a ? (a.turmaIds || []).map((id) => c.turmas.find((t) => t.id === id)).filter(Boolean) : [];
    const v = Number(m.valorPago) || 0;
    if (!ts.length) add('Sem turma (inclui ex-alunos)', v); else ts.forEach((t) => add(t.nome, v / ts.length));
  }
  return [...g.values()].sort((a, b) => b.valor - a.valor);
}
function receitaPorAula(meses, c) {
  const minData = c.presencas.reduce((mn, p) => (p.data && (!mn || p.data < mn) ? p.data : mn), '');
  let rec = 0, aulas = 0, cobertos = 0;
  const porMes = meses.map((ym) => {
    const coberto = !!minData && minData <= iniMes(ym);
    const nAulas = c.presencas.filter((p) => p.status === 'realizada' && noMes(p.data, ym) && p.data <= c.hoje).length;
    const r = sum(c.mensalidades.filter((m) => m.tipo === 'mensalidade' && m.status === 'paga' && noMes(m.pagoEm, ym)), (m) => m.valorPago);
    if (coberto && nAulas > 0) { rec += r; aulas += nAulas; cobertos++; }
    return { ym, aulas: nAulas, receita: r, coberto, porAula: coberto && nAulas > 0 ? r / nAulas : null };
  });
  return { valor: aulas ? rec / aulas : null, aulas, cobertos, porMes, desde: minData };
}
function inadMes(ym, c) {
  const doMes = c.mensalidades.filter((m) => m.tipo === 'mensalidade' && m.status !== 'cancelada' && noMes(m.vencimento, ym) && m.vencimento < c.hoje);
  const faturado = sum(doMes, (m) => m.valorBase);
  const atraso = sum(doMes.filter((m) => R.statusMensalidade(m, c.hoje) === 'atrasada'), (m) => m.valorBase);
  return { ym, faturado, atraso, pct: pc(atraso, faturado) };
}
const FAIXAS_ATRASO = [[1, 7, '1 a 7 dias'], [8, 15, '8 a 15 dias'], [16, 30, '16 a 30 dias'], [31, 60, '31 a 60 dias'], [61, 99999, 'Mais de 60 dias']];
function faixasAtraso(c) {
  const at = c.mensalidades.filter((m) => m.tipo === 'mensalidade' && R.statusMensalidade(m, c.hoje) === 'atrasada');
  return FAIXAS_ATRASO.map(([a, b, label]) => {
    const l = at.filter((m) => { const d = diffDays(c.hoje, m.vencimento); return d >= a && d <= b; });
    return { label, n: l.length, valor: sum(l, (m) => m.valorBase), devido: sum(l, (m) => R.calcDevido(m, c.hoje, c.cfg).total) };
  });
}
function recuperacao(meses, c) {
  const v = c.mensalidades.filter((m) => m.tipo === 'mensalidade' && m.status !== 'cancelada' && emMeses(m.vencimento, meses) && m.vencimento < c.hoje);
  const tarde = v.filter((m) => m.status === 'paga' && m.pagoEm && m.pagoEm > m.vencimento);
  const aberto = v.filter((m) => R.statusMensalidade(m, c.hoje) === 'atrasada');
  const vencidas = tarde.length + aberto.length;
  return { vencidas, pagasAtraso: tarde.length, aindaAbertas: aberto.length, valorRecuperado: sum(tarde, (m) => m.valorPago), valorAberto: sum(aberto, (m) => m.valorBase), taxa: pc(tarde.length, vencidas) };
}
function churnMedio(c) {
  const cur = monthKey(c.hoje);
  let rows = [1, 2, 3, 4, 5, 6].map((k) => baseMes(addMonths(cur, -k), c)).filter((r) => r.inicio > 0 && r.churn != null);
  if (!rows.length) rows = [baseMes(cur, c)].filter((r) => r.inicio > 0 && r.churn != null);
  if (!rows.length) return null;
  return { pct: (sum(rows, (r) => r.cancelados) / sum(rows, (r) => r.inicio)) * 100, meses: rows.length, novosMedios: sum(rows, (r) => r.novos) / rows.length };
}
function previsaoMRR(c) {
  const m = mrrAtual(c), ch = churnMedio(c);
  if (!ch || !m.mrr) return null;
  const k = ch.pct / 100, cur = monthKey(c.hoje);
  const so = [], com = [];
  let a = m.mrr, b = m.mrr;
  for (let i = 1; i <= 3; i++) {
    a *= 1 - k;
    b = b * (1 - k) + (m.ticket != null ? ch.novosMedios * m.ticket : 0);
    so.push({ ym: addMonths(cur, i), valor: a }); com.push({ ym: addMonths(cur, i), valor: b });
  }
  return { base: m.mrr, churn: ch, so, com };
}

// ---------------------------------------------------------------- cálculos: OCUPAÇÃO
const capTurma = (t, c) => Number(t.capacidade) || Number(c.cfg.capacidadeTurma) || 0;
function ocupacaoTurmas(c) {
  const lista = c.turmas.filter((t) => t.ativa !== false).map((t) => {
    const n = R.alunosDaTurma(t, c.alunos).length, cap = capTurma(t, c);
    return { turma: t, n, cap, pct: pc(n, cap), minimo: Number(t.minimo) || 0 };
  }).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const alunos = sum(lista, (x) => x.n), cap = sum(lista, (x) => x.cap);
  return { lista, alunos, cap, pct: pc(alunos, cap) };
}
function mapaCalor(c) {
  const ts = c.turmas.filter((t) => t.ativa !== false && t.inicio && t.fim);
  const cells = {}; let h0 = 24, h1 = 0;
  for (const t of ts) {
    const ini = R.horaParaMin(t.inicio), fim = R.horaParaMin(t.fim), n = R.alunosDaTurma(t, c.alunos).length, cap = capTurma(t, c);
    for (let h = Math.floor(ini / 60); h * 60 < fim; h++) {
      h0 = Math.min(h0, h); h1 = Math.max(h1, h);
      for (const d of t.dias || []) { const k = `${d}|${h}`; const x = cells[k] || (cells[k] = { n: 0, cap: 0, nomes: [] }); x.n += n; x.cap += cap; x.nomes.push(t.nome); }
    }
  }
  return { cells, horas: h1 >= h0 ? Array.from({ length: h1 - h0 + 1 }, (_, i) => h0 + i) : [] };
}
// Uso das quadras no período, em fatias de 30 min, usando rules.blocosDoDia. Prioridade da fatia: bloqueio > aula > torneio > aluguel.
function usoQuadras(meses, c) {
  const quadras = c.cfg.quadras || [];
  const ini = iniMes(meses[0]), fim = ultimoDia(meses[meses.length - 1], c.hoje);
  const abre = R.horaParaMin(c.cfg.horaAbertura || '06:00'), fecha = R.horaParaMin(c.cfg.horaFechamento || '23:00');
  const reservas = c.reservas.filter((r) => r.status !== 'pre');
  const ctx = { turmas: c.turmas, reservas, presencas: c.presencas };
  const zero = () => ({ aula: 0, aluguel: 0, torneio: 0, bloqueio: 0, livre: 0 });
  const porQuadra = quadras.map((q) => ({ q, normal: zero(), pico: zero() }));
  const porHora = {}; let dias = 0;
  if (!quadras.length || !fecha || fecha <= abre || ini > fim) return { porQuadra, porHora, dias: 0, quadras: quadras.length };
  const prio = { bloqueio: 4, aula: 3, torneio: 2, aluguel: 1 };
  const cls = (tipo) => (tipo === 'bloqueio' ? 'bloqueio' : tipo === 'aula' ? 'aula' : tipo === 'torneio' ? 'torneio' : 'aluguel');
  for (let d = ini; d <= fim; d = addDays(d, 1)) {
    dias++;
    porQuadra.forEach((pq) => {
      const blocos = R.blocosDoDia(pq.q.id, d, ctx).map((b) => ({ i: R.horaParaMin(b.inicio), f: R.horaParaMin(b.fim), k: cls(b.tipo) }));
      for (let s = abre; s < fecha; s += 30) {
        const e = Math.min(s + 30, fecha), w = e - s;
        let k = 'livre', mins = w;
        for (const b of blocos) {
          const ov = Math.min(e, b.f) - Math.max(s, b.i);
          if (ov > 0 && (k === 'livre' || prio[b.k] > prio[k])) { k = b.k; mins = Math.min(w, ov); }
        }
        const faixa = R.ehPico(R.minParaHora(s), c.cfg) ? pq.pico : pq.normal;
        faixa[k] += mins; if (k !== 'livre') faixa.livre += w - mins; // sobra da fatia parcial
        const h = Math.floor(s / 60), ph = porHora[h] || (porHora[h] = zero());
        ph[k] += mins; if (k !== 'livre') ph.livre += w - mins;
      }
    });
  }
  return { porQuadra, porHora, dias, quadras: quadras.length };
}
const horasDe = (min) => min / 60;
function aluguelResumo(x) {
  const total = x.aula + x.aluguel + x.torneio + x.bloqueio + x.livre;
  const disp = x.aluguel + x.livre; // disponível para aluguel = o que não é aula, torneio ou bloqueio
  return { total, aula: x.aula, aluguel: x.aluguel, torneio: x.torneio, bloqueio: x.bloqueio, livre: x.livre, disp, taxa: pc(x.aluguel, disp) };
}
function usoPorHora(u) {
  return Object.keys(u.porHora).map(Number).sort((a, b) => a - b).map((h) => {
    const x = u.porHora[h], cap = x.aula + x.aluguel + x.torneio + x.livre; // bloqueio não conta como disponível
    return { hora: h, uso: x.aula + x.aluguel + x.torneio, cap, pct: pc(x.aula + x.aluguel + x.torneio, cap) };
  }).filter((r) => r.cap > 0);
}
function presencaTurmas(meses, c) {
  const ini = iniMes(meses[0]);
  const ps = c.presencas.filter((p) => p.data && p.data >= ini && p.data <= c.hoje);
  const g = new Map();
  for (const p of ps) {
    const t = c.turmas.find((x) => x.id === p.turmaId);
    const x = g.get(p.turmaId) || g.set(p.turmaId, { nome: t?.nome || 'Turma removida', realizadas: 0, canceladas: 0, presentes: 0, faltas: 0, justificadas: 0, reposicoes: 0 }).get(p.turmaId);
    if (p.status === 'realizada') {
      x.realizadas++; x.presentes += (p.presentes || []).length; x.faltas += (p.faltas || []).length;
      x.justificadas += (p.faltas || []).filter((f) => f.justificada).length; x.reposicoes += (p.reposicoes || []).length;
    } else x.canceladas++;
  }
  const lista = [...g.values()].map((x) => ({ ...x, media: x.realizadas ? x.presentes / x.realizadas : null, taxaPresenca: pc(x.presentes, x.presentes + x.faltas), taxaFaltas: pc(x.faltas, x.presentes + x.faltas) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const t = { realizadas: sum(lista, (x) => x.realizadas), canceladas: sum(lista, (x) => x.canceladas), presentes: sum(lista, (x) => x.presentes), faltas: sum(lista, (x) => x.faltas), justificadas: sum(lista, (x) => x.justificadas), reposicoes: sum(lista, (x) => x.reposicoes) };
  t.taxaPresenca = pc(t.presentes, t.presentes + t.faltas); t.taxaFaltas = pc(t.faltas, t.presentes + t.faltas);
  const datas = ps.map((p) => p.data).sort();
  return { lista, total: t, de: datas[0] || '', ate: datas[datas.length - 1] || '' };
}
function reposicoes(meses, c) {
  const cr = c.alunos.flatMap((a) => (a.creditos || []).map((x) => ({ ...x, alunoId: a.id })));
  const gerados = cr.filter((x) => emMeses(x.geradoEm, meses)).length;
  const usados = cr.filter((x) => emMeses(x.usadoEm, meses)).length;
  const vencidos = cr.filter((x) => !x.usadoEm && x.validoAte && emMeses(x.validoAte, meses) && x.validoAte < c.hoje).length;
  const emAberto = cr.filter((x) => !x.usadoEm && (!x.validoAte || x.validoAte >= c.hoje)).length;
  const aulasRepos = sum(c.presencas.filter((p) => emMeses(p.data, meses) && p.data <= c.hoje), (p) => (p.reposicoes || []).length);
  return { gerados, usados, vencidos, emAberto, aulasRepos, taxaUso: pc(usados, usados + vencidos), total: cr.length };
}

// ---------------------------------------------------------------- cálculos: UNIFORMES
const ehKit = (p) => p.tipo === 'kit' || (p.componentes || []).length > 0;
function custoMedio(prod, movimentos) {
  const ent = movimentos.filter((m) => m.produtoId === prod.id && m.tipo === 'entrada' && Number(m.custoUnit) > 0 && Number(m.qtd) > 0);
  const q = sum(ent, (m) => m.qtd);
  if (q > 0) return sum(ent, (m) => m.qtd * m.custoUnit) / q;
  return Number(prod.custo) > 0 ? Number(prod.custo) : null;
}
function uniformes(meses, c) {
  const ativos = c.alunos.filter((a) => a.status === 'ativo');
  const porStatus = { com: 0, sem: 0, 'pendente-entrega': 0, 'pendente-pagamento': 0 };
  const sem = [];
  for (const a of ativos) { const s = R.uniformeStatus(a, c.pedidos, c.mensalidades); porStatus[s]++; if (s === 'sem') sem.push(a); }
  const comUniforme = porStatus.com + porStatus['pendente-pagamento'];
  const abertos = ['solicitado', 'encomendado', 'pronto'].map((st) => {
    const l = c.pedidos.filter((p) => p.status === st);
    return { status: st, n: l.length, valor: sum(l, (p) => p.pagamento?.valorTotal), atrasados: l.filter((p) => p.previsaoEntrega && p.previsaoEntrega < c.hoje).length, idadeMedia: avg(l.filter((p) => p.data).map((p) => Math.max(0, diffDays(c.hoje, p.data)))) };
  });
  // estoque e giro
  const prods = c.produtos.filter((p) => !ehKit(p));
  const ids = new Set(prods.map((p) => p.id));
  const movs = c.movimentos.filter((m) => ids.has(m.produtoId) && m.data && m.data <= c.hoje);
  const ini = iniMes(meses[0]);
  const estEm = (d, pid) => sum(movs.filter((m) => m.data <= d && (!pid || m.produtoId === pid)), (m) => m.qtd);
  const SAIDAS = ['entrega', 'venda', 'brinde'];
  const saidasDe = (pid) => 0 - sum(movs.filter((m) => SAIDAS.includes(m.tipo) && m.data >= ini && (!pid || m.produtoId === pid)), (m) => m.qtd) || 0;
  const diasPer = diffDays(c.hoje, ini) + 1;
  const giroDe = (pid) => {
    const e0 = estEm(diaAntes(meses[0]), pid), e1 = estEm(c.hoje, pid), medio = (e0 + e1) / 2, s = saidasDe(pid);
    return { inicio: e0, fim: e1, medio, saidas: s, giro: medio > 0 ? s / medio : null, cobertura: s > 0 && e1 > 0 ? e1 / (s / diasPer) : null };
  };
  const giroTotal = giroDe(null);
  const giroProd = prods.filter((p) => p.ativo !== false).map((p) => ({ produto: p, ...giroDe(p.id) }));
  const abaixo = [];
  for (const p of prods) {
    if (p.ativo === false) continue;
    const est = R.estoqueDoProduto(p, movs, c.pedidos);
    for (const [t, e] of Object.entries(est)) if (e.abaixoMinimo) abaixo.push({ produto: p, tamanho: t, fisico: e.fisico, reservado: e.reservado, disponivel: e.disponivel, minimo: Number(p.minimo), encomendar: e.encomendar });
  }
  // receita e margem
  const caixa = sum(meses, (ym) => sum(R.entradasDoMes(ym, c).filter((e) => e.origem === 'uniformes'), (e) => e.valor));
  const dataEntrega = (p) => p.entregueEm || p.data;
  const entregues = c.pedidos.filter((p) => p.status === 'entregue' && emMeses(dataEntrega(p), meses) && dataEntrega(p) <= c.hoje);
  const cm = new Map(c.produtos.map((p) => [p.id, custoMedio(p, c.movimentos)]));
  let receita = 0, custo = 0, semCusto = 0, cortesias = 0, custoCortesia = 0;
  const pp = new Map();
  for (const p of entregues) {
    const cort = p.pagamento?.forma === 'cortesia';
    const rec = cort ? 0 : Number(p.pagamento?.valorTotal) || 0;
    receita += rec;
    if (cort) cortesias++;
    for (const it of p.itens || []) {
      const q = Number(it.qtd) || 0, cu = cm.get(it.produtoId);
      if (cu == null) semCusto += q;
      const cst = (cu || 0) * q; custo += cst; if (cort) custoCortesia += cst;
      const x = pp.get(it.produtoId) || pp.set(it.produtoId, { nome: it.nome || S.get('produtos', it.produtoId)?.nome || 'Produto removido', un: 0, unPagas: 0, tabela: 0, custo: 0, custoUn: cu }).get(it.produtoId);
      x.un += q; if (!cort) { x.unPagas += q; x.tabela += q * (Number(it.preco) || 0); } x.custo += cst;
    }
  }
  const porProduto = [...pp.values()].map((x) => ({ ...x, margem: x.unPagas ? x.tabela - (x.custoUn || 0) * x.unPagas : null, margemPct: x.tabela > 0 && x.custoUn != null ? ((x.tabela - x.custoUn * x.unPagas) / x.tabela) * 100 : null }))
    .sort((a, b) => b.un - a.un);
  return {
    ativos: ativos.length, porStatus, comUniforme, pct: pc(comUniforme, ativos.length), sem, abertos, giroTotal, giroProd, abaixo, caixa, pedidosEntregues: entregues.length,
    receita, custo, margem: receita - custo, margemPct: pc(receita - custo, receita), semCusto, cortesias, custoCortesia, porProduto, diasPer,
  };
}

// ---------------------------------------------------------------- cálculos: resumo do mês
function resumoMes(ym, c) {
  const ref = ultimoDia(ym, c.hoje), b = baseMes(ym, c);
  const ent = R.entradasDoMes(ym, c), sai = R.saidasDoMes(ym, c);
  const recebido = sum(ent, (e) => e.valor), despesas = sum(sai, (s) => s.valor);
  const exp = funil(c.experimentais.filter((e) => noMes(e.data, ym)), c.hoje);
  return {
    ym, ref, parcial: ym === monthKey(c.hoje),
    alunos: b.fim, novos: b.novos, cancelados: b.cancelados, churn: b.churn, mrr: mrrEm(ref, c),
    recebido, mensalidades: sum(ent.filter((e) => e.origem === 'mensalidades'), (e) => e.valor), uniformes: sum(ent.filter((e) => e.origem === 'uniformes'), (e) => e.valor),
    despesas, resultado: recebido - despesas, inad: inadMes(ym, c).pct,
    expAgendadas: exp.agendadasPassadas, expCompareceram: exp.compareceram, expMatricularam: exp.matriculou, expConversao: exp.convGeral,
  };
}
export const _calc = {
  vigenteEm, mrrEm, baseMes, churnPeriodo, retencaoPeriodo, mrrAtual, permanencia, ltv, motivos, distribuicoes, risco, funil, funilPorOrigem, origemAlunos, tempoAteMatricula,
  receitaMeses, receitaPorPlano, receitaPorTurma, receitaPorAula, inadMes, faixasAtraso, recuperacao, churnMedio, previsaoMRR, ocupacaoTurmas, mapaCalor, usoQuadras,
  aluguelResumo, usoPorHora, presencaTurmas, reposicoes, uniformes, resumoMes, mesesDoPeriodo, mkCtx, qualidade,
};

// ================================================================ INTERFACE
const nf = (v, d = 0) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fPct = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : `${nf(v, d)}%`);
const csvNum = (v, d) => (v == null || !Number.isFinite(v) ? '' : Number(v).toFixed(d).replace('.', ','));
const na = (why = '') => `<span class="rel-na"${why ? ` title="${esc(why)}"` : ''}>sem dados suficientes</span>`;
const ok = (v) => v != null && Number.isFinite(v);
const orNa = (v, f, why) => (ok(v) ? f(v) : na(why));
const lbl = (ym) => fmtMonthShort(ym);

// formatos de coluna: d = como aparece na tela, c = como vai para o CSV
const FMT = {
  txt: { d: (v) => esc(v ?? ''), c: (v) => String(v ?? '') },
  int: { d: (v) => (ok(v) ? nf(v) : '—'), c: (v) => (ok(v) ? String(v) : '') },
  dec: { d: (v) => (ok(v) ? nf(v, 1) : '—'), c: (v) => csvNum(v, 1) },
  money: { d: (v) => (ok(v) ? money(v) : '—'), c: (v) => csvNum(v, 2) },
  pct: { d: (v) => fPct(v) || '—', c: (v) => csvNum(v, 1) },
  date: { d: (v) => (v ? fmtDate(v) : '—'), c: (v) => (v ? fmtDate(v) : '') },
};
const NUMERIC = new Set(['int', 'dec', 'money', 'pct']);
function arquivo(id) { return `relatorio-${id}-${periodo === 'mes' ? 'mes-atual' : periodo + '-meses'}.csv`; }

/** Tabela com botão CSV. cols: [{h, t}], rows: matriz de valores (ou {h: html, c: texto}). */
function tabela({ id, titulo = '', cols, rows, bare = false, empty: vazio = 'Nada para mostrar neste período.' }) {
  if (!rows.length) return `<p class="muted small rel-vazio">${esc(vazio)}</p>`;
  EXPORTS.set(id, { titulo: titulo || id, file: arquivo(id), rows: [cols.map((c) => c.h), ...rows.map((r) => r.map((v, i) => (v && typeof v === 'object' ? v.c : FMT[cols[i].t || 'txt'].c(v))))] });
  const head = cols.map((c) => `<th class="${NUMERIC.has(c.t) ? 'num' : ''}">${esc(c.h)}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((v, i) => { const t = cols[i].t || 'txt'; return `<td class="${NUMERIC.has(t) ? 'num' : ''}">${v && typeof v === 'object' ? v.h : FMT[t].d(v)}</td>`; }).join('')}</tr>`).join('');
  const csv = btn('CSV', { act: 'csv', data: { id }, ic: 'download', small: true, title: `Baixar a tabela "${titulo || id}" em CSV (abre no Excel)` });
  return `<div class="rel-tbl">${bare ? `<div class="rel-th rel-th-bare">${csv}</div>` : `<div class="rel-th"><h3>${esc(titulo)}</h3>${csv}</div>`}<div class="scroll-x"><table class="tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}
const verDados = (inner) => `<details class="rel-det"><summary>Ver dados</summary>${inner}</details>`;

function infoBtn(k) {
  const i = INFO[k];
  return i ? `<button type="button" class="rel-i" data-act="info" data-k="${esc(k)}" aria-label="Entenda: ${esc(i.t)}" title="O que é isto?">i</button>` : '';
}
function rkpi({ label, value, sub = '', kind = '', info = '' }) {
  return `<div class="kpi ${kind ? 'kpi-' + kind : ''}"><div class="kpi-top"><span>${esc(label)}</span>${info ? infoBtn(info) : ''}</div><div class="kpi-val">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
}
const card = (titulo, info, corpo, extra = '') => section(titulo, corpo, (info ? infoBtn(info) : '') + extra);
const cap = (txt) => `<p class="muted small rel-cap">${txt}</p>`;

// ---------------------------------------------------------------- gráficos SVG
function chartW(cols = 1) {
  const vw = window.innerWidth || 1280;
  const main = vw > 900 ? Math.min(vw - 244 - 56, 1264) : vw - 28;
  return clamp(cols === 2 && vw > 900 ? (main - 16) / 2 - 34 : main - 34, 280, 760);
}
function eixoY(max, inteiro) {
  const raw = max / 4 || 1, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  if (inteiro) step = Math.max(1, Math.ceil(step));
  return { step, ymax: step * Math.max(1, Math.ceil(max / step - 1e-9)) };
}
const compacto = (v) => (Math.abs(v) >= 1000 ? `${nf(v / 1000, v % 1000 === 0 ? 0 : 1)} mil` : nf(v, v % 1 ? 1 : 0));
const textW = (s) => String(s).length * 6.3;
const topRound = (x, y, w, h, r0) => { const r = Math.min(r0, h, w / 2); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; };
const legenda = (series) => `<ul class="rel-leg" aria-label="Legenda">${series.map((s) => `<li><i style="background:${s.color}"></i>${esc(s.name)}</li>`).join('')}</ul>`;

function eixosSvg({ W, H, L, T, B, ymax, step, unit, fmtTick }) {
  let g = `<text class="rel-ax" x="4" y="12">${esc(unit)}</text>`;
  const ph = H - T - B;
  for (let v = 0; v <= ymax + 1e-9; v += step) {
    const y = T + ph - (v / ymax) * ph;
    g += `<line class="${v === 0 ? 'rel-base' : 'rel-grid'}" x1="${L}" x2="${W - 10}" y1="${y}" y2="${y}"/><text class="rel-ax" x="${L - 6}" y="${y + 4}" text-anchor="end">${esc(fmtTick(v))}</text>`;
  }
  return g;
}
function rotulosX(cats, L, catW, T, ph) {
  const stepL = Math.max(1, Math.ceil((Math.max(...cats.map((c) => textW(c))) + 8) / catW));
  return cats.map((c, i) => ((cats.length - 1 - i) % stepL === 0 ? `<text class="rel-ax" x="${L + catW * (i + 0.5)}" y="${T + ph + 18}" text-anchor="middle">${esc(c)}</text>` : '')).join('');
}
function colChart({ id, titulo, unit, cats, series, stacked = false, fmt = (v) => nf(v), fmtTick = compacto, inteiro = false, cols = 1, aria = '' }) {
  const n = cats.length, ns = series.length;
  const tot = cats.map((_, i) => (stacked ? sum(series, (s) => s.values[i]) : Math.max(0, ...series.map((s) => s.values[i] || 0))));
  const max = Math.max(0, ...tot);
  if (!n || !max) return `<p class="muted small rel-vazio">Sem valores para mostrar neste período.</p>`;
  const W = chartW(cols), H = 250, L = 46, T = 26, B = 30, ph = H - T - B, catW = (W - L - 10) / n;
  const { step, ymax } = eixoY(max, inteiro);
  let g = eixosSvg({ W, H, L, T, B, ymax, step, unit, fmtTick }) + rotulosX(cats, L, catW, T, ph);
  const barW = stacked ? Math.min(46, catW * 0.7) : Math.min(34, (catW * 0.76) / ns - 2);
  cats.forEach((c, i) => {
    const cx = L + catW * (i + 0.5);
    if (stacked) {
      let acc = 0;
      series.forEach((s, j) => {
        const v = s.values[i] || 0; if (v <= 0) return;
        const h = (v / ymax) * ph, y = T + ph - ((acc + v) / ymax) * ph, last = !series.slice(j + 1).some((z) => (z.values[i] || 0) > 0);
        g += last ? `<path d="${topRound(cx - barW / 2, y, barW, h, 3)}" style="fill:${s.color};stroke:var(--surface);stroke-width:1.5"><title>${esc(`${c} · ${s.name}: ${fmt(v)}`)}</title></path>`
          : `<rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${h}" style="fill:${s.color};stroke:var(--surface);stroke-width:1.5"><title>${esc(`${c} · ${s.name}: ${fmt(v)}`)}</title></rect>`;
        acc += v;
      });
      const t = fmt(acc);
      if (acc > 0 && textW(t) <= catW * 0.98) g += `<text class="rel-val" x="${cx}" y="${T + ph - (acc / ymax) * ph - 5}" text-anchor="middle">${esc(t)}</text>`;
    } else {
      const gw = ns * barW + (ns - 1) * 3;
      series.forEach((s, j) => {
        const v = s.values[i] || 0, h = Math.max(v > 0 ? 1.5 : 0, (v / ymax) * ph), x = cx - gw / 2 + j * (barW + 3), y = T + ph - h;
        if (h > 0) g += `<path d="${topRound(x, y, barW, h, 3)}" style="fill:${s.color}"><title>${esc(`${c} · ${s.name}: ${fmt(v)}`)}</title></path>`;
        const t = fmt(v);
        if ((v > 0 || ns > 1) && textW(t) <= (ns > 1 ? barW + 3 : catW - 2)) g += `<text class="rel-val" x="${x + barW / 2}" y="${y - 5}" text-anchor="middle">${esc(t)}</text>`;
      });
    }
  });
  const desc = aria || `${titulo}. ` + cats.map((c, i) => `${c}: ${series.map((s) => `${s.name} ${fmt(s.values[i] || 0)}`).join(', ')}`).join('; ');
  const dados = tabela({
    id, titulo, bare: true,
    cols: [{ h: 'Período' }, ...series.map((s) => ({ h: s.name + (unit === 'R$' ? ' (R$)' : ''), t: unit === 'R$' ? 'money' : 'int' })), ...(stacked ? [{ h: 'Total', t: unit === 'R$' ? 'money' : 'int' }] : [])],
    rows: cats.map((c, i) => [c, ...series.map((s) => s.values[i] || 0), ...(stacked ? [tot[i]] : [])]),
  });
  return `<figure class="rel-fig" style="max-width:${W}px"><svg class="rel-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(desc)}" style="width:100%;height:auto">${g}</svg>${ns > 1 ? legenda(series) : ''}</figure>${verDados(dados)}`;
}
function lineChart({ id, titulo, unit = '%', cats, values, color = 'var(--danger)', name, fmt = (v) => fPct(v), cols = 1, extra = [] }) {
  const n = cats.length, vals = values.filter(ok);
  if (!vals.length) return `<p class="muted small rel-vazio">${na('Precisa de pelo menos 1 mês de histórico com alunos matriculados no início do mês.')}</p>`;
  const W = chartW(cols), H = 230, L = 46, T = 26, B = 30, ph = H - T - B, catW = (W - L - 10) / n;
  const { step, ymax } = eixoY(Math.max(...vals, 1), false);
  const X = (i) => L + catW * (i + 0.5), Y = (v) => T + ph - (v / ymax) * ph;
  let g = eixosSvg({ W, H, L, T, B, ymax, step, unit, fmtTick: (v) => nf(v, step < 1 ? 1 : 0) }) + rotulosX(cats, L, catW, T, ph);
  let d = '', pen = false;
  values.forEach((v, i) => { if (!ok(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i)},${Y(v)}`; pen = true; });
  g += `<path d="${d}" fill="none" style="stroke:${color};stroke-width:2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  const stepL = Math.max(1, Math.ceil((textW('00,0%') + 6) / catW));
  values.forEach((v, i) => {
    if (!ok(v)) return;
    g += `<circle cx="${X(i)}" cy="${Y(v)}" r="4.5" style="fill:${color};stroke:var(--surface);stroke-width:2"><title>${esc(`${cats[i]} · ${name}: ${fmt(v)}`)}</title></circle>`;
    if ((n - 1 - i) % stepL === 0) g += `<text class="rel-val" x="${X(i)}" y="${Y(v) - 10}" text-anchor="middle">${esc(fmt(v))}</text>`;
  });
  const desc = `${titulo}. ` + cats.map((c, i) => `${c}: ${ok(values[i]) ? fmt(values[i]) : 'sem dados'}`).join('; ');
  const dados = tabela({ id, titulo, bare: true, cols: [{ h: 'Período' }, { h: name, t: 'pct' }, ...extra.map((e) => ({ h: e.h, t: e.t }))], rows: cats.map((c, i) => [c, values[i], ...extra.map((e) => e.v[i])]) });
  return `<figure class="rel-fig" style="max-width:${W}px"><svg class="rel-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(desc)}" style="width:100%;height:auto">${g}</svg></figure>${verDados(dados)}`;
}
/** Barras horizontais em HTML (lista com barra). items: [{label, value, text, sub}] */
function hbars(items, { kind = 'brand', max } = {}) {
  if (!items.length) return `<p class="muted small rel-vazio">Nada para mostrar neste período.</p>`;
  const m = max ?? Math.max(...items.map((i) => i.value), 0);
  return `<div class="rel-hb">${items.map((i) => `<div class="rel-hb-r"><div class="rel-hb-l"><span>${esc(i.label)}</span>${i.sub ? `<small class="muted">${esc(i.sub)}</small>` : ''}</div>${bar(i.value, m, i.kind || kind)}<b class="num">${esc(i.text)}</b></div>`).join('')}</div>`;
}
const distBars = (lista, total) => hbars(lista.map((x) => ({ label: x.label, value: x.n, text: `${nf(x.n)} (${nf(pc(x.n, total) || 0, 0)}%)` })));

// ---------------------------------------------------------------- explicações (botão "i")
const I = (t, o, c, b) => ({ t, o, c, b });
const INFO = {
  base: I('Base de alunos', 'Quantos alunos você tem em cada situação hoje: ativos, trancados, experimentais e cancelados.', 'É só a contagem de alunos por situação cadastrada na ficha.', 'Quanto mais alunos ativos e menos cancelados em relação ao total, mais saudável. Acompanhe se a base está crescendo mês a mês.'),
  novosCancel: I('Novos e cancelados por mês', 'Quantos alunos entraram (matrícula) e quantos saíram (cancelamento) em cada mês.', 'Novos: alunos com data de matrícula dentro do mês (experimentais não contam). Cancelados: alunos com data de cancelamento dentro do mês.', 'Novos maiores que cancelados = a arena está crescendo. Se os cancelados ficam sempre perto dos novos, você está só "enchendo balde furado".'),
  churn: I('Churn (cancelamento mensal)', 'A porcentagem dos alunos que você tinha no começo do mês e que cancelaram naquele mês. É o "furo do balde".', 'Cancelados do mês ÷ alunos com matrícula vigente no início do mês × 100. Em períodos longos, soma dos cancelados ÷ soma dos alunos de cada início de mês. Alunos trancados ainda contam como alunos. Mês em andamento mostra só o que já aconteceu.', 'Como regra prática para escolas esportivas: abaixo de 5% ao mês é bom; de 5% a 8% pede atenção; acima de 8% é alerta. Precisa de pelo menos 1 mês de histórico.'),
  retencao: I('Retenção', 'A porcentagem dos alunos que continuam com você. É o oposto do churn.', 'Mensal: 100% − churn. No período: dos alunos que existiam no começo, quantos continuam matriculados no fim ÷ alunos do começo × 100.', 'Acima de 95% ao mês é muito bom. Quanto maior, mais barato fica manter a arena cheia, porque você não precisa conquistar tanta gente nova.'),
  permanencia: I('Permanência média', 'Por quantos meses, em média, um aluno fica na arena.', 'Para cada aluno: meses entre a data de matrícula e a data de cancelamento (ou hoje, se ainda está ativo). Depois tira-se a média. Alunos sem data de matrícula ficam de fora. Como os ativos contam até hoje, o número tende a subir com o tempo.', 'Para escolas esportivas, acima de 10 a 12 meses é muito bom. Abaixo de 6 meses indica que o aluno desiste cedo.'),
  ltv: I('LTV (valor do aluno ao longo do tempo)', 'Quanto, em média, um aluno deixa de dinheiro em mensalidades enquanto está com você.', 'Ticket médio × permanência média em meses. É uma estimativa: não inclui uniforme nem aluguel.', 'Use para decidir quanto vale gastar para trazer um aluno novo (anúncios, brindes, aula experimental). O custo para conquistar um aluno deve ser bem menor que o LTV.'),
  motivos: I('Motivos de cancelamento', 'Por que os alunos estão saindo, segundo o que foi anotado no cancelamento.', 'Contagem dos cancelamentos do período agrupados pelo motivo informado. Quem não teve motivo anotado aparece como "Não informado".', 'Se muitos motivos são "Não informado", comece a perguntar e anotar. Motivos que você controla (horário, preço, atendimento) são os que mais vale atacar.'),
  perfil: I('Perfil dos alunos ativos', 'Como seus alunos ativos se dividem por nível, plano, turma, faixa etária e origem.', 'Contagem dos alunos com situação "ativo". Um aluno em duas turmas aparece nas duas.', 'Não existe número certo: serve para enxergar dependência (por exemplo, 70% vindos de uma só origem) e oportunidades (faixas etárias ou níveis pouco atendidos).'),
  origem: I('Origem e conversão dos alunos', 'De onde vêm seus alunos e qual origem realmente vira matrícula.', 'Ativos e entradas por origem cadastrada na ficha. Conversão: aulas experimentais da origem que viraram matrícula ÷ experimentais já decididas (matriculou, compareceu, faltou ou perdido).', 'Origens com muitos alunos e boa conversão merecem mais investimento. Indicação costuma ser a que mais converte e mais permanece.'),
  risco: I('Alunos de maior risco', 'Alunos ativos que estão sumindo das aulas e podem cancelar em breve.', 'Aluno ativo, com turma, sem presença registrada há 14 dias ou mais (ou nunca teve presença desde a matrícula). O valor em risco é a mensalidade do aluno.', 'O ideal é uma lista curta. Chame cada um com carinho (uma mensagem de "sentimos sua falta") antes de a cobrança do próximo mês chegar.'),
  mrr: I('MRR (receita mensal recorrente)', 'O valor que entra todo mês só com as mensalidades dos alunos ativos, se ninguém entrar nem sair.', 'Soma do valor mensal (plano ou valor personalizado) de todos os alunos com situação "ativo". Trancados e experimentais não entram.', 'Importa mais a tendência: MRR subindo mês a mês é crescimento. Compare com suas despesas fixas para saber a folga.'),
  ticket: I('Ticket médio', 'Quanto cada aluno ativo paga, em média, por mês.', 'MRR ÷ número de alunos ativos que têm plano com valor. Quem está sem plano fica de fora para não distorcer a média.', 'Ticket subindo com churn estável indica planos mais valiosos (2x ou 3x por semana). Ticket caindo pode ser excesso de descontos.'),
  recOrigem: I('Receita por origem e por mês', 'De onde vem o dinheiro que entrou no caixa: mensalidades, uniformes, aluguel de quadra, torneios, etc.', 'Pagamentos recebidos em cada mês (pela data do pagamento), somando cobranças de alunos pagas e receitas lançadas, agrupados por tipo de receita.', 'Receita bem diversificada protege a arena: se as mensalidades caírem, aluguel e eventos seguram o caixa. Mensalidades costumam ser a base.'),
  recPlano: I('Receita por plano', 'Quanto cada plano rendeu no período.', 'Mensalidades pagas no período (pela data do pagamento), agrupadas pelo plano atual do aluno.', 'Mostra qual plano sustenta o negócio. Se um plano barato tem muitos alunos e rende pouco, vale pensar em incentivar a subida de plano.'),
  recTurma: I('Receita por turma', 'Quanto cada turma rendeu em mensalidades.', 'Mensalidades pagas no período, divididas igualmente entre as turmas em que o aluno está matriculado (aluno em 2 turmas: metade para cada). Ex-alunos e alunos sem turma ficam em "Sem turma".', 'Compare a receita da turma com o custo do professor e da quadra naquele horário. Turmas que rendem pouco talvez precisem de mais alunos ou de outro horário.'),
  recAula: I('Receita por aula dada', 'Quanto de mensalidade você recebe, em média, para cada aula que realmente aconteceu.', 'Mensalidades recebidas no mês ÷ número de aulas realizadas no mês (aulas canceladas por chuva não contam). Só calcula nos meses em que há presença registrada o mês inteiro.', 'Compare com o custo por aula (professor + quadra). Se a receita por aula é menor que o custo, a aula dá prejuízo.'),
  inad: I('Inadimplência', 'A parte do que você cobrou que já venceu e ainda não foi paga.', 'Valor das mensalidades vencidas e não pagas ÷ valor das mensalidades do mês que já venceram × 100. Considera só mensalidades (uniforme atrasado não entra). Meses antigos mudam quando alguém paga depois.', 'Abaixo de 5% é bom; de 5% a 10% é atenção; acima de 10% pede ação (régua de cobrança, conversa, renegociação).'),
  faixaAtraso: I('Atrasos por faixa de dias', 'Há quanto tempo as mensalidades em aberto estão vencidas.', 'Mensalidades vencidas e não pagas hoje, agrupadas pelos dias de atraso. "Valor atualizado" inclui multa e juros.', 'Quanto mais dinheiro nas faixas curtas (até 15 dias), melhor: atraso recente é fácil de recuperar. Acima de 60 dias a chance de receber cai muito.'),
  recuperacao: I('Taxa de recuperação', 'De todas as mensalidades que passaram do vencimento, quantas acabaram sendo pagas (mesmo atrasadas).', 'Mensalidades pagas depois do vencimento ÷ (pagas depois do vencimento + ainda em aberto vencidas) × 100, no período.', 'Acima de 80% mostra que sua cobrança funciona. Abaixo de 50% indica que atraso vira calote.'),
  previsao: I('Previsão do MRR', 'Uma estimativa de como a receita das mensalidades fica nos próximos 3 meses se nada mudar.', 'Parte do MRR atual e aplica o churn médio dos últimos meses fechados (até 6). No segundo cenário soma também os alunos novos no ritmo médio desses meses × ticket médio. É uma projeção simples, não uma promessa.', 'Se o cenário com novos alunos cai mesmo assim, você precisa captar mais ou cancelar menos.'),
  ocupTurma: I('Ocupação das turmas', 'Quanto das vagas de cada turma está preenchido.', 'Alunos da turma ÷ capacidade da turma × 100. Capacidade vem da turma (ou da configuração).', 'Entre 70% e 90% é o ponto ideal: turma cheia o bastante para dar lucro e ainda com folga para experimental e reposição. Abaixo do mínimo da turma, pense em juntar ou fechar.'),
  mapa: I('Mapa de calor das turmas', 'Mostra em quais dias e horários suas turmas estão mais cheias.', 'Para cada dia da semana e hora com turma: alunos ÷ vagas das turmas daquele horário. Quanto mais escuro, mais cheio. Células sem turma ficam vazias.', 'Horários bem escuros pedem nova turma ou lista de espera; muito claros pedem divulgação ou mudança de horário.'),
  aluguel: I('Aluguel de quadra: horas vendidas', 'Das horas que sobram depois das aulas e bloqueios, quantas você conseguiu alugar.', 'Horas disponíveis = horas de funcionamento − aulas − bloqueios − torneios. Vendidas = aluguéis avulsos e mensalistas (pré-reservas e cancelados não contam). Separado por quadra e por horário normal ou de pico. Usa o dia a dia até hoje; aulas seguem a grade atual das turmas.', 'Horário de pico acima de 70% vendido é bom. Horário normal costuma ser menor: use promoções para preencher.'),
  horarios: I('Melhores e piores horários', 'Em quais horas do dia as quadras mais e menos são usadas.', 'Em cada hora: minutos usados (aula + aluguel + torneio) ÷ minutos disponíveis (sem bloqueios) de todas as quadras, no período.', 'Use os piores horários para criar promoções ou novas turmas; nos melhores, avalie ajustar o preço.'),
  presenca: I('Presença média por turma', 'Quantos alunos, em média, aparecem em cada aula.', 'Total de presentes ÷ aulas realizadas no período, por turma. Aulas canceladas não contam. Só considera as datas em que há chamada registrada.', 'Compare com o número de alunos da turma: se aparecem bem menos do que o total, há muita falta.'),
  faltas: I('Taxa de faltas', 'A porcentagem de vezes em que o aluno estava esperado na aula e não veio.', 'Faltas ÷ (presenças + faltas) × 100 nas aulas realizadas. Faltas justificadas aparecem à parte.', 'Até 20% é comum. Acima de 30% numa turma indica risco de cancelamento: converse com os alunos que mais faltam.'),
  reposicao: I('Uso de reposições', 'Quantas aulas de reposição (por chuva ou ausência justificada) foram geradas, usadas ou perdidas.', 'Créditos de reposição nas fichas: gerados e usados no período, vencidos sem uso e ainda em aberto. Taxa de uso = usados ÷ (usados + vencidos).', 'Muitos créditos vencendo sem uso significa aluno que perdeu aula e não voltou: bom momento para um lembrete.'),
  funil: I('Funil de aulas experimentais', 'O caminho do interessado: agendou a aula, apareceu, matriculou.', 'Considera as aulas experimentais do período com data até hoje. Compareceram = "compareceu" + "matriculou". Matricularam = "matriculou". Agendadas sem resultado registrado ficam de fora das taxas.', 'Cada etapa perde gente: o importante é saber onde perde mais. Perde na primeira? Confirme a aula na véspera. Perde na segunda? Melhore a aula e o acompanhamento.'),
  comparecimento: I('Taxa de comparecimento', 'Dos que agendaram uma aula experimental e já passaram da data, quantos apareceram.', 'Compareceram ÷ (compareceram + faltaram) × 100. Os marcados como "perdido" ficam de fora porque o sistema não sabe se vieram.', 'Acima de 70% é bom. Abaixo disso, mande lembrete no dia anterior pelo WhatsApp.'),
  conversao: I('Taxa de conversão', 'Dos que fizeram a aula experimental, quantos viraram alunos.', 'De quem veio: matricularam ÷ compareceram × 100. Geral: matricularam ÷ aulas já decididas (matriculou, compareceu, faltou ou perdido) × 100.', 'De quem veio, acima de 40% é bom. Combine a aula com uma oferta de matrícula na hora.'),
  tempoMatricula: I('Tempo até a matrícula', 'Quantos dias passam, em média, entre a aula experimental e a matrícula.', 'Dias entre a data da aula experimental e a data de matrícula do aluno, ligando pelo aluno cadastrado ou pelo telefone. Só entra quem tem esse vínculo.', 'Quanto menor, melhor. Se passa de 7 dias, vale fazer um contato em até 48 horas depois da aula.'),
  unifPct: I('Alunos com uniforme', 'Quantos alunos ativos já têm uniforme da arena.', 'Alunos ativos com pedido entregue (incluindo os que ainda devem alguma parcela) ÷ alunos ativos × 100. Quem tem pedido ainda não entregue aparece à parte.', 'Uniforme fortalece a marca e o senso de turma, mas nunca é obrigatório. Uma meta como 70% a 80% já é boa.'),
  pedidosAbertos: I('Pedidos de uniforme em aberto', 'Pedidos que ainda não chegaram na mão do aluno.', 'Pedidos nas etapas solicitado, encomendado e pronto, com o valor e quantos passaram da previsão de entrega.', 'Pedidos "prontos" parados são dinheiro e cliente esperando: avise o aluno. Pedidos atrasados com o fornecedor merecem cobrança.'),
  giro: I('Giro de estoque', 'Quantas vezes o estoque "gira" (sai e é reposto) no período.', 'Peças que saíram (entrega, venda e brinde) ÷ estoque médio (média entre o início e o fim do período). Cobertura = quantos dias o estoque atual dura no ritmo de saída do período.', 'Giro alto e cobertura curta pedem reposição. Giro muito baixo é dinheiro parado em peça que não vende.'),
  abaixoMin: I('Itens abaixo do mínimo', 'Peças cujo estoque disponível está no mínimo ou abaixo dele.', 'Estoque físico − peças já separadas para pedidos prontos, comparado ao mínimo do produto.', 'A lista ideal é vazia. Use para montar o pedido ao fornecedor.'),
  margem: I('Receita e margem de uniformes', 'Quanto os uniformes entregues renderam e quanto sobrou depois do custo das peças.', 'Receita = valor dos pedidos entregues no período (cortesia vale zero). Custo = custo médio de compra de cada peça × quantidade. Margem = receita − custo. Por produto: preço de tabela − custo médio.', 'Margem acima de 40% é saudável para uniforme. Cortesias são custo: acompanhe quantas você dá.'),
  resumo: I('Resumo do mês', 'Um texto pronto com os principais números do mês, para mandar ao sócio.', 'Reúne alunos, dinheiro, inadimplência e aulas experimentais do mês escolhido, com a variação em relação ao mês anterior. No mês em andamento, os números são parciais.', 'Compare sempre com o mês anterior e olhe a direção, não só o valor.'),
};

// ---------------------------------------------------------------- aba ALUNOS
const kpis = (itens) => `<div class="rel-kpis">${itens.map(rkpi).join('')}</div>`;
const STATUS_ORDEM = [['ativo', 'ok'], ['trancado', 'warn'], ['experimental', 'info'], ['cancelado', 'muted']];
function tabAlunos(c, meses) {
  const sm = mesesSerie(periodo, c.hoje), serie = sm.map((m) => baseMes(m, c));
  const ch = churnPeriodo(meses, c), ret = retencaoPeriodo(meses, c), perm = permanencia(c), lv = ltv(c), mrr = mrrAtual(c);
  const WHY_CH = 'Precisa de pelo menos 1 mês de histórico com alunos matriculados no início do mês.';
  const porSt = Object.fromEntries(STATUS_ORDEM.map(([s]) => [s, c.alunos.filter((a) => a.status === s).length]));
  const k = kpis([
    { label: 'Alunos ativos', value: nf(porSt.ativo), sub: `${nf(porSt.trancado)} trancado(s) · ${nf(porSt.experimental)} experimental(is)`, kind: 'brand', info: 'base' },
    { label: 'Churn mensal', value: orNa(ch?.pct, (v) => fPct(v), WHY_CH), sub: ch ? (ch.parcial ? 'mês em andamento (parcial)' : `${nf(ch.cancelados)} cancelamento(s) em ${nf(ch.meses)} mês(es)`) : 'faltam alunos no início do mês', kind: ch ? (ch.pct > 8 ? 'danger' : ch.pct > 5 ? 'warn' : 'ok') : '', info: 'churn' },
    { label: 'Retenção', value: orNa(ret?.pct, (v) => fPct(v), WHY_CH), sub: ret ? `${nf(ret.seguem)} de ${nf(ret.base)} alunos do início continuam` : 'faltam alunos no início do período', kind: 'ok', info: 'retencao' },
    { label: 'Permanência média', value: orNa(perm?.meses, (v) => `${nf(v, 1)} meses`, 'Precisa de pelo menos 3 alunos com data de matrícula.'), sub: perm ? `média de ${nf(perm.n)} aluno(s)` : 'poucos alunos com data de matrícula', kind: 'info', info: 'permanencia' },
    { label: 'LTV estimado', value: orNa(lv?.valor, money, 'Precisa de ticket médio e permanência.'), sub: lv ? `${money(lv.ticket)} × ${nf(lv.meses, 1)} meses` : 'ticket médio × permanência', kind: 'brand', info: 'ltv' },
  ]);
  const base = card('Base atual de alunos', 'base', hbars(STATUS_ORDEM.map(([s, kd]) => ({ label: R.statusAlunoLabel(s), value: porSt[s], text: nf(porSt[s]), kind: kd === 'ok' ? 'brand' : kd === 'warn' ? 'warn' : kd === 'info' ? 'info' : 'danger' }))) + cap(`Total cadastrado: ${nf(c.alunos.length)}. Ticket médio dos ativos: ${mrr.ticket != null ? money(mrr.ticket) : 'sem dados suficientes'}.`));
  const nc = card('Novos × cancelados por mês', 'novosCancel', colChart({
    id: 'alunos-novos-cancelados', titulo: 'Novos e cancelados por mês', unit: 'alunos', inteiro: true, cats: sm.map(lbl),
    series: [{ name: 'Novos alunos', color: 'var(--brand)', values: serie.map((r) => r.novos) }, { name: 'Cancelados', color: 'var(--danger)', values: serie.map((r) => r.cancelados) }], cols: 2,
  }) + (periodo === 'mes' ? cap('Para dar contexto, o gráfico mostra os 3 últimos meses. O último mês ainda está em andamento.') : ''));
  const chu = card('Churn e retenção por mês', 'churn', lineChart({
    id: 'alunos-churn', titulo: 'Churn mensal', cats: sm.map(lbl), values: serie.map((r) => r.churn), name: 'Churn (%)', cols: 2,
    extra: [{ h: 'Retenção (%)', t: 'pct', v: serie.map((r) => r.retencao) }, { h: 'Alunos no início do mês', t: 'int', v: serie.map((r) => r.inicio) }, { h: 'Cancelados', t: 'int', v: serie.map((r) => r.cancelados) }],
  }) + cap('Churn = cancelados ÷ alunos do início do mês. Meses sem alunos no início não têm dados. O mês atual é parcial.'));
  const mot = motivos(meses, c), totMot = sum(mot, (x) => x.n);
  const motC = card('Motivos de cancelamento', 'motivos', mot.length ? hbars(mot.map((x) => ({ label: x.label, value: x.n, text: `${nf(x.n)} (${nf(pc(x.n, totMot), 0)}%)`, kind: 'danger' }))) + verDados(tabela({ id: 'alunos-motivos', titulo: 'Motivos', bare: true, cols: [{ h: 'Motivo' }, { h: 'Cancelamentos', t: 'int' }], rows: mot.map((x) => [x.label, x.n]) })) : `<p class="muted small rel-vazio">Nenhum cancelamento ${PERIODO_TXT[periodo]}.</p>`);
  const d = distribuicoes(c);
  const dist = (t, lista) => card(t, 'perfil', distBars(lista, d.total));
  const org = origemAlunos(meses, c);
  const orgC = card('Origem dos alunos e conversão', 'origem', tabela({
    id: 'alunos-origem', titulo: 'Origem dos alunos', empty: 'Nenhuma origem registrada ainda.',
    cols: [{ h: 'Origem' }, { h: 'Alunos ativos', t: 'int' }, { h: `Entraram ${PERIODO_TXT[periodo]}`, t: 'int' }, { h: 'Aulas experimentais', t: 'int' }, { h: 'Viraram alunos', t: 'int' }, { h: 'Conversão', t: 'pct' }],
    rows: org.map((o) => [o.label, o.ativos, o.novos, o.experimentais, o.matricularam, o.conversao]),
  }) + cap('Conversão = aulas experimentais que viraram matrícula ÷ aulas já decididas. Sem experimentais, aparece "—".'));
  const rk = risco(c);
  const rkC = card('Alunos de maior risco de evasão', 'risco', rk.semPresencas ? `<p class="muted small">${na('Ainda não há presença registrada.')} Faça a chamada das aulas para ver quem está sumindo.</p>`
    : (rk.lista.length ? `<p class="rel-risk"><b>${nf(rk.lista.length)}</b> aluno(s) sem aparecer há 14 dias ou mais, com <b>${money(rk.valorTotal)}</b> de mensalidade por mês em risco.</p>` : '') + tabela({
      id: 'alunos-risco', titulo: 'Alunos em risco', empty: 'Nenhum aluno em risco agora. Bom sinal.',
      cols: [{ h: 'Aluno' }, { h: 'Dias sem presença', t: 'int' }, { h: 'Última presença', t: 'date' }, { h: 'Mensalidade em risco', t: 'money' }],
      rows: rk.lista.map((x) => [{ h: `<button type="button" class="btn btn-link" data-act="aluno" data-id="${esc(x.aluno.id)}">${esc(x.aluno.nome)}</button>`, c: x.aluno.nome }, x.dias, x.ultima || '', x.valor]),
    }));
  const q = qualidade(c);
  const qC = q.length ? `<div class="alert alert-info">${icon('info', 18)}<div><b>Qualidade dos dados</b><ul class="rel-ul">${q.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>` : '';
  return k + qC + `<div class="rel-g2">${base}${motC}</div><div class="rel-g2">${nc}${chu}</div><div class="rel-g2">${dist('Alunos por nível', d.nivel)}${dist('Alunos por plano', d.plano)}${dist('Alunos por turma', d.turma)}${dist('Alunos por faixa etária', d.faixa)}</div><div class="rel-g2">${dist('Alunos por origem', d.origem)}${card('Conversão por origem (resumo)', 'origem', hbars(org.filter((o) => o.conversao != null).map((o) => ({ label: o.label, sub: `${nf(o.matricularam)} de ${nf(o.decididas)} aulas`, value: o.conversao, text: fPct(o.conversao, 0), kind: 'warn' })), { max: 100 }).replace('Nada para mostrar neste período.', 'Sem aulas experimentais decididas no período.'))}</div>${orgC}${rkC}`;
}

// ---------------------------------------------------------------- aba RECEITA
const ORIG_COR = {
  mensalidades: 'var(--brand)', uniformes: 'var(--sun)', quadra: 'var(--info)', torneio: 'color-mix(in srgb, var(--info) 45%, var(--danger))',
  loja: 'color-mix(in srgb, var(--sun) 55%, var(--danger))', experimental: 'var(--ink-2)', outros: 'var(--muted)',
};
function tabReceita(c, meses) {
  const sm = mesesSerie(periodo, c.hoje), m = mrrAtual(c);
  const rec = receitaMeses(meses, c), recebido = sum(rec, (r) => r.total);
  const inadP = meses.map((x) => inadMes(x, c)), fat = sum(inadP, (x) => x.faturado), atr = sum(inadP, (x) => x.atraso), inadPct = pc(atr, fat);
  const rc = recuperacao(meses, c), ra = receitaPorAula(meses, c);
  const k = kpis([
    { label: 'MRR atual', value: money(m.mrr), sub: `${nf(m.ativos)} aluno(s) ativo(s)`, kind: 'brand', info: 'mrr' },
    { label: 'Ticket médio', value: orNa(m.ticket, money, 'Nenhum aluno ativo com plano e valor.'), sub: m.semValor ? `${nf(m.semValor)} ativo(s) sem plano ficam de fora` : 'por aluno ativo, por mês', kind: 'info', info: 'ticket' },
    { label: 'Recebido ' + PERIODO_TXT[periodo].replace('nos ', 'nos ').replace('no mês atual', 'no mês'), value: money(recebido), sub: 'tudo o que entrou no caixa', kind: 'ok', info: 'recOrigem' },
    { label: 'Inadimplência', value: orNa(inadPct, (v) => fPct(v), 'Nenhuma mensalidade venceu neste período.'), sub: fat ? `${money(atr)} vencido de ${money(fat)}` : 'nada venceu ainda', kind: ok(inadPct) ? (inadPct > 10 ? 'danger' : inadPct > 5 ? 'warn' : 'ok') : '', info: 'inad' },
    { label: 'Taxa de recuperação', value: orNa(rc.taxa, (v) => fPct(v, 0), 'Nenhuma mensalidade venceu sem pagamento no período.'), sub: rc.vencidas ? `${nf(rc.pagasAtraso)} paga(s) com atraso de ${nf(rc.vencidas)} vencida(s)` : 'sem atrasos no período', kind: 'warn', info: 'recuperacao' },
  ]);
  // receita por origem e mês (empilhado)
  const recS = receitaMeses(sm, c);
  const orig = Object.keys(R.ORIGEM_LABEL).filter((o) => recS.some((r) => (r.por[o] || 0) > 0));
  const stack = card('Receita por origem e por mês', 'recOrigem', colChart({
    id: 'receita-origem-mes', titulo: 'Receita por origem e por mês', unit: 'R$', cats: sm.map(lbl), stacked: true, fmt: (v) => compacto(Math.round(v)), cols: 1,
    series: orig.map((o) => ({ name: R.ORIGEM_LABEL[o], color: ORIG_COR[o] || 'var(--muted)', values: recS.map((r) => r.por[o] || 0) })),
    aria: `Receita por origem e por mês, em reais. ` + recS.map((r) => `${lbl(r.ym)}: ${money(r.total)}`).join('; '),
  }) + cap('Pelo dia em que o dinheiro entrou. Os valores acima das barras estão em R$ (mil = milhares); o valor exato está em "Ver dados".'));
  const plano = receitaPorPlano(meses, c), turma = receitaPorTurma(meses, c);
  const totPl = sum(plano, (x) => x.valor), totTu = sum(turma, (x) => x.valor);
  const pl = card('Receita por plano', 'recPlano', hbars(plano.map((x) => ({ label: x.label, sub: `${nf(x.n)} pagamento(s)`, value: x.valor, text: `${money(x.valor)} (${nf(pc(x.valor, totPl), 0)}%)` }))) + (plano.length ? verDados(tabela({ id: 'receita-plano', titulo: 'Receita por plano', bare: true, cols: [{ h: 'Plano' }, { h: 'Pagamentos', t: 'int' }, { h: 'Receita', t: 'money' }, { h: '% do total', t: 'pct' }], rows: plano.map((x) => [x.label, x.n, x.valor, pc(x.valor, totPl)]) })) : ''));
  const tu = card('Receita por turma', 'recTurma', hbars(turma.map((x) => ({ label: x.label, value: x.valor, text: `${money(x.valor)} (${nf(pc(x.valor, totTu), 0)}%)` }))) + (turma.length ? verDados(tabela({ id: 'receita-turma', titulo: 'Receita por turma', bare: true, cols: [{ h: 'Turma' }, { h: 'Receita', t: 'money' }, { h: '% do total', t: 'pct' }], rows: turma.map((x) => [x.label, x.valor, pc(x.valor, totTu)]) })) : '') + cap('Mensalidade do aluno dividida entre as turmas dele.'));
  const aulaC = card('Receita por aula dada', 'recAula', `<div class="rel-big">${orNa(ra.valor, money, ra.desde ? `Os registros de presença começam em ${fmtDate(ra.desde)}: só dá para calcular meses completos.` : 'Ainda não há presença registrada.')}</div>` + cap(ra.valor != null ? `${nf(ra.aulas)} aula(s) realizada(s) em ${nf(ra.cobertos)} mês(es) com presença completa.` : 'Precisa de pelo menos um mês inteiro com chamada registrada.') + tabela({
    id: 'receita-por-aula', titulo: 'Receita por aula, mês a mês',
    cols: [{ h: 'Mês' }, { h: 'Mensalidades recebidas', t: 'money' }, { h: 'Aulas realizadas', t: 'int' }, { h: 'Receita por aula', t: 'money' }],
    rows: ra.porMes.filter((x) => x.receita > 0 || x.aulas > 0).map((x) => [lbl(x.ym), x.receita, x.aulas, x.porAula]),
  }));
  const sm2 = sm.map((x) => inadMes(x, c));
  const inadC = card('Inadimplência por mês', 'inad', lineChart({
    id: 'receita-inad', titulo: 'Inadimplência por mês', cats: sm.map(lbl), values: sm2.map((x) => x.pct), name: 'Inadimplência (%)', color: 'var(--danger)', cols: 2,
    extra: [{ h: 'Valor vencido e não pago', t: 'money', v: sm2.map((x) => x.atraso) }, { h: 'Valor faturado e vencido', t: 'money', v: sm2.map((x) => x.faturado) }],
  }) + cap('Só mensalidades já vencidas. Meses sem cobrança aparecem sem ponto.'));
  const fa = faixasAtraso(c), totFa = sum(fa, (x) => x.valor);
  const faC = card('Atrasos por faixa de dias', 'faixaAtraso', totFa || sum(fa, (x) => x.n) ? tabela({
    id: 'receita-faixa-atraso', titulo: 'Mensalidades em atraso hoje',
    cols: [{ h: 'Faixa de atraso' }, { h: 'Mensalidades', t: 'int' }, { h: 'Valor em aberto', t: 'money' }, { h: 'Valor atualizado (multa e juros)', t: 'money' }],
    rows: fa.map((x) => [x.label, x.n, x.valor, x.devido]),
  }) + cap('Posição de hoje, de todos os meses. Só mensalidades.') : `<p class="muted small rel-vazio">Nenhuma mensalidade em atraso. Ótimo!</p>`);
  const rcC = card('Recuperação de atrasos', 'recuperacao', `<div class="rel-big">${orNa(rc.taxa, (v) => fPct(v, 0), 'Nenhuma mensalidade venceu sem pagamento no período.')}</div>` + tabela({
    id: 'receita-recuperacao', titulo: 'Recuperação', cols: [{ h: 'Situação' }, { h: 'Mensalidades', t: 'int' }, { h: 'Valor', t: 'money' }],
    rows: rc.vencidas ? [['Vencidas e depois pagas (recuperadas)', rc.pagasAtraso, rc.valorRecuperado], ['Vencidas e ainda em aberto', rc.aindaAbertas, rc.valorAberto]] : [],
  }) + cap(`Mensalidades que venceram ${PERIODO_TXT[periodo]}.`));
  const pv = previsaoMRR(c);
  const pvC = card('Previsão do MRR para os próximos 3 meses', 'previsao', pv ? colChart({
    id: 'receita-previsao', titulo: 'Previsão do MRR', unit: 'R$', cats: ['Hoje', ...pv.so.map((x) => lbl(x.ym))], cols: 2, fmt: (v) => compacto(Math.round(v)),
    series: [{ name: 'Só com cancelamentos (sem alunos novos)', color: 'var(--info)', values: [pv.base, ...pv.so.map((x) => x.valor)] }, { name: 'Com cancelamentos e novos alunos no ritmo médio', color: 'var(--brand)', values: [pv.base, ...pv.com.map((x) => x.valor)] }],
  }) + cap(`Usa o churn médio de ${fPct(pv.churn.pct)} ao mês (${nf(pv.churn.meses)} mês(es) de histórico) e ${nf(pv.churn.novosMedios, 1)} aluno(s) novo(s) por mês. É uma estimativa, não uma garantia.`) : `<p class="muted small rel-vazio">${na('Precisa de MRR atual e pelo menos 1 mês de histórico para calcular o churn médio.')}</p>`);
  return k + stack + `<div class="rel-g2">${pl}${tu}</div><div class="rel-g2">${aulaC}${inadC}</div><div class="rel-g2">${faC}${rcC}</div>${pvC}`;
}

// ---------------------------------------------------------------- aba OCUPAÇÃO
function corCalor(p) {
  if (p == null) return '';
  if (p > 100) return 'background:color-mix(in srgb, var(--sun) 60%, var(--surface))';
  return `background:color-mix(in srgb, var(--brand) ${Math.round(8 + (p / 100) * 47)}%, var(--surface))`;
}
function tabOcupacao(c, meses) {
  const oc = ocupacaoTurmas(c), up = presencaTurmas(meses, c), rp = reposicoes(meses, c);
  const uq = usoQuadras(meses, c);
  const tot = uq.porQuadra.reduce((t, pq) => { for (const f of [pq.normal, pq.pico]) for (const kk of Object.keys(f)) t[kk] = (t[kk] || 0) + f[kk]; return t; }, {});
  const rtot = aluguelResumo({ aula: 0, aluguel: 0, torneio: 0, bloqueio: 0, livre: 0, ...tot });
  const k = kpis([
    { label: 'Ocupação das turmas', value: orNa(oc.pct, (v) => fPct(v, 0), 'Nenhuma turma ativa com capacidade.'), sub: `${nf(oc.alunos)} aluno(s) em ${nf(oc.cap)} vaga(s)`, kind: ok(oc.pct) ? (oc.pct < 50 ? 'warn' : 'ok') : '', info: 'ocupTurma' },
    { label: 'Aluguel vendido', value: orNa(rtot.taxa, (v) => fPct(v, v < 10 ? 1 : 0), 'Sem quadras cadastradas ou sem horas disponíveis.'), sub: ok(rtot.taxa) ? `${nf(horasDe(rtot.aluguel), 1)} h de ${nf(horasDe(rtot.disp), 1)} h disponíveis` : 'cadastre as quadras na configuração', kind: 'info', info: 'aluguel' },
    { label: 'Presença nas aulas', value: orNa(up.total.taxaPresenca, (v) => fPct(v, 0), 'Sem chamada registrada no período.'), sub: up.total.realizadas ? `${nf(up.total.realizadas)} aula(s) realizada(s)` : 'faça a chamada para ver', kind: 'ok', info: 'presenca' },
    { label: 'Taxa de faltas', value: orNa(up.total.taxaFaltas, (v) => fPct(v, 0), 'Sem chamada registrada no período.'), sub: up.total.faltas ? `${nf(up.total.faltas)} falta(s), ${nf(up.total.justificadas)} justificada(s)` : '', kind: ok(up.total.taxaFaltas) && up.total.taxaFaltas > 30 ? 'danger' : 'warn', info: 'faltas' },
    { label: 'Reposições usadas', value: orNa(rp.taxaUso, (v) => fPct(v, 0), 'Nenhum crédito de reposição usado ou vencido no período.'), sub: `${nf(rp.gerados)} gerada(s) · ${nf(rp.usados)} usada(s) · ${nf(rp.vencidos)} vencida(s)`, kind: 'info', info: 'reposicao' },
  ]);
  const porTurma = card('Ocupação por turma', 'ocupTurma', oc.lista.length ? hbars(oc.lista.map((x) => ({ label: x.turma.nome, sub: `${nf(x.n)} de ${nf(x.cap)} vagas${x.minimo && x.n < x.minimo ? ' · abaixo do mínimo' : ''}`, value: Math.min(100, x.pct || 0), text: fPct(x.pct, 0) || '—', kind: x.minimo && x.n < x.minimo ? 'warn' : (x.pct || 0) >= 100 ? 'info' : 'brand' })), { max: 100 })
    + verDados(tabela({ id: 'ocupacao-turmas', titulo: 'Ocupação por turma', bare: true, cols: [{ h: 'Turma' }, { h: 'Alunos', t: 'int' }, { h: 'Capacidade', t: 'int' }, { h: 'Ocupação', t: 'pct' }, { h: 'Mínimo', t: 'int' }], rows: oc.lista.map((x) => [x.turma.nome, x.n, x.cap, x.pct, x.minimo]) })) : `<p class="muted small rel-vazio">Nenhuma turma ativa. Crie turmas para ver a ocupação.</p>`);
  // mapa de calor
  const mp = mapaCalor(c);
  const mapaHtml = mp.horas.length ? `<div class="scroll-x"><table class="rel-heat" aria-label="Mapa de calor da ocupação das turmas por dia da semana e hora"><thead><tr><th scope="col">Hora</th>${DIAS_CURTO.map((d) => `<th scope="col">${d}</th>`).join('')}</tr></thead><tbody>${mp.horas.filter((h) => DIAS_CURTO.some((_, d) => mp.cells[`${d}|${h}`])).map((h) => `<tr><th scope="row">${String(h).padStart(2, '0')}h</th>${DIAS_CURTO.map((_, d) => {
    const x = mp.cells[`${d}|${h}`];
    if (!x) return '<td class="rel-h0" aria-label="sem turma">·</td>';
    const p = pc(x.n, x.cap);
    return `<td style="${corCalor(p)}" title="${esc(`${DIAS[d]} ${String(h).padStart(2, '0')}h: ${x.nomes.join(', ')} (${x.n} de ${x.cap} vagas)`)}"><b>${fPct(p, 0) || '—'}</b><small>${nf(x.n)}/${nf(x.cap)}</small></td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>` + cap('Cada célula mostra a ocupação (alunos ÷ vagas) e alunos/vagas. Quanto mais escuro, mais cheio; amarelo = acima da capacidade; "·" = sem turma. Horas sem nenhuma turma ficam ocultas.')
    + tabela({ id: 'ocupacao-mapa', titulo: 'Mapa de calor (dados)', cols: [{ h: 'Dia' }, { h: 'Hora' }, { h: 'Turmas' }, { h: 'Alunos', t: 'int' }, { h: 'Vagas', t: 'int' }, { h: 'Ocupação', t: 'pct' }], rows: Object.entries(mp.cells).map(([kk, x]) => { const [d, h] = kk.split('|').map(Number); return [d, h, x, x.n, x.cap, pc(x.n, x.cap)]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([d, h, x, n, cp, p]) => [DIAS[d], `${String(h).padStart(2, '0')}h`, x.nomes.join(' + '), n, cp, p]) })
    : `<p class="muted small rel-vazio">Nenhuma turma com dia e horário cadastrados.</p>`;
  const mapa = card('Mapa de calor: dia da semana × hora', 'mapa', mapaHtml);
  // aluguel
  const linhasAl = [];
  uq.porQuadra.forEach((pq) => [['Normal', pq.normal], ['Pico', pq.pico]].forEach(([f, x]) => { const r = aluguelResumo(x); if (r.total) linhasAl.push([pq.q.nome, f, horasDe(r.aula), horasDe(r.bloqueio + r.torneio), horasDe(r.disp), horasDe(r.aluguel), r.taxa]); }));
  const alC = card('Aluguel de quadra: horas vendidas × disponíveis', 'aluguel', uq.quadras ? tabela({
    id: 'ocupacao-aluguel', titulo: 'Horas por quadra e faixa de horário', empty: 'Sem horas de funcionamento configuradas.',
    cols: [{ h: 'Quadra' }, { h: 'Faixa' }, { h: 'Horas de aula', t: 'dec' }, { h: 'Bloqueio e torneio (h)', t: 'dec' }, { h: 'Horas disponíveis p/ aluguel', t: 'dec' }, { h: 'Horas alugadas', t: 'dec' }, { h: 'Vendido', t: 'pct' }], rows: linhasAl,
  }) + cap(`Do dia ${fmtDate(iniMes(meses[0]))} até hoje (${nf(uq.dias)} dia(s)), das ${c.cfg.horaAbertura} às ${c.cfg.horaFechamento}. Pico: ${c.cfg.picoInicio} às ${c.cfg.picoFim}. Aulas seguem a grade atual das turmas.`) : `<p class="muted small rel-vazio">${na('Cadastre as quadras na configuração para ver o aluguel.')}</p>`);
  // horários
  const hs = usoPorHora(uq), ord = [...hs].sort((a, b) => b.pct - a.pct);
  const melhores = ord.slice(0, 3), piores = ord.length > 3 ? ord.slice(-3).reverse() : [];
  const hrC = card('Melhores e piores horários', 'horarios', hs.length ? colChart({
    id: 'ocupacao-horarios', titulo: 'Uso das quadras por hora do dia', unit: '% de uso', cats: hs.map((x) => `${x.hora}h`), cols: 2, inteiro: true, fmt: (v) => `${nf(v, 0)}%`, fmtTick: (v) => nf(v, 0),
    series: [{ name: 'Uso das quadras (%)', color: 'var(--info)', values: hs.map((x) => Math.round(x.pct * 10) / 10) }],
  }) + `<div class="rel-mp"><div><h3>Mais usados</h3><ul class="rel-ul">${melhores.map((x) => `<li>${x.hora}h: <b>${fPct(x.pct, 0)}</b></li>`).join('')}</ul></div><div><h3>Menos usados</h3>${piores.length ? `<ul class="rel-ul">${piores.map((x) => `<li>${x.hora}h: <b>${fPct(x.pct, 0)}</b></li>`).join('')}</ul>` : '<p class="muted small">Poucos horários para comparar.</p>'}</div></div>` : `<p class="muted small rel-vazio">${na('Sem quadras ou horário de funcionamento configurados.')}</p>`);
  // presença
  const prC = card('Presença e faltas por turma', 'presenca', up.lista.length ? tabela({
    id: 'ocupacao-presenca', titulo: 'Presença por turma',
    cols: [{ h: 'Turma' }, { h: 'Aulas realizadas', t: 'int' }, { h: 'Canceladas', t: 'int' }, { h: 'Presença média (alunos/aula)', t: 'dec' }, { h: 'Taxa de presença', t: 'pct' }, { h: 'Taxa de faltas', t: 'pct' }, { h: 'Faltas justificadas', t: 'int' }, { h: 'Reposições', t: 'int' }],
    rows: up.lista.map((x) => [x.nome, x.realizadas, x.canceladas, x.media, x.taxaPresenca, x.taxaFaltas, x.justificadas, x.reposicoes]),
  }) + cap(`Chamadas registradas de ${fmtDate(up.de)} a ${fmtDate(up.ate)}.`) : `<p class="muted small rel-vazio">${na('Sem chamada registrada no período.')} Faça a chamada das aulas para ver presença e faltas.</p>`);
  const rpC = card('Uso de reposições', 'reposicao', tabela({
    id: 'ocupacao-reposicoes', titulo: 'Reposições', empty: 'Nenhum crédito de reposição cadastrado.',
    cols: [{ h: 'Indicador' }, { h: 'Quantidade', t: 'int' }],
    rows: rp.total || rp.aulasRepos ? [['Créditos gerados no período', rp.gerados], ['Créditos usados no período', rp.usados], ['Créditos vencidos sem uso no período', rp.vencidos], ['Créditos em aberto hoje', rp.emAberto], ['Alunos que vieram de reposição (nas chamadas)', rp.aulasRepos]] : [],
  }));
  return k + `${porTurma}${alC}${mapa}<div class="rel-g2">${hrC}${prC}</div>${rpC}`;
}

// ---------------------------------------------------------------- aba FUNIL
function tabFunil(c, meses) {
  const sm = mesesSerie(periodo, c.hoje);
  const f = funil(expDoPeriodo(meses, c), c.hoje), tm = tempoAteMatricula(meses, c);
  if (!f.total) return `<div class="card"><div class="card-b">${empty('Nenhuma aula experimental no período', 'Agende aulas experimentais para acompanhar o caminho do interessado até a matrícula.', btn('Agendar aula experimental', { act: 'novaExp', kind: 'primary', ic: 'plus' }))}</div></div>`;
  const WHY = 'Precisa de aulas experimentais que já tenham acontecido e tenham resultado registrado.';
  const k = kpis([
    { label: 'Aulas agendadas (já passadas)', value: nf(f.agendadasPassadas), sub: f.futuras ? `mais ${nf(f.futuras)} ainda por vir` : 'no período', kind: 'info', info: 'funil' },
    { label: 'Taxa de comparecimento', value: orNa(f.taxaComp, (v) => fPct(v, 0), WHY), sub: `${nf(f.compareceram)} compareceram · ${nf(f.faltou)} faltaram`, kind: 'ok', info: 'comparecimento' },
    { label: 'Conversão de quem veio', value: orNa(f.convComp, (v) => fPct(v, 0), 'Ninguém compareceu ainda no período.'), sub: `${nf(f.matriculou)} matricularam de ${nf(f.compareceram)}`, kind: 'brand', info: 'conversao' },
    { label: 'Conversão geral', value: orNa(f.convGeral, (v) => fPct(v, 0), WHY), sub: `${nf(f.matriculou)} de ${nf(f.decididas)} com resultado`, kind: 'brand', info: 'conversao' },
    { label: 'Tempo até a matrícula', value: orNa(tm.media, (v) => `${nf(v, 1)} dias`, 'Precisa de matrículas ligadas à aula experimental (pelo aluno ou pelo telefone).'), sub: tm.n ? `média de ${nf(tm.n)} matrícula(s)` : `${nf(tm.semVinculo)} sem vínculo com o aluno`, kind: 'info', info: 'tempoMatricula' },
  ]);
  const base = f.agendadasPassadas;
  const fun = card('Funil de aulas experimentais', 'funil', hbars([
    { label: 'Agendadas (já passadas)', value: base, text: nf(base) },
    { label: 'Compareceram', value: f.compareceram, text: `${nf(f.compareceram)} (${nf(pc(f.compareceram, base) || 0, 0)}%)`, kind: 'info' },
    { label: 'Matricularam', value: f.matriculou, text: `${nf(f.matriculou)} (${nf(pc(f.matriculou, base) || 0, 0)}%)`, kind: 'warn' },
  ], { max: base }) + cap(`Faltaram: ${nf(f.faltou)} · Perdidos: ${nf(f.perdido)}${f.semResultado ? ` · Sem resultado registrado: ${nf(f.semResultado)} (atualize o status dessas aulas)` : ''}.`));
  const fm = funilPorMes(sm, c);
  const mesC = card('Por mês', 'comparecimento', tabela({
    id: 'funil-mes', titulo: 'Funil por mês',
    cols: [{ h: 'Mês' }, { h: 'Agendadas (passadas)', t: 'int' }, { h: 'Compareceram', t: 'int' }, { h: 'Matricularam', t: 'int' }, { h: 'Taxa de comparecimento', t: 'pct' }, { h: 'Conversão (de quem veio)', t: 'pct' }],
    rows: (fm.some((x) => x.total) ? fm.filter((x) => x.total) : fm).map((x) => [lbl(x.ym), x.agendadasPassadas, x.compareceram, x.matriculou, x.taxaComp, x.convComp]),
  }) + cap('Meses sem aulas já realizadas aparecem com "—". Poucas aulas por mês deixam as taxas instáveis.'));
  const fo = funilPorOrigem(meses, c);
  const orC = card('Por origem', 'origem', tabela({
    id: 'funil-origem', titulo: 'Funil por origem',
    cols: [{ h: 'Origem' }, { h: 'Agendadas (passadas)', t: 'int' }, { h: 'Compareceram', t: 'int' }, { h: 'Matricularam', t: 'int' }, { h: 'Taxa de comparecimento', t: 'pct' }, { h: 'Conversão (de quem veio)', t: 'pct' }, { h: 'Conversão geral', t: 'pct' }],
    rows: fo.map((x) => [x.label, x.agendadasPassadas, x.compareceram, x.matriculou, x.taxaComp, x.convComp, x.convGeral]),
  }));
  return k + `<div class="rel-g2">${fun}${orC}</div>${mesC}`;
}

// ---------------------------------------------------------------- aba UNIFORMES
const ST_PEDIDO = { solicitado: 'Solicitado', encomendado: 'Encomendado', pronto: 'Pronto para entrega' };
function tabUniformes(c, meses) {
  const u = uniformes(meses, c);
  if (!u.ativos && !c.produtos.length && !c.pedidos.length) return `<div class="card"><div class="card-b">${empty('Sem uniformes ainda', 'Cadastre produtos e pedidos de uniforme para ver estoque, giro e margem.')}</div></div>`;
  const abertosN = sum(u.abertos, (x) => x.n);
  const k = kpis([
    { label: 'Alunos com uniforme', value: orNa(u.pct, (v) => fPct(v, 0), 'Nenhum aluno ativo.'), sub: `${nf(u.comUniforme)} de ${nf(u.ativos)} ativos`, kind: 'brand', info: 'unifPct' },
    { label: 'Pedidos em aberto', value: nf(abertosN), sub: `${money(sum(u.abertos, (x) => x.valor))} · ${nf(sum(u.abertos, (x) => x.atrasados))} atrasado(s)`, kind: abertosN ? 'warn' : 'ok', info: 'pedidosAbertos' },
    { label: 'Itens abaixo do mínimo', value: nf(u.abaixo.length), sub: 'tamanhos para repor', kind: u.abaixo.length ? 'danger' : 'ok', info: 'abaixoMin' },
    { label: 'Giro do estoque', value: orNa(u.giroTotal.giro, (v) => `${nf(v, 2)}x`, 'Sem estoque médio ou sem saídas no período.'), sub: ok(u.giroTotal.cobertura) ? `estoque dura cerca de ${nf(u.giroTotal.cobertura, 0)} dia(s)` : `${nf(u.giroTotal.saidas)} peça(s) saíram`, kind: 'info', info: 'giro' },
    { label: 'Margem dos uniformes', value: u.pedidosEntregues ? orNa(u.margemPct, (v) => fPct(v, 0), 'Sem receita de uniformes entregues no período.') : na('Nenhum pedido entregue no período.'), sub: u.pedidosEntregues ? `${money(u.margem)} sobre ${money(u.receita)}` : '', kind: 'ok', info: 'margem' },
  ]);
  const stL = { com: 'Com uniforme', 'pendente-pagamento': 'Com uniforme (pagamento pendente)', 'pendente-entrega': 'Entrega pendente', sem: 'Sem uniforme' };
  const stK = { com: 'brand', 'pendente-pagamento': 'danger', 'pendente-entrega': 'warn', sem: 'info' };
  const st = card('Alunos ativos e uniforme', 'unifPct', hbars(Object.keys(stL).map((s) => ({ label: stL[s], value: u.porStatus[s], text: `${nf(u.porStatus[s])} (${nf(pc(u.porStatus[s], u.ativos) || 0, 0)}%)`, kind: stK[s] })), { max: u.ativos }) + cap('Uniforme nunca é obrigatório para a matrícula.'));
  const ab = card('Pedidos abertos por status', 'pedidosAbertos', tabela({
    id: 'uniformes-pedidos', titulo: 'Pedidos abertos', empty: 'Nenhum pedido em aberto.',
    cols: [{ h: 'Status' }, { h: 'Pedidos', t: 'int' }, { h: 'Valor', t: 'money' }, { h: 'Com entrega atrasada', t: 'int' }, { h: 'Idade média (dias)', t: 'dec' }],
    rows: abertosN ? u.abertos.map((x) => [ST_PEDIDO[x.status], x.n, x.valor, x.atrasados, x.idadeMedia]) : [],
  }));
  const sem = card('Alunos sem uniforme', 'unifPct', tabela({
    id: 'uniformes-sem', titulo: 'Alunos ativos sem uniforme', empty: 'Todos os alunos ativos já têm pedido de uniforme.',
    cols: [{ h: 'Aluno' }, { h: 'Camisa' }, { h: 'Short' }, { h: 'Pedido' }],
    rows: u.sem.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((a) => [{ h: `<button type="button" class="btn btn-link" data-act="aluno" data-id="${esc(a.id)}">${esc(a.nome)}</button>`, c: a.nome }, a.tamanhoCamisa || '', a.tamanhoShort || '', { h: `<button type="button" class="btn btn-ghost btn-sm" data-act="pedidoUniforme" data-id="${esc(a.id)}">Fazer pedido</button>`, c: '' }]),
  }));
  const gi = card('Giro e cobertura por produto', 'giro', tabela({
    id: 'uniformes-giro', titulo: 'Giro de estoque', empty: 'Nenhum produto cadastrado.',
    cols: [{ h: 'Produto' }, { h: 'Estoque no início', t: 'int' }, { h: 'Estoque hoje', t: 'int' }, { h: 'Saídas no período', t: 'int' }, { h: 'Giro (vezes)', t: 'dec' }, { h: 'Cobertura (dias)', t: 'int' }],
    rows: u.giroProd.map((x) => [`${x.produto.nome}${x.produto.cor ? ' ' + x.produto.cor : ''}`, x.inicio, x.fim, x.saidas, x.giro, x.cobertura]),
  }) + cap('Saídas = entregas, vendas e brindes. Kits não têm estoque próprio (usam as peças).'));
  const am = card('Itens abaixo do mínimo', 'abaixoMin', tabela({
    id: 'uniformes-abaixo-minimo', titulo: 'Itens para repor', empty: 'Nenhum item abaixo do mínimo.',
    cols: [{ h: 'Produto' }, { h: 'Tamanho' }, { h: 'Estoque físico', t: 'int' }, { h: 'Reservado', t: 'int' }, { h: 'Disponível', t: 'int' }, { h: 'Mínimo', t: 'int' }, { h: 'A encomendar', t: 'int' }],
    rows: u.abaixo.map((x) => [x.produto.nome, x.tamanho, x.fisico, x.reservado, x.disponivel, x.minimo, x.encomendar]),
  }));
  const mg = card('Receita e margem no período', 'margem', `<div class="rel-kpis rel-kpis-s">${[
    { label: 'Recebido no caixa', value: money(u.caixa), sub: 'pagamentos de uniforme' },
    { label: 'Receita dos pedidos entregues', value: money(u.receita), sub: `${nf(u.pedidosEntregues)} pedido(s), ${nf(u.cortesias)} cortesia(s)` },
    { label: 'Custo das peças', value: money(u.custo), sub: u.semCusto ? `${nf(u.semCusto)} peça(s) sem custo cadastrado` : 'custo médio de compra' },
    { label: 'Margem', value: u.pedidosEntregues ? money(u.margem) : na('Nenhum pedido entregue.'), sub: ok(u.margemPct) ? fPct(u.margemPct, 0) + ' da receita' : '' },
  ].map(rkpi).join('')}</div>` + tabela({
    id: 'uniformes-margem', titulo: 'Margem por produto', empty: 'Nenhum uniforme entregue no período.',
    cols: [{ h: 'Produto' }, { h: 'Unidades entregues', t: 'int' }, { h: 'Preço de tabela total', t: 'money' }, { h: 'Custo médio (unidade)', t: 'money' }, { h: 'Margem', t: 'money' }, { h: 'Margem %', t: 'pct' }],
    rows: u.porProduto.map((x) => [x.nome, x.un, x.tabela, x.custoUn, x.margem, x.margemPct]),
  }) + cap('Margem por produto = preço de tabela − custo médio (cortesias ficam de fora). A margem do topo usa o valor realmente cobrado no pedido.'));
  return k + `<div class="rel-g2">${st}${ab}</div>${sem}${gi}${am}${mg}`;
}

// ---------------------------------------------------------------- aba EXPORTAR + resumo do mês
function linhasResumo(r, p) {
  return [
    ['Alunos com matrícula vigente', r.alunos, p.alunos, 'int'], ['Novos alunos', r.novos, p.novos, 'int'], ['Cancelamentos', r.cancelados, p.cancelados, 'int'], ['Churn', r.churn, p.churn, 'pct'],
    ['MRR (mensalidades por mês)', r.mrr, p.mrr, 'money'], ['Recebido no mês', r.recebido, p.recebido, 'money'], ['  de mensalidades', r.mensalidades, p.mensalidades, 'money'], ['  de uniformes', r.uniformes, p.uniformes, 'money'],
    ['Despesas pagas', r.despesas, p.despesas, 'money'], ['Resultado (recebido − despesas)', r.resultado, p.resultado, 'money'], ['Inadimplência das mensalidades vencidas', r.inad, p.inad, 'pct'],
    ['Aulas experimentais já realizadas ou marcadas', r.expAgendadas, p.expAgendadas, 'int'], ['  compareceram', r.expCompareceram, p.expCompareceram, 'int'], ['  matricularam', r.expMatricularam, p.expMatricularam, 'int'], ['Conversão das experimentais', r.expConversao, p.expConversao, 'pct'],
  ];
}
let SINAL_CSV = false;
const sinal = (d) => (SINAL_CSV ? (d > 0 ? 'subiu ' : d < 0 ? 'caiu ' : '') : d > 0 ? '+' : d < 0 ? '−' : '');
function valTxt(v, t) { if (!ok(v)) return 'sem dados suficientes'; return t === 'money' ? money(v) : t === 'pct' ? fPct(v) : nf(v); }
function varTxt(cur, prev, t, csv = false) {
  if (!ok(cur) || !ok(prev)) return 'sem base para comparar';
  SINAL_CSV = csv;
  const d = cur - prev;
  if (Math.abs(d) < 0.005) return 'igual ao mês anterior';
  if (t === 'pct') return `${sinal(d)}${nf(Math.abs(d), 1)} p.p.`;
  if (t === 'money') return `${sinal(d)}${money(Math.abs(d))}${prev ? `, ${SINAL_CSV ? '' : sinal(d)}${nf(Math.abs(d / prev) * 100, 1)}%` : ''}`;
  return `${sinal(d)}${nf(Math.abs(d))}`;
}
function textoResumo(ym, c) {
  const r = resumoMes(ym, c), p = resumoMes(addMonths(ym, -1), c), rk = risco(c), oc = ocupacaoTurmas(c);
  const L = [`RESUMO DE ${fmtMonth(ym).toUpperCase()} - ${c.cfg.arena || 'Arena'}`];
  L.push(r.parcial ? `(mês em andamento: dados até ${fmtDate(r.ref)}; variação contra ${fmtMonth(p.ym)} inteiro)` : `(variação contra ${fmtMonth(p.ym)})`, '');
  const bloco = (titulo, linhas) => {
    L.push(titulo);
    linhas.forEach(([n, a, b, t]) => L.push(`${n.startsWith('  ') ? '   ' : ''}- ${n.trim()}: ${valTxt(a, t)} (${varTxt(a, b, t)})`));
    L.push('');
  };
  const ls = linhasResumo(r, p);
  bloco('ALUNOS', ls.slice(0, 4)); bloco('DINHEIRO', ls.slice(4, 11)); bloco('AULAS EXPERIMENTAIS', ls.slice(11));
  L.push('SITUAÇÃO HOJE');
  L.push(`- Ocupação das turmas: ${orNa(oc.pct, (v) => fPct(v, 0), '').replace(/<[^>]+>/g, '')}`);
  L.push(`- Alunos em risco de evasão: ${rk.semPresencas ? 'sem dados suficientes' : `${nf(rk.lista.length)} (${money(rk.valorTotal)} por mês em risco)`}`);
  if (r.parcial) L.push('', 'Obs.: números do mês atual são parciais.');
  return L.join('\n');
}
function tabExportar(c) {
  const lista = [...EXPORTS.entries()].filter(([id]) => id !== 'resumo-mes');
  const ym = mesResumo || monthKey(c.hoje);
  const opts = Array.from({ length: 12 }, (_, i) => addMonths(monthKey(c.hoje), -i));
  const r = resumoMes(ym, c), p = resumoMes(addMonths(ym, -1), c), txt = textoResumo(ym, c);
  EXPORTS.set('resumo-mes', { titulo: 'Resumo do mês', file: `relatorio-resumo-${ym}.csv`, rows: [['Indicador', fmtMonth(ym), fmtMonth(p.ym), 'Variação'], ...linhasResumo(r, p).map(([n, a, b, t]) => [n.trim(), valTxt(a, t), valTxt(b, t), varTxt(a, b, t, true)])] });
  const resumo = card('Resumo do mês para o sócio', 'resumo', `<div class="rel-resumo-top"><div class="field"><label for="relMes">Mês do resumo</label><select id="relMes">${opts.map((o) => `<option value="${o}"${o === ym ? ' selected' : ''}>${esc(fmtMonth(o))}</option>`).join('')}</select></div><div class="row">${btn('Copiar resumo', { act: 'copiar', kind: 'primary', ic: 'copy' })}${btn('CSV', { act: 'csv', data: { id: 'resumo-mes' }, ic: 'download', title: 'Baixar o resumo em CSV' })}</div></div><label class="small muted" for="relTxt">Texto pronto para colar no WhatsApp ou e-mail</label><textarea id="relTxt" class="copybox rel-txt" rows="20" readonly>${esc(txt)}</textarea>`);
  const todas = card('Todas as tabelas em CSV', '', lista.length ? `<p class="muted small">Cada arquivo abre direto no Excel ou no Google Planilhas. Os dados seguem o período escolhido acima (${PERIODO_TXT[periodo]}).</p><div class="list">${lista.map(([id, e]) => `<div class="li"><div class="grow"><b>${esc(e.titulo)}</b><div class="muted small">${nf(e.rows.length - 1)} linha(s) · ${esc(e.file)}</div></div>${btn('Baixar CSV', { act: 'csv', data: { id }, ic: 'download', small: true })}</div>`).join('')}</div>` : `<p class="muted small rel-vazio">Ainda não há tabelas com dados para exportar.</p>`);
  return resumo + todas;
}

// ---------------------------------------------------------------- tela
const ABAS = [{ id: 'alunos', label: 'Alunos' }, { id: 'receita', label: 'Receita' }, { id: 'ocupacao', label: 'Ocupação' }, { id: 'funil', label: 'Funil' }, { id: 'uniformes', label: 'Uniformes' }, { id: 'exportar', label: 'Exportar' }];
const BUILD = { alunos: tabAlunos, receita: tabReceita, ocupacao: tabOcupacao, funil: tabFunil, uniformes: tabUniformes };

function abrirInfo(k) {
  const i = INFO[k]; if (!i) return;
  modal({ title: i.t, size: 'md', body: `<div class="rel-info"><h3>O que é</h3><p>${esc(i.o)}</p><h3>Como é calculado</h3><p>${esc(i.c)}</p><h3>O que é bom</h3><p>${esc(i.b)}</p></div>`, actions: [{ label: 'Entendi', kind: 'primary' }] });
}
function baixar(id) {
  const e = EXPORTS.get(id);
  if (!e) { toast('Tabela não encontrada. Atualize a tela e tente de novo.', 'warn'); return; }
  exportCSV(e.file, e.rows);
}
function semNada(c) {
  return !c.alunos.length && !c.mensalidades.length && !c.turmas.length && !c.reservas.length && !c.experimentais.length && !c.produtos.length && !c.pedidos.length;
}

export const view = {
  id: 'relatorios', label: 'Relatórios', icon: 'chart', group: 'Sistema', badge: () => 0,
  render(root) {
    lastRoot = root;
    const c = mkCtx();
    EXPORTS.clear();
    const meses = mesesDoPeriodo(periodo, c.hoje);
    const sub = `Números da arena em linguagem simples. Toque no <b>i</b> de cada indicador para entender o que é, como é calculado e o que é bom. Período: <b>${esc(PERIODOS.find((x) => x.id === periodo).label.toLowerCase())}</b> (${esc(fmtMonthShort(meses[0]))}${meses.length > 1 ? ' a ' + esc(fmtMonthShort(meses[meses.length - 1])) : ''}).`;
    let corpo = '';
    if (semNada(c)) {
      corpo = `<div class="card"><div class="card-b">${empty('Ainda não há dados para os relatórios', 'Cadastre alunos, turmas e mensalidades (ou carregue os dados de exemplo em Configurações) e os indicadores aparecem aqui.', btn('Cadastrar primeiro aluno', { act: 'novoAluno', kind: 'primary', ic: 'plus' }))}</div></div>`;
    } else {
      try {
        if (aba === 'exportar') Object.values(BUILD).forEach((fn) => fn(c, meses));
        corpo = aba === 'exportar' ? tabExportar(c) : BUILD[aba](c, meses);
      } catch (e) {
        console.error(e);
        corpo = `<div class="card"><div class="card-b"><h3>Não foi possível montar este relatório</h3><p class="muted small">${esc(e?.message || e)}</p></div></div>`;
      }
    }
    root.innerHTML = pageHead('Relatórios', sub) +
      `<div class="rel"><div class="toolbar rel-bar"><span class="small muted" id="relPerLbl">Período</span>${segmented(PERIODOS, periodo, 'per').replace('class="seg"', 'class="seg" role="group" aria-labelledby="relPerLbl"')}</div>${tabsHTML(ABAS, aba)}<div class="stack rel-body">${corpo}</div></div>`;
    if (bound.has(root)) return; bound.add(root);
    on(root, 'click', '[data-per]', (e, el) => { periodo = el.dataset.per; view.render(root); });
    on(root, 'click', '[data-tab]', (e, el) => { aba = el.dataset.tab; view.render(root); window.scrollTo(0, 0); });
    on(root, 'click', '[data-act="info"]', (e, el) => abrirInfo(el.dataset.k));
    on(root, 'click', '[data-act="csv"]', (e, el) => baixar(el.dataset.id));
    on(root, 'click', '[data-act="copiar"]', () => copyText(root.querySelector('#relTxt')?.value || '', 'Resumo copiado'));
    on(root, 'click', '[data-act="aluno"]', (e, el) => nav.open('aluno', el.dataset.id));
    on(root, 'click', '[data-act="pedidoUniforme"]', (e, el) => nav.open('pedidoUniforme', el.dataset.id));
    on(root, 'click', '[data-act="novoAluno"]', () => nav.open('novoAluno'));
    on(root, 'click', '[data-act="novaExp"]', () => nav.open('novaExperimental', {}));
    root.addEventListener('change', (e) => { if (e.target.id === 'relMes') { mesResumo = e.target.value; view.render(root); } });
  },
};

let rzT;
window.addEventListener('resize', () => {
  clearTimeout(rzT);
  rzT = setTimeout(() => { if (lastRoot && lastRoot.isConnected && lastRoot.querySelector('.rel') && !document.querySelector('.modal-back') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) view.render(lastRoot); }, 250);
});

export const css = `
.rel-bar { margin-bottom: 8px; }
.rel-body { gap: 16px; }
.rel-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(168px, 1fr)); gap: 12px; }
.rel-kpis-s { margin-bottom: 14px; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
.rel-g2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
@media (max-width: 900px) { .rel-g2 { grid-template-columns: minmax(0, 1fr); } }
.rel .kpi-val { font-size: 26px; overflow-wrap: anywhere; }
@media (max-width: 560px) { .rel .kpi-val { font-size: 21px; } .rel-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; } .rel .kpi { padding: 11px 12px; } }
.rel .kpi-top { align-items: center; gap: 6px; }
.rel-na { font: 500 14px var(--f-body); color: var(--muted); font-style: italic; }
.rel .kpi-val .rel-na { font-size: 14px; display: inline-block; padding-top: 6px; }
.rel-i { position: relative; flex: none; width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--line-2); background: var(--surface); color: var(--info); font: italic 700 13px/1 Georgia, serif; cursor: pointer; padding: 0; display: inline-grid; place-items: center; }
.rel-i::after { content: ''; position: absolute; inset: -8px; }
.rel-i:hover { background: var(--info-soft); border-color: var(--info); }
.rel-cap { margin-top: 8px; }
.rel-big { font: 600 32px/1.1 var(--f-display); margin-bottom: 8px; font-variant-numeric: tabular-nums; }
.rel-big .rel-na { font-size: 14px; }
.rel-fig { margin: 0; }
.rel-svg { display: block; overflow: visible; }
.rel-ax { fill: var(--muted); font: 500 11px var(--f-body); }
.rel-val { fill: var(--ink-2); font: 600 11px var(--f-body); }
.rel-grid { stroke: var(--line); stroke-width: 1; }
.rel-base { stroke: var(--line-2); stroke-width: 1.5; }
.rel-leg { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 13px; color: var(--ink-2); }
.rel-leg li { display: inline-flex; align-items: center; gap: 6px; }
.rel-leg i { width: 11px; height: 11px; border-radius: 3px; display: inline-block; }
.rel-det { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 8px; }
.rel-det summary { cursor: pointer; font-size: 13.5px; color: var(--brand-2); font-weight: 500; padding: 4px 0; min-height: 28px; }
:root[data-theme="dark"] .rel-det summary { color: var(--brand); }
.rel-th { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin: 4px 0 6px; flex-wrap: wrap; }
.rel-th h3 { font-size: 16px; }
.rel-th-bare { justify-content: flex-end; }
.rel-tbl { margin-top: 12px; }
.rel-tbl .tbl th, .rel-tbl .tbl td { padding: 8px 10px; }
.rel-tbl .tbl th { position: static; white-space: normal; }
.rel-tbl .tbl td:first-child { min-width: 120px; }
.rel-vazio { padding: 6px 0; }
.rel-hb { display: flex; flex-direction: column; gap: 10px; }
.rel-hb-r { display: grid; grid-template-columns: minmax(90px, 1.1fr) minmax(70px, 1.4fr) auto; gap: 10px; align-items: center; }
.rel-hb-l { display: flex; flex-direction: column; min-width: 0; font-size: 14px; line-height: 1.25; overflow-wrap: anywhere; }
.rel-hb-r .num { font-size: 13.5px; font-weight: 600; text-align: right; }
.rel-hb-r .bar { height: 10px; }
@media (max-width: 560px) { .rel-hb-r { grid-template-columns: minmax(0, 1fr) auto; } .rel-hb-r .bar { grid-column: 1 / -1; order: 3; } }
.rel-ul { margin: 4px 0 0; padding-left: 18px; }
.rel-risk { margin-bottom: 8px; }
.rel-heat { border-collapse: separate; border-spacing: 3px; font-size: 13px; width: 100%; min-width: 420px; }
.rel-heat th { font: 600 12px var(--f-body); color: var(--muted); padding: 4px 6px; text-align: center; }
.rel-heat td { text-align: center; border-radius: 7px; padding: 6px 4px; background: var(--surface-2); color: var(--ink); min-width: 48px; border: 1px solid var(--line); }
.rel-heat td b { display: block; font-size: 14px; }
.rel-heat td small { display: block; font-size: 11px; color: var(--ink-2); }
.rel-heat td.rel-h0 { color: var(--muted); background: transparent; border-style: dashed; }
.rel-mp { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; }
.rel-mp h3 { font-size: 15px; }
.rel-resumo-top { display: flex; gap: 12px; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; margin-bottom: 12px; }
.rel-resumo-top .field { min-width: 220px; }
.rel-txt { margin-top: 4px; line-height: 1.5; }
.rel-info h3 { font-size: 15px; letter-spacing: .06em; text-transform: uppercase; color: var(--brand-2); margin: 12px 0 2px; }
.rel-info h3:first-child { margin-top: 0; }
:root[data-theme="dark"] .rel-info h3 { color: var(--brand); }
.rel-info p { line-height: 1.5; }
`;
