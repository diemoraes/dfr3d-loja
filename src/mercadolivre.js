// Sincronização de estoque com o Mercado Livre
// - Venda no site  → atualiza a quantidade do anúncio no ML
// - Venda no ML    → baixa o estoque no site (via notificação "orders_v2")
// Só vale para produtos com estoque controlado (não "sob demanda") e vinculados a um anúncio (MLB...).
import { config } from './config.js';
import { db, lerAjuste, salvarAjuste, ajustarGradeAoTotal } from './db.js';
import { eventos, emitir } from './eventos.js';
import { HttpError } from './http.js';
import { normalizar } from './catalogo.js';
import { precoMercadoLivreDoSite, planejarPrecoML } from './preco-automatico.js';

const API = 'https://api.mercadolibre.com';
export const mlConfigurado = () => Boolean(config.mercadoLivre.clientId && config.mercadoLivre.clientSecret);
const redirectUri = () => `${config.baseUrl}/api/admin/ml/callback`;

// ---------- Contas conectadas (multi-conta) ----------
// Antes havia um único token guardado em `ml_tokens`. Agora as contas ficam na lista
// `ml_contas` em ajustes: [{user_id, apelido, access_token, refresh_token, expira, principal}].
// O app do ML é o mesmo para todas (um app autoriza vários usuários); só o token muda.
// A migração abaixo roda sozinha no primeiro acesso e não pede reconexão.
function migrarVinculosLegados(userId) {
  // Atribui os códigos já salvos em produtos.ml_item_id à conta migrada. Só roda quando
  // a tabela está vazia (primeira vez); vínculos criados depois não são tocados.
  if (db.prepare('SELECT COUNT(*) n FROM ml_vinculos').get().n) return;
  for (const p of db.prepare("SELECT id, ml_item_id FROM produtos WHERE ml_item_id != ''").all()) {
    for (const id of idsDoProduto(p.ml_item_id)) {
      db.prepare('INSERT INTO ml_vinculos (produto_id, ml_item_id, conta_user_id) VALUES (?, ?, ?)').run(p.id, id, String(userId));
    }
  }
}
function migrarContasLegadas() {
  const atuais = lerAjuste('ml_contas', []);
  if (Array.isArray(atuais) && atuais.length) return;
  const legado = lerAjuste('ml_tokens');
  if (!legado || !legado.user_id) return;
  const conta = { user_id: legado.user_id, apelido: '', access_token: legado.access_token, refresh_token: legado.refresh_token, expira: legado.expira, principal: true };
  salvarAjuste('ml_contas', [conta]);
  db.prepare("DELETE FROM ajustes WHERE chave = 'ml_tokens'").run();
  migrarVinculosLegados(legado.user_id);
}
/** Lista de contas conectadas (após migrar o token único antigo, se houver). */
export function lerContas() {
  migrarContasLegadas();
  const contas = lerAjuste('ml_contas', []);
  return Array.isArray(contas) ? contas : [];
}
export const mlConectado = () => lerContas().length > 0;
/** Conta principal (padrão da importação e referência de preço); sem ela, a primeira da lista. */
export function contaPrincipal() {
  const contas = lerContas();
  return contas.find((c) => c.principal) || contas[0] || null;
}
/** Resolve a conta pedida (por user_id) ou a principal quando não informada. */
export function resolverConta(contaUserId) {
  const contas = lerContas();
  if (contaUserId === undefined || contaUserId === null || contaUserId === '') {
    const principal = contaPrincipal();
    if (!principal) throw new HttpError(400, 'Mercado Livre não conectado.');
    return principal;
  }
  const conta = contas.find((c) => String(c.user_id) === String(contaUserId));
  if (!conta) throw new HttpError(400, 'Conta do Mercado Livre não encontrada.');
  return conta;
}
/** Marca uma conta conectada como principal (só uma por vez). */
export function definirPrincipal(userId) {
  const contas = lerContas();
  if (!contas.some((c) => String(c.user_id) === String(userId))) throw new HttpError(400, 'Conta do Mercado Livre não encontrada.');
  salvarAjuste('ml_contas', contas.map((c) => ({ ...c, principal: String(c.user_id) === String(userId) })));
}

export function urlAutorizacao(state) {
  const q = new URLSearchParams({ response_type: 'code', client_id: config.mercadoLivre.clientId, redirect_uri: redirectUri(), state });
  return `https://auth.mercadolivre.com.br/authorization?${q}`;
}

// Troca o código (ou o refresh_token) por tokens novos. Não salva nada: quem salva é
// conectar() (adiciona/atualiza a conta) ou token() (atualiza a conta após o refresh).
async function pedirToken(params) {
  const res = await fetch(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: config.mercadoLivre.clientId, client_secret: config.mercadoLivre.clientSecret, ...params }),
    signal: AbortSignal.timeout(15000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Mercado Livre recusou a conexão: ${d.message || res.status}`);
  return { access_token: d.access_token, refresh_token: d.refresh_token, user_id: d.user_id, expira: Date.now() + (d.expires_in - 300) * 1000 };
}

/** Conecta uma conta: ADICIONA à lista (ou atualiza o token se o user_id já existir). */
export async function conectar(code) {
  const tokens = await pedirToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  const contas = lerContas();
  const existente = contas.find((c) => String(c.user_id) === String(tokens.user_id));
  let conta;
  if (existente) {
    conta = { ...existente, access_token: tokens.access_token, refresh_token: tokens.refresh_token, expira: tokens.expira };
    salvarAjuste('ml_contas', contas.map((c) => (String(c.user_id) === String(tokens.user_id) ? conta : c)));
  } else {
    conta = { user_id: tokens.user_id, apelido: '', access_token: tokens.access_token, refresh_token: tokens.refresh_token, expira: tokens.expira, principal: contas.length === 0 };
    salvarAjuste('ml_contas', [...contas, conta]);
  }
  // Preenche o apelido da conta (não bloqueia a conexão se a leitura falhar)
  try {
    const u = await ml(`/users/${conta.user_id}`, {}, conta.user_id);
    if (u.nickname) {
      conta = { ...conta, apelido: u.nickname };
      salvarAjuste('ml_contas', lerContas().map((c) => (String(c.user_id) === String(conta.user_id) ? conta : c)));
    }
  } catch { /* mantém o apelido vazio; aparece o ID no painel */ }
  return conta;
}

/** Desconecta UMA conta (sem argumento: a principal). Os vínculos dela ficam no banco e o
 *  estoque deixa de ser enviado àqueles anúncios até a conta ser reconectada. */
export function desconectar(userId) {
  const contas = lerContas();
  const alvo = userId === undefined || userId === null || userId === ''
    ? contaPrincipal()
    : contas.find((c) => String(c.user_id) === String(userId));
  if (!alvo) return;
  let restantes = contas.filter((c) => String(c.user_id) !== String(alvo.user_id));
  if (restantes.length && !restantes.some((c) => c.principal)) restantes = [{ ...restantes[0], principal: true }, ...restantes.slice(1)];
  salvarAjuste('ml_contas', restantes);
}

async function token(contaUserId) {
  const conta = resolverConta(contaUserId);
  if (Date.now() > conta.expira) {
    const novos = await pedirToken({ grant_type: 'refresh_token', refresh_token: conta.refresh_token });
    const atualizada = { ...conta, access_token: novos.access_token, refresh_token: novos.refresh_token, expira: novos.expira };
    salvarAjuste('ml_contas', lerContas().map((c) => (String(c.user_id) === String(conta.user_id) ? atualizada : c)));
    return atualizada;
  }
  return conta;
}

async function ml(caminho, opcoes = {}, contaUserId) {
  const t = await token(contaUserId);
  const res = await fetch(API + caminho, {
    ...opcoes,
    headers: { Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Guarda o status do ML no erro: quem chama precisa distinguir 403 (anúncio de outra
    // conta) de 404 (anúncio inexistente) e de outros erros. A mensagem continua a mesma.
    const erro = new HttpError(502, `Mercado Livre: ${d.message || d.error || res.status}`);
    erro.mlStatus = res.status;
    throw erro;
  }
  return d;
}

/** Lista as contas conectadas com apelido atualizado (erro por conta, sem derrubar as outras). */
export async function contasML() {
  const lista = [];
  for (const c of lerContas()) {
    try {
      const u = await ml(`/users/${c.user_id}`, {}, c.user_id);
      const apelido = u.nickname || c.apelido || '';
      if (apelido !== c.apelido) {
        salvarAjuste('ml_contas', lerContas().map((x) => (String(x.user_id) === String(c.user_id) ? { ...x, apelido } : x)));
      }
      lista.push({ id: c.user_id, apelido, principal: !!c.principal, expira: c.expira });
    } catch (e) {
      lista.push({ id: c.user_id, apelido: c.apelido || '', principal: !!c.principal, expira: c.expira, erro: e.message });
    }
  }
  return lista;
}

/** Conta principal (ou a pedida) com apelido; null sem nenhuma conta. Compat: o payload antigo de Integrações usava `conta`. */
export async function contaML(userId) {
  const contas = await contasML();
  if (userId === undefined || userId === null || userId === '') return contas.find((c) => c.principal) || contas[0] || null;
  return contas.find((c) => String(c.id) === String(userId)) || null;
}

/** Lê um anúncio pelo código. Sem conta pedida, tenta a principal primeiro e, se ela
 *  devolver 403 (o anúncio é da outra conta conectada), tenta as demais contas antes de
 *  desistir — o "Verificar" da ficha não pode depender de qual conta é a principal.
 *  Com conta pedida, o comportamento é o de antes (só ela). O erro final, quando nenhuma
 *  conta lê o anúncio, é o da principal, para a mensagem não mudar nesses casos. */
export async function lerAnuncio(itemId, contaUserId) {
  const ler = async (conta) => {
    const it = await ml(`/items/${encodeURIComponent(itemId)}`, {}, conta);
    const dona = it.seller_id ? lerContas().find((c) => String(c.user_id) === String(it.seller_id)) : null;
    return { id: it.id, titulo: it.title, quantidade: it.available_quantity, status: it.status, link: it.permalink, tem_variacoes: (it.variations || []).length > 0,
      vendedor_id: it.seller_id || null, conta: dona ? { id: dona.user_id, apelido: dona.apelido || '' } : null };
  };
    if (contaUserId !== undefined && contaUserId !== null && contaUserId !== '') return ler(contaUserId);
  const principal = contaPrincipal();
  if (!principal) throw new HttpError(400, 'Mercado Livre não conectado.');
  try { return await ler(principal.user_id); }
  catch (e) {
    if (e.mlStatus !== 403) throw e;
    for (const c of lerContas()) {
      if (String(c.user_id) === String(principal.user_id)) continue;
      try { return await ler(c.user_id); } catch (e2) { if (e2.mlStatus !== 403) throw e2; }
    }
    throw e;
  }
}

/** Um produto pode estar ligado a mais de um anúncio (cores importadas juntas como 1 produto só). */
export const idsDoProduto = (mlItemId) => String(mlItemId || '').split(',').map((s) => s.trim()).filter(Boolean);

// ---------- Vínculos produto ↔ anúncio ↔ conta (tabela ml_vinculos) ----------
// A coluna produtos.ml_item_id continua existindo (transição) e é mantida como a união
// dos códigos do produto, mas a fonte por conta é ml_vinculos: sem ela não dá para saber
// com qual token atualizar cada anúncio.
/** Vínculos de um produto: [{ml_item_id, conta_user_id}]. */
export function vinculosDoProduto(produtoId) {
  return db.prepare('SELECT ml_item_id, conta_user_id FROM ml_vinculos WHERE produto_id = ? ORDER BY id').all(produtoId);
}
/** Grava vínculos (sem duplicar) e mantém a coluna ml_item_id como a união dos códigos. */
export function gravarVinculos(produtoId, ids, contaUserId) {
  const existentes = new Set(vinculosDoProduto(produtoId).map((v) => v.ml_item_id));
  for (const id of ids) {
    if (!existentes.has(id)) db.prepare('INSERT INTO ml_vinculos (produto_id, ml_item_id, conta_user_id) VALUES (?, ?, ?)').run(produtoId, id, String(contaUserId));
  }
  const p = db.prepare('SELECT ml_item_id FROM produtos WHERE id = ?').get(produtoId);
  const todos = [...new Set([...idsDoProduto(p?.ml_item_id), ...ids])];
  db.prepare('UPDATE produtos SET ml_item_id = ? WHERE id = ?').run(todos.join(','), produtoId);
}
/** Redefine os vínculos de um produto a partir dos códigos digitados na ficha (ou na importação):
 *  códigos removidos perdem o vínculo; códigos novos são atribuídos à conta padrão (principal);
 *  códigos que já tinham vínculo mantêm a conta deles. */
export function definirVinculos(produtoId, codigos, contaPadraoUserId) {
  const padrao = resolverConta(contaPadraoUserId);
  const atuais = vinculosDoProduto(produtoId);
  const contaPorId = new Map(atuais.map((v) => [v.ml_item_id, v.conta_user_id]));
  for (const v of atuais) {
    if (!codigos.includes(v.ml_item_id)) db.prepare('DELETE FROM ml_vinculos WHERE produto_id = ? AND ml_item_id = ?').run(produtoId, v.ml_item_id);
  }
  for (const id of codigos) {
    if (!contaPorId.has(id)) db.prepare('INSERT INTO ml_vinculos (produto_id, ml_item_id, conta_user_id) VALUES (?, ?, ?)').run(produtoId, id, String(padrao.user_id));
  }
  db.prepare('UPDATE produtos SET ml_item_id = ? WHERE id = ?').run(codigos.join(','), produtoId);
}
/** Apaga todos os vínculos de um produto (ao excluir o produto). */
export function removerVinculosProduto(produtoId) {
  db.prepare('DELETE FROM ml_vinculos WHERE produto_id = ?').run(produtoId);
}

async function enviarEstoqueParaAnuncio(itemId, quantidade, contaUserId) {
  const it = await ml(`/items/${itemId}`, {}, contaUserId);
  if ((it.variations || []).length) {
    // Anúncio com variações: aplica a mesma quantidade a todas (ajuste fino no ML se precisar)
    await ml(`/items/${itemId}`, { method: 'PUT', body: JSON.stringify({ variations: it.variations.map((v) => ({ id: v.id, available_quantity: quantidade })) }) }, contaUserId);
  } else if (quantidade === 0) {
    await ml(`/items/${itemId}`, { method: 'PUT', body: JSON.stringify({ available_quantity: 0 }) }, contaUserId).catch(async () => {
      await ml(`/items/${itemId}`, { method: 'PUT', body: JSON.stringify({ status: 'paused' }) }, contaUserId);
    });
  } else {
    await ml(`/items/${itemId}`, { method: 'PUT', body: JSON.stringify({ available_quantity: quantidade, ...(it.status === 'paused' ? { status: 'active' } : {}) }) }, contaUserId);
  }
}

/** Envia o estoque do site para o(s) anúncio(s) ligados ao produto (a mesma quantidade para
 *  cada cor/anúncio), cada um com o token da conta dona do código. Tenta todos os vínculos e
 *  junta os erros no fim, em vez de parar no primeiro. */
export async function enviarEstoque(produto) {
  if (!produto || produto.estoque === null || !mlConectado()) return;
  const quantidade = Math.max(produto.estoque, 0);
  // Fonte principal: vínculos (dizem a conta de cada código). Transição: produtos sem
  // vínculo ainda usam a coluna, com a conta principal.
  let vinculos = vinculosDoProduto(produto.id);
  if (!vinculos.length) {
    const principal = contaPrincipal();
    if (!principal) return;
    vinculos = idsDoProduto(produto.ml_item_id).map((id) => ({ ml_item_id: id, conta_user_id: principal.user_id }));
  }
  if (!vinculos.length) return;
  const erros = [];
  for (const v of vinculos) {
    try { await enviarEstoqueParaAnuncio(v.ml_item_id, quantidade, v.conta_user_id); }
    catch (e) { erros.push(`${v.ml_item_id}: ${e.message}`); }
  }
  if (erros.length) throw new Error(erros.join('; '));
}

/** Preço do anúncio a partir do preço do site (inverso do desconto de importação). */
export const precoMLDoSite = (precoSiteCents) => precoMercadoLivreDoSite(precoSiteCents, config.mlDescontoImportacaoPct ?? 15);

/**
 * Atualiza o preço dos anúncios vinculados quando o preço do site muda (chamado
 * ao salvar a ficha no painel). Cada código usa o token da conta dona, como no
 * estoque. TRAVA: só atualiza anúncio/variação cujo preço atual seja o esperado
 * a partir do preço ANTIGO do site; divergente é pulado e reportado, nunca
 * sobrescrito. Não lança: devolve o resultado por anúncio para o painel mostrar.
 */
export async function atualizarPrecoProdutoML(produto, produtoAntigo) {
  const comVariacoes = (p) => ({ preco_cents: p.preco_cents,
    variacoes: (() => { try { return JSON.parse(p.variacoes || '[]'); } catch { return []; } })() });
  const precoNovo = precoMLDoSite(produto.preco_cents);
  if (!mlConectado()) return { status: 'pulado', preco_cents: precoNovo, mensagem: 'Mercado Livre não conectado — preço não atualizado' };
  let vinculos = vinculosDoProduto(produto.id);
  if (!vinculos.length) {
    const principal = contaPrincipal();
    if (!principal) return { status: 'pulado', preco_cents: precoNovo, mensagem: 'Mercado Livre não conectado — preço não atualizado' };
    vinculos = idsDoProduto(produto.ml_item_id).map((id) => ({ ml_item_id: id, conta_user_id: principal.user_id }));
  }
  if (!vinculos.length) return { status: 'pulado', preco_cents: precoNovo, mensagem: 'sem anúncio vinculado — preço não atualizado' };

  const atualizarUm = async (v) => {
    try {
      const item = await ml(`/items/${encodeURIComponent(v.ml_item_id)}`, {}, v.conta_user_id);
      const plano = planejarPrecoML(item, comVariacoes(produtoAntigo), comVariacoes(produto), config.mlDescontoImportacaoPct ?? 15);
      if (!plano.atualizar) return { id: v.ml_item_id, status: 'pulado', motivo: plano.motivo };
      await ml(`/items/${encodeURIComponent(v.ml_item_id)}`, { method: 'PUT', body: JSON.stringify(plano.corpo) }, v.conta_user_id);
      return { id: v.ml_item_id, status: 'atualizado', preco_cents: plano.preco_novo_cents,
        ...(plano.variacoes_puladas ? { motivo: `${plano.variacoes_puladas} variação(ões) com preço divergente não alterada(s)` } : {}) };
    } catch (e) {
      return { id: v.ml_item_id, status: 'erro', motivo: e.message };
    }
  };
  // Em lotes de 5 (produto com 18 anúncios não pode travar o salvamento em série)
  const detalhes = [];
  for (let i = 0; i < vinculos.length; i += 5) {
    detalhes.push(...await Promise.all(vinculos.slice(i, i + 5).map(atualizarUm)));
  }
  const atualizados = detalhes.filter((d) => d.status === 'atualizado').length;
  const pulados = detalhes.filter((d) => d.status === 'pulado').length;
  const erros = detalhes.filter((d) => d.status === 'erro').length;
  const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  if (atualizados === detalhes.length) {
    return { status: 'atualizado', preco_cents: precoNovo, detalhes,
      mensagem: detalhes.length > 1 ? `${atualizados} anúncios atualizados para ${brl(precoNovo)}` : `atualizado para ${brl(precoNovo)}` };
  }
  if (atualizados > 0) {
    return { status: 'parcial', preco_cents: precoNovo, detalhes,
      mensagem: `${atualizados} de ${detalhes.length} anúncio(s) atualizado(s) para ${brl(precoNovo)}${pulados ? ` · ${pulados} pulado(s) por preço divergente` : ''}${erros ? ` · ${erros} com erro` : ''}` };
  }
  if (erros && !pulados) return { status: 'erro', preco_cents: precoNovo, detalhes, mensagem: detalhes[0].motivo };
  return { status: 'pulado', preco_cents: precoNovo, detalhes,
    mensagem: detalhes.length === 1 ? detalhes[0].motivo : `${pulados} anúncio(s) com preço divergente da regra — não alterado(s)${erros ? ` · ${erros} com erro` : ''}` };
}

/** Notificação do ML: uma venda lá baixa o estoque aqui (cada pedido só uma vez).
 *  O webhook é único (um app, uma URL) e recebe as vendas de todas as contas conectadas:
 *  o token usado é o da conta dona da venda (corpo.user_id); usuário desconhecido é ignorado. */
export async function processarNotificacao(corpo) {
  if (corpo.topic !== 'orders_v2' || !corpo.resource) return;
  const conta = lerContas().find((c) => String(c.user_id) === String(corpo.user_id));
  if (!conta) return;
  const pedido = await ml(corpo.resource, {}, conta.user_id);
  if (pedido.status !== 'paid') return;
  const processados = lerAjuste('ml_pedidos_processados', []);
  if (processados.includes(pedido.id)) return;
  const alterados = [], vendidos = [], faltam = [];
  for (const item of pedido.order_items || []) {
    // produto pode estar ligado a mais de um anúncio (cores importadas juntas, nas duas contas)
    const vinc = db.prepare('SELECT produto_id FROM ml_vinculos WHERE ml_item_id = ?').get(item.item.id);
    let p = vinc ? db.prepare('SELECT * FROM produtos WHERE id = ?').get(vinc.produto_id) : null;
    if (!p) {
      // Transição: sem vínculo, procura pela coluna como antes
      p = db.prepare("SELECT * FROM produtos WHERE ml_item_id != ''").all()
        .find((x) => idsDoProduto(x.ml_item_id).includes(item.item.id));
    }
    if (!p) continue;
    // Vendido sem peça pronta (feito sob demanda, ou estoque menor que a venda): vai para a fila de prioridade da produção
    const cor = (item.item.variation_attributes || []).map((v) => v.value_name).filter(Boolean).join(' / ');
    const falta = p.estoque === null ? item.quantity : Math.max(item.quantity - Math.max(p.estoque, 0), 0);
    if (falta) faltam.push({ nome: p.nome, quantidade: falta, cor });
    if (p.estoque === null) continue;
    db.prepare('UPDATE produtos SET estoque = MAX(estoque - ?, 0) WHERE id = ?').run(item.quantity, p.id);
    ajustarGradeAoTotal(p.id); // produto com estoque por tamanho/cor: tira do que tem mais
    alterados.push(p.id);
    vendidos.push({ nome: p.nome, quantidade: item.quantity, restante: Math.max(p.estoque - item.quantity, 0) });
  }
  salvarAjuste('ml_pedidos_processados', [pedido.id, ...processados].slice(0, 500));
  if (alterados.length) console.log(`Mercado Livre: venda ${pedido.id} baixou estoque de ${alterados.length} produto(s).`);
  if (vendidos.length) emitir('ml:venda', { pedidoMl: pedido.id, itens: vendidos });
  if (faltam.length) emitir('ml:producao', { pedidoMl: pedido.id, itens: faltam });
  emitir('estoque:alterado:ml', alterados);
}

// Venda/cancelamento no site → atualiza o anúncio
async function sincronizarAnuncios(ids) {
  if (!mlConectado()) return;
  for (const id of new Set(ids)) {
    const p = db.prepare('SELECT * FROM produtos WHERE id = ?').get(id);
    if (p?.ml_item_id) await enviarEstoque(p).catch((e) => console.error(`ML estoque ${p.ml_item_id}:`, e.message));
  }
}
eventos.on('estoque:alterado', sincronizarAnuncios);   // venda/cancelamento no site
eventos.on('estoque:sincronizar', sincronizarAnuncios); // ajuste de estoque no painel

// ---------- Importação de anúncios → produtos da loja ----------

// O Mercado Livre tem uma árvore de categorias bem mais granular do que o menu da loja
// (ex.: "Suportes para Celulares", "Enfeites para Árvores"), e o filtro do menu compara o
// texto exato — por isso um anúncio importado direto nunca aparecia em "Natal", "Chaveiros"
// etc. Aqui a gente classifica pelo título do anúncio (e pela categoria do ML, como reforço)
// numa das categorias que já existem no menu da loja.
const REGRAS_CATEGORIA = [
  ['Natal', ['natal', 'noel', 'natalino', 'advento']],
  ['Chaveiros', ['chaveiro']],
  ['Geek e Games', [
    'playstation', 'ps5', 'ps4', 'xbox', 'nintendo', 'kratos', 'god of war', 'alexa', 'echo dot',
    'celular', 'notebook', 'fone de ouvido', 'headset', 'figura de acao', 'figurinha', 'colecionave',
    'apple watch', 'magic mouse', 'controle remoto', 'controles remotos', 'geek', 'gamer',
  ]],
  ['Utilidades', ['organizador', 'organizadora', 'porta ovos', 'porta copos', 'painel', 'bancada', 'cozinha', 'banheiro', 'cabo']],
  ['Decoração', ['vaso', 'luminaria', 'quadro', 'decorativ', 'enfeite', 'estatueta', 'bandeja']],
  ['Personalizados', ['personalizado', 'personalizada', 'com foto', 'gravado a laser']],
];
/** Escolhe a categoria do menu da loja mais próxima do anúncio, pelo título e pela categoria do ML. */
export function categoriaDaLoja(tituloAnuncio, nomeCategoriaMl = '') {
  const texto = normalizar(`${tituloAnuncio} ${nomeCategoriaMl}`);
  for (const [categoria, palavras] of REGRAS_CATEGORIA) {
    if (palavras.some((p) => texto.includes(normalizar(p)))) return categoria;
  }
  if (texto.includes('suporte')) return 'Utilidades'; // genérico, sem outro sinal mais específico
  return 'Presentes';
}

// Vários anúncios do mesmo produto, um para cada cor, têm o mesmo título com a cor só no final
// ("... Colmeia 3d Vermelho" / "... Colmeia 3d Verde"). Ao importar, eles viram 1 produto só com
// as cores na ficha — igual ao Mercado Livre — em vez de 3 produtos "duplicados".
const CORES_CONHECIDAS = ['vermelho', 'verde', 'azul', 'amarelo', 'branco', 'preto', 'rosa', 'roxo', 'laranja', 'cinza', 'marrom', 'dourado', 'prateado', 'bege', 'turquesa', 'vinho'];
/** Separa a última palavra do título quando é uma cor conhecida. */
export function baseSemCor(titulo) {
  const partes = String(titulo || '').trim().split(/\s+/);
  const ultima = partes[partes.length - 1] || '';
  if (partes.length > 1 && CORES_CONHECIDAS.includes(normalizar(ultima))) return { base: partes.slice(0, -1).join(' '), cor: ultima };
  return { base: String(titulo || '').trim(), cor: '' };
}

/**
 * Preço de venda no site a partir do preço do anúncio: aplica o desconto de importação
  * configurado (padrão 15%) e arredondado para o valor comercial terminado em ,90 mais próximo.
   * Ex.: R$ 29,99 com 15% -> R$ 25,49 -> R$ 25,90. Exportado para testes.
    */
export function precoSite(precoCents) {
    const pct = config.mlDescontoImportacaoPct ?? 15;
    const comDesconto = Math.round(precoCents * (100 - pct) / 100);
    const arredondado = Math.round((comDesconto - 90) / 100) * 100 + 90;
    return Math.max(90, arredondado);
}
/** Converte um anúncio do ML em dados prontos para a tabela produtos (sem tocar no banco). Exportado para testes. */
export function anuncioParaProduto(it, descricao = '', nomeCategoria = '') {
  const attr = (id) => (it.attributes || []).find((a) => a.id === id)?.value_name || '';
  // Peso e medidas: vêm em shipping.dimensions ("AxLxC,peso" em cm e g) ou nos atributos do pacote
  let peso = 0, alt = 0, larg = 0, comp = 0;
  const dim = /^(\d+(?:[.,]\d+)?)x(\d+(?:[.,]\d+)?)x(\d+(?:[.,]\d+)?),(\d+(?:[.,]\d+)?)$/.exec(it.shipping?.dimensions || '');
  const n = (s) => parseFloat(String(s).replace(',', '.')) || 0;
  if (dim) { alt = n(dim[1]); larg = n(dim[2]); comp = n(dim[3]); peso = n(dim[4]); }
  const medida = (id) => { const m = /^(\d+(?:[.,]\d+)?)\s*(g|kg|cm|mm|m)?$/i.exec(attr(id).trim()); if (!m) return 0; const v = n(m[1]); const u = (m[2] || '').toLowerCase(); return u === 'kg' ? v * 1000 : u === 'mm' ? v / 10 : u === 'm' ? v * 100 : v; };
  peso = peso || medida('PACKAGE_WEIGHT') || medida('WEIGHT');
  alt = alt || medida('PACKAGE_HEIGHT') || medida('HEIGHT');
  larg = larg || medida('PACKAGE_WIDTH') || medida('WIDTH');
  comp = comp || medida('PACKAGE_LENGTH') || medida('LENGTH');

  // Variações (ex.: Cor, Tamanho) → opções com preço; cores viram a lista de cores do produto
  const vars = it.variations || [];
  const variacoes = vars.map((v) => ({
    nome: (v.attribute_combinations || []).map((c) => c.value_name).filter(Boolean).join(' / ').slice(0, 60) || `Opção ${v.id}`,
    preco_cents: precoSite(Math.round((v.price ?? it.price) * 100)),
    estoque: v.available_quantity ?? 0,
  }));
  const rotulo = vars[0]?.attribute_combinations?.map((c) => c.name).filter(Boolean).join(' / ').slice(0, 30) || 'Tamanho';
  const cores = [...new Set(vars.flatMap((v) => (v.attribute_combinations || []).filter((c) => /cor|color/i.test(c.id || c.name || '')).map((c) => c.value_name)).filter(Boolean))];
  const precos = variacoes.map((v) => v.preco_cents);
  const precoUnico = precos.length && precos.every((p) => p === precos[0]);
  const estoque = vars.length ? variacoes.reduce((s, v) => s + v.estoque, 0) : (it.available_quantity ?? 0);

  return {
    nome: String(it.title || '').slice(0, 120),
    descricao: String(descricao || '').slice(0, 5000),
    categoria: categoriaDaLoja(it.title || '', nomeCategoria),
    preco_cents: precoSite(Math.round((it.price || 0) * 100)),
    estoque,
    prazo_dias: 2,
    cores: cores.join(', ').slice(0, 400),
    peso_g: Math.max(1, Math.round(peso) || 200),
    largura_cm: Math.max(1, Math.round(larg) || 10),
    altura_cm: Math.max(1, Math.round(alt) || 10),
    comprimento_cm: Math.max(1, Math.round(comp) || 10),
    ativo: it.status === 'active' ? 1 : 0,
    destaque: 0,
    // Opções só fazem sentido se os preços diferem; se são iguais, viram só "cores" (quando for cor) e não poluem a ficha
    variacoes: JSON.stringify(precoUnico ? [] : variacoes.map(({ nome, preco_cents }) => ({ nome, preco_cents }))),
    variacao_rotulo: rotulo,
    personalizacao: '',
    personalizacao_max: 20,
    personalizacao_campos: '[]',
    ml_item_id: it.id,
    promo_pct: 0,
    promo_ate: '',
    fotos: (it.pictures || []).map((p) => p.secure_url || p.url).filter(Boolean).slice(0, 10),
    link: it.permalink,
    status_ml: it.status,
  };
}

/** Lista os anúncios da conta pedida (padrão: principal), com miniatura e se já foram importados.
 *  `existe_no_site` = o produto já existe no site com o mesmo título-base, mas este anúncio
 *  ainda não está vinculado a ele (importar vai só vincular, sem duplicar). */
export async function listarAnuncios(contaUserId) {
  const conta = resolverConta(contaUserId);
  const t = await token(conta.user_id);
  const ids = [];
  for (const status of ['active', 'paused']) {
    // Listagem com search_type=scan e scroll_id (expira em 5 min, por isso o laço é sequencial).
    let scrollId;
    for (;;) {
      let caminho = `/users/${t.user_id}/items/search?search_type=scan&status=${status}&limit=100`;
      if (scrollId) caminho += `&scroll_id=${encodeURIComponent(scrollId)}`;
      const r = await ml(caminho, {}, conta.user_id);
      const pagina = r.results || [];
      ids.push(...pagina);
      scrollId = r.scroll_id;
      if (!scrollId || pagina.length === 0) break; // fim da listagem
    }
  }
  const unicos = [...new Set(ids)];
  // "Já importado" considera os vínculos de qualquer conta + a coluna (transição)
  const importados = new Set([
    ...db.prepare('SELECT ml_item_id FROM ml_vinculos').all().map((v) => v.ml_item_id),
    ...db.prepare("SELECT ml_item_id FROM produtos WHERE ml_item_id != ''").all().flatMap((p) => idsDoProduto(p.ml_item_id)),
  ]);
  const basesExistentes = new Set(db.prepare('SELECT nome FROM produtos WHERE ideia = 0').all().map((p) => normalizar(baseSemCor(p.nome).base)));
  const lista = [];
  // O multi-get GET /items?ids= foi descontinuado pelo Mercado Livre ("Resource deprecated -
  // client no longer allowed to consume this resource"; POST /items/bulk também não existe).
  // A leitura agora é item por item (GET /items/{id}), em lotes de 5 em paralelo; um item que
  // falhar é pulado sem derrubar a lista. Padrão do PR #7.
  const buscar = (id) => ml(`/items/${id}?attributes=id,title,price,available_quantity,status,permalink,secure_thumbnail,thumbnail,variations,sold_quantity`, {}, conta.user_id).catch(() => null);
  for (let i = 0; i < unicos.length; i += 5) {
    const lote = await Promise.all(unicos.slice(i, i + 5).map(buscar));
    for (const b of lote) {
      if (!b) continue;
      const { base, cor } = baseSemCor(b.title);
      lista.push({ id: b.id, titulo: b.title, preco_cents: Math.round((b.price || 0) * 100), preco_site_cents: precoSite(Math.round((b.price || 0) * 100)), quantidade: b.available_quantity ?? 0, status: b.status,
        link: b.permalink, miniatura: b.secure_thumbnail || b.thumbnail || '', variacoes: (b.variations || []).length, vendidos: b.sold_quantity || 0,
        importado: importados.has(b.id), existe_no_site: !importados.has(b.id) && basesExistentes.has(normalizar(base)), grupo: normalizar(base), cor });
    }
  }
  lista.sort((a, b) => (a.status === b.status ? a.titulo.localeCompare(b.titulo) : a.status === 'active' ? -1 : 1));
  return lista;
}

async function baixarFoto(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`foto ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const nomesCategoria = new Map();
async function nomeCategoria(id, contaUserId) {
  if (!id) return '';
  if (!nomesCategoria.has(id)) nomesCategoria.set(id, await ml(`/categories/${id}`, {}, contaUserId).then((c) => c.name || '').catch(() => ''));
  return nomesCategoria.get(id);
}

/**
 * Importa anúncios (por id MLB...) da conta pedida (padrão: principal). Anúncios já vinculados
 * a um produto são pulados. Se o produto já existe no site com o mesmo título-base (veio da
 * outra conta, por exemplo), os códigos são só vinculados a ele — sem duplicar — e o caso vai
 * em `resultado.vinculados`.
 * @param {string[]} ids
 * @param {string|number} contaUserId
 * @param {{salvarFoto:(buf:Buffer)=>string, inserirProduto:(d:object)=>number}} deps
 */
export async function importarAnuncios(ids, contaUserId, { salvarFoto, inserirProduto }) {
  const conta = resolverConta(contaUserId);
  const resultado = { importados: [], vinculados: [], pulados: [], erros: [] };
  const jaLigados = new Set([
    ...db.prepare('SELECT ml_item_id FROM ml_vinculos').all().map((v) => v.ml_item_id),
    ...db.prepare("SELECT ml_item_id FROM produtos WHERE ml_item_id != ''").all().flatMap((p) => idsDoProduto(p.ml_item_id)),
  ]);

  // 1ª passada: valida e busca cada anúncio escolhido (na conta selecionada)
  const buscados = [];
  for (const idBruto of ids) {
    const id = String(idBruto || '').toUpperCase().trim();
    if (!/^MLB\d+$/.test(id)) { resultado.erros.push(`${idBruto}: código inválido`); continue; }
    if (jaLigados.has(id)) { resultado.pulados.push(id); continue; }
    try {
      const it = await ml(`/items/${id}`, {}, conta.user_id);
      const desc = await ml(`/items/${id}/description`, {}, conta.user_id).then((d) => d.plain_text || '').catch(() => '');
      buscados.push({ id, it, desc, ...baseSemCor(it.title) });
    } catch (e) {
      resultado.erros.push(`${id}: ${e.message}`);
    }
  }

  // Produtos que já existem no site com o mesmo título-base (primeiro por id, em caso de empate)
  const porBase = new Map();
  for (const p of db.prepare('SELECT id, nome FROM produtos WHERE ideia = 0 ORDER BY id').all()) {
    const chave = normalizar(baseSemCor(p.nome).base);
    if (!porBase.has(chave)) porBase.set(chave, p);
  }

  // 2ª passada: agrupa pelo nome sem a cor (mesmo produto, só muda a cor) e cria 1 produto por grupo
  const grupos = new Map();
  for (const item of buscados) {
    const chave = normalizar(item.base);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(item);
  }

  for (const grupo of grupos.values()) {
    const idsGrupo = grupo.map((g) => g.id).join(',');
    const existente = porBase.get(normalizar(grupo[0].base));
    // Produto já existe no site: só vincula os códigos (desta conta) a ele, sem criar outro.
    // As cores novas entram na ficha; preço, estoque e fotos do produto não mudam.
    if (existente) {
      try {
        gravarVinculos(existente.id, grupo.map((g) => g.id), conta.user_id);
        const coresNovas = [...new Set(grupo.map((g) => g.cor).filter(Boolean))];
        if (coresNovas.length) {
          const atuais = db.prepare('SELECT cores FROM produtos WHERE id = ?').get(existente.id).cores || '';
          const uniao = [...new Set([...atuais.split(',').map((c) => c.trim()).filter(Boolean), ...coresNovas])];
          db.prepare('UPDATE produtos SET cores = ? WHERE id = ?').run(uniao.join(', ').slice(0, 400), existente.id);
        }
        resultado.vinculados.push({ id: idsGrupo, produto_id: existente.id, nome: existente.nome, conta: conta.user_id });
      } catch (e) {
        resultado.erros.push(`${idsGrupo}: ${e.message}`);
      }
      continue;
    }
    try {
      const categoria = await nomeCategoria(grupo[0].it.category_id, conta.user_id);
      const convertidos = grupo.map((g) => ({ ...g, d: anuncioParaProduto(g.it, g.desc, categoria) }));
      const cores = [...new Set(convertidos.map((g) => g.cor).filter(Boolean))];
      const d = {
        ...convertidos[0].d,
        nome: grupo.length > 1 ? grupo[0].base.slice(0, 120) : convertidos[0].d.nome,
        cores: cores.length ? cores.join(', ').slice(0, 400) : convertidos[0].d.cores,
        estoque: convertidos.reduce((s, g) => s + (g.d.estoque || 0), 0),
        fotos: [...new Set(convertidos.flatMap((g) => g.d.fotos))].slice(0, 10),
        ml_item_id: idsGrupo,
      };
      const imagens = [];
      for (const url of d.fotos) {
        try { imagens.push(salvarFoto(await baixarFoto(url))); } catch (e) { console.error(`ML ${idsGrupo} foto:`, e.message); }
      }
      const produtoId = inserirProduto({ ...d, imagens: JSON.stringify(imagens) });
      gravarVinculos(produtoId, grupo.map((g) => g.id), conta.user_id);
      resultado.importados.push({ id: idsGrupo, produto_id: produtoId, nome: d.nome, fotos: imagens.length, cores_unidas: grupo.length > 1 ? grupo.length : 0 });
    } catch (e) {
      resultado.erros.push(`${idsGrupo}: ${e.message}`);
    }
  }
  return resultado;
}
