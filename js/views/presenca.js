// Presença: chamada do dia, cancelamento por chuva, reposições, frequência e risco de evasão.
// Tela pensada para o professor no celular, na beira da quadra.
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, fmtDate, fmtDM, norm, debounce, today, addDays, diffDays, dow, DIAS, byName, sum, pct, fmtPhone, waLink, uid,
} from '../util.js';
import {
  icon, pageHead, kpi, pill, empty, btn, on, formModal, confirmBox, toast, modal, section, avatar, bar, segmented, exportCSV,
} from '../ui.js';
import * as R from '../rules.js';

// ---------------------------------------------------------------- estado do módulo
let tab = 'chamada';
let dataSel = ''; // '' = hoje
let repoFiltro = 'abertos', repoQ = '';
let freqTurmaId = '', freqDias = 30;
let riscoLimite = 14, riscoFiltro = 'todos';
const bound = new WeakSet();
let chamadaAberta = false;
let chamadaFechouEm = 0;
const salvando = new Set();

nav.register('chamada', (p = {}) => abrirChamada(p.turmaId, p.data));

// ---------------------------------------------------------------- helpers
const dataLonga = (d) => `${DIAS[dow(d)]}, ${fmtDate(d)}`;
const diaTxt = (d) => {
  const h = today();
  if (d === h) return 'hoje';
  if (d === addDays(h, 1)) return 'amanhã';
  if (d === addDays(h, -1)) return 'ontem';
  return `${DIAS[dow(d)].toLowerCase()} (${fmtDM(d)})`;
};
const profNome = (id) => S.get('professores', id)?.nome || 'Sem professor';
const quadraNome = (id) => (S.config().quadras || []).find((q) => q.id === id)?.nome || 'Sem quadra';
const isCancel = (d) => !!d && String(d.status || '').startsWith('cancelada');
const horario = (t) => `${t.inicio || '--:--'}–${t.fim || '--:--'}`;
const turmasDoDia = (data) => S.all('turmas')
  .filter((t) => t.ativa !== false && (t.dias || []).includes(dow(data)))
  .sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)) || byName(a, b));
const validadeCredito = (base) => addDays(base, Number(S.config().reposicaoValidadeDias) || 30);
const creditoCancelId = (turmaId, data) => `cr_${turmaId}_${data}`;
const creditoJustId = (turmaId, data) => `cj_${turmaId}_${data}`;
const ORIGEM_CRED = { chuva: 'Aula cancelada por chuva', cancelamento: 'Aula cancelada', 'falta-justificada': 'Falta justificada', manual: 'Lançamento manual' };
// presenças confiáveis para cálculo de risco (sem datas futuras)
const presencasPassadas = () => { const h = today(); return S.all('presencas').filter((p) => p.data && p.data <= h); };

function listaRisco(limite) {
  const hoje = today();
  const pres = presencasPassadas();
  const planos = S.all('planos');
  const out = [];
  for (const a of S.all('alunos')) {
    const r = R.riscoEvasao(a, pres, hoje, limite);
    if (r) out.push({ a, dias: r.dias, ultima: r.ultima, valor: R.valorMensalAluno(a, planos) });
  }
  return out.sort((x, y) => y.dias - x.dias || byName(x.a, y.a));
}
const contarRisco = (limite = 14) => { try { return listaRisco(limite).length; } catch { return 0; } };

// edita a lista de créditos de um aluno (uma gravação só)
async function editarCreditos(alunoId, fn) {
  const a = S.get('alunos', alunoId);
  if (!a) return false;
  const antes = JSON.stringify(a.creditos || []);
  const novos = fn(S.clone(a.creditos || []));
  if (JSON.stringify(novos) === antes) return false;
  await S.save('alunos', { ...S.clone(a), creditos: novos });
  return true;
}
async function liberarCredito(alunoId, turmaId, data) {
  return editarCreditos(alunoId, (cs) => cs.map((c) => {
    if (c.usadoEm === data && c.usadoTurmaId === turmaId) { const { usadoEm, usadoTurmaId, ...resto } = c; return resto; }
    return c;
  }));
}

// ---------------------------------------------------------------- estilos
export const css = `
.pres-wrap .btn { min-height: 38px; }
.pres-date { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 14px; }
.pres-date input[type=date] { width: auto; min-height: 44px; font-weight: 600; }
.pres-date .btn { min-height: 44px; min-width: 44px; }
.pres-dlabel { font: 600 20px var(--f-display); flex: 1; min-width: 160px; }
.pres-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 12px; }
.pres-card { text-align: left; background: var(--surface); border: 1px solid var(--line); border-left: 5px solid var(--sun); border-radius: var(--r); padding: 14px; box-shadow: var(--shadow); cursor: pointer; display: flex; flex-direction: column; gap: 5px; font: inherit; color: inherit; min-height: 104px; width: 100%; }
.pres-card:hover { background: var(--surface-2); }
.pres-card.done { border-left-color: var(--brand); }
.pres-card.canc { border-left-color: var(--muted); }
.pres-card.fut { border-left-color: var(--info); }
.pres-hora { font: 600 24px/1.1 var(--f-display); font-variant-numeric: tabular-nums; }
.pres-card b { font-weight: 600; font-size: 16px; }
.pres-back .modal-b { flex: 1; min-height: 0; }
.pres-back .modal-f .btn { min-height: 46px; }
.pres-back .modal-f .btn-primary { flex: 1 1 160px; }
.pres-sum { position: sticky; top: -6px; z-index: 3; background: var(--surface); padding: 8px 0 10px; display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
.pres-count { font-size: 14px; color: var(--ink-2); }
.pres-count b { font-size: 17px; color: var(--ink); }
.pres-row { padding: 10px 0; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
.pres-row:last-child { border-bottom: 0; }
.pres-who { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-width: 0; }
.pres-who b { font-weight: 600; font-size: 16px; }
.pres-ic { display: inline-grid; place-items: center; width: 20px; height: 20px; color: var(--muted); }
.pres-ic-warn { color: var(--warn); }
.pres-ic-ok { color: var(--ok); }
.pres-ic-sun { color: var(--warn); }
.pres-btns { display: grid; grid-template-columns: 1fr 1fr 1fr 38px; gap: 6px; align-items: stretch; }
.pres-btns.two { grid-template-columns: 1fr 1fr; }
.pres-b { min-height: 46px; border: 1.5px solid var(--line-2); background: var(--surface); color: var(--ink); border-radius: 10px; font: 600 15px var(--f-body); cursor: pointer; padding: 4px 6px; line-height: 1.15; }
.pres-b:hover { background: var(--surface-2); }
.pres-b.on.p, .pres-b.on.ok { background: var(--brand); border-color: var(--brand); color: var(--brand-ink); }
.pres-b.on.f { background: var(--danger); border-color: var(--danger); color: var(--bg); }
.pres-b.on.j { background: var(--info); border-color: var(--info); color: var(--bg); }
.pres-x { border: 0; background: none; color: var(--muted); cursor: pointer; border-radius: 8px; font-size: 18px; }
.pres-x:hover { background: var(--surface-2); color: var(--ink); }
.pres-h { font: 600 15px var(--f-display); letter-spacing: .08em; text-transform: uppercase; color: var(--brand-2); margin: 18px 0 4px; }
:root[data-theme="dark"] .pres-h { color: var(--brand); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .pres-h { color: var(--brand); } }
.pres-legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12.5px; color: var(--muted); margin-top: 12px; align-items: center; }
.pres-legend span { display: inline-flex; gap: 4px; align-items: center; }
.pres-pick { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: none; border: 0; border-bottom: 1px solid var(--line); padding: 10px 4px; cursor: pointer; font: inherit; color: inherit; min-height: 52px; }
.pres-pick:hover { background: var(--surface-2); }
.pres-li { flex-wrap: wrap; }
.pres-li .pres-a { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.pres-sent { opacity: .6; }
.pres-chart { max-width: 100%; display: block; }
.pres-chk { display: flex; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); min-height: 44px; }
.pres-chk input { width: 20px; height: 20px; accent-color: var(--brand); flex: none; }
.pres-chk.dis { opacity: .55; }
@media (max-width: 640px) {
  .pres-back { padding: 0 !important; }
  .pres-back .modal { max-width: none; height: 100dvh; max-height: 100dvh; border-radius: 0; }
  .pres-back .modal-f { border-radius: 0; }
  .pres-back .modal-b { padding: 4px 14px 14px; }
  .pres-b { font-size: 14.5px; }
}
`;

// ---------------------------------------------------------------- regras de cancelamento
function textoMotivo(doc) {
  if (doc?.status === 'cancelada-chuva') return 'por causa da chuva';
  return doc?.motivo ? `(${doc.motivo})` : '';
}
const rotuloMotivo = (doc) => (doc.status === 'cancelada-chuva' ? 'Chuva' : doc.status === 'feriado' ? 'Feriado' : (doc.motivo || doc.obs || 'Outro motivo'));

async function limparEfeitosChamada(ex) {
  for (const id of ex.reposicoes || []) await liberarCredito(id, ex.turmaId, ex.data);
  const cid = creditoJustId(ex.turmaId, ex.data);
  for (const a of S.all('alunos')) {
    if ((a.creditos || []).some((c) => c.id === cid && !c.usadoEm)) await editarCreditos(a.id, (cs) => cs.filter((c) => !(c.id === cid && !c.usadoEm)));
  }
}

/** Cancela aulas (uma por turma/data). Não duplica: aula já cancelada é ignorada e o crédito tem id fixo. */
async function cancelarAulas(items, { tipo, motivo = '', credito = true, forcar = false }) {
  const hoje = today();
  const res = { canceladas: [], puladas: [], creditos: 0 };
  const porAluno = new Map();
  for (const { turma, data } of items) {
    const id = R.presencaId(turma.id, data);
    const ex = S.get('presencas', id);
    if (isCancel(ex)) { res.puladas.push({ turma, data, motivo: 'já estava cancelada' }); continue; }
    if (ex && ex.status === 'realizada' && ((ex.presentes || []).length || (ex.faltas || []).length)) {
      if (!forcar) { res.puladas.push({ turma, data, motivo: 'já tem chamada' }); continue; }
      await limparEfeitosChamada(ex);
    }
    const txt = tipo === 'chuva' ? 'Chuva' : String(motivo || '').trim();
    await S.save('presencas', {
      id, turmaId: turma.id, data, professorId: turma.professorId || '', status: tipo === 'chuva' ? 'cancelada-chuva' : 'cancelada-outro',
      presentes: [], faltas: [], reposicoes: [], obs: txt, motivo: txt, gerouCredito: !!credito,
    });
    if (credito) {
      const base = data > hoje ? data : hoje;
      for (const a of R.alunosDaTurma(turma, S.all('alunos'))) {
        if (a.status !== 'ativo') continue;
        if (!porAluno.has(a.id)) porAluno.set(a.id, []);
        porAluno.get(a.id).push({ id: creditoCancelId(turma.id, data), origem: tipo === 'chuva' ? 'chuva' : 'cancelamento', geradoEm: hoje, validoAte: validadeCredito(base), turmaOrigemId: turma.id, aulaData: data });
      }
    }
    res.canceladas.push({ turma, data });
  }
  for (const [alunoId, novos] of porAluno) {
    const a = S.get('alunos', alunoId);
    if (!a) continue;
    const tem = new Set((a.creditos || []).map((c) => c.id));
    const add = novos.filter((c) => !tem.has(c.id));
    if (!add.length) continue;
    await S.save('alunos', { ...S.clone(a), creditos: [...(a.creditos || []), ...add] });
    res.creditos += add.length;
  }
  return res;
}

async function desfazerCancelamento(turmaId, data) {
  const id = R.presencaId(turmaId, data);
  const cid = creditoCancelId(turmaId, data);
  let removidos = 0, mantidos = 0;
  for (const a of S.all('alunos')) {
    const c = (a.creditos || []).find((x) => x.id === cid);
    if (!c) continue;
    if (c.usadoEm) { mantidos++; continue; }
    await editarCreditos(a.id, (cs) => cs.filter((x) => x.id !== cid));
    removidos++;
  }
  await S.remove('presencas', id);
  return { removidos, mantidos };
}

async function fluxoDesfazer(turmaId, data) {
  const turma = S.get('turmas', turmaId);
  const cid = creditoCancelId(turmaId, data);
  let usados = 0, livres = 0;
  for (const a of S.all('alunos')) { const c = (a.creditos || []).find((x) => x.id === cid); if (c) { if (c.usadoEm) usados++; else livres++; } }
  const msg = `A aula de ${turma?.nome || 'turma'} em ${fmtDate(data)} volta a ficar pendente. ${livres} crédito(s) de reposição ainda não usados serão removidos${usados ? ` e ${usados} já usado(s) será(ão) mantido(s)` : ''}.`;
  const ok = await confirmBox({ title: 'Desfazer cancelamento?', message: msg, confirmLabel: 'Desfazer cancelamento', danger: true });
  if (!ok) return false;
  try {
    const r = await desfazerCancelamento(turmaId, data);
    toast(`Cancelamento desfeito. ${r.removidos} crédito(s) removido(s).`);
    return true;
  } catch (e) { console.error(e); toast(e?.message || 'Não foi possível desfazer', 'danger'); return false; }
}

// ---------------------------------------------------------------- mensagens de WhatsApp
const TPL_CANCEL = 'Oi, {nome}! Aqui é da {arena}. A aula de {dia} ({turma}, {horario}) foi cancelada {motivo}.{reposicao} Qualquer dúvida, é só responder esta mensagem.';
const TPL_RETENCAO = 'Oi, {nome}! Aqui é da {arena}. {sentimos} nas aulas. Está tudo bem? Se precisar de outro horário, trocar de turma ou conversar sobre qualquer coisa, é só responder esta mensagem. Vai ser um prazer te ver de volta na areia!';
const tpl = (key, padrao) => S.config().templates?.[key] || padrao;

function msgCancelamento(a, turma, data, doc) {
  const cfg = S.config();
  const pg = R.pagador(a);
  const cred = (a.creditos || []).find((c) => c.id === creditoCancelId(turma.id, data));
  const ganhou = R.menorDeIdade(a) ? `${R.primeiroNome(a.nome)} ganhou` : 'Você ganhou';
  return R.renderTemplate(tpl('aulaCancelada', TPL_CANCEL), {
    nome: R.primeiroNome(pg.nome), aluno: R.primeiroNome(a.nome), arena: cfg.arena, dia: diaTxt(data), turma: turma.nome, horario: turma.inicio || '',
    motivo: textoMotivo(doc), reposicao: cred ? ` ${ganhou} uma reposição válida até ${fmtDate(cred.validoAte)}.` : '',
  });
}
function msgExperimentalCancelada(e, turma, data, doc) {
  const cfg = S.config();
  return `Oi, ${R.primeiroNome(e.nome)}! Aqui é da ${cfg.arena}. A aula experimental de ${diaTxt(data)} (${e.horario || turma.inicio || ''}) foi cancelada ${textoMotivo(doc)}. Podemos remarcar para outro dia? É só responder esta mensagem.`.replace(' .', '.');
}
function msgRetencao(a, dias) {
  const cfg = S.config();
  const pg = R.pagador(a);
  const sentimos = R.menorDeIdade(a) ? `Sentimos a falta do ${R.primeiroNome(a.nome)}` : 'Sentimos a sua falta';
  return R.renderTemplate(tpl('retencao', TPL_RETENCAO), { nome: R.primeiroNome(pg.nome), aluno: R.primeiroNome(a.nome), arena: cfg.arena, dias: String(dias ?? ''), sentimos });
}

function destinatariosCancelamento(turma, data) {
  const doc = S.get('presencas', R.presencaId(turma.id, data));
  const out = [];
  for (const a of R.alunosDaTurma(turma, S.all('alunos'))) {
    if (a.status !== 'ativo') continue;
    const pg = R.pagador(a);
    out.push({ key: `a_${a.id}`, nome: a.nome, para: pg.nome, tel: pg.telefone, resp: pg.responsavel, msg: msgCancelamento(a, turma, data, doc), extra: (a.creditos || []).find((c) => c.id === creditoCancelId(turma.id, data)) ? 'reposição' : '' });
  }
  for (const e of S.all('aulasExperimentais')) {
    if (e.turmaId !== turma.id || e.data !== data || e.status !== 'agendada') continue;
    out.push({ key: `e_${e.id}`, nome: e.nome, para: e.nome, tel: e.telefone, resp: false, msg: msgExperimentalCancelada(e, turma, data, doc), extra: 'experimental' });
  }
  return out;
}

/** Lista de mensagens (uma por pessoa, nunca em grupo) para a recepção enviar uma a uma. */
function abrirAvisos(pares, titulo = 'Avisar alunos') {
  const grupos = [];
  for (const { turmaId, data } of pares) {
    const turma = S.get('turmas', turmaId);
    if (!turma) continue;
    grupos.push({ turma, data, itens: destinatariosCancelamento(turma, data) });
  }
  const total = sum(grupos, (g) => g.itens.length);
  const enviados = new Set();
  const corpo = () => `<div class="pres-wrap stack-sm">
    <div class="alert alert-info">${icon('info', 18)}<span>Envie uma mensagem para cada pessoa, no WhatsApp individual. Evite grupos: o aviso é pessoal e cada um vê só o que é seu.</span></div>
    <div class="small muted" id="pres-av-prog">${enviados.size} de ${total} avisos abertos</div>
    ${grupos.length ? grupos.map((g, gi) => `<div><h3 class="pres-h" style="margin-top:12px">${esc(g.turma.nome)} · ${esc(dataLonga(g.data))}</h3>
      ${g.itens.length ? g.itens.map((it, ii) => {
    const href = waLink(it.tel, it.msg);
    const k = `${gi}_${ii}`;
    return `<div class="li pres-li${enviados.has(k) ? ' pres-sent' : ''}" style="padding-left:0;padding-right:0">
        <div class="grow"><b>${esc(it.nome)}</b>${it.resp ? ` <span class="muted small">(falar com ${esc(it.para)})</span>` : ''}<div class="small muted">${it.extra ? esc(it.extra === 'reposição' ? 'ganhou 1 reposição' : it.extra) : 'sem crédito gerado'}${it.tel ? ' · ' + esc(fmtPhone(it.tel)) : ''}</div></div>
        <div class="pres-a">${enviados.has(k) ? pill('Aberto', 'ok') : ''}${href ? `<a class="btn btn-primary btn-sm" data-k="${k}" href="${esc(href)}" target="_blank" rel="noopener">${icon('whats', 14)}<span>Enviar</span></a>` : '<span class="muted small">sem telefone</span>'}</div></div>`;
  }).join('') : '<p class="muted small">Nenhum aluno ativo nesta turma.</p>'}</div>`).join('') : '<p class="muted">Nada para avisar.</p>'}
    <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-pres-tpl>Editar texto do aviso</button></div></div>`;
  modal({
    title: titulo, subtitle: total ? `${total} ${total === 1 ? 'pessoa' : 'pessoas'} para avisar` : '', size: 'md', body: corpo(),
    actions: [{ label: 'Concluir', kind: 'primary' }],
    onOpen: (el) => {
      el.addEventListener('click', (ev) => {
        const a = ev.target.closest('a[data-k]');
        if (a) {
          enviados.add(a.dataset.k);
          const li = a.closest('.li');
          li.classList.add('pres-sent');
          const pa = li.querySelector('.pres-a');
          if (pa && !pa.querySelector('.pill')) pa.insertAdjacentHTML('afterbegin', pill('Aberto', 'ok'));
          const prog = el.querySelector('#pres-av-prog');
          if (prog) prog.textContent = `${enviados.size} de ${total} avisos abertos`;
        }
        if (ev.target.closest('[data-pres-tpl]')) editarTemplate('aulaCancelada', TPL_CANCEL, 'Texto do aviso de aula cancelada', ['nome', 'aluno', 'arena', 'dia', 'turma', 'horario', 'motivo', 'reposicao']);
      });
    },
  });
}

function editarTemplate(chave, padrao, titulo, vars) {
  formModal({
    title: titulo, size: 'md', cols: 1, submitLabel: 'Salvar texto',
    fields: [{ name: 'texto', label: 'Mensagem', type: 'textarea', rows: 7, required: true, hint: `Você pode usar: ${vars.map((v) => `{${v}}`).join(' ')}. Elas são trocadas automaticamente em cada mensagem.` }],
    values: { texto: tpl(chave, padrao) },
    extraActions: [{ label: 'Restaurar padrão', kind: 'ghost', onClick: async (close) => { const c = S.config(); const t = { ...c.templates }; delete t[chave]; await S.saveConfig({ ...c, templates: t }); toast('Texto padrão restaurado'); } }],
    onSave: async (v) => { const c = S.config(); await S.saveConfig({ ...c, templates: { ...c.templates, [chave]: v.texto } }); toast('Texto salvo'); },
  });
}

// ---------------------------------------------------------------- CHAMADA
const ind = (ic, tip, kind) => `<span class="pres-ic pres-ic-${kind}" title="${esc(tip)}" aria-label="${esc(tip)}" role="img">${icon(ic, 14)}</span>`;
function indicadores(a, data, mens) {
  if (!a) return '';
  const out = [];
  const at = R.atestadoStatus(a, today());
  if (at === 'vencido' || at === 'ausente') out.push(ind('file', at === 'vencido' ? 'Atestado vencido' : 'Sem atestado', 'warn'));
  const fin = R.situacaoFinanceira(a, mens);
  if (fin.nivel === 'atraso' || fin.nivel === 'bloqueio') out.push(ind('cash', 'Mensalidade pendente (avise a recepção)', 'muted'));
  const n = R.creditosValidos(a, data).length;
  if (n) out.push(ind('swap', `${n} crédito${n > 1 ? 's' : ''} de reposição`, 'ok'));
  if (a.nascimento && String(a.nascimento).slice(5) === data.slice(5)) out.push(ind('star', 'Aniversário neste dia', 'sun'));
  return out.join('');
}

function botoesMarca(id, mk, nome) {
  const b = (v, cls, label, aria) => `<button type="button" class="pres-b ${cls}${mk === v ? ' on' : ''}" data-act="pres-mk" data-id="${esc(id)}" data-v="${v}" aria-pressed="${mk === v}" aria-label="${esc(aria + ' — ' + nome)}">${label}</button>`;
  return `${b('p', 'p', 'Presente', 'Presente')}${b('f', 'f', 'Faltou', 'Faltou')}${b('j', 'j', 'Justificada', 'Falta justificada')}<button type="button" class="pres-x" data-act="pres-clr" data-id="${esc(id)}" title="Limpar marcação" aria-label="Limpar marcação de ${esc(nome)}" style="${mk ? '' : 'visibility:hidden'}">${icon('x', 16)}</button>`;
}

function linhaAluno(st, id, mens) {
  const a = S.get('alunos', id);
  const nome = a?.nome || 'Aluno removido';
  const tags = [];
  if (a?.status === 'experimental') tags.push(pill('Experimental', 'info'));
  if (st.extras.has(id)) tags.push(pill(a && !['ativo', 'experimental'].includes(a.status) ? R.statusAlunoLabel(a.status) : a ? 'Saiu da turma' : 'Removido', 'muted'));
  return `<div class="pres-row" data-row="${esc(id)}">
    <div class="pres-who">${avatar(nome, 34)}<b>${esc(nome)}</b>${indicadores(a, st.data, mens)}${tags.join('')}</div>
    <div class="pres-btns" role="group" aria-label="Marcação de ${esc(nome)}">${botoesMarca(id, st.marks[id] || '', nome)}</div></div>`;
}

function contagem(st) {
  const ms = st.members;
  const p = ms.filter((id) => st.marks[id] === 'p').length + st.repos.length;
  const f = ms.filter((id) => st.marks[id] === 'f').length;
  const j = ms.filter((id) => st.marks[id] === 'j').length;
  const sem = ms.filter((id) => !st.marks[id]).length;
  return { p, f, j, sem };
}
const contagemHTML = (st) => {
  const c = contagem(st);
  return `<span class="pres-count"><b>${c.p}</b> presentes · <b>${c.f + c.j}</b> faltas${c.j ? ` (${c.j} justif.)` : ''} · <b>${c.sem}</b> sem marcação</span>`;
};

function chamadaHTML(st, turma) {
  const hoje = today();
  const mens = S.all('mensalidades');
  const avisos = [];
  if (st.data > hoje) avisos.push(`<div class="alert alert-warn">${icon('alert', 18)}<span>Esta aula é em <b>${esc(dataLonga(st.data))}</b> e ainda não aconteceu. Confira a data antes de salvar.</span></div>`);
  if (!(turma.dias || []).includes(dow(st.data))) avisos.push(`<div class="alert alert-info">${icon('info', 18)}<span>Esta turma não costuma ter aula neste dia da semana (${esc(DIAS[dow(st.data)])}). Use para aula extra ou reposição coletiva.</span></div>`);
  if (st.existing) avisos.push(`<div class="alert alert-ok">${icon('check', 18)}<span>Chamada já registrada. Você está editando; ao salvar, os dados são atualizados.</span></div>`);

  const lista = st.members.length
    ? st.members.map((id) => linhaAluno(st, id, mens)).join('')
    : empty('Turma sem alunos', 'Ainda não há alunos nesta turma. Você pode registrar uma reposição ou experimental abaixo.', `<button type="button" class="btn btn-ghost" data-act="pres-turma">${icon('users', 16)}<span>Ver turma</span></button>`);

  const reps = st.repos.map((r) => {
    const a = S.get('alunos', r.alunoId);
    const nome = a?.nome || 'Aluno removido';
    return `<div class="pres-row"><div class="pres-who">${avatar(nome, 34)}<b>${esc(nome)}</b>${pill('Reposição', 'brand')}${r.creditoId ? pill('Usa 1 crédito', 'ok') : pill('Sem crédito', 'warn')}
      <button type="button" class="btn btn-ghost btn-sm" style="margin-left:auto" data-act="pres-rm-rep" data-id="${esc(r.alunoId)}" aria-label="Remover reposição de ${esc(nome)}">${icon('x', 14)}<span>Remover</span></button></div></div>`;
  }).join('');

  const exps = st.expList.map((e) => {
    const v = st.exp[e.id];
    const b = (val, label) => `<button type="button" class="pres-b ok${v === val ? ' on' : ''}${val === 'faltou' ? ' f' : ''}" data-act="pres-exp" data-id="${esc(e.id)}" data-v="${val}" aria-pressed="${v === val}">${label}</button>`;
    return `<div class="pres-row"><div class="pres-who">${avatar(e.nome, 34)}<b>${esc(e.nome)}</b>${pill('Experimental', 'info')}${e.telefone ? `<span class="muted small">${esc(fmtPhone(e.telefone))}</span>` : ''}</div>
      <div class="pres-btns two">${b('compareceu', 'Compareceu')}${b('faltou', 'Faltou')}</div></div>`;
  }).join('');

  return `${avisos.join('')}
    ${st.members.length ? `<div class="pres-sum"><span id="pres-cont">${contagemHTML(st)}</span><button type="button" class="btn btn-soft" data-act="pres-todos">${icon('check', 16)}<span>Marcar todos presentes</span></button></div>` : `<div class="pres-sum"><span id="pres-cont">${contagemHTML(st)}</span></div>`}
    <div id="pres-lista">${lista}</div>
    <h3 class="pres-h">Reposição (aluno de outra turma)</h3>
    ${reps || '<p class="muted small" style="margin-bottom:6px">Nenhum aluno em reposição nesta aula.</p>'}
    <button type="button" class="btn btn-ghost" data-act="pres-add-rep" style="margin-top:6px">${icon('plus', 16)}<span>Adicionar aluno em reposição</span></button>
    ${st.expList.length ? `<h3 class="pres-h">Aulas experimentais</h3>${exps}` : ''}
    <h3 class="pres-h">Observação e crédito</h3>
    <div class="field"><label for="pres-obs">Observação da aula</label><textarea id="pres-obs" rows="2" placeholder="Ex.: chuva fraca, treino de saque">${esc(st.obs)}</textarea></div>
    <label class="check" style="margin-top:10px"><input type="checkbox" id="pres-cj"${st.gerarCred ? ' checked' : ''}><span>Gerar crédito de reposição por falta justificada</span></label>
    <div class="pres-legend" aria-label="Legenda dos ícones"><span>${ind('file', 'Atestado vencido ou ausente', 'warn')} atestado</span><span>${ind('cash', 'Mensalidade pendente', 'muted')} mensalidade</span><span>${ind('swap', 'Crédito de reposição', 'ok')} crédito</span><span>${ind('star', 'Aniversário', 'sun')} aniversário</span></div>`;
}

function abrirPickerReposicao(st, turma, onAdd) {
  const lista = (q) => {
    const nq = norm(q);
    const turmas = S.all('turmas');
    const base = S.all('alunos').filter((a) => a.status === 'ativo' && !(a.turmaIds || []).includes(turma.id) && !st.repos.some((r) => r.alunoId === a.id) && !st.marks[a.id]);
    const f = base.filter((a) => !nq || norm(a.nome).includes(nq))
      .map((a) => ({ a, n: R.creditosValidos(a, st.data).length }))
      .sort((x, y) => (y.n > 0) - (x.n > 0) || byName(x.a, y.a));
    if (!f.length) return '<p class="muted small" style="padding:14px 4px">Nenhum aluno encontrado.</p>';
    return f.slice(0, 40).map(({ a, n }) => `<button type="button" class="pres-pick" data-act="pres-pick" data-id="${esc(a.id)}">${avatar(a.nome, 34)}<span class="grow"><b>${esc(a.nome)}</b><br><span class="small muted">${esc((a.turmaIds || []).map((id) => turmas.find((t) => t.id === id)?.nome).filter(Boolean).join(', ') || 'Sem turma')}</span></span>${n ? pill(`${n} crédito${n > 1 ? 's' : ''}`, 'ok') : pill('Sem crédito', 'muted')}</button>`).join('') + (f.length > 40 ? `<p class="muted small" style="padding:10px 4px">Mostrando 40 de ${f.length}. Digite o nome para filtrar.</p>` : '');
  };
  const m = modal({
    title: 'Aluno em reposição', subtitle: 'Escolha um aluno de outra turma', size: 'md', actions: [{ label: 'Fechar', kind: 'ghost' }],
    body: `<div class="pres-wrap"><div class="field"><label for="pres-pq">Buscar aluno</label><input id="pres-pq" type="text" autocomplete="off" placeholder="Digite o nome"></div><div id="pres-pres" style="margin-top:8px">${lista('')}</div></div>`,
    onOpen: (el, close) => {
      const res = el.querySelector('#pres-pres');
      el.querySelector('#pres-pq').addEventListener('input', debounce((e) => { res.innerHTML = lista(e.target.value); }, 100));
      on(el, 'click', '[data-act="pres-pick"]', async (ev, b) => {
        const a = S.get('alunos', b.dataset.id);
        if (!a || st.repos.some((r) => r.alunoId === a.id)) return;
        const cs = R.creditosValidos(a, st.data).sort((x, y) => String(x.validoAte || '9999').localeCompare(String(y.validoAte || '9999')));
        if (cs.length) {
          st.repos.push({ alunoId: a.id, creditoId: cs[0].id });
          close(); onAdd(); toast(`${a.nome} entrou em reposição. O crédito será usado ao salvar.`);
          return;
        }
        const ok = await confirmBox({ title: 'Aluno sem crédito', message: `${a.nome} não tem crédito de reposição válido. Deseja confirmar a reposição mesmo assim?`, confirmLabel: 'Confirmar reposição' });
        if (!ok || st.repos.some((r) => r.alunoId === a.id)) return;
        st.repos.push({ alunoId: a.id, creditoId: '' });
        close(); onAdd(); toast(`${a.nome} entrou em reposição sem crédito.`, 'warn');
      });
    },
  });
  return m;
}

async function salvarChamada(st, turma) {
  const id = R.presencaId(st.turmaId, st.data);
  if (salvando.has(id)) return false;
  salvando.add(id);
  try {
    const presentes = [...new Set([...st.members.filter((x) => st.marks[x] === 'p'), ...st.repos.map((r) => r.alunoId)])];
    const faltas = st.members.filter((x) => st.marks[x] === 'f' || st.marks[x] === 'j').map((x) => ({ alunoId: x, justificada: st.marks[x] === 'j' }));
    const expMud = st.expList.filter((e) => st.exp[e.id] && st.exp[e.id] !== e.status);
    if (!presentes.length && !faltas.length && !expMud.length) { toast('Marque pelo menos um aluno antes de salvar.', 'warn'); return false; }
    if (st.data > today()) {
      const ok = await confirmBox({ title: 'Aula ainda não aconteceu', message: `A data ${fmtDate(st.data)} é futura. Salvar a chamada mesmo assim?`, confirmLabel: 'Salvar mesmo assim' });
      if (!ok) return false;
    }
    const hoje = today();
    const ex = S.get('presencas', id);
    const prevRepos = ex?.reposicoes || [];

    // reposições: devolve crédito de quem saiu, consome crédito de quem entrou
    for (const alunoId of prevRepos) if (!st.repos.some((r) => r.alunoId === alunoId)) await liberarCredito(alunoId, st.turmaId, st.data);
    let semCreditoAgora = 0;
    for (const r of st.repos) {
      if (!r.creditoId) continue;
      const a = S.get('alunos', r.alunoId);
      const c = (a?.creditos || []).find((x) => x.id === r.creditoId);
      if (c && c.usadoEm === st.data && c.usadoTurmaId === st.turmaId) continue;
      if (!c || c.usadoEm) { semCreditoAgora++; continue; }
      await editarCreditos(r.alunoId, (cs) => cs.map((x) => (x.id === r.creditoId ? { ...x, usadoEm: st.data, usadoTurmaId: st.turmaId } : x)));
    }

    // créditos por falta justificada (só se o professor ligou a opção)
    const cj = creditoJustId(st.turmaId, st.data);
    const querCred = new Set(st.gerarCred ? faltas.filter((f) => f.justificada).map((f) => f.alunoId) : []);
    for (const a of S.all('alunos')) {
      const tem = (a.creditos || []).some((c) => c.id === cj);
      if (querCred.has(a.id) && !tem && a.status === 'ativo') {
        await editarCreditos(a.id, (cs) => [...cs, { id: cj, origem: 'falta-justificada', geradoEm: hoje, validoAte: validadeCredito(st.data > hoje ? st.data : hoje), turmaOrigemId: st.turmaId, aulaData: st.data }]);
      } else if (!querCred.has(a.id) && tem) {
        await editarCreditos(a.id, (cs) => cs.filter((c) => !(c.id === cj && !c.usadoEm)));
      }
    }

    const doc = {
      ...(ex && !isCancel(ex) ? S.clone(ex) : {}),
      id, turmaId: st.turmaId, data: st.data, professorId: ex?.professorId || turma.professorId || '', status: 'realizada',
      presentes, faltas, reposicoes: st.repos.map((r) => r.alunoId), obs: (st.obs || '').trim(), geraCreditoJustificada: !!st.gerarCred,
    };
    await S.save('presencas', doc);
    for (const e of expMud) await S.patch('aulasExperimentais', e.id, { status: st.exp[e.id] });

    const sem = st.members.filter((x) => !st.marks[x]).length;
    toast(`Chamada salva: ${presentes.length} presente${presentes.length === 1 ? '' : 's'}, ${faltas.length} falta${faltas.length === 1 ? '' : 's'}.${sem ? ` ${sem} sem marcação.` : ''}`, sem ? 'warn' : 'ok', 4200);
    if (semCreditoAgora) toast('Um crédito de reposição não estava mais disponível; a reposição foi salva sem crédito.', 'warn', 5000);
    return true;
  } catch (e) {
    console.error(e);
    toast(e?.message || 'Não foi possível salvar a chamada. Tente de novo.', 'danger');
    return false;
  } finally { salvando.delete(id); }
}

function abrirChamada(turmaId, data, reabrir = false) {
  const turma = S.get('turmas', turmaId);
  if (!turma) { toast('Turma não encontrada.', 'warn'); return null; }
  if (chamadaAberta || (!reabrir && Date.now() - chamadaFechouEm < 700)) return null; // evita reabrir com toque duplo (o 2º toque cairia no cartão por trás)
  data = data || today();
  const ex = S.get('presencas', R.presencaId(turmaId, data));
  const cancelada = isCancel(ex);
  const alunos = S.all('alunos');
  const membros = R.alunosDaTurma(turma, alunos).sort(byName).map((a) => a.id);
  const extras = new Set();
  const marks = {};
  const repos = [];
  if (ex && !cancelada) {
    const rep = new Set(ex.reposicoes || []);
    for (const id of ex.presentes || []) { if (rep.has(id)) continue; marks[id] = 'p'; if (!membros.includes(id)) { membros.push(id); extras.add(id); } }
    for (const f of ex.faltas || []) { marks[f.alunoId] = f.justificada ? 'j' : 'f'; if (!membros.includes(f.alunoId)) { membros.push(f.alunoId); extras.add(f.alunoId); } }
    for (const id of ex.reposicoes || []) {
      const c = (S.get('alunos', id)?.creditos || []).find((x) => x.usadoEm === data && x.usadoTurmaId === turmaId);
      repos.push({ alunoId: id, creditoId: c?.id || '' });
    }
  }
  const expList = S.all('aulasExperimentais').filter((e) => e.turmaId === turmaId && e.data === data && ['agendada', 'compareceu', 'faltou'].includes(e.status)).sort(byName);
  const st = {
    turmaId, data, existing: !!ex && !cancelada, members: membros, extras, marks, repos, expList,
    exp: Object.fromEntries(expList.map((e) => [e.id, e.status === 'agendada' ? '' : e.status])),
    obs: ex?.obs && !cancelada ? ex.obs : '', gerarCred: !!ex?.geraCreditoJustificada || (!ex && !!S.config().faltaJustificadaGeraCredito),
  };
  chamadaAberta = true;
  let el, fechar;
  const bodyEl = () => el.querySelector('.pres-body');
  const paint = () => {
    const sc = el.querySelector('.modal-b').scrollTop;
    bodyEl().innerHTML = cancelada ? canceladaHTML() : chamadaHTML(st, turma);
    el.querySelector('.modal-b').scrollTop = sc;
  };
  const canceladaHTML = () => `<div class="stack-sm pres-wrap"><div class="alert alert-warn">${icon('rain', 18)}<span><b>Aula cancelada</b> (${esc(rotuloMotivo(ex))}). Para fazer a chamada, desfaça o cancelamento.</span></div>
    <div class="row"><button type="button" class="btn btn-ghost" data-act="pres-avisar">${icon('whats', 16)}<span>Avisar alunos</span></button><button type="button" class="btn btn-danger" data-act="pres-desfazer">${icon('refresh', 16)}<span>Desfazer cancelamento</span></button></div></div>`;
  const refreshRow = (id) => {
    const row = el.querySelector(`[data-row="${CSS.escape(id)}"]`);
    if (!row) return;
    const nome = S.get('alunos', id)?.nome || 'Aluno removido';
    row.querySelector('.pres-btns').innerHTML = botoesMarca(id, st.marks[id] || '', nome);
    el.querySelector('#pres-cont').innerHTML = contagemHTML(st);
  };

  const actions = cancelada ? [{ label: 'Fechar', kind: 'ghost' }] : [
    { label: 'Cancelar aula', kind: 'ghost', onClick: () => { cancelarDaChamada(); return false; } },
    { label: st.existing ? 'Salvar alterações' : 'Salvar chamada', kind: 'primary', onClick: async () => (await salvarChamada(st, turma)) },
  ];
  const cancelarDaChamada = () => {
    formModal({
      title: 'Cancelar esta aula?', subtitle: `${turma.nome} · ${dataLonga(data)}`, cols: 1, submitLabel: 'Cancelar aula',
      fields: [
        { name: 'tipo', label: 'Motivo', type: 'select', options: [{ v: 'chuva', l: 'Chuva' }, { v: 'outro', l: 'Outro motivo' }] },
        { name: 'motivo', label: 'Descreva o motivo (obrigatório se não for chuva)', type: 'text', placeholder: 'Ex.: professor doente' },
        { name: 'credito', label: 'Dar 1 crédito de reposição para cada aluno da turma', type: 'checkbox' },
      ],
      values: { tipo: 'chuva', credito: true },
      onSave: async (v, close) => {
        if (v.tipo === 'outro' && !v.motivo) { toast('Descreva o motivo do cancelamento.', 'warn'); return false; }
        const forcar = !!ex && ex.status === 'realizada' && ((ex.presentes || []).length || (ex.faltas || []).length);
        if (forcar) {
          const ok = await confirmBox({ title: 'Apagar a chamada desta aula?', message: 'Esta aula já tem chamada salva. Ao cancelar, as marcações serão apagadas e os créditos usados em reposições voltam para os alunos.', confirmLabel: 'Cancelar e apagar chamada', danger: true });
          if (!ok) return false;
        }
        const r = await cancelarAulas([{ turma, data }], { tipo: v.tipo, motivo: v.motivo, credito: !!v.credito, forcar });
        if (!r.canceladas.length) { toast(`Aula não cancelada: ${r.puladas[0]?.motivo || 'nada a fazer'}.`, 'warn'); return false; }
        toast(`Aula cancelada. ${r.creditos} crédito(s) de reposição gerado(s).`);
        close(); fechar();
        abrirAvisos([{ turmaId, data }]);
      },
    });
  };

  const m = modal({
    title: turma.nome, subtitle: `${dataLonga(data)} · ${horario(turma)} · ${quadraNome(turma.quadraId)} · ${profNome(turma.professorId)}`, size: 'lg',
    body: '<div class="pres-body pres-wrap"></div>', actions,
    onClose: () => { chamadaAberta = false; chamadaFechouEm = Date.now(); },
    onOpen: (back) => {
      el = back;
      el.classList.add('pres-back');
      paint();
      on(el, 'click', '[data-act]', async (ev, b) => {
        const act = b.dataset.act;
        const id = b.dataset.id;
        if (act === 'pres-mk') { st.marks[id] = b.dataset.v; refreshRow(id); }
        else if (act === 'pres-clr') { delete st.marks[id]; refreshRow(id); }
        else if (act === 'pres-todos') { st.members.forEach((x) => { st.marks[x] = 'p'; }); paint(); }
        else if (act === 'pres-exp') { st.exp[id] = b.dataset.v; paint(); }
        else if (act === 'pres-rm-rep') { st.repos = st.repos.filter((r) => r.alunoId !== id); paint(); }
        else if (act === 'pres-add-rep') abrirPickerReposicao(st, turma, paint);
        else if (act === 'pres-turma') nav.open('turma', turmaId);
        else if (act === 'pres-avisar') abrirAvisos([{ turmaId, data }]);
        else if (act === 'pres-desfazer') { if (await fluxoDesfazer(turmaId, data)) { fechar(); abrirChamada(turmaId, data, true); } }
      });
      el.addEventListener('input', (e) => { if (e.target.id === 'pres-obs') st.obs = e.target.value; });
      el.addEventListener('change', (e) => { if (e.target.id === 'pres-cj') st.gerarCred = e.target.checked; });
    },
  });
  fechar = m.close;
  return m;
}

// ---------------------------------------------------------------- CANCELAR POR CLIMA (em massa)
function abrirCancelarClima(inicial = {}) {
  const cfg = S.config();
  const quadras = cfg.quadras || [];
  const f = {
    data: inicial.data || dataSel || today(), tipo: 'chuva', motivo: '', quadras: new Set(quadras.map((q) => q.id)),
    de: cfg.horaAbertura || '06:00', ate: cfg.horaFechamento || '23:00', excl: new Set(), credito: true,
  };
  const elegiveis = () => turmasDoDia(f.data).filter((t) => {
    const qOk = !quadras.some((q) => q.id === t.quadraId) || f.quadras.has(t.quadraId);
    return qOk && String(t.inicio) >= f.de && String(t.inicio) <= f.ate;
  });
  const estadoTurma = (t) => {
    const ex = S.get('presencas', R.presencaId(t.id, f.data));
    if (isCancel(ex)) return 'cancelada';
    if (ex && ex.status === 'realizada' && ((ex.presentes || []).length || (ex.faltas || []).length)) return 'chamada';
    return '';
  };
  const selecionadas = () => elegiveis().filter((t) => !estadoTurma(t) && !f.excl.has(t.id));
  const listaHTML = () => {
    const els = elegiveis();
    if (!els.length) return `<p class="muted small" style="padding:10px 0">Nenhuma turma com aula ${esc(diaTxt(f.data))} nesse filtro.</p>`;
    return els.map((t) => {
      const es = estadoTurma(t);
      const n = R.alunosDaTurma(t, S.all('alunos')).filter((a) => a.status === 'ativo').length;
      return `<label class="pres-chk${es ? ' dis' : ''}"><input type="checkbox" data-t="${esc(t.id)}"${es || f.excl.has(t.id) ? '' : ' checked'}${es ? ' disabled' : ''}>
        <span class="grow"><b>${esc(t.nome)}</b><br><span class="small muted">${esc(horario(t))} · ${esc(quadraNome(t.quadraId))} · ${n} aluno${n === 1 ? '' : 's'}</span></span>${es === 'cancelada' ? pill('Já cancelada', 'muted') : es === 'chamada' ? pill('Já tem chamada', 'warn') : ''}</label>`;
    }).join('');
  };
  const resumo = () => {
    const sel = selecionadas();
    const alunos = new Set();
    sel.forEach((t) => R.alunosDaTurma(t, S.all('alunos')).filter((a) => a.status === 'ativo').forEach((a) => alunos.add(a.id)));
    return `<b>${sel.length}</b> aula${sel.length === 1 ? '' : 's'} selecionada${sel.length === 1 ? '' : 's'} · <b>${alunos.size}</b> aluno${alunos.size === 1 ? '' : 's'} ${f.credito ? 'ganham 1 crédito' : 'avisados'}`;
  };
  modal({
    title: 'Cancelar aulas por clima', subtitle: 'Cancele várias turmas de uma vez e avise cada aluno', size: 'md',
    body: `<div class="pres-wrap stack">
      <div class="form form-2">
        <div class="field"><label for="pc-data">Data</label><input type="date" id="pc-data" value="${esc(f.data)}"></div>
        <div class="field"><label for="pc-tipo">Motivo</label><select id="pc-tipo"><option value="chuva">Chuva</option><option value="outro">Outro motivo</option></select></div>
        <div class="field span-2" id="pc-motivo-w" style="display:none"><label for="pc-motivo">Descreva o motivo</label><input type="text" id="pc-motivo" placeholder="Ex.: quadra interditada"></div>
        <div class="field"><label for="pc-de">Aulas que começam a partir das</label><input type="time" id="pc-de" value="${esc(f.de)}"></div>
        <div class="field"><label for="pc-ate">até as</label><input type="time" id="pc-ate" value="${esc(f.ate)}"></div>
      </div>
      ${quadras.length ? `<div><div class="small muted" style="margin-bottom:4px">Quadras afetadas</div><div class="chips">${quadras.map((q) => `<label class="check"><input type="checkbox" data-q="${esc(q.id)}" checked><span>${esc(q.nome)}</span></label>`).join('')}</div></div>` : ''}
      <div><div class="small muted">Turmas com aula neste dia</div><div id="pc-lista">${listaHTML()}</div></div>
      <label class="check"><input type="checkbox" id="pc-cred" checked><span>Dar 1 crédito de reposição para cada aluno</span></label>
      <div class="alert alert-info" id="pc-sum" style="display:block">${resumo()}</div></div>`,
    actions: [
      { label: 'Voltar', kind: 'ghost' },
      {
        label: 'Cancelar aulas selecionadas', kind: 'danger',
        onClick: async (close) => {
          if (f.tipo === 'outro' && !f.motivo.trim()) { toast('Descreva o motivo do cancelamento.', 'warn'); return false; }
          const sel = selecionadas();
          if (!sel.length) { toast('Nenhuma aula selecionada.', 'warn'); return false; }
          const nAl = new Set(sel.flatMap((t) => R.alunosDaTurma(t, S.all('alunos')).filter((a) => a.status === 'ativo').map((a) => a.id))).size;
          const ok = await confirmBox({
            title: 'Cancelar aulas?', danger: true, confirmLabel: 'Cancelar aulas',
            message: `${sel.length} aula(s) de ${dataLonga(f.data)} serão canceladas${f.credito ? ` e ${nAl} aluno(s) ganharão 1 crédito de reposição (válido por ${cfg.reposicaoValidadeDias || 30} dias)` : ''}. Depois você poderá enviar o aviso a cada aluno.`,
          });
          if (!ok) return false;
          try {
            const r = await cancelarAulas(sel.map((turma) => ({ turma, data: f.data })), { tipo: f.tipo, motivo: f.motivo, credito: f.credito });
            toast(`${r.canceladas.length} aula(s) cancelada(s). ${r.creditos} crédito(s) gerado(s).`);
            close();
            if (r.canceladas.length) abrirAvisos(r.canceladas.map((c) => ({ turmaId: c.turma.id, data: c.data })));
          } catch (e) { console.error(e); toast(e?.message || 'Não foi possível cancelar. Tente de novo.', 'danger'); return false; }
          return false;
        },
      },
    ],
    onOpen: (el) => {
      const atualizar = () => {
        el.querySelector('#pc-lista').innerHTML = listaHTML();
        el.querySelector('#pc-sum').innerHTML = resumo();
        el.querySelector('#pc-motivo-w').style.display = f.tipo === 'outro' ? '' : 'none';
      };
      el.addEventListener('input', (e) => {
        const id = e.target.id;
        if (id === 'pc-motivo') f.motivo = e.target.value;
        if (id === 'pc-de') { f.de = e.target.value || '00:00'; atualizar(); }
        if (id === 'pc-ate') { f.ate = e.target.value || '23:59'; atualizar(); }
      });
      el.addEventListener('change', (e) => {
        const t = e.target;
        if (t.id === 'pc-data' && t.value) { f.data = t.value; f.excl.clear(); }
        else if (t.id === 'pc-tipo') f.tipo = t.value;
        else if (t.id === 'pc-cred') f.credito = t.checked;
        else if (t.dataset.q) { t.checked ? f.quadras.add(t.dataset.q) : f.quadras.delete(t.dataset.q); }
        else if (t.dataset.t) { t.checked ? f.excl.delete(t.dataset.t) : f.excl.add(t.dataset.t); }
        atualizar();
      });
    },
  });
}

// ---------------------------------------------------------------- ABA: chamada do dia
function abaChamada() {
  const data = dataSel || today();
  const hoje = today();
  const agora = new Date();
  const hm = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`;
  const turmas = turmasDoDia(data);
  const exps = S.all('aulasExperimentais');
  const head = `<div class="pres-date">
    <button type="button" class="btn btn-ghost" data-act="pres-dia" data-d="-1" title="Dia anterior" aria-label="Dia anterior">${icon('chevL', 18)}</button>
    <label for="pres-data" class="pres-dlabel">${esc(dataLonga(data))}${data === hoje ? ' <span class="muted small">(hoje)</span>' : ''}</label>
    <input type="date" id="pres-data" value="${esc(data)}" aria-label="Escolher data">
    <button type="button" class="btn btn-ghost" data-act="pres-dia" data-d="1" title="Próximo dia" aria-label="Próximo dia">${icon('chevR', 18)}</button>
    ${data !== hoje ? '<button type="button" class="btn btn-soft" data-act="pres-hoje">Hoje</button>' : ''}</div>`;
  if (!S.all('turmas').length) return head + empty('Nenhuma turma cadastrada', 'Cadastre as turmas para poder fazer a chamada.', `<button type="button" class="btn btn-primary" data-act="pres-nova-turma">${icon('plus', 16)}<span>Criar turma</span></button>`);
  if (!turmas.length) return head + empty(`Sem aulas ${data === hoje ? 'hoje' : 'neste dia'}`, `Nenhuma turma tem aula em ${DIAS[dow(data)].toLowerCase()}. Escolha outro dia nas setas.`);

  let feitas = 0, pend = 0, canc = 0;
  const cards = turmas.map((t) => {
    const doc = S.get('presencas', R.presencaId(t.id, data));
    let cls = 'pend', pl;
    if (isCancel(doc)) { cls = 'canc'; canc++; pl = pill(doc.status === 'cancelada-chuva' ? 'Cancelada (chuva)' : 'Cancelada', 'muted'); }
    else if (doc?.status === 'feriado') { cls = 'canc'; canc++; pl = pill('Feriado', 'muted'); }
    else if (doc?.status === 'realizada') { cls = 'done'; feitas++; pl = pill(`Realizada · ${(doc.presentes || []).length} presente${(doc.presentes || []).length === 1 ? '' : 's'}`, 'ok'); }
    else if (data > hoje) { cls = 'fut'; pl = pill('Aula futura', 'info'); }
    else { pend++; pl = data === hoje && hm >= t.inicio && hm < t.fim ? pill('Agora · pendente', 'warn') : pill('Pendente', 'warn'); }
    const nExp = exps.filter((e) => e.turmaId === t.id && e.data === data && e.status === 'agendada').length;
    const nAl = R.alunosDaTurma(t, S.all('alunos')).length;
    return `<button type="button" class="pres-card ${cls}" data-act="pres-abrir" data-turma="${esc(t.id)}" aria-label="Abrir chamada de ${esc(t.nome)}">
      <span class="row-between" style="flex-wrap:nowrap"><span class="pres-hora">${esc(horario(t))}</span>${pl}</span>
      <b>${esc(t.nome)}</b>
      <span class="muted small">${esc(profNome(t.professorId))} · ${esc(quadraNome(t.quadraId))}</span>
      <span class="muted small">${nAl} aluno${nAl === 1 ? '' : 's'}${nExp ? ` · ${nExp} experimental${nExp === 1 ? '' : 'is'}` : ''}${(doc?.reposicoes || []).length ? ` · ${(doc.reposicoes || []).length} reposição` : ''}</span></button>`;
  }).join('');
  return `${head}<p class="muted small" style="margin:-4px 0 12px">${turmas.length} aula${turmas.length === 1 ? '' : 's'} · ${feitas} realizada${feitas === 1 ? '' : 's'} · ${pend} pendente${pend === 1 ? '' : 's'}${canc ? ` · ${canc} cancelada${canc === 1 ? '' : 's'}` : ''}. Toque em uma aula para fazer a chamada.</p><div class="pres-cards">${cards}</div>`;
}

// ---------------------------------------------------------------- ABA: cancelamentos
function abaCancelamentos() {
  const hoje = today();
  const desde = addDays(hoje, -90);
  const docs = S.all('presencas').filter((p) => isCancel(p) && p.data >= desde).sort((a, b) => b.data.localeCompare(a.data));
  const cont = new Map();
  for (const a of S.all('alunos')) for (const c of a.creditos || []) {
    if (!String(c.id).startsWith('cr_')) continue;
    const o = cont.get(c.id) || { g: 0, u: 0 };
    o.g++; if (c.usadoEm) o.u++;
    cont.set(c.id, o);
  }
  const bt = `<div class="row" style="margin-bottom:12px"><button type="button" class="btn btn-primary" data-act="pres-clima">${icon('rain', 16)}<span>Cancelar aulas por clima</span></button><button type="button" class="btn btn-ghost" data-act="pres-tpl-canc">Editar texto do aviso</button></div>`;
  if (!docs.length) return bt + empty('Nenhuma aula cancelada', 'Quando chover, cancele as aulas de uma vez e avise os alunos com um toque.');
  const itens = docs.map((d) => {
    const t = S.get('turmas', d.turmaId);
    const c = cont.get(creditoCancelId(d.turmaId, d.data));
    return `<div class="li pres-li"><div class="grow"><b>${esc(t?.nome || 'Turma removida')}</b> ${pill(rotuloMotivo(d), d.status === 'cancelada-chuva' ? 'info' : 'muted')}
      <div class="small muted">${esc(dataLonga(d.data))}${t ? ' · ' + esc(horario(t)) + ' · ' + esc(quadraNome(t.quadraId)) : ''}</div>
      <div class="small muted">${c ? `${c.g} crédito${c.g === 1 ? '' : 's'} gerado${c.g === 1 ? '' : 's'} · ${c.u} usado${c.u === 1 ? '' : 's'}` : 'Sem créditos gerados'}</div></div>
      <div class="pres-a">${t ? `<button type="button" class="btn btn-ghost btn-sm" data-act="pres-avisos" data-turma="${esc(d.turmaId)}" data-data="${esc(d.data)}">${icon('whats', 14)}<span>Mensagens</span></button>` : ''}
      <button type="button" class="btn btn-ghost btn-sm" data-act="pres-desfazer-l" data-turma="${esc(d.turmaId)}" data-data="${esc(d.data)}">${icon('refresh', 14)}<span>Desfazer</span></button></div></div>`;
  }).join('');
  return bt + section('Aulas canceladas nos últimos 90 dias', `<div class="list">${itens}</div>`, '', 'card-flush');
}

// ---------------------------------------------------------------- ABA: reposições
function linhasCreditos() {
  const hoje = today();
  const out = [];
  for (const a of S.all('alunos')) for (const c of a.creditos || []) {
    let sit = 'aberto';
    if (c.usadoEm) sit = 'usado';
    else if (c.validoAte && c.validoAte < hoje) sit = 'vencido';
    else if (c.validoAte && diffDays(c.validoAte, hoje) <= 7) sit = 'vencendo';
    out.push({ a, c, sit });
  }
  return out;
}
function tabelaCreditos() {
  const rows = linhasCreditos();
  const nq = norm(repoQ);
  let f = rows.filter((r) => !nq || norm(r.a.nome).includes(nq));
  f = f.filter((r) => (repoFiltro === 'abertos' ? ['aberto', 'vencendo'].includes(r.sit) : repoFiltro === 'todos' ? true : repoFiltro === 'vencendo' ? r.sit === 'vencendo' : repoFiltro === 'usados' ? r.sit === 'usado' : r.sit === 'vencido'));
  f.sort((x, y) => String(x.c.validoAte || '9999').localeCompare(String(y.c.validoAte || '9999')) || byName(x.a, y.a));
  if (!f.length) return empty('Nenhum crédito aqui', repoQ ? 'Nenhum aluno com esse nome neste filtro.' : 'Quando uma aula for cancelada ou você lançar um crédito manual, ele aparece nesta lista.');
  const hoje = today();
  return `<div class="scroll-x"><table class="tbl"><thead><tr><th>Aluno</th><th>Origem</th><th>Gerado em</th><th>Válido até</th><th>Situação</th><th></th></tr></thead><tbody>${f.map(({ a, c, sit }) => {
    const sp = sit === 'usado' ? pill(`Usado em ${fmtDate(c.usadoEm)}`, 'ok') : sit === 'vencido' ? pill('Vencido', 'danger') : sit === 'vencendo' ? pill(`Vence em ${Math.max(0, diffDays(c.validoAte, hoje))} dia${diffDays(c.validoAte, hoje) === 1 ? '' : 's'}`, 'warn') : pill('Aberto', 'info');
    return `<tr><td><div class="who">${avatar(a.nome, 30)}<div><b>${esc(a.nome)}</b></div></div></td>
      <td>${esc(ORIGEM_CRED[c.origem] || c.origem || '—')}${c.motivo ? `<div class="small muted">${esc(c.motivo)}</div>` : ''}${c.aulaData ? `<div class="small muted">aula de ${esc(fmtDate(c.aulaData))}</div>` : ''}</td>
      <td class="nowrap">${esc(fmtDate(c.geradoEm))}</td><td class="nowrap">${esc(fmtDate(c.validoAte))}</td><td>${sp}</td>
      <td class="right">${['aberto', 'vencendo'].includes(sit) ? `<button type="button" class="btn btn-ghost btn-sm" data-act="pres-expirar" data-aluno="${esc(a.id)}" data-cred="${esc(c.id)}">Expirar</button>` : ''}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function abaReposicoes() {
  const rows = linhasCreditos();
  const n = (s) => rows.filter((r) => r.sit === s).length;
  const abertos = n('aberto') + n('vencendo');
  return `<div class="grid g4" style="margin-bottom:14px">
    ${kpi({ label: 'Créditos abertos', value: abertos, kind: 'brand', icon: 'swap' })}
    ${kpi({ label: 'Vencendo em 7 dias', value: n('vencendo'), kind: n('vencendo') ? 'warn' : '', icon: 'clock' })}
    ${kpi({ label: 'Usados', value: n('usado'), kind: 'ok', icon: 'check' })}
    ${kpi({ label: 'Vencidos', value: n('vencido'), icon: 'alert' })}</div>
    <div class="toolbar">${segmented([{ id: 'abertos', label: 'Abertos' }, { id: 'vencendo', label: 'Vencendo' }, { id: 'usados', label: 'Usados' }, { id: 'vencidos', label: 'Vencidos' }, { id: 'todos', label: 'Todos' }], repoFiltro, 'prf')}
    <div class="search">${icon('search', 16)}<input id="pres-q" type="text" autocomplete="off" placeholder="Buscar aluno" value="${esc(repoQ)}" aria-label="Buscar aluno"></div>
    <button type="button" class="btn btn-primary" data-act="pres-add-cred">${icon('plus', 16)}<span>Adicionar crédito</span></button></div>
    <div class="card"><div id="pres-res">${tabelaCreditos()}</div></div>`;
}
function novoCreditoManual() {
  const alunos = S.all('alunos').filter((a) => a.status === 'ativo').sort(byName);
  if (!alunos.length) { toast('Não há alunos ativos para receber crédito.', 'warn'); return; }
  const dias = Number(S.config().reposicaoValidadeDias) || 30;
  formModal({
    title: 'Adicionar crédito de reposição', subtitle: 'Lançamento manual', cols: 1, submitLabel: 'Adicionar crédito',
    fields: [
      { name: 'alunoId', label: 'Aluno', type: 'select', required: true, placeholder: 'Escolha o aluno', options: alunos.map((a) => ({ v: a.id, l: a.nome })) },
      { name: 'motivo', label: 'Motivo', type: 'text', required: true, placeholder: 'Ex.: aula perdida por falta de professor' },
      { name: 'dias', label: 'Validade (dias a partir de hoje)', type: 'number', min: 1, required: true },
    ],
    values: { dias },
    onSave: async (v) => {
      if (!(v.dias >= 1)) { toast('Informe uma validade de pelo menos 1 dia.', 'warn'); return false; }
      const hoje = today();
      await editarCreditos(v.alunoId, (cs) => [...cs, { id: uid('cr'), origem: 'manual', motivo: v.motivo, geradoEm: hoje, validoAte: addDays(hoje, v.dias) }]);
      toast('Crédito adicionado.');
    },
  });
}
async function expirarCredito(alunoId, credId) {
  const a = S.get('alunos', alunoId);
  if (!a) return;
  const ok = await confirmBox({ title: 'Expirar este crédito?', message: `O crédito de reposição de ${a.nome} deixa de valer hoje e não poderá mais ser usado.`, confirmLabel: 'Expirar crédito', danger: true });
  if (!ok) return;
  const hoje = today();
  try {
    await editarCreditos(alunoId, (cs) => cs.map((c) => (c.id === credId && !c.usadoEm ? { ...c, validoAte: addDays(hoje, -1), expiradoEm: hoje } : c)));
    toast('Crédito expirado.');
  } catch (e) { console.error(e); toast(e?.message || 'Não foi possível expirar.', 'danger'); }
}

// ---------------------------------------------------------------- ABA: frequência
function statsTurma(turma, dias) {
  const hoje = today();
  const ini = addDays(hoje, -(dias - 1));
  const docs = S.all('presencas').filter((p) => p.turmaId === turma.id && p.status === 'realizada' && p.data >= ini && p.data <= hoje).sort((a, b) => a.data.localeCompare(b.data));
  const per = new Map();
  const g = (id) => { if (!per.has(id)) per.set(id, { p: 0, f: 0, j: 0 }); return per.get(id); };
  const aulas = [];
  let tp = 0, tt = 0;
  for (const d of docs) {
    const rep = new Set(d.reposicoes || []);
    const ps = (d.presentes || []).filter((id) => !rep.has(id));
    const fs = d.faltas || [];
    ps.forEach((id) => { g(id).p++; });
    fs.forEach((f) => { const s = g(f.alunoId); s.f++; if (f.justificada) s.j++; });
    const tot = ps.length + fs.length;
    tp += ps.length; tt += tot;
    if (tot) aulas.push({ data: d.data, pct: Math.round((ps.length / tot) * 100), p: ps.length, tot });
  }
  R.alunosDaTurma(turma, S.all('alunos')).forEach((a) => g(a.id));
  const rows = [...per.entries()].map(([id, s]) => {
    const total = s.p + s.f;
    return { id, a: S.get('alunos', id), ...s, total, pct: total ? Math.round((s.p / total) * 100) : null };
  }).sort((x, y) => (y.pct ?? -1) - (x.pct ?? -1) || y.p - x.p || byName(x.a || { nome: '' }, y.a || { nome: '' }));
  return { docs, aulas, rows, media: tt ? Math.round((tp / tt) * 100) : null, faltas: tt - tp };
}

function graficoPresenca(aulas, media, W) {
  const H = 210, L = 34, Rr = 12, T = 12, B = 30;
  const iw = W - L - Rr, ih = H - T - B, n = aulas.length;
  const x = (i) => L + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
  const y = (v) => T + ih - (v / 100) * ih;
  const grid = [0, 25, 50, 75, 100].map((v) => `<line x1="${L}" x2="${W - Rr}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" style="fill:var(--muted)">${v}%</text>`).join('');
  const passo = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 62))));
  const rot = aulas.map((a, i) => (i % passo === 0 || i === n - 1 ? `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" font-size="11" style="fill:var(--muted)">${esc(fmtDM(a.data))}</text>` : '')).join('');
  const linha = n > 1 ? `<polyline points="${aulas.map((a, i) => `${x(i).toFixed(1)},${y(a.pct).toFixed(1)}`).join(' ')}" fill="none" style="stroke:var(--brand)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  const pts = aulas.map((a, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(a.pct).toFixed(1)}" r="4.5" style="fill:var(--brand);stroke:var(--surface)" stroke-width="2"><title>${esc(fmtDate(a.data))}: ${a.pct}% (${a.p} de ${a.tot})</title></circle>`).join('');
  const med = media !== null ? `<line x1="${L}" x2="${W - Rr}" y1="${y(media)}" y2="${y(media)}" style="stroke:var(--info)" stroke-width="1.5" stroke-dasharray="5 4"/>` : '';
  return `<svg class="pres-chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Presença por aula ao longo do tempo. Média ${media ?? 0}%">${grid}${med}${linha}${pts}${rot}</svg>`;
}

function abaFrequencia(root) {
  const turmas = S.all('turmas').sort(byName);
  if (!turmas.length) return empty('Nenhuma turma cadastrada', 'Cadastre turmas e faça chamadas para ver a frequência.');
  if (!turmas.some((t) => t.id === freqTurmaId)) {
    const pres = S.all('presencas');
    freqTurmaId = (turmas.find((t) => pres.some((p) => p.turmaId === t.id && p.status === 'realizada')) || turmas[0]).id;
  }
  const turma = turmas.find((t) => t.id === freqTurmaId);
  const s = statsTurma(turma, freqDias);
  const W = Math.max(300, Math.min(760, (root?.clientWidth || 360) - 64));
  const resumo = turmas.map((t) => ({ t, s: statsTurma(t, freqDias) }));
  const kind = (v) => (v === null ? 'muted' : v >= 75 ? 'brand' : v >= 50 ? 'warn' : 'danger');
  const abaixo = s.rows.filter((r) => r.pct !== null && r.pct < 50).length;
  const tabela = s.rows.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>#</th><th>Aluno</th><th class="num">Presenças</th><th class="num">Faltas</th><th class="num">Justificadas</th><th style="min-width:150px">Presença</th></tr></thead><tbody>${s.rows.map((r, i) => `<tr class="clickable" data-act="pres-ficha" data-id="${esc(r.id)}"><td>${r.pct === null ? '—' : i + 1}</td>
    <td><div class="who">${avatar(r.a?.nome || '?', 30)}<div><b>${esc(r.a?.nome || 'Aluno removido')}</b></div></div></td><td class="num">${r.p}</td><td class="num">${r.f}</td><td class="num">${r.j}</td>
    <td>${r.pct === null ? '<span class="muted small">sem chamadas</span>' : `<div class="row" style="flex-wrap:nowrap;gap:8px"><b class="num" style="min-width:42px">${r.pct}%</b><div class="grow">${bar(r.pct, 100, kind(r.pct))}</div></div>`}</td></tr>`).join('')}</tbody></table></div>` : empty('Turma sem alunos', 'Nenhum aluno com chamada neste período.');
  return `<div class="toolbar"><div class="field" style="min-width:220px"><label for="pres-ft">Turma</label><select id="pres-ft">${turmas.map((t) => `<option value="${esc(t.id)}"${t.id === freqTurmaId ? ' selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></div>
    ${segmented([{ id: '30', label: '30 dias' }, { id: '60', label: '60 dias' }, { id: '90', label: '90 dias' }], String(freqDias), 'pfd')}
    <button type="button" class="btn btn-ghost" data-act="pres-csv" style="margin-left:auto">${icon('download', 16)}<span>Exportar CSV</span></button></div>
    <div class="grid g4" style="margin-bottom:14px">
      ${kpi({ label: 'Presença média', value: s.media === null ? '—' : `${s.media}%`, kind: s.media === null ? '' : s.media >= 75 ? 'ok' : s.media >= 50 ? 'warn' : 'danger', icon: 'checkSquare' })}
      ${kpi({ label: 'Aulas realizadas', value: s.docs.length, kind: 'brand', icon: 'calendar' })}
      ${kpi({ label: 'Total de faltas', value: s.faltas, icon: 'x' })}
      ${kpi({ label: 'Abaixo de 50%', value: abaixo, sub: 'alunos', kind: abaixo ? 'danger' : '', icon: 'alert' })}</div>
    ${section('Presença por aula', s.aulas.length ? `<div class="scroll-x">${graficoPresenca(s.aulas, s.media, W)}</div><p class="small muted">Linha tracejada: média da turma (${s.media}%).</p>` : empty('Sem aulas no período', 'Faça a chamada das aulas para ver o gráfico.'))}
    <div style="height:14px"></div>
    ${section(`Ranking de presença · ${turma.nome}`, tabela, '', 'card-flush')}
    <div style="height:14px"></div>
    ${section('Presença média por turma', `<div class="scroll-x"><table class="tbl"><thead><tr><th>Turma</th><th class="num">Aulas</th><th class="num">Média</th></tr></thead><tbody>${resumo.map(({ t, s: x }) => `<tr class="clickable" data-act="pres-ft-set" data-id="${esc(t.id)}"><td><b>${esc(t.nome)}</b></td><td class="num">${x.docs.length}</td><td class="num">${x.media === null ? '—' : x.media + '%'}</td></tr>`).join('')}</tbody></table></div>`, '', 'card-flush')}
    <p class="small muted" style="margin-top:10px">A porcentagem considera as aulas em que o aluno foi chamado (presença ou falta, justificada ou não). Alunos em reposição não entram no ranking da turma visitada.</p>`;
}
function exportarFrequencia() {
  const turma = S.get('turmas', freqTurmaId);
  if (!turma) return;
  const s = statsTurma(turma, freqDias);
  const rows = [['Posição', 'Aluno', 'Turma', 'Presenças', 'Faltas', 'Justificadas', '% de presença', 'Período (dias)']];
  s.rows.forEach((r, i) => rows.push([r.pct === null ? '' : i + 1, r.a?.nome || 'Aluno removido', turma.nome, r.p, r.f, r.j, r.pct === null ? '' : r.pct, freqDias]));
  exportCSV(`frequencia-${norm(turma.nome).replace(/[^a-z0-9]+/g, '-')}-${freqDias}d.csv`, rows);
}

// ---------------------------------------------------------------- ABA: risco de evasão
function ultimoContato() {
  const m = new Map();
  for (const v of S.all('avisos')) if (v.etapa === 'retencao' && v.alunoId) { if (!m.has(v.alunoId) || v.data > m.get(v.alunoId)) m.set(v.alunoId, v.data); }
  return m;
}
function abaRisco() {
  const hoje = today();
  const todos = listaRisco(riscoLimite);
  const cont = ultimoContato();
  const recente = (id) => cont.has(id) && diffDays(hoje, cont.get(id)) <= 7;
  const lista = riscoFiltro === 'sem' ? todos.filter((r) => !recente(r.a.id)) : todos;
  const total = sum(todos, (r) => r.valor);
  const turmas = S.all('turmas');
  const planos = S.all('planos');
  const seg = segmented([{ id: '14', label: '14 dias' }, { id: '21', label: '21 dias' }, { id: '30', label: '30 dias' }], String(riscoLimite), 'prl');
  const seg2 = segmented([{ id: 'todos', label: 'Todos' }, { id: 'sem', label: 'Sem contato recente' }], riscoFiltro, 'prc');
  const itens = lista.map((r) => {
    const a = r.a;
    const plano = planos.find((p) => p.id === a.planoId);
    const tn = (a.turmaIds || []).map((id) => turmas.find((t) => t.id === id)?.nome).filter(Boolean).join(', ');
    const c = cont.get(a.id);
    return `<div class="li pres-li">${avatar(a.nome, 40)}
      <div class="grow"><b>${esc(a.nome)}</b> ${c ? pill(`Contatado em ${fmtDM(c)}`, 'info') : ''}
        <div class="small muted">${esc(tn || 'Sem turma')} · ${esc(plano?.nome || 'Sem plano')} · ${money(r.valor)}/mês</div>
        <div class="small">${r.ultima ? `Última presença em ${esc(fmtDate(r.ultima))}` : 'Sem presença registrada'} · <b class="${r.dias >= 30 ? 'danger-t' : 'warn-t'}">${r.dias} dias</b> sem vir</div></div>
      <div class="pres-a"><button type="button" class="btn btn-primary btn-sm" data-act="pres-wa" data-aluno="${esc(a.id)}">${icon('whats', 14)}<span>Chamar no WhatsApp</span></button>
      <button type="button" class="btn btn-ghost btn-sm" data-act="pres-contatado" data-aluno="${esc(a.id)}">${icon('check', 14)}<span>Marcar como contatado</span></button></div></div>`;
  }).join('');
  return `<div class="grid g3" style="margin-bottom:14px">
    ${kpi({ label: 'Alunos em risco', value: todos.length, sub: `sem presença há ${riscoLimite}+ dias`, kind: todos.length ? 'danger' : 'ok', icon: 'alert' })}
    ${kpi({ label: 'Mensalidades em risco', value: money(total), sub: 'por mês', kind: total ? 'warn' : '', icon: 'cash' })}
    ${kpi({ label: 'Já contatados (7 dias)', value: todos.filter((r) => recente(r.a.id)).length, kind: 'info', icon: 'whats' })}</div>
    <div class="toolbar">${seg}${seg2}<button type="button" class="btn btn-ghost" data-act="pres-tpl-ret" style="margin-left:auto">Editar mensagem padrão</button></div>
    <div class="alert alert-info" style="margin-bottom:12px">${icon('heart', 18)}<span>Fale com carinho: o objetivo é saber se está tudo bem e facilitar a volta, nunca cobrar. A mensagem sugerida já é acolhedora.</span></div>
    ${lista.length ? `<div class="card"><div class="list">${itens}</div></div>` : empty(todos.length ? 'Todos já foram contatados' : 'Ninguém em risco', todos.length ? 'Ninguém está sem contato recente. Volte a olhar em alguns dias.' : `Nenhum aluno ativo está há ${riscoLimite} dias ou mais sem aparecer.`)}`;
}
async function registrarContato(alunoId, mensagem, canal) {
  const hoje = today();
  await S.save('avisos', { id: `ret_${alunoId}_${hoje}`, alunoId, etapa: 'retencao', canal, data: hoje, em: new Date().toISOString(), mensagem: String(mensagem || '') });
}
function abrirContato(alunoId) {
  const a = S.get('alunos', alunoId);
  if (!a) return;
  const pg = R.pagador(a);
  const r = R.riscoEvasao(a, presencasPassadas(), today(), 0);
  let texto = msgRetencao(a, r?.dias);
  const link = () => waLink(pg.telefone, texto);
  modal({
    title: `Chamar ${R.primeiroNome(a.nome)}`, subtitle: `Mensagem para ${pg.nome}${pg.responsavel ? ' (responsável)' : ''}${pg.telefone ? ' · ' + fmtPhone(pg.telefone) : ''}`, size: 'md',
    body: `<div class="pres-wrap stack-sm"><div class="field"><label for="pres-msg">Mensagem</label><textarea id="pres-msg" rows="7">${esc(texto)}</textarea><small class="hint">Edite como quiser. A alteração vale só para esta conversa.</small></div>
      ${link() ? `<a class="btn btn-primary" id="pres-walink" href="${esc(link())}" target="_blank" rel="noopener" style="min-height:44px">${icon('whats', 16)}<span>Abrir WhatsApp</span></a>` : '<div class="alert alert-warn">' + icon('alert', 18) + '<span>Este aluno não tem telefone cadastrado. Preencha o telefone na ficha do aluno.</span></div>'}</div>`,
    actions: [{ label: 'Fechar', kind: 'ghost' }, { label: 'Marcar como contatado', kind: 'ghost', onClick: async () => { await registrarContato(a.id, texto, 'outro'); toast('Contato registrado.'); } }],
    onOpen: (el) => {
      const ta = el.querySelector('#pres-msg');
      ta.addEventListener('input', () => { texto = ta.value; const l = el.querySelector('#pres-walink'); if (l) l.href = link(); });
      el.querySelector('#pres-walink')?.addEventListener('click', async () => {
        try { await registrarContato(a.id, texto, 'whatsapp'); toast('Contato registrado.'); } catch (e) { console.error(e); }
      });
    },
  });
}

// ---------------------------------------------------------------- view
const TABS = () => [
  { id: 'chamada', label: 'Chamada do dia' }, { id: 'cancel', label: 'Cancelamentos' }, { id: 'repo', label: 'Reposições' },
  { id: 'freq', label: 'Frequência' }, { id: 'risco', label: 'Risco de evasão', badge: contarRisco(riscoLimite) || 0 },
];

function ligar(root) {
  const redraw = () => view.render(root);
  on(root, 'click', '[data-ptab]', (e, b) => { tab = b.dataset.ptab; redraw(); });
  on(root, 'click', '[data-act="pres-clima"]', () => abrirCancelarClima());
  on(root, 'click', '[data-act="pres-dia"]', (e, b) => { dataSel = addDays(dataSel || today(), Number(b.dataset.d)); redraw(); });
  on(root, 'click', '[data-act="pres-hoje"]', () => { dataSel = ''; redraw(); });
  on(root, 'click', '[data-act="pres-abrir"]', (e, b) => abrirChamada(b.dataset.turma, dataSel || today()));
  on(root, 'click', '[data-act="pres-nova-turma"]', () => nav.open('novaTurma'));
  on(root, 'click', '[data-act="pres-avisos"]', (e, b) => abrirAvisos([{ turmaId: b.dataset.turma, data: b.dataset.data }]));
  on(root, 'click', '[data-act="pres-desfazer-l"]', async (e, b) => { await fluxoDesfazer(b.dataset.turma, b.dataset.data); });
  on(root, 'click', '[data-act="pres-tpl-canc"]', () => editarTemplate('aulaCancelada', TPL_CANCEL, 'Texto do aviso de aula cancelada', ['nome', 'aluno', 'arena', 'dia', 'turma', 'horario', 'motivo', 'reposicao']));
  on(root, 'click', '[data-prf]', (e, b) => { repoFiltro = b.dataset.prf; redraw(); });
  on(root, 'click', '[data-act="pres-add-cred"]', () => novoCreditoManual());
  on(root, 'click', '[data-act="pres-expirar"]', (e, b) => expirarCredito(b.dataset.aluno, b.dataset.cred));
  on(root, 'click', '[data-pfd]', (e, b) => { freqDias = Number(b.dataset.pfd); redraw(); });
  on(root, 'click', '[data-act="pres-csv"]', () => exportarFrequencia());
  on(root, 'click', '[data-act="pres-ficha"]', (e, b) => nav.open('aluno', b.dataset.id));
  on(root, 'click', '[data-act="pres-ft-set"]', (e, b) => { freqTurmaId = b.dataset.id; redraw(); window.scrollTo(0, 0); });
  on(root, 'click', '[data-prl]', (e, b) => { riscoLimite = Number(b.dataset.prl); redraw(); });
  on(root, 'click', '[data-prc]', (e, b) => { riscoFiltro = b.dataset.prc; redraw(); });
  on(root, 'click', '[data-act="pres-wa"]', (e, b) => abrirContato(b.dataset.aluno));
  on(root, 'click', '[data-act="pres-tpl-ret"]', () => editarTemplate('retencao', TPL_RETENCAO, 'Mensagem padrão para quem sumiu', ['nome', 'aluno', 'arena', 'dias', 'sentimos']));
  on(root, 'click', '[data-act="pres-contatado"]', async (e, b) => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      const a = S.get('alunos', b.dataset.aluno);
      await registrarContato(b.dataset.aluno, 'Contato registrado manualmente.', 'outro');
      toast(`${a?.nome || 'Aluno'} marcado como contatado.`);
    } catch (err) { console.error(err); toast(err?.message || 'Não foi possível registrar.', 'danger'); b.disabled = false; }
  });
  root.addEventListener('change', (e) => {
    if (e.target.id === 'pres-data' && e.target.value) { dataSel = e.target.value; redraw(); }
    if (e.target.id === 'pres-ft') { freqTurmaId = e.target.value; redraw(); }
  });
  root.addEventListener('input', debounce((e) => {
    if (e.target.id === 'pres-q') { repoQ = e.target.value; const r = root.querySelector('#pres-res'); if (r) r.innerHTML = tabelaCreditos(); }
  }, 120));
}

export const view = {
  id: 'presenca', label: 'Presença', icon: 'checkSquare', group: 'Aulas',
  badge: () => contarRisco(14),
  render(root) {
    const sub = { chamada: 'Faça a chamada das aulas do dia', cancel: 'Cancele aulas por chuva e avise os alunos', repo: 'Créditos de reposição dos alunos', freq: 'Quem está vindo e quem está faltando', risco: 'Alunos que sumiram e podem desistir' }[tab];
    const tabs = `<div class="tabs" role="tablist">${TABS().map((t) => `<button type="button" role="tab" class="tab${t.id === tab ? ' on' : ''}" data-ptab="${t.id}" aria-selected="${t.id === tab}">${esc(t.label)}${t.badge ? `<span class="tab-b">${esc(t.badge)}</span>` : ''}</button>`).join('')}</div>`;
    const corpo = tab === 'chamada' ? abaChamada() : tab === 'cancel' ? abaCancelamentos() : tab === 'repo' ? abaReposicoes() : tab === 'freq' ? abaFrequencia(root) : abaRisco();
    root.innerHTML = `<div class="pres-wrap">${pageHead('Presença', sub, btn('Cancelar aulas por clima', { act: 'pres-clima', ic: 'rain' }))}${tabs}${corpo}</div>`;
    if (!bound.has(root)) { bound.add(root); ligar(root); }
  },
};
