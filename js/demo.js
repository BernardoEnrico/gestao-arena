// Dados de exemplo para conhecer e testar o sistema. Todo documento criado aqui recebe demo:true,
// então "Remover dados de exemplo" apaga só o que veio daqui.
import * as S from './store.js';
import { today, addDays, addMonths, monthKey, dueDate, toISO } from './util.js';
import { planejarMensalidades, presencaId } from './rules.js';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = rng(2026);
const pick = (a) => a[Math.floor(R() * a.length)];
const between = (a, b) => a + Math.floor(R() * (b - a + 1));

const NOMES = ['Lucas', 'Pedro', 'Gabriel', 'Rafael', 'Mateus', 'Bruno', 'Thiago', 'Felipe', 'André', 'Diego', 'Vinícius', 'Gustavo', 'Leonardo', 'Caio', 'Henrique', 'Rodrigo', 'Daniel', 'Marcelo', 'Fernanda', 'Camila', 'Juliana', 'Larissa', 'Bianca', 'Letícia', 'Amanda', 'Carolina', 'Mariana', 'Beatriz', 'Patrícia', 'Aline', 'Renata', 'Paula', 'Tatiane', 'Bárbara', 'Isabela', 'Natália', 'João', 'Arthur', 'Miguel', 'Davi'];
const SOBRENOMES = ['Silva', 'Souza', 'Oliveira', 'Santos', 'Pereira', 'Costa', 'Rodrigues', 'Almeida', 'Nascimento', 'Lima', 'Araújo', 'Ferreira', 'Ribeiro', 'Carvalho', 'Gomes', 'Martins', 'Rocha', 'Barbosa', 'Moreira', 'Cardoso', 'Teixeira', 'Mendes', 'Freitas', 'Pinto'];

const tel = (i) => `3199${String(8000 + i * 7).padStart(4, '0').slice(-4)}${String(1000 + i * 13).slice(-4)}`.slice(0, 11);
const mk = (col, o) => ({ ...o, id: `demo_${col}_${o.key}`, demo: true });

export async function loadDemo(onProgress = () => {}) {
  const hoje = today();
  const ym = monthKey(hoje);
  const cfg0 = S.config();
  const docs = {};
  const add = (col, o) => { (docs[col] ||= []).push(o); return o; };

  // quadras (só se ainda não houver)
  const quadras = cfg0.quadras?.length ? cfg0.quadras : [
    { id: 'q1', nome: 'Quadra 1', modalidades: ['Futevôlei', 'Vôlei de praia'] },
    { id: 'q2', nome: 'Quadra 2', modalidades: ['Futevôlei', 'Beach tênis'] },
    { id: 'q3', nome: 'Quadra 3', modalidades: ['Beach tênis', 'Vôlei de praia'] },
  ];

  // planos
  const planos = [
    { key: 'p1', nome: '1x por semana', tipo: 'mensal', aulasSemana: 1, valor: 160, ativo: true },
    { key: 'p2', nome: '2x por semana', tipo: 'mensal', aulasSemana: 2, valor: 220, ativo: true },
    { key: 'p3', nome: '3x por semana', tipo: 'mensal', aulasSemana: 3, valor: 280, ativo: true },
    { key: 'p4', nome: 'Ilimitado', tipo: 'mensal', aulasSemana: 0, valor: 350, ativo: true },
    { key: 'p5', nome: 'Aula avulsa', tipo: 'avulsa', aulasSemana: 0, valor: 45, ativo: true },
    { key: 'p6', nome: 'Personal (1 aula)', tipo: 'personal', aulasSemana: 0, valor: 150, ativo: true },
  ].map((p) => add('planos', mk('planos', p)));
  const planosMensais = planos.slice(0, 4);

  // professores
  const profs = [
    { key: 'a', nome: 'Rafael Moura', telefone: '31990010001', pagamento: { tipo: 'porAula', valor: 70 }, ativo: true },
    { key: 'b', nome: 'Marcos Tavares', telefone: '31990010002', pagamento: { tipo: 'porAula', valor: 65 }, ativo: true },
    { key: 'c', nome: 'Juliana Prado', telefone: '31990010003', pagamento: { tipo: 'percentual', valor: 30 }, ativo: true },
  ].map((p) => add('professores', mk('professores', p)));

  // turmas
  const T = (key, nome, nivel, prof, quadraId, dias, inicio, fim, extra = {}) => add('turmas', mk('turmas', { key, nome, modalidade: 'Futevôlei', nivel, professorId: prof.id, quadraId, dias, inicio, fim, capacidade: 6, minimo: 2, ativa: true, ...extra }));
  const turmas = [
    T('t1', 'Seg/Qua 07h Manhã', 'Iniciante', profs[0], 'q1', [1, 3], '07:00', '08:00'),
    T('t2', 'Seg/Qua 18h Iniciante', 'Iniciante', profs[0], 'q1', [1, 3], '18:00', '19:00'),
    T('t3', 'Seg/Qua 19h Intermediário', 'Intermediário', profs[0], 'q1', [1, 3], '19:00', '20:00'),
    T('t4', 'Ter/Qui 18h Iniciante', 'Iniciante', profs[1], 'q2', [2, 4], '18:00', '19:00'),
    T('t5', 'Ter/Qui 19h Avançado', 'Avançado', profs[1], 'q2', [2, 4], '19:00', '20:00'),
    T('t6', 'Sex 18h Feminina', 'Iniciante', profs[2], 'q1', [5], '18:00', '19:00', { nome: 'Sex 18h Feminina' }),
    T('t7', 'Sáb 09h Misto', 'Intermediário', profs[2], 'q1', [6], '09:00', '10:00'),
    T('t8', 'Sáb 10h Infantil', 'Estreante', profs[1], 'q2', [6], '10:00', '11:00', { capacidade: 8 }),
  ];

  // alunos
  const alunos = [];
  const usados = new Set();
  const N = 46;
  for (let i = 0; i < N; i++) {
    let nome;
    do { nome = `${pick(NOMES)} ${pick(SOBRENOMES)} ${pick(SOBRENOMES)}`; } while (usados.has(nome));
    usados.add(nome);
    const infantil = i >= 34 && i < 39;
    const status = i < 33 ? 'ativo' : infantil ? 'ativo' : i < 42 ? (i < 40 ? 'experimental' : 'trancado') : 'cancelado';
    const plano = planosMensais[between(0, 3)];
    const turmaPrinc = infantil ? turmas[7] : pick(turmas.slice(0, 7));
    const turmaIds = [turmaPrinc.id];
    if (!infantil && plano.aulasSemana >= 3 && R() > 0.4) turmaIds.push(pick(turmas.slice(0, 7).filter((t) => t.id !== turmaPrinc.id)).id);
    const meses = between(1, 14);
    let matriculaEm = addDays(hoje, -meses * 30 - between(0, 20));
    if (i % 11 === 0 && status === 'ativo') matriculaEm = addDays(hoje, -between(2, 12)); // matrículas recentes (pró-rata)
    const nasc = infantil ? `${between(2012, 2015)}-0${between(1, 9)}-1${between(0, 9)}` : `${between(1978, 2005)}-0${between(1, 9)}-${String(between(10, 28))}`;
    const atest = i % 7 === 0 ? undefined : i % 7 === 1 ? addDays(hoje, -between(5, 40)) : i % 7 === 2 ? addDays(hoje, between(3, 25)) : addDays(hoje, between(60, 300));
    const a = add('alunos', mk('alunos', {
      key: `a${i}`, nome, nascimento: nasc, telefone: tel(i), email: `${nome.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')}${i}@exemplo.com`,
      status, planoId: plano.id, diaVencimento: pick([5, 10, 10, 10, 15]), turmaIds: status === 'cancelado' ? [] : turmaIds,
      nivel: turmaPrinc.nivel, matriculaEm, origem: pick(['Indicação', 'Instagram', 'Passou na frente', 'Wellhub', 'Evento']),
      tamanhoCamisa: pick(['P', 'M', 'M', 'G', 'G', 'GG']), tamanhoShort: pick(['P', 'M', 'G']),
      saude: { atestadoValidade: atest, parq: true, contatoEmergencia: { nome: 'Contato ' + (i + 1), telefone: tel(i + 100) } },
      termoAssinadoEm: addDays(matriculaEm, 0), lgpdConsentimentoEm: addDays(matriculaEm, 0), usoImagem: i % 3 !== 0,
      responsavel: infantil ? { nome: `${pick(NOMES)} ${nome.split(' ').slice(-1)[0]}`, telefone: tel(i + 200), parentesco: 'Mãe', cpf: '' } : undefined,
      ...(status === 'cancelado' ? { canceladoEm: addDays(hoje, -between(5, 80)), motivoCancelamento: pick(['Mudou de cidade', 'Falta de tempo', 'Lesão', 'Financeiro']) } : {}),
      ...(status === 'trancado' ? { trancadoDesde: addDays(hoje, -10), trancadoAte: addDays(hoje, 20) } : {}),
      observacoes: i === 3 ? 'Prefere treinar na lateral esquerda.' : '',
    }));
    alunos.push(a);
  }
  const ativos = alunos.filter((a) => a.status === 'ativo');

  // mensalidades: 3 meses para trás + atual
  const mensalidades = [];
  for (let k = -3; k <= 0; k++) {
    const m = addMonths(ym, k);
    // para meses passados, considera todo aluno ativo/trancado hoje que já tinha matrícula
    const base = alunos.filter((a) => a.status !== 'cancelado' && a.status !== 'experimental').map((a) => ({ ...a, status: 'ativo', trancadoDesde: undefined }));
    const { novas } = planejarMensalidades(m, { alunos: base, planos, mensalidades: [], cfg: { ...S.config(), primeiroMes: 'proporcional' } });
    novas.forEach((n, idx) => {
      const doc = { ...n, key: `${n.alunoId}_${m}`, demo: true, id: `demo_mensalidades_${n.alunoId}_${m}` };
      const atrasado = k === -1 && idx % 13 === 5; // algumas do mês passado ficam em aberto
      const muitoAtrasado = k === -2 && idx === 2 || k === -1 && idx === 2; // um aluno com 2 meses em aberto
      const pagoTarde = idx % 6 === 4;
      if (k < 0 && !atrasado && !muitoAtrasado) {
        doc.status = 'paga';
        doc.pagoEm = addDays(doc.vencimento, pagoTarde ? between(1, 6) : -between(0, 3));
        doc.forma = pick(['pix', 'pix', 'pix', 'cartao', 'dinheiro']);
        doc.descontoAplicado = 0; doc.multaPaga = 0; doc.jurosPagos = 0; doc.valorPago = doc.valorBase;
      } else if (k === 0) {
        if (doc.vencimento <= hoje && idx % 4 !== 0) {
          doc.status = 'paga'; doc.pagoEm = addDays(doc.vencimento, -between(0, 2)); doc.forma = pick(['pix', 'pix', 'cartao']);
          doc.descontoAplicado = 0; doc.multaPaga = 0; doc.jurosPagos = 0; doc.valorPago = doc.valorBase;
        }
      }
      mensalidades.push(add('mensalidades', doc));
    });
  }

  // produtos
  const prods = [
    { key: 'camisa', nome: 'Camisa oficial', tipo: 'camisa', cor: 'Verde', grade: 'adulto', preco: 89.9, custo: 41, minimo: 3 },
    { key: 'regata', nome: 'Regata de treino', tipo: 'regata', cor: 'Preta', grade: 'adulto', preco: 79.9, custo: 36, minimo: 3 },
    { key: 'short', nome: 'Short de areia', tipo: 'short', cor: 'Preto', grade: 'adulto', preco: 69.9, custo: 30, minimo: 3 },
    { key: 'camisaInf', nome: 'Camisa infantil', tipo: 'camisa', cor: 'Verde', grade: 'infantil', preco: 69.9, custo: 31, minimo: 2 },
    { key: 'bone', nome: 'Boné', tipo: 'bone', cor: 'Verde', grade: 'unico', preco: 59.9, custo: 24, minimo: 2 },
  ].map((p) => add('produtos', mk('produtos', { ...p, ativo: true })));
  const prodKit = add('produtos', mk('produtos', { key: 'kit', nome: 'Kit matrícula (camisa + short)', tipo: 'kit', grade: 'adulto', preco: 149.9, custo: 71, componentes: [{ produtoId: prods[0].id, qtd: 1 }, { produtoId: prods[2].id, qtd: 1 }], ativo: true }));
  const TAM = { adulto: ['P', 'M', 'G', 'GG'], infantil: ['6', '8', '10', '12'], unico: ['Único'] };
  let mi = 0;
  const mov = (produtoId, tamanho, qtd, tipo, data, extra = {}) => add('movimentos', mk('movimentos', { key: `m${mi++}`, produtoId, tamanho, qtd, tipo, data, ...extra }));
  for (const p of prods) for (const t of TAM[p.grade]) mov(p.id, t, between(6, 12), 'entrada', addDays(hoje, -70), { obs: 'Compra inicial', custoUnit: p.custo });

  // pedidos de uniforme
  let pi = 0;
  const pedidos = [];
  const entregar = (p) => { for (const it of p.itens) mov(it.produtoId, it.tamanho, -it.qtd, 'entrega', p.entregueEm, { ref: p.id }); };
  [...ativos.slice(0, 24), ...ativos.slice(-4)].forEach((a, i) => {
    if (i % 5 === 4) return; // sem uniforme
    const infantil = a.turmaIds.includes(turmas[7].id);
    const prod = infantil ? prods[3] : prodKit;
    const itens = infantil ? [{ produtoId: prods[3].id, nome: prods[3].nome, tamanho: '10', qtd: 1, preco: prods[3].preco }]
      : [{ produtoId: prods[0].id, nome: prods[0].nome, tamanho: a.tamanhoCamisa === 'PP' ? 'P' : a.tamanhoCamisa, qtd: 1, preco: prods[0].preco }, { produtoId: prods[2].id, nome: prods[2].nome, tamanho: a.tamanhoShort || 'M', qtd: 1, preco: prods[2].preco }];
    const total = itens.reduce((t, x) => t + x.preco * x.qtd, 0);
    const status = i % 9 === 8 ? 'encomendado' : i % 9 === 7 ? 'pronto' : i % 9 === 6 ? 'solicitado' : 'entregue';
    const parcelado = i % 6 === 2;
    const p = add('alunoItens', mk('alunoItens', {
      key: `p${pi++}`, alunoId: a.id, data: addDays(hoje, -between(3, 50)), itens, status,
      pagamento: { forma: parcelado ? 'parcelado' : i % 8 === 0 ? 'cortesia' : 'avista', parcelas: parcelado ? 3 : 1, valorTotal: i % 8 === 0 ? 0 : Math.round(total * 100) / 100 },
      previsaoEntrega: status === 'encomendado' ? addDays(hoje, 9) : undefined,
      entregueEm: status === 'entregue' ? addDays(hoje, -between(1, 30)) : undefined,
    }));
    pedidos.push(p);
    if (status === 'entregue') entregar(p);
    if (parcelado) {
      for (let n = 1; n <= 3; n++) {
        const mes = addMonths(ym, n - 2);
        const venc = dueDate(mes, a.diaVencimento);
        add('mensalidades', { id: `demo_mensalidades_uni_${p.id}_${n}`, demo: true, alunoId: a.id, tipo: 'uniforme', competencia: mes, vencimento: venc, valorBase: Math.round((total / 3) * 100) / 100, descontoPontualidade: 0, descricao: `Uniforme (parcela ${n}/3)`, status: n === 1 ? 'paga' : 'aberta', refId: p.id, ...(n === 1 ? { pagoEm: addDays(venc, -1), forma: 'pix', valorPago: Math.round((total / 3) * 100) / 100, descontoAplicado: 0, multaPaga: 0, jurosPagos: 0 } : {}) });
      }
    }
  });
  // pagamento à vista de uniformes já entregues: cobrança paga
  pedidos.forEach((p) => {
    if (p.pagamento.forma === 'avista' && p.pagamento.valorTotal > 0) {
      add('mensalidades', { id: `demo_mensalidades_uni_${p.id}`, demo: true, alunoId: p.alunoId, tipo: 'uniforme', competencia: monthKey(p.data), vencimento: p.data, valorBase: p.pagamento.valorTotal, descontoPontualidade: 0, descricao: 'Uniforme à vista', status: 'paga', refId: p.id, pagoEm: p.data, forma: 'pix', valorPago: p.pagamento.valorTotal, descontoAplicado: 0, multaPaga: 0, jurosPagos: 0 });
    }
  });

  // presenças das últimas 3 semanas
  for (let d = -21; d <= 0; d++) {
    const data = addDays(hoje, d);
    const w = new Date(data + 'T12:00:00').getDay();
    for (const t of turmas) {
      if (!t.dias.includes(w)) continue;
      const membros = alunos.filter((a) => a.turmaIds.includes(t.id) && a.status === 'ativo');
      const chuva = d === -9 && t.quadraId === 'q1' && t.inicio >= '18:00';
      const presentes = chuva ? [] : membros.filter(() => R() > 0.22).map((a) => a.id);
      add('presencas', { id: presencaId(t.id, data), demo: true, turmaId: t.id, data, professorId: t.professorId, status: chuva ? 'cancelada-chuva' : 'realizada', presentes, faltas: chuva ? [] : membros.filter((a) => !presentes.includes(a.id)).map((a) => ({ alunoId: a.id, justificada: R() > 0.7 })), reposicoes: [] });
    }
  }

  // reservas de quadra
  const sem = [0, 1, 2, 3, 4].map((i) => addDays(hoje, i));
  const rv = (key, o) => add('reservas', mk('reservas', { key, status: 'confirmada', ...o }));
  rv('r1', { quadraId: 'q3', tipo: 'avulsa', data: sem[0], inicio: '19:00', fim: '20:00', modalidade: 'Beach tênis', cliente: { nome: 'Carlos Menezes', telefone: '31990020001' }, valor: 120, pago: true, forma: 'pix' });
  rv('r2', { quadraId: 'q3', tipo: 'avulsa', data: sem[1], inicio: '20:00', fim: '21:00', modalidade: 'Beach tênis', cliente: { nome: 'Ana e Paula', telefone: '31990020002' }, valor: 120, pago: false });
  rv('r3', { quadraId: 'q2', tipo: 'avulsa', data: sem[2], inicio: '16:00', fim: '17:30', modalidade: 'Futevôlei', cliente: { nome: 'Galera do Zé', telefone: '31990020003' }, valor: 135, pago: true, forma: 'dinheiro' });
  rv('r4', { quadraId: 'q3', tipo: 'mensalista', diaSemana: 2, inicio: '21:00', fim: '22:00', inicioSerie: addDays(hoje, -60), modalidade: 'Beach tênis', cliente: { nome: 'Turma do Henrique', telefone: '31990020004' }, valor: 480, valorMensal: 480 });
  rv('r5', { quadraId: 'q1', tipo: 'mensalista', diaSemana: 4, inicio: '21:00', fim: '22:00', inicioSerie: addDays(hoje, -120), modalidade: 'Futevôlei', cliente: { nome: 'Pelada da Sexta', telefone: '31990020005' }, valor: 480, valorMensal: 480 });
  rv('r6', { quadraId: 'q2', tipo: 'bloqueio', data: sem[3], inicio: '08:00', fim: '12:00', motivo: 'Manutenção da areia' });

  // aulas experimentais / leads
  const exps = [['Tiago Brandão', 'agendada', 1], ['Fábio Lemos', 'agendada', 2], ['Sofia Andrade', 'compareceu', -2], ['Gil Ramos', 'matriculou', -9], ['Nina Duarte', 'faltou', -4], ['Otávio Reis', 'perdido', -12], ['Helena Cruz', 'matriculou', -15], ['Ícaro Pires', 'compareceu', -1]];
  exps.forEach(([nome, status, off], i) => add('aulasExperimentais', mk('aulasExperimentais', { key: `e${i}`, nome, telefone: tel(300 + i), data: addDays(hoje, off), horario: '18:00', turmaId: turmas[1].id, status, origem: pick(['Instagram', 'Indicação', 'Passou na frente']), obs: '' })));
  add('listaEspera', mk('listaEspera', { key: 'w1', turmaId: turmas[2].id, nome: 'Rui Campos', telefone: tel(400), status: 'aguardando' }));

  // torneio
  const torneio = add('torneios', mk('torneios', { key: 'tor1', nome: 'Open de Verão de Futevôlei', data: addDays(hoje, 21), local: 'Quadras 1 e 2', taxaPorDupla: 120, status: 'inscricoes', premiacao: 'Troféus para 1º ao 3º lugar', categorias: [{ id: 'c1', nome: 'Estreante', limite: 12 }, { id: 'c2', nome: 'Intermediário', limite: 12 }, { id: 'c3', nome: 'Avançado', limite: 8 }] }));
  for (let i = 0; i < 8; i++) {
    const a1 = alunos[i], a2 = alunos[i + 8];
    add('inscricoes', mk('inscricoes', { key: `i${i}`, torneioId: torneio.id, categoriaId: ['c1', 'c2', 'c2', 'c3'][i % 4], atleta1: { nome: a1.nome, telefone: a1.telefone, alunoId: a1.id }, atleta2: { nome: a2.nome, telefone: a2.telefone, alunoId: a2.id }, valor: 120, pago: i % 3 !== 0, pagoEm: i % 3 !== 0 ? addDays(hoje, -i) : undefined, forma: 'pix', status: 'inscrita' }));
  }

  // lançamentos (despesas e outras receitas)
  let li = 0;
  const lanc = (o) => add('lancamentos', mk('lancamentos', { key: `l${li++}`, ...o }));
  for (let k = -3; k <= 0; k++) {
    const m = addMonths(ym, k);
    const d = (dia) => dueDate(m, dia);
    const pago = (dia) => (d(dia) <= hoje ? { status: 'pago', pagoEm: d(dia) } : { status: 'previsto' });
    lanc({ tipo: 'despesa', categoria: 'Aluguel do terreno', descricao: 'Aluguel do terreno', valor: 2800, vencimento: d(5), forma: 'transferencia', fornecedor: 'Imobiliária', ...pago(5) });
    lanc({ tipo: 'despesa', categoria: 'Energia e iluminação', descricao: 'Conta de energia', valor: between(380, 520), vencimento: d(12), forma: 'boleto', fornecedor: 'Cemig', ...pago(12) });
    lanc({ tipo: 'despesa', categoria: 'Areia e manutenção da quadra', descricao: 'Reposição de areia', valor: k === -2 ? 1400 : 350, vencimento: d(18), forma: 'pix', ...pago(18) });
    lanc({ tipo: 'despesa', categoria: 'Marketing', descricao: 'Impulsionamento Instagram', valor: 200, vencimento: d(8), forma: 'cartao', ...pago(8) });
    lanc({ tipo: 'receita', origem: 'quadra', categoria: 'Aluguel de quadra', descricao: 'Mensalistas de quadra', valor: 960, vencimento: d(7), forma: 'pix', ...pago(7) });
  }
  lanc({ tipo: 'despesa', categoria: 'Rede e bolas', descricao: 'Rede nova e 2 bolas', valor: 890, vencimento: addDays(hoje, -6), pagoEm: addDays(hoje, -6), status: 'pago', forma: 'cartao' });

  // grava tudo
  const cols = Object.keys(docs);
  const total = cols.reduce((t, c) => t + docs[c].length, 0);
  let done = 0;
  const cfg = { ...cfg0, quadras, onboarded: true, pix: cfg0.pix || 'pix@minhaarena.com.br', arena: cfg0.onboarded ? cfg0.arena : 'Arena Exemplo', demoQuadras: !cfg0.quadras?.length };
  await S.saveConfig(cfg);
  for (const c of cols) {
    await S.saveMany(c, docs[c].map(({ key, ...rest }) => rest), (i) => onProgress(Math.min(total, done + i), total));
    done += docs[c].length;
  }
  return total;
}

export async function removeDemo(onProgress = () => {}) {
  const jobs = [];
  for (const c of S.COLS) if (c !== 'config') for (const d of S.all(c)) if (d.demo) jobs.push([c, d.id]);
  let i = 0;
  for (const [c, id] of jobs) { await S.remove(c, id); onProgress(++i, jobs.length); if (i % 20 === 0) await new Promise((r) => setTimeout(r, 200)); }
  const cfg = S.config();
  if (cfg.demoQuadras) await S.saveConfig({ ...cfg, quadras: [], demoQuadras: false });
  return jobs.length;
}
export const temDemo = () => S.COLS.some((c) => c !== 'config' && S.all(c).some((d) => d.demo));
