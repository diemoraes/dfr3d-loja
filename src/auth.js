// Login do painel e do PDV: usuário + senha, cookie assinado com HMAC (sem sessão no servidor).
// Papéis: 'socio' (painel completo) e 'vendedora' (acesso de revenda: PDV e encomendas em /vendas).
import crypto from 'node:crypto';
import { config } from './config.js';
import { parseCookies, HttpError, limpar } from './http.js';
import { emitir } from './eventos.js';
import { db, lerJson } from './db.js';

const COOKIE = 'dfr_admin';
const DURACAO_MS = 1000 * 60 * 60 * 12; // 12 horas

export const assinar = (dados) => crypto.createHmac('sha256', config.sessionSecret).update(dados).digest('base64url');

export function iguais(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Limite simples de tentativas de login por IP
const tentativas = new Map();
function checarLimite(ip) {
  const agora = Date.now();
  const t = tentativas.get(ip) || { n: 0, desde: agora };
  if (agora - t.desde > 15 * 60_000) { t.n = 0; t.desde = agora; }
  t.n++;
  tentativas.set(ip, t);
  if (t.n === 10) emitir('admin:tentativas', { ip, tentativas: t.n });
  if (t.n > 10) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos.');
}

// ---------- Senhas ----------
// Cada usuário tem a própria senha (hash scrypt). Sócio que ainda não definiu a dele entra com a
// senha antiga do painel (a trocada em Configurações ou a ADMIN_PASSWORD da Hostinger).
const lerSenha = (u) => lerJson(u?.senha, null);
const senhaLegada = () => lerJson(db.prepare("SELECT valor FROM ajustes WHERE chave = 'admin_senha'").get()?.valor, null);

function confereHash(salva, senha) {
  const h = crypto.scryptSync(String(senha || ''), Buffer.from(salva.sal, 'base64url'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(salva.hash, 'base64url'));
}

function senhaConfere(u, senha) {
  const propria = lerSenha(u);
  if (propria) return confereHash(propria, senha);
  if (u.papel !== 'socio') return false;
  const legada = senhaLegada();
  if (legada) return confereHash(legada, senha);
  return Boolean(config.adminPassword) && iguais(senha || '', config.adminPassword);
}

/** Muda quando a senha que vale para o usuário muda: derruba as sessões antigas. */
const versaoSenha = (u) => lerSenha(u)?.sal || (u.papel === 'socio' ? senhaLegada()?.sal || 'env' : 'sem-senha');

export function validarNovaSenha(nova) {
  nova = String(nova || '');
  if (nova.length < 10) throw new HttpError(400, 'A nova senha precisa ter pelo menos 10 caracteres.');
  if (!/[a-zA-Z]/.test(nova) || !/\d/.test(nova)) throw new HttpError(400, 'Use letras e números na nova senha.');
  return nova;
}

const buscarUsuario = (id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(id));
const publico = (u) => ({ id: u.id, usuario: u.usuario, nome: u.nome, papel: u.papel });

/** Grava a senha de um usuário (troca pela própria pessoa ou definida por um sócio). */
export function definirSenha(usuarioId, nova) {
  nova = validarNovaSenha(nova);
  const sal = crypto.randomBytes(16);
  const hash = crypto.scryptSync(nova, sal, 64);
  db.prepare('UPDATE usuarios SET senha = ? WHERE id = ?')
    .run(JSON.stringify({ sal: sal.toString('base64url'), hash: hash.toString('base64url'), em: new Date().toISOString() }), Number(usuarioId));
}

export function trocarSenha(usuarioId, atual, nova) {
  const u = buscarUsuario(usuarioId);
  if (!u || !senhaConfere(u, atual)) throw new HttpError(400, 'A senha atual está incorreta.');
  definirSenha(u.id, nova);
}

export const senhaDefinidaEm = (u) => lerSenha(u)?.em || null;

// ---------- Sessão ----------
function cookieSessao(usuarioId) {
  const u = buscarUsuario(usuarioId);
  const expira = Date.now() + DURACAO_MS;
  const valor = `${u.id}.${expira}.${assinar(`${u.id}.${expira}.${versaoSenha(u)}`)}`;
  const seguro = config.baseUrl.startsWith('https') ? '; Secure' : '';
  return `${COOKIE}=${valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DURACAO_MS / 1000}${seguro}`;
}

const SAL_FALSO = { sal: crypto.randomBytes(16).toString('base64url'), hash: crypto.randomBytes(64).toString('base64url') };

export function login(req, usuario, senha) {
  checarLimite(req.socket.remoteAddress);
  const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ? AND ativo = 1').get(limpar(usuario, 60).toLowerCase());
  if (!u) { confereHash(SAL_FALSO, senha); throw new HttpError(401, 'Usuário ou senha incorretos.'); } // mesmo tempo de resposta
  if (u.papel === 'socio' && !lerSenha(u) && !senhaLegada() && !config.adminPassword) {
    throw new HttpError(500, 'Defina ADMIN_PASSWORD na Hostinger para o primeiro acesso ao painel.');
  }
  if (!senhaConfere(u, senha)) throw new HttpError(401, 'Usuário ou senha incorretos.');
  tentativas.delete(req.socket.remoteAddress);
  return { cookie: cookieSessao(u.id), usuario: publico(u) };
}

/** Novo cookie para a sessão atual depois de trocar a senha (as outras caem). */
export const renovarSessao = (usuarioId) => cookieSessao(usuarioId);

export function logoutCookie() {
  return `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

/** Usuário da sessão ({id, usuario, nome, papel}) ou null. */
export function usuarioLogado(req) {
  if (req._usuario !== undefined) return req._usuario;
  req._usuario = null;
  if (!config.sessionSecret) return null;
  const [id, expira, assinatura] = String(parseCookies(req)[COOKIE] || '').split('.');
  if (!assinatura || Number(expira) < Date.now()) return null;
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ? AND ativo = 1').get(Number(id));
  if (u && iguais(assinatura, assinar(`${u.id}.${expira}.${versaoSenha(u)}`))) req._usuario = publico(u);
  return req._usuario;
}

export function exigirUsuario(req) {
  const u = usuarioLogado(req);
  if (!u) throw new HttpError(401, 'Faça login.');
  return u;
}

/** Painel administrativo: só os sócios. */
export function exigirAdmin(req) {
  const u = exigirUsuario(req);
  if (u.papel !== 'socio') throw new HttpError(403, 'Acesso só para os sócios.');
  return u;
}
