// Menu lateral retraível (painel e /vendas). No computador: uma alça na borda do menu o recolhe para a esquerda;
// no celular (barra de baixo / topo): ⌄ esconde e ☰ traz de volta. O estado fica guardado neste aparelho.
// Uso: MenuRetratil.ligar() depois de montar o .admin.
window.MenuRetratil = (() => {
  const CHAVE = 'dfr-menu-oculto';
  const botao = (classe, rotulo, texto) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = classe; b.setAttribute('aria-label', rotulo); b.title = rotulo; b.textContent = texto;
    return b;
  };
  function ligar() {
    const admin = document.querySelector('.admin'), aside = admin?.querySelector('aside');
    if (!admin || !aside || admin.querySelector('.menu-alca')) return;
    const alca = botao('menu-alca', 'Recolher o menu', '‹');        // computador
    const esconder = botao('menu-esconder', 'Esconder o menu', '⌄'); // celular
    const mostrar = botao('menu-mostrar', 'Mostrar o menu', '☰ Menu'); // celular
    aside.prepend(esconder);
    admin.append(alca, mostrar);
    const definir = (oculto) => {
      admin.classList.toggle('menu-oculto', oculto);
      alca.textContent = oculto ? '›' : '‹';
      alca.setAttribute('aria-label', oculto ? 'Mostrar o menu' : 'Recolher o menu'); alca.title = alca.getAttribute('aria-label');
      try { localStorage.setItem(CHAVE, oculto ? '1' : '0'); } catch {}
    };
    alca.onclick = () => definir(!admin.classList.contains('menu-oculto'));
    esconder.onclick = () => definir(true);
    mostrar.onclick = () => definir(false);
    let salvo = false;
    try { salvo = localStorage.getItem(CHAVE) === '1'; } catch {}
    definir(salvo);
  }
  return { ligar };
})();
