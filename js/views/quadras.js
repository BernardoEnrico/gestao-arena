// Módulo Quadras: agenda, reservas, mensalistas e ocupação.
import * as S from '../store.js';
import * as nav from '../nav.js';
import {
  esc, money, fmtDate, fmtDM, norm, debounce, today, addDays, parseISO, toISO, dow, monthKey, addMonths, fmtMonth, daysInMonth,
  dueDate, round2, DIAS, DIAS_CURTO, MESES, waLink, fmtPhone, sum, pct,
} from '../util.js';
import {
  icon, pageHead, kpi, pill, empty, btn, on, modal, formModal, confirmBox, toast, section, tabsHTML, segmented, bar,
  fieldHTML, readForm, bindMoneyInputs, copyText, exportCSV,
} from '../ui.js';
import * as R from '../rules.js';

// ---------------------------------------------------------------- estado
let tab = 'agenda';
const ag = { modo: 'dia', data: '', q: '' };
const lf = { de: '', ate: '', quadra: '', tipo: '', status: '', pago: '', q: '' };
const mz = { mes: '', venc: '' };
const oc = { periodo: 'mes', ref: '' };
const bound = new WeakSet();

const SEMANAS_MES = 4.33;
const DESCONTO_MENSAL_PADRAO = 20;
const QH = 36; // altura de 30 min na agenda (px)
const TIPOS = [
  { v: 'avulsa', l: 'Avulsa' }, { v: 'mensalista', l: 'Mensalista (horário fixo)' },
  { v: 'bloqueio', l: 'Bloqueio de horário' }, { v: 'torneio', l: 'Torneio / evento' },
];
const TIPO_LABEL = { avulsa: 'Avulsa', mensalista: 'Mensalista', bloqueio: 'Bloqueio', torneio: 'Torneio', aula: 'Aula' };
const STATUS_LABEL = { confirmada: 'Confirmada', pre: 'Pré-reserva', cancelada: 'Cancelada', noshow: 'Não veio', concluida: 'Concluída' };
const STATUS_KIND = { confirmada: 'brand', pre: 'warn', cancelada: 'muted', noshow: 'danger', concluida: 'ok' };
const MOTIVOS = ['Manutenção da areia', 'Chuva', 'Evento', 'Outro'];
const MOTIVOS_EXC = ['Feriado', 'Chuva', 'Manutenção', 'A pedido do cliente'];
const FORMAS = R.FORMAS.filter((f) => f.v !== 'convenio').map((f) => ({ v: f.v, l: f.l }));
const ORDEM_SEMANA = [1, 2, 3, 4, 5, 6, 0];

const TPL = {
  confirmacao: 'Oi, {nome}! Sua reserva na {arena} está confirmada.\n{quadra} · {dia}, {data}\nHorário: {inicio} às {fim}\nValor: {valor}{pagamento}\nCancelamento grátis até {horas} h antes; depois disso cobramos {multa}% do valor.\nTe esperamos!',
  mensalistaConfirmacao: 'Oi, {nome}! Seu horário fixo na {arena} está confirmado.\n{quadra} · toda {dia}, das {inicio} às {fim}\nValor mensal: {valor}\nSe algum dia não puder jogar, é só avisar com antecedência. Até lá!',
  mensalistaCobranca: 'Oi, {nome}! Aviso de conta da {arena}: horário fixo de {dia} das {inicio} às {fim} ({quadra}), referente a {mes}.\nValor: {valor} ({jogos}).\nVencimento: {vencimento}.\nPix: {pix}\nSe já pagou, pode desconsiderar. Qualquer dúvida é só responder esta mensagem.',
  mensalistaAtraso: 'Oi, {nome}! Passando para lembrar do aviso de conta da {arena} referente a {mes} (horário fixo de {dia}, {inicio} às {fim}), no valor de {valor}, com vencimento em {vencimento}.\nPix: {pix}\nSe já pagou, nos envie o comprovante, por favor. Se precisar combinar outra data, é só responder.',
};

// ---------------------------------------------------------------- auxiliares
const pad2 = (n) => String(n).padStart(2, '0');
const hm = R.horaParaMin;
const mh = R.minParaHora;
const cfg = () => S.config();
const quadras = () => cfg().quadras || [];
const qObj = (id) => quadras().find((q) => q.id === id);
const qNome = (id) => qObj(id)?.nome || 'Quadra removida';
const cx = () => ({ turmas: S.all('turmas'), reservas: S.all('reservas'), presencas: S.all('presencas') });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const diaLongo = (i) => (i === 0 ? 'domingo' : i === 6 ? 'sábado' : `${DIAS[i].toLowerCase()}-feira`);
const diaPlural = (i) => (i === 0 ? 'domingo' : i === 6 ? 'sábado' : `${DIAS[i].toLowerCase()}-feira`);
const diaExtenso = (d) => { const x = parseISO(d); return `${cap(diaLongo(x.getDay()))}, ${x.getDate()} de ${MESES[x.getMonth()]}`; };
const weekStart = (d) => addDays(d, -((dow(d) + 6) % 7));
const clean = (o) => JSON.parse(JSON.stringify(o));
const horasDe = (r) => (hm(r.fim) - hm(r.inicio)) / 60;
const fmtDur = (min) => (min % 60 === 0 ? `${min / 60}h` : min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${pad2(min % 60)}`);
const fmtH = (h) => `${(Math.round(h * 10) / 10).toLocaleString('pt-BR')} h`;
const startDate = (data, hora) => { const d = parseISO(data); const m = hm(hora); d.setHours(0, m, 0, 0); return d; };
const horasAte = (data, hora) => (startDate(data, hora) - Date.now()) / 36e5;
const tentar = async (fn) => {
  try { await fn(); return true; } catch (e) { console.error(e); toast(e?.message || 'Não foi possível salvar. Tente de novo.', 'danger'); return false; }
};

// horário de funcionamento em minutos; nunca atravessa a meia-noite
function limites(c = cfg()) {
  let ab = hm(c.horaAbertura || '06:00');
  let fe = hm(c.horaFechamento || '23:00');
  if (fe <= ab || fe > 1440) fe = 1440;
  return { ab, fe };
}
const horaOpts = (de, ate, extra = '') => {
  const out = [];
  for (let m = de; m <= ate; m += 30) out.push({ v: mh(m), l: m === 1440 ? '24:00 (meia-noite)' : mh(m) });
  if (extra && !out.some((o) => o.v === extra)) out.push({ v: extra, l: extra });
  return out;
};

function statusEfetivo(r) {
  if (r.tipo === 'mensalista') {
    if (r.status === 'cancelada') return 'cancelada';
    if (r.fimSerie && r.fimSerie < today()) return 'concluida';
    return 'confirmada';
  }
  if ((r.status || 'confirmada') === 'confirmada' && r.data && startDate(r.data, r.fim) < new Date()) return 'concluida';
  return r.status || 'confirmada';
}
const ativaNaAgenda = (r) => !['cancelada'].includes(r.status);
const geraReceita = (r) => ['avulsa', 'torneio'].includes(r.tipo) && ['confirmada', 'pre', 'concluida'].includes(r.status || 'confirmada');
const pagoPill = (r) => {
  if (!['avulsa', 'torneio'].includes(r.tipo) || ['cancelada'].includes(r.status)) return '';
  if (r.pago) return pill('Pago', 'ok');
  if (!(Number(r.valor) > 0)) return pill('Sem cobrança', 'muted');
  return pill(Number(r.sinal) > 0 ? 'Sinal pago' : 'Pendente', 'warn');
};

// ---------------------------------------------------------------- preço
function detalharPreco(inicio, fim, c = cfg()) {
  let nN = 0, nP = 0;
  for (let m = hm(inicio); m < hm(fim); m += 30) { if (R.ehPico(mh(m), c)) nP++; else nN++; }
  return { minNormal: nN * 30, minPico: nP * 30, pN: Number(c.precoHoraNormal) || 0, pP: Number(c.precoHoraPico) || 0, total: R.precoReserva(inicio, fim, c) };
}
function contaPreco(inicio, fim, c = cfg()) {
  const d = detalharPreco(inicio, fim, c);
  const partes = [];
  if (d.minNormal) partes.push(`${fmtDur(d.minNormal)} no horário normal (${money(d.pN)}/h) = ${money((d.pN * d.minNormal) / 60)}`);
  if (d.minPico) partes.push(`${fmtDur(d.minPico)} no horário de pico (${money(d.pP)}/h) = ${money((d.pP * d.minPico) / 60)}`);
  return { total: d.total, texto: partes.join(' + ') };
}
const valorMensalSugerido = (inicio, fim, descPct, c = cfg()) => round2(R.precoReserva(inicio, fim, c) * SEMANAS_MES * (1 - (Number(descPct) || 0) / 100));

// ---------------------------------------------------------------- séries mensalistas
function datasDaSerie(r, de, ate, { comExcecoes = false } = {}) {
  const out = [];
  if (r.diaSemana === undefined || r.diaSemana === null || r.diaSemana === '') return out;
  let d = de;
  if (r.inicioSerie && d < r.inicioSerie) d = r.inicioSerie;
  d = addDays(d, (Number(r.diaSemana) - dow(d) + 7) % 7);
  const fim = r.fimSerie && r.fimSerie < ate ? r.fimSerie : ate;
  const exc = r.excecoes || [];
  for (let g = 0; d <= fim && g < 800; g++, d = addDays(d, 7)) if (comExcecoes || !exc.includes(d)) out.push(d);
  return out;
}
function proximoJogo(r, desde = today()) {
  const de = r.inicioSerie && r.inicioSerie > desde ? r.inicioSerie : desde;
  return datasDaSerie(r, de, addDays(de, 120))[0] || '';
}
function calcMensal(r, ym) {
  const first = `${ym}-01`, last = `${ym}-${pad2(daysInMonth(ym))}`;
  const regulares = datasDaSerie({ diaSemana: r.diaSemana }, first, last).length || 4;
  const todas = datasDaSerie(r, first, last, { comExcecoes: true });
  const exc = todas.filter((d) => (r.excecoes || []).includes(d));
  const desc = exc.filter((d) => r.excecoesInfo?.[d]?.desconta !== false);
  const cobrados = todas.length - desc.length;
  const vm = Number(r.valorMensal ?? r.valor) || 0;
  const valor = Math.min(vm, round2((vm * cobrados) / regulares));
  return { regulares, agendados: todas.length, jogos: todas.length - exc.length, descontados: desc.length, cobrados, valor: cobrados > 0 ? valor : 0, vm };
}
const mensalistasDoMes = (ym) => S.all('reservas').filter((r) => r.tipo === 'mensalista' && r.status !== 'cancelada'
  && (r.inicioSerie || '0000') <= `${ym}-31` && (!r.fimSerie || r.fimSerie >= `${ym}-01`));
const lancM = (rid, ym) => S.get('lancamentos', `lqm_${rid}_${ym}`);
const descMensal = (r, ym, calc) => `Aluguel mensal ${fmtMonth(ym)} — ${r.cliente?.nome || 'Mensalista'} — ${qNome(r.quadraId)}, ${DIAS_CURTO[r.diaSemana]} ${r.inicio}–${r.fim} (${calc.cobrados} jogo${calc.cobrados === 1 ? '' : 's'})`;
function valorJogoMensalista(r, data) {
  const ym = monthKey(data);
  const calc = calcMensal(r, ym);
  return calc.regulares ? round2(calc.vm / calc.regulares) : 0;
}
function statusMesMensal(r, ym, hoje = today()) {
  const calc = calcMensal(r, ym);
  const l = lancM(r.id, ym);
  if (l?.status === 'pago') return { k: 'pago', label: 'Pago', kind: 'ok', l, calc };
  if (l?.status === 'cancelado') return { k: 'cancelado', label: 'Cobrança cancelada', kind: 'muted', l, calc };
  if (l) return l.vencimento < hoje ? { k: 'atrasado', label: 'Atrasado', kind: 'danger', l, calc } : { k: 'avencer', label: 'A vencer', kind: 'info', l, calc };
  if (calc.valor <= 0) return { k: 'semjogos', label: 'Sem jogos no mês', kind: 'muted', l: null, calc };
  return { k: 'semcobranca', label: 'Cobrança não gerada', kind: 'warn', l: null, calc };
}

// ---------------------------------------------------------------- ocupação (motor)
const PRI = { aula: 3, aluguel: 2, bloqueio: 1 };
function slotsDoDia(qid, data, cxx, c = cfg(), lim = limites(c)) {
  const blocks = R.blocosDoDia(qid, data, cxx).map((b) => ({ i: hm(b.inicio), f: hm(b.fim), k: b.tipo === 'aula' ? 'aula' : b.tipo === 'bloqueio' ? 'bloqueio' : 'aluguel' }));
  const out = [];
  for (let m = lim.ab; m + 30 <= lim.fe; m += 30) {
    let t = null;
    for (const b of blocks) if (b.i < m + 30 && m < b.f && (!t || PRI[b.k] > PRI[t])) t = b.k;
    out.push({ m, t, pico: R.ehPico(mh(m), c) });
  }
  return out;
}
const novoAgg = () => ({ disp: 0, aula: 0, aluguel: 0, bloqueio: 0, pico: { disp: 0, ocup: 0 }, normal: { disp: 0, ocup: 0 } });
function somar(agg, slots) {
  for (const s of slots) {
    agg.disp++;
    const f = s.pico ? agg.pico : agg.normal;
    f.disp++;
    if (s.t) { agg[s.t]++; f.ocup++; }
  }
  return agg;
}
const ocupados = (a) => a.aula + a.aluguel + a.bloqueio;
const horasAgg = (n) => n / 2;
function ocupacaoPeriodo(datas, qids, cxx) {
  const c = cfg(), lim = limites(c);
  const porQuadra = {}, porDia = [], total = novoAgg();
  for (const q of qids) porQuadra[q] = novoAgg();
  for (const d of datas) {
    const ad = novoAgg();
    for (const q of qids) {
      const sl = slotsDoDia(q, d, cxx, c, lim);
      somar(porQuadra[q], sl); somar(ad, sl); somar(total, sl);
    }
    porDia.push({ data: d, agg: ad });
  }
  return { porQuadra, porDia, total };
}
// horários mais vazios por dia da semana (últimas 8 semanas, janelas de 1 hora)
function horariosOciosos(cxx) {
  const c = cfg(), lim = limites(c), hoje = today();
  const qs = quadras().map((q) => q.id);
  const stats = {};
  for (let k = 1; k <= 56; k++) {
    const d = addDays(hoje, -k), w = dow(d);
    for (const q of qs) {
      const sl = slotsDoDia(q, d, cxx, c, lim);
      for (let i = 0; i + 1 < sl.length; i += 2) {
        const key = `${w}|${sl[i].m}`;
        const s = (stats[key] ||= { w, m: sl[i].m, tot: 0, oc: 0, pico: sl[i].pico });
        s.tot += 2; s.oc += (sl[i].t ? 1 : 0) + (sl[i + 1].t ? 1 : 0);
      }
    }
  }
  const out = {};
  for (const s of Object.values(stats)) {
    if (!s.tot) continue;
    (out[s.w] ||= []).push({ ini: mh(s.m), fim: mh(s.m + 60), livre: 1 - s.oc / s.tot, pico: s.pico, preco: s.pico ? Number(c.precoHoraPico) || 0 : Number(c.precoHoraNormal) || 0 });
  }
  for (const w of Object.keys(out)) out[w].sort((a, b) => b.livre - a.livre || b.preco - a.preco || a.ini.localeCompare(b.ini));
  return out;
}

// ---------------------------------------------------------------- lançamentos
const lqId = (id) => `lq_${id}`;
const lmId = (id) => `lm_${id}`;
const descReserva = (r) => `Aluguel de quadra — ${qNome(r.quadraId)} — ${fmtDate(r.data)} ${r.inicio}–${r.fim} — ${r.cliente?.nome || 'Cliente'}`;
async function upsertLq(r) {
  const old = S.get('lancamentos', lqId(r.id));
  await S.save('lancamentos', clean({
    ...(old || {}), id: lqId(r.id), tipo: 'receita', origem: 'quadra', categoria: 'Aluguel de quadra', descricao: descReserva(r),
    valor: Number(r.valor) || 0, vencimento: r.data, pagoEm: r.pagoEm || today(), status: 'pago', forma: r.forma || 'pix', refId: r.id,
  }));
}
async function removerLq(id) { if (S.get('lancamentos', lqId(id))) await S.remove('lancamentos', lqId(id)); }
async function pagarReserva(r, forma, pagoEm) {
  const novo = clean({ ...r, pago: true, forma, pagoEm });
  await S.save('reservas', novo);
  await upsertLq(novo);
}
async function desfazerPagamento(r) {
  const { forma, pagoEm, ...rest } = r;
  await S.save('reservas', clean({ ...rest, pago: false }));
  await removerLq(r.id);
}
async function sincronizarCobrancaMes(r, ym) {
  const l = lancM(r.id, ym);
  if (!l || l.status !== 'previsto') return;
  const calc = calcMensal(r, ym);
  if (calc.valor <= 0) await S.save('lancamentos', { ...l, status: 'cancelado' });
  else if (Math.abs(calc.valor - Number(l.valor)) > 0.005) await S.save('lancamentos', { ...l, valor: calc.valor, descricao: descMensal(r, ym, calc) });
}
async function gerarCobrancas(ym, so) {
  const c = cfg();
  const dia = Number(mz.venc) || Number(c.reservaVencimentoDia) || 7;
  let criadas = 0, atualizadas = 0, existentes = 0, total = 0;
  for (const r of mensalistasDoMes(ym).filter((x) => !so || x.id === so)) {
    const calc = calcMensal(r, ym);
    const ex = lancM(r.id, ym);
    if (ex) {
      if (ex.status === 'previsto' && calc.valor > 0 && Math.abs(Number(ex.valor) - calc.valor) > 0.005) {
        await S.save('lancamentos', { ...ex, valor: calc.valor, descricao: descMensal(r, ym, calc) }); atualizadas++;
      } else existentes++;
      continue;
    }
    if (calc.valor <= 0) continue;
    await S.save('lancamentos', {
      id: `lqm_${r.id}_${ym}`, tipo: 'receita', origem: 'quadra', categoria: 'Aluguel de quadra', descricao: descMensal(r, ym, calc),
      valor: calc.valor, vencimento: dueDate(ym, dia), status: 'previsto', refId: r.id, competencia: ym,
    });
    criadas++; total += calc.valor;
  }
  return { criadas, atualizadas, existentes, total: round2(total) };
}

// ---------------------------------------------------------------- conflitos
const BLOCO_LABEL = { aula: 'Aula', mensalista: 'Mensalista', avulsa: 'Reserva', bloqueio: 'Bloqueio', torneio: 'Torneio' };
// v: {tipo, data, diaSemana, inicioSerie, fimSerie, inicio, fim, excecoes}
function conflitosDe(v, qids, ignorarId) {
  const cxx = cx();
  const out = [];
  const datas = [];
  if (v.tipo === 'mensalista') {
    const de = v.inicioSerie && v.inicioSerie > today() ? v.inicioSerie : today();
    const ate = v.fimSerie && v.fimSerie < addDays(de, 182) ? v.fimSerie : addDays(de, 182);
    datas.push(...datasDaSerie({ diaSemana: v.diaSemana, inicioSerie: v.inicioSerie, fimSerie: v.fimSerie, excecoes: v.excecoes || [] }, de, ate));
  } else if (v.data) datas.push(v.data);
  for (const q of qids) {
    for (const d of datas) {
      for (const b of R.conflitosDaReserva(q, d, v.inicio, v.fim, cxx, ignorarId)) out.push({ q, data: d, b });
    }
  }
  return out;
}
function conflitosHTML(confs) {
  const vistos = new Set();
  const itens = [];
  for (const c of confs) {
    const k = `${c.q}|${c.b.tipo}|${c.b.refId}|${c.b.inicio}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    const n = confs.filter((x) => x.q === c.q && x.b.refId === c.b.refId && x.b.inicio === c.b.inicio).length;
    itens.push(`<li><b>${esc(BLOCO_LABEL[c.b.tipo] || 'Ocupado')}: ${esc(c.b.titulo)}</b> (${esc(c.b.inicio)}–${esc(c.b.fim)}) em ${esc(qNome(c.q))}, ${n > 1 ? `${fmtDate(c.data)} e mais ${n - 1} data${n > 2 ? 's' : ''}` : fmtDate(c.data)}</li>`);
  }
  const mostra = itens.slice(0, 6);
  return `<div class="alert alert-danger" role="alert">${icon('alert', 18)}<div><b>Horário indisponível.</b> Já existe algo nesse horário:<ul style="margin:6px 0 0;padding-left:18px">${mostra.join('')}</ul>${itens.length > 6 ? `<div class="small">e mais ${itens.length - 6} conflito(s)</div>` : ''}<div class="small" style="margin-top:4px">Escolha outro horário ou outra quadra.</div></div></div>`;
}

// ---------------------------------------------------------------- textos e WhatsApp
function textoReserva(r) {
  const c = cfg();
  const mens = r.tipo === 'mensalista';
  const tpl = (mens ? c.templates?.mensalistaConfirmacao : c.templates?.reservaConfirmacao) || (mens ? TPL.mensalistaConfirmacao : TPL.confirmacao);
  let pagamento = '';
  if (!mens) {
    if (r.pago) pagamento = ' (já pago, obrigado!)';
    else if (Number(r.sinal) > 0) pagamento = ` (sinal de ${money(r.sinal)} recebido; falta ${money(Math.max(0, (Number(r.valor) || 0) - Number(r.sinal)))})`;
    else if (c.pix) pagamento = `. Pix para pagamento: ${c.pix}`;
  }
  return R.renderTemplate(tpl, {
    nome: R.primeiroNome(r.cliente?.nome), arena: c.arena, quadra: qNome(r.quadraId),
    dia: mens ? diaPlural(r.diaSemana) : diaLongo(dow(r.data)), data: mens ? '' : fmtDate(r.data), inicio: r.inicio, fim: r.fim,
    valor: money(mens ? (r.valorMensal ?? r.valor) : r.valor), pagamento, horas: c.reservaCancelamentoHoras ?? 24, multa: c.reservaMultaPct ?? 50,
    pix: c.pix || '(chave Pix não configurada)',
  });
}
function textoCobrancaMensal(r, ym) {
  const c = cfg();
  const st = statusMesMensal(r, ym);
  const atraso = st.l && st.l.status === 'previsto' && st.l.vencimento < today();
  const tpl = (atraso ? c.templates?.mensalistaAtraso : c.templates?.mensalistaCobranca) || (atraso ? TPL.mensalistaAtraso : TPL.mensalistaCobranca);
  return R.renderTemplate(tpl, {
    nome: R.primeiroNome(r.cliente?.nome), arena: c.arena, quadra: qNome(r.quadraId), dia: diaPlural(r.diaSemana), inicio: r.inicio, fim: r.fim,
    mes: fmtMonth(ym), valor: money(st.l?.valor ?? st.calc.valor), jogos: `${st.calc.cobrados} jogo${st.calc.cobrados === 1 ? '' : 's'}`,
    vencimento: fmtDate(st.l?.vencimento || dueDate(ym, Number(mz.venc) || Number(c.reservaVencimentoDia) || 7)), pix: c.pix || '(chave Pix não configurada)',
  });
}
function abrirWhats({ titulo, tel, texto }) {
  const semTel = !R.telSomenteDigitos(tel);
  modal({
    title: titulo, size: 'md',
    body: `${semTel ? `<div class="alert alert-warn" style="margin-bottom:10px">${icon('alert', 16)}<span>Este cliente está sem telefone. Copie o texto e envie por outro canal.</span></div>` : `<p class="muted small" style="margin-bottom:8px">Para: ${esc(fmtPhone(tel))}. Você pode editar o texto antes de enviar.</p>`}
      <div class="field"><label for="qd-wa-t">Mensagem</label><textarea id="qd-wa-t" rows="9">${esc(texto)}</textarea></div>
      <div class="row" style="margin-top:10px">
        ${semTel ? '' : `<a class="btn btn-primary" id="qd-wa-l" href="${esc(waLink(tel, texto))}" target="_blank" rel="noopener">${icon('whats', 16)}<span>Abrir no WhatsApp</span></a>`}
        <button type="button" class="btn btn-ghost" data-act="copiar">${icon('copy', 16)}<span>Copiar texto</span></button>
      </div>`,
    actions: [{ label: 'Fechar', kind: 'ghost' }],
    onOpen: (el) => {
      const ta = el.querySelector('#qd-wa-t');
      ta.addEventListener('input', () => { const a = el.querySelector('#qd-wa-l'); if (a) a.href = waLink(tel, ta.value); });
      on(el, 'click', '[data-act="copiar"]', () => copyText(ta.value, 'Texto copiado'));
    },
  });
}
function abrirPagamento({ titulo, subtitulo, forma = 'pix', pagoEm = today(), onConfirm }) {
  formModal({
    title: titulo, subtitle: subtitulo, size: 'sm', cols: 1, submitLabel: 'Confirmar pagamento',
    fields: [
      { name: 'forma', label: 'Forma de pagamento', type: 'select', options: FORMAS, required: true },
      { name: 'pagoEm', label: 'Data do pagamento', type: 'date', required: true },
    ],
    values: { forma, pagoEm },
    onSave: async (v) => {
      if (v.pagoEm > today()) { toast('A data do pagamento não pode ser no futuro.', 'warn'); return false; }
      return (await tentar(() => onConfirm(v.forma, v.pagoEm))) ? undefined : false;
    },
  });
}

// ---------------------------------------------------------------- aula (detalhe)
function abrirAula(turmaId, data) {
  const t = S.get('turmas', turmaId);
  if (!t) { toast('Turma não encontrada.', 'warn'); return; }
  const prof = S.get('professores', t.professorId);
  const alunos = R.alunosDaTurma(t, S.all('alunos')).length;
  modal({
    title: t.nome, subtitle: `Aula · ${qNome(t.quadraId)} · ${data ? fmtDate(data) : ''}`, size: 'sm',
    body: `<dl class="kv" style="grid-template-columns:110px minmax(0,1fr)"><dt>Horário</dt><dd>${esc(t.inicio)}–${esc(t.fim)}</dd><dt>Dias</dt><dd>${(t.dias || []).map((d) => DIAS_CURTO[d]).join(', ')}</dd>
      <dt>Professor</dt><dd>${esc(prof?.nome || '—')}</dd><dt>Nível</dt><dd>${esc(t.nivel || '—')}</dd><dt>Alunos</dt><dd>${alunos}${t.capacidade ? ` de ${esc(t.capacidade)}` : ''}</dd></dl>
      <p class="muted small" style="margin-top:10px">Esta quadra fica ocupada pela aula nesse horário. Para alterar, edite a turma.</p>`,
    actions: [
      { label: 'Fechar', kind: 'ghost' },
      { label: 'Fazer chamada', kind: 'ghost', onClick: () => { nav.open('chamada', { turmaId, data }); } },
      { label: 'Abrir turma', kind: 'primary', onClick: () => { nav.open('turma', turmaId); } },
    ],
  });
}

// ---------------------------------------------------------------- detalhe da reserva
function abrirDetalhe(id, o = {}) {
  const r = S.get('reservas', id);
  if (!r) { toast('Reserva não encontrada.', 'warn'); return null; }
  const c = cfg();
  const mens = r.tipo === 'mensalista', bloq = r.tipo === 'bloqueio';
  const st = statusEfetivo(r);
  const hoje = today();
  const quando = mens ? `toda ${diaPlural(r.diaSemana)}, ${r.inicio}–${r.fim}` : `${cap(diaLongo(dow(r.data)))}, ${fmtDate(r.data)} · ${r.inicio}–${r.fim}`;
  const titulo = bloq ? 'Horário bloqueado' : mens ? 'Reserva mensal' : r.tipo === 'torneio' ? 'Torneio / evento' : 'Reserva avulsa';
  const ym = monthKey(o.data || hoje);
  const rows = [];
  const kv = (k, v) => rows.push(`<dt>${esc(k)}</dt><dd>${v}</dd>`);
  kv('Quadra', esc(qNome(r.quadraId)));
  kv('Quando', esc(quando));
  if (bloq) kv('Motivo', esc(r.motivo || '—'));
  else {
    kv(r.tipo === 'torneio' ? 'Evento' : 'Cliente', `${esc(r.cliente?.nome || '—')}${r.cliente?.alunoId ? ` ${pill('Aluno', 'brand')}` : ''}`);
    kv('Telefone', esc(fmtPhone(r.cliente?.telefone) || '—'));
    kv('Modalidade', esc(r.modalidade || '—'));
  }
  if (mens) {
    kv('Série', `desde ${fmtDate(r.inicioSerie)}${r.fimSerie ? ` até ${fmtDate(r.fimSerie)}` : ' (sem data de fim)'}`);
    kv('Valor mensal', `<b>${money(r.valorMensal ?? r.valor)}</b>${r.valorSessao ? ` <span class="muted small">(preço do jogo ${money(r.valorSessao)})</span>` : ''}`);
    const pj = proximoJogo(r);
    kv('Próximo jogo', pj ? `${fmtDate(pj)} (${DIAS_CURTO[dow(pj)]})` : '—');
    const sm = statusMesMensal(r, ym);
    kv(`Cobrança de ${fmtMonth(ym)}`, `${pill(sm.label, sm.kind)}${sm.l ? ` <span class="muted small">${money(sm.l.valor)} · vence ${fmtDate(sm.l.vencimento)}</span>` : ''}`);
    const exc = (r.excecoes || []).slice().sort();
    kv('Dias sem jogo', exc.length ? `<div class="chips">${exc.map((d) => `<span class="chip">${fmtDM(d)}${r.excecoesInfo?.[d]?.motivo ? ` · ${esc(r.excecoesInfo[d].motivo)}` : ''} <button type="button" class="btn btn-link" style="padding:0 2px" data-act="rm-exc" data-d="${esc(d)}" aria-label="Remover exceção de ${fmtDate(d)}">×</button></span>`).join('')}</div>` : '<span class="muted">Nenhum</span>');
  } else if (!bloq) {
    kv('Valor', `<b>${money(r.valor)}</b>${Number(r.sinal) > 0 ? ` <span class="muted small">· sinal ${money(r.sinal)}${r.pago ? '' : `, falta ${money(Math.max(0, (Number(r.valor) || 0) - Number(r.sinal)))}`}</span>` : ''}`);
    kv('Pagamento', r.pago ? `${pill('Pago', 'ok')} <span class="muted small">${esc(R.formaLabel(r.forma))} em ${fmtDate(r.pagoEm)}</span>` : pagoPill(r) || '—');
  }
  if (r.cancelamento) kv('Cancelamento', `${fmtDate(r.cancelamento.em)} · ${r.cancelamento.horasAntes >= 0 ? `${Math.round(r.cancelamento.horasAntes)} h antes` : 'após o início'} · multa ${money(r.cancelamento.multa)}${r.cancelamento.devolver > 0 ? ` · devolver ${money(r.cancelamento.devolver)}` : ''}`);
  if (r.obs) kv('Observações', esc(r.obs));

  const b = (label, act, o2 = {}) => btn(label, { act, small: false, ...o2 });
  const acts = [];
  const ativo = !['cancelada', 'noshow'].includes(r.status);
  if (ativo && !bloq && !mens) {
    acts.push(r.pago ? b('Desfazer pagamento', 'desfazer', { ic: 'refresh' }) : b('Dar baixa (pago)', 'pagar', { kind: 'primary', ic: 'check' }));
  }
  if (ativo && mens) {
    if (o.data && datasDaSerie(r, o.data, o.data).length) acts.push(b(`Não haverá jogo em ${fmtDM(o.data)}`, 'excecao', { kind: 'primary', ic: 'rain', data: { d: o.data } }));
    else acts.push(b('Registrar dia sem jogo', 'excecao', { ic: 'rain' }));
    acts.push(b('Ver cobrança do mês', 'cobranca', { ic: 'cash' }));
  }
  if (!bloq && r.cliente?.nome) acts.push(b('Mensagem de confirmação', 'whats', { ic: 'whats' }));
  if (ativo) acts.push(b('Editar', 'editar', { ic: 'edit' }));
  if (ativo && mens) acts.push(b('Encerrar série', 'encerrar', { ic: 'lock' }));
  if (ativo && !mens && !bloq) {
    acts.push(b('Cancelar reserva', 'cancelar', { ic: 'x' }));
    if (r.data <= hoje) acts.push(b('Não veio (no-show)', 'noshow', { ic: 'alert' }));
  }
  if (!ativo) acts.push(b('Reativar reserva', 'reativar', { ic: 'refresh' }));
  if (r.torneioId) acts.push(b('Abrir torneio', 'torneio', { ic: 'trophy' }));
  acts.push(b(bloq ? 'Remover bloqueio' : 'Excluir', 'excluir', { ic: 'trash' }));

  const reabrir = () => { m.close(); abrirDetalhe(id, o); };
  const m = modal({
    title: titulo, subtitle: bloq ? `${qNome(r.quadraId)} · ${quando}` : undefined, size: 'md',
    body: `<div class="row" style="gap:6px;margin-bottom:12px">${pill(TIPO_LABEL[r.tipo] || r.tipo, mens ? 'info' : 'brand')}${bloq ? '' : pill(STATUS_LABEL[st] || st, STATUS_KIND[st] || 'muted')}${!mens && !bloq && R.ehPico(r.inicio, c) ? pill('Horário de pico', 'warn') : ''}</div>
      <dl class="kv" style="grid-template-columns:130px minmax(0,1fr)">${rows.join('')}</dl>
      <div class="row qd-acts" style="margin-top:16px">${acts.join('')}</div>`,
    actions: [{ label: 'Fechar', kind: 'ghost' }],
    onOpen: (el) => {
      on(el, 'click', '[data-act]', async (ev, bt) => {
        const a = bt.dataset.act;
        const fresh = S.get('reservas', id) || r;
        if (a === 'pagar') abrirPagamento({ titulo: 'Dar baixa na reserva', subtitulo: `${fresh.cliente?.nome || ''} · ${money(fresh.valor)}`, forma: fresh.forma || 'pix', onConfirm: async (f, d) => { await pagarReserva(fresh, f, d); toast('Pagamento registrado.'); reabrir(); } });
        else if (a === 'desfazer') {
          if (await confirmBox({ title: 'Desfazer pagamento', message: 'A reserva volta para "pendente" e o lançamento de receita é removido do financeiro. Continuar?', confirmLabel: 'Desfazer', danger: true })) {
            if (await tentar(() => desfazerPagamento(fresh))) { toast('Pagamento desfeito.'); reabrir(); }
          }
        } else if (a === 'editar') { m.close(); abrirForm({ reservaId: id }); }
        else if (a === 'whats') abrirWhats({ titulo: 'Confirmação para o cliente', tel: fresh.cliente?.telefone, texto: textoReserva(fresh) });
        else if (a === 'cancelar') { m.close(); abrirCancelar(id, 'cancelar'); }
        else if (a === 'noshow') { m.close(); abrirCancelar(id, 'noshow'); }
        else if (a === 'excecao') { m.close(); abrirExcecao(id, bt.dataset.d || o.data); }
        else if (a === 'encerrar') { m.close(); abrirEncerrar(id); }
        else if (a === 'cobranca') { m.close(); tab = 'mensalistas'; mz.mes = ym; nav.go('quadras'); }
        else if (a === 'torneio') { m.close(); nav.open('torneio', fresh.torneioId); }
        else if (a === 'rm-exc') {
          const d = bt.dataset.d;
          const exc = (fresh.excecoes || []).filter((x) => x !== d);
          const info = { ...(fresh.excecoesInfo || {}) }; delete info[d];
          if (await tentar(async () => { const nr = clean({ ...fresh, excecoes: exc, excecoesInfo: info }); await S.save('reservas', nr); await sincronizarCobrancaMes(nr, monthKey(d)); })) { toast(`Jogo de ${fmtDM(d)} restaurado.`); reabrir(); }
        } else if (a === 'reativar') {
          const confs = conflitosDe({ tipo: fresh.tipo, data: fresh.data, inicio: fresh.inicio, fim: fresh.fim }, [fresh.quadraId], fresh.id);
          if (confs.length) { toast('Esse horário já foi ocupado por outra reserva. Crie uma nova.', 'warn'); return; }
          if (await tentar(async () => {
            const { cancelamento, ...rest } = fresh;
            await S.save('reservas', clean({ ...rest, status: 'confirmada' }));
            if (S.get('lancamentos', lmId(id))) await S.remove('lancamentos', lmId(id));
          })) { toast('Reserva reativada.'); reabrir(); }
        } else if (a === 'excluir') {
          const pagos = mens ? S.all('lancamentos').filter((l) => l.refId === id && l.status === 'pago').length : 0;
          const msg = bloq ? 'O horário volta a ficar livre na agenda.' : mens ? `A série inteira some da agenda${pagos ? `. As ${pagos} cobrança(s) já paga(s) continuam no financeiro` : ''}. Para só parar de cobrar daqui para frente, use "Encerrar série".` : `A reserva some da agenda${fresh.pago ? ' e o lançamento do pagamento é removido do financeiro' : ''}.`;
          if (await confirmBox({ title: bloq ? 'Remover bloqueio' : 'Excluir reserva', message: msg, confirmLabel: 'Excluir', danger: true })) {
            if (await tentar(async () => {
              await S.remove('reservas', id);
              for (const l of S.all('lancamentos')) if (l.refId === id && (l.id === lqId(id) || l.id === lmId(id) || (l.id.startsWith('lqm_') && l.status !== 'pago'))) await S.remove('lancamentos', l.id);
            })) { toast('Excluído.'); m.close(); }
          }
        }
      });
    },
  });
  return m;
}

// ---------------------------------------------------------------- cancelar / no-show
function calcMulta(r, modo, c = cfg()) {
  const valor = Number(r.valor) || 0;
  const horasAntes = horasAte(r.data, r.inicio);
  const limite = Number(c.reservaCancelamentoHoras ?? 24);
  const pctM = Number(c.reservaMultaPct ?? 50);
  let multa = 0, regra = '';
  if (modo === 'noshow') { multa = valor; regra = 'No-show: cobra 100% do valor.'; }
  else if (horasAntes >= limite) regra = `Cancelamento com mais de ${limite} h de antecedência: sem multa.`;
  else { multa = round2((valor * pctM) / 100); regra = `Cancelamento com menos de ${limite} h de antecedência: multa de ${pctM}% do valor.`; }
  const retido = r.pago ? valor : Number(r.sinal) || 0;
  return { multa, horasAntes, regra, retido, devolver: Math.max(0, round2(retido - multa)), aReceber: Math.max(0, round2(multa - retido)) };
}
function abrirCancelar(id, modo0 = 'cancelar') {
  const r = S.get('reservas', id);
  if (!r) return;
  const c = cfg();
  const corpo = (modo) => {
    const x = calcMulta(r, modo, c);
    return `<div class="alert ${x.multa > 0 ? 'alert-warn' : 'alert-ok'}">${icon(x.multa > 0 ? 'alert' : 'check', 18)}<div><b>${x.multa > 0 ? `Multa sugerida: ${money(x.multa)}` : 'Sem multa'}</b><div class="small">${esc(x.regra)}${x.horasAntes >= 0 ? ` Faltam ${Math.round(x.horasAntes)} h para o início.` : ' O horário já começou.'}</div></div></div>
      ${x.retido > 0 ? `<p class="small" style="margin-top:8px">Já recebido: <b>${money(x.retido)}</b>${r.pago ? '' : ' (sinal)'}. ${x.devolver > 0 ? `Devolver ao cliente: <b>${money(x.devolver)}</b>.` : x.aReceber > 0 ? `Ainda falta receber: <b>${money(x.aReceber)}</b>.` : 'Nada a devolver.'}</p>` : ''}
      ${x.multa > 0 ? `<label class="check" style="margin-top:10px"><input type="checkbox" id="qd-gm" checked><span>Gerar o lançamento da multa (${money(x.multa)}) no financeiro</span></label>` : ''}`;
  };
  modal({
    title: 'Cancelar reserva', subtitle: `${r.cliente?.nome || ''} · ${fmtDate(r.data)} ${r.inicio}–${r.fim} · ${qNome(r.quadraId)}`, size: 'md',
    body: `<div class="field" style="margin-bottom:12px"><label for="qd-modo">O que aconteceu?</label><select id="qd-modo"><option value="cancelar"${modo0 === 'cancelar' ? ' selected' : ''}>O cliente cancelou</option><option value="noshow"${modo0 === 'noshow' ? ' selected' : ''}>O cliente não apareceu (no-show)</option></select></div><div id="qd-cbody">${corpo(modo0)}</div>`,
    actions: [
      { label: 'Voltar', kind: 'ghost' },
      {
        label: 'Confirmar', kind: 'danger',
        onClick: async (close, el) => {
          const modo = el.querySelector('#qd-modo').value;
          const x = calcMulta(r, modo, c);
          const gerar = x.multa > 0 && el.querySelector('#qd-gm')?.checked;
          const ok = await tentar(async () => {
            const { forma, pagoEm, ...rest } = r;
            const nr = clean({
              ...rest, pago: false, status: modo === 'noshow' ? 'noshow' : 'cancelada',
              cancelamento: { em: today(), modo, horasAntes: round2(x.horasAntes), multa: x.multa, devolver: x.devolver, pagoAntes: !!r.pago },
            });
            await S.save('reservas', nr);
            const lq = S.get('lancamentos', lqId(id));
            if (lq) await S.save('lancamentos', { ...lq, status: 'cancelado' });
            if (gerar) {
              const quitado = x.retido >= x.multa;
              await S.save('lancamentos', clean({
                id: lmId(id), tipo: 'receita', origem: 'quadra', categoria: 'Multa de cancelamento',
                descricao: `${modo === 'noshow' ? 'Multa de no-show' : 'Multa de cancelamento'} — ${r.cliente?.nome || ''} — ${qNome(r.quadraId)} ${fmtDate(r.data)} ${r.inicio}`,
                valor: x.multa, vencimento: today(), status: quitado ? 'pago' : 'previsto', pagoEm: quitado ? today() : undefined, forma: quitado ? (r.forma || 'pix') : undefined, refId: id,
              }));
            }
          });
          if (!ok) return false;
          toast(modo === 'noshow' ? 'Marcado como não veio.' : 'Reserva cancelada.');
        },
      },
    ],
    onOpen: (el) => {
      el.querySelector('#qd-modo').addEventListener('change', (e) => { el.querySelector('#qd-cbody').innerHTML = corpo(e.target.value); });
    },
  });
}

// ---------------------------------------------------------------- exceção e encerrar série
function abrirExcecao(id, dataSel) {
  const r = S.get('reservas', id);
  if (!r) return;
  const hoje = today();
  const de = r.inicioSerie && r.inicioSerie > hoje ? r.inicioSerie : hoje;
  let datas = datasDaSerie(r, de, addDays(de, 130)).slice(0, 16);
  if (dataSel && !datas.includes(dataSel) && datasDaSerie(r, dataSel, dataSel).length) datas = [dataSel, ...datas].sort();
  if (!datas.length) { toast('Não há próximos jogos nesta série.', 'warn'); return; }
  const tel = R.telSomenteDigitos(r.cliente?.telefone);
  formModal({
    title: 'Dia sem jogo', subtitle: `${r.cliente?.nome || ''} · ${qNome(r.quadraId)} · ${DIAS[r.diaSemana]} ${r.inicio}–${r.fim}`, size: 'sm', cols: 1, submitLabel: 'Registrar',
    fields: [
      { name: 'data', label: 'Não haverá jogo em', type: 'select', required: true, options: datas.map((d) => ({ v: d, l: `${DIAS_CURTO[dow(d)]}, ${fmtDate(d)}` })) },
      { name: 'motivo', label: 'Motivo', type: 'select', options: MOTIVOS_EXC.map((x) => ({ v: x, l: x })) },
      { name: 'desconta', label: 'Descontar este jogo da cobrança do mês', type: 'checkbox', hint: 'Marque quando foi a arena que não pôde abrir (chuva, manutenção, feriado).' },
      ...(tel ? [{ name: 'avisar', label: 'Avisar o cliente pelo WhatsApp', type: 'checkbox' }] : []),
    ],
    values: { data: dataSel && datas.includes(dataSel) ? dataSel : datas[0], motivo: 'Feriado', desconta: true, avisar: !!tel },
    onSave: async (v) => {
      const cur = S.get('reservas', id);
      const ok = await tentar(async () => {
        const exc = Array.from(new Set([...(cur.excecoes || []), v.data])).sort();
        const info = { ...(cur.excecoesInfo || {}), [v.data]: { motivo: v.motivo, desconta: !!v.desconta } };
        const nr = clean({ ...cur, excecoes: exc, excecoesInfo: info });
        await S.save('reservas', nr);
        await sincronizarCobrancaMes(nr, monthKey(v.data));
      });
      if (!ok) return false;
      toast(`Registrado: não haverá jogo em ${fmtDate(v.data)}.`);
      if (v.avisar) {
        const c = cfg();
        abrirWhats({ titulo: 'Avisar o cliente', tel: cur.cliente?.telefone, texto: `Oi, ${R.primeiroNome(cur.cliente?.nome)}! Aqui é da ${c.arena}. Passando para avisar que no dia ${fmtDate(v.data)} (${diaLongo(dow(v.data))}) não haverá jogo no seu horário fixo das ${cur.inicio} às ${cur.fim}${v.motivo ? ` (${v.motivo.toLowerCase()})` : ''}. Seu horário volta ao normal na semana seguinte.` });
      }
    },
  });
}
function abrirEncerrar(id) {
  const r = S.get('reservas', id);
  if (!r) return;
  const hoje = today();
  formModal({
    title: 'Encerrar série', subtitle: `${r.cliente?.nome || ''} · toda ${diaPlural(r.diaSemana)} ${r.inicio}–${r.fim}`, size: 'sm', cols: 1, submitLabel: 'Encerrar série',
    fields: [
      { name: 'fim', label: 'Último jogo em', type: 'date', required: true, hint: 'Depois dessa data o horário volta a ficar livre.' },
      { name: 'cancelar', label: 'Cancelar cobranças previstas dos meses seguintes', type: 'checkbox' },
    ],
    values: { fim: r.inicioSerie && r.inicioSerie > hoje ? r.inicioSerie : hoje, cancelar: true },
    onSave: async (v) => {
      if (r.inicioSerie && v.fim < r.inicioSerie) { toast('A data final não pode ser antes do início da série.', 'warn'); return false; }
      const ok = await tentar(async () => {
        const nr = clean({ ...S.get('reservas', id), fimSerie: v.fim });
        await S.save('reservas', nr);
        if (v.cancelar) for (const l of S.all('lancamentos')) if (l.refId === id && l.id.startsWith('lqm_') && l.status === 'previsto' && l.competencia > monthKey(v.fim)) await S.save('lancamentos', { ...l, status: 'cancelado' });
        await sincronizarCobrancaMes(nr, monthKey(v.fim));
      });
      if (!ok) return false;
      toast(`Série encerrada em ${fmtDate(v.fim)}.`);
    },
  });
}

// ---------------------------------------------------------------- formulário de reserva
const VIS = {
  data: ['avulsa', 'bloqueio', 'torneio'], diaSemana: ['mensalista'], inicioSerie: ['mensalista'], fimSerie: ['mensalista'],
  aluno: ['avulsa', 'mensalista'], clienteNome: ['avulsa', 'mensalista', 'torneio'], telefone: ['avulsa', 'mensalista', 'torneio'],
  modalidade: ['avulsa', 'mensalista', 'torneio'], status: ['avulsa', 'torneio'], motivoSel: ['bloqueio'], motivoTxt: ['bloqueio'],
  valor: ['avulsa', 'torneio'], sinal: ['avulsa', 'torneio'], descontoPct: ['mensalista'], valorMensal: ['mensalista'],
  pago: ['avulsa', 'torneio'], forma: ['avulsa', 'torneio'], pagoEm: ['avulsa', 'torneio'],
};
function parseMotivo(m) {
  if (!m) return { sel: 'Manutenção da areia', txt: '' };
  for (const o of MOTIVOS.slice(0, 3)) {
    if (m === o) return { sel: o, txt: '' };
    if (m.startsWith(o + ' — ')) return { sel: o, txt: m.slice(o.length + 3) };
  }
  return { sel: 'Outro', txt: m };
}
const telDoAluno = (a) => R.pagador(a).telefone || a.telefone || '';

function abrirForm(o = {}) {
  const c = cfg(), qs = c.quadras || [];
  if (!qs.length) { toast('Cadastre as quadras em Configurações para criar reservas.', 'warn'); nav.go('config'); return null; }
  const ex = o.reservaId ? S.get('reservas', o.reservaId) : null;
  if (o.reservaId && !ex) { toast('Reserva não encontrada.', 'warn'); return null; }
  const lim = limites(c), hoje = today();
  const tipo0 = ex?.tipo || (TIPOS.some((t) => t.v === o.tipo) ? o.tipo : 'avulsa');
  const ini0 = ex?.inicio || o.inicio || mh(Math.min(Math.max(hm('18:00'), lim.ab), lim.fe - 30));
  const fim0 = ex?.fim || mh(Math.min(hm(ini0) + 60, lim.fe));
  const mot = parseMotivo(ex?.motivo);
  const alunos = S.all('alunos').filter((a) => a.status !== 'cancelado').sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const v0 = {
    tipo: tipo0, quadraId: ex?.quadraId || o.quadraId || qs[0].id, data: ex?.data || o.data || hoje,
    diaSemana: ex?.diaSemana ?? dow(o.data || hoje), inicioSerie: ex?.inicioSerie || o.data || hoje, fimSerie: ex?.fimSerie || '',
    inicio: ini0, fim: fim0, aluno: ex?.cliente?.alunoId || '', clienteNome: ex?.cliente?.nome || '', telefone: ex?.cliente?.telefone || '',
    modalidade: ex?.modalidade || '', status: ['confirmada', 'pre'].includes(ex?.status) ? ex.status : 'confirmada',
    motivoSel: mot.sel, motivoTxt: mot.txt, valor: ex?.valor ?? '', sinal: ex?.sinal ?? '', pago: !!ex?.pago, forma: ex?.forma || 'pix', pagoEm: ex?.pagoEm || hoje,
    descontoPct: ex?.descontoPct ?? DESCONTO_MENSAL_PADRAO, valorMensal: ex?.valorMensal ?? '', obs: ex?.obs || '',
  };
  const F = [
    { name: 'tipo', label: 'Tipo', type: 'select', options: TIPOS, readonly: !!ex },
    { name: 'quadraId', label: 'Quadra', type: 'select', options: qs.map((q) => ({ v: q.id, l: q.nome })), required: true },
    { name: 'data', label: 'Data', type: 'date', required: true },
    { name: 'diaSemana', label: 'Dia da semana', type: 'select', options: ORDEM_SEMANA.map((d) => ({ v: d, l: DIAS[d] })) },
    { name: 'inicioSerie', label: 'Início da série', type: 'date' },
    { name: 'fimSerie', label: 'Fim da série (opcional)', type: 'date', hint: 'Deixe em branco para não ter data de término.' },
    { name: 'inicio', label: 'Início', type: 'select', options: horaOpts(lim.ab, lim.fe - 30, ini0), required: true },
    { name: 'fim', label: 'Fim', type: 'select', options: horaOpts(lim.ab + 30, lim.fe, fim0), required: true },
    { name: 'aluno', label: 'Cliente é aluno da arena?', type: 'select', placeholder: 'Não, digitar manualmente', options: alunos.map((a) => ({ v: a.id, l: a.nome })), span: 2 },
    { name: 'clienteNome', label: 'Nome do cliente', type: 'text', required: true },
    { name: 'telefone', label: 'Telefone (WhatsApp)', type: 'tel' },
    { name: 'modalidade', label: 'Modalidade', type: 'select', placeholder: 'Não informar', options: [] },
    { name: 'status', label: 'Situação', type: 'select', options: [{ v: 'confirmada', l: 'Confirmada' }, { v: 'pre', l: 'Pré-reserva (aguardando sinal)' }] },
    { name: 'motivoSel', label: 'Motivo do bloqueio', type: 'select', options: MOTIVOS.map((m2) => ({ v: m2, l: m2 })) },
    { name: 'motivoTxt', label: 'Detalhe do motivo', type: 'text', placeholder: 'Ex.: troca da rede' },
    { name: 'valor', label: 'Valor do aluguel', type: 'money' },
    { name: 'sinal', label: 'Sinal já recebido', type: 'money' },
    { name: 'descontoPct', label: 'Desconto de mensalista (%)', type: 'number', min: 0, max: 100, step: 1 },
    { name: 'valorMensal', label: 'Valor mensal', type: 'money' },
  ];
  const F2 = [
    { name: 'pago', label: 'Já foi pago', type: 'checkbox' },
    { name: 'forma', label: 'Forma de pagamento', type: 'select', options: FORMAS },
    { name: 'pagoEm', label: 'Pago em', type: 'date' },
    { name: 'obs', label: 'Observações', type: 'textarea', rows: 2, span: 3 },
  ];
  const all = [...F, ...F2];
  const form = `<form class="form form-2 qd-form" novalidate>${F.map((f) => fieldHTML(f, v0)).join('')}<div class="span-3 qd-conta" id="qd-conta" aria-live="polite"></div>${F2.map((f) => fieldHTML(f, v0)).join('')}</form><div id="qd-conf" style="margin-top:12px" aria-live="polite"></div>`;
  let manual = false;

  return modal({
    title: ex ? 'Editar reserva' : o.tipo === 'bloqueio' ? 'Bloquear horário' : 'Nova reserva', size: 'lg', body: form,
    actions: [
      { label: 'Cancelar', kind: 'ghost' },
      { label: ex ? 'Salvar alterações' : 'Salvar reserva', kind: 'primary', onClick: (close, el) => salvar(el, close) },
    ],
    onOpen: (el) => {
      bindMoneyInputs(el);
      const fm = el.querySelector('form');
      fm.addEventListener('submit', (e) => e.preventDefault());
      const E = (n) => fm.elements[n];
      const wrap = (n) => E(n)?.closest('.field');
      const ler = () => {
        const v = readForm(fm, all);
        v.diaSemana = Number(v.diaSemana);
        return v;
      };
      const setOpts = (sel, opts, cur) => {
        sel.innerHTML = opts.map((x) => `<option value="${esc(x.v)}"${String(x.v) === String(cur) ? ' selected' : ''}>${esc(x.l)}</option>`).join('');
      };
      const montarQuadras = () => {
        const v = ler();
        const opts = qs.map((q) => ({ v: q.id, l: q.nome }));
        if (!ex && v.tipo === 'bloqueio' && qs.length > 1) opts.push({ v: 'todas', l: 'Todas as quadras' });
        setOpts(E('quadraId'), opts, opts.some((x) => x.v === v.quadraId) ? v.quadraId : opts[0].v);
      };
      const montarModalidades = () => {
        const v = ler();
        const q = qObj(v.quadraId);
        const lista = (q?.modalidades?.length ? q.modalidades : c.modalidades || []).slice();
        const cur = E('modalidade').value || ex?.modalidade || '';
        if (cur && !lista.includes(cur)) lista.push(cur);
        setOpts(E('modalidade'), [{ v: '', l: 'Não informar' }, ...lista.map((x) => ({ v: x, l: x }))], cur || (lista.length === 1 ? lista[0] : ''));
      };
      const montarFim = () => {
        const v = ler();
        const ini = hm(v.inicio);
        const opts = horaOpts(ini + 30, lim.fe, ex?.fim && hm(ex.fim) > ini ? ex.fim : '');
        const cur = hm(v.fim) > ini ? v.fim : mh(Math.min(ini + 60, lim.fe));
        setOpts(E('fim'), opts, cur);
      };
      const vis = () => {
        const t = E('tipo').value;
        for (const [n, tipos] of Object.entries(VIS)) wrap(n)?.classList.toggle('qd-hide', !tipos.includes(t));
        const pago = E('pago').checked && ['avulsa', 'torneio'].includes(t);
        wrap('forma').classList.toggle('qd-hide', !pago);
        wrap('pagoEm').classList.toggle('qd-hide', !pago);
        wrap('clienteNome').querySelector('label').innerHTML = t === 'torneio' ? 'Nome do evento <i class="req">*</i>' : 'Nome do cliente <i class="req">*</i>';
        wrap('valor').querySelector('label').innerHTML = t === 'torneio' ? 'Valor cobrado (se houver)' : 'Valor do aluguel';
      };
      const conta = () => {
        const v = ler();
        const box = el.querySelector('#qd-conta');
        box.innerHTML = '';
        if (hm(v.fim) <= hm(v.inicio)) return;
        if (v.tipo === 'avulsa') {
          const k = contaPreco(v.inicio, v.fim, c);
          if (!manual) E('valor').value = k.total.toFixed(2).replace('.', ',');
          box.innerHTML = `<div class="alert alert-info">${icon('info', 16)}<div><b>Preço calculado: ${money(k.total)}</b><div class="small">${esc(k.texto)}</div>${manual ? `<div class="small">Valor ajustado à mão. <button type="button" class="btn btn-link" data-act="usar-calc" style="padding:0">Usar o valor calculado</button></div>` : ''}</div></div>`;
        } else if (v.tipo === 'mensalista') {
          const k = contaPreco(v.inicio, v.fim, c);
          const sug = valorMensalSugerido(v.inicio, v.fim, v.descontoPct, c);
          if (!manual) E('valorMensal').value = sug.toFixed(2).replace('.', ',');
          box.innerHTML = `<div class="alert alert-info">${icon('info', 16)}<div><b>Sugestão: ${money(sug)} por mês</b><div class="small">Preço de um jogo: ${money(k.total)} (${esc(k.texto)}) × ${String(SEMANAS_MES).replace('.', ',')} semanas por mês, com ${Number(v.descontoPct) || 0}% de desconto por ser fixo.</div>${manual ? `<div class="small">Valor ajustado à mão. <button type="button" class="btn btn-link" data-act="usar-calc" style="padding:0">Usar o valor sugerido</button></div>` : ''}</div></div>`;
        } else if (v.tipo === 'torneio') box.innerHTML = `<div class="alert alert-info">${icon('info', 16)}<span>Informe o valor combinado pelo uso da quadra, se houver cobrança. Deixe vazio se for evento da própria arena.</span></div>`;
      };
      const alvoQuadras = (v) => (v.quadraId === 'todas' ? qs.map((q) => q.id) : [v.quadraId]);
      const checar = () => {
        const v = ler();
        const box = el.querySelector('#qd-conf');
        const dados = montarDados(v);
        if (hm(v.fim) <= hm(v.inicio)) { box.innerHTML = ''; return; }
        const confs = conflitosDe(dados, alvoQuadras(v), ex?.id);
        let html = '';
        if (confs.length) html = conflitosHTML(confs);
        else html = `<div class="alert alert-ok">${icon('check', 16)}<span>Horário livre ${v.tipo === 'mensalista' ? 'em todas as próximas semanas da série' : 'nesta quadra'}.</span></div>`;
        if (v.tipo !== 'mensalista' && v.data && startDate(v.data, v.inicio) < new Date()) html += `<div class="alert alert-warn" style="margin-top:8px">${icon('clock', 16)}<span>Este horário já passou. Será pedida uma confirmação ao salvar.</span></div>`;
        box.innerHTML = html;
      };
      const montarDados = (v) => ({ tipo: v.tipo, data: v.data, diaSemana: v.diaSemana, inicioSerie: v.inicioSerie, fimSerie: v.fimSerie || '', inicio: v.inicio, fim: v.fim, excecoes: ex?.excecoes || [] });
      const tudo = () => { vis(); conta(); checar(); };

      montarQuadras(); montarModalidades(); montarFim();
      // valor existente diferente do calculado = ajuste manual
      if (ex) {
        const v = ler();
        if (v.tipo === 'avulsa') manual = Math.abs((Number(ex.valor) || 0) - R.precoReserva(v.inicio, v.fim, c)) > 0.005;
        if (v.tipo === 'mensalista') manual = Math.abs((Number(ex.valorMensal ?? ex.valor) || 0) - valorMensalSugerido(v.inicio, v.fim, v.descontoPct, c)) > 0.005;
      } else if (o.tipo === 'bloqueio') E('tipo').value = 'bloqueio';
      if (!ex) montarQuadras();
      tudo();
      if (ex) { E('valor').value = ex.valor !== undefined ? String(ex.valor).replace('.', ',') : ''; if (ex.valorMensal !== undefined) E('valorMensal').value = String(ex.valorMensal).replace('.', ','); }

      fm.addEventListener('change', (e) => {
        const n = e.target.name;
        if (n === 'tipo') { manual = false; montarQuadras(); }
        if (n === 'quadraId') { montarModalidades(); }
        if (n === 'inicio') montarFim();
        if (n === 'aluno') {
          const a = S.get('alunos', e.target.value);
          if (a) { E('clienteNome').value = a.nome; E('telefone').value = telDoAluno(a); }
        }
        if (n === 'data' && E('tipo').value === 'mensalista') return;
        if (n === 'inicioSerie' && E('inicioSerie').value) E('diaSemana').value = String(dow(E('inicioSerie').value));
        tudo();
      });
      fm.addEventListener('input', (e) => {
        const n = e.target.name;
        if (n === 'valor' || n === 'valorMensal') { manual = e.target.value.trim() !== ''; if (!manual) conta(); else conta(); }
        else if (n === 'descontoPct') { manual = false; conta(); }
        else if (n === 'clienteNome') { /* livre */ }
      });
      on(el, 'click', '[data-act="usar-calc"]', () => { manual = false; conta(); });
    },
  });

  async function salvar(el, close) {
    const fm = el.querySelector('form');
    const v = readForm(fm, all);
    v.diaSemana = Number(v.diaSemana);
    const t = v.tipo;
    const erros = [];
    const todas = t === 'bloqueio' && v.quadraId === 'todas';
    if (!todas && !qObj(v.quadraId)) erros.push('Escolha a quadra.');
    if (t === 'mensalista') {
      if (!v.inicioSerie) erros.push('Informe a data de início da série.');
      if (v.fimSerie && v.inicioSerie && v.fimSerie < v.inicioSerie) erros.push('O fim da série não pode ser antes do início.');
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(v.data)) erros.push('Informe a data da reserva.');
    if (hm(v.fim) <= hm(v.inicio)) erros.push('O horário final precisa ser depois do início (a reserva não pode passar da meia-noite).');
    if (hm(v.inicio) < lim.ab || hm(v.fim) > lim.fe) erros.push(`A arena funciona das ${mh(lim.ab)} às ${lim.fe === 1440 ? '24:00' : mh(lim.fe)}. Escolha um horário dentro desse intervalo.`);
    if (t !== 'bloqueio' && !v.clienteNome) erros.push(t === 'torneio' ? 'Informe o nome do evento.' : 'Informe o nome do cliente.');
    if (t === 'bloqueio' && v.motivoSel === 'Outro' && !v.motivoTxt) erros.push('Descreva o motivo do bloqueio.');
    const valor = v.valor === '' ? 0 : Number(v.valor);
    if (['avulsa', 'torneio'].includes(t)) {
      if (valor < 0) erros.push('O valor não pode ser negativo.');
      if (Number(v.sinal) > valor) erros.push('O sinal não pode ser maior que o valor da reserva.');
    }
    if (t === 'mensalista' && !(Number(v.valorMensal) > 0)) erros.push('Informe o valor mensal.');
    if (erros.length) { toast(erros[0], 'warn'); el.querySelector('#qd-conf').innerHTML = `<div class="alert alert-danger" role="alert">${icon('alert', 16)}<ul style="margin:0;padding-left:18px">${erros.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`; return false; }
    const alvos = todas ? qs.map((q) => q.id) : [v.quadraId];
    const confs = conflitosDe({ tipo: t, data: v.data, diaSemana: v.diaSemana, inicioSerie: v.inicioSerie, fimSerie: v.fimSerie, inicio: v.inicio, fim: v.fim, excecoes: ex?.excecoes || [] }, alvos, ex?.id);
    if (confs.length) { el.querySelector('#qd-conf').innerHTML = conflitosHTML(confs); toast('Esse horário está ocupado. Escolha outro.', 'warn'); return false; }
    if (t !== 'mensalista' && startDate(v.data, v.inicio) < new Date() && (!ex || ex.data !== v.data || ex.inicio !== v.inicio)) {
      const okp = await confirmBox({ title: 'Horário que já passou', message: `${fmtDate(v.data)} às ${v.inicio} já passou. Registrar mesmo assim?`, confirmLabel: 'Registrar mesmo assim' });
      if (!okp) return false;
    }
    const motivo = v.motivoSel === 'Outro' ? v.motivoTxt : (v.motivoTxt ? `${v.motivoSel} — ${v.motivoTxt}` : v.motivoSel);
    const cliente = clean({ nome: v.clienteNome, telefone: v.telefone || '', alunoId: v.aluno || undefined });
    let salvas = [];
    const ok = await tentar(async () => {
      for (const q of alvos) {
        const base = { ...(ex || {}), quadraId: q, tipo: t, inicio: v.inicio, fim: v.fim, obs: v.obs || '' };
        let doc;
        if (t === 'bloqueio') doc = { ...base, data: v.data, motivo, status: 'confirmada' };
        else if (t === 'mensalista') {
          const vm = Number(v.valorMensal) || 0;
          doc = { ...base, diaSemana: v.diaSemana, inicioSerie: v.inicioSerie, fimSerie: v.fimSerie || undefined, cliente, modalidade: v.modalidade || '', status: ex?.status || 'confirmada',
            valor: vm, valorMensal: vm, valorSessao: R.precoReserva(v.inicio, v.fim, c), descontoPct: Number(v.descontoPct) || 0, excecoes: ex?.excecoes || [], excecoesInfo: ex?.excecoesInfo };
        } else {
          const pago = !!v.pago && valor > 0 ? true : !!v.pago;
          doc = { ...base, data: v.data, cliente, modalidade: v.modalidade || '', status: ['cancelada', 'noshow'].includes(ex?.status) ? ex.status : v.status, valor,
            sinal: Number(v.sinal) > 0 ? Number(v.sinal) : undefined, pago, forma: pago ? v.forma || 'pix' : undefined, pagoEm: pago ? v.pagoEm || today() : undefined };
        }
        const rec = await S.save('reservas', clean(doc));
        salvas.push(rec);
        if (['avulsa', 'torneio'].includes(t)) { if (rec.pago) await upsertLq(rec); else await removerLq(rec.id); }
      }
    });
    if (!ok) return false;
    toast(ex ? 'Reserva atualizada.' : todas ? `Bloqueio criado em ${salvas.length} quadras.` : t === 'bloqueio' ? 'Horário bloqueado.' : t === 'mensalista' ? 'Mensalista cadastrado.' : 'Reserva salva.');
    o._aoSalvar?.(salvas[0]);
    if (!ex && salvas[0] && t === 'avulsa' && salvas[0].cliente?.telefone) {
      setTimeout(() => abrirWhats({ titulo: 'Enviar confirmação ao cliente?', tel: salvas[0].cliente.telefone, texto: textoReserva(salvas[0]) }), 200);
    }
    return undefined;
  }
}

// ---------------------------------------------------------------- aba AGENDA
function lanes(blocks) {
  const items = blocks.map((b) => ({ b, i: hm(b.inicio), f: hm(b.fim), lane: 0, n: 1 })).sort((a, b) => a.i - b.i || a.f - b.f);
  let cluster = [], end = -1;
  const flush = () => { const n = Math.max(1, ...cluster.map((x) => x.lane + 1)); cluster.forEach((x) => { x.n = n; }); cluster = []; };
  for (const it of items) {
    if (cluster.length && it.i >= end) { flush(); end = -1; }
    const used = new Set(cluster.filter((x) => x.f > it.i).map((x) => x.lane));
    let l = 0; while (used.has(l)) l++;
    it.lane = l; cluster.push(it); end = Math.max(end, it.f);
  }
  flush();
  return items;
}
function evHTML(it, lim, qid, data) {
  const b = it.b;
  const r = b.tipo === 'aula' ? null : S.get('reservas', b.refId);
  const start = Math.max(it.i, lim.ab), endm = Math.min(it.f, lim.fe);
  const top = ((start - lim.ab) / 30) * QH + 1, h = ((endm - start) / 30) * QH - 2;
  const span = (endm - start) / 30;
  let pg = '';
  if (r && ['avulsa', 'torneio'].includes(r.tipo)) pg = r.pago ? pill('Pago', 'ok') : (Number(r.valor) > 0 ? pill('Pendente', 'warn') : '');
  else if (r && r.tipo === 'mensalista') { const l = lancM(r.id, monthKey(data)); pg = l?.status === 'pago' ? pill('Pago', 'ok') : l?.status === 'previsto' ? pill('Pendente', 'warn') : ''; }
  const w = 100 / it.n;
  const tip = `${b.titulo} · ${BLOCO_LABEL[b.tipo]} · ${b.inicio}–${b.fim}`;
  const cls = `ev ev-${b.tipo} qd-ev qd-s${Math.min(span, 3)}${b.status === 'pre' ? ' qd-pre' : ''}${b.status === 'noshow' ? ' qd-noshow' : ''}`;
  const inner = span <= 1 ? `<b>${esc(b.titulo)}</b><span class="qd-t">${esc(b.inicio)}</span>` : `<b>${esc(b.titulo)}</b><span class="qd-t">${esc(b.inicio)}–${esc(b.fim)}${b.status === 'pre' ? ' · pré-reserva' : ''}</span>${span >= 3 || (span >= 2 && it.n === 1) ? pg : ''}`;
  return `<button type="button" class="${cls}" style="top:${top}px;height:${h}px;left:calc(${it.lane * w}% + 2px);width:calc(${w}% - 4px)" data-act="ev" data-tipo="${esc(b.tipo)}" data-ref="${esc(b.refId)}" data-d="${esc(data)}" title="${esc(tip)}" aria-label="${esc(tip)}">${inner}</button>`;
}
function colHTML(qid, data, cxx, lim, c, sel, nowMin) {
  const blocks = R.blocosDoDia(qid, data, cxx);
  const n = Math.floor((lim.fe - lim.ab) / 30);
  const past = data < today() ? () => true : data === today() ? (m) => m + 30 <= nowMin : () => false;
  let slots = '';
  for (let i = 0; i < n; i++) {
    const m = lim.ab + i * 30;
    slots += `<button type="button" class="qd-slot${R.ehPico(mh(m), c) ? ' qd-pico' : ''}${(m + 30) % 60 === 0 ? ' qd-h' : ''}${past(m) ? ' qd-past' : ''}" data-act="slot" data-q="${esc(qid)}" data-d="${esc(data)}" data-i="${mh(m)}" aria-label="Reservar ${esc(qNome(qid))}, ${fmtDM(data)}, ${mh(m)}"></button>`;
  }
  const evs = lanes(blocks).filter((it) => it.f > lim.ab && it.i < lim.fe).map((it) => evHTML(it, lim, qid, data)).join('');
  const now = data === today() && nowMin >= lim.ab && nowMin < lim.fe ? `<i class="qd-now" style="top:${((nowMin - lim.ab) / 30) * QH}px" title="Agora"></i>` : '';
  return { html: `<div class="qd-col${sel ? ' qd-sel' : ''}" style="height:${n * QH}px">${slots}${evs}${now}</div>`, blocks };
}
function gridHTML(cols, week) {
  const c = cfg(), lim = limites(c), cxx = cx();
  const nowD = new Date(), nowMin = nowD.getHours() * 60 + nowD.getMinutes();
  const n = Math.floor((lim.fe - lim.ab) / 30);
  let gut = '';
  for (let i = 0; i < n; i++) {
    const m = lim.ab + i * 30;
    const pk = R.ehPico(mh(m), c) && (i === 0 || !R.ehPico(mh(m - 30), c));
    gut += `<div class="qd-gl">${m % 60 === 0 || i === 0 ? mh(m) : ''}${pk ? '<i class="qd-pk" title="Início do horário de pico"></i>' : ''}</div>`;
  }
  let heads = '', body = '';
  for (const col of cols) {
    const r = colHTML(col.qid, col.data, cxx, lim, c, col.sel, nowMin);
    col.count = r.blocks.length;
    heads += week
      ? `<button type="button" class="qd-hd${col.data === today() ? ' qd-hoje' : ''}" data-act="godia" data-d="${esc(col.data)}" title="Ver este dia"><b>${DIAS_CURTO[dow(col.data)]}</b><small>${fmtDM(col.data)}</small></button>`
      : `<div class="qd-hd${col.sel ? ' qd-sel' : ''}"><b>${esc(col.nome)}</b><small>${r.blocks.length ? `${r.blocks.length} ocupaç${r.blocks.length === 1 ? 'ão' : 'ões'}` : 'livre'}</small></div>`;
    body += r.html;
  }
  return `<div class="scroll-x"><div class="sched qd-grid ${week ? 'qd-sem' : 'qd-dia'}" style="--qd-n:${cols.length};--qh:${QH}px"><div class="qd-corner"></div>${heads}<div class="qd-gut">${gut}</div>${body}</div></div>`;
}
const legendaHTML = () => `<div class="qd-leg" aria-label="Legenda">
  <span><i class="qd-sw ev-aula"></i>Aula</span><span><i class="qd-sw ev-avulsa"></i>Avulsa</span><span><i class="qd-sw ev-mensalista"></i>Mensalista</span>
  <span><i class="qd-sw ev-torneio"></i>Torneio</span><span><i class="qd-sw ev-bloqueio"></i>Bloqueio</span><span><i class="qd-sw qd-pre ev-avulsa"></i>Pré-reserva</span>
  <span><i class="qd-sw qd-pico"></i>Horário de pico</span><span><i class="qd-nowsw"></i>Agora</span></div>`;

// resumo: horas ocupadas por quadra e receita prevista
function receitaPrevista(datas, qids, cxx) {
  let prev = 0, rec = 0;
  for (const d of datas) for (const q of qids) for (const b of R.blocosDoDia(q, d, cxx)) {
    const r = b.tipo === 'aula' || b.tipo === 'bloqueio' ? null : S.get('reservas', b.refId);
    if (!r) continue;
    if (r.tipo === 'mensalista') { const v = valorJogoMensalista(r, d); prev += v; const l = lancM(r.id, monthKey(d)); if (l?.status === 'pago') rec += v; }
    else if (geraReceita(r)) { prev += Number(r.valor) || 0; if (r.pago) rec += Number(r.valor) || 0; }
  }
  return { prev: round2(prev), rec: round2(rec) };
}
function resumoHTML(datas, qids, titulo) {
  const cxx = cx();
  const oc2 = ocupacaoPeriodo(datas, qids, cxx);
  const rv = receitaPrevista(datas, qids, cxx);
  const lin = qids.map((q) => {
    const a = oc2.porQuadra[q];
    return `<div class="qd-rq"><div class="row-between"><b>${esc(qNome(q))}</b><span class="small muted">${fmtH(horasAgg(ocupados(a)))} de ${fmtH(horasAgg(a.disp))}</span></div>${bar(ocupados(a), a.disp || 1)}<div class="tiny muted">${horasAgg(a.aula) ? `${fmtH(horasAgg(a.aula))} de aula · ` : ''}${horasAgg(a.aluguel) ? `${fmtH(horasAgg(a.aluguel))} de aluguel` : 'nenhum aluguel'}${a.bloqueio ? ` · ${fmtH(horasAgg(a.bloqueio))} bloqueadas` : ''}</div></div>`;
  }).join('');
  return `<div class="grid g-main" style="margin-top:16px"><section class="card"><header class="card-h"><h2>${esc(titulo)}</h2></header><div class="card-b stack-sm">${lin || '<p class="muted">Sem quadras.</p>'}</div></section>
    <div class="stack">${kpi({ label: 'Receita prevista de aluguel', value: money(rv.prev), sub: `${money(rv.rec)} já recebido · ${money(Math.max(0, rv.prev - rv.rec))} a receber`, kind: 'brand', icon: 'cash' })}
    <p class="small muted">Mensalistas entram pelo valor mensal dividido pelos jogos do mês. Aulas não geram receita de aluguel.</p></div></div>`;
}
function agendaHTML() {
  const c = cfg(), qs = c.quadras;
  const hoje = today();
  if (!ag.data) ag.data = hoje;
  if (!qs.some((q) => q.id === ag.q)) ag.q = qs[0].id;
  const week = ag.modo === 'semana';
  const ini = week ? weekStart(ag.data) : ag.data;
  const titulo = week ? `${fmtDM(ini)} a ${fmtDM(addDays(ini, 6))} · ${qNome(ag.q)}` : diaExtenso(ag.data) + (ag.data === hoje ? ' (hoje)' : '');
  const bar1 = `<div class="qd-bar"><div class="qd-nav"><button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="prev" aria-label="${week ? 'Semana anterior' : 'Dia anterior'}" title="${week ? 'Semana anterior' : 'Dia anterior'}">${icon('chevL', 18)}</button>
    <button type="button" class="btn btn-ghost qd-b36" data-act="hoje">Hoje</button>
    <button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="next" aria-label="${week ? 'Próxima semana' : 'Próximo dia'}" title="${week ? 'Próxima semana' : 'Próximo dia'}">${icon('chevR', 18)}</button>
    <input type="date" data-f="data" value="${esc(ag.data)}" aria-label="Escolher a data"></div>
    <div class="qd-title">${esc(titulo)}</div>
    <div class="qd-nav">${segmented([{ id: 'dia', label: 'Dia' }, { id: 'semana', label: 'Semana' }], ag.modo, 'modo')}
    ${week && qs.length > 1 ? `<select data-f="aq" aria-label="Quadra">${qs.map((q) => `<option value="${esc(q.id)}"${q.id === ag.q ? ' selected' : ''}>${esc(q.nome)}</option>`).join('')}</select>` : ''}</div></div>
    ${!week && qs.length > 1 ? `<div class="qd-mq chips" role="group" aria-label="Quadra">${qs.map((q) => `<button type="button" class="chip${q.id === ag.q ? ' on' : ''}" data-qsel="${esc(q.id)}">${esc(q.nome)}</button>`).join('')}</div>` : ''}`;
  let cols, datas, qids;
  if (week) {
    datas = Array.from({ length: 7 }, (_, i) => addDays(ini, i));
    cols = datas.map((d) => ({ qid: ag.q, data: d, sel: true }));
    qids = [ag.q];
  } else {
    datas = [ag.data];
    qids = qs.map((q) => q.id);
    cols = qs.map((q) => ({ qid: q.id, data: ag.data, nome: q.nome, sel: q.id === ag.q }));
  }
  const grade = gridHTML(cols, week);
  const vazio = cols.every((x) => !x.count) ? `<p class="muted small" style="margin:0 0 8px">Nenhuma aula ou reserva ${week ? 'nesta semana' : 'neste dia'}. Toque em um horário para reservar.</p>` : '';
  return `${bar1}${legendaHTML()}${vazio}<div class="card" style="overflow:hidden">${grade}</div>${resumoHTML(datas, qids, week ? 'Horas ocupadas na semana' : 'Horas ocupadas no dia')}`;
}

// ---------------------------------------------------------------- aba RESERVAS (lista)
function periodoPadrao() {
  if (!lf.de) { const h = today(); lf.de = `${monthKey(h)}-01`; lf.ate = `${monthKey(h)}-${pad2(daysInMonth(monthKey(h)))}`; }
}
function linhasLista() {
  periodoPadrao();
  const q = norm(lf.q);
  const rows = [];
  for (const r of S.all('reservas')) {
    const mens = r.tipo === 'mensalista';
    if (mens) { if ((r.inicioSerie || '0000') > lf.ate || (r.fimSerie && r.fimSerie < lf.de)) continue; }
    else if (!r.data || r.data < lf.de || r.data > lf.ate) continue;
    if (lf.quadra && r.quadraId !== lf.quadra) continue;
    if (lf.tipo && r.tipo !== lf.tipo) continue;
    const st = statusEfetivo(r);
    if (lf.status && st !== lf.status) continue;
    if (lf.pago) {
      if (!['avulsa', 'torneio'].includes(r.tipo) || !geraReceita(r)) continue;
      if ((lf.pago === 'sim') !== !!r.pago) continue;
    }
    if (q && !norm(`${r.cliente?.nome || ''} ${r.cliente?.telefone || ''} ${r.motivo || ''} ${r.obs || ''}`).includes(q)) continue;
    const sk = mens ? `${(r.inicioSerie && r.inicioSerie > lf.de ? r.inicioSerie : lf.de)} ${r.inicio}` : `${r.data} ${r.inicio}`;
    rows.push({ r, st, sk });
  }
  return rows.sort((a, b) => a.sk.localeCompare(b.sk));
}
function acoesLinha(r, st) {
  const mens = r.tipo === 'mensalista', ativo = !['cancelada', 'noshow'].includes(r.status);
  const ib = (act, ic, title) => `<button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="${act}" data-id="${esc(r.id)}" title="${esc(title)}" aria-label="${esc(title)}">${icon(ic, 16)}</button>`;
  const out = [];
  if (!mens && r.tipo !== 'bloqueio' && ativo) out.push(r.pago ? ib('l-desfazer', 'refresh', 'Desfazer pagamento') : `<button type="button" class="btn btn-soft btn-sm qd-b36" data-act="l-pagar" data-id="${esc(r.id)}">Dar baixa</button>`);
  if (r.cliente?.telefone && r.tipo !== 'bloqueio') out.push(ib('l-whats', 'whats', 'Mensagem de confirmação'));
  if (ativo) out.push(ib('l-editar', 'edit', 'Editar'));
  if (!mens && r.tipo !== 'bloqueio' && ativo) { out.push(ib('l-cancelar', 'x', 'Cancelar reserva')); if (r.data <= today()) out.push(ib('l-noshow', 'alert', 'Marcar como não veio')); }
  if (mens) out.push(ib('l-mens', 'cash', 'Ver cobrança mensal'));
  return `<div class="cell-actions">${out.join('')}</div>`;
}
function listaResultado() {
  const rows = linhasLista();
  const avs = rows.filter((x) => ['avulsa', 'torneio'].includes(x.r.tipo) && geraReceita(x.r));
  const tot = sum(avs, (x) => x.r.valor), rec = sum(avs.filter((x) => x.r.pago), (x) => x.r.valor);
  const horas = sum(avs, (x) => horasDe(x.r));
  const kp = `<div class="grid g4" style="margin-bottom:14px">${kpi({ label: 'Reservas no período', value: avs.length, sub: `${fmtH(horas)} de quadra`, icon: 'calendar' })}
    ${kpi({ label: 'Valor total', value: money(tot), kind: 'brand', icon: 'cash' })}${kpi({ label: 'Recebido', value: money(rec), kind: 'ok', icon: 'check' })}
    ${kpi({ label: 'A receber', value: money(tot - rec), kind: tot - rec > 0 ? 'warn' : '', icon: 'clock' })}</div>
    <p class="small muted" style="margin:-4px 0 12px">Os totais são das reservas avulsas e eventos. Mensalistas ficam na aba Mensalistas.</p>`;
  if (!rows.length) return kp + empty('Nenhuma reserva neste filtro', 'Mude o período ou os filtros, ou crie uma nova reserva.', btn('Nova reserva', { act: 'nova', kind: 'primary', ic: 'plus' }));
  const tr = rows.map(({ r, st }) => {
    const mens = r.tipo === 'mensalista';
    const quando = mens ? `Toda ${DIAS_CURTO[r.diaSemana]}` : `${DIAS_CURTO[dow(r.data)]}, ${fmtDM(r.data)}/${r.data.slice(2, 4)}`;
    const quem = r.tipo === 'bloqueio' ? `<span class="muted">${esc(r.motivo || 'Bloqueio')}</span>` : `<b>${esc(r.cliente?.nome || '—')}</b>${r.cliente?.telefone ? `<br><small class="muted">${esc(fmtPhone(r.cliente.telefone))}</small>` : ''}`;
    const val = mens ? `${money(r.valorMensal ?? r.valor)}<br><small class="muted">por mês</small>` : r.tipo === 'bloqueio' ? '—' : money(r.valor);
    return `<tr class="clickable" data-act="ver" data-id="${esc(r.id)}"><td class="nowrap"><b>${quando}</b><br><small class="muted">${esc(r.inicio)}–${esc(r.fim)}</small></td><td class="nowrap">${esc(qNome(r.quadraId))}</td><td class="nowrap">${quem}</td>
      <td>${pill(TIPO_LABEL[r.tipo] || r.tipo, mens ? 'info' : r.tipo === 'bloqueio' ? 'muted' : 'brand')}</td><td class="num">${val}</td>
      <td>${mens ? '<span class="muted small">cobrança mensal</span>' : pagoPill(r) || '—'}</td><td>${r.tipo === 'bloqueio' ? '—' : pill(STATUS_LABEL[st] || st, STATUS_KIND[st] || 'muted')}</td><td>${acoesLinha(r, st)}</td></tr>`;
  }).join('');
  return `${kp}<div class="card"><div class="scroll-x"><table class="tbl"><thead><tr><th>Data e horário</th><th>Quadra</th><th>Cliente</th><th>Tipo</th><th class="num">Valor</th><th>Pagamento</th><th>Situação</th><th></th></tr></thead><tbody>${tr}</tbody></table></div></div>`;
}
function listaHTML() {
  periodoPadrao();
  const qs = quadras();
  const sel = (key, opts, label) => `<select data-f="l-${key}" aria-label="${esc(label)}">${opts.map((o) => `<option value="${esc(o.v)}"${String(lf[key]) === String(o.v) ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
  return `<div class="toolbar">
    <div class="search qd-search">${icon('search', 16)}<input id="qd-q" type="search" placeholder="Buscar cliente" value="${esc(lf.q)}" aria-label="Buscar reserva"></div>
    <label class="row small muted" style="gap:6px">De <input type="date" data-f="l-de" value="${esc(lf.de)}" aria-label="Data inicial"></label>
    <label class="row small muted" style="gap:6px">até <input type="date" data-f="l-ate" value="${esc(lf.ate)}" aria-label="Data final"></label>
    <div class="chips"><button type="button" class="chip" data-lper="hoje">Hoje</button><button type="button" class="chip" data-lper="7">Próximos 7 dias</button><button type="button" class="chip" data-lper="mes">Este mês</button><button type="button" class="chip" data-lper="mesAnt">Mês passado</button></div></div>
    <div class="toolbar">${sel('quadra', [{ v: '', l: 'Todas as quadras' }, ...qs.map((q) => ({ v: q.id, l: q.nome }))], 'Quadra')}
    ${sel('tipo', [{ v: '', l: 'Todos os tipos' }, ...TIPOS.map((t) => ({ v: t.v, l: TIPO_LABEL[t.v] }))], 'Tipo')}
    ${sel('status', [{ v: '', l: 'Todas as situações' }, ...['confirmada', 'pre', 'concluida', 'cancelada', 'noshow'].map((s) => ({ v: s, l: STATUS_LABEL[s] }))], 'Situação')}
    ${sel('pago', [{ v: '', l: 'Pagas e pendentes' }, { v: 'sim', l: 'Só pagas' }, { v: 'nao', l: 'Só pendentes' }], 'Pagamento')}
    <span class="grow"></span>${btn('Exportar planilha', { act: 'csv', ic: 'download' })}</div>
    <div id="qd-res">${listaResultado()}</div>`;
}
function exportarReservas() {
  const rows = linhasLista();
  const cab = ['Data', 'Dia da semana', 'Início', 'Fim', 'Quadra', 'Tipo', 'Cliente', 'Telefone', 'Modalidade', 'Situação', 'Valor', 'Sinal', 'Pago', 'Forma', 'Pago em', 'Motivo / observações'];
  const linhas = rows.map(({ r, st }) => [
    r.tipo === 'mensalista' ? `desde ${fmtDate(r.inicioSerie)}` : fmtDate(r.data), r.tipo === 'mensalista' ? DIAS[r.diaSemana] : DIAS[dow(r.data)], r.inicio, r.fim, qNome(r.quadraId), TIPO_LABEL[r.tipo] || r.tipo,
    r.cliente?.nome || '', r.cliente?.telefone || '', r.modalidade || '', STATUS_LABEL[st] || st, String(r.tipo === 'mensalista' ? (r.valorMensal ?? r.valor ?? '') : r.valor ?? '').replace('.', ','),
    String(r.sinal ?? '').replace('.', ','), r.tipo === 'bloqueio' || r.tipo === 'mensalista' ? '' : r.pago ? 'Sim' : 'Não', r.forma ? R.formaLabel(r.forma) : '', r.pagoEm ? fmtDate(r.pagoEm) : '', [r.motivo, r.obs].filter(Boolean).join(' | '),
  ]);
  exportCSV(`reservas-${lf.de}-a-${lf.ate}.csv`, [cab, ...linhas]);
}

// ---------------------------------------------------------------- aba MENSALISTAS
function mensalistasHTML() {
  const hoje = today();
  if (!mz.mes) mz.mes = monthKey(hoje);
  const ym = mz.mes;
  const lista = mensalistasDoMes(ym).sort((a, b) => (a.cliente?.nome || '').localeCompare(b.cliente?.nome || '', 'pt-BR'));
  const sts = lista.map((r) => ({ r, st: statusMesMensal(r, ym, hoje) }));
  const totalMes = sum(sts, (x) => x.st.l && x.st.l.status !== 'cancelado' ? x.st.l.valor : 0);
  const recebido = sum(sts.filter((x) => x.st.k === 'pago'), (x) => x.st.l.valor);
  const semCobr = sts.filter((x) => x.st.k === 'semcobranca').length;
  const venc = mz.venc || cfg().reservaVencimentoDia || 7;
  const bar1 = `<div class="qd-bar"><div class="qd-nav"><button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="m-prev" aria-label="Mês anterior" title="Mês anterior">${icon('chevL', 18)}</button>
    <div class="qd-title" style="min-width:150px;text-align:center">${esc(cap(fmtMonth(ym)))}</div>
    <button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="m-next" aria-label="Próximo mês" title="Próximo mês">${icon('chevR', 18)}</button>
    <button type="button" class="btn btn-ghost qd-b36" data-act="m-hoje">Mês atual</button></div>
    <div class="qd-nav"><label class="row small muted" style="gap:6px">Vence no dia <input type="number" min="1" max="28" data-f="m-venc" value="${esc(venc)}" style="width:70px" aria-label="Dia do vencimento"></label>
    ${btn('Nova mensalista', { act: 'nova-mens', ic: 'plus' })}${btn('Gerar cobrança do mês', { act: 'gerar', kind: 'primary', ic: 'receipt' })}</div></div>`;
  const kp = `<div class="grid g4" style="margin-bottom:14px">${kpi({ label: 'Mensalistas no mês', value: lista.length, icon: 'users' })}
    ${kpi({ label: 'Valor cobrado no mês', value: money(totalMes), kind: 'brand', icon: 'cash' })}${kpi({ label: 'Recebido', value: money(recebido), kind: 'ok', icon: 'check' })}
    ${kpi({ label: 'Sem cobrança gerada', value: semCobr, kind: semCobr ? 'warn' : '', sub: semCobr ? 'use "Gerar cobrança do mês"' : 'tudo em dia', icon: 'alert' })}</div>`;
  if (!lista.length) return bar1 + kp + empty('Nenhuma mensalista neste mês', 'Cadastre um horário fixo para cobrar todo mês e reservar a quadra automaticamente.', btn('Nova mensalista', { act: 'nova-mens', kind: 'primary', ic: 'plus' }));
  const tr = sts.map(({ r, st }) => {
    const pj = proximoJogo(r, hoje);
    const futura = (r.inicioSerie || '') > hoje;
    const ib = (act, ic, title) => `<button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="${act}" data-id="${esc(r.id)}" title="${esc(title)}" aria-label="${esc(title)}">${icon(ic, 16)}</button>`;
    const acoes = [];
    if (st.k === 'pago') acoes.push(ib('m-desfazer', 'refresh', 'Desfazer pagamento'));
    else if (st.l && st.l.status === 'previsto') acoes.push(`<button type="button" class="btn btn-soft btn-sm qd-b36" data-act="m-pagar" data-id="${esc(r.id)}">Dar baixa</button>`);
    if (st.l && st.l.status !== 'cancelado') acoes.push(ib('m-cobrar', 'whats', 'Cobrar pelo WhatsApp'));
    if (!st.l && st.calc.valor > 0) acoes.push(`<button type="button" class="btn btn-ghost btn-sm qd-b36" data-act="m-gerar1" data-id="${esc(r.id)}">Gerar cobrança</button>`);
    return `<tr class="clickable" data-act="ver" data-id="${esc(r.id)}"><td><div class="who"><div><b>${esc(r.cliente?.nome || '—')}</b>${r.cliente?.telefone ? `<small>${esc(fmtPhone(r.cliente.telefone))}</small>` : ''}</div></div></td>
      <td>${esc(qNome(r.quadraId))}</td><td class="nowrap">${DIAS[r.diaSemana]}<br><small class="muted">${esc(r.inicio)}–${esc(r.fim)}</small></td>
      <td class="num">${money(r.valorMensal ?? r.valor)}${st.calc.cobrados !== st.calc.regulares && st.calc.valor ? `<br><small class="muted">no mês: ${money(st.calc.valor)}</small>` : ''}</td>
      <td class="nowrap">${futura ? `${pill('Começa em ' + fmtDM(r.inicioSerie), 'info')}` : pj ? fmtDate(pj) : '<span class="muted">—</span>'}${r.fimSerie ? `<br><small class="muted">até ${fmtDM(r.fimSerie)}</small>` : ''}</td>
      <td>${pill(st.label, st.kind)}${st.l ? `<br><small class="muted">${st.k === 'pago' ? `pago em ${fmtDM(st.l.pagoEm)}` : `vence ${fmtDM(st.l.vencimento)}`} · ${money(st.l.valor)}</small>` : ''}</td>
      <td><div class="cell-actions">${acoes.join('')}</div></td></tr>`;
  }).join('');
  return `${bar1}${kp}<div class="card"><div class="scroll-x"><table class="tbl"><thead><tr><th>Cliente</th><th>Quadra</th><th>Dia e horário</th><th class="num">Valor mensal</th><th>Próximo jogo</th><th>Situação do mês</th><th></th></tr></thead><tbody>${tr}</tbody></table></div></div>
    <p class="small muted" style="margin-top:10px">O valor é fixo por mês. Jogos marcados como "dia sem jogo" com desconto reduzem a cobrança proporcionalmente; séries que começam ou terminam no meio do mês são cobradas pelos jogos do período.</p>`;
}

// ---------------------------------------------------------------- aba OCUPAÇÃO
function chartHTML(dias) {
  const W = 640, H = 210, pl = 36, pb = 26, pt = 10, pr = 6;
  const iw = W - pl - pr, ih = H - pt - pb, n = dias.length, bw = iw / n;
  const maxP = Math.max(0, ...dias.map((d) => (d.disp ? ((d.aula + d.aluguel + d.bloqueio) / d.disp) * 100 : 0)));
  const ymax = Math.min(100, Math.max(25, Math.ceil(maxP / 25) * 25));
  const cores = [['aula', 'var(--brand)', 'Aula'], ['aluguel', 'var(--info)', 'Aluguel'], ['bloqueio', 'var(--muted)', 'Bloqueio']];
  const grid = [0, ymax / 2, ymax].map((p) => { const y = pt + ih - (p / ymax) * ih; return `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" style="stroke:var(--line)"/><text x="${pl - 6}" y="${y + 3}" text-anchor="end" style="fill:var(--muted);font-size:10px">${Math.round(p)}%</text>`; }).join('');
  const bars = dias.map((d, i) => {
    const x = pl + i * bw + bw * 0.14, w = bw * 0.72;
    let y = pt + ih, segs = '';
    for (const [k, cor] of cores) { const h = d.disp ? ((d[k] / d.disp) * 100 / ymax) * ih : 0; if (h > 0) { y -= h; segs += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" style="fill:${cor}"/>`; } }
    const oc2 = d.disp ? Math.round(((d.aula + d.aluguel + d.bloqueio) / d.disp) * 100) : 0;
    const step = n > 16 ? 3 : n > 8 ? 2 : 1;
    const lab = i % step === 0 ? `<text x="${(x + w / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" style="fill:var(--muted);font-size:10px">${esc(d.label)}</text>` : '';
    return `<g><title>${esc(d.titulo)}: ${oc2}% ocupado (${fmtH(horasAgg(d.aula))} aula, ${fmtH(horasAgg(d.aluguel))} aluguel, ${fmtH(horasAgg(d.bloqueio))} bloqueio)</title><rect x="${(pl + i * bw).toFixed(1)}" y="${pt}" width="${bw.toFixed(1)}" height="${ih}" style="fill:transparent"/>${segs}${lab}</g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Ocupação por dia, em porcentagem das horas disponíveis" style="max-width:100%;height:auto">${grid}${bars}</svg>
    <div class="qd-leg">${cores.map(([, cor, l]) => `<span><i class="qd-sw" style="background:${cor}"></i>${l}</span>`).join('')}</div>`;
}
const pctTxt = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
function ocupacaoHTML() {
  const hoje = today();
  if (!oc.ref) oc.ref = hoje;
  const qs = quadras();
  const week = oc.periodo === 'semana';
  const ym = monthKey(oc.ref);
  let datas;
  if (week) { const ini = weekStart(oc.ref); datas = Array.from({ length: 7 }, (_, i) => addDays(ini, i)); }
  else datas = Array.from({ length: daysInMonth(ym) }, (_, i) => `${ym}-${pad2(i + 1)}`);
  const cxx = cx();
  const res = ocupacaoPeriodo(datas, qs.map((q) => q.id), cxx);
  const T = res.total;
  const titulo = week ? `${fmtDM(datas[0])} a ${fmtDM(datas[6])}/${datas[6].slice(0, 4)}` : cap(fmtMonth(ym));
  const bar1 = `<div class="qd-bar"><div class="qd-nav"><button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="o-prev" aria-label="Período anterior" title="Período anterior">${icon('chevL', 18)}</button><div class="qd-title" style="min-width:150px;text-align:center">${esc(titulo)}</div>
    <button type="button" class="btn btn-ghost btn-icon qd-b36" data-act="o-next" aria-label="Próximo período" title="Próximo período">${icon('chevR', 18)}</button><button type="button" class="btn btn-ghost qd-b36" data-act="o-hoje">Hoje</button></div>
    ${segmented([{ id: 'semana', label: 'Semana' }, { id: 'mes', label: 'Mês' }], oc.periodo, 'per')}</div>`;
  // receita de aluguel do mês
  const lanc = S.all('lancamentos').filter((l) => l.tipo === 'receita' && l.origem === 'quadra');
  const recebido = sum(lanc.filter((l) => l.status === 'pago' && l.pagoEm && monthKey(l.pagoEm) === ym), (l) => l.valor);
  const prevL = sum(lanc.filter((l) => l.status === 'previsto' && l.vencimento && monthKey(l.vencimento) === ym), (l) => l.valor);
  const avulsasPend = S.all('reservas').filter((r) => geraReceita(r) && !r.pago && r.data && monthKey(r.data) === ym && Number(r.valor) > 0);
  const aReceber = round2(prevL + sum(avulsasPend, (r) => (Number(r.valor) || 0) - (Number(r.sinal) || 0)));
  const atraso = sum(lanc.filter((l) => l.status === 'previsto' && l.vencimento && l.vencimento < hoje), (l) => l.valor);
  const kp = `<div class="grid g4" style="margin-bottom:14px">${kpi({ label: 'Ocupação geral', value: pctTxt(ocupados(T), T.disp), sub: `${fmtH(horasAgg(ocupados(T)))} de ${fmtH(horasAgg(T.disp))}`, kind: 'brand', icon: 'grid' })}
    ${kpi({ label: 'Horas de aluguel', value: fmtH(horasAgg(T.aluguel)), sub: `${fmtH(horasAgg(T.aula))} são de aula`, kind: 'info', icon: 'clock' })}
    ${kpi({ label: `Aluguel recebido em ${MESES[Number(ym.slice(5)) - 1]}`, value: money(recebido), kind: 'ok', icon: 'cash' })}
    ${kpi({ label: 'Aluguel a receber', value: money(aReceber), sub: atraso > 0 ? `${money(atraso)} vencido(s)` : 'nada vencido', kind: aReceber > 0 ? 'warn' : '', icon: 'receipt' })}</div>`;
  const linhas = qs.map((q) => {
    const a = res.porQuadra[q.id];
    return `<tr><td><b>${esc(q.nome)}</b></td><td class="num">${fmtH(horasAgg(a.disp))}</td><td class="num">${fmtH(horasAgg(a.aula))}</td><td class="num">${fmtH(horasAgg(a.aluguel))}</td><td class="num">${fmtH(horasAgg(a.bloqueio))}</td>
      <td style="min-width:140px"><div class="row" style="gap:8px;flex-wrap:nowrap">${bar(ocupados(a), a.disp || 1)}<b class="num">${pctTxt(ocupados(a), a.disp)}</b></div></td>
      <td class="num">${pctTxt(a.pico.ocup, a.pico.disp)}</td><td class="num">${pctTxt(a.normal.ocup, a.normal.disp)}</td></tr>`;
  }).join('');
  const tabela = `<div class="scroll-x"><table class="tbl"><thead><tr><th>Quadra</th><th class="num">Disponível</th><th class="num">Aulas</th><th class="num">Aluguel</th><th class="num">Bloqueio</th><th>Ocupação</th><th class="num">Pico</th><th class="num">Normal</th></tr></thead><tbody>${linhas}
    <tr><td><b>Total</b></td><td class="num">${fmtH(horasAgg(T.disp))}</td><td class="num">${fmtH(horasAgg(T.aula))}</td><td class="num">${fmtH(horasAgg(T.aluguel))}</td><td class="num">${fmtH(horasAgg(T.bloqueio))}</td><td><b>${pctTxt(ocupados(T), T.disp)}</b></td><td class="num"><b>${pctTxt(T.pico.ocup, T.pico.disp)}</b></td><td class="num"><b>${pctTxt(T.normal.ocup, T.normal.disp)}</b></td></tr></tbody></table></div>
    <p class="small muted" style="margin:8px 16px 0">Aulas, mensalistas, avulsas e bloqueios contam como horário ocupado; aula e aluguel aparecem separados. Pico: ${esc(cfg().picoInicio)} às ${esc(cfg().picoFim)}.</p>`;
  const dias = res.porDia.map((d) => ({ ...d.agg, label: week ? DIAS_CURTO[dow(d.data)] : String(Number(d.data.slice(8))), titulo: `${DIAS_CURTO[dow(d.data)]} ${fmtDM(d.data)}` }));
  // horários mais vazios
  const oci = horariosOciosos(cxx);
  const cards = ORDEM_SEMANA.map((w) => {
    const top = (oci[w] || []).filter((x) => x.livre > 0).slice(0, 5);
    if (!top.length) return `<div class="card"><div class="card-b"><h3>${DIAS[w]}</h3><p class="muted small">Sem dados.</p></div></div>`;
    return `<div class="card"><div class="card-b stack-sm"><div class="row-between"><h3>${DIAS[w]}</h3><button type="button" class="btn btn-link btn-sm" data-act="promo" data-w="${w}" title="Copiar texto de divulgação">${icon('copy', 14)}<span>Copiar divulgação</span></button></div>
      ${top.map((x) => `<div class="qd-oci"><div class="row-between"><b>${x.ini}–${x.fim}</b><span class="small ${x.livre >= 0.8 ? 'warn-t' : 'muted'}">${Math.round(x.livre * 100)}% livre</span></div>${bar(x.livre * 100, 100, 'warn')}<div class="tiny muted">Oferecer promoção neste horário${x.pico ? ' (pico)' : ''}</div></div>`).join('')}</div></div>`;
  }).join('');
  return `${bar1}${kp}<div class="stack">
    ${section('Ocupação por quadra', tabela, '', 'card-flush')}
    ${section('Ocupação por dia', chartHTML(dias))}
    <section><div class="row-between" style="margin-bottom:10px"><div><h2>Horários mais vazios</h2><p class="muted small">Com base nas últimas 8 semanas (todas as quadras). Ótimos para oferecer promoção.</p></div></div><div class="grid g3 qd-g3">${cards}</div></section></div>`;
}
function textoPromo(w) {
  const c = cfg();
  const top = (horariosOciosos(cx())[w] || []).filter((x) => x.livre > 0).slice(0, 3).sort((a, b) => a.ini.localeCompare(b.ini));
  if (!top.length) return '';
  const l = top.map((x) => `${x.ini} às ${x.fim}`).join(', ');
  return `Promoção na ${c.arena}! Toda ${diaPlural(w)}, horários livres com preço especial: ${l}. Reserve sua quadra pelo WhatsApp${c.whatsapp ? ` ${fmtPhone(c.whatsapp)}` : ''}.`;
}

// ---------------------------------------------------------------- aberturas
nav.register('novaReserva', (o = {}) => abrirForm(o || {}));
nav.register('reserva', (id, o = {}) => abrirDetalhe(id, o || {}));

// ---------------------------------------------------------------- tela
const hojeMais = (n) => addDays(today(), n);
function tabsDaTela() {
  const hoje = today();
  const pend = badgeN();
  return [{ id: 'agenda', label: 'Agenda' }, { id: 'lista', label: 'Reservas', badge: pend || '' }, { id: 'mensalistas', label: 'Mensalistas' }, { id: 'ocupacao', label: 'Ocupação' }].map((t) => ({ ...t, hoje }));
}
function badgeN() {
  try {
    const h = today();
    return S.all('reservas').filter((r) => r.data === h && geraReceita(r) && !r.pago && Number(r.valor) > 0).length;
  } catch { return 0; }
}
function conteudo() {
  if (tab === 'lista') return listaHTML();
  if (tab === 'mensalistas') return mensalistasHTML();
  if (tab === 'ocupacao') return ocupacaoHTML();
  return agendaHTML();
}

function bind(root) {
  const redraw = () => view.render(root);
  const novaCom = (o) => nav.open('novaReserva', o);
  on(root, 'click', '[data-tab]', (e, el) => { tab = el.dataset.tab; redraw(); });
  on(root, 'click', '[data-act="cfg"]', () => nav.go('config'));
  on(root, 'click', '[data-act="nova"]', () => novaCom(tab === 'agenda' ? { data: ag.data || today(), quadraId: ag.q || undefined } : {}));
  on(root, 'click', '[data-act="bloquear"]', () => novaCom({ tipo: 'bloqueio', data: ag.data || today(), quadraId: ag.q || undefined }));
  on(root, 'click', '[data-act="nova-mens"]', () => novaCom({ tipo: 'mensalista' }));
  // agenda
  on(root, 'click', '[data-act="prev"]', () => { ag.data = addDays(ag.data || today(), ag.modo === 'semana' ? -7 : -1); redraw(); });
  on(root, 'click', '[data-act="next"]', () => { ag.data = addDays(ag.data || today(), ag.modo === 'semana' ? 7 : 1); redraw(); });
  on(root, 'click', '[data-act="hoje"]', () => { ag.data = today(); redraw(); });
  on(root, 'click', '[data-modo]', (e, el) => { ag.modo = el.dataset.modo; redraw(); });
  on(root, 'click', '[data-qsel]', (e, el) => { ag.q = el.dataset.qsel; redraw(); });
  on(root, 'click', '[data-act="godia"]', (e, el) => { ag.data = el.dataset.d; ag.modo = 'dia'; redraw(); });
  on(root, 'click', '[data-act="slot"]', (e, el) => novaCom({ quadraId: el.dataset.q, data: el.dataset.d, inicio: el.dataset.i }));
  on(root, 'click', '[data-act="ev"]', (e, el) => {
    if (el.dataset.tipo === 'aula') abrirAula(el.dataset.ref, el.dataset.d);
    else nav.open('reserva', el.dataset.ref, { data: el.dataset.d });
  });
  // filtros e campos
  on(root, 'change', '[data-f]', (e, el) => {
    const f = el.dataset.f, v = el.value;
    if (f === 'data') ag.data = v || today();
    else if (f === 'aq') ag.q = v;
    else if (f.startsWith('l-')) lf[f.slice(2)] = v;
    else if (f === 'm-venc') mz.venc = Math.min(28, Math.max(1, Number(v) || 7));
    redraw();
  });
  on(root, 'click', '[data-lper]', (e, el) => {
    const h = today(), k = el.dataset.lper;
    if (k === 'hoje') { lf.de = h; lf.ate = h; }
    else if (k === '7') { lf.de = h; lf.ate = addDays(h, 7); }
    else if (k === 'mes') { lf.de = `${monthKey(h)}-01`; lf.ate = `${monthKey(h)}-${pad2(daysInMonth(monthKey(h)))}`; }
    else { const m = addMonths(monthKey(h), -1); lf.de = `${m}-01`; lf.ate = `${m}-${pad2(daysInMonth(m))}`; }
    redraw();
  });
  root.addEventListener('input', debounce((e) => {
    if (e.target.id === 'qd-q') { lf.q = e.target.value; const res = root.querySelector('#qd-res'); if (res) res.innerHTML = listaResultado(); }
  }, 120));
  on(root, 'click', '[data-act="csv"]', exportarReservas);
  // lista: ações rápidas
  on(root, 'click', '[data-act="ver"]', (e, el) => { if (e.target.closest('button,a,input,select')) return; nav.open('reserva', el.dataset.id); });
  const rr = (el) => S.get('reservas', el.dataset.id);
  on(root, 'click', '[data-act="l-pagar"]', (e, el) => {
    const r = rr(el); if (!r) return;
    abrirPagamento({ titulo: 'Dar baixa na reserva', subtitulo: `${r.cliente?.nome || ''} · ${money(r.valor)}`, forma: r.forma || 'pix', onConfirm: async (f, d) => { await pagarReserva(r, f, d); toast('Pagamento registrado.'); } });
  });
  on(root, 'click', '[data-act="l-desfazer"]', async (e, el) => {
    const r = rr(el); if (!r) return;
    if (await confirmBox({ title: 'Desfazer pagamento', message: 'A reserva volta para "pendente" e o lançamento de receita é removido do financeiro.', confirmLabel: 'Desfazer', danger: true }) && await tentar(() => desfazerPagamento(r))) toast('Pagamento desfeito.');
  });
  on(root, 'click', '[data-act="l-editar"]', (e, el) => novaCom({ reservaId: el.dataset.id }));
  on(root, 'click', '[data-act="l-cancelar"]', (e, el) => abrirCancelar(el.dataset.id, 'cancelar'));
  on(root, 'click', '[data-act="l-noshow"]', (e, el) => abrirCancelar(el.dataset.id, 'noshow'));
  on(root, 'click', '[data-act="l-whats"]', (e, el) => { const r = rr(el); if (r) abrirWhats({ titulo: 'Confirmação para o cliente', tel: r.cliente?.telefone, texto: textoReserva(r) }); });
  on(root, 'click', '[data-act="l-mens"]', (e, el) => { const r = rr(el); tab = 'mensalistas'; mz.mes = monthKey(today()); redraw(); void r; });
  // mensalistas
  on(root, 'click', '[data-act="m-prev"]', () => { mz.mes = addMonths(mz.mes || monthKey(today()), -1); redraw(); });
  on(root, 'click', '[data-act="m-next"]', () => { mz.mes = addMonths(mz.mes || monthKey(today()), 1); redraw(); });
  on(root, 'click', '[data-act="m-hoje"]', () => { mz.mes = monthKey(today()); redraw(); });
  on(root, 'click', '[data-act="gerar"]', async () => {
    const ym = mz.mes || monthKey(today());
    let r;
    if (!(await tentar(async () => { r = await gerarCobrancas(ym); }))) return;
    const partes = [];
    if (r.criadas) partes.push(`${r.criadas} cobrança${r.criadas > 1 ? 's criadas' : ' criada'} (${money(r.total)})`);
    if (r.atualizadas) partes.push(`${r.atualizadas} atualizada${r.atualizadas > 1 ? 's' : ''}`);
    if (r.existentes) partes.push(`${r.existentes} já existia${r.existentes > 1 ? 'm' : ''}`);
    toast(partes.length ? `${cap(fmtMonth(ym))}: ${partes.join(', ')}.` : 'Nenhuma mensalista com jogos neste mês.', partes.length ? 'ok' : 'warn');
  });
  on(root, 'click', '[data-act="m-gerar1"]', async (e, el) => {
    const ym = mz.mes || monthKey(today());
    if (await tentar(() => gerarCobrancas(ym, el.dataset.id))) toast('Cobrança gerada.');
  });
  on(root, 'click', '[data-act="m-pagar"]', (e, el) => {
    const r = rr(el); const ym = mz.mes || monthKey(today()); const l = r && lancM(r.id, ym); if (!l) return;
    abrirPagamento({ titulo: 'Dar baixa na mensalidade', subtitulo: `${r.cliente?.nome || ''} · ${fmtMonth(ym)} · ${money(l.valor)}`, onConfirm: async (f, d) => { await S.save('lancamentos', { ...S.get('lancamentos', l.id), status: 'pago', pagoEm: d, forma: f }); toast('Pagamento registrado.'); } });
  });
  on(root, 'click', '[data-act="m-desfazer"]', async (e, el) => {
    const r = rr(el); const ym = mz.mes || monthKey(today()); const l = r && lancM(r.id, ym); if (!l) return;
    if (!(await confirmBox({ title: 'Desfazer pagamento', message: 'A cobrança do mês volta para "a vencer".', confirmLabel: 'Desfazer', danger: true }))) return;
    const { pagoEm, forma, ...rest } = l;
    if (await tentar(() => S.save('lancamentos', { ...rest, status: 'previsto' }))) toast('Pagamento desfeito.');
  });
  on(root, 'click', '[data-act="m-cobrar"]', (e, el) => { const r = rr(el); if (r) abrirWhats({ titulo: 'Cobrança da mensalista', tel: r.cliente?.telefone, texto: textoCobrancaMensal(r, mz.mes || monthKey(today())) }); });
  // ocupação
  on(root, 'click', '[data-act="o-prev"]', () => { oc.ref = oc.periodo === 'semana' ? addDays(oc.ref || today(), -7) : `${addMonths(monthKey(oc.ref || today()), -1)}-01`; redraw(); });
  on(root, 'click', '[data-act="o-next"]', () => { oc.ref = oc.periodo === 'semana' ? addDays(oc.ref || today(), 7) : `${addMonths(monthKey(oc.ref || today()), 1)}-01`; redraw(); });
  on(root, 'click', '[data-act="o-hoje"]', () => { oc.ref = today(); redraw(); });
  on(root, 'click', '[data-per]', (e, el) => { oc.periodo = el.dataset.per; redraw(); });
  on(root, 'click', '[data-act="promo"]', (e, el) => { const t = textoPromo(Number(el.dataset.w)); if (t) copyText(t, 'Texto de divulgação copiado'); });
}

export const view = {
  id: 'quadras', label: 'Quadras', icon: 'grid', group: 'Quadras e eventos',
  badge: () => badgeN(),
  render(root) {
    const np = nav.params;
    if (np.tab) { tab = np.tab; delete np.tab; }
    if (np.data) { ag.data = np.data; ag.modo = np.modo || 'dia'; delete np.data; }
    if (np.quadraId) { ag.q = np.quadraId; delete np.quadraId; }
    const qs = quadras();
    if (!qs.length) {
      root.innerHTML = pageHead('Quadras', 'Agenda, aluguel, mensalistas e ocupação') + `<div class="card">${empty('Nenhuma quadra cadastrada', 'Cadastre as quadras da arena (nome e modalidades) nas configurações para usar a agenda e as reservas.', btn('Ir para Configurações', { act: 'cfg', kind: 'primary', ic: 'gear' }))}</div>`;
    } else {
      root.innerHTML = pageHead('Quadras', 'Agenda, aluguel, mensalistas e ocupação',
        `${btn('Bloquear horário', { act: 'bloquear', ic: 'lock' })}${btn('Nova reserva', { act: 'nova', kind: 'primary', ic: 'plus' })}`)
        + tabsHTML(tabsDaTela(), tab) + conteudo();
    }
    if (bound.has(root)) return;
    bound.add(root);
    bind(root);
  },
};

// ---------------------------------------------------------------- estilos
export const css = `
.qd-hide { display: none !important; }
.qd-search { flex: 1 1 240px; max-width: 420px; }
.qd-search input { min-width: 0; }
.tbl td small { white-space: nowrap; }
.tbl td, .tbl th { padding-left: 12px; padding-right: 12px; }
.qd-bar { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-bottom: 12px; }
.qd-nav { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.qd-nav input[type=date] { width: auto; }
.qd-nav select { width: auto; }
.qd-b36 { min-height: 38px; min-width: 38px; }
.qd-title { font: 600 20px var(--f-display); letter-spacing: .01em; }
.qd-leg { display: flex; gap: 6px 14px; flex-wrap: wrap; font-size: 12.5px; color: var(--muted); margin: 0 0 10px; align-items: center; }
.qd-leg span { display: inline-flex; align-items: center; gap: 5px; }
.qd-sw { display: inline-block; width: 14px; height: 14px; border-radius: 4px; border: 1px solid var(--line-2); border-left-width: 3px; }
.qd-sw.qd-pico { background: color-mix(in srgb, var(--sun) 22%, var(--surface)); border-left-width: 1px; }
.qd-nowsw { display: inline-block; width: 16px; height: 0; border-top: 2px solid var(--danger); }
.qd-grid { display: grid; grid-template-columns: 54px repeat(var(--qd-n), minmax(var(--qd-min, 130px), 1fr)); min-width: calc(54px + var(--qd-n) * var(--qd-min, 130px)); border: 0; border-radius: 0; }
.qd-sem { --qd-min: 98px; }
.qd-corner { background: var(--surface-2); border-bottom: 1px solid var(--line); }
.qd-hd { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 8px 4px; background: var(--surface-2); border: 0; border-bottom: 1px solid var(--line); border-left: 1px solid var(--line); font: inherit; color: var(--ink); min-height: 46px; }
button.qd-hd { cursor: pointer; }
button.qd-hd:hover { background: var(--brand-soft); }
.qd-hd b { font-weight: 600; } .qd-hd small { color: var(--muted); font-size: 12px; }
.qd-hd.qd-hoje { background: var(--brand-soft); color: var(--brand-2); }
:root[data-theme="dark"] .qd-hd.qd-hoje { color: var(--brand); }
.qd-gut { background: var(--surface); }
.qd-gl { height: var(--qh); font-size: 11.5px; color: var(--muted); text-align: right; padding: 2px 6px 0 0; position: relative; font-variant-numeric: tabular-nums; }
.qd-pk { position: absolute; left: 4px; top: 6px; width: 6px; height: 6px; border-radius: 50%; background: var(--sun); }
.qd-col { position: relative; border-left: 1px solid var(--line); min-width: 0; }
.qd-slot { display: block; width: 100%; height: var(--qh); border: 0; border-bottom: 1px dashed var(--line); background: transparent; cursor: pointer; padding: 0; position: relative; }
.qd-slot.qd-h { border-bottom: 1px solid var(--line-2); }
.qd-slot.qd-pico { background: color-mix(in srgb, var(--sun) 9%, transparent); }
.qd-slot.qd-past { background-image: repeating-linear-gradient(135deg, transparent 0 7px, color-mix(in srgb, var(--muted) 6%, transparent) 7px 8px); }
.qd-slot:hover { background: var(--brand-soft); }
.qd-slot:hover::after { content: '+'; position: absolute; inset: 0; display: grid; place-items: center; color: var(--brand); font-weight: 600; font-size: 18px; }
.qd-ev { position: absolute; border-top: 0; border-right: 0; border-bottom: 0; text-align: left; font-family: inherit; color: var(--ink); display: flex; flex-direction: column; gap: 1px; padding: 3px 6px; z-index: 1; min-width: 0; overflow: hidden; }
.qd-ev b, .qd-ev .qd-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
.qd-ev .qd-t { font-size: 11.5px; color: var(--ink-2); }
.qd-ev .pill { align-self: flex-start; font-size: 11px; padding: 0 7px; margin-top: 1px; }
.qd-ev.qd-s1 { flex-direction: row; align-items: center; gap: 6px; padding: 1px 6px; }
.qd-ev.qd-s1 .qd-t { flex: none; }
.qd-ev:hover { filter: brightness(.97); box-shadow: 0 1px 4px rgba(0,0,0,.18); }
.qd-pre { background-image: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, currentColor 9%, transparent) 6px 12px); }
.qd-noshow { opacity: .7; }
.qd-now { position: absolute; left: 0; right: 0; border-top: 2px solid var(--danger); z-index: 2; pointer-events: none; }
.qd-now::before { content: ''; position: absolute; left: -4px; top: -5px; width: 8px; height: 8px; border-radius: 50%; background: var(--danger); }
.qd-mq { display: none; margin-bottom: 10px; }
.qd-rq { display: flex; flex-direction: column; gap: 3px; }
.qd-oci { display: flex; flex-direction: column; gap: 3px; padding-bottom: 6px; border-bottom: 1px solid var(--line); }
.qd-oci:last-child { border-bottom: 0; padding-bottom: 0; }
.qd-conta .alert { margin: 0; }
.qd-form .field-check { align-self: end; padding-bottom: 8px; }
.qd-acts .btn { min-height: 38px; }
.cell-actions .btn-icon { min-width: 36px; min-height: 36px; }
@media (max-width: 720px) {
  .qd-dia { grid-template-columns: 48px minmax(0, 1fr) !important; min-width: 0 !important; }
  .qd-dia .qd-hd:not(.qd-sel), .qd-dia .qd-col:not(.qd-sel) { display: none; }
  .qd-mq { display: flex; }
  .qd-g3 { grid-template-columns: minmax(0, 1fr); }
  .qd-title { font-size: 18px; }
}
`;
