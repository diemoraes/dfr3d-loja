// Perfil da vendedora: relatório do que vendeu + extrato do que recebeu.
// Usado em /vendas ("Meu perfil") e no painel (Vendedoras). Uso: PerfilVendedora.montar(el, { esc, brl, api, toast, usuarioId, editavel })  (editavel: sócio ajusta o repasse de cada venda)
window.PerfilVendedora = (() => {
  const dataBr = (s) => { const [d, h = ''] = String(s || '').split(/[ T]/); const [a, m, di] = d.split('-'); return a ? `${di}/${m}/${a}${h ? ' ' + h.slice(0, 5) : ''}` : ''; };

  async function montar(el, { esc, brl, api, toast, usuarioId = '', editavel = false }) {
    let de = '', ate = '';
    const carregar = async () => {
      let d;
      try { d = await api(`/api/vendas/perfil?usuario_id=${usuarioId}&de=${de}&ate=${ate}`); } catch (e) { return toast(e.message); }
      const r = d.resumo, forma = (f) => esc(d.formas[f] || f || '');
      el.innerHTML = `
        <div class="linha-campos" style="align-items:end;margin-bottom:1rem">
          <div class="campo"><label for="pf-de">De</label><input id="pf-de" type="date" value="${de}"></div>
          <div class="campo"><label for="pf-ate">Até</label><input id="pf-ate" type="date" value="${ate}"></div>
          <div class="campo"><button class="btn contorno" id="pf-limpar" type="button"><span>Todo o período</span></button></div>
        </div>
        <div class="cards-resumo">
          <div class="caixa"><div class="suave">Vendas</div><div class="valor">${r.vendas}</div></div>
          <div class="caixa"><div class="suave">Vendido</div><div class="valor">${brl(r.vendido_cents)}</div></div>
          <div class="caixa"><div class="suave">Recebido</div><div class="valor">${brl(r.recebido_cents)}</div></div>
          <div class="caixa"><div class="suave">Falta receber</div><div class="valor ${r.a_receber_cents ? 'vermelho' : ''}">${brl(r.a_receber_cents)}</div></div>
          <div class="caixa"><div class="suave">Repasse à loja</div><div class="valor">${brl(r.repasse_cents)}</div>${r.repasse_pendentes ? `<div class="ajuda vermelho">${r.repasse_pendentes} venda(s) sem repasse definido</div>` : ''}</div>
          <div class="caixa"><div class="suave">Fica com a vendedora</div><div class="valor">${brl(r.margem_cents)}</div></div>
        </div>
        <h2 style="margin-top:1.6rem">Relatório de vendas</h2>
        ${d.vendas.length ? `<div class="tabela-wrap"><table><thead><tr><th>Venda</th><th>Itens</th><th>Total</th><th>Recebido</th><th>Repasse à loja</th><th>Fica com ela</th></tr></thead><tbody>
          ${d.vendas.map((v) => `<tr><td><strong>${esc(v.codigo)}</strong><div class="suave" style="font-size:.8rem">${dataBr(v.data)} · ${esc(v.cliente)}</div></td>
            <td>${v.itens.map((i) => `${i.quantidade}× ${esc(i.nome)}${i.variacao ? ' · ' + esc(i.variacao) : ''}`).join('<br>')}</td>
            <td>${brl(v.total_cents)}${v.desconto_cents ? `<div class="suave" style="font-size:.8rem">desc. ${brl(v.desconto_cents)}</div>` : ''}</td>
            <td>${brl(v.pago_cents)}${v.saldo_cents ? `<div class="vermelho" style="font-size:.8rem">falta ${brl(v.saldo_cents)}</div>` : ''}</td>
            <td>${editavel
              ? `<input data-repasse="${esc(v.codigo)}" inputmode="decimal" style="width:6rem;padding:.25rem .4rem" value="${v.repasse_cents === null ? '' : (v.repasse_cents / 100).toFixed(2).replace('.', ',')}" placeholder="definir" title="Vazio = calcula pelo preço de revenda do produto">${v.repasse_ajustado ? '<div class="suave" style="font-size:.75rem">ajustado</div>' : ''}`
              : v.repasse_cents === null ? '<span class="suave">a definir</span>' : brl(v.repasse_cents)}</td>
            <td>${v.margem_cents === null ? '—' : brl(v.margem_cents)}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhuma venda no período.</p></div>'}
        <h2 style="margin-top:1.6rem">Extrato de recebimentos</h2>
        ${d.extrato.length ? `<div class="tabela-wrap"><table><thead><tr><th>Data</th><th>Venda</th><th>Forma</th><th>Valor</th></tr></thead><tbody>
          ${d.extrato.map((x) => `<tr><td>${dataBr(x.data)}</td><td>${esc(x.codigo)}<div class="suave" style="font-size:.8rem">${esc(x.cliente)}</div></td>
            <td>${forma(x.forma)}${x.tipo === 'sinal' ? ' <span class="suave">· sinal</span>' : ''}</td><td><strong>${brl(x.valor_cents)}</strong></td></tr>`).join('')}
          <tr><td colspan="3"><strong>Total recebido</strong></td><td><strong>${brl(r.recebido_cents)}</strong></td></tr>
        </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhum recebimento no período.</p></div>'}
        <p class="ajuda">Repasse = o que vai para a loja (preço de revenda dos produtos, ajustável por venda pelos sócios). Fica com a vendedora = total da venda − repasse.</p>`;
      el.querySelector('#pf-de').onchange = (e) => { de = e.target.value; carregar(); };
      el.querySelector('#pf-ate').onchange = (e) => { ate = e.target.value; carregar(); };
      el.querySelectorAll('[data-repasse]').forEach((i) => i.onchange = async () => {
        try { await api('/api/admin/vendas/' + encodeURIComponent(i.dataset.repasse) + '/repasse', { method: 'PUT', body: { repasse: i.value } }); toast('Repasse atualizado.'); carregar(); }
        catch (e) { toast(e.message); }
      });
      el.querySelector('#pf-limpar').onclick = () => { de = ate = ''; carregar(); };
    };
    await carregar();
  }
  return { montar };
})();
