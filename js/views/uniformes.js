// Uniformes e estoque: diferencial do produto. Controla quem tem uniforme, tamanhos, pedidos, entrega, estoque, compras e trocas.
// Saldo de estoque é SEMPRE derivado dos movimentos (livro-razão): nada edita saldo direto.
import * as S from '../store.js';
import * as nav from '../nav.js';
import { esc, money, num, round2, fmtDate, norm, debounce, today, addDays, addMonths, monthKey, dueDate, diffDays, byName, sum, fmtMonth, fmtMonthShort, uid } from '../util.js';
import { icon, pageHead, kpi, pill, empty, btn, on, confirmBox, toast, modal, section, tabsHTML, exportCSV, copyText, avatar, formModal, bindMoneyInputs } from '../ui.js';
import * as R from '../rules.js';

// ---------------------------------------------------------------- constantes
const ABERTOS = ['solicitado', 'encomendado', 'pronto'];
const STATUS_LABEL = { solicitado: 'Solicitado', encomendado: 'Encomendado', pronto: 'Pronto p/ retirada', entregue: 'Entregue', cancelado: 'Cancelado' };
const STATUS_KIND = { solicitado: 'warn', encomendado: 'info', pronto: 'brand', entregue: 'ok', cancelado: 'muted' };
const STATUS_HELP = { solicitado: 'Falta comprar', encomendado: 'Comprado, aguardando chegar', pronto: 'Peças separadas', entregue: 'Aluno já retirou', cancelado: '' };
const MOV_LABEL = { entrada: 'Entrada', entrega: 'Entrega', venda: 'Venda', brinde: 'Brinde', perda: 'Perda', ajuste: 'Ajuste', devolucao: 'Devolução', troca: 'Troca' };
const MOV_KIND = { entrada: 'ok', entrega: 'info', venda: 'info', brinde: 'info', perda: 'danger', ajuste: 'warn', devolucao: 'brand', troca: 'info' };
const MOTIVO_TROCA = { tamanho: 'Tamanho não serviu', defeito: 'Defeito', erro: 'Erro no pedido (nosso)' };
const ORDEM_TAM = ['PP', 'P', 'M', 'G', 'GG', 'XG', '4', '6', '8', '10', '12', '14', 'Único'];
const TABS = [['painel', 'Painel'], ['pedidos', 'Pedidos'], ['estoque', 'Estoque'], ['compras', 'Compras'], ['catalogo', 'Catálogo'], ['trocas', 'Trocas e devoluções']];

const K = (pid, t) => `${pid}|${t || 'Único'}`;
const clean = (o) => JSON.parse(JSON.stringify(o)); // remove undefined
const isKit = (p) => !!(p && (p.tipo === 'kit' || (p.componentes || []).length));
const tipoLabel = (v) => R.TIPOS_PRODUTO.find((t) => t.v === v)?.l || v || '';
const gradeLabel = (v) => ({ adulto: 'Adulto', infantil: 'Infantil', unico: 'Tamanho único' }[v] || v || '');
const porData = (a, b) => (a.data || '').localeCompare(b.data || '') || (a.criadoEm || '').localeCompare(b.criadoEm || '');
const porDataDesc = (a, b) => porData(b, a);
const opts = (arr, sel) => arr.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('');
const moneyInput = (id, k, val, extra = '') => `<div class="money"><span>R$</span><input id="${id}" type="text" inputmode="decimal" data-money${k ? ` data-k="${k}"` : ''} value="${val === '' || val == null ? '' : esc(Number(val).toFixed(2).replace('.', ','))}"${extra}></div>`;
const isTop = (el) => { const all = document.querySelectorAll('.modal-back'); return all.length && all[all.length - 1] === el; };

// ---------------------------------------------------------------- dados
const data = () => ({ alunos: S.all('alunos'), pedidos: S.all('alunoItens'), prods: S.all('produtos'), movs: S.all('movimentos'), mens: S.all('mensalidades'), cfg: S.config() });
function stockIdx(movs, pedidos) {
  const fis = new Map(), res = new Map(), sol = new Map(), enc = new Map(), hist = new Set();
  const add = (m, k, q) => m.set(k, (m.get(k) || 0) + q);
  for (const m of movs) { const k = K(m.produtoId, m.tamanho); add(fis, k, Number(m.qtd) || 0); hist.add(k); }
  for (const p of pedidos) {
    if (!ABERTOS.includes(p.status)) continue;
    const mp = p.status === 'pronto' ? res : p.status === 'solicitado' ? sol : enc;
    for (const it of p.itens || []) { const k = K(it.produtoId, it.tamanho); add(mp, k, Number(it.qtd) || 0); hist.add(k); }
  }
  const g = (m) => (k) => m.get(k) || 0;
  const f = g(fis), r = g(res);
  return { fis, res, sol, enc, hist, f, r, d: (k) => f(k) - r(k), so: g(sol), en: g(enc) };
}
function ctxNow() {
  const d = data();
  return { ...d, idx: stockIdx(d.movs, d.pedidos), prodMap: new Map(d.prods.map((p) => [p.id, p])), alunoMap: new Map(d.alunos.map((a) => [a.id, a])) };
}
const sizeVisible = (p, k, idx) => !!(p.tamanhos?.length || idx.hist.has(k)); // tamanho que a arena realmente trabalha
const temMinimo = (p) => p.minimo !== undefined && p.minimo !== '' && p.minimo !== null;
function skusAbaixo(prods, idx) {
  const out = [];
  for (const p of prods) {
    if (p.ativo === false || isKit(p) || !temMinimo(p)) continue;
    for (const t of R.tamanhosDoProduto(p)) {
      const k = K(p.id, t);
      if (!sizeVisible(p, k, idx)) continue;
      const d = idx.d(k);
      if (d <= Number(p.minimo)) out.push({ p, t, disp: d, fisico: idx.f(k), minimo: Number(p.minimo) });
    }
  }
  return out;
}
const needMap = (itens) => { const m = new Map(); for (const it of itens || []) { const k = K(it.produtoId, it.tamanho); m.set(k, (m.get(k) || 0) + (Number(it.qtd) || 0)); } return m; };
const nomeDoItem = (it, prodMap) => it.nome || prodMap?.get(it.produtoId)?.nome || S.get('produtos', it.produtoId)?.nome || 'Peça';
const itemLabel = (it) => `${(Number(it.qtd) || 1) > 1 ? `${it.qtd}× ` : ''}${nomeDoItem(it)}${it.tamanho && it.tamanho !== 'Único' ? ` ${it.tamanho}` : ''}`;
const resumoItens = (itens, max = 99) => { const l = (itens || []).map(itemLabel); return l.length > max ? `${l.slice(0, max).join(', ')} +${l.length - max}` : l.join(', '); };
const totalPedido = (p) => round2(sum(p.itens || [], (it) => (Number(it.qtd) || 0) * (Number(it.preco) || 0)));
const cobrancasDoPedido = (mens, id) => mens.filter((m) => m.tipo === 'uniforme' && m.refId === id).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
// o que o aluno de fato tem depois das trocas/devoluções
function itensAtuais(p) {
  const mapa = new Map();
  for (const it of p.itens || []) { const k = K(it.produtoId, it.tamanho); const cur = mapa.get(k); if (cur) cur.qtd += Number(it.qtd) || 0; else mapa.set(k, { ...it, qtd: Number(it.qtd) || 0 }); }
  for (const t of p.trocas || []) {
    const ko = K(t.produtoId, t.tamanhoAntigo);
    const o = mapa.get(ko); if (o) o.qtd -= Number(t.qtd) || 0;
    if (t.tamanhoNovo) { const kn = K(t.produtoId, t.tamanhoNovo); const n = mapa.get(kn); if (n) n.qtd += Number(t.qtd) || 0; else mapa.set(kn, { produtoId: t.produtoId, nome: t.nome, tamanho: t.tamanhoNovo, qtd: Number(t.qtd) || 0, preco: o?.preco ?? 0 }); }
  }
  return [...mapa.values()].filter((x) => x.qtd > 0);
}
function pagInfo(p, mens) {
  const pg = p.pagamento || {};
  if (p.status === 'cancelado') return { kind: 'muted', label: '—', abertas: [], pagas: [], todas: [] };
  if (pg.forma === 'cortesia') return { kind: 'info', label: 'Cortesia', abertas: [], pagas: [], todas: [] };
  const todas = cobrancasDoPedido(mens, p.id).filter((m) => m.status !== 'cancelada');
  const pagas = todas.filter((m) => m.status === 'paga'), abertas = todas.filter((m) => m.status === 'aberta');
  const hoje = today();
  if (!todas.length) return { kind: 'muted', label: 'Sem cobrança', abertas, pagas, todas };
  if (!abertas.length) return { kind: 'ok', label: 'Pago', abertas, pagas, todas };
  if (abertas.some((m) => m.vencimento < hoje)) return { kind: 'danger', label: 'Atrasado', abertas, pagas, todas };
  return { kind: 'warn', label: pagas.length ? `Parcial (${pagas.length}/${todas.length})` : 'A receber', abertas, pagas, todas };
}
const pagLabelForma = (p) => { const pg = p.pagamento || {}; return pg.forma === 'cortesia' ? 'Cortesia' : pg.forma === 'parcelado' ? `Parcelado em ${pg.parcelas || 1}x` : 'À vista'; };
// peças do pedido que ainda não têm saldo disponível (para pedidos não separados)
function faltasDoPedido(p, idx) {
  const out = [];
  for (const [k, q] of needMap(p.itens)) {
    const disp = Math.max(0, idx.d(k));
    if (disp < q) { const it = (p.itens || []).find((x) => K(x.produtoId, x.tamanho) === k); out.push({ k, it, falta: q - disp }); }
  }
  return out;
}
const alunoAtivo = (a) => a && a.status !== 'cancelado';

// ---------------------------------------------------------------- escrita (sempre via store)
async function setStatus(p, status, extra = {}, drop = []) {
  const cur = S.get('alunoItens', p.id) || p;
  const hist = [...(cur.historico || []), { status, data: today(), em: new Date().toISOString() }];
  const o = { ...cur, ...extra, status, historico: hist };
  drop.forEach((k) => delete o[k]);
  return S.save('alunoItens', clean(o));
}
async function addMov(m) {
  return S.save('movimentos', clean({ data: today(), ...m, qtd: Number(m.qtd) }));
}
// promove pedidos 'solicitado'/'encomendado' para 'pronto' quando já há saldo disponível (mais antigos primeiro)
async function reconciliar() {
  const { alunos, pedidos, movs } = data();
  const idx = stockIdx(movs, pedidos);
  const vivos = new Set(alunos.filter(alunoAtivo).map((a) => a.id));
  const fila = pedidos.filter((p) => (p.status === 'solicitado' || p.status === 'encomendado') && vivos.has(p.alunoId)).sort(porData);
  const feitos = [];
  for (const p of fila) {
    const need = needMap(p.itens);
    if (!need.size) continue;
    let ok = true;
    for (const [k, q] of need) if (idx.d(k) < q) { ok = false; break; }
    if (!ok) continue;
    for (const [k, q] of need) idx.res.set(k, idx.r(k) + q);
    await setStatus(p, 'pronto');
    feitos.push(p.id);
  }
  return feitos;
}
async function afterStock() {
  const feitos = await reconciliar();
  if (feitos.length) { toast(`${feitos.length === 1 ? '1 pedido ficou pronto' : `${feitos.length} pedidos ficaram prontos`} para retirada`); avisarProntos(feitos); }
  return feitos;
}
function avisarProntos(ids) {
  const peds = ids.map((id) => S.get('alunoItens', id)).filter(Boolean);
  if (!peds.length) return;
  modal({
    title: 'Pedidos prontos para retirada', size: 'md',
    body: `<p class="muted small" style="margin-bottom:10px">Avise os alunos para retirarem o uniforme na arena.</p><div class="list">${peds.map((p) => `<div class="li"><div class="grow"><b>${esc(S.get('alunos', p.alunoId)?.nome || 'Aluno')}</b><div class="small muted">${esc(resumoItens(p.itens, 3))}</div></div><button type="button" class="btn btn-soft btn-sm" data-avisar="${esc(p.id)}">${icon('whats', 14)}<span>Avisar que chegou</span></button></div>`).join('')}</div>`,
    actions: [{ label: 'Fechar', kind: 'primary' }],
    onOpen: (el) => el.addEventListener('click', (e) => { const b = e.target.closest('[data-avisar]'); if (b) nav.open('avisarUniforme', b.dataset.avisar); }),
  });
}

// cria os documentos de cobrança do pedido conforme a forma de pagamento
async function criarCobrancas(pedido, aluno, o) {
  const { forma, parcelas, total, recebido, formaRec, venc } = o;
  const hoje = today();
  const dia = aluno.diaVencimento || S.config().diaVencimentoPadrao || 10;
  const docs = [];
  const base = { alunoId: aluno.id, tipo: 'uniforme', descontoPontualidade: 0, status: 'aberta', refId: pedido.id, obs: '' };
  if (forma === 'avista') {
    const d = { ...base, id: `cu_${pedido.id}_0`, competencia: monthKey(recebido ? hoje : venc || hoje), vencimento: recebido ? hoje : (venc || hoje), valorBase: total, descricao: `Uniforme: ${resumoItens(pedido.itens, 2)}`.slice(0, 80) };
    if (recebido) Object.assign(d, { status: 'paga', pagoEm: hoje, forma: formaRec || 'pix', valorPago: total, descontoAplicado: 0, multaPaga: 0, jurosPagos: 0 });
    docs.push(d);
  } else if (forma === 'parcelado') {
    const n = Math.max(2, Number(parcelas) || 2);
    const v = round2(total / n);
    for (let i = 1; i <= n; i++) {
      const comp = addMonths(monthKey(hoje), i);
      docs.push({ ...base, id: `cu_${pedido.id}_${i}`, competencia: comp, vencimento: dueDate(comp, dia), valorBase: i === n ? round2(total - v * (n - 1)) : v, descricao: `Uniforme (parcela ${i}/${n})` });
    }
  }
  for (const d of docs) await S.save('mensalidades', clean(d));
  return docs;
}
async function criarPedidoUniforme({ aluno, itens, forma, parcelas, motivo, recebido, formaRec, venc, previsao, obs, trocaDe, salvarTam, status }) {
  const total = round2(sum(itens, (it) => it.qtd * it.preco));
  const pagamento = forma === 'cortesia' ? { forma, parcelas: 1, valorTotal: 0, valorReferencia: total, motivo } : { forma, parcelas: forma === 'parcelado' ? parcelas : 1, valorTotal: total };
  const pedido = await S.save('alunoItens', clean({
    alunoId: aluno.id, data: today(), itens, status, pagamento,
    previsaoEntrega: status === 'solicitado' && previsao ? previsao : undefined, obs: obs || undefined, trocaDe: trocaDe || undefined,
    historico: [{ status, data: today(), em: new Date().toISOString() }],
  }));
  if (forma !== 'cortesia') await criarCobrancas(pedido, aluno, { forma, parcelas, total, recebido, formaRec, venc });
  if (salvarTam && Object.keys(salvarTam).length) await S.patch('alunos', aluno.id, salvarTam);
  return pedido;
}

// ---------------------------------------------------------------- estado da tela
let tab = 'painel', fCard = '', fTurma = '', fTam = '', qPainel = '', fPed = 'abertos', qPed = '', hProd = '', hTam = '', hTipo = '', qTroca = '', verInativos = false;
let ROOT = null;
const bound = new WeakSet();

nav.register('pedidoUniforme', (alunoId, prefill) => abrirNovoPedido(alunoId, prefill || {}));
nav.register('pedido', (id) => abrirPedido(id));
nav.register('trocaUniforme', (id) => abrirTroca(id));

const statusPill = (p) => pill(STATUS_LABEL[p.status] || p.status, STATUS_KIND[p.status] || 'muted');

// encomendas em andamento (documento em lancamentos + pedidos 'encomendado' sem registro)
function encomendasAbertas(c) {
  const docs = S.all('lancamentos').filter((l) => l.encomenda && !l.encomenda.recebidaEm && !l.encomenda.canceladaEm && l.status !== 'cancelado');
  const cobertos = new Set(docs.flatMap((l) => l.encomenda.pedidoIds || []));
  const out = docs.map((l) => ({ id: l.id, doc: l, fornecedor: l.encomenda.fornecedor || l.fornecedor || '', previsao: l.encomenda.previsao || '', itens: l.encomenda.itens || [], pedidoIds: l.encomenda.pedidoIds || [], synth: false }));
  const grupos = new Map();
  for (const p of c.pedidos.filter((x) => x.status === 'encomendado' && !cobertos.has(x.id))) {
    const key = `${p.fornecedor || ''}|${p.previsaoEntrega || ''}`;
    if (!grupos.has(key)) grupos.set(key, { id: `synth_${key}`, doc: null, fornecedor: p.fornecedor || '', previsao: p.previsaoEntrega || '', itens: [], pedidoIds: [], synth: true });
    const g = grupos.get(key);
    g.pedidoIds.push(p.id);
    for (const it of p.itens || []) {
      const ex = g.itens.find((x) => x.produtoId === it.produtoId && (x.tamanho || 'Único') === (it.tamanho || 'Único'));
      if (ex) ex.qtd += Number(it.qtd) || 0;
      else g.itens.push({ produtoId: it.produtoId, tamanho: it.tamanho || 'Único', qtd: Number(it.qtd) || 0, custoUnit: Number(c.prodMap.get(it.produtoId)?.custo) || 0 });
    }
  }
  return [...out, ...grupos.values()].sort((a, b) => (a.previsao || '9999').localeCompare(b.previsao || '9999'));
}
function comprasRows(c) {
  const enc = encomendasAbertas(c);
  const transDoc = new Map();
  for (const e of enc) if (!e.synth) for (const it of e.itens) { const k = K(it.produtoId, it.tamanho); transDoc.set(k, (transDoc.get(k) || 0) + (Number(it.qtd) || 0)); }
  const rows = [];
  for (const p of c.prods) {
    if (p.ativo === false || isKit(p)) continue;
    for (const t of R.tamanhosDoProduto(p)) {
      const k = K(p.id, t);
      const sol = c.idx.so(k), en = c.idx.en(k);
      if (!sizeVisible(p, k, c.idx) && !sol && !en) continue;
      const disp = c.idx.d(k), transito = Math.max(transDoc.get(k) || 0, en), min = temMinimo(p) ? Number(p.minimo) : 0;
      const comprar = Math.max(0, sol + en + min - disp - transito);
      if (comprar > 0 || sol > 0 || transito > 0) rows.push({ p, t, k, sol, en, transito, disp, min, comprar });
    }
  }
  return rows.sort((a, b) => a.p.nome.localeCompare(b.p.nome, 'pt-BR') || ORDEM_TAM.indexOf(a.t) - ORDEM_TAM.indexOf(b.t));
}
const tamanhosExibidos = (p, idx) => {
  const base = R.tamanhosDoProduto(p);
  const extra = [...idx.hist].filter((k) => k.startsWith(p.id + '|')).map((k) => k.slice(p.id.length + 1)).filter((t) => !base.includes(t));
  return [...base, ...extra].sort((a, b) => ORDEM_TAM.indexOf(a) - ORDEM_TAM.indexOf(b));
};
const fisicoTotal = (p, idx) => { let t = 0; for (const [k, v] of idx.fis) if (k.startsWith(p.id + '|')) t += v; return t; };

// ---------------------------------------------------------------- PAINEL
const CARDS = [['com', 'Com uniforme', 'ok', 'check'], ['sem', 'Sem uniforme', '', 'user'], ['pendente-entrega', 'Entrega pendente', 'warn', 'box'], ['pendente-pagamento', 'Pagamento pendente', 'danger', 'cash']];
function painelRows(c) {
  const turmas = new Map(S.all('turmas').map((t) => [t.id, t]));
  return c.alunos.filter((a) => a.status === 'ativo').map((a) => ({ a, st: R.uniformeStatus(a, c.pedidos, c.mens), turmas: (a.turmaIds || []).map((id) => turmas.get(id)?.nome).filter(Boolean) })).sort((x, y) => byName(x.a, y.a));
}
function filtrarPainel(rows) {
  const q = norm(qPainel).trim();
  return rows.filter((r) => {
    if (fCard && r.st !== fCard) return false;
    if (fTurma && !(r.a.turmaIds || []).includes(fTurma)) return false;
    if (fTam === '_sem') { if (r.a.tamanhoCamisa || r.a.tamanhoShort) return false; }
    else if (fTam && r.a.tamanhoCamisa !== fTam && r.a.tamanhoShort !== fTam) return false;
    if (q && !norm(r.a.nome).includes(q) && !String(r.a.telefone || '').includes(q)) return false;
    return true;
  });
}
function mergeItens(its) {
  const m = new Map();
  for (const it of its) { const k = K(it.produtoId, it.tamanho); const c = m.get(k); if (c) c.qtd += Number(it.qtd) || 0; else m.set(k, { ...it, qtd: Number(it.qtd) || 0 }); }
  return [...m.values()];
}
function painelLinha(r, c) {
  const { a, st } = r;
  const meus = c.pedidos.filter((p) => p.alunoId === a.id && p.status !== 'cancelado').sort(porDataDesc);
  const tem = mergeItens(meus.filter((p) => p.status === 'entregue').flatMap(itensAtuais));
  const aguard = meus.filter((p) => ABERTOS.includes(p.status));
  const prontos = aguard.filter((p) => p.status === 'pronto');
  const tams = a.tamanhoCamisa || a.tamanhoShort ? `Camisa <b>${esc(a.tamanhoCamisa || '—')}</b> · Short <b>${esc(a.tamanhoShort || '—')}</b>` : pill('Sem tamanho', 'warn');
  let acao = '';
  if (st === 'pendente-pagamento') {
    const m = c.mens.filter((x) => x.tipo === 'uniforme' && x.status === 'aberta' && meus.some((p) => p.id === x.refId)).sort((x, y) => x.vencimento.localeCompare(y.vencimento))[0];
    acao = (m ? btn('Cobrar parcela', { act: 'cobrar', kind: 'soft', small: true, data: { id: m.id } }) : '') + btn('Novo pedido', { act: 'novo', small: true, data: { aluno: a.id } });
  } else if (st === 'pendente-entrega') {
    acao = prontos.length ? btn('Entregar', { act: 'entregar', kind: 'primary', small: true, ic: 'box', data: { id: prontos[0].id } }) + btn('', { act: 'avisar', small: true, ic: 'whats', title: 'Avisar que chegou', data: { id: prontos[0].id } }) : btn('Ver pedido', { act: 'pedido', small: true, data: { id: aguard[0].id } });
  } else acao = btn('Novo pedido', { act: 'novo', small: true, kind: st === 'sem' ? 'soft' : 'ghost', ic: 'plus', data: { aluno: a.id } });
  const itens = [
    tem.length ? `<div class="small"><span class="muted">Tem:</span> ${esc(tem.map(itemLabel).join(', '))}</div>` : '',
    ...aguard.map((p) => `<div class="small"><button type="button" class="uni-lnk" data-act="pedido" data-id="${esc(p.id)}">${esc(resumoItens(p.itens, 3))}</button> ${statusPill(p)}</div>`),
  ].join('') || '<span class="muted small">Nenhum item</span>';
  return `<div class="uni-row">
    <div class="who"><div>${avatar(a.nome, 36)}</div><div><b><button type="button" class="uni-lnk" data-act="aluno" data-id="${esc(a.id)}">${esc(a.nome)}</button></b><small>${esc(r.turmas.join(', ') || 'Sem turma')}</small></div></div>
    <div class="small uni-tam"><span class="uni-lab">Tamanhos</span>${tams}</div>
    <div class="uni-st"><span class="uni-lab">Situação</span>${pill(R.UNIFORME_LABEL[st], R.UNIFORME_KIND[st])}</div>
    <div class="uni-it"><span class="uni-lab">Itens</span>${itens}</div>
    <div class="uni-ac">${acao}</div>
  </div>`;
}
function painelLista(c) {
  const rows = filtrarPainel(painelRows(c));
  if (!rows.length) return empty('Nenhum aluno nesta lista', fCard || fTurma || fTam || qPainel ? 'Tire algum filtro para ver mais alunos.' : 'Cadastre alunos ativos para controlar os uniformes.', fCard || fTurma || fTam || qPainel ? btn('Limpar filtros', { act: 'limpar-filtros' }) : '');
  return `<div class="uni-list">${rows.map((r) => painelLinha(r, c)).join('')}</div><p class="small muted" style="padding:10px 4px 0">${rows.length} aluno${rows.length === 1 ? '' : 's'}</p>`;
}
function resumoPecas(c) {
  const abertos = c.pedidos.filter((p) => ABERTOS.includes(p.status));
  const m = new Map();
  for (const p of abertos) for (const it of p.itens || []) {
    const t = it.tamanho || 'Único';
    if (!m.has(it.produtoId)) m.set(it.produtoId, new Map());
    m.get(it.produtoId).set(t, (m.get(it.produtoId).get(t) || 0) + (Number(it.qtd) || 0));
  }
  if (!m.size) return '<p class="muted small">Nenhum pedido aberto no momento.</p>';
  const tams = ORDEM_TAM.filter((t) => [...m.values()].some((x) => x.has(t)));
  const linhas = [...m.entries()].map(([pid, mt]) => {
    const nome = c.prodMap.get(pid)?.nome || 'Peça';
    return `<tr><th scope="row" style="text-align:left">${esc(nome)}</th>${tams.map((t) => {
      const q = mt.get(t) || 0;
      if (!q) return '<td class="muted">·</td>';
      const k = K(pid, t), comprar = Math.max(0, c.idx.so(k) + c.idx.en(k) - Math.max(0, c.idx.d(k)));
      return `<td class="${comprar ? 'cell-low' : 'cell-ok'}"><b>${q}</b>${comprar ? `<small class="uni-sub">${comprar} a comprar</small>` : '<small class="uni-sub">em estoque</small>'}</td>`;
    }).join('')}</tr>`;
  }).join('');
  return `<div class="scroll-x"><table class="matrix"><thead><tr><th></th>${tams.map((t) => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>${linhas}</tbody></table></div>`;
}
function alertasGerais(c, comEstoque = true, comAtrasadas = true) {
  const out = [];
  const cancelados = c.pedidos.filter((p) => ABERTOS.includes(p.status) && c.alunoMap.get(p.alunoId)?.status === 'cancelado');
  if (cancelados.length) out.push(`<div class="alert alert-warn">${icon('alert', 18)}<div class="grow"><b>${cancelados.length === 1 ? '1 pedido aberto é' : `${cancelados.length} pedidos abertos são`} de aluno cancelado.</b> Cancele o pedido para não comprar peças desnecessárias.</div>${btn('Ver pedidos', { act: 'ver-cancelados', small: true })}</div>`);
  const atras = encomendasAbertas(c).filter((e) => e.previsao && e.previsao < today());
  if (comAtrasadas && atras.length) out.push(`<div class="alert alert-danger">${icon('clock', 18)}<div class="grow"><b>${atras.length === 1 ? '1 encomenda está atrasada' : `${atras.length} encomendas estão atrasadas`}.</b> Fale com o fornecedor e avise os alunos.</div>${btn('Ver compras', { act: 'ir', small: true, data: { tab: 'compras' } })}</div>`);
  const baixos = skusAbaixo(c.prods, c.idx);
  if (comEstoque && baixos.length) out.push(`<div class="alert alert-warn">${icon('box', 18)}<div class="grow"><b>${baixos.length} tamanho${baixos.length === 1 ? '' : 's'} no estoque mínimo ou abaixo.</b> ${esc(baixos.slice(0, 4).map((b) => `${b.p.nome} ${b.t}`).join(', '))}${baixos.length > 4 ? '…' : ''}</div>${btn('Ver compras', { act: 'ir', small: true, data: { tab: 'compras' } })}</div>`);
  return out.length ? `<div class="stack-sm" style="margin-bottom:14px">${out.join('')}</div>` : '';
}
function painelHTML(c) {
  const rows = painelRows(c);
  const cnt = { com: 0, sem: 0, 'pendente-entrega': 0, 'pendente-pagamento': 0 };
  rows.forEach((r) => { cnt[r.st]++; });
  const cards = CARDS.map(([id, label, kind, ic]) => `<button type="button" class="kpi uni-card kpi-${kind || 'info'}${fCard === id ? ' on' : ''}" data-card="${id}" aria-pressed="${fCard === id}"><div class="kpi-top"><span>${label}</span>${icon(ic, 16)}</div><div class="kpi-val">${cnt[id]}</div><div class="kpi-sub">${rows.length ? Math.round((cnt[id] / rows.length) * 100) : 0}% dos alunos ativos</div></button>`).join('');
  const prontos = c.pedidos.filter((p) => p.status === 'pronto').sort(porData);
  const turmas = S.all('turmas').filter((t) => t.ativa !== false).sort(byName);
  const tamsUso = [...new Set(rows.flatMap((r) => [r.a.tamanhoCamisa, r.a.tamanhoShort]).filter(Boolean))].sort((a, b) => ORDEM_TAM.indexOf(a) - ORDEM_TAM.indexOf(b));
  const bloco = prontos.length ? section(`Prontos para retirar (${prontos.length})`, `<div class="list">${prontos.map((p) => `<div class="li"><div class="grow"><b><button type="button" class="uni-lnk" data-act="aluno" data-id="${esc(p.alunoId)}">${esc(c.alunoMap.get(p.alunoId)?.nome || 'Aluno')}</button></b><div class="small muted">${esc(resumoItens(p.itens, 4))}</div></div>${btn('Avisar que chegou', { act: 'avisar', kind: 'soft', small: true, ic: 'whats', data: { id: p.id } })}${btn('Entregar', { act: 'entregar', kind: 'primary', small: true, data: { id: p.id } })}</div>`).join('')}</div>`, '', 'card-flush uni-gap') : '';
  return `${alertasGerais(c)}
  <div class="grid g4 uni-cards">${cards}</div>
  ${bloco}
  <section class="card uni-gap"><div class="card-b">
    <div class="toolbar" style="margin-bottom:10px">
      <div class="search">${icon('search', 16)}<input id="qp" type="search" placeholder="Buscar aluno" value="${esc(qPainel)}" aria-label="Buscar aluno"></div>
      <select data-f="turma" aria-label="Filtrar por turma"><option value="">Todas as turmas</option>${turmas.map((t) => `<option value="${esc(t.id)}"${fTurma === t.id ? ' selected' : ''}>${esc(t.nome)}</option>`).join('')}</select>
      <select data-f="tam" aria-label="Filtrar por tamanho"><option value="">Todos os tamanhos</option>${tamsUso.map((t) => `<option value="${esc(t)}"${fTam === t ? ' selected' : ''}>Tamanho ${esc(t)}</option>`).join('')}<option value="_sem"${fTam === '_sem' ? ' selected' : ''}>Sem tamanho cadastrado</option></select>
      ${fCard || fTurma || fTam ? btn('Limpar filtros', { act: 'limpar-filtros', small: true }) : ''}
    </div>
    <div id="res">${painelLista(c)}</div>
  </div></section>
  ${section('Peças necessárias por tamanho', `<p class="muted small" style="margin-bottom:10px">Soma dos pedidos abertos (solicitados, encomendados e prontos).</p>${resumoPecas(c)}`, '', 'uni-gap')}`;
}

// ---------------------------------------------------------------- PEDIDOS
function pedidosFiltrados(c) {
  const q = norm(qPed).trim();
  return c.pedidos.filter((p) => {
    if (fPed === 'abertos' ? !ABERTOS.includes(p.status) : fPed === 'cancelados-alunos' ? !(ABERTOS.includes(p.status) && c.alunoMap.get(p.alunoId)?.status === 'cancelado') : fPed !== 'todos' && p.status !== fPed) return false;
    if (q && !norm(c.alunoMap.get(p.alunoId)?.nome || '').includes(q)) return false;
    return true;
  }).sort(porDataDesc);
}
function pedidosLista(c) {
  const lista = pedidosFiltrados(c);
  if (!lista.length) return empty('Nenhum pedido aqui', fPed === 'abertos' ? 'Quando um aluno pedir uniforme, o pedido aparece nesta lista.' : 'Mude o filtro para ver outros pedidos.', btn('Novo pedido', { act: 'novo-pedido', kind: 'primary', ic: 'plus' }));
  const rows = lista.map((p) => {
    const a = c.alunoMap.get(p.alunoId);
    const pg = pagInfo(p, c.mens);
    const faltas = p.status === 'solicitado' || p.status === 'encomendado' ? faltasDoPedido(p, c.idx) : [];
    const atrasado = p.status === 'encomendado' && p.previsaoEntrega && p.previsaoEntrega < today();
    const acao = p.status === 'pronto' ? btn('Entregar', { act: 'entregar', kind: 'primary', small: true, data: { id: p.id } }) + btn('', { act: 'avisar', small: true, ic: 'whats', title: 'Avisar que chegou', data: { id: p.id } }) : '';
    return `<tr class="clickable" data-act="pedido" data-id="${esc(p.id)}">
      <td class="nowrap">${fmtDate(p.data)}</td>
      <td><div class="who"><div>${avatar(a?.nome || '?', 30)}</div><div><b>${esc(a?.nome || 'Aluno removido')}</b>${a && a.status !== 'ativo' ? `<small>${esc(R.statusAlunoLabel(a.status))}</small>` : ''}</div></div></td>
      <td>${esc(resumoItens(p.itens, 3))}${faltas.length ? `<div class="small warn-t">Falta: ${esc(faltas.map((f) => `${f.it ? nomeDoItem(f.it, c.prodMap) : ''} ${f.it?.tamanho || ''}`.trim() + (f.falta > 1 ? ` (${f.falta})` : '')).join(', '))}</div>` : ''}</td>
      <td><div>${pill(pg.label, pg.kind)}</div><div class="small muted">${esc(pagLabelForma(p))}${p.pagamento?.forma !== 'cortesia' ? ` · ${money(totalPedido(p))}` : ''}</div></td>
      <td>${statusPill(p)}${a?.status === 'cancelado' && ABERTOS.includes(p.status) ? `<div style="margin-top:3px">${pill('Aluno cancelado', 'danger')}</div>` : ''}</td>
      <td class="nowrap small">${p.status === 'entregue' ? `Entregue ${fmtDate(p.entregueEm)}` : p.previsaoEntrega && ABERTOS.includes(p.status) ? `${atrasado ? '<span class="danger-t">Atrasado · </span>' : 'Previsto '}${fmtDate(p.previsaoEntrega)}` : '—'}</td>
      <td><div class="cell-actions">${acao}</div></td></tr>`;
  }).join('');
  return `<div class="scroll-x"><table class="tbl"><thead><tr><th>Data</th><th>Aluno</th><th>Itens</th><th>Pagamento</th><th>Situação</th><th>Entrega</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><p class="small muted" style="padding:10px 4px 0">${lista.length} pedido${lista.length === 1 ? '' : 's'}</p>`;
}
function pedidosHTML(c) {
  const conta = (f) => c.pedidos.filter((p) => (f === 'abertos' ? ABERTOS.includes(p.status) : f === 'todos' ? true : p.status === f)).length;
  const chips = [['abertos', 'Em aberto'], ['solicitado', 'Solicitados'], ['encomendado', 'Encomendados'], ['pronto', 'Prontos'], ['entregue', 'Entregues'], ['cancelado', 'Cancelados'], ['todos', 'Todos']];
  return `${alertasGerais(c, false)}
  <div class="alert alert-info" style="margin-bottom:14px">${icon('info', 18)}<div>Fluxo do pedido: <b>Solicitado</b> (falta comprar) → <b>Encomendado</b> → <b>Pronto</b> (peças separadas) → <b>Entregue</b>. A baixa no estoque acontece só na entrega.</div></div>
  <div class="chips" style="margin-bottom:12px">${chips.map(([id, l]) => `<button type="button" class="chip${fPed === id ? ' on' : ''}" data-ped="${id}">${l} (${conta(id)})</button>`).join('')}${fPed === 'cancelados-alunos' ? `<button type="button" class="chip on" data-ped="cancelados-alunos">De alunos cancelados</button>` : ''}</div>
  <section class="card card-flush"><div class="card-b" style="padding:10px 0 0"><div class="toolbar" style="padding:0 14px"><div class="search">${icon('search', 16)}<input id="qpd" type="search" placeholder="Buscar pelo nome do aluno" value="${esc(qPed)}" aria-label="Buscar pedido pelo aluno"></div></div><div id="res">${pedidosLista(c)}</div></div></section>`;
}

// ---------------------------------------------------------------- ESTOQUE
function estoqueHTML(c) {
  const naoKit = c.prods.filter((p) => !isKit(p));
  const visiveis = naoKit.filter((p) => p.ativo !== false || verInativos || fisicoTotal(p, c.idx) !== 0).sort(byName);
  const totalPecas = sum(naoKit, (p) => fisicoTotal(p, c.idx));
  const valorCusto = sum(naoKit, (p) => fisicoTotal(p, c.idx) * (Number(p.custo) || 0));
  const valorVenda = sum(naoKit, (p) => fisicoTotal(p, c.idx) * (Number(p.preco) || 0));
  const reservadas = sum([...c.idx.res.values()]);
  const baixos = skusAbaixo(c.prods, c.idx);
  const negativos = [];
  for (const p of naoKit) for (const [k, v] of c.idx.fis) if (k.startsWith(p.id + '|') && (v < 0 || c.idx.d(k) < 0)) negativos.push({ p, t: k.slice(p.id.length + 1), fis: v, disp: c.idx.d(k) });
  const alertNeg = negativos.length ? `<div class="alert alert-danger" style="margin-bottom:14px">${icon('alert', 18)}<div><b>Estoque inconsistente.</b> ${negativos.map((n) => `${esc(n.p.nome)} ${esc(n.t)}: ${n.fis < 0 ? `saldo físico ${n.fis}` : `reservado a mais (${n.disp})`}`).join('; ')}. Faça uma contagem (Inventário) ou revise os pedidos prontos.</div></div>` : '';
  const cards = visiveis.map((p) => {
    const tams = tamanhosExibidos(p, c.idx);
    const cel = (fn, cls = '') => tams.map((t) => { const k = K(p.id, t); return sizeVisible(p, k, c.idx) ? fn(k, t) : `<td class="uni-dim">·</td>`; }).join('');
    const linha = (label, fn, total) => `<tr><th scope="row" class="uni-rh">${label}</th>${cel(fn)}<td class="uni-tot"><b>${total}</b></td></tr>`;
    const tot = (fn) => sum(tams, (t) => (sizeVisible(p, K(p.id, t), c.idx) ? fn(K(p.id, t)) : 0));
    const min = temMinimo(p) ? Number(p.minimo) : null;
    return `<section class="card uni-gap"><header class="card-h"><div><h2>${esc(p.nome)}${p.cor ? ` <span class="muted small">${esc(p.cor)}</span>` : ''}</h2><div class="small muted">${esc(tipoLabel(p.tipo))} · custo ${money(p.custo)} · venda ${money(p.preco)}${min !== null ? ` · mínimo ${min} por tamanho` : ''}${p.ativo === false ? ' · inativo' : ''}</div></div>
      <div class="card-a">${btn('Entrada', { act: 'entrada', small: true, ic: 'plus', data: { p: p.id } })}${btn('Contar', { act: 'inventario', small: true, ic: 'checkSquare', data: { p: p.id } })}${btn('Perda', { act: 'perda', small: true, data: { p: p.id } })}</div></header>
      <div class="card-b"><div class="scroll-x"><table class="matrix uni-matrix"><thead><tr><th></th>${tams.map((t) => `<th>${esc(t)}</th>`).join('')}<th>Total</th></tr></thead><tbody>
        ${linha('Físico', (k) => `<td>${c.idx.f(k)}</td>`, tot((k) => c.idx.f(k)))}
        ${linha('Reservado', (k) => `<td>${c.idx.r(k) || '<span class="muted">0</span>'}</td>`, tot((k) => c.idx.r(k)))}
        ${linha('Disponível', (k) => { const d = c.idx.d(k); const low = min !== null && d <= min; return `<td class="${low || d < 0 ? 'cell-low' : 'cell-ok'}" title="${low ? 'No mínimo ou abaixo' : ''}"><b>${d}</b></td>`; }, tot((k) => c.idx.d(k)))}
        ${linha('A chegar', (k) => { const q = c.idx.so(k) + c.idx.en(k); return `<td>${q ? `<span class="warn-t">${q}</span>` : '<span class="muted">0</span>'}</td>`; }, tot((k) => c.idx.so(k) + c.idx.en(k)))}
      </tbody></table></div><p class="small muted" style="margin-top:8px">Físico = o que está na prateleira. Reservado = peças separadas em pedidos prontos. Disponível = físico − reservado. A chegar = pedidos que ainda precisam ser comprados ou estão a caminho.</p></div></section>`;
  }).join('') || section('Estoque', empty('Nenhum produto cadastrado', 'Cadastre camisas, shorts e outros produtos na aba Catálogo.', btn('Ir para o Catálogo', { act: 'ir', kind: 'primary', data: { tab: 'catalogo' } })));
  // histórico
  const prodsSel = naoKit.sort(byName);
  const sel = hProd ? c.prodMap.get(hProd) : null;
  const tamsSel = sel ? tamanhosExibidos(sel, c.idx) : [];
  let movs = c.movs.filter((m) => (!hProd || m.produtoId === hProd) && (!hTam || (m.tamanho || 'Único') === hTam) && (!hTipo || m.tipo === hTipo));
  movs = movs.sort((a, b) => (a.data || '').localeCompare(b.data || '') || (a.criadoEm || '').localeCompare(b.criadoEm || ''));
  let run = 0;
  const comSaldo = hProd && hTam ? movs.map((m) => ({ m, saldo: (run += Number(m.qtd) || 0) })) : movs.map((m) => ({ m, saldo: null }));
  const ultimos = comSaldo.slice(-150).reverse();
  const histRows = ultimos.map(({ m, saldo }) => {
    const pr = c.prodMap.get(m.produtoId);
    const ped = m.ref ? c.pedidos.find((p) => p.id === m.ref) : null;
    const det = [ped ? `<button type="button" class="uni-lnk" data-act="pedido" data-id="${esc(ped.id)}">Pedido de ${esc(c.alunoMap.get(ped.alunoId)?.nome || 'aluno')}</button>` : '', m.fornecedor ? esc(m.fornecedor) : '', m.nf ? `NF ${esc(m.nf)}` : '', m.obs ? esc(m.obs) : ''].filter(Boolean).join(' · ');
    return `<tr><td class="nowrap">${fmtDate(m.data)}</td><td>${pill(MOV_LABEL[m.tipo] || m.tipo, MOV_KIND[m.tipo] || 'muted')}</td><td>${esc(pr?.nome || 'Produto removido')} <b>${esc(m.tamanho || 'Único')}</b></td><td class="num ${m.qtd < 0 ? 'danger-t' : 'ok-t'}"><b>${m.qtd > 0 ? '+' : ''}${m.qtd}</b></td><td class="num">${saldo === null ? '' : saldo}</td><td class="small">${det || '<span class="muted">—</span>'}</td></tr>`;
  }).join('');
  const hist = section('Histórico de movimentos', `<div class="toolbar">
      <select data-f="hprod" aria-label="Produto"><option value="">Todos os produtos</option>${prodsSel.map((p) => `<option value="${esc(p.id)}"${hProd === p.id ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>
      <select data-f="htam" aria-label="Tamanho"${sel ? '' : ' disabled'}><option value="">Todos os tamanhos</option>${tamsSel.map((t) => `<option${hTam === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <select data-f="htipo" aria-label="Tipo de movimento"><option value="">Todos os tipos</option>${Object.entries(MOV_LABEL).map(([v, l]) => `<option value="${v}"${hTipo === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      ${btn('Exportar', { act: 'export-hist', small: true, ic: 'download' })}</div>
    ${histRows ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Data</th><th>Tipo</th><th>Peça</th><th class="num">Qtd</th><th class="num">${hProd && hTam ? 'Saldo' : ''}</th><th>Detalhes</th></tr></thead><tbody>${histRows}</tbody></table></div><p class="small muted" style="margin-top:8px">${comSaldo.length > 150 ? `Mostrando os 150 mais recentes de ${comSaldo.length}.` : `${comSaldo.length} movimento${comSaldo.length === 1 ? '' : 's'}.`} O saldo é sempre a soma dos movimentos: para corrigir, use Inventário, Entrada ou Perda.</p>` : empty('Nenhum movimento', 'As entradas, entregas, perdas e ajustes aparecem aqui.')}`, '', 'uni-gap');
  return `${alertNeg}
  <div class="grid g4" style="margin-bottom:6px">
    ${kpi({ label: 'Peças em estoque', value: totalPecas, sub: `${reservadas} reservada${reservadas === 1 ? '' : 's'} em pedidos prontos`, kind: 'brand', icon: 'box' })}
    ${kpi({ label: 'Valor ao custo', value: money(valorCusto), sub: `Vendendo tudo: ${money(valorVenda)}`, kind: 'info', icon: 'cash' })}
    ${kpi({ label: 'No mínimo ou abaixo', value: baixos.length, sub: baixos.length ? 'Veja a aba Compras' : 'Estoque saudável', kind: baixos.length ? 'danger' : 'ok', icon: 'alert' })}
    ${kpi({ label: 'A chegar', value: sum([...c.idx.sol.values()]) + sum([...c.idx.enc.values()]), sub: 'Peças de pedidos sem estoque', kind: 'warn', icon: 'clock' })}
  </div>
  <div class="row" style="margin:12px 0 4px">${btn('Entrada de compra', { act: 'entrada', kind: 'primary', ic: 'plus' })}${btn('Inventário (contagem)', { act: 'inventario', ic: 'checkSquare' })}${btn('Perda ou avaria', { act: 'perda' })}<label class="check small" style="margin-left:auto"><input type="checkbox" data-f="inativos"${verInativos ? ' checked' : ''}><span>Mostrar produtos inativos</span></label></div>
  ${cards}${hist}`;
}

// ---------------------------------------------------------------- COMPRAS
function comprasHTML(c) {
  const rows = comprasRows(c);
  const aComprar = rows.filter((r) => r.comprar > 0);
  const enc = encomendasAbertas(c);
  const hoje = today();
  const totalCusto = sum(aComprar, (r) => r.comprar * (Number(r.p.custo) || 0));
  const tbl = aComprar.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Peça</th><th>Tam.</th><th class="num">Pedidos</th><th class="num">Livre no estoque</th><th class="num">A caminho</th><th class="num">Mínimo</th><th class="num">Comprar</th></tr></thead><tbody>${aComprar.map((r) => `<tr><td><b>${esc(r.p.nome)}</b>${r.p.cor ? ` <span class="muted small">${esc(r.p.cor)}</span>` : ''}</td><td><b>${esc(r.t)}</b></td><td class="num">${r.sol + r.en}</td><td class="num ${r.disp <= 0 ? 'danger-t' : ''}">${r.disp}</td><td class="num">${r.transito}</td><td class="num">${r.min}</td><td class="num"><span class="pill pill-warn">${r.comprar}</span></td></tr>`).join('')}</tbody></table></div><p class="small muted" style="margin-top:8px">Comprar = pedidos aguardando + estoque mínimo − estoque livre − o que já está a caminho. Custo estimado: <b>${money(totalCusto)}</b>.</p>`
    : empty('Nada para comprar agora', 'Quando um pedido ficar sem estoque ou uma peça chegar no mínimo, ela aparece aqui.');
  const listaEnc = enc.length ? `<div class="list">${enc.map((e) => {
    const atras = e.previsao && e.previsao < hoje;
    const peds = e.pedidoIds.map((id) => c.pedidos.find((p) => p.id === id)).filter(Boolean);
    return `<div class="li" style="align-items:flex-start;flex-wrap:wrap"><div class="grow"><b>${esc(e.fornecedor || 'Fornecedor não informado')}</b> ${atras ? pill(`Atrasada ${diffDays(hoje, e.previsao)} dia(s)`, 'danger') : e.previsao ? pill(`Chega em ${fmtDate(e.previsao)}`, 'info') : pill('Sem previsão', 'muted')}
      <div class="small muted">${esc(e.itens.map((it) => `${it.qtd}× ${c.prodMap.get(it.produtoId)?.nome || 'Peça'} ${it.tamanho && it.tamanho !== 'Único' ? it.tamanho : ''}`.trim()).join(', '))}</div>
      ${peds.length ? `<div class="small muted">Para ${peds.length} pedido${peds.length === 1 ? '' : 's'}: ${esc(peds.map((p) => primeiro(c.alunoMap.get(p.alunoId)?.nome)).join(', '))}</div>` : ''}</div>
      <div class="row">${btn('Receber encomenda', { act: 'receber', kind: 'primary', small: true, ic: 'download', data: { id: e.id } })}${e.synth ? '' : btn('Cancelar', { act: 'cancelar-enc', small: true, data: { id: e.id } })}</div></div>`;
  }).join('')}</div>` : '<p class="muted small">Nenhuma encomenda a caminho.</p>';
  const atrasadas = enc.filter((e) => e.previsao && e.previsao < hoje);
  return `${atrasadas.length ? `<div class="alert alert-danger" style="margin-bottom:14px">${icon('clock', 18)}<div><b>${atrasadas.length === 1 ? 'Uma encomenda passou' : `${atrasadas.length} encomendas passaram`} da previsão de chegada.</b> Cobre o fornecedor e avise os alunos que aguardam.</div></div>` : ''}
  ${alertasGerais(c, false, false)}
  ${section('O que precisa comprar', tbl, aComprar.length ? btn('Copiar lista', { act: 'copiar-compras', small: true, ic: 'copy' }) + btn('Marcar como encomendado', { act: 'encomendar', kind: 'primary', small: true, ic: 'check' }) : '')}
  ${section(`Encomendas a caminho (${enc.length})`, listaEnc, '', 'uni-gap')}`;
}
const primeiro = (n) => R.primeiroNome(n) || 'Aluno';

// ---------------------------------------------------------------- CATÁLOGO
const margem = (preco, custo) => (Number(preco) > 0 ? ((Number(preco) - (Number(custo) || 0)) / Number(preco)) * 100 : 0);
function catalogoHTML(c) {
  const lista = [...c.prods].sort((a, b) => (isKit(a) - isKit(b)) || byName(a, b));
  const linhas = lista.map((p) => {
    const kit = isKit(p);
    const m = margem(p.preco, p.custo);
    const comps = kit ? (p.componentes || []).map((x) => `${x.qtd}× ${c.prodMap.get(x.produtoId)?.nome || 'removido'}`).join(' + ') : '';
    const usado = produtoUsado(p.id);
    return `<tr><td><b>${esc(p.nome)}</b>${kit ? ` ${pill('Kit', 'info')}` : ''}<div class="small muted">${kit ? esc(comps) : `${esc(tipoLabel(p.tipo))}${p.cor ? ` · ${esc(p.cor)}` : ''}`}</div></td>
      <td class="small">${kit ? '—' : esc(gradeLabel(p.grade))}${!kit && p.tamanhos?.length ? `<div class="muted">${esc(p.tamanhos.join(', '))}</div>` : ''}</td>
      <td class="num">${money(p.preco)}</td><td class="num">${money(p.custo)}</td>
      <td class="num ${m < 30 && Number(p.preco) > 0 ? 'warn-t' : ''}">${Number(p.preco) > 0 ? `${m.toFixed(0)}%` : '—'}</td>
      <td class="num">${kit || !temMinimo(p) ? '—' : p.minimo}</td>
      <td class="num">${kit ? '—' : fisicoTotal(p, c.idx)}</td>
      <td>${p.ativo === false ? pill('Inativo', 'muted') : pill('Ativo', 'ok')}</td>
      <td><div class="cell-actions">${btn('', { act: 'editar-prod', small: true, ic: 'edit', title: 'Editar', data: { id: p.id } })}${btn(p.ativo === false ? 'Ativar' : 'Inativar', { act: 'toggle-prod', small: true, data: { id: p.id } })}${usado ? `<button type="button" class="btn btn-ghost btn-sm" disabled title="Tem histórico: só é possível inativar" aria-label="Excluir indisponível">${icon('trash', 14)}</button>` : btn('', { act: 'del-prod', small: true, ic: 'trash', title: 'Excluir', data: { id: p.id } })}</div></td></tr>`;
  }).join('');
  return `<div class="alert alert-info" style="margin-bottom:14px">${icon('info', 18)}<div>Produtos com movimentos ou pedidos não podem ser excluídos: <b>inative</b> para esconder dos novos pedidos e manter o histórico.</div></div>
  ${section('Produtos e kits', lista.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Produto</th><th>Grade</th><th class="num">Preço</th><th class="num">Custo</th><th class="num">Margem</th><th class="num">Mínimo</th><th class="num">Estoque</th><th>Situação</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>` : empty('Catálogo vazio', 'Cadastre as peças que você vende (camisa, short, boné...) e depois monte kits.', btn('Novo produto', { act: 'novo-produto', kind: 'primary', ic: 'plus' })), btn('Novo kit', { act: 'novo-kit', small: true, ic: 'plus' }) + btn('Novo produto', { act: 'novo-produto', kind: 'primary', small: true, ic: 'plus' }), 'card-flush')}`;
}
function produtoUsado(id) {
  return S.all('movimentos').some((m) => m.produtoId === id) || S.all('alunoItens').some((p) => (p.itens || []).some((it) => it.produtoId === id)) || S.all('produtos').some((p) => (p.componentes || []).some((x) => x.produtoId === id));
}

// ---------------------------------------------------------------- TROCAS E DEVOLUÇÕES
function trocasLista(c) {
  const q = norm(qTroca).trim();
  const lim = c.cfg.trocaUniformeDias ?? 15;
  const ent = c.pedidos.filter((p) => p.status === 'entregue' && (!q || norm(c.alunoMap.get(p.alunoId)?.nome || '').includes(q))).sort((a, b) => (b.entregueEm || '').localeCompare(a.entregueEm || '')).slice(0, 25);
  if (!ent.length) return empty('Nenhuma entrega encontrada', q ? 'Tente outro nome.' : 'Quando você entregar um uniforme, ele poderá ser trocado ou devolvido por aqui.');
  return `<div class="list">${ent.map((p) => {
    const dias = p.entregueEm ? diffDays(today(), p.entregueEm) : 0;
    const dentro = dias <= lim;
    return `<div class="li"><div class="grow"><b>${esc(c.alunoMap.get(p.alunoId)?.nome || 'Aluno removido')}</b><div class="small muted">${esc(resumoItens(itensAtuais(p), 4))} · entregue em ${fmtDate(p.entregueEm)} (há ${dias} dia${dias === 1 ? '' : 's'})</div></div>${dentro ? pill(`Troca de tamanho até ${fmtDate(addDays(p.entregueEm, lim))}`, 'ok') : pill('Fora do prazo de troca', 'warn')}${(p.trocas || []).length ? pill(`${p.trocas.length} troca(s)`, 'info') : ''}${btn('Trocar ou devolver', { act: 'nova-troca', small: true, kind: 'soft', ic: 'swap', data: { id: p.id } })}</div>`;
  }).join('')}</div>`;
}
function trocasHTML(c) {
  const lim = c.cfg.trocaUniformeDias ?? 15;
  const hist = c.pedidos.flatMap((p) => (p.trocas || []).map((t) => ({ t, p }))).sort((a, b) => (b.t.data || '').localeCompare(a.t.data || ''));
  const histRows = hist.map(({ t, p }) => `<tr><td class="nowrap">${fmtDate(t.data)}</td><td><button type="button" class="uni-lnk" data-act="pedido" data-id="${esc(p.id)}">${esc(c.alunoMap.get(p.alunoId)?.nome || 'Aluno')}</button></td><td>${t.qtd}× ${esc(t.nome || 'Peça')} <b>${esc(t.tamanhoAntigo || '')}</b>${t.tamanhoNovo ? ` → <b>${esc(t.tamanhoNovo)}</b>` : ' (devolvida)'}</td><td>${pill(MOTIVO_TROCA[t.motivo] || t.motivo, t.motivo === 'defeito' ? 'danger' : 'muted')}${t.foraDoPrazo ? ' ' + pill('Fora do prazo (autorizada)', 'warn') : ''}</td><td class="small">${esc(t.obs || '')}${t.reembolso?.valor ? ` Reembolso manual ${money(t.reembolso.valor)}.` : ''}</td></tr>`).join('');
  return `<div class="alert alert-info" style="margin-bottom:14px">${icon('info', 18)}<div><b>Regras de troca.</b> Troca de tamanho sem defeito: até <b>${lim} dias</b> após a entrega (você pode autorizar fora do prazo). Defeito é sempre aceito: o Código de Defesa do Consumidor dá 30 dias (produto não durável) ou 90 dias (durável) para reclamar. Mude o prazo em Configurações.</div></div>
  ${section('Registrar troca ou devolução', `<div class="toolbar"><div class="search">${icon('search', 16)}<input id="qt" type="search" placeholder="Buscar aluno com uniforme entregue" value="${esc(qTroca)}" aria-label="Buscar aluno"></div></div><div id="res">${trocasLista(c)}</div>`, '', 'card-flush')}
  ${section('Histórico de trocas e devoluções', histRows ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Data</th><th>Aluno</th><th>Peça</th><th>Motivo</th><th>Observação</th></tr></thead><tbody>${histRows}</tbody></table></div>` : empty('Nenhuma troca registrada', 'As trocas e devoluções feitas ficam guardadas aqui e no pedido.'), '', 'card-flush uni-gap')}`;
}

// ---------------------------------------------------------------- view
export const view = {
  id: 'uniformes', label: 'Uniformes', icon: 'shirt', group: 'Loja',
  badge() {
    try {
      const d = data();
      const idx = stockIdx(d.movs, d.pedidos);
      return d.pedidos.filter((p) => p.status === 'pronto').length + skusAbaixo(d.prods, idx).length;
    } catch { return 0; }
  },
  render(root) {
    ROOT = root;
    const c = ctxNow();
    const nAbertos = c.pedidos.filter((p) => ABERTOS.includes(p.status)).length;
    const nCompras = comprasRows(c).filter((r) => r.comprar > 0).length;
    const tabs = TABS.map(([id, label]) => ({ id, label, badge: id === 'pedidos' ? nAbertos || '' : id === 'compras' ? nCompras || '' : '' }));
    const body = { painel: painelHTML, pedidos: pedidosHTML, estoque: estoqueHTML, compras: comprasHTML, catalogo: catalogoHTML, trocas: trocasHTML }[tab](c);
    root.innerHTML = pageHead('Uniformes', 'Quem tem uniforme, o que falta entregar, estoque e compras. Uniforme é opcional: nunca condição para matricular.', btn('Novo pedido', { act: 'novo-pedido', kind: 'primary', ic: 'plus' })) + tabsHTML(tabs, tab) + `<div id="uni-body">${body}</div>`;
    if (bound.has(root)) return;
    bound.add(root);
    bindEvents(root);
  },
};

function rerender() {
  if (!ROOT) return;
  const id = document.activeElement?.id;
  view.render(ROOT);
  if (id) document.getElementById(id)?.focus();
}
function updateRes() {
  const el = ROOT?.querySelector('#res');
  if (!el) return;
  const c = ctxNow();
  el.innerHTML = tab === 'painel' ? painelLista(c) : tab === 'pedidos' ? pedidosLista(c) : tab === 'trocas' ? trocasLista(c) : el.innerHTML;
}
function goTab(t) { tab = t; rerender(); window.scrollTo(0, 0); }

const ACT = {
  'novo-pedido': () => abrirNovoPedido(),
  novo: (el) => abrirNovoPedido(el.dataset.aluno),
  entregar: (el) => entregarPedido(el.dataset.id),
  avisar: (el) => nav.open('avisarUniforme', el.dataset.id),
  pedido: (el) => abrirPedido(el.dataset.id),
  cobrar: (el) => nav.open('cobrarWhats', el.dataset.id),
  aluno: (el) => nav.open('aluno', el.dataset.id),
  ir: (el) => goTab(el.dataset.tab),
  'ver-cancelados': () => { fPed = 'cancelados-alunos'; goTab('pedidos'); },
  'limpar-filtros': () => { fCard = ''; fTurma = ''; fTam = ''; qPainel = ''; rerender(); },
  entrada: (el) => abrirEntrada({ produtoId: el.dataset.p }),
  inventario: (el) => abrirInventario(el.dataset.p),
  perda: (el) => abrirPerda(el.dataset.p),
  'export-hist': () => exportarHistorico(),
  encomendar: () => abrirEncomendar(),
  'copiar-compras': () => copiarCompras(),
  receber: (el) => abrirReceber(el.dataset.id),
  'cancelar-enc': (el) => cancelarEncomenda(el.dataset.id),
  'novo-produto': () => abrirProduto(),
  'novo-kit': () => abrirKit(),
  'editar-prod': (el) => { const p = S.get('produtos', el.dataset.id); if (p) (isKit(p) ? abrirKit(p) : abrirProduto(p)); },
  'toggle-prod': async (el) => { const p = S.get('produtos', el.dataset.id); if (!p) return; try { await S.patch('produtos', p.id, { ativo: p.ativo === false }); toast(p.ativo === false ? 'Produto ativado' : 'Produto inativado: some dos novos pedidos, o histórico fica guardado'); } catch (e) { toast('Não foi possível salvar: ' + (e?.message || e), 'danger'); } },
  'del-prod': (el) => excluirProduto(el.dataset.id),
  'nova-troca': (el) => abrirTroca(el.dataset.id),
};
function bindEvents(root) {
  on(root, 'click', '[data-tab]', (e, el) => goTab(el.dataset.tab));
  on(root, 'click', '[data-card]', (e, el) => { fCard = fCard === el.dataset.card ? '' : el.dataset.card; rerender(); });
  on(root, 'click', '[data-ped]', (e, el) => { fPed = el.dataset.ped; rerender(); });
  on(root, 'click', '[data-act]', (e, el) => { const fn = ACT[el.dataset.act]; if (fn) Promise.resolve(fn(el, e)).catch((err) => { console.error(err); toast(err?.message || 'Algo deu errado', 'danger'); }); });
  on(root, 'change', '[data-f]', (e, el) => {
    const f = el.dataset.f;
    if (f === 'turma') fTurma = el.value;
    else if (f === 'tam') fTam = el.value;
    else if (f === 'hprod') { hProd = el.value; hTam = ''; }
    else if (f === 'htam') hTam = el.value;
    else if (f === 'htipo') hTipo = el.value;
    else if (f === 'inativos') verInativos = el.checked;
    rerender();
  });
  const busca = debounce((t) => {
    if (t.id === 'qp') qPainel = t.value; else if (t.id === 'qpd') qPed = t.value; else if (t.id === 'qt') qTroca = t.value; else return;
    updateRes();
  }, 120);
  root.addEventListener('input', (e) => busca(e.target));
}

// ---------------------------------------------------------------- modal dinâmico (estado + repintura)
function dynModal({ title, subtitle = '', size = 'lg', draw, onInput, onChange, onClick, actions = [{ label: 'Fechar', kind: 'ghost' }], onOpen, onClose, live = false }) {
  const body = document.createElement('div');
  const api = { body, paint: () => { body.innerHTML = draw(api); }, $: (s) => body.querySelector(s), $$: (s) => [...body.querySelectorAll(s)] };
  api.paint();
  body.addEventListener('input', (e) => onInput?.(e.target, e, api));
  body.addEventListener('change', (e) => onChange?.(e.target, e, api));
  body.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && body.contains(b)) onClick?.(b, e, api); });
  let un = null;
  const m = modal({
    title, subtitle, size, body, actions,
    onOpen: (el, close) => {
      bindMoneyInputs(el);
      api.el = el; api.close = close;
      if (live) un = S.subscribe(() => { const a = document.activeElement; if (a && body.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return; api.paint(); });
      onOpen?.(el, close, api);
    },
    onClose: () => { un?.(); onClose?.(); },
  });
  api.close = m.close; api.el = m.el;
  return api;
}
// lê um campo [data-k] para dentro do estado (ou de um item do estado quando tem data-i)
function lerCampo(t, st, lista = 'itens') {
  const k = t.dataset?.k;
  if (!k) return false;
  const alvo = t.dataset.i !== undefined ? st[lista]?.[Number(t.dataset.i)] : st;
  if (!alvo) return false;
  alvo[k] = t.type === 'checkbox' ? t.checked : t.hasAttribute('data-money') ? num(t.value) : t.type === 'number' ? (t.value === '' ? '' : Number(t.value)) : t.value;
  return true;
}
const irPara = (t) => { tab = t; nav.go('uniformes'); };
let ultimoOperador = '';

// ---------------------------------------------------------------- NOVO PEDIDO
function sugerirTamanho(prod, aluno) {
  const tams = R.tamanhosDoProduto(prod);
  if (tams.length === 1) return tams[0];
  const s = ['camisa', 'regata'].includes(prod.tipo) ? aluno?.tamanhoCamisa : prod.tipo === 'short' ? aluno?.tamanhoShort : '';
  return s && tams.includes(s) ? s : '';
}
function linhasDoProduto(prod, aluno, prodMap) {
  if (!isKit(prod)) return [{ produtoId: prod.id, nome: prod.nome, tamanho: sugerirTamanho(prod, aluno), qtd: 1, preco: Number(prod.preco) || 0 }];
  const comps = (prod.componentes || []).map((x) => ({ p: prodMap.get(x.produtoId), qtd: Number(x.qtd) || 1 })).filter((x) => x.p);
  if (!comps.length) return [];
  const lista = sum(comps, (x) => (Number(x.p.preco) || 0) * x.qtd);
  let resto = Number(prod.preco) || 0;
  return comps.map((x, i) => {
    const share = i === comps.length - 1 ? resto : round2((Number(prod.preco) || 0) * (lista ? ((Number(x.p.preco) || 0) * x.qtd) / lista : 1 / comps.length));
    resto = round2(resto - share);
    return { produtoId: x.p.id, nome: x.p.nome, tamanho: sugerirTamanho(x.p, aluno), qtd: x.qtd, preco: round2(share / x.qtd), kitNome: prod.nome };
  });
}
function abrirNovoPedido(alunoId, prefill = {}) {
  const c0 = ctxNow();
  const vendaveis = c0.prods.filter((p) => p.ativo !== false).sort((a, b) => (isKit(b) - isKit(a)) || byName(a, b));
  if (!vendaveis.length) { toast('Cadastre os produtos antes de fazer pedidos: aba Catálogo.', 'warn'); irPara('catalogo'); return; }
  const pf = prefill.pagamento || {};
  const st = {
    alunoId: alunoId || prefill.alunoId || '', itens: [], forma: pf.forma || 'avista', parcelas: String(pf.parcelas || 2), recebido: false, formaRec: 'pix', venc: today(), motivo: pf.motivo || '',
    previsao: addDays(today(), 15), obs: prefill.obs || '', salvarTam: true, trocaDe: prefill.trocaDe || '',
  };
  const aluno = () => S.get('alunos', st.alunoId);
  if (prefill.itens?.length) st.itens = prefill.itens.map((it) => ({ produtoId: it.produtoId, nome: it.nome || c0.prodMap.get(it.produtoId)?.nome || 'Peça', tamanho: it.tamanho || '', qtd: it.qtd || 1, preco: Number(it.preco ?? c0.prodMap.get(it.produtoId)?.preco) || 0, manual: !!it.tamanho }));
  const alunosOpc = c0.alunos.filter((a) => a.status !== 'cancelado' || a.id === st.alunoId).sort(byName);
  const draw = () => `
    <div class="alert alert-info">${icon('info', 18)}<div><b>Uniforme é opcional.</b> A matrícula e as aulas não dependem de comprar uniforme.</div></div>
    <div class="stack uni-np" style="margin-top:12px">
      <div class="field"><label for="np_aluno">Aluno</label><select id="np_aluno" data-k="alunoId"><option value="">Escolha o aluno…</option>${alunosOpc.map((a) => `<option value="${esc(a.id)}"${a.id === st.alunoId ? ' selected' : ''}>${esc(a.nome)}${a.status !== 'ativo' ? ` (${esc(R.statusAlunoLabel(a.status))})` : ''}</option>`).join('')}</select><div id="np-alu"></div></div>
      <div class="field"><label for="np_add">Adicionar peça ou kit</label><select id="np_add"><option value="">Escolha um produto ou kit para adicionar…</option>${vendaveis.map((p) => `<option value="${esc(p.id)}">${isKit(p) ? 'Kit: ' : ''}${esc(p.nome)}${p.cor ? ` (${esc(p.cor)})` : ''} · ${esc(money(p.preco))}</option>`).join('')}</select></div>
      <div id="np-lines"></div>
      <div id="np-tam"></div>
      <div id="np-sum"></div>
      <div class="field" id="np-prev" hidden><label for="np_prev">Previsão de entrega (avise o aluno)</label><input id="np_prev" type="date" data-k="previsao" value="${esc(st.previsao)}" min="${today()}"><small class="hint">Como falta estoque, o pedido fica Solicitado. Informe ao aluno quando a peça deve chegar.</small></div>
      <div class="form form-2">
        <div class="field"><label for="np_forma">Forma de pagamento</label><select id="np_forma" data-k="forma">${opts([['avista', 'À vista'], ['parcelado', 'Parcelado na mensalidade'], ['cortesia', 'Cortesia (sem cobrança)']], st.forma)}</select></div>
        <div class="field" id="np-parc"><label for="np_parc">Número de parcelas</label><select id="np_parc" data-k="parcelas">${[2, 3, 4, 5, 6].map((n) => `<option value="${n}"${String(n) === st.parcelas ? ' selected' : ''}>${n}x</option>`).join('')}</select></div>
        <div class="field span-2" id="np-mot"><label for="np_mot">Motivo da cortesia</label><input id="np_mot" type="text" data-k="motivo" value="${esc(st.motivo)}" placeholder="Ex.: brinde de matrícula, bolsa, premiação"></div>
        <div class="field span-2" id="np-av"><label class="check"><input type="checkbox" id="np_rec" data-k="recebido"${st.recebido ? ' checked' : ''}><span>Já recebi o pagamento agora</span></label></div>
        <div class="field" id="np-av-forma"><label for="np_fr">Forma de recebimento</label><select id="np_fr" data-k="formaRec">${opts(R.FORMAS.filter((f) => f.v !== 'convenio').map((f) => [f.v, f.l]), st.formaRec)}</select></div>
        <div class="field" id="np-av-venc"><label for="np_venc">Vencimento da cobrança</label><input id="np_venc" type="date" data-k="venc" value="${esc(st.venc)}"></div>
      </div>
      <div id="np-pv" class="small muted"></div>
      <div class="field"><label for="np_obs">Observação (opcional)</label><textarea id="np_obs" rows="2" data-k="obs" placeholder="Ex.: estampar o nome nas costas">${esc(st.obs)}</textarea></div>
    </div>`;
  const lineHTML = (it, i, c) => {
    const prod = c.prodMap.get(it.produtoId);
    const tams = prod ? R.tamanhosDoProduto(prod) : [it.tamanho || 'Único'];
    return `<div class="uni-line">
      <div class="uni-line-n"><b>${esc(it.nome)}</b>${it.kitNome ? `<small class="muted">do kit ${esc(it.kitNome)}</small>` : ''}</div>
      <div class="field"><label for="np_t${i}">Tamanho</label><select id="np_t${i}" data-k="tamanho" data-i="${i}"><option value="">Escolha…</option>${tams.map((t) => { const d = c.idx.d(K(it.produtoId, t)); return `<option value="${esc(t)}"${t === it.tamanho ? ' selected' : ''}>${esc(t)} · ${d > 0 ? `${d} em estoque` : 'sem estoque'}</option>`; }).join('')}</select></div>
      <div class="field"><label for="np_q${i}">Qtd</label><input id="np_q${i}" type="number" min="1" step="1" data-k="qtd" data-i="${i}" value="${esc(it.qtd)}"></div>
      <div class="field"><label for="np_p${i}">Preço unitário</label>${moneyInput(`np_p${i}`, 'preco', it.preco, ` data-i="${i}"`)}</div>
      <button type="button" class="btn btn-ghost btn-icon" data-a="rm" data-i="${i}" title="Remover peça" aria-label="Remover ${esc(it.nome)}">${icon('trash', 16)}</button></div>`;
  };
  const calc = () => {
    const c = ctxNow();
    const need = needMap(st.itens.filter((it) => it.tamanho));
    const linhas = st.itens.map((it, i) => { const k = K(it.produtoId, it.tamanho); const disp = c.idx.d(k); const nec = need.get(k) || 0; return { it, i, semTam: !it.tamanho, disp, nec, ok: !!it.tamanho && disp >= nec }; });
    const total = round2(sum(st.itens, (it) => (Number(it.qtd) || 0) * (Number(it.preco) || 0)));
    const falta = linhas.filter((l) => !l.semTam && !l.ok);
    return { c, linhas, total, falta, tudoOk: st.itens.length > 0 && linhas.every((l) => l.ok) };
  };
  let api;
  const q = (s) => api.$(s);
  const fillAluno = () => {
    const a = aluno(); const el = q('#np-alu'); if (!el) return;
    if (!a) { el.innerHTML = ''; return; }
    const abertos = S.all('alunoItens').filter((p) => p.alunoId === a.id && ABERTOS.includes(p.status));
    el.innerHTML = [
      a.status === 'trancado' ? `<div class="alert alert-warn" style="margin-top:6px">${icon('alert', 16)}<div>Matrícula trancada. Você pode fazer o pedido mesmo assim.</div></div>` : '',
      a.status === 'experimental' ? `<div class="alert alert-info" style="margin-top:6px">${icon('info', 16)}<div>Aluno em fase experimental.</div></div>` : '',
      abertos.length ? `<div class="alert alert-warn" style="margin-top:6px">${icon('alert', 16)}<div>Este aluno já tem pedido em andamento (${esc(abertos.map((p) => resumoItens(p.itens, 2)).join('; '))}). Confira antes de criar outro.</div></div>` : '',
      `<small class="hint">Tamanhos no cadastro: camisa <b>${esc(a.tamanhoCamisa || 'não informado')}</b> · short <b>${esc(a.tamanhoShort || 'não informado')}</b></small>`,
    ].join('');
  };
  const fillLines = () => { const c = ctxNow(); q('#np-lines').innerHTML = st.itens.length ? st.itens.map((it, i) => lineHTML(it, i, c)).join('') : '<p class="muted small">Nenhuma peça ainda. Escolha acima um produto ou um kit.</p>'; };
  const tamParaSalvar = () => {
    const a = aluno(); const out = {}; if (!a) return out;
    const pm = new Map(S.all('produtos').map((p) => [p.id, p]));
    for (const it of st.itens) {
      if (!it.tamanho || it.tamanho === 'Único') continue;
      const tipo = pm.get(it.produtoId)?.tipo;
      if (['camisa', 'regata'].includes(tipo) && !a.tamanhoCamisa && !out.tamanhoCamisa) out.tamanhoCamisa = it.tamanho;
      if (tipo === 'short' && !a.tamanhoShort && !out.tamanhoShort) out.tamanhoShort = it.tamanho;
    }
    return out;
  };
  const fillTam = () => {
    const out = tamParaSalvar(); const a = aluno(); const el = q('#np-tam'); if (!el) return;
    const ks = Object.keys(out);
    el.innerHTML = ks.length ? `<label class="check"><input type="checkbox" data-k="salvarTam"${st.salvarTam ? ' checked' : ''}><span>Salvar ${ks.map((k) => `${k === 'tamanhoCamisa' ? 'camisa' : 'short'} ${esc(out[k])}`).join(' e ')} no cadastro de ${esc(a.nome)} (estava vazio)</span></label>` : '';
  };
  const fillSum = () => {
    const r = calc(); const el = q('#np-sum'); if (!el) return;
    const semTam = r.linhas.some((l) => l.semTam);
    el.innerHTML = st.itens.length ? `<div class="uni-sum"><div class="row-between"><b>Total do pedido</b><b class="num" style="font-size:20px">${money(r.total)}</b></div>
      <div class="stack-sm" style="margin-top:8px">${r.linhas.map((l) => `<div class="row small" style="justify-content:space-between"><span>${esc(l.it.nome)} ${esc(l.it.tamanho || '')} ×${esc(l.it.qtd || 0)}</span>${l.semTam ? pill('Escolha o tamanho', 'muted') : l.ok ? pill(`Em estoque (${l.disp})`, 'ok') : pill(l.disp > 0 ? `Só ${l.disp} em estoque` : 'Sem estoque: será encomendado', 'warn')}</div>`).join('')}</div>
      ${semTam ? '' : r.tudoOk ? `<div class="alert alert-ok" style="margin-top:10px">${icon('check', 16)}<div>Todas as peças estão em estoque. O pedido já fica <b>pronto para retirada</b> (peças separadas).</div></div>` : `<div class="alert alert-warn" style="margin-top:10px">${icon('clock', 16)}<div>Falta estoque de ${esc(r.falta.map((l) => `${l.it.nome} ${l.it.tamanho}`).join(', '))}. O pedido fica <b>Solicitado</b> (a comprar) e só fica pronto quando tudo chegar: não há entrega parcial.</div></div>`}</div>` : '';
    q('#np-prev').hidden = !(r.falta.length > 0);
    // pagamento
    q('#np-parc').hidden = st.forma !== 'parcelado';
    q('#np-mot').hidden = st.forma !== 'cortesia';
    q('#np-av').hidden = st.forma !== 'avista';
    q('#np-av-forma').hidden = !(st.forma === 'avista' && st.recebido);
    q('#np-av-venc').hidden = !(st.forma === 'avista' && !st.recebido);
    const pv = q('#np-pv');
    if (st.forma === 'parcelado') {
      const n = Number(st.parcelas) || 2, v = round2(r.total / n), a = aluno();
      const dia = a?.diaVencimento || S.config().diaVencimentoPadrao || 10;
      pv.innerHTML = `${n}x de <b>${money(v)}</b>${r.total && round2(v * n) !== r.total ? ` (a última ajusta os centavos)` : ''}, cobradas junto com a mensalidade, a partir de <b>${fmtMonth(addMonths(monthKey(today()), 1))}</b>, vencendo no dia ${dia}.`;
    } else if (st.forma === 'cortesia') pv.textContent = 'Cortesia não gera cobrança. A saída do estoque fica registrada como brinde.';
    else pv.textContent = st.recebido ? 'A cobrança será criada já como paga hoje.' : 'Será criada uma cobrança com o vencimento escolhido.';
  };
  const refreshAll = () => { fillAluno(); fillLines(); fillTam(); fillSum(); };
  api = dynModal({
    title: prefill.trocaDe ? 'Novo pedido (troca)' : 'Novo pedido de uniforme', size: 'lg', draw,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, { label: 'Criar pedido', kind: 'primary', onClick: () => salvar() }],
    onOpen: (el, close, a) => { api = a; refreshAll(); },
    onInput: (t) => { if (lerCampo(t, st) && t.dataset.k !== 'alunoId') fillSum(); },
    onChange: (t) => {
      if (t.id === 'np_add') {
        const prod = S.get('produtos', t.value); t.value = '';
        if (!prod) return;
        const c = ctxNow();
        const novas = linhasDoProduto(prod, aluno(), c.prodMap);
        if (!novas.length) { toast('Este kit não tem peças cadastradas. Edite o kit no Catálogo.', 'warn'); return; }
        st.itens.push(...novas); fillLines(); fillTam(); fillSum(); return;
      }
      if (!lerCampo(t, st)) return;
      const k = t.dataset.k;
      if (t.dataset.i !== undefined && k === 'tamanho') st.itens[Number(t.dataset.i)].manual = true;
      if (k === 'alunoId') { const c = ctxNow(); st.itens.forEach((it) => { if (!it.manual) { const pr = c.prodMap.get(it.produtoId); if (pr) it.tamanho = sugerirTamanho(pr, aluno()); } }); refreshAll(); return; }
      if (k === 'tamanho') { fillTam(); }
      fillSum();
    },
    onClick: (b) => {
      if (b.dataset.a === 'rm') { st.itens.splice(Number(b.dataset.i), 1); fillLines(); fillTam(); fillSum(); }
    },
  });
  async function salvar() {
    const a = aluno();
    if (!a) { toast('Escolha o aluno.', 'warn'); return false; }
    if (a.status === 'cancelado') { toast('Este aluno está cancelado. Reative a matrícula antes de fazer um pedido.', 'warn'); return false; }
    if (!st.itens.length) { toast('Adicione ao menos uma peça ou kit.', 'warn'); return false; }
    for (const it of st.itens) {
      if (!it.tamanho) { toast(`Escolha o tamanho de ${it.nome}.`, 'warn'); return false; }
      if (!(Number(it.qtd) >= 1) || !Number.isInteger(Number(it.qtd))) { toast(`Informe uma quantidade inteira para ${it.nome}.`, 'warn'); return false; }
      if (!(Number(it.preco) >= 0) || it.preco === '') { toast(`Informe o preço de ${it.nome}.`, 'warn'); return false; }
    }
    const r = calc();
    if (st.forma === 'cortesia' && !String(st.motivo).trim()) { toast('Informe o motivo da cortesia.', 'warn'); return false; }
    if (st.forma !== 'cortesia' && r.total <= 0) { toast('O valor do pedido está zerado. Informe os preços ou escolha cortesia.', 'warn'); return false; }
    if (st.forma === 'avista' && !st.recebido && !st.venc) { toast('Informe o vencimento da cobrança.', 'warn'); return false; }
    const status = r.tudoOk ? 'pronto' : 'solicitado';
    const itens = st.itens.map((it) => ({ produtoId: it.produtoId, nome: it.nome, tamanho: it.tamanho, qtd: Number(it.qtd), preco: round2(Number(it.preco)) }));
    const pedido = await criarPedidoUniforme({
      aluno: a, itens, forma: st.forma, parcelas: Number(st.parcelas) || 2, motivo: String(st.motivo).trim(), recebido: st.recebido, formaRec: st.formaRec, venc: st.venc,
      previsao: st.previsao, obs: String(st.obs).trim(), trocaDe: st.trocaDe, salvarTam: st.salvarTam ? tamParaSalvar() : null, status,
    });
    toast(status === 'pronto' ? 'Pedido criado: peças separadas, pronto para retirada.' : 'Pedido criado. Falta estoque: veja a aba Compras.', 'ok');
    try { prefill._aoSalvar?.(pedido); } catch (e) { console.error(e); }
    return undefined;
  }
}

// ---------------------------------------------------------------- DETALHE DO PEDIDO
function abrirPedido(id) {
  if (!S.get('alunoItens', id)) { toast('Pedido não encontrado.', 'warn'); return; }
  const api = dynModal({ title: 'Pedido de uniforme', size: 'lg', live: true, draw: () => detalheHTML(id), onClick: (b) => detalheAcao(b, id) });
  return api;
}
function detalheHTML(id) {
  const c = ctxNow();
  const p = S.get('alunoItens', id);
  if (!p) return empty('Pedido removido', 'Este pedido não existe mais.');
  const a = c.alunoMap.get(p.alunoId);
  const pg = pagInfo(p, c.mens);
  const hoje = today();
  const hist = p.historico || [];
  const dataDe = (s) => (s === 'solicitado' ? p.data : s === 'entregue' ? p.entregueEm : [...hist].reverse().find((h) => h.status === s)?.data) || '';
  const passos = ['solicitado', 'encomendado', 'pronto', 'entregue'];
  const atual = passos.indexOf(p.status);
  const steps = p.status === 'cancelado' ? `<div class="alert alert-danger">${icon('x', 16)}<div><b>Pedido cancelado</b>${p.canceladoEm ? ` em ${fmtDate(p.canceladoEm)}` : ''}${p.motivoCancelamento ? `: ${esc(p.motivoCancelamento)}` : ''}</div></div>`
    : `<ol class="uni-steps">${passos.map((s, i) => `<li class="${i < atual ? 'done' : i === atual ? 'now' : ''}"><span class="uni-dot">${i < atual ? icon('check', 12) : i + 1}</span><b>${STATUS_LABEL[s]}</b><small>${dataDe(s) && i <= atual ? fmtDate(dataDe(s)) : ''}</small></li>`).join('')}</ol>`;
  const faltas = p.status === 'solicitado' || p.status === 'encomendado' ? faltasDoPedido(p, c.idx) : [];
  const atrasado = p.status === 'encomendado' && p.previsaoEntrega && p.previsaoEntrega < hoje;
  const linhas = (p.itens || []).map((it) => {
    const k = K(it.produtoId, it.tamanho);
    const sit = p.status === 'entregue' ? pill('Entregue', 'ok') : p.status === 'pronto' ? pill('Separada', 'brand') : p.status === 'cancelado' ? '' : (c.idx.d(k) >= (Number(it.qtd) || 0) ? pill('Em estoque', 'ok') : pill('Falta comprar', 'warn'));
    return `<tr><td><b>${esc(nomeDoItem(it, c.prodMap))}</b></td><td>${esc(it.tamanho || 'Único')}</td><td class="num">${it.qtd}</td><td class="num">${money(it.preco)}</td><td class="num">${money((Number(it.qtd) || 0) * (Number(it.preco) || 0))}</td><td>${sit}</td></tr>`;
  }).join('');
  const cobr = cobrancasDoPedido(c.mens, id);
  const cobrHTML = cobr.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Cobrança</th><th>Vencimento</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead><tbody>${cobr.map((m) => { const s = R.statusMensalidade(m, hoje); return `<tr><td>${esc(m.descricao)}</td><td>${fmtDate(m.vencimento)}</td><td class="num">${money(m.valorBase)}</td><td>${pill(R.STATUS_MENS_LABEL[s] || s, R.STATUS_MENS_KIND[s] || 'muted')}${m.status === 'paga' ? `<div class="small muted">${fmtDate(m.pagoEm)} · ${esc(R.formaLabel(m.forma))}</div>` : ''}</td><td><div class="cell-actions">${m.status === 'aberta' ? btn('Dar baixa', { act: '', small: true, kind: 'soft', data: { a: 'baixa', m: m.id } }) + btn('Cobrar', { small: true, data: { a: 'cobrar', m: m.id } }) : ''}</div></td></tr>`; }).join('')}</tbody></table></div>` : `<p class="muted small">${p.pagamento?.forma === 'cortesia' ? `Cortesia${p.pagamento.motivo ? `: ${esc(p.pagamento.motivo)}` : ''}. Não há cobrança.` : 'Nenhuma cobrança ligada a este pedido.'}</p>`;
  const movs = c.movs.filter((m) => m.ref === id).sort((x, y) => (x.data || '').localeCompare(y.data || ''));
  const trocas = p.trocas || [];
  const abre = ABERTOS.includes(p.status);
  const acoes = [
    p.status === 'pronto' ? `<button type="button" class="btn btn-primary" data-a="entregar">${icon('box', 16)}<span>Entregar</span></button><button type="button" class="btn btn-soft" data-a="avisar">${icon('whats', 16)}<span>Avisar que chegou</span></button>` : '',
    p.status === 'solicitado' ? `<button type="button" class="btn btn-soft" data-a="encomendar">${icon('check', 16)}<span>Marcar como encomendado</span></button>` : '',
    p.status === 'solicitado' || p.status === 'encomendado' ? `<button type="button" class="btn btn-soft" data-a="conferir">${icon('box', 16)}<span>Peças chegaram: conferir estoque</span></button>` : '',
    p.status === 'entregue' ? `<button type="button" class="btn btn-soft" data-a="trocar">${icon('swap', 16)}<span>Trocar ou devolver</span></button>` : '',
    abre ? `<button type="button" class="btn btn-ghost" data-a="editar">${icon('edit', 16)}<span>Editar previsão e observação</span></button>` : '',
    p.status === 'entregue' && !(p.trocas || []).length ? `<button type="button" class="btn btn-ghost" data-a="desfazer">${icon('refresh', 16)}<span>Desfazer entrega</span></button>` : '',
    abre ? `<button type="button" class="btn btn-ghost" data-a="cancelar" style="color:var(--danger)">${icon('x', 16)}<span>Cancelar pedido</span></button>` : '',
  ].join('');
  return `<div class="stack">
    <div class="row-between"><div class="who">${avatar(a?.nome || '?', 42)}<div><b style="font-size:17px">${a ? `<button type="button" class="uni-lnk" data-a="aluno">${esc(a.nome)}</button>` : 'Aluno removido'}</b><small>Pedido de ${fmtDate(p.data)}${a && a.status !== 'ativo' ? ` · aluno ${esc(R.statusAlunoLabel(a.status).toLowerCase())}` : ''}</small></div></div><div class="row">${statusPill(p)}${pill(pg.label, pg.kind)}</div></div>
    ${a?.status === 'cancelado' && abre ? `<div class="alert alert-warn">${icon('alert', 16)}<div>Este aluno foi cancelado e ainda tem pedido aberto. Cancele o pedido para liberar as peças e encerrar a cobrança em aberto.</div></div>` : ''}
    ${steps}
    ${faltas.length ? `<div class="alert alert-warn">${icon('alert', 16)}<div><b>O que falta para ficar pronto:</b> ${esc(faltas.map((f) => `${f.falta}× ${f.it ? nomeDoItem(f.it, c.prodMap) : 'peça'} ${f.it?.tamanho || ''}`.trim()).join('; '))}. O pedido só é entregue completo (sem entrega parcial).${p.previsaoEntrega ? ` Previsão: <b>${fmtDate(p.previsaoEntrega)}</b>${atrasado ? ' (atrasada)' : ''}.` : ''}${p.fornecedor ? ` Fornecedor: ${esc(p.fornecedor)}.` : ''}</div></div>` : ''}
    <div class="row">${acoes}</div>
    <section><h3 style="margin-bottom:6px">Peças</h3><div class="scroll-x"><table class="tbl"><thead><tr><th>Peça</th><th>Tam.</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Total</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>
      <div class="row-between small" style="padding:8px 14px"><span class="muted">${esc(pagLabelForma(p))}${p.previsaoEntrega && abre ? ` · previsão ${fmtDate(p.previsaoEntrega)}` : ''}${p.entregueEm ? ` · entregue em ${fmtDate(p.entregueEm)}${p.entreguePor ? ` por ${esc(p.entreguePor)}` : ''}` : ''}</span><b>${p.pagamento?.forma === 'cortesia' ? 'Cortesia' : `Total ${money(totalPedido(p))}`}</b></div></section>
    <section><h3 style="margin-bottom:6px">Pagamento</h3>${cobrHTML}</section>
    ${trocas.length ? `<section><h3 style="margin-bottom:6px">Trocas e devoluções</h3><div class="list">${trocas.map((t) => `<div class="li"><div class="grow"><b>${t.qtd}× ${esc(t.nome || '')} ${esc(t.tamanhoAntigo || '')}${t.tamanhoNovo ? ` → ${esc(t.tamanhoNovo)}` : ' devolvida'}</b><div class="small muted">${fmtDate(t.data)} · ${esc(MOTIVO_TROCA[t.motivo] || t.motivo)}${t.obs ? ` · ${esc(t.obs)}` : ''}</div></div></div>`).join('')}</div></section>` : ''}
    ${movs.length ? `<section><h3 style="margin-bottom:6px">Movimentos de estoque</h3><div class="list">${movs.map((m) => `<div class="li"><span>${fmtDate(m.data)}</span>${pill(MOV_LABEL[m.tipo] || m.tipo, MOV_KIND[m.tipo] || 'muted')}<div class="grow small">${esc(c.prodMap.get(m.produtoId)?.nome || 'Peça')} ${esc(m.tamanho || '')}${m.obs ? ` <span class="muted">· ${esc(m.obs)}</span>` : ''}</div><b class="${m.qtd < 0 ? 'danger-t' : 'ok-t'}">${m.qtd > 0 ? '+' : ''}${m.qtd}</b></div>`).join('')}</div></section>` : ''}
    ${p.obs ? `<section><h3 style="margin-bottom:6px">Observações</h3><p class="small" style="white-space:pre-wrap">${esc(p.obs)}</p></section>` : ''}
  </div>`;
}
function detalheAcao(b, id) {
  const p = S.get('alunoItens', id);
  const a = b.dataset.a;
  const run = (fn) => Promise.resolve(fn()).catch((err) => { console.error(err); toast(err?.message || 'Algo deu errado', 'danger'); });
  if (a === 'entregar') return run(() => entregarPedido(id));
  if (a === 'avisar') return nav.open('avisarUniforme', id);
  if (a === 'encomendar') return run(() => marcarEncomendado(id));
  if (a === 'conferir') return run(() => conferirPronto(id));
  if (a === 'trocar') return run(() => abrirTroca(id));
  if (a === 'cancelar') return run(() => cancelarPedido(id));
  if (a === 'desfazer') return run(() => desfazerEntrega(id));
  if (a === 'editar') return run(() => editarPedido(id));
  if (a === 'baixa') return nav.open('baixaMensalidade', b.dataset.m);
  if (a === 'cobrar') return nav.open('cobrarWhats', b.dataset.m);
  if (a === 'aluno' && p) return nav.open('aluno', p.alunoId);
}
function editarPedido(id) {
  const p = S.get('alunoItens', id); if (!p) return;
  formModal({
    title: 'Editar pedido', size: 'sm', cols: 1, submitLabel: 'Salvar',
    fields: [{ name: 'previsaoEntrega', label: 'Previsão de entrega', type: 'date' }, { name: 'fornecedor', label: 'Fornecedor', type: 'text' }, { name: 'obs', label: 'Observação', type: 'textarea', rows: 3 }],
    values: { previsaoEntrega: p.previsaoEntrega || '', fornecedor: p.fornecedor || '', obs: p.obs || '' },
    onSave: async (v) => { await S.save('alunoItens', clean({ ...p, previsaoEntrega: v.previsaoEntrega || undefined, fornecedor: v.fornecedor || undefined, obs: v.obs || undefined })); toast('Pedido atualizado'); },
  });
}
function marcarEncomendado(id) {
  const p = S.get('alunoItens', id); if (!p) return;
  formModal({
    title: 'Marcar como encomendado', subtitle: 'Registre onde as peças foram compradas e quando devem chegar.', size: 'sm', cols: 1, submitLabel: 'Marcar como encomendado',
    fields: [{ name: 'fornecedor', label: 'Fornecedor', type: 'text', required: true }, { name: 'previsaoEntrega', label: 'Previsão de chegada', type: 'date', required: true }],
    values: { fornecedor: p.fornecedor || '', previsaoEntrega: p.previsaoEntrega || addDays(today(), 10) },
    onSave: async (v) => { await setStatus(p, 'encomendado', { fornecedor: v.fornecedor, previsaoEntrega: v.previsaoEntrega }); toast('Pedido marcado como encomendado'); },
  });
}
async function conferirPronto(id) {
  const c = ctxNow(); const p = S.get('alunoItens', id); if (!p) return;
  const faltas = faltasDoPedido(p, c.idx);
  if (!faltas.length) { await setStatus(p, 'pronto'); toast('Peças separadas: pedido pronto para retirada'); if (await confirmBox({ title: 'Avisar o aluno?', message: 'O pedido está pronto. Deseja avisar o aluno que chegou?', confirmLabel: 'Avisar agora' })) nav.open('avisarUniforme', id); return; }
  const ok = await confirmBox({ title: 'Ainda falta estoque', message: `Faltam: ${faltas.map((f) => `${f.falta}× ${f.it ? nomeDoItem(f.it, c.prodMap) : 'peça'} ${f.it?.tamanho || ''}`.trim()).join('; ')}. Dê entrada na compra no Estoque para o pedido ficar pronto.`, confirmLabel: 'Dar entrada agora' });
  if (ok) abrirEntrada({ itens: faltas.map((f) => ({ produtoId: f.it?.produtoId, tamanho: f.it?.tamanho, qtd: f.falta })) });
}

// ---------------------------------------------------------------- ENTREGAR
function entregarPedido(id) {
  const p0 = S.get('alunoItens', id);
  if (!p0) return;
  if (p0.status === 'entregue') { toast('Este pedido já foi entregue.', 'warn'); return; }
  if (p0.status === 'cancelado') { toast('Este pedido foi cancelado.', 'warn'); return; }
  const st = { data: today(), por: ultimoOperador, obs: '', forcar: false };
  const checar = () => {
    const c = ctxNow(); const p = S.get('alunoItens', id) || p0;
    const linhas = [];
    for (const [k, q] of needMap(p.itens)) {
      const i = k.indexOf('|'); const pid = k.slice(0, i), t = k.slice(i + 1);
      const fis = c.idx.f(k);
      const livre = p.status === 'pronto' ? fis : c.idx.d(k);
      linhas.push({ pid, t, q, fis, ok: fis >= q && livre >= q, reservaOutros: p.status === 'pronto' && fis < c.idx.r(k), nome: c.prodMap.get(pid)?.nome || 'Peça' });
    }
    const pg = pagInfo(p, c.mens);
    const hoje = today();
    let pend = [];
    if (p.pagamento?.forma === 'avista') pend = pg.abertas;
    else if (p.pagamento?.forma === 'parcelado') pend = pg.abertas.filter((m) => m.vencimento <= hoje);
    const exigir = !!c.cfg.entregaSoAposPagamento && (p.pagamento?.forma === 'avista' ? pg.abertas.length > 0 : p.pagamento?.forma === 'parcelado' ? pg.pagas.length === 0 && pg.todas.length > 0 : false);
    return { c, p, linhas, pg, pend, exigir, bloqueado: linhas.some((l) => !l.ok), aluno: c.alunoMap.get(p.alunoId) };
  };
  const draw = () => {
    const r = checar();
    return `<div class="stack">
      <div class="who">${avatar(r.aluno?.nome || '?', 40)}<div><b>${esc(r.aluno?.nome || 'Aluno removido')}</b><small>Pedido de ${fmtDate(r.p.data)} · ${esc(pagLabelForma(r.p))}</small></div></div>
      <div class="list" style="border:1px solid var(--line);border-radius:10px">${r.linhas.map((l) => `<div class="li"><span class="${l.ok ? 'ok-t' : 'danger-t'}">${icon(l.ok ? 'check' : 'alert', 18)}</span><div class="grow"><b>${l.q}× ${esc(l.nome)} ${esc(l.t)}</b><div class="small muted">Na prateleira: ${l.fis}</div></div>${l.ok ? pill('Pode entregar', 'ok') : pill('Sem saldo', 'danger')}${!l.ok ? btn('Ajustar estoque', { small: true, data: { a: 'ajustar', p: l.pid } }) : ''}</div>`).join('')}</div>
      ${r.bloqueado ? `<div class="alert alert-danger">${icon('alert', 16)}<div><b>Não dá para entregar: falta saldo físico no estoque.</b> Se a peça está na arena e só faltou lançar, faça uma contagem em “Ajustar estoque”. Se ela não existe, mantenha o pedido aberto e compre.</div></div>` : ''}
      ${r.linhas.some((l) => l.reservaOutros) ? `<div class="alert alert-warn">${icon('alert', 16)}<div>Atenção: o estoque físico é menor que o total reservado. Entregar este pedido pode deixar outro pedido pronto sem peça.</div></div>` : ''}
      ${r.pend.length ? `<div class="alert alert-warn">${icon('cash', 16)}<div><b>Há pagamento em aberto deste uniforme:</b> ${esc(r.pend.map((m) => `${m.descricao} (${money(m.valorBase)}, vence ${fmtDate(m.vencimento)})`).join('; '))}.${r.c.cfg.entregaSoAposPagamento ? ' Sua regra é entregar só depois de pagar.' : ' Você pode entregar mesmo assim.'}</div></div>` : (r.p.pagamento?.forma === 'parcelado' && r.pg.abertas.length ? `<div class="alert alert-info">${icon('info', 16)}<div>Pagamento parcelado: ${r.pg.pagas.length} de ${r.pg.todas.length} parcelas pagas. As demais vêm junto com a mensalidade.</div></div>` : '')}
      ${r.exigir ? `<label class="check"><input type="checkbox" data-k="forcar"${st.forcar ? ' checked' : ''}><span>Entregar mesmo sem o pagamento</span></label>` : ''}
      <div class="form form-2">
        <div class="field"><label for="en_data">Data da entrega</label><input id="en_data" type="date" data-k="data" max="${today()}" value="${esc(st.data)}"></div>
        <div class="field"><label for="en_por">Entregue por</label><input id="en_por" type="text" data-k="por" value="${esc(st.por)}" placeholder="Seu nome (opcional)"></div>
        <div class="field span-2"><label for="en_obs">Observação (opcional)</label><input id="en_obs" type="text" data-k="obs" value="${esc(st.obs)}" placeholder="Ex.: retirado pela mãe"></div>
      </div></div>`;
  };
  dynModal({
    title: 'Entregar uniforme', size: 'md', live: true, draw,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Confirmar entrega', kind: 'primary',
      onClick: async () => {
        const r = checar();
        if (r.bloqueado) { toast('Sem saldo físico: ajuste o estoque ou compre as peças antes de entregar.', 'warn'); return false; }
        if (r.exigir && !st.forcar) { toast('Há pagamento em aberto. Marque “Entregar mesmo sem o pagamento” para continuar.', 'warn'); return false; }
        if (!st.data || st.data > today()) { toast('Informe uma data de entrega válida (hoje ou antes).', 'warn'); return false; }
        ultimoOperador = st.por.trim();
        await registrarEntrega(id, { data: st.data, por: st.por.trim(), obs: st.obs.trim() });
        toast('Entrega registrada e estoque atualizado');
        return undefined;
      },
    }],
    onInput: (t) => { lerCampo(t, st); },
    onChange: (t) => { lerCampo(t, st); },
    onClick: (b) => { if (b.dataset.a === 'ajustar') abrirInventario(b.dataset.p); },
  });
}
async function registrarEntrega(id, { data, por, obs }) {
  const c = ctxNow(); const p = S.get('alunoItens', id);
  if (!p || !ABERTOS.includes(p.status)) throw new Error('Este pedido não está mais aberto para entrega.');
  const a = c.alunoMap.get(p.alunoId);
  const tipo = p.pagamento?.forma === 'cortesia' ? 'brinde' : 'entrega';
  const ja = new Map();
  for (const m of c.movs) if (m.ref === p.id && (m.tipo === 'entrega' || m.tipo === 'brinde')) ja.set(K(m.produtoId, m.tamanho), (ja.get(K(m.produtoId, m.tamanho)) || 0) - Number(m.qtd));
  for (const [k, q] of needMap(p.itens)) {
    const resta = q - (ja.get(k) || 0);
    if (resta <= 0) continue;
    const i = k.indexOf('|');
    await addMov({ produtoId: k.slice(0, i), tamanho: k.slice(i + 1), qtd: -resta, tipo, data, ref: p.id, obs: `Entrega para ${a?.nome || 'aluno'}` });
  }
  const novaObs = [p.obs, obs].filter(Boolean).join(' | ');
  await setStatus(p, 'entregue', { entregueEm: data, entreguePor: por || 'Recepção', obs: novaObs || undefined });
}
async function desfazerEntrega(id) {
  const p = S.get('alunoItens', id); if (!p || p.status !== 'entregue') return;
  if ((p.trocas || []).length) { toast('Este pedido já teve troca ou devolução. Não dá para desfazer a entrega.', 'warn'); return; }
  const ok = await confirmBox({ title: 'Desfazer entrega?', message: 'As peças voltam para o estoque (como ajuste) e o pedido volta para “Pronto”. Use só para corrigir uma entrega lançada por engano.', confirmLabel: 'Desfazer entrega', danger: true });
  if (!ok) return;
  const movs = S.all('movimentos').filter((m) => m.ref === id);
  const liq = new Map();
  for (const m of movs) { if (m.tipo === 'entrega' || m.tipo === 'brinde' || m.estorno) liq.set(K(m.produtoId, m.tamanho), (liq.get(K(m.produtoId, m.tamanho)) || 0) + Number(m.qtd)); }
  for (const [k, q] of liq) {
    if (q >= 0) continue;
    const i = k.indexOf('|');
    await addMov({ produtoId: k.slice(0, i), tamanho: k.slice(i + 1), qtd: -q, tipo: 'ajuste', ref: id, estorno: true, obs: 'Entrega desfeita' });
  }
  await setStatus(p, 'pronto', {}, ['entregueEm', 'entreguePor']);
  toast('Entrega desfeita: o pedido voltou para Pronto');
}

// ---------------------------------------------------------------- CANCELAR
function cancelarPedido(id) {
  const p = S.get('alunoItens', id); if (!p) return;
  if (p.status === 'entregue') { toast('Pedido já entregue: use “Trocar ou devolver”.', 'warn'); return; }
  if (p.status === 'cancelado') return;
  const mens = S.all('mensalidades');
  const cobr = cobrancasDoPedido(mens, id);
  const abertas = cobr.filter((m) => m.status === 'aberta'), pagas = cobr.filter((m) => m.status === 'paga');
  const st = { motivo: '' };
  dynModal({
    title: 'Cancelar pedido', size: 'sm',
    draw: () => `<div class="stack-sm"><p>Cancelar o pedido de <b>${esc(S.get('alunos', p.alunoId)?.nome || 'aluno')}</b> (${esc(resumoItens(p.itens, 3))})?</p>
      ${abertas.length ? `<div class="alert alert-info">${icon('info', 16)}<div>${abertas.length === 1 ? '1 cobrança em aberto será cancelada' : `${abertas.length} cobranças em aberto serão canceladas`} (${money(sum(abertas, (m) => m.valorBase))}).</div></div>` : ''}
      ${pagas.length ? `<div class="alert alert-warn">${icon('alert', 16)}<div>Já foi pago ${money(sum(pagas, (m) => m.valorPago || m.valorBase))}. O reembolso é manual: combine com o aluno. Vamos anotar isso no pedido.</div></div>` : ''}
      <p class="small muted">O estoque não muda: as peças ${p.status === 'pronto' ? 'separadas voltam a ficar disponíveis' : 'ainda nem tinham chegado'}.</p>
      <div class="field"><label for="ca_m">Motivo (opcional)</label><input id="ca_m" type="text" data-k="motivo" value="${esc(st.motivo)}" placeholder="Ex.: aluno desistiu"></div></div>`,
    actions: [{ label: 'Voltar', kind: 'ghost' }, {
      label: 'Cancelar pedido', kind: 'danger',
      onClick: async () => {
        for (const m of abertas) await S.save('mensalidades', clean({ ...m, status: 'cancelada', obs: [m.obs, 'Cancelada: pedido de uniforme cancelado'].filter(Boolean).join(' | ') }));
        const nota = pagas.length ? `Reembolso manual pendente de ${money(sum(pagas, (m) => m.valorPago || m.valorBase))} (pedido cancelado).` : '';
        await setStatus(p, 'cancelado', { canceladoEm: today(), motivoCancelamento: st.motivo.trim() || undefined, obs: [p.obs, nota].filter(Boolean).join(' | ') || undefined });
        toast('Pedido cancelado');
        await afterStock();
      },
    }],
    onInput: (t) => lerCampo(t, st),
  });
}

// ---------------------------------------------------------------- ESTOQUE: entrada, inventário, perda
const fornecedoresConhecidos = () => [...new Set([...S.all('movimentos').map((m) => m.fornecedor), ...S.all('lancamentos').map((l) => l.fornecedor)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
const prodsEstocaveis = () => S.all('produtos').filter((p) => !isKit(p)).sort(byName);
const optsProd = (sel, soAtivos = true) => `<option value="">Escolha a peça…</option>${prodsEstocaveis().filter((p) => !soAtivos || p.ativo !== false || p.id === sel).map((p) => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}>${esc(p.nome)}${p.cor ? ` (${esc(p.cor)})` : ''}</option>`).join('')}`;

function abrirEntrada({ produtoId = '', itens = null, fornecedor = '' } = {}) {
  if (!prodsEstocaveis().length) { toast('Cadastre os produtos antes: aba Catálogo.', 'warn'); irPara('catalogo'); return; }
  const c0 = ctxNow();
  const st = { fornecedor, nf: '', data: today(), itens: [], lancar: true, paga: true, formaPg: 'pix', atualizarCusto: false };
  const nova = (pid, t, qtd = '') => ({ produtoId: pid || '', tamanho: t || '', qtd, custo: Number(c0.prodMap.get(pid)?.custo) || 0 });
  if (itens?.length) st.itens = itens.filter((i) => i.produtoId).map((i) => nova(i.produtoId, i.tamanho, i.qtd));
  else if (produtoId) { const p = c0.prodMap.get(produtoId); st.itens = R.tamanhosDoProduto(p).filter((t) => sizeVisible(p, K(p.id, t), c0.idx)).map((t) => nova(produtoId, t)); }
  if (!st.itens.length) st.itens = [nova('', '')];
  const total = () => round2(sum(st.itens, (i) => (Number(i.qtd) || 0) * (Number(i.custo) || 0)));
  const draw = () => {
    const c = ctxNow();
    return `<div class="stack">
      <div class="form form-3">
        <div class="field"><label for="en_f">Fornecedor</label><input id="en_f" type="text" list="en_fl" data-k="fornecedor" value="${esc(st.fornecedor)}" placeholder="Ex.: Confecção Silva"><datalist id="en_fl">${fornecedoresConhecidos().map((f) => `<option value="${esc(f)}">`).join('')}</datalist></div>
        <div class="field"><label for="en_nf">Nº da nota fiscal</label><input id="en_nf" type="text" data-k="nf" value="${esc(st.nf)}" placeholder="Opcional"></div>
        <div class="field"><label for="en_d">Data da compra</label><input id="en_d" type="date" data-k="data" max="${today()}" value="${esc(st.data)}"></div>
      </div>
      <div class="stack-sm">${st.itens.map((it, i) => {
        const p = c.prodMap.get(it.produtoId);
        const tams = p ? tamanhosExibidos(p, c.idx) : [];
        return `<div class="uni-line uni-line-en"><div class="field"><label for="en_p${i}">Peça</label><select id="en_p${i}" data-k="produtoId" data-i="${i}" data-re>${optsProd(it.produtoId, false)}</select></div>
          <div class="field"><label for="en_t${i}">Tamanho</label><select id="en_t${i}" data-k="tamanho" data-i="${i}"><option value="">Escolha…</option>${tams.map((t) => `<option${t === it.tamanho ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
          <div class="field"><label for="en_q${i}">Quantidade</label><input id="en_q${i}" type="number" min="0" step="1" data-k="qtd" data-i="${i}" value="${esc(it.qtd)}"></div>
          <div class="field"><label for="en_c${i}">Custo unitário</label>${moneyInput(`en_c${i}`, 'custo', it.custo, ` data-i="${i}"`)}</div>
          <button type="button" class="btn btn-ghost btn-icon" data-a="rm" data-i="${i}" title="Remover linha" aria-label="Remover linha ${i + 1}">${icon('trash', 16)}</button></div>`;
      }).join('')}</div>
      <div class="row-between"><button type="button" class="btn btn-ghost btn-sm" data-a="add">${icon('plus', 14)}<span>Adicionar outra peça</span></button><b>Total da compra: <span id="en-tot">${money(total())}</span></b></div>
      <div class="stack-sm" style="border-top:1px solid var(--line);padding-top:12px">
        <label class="check"><input type="checkbox" data-k="lancar"${st.lancar ? ' checked' : ''}><span>Lançar a despesa “Compra de uniformes” no Financeiro</span></label>
        ${st.lancar ? `<label class="check"><input type="checkbox" data-k="paga"${st.paga ? ' checked' : ''}><span>Já paguei esta compra</span></label>` : ''}
        <label class="check"><input type="checkbox" data-k="atualizarCusto"${st.atualizarCusto ? ' checked' : ''}><span>Atualizar o custo cadastrado das peças para este valor</span></label>
      </div></div>`;
  };
  dynModal({
    title: 'Entrada de compra', subtitle: 'Registra as peças que chegaram. O estoque soma automaticamente.', size: 'lg', draw,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Dar entrada no estoque', kind: 'primary',
      onClick: async () => {
        const linhas = st.itens.filter((i) => Number(i.qtd) > 0);
        if (!linhas.length) { toast('Informe a quantidade de ao menos uma peça.', 'warn'); return false; }
        for (const l of linhas) {
          if (!l.produtoId || !l.tamanho) { toast('Escolha a peça e o tamanho em todas as linhas com quantidade.', 'warn'); return false; }
          if (!Number.isInteger(Number(l.qtd))) { toast('A quantidade precisa ser um número inteiro.', 'warn'); return false; }
        }
        if (!st.data) { toast('Informe a data da compra.', 'warn'); return false; }
        const refId = st.lancar ? `ent_${uid('')}` : undefined;
        for (const l of linhas) await addMov({ produtoId: l.produtoId, tamanho: l.tamanho, qtd: Number(l.qtd), tipo: 'entrada', data: st.data, custoUnit: Number(l.custo) || 0, fornecedor: st.fornecedor.trim() || undefined, nf: st.nf.trim() || undefined, ref: refId, obs: 'Compra de fornecedor' });
        const tot = round2(sum(linhas, (l) => Number(l.qtd) * (Number(l.custo) || 0)));
        if (st.lancar && tot > 0) {
          await S.save('lancamentos', clean({ id: `lc_${refId}`, tipo: 'despesa', categoria: 'Compra de uniformes', descricao: `Compra de uniformes${st.nf.trim() ? ` (NF ${st.nf.trim()})` : ''}`, valor: tot, vencimento: st.data, status: st.paga ? 'pago' : 'previsto', pagoEm: st.paga ? st.data : undefined, forma: st.paga ? st.formaPg : undefined, fornecedor: st.fornecedor.trim() || undefined, refId }));
        }
        if (st.atualizarCusto) for (const l of linhas) { const p = S.get('produtos', l.produtoId); if (p && Number(l.custo) > 0 && Number(p.custo) !== Number(l.custo)) await S.patch('produtos', p.id, { custo: Number(l.custo) }); }
        toast(`Entrada registrada: ${sum(linhas, (l) => Number(l.qtd))} peça(s)`);
        await afterStock();
        return undefined;
      },
    }],
    onInput: (t, e, api) => { if (lerCampo(t, st)) { const el = api.$('#en-tot'); if (el) el.textContent = money(total()); } },
    onChange: (t, e, api) => {
      if (!lerCampo(t, st)) return;
      if (t.dataset.k === 'produtoId') { const it = st.itens[Number(t.dataset.i)]; it.tamanho = ''; it.custo = Number(S.get('produtos', it.produtoId)?.custo) || 0; api.paint(); }
      else if (['lancar'].includes(t.dataset.k)) api.paint();
    },
    onClick: (b, e, api) => {
      if (b.dataset.a === 'add') { st.itens.push(nova('', '')); api.paint(); }
      if (b.dataset.a === 'rm') { st.itens.splice(Number(b.dataset.i), 1); if (!st.itens.length) st.itens.push(nova('', '')); api.paint(); }
    },
  });
}

const MOTIVOS_AJUSTE = ['Contagem de inventário', 'Erro de lançamento anterior', 'Peça extraviada', 'Peça encontrada', 'Outro (descreva)'];
function abrirInventario(produtoId = '') {
  if (!prodsEstocaveis().length) { toast('Cadastre os produtos antes: aba Catálogo.', 'warn'); return; }
  const st = { produtoId, cont: {}, passo: 1, motivo: MOTIVOS_AJUSTE[0], obs: '' };
  const diffs = () => {
    const c = ctxNow(); const p = c.prodMap.get(st.produtoId); if (!p) return [];
    return tamanhosExibidos(p, c.idx).filter((t) => st.cont[t] !== undefined && st.cont[t] !== '').map((t) => { const k = K(p.id, t); const fis = c.idx.f(k), cont = Number(st.cont[t]); return { t, fis, cont, dif: cont - fis, res: c.idx.r(k) }; });
  };
  const draw = () => {
    const c = ctxNow(); const p = c.prodMap.get(st.produtoId);
    if (st.passo === 1) {
      return `<div class="stack"><div class="alert alert-info">${icon('info', 16)}<div><b>Contagem cega.</b> Conte as peças na prateleira e digite o que encontrou. O sistema só mostra o saldo dele depois, para comparar. Deixe em branco os tamanhos que não contou.</div></div>
        <div class="field"><label for="iv_p">Peça</label><select id="iv_p" data-k="produtoId" data-re>${optsProd(st.produtoId, false)}</select></div>
        ${p ? `<div class="uni-count">${tamanhosExibidos(p, c.idx).map((t) => `<div class="field"><label for="iv_${esc(t)}">Tam. ${esc(t)}</label><input id="iv_${esc(t)}" type="number" min="0" step="1" inputmode="numeric" data-cnt="${esc(t)}" value="${esc(st.cont[t] ?? '')}" placeholder="contado"></div>`).join('')}</div>
        <div><button type="button" class="btn btn-primary" data-a="conferir">${icon('checkSquare', 16)}<span>Conferir contagem</span></button></div>` : '<p class="muted small">Escolha a peça para começar.</p>'}</div>`;
    }
    const ds = diffs(); const mudam = ds.filter((d) => d.dif !== 0);
    return `<div class="stack"><div class="scroll-x"><table class="tbl"><thead><tr><th>${esc(p?.nome || '')} · Tam.</th><th class="num">Sistema</th><th class="num">Contado</th><th class="num">Diferença</th></tr></thead><tbody>${ds.map((d) => `<tr><td><b>${esc(d.t)}</b></td><td class="num">${d.fis}</td><td class="num">${d.cont}</td><td class="num ${d.dif < 0 ? 'danger-t' : d.dif > 0 ? 'ok-t' : 'muted'}"><b>${d.dif > 0 ? '+' : ''}${d.dif}</b></td></tr>${d.cont < d.res ? `<tr><td colspan="4" class="small warn-t">Atenção: há ${d.res} peça(s) reservada(s) em pedidos prontos e só ${d.cont} contada(s).</td></tr>` : ''}`).join('')}</tbody></table></div>
      ${mudam.length ? `<div class="form form-2"><div class="field"><label for="iv_m">Motivo do ajuste <i class="req">*</i></label><select id="iv_m" data-k="motivo" data-re>${opts(MOTIVOS_AJUSTE.map((m) => [m, m]), st.motivo)}</select></div>
        <div class="field"><label for="iv_o">${st.motivo.startsWith('Outro') ? 'Descreva o motivo *' : 'Observação (opcional)'}</label><input id="iv_o" type="text" data-k="obs" value="${esc(st.obs)}"></div></div>
        <div class="row"><button type="button" class="btn btn-ghost" data-a="voltar">Voltar e recontar</button><button type="button" class="btn btn-primary" data-a="aplicar">${icon('check', 16)}<span>Aplicar ${mudam.length} ajuste${mudam.length === 1 ? '' : 's'}</span></button></div>`
      : `<div class="alert alert-ok">${icon('check', 16)}<div>A contagem confere com o sistema. Nada a ajustar.</div></div><div><button type="button" class="btn btn-ghost" data-a="voltar">Voltar</button></div>`}</div>`;
  };
  dynModal({
    title: 'Inventário (contagem)', subtitle: 'Corrige o estoque com base no que existe de verdade na prateleira.', size: 'md', draw,
    onInput: (t) => { if (t.dataset.cnt !== undefined) st.cont[t.dataset.cnt] = t.value; else lerCampo(t, st); },
    onChange: (t, e, api) => {
      if (t.dataset.cnt !== undefined) { st.cont[t.dataset.cnt] = t.value; return; }
      if (lerCampo(t, st)) { if (t.dataset.k === 'produtoId') st.cont = {}; api.paint(); }
    },
    onClick: async (b, e, api) => {
      const a = b.dataset.a;
      if (a === 'voltar') { st.passo = 1; api.paint(); }
      if (a === 'conferir') { if (!diffs().length) { toast('Digite a quantidade contada de ao menos um tamanho.', 'warn'); return; } st.passo = 2; api.paint(); }
      if (a === 'aplicar') {
        const mudam = diffs().filter((d) => d.dif !== 0);
        if (st.motivo.startsWith('Outro') && !st.obs.trim()) { toast('Descreva o motivo do ajuste.', 'warn'); return; }
        b.disabled = true;
        try {
          for (const d of mudam) await addMov({ produtoId: st.produtoId, tamanho: d.t, qtd: d.dif, tipo: 'ajuste', obs: `${st.motivo === MOTIVOS_AJUSTE[4] ? st.obs.trim() : st.motivo + (st.obs.trim() ? `: ${st.obs.trim()}` : '')} (sistema ${d.fis}, contado ${d.cont})` });
          toast(`${mudam.length} ajuste${mudam.length === 1 ? '' : 's'} aplicado${mudam.length === 1 ? '' : 's'}`);
          api.close();
          if (mudam.some((d) => d.dif > 0)) await afterStock();
        } catch (err) { console.error(err); toast(err?.message || 'Não foi possível salvar o ajuste', 'danger'); b.disabled = false; }
      }
    },
  });
}

const MOTIVOS_PERDA = ['Defeito ou avaria', 'Extravio ou furto', 'Peça manchada ou danificada', 'Outro'];
function abrirPerda(produtoId = '') {
  if (!prodsEstocaveis().length) { toast('Cadastre os produtos antes: aba Catálogo.', 'warn'); return; }
  const st = { produtoId, tamanho: '', qtd: 1, motivo: MOTIVOS_PERDA[0], obs: '' };
  dynModal({
    title: 'Perda ou avaria', subtitle: 'Tira do estoque peças que não podem mais ser vendidas.', size: 'sm',
    draw: () => {
      const c = ctxNow(); const p = c.prodMap.get(st.produtoId);
      return `<div class="stack-sm">
        <div class="field"><label for="pe_p">Peça</label><select id="pe_p" data-k="produtoId" data-re>${optsProd(st.produtoId, false)}</select></div>
        <div class="form form-2"><div class="field"><label for="pe_t">Tamanho</label><select id="pe_t" data-k="tamanho" data-re><option value="">Escolha…</option>${p ? tamanhosExibidos(p, c.idx).map((t) => `<option value="${esc(t)}"${t === st.tamanho ? ' selected' : ''}>${esc(t)} (físico ${c.idx.f(K(p.id, t))})</option>`).join('') : ''}</select></div>
        <div class="field"><label for="pe_q">Quantidade</label><input id="pe_q" type="number" min="1" step="1" data-k="qtd" value="${esc(st.qtd)}"></div></div>
        <div class="field"><label for="pe_m">Motivo</label><select id="pe_m" data-k="motivo">${opts(MOTIVOS_PERDA.map((m) => [m, m]), st.motivo)}</select></div>
        <div class="field"><label for="pe_o">Observação (opcional)</label><input id="pe_o" type="text" data-k="obs" value="${esc(st.obs)}"></div></div>`;
    },
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Registrar perda', kind: 'danger',
      onClick: async () => {
        if (!st.produtoId || !st.tamanho) { toast('Escolha a peça e o tamanho.', 'warn'); return false; }
        const q = Number(st.qtd);
        if (!(q >= 1) || !Number.isInteger(q)) { toast('Informe uma quantidade inteira.', 'warn'); return false; }
        const c = ctxNow();
        if (q > c.idx.f(K(st.produtoId, st.tamanho))) { toast(`Só há ${c.idx.f(K(st.produtoId, st.tamanho))} peça(s) deste tamanho no estoque físico.`, 'warn'); return false; }
        await addMov({ produtoId: st.produtoId, tamanho: st.tamanho, qtd: -q, tipo: 'perda', obs: st.motivo + (st.obs.trim() ? `: ${st.obs.trim()}` : '') });
        toast('Perda registrada');
        return undefined;
      },
    }],
    onInput: (t) => lerCampo(t, st),
    onChange: (t, e, api) => { if (lerCampo(t, st)) { if (t.dataset.k === 'produtoId') st.tamanho = ''; if (t.dataset.k !== 'motivo') api.paint(); } },
  });
}
function exportarHistorico() {
  const c = ctxNow();
  const rows = [['Data', 'Tipo', 'Produto', 'Tamanho', 'Quantidade', 'Aluno (pedido)', 'Fornecedor', 'NF', 'Observação']];
  c.movs.filter((m) => (!hProd || m.produtoId === hProd) && (!hTam || (m.tamanho || 'Único') === hTam) && (!hTipo || m.tipo === hTipo)).sort((a, b) => (a.data || '').localeCompare(b.data || '')).forEach((m) => {
    const ped = m.ref ? c.pedidos.find((p) => p.id === m.ref) : null;
    rows.push([fmtDate(m.data), MOV_LABEL[m.tipo] || m.tipo, c.prodMap.get(m.produtoId)?.nome || '', m.tamanho || 'Único', m.qtd, ped ? c.alunoMap.get(ped.alunoId)?.nome || '' : '', m.fornecedor || '', m.nf || '', m.obs || '']);
  });
  return exportCSV('movimentos-estoque-uniformes.csv', rows);
}

// ---------------------------------------------------------------- COMPRAS
function copiarCompras() {
  const c = ctxNow();
  const rows = comprasRows(c).filter((r) => r.comprar > 0);
  if (!rows.length) { toast('Nada para comprar agora.', 'warn'); return; }
  const txt = `Lista de compras de uniformes - ${c.cfg.arena}\n` + rows.map((r) => `- ${r.comprar}x ${r.p.nome}${r.p.cor ? ` ${r.p.cor}` : ''} tamanho ${r.t}`).join('\n');
  return copyText(txt, 'Lista de compras copiada');
}
function abrirEncomendar() {
  const c0 = ctxNow();
  const rows = comprasRows(c0).filter((r) => r.comprar > 0);
  if (!rows.length) { toast('Nada para comprar agora.', 'warn'); return; }
  const st = { fornecedor: '', previsao: addDays(today(), 10), itens: rows.map((r) => ({ produtoId: r.p.id, nome: r.p.nome, tamanho: r.t, qtd: r.comprar, custo: Number(r.p.custo) || 0 })) };
  const total = () => round2(sum(st.itens, (i) => (Number(i.qtd) || 0) * (Number(i.custo) || 0)));
  dynModal({
    title: 'Marcar como encomendado', subtitle: 'Registre a compra feita ao fornecedor. Os pedidos cobertos passam para Encomendado.', size: 'lg',
    draw: () => `<div class="stack"><div class="form form-2">
      <div class="field"><label for="ec_f">Fornecedor <i class="req">*</i></label><input id="ec_f" type="text" list="ec_fl" data-k="fornecedor" value="${esc(st.fornecedor)}"><datalist id="ec_fl">${fornecedoresConhecidos().map((f) => `<option value="${esc(f)}">`).join('')}</datalist></div>
      <div class="field"><label for="ec_p">Previsão de chegada <i class="req">*</i></label><input id="ec_p" type="date" data-k="previsao" min="${today()}" value="${esc(st.previsao)}"></div></div>
      <div class="scroll-x"><table class="tbl"><thead><tr><th>Peça</th><th>Tam.</th><th>Quantidade</th><th>Custo unitário</th></tr></thead><tbody>${st.itens.map((it, i) => `<tr><td><b>${esc(it.nome)}</b></td><td>${esc(it.tamanho)}</td><td style="width:110px"><input type="number" min="0" step="1" data-k="qtd" data-i="${i}" value="${esc(it.qtd)}" aria-label="Quantidade de ${esc(it.nome)} ${esc(it.tamanho)}"></td><td style="width:150px">${moneyInput(`ec_c${i}`, 'custo', it.custo, ` data-i="${i}" aria-label="Custo de ${esc(it.nome)} ${esc(it.tamanho)}"`)}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted">Você pode diminuir a quantidade (ou zerar) das peças que não vai comprar agora. Total estimado: <b id="ec-tot">${money(total())}</b>. Uma despesa prevista “Compra de uniformes” é criada no Financeiro.</p></div>`,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Marcar como encomendado', kind: 'primary',
      onClick: async () => {
        const linhas = st.itens.filter((i) => Number(i.qtd) > 0);
        if (!st.fornecedor.trim()) { toast('Informe o fornecedor.', 'warn'); return false; }
        if (!st.previsao) { toast('Informe a previsão de chegada.', 'warn'); return false; }
        if (!linhas.length) { toast('Deixe ao menos uma peça com quantidade.', 'warn'); return false; }
        const c = ctxNow();
        const compra = new Map(linhas.map((l) => [K(l.produtoId, l.tamanho), Number(l.qtd)]));
        const usadoEstoque = new Map();
        const vivos = new Set(c.alunos.filter(alunoAtivo).map((a) => a.id));
        const cobertos = [];
        for (const p of c.pedidos.filter((x) => x.status === 'solicitado' && vivos.has(x.alunoId)).sort(porData)) {
          const plano = []; let ok = true, usaCompra = false;
          for (const [k, q] of needMap(p.itens)) {
            const livre = Math.max(0, c.idx.d(k)) - (usadoEstoque.get(k) || 0);
            const doEstoque = Math.min(q, Math.max(0, livre)); const resto = q - doEstoque;
            if (resto > (compra.get(k) || 0)) { ok = false; break; }
            plano.push([k, doEstoque, resto]); if (resto > 0) usaCompra = true;
          }
          if (!ok || !usaCompra) continue;
          for (const [k, de, resto] of plano) { usadoEstoque.set(k, (usadoEstoque.get(k) || 0) + de); compra.set(k, (compra.get(k) || 0) - resto); }
          cobertos.push(p);
        }
        const refId = `enc_${uid('')}`;
        const doc = { id: `lc_${refId}`, tipo: 'despesa', categoria: 'Compra de uniformes', descricao: `Encomenda de uniformes (${st.fornecedor.trim()})`, valor: total(), vencimento: st.previsao, status: 'previsto', fornecedor: st.fornecedor.trim(), refId, encomenda: { fornecedor: st.fornecedor.trim(), previsao: st.previsao, criadaEm: today(), pedidoIds: cobertos.map((p) => p.id), itens: linhas.map((l) => ({ produtoId: l.produtoId, tamanho: l.tamanho, qtd: Number(l.qtd), custoUnit: Number(l.custo) || 0 })) } };
        await S.save('lancamentos', clean(doc));
        for (const p of cobertos) await setStatus(p, 'encomendado', { fornecedor: st.fornecedor.trim(), previsaoEntrega: st.previsao });
        toast(`Encomenda registrada${cobertos.length ? `: ${cobertos.length} pedido${cobertos.length === 1 ? '' : 's'} passou${cobertos.length === 1 ? '' : 'ram'} para Encomendado` : ''}`);
        return undefined;
      },
    }],
    onInput: (t, e, api) => { if (lerCampo(t, st)) { const el = api.$('#ec-tot'); if (el) el.textContent = money(total()); } },
  });
}
function abrirReceber(encId) {
  const c0 = ctxNow();
  const e = encomendasAbertas(c0).find((x) => x.id === encId);
  if (!e) { toast('Encomenda não encontrada.', 'warn'); return; }
  const st = { data: today(), nf: '', paga: false, formaPg: 'pix', itens: e.itens.map((it) => ({ ...it, receb: it.qtd, custo: Number(it.custoUnit) || 0 })) };
  dynModal({
    title: 'Receber encomenda', subtitle: `${e.fornecedor || 'Fornecedor não informado'}${e.previsao ? ` · previsão ${fmtDate(e.previsao)}` : ''}`, size: 'lg',
    draw: () => `<div class="stack"><div class="form form-2"><div class="field"><label for="rc_d">Data de chegada</label><input id="rc_d" type="date" data-k="data" max="${today()}" value="${esc(st.data)}"></div><div class="field"><label for="rc_nf">Nº da nota fiscal</label><input id="rc_nf" type="text" data-k="nf" value="${esc(st.nf)}" placeholder="Opcional"></div></div>
      <div class="scroll-x"><table class="tbl"><thead><tr><th>Peça</th><th>Tam.</th><th class="num">Pedida</th><th>Recebida</th><th>Custo unit.</th></tr></thead><tbody>${st.itens.map((it, i) => `<tr><td><b>${esc(c0.prodMap.get(it.produtoId)?.nome || 'Peça')}</b></td><td>${esc(it.tamanho)}</td><td class="num">${it.qtd}</td><td style="width:110px"><input type="number" min="0" step="1" data-k="receb" data-i="${i}" value="${esc(it.receb)}" aria-label="Quantidade recebida"></td><td style="width:150px">${moneyInput(`rc_c${i}`, 'custo', it.custo, ` data-i="${i}" aria-label="Custo unitário"`)}</td></tr>`).join('')}</tbody></table></div>
      ${e.doc ? `<label class="check"><input type="checkbox" data-k="paga"><span>Já paguei esta compra</span></label>` : ''}
      <p class="small muted">Se vier menos do que foi pedido, o que faltou continua na encomenda. Os pedidos que ficarem completos passam para Pronto e você pode avisar os alunos.</p></div>`,
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Dar entrada das peças', kind: 'primary',
      onClick: async () => {
        const linhas = st.itens.filter((i) => Number(i.receb) > 0);
        if (!linhas.length) { toast('Informe a quantidade recebida de ao menos uma peça.', 'warn'); return false; }
        if (st.itens.some((i) => !Number.isInteger(Number(i.receb)) || Number(i.receb) < 0)) { toast('As quantidades precisam ser números inteiros.', 'warn'); return false; }
        for (const l of linhas) await addMov({ produtoId: l.produtoId, tamanho: l.tamanho, qtd: Number(l.receb), tipo: 'entrada', data: st.data, custoUnit: l.custo, fornecedor: e.fornecedor || undefined, nf: st.nf.trim() || undefined, ref: e.doc?.refId, obs: 'Recebimento de encomenda' });
        if (e.doc) {
          const resto = st.itens.map((i) => ({ produtoId: i.produtoId, tamanho: i.tamanho, qtd: Math.max(0, Number(i.qtd) - (Number(i.receb) || 0)), custoUnit: i.custo })).filter((i) => i.qtd > 0);
          const recebido = round2(sum(linhas, (l) => Number(l.receb) * (Number(l.custo) || 0)));
          const l0 = S.get('lancamentos', e.doc.id);
          if (!resto.length) {
            await S.save('lancamentos', clean({ ...l0, valor: recebido, status: st.paga ? 'pago' : l0.status, pagoEm: st.paga ? st.data : l0.pagoEm, forma: st.paga ? st.formaPg : l0.forma, encomenda: { ...l0.encomenda, recebidaEm: st.data, itens: l0.encomenda.itens } }));
          } else {
            await S.save('lancamentos', clean({ ...l0, valor: round2(sum(resto, (i) => i.qtd * (i.custoUnit || 0))), encomenda: { ...l0.encomenda, itens: resto } }));
          }
        }
        toast('Peças recebidas e estoque atualizado');
        const feitos = await reconciliar();
        if (feitos.length) avisarProntos(feitos);
        return undefined;
      },
    }],
    onInput: (t) => lerCampo(t, st),
    onChange: (t) => lerCampo(t, st),
  });
}
async function cancelarEncomenda(id) {
  const e = encomendasAbertas(ctxNow()).find((x) => x.id === id);
  if (!e?.doc) return;
  const ok = await confirmBox({ title: 'Cancelar encomenda?', message: `A encomenda de ${e.fornecedor || 'fornecedor'} será cancelada e os pedidos ligados voltam para “Solicitado”. A despesa prevista também é cancelada.`, confirmLabel: 'Cancelar encomenda', danger: true });
  if (!ok) return;
  await S.save('lancamentos', clean({ ...e.doc, status: 'cancelado', encomenda: { ...e.doc.encomenda, canceladaEm: today() } }));
  for (const pid of e.pedidoIds) { const p = S.get('alunoItens', pid); if (p?.status === 'encomendado') await setStatus(p, 'solicitado', {}, ['fornecedor', 'previsaoEntrega']); }
  toast('Encomenda cancelada');
}

// ---------------------------------------------------------------- CATÁLOGO: produto e kit
function abrirProduto(prod) {
  const edit = !!prod;
  const v = prod ? { ...prod } : { tipo: 'camisa', grade: 'adulto', ativo: true, minimo: 2 };
  const sel = new Set(prod?.tamanhos || []);
  const fields = [
    { name: 'nome', label: 'Nome do produto', required: true, span: 2, placeholder: 'Ex.: Camisa oficial' },
    { name: 'tipo', label: 'Tipo', type: 'select', options: R.TIPOS_PRODUTO.filter((t) => t.v !== 'kit').map((t) => ({ v: t.v, l: t.l })) },
    { name: 'cor', label: 'Cor', placeholder: 'Ex.: Verde' },
    { name: 'grade', label: 'Grade de tamanhos', type: 'select', options: [{ v: 'adulto', l: 'Adulto (PP a XG)' }, { v: 'infantil', l: 'Infantil (4 a 14)' }, { v: 'unico', l: 'Tamanho único' }] },
    { name: 'minimo', label: 'Estoque mínimo por tamanho', type: 'number', min: 0, hint: 'Avisa quando o disponível chegar neste número.' },
    { name: 'preco', label: 'Preço de venda', type: 'money', required: true },
    { name: 'custo', label: 'Custo (quanto você paga)', type: 'money' },
    { name: 'ativo', label: 'Produto ativo (aparece nos novos pedidos)', type: 'checkbox', span: 2 },
  ];
  formModal({
    title: edit ? 'Editar produto' : 'Novo produto', size: 'md', fields, values: v, submitLabel: edit ? 'Salvar produto' : 'Criar produto',
    bodyAfter: `<div class="field" style="margin-top:14px"><label>Tamanhos que você trabalha <span class="muted">(opcional)</span></label><div class="chips" id="pf-tams"></div><small class="hint">Sem marcar nenhum, vale a grade completa.</small></div><div id="pf-margem" class="alert alert-info" style="margin-top:12px"></div>`,
    onOpen: (el) => {
      const grade = () => el.querySelector('#f_grade').value;
      const paintT = () => { el.querySelector('#pf-tams').innerHTML = R.TAMANHOS[grade()].map((t) => `<button type="button" class="chip${sel.has(t) ? ' on' : ''}" data-t="${esc(t)}" aria-pressed="${sel.has(t)}">${esc(t)}</button>`).join(''); };
      const paintM = () => {
        const pr = num(el.querySelector('#f_preco').value), cu = num(el.querySelector('#f_custo').value);
        el.querySelector('#pf-margem').innerHTML = pr > 0 ? `${icon('info', 16)}<div>Lucro por peça: <b>${money(pr - cu)}</b> · margem <b>${margem(pr, cu).toFixed(0)}%</b>${cu <= 0 ? ' (informe o custo para calcular certo)' : ''}${pr < cu ? ' · <b>preço abaixo do custo</b>' : ''}</div>` : `${icon('info', 16)}<div>Informe o preço de venda e o custo para ver a margem.</div>`;
      };
      paintT(); paintM();
      el.querySelector('#f_grade').addEventListener('change', () => { sel.clear(); paintT(); });
      el.addEventListener('click', (e) => { const b = e.target.closest('#pf-tams [data-t]'); if (b) { sel.has(b.dataset.t) ? sel.delete(b.dataset.t) : sel.add(b.dataset.t); paintT(); } });
      el.addEventListener('input', (e) => { if (e.target.id === 'f_preco' || e.target.id === 'f_custo') paintM(); });
    },
    onSave: async (vals) => {
      if (!(vals.preco > 0)) { toast('Informe o preço de venda.', 'warn'); return false; }
      const tams = R.TAMANHOS[vals.grade].filter((t) => sel.has(t));
      if (tams.length && prod) {
        const idx = ctxNow().idx;
        const perdido = R.TAMANHOS[vals.grade].filter((t) => !tams.includes(t) && idx.hist.has(K(prod.id, t)));
        if (perdido.length) { toast(`O tamanho ${perdido.join(', ')} tem estoque ou pedidos. Mantenha marcado ou desmarque todos.`, 'warn'); return false; }
      }
      const doc = { ...(prod || {}), nome: vals.nome, tipo: vals.tipo, cor: vals.cor, grade: vals.grade, preco: vals.preco, custo: vals.custo === '' ? 0 : vals.custo, ativo: vals.ativo };
      if (vals.minimo === '') delete doc.minimo; else doc.minimo = vals.minimo;
      if (tams.length) doc.tamanhos = tams; else delete doc.tamanhos;
      await S.save('produtos', clean(doc));
      toast(edit ? 'Produto salvo' : 'Produto criado. Dê entrada no estoque na aba Estoque.');
      return undefined;
    },
  });
}
function abrirKit(kit) {
  const edit = !!kit;
  const comps = (kit?.componentes || []).map((x) => ({ ...x }));
  if (!comps.length) comps.push({ produtoId: '', qtd: 1 });
  const base = () => S.all('produtos').filter((p) => !isKit(p) && (p.ativo !== false || comps.some((x) => x.produtoId === p.id))).sort(byName);
  formModal({
    title: edit ? 'Editar kit' : 'Novo kit', subtitle: 'No pedido, o kit vira as peças e cada uma tem o seu tamanho.', size: 'md', cols: 2, submitLabel: edit ? 'Salvar kit' : 'Criar kit',
    fields: [{ name: 'nome', label: 'Nome do kit', required: true, span: 2, placeholder: 'Ex.: Kit camisa + short' }, { name: 'preco', label: 'Preço do kit', type: 'money', required: true }, { name: 'ativo', label: 'Kit ativo', type: 'checkbox' }],
    values: kit ? { ...kit } : { ativo: true },
    bodyAfter: `<div class="stack-sm" style="margin-top:14px"><b>Peças do kit</b><div id="kf-comp" class="stack-sm"></div><div><button type="button" class="btn btn-ghost btn-sm" data-add>${icon('plus', 14)}<span>Adicionar peça</span></button></div><div id="kf-sum" class="alert alert-info"></div></div>`,
    onOpen: (el) => {
      const paint = () => {
        el.querySelector('#kf-comp').innerHTML = comps.map((x, i) => `<div class="uni-line uni-line-kit"><div class="field"><label for="kf_p${i}">Peça ${i + 1}</label><select id="kf_p${i}" data-i="${i}" data-kp><option value="">Escolha…</option>${base().map((p) => `<option value="${esc(p.id)}"${p.id === x.produtoId ? ' selected' : ''}>${esc(p.nome)}${p.cor ? ` (${esc(p.cor)})` : ''}</option>`).join('')}</select></div><div class="field"><label for="kf_q${i}">Qtd</label><input id="kf_q${i}" type="number" min="1" step="1" data-i="${i}" data-kq value="${esc(x.qtd)}"></div><button type="button" class="btn btn-ghost btn-icon" data-rm="${i}" title="Remover peça" aria-label="Remover peça ${i + 1}">${icon('trash', 16)}</button></div>`).join('');
        sumar();
      };
      const sumar = () => {
        const pm = new Map(S.all('produtos').map((p) => [p.id, p]));
        const lista = round2(sum(comps, (x) => (Number(pm.get(x.produtoId)?.preco) || 0) * (Number(x.qtd) || 0)));
        const custo = round2(sum(comps, (x) => (Number(pm.get(x.produtoId)?.custo) || 0) * (Number(x.qtd) || 0)));
        const pr = num(el.querySelector('#f_preco').value);
        el.querySelector('#kf-sum').innerHTML = `${icon('info', 16)}<div>Soma das peças: <b>${money(lista)}</b> · custo: <b>${money(custo)}</b>${pr > 0 ? ` · margem do kit: <b>${margem(pr, custo).toFixed(0)}%</b>` : ''}${pr > 0 && lista > pr ? ` · desconto de ${money(lista - pr)}` : ''}</div>`;
      };
      paint();
      el.addEventListener('change', (e) => { const t = e.target; if (t.dataset.kp !== undefined) { comps[Number(t.dataset.i)].produtoId = t.value; sumar(); } if (t.dataset.kq !== undefined) { comps[Number(t.dataset.i)].qtd = Number(t.value) || 1; sumar(); } });
      el.addEventListener('input', (e) => { if (e.target.id === 'f_preco') sumar(); if (e.target.dataset.kq !== undefined) { comps[Number(e.target.dataset.i)].qtd = Number(e.target.value) || 1; sumar(); } });
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-add]')) { comps.push({ produtoId: '', qtd: 1 }); paint(); }
        const r = e.target.closest('[data-rm]'); if (r) { comps.splice(Number(r.dataset.rm), 1); if (!comps.length) comps.push({ produtoId: '', qtd: 1 }); paint(); }
      });
    },
    onSave: async (vals) => {
      const validos = comps.filter((x) => x.produtoId);
      if (!validos.length) { toast('Escolha ao menos uma peça para o kit.', 'warn'); return false; }
      if (!(vals.preco > 0)) { toast('Informe o preço do kit.', 'warn'); return false; }
      const pm = new Map(S.all('produtos').map((p) => [p.id, p]));
      const merged = [];
      for (const x of validos) { const ex = merged.find((m) => m.produtoId === x.produtoId); if (ex) ex.qtd += Number(x.qtd) || 1; else merged.push({ produtoId: x.produtoId, qtd: Number(x.qtd) || 1 }); }
      const custo = round2(sum(merged, (x) => (Number(pm.get(x.produtoId)?.custo) || 0) * x.qtd));
      await S.save('produtos', clean({ ...(kit || {}), nome: vals.nome, tipo: 'kit', grade: kit?.grade || 'adulto', preco: vals.preco, custo, ativo: vals.ativo, componentes: merged }));
      toast(edit ? 'Kit salvo' : 'Kit criado');
      return undefined;
    },
  });
}
async function excluirProduto(id) {
  const p = S.get('produtos', id); if (!p) return;
  if (produtoUsado(id)) { toast('Este produto tem histórico (estoque, pedidos ou kit). Inative em vez de excluir.', 'warn'); return; }
  if (!(await confirmBox({ title: 'Excluir produto?', message: `“${p.nome}” será removido do catálogo. Isso não pode ser desfeito.`, confirmLabel: 'Excluir', danger: true }))) return;
  await S.remove('produtos', id);
  toast('Produto excluído');
}

// ---------------------------------------------------------------- TROCAS E DEVOLUÇÕES
function abrirTroca(pid) {
  const p0 = S.get('alunoItens', pid);
  if (!p0) { toast('Pedido não encontrado.', 'warn'); return; }
  if (p0.status !== 'entregue') { toast('Só dá para trocar ou devolver pedidos já entregues.', 'warn'); return; }
  const lim = S.config().trocaUniformeDias ?? 15;
  const st = { idx: 0, qtd: 1, motivo: 'tamanho', resultado: 'troca', novoTam: '', autoriza: false, cancelarCobr: false, reembolso: 'nenhum', reembolsoValor: '', reembolsoForma: 'pix', obs: '' };
  const diasDesde = () => (p0.entregueEm ? diffDays(today(), p0.entregueEm) : 0);
  const info = () => {
    const c = ctxNow(); const p = S.get('alunoItens', pid) || p0;
    const atuais = itensAtuais(p);
    const it = atuais[Math.min(st.idx, atuais.length - 1)];
    const prod = it ? c.prodMap.get(it.produtoId) : null;
    const q = Math.max(1, Math.min(Number(st.qtd) || 1, it?.qtd || 1));
    const novo = st.novoTam;
    const disp = it && novo ? c.idx.d(K(it.produtoId, novo)) : 0;
    const dias = diasDesde();
    return { c, p, atuais, it, prod, q, disp, dias, temEstoque: disp >= q, foraPrazo: st.motivo === 'tamanho' && dias > lim, cobr: cobrancasDoPedido(c.mens, pid).filter((m) => m.status === 'aberta') };
  };
  const draw = () => {
    const r = info();
    if (!r.atuais.length) return `<div class="alert alert-info">${icon('info', 16)}<div>Todas as peças deste pedido já foram devolvidas ou trocadas.</div></div>`;
    const tams = r.prod ? tamanhosExibidos(r.prod, r.c.idx) : [];
    const defeitoMsg = r.dias <= 30 ? 'Dentro de 30 dias da entrega: o Código de Defesa do Consumidor garante a troca.' : r.dias <= 90 ? 'Entre 30 e 90 dias: roupa costuma ser produto durável (prazo legal de 90 dias). Aceite a troca.' : 'Passou de 90 dias da entrega: o prazo legal pode ter vencido, mas você pode aceitar por boa vontade.';
    return `<div class="stack">
      <div class="alert alert-info">${icon('clock', 16)}<div>Entregue em <b>${fmtDate(p0.entregueEm)}</b> (há ${r.dias} dia${r.dias === 1 ? '' : 's'}) para <b>${esc(S.get('alunos', p0.alunoId)?.nome || 'aluno')}</b>.</div></div>
      <div class="form form-2">
        <div class="field span-2"><label for="tr_i">Peça</label><select id="tr_i" data-k="idx">${r.atuais.map((x, i) => `<option value="${i}"${i === st.idx ? ' selected' : ''}>${esc(itemLabel(x))}</option>`).join('')}</select></div>
        <div class="field"><label for="tr_q">Quantidade</label><input id="tr_q" type="number" min="1" max="${r.it.qtd}" step="1" data-k="qtd" value="${esc(st.qtd)}"></div>
        <div class="field"><label for="tr_m">Motivo</label><select id="tr_m" data-k="motivo">${opts(Object.entries(MOTIVO_TROCA), st.motivo)}</select></div>
        <div class="field span-2"><label for="tr_r">O que fazer</label><select id="tr_r" data-k="resultado">${opts([['troca', 'Trocar por outra peça (outro tamanho)'], ['devolucao', 'Só devolver (sem trocar)']], st.resultado)}</select></div>
        ${st.resultado === 'troca' ? `<div class="field span-2"><label for="tr_n">Novo tamanho</label><select id="tr_n" data-k="novoTam"><option value="">Escolha o tamanho…</option>${tams.filter((t) => t !== r.it.tamanho || st.motivo === 'defeito').map((t) => `<option value="${esc(t)}"${t === st.novoTam ? ' selected' : ''}>${esc(t)} · ${r.c.idx.d(K(r.it.produtoId, t)) > 0 ? `${r.c.idx.d(K(r.it.produtoId, t))} em estoque` : 'sem estoque'}</option>`).join('')}</select></div>` : ''}
      </div>
      ${st.motivo === 'defeito' ? `<div class="alert alert-info">${icon('info', 16)}<div>${defeitoMsg} A peça com defeito não volta para o estoque (fica registrada como perda).</div></div>` : ''}
      ${r.foraPrazo ? `<div class="alert alert-warn">${icon('alert', 16)}<div><b>Fora do prazo de troca de ${lim} dias.</b> Você pode autorizar mesmo assim.</div></div><label class="check"><input type="checkbox" data-k="autoriza"${st.autoriza ? ' checked' : ''}><span>Autorizo a troca fora do prazo</span></label>` : ''}
      ${st.resultado === 'troca' && st.novoTam ? (r.temEstoque ? `<div class="alert alert-ok">${icon('check', 16)}<div>Há ${r.disp} peça(s) tamanho ${esc(st.novoTam)} disponíveis. A saída é registrada agora.</div></div>` : `<div class="alert alert-warn">${icon('alert', 16)}<div>Sem estoque do tamanho ${esc(st.novoTam)}. Vamos registrar a devolução e abrir um novo pedido (cortesia) para a peça ser comprada.</div></div>`) : ''}
      ${st.resultado === 'devolucao' ? `<div class="stack-sm" style="border-top:1px solid var(--line);padding-top:10px">
        ${r.cobr.length ? `<label class="check"><input type="checkbox" data-k="cancelarCobr"${st.cancelarCobr ? ' checked' : ''}><span>Cancelar as cobranças em aberto deste pedido (${money(sum(r.cobr, (m) => m.valorBase))})</span></label><small class="hint">Cancela todas as parcelas abertas. Se devolveu só uma peça, prefira ajustar a cobrança manualmente.</small>` : ''}
        <div class="form form-2"><div class="field"><label for="tr_rb">Dinheiro de volta</label><select id="tr_rb" data-k="reembolso">${opts([['nenhum', 'Nenhum'], ['manual', 'Reembolso manual (já devolvi ao aluno)'], ['credito', 'Crédito para compras futuras']], st.reembolso)}</select></div>
        ${st.reembolso !== 'nenhum' ? `<div class="field"><label for="tr_rv">Valor</label>${moneyInput('tr_rv', 'reembolsoValor', st.reembolsoValor)}</div>` : ''}</div>
        ${st.reembolso !== 'nenhum' ? `<small class="hint">O sistema não movimenta dinheiro: apenas anota no pedido.</small>` : ''}</div>` : ''}
      <div class="field"><label for="tr_o">Observação (opcional)</label><input id="tr_o" type="text" data-k="obs" value="${esc(st.obs)}" placeholder="Ex.: costura soltou"></div></div>`;
  };
  dynModal({
    title: 'Trocar ou devolver uniforme', size: 'md', draw,
    onInput: (t) => lerCampo(t, st),
    onChange: (t, e, api) => {
      if (!lerCampo(t, st)) return;
      if (t.dataset.k === 'idx') { st.idx = Number(st.idx) || 0; st.novoTam = ''; st.qtd = 1; }
      if (t.dataset.k === 'motivo' && st.motivo !== 'defeito' && info().it?.tamanho === st.novoTam) st.novoTam = '';
      if (['idx', 'motivo', 'resultado', 'novoTam', 'autoriza', 'cancelarCobr', 'reembolso', 'qtd'].includes(t.dataset.k)) api.paint();
    },
    actions: [{ label: 'Cancelar', kind: 'ghost' }, {
      label: 'Registrar', kind: 'primary',
      onClick: async () => {
        const r = info();
        if (!r.it) { toast('Não há peças para trocar neste pedido.', 'warn'); return false; }
        const q = Number(st.qtd);
        if (!Number.isInteger(q) || q < 1 || q > r.it.qtd) { toast(`Informe uma quantidade de 1 a ${r.it.qtd}.`, 'warn'); return false; }
        if (r.foraPrazo && !st.autoriza) { toast(`Fora do prazo de ${lim} dias: marque “Autorizo a troca fora do prazo” para continuar.`, 'warn'); return false; }
        if (st.resultado === 'troca') {
          if (!st.novoTam) { toast('Escolha o novo tamanho.', 'warn'); return false; }
          if (st.novoTam === r.it.tamanho && st.motivo !== 'defeito') { toast('Escolha um tamanho diferente do atual.', 'warn'); return false; }
        }
        const reemb = st.resultado === 'devolucao' && st.reembolso !== 'nenhum' ? num(st.reembolsoValor) : 0;
        if (st.resultado === 'devolucao' && st.reembolso !== 'nenhum' && !(reemb > 0)) { toast('Informe o valor do reembolso ou do crédito.', 'warn'); return false; }
        const p = S.get('alunoItens', pid);
        const a = S.get('alunos', p.alunoId);
        const defeito = st.motivo === 'defeito';
        const base = { produtoId: r.it.produtoId, ref: pid };
        await addMov({ ...base, tamanho: r.it.tamanho, qtd: q, tipo: 'devolucao', obs: `Devolução (${MOTIVO_TROCA[st.motivo]}) de ${a?.nome || 'aluno'}` });
        if (defeito) await addMov({ ...base, tamanho: r.it.tamanho, qtd: -q, tipo: 'perda', obs: 'Peça devolvida com defeito, descartada' });
        let novoPedido = false, tamNovo = '';
        if (st.resultado === 'troca') {
          if (r.temEstoque) { await addMov({ ...base, tamanho: st.novoTam, qtd: -q, tipo: 'troca', obs: `Troca ${r.it.tamanho} → ${st.novoTam} (${a?.nome || 'aluno'})` }); tamNovo = st.novoTam; }
          else novoPedido = true;
        }
        let cancelou = 0;
        if (st.resultado === 'devolucao' && st.cancelarCobr) for (const m of r.cobr) { await S.save('mensalidades', clean({ ...m, status: 'cancelada', obs: [m.obs, 'Cancelada: devolução de uniforme'].filter(Boolean).join(' | ') })); cancelou++; }
        const t = clean({ id: uid('tr'), data: today(), produtoId: r.it.produtoId, nome: r.it.nome, tamanhoAntigo: r.it.tamanho, tamanhoNovo: tamNovo || undefined, qtd: q, motivo: st.motivo, defeito, resultado: st.resultado, foraDoPrazo: r.foraPrazo, autorizada: r.foraPrazo ? true : undefined, novoPedido: novoPedido || undefined, cobrancasCanceladas: cancelou || undefined, reembolso: reemb > 0 ? { tipo: st.reembolso, valor: reemb } : undefined, obs: st.obs.trim() || undefined });
        const nota = reemb > 0 ? `[${fmtDate(today())}] ${st.reembolso === 'credito' ? 'Crédito' : 'Reembolso manual'} de ${money(reemb)} por devolução de ${q}× ${r.it.nome} ${r.it.tamanho}.` : '';
        await S.save('alunoItens', clean({ ...p, trocas: [...(p.trocas || []), t], obs: [p.obs, nota].filter(Boolean).join(' | ') || undefined }));
        toast(novoPedido ? 'Devolução registrada. Agora crie o pedido do novo tamanho.' : st.resultado === 'troca' ? 'Troca registrada e estoque atualizado' : 'Devolução registrada');
        if (novoPedido) nav.open('pedidoUniforme', p.alunoId, { itens: [{ produtoId: r.it.produtoId, nome: r.it.nome, tamanho: st.novoTam, qtd: q, preco: 0 }], pagamento: { forma: 'cortesia', motivo: `Troca de tamanho (pedido de ${fmtDate(p.data)})` }, trocaDe: pid, obs: st.obs.trim() });
        else await afterStock();
        return undefined;
      },
    }],
  });
}

// ---------------------------------------------------------------- estilos
export const css = `
#uni-body .li, .modal-b .li { flex-wrap: wrap; }
#uni-body .li .grow, .modal-b .li .grow { flex-basis: 180px; }
.search input[type=search] { width: 100%; font: 400 15px var(--f-body); color: var(--ink); background: var(--surface); border: 1px solid var(--line-2); border-radius: 9px; padding: 8px 11px 8px 34px; min-height: 38px; }
[hidden] { display: none !important; }
.uni-gap { margin-top: 16px; }
.uni-cards { margin-bottom: 16px; }
.uni-card { font: inherit; color: inherit; text-align: left; cursor: pointer; width: 100%; appearance: none; }
.uni-card:hover { background: var(--surface-2); }
.uni-card.on { box-shadow: 0 0 0 2px var(--brand), var(--shadow); }
.uni-lnk { background: none; border: 0; padding: 0; margin: 0; font: inherit; font-weight: inherit; color: inherit; cursor: pointer; text-align: left; text-decoration: none; }
.uni-lnk:hover { color: var(--brand); text-decoration: underline; }
.uni-list { display: flex; flex-direction: column; }
.uni-row { display: grid; grid-template-columns: minmax(180px, 1.5fr) minmax(130px, .9fr) minmax(130px, .8fr) minmax(180px, 1.6fr) auto; gap: 12px; align-items: center; padding: 11px 4px; border-bottom: 1px solid var(--line); }
.uni-row:last-child { border-bottom: 0; }
.uni-row:hover { background: var(--surface-2); }
.uni-lab { display: none; font-size: 11.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 600; margin-bottom: 2px; }
.uni-ac { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
.uni-sub { display: block; font-weight: 400; font-size: 11px; line-height: 1.2; }
.uni-matrix th.uni-rh { text-align: left; white-space: nowrap; }
.uni-matrix .uni-tot { background: var(--surface-2); }
.uni-dim { color: var(--line-2); }
.uni-sum { border: 1px solid var(--line); background: var(--surface-2); border-radius: 10px; padding: 12px 14px; }
.uni-line { display: grid; grid-template-columns: minmax(130px, 1.4fr) minmax(130px, 1fr) 80px minmax(120px, 1fr) auto; gap: 10px; align-items: end; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; margin-bottom: 8px; background: var(--surface); }
.uni-line-n { display: flex; flex-direction: column; align-self: center; min-width: 0; }
.uni-line-en { grid-template-columns: minmax(150px, 1.5fr) minmax(100px, .8fr) 100px minmax(120px, 1fr) auto; }
.uni-line-kit { grid-template-columns: minmax(150px, 1fr) 80px auto; }
.uni-count { display: grid; grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)); gap: 10px; }
.uni-steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.uni-steps li { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 2px; padding: 8px 4px; border-radius: 10px; border: 1px solid var(--line); color: var(--muted); font-size: 13px; }
.uni-steps li small { min-height: 16px; font-size: 12px; }
.uni-steps li.done { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
.uni-steps li.now { color: var(--brand-2); background: var(--brand-soft); border-color: var(--brand); }
:root[data-theme="dark"] .uni-steps li.now { color: var(--brand); }
.uni-dot { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 700; border: 1.5px solid currentColor; }
@media (max-width: 900px) {
  .uni-row { grid-template-columns: minmax(0, 1fr) auto; row-gap: 8px; align-items: start; }
  .uni-row .who { grid-column: 1 / -1; }
  .uni-row .uni-tam, .uni-row .uni-st, .uni-row .uni-it { grid-column: 1 / -1; }
  .uni-row .uni-ac { grid-column: 1 / -1; justify-content: flex-start; }
  .uni-lab { display: block; }
  .uni-line, .uni-line-en { grid-template-columns: 1fr 1fr; }
  .uni-line-n { grid-column: 1 / -1; }
  .uni-line-kit { grid-template-columns: 1fr 80px auto; }
  .uni-steps { grid-template-columns: repeat(2, 1fr); }
}
`;
