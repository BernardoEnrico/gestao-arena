// Painel: o que o gestor precisa ver ao abrir o sistema.
import * as S from '../store.js';
import * as nav from '../nav.js';
import * as R from '../rules.js';
import { esc, money, today, monthKey, addMonths, fmtMonth, fmtMonthShort, DIAS, dow, fmtDate, parseISO, diffDays, sum, round2 } from '../util.js';
import { icon, pageHead, kpi, section, btn, pill, empty, on } from '../ui.js';

const bound = new WeakSet();

function saudacao() {
  const h = new Date().getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

function coletar() {
  const hoje = today();
  const ym = monthKey(hoje);
  const cfg = S.config();
  const d = {
    cfg, hoje, ym,
    alunos: S.all('alunos'), planos: S.all('planos'), mensalidades: S.all('mensalidades'), lancamentos: S.all('lancamentos'),
    turmas: S.all('turmas'), presencas: S.all('presencas'), pedidos: S.all('alunoItens'), produtos: S.all('produtos'), movimentos: S.all('movimentos'),
    reservas: S.all('reservas'), experimentais: S.all('aulasExperimentais'), inscricoes: S.all('inscricoes'), avisos: S.all('avisos'), espera: S.all('listaEspera'),
  };
  d.ativos = d.alunos.filter((a) => a.status === 'ativo');
  return d;
}

function atencao(d) {
  const { hoje, ym, cfg } = d;
  const it = [];
  const add = (sev, ic, titulo, detalhe, go, label = 'Ver') => it.push({ sev, ic, titulo, detalhe, go, label });

  // inadimplência
  const sit = d.ativos.map((a) => ({ a, s: R.situacaoFinanceira(a, d.mensalidades, hoje, cfg) })).filter((x) => x.s.diasMaior > 0);
  if (sit.length) {
    const bloq = sit.filter((x) => x.s.nivel === 'bloqueio').length;
    add(bloq ? 'danger' : 'warn', 'cash', `${sit.length} aluno(s) com mensalidade atrasada`, `${money(sum(sit, (x) => x.s.total))} em aberto${bloq ? `, ${bloq} passou do prazo de suspensão` : ''}`, ['cobranca'], 'Cobrar');
  }
  // régua de hoje
  const hojeEnv = new Set(d.avisos.filter((x) => x.data === hoje).map((x) => `${x.mensalidadeId}|${x.etapa}`));
  const fila = d.mensalidades.filter((m) => { const e = R.etapaSugerida(m, hoje); return e && !hojeEnv.has(`${m.id}|${e}`); });
  if (fila.length) add('info', 'whats', `${fila.length} mensagem(ns) de cobrança para enviar hoje`, 'Lembretes e avisos de atraso prontos para o WhatsApp', ['cobranca'], 'Enviar');
  // mensalidades sem gerar
  const prox = addMonths(ym, 1);
  const faltaMes = R.planejarMensalidades(ym, { alunos: d.alunos, planos: d.planos, mensalidades: d.mensalidades, cfg }).novas.length;
  const faltaProx = parseISO(hoje).getDate() >= 20 ? R.planejarMensalidades(prox, { alunos: d.alunos, planos: d.planos, mensalidades: d.mensalidades, cfg }).novas.length : 0;
  if (faltaMes) add('warn', 'receipt', `Faltam ${faltaMes} mensalidade(s) de ${fmtMonth(ym)}`, 'Alunos ativos sem cobrança neste mês', ['mensalidades'], 'Gerar');
  else if (faltaProx) add('info', 'receipt', `Gerar mensalidades de ${fmtMonth(prox)}`, `${faltaProx} aluno(s) para cobrar`, ['mensalidades'], 'Gerar');
  // atestado
  const at = d.ativos.map((a) => R.atestadoStatus(a, hoje, cfg));
  const venc = at.filter((x) => x === 'vencido').length, vencendo = at.filter((x) => x === 'vencendo').length, aus = at.filter((x) => x === 'ausente').length;
  if (venc) add('danger', 'alert', `${venc} atestado(s) vencido(s)`, 'Peça a renovação antes da próxima aula', ['alunos'], 'Ver alunos');
  if (vencendo) add('warn', 'alert', `${vencendo} atestado(s) vencendo em ${cfg.atestadoAlertaDias} dias`, 'Avise os alunos com antecedência', ['alunos'], 'Ver alunos');
  if (aus) add('info', 'file', `${aus} aluno(s) sem atestado cadastrado`, 'Preencha na ficha de cada aluno', ['alunos'], 'Ver alunos');
  // menores sem responsável
  const menSem = d.alunos.filter((a) => ['ativo', 'experimental'].includes(a.status) && R.menorDeIdade(a) && !a.responsavel?.nome).length;
  if (menSem) add('danger', 'user', `${menSem} menor(es) de idade sem responsável cadastrado`, 'Obrigatório para cobrança e consentimento (LGPD)', ['alunos'], 'Corrigir');
  // uniformes
  const prontos = d.pedidos.filter((p) => p.status === 'pronto').length;
  if (prontos) add('info', 'shirt', `${prontos} uniforme(s) pronto(s) para retirar`, 'Avise os alunos que chegou', ['uniformes'], 'Avisar');
  const atras = d.pedidos.filter((p) => p.status === 'encomendado' && p.previsaoEntrega && p.previsaoEntrega < hoje).length;
  if (atras) add('warn', 'box', `${atras} encomenda(s) de uniforme atrasada(s)`, 'A previsão de chegada já passou', ['uniformes'], 'Ver');
  const sem = d.ativos.filter((a) => R.uniformeStatus(a, d.pedidos, d.mensalidades) === 'sem').length;
  if (sem) add('info', 'shirt', `${sem} aluno(s) ativo(s) sem uniforme`, 'Oportunidade de venda', ['uniformes'], 'Ver');
  const baixo = d.produtos.filter((p) => p.ativo !== false && p.tipo !== 'kit').reduce((t, p) => t + Object.values(R.estoqueDoProduto(p, d.movimentos, d.pedidos)).filter((x) => x.abaixoMinimo).length, 0);
  if (baixo) add('warn', 'box', `${baixo} tamanho(s) de uniforme com estoque baixo`, 'No mínimo ou abaixo', ['uniformes'], 'Repor');
  // turmas
  const lot = d.turmas.filter((t) => t.ativa !== false && R.vagasDaTurma(t, d.alunos, cfg) <= 0 && d.espera.some((w) => w.turmaId === t.id && w.status === 'aguardando')).length;
  if (lot) add('info', 'users', `${lot} turma(s) lotada(s) com fila de espera`, 'Considere abrir um novo horário', ['turmas'], 'Ver');
  const baixaTurma = d.turmas.filter((t) => t.ativa !== false && R.alunosDaTurma(t, d.alunos).length < (Number(t.minimo) || cfg.minimoTurma)).length;
  if (baixaTurma) add('warn', 'users', `${baixaTurma} turma(s) abaixo do mínimo de alunos`, `Mínimo para funcionar: ${cfg.minimoTurma}`, ['turmas'], 'Ver');
  const semTurma = d.ativos.filter((a) => !(a.turmaIds || []).length).length;
  if (semTurma) add('info', 'users', `${semTurma} aluno(s) ativo(s) sem turma`, 'Encaixe em um horário', ['alunos'], 'Ver');
  // evasão
  const risco = d.ativos.filter((a) => R.riscoEvasao(a, d.presencas, hoje)).length;
  if (risco) add('warn', 'heart', `${risco} aluno(s) sem vir há 14 dias ou mais`, 'Chame antes que cancelem', ['presenca'], 'Chamar');
  // quadras
  const pend = d.reservas.filter((r) => r.tipo === 'avulsa' && r.status !== 'cancelada' && !r.pago && r.data && r.data <= addDaysStr(hoje, 3) && r.data >= addDaysStr(hoje, -30)).length;
  if (pend) add('warn', 'grid', `${pend} reserva(s) de quadra sem pagamento`, 'Hoje, próximos dias ou já realizadas', ['quadras'], 'Ver');
  // financeiro
  const dv = d.lancamentos.filter((l) => l.tipo === 'despesa' && l.status === 'previsto' && l.vencimento && l.vencimento < hoje);
  if (dv.length) add('danger', 'cash', `${dv.length} despesa(s) vencida(s) sem pagamento`, `${money(sum(dv, (l) => l.valor))} em contas`, ['financeiro'], 'Pagar');
  // experimentais
  const eh = d.experimentais.filter((e) => e.data === hoje && e.status === 'agendada').length;
  if (eh) add('info', 'star', `${eh} aula(s) experimental(is) hoje`, 'Receba bem e apresente os planos', ['experimentais'], 'Ver');
  // torneios
  const ins = d.inscricoes.filter((i) => ['inscrita', 'espera'].includes(i.status) && !i.pago && i.valor > 0).length;
  if (ins) add('info', 'trophy', `${ins} inscrição(ões) de torneio sem pagamento`, 'Confirme antes de fechar a chave', ['torneios'], 'Ver');
  // créditos de reposição
  const cred = d.ativos.reduce((t, a) => t + R.creditosValidos(a, hoje).filter((c) => c.validoAte && diffDays(c.validoAte, hoje) <= 7).length, 0);
  if (cred) add('info', 'rain', `${cred} reposição(ões) vencendo em 7 dias`, 'Lembre os alunos de usar', ['presenca'], 'Ver');

  const ordem = { danger: 0, warn: 1, info: 2 };
  return it.sort((a, b) => ordem[a.sev] - ordem[b.sev]);
}
function addDaysStr(s, n) { const x = parseISO(s); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; }

function blocoHoje(d) {
  const w = dow(d.hoje);
  const aulas = d.turmas.filter((t) => t.ativa !== false && (t.dias || []).includes(w)).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const prof = (id) => S.get('professores', id)?.nome || 'Sem professor';
  const quadra = (id) => (d.cfg.quadras || []).find((q) => q.id === id)?.nome || '';
  const aulasHtml = aulas.length ? aulas.map((t) => {
    const pr = d.presencas.find((p) => p.id === R.presencaId(t.id, d.hoje));
    const st = pr ? (pr.status === 'realizada' ? pill(`Feita · ${(pr.presentes || []).length} presentes`, 'ok') : pill('Cancelada', 'muted')) : pill('Chamada pendente', 'warn');
    return `<div class="li clickable" data-open="chamada" data-arg="${esc(t.id)}"><div class="grow"><b>${esc(t.inicio)} · ${esc(t.nome)}</b><div class="muted small">${esc(prof(t.professorId))} · ${esc(quadra(t.quadraId))} · ${R.alunosDaTurma(t, d.alunos).length}/${t.capacidade || d.cfg.capacidadeTurma} alunos</div></div>${st}</div>`;
  }).join('') : '<div class="li muted">Nenhuma aula hoje.</div>';
  const blocos = [];
  for (const q of d.cfg.quadras || []) for (const b of R.blocosDoDia(q.id, d.hoje, { turmas: [], reservas: d.reservas, presencas: d.presencas })) blocos.push({ ...b, quadra: q.nome });
  blocos.sort((a, b) => a.inicio.localeCompare(b.inicio));
  const resHtml = blocos.length ? blocos.map((b) => {
    const r = S.get('reservas', b.refId);
    const pag = b.tipo === 'avulsa' ? (r?.pago ? pill('Pago', 'ok') : pill('Pagar', 'warn')) : b.tipo === 'bloqueio' ? pill('Bloqueio') : pill('Mensalista', 'info');
    return `<div class="li clickable" data-open="reserva" data-arg="${esc(b.refId)}"><div class="grow"><b>${esc(b.inicio)}–${esc(b.fim)} · ${esc(b.titulo)}</b><div class="muted small">${esc(b.quadra)}</div></div>${pag}</div>`;
  }).join('') : '<div class="li muted">Nenhum aluguel hoje.</div>';
  const exp = d.experimentais.filter((e) => e.data === d.hoje && ['agendada', 'compareceu'].includes(e.status));
  const expHtml = exp.length ? `<div class="li-sec"></div>${exp.map((e) => `<div class="li clickable" data-go="experimentais"><div class="grow"><b>${esc(e.horario || '')} · ${esc(e.nome)}</b><div class="muted small">Aula experimental</div></div>${pill(e.status === 'agendada' ? 'Agendada' : 'Compareceu', e.status === 'agendada' ? 'info' : 'ok')}</div>`).join('')}` : '';
  return `${section('Aulas de hoje', `<div class="list">${aulasHtml}${expHtml}</div>`, btn('Presença', { act: 'go', data: { v: 'presenca' }, small: true }), 'card-flush')}${section('Quadras hoje', `<div class="list">${resHtml}</div>`, btn('Agenda', { act: 'go', data: { v: 'quadras' }, small: true }), 'card-flush')}`;
}

function graficoReceita(d) {
  const meses = Array.from({ length: 6 }, (_, i) => addMonths(d.ym, i - 5));
  const dados = meses.map((m) => ({ m, v: round2(sum(R.entradasDoMes(m, d), (e) => e.valor)), s: round2(sum(R.saidasDoMes(m, d), (e) => e.valor)) }));
  const max = Math.max(1, ...dados.map((x) => Math.max(x.v, x.s)));
  const W = 560, H = 190, pl = 8, pb = 26, pt = 18, bw = 26, gap = (W - pl * 2) / 6;
  const barras = dados.map((x, i) => {
    const cx = pl + gap * i + gap / 2;
    const hv = ((H - pb - pt) * x.v) / max, hs = ((H - pb - pt) * x.s) / max;
    return `<rect x="${cx - bw - 1}" y="${H - pb - hv}" width="${bw}" height="${hv}" rx="3" fill="var(--brand)"><title>Entradas ${esc(fmtMonthShort(x.m))}: ${esc(money(x.v))}</title></rect>
      <rect x="${cx + 1}" y="${H - pb - hs}" width="${bw}" height="${hs}" rx="3" fill="var(--sun)"><title>Saídas ${esc(fmtMonthShort(x.m))}: ${esc(money(x.s))}</title></rect>
      <text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="12" fill="var(--muted)">${esc(fmtMonthShort(x.m))}</text>
      <text x="${cx - bw / 2 - 1}" y="${H - pb - hv - 4}" text-anchor="middle" font-size="10.5" fill="var(--ink-2)">${x.v ? esc(Math.round(x.v / 100) / 10 + 'k') : ''}</text>`;
  }).join('');
  const tabela = `<details class="small" style="margin-top:6px"><summary class="muted">Ver dados</summary><table class="tbl"><thead><tr><th>Mês</th><th class="num">Entradas</th><th class="num">Saídas</th></tr></thead><tbody>${dados.map((x) => `<tr><td>${esc(fmtMonth(x.m))}</td><td class="num">${money(x.v)}</td><td class="num">${money(x.s)}</td></tr>`).join('')}</tbody></table></details>`;
  return section('Entradas e saídas', `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Entradas e saídas dos últimos 6 meses" style="display:block;max-height:230px"><line x1="${pl}" x2="${W - pl}" y1="${H - pb}" y2="${H - pb}" stroke="var(--line-2)"/>${barras}</svg><div class="row small muted" style="gap:14px;margin-top:4px"><span><i class="dot dot-ok" style="background:var(--brand)"></i> Entradas</span><span><i class="dot" style="background:var(--sun)"></i> Saídas</span></div>${tabela}`, btn('Financeiro', { act: 'go', data: { v: 'financeiro' }, small: true }));
}

function aniversarios(d) {
  const t = parseISO(d.hoje);
  const lista = d.ativos.filter((a) => a.nascimento).map((a) => {
    const n = parseISO(a.nascimento);
    let prox = new Date(t.getFullYear(), n.getMonth(), n.getDate());
    if (prox < new Date(t.getFullYear(), t.getMonth(), t.getDate())) prox = new Date(t.getFullYear() + 1, n.getMonth(), n.getDate());
    return { a, dias: Math.round((prox - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 86400000) };
  }).filter((x) => x.dias <= 7).sort((x, y) => x.dias - y.dias).slice(0, 6);
  if (!lista.length) return '';
  return section('Aniversários da semana', `<div class="list">${lista.map((x) => `<div class="li clickable" data-open="aluno" data-arg="${esc(x.a.id)}"><div class="grow"><b>${esc(x.a.nome)}</b></div>${x.dias === 0 ? pill('Hoje', 'ok') : pill(`em ${x.dias} dia(s)`)}</div>`).join('')}</div>`, '', 'card-flush');
}

function comecar(d) {
  const passos = [
    { ok: d.cfg.onboarded, t: 'Dados da arena e quadras', go: 'config', l: 'Configurar' },
    { ok: d.planos.length > 0, t: 'Planos e preços', go: 'config', l: 'Cadastrar planos' },
    { ok: d.turmas.length > 0, t: 'Turmas e professores', go: 'turmas', l: 'Criar turmas' },
    { ok: d.alunos.length > 0, t: 'Alunos (cadastre ou importe uma planilha)', go: 'alunos', l: 'Cadastrar alunos' },
    { ok: d.mensalidades.length > 0, t: 'Gerar as mensalidades do mês', go: 'mensalidades', l: 'Gerar' },
  ];
  return section('Comece por aqui', `<div class="list">${passos.map((p) => `<div class="li"><span class="dot ${p.ok ? 'dot-ok' : ''}"></span><div class="grow">${esc(p.t)}</div>${p.ok ? pill('Feito', 'ok') : btn(p.l, { act: 'go', data: { v: p.go }, small: true, kind: 'primary' })}</div>`).join('')}</div><p class="muted small" style="margin-top:10px">Quer só conhecer o sistema? Em Configurações, aba Dados e backup, carregue os dados de exemplo.</p>`);
}

export const view = {
  id: 'dashboard', label: 'Painel', icon: 'home', group: 'Visão geral',
  badge: () => 0,
  render(root) {
    const d = coletar();
    const ind = R.indicadores(d.ym, d, d.hoje, d.cfg);
    const vazio = !d.alunos.length && !d.turmas.length && !d.mensalidades.length;
    const dt = parseISO(d.hoje);
    const aten = atencao(d);
    const atrasoQtd = ind.alunosInadimplentes;
    root.innerHTML = `
      ${pageHead(`${saudacao()}!`, `${esc(DIAS[dt.getDay()])}, ${esc(fmtDate(d.hoje))} · ${esc(d.cfg.arena)}`, `${btn('Novo aluno', { act: 'open', data: { n: 'novoAluno' }, ic: 'plus', kind: 'primary' })}${btn('Fazer chamada', { act: 'go', data: { v: 'presenca' }, ic: 'checkSquare' })}${btn('Nova reserva', { act: 'open', data: { n: 'novaReserva' }, ic: 'calendar' })}`)}
      ${vazio ? comecar(d) : ''}
      <div class="grid g4" style="margin-bottom:16px">
        ${kpi({ label: 'Alunos ativos', value: ind.ativos, sub: `${d.alunos.filter((a) => a.status === 'experimental').length} experimentais · ${d.alunos.filter((a) => a.status === 'trancado').length} trancados`, kind: 'brand', icon: 'users' })}
        ${kpi({ label: 'Recebido no mês', value: money(ind.recebido), sub: `${money(ind.aReceber)} ainda a receber`, kind: 'ok', icon: 'cash' })}
        ${kpi({ label: 'Em atraso', value: money(ind.atrasoTotal), sub: `${atrasoQtd} aluno(s) · inadimplência ${String(ind.inadimplenciaPct).replace('.', ',')}% do mês`, kind: ind.atrasoTotal ? 'danger' : 'ok', icon: 'alert' })}
        ${kpi({ label: 'Resultado do mês', value: money(ind.resultado), sub: `Entradas ${money(ind.recebido)} − saídas ${money(ind.despesas)}`, kind: ind.resultado >= 0 ? 'info' : 'danger', icon: 'chart' })}
      </div>
      <div class="grid g-main">
        <div class="stack">
          ${section('Precisa de atenção', aten.length ? `<div class="list">${aten.map((x) => `<div class="li"><span class="dot dot-${x.sev === 'danger' ? 'danger' : x.sev === 'warn' ? 'warn' : ''}"></span><div class="grow"><b>${esc(x.titulo)}</b><div class="muted small">${esc(x.detalhe)}</div></div>${btn(x.label, { act: 'go', data: { v: x.go[0] }, small: true })}</div>`).join('')}</div>` : empty('Tudo em dia', 'Nada pedindo atenção agora.'), '', 'card-flush')}
          ${graficoReceita(d)}
        </div>
        <div class="stack">
          ${blocoHoje(d)}
          ${aniversarios(d)}
          <div class="card"><div class="card-b small muted">MRR (receita mensal recorrente): <b class="ok-t">${money(ind.mrr)}</b> · ticket médio <b>${money(ind.ticket)}</b></div></div>
        </div>
      </div>`;
    if (bound.has(root)) return; bound.add(root);
    on(root, 'click', '[data-act="go"]', (e, el) => nav.go(el.dataset.v));
    on(root, 'click', '[data-act="open"]', (e, el) => nav.open(el.dataset.n));
    on(root, 'click', '[data-open]', (e, el) => {
      if (el.dataset.open === 'chamada') nav.open('chamada', { turmaId: el.dataset.arg, data: today() });
      else nav.open(el.dataset.open, el.dataset.arg);
    });
    on(root, 'click', '[data-go]', (e, el) => nav.go(el.dataset.go));
  },
};
