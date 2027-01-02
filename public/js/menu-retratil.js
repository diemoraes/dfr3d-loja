// Menu lateral retraível (painel e /vendas).
// Computador: o botão de "painel" no topo do menu recolhe para uma faixa só com ícones (e expande de volta).
// Celular: ⌄ esconde o menu e ☰ Menu traz de volta. O estado fica guardado neste aparelho.
// Uso: MenuRetratil.ligar() depois de montar o .admin.
window.MenuRetratil = (() => {
  const CHAVE = 'dfr-menu-oculto';
  const ICONE_PAINEL = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>';
  const EMOJI = /^\s*(\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*/u;

  const botao = (classe, rotulo, html) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = classe; b.setAttribute('aria-label', rotulo); b.title = rotulo; b.innerHTML = html;
    return b;
  };

  /** Separa o emoji do início do item (vira o ícone da faixa) do texto (some quando o menu está recolhido). */
  function iconizar(el) {
    if (el.dataset.ico) return;
    el.dataset.ico = '1';
    const primeiro = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (!primeiro) return;
    const m = primeiro.textContent.match(EMOJI);
    if (m) {
      const ico = document.createElement('span');
      ico.className = 'ico'; ico.textContent = m[1]; ico.setAttribute('aria-hidden', 'true');
      primeiro.textContent = primeiro.textContent.slice(m[0].length);
      el.insertBefore(ico, primeiro);
    }
    for (const n of [...el.childNodes]) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const t = document.createElement('span');
      t.className = 'txt'; t.textContent = n.textContent.trim();
      el.replaceChild(t, n);
    }
    const nome = el.querySelector('.txt')?.textContent;
    if (nome) el.title = nome;
  }

  function ligar() {
    const admin = document.querySelector('.admin'), aside = admin?.querySelector('aside');
    if (!admin || !aside || admin.querySelector('.menu-toggle')) return;
    aside.querySelectorAll('button[data-aba], summary, .rodape-menu a').forEach(iconizar);

    const topo = document.createElement('div');
    topo.className = 'menu-topo';
    const logo = aside.querySelector('img');
    const alternar = botao('menu-toggle', 'Recolher o menu', ICONE_PAINEL);  // computador
    const esconder = botao('menu-esconder', 'Esconder o menu', '');            // celular
    const mostrar = botao('menu-mostrar', 'Mostrar o menu', '☰ Menu');         // celular
    if (logo) { aside.insertBefore(topo, logo); topo.append(logo, alternar); } else { aside.prepend(topo); topo.append(alternar); }
    aside.prepend(esconder);
    admin.append(mostrar);

    const definir = (oculto) => {
      admin.classList.toggle('menu-oculto', oculto);
      const t = oculto ? 'Expandir o menu' : 'Recolher o menu';
      alternar.title = t; alternar.setAttribute('aria-label', t);
      try { localStorage.setItem(CHAVE, oculto ? '1' : '0'); } catch {}
    };
    alternar.onclick = () => definir(!admin.classList.contains('menu-oculto'));
    esconder.onclick = () => definir(true);
    mostrar.onclick = () => definir(false);
    // Faixa de ícones: tocar no ícone de um grupo expande o menu já com o grupo aberto
    aside.addEventListener('click', (e) => {
      const resumo = e.target.closest('summary');
      if (!resumo || !admin.classList.contains('menu-oculto') || matchMedia('(max-width: 800px)').matches) return;
      e.preventDefault();
      resumo.parentElement.setAttribute('open', '');
      definir(false);
    }, true);
    let salvo = false;
    try { salvo = localStorage.getItem(CHAVE) === '1'; } catch {}
    definir(salvo);
  }
  return { ligar };
})();
