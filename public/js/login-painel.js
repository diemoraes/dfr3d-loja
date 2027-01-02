// Tela de login (usuário + senha + verificação) usada no painel (/admin) e no PDV (/vendas)
window.LoginPainel = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function postar(caminho, corpo) {
    const res = await fetch(caminho, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo && JSON.stringify(corpo) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.erro || 'Erro inesperado.');
    return d;
  }

  /** Mostra o formulário em `app`; chama aoEntrar(usuario) depois do login. */
  function mostrar(app, aoEntrar) {
    const $ = (s) => app.querySelector(s);
    app.innerHTML = `<div class="login"><form class="caixa" id="form-login">
      <img src="/img/logo-transparente.png" alt="DFR 3D Impressão">
      <div id="erro-login"></div>
      <div class="campo"><label for="usuario">Usuário</label><input id="usuario" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="ex.: diego" autofocus></div>
      <div class="campo"><label for="senha">Senha</label><input id="senha" type="password" autocomplete="current-password"></div>
      <div class="campo" id="captcha"><p class="suave" style="font-size:.85rem">Carregando verificação…</p></div>
      <button class="btn bloco"><span>Entrar</span></button></form></div>`;
    let captcha = { tipo: 'imagem' }, tokenTurnstile = '';
    async function carregarCaptcha() {
      captcha = await postar('/api/admin/captcha').catch(() => ({ tipo: 'erro' }));
      const el = $('#captcha');
      if (captcha.tipo === 'turnstile') {
        el.innerHTML = '<div id="cf-turnstile"></div>';
        const montar = () => window.turnstile.render('#cf-turnstile', { sitekey: captcha.site_key, theme: 'dark', language: 'pt-br',
          callback: (t) => { tokenTurnstile = t; }, 'expired-callback': () => { tokenTurnstile = ''; } });
        if (window.turnstile) montar();
        else { const sc = document.createElement('script'); sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; sc.async = true; sc.onload = montar; document.head.append(sc); }
      } else if (captcha.tipo === 'imagem') {
        el.innerHTML = `<label for="captcha-resp">Digite o código da imagem</label>
          <div style="display:flex;gap:.6rem;align-items:center;margin-bottom:.5rem">
            <img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(captcha.svg)}" alt="Código de verificação" width="200" height="64" style="border-radius:10px;border:1px solid var(--linha)">
            <button type="button" class="btn pequeno contorno" id="novo-captcha" title="Gerar outro código" aria-label="Gerar outro código"><span>↻</span></button>
          </div>
          <input id="captcha-resp" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" placeholder="5 letras/números" style="text-transform:uppercase;letter-spacing:.2em">`;
        $('#novo-captcha').onclick = carregarCaptcha;
      } else {
        el.innerHTML = '<div class="aviso erro">Não foi possível carregar a verificação. Recarregue a página.</div>';
      }
    }
    carregarCaptcha();
    $('#form-login').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { usuario: $('#usuario').value.trim(), senha: $('#senha').value };
      if (captcha.tipo === 'turnstile') corpo.turnstile = tokenTurnstile;
      else { corpo.captcha_token = captcha.token; corpo.captcha_resposta = $('#captcha-resp')?.value; }
      try { const r = await postar('/api/admin/login', corpo); aoEntrar(r.usuario); }
      catch (err) {
        $('#erro-login').innerHTML = `<div class="aviso erro">${esc(err.message)}</div>`;
        if (captcha.tipo === 'turnstile') { window.turnstile?.reset(); tokenTurnstile = ''; } else carregarCaptcha();
      }
    };
  }

  return { mostrar };
})();
