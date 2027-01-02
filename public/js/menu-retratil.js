// Menu lateral retraível (painel e /vendas): botão "Esconder menu" dentro dele e botão "☰ Menu" para trazer de volta.
// O estado fica guardado neste aparelho. Uso: MenuRetratil.ligar() depois de montar o .admin.
window.MenuRetratil = (() => {
  const CHAVE = 'dfr-menu-oculto';
  function ligar() {
    const admin = document.querySelector('.admin'), aside = admin?.querySelector('aside');
    if (!admin || !aside || admin.querySelector('.menu-mostrar')) return;
    const esconder = document.createElement('button');
    esconder.type = 'button'; esconder.className = 'menu-esconder'; esconder.textContent = '« Esconder menu';
    aside.prepend(esconder);
    const mostrar = document.createElement('button');
    mostrar.type = 'button'; mostrar.className = 'menu-mostrar'; mostrar.textContent = '☰ Menu'; mostrar.setAttribute('aria-label', 'Mostrar o menu');
    admin.append(mostrar);
    const definir = (oculto) => {
      admin.classList.toggle('menu-oculto', oculto);
      try { localStorage.setItem(CHAVE, oculto ? '1' : '0'); } catch {}
    };
    esconder.onclick = () => definir(true);
    mostrar.onclick = () => definir(false);
    let salvo = false;
    try { salvo = localStorage.getItem(CHAVE) === '1'; } catch {}
    admin.classList.toggle('menu-oculto', salvo);
  }
  return { ligar };
})();
