// Painel → Configurações: lê e grava as configurações da loja no banco (sem mexer no .env)
import { config, aplicarAjustes, valorCampo, origemCampo } from '../config.js';
import { SECOES, CAMPOS } from '../campos-config.js';
import { db, lerAjuste, salvarAjuste } from '../db.js';
import { sendJson, readJson, HttpError, limpar, emailValido } from '../http.js';
import { exigirAdmin, exigirUsuario, trocarSenha, definirSenha, validarNovaSenha, senhaDefinidaEm, renovarSessao } from '../auth.js';
import { emitir } from '../eventos.js';
import { enviarEmail, emailAtivo, avisarCelular, celularAtivo } from '../notificacoes.js';
import { apiMelhorEnvio } from '../frete.js';

const mascarar = (v) => (!v ? '' : v.length >= 12 ? `••••••${v.slice(-4)}` : '••••••');

function normalizar(campo, bruto) {
  // Segredos (tokens JWT, como o do Melhor Envio) passam de 1000 caracteres: não podem ser cortados.
  let v = limpar(bruto, campo.tipo === 'segredo' ? 4000 : 1000);
  const erro = (msg) => { throw new HttpError(400, `${campo.rotulo}: ${msg}`); };
  if (v === '') return '';
  switch (campo.tipo) {
    case 'url':
      v = v.replace(/\/+$/, '');
      if (!/^https?:\/\/[^\s/]+\.[^\s/]+(:\d+)?$|^http:\/\/localhost(:\d+)?$/i.test(v)) erro('use o endereço completo, ex.: https://www.dfr3d.com.br');
      return v;
    case 'email':
      if (!emailValido(v)) erro('e-mail inválido.');
      return v.toLowerCase();
    case 'telefone': {
      const d = v.replace(/\D/g, '');
      if (d.length < 10 || d.length > 13) erro('use DDD + número (ex.: 12 98102-0949).');
      return d.length <= 11 ? `55${d}` : d; // acrescenta o código do Brasil
    }
    case 'cep': {
      const d = v.replace(/\D/g, '');
      if (d.length !== 8) erro('o CEP precisa ter 8 números.');
      return d;
    }
    case 'numero': {
      const n = Number(v.replace(',', '.'));
      if (!Number.isFinite(n)) erro('número inválido.');
      if (campo.min !== undefined && n < campo.min) erro(`mínimo ${campo.min}.`);
      if (campo.max !== undefined && n > campo.max) erro(`máximo ${campo.max}.`);
      return String(n);
    }
    case 'dinheiro': {
      const n = parseFloat(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
      if (!Number.isFinite(n) || n < 0) erro('valor inválido (ex.: 25,00).');
      return n.toFixed(2).replace('.', ',');
    }
    case 'sim_nao':
      return v === 'true' || v === true ? 'true' : 'false';
    default:
      return v;
  }
}

function estado() {
  const salvos = lerAjuste('config', {});
  return {
    secoes: SECOES.map((s) => ({
      ...s,
      campos: s.campos.map((c) => {
        const valor = valorCampo(c.chave);
        return { ...c, origem: origemCampo(c.chave), definido: Boolean(valor), valor: c.tipo === 'segredo' ? mascarar(valor) : valor };
      }),
    })),
    base_url: config.baseUrl,
    total_salvos: Object.keys(salvos).length,
  };
}

async function testar(servico) {
  const ok = (msg) => ({ ok: true, msg }), falha = (msg) => ({ ok: false, msg });
  const req = async (url, headers) => {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    return { ok: r.ok, status: r.status, dados: await r.json().catch(() => ({})) };
  };
  switch (servico) {
    case 'pagamento': {
      if (!config.mp.accessToken) return falha('Preencha o Access Token.');
      const r = await req('https://api.mercadopago.com/users/me', { Authorization: `Bearer ${config.mp.accessToken}` });
      return r.ok ? ok(`Conectado à conta ${r.dados.nickname || r.dados.email || r.dados.id}${String(config.mp.accessToken).startsWith('TEST-') ? ' (credencial de TESTE)' : ''}.`) : falha(`O Mercado Pago recusou o token (erro ${r.status}).`);
    }
    case 'frete': {
      if (!config.melhorEnvio.token) return falha('Preencha o token do Melhor Envio.');
      const r = await req(`${apiMelhorEnvio()}/api/v2/me`, { Authorization: `Bearer ${config.melhorEnvio.token}`, Accept: 'application/json', 'User-Agent': `DFR 3D Loja (${config.melhorEnvio.email})` });
      if (!r.ok) return falha(`O Melhor Envio recusou o token (erro ${r.status}).${config.melhorEnvio.sandbox ? ' Atenção: modo sandbox ligado — o token precisa ser do sandbox.' : ''}`);
      return ok(`Conectado como ${[r.dados.firstname, r.dados.lastname].filter(Boolean).join(' ') || r.dados.email}${config.cepOrigem ? '' : ' — falta o CEP de origem'}.`);
    }
    case 'email': {
      if (!emailAtivo()) return falha('Preencha a chave do Brevo ou Resend e o remetente.');
      await enviarEmail({ para: config.email.admin, assunto: '✅ Teste de e-mail da loja DFR 3D', html: '<p>Funcionou! Os avisos da loja chegarão neste e-mail.</p>' });
      return ok(`E-mail de teste enviado para ${config.email.admin}. Confira a caixa de entrada (e o spam).`);
    }
    case 'celular': {
      if (!celularAtivo()) return falha('Preencha o Telegram ou o CallMeBot.');
      await avisarCelular('✅ Teste da loja DFR 3D: os avisos chegarão aqui.');
      return ok('Mensagem de teste enviada. Confira o celular.');
    }
    default:
      return falha('Este item não tem teste automático.');
  }
}

export function rotasConfiguracoes(r) {
  r.get('/api/admin/config', (req, res) => {
    const u = exigirAdmin(req);
    const linha = db.prepare('SELECT senha FROM usuarios WHERE id = ?').get(u.id);
    sendJson(res, 200, { ...estado(), usuario: u, senha_trocada_em: senhaDefinidaEm(linha) });
  });

  // Recebe só os campos alterados. Segredos: enviar '' apaga; não enviar mantém o atual.
  r.put('/api/admin/config', async (req, res) => {
    exigirAdmin(req);
    const { valores = {} } = await readJson(req);
    const salvos = lerAjuste('config', {});
    const alterados = [];
    for (const [chave, bruto] of Object.entries(valores)) {
      const campo = CAMPOS[chave];
      if (!campo) continue;
      const novo = normalizar(campo, bruto);
      if (valorCampo(chave) !== novo || !(chave in salvos)) {
        salvos[chave] = novo;
        if (valorCampo(chave) !== novo) alterados.push(campo.rotulo);
      }
    }
    salvarAjuste('config', salvos);
    aplicarAjustes(salvos);
    if (alterados.length) emitir('config:alterada', { campos: alterados });
    sendJson(res, 200, { ...estado(), alterados });
  });

  r.post('/api/admin/config/testar/:servico', async (req, res, { params }) => {
    exigirAdmin(req);
    try { sendJson(res, 200, await testar(params.servico)); }
    catch (e) { sendJson(res, 200, { ok: false, msg: e.message }); }
  });

  // Troca da própria senha (sócios e revenda)
  r.post('/api/admin/senha', async (req, res) => {
    const u = exigirUsuario(req);
    const b = await readJson(req);
    trocarSenha(u.id, b.atual, b.nova);
    emitir('admin:senha', { nome: u.nome });
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': renovarSessao(u.id) });
  });

  // ---------- Usuários (sócios criam acessos, definem senhas, ativam e desativam) ----------
  r.get('/api/admin/usuarios', (req, res) => {
    exigirAdmin(req);
    const lista = db.prepare('SELECT * FROM usuarios ORDER BY papel DESC, nome').all()
      .map((u) => ({ id: u.id, usuario: u.usuario, nome: u.nome, papel: u.papel, ativo: u.ativo === 1, senha_definida_em: senhaDefinidaEm(u) }));
    sendJson(res, 200, lista);
  });

  // Novo acesso (ex.: mais uma pessoa fazendo revenda)
  r.post('/api/admin/usuarios', async (req, res) => {
    const eu = exigirAdmin(req);
    const b = await readJson(req);
    const nome = limpar(b.nome, 120);
    const usuario = limpar(b.usuario, 30).toLowerCase();
    if (!nome) throw new HttpError(400, 'Informe o nome.');
    if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) throw new HttpError(400, 'Usuário: de 3 a 30 letras minúsculas, números, ponto, hífen ou _ (sem espaço nem acento).');
    if (!['socio', 'vendedora'].includes(b.papel)) throw new HttpError(400, 'Escolha o tipo de acesso.');
    validarNovaSenha(b.senha);
    if (db.prepare('SELECT 1 FROM usuarios WHERE usuario = ?').get(usuario)) throw new HttpError(400, 'Já existe alguém com esse usuário.');
    const id = Number(db.prepare('INSERT INTO usuarios (usuario, nome, papel) VALUES (?, ?, ?)').run(usuario, nome, b.papel).lastInsertRowid);
    definirSenha(id, b.senha);
    emitir('admin:senha', { nome, por: eu.nome });
    sendJson(res, 201, { ok: true });
  });

  r.put('/api/admin/usuarios/:id', async (req, res, { params }) => {
    const eu = exigirAdmin(req);
    const alvo = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(params.id));
    if (!alvo) throw new HttpError(404, 'Usuário não encontrado.');
    const b = await readJson(req);
    if (b.senha !== undefined) {
      definirSenha(alvo.id, b.senha);
      emitir('admin:senha', { nome: alvo.nome, por: eu.nome });
    }
    if (b.ativo !== undefined) {
      if (alvo.id === eu.id && !b.ativo) throw new HttpError(400, 'Você não pode desativar o seu próprio acesso.');
      db.prepare('UPDATE usuarios SET ativo = ? WHERE id = ?').run(b.ativo ? 1 : 0, alvo.id);
    }
    // Quem trocou a própria senha por aqui continua conectado
    sendJson(res, 200, { ok: true }, alvo.id === eu.id && b.senha !== undefined ? { 'Set-Cookie': renovarSessao(eu.id) } : {});
  });
}
