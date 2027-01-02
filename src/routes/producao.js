// Produção: quadro estilo Trello (um cartão por peça), insumos e impressoras — painel → Produção
import { db, lerJson, dataHoraLocal, hojeSP, atualizarStatusPedido, STATUS_REVENDA, gradeDoProduto, usaGrade, gravarGrade, chaveGrade } from '../db.js';
import { sendJson, readJson, HttpError, limpar, exigir, reais, slugify } from '../http.js';
import { exigirAdmin, exigirUsuario } from '../auth.js';
import { eventos, emitir } from '../eventos.js';

// "prioridade" (Linha de produção): peças já vendidas (encomenda do PDV, pedido pago, revenda, venda do Mercado Livre sem estoque) — imprimir primeiro
export const COLUNAS_PRODUCAO = { prioridade: '🔥 Linha de produção', imprimindo: 'Imprimindo', acabamento: 'Acabamento', pronto: 'Pronto' };
export const TIPOS_INSUMO = { filamento: 'Filamento', argola: 'Argola', nfc: 'Tag NFC', saco: 'Saco / sacola', embalagem: 'Embalagem', cartao: 'Cartão / impresso', outro: 'Outro' };
export const NA_VENDA = { 0: 'Não aparece na venda', 1: 'Escolher na venda', 2: 'Vai em toda venda' };
export const UNIDADES = { g: 'gramas', un: 'unidades', m: 'metros' };

function transacao(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const buscar = (tabela, id, nome) => {
  const r = db.prepare(`SELECT * FROM ${tabela} WHERE id = ?`).get(Number(id));
  if (!r) throw new HttpError(404, `${nome} não encontrado(a).`);
  return r;
};
/** Foto pequena de cada cartão, do cadastro do produto: pelo item do pedido (quando veio de uma venda) ou pelo nome da peça. */
function colocarImagens(cartoes) {
  const capa = (json) => { const f = lerJson(json)[0]; return f ? `/uploads/${f}` : ''; };
  const produtos = db.prepare('SELECT id, nome, imagens FROM produtos').all();
  const porId = new Map(produtos.map((x) => [x.id, capa(x.imagens)]));
  const porNome = new Map(produtos.map((x) => [x.nome.trim().toLowerCase(), capa(x.imagens)]));
  const pedidos = new Map();
  for (const c of cartoes) {
    let img = '';
    if (c.pedido_codigo && c.pedido_item !== null && c.pedido_item !== undefined) {
      if (!pedidos.has(c.pedido_codigo)) pedidos.set(c.pedido_codigo, lerJson(db.prepare('SELECT itens FROM pedidos WHERE codigo = ?').get(c.pedido_codigo)?.itens));
      const item = pedidos.get(c.pedido_codigo)[c.pedido_item];
      if (item) img = porId.get(Number(item.produto_id)) || item.imagem || '';
    }
    if (!img) img = porNome.get(String(c.titulo).replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase()) || porNome.get(String(c.titulo).trim().toLowerCase()) || '';
    c.imagem = img;
  }
}

/**
 * Todos os cartões. Na Linha de produção a ordem é: primeiro os que têm número de prioridade (1, 2, 3…), depois os outros
 * por ordem de chegada (a encomenda mais antiga primeiro). `ordem` é a posição final (1º, 2º…).
 */
function cartoesDoQuadro() {
  const todos = db.prepare('SELECT * FROM producao_cartoes ORDER BY coluna, posicao, id').all().map((c) => cartaoSaida(c));
  colocarImagens(todos);
  const fila = ordenarFila(todos.filter((c) => c.coluna === 'prioridade'));
  return [...todos.filter((c) => c.coluna !== 'prioridade' && COLUNAS_PRODUCAO[c.coluna]), ...fila];
}

/** Ordena a Linha de produção (número de prioridade, depois chegada) e marca a posição em `ordem`. */
function ordenarFila(fila) {
  // 1º o número de prioridade; depois as peças vendidas (por ordem de chegada); as vindas das Ideias de Impressão ficam sempre por último
  fila.sort((a, b) => (a.prioridade_ordem ?? Infinity) - (b.prioridade_ordem ?? Infinity) || (a.pedido_codigo ? 0 : 1) - (b.pedido_codigo ? 0 : 1) || String(a.criado_em).localeCompare(String(b.criado_em)) || a.id - b.id);
  fila.forEach((c, i) => { c.ordem = i + 1; });
  return fila;
}

/** Posição de cada cartão na Linha de produção: Map id → { ordem, prioridade_ordem }. */
export function posicoesDaFila() {
  const fila = ordenarFila(db.prepare("SELECT id, prioridade_ordem, pedido_codigo, criado_em FROM producao_cartoes WHERE coluna = 'prioridade'").all());
  return new Map(fila.map((c) => [c.id, { ordem: c.ordem, prioridade: c.prioridade_ordem }]));
}

const cartaoSaida = (c) => ({ ...c, insumos: lerJson(c.insumos), filamentos: lerJson(c.filamentos), ams: Boolean(c.ams) });
const centavosOuNulo = (v, rotulo) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const c = reais(v);
  exigir(Number.isFinite(c) && c >= 0, `${rotulo} inválido.`);
  return c;
};
const proximaPosicao = (coluna) => (db.prepare('SELECT MAX(posicao) m FROM producao_cartoes WHERE coluna = ?').get(coluna).m ?? -1) + 1;

// ---------- Estoque de insumos: sai quando a peça chega em "Pronto", volta se ela sair de lá ----------
function movimentarInsumos(lista, sinal) {
  for (const i of lista) db.prepare('UPDATE insumos SET estoque = estoque + ? WHERE id = ?').run(sinal * i.quantidade, i.insumo_id);
}

/**
 * O que a peça gasta: outros insumos (argola, NFC…: por peça × quantidade; os antigos, sem `por_peca`, são o total
 * do cartão) + as gramas de cada filamento do estoque × quantidade.
 */
function consumo(c) {
  const total = new Map();
  const somar = (id, q) => total.set(id, (total.get(id) || 0) + q);
  for (const i of lerJson(c.insumos)) somar(i.insumo_id, i.por_peca ? i.quantidade * c.quantidade : i.quantidade);
  for (const f of lerJson(c.filamentos)) if (f.insumo_id && f.gramas) somar(f.insumo_id, f.gramas * c.quantidade);
  return [...total].map(([insumo_id, quantidade]) => ({ insumo_id, quantidade }));
}

/** Custo em centavos de uma lista [{insumo_id, quantidade}] pelo custo atual (filamento: R$/kg). Sem custo cadastrado conta 0. */
function custoDoConsumo(lista) {
  let total = 0;
  for (const { insumo_id, quantidade } of lista) {
    const i = db.prepare('SELECT custo_cents, unidade FROM insumos WHERE id = ?').get(insumo_id);
    if (i?.custo_cents != null) total += i.custo_cents * quantidade / (i.unidade === 'g' ? 1000 : 1);
  }
  return Math.round(total);
}

/**
 * Acerta o cartão entre a versão antiga e a nova (null = não existe). Chamar dentro de transacao().
 * - Imprimindo: guarda a hora em que entrou (para mostrar quanto falta).
 * - Pronto: tira os insumos do estoque e guarda quando ficou pronto e o custo do material naquele momento.
 */
function acertarCartao(antigo, novo) {
  if (antigo?.insumos_baixados) movimentarInsumos(consumo(antigo), +1);
  // Saiu de Pronto (ou o cartão foi apagado): as peças que tinham entrado no estoque saem de novo
  if (antigo?.estoque_somado > 0 && (!novo || novo.coluna !== 'pronto')) {
    const prod = db.prepare('SELECT id, estoque, estoque_grade FROM produtos WHERE id = ?').get(antigo.destino_produto_id);
    if (prod && usaGrade(prod) && antigo.destino_chave) {
      const g = gradeDoProduto(prod);
      g[antigo.destino_chave] = Math.max((Number(g[antigo.destino_chave]) || 0) - antigo.estoque_somado, 0);
      gravarGrade(prod.id, g);
    } else if (prod && prod.estoque !== null) db.prepare('UPDATE produtos SET estoque = ? WHERE id = ?').run(Math.max(prod.estoque - antigo.estoque_somado, 0), prod.id);
    if (novo) db.prepare("UPDATE producao_cartoes SET estoque_somado = 0, destino = '', destino_produto_id = NULL, destino_chave = '' WHERE id = ?").run(novo.id);
  }
  if (!novo) return;
  if (novo.coluna !== 'imprimindo') db.prepare('UPDATE producao_cartoes SET imprimindo_desde = NULL WHERE id = ?').run(novo.id);
  else if (antigo?.coluna !== 'imprimindo') db.prepare("UPDATE producao_cartoes SET imprimindo_desde = datetime('now','localtime') WHERE id = ?").run(novo.id);
  if (novo.coluna !== 'pronto') {
    db.prepare('UPDATE producao_cartoes SET insumos_baixados = 0, concluido_em = NULL, custo_cents = NULL WHERE id = ?').run(novo.id);
    return;
  }
  const gasto = consumo(novo);
  movimentarInsumos(gasto, -1);
  db.prepare('UPDATE producao_cartoes SET insumos_baixados = 1, custo_cents = ? WHERE id = ?').run(custoDoConsumo(gasto), novo.id);
  if (antigo?.coluna !== 'pronto') db.prepare("UPDATE producao_cartoes SET concluido_em = datetime('now','localtime') WHERE id = ?").run(novo.id);
}

function dadosCartao(b, atual = {}) {
  const titulo = limpar(b.titulo ?? atual.titulo, 255);
  exigir(titulo, 'Informe o nome da peça.');
  const coluna = b.coluna ?? atual.coluna ?? 'prioridade';
  exigir(COLUNAS_PRODUCAO[coluna], 'Coluna inválida.');
  const quantidade = Math.floor(Number(b.quantidade ?? atual.quantidade ?? 1));
  exigir(quantidade >= 1 && quantidade <= 10000, 'Quantidade inválida.');
  const impressora = b.impressora_id === undefined ? atual.impressora_id ?? null : (b.impressora_id ? Number(b.impressora_id) : null);
  if (impressora) buscar('impressoras', impressora, 'Impressora');
  const link = limpar(b.link ?? atual.link, 600);
  exigir(!link || /^https?:\/\//i.test(link), 'O link precisa começar com http:// ou https://.');
  const insumos = b.insumos === undefined ? lerJson(atual.insumos) : (Array.isArray(b.insumos) ? b.insumos : [])
    .map((i) => ({ insumo_id: Number(i.insumo_id), quantidade: Math.floor(Number(i.quantidade)), ...(i.por_peca === false ? {} : { por_peca: true }) }))
    .filter((i) => i.insumo_id && i.quantidade > 0);
  for (const i of insumos) buscar('insumos', i.insumo_id, 'Insumo');
  exigir(new Set(insumos.map((i) => i.insumo_id)).size === insumos.length, 'O mesmo insumo aparece duas vezes na peça.');
  // Filamentos (uma cor cada; com AMS podem ser vários): gramas POR PEÇA; ligado a um insumo, sai do estoque
  const filamentos = b.filamentos === undefined ? lerJson(atual.filamentos) : (Array.isArray(b.filamentos) ? b.filamentos : [])
    .map((f) => ({ cor: limpar(f?.cor, 60), gramas: Math.round(Number(String(f?.gramas ?? '').replace(',', '.')) || 0), insumo_id: Number(f?.insumo_id) || null }))
    .filter((f) => f.cor || f.gramas || f.insumo_id);
  exigir(filamentos.length <= 16, 'No máximo 16 filamentos por peça.');
  for (const f of filamentos) {
    exigir(f.gramas >= 0 && f.gramas <= 100_000, 'Gramas de filamento inválidas.');
    if (f.insumo_id) { const ins = buscar('insumos', f.insumo_id, 'Filamento'); f.cor ||= ins.cor || ins.nome; }
  }
  const ams = b.ams === undefined ? Boolean(atual.ams) : Boolean(b.ams);
  const tempo = b.tempo_min === undefined ? atual.tempo_min ?? null : (b.tempo_min === '' || b.tempo_min === null ? null : Math.round(Number(b.tempo_min)));
  exigir(tempo === null || (Number.isFinite(tempo) && tempo >= 0 && tempo <= 100_000), 'Tempo de impressão inválido.');
  // Linha de produção: número de prioridade (1 = primeiro). Vazio = segue a ordem de chegada da encomenda
  const ordem = b.prioridade_ordem === undefined ? atual.prioridade_ordem ?? null : (b.prioridade_ordem === '' || b.prioridade_ordem === null ? null : Math.floor(Number(b.prioridade_ordem)));
  exigir(ordem === null || (Number.isFinite(ordem) && ordem >= 1 && ordem <= 9999), 'A prioridade precisa ser um número de 1 a 9999.');
  return {
    titulo, coluna, quantidade, impressora_id: impressora, link, prioridade_ordem: coluna === 'prioridade' ? ordem : null,
    insumos: JSON.stringify(insumos), filamentos: JSON.stringify(filamentos), ams: ams ? 1 : 0, tempo_min: tempo,
    categoria: limpar(b.categoria ?? atual.categoria, 120),
    cor: filamentos.some((f) => f.cor) ? filamentos.map((f) => f.cor).filter(Boolean).join(' e ').slice(0, 120) : limpar(b.cor ?? atual.cor, 120),
    observacoes: limpar(b.observacoes ?? atual.observacoes, 3000),
    pedido_codigo: limpar(b.pedido_codigo ?? atual.pedido_codigo, 40).toUpperCase(),
    pedido_item: atual.pedido_item ?? null, // ligação com o item do pedido (definida ao enviar para a produção)
    repasse_cents: b.repasse === undefined ? atual.repasse_cents ?? null : centavosOuNulo(b.repasse, 'Valor de repasse'),
    revenda_cents: b.revenda === undefined ? atual.revenda_cents ?? null : centavosOuNulo(b.revenda, 'Valor de revenda'),
  };
}

const CAMPOS_CARTAO = ['titulo', 'coluna', 'categoria', 'link', 'quantidade', 'cor', 'impressora_id', 'observacoes', 'repasse_cents', 'revenda_cents',
  'pedido_codigo', 'pedido_item', 'insumos', 'filamentos', 'ams', 'tempo_min', 'prioridade_ordem'];
const PADRAO_CARTAO = { link: '', cor: '', impressora_id: null, observacoes: '', repasse_cents: null, revenda_cents: null, pedido_codigo: '',
  insumos: '[]', filamentos: '[]', ams: 0, tempo_min: null, prioridade_ordem: null, categoria: '', quantidade: 1, pedido_item: null };

/**
 * Um cartão na fila de PRIORIDADE por item já vendido (pedido da loja/PDV, encomenda de revenda, Mercado Livre). Chamar dentro de transação.
 * origem: texto da categoria, ex.: "Pedido — Ana" ou "Revenda — Kelly".
 */
export function enviarParaProducao(codigo, origem, itens) {
  for (const i of itens) novoCartao({
    link: db.prepare('SELECT makerworld_url FROM produtos WHERE id = ?').get(Number(i.produto_id))?.makerworld_url || '', // modelo para imprimir
    pedido_item: Number.isInteger(i.indice) ? i.indice : null,
    titulo: `${i.nome}${i.variacao ? ` (${i.variacao})` : ''}`.slice(0, 255), coluna: 'prioridade', quantidade: i.quantidade, cor: i.cor || '',
    categoria: origem.slice(0, 120), pedido_codigo: codigo,
    observacoes: [i.personalizacao && `Personalização: ${i.personalizacao}`].filter(Boolean).join('\n'),
  });
}

/**
 * Todas as peças de um pedido "Em produção" chegaram em Pronto: o pedido vira "Pronto para retirada"
 * (o cliente recebe o aviso por e-mail, se tiver). Chamar DEPOIS da transação do quadro.
 */
function conferirPedidosProntos(codigos) {
  for (const codigo of new Set(codigos.filter(Boolean))) {
    const faltam = db.prepare("SELECT COUNT(*) n FROM producao_cartoes WHERE pedido_codigo = ? AND coluna != 'pronto'").get(codigo).n;
    const pedido = db.prepare("SELECT * FROM pedidos WHERE codigo = ? AND status = 'em_producao'").get(codigo);
    if (!faltam && pedido) atualizarStatusPedido(pedido, 'pronto_retirada', 'Peças prontas na produção');
  }
}

// Venda no Mercado Livre sem peça pronta: entra na fila de prioridade (cada venda do ML só uma vez)
eventos.on('ml:producao', ({ pedidoMl, itens }) => {
  const codigo = `ML-${pedidoMl}`.slice(0, 40);
  if (db.prepare('SELECT 1 FROM producao_cartoes WHERE pedido_codigo = ?').get(codigo)) return;
  transacao(() => enviarParaProducao(codigo, 'Mercado Livre', itens));
  console.log(`Mercado Livre: venda ${pedidoMl} sem estoque → ${itens.length} peça(s) na fila de prioridade.`);
});

// Pedido cancelado: avisa nos cartões que ainda não ficaram prontos (não apaga nada)
eventos.on('pedido:status', ({ pedido }) => {
  if (pedido.status !== 'cancelado') return;
  for (const c of db.prepare("SELECT id, observacoes FROM producao_cartoes WHERE pedido_codigo = ? AND coluna != 'pronto'").all(pedido.codigo)) {
    if (!String(c.observacoes).startsWith('⚠️ PEDIDO CANCELADO')) {
      db.prepare('UPDATE producao_cartoes SET observacoes = ? WHERE id = ?').run(`⚠️ PEDIDO CANCELADO\n${c.observacoes || ''}`.slice(0, 3000), c.id);
    }
  }
});

/** historico: peça que já estava feita antes do sistema (importação) — não entra no relatório de produção. */
function novoCartao(dados, { historico = false } = {}) {
  const d = { ...PADRAO_CARTAO, ...dados };
  const info = db.prepare(`INSERT INTO producao_cartoes (posicao, ${CAMPOS_CARTAO.join(', ')}) VALUES (?, ${CAMPOS_CARTAO.map(() => '?').join(', ')})`)
    .run(proximaPosicao(d.coluna), ...CAMPOS_CARTAO.map((c) => d[c]));
  const id = Number(info.lastInsertRowid);
  acertarCartao(null, db.prepare('SELECT * FROM producao_cartoes WHERE id = ?').get(id));
  if (historico) db.prepare('UPDATE producao_cartoes SET concluido_em = NULL WHERE id = ?').run(id);
  return id;
}

/** Fornecedor da compra: pelo id do cadastro ou pelo nome digitado (nome novo entra no cadastro). null = sem fornecedor. */
function resolverFornecedor(b) {
  if (b.fornecedor_id) return buscar('fornecedores', b.fornecedor_id, 'Fornecedor').id;
  const nome = limpar(b.fornecedor, 120);
  if (!nome) return null;
  const f = db.prepare('SELECT id FROM fornecedores WHERE LOWER(nome) = LOWER(?)').get(nome);
  return f ? f.id : Number(db.prepare('INSERT INTO fornecedores (nome) VALUES (?)').run(nome).lastInsertRowid);
}

// ---------- Relatório vendas × produção ----------
const nomeBase = (t) => String(t || '').replace(/\s*\([^)]*\)\s*$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function relatorio(de, ate) {
  const ini = `${de} 00:00:00`;
  const fim = `${ate} 23:59:59`;
  const porPeca = new Map(); // nome normalizado → linha do comparativo
  const linha = (nome) => {
    const k = nomeBase(nome);
    if (!porPeca.has(k)) porPeca.set(k, { peca: String(nome).replace(/\s*\([^)]*\)\s*$/, ''), vendidas: 0, receita_cents: 0, produzidas: 0, custo_cents: 0, perdidas: 0, perdas_cents: 0 });
    return porPeca.get(k);
  };

  // Vendas: pedidos pagos/entregues (loja, PDV, encomendas) + encomendas de revenda entregues fora do PDV
  const vendas = { pedidos: 0, pecas: 0, receita_cents: 0, custo_kit_cents: 0, por_origem: {} };
  const somarVenda = (origem, total, itens) => {
    vendas.pedidos++; vendas.receita_cents += total;
    const o = (vendas.por_origem[origem] ||= { pedidos: 0, receita_cents: 0 });
    o.pedidos++; o.receita_cents += total;
    for (const i of itens) {
      const l = linha(i.nome);
      l.vendidas += i.quantidade; l.receita_cents += i.preco_cents * i.quantidade; vendas.pecas += i.quantidade;
    }
  };
  for (const p of db.prepare("SELECT origem, total_cents, itens, custo_insumos_cents FROM pedidos WHERE status NOT IN ('aguardando_pagamento','cancelado') AND criado_em >= ? AND criado_em <= ?").all(ini, fim)) {
    vendas.custo_kit_cents += p.custo_insumos_cents || 0;
    somarVenda(p.origem === 'pdv' ? 'pdv' : p.origem === 'encomenda' ? 'encomenda' : 'loja', p.total_cents, lerJson(p.itens));
  }
  for (const r of db.prepare("SELECT total_cents, itens FROM revenda_pedidos WHERE status = 'entregue' AND pedido_codigo = '' AND atualizado_em >= ? AND atualizado_em <= ?").all(ini, fim)) {
    somarVenda('revenda', r.total_cents, lerJson(r.itens));
  }

  // Produção: peças que chegaram em Pronto no período
  const producao = { pecas: 0, gramas: 0, tempo_min: 0, custo_cents: 0, por_impressora: {} };
  const impressoras = new Map(db.prepare('SELECT id, nome FROM impressoras').all().map((i) => [i.id, i.nome]));
  const porImpressora = (id) => (producao.por_impressora[impressoras.get(id) || 'Sem impressora'] ||= { pecas: 0, tempo_min: 0, gramas: 0, perdidas: 0, perdas_cents: 0 });
  for (const c of db.prepare('SELECT * FROM producao_cartoes WHERE concluido_em >= ? AND concluido_em <= ?').all(ini, fim)) {
    const gramas = lerJson(c.filamentos).reduce((s, f) => s + (f.gramas || 0), 0) * c.quantidade;
    const tempo = (c.tempo_min || 0) * c.quantidade;
    producao.pecas += c.quantidade; producao.gramas += gramas; producao.tempo_min += tempo; producao.custo_cents += c.custo_cents || 0;
    const imp = porImpressora(c.impressora_id); imp.pecas += c.quantidade; imp.tempo_min += tempo; imp.gramas += gramas;
    const l = linha(c.titulo); l.produzidas += c.quantidade; l.custo_cents += c.custo_cents || 0;
  }

  // Perdas no período
  const perdas = { registros: 0, pecas: 0, gramas: 0, custo_cents: 0, por_motivo: {} };
  for (const p of db.prepare('SELECT * FROM producao_perdas WHERE criado_em >= ? AND criado_em <= ?').all(ini, fim)) {
    perdas.registros++; perdas.pecas += p.pecas; perdas.gramas += p.gramas; perdas.custo_cents += p.custo_cents;
    const m = (perdas.por_motivo[p.motivo || 'Sem motivo'] ||= { pecas: 0, custo_cents: 0 });
    m.pecas += p.pecas; m.custo_cents += p.custo_cents;
    const imp = porImpressora(p.impressora_id); imp.perdidas += p.pecas; imp.perdas_cents += p.custo_cents;
    const l = linha(p.titulo); l.perdidas += p.pecas; l.perdas_cents += p.custo_cents;
  }
  perdas.taxa_pct = producao.pecas + perdas.pecas ? Math.round(1000 * perdas.pecas / (producao.pecas + perdas.pecas)) / 10 : 0;

  // Compras de insumos no período
  const compras = { valor_cents: 0, itens: [] };
  compras.por_fornecedor = {};
  for (const c of db.prepare(`SELECT c.quantidade, c.valor_cents, COALESCE(f.nome, c.fornecedor) AS fornecedor, c.criado_em, i.nome, i.cor, i.unidade FROM insumo_compras c
      JOIN insumos i ON i.id = c.insumo_id LEFT JOIN fornecedores f ON f.id = c.fornecedor_id WHERE c.criado_em >= ? AND c.criado_em <= ? ORDER BY c.criado_em DESC`).all(ini, fim)) {
    compras.valor_cents += c.valor_cents; compras.itens.push(c);
    const f = (compras.por_fornecedor[c.fornecedor || 'Sem fornecedor'] ||= { compras: 0, valor_cents: 0 });
    f.compras++; f.valor_cents += c.valor_cents;
  }

  // Saldos em aberto (sinais do PDV ainda não quitados) — posição de hoje, não depende do período
  vendas.a_receber_cents = db.prepare("SELECT COALESCE(SUM(total_cents - pago_cents), 0) v FROM pedidos WHERE origem = 'pdv' AND status != 'cancelado' AND pago_cents IS NOT NULL AND pago_cents < total_cents").get().v;
  const comparativo = [...porPeca.values()].sort((a, b) => b.vendidas - a.vendidas || b.produzidas - a.produzidas || a.peca.localeCompare(b.peca));
  return { de, ate, vendas, producao, perdas, compras, comparativo };
}

// ---------- Importação da planilha "Peças para Imprimir" (Google Sheets) ----------
/** Nomes diferentes na planilha para a mesma máquina. */
const MESMA_IMPRESSORA = { moraes01: 'Moraes' };

/** CSV (RFC 4180) → linhas. */
export function lerCsv(texto) {
  const linhas = []; let linha = [], campo = '', aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ',') { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

/**
 * Colunas: Feito | AMS | <seção> | Link | Quantidade | Cor impressa | Valor Repasse - DFR | Valor Revenda - Kelly.
 * Cada seção começa com uma linha de cabeçalho (coluna D = "Link"). "Feito" com um nome curto é a impressora
 * onde a peça foi feita (vai para Pronto); textos longos ali viram observação.
 */
export function cartoesDaPlanilha(linhas) {
  let secao = '';
  const cartoes = [];
  for (const bruta of linhas) {
    const [feito, ams, nome, link, qtd, cor, repasse, revenda] = [...bruta, '', '', '', '', '', '', '', ''].map((x) => String(x).trim());
    if (link.toLowerCase() === 'link') { secao = nome.replace(/^Produtos?\s+/i, ''); continue; }
    if (!nome) continue;
    const curto = feito && feito.length <= 12;
    const junto = curto ? feito.replace(/([A-Za-zÀ-ú])\s+(\d)/, '$1$2') : '';
    const impressora = MESMA_IMPRESSORA[junto.toLowerCase()] || junto;
    const qtdNum = parseInt(qtd, 10);
    const obs = [!curto && feito, ams && `AMS: ${ams}`, qtd && String(qtdNum) !== qtd && `Quantidade: ${qtd}`, link && !/^https?:\/\//i.test(link) && link !== nome && link]
      .filter(Boolean).join('\n');
    const preco = (v) => { const c = reais(v); return v && Number.isFinite(c) ? c : null; };
    cartoes.push({
      titulo: nome.slice(0, 255), categoria: secao.slice(0, 120), link: /^https?:\/\//i.test(link) ? link.slice(0, 600) : '',
      quantidade: qtdNum > 0 ? qtdNum : 1, cor: cor.slice(0, 120), impressora, observacoes: obs.slice(0, 3000),
      repasse_cents: preco(repasse), revenda_cents: preco(revenda),
      coluna: impressora ? 'pronto' : 'fila', // 'fila' = ideia: depois da importação vira "Ideia de Impressão" (migrarIdeias)
    });
  }
  return cartoes;
}

async function baixarPlanilha(url) {
  const id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(String(url || ''))?.[1];
  exigir(id, 'Cole o link da planilha do Google (docs.google.com/spreadsheets/d/...).');
  const gid = /[#&?]gid=(\d+)/.exec(url)?.[1] || '0';
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  const tipo = res.headers.get('content-type') || '';
  if (!res.ok || !tipo.includes('text/csv')) throw new HttpError(400, 'Não consegui ler a planilha. Ela precisa estar compartilhada como "Qualquer pessoa com o link pode ver".');
  return res.text();
}

/**
 * "Ideias a imprimir" saiu do quadro: o que estava lá vira Ideia de Impressão (pré-cadastro de produto) e o cartão é arquivado;
 * peças de pedido que estavam lá vão para a Linha de produção. Roda na inicialização e depois de importar a planilha.
 */
export function migrarIdeias() {
  db.prepare("UPDATE producao_cartoes SET coluna = 'prioridade' WHERE coluna = 'fila' AND pedido_codigo != ''").run();
  const soltos = db.prepare("SELECT * FROM producao_cartoes WHERE coluna = 'fila'").all();
  for (const c of soltos) {
    db.prepare('INSERT INTO produtos (slug, nome, descricao, categoria, preco_cents, cores, makerworld_url, ativo, ideia) VALUES (?, ?, ?, ?, 0, ?, ?, 0, 1)')
      .run(`ideia-${c.id}-${Date.now().toString(36)}`, String(c.titulo).slice(0, 120), c.observacoes || '', c.categoria || '', c.cor || '', c.link || '');
    db.prepare("UPDATE producao_cartoes SET coluna = 'ideias_antigas' WHERE id = ?").run(c.id);
  }
  if (soltos.length) console.log(`Produção: ${soltos.length} cartão(ões) de "Ideias a imprimir" viraram Ideias de Impressão.`);
}

export function rotasProducao(r) {
  migrarIdeias();

  // Ideia de Impressão → Linha de produção (sempre sem prioridade, nas últimas posições)
  r.post('/api/admin/producao/ideias/:id/enviar', async (req, res, { params }) => {
    exigirUsuario(req);
    const b = await readJson(req);
    const p = db.prepare('SELECT * FROM produtos WHERE id = ? AND ideia = 1').get(Number(params.id));
    if (!p) throw new HttpError(404, 'Ideia não encontrada.');
    const quantidade = Math.floor(Number(b.quantidade) || 1);
    exigir(quantidade >= 1 && quantidade <= 10000, 'Quantidade inválida.');
    const id = novoCartao({ titulo: p.nome.slice(0, 255), coluna: 'prioridade', categoria: p.categoria || '', link: p.makerworld_url || '', quantidade, cor: limpar(b.cor, 120) });
    sendJson(res, 201, { ok: true, cartao_id: id });
  });

  r.get('/api/admin/producao', (req, res) => {
    exigirUsuario(req);
    sendJson(res, 200, {
      colunas: COLUNAS_PRODUCAO, tipos: TIPOS_INSUMO, unidades: UNIDADES, na_venda: NA_VENDA,
      agora: dataHoraLocal(), // relógio do servidor, para o tempo que falta das impressões
      cartoes: cartoesDoQuadro(),
      impressoras: db.prepare('SELECT * FROM impressoras ORDER BY ativo DESC, nome').all(),
      insumos: db.prepare('SELECT * FROM insumos ORDER BY ativo DESC, tipo, nome').all(),
      produtos: db.prepare('SELECT nome, categoria, cores FROM produtos ORDER BY nome').all(), // sugestões do formulário
      fornecedores: db.prepare(`SELECT f.*, COUNT(c.id) compras, COALESCE(SUM(c.valor_cents), 0) total_cents, MAX(c.criado_em) ultima_compra
        FROM fornecedores f LEFT JOIN insumo_compras c ON c.fornecedor_id = f.id GROUP BY f.id ORDER BY f.ativo DESC, f.nome`).all(),
      motivos: db.prepare("SELECT DISTINCT motivo FROM producao_perdas WHERE motivo != '' ORDER BY motivo").all().map((m) => m.motivo),
      perdas: Object.fromEntries(db.prepare('SELECT cartao_id, SUM(pecas) n FROM producao_perdas WHERE cartao_id IS NOT NULL GROUP BY cartao_id').all().map((p) => [p.cartao_id, p.n])),
    });
  });

  r.get('/api/admin/producao/relatorio', (req, res, { query }) => {
    exigirUsuario(req);
    const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
    const ate = data(query.get('ate')) || hojeSP();
    const de = data(query.get('de')) || `${ate.slice(0, 8)}01`;
    exigir(de <= ate, 'A data inicial precisa ser antes da final.');
    sendJson(res, 200, relatorio(de, ate));
  });

  // Recomeça a contagem do tempo da impressão (ex.: a peça foi reiniciada na impressora)
  r.post('/api/admin/producao/cartoes/:id/iniciar', (req, res, { params }) => {
    exigirUsuario(req);
    const c = buscar('producao_cartoes', params.id, 'Cartão');
    exigir(c.coluna === 'imprimindo', 'A peça não está em Imprimindo.');
    db.prepare("UPDATE producao_cartoes SET imprimindo_desde = datetime('now','localtime') WHERE id = ?").run(c.id);
    sendJson(res, 200, cartaoSaida(buscar('producao_cartoes', c.id, 'Cartão')));
  });

  // ---------- Perdas (impressão que falhou) ----------
  r.get('/api/admin/producao/cartoes/:id/perdas', (req, res, { params }) => {
    exigirUsuario(req);
    sendJson(res, 200, db.prepare(`SELECT p.*, i.nome AS impressora FROM producao_perdas p LEFT JOIN impressoras i ON i.id = p.impressora_id
      WHERE p.cartao_id = ? ORDER BY p.id DESC`).all(Number(params.id)));
  });

  r.post('/api/admin/producao/cartoes/:id/perdas', async (req, res, { params }) => {
    exigirUsuario(req);
    const c = buscar('producao_cartoes', params.id, 'Cartão');
    const b = await readJson(req);
    const pecas = Math.floor(Number(b.pecas));
    exigir(pecas >= 1 && pecas <= 10000, 'Informe quantas peças foram perdidas.');
    const percentual = Math.floor(Number(b.percentual ?? 100));
    exigir(percentual >= 1 && percentual <= 100, 'O quanto chegou a imprimir vai de 1% a 100%.');
    const impressora = b.impressora_id ? Number(b.impressora_id) : c.impressora_id;
    if (impressora) buscar('impressoras', impressora, 'Impressora');
    // Filamento gasto: gramas por peça × peças × % impresso (o que estava ligado ao estoque sai de lá)
    const gasto = [];
    let gramas = 0;
    for (const f of lerJson(c.filamentos)) {
      const g = Math.round((f.gramas || 0) * pecas * percentual / 100);
      gramas += g;
      if (f.insumo_id && g) gasto.push({ insumo_id: f.insumo_id, quantidade: g });
    }
    transacao(() => {
      movimentarInsumos(gasto, -1);
      db.prepare('INSERT INTO producao_perdas (cartao_id, titulo, impressora_id, pecas, percentual, gramas, custo_cents, motivo, consumo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(c.id, c.titulo, impressora || null, pecas, percentual, gramas, custoDoConsumo(gasto), limpar(b.motivo, 200), JSON.stringify(gasto));
    });
    sendJson(res, 201, { ok: true, gramas });
  });

  // Perda lançada por engano: apaga e devolve o material ao estoque
  r.delete('/api/admin/producao/perdas/:id', (req, res, { params }) => {
    exigirUsuario(req);
    const p = buscar('producao_perdas', params.id, 'Perda');
    transacao(() => {
      movimentarInsumos(lerJson(p.consumo), +1);
      db.prepare('DELETE FROM producao_perdas WHERE id = ?').run(p.id);
    });
    sendJson(res, 200, { ok: true });
  });

  // ---------- Cartões ----------
  r.post('/api/admin/producao/cartoes', async (req, res) => {
    exigirUsuario(req);
    const d = dadosCartao(await readJson(req));
    const id = transacao(() => novoCartao(d));
    sendJson(res, 201, cartaoSaida(buscar('producao_cartoes', id, 'Cartão')));
  });

  r.put('/api/admin/producao/cartoes/:id', async (req, res, { params }) => {
    exigirUsuario(req);
    const atual = buscar('producao_cartoes', params.id, 'Cartão');
    const d = dadosCartao(await readJson(req), atual);
    transacao(() => {
      if (d.coluna !== atual.coluna) db.prepare('UPDATE producao_cartoes SET posicao = ? WHERE id = ?').run(proximaPosicao(d.coluna), atual.id);
      db.prepare(`UPDATE producao_cartoes SET ${CAMPOS_CARTAO.map((c) => `${c} = ?`).join(', ')}, atualizado_em = datetime('now','localtime') WHERE id = ?`)
        .run(...CAMPOS_CARTAO.map((c) => d[c]), atual.id);
      acertarCartao(atual, buscar('producao_cartoes', atual.id, 'Cartão'));
    });
    if (d.coluna === 'pronto') conferirPedidosProntos([d.pedido_codigo]);
    sendJson(res, 200, cartaoSaida(buscar('producao_cartoes', atual.id, 'Cartão')));
  });

  // Concluir a peça: vai para Pronto e recebe um destino.
  //  - estoque: soma a quantidade no estoque de um produto já cadastrado
  //  - novo: cria um pré-cadastro (produto inativo, com o estoque) para ajustar à mão depois
  //  - nenhum: só conclui. Peça de pedido/encomenda já tem destino: o pedido (não mexe no estoque).
  r.post('/api/admin/producao/cartoes/:id/concluir', async (req, res, { params }) => {
    exigirUsuario(req);
    const atual = buscar('producao_cartoes', params.id, 'Cartão');
    exigir(!atual.destino, 'Esta peça já foi concluída com destino.');
    const b = await readJson(req);
    const destino = atual.pedido_codigo ? 'pedido' : limpar(b.destino, 20);
    exigir(['estoque', 'novo', 'nenhum', 'pedido'].includes(destino), 'Escolha o destino da peça.');
    let produto = null;
    if (destino === 'estoque') {
      produto = buscar('produtos', b.produto_id, 'Produto');
      exigir(produto.estoque !== null, `"${produto.nome}" é feito sob demanda (sem controle de estoque). Escolha outro produto ou "Só concluir".`);
    }
    // Produto com estoque por tamanho/cor: precisa dizer em qual combinação a peça entra
    let chave = '';
    if (destino === 'estoque' && usaGrade(produto)) {
      const tam = limpar(b.variacao, 60), cor = limpar(b.cor, 40);
      chave = chaveGrade(tam, cor);
      exigir(chave in gradeDoProduto(produto), `Escolha o tamanho e a cor de "${produto.nome}" que receberam a peça.`);
    }
    let preCadastro = null;
    transacao(() => {
      if (atual.coluna !== 'pronto') db.prepare('UPDATE producao_cartoes SET coluna = ?, posicao = ? WHERE id = ?').run('pronto', proximaPosicao('pronto'), atual.id);
      if (destino === 'estoque') {
        if (chave) {
          const g = gradeDoProduto(db.prepare('SELECT estoque_grade FROM produtos WHERE id = ?').get(produto.id));
          g[chave] = (Number(g[chave]) || 0) + atual.quantidade;
          gravarGrade(produto.id, g);
        } else db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id = ?').run(atual.quantidade, produto.id);
      } else if (destino === 'novo') {
        const nome = limpar(b.nome, 120) || atual.titulo;
        let slug = slugify(nome), n = 2;
        while (db.prepare('SELECT 1 FROM produtos WHERE slug = ?').get(slug)) slug = `${slugify(nome)}-${n++}`;
        const info = db.prepare("INSERT INTO produtos (slug, nome, descricao, categoria, preco_cents, estoque, cores, ativo, preco_revenda_cents) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)")
          .run(slug, nome, 'Pré-cadastro criado ao concluir a produção: complete os dados, preço e fotos.', atual.categoria || '', 0, atual.quantidade, atual.cor || '', atual.repasse_cents ?? null);
        preCadastro = Number(info.lastInsertRowid);
      }
      const somou = destino === 'estoque' || destino === 'novo';
      db.prepare('UPDATE producao_cartoes SET destino = ?, destino_produto_id = ?, estoque_somado = ?, destino_chave = ? WHERE id = ?')
        .run(destino, produto?.id ?? preCadastro, somou ? atual.quantidade : 0, chave, atual.id);
      if (atual.coluna !== 'pronto') acertarCartao(atual, buscar('producao_cartoes', atual.id, 'Cartão'));
    });
    if (produto?.ml_item_id) emitir('estoque:sincronizar', [produto.id]);
    if (atual.pedido_codigo) conferirPedidosProntos([atual.pedido_codigo]);
    sendJson(res, 200, { ok: true, destino, produto_id: produto?.id ?? preCadastro, cartao: cartaoSaida(buscar('producao_cartoes', atual.id, 'Cartão')) });
  });

  r.delete('/api/admin/producao/cartoes/:id', (req, res, { params }) => {
    exigirUsuario(req);
    const c = buscar('producao_cartoes', params.id, 'Cartão');
    transacao(() => {
      acertarCartao(c, null); // peça apagada: devolve o que tinha saído
      db.prepare('DELETE FROM producao_cartoes WHERE id = ?').run(c.id);
    });
    sendJson(res, 200, { ok: true });
  });

  // Arrastar e soltar: a coluna de destino com a ordem final dos cartões
  r.post('/api/admin/producao/mover', async (req, res) => {
    exigirUsuario(req);
    const { coluna, ids } = await readJson(req);
    exigir(COLUNAS_PRODUCAO[coluna], 'Coluna inválida.');
    exigir(Array.isArray(ids) && ids.length <= 2000, 'Lista de cartões inválida.');
    const pedidos = [];
    transacao(() => ids.forEach((id, posicao) => {
      const c = buscar('producao_cartoes', id, 'Cartão');
      if (c.coluna !== coluna) {
        db.prepare("UPDATE producao_cartoes SET coluna = ?, atualizado_em = datetime('now','localtime') WHERE id = ?").run(coluna, c.id);
        if (coluna !== 'prioridade') db.prepare('UPDATE producao_cartoes SET prioridade_ordem = NULL WHERE id = ?').run(c.id);
        acertarCartao(c, { ...c, coluna });
        pedidos.push(c.pedido_codigo);
      }
      db.prepare('UPDATE producao_cartoes SET posicao = ? WHERE id = ?').run(posicao, c.id);
    }));
    if (coluna === 'pronto') conferirPedidosProntos(pedidos);
    sendJson(res, 200, { ok: true });
  });

  // Um cartão por item de um pedido da loja/PDV ou de uma encomenda de revenda
  r.post('/api/admin/producao/do-pedido', async (req, res) => {
    exigirUsuario(req);
    const codigo = limpar((await readJson(req)).codigo, 40).toUpperCase();
    const pedido = db.prepare('SELECT codigo, cliente_nome AS quem, itens FROM pedidos WHERE codigo = ?').get(codigo)
      || db.prepare('SELECT r.codigo, u.nome AS quem, r.itens, r.status FROM revenda_pedidos r JOIN usuarios u ON u.id = r.usuario_id WHERE r.codigo = ?').get(codigo);
    if (!pedido) throw new HttpError(404, 'Pedido não encontrado.');
    exigir(!db.prepare('SELECT 1 FROM producao_cartoes WHERE pedido_codigo = ?').get(codigo), `O pedido ${codigo} já está no quadro de produção.`);
    const itens = lerJson(pedido.itens).map((i, indice) => ({ ...i, indice }));
    transacao(() => enviarParaProducao(codigo, pedido.status ? `Revenda — ${pedido.quem}` : `Pedido — ${pedido.quem}`, itens));
    sendJson(res, 201, { criados: itens.length, status_revenda: pedido.status ? STATUS_REVENDA[pedido.status] : undefined });
  });

  r.post('/api/admin/producao/importar', async (req, res) => {
    exigirAdmin(req);
    const cartoes = cartoesDaPlanilha(lerCsv(await baixarPlanilha((await readJson(req)).url)));
    exigir(cartoes.length, 'Não encontrei peças na planilha.');
    const resultado = transacao(() => {
      let criados = 0, repetidos = 0;
      const impressoras = new Map(db.prepare('SELECT id, nome FROM impressoras').all().map((i) => [i.nome.toLowerCase(), i.id]));
      for (const c of cartoes) {
        if (db.prepare('SELECT 1 FROM producao_cartoes WHERE titulo = ? AND categoria = ?').get(c.titulo, c.categoria)) { repetidos++; continue; }
        let impressoraId = null;
        if (c.impressora) {
          impressoraId = impressoras.get(c.impressora.toLowerCase());
          if (!impressoraId) {
            impressoraId = Number(db.prepare('INSERT INTO impressoras (nome) VALUES (?)').run(c.impressora).lastInsertRowid);
            impressoras.set(c.impressora.toLowerCase(), impressoraId);
          }
        }
        const { impressora, ...dados } = c;
        novoCartao({ ...dados, impressora_id: impressoraId }, { historico: true });
        criados++;
      }
      return { criados, repetidos, impressoras: impressoras.size };
    });
    migrarIdeias(); // o que não tinha impressora vira Ideia de Impressão
    sendJson(res, 200, resultado);
  });

  // ---------- Impressoras ----------
  const dadosImpressora = (b) => {
    const nome = limpar(b.nome, 80);
    exigir(nome, 'Informe o nome da impressora.');
    return [nome, limpar(b.modelo, 120), limpar(b.local, 120), limpar(b.observacoes, 1000), b.ativo === false ? 0 : 1];
  };
  const nomeRepetido = (e) => { if (/UNIQUE|Duplicate/i.test(e.message)) throw new HttpError(400, 'Já existe uma impressora com esse nome.'); throw e; };
  r.post('/api/admin/producao/impressoras', async (req, res) => {
    exigirUsuario(req);
    const d = dadosImpressora(await readJson(req));
    try { db.prepare('INSERT INTO impressoras (nome, modelo, local, observacoes, ativo) VALUES (?, ?, ?, ?, ?)').run(...d); } catch (e) { nomeRepetido(e); }
    sendJson(res, 201, { ok: true });
  });
  r.put('/api/admin/producao/impressoras/:id', async (req, res, { params }) => {
    exigirUsuario(req);
    const i = buscar('impressoras', params.id, 'Impressora');
    const d = dadosImpressora(await readJson(req));
    try { db.prepare('UPDATE impressoras SET nome = ?, modelo = ?, local = ?, observacoes = ?, ativo = ? WHERE id = ?').run(...d, i.id); } catch (e) { nomeRepetido(e); }
    sendJson(res, 200, { ok: true });
  });
  r.delete('/api/admin/producao/impressoras/:id', (req, res, { params }) => {
    exigirUsuario(req);
    const i = buscar('impressoras', params.id, 'Impressora');
    transacao(() => {
      db.prepare('UPDATE producao_cartoes SET impressora_id = NULL WHERE impressora_id = ?').run(i.id);
      db.prepare('DELETE FROM impressoras WHERE id = ?').run(i.id);
    });
    sendJson(res, 200, { ok: true });
  });

  // ---------- Fornecedores ----------
  const dadosFornecedor = (b) => {
    const nome = limpar(b.nome, 120);
    exigir(nome, 'Informe o nome do fornecedor.');
    const email = limpar(b.email, 160);
    exigir(!email || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email), 'E-mail inválido.');
    const site = limpar(b.site, 300);
    exigir(!site || /^https?:\/\//i.test(site), 'O site precisa começar com http:// ou https://.');
    return [nome, limpar(b.contato, 120), limpar(b.telefone, 30), email, site, limpar(b.documento, 30), limpar(b.observacoes, 1000), b.ativo === false ? 0 : 1, limpar(b.endereco, 300)];
  };
  const nomeDuplicado = (e) => { if (/UNIQUE|Duplicate/i.test(e.message)) throw new HttpError(400, 'Já existe um fornecedor com esse nome.'); throw e; };
  r.post('/api/admin/producao/fornecedores', async (req, res) => {
    exigirUsuario(req);
    let id;
    try { id = Number(db.prepare('INSERT INTO fornecedores (nome, contato, telefone, email, site, documento, observacoes, ativo, endereco) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...dadosFornecedor(await readJson(req))).lastInsertRowid); }
    catch (e) { nomeDuplicado(e); }
    sendJson(res, 201, { ok: true, id });
  });
  r.put('/api/admin/producao/fornecedores/:id', async (req, res, { params }) => {
    exigirUsuario(req);
    const f = buscar('fornecedores', params.id, 'Fornecedor');
    try { db.prepare('UPDATE fornecedores SET nome = ?, contato = ?, telefone = ?, email = ?, site = ?, documento = ?, observacoes = ?, ativo = ?, endereco = ? WHERE id = ?').run(...dadosFornecedor(await readJson(req)), f.id); }
    catch (e) { nomeDuplicado(e); }
    sendJson(res, 200, { ok: true });
  });
  r.delete('/api/admin/producao/fornecedores/:id', (req, res, { params }) => {
    exigirUsuario(req);
    const f = buscar('fornecedores', params.id, 'Fornecedor');
    exigir(!db.prepare('SELECT 1 FROM insumo_compras WHERE fornecedor_id = ?').get(f.id), 'Este fornecedor tem compras registradas. Desmarque "Ativo" em vez de excluir.');
    db.prepare('DELETE FROM fornecedores WHERE id = ?').run(f.id);
    sendJson(res, 200, { ok: true });
  });
  r.get('/api/admin/producao/fornecedores/:id/compras', (req, res, { params }) => {
    exigirUsuario(req);
    sendJson(res, 200, db.prepare(`SELECT c.*, i.nome, i.cor, i.unidade FROM insumo_compras c JOIN insumos i ON i.id = c.insumo_id
      WHERE c.fornecedor_id = ? ORDER BY c.id DESC LIMIT 100`).all(Number(params.id)));
  });

  // ---------- Insumos ----------
  const dadosInsumo = (b) => {
    const nome = limpar(b.nome, 160);
    exigir(nome, 'Informe o nome do insumo.');
    exigir(TIPOS_INSUMO[b.tipo], 'Tipo de insumo inválido.');
    exigir(UNIDADES[b.unidade], 'Unidade inválida.');
    const estoque = Math.round(Number(b.estoque) || 0), minimo = Math.max(0, Math.round(Number(b.estoque_minimo) || 0));
    exigir(Math.abs(estoque) <= 100_000_000, 'Estoque inválido.');
    // Custo: por kg quando a unidade é grama (filamento); senão por unidade ou por metro
    const naVenda = Math.floor(Number(b.na_venda) || 0);
    exigir(NA_VENDA[naVenda], 'Opção "na venda" inválida.');
    const fornecedorId = resolverFornecedor({ fornecedor: b.fornecedor }); // loja onde costuma comprar; nome novo entra no cadastro de fornecedores
    return [nome, b.tipo, limpar(b.cor, 60), b.unidade, estoque, minimo, centavosOuNulo(b.custo, 'Custo'), limpar(b.observacoes, 1000), b.ativo === false ? 0 : 1, naVenda,
      limpar(b.marca, 120), limpar(b.cor_nome, 120), fornecedorId];
  };
  r.post('/api/admin/producao/insumos', async (req, res) => {
    exigirUsuario(req);
    const info = db.prepare('INSERT INTO insumos (nome, tipo, cor, unidade, estoque, estoque_minimo, custo_cents, observacoes, ativo, na_venda, marca, cor_nome, fornecedor_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...dadosInsumo(await readJson(req)));
    sendJson(res, 201, { ok: true, id: Number(info.lastInsertRowid) });
  });
  r.put('/api/admin/producao/insumos/:id', async (req, res, { params }) => {
    exigirUsuario(req);
    const i = buscar('insumos', params.id, 'Insumo');
    db.prepare('UPDATE insumos SET nome = ?, tipo = ?, cor = ?, unidade = ?, estoque = ?, estoque_minimo = ?, custo_cents = ?, observacoes = ?, ativo = ?, na_venda = ?, marca = ?, cor_nome = ?, fornecedor_id = ? WHERE id = ?').run(...dadosInsumo(await readJson(req)), i.id);
    sendJson(res, 200, { ok: true });
  });
  // Compra: soma ao estoque e recalcula o custo médio (o que sobrou + o que chegou)
  r.get('/api/admin/producao/insumos/:id/compras', (req, res, { params }) => {
    exigirUsuario(req);
    sendJson(res, 200, db.prepare(`SELECT c.*, COALESCE(f.nome, c.fornecedor) AS fornecedor FROM insumo_compras c LEFT JOIN fornecedores f ON f.id = c.fornecedor_id
      WHERE c.insumo_id = ? ORDER BY c.id DESC LIMIT 50`).all(Number(params.id)));
  });

  r.post('/api/admin/producao/insumos/:id/compras', async (req, res, { params }) => {
    exigirUsuario(req);
    const b = await readJson(req);
    const quantidade = Math.round(Number(String(b.quantidade ?? '').replace(',', '.')));
    exigir(quantidade >= 1 && quantidade <= 100_000_000, 'Informe a quantidade comprada.');
    const valor = reais(b.valor);
    exigir(Number.isFinite(valor) && valor >= 0, 'Informe o valor pago.');
    transacao(() => {
      const fornecedorId = resolverFornecedor(b);
      const i = buscar('insumos', params.id, 'Insumo');
      const base = i.unidade === 'g' ? 1000 : 1; // custo guardado por kg quando a unidade é grama
      const sobra = Math.max(i.estoque, 0);
      const custoUnit = i.custo_cents == null || sobra === 0 ? valor / quantidade : (sobra * i.custo_cents / base + valor) / (sobra + quantidade);
      db.prepare('UPDATE insumos SET estoque = estoque + ?, custo_cents = ? WHERE id = ?').run(quantidade, Math.round(custoUnit * base), i.id);
      db.prepare('INSERT INTO insumo_compras (insumo_id, quantidade, valor_cents, fornecedor_id) VALUES (?, ?, ?, ?)').run(i.id, quantidade, valor, fornecedorId);
    });
    sendJson(res, 201, buscar('insumos', params.id, 'Insumo'));
  });

  r.delete('/api/admin/producao/insumos/:id', (req, res, { params }) => {
    exigirUsuario(req);
    const i = buscar('insumos', params.id, 'Insumo');
    const emUso = db.prepare('SELECT insumos, filamentos FROM producao_cartoes').all()
      .some((c) => [...lerJson(c.insumos), ...lerJson(c.filamentos)].some((x) => x.insumo_id === i.id));
    exigir(!emUso, 'Este insumo está em peças do quadro. Tire das peças ou desmarque "Em uso" em vez de excluir.');
    db.prepare('DELETE FROM insumos WHERE id = ?').run(i.id);
    sendJson(res, 200, { ok: true });
  });
}
