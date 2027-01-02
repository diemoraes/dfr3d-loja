// Busca a foto de capa de uma página (og:image) para usar no cadastro: link do MakerWorld ou de qualquer site.
// Só faz o pedido que um navegador faria; se o site recusar acesso automático (erro 403 etc.), devolve um aviso claro.
import dns from 'node:dns/promises';
import net from 'node:net';
import { HttpError } from './http.js';

const UA = 'Mozilla/5.0 (compatible; DFR3D-Loja/1.0; +cadastro-de-produto)';

// Não deixa o servidor ser usado para ler endereços internos (localhost, rede privada)
const enderecoPrivado = (ip) => /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|fc|fd|fe80)/i.test(ip);
async function conferirDestino(u) {
  exigirProtocolo(u);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((x) => x.address);
  if (!ips.length) throw new HttpError(400, 'Não consegui encontrar esse endereço.');
  if (ips.some(enderecoPrivado)) throw new HttpError(400, 'Endereço não permitido.');
}
function exigirProtocolo(u) {
  if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, 'O link precisa começar com http:// ou https://.');
}

const meta = (html, nomes) => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const chave = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!nomes.includes(chave)) continue;
    const v = /content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (v) return v.replace(/&amp;/g, '&');
  }
  return '';
};

async function pedir(url, tipo, limite) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: tipo }, redirect: 'follow', signal: AbortSignal.timeout(10_000) });
  if (res.status === 403 || res.status === 401 || res.status === 429) throw new HttpError(502, `Esse site não deixa o sistema buscar a foto sozinho (erro ${res.status}). Salve a imagem e envie manualmente.`);
  if (!res.ok) throw new HttpError(502, `Não consegui abrir o link (erro ${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > limite) throw new HttpError(502, 'O arquivo do link é grande demais.');
  return { buf, tipo: res.headers.get('content-type') || '' };
}

/** Abre a página do link e devolve o HTML. */
async function paginaDoLink(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { throw new HttpError(400, 'Link inválido.'); }
  await conferirDestino(u);
  const { buf } = await pedir(u.href, 'text/html,application/xhtml+xml', 3 * 1024 * 1024);
  return { u, html: buf.toString('utf8') };
}

const entidades = (t) => String(t || '').replace(/&(amp|quot|lt|gt|apos|#39|#x27|nbsp);/g, (_, e) => ({ amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", '#39': "'", '#x27': "'", nbsp: ' ' }[e])).replace(/\s+/g, ' ').trim();

/** Dados de JSON-LD da página (Product / CreativeWork…), quando existirem. */
function jsonLd(html) {
  const achados = [];
  const visitar = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(visitar);
    if (n.name || n.description || n.image) achados.push(n);
    visitar(n['@graph']);
  };
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { visitar(JSON.parse(m[1])); } catch { /* ignora */ } }
  return achados.find((n) => /Product|CreativeWork|3DModel|Article/i.test([].concat(n['@type'] || []).join(' '))) || achados[0] || {};
}

const primeiraImagem = (v) => (Array.isArray(v) ? primeiraImagem(v[0]) : typeof v === 'object' && v ? v.url || '' : String(v || ''));

/** Tira o nome do site do fim do título ("Modelo X | MakerWorld" → "Modelo X"). */
function limparTitulo(t, host) {
  const site = host.replace(/^www\./, '').split('.')[0].toLowerCase();
  const partes = String(t).split(/\s+[|–—-]\s+/);
  while (partes.length > 1 && partes[partes.length - 1].toLowerCase().replace(/[^a-z0-9]/g, '').includes(site)) partes.pop();
  return partes.join(' - ').trim();
}

const tipoDaImagem = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : '');

/**
 * Tudo o que dá para tirar da página do link: título, descrição, autor, palavras-chave e a foto de capa (como data URL).
 * Só usa o que o próprio site publica (og:*, JSON-LD). Site que bloqueia acesso automático devolve um aviso.
 */
export async function infoDoLink(link) {
  const { u, html } = await paginaDoLink(link);
  const ld = jsonLd(html);
  const titulo = limparTitulo(entidades(meta(html, ['og:title', 'twitter:title']) || ld.name || /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] || ''), u.hostname).slice(0, 120);
  const descricao = entidades(meta(html, ['og:description', 'twitter:description', 'description']) || ld.description || '').slice(0, 1500);
  const autor = entidades(typeof ld.author === 'string' ? ld.author : ld.author?.name || meta(html, ['author', 'article:author']) || '').slice(0, 80);
  const palavras = (Array.isArray(ld.keywords) ? ld.keywords.join(',') : String(ld.keywords || meta(html, ['keywords', 'article:tag']) || ''))
    .split(',').map((x) => entidades(x)).filter(Boolean).slice(0, 12);
  let imagem = '', aviso = '';
  const url = meta(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) || primeiraImagem(ld.image) || /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1] || '';
  if (url) {
    try {
      const img = new URL(url, u);
      await conferirDestino(img);
      const { buf } = await pedir(img.href, 'image/*', 5 * 1024 * 1024);
      const tipo = tipoDaImagem(buf);
      if (tipo) imagem = `data:${tipo};base64,${buf.toString('base64')}`; else aviso = 'A foto do link não está em JPG, PNG ou WEBP.';
    } catch (e) { aviso = `A foto não veio: ${e.message}`; }
  }
  if (!titulo && !descricao && !imagem) throw new HttpError(404, 'Esse link não publica informações que o sistema consiga ler. Preencha manualmente.');
  return { titulo, descricao, autor, palavras, imagem, aviso, site: u.hostname.replace(/^www\./, '') };
}

/**
 * Mesma resposta de infoDoLink, mas a partir do que o usuário copiou do próprio navegador (atalho "Copiar do MakerWorld"):
 * serve para sites que bloqueiam o acesso do servidor. `d` = { url, titulo, descricao, imagem, palavras, ld }.
 */
export async function infoDosDadosColados(d) {
  if (!d || typeof d !== 'object') throw new HttpError(400, 'Os dados colados não são válidos.');
  let host = '';
  try { host = new URL(String(d.url || '')).hostname; } catch { /* sem link */ }
  let ld = {};
  try { ld = jsonLd(`<script type="application/ld+json">${String(d.ld || '[]').replace(/<\/script/gi, '')}</script>`); } catch { /* ignora */ }
  const titulo = limparTitulo(entidades(d.titulo || ld.name || ''), host || 'x').slice(0, 120);
  const descricao = entidades(d.descricao || ld.description || '').slice(0, 1500);
  const autor = entidades(typeof ld.author === 'string' ? ld.author : ld.author?.name || '').slice(0, 80);
  const palavras = String(d.palavras || (Array.isArray(ld.keywords) ? ld.keywords.join(',') : ld.keywords) || '').split(',').map((x) => entidades(x)).filter(Boolean).slice(0, 12);
  let imagem = '', aviso = '';
  const url = String(d.imagem || primeiraImagem(ld.image) || '').trim();
  if (url) {
    try {
      const img = new URL(url);
      await conferirDestino(img);
      const { buf } = await pedir(img.href, 'image/*', 5 * 1024 * 1024);
      const tipo = tipoDaImagem(buf);
      if (tipo) imagem = `data:${tipo};base64,${buf.toString('base64')}`; else aviso = 'A foto não está em JPG, PNG ou WEBP.';
    } catch (e) { aviso = `A foto não veio: ${e.message}`; }
  }
  if (!titulo && !descricao && !imagem) throw new HttpError(400, 'Não encontrei informações nos dados colados.');
  return { titulo, descricao, autor, palavras, imagem, aviso, site: host.replace(/^www\./, '') };
}

/** Bytes da imagem de capa do link. */
export async function fotoDoLink(link) {
  const { u, html } = await paginaDoLink(link);
  const achada = meta(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'])
    || /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1] || '';
  if (!achada) throw new HttpError(404, 'Esse link não informa uma foto de capa. Envie a foto manualmente.');
  const img = new URL(achada, u);
  await conferirDestino(img);
  const { buf: bytes, tipo } = await pedir(img.href, 'image/*', 5 * 1024 * 1024);
  if (tipo && !/^image\//i.test(tipo)) throw new HttpError(502, 'A foto do link não é uma imagem válida.');
  return bytes;
}
