// Camada de dados. Usa o banco da plataforma (capability "db"); se não estiver
// disponível, cai para um modo local (localStorage) com a mesma interface.
import { uid } from './util.js';

export const COLS = [
  'alunos', 'planos', 'turmas', 'professores', 'mensalidades', 'produtos', 'movimentos',
  'alunoItens', 'presencas', 'reservas', 'torneios', 'inscricoes', 'lancamentos',
  'aulasExperimentais', 'listaEspera', 'avisos', 'config',
];

const cache = Object.fromEntries(COLS.map((c) => [c, new Map()]));
const listeners = new Set();
const unsubs = [];
let db = null;
let queued = false;

export const state = { mode: 'loading', loaded: new Set(), slow: false, error: null, ready: false };

const notify = () => {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  });
};
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export const all = (col) => Array.from(cache[col].values());
export const get = (col, id) => cache[col].get(id) || null;
export const clone = (o) => (o == null ? o : structuredClone(o));

// ---------- modo local ----------
const LS = 'arena_gestao_v1:';
const lsLoad = () => {
  for (const c of COLS) {
    try {
      const raw = localStorage.getItem(LS + c);
      if (raw) JSON.parse(raw).forEach((d) => cache[c].set(d.id, d));
    } catch { /* sem storage: segue em memória */ }
  }
};
const lsSave = (c) => {
  try { localStorage.setItem(LS + c, JSON.stringify(all(c))); } catch { /* ignora */ }
};

// ---------- fila de escrita por documento ----------
const chains = new Map();
const enqueue = (key, task) => {
  const prev = chains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  chains.set(key, next);
  next.finally(() => { if (chains.get(key) === next) chains.delete(key); });
  return next;
};

const stripMeta = (o) => {
  const { id, ...rest } = o;
  return JSON.parse(JSON.stringify(rest)); // remove undefined
};

export async function init() {
  let dbp = null;
  try { dbp = await Promise.race([self.claude?.use?.('db'), new Promise((r) => setTimeout(() => r(null), 8000))]); } catch { dbp = null; }
  db = dbp || null;
  if (!db) {
    state.mode = 'local';
    lsLoad();
    state.ready = true;
    notify();
    return;
  }
  state.mode = 'db';
  const slowTimer = setTimeout(() => { if (!state.ready) { state.slow = true; notify(); } }, 10000);
  await new Promise((resolve) => {
    let finished = false;
    const done = () => { if (!finished) { finished = true; clearTimeout(slowTimer); state.ready = true; resolve(); notify(); } };
    COLS.forEach((c) => {
      const un = db.collection(c).onSnapshot(
        (snap) => {
          const m = new Map();
          snap.docs.forEach((d) => m.set(d.id, { id: d.id, ...d.data() }));
          cache[c] = m;
          if (!snap.metadata.fromCache) state.loaded.add(c);
          if (state.loaded.size >= COLS.length) done();
          notify();
        },
        (err) => { state.error = err; state.loaded.add(c); if (state.loaded.size >= COLS.length) done(); notify(); },
      );
      unsubs.push(un);
    });
    // não trava a interface se algum snapshot demorar
    setTimeout(done, 12000);
  });
}

// ---------- escrita ----------
export async function save(col, obj) {
  const rec = { ...obj };
  if (!rec.id) rec.id = uid(col.slice(0, 2));
  rec.atualizadoEm = new Date().toISOString();
  if (!rec.criadoEm) rec.criadoEm = rec.atualizadoEm;
  cache[col].set(rec.id, rec);
  notify();
  if (!db) { lsSave(col); return rec; }
  await enqueue(col + '/' + rec.id, () => db.doc(`${col}/${rec.id}`).set(stripMeta(rec)));
  return rec;
}

export async function patch(col, id, fields) {
  const cur = get(col, id);
  if (!cur) return null;
  return save(col, { ...clone(cur), ...fields });
}

export async function remove(col, id) {
  cache[col].delete(id);
  notify();
  if (!db) { lsSave(col); return; }
  await enqueue(col + '/' + id, () => db.doc(`${col}/${id}`).delete());
}

// grava vários documentos em sequência, com progresso (evita estourar limite de chamadas)
export async function saveMany(col, objs, onProgress) {
  let i = 0;
  for (const o of objs) {
    await save(col, o);
    i++;
    if (onProgress && (i % 5 === 0 || i === objs.length)) onProgress(i, objs.length);
    if (db && i % 20 === 0) await new Promise((r) => setTimeout(r, 250));
  }
}

export async function removeMany(col, ids, onProgress) {
  let i = 0;
  for (const id of ids) {
    await remove(col, id);
    i++;
    if (onProgress && (i % 5 === 0 || i === ids.length)) onProgress(i, ids.length);
    if (db && i % 20 === 0) await new Promise((r) => setTimeout(r, 250));
  }
}

// ---------- configuração (documento único) ----------
export const DEFAULT_TEMPLATES = {
  lembrete: 'Oi, {nome}! Passando para avisar que a mensalidade de {mes} da {arena}, no valor de {valor}, vence em {vencimento}. Para pagar, use o Pix: {pix}. Qualquer dúvida, é só responder esta mensagem.',
  hoje: '{nome}, a mensalidade de {mes} da {arena} ({valor}) vence hoje. Pix: {pix}. Se já pagou, pode desconsiderar e obrigado!',
  atraso3: 'Oi, {nome}! Não identificamos o pagamento da mensalidade de {mes} da {arena}, que venceu em {vencimento}. Se foi esquecimento, o Pix é {pix}. Se já pagou, nos envie o comprovante, por favor.',
  atraso10: '{nome}, a mensalidade de {mes} da {arena} está em aberto desde {vencimento}. Valor atualizado hoje: {valor_atualizado} (mensalidade {principal}, multa {multa}, juros {juros}). Pix: {pix}. Se precisar combinar outra data, responda esta mensagem e a gente resolve.',
  pagamento: 'Pagamento de {mes} recebido, {nome}. Obrigado! Valor: {valor}.',
  uniformePronto: 'Oi, {nome}! Seu uniforme da {arena} chegou e já está disponível para retirada.',
};

export const DEFAULT_CONFIG = {
  id: 'main',
  arena: 'Minha Arena',
  cidade: '',
  endereco: '',
  whatsapp: '',
  pix: '',
  tipoRecebedor: 'pf', // 'pf' (pessoa física) | 'cnpj' (Pix Automático exige CNPJ)
  modalidades: ['Futevôlei', 'Beach tênis', 'Vôlei de praia'],
  niveis: ['Estreante', 'Iniciante', 'Intermediário', 'Avançado'],
  quadras: [], // [{id, nome, modalidades:[...]}]
  precoHoraNormal: 90,
  precoHoraPico: 120,
  picoInicio: '17:00',
  picoFim: '22:00',
  horaAbertura: '06:00',
  horaFechamento: '23:00',
  multaPct: 2, // trava máxima de 2% (CDC)
  jurosMesPct: 1,
  descontoPontualidadePct: 0,
  diasTolerancia: 3,
  diaVencimentoPadrao: 10,
  bloquearAposDias: 15,
  primeiroMes: 'proporcional', // 'proporcional' | 'cheio' | 'proximo'
  valorMatricula: 0,
  capacidadeTurma: 6,
  minimoTurma: 2,
  reposicaoValidadeDias: 30,
  trancamentoMaxDias: 30,
  trocaUniformeDias: 15,
  reservaCancelamentoHoras: 24,
  reservaMultaPct: 50,
  atestadoAlertaDias: 30,
  atestadoValidadeMeses: 12,
  categoriasDespesa: ['Aluguel do terreno', 'Areia e manutenção da quadra', 'Rede e bolas', 'Energia e iluminação', 'Professores', 'Marketing', 'Impostos e taxas', 'Compra de uniformes', 'Outros'],
  templates: DEFAULT_TEMPLATES,
  onboarded: false,
};
export const config = () => {
  const c = { ...DEFAULT_CONFIG, ...(get('config', 'main') || {}) };
  c.templates = { ...DEFAULT_TEMPLATES, ...(c.templates || {}) };
  return c;
};
export const saveConfig = (c) => save('config', { ...c, id: 'main' });

export async function wipe(cols = COLS.filter((c) => c !== 'config')) {
  for (const c of cols) await removeMany(c, Array.from(cache[c].keys()));
}
