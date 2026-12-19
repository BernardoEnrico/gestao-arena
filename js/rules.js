// Regras de negócio compartilhadas por todos os módulos. Funções puras: recebem dados, devolvem resultados.
import {
  today, diffDays, addDays, monthKey, dueDate, daysInMonth, parseISO, round2, age, dow, fmtMonth, fmtDate, money, onlyDigits, sum, toISO,
} from './util.js';
import * as S from './store.js';

export const FORMAS = [
  { v: 'pix', l: 'Pix' }, { v: 'dinheiro', l: 'Dinheiro' }, { v: 'cartao', l: 'Cartão' },
  { v: 'boleto', l: 'Boleto' }, { v: 'transferencia', l: 'Transferência' }, { v: 'convenio', l: 'Convênio (Wellhub/TotalPass)' },
];
export const formaLabel = (v) => FORMAS.find((f) => f.v === v)?.l || v || '—';
export const STATUS_ALUNO = [
  { v: 'experimental', l: 'Experimental' }, { v: 'ativo', l: 'Ativo' }, { v: 'trancado', l: 'Trancado' }, { v: 'cancelado', l: 'Cancelado' },
];
export const statusAlunoLabel = (v) => STATUS_ALUNO.find((s) => s.v === v)?.l || v;
export const TAMANHOS = { adulto: ['PP', 'P', 'M', 'G', 'GG', 'XG'], infantil: ['4', '6', '8', '10', '12', '14'], unico: ['Único'] };
export const TIPOS_PRODUTO = [
  { v: 'camisa', l: 'Camisa' }, { v: 'regata', l: 'Regata' }, { v: 'short', l: 'Short / bermuda' }, { v: 'bone', l: 'Boné' },
  { v: 'meia', l: 'Meia' }, { v: 'bola', l: 'Bola' }, { v: 'kit', l: 'Kit (várias peças)' }, { v: 'outro', l: 'Outro' },
];

// ---------------- alunos ----------------
export const idade = (a) => age(a.nascimento);
export const menorDeIdade = (a) => { const i = idade(a); return i !== null && i < 18; };
// quem recebe cobranças e mensagens: responsável (menores) ou o próprio aluno
export const pagador = (a) => {
  if (menorDeIdade(a) && a.responsavel?.nome) {
    return { nome: a.responsavel.nome, telefone: a.responsavel.telefone || a.telefone, email: a.responsavel.email || a.email, cpf: a.responsavel.cpf, responsavel: true };
  }
  return { nome: a.nome, telefone: a.telefone, email: a.email, cpf: a.cpf, responsavel: false };
};
export const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

export function atestadoStatus(a, hoje = today(), cfg = S.config()) {
  const v = a.saude?.atestadoValidade;
  if (!v) return 'ausente';
  if (v < hoje) return 'vencido';
  if (diffDays(v, hoje) <= (cfg.atestadoAlertaDias ?? 30)) return 'vencendo';
  return 'ok';
}
export const ATESTADO_LABEL = { ok: 'Atestado em dia', vencendo: 'Atestado vencendo', vencido: 'Atestado vencido', ausente: 'Sem atestado' };

export function planoDoAluno(a, planos) { return planos.find((p) => p.id === a.planoId) || null; }
export function valorMensalAluno(a, planos) {
  if (a.valorPersonalizado !== undefined && a.valorPersonalizado !== '' && a.valorPersonalizado !== null) return Number(a.valorPersonalizado) || 0;
  return Number(planoDoAluno(a, planos)?.valor) || 0;
}

// ---------------- mensalidades e cobrança ----------------
export function proRata(valor, dataInicio) {
  const d = parseISO(dataInicio);
  const dias = daysInMonth(monthKey(dataInicio));
  const restantes = dias - d.getDate() + 1;
  return round2((valor / dias) * restantes);
}

/**
 * Valor devido hoje de uma cobrança (mensalidade, uniforme, avulso...).
 * Regras: desconto de pontualidade só até o vencimento; dentro da tolerância não há multa/juros mas o desconto some;
 * depois da tolerância: multa única (máx. 2%) + juros ao mês pro-rata dia sobre o principal.
 */
export function calcDevido(m, hoje = today(), cfg = S.config()) {
  const base = Number(m.valorBase) || 0;
  if (m.status === 'paga') {
    return { principal: base, desconto: Number(m.descontoAplicado) || 0, multa: Number(m.multaPaga) || 0, juros: Number(m.jurosPagos) || 0, total: Number(m.valorPago) || 0, diasAtraso: 0, paga: true };
  }
  const dias = diffDays(hoje, m.vencimento);
  const descPont = Number(m.descontoPontualidade) || 0;
  let desconto = 0, multa = 0, juros = 0;
  if (dias <= 0) desconto = descPont;
  else if (dias > (cfg.diasTolerancia || 0)) {
    multa = round2(base * Math.min(Number(cfg.multaPct) || 0, 2) / 100);
    juros = round2(base * ((Number(cfg.jurosMesPct) || 0) / 100) * (dias / 30));
  }
  return { principal: base, desconto, multa, juros, total: round2(base - desconto + multa + juros), diasAtraso: Math.max(0, dias), paga: false };
}

export function statusMensalidade(m, hoje = today()) {
  if (m.status === 'paga') return 'paga';
  if (m.status === 'cancelada') return 'cancelada';
  if (m.status === 'negociada') return 'negociada';
  const d = diffDays(hoje, m.vencimento);
  if (d > 0) return 'atrasada';
  if (d === 0) return 'vence-hoje';
  return 'aberta';
}
export const STATUS_MENS_LABEL = { paga: 'Paga', cancelada: 'Cancelada', negociada: 'Negociada', atrasada: 'Atrasada', 'vence-hoje': 'Vence hoje', aberta: 'Em aberto' };
export const STATUS_MENS_KIND = { paga: 'ok', cancelada: 'muted', negociada: 'info', atrasada: 'danger', 'vence-hoje': 'warn', aberta: 'info' };

/**
 * Planeja as mensalidades de uma competência (AAAA-MM). Não grava nada.
 * Devolve { novas:[doc...], ignorados:[{aluno, motivo}] }
 */
export function planejarMensalidades(ym, { alunos, planos, mensalidades, cfg = S.config() }) {
  const existentes = new Set(mensalidades.filter((m) => m.tipo === 'mensalidade' && m.status !== 'cancelada').map((m) => `${m.alunoId}|${m.competencia}`));
  const novas = [], ignorados = [];
  for (const a of alunos) {
    if (a.status !== 'ativo') continue;
    if (existentes.has(`${a.id}|${ym}`)) continue;
    const inicio = a.matriculaEm || '';
    const mesInicio = inicio ? monthKey(inicio) : '';
    if (mesInicio && mesInicio > ym) { ignorados.push({ aluno: a, motivo: 'Matrícula começa depois deste mês' }); continue; }
    const plano = planoDoAluno(a, planos);
    const valor = valorMensalAluno(a, planos);
    if (!valor) { ignorados.push({ aluno: a, motivo: plano ? 'Plano sem valor' : 'Sem plano definido' }); continue; }
    if (a.trancadoDesde && (!a.trancadoAte || a.trancadoAte >= `${ym}-01`) && a.trancadoDesde <= `${ym}-31`) { ignorados.push({ aluno: a, motivo: 'Matrícula trancada' }); continue; }
    let valorBase = valor, obs = '';
    let venc = dueDate(ym, a.diaVencimento || cfg.diaVencimentoPadrao);
    if (mesInicio === ym && inicio) {
      if (cfg.primeiroMes === 'proximo') { ignorados.push({ aluno: a, motivo: 'Primeiro mês gratuito (cobra a partir do próximo)' }); continue; }
      if (cfg.primeiroMes === 'proporcional') { valorBase = proRata(valor, inicio); obs = 'Primeiro mês proporcional'; }
      if (venc < inicio) venc = inicio;
    }
    const descPct = Math.max(0, Number(cfg.descontoPontualidadePct) || 0);
    novas.push({
      alunoId: a.id, tipo: 'mensalidade', competencia: ym, vencimento: venc, valorBase,
      descontoPontualidade: round2(valorBase * descPct / 100),
      descricao: `Mensalidade ${plano?.nome || ''}`.trim(), status: 'aberta', obs,
    });
  }
  return { novas, ignorados };
}

// situação financeira do aluno considerando apenas MENSALIDADES (uniforme em atraso não bloqueia)
export function situacaoFinanceira(aluno, mensalidades, hoje = today(), cfg = S.config()) {
  const abertas = mensalidades.filter((m) => m.alunoId === aluno.id && m.tipo === 'mensalidade' && statusMensalidade(m, hoje) === 'atrasada');
  const diasMaior = abertas.reduce((mx, m) => Math.max(mx, diffDays(hoje, m.vencimento)), 0);
  const total = abertas.reduce((t, m) => t + calcDevido(m, hoje, cfg).total, 0);
  let nivel = 'em-dia';
  if (diasMaior > (cfg.bloquearAposDias || 15)) nivel = 'bloqueio';
  else if (diasMaior > (cfg.diasTolerancia || 0)) nivel = 'atraso';
  else if (diasMaior > 0) nivel = 'tolerancia';
  const outrasAbertas = mensalidades.filter((m) => m.alunoId === aluno.id && m.tipo !== 'mensalidade' && statusMensalidade(m, hoje) === 'atrasada');
  return { nivel, diasMaior, qtd: abertas.length, total: round2(total), itens: abertas, outrasAtrasadas: outrasAbertas };
}
export const NIVEL_FIN_LABEL = { 'em-dia': 'Em dia', tolerancia: 'Em tolerância', atraso: 'Em atraso', bloqueio: 'Suspenso por atraso' };
export const NIVEL_FIN_KIND = { 'em-dia': 'ok', tolerancia: 'warn', atraso: 'danger', bloqueio: 'danger' };

// etapa sugerida da régua de cobrança para uma cobrança aberta
export function etapaSugerida(m, hoje = today()) {
  if (m.status !== 'aberta') return null;
  const d = diffDays(hoje, m.vencimento);
  if (d >= -3 && d < 0) return 'lembrete';
  if (d === 0) return 'hoje';
  if (d >= 1 && d <= 9) return 'atraso3';
  if (d >= 10) return 'atraso10';
  return null;
}
export const ETAPAS = [
  { id: 'lembrete', l: 'Lembrete (3 dias antes)' }, { id: 'hoje', l: 'Vence hoje' },
  { id: 'atraso3', l: 'Atraso (aviso amigável)' }, { id: 'atraso10', l: 'Atraso 10+ dias (valor atualizado)' },
  { id: 'pagamento', l: 'Confirmação de pagamento' }, { id: 'uniformePronto', l: 'Uniforme pronto' },
];
export function renderTemplate(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{${k}}`));
}
export function mensagemCobranca(etapa, aluno, m, cfg = S.config(), hoje = today()) {
  const pg = pagador(aluno);
  const d = m ? calcDevido(m, hoje, cfg) : null;
  const vars = {
    nome: primeiroNome(pg.nome), arena: cfg.arena, pix: cfg.pix || '(chave Pix não configurada)',
    mes: m?.competencia ? fmtMonth(m.competencia) : '', vencimento: m ? fmtDate(m.vencimento) : '',
    valor: m ? money(d.total) : '',
    valor_atualizado: d ? money(d.total) : '', principal: d ? money(d.principal) : '', multa: d ? money(d.multa) : '', juros: d ? money(d.juros) : '',
  };
  return renderTemplate(cfg.templates[etapa], vars);
}

// ---------------- uniformes e estoque ----------------
export const itemEmPedidoAberto = (p) => ['solicitado', 'encomendado', 'pronto'].includes(p.status);
export function uniformeStatus(aluno, pedidos, mensalidades) {
  const meus = pedidos.filter((p) => p.alunoId === aluno.id && p.status !== 'cancelado');
  if (!meus.length) return 'sem';
  if (meus.some(itemEmPedidoAberto)) return 'pendente-entrega';
  const ids = new Set(meus.map((p) => p.id));
  const devendo = mensalidades.some((m) => m.tipo === 'uniforme' && ids.has(m.refId) && (m.status === 'aberta'));
  return devendo ? 'pendente-pagamento' : 'com';
}
export const UNIFORME_LABEL = { com: 'Com uniforme', sem: 'Sem uniforme', 'pendente-entrega': 'Entrega pendente', 'pendente-pagamento': 'Pagamento pendente' };
export const UNIFORME_KIND = { com: 'ok', sem: 'muted', 'pendente-entrega': 'warn', 'pendente-pagamento': 'danger' };

export const tamanhosDoProduto = (p) => (p.tamanhos?.length ? p.tamanhos : TAMANHOS[p.grade] || TAMANHOS.unico);
export const saldoFisico = (produtoId, tamanho, movimentos) =>
  sum(movimentos.filter((x) => x.produtoId === produtoId && (x.tamanho || 'Único') === tamanho), (x) => x.qtd);
export function reservado(produtoId, tamanho, pedidos) {
  let t = 0;
  for (const p of pedidos) if (p.status === 'pronto') for (const it of p.itens || []) if (it.produtoId === produtoId && (it.tamanho || 'Único') === tamanho) t += Number(it.qtd) || 0;
  return t;
}
export function aEncomendar(produtoId, tamanho, pedidos) {
  let t = 0;
  for (const p of pedidos) if (p.status === 'encomendado' || p.status === 'solicitado') for (const it of p.itens || []) if (it.produtoId === produtoId && (it.tamanho || 'Único') === tamanho) t += Number(it.qtd) || 0;
  return t;
}
export function estoqueDoProduto(prod, movimentos, pedidos) {
  const out = {};
  for (const t of tamanhosDoProduto(prod)) {
    const fisico = saldoFisico(prod.id, t, movimentos);
    const res = reservado(prod.id, t, pedidos);
    out[t] = { fisico, reservado: res, disponivel: fisico - res, encomendar: aEncomendar(prod.id, t, pedidos), abaixoMinimo: prod.minimo !== undefined && prod.minimo !== '' && fisico - res <= Number(prod.minimo) };
  }
  return out;
}

// ---------------- turmas e presença ----------------
export const alunosDaTurma = (turma, alunos) => alunos.filter((a) => (a.turmaIds || []).includes(turma.id) && ['ativo', 'experimental'].includes(a.status));
export const vagasDaTurma = (turma, alunos, cfg = S.config()) => (Number(turma.capacidade) || cfg.capacidadeTurma) - alunosDaTurma(turma, alunos).length;
export const presencaId = (turmaId, data) => `${turmaId}_${data}`;
export function ultimaPresenca(alunoId, presencas) {
  let ult = '';
  for (const p of presencas) if ((p.presentes || []).includes(alunoId) && p.data > ult) ult = p.data;
  return ult;
}
// aluno ativo sem presença há N dias (ou nunca, se matriculado há mais de N dias)
export function riscoEvasao(a, presencas, hoje = today(), limite = 14) {
  if (a.status !== 'ativo' || !(a.turmaIds || []).length) return null;
  const ult = ultimaPresenca(a.id, presencas);
  const ref = ult || a.matriculaEm || '';
  if (!ref) return null;
  const dias = diffDays(hoje, ref);
  return dias >= limite ? { dias, ultima: ult } : null;
}
export const creditosValidos = (a, hoje = today()) => (a.creditos || []).filter((c) => !c.usadoEm && (!c.validoAte || c.validoAte >= hoje));

// ---------------- quadras / agenda ----------------
export const horaParaMin = (h) => { const [a, b] = String(h || '0:0').split(':').map(Number); return a * 60 + (b || 0); };
export const minParaHora = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const sobrepoe = (i1, f1, i2, f2) => i1 < f2 && i2 < f1;
export function ehPico(hora, cfg = S.config()) { return hora >= cfg.picoInicio && hora < cfg.picoFim; }
export function precoReserva(inicio, fim, cfg = S.config()) {
  let total = 0;
  for (let m = horaParaMin(inicio); m < horaParaMin(fim); m += 30) {
    total += (ehPico(minParaHora(m), cfg) ? cfg.precoHoraPico : cfg.precoHoraNormal) / 2;
  }
  return round2(total);
}
// o que ocupa a quadra em um dia: aulas (turmas), reservas avulsas, bloqueios e mensalistas
export function blocosDoDia(quadraId, data, { turmas = [], reservas = [], presencas = [] }) {
  const out = [];
  const d = dow(data);
  for (const t of turmas) {
    if (t.quadraId !== quadraId || t.ativa === false || !(t.dias || []).includes(d)) continue;
    const pr = presencas.find((p) => p.id === presencaId(t.id, data));
    if (pr && String(pr.status || '').startsWith('cancelada')) continue;
    out.push({ inicio: t.inicio, fim: t.fim, tipo: 'aula', titulo: t.nome, refId: t.id });
  }
  for (const r of reservas) {
    if (r.quadraId !== quadraId || r.status === 'cancelada') continue;
    if (r.tipo === 'mensalista') {
      if (r.diaSemana !== d || data < (r.inicioSerie || '0000') || (r.fimSerie && data > r.fimSerie) || (r.excecoes || []).includes(data)) continue;
      out.push({ inicio: r.inicio, fim: r.fim, tipo: 'mensalista', titulo: r.cliente?.nome || 'Mensalista', refId: r.id });
    } else if (r.data === data) {
      out.push({ inicio: r.inicio, fim: r.fim, tipo: r.tipo, titulo: r.tipo === 'bloqueio' ? (r.motivo || 'Bloqueado') : (r.cliente?.nome || 'Reserva'), refId: r.id, status: r.status });
    }
  }
  return out.sort((a, b) => a.inicio.localeCompare(b.inicio));
}
export function conflitosDaReserva(quadraId, data, inicio, fim, ctx, ignorarId) {
  return blocosDoDia(quadraId, data, ctx).filter((b) => b.refId !== ignorarId && sobrepoe(inicio, fim, b.inicio, b.fim));
}

// ---------------- financeiro ----------------
export const ORIGEM_LABEL = { mensalidades: 'Mensalidades', uniformes: 'Uniformes', quadra: 'Aluguel de quadra', torneio: 'Torneios', loja: 'Loja e bar', experimental: 'Aulas experimentais', outros: 'Outras receitas' };
export function entradasDoMes(ym, { mensalidades, lancamentos }) {
  const out = [];
  for (const m of mensalidades) if (m.status === 'paga' && m.pagoEm && monthKey(m.pagoEm) === ym) out.push({ data: m.pagoEm, valor: Number(m.valorPago) || 0, origem: m.tipo === 'uniforme' ? 'uniformes' : m.tipo === 'mensalidade' ? 'mensalidades' : 'outros', desc: m.descricao, refId: m.id, alunoId: m.alunoId, forma: m.forma });
  for (const l of lancamentos) if (l.tipo === 'receita' && l.status === 'pago' && l.pagoEm && monthKey(l.pagoEm) === ym) out.push({ data: l.pagoEm, valor: Number(l.valor) || 0, origem: l.origem || 'outros', desc: l.descricao, refId: l.id, forma: l.forma });
  return out.sort((a, b) => a.data.localeCompare(b.data));
}
export function saidasDoMes(ym, { lancamentos }) {
  return lancamentos.filter((l) => l.tipo === 'despesa' && l.status === 'pago' && l.pagoEm && monthKey(l.pagoEm) === ym)
    .map((l) => ({ data: l.pagoEm, valor: Number(l.valor) || 0, categoria: l.categoria || 'Outros', desc: l.descricao, refId: l.id, fornecedor: l.fornecedor }))
    .sort((a, b) => a.data.localeCompare(b.data));
}
export function previstoDoMes(ym, { mensalidades, lancamentos }, hoje = today(), cfg = S.config()) {
  const abertas = mensalidades.filter((m) => m.status === 'aberta' && monthKey(m.vencimento) === ym);
  const aReceberMens = sum(abertas, (m) => calcDevido(m, hoje, cfg).total);
  const aReceberOutros = sum(lancamentos.filter((l) => l.tipo === 'receita' && l.status === 'previsto' && l.vencimento && monthKey(l.vencimento) === ym), (l) => l.valor);
  const aPagar = sum(lancamentos.filter((l) => l.tipo === 'despesa' && l.status === 'previsto' && l.vencimento && monthKey(l.vencimento) === ym), (l) => l.valor);
  return { aReceber: round2(aReceberMens + aReceberOutros), aPagar: round2(aPagar) };
}
export function indicadores(ym, { alunos, planos, mensalidades, lancamentos, presencas = [], experimentais = [] }, hoje = today(), cfg = S.config()) {
  const ativos = alunos.filter((a) => a.status === 'ativo');
  const mrr = sum(ativos, (a) => valorMensalAluno(a, planos));
  const ent = entradasDoMes(ym, { mensalidades, lancamentos });
  const sai = saidasDoMes(ym, { lancamentos });
  const recebido = sum(ent, (e) => e.valor), despesas = sum(sai, (s) => s.valor);
  const prev = previstoDoMes(ym, { mensalidades, lancamentos }, hoje, cfg);
  // inadimplência do mês: vencidas e não pagas ÷ total faturado com vencimento no mês
  const doMes = mensalidades.filter((m) => m.tipo === 'mensalidade' && m.status !== 'cancelada' && monthKey(m.vencimento) === ym);
  const faturado = sum(doMes, (m) => m.valorBase);
  const vencidas = doMes.filter((m) => statusMensalidade(m, hoje) === 'atrasada');
  const valorAtraso = sum(vencidas, (m) => m.valorBase);
  // atraso total (qualquer mês)
  const atrasoTotal = mensalidades.filter((m) => statusMensalidade(m, hoje) === 'atrasada');
  const alunosInadimplentes = new Set(atrasoTotal.filter((m) => m.tipo === 'mensalidade').map((m) => m.alunoId)).size;
  const cancelados = alunos.filter((a) => a.canceladoEm && monthKey(a.canceladoEm) === ym).length;
  const novos = alunos.filter((a) => a.matriculaEm && monthKey(a.matriculaEm) === ym && a.status !== 'experimental').length;
  const inicioMes = Math.max(1, ativos.length + cancelados - novos);
  const exp = experimentais.filter((e) => e.data && monthKey(e.data) === ym);
  const expMatriculou = exp.filter((e) => e.status === 'matriculou').length;
  return {
    ativos: ativos.length, mrr: round2(mrr), ticket: ativos.length ? round2(mrr / ativos.length) : 0,
    recebido: round2(recebido), despesas: round2(despesas), resultado: round2(recebido - despesas),
    aReceber: prev.aReceber, aPagar: prev.aPagar,
    faturado: round2(faturado), valorAtraso: round2(valorAtraso), inadimplenciaPct: faturado ? Math.round((valorAtraso / faturado) * 1000) / 10 : 0,
    atrasoTotal: round2(sum(atrasoTotal, (m) => calcDevido(m, hoje, cfg).total)), alunosInadimplentes,
    cancelados, novos, churnPct: Math.round((cancelados / inicioMes) * 1000) / 10,
    experimentais: exp.length, conversaoPct: exp.length ? Math.round((expMatriculou / exp.length) * 100) : 0,
  };
}

// ---------------- professores ----------------
export const PAG_PROF = [{ v: 'porAula', l: 'Valor por aula' }, { v: 'fixo', l: 'Valor fixo mensal' }, { v: 'percentual', l: '% da receita das turmas' }];

// ---------------- util de dados ----------------
export const telSomenteDigitos = onlyDigits;
export { toISO, addDays };
