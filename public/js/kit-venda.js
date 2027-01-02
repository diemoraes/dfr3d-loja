// Kit da venda (sacola, cartão de visita, cartão de agradecimento…): botões de um toque com − / +.
// Usado no PDV (/vendas) e no pedido do painel. Os itens "vai em toda venda" já vêm marcados.
window.KitVenda = (() => {
  const custoDe = (i, q) => (i.custo_cents == null ? 0 : i.custo_cents * q / (i.unidade === 'g' ? 1000 : 1));

  /**
   * itens: insumos de /api/vendas/kit. inicial: [{insumo_id, quantidade}] (null = os de toda venda).
   * Devolve { valor(), custo() }.
   */
  function montar(el, itens, inicial, { esc, brl, aoMudar = () => {} }) {
    const qtd = new Map((inicial ?? itens.filter((i) => i.na_venda === 2).map((i) => ({ insumo_id: i.id, quantidade: 1 })))
      .filter((k) => itens.some((i) => i.id === k.insumo_id)).map((k) => [k.insumo_id, k.quantidade]));
    const custo = () => Math.round([...qtd].reduce((s, [id, q]) => s + custoDe(itens.find((i) => i.id === id), q), 0));
    const render = () => {
      if (!itens.length) { el.innerHTML = '<p class="ajuda" style="margin:0">Marque em Produção → 🧵 Insumos os itens que vão na venda (sacola, cartões…).</p>'; return; }
      el.innerHTML = `<div class="kit-venda">${itens.map((i) => {
        const q = qtd.get(i.id) || 0;
        return `<div class="kit-chip ${q ? 'ativo' : ''}">
          <button type="button" data-kit="${i.id}" aria-pressed="${q ? 'true' : 'false'}">${q ? '✓' : '+'} ${esc(i.nome)}${i.cor ? ` · ${esc(i.cor)}` : ''}${i.estoque <= 0 ? ' <span class="suave">(sem estoque)</span>' : ''}</button>
          ${q ? `<span class="kit-qtd"><button type="button" data-kit-menos="${i.id}" aria-label="Menos">−</button><b>${q}</b><button type="button" data-kit-mais="${i.id}" aria-label="Mais">+</button></span>` : ''}</div>`;
      }).join('')}</div>
        <div class="ajuda" style="margin-top:.4rem">${qtd.size ? `Custo do kit: <b>${brl(custo())}</b>` : 'Nenhum item no kit.'}${itens.some((i) => qtd.has(i.id) && i.custo_cents == null) ? ' · falta o custo de algum item nos Insumos' : ''}</div>`;
    };
    el.onclick = (e) => {
      const b = e.target.closest('[data-kit], [data-kit-mais], [data-kit-menos]');
      if (!b) return;
      const id = Number(b.dataset.kit || b.dataset.kitMais || b.dataset.kitMenos);
      const q = qtd.get(id) || 0;
      if (b.dataset.kit) { if (q) qtd.delete(id); else qtd.set(id, 1); }
      else if (b.dataset.kitMais) qtd.set(id, Math.min(q + 1, 100));
      else if (q <= 1) qtd.delete(id); else qtd.set(id, q - 1);
      render(); aoMudar();
    };
    render();
    return { valor: () => [...qtd].map(([insumo_id, quantidade]) => ({ insumo_id, quantidade })), custo };
  }

  return { montar, custoDe };
})();
