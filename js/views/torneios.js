// Módulo Torneios: lista, inscrições por dupla, chaves (mata-mata e grupos), financeiro e regulamento.
import * as S from '../store.js';
import * as nav from '../nav.js';
import { esc, money, fmtDate, norm, debounce, today, sum, fmtPhone, onlyDigits, waLink, round2, uid } from '../util.js';
import {
  icon, pageHead, kpi, pill, empty, btn, on, formModal, confirmBox, toast, modal, section, tabsHTML, bar, segmented,
  copyText, exportCSV, bindMoneyInputs, waButton,
} from '../ui.js';
import * as R from '../rules.js';

/* ====================================================================================
   MOTOR DE CHAVES (funções puras, sem acesso a dados nem tela; testáveis em Node)
   ==================================================================================== */
const ATIVAS = ['inscrita', 'wo']; // ocupam vaga na categoria
const PONTOS_VITORIA = 3;
const pow2 = (n) => { let p = 1; while (p < n) p *= 2; return p; };
const isNum = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));

// ordem das sementes numa chave de P posições: [1, P, ...] (par = jogo da 1ª rodada)
export function seedOrder(P) {
  let a = [1];
  while (a.length < P) {
    const s = a.length * 2;
    const n = [];
    for (const x of a) n.push(x, s + 1 - x);
    a = n;
  }
  return a;
}
const FASES = { final: 'Final', semi: 'Semifinal', quartas: 'Quartas de final', oitavas: 'Oitavas de final', f16: '16 avos de final', f32: '32 avos de final', terceiro: 'Disputa de 3º lugar', grupo: 'Fase de grupos' };
const faseDe = (k) => ['final', 'semi', 'quartas', 'oitavas', 'f16', 'f32'][k] || `f${2 ** (k + 1)}`;
const faseLabel = (f) => FASES[f] || `Rodada de ${String(f).slice(1)}`;
const mkP = (o) => ({ a: null, b: null, placarA: null, placarB: null, vencedor: null, wo: null, ...o });
const temRes = (m) => m.placarA !== null && m.placarA !== undefined;
function limpar(m) { m.placarA = null; m.placarB = null; m.vencedor = null; m.wo = null; delete m.auto; }

// monta o mata-mata para n posições; ids = duplas em ordem de semente (ou null para preencher depois)
export function montarMata(n, ids, { terceiro = true } = {}) {
  const P = pow2(n), Rn = Math.log2(P), ord = seedOrder(P), ps = [];
  for (let r = 1; r <= Rn; r++) for (let pos = 0; pos < P / 2 ** r; pos++) ps.push(mkP({ id: `k${r}_${pos}`, fase: faseDe(Rn - r), rodada: r, pos }));
  for (let pos = 0; pos < P / 2; pos++) {
    const m = ps.find((x) => x.id === `k1_${pos}`);
    const sa = ord[2 * pos], sb = ord[2 * pos + 1];
    m.a = ids ? ids[sa - 1] ?? null : null;
    if (sb > n) m.bye = 1; else m.b = ids ? ids[sb - 1] ?? null : null;
  }
  if (terceiro && Rn >= 2 && !(P === 4 && n < 4)) ps.push(mkP({ id: 'k3', fase: 'terceiro', rodada: Rn, pos: 1 }));
  return ps;
}

// todos contra todos (método do círculo): lista de rodadas, cada uma com pares [a,b]
export function roundRobin(ids) {
  const arr = [...ids];
  if (arr.length % 2) arr.push(null);
  const m = arr.length, rounds = [];
  for (let r = 0; r < m - 1; r++) {
    const ms = [];
    for (let i = 0; i < m / 2; i++) { const x = arr[i], y = arr[m - 1 - i]; if (x && y) ms.push([x, y]); }
    rounds.push(ms);
    arr.splice(1, 0, arr.pop());
  }
  return rounds;
}
export const tamanhosGrupos = (n) => { const g = Math.ceil(n / 5), base = Math.floor(n / g), ex = n % g; return Array.from({ length: g }, (_, i) => base + (i < ex ? 1 : 0)); };

export function gerarChave(ids, { tipo = 'eliminatoria', terceiro = true } = {}) {
  const n = ids.length;
  if (n < 2) throw new Error('É preciso ao menos 2 duplas para gerar a chave.');
  const base = { geradaEm: new Date().toISOString(), terceiro: !!terceiro };
  let chave;
  if (tipo === 'grupos') {
    const g = Math.ceil(n / 5);
    const grupos = Array.from({ length: g }, (_, i) => ({ nome: String.fromCharCode(65 + i), duplas: [] }));
    ids.forEach((id, i) => { const rr = Math.floor(i / g), p = i % g; grupos[rr % 2 === 0 ? p : g - 1 - p].duplas.push(id); });
    const partidas = [];
    grupos.forEach((gr, gi) => roundRobin(gr.duplas).forEach((rodada, r) => rodada.forEach(([a, b], k) => partidas.push(mkP({ id: `g${gi}_${r + 1}_${k}`, fase: 'grupo', g: gi, rodada: r + 1, pos: k, a, b })))));
    if (g >= 2) partidas.push(...montarMata(2 * g, null, { terceiro }));
    chave = { tipo: 'grupos', ...base, grupos, partidas };
  } else {
    chave = { tipo: 'eliminatoria', ...base, partidas: montarMata(n, ids, { terceiro }) };
  }
  normalizar(chave);
  return chave;
}

function decidir(m) {
  if (m.bye) { m.vencedor = m.a || null; return; }
  if (!m.a || !m.b) { if (temRes(m)) limpar(m); m.vencedor = null; return; }
  if (m.wo) { m.vencedor = m.wo === 'a' ? m.b : m.a; return; }
  if (isNum(m.placarA) && isNum(m.placarB) && Number(m.placarA) !== Number(m.placarB)) m.vencedor = Number(m.placarA) > Number(m.placarB) ? m.a : m.b;
  else m.vencedor = null;
}
const perdedor = (s) => (s && !s.bye && s.vencedor && s.a && s.b ? (s.vencedor === s.a ? s.b : s.a) : null);
function setSlots(m, a, b) { if (m.a !== a || m.b !== b) { if (temRes(m)) limpar(m); m.a = a; m.b = b; } }

// recalcula tudo o que é derivado: vencedores, WO automático, classificados dos grupos e avanço no mata-mata
export function normalizar(chave) {
  const ps = chave.partidas;
  const by = new Map(ps.map((p) => [p.id, p]));
  if (chave.tipo === 'grupos') {
    const gm = ps.filter((p) => p.fase === 'grupo');
    gm.forEach((m) => { if (m.auto) limpar(m); });
    const woSet = new Set();
    gm.forEach((m) => { if (m.wo) woSet.add(m.wo === 'a' ? m.a : m.b); });
    gm.forEach((m) => {
      if (temRes(m)) return;
      const aW = woSet.has(m.a), bW = woSet.has(m.b);
      if (aW || bW) { m.wo = aW ? 'a' : 'b'; m.placarA = aW ? 0 : 1; m.placarB = aW ? 1 : 0; m.auto = 1; }
    });
    gm.forEach(decidir);
    semearMata(chave);
  }
  for (const m of ps) {
    if (m.fase === 'grupo') continue;
    let exp = null;
    if (m.fase === 'terceiro') exp = [perdedor(by.get(`k${m.rodada - 1}_0`)), perdedor(by.get(`k${m.rodada - 1}_1`))];
    else if (m.rodada > 1) exp = [by.get(`k${m.rodada - 1}_${2 * m.pos}`)?.vencedor || null, by.get(`k${m.rodada - 1}_${2 * m.pos + 1}`)?.vencedor || null];
    if (exp) setSlots(m, exp[0], exp[1]);
    decidir(m);
  }
  return chave;
}

// ---------- fase de grupos ----------
function ordenar(rows, ms) {
  rows.sort((x, y) => y.pts - x.pts || x.ordem - y.ordem);
  const out = [];
  let i = 0;
  while (i < rows.length) {
    let j = i;
    while (j < rows.length && rows[j].pts === rows[i].pts) j++;
    const tied = rows.slice(i, j);
    if (tied.length > 1) {
      const ids = new Set(tied.map((t) => t.id)), mini = {};
      tied.forEach((t) => { mini[t.id] = { pts: 0, saldo: 0 }; });
      for (const m of ms) {
        if (!m.vencedor || !ids.has(m.a) || !ids.has(m.b)) continue;
        mini[m.vencedor].pts += PONTOS_VITORIA;
        mini[m.a].saldo += Number(m.placarA) - Number(m.placarB);
        mini[m.b].saldo += Number(m.placarB) - Number(m.placarA);
      }
      tied.sort((x, y) => mini[y.id].pts - mini[x.id].pts || mini[y.id].saldo - mini[x.id].saldo || y.saldo - x.saldo || y.pp - x.pp || x.ordem - y.ordem);
      tied.forEach((t, k) => {
        const nx = tied[k + 1];
        t.empate = !!nx && mini[t.id].pts === mini[nx.id].pts && mini[t.id].saldo === mini[nx.id].saldo && t.saldo === nx.saldo && t.pp === nx.pp;
      });
    }
    out.push(...tied);
    i = j;
  }
  out.forEach((r, k) => { r.pos = k + 1; });
  return out;
}
// classificação do grupo: pontos, confronto direto, saldo, pontos marcados, sorteio (ordem do grupo)
export function tabelaGrupo(chave, gi) {
  const g = chave.grupos[gi];
  const rows = g.duplas.map((id, ordem) => ({ id, ordem, j: 0, v: 0, d: 0, pts: 0, pp: 0, pc: 0, saldo: 0 }));
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  const ms = chave.partidas.filter((p) => p.fase === 'grupo' && p.g === gi);
  for (const m of ms) {
    if (!m.vencedor) continue;
    const A = by[m.a], B = by[m.b];
    A.j++; B.j++;
    A.pp += Number(m.placarA); A.pc += Number(m.placarB);
    B.pp += Number(m.placarB); B.pc += Number(m.placarA);
    const W = m.vencedor === m.a ? A : B, L = W === A ? B : A;
    W.v++; W.pts += PONTOS_VITORIA; L.d++;
  }
  rows.forEach((r) => { r.saldo = r.pp - r.pc; });
  return ordenar(rows, ms);
}
export const gruposCompletos = (chave) => chave.tipo === 'grupos' && chave.partidas.filter((p) => p.fase === 'grupo').every((p) => p.vencedor);

// sementes do mata-mata: 1º de cada grupo, depois os 2º (embaralhados para não repetir confronto de grupo na 1ª rodada)
export function sementesGrupos(tabs) {
  const g = tabs.length, Q = 2 * g, P = pow2(Q), ord = seedOrder(P);
  const win = tabs.map((t, gi) => ({ id: t[0].id, g: gi }));
  const run = tabs.map((t, gi) => ({ id: t[1].id, g: gi }));
  const cands = [];
  for (let k = 0; k < g; k++) cands.push([...run.slice(k), ...run.slice(0, k)]);
  cands.push(...cands.map((c) => [...c].reverse()));
  let best = cands[0], bestC = Infinity;
  for (const c of cands) {
    const seeds = [...win, ...c];
    let conf = 0;
    for (let pos = 0; pos < P / 2; pos++) {
      const x = seeds[ord[2 * pos] - 1], y = ord[2 * pos + 1] > Q ? null : seeds[ord[2 * pos + 1] - 1];
      if (x && y && x.g === y.g) conf++;
    }
    if (conf < bestC) { best = c; bestC = conf; }
    if (!conf) break;
  }
  return [...win, ...best].map((s) => s.id);
}
function semearMata(chave) {
  const g = chave.grupos.length;
  if (g < 2) return;
  const k1 = chave.partidas.filter((p) => p.fase !== 'grupo' && p.fase !== 'terceiro' && p.rodada === 1);
  const Q = 2 * g, P = pow2(Q), ord = seedOrder(P);
  if (!gruposCompletos(chave)) { k1.forEach((m) => setSlots(m, null, null)); return; }
  const seeds = sementesGrupos(chave.grupos.map((_, gi) => tabelaGrupo(chave, gi)));
  k1.forEach((m) => {
    const sa = ord[2 * m.pos], sb = ord[2 * m.pos + 1];
    setSlots(m, seeds[sa - 1] ?? null, sb > Q ? null : seeds[sb - 1] ?? null);
  });
}

// ---------- resultado e pódio ----------
export const decididas = (chave) => chave.partidas.filter((p) => p.vencedor && !p.bye && !p.auto).map((p) => p.id);
export const iniciada = (chave) => !!chave && decididas(chave).length > 0;
export function progresso(chave) {
  const jogos = chave.partidas.filter((p) => !p.bye);
  return { total: jogos.length, feitos: jogos.filter((p) => p.vencedor).length };
}
// res: null (limpar) | {tipo:'jogo', placarA, placarB} | {tipo:'wo', lado:'a'|'b'} (lado = quem não compareceu)
// devolve quantos resultados de jogos seguintes foram invalidados
export function aplicarResultado(chave, pid, res) {
  const m = chave.partidas.find((p) => p.id === pid);
  if (!m || m.bye) throw new Error('Partida inválida.');
  if (res && (!m.a || !m.b)) throw new Error('Esta partida ainda não tem as duas duplas definidas.');
  const antes = decididas(chave);
  limpar(m);
  if (res?.tipo === 'wo') { m.wo = res.lado; m.placarA = res.lado === 'a' ? 0 : 1; m.placarB = res.lado === 'a' ? 1 : 0; }
  else if (res) {
    const a = Number(res.placarA), b = Number(res.placarB);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) throw new Error('Informe os pontos das duas duplas (números inteiros).');
    if (a === b) throw new Error('Empate não vale: alguém precisa vencer o set. Corrija o placar.');
    m.placarA = a; m.placarB = b;
  }
  normalizar(chave);
  const depois = new Set(decididas(chave));
  return antes.filter((id) => id !== pid && !depois.has(id)).length;
}
export function podio(chave) {
  const out = { campeao: null, vice: null, terceiros: [], completo: false };
  if (!chave) return out;
  const ps = chave.partidas;
  if (chave.tipo === 'grupos' && chave.grupos.length === 1) {
    if (!gruposCompletos(chave)) return out;
    const t = tabelaGrupo(chave, 0);
    out.campeao = t[0].id; out.vice = t[1]?.id || null; out.terceiros = t[2] ? [t[2].id] : []; out.completo = true;
    return out;
  }
  const fin = ps.find((p) => p.fase === 'final');
  if (!fin?.vencedor) return out;
  out.campeao = fin.vencedor;
  out.vice = fin.vencedor === fin.a ? fin.b : fin.a;
  const t3 = ps.find((p) => p.fase === 'terceiro');
  if (t3) { if (t3.vencedor) out.terceiros = [t3.vencedor]; }
  else out.terceiros = ps.filter((p) => p.fase === 'semi').map(perdedor).filter(Boolean);
  out.completo = !t3 || !!t3.vencedor;
  return out;
}
export function descreverFormato(n, tipo, terceiro = true) {
  if (n < 2) return 'É preciso ao menos 2 duplas.';
  if (tipo === 'grupos') {
    const tam = tamanhosGrupos(n), g = tam.length;
    const cont = {};
    tam.forEach((x) => { cont[x] = (cont[x] || 0) + 1; });
    const txt = Object.keys(cont).sort((a, b) => b - a).map((k) => `${cont[k]} grupo${cont[k] > 1 ? 's' : ''} de ${k}`).join(' e ');
    if (g === 1) return `${txt}: todas jogam contra todas e a tabela define campeã, vice e 3º lugar (${n * (n - 1) / 2} jogos).`;
    const Q = 2 * g, P = pow2(Q);
    const jogos = tam.reduce((t, x) => t + x * (x - 1) / 2, 0);
    return `${txt} (${jogos} jogos), depois mata-mata com os 2 primeiros de cada grupo (${Q} duplas${P > Q ? `, ${P - Q} folga${P - Q > 1 ? 's' : ''}` : ''}).`;
  }
  const P = pow2(n);
  return `Mata-mata de ${P} posições: ${n} duplas${P > n ? ` e ${P - n} folga${P - n > 1 ? 's' : ''} (BYE) na 1ª rodada` : ''}. ${n - 1 + (terceiro && P >= 8 ? 1 : 0)} jogos.`;
}

export const __engine = { seedOrder, montarMata, roundRobin, gerarChave, normalizar, tabelaGrupo, aplicarResultado, podio, sementesGrupos, tamanhosGrupos, progresso, iniciada, decididas, gruposCompletos, descreverFormato };

/* ====================================================================================
   DADOS E AUXILIARES
   ==================================================================================== */
const STATUS_T = { inscricoes: 'Inscrições abertas', andamento: 'Em andamento', encerrado: 'Encerrado' };
const STATUS_KIND = { inscricoes: 'info', andamento: 'warn', encerrado: 'muted' };
const CATS_SUG = ['Estreante', 'Iniciante', 'Intermediário', 'Avançado', 'Feminino', 'Misto'];
const DESP_RAPIDAS = ['Arbitragem', 'Troféus e medalhas', 'Alimentação e água', 'Areia e quadras', 'Divulgação', 'Outros'];
const TPL_PAD = {
  torneioConfirmacao: 'Oi, {nome}! A inscrição da dupla {dupla} no {torneio} ({categoria}) está confirmada. Data: {data}. Local: {local}. Chegue com 30 minutos de antecedência. Qualquer dúvida, é só responder esta mensagem. {arena}',
  torneioCobranca: 'Oi, {nome}! Aviso de conta: a inscrição da dupla {dupla} no {torneio} ({categoria}) está em aberto, no valor de {valor}. Para garantir a vaga, o Pix é {pix}. Se já pagou, envie o comprovante, por favor. Obrigado!',
  torneioEspera: 'Oi, {nome}! A categoria {categoria} do {torneio} já está cheia, então a dupla {dupla} ficou na lista de espera. Se abrir uma vaga, avisamos você por aqui.',
  torneioVaga: 'Boa notícia, {nome}! Abriu uma vaga e a dupla {dupla} agora está dentro do {torneio} ({categoria}), em {data}. Para confirmar, o valor é {valor} e o Pix é {pix}. Responda esta mensagem para combinar.',
};
const TPL_NOMES = { torneioConfirmacao: 'Confirmação de inscrição', torneioCobranca: 'Cobrança da inscrição', torneioEspera: 'Lista de espera', torneioVaga: 'Vaga aberta (saiu da espera)' };

let aberto = null;
let aba = 'inscricoes';
let catSel = null; // categoria exibida nas chaves
let fCat = 'todas', fSt = 'ativas', qInsc = '', fLista = 'todos';
const bound = new WeakSet();
let rootRef = null;

const getT = (id) => S.get('torneios', id);
const inscDe = (tid) => S.all('inscricoes').filter((i) => i.torneioId === tid);
const pendente = (i) => ATIVAS.includes(i.status) && !i.pago && Number(i.valor) > 0;
const nomeCurto = (n) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); if (!p.length) return '?'; return p.length > 1 ? `${p[0]} ${p[p.length - 1][0].toUpperCase()}.` : p[0]; };
const duplaNome = (i, curto = false) => (i ? (curto ? `${nomeCurto(i.atleta1?.nome)} / ${nomeCurto(i.atleta2?.nome)}` : `${i.atleta1?.nome || '?'} / ${i.atleta2?.nome || '?'}`) : 'Dupla removida');
const atletaKey = (a) => (a?.alunoId ? `id:${a.alunoId}` : `n:${norm(a?.nome).replace(/\s+/g, ' ').trim()}`);
const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'torneio';
const safe = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e?.message || 'Algo deu errado. Tente de novo.', 'danger'); } };
const redraw = () => { if (rootRef) view.render(rootRef); };
const catDe = (t, id) => (t.categorias || []).find((c) => c.id === id);
const ocupadas = (tid, catId, ignorarId) => inscDe(tid).filter((i) => i.categoriaId === catId && ATIVAS.includes(i.status) && i.id !== ignorarId).length;
const limiteDe = (c) => (Number(c?.limite) > 0 ? Number(c.limite) : 0);
const statusT = (t) => (t.cancelado ? 'cancelado' : t.status);
const fmtIsoDia = (iso) => (iso ? fmtDate(String(iso).slice(0, 10)) : '—');

function resumoT(t) {
  const ins = inscDe(t.id);
  const ativas = ins.filter((i) => ATIVAS.includes(i.status));
  const pagas = ins.filter((i) => i.pago && !i.reembolsadoEm);
  const atletas = new Set();
  ativas.forEach((i) => { atletas.add(atletaKey(i.atleta1)); atletas.add(atletaKey(i.atleta2)); });
  const cats = t.categorias || [];
  const vagas = cats.length && cats.every((c) => limiteDe(c) > 0) ? sum(cats, (c) => limiteDe(c)) : 0;
  const aDevolver = sum(ins.filter((i) => i.status === 'cancelada' && i.pago && !i.reembolsadoEm), (i) => i.valor);
  const pagoAtivas = sum(ativas.filter((i) => i.pago), (i) => i.valor);
  const aReceber = sum(ativas.filter((i) => !i.pago), (i) => i.valor);
  return {
    ins, ativas, espera: ins.filter((i) => i.status === 'espera'), vagas, atletas: atletas.size,
    arrecadado: round2(sum(pagas, (i) => i.valor)), aDevolver: round2(aDevolver), pagoAtivas: round2(pagoAtivas), aReceber: round2(aReceber),
    previsto: round2(pagoAtivas + aReceber), pendentes: ativas.filter(pendente), pagasN: ativas.filter((i) => i.pago).length,
  };
}
const despesasDe = (tid) => S.all('lancamentos').filter((l) => l.tipo === 'despesa' && l.refId === tid && l.status !== 'cancelado' && !String(l.id).startsWith('ltr_'));
const reembolsosDe = (tid) => S.all('lancamentos').filter((l) => l.tipo === 'despesa' && l.refId === tid && String(l.id).startsWith('ltr_') && l.status !== 'cancelado');

async function gravarReceita(t, i) {
  const cur = S.get('lancamentos', `lt_${i.id}`);
  const l = {
    ...(cur ? S.clone(cur) : {}), id: `lt_${i.id}`, tipo: 'receita', origem: 'torneio', categoria: 'Torneios',
    descricao: `Inscrição ${t.nome} - ${duplaNome(i)}`, valor: Number(i.valor) || 0, vencimento: i.pagoEm || today(), pagoEm: i.pagoEm || today(),
    status: 'pago', forma: i.forma || 'pix', refId: t.id,
  };
  await S.save('lancamentos', l);
}
const removerReceita = async (iid) => { if (S.get('lancamentos', `lt_${iid}`)) await S.remove('lancamentos', `lt_${iid}`); };

// sobe a(s) primeira(s) da lista de espera quando há vaga; devolve as inscrições promovidas
async function promover(tid, catId) {
  const t = getT(tid);
  const c = catDe(t, catId);
  if (!c) return [];
  const lim = limiteDe(c);
  const subiram = [];
  const fila = inscDe(tid).filter((i) => i.categoriaId === catId && i.status === 'espera').sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)));
  for (const i of fila) {
    if (lim && ocupadas(tid, catId) >= lim) break;
    const novo = await S.patch('inscricoes', i.id, { status: 'inscrita' });
    subiram.push(novo);
  }
  return subiram;
}
function avisarPromovidas(t, subiram) {
  if (!subiram.length) return;
  toast(`${subiram.length === 1 ? 'Uma dupla subiu' : subiram.length + ' duplas subiram'} da lista de espera. Avise ${subiram.length === 1 ? 'a dupla' : 'as duplas'}.`, 'ok', 5000);
  const itens = subiram.map((i) => {
    const d = destinatarios(i)[0];
    const txt = montarTexto('torneioVaga', t, i, d?.nome);
    return `<div class="li"><div class="grow"><b>${esc(duplaNome(i))}</b><div class="small muted">${esc(catDe(t, i.categoriaId)?.nome || '')}</div></div>${d ? waButton(d.telefone, txt, 'Avisar no WhatsApp') : '<span class="muted small">sem telefone</span>'}</div>`;
  }).join('');
  modal({ title: 'Vaga aberta na lista de espera', size: 'md', body: `<p class="muted small" style="margin-bottom:8px">A primeira dupla da fila subiu automaticamente para inscrita. Avise para ela combinar o pagamento.</p><div class="list">${itens}</div>`, actions: [{ label: 'Fechar', kind: 'primary' }] });
}
// sincroniza o status "wo" das inscrições com o que está nas chaves
async function syncWO(tid) {
  const t = getT(tid);
  if (!t) return;
  const wo = new Set();
  Object.values(t.chaves || {}).forEach((ch) => ch.partidas.forEach((p) => { if (p.wo) wo.add(p.wo === 'a' ? p.a : p.b); }));
  for (const i of inscDe(tid)) {
    if (wo.has(i.id) && i.status === 'inscrita') await S.patch('inscricoes', i.id, { status: 'wo' });
    else if (!wo.has(i.id) && i.status === 'wo') await S.patch('inscricoes', i.id, { status: 'inscrita' });
  }
}
async function salvarChaves(t, chaves, extra = {}) {
  const tam = JSON.stringify({ ...t, chaves, ...extra }).length;
  if (tam > 240000) throw new Error('As chaves deste torneio ficaram grandes demais para salvar. Reduza o número de categorias com chave.');
  await S.patch('torneios', t.id, { chaves, ...extra });
  await syncWO(t.id);
}

// contatos para WhatsApp: menor de idade fala com o responsável
function destinatarios(i) {
  const out = [];
  for (const [k, a] of [['Atleta 1', i.atleta1], ['Atleta 2', i.atleta2]]) {
    if (!a) continue;
    let tel = a.telefone, nome = a.nome, rotulo = k;
    if (a.alunoId) {
      const al = S.get('alunos', a.alunoId);
      if (al && R.menorDeIdade(al) && al.responsavel?.nome) { const p = R.pagador(al); tel = p.telefone || tel; nome = p.nome; rotulo = `${k} (responsável)`; }
      else if (al && !tel) tel = al.telefone;
    }
    if (onlyDigits(tel)) out.push({ rotulo: `${rotulo}: ${nome} ${fmtPhone(tel)}`, telefone: tel, nome: R.primeiroNome(nome) });
  }
  return out;
}
function templateTexto(chave) { const cfg = S.config(); return cfg.templates?.[chave] || TPL_PAD[chave]; }
function montarTexto(chave, t, i, nomeDest, tpl) {
  const cfg = S.config();
  return R.renderTemplate(tpl ?? templateTexto(chave), {
    nome: nomeDest || R.primeiroNome(i.atleta1?.nome), dupla: duplaNome(i, true), torneio: t.nome, categoria: catDe(t, i.categoriaId)?.nome || '',
    data: fmtDate(t.data), local: t.local || 'a combinar', valor: money(i.valor), pix: cfg.pix || '(chave Pix não configurada)', arena: cfg.arena || '',
  });
}

/* ====================================================================================
   ABERTURA
   ==================================================================================== */
nav.register('torneio', (id, aba2) => {
  aberto = id; aba = aba2 || 'inscricoes'; catSel = null; fCat = 'todas'; fSt = 'ativas'; qInsc = '';
  nav.go('torneios');
});

/* ====================================================================================
   LISTA
   ==================================================================================== */
function listaHTML() {
  const ts = S.all('torneios');
  const f = (t) => fLista === 'todos' || (fLista === 'encerrado' ? statusT(t) === 'encerrado' || statusT(t) === 'cancelado' : statusT(t) === fLista);
  const vis = ts.filter(f).sort((a, b) => {
    const ea = a.status === 'encerrado' || a.cancelado ? 1 : 0, eb = b.status === 'encerrado' || b.cancelado ? 1 : 0;
    if (ea !== eb) return ea - eb;
    return ea ? String(b.data).localeCompare(String(a.data)) : String(a.data).localeCompare(String(b.data));
  });
  const opts = [{ id: 'todos', label: 'Todos' }, { id: 'inscricoes', label: 'Inscrições abertas' }, { id: 'andamento', label: 'Em andamento' }, { id: 'encerrado', label: 'Encerrados' }];
  let body;
  if (!ts.length) body = `<div class="card"><div class="card-b">${empty('Nenhum torneio ainda', 'Crie o primeiro torneio, abra as inscrições das duplas e gere as chaves aqui mesmo.', btn('Novo torneio', { act: 'novo', kind: 'primary', ic: 'plus' }))}</div></div>`;
  else if (!vis.length) body = `<div class="card"><div class="card-b">${empty('Nenhum torneio neste filtro', 'Troque o filtro para ver os outros torneios.')}</div></div>`;
  else body = `<div class="tn-grid">${vis.map(cardHTML).join('')}</div>`;
  return pageHead('Torneios', 'Inscrições por dupla, chaves, financeiro e regulamento de cada torneio.', btn('Novo torneio', { act: 'novo', kind: 'primary', ic: 'plus' }))
    + (ts.length ? `<div class="toolbar">${segmented(opts, fLista, 'f')}</div>` : '') + body;
}
function cardHTML(t) {
  const r = resumoT(t);
  const st = statusT(t);
  const pillT = st === 'cancelado' ? pill('Cancelado', 'danger') : pill(STATUS_T[t.status] || t.status, STATUS_KIND[t.status] || 'muted');
  const pagoNenhum = r.ativas.some((i) => i.pago) || r.arrecadado > 0 || r.aDevolver > 0;
  const aviso = r.pendentes.length ? `<span class="pill pill-warn">${r.pendentes.length} pagamento${r.pendentes.length > 1 ? 's' : ''} pendente${r.pendentes.length > 1 ? 's' : ''}</span>` : '';
  return `<article class="card tn-card" data-act="abrir" data-id="${esc(t.id)}">
    <div class="card-b stack-sm">
      <div class="row-between"><h3>${esc(t.nome)}</h3>${pillT}</div>
      <div class="small muted">${icon('calendar', 14)} ${esc(fmtDate(t.data))}${t.local ? ` &nbsp;·&nbsp; ${icon('pin', 14)} ${esc(t.local)}` : ''}</div>
      <div><div class="row-between small"><span>Duplas inscritas</span><b class="num">${r.ativas.length}${r.vagas ? ` / ${r.vagas}` : ''}</b></div>${r.vagas ? bar(r.ativas.length, r.vagas) : ''}${r.espera.length ? `<div class="tiny muted">${r.espera.length} na lista de espera</div>` : ''}</div>
      <div class="row-between small"><span>Arrecadação (pago / previsto)</span><b class="num">${money(r.arrecadado)} / ${money(r.previsto)}</b></div>
      <div class="row-between">${aviso || '<span></span>'}<div class="row" style="gap:6px">
        ${btn('Abrir', { act: 'abrir', kind: 'primary', small: true, data: { id: t.id } })}
        ${btn('', { act: 'editar', ic: 'edit', small: true, title: 'Editar torneio', data: { id: t.id } })}
        ${pagoNenhum && st !== 'cancelado' ? btn('', { act: 'cancelarT', ic: 'x', small: true, title: 'Cancelar torneio', data: { id: t.id } }) : (!pagoNenhum ? btn('', { act: 'excluirT', ic: 'trash', small: true, title: 'Excluir torneio', data: { id: t.id } }) : '')}
      </div></div>
    </div></article>`;
}

/* ====================================================================================
   FORMULÁRIO DO TORNEIO
   ==================================================================================== */
function regulamentoPadrao(t) {
  const cfg = S.config();
  const taxa = Number(t.taxaPorDupla) || 0;
  const cats = (t.categorias || []).map((c) => `- ${c.nome}${limiteDe(c) ? ` (até ${limiteDe(c)} duplas)` : ''}`).join('\n') || '- (a definir)';
  return [
    `REGULAMENTO - ${t.nome || 'Torneio'}`,
    `Data: ${t.data ? fmtDate(t.data) : 'a definir'} | Local: ${t.local || 'a combinar'}`,
    '',
    '1. INSCRIÇÕES',
    `- A inscrição é feita por dupla. ${taxa > 0 ? `Taxa: ${money(taxa)} por dupla` : 'Inscrição gratuita (cortesia)'}, por categoria.`,
    `- A vaga só é confirmada após o pagamento.${cfg.pix ? ` Pix: ${cfg.pix}.` : ''}`,
    '- Cada atleta pode jogar mais de uma categoria, desde que os horários não se choquem. Cada inscrição é paga separadamente.',
    '- Categorias e vagas:',
    cats,
    '- Passou do limite de duplas, a inscrição entra na lista de espera. Se alguém desistir, a primeira da fila é chamada.',
    '- Atletas menores de 18 anos só jogam com autorização do responsável.',
    '',
    '2. FORMATO',
    '- Categorias com poucas duplas: eliminatória simples (mata-mata). Categorias maiores: grupos de até 5 duplas, todos contra todos, e depois mata-mata com as 2 primeiras de cada grupo.',
    '- Quando o número de duplas não fecha a chave, as duplas mais bem colocadas folgam na 1ª rodada (BYE).',
    '- As chaves são definidas por sorteio ou por cabeças de chave, a critério da organização.',
    '',
    '3. JOGOS E PONTUAÇÃO',
    '- Cada jogo é disputado em set único: 18 pontos nas fases iniciais e 21 pontos nas finais (semifinais e final).',
    `- Na fase de grupos, vitória vale ${PONTOS_VITORIA} pontos e derrota, 0.`,
    '- Desempate, nesta ordem: confronto direto, saldo de pontos, pontos marcados e, por último, sorteio.',
    '',
    '4. PRESENÇA E WO',
    '- Chegue 30 minutos antes do horário do seu primeiro jogo.',
    '- A dupla que não estiver pronta na quadra quando for chamada perde por WO: o jogo vale 1x0 para a outra dupla e a dupla que faltou é eliminada do torneio.',
    '',
    '5. ARBITRAGEM E CONDUTA',
    '- As decisões da arbitragem e da organização são finais.',
    '- Respeito entre atletas, arbitragem e público é obrigatório.',
    '',
    '6. PREMIAÇÃO',
    `- ${t.premiacao || 'A definir pela organização.'}`,
    '',
    '7. DISPOSIÇÕES FINAIS',
    '- Em caso de chuva ou imprevisto, a organização pode mudar horários e quadras.',
    '- Se o torneio for cancelado pela organização, a taxa de inscrição é devolvida.',
    '- Casos omissos serão resolvidos pela organização. Ao se inscrever, a dupla concorda com este regulamento.',
  ].join('\n');
}

function catRowHTML(c, n) {
  return `<div class="tn-catrow" data-id="${esc(c.id)}"><div class="field"><label for="tn-cn${n}">Categoria</label><input id="tn-cn${n}" class="tn-cn" type="text" value="${esc(c.nome)}" placeholder="Ex.: Intermediário"></div><div class="field"><label for="tn-cl${n}">Limite de duplas</label><input id="tn-cl${n}" class="tn-cl" type="number" min="0" step="1" value="${c.limite ? esc(c.limite) : ''}" placeholder="Sem limite"></div><button type="button" class="btn btn-ghost btn-icon" data-rmcat title="Remover categoria" aria-label="Remover categoria">${icon('trash', 16)}</button></div>`;
}
function abrirFormTorneio(id) {
  const ed = id ? getT(id) : null;
  const cfg = S.config();
  const dflt = { nome: '', data: R.addDays(today(), 30), local: cfg.arena || '', taxaPorDupla: 80, status: 'inscricoes', descontoAlunoPct: 0, exigirPagamento: false, premiacao: 'Troféus para os 3 primeiros colocados de cada categoria', regras: '' };
  const cats0 = ed ? S.clone(ed.categorias || []) : ['Iniciante', 'Intermediário', 'Avançado', 'Feminino'].map((n) => ({ id: 'c' + uid('').slice(-6), nome: n, limite: 12 }));
  const vals = ed ? { ...ed } : dflt;
  if (!ed) vals.regras = regulamentoPadrao({ ...dflt, categorias: cats0 });
  const fields = [
    { name: 'nome', label: 'Nome do torneio', required: true, span: 2, placeholder: 'Ex.: Open de Verão de Futevôlei' },
    { name: 'data', type: 'date', label: 'Data', required: true },
    { name: 'local', label: 'Local' },
    { name: 'taxaPorDupla', type: 'money', label: 'Taxa por dupla', required: true, hint: 'Use 0 para inscrição gratuita (cortesia). Vale para novas inscrições; cada dupla pode ter valor próprio.' },
    { name: 'status', type: 'select', label: 'Situação', options: Object.entries(STATUS_T).map(([v, l]) => ({ v, l })) },
    { name: 'descontoAlunoPct', type: 'number', label: 'Desconto para alunos (%)', min: 0, max: 100, step: 1, hint: 'Aplicado sobre a parte de cada atleta que é aluno da arena (metade da taxa por atleta).' },
    { name: 'exigirPagamento', type: 'checkbox', label: 'Só entram na chave as duplas com pagamento em dia' },
    { name: 'premiacao', type: 'textarea', label: 'Premiação', rows: 2, span: 2 },
    { name: 'regras', type: 'textarea', label: 'Regulamento', rows: 6, span: 2, hint: 'Texto livre. Você também pode editar na aba Regulamento do torneio.' },
  ];
  let n = 0;
  const bodyAfter = `<div class="tn-cats"><h3 class="form-sec" style="margin-top:14px">Categorias</h3><p class="hint" style="margin:6px 0 10px">Limite em branco ou 0 = sem limite de duplas. Acima do limite, a inscrição entra na lista de espera.</p><div id="tn-catlist">${cats0.map((c) => catRowHTML(c, n++)).join('')}</div><div class="row" style="margin-top:8px"><button type="button" class="btn btn-ghost btn-sm" data-addcat>${icon('plus', 14)}<span>Adicionar categoria</span></button><span class="small muted">Sugestões:</span><div class="chips">${CATS_SUG.map((s) => `<button type="button" class="chip" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div></div></div>`;
  formModal({
    title: ed ? 'Editar torneio' : 'Novo torneio', fields, values: vals, size: 'lg', submitLabel: ed ? 'Salvar torneio' : 'Criar torneio', bodyAfter,
    onOpen: (el) => {
      const list = el.querySelector('#tn-catlist');
      const add = (nome = '') => { list.insertAdjacentHTML('beforeend', catRowHTML({ id: 'c' + uid('').slice(-6), nome, limite: 12 }, n++)); list.lastElementChild.querySelector('.tn-cn').focus(); };
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-addcat]')) add();
        const sug = e.target.closest('[data-sug]');
        if (sug) {
          const ja = Array.from(list.querySelectorAll('.tn-cn')).some((x) => norm(x.value) === norm(sug.dataset.sug));
          if (ja) toast('Essa categoria já está na lista.', 'warn'); else add(sug.dataset.sug);
        }
        const rm = e.target.closest('[data-rmcat]');
        if (rm) rm.closest('.tn-catrow').remove();
      });
    },
    onSave: safe(async (v, close, el) => {
      const cats = [];
      for (const row of el.querySelectorAll('.tn-catrow')) {
        const nome = row.querySelector('.tn-cn').value.trim();
        if (!nome) continue;
        const lim = row.querySelector('.tn-cl').value;
        if (lim !== '' && (!Number.isInteger(Number(lim)) || Number(lim) < 0)) { toast(`Limite de "${nome}" deve ser um número inteiro (ou vazio).`, 'warn'); return false; }
        cats.push({ id: row.dataset.id, nome, limite: lim === '' ? 0 : Number(lim) });
      }
      const nomes = cats.map((c) => norm(c.nome));
      if (new Set(nomes).size !== nomes.length) { toast('Há duas categorias com o mesmo nome.', 'warn'); return false; }
      if (ed) {
        const removidas = (ed.categorias || []).filter((c) => !cats.some((x) => x.id === c.id));
        for (const c of removidas) {
          if (inscDe(ed.id).some((i) => i.categoriaId === c.id)) { toast(`A categoria "${c.nome}" tem inscrições. Cancele ou mude essas duplas antes de remover.`, 'warn', 5000); return false; }
        }
      }
      if (!(v.taxaPorDupla >= 0)) { toast('Informe a taxa por dupla (0 para cortesia).', 'warn'); return false; }
      const pct = Math.min(100, Math.max(0, Number(v.descontoAlunoPct) || 0));
      const doc = {
        ...(ed ? S.clone(ed) : { chaves: {} }), nome: v.nome, data: v.data, local: v.local, taxaPorDupla: v.taxaPorDupla, status: v.status || 'inscricoes',
        descontoAlunoPct: pct, exigirPagamento: !!v.exigirPagamento, premiacao: v.premiacao, regras: v.regras, categorias: cats,
      };
      const salvo = await S.save('torneios', doc);
      toast(ed ? 'Torneio atualizado.' : 'Torneio criado. Agora é só inscrever as duplas.');
      let subiram = [];
      if (ed) for (const c of cats) subiram.push(...(await promover(ed.id, c.id)));
      close();
      if (!ed) { aberto = salvo.id; aba = 'inscricoes'; catSel = null; fCat = 'todas'; fSt = 'ativas'; qInsc = ''; }
      redraw();
      avisarPromovidas(getT(salvo.id), subiram);
      return undefined;
    }),
  });
}

async function excluirTorneio(id) {
  const t = getT(id);
  const ins = inscDe(id);
  if (ins.some((i) => i.pago)) { toast('Este torneio tem inscrições pagas. Cancele o torneio em vez de excluir.', 'warn', 5000); return; }
  const desp = S.all('lancamentos').filter((l) => l.refId === id);
  const ok = await confirmBox({ title: 'Excluir torneio', danger: true, confirmLabel: 'Excluir torneio', message: `Excluir "${t.nome}"? Serão apagadas ${ins.length} inscrição(ões) e ${desp.length} lançamento(s) financeiro(s) ligados a ele. Isso não pode ser desfeito.` });
  if (!ok) return;
  await S.removeMany('inscricoes', ins.map((i) => i.id));
  await S.removeMany('lancamentos', desp.map((l) => l.id));
  await S.remove('torneios', id);
  if (aberto === id) aberto = null;
  toast('Torneio excluído.');
}
async function cancelarTorneio(id) {
  const t = getT(id);
  const r = resumoT(t);
  const ok = await confirmBox({
    title: 'Cancelar torneio', danger: true, confirmLabel: 'Cancelar torneio',
    message: `Cancelar "${t.nome}"? ${r.arrecadado > 0 ? `${money(r.arrecadado)} já foram recebidos e precisam ser devolvidos manualmente às duplas (você registra cada reembolso na aba Inscrições).` : 'Nenhum pagamento foi recebido.'} O torneio fica encerrado e marcado como cancelado.`,
  });
  if (!ok) return;
  await S.patch('torneios', id, { cancelado: true, status: 'encerrado' });
  toast('Torneio cancelado. Registre os reembolsos das duplas que já pagaram.', 'ok', 5000);
}

/* ====================================================================================
   DETALHE: CABEÇALHO E ABAS
   ==================================================================================== */
function detalheHTML(t) {
  const r = resumoT(t);
  const st = statusT(t);
  const proximo = { inscricoes: ['Iniciar torneio', 'andamento'], andamento: ['Encerrar torneio', 'encerrado'], encerrado: ['Reabrir torneio', 'andamento'] }[t.status];
  const subt = `${icon('calendar', 14)} ${esc(fmtDate(t.data))}${t.local ? ` &nbsp;·&nbsp; ${icon('pin', 14)} ${esc(t.local)}` : ''} &nbsp;·&nbsp; taxa ${Number(t.taxaPorDupla) > 0 ? esc(money(t.taxaPorDupla)) + ' por dupla' : 'cortesia'} &nbsp; ${st === 'cancelado' ? pill('Cancelado', 'danger') : pill(STATUS_T[t.status] || t.status, STATUS_KIND[t.status] || 'muted')}`;
  const acoes = btn('Editar torneio', { act: 'editar', ic: 'edit', data: { id: t.id } }) + (!t.cancelado && proximo ? btn(proximo[0], { act: 'status', kind: t.status === 'inscricoes' ? 'primary' : 'ghost', data: { to: proximo[1] } }) : '');
  const tabs = tabsHTML([
    { id: 'inscricoes', label: 'Inscrições', badge: r.ativas.length || '' },
    { id: 'chaves', label: 'Chaves', badge: Object.keys(t.chaves || {}).length || '' },
    { id: 'financeiro', label: 'Financeiro' },
    { id: 'regulamento', label: 'Regulamento' },
  ], aba);
  const alertaCancel = t.cancelado ? `<div class="alert alert-danger" style="margin-bottom:12px">${icon('alert', 18)}<div>Torneio cancelado.${r.aDevolver > 0 ? ` Falta devolver ${esc(money(r.aDevolver))} às duplas que já pagaram (reembolso manual).` : ''}</div></div>` : '';
  let corpo = '';
  if (aba === 'inscricoes') corpo = abaInscricoes(t, r);
  else if (aba === 'chaves') corpo = abaChaves(t);
  else if (aba === 'financeiro') corpo = abaFinanceiro(t, r);
  else corpo = abaRegulamento(t);
  return `<div><button type="button" class="btn btn-link" data-act="voltar">${icon('chevL', 16)}<span>Todos os torneios</span></button></div>`
    + pageHead(t.nome, subt, acoes) + alertaCancel + tabs + `<div id="tn-corpo">${corpo}</div>`;
}

/* ====================================================================================
   ABA INSCRIÇÕES
   ==================================================================================== */
function abaInscricoes(t, r) {
  const cats = t.categorias || [];
  if (!cats.length) return `<div class="card"><div class="card-b">${empty('Este torneio não tem categorias', 'Cadastre as categorias (Estreante, Iniciante, Feminino...) para poder inscrever duplas.', btn('Editar torneio', { act: 'editar', kind: 'primary', ic: 'edit', data: { id: t.id } }))}</div></div>`;
  const nIns = r.ins.filter((i) => i.status !== 'cancelada').length;
  const kpis = `<div class="grid g4" style="margin-bottom:14px">
    ${kpi({ label: 'Duplas inscritas', value: `${r.ativas.length}${r.vagas ? ` / ${r.vagas}` : ''}`, sub: r.vagas ? 'vagas somadas das categorias' : 'sem limite definido', icon: 'users', kind: 'brand' })}
    ${kpi({ label: 'Atletas únicos', value: String(r.atletas), sub: `${r.ativas.length} inscrição(ões): quem joga 2 categorias conta 1 vez`, icon: 'user', kind: 'info' })}
    ${kpi({ label: 'Pagamentos', value: `${r.pagasN} pagas`, sub: `${r.pendentes.length} pendente(s) · ${money(r.aReceber)} a receber`, icon: 'cash', kind: r.pendentes.length ? 'warn' : 'ok' })}
    ${kpi({ label: 'Lista de espera', value: String(r.espera.length), sub: `${r.ins.length - nIns} cancelada(s)`, icon: 'clock' })}
  </div>`;
  const toolbar = `<div class="toolbar">
    <div class="search">${icon('search', 16)}<input id="tn-q" type="text" placeholder="Buscar atleta" value="${esc(qInsc)}" aria-label="Buscar atleta"></div>
    <select id="tn-fcat" aria-label="Categoria"><option value="todas">Todas as categorias</option>${cats.map((c) => `<option value="${esc(c.id)}"${fCat === c.id ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select>
    <select id="tn-fst" aria-label="Situação">${[['ativas', 'Ativas e espera'], ['pendentes', 'Pagamento pendente'], ['pagas', 'Pagas'], ['espera', 'Lista de espera'], ['canceladas', 'Canceladas'], ['todas', 'Todas']].map(([v, l]) => `<option value="${v}"${fSt === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <span class="grow"></span>
    ${btn('Exportar CSV', { act: 'csv', ic: 'download' })}
    ${btn('Adicionar dupla', { act: 'novaDupla', kind: 'primary', ic: 'plus' })}
  </div>`;
  return kpis + toolbar + `<div id="tn-res" class="stack">${listaInscHTML(t)}</div>`;
}
function passaFiltro(i) {
  if (fSt === 'ativas') return i.status !== 'cancelada';
  if (fSt === 'pendentes') return pendente(i);
  if (fSt === 'pagas') return i.pago && i.status !== 'cancelada';
  if (fSt === 'espera') return i.status === 'espera';
  if (fSt === 'canceladas') return i.status === 'cancelada';
  return true;
}
function listaInscHTML(t) {
  const ins = inscDe(t.id);
  const q = norm(qInsc).trim(), qd = onlyDigits(qInsc);
  const blocos = [];
  for (const c of t.categorias || []) {
    if (fCat !== 'todas' && fCat !== c.id) continue;
    const daCat = ins.filter((i) => i.categoriaId === c.id).sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)));
    const filaEsp = daCat.filter((i) => i.status === 'espera');
    const vis = daCat.filter(passaFiltro).filter((i) => !q && !qd ? true : norm(`${i.atleta1?.nome} ${i.atleta2?.nome}`).includes(q) || (qd && onlyDigits(`${i.atleta1?.telefone}${i.atleta2?.telefone}`).includes(qd)));
    const oc = ocupadas(t.id, c.id), lim = limiteDe(c);
    const cab = `<div class="grow"><b>${esc(c.nome)}</b> <span class="muted small">${oc}${lim ? ` de ${lim}` : ''} dupla${oc === 1 ? '' : 's'}${lim && oc >= lim ? ' · categoria cheia' : ''}${filaEsp.length ? ` · ${filaEsp.length} na espera` : ''}</span></div>`;
    const barra = lim ? `<div style="width:120px">${bar(oc, lim, oc >= lim ? 'warn' : 'brand')}</div>` : '';
    const corpo = vis.length ? `<div class="list">${vis.map((i) => inscRow(t, i, filaEsp.indexOf(i) + 1)).join('')}</div>`
      : `<div class="card-b muted small">${daCat.length ? 'Nenhuma inscrição neste filtro.' : 'Nenhuma dupla inscrita nesta categoria.'}</div>`;
    blocos.push(`<section class="card"><header class="card-h" style="padding-bottom:6px">${cab}${barra}${btn('Adicionar dupla', { act: 'novaDupla', small: true, ic: 'plus', data: { cat: c.id } })}</header><div class="card-flush"><div style="padding-top:8px">${corpo}</div></div></section>`);
  }
  return blocos.join('') || `<div class="card"><div class="card-b">${empty('Nada para mostrar', 'Ajuste os filtros.')}</div></div>`;
}
function inscRow(t, i, posEspera) {
  const pills = [];
  if (i.status === 'espera') pills.push(pill(`Espera #${posEspera}`, 'info'));
  else if (i.status === 'cancelada') pills.push(pill('Cancelada', 'muted'));
  else if (i.status === 'wo') pills.push(pill('WO', 'danger'));
  if (i.status === 'cancelada' && i.pago && !i.reembolsadoEm) pills.push(pill('Reembolso pendente', 'danger'));
  else if (i.reembolsadoEm) pills.push(pill('Reembolsada', 'muted'));
  else if (i.pago) pills.push(pill('Pago', 'ok'));
  else if (Number(i.valor) <= 0) pills.push(pill('Cortesia', 'brand'));
  else if (ATIVAS.includes(i.status)) pills.push(pill('Pagamento pendente', 'warn'));
  const menor = [i.atleta1, i.atleta2].some((a) => atletaMenor(a));
  if (menor) pills.push(i.autorizacaoMenor ? pill('Autorização do responsável', 'ok') : pill('Falta autorização', 'danger'));
  const tel = (a) => (a?.telefone ? ` <span class="muted">${esc(fmtPhone(a.telefone))}</span>` : '');
  const acts = [];
  if (ATIVAS.includes(i.status) && Number(i.valor) > 0) acts.push(i.pago ? btn('Desfazer pgto', { act: 'desfazerPgto', small: true, data: { id: i.id } }) : btn('Dar baixa', { act: 'baixa', kind: 'primary', small: true, data: { id: i.id } }));
  if (i.status === 'espera') acts.push(btn('Chamar', { act: 'chamar', small: true, data: { id: i.id }, title: 'Entrar na categoria mesmo acima do limite' }));
  if (i.status === 'cancelada') {
    if (i.pago && !i.reembolsadoEm) acts.push(btn('Registrar reembolso', { act: 'reembolso', kind: 'primary', small: true, data: { id: i.id } }));
    acts.push(btn('Reativar', { act: 'reativar', small: true, data: { id: i.id } }));
  }
  acts.push(btn('', { act: 'whats', ic: 'whats', small: true, title: 'Mensagem de WhatsApp', data: { id: i.id } }));
  acts.push(btn('', { act: 'editarDupla', ic: 'edit', small: true, title: 'Editar inscrição', data: { id: i.id } }));
  if (i.status !== 'cancelada') acts.push(btn('', { act: 'cancelarInsc', ic: 'x', small: true, title: 'Cancelar inscrição', data: { id: i.id } }));
  const pagoInfo = i.pago ? ` · pago em ${esc(fmtDate(i.pagoEm))} (${esc(R.formaLabel(i.forma))})` : '';
  return `<div class="li tn-insc"><div class="grow"><b>${esc(duplaNome(i))}</b>
    <div class="small muted">${esc(i.atleta1?.nome || '')}${tel(i.atleta1)} &nbsp;|&nbsp; ${esc(i.atleta2?.nome || '')}${tel(i.atleta2)}</div>
    <div class="small muted">${Number(i.valor) > 0 ? esc(money(i.valor)) : 'Sem taxa'}${pagoInfo}</div>
    <div class="chips" style="margin-top:4px">${pills.join('')}</div></div><div class="tn-acts">${acts.join('')}</div></div>`;
}
function atletaMenor(a) {
  if (!a) return false;
  if (a.alunoId) { const al = S.get('alunos', a.alunoId); if (al) return R.menorDeIdade(al); }
  return !!a.menor;
}

/* ---------- formulário de dupla ---------- */
function atletaBlock(n) {
  return `<fieldset class="tn-at" data-n="${n}"><legend>Atleta ${n}</legend>
    <div class="field"><label for="a${n}_q">Buscar aluno da arena</label><input id="a${n}_q" type="text" autocomplete="off" placeholder="Digite o nome ou o telefone do aluno"></div>
    <div class="tn-sr" id="a${n}_res"></div><div id="a${n}_chip"></div>
    <div class="form form-2" style="margin-top:8px"><div class="field"><label for="a${n}_nome">Nome <i class="req">*</i></label><input id="a${n}_nome" type="text" autocomplete="off"></div>
    <div class="field"><label for="a${n}_tel">Telefone (WhatsApp)</label><input id="a${n}_tel" type="tel" inputmode="tel" autocomplete="off" placeholder="(31) 99999-9999"></div></div>
    <label class="check" id="a${n}_menorw" style="margin-top:8px"><input type="checkbox" id="a${n}_menor"><span>Atleta menor de 18 anos</span></label></fieldset>`;
}
function abrirFormDupla({ torneioId, inscricaoId, categoriaId }) {
  const t = getT(torneioId);
  if (!t) return;
  const ed = inscricaoId ? S.get('inscricoes', inscricaoId) : null;
  if (!ed && t.cancelado) { toast('Este torneio foi cancelado. Não é possível inscrever duplas.', 'warn'); return; }
  if (!ed && t.status === 'encerrado') { toast('Este torneio está encerrado. Reabra para inscrever novas duplas.', 'warn'); return; }
  const cats = t.categorias || [];
  if (!cats.length) { toast('Cadastre ao menos uma categoria no torneio.', 'warn'); return; }
  const catIni = ed?.categoriaId || categoriaId || (fCat !== 'todas' ? fCat : cats[0].id);
  const st = { 1: { alunoId: ed?.atleta1?.alunoId || null }, 2: { alunoId: ed?.atleta2?.alunoId || null } };
  let valorManual = !!ed;
  const body = `<div class="field" style="margin-bottom:12px"><label for="d_cat">Categoria <i class="req">*</i></label><select id="d_cat">${cats.map((c) => `<option value="${esc(c.id)}"${c.id === catIni ? ' selected' : ''}>${esc(c.nome)}${limiteDe(c) ? ` (${ocupadas(t.id, c.id, ed?.id)}/${limiteDe(c)})` : ''}</option>`).join('')}</select><small class="hint" id="d_lim"></small></div>
    ${atletaBlock(1)}${atletaBlock(2)}
    <div class="form form-2"><div class="field"><label for="d_valor">Valor da inscrição</label><div class="money"><span>R$</span><input id="d_valor" type="text" inputmode="decimal" data-money placeholder="0,00"></div><small class="hint" id="d_valor_h"></small></div>
    <div class="field field-check" id="d_autw" style="justify-content:flex-start"><label class="check"><input type="checkbox" id="d_aut"><span>Autorização do responsável recebida</span></label><small class="hint" id="d_aut_h"></small></div></div>`;
  const dentro = (sel) => modalEl.querySelector(sel);
  let modalEl;
  const alunoDe = (n) => (st[n].alunoId ? S.get('alunos', st[n].alunoId) : null);
  const menorN = (n) => { const al = alunoDe(n); return al ? R.menorDeIdade(al) : dentro(`#a${n}_menor`).checked; };
  const calcValor = () => {
    const taxa = Number(t.taxaPorDupla) || 0, pct = Number(t.descontoAlunoPct) || 0;
    const f = (n) => (taxa / 2) * (st[n].alunoId ? 1 - pct / 100 : 1);
    return round2(f(1) + f(2));
  };
  const atualizar = () => {
    for (const n of [1, 2]) {
      const al = alunoDe(n);
      dentro(`#a${n}_menorw`).style.display = al ? 'none' : '';
      dentro(`#a${n}_chip`).innerHTML = al ? `<div class="alert alert-info" style="margin-top:6px;padding:8px 12px">${icon('user', 16)}<div class="grow"><b>Aluno da arena</b> · ${R.idade(al) !== null ? `${R.idade(al)} anos` : 'idade não informada'}${R.menorDeIdade(al) ? ` · <b>menor de 18</b>${al.responsavel?.nome ? ` · responsável: ${esc(al.responsavel.nome)}` : ''}` : ''}</div><button type="button" class="btn btn-ghost btn-sm" data-unlink="${n}">Desvincular</button></div>` : '';
    }
    const precisa = menorN(1) || menorN(2);
    dentro('#d_autw').style.display = precisa ? '' : 'none';
    dentro('#d_aut_h').textContent = precisa ? 'Obrigatório: há atleta menor de 18 anos nesta dupla.' : '';
    if (!valorManual) dentro('#d_valor').value = calcValor().toFixed(2).replace('.', ',');
    const pct = Number(t.descontoAlunoPct) || 0;
    dentro('#d_valor_h').textContent = pct && (st[1].alunoId || st[2].alunoId) ? `Desconto de ${pct}% aplicado por atleta aluno. Você pode alterar o valor.` : 'Você pode alterar o valor desta dupla (ex.: desconto).';
    const c = catDe(t, dentro('#d_cat').value), lim = limiteDe(c), oc = ocupadas(t.id, c.id, ed?.id);
    dentro('#d_lim').textContent = lim ? (oc >= lim && !(ed && ATIVAS.includes(ed.status) && ed.categoriaId === c.id) ? `Categoria cheia (${oc}/${lim}): a dupla entra na lista de espera.` : `${Math.max(0, lim - oc)} vaga(s) restante(s).`) : 'Sem limite de duplas.';
  };
  const buscar = (n, texto) => {
    const q = norm(texto).trim(), qd = onlyDigits(texto);
    const box = dentro(`#a${n}_res`);
    if (!q && !qd) { box.innerHTML = ''; return; }
    const achados = S.all('alunos').filter((a) => a.status !== 'cancelado' && (norm(a.nome).includes(q) || (qd.length >= 3 && onlyDigits(a.telefone).includes(qd)))).sort((x, y) => String(x.nome).localeCompare(String(y.nome), 'pt-BR')).slice(0, 6);
    box.innerHTML = achados.length ? achados.map((a) => `<button type="button" class="tn-pick" data-pick="${n}" data-id="${esc(a.id)}"><b>${esc(a.nome)}</b> <span class="muted small">${esc(fmtPhone(a.telefone))}${R.idade(a) !== null ? ` · ${R.idade(a)} anos` : ''}</span></button>`).join('') : '<div class="small muted" style="padding:4px 2px">Nenhum aluno encontrado. Digite o nome e o telefone abaixo.</div>';
  };
  modal({
    title: ed ? 'Editar inscrição da dupla' : 'Adicionar dupla', subtitle: t.nome, size: 'lg', body,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: ed ? 'Salvar inscrição' : 'Inscrever dupla', kind: 'primary',
      onClick: async () => {
        const catId = dentro('#d_cat').value;
        const at = [1, 2].map((n) => {
          const al = alunoDe(n);
          const o = { nome: dentro(`#a${n}_nome`).value.trim(), telefone: dentro(`#a${n}_tel`).value.trim() };
          if (al) o.alunoId = al.id; else if (dentro(`#a${n}_menor`).checked) o.menor = true;
          return o;
        });
        if (!at[0].nome || !at[1].nome) { toast('Informe o nome dos dois atletas.', 'warn'); return false; }
        if (atletaKey(at[0]) === atletaKey(at[1])) { toast('Os dois atletas da dupla precisam ser pessoas diferentes.', 'warn'); return false; }
        const outras = inscDe(t.id).filter((i) => i.categoriaId === catId && i.status !== 'cancelada' && i.id !== ed?.id);
        for (const a of at) {
          const dup = outras.find((i) => [atletaKey(i.atleta1), atletaKey(i.atleta2)].includes(atletaKey(a)));
          if (dup) { toast(`${a.nome} já está inscrito(a) nesta categoria na dupla ${duplaNome(dup)}. Cancele a outra inscrição antes.`, 'warn', 5500); return false; }
        }
        const precisa = menorN(1) || menorN(2);
        const aut = dentro('#d_aut').checked;
        if (precisa && !aut) { toast('Há atleta menor de 18 anos: marque que a autorização do responsável foi recebida.', 'warn', 5000); return false; }
        const txt = dentro('#d_valor').value.trim();
        const valor = txt === '' ? calcValor() : R_num(txt);
        if (!(valor >= 0)) { toast('Informe um valor válido (0 para cortesia).', 'warn'); return false; }
        if (ed) await salvarEdicaoDupla(t, ed, { catId, at, valor, aut: precisa && aut });
        else {
          const c = catDe(t, catId), lim = limiteDe(c);
          const cheia = lim && ocupadas(t.id, catId) >= lim;
          const doc = { torneioId: t.id, categoriaId: catId, atleta1: at[0], atleta2: at[1], valor, pago: false, status: cheia ? 'espera' : 'inscrita', autorizacaoMenor: precisa && aut };
          const novo = await S.save('inscricoes', doc);
          if (cheia) {
            const pos = inscDe(t.id).filter((i) => i.categoriaId === catId && i.status === 'espera').length;
            toast(`Categoria ${c.nome} cheia: a dupla entrou na lista de espera (posição ${pos}).`, 'warn', 5000);
          } else toast('Dupla inscrita.');
          if (!ATIVAS.includes(novo.status)) fSt = fSt === 'canceladas' ? 'ativas' : fSt;
        }
        return undefined;
      },
    }],
    onOpen: (el) => {
      modalEl = el;
      bindMoneyInputs(el);
      if (ed) {
        for (const n of [1, 2]) {
          const a = ed[`atleta${n}`] || {};
          dentro(`#a${n}_nome`).value = a.nome || ''; dentro(`#a${n}_tel`).value = a.telefone || ''; dentro(`#a${n}_menor`).checked = !!a.menor;
        }
        dentro('#d_valor').value = String(Number(ed.valor) || 0).replace('.', ',');
        dentro('#d_aut').checked = !!ed.autorizacaoMenor;
      }
      atualizar();
      if (ed) dentro('#d_valor').value = Number(ed.valor || 0).toFixed(2).replace('.', ',');
      el.addEventListener('input', (e) => {
        const id = e.target.id || '';
        const m = /^a(\d)_q$/.exec(id);
        if (m) buscar(Number(m[1]), e.target.value);
        if (id === 'd_valor') valorManual = true;
        if (/^a\d_menor$/.test(id)) atualizar();
      });
      el.addEventListener('change', (e) => { if (e.target.id === 'd_cat' || /^a\d_menor$/.test(e.target.id)) atualizar(); });
      el.addEventListener('click', (e) => {
        const p = e.target.closest('[data-pick]');
        if (p) {
          const n = Number(p.dataset.pick), al = S.get('alunos', p.dataset.id);
          if (!al) return;
          st[n].alunoId = al.id;
          dentro(`#a${n}_nome`).value = al.nome; dentro(`#a${n}_tel`).value = al.telefone || '';
          dentro(`#a${n}_q`).value = ''; dentro(`#a${n}_res`).innerHTML = '';
          atualizar();
        }
        const u = e.target.closest('[data-unlink]');
        if (u) { st[Number(u.dataset.unlink)].alunoId = null; atualizar(); }
      });
    },
  });
}
const R_num = (s) => { const v = String(s).trim().replace(/\./g, '').replace(',', '.'); const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };

async function salvarEdicaoDupla(t, ed, { catId, at, valor, aut }) {
  const mudouCat = catId !== ed.categoriaId;
  if (mudouCat && (t.chaves?.[ed.categoriaId] || t.chaves?.[catId])) throw new Error('Há chave gerada em uma dessas categorias. Refaça a chave antes de mudar a dupla de categoria.');
  const doc = S.clone(ed);
  Object.assign(doc, { categoriaId: catId, atleta1: at[0], atleta2: at[1], valor, autorizacaoMenor: aut });
  if (mudouCat && ['inscrita', 'espera'].includes(ed.status)) {
    const lim = limiteDe(catDe(t, catId));
    doc.status = lim && ocupadas(t.id, catId, ed.id) >= lim ? 'espera' : 'inscrita';
    if (doc.status === 'espera') toast('A nova categoria está cheia: a dupla foi para a lista de espera.', 'warn', 5000);
  }
  const salvo = await S.save('inscricoes', doc);
  if (salvo.pago) await gravarReceita(t, salvo);
  toast('Inscrição atualizada.');
  if (mudouCat) avisarPromovidas(t, await promover(t.id, ed.categoriaId));
}

/* ---------- pagamento ---------- */
function abrirBaixa(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i || !t) return;
  formModal({
    title: 'Dar baixa na inscrição', subtitle: duplaNome(i), size: 'sm', cols: 1, submitLabel: 'Confirmar pagamento',
    fields: [
      { name: 'valor', type: 'money', label: 'Valor recebido', required: true },
      { name: 'forma', type: 'select', label: 'Forma de pagamento', options: R.FORMAS },
      { name: 'pagoEm', type: 'date', label: 'Data do pagamento', required: true },
    ],
    values: { valor: Number(i.valor).toFixed(2), forma: i.forma || 'pix', pagoEm: i.pagoEm || today() },
    onSave: safe(async (v) => {
      if (!(v.valor > 0)) { toast('Informe o valor recebido.', 'warn'); return false; }
      const novo = await S.save('inscricoes', { ...S.clone(i), valor: v.valor, pago: true, pagoEm: v.pagoEm, forma: v.forma });
      await gravarReceita(t, novo);
      toast('Pagamento registrado e lançado no caixa.');
      return undefined;
    }),
  });
}
async function desfazerPagamento(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i) return;
  const ok = await confirmBox({ title: 'Desfazer pagamento', danger: true, confirmLabel: 'Desfazer pagamento', message: `A inscrição de ${duplaNome(i)} voltará a ficar pendente e a receita de ${money(i.valor)} será removida do caixa.` });
  if (!ok) return;
  const c = S.clone(i);
  c.pago = false; delete c.pagoEm; delete c.forma;
  await S.save('inscricoes', c);
  await removerReceita(iid);
  toast('Pagamento desfeito.');
  void t;
}
async function cancelarInscricao(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i || !t) return;
  const chave = t.chaves?.[i.categoriaId];
  const naChave = chave && chave.partidas.some((p) => p.a === i.id || p.b === i.id);
  const msg = `Cancelar a inscrição de ${duplaNome(i)}?${i.pago ? ` Ela já pagou ${money(i.valor)}: o reembolso é manual (você devolve o valor e registra aqui).` : ''}${naChave ? ' A dupla está na chave: depois registre WO nos jogos dela ou refaça a chave.' : ''}`;
  const ok = await confirmBox({ title: 'Cancelar inscrição', danger: true, confirmLabel: 'Cancelar inscrição', message: msg });
  if (!ok) return;
  const eraAtiva = ATIVAS.includes(i.status);
  await S.patch('inscricoes', iid, { status: 'cancelada' });
  toast(i.pago ? 'Inscrição cancelada. Lembre-se de devolver o valor pago e registrar o reembolso.' : 'Inscrição cancelada.', i.pago ? 'warn' : 'ok', i.pago ? 6000 : 3200);
  if (eraAtiva) avisarPromovidas(t, await promover(t.id, i.categoriaId));
}
async function reativar(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i || !t) return;
  if (i.reembolsadoEm) { toast('Esta inscrição já foi reembolsada. Faça uma nova inscrição para a dupla.', 'warn', 5000); return; }
  const dup = inscDe(t.id).filter((x) => x.id !== i.id && x.categoriaId === i.categoriaId && x.status !== 'cancelada').find((x) => [atletaKey(x.atleta1), atletaKey(x.atleta2)].some((k) => [atletaKey(i.atleta1), atletaKey(i.atleta2)].includes(k)));
  if (dup) { toast(`Um dos atletas já está inscrito nesta categoria (${duplaNome(dup)}).`, 'warn', 5000); return; }
  const lim = limiteDe(catDe(t, i.categoriaId));
  const cheia = lim && ocupadas(t.id, i.categoriaId) >= lim;
  await S.patch('inscricoes', iid, { status: cheia ? 'espera' : 'inscrita' });
  toast(cheia ? 'Categoria cheia: a dupla foi para a lista de espera.' : 'Inscrição reativada.', cheia ? 'warn' : 'ok');
}
async function chamarDaEspera(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i || !t) return;
  const lim = limiteDe(catDe(t, i.categoriaId));
  if (lim && ocupadas(t.id, i.categoriaId) >= lim) {
    const ok = await confirmBox({ title: 'Acima do limite', confirmLabel: 'Aceitar mesmo assim', message: `A categoria já está com ${lim} duplas (o limite). Aceitar ${duplaNome(i)} acima do limite?` });
    if (!ok) return;
  }
  await S.patch('inscricoes', iid, { status: 'inscrita' });
  toast('Dupla inscrita.');
}
function abrirReembolso(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i || !t) return;
  formModal({
    title: 'Registrar reembolso', subtitle: duplaNome(i), size: 'sm', cols: 1, submitLabel: 'Registrar reembolso',
    bodyBefore: `<p class="small muted" style="margin-bottom:10px">Faça a devolução de ${esc(money(i.valor))} por fora (Pix ou dinheiro) e registre aqui. O valor entra como despesa do torneio para o caixa fechar certo.</p>`,
    fields: [
      { name: 'forma', type: 'select', label: 'Forma da devolução', options: R.FORMAS },
      { name: 'data', type: 'date', label: 'Data da devolução', required: true },
    ],
    values: { forma: i.forma || 'pix', data: today() },
    onSave: safe(async (v) => {
      await S.save('lancamentos', {
        id: `ltr_${i.id}`, tipo: 'despesa', origem: 'torneio', categoria: 'Torneios', descricao: `Reembolso inscrição ${t.nome} - ${duplaNome(i)}`,
        valor: Number(i.valor) || 0, vencimento: v.data, pagoEm: v.data, status: 'pago', forma: v.forma, refId: t.id,
      });
      await S.patch('inscricoes', i.id, { reembolsadoEm: v.data });
      toast('Reembolso registrado.');
      return undefined;
    }),
  });
}

/* ---------- WhatsApp ---------- */
function abrirWhats(iid) {
  const i = S.get('inscricoes', iid), t = i && getT(i.torneioId);
  if (!i || !t) return;
  const dests = destinatarios(i);
  const inicial = i.status === 'espera' ? 'torneioEspera' : i.pago ? 'torneioConfirmacao' : 'torneioCobranca';
  const body = `<div class="form form-2"><div class="field"><label for="w_tipo">Mensagem</label><select id="w_tipo">${Object.keys(TPL_NOMES).map((k) => `<option value="${k}"${k === inicial ? ' selected' : ''}>${TPL_NOMES[k]}</option>`).join('')}</select></div>
    <div class="field"><label for="w_dest">Enviar para</label><select id="w_dest">${dests.length ? dests.map((d, k) => `<option value="${k}">${esc(d.rotulo)}</option>`).join('') : '<option value="">Nenhum atleta com telefone</option>'}</select></div></div>
    <div class="field" style="margin-top:12px"><label for="w_msg">Texto da mensagem (pode editar)</label><textarea id="w_msg" rows="6"></textarea><small class="hint">Variáveis: {nome} {dupla} {torneio} {categoria} {data} {local} {valor} {pix} {arena}. O texto abaixo já vem preenchido.</small></div>`;
  let elRef;
  const q = (s) => elRef.querySelector(s);
  const dest = () => dests[Number(q('#w_dest').value)];
  const montar = () => { q('#w_msg').value = montarTexto(q('#w_tipo').value, t, i, dest()?.nome); linkar(); };
  const linkar = () => { const d = dest(); const a = q('#w_go'); const href = d ? waLink(d.telefone, q('#w_msg').value) : ''; if (href) { a.href = href; a.classList.remove('disabled'); a.removeAttribute('aria-disabled'); } else { a.removeAttribute('href'); a.setAttribute('aria-disabled', 'true'); } };
  modal({
    title: 'Mensagem de WhatsApp', subtitle: `${duplaNome(i, true)} · ${t.nome}`, size: 'md', body,
    actions: [
      { label: 'Salvar texto como padrão', kind: 'ghost', onClick: safe(async () => {
        const tipo = q('#w_tipo').value;
        const original = S.get('config', 'main') || {};
        let txt = q('#w_msg').value;
        const nome = dest()?.nome;
        // volta os dados desta dupla para variáveis, quando possível, para o padrão servir para todas
        const subs = [[duplaNome(i, true), '{dupla}'], [t.nome, '{torneio}'], [catDe(t, i.categoriaId)?.nome || '', '{categoria}'], [money(i.valor), '{valor}'], [nome || '', '{nome}']];
        for (const [de, para] of subs) if (de && de.length > 2) txt = txt.split(de).join(para);
        await S.saveConfig({ ...original, templates: { ...(original.templates || {}), [tipo]: txt } });
        toast('Texto salvo como padrão para os próximos torneios.');
        return false;
      }) },
      { label: 'Copiar texto', kind: 'ghost', onClick: () => { copyText(q('#w_msg').value, 'Mensagem copiada'); return false; } },
      { label: 'Fechar', kind: 'ghost' },
    ],
    onOpen: (el) => {
      elRef = el;
      el.querySelector('.modal-f').insertAdjacentHTML('afterbegin', `<a id="w_go" class="btn btn-primary" href="#" target="_blank" rel="noopener">${icon('whats', 16)}<span>Abrir no WhatsApp</span></a>`);
      montar();
      el.addEventListener('change', (e) => { if (e.target.id === 'w_tipo' || e.target.id === 'w_dest') montar(); });
      el.addEventListener('input', (e) => { if (e.target.id === 'w_msg') linkar(); });
    },
  });
}

/* ---------- CSV ---------- */
function exportarCSV(t) {
  const cab = ['Categoria', 'Situação', 'Atleta 1', 'Telefone 1', 'Atleta 2', 'Telefone 2', 'Valor', 'Pago', 'Forma', 'Data do pagamento', 'Autorização de menor', 'Inscrita em'];
  const rows = [cab];
  const ins = inscDe(t.id).sort((a, b) => (catDe(t, a.categoriaId)?.nome || '').localeCompare(catDe(t, b.categoriaId)?.nome || '', 'pt-BR') || String(a.criadoEm).localeCompare(String(b.criadoEm)));
  for (const i of ins) {
    rows.push([catDe(t, i.categoriaId)?.nome || '', { inscrita: 'Inscrita', espera: 'Lista de espera', cancelada: 'Cancelada', wo: 'WO' }[i.status] || i.status, i.atleta1?.nome, fmtPhone(i.atleta1?.telefone), i.atleta2?.nome, fmtPhone(i.atleta2?.telefone),
      Number(i.valor || 0).toFixed(2).replace('.', ','), i.pago ? 'Sim' : 'Não', i.pago ? R.formaLabel(i.forma) : '', i.pago ? fmtDate(i.pagoEm) : '', [i.atleta1, i.atleta2].some(atletaMenor) ? (i.autorizacaoMenor ? 'Recebida' : 'Pendente') : '', fmtIsoDia(i.criadoEm)]);
  }
  if (rows.length === 1) { toast('Ainda não há inscrições para exportar.', 'warn'); return; }
  exportCSV(`inscricoes-${slug(t.nome)}.csv`, rows);
}

/* ====================================================================================
   ABA CHAVES
   ==================================================================================== */
function elegiveis(t, catId) {
  const todas = inscDe(t.id).filter((i) => i.categoriaId === catId && ATIVAS.includes(i.status)).sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)) || String(a.id).localeCompare(String(b.id)));
  const ok = todas.filter((i) => !t.exigirPagamento || i.pago || !(Number(i.valor) > 0));
  return { todas, ok, fora: todas.filter((i) => !ok.includes(i)) };
}
function abaChaves(t) {
  const cats = t.categorias || [];
  if (!cats.length) return `<div class="card"><div class="card-b">${empty('Sem categorias', 'Cadastre categorias e inscreva duplas para montar as chaves.', btn('Editar torneio', { act: 'editar', kind: 'primary', ic: 'edit', data: { id: t.id } }))}</div></div>`;
  if (!catSel || !cats.some((c) => c.id === catSel)) catSel = cats[0].id;
  const cat = catDe(t, catSel);
  const opts = cats.map((c) => ({ id: c.id, label: `${c.nome}${t.chaves?.[c.id] ? ' ✓' : ''}` }));
  const topo = `<div class="toolbar">${segmented(opts, catSel, 'c')}<span class="grow"></span>${btn('Copiar resultados do torneio', { act: 'copiarTudo', ic: 'copy' })}</div>`;
  const chave = t.chaves?.[catSel];
  const { todas, ok, fora } = elegiveis(t, catSel);
  const insMap = new Map(inscDe(t.id).map((i) => [i.id, i]));
  if (!chave) {
    let aviso = '';
    if (fora.length) aviso = `<div class="alert alert-warn" style="margin-top:10px">${icon('alert', 18)}<div>${fora.length} dupla(s) com pagamento pendente ficarão fora da chave (a opção "só entram duplas com pagamento em dia" está ligada): ${esc(fora.map((i) => duplaNome(i, true)).join('; '))}.</div></div>`;
    const texto = ok.length === 0 ? 'Esta categoria ainda não tem duplas inscritas.' : ok.length === 1 ? 'Só há 1 dupla elegível: não existe jogo para disputar. Aguarde mais inscrições ou junte esta categoria com outra.' : `${ok.length} duplas prontas para a chave.`;
    return topo + `<div class="card"><div class="card-b">${empty(`Chave de ${cat.nome}`, texto, ok.length >= 2 ? btn('Gerar chave', { act: 'gerar', kind: 'primary', ic: 'trophy' }) : btn('Ir para as inscrições', { act: 'irInsc', ic: 'users' }))}${aviso}</div></div>`;
  }
  const nome = (id, curto = true) => duplaNome(insMap.get(id), curto);
  const pg = progresso(chave), pd = podio(chave);
  const foraDaChave = ok.filter((i) => !chave.partidas.some((p) => p.a === i.id || p.b === i.id) && !(chave.grupos || []).some((g) => g.duplas.includes(i.id)));
  const canceladasNaChave = Array.from(insMap.values()).filter((i) => i.categoriaId === catSel && i.status === 'cancelada' && ((chave.grupos || []).some((g) => g.duplas.includes(i.id)) || chave.partidas.some((p) => p.a === i.id || p.b === i.id)) && chave.partidas.some((p) => (p.a === i.id || p.b === i.id) && !p.vencedor && !p.bye));
  const avisos = [];
  if (foraDaChave.length) avisos.push(`<div class="alert alert-warn">${icon('alert', 18)}<div>${foraDaChave.length} dupla(s) inscrita(s) depois da chave ficaram de fora: ${esc(foraDaChave.map((i) => duplaNome(i, true)).join('; '))}. Para incluí-las, refaça a chave.</div></div>`);
  if (canceladasNaChave.length) avisos.push(`<div class="alert alert-danger">${icon('alert', 18)}<div>Dupla cancelada ainda tem jogos pendentes: ${esc(canceladasNaChave.map((i) => duplaNome(i, true)).join('; '))}. Registre WO para ela em cada jogo.</div></div>`);
  const cabec = `<div class="card"><div class="card-b"><div class="row-between"><div><b>${esc(cat.nome)}</b> <span class="muted small">· ${chave.tipo === 'grupos' ? 'Grupos + mata-mata' : 'Eliminatória simples'} · gerada em ${esc(fmtIsoDia(chave.geradaEm))}</span><div class="small muted">${pg.feitos} de ${pg.total} jogos concluídos</div></div>
    <div class="row">${btn('Copiar resultado', { act: 'copiarCat', ic: 'copy' })}${btn('Refazer chave', { act: 'gerar', ic: 'refresh' })}</div></div><div style="margin-top:8px">${bar(pg.feitos, pg.total)}</div></div></div>`;
  return topo + `<div class="stack">${cabec}${avisos.join('')}${podioHTML(pd, nome, chave)}${chave.tipo === 'grupos' ? gruposHTML(chave, nome) : ''}${mataHTML(chave, nome)}</div>`;
}
function podioHTML(pd, nome) {
  if (!pd.campeao) return '';
  const tile = (cls, titulo, nomes) => `<div class="tn-pod ${cls}"><div class="small muted">${titulo}</div><div class="tn-pod-n">${nomes.length ? nomes.map(esc).join('<br>') : '—'}</div></div>`;
  return `<div class="tn-podio">${tile('tn-ouro', `${'Campeã/campeão'}`.replace('Campeã/campeão', 'Campeão'), [nome(pd.campeao, false)])}${tile('tn-prata', 'Vice', pd.vice ? [nome(pd.vice, false)] : [])}${pd.terceiros.length || !pd.completo ? tile('tn-bronze', pd.terceiros.length > 1 ? '3º lugar (semifinalistas)' : '3º lugar', pd.terceiros.map((id) => nome(id, false))) : ''}</div>`;
}
function cardPartida(p, nome, cls = '') {
  if (p.bye) return `<div class="tn-m bye ${cls}"><div class="tn-t"><span class="tn-n" title="${esc(nome(p.a, false))}">${esc(nome(p.a))}</span><span class="pill pill-muted">folga</span></div><div class="tn-t l"><span class="tn-n">BYE (sem adversário)</span></div></div>`;
  const pronta = p.a && p.b && !p.vencedor;
  const lado = (id, placar, side) => {
    const w = p.vencedor && p.vencedor === id, l = p.vencedor && p.vencedor !== id;
    const wo = p.wo === side;
    return `<div class="tn-t${w ? ' w' : ''}${l ? ' l' : ''}"><span class="tn-n" title="${esc(id ? nome(id, false) : '')}">${id ? esc(nome(id)) : '<i class="muted">A definir</i>'}</span>${p.vencedor && isNum(placar) ? `<span class="tn-s">${wo ? 'WO' : esc(placar)}</span>` : ''}</div>`;
  };
  const dis = !p.a || !p.b;
  return `<button type="button" class="tn-m${pronta ? ' pronta' : ''} ${cls}" data-act="partida" data-id="${esc(p.id)}"${dis ? ' disabled' : ''} aria-label="${esc(`${faseLabel(p.fase)}: ${p.a ? nome(p.a, false) : 'a definir'} contra ${p.b ? nome(p.b, false) : 'a definir'}`)}">${lado(p.a, p.placarA, 'a')}${lado(p.b, p.placarB, 'b')}${pronta ? `<div class="tn-hint">Registrar placar</div>` : ''}</button>`;
}
function mataHTML(chave, nome) {
  const ko = chave.partidas.filter((p) => p.fase !== 'grupo');
  if (!ko.length) return '';
  const rodadas = [...new Set(ko.filter((p) => p.fase !== 'terceiro').map((p) => p.rodada))].sort((a, b) => a - b);
  const cols = rodadas.map((r) => {
    const ms = ko.filter((p) => p.rodada === r && p.fase !== 'terceiro');
    const ult = r === rodadas[rodadas.length - 1];
    const t3 = ult ? ko.find((p) => p.fase === 'terceiro') : null;
    return `<div class="tn-col"><div class="tn-col-h">${esc(faseLabel(ms[0].fase))}</div><div class="tn-col-b">${ms.map((p) => cardPartida(p, nome)).join('')}${t3 ? `<div class="tn-t3"><div class="tn-col-h">${esc(faseLabel('terceiro'))}</div>${cardPartida(t3, nome)}</div>` : ''}</div></div>`;
  }).join('');
  return `<section class="card"><header class="card-h"><h2>${chave.tipo === 'grupos' ? 'Fase final (mata-mata)' : 'Chave (mata-mata)'}</h2><div class="small muted">Toque em um jogo para registrar o placar ou WO.</div></header><div class="card-b"><div class="tn-br" id="tn-br"><div class="tn-cols">${cols}</div></div></div></section>`;
}
function gruposHTML(chave, nome) {
  const completo = gruposCompletos(chave);
  return chave.grupos.map((g, gi) => {
    const tab = tabelaGrupo(chave, gi);
    const ms = chave.partidas.filter((p) => p.fase === 'grupo' && p.g === gi);
    const rods = [...new Set(ms.map((p) => p.rodada))];
    const encerrado = ms.every((p) => p.vencedor);
    const linhas = tab.map((r) => `<tr class="${r.pos <= 2 && chave.grupos.length >= 2 ? 'tn-q' : ''}"><td class="num">${r.pos}º</td><td><span title="${esc(nome(r.id, false))}">${esc(nome(r.id))}</span>${r.empate ? ' <span class="pill pill-warn" title="Empate em todos os critérios: decidir por sorteio">empate</span>' : ''}</td><td class="num">${r.pts}</td><td class="num">${r.j}</td><td class="num">${r.v}</td><td class="num">${r.d}</td><td class="num">${r.pp}</td><td class="num">${r.pc}</td><td class="num">${r.saldo > 0 ? '+' : ''}${r.saldo}</td></tr>`).join('');
    return `<section class="card"><header class="card-h"><h2>Grupo ${esc(g.nome)}</h2><div class="small muted">${encerrado ? 'Grupo concluído' : `${ms.filter((p) => p.vencedor).length} de ${ms.length} jogos`}${chave.grupos.length >= 2 ? ' · os 2 primeiros avançam' : ''}</div></header>
      <div class="card-b stack-sm"><div class="scroll-x"><table class="tbl tn-tab"><thead><tr><th class="num">#</th><th>Dupla</th><th class="num" title="Pontos (vitória vale ${PONTOS_VITORIA})">Pts</th><th class="num" title="Jogos">J</th><th class="num" title="Vitórias">V</th><th class="num" title="Derrotas">D</th><th class="num" title="Pontos marcados">PP</th><th class="num" title="Pontos sofridos">PC</th><th class="num" title="Saldo de pontos">SP</th></tr></thead><tbody>${linhas}</tbody></table></div>
      ${rods.map((r) => `<div><div class="tn-col-h">Rodada ${r}</div><div class="tn-gm">${ms.filter((p) => p.rodada === r).map((p) => cardPartida(p, nome)).join('')}</div></div>`).join('')}</div></section>`;
  }).join('') + (!completo && chave.grupos.length >= 2 ? `<div class="alert alert-info">${icon('info', 18)}<div>O mata-mata é montado automaticamente quando todos os jogos dos grupos terminarem.</div></div>` : '');
}

/* ---------- gerar chave ---------- */
async function iniciarGerar(catId) {
  const t = getT(aberto);
  const chave = t.chaves?.[catId];
  if (iniciada(chave)) {
    const ok = await confirmBox({ title: 'Refazer a chave?', danger: true, confirmLabel: 'Apagar e refazer', message: 'Esta categoria já tem jogos com placar registrado. Refazer a chave apaga todos os resultados dela. Isso não pode ser desfeito.' });
    if (!ok) return;
  }
  abrirGerar(t.id, catId);
}
function embaralhar(arr, rnd = Math.random) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function abrirGerar(tid, catId) {
  const t = getT(tid), cat = catDe(t, catId);
  const { ok, fora } = elegiveis(t, catId);
  if (ok.length < 2) { toast(ok.length ? 'Só há 1 dupla elegível: não dá para gerar jogos.' : 'Não há duplas elegíveis nesta categoria.', 'warn', 4500); return; }
  const n = ok.length;
  let ord = ok.map((i) => i.id);
  const insMap = new Map(ok.map((i) => [i.id, i]));
  let elRef;
  const q = (s) => elRef.querySelector(s);
  const manualHTML = () => `<div class="list tn-ord">${ord.map((id, k) => `<div class="li" style="padding:6px 10px"><span class="num" style="width:26px">${k + 1}º</span><div class="grow">${esc(duplaNome(insMap.get(id)))}</div><button type="button" class="btn btn-ghost btn-icon" data-mv="${k}:-1" title="Subir" aria-label="Subir"${k === 0 ? ' disabled' : ''}>${icon('chevD', 16).replace('<svg ', '<svg style="transform:rotate(180deg)" ')}</button><button type="button" class="btn btn-ghost btn-icon" data-mv="${k}:1" title="Descer" aria-label="Descer"${k === ord.length - 1 ? ' disabled' : ''}>${icon('chevD', 16)}</button></div>`).join('')}</div>`;
  const body = `<div class="stack-sm">
    <div class="alert alert-info">${icon('users', 18)}<div><b>${n} dupla(s)</b> entram na chave de ${esc(cat.nome)}.${fora.length ? ` Ficam de fora por pagamento pendente: ${esc(fora.map((i) => duplaNome(i, true)).join('; '))}.` : ''}</div></div>
    <div class="form form-2"><div class="field"><label for="g_tipo">Formato</label><select id="g_tipo"><option value="eliminatoria">Eliminatória simples (mata-mata)</option><option value="grupos">Grupos todos contra todos + fase final</option></select></div>
    <div class="field"><label for="g_seed">Como posicionar as duplas</label><select id="g_seed"><option value="sorteio">Sorteio</option><option value="ordem">Ordem de inscrição (1ª inscrita = cabeça de chave)</option><option value="manual">Escolher cabeças de chave</option></select></div></div>
    <label class="check" id="g_t3w"><input type="checkbox" id="g_t3" checked><span>Incluir disputa de 3º lugar</span></label>
    <div id="g_man" style="display:none"><p class="small muted" style="margin-bottom:6px">Use as setas para ordenar: a dupla em 1º é a cabeça de chave nº 1 e assim por diante.</p><div id="g_manl"></div>${btn('Embaralhar a ordem', { act: 'x', small: true, ic: 'refresh' }).replace('data-act="x"', 'data-shuffle="1"')}</div>
    <div class="alert alert-ok" id="g_prev"></div></div>`;
  modal({
    title: `Gerar chave: ${cat.nome}`, subtitle: t.nome, size: 'md', body,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Gerar chave', kind: 'primary',
      onClick: safe(async () => {
        const tipo = q('#g_tipo').value, seed = q('#g_seed').value;
        let ids;
        if (seed === 'sorteio') ids = embaralhar(ord); else ids = [...ord];
        if (seed === 'ordem') ids = ok.map((i) => i.id);
        const chave = gerarChave(ids, { tipo, terceiro: q('#g_t3').checked });
        chave.seed = seed;
        const atual = getT(tid);
        await salvarChaves(atual, { ...(atual.chaves || {}), [catId]: chave }, atual.status === 'inscricoes' ? { status: 'andamento' } : {});
        toast(`Chave de ${cat.nome} gerada.${atual.status === 'inscricoes' ? ' O torneio passou para "Em andamento".' : ''}`, 'ok', 4500);
        catSel = catId;
        return undefined;
      }),
    }],
    onOpen: (el) => {
      elRef = el;
      const prev = () => {
        const tipo = q('#g_tipo').value;
        q('#g_prev').innerHTML = `${icon('info', 16)} <span>${esc(descreverFormato(n, tipo, q('#g_t3').checked))}</span>`;
        q('#g_t3w').style.display = (tipo === 'eliminatoria' ? n >= 4 : n > 5) ? '' : 'none';
        const man = q('#g_seed').value === 'manual';
        q('#g_man').style.display = man ? '' : 'none';
        if (man) q('#g_manl').innerHTML = manualHTML();
      };
      q('#g_tipo').value = n <= 8 ? 'eliminatoria' : 'grupos';
      prev();
      el.addEventListener('change', prev);
      el.addEventListener('click', (e) => {
        const mv = e.target.closest('[data-mv]');
        if (mv) { const [k, d] = mv.dataset.mv.split(':').map(Number); const j = k + d; if (j >= 0 && j < ord.length) { [ord[k], ord[j]] = [ord[j], ord[k]]; q('#g_manl').innerHTML = manualHTML(); } }
        if (e.target.closest('[data-shuffle]')) { ord = embaralhar(ord); q('#g_manl').innerHTML = manualHTML(); }
      });
    },
  });
}

/* ---------- placar ---------- */
function abrirPartida(catId, pid) {
  const t = getT(aberto);
  const chave = t.chaves?.[catId];
  const p = chave?.partidas.find((x) => x.id === pid);
  if (!p || p.bye || !p.a || !p.b) return;
  const insA = S.get('inscricoes', p.a), insB = S.get('inscricoes', p.b);
  const meta = ['final', 'semi', 'terceiro'].includes(p.fase) ? 21 : 18;
  const tem = !!p.vencedor && !p.auto;
  const tipoIni = p.wo ? `wo${p.wo}` : 'jogo';
  const body = `<div class="stack-sm"><p class="small muted">${esc(faseLabel(p.fase))}${p.fase === 'grupo' ? ` · Grupo ${esc(chave.grupos[p.g].nome)}, rodada ${p.rodada}` : ''} · set único a ${meta} pontos.</p>
    <div class="field"><label for="m_tipo">Resultado</label><select id="m_tipo"><option value="jogo"${tipoIni === 'jogo' ? ' selected' : ''}>Jogo disputado</option><option value="woa"${tipoIni === 'woa' ? ' selected' : ''}>WO: ${esc(nomeLongo(insA))} não compareceu</option><option value="wob"${tipoIni === 'wob' ? ' selected' : ''}>WO: ${esc(nomeLongo(insB))} não compareceu</option></select></div>
    <div class="form form-2" id="m_pl"><div class="field"><label for="m_a">${esc(duplaNome(insA))}</label><input id="m_a" type="number" min="0" step="1" inputmode="numeric" value="${p.wo ? '' : esc(p.placarA ?? '')}"></div>
    <div class="field"><label for="m_b">${esc(duplaNome(insB))}</label><input id="m_b" type="number" min="0" step="1" inputmode="numeric" value="${p.wo ? '' : esc(p.placarB ?? '')}"></div></div>
    <p class="hint" id="m_h">Não existe empate: alguém precisa vencer o set.</p></div>`;
  const grava = async (res) => {
    const atual = getT(aberto);
    const ch = S.clone(atual.chaves[catId]);
    const perdidos = aplicarResultado(ch, pid, res);
    if (perdidos > 0) {
      const ok = await confirmBox({ title: 'Alterar resultado', danger: true, confirmLabel: 'Apagar e continuar', message: `Esta mudança altera os adversários dos jogos seguintes e apaga ${perdidos} resultado(s) já registrado(s) neles. Continuar?` });
      if (!ok) return false;
    }
    await salvarChaves(atual, { ...atual.chaves, [catId]: ch });
    const pd = podio(ch);
    if (pd.campeao && pd.completo) toast(`Campeão de ${catDe(atual, catId)?.nome}: ${duplaNome(S.get('inscricoes', pd.campeao), true)}`, 'ok', 5000);
    else toast(res ? 'Resultado salvo.' : 'Resultado removido.');
    return undefined;
  };
  modal({
    title: 'Registrar resultado', subtitle: t.nome, size: 'sm', body,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, ...(tem || p.wo ? [{ label: 'Limpar resultado', kind: 'ghost', onClick: safe(() => grava(null)) }] : []), {
      label: 'Salvar resultado', kind: 'primary',
      onClick: safe(async (close, el) => {
        const tipo = el.querySelector('#m_tipo').value;
        if (tipo === 'jogo') {
          const a = el.querySelector('#m_a').value, b = el.querySelector('#m_b').value;
          if (a === '' || b === '') { toast('Informe os pontos das duas duplas.', 'warn'); return false; }
          if (Number(a) === Number(b)) { toast('Empate não vale: alguém precisa vencer o set. Corrija o placar.', 'warn'); return false; }
          return grava({ tipo: 'jogo', placarA: Number(a), placarB: Number(b) });
        }
        return grava({ tipo: 'wo', lado: tipo === 'woa' ? 'a' : 'b' });
      }),
    }],
    onOpen: (el) => {
      const sync = () => { const wo = el.querySelector('#m_tipo').value !== 'jogo'; el.querySelectorAll('#m_a,#m_b').forEach((x) => { x.disabled = wo; }); el.querySelector('#m_h').textContent = wo ? 'WO: a partida vale 1x0 para a dupla presente e a dupla que faltou é eliminada do torneio.' : 'Não existe empate: alguém precisa vencer o set.'; };
      el.addEventListener('change', sync); sync();
    },
  });
}
const nomeLongo = (i) => duplaNome(i, true);

/* ---------- texto para WhatsApp ---------- */
function textoCategoria(t, cat, chave) {
  const insMap = new Map(inscDe(t.id).map((i) => [i.id, i]));
  const nome = (id) => (id ? duplaNome(insMap.get(id), true) : 'a definir');
  const L = [`*${t.nome}* - ${cat.nome}`];
  if (!chave) { L.push('Chave ainda não gerada.'); return L.join('\n'); }
  const pd = podio(chave);
  if (pd.campeao) { L.push(`Campeão: ${nome(pd.campeao)}`); L.push(`Vice: ${nome(pd.vice)}`); if (pd.terceiros.length) L.push(`3º lugar: ${pd.terceiros.map(nome).join(' e ')}`); }
  else L.push('Torneio em andamento.');
  const placar = (p) => (p.wo ? `${nome(p.a)} x ${nome(p.b)} (WO de ${nome(p.wo === 'a' ? p.a : p.b)})` : `${nome(p.a)} ${p.placarA} x ${p.placarB} ${nome(p.b)}`);
  if (chave.tipo === 'grupos') {
    chave.grupos.forEach((g, gi) => {
      L.push('', `*Grupo ${g.nome}*`);
      tabelaGrupo(chave, gi).forEach((r) => L.push(`${r.pos}º ${nome(r.id)} - ${r.pts} pts, ${r.v}V ${r.d}D, saldo ${r.saldo > 0 ? '+' : ''}${r.saldo}`));
      chave.partidas.filter((p) => p.fase === 'grupo' && p.g === gi && p.vencedor).forEach((p) => L.push(`  ${placar(p)}`));
    });
  }
  const ko = chave.partidas.filter((p) => p.fase !== 'grupo' && !p.bye && p.a && p.b);
  if (ko.length) {
    const fases = [...new Set(ko.map((p) => p.fase))];
    for (const f of fases) {
      const ms = ko.filter((p) => p.fase === f);
      L.push('', `*${faseLabel(f)}*`);
      ms.forEach((p) => L.push(p.vencedor ? `  ${placar(p)}` : `  ${nome(p.a)} x ${nome(p.b)}`));
    }
  }
  return L.join('\n');
}

/* ====================================================================================
   ABA FINANCEIRO
   ==================================================================================== */
function abaFinanceiro(t, r) {
  const desp = despesasDe(t.id).sort((a, b) => String(b.vencimento).localeCompare(String(a.vencimento)));
  const reemb = reembolsosDe(t.id);
  const despPagas = round2(sum(desp.filter((d) => d.status === 'pago'), (d) => d.valor));
  const despPrev = round2(sum(desp.filter((d) => d.status !== 'pago'), (d) => d.valor));
  const reembolsado = round2(sum(reemb, (d) => d.valor));
  const recebido = round2(r.arrecadado - r.aDevolver); // dinheiro que realmente fica com a arena
  const resultado = round2(recebido - despPagas);
  const custos = round2(despPagas + despPrev);
  const pagantes = r.ativas.filter((i) => Number(i.valor) > 0);
  const taxaRef = pagantes.length ? round2(sum(pagantes, (i) => i.valor) / pagantes.length) : Number(t.taxaPorDupla) || 0;
  const ptoEq = custos > 0 && taxaRef > 0 ? Math.ceil(custos / taxaRef) : 0;
  const faltam = Math.max(0, ptoEq - pagantes.length);
  const faltantes = r.ins.filter((i) => i.pago && Number(i.valor) > 0 && !(S.get('lancamentos', `lt_${i.id}`)?.status === 'pago' && Number(S.get('lancamentos', `lt_${i.id}`)?.valor) === Number(i.valor)));
  const kpis = `<div class="grid g4" style="margin-bottom:14px">
    ${kpi({ label: 'Arrecadado', value: money(recebido), sub: `${r.pagasN} dupla(s) pagas${r.aDevolver > 0 ? ` · ${money(r.aDevolver)} a devolver` : ''}`, icon: 'cash', kind: 'ok' })}
    ${kpi({ label: 'A receber', value: money(r.aReceber), sub: `${r.pendentes.length} dupla(s) pendente(s)`, icon: 'clock', kind: r.aReceber > 0 ? 'warn' : '' })}
    ${kpi({ label: 'Despesas', value: money(despPagas), sub: despPrev > 0 ? `${money(despPrev)} ainda a pagar` : 'tudo pago', icon: 'receipt', kind: 'danger' })}
    ${kpi({ label: 'Resultado', value: money(resultado), sub: `se todos pagarem: ${money(round2(r.previsto - r.aDevolver - custos))}`, icon: 'chart', kind: resultado >= 0 ? 'brand' : 'danger' })}
  </div>`;
  let eq = '';
  if (custos <= 0) eq = '<p class="muted small">Lance as despesas do torneio (arbitragem, troféus, comida) para calcular o ponto de equilíbrio.</p>';
  else if (taxaRef <= 0) eq = '<p class="muted small">Com taxa zero (cortesia) não há ponto de equilíbrio: o torneio gera só despesa.</p>';
  else eq = `<div class="row-between"><span>Despesas totais ${money(custos)} ÷ ${money(taxaRef)} por dupla</span><b>${ptoEq} dupla(s) pagante(s)</b></div><div style="margin:8px 0 4px">${bar(Math.min(pagantes.length, ptoEq), ptoEq, faltam ? 'warn' : 'brand')}</div><div class="small ${faltam ? 'warn-t' : 'ok-t'}">${faltam ? `Você tem ${pagantes.length} dupla(s) e precisa de ${ptoEq}: faltam ${faltam} para cobrir os custos.` : `Custos cobertos: ${pagantes.length} dupla(s) inscritas, equilíbrio em ${ptoEq}.`}</div>`;
  const porCat = (t.categorias || []).map((c) => {
    const a = r.ativas.filter((i) => i.categoriaId === c.id);
    return `<tr><td>${esc(c.nome)}</td><td class="num">${a.length}</td><td class="num">${money(sum(a, (i) => i.valor))}</td><td class="num">${money(sum(a.filter((i) => i.pago), (i) => i.valor))}</td><td class="num">${money(sum(a.filter((i) => !i.pago), (i) => i.valor))}</td></tr>`;
  }).join('');
  const linhasDesp = desp.length ? desp.map((d) => `<div class="li tn-insc"><div class="grow"><b>${esc(d.descricao)}</b><div class="small muted">${d.status === 'pago' ? `Pago em ${esc(fmtDate(d.pagoEm))}${d.forma ? ` (${esc(R.formaLabel(d.forma))})` : ''}` : `Vence em ${esc(fmtDate(d.vencimento))}`}${d.fornecedor ? ` · ${esc(d.fornecedor)}` : ''}</div></div><b class="num">${money(d.valor)}</b>${d.status === 'pago' ? pill('Pago', 'ok') : pill('A pagar', 'warn')}<div class="tn-acts">${btn('', { act: 'editarDesp', ic: 'edit', small: true, title: 'Editar despesa', data: { id: d.id } })}${btn('', { act: 'excluirDesp', ic: 'trash', small: true, title: 'Excluir despesa', data: { id: d.id } })}</div></div>`).join('') : `<div class="card-b">${empty('Nenhuma despesa lançada', 'Use os atalhos acima para lançar arbitragem, troféus, comida e outros gastos do torneio.')}</div>`;
  const alertaCaixa = faltantes.length ? `<div class="alert alert-warn" style="margin-bottom:12px">${icon('alert', 18)}<div class="grow">${faltantes.length} inscrição(ões) paga(s) ainda não estão lançadas no caixa (Financeiro).</div>${btn('Lançar no caixa', { act: 'syncCaixa', small: true, kind: 'primary' })}</div>` : '';
  return alertaCaixa + kpis + `<div class="grid g2">
    ${section('Ponto de equilíbrio', eq)}
    ${section('Por categoria', `<div class="scroll-x"><table class="tbl"><thead><tr><th>Categoria</th><th class="num">Duplas</th><th class="num">Previsto</th><th class="num">Recebido</th><th class="num">A receber</th></tr></thead><tbody>${porCat || '<tr><td colspan="5" class="muted">Sem categorias.</td></tr>'}</tbody></table></div>${reembolsado > 0 ? `<p class="small muted" style="margin-top:8px">Reembolsos já devolvidos: ${esc(money(reembolsado))} (já descontados do caixa).</p>` : ''}`, '', 'card-flush')}
  </div>
  <div style="margin-top:16px">${section('Despesas do torneio', `<div class="chips" style="margin-bottom:10px">${DESP_RAPIDAS.map((d) => `<button type="button" class="chip" data-act="despRapida" data-nome="${esc(d)}">+ ${esc(d)}</button>`).join('')}</div><div class="list">${linhasDesp}</div>`, btn('Nova despesa', { act: 'despRapida', ic: 'plus', small: true }))}</div>`;
}
function abrirDespesa(tid, { id, nome } = {}) {
  const t = getT(tid), ed = id ? S.get('lancamentos', id) : null;
  formModal({
    title: ed ? 'Editar despesa' : 'Nova despesa do torneio', subtitle: t.nome, size: 'md', submitLabel: 'Salvar despesa',
    fields: [
      { name: 'descricao', label: 'Descrição', required: true, span: 2, placeholder: 'Ex.: Arbitragem' },
      { name: 'valor', type: 'money', label: 'Valor', required: true },
      { name: 'data', type: 'date', label: 'Data', required: true },
      { name: 'fornecedor', label: 'Fornecedor (opcional)' },
      { name: 'forma', type: 'select', label: 'Forma de pagamento', options: R.FORMAS },
      { name: 'pago', type: 'checkbox', label: 'Já foi pago', span: 2 },
    ],
    values: ed ? { descricao: ed.descricao, valor: Number(ed.valor).toFixed(2), data: ed.status === 'pago' ? ed.pagoEm : ed.vencimento, fornecedor: ed.fornecedor || '', forma: ed.forma || 'pix', pago: ed.status === 'pago' } : { descricao: nome && nome !== 'Outros' ? nome : '', data: today(), forma: 'pix', pago: true, fornecedor: '' },
    onSave: safe(async (v) => {
      if (!(v.valor > 0)) { toast('Informe o valor da despesa.', 'warn'); return false; }
      const doc = { ...(ed ? S.clone(ed) : {}), tipo: 'despesa', origem: 'torneio', categoria: 'Torneios', descricao: v.descricao, valor: v.valor, vencimento: v.data, status: v.pago ? 'pago' : 'previsto', forma: v.forma, refId: t.id };
      if (v.fornecedor) doc.fornecedor = v.fornecedor; else delete doc.fornecedor;
      if (v.pago) doc.pagoEm = v.data; else delete doc.pagoEm;
      await S.save('lancamentos', doc);
      toast('Despesa salva.');
      return undefined;
    }),
  });
}

/* ====================================================================================
   ABA REGULAMENTO
   ==================================================================================== */
function abaRegulamento(t) {
  return `<div class="card"><div class="card-b stack-sm">
    <p class="small muted">Texto livre do regulamento. Edite à vontade, salve e copie para enviar no grupo de WhatsApp.</p>
    <div class="field"><label for="tn-reg">Regulamento</label><textarea id="tn-reg" rows="22" class="copybox">${esc(t.regras || '')}</textarea></div>
    <div class="row">${btn('Salvar regulamento', { act: 'salvarReg', kind: 'primary', ic: 'check' })}${btn('Copiar', { act: 'copiarReg', ic: 'copy' })}${btn('Usar modelo padrão', { act: 'modeloReg', ic: 'file' })}</div></div></div>`;
}

/* ====================================================================================
   AÇÕES
   ==================================================================================== */
const ACT = {
  novo: () => abrirFormTorneio(),
  abrir: (el) => { aberto = el.dataset.id; aba = 'inscricoes'; catSel = null; fCat = 'todas'; fSt = 'ativas'; qInsc = ''; redraw(); window.scrollTo(0, 0); },
  voltar: () => { aberto = null; redraw(); },
  editar: (el) => abrirFormTorneio(el.dataset.id || aberto),
  excluirT: (el) => excluirTorneio(el.dataset.id),
  cancelarT: (el) => cancelarTorneio(el.dataset.id),
  status: async (el) => {
    const t = getT(aberto), to = el.dataset.to;
    if (to === 'encerrado') {
      const pend = resumoT(t).pendentes.length;
      const ok = await confirmBox({ title: 'Encerrar torneio', confirmLabel: 'Encerrar', message: `Encerrar "${t.nome}"?${pend ? ` Ainda há ${pend} pagamento(s) pendente(s).` : ''} Você pode reabrir depois.` });
      if (!ok) return;
    }
    await S.patch('torneios', t.id, { status: to });
    toast(`Torneio: ${STATUS_T[to].toLowerCase()}.`);
  },
  novaDupla: (el) => abrirFormDupla({ torneioId: aberto, categoriaId: el.dataset.cat }),
  editarDupla: (el) => abrirFormDupla({ torneioId: aberto, inscricaoId: el.dataset.id }),
  baixa: (el) => abrirBaixa(el.dataset.id),
  desfazerPgto: (el) => desfazerPagamento(el.dataset.id),
  cancelarInsc: (el) => cancelarInscricao(el.dataset.id),
  reativar: (el) => reativar(el.dataset.id),
  chamar: (el) => chamarDaEspera(el.dataset.id),
  reembolso: (el) => abrirReembolso(el.dataset.id),
  whats: (el) => abrirWhats(el.dataset.id),
  csv: () => exportarCSV(getT(aberto)),
  irInsc: () => { aba = 'inscricoes'; fCat = catSel || 'todas'; redraw(); },
  gerar: () => iniciarGerar(catSel),
  partida: (el) => abrirPartida(catSel, el.dataset.id),
  copiarCat: () => { const t = getT(aberto); return copyText(textoCategoria(t, catDe(t, catSel), t.chaves?.[catSel]), 'Resultado copiado. Cole no WhatsApp.'); },
  copiarTudo: () => {
    const t = getT(aberto);
    const txt = (t.categorias || []).filter((c) => t.chaves?.[c.id]).map((c) => textoCategoria(t, c, t.chaves[c.id])).join('\n\n----------\n\n');
    if (!txt) { toast('Nenhuma chave gerada ainda.', 'warn'); return; }
    return copyText(txt, 'Resultados copiados. Cole no WhatsApp.');
  },
  despRapida: (el) => abrirDespesa(aberto, { nome: el.dataset.nome }),
  editarDesp: (el) => abrirDespesa(aberto, { id: el.dataset.id }),
  excluirDesp: async (el) => {
    const d = S.get('lancamentos', el.dataset.id);
    if (!d) return;
    const ok = await confirmBox({ title: 'Excluir despesa', danger: true, confirmLabel: 'Excluir', message: `Excluir a despesa "${d.descricao}" de ${money(d.valor)}?` });
    if (ok) { await S.remove('lancamentos', d.id); toast('Despesa excluída.'); }
  },
  syncCaixa: async () => {
    const t = getT(aberto);
    let n = 0;
    for (const i of inscDe(t.id)) {
      if (!i.pago || !(Number(i.valor) > 0)) continue;
      const l = S.get('lancamentos', `lt_${i.id}`);
      if (l && l.status === 'pago' && Number(l.valor) === Number(i.valor)) continue;
      await gravarReceita(t, { ...i, pagoEm: i.pagoEm || today() }); n++;
    }
    toast(`${n} inscrição(ões) lançada(s) no caixa.`);
  },
  salvarReg: async () => { const v = rootRef.querySelector('#tn-reg').value; await S.patch('torneios', aberto, { regras: v }); toast('Regulamento salvo.'); },
  copiarReg: () => copyText(rootRef.querySelector('#tn-reg').value, 'Regulamento copiado.'),
  modeloReg: async () => {
    const t = getT(aberto);
    if ((rootRef.querySelector('#tn-reg').value || '').trim()) {
      const ok = await confirmBox({ title: 'Usar modelo padrão', danger: true, confirmLabel: 'Substituir texto', message: 'O texto atual do regulamento será substituído pelo modelo padrão (com os dados deste torneio). Continuar?' });
      if (!ok) return;
    }
    await S.patch('torneios', t.id, { regras: regulamentoPadrao(t) });
    toast('Modelo padrão aplicado. Revise e ajuste o que precisar.');
  },
};

/* ====================================================================================
   VIEW
   ==================================================================================== */
export const view = {
  id: 'torneios', label: 'Torneios', icon: 'trophy', group: 'Quadras e eventos',
  badge() {
    const ts = new Map(S.all('torneios').map((t) => [t.id, t]));
    let n = 0;
    for (const i of S.all('inscricoes')) {
      const t = ts.get(i.torneioId);
      if (!t || t.cancelado || t.status === 'encerrado') continue;
      if (pendente(i)) n++;
    }
    return n;
  },
  render(root) {
    rootRef = root;
    const t = aberto ? getT(aberto) : null;
    if (aberto && !t) aberto = null;
    const sc = root.querySelector('#tn-br')?.scrollLeft || 0;
    root.innerHTML = t ? `<div class="tn">${detalheHTML(t)}</div>` : `<div class="tn">${listaHTML()}</div>`;
    const br = root.querySelector('#tn-br');
    if (br && sc) br.scrollLeft = sc;
    if (bound.has(root)) return;
    bound.add(root);
    on(root, 'click', '[data-act]', (ev, el) => { const fn = ACT[el.dataset.act]; if (fn) { ev.stopPropagation(); safe(fn)(el, ev); } });
    on(root, 'click', '[data-tab]', (ev, el) => { aba = el.dataset.tab; redraw(); });
    on(root, 'click', '[data-f]', (ev, el) => { fLista = el.dataset.f; redraw(); });
    on(root, 'click', '[data-c]', (ev, el) => { catSel = el.dataset.c; redraw(); });
    root.addEventListener('change', (e) => {
      if (e.target.id === 'tn-fcat') { fCat = e.target.value; redraw(); }
      if (e.target.id === 'tn-fst') { fSt = e.target.value; redraw(); }
    });
    root.addEventListener('input', debounce((e) => {
      if (e.target.id === 'tn-q') { qInsc = e.target.value; const t2 = aberto && getT(aberto); const box = root.querySelector('#tn-res'); if (t2 && box) box.innerHTML = listaInscHTML(t2); }
    }, 120));
  },
};

export const css = `
.tn-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 16px; }
.tn-card { cursor: pointer; transition: border-color .12s; }
.tn-card:hover { border-color: var(--brand); }
.tn-card h3 { font-size: 20px; }
.tn-insc { flex-wrap: wrap; align-items: flex-start; }
.tn-insc .grow { min-width: 200px; }
.tn-acts { display: flex; gap: 6px; flex-wrap: wrap; margin-left: auto; align-items: center; }
.tn-acts .btn, .tn .tn-pick, .tn-ord .btn { min-height: 36px; }
.tn-acts .btn-icon, .tn-acts .btn:has(svg:only-child) { min-width: 36px; }
.tn-at { border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px 12px; margin: 0 0 12px; min-width: 0; }
.tn-at legend { font: 600 15px var(--f-display); letter-spacing: .06em; text-transform: uppercase; color: var(--brand-2); padding: 0 6px; }
.tn-sr { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.tn-pick { text-align: left; background: var(--surface-2); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; cursor: pointer; font: inherit; color: var(--ink); }
.tn-pick:hover { border-color: var(--brand); }
.tn-catrow { display: grid; grid-template-columns: minmax(0, 1fr) 130px 40px; gap: 10px; align-items: end; margin-bottom: 8px; }
.tn-catrow .btn { min-height: 38px; min-width: 38px; }
@media (max-width: 520px) { .tn-catrow { grid-template-columns: minmax(0, 1fr) 100px 40px; gap: 6px; } }
.tn-podio { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 640px) { .tn-podio { grid-template-columns: minmax(0, 1fr); } }
.tn-pod { border: 1px solid var(--line-2); border-radius: 12px; padding: 12px 14px; background: var(--surface); }
.tn-pod-n { font: 600 19px/1.2 var(--f-display); margin-top: 2px; overflow-wrap: anywhere; }
.tn-ouro { background: var(--sun-soft); border-color: var(--sun); }
.tn-prata { background: var(--surface-2); }
.tn-bronze { background: var(--warn-soft); }
.tn-br { overflow-x: auto; padding-bottom: 8px; scroll-snap-type: x proximity; }
.tn-cols { display: flex; gap: 18px; align-items: stretch; width: max-content; min-width: 100%; }
.tn-col { display: flex; flex-direction: column; width: 232px; flex: none; scroll-snap-align: start; }
.tn-col-h { font: 600 12px var(--f-body); letter-spacing: .07em; text-transform: uppercase; color: var(--muted); margin-bottom: 8px; }
.tn-col-b { display: flex; flex-direction: column; justify-content: space-around; gap: 12px; flex: 1; }
.tn-t3 { margin-top: 18px; }
.tn-m { display: block; width: 100%; text-align: left; background: var(--surface); border: 1px solid var(--line-2); border-radius: 10px; padding: 0; cursor: pointer; font: inherit; color: var(--ink); overflow: hidden; }
.tn-m:disabled { cursor: default; opacity: .85; }
.tn-m.pronta { border-color: var(--brand); box-shadow: 0 0 0 1px var(--brand) inset; }
.tn-m.bye { opacity: .65; cursor: default; }
.tn-m:not(:disabled):not(.bye):hover { border-color: var(--brand); }
.tn-t { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 10px; min-height: 40px; font-size: 14px; }
.tn-t + .tn-t { border-top: 1px solid var(--line); }
.tn-t .tn-n { min-width: 0; overflow-wrap: anywhere; }
.tn-t.w { background: var(--brand-soft); font-weight: 600; }
.tn-t.l { color: var(--muted); }
.tn-s { font: 600 16px var(--f-display); font-variant-numeric: tabular-nums; }
.tn-hint { font-size: 11.5px; color: var(--brand-2); background: var(--surface-2); padding: 3px 10px; border-top: 1px solid var(--line); }
:root[data-theme="dark"] .tn-hint { color: var(--brand); }
.tn-gm { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr)); gap: 10px; }
.tn-tab tr.tn-q td { background: var(--brand-soft); }
.tn-tab td, .tn-tab th { padding: 8px 10px; }
`;
