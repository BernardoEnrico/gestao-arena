// Configurações: arena, quadras, planos, regras de cobrança, políticas, dados (backup, importação, exemplo) e assistente de primeiro uso.
import * as S from '../store.js';
import * as nav from '../nav.js';
import { esc, money, num, uid, fmtDate, today, norm, onlyDigits, round2 } from '../util.js';
import { icon, pageHead, pill, btn, on, formModal, confirmBox, toast, modal, section, tabsHTML, empty, saveFile, formHTML, readForm, bindMoneyInputs, copyText } from '../ui.js';

let tab = 'arena';
const bound = new WeakSet();
const MODALIDADES_PADRAO = ['Futevôlei', 'Beach tênis', 'Vôlei de praia'];

const planosOrdenados = () => S.all('planos').sort((a, b) => (a.tipo === b.tipo ? (a.valor || 0) - (b.valor || 0) : a.tipo === 'mensal' ? -1 : 1));
const TIPO_PLANO = { mensal: 'Mensal', avulsa: 'Aula avulsa', personal: 'Personal' };

// ---------- salvar ----------
const saveCfg = async (campos) => { await S.saveConfig({ ...S.config(), ...campos }); toast('Configurações salvas'); };

// ---------- formulários ----------
const F_ARENA = () => [
  { name: 'arena', label: 'Nome da arena', required: true, span: 2 },
  { name: 'cidade', label: 'Cidade' },
  { name: 'whatsapp', label: 'WhatsApp da arena', type: 'tel', hint: 'Aparece nos recibos e mensagens.' },
  { name: 'endereco', label: 'Endereço', span: 2 },
  { name: 'pix', label: 'Chave Pix para receber', hint: 'CPF, CNPJ, e-mail, telefone ou chave aleatória. É enviada nas mensagens de cobrança.', span: 2 },
  { name: 'tipoRecebedor', label: 'Você recebe como', type: 'select', options: [{ v: 'pf', l: 'Pessoa física (CPF)' }, { v: 'cnpj', l: 'Empresa ou MEI (CNPJ)' }], hint: 'O Pix Automático do Banco Central só funciona para quem recebe com CNPJ.' },
  { name: 'horaAbertura', label: 'Abre às', type: 'time' },
  { name: 'horaFechamento', label: 'Fecha às', type: 'time' },
];
const F_PRECOS = () => [
  { name: 'precoHoraNormal', label: 'Preço da hora fora do pico', type: 'money' },
  { name: 'precoHoraPico', label: 'Preço da hora no pico', type: 'money' },
  { name: 'picoInicio', label: 'Pico começa às', type: 'time' },
  { name: 'picoFim', label: 'Pico termina às', type: 'time' },
];
const F_COBRANCA = () => [
  { type: 'heading', label: 'Atraso' },
  { name: 'multaPct', label: 'Multa por atraso (%)', type: 'number', step: '0.1', min: 0, max: 2, hint: 'Máximo de 2% por lei (Código de Defesa do Consumidor). Cobrada uma vez.' },
  { name: 'jurosMesPct', label: 'Juros ao mês (%)', type: 'number', step: '0.1', min: 0, hint: 'Valor de mercado: 1% ao mês, contado por dia. Precisa estar no contrato.' },
  { name: 'diasTolerancia', label: 'Dias de tolerância', type: 'number', min: 0, hint: 'Nesse prazo não há multa nem juros, mas o desconto de pontualidade deixa de valer.' },
  { name: 'bloquearAposDias', label: 'Suspender acesso após (dias de atraso)', type: 'number', min: 1, hint: 'Só mensalidade conta. Uniforme em atraso não suspende.' },
  { type: 'heading', label: 'Mensalidade' },
  { name: 'descontoPontualidadePct', label: 'Desconto de pontualidade (%)', type: 'number', step: '0.5', min: 0, max: 50, hint: 'Aplicado só se pagar até o vencimento. O valor cheio sempre aparece junto.' },
  { name: 'diaVencimentoPadrao', label: 'Dia de vencimento padrão', type: 'number', min: 1, max: 28 },
  { name: 'primeiroMes', label: 'Primeiro mês do aluno', type: 'select', options: [{ v: 'proporcional', l: 'Cobrar proporcional aos dias restantes' }, { v: 'cheio', l: 'Cobrar o mês cheio' }, { v: 'proximo', l: 'Gratuito, cobrar só a partir do próximo mês' }] },
  { name: 'valorMatricula', label: 'Taxa de matrícula', type: 'money', hint: 'Deixe zerado se não cobra.' },
];
const F_POLITICAS = () => [
  { type: 'heading', label: 'Aulas' },
  { name: 'capacidadeTurma', label: 'Alunos por turma (máximo padrão)', type: 'number', min: 1 },
  { name: 'minimoTurma', label: 'Mínimo para a turma funcionar', type: 'number', min: 1 },
  { name: 'reposicaoValidadeDias', label: 'Validade da reposição (dias)', type: 'number', min: 1, hint: 'Aula cancelada por chuva gera crédito com esse prazo.' },
  { name: 'trancamentoMaxDias', label: 'Trancamento máximo (dias)', type: 'number', min: 1 },
  { type: 'heading', label: 'Saúde' },
  { name: 'atestadoAlertaDias', label: 'Avisar atestado vencendo em (dias)', type: 'number', min: 1 },
  { name: 'atestadoValidadeMeses', label: 'Validade do atestado (meses)', type: 'number', min: 1 },
  { type: 'heading', label: 'Uniforme e quadras' },
  { name: 'trocaUniformeDias', label: 'Prazo para trocar tamanho (dias)', type: 'number', min: 0, hint: 'Defeito sempre pode ser trocado, mesmo fora desse prazo.' },
  { name: 'reservaCancelamentoHoras', label: 'Cancelamento grátis de reserva até (horas antes)', type: 'number', min: 0 },
  { name: 'reservaMultaPct', label: 'Multa de cancelamento tardio (%)', type: 'number', min: 0, max: 100 },
];
const F_PLANO = (p = {}) => [
  { name: 'nome', label: 'Nome do plano', required: true, placeholder: 'Ex.: 2x por semana', span: 2 },
  { name: 'tipo', label: 'Tipo', type: 'select', options: Object.entries(TIPO_PLANO).map(([v, l]) => ({ v, l })) },
  { name: 'aulasSemana', label: 'Aulas por semana', type: 'number', min: 0, hint: '0 = ilimitado ou não se aplica.' },
  { name: 'valor', label: 'Valor (R$)', type: 'money', required: true },
  { name: 'ativo', label: 'Plano ativo (aparece nas matrículas)', type: 'checkbox' },
];

// ---------- helpers numéricos ----------
function normalizaCobranca(v) {
  const o = { ...v };
  o.multaPct = Math.min(2, Math.max(0, Number(o.multaPct) || 0));
  for (const k of ['jurosMesPct', 'diasTolerancia', 'bloquearAposDias', 'descontoPontualidadePct', 'diaVencimentoPadrao', 'valorMatricula']) o[k] = Number(o[k]) || 0;
  o.diaVencimentoPadrao = Math.min(28, Math.max(1, o.diaVencimentoPadrao || 10));
  o.bloquearAposDias = Math.max(1, o.bloquearAposDias || 15);
  return o;
}
const numsPol = ['capacidadeTurma', 'minimoTurma', 'reposicaoValidadeDias', 'trancamentoMaxDias', 'atestadoAlertaDias', 'atestadoValidadeMeses', 'trocaUniformeDias', 'reservaCancelamentoHoras', 'reservaMultaPct'];

// ---------- abas ----------
function abaArena(cfg) {
  const quadras = cfg.quadras || [];
  return `
  ${section('Dados da arena', `${formHTML(F_ARENA(), cfg)}<div class="row" style="margin-top:14px;justify-content:flex-end">${btn('Salvar dados', { act: 'salvar-arena', kind: 'primary' })}</div>`, '', 'cfg-arena')}
  ${section('Quadras', quadras.length ? `<div class="list">${quadras.map((q) => `<div class="li"><div class="grow"><b>${esc(q.nome)}</b><div class="muted small">${esc((q.modalidades || []).join(', ') || 'Sem modalidade definida')}</div></div>${btn('', { act: 'edit-quadra', ic: 'edit', data: { id: q.id }, title: 'Editar quadra', small: true })}${btn('', { act: 'del-quadra', ic: 'trash', data: { id: q.id }, title: 'Remover quadra', small: true })}</div>`).join('')}</div>` : empty('Nenhuma quadra cadastrada', 'Cadastre as quadras para montar a agenda de aluguel e de aulas.'), btn('Nova quadra', { act: 'nova-quadra', ic: 'plus', kind: 'primary', small: true }))}
  ${section('Preço do aluguel de quadra', `${formHTML(F_PRECOS(), cfg)}<p class="muted small" style="margin-top:8px">Referência em Belo Horizonte: de R$ 90 a R$ 120 por hora. O pico costuma ser o fim de tarde e a noite.</p><div class="row" style="margin-top:14px;justify-content:flex-end">${btn('Salvar preços', { act: 'salvar-precos', kind: 'primary' })}</div>`)}`;
}
function abaPlanos(cfg) {
  const ps = planosOrdenados();
  return section('Planos e preços', ps.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Plano</th><th>Tipo</th><th>Aulas/semana</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead><tbody>${ps.map((p) => `<tr><td><b>${esc(p.nome)}</b></td><td>${esc(TIPO_PLANO[p.tipo] || p.tipo)}</td><td>${p.aulasSemana ? esc(p.aulasSemana) : 'Ilimitado / n.a.'}</td><td class="num">${money(p.valor)}</td><td>${p.ativo === false ? pill('Inativo') : pill('Ativo', 'ok')}</td><td><div class="cell-actions">${btn('', { act: 'edit-plano', ic: 'edit', data: { id: p.id }, title: 'Editar', small: true })}${btn('', { act: 'del-plano', ic: 'trash', data: { id: p.id }, title: 'Excluir', small: true })}</div></td></tr>`).join('')}</tbody></table></div>` : empty('Nenhum plano cadastrado', 'Crie os planos que você vende (1x, 2x, 3x por semana, aula avulsa, personal).'), btn('Novo plano', { act: 'novo-plano', ic: 'plus', kind: 'primary', small: true }))
    + `<p class="muted small" style="margin-top:10px">Mudar o valor de um plano vale para as próximas mensalidades. As já geradas não mudam.</p>`;
}
function abaCobranca(cfg) {
  return section('Regras de cobrança', `${formHTML(F_COBRANCA(), cfg)}
    <div class="alert alert-info" style="margin-top:14px">${icon('info', 18)}<div>As mensagens de cobrança (lembrete e atraso) são editadas na tela <b>Cobrança</b>. O tom é de aviso de conta, sem expor o aluno.</div></div>
    <div class="row" style="margin-top:14px;justify-content:flex-end">${btn('Salvar regras', { act: 'salvar-cobranca', kind: 'primary' })}</div>`);
}
function abaPoliticas(cfg) {
  const lista = (titulo, chave, itens, dica) => section(titulo, `<div class="chips" style="margin-bottom:10px">${itens.map((c, i) => `<span class="pill pill-muted">${esc(c)} <button type="button" class="btn btn-link btn-sm" data-act="rm-item" data-chave="${chave}" data-i="${i}" aria-label="Remover ${esc(c)}" style="padding:0 2px">×</button></span>`).join('') || '<span class="muted small">Vazio</span>'}</div><div class="row"><input type="text" id="novo_${chave}" placeholder="Adicionar..." aria-label="Adicionar em ${esc(titulo)}" style="max-width:260px">${btn('Adicionar', { act: 'add-item', data: { chave }, small: true })}</div>${dica ? `<p class="muted small" style="margin-top:8px">${dica}</p>` : ''}`);
  return `${section('Políticas da arena', `${formHTML(F_POLITICAS(), cfg)}<div class="row" style="margin-top:14px;justify-content:flex-end">${btn('Salvar políticas', { act: 'salvar-politicas', kind: 'primary' })}</div>`)}
  <div class="grid g3">${lista('Modalidades', 'modalidades', cfg.modalidades || [])}${lista('Níveis dos alunos', 'niveis', cfg.niveis || [])}${lista('Categorias de despesa', 'categoriasDespesa', cfg.categoriasDespesa || [])}</div>`;
}
function abaDados(cfg) {
  const temDemo = S.COLS.some((c) => c !== 'config' && S.all(c).some((d) => d.demo));
  const tot = S.COLS.filter((c) => c !== 'config').reduce((t, c) => t + S.all(c).length, 0);
  return `
  ${section('Aparência', `<div class="row"><label for="tema" class="small">Tema</label><select id="tema" style="width:auto"><option value=""${!cfg.tema ? ' selected' : ''}>Automático (igual ao aparelho)</option><option value="light"${cfg.tema === 'light' ? ' selected' : ''}>Claro</option><option value="dark"${cfg.tema === 'dark' ? ' selected' : ''}>Escuro</option></select></div>`)}
  ${section('Importar alunos de uma planilha', `<p class="muted small" style="margin-bottom:10px">Traga seus alunos de uma planilha do Excel ou Google Planilhas salva como CSV. Colunas aceitas: nome, telefone, nascimento (dd/mm/aaaa), email, plano, vencimento (dia), matricula (dd/mm/aaaa).</p><div class="row">${btn('Baixar modelo', { act: 'modelo-csv', ic: 'download', small: true })}<input type="file" id="csvFile" accept=".csv,text/csv" style="max-width:280px" aria-label="Escolher arquivo CSV de alunos"></div>`)}
  ${section('Backup dos dados', `<p class="muted small" style="margin-bottom:10px">Guarde uma cópia de todos os dados (${tot} registros) em um arquivo. Faça isso toda semana. Para restaurar, escolha o arquivo.</p><div class="row">${btn('Baixar backup', { act: 'backup', ic: 'download', kind: 'primary', small: true })}<input type="file" id="bkFile" accept=".json,application/json" style="max-width:280px" aria-label="Escolher arquivo de backup"></div>`)}
  ${section('Dados de exemplo', `<p class="muted small" style="margin-bottom:10px">Carrega alunos, turmas, cobranças e reservas fictícios para você conhecer o sistema. Dá para remover só o que é exemplo, sem mexer nos seus dados.</p><div class="row">${btn('Carregar dados de exemplo', { act: 'demo-on', ic: 'plus', small: true })}${temDemo ? btn('Remover dados de exemplo', { act: 'demo-off', ic: 'trash', small: true }) : ''}</div><div id="demoProg" class="muted small" style="margin-top:8px"></div>`)}
  ${section('Zona de perigo', `<p class="muted small" style="margin-bottom:10px">Apaga todos os alunos, cobranças, turmas, estoque e lançamentos. As configurações ficam. Não tem volta: baixe um backup antes.</p>${btn('Apagar todos os dados', { act: 'wipe', ic: 'trash', kind: 'danger', small: true })}`)}
  ${section('Sobre o sistema', `<div class="small muted stack-sm"><p>Os dados ficam no banco da própria página publicada. Quem tem permissão de edição na página consegue ver e alterar tudo: compartilhe só com quem trabalha na arena.</p><p>Dados de saúde (atestado) e de menores de idade são sensíveis pela LGPD. Colete só o necessário, guarde o termo de consentimento do responsável e não compartilhe fichas por grupo de WhatsApp.</p><p>As regras de multa, juros, contrato e termos seguem práticas de mercado e o Código de Defesa do Consumidor. Peça a um advogado para revisar seu contrato de matrícula e o termo de responsabilidade.</p></div>`)}`;
}

// ---------- ações ----------
async function salvarForm(root, fields, extra = (v) => v) {
  const form = root.querySelector('.form');
  const v = readForm(form, fields);
  await saveCfg(extra(v));
}
function quadraForm(q = {}) {
  const cfg = S.config();
  const mods = cfg.modalidades?.length ? cfg.modalidades : MODALIDADES_PADRAO;
  const sel = new Set(q.modalidades || []);
  const m = formModal({
    title: q.id ? 'Editar quadra' : 'Nova quadra', size: 'sm', cols: 1,
    fields: [{ name: 'nome', label: 'Nome da quadra', required: true, placeholder: 'Ex.: Quadra 1' }],
    values: q,
    bodyAfter: `<div class="field" style="margin-top:12px"><label>Modalidades que usam esta quadra</label><div class="chips" id="qmods">${mods.map((x) => `<button type="button" class="chip${sel.has(x) ? ' on' : ''}" data-mod="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`,
    onOpen: (el) => { el.querySelector('#qmods').addEventListener('click', (e) => { const b = e.target.closest('[data-mod]'); if (b) b.classList.toggle('on'); }); },
    onSave: async (vals, close, el) => {
      const modalidades = Array.from(el.querySelectorAll('#qmods .on')).map((b) => b.dataset.mod);
      const lista = (S.config().quadras || []).slice();
      if (q.id) { const i = lista.findIndex((x) => x.id === q.id); lista[i] = { ...lista[i], nome: vals.nome, modalidades }; }
      else lista.push({ id: uid('q'), nome: vals.nome, modalidades });
      await S.saveConfig({ ...S.config(), quadras: lista });
      toast('Quadra salva');
    },
  });
  return m;
}
function planoForm(p = {}) {
  formModal({
    title: p.id ? 'Editar plano' : 'Novo plano', fields: F_PLANO(p), values: { tipo: 'mensal', ativo: true, aulasSemana: 2, ...p },
    onSave: async (v) => {
      if (!(v.valor > 0)) { toast('Informe o valor do plano', 'warn'); return false; }
      await S.save('planos', { ...(p.id ? S.get('planos', p.id) : {}), ...v, aulasSemana: Number(v.aulasSemana) || 0 });
      toast('Plano salvo');
    },
  });
}

// CSV de alunos
function parseCSV(text) {
  const t = text.replace(/^\ufeff/, '');
  const sep = (t.split('\n')[0].match(/;/g) || []).length >= (t.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}
const brDate = (s) => { const m = String(s || '').trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/); if (!m) return /^\d{4}-\d{2}-\d{2}$/.test(String(s).trim()) ? String(s).trim() : ''; const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; };
function importarCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) { toast('A planilha está vazia', 'warn'); return; }
  const head = rows[0].map((h) => norm(h).trim());
  const col = (...nomes) => head.findIndex((h) => nomes.includes(h));
  const ix = { nome: col('nome', 'aluno'), tel: col('telefone', 'celular', 'whatsapp', 'fone'), nasc: col('nascimento', 'data de nascimento', 'nasc'), email: col('email', 'e-mail'), plano: col('plano'), venc: col('vencimento', 'dia de vencimento', 'dia'), mat: col('matricula', 'matricula em', 'data da matricula') };
  if (ix.nome < 0) { toast('Não achei a coluna "nome" na primeira linha', 'danger'); return; }
  const planos = S.all('planos');
  const existentes = new Set(S.all('alunos').map((a) => norm(a.nome) + '|' + onlyDigits(a.telefone)));
  const novos = [], pulados = [];
  rows.slice(1).forEach((r, i) => {
    const nome = (r[ix.nome] || '').trim();
    if (!nome) return;
    const telefone = ix.tel >= 0 ? onlyDigits(r[ix.tel]) : '';
    if (existentes.has(norm(nome) + '|' + telefone)) { pulados.push(`${nome} (já cadastrado)`); return; }
    const pl = ix.plano >= 0 ? planos.find((p) => norm(p.nome) === norm(r[ix.plano])) : null;
    const dia = ix.venc >= 0 ? Math.min(28, Math.max(1, parseInt(r[ix.venc], 10) || 0)) : 0;
    novos.push({ nome, telefone, email: ix.email >= 0 ? (r[ix.email] || '').trim() : '', nascimento: ix.nasc >= 0 ? brDate(r[ix.nasc]) : '', planoId: pl?.id || '', diaVencimento: dia || S.config().diaVencimentoPadrao, matriculaEm: (ix.mat >= 0 && brDate(r[ix.mat])) || today(), status: 'ativo', turmaIds: [], usoImagem: false, saude: {}, creditos: [], _planoTxt: ix.plano >= 0 && !pl ? r[ix.plano] : '' });
  });
  const semPlano = novos.filter((n) => n._planoTxt).length;
  modal({
    title: `Importar ${novos.length} aluno(s)`, size: 'lg',
    body: `<p class="small muted">Confira antes de importar. Os alunos entram como <b>ativos</b>, sem turma. Complete depois na ficha de cada um.</p>${semPlano ? `<div class="alert alert-warn" style="margin:10px 0">${icon('alert', 18)}<div>${semPlano} aluno(s) com plano que não existe na lista de planos. Eles entram sem plano.</div></div>` : ''}${pulados.length ? `<p class="small muted" style="margin:8px 0">Ignorados: ${esc(pulados.slice(0, 8).join('; '))}${pulados.length > 8 ? '…' : ''}</p>` : ''}<div class="scroll-x"><table class="tbl"><thead><tr><th>Nome</th><th>Telefone</th><th>Nascimento</th><th>Plano</th><th>Vence dia</th></tr></thead><tbody>${novos.slice(0, 50).map((n) => `<tr><td>${esc(n.nome)}</td><td>${esc(n.telefone)}</td><td>${n.nascimento ? fmtDate(n.nascimento) : '—'}</td><td>${esc(planos.find((p) => p.id === n.planoId)?.nome || '—')}</td><td>${n.diaVencimento}</td></tr>`).join('')}</tbody></table></div>${novos.length > 50 ? `<p class="small muted">E mais ${novos.length - 50}…</p>` : ''}`,
    actions: [{ label: 'Cancelar' }, { label: `Importar ${novos.length}`, kind: 'primary', onClick: async () => {
      if (!novos.length) { toast('Nada para importar', 'warn'); return false; }
      await S.saveMany('alunos', novos.map(({ _planoTxt, ...a }) => a));
      toast(`${novos.length} alunos importados`);
    } }],
  });
}

// ---------- backup ----------
async function fazerBackup() {
  const colecoes = {};
  for (const c of S.COLS) colecoes[c] = S.all(c);
  const txt = JSON.stringify({ app: 'gestao-arena', versao: 1, geradoEm: new Date().toISOString(), colecoes }, null, 1);
  await saveFile(`backup-arena-${today()}.json`, txt, 'application/json');
}
async function restaurar(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { toast('Arquivo inválido', 'danger'); return; }
  if (obj?.app !== 'gestao-arena' || !obj.colecoes) { toast('Este arquivo não é um backup desta arena', 'danger'); return; }
  const n = Object.values(obj.colecoes).reduce((t, a) => t + a.length, 0);
  const ok = await confirmBox({ title: 'Restaurar backup', message: `Vai gravar ${n} registros do backup de ${String(obj.geradoEm || '').slice(0, 10)}. Registros com o mesmo código serão substituídos. Continuar?`, confirmLabel: 'Restaurar' });
  if (!ok) return;
  let feitos = 0;
  const m = modal({ title: 'Restaurando…', size: 'sm', body: '<p id="rp">Começando…</p>' });
  for (const c of S.COLS) {
    const docs = obj.colecoes[c];
    if (!Array.isArray(docs) || !docs.length) continue;
    await S.saveMany(c, docs.filter((d) => d && d.id), (i) => { const el = document.getElementById('rp'); if (el) el.textContent = `${c}: ${i}/${docs.length}`; });
    feitos += docs.length;
  }
  m.close(); toast(`${feitos} registros restaurados`);
}

// ---------- assistente de primeiro uso ----------
const PLANOS_SUGERIDOS = [
  { nome: '1x por semana', tipo: 'mensal', aulasSemana: 1, valor: 170 },
  { nome: '2x por semana', tipo: 'mensal', aulasSemana: 2, valor: 250 },
  { nome: '3x por semana', tipo: 'mensal', aulasSemana: 3, valor: 300 },
  { nome: 'Ilimitado', tipo: 'mensal', aulasSemana: 0, valor: 350 },
  { nome: 'Aula avulsa', tipo: 'avulsa', aulasSemana: 0, valor: 50 },
  { nome: 'Personal (1 aula)', tipo: 'personal', aulasSemana: 0, valor: 150 },
];
function onboarding() {
  const cfg = S.config();
  const st = { passo: 0 };
  const passos = ['Sua arena', 'Quadras', 'Planos', 'Regras', 'Pronto'];
  const corpo = () => {
    switch (st.passo) {
      case 0: return `<p class="muted" style="margin-bottom:12px">Vamos configurar o básico em 2 minutos. Tudo pode ser mudado depois em <b>Configurações</b>.</p>${formHTML([
        { name: 'arena', label: 'Nome da arena', required: true, span: 2, value: cfg.onboarded ? cfg.arena : 'Team Green' },
        { name: 'cidade', label: 'Cidade', value: cfg.cidade || 'Belo Horizonte' }, { name: 'whatsapp', label: 'WhatsApp da arena', type: 'tel', value: cfg.whatsapp },
        { name: 'endereco', label: 'Endereço', span: 2, value: cfg.endereco }, { name: 'pix', label: 'Chave Pix para cobranças', span: 2, value: cfg.pix, hint: 'Vai nas mensagens de cobrança. Pode deixar em branco por enquanto.' },
        { name: 'tipoRecebedor', label: 'Você recebe como', type: 'select', value: cfg.tipoRecebedor, options: [{ v: 'pf', l: 'Pessoa física (CPF)' }, { v: 'cnpj', l: 'Empresa ou MEI (CNPJ)' }] },
      ], {}, 2)}`;
      case 1: return `<p class="muted" style="margin-bottom:12px">Quantas quadras a arena tem? Dê um nome para cada uma.</p><div class="field" style="max-width:200px;margin-bottom:12px"><label for="nq">Quantidade de quadras</label><input type="number" id="nq" min="1" max="12" value="${st.nq || cfg.quadras?.length || 2}"></div><div id="nomesq" class="form form-2">${Array.from({ length: st.nq || cfg.quadras?.length || 2 }, (_, i) => `<div class="field"><label for="qn${i}">Nome da quadra ${i + 1}</label><input type="text" id="qn${i}" value="${esc(st.quadras?.[i] || cfg.quadras?.[i]?.nome || 'Quadra ' + (i + 1))}"></div>`).join('')}</div>
        <h3 class="form-sec" style="margin:16px 0 10px;font-size:14px">Aluguel de quadra</h3>${formHTML(F_PRECOS(), { ...cfg, ...(st.precos || {}) })}<p class="muted small" style="margin-top:8px">Referência em BH: R$ 90 a R$ 120 por hora.</p>`;
      case 2: return `<p class="muted" style="margin-bottom:12px">Sugestão baseada em arenas de Belo Horizonte. <b>Ajuste os valores aos seus preços</b> e desmarque o que você não vende.</p><div class="list" id="planosSug">${PLANOS_SUGERIDOS.map((p, i) => `<div class="li"><label class="check grow"><input type="checkbox" data-i="${i}" ${st.planos?.[i]?.on === false ? '' : 'checked'}><span><b>${esc(p.nome)}</b> <span class="muted small">${esc(TIPO_PLANO[p.tipo])}</span></span></label><div class="money" style="width:130px"><span>R$</span><input type="text" inputmode="decimal" data-money data-pv="${i}" value="${String(st.planos?.[i]?.valor ?? p.valor).replace('.', ',')}" aria-label="Valor de ${esc(p.nome)}"></div></div>`).join('')}</div>`;
      case 3: return `<p class="muted" style="margin-bottom:12px">Regras de cobrança. Os valores abaixo são os mais comuns e respeitam a lei.</p>${formHTML(F_COBRANCA().filter((f) => f.type !== 'heading'), { ...cfg, ...(st.cob || {}) })}`;
      default: return `<div class="empty" style="padding:10px"><div class="empty-ic">${icon('check', 28)}</div><h3>Tudo pronto</h3><p>Agora cadastre turmas e alunos. Se quiser só dar uma olhada no sistema, carregue os dados de exemplo (dá para remover depois).</p></div>`;
    }
  };
  const coletar = (el) => {
    const f = el.querySelector('form.form');
    if (st.passo === 0) { const v = readForm(f, [{ name: 'arena' }, { name: 'cidade' }, { name: 'whatsapp' }, { name: 'endereco' }, { name: 'pix' }, { name: 'tipoRecebedor' }]); if (!v.arena) { toast('Dê um nome para a arena', 'warn'); return false; } st.arena = v; }
    if (st.passo === 1) { const n = Math.max(1, Math.min(12, Number(el.querySelector('#nq').value) || 1)); st.nq = n; st.quadras = Array.from({ length: n }, (_, i) => (el.querySelector('#qn' + i)?.value || '').trim() || 'Quadra ' + (i + 1)); st.precos = readForm(f, F_PRECOS()); }
    if (st.passo === 2) { st.planos = PLANOS_SUGERIDOS.map((p, i) => ({ on: el.querySelector(`[data-i="${i}"]`).checked, valor: num(el.querySelector(`[data-pv="${i}"]`).value) })); }
    if (st.passo === 3) { st.cob = normalizaCobranca(readForm(f, F_COBRANCA().filter((x) => x.type !== 'heading'))); }
    return true;
  };
  const abrir = () => {
    const m = modal({
      title: `Configuração inicial — ${passos[st.passo]}`, subtitle: `Passo ${st.passo + 1} de ${passos.length}`, size: 'md',
      body: corpo(),
      actions: [
        st.passo === 0 ? { label: 'Configurar depois', onClick: async () => { await S.saveConfig({ ...S.config(), onboarded: true }); } } : { label: 'Voltar', onClick: (close, el) => { coletar(el); st.passo--; setTimeout(abrir, 0); } },
        st.passo === 4
          ? { label: 'Carregar exemplo e entrar', onClick: async () => { await finalizar(); const d = await import('../demo.js'); toast('Carregando exemplo…'); await d.loadDemo(); toast('Dados de exemplo carregados'); } }
          : null,
        st.passo === 4
          ? { label: 'Começar do zero', kind: 'primary', onClick: async () => { await finalizar(); } }
          : { label: 'Continuar', kind: 'primary', onClick: (close, el) => { if (coletar(el) === false) return false; st.passo++; setTimeout(abrir, 0); } },
      ].filter(Boolean),
      onOpen: (el) => {
        bindMoneyInputs(el);
        el.querySelector('#nq')?.addEventListener('change', () => { coletar(el); setTimeout(() => { m.close(); abrir(); }, 0); });
      },
    });
    return m;
  };
  const finalizar = async () => {
    const quadras = (st.quadras || []).map((nome, i) => ({ id: cfg.quadras?.[i]?.id || uid('q'), nome, modalidades: ['Futevôlei', 'Vôlei de praia', 'Beach tênis'].slice(0, 2) }));
    await S.saveConfig({ ...S.config(), ...(st.arena || {}), ...(st.precos || {}), ...(st.cob || {}), quadras: quadras.length ? quadras : S.config().quadras, onboarded: true });
    if (st.planos && !S.all('planos').length) await S.saveMany('planos', PLANOS_SUGERIDOS.map((p, i) => ({ ...p, valor: st.planos[i].valor || p.valor, ativo: true })).filter((_, i) => st.planos[i].on));
    toast('Arena configurada');
  };
  abrir();
}
nav.register('onboarding', onboarding);

// ---------- view ----------
export const view = {
  id: 'config', label: 'Configurações', icon: 'gear', group: 'Sistema',
  render(root) {
    const cfg = S.config();
    const tabs = [{ id: 'arena', label: 'Arena e quadras' }, { id: 'planos', label: 'Planos', badge: S.all('planos').length || '' }, { id: 'cobranca', label: 'Cobrança' }, { id: 'politicas', label: 'Políticas' }, { id: 'dados', label: 'Dados e backup' }];
    const conteudo = { arena: abaArena, planos: abaPlanos, cobranca: abaCobranca, politicas: abaPoliticas, dados: abaDados }[tab](cfg);
    root.innerHTML = pageHead('Configurações', 'Preços, regras e dados da arena', btn('Assistente inicial', { act: 'assistente', ic: 'star' })) + tabsHTML(tabs, tab) + `<div class="stack">${conteudo}</div>`;
    if (bound.has(root)) return; bound.add(root);
    on(root, 'click', '[data-tab]', (e, el) => { tab = el.dataset.tab; view.render(root); });
    on(root, 'click', '[data-act]', async (e, el) => {
      const a = el.dataset.act, id = el.dataset.id;
      try {
        if (a === 'assistente') return onboarding();
        if (a === 'salvar-arena') return salvarForm(root.querySelector('.cfg-arena'), F_ARENA());
        if (a === 'salvar-precos') { const f = Array.from(root.querySelectorAll('.form')).find((x) => x.elements.precoHoraNormal); return saveCfg(readForm(f, F_PRECOS())); }
        if (a === 'salvar-cobranca') return saveCfg(normalizaCobranca(readForm(root.querySelector('.form'), F_COBRANCA().filter((f) => f.type !== 'heading'))));
        if (a === 'salvar-politicas') { const v = readForm(root.querySelector('.form'), F_POLITICAS().filter((f) => f.type !== 'heading')); numsPol.forEach((k) => { v[k] = Number(v[k]) || 0; }); return saveCfg(v); }
        if (a === 'nova-quadra') return quadraForm();
        if (a === 'edit-quadra') return quadraForm((S.config().quadras || []).find((q) => q.id === id));
        if (a === 'del-quadra') {
          const usos = S.all('turmas').filter((t) => t.quadraId === id).length + S.all('reservas').filter((r) => r.quadraId === id).length;
          if (usos) return toast(`Esta quadra tem ${usos} turma(s)/reserva(s). Mude-as de quadra antes de remover.`, 'warn');
          if (await confirmBox({ title: 'Remover quadra', message: 'Remover esta quadra?', confirmLabel: 'Remover', danger: true })) { await S.saveConfig({ ...S.config(), quadras: S.config().quadras.filter((q) => q.id !== id) }); toast('Quadra removida'); }
          return;
        }
        if (a === 'novo-plano') return planoForm();
        if (a === 'edit-plano') return planoForm(S.get('planos', id));
        if (a === 'del-plano') {
          const usos = S.all('alunos').filter((x) => x.planoId === id).length;
          if (usos) return toast(`${usos} aluno(s) usam este plano. Desative o plano em vez de excluir.`, 'warn');
          if (await confirmBox({ title: 'Excluir plano', message: 'Excluir este plano?', confirmLabel: 'Excluir', danger: true })) { await S.remove('planos', id); toast('Plano excluído'); }
          return;
        }
        if (a === 'add-item') { const ch = el.dataset.chave; const inp = root.querySelector('#novo_' + ch); const v = inp.value.trim(); if (!v) return; const lista = [...(S.config()[ch] || [])]; if (lista.some((x) => norm(x) === norm(v))) return toast('Já existe', 'warn'); lista.push(v); return saveCfg({ [ch]: lista }); }
        if (a === 'rm-item') { const lista = [...(S.config()[el.dataset.chave] || [])]; lista.splice(Number(el.dataset.i), 1); return saveCfg({ [el.dataset.chave]: lista }); }
        if (a === 'modelo-csv') return saveFile('modelo-alunos.csv', '\ufeffnome;telefone;nascimento;email;plano;vencimento;matricula\r\nMaria Souza;31999990000;15/03/1992;maria@email.com;2x por semana;10;01/09/2026\r\n', 'text/csv');
        if (a === 'backup') return fazerBackup();
        if (a === 'demo-on') {
          const prog = root.querySelector('#demoProg'); const d = await import('../demo.js');
          el.disabled = true; await d.loadDemo((i, n) => { if (prog) prog.textContent = `Gravando ${i} de ${n}…`; }); toast('Dados de exemplo carregados'); return;
        }
        if (a === 'demo-off') {
          if (!(await confirmBox({ title: 'Remover exemplo', message: 'Remover todos os dados de exemplo? Seus dados reais não são afetados.', confirmLabel: 'Remover', danger: true }))) return;
          const prog = root.querySelector('#demoProg'); const d = await import('../demo.js');
          const n = await d.removeDemo((i, t) => { if (prog) prog.textContent = `Removendo ${i} de ${t}…`; }); toast(`${n} registros de exemplo removidos`); return;
        }
        if (a === 'wipe') {
          const ok = await confirmBox({ title: 'Apagar todos os dados', message: 'Isso apaga alunos, cobranças, turmas, estoque, reservas, torneios e lançamentos. Não dá para desfazer. Continuar?', confirmLabel: 'Continuar', danger: true });
          if (!ok) return;
          modal({ title: 'Confirmação final', size: 'sm', body: `<p style="margin-bottom:10px">Digite <b>APAGAR</b> para confirmar.</p><input type="text" id="wipeTxt" aria-label="Digite APAGAR" autocomplete="off">`, actions: [{ label: 'Cancelar' }, { label: 'Apagar tudo', kind: 'danger', onClick: async (close, el2) => {
            if (el2.querySelector('#wipeTxt').value.trim() !== 'APAGAR') { toast('Digite APAGAR para confirmar', 'warn'); return false; }
            toast('Apagando…'); await S.wipe(); toast('Dados apagados');
          } }] });
        }
      } catch (err) { console.error(err); toast(err?.message || 'Não foi possível concluir', 'danger'); }
    });
    root.addEventListener('change', async (e) => {
      if (e.target.id === 'tema') { await S.saveConfig({ ...S.config(), tema: e.target.value }); }
      if (e.target.id === 'csvFile' && e.target.files[0]) { const t = await e.target.files[0].text(); importarCSV(t); e.target.value = ''; }
      if (e.target.id === 'bkFile' && e.target.files[0]) { const t = await e.target.files[0].text(); restaurar(t); e.target.value = ''; }
    });
    bindMoneyInputs(root);
  },
};
