// Integração com o TikTok Shop (Fase 1: leitura e importação de produtos → loja)
// Espelha o desenho da integração do Mercado Livre (src/mercadolivre.js):
// - App personalizado no Partner Center; chaves em Painel → Configurações → TikTok Shop
// - Loja conectada por OAuth (link de autorização + callback); tokens guardados em `ajustes`
// - Importação de produtos do TikTok como produtos da loja, com desconto configurável
// Nada é publicado ou alterado no TikTok nesta fase (publicação é a Fase 2).
import crypto from 'node:crypto';
import { config } from './config.js';
import { db, lerAjuste, salvarAjuste } from './db.js';
import { HttpError } from './http.js';
import { normalizar } from './catalogo.js';
import { categoriaDaLoja, baseSemCor } from './mercadolivre.js';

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
  const basesExistentes = new Set(db.prepare('SELECT nome FROM produtos').all().map((p) => normalizar(baseSemCor(p.nome).base)));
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
  for (const p of db.prepare('SELECT id, nome, tiktok_item_id FROM produtos ORDER BY id').all()) {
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
