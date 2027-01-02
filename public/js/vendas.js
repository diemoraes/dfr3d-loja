// /vendas — PDV (venda no balcão) para todos e encomendas de revenda para a vendedora
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (c) => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const data = (s) => (s ? new Date(s.replace(' ', 'T')).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const foto = (src) => (src ? `<img src="${esc(src)}" alt="" loading="lazy">` : '<div class="placeholder">3D</div>');
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const centavos = (v) => { const n = Math.round(parseFloat(String(v || '0').replace(/\./g, '').replace(',', '.')) * 100); return Number.isFinite(n) ? n : NaN; };

  async function api(caminho, opcoes = {}) {
    const res = await fetch(caminho, { ...opcoes, headers: { 'Content-Type': 'application/json' },
      body: opcoes.body && typeof opcoes.body !== 'string' ? JSON.stringify(opcoes.body) : opcoes.body });
    const d = await res.json().catch(() => ({}));
    if (res.status === 401) { LoginPainel.mostrar($('#app'), iniciar); throw new Error('Sessão expirada. Entre de novo.'); }
    if (!res.ok) throw new Error(d.erro || 'Erro inesperado.');
    return d;
  }

  function toast(msg) {
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.append(t); }
    t.innerHTML = esc(msg); t.classList.add('visivel');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('visivel'), 3500);
  }

  const abrirGaveta = (html) => { $('#gaveta-conteudo').innerHTML = html; $('#gaveta').classList.add('aberta'); $('#fundo').classList.add('aberta'); $('#gaveta').scrollTop = 0; };
  const fecharGaveta = () => { $('#gaveta').classList.remove('aberta'); $('#fundo').classList.remove('aberta'); };
  $('#fechar').onclick = fecharGaveta; $('#fundo').onclick = fecharGaveta;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharGaveta(); });

  let me = null, catalogo = [], aba = '';
  const carrinho = { pdv: [], revenda: [] };

  async function iniciar() {
    me = (await api('/api/admin/me')).usuario;
    if (!me) return LoginPainel.mostrar($('#app'), iniciar);
    const vendedora = me.papel === 'vendedora';
    $('#app').innerHTML = `<div class="admin">
      <aside>
        <img src="/img/logo-transparente.png" alt="DFR 3D">
        <button data-aba="pdv">🧾 PDV</button>
        ${vendedora ? '<button data-aba="revenda">📦 Minhas encomendas</button>' : ''}
        <button data-aba="senha">🔑 Minha senha</button>
        <div class="rodape-menu"><span class="suave" style="font-size:.85rem;padding:.4rem .9rem">Olá, ${esc(me.nome)}</span>${vendedora ? '' : '<a href="/admin">Painel ↗</a>'}<a href="#" id="sair">Sair</a></div>
      </aside>
      <section class="conteudo" id="conteudo"></section></div>`;
    $('aside').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b) irPara(b.dataset.aba); };
    $('#sair').onclick = async (e) => { e.preventDefault(); await api('/api/admin/logout', { method: 'POST' }); LoginPainel.mostrar($('#app'), iniciar); };
    const pedida = location.hash.slice(1);
    irPara(['pdv', 'senha'].includes(pedida) || (pedida === 'revenda' && vendedora) ? pedida : (vendedora ? 'revenda' : 'pdv'));
  }

  function irPara(nova) {
    aba = nova; history.replaceState(null, '', '#' + nova);
    document.querySelectorAll('aside [data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === nova));
    ({ pdv, revenda, senha }[nova])().catch((e) => toast(e.message));
  }

  // ---------- Catálogo e escolha de opções (compartilhado entre PDV e revenda) ----------
  // A vendedora paga o preço de revenda também no PDV (a venda vira encomenda dela já entregue)
  const usaRevenda = (modo) => modo === 'revenda' || me.papel === 'vendedora';
  const precoDe = (p, modo, variacao) => {
    const v = p.variacoes.find((x) => x.nome === variacao);
    if (usaRevenda(modo)) return v ? v.preco_revenda_cents : p.preco_revenda_cents;
    return v ? v.preco_cents : p.preco_cents;
  };

  function gradeHtml(lista, modo) {
    if (!lista.length) return `<div class="caixa vazio"><p class="suave">${modo === 'revenda' ? 'Nenhum produto com preço de revenda ainda. Peça para os sócios cadastrarem.' : 'Nenhum produto encontrado.'}</p></div>`;
    return lista.map((p) => {
      const esgotado = modo === 'pdv' && !p.disponivel;
      const preco = usaRevenda(modo)
        ? `<strong>${brl(p.preco_revenda_cents)}</strong><div class="suave" style="font-size:.78rem">loja ${brl(p.preco_original_cents)}</div>`
        : `<strong>${p.variacoes.length ? 'a partir de ' : ''}${brl(p.preco_cents)}</strong>${p.promo_pct ? ` <span class="suave" style="font-size:.78rem">-${p.promo_pct}%</span>` : ''}`;
      const estoque = modo === 'pdv' && !p.sob_demanda ? `<div class="suave" style="font-size:.78rem">${p.estoque > 0 ? `${p.estoque} em estoque` : 'Esgotado'}</div>` : '';
      return `<button type="button" class="card-pdv" data-produto="${p.id}" ${esgotado ? 'disabled' : ''}>
        <div class="mini-foto">${foto(p.imagens[0])}</div><div class="nome">${esc(p.nome)}</div>${preco}${estoque}</button>`;
    }).join('');
  }

  function ligarGrade(el, lista, modo, aoMudar) {
    const filtrar = () => {
      const termo = semAcento($('#busca')?.value);
      $('#grade').innerHTML = gradeHtml(lista.filter((p) => !termo || semAcento(`${p.nome} ${p.categoria}`).includes(termo)), modo);
    };
    filtrar();
    $('#busca').oninput = filtrar;
    $('#grade').onclick = (e) => {
      const b = e.target.closest('[data-produto]');
      if (b) escolher(lista.find((p) => p.id === Number(b.dataset.produto)), modo, aoMudar);
    };
  }

  function adicionar(modo, item) {
    const chave = (i) => JSON.stringify([i.produto_id, i.variacao, i.cor, i.personalizacoes]);
    const igual = carrinho[modo].find((i) => chave(i) === chave(item));
    if (igual) igual.quantidade += item.quantidade; else carrinho[modo].push(item);
  }

  function escolher(p, modo, aoMudar) {
    const campos = modo === 'pdv' ? p.personalizacao_campos : [];
    const base = { produto_id: p.id, nome: p.nome, imagem: p.imagens[0] || '', variacao: '', cor: '', personalizacoes: [], quantidade: 1 };
    if (!p.variacoes.length && !p.cores.length && !campos.length) {
      adicionar(modo, { ...base, preco_cents: precoDe(p, modo, ''), preco_loja_cents: p.preco_original_cents });
      return aoMudar();
    }
    abrirGaveta(`<span class="etiqueta">${modo === 'pdv' ? 'Adicionar à venda' : 'Adicionar à encomenda'}</span><h2>${esc(p.nome)}</h2>
      <form id="form-opcoes">
        ${p.variacoes.length ? `<div class="campo"><label for="op-var">${esc(p.variacao_rotulo)}</label><select id="op-var" required><option value="">Escolha…</option>
          ${p.variacoes.map((v) => `<option value="${esc(v.nome)}">${esc(v.nome)} — ${brl(usaRevenda(modo) ? v.preco_revenda_cents : v.preco_cents)}</option>`).join('')}</select></div>` : ''}
        ${p.cores.length ? `<div class="campo"><label for="op-cor">Cor</label><select id="op-cor" required><option value="">Escolha…</option>${p.cores.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>` : ''}
        ${campos.map((c, i) => `<div class="campo"><label for="op-pers-${i}">${esc(c.rotulo)}${c.obrigatorio ? '' : ' <span class="suave">(opcional)</span>'}</label><input id="op-pers-${i}" maxlength="${c.max}" ${c.obrigatorio ? 'required' : ''}></div>`).join('')}
        <div class="campo"><label for="op-qtd">Quantidade</label><input id="op-qtd" type="number" min="1" max="${modo === 'revenda' ? 500 : 100}" value="1" required></div>
        <div class="acoes-gaveta"><button class="btn"><span>Adicionar</span></button></div>
      </form>`);
    $('#form-opcoes').onsubmit = (e) => {
      e.preventDefault();
      const variacao = $('#op-var')?.value || '';
      adicionar(modo, { ...base, variacao, cor: $('#op-cor')?.value || '',
        personalizacoes: campos.map((c, i) => ({ rotulo: c.rotulo, valor: $('#op-pers-' + i).value.trim() })),
        quantidade: Math.max(1, Math.floor(Number($('#op-qtd').value) || 1)),
        preco_cents: precoDe(p, modo, variacao),
        preco_loja_cents: p.variacoes.find((v) => v.nome === variacao)?.preco_original_cents ?? p.preco_original_cents });
      fecharGaveta(); aoMudar();
    };
  }

  const detalhe = (i) => [i.variacao, i.cor, ...(i.personalizacoes || []).filter((x) => x.valor).map((x) => `“${x.valor}”`), i.personalizacao && `“${i.personalizacao}”`]
    .filter(Boolean).map((x) => ` <strong class="vermelho">· ${esc(x)}</strong>`).join('');

  function itensCarrinhoHtml(modo) {
    const itens = carrinho[modo];
    if (!itens.length) return '<p class="suave" style="margin:.5rem 0">Toque nos produtos para adicionar.</p>';
    return itens.map((i, idx) => `<div class="item-carrinho"><div class="mini">${foto(i.imagem)}</div>
      <div>${esc(i.nome)}${detalhe(i)}<div class="qtd-pdv">
        <button type="button" class="btn pequeno contorno" data-menos="${idx}" aria-label="Diminuir">−</button><span>${i.quantidade}</span>
        <button type="button" class="btn pequeno contorno" data-mais="${idx}" aria-label="Aumentar">+</button>
        <span class="suave">× ${brl(i.preco_cents)}</span></div></div>
      <span>${brl(i.preco_cents * i.quantidade)}</span></div>`).join('');
  }

  function ligarQuantidades(el, modo, aoMudar) {
    el.onclick = (e) => {
      const menos = e.target.closest('[data-menos]'), mais = e.target.closest('[data-mais]');
      if (!menos && !mais) return;
      const i = carrinho[modo][Number((menos || mais).dataset.menos ?? (menos || mais).dataset.mais)];
      i.quantidade += mais ? 1 : -1;
      if (i.quantidade < 1) carrinho[modo].splice(carrinho[modo].indexOf(i), 1);
      aoMudar();
    };
  }

  const subtotal = (modo) => carrinho[modo].reduce((s, i) => s + i.preco_cents * i.quantidade, 0);
  const paraApi = (i) => ({ produto_id: i.produto_id, quantidade: i.quantidade, variacao: i.variacao, cor: i.cor, personalizacoes: i.personalizacoes });

  // ---------- PDV ----------
  let formaPdv = '';
  async function pdv() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Carregando…</p>';
    const [lista, historico, sacolas] = await Promise.all([api('/api/vendas/catalogo'), api('/api/vendas/pdv'), api('/api/vendas/sacolas')]);
    const socio = me.papel === 'socio';
    const linhaSacola = () => `<div class="linha-sacola" style="display:flex;gap:.5rem;margin-bottom:.4rem">
      <select name="sacola" style="flex:1"><option value="">Sem sacola</option>${sacolas.map((s) => `<option value="${s.id}">${esc(s.nome)}${s.cor ? ` · ${esc(s.cor)}` : ''}${s.estoque <= 0 ? ' (sem estoque)' : ''}</option>`).join('')}</select>
      <input name="qtd-sacola" type="number" min="1" max="100" value="1" style="width:70px" aria-label="Quantidade de sacolas"></div>`;
    catalogo = socio ? lista : lista.filter((p) => p.preco_revenda_cents !== null);
    const totalHoje = historico.hoje.reduce((s, h) => s + h.total, 0), nHoje = historico.hoje.reduce((s, h) => s + h.n, 0);
    c.innerHTML = `
      <div class="cabecalho"><h1>PDV</h1><input id="busca" type="search" placeholder="Buscar produto" style="width:260px" autocomplete="off"></div>
      ${socio ? '' : '<p class="ajuda" style="margin-top:-.8rem">Os valores são o seu preço de revenda. Cada venda entra no seu histórico de encomendas como <b>Entregue</b>.</p>'}
      <div class="pdv">
        <div class="grade-pdv" id="grade"></div>
        <form class="caixa carrinho-pdv" id="form-pdv">
          <h3 style="margin-top:0">Venda atual</h3>
          <div id="itens-pdv"></div>
          <div class="resumo" style="position:static" id="totais-pdv"></div>
          ${socio ? '<div class="campo"><label for="pdv-desc">Desconto (R$)</label><input id="pdv-desc" inputmode="decimal" placeholder="0,00"></div>' : ''}
          <div class="campo"><label>Pagamento</label><div class="formas-pdv">${Object.entries(historico.formas).map(([k, v]) => `<button type="button" class="btn pequeno ${k === formaPdv ? '' : 'contorno'}" data-forma="${k}"><span>${esc(v)}</span></button>`).join('')}</div></div>
          ${sacolas.length ? `<div class="campo"><label>Sacola usada</label><div id="sacolas-pdv">${linhaSacola()}</div>
            <button type="button" class="link-btn" id="add-sacola">+ outra sacola</button></div>` : ''}
          <div class="linha-campos">
            <div class="campo"><label for="pdv-cliente">Cliente <span class="suave">(opcional)</span></label><input id="pdv-cliente" autocomplete="off"></div>
            <div class="campo"><label for="pdv-tel">WhatsApp <span class="suave">(opcional)</span></label><input id="pdv-tel" inputmode="tel" autocomplete="off"></div>
          </div>
          <div class="campo"><label for="pdv-obs">Observação <span class="suave">(opcional)</span></label><input id="pdv-obs" autocomplete="off"></div>
          <button class="btn bloco" id="finalizar"><span>Finalizar venda</span></button>
        </form>
      </div>
      <h2 style="margin-top:2rem">Vendas de hoje ${socio ? '' : '(suas)'}</h2>
      <div class="cards-resumo">
        <div class="caixa"><div class="suave">Total do dia</div><div class="valor">${brl(totalHoje)}</div><div class="suave">${nHoje} venda(s)</div></div>
        ${historico.hoje.map((h) => `<div class="caixa"><div class="suave">${esc(historico.formas[h.forma_pagamento] || h.forma_pagamento)}</div><div class="valor">${brl(h.total)}</div><div class="suave">${h.n} venda(s)</div></div>`).join('')}
      </div>
      ${historico.vendas.length ? `<div class="tabela-wrap"><table><thead><tr><th>Venda</th><th>Itens</th><th>Pagamento</th>${socio ? '<th>Vendedor(a)</th>' : ''}<th>Total</th></tr></thead><tbody>
        ${historico.vendas.map((v) => `<tr style="cursor:default${v.status === 'cancelado' ? ';opacity:.5' : ''}">
          <td><strong>${esc(v.codigo)}</strong><div class="suave" style="font-size:.8rem">${data(v.criado_em)} · ${esc(v.cliente_nome)}${v.status === 'cancelado' ? ' · cancelada' : ''}</div></td>
          <td>${v.itens.map((i) => `${i.quantidade}× ${esc(i.nome)}`).join('<br>')}</td>
          <td>${esc(historico.formas[v.forma_pagamento] || v.forma_pagamento)}</td>${socio ? `<td>${esc(v.vendedor)}</td>` : ''}
          <td><strong>${brl(v.total_cents)}</strong>${v.desconto_cents ? `<div class="suave" style="font-size:.8rem">desc. ${brl(v.desconto_cents)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhuma venda no PDV ainda.</p></div>'}
      ${socio ? '<p class="ajuda">Para cancelar uma venda (o estoque volta), abra o pedido no painel → Pedidos e mude o status para Cancelado.</p>' : ''}`;

    const atualizar = () => {
      $('#itens-pdv').innerHTML = itensCarrinhoHtml('pdv');
      const desc = socio ? centavos($('#pdv-desc').value) || 0 : 0;
      const sub = subtotal('pdv');
      $('#totais-pdv').innerHTML = `${desc ? `<div class="linha"><span>Subtotal</span><span>${brl(sub)}</span></div><div class="linha desconto"><span>Desconto</span><span>- ${brl(desc)}</span></div>` : ''}
        <div class="linha total"><span>Total</span><span>${brl(Math.max(sub - desc, 0))}</span></div>`;
    };
    ligarGrade(c, catalogo, 'pdv', atualizar);
    ligarQuantidades($('#itens-pdv'), 'pdv', atualizar);
    $('#pdv-desc')?.addEventListener('input', atualizar);
    c.querySelector('.formas-pdv').onclick = (e) => {
      const b = e.target.closest('[data-forma]'); if (!b) return;
      formaPdv = b.dataset.forma;
      c.querySelectorAll('[data-forma]').forEach((x) => x.classList.toggle('contorno', x !== b));
    };
    atualizar();
    $('#add-sacola')?.addEventListener('click', () => {
      if (c.querySelectorAll('.linha-sacola').length < 5) $('#sacolas-pdv').insertAdjacentHTML('beforeend', linhaSacola());
    });

    $('#form-pdv').onsubmit = async (e) => {
      e.preventDefault();
      if (!carrinho.pdv.length) return toast('Adicione pelo menos um produto.');
      if (!formaPdv) return toast('Escolha a forma de pagamento.');
      const desconto = socio ? centavos($('#pdv-desc').value) || 0 : 0;
      if (!Number.isFinite(desconto) || desconto < 0) return toast('Desconto inválido.');
      const botao = $('#finalizar'); botao.disabled = true;
      try {
        const usadas = [...c.querySelectorAll('.linha-sacola')].map((l) => ({ insumo_id: l.querySelector('[name=sacola]').value, quantidade: l.querySelector('[name=qtd-sacola]').value }))
          .filter((s) => s.insumo_id);
        if (new Set(usadas.map((s) => s.insumo_id)).size !== usadas.length) { botao.disabled = false; return toast('A mesma sacola foi escolhida duas vezes.'); }
        const r = await api('/api/vendas/pdv', { method: 'POST', body: { itens: carrinho.pdv.map(paraApi), forma_pagamento: formaPdv, desconto_cents: desconto, sacolas: usadas,
          cliente_nome: $('#pdv-cliente').value, cliente_telefone: $('#pdv-tel').value, observacoes: $('#pdv-obs').value } });
        carrinho.pdv = []; formaPdv = '';
        toast(`Venda ${r.codigo} registrada: ${brl(r.total_cents)}`);
        pdv();
      } catch (err) { toast(err.message); botao.disabled = false; }
    };
  }

  // ---------- Encomendas de revenda (vendedora) ----------
  async function revenda() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Carregando…</p>';
    const [lista, historico] = await Promise.all([api('/api/vendas/catalogo'), api('/api/vendas/revenda')]);
    catalogo = lista.filter((p) => p.preco_revenda_cents !== null);
    c.innerHTML = `
      <div class="cabecalho"><h1>Encomendas</h1><input id="busca" type="search" placeholder="Buscar produto" style="width:260px" autocomplete="off"></div>
      <p class="ajuda" style="margin-top:-.8rem">Escolha o que você quer encomendar. O preço mostrado já é o seu preço de revenda.</p>
      <div class="pdv">
        <div class="grade-pdv" id="grade"></div>
        <form class="caixa carrinho-pdv" id="form-rev">
          <h3 style="margin-top:0">Nova encomenda</h3>
          <div id="itens-rev"></div>
          <div class="resumo" style="position:static" id="totais-rev"></div>
          <div class="campo"><label for="rev-obs">Observações <span class="suave">(personalização, prazo, etc.)</span></label><textarea id="rev-obs" style="min-height:70px"></textarea></div>
          <button class="btn bloco" id="enviar-rev"><span>Enviar encomenda</span></button>
        </form>
      </div>
      <h2 style="margin-top:2rem">Histórico</h2>
      ${historico.pedidos.length ? historico.pedidos.map((r) => `<div class="caixa" style="padding:1rem 1.2rem">
        <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;align-items:center">
          <div><strong>${esc(r.codigo)}</strong> <span class="suave" style="font-size:.85rem">· ${data(r.criado_em)}</span></div>
          <span class="status-pedido st-${r.status}">${esc(r.status_nome)}</span></div>
        <div style="margin:.6rem 0;font-size:.92rem">${r.itens.map((i) => `<div>${i.quantidade}× ${esc(i.nome)}${detalhe(i)} <span class="suave">— ${brl(i.preco_cents * i.quantidade)}</span></div>`).join('')}</div>
        <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap"><span class="suave" style="font-size:.85rem">${r.observacoes ? 'Obs.: ' + esc(r.observacoes) : ''}</span><strong>Total: ${brl(r.total_cents)}</strong></div>
        ${r.resposta ? `<div class="aviso" style="margin:.8rem 0 0">💬 <b>Loja:</b> ${esc(r.resposta)}</div>` : ''}
      </div>`).join('') : '<div class="caixa vazio"><p class="suave">Você ainda não fez encomendas.</p></div>'}`;

    const atualizar = () => {
      $('#itens-rev').innerHTML = itensCarrinhoHtml('revenda');
      const loja = carrinho.revenda.reduce((s, i) => s + (i.preco_loja_cents || 0) * i.quantidade, 0);
      $('#totais-rev').innerHTML = `${loja ? `<div class="linha"><span>Na loja sairia</span><span>${brl(loja)}</span></div>` : ''}
        <div class="linha total"><span>Seu total</span><span>${brl(subtotal('revenda'))}</span></div>`;
    };
    ligarGrade(c, catalogo, 'revenda', atualizar);
    ligarQuantidades($('#itens-rev'), 'revenda', atualizar);
    atualizar();

    $('#form-rev').onsubmit = async (e) => {
      e.preventDefault();
      if (!carrinho.revenda.length) return toast('Adicione pelo menos um produto.');
      const botao = $('#enviar-rev'); botao.disabled = true;
      try {
        const r = await api('/api/vendas/revenda', { method: 'POST', body: { itens: carrinho.revenda.map(paraApi), observacoes: $('#rev-obs').value } });
        carrinho.revenda = [];
        toast(`Encomenda ${r.codigo} enviada! Acompanhe o status aqui.`);
        revenda();
      } catch (err) { toast(err.message); botao.disabled = false; }
    };
  }

  // ---------- Minha senha ----------
  async function senha() {
    $('#conteudo').innerHTML = `<div class="cabecalho"><h1>Minha senha</h1></div>
      <form class="caixa" id="form-senha" style="max-width:520px">
        <p class="ajuda" style="margin-top:0">Usuário: <code>${esc(me.usuario)}</code>. Trocar a senha desconecta seus outros aparelhos.</p>
        <div class="campo"><label for="s-atual">Senha atual</label><input id="s-atual" type="password" autocomplete="current-password" required></div>
        <div class="campo"><label for="s-nova">Nova senha</label><input id="s-nova" type="password" autocomplete="new-password" placeholder="10+ caracteres, letras e números" required></div>
        <div class="campo"><label for="s-conf">Repita a nova senha</label><input id="s-conf" type="password" autocomplete="new-password" required></div>
        <button class="btn"><span>Trocar senha</span></button>
      </form>`;
    $('#form-senha').onsubmit = async (e) => {
      e.preventDefault();
      if ($('#s-nova').value !== $('#s-conf').value) return toast('As senhas novas não são iguais.');
      try { await api('/api/admin/senha', { method: 'POST', body: { atual: $('#s-atual').value, nova: $('#s-nova').value } }); e.target.reset(); toast('Senha trocada!'); }
      catch (err) { toast(err.message); }
    };
  }

  iniciar().catch((e) => toast(e.message));
})();
