// Cobrança por WhatsApp (sem API): a recepção clica no link, o WhatsApp abre com a mensagem pronta e depois marca "enviado".
import * as S from '../store.js';
import * as nav from '../nav.js';
import { esc, money, fmtDate, fmtDM, norm, debounce, today, addDays, diffDays, fmtPhone, onlyDigits, byName, round2, monthKey } from '../util.js';
import { icon, pageHead, kpi, pill, empty, btn, on, confirmBox, toast, modal, section, tabsHTML, waButton, avatar, copyText, formModal } from '../ui.js';
import * as R from '../rules.js';

// ---------------- estado do módulo ----------------
let tab = 'hoje';
let faixa = 'todas';
let qHist = '';
let histEtapa = '';
let tplSel = 'lembrete';
let diasCortesia = 7;
const drafts = new Map();     // mensagens editadas na fila (por dia/cobrança/etapa)
const tplDrafts = {};         // modelos editados e ainda não salvos
const puladas = new Set();    // cobranças puladas na sessão ("Abrir próximo")
const bound = new WeakSet();

const ORDEM_FILA = ['lembrete', 'hoje', 'atraso3', 'atraso10'];
const ETAPA_TITULO = { lembrete: 'Lembrete', hoje: 'Vence hoje', atraso3: 'Atraso amigável', atraso10: 'Atraso 10+ dias' };
const ETAPA_DICA = {
  lembrete: 'Faltam até 3 dias para vencer.',
  hoje: 'Vence hoje.',
  atraso3: 'Atrasou de 1 a 9 dias: tom leve, de esquecimento.',
  atraso10: 'Atrasou 10 dias ou mais: mostra o valor atualizado.',
};
const ETAPA_CURTO = { lembrete: 'Lembrete', hoje: 'Vence hoje', atraso3: 'Atraso amigável', atraso10: 'Atraso 10+ dias', pagamento: 'Pagamento recebido', uniformePronto: 'Uniforme pronto' };
const etapaLabel = (id) => ETAPA_CURTO[id] || R.ETAPAS.find((e) => e.id === id)?.l || id;
const ETAPAS_COBRANCA = ['lembrete', 'hoje', 'atraso3', 'atraso10', 'pagamento'];
const FAIXAS = [
  { id: 'f1', l: '1 a 7 dias' },
  { id: 'f2', l: '8 a 30 dias' },
  { id: 'f3', l: 'Mais de 30 dias' },
];
const VARS = [
  ['nome', 'Primeiro nome de quem paga'], ['mes', 'Mês da cobrança'], ['valor', 'Valor a pagar hoje'], ['vencimento', 'Data de vencimento'],
  ['pix', 'Chave Pix da arena'], ['arena', 'Nome da arena'], ['valor_atualizado', 'Valor com multa e juros'], ['principal', 'Valor da mensalidade'],
  ['multa', 'Multa por atraso'], ['juros', 'Juros por atraso'],
];
const VARS_POR_ETAPA = { uniformePronto: ['nome', 'arena'] };
const PALAVRAS_FEIAS = ['devedor', 'inadimplente', 'inadimplencia', 'calote', 'protesto', 'serasa', 'spc', 'processo', 'cobranca judicial', 'vergonha', 'ultimo aviso'];

// ---------------- dados ----------------
const hojeISO = () => today();
function avisosDe(hoje) { return S.all('avisos').filter((a) => a.data === hoje); }
function indiceHoje(hoje) {
  const mens = new Set(); const alunos = new Map();
  for (const a of avisosDe(hoje)) {
    if (a.mensalidadeId) mens.add(a.mensalidadeId);
    alunos.set(a.alunoId, (alunos.get(a.alunoId) || 0) + 1);
  }
  return { mens, alunos };
}
// itens da régua que ainda precisam ser enviados hoje
function fila(hoje = hojeISO()) {
  const idx = indiceHoje(hoje);
  const pend = [];
  for (const m of S.all('mensalidades')) {
    const etapa = R.etapaSugerida(m, hoje);
    if (!etapa || idx.mens.has(m.id)) continue;
    const aluno = S.get('alunos', m.alunoId);
    if (!aluno) continue;
    pend.push({ m, aluno, etapa, dias: diffDays(hoje, m.vencimento) });
  }
  pend.sort((a, b) => ORDEM_FILA.indexOf(a.etapa) - ORDEM_FILA.indexOf(b.etapa) || b.dias - a.dias || byName(a.aluno, b.aluno));
  return { pend, idx };
}
function uniformesParaAvisar() {
  const avisados = new Set(S.all('avisos').filter((a) => a.pedidoId && a.etapa === 'uniformePronto').map((a) => a.pedidoId));
  const out = [];
  for (const p of S.all('alunoItens')) {
    if (p.status !== 'pronto' || avisados.has(p.id)) continue;
    const aluno = S.get('alunos', p.alunoId);
    if (aluno) out.push({ p, aluno });
  }
  return out.sort((a, b) => byName(a.aluno, b.aluno));
}
function atrasoData(hoje = hojeISO()) {
  const cfg = S.config();
  const por = new Map();
  for (const m of S.all('mensalidades')) {
    if (R.statusMensalidade(m, hoje) !== 'atrasada') continue;
    const aluno = S.get('alunos', m.alunoId);
    if (!aluno) continue;
    const d = R.calcDevido(m, hoje, cfg);
    let g = por.get(aluno.id);
    if (!g) por.set(aluno.id, (g = { aluno, itens: [], total: 0, dias: 0 }));
    g.itens.push({ m, d }); g.total += d.total; g.dias = Math.max(g.dias, d.diasAtraso);
  }
  const lista = [...por.values()].map((g) => {
    g.itens.sort((a, b) => a.m.vencimento.localeCompare(b.m.vencimento));
    return { ...g, total: round2(g.total), faixa: g.dias <= 7 ? 'f1' : g.dias <= 30 ? 'f2' : 'f3' };
  }).sort((a, b) => b.dias - a.dias || byName(a.aluno, b.aluno));
  const faixas = Object.fromEntries(FAIXAS.map((f) => [f.id, { qtd: 0, valor: 0 }]));
  for (const g of lista) { faixas[g.faixa].qtd++; faixas[g.faixa].valor += g.total; }
  for (const f of FAIXAS) faixas[f.id].valor = round2(faixas[f.id].valor);
  return { lista, faixas, total: round2(lista.reduce((t, g) => t + g.total, 0)) };
}
function etapaPadrao(m, hoje = hojeISO()) {
  const e = R.etapaSugerida(m, hoje);
  if (e) return e;
  if (m.status === 'paga') return 'pagamento';
  const d = diffDays(hoje, m.vencimento);
  return d >= 10 ? 'atraso10' : d >= 1 ? 'atraso3' : d === 0 ? 'hoje' : 'lembrete';
}
const foraDoHorario = () => { const h = new Date().getHours(); return h < 9 || h >= 19; };
const hora = (em) => { const d = new Date(em); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
const resumoItens = (p) => (p.itens || []).map((i) => `${i.qtd || 1}× ${i.nome}${i.tamanho && i.tamanho !== 'Único' ? ` (${i.tamanho})` : ''}`).join(', ');
const telStatus = (tel) => { const n = onlyDigits(tel).length; return n === 0 ? 'vazio' : n < 10 ? 'curto' : 'ok'; };

async function registrarAviso({ alunoId, mensalidadeId, pedidoId, etapa, mensagem }) {
  const doc = { alunoId, etapa, canal: 'whatsapp', data: hojeISO(), em: new Date().toISOString(), mensagem };
  if (mensalidadeId) doc.mensalidadeId = mensalidadeId;
  if (pedidoId) doc.pedidoId = pedidoId;
  await S.save('avisos', doc);
}

const alertHTML = (kind, text, ic = 'alert') => `<div class="alert alert-${kind}">${icon(ic, 18)}<div>${esc(text)}</div></div>`;
const diasLabel = (dias) => (dias < 0 ? `vence em ${-dias} dia${-dias > 1 ? 's' : ''}` : dias === 0 ? 'vence hoje' : `${dias} dia${dias > 1 ? 's' : ''} de atraso`);

// ---------------- HOJE ----------------
function avisosDoItem(aluno, tel, idx, extra = []) {
  const out = [];
  const ts = telStatus(tel);
  if (ts === 'vazio') out.push(pill('Sem telefone', 'danger'));
  else if (ts === 'curto') out.push(pill('Telefone incompleto', 'warn'));
  if ((idx.alunos.get(aluno.id) || 0) > 0) out.push(pill('Já recebeu aviso hoje', 'warn'));
  return [...out, ...extra].join('');
}

function itemHTML(it, ctx) {
  const { m, aluno, etapa, dias } = it;
  const pg = R.pagador(aluno);
  const d = R.calcDevido(m, ctx.hoje, ctx.cfg);
  const key = `${ctx.hoje}|${m.id}|${etapa}`;
  const msg = drafts.get(key) ?? R.mensagemCobranca(etapa, aluno, m, ctx.cfg, ctx.hoje);
  const multi = (ctx.contagem.get(aluno.id) || 0) > 1;
  const extra = [];
  if (multi) extra.push(pill('Mais de uma cobrança na fila: envie só uma hoje', 'info'));
  if (m.tipo !== 'mensalidade') {
    extra.push(pill(m.tipo === 'uniforme' ? 'Uniforme (não bloqueia o acesso)' : m.tipo === 'matricula' ? 'Matrícula' : 'Avulso', 'muted'));
    extra.push(pill('O texto fala em mensalidade: ajuste antes de enviar', 'warn'));
  }
  const tags = avisosDoItem(aluno, pg.telefone, ctx.idx, extra);
  const temTel = telStatus(pg.telefone) !== 'vazio';
  return `<article class="cb-item" data-mid="${esc(m.id)}" data-tel="${esc(pg.telefone || '')}">
    <div class="cb-head">
      ${avatar(pg.nome, 38)}
      <div class="grow cb-who">
        <b>${esc(pg.nome)}</b>
        <small>${pg.responsavel ? `Responsável de ${esc(aluno.nome)} · ` : ''}${pg.telefone ? esc(fmtPhone(pg.telefone)) : 'sem telefone'}</small>
      </div>
      <div class="cb-val"><b class="num">${money(d.total)}</b><small class="${dias > 0 ? 'warn-t' : 'muted'}">${esc(diasLabel(dias))}</small></div>
    </div>
    <div class="cb-meta muted small">${esc(m.descricao || 'Cobrança')} · vence em ${esc(fmtDate(m.vencimento))}${d.multa || d.juros ? ` · com multa e juros` : ''}</div>
    ${tags ? `<div class="cb-tags">${tags}</div>` : ''}
    <textarea class="cb-msg" rows="5" data-draft="${esc(key)}" aria-label="Mensagem para ${esc(pg.nome)}">${esc(msg)}</textarea>
    <div class="cb-actions">
      <span class="cb-wa">${waButton(pg.telefone, msg, 'Abrir WhatsApp', { small: true, kind: 'primary' })}</span>
      ${btn('Copiar', { act: 'copiar', ic: 'copy', small: true, title: 'Copiar a mensagem' })}
      ${temTel ? btn('Marcar como enviado', { act: 'enviado', kind: 'soft', ic: 'check', small: true, data: { id: m.id } }) : btn('Completar telefone', { act: 'editar-aluno', ic: 'edit', small: true, data: { aluno: aluno.id } })}
    </div>
  </article>`;
}

function uniItemHTML({ p, aluno }, ctx) {
  const pg = R.pagador(aluno);
  const key = `${ctx.hoje}|un|${p.id}`;
  const msg = drafts.get(key) ?? R.mensagemCobranca('uniformePronto', aluno, null, ctx.cfg, ctx.hoje);
  const tags = avisosDoItem(aluno, pg.telefone, ctx.idx, []);
  const temTel = telStatus(pg.telefone) !== 'vazio';
  return `<article class="cb-item" data-pid="${esc(p.id)}" data-tel="${esc(pg.telefone || '')}">
    <div class="cb-head">
      ${avatar(pg.nome, 38)}
      <div class="grow cb-who"><b>${esc(pg.nome)}</b><small>${pg.responsavel ? `Responsável de ${esc(aluno.nome)} · ` : ''}${pg.telefone ? esc(fmtPhone(pg.telefone)) : 'sem telefone'}</small></div>
      <div class="cb-val">${pill('Pronto para retirada', 'ok')}</div>
    </div>
    <div class="cb-meta muted small">${esc(resumoItens(p) || 'Pedido de uniforme')}</div>
    ${tags ? `<div class="cb-tags">${tags}</div>` : ''}
    <textarea class="cb-msg" rows="3" data-draft="${esc(key)}" aria-label="Mensagem de uniforme pronto para ${esc(pg.nome)}">${esc(msg)}</textarea>
    <div class="cb-actions">
      <span class="cb-wa">${waButton(pg.telefone, msg, 'Abrir WhatsApp', { small: true, kind: 'primary' })}</span>
      ${btn('Copiar', { act: 'copiar', ic: 'copy', small: true })}
      ${temTel ? btn('Marcar como avisado', { act: 'enviado-un', kind: 'soft', ic: 'check', small: true, data: { id: p.id } }) : btn('Completar telefone', { act: 'editar-aluno', ic: 'edit', small: true, data: { aluno: aluno.id } })}
    </div>
  </article>`;
}

function hojeHTML(ctx) {
  const { pend, env, un, at, hoje } = ctx;
  const contagem = new Map();
  pend.forEach((it) => contagem.set(it.aluno.id, (contagem.get(it.aluno.id) || 0) + 1));
  ctx.contagem = contagem;
  const kpis = `<div class="cb-kpis">
    ${kpi({ label: 'Para enviar hoje', value: String(pend.length), sub: pend.length ? 'na fila abaixo' : 'fila vazia', kind: pend.length ? 'warn' : 'ok', icon: 'whats' })}
    ${kpi({ label: 'Já enviadas hoje', value: String(env.length), sub: 'avisos registrados', kind: 'brand', icon: 'check' })}
    ${kpi({ label: 'Alunos em atraso', value: String(at.lista.length), sub: at.lista.length ? money(at.total) + ' atualizado' : 'ninguém em atraso', kind: at.lista.length ? 'info' : 'ok', icon: 'clock' })}
    ${kpi({ label: 'Uniformes para avisar', value: String(un.length), sub: 'prontos para retirada', kind: un.length ? 'warn' : '', icon: 'shirt' })}
  </div>`;
  const boas = `<div class="alert alert-info cb-fixo">${icon('info', 18)}<div><b>Antes de enviar</b>
    <ul>
      <li>Escreva como um aviso de conta, sem cobrar em tom de ameaça e sem expor o aluno.</li>
      <li>Envie entre 9h e 19h.</li>
      <li>Sempre em conversa individual, nunca em grupo.</li>
      <li>No máximo 1 mensagem por dia por aluno.</li>
    </ul></div></div>`;
  const horaAviso = foraDoHorario() ? alertHTML('warn', 'Agora está fora do horário recomendado (9h às 19h). Se puder, deixe os envios para o próximo horário comercial.', 'clock') : '';
  let fi;
  if (!pend.length) {
    fi = `<div class="card cb-gap"><div class="card-b">${empty('Nada para enviar agora', env.length ? 'Todos os avisos de hoje já foram enviados. Bom trabalho!' : 'Nenhuma cobrança em aberto está na régua hoje (vence em até 3 dias, hoje ou em atraso).')}</div></div>`;
  } else {
    fi = ORDEM_FILA.map((et) => {
      const its = pend.filter((i) => i.etapa === et);
      if (!its.length) return '';
      return `<div class="cb-grp"><div class="cb-grp-h"><h3>${esc(ETAPA_TITULO[et])}</h3>${pill(String(its.length), 'muted')}<span class="muted small">${esc(ETAPA_DICA[et])}</span></div>
        <div class="cb-list">${its.map((it) => itemHTML(it, ctx)).join('')}</div></div>`;
    }).join('');
  }
  const uni = un.length ? `<div class="cb-grp"><div class="cb-grp-h"><h3>Uniformes prontos para retirada</h3>${pill(String(un.length), 'muted')}<span class="muted small">Ainda sem aviso. Avisar evita peça parada na recepção.</span></div>
    <div class="cb-list">${un.map((x) => uniItemHTML(x, ctx)).join('')}</div></div>` : '';
  const enviadas = env.length ? `<div class="cb-grp">${section(`Enviadas hoje (${env.length})`, `<div class="list">${env.map((a) => {
    const al = S.get('alunos', a.alunoId);
    const nome = al ? R.pagador(al).nome : 'Aluno removido';
    return `<div class="li"><span class="cb-ok">${icon('check', 16)}</span><div class="grow"><b>${esc(nome)}</b><div class="muted small">${esc(etapaLabel(a.etapa))}${a.em ? ` · ${esc(hora(a.em))}` : ''}</div></div></div>`;
  }).join('')}</div>`, '', 'card-flush')}</div>` : '';
  return `${kpis}<div class="stack-sm cb-gap">${boas}${horaAviso}</div>${fi}${uni}${enviadas}`;
}

// ---------------- EM ATRASO ----------------
function atrasoHTML(ctx) {
  const { at, hoje, cfg } = ctx;
  if (!at.lista.length) return `<div class="card"><div class="card-b">${empty('Ninguém em atraso', 'Quando uma cobrança passar do vencimento, ela aparece aqui para a recepção acompanhar.')}</div></div>`;
  const cards = `<div class="cb-faixas">${FAIXAS.map((f) => `<button type="button" class="cb-faixa${faixa === f.id ? ' on' : ''}" data-faixa="${f.id}" aria-pressed="${faixa === f.id}">
      <span class="cb-faixa-l">${esc(f.l)}</span><span class="cb-faixa-n">${at.faixas[f.id].qtd}<small> aluno${at.faixas[f.id].qtd === 1 ? '' : 's'}</small></span><span class="cb-faixa-v">${money(at.faixas[f.id].valor)}</span></button>`).join('')}</div>`;
  const filtro = `<div class="row-between cb-gap"><div class="seg">${[{ id: 'todas', l: `Todas (${at.lista.length})` }, ...FAIXAS.map((f) => ({ id: f.id, l: f.l }))].map((o) => `<button type="button" class="seg-b${faixa === o.id ? ' on' : ''}" data-faixa="${o.id}">${esc(o.l)}</button>`).join('')}</div>
    <span class="muted small">Total em atraso: <b>${money(at.total)}</b> · cada aluno fica na faixa da cobrança mais antiga</span></div>`;
  const lista = at.lista.filter((g) => faixa === 'todas' || g.faixa === faixa);
  const linhas = lista.map((g) => {
    const pg = R.pagador(g.aluno);
    const fin = R.situacaoFinanceira(g.aluno, S.all('mensalidades'), hoje, cfg);
    const cort = g.aluno.cortesiaAte && g.aluno.cortesiaAte >= hoje;
    return `<div class="cb-dev">
      <div class="cb-dev-h">
        ${avatar(g.aluno.nome, 36)}
        <div class="grow cb-who"><button type="button" class="cb-link" data-act="ficha" data-aluno="${esc(g.aluno.id)}">${esc(g.aluno.nome)}</button>
          <small>${pg.responsavel ? `Responsável: ${esc(pg.nome)} · ` : ''}${esc(fmtPhone(pg.telefone) || 'sem telefone')}</small></div>
        <div class="cb-dev-p">${pill(`${g.dias} dia${g.dias > 1 ? 's' : ''}`, 'muted')}${fin.nivel === 'bloqueio' ? pill('Suspenso por atraso', 'warn') : ''}${cort ? pill(`Cortesia até ${fmtDM(g.aluno.cortesiaAte)}`, 'info') : ''}${g.aluno.status === 'cancelado' ? pill('Cancelado', 'muted') : ''}</div>
        <b class="num cb-dev-t">${money(g.total)}</b>
      </div>
      <div class="cb-dev-i">${g.itens.map(({ m, d }) => `<div class="cb-dev-r">
        <div class="grow"><span>${esc(m.descricao || 'Cobrança')}</span> <span class="muted small">· venceu ${esc(fmtDate(m.vencimento))} · ${d.diasAtraso} dia${d.diasAtraso > 1 ? 's' : ''}${m.tipo === 'uniforme' ? ' · não bloqueia' : ''}</span></div>
        <b class="num">${money(d.total)}</b>
        <div class="cb-dev-b">${btn('Cobrar', { act: 'cobrar', ic: 'whats', small: true, data: { id: m.id }, title: 'Abrir mensagem de cobrança' })}${btn('Dar baixa', { act: 'baixa', ic: 'check', small: true, data: { id: m.id } })}</div>
      </div>`).join('')}</div>
      <div class="cb-dev-f">${btn('Renegociar', { act: 'reneg', ic: 'refresh', small: true, data: { aluno: g.aluno.id }, title: 'Criar uma nova cobrança combinada com o aluno' })}</div>
    </div>`;
  }).join('');
  return `${alertHTML('info', 'Tela para uso da recepção. Não deixe esta lista aberta em TV ou em tela visível para os alunos.', 'lock')}<div class="cb-gap"></div>${cards}${filtro}
    <div class="card"><div class="card-b cb-devs">${linhas || '<p class="muted">Nenhum aluno nesta faixa.</p>'}</div></div>
    <p class="muted small cb-gap">Renegociar cria uma nova cobrança com o aluno já escolhido. Depois, marque a cobrança antiga como negociada na baixa.</p>${acessoHTML(ctx)}`;
}

function acessoHTML(ctx) {
  const { hoje, cfg } = ctx;
  const mens = S.all('mensalidades');
  const rows = [];
  for (const a of S.all('alunos')) {
    if (a.status !== 'ativo') continue;
    const fin = R.situacaoFinanceira(a, mens, hoje, cfg);
    const cort = a.cortesiaAte && a.cortesiaAte >= hoje;
    if (fin.nivel === 'bloqueio' || fin.nivel === 'atraso' || cort) rows.push({ a, fin, cort });
  }
  rows.sort((x, y) => (y.fin.diasMaior - x.fin.diasMaior) || byName(x.a, y.a));
  const log = [];
  for (const a of S.all('alunos')) for (const l of a.cortesiaLog || []) log.push({ nome: a.nome, ...l });
  log.sort((x, y) => String(y.em).localeCompare(String(x.em)));
  const sel = `<label class="muted small" for="cb-dias">Prazo da cortesia</label><select id="cb-dias" data-sel="dias" style="width:auto">${[3, 7, 15, 30].map((n) => `<option value="${n}"${n === diasCortesia ? ' selected' : ''}>${n} dias</option>`).join('')}</select>`;
  const corpo = rows.length ? `<div class="list">${rows.map(({ a, fin, cort }) => `<div class="li cb-ac">
      <div class="grow cb-who"><button type="button" class="cb-link" data-act="ficha" data-aluno="${esc(a.id)}">${esc(a.nome)}</button>
        <small>${fin.nivel === 'bloqueio' ? `Passou de ${S.config().bloquearAposDias || 15} dias de atraso` : fin.nivel === 'atraso' ? 'Em atraso, ainda dentro do prazo' : 'Em dia'} · ${fin.diasMaior ? `${fin.diasMaior} dias` : 'sem atraso'}</small></div>
      <div class="cb-dev-p">${pill(R.NIVEL_FIN_LABEL[fin.nivel] || fin.nivel, fin.nivel === 'bloqueio' ? 'warn' : fin.nivel === 'atraso' ? 'muted' : 'ok')}${cort ? pill(`Cortesia até ${fmtDate(a.cortesiaAte)}`, 'info') : ''}</div>
      <div class="cb-dev-b">${btn(`Liberar cortesia por ${diasCortesia} dias`, { act: 'cortesia', small: true, ic: 'lock', data: { aluno: a.id } })}${cort ? btn('Revogar', { act: 'revogar', small: true, data: { aluno: a.id } }) : ''}</div>
    </div>`).join('')}</div>` : empty('Nenhum aluno com acesso em risco', 'Quem ficar mais de alguns dias em atraso na mensalidade aparece aqui.');
  const logHTML = log.length ? `<details class="cb-gap"><summary class="small strong">Registro de liberações (${log.length})</summary><div class="list">${log.slice(0, 15).map((l) => `<div class="li small"><div class="grow"><b>${esc(l.nome)}</b> · ${esc(l.tipo === 'revogada' ? 'cortesia revogada' : `${l.dias} dias, até ${fmtDate(l.ate)}`)}${l.motivo ? ` · ${esc(l.motivo)}` : ''}</div><span class="muted">${esc(fmtDate(String(l.em).slice(0, 10)))} ${esc(hora(l.em))}</span></div>`).join('')}</div></details>` : '';
  return `<div class="cb-gap"></div>${section('Acesso às aulas', `<p class="muted small">A mensalidade em atraso por mais de ${cfg.bloquearAposDias || 15} dias suspende o acesso. Uniforme em atraso não bloqueia. A cortesia libera o aluno por alguns dias e fica registrada.</p>${corpo}${logHTML}`, sel)}`;
}

// ---------------- MENSAGENS ----------------
function exemploMsg(etapa, texto) {
  const cfg = S.config(); const hoje = hojeISO();
  const off = { lembrete: 3, hoje: 0, atraso3: -4, atraso10: -12, pagamento: -1, uniformePronto: 0 }[etapa] ?? 0;
  const venc = addDays(hoje, off);
  const aluno = { id: 'exemplo', nome: 'Carlos Souza' };
  const m = etapa === 'uniformePronto' ? null : { id: 'exemplo', valorBase: 160, descontoPontualidade: 0, vencimento: venc, competencia: monthKey(venc), status: etapa === 'pagamento' ? 'paga' : 'aberta', valorPago: 160, descontoAplicado: 0, multaPaga: 0, jurosPagos: 0 };
  return R.mensagemCobranca(etapa, aluno, m, { ...cfg, templates: { ...cfg.templates, [etapa]: texto } }, hoje);
}
function previaHTML(etapa, texto) {
  const cfg = S.config();
  const avs = [];
  const desc = [...String(texto).matchAll(/\{(\w+)\}/g)].map((x) => x[1]).filter((v) => !VARS.some(([k]) => k === v));
  if (desc.length) avs.push(alertHTML('danger', `Variável desconhecida: ${[...new Set(desc)].map((v) => `{${v}}`).join(', ')}. Ela vai aparecer assim na mensagem. Use os botões acima.`));
  const n = norm(texto);
  const ruins = PALAVRAS_FEIAS.filter((p) => n.includes(p));
  if (ruins.length) avs.push(alertHTML('warn', `Cuidado com o tom: ${ruins.join(', ')}. Palavras assim soam como ameaça ou expõem o aluno, e podem fazer a mensagem ser denunciada.`));
  if (!cfg.pix && /\{pix\}/.test(texto)) avs.push(alertHTML('warn', 'A chave Pix ainda não foi configurada em Configurações. Na mensagem aparece um aviso no lugar.', 'info'));
  if (String(texto).length > 600) avs.push(alertHTML('warn', 'Mensagem longa. Mensagens curtas são mais lidas e menos denunciadas.', 'info'));
  const msg = exemploMsg(etapa, texto);
  return `${avs.join('')}<div class="cb-bubble" aria-label="Prévia da mensagem">${esc(msg)}</div><p class="muted small">Prévia com dados de exemplo (aluno Carlos, mensalidade de R$ 160,00). ${String(texto).length} caracteres no modelo.</p>`;
}
function mensagensHTML(ctx) {
  const { cfg } = ctx;
  const sel = tplSel;
  const salvo = cfg.templates[sel] || '';
  const texto = tplDrafts[sel] ?? salvo;
  const mudou = texto !== salvo;
  const varsOk = VARS_POR_ETAPA[sel] || VARS.map(([k]) => k);
  const chipsTpl = R.ETAPAS.map((e) => `<button type="button" class="chip${e.id === sel ? ' on' : ''}" data-tpl="${esc(e.id)}">${esc(etapaLabel(e.id))}${tplDrafts[e.id] !== undefined && tplDrafts[e.id] !== (cfg.templates[e.id] || '') ? ' •' : ''}</button>`).join('');
  const chipsVar = VARS.filter(([k]) => varsOk.includes(k)).map(([k, t]) => `<button type="button" class="chip" data-var="${k}" title="${esc(t)}">{${k}}</button>`).join('');
  const eh = cfg.templates[sel] === S.DEFAULT_TEMPLATES[sel];
  return `${alertHTML('warn', 'A Meta (dona do WhatsApp) pode reclassificar mensagens de cobrança como "marketing" ou limitar contas que mandam muita cobrança. Por isso o envio é manual, um aluno por vez, e o texto deve parecer um aviso de conta, sem pressão.', 'info')}
    <div class="cb-gap"></div>
    ${section('Modelos de mensagem', `<div class="chips" role="group" aria-label="Escolha o modelo">${chipsTpl}</div>
      <div class="grid g2 cb-gap">
        <div class="stack-sm">
          <div class="field"><label for="cb-tpl-text">Texto do modelo "${esc(etapaLabel(sel))}"</label><textarea id="cb-tpl-text" rows="9">${esc(texto)}</textarea></div>
          <div><div class="small muted">Toque para inserir no texto:</div><div class="chips cb-gap-s" role="group" aria-label="Variáveis">${chipsVar}</div></div>
          <div class="row"><span id="cb-tpl-state">${mudou ? pill('Alterações não salvas', 'warn') : eh ? pill('Modelo padrão', 'muted') : pill('Modelo personalizado', 'brand')}</span></div>
          <div class="row">${btn('Salvar modelo', { act: 'salvar-tpl', kind: 'primary', ic: 'check' }).replace('<button', mudou ? '<button' : '<button disabled')}${btn('Restaurar padrão', { act: 'restaurar-tpl', ic: 'refresh' })}</div>
        </div>
        <div class="stack-sm"><h3>Prévia</h3><div id="cb-tpl-prev" class="stack-sm">${previaHTML(sel, texto)}</div></div>
      </div>`)}`;
}

// ---------------- HISTÓRICO ----------------
function histListaHTML() {
  let av = S.all('avisos').slice().sort((a, b) => String(b.em || b.data).localeCompare(String(a.em || a.data)));
  if (histEtapa) av = av.filter((a) => a.etapa === histEtapa);
  const q = norm(qHist.trim());
  if (q) av = av.filter((a) => { const al = S.get('alunos', a.alunoId); return al && (norm(al.nome).includes(q) || norm(R.pagador(al).nome).includes(q)); });
  if (!av.length) return empty(q || histEtapa ? 'Nenhum aviso encontrado' : 'Nenhum aviso enviado ainda', q || histEtapa ? 'Tente outro nome ou limpe o filtro.' : 'Quando você marcar uma mensagem como enviada, ela aparece aqui.');
  const total = av.length;
  return `<div class="list">${av.slice(0, 100).map((a) => {
    const al = S.get('alunos', a.alunoId);
    const pg = al ? R.pagador(al) : { nome: 'Aluno removido' };
    const m = a.mensalidadeId ? S.get('mensalidades', a.mensalidadeId) : null;
    return `<div class="li cb-hi"><span class="cb-ok">${icon('check', 16)}</span>
      <div class="grow cb-who"><b>${esc(pg.nome)}</b><small>${al && pg.nome !== al.nome ? `Aluno: ${esc(al.nome)} · ` : ''}${esc(etapaLabel(a.etapa))}${m ? ` · ${esc(m.descricao || 'Cobrança')}` : ''}</small>
        <details><summary class="small muted">Ver mensagem</summary><div class="cb-bubble">${esc(a.mensagem || '')}</div></details></div>
      <div class="muted small nowrap">${esc(fmtDate(a.data))}${a.em ? ` · ${esc(hora(a.em))}` : ''}</div>
      <div class="cb-dev-b">${btn('', { act: 'h-copiar', ic: 'copy', small: true, title: 'Copiar mensagem', data: { id: a.id } })}${btn('', { act: 'h-desfazer', ic: 'trash', small: true, title: 'Remover este registro', data: { id: a.id } })}</div>
    </div>`;
  }).join('')}</div>${total > 100 ? `<p class="muted small" style="padding:10px 16px">Mostrando os 100 mais recentes de ${total}. Use a busca para achar um aluno.</p>` : ''}`;
}
function historicoHTML() {
  return `<div class="toolbar"><div class="search">${icon('search', 16)}<input id="cb-q" type="search" placeholder="Buscar aluno" value="${esc(qHist)}" aria-label="Buscar aluno no histórico"></div>
    <label class="cb-sr" for="cb-etapa-f">Tipo de aviso</label><select id="cb-etapa-f"><option value="">Todos os tipos</option>${R.ETAPAS.map((e) => `<option value="${esc(e.id)}"${histEtapa === e.id ? ' selected' : ''}>${esc(etapaLabel(e.id))}</option>`).join('')}</select></div>
    <div class="card card-flush"><div class="card-b" id="cb-hist-res">${histListaHTML()}</div></div>`;
}

// ---------------- modal de envio ----------------
function abrirProximo() {
  const { pend } = fila();
  let next = pend.find((it) => !puladas.has(it.m.id));
  if (!next && pend.length) { puladas.clear(); next = pend[0]; }
  if (!next) { toast('Fila de hoje concluída. Nada mais para enviar.'); return; }
  abrirModalEnvio({ aluno: next.aluno, m: next.m, etapa: next.etapa, seguir: true, restam: pend.length });
}

function abrirModalEnvio({ aluno, m = null, pedido = null, etapa, seguir = false, restam = 0 }) {
  const cfg = S.config(); const hoje = hojeISO();
  const pg = R.pagador(aluno);
  const tel = pg.telefone;
  const idx = indiceHoje(hoje);
  const gerar = (e) => R.mensagemCobranca(e, aluno, m, cfg, hoje);
  const dKey = (e) => (m ? `${hoje}|${m.id}|${e}` : `${hoje}|un|${pedido.id}`);
  let atual = etapa;
  const dev = m ? R.calcDevido(m, hoje, cfg) : null;
  const avs = [];
  const ts = telStatus(tel);
  if (ts === 'vazio') avs.push(alertHTML('danger', 'Este aluno não tem telefone cadastrado. Complete o contato na ficha ou copie a mensagem e envie por outro meio.'));
  else if (ts === 'curto') avs.push(alertHTML('warn', 'O telefone parece incompleto (faltou o DDD?). Confira antes de enviar.'));
  if ((idx.alunos.get(aluno.id) || 0) > 0) avs.push(alertHTML('warn', 'Este aluno já recebeu um aviso hoje. O ideal é no máximo 1 mensagem por dia.'));
  if (foraDoHorario()) avs.push(alertHTML('warn', 'Fora do horário recomendado (9h às 19h). Prefira enviar no próximo horário comercial.', 'clock'));
  if (m && m.status !== 'aberta') avs.push(alertHTML('info', `Esta cobrança está ${m.status === 'paga' ? 'paga' : m.status === 'negociada' ? 'negociada' : 'cancelada'}. Só envie se fizer sentido, por exemplo a confirmação de pagamento.`, 'info'));
  const info = m
    ? `<div class="kv cb-kv"><dt>Cobrança</dt><dd>${esc(m.descricao || 'Cobrança')}</dd><dt>Vencimento</dt><dd>${esc(fmtDate(m.vencimento))} <span class="muted small">(${esc(diasLabel(diffDays(hoje, m.vencimento)))})</span></dd><dt>${m.status === 'paga' ? 'Valor pago' : 'Valor hoje'}</dt><dd><b>${money(dev.total)}</b>${dev.multa || dev.juros ? ` <span class="muted small">(principal ${money(dev.principal)}, multa ${money(dev.multa)}, juros ${money(dev.juros)})</span>` : ''}</dd></div>`
    : `<div class="kv cb-kv"><dt>Pedido</dt><dd>${esc(resumoItens(pedido) || 'Uniforme')}</dd></div>`;
  const selEtapa = m ? `<div class="field"><label for="cb-m-etapa">Tipo de mensagem</label><select id="cb-m-etapa">${ETAPAS_COBRANCA.map((id) => `<option value="${id}"${id === etapa ? ' selected' : ''}>${esc(R.ETAPAS.find((e) => e.id === id)?.l || id)}</option>`).join('')}</select></div>` : '';
  const body = `<div class="stack-sm">
    <div class="row">${avatar(pg.nome, 40)}<div class="grow cb-who"><b>${esc(pg.nome)}</b><small>${pg.responsavel ? `Responsável de ${esc(aluno.nome)} · ` : ''}${esc(fmtPhone(tel) || 'sem telefone')}</small></div></div>
    ${info}${avs.join('')}${selEtapa}
    <div class="field"><label for="cb-m-msg">Mensagem (pode editar antes de enviar)</label><textarea id="cb-m-msg" rows="7">${esc(drafts.get(dKey(etapa)) ?? gerar(etapa))}</textarea></div>
    <div class="cb-m-wa"></div>
    <ol class="muted small cb-passos"><li>Toque em "Abrir WhatsApp". A conversa abre com a mensagem pronta.</li><li>Envie a mensagem no WhatsApp.</li><li>Volte aqui e toque em "${seguir ? 'Enviado, ir para o próximo' : 'Marcar como enviado'}".</li></ol>
  </div>`;
  const actions = [{ label: 'Fechar', kind: 'ghost' }];
  if (seguir && m) actions.push({ label: 'Pular', kind: 'ghost', onClick: () => { puladas.add(m.id); setTimeout(abrirProximo, 60); } });
  actions.push({ label: 'Copiar mensagem', kind: 'ghost', onClick: async (_c, el) => { await copyText(el.querySelector('#cb-m-msg').value); return false; } });
  actions.push({
    label: seguir ? 'Enviado, ir para o próximo' : 'Marcar como enviado', kind: 'primary',
    onClick: async (_c, el) => {
      const texto = el.querySelector('#cb-m-msg').value.trim();
      if (!texto) { toast('A mensagem está vazia.', 'warn'); return false; }
      if (telStatus(tel) === 'vazio') { toast('Sem telefone: complete o contato do aluno antes de marcar como enviado.', 'warn'); return false; }
      try {
        await registrarAviso({ alunoId: aluno.id, mensalidadeId: m?.id, pedidoId: pedido?.id, etapa: atual, mensagem: texto });
      } catch (e) { console.error(e); toast('Não foi possível registrar o aviso. Tente de novo.', 'danger'); return false; }
      drafts.delete(dKey(atual));
      toast(m ? `Aviso registrado para ${pg.nome}.` : `Uniforme avisado: ${pg.nome}.`);
      if (seguir) setTimeout(abrirProximo, 80);
    },
  });
  modal({
    title: m ? 'Cobrar pelo WhatsApp' : 'Avisar uniforme pronto', size: 'md', body, actions,
    subtitle: seguir && restam ? `${restam} na fila de hoje` : aluno.nome,
    onOpen: (el) => {
      const ta = el.querySelector('#cb-m-msg'); const slot = el.querySelector('.cb-m-wa');
      const pinta = () => { slot.innerHTML = waButton(tel, ta.value, 'Abrir WhatsApp', { small: false, kind: 'primary' }); };
      pinta();
      ta.addEventListener('input', () => { drafts.set(dKey(atual), ta.value); pinta(); });
      el.querySelector('#cb-m-etapa')?.addEventListener('change', (ev) => {
        atual = ev.target.value;
        ta.value = drafts.get(dKey(atual)) ?? gerar(atual);
        pinta();
      });
    },
  });
}

nav.register('cobrarWhats', (mensalidadeId, opts = {}) => {
  const m = S.get('mensalidades', mensalidadeId);
  if (!m) { toast('Cobrança não encontrada.', 'danger'); return; }
  const aluno = S.get('alunos', m.alunoId);
  if (!aluno) { toast('O aluno desta cobrança não foi encontrado.', 'danger'); return; }
  abrirModalEnvio({ aluno, m, etapa: opts.etapa || etapaPadrao(m), seguir: !!opts.seguir });
});
nav.register('avisarUniforme', (pedidoId) => {
  const p = S.get('alunoItens', pedidoId);
  if (!p) { toast('Pedido de uniforme não encontrado.', 'danger'); return; }
  const aluno = S.get('alunos', p.alunoId);
  if (!aluno) { toast('O aluno deste pedido não foi encontrado.', 'danger'); return; }
  abrirModalEnvio({ aluno, pedido: p, etapa: 'uniformePronto' });
});

// ---------------- cortesia ----------------
async function liberarCortesia(alunoId) {
  const a = S.get('alunos', alunoId);
  if (!a) return;
  const hoje = hojeISO();
  const ate = addDays(hoje, diasCortesia);
  const ok = await confirmBox({ title: 'Liberar cortesia', message: `Liberar ${a.nome} por ${diasCortesia} dias, até ${fmtDate(ate)}? A liberação fica registrada.`, confirmLabel: 'Liberar cortesia' });
  if (!ok) return;
  const entrada = { em: new Date().toISOString(), tipo: 'liberada', dias: diasCortesia, ate };
  try {
    await S.patch('alunos', a.id, { cortesiaAte: ate, cortesiaLog: [...(a.cortesiaLog || []), entrada].slice(-20) });
    toast(`Cortesia liberada para ${a.nome} até ${fmtDate(ate)}.`);
  } catch (e) { console.error(e); toast('Não foi possível salvar a cortesia. Tente de novo.', 'danger'); }
}
async function revogarCortesia(alunoId) {
  const a = S.get('alunos', alunoId);
  if (!a) return;
  const ok = await confirmBox({ title: 'Revogar cortesia', message: `Encerrar agora a cortesia de ${a.nome}?`, confirmLabel: 'Revogar', danger: true });
  if (!ok) return;
  try {
    await S.patch('alunos', a.id, { cortesiaAte: '', cortesiaLog: [...(a.cortesiaLog || []), { em: new Date().toISOString(), tipo: 'revogada' }].slice(-20) });
    toast('Cortesia encerrada.');
  } catch (e) { console.error(e); toast('Não foi possível revogar. Tente de novo.', 'danger'); }
}

// ---------------- tela ----------------
export const view = {
  id: 'cobranca', label: 'Cobrança', icon: 'whats', group: 'Dinheiro',
  badge: () => { try { return fila().pend.length; } catch { return 0; } },
  render(root) {
    const hoje = hojeISO();
    for (const k of [...drafts.keys()]) if (!k.startsWith(hoje)) drafts.delete(k);
    const cfg = S.config();
    const { pend, idx } = fila(hoje);
    const ctx = { hoje, cfg, pend, idx, env: avisosDe(hoje).sort((a, b) => String(b.em).localeCompare(String(a.em))), un: uniformesParaAvisar(), at: atrasoData(hoje) };
    const tabs = [
      { id: 'hoje', label: 'Hoje', badge: pend.length || '' },
      { id: 'atraso', label: 'Em atraso', badge: ctx.at.lista.length || '' },
      { id: 'mensagens', label: 'Mensagens' },
      { id: 'historico', label: 'Histórico' },
    ];
    let corpo = '';
    if (tab === 'hoje') corpo = hojeHTML(ctx);
    else if (tab === 'atraso') corpo = atrasoHTML(ctx);
    else if (tab === 'mensagens') corpo = mensagensHTML(ctx);
    else corpo = historicoHTML();
    root.innerHTML = `<div class="cb-wrap">${pageHead('Cobrança', 'Avisos pelo WhatsApp: você toca no link, a mensagem já vai pronta e depois marca como enviado.',
      tab === 'hoje' && pend.length ? btn('Abrir próximo', { act: 'proximo', kind: 'primary', ic: 'whats' }) : '')}${tabsHTML(tabs, tab)}${corpo}</div>`;
    if (bound.has(root)) return; bound.add(root);

    const redraw = () => view.render(root);
    on(root, 'click', '[data-tab]', (_e, el) => { tab = el.dataset.tab; redraw(); });
    on(root, 'click', '[data-act="proximo"]', () => abrirProximo());
    on(root, 'click', '[data-faixa]', (_e, el) => { faixa = faixa === el.dataset.faixa && el.classList.contains('cb-faixa') ? 'todas' : el.dataset.faixa; redraw(); });
    on(root, 'click', '[data-act="ficha"]', (_e, el) => nav.open('aluno', el.dataset.aluno));
    on(root, 'click', '[data-act="editar-aluno"]', (_e, el) => nav.open('editarAluno', el.dataset.aluno));
    on(root, 'click', '[data-act="cobrar"]', (_e, el) => nav.open('cobrarWhats', el.dataset.id));
    on(root, 'click', '[data-act="baixa"]', (_e, el) => nav.open('baixaMensalidade', el.dataset.id));
    on(root, 'click', '[data-act="reneg"]', (_e, el) => nav.open('novaCobranca', el.dataset.aluno));
    on(root, 'click', '[data-act="cortesia"]', (_e, el) => liberarCortesia(el.dataset.aluno));
    on(root, 'click', '[data-act="revogar"]', (_e, el) => revogarCortesia(el.dataset.aluno));
    on(root, 'change', '[data-sel="dias"]', (_e, el) => { diasCortesia = Number(el.value) || 7; redraw(); });

    // itens da fila
    on(root, 'input', 'textarea[data-draft]', (_e, el) => {
      drafts.set(el.dataset.draft, el.value);
      const art = el.closest('.cb-item');
      const slot = art?.querySelector('.cb-wa');
      if (slot) slot.innerHTML = waButton(art.dataset.tel, el.value, 'Abrir WhatsApp', { small: true, kind: 'primary' });
    });
    on(root, 'click', '[data-act="copiar"]', (_e, el) => copyText(el.closest('.cb-item').querySelector('textarea').value));
    on(root, 'click', '[data-act="enviado"]', async (_e, el) => {
      const m = S.get('mensalidades', el.dataset.id);
      const texto = el.closest('.cb-item').querySelector('textarea').value.trim();
      if (!m) return;
      if (!texto) { toast('A mensagem está vazia.', 'warn'); return; }
      const etapa = R.etapaSugerida(m) || etapaPadrao(m);
      el.disabled = true;
      try {
        await registrarAviso({ alunoId: m.alunoId, mensalidadeId: m.id, etapa, mensagem: texto });
        drafts.delete(`${hojeISO()}|${m.id}|${etapa}`);
        const al = S.get('alunos', m.alunoId);
        toast(`Aviso registrado${al ? ` para ${R.pagador(al).nome}` : ''}.`);
      } catch (e) { console.error(e); toast('Não foi possível registrar o aviso. Tente de novo.', 'danger'); el.disabled = false; }
    });
    on(root, 'click', '[data-act="enviado-un"]', async (_e, el) => {
      const p = S.get('alunoItens', el.dataset.id);
      const texto = el.closest('.cb-item').querySelector('textarea').value.trim();
      if (!p) return;
      if (!texto) { toast('A mensagem está vazia.', 'warn'); return; }
      el.disabled = true;
      try {
        await registrarAviso({ alunoId: p.alunoId, pedidoId: p.id, etapa: 'uniformePronto', mensagem: texto });
        drafts.delete(`${hojeISO()}|un|${p.id}`);
        toast('Uniforme avisado.');
      } catch (e) { console.error(e); toast('Não foi possível registrar o aviso. Tente de novo.', 'danger'); el.disabled = false; }
    });

    // mensagens (modelos)
    on(root, 'click', '[data-tpl]', (_e, el) => { tplSel = el.dataset.tpl; redraw(); });
    on(root, 'click', '[data-var]', (_e, el) => {
      const ta = root.querySelector('#cb-tpl-text'); if (!ta) return;
      const v = `{${el.dataset.var}}`;
      const s = ta.selectionStart ?? ta.value.length; const en = ta.selectionEnd ?? s;
      ta.value = ta.value.slice(0, s) + v + ta.value.slice(en);
      ta.focus(); ta.setSelectionRange(s + v.length, s + v.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    on(root, 'click', '[data-act="salvar-tpl"]', async (_e, el) => {
      const ta = root.querySelector('#cb-tpl-text'); if (!ta) return;
      const texto = ta.value.trim();
      if (!texto) { toast('O modelo não pode ficar vazio. Use "Restaurar padrão" se quiser voltar ao original.', 'warn'); return; }
      el.disabled = true;
      try {
        const c = S.config();
        await S.saveConfig({ ...c, templates: { ...c.templates, [tplSel]: texto } });
        delete tplDrafts[tplSel];
        toast('Modelo salvo.');
        redraw();
      } catch (e) { console.error(e); toast('Não foi possível salvar o modelo. Tente de novo.', 'danger'); el.disabled = false; }
    });
    on(root, 'click', '[data-act="restaurar-tpl"]', async () => {
      const ok = await confirmBox({ title: 'Restaurar padrão', message: `Voltar o modelo "${etapaLabel(tplSel)}" para o texto original? O texto atual será perdido.`, confirmLabel: 'Restaurar', danger: true });
      if (!ok) return;
      try {
        const c = S.config();
        await S.saveConfig({ ...c, templates: { ...c.templates, [tplSel]: S.DEFAULT_TEMPLATES[tplSel] } });
        delete tplDrafts[tplSel];
        toast('Modelo restaurado.');
        redraw();
      } catch (e) { console.error(e); toast('Não foi possível restaurar. Tente de novo.', 'danger'); }
    });

    // histórico
    on(root, 'click', '[data-act="h-copiar"]', (_e, el) => { const a = S.get('avisos', el.dataset.id); if (a) copyText(a.mensagem || ''); });
    on(root, 'click', '[data-act="h-desfazer"]', async (_e, el) => {
      const a = S.get('avisos', el.dataset.id); if (!a) return;
      const ok = await confirmBox({ title: 'Remover registro', message: 'Remover este registro do histórico? A mensagem que já foi enviada no WhatsApp não é afetada, e a cobrança volta para a fila se ainda for de hoje.', confirmLabel: 'Remover', danger: true });
      if (!ok) return;
      try { await S.remove('avisos', a.id); toast('Registro removido.'); } catch (e) { console.error(e); toast('Não foi possível remover. Tente de novo.', 'danger'); }
    });
    on(root, 'change', '#cb-etapa-f', (_e, el) => { histEtapa = el.value; redraw(); });
    root.addEventListener('input', debounce((e) => {
      if (e.target.id === 'cb-q') { qHist = e.target.value; const r = root.querySelector('#cb-hist-res'); if (r) r.innerHTML = histListaHTML(); }
    }, 120));
    root.addEventListener('input', (e) => {
      if (e.target.id !== 'cb-tpl-text') return;
      const texto = e.target.value; const c = S.config(); const salvo = c.templates[tplSel] || '';
      tplDrafts[tplSel] = texto;
      if (texto === salvo) delete tplDrafts[tplSel];
      const prev = root.querySelector('#cb-tpl-prev'); if (prev) prev.innerHTML = previaHTML(tplSel, texto);
      const st = root.querySelector('#cb-tpl-state'); if (st) st.innerHTML = texto !== salvo ? pill('Alterações não salvas', 'warn') : (salvo === S.DEFAULT_TEMPLATES[tplSel] ? pill('Modelo padrão', 'muted') : pill('Modelo personalizado', 'brand'));
      const sv = root.querySelector('[data-act="salvar-tpl"]'); if (sv) sv.disabled = texto === salvo;
    });
  },
};

export const css = `
.cb-gap { margin-top: 16px; } .cb-gap-s { margin-top: 6px; }
.cb-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.cb-kpis { display: grid; gap: 12px; grid-template-columns: repeat(4, minmax(0, 1fr)); }
@media (max-width: 900px) { .cb-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.cb-fixo ul { margin: 6px 0 0; padding-left: 18px; } .cb-fixo li { margin: 2px 0; }
.cb-grp { margin-top: 22px; }
.cb-grp-h { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.cb-list { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(400px, 100%), 1fr)); }
.cb-item { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); padding: 12px 14px; display: flex; flex-direction: column; gap: 9px; box-shadow: var(--shadow); min-width: 0; }
.cb-head { display: flex; align-items: center; gap: 10px; }
.cb-who { min-width: 0; } .cb-who b { display: block; font-weight: 600; overflow-wrap: anywhere; } .cb-who small { color: var(--muted); font-size: 12.5px; display: block; }
.cb-val { text-align: right; flex: none; } .cb-val b { display: block; font: 600 19px var(--f-display); } .cb-val small { font-size: 12.5px; }
.cb-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.cb-msg { font-size: 14px; line-height: 1.4; }
.cb-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.cb-actions .btn, .cb-dev-b .btn { min-height: 36px; }
.cb-wa { display: inline-flex; }
.cb-ok { color: var(--ok); display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--ok-soft); flex: none; }
.cb-m-wa .btn { width: 100%; }
.cb-passos { margin: 0; padding-left: 20px; }
.cb-kv { grid-template-columns: 110px minmax(0, 1fr); background: var(--surface-2); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; font-size: 14px; }
.cb-bubble { white-space: pre-wrap; overflow-wrap: anywhere; background: var(--brand-soft); color: var(--ink); border: 1px solid var(--line); border-radius: 4px 14px 14px 14px; padding: 10px 13px; font-size: 14.5px; line-height: 1.45; margin-top: 6px; }
.cb-faixas { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
.cb-faixa { text-align: left; font: inherit; color: var(--ink); cursor: pointer; background: var(--surface); border: 1px solid var(--line); border-left: 4px solid var(--line-2); border-radius: var(--r); padding: 12px 14px; display: flex; flex-direction: column; gap: 2px; box-shadow: var(--shadow); }
.cb-faixa:nth-child(2) { border-left-color: var(--sun); } .cb-faixa:nth-child(3) { border-left-color: var(--info); }
.cb-faixa.on { outline: 2px solid var(--brand); outline-offset: 0; }
.cb-faixa-l { color: var(--muted); font-size: 13px; font-weight: 500; }
.cb-faixa-n { font: 600 28px/1.1 var(--f-display); } .cb-faixa-n small { font: 400 13px var(--f-body); color: var(--muted); }
.cb-faixa-v { font-size: 14px; font-variant-numeric: tabular-nums; color: var(--ink-2); }
.cb-devs { padding: 0; }
.cb-dev { padding: 12px 16px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
.cb-dev:last-child { border-bottom: 0; }
.cb-dev-h { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.cb-dev-p { display: flex; gap: 6px; flex-wrap: wrap; }
.cb-dev-t { font: 600 18px var(--f-display); }
.cb-dev-i { display: flex; flex-direction: column; gap: 4px; padding-left: 46px; }
.cb-dev-r { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 14px; }
.cb-dev-b { display: flex; gap: 6px; flex-wrap: wrap; }
.cb-dev-f { padding-left: 46px; }
.cb-link { background: none; border: 0; padding: 0; font: 600 15px var(--f-body); color: var(--ink); cursor: pointer; text-align: left; text-decoration: underline; text-decoration-color: var(--line-2); text-underline-offset: 3px; }
.cb-link:hover { color: var(--brand); }
.cb-ac { flex-wrap: wrap; }
.cb-hi { align-items: flex-start; flex-wrap: wrap; }
.cb-hi details { margin-top: 2px; } .cb-hi summary { cursor: pointer; }
@media (max-width: 640px) { .cb-dev-i, .cb-dev-f { padding-left: 0; } .cb-kv { grid-template-columns: 90px minmax(0, 1fr); } }
.cb-wrap input[type=search] { width: 100%; font: 400 15px var(--f-body); color: var(--ink); background: var(--surface); border: 1px solid var(--line-2); border-radius: 9px; padding: 8px 11px 8px 34px; min-height: 38px; }
`;
