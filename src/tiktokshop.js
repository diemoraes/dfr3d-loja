// Integração com o TikTok Shop (Fase 1: leitura/importação → loja; Fase 2: publicação loja → TikTok + sincronização)
// Espelha o desenho da integração do Mercado Livre (src/mercadolivre.js):
// - App personalizado no Partner Center; chaves em Painel → Configurações → TikTok Shop
// - Loja conectada por OAuth (link de autorização + callback); tokens guardados em `ajustes`
// - Importação de produtos do TikTok como produtos da loja, com desconto configurável
// - Publicação de produtos da loja no TikTok, com acréscimo configurável e estoque fixo
//   renovável (a loja é sob demanda); sincronização de preço/estoque/status pelo painel
//   (botão manual e, ao mudar o preço na ficha, automática com trava — ver
//   atualizarPrecoProdutoTikTok e src/preco-automatico.js)
import crypto from 'node:crypto';
import { config } from './config.js';
import { db, lerAjuste, salvarAjuste, lerJson } from './db.js';
import { HttpError } from './http.js';
import { normalizar } from './catalogo.js';
import { categoriaDaLoja, baseSemCor } from './mercadolivre.js';
import { precoTikTokDoSite, planejarPrecoTikTok } from './preco-automatico.js';

const API = 'https://open-api.tiktokglobalshop.com';
const AUTH = 'https://auth.tiktok-shops.com';
export const ttConfigurado = () => Boolean(config.tiktok.appKey && config.tiktok.appSecret && config.tiktok.serviceId);

// ---------- Assinatura das chamadas (HMAC-SHA256) ----------
// Regra oficial ("Sign your API request"): ordena os parâmetros da query (exceto `sign` e
// `access_token`), concatena chave+valor sem separador, põe o caminho na frente, acrescenta o
// corpo exato que será enviado e envolve tudo com o App Secret dos dois lados; o resultado é
// HMAC-SHA256 com o App Secret como chave, em hex minúsculo. Exportado para testes — vetor da
// documentação: secret "e59af819cc", caminho "/authorization/202309/shops",
// app_key=29a39d, timestamp=1623812664 → b596b73e0cc6de07ac26f036364178ab16b0a907af13d43f0a0cd2345f582dc8
export function assinar(caminho, parametros, corpo, appSecret) {
  const ordenados = Object.keys(parametros)
    .filter((k) => k !== 'sign' && k !== 'access_token')
    .sort()
    .map((k) => `${k}${parametros[k]}`)
    .join('');
  const base = `${appSecret}${caminho}${ordenados}${corpo || ''}${appSecret}`;
  return crypto.createHmac('sha256', appSecret).update(base).digest('hex');
}

// ---------- Conexão da loja (OAuth) ----------
// Tokens em `tiktok_tokens`: {access_token, refresh_token, expira, refresh_expira,
// seller_name, loja: {id, nome, cipher, regiao}}. O shop_cipher identifica a loja nas
// chamadas de produto/pedido e vem de GET /authorization/202309/shops.
const lerTokens = () => lerAjuste('tiktok_tokens');
export const ttConectado = () => Boolean(lerTokens()?.access_token);

export function urlAutorizacao(state) {
  const q = new URLSearchParams({ service_id: config.tiktok.serviceId, state });
  return `https://services.tiktokshop.com/open/authorize?${q}`;
}

// Troca o código (ou o refresh_token) por tokens novos. É um GET com as chaves na query
// (jeito do TikTok, diferente do OAuth comum) e o sucesso é `code: 0` no corpo, não o HTTP.
// grant_type da troca é "authorized_code" (não "authorization_code").
// IDs do TikTok têm 64 bits e o JSON.parse arredonda números acima de 2^53
// (1729384756102938475 viraria 1729384756102938400). Antes de interpretar, os inteiros
// longos do texto bruto viram strings, preservando o código exato do produto/loja.
export const interpretarJson = (texto) => JSON.parse(
  String(texto || '{}').replace(/([:\[,]\s*)(\d{16,})(?=[,\]}])/g, '$1"$2"'),
);

async function pedirToken(caminho, params) {
  const q = new URLSearchParams({ app_key: config.tiktok.appKey, app_secret: config.tiktok.appSecret, ...params });
  const res = await fetch(`${AUTH}${caminho}?${q}`, { signal: AbortSignal.timeout(15000) });
  const d = await res.text().then(interpretarJson).catch(() => ({}));
  if (!res.ok || d.code !== 0 || !d.data?.access_token) {
    throw new HttpError(502, `TikTok Shop recusou a conexão: ${d.message || res.status}`);
  }
  const t = d.data;
  // access_token_expire_in / refresh_token_expire_in são timestamps Unix (segundos)
  const paraMs = (ts) => (ts ? Number(ts) * 1000 : 0);
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expira: paraMs(t.access_token_expire_in) || Date.now() + 7 * 24 * 3600 * 1000,
    refresh_expira: paraMs(t.refresh_token_expire_in),
    seller_name: t.seller_name || '',
  };
}

/** Conecta a loja: troca o código, descobre a loja autorizada (shop_cipher) e guarda tudo. */
export async function conectar(code) {
  const tokens = await pedirToken('/api/v2/token/get', { auth_code: code, grant_type: 'authorized_code' });
  salvarAjuste('tiktok_tokens', tokens);
  try {
    const lojas = await lojasAutorizadas();
    const loja = lojas.find((l) => l.regiao === 'BR') || lojas[0] || null;
    if (loja) salvarAjuste('tiktok_tokens', { ...tokens, loja });
    return { ...tokens, loja };
  } catch (e) {
    // Token guardado mesmo sem a loja: o painel mostra o erro e dá para reconectar.
    console.error('TikTok Shop: não consegui listar as lojas autorizadas:', e.message);
    return tokens;
  }
}

export function desconectar() {
  salvarAjuste('tiktok_tokens', null);
}

async function token() {
  const atual = lerTokens();
  if (!atual?.access_token) throw new HttpError(400, 'TikTok Shop não conectado. Conecte a loja em Integrações.');
  if (Date.now() > atual.expira - 5 * 60_000) {
    const novos = await pedirToken('/api/v2/token/refresh', { refresh_token: atual.refresh_token, grant_type: 'refresh_token' });
    const atualizado = { ...atual, ...novos, seller_name: novos.seller_name || atual.seller_name };
    salvarAjuste('tiktok_tokens', atualizado);
    return atualizado;
  }
  return atual;
}

// Chamada assinada à Open API. O corpo é serializado UMA vez e os mesmos bytes são
// assinados e enviados (re-serializar depois quebra a assinatura).
async function tt(caminho, { metodo = 'GET', query = {}, corpo } = {}) {
  const t = await token();
  const params = { app_key: config.tiktok.appKey, timestamp: String(Math.floor(Date.now() / 1000)), ...query };
  const corpoTexto = corpo === undefined ? '' : JSON.stringify(corpo);
  params.sign = assinar(caminho, params, corpoTexto, config.tiktok.appSecret);
  const res = await fetch(`${API}${caminho}?${new URLSearchParams(params)}`, {
    method: metodo,
    headers: { 'x-tts-access-token': t.access_token, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: corpo === undefined ? undefined : corpoTexto,
    signal: AbortSignal.timeout(20000),
  });
  const d = await res.text().then(interpretarJson).catch(() => ({}));
  if (!res.ok || (d.code !== undefined && d.code !== 0)) {
    const erro = new HttpError(502, `TikTok Shop: ${d.message || res.status}`);
    erro.ttCode = d.code;
    throw erro;
  }
  return d.data ?? {};
}

async function lojasAutorizadas() {
  const d = await tt('/authorization/202309/shops');
  return (d.shops || []).map((s) => ({ id: String(s.id), nome: s.name || '', cipher: s.cipher || '', regiao: s.region || '' }));
}

/** Situação da conexão para o painel (sem expor tokens). */
export function situacao() {
  const t = lerTokens();
  if (!t?.access_token) return null;
  return {
    loja: t.loja ? { id: t.loja.id, nome: t.loja.nome, regiao: t.loja.regiao } : null,
    vendedor: t.seller_name || '',
    expira: t.expira,
    refresh_expira: t.refresh_expira || null,
  };
}

function cipher() {
  if (!ttConectado()) throw new HttpError(400, 'TikTok Shop não conectado. Conecte a loja em Integrações.');
  const c = lerTokens()?.loja?.cipher;
  if (!c) throw new HttpError(400, 'Loja do TikTok Shop não identificada. Reconecte a loja em Integrações.');
  return c;
}

// ---------- Leitura de produtos ----------

const STATUS_PT = {
  ACTIVATE: 'ativo', DRAFT: 'rascunho', PENDING: 'em análise', FAILED: 'reprovado',
  SELLER_DEACTIVATED: 'desativado', PLATFORM_DEACTIVATED: 'desativado pela plataforma',
  FREEZE: 'congelado', DELETED: 'excluído',
};
export const statusPt = (s) => STATUS_PT[s] || String(s || '').toLowerCase();

const paraCentavos = (v) => {
  const n = Math.round(parseFloat(String(v ?? '').replace(',', '.')) * 100);
  return Number.isFinite(n) ? n : 0;
};
const precoSku = (sku) => paraCentavos(sku?.price?.sale_price ?? sku?.price?.tax_exclusive_price ?? sku?.price?.original_price);
const estoqueSku = (sku) => (sku?.inventory || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0);

/** Título sem as hashtags que o TikTok usa para descoberta ("... #impressao3d #bambulab"). */
export function limparTitulo(titulo) {
  return String(titulo || '').replace(/#\S+/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Preço de venda no site a partir do preço do TikTok: desconto de importação configurado
 * (padrão 15%, igual ao ML) e arredondamento para o valor comercial terminado em ,90.
 * Exportado para testes.
 */
export function precoSiteTikTok(precoCents) {
  const pct = config.tiktokDescontoImportacaoPct ?? 15;
  const comDesconto = Math.round(precoCents * (100 - pct) / 100);
  const arredondado = Math.round((comDesconto - 90) / 100) * 100 + 90;
  return Math.max(90, arredondado);
}

/** Lê um produto pelo código (botão "Verificar" da ficha). */
export async function lerProduto(itemId) {
  const d = await tt(`/product/202309/products/${encodeURIComponent(itemId)}`, { query: { shop_cipher: cipher() } });
  const skus = d.skus || [];
  const precos = skus.map(precoSku).filter((p) => p > 0);
  return {
    id: String(d.id),
    titulo: limparTitulo(d.title),
    preco_cents: precos.length ? Math.min(...precos) : 0,
    quantidade: skus.reduce((s, sku) => s + estoqueSku(sku), 0),
    status: statusPt(d.status),
    variacoes: skus.length,
  };
}

/** Lista os produtos da loja com miniatura e se já foram importados/vinculados.
 *  `existe_no_site` = já há produto no site com o mesmo título-base, mas sem vínculo
 *  (importar vai só vincular, sem duplicar) — mesmo critério da importação do ML. */
export async function listarProdutos() {
  const produtos = [];
  let pageToken;
  for (;;) {
    const query = { shop_cipher: cipher(), page_size: '100' };
    if (pageToken) query.page_token = pageToken;
    const d = await tt('/product/202309/products/search', { metodo: 'POST', query, corpo: {} });
    produtos.push(...(d.products || []));
    pageToken = d.next_page_token;
    if (!pageToken || !(d.products || []).length) break;
  }
  const importados = new Set(
    db.prepare("SELECT tiktok_item_id FROM produtos WHERE tiktok_item_id != ''").all().map((p) => String(p.tiktok_item_id)),
  );
  const basesExistentes = new Set(db.prepare('SELECT nome FROM produtos WHERE ideia = 0').all().map((p) => normalizar(baseSemCor(p.nome).base)));
  const lista = produtos.map((p) => {
    const titulo = limparTitulo(p.title);
    const skus = p.skus || [];
    const precos = skus.map(precoSku).filter((x) => x > 0);
    const preco = precos.length ? Math.min(...precos) : 0;
    return {
      id: String(p.id),
      titulo,
      preco_cents: preco,
      preco_site_cents: precoSiteTikTok(preco),
      quantidade: skus.reduce((s, sku) => s + estoqueSku(sku), 0),
      status: statusPt(p.status),
      status_bruto: p.status || '',
      miniatura: p.main_images?.[0]?.urls?.[0] || p.main_images?.[0]?.thumb_urls?.[0] || '',
      variacoes: skus.length,
      importado: importados.has(String(p.id)),
      existe_no_site: !importados.has(String(p.id)) && basesExistentes.has(normalizar(baseSemCor(titulo).base)),
    };
  });
  lista.sort((a, b) => (a.status_bruto === b.status_bruto ? a.titulo.localeCompare(b.titulo) : a.status_bruto === 'ACTIVATE' ? -1 : 1));
  return lista;
}

// ---------- Importação de produtos → loja ----------

const semHtml = (html) => String(html || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\n{3,}/g, '\n\n').trim();

/** Converte um produto do TikTok (detalhe) em dados prontos para a tabela produtos.
 *  Estoque entra como sob demanda (null) e prazo de 2 dias, como decidido para a loja.
 *  Exportado para testes. */
export function produtoParaLoja(d) {
  const titulo = limparTitulo(d.title);
  const skus = d.skus || [];
  const nomeAtributo = (sku, padrao) => (sku.sales_attributes || [])
    .filter((a) => padrao.test(a.name || '')).map((a) => a.value_name).filter(Boolean);
  const cores = [...new Set(skus.flatMap((sku) => nomeAtributo(sku, /cor|color/i)))];
  const variacoes = skus.map((sku) => ({
    nome: (sku.sales_attributes || []).map((a) => a.value_name).filter(Boolean).join(' / ').slice(0, 60) || `Opção ${sku.id}`,
    preco_cents: precoSiteTikTok(precoSku(sku)),
  }));
  const precos = variacoes.map((v) => v.preco_cents).filter((p) => p > 0);
  const precoUnico = precos.length && precos.every((p) => p === precos[0]);
  const rotulo = skus[0]?.sales_attributes?.map((a) => a.name).filter(Boolean).join(' / ').slice(0, 30) || 'Tamanho';
  const categoriaTikTok = (d.category_chains || []).filter((c) => c.is_leaf).map((c) => c.local_name).join(' ')
    || (d.category_chains || []).map((c) => c.local_name).join(' ');
  // Peso/dimensões do pacote (unidades variam por região: g/kg, cm/inch)
  const peso = d.package_weight || {};
  const pesoG = peso.unit === 'KILOGRAM' ? Number(peso.value) * 1000 : Number(peso.value);
  const dim = d.package_dimensions || {};
  const paraCm = (v) => (dim.unit === 'INCH' ? Number(v) * 2.54 : Number(v));
  return {
    nome: titulo.slice(0, 120),
    descricao: semHtml(d.description).slice(0, 5000),
    categoria: categoriaDaLoja(titulo, categoriaTikTok),
    preco_cents: precos.length ? Math.min(...precos) : 0,
    estoque: null, // sob demanda, como o resto da loja
    prazo_dias: 2,
    cores: cores.join(', ').slice(0, 400),
    peso_g: Math.max(1, Math.round(pesoG) || 200),
    largura_cm: Math.max(1, Math.round(paraCm(dim.width)) || 10),
    altura_cm: Math.max(1, Math.round(paraCm(dim.height)) || 10),
    comprimento_cm: Math.max(1, Math.round(paraCm(dim.length)) || 10),
    ativo: d.status === 'ACTIVATE' ? 1 : 0,
    destaque: 0,
    variacoes: JSON.stringify(precoUnico || skus.length < 2 ? [] : variacoes),
    variacao_rotulo: rotulo,
    personalizacao: '',
    personalizacao_max: 20,
    personalizacao_campos: '[]',
    ml_item_id: '',
    tiktok_item_id: String(d.id),
    promo_pct: 0,
    promo_ate: '',
    fotos: (d.main_images || []).map((i) => i.urls?.[0] || i.thumb_urls?.[0]).filter(Boolean).slice(0, 10),
  };
}

async function baixarFoto(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`foto ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Importa produtos (por id do TikTok). Já vinculados são pulados; se o produto já existe
 * no site com o mesmo título-base (e ainda sem vínculo com o TikTok), só vincula o código
 * a ele, sem duplicar e sem mexer em preço/fotos — mesmo comportamento da importação do ML.
 * @param {string[]} ids
 * @param {{salvarFoto:(buf:Buffer)=>string, inserirProduto:(d:object)=>number}} deps
 */
export async function importarProdutos(ids, { salvarFoto, inserirProduto }) {
  const resultado = { importados: [], vinculados: [], pulados: [], erros: [] };
  const jaLigados = new Set(
    db.prepare("SELECT tiktok_item_id FROM produtos WHERE tiktok_item_id != ''").all().map((p) => String(p.tiktok_item_id)),
  );
  const porBase = new Map();
  for (const p of db.prepare('SELECT id, nome, tiktok_item_id FROM produtos WHERE ideia = 0 ORDER BY id').all()) {
    const chave = normalizar(baseSemCor(p.nome).base);
    if (!porBase.has(chave)) porBase.set(chave, p);
  }

  for (const idBruto of ids) {
    const id = String(idBruto || '').trim();
    if (!/^\d+$/.test(id)) { resultado.erros.push(`${idBruto}: código inválido`); continue; }
    if (jaLigados.has(id)) { resultado.pulados.push(id); continue; }
    try {
      const detalhe = await tt(`/product/202309/products/${encodeURIComponent(id)}`, { query: { shop_cipher: cipher() } });
      const d = produtoParaLoja(detalhe);
      if (!d.nome || !d.preco_cents) throw new Error('produto sem título ou preço no TikTok');
      const existente = porBase.get(normalizar(baseSemCor(d.nome).base));
      if (existente && !existente.tiktok_item_id) {
        db.prepare('UPDATE produtos SET tiktok_item_id = ? WHERE id = ?').run(id, existente.id);
        existente.tiktok_item_id = id;
        jaLigados.add(id);
        resultado.vinculados.push({ id, produto_id: existente.id, nome: existente.nome });
        continue;
      }
      const imagens = [];
      for (const url of d.fotos) {
        try { imagens.push(salvarFoto(await baixarFoto(url))); } catch (e) { console.error(`TikTok ${id} foto:`, e.message); }
      }
      const produtoId = inserirProduto({ ...d, imagens: JSON.stringify(imagens) });
      jaLigados.add(id);
      resultado.importados.push({ id, produto_id: produtoId, nome: d.nome, fotos: imagens.length });
    } catch (e) {
      resultado.erros.push(`${id}: ${e.message}`);
    }
  }
  return resultado;
}

// ---------- Publicação de produtos da loja → TikTok (Fase 2) ----------

/**
 * Preço no TikTok a partir do preço do site: acréscimo de publicação configurado
 * (padrão 18%, inverso aproximado do desconto de importação de 15%) e arredondamento
 * para o valor comercial terminado em ,90. Exportado para testes.
 */
export function precoTikTokSite(precoCents) {
  return precoTikTokDoSite(precoCents, config.tiktokAcrescimoPublicacaoPct ?? 18);
}

const escaparHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Descrição do site (texto puro) como HTML simples, formato que o TikTok espera.
 *  Sem <img> externo: o TikTok só aceita imagens hospedadas por ele. Exportado para testes. */
export function descricaoHtml(texto) {
  const limpo = String(texto || '').trim().slice(0, 9000);
  if (!limpo) return '<p>Produto impresso em 3D pela DFR 3D.</p>';
  return limpo.split(/\n{2,}/).map((par) => `<p>${escaparHtml(par).replace(/\n/g, '<br>')}</p>`).join('');
}

const listaCores = (p) => String(p.cores || '').split(',').map((c) => c.trim()).filter(Boolean).slice(0, 30);
const listaVariacoes = (p) => lerJson(p.variacoes).filter((v) => v && v.nome && Number(v.preco_cents) > 0).slice(0, 50);

/**
 * SKUs do TikTok a partir das cores e variações da ficha. Combina cor × variação
 * (todos os SKUs com o mesmo conjunto de atributos, como a API exige); SKU único
 * sem atributos quando não há cor nem variação. Preço de cada SKU já com o acréscimo.
 * Exportado para testes.
 */
export function skusParaTikTok(p, { estoque, warehouseId } = {}) {
  const cores = listaCores(p);
  const variacoes = listaVariacoes(p);
  const rotulo = String(p.variacao_rotulo || 'Tamanho').slice(0, 30) || 'Tamanho';
  const combos = [];
  for (const v of variacoes.length ? variacoes : [null]) {
    for (const cor of cores.length ? cores : [null]) combos.push({ v, cor });
  }
  if (combos.length > 100) throw new HttpError(400, `Produto com ${combos.length} combinações de cor/variação — o TikTok aceita no máximo 100 SKUs por produto.`);
  const qtd = estoque ?? config.tiktokEstoquePublicacao ?? 5;
  return combos.map(({ v, cor }, i) => {
    const atributos = [];
    if (cores.length) atributos.push({ name: 'Cor', value_name: cor });
    if (variacoes.length) atributos.push({ name: rotulo, value_name: String(v.nome).slice(0, 60) });
    const sku = {
      seller_sku: `DFR3D-${p.id}${combos.length > 1 ? `-${i + 1}` : ''}`,
      price: { amount: (precoTikTokSite(v ? Number(v.preco_cents) : Number(p.preco_cents)) / 100).toFixed(2), currency: 'BRL' },
      inventory: [{ ...(warehouseId ? { warehouse_id: String(warehouseId) } : {}), quantity: qtd }],
    };
    if (atributos.length) sku.sales_attributes = atributos;
    return sku;
  });
}

/** Corpo do POST /product/202309/products a partir da ficha. Exportado para testes. */
export function payloadPublicacao(p, { categoryId, mainImages, warehouseId, productAttributes } = {}) {
  const payload = {
    save_mode: 'LISTING', // vai para a auditoria do TikTok (status PENDING até aprovar)
    title: String(p.nome || '').trim().slice(0, 255),
    description: descricaoHtml(p.descricao),
    category_id: String(categoryId),
    main_images: (mainImages || []).slice(0, 9).map((uri) => ({ uri })),
    skus: skusParaTikTok(p, { warehouseId }),
    package_weight: { value: (Math.max(1, Number(p.peso_g) || 200) / 1000).toFixed(3), unit: 'KILOGRAM' },
    package_dimensions: {
      length: String(Math.max(1, Math.round(Number(p.comprimento_cm) || 10))),
      width: String(Math.max(1, Math.round(Number(p.largura_cm) || 10))),
      height: String(Math.max(1, Math.round(Number(p.altura_cm) || 10))),
      unit: 'CENTIMETER',
    },
  };
  if (productAttributes?.length) payload.product_attributes = productAttributes;
  return payload;
}

/** De-para categoria do site → category_id do TikTok, do campo de Configurações (JSON).
 *  Inválido/vazio = {} (cai na recomendação do TikTok). Exportado para testes. */
export function mapaCategoriasDe(texto) {
  try {
    const obj = JSON.parse(String(texto || ''));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    return Object.fromEntries(Object.entries(obj).filter(([, v]) => /^\d+$/.test(String(v))).map(([k, v]) => [k, String(v)]));
  } catch { return {}; }
}

// Chamada multipart assinada (upload de imagem). Na assinatura, o corpo multipart
// NÃO entra na base (regra da documentação para form-data); só query + caminho.
async function ttMultipart(caminho, formData, query = {}) {
  const t = await token();
  const params = { app_key: config.tiktok.appKey, timestamp: String(Math.floor(Date.now() / 1000)), ...query };
  params.sign = assinar(caminho, params, '', config.tiktok.appSecret);
  const res = await fetch(`${API}${caminho}?${new URLSearchParams(params)}`, {
    method: 'POST',
    headers: { 'x-tts-access-token': t.access_token, Accept: 'application/json' },
    body: formData,
    signal: AbortSignal.timeout(60000),
  });
  const d = await res.text().then(interpretarJson).catch(() => ({}));
  if (!res.ok || (d.code !== undefined && d.code !== 0)) {
    const erro = new HttpError(502, `TikTok Shop: ${d.message || res.status}`);
    erro.ttCode = d.code;
    throw erro;
  }
  return d.data ?? {};
}

const MIME_FOTO = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Sobe uma foto da loja para a hospedagem do TikTok e devolve a uri dela.
 *  O TikTok não aceita URL externa nas imagens principais — upload é obrigatório. */
async function enviarImagem(buf, nomeArquivo) {
  const ext = String(nomeArquivo || '').split('.').pop().toLowerCase();
  const form = new FormData();
  form.append('data', new Blob([buf], { type: MIME_FOTO[ext] || 'image/jpeg' }), nomeArquivo || 'foto.jpg');
  form.append('use_case', 'MAIN_IMAGE');
  // Sem shop_cipher: o upload de imagem é global e a API recusa o parâmetro
  // ("The 'shop_cipher' query parameter is not required for this request").
  const d = await ttMultipart('/product/202309/images/upload', form);
  if (!d.uri) throw new Error('upload de imagem sem uri na resposta do TikTok');
  return d.uri;
}

/** Depósito padrão da loja (para o estoque dos SKUs). Sem ele, o TikTok usa o
 *  depósito padrão da conta — por isso falha aqui não bloqueia a publicação. */
async function warehousePadrao() {
  const guardado = lerAjuste('tiktok_warehouse_id');
  if (guardado) return guardado;
  try {
    const d = await tt('/logistics/202309/warehouses', { query: { shop_cipher: cipher() } });
    const lista = d.warehouses || [];
    const escolhido = lista.find((w) => w.is_default) || lista[0];
    if (escolhido?.id) {
      salvarAjuste('tiktok_warehouse_id', String(escolhido.id));
      return String(escolhido.id);
    }
  } catch (e) {
    console.error('TikTok Shop: não consegui listar os depósitos:', e.message);
  }
  return null;
}

/**
 * Categoria folha do TikTok para o produto, nesta ordem:
 * 1) de-para configurado em Configurações (categoria do site → category_id);
 * 2) recomendação do TikTok a partir de título/descrição;
 * 3) busca na árvore de categorias pela categoria do site.
 */
async function resolverCategoria(p) {
  const mapa = mapaCategoriasDe(config.tiktokCategoriasMapa);
  if (p.categoria && mapa[p.categoria]) return mapa[p.categoria];
  try {
    const d = await tt('/product/202309/categories/recommend', {
      metodo: 'POST', query: { shop_cipher: cipher() },
      corpo: { product_title: String(p.nome || '').slice(0, 255), description: descricaoHtml(p.descricao) },
    });
    const cadeia = d.category_chains || d.categories || [];
    const folha = cadeia.find((c) => c.is_leaf) || cadeia[cadeia.length - 1];
    const id = folha?.id || d.leaf_category_id || d.category_id;
    if (id) return String(id);
  } catch (e) {
    console.error('TikTok Shop: recomendação de categoria falhou:', e.message);
  }
  const termo = String(p.categoria || p.nome || '').trim();
  if (termo) {
    const d = await tt('/product/202309/categories', { query: { shop_cipher: cipher(), locale: 'pt-BR', keyword: termo } });
    const folha = (d.categories || []).find((c) => c.is_leaf && (c.permission_statuses || []).includes('AVAILABLE'))
      || (d.categories || []).find((c) => c.is_leaf);
    if (folha?.id) return String(folha.id);
  }
  throw new HttpError(400, `Não encontrei uma categoria do TikTok para "${p.nome}" (categoria do site: ${p.categoria || '—'}). Configure o de-para em Configurações → TikTok Shop.`);
}

/**
 * Atributos obrigatórios da categoria: preenche o que dá para saber da ficha
 * (material PLA/PETG, origem Brasil, marca/fabricante DFR 3D) e devolve a lista
 * dos que faltam, para erro claro em pt-BR em vez de recusa genérica da API.
 * Exportado para testes.
 */
export function preencherAtributos(atributos, p) {
  const preenchidos = [];
  const faltando = [];
  for (const a of atributos || []) {
    // ANATEL pode vir como não obrigatório na lista e ser exigido só na criação.
    if (!a.is_required && !/anatel/i.test(a.name || '')) continue;
    const nome = normalizar(a.name || '');
    const valores = a.values || [];
    const achaValor = (padrao) => valores.find((v) => padrao.test(normalizar(v.name || '')));
    let valor = null;
    // Suportes impressos em 3D não têm eletrônica: homologação ANATEL não é exigida.
    if (/anatel/.test(nome) && /exigid|required|necess/.test(nome)) valor = achaValor(/^(nao|no|false|n)$/) || achaValor(/nao|no|false/) || (valores.length ? null : { name: 'Não'});
    if (/material/.test(nome)) valor = achaValor(/pla|petg|plastico|plastic/) || (valores.length ? null : { name: 'PLA' });
    else if (/origem|origin|pais|country|fabricacao/.test(nome)) valor = achaValor(/brasil|brazil/) || (valores.length ? null : { name: 'Brasil' });
    else if (/marca|brand|fabricante|manufacturer/.test(nome)) valor = achaValor(/sem marca|no brand|outros|other|dfr/) || (valores.length ? null : { name: 'DFR 3D' });
    else if (/modelo|model/.test(nome) && !valores.length) valor = { name: String(p.nome || 'DFR 3D').slice(0, 60) };
    if (valor) preenchidos.push({ id: String(a.id), values: [valor.id ? { id: String(valor.id) } : { name: valor.name }] });
    else faltando.push(a.name || String(a.id));
  }
  return { product_attributes: preenchidos, faltando };
  
}

async function atributosDaCategoria(categoryId, p) {
  let atributos = [];
  try {
    const d = await tt(`/product/202309/categories/${encodeURIComponent(categoryId)}/attributes`, {
      query: { shop_cipher: cipher(), locale: 'pt-BR' },
    });
    atributos = d.attributes || [];
  } catch (e) {
    // Sem a lista de atributos, tenta publicar sem eles: se a categoria exigir
    // algum, a própria API recusa e a mensagem dela aparece no painel.
    console.error('TikTok Shop: não consegui ler os atributos da categoria:', e.message);
    return [];
  }
  const { product_attributes, faltando } = preencherAtributos(atributos, p);
  if (faltando.length) {
    throw new HttpError(400, `A categoria do TikTok exige atributo(s) que a ficha não tem: ${faltando.join(', ')}. Publique este item manualmente no Seller Center ou ajuste o de-para de categorias em Configurações → TikTok Shop.`);
  }
  return product_attributes;
}

/** Produtos do site para a tela de publicação (só banco local, sem chamar o TikTok):
 *  sem vínculo = publicáveis; vinculados = sincronizáveis. */
export function listarPublicaveis() {
  const todos = db.prepare('SELECT * FROM produtos WHERE ideia = 0 ORDER BY nome').all();
  const semVinculo = [];
  const vinculados = [];
  for (const p of todos) {
    const foto = lerJson(p.imagens)[0];
    const item = {
      id: p.id, nome: p.nome, categoria: p.categoria || '', ativo: p.ativo === 1,
      preco_cents: p.preco_cents, preco_tiktok_cents: precoTikTokSite(p.preco_cents),
      miniatura: foto ? `/uploads/${foto}` : '', tem_foto: Boolean(foto),
    };
    if (p.tiktok_item_id) vinculados.push({ ...item, tiktok_item_id: String(p.tiktok_item_id) });
    else semVinculo.push(item);
  }
  return { sem_vinculo: semVinculo, vinculados, acrescimo_pct: config.tiktokAcrescimoPublicacaoPct ?? 18, estoque: config.tiktokEstoquePublicacao ?? 5 };
}

/**
 * Publica produtos do site no TikTok (por id do site). Já vinculados são pulados
 * (nunca republica/duplica); ao publicar, grava o código retornado em tiktok_item_id.
 * O anúncio entra em auditoria do TikTok (PENDING) até aprovar.
 * @param {number[]} ids
 * @param {{lerFoto:(nome:string)=>Buffer|null}} deps
 */
export async function publicarProdutos(ids, { lerFoto }) {
  const resultado = { publicados: [], pulados: [], erros: [] };
  const warehouseId = await warehousePadrao();
  for (const idBruto of ids) {
    const id = Number(idBruto);
    const p = db.prepare('SELECT * FROM produtos WHERE id = ?').get(id);
    if (!p) { resultado.erros.push(`${idBruto}: produto não encontrado no site`); continue; }
    if (p.tiktok_item_id) { resultado.pulados.push({ id: p.id, nome: p.nome, motivo: 'já vinculado ao TikTok' }); continue; }
    try {
      if (p.ativo !== 1) throw new Error('produto inativo no site — ative na ficha antes de publicar');
      if (!(Number(p.preco_cents) > 0)) throw new Error('produto sem preço na ficha');
      const fotos = lerJson(p.imagens).slice(0, 9);
      if (!fotos.length) throw new Error('produto sem foto — o TikTok exige pelo menos 1 imagem');
      const uris = [];
      let lidas = 0;
      let ultimoErroFoto = '';
      for (const nome of fotos) {
        const buf = lerFoto(nome);
        if (!buf) continue;
        lidas += 1;
        try { uris.push(await enviarImagem(buf, nome)); } catch (e) { ultimoErroFoto = e.message; console.error(`TikTok publicar ${p.id} foto ${nome}:`, e.message); }
      }
      if (!uris.length) throw new Error(lidas
        ? `nenhuma foto conseguiu subir para o TikTok (${ultimoErroFoto})`
        : 'nenhuma foto do produto foi encontrada no servidor para enviar ao TikTok');
      const criar = async (categoryId) => {
        const productAttributes = await atributosDaCategoria(categoryId, p);
        const payload = payloadPublicacao(p, { categoryId, mainImages: uris, warehouseId, productAttributes});
        return tt('/product/202309/products', { metodo: 'POST', query: { shop_cipher: cipher()}, corpo: payload});
      };
      let d;
      const tentadas = new Set();
      const tentar = async (categoryId) => { tentadas.add(String(categoryId)); return criar(categoryId); };
      try {
        d = await tentar(await resolverCategoria(p));
      } catch (e) {
        // Categoria recomendada exige ANATEL (eletrônicos) ou é inválida: os
        // suportes impressos em 3D vão para categorias de acessório/organizador,
        // que não pedem homologação (ex.: "Suportes para celular" publicou hoje).
        if (!/anatel|existing category|categoria/i.test(e.message)) throw e;
        let ultimoErro = e;
        for (const termo of ['suporte', 'organizador', 'acessórios']) {
          const busca = await tt('/product/202309/categories', { query: { shop_cipher: cipher(), locale: 'pt-BR', keyword: termo }}).catch(() => ({}));
          const candidatas = (busca.categories || []).filter((c) => c.is_leaf && !tentadas.has(String(c.id)));
          const folha = candidatas.find((c) => (c.permission_statuses || []).includes('AVAILABLE')) || candidatas[0];
          if (!folha?.id) continue;
          try { d = await tentar(String(folha.id)); ultimoErro = null; break; } catch (e2) { ultimoErro = e2; }
        }
        if (ultimoErro) throw ultimoErro;
      }
      
      const novoId = String(d.product_id || d.id || '');
      if (!/^\d+$/.test(novoId)) throw new Error('o TikTok não devolveu o código do produto criado');
      db.prepare('UPDATE produtos SET tiktok_item_id = ? WHERE id = ?').run(novoId, p.id);
      resultado.publicados.push({ id: p.id, nome: p.nome, tiktok_item_id: novoId, fotos: uris.length, status: statusPt(d.status || 'PENDING') });
    } catch (e) {
      resultado.erros.push(`${p.nome}: ${e.message}`);
    }
  }
  return resultado;
}

// Preço do site correspondente a um SKU do TikTok: casa o valor do atributo com o
// nome da variação da ficha; sem casamento (ex.: SKU só de cor), usa o preço base.
function precoSiteDoSku(p, sku) {
  const valores = (sku.sales_attributes || []).map((a) => normalizar(a.value_name || ''));
  const variacao = listaVariacoes(p).find((v) => valores.includes(normalizar(v.nome)));
  return variacao ? Number(variacao.preco_cents) : Number(p.preco_cents);
}

const errosParciais = (d) => (d?.errors || []).map((e) => e.message || JSON.stringify(e)).filter(Boolean);

/**
 * Sincroniza produtos vinculados (por id do site) com o TikTok: preço (site +
 * acréscimo, ,90), estoque fixo renovado e ativar/pausar conforme o produto
 * está ativo no site. Roda pelo botão manual do painel e pela automação de
 * preço ao salvar a ficha (atualizarPrecoProdutoTikTok, com a trava).
 */
export async function sincronizarProdutos(ids) {
  const resultado = { sincronizados: [], pulados: [], erros: [] };
  const estoque = config.tiktokEstoquePublicacao ?? 5;
  for (const idBruto of ids) {
    const p = db.prepare('SELECT * FROM produtos WHERE id = ?').get(Number(idBruto));
    if (!p) { resultado.erros.push(`${idBruto}: produto não encontrado no site`); continue; }
    if (!p.tiktok_item_id) { resultado.pulados.push({ id: p.id, nome: p.nome, motivo: 'sem vínculo com o TikTok' }); continue; }
    try {
      const itemId = String(p.tiktok_item_id);
      const detalhe = await tt(`/product/202309/products/${encodeURIComponent(itemId)}`, { query: { shop_cipher: cipher() } });
      const status = detalhe.status || '';
      const skus = detalhe.skus || [];
      if (!skus.length) throw new Error('produto sem SKUs no TikTok');
      const acoes = [];
      // Estoque: renova a quantidade fixa em todos os depósitos já ligados a cada SKU
      const warehouseId = await warehousePadrao();
      const inv = await tt(`/product/202309/products/${encodeURIComponent(itemId)}/inventory/update`, {
        metodo: 'POST', query: { shop_cipher: cipher() },
        corpo: {
          skus: skus.map((sku) => ({
            id: String(sku.id),
            inventory: (sku.inventory?.length ? sku.inventory : [{ warehouse_id: warehouseId }])
              .filter((i) => i.warehouse_id)
              .map((i) => ({ warehouse_id: String(i.warehouse_id), quantity: estoque })),
          })),
        },
      });
      const invErros = errosParciais(inv);
      if (invErros.length) throw new Error(`estoque: ${invErros.join('; ')}`);
      acoes.push(`estoque ${estoque}`);
      // Preço: a API só aceita em produto ativo (ACTIVATE) e fora de promoção
      if (status === 'ACTIVATE') {
        const precos = await tt(`/product/202309/products/${encodeURIComponent(itemId)}/prices/update`, {
          metodo: 'POST', query: { shop_cipher: cipher() },
          corpo: {
            skus: skus.map((sku) => ({
              id: String(sku.id),
              price: { amount: (precoTikTokSite(precoSiteDoSku(p, sku)) / 100).toFixed(2), currency: 'BRL' },
            })),
          },
        });
        const precoErros = errosParciais(precos);
        if (precoErros.length) throw new Error(`preço: ${precoErros.join('; ')}`);
        acoes.push('preço');
      }
      // Ativar/pausar conforme a ficha (ativar volta para auditoria; o preço
      // sincroniza na próxima rodada, quando estiver ativo de novo)
      if (p.ativo === 1 && status === 'SELLER_DEACTIVATED') {
        await tt('/product/202309/products/activate', { metodo: 'POST', query: { shop_cipher: cipher() }, corpo: { product_ids: [itemId] } });
        acoes.push('reativado (em auditoria)');
      } else if (p.ativo !== 1 && status === 'ACTIVATE') {
        await tt('/product/202309/products/deactivate', { metodo: 'POST', query: { shop_cipher: cipher() }, corpo: { product_ids: [itemId] } });
        acoes.push('pausado');
      }
      resultado.sincronizados.push({ id: p.id, nome: p.nome, tiktok_item_id: itemId, status: statusPt(status), acoes });
    } catch (e) {
      resultado.erros.push(`${p.nome}: ${e.message}`);
    }
  }
  return resultado;
}

/**
 * Atualiza o preço no TikTok quando o preço do site muda (chamado ao salvar a
 * ficha no painel, já com o preço novo gravado no banco). TRAVA: só sincroniza
 * se o produto estiver ativo no TikTok e todos os SKUs estiverem com o preço
 * esperado a partir do preço ANTIGO do site; divergente ou em auditoria é
 * pulado e reportado, sem tocar em estoque/status. Estando em sincronia,
 * reaproveita sincronizarProdutos() (preço + estoque fixo + ativar/pausar
 * conforme a ficha). Não lança: devolve o resultado para o painel mostrar.
 */
export async function atualizarPrecoProdutoTikTok(produto, produtoAntigo) {
  const precoNovo = precoTikTokSite(produto.preco_cents);
  const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  if (!produto.tiktok_item_id) return { status: 'pulado', preco_cents: precoNovo, mensagem: 'sem vínculo com o TikTok — preço não atualizado' };
  if (!ttConectado()) return { status: 'pulado', preco_cents: precoNovo, mensagem: 'TikTok Shop não conectado — preço não atualizado' };
  try {
    const itemId = String(produto.tiktok_item_id);
    const detalhe = await tt(`/product/202309/products/${encodeURIComponent(itemId)}`, { query: { shop_cipher: cipher() } });
    const plano = planejarPrecoTikTok({
      status: detalhe.status || '',
      skus: (detalhe.skus || []).map((sku) => ({
        preco_atual_cents: precoSku(sku),
        preco_site_antigo_cents: precoSiteDoSku(produtoAntigo, sku),
      })),
    }, produto.preco_cents, config.tiktokAcrescimoPublicacaoPct ?? 18);
    if (!plano.atualizar) {
      // Mensagem com o status em português quando o motivo é o status
      const mensagem = detalhe.status !== 'ACTIVATE'
        ? `produto ${statusPt(detalhe.status)} no TikTok — preço não atualizado`
        : plano.motivo;
      return { status: 'pulado', preco_cents: precoNovo, mensagem };
    }
    const r = await sincronizarProdutos([produto.id]);
    if (r.erros.length) return { status: 'erro', preco_cents: precoNovo, mensagem: r.erros.join('; ') };
    const sincronizado = r.sincronizados[0];
    if (!sincronizado || !sincronizado.acoes.includes('preço')) {
      return { status: 'pulado', preco_cents: precoNovo, mensagem: `produto ${sincronizado?.status || 'indisponível'} no TikTok — preço não atualizado` };
    }
    return { status: 'atualizado', preco_cents: precoNovo, mensagem: `atualizado para ${brl(precoNovo)}` };
  } catch (e) {
    return { status: 'erro', preco_cents: precoNovo, mensagem: e.message };
  }
}
