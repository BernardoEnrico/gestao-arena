// Funil de aulas experimentais: Agendada → Compareceu → Matriculou (mais Faltou e Perdido).
import * as S from '../store.js';
import * as nav from '../nav.js';
import { esc, money, fmtDate, fmtDM, norm, debounce, today, addDays, diffDays, fmtPhone, onlyDigits, monthKey, addMonths, fmtMonth, dow, DIAS_CURTO, pct, groupBy, byName } from '../util.js';
import { icon, pageHead, kpi, pill, empty, btn, on, formModal, confirmBox, toast, modal, section, waButton, avatar, copyText, bar } from '../ui.js';
import * as R from '../rules.js';

const bound = new WeakSet();
let ym = monthKey(today());
let q = '';

const COLUNAS = [
  { id: 'agendada', l: 'Agendada', kind: 'info', dica: 'Aula marcada, ainda não aconteceu.' },
  { id: 'compareceu', l: 'Compareceu', kind: 'brand', dica: 'Veio na aula. Falta decidir a matrícula.' },
  { id: 'matriculou', l: 'Matriculou', kind: 'ok', dica: 'Virou aluno.' },
  { id: 'faltou', l: 'Faltou', kind: 'warn', dica: 'Marcou e não veio. Vale remarcar.' },
  { id: 'perdido', l: 'Perdido', kind: 'muted', dica: 'Não vai matricular.' },
];
const STATUS_KIND = Object.fromEntries(COLUNAS.map((c) => [c.id, c.kind]));
const STATUS_L = Object.fromEntries(COLUNAS.map((c) => [c.id, c.l]));
const ABERTOS = ['agendada', 'compareceu'];
const ORIGENS_BASE = ['Indicação', 'Instagram', 'Passou na frente', 'Wellhub', 'TotalPass', 'Evento', 'Google', 'Outro'];
const MOTIVOS = ['Sem interesse', 'Achou caro', 'Horário não encaixa', 'Fica longe', 'Não respondeu mais', 'Escolheu outra escola', 'Lesão ou saúde', 'Outro'];
const NOME_DIA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

// modelos de mensagem do módulo (guardados em config.templates quando personalizados)
const TPL_KEY = { confirmacao: 'expConfirmacao', followup: 'expFollowup', faltou: 'expFaltou' };
const TPL_TITULO = { confirmacao: 'Confirmação da aula', followup: 'Follow-up pós-aula', faltou: 'Remarcar quem faltou' };
const TPL_PADRAO = {
  expConfirmacao: 'Oi, {nome}! Aqui é da {arena}. Passando para lembrar que {aula} está marcada para {dia}, {data}, às {horario} ({turma}). {local}Leve roupa leve, água e protetor solar. Pode confirmar presença? Se precisar remarcar, é só responder.',
  expFollowup: 'Oi, {nome}! Aqui é da {arena}. Como foi {aula}? Se quiser continuar, a gente ajuda com a matrícula e escolhe a melhor turma. Qualquer dúvida é só responder.',
  expFaltou: 'Oi, {nome}! Aqui é da {arena}. Sentimos falta: {aula} era {dia}, {data}. Quer remarcar? Diga o melhor dia e horário que a gente encaixa.',
};
const TPL_VARS = [
  ['nome', 'Primeiro nome de quem recebe (responsável, se for menor)'], ['aluno', 'Primeiro nome do aluno'], ['aula', '"sua aula experimental" ou "a aula experimental de Fulano"'],
  ['arena', 'Nome da arena'], ['data', 'Data da aula'], ['dia', 'Dia da semana'], ['horario', 'Horário'], ['turma', 'Nome da turma'], ['modalidade', 'Modalidade'], ['local', 'Endereço da arena, se configurado'],
];

// ---------------- utilidades ----------------
const hojeISO = () => today();
const ehAberta = (e) => ABERTOS.includes(e.status);
const vieram = (e) => e.status === 'compareceu' || e.status === 'matriculou' || !!e.compareceuEm;
const limparObs = (obs) => String(obs || '').split('\n').filter((l) => !/^Menor de idade\. Responsável:/.test(l)).join('\n').trim();
function montarObs(obs, menor, resp, valor) {
  const l = [];
  if (menor) l.push(`Menor de idade. Responsável: ${resp}`);
  const u = String(obs || '').trim();
  if (valor && !/Valor da experimental:/.test(u)) l.push(`Valor da experimental: ${money(valor)} (receber no balcão)`);
  if (u) l.push(u);
  return l.join('\n');
}
const respDe = (e) => e.responsavel || (/^Menor de idade\. Responsável: (.*)$/m.exec(e.obs || '') || [])[1] || '';
const ehMenor = (e) => !!e.menor || /^Menor de idade\./m.test(e.obs || '');
const quando = (e, hoje) => `${DIAS_CURTO[dow(e.data)]}, ${fmtDM(e.data)}${e.horario ? ` · ${e.horario}` : ''}`;
function proximaAula(turma, desde = hojeISO()) {
  const dias = turma?.dias || [];
  if (!dias.length) return desde;
  for (let i = 0; i < 8; i++) { const d = addDays(desde, i); if (dias.includes(dow(d))) return d; }
  return desde;
}
function turmasOpcoes(selecionada) {
  return S.all('turmas').filter((t) => t.ativa !== false || t.id === selecionada).sort(byName)
    .map((t) => ({ v: t.id, l: `${t.nome} (${(t.dias || []).map((d) => DIAS_CURTO[d]).join('/')} ${t.inicio || ''})` }));
}
function origensOpcoes(atual) {
  const set = new Set([...ORIGENS_BASE, ...S.all('alunos').map((a) => a.origem), ...S.all('aulasExperimentais').map((e) => e.origem), atual].filter(Boolean));
  return [...set].map((o) => ({ v: o, l: o }));
}
function vagasInfo(turma, data, ignorarId) {
  const cfg = S.config();
  const cap = Number(turma.capacidade) || cfg.capacidadeTurma;
  const alunos = R.alunosDaTurma(turma, S.all('alunos')).length;
  const exps = S.all('aulasExperimentais').filter((e) => e.id !== ignorarId && e.turmaId === turma.id && e.data === data && e.status === 'agendada').length;
  return { cap, alunos, exps, livres: cap - alunos - exps };
}
const tel = (e) => e.telefone || '';
const msgVars = (e) => {
  const cfg = S.config(); const t = S.get('turmas', e.turmaId);
  const menor = ehMenor(e); const resp = respDe(e);
  const aluno = R.primeiroNome(e.nome);
  return {
    nome: R.primeiroNome(menor && resp ? resp : e.nome), aluno,
    aula: menor ? `a aula experimental de ${aluno}` : 'sua aula experimental',
    arena: cfg.arena, data: fmtDate(e.data), dia: NOME_DIA[dow(e.data)] || '', horario: e.horario || t?.inicio || 'horário a combinar',
    turma: t?.nome || 'turma a combinar', modalidade: t?.modalidade || 'aula', local: cfg.endereco ? `Endereço: ${cfg.endereco}. ` : '',
  };
};
const modeloAtual = (tipo) => S.config().templates[TPL_KEY[tipo]] ?? TPL_PADRAO[TPL_KEY[tipo]];
const alerta = (kind, text, ic = 'alert') => `<div class="alert alert-${kind}">${icon(ic, 18)}<div>${esc(text)}</div></div>`;

// ---------------- dados do funil ----------------
function followUps(hoje, lista) {
  return lista.filter((e) => e.status === 'compareceu' && !(e.contatos || []).some((c) => c.tipo === 'followup') && [1, 2].includes(diffDays(hoje, e.data)))
    .sort((a, b) => a.data.localeCompare(b.data));
}
function visiveis(lista, hoje) {
  const mesAtual = monthKey(hoje); const nq = norm(q.trim());
  return lista.filter((e) => {
    if (!e.data) return false;
    const noMes = monthKey(e.data) === ym;
    const aberta = ym === mesAtual && ehAberta(e);
    if (!noMes && !aberta) return false;
    if (!nq) return true;
    const t = S.get('turmas', e.turmaId);
    return norm(e.nome).includes(nq) || onlyDigits(e.telefone).includes(onlyDigits(nq) || '\u0000') || norm(t?.nome || '').includes(nq) || norm(e.origem).includes(nq);
  });
}
function estatisticas() {
  const lista = S.all('aulasExperimentais');
  const doMes = lista.filter((e) => e.data && monthKey(e.data) === ym);
  const comp = doMes.filter(vieram).length;
  const falt = doMes.filter((e) => e.status === 'faltou').length;
  const mat = doMes.filter((e) => e.status === 'matriculou').length;
  const ind = R.indicadores(ym, { alunos: S.all('alunos'), planos: S.all('planos'), mensalidades: S.all('mensalidades'), lancamentos: S.all('lancamentos'), experimentais: lista });
  const porOrigem = Object.entries(groupBy(doMes, (e) => e.origem || 'Não informado')).map(([origem, es]) => ({
    origem, total: es.length, vieram: es.filter(vieram).length, mat: es.filter((e) => e.status === 'matriculou').length,
  })).map((o) => ({ ...o, conv: pct(o.mat, o.total) })).sort((a, b) => b.total - a.total || b.mat - a.mat);
  return { total: doMes.length, comp, falt, mat, taxaComp: pct(comp, comp + falt), baseComp: comp + falt, conv: ind.conversaoPct, convVindos: pct(mat, comp), porOrigem };
}

// ---------------- cartões ----------------
function cardHTML(e, hoje) {
  const t = S.get('turmas', e.turmaId);
  const d = e.data ? diffDays(e.data, hoje) : 0;
  const tags = [];
  if (e.status === 'agendada') {
    if (d === 0) tags.push(pill('Hoje', 'warn'));
    else if (d === 1) tags.push(pill('Amanhã', 'info'));
    else if (d < 0) tags.push(pill('Já passou: registre se veio', 'danger'));
    if ((e.contatos || []).some((c) => c.tipo === 'confirmacao')) tags.push(pill('Confirmação enviada', 'ok'));
  }
  if (e.status === 'compareceu') {
    const dias = diffDays(hoje, e.data);
    if ((e.contatos || []).some((c) => c.tipo === 'followup')) tags.push(pill('Follow-up feito', 'ok'));
    else if (dias >= 1) tags.push(pill(`Veio há ${dias} dia${dias > 1 ? 's' : ''}, sem retorno`, dias >= 3 ? 'danger' : 'warn'));
  }
  if (ehMenor(e)) tags.push(pill('Menor de idade', 'muted'));
  if (e.origem) tags.push(pill(e.origem, 'muted'));
  const obs = limparObs(e.obs);
  const x = (act, label, o = {}) => btn(label, { kind: o.kind || 'ghost', ic: o.ic || '', small: true, title: o.title || '', data: { ex: act, id: e.id } });
  let acoes = '';
  if (e.status === 'agendada') acoes = x('compareceu', 'Compareceu', { kind: 'soft', ic: 'check' }) + x('faltou', 'Faltou') + x('wa-confirmacao', '', { ic: 'whats', title: 'Mensagem de confirmação pelo WhatsApp' });
  else if (e.status === 'compareceu') acoes = x('matricular', 'Matricular', { kind: 'primary', ic: 'plus' }) + x('wa-followup', '', { ic: 'whats', title: 'Mensagem de follow-up pelo WhatsApp' }) + x('perder', 'Perdido');
  else if (e.status === 'faltou') acoes = x('reagendar', 'Remarcar', { kind: 'soft', ic: 'calendar' }) + x('wa-faltou', '', { ic: 'whats', title: 'Mensagem para remarcar pelo WhatsApp' }) + x('perder', 'Perdido');
  else if (e.status === 'matriculou') acoes = e.alunoId && S.get('alunos', e.alunoId) ? x('aluno', 'Ver aluno', { ic: 'user' }) : '';
  else if (e.status === 'perdido') acoes = x('reagendar', 'Reabrir', { ic: 'refresh' });
  return `<article class="ex-card${e.status === 'agendada' && d === 0 ? ' ex-hoje' : ''}" data-id="${esc(e.id)}">
    <button type="button" class="ex-name" data-ex="abrir" data-id="${esc(e.id)}" title="Ver detalhes">${esc(e.nome)}</button>
    <div class="ex-line muted small">${esc(fmtPhone(tel(e)) || 'sem telefone')}</div>
    <div class="ex-line small">${esc(t?.nome || 'Turma não encontrada')}</div>
    <div class="ex-line small"><b>${esc(quando(e, hoje))}</b></div>
    ${tags.length ? `<div class="ex-tags">${tags.join('')}</div>` : ''}
    ${e.status === 'perdido' && e.motivoPerda ? `<div class="small muted">Motivo: ${esc(e.motivoPerda)}</div>` : ''}
    ${obs ? `<div class="ex-obs small muted">${esc(obs)}</div>` : ''}
    ${acoes ? `<div class="ex-actions">${acoes}</div>` : ''}
  </article>`;
}
const ordenar = (st, a, b) => (st === 'agendada' ? `${a.data}${a.horario || ''}`.localeCompare(`${b.data}${b.horario || ''}`) : `${b.data}${b.horario || ''}`.localeCompare(`${a.data}${a.horario || ''}`));
function boardHTML() {
  const hoje = hojeISO();
  const lista = visiveis(S.all('aulasExperimentais'), hoje);
  if (!lista.length) return `<div class="card"><div class="card-b">${empty(q ? 'Ninguém encontrado' : 'Nenhuma aula experimental neste mês', q ? 'Tente outro nome ou telefone.' : 'Agende a primeira aula experimental para começar o funil.', q ? '' : btn('Agendar experimental', { act: 'novo', kind: 'primary', ic: 'plus' }))}</div></div>`;
  return `<div class="ex-board">${COLUNAS.map((c) => {
    const es = lista.filter((e) => e.status === c.id).sort((a, b) => ordenar(c.id, a, b));
    return `<section class="ex-col${es.length ? '' : ' ex-col-empty'}" aria-label="${esc(c.l)}">
      <header class="ex-col-h"><span class="dot ex-dot-${c.kind}"></span><h3>${esc(c.l)}</h3>${pill(String(es.length), c.kind)}</header>
      <div class="ex-col-b">${es.length ? es.map((e) => cardHTML(e, hoje)).join('') : `<p class="muted small ex-nobody">Ninguém aqui.</p>`}</div>
    </section>`;
  }).join('')}</div>`;
}

// ---------------- formulários ----------------
function vagasHTML(turma, data, ignorarId) {
  if (!turma) return '';
  const out = [];
  const v = vagasInfo(turma, data, ignorarId);
  if (v.livres <= 0) out.push(alerta('warn', `Turma lotada: ${v.alunos} aluno${v.alunos === 1 ? '' : 's'} + ${v.exps} experimental${v.exps === 1 ? '' : 'is'} nesta data, para ${v.cap} vagas. Dá para agendar mesmo assim; combine com o professor.`));
  else out.push(alerta('info', `Vagas: ${v.livres} livre${v.livres === 1 ? '' : 's'} de ${v.cap} (${v.alunos} aluno${v.alunos === 1 ? '' : 's'}${v.exps ? ` e ${v.exps} experimental${v.exps === 1 ? '' : 'is'} agendada${v.exps === 1 ? '' : 's'} nesta data` : ''}).`, 'info'));
  if (data && (turma.dias || []).length && !turma.dias.includes(dow(data))) out.push(alerta('warn', `Esta turma não tem aula em ${NOME_DIA[dow(data)]}. Dias da turma: ${turma.dias.map((d) => DIAS_CURTO[d]).join(', ')}.`));
  return `<div class="stack-sm" style="margin-top:12px">${out.join('')}</div>`;
}

function abrirForm(e = null, pre = {}) {
  const hoje = hojeISO();
  const editando = !!e;
  const turmaPre = S.get('turmas', e?.turmaId || pre.turmaId);
  const dataIni = e?.data || pre.data || (turmaPre ? proximaAula(turmaPre) : '');
  const menor0 = e ? ehMenor(e) : false;
  const values = {
    nome: e?.nome || '', telefone: e?.telefone || '', origem: e?.origem || '', turmaId: e?.turmaId || pre.turmaId || '',
    data: dataIni, horario: e?.horario || turmaPre?.inicio || '', menor: menor0, responsavel: e ? respDe(e) : '', valor: '', obs: e ? limparObs(e.obs) : '',
  };
  const fields = [
    { name: 'nome', label: 'Nome de quem vai fazer a aula', type: 'text', required: true, span: 2 },
    { name: 'telefone', label: 'Telefone com DDD (WhatsApp)', type: 'tel', required: true, placeholder: '(31) 99999-9999' },
    { name: 'origem', label: 'Como conheceu a arena', type: 'select', placeholder: 'Não informado', options: origensOpcoes(values.origem) },
    { name: 'turmaId', label: 'Turma', type: 'select', required: true, placeholder: 'Escolha a turma', options: turmasOpcoes(values.turmaId), span: 2 },
    { name: 'data', label: 'Data da aula', type: 'date', required: true },
    { name: 'horario', label: 'Horário', type: 'time' },
    { name: 'menor', label: 'É menor de 18 anos (precisa de responsável)', type: 'checkbox', span: 2 },
    { name: 'responsavel', label: 'Nome do responsável', type: 'text', span: 2 },
    { name: 'valor', label: 'Valor combinado da aula (opcional)', type: 'money', hint: 'O sistema só anota o valor na observação. Receba no balcão e lance em Financeiro.', span: 2 },
    { name: 'obs', label: 'Observações', type: 'textarea', rows: 2, span: 3 },
  ];
  formModal({
    title: editando ? 'Editar aula experimental' : 'Agendar aula experimental', fields, values, cols: 2, size: 'md',
    submitLabel: editando ? 'Salvar alterações' : 'Agendar aula', bodyAfter: '<div id="ex-vagas"></div>',
    onOpen: (el) => {
      const g = (n) => el.querySelector(`#f_${n}`);
      let tocouData = !!dataIni && (editando || !!pre.data); let tocouHora = editando && !!e.horario;
      const pintaVagas = () => { el.querySelector('#ex-vagas').innerHTML = vagasHTML(S.get('turmas', g('turmaId').value), g('data').value, e?.id); };
      const pintaMenor = () => { g('responsavel').closest('.field').hidden = !g('menor').checked; };
      g('turmaId').addEventListener('change', () => {
        const t = S.get('turmas', g('turmaId').value);
        if (t) { if (!tocouHora) g('horario').value = t.inicio || ''; if (!tocouData) g('data').value = proximaAula(t); }
        pintaVagas();
      });
      g('data').addEventListener('change', () => { tocouData = true; pintaVagas(); });
      g('horario').addEventListener('input', () => { tocouHora = true; });
      g('menor').addEventListener('change', pintaMenor);
      pintaMenor(); pintaVagas();
    },
    onSave: async (v, close) => {
      const digitos = onlyDigits(v.telefone);
      if (digitos.length < 10 || digitos.length > 13) { toast('Informe o telefone com DDD, por exemplo (31) 99999-9999.', 'warn'); return false; }
      if (v.menor && !v.responsavel) { toast('Informe o nome do responsável, porque o aluno é menor de idade.', 'warn'); return false; }
      const turma = S.get('turmas', v.turmaId);
      if (!turma) { toast('Escolha a turma.', 'warn'); return false; }
      if (!editando && v.data < hoje) {
        const ok = await confirmBox({ title: 'Data no passado', message: `A data ${fmtDate(v.data)} já passou. Registrar assim mesmo? Depois marque se a pessoa compareceu.`, confirmLabel: 'Registrar' });
        if (!ok) return false;
      }
      const mudouTel = !editando || onlyDigits(e.telefone) !== digitos;
      if (mudouTel) {
        const repetida = S.all('aulasExperimentais').find((x) => x.id !== e?.id && x.status === 'agendada' && onlyDigits(x.telefone) === digitos);
        const aluno = S.all('alunos').find((a) => ['ativo', 'trancado'].includes(a.status) && (onlyDigits(a.telefone) === digitos || onlyDigits(a.responsavel?.telefone) === digitos));
        if (repetida || aluno) {
          const msg = repetida ? `Já existe uma experimental agendada para este telefone (${repetida.nome}, ${fmtDate(repetida.data)}).` : `Este telefone já é de um aluno (${aluno.nome}).`;
          const ok = await confirmBox({ title: 'Telefone já cadastrado', message: `${msg} Agendar mesmo assim?`, confirmLabel: 'Agendar mesmo assim' });
          if (!ok) return false;
        }
      }
      const vg = vagasInfo(turma, v.data, e?.id);
      if (vg.livres <= 0 && (!editando || e.turmaId !== v.turmaId || e.data !== v.data)) {
        const ok = await confirmBox({ title: 'Turma lotada', message: `A turma ${turma.nome} está lotada nesta data. Agendar mesmo assim?`, confirmLabel: 'Agendar mesmo assim' });
        if (!ok) return false;
      }
      const doc = {
        ...(e ? S.clone(e) : { status: 'agendada', contatos: [] }),
        nome: v.nome, telefone: v.telefone, origem: v.origem || '', turmaId: v.turmaId, data: v.data, horario: v.horario || turma.inicio || '',
        menor: !!v.menor, responsavel: v.menor ? v.responsavel : '', obs: montarObs(v.obs, v.menor, v.responsavel, v.valor),
      };
      try {
        await S.save('aulasExperimentais', doc);
        toast(editando ? 'Alterações salvas.' : `Aula agendada: ${doc.nome}, ${fmtDate(doc.data)}.`);
        if (v.valor) toast('O valor ficou só anotado na observação. Receba no balcão e lance em Financeiro.', 'warn', 5000);
        close();
      } catch (err) { console.error(err); toast('Não foi possível salvar. Tente de novo.', 'danger'); return false; }
    },
  });
}
nav.register('novaExperimental', (o = {}) => abrirForm(null, o || {}));

// ---------------- ações ----------------
async function marcar(id, status) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  try {
    await S.patch('aulasExperimentais', id, status === 'compareceu' ? { status, compareceuEm: e.compareceuEm || hojeISO() } : { status });
    toast(status === 'compareceu' ? `${e.nome} compareceu. Que tal fazer a matrícula agora?` : `${e.nome} marcado como faltou. Mande uma mensagem para remarcar.`);
  } catch (err) { console.error(err); toast('Não foi possível salvar. Tente de novo.', 'danger'); }
}
function reagendar(id) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  const turma = S.get('turmas', e.turmaId);
  const fields = [
    { name: 'turmaId', label: 'Turma', type: 'select', required: true, options: turmasOpcoes(e.turmaId), span: 2 },
    { name: 'data', label: 'Nova data', type: 'date', required: true },
    { name: 'horario', label: 'Horário', type: 'time' },
  ];
  formModal({
    title: e.status === 'perdido' ? 'Reabrir e agendar' : 'Remarcar aula', subtitle: e.nome, fields, size: 'sm', cols: 2, submitLabel: 'Remarcar',
    values: { turmaId: e.turmaId, data: e.data < hojeISO() ? (turma ? proximaAula(turma) : hojeISO()) : e.data, horario: e.horario || turma?.inicio || '' }, bodyAfter: '<div id="ex-vagas"></div>',
    onOpen: (el) => {
      const g = (n) => el.querySelector(`#f_${n}`);
      const pinta = () => { el.querySelector('#ex-vagas').innerHTML = vagasHTML(S.get('turmas', g('turmaId').value), g('data').value, e.id); };
      g('turmaId').addEventListener('change', () => { const t = S.get('turmas', g('turmaId').value); if (t) { g('horario').value = t.inicio || ''; g('data').value = proximaAula(t); } pinta(); });
      g('data').addEventListener('change', pinta); pinta();
    },
    onSave: async (v, close) => {
      const t = S.get('turmas', v.turmaId);
      const nota = `Remarcada de ${fmtDate(e.data)}`;
      try {
        await S.patch('aulasExperimentais', id, { status: 'agendada', turmaId: v.turmaId, data: v.data, horario: v.horario || t?.inicio || '', motivoPerda: '', obs: [String(e.obs || '').trim(), nota].filter(Boolean).join('\n') });
        toast(`Aula remarcada para ${fmtDate(v.data)}.`); close();
      } catch (err) { console.error(err); toast('Não foi possível remarcar. Tente de novo.', 'danger'); return false; }
    },
  });
}
function perder(id) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  formModal({
    title: 'Marcar como perdido', subtitle: e.nome, size: 'sm', cols: 1, submitLabel: 'Marcar como perdido',
    fields: [
      { name: 'motivo', label: 'Motivo', type: 'select', required: true, placeholder: 'Escolha o motivo', options: MOTIVOS.map((m) => ({ v: m, l: m })) },
      { name: 'detalhe', label: 'Detalhe (opcional)', type: 'textarea', rows: 2 },
    ],
    onSave: async (v, close) => {
      try {
        await S.patch('aulasExperimentais', id, { status: 'perdido', motivoPerda: v.motivo, perdidoEm: hojeISO(), obs: [String(e.obs || '').trim(), v.detalhe && `Perdido: ${v.detalhe}`].filter(Boolean).join('\n') });
        toast('Marcado como perdido. O motivo ficou registrado.'); close();
      } catch (err) { console.error(err); toast('Não foi possível salvar. Tente de novo.', 'danger'); return false; }
    },
  });
}
async function matricular(id) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  const dig = onlyDigits(e.telefone);
  const igual = dig && S.all('alunos').find((a) => ['ativo', 'trancado'].includes(a.status) && onlyDigits(a.telefone) === dig);
  if (igual) {
    const ok = await confirmBox({ title: 'Telefone já é de um aluno', message: `${igual.nome} já está matriculado com este telefone. Cadastrar um novo aluno mesmo assim?`, confirmLabel: 'Cadastrar mesmo assim' });
    if (!ok) return;
  }
  const menor = ehMenor(e); const resp = respDe(e);
  const prefill = {
    nome: e.nome, telefone: e.telefone, origem: e.origem || '', status: 'ativo', turmaIds: e.turmaId ? [e.turmaId] : [],
    observacoes: `Veio da aula experimental de ${fmtDate(e.data)}.`,
    ...(menor ? { responsavel: { nome: resp, telefone: e.telefone, cpf: '', email: '', parentesco: '' } } : {}),
    _aoSalvar: async (aluno) => {
      if (!aluno?.id) return;
      try { await S.patch('aulasExperimentais', id, { status: 'matriculou', alunoId: aluno.id, compareceuEm: e.compareceuEm || hojeISO() }); toast(`${aluno.nome || e.nome} matriculado. O funil foi atualizado.`); }
      catch (err) { console.error(err); toast('O aluno foi criado, mas não consegui atualizar o funil. Marque a experimental como matriculada.', 'warn'); }
    },
  };
  nav.open('novoAluno', prefill);
}
async function excluir(id) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  const ok = await confirmBox({ title: 'Excluir aula experimental', message: `Excluir o registro de ${e.nome} (${fmtDate(e.data)})? Isso não pode ser desfeito.`, confirmLabel: 'Excluir', danger: true });
  if (!ok) return;
  try { await S.remove('aulasExperimentais', id); toast('Registro excluído.'); } catch (err) { console.error(err); toast('Não foi possível excluir. Tente de novo.', 'danger'); }
}

// ---------------- WhatsApp (modal editável) ----------------
function abrirContato(id, tipo) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  const key = TPL_KEY[tipo];
  const vars = msgVars(e);
  const gerar = (tpl) => R.renderTemplate(tpl, vars);
  const ts = onlyDigits(e.telefone).length;
  const avs = [];
  if (!ts) avs.push(alerta('danger', 'Sem telefone cadastrado. Edite o registro para completar o contato.'));
  else if (ts < 10) avs.push(alerta('warn', 'O telefone parece incompleto (faltou o DDD?). Confira antes de enviar.'));
  if (tipo === 'followup' && e.status !== 'compareceu') avs.push(alerta('info', 'Este follow-up serve para quem já fez a aula. Confira se o status está certo.', 'info'));
  const hora = new Date().getHours();
  if (hora < 9 || hora >= 19) avs.push(alerta('warn', 'Fora do horário recomendado (9h às 19h). Se puder, envie no próximo horário comercial.', 'clock'));
  const chips = TPL_VARS.map(([k, t]) => `<button type="button" class="chip" data-v="${k}" title="${esc(t)}">{${k}}</button>`).join('');
  modal({
    title: TPL_TITULO[tipo], subtitle: `${e.nome} · ${fmtPhone(e.telefone) || 'sem telefone'}`, size: 'md',
    body: `<div class="stack-sm">${avs.join('')}
      <div class="field"><label for="ex-m-msg">Mensagem (pode editar antes de enviar)</label><textarea id="ex-m-msg" rows="6">${esc(gerar(modeloAtual(tipo)))}</textarea></div>
      <div class="ex-m-wa"></div>
      <ol class="muted small" style="margin:0;padding-left:20px"><li>Toque em "Abrir WhatsApp": a conversa abre com a mensagem pronta.</li><li>Envie a mensagem.</li><li>Volte e toque em "Registrar contato feito".</li></ol>
      <details class="ex-det"><summary class="small strong">Personalizar este modelo</summary>
        <div class="stack-sm" style="margin-top:8px">
          <div class="field"><label for="ex-m-tpl">Modelo (com variáveis)</label><textarea id="ex-m-tpl" rows="5">${esc(modeloAtual(tipo))}</textarea></div>
          <div class="chips" role="group" aria-label="Variáveis">${chips}</div>
          <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-m="salvar">Salvar como modelo padrão</button><button type="button" class="btn btn-ghost btn-sm" data-m="restaurar">Restaurar texto original</button></div>
          <p class="muted small">Ao mexer no modelo, a mensagem acima é refeita com os dados desta pessoa.</p>
        </div></details></div>`,
    actions: [
      { label: 'Fechar', kind: 'ghost' },
      { label: 'Copiar mensagem', kind: 'ghost', onClick: async (_c, el) => { await copyText(el.querySelector('#ex-m-msg').value); return false; } },
      {
        label: 'Registrar contato feito', kind: 'primary',
        onClick: async () => {
          try {
            const cur = S.get('aulasExperimentais', id);
            await S.patch('aulasExperimentais', id, { contatos: [...(cur.contatos || []), { tipo, data: hojeISO(), em: new Date().toISOString() }].slice(-20) });
            toast('Contato registrado.');
          } catch (err) { console.error(err); toast('Não foi possível registrar. Tente de novo.', 'danger'); return false; }
        },
      },
    ],
    onOpen: (el) => {
      const ta = el.querySelector('#ex-m-msg'); const tpl = el.querySelector('#ex-m-tpl'); const slot = el.querySelector('.ex-m-wa');
      const pinta = () => { slot.innerHTML = waButton(e.telefone, ta.value, 'Abrir WhatsApp', { small: false, kind: 'primary' }); };
      pinta();
      ta.addEventListener('input', pinta);
      tpl.addEventListener('input', () => { ta.value = gerar(tpl.value); pinta(); });
      el.addEventListener('click', async (ev) => {
        const c = ev.target.closest('[data-v]');
        if (c) {
          const v = `{${c.dataset.v}}`; const s = tpl.selectionStart ?? tpl.value.length; const en = tpl.selectionEnd ?? s;
          tpl.value = tpl.value.slice(0, s) + v + tpl.value.slice(en); tpl.focus(); tpl.setSelectionRange(s + v.length, s + v.length);
          tpl.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        const b = ev.target.closest('[data-m]');
        if (!b) return;
        const cfg = S.config();
        try {
          if (b.dataset.m === 'salvar') {
            if (!tpl.value.trim()) { toast('O modelo não pode ficar vazio.', 'warn'); return; }
            await S.saveConfig({ ...cfg, templates: { ...cfg.templates, [key]: tpl.value.trim() } });
            toast('Modelo salvo para as próximas mensagens.');
          } else {
            tpl.value = TPL_PADRAO[key]; tpl.dispatchEvent(new Event('input', { bubbles: true }));
            await S.saveConfig({ ...cfg, templates: { ...cfg.templates, [key]: TPL_PADRAO[key] } });
            toast('Modelo original restaurado.');
          }
        } catch (err) { console.error(err); toast('Não foi possível salvar o modelo. Tente de novo.', 'danger'); }
      });
    },
  });
}

// ---------------- detalhe ----------------
function abrirDetalhe(id) {
  const e = S.get('aulasExperimentais', id); if (!e) return;
  const t = S.get('turmas', e.turmaId);
  const x = (act, label, o = {}) => `<button type="button" class="btn btn-${o.kind || 'ghost'} btn-sm" data-x="${act}">${o.ic ? icon(o.ic, 14) : ''}<span>${esc(label)}</span></button>`;
  let btns = '';
  if (e.status === 'agendada') btns = x('compareceu', 'Compareceu', { kind: 'soft', ic: 'check' }) + x('faltou', 'Faltou') + x('reagendar', 'Remarcar', { ic: 'calendar' }) + x('wa-confirmacao', 'Confirmar pelo WhatsApp', { ic: 'whats' }) + x('perder', 'Perdido');
  else if (e.status === 'compareceu') btns = x('matricular', 'Matricular', { kind: 'primary', ic: 'plus' }) + x('wa-followup', 'Follow-up pelo WhatsApp', { ic: 'whats' }) + x('perder', 'Perdido') + x('faltou', 'Na verdade faltou');
  else if (e.status === 'faltou') btns = x('reagendar', 'Remarcar', { kind: 'soft', ic: 'calendar' }) + x('wa-faltou', 'Remarcar pelo WhatsApp', { ic: 'whats' }) + x('compareceu', 'Na verdade compareceu') + x('perder', 'Perdido');
  else if (e.status === 'matriculou') btns = e.alunoId && S.get('alunos', e.alunoId) ? x('aluno', 'Ver ficha do aluno', { ic: 'user' }) : '';
  else btns = x('reagendar', 'Reabrir e agendar', { ic: 'refresh' });
  const cts = (e.contatos || []).map((c) => `${c.tipo === 'confirmacao' ? 'Confirmação' : c.tipo === 'followup' ? 'Follow-up' : 'Remarcação'} em ${fmtDate(c.data)}`).join(' · ');
  const obs = limparObs(e.obs);
  modal({
    title: e.nome, subtitle: `Aula experimental · ${STATUS_L[e.status] || e.status}`, size: 'md',
    body: `<div class="stack-sm">
      <dl class="kv"><dt>Telefone</dt><dd>${esc(fmtPhone(e.telefone) || '—')}</dd>
      <dt>Turma</dt><dd>${esc(t?.nome || '—')}</dd>
      <dt>Quando</dt><dd>${esc(fmtDate(e.data))}${e.horario ? ` às ${esc(e.horario)}` : ''}</dd>
      <dt>Origem</dt><dd>${esc(e.origem || '—')}</dd>
      ${ehMenor(e) ? `<dt>Responsável</dt><dd>${esc(respDe(e) || '—')} <span class="muted small">(menor de idade)</span></dd>` : ''}
      ${e.motivoPerda ? `<dt>Motivo da perda</dt><dd>${esc(e.motivoPerda)}</dd>` : ''}
      ${cts ? `<dt>Contatos</dt><dd>${esc(cts)}</dd>` : ''}
      <dt>Observações</dt><dd style="white-space:pre-wrap">${esc(obs || '—')}</dd></dl>
      ${btns ? `<div class="row ex-detbtns">${btns}</div>` : ''}</div>`,
    actions: [{ label: 'Fechar', kind: 'ghost' }, { label: 'Excluir', kind: 'danger', onClick: (close) => { close(); excluir(id); return false; } }, { label: 'Editar', kind: 'primary', onClick: (close) => { close(); abrirForm(S.get('aulasExperimentais', id)); return false; } }],
    onOpen: (el, close) => {
      el.addEventListener('click', (ev) => { const b = ev.target.closest('[data-x]'); if (!b) return; close(); setTimeout(() => ACOES[b.dataset.x]?.(id), 40); });
    },
  });
}

const ACOES = {
  abrir: abrirDetalhe, compareceu: (id) => marcar(id, 'compareceu'), faltou: (id) => marcar(id, 'faltou'), reagendar, perder, matricular,
  'wa-confirmacao': (id) => abrirContato(id, 'confirmacao'), 'wa-followup': (id) => abrirContato(id, 'followup'), 'wa-faltou': (id) => abrirContato(id, 'faltou'),
  aluno: (id) => { const e = S.get('aulasExperimentais', id); if (e?.alunoId) nav.open('aluno', e.alunoId); },
};

// ---------------- tela ----------------
function followHTML(hoje) {
  const fu = followUps(hoje, S.all('aulasExperimentais'));
  const passadas = S.all('aulasExperimentais').filter((e) => e.status === 'agendada' && e.data < hoje).length;
  const out = [];
  if (fu.length) {
    out.push(`<div class="card ex-follow"><div class="card-b"><div class="row-between"><h3>Follow-up de hoje</h3>${pill(String(fu.length), 'warn')}</div>
      <p class="muted small">Vieram há 1 ou 2 dias e ainda não matricularam. Uma mensagem agora costuma decidir.</p>
      <div class="list" style="margin-top:6px">${fu.map((e) => {
    const t = S.get('turmas', e.turmaId); const dias = diffDays(hoje, e.data);
    return `<div class="li" style="padding-left:0;padding-right:0">${avatar(e.nome, 34)}<div class="grow"><b>${esc(e.nome)}</b><div class="muted small">${esc(t?.nome || '')} · veio ${dias === 1 ? 'ontem' : 'anteontem'}</div></div>
          ${btn('Follow-up', { kind: 'primary', ic: 'whats', small: true, data: { ex: 'wa-followup', id: e.id } })}${btn('Matricular', { ic: 'plus', small: true, data: { ex: 'matricular', id: e.id } })}</div>`;
  }).join('')}</div></div></div>`);
  }
  if (passadas) out.push(alerta('warn', `${passadas} aula${passadas > 1 ? 's' : ''} já passou e ainda está como Agendada. Marque quem compareceu e quem faltou para o funil ficar certo.`, 'clock'));
  return out.length ? `<div class="stack-sm ex-gap">${out.join('')}</div>` : '';
}
function origemHTML(st) {
  if (!st.porOrigem.length) return '';
  const max = Math.max(...st.porOrigem.map((o) => o.total), 1);
  return section('Conversão por origem', `<div class="scroll-x"><table class="tbl"><thead><tr><th>Origem</th><th class="num">Agendadas</th><th class="num">Vieram</th><th class="num">Matricularam</th><th>Conversão</th></tr></thead><tbody>${st.porOrigem.map((o) => `<tr>
    <td>${esc(o.origem)}</td><td class="num">${o.total}</td><td class="num">${o.vieram}</td><td class="num">${o.mat}</td>
    <td><div class="row" style="flex-wrap:nowrap;gap:8px"><div style="width:90px">${bar(o.mat, o.total, o.conv >= 30 ? 'brand' : 'info')}</div><b class="num">${o.conv}%</b></div></td></tr>`).join('')}</tbody></table></div>
    <p class="muted small" style="margin-top:8px">Conversão = matricularam ÷ agendadas no mês, o mesmo cálculo do Painel.</p>`, '', 'ex-gap');
}

export const view = {
  id: 'experimentais', label: 'Experimentais', icon: 'star', group: 'Alunos',
  badge: () => { try { const h = hojeISO(); return S.all('aulasExperimentais').filter((e) => e.status === 'agendada' && e.data === h).length; } catch { return 0; } },
  render(root) {
    const hoje = hojeISO();
    const st = estatisticas();
    root.innerHTML = `<div class="ex-wrap">${pageHead('Aulas experimentais', 'Do primeiro contato até a matrícula: agende, registre quem veio e faça o follow-up.', btn('Agendar experimental', { act: 'novo', kind: 'primary', ic: 'plus' }))}
      <div class="toolbar">
        <div class="row" style="gap:6px;flex-wrap:nowrap">${btn('', { act: 'mes-ant', ic: 'chevL', title: 'Mês anterior' })}
          <label class="ex-sr" for="ex-mes">Mês</label><input type="month" id="ex-mes" value="${esc(ym)}" style="width:auto">
          ${btn('', { act: 'mes-prox', ic: 'chevR', title: 'Próximo mês' })}</div>
        <div class="search">${icon('search', 16)}<input id="ex-q" type="search" placeholder="Buscar nome, telefone ou turma" value="${esc(q)}" aria-label="Buscar experimental"></div>
      </div>
      <p class="muted small" style="margin:-4px 0 12px">Mostrando ${esc(fmtMonth(ym))}${ym === monthKey(hoje) ? ', mais as experimentais abertas de outros meses' : ''}.</p>
      <div class="ex-kpis">
        ${kpi({ label: 'Agendadas no mês', value: String(st.total), sub: `${st.total - st.comp - st.falt > 0 ? `${st.total - st.comp - st.falt} sem resultado ainda` : 'todas com resultado'}`, kind: 'info', icon: 'calendar' })}
        ${kpi({ label: 'Compareceram', value: String(st.comp), sub: `${st.falt} faltaram`, kind: 'brand', icon: 'check' })}
        ${kpi({ label: 'Matricularam', value: String(st.mat), sub: st.comp ? `${st.convVindos}% de quem veio` : 'ainda ninguém veio', kind: 'ok', icon: 'user' })}
        ${kpi({ label: 'Taxa de comparecimento', value: `${st.taxaComp}%`, sub: st.baseComp ? `${st.comp} de ${st.baseComp} que tinham data` : 'sem aulas realizadas', kind: st.taxaComp >= 70 || !st.baseComp ? 'ok' : 'warn', icon: 'chart' })}
        ${kpi({ label: 'Taxa de conversão', value: `${st.conv}%`, sub: 'matricularam ÷ agendadas', kind: st.conv >= 30 ? 'ok' : 'warn', icon: 'star' })}
      </div>
      ${followHTML(hoje)}
      <div class="ex-gap" id="ex-res">${boardHTML()}</div>
      ${origemHTML(st)}</div>`;
    if (bound.has(root)) return; bound.add(root);
    const redraw = () => view.render(root);
    on(root, 'click', '[data-act="novo"]', () => abrirForm());
    on(root, 'click', '[data-ex]', (_e, el) => ACOES[el.dataset.ex]?.(el.dataset.id));
    on(root, 'click', '[data-act="mes-ant"]', () => { ym = addMonths(ym, -1); redraw(); });
    on(root, 'click', '[data-act="mes-prox"]', () => { ym = addMonths(ym, 1); redraw(); });
    on(root, 'change', '#ex-mes', (_e, el) => { if (/^\d{4}-\d{2}$/.test(el.value)) { ym = el.value; redraw(); } });
    root.addEventListener('input', debounce((e) => {
      if (e.target.id === 'ex-q') { q = e.target.value; const r = root.querySelector('#ex-res'); if (r) r.innerHTML = boardHTML(); }
    }, 120));
  },
};

export const css = `
.ex-gap { margin-top: 16px; }
.ex-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ex-kpis { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
.ex-follow { border-left: 4px solid var(--sun); }
.ex-board { display: grid; gap: 12px; grid-template-columns: repeat(5, minmax(0, 1fr)); align-items: start; }
.ex-col { background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r); min-width: 0; }
.ex-col-h { display: flex; align-items: center; gap: 7px; padding: 10px 12px 6px; }
.ex-col-h h3 { font-size: 16px; flex: 1; }
.ex-col-b { display: flex; flex-direction: column; gap: 8px; padding: 6px 8px 10px; }
.ex-nobody { text-align: center; padding: 10px 0; margin: 0; }
.ex-dot-info { background: var(--info); } .ex-dot-brand { background: var(--brand); } .ex-dot-ok { background: var(--ok); } .ex-dot-warn { background: var(--sun); } .ex-dot-muted { background: var(--line-2); }
.ex-card { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 9px 10px; display: flex; flex-direction: column; gap: 3px; min-width: 0; box-shadow: var(--shadow); }
.ex-hoje { border-left: 4px solid var(--sun); }
.ex-name { background: none; border: 0; padding: 0; font: 600 15px var(--f-body); color: var(--ink); text-align: left; cursor: pointer; overflow-wrap: anywhere; min-height: 24px; }
.ex-name:hover { color: var(--brand); text-decoration: underline; }
.ex-line { overflow-wrap: anywhere; }
.ex-tags { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 3px; }
.ex-tags .pill { white-space: normal; }
.ex-obs { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ex-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.ex-actions .btn { min-height: 36px; }
.ex-detbtns .btn { min-height: 36px; }
.ex-m-wa .btn { width: 100%; }
.ex-det summary { cursor: pointer; padding: 6px 0; }
@media (max-width: 1180px) {
  .ex-board { grid-template-columns: minmax(0, 1fr); }
  .ex-col-empty { display: none; }
  .ex-col-b { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr)); }
}
.ex-wrap input[type=search] { width: 100%; font: 400 15px var(--f-body); color: var(--ink); background: var(--surface); border: 1px solid var(--line-2); border-radius: 9px; padding: 8px 11px 8px 34px; min-height: 38px; }
`;
