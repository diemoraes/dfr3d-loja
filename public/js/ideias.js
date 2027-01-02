// Ideias de Impressão: pré-cadastro de itens que ainda não foram produzidos. Mesma ficha do produto;
// o botão "Enviar para produção" cria uma peça na Linha de produção, sempre sem prioridade (nas últimas posições).
// Uso: Ideias.montar(elemento, { api, esc, toast, abrirGaveta, fecharGaveta, foto, semAcento, formIdeia(p, aoMudar), irParaProducao })
window.Ideias = (() => {
  async function montar(el, ctx) {
    const { api, esc, toast, abrirGaveta, fecharGaveta, foto, semAcento, formIdeia, irParaProducao } = ctx;
    const recarregar = () => montar(el, ctx).catch((e) => toast(e.message));
    const lista = await api('/api/admin/produtos?ideias=1');
    let termo = '';
    const desenhar = () => {
      const t = semAcento(termo);
      const vis = lista.filter((p) => !t || semAcento(`${p.nome} ${p.categoria}`).includes(t));
      const card = (p) => `<div class="card-pdv">
        <div class="mini-foto" data-editar="${p.id}" style="cursor:pointer">${foto(p.imagens[0])}</div>
        <div class="nome">${esc(p.nome)}</div>
        ${p.categoria ? `<div class="suave" style="font-size:.78rem">${esc(p.categoria)}</div>` : ''}
        ${p.cores?.length ? `<div class="suave" style="font-size:.78rem">🎨 ${p.cores.map(esc).join(', ')}</div>` : ''}
        ${p.makerworld_url ? `<a class="suave" style="font-size:.78rem" href="${esc(p.makerworld_url)}" target="_blank" rel="noopener">🔗 MakerWorld ↗</a>` : ''}
        <div class="acoes-card acoes-ideia"><button type="button" class="btn pequeno contorno" data-editar="${p.id}"><span>🔍 Detalhes</span></button>
          <button type="button" class="btn pequeno" data-enviar="${p.id}"><span>🖨️ Enviar para produção</span></button></div>
        ${p.makerworld_url && !p.imagens.length ? `<button type="button" class="link-btn" data-foto-link="${p.id}">📷 Buscar foto do link</button>` : ''}
        <button type="button" class="link-btn" data-virar="${p.id}">Virar produto</button></div>`;
      // Organizado por categoria (A–Z; as sem categoria por último)
      const grupos = new Map();
      for (const p of vis) { const k = (p.categoria || '').trim() || 'Sem categoria'; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(p); }
      const ordem = [...grupos.keys()].sort((a, b) => (a === 'Sem categoria') - (b === 'Sem categoria') || a.localeCompare(b, 'pt-BR'));
      el.querySelector('#grade-ideias').innerHTML = vis.length ? ordem.map((k) => `<details class="grupo-ideias" open><summary><span>${esc(k)}</span> <span class="n">${grupos.get(k).length}</span></summary>
        <div class="grade-pdv">${grupos.get(k).map(card).join('')}</div></details>`).join('')
        : '<div class="caixa vazio"><p class="suave">Nenhuma ideia ainda. Use “+ Nova ideia” para guardar o que você quer imprimir.</p></div>';
    };
    el.innerHTML = `<div class="cabecalho"><h1>💡 Ideias de Impressão</h1><button class="btn" id="nova-ideia"><span>+ Nova ideia</span></button></div>
      <p class="ajuda" style="margin-top:-.8rem">Itens que você ainda quer imprimir. Quando decidir, envie para a <b>Linha de produção</b>: a peça entra sem prioridade, depois das já vendidas.</p>
      <input id="busca-ideias" type="search" placeholder="Buscar ideia" autocomplete="off" style="margin-bottom:1rem"><div id="grade-ideias"></div>`;
    desenhar();
    el.querySelector('#busca-ideias').oninput = (e) => { termo = e.target.value; desenhar(); };
    el.querySelector('#nova-ideia').onclick = () => formIdeia(null, recarregar);
    el.querySelector('#grade-ideias').onclick = async (e) => {
      const ed = e.target.closest('[data-editar]');
      if (ed) return formIdeia(lista.find((p) => p.id === Number(ed.dataset.editar)), recarregar);
      const fl = e.target.closest('[data-foto-link]');
      if (fl) {
        fl.disabled = true; fl.textContent = 'Buscando…';
        try { await api(`/api/admin/produtos/${fl.dataset.fotoLink}/foto-do-link`, { method: 'POST', body: {} }); toast('Foto trazida do link.'); recarregar(); }
        catch (err) { toast(err.message); fl.disabled = false; fl.textContent = '📷 Buscar foto do link'; }
        return;
      }
      const vir = e.target.closest('[data-virar]');
      if (vir) {
        if (!confirm('Transformar esta ideia em produto? Ele fica inativo até você completar preço e estoque em Produtos.')) return;
        try { await api(`/api/admin/ideias/${vir.dataset.virar}/virar-produto`, { method: 'POST', body: {} }); toast('Virou produto (inativo). Complete em Produtos.'); recarregar(); } catch (err) { toast(err.message); }
        return;
      }
      const env = e.target.closest('[data-enviar]');
      if (!env) return;
      const p = lista.find((x) => x.id === Number(env.dataset.enviar));
      abrirGaveta(`<span class="etiqueta">Enviar para produção</span><h2>${esc(p.nome)}</h2>
        <p>A peça entra na <b>Linha de produção</b>, <b>sem prioridade</b>, nas últimas posições (depois das peças já vendidas).</p>
        <form id="form-enviar-ideia"><div class="campo"><label for="ie-qtd">Quantidade a imprimir</label><input id="ie-qtd" type="number" min="1" value="1" required></div>
          ${p.cores?.length ? `<div class="campo"><label for="ie-cor">Cor</label><select id="ie-cor"><option value="">Sem definir</option>${p.cores.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>` : ''}
          <div class="acoes-gaveta"><button class="btn"><span>🖨️ Enviar para produção</span></button></div></form>`);
      document.querySelector('#form-enviar-ideia').onsubmit = async (ev) => {
        ev.preventDefault();
        try {
          await api(`/api/admin/producao/ideias/${p.id}/enviar`, { method: 'POST', body: { quantidade: document.querySelector('#ie-qtd').value, cor: document.querySelector('#ie-cor')?.value || '' } });
          fecharGaveta(); toast('Enviada para a Linha de produção.');
          irParaProducao?.();
        } catch (err) { toast(err.message); }
      };
    };
  }
  return { montar };
})();
