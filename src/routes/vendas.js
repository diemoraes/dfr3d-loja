// PDV (venda no balcão) e encomendas de revenda da vendedora — página /vendas
import { db, gerarCodigo, produtoPublico, registrarHistorico, reservarEstoque, lerJson, dataHoraLocal, STATUS_REVENDA } from '../db.js';
import { sendJson, readJson, HttpError, limpar, soDigitos, exigir, emailValido, cpfValido } from '../http.js';
import { exigirUsuario, exigirAdmin } from '../auth.js';
import { carregarItens, itensDoPedido, subtotalDe, precoRevenda, validarCupom, calcularTotais, descricaoCupom } from '../precos.js';
import { emitir, eventos } from '../eventos.js';

export const FORMAS_PDV = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito' };

const revendaComItens = (r) => ({ ...r, itens: lerJson(r.itens), status_nome: STATUS_REVENDA[r.status] || r.status });

const TIPOS_SACOLA = ['saco', 'embalagem'];

// Venda do PDV cancelada no painel: a encomenda de revenda que ela gerou vira "Recusada" e as sacolas voltam ao estoque
eventos.on('pedido:status', ({ pedido }) => {
  if (pedido.origem !== 'pdv' || pedido.status !== 'cancelado') return;
  db.prepare("UPDATE revenda_pedidos SET status = 'recusada', resposta = 'Venda do PDV cancelada', atualizado_em = datetime('now','localtime') WHERE pedido_codigo = ?").run(pedido.codigo);
  const usados = lerJson(pedido.insumos_usados);
  if (!usados.length) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const i of usados) db.prepare('UPDATE insumos SET estoque = estoque + ? WHERE id = ?').run(i.quantidade, i.insumo_id);
    db.prepare("UPDATE pedidos SET insumos_usados = '[]' WHERE id = ?").run(pedido.id); // não devolve duas vezes
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
});

/**
 * Valores da venda do PDV: preço do banco (de revenda para os acessos de revenda), cupom e desconto manual (só sócios).
 * Cupom de frete grátis não vale no balcão; a revenda já paga o preço de revenda, então não usa cupom.
 */
function valoresDaVenda(u, b) {
  const itens = carregarItens(b.itens); // preço e estoque vêm do banco
  const revendedora = u.papel === 'vendedora';
  const lojaCents = itens.map((i) => i.preco_cents);
  if (revendedora) for (const i of itens) {
    i.preco_cents = precoRevenda(i.produto, i.variacao);
    exigir(i.preco_cents !== null, `${i.produto.nome} ainda não tem preço de revenda.`);
  }
  const subtotal = subtotalDe(itens);
  let cupom = null;
  if (limpar(b.cupom, 40)) {
    exigir(!revendedora, 'Cupom não vale nas vendas da revenda (o valor já é o preço de revenda).');
    cupom = validarCupom(b.cupom, subtotal);
    exigir(cupom.tipo !== 'frete', 'Cupom de frete grátis não vale no PDV.');
  }
  // Pagamento de "balcão": o desconto do Pix da loja online não entra aqui
  const descontoCupom = cupom ? calcularTotais({ itens, cupom, formaPagamento: 'balcao' }).desconto_cupom_cents : 0;
  const manual = Math.round(Number(b.desconto_cents) || 0);
  if (manual) exigir(u.papel === 'socio', 'Só os sócios podem dar desconto no PDV.');
  exigir(manual >= 0 && manual <= subtotal - descontoCupom, 'Desconto inválido.');
  const desconto = descontoCupom + manual;
  return { itens, lojaCents, revendedora, subtotal, cupom, descontoCupom, desconto, total: subtotal - desconto };
}

/** Sacolas/embalagens usadas na venda do PDV: [{insumo_id, quantidade}] validadas. */
function sacolasDaVenda(lista) {
  const sacolas = (Array.isArray(lista) ? lista : []).map((s) => ({ insumo_id: Number(s?.insumo_id), quantidade: Math.floor(Number(s?.quantidade ?? 1)) }))
    .filter((s) => s.insumo_id);
  exigir(sacolas.length <= 5, 'Sacolas demais numa venda.');
  exigir(new Set(sacolas.map((s) => s.insumo_id)).size === sacolas.length, 'A mesma sacola aparece duas vezes.');
  for (const s of sacolas) {
    exigir(s.quantidade >= 1 && s.quantidade <= 100, 'Quantidade de sacolas inválida.');
    const i = db.prepare('SELECT tipo, ativo FROM insumos WHERE id = ?').get(s.insumo_id);
    exigir(i && i.ativo === 1 && TIPOS_SACOLA.includes(i.tipo), 'Sacola não encontrada. Atualize a página.');
  }
  return sacolas;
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
    exigir(telefone.length >= 10, 'Informe o WhatsApp com DDD.');
    exigir(!email || emailValido(email), 'E-mail inválido.');
    exigir(!cpf || cpfValido(cpf), 'CPF inválido.');
    const existente = db.prepare(`SELECT id, nome, telefone, email FROM clientes WHERE telefone = ? ${email ? 'OR email = ?' : ''} ${cpf ? 'OR cpf = ?' : ''} LIMIT 1`)
      .get(telefone, ...(email ? [email] : []), ...(cpf ? [cpf] : []));
    if (existente) return sendJson(res, 200, { ...clienteParaVenda(existente, u), existente: true });
    const id = Number(db.prepare('INSERT INTO clientes (nome, telefone, email, cpf) VALUES (?, ?, ?, ?)').run(nome, telefone, email || null, cpf).lastInsertRowid);
    sendJson(res, 201, clienteParaVenda(db.prepare('SELECT id, nome, telefone, email FROM clientes WHERE id = ?').get(id), u));
  });

  // Sacolas/embalagens cadastradas nos insumos (para escolher na venda)
  r.get('/api/vendas/sacolas', (req, res) => {
    exigirUsuario(req);
    sendJson(res, 200, db.prepare(`SELECT id, nome, cor, estoque FROM insumos WHERE ativo = 1 AND tipo IN ('saco', 'embalagem') ORDER BY nome`).all());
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
    const sacolas = sacolasDaVenda(b.sacolas);
    const cliente = b.cliente_id ? db.prepare('SELECT * FROM clientes WHERE id = ?').get(Number(b.cliente_id)) : null;
    exigir(!b.cliente_id || cliente, 'Cliente não encontrado. Busque de novo.');
    const codigo = gerarCodigo('PDV');

    db.exec('BEGIN IMMEDIATE');
    let pedidoId, alterados;
    try {
      alterados = reservarEstoque(itensPedido);
      const info = db.prepare(`INSERT INTO pedidos
        (codigo, status, origem, cliente_nome, cliente_email, cliente_telefone, entrega_tipo, entrega_servico, frete_cents,
         subtotal_cents, desconto_cents, total_cents, itens, observacoes, forma_pagamento, vendedor_id, estoque_baixado, insumos_usados, cupom, cupom_contado,
         cliente_id, cliente_cpf)
        VALUES (?, 'entregue', 'pdv', ?, ?, ?, 'retirada', 'Venda no balcão (PDV)', 0, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`).run(
        codigo, cliente?.nome || limpar(b.cliente_nome, 120) || 'Venda no balcão', cliente?.email || '',
        cliente?.telefone || soDigitos(b.cliente_telefone).slice(0, 13),
        subtotal, desconto, total, JSON.stringify(itensPedido), limpar(b.observacoes, 1000), b.forma_pagamento, u.id, JSON.stringify(sacolas),
        cupom?.codigo || '', cupom ? 1 : 0, cliente?.id ?? null, cliente?.cpf || '',
      );
      if (cupom) db.prepare('UPDATE cupons SET usos = usos + 1 WHERE codigo = ?').run(cupom.codigo);
      for (const s of sacolas) db.prepare('UPDATE insumos SET estoque = estoque - ? WHERE id = ?').run(s.quantidade, s.insumo_id);
      pedidoId = Number(info.lastInsertRowid);
      registrarHistorico(pedidoId, 'entregue', `Venda no PDV por ${u.nome} (${FORMAS_PDV[b.forma_pagamento]})${revendedora ? ' — preço de revenda' : ''}`);
      if (revendedora) {
        const itensRevenda = itensPedido.map((i, n) => ({ produto_id: i.produto_id, nome: i.nome, cor: i.cor, variacao: i.variacao, personalizacao: i.personalizacao,
          quantidade: i.quantidade, preco_cents: i.preco_cents, preco_loja_cents: lojaCents[n], imagem: i.imagem }));
        db.prepare("INSERT INTO revenda_pedidos (codigo, usuario_id, status, itens, total_cents, observacoes, pedido_codigo) VALUES (?, ?, 'entregue', ?, ?, ?, ?)")
          .run(gerarCodigo('REV'), u.id, JSON.stringify(itensRevenda), subtotal, [`Venda no PDV ${codigo} (${FORMAS_PDV[b.forma_pagamento]})`, limpar(b.observacoes, 900)].filter(Boolean).join(' · '), codigo);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    if (alterados.length) emitir('estoque:alterado', alterados);
    sendJson(res, 201, { codigo, pedido_id: pedidoId, total_cents: total });
  });

  // Vendas recentes do PDV e o caixa do dia (vendedora vê só as dela)
  r.get('/api/vendas/pdv', (req, res) => {
    const u = exigirUsuario(req);
    const filtro = u.papel === 'socio' ? '' : ' AND p.vendedor_id = ?';
    const args = u.papel === 'socio' ? [] : [u.id];
    const vendas = db.prepare(`SELECT p.id, p.codigo, p.status, p.cliente_nome, p.total_cents, p.desconto_cents, p.forma_pagamento, p.itens, p.criado_em, us.nome AS vendedor
      FROM pedidos p LEFT JOIN usuarios us ON us.id = p.vendedor_id WHERE p.origem = 'pdv'${filtro} ORDER BY p.id DESC LIMIT 100`).all(...args)
      .map((v) => ({ ...v, itens: lerJson(v.itens) }));
    const hoje = db.prepare(`SELECT p.forma_pagamento, COUNT(*) n, COALESCE(SUM(p.total_cents), 0) total FROM pedidos p
      WHERE p.origem = 'pdv' AND p.status != 'cancelado' AND p.criado_em >= ?${filtro} GROUP BY p.forma_pagamento`)
      .all(`${dataHoraLocal().slice(0, 10)} 00:00:00`, ...args);
    sendJson(res, 200, { vendas, hoje, formas: FORMAS_PDV });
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
      const cor = limpar(i.cor, 40);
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
