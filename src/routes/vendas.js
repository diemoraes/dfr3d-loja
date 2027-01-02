// PDV (venda no balcão) e encomendas de revenda da vendedora — página /vendas
import { db, gerarCodigo, produtoPublico, registrarHistorico, reservarEstoque, atualizarStatusPedido, lerJson, dataHoraLocal, STATUS_PEDIDO, STATUS_REVENDA } from '../db.js';
import { sendJson, readJson, HttpError, limpar, soDigitos, exigir, emailValido, cpfValido, reais } from '../http.js';
import { exigirUsuario, exigirAdmin } from '../auth.js';
import { carregarItens, itensDoPedido, subtotalDe, precoRevenda, validarCupom, calcularTotais, descricaoCupom } from '../precos.js';
import { emitir, eventos } from '../eventos.js';
import { enviarParaProducao, posicoesDaFila } from './producao.js';

/** Desconto máximo numa venda do PDV (cupom + desconto manual somados), em % do valor dos produtos. */
export const DESCONTO_MAX_PDV_PCT = 20;

// Formas do balcão: registram como o dinheiro entrou na hora (nosso Pix e a nossa maquininha), sem nenhuma cobrança online
export const FORMAS_PDV = { dinheiro: 'Dinheiro', pix: 'Pix (nossa chave)', credito: 'Crédito (maquininha)', debito: 'Débito (maquininha)' };

const revendaComItens = (r) => ({ ...r, itens: lerJson(r.itens), status_nome: STATUS_REVENDA[r.status] || r.status });

// ---------- Kit da venda (sacola, cartão de visita, cartão de agradecimento…) ----------
// Insumos marcados "na venda" nos Insumos: 1 = aparece para escolher, 2 = vai em toda venda (já vem marcado).

/** Custo (centavos) do kit pelo custo atual dos insumos (filamento por kg; o resto por unidade/metro). */
function custoDoKit(kit) {
  let total = 0;
  for (const k of kit) {
    const i = db.prepare('SELECT custo_cents, unidade FROM insumos WHERE id = ?').get(k.insumo_id);
    if (i?.custo_cents != null) total += i.custo_cents * k.quantidade / (i.unidade === 'g' ? 1000 : 1);
  }
  return Math.round(total);
}

/** Kit enviado pela tela: [{insumo_id, quantidade}] validado (insumos ativos e marcados para a venda). */
function kitDaVenda(lista) {
  const kit = (Array.isArray(lista) ? lista : []).map((k) => ({ insumo_id: Number(k?.insumo_id), quantidade: Math.floor(Number(k?.quantidade ?? 1)) }))
    .filter((k) => k.insumo_id && k.quantidade > 0);
  exigir(kit.length <= 20, 'Itens demais no kit da venda.');
  exigir(new Set(kit.map((k) => k.insumo_id)).size === kit.length, 'O mesmo item aparece duas vezes no kit da venda.');
  for (const k of kit) {
    exigir(k.quantidade <= 100, 'Quantidade inválida no kit da venda.');
    const i = db.prepare('SELECT ativo, na_venda FROM insumos WHERE id = ?').get(k.insumo_id);
    exigir(i && i.ativo === 1 && i.na_venda > 0, 'Um item do kit da venda não está mais disponível. Atualize a página.');
  }
  return kit;
}

/** Troca o kit do pedido acertando o estoque (devolve o antigo, tira o novo) e guarda o custo. Chamar dentro de transação. */
function gravarKit(pedido, kit) {
  for (const k of lerJson(pedido.insumos_usados)) db.prepare('UPDATE insumos SET estoque = estoque + ? WHERE id = ?').run(k.quantidade, k.insumo_id);
  for (const k of kit) db.prepare('UPDATE insumos SET estoque = estoque - ? WHERE id = ?').run(k.quantidade, k.insumo_id);
  db.prepare('UPDATE pedidos SET insumos_usados = ?, custo_insumos_cents = ? WHERE id = ?').run(JSON.stringify(kit), custoDoKit(kit), pedido.id);
}

// Pedido cancelado (PDV ou loja): o kit volta ao estoque; venda do PDV cancelada deixa a encomenda de revenda "Recusada"
eventos.on('pedido:status', ({ pedido }) => {
  if (pedido.status === 'entregue' && pedido.origem === 'pdv') {
    db.prepare("UPDATE revenda_pedidos SET status = 'entregue', atualizado_em = datetime('now','localtime') WHERE pedido_codigo = ? AND status = 'em_preparacao'").run(pedido.codigo);
  }
  if (pedido.status !== 'cancelado') return;
  if (pedido.origem === 'pdv') {
    db.prepare("UPDATE revenda_pedidos SET status = 'recusada', resposta = 'Venda do PDV cancelada', atualizado_em = datetime('now','localtime') WHERE pedido_codigo = ?").run(pedido.codigo);
  }
  if (!lerJson(pedido.insumos_usados).length) return;
  db.exec('BEGIN IMMEDIATE');
  try { gravarKit(pedido, []); db.exec('COMMIT'); } // zera o kit: não devolve duas vezes
  catch (e) { db.exec('ROLLBACK'); throw e; }
});

/** Repasse à loja de uma venda da vendedora: preço de revenda dos itens. null se algum item ainda não tem preço de revenda. */
const repasseDosItens = (itens) => (itens.every((i) => precoRevenda(i.produto, i.variacao) !== null)
  ? itens.reduce((s, i) => s + precoRevenda(i.produto, i.variacao) * i.quantidade, 0) : null);

/** Pagamentos da venda (vendas antigas, sem lista: um pagamento do total, na data da venda) e o que falta receber. */
export function pagamentosDaVenda(p) {
  const lista = lerJson(p.pagamentos);
  const pagamentos = lista.length ? lista : [{ valor_cents: p.total_cents, forma: p.forma_pagamento, em: p.criado_em, tipo: 'total' }];
  const pago = p.pago_cents ?? p.total_cents;
  return { pagamentos, pago_cents: pago, saldo_cents: Math.max(p.total_cents - pago, 0) };
}
const reaisBr = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Valores da venda do PDV: preço do banco (de revenda para os acessos de revenda), cupom e desconto manual (só sócios).
 * Cupom de frete grátis não vale no balcão; a revenda já paga o preço de revenda, então não usa cupom.
 */
function valoresDaVenda(u, b) {
  const itens = carregarItens(b.itens, { permitirEncomenda: true }); // preço e estoque vêm do banco; encomenda não precisa de estoque
  const revendedora = u.papel === 'vendedora';
  const lojaCents = itens.map((i) => i.preco_cents);
  // A vendedora vende pelo preço da loja; o preço de revenda só entra no repasse (repasseDosItens)
  // Preço do item editável na hora da venda (só sócios): o sugerido continua sendo o do cadastro
  const subtotalSugerido = subtotalDe(itens);
  b.itens.forEach((orig, n) => {
    if (orig.preco_cents === undefined || orig.preco_cents === null || orig.preco_cents === '') return;
    const novo = Math.round(Number(orig.preco_cents));
    if (novo === itens[n].preco_cents) return;
    exigir(u.papel === 'socio', 'Só os sócios podem alterar o preço no PDV.');
    exigir(Number.isFinite(novo) && novo >= 0 && novo <= 10_000_000, `Preço inválido para ${itens[n].produto.nome}.`);
    itens[n].preco_cents = novo;
  });
  const subtotal = subtotalDe(itens);
  const reducaoPreco = Math.max(subtotalSugerido - subtotal, 0); // baixar o preço conta no limite de desconto
  let cupom = null;
  if (limpar(b.cupom, 40)) {
    exigir(!revendedora, 'Cupom não vale nas vendas da revenda.');
    cupom = validarCupom(b.cupom, subtotal);
    exigir(cupom.tipo !== 'frete', 'Cupom de frete grátis não vale no PDV.');
  }
  // Pagamento de "balcão": o desconto do Pix da loja online não entra aqui
  const descontoCupom = cupom ? calcularTotais({ itens, cupom, formaPagamento: 'balcao' }).desconto_cupom_cents : 0;
  const manual = Math.round(Number(b.desconto_cents) || 0);
  if (manual) exigir(u.papel === 'socio', 'Só os sócios podem dar desconto no PDV.');
  exigir(manual >= 0, 'Desconto inválido.');
  const desconto = descontoCupom + manual;
  const maximo = Math.floor(subtotalSugerido * DESCONTO_MAX_PDV_PCT / 100);
  if (desconto + reducaoPreco > maximo) {
    const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    throw new HttpError(400, `O desconto máximo é de ${DESCONTO_MAX_PDV_PCT}% (${brl(maximo)} nesta venda)${descontoCupom ? `, somando o cupom (${brl(descontoCupom)})` : ''}${reducaoPreco ? `, somando a redução de preço (${brl(reducaoPreco)})` : ''}.`);
  }
  return { itens, lojaCents, revendedora, subtotal, cupom, descontoCupom, desconto, total: subtotal - desconto };
}

export function rotasVendas(r) {
  // Produtos à venda com o preço da loja (com promoção) e o preço de revenda (null = não vende para a vendedora)
  r.get('/api/vendas/catalogo', (req, res) => {
    exigirUsuario(req);
    const lista = db.prepare('SELECT * FROM produtos WHERE ativo = 1 ORDER BY nome').all().map((p) => {
      const pub = produtoPublico(p);
      return { ...pub, preco_revenda_cents: precoRevenda(p),
        variacoes: pub.variacoes.map((v) => ({ ...v, preco_revenda_cents: precoRevenda(p, v.nome) })) };
    });
    sendJson(res, 200, lista);
  });

  // ---------- Clientes (buscar ou cadastrar na hora da venda) ----------
  // Acesso de revenda vê o contato mascarado (só o suficiente para reconhecer a pessoa)
  const clienteParaVenda = (c, u) => {
    const completo = u.papel === 'socio';
    const tel = String(c.telefone || '');
    const email = String(c.email || '');
    return { id: c.id, nome: c.nome,
      telefone: completo ? tel : tel ? `•••• ${tel.slice(-4)}` : '',
      email: completo ? email : email ? `${email[0]}•••@${email.split('@')[1] || ''}` : '' };
  };

  r.get('/api/vendas/clientes', (req, res, { query }) => {
    const u = exigirUsuario(req);
    const q = limpar(query.get('q'), 80);
    if (q.length < 2) return sendJson(res, 200, []);
    const digitos = soDigitos(q);
    const lista = db.prepare(`SELECT id, nome, telefone, email FROM clientes
      WHERE nome LIKE ? OR email LIKE ? ${digitos.length >= 3 ? 'OR telefone LIKE ? OR cpf LIKE ?' : ''} ORDER BY nome LIMIT 10`)
      .all(`%${q}%`, `%${q}%`, ...(digitos.length >= 3 ? [`%${digitos}%`, `%${digitos}%`] : []));
    sendJson(res, 200, lista.map((c) => clienteParaVenda(c, u)));
  });

  // Cadastro rápido: nome + WhatsApp (e-mail e CPF opcionais). Se já existir com o mesmo WhatsApp/e-mail/CPF, devolve o existente.
  r.post('/api/vendas/clientes', async (req, res) => {
    const u = exigirUsuario(req);
    const b = await readJson(req);
    const nome = limpar(b.nome, 120);
    const telefone = soDigitos(b.telefone).slice(0, 13);
    const email = limpar(b.email, 160).toLowerCase();
    const cpf = soDigitos(b.cpf).slice(0, 11);
    exigir(nome.length >= 2, 'Informe o nome do cliente.');
    exigir(!telefone || telefone.length >= 10, 'WhatsApp inválido: informe com DDD (ou deixe em branco).');
    exigir(!email || emailValido(email), 'E-mail inválido.');
    exigir(!cpf || cpfValido(cpf), 'CPF inválido.');
    // Só procura repetido pelo que foi informado (WhatsApp, e-mail ou CPF); sem nenhum deles, é um cliente novo
    const chaves = [telefone && ['telefone', telefone], email && ['email', email], cpf && ['cpf', cpf]].filter(Boolean);
    const existente = chaves.length
      ? db.prepare(`SELECT id, nome, telefone, email FROM clientes WHERE ${chaves.map(([c]) => `${c} = ?`).join(' OR ')} LIMIT 1`).get(...chaves.map(([, v]) => v))
      : null;
    if (existente) return sendJson(res, 200, { ...clienteParaVenda(existente, u), existente: true });
    const id = Number(db.prepare('INSERT INTO clientes (nome, telefone, email, cpf) VALUES (?, ?, ?, ?)').run(nome, telefone, email || null, cpf).lastInsertRowid);
    sendJson(res, 201, clienteParaVenda(db.prepare('SELECT id, nome, telefone, email FROM clientes WHERE id = ?').get(id), u));
  });

  // Itens que podem ir no kit da venda (os "toda venda" primeiro)
  r.get('/api/vendas/kit', (req, res) => {
    exigirUsuario(req);
    sendJson(res, 200, db.prepare('SELECT id, nome, cor, tipo, unidade, estoque, custo_cents, na_venda FROM insumos WHERE ativo = 1 AND na_venda > 0 ORDER BY na_venda DESC, nome').all());
  });

  // Kit de um pedido já feito (ex.: pedido da loja online na hora de embalar)
  r.put('/api/admin/pedidos/:id/kit', async (req, res, { params }) => {
    exigirAdmin(req);
    const pedido = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(Number(params.id));
    if (!pedido) throw new HttpError(404, 'Pedido não encontrado.');
    exigir(pedido.status !== 'cancelado', 'Pedido cancelado: o kit não é registrado.');
    const kit = kitDaVenda((await readJson(req)).kit);
    db.exec('BEGIN IMMEDIATE');
    try { gravarKit(pedido, kit); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    sendJson(res, 200, { ok: true, custo_insumos_cents: db.prepare('SELECT custo_insumos_cents c FROM pedidos WHERE id = ?').get(pedido.id).c });
  });

  // ---------- PDV ----------
  // Prévia dos valores (o cupom digitado é conferido aqui antes de finalizar)
  r.post('/api/vendas/pdv/resumo', async (req, res) => {
    const v = valoresDaVenda(exigirUsuario(req), await readJson(req));
    sendJson(res, 200, { subtotal_cents: v.subtotal, desconto_cupom_cents: v.descontoCupom, desconto_cents: v.desconto, total_cents: v.total,
      cupom: v.cupom ? { codigo: v.cupom.codigo, descricao: descricaoCupom(v.cupom) } : null });
  });

  r.post('/api/vendas/pdv', async (req, res) => {
    const u = exigirUsuario(req);
    const b = await readJson(req);
    exigir(FORMAS_PDV[b.forma_pagamento], 'Escolha a forma de pagamento.');
    const { itens, lojaCents, revendedora, subtotal, desconto, total, cupom } = valoresDaVenda(u, b);
    const itensPedido = itensDoPedido(itens);
    const kit = kitDaVenda(b.kit);
    const cliente = b.cliente_id ? db.prepare('SELECT * FROM clientes WHERE id = ?').get(Number(b.cliente_id)) : null;
    exigir(!b.cliente_id || cliente, 'Cliente não encontrado. Busque de novo.');
    // Itens encomendados (não tinha para entregar na hora, mas o cliente já pagou): vão para a produção
    const encomendados = itensPedido.filter((i) => i.encomenda);
    let prazo = null;
    if (encomendados.length) {
      exigir(cliente, 'Venda com encomenda: escolha ou cadastre o cliente (só o nome já basta).');
      const padrao = Math.max(1, ...itens.filter((i) => i.encomenda).map((i) => i.produto.prazo_dias || 0));
      prazo = Math.min(Math.max(Math.floor(Number(b.prazo_dias) || padrao), 1), 120);
    }
    const status = encomendados.length ? 'em_producao' : 'entregue';
    // Sinal: em venda com encomenda, o cliente pode pagar uma parte agora e o resto na retirada
    const sinal = b.sinal_cents === undefined || b.sinal_cents === null || b.sinal_cents === '' ? null : Math.round(Number(b.sinal_cents));
    if (sinal !== null) {
      exigir(encomendados.length, 'Sinal só em venda com item encomendado.');
      exigir(Number.isFinite(sinal) && sinal >= 1 && sinal < total, `O sinal precisa ser maior que zero e menor que o total (${reaisBr(total)}).`);
    }
    const pago = sinal ?? total;
    const pagamentos = [{ valor_cents: pago, forma: b.forma_pagamento, em: dataHoraLocal(), por: u.nome, tipo: sinal !== null ? 'sinal' : 'total' }];
    // Entrega por item: o que tinha sai na hora; o encomendado começa com 0 entregue (entregas parciais depois)
    if (encomendados.length) for (const i of itensPedido) i.entregue = i.encomenda ? 0 : i.quantidade;
    const codigo = gerarCodigo('PDV');

    db.exec('BEGIN IMMEDIATE');
    let pedidoId, alterados;
    try {
      alterados = reservarEstoque(itensPedido);
      const info = db.prepare(`INSERT INTO pedidos
        (codigo, status, origem, cliente_nome, cliente_email, cliente_telefone, entrega_tipo, entrega_servico, frete_cents,
         subtotal_cents, desconto_cents, total_cents, itens, observacoes, forma_pagamento, vendedor_id, estoque_baixado, insumos_usados, cupom, cupom_contado,
         cliente_id, cliente_cpf, entrega_prazo, pago_cents, pagamentos, pagamento_status)
        VALUES (?, ?, 'pdv', ?, ?, ?, 'retirada', 'Venda no balcão (PDV)', 0, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        codigo, status, cliente?.nome || limpar(b.cliente_nome, 120) || 'Venda no balcão', cliente?.email || '',
        cliente?.telefone || soDigitos(b.cliente_telefone).slice(0, 13),
        subtotal, desconto, total, JSON.stringify(itensPedido), limpar(b.observacoes, 1000), b.forma_pagamento, u.id, '[]',
        cupom?.codigo || '', cupom ? 1 : 0, cliente?.id ?? null, cliente?.cpf || '', prazo, pago, JSON.stringify(pagamentos), sinal !== null ? 'sinal' : '',
      );
      // Data prometida ao cliente: só para consulta (não mexe em prazo nem em produção)
      const prometida = /^\d{4}-\d{2}-\d{2}$/.test(String(b.data_prometida || '')) ? String(b.data_prometida) : '';
      if (prometida && encomendados.length) db.prepare('UPDATE pedidos SET data_prometida = ? WHERE id = ?').run(prometida, Number(info.lastInsertRowid));
      if (cupom) db.prepare('UPDATE cupons SET usos = usos + 1 WHERE codigo = ?').run(cupom.codigo);
      pedidoId = Number(info.lastInsertRowid);
      if (revendedora) db.prepare('UPDATE pedidos SET repasse_cents = ? WHERE id = ?').run(repasseDosItens(itens), pedidoId);
      gravarKit({ id: pedidoId, insumos_usados: '[]' }, kit);
      registrarHistorico(pedidoId, status, `Venda no PDV por ${u.nome} (${FORMAS_PDV[b.forma_pagamento]})${revendedora ? ' — venda da revenda' : ''}`
        + (encomendados.length ? ` — ${encomendados.reduce((n, i) => n + i.quantidade, 0)} peça(s) encomendada(s), prazo ${prazo} dia(s)` : '')
        + (sinal !== null ? ` — sinal de ${reaisBr(sinal)}, falta ${reaisBr(total - sinal)} na retirada` : ''));
      if (encomendados.length) enviarParaProducao(codigo, `PDV — ${cliente.nome}`, encomendados.map((i) => ({ ...i, indice: itensPedido.indexOf(i) })));
      if (revendedora) {
        const itensRevenda = itensPedido.map((i, n) => ({ produto_id: i.produto_id, nome: i.nome, cor: i.cor, variacao: i.variacao, personalizacao: i.personalizacao,
          quantidade: i.quantidade, preco_cents: i.preco_cents, preco_loja_cents: lojaCents[n], imagem: i.imagem }));
        db.prepare('INSERT INTO revenda_pedidos (codigo, usuario_id, status, itens, total_cents, observacoes, pedido_codigo) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(gerarCodigo('REV'), u.id, encomendados.length ? 'em_preparacao' : 'entregue', JSON.stringify(itensRevenda), subtotal, [`Venda no PDV ${codigo} (${FORMAS_PDV[b.forma_pagamento]})`, limpar(b.observacoes, 900)].filter(Boolean).join(' · '), codigo);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    if (alterados.length) emitir('estoque:alterado', alterados);
    sendJson(res, 201, { codigo, pedido_id: pedidoId, total_cents: total, pago_cents: pago, saldo_cents: total - pago, encomenda: encomendados.length > 0, prazo_dias: prazo });
  });

  // ---------- Encomendas do balcão: pagas, em produção ou prontas, ainda não entregues ----------
  // Filtros (todos opcionais): status = abertas (padrão) | em_producao | pronto_retirada | atrasadas | entregue | cancelado | todas;
  // de / ate = dia da venda; busca = cliente, código ou produto.
  r.get('/api/vendas/a-entregar', (req, res, { query }) => {
    const u = exigirUsuario(req);
    const minhas = u.papel === 'socio' ? '' : ' AND p.vendedor_id = ?';
    const dia = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : '');
    const filtroStatus = ['em_producao', 'pronto_retirada', 'atrasadas', 'entregue', 'cancelado', 'todas'].includes(query.get('status')) ? query.get('status') : 'abertas';
    const de = dia(query.get('de')), ate = dia(query.get('ate')), busca = limpar(query.get('busca'), 80).toLowerCase();
    const statusSql = { abertas: "IN ('em_producao', 'pronto_retirada')", em_producao: "IN ('em_producao')", atrasadas: "IN ('em_producao')", pronto_retirada: "IN ('pronto_retirada')",
      entregue: "IN ('entregue')", cancelado: "IN ('cancelado')", todas: "IN ('em_producao', 'pronto_retirada', 'entregue', 'cancelado')" }[filtroStatus];
    const hojeSp = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const posicoes = posicoesDaFila(); // posição de cada peça na Linha de produção
    const lista = db.prepare(`SELECT p.id, p.codigo, p.status, p.cliente_nome, p.cliente_telefone, p.cliente_email, p.itens, p.total_cents, p.entrega_prazo, p.data_prometida, p.criado_em,
        p.pago_cents, p.pagamentos, p.forma_pagamento, us.nome AS vendedor
      FROM pedidos p LEFT JOIN usuarios us ON us.id = p.vendedor_id
      WHERE p.origem = 'pdv' AND p.status ${statusSql}${filtroStatus === 'abertas' || filtroStatus === 'em_producao' || filtroStatus === 'pronto_retirada' || filtroStatus === 'atrasadas' ? '' : " AND p.itens LIKE '%\"encomenda\":true%'"}${minhas}
        ${de ? 'AND substr(p.criado_em, 1, 10) >= ?' : ''} ${ate ? 'AND substr(p.criado_em, 1, 10) <= ?' : ''}
        ORDER BY ${['entregue', 'cancelado', 'todas'].includes(filtroStatus) ? 'p.id DESC' : 'p.status DESC, p.id'}`).all(...(u.papel === 'socio' ? [] : [u.id]), ...(de ? [de] : []), ...(ate ? [ate] : []))
      .map((p) => {
        const cartoes = db.prepare('SELECT id, coluna, quantidade, pedido_item FROM producao_cartoes WHERE pedido_codigo = ?').all(p.codigo);
        const [ano, mes, dia] = String(p.criado_em).slice(0, 10).split('-').map(Number); // dia da venda (horário de SP) + prazo
        const previsto = p.entrega_prazo ? new Date(Date.UTC(ano, mes - 1, dia + p.entrega_prazo)).toISOString().slice(0, 10) : '';
        // Por item: pedidas, entregues, prontas para retirar (no quadro e ainda não entregues) e quantas faltam
        const itens = lerJson(p.itens).map((i, indice) => {
          const entregue = i.entregue ?? (i.encomenda ? 0 : i.quantidade);
          const prontas = cartoes.filter((c) => c.pedido_item === indice && c.coluna === 'pronto').reduce((n, c) => n + c.quantidade, 0);
          return { ...i, indice, entregue, faltam: Math.max(i.quantidade - entregue, 0), para_retirar: Math.max(Math.min(prontas - entregue, i.quantidade - entregue), 0) };
        });
        const entregas = itens.flatMap((i) => i.entregas || []).map((e) => e.em).sort();
        return { ...p, ...pagamentosDaVenda(p), status_nome: STATUS_PEDIDO[p.status], itens, previsto, entregue_em: p.status === 'entregue' ? (entregas.at(-1) || '') : '',
          producao: { total: cartoes.length, prontas: cartoes.filter((c) => c.coluna === 'pronto').length,
            imprimindo: cartoes.filter((c) => ['imprimindo', 'acabamento'].includes(c.coluna)).length,
            // onde a peça está na fila de impressão: a mais à frente do pedido (1 = imprime primeiro) e o nº de prioridade, se definido
            fila: (() => { const x = cartoes.map((c) => posicoes.get(c.id)).filter(Boolean); return x.length ? { ordem: Math.min(...x.map((y) => y.ordem)), prioridade: x.map((y) => y.prioridade).filter((n) => n !== null && n !== undefined).sort((a, b) => a - b)[0] ?? null, pecas: x.length } : null; })() } };
      })
      .filter((p) => (filtroStatus !== 'atrasadas' || (p.previsto && p.previsto < hojeSp))
        && (!busca || `${p.cliente_nome} ${p.codigo} ${p.itens.map((i) => i.nome).join(' ')}`.toLowerCase().includes(busca)));
    sendJson(res, 200, lista);
  });

  const vendaAguardando = (id) => {
    const p = db.prepare("SELECT * FROM pedidos WHERE id = ? AND origem = 'pdv'").get(Number(id));
    if (!p) throw new HttpError(404, 'Venda não encontrada.');
    exigir(['em_producao', 'pronto_retirada'].includes(p.status), 'Esta venda não está aguardando produção/entrega.');
    return p;
  };

  // Marcar como pronto à mão (sócios; normalmente a produção faz sozinha)
  r.post('/api/vendas/pdv/:id/pronto', (req, res, { params }) => {
    const u = exigirAdmin(req);
    const p = vendaAguardando(params.id);
    exigir(p.status === 'em_producao', 'Já está pronto para retirada.');
    sendJson(res, 200, { ok: true, status: atualizarStatusPedido(p, 'pronto_retirada', `Marcado como pronto por ${u.nome}`).status });
  });

  // Entrega por item (pode ser parcial: 2 de 5). Quando tudo foi retirado, a venda vira "Entregue".
  r.post('/api/vendas/pdv/:id/entregar', async (req, res, { params }) => {
    const u = exigirUsuario(req);
    const p = vendaAguardando(params.id);
    if (u.papel !== 'socio' && p.vendedor_id !== u.id) throw new HttpError(403, 'Só quem fez a venda (ou um sócio) registra a entrega.');
    const itens = lerJson(p.itens);
    const corpo = await readJson(req);
    const lista = (Array.isArray(corpo.itens) ? corpo.itens : []).map((x) => ({ indice: Number(x?.indice), quantidade: Math.floor(Number(x?.quantidade)) }));
    exigir(lista.length, 'Escolha o que está sendo entregue.');
    const agora = dataHoraLocal();
    const entregues = [];
    for (const { indice, quantidade } of lista) {
      const item = itens[indice];
      exigir(Number.isInteger(indice) && item, 'Item inválido. Atualize a página.');
      const jaEntregue = item.entregue ?? (item.encomenda ? 0 : item.quantidade);
      exigir(quantidade >= 1 && quantidade <= item.quantidade - jaEntregue, `${item.nome}: só faltam ${item.quantidade - jaEntregue} para entregar.`);
      item.entregue = jaEntregue + quantidade;
      item.entregas = [...(item.entregas || []), { quantidade, em: agora, por: u.nome }];
      entregues.push(`${quantidade}× ${item.nome}`);
    }
    const faltam = itens.reduce((n, i) => n + i.quantidade - (i.entregue ?? (i.encomenda ? 0 : i.quantidade)), 0);
    const { saldo_cents: saldo } = pagamentosDaVenda(p);
    exigir(faltam || !saldo, `Falta receber ${reaisBr(saldo)}. Registre o pagamento do saldo antes de entregar tudo.`);
    const nota = `Entregue por ${u.nome}: ${entregues.join(', ')}${faltam ? ` · faltam ${faltam} peça(s)` : ' · tudo entregue'}`.slice(0, 480);
    db.prepare("UPDATE pedidos SET itens = ?, atualizado_em = datetime('now','localtime') WHERE id = ?").run(JSON.stringify(itens), p.id);
    const atual = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(p.id);
    if (faltam) registrarHistorico(p.id, p.status, nota);
    else atualizarStatusPedido(atual, 'entregue', nota);
    sendJson(res, 200, { ok: true, faltam, status: faltam ? p.status : 'entregue' });
  });

  // Receber (parte do) saldo de uma venda com sinal — pode ser em outra forma de pagamento
  r.post('/api/vendas/pdv/:id/receber', async (req, res, { params }) => {
    const u = exigirUsuario(req);
    const p = db.prepare("SELECT * FROM pedidos WHERE id = ? AND origem = 'pdv'").get(Number(params.id));
    if (!p) throw new HttpError(404, 'Venda não encontrada.');
    if (u.papel !== 'socio' && p.vendedor_id !== u.id) throw new HttpError(403, 'Só quem fez a venda (ou um sócio) registra o pagamento.');
    exigir(p.status !== 'cancelado', 'Venda cancelada.');
    const b = await readJson(req);
    exigir(FORMAS_PDV[b.forma], 'Escolha a forma de pagamento.');
    const { pagamentos, pago_cents: pago, saldo_cents: saldo } = pagamentosDaVenda(p);
    exigir(saldo > 0, 'Esta venda já está paga.');
    const valor = Math.round(Number(b.valor_cents));
    exigir(Number.isFinite(valor) && valor >= 1 && valor <= saldo, `Receba de R$ 0,01 até ${reaisBr(saldo)}.`);
    const novos = [...pagamentos, { valor_cents: valor, forma: b.forma, em: dataHoraLocal(), por: u.nome, tipo: 'saldo' }];
    const falta = saldo - valor;
    db.prepare("UPDATE pedidos SET pago_cents = ?, pagamentos = ?, pagamento_status = ?, atualizado_em = datetime('now','localtime') WHERE id = ?")
      .run(pago + valor, JSON.stringify(novos), falta ? 'sinal' : '', p.id);
    registrarHistorico(p.id, p.status, `Recebido ${reaisBr(valor)} (${FORMAS_PDV[b.forma]}) por ${u.nome}${falta ? ` · falta ${reaisBr(falta)}` : ' · venda quitada'}`);
    sendJson(res, 200, { ok: true, saldo_cents: falta });
  });

  // Vendas recentes do PDV e o caixa do dia (vendedora vê só as dela)
  r.get('/api/vendas/pdv', (req, res) => {
    const u = exigirUsuario(req);
    const filtro = u.papel === 'socio' ? '' : ' AND p.vendedor_id = ?';
    const args = u.papel === 'socio' ? [] : [u.id];
    const vendas = db.prepare(`SELECT p.id, p.codigo, p.status, p.cliente_nome, p.total_cents, p.desconto_cents, p.forma_pagamento, p.itens, p.criado_em,
        p.pago_cents, p.pagamentos, us.nome AS vendedor
      FROM pedidos p LEFT JOIN usuarios us ON us.id = p.vendedor_id WHERE p.origem = 'pdv'${filtro} ORDER BY p.id DESC LIMIT 100`).all(...args)
      .map((v) => ({ ...v, ...pagamentosDaVenda(v), itens: lerJson(v.itens) }));
    const inicio = `${dataHoraLocal().slice(0, 10)} 00:00:00`;
    const porForma = {};
    for (const v of db.prepare(`SELECT p.total_cents, p.forma_pagamento, p.criado_em, p.pago_cents, p.pagamentos FROM pedidos p
        WHERE p.origem = 'pdv' AND p.status != 'cancelado' AND (p.criado_em >= ? OR p.atualizado_em >= ?)${filtro}`).all(inicio, inicio, ...args)) {
      for (const pg of pagamentosDaVenda(v).pagamentos) {
        if (String(pg.em) < inicio) continue;
        const f = (porForma[pg.forma] ||= { forma_pagamento: pg.forma, n: 0, total: 0 });
        f.n++; f.total += pg.valor_cents;
      }
    }
    const hoje = Object.values(porForma);
    sendJson(res, 200, { vendas, hoje, formas: FORMAS_PDV, desconto_max_pct: DESCONTO_MAX_PDV_PCT });
  });

  // ---------- Perfil da vendedora: relatório do que vendeu e extrato do que recebeu ----------
  // Vendedora vê o dela; sócios escolhem a vendedora (usuario_id). Período opcional: de / ate (AAAA-MM-DD).
  r.get('/api/admin/vendedoras', (req, res) => {
    exigirAdmin(req);
    sendJson(res, 200, db.prepare("SELECT id, nome, ativo FROM usuarios WHERE papel = 'vendedora' ORDER BY nome").all());
  });

  r.get('/api/vendas/perfil', (req, res, { query }) => {
    const u = exigirUsuario(req);
    const alvoId = u.papel === 'socio' ? Number(query.get('usuario_id')) : u.id;
    const alvo = db.prepare("SELECT id, nome FROM usuarios WHERE id = ? AND papel = 'vendedora'").get(alvoId);
    if (!alvo) throw new HttpError(404, 'Vendedora não encontrada.');
    const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
    const de = data(query.get('de')), ate = data(query.get('ate'));
    const dentro = (em) => { const d = String(em || '').slice(0, 10); return (!de || d >= de) && (!ate || d <= ate); };

    const pedidos = db.prepare(`SELECT id, codigo, status, cliente_nome, subtotal_cents, desconto_cents, total_cents, forma_pagamento, itens, criado_em, pago_cents, pagamentos, repasse_cents
      FROM pedidos WHERE origem = 'pdv' AND vendedor_id = ? AND status != 'cancelado' ORDER BY id DESC`).all(alvo.id);
    // Repasse: o valor gravado na venda (ou ajustado pelo sócio); sem ele, calcula pelo preço de revenda atual dos produtos
    const produtoDe = (id) => db.prepare('SELECT * FROM produtos WHERE id = ?').get(id);
    const repasseDe = (p, itens) => {
      if (p.repasse_cents !== null && p.repasse_cents !== undefined) return { cents: p.repasse_cents, ajustado: true };
      const prods = itens.map((i) => ({ produto: produtoDe(i.produto_id), variacao: i.variacao, quantidade: i.quantidade }));
      return { cents: prods.every((i) => i.produto) ? repasseDosItens(prods) : null, ajustado: false };
    };

    const vendas = [], extrato = [];
    for (const p of pedidos) {
      const pg = pagamentosDaVenda(p);
      const itensVenda = lerJson(p.itens);
      const rep = repasseDe(p, itensVenda);
      if (dentro(p.criado_em)) {
        vendas.push({ codigo: p.codigo, data: p.criado_em, cliente: p.cliente_nome, status: p.status, itens: itensVenda.map((i) => ({ nome: i.nome, variacao: i.variacao, cor: i.cor, quantidade: i.quantidade, preco_cents: i.preco_cents })),
          total_cents: p.total_cents, desconto_cents: p.desconto_cents, pago_cents: pg.pago_cents, saldo_cents: pg.saldo_cents,
          repasse_cents: rep.cents, repasse_ajustado: rep.ajustado, margem_cents: rep.cents === null ? null : p.total_cents - rep.cents });
      }
      for (const x of pg.pagamentos) if (dentro(x.em)) extrato.push({ data: x.em, codigo: p.codigo, cliente: p.cliente_nome, forma: x.forma, tipo: x.tipo, valor_cents: x.valor_cents });
    }
    extrato.sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const soma = (lista, campo) => lista.reduce((s, x) => s + (x[campo] ?? 0), 0);
    sendJson(res, 200, { vendedora: alvo, de, ate, formas: FORMAS_PDV, vendas, extrato,
      resumo: { vendas: vendas.length, vendido_cents: soma(vendas, 'total_cents'), recebido_cents: soma(extrato, 'valor_cents'), a_receber_cents: soma(vendas, 'saldo_cents'),
        repasse_cents: soma(vendas, 'repasse_cents'), margem_cents: soma(vendas, 'margem_cents'), repasse_pendentes: vendas.filter((v) => v.repasse_cents === null).length } });
  });

  // Sócio ajusta o repasse de uma venda da vendedora (vazio = volta a calcular pelo preço de revenda dos produtos)
  r.put('/api/admin/vendas/:codigo/repasse', async (req, res, { params }) => {
    exigirAdmin(req);
    const p = db.prepare("SELECT id FROM pedidos WHERE codigo = ? AND origem = 'pdv'").get(limpar(params.codigo, 40));
    if (!p) throw new HttpError(404, 'Venda não encontrada.');
    const b = await readJson(req);
    const vazio = b.repasse === undefined || b.repasse === null || String(b.repasse).trim() === '';
    const cents = vazio ? null : reais(b.repasse);
    exigir(vazio || (Number.isFinite(cents) && cents >= 0), 'Valor de repasse inválido.');
    db.prepare('UPDATE pedidos SET repasse_cents = ? WHERE id = ?').run(cents, p.id);
    sendJson(res, 200, { ok: true, repasse_cents: cents });
  });

  // ---------- Encomendas de revenda ----------
  r.post('/api/vendas/revenda', async (req, res) => {
    const u = exigirUsuario(req);
    if (u.papel !== 'vendedora') throw new HttpError(403, 'As encomendas de revenda são feitas por um acesso de revenda.');
    const b = await readJson(req);
    exigir(Array.isArray(b.itens) && b.itens.length > 0, 'Adicione pelo menos um item.');
    exigir(b.itens.length <= 50, 'Itens demais numa encomenda só.');
    const itens = b.itens.map((i) => {
      const p = db.prepare('SELECT * FROM produtos WHERE id = ? AND ativo = 1').get(Number(i.produto_id));
      if (!p) throw new HttpError(400, 'Um dos produtos não está mais disponível. Remova-o e tente de novo.');
      exigir(p.preco_revenda_cents !== null, `${p.nome} ainda não tem preço de revenda.`);
      const quantidade = Math.floor(Number(i.quantidade));
      exigir(quantidade >= 1 && quantidade <= 500, `Quantidade inválida para ${p.nome}.`);
      const cores = p.cores ? p.cores.split(',').map((c) => c.trim()).filter(Boolean) : [];
      const cor = cores.length === 1 ? cores[0] : limpar(i.cor, 40);
      if (cores.length) exigir(cores.includes(cor), `Escolha a cor de ${p.nome}.`);
      const variacoes = lerJson(p.variacoes);
      const v = variacoes.find((x) => x.nome === limpar(i.variacao, 60));
      if (variacoes.length) exigir(v, `Escolha ${(p.variacao_rotulo || 'a opção').toLowerCase()} de ${p.nome}.`);
      return {
        produto_id: p.id, nome: p.nome, cor, variacao: v?.nome || '', quantidade,
        preco_cents: precoRevenda(p, v?.nome), preco_loja_cents: v ? v.preco_cents : p.preco_cents,
        imagem: lerJson(p.imagens)[0] ? `/uploads/${lerJson(p.imagens)[0]}` : '',
      };
    });
    const total = itens.reduce((s, i) => s + i.preco_cents * i.quantidade, 0);
    const info = db.prepare('INSERT INTO revenda_pedidos (codigo, usuario_id, itens, total_cents, observacoes) VALUES (?, ?, ?, ?, ?)')
      .run(gerarCodigo('REV'), u.id, JSON.stringify(itens), total, limpar(b.observacoes, 1000));
    const pedido = db.prepare('SELECT * FROM revenda_pedidos WHERE id = ?').get(Number(info.lastInsertRowid));
    emitir('revenda:nova', { pedido, vendedora: u.nome });
    sendJson(res, 201, revendaComItens(pedido));
  });

  // Histórico: a vendedora vê as dela; os sócios veem todas
  r.get('/api/vendas/revenda', (req, res) => {
    const u = exigirUsuario(req);
    const lista = db.prepare(`SELECT r.*, us.nome AS vendedora FROM revenda_pedidos r JOIN usuarios us ON us.id = r.usuario_id
      ${u.papel === 'socio' ? '' : 'WHERE r.usuario_id = ?'} ORDER BY r.id DESC LIMIT 300`).all(...(u.papel === 'socio' ? [] : [u.id]));
    sendJson(res, 200, { pedidos: lista.map(revendaComItens), statusNomes: STATUS_REVENDA });
  });

  // Sócios mudam o status e respondem
  r.put('/api/admin/revenda/:id', async (req, res, { params }) => {
    exigirAdmin(req);
    const atual = db.prepare('SELECT * FROM revenda_pedidos WHERE id = ?').get(Number(params.id));
    if (!atual) throw new HttpError(404, 'Encomenda não encontrada.');
    const b = await readJson(req);
    const status = b.status ?? atual.status;
    exigir(STATUS_REVENDA[status], 'Status inválido.');
    db.prepare("UPDATE revenda_pedidos SET status = ?, resposta = ?, atualizado_em = datetime('now','localtime') WHERE id = ?")
      .run(status, limpar(b.resposta ?? atual.resposta, 1000), atual.id);
    sendJson(res, 200, revendaComItens(db.prepare('SELECT * FROM revenda_pedidos WHERE id = ?').get(atual.id)));
  });
}
