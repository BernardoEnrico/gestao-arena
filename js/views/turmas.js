// Turmas: grade semanal, lista de turmas, detalhe (alunos, lista de espera, histórico) e professores com repasse.
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, fmtDate, fmtMonth, norm, debounce, byName, DIAS, DIAS_CURTO, today, dow, monthKey, addMonths, dueDate, round2, sum, waLink, fmtPhone, onlyDigits,
} from '../util.js';
import {
  icon, pageHead, kpi, pill, empty, btn, on, formModal, confirmBox, toast, modal, section, tabsHTML, bar, avatar, exportCSV,
} from '../ui.js';
import * as R from '../rules.js';

// ---------------------------------------------------------------- estado do módulo
let tab = 'grade'; // grade | turmas | professores
let fQuadra = '', fProf = '', fNivel = '', fAtiva = 'ativas', q = '';
let mesRep = monthKey(today());
const bound = new WeakSet();

const ORDEM = [1, 2, 3, 4, 5, 6, 0]; // segunda a domingo
const STATUS_PRES = { realizada: ['Realizada', 'ok'], 'cancelada-chuva': ['Chuva', 'info'], 'cancelada-outro': ['Cancelada', 'warn'], feriado: ['Feriado', 'muted'] };

// ---------------------------------------------------------------- helpers de turma
const diasOrdenados = (dias) => [...(dias || [])].sort((a, b) => ORDEM.indexOf(a) - ORDEM.indexOf(b));
const diasLabel = (t) => (t.dias?.length ? diasOrdenados(t.dias).map((d) => DIAS_CURTO[d]).join('/') : 'Sem dias');
const horario = (t) => `${t.inicio || '--:--'}–${t.fim || '--:--'}`;
const quando = (t) => `${diasLabel(t)} · ${horario(t)}`;
const dividemDia = (a, b) => (a.dias || []).some((d) => (b.dias || []).includes(d));
const choqueTurmas = (a, b) => a.id !== b.id && dividemDia(a, b) && !!a.inicio && !!a.fim && !!b.inicio && !!b.fim && R.sobrepoe(a.inicio, a.fim, b.inicio, b.fim);
const ehInfantil = (t) => t.infantil === true || /infantil|kids|mirim|crian/.test(norm(t.nome));
const capacidadeDe = (t, cfg) => Number(t.capacidade) || cfg.capacidadeTurma;
const minimoDe = (t, cfg) => Number(t.minimo) || cfg.minimoTurma || 0;
const ativaOk = (t) => t.ativa !== false;
const ordenaTurmas = (a, b) => {
  const da = ORDEM.indexOf(diasOrdenados(a.dias)[0] ?? 9), db = ORDEM.indexOf(diasOrdenados(b.dias)[0] ?? 9);
  return (da < 0 ? 9 : da) - (db < 0 ? 9 : db) || String(a.inicio).localeCompare(String(b.inicio)) || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
};
const pagamentoLabel = (p) => {
  const v = Number(p?.valor) || 0;
  if (p?.tipo === 'fixo') return `Fixo ${money(v)}/mês`;
  if (p?.tipo === 'percentual') return `${String(v).replace('.', ',')}% da receita`;
  return `${money(v)} por aula`;
};

// Reúne tudo que as telas precisam em uma única passada (alunos por turma, fila, conflitos e alertas).
function dados() {
  const cfg = S.config();
  const turmas = S.all('turmas');
  const alunos = S.all('alunos');
  const profs = S.all('professores');
  const presencas = S.all('presencas');
  const fila = S.all('listaEspera');
  const planos = S.all('planos');
  const quadras = cfg.quadras || [];
  const turmaMap = new Map(turmas.map((t) => [t.id, t]));
  const profMap = new Map(profs.map((p) => [p.id, p]));
  const quadraMap = new Map(quadras.map((x) => [x.id, x]));
  const membros = new Map();
  for (const a of alunos) {
    if (!['ativo', 'experimental'].includes(a.status)) continue;
    for (const id of a.turmaIds || []) { if (!membros.has(id)) membros.set(id, []); membros.get(id).push(a); }
  }
  const filaAg = new Map(), filaCh = new Map();
  for (const e of fila.slice().sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)))) {
    const m = e.status === 'aguardando' ? filaAg : e.status === 'chamado' ? filaCh : null;
    if (!m) continue;
    if (!m.has(e.turmaId)) m.set(e.turmaId, []);
    m.get(e.turmaId).push(e);
  }
  const ativas = turmas.filter(ativaOk);
  // alunos em duas turmas no mesmo horário
  const choques = new Map(); // alunoId -> [{a,b}]
  const choquePorTurma = new Map(); // turmaId -> Set(alunoId)
  for (const a of alunos) {
    if (!['ativo', 'experimental'].includes(a.status)) continue;
    const ts = (a.turmaIds || []).map((id) => turmaMap.get(id)).filter((t) => t && ativaOk(t));
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      if (!choqueTurmas(ts[i], ts[j])) continue;
      if (!choques.has(a.id)) choques.set(a.id, []);
      choques.get(a.id).push({ a: ts[i], b: ts[j] });
      for (const t of [ts[i], ts[j]]) { if (!choquePorTurma.has(t.id)) choquePorTurma.set(t.id, new Set()); choquePorTurma.get(t.id).add(a.id); }
    }
  }
  const infos = new Map();
  for (const t of turmas) {
    const mem = membros.get(t.id) || [];
    const cap = capacidadeDe(t, cfg), min = minimoDe(t, cfg), ocup = mem.length;
    const ativa = ativaOk(t);
    const prof = profMap.get(t.professorId) || null;
    const conflQ = ativa && t.quadraId ? ativas.filter((o) => o.quadraId === t.quadraId && choqueTurmas(t, o)) : [];
    const conflP = ativa && t.professorId ? ativas.filter((o) => o.professorId === t.professorId && choqueTurmas(t, o)) : [];
    const ag = filaAg.get(t.id) || [];
    const status = !ativa ? 'inativa' : ocup >= cap ? 'lotada' : ocup < min ? 'abaixo' : 'ok';
    const alertas = [];
    if (ativa) {
      if (status === 'lotada') alertas.push({ k: 'lotada', kind: 'info', txt: ocup > cap ? `Lotada (${ocup - cap} acima)` : 'Lotada' + (ag.length ? ` · ${ag.length} na fila` : '') });
      if (status === 'abaixo') alertas.push({ k: 'abaixo', kind: 'danger', txt: `Abaixo do mínimo (${ocup} de ${min})` });
      if (!t.professorId) alertas.push({ k: 'semprof', kind: 'warn', txt: 'Sem professor' });
      else if (!prof) alertas.push({ k: 'semprof', kind: 'warn', txt: 'Professor não encontrado' });
      else if (prof.ativo === false) alertas.push({ k: 'profinativo', kind: 'warn', txt: 'Professor inativo' });
      if (conflQ.length) alertas.push({ k: 'conflq', kind: 'danger', txt: `Conflito de quadra com ${conflQ.map((x) => x.nome).join(', ')}` });
      if (conflP.length) alertas.push({ k: 'conflp', kind: 'danger', txt: `Professor em outra turma no mesmo horário (${conflP.map((x) => x.nome).join(', ')})` });
      if (!(t.dias || []).length) alertas.push({ k: 'semdias', kind: 'warn', txt: 'Sem dias definidos' });
      if (!t.quadraId) alertas.push({ k: 'semquadra', kind: 'warn', txt: 'Sem quadra' });
      const nc = choquePorTurma.get(t.id)?.size || 0;
      if (nc) alertas.push({ k: 'choque', kind: 'warn', txt: `${nc} aluno${nc > 1 ? 's' : ''} com choque de horário` });
    }
    infos.set(t.id, { t, mem, cap, min, ocup, vagas: cap - ocup, status, ativa, prof, conflQ, conflP, fila: ag, chamados: filaCh.get(t.id) || [], alertas, infantil: ehInfantil(t) });
  }
  // alunos ativos sem turma ativa (ignora planos avulsos/personal, que não têm turma fixa)
  const semTurma = alunos.filter((a) => {
    if (a.status !== 'ativo') return false;
    const pl = planos.find((p) => p.id === a.planoId);
    if (pl && pl.tipo !== 'mensal') return false;
    return !(a.turmaIds || []).some((id) => { const t = turmaMap.get(id); return t && ativaOk(t); });
  });
  return { cfg, turmas, alunos, profs, presencas, fila, planos, quadras, turmaMap, profMap, quadraMap, infos, choques, semTurma, ativas };
}

// versão barata para o selo do menu
function contarAlertas() {
  const cfg = S.config();
  const contagem = new Map();
  for (const a of S.all('alunos')) {
    if (!['ativo', 'experimental'].includes(a.status)) continue;
    for (const id of a.turmaIds || []) contagem.set(id, (contagem.get(id) || 0) + 1);
  }
  const comFila = new Set(S.all('listaEspera').filter((e) => e.status === 'aguardando').map((e) => e.turmaId));
  let n = 0;
  for (const t of S.all('turmas')) {
    if (!ativaOk(t)) continue;
    const oc = contagem.get(t.id) || 0;
    if (oc >= capacidadeDe(t, cfg) ? comFila.has(t.id) : oc < minimoDe(t, cfg)) n++;
  }
  return n;
}

function filtrar(d) {
  return d.turmas.filter((t) => {
    if (fAtiva === 'ativas' && !ativaOk(t)) return false;
    if (fAtiva === 'inativas' && ativaOk(t)) return false;
    if (fQuadra && t.quadraId !== fQuadra) return false;
    if (fProf === '__sem') { if (t.professorId) return false; } else if (fProf && t.professorId !== fProf) return false;
    if (fNivel && t.nivel !== fNivel) return false;
    return true;
  }).sort(ordenaTurmas);
}

// ---------------------------------------------------------------- blocos visuais
const classeStatus = (i) => (!i.ativa ? 'tur-off' : i.status === 'lotada' ? 'tur-lot' : i.status === 'abaixo' ? 'tur-low' : 'tur-ok');
const primeiro = (n) => String(n || '').trim().split(/\s+/)[0] || '';

function bloco(t, d, completo) {
  const i = d.infos.get(t.id);
  const quadra = d.quadraMap.get(t.quadraId)?.nome || 'Sem quadra';
  const prof = i.prof ? primeiro(i.prof.nome) : 'Sem professor';
  const conf = i.conflQ.length || i.conflP.length;
  const lbl = `${t.nome}, ${quando(t)}, ${t.nivel || ''}, ${i.prof?.nome || 'sem professor'}, ${quadra}, ${i.ocup} de ${i.cap} alunos`;
  return `<button type="button" class="tur-blk ${classeStatus(i)}" data-act="abrir" data-id="${esc(t.id)}" title="${esc(lbl)}" aria-label="${esc(lbl)}">
    <span class="tur-blk-t">${esc(horario(t))}</span>
    ${completo ? `<b class="tur-blk-n">${esc(t.nome)}</b>` : ''}
    <span class="tur-blk-top"><span class="tur-blk-l">${esc(t.nivel || '—')}${i.infantil ? ' · Infantil' : ''}</span><span class="tur-blk-o">${i.ocup}/${i.cap}</span></span>
    <span class="tur-blk-s${!i.prof || i.prof.ativo === false ? ' tur-warn' : ''}">${esc(prof)} · ${esc(quadra)}</span>
    ${conf ? `<span class="tur-blk-c">${icon('alert', 12)} Conflito</span>` : ''}
  </button>`;
}

function gradeHTML(lista, d) {
  if (!lista.length) {
    return empty('Nenhuma turma encontrada', d.turmas.length ? 'Mude os filtros para ver outras turmas.' : 'Cadastre a primeira turma para montar a grade de horários.', btn('Nova turma', { act: 'nova', kind: 'primary', ic: 'plus' }));
  }
  const horas = [...new Set(lista.map((t) => t.inicio || ''))].sort();
  const cnt = Object.fromEntries(ORDEM.map((dia) => [dia, lista.filter((t) => (t.dias || []).includes(dia)).length]));
  const semDia = lista.filter((t) => !(t.dias || []).length);
  let g = `<div class="tur-th"></div>${ORDEM.map((dia) => `<div class="tur-th${cnt[dia] ? '' : ' tur-th-off'}">${DIAS_CURTO[dia]}<small>${cnt[dia] ? `${cnt[dia]} turma${cnt[dia] > 1 ? 's' : ''}` : 'sem aulas'}</small></div>`).join('')}`;
  for (const h of horas) {
    g += `<div class="tur-time">${esc(h || '--:--')}</div>`;
    for (const dia of ORDEM) {
      const ts = lista.filter((t) => (t.inicio || '') === h && (t.dias || []).includes(dia));
      g += `<div class="tur-cell">${ts.map((t) => bloco(t, d, false)).join('')}</div>`;
    }
  }
  const dias = ORDEM.map((dia) => {
    const ts = lista.filter((t) => (t.dias || []).includes(dia)).sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
    return `<div class="tur-day"><h3>${DIAS[dia]}<small>${ts.length ? `${ts.length} turma${ts.length > 1 ? 's' : ''}` : ''}</small></h3>${ts.length ? ts.map((t) => bloco(t, d, true)).join('') : '<p class="muted small">Sem aulas neste dia.</p>'}</div>`;
  }).join('');
  return `<div class="tur-legend small muted"><span><i class="dot tur-d-ok"></i> Vagas disponíveis</span><span><i class="dot tur-d-lot"></i> Lotada</span><span><i class="dot tur-d-low"></i> Abaixo do mínimo</span><span>Número no canto: alunos/capacidade</span></div>
    <div class="scroll-x tur-gridwrap"><div class="tur-grid" role="group" aria-label="Grade semanal de turmas">${g}</div></div>
    <div class="tur-days">${dias}</div>
    ${semDia.length ? `<div class="alert alert-warn" style="margin-top:12px">${icon('alert', 16)}<div>Turmas sem dias definidos (não aparecem na grade): ${semDia.map((t) => `<button type="button" class="btn btn-link" data-act="abrir" data-id="${esc(t.id)}">${esc(t.nome)}</button>`).join(' ')}</div></div>` : ''}`;
}

function cartao(t, d) {
  const i = d.infos.get(t.id);
  const quadra = d.quadraMap.get(t.quadraId)?.nome || 'Sem quadra';
  const kind = i.status === 'lotada' ? 'info' : i.status === 'abaixo' ? 'danger' : 'brand';
  const vagasTxt = !i.ativa ? 'Turma inativa' : i.vagas > 0 ? `${i.vagas} vaga${i.vagas > 1 ? 's' : ''}` : i.vagas === 0 ? 'Sem vagas' : `${-i.vagas} acima da capacidade`;
  return `<article class="card tur-card ${i.ativa ? '' : 'tur-card-off'}" data-act="abrir" data-id="${esc(t.id)}">
    <div class="card-b stack-sm">
      <div class="row-between" style="align-items:flex-start">
        <div class="grow"><button type="button" class="tur-title" data-act="abrir" data-id="${esc(t.id)}">${esc(t.nome)}</button>
          <div class="chips" style="margin-top:4px">${pill(t.modalidade || 'Sem modalidade', 'brand')}${pill(t.nivel || 'Sem nível', 'muted')}${i.infantil ? pill('Infantil', 'info') : ''}${i.ativa ? '' : pill('Inativa', 'muted')}</div></div>
        <div class="tur-occ num"><b>${i.ocup}</b><span>/${i.cap}</span></div>
      </div>
      <dl class="tur-kv">
        <dt>${icon('clock', 14)}</dt><dd>${esc(quando(t))}</dd>
        <dt>${icon('user', 14)}</dt><dd class="${!i.prof || i.prof.ativo === false ? 'tur-warn' : ''}">${esc(i.prof ? i.prof.nome + (i.prof.ativo === false ? ' (inativo)' : '') : 'Sem professor')}</dd>
        <dt>${icon('pin', 14)}</dt><dd>${esc(quadra)}</dd>
      </dl>
      ${bar(Math.min(i.ocup, i.cap), i.cap, kind)}
      <div class="row-between small"><span class="muted">${i.ocup} aluno${i.ocup === 1 ? '' : 's'} · ${vagasTxt}${i.fila.length ? ` · ${i.fila.length} na fila` : ''}</span><span class="muted">Mín. ${i.min}</span></div>
      ${i.alertas.length ? `<div class="chips">${i.alertas.map((a) => pill(a.txt, a.kind)).join('')}</div>` : ''}
      <div class="row" style="margin-top:2px">
        ${btn('Chamada', { act: 'chamada', ic: 'checkSquare', small: true, data: { id: t.id } })}
        ${btn('Editar', { act: 'editar', ic: 'edit', small: true, data: { id: t.id } })}
      </div>
    </div></article>`;
}

function alertasGlobaisHTML(d) {
  const ativas = d.ativas;
  const I = (t) => d.infos.get(t.id);
  const link = (t, txt) => `<button type="button" class="btn btn-link" data-act="abrir" data-id="${esc(t.id)}">${esc(txt || t.nome)}</button>`;
  const grupo = (kind, ic, titulo, itens) => `<div class="alert alert-${kind}">${icon(ic, 18)}<div class="grow"><b>${titulo}</b><div>${itens}</div></div></div>`;
  const out = [];
  const lotadasFila = ativas.filter((t) => I(t).status === 'lotada' && I(t).fila.length);
  if (lotadasFila.length) out.push(grupo('info', 'users', `${lotadasFila.length} turma${lotadasFila.length > 1 ? 's' : ''} lotada${lotadasFila.length > 1 ? 's' : ''} com lista de espera`, lotadasFila.map((t) => link(t, `${t.nome} (${I(t).fila.length} na fila)`)).join(' ')));
  const vagaComFila = ativas.filter((t) => I(t).vagas > 0 && I(t).fila.length);
  if (vagaComFila.length) out.push(grupo('ok', 'whats', 'Vaga aberta com gente esperando', vagaComFila.map((t) => link(t, `${t.nome}: chamar ${primeiro(I(t).fila[0].nome)}`)).join(' ')));
  const abaixo = ativas.filter((t) => I(t).status === 'abaixo');
  if (abaixo.length) out.push(grupo('danger', 'alert', `${abaixo.length} turma${abaixo.length > 1 ? 's' : ''} abaixo do mínimo de alunos`, abaixo.map((t) => link(t, `${t.nome} (${I(t).ocup}/${I(t).min})`)).join(' ')));
  const semProf = ativas.filter((t) => I(t).alertas.some((a) => a.k === 'semprof' || a.k === 'profinativo'));
  if (semProf.length) out.push(grupo('warn', 'user', 'Turmas sem professor ativo', semProf.map((t) => link(t, `${t.nome}${I(t).alertas.some((a) => a.k === 'profinativo') ? ' (professor inativo)' : ''}`)).join(' ')));
  const confl = ativas.filter((t) => I(t).conflQ.length || I(t).conflP.length);
  if (confl.length) out.push(grupo('danger', 'alert', 'Conflito de horário entre turmas', confl.map((t) => link(t, `${t.nome} (${I(t).conflQ.length ? 'quadra' : 'professor'})`)).join(' ')));
  if (d.choques.size) {
    const itens = [...d.choques.entries()].slice(0, 8).map(([id, ps]) => `<button type="button" class="btn btn-link" data-act="aluno" data-id="${esc(id)}">${esc(d.alunos.find((a) => a.id === id)?.nome || 'Aluno')} (${esc(ps[0].a.nome)} e ${esc(ps[0].b.nome)})</button>`).join(' ');
    out.push(grupo('warn', 'alert', `${d.choques.size} aluno${d.choques.size > 1 ? 's' : ''} em duas turmas no mesmo horário`, itens + (d.choques.size > 8 ? ` e mais ${d.choques.size - 8}.` : '')));
  }
  if (d.semTurma.length) out.push(`<div class="alert alert-warn">${icon('users', 18)}<div class="grow"><b>${d.semTurma.length} aluno${d.semTurma.length > 1 ? 's ativos' : ' ativo'} sem turma</b><div class="small">${esc(d.semTurma.slice(0, 4).map((a) => a.nome).join(', '))}${d.semTurma.length > 4 ? ' e outros' : ''}</div></div>${btn('Ver em Alunos', { act: 'ver-sem-turma', small: true })}</div>`);
  return out.length ? `<div class="stack-sm tur-alerts">${out.join('')}</div>` : '';
}

// ---------------------------------------------------------------- aba Turmas / grade
function filtrosHTML(d, comBusca) {
  const quadras = d.quadras;
  const niveis = d.cfg.niveis || [];
  const sel = (id, label, valor, opts) => `<label class="tur-flt"><span>${label}</span><select id="${id}">${opts.map((o) => `<option value="${esc(o.v)}"${String(o.v) === String(valor) ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select></label>`;
  return `<div class="toolbar tur-toolbar">
    ${comBusca ? `<div class="search">${icon('search', 16)}<input id="tur-q" type="search" placeholder="Buscar turma, professor ou quadra" value="${esc(q)}" aria-label="Buscar turma, professor ou quadra"></div>` : ''}
    ${sel('tur-fq', 'Quadra', fQuadra, [{ v: '', l: 'Todas' }, ...quadras.map((x) => ({ v: x.id, l: x.nome }))])}
    ${sel('tur-fp', 'Professor', fProf, [{ v: '', l: 'Todos' }, { v: '__sem', l: 'Sem professor' }, ...d.profs.slice().sort(byName).map((p) => ({ v: p.id, l: p.nome + (p.ativo === false ? ' (inativo)' : '') }))])}
    ${sel('tur-fn', 'Nível', fNivel, [{ v: '', l: 'Todos' }, ...niveis.map((n) => ({ v: n, l: n }))])}
    ${sel('tur-fa', 'Situação', fAtiva, [{ v: 'ativas', l: 'Ativas' }, { v: 'inativas', l: 'Inativas' }, { v: 'todas', l: 'Todas' }])}
  </div>`;
}

function listaCartoes(d) {
  let lista = filtrar(d);
  if (q.trim()) {
    const n = norm(q);
    lista = lista.filter((t) => norm([t.nome, t.nivel, t.modalidade, d.profMap.get(t.professorId)?.nome, d.quadraMap.get(t.quadraId)?.nome, diasLabel(t)].join(' ')).includes(n));
  }
  if (!lista.length) return empty('Nenhuma turma encontrada', d.turmas.length ? 'Tente outra busca ou mude os filtros.' : 'Cadastre a primeira turma da arena.', d.turmas.length ? '' : btn('Nova turma', { act: 'nova', kind: 'primary', ic: 'plus' }));
  return `<div class="tur-cards">${lista.map((t) => cartao(t, d)).join('')}</div>`;
}

// ---------------------------------------------------------------- formulário de turma
function avaliarForm(v, dias, editId, d) {
  const erros = [], avisos = [];
  const cap = Number(v.capacidade);
  if (!dias.length) erros.push('Escolha pelo menos um dia da semana.');
  if (v.inicio && v.fim && v.fim <= v.inicio) erros.push('O horário de fim precisa ser depois do início.');
  if (!(cap >= 1)) erros.push('A capacidade precisa ser de pelo menos 1 aluno.');
  else if (v.minimo !== '' && v.minimo !== undefined && Number(v.minimo) > cap) erros.push('O mínimo não pode ser maior que a capacidade.');
  if (v.inicio && v.fim && v.fim > v.inicio && dias.length) {
    const cand = { id: editId || '__novo', dias, inicio: v.inicio, fim: v.fim };
    if (v.ativa) {
      for (const o of d.ativas) {
        if (o.id === editId || !choqueTurmas(cand, o)) continue;
        if (v.quadraId && o.quadraId === v.quadraId) avisos.push(`Conflito de quadra: "${o.nome}" (${quando(o)}) usa a mesma quadra nesse horário.`);
        if (v.professorId && o.professorId === v.professorId) avisos.push(`Conflito de professor: ${d.profMap.get(o.professorId)?.nome || 'o professor'} também dá "${o.nome}" (${quando(o)}).`);
      }
    }
    if (v.quadraId) {
      for (const r of S.all('reservas')) {
        if (r.tipo !== 'mensalista' || r.status === 'cancelada' || r.quadraId !== v.quadraId || !dias.includes(r.diaSemana)) continue;
        if (r.fimSerie && r.fimSerie < today()) continue;
        if (R.sobrepoe(v.inicio, v.fim, r.inicio, r.fim)) avisos.push(`A quadra tem reserva mensalista (${r.cliente?.nome || 'cliente'}, ${DIAS_CURTO[r.diaSemana]} ${r.inicio}–${r.fim}) nesse horário.`);
      }
    }
  }
  const quadra = d.quadraMap.get(v.quadraId);
  if (quadra?.modalidades?.length && v.modalidade && !quadra.modalidades.includes(v.modalidade)) avisos.push(`${quadra.nome} não está marcada para ${v.modalidade}.`);
  if (editId && cap >= 1) {
    const oc = d.infos.get(editId)?.ocup || 0;
    if (oc > cap) avisos.push(`A turma tem ${oc} alunos e a nova capacidade é ${cap}.`);
    if (!v.ativa && oc) avisos.push(`A turma tem ${oc} aluno${oc > 1 ? 's' : ''} matriculado${oc > 1 ? 's' : ''}; ao desativar, ela some da grade e das chamadas.`);
  }
  return { erros, avisos };
}

function formTurma(id) {
  const d = dados();
  const cfg = d.cfg;
  const ex = id ? d.turmaMap.get(id) : null;
  if (id && !ex) return toast('Turma não encontrada', 'warn');
  const t = ex ? S.clone(ex) : { nome: '', modalidade: cfg.modalidades?.[0] || '', nivel: cfg.niveis?.[0] || '', professorId: '', quadraId: d.quadras.length === 1 ? d.quadras[0].id : '', dias: [], inicio: '', fim: '', capacidade: cfg.capacidadeTurma, minimo: cfg.minimoTurma ?? 2, ativa: true, infantil: false };
  if (ex && ex.infantil === undefined) t.infantil = ehInfantil(ex);
  const profs = d.profs.filter((p) => p.ativo !== false || p.id === t.professorId).sort(byName);
  const fields = [
    { name: 'nome', label: 'Nome da turma', type: 'text', required: true, span: 2, placeholder: 'Ex.: Seg/Qua 18h Iniciante' },
    { name: 'modalidade', label: 'Modalidade', type: 'select', options: (cfg.modalidades || []).concat(t.modalidade && !(cfg.modalidades || []).includes(t.modalidade) ? [t.modalidade] : []).map((m) => ({ v: m, l: m })) },
    { name: 'nivel', label: 'Nível', type: 'select', options: (cfg.niveis || []).concat(t.nivel && !(cfg.niveis || []).includes(t.nivel) ? [t.nivel] : []).map((m) => ({ v: m, l: m })) },
    { name: 'professorId', label: 'Professor', type: 'select', placeholder: 'Sem professor por enquanto', options: profs.map((p) => ({ v: p.id, l: p.nome + (p.ativo === false ? ' (inativo)' : '') })) },
    { name: 'quadraId', label: 'Quadra', type: 'select', placeholder: d.quadras.length ? 'Escolha a quadra' : 'Nenhuma quadra cadastrada', required: d.quadras.length > 0, options: d.quadras.map((x) => ({ v: x.id, l: x.nome })), hint: d.quadras.length ? '' : 'Cadastre as quadras em Configurações.' },
    { name: 'inicio', label: 'Início', type: 'time', required: true },
    { name: 'fim', label: 'Fim', type: 'time', required: true },
    { name: 'capacidade', label: 'Capacidade (alunos)', type: 'number', min: 1, required: true },
    { name: 'minimo', label: 'Mínimo para funcionar', type: 'number', min: 0, hint: 'Abaixo disso a turma aparece em alerta.' },
    { name: 'infantil', label: 'Turma infantil (alunos menores de 18 anos)', type: 'checkbox' },
    { name: 'ativa', label: 'Turma ativa', type: 'checkbox' },
  ];
  const presets = [['Seg/Qua', [1, 3]], ['Ter/Qui', [2, 4]], ['Seg/Qua/Sex', [1, 3, 5]], ['Sáb', [6]]];
  const chips = `<div class="field tur-dias-f" style="margin-top:14px"><label id="tur-dias-l">Dias da semana <i class="req">*</i></label>
    <div class="chips" role="group" aria-labelledby="tur-dias-l">${ORDEM.map((dia) => `<button type="button" class="chip tur-dia${(t.dias || []).includes(dia) ? ' on' : ''}" data-d="${dia}" aria-pressed="${(t.dias || []).includes(dia)}">${DIAS[dia]}</button>`).join('')}</div>
    <div class="row small" style="margin-top:6px"><span class="muted">Atalhos:</span>${presets.map(([l, ds]) => `<button type="button" class="btn btn-link tur-preset" data-ds="${ds.join(',')}">${l}</button>`).join('')}</div></div>
    <div id="tur-aviso" class="stack-sm" style="margin-top:12px" aria-live="polite"></div>`;
  const lerDias = (el) => [...el.querySelectorAll('.tur-dia.on')].map((b) => Number(b.dataset.d)).sort((a, b) => a - b);
  const ler = (el) => {
    const f = el.querySelector('form').elements;
    return {
      nome: f.nome.value.trim(), modalidade: f.modalidade.value, nivel: f.nivel.value, professorId: f.professorId.value, quadraId: f.quadraId.value,
      inicio: f.inicio.value, fim: f.fim.value, capacidade: f.capacidade.value === '' ? '' : Number(f.capacidade.value), minimo: f.minimo.value === '' ? '' : Number(f.minimo.value),
      infantil: f.infantil.checked, ativa: f.ativa.checked,
    };
  };
  const pintar = (el) => {
    const { erros, avisos } = avaliarForm(ler(el), lerDias(el), id, dados());
    el.querySelector('#tur-aviso').innerHTML = erros.map((e) => `<div class="alert alert-danger">${icon('alert', 16)}<div>${esc(e)}</div></div>`).join('') + avisos.map((e) => `<div class="alert alert-warn">${icon('alert', 16)}<div>${esc(e)}</div></div>`).join('');
  };
  formModal({
    title: ex ? 'Editar turma' : 'Nova turma', subtitle: ex ? ex.nome : 'Defina dias, horário, quadra e professor. Avisamos se houver conflito.', fields, values: t, cols: 2, size: 'lg',
    submitLabel: ex ? 'Salvar turma' : 'Criar turma', bodyAfter: chips,
    onOpen: (el) => {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('.tur-dia');
        if (b) { b.classList.toggle('on'); b.setAttribute('aria-pressed', b.classList.contains('on')); pintar(el); return; }
        const p = e.target.closest('.tur-preset');
        if (p) {
          const ds = p.dataset.ds.split(',').map(Number);
          el.querySelectorAll('.tur-dia').forEach((x) => { const on_ = ds.includes(Number(x.dataset.d)); x.classList.toggle('on', on_); x.setAttribute('aria-pressed', on_); });
          pintar(el);
        }
      });
      el.addEventListener('input', () => pintar(el));
      el.addEventListener('change', () => pintar(el));
      pintar(el);
    },
    onSave: async (_vals, close, el) => {
      const v = ler(el), dias = lerDias(el);
      const { erros, avisos } = avaliarForm(v, dias, id, dados());
      if (erros.length) { toast(erros[0], 'warn'); return false; }
      if (avisos.length) {
        const ok = await confirmBox({ title: 'Atenção antes de salvar', message: `${avisos.join(' ')} Quer salvar mesmo assim?`, confirmLabel: 'Salvar mesmo assim' });
        if (!ok) return false;
      }
      const doc = { ...(ex ? S.clone(ex) : {}), nome: v.nome, modalidade: v.modalidade, nivel: v.nivel, professorId: v.professorId, quadraId: v.quadraId, dias, inicio: v.inicio, fim: v.fim, capacidade: v.capacidade, minimo: v.minimo === '' ? (cfg.minimoTurma ?? 0) : v.minimo, ativa: v.ativa, infantil: v.infantil };
      try {
        await S.save('turmas', doc);
        toast(ex ? 'Turma atualizada' : 'Turma criada');
        close();
      } catch (e) { console.error(e); toast('Não foi possível salvar a turma. Tente de novo.', 'danger'); return false; }
      return false;
    },
  });
}
nav.register('novaTurma', () => formTurma(null));
nav.register('editarTurma', (id) => formTurma(id));

// ---------------------------------------------------------------- regras de matrícula na turma
const turmasDoAluno = (a, d) => (a.turmaIds || []).map((id) => d.turmaMap.get(id)).filter(Boolean);
const choqueAluno = (a, t, d, ignorar = []) => turmasDoAluno(a, d).filter((o) => ativaOk(o) && !ignorar.includes(o.id) && o.id !== t.id && choqueTurmas(o, t));

// Faz as verificações e matricula. Devolve true se matriculou.
async function matricular(alunoId, turmaId, { ignorar = [], trocarDe = null } = {}) {
  const d = dados();
  const a = d.alunos.find((x) => x.id === alunoId), t = d.turmaMap.get(turmaId);
  if (!a || !t) { toast('Aluno ou turma não encontrado', 'warn'); return false; }
  const i = d.infos.get(t.id);
  if ((a.turmaIds || []).includes(t.id) && !trocarDe) { toast(`${a.nome} já está nesta turma`, 'warn'); return false; }
  if (i.vagas <= 0) { toast('A turma está lotada. Coloque o aluno na lista de espera.', 'warn'); return false; }
  const choque = choqueAluno(a, t, d, ignorar);
  if (choque.length) {
    const ok = await confirmBox({ title: 'Choque de horário', message: `${a.nome} já está em "${choque[0].nome}" (${quando(choque[0])}), que acontece no mesmo horário que "${t.nome}". Matricular mesmo assim?`, confirmLabel: 'Matricular mesmo assim' });
    if (!ok) return false;
  }
  const menor = R.menorDeIdade(a), idadeKnown = R.idade(a) !== null;
  if (i.infantil && idadeKnown && !menor) {
    const ok = await confirmBox({ title: 'Turma infantil', message: `${a.nome} tem ${R.idade(a)} anos e "${t.nome}" é uma turma infantil. Matricular mesmo assim?`, confirmLabel: 'Matricular mesmo assim' });
    if (!ok) return false;
  } else if (!i.infantil && menor) {
    const ok = await confirmBox({ title: 'Aluno menor de idade', message: `${a.nome} é menor de idade e "${t.nome}" não é uma turma infantil. Matricular mesmo assim?`, confirmLabel: 'Matricular mesmo assim' });
    if (!ok) return false;
  }
  const ids = (a.turmaIds || []).filter((x) => x !== trocarDe);
  if (!ids.includes(t.id)) ids.push(t.id);
  try {
    await S.patch('alunos', a.id, { turmaIds: ids });
    // se estava na fila desta turma, dá baixa
    const digits = onlyDigits(a.telefone);
    for (const e of d.fila) {
      if (e.turmaId === t.id && ['aguardando', 'chamado'].includes(e.status) && (e.alunoId === a.id || (digits && onlyDigits(e.telefone) === digits))) await S.patch('listaEspera', e.id, { status: 'matriculado' });
    }
  } catch (e) { console.error(e); toast('Não foi possível matricular. Tente de novo.', 'danger'); return false; }
  return true;
}

function avisoVagaAberta(turmaId) {
  const i = dados().infos.get(turmaId);
  if (i && i.ativa && i.vagas > 0 && i.fila.length) toast(`Vaga aberta em ${i.t.nome}: ${primeiro(i.fila[0].nome)} é o próximo da fila.`, 'ok', 5200);
}

// ---------------------------------------------------------------- detalhe da turma
const msgVaga = (e, t, cfg) => R.renderTemplate(cfg.templates?.vagaAberta || 'Oi, {nome}! Abriu uma vaga na turma {turma} ({horario}) da {arena}. Se ainda tem interesse, responda esta mensagem para garantir o seu lugar.', { nome: primeiro(e.nome), turma: t.nome, horario: quando(t), arena: cfg.arena });

function resumoPresencas(t, d, i) {
  const pres = d.presencas.filter((p) => p.turmaId === t.id).sort((a, b) => String(b.data).localeCompare(String(a.data)));
  const real = pres.filter((p) => p.status === 'realizada').slice(0, 8);
  const taxas = real.map((p) => {
    const pr = (p.presentes || []).length, fa = (p.faltas || []).length;
    const den = pr + fa || i.ocup;
    return den ? Math.min(1, pr / den) : 0;
  });
  const media = taxas.length ? Math.round((sum(taxas) / taxas.length) * 100) : null;
  const mediaPres = real.length ? Math.round((sum(real, (p) => (p.presentes || []).length) / real.length) * 10) / 10 : null;
  return { pres, real, media, mediaPres };
}
const freqAluno = (aid, real) => {
  let esp = 0, pr = 0;
  for (const p of real) {
    const veio = (p.presentes || []).includes(aid);
    const faltou = (p.faltas || []).some((f) => f.alunoId === aid);
    if (veio) { esp++; pr++; } else if (faltou) esp++;
  }
  return esp ? Math.round((pr / esp) * 100) : null;
};

function detalheHTML(id) {
  const d = dados();
  const t = d.turmaMap.get(id);
  if (!t) return '<div class="empty"><h3>Turma não encontrada</h3></div>';
  const i = d.infos.get(id);
  const { pres, real, media, mediaPres } = resumoPresencas(t, d, i);
  const quadra = d.quadraMap.get(t.quadraId)?.nome || 'Sem quadra';
  const membros = R.alunosDaTurma(t, d.alunos).sort(byName);
  const kind = i.status === 'lotada' ? 'info' : i.status === 'abaixo' ? 'danger' : 'brand';
  const vagasTxt = i.vagas > 0 ? `${i.vagas} vaga${i.vagas > 1 ? 's' : ''} livre${i.vagas > 1 ? 's' : ''}` : i.vagas === 0 ? 'Sem vagas' : `${-i.vagas} acima da capacidade`;
  const alertas = [];
  if (i.vagas > 0 && i.fila.length) {
    const e = i.fila[0];
    alertas.push(`<div class="alert alert-ok">${icon('whats', 18)}<div class="grow"><b>Abriu vaga: chame o próximo da fila</b><div class="small">${esc(e.nome)} está esperando desde ${fmtDate(String(e.criadoEm).slice(0, 10))}. ${i.fila.length > 1 ? `Mais ${i.fila.length - 1} na fila.` : ''}</div></div>
      <div class="row">${chamarBtn(e, t, d.cfg)}${btn('Matricular', { act: 'det-matric', kind: 'ghost', small: true, data: { id: e.id } })}</div></div>`);
  }
  for (const a of i.alertas) if (a.k !== 'lotada') alertas.push(`<div class="alert alert-${a.kind}">${icon('alert', 16)}<div>${esc(a.txt)}</div></div>`);
  if (i.status === 'lotada') alertas.push(`<div class="alert alert-info">${icon('info', 16)}<div>${esc(i.alertas.find((a) => a.k === 'lotada')?.txt || 'Lotada')}. Novos interessados entram na lista de espera. Para abrir mais lugares, aumente a capacidade em Editar.</div></div>`);

  const linhaAluno = (a) => {
    const choques = d.choques.get(a.id)?.filter((c) => c.a.id === t.id || c.b.id === t.id) || [];
    const outro = choques.map((c) => (c.a.id === t.id ? c.b : c.a).nome);
    const fq = freqAluno(a.id, real);
    const menor = R.menorDeIdade(a);
    const resp = menor ? (a.responsavel?.nome ? `Resp.: ${a.responsavel.nome}` : '') : '';
    return `<div class="li tur-li">
      ${avatar(a.nome, 34)}
      <div class="grow"><button type="button" class="tur-title tur-title-sm" data-act="det-aluno" data-id="${esc(a.id)}">${esc(a.nome)}</button>
        <div class="small muted">${a.status === 'experimental' ? 'Experimental' : 'Ativo'}${a.nivel ? ' · ' + esc(a.nivel) : ''}${resp ? ' · ' + esc(resp) : ''}</div>
        ${outro.length ? `<div class="small tur-warn">${icon('alert', 12)} Choque de horário com ${esc(outro.join(', '))}</div>` : ''}</div>
      <div class="chips">${a.status === 'experimental' ? pill('Experimental', 'warn') : ''}${menor ? pill('Menor', 'info') : ''}${menor && !a.responsavel?.nome ? pill('Sem responsável', 'danger') : ''}${fq === null ? '' : pill(`Freq. ${fq}%`, fq >= 75 ? 'ok' : fq >= 50 ? 'warn' : 'danger')}</div>
      <div class="row">${btn('Mover', { act: 'det-mover', ic: 'swap', small: true, data: { id: a.id }, title: `Mover ${a.nome} para outra turma` })}${btn('Remover', { act: 'det-rem', ic: 'x', small: true, data: { id: a.id }, title: `Remover ${a.nome} da turma` })}</div>
    </div>`;
  };

  const filaAtiva = d.fila.filter((e) => e.turmaId === t.id && ['aguardando', 'chamado'].includes(e.status)).sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)));
  const filaFechada = d.fila.filter((e) => e.turmaId === t.id && ['matriculado', 'desistiu'].includes(e.status)).length;
  const linhaFila = (e, pos) => `<div class="li tur-li">
      <div class="tur-pos">${pos}</div>
      <div class="grow"><b>${esc(e.nome)}</b>${e.alunoId ? ` ${pill('Aluno da casa', 'brand')}` : ''}
        <div class="small muted">${e.telefone ? esc(fmtPhone(e.telefone)) : 'Sem telefone'} · na fila desde ${fmtDate(String(e.criadoEm).slice(0, 10))}${e.chamadoEm ? ` · chamado em ${fmtDate(e.chamadoEm)}` : ''}${e.obs ? ' · ' + esc(e.obs) : ''}</div></div>
      <div class="chips">${e.status === 'chamado' ? pill('Chamado', 'warn') : pill('Aguardando', 'muted')}</div>
      <div class="row">
        ${i.vagas > 0 || e.status === 'chamado' ? chamarBtn(e, t, d.cfg, e.status === 'chamado' ? 'Chamar de novo' : 'Chamar') : ''}
        ${btn('Matricular', { act: 'det-matric', kind: i.vagas > 0 ? 'soft' : 'ghost', small: true, data: { id: e.id } })}
        ${e.status === 'chamado' ? btn('Voltar à fila', { act: 'det-voltar', small: true, data: { id: e.id } }) : ''}
        ${btn('Desistiu', { act: 'det-desistiu', small: true, data: { id: e.id }, title: 'Marcar que a pessoa desistiu' })}
        ${btn('', { act: 'det-fila-del', ic: 'trash', small: true, data: { id: e.id }, title: `Remover ${e.nome} da fila` })}
      </div></div>`;

  const hist = pres.slice(0, 8).map((p) => {
    const [lb, kd] = STATUS_PRES[p.status] || [p.status || '—', 'muted'];
    return `<tr><td>${fmtDate(p.data)} <span class="muted small">${DIAS_CURTO[dow(p.data)]}</span></td><td>${pill(lb, kd)}</td><td class="num">${p.status === 'realizada' ? (p.presentes || []).length : '—'}</td><td class="num">${p.status === 'realizada' ? (p.faltas || []).length : '—'}</td><td class="num">${(p.reposicoes || []).length || '—'}</td></tr>`;
  }).join('');

  return `<div class="stack">
    ${alertas.length ? `<div class="stack-sm">${alertas.join('')}</div>` : ''}
    <div class="grid g-main">
      <section class="card"><div class="card-b stack-sm">
        <div class="chips">${pill(t.modalidade || 'Sem modalidade', 'brand')}${pill(t.nivel || 'Sem nível', 'muted')}${i.infantil ? pill('Infantil', 'info') : ''}${i.ativa ? pill('Ativa', 'ok') : pill('Inativa', 'muted')}</div>
        <dl class="kv">
          <dt>Dias e horário</dt><dd>${esc(quando(t))}</dd>
          <dt>Professor</dt><dd>${i.prof ? esc(i.prof.nome) + (i.prof.ativo === false ? ' (inativo)' : '') : '<span class="tur-warn">Sem professor</span>'}</dd>
          <dt>Quadra</dt><dd>${esc(quadra)}</dd>
          <dt>Capacidade</dt><dd>${i.cap} alunos · mínimo ${i.min}</dd>
        </dl>
        ${bar(Math.min(i.ocup, i.cap), i.cap, kind)}
        <div class="small muted">${i.ocup} de ${i.cap} · ${vagasTxt}${i.fila.length ? ` · ${i.fila.length} na fila de espera` : ''}</div>
      </div></section>
      <section class="card"><div class="card-b stack-sm">
        <div class="small muted">Frequência média${real.length ? ` (últimas ${real.length} aulas realizadas)` : ''}</div>
        <div class="tur-big">${media === null ? '—' : media + '%'}</div>
        <div class="small muted">${mediaPres === null ? 'Ainda não há aulas registradas.' : `${String(mediaPres).replace('.', ',')} presentes por aula`}</div>
        <div class="row" style="margin-top:4px">
          ${btn('Fazer chamada', { act: 'det-chamada', kind: 'primary', ic: 'checkSquare' })}
          ${i.ativa && i.vagas > 0 ? btn('Aula experimental', { act: 'det-exp', ic: 'calendar', small: true }) : ''}
        </div>
      </div></section>
    </div>

    ${section(`Alunos (${membros.length})`, membros.length ? `<div class="list tur-list">${membros.map(linhaAluno).join('')}</div>` : empty('Nenhum aluno nesta turma', 'Adicione alunos ativos ou experimentais.'), btn('Adicionar aluno', { act: 'det-add', kind: 'primary', ic: 'plus', small: true }), 'card-flush')}

    ${section(`Lista de espera (${filaAtiva.length})`, filaAtiva.length ? `<div class="list tur-list">${filaAtiva.map((e, n) => linhaFila(e, n + 1)).join('')}</div>${filaFechada ? `<p class="small muted" style="padding:8px 16px 0">${filaFechada} pessoa${filaFechada > 1 ? 's' : ''} já saiu${filaFechada > 1 ? 'ram' : ''} da fila (matriculada${filaFechada > 1 ? 's' : ''} ou desistiu).</p>` : ''}` : empty('Ninguém na lista de espera', i.status === 'lotada' ? 'Quando alguém quiser entrar, coloque aqui.' : 'Use a lista quando a turma estiver lotada.'), btn('Entrar na fila', { act: 'det-fila-add', ic: 'plus', small: true }), 'card-flush')}

    ${section('Últimas aulas', pres.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Data</th><th>Situação</th><th class="num">Presentes</th><th class="num">Faltas</th><th class="num">Reposições</th></tr></thead><tbody>${hist}</tbody></table></div>` : empty('Nenhuma aula registrada', 'As aulas aparecem aqui depois da primeira chamada.'), '', 'card-flush')}

    <div class="row tur-foot">
      ${btn('Editar turma', { act: 'det-edit', ic: 'edit' })}
      ${btn(i.ativa ? 'Desativar turma' : 'Reativar turma', { act: 'det-toggle' })}
      ${btn('Excluir turma', { act: 'det-del', ic: 'trash' })}
    </div></div>`;
}

function chamarBtn(e, t, cfg, label = 'Chamar') {
  const href = waLink(e.telefone, msgVaga(e, t, cfg));
  if (!href) return '<span class="muted small">sem telefone</span>';
  return `<a class="btn btn-primary btn-sm" href="${esc(href)}" target="_blank" rel="noopener" data-act="det-chamar" data-id="${esc(e.id)}" title="Abre o WhatsApp com a mensagem de vaga aberta">${icon('whats', 14)}<span>${esc(label)}</span></a>`;
}

function abrirTurma(id) {
  if (!S.get('turmas', id)) { toast('Turma não encontrada', 'warn'); return null; }
  let timer = null, unsub = null;
  const paint = (el) => {
    const t = S.get('turmas', id);
    if (!t) { handle?.close(); return; }
    el.querySelector('.modal-h h2').textContent = t.nome;
    const sub = el.querySelector('.modal-h p');
    if (sub) sub.textContent = quando(t);
    el.querySelector('#tur-det').innerHTML = detalheHTML(id);
  };
  let handle = null;
  handle = modal({
    title: S.get('turmas', id).nome, subtitle: quando(S.get('turmas', id)), size: 'xl', body: '<div id="tur-det"></div>', actions: [{ label: 'Fechar', kind: 'ghost' }],
    onOpen: (el) => {
      paint(el);
      unsub = S.subscribe(() => { clearTimeout(timer); timer = setTimeout(() => paint(el), 80); });
      ligarDetalhe(el, id);
    },
    onClose: () => { clearTimeout(timer); unsub?.(); },
  });
  return handle;
}
nav.register('turma', abrirTurma);

function ligarDetalhe(el, id) {
  const A = (act, fn) => on(el, 'click', `[data-act="${act}"]`, fn);
  const guard = (fn) => async (ev, b) => { try { await fn(ev, b); } catch (e) { console.error(e); toast('Algo deu errado. Tente de novo.', 'danger'); } };
  A('det-aluno', (ev, b) => nav.open('aluno', b.dataset.id));
  A('det-chamada', () => nav.open('chamada', { turmaId: id, data: today() }));
  A('det-exp', () => nav.open('novaExperimental', { turmaId: id, data: today() }));
  A('det-edit', () => formTurma(id));
  A('det-add', () => modalAdicionar(id));
  A('det-fila-add', () => formFila(id));
  A('det-toggle', guard(async () => {
    const t = S.get('turmas', id);
    const n = dados().infos.get(id).ocup;
    if (ativaOk(t) && n) {
      const ok = await confirmBox({ title: 'Desativar turma', message: `${t.nome} tem ${n} aluno${n > 1 ? 's' : ''}. Eles continuam matriculados, mas a turma some da grade e das chamadas. Desativar?`, confirmLabel: 'Desativar', danger: true });
      if (!ok) return;
    }
    await S.patch('turmas', id, { ativa: !ativaOk(t) });
    toast(ativaOk(t) ? 'Turma desativada' : 'Turma reativada');
  }));
  A('det-del', guard(async () => {
    const t = S.get('turmas', id);
    const alunos = S.all('alunos').filter((a) => (a.turmaIds || []).includes(id));
    const pres = S.all('presencas').filter((p) => p.turmaId === id).length;
    const exps = S.all('aulasExperimentais').filter((e) => e.turmaId === id).length;
    if (alunos.length || pres || exps) {
      const motivos = [alunos.length && `${alunos.length} aluno${alunos.length > 1 ? 's matriculados' : ' matriculado'}`, pres && `${pres} aula${pres > 1 ? 's' : ''} com chamada`, exps && `${exps} aula${exps > 1 ? 's' : ''} experimental${exps > 1 ? 'is' : ''}`].filter(Boolean).join(', ');
      toast(`Não dá para excluir: a turma tem ${motivos}. Use "Desativar turma".`, 'warn', 6000);
      return;
    }
    const filas = S.all('listaEspera').filter((e) => e.turmaId === id);
    const ok = await confirmBox({ title: 'Excluir turma', message: `Excluir "${t.nome}"? ${filas.length ? `A lista de espera (${filas.length}) também será apagada. ` : ''}Isso não pode ser desfeito.`, confirmLabel: 'Excluir turma', danger: true });
    if (!ok) return;
    for (const e of filas) await S.remove('listaEspera', e.id);
    await S.remove('turmas', id);
    toast('Turma excluída');
    handleClose(el);
  }));
  A('det-rem', guard(async (ev, b) => {
    const a = S.get('alunos', b.dataset.id), t = S.get('turmas', id);
    if (!a) return;
    const ok = await confirmBox({ title: 'Remover da turma', message: `Remover ${a.nome} de "${t.nome}"? O aluno continua cadastrado.`, confirmLabel: 'Remover da turma', danger: true });
    if (!ok) return;
    await S.patch('alunos', a.id, { turmaIds: (a.turmaIds || []).filter((x) => x !== id) });
    toast(`${a.nome} saiu da turma`);
    avisoVagaAberta(id);
  }));
  A('det-mover', guard(async (ev, b) => moverAluno(b.dataset.id, id)));
  A('det-chamar', guard(async (ev, b) => {
    // o link do WhatsApp abre normalmente; aqui só registramos que a pessoa foi chamada
    const e = S.get('listaEspera', b.dataset.id);
    if (e && e.status !== 'chamado') { await S.patch('listaEspera', e.id, { status: 'chamado', chamadoEm: today() }); toast(`Chamada registrada para ${primeiro(e.nome)}`); }
  }));
  A('det-voltar', guard(async (ev, b) => { await S.patch('listaEspera', b.dataset.id, { status: 'aguardando' }); toast('Voltou para a fila'); }));
  A('det-desistiu', guard(async (ev, b) => {
    const e = S.get('listaEspera', b.dataset.id);
    const ok = await confirmBox({ title: 'Desistiu da vaga', message: `Marcar que ${e?.nome || 'a pessoa'} desistiu? Ela sai da fila.`, confirmLabel: 'Marcar desistência' });
    if (!ok) return;
    await S.patch('listaEspera', b.dataset.id, { status: 'desistiu' });
    toast('Removido da fila');
  }));
  A('det-fila-del', guard(async (ev, b) => {
    const e = S.get('listaEspera', b.dataset.id);
    const ok = await confirmBox({ title: 'Remover da fila', message: `Apagar ${e?.nome || 'este registro'} da lista de espera?`, confirmLabel: 'Apagar', danger: true });
    if (!ok) return;
    await S.remove('listaEspera', b.dataset.id);
    toast('Registro apagado');
  }));
  A('det-matric', guard(async (ev, b) => matricularDaFila(b.dataset.id)));
}
const handleClose = (el) => el.querySelector('[data-close]')?.click();

async function matricularDaFila(filaId) {
  const e = S.get('listaEspera', filaId);
  if (!e) return;
  const d = dados();
  const t = d.turmaMap.get(e.turmaId);
  const i = d.infos.get(e.turmaId);
  if (!t) return toast('Turma não encontrada', 'warn');
  if (i.vagas <= 0) return toast('A turma ainda não tem vaga. Aumente a capacidade ou remova um aluno.', 'warn');
  const aluno = e.alunoId ? d.alunos.find((a) => a.id === e.alunoId) : null;
  if (aluno) {
    if (!['ativo', 'experimental'].includes(aluno.status)) { toast(`${aluno.nome} está ${R.statusAlunoLabel(aluno.status).toLowerCase()}. Reative o cadastro na ficha antes de matricular.`, 'warn', 5200); nav.open('aluno', aluno.id); return; }
    if ((aluno.turmaIds || []).includes(t.id)) { await S.patch('listaEspera', e.id, { status: 'matriculado' }); return toast('Já estava na turma; fila atualizada'); }
    const ok = await matricular(aluno.id, t.id);
    if (ok) { await S.patch('listaEspera', e.id, { status: 'matriculado' }); toast(`${aluno.nome} matriculado em ${t.nome}`); }
    return;
  }
  nav.open('novoAluno', {
    nome: e.nome, telefone: e.telefone || '', turmaIds: [t.id],
    _aoSalvar: async (a) => { try { await S.patch('listaEspera', e.id, { status: 'matriculado', alunoId: a?.id || '' }); toast('Matrícula feita; saiu da lista de espera'); } catch (err) { console.error(err); } },
  });
}

// ---------------------------------------------------------------- adicionar aluno / mover / fila
function modalAdicionar(turmaId) {
  const render = () => {
    const d = dados();
    const t = d.turmaMap.get(turmaId), i = d.infos.get(turmaId);
    const cheia = i.vagas <= 0;
    const n = norm(termo);
    const cand = d.alunos.filter((a) => ['ativo', 'experimental'].includes(a.status) && !(a.turmaIds || []).includes(turmaId) && (!n || norm(a.nome).includes(n))).sort(byName);
    const naFila = (a) => d.fila.some((e) => e.turmaId === turmaId && e.status === 'aguardando' && e.alunoId === a.id);
    const topo = cheia
      ? `<div class="alert alert-info">${icon('info', 16)}<div><b>${esc(t.nome)} está lotada (${i.ocup}/${i.cap}).</b> Você pode colocar o aluno na lista de espera. Para abrir mais lugares, aumente a capacidade em Editar.</div></div>`
      : `<p class="small muted">${i.vagas} vaga${i.vagas > 1 ? 's' : ''} livre${i.vagas > 1 ? 's' : ''} em ${esc(t.nome)} · ${esc(quando(t))}</p>`;
    const linhas = cand.slice(0, 40).map((a) => {
      const outras = turmasDoAluno(a, d).map((x) => x.nome);
      const choq = choqueAluno(a, t, d);
      const acao = cheia ? (naFila(a) ? '<span class="small muted">Já está na fila</span>' : btn('Entrar na fila', { act: 'add-fila', small: true, data: { id: a.id } })) : btn('Adicionar', { act: 'add-ok', kind: 'primary', small: true, data: { id: a.id } });
      return `<div class="li tur-li">${avatar(a.nome, 32)}<div class="grow"><b>${esc(a.nome)}</b>
        <div class="small muted">${a.status === 'experimental' ? 'Experimental' : 'Ativo'}${R.menorDeIdade(a) ? ' · menor' : ''}${outras.length ? ' · já em ' + esc(outras.join(', ')) : ' · sem turma'}</div>
        ${choq.length ? `<div class="small tur-warn">${icon('alert', 12)} Choque de horário com ${esc(choq[0].nome)}</div>` : ''}</div>${acao}</div>`;
    }).join('');
    return `${topo}<div class="list tur-list" style="margin-top:8px;border:1px solid var(--line);border-radius:10px">${linhas || `<div class="empty"><p>${n ? 'Nenhum aluno encontrado com esse nome.' : 'Todos os alunos ativos já estão nesta turma.'}</p></div>`}</div>${cand.length > 40 ? `<p class="small muted" style="margin-top:6px">Mostrando 40 de ${cand.length}. Digite o nome para filtrar.</p>` : ''}`;
  };
  let termo = '';
  const m = modal({
    title: 'Adicionar aluno à turma', size: 'md',
    body: `<div class="search" style="max-width:none;margin-bottom:10px">${icon('search', 16)}<input id="tur-add-q" type="search" placeholder="Buscar aluno pelo nome" aria-label="Buscar aluno pelo nome"></div><div id="tur-add-res"></div>`,
    actions: [{ label: 'Concluir', kind: 'primary' }],
    onOpen: (el) => {
      const res = el.querySelector('#tur-add-res');
      const pintar = () => { res.innerHTML = render(); };
      pintar();
      el.querySelector('#tur-add-q').addEventListener('input', debounce((e) => { termo = e.target.value; pintar(); }, 120));
      on(el, 'click', '[data-act="add-ok"]', async (ev, b) => {
        b.disabled = true;
        const ok = await matricular(b.dataset.id, turmaId);
        if (ok) toast(`${S.get('alunos', b.dataset.id)?.nome || 'Aluno'} adicionado à turma`);
        pintar();
      });
      on(el, 'click', '[data-act="add-fila"]', async (ev, b) => {
        b.disabled = true;
        const a = S.get('alunos', b.dataset.id);
        await criarFila(turmaId, { nome: a.nome, telefone: R.pagador(a).telefone || a.telefone || '', alunoId: a.id });
        pintar();
      });
    },
  });
  return m;
}

async function criarFila(turmaId, { nome, telefone = '', alunoId = '', obs = '' }) {
  const d = dados();
  const dig = onlyDigits(telefone);
  const dup = d.fila.find((e) => e.turmaId === turmaId && ['aguardando', 'chamado'].includes(e.status) && ((alunoId && e.alunoId === alunoId) || (dig && onlyDigits(e.telefone) === dig)));
  if (dup) { toast(`${dup.nome} já está na lista de espera desta turma`, 'warn'); return false; }
  const doc = { turmaId, nome, telefone, status: 'aguardando' };
  if (alunoId) doc.alunoId = alunoId;
  if (obs) doc.obs = obs;
  try { await S.save('listaEspera', doc); toast(`${nome} entrou na lista de espera`); return true; }
  catch (e) { console.error(e); toast('Não foi possível entrar na fila. Tente de novo.', 'danger'); return false; }
}

function formFila(turmaId) {
  const d = dados();
  const t = d.turmaMap.get(turmaId);
  const cand = d.alunos.filter((a) => ['ativo', 'experimental'].includes(a.status) && !(a.turmaIds || []).includes(turmaId)).sort(byName);
  const fields = [
    { name: 'alunoId', label: 'Aluno já cadastrado (opcional)', type: 'select', placeholder: 'É uma pessoa nova', options: cand.map((a) => ({ v: a.id, l: a.nome })), span: 2, hint: 'Escolha um aluno da casa para preencher o nome e o telefone.' },
    { name: 'nome', label: 'Nome', type: 'text', required: true },
    { name: 'telefone', label: 'Telefone (WhatsApp)', type: 'tel', placeholder: '(31) 99999-9999' },
    { name: 'obs', label: 'Observação', type: 'text', span: 2, placeholder: 'Ex.: só pode à noite' },
  ];
  formModal({
    title: 'Entrar na lista de espera', subtitle: t?.nome || '', fields, values: {}, submitLabel: 'Colocar na fila',
    onOpen: (el) => {
      el.querySelector('#f_alunoId').addEventListener('change', (e) => {
        const a = S.get('alunos', e.target.value);
        if (!a) return;
        el.querySelector('#f_nome').value = a.nome;
        el.querySelector('#f_telefone').value = R.pagador(a).telefone || a.telefone || '';
      });
    },
    onSave: async (v, close) => {
      const ok = await criarFila(turmaId, { nome: v.nome, telefone: v.telefone, alunoId: v.alunoId, obs: v.obs });
      if (!ok) return false;
      close();
      return false;
    },
  });
}

function moverAluno(alunoId, origemId) {
  const d = dados();
  const a = d.alunos.find((x) => x.id === alunoId), origem = d.turmaMap.get(origemId);
  if (!a || !origem) return;
  const destinos = d.turmas.filter((t) => ativaOk(t) && t.id !== origemId && !(a.turmaIds || []).includes(t.id) && d.infos.get(t.id).vagas > 0).sort(ordenaTurmas);
  if (!destinos.length) return toast('Não há outra turma com vaga para receber o aluno.', 'warn');
  formModal({
    title: `Mover ${a.nome}`, subtitle: `Sai de ${origem.nome}`, size: 'md', cols: 1, submitLabel: 'Mover aluno',
    fields: [{ name: 'destino', label: 'Nova turma', type: 'select', required: true, placeholder: 'Escolha a turma', options: destinos.map((t) => ({ v: t.id, l: `${t.nome} · ${quando(t)} (${d.infos.get(t.id).vagas} vaga${d.infos.get(t.id).vagas > 1 ? 's' : ''})` })), hint: 'Só aparecem turmas ativas com vaga.' }],
    values: {},
    onSave: async (v, close) => {
      const ok = await matricular(a.id, v.destino, { ignorar: [origemId], trocarDe: origemId });
      if (!ok) return false;
      toast(`${a.nome} foi para ${S.get('turmas', v.destino)?.nome}`);
      close();
      avisoVagaAberta(origemId);
      return false;
    },
  });
}

// ---------------------------------------------------------------- professores e repasse
export function calcRepasse(ym, { profs, turmas, presencas, alunos, mensalidades }, { pagarChuva = false } = {}) {
  const turmaMap = new Map(turmas.map((t) => [t.id, t]));
  const alunoMap = new Map(alunos.map((a) => [a.id, a]));
  const porProf = new Map();
  const linhaDe = (profId, turmaId) => {
    if (!porProf.has(profId)) porProf.set(profId, new Map());
    const m = porProf.get(profId);
    if (!m.has(turmaId)) m.set(turmaId, { turmaId, turma: turmaMap.get(turmaId) || null, aulas: 0, chuva: 0, outras: 0, receita: 0, pagas: 0, valor: 0 });
    return m.get(turmaId);
  };
  const semProfessor = { aulas: 0, receita: 0, turmas: new Set() };
  for (const p of presencas) {
    if (!p.data || monthKey(p.data) !== ym) continue;
    const t = turmaMap.get(p.turmaId);
    const profId = p.professorId || t?.professorId;
    if (!profId) { if (p.status === 'realizada') { semProfessor.aulas++; semProfessor.turmas.add(p.turmaId); } continue; }
    const l = linhaDe(profId, p.turmaId);
    if (p.status === 'realizada') l.aulas++;
    else if (p.status === 'cancelada-chuva') l.chuva++;
    else l.outras++;
  }
  // receita do mês: mensalidades pagas no mês, líquidas de multa e juros, rateadas entre as turmas do aluno
  let receitaSemTurma = 0;
  for (const m of mensalidades) {
    if (m.tipo !== 'mensalidade' || m.status !== 'paga' || !m.pagoEm || monthKey(m.pagoEm) !== ym) continue;
    const liquido = m.valorBase !== undefined ? (Number(m.valorBase) || 0) - (Number(m.descontoAplicado) || 0) : Number(m.valorPago) || 0;
    const a = alunoMap.get(m.alunoId);
    const ts = a ? (a.turmaIds || []).map((id) => turmaMap.get(id)).filter(Boolean) : [];
    if (!ts.length) { receitaSemTurma += liquido; continue; }
    const parte = liquido / ts.length;
    for (const t of ts) {
      if (t.professorId) linhaDe(t.professorId, t.id).receita += parte;
      else semProfessor.receita += parte;
    }
  }
  const out = [];
  for (const prof of profs) {
    const m = porProf.get(prof.id) || new Map();
    // turmas que ele titulariza e estão ativas aparecem mesmo sem movimento
    for (const t of turmas) if (t.professorId === prof.id && ativaOk(t) && !m.has(t.id)) { porProf.has(prof.id) || porProf.set(prof.id, m); m.set(t.id, { turmaId: t.id, turma: t, aulas: 0, chuva: 0, outras: 0, receita: 0, pagas: 0, valor: 0 }); }
    const linhas = [...m.values()].sort((a, b) => String(a.turma?.nome || '').localeCompare(String(b.turma?.nome || ''), 'pt-BR'));
    const tipo = prof.pagamento?.tipo || 'porAula', vp = Number(prof.pagamento?.valor) || 0;
    for (const l of linhas) {
      l.pagas = l.aulas + (pagarChuva ? l.chuva : 0);
      if (tipo === 'porAula') l.valor = round2(l.pagas * vp);
      else if (tipo === 'percentual') l.valor = round2((l.receita * vp) / 100);
      l.receita = round2(l.receita);
    }
    const aulas = sum(linhas, (l) => l.aulas), chuva = sum(linhas, (l) => l.chuva), outras = sum(linhas, (l) => l.outras);
    const movimento = aulas + chuva + outras > 0 || sum(linhas, (l) => l.receita) > 0;
    if (prof.ativo === false && !movimento) continue;
    const total = tipo === 'fixo' ? round2(vp) : round2(sum(linhas, (l) => l.valor));
    out.push({ prof, tipo, valorBase: vp, linhas, aulas, chuva, outras, pagas: sum(linhas, (l) => l.pagas), receita: round2(sum(linhas, (l) => l.receita)), total });
  }
  out.sort((a, b) => String(a.prof.nome).localeCompare(String(b.prof.nome), 'pt-BR'));
  return { itens: out, totalGeral: round2(sum(out, (r) => r.total)), semProfessor: { aulas: semProfessor.aulas, receita: round2(semProfessor.receita) }, receitaSemTurma: round2(receitaSemTurma) };
}

const repasseDados = () => ({ profs: S.all('professores'), turmas: S.all('turmas'), presencas: S.all('presencas'), alunos: S.all('alunos'), mensalidades: S.all('mensalidades') });
const idRepasse = (profId, ym) => `lrp_${profId}_${ym}`;
const descRepasse = (nome, ym) => `Repasse ${nome} ${fmtMonth(ym)}`;
const pagarChuvaOn = () => S.config().repassePagarChuva === true;

async function gravarRepasse(r, ym, vencimento) {
  const id = idRepasse(r.prof.id, ym);
  const ex = S.get('lancamentos', id);
  const base = { descricao: descRepasse(r.prof.nome, ym), valor: r.total, fornecedor: r.prof.nome, refId: r.prof.id, competencia: ym };
  let doc, atualizou = false;
  if (ex) {
    atualizou = true;
    doc = { ...S.clone(ex), ...base, tipo: 'despesa', categoria: 'Professores' };
    if (ex.status === 'cancelado') { doc.status = 'previsto'; }
    if (vencimento) doc.vencimento = vencimento;
  } else {
    doc = { id, tipo: 'despesa', categoria: 'Professores', ...base, vencimento: vencimento || dueDate(addMonths(ym, 1), 5), status: 'previsto' };
  }
  await S.save('lancamentos', doc);
  return { atualizou, antes: ex ? Number(ex.valor) || 0 : null };
}

function lancarRepasse(r, ym) {
  if (!(r.total > 0)) return toast('O valor deste repasse é zero; não há o que lançar.', 'warn');
  const id = idRepasse(r.prof.id, ym);
  const ex = S.get('lancamentos', id);
  const pago = ex?.status === 'pago';
  formModal({
    title: ex ? 'Atualizar despesa do repasse' : 'Lançar repasse como despesa', subtitle: `${r.prof.nome} · ${fmtMonth(ym)} · ${money(r.total)}`, size: 'sm', cols: 1,
    submitLabel: ex ? 'Atualizar despesa' : 'Lançar despesa',
    fields: [{ name: 'vencimento', label: 'Vencimento do pagamento', type: 'date', required: true, hint: pago ? 'Este repasse já foi pago; a data de vencimento não muda.' : 'Normalmente o repasse é pago no início do mês seguinte.' }],
    values: { vencimento: ex?.vencimento || dueDate(addMonths(ym, 1), 5) },
    bodyBefore: ex ? `<div class="alert alert-warn" style="margin-bottom:12px">${icon('alert', 16)}<div>Este repasse já foi lançado (${money(ex.valor)}${pago ? ', já pago' : ''}). O valor será atualizado para ${money(r.total)}.</div></div>` : '',
    onSave: async (v, close) => {
      const res = await gravarRepasse(r, ym, pago ? '' : v.vencimento);
      toast(res.atualizou ? `Despesa atualizada: ${money(res.antes)} → ${money(r.total)}` : `Repasse de ${r.prof.nome} lançado em Financeiro`, res.atualizou ? 'warn' : 'ok');
      close();
      return false;
    },
  });
}

function pagarRepasse(r, ym) {
  if (!(r.total > 0)) return toast('O valor deste repasse é zero; não há o que pagar.', 'warn');
  formModal({
    title: 'Marcar repasse como pago', subtitle: `${r.prof.nome} · ${fmtMonth(ym)} · ${money(r.total)}`, size: 'sm', cols: 1, submitLabel: 'Marcar como pago',
    fields: [
      { name: 'pagoEm', label: 'Data do pagamento', type: 'date', required: true },
      { name: 'forma', label: 'Forma de pagamento', type: 'select', options: R.FORMAS.filter((f) => f.v !== 'convenio').map((f) => ({ v: f.v, l: f.l })) },
    ],
    values: { pagoEm: today(), forma: 'pix' },
    onSave: async (v, close) => {
      const id = idRepasse(r.prof.id, ym);
      const ex = S.get('lancamentos', id);
      if (!ex || ex.status !== 'pago') await gravarRepasse(r, ym, '');
      await S.patch('lancamentos', id, { status: 'pago', pagoEm: v.pagoEm, forma: v.forma });
      toast(`Repasse de ${r.prof.nome} marcado como pago`);
      close();
      return false;
    },
  });
}

async function desfazerPagamento(r, ym) {
  const id = idRepasse(r.prof.id, ym);
  const ex = S.get('lancamentos', id);
  if (!ex) return;
  const ok = await confirmBox({ title: 'Desfazer pagamento', message: `Voltar o repasse de ${r.prof.nome} (${money(ex.valor)}) para "previsto"? Ele deixa de contar como saída do caixa.`, confirmLabel: 'Desfazer pagamento', danger: true });
  if (!ok) return;
  const { pagoEm, forma, ...resto } = S.clone(ex);
  await S.save('lancamentos', { ...resto, status: 'previsto' });
  toast('Pagamento desfeito');
}

async function lancarTodos(res, ym) {
  const alvo = res.itens.filter((r) => r.total > 0 && S.get('lancamentos', idRepasse(r.prof.id, ym))?.status !== 'pago');
  if (!alvo.length) return toast('Nada para lançar: todos os repasses estão zerados ou já pagos.', 'warn');
  const ok = await confirmBox({ title: 'Lançar todos os repasses', message: `Lançar ${alvo.length} repasse${alvo.length > 1 ? 's' : ''} de ${fmtMonth(ym)} como despesa prevista (total ${money(sum(alvo, (r) => r.total))})? Os já lançados serão atualizados.`, confirmLabel: 'Lançar todos' });
  if (!ok) return;
  for (const r of alvo) await gravarRepasse(r, ym, '');
  toast(`${alvo.length} repasse${alvo.length > 1 ? 's lançados' : ' lançado'}`);
}

function exportarRepasse(res, ym) {
  const f = (n) => Number(n).toFixed(2).replace('.', ',');
  const rows = [['Mês', 'Professor', 'Forma de pagamento', 'Turma', 'Aulas realizadas', 'Canceladas por chuva', 'Outras canceladas', 'Aulas pagas', 'Receita rateada (R$)', 'Valor a pagar (R$)']];
  for (const r of res.itens) {
    if (!r.linhas.length) rows.push([ym, r.prof.nome, pagamentoLabel(r.prof.pagamento), '', 0, 0, 0, 0, f(0), f(r.total)]);
    r.linhas.forEach((l, k) => rows.push([ym, r.prof.nome, pagamentoLabel(r.prof.pagamento), l.turma?.nome || '(turma removida)', l.aulas, l.chuva, l.outras, l.pagas, f(l.receita), r.tipo === 'fixo' ? (k === 0 ? f(r.total) : f(0)) : f(l.valor)]));
    rows.push([ym, r.prof.nome, 'TOTAL', '', r.aulas, r.chuva, r.outras, r.pagas, f(r.receita), f(r.total)]);
  }
  rows.push([ym, 'TOTAL GERAL', '', '', sum(res.itens, (r) => r.aulas), sum(res.itens, (r) => r.chuva), sum(res.itens, (r) => r.outras), sum(res.itens, (r) => r.pagas), f(sum(res.itens, (r) => r.receita)), f(res.totalGeral)]);
  exportCSV(`repasse-professores-${ym}.csv`, rows);
}

function repasseHTML() {
  const pagarChuva = pagarChuvaOn();
  const res = calcRepasse(mesRep, repasseDados(), { pagarChuva });
  const aulas = sum(res.itens, (r) => r.aulas), chuva = sum(res.itens, (r) => r.chuva);
  const barra = `<div class="toolbar tur-toolbar" style="margin-bottom:10px">
    <div class="row" style="gap:4px">${btn('', { act: 'mes-ant', ic: 'chevL', title: 'Mês anterior' })}<label class="tur-flt"><span>Mês</span><input type="month" id="tur-mes" value="${esc(mesRep)}"></label>${btn('', { act: 'mes-prox', ic: 'chevR', title: 'Próximo mês' })}</div>
    <label class="check tur-chuva"><input type="checkbox" id="tur-chuva"${pagarChuva ? ' checked' : ''}><span>Pagar aulas canceladas por chuva</span></label>
    <div class="grow"></div>
    ${btn('Lançar todos como despesa', { act: 'lancar-todos', ic: 'receipt' })}
    ${btn('Exportar CSV', { act: 'rep-csv', ic: 'download' })}
  </div>`;
  const kpis = `<div class="grid g4" style="margin-bottom:14px">
    ${kpi({ label: 'Total a repassar', value: money(res.totalGeral), sub: fmtMonth(mesRep), kind: 'brand', icon: 'cash' })}
    ${kpi({ label: 'Aulas realizadas', value: String(aulas), sub: 'contam para o repasse', kind: 'ok', icon: 'check' })}
    ${kpi({ label: 'Canceladas por chuva', value: String(chuva), sub: pagarChuva ? 'pagas (política ligada)' : 'não pagas (política desligada)', kind: chuva ? 'warn' : '', icon: 'rain' })}
    ${kpi({ label: 'Professores', value: String(res.itens.length), sub: 'com repasse neste mês', icon: 'users' })}
  </div>`;
  if (!res.itens.length) return barra + kpis + empty('Nenhum repasse neste mês', 'Cadastre professores e registre as chamadas para calcular o repasse.');
  const cards = res.itens.map((r) => {
    const ex = S.get('lancamentos', idRepasse(r.prof.id, mesRep));
    const estado = !ex || ex.status === 'cancelado' ? pill('Não lançado', 'muted') : ex.status === 'pago' ? pill(`Pago em ${fmtDate(ex.pagoEm)}`, 'ok') : pill('Lançado (previsto)', 'warn');
    const difere = ex && ex.status !== 'cancelado' && Math.abs((Number(ex.valor) || 0) - r.total) > 0.004;
    const linhas = r.linhas.map((l, k) => {
      const cel = r.tipo === 'fixo' ? (k === 0 ? 'fixo no mês' : '—') : money(l.valor);
      return `<tr><td>${l.turma ? esc(l.turma.nome) : '<span class="muted">(turma removida)</span>'}${l.turma && !ativaOk(l.turma) ? ` ${pill('Inativa', 'muted')}` : ''}${l.turma && l.turma.professorId !== r.prof.id ? ` ${pill('Substituição', 'info')}` : ''}</td><td class="num">${l.aulas}</td><td class="num">${l.chuva || '—'}</td><td class="num">${l.outras || '—'}</td><td class="num">${l.pagas}</td>${r.tipo === 'percentual' ? `<td class="num">${money(l.receita)}</td>` : ''}<td class="num">${cel}</td></tr>`;
    }).join('');
    const sem = `<tr><td><b>Total</b></td><td class="num"><b>${r.aulas}</b></td><td class="num"><b>${r.chuva}</b></td><td class="num"><b>${r.outras}</b></td><td class="num"><b>${r.pagas}</b></td>${r.tipo === 'percentual' ? `<td class="num"><b>${money(r.receita)}</b></td>` : ''}<td class="num"><b>${money(r.total)}</b></td></tr>`;
    return `<section class="card tur-rep"><header class="card-h"><div><h2>${esc(r.prof.nome)}${r.prof.ativo === false ? ' <small class="muted">(inativo)</small>' : ''}</h2><div class="small muted">${esc(pagamentoLabel(r.prof.pagamento))}</div></div>
      <div class="tur-rep-total"><span class="muted small">A pagar</span><b>${money(r.total)}</b></div></header>
      <div class="card-b stack-sm">
        <div class="chips">${estado}${difere ? pill(`Lançado com ${money(ex.valor)}: atualize`, 'warn') : ''}${r.chuva && !pagarChuva ? pill(`${r.chuva} aula${r.chuva > 1 ? 's' : ''} de chuva não paga${r.chuva > 1 ? 's' : ''}`, 'info') : ''}</div>
        <div class="scroll-x"><table class="tbl"><thead><tr><th>Turma</th><th class="num">Aulas dadas</th><th class="num">Chuva</th><th class="num">Outras canc.</th><th class="num">Pagas</th>${r.tipo === 'percentual' ? '<th class="num">Receita rateada</th>' : ''}<th class="num">Valor</th></tr></thead><tbody>${linhas}${sem}</tbody></table></div>
        <div class="row">
          ${ex?.status === 'pago' ? btn('Desfazer pagamento', { act: 'rep-desfazer', small: true, data: { id: r.prof.id } }) : btn('Marcar como pago', { act: 'rep-pagar', kind: 'primary', small: true, ic: 'check', data: { id: r.prof.id } })}
          ${btn(ex && ex.status !== 'cancelado' ? 'Atualizar despesa' : 'Lançar como despesa', { act: 'rep-lancar', small: true, ic: 'receipt', data: { id: r.prof.id } })}
        </div>
      </div></section>`;
  }).join('');
  const avisos = [];
  if (res.semProfessor.aulas) avisos.push(`${res.semProfessor.aulas} aula${res.semProfessor.aulas > 1 ? 's realizadas' : ' realizada'} em turmas sem professor não entram no repasse.`);
  if (res.receitaSemTurma) avisos.push(`${money(res.receitaSemTurma)} em mensalidades pagas de alunos sem turma não entram no repasse percentual.`);
  return barra + kpis + (avisos.length ? `<div class="stack-sm" style="margin-bottom:14px">${avisos.map((a) => `<div class="alert alert-info">${icon('info', 16)}<div>${esc(a)}</div></div>`).join('')}</div>` : '') + `<div class="stack">${cards}</div>
    <p class="small muted" style="margin-top:10px">Como calculamos: por aula = aulas realizadas × valor; fixo = valor mensal; percentual = % sobre as mensalidades pagas no mês (sem multa e juros) dos alunos das turmas dele, divididas igualmente entre as turmas de cada aluno. Aulas canceladas por chuva só entram se a opção acima estiver ligada.</p>`;
}

function professoresHTML(d) {
  const lista = d.profs.slice().sort(byName);
  const linhas = lista.map((p) => {
    const ts = d.turmas.filter((t) => t.professorId === p.id);
    const ativas = ts.filter(ativaOk);
    const pend = p.ativo === false && ativas.length;
    return `<tr><td><div class="who">${avatar(p.nome, 34)}<div><b>${esc(p.nome)}</b><small>${p.telefone ? esc(fmtPhone(p.telefone)) : 'Sem telefone'}</small></div></div></td>
      <td>${esc(pagamentoLabel(p.pagamento))}</td>
      <td>${ativas.length ? `${ativas.length} turma${ativas.length > 1 ? 's' : ''}` : '<span class="muted">Nenhuma</span>'}${pend ? ` ${pill('Tem turma ativa', 'warn')}` : ''}</td>
      <td>${p.ativo === false ? pill('Inativo', 'muted') : pill('Ativo', 'ok')}</td>
      <td><div class="cell-actions">${p.telefone ? `<a class="btn btn-ghost btn-sm btn-icon" href="${esc(waLink(p.telefone))}" target="_blank" rel="noopener" title="Chamar ${esc(p.nome)} no WhatsApp" aria-label="Chamar ${esc(p.nome)} no WhatsApp">${icon('whats', 14)}</a>` : ''}${btn('Editar', { act: 'prof-edit', ic: 'edit', small: true, data: { id: p.id } })}${btn('', { act: 'prof-del', ic: 'trash', small: true, data: { id: p.id }, title: `Excluir ${p.nome}` })}</div></td></tr>`;
  }).join('');
  return section('Professores', lista.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Professor</th><th>Pagamento</th><th>Turmas</th><th>Situação</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>` : empty('Nenhum professor cadastrado', 'Cadastre quem dá aula para vincular às turmas e calcular o repasse.', btn('Novo professor', { act: 'prof-novo', kind: 'primary', ic: 'plus' })), btn('Novo professor', { act: 'prof-novo', ic: 'plus', small: true }), 'card-flush')
    + `<div class="tur-rep-h"><h2>Repasse de ${esc(fmtMonth(mesRep))}</h2><p class="muted small">Quanto pagar a cada professor neste mês.</p></div>` + repasseHTML();
}

function formProfessor(id) {
  const ex = id ? S.get('professores', id) : null;
  if (id && !ex) return toast('Professor não encontrado', 'warn');
  const tipo = ex?.pagamento?.tipo || 'porAula';
  const vals = { nome: ex?.nome || '', telefone: ex?.telefone || '', ativo: ex ? ex.ativo !== false : true, tipo, valorMoney: tipo !== 'percentual' ? (ex?.pagamento?.valor ?? '') : '', valorPct: tipo === 'percentual' ? (ex?.pagamento?.valor ?? '') : '' };
  const fields = [
    { name: 'nome', label: 'Nome', type: 'text', required: true, span: 2 },
    { name: 'telefone', label: 'Telefone (WhatsApp)', type: 'tel', placeholder: '(31) 99999-9999' },
    { name: 'ativo', label: 'Professor ativo', type: 'checkbox' },
    { name: 'tipo', label: 'Como recebe', type: 'select', options: R.PAG_PROF.map((p) => ({ v: p.v, l: p.l })) },
    { name: 'valorMoney', label: 'Valor por aula (R$)', type: 'money' },
    { name: 'valorPct', label: 'Percentual da receita (%)', type: 'number', min: 0, max: 100, step: 0.5, hint: 'Sobre as mensalidades pagas dos alunos das turmas dele.' },
  ];
  formModal({
    title: ex ? 'Editar professor' : 'Novo professor', fields, values: vals, size: 'md', submitLabel: ex ? 'Salvar professor' : 'Cadastrar professor',
    onOpen: (el) => {
      const sel = el.querySelector('#f_tipo');
      const ajusta = () => {
        const t = sel.value;
        const m = el.querySelector('#f_valorMoney').closest('.field'), p = el.querySelector('#f_valorPct').closest('.field');
        m.style.display = t === 'percentual' ? 'none' : ''; p.style.display = t === 'percentual' ? '' : 'none';
        m.querySelector('label').textContent = t === 'fixo' ? 'Valor fixo por mês (R$)' : 'Valor por aula (R$)';
      };
      sel.addEventListener('change', ajusta);
      ajusta();
    },
    onSave: async (v, close) => {
      const pct = v.tipo === 'percentual';
      const valor = pct ? Number(v.valorPct) : Number(v.valorMoney);
      if (!(valor > 0)) { toast(pct ? 'Informe o percentual (maior que zero).' : 'Informe o valor que o professor recebe.', 'warn'); return false; }
      if (pct && valor > 100) { toast('O percentual não pode passar de 100%.', 'warn'); return false; }
      const dup = S.all('professores').find((p) => p.id !== id && norm(p.nome) === norm(v.nome));
      if (dup) { const ok = await confirmBox({ title: 'Nome repetido', message: `Já existe um professor chamado "${dup.nome}". Cadastrar mesmo assim?`, confirmLabel: 'Cadastrar mesmo assim' }); if (!ok) return false; }
      if (ex && !v.ativo && ex.ativo !== false) {
        const n = S.all('turmas').filter((t) => t.professorId === id && ativaOk(t)).length;
        if (n) { const ok = await confirmBox({ title: 'Professor com turmas', message: `${v.nome} ainda é o professor de ${n} turma${n > 1 ? 's' : ''} ativa${n > 1 ? 's' : ''}. Inativar mesmo assim? As turmas vão aparecer em alerta até você trocar o professor.`, confirmLabel: 'Inativar' }); if (!ok) return false; }
      }
      await S.save('professores', { ...(ex ? S.clone(ex) : {}), nome: v.nome, telefone: v.telefone, ativo: v.ativo, pagamento: { tipo: v.tipo, valor } });
      toast(ex ? 'Professor atualizado' : 'Professor cadastrado');
      close();
      return false;
    },
  });
}

async function excluirProfessor(id) {
  const p = S.get('professores', id);
  if (!p) return;
  const turmas = S.all('turmas').filter((t) => t.professorId === id).length;
  const pres = S.all('presencas').filter((x) => x.professorId === id).length;
  const lanc = S.all('lancamentos').filter((l) => l.id.startsWith(`lrp_${id}_`)).length;
  if (turmas || pres || lanc) {
    toast(`Não dá para excluir ${p.nome}: há ${[turmas && `${turmas} turma${turmas > 1 ? 's' : ''}`, pres && `${pres} aula${pres > 1 ? 's' : ''} registrada${pres > 1 ? 's' : ''}`, lanc && `${lanc} repasse${lanc > 1 ? 's' : ''}`].filter(Boolean).join(', ')} ligados a ele. Edite e desmarque "Professor ativo".`, 'warn', 6500);
    return;
  }
  const ok = await confirmBox({ title: 'Excluir professor', message: `Excluir ${p.nome}? Isso não pode ser desfeito.`, confirmLabel: 'Excluir', danger: true });
  if (!ok) return;
  await S.remove('professores', id);
  toast('Professor excluído');
}

// ---------------------------------------------------------------- módulo
const subtituloGeral = (d) => {
  const n = d.ativas.length;
  const alunos = new Set();
  for (const i of d.infos.values()) if (i.ativa) i.mem.forEach((a) => alunos.add(a.id));
  return `${n} turma${n === 1 ? '' : 's'} ativa${n === 1 ? '' : 's'} · ${alunos.size} aluno${alunos.size === 1 ? '' : 's'} em turma`;
};

export const view = {
  id: 'turmas', label: 'Turmas', icon: 'calendar', group: 'Aulas',
  badge: () => contarAlertas(),
  render(root) {
    const d = dados();
    const nAl = d.ativas.filter((t) => ['lotada', 'abaixo'].includes(d.infos.get(t.id).status) && (d.infos.get(t.id).status === 'abaixo' || d.infos.get(t.id).fila.length)).length;
    const acoes = btn('Nova turma', { act: 'nova', kind: 'primary', ic: 'plus' }) + (tab === 'professores' ? btn('Novo professor', { act: 'prof-novo', ic: 'plus' }) : '');
    let corpo = '';
    if (tab === 'grade') corpo = filtrosHTML(d, false) + `<div id="tur-res">${gradeHTML(filtrar(d), d)}</div>`;
    else if (tab === 'turmas') corpo = alertasGlobaisHTML(d) + filtrosHTML(d, true) + `<div id="tur-res">${listaCartoes(d)}</div>`;
    else corpo = professoresHTML(d);
    root.innerHTML = pageHead('Turmas', esc(subtituloGeral(d)), acoes)
      + tabsHTML([{ id: 'grade', label: 'Grade semanal' }, { id: 'turmas', label: 'Turmas', badge: nAl || '' }, { id: 'professores', label: 'Professores' }], tab)
      + corpo;
    if (bound.has(root)) return;
    bound.add(root);

    on(root, 'click', '[data-tab]', (ev, b) => { tab = b.dataset.tab; view.render(root); window.scrollTo(0, 0); });
    on(root, 'click', '[data-act="nova"]', () => nav.open('novaTurma'));
    on(root, 'click', '[data-act="abrir"]', (ev, el) => { if (ev.target.closest('[data-act]') !== el) return; nav.open('turma', el.dataset.id); });
    on(root, 'click', '[data-act="editar"]', (ev, b) => nav.open('editarTurma', b.dataset.id));
    on(root, 'click', '[data-act="chamada"]', (ev, b) => nav.open('chamada', { turmaId: b.dataset.id, data: today() }));
    on(root, 'click', '[data-act="aluno"]', (ev, b) => nav.open('aluno', b.dataset.id));
    on(root, 'click', '[data-act="ver-sem-turma"]', () => nav.go('alunos', { filtro: 'sem-turma', semTurma: true }));
    // filtros
    root.addEventListener('change', (e) => {
      const id = e.target.id;
      if (id === 'tur-fq') fQuadra = e.target.value;
      else if (id === 'tur-fp') fProf = e.target.value;
      else if (id === 'tur-fn') fNivel = e.target.value;
      else if (id === 'tur-fa') fAtiva = e.target.value;
      else if (id === 'tur-mes') { if (!e.target.value) return; mesRep = e.target.value; }
      else if (id === 'tur-chuva') {
        const v = e.target.checked;
        const cur = S.get('config', 'main');
        S.save('config', { ...(cur ? S.clone(cur) : { id: 'main' }), repassePagarChuva: v }).then(() => view.render(root)).catch(() => toast('Não foi possível salvar a opção.', 'danger'));
        return;
      } else return;
      view.render(root);
    });
    root.addEventListener('input', debounce((e) => {
      if (e.target.id !== 'tur-q') return;
      q = e.target.value;
      const res = root.querySelector('#tur-res');
      if (res) res.innerHTML = listaCartoes(dados());
    }, 120));
    // professores
    on(root, 'click', '[data-act="prof-novo"]', () => formProfessor(null));
    on(root, 'click', '[data-act="prof-edit"]', (ev, b) => formProfessor(b.dataset.id));
    on(root, 'click', '[data-act="prof-del"]', (ev, b) => excluirProfessor(b.dataset.id));
    // repasse
    const itemRep = (id) => calcRepasse(mesRep, repasseDados(), { pagarChuva: pagarChuvaOn() }).itens.find((r) => r.prof.id === id);
    on(root, 'click', '[data-act="mes-ant"]', () => { mesRep = addMonths(mesRep, -1); view.render(root); });
    on(root, 'click', '[data-act="mes-prox"]', () => { mesRep = addMonths(mesRep, 1); view.render(root); });
    on(root, 'click', '[data-act="rep-lancar"]', (ev, b) => { const r = itemRep(b.dataset.id); if (r) lancarRepasse(r, mesRep); });
    on(root, 'click', '[data-act="rep-pagar"]', (ev, b) => { const r = itemRep(b.dataset.id); if (r) pagarRepasse(r, mesRep); });
    on(root, 'click', '[data-act="rep-desfazer"]', (ev, b) => { const r = itemRep(b.dataset.id); if (r) desfazerPagamento(r, mesRep); });
    on(root, 'click', '[data-act="lancar-todos"]', () => lancarTodos(calcRepasse(mesRep, repasseDados(), { pagarChuva: pagarChuvaOn() }), mesRep));
    on(root, 'click', '[data-act="rep-csv"]', () => exportarRepasse(calcRepasse(mesRep, repasseDados(), { pagarChuva: pagarChuvaOn() }), mesRep));
  },
};

export const css = `
.tur-toolbar { align-items: flex-end; }
.tur-toolbar .search { align-self: flex-end; }
.tur-toolbar .search input { width: 100%; font: 400 15px var(--f-body); color: var(--ink); background: var(--surface); border: 1px solid var(--line-2); border-radius: 9px; padding: 8px 11px 8px 34px; min-height: 38px; }
.tur-rep-h { margin: 22px 0 10px; }
#tur-det .kv { grid-template-columns: 120px minmax(0, 1fr); }
.tur-flt { display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; color: var(--muted); font-weight: 500; }
.tur-flt select, .tur-flt input { min-width: 140px; }
.tur-chuva { padding-bottom: 8px; }
.tur-legend { display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: 8px; align-items: center; }
.tur-legend .dot { margin-right: 4px; }
.tur-d-ok { background: var(--brand); } .tur-d-lot { background: var(--info); } .tur-d-low { background: var(--danger); }
.tur-gridwrap { border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.tur-grid { display: grid; grid-template-columns: 58px repeat(7, minmax(122px, 1fr)); min-width: 900px; }
.tur-th { position: sticky; top: 0; background: var(--surface-2); border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); padding: 8px 6px; text-align: center; font: 600 14px var(--f-display); letter-spacing: .04em; text-transform: uppercase; }
.tur-th small { display: block; font: 400 11.5px var(--f-body); text-transform: none; letter-spacing: 0; color: var(--muted); }
.tur-th-off { color: var(--muted); }
.tur-time { padding: 8px 6px; font: 600 13px var(--f-body); color: var(--muted); border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); text-align: center; background: var(--surface-2); }
.tur-cell { padding: 5px; border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); min-height: 64px; min-width: 0; }
.tur-blk { display: flex; flex-direction: column; gap: 1px; width: 100%; text-align: left; border: 1px solid var(--line); border-left: 4px solid var(--brand); background: var(--brand-soft); color: var(--ink); border-radius: 8px; padding: 5px 7px; font: 400 12.5px/1.3 var(--f-body); cursor: pointer; margin-bottom: 5px; min-width: 0; }
.tur-blk:last-child { margin-bottom: 0; }
.tur-blk:hover { filter: brightness(.97); border-color: var(--line-2); }
.tur-lot { border-left-color: var(--info); background: var(--info-soft); }
.tur-low { border-left-color: var(--danger); background: var(--danger-soft); }
.tur-off { border-left-color: var(--line-2); border-style: dashed; background: var(--surface-2); color: var(--muted); }
.tur-blk-top { display: flex; justify-content: space-between; gap: 6px; align-items: center; }
.tur-blk-t { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tur-blk-o { flex: none; font: 700 13px var(--f-display); font-variant-numeric: tabular-nums; background: var(--surface); border-radius: 99px; padding: 0 7px; border: 1px solid var(--line); }
.tur-blk-n { font-weight: 600; }
.tur-blk-l { color: var(--ink-2); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tur-blk-s { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tur-blk-c { color: var(--danger); font-weight: 600; font-size: 11.5px; }
.tur-warn { color: var(--warn) !important; }
.tur-days { display: none; }
.tur-day { margin-bottom: 14px; }
.tur-day h3 { margin-bottom: 6px; display: flex; gap: 8px; align-items: baseline; }
.tur-day h3 small { font: 400 12.5px var(--f-body); color: var(--muted); }
.tur-day .tur-blk { padding: 9px 11px; font-size: 14px; min-height: 44px; }
.tur-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 14px; }
.tur-card { cursor: pointer; }
.tur-card:hover { border-color: var(--line-2); }
.tur-card-off { opacity: .8; }
.tur-title { background: none; border: 0; padding: 0; margin: 0; font: 600 19px/1.15 var(--f-display); color: var(--ink); cursor: pointer; text-align: left; letter-spacing: .01em; }
.tur-title:hover { color: var(--brand); text-decoration: underline; }
.tur-title-sm { font: 600 15.5px/1.2 var(--f-body); }
.tur-occ { font: 600 26px var(--f-display); line-height: 1; white-space: nowrap; }
.tur-occ span { font-size: 16px; color: var(--muted); }
.tur-kv { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 4px 6px; margin: 0; font-size: 14px; align-items: center; }
.tur-kv dt { color: var(--muted); } .tur-kv dd { margin: 0; }
.tur-alerts { margin-bottom: 14px; }
.tur-alerts .alert .btn-link { padding: 2px 6px; min-height: 30px; }
.tur-li { flex-wrap: wrap; }
.tur-li .grow { min-width: 180px; }
.tur-pos { width: 28px; height: 28px; border-radius: 50%; background: var(--surface-2); border: 1px solid var(--line); display: grid; place-items: center; font: 600 13px var(--f-display); flex: none; }
.tur-big { font: 600 40px/1 var(--f-display); font-variant-numeric: tabular-nums; }
.tur-foot { padding-top: 4px; }
.tur-list .li { padding-left: 16px; padding-right: 16px; }
.tur-rep-total { text-align: right; display: flex; flex-direction: column; }
.tur-rep-total b { font: 600 26px var(--f-display); font-variant-numeric: tabular-nums; }
.tur-rep .tbl th, .tur-rep .tbl td { padding-left: 10px; padding-right: 10px; }
@media (max-width: 700px) {
  .tur-gridwrap, .tur-legend span:last-child { display: none; }
  .tur-days { display: block; }
  .tur-flt { flex: 1 1 140px; } .tur-flt select, .tur-flt input { width: 100%; min-width: 0; }
  .tur-cards { grid-template-columns: minmax(0, 1fr); }
  .tur-li .row { width: 100%; }
}
`;
