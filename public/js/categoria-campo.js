// Campo de categoria do produto: sugere as categorias já cadastradas e, se a digitada não existir,
// mostra o botão "Criar categoria". Uso: CategoriaCampo.montar(input, ['Decoração', …]) → { valida() }
window.CategoriaCampo = (() => {
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

  function montar(input, existentes) {
    const nomes = [...new Map(existentes.filter(Boolean).map((n) => [norm(n), String(n).trim()])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const lista = document.createElement('datalist');
    lista.id = `cats-${Math.random().toString(36).slice(2, 8)}`;
    lista.innerHTML = nomes.map((n) => `<option value="${n.replace(/"/g, '&quot;')}">`).join('');
    input.setAttribute('list', lista.id);
    input.autocomplete = 'off';
    const aviso = document.createElement('div');
    aviso.className = 'ajuda';
    input.after(lista, aviso);

    let criada = '';            // categoria nova que a pessoa já confirmou
    const inicial = norm(input.value);
    const existe = (v) => nomes.some((n) => norm(n) === norm(v));
    const atualizar = () => {
      const v = input.value.trim();
      if (!v || existe(v) || norm(v) === norm(criada)) {
        aviso.innerHTML = v && norm(v) === norm(criada) && !existe(v) ? '✔ Categoria nova — será criada ao salvar.' : '';
        return;
      }
      const sugestoes = nomes.filter((n) => norm(n).includes(norm(v))).slice(0, 4);
      aviso.innerHTML = `${sugestoes.length ? `Parecidas: ${sugestoes.map((n) => `<button type="button" class="link-btn" data-usar="${n.replace(/"/g, '&quot;')}">${n.replace(/</g, '&lt;')}</button>`).join(' · ')}<br>` : 'Categoria não encontrada. '}
        <button type="button" class="btn pequeno contorno" data-criar><span>+ Criar categoria “${v.replace(/</g, '&lt;')}”</span></button>`;
    };
    input.addEventListener('input', atualizar);
    aviso.addEventListener('click', (e) => {
      const usar = e.target.closest('[data-usar]'), criar = e.target.closest('[data-criar]');
      if (usar) { input.value = usar.dataset.usar; atualizar(); }
      if (criar) { criada = input.value.trim(); atualizar(); }
    });
    atualizar();
    return {
      /** false (e avisa) se a categoria digitada é nova e ainda não foi criada pelo botão. */
      valida() {
        const v = input.value.trim();
        if (!v || existe(v) || norm(v) === norm(criada) || norm(v) === inicial) return true;
        input.focus(); aviso.scrollIntoView({ block: 'nearest' });
        return false;
      },
    };
  }
  return { montar };
})();
