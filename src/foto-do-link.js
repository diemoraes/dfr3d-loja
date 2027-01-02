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

/** Bytes da imagem de capa do link. */
export async function fotoDoLink(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { throw new HttpError(400, 'Link inválido.'); }
  await conferirDestino(u);
  const { buf } = await pedir(u.href, 'text/html,application/xhtml+xml', 3 * 1024 * 1024);
  const html = buf.toString('utf8');
  const achada = meta(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'])
    || /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1] || '';
  if (!achada) throw new HttpError(404, 'Esse link não informa uma foto de capa. Envie a foto manualmente.');
  const img = new URL(achada, u);
  await conferirDestino(img);
  const { buf: bytes, tipo } = await pedir(img.href, 'image/*', 5 * 1024 * 1024);
  if (tipo && !/^image\//i.test(tipo)) throw new HttpError(502, 'A foto do link não é uma imagem válida.');
  return bytes;
}
