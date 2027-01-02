// Painel administrativo da DFR 3D: pedidos, produtos e encomendas
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (c) => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const reaisTexto = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));
  const data = (s) => (s ? new Date(s.replace(' ', 'T')).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const foto = (src) => (src ? `<img src="${esc(src)}" alt="">` : '<div class="placeholder">3D</div>');
  const whatsLink = (tel, texto) => { const d = String(tel || '').replace(/\D/g, ''); return d ? `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(texto)}` : ''; };
  const extensao = (nome) => String(nome ?? '').split('.').pop().toLowerCase();

  async function api(caminho, opcoes = {}) {
    const res = await fetch(caminho, { ...opcoes, headers: { 'Content-Type': 'application/json' },
      body: opcoes.body && typeof opcoes.body !== 'string' ? JSON.stringify(opcoes.body) : opcoes.body });
    const d = await res.json().catch(() => ({}));
    if (res.status === 401 && !caminho.endsWith('/login')) { telaLogin(); throw new Error('Sessão expirada.'); }
    if (!res.ok) throw new Error(d.erro || 'Erro inesperado.');
    return d;
  }

  function toast(msg) {
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.append(t); }
    t.innerHTML = esc(msg); t.classList.add('visivel');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('visivel'), 3000);
  }

  // ---------- Gaveta ----------
  const abrirGaveta = (html) => { $('#gaveta-conteudo').innerHTML = html; $('#gaveta').classList.add('aberta'); $('#fundo').classList.add('aberta'); $('#gaveta').scrollTop = 0; };
  const fecharGaveta = () => { $('#gaveta').classList.remove('aberta'); $('#fundo').classList.remove('aberta'); };
  $('#fechar').onclick = fecharGaveta; $('#fundo').onclick = fecharGaveta;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharGaveta(); });

  // ---------- Login ----------
  function telaLogin() {
    LoginPainel.mostrar($('#app'), (u) => (u.papel === 'socio' ? iniciar() : location.replace('/vendas')));
  }

  let aba = location.hash.slice(1).split('?')[0] || 'resumo';
  const avisoHash = new URLSearchParams(location.hash.split('?')[1] || '');
  let pagamentoOnline = false, etiquetaAtiva = false;

  // Menu lateral agrupado (o total de avisos do grupo aparece no título enquanto ele está fechado)
  const GRUPOS_MENU = [
    { id: 'vendas', titulo: '🧾 Vendas', abas: [['pedidos', 'Pedidos'], ['encomendas', 'Encomendas'], ['producao', 'Produção'], ['clientes', 'Clientes'], ['revenda', 'Revenda'], ['vendedoras', 'Vendedoras']] },
    { id: 'catalogo', titulo: '📦 Catálogo', abas: [['produtos', 'Produtos'], ['cupons', 'Cupons'], ['avaliacoes', 'Avaliações'], ['perguntas', 'Perguntas']] },
    { id: 'conteudo', titulo: '📰 Conteúdo', abas: [['blog', 'Blog'], ['site', 'Página inicial']] },
    { id: 'sistema', titulo: '⚙️ Sistema', abas: [['integracoes', 'Integrações'], ['configuracoes', 'Configurações']] },
  ];
  const BADGES = { pedidos: 1, encomendas: 1, revenda: 1, perguntas: 1, avaliacoes: 1 };

  async function iniciar() {
    const me = await api('/api/admin/me');
    if (!me.usuario) return telaLogin();
    if (me.usuario.papel !== 'socio') return location.replace('/vendas');
    pagamentoOnline = me.pagamento_online; etiquetaAtiva = me.etiqueta;
    $('#app').innerHTML = `<div class="admin">
      <aside>
        <img src="/img/logo-transparente.png" alt="DFR 3D">
        <button data-aba="resumo">Resumo</button>
        ${GRUPOS_MENU.map((g) => `<details class="grupo-menu" data-grupo="${g.id}"><summary>${g.titulo} <span class="badge" id="b-g-${g.id}" hidden></span></summary>
          ${g.abas.map(([id, nome]) => `<button data-aba="${id}">${nome}${BADGES[id] ? ` <span class="badge" id="b-${id}" hidden></span>` : ''}</button>`).join('')}</details>`).join('')}
        <div class="rodape-menu"><span class="suave" style="font-size:.85rem;padding:.4rem .9rem">Olá, ${esc(me.usuario.nome)}</span><a href="/vendas">🧾 PDV</a><a href="/" target="_blank">Ver loja ↗</a><a href="#" id="sair">Sair</a></div>
      </aside>
      <section class="conteudo" id="conteudo"></section></div>`;
    $('aside').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b) irPara(b.dataset.aba); };
    $('#sair').onclick = async (e) => { e.preventDefault(); await api('/api/admin/logout', { method: 'POST' }); telaLogin(); };
    irPara(aba);
  }

  function irPara(nova) {
    aba = nova; location.hash = nova;
    document.querySelectorAll('aside [data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === nova));
    document.querySelector(`aside [data-aba="${nova}"]`)?.closest('details')?.setAttribute('open', '');
    ({ resumo, pedidos, encomendas, revenda, vendedoras, producao, perguntas, produtos, clientes, blog, site, cupons, avaliacoes, integracoes, configuracoes }[nova] || resumo)().catch?.((e) => toast(e.message));
  }

  async function atualizarBadges() {
    const r = await api('/api/admin/resumo');
    const pagos = r.porStatus.pago || 0;
    const bp = $('#b-pedidos'); if (bp) { bp.hidden = !pagos; bp.textContent = pagos; }
    const be = $('#b-encomendas'); if (be) { be.hidden = !r.encomendasNovas; be.textContent = r.encomendasNovas; }
    const bq = $('#b-perguntas'); if (bq) { bq.hidden = !r.perguntasPendentes; bq.textContent = r.perguntasPendentes; }
    const ba = $('#b-avaliacoes'); if (ba) { ba.hidden = !r.avaliacoesPendentes; ba.textContent = r.avaliacoesPendentes; }
    const br = $('#b-revenda'); if (br) { br.hidden = !r.revendaPendentes; br.textContent = r.revendaPendentes; }
    for (const g of GRUPOS_MENU) { // total de avisos no título do grupo
      const soma = g.abas.reduce((n, [id]) => n + (Number($('#b-' + id)?.textContent) || 0), 0), bg = $('#b-g-' + g.id);
      if (bg) { bg.hidden = !soma; bg.textContent = soma; }
    }
    return r;
  }

  // ---------- Resumo ----------
  async function resumo() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Carregando…</p>';
    const r = await atualizarBadges();
    const n = (s) => r.porStatus[s] || 0;
    c.innerHTML = `
      <div class="cabecalho"><h1>Resumo</h1></div>
      ${pagamentoOnline ? '' : '<div class="aviso">Mercado Pago ainda não configurado: os pedidos ficam "Aguardando pagamento" e você confirma manualmente. Preencha MP_ACCESS_TOKEN para cobrar online.</div>'}
      <div class="cards-resumo">
        <div class="caixa"><div class="suave">Vendas no mês</div><div class="valor">${brl(r.vendasMes.total)}</div><div class="suave">${r.vendasMes.n} pedido(s)</div></div>
        <button class="caixa" data-ir="pedidos" data-status="pago"><div class="suave">Pagos — produzir</div><div class="valor vermelho">${n('pago')}</div></button>
        <button class="caixa" data-ir="pedidos" data-status="em_producao"><div class="suave">Em produção</div><div class="valor">${n('em_producao')}</div></button>
        <button class="caixa" data-ir="pedidos" data-status="aguardando_pagamento"><div class="suave">Aguardando pagamento</div><div class="valor">${n('aguardando_pagamento')}</div></button>
        <button class="caixa" data-ir="encomendas"><div class="suave">Encomendas novas</div><div class="valor vermelho">${r.encomendasNovas}</div></button>
        <button class="caixa" data-ir="revenda"><div class="suave">Revenda pendente</div><div class="valor vermelho">${r.revendaPendentes}</div></button>
        <button class="caixa" data-ir="producao"><div class="suave">Imprimindo agora</div><div class="valor">${r.imprimindo}</div></button>
        <button class="caixa" data-ir="perguntas"><div class="suave">Perguntas sem resposta</div><div class="valor vermelho">${r.perguntasPendentes}</div></button>
        <button class="caixa" data-ir="avaliacoes"><div class="suave">Avaliações para aprovar</div><div class="valor">${r.avaliacoesPendentes}</div></button>
      </div>
      ${r.insumosBaixos.length ? `<div class="caixa"><h3>Insumos acabando</h3>${r.insumosBaixos.map((i) => `<div>${esc(i.nome)}${i.cor ? ` · ${esc(i.cor)}` : ''}: <strong class="vermelho">${i.estoque} ${esc(i.unidade)}</strong> <span class="suave">(mínimo ${i.estoque_minimo})</span></div>`).join('')}</div>` : ''}
      ${r.estoqueBaixo.length ? `<div class="caixa"><h3>Estoque baixo</h3>${r.estoqueBaixo.map((p) => `<div>${esc(p.nome)}: <strong>${p.estoque}</strong></div>`).join('')}</div>` : ''}`;
    c.querySelectorAll('[data-ir]').forEach((b) => b.onclick = () => { filtroStatus = b.dataset.status || ''; irPara(b.dataset.ir); });
  }

  const FORMAS_PDV = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito' };

  // ---------- Pedidos ----------
  let filtroStatus = '', buscaPedido = '';
  async function pedidos() {
    const c = $('#conteudo');
    const q = new URLSearchParams({ status: filtroStatus, busca: buscaPedido });
    const { pedidos: lista, statusNomes } = await api('/api/admin/pedidos?' + q);
    atualizarBadges();
    c.innerHTML = `
      <div class="cabecalho"><h1>Pedidos</h1>
        <div style="display:flex;gap:.6rem;flex-wrap:wrap">
          <input id="busca-p" placeholder="Buscar código, nome ou e-mail" value="${esc(buscaPedido)}" style="width:260px">
          <select id="filtro-p" style="width:auto"><option value="">Todos os status</option>${Object.entries(statusNomes).map(([k, v]) => `<option value="${k}" ${k === filtroStatus ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </div></div>
      ${lista.length ? `<div class="tabela-wrap"><table><thead><tr><th>Pedido</th><th>Cliente</th><th>Itens</th><th>Entrega</th><th>Total</th><th>Status</th></tr></thead><tbody>
        ${lista.map((p) => `<tr data-id="${p.id}">
          <td><strong>${esc(p.codigo)}</strong><div class="suave" style="font-size:.8rem">${data(p.criado_em)}</div></td>
          <td>${esc(p.cliente_nome)}${p.origem === 'encomenda' ? ' <span class="suave">· encomenda</span>' : p.origem === 'pdv' ? ' <span class="suave">· PDV</span>' : ''}</td>
          <td>${p.itens.reduce((s, i) => s + i.quantidade, 0)} item(ns)</td>
          <td>${p.entrega_tipo === 'retirada' ? 'Retirada' : esc(p.entrega_servico)}</td>
          <td><strong>${brl(p.total_cents)}</strong></td>
          <td><span class="status-pedido st-${p.status}">${esc(p.status_nome)}</span></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhum pedido por aqui ainda.</p></div>'}`;
    $('#filtro-p').onchange = (e) => { filtroStatus = e.target.value; pedidos(); };
    let t; $('#busca-p').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { buscaPedido = e.target.value; pedidos().then(() => { const i = $('#busca-p'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 350); };
    c.querySelectorAll('tbody tr').forEach((tr) => tr.onclick = () => abrirPedido(tr.dataset.id, statusNomes));
  }

  async function abrirPedido(id, statusNomes) {
    const p = await api('/api/admin/pedidos/' + id);
    const linkCliente = `${location.origin}/pedido/${p.codigo}`;
    const zap = whatsLink(p.cliente_telefone, `Olá ${p.cliente_nome.split(' ')[0]}! Aqui é da DFR 3D, sobre o seu pedido ${p.codigo}: ${linkCliente}`);
    const end = p.entrega_tipo === 'envio' ? `${esc(p.endereco)}, ${esc(p.numero)}${p.complemento ? ' - ' + esc(p.complemento) : ''}<br>${esc(p.bairro)} · ${esc(p.cidade)}/${esc(p.uf)} · CEP ${esc(p.cep)}` : 'Retirada no local';
    abrirGaveta(`
      <span class="etiqueta">Pedido</span><h2>${esc(p.codigo)}</h2>
      <p><span class="status-pedido st-${p.status}">${esc(p.status_nome)}</span> <span class="suave" style="font-size:.85rem">· ${data(p.criado_em)}</span></p>
      <dl class="dados">
        <dt>Cliente</dt><dd>${esc(p.cliente_nome)}</dd>
        <dt>E-mail</dt><dd><a href="mailto:${esc(p.cliente_email)}">${esc(p.cliente_email)}</a></dd>
        <dt>WhatsApp</dt><dd>${esc(p.cliente_telefone)} ${zap ? `· <a href="${zap}" target="_blank" rel="noopener">abrir conversa</a>` : ''}</dd>
        <dt>Pagamento</dt><dd>${p.origem === 'pdv' ? esc(FORMAS_PDV[p.forma_pagamento] || p.forma_pagamento) + ' (no balcão)' : p.forma_pagamento === 'pix' ? 'Pix (com desconto)' : p.forma_pagamento === 'cartao' ? 'Cartão/boleto' : 'Combinar (sem Mercado Pago)'}${p.cupom ? ` · cupom <b>${esc(p.cupom)}</b>` : ''}</dd>
        ${p.vendedor_nome ? `<dt>Vendido por</dt><dd>${esc(p.vendedor_nome)} (PDV)</dd>` : ''}
        ${(() => {
          const pgs = (() => { try { return JSON.parse(p.pagamentos || '[]'); } catch { return []; } })();
          if (p.origem !== 'pdv' || (pgs.length <= 1 && (p.pago_cents ?? p.total_cents) >= p.total_cents)) return '';
          const saldo = p.total_cents - (p.pago_cents ?? p.total_cents);
          return `<dt>Pagamentos</dt><dd>${pgs.map((g) => `${g.tipo === 'sinal' ? 'Sinal' : g.tipo === 'saldo' ? 'Saldo' : 'Pago'} ${brl(g.valor_cents)} · ${esc(FORMAS_PDV[g.forma] || g.forma)} · ${data(g.em)}${g.por ? ` (${esc(g.por)})` : ''}`).join('<br>')}
            ${saldo > 0 ? `<br><strong class="vermelho">Falta receber ${brl(saldo)}</strong>` : '<br><span class="verde">Quitado</span>'}</dd>`;
        })()}
        <dt>Entrega</dt><dd><strong>${esc(p.entrega_servico)}</strong><br>${end}</dd>
        ${p.observacoes ? `<dt>Observações</dt><dd style="white-space:pre-line">${esc(p.observacoes)}</dd>` : ''}
        ${p.mp_payment_id ? `<dt>Mercado Pago</dt><dd>Pagamento ${esc(p.mp_payment_id)} · ${esc(p.pagamento_status)} (${esc(p.pagamento_metodo)})</dd>` : ''}
      </dl>
      <div class="caixa" style="padding:1rem">
        <div class="mini-itens">${p.itens.map((i) => `<div class="item-carrinho"><div class="mini">${foto(i.imagem)}</div><div>${esc(i.nome)}${[i.variacao, i.cor].filter(Boolean).map((x) => ` <strong class="vermelho">· ${esc(x)}</strong>`).join('')}${i.personalizacao ? `<div>Personalização: <strong style="font-size:1.05rem">“${esc(i.personalizacao)}”</strong></div>` : ''}<div class="suave">${i.quantidade}× ${brl(i.preco_cents)}</div></div><span>${brl(i.preco_cents * i.quantidade)}</span></div>`).join('')}</div>
        <div class="resumo" style="position:static">
          ${p.desconto_cents ? `<div class="linha desconto"><span>Descontos</span><span>- ${brl(p.desconto_cents)}</span></div>` : ''}
          <div class="linha"><span>Frete</span><span>${brl(p.frete_cents)}</span></div>
          <div class="linha total"><span>Total</span><span>${brl(p.total_cents)}</span></div></div>
      </div>
      ${p.status !== 'cancelado' ? `<div class="caixa" style="padding:1rem;margin-top:1rem">
        <strong>📦 Kit da venda</strong> <span class="suave" style="font-size:.85rem">(sacola, cartão de visita, agradecimento… sai do estoque de insumos)</span>
        ${!p.kit.length && p.origem !== 'pdv' ? '<div class="ajuda">Ainda não registrado: já vêm marcados os itens de toda venda. Confira e salve ao embalar.</div>' : ''}
        <div id="kit-pedido" style="margin-top:.6rem"><p class="carregando">Carregando…</p></div>
        <div class="acoes-gaveta" style="margin-top:.6rem"><button type="button" class="btn pequeno contorno" id="salvar-kit"><span>Salvar kit</span></button>
          <span class="suave" style="font-size:.85rem">${p.custo_insumos_cents ? `Registrado: ${brl(p.custo_insumos_cents)}` : ''}</span></div>
      </div>` : ''}
      <form id="form-pedido" style="margin-top:1.2rem">
        <div class="linha-campos">
          <div class="campo"><label for="status">Status</label><select id="status">${Object.entries(statusNomes).map(([k, v]) => `<option value="${k}" ${k === p.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="campo"><label for="rastreio">Código de rastreio</label><input id="rastreio" value="${esc(p.rastreio)}" placeholder="Ex.: AA123456789BR"></div>
        </div>
        <div class="campo"><label for="cpf-cliente">CPF do cliente</label><input id="cpf-cliente" value="${esc(p.cliente_cpf)}" inputmode="numeric" placeholder="Necessário para a etiqueta"></div>
        <div class="campo"><label for="notas">Anotações internas (o cliente não vê)</label><textarea id="notas" style="min-height:70px">${esc(p.notas_internas)}</textarea></div>
        <div class="acoes-gaveta">
          <button class="btn"><span>Salvar</span></button>
          ${p.status !== 'cancelado' ? botaoProducao(p.codigo) : ''}
          ${p.status === 'aguardando_pagamento' && pagamentoOnline ? '<button type="button" class="btn contorno" id="gerar-link"><span>Gerar link de pagamento</span></button>' : ''}
        </div>
      </form>
      ${p.link_pagamento && p.status === 'aguardando_pagamento' ? `<div class="campo" style="margin-top:1rem"><label>Link de pagamento</label><div class="copiar"><input readonly value="${esc(p.link_pagamento)}"><button type="button" class="btn pequeno contorno" data-copiar="${esc(p.link_pagamento)}"><span>Copiar</span></button></div></div>` : ''}
      ${p.entrega_tipo === 'envio' && !['aguardando_pagamento', 'cancelado'].includes(p.status) ? `<div class="caixa" style="padding:1.1rem;margin-top:1.2rem">
        <h3>Etiqueta de envio (Melhor Envio)</h3>
        ${p.rastreio_status ? `<p style="margin-top:0">Situação no Melhor Envio: <strong>${esc({ posted: 'Postado', delivered: 'Entregue', released: 'Etiqueta paga', generated: 'Etiqueta gerada', pending: 'Pendente', canceled: 'Cancelado', undelivered: 'Não entregue' }[p.rastreio_status] || p.rastreio_status)}</strong> <span class="suave" style="font-size:.85rem">· verificado ${data(p.rastreio_verificado)} · atualiza sozinho a cada 3h</span></p>` : ''}
        ${p.etiqueta_url ? `<div class="acoes-gaveta" style="margin-top:0"><a class="btn" href="${esc(p.etiqueta_url)}" target="_blank" rel="noopener"><span>Imprimir etiqueta</span></a><button type="button" class="btn contorno" id="buscar-rastreio"><span>Buscar rastreio</span></button></div>`
          : etiquetaAtiva ? `<p class="ajuda" style="margin-top:0">Compra o frete com o saldo da sua carteira no Melhor Envio. Confira as medidas da caixa.</p>
          <div class="linha-campos" style="--cols:5">
            <div class="campo"><label for="et-serv" class="suave">Serviço</label><input id="et-serv" value="${esc(String(p.entrega_servico_id || '').replace(/^me-/, ''))}" placeholder="1=PAC 2=SEDEX"></div>
            <div class="campo"><label for="et-peso" class="suave">Peso (g)</label><input id="et-peso" type="number" placeholder="auto"></div>
            <div class="campo"><label for="et-larg" class="suave">Larg.</label><input id="et-larg" type="number" placeholder="auto"></div>
            <div class="campo"><label for="et-alt" class="suave">Alt.</label><input id="et-alt" type="number" placeholder="auto"></div>
            <div class="campo"><label for="et-comp" class="suave">Comp.</label><input id="et-comp" type="number" placeholder="auto"></div>
          </div>
          <button type="button" class="btn" id="gerar-etiqueta"><span>Comprar e gerar etiqueta</span></button>`
          : '<p class="suave" style="margin:0">Configure o Melhor Envio e os dados do remetente (aba Integrações) para gerar etiquetas aqui.</p>'}
      </div>` : ''}
      <div class="campo" style="margin-top:1rem"><label>Link do cliente para acompanhar</label><div class="copiar"><input readonly value="${esc(linkCliente)}"><button type="button" class="btn pequeno contorno" data-copiar="${esc(linkCliente)}"><span>Copiar</span></button></div></div>
      <h3 style="margin-top:1.5rem">Histórico</h3>
      <ul class="linha-tempo">${p.historico.map((h) => `<li><strong>${esc(statusNomes[h.status] || h.status)}</strong> <span class="suave" style="font-size:.85rem">· ${data(h.criado_em)}${h.nota ? ' · ' + esc(h.nota) : ''}</span></li>`).join('')}</ul>`);

    if (p.status !== 'cancelado') api('/api/vendas/kit').then((itens) => {
      const kit = KitVenda.montar($('#kit-pedido'), itens, p.kit.length || p.origem === 'pdv' ? p.kit : null, { esc, brl });
      $('#salvar-kit').onclick = async () => {
        try { await api(`/api/admin/pedidos/${p.id}/kit`, { method: 'PUT', body: { kit: kit.valor() } }); toast('Kit da venda salvo.'); abrirPedido(p.id, statusNomes); }
        catch (err) { toast(err.message); }
      };
    }).catch((e) => toast(e.message));
    $('#form-pedido').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/pedidos/' + p.id, { method: 'PUT', body: { status: $('#status').value, rastreio: $('#rastreio').value, notas_internas: $('#notas').value, cliente_cpf: $('#cpf-cliente').value } });
        toast('Pedido atualizado.'); fecharGaveta(); pedidos();
      } catch (err) { toast(err.message); }
    };
    $('#gerar-etiqueta')?.addEventListener('click', async (ev) => {
      if (!confirm('Comprar a etiqueta agora? O valor sai do saldo da sua carteira Melhor Envio.')) return;
      ev.currentTarget.disabled = true;
      try {
        await api(`/api/admin/pedidos/${p.id}/etiqueta`, { method: 'POST', body: { servico: $('#et-serv').value, volume: { peso_g: $('#et-peso').value, largura: $('#et-larg').value, altura: $('#et-alt').value, comprimento: $('#et-comp').value } } });
        toast('Etiqueta gerada!'); abrirPedido(p.id, statusNomes);
      } catch (err) { toast(err.message); ev.currentTarget.disabled = false; }
    });
    $('#buscar-rastreio')?.addEventListener('click', async () => {
      try { await api(`/api/admin/pedidos/${p.id}/rastreio`, { method: 'POST' }); toast('Rastreio atualizado.'); abrirPedido(p.id, statusNomes); }
      catch (err) { toast(err.message); }
    });
    $('#gerar-link')?.addEventListener('click', async () => {
      try { await api(`/api/admin/pedidos/${p.id}/link-pagamento`, { method: 'POST' }); abrirPedido(p.id, statusNomes); toast('Link gerado.'); }
      catch (err) { toast(err.message); }
    });
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copiar]');
    if (b) navigator.clipboard.writeText(b.dataset.copiar).then(() => toast('Copiado!'));
    const v = e.target.closest('[data-visor3d]');
    if (v) window.Visor3D.abrir(v.dataset.visor3d, v.dataset.nome3d);
  });

  // ---------- Encomendas ----------
  // ---------- Produção (quadro, insumos e impressoras: public/js/producao.js) ----------
  const ctxProducao = () => ({ api, esc, brl, data, toast, abrirGaveta, fecharGaveta, conteudo: $('#conteudo') });
  const producao = () => Producao.abrir(ctxProducao());
  const botaoProducao = (codigo) => `<button type="button" class="btn contorno" data-producao="${esc(codigo)}"><span>🗂️ Enviar para a produção</span></button>`;
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-producao]'); if (!b) return;
    b.disabled = true;
    try { await Producao.enviarPedido(ctxProducao(), b.dataset.producao); } catch (err) { toast(err.message); b.disabled = false; }
  });

  // ---------- Vendedoras: perfil de cada uma (vendas e extrato) ----------
  let vendedoraSel = '';
  async function vendedoras() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/vendedoras');
    if (!lista.length) { c.innerHTML = '<div class="cabecalho"><h1>Vendedoras</h1></div><div class="caixa vazio"><p class="suave">Nenhum acesso de revenda cadastrado (Configurações → Acessos).</p></div>'; return; }
    if (!lista.some((v) => String(v.id) === String(vendedoraSel))) vendedoraSel = lista[0].id;
    c.innerHTML = `<div class="cabecalho"><h1>Vendedoras</h1>
      <select id="sel-vendedora" style="width:auto">${lista.map((v) => `<option value="${v.id}" ${String(v.id) === String(vendedoraSel) ? 'selected' : ''}>${esc(v.nome)}${v.ativo ? '' : ' (inativa)'}</option>`).join('')}</select></div>
      <div id="perfil-corpo"></div>`;
    $('#sel-vendedora').onchange = (e) => { vendedoraSel = e.target.value; vendedoras(); };
    await PerfilVendedora.montar($('#perfil-corpo'), { esc, brl, api, toast, usuarioId: vendedoraSel, editavel: true });
  }

  // ---------- Revenda (encomendas da vendedora pelo preço de revenda) ----------
  let filtroRevenda = '';
  async function revenda() {
    const c = $('#conteudo');
    const { pedidos: todos, statusNomes } = await api('/api/vendas/revenda');
    atualizarBadges();
    const lista = todos.filter((r) => !filtroRevenda || r.status === filtroRevenda);
    const qtd = (r) => r.itens.reduce((s, i) => s + i.quantidade, 0);
    c.innerHTML = `
      <div class="cabecalho"><h1>Revenda</h1>
        <select id="filtro-rev" style="width:auto"><option value="">Todos os status</option>${Object.entries(statusNomes).map(([k, v]) => `<option value="${k}" ${k === filtroRevenda ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <p class="ajuda" style="margin-top:-.8rem">Encomendas feitas em /vendas pelos acessos de revenda, pelo preço de revenda (cadastrado na ficha de cada produto).</p>
      ${lista.length ? `<div class="tabela-wrap"><table><thead><tr><th>Encomenda</th><th>Revenda</th><th>Itens</th><th>Total (revenda)</th><th>Status</th></tr></thead><tbody>
        ${lista.map((r) => `<tr data-id="${r.id}">
          <td><strong>${esc(r.codigo)}</strong><div class="suave" style="font-size:.8rem">${data(r.criado_em)}</div></td>
          <td>${esc(r.vendedora)}</td><td>${qtd(r)} item(ns)</td><td><strong>${brl(r.total_cents)}</strong></td>
          <td><span class="status-pedido st-${r.status}">${esc(r.status_nome)}</span></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhuma encomenda de revenda por aqui.</p></div>'}`;
    $('#filtro-rev').onchange = (e) => { filtroRevenda = e.target.value; revenda(); };
    c.querySelectorAll('tbody tr').forEach((tr) => tr.onclick = () => abrirRevenda(todos.find((r) => r.id === Number(tr.dataset.id)), statusNomes));
  }

  function abrirRevenda(r, statusNomes) {
    const loja = r.itens.reduce((s, i) => s + (i.preco_loja_cents || 0) * i.quantidade, 0);
    abrirGaveta(`
      <span class="etiqueta">Revenda · ${esc(r.vendedora)}</span><h2>${esc(r.codigo)}</h2>
      <p><span class="status-pedido st-${r.status}">${esc(r.status_nome)}</span> <span class="suave" style="font-size:.85rem">· pedido em ${data(r.criado_em)} · atualizado ${data(r.atualizado_em)}</span></p>
      <div class="caixa" style="padding:1rem">
        <div class="mini-itens">${r.itens.map((i) => `<div class="item-carrinho"><div class="mini">${foto(i.imagem)}</div><div>${esc(i.nome)}${[i.variacao, i.cor].filter(Boolean).map((x) => ` <strong class="vermelho">· ${esc(x)}</strong>`).join('')}<div class="suave">${i.quantidade}× ${brl(i.preco_cents)} <span style="font-size:.8rem">(loja ${brl(i.preco_loja_cents)})</span></div></div><span>${brl(i.preco_cents * i.quantidade)}</span></div>`).join('')}</div>
        <div class="resumo" style="position:static">
          <div class="linha"><span>Na loja sairia</span><span>${brl(loja)}</span></div>
          <div class="linha total"><span>Total revenda</span><span>${brl(r.total_cents)}</span></div></div>
      </div>
      ${r.observacoes ? `<dl class="dados" style="margin-top:1rem"><dt>Observações</dt><dd style="white-space:pre-line">${esc(r.observacoes)}</dd></dl>` : ''}
      <form id="form-revenda" style="margin-top:1.2rem">
        <div class="campo"><label for="rev-status">Status</label><select id="rev-status">${Object.entries(statusNomes).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="campo"><label for="rev-resposta">Recado <span class="suave">(aparece no histórico de quem fez a encomenda)</span></label><textarea id="rev-resposta" style="min-height:70px" placeholder="Ex.: fica pronto na quinta; a cor azul acabou, mandamos preto.">${esc(r.resposta)}</textarea></div>
        <div class="acoes-gaveta"><button class="btn"><span>Salvar</span></button>${botaoProducao(r.codigo)}</div>
      </form>`);
    $('#form-revenda').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/revenda/' + r.id, { method: 'PUT', body: { status: $('#rev-status').value, resposta: $('#rev-resposta').value } });
        toast('Encomenda atualizada.'); fecharGaveta(); revenda();
      } catch (err) { toast(err.message); }
    };
  }

  async function encomendas() {
    const c = $('#conteudo');
    c.onclick = (e) => { if (e.target.closest('[data-a-entregar]')) location.href = '/vendas#entregar'; };
    const [{ encomendas: lista, statusNomes }, aEntregar] = await Promise.all([api('/api/admin/encomendas'), api('/api/vendas/a-entregar')]);
    atualizarBadges();
    const pecas = (p, campo) => p.itens.filter((i) => i.encomenda).reduce((n, i) => n + i[campo], 0);
    c.innerHTML = `<div class="cabecalho"><h1>Encomendas</h1><a class="btn contorno pequeno" href="/encomenda" target="_blank"><span>Formulário ↗</span></a></div>
      <h3>✅ A entregar — vendas do balcão já pagas</h3>
      ${aEntregar.length ? `<div class="tabela-wrap" style="margin-bottom:1.5rem"><table><thead><tr><th>Venda</th><th>Cliente</th><th>Peças encomendadas</th><th>Previsto</th><th>Status</th></tr></thead><tbody>
        ${aEntregar.map((p) => `<tr data-a-entregar>
          <td><strong>${esc(p.codigo)}</strong><div class="suave" style="font-size:.8rem">${data(p.criado_em)}${p.vendedor ? ` · ${esc(p.vendedor)}` : ''}</div></td>
          <td>${esc(p.cliente_nome)}<div class="suave" style="font-size:.8rem">${esc(p.cliente_telefone)}</div></td>
          <td>${p.itens.filter((i) => i.encomenda).map((i) => `${i.quantidade}× ${esc(i.nome)}`).join('<br>')}
            <div class="suave" style="font-size:.8rem">✔ ${pecas(p, 'entregue')} entregue(s) · 🟢 ${pecas(p, 'para_retirar')} pronta(s) · ⏳ faltam ${pecas(p, 'faltam')}</div></td>
          <td>${p.previsto ? p.previsto.split('-').reverse().join('/') : '—'}</td>
          <td><span class="status-pedido st-${p.status}">${esc(p.status_nome)}</span>${p.saldo_cents ? `<div class="vermelho" style="font-size:.8rem;margin-top:.3rem">💰 falta ${brl(p.saldo_cents)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="ajuda" style="margin-top:-1rem">Toque numa linha para registrar a entrega (pode ser parcial: 2 de 5).</p>`
      : '<div class="caixa vazio" style="margin-bottom:1.5rem"><p class="suave">Nenhuma venda do balcão aguardando entrega.</p></div>'}
      <h3>Pedidos de orçamento (site)</h3>
      ${lista.length ? `<div class="tabela-wrap"><table><thead><tr><th>Código</th><th>Cliente</th><th>Pedido</th><th>Qtd</th><th>Valor</th><th>Status</th></tr></thead><tbody>
        ${lista.map((e) => `<tr data-id="${e.id}"><td><strong>${esc(e.codigo)}</strong><div class="suave" style="font-size:.8rem">${data(e.criado_em)}</div></td>
          <td>${esc(e.nome)}</td><td style="max-width:320px">${esc(e.descricao.slice(0, 90))}${e.descricao.length > 90 ? '…' : ''}${e.arquivos.length ? ` <span class="suave">· 📎${e.arquivos.length}</span>` : ''}</td>
          <td>${e.quantidade}</td><td>${e.valor_cents !== null ? brl(e.valor_cents) : '—'}</td>
          <td><span class="status-pedido st-${e.status}">${esc(e.status_nome)}</span></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhuma encomenda ainda. Divulgue o link <strong>/encomenda</strong>!</p></div>'}`;
    c.querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.onclick = () => abrirEncomenda(lista.find((x) => x.id == tr.dataset.id), statusNomes));
  }

  function abrirEncomenda(e, statusNomes) {
    const primeiro = e.nome.split(' ')[0];
    abrirGaveta(`
      <span class="etiqueta">Encomenda</span><h2>${esc(e.codigo)}</h2>
      <dl class="dados">
        <dt>Cliente</dt><dd>${esc(e.nome)}</dd>
        <dt>E-mail</dt><dd><a href="mailto:${esc(e.email)}">${esc(e.email)}</a></dd>
        <dt>WhatsApp</dt><dd>${esc(e.telefone)} · <a href="${whatsLink(e.telefone, `Olá ${primeiro}! Aqui é da DFR 3D, sobre o seu pedido de orçamento ${e.codigo}.`)}" target="_blank" rel="noopener">abrir conversa</a></dd>
        <dt>Quantidade</dt><dd>${e.quantidade}</dd>
        ${e.cor ? `<dt>Cor</dt><dd>${esc(e.cor)}</dd>` : ''}
        ${e.prazo_desejado ? `<dt>Precisa até</dt><dd>${esc(e.prazo_desejado)}</dd>` : ''}
        ${e.link_referencia ? `<dt>Referência</dt><dd><a href="${esc(e.link_referencia)}" target="_blank" rel="noopener noreferrer">${esc(e.link_referencia)}</a></dd>` : ''}
        <dt>Descrição</dt><dd style="white-space:pre-line">${esc(e.descricao)}</dd>
        ${e.arquivos.length ? `<dt>Arquivos</dt><dd>${e.arquivos.map((a) => `<a href="/api/admin/arquivos/${encodeURIComponent(a.arquivo)}">${esc(a.nome)}</a> <span class="suave">(${(a.tamanho / 1048576).toFixed(1)} MB)</span>${window.Visor3D.extensoes.includes(extensao(a.nome)) ? ` · <button type="button" class="link-3d" data-visor3d="/api/admin/arquivos/${encodeURIComponent(a.arquivo)}" data-nome3d="${esc(a.nome)}">👁 Ver em 3D</button>` : ''}`).join('<br>')}</dd>` : ''}
        ${e.pedido_codigo ? `<dt>Pedido gerado</dt><dd><strong>${esc(e.pedido_codigo)}</strong></dd>` : ''}
      </dl>
      <form id="form-enc" class="caixa" style="padding:1.2rem">
        <h3>Orçamento</h3>
        <div class="linha-campos">
          <div class="campo"><label for="e-status">Status</label><select id="e-status">${Object.entries(statusNomes).map(([k, v]) => `<option value="${k}" ${k === e.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="campo"><label for="e-valor">Valor (R$)</label><input id="e-valor" inputmode="decimal" value="${reaisTexto(e.valor_cents)}" placeholder="0,00"></div>
        </div>
        <div class="campo"><label for="e-resp">Resposta / anotações</label><textarea id="e-resp" style="min-height:80px" placeholder="Prazo, material, observações…">${esc(e.resposta)}</textarea></div>
        <div class="acoes-gaveta"><button class="btn"><span>Salvar</span></button>
          <button type="button" class="btn contorno" id="enviar-orc"><span>Mandar orçamento no WhatsApp</span></button></div>
      </form>
      ${e.pedido_codigo ? '' : `
      <form id="form-gerar" class="caixa" style="padding:1.2rem;margin-top:1.2rem">
        <h3>Cliente aprovou? Gerar pedido${pagamentoOnline ? ' + link de pagamento' : ''}</h3>
        <div class="campo"><label for="g-titulo">Título do item</label><input id="g-titulo" value="${esc(e.descricao.slice(0, 60))}"></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="g-valor">Valor da peça (R$)</label><input id="g-valor" inputmode="decimal" value="${reaisTexto(e.valor_cents)}"></div>
          <div class="campo"><label for="g-entrega">Entrega</label><select id="g-entrega"><option value="retirada">Retirada</option><option value="envio">Envio</option></select></div>
          <div class="campo"><label for="g-frete">Frete (R$)</label><input id="g-frete" inputmode="decimal" placeholder="0,00"></div>
        </div>
        <p class="ajuda">O frete de encomendas é informado por você (calcule no Melhor Envio e cole o valor). O endereço pode ser combinado pelo WhatsApp.</p>
        <button class="btn"><span>Gerar pedido</span></button>
        <div id="resultado-gerar"></div>
      </form>`}`);

    $('#form-enc').onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api('/api/admin/encomendas/' + e.id, { method: 'PUT', body: { status: $('#e-status').value, valor: $('#e-valor').value, resposta: $('#e-resp').value } }); toast('Encomenda salva.'); encomendas(); }
      catch (err) { toast(err.message); }
    };
    $('#enviar-orc').onclick = () => {
      const v = $('#e-valor').value;
      const txt = `Olá ${primeiro}! Aqui é da DFR 3D 🔥\nSegue o orçamento do pedido ${e.codigo}:\n\n${e.descricao.slice(0, 200)}\nQuantidade: ${e.quantidade}\nValor: R$ ${v || '—'}\n${$('#e-resp').value ? '\n' + $('#e-resp').value + '\n' : ''}\nSe aprovar, te mando o link de pagamento (Pix ou cartão).`;
      window.open(whatsLink(e.telefone, txt), '_blank', 'noopener');
      if (e.status === 'nova') { $('#e-status').value = 'orcada'; $('#form-enc').requestSubmit(); }
    };
    $('#form-gerar')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const r = await api(`/api/admin/encomendas/${e.id}/gerar-pedido`, { method: 'POST', body: { titulo: $('#g-titulo').value, valor: $('#g-valor').value, frete: $('#g-frete').value, entrega_tipo: $('#g-entrega').value } });
        const link = r.link_pagamento || `${location.origin}/pedido/${r.codigo}`;
        const zap = whatsLink(e.telefone, `Olá ${primeiro}! Seu pedido ${r.codigo} foi criado. ${r.link_pagamento ? 'Para pagar (Pix ou cartão), é só acessar' : 'Acompanhe aqui'}: ${link}`);
        $('#resultado-gerar').innerHTML = `<div class="aviso ok" style="margin-top:1rem">Pedido <strong>${esc(r.codigo)}</strong> criado.</div>
          <div class="copiar"><input readonly value="${esc(link)}"><button type="button" class="btn pequeno contorno" data-copiar="${esc(link)}"><span>Copiar</span></button></div>
          <a class="btn verde" style="margin-top:1rem" href="${zap}" target="_blank" rel="noopener"><span>Enviar no WhatsApp</span></a>`;
        encomendas();
      } catch (err) { toast(err.message); }
    });
  }

  // ---------- Produtos ----------
  const normalizarBusca = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const linhaProduto = (p) => `<tr data-id="${p.id}"><td><div class="mini-foto">${foto(p.imagens[0])}</div></td>
      <td><strong>${esc(p.nome)}</strong>${p.destaque ? ' <span class="vermelho">★</span>' : ''}${p.cores.length ? `<div class="suave" style="font-size:.8rem">${esc(p.cores.join(', '))}</div>` : ''}</td>
      <td>${esc(p.categoria)}</td><td>${p.promo_pct ? `<s class="suave">${brl(p.preco_original_cents)}</s> <strong style="color:#4ade80">${brl(p.preco_cents)}</strong>` : brl(p.preco_cents)}</td>
      <td>${p.sob_demanda ? '<span class="suave">sob demanda</span>' : p.estoque}</td>
      <td>${p.ativo ? 'À venda' : '<span class="suave">Oculto</span>'}</td></tr>`;

  async function produtos() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/produtos');
    categoriasProdutos = lista.map((p) => p.categoria);
    let termo = '', pagina = 1;
    let tamanho = Number(localStorage.getItem('admin-produtos-tam')) || 20;
    if (![10, 20, 50, 100].includes(tamanho)) tamanho = 20;

    const filtrados = () => {
      if (!termo.trim()) return lista;
      const t = normalizarBusca(termo);
      return lista.filter((p) => normalizarBusca(p.nome).includes(t) || normalizarBusca(p.categoria).includes(t));
    };

    const renderizar = () => {
      const dados = filtrados();
      const totalPaginas = Math.max(1, Math.ceil(dados.length / tamanho));
      pagina = Math.min(Math.max(pagina, 1), totalPaginas);
      const inicio = (pagina - 1) * tamanho;
      const pagina_atual = dados.slice(inicio, inicio + tamanho);
      $('#produtos-corpo').innerHTML = pagina_atual.length ? pagina_atual.map(linhaProduto).join('')
        : `<tr><td colspan="6" class="suave" style="text-align:center;padding:2rem 0">Nenhum produto encontrado para "${esc(termo)}".</td></tr>`;
      $('#produtos-corpo').querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => editarProduto(lista.find((x) => x.id == tr.dataset.id)));
      $('#p-contagem').textContent = dados.length ? `${inicio + 1}–${Math.min(inicio + tamanho, dados.length)} de ${dados.length}` : `0 de ${lista.length}`;
      $('#p-pagina-atual').textContent = `Página ${pagina} de ${totalPaginas}`;
      $('#p-anterior').disabled = pagina <= 1;
      $('#p-proxima').disabled = pagina >= totalPaginas;
    };

    c.innerHTML = `<div class="cabecalho"><h1>Produtos</h1><button class="btn" id="novo"><span>+ Novo produto</span></button></div>
      ${lista.length ? `
        <div style="display:flex;gap:.8rem;flex-wrap:wrap;align-items:center;margin-bottom:1rem">
          <input id="p-busca" placeholder="Buscar por nome ou categoria…" style="flex:1;min-width:220px">
          <label class="suave" style="display:flex;gap:.5rem;align-items:center;white-space:nowrap">Por página
            <select id="p-tam">${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === tamanho ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
        </div>
        <div class="tabela-wrap"><table><thead><tr><th></th><th>Produto</th><th>Categoria</th><th>Preço</th><th>Estoque</th><th>Situação</th></tr></thead>
          <tbody id="produtos-corpo"></tbody></table></div>
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.8rem;margin-top:1rem">
          <span class="suave" id="p-contagem"></span>
          <div style="display:flex;gap:.6rem;align-items:center">
            <button type="button" class="btn pequeno contorno" id="p-anterior"><span>← Anterior</span></button>
            <span class="suave" id="p-pagina-atual"></span>
            <button type="button" class="btn pequeno contorno" id="p-proxima"><span>Próxima →</span></button>
          </div>
        </div>`
        : '<div class="caixa vazio"><p class="suave">Cadastre seu primeiro produto.</p></div>'}`;
    $('#novo').onclick = () => editarProduto(null);
    if (!lista.length) return;
    renderizar();
    $('#p-busca').addEventListener('input', (e) => { termo = e.target.value; pagina = 1; renderizar(); });
    $('#p-tam').addEventListener('change', (e) => { tamanho = Number(e.target.value); localStorage.setItem('admin-produtos-tam', tamanho); pagina = 1; renderizar(); });
    $('#p-anterior').addEventListener('click', () => { pagina--; renderizar(); });
    $('#p-proxima').addEventListener('click', () => { pagina++; renderizar(); });
  }

  function editarProduto(p) {
    const novo = !p;
    p = p || { variacoes: [], variacao_rotulo: 'Tamanho', personalizacao: '', personalizacao_max: 20, personalizacao_campos: [], ml_item_id: '', tiktok_item_id: '', nome: '', descricao: '', categoria: '', preco_cents: null, estoque: null, sob_demanda: true, prazo_dias: 3, cores_texto: '', peso_g: 200, largura_cm: 15, altura_cm: 10, comprimento_cm: 15, ativo: true, destaque: false, imagens: [], arquivos_imagens: [] };
    abrirGaveta(`
      <span class="etiqueta">${novo ? 'Novo produto' : 'Editar produto'}</span><h2>${esc(p.nome || 'Novo produto')}</h2>
      ${novo ? '' : `<label>Fotos <span class="suave">(a primeira é a capa · clique na ★ para trocar)</span></label>
        <div class="fotos-produto" id="fotos">${p.arquivos_imagens.map((f, i) => `<div class="f"><img src="/uploads/${esc(f)}" alt="">${i === 0 ? '<span class="capa">CAPA</span>' : `<button type="button" title="Tornar capa" data-capa="${esc(f)}" style="right:32px">★</button>`}<button type="button" data-remover="${esc(f)}" title="Remover">×</button></div>`).join('')}
        <label class="add">+ Fotos<input type="file" id="nova-foto" accept="image/*" multiple hidden></label></div>`}
      <form id="form-produto">
        <div class="campo"><label for="p-nome">Nome</label><input id="p-nome" value="${esc(p.nome)}" required></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="p-preco">Preço (R$)</label><input id="p-preco" inputmode="decimal" value="${reaisTexto(p.preco_base_cents ?? p.preco_cents)}" placeholder="0,00"></div>
          <div class="campo"><label for="p-cat">Categoria</label><input id="p-cat" value="${esc(p.categoria)}" placeholder="Ex.: Decoração"></div>
          <div class="campo"><label for="p-prazo">Dias p/ produzir</label><input id="p-prazo" type="number" min="0" value="${p.prazo_dias}"></div>
        </div>
        <div class="campo"><label for="p-revenda">Preço de revenda (R$) <span class="suave">(opcional — só produtos com esse preço aparecem para a revenda)</span></label><input id="p-revenda" inputmode="decimal" value="${reaisTexto(p.preco_revenda_cents)}" placeholder="Ex.: 40,00">
          <div class="ajuda">Com opções de preço diferente, vale para a opção mais barata e as outras seguem a mesma proporção.</div></div>
        <div class="campo"><label for="p-desc">Descrição</label><textarea id="p-desc">${esc(p.descricao)}</textarea></div>
        <div class="campo"><label for="p-cores">Cores disponíveis <span class="suave">(separe por vírgula; deixe vazio se não tiver escolha)</span></label><input id="p-cores" value="${esc(p.cores_texto)}" placeholder="Preto, Branco, Vermelho"></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="p-promo">Promoção (% de desconto)</label><input id="p-promo" type="number" min="0" max="90" value="${p.promo_pct_config || ''}" placeholder="0 = sem promoção"></div>
          <div class="campo"><label for="p-promo-ate">Promoção válida até</label><input id="p-promo-ate" type="date" value="${esc(p.promo_ate_config || '')}"></div>
          <div class="campo"><label class="suave">&nbsp;</label><div class="ajuda" style="margin-top:.7rem">${p.promo_pct ? `Em promoção agora: <strong style="color:#4ade80">-${p.promo_pct}%</strong>` : 'Aparece em “Promoções” com o preço riscado.'}</div></div>
        </div>
        <details class="caixa" style="padding:1rem;margin-bottom:1rem" ${p.variacoes.length || p.personalizacao || p.personalizacao_campos?.length ? 'open' : ''}>
          <summary style="cursor:pointer;font-weight:600">Opções com preço diferente e personalização</summary>
          <div class="campo" style="margin-top:1rem"><label for="p-var-rot">Nome da opção</label><input id="p-var-rot" value="${esc(p.variacao_rotulo)}" placeholder="Tamanho, Modelo, Kit…"></div>
          <div id="variacoes">${(p.variacoes_brutas || p.variacoes).map((v) => linhaVariacao(v.nome, reaisTexto(v.preco_cents))).join('')}</div>
          <button type="button" class="link-btn" id="add-var">+ adicionar opção (ex.: P / M / G)</button>
          <p class="ajuda">Com opções cadastradas, o preço de cada uma substitui o preço acima.</p>
          <div style="margin-top:1rem"><label>Campos de personalização <span class="suave">(opcional — o cliente preenche na ficha; ex.: Nome, Telefone)</span></label>
            <div id="pers-campos">${(p.personalizacao_campos || []).map((c) => linhaPers(c)).join('')}</div>
            <button type="button" class="link-btn" id="add-pers">+ adicionar campo de personalização</button>
          </div>
        </details>
        <div class="linha-campos">
          <div class="campo"><label class="toggle"><input type="checkbox" id="p-sob" ${p.sob_demanda ? 'checked' : ''}> Feito sob demanda (sem limite de estoque)</label></div>
          <div class="campo"><label for="p-estoque">Estoque</label><input id="p-estoque" type="number" min="0" value="${p.estoque ?? ''}" ${p.sob_demanda ? 'disabled' : ''}></div>
        </div>
        <label>Embalagem para o frete</label>
        <div class="linha-campos" style="--cols:4">
          <div class="campo"><label for="p-peso" class="suave">Peso (g)</label><input id="p-peso" type="number" min="1" value="${p.peso_g}"></div>
          <div class="campo"><label for="p-larg" class="suave">Largura (cm)</label><input id="p-larg" type="number" min="1" value="${p.largura_cm}"></div>
          <div class="campo"><label for="p-alt" class="suave">Altura (cm)</label><input id="p-alt" type="number" min="1" value="${p.altura_cm}"></div>
          <div class="campo"><label for="p-comp" class="suave">Comprimento (cm)</label><input id="p-comp" type="number" min="1" value="${p.comprimento_cm}"></div>
        </div>
        <div class="campo"><label for="p-ml">Anúncio no Mercado Livre <span class="suave">(opcional — sincroniza o estoque)</span></label>
          <div class="copiar"><input id="p-ml" value="${esc(p.ml_item_id)}" placeholder="MLB1234567890, MLB0987654321"><button type="button" class="btn pequeno contorno" id="ver-ml"><span>Verificar</span></button></div>
          <div class="ajuda" id="ml-info">Sincroniza o estoque (produtos com estoque controlado) e, ao mudar o preço, atualiza o anúncio se ele estiver em sincronia com a regra — preço ajustado à mão no ML não é sobrescrito. Um código por cor, separados por vírgula. Códigos de qualquer conta conectada; ao salvar, códigos novos são atribuídos à conta principal.</div></div>
        <div class="campo"><label for="p-tiktok">Produto no TikTok Shop <span class="suave">(opcional — vínculo para a sincronização)</span></label>
          <div class="copiar"><input id="p-tiktok" value="${esc(p.tiktok_item_id || '')}" placeholder="Ex.: 1729384756102938475"><button type="button" class="btn pequeno contorno" id="ver-tiktok"><span>Verificar</span></button></div>
          <div class="ajuda" id="tiktok-info">Código numérico do produto no TikTok Shop. Produtos importados do TikTok já vêm vinculados. Ao mudar o preço, o TikTok atualiza sozinho se estiver em sincronia com a regra — preço ajustado à mão lá não é sobrescrito.</div>
          ${novo ? '' : p.tiktok_item_id
              ? '<div class="acoes-gaveta"><button type="button" class="btn pequeno contorno" id="sincronizar-tiktok"><span>🔄 Sincronizar com TikTok</span></button></div>'
              : '<div class="acoes-gaveta"><button type="button" class="btn pequeno contorno" id="publicar-tiktok"><span>🎵 Publicar no TikTok</span></button></div>'}</div>
        <div style="display:flex;gap:1.5rem;flex-wrap:wrap;margin:.5rem 0 1rem">
          <label class="toggle"><input type="checkbox" id="p-ativo" ${p.ativo ? 'checked' : ''}> À venda na loja</label>
          <label class="toggle"><input type="checkbox" id="p-dest" ${p.destaque ? 'checked' : ''}> Destaque na página inicial</label>
        </div>
        <div class="ajuda" id="preco-canais-info"></div>
        <div class="acoes-gaveta">
          <button class="btn"><span>${novo ? 'Criar e adicionar fotos' : 'Salvar'}</span></button>
          ${novo ? '' : `<a class="btn contorno" href="/produto/${esc(p.slug)}" target="_blank"><span>Ver na loja ↗</span></a><button type="button" class="link-btn" id="excluir" style="margin-left:auto">Excluir produto</button>`}
        </div>
      </form>`);

    const catCampo = CategoriaCampo.montar($('#p-cat'), [...menuCategorias.map((m) => m.nome), ...categoriasProdutos]);
    $('#add-var').onclick = () => { $('#variacoes').insertAdjacentHTML('beforeend', linhaVariacao('', '')); $('#variacoes .var:last-child input').focus(); };
    $('#add-pers').onclick = () => { $('#pers-campos').insertAdjacentHTML('beforeend', linhaPers({ rotulo: '', max: 20, obrigatorio: true })); $('#pers-campos .pers:last-child input').focus(); };
    $('#pers-campos').onclick = (e) => { const b = e.target.closest('[data-rm-pers]'); if (b) b.closest('.pers').remove(); };
    $('#variacoes').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.var').remove(); };
    $('#ver-ml').onclick = async () => {
      const ids = $('#p-ml').value.split(',').map((x) => x.trim()).filter(Boolean); if (!ids.length) return;
  $('#ml-info').textContent = 'Consultando…';
  const linhas = [];
  for (const id of ids) {
    try { const a = await api('/api/admin/ml/anuncio/' + encodeURIComponent(id)); linhas.push(`✔ <a href="${esc(a.link)}" target="_blank">${esc(a.titulo)}</a> · ${a.quantidade} disponível(is) · ${esc(a.status)}${a.conta ? ` · conta ${esc(a.conta.apelido || String(a.conta.id))}` : ' · conta não conectada no painel'}`); }
    catch (err) { linhas.push(`✖ ${esc(id)}: ${esc(err.message)}`); }
  }
  $('#ml-info').innerHTML = linhas.join('<br>');
    };
    $('#ver-tiktok').onclick = async () => {
      const id = $('#p-tiktok').value.trim(); if (!id) return;
      $('#tiktok-info').textContent = 'Consultando…';
      try { const a = await api('/api/admin/tiktok/produto/' + encodeURIComponent(id));
        $('#tiktok-info').innerHTML = `✔ ${esc(a.titulo)} · ${brl(a.preco_cents)} no TikTok · ${a.quantidade} em estoque · ${esc(a.status)}${a.variacoes > 1 ? ` · ${a.variacoes} variação(ões)` : ''}`; }
      catch (err) { $('#tiktok-info').textContent = '✖ ' + err.message; }
    };
    const acaoTikTok = async (botao, rota, confirmacao, sucesso) => {
      if (confirmacao && !confirm(confirmacao)) return;
      botao.disabled = true;
      $('#tiktok-info').textContent = 'Consultando o TikTok Shop…';
      try {
        const r = await api(rota, { method: 'POST', body: { ids: [p.id] } });
        if (r.erros?.length) $('#tiktok-info').textContent = '✖ ' + r.erros.join(' · ');
        else { $('#tiktok-info').innerHTML = sucesso(r); toast('TikTok Shop atualizado.'); }
      } catch (err) { $('#tiktok-info').textContent = '✖ ' + err.message; }
      botao.disabled = false;
    };
    $('#publicar-tiktok')?.addEventListener('click', (e) => acaoTikTok(e.currentTarget, '/api/admin/tiktok/publicar',
                                                                         'Publicar este produto no TikTok Shop? Ele entra em auditoria do TikTok e o código fica vinculado nesta ficha (salve a ficha antes se tiver alterações pendentes).',
                                                                         (r) => { const pub = r.publicados[0]; if (pub) $('#p-tiktok').value = pub.tiktok_item_id; return `✔ Publicado no TikTok (${esc(pub?.status || 'em análise')}) · código ${esc(pub?.tiktok_item_id || '')}`; }));
    $('#sincronizar-tiktok')?.addEventListener('click', (e) => acaoTikTok(e.currentTarget, '/api/admin/tiktok/sincronizar', null,
                                                                            (r) => `✔ Sincronizado: ${esc((r.sincronizados[0]?.acoes || []).join(', ') || 'sem mudanças')}`));
    $('#p-sob').onchange = (e) => { $('#p-estoque').disabled = e.target.checked; if (!e.target.checked && !$('#p-estoque').value) $('#p-estoque').value = 1; };
    $('#form-produto').onsubmit = async (ev) => {
      ev.preventDefault();
      if (!catCampo.valida()) return toast('Categoria nova: clique em “Criar categoria” (ou escolha uma existente).');
      const corpo = {
        nome: $('#p-nome').value, preco: $('#p-preco').value, categoria: $('#p-cat').value, prazo_dias: $('#p-prazo').value,
        descricao: $('#p-desc').value, cores: $('#p-cores').value, estoque: $('#p-sob').checked ? '' : $('#p-estoque').value,
        peso_g: $('#p-peso').value, largura_cm: $('#p-larg').value, altura_cm: $('#p-alt').value, comprimento_cm: $('#p-comp').value,
        ativo: $('#p-ativo').checked, destaque: $('#p-dest').checked,
        promo_pct: $('#p-promo').value, promo_ate: $('#p-promo-ate').value, preco_revenda: $('#p-revenda').value,
        variacao_rotulo: $('#p-var-rot').value,
        personalizacao_campos: [...document.querySelectorAll('#pers-campos .pers')].map((l) => ({ rotulo: l.querySelector('[name=pr]').value, max: l.querySelector('[name=pm]').value, obrigatorio: l.querySelector('[name=po]').checked })).filter((c) => c.rotulo.trim()), ml_item_id: $('#p-ml').value, tiktok_item_id: $('#p-tiktok').value,
        variacoes: [...document.querySelectorAll('#variacoes .var')].map((l) => ({ nome: l.querySelector('[name=vn]').value, preco: l.querySelector('[name=vp]').value })).filter((v) => v.nome.trim()),
      };
      try {
        const salvo = await api(novo ? '/api/admin/produtos' : '/api/admin/produtos/' + p.id, { method: novo ? 'POST' : 'PUT', body: corpo });
        toast(novo ? 'Produto criado! Agora adicione as fotos.' : 'Produto salvo.');
        produtos();
        if (novo) editarProduto(salvo);
        else if (salvo.preco_canais?.length) {
          // Preço mudou: mostra o resultado por canal na ficha (não fecha a
          // gaveta, para dar tempo de ler o que foi atualizado/pulado/falho)
          const icone = { atualizado: '✔', parcial: '⚠', pulado: '⏭', erro: '✖' };
          $('#preco-canais-info').innerHTML = '<strong>Preço nos canais:</strong><br>' + salvo.preco_canais
            .map((c) => `${icone[c.status] || '•'} ${esc(c.rotulo)}${c.preco_cents ? ` ${brl(c.preco_cents)}` : ''} — ${esc(c.mensagem || c.status)}`).join('<br>');
        } else fecharGaveta();
      } catch (err) { toast(err.message); }
    };
    $('#excluir')?.addEventListener('click', async () => {
      if (!confirm(`Excluir "${p.nome}"? Isso não pode ser desfeito. (Para só esconder, desmarque "À venda".)`)) return;
      await api('/api/admin/produtos/' + p.id, { method: 'DELETE' }); toast('Produto excluído.'); fecharGaveta(); produtos();
    });
    $('#nova-foto')?.addEventListener('change', async (ev) => {
      let atual = p;
      for (const arquivo of ev.target.files) {
        try { atual = await api(`/api/admin/produtos/${p.id}/imagens`, { method: 'POST', body: { dados: await reduzirFoto(arquivo) } }); }
        catch (err) { toast(err.message); }
      }
      editarProduto(atual); produtos();
    });
    $('#fotos')?.addEventListener('click', async (ev) => {
      const rem = ev.target.closest('[data-remover]'), capa = ev.target.closest('[data-capa]');
      if (!rem && !capa) return;
      let lista = [...p.arquivos_imagens];
      if (rem) lista = lista.filter((f) => f !== rem.dataset.remover);
      if (capa) lista = [capa.dataset.capa, ...lista.filter((f) => f !== capa.dataset.capa)];
      const atual = await api(`/api/admin/produtos/${p.id}/imagens`, { method: 'PUT', body: { imagens: lista } });
      editarProduto(atual); produtos();
    });
  }

  function linhaPers(c) {
    return `<div class="pers linha-campos" style="--cols:4;align-items:end;margin-top:.5rem"><div class="campo" style="margin:0"><input name="pr" value="${esc(c.rotulo)}" placeholder="Ex.: Nome do pet"></div>
      <div class="campo" style="margin:0"><input name="pm" type="number" min="1" max="200" value="${c.max || 20}" title="Máx. de caracteres"></div>
      <label class="toggle" style="margin:0"><input type="checkbox" name="po" ${c.obrigatorio === false ? '' : 'checked'}> obrigatório</label>
      <div><button type="button" class="link-btn" data-rm-pers>remover</button></div></div>`;
  }

  function linhaVariacao(nome, preco) {
    return `<div class="var linha-campos" style="--cols:3;align-items:end;margin-top:.5rem"><div class="campo" style="margin:0"><input name="vn" value="${esc(nome)}" placeholder="Ex.: Médio (15 cm)"></div>
      <div class="campo" style="margin:0"><input name="vp" value="${esc(preco)}" inputmode="decimal" placeholder="Preço R$"></div><div><button type="button" class="link-btn" data-rm>remover</button></div></div>`;
  }

  /** Reduz a foto no navegador (máx. 1600px, JPEG) antes de enviar. */
  function reduzirFoto(arquivo) {
    return new Promise((ok, falha) => {
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * escala); cv.height = Math.round(img.height * escala);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(img.src);
        ok(cv.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => falha(new Error('Não consegui abrir essa imagem.'));
      img.src = URL.createObjectURL(arquivo);
    });
  }

  // ---------- Perguntas dos clientes ----------
  let filtroPerguntas = 'pendentes';
  async function perguntas() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/perguntas?filtro=' + filtroPerguntas);
    atualizarBadges();
    c.innerHTML = `<div class="cabecalho"><h1>Perguntas</h1>
        <select id="f-perg" style="width:auto">${[['pendentes', 'Sem resposta'], ['respondidas', 'Respondidas'], ['todas', 'Todas']].map(([v, t]) => `<option value="${v}" ${v === filtroPerguntas ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      ${lista.length ? lista.map((q) => `<div class="caixa" data-id="${q.id}">
        <div style="display:flex;gap:1rem;align-items:flex-start">
          <a href="/produto/${esc(q.produto_slug)}#perguntas" target="_blank" class="mini-foto" style="flex-shrink:0">${foto(q.produto_imagem)}</a>
          <div style="flex:1;min-width:0">
            <div class="suave" style="font-size:.82rem"><a href="/produto/${esc(q.produto_slug)}" target="_blank">${esc(q.produto_nome)}</a> · ${esc(q.nome)} (${esc(q.email)}) · ${data(q.criado_em)}${!q.publicada ? ' · <strong class="vermelho">oculta</strong>' : ''}</div>
            <p style="margin:.4rem 0 .8rem;font-weight:600;white-space:pre-line">${esc(q.pergunta)}</p>
            <textarea name="resposta" style="min-height:70px" placeholder="Escreva a resposta. Ela fica pública no produto e vai por e-mail para o cliente.">${esc(q.resposta)}</textarea>
            <div class="acoes-gaveta" style="margin-top:.6rem;align-items:center">
              <button class="btn pequeno" data-responder><span>${q.resposta ? 'Atualizar resposta' : 'Responder'}</span></button>
              <button class="btn pequeno contorno" data-ocultar data-v="${q.publicada ? 0 : 1}"><span>${q.publicada ? 'Ocultar' : 'Mostrar'}</span></button>
              <button class="link-btn" data-apagar>excluir</button>
              ${q.respondida_em ? `<span class="suave" style="font-size:.8rem;margin-left:auto">Respondida em ${data(q.respondida_em)}</span>` : ''}
            </div>
          </div></div></div>`).join('')
        : `<div class="caixa vazio"><p class="suave">${filtroPerguntas === 'pendentes' ? 'Nenhuma pergunta esperando resposta. 🎉' : 'Nenhuma pergunta ainda.'}</p></div>`}
      <p class="ajuda">Perguntas só aparecem no site depois de respondidas. Você recebe aviso no celular/e-mail a cada pergunta nova.</p>`;
    $('#f-perg').onchange = (e) => { filtroPerguntas = e.target.value; perguntas(); };
    c.onclick = async (e) => {
      const card = e.target.closest('[data-id]'); if (!card) return;
      const id = card.dataset.id;
      try {
        if (e.target.closest('[data-responder]')) {
          const resposta = card.querySelector('[name=resposta]').value.trim();
          if (!resposta) return toast('Escreva a resposta.');
          await api('/api/admin/perguntas/' + id, { method: 'PUT', body: { resposta } }); toast('Resposta publicada e enviada ao cliente.'); perguntas();
        } else if (e.target.closest('[data-ocultar]')) {
          await api('/api/admin/perguntas/' + id, { method: 'PUT', body: { publicada: e.target.closest('[data-ocultar]').dataset.v === '1' } }); perguntas();
        } else if (e.target.closest('[data-apagar]') && confirm('Excluir esta pergunta?')) {
          await api('/api/admin/perguntas/' + id, { method: 'DELETE' }); perguntas();
        }
      } catch (err) { toast(err.message); }
    };
  }

  // ---------- Blog ----------
  let menuCategorias = [], categoriasProdutos = [];
  api('/api/site').then((s) => { menuCategorias = s.menu; }).catch(() => {});

  async function blog() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/posts');
    c.innerHTML = `<div class="cabecalho"><h1>Blog</h1><div style="display:flex;gap:.6rem"><a class="btn contorno pequeno" href="/blog" target="_blank"><span>Ver blog ↗</span></a><button class="btn" id="novo-post"><span>+ Novo post</span></button></div></div>
      ${lista.length ? `<div class="tabela-wrap"><table><thead><tr><th></th><th>Título</th><th>Categoria</th><th>Publicado em</th><th>Situação</th></tr></thead><tbody>
        ${lista.map((p) => `<tr data-id="${p.id}"><td><div class="mini-foto">${foto(p.capa_url)}</div></td><td><strong>${esc(p.titulo)}</strong><div class="suave" style="font-size:.8rem">/blog/${esc(p.slug)}</div></td>
          <td>${esc(p.categoria)}</td><td>${p.publicado_em ? new Date(p.publicado_em + 'T12:00').toLocaleDateString('pt-BR') : '—'}</td><td>${p.publicado ? '<span class="status-pedido st-entregue">Publicado</span>' : '<span class="status-pedido st-nova">Rascunho</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="caixa vazio"><p class="suave">Escreva o primeiro post! Ideias: “PLA ou PETG: qual escolher?”, “10 presentes impressos em 3D”, “Como cuidar da sua peça impressa”, bastidores da oficina.</p></div>`}
      <p class="ajuda">Posts aparecem no Google e na página inicial. Vincule produtos ao post para vender mais.</p>`;
    $('#novo-post').onclick = () => editarPost(null);
    c.querySelectorAll('tbody tr').forEach((tr) => tr.onclick = () => editarPost(lista.find((x) => x.id == tr.dataset.id)));
  }

  async function editarPost(post) {
    const novo = !post;
    post = post || { titulo: '', resumo: '', conteudo: '', categoria: '', produtos: [], publicado: 0, capa_url: '' };
    const produtosLoja = await api('/api/admin/produtos');
    abrirGaveta(`<span class="etiqueta">${novo ? 'Novo post' : 'Editar post'}</span><h2>${esc(post.titulo || 'Novo post')}</h2>
      ${novo ? '<p class="ajuda">Salve o rascunho para adicionar a foto de capa e imagens no texto.</p>' : `
        <label>Foto de capa</label>
        <div class="fotos-produto"><label class="add" style="width:180px;height:100px;overflow:hidden">${post.capa_url ? `<img src="${esc(post.capa_url)}" alt="" style="width:100%;height:100%;object-fit:cover">` : '+ Capa (16:9)'}<input type="file" id="capa" accept="image/*" hidden></label></div>`}
      <form id="form-post">
        <div class="campo"><label for="b-titulo">Título</label><input id="b-titulo" value="${esc(post.titulo)}" required placeholder="Ex.: PLA ou PETG: qual filamento escolher?"></div>
        <div class="linha-campos">
          <div class="campo"><label for="b-cat">Categoria</label><input id="b-cat" value="${esc(post.categoria)}" list="cats-blog" placeholder="Dicas, Ideias de presente…"><datalist id="cats-blog"><option>Dicas<option>Ideias de presente<option>Bastidores<option>Materiais<option>Novidades</datalist></div>
          <div class="campo"><label for="b-resumo">Resumo <span class="suave">(aparece no Google)</span></label><input id="b-resumo" value="${esc(post.resumo)}" maxlength="300"></div>
        </div>
        <label for="b-conteudo">Texto</label>
        <div style="display:flex;gap:.3rem;flex-wrap:wrap;margin-bottom:.4rem" id="barra">
          <button type="button" class="btn pequeno contorno" data-md="## " title="Subtítulo"><span>Título</span></button>
          <button type="button" class="btn pequeno contorno" data-md="**" title="Negrito"><span>B</span></button>
          <button type="button" class="btn pequeno contorno" data-md="*" title="Itálico"><span>I</span></button>
          <button type="button" class="btn pequeno contorno" data-md="- " title="Lista"><span>• Lista</span></button>
          <button type="button" class="btn pequeno contorno" data-md="> " title="Citação"><span>“ ”</span></button>
          <button type="button" class="btn pequeno contorno" data-md="link" title="Link"><span>Link</span></button>
          ${novo ? '' : '<label class="btn pequeno contorno" style="margin:0"><span>📷 Foto</span><input type="file" id="img-texto" accept="image/*" hidden></label>'}
          <button type="button" class="btn pequeno contorno" id="ver-previa" style="margin-left:auto"><span>Prévia</span></button>
        </div>
        <textarea id="b-conteudo" style="min-height:320px;font-family:ui-monospace,monospace;font-size:.92rem" placeholder="Escreva aqui. Use ## para subtítulos, **negrito**, - para listas.">${esc(post.conteudo)}</textarea>
        <div id="previa" class="caixa post-corpo" style="margin-top:.8rem" hidden></div>
        <div class="campo" style="margin-top:1rem"><label>Produtos relacionados <span class="suave">(aparecem no fim do post)</span></label>
          <div style="max-height:180px;overflow-y:auto;border:1px solid var(--linha);border-radius:10px;padding:.6rem">${produtosLoja.map((x) => `<label class="toggle" style="margin:.2rem 0"><input type="checkbox" name="prod" value="${x.id}" ${post.produtos.includes(x.id) ? 'checked' : ''}> ${esc(x.nome)}</label>`).join('') || '<span class="suave">Cadastre produtos primeiro.</span>'}</div></div>
        <label class="toggle" style="margin:.5rem 0 1rem"><input type="checkbox" id="b-pub" ${post.publicado ? 'checked' : ''}> Publicado (visível no site)</label>
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Salvar rascunho' : 'Salvar'}</span></button>
          ${!novo && post.publicado ? `<a class="btn contorno" href="/blog/${esc(post.slug)}" target="_blank"><span>Ver no site ↗</span></a>` : ''}
          ${novo ? '' : '<button type="button" class="link-btn" id="b-excluir" style="margin-left:auto">Excluir</button>'}</div>
      </form>`);
    const ta = $('#b-conteudo');
    const inserir = (antes, depois = '', padrao = 'texto') => {
      const [i, f] = [ta.selectionStart, ta.selectionEnd];
      const sel = ta.value.slice(i, f) || padrao;
      ta.setRangeText(antes + sel + depois, i, f, 'end'); ta.focus();
    };
    $('#barra').onclick = (e) => {
      const b = e.target.closest('[data-md]'); if (!b) return;
      const md = b.dataset.md;
      if (md === '**' || md === '*') inserir(md, md);
      else if (md === 'link') { const url = prompt('Endereço do link (https://... ou /produto/...)'); if (url) inserir('[', `](${url})`, 'texto do link'); }
      else { const i = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1; ta.setRangeText(md, i, i, 'end'); ta.focus(); }
    };
    $('#ver-previa').onclick = async () => {
      const pv = $('#previa');
      if (!pv.hidden) { pv.hidden = true; return; }
      pv.innerHTML = (await api('/api/admin/previa-markdown', { method: 'POST', body: { conteudo: ta.value } })).html || '<p class="suave">Nada ainda.</p>';
      pv.hidden = false;
    };
    $('#capa')?.addEventListener('change', async (e) => {
      try { await api(`/api/admin/posts/${post.id}/capa`, { method: 'POST', body: { dados: await reduzirFoto(e.target.files[0]) } }); toast('Capa salva.'); reabrir(); }
      catch (err) { toast(err.message); }
    });
    $('#img-texto')?.addEventListener('change', async (e) => {
      try { const r = await api('/api/admin/imagens', { method: 'POST', body: { dados: await reduzirFoto(e.target.files[0]) } }); inserir('\n' + r.markdown + '\n', '', ''); toast('Foto inserida no texto.'); }
      catch (err) { toast(err.message); }
    });
    const corpo = () => ({ titulo: $('#b-titulo').value, resumo: $('#b-resumo').value, categoria: $('#b-cat').value, conteudo: ta.value,
      publicado: $('#b-pub').checked, produtos: [...document.querySelectorAll('input[name=prod]:checked')].map((x) => Number(x.value)) });
    const reabrir = async () => { const l = await api('/api/admin/posts'); editarPost(l.find((x) => x.id === post.id)); blog(); };
    $('#form-post').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const salvo = await api(novo ? '/api/admin/posts' : '/api/admin/posts/' + post.id, { method: novo ? 'POST' : 'PUT', body: corpo() });
        toast(novo ? 'Rascunho salvo! Agora adicione a capa.' : 'Post salvo.');
        post = { ...post, id: salvo.id }; blog();
        if (novo) reabrir(); else fecharGaveta();
      } catch (err) { toast(err.message); }
    };
    $('#b-excluir')?.addEventListener('click', async () => {
      if (!confirm(`Excluir o post "${post.titulo}"?`)) return;
      await api('/api/admin/posts/' + post.id, { method: 'DELETE' }); toast('Post excluído.'); fecharGaveta(); blog();
    });
  }

  // ---------- Página inicial: banner, selos, menu e FAQ ----------
  async function site() {
    const c = $('#conteudo');
    const [s, produtosLoja] = await Promise.all([api('/api/admin/site'), api('/api/admin/produtos')]);
    const h = s.home;
    const linha = (cls, a, b, pa, pb) => `<div class="${cls} linha-campos" style="--cols:3;align-items:end;margin-top:.5rem"><div class="campo" style="margin:0"><input name="a" value="${esc(a)}" placeholder="${pa}"></div>
      <div class="campo" style="margin:0;grid-column:span 1"><input name="b" value="${esc(b)}" placeholder="${pb}"></div><div><button type="button" class="link-btn" data-rm>remover</button></div></div>`;
    c.innerHTML = `<div class="cabecalho"><h1>Página inicial</h1><a class="btn contorno pequeno" href="/" target="_blank"><span>Ver site ↗</span></a></div>
      <form id="form-site">
        <div class="caixa"><h3>Banner principal</h3>
          <div class="campo"><label for="s-etq">Etiqueta (texto pequeno vermelho)</label><input id="s-etq" value="${esc(h.etiqueta)}"></div>
          <div class="campo"><label for="s-tit">Título do banner <span class="suave">(o H1 da home é fixo no código para SEO — este campo fica guardado, mas não altera a página inicial)</span></label><input id="s-tit" value="${esc(h.titulo)}"></div>
          <div class="campo"><label for="s-sub">Texto</label><textarea id="s-sub" style="min-height:70px">${esc(h.subtitulo)}</textarea></div>
          <div class="campo"><label for="s-prod">Produto em destaque no banner</label><select id="s-prod"><option value="">— Mostrar o logo —</option>${produtosLoja.filter((x) => x.ativo).map((x) => `<option value="${esc(x.slug)}" ${x.slug === h.produto_destaque ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></div>
        </div>
        <div class="caixa"><h3>Selos de vantagens (até 4)</h3><div id="selos">${h.selos.map((x) => linha('selo-l', x.titulo, x.texto, 'Título', 'Texto')).join('')}</div>
          <button type="button" class="link-btn" data-add="selos">+ adicionar selo</button></div>
        <div class="caixa"><h3>Menu de categorias</h3><p class="ajuda" style="margin-top:0">O nome precisa ser igual à categoria cadastrada nos produtos. Promoções, Sob encomenda e Blog entram sozinhos no fim.</p>
          <div id="menu">${s.menu.map((x) => linha('menu-l', x.nome, x.subtitulo, 'Categoria', 'Subtítulo')).join('')}</div>
          <button type="button" class="link-btn" data-add="menu">+ adicionar categoria</button></div>
        <div class="caixa"><h3>Perguntas frequentes</h3><div id="faq">${s.faq.map((f) => `<div class="faq-l" style="border-top:1px solid var(--linha);padding:.8rem 0"><input name="a" value="${esc(f.p)}" placeholder="Pergunta" style="margin-bottom:.4rem"><textarea name="b" style="min-height:60px" placeholder="Resposta">${esc(f.r)}</textarea><button type="button" class="link-btn" data-rm>remover</button></div>`).join('')}</div>
          <button type="button" class="link-btn" data-add="faq">+ adicionar pergunta</button></div>
        <div class="acoes-gaveta" style="position:sticky;bottom:0;background:var(--preto);padding:1rem 0"><button class="btn"><span>Salvar página inicial</span></button></div>
      </form>`;
    c.querySelector('#form-site').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm]'); if (rm) { rm.closest('.selo-l, .menu-l, .faq-l').remove(); return; }
      const add = e.target.closest('[data-add]'); if (!add) return;
      const alvo = add.dataset.add;
      if (alvo === 'faq') $('#faq').insertAdjacentHTML('beforeend', '<div class="faq-l" style="border-top:1px solid var(--linha);padding:.8rem 0"><input name="a" placeholder="Pergunta" style="margin-bottom:.4rem"><textarea name="b" style="min-height:60px" placeholder="Resposta"></textarea><button type="button" class="link-btn" data-rm>remover</button></div>');
      else $('#' + alvo).insertAdjacentHTML('beforeend', alvo === 'selos' ? linha('selo-l', '', '', 'Título', 'Texto') : linha('menu-l', '', '', 'Categoria', 'Subtítulo'));
    });
    const ler = (cls) => [...c.querySelectorAll('.' + cls)].map((l) => [l.querySelector('[name=a]').value, l.querySelector('[name=b]').value]);
    $('#form-site').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/admin/site', { method: 'PUT', body: {
          home: { etiqueta: $('#s-etq').value, titulo: $('#s-tit').value, subtitulo: $('#s-sub').value, produto_destaque: $('#s-prod').value, selos: ler('selo-l').map(([titulo, texto]) => ({ titulo, texto })) },
          menu: ler('menu-l').map(([nome, subtitulo]) => ({ nome, subtitulo })),
          faq: ler('faq-l').map(([p, r2]) => ({ p, r: r2 })),
        } });
        menuCategorias = r.menu; toast('Página inicial salva!');
      } catch (err) { toast(err.message); }
    };
  }

  // ---------- Clientes ----------
  async function clientes() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/clientes');
    c.innerHTML = `<div class="cabecalho"><h1>Clientes</h1><span class="suave">${lista.length} conta(s) criada(s) com Google</span></div>
      ${lista.length ? `<div class="tabela-wrap"><table><thead><tr><th>Cliente</th><th>WhatsApp</th><th>Cidade</th><th>Pedidos</th><th>Total comprado</th><th>Último acesso</th></tr></thead><tbody>
        ${lista.map((x) => `<tr style="cursor:default"><td><strong>${esc(x.nome)}</strong><div class="suave" style="font-size:.8rem">${esc(x.email)}</div></td>
          <td>${x.telefone ? `<a href="${whatsLink(x.telefone, `Olá ${x.nome.split(' ')[0]}! Aqui é da DFR 3D.`)}" target="_blank" rel="noopener">${esc(x.telefone)}</a>` : '—'}</td>
          <td>${esc([x.cidade, x.uf].filter(Boolean).join('/')) || '—'}</td><td>${x.pedidos}</td><td><strong>${brl(x.total_cents)}</strong></td><td>${data(x.ultimo_login)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Quando os clientes entrarem com Google, eles aparecem aqui.</p></div>'}`;
  }

  // ---------- Cupons ----------
  const tipoCupom = (c) => (c.tipo === 'pct' ? `${c.valor}%` : c.tipo === 'valor' ? brl(c.valor) : 'Frete grátis');
  async function cupons() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/cupons');
    const hoje = new Date().toISOString().slice(0, 10);
    c.innerHTML = `<div class="cabecalho"><h1>Cupons</h1><button class="btn" id="novo-cupom"><span>+ Novo cupom</span></button></div>
      ${lista.length ? `<div class="tabela-wrap"><table><thead><tr><th>Código</th><th>Desconto</th><th>Mínimo</th><th>Validade</th><th>Usos</th><th>Situação</th></tr></thead><tbody>
        ${lista.map((x) => `<tr data-id="${x.id}"><td><strong>${esc(x.codigo)}</strong></td><td>${tipoCupom(x)}</td><td>${x.minimo_cents ? brl(x.minimo_cents) : '—'}</td>
          <td>${x.validade ? new Date(x.validade + 'T12:00').toLocaleDateString('pt-BR') : 'sem prazo'}</td><td>${x.usos}${x.usos_max !== null ? ` / ${x.usos_max}` : ''}</td>
          <td>${!x.ativo ? '<span class="suave">Desativado</span>' : x.validade && x.validade < hoje ? '<span class="suave">Expirado</span>' : x.usos_max !== null && x.usos >= x.usos_max ? '<span class="suave">Esgotado</span>' : 'Ativo'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Crie cupons para Instagram, clientes fiéis ou datas especiais. Ex.: <strong>BEMVINDO10</strong>.</p></div>'}
      <p class="ajuda">O uso só conta quando o pedido é pago. O desconto do Pix é somado ao do cupom.</p>`;
    $('#novo-cupom').onclick = () => editarCupom(null);
    c.querySelectorAll('tbody tr').forEach((tr) => tr.onclick = () => editarCupom(lista.find((x) => x.id == tr.dataset.id)));
  }

  function editarCupom(cp) {
    const novo = !cp;
    cp = cp || { codigo: '', tipo: 'pct', valor: 10, minimo_cents: 0, validade: '', usos_max: null, ativo: 1 };
    abrirGaveta(`<span class="etiqueta">${novo ? 'Novo cupom' : 'Editar cupom'}</span><h2>${esc(cp.codigo || 'Novo cupom')}</h2>
      <form id="form-cupom">
        <div class="campo"><label for="c-cod">Código</label><input id="c-cod" value="${esc(cp.codigo)}" placeholder="BEMVINDO10" style="text-transform:uppercase" required></div>
        <div class="linha-campos">
          <div class="campo"><label for="c-tipo">Tipo</label><select id="c-tipo"><option value="pct" ${cp.tipo === 'pct' ? 'selected' : ''}>Percentual (%)</option><option value="valor" ${cp.tipo === 'valor' ? 'selected' : ''}>Valor fixo (R$)</option><option value="frete" ${cp.tipo === 'frete' ? 'selected' : ''}>Frete grátis</option></select></div>
          <div class="campo" id="c-valor-campo"><label for="c-valor">Desconto</label><input id="c-valor" inputmode="decimal" value="${cp.tipo === 'valor' ? reaisTexto(cp.valor) : cp.valor}"></div>
        </div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="c-min">Compra mínima (R$)</label><input id="c-min" inputmode="decimal" value="${cp.minimo_cents ? reaisTexto(cp.minimo_cents) : ''}" placeholder="sem mínimo"></div>
          <div class="campo"><label for="c-val">Válido até</label><input id="c-val" type="date" value="${esc(cp.validade)}"></div>
          <div class="campo"><label for="c-usos">Limite de usos</label><input id="c-usos" type="number" min="1" value="${cp.usos_max ?? ''}" placeholder="ilimitado"></div>
        </div>
        <label class="toggle" style="margin-bottom:1rem"><input type="checkbox" id="c-ativo" ${cp.ativo ? 'checked' : ''}> Ativo</label>
        <div class="acoes-gaveta"><button class="btn"><span>Salvar</span></button>${novo ? '' : '<button type="button" class="link-btn" id="c-excluir" style="margin-left:auto">Excluir</button>'}</div>
      </form>`);
    const ajustar = () => { $('#c-valor-campo').hidden = $('#c-tipo').value === 'frete'; };
    $('#c-tipo').onchange = ajustar; ajustar();
    $('#form-cupom').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { codigo: $('#c-cod').value, tipo: $('#c-tipo').value, valor: $('#c-valor').value, minimo: $('#c-min').value, validade: $('#c-val').value, usos_max: $('#c-usos').value, ativo: $('#c-ativo').checked };
      try { await api(novo ? '/api/admin/cupons' : '/api/admin/cupons/' + cp.id, { method: novo ? 'POST' : 'PUT', body: corpo }); toast('Cupom salvo.'); fecharGaveta(); cupons(); }
      catch (err) { toast(err.message); }
    };
    $('#c-excluir')?.addEventListener('click', async () => {
      if (!confirm(`Excluir o cupom ${cp.codigo}?`)) return;
      await api('/api/admin/cupons/' + cp.id, { method: 'DELETE' }); toast('Cupom excluído.'); fecharGaveta(); cupons();
    });
  }

  // ---------- Avaliações ----------
  async function avaliacoes() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/avaliacoes');
    atualizarBadges();
    const estrelas = (n) => `<span style="color:var(--amarelo)">${'★'.repeat(n)}</span><span style="color:#3f3f46">${'★'.repeat(5 - n)}</span>`;
    c.innerHTML = `<div class="cabecalho"><h1>Avaliações</h1></div>
      ${lista.length ? lista.map((a) => `<div class="caixa" style="display:flex;gap:1rem;align-items:flex-start;flex-wrap:wrap">
        ${a.foto ? `<a href="${esc(a.foto)}" target="_blank"><img src="${esc(a.foto)}" alt="" style="width:90px;height:90px;object-fit:cover;border-radius:10px"></a>` : ''}
        <div style="flex:1;min-width:220px">${estrelas(a.nota)} <strong>${esc(a.nome)}</strong> <span class="suave" style="font-size:.85rem">· ${data(a.criado_em)} · pedido ${esc(a.pedido_codigo || '—')}</span>
          <div class="suave" style="font-size:.88rem">em <a href="/produto/${esc(a.produto_slug)}" target="_blank">${esc(a.produto_nome)}</a></div>
          ${a.comentario ? `<p style="margin:.5rem 0 0;white-space:pre-line">${esc(a.comentario)}</p>` : ''}</div>
        <div style="display:flex;gap:.6rem;align-items:center">${a.aprovada ? '<span class="status-pedido st-entregue">Publicada</span>' : '<span class="status-pedido st-nova">Aguardando</span>'}
          <button class="btn pequeno ${a.aprovada ? 'contorno' : 'verde'}" data-aprovar="${a.id}" data-v="${a.aprovada ? 0 : 1}"><span>${a.aprovada ? 'Ocultar' : 'Publicar'}</span></button>
          <button class="link-btn" data-apagar="${a.id}">excluir</button></div></div>`).join('')
        : '<div class="caixa vazio"><p class="suave">Nenhuma avaliação ainda. Quando você marcar um pedido como <strong>Entregue</strong>, o cliente recebe um e-mail pedindo a avaliação.</p></div>'}`;
    c.onclick = async (e) => {
      const ap = e.target.closest('[data-aprovar]'), del = e.target.closest('[data-apagar]');
      try {
        if (ap) { await api('/api/admin/avaliacoes/' + ap.dataset.aprovar, { method: 'PUT', body: { aprovada: ap.dataset.v === '1' } }); avaliacoes(); }
        if (del && confirm('Excluir esta avaliação?')) { await api('/api/admin/avaliacoes/' + del.dataset.apagar, { method: 'DELETE' }); avaliacoes(); }
      } catch (err) { toast(err.message); }
    };
  }

  // ---------- Configurações (tudo que antes ficava no .env) ----------
  const TESTAVEIS = { pagamento: 'Testar conexão', frete: 'Testar conexão', email: 'Enviar e-mail de teste', celular: 'Enviar aviso de teste' };
  async function configuracoes() {
    const c = $('#conteudo');
    const d = await api('/api/admin/config');
    const subst = (t) => esc(t || '').replace(/\{BASE_URL\}/g, `<code>${esc(d.base_url)}</code>`);
    const origem = (o) => (o === 'ambiente' ? '<span class="tag-origem" title="Valor vindo das variáveis da Hostinger. Ao salvar aqui, passa a valer o do painel.">da Hostinger</span>' : '');
    const campoHtml = (f) => {
      const id = `cfg-${f.chave}`;
      const rot = `<label for="${id}">${esc(f.rotulo)} ${origem(f.origem)}</label>`;
      const ajuda = f.ajuda ? `<div class="ajuda">${subst(f.ajuda)}</div>` : '';
      if (f.tipo === 'sim_nao') return `<div class="campo"><label class="toggle" style="margin-top:1.6rem"><input type="checkbox" id="${id}" data-chave="${f.chave}" ${f.valor === 'true' ? 'checked' : ''}> ${esc(f.rotulo)} ${origem(f.origem)}</label>${ajuda}</div>`;
      if (f.tipo === 'segredo') return `<div class="campo">${rot}
        <div class="copiar"><input id="${id}" data-chave="${f.chave}" data-segredo="1" type="password" autocomplete="new-password" placeholder="${f.definido ? `Configurado (${esc(f.valor)}) — digite para trocar` : 'Não configurado'}">
        ${f.definido ? `<button type="button" class="btn pequeno contorno" data-limpar="${f.chave}" title="Apagar este valor"><span>Apagar</span></button>` : ''}</div>${ajuda}</div>`;
      const tipoInput = { email: 'email', url: 'url', numero: 'number' }[f.tipo] || 'text';
      return `<div class="campo">${rot}<input id="${id}" data-chave="${f.chave}" type="${tipoInput}" value="${esc(f.valor)}" placeholder="${esc(f.placeholder || '')}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.tipo === 'dinheiro' ? 'inputmode="decimal"' : ''}>${ajuda}</div>`;
    };
    const pronto = (s) => s.campos.filter((f) => f.tipo === 'segredo' || ['MP_ACCESS_TOKEN', 'CEP_ORIGEM', 'GOOGLE_CLIENT_ID', 'ML_CLIENT_ID', 'TELEGRAM_CHAT_ID'].includes(f.chave)).some((f) => f.definido);
    c.innerHTML = `<div class="cabecalho"><h1>Configurações</h1><span class="suave">Tudo é salvo na hora, sem reiniciar a loja.</span></div>
      <nav class="indice-cfg">${d.secoes.map((s) => `<a href="#sec-${s.id}" data-ir-sec="${s.id}">${s.icone} ${esc(s.titulo.split(' — ')[0])}</a>`).join('')}<a href="#sec-seguranca" data-ir-sec="seguranca">🔑 Sua senha</a><a href="#sec-usuarios" data-ir-sec="usuarios">👥 Usuários</a></nav>
      ${d.secoes.map((s) => `<form class="caixa secao-cfg" id="sec-${s.id}" data-secao="${s.id}">
        <div class="cab-cfg"><h3 style="margin:0">${s.icone} ${esc(s.titulo)}</h3>
          ${['loja', 'remetente', 'analytics', 'backup'].includes(s.id) ? '' : `<span class="status-pedido ${pronto(s) ? 'st-entregue' : 'st-nova'}">${pronto(s) ? 'Configurado' : 'Pendente'}</span>`}
          ${s.link ? `<a href="${esc(s.link)}" target="_blank" rel="noopener" class="suave" style="margin-left:auto;font-size:.85rem">Abrir site do serviço ↗</a>` : ''}</div>
        ${s.descricao ? `<p class="ajuda" style="margin:.4rem 0 0">${subst(s.descricao)}</p>` : ''}
        <div class="linha-campos" style="margin-top:1rem">${s.campos.map(campoHtml).join('')}</div>
        <div class="acoes-gaveta" style="margin-top:.4rem;align-items:center"><button class="btn pequeno"><span>Salvar</span></button>
          ${TESTAVEIS[s.id] ? `<button type="button" class="btn pequeno contorno" data-testar="${s.id}"><span>${TESTAVEIS[s.id]}</span></button>` : ''}
          <span class="resultado-cfg" id="res-${s.id}"></span></div>
      </form>`).join('')}
      <form class="caixa secao-cfg" id="sec-seguranca">
        <h3 style="margin:0">🔑 Sua senha (${esc(d.usuario.nome)} · usuário <code>${esc(d.usuario.usuario)}</code>)</h3>
        <p class="ajuda" style="margin:.4rem 0 1rem">${d.senha_trocada_em ? `Trocada em ${new Date(d.senha_trocada_em).toLocaleString('pt-BR')}.` : 'Você ainda entra com a senha antiga do painel, que os sócios compartilham. Defina uma só sua (a “senha atual” é essa senha antiga).'} Trocar a senha desconecta seus outros aparelhos.</p>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="s-atual">Senha atual</label><input id="s-atual" type="password" autocomplete="current-password"></div>
          <div class="campo"><label for="s-nova">Nova senha</label><input id="s-nova" type="password" autocomplete="new-password" placeholder="10+ caracteres, letras e números"></div>
          <div class="campo"><label for="s-conf">Repita a nova senha</label><input id="s-conf" type="password" autocomplete="new-password"></div>
        </div>
        <div class="acoes-gaveta" style="margin-top:.4rem;align-items:center"><button class="btn pequeno"><span>Trocar senha</span></button><span class="resultado-cfg" id="res-seguranca"></span></div>
      </form>
      <div class="caixa secao-cfg" id="sec-usuarios">
        <h3 style="margin:0">👥 Usuários do painel e do PDV</h3>
        <p class="ajuda" style="margin:.4rem 0 1rem">Sócios usam o painel completo e o PDV. Os acessos de <b>revenda</b> entram em <a href="/vendas">/vendas</a> (PDV e encomendas pelo preço de revenda) e só conseguem entrar depois que você definir a senha aqui.</p>
        <div id="lista-usuarios"><p class="carregando">Carregando…</p></div>
      </div>`;

    // Busca de endereço por CEP no remetente da etiqueta. O CEP das etiquetas é o de "Frete e retirada" (CEP_ORIGEM);
    // este campo é só um atalho e não é salvo: preenche rua, bairro, cidade e UF, que a pessoa pode ajustar antes de salvar.
    {
      const origem = $('#cfg-CEP_ORIGEM');
      const linha = $('#sec-remetente .linha-campos');
      if (linha && window.CEP) {
        linha.insertAdjacentHTML('afterbegin', `<div class="campo"><label for="rem-cep">CEP do remetente</label><input id="rem-cep" type="text" inputmode="numeric" autocomplete="off" placeholder="00000-000" value="${esc(origem ? origem.value : '')}"><div class="ajuda">Digite o CEP e a rua, o bairro, a cidade e a UF são preenchidos abaixo. Este campo não é salvo: o CEP usado nas etiquetas é o de "Frete e retirada".</div></div>`);
        CEP.ligar({ cep: '#rem-cep', rua: '#cfg-REMETENTE_RUA', numero: '#cfg-REMETENTE_NUMERO', bairro: '#cfg-REMETENTE_BAIRRO', cidade: '#cfg-REMETENTE_CIDADE', uf: '#cfg-REMETENTE_UF' }, { dica: 'Depois clique em Salvar.' });
        // Ao digitar o CEP de origem (Frete), já preenche o remetente também.
        origem?.addEventListener('input', () => {
          if (origem.value.replace(/\D/g, '').length === 8) { const r = $('#rem-cep'); r.value = origem.value; r.dispatchEvent(new Event('input', { bubbles: true })); }
        });
      }
    }

    const resultado = (id, ok, msg) => { const el = $('#res-' + id); el.className = `resultado-cfg ${ok ? 'ok' : 'erro'}`; el.textContent = msg; };
    c.querySelector('.indice-cfg').onclick = (e) => { const a = e.target.closest('[data-ir-sec]'); if (!a) return; e.preventDefault(); $('#sec-' + a.dataset.irSec).scrollIntoView({ behavior: 'smooth', block: 'start' }); };

    c.querySelectorAll('form[data-secao]').forEach((form) => {
      const secao = form.dataset.secao;
      form.onsubmit = async (e) => {
        e.preventDefault();
        const valores = {};
        form.querySelectorAll('[data-chave]').forEach((el) => {
          if (el.type === 'checkbox') valores[el.dataset.chave] = el.checked ? 'true' : 'false';
          else if (el.dataset.segredo) { if (el.value.trim() || el.dataset.apagar) valores[el.dataset.chave] = el.value.trim(); }
          else valores[el.dataset.chave] = el.value;
        });
        try {
          const r = await api('/api/admin/config', { method: 'PUT', body: { valores } });
          toast(r.alterados.length ? `Salvo: ${r.alterados.join(', ')}` : 'Nada mudou.');
          await configuracoes(); $('#sec-' + secao).scrollIntoView({ block: 'start' });
          resultado(secao, true, r.alterados.length ? '✔ Salvo' : '');
        } catch (err) { resultado(secao, false, err.message); }
      };
      form.querySelectorAll('[data-limpar]').forEach((b) => b.onclick = () => {
        if (!confirm('Apagar este valor? A integração deixa de funcionar até você preencher de novo.')) return;
        const input = form.querySelector(`[data-chave="${b.dataset.limpar}"]`);
        input.value = ''; input.dataset.apagar = '1'; form.requestSubmit();
      });
      form.querySelector('[data-testar]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget; b.disabled = true; resultado(secao, true, 'Testando…');
        try { const r = await api(`/api/admin/config/testar/${secao}`, { method: 'POST' }); resultado(secao, r.ok, (r.ok ? '✔ ' : '✖ ') + r.msg); }
        catch (err) { resultado(secao, false, err.message); }
        b.disabled = false;
      });
    });

    async function carregarUsuarios() {
      const lista = await api('/api/admin/usuarios');
      $('#lista-usuarios').innerHTML = lista.map((u) => `<form class="linha-campos" data-usuario="${u.id}" style="--cols:4;align-items:end;border-top:1px solid var(--linha);padding-top:.8rem">
          <div class="campo"><strong>${esc(u.nome)}</strong> <span class="suave">· ${u.papel === 'socio' ? 'Sócio' : 'Revenda'}</span>
            <div class="ajuda">Usuário <code>${esc(u.usuario)}</code> · ${u.senha_definida_em ? `senha definida em ${new Date(u.senha_definida_em).toLocaleString('pt-BR')}` : u.papel === 'socio' ? 'usa a senha antiga do painel' : '<b>sem senha (não consegue entrar)</b>'}</div></div>
          <div class="campo"><input name="senha" type="password" autocomplete="new-password" placeholder="Nova senha (10+, letras e números)"></div>
          <div class="campo"><label class="toggle"><input type="checkbox" name="ativo" ${u.ativo ? 'checked' : ''} ${u.id === d.usuario.id ? 'disabled' : ''}> Acesso ativo</label></div>
          <div class="campo"><button class="btn pequeno"><span>Salvar</span></button> <span class="resultado-cfg"></span></div>
        </form>`).join('') + `<form id="novo-usuario" class="linha-campos" style="--cols:5;align-items:end;border-top:1px solid var(--linha);padding-top:.8rem">
          <div class="campo"><label for="nu-nome">Novo acesso — nome</label><input id="nu-nome" required></div>
          <div class="campo"><label for="nu-usuario">Usuário</label><input id="nu-usuario" autocapitalize="none" spellcheck="false" placeholder="ex.: maria" required></div>
          <div class="campo"><label for="nu-papel">Tipo</label><select id="nu-papel"><option value="vendedora">Revenda</option><option value="socio">Sócio</option></select></div>
          <div class="campo"><label for="nu-senha">Senha</label><input id="nu-senha" type="password" autocomplete="new-password" placeholder="10+, letras e números" required></div>
          <div class="campo"><button class="btn pequeno"><span>Criar acesso</span></button> <span class="resultado-cfg"></span></div>
        </form>`;
      $('#novo-usuario').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target, res = f.querySelector('.resultado-cfg');
        try {
          await api('/api/admin/usuarios', { method: 'POST', body: { nome: $('#nu-nome').value, usuario: $('#nu-usuario').value.trim(), papel: $('#nu-papel').value, senha: $('#nu-senha').value } });
          toast('Acesso criado.'); carregarUsuarios();
        } catch (err) { res.className = 'resultado-cfg erro'; res.textContent = err.message; }
      };
      $('#lista-usuarios').querySelectorAll('form[data-usuario]').forEach((f) => f.onsubmit = async (e) => {
        e.preventDefault();
        const corpo = { ativo: f.ativo.checked };
        if (f.senha.value) corpo.senha = f.senha.value;
        const res = f.querySelector('.resultado-cfg');
        try { await api('/api/admin/usuarios/' + f.dataset.usuario, { method: 'PUT', body: corpo }); toast('Usuário salvo.'); carregarUsuarios(); }
        catch (err) { res.className = 'resultado-cfg erro'; res.textContent = err.message; }
      });
    }
    carregarUsuarios().catch((e) => toast(e.message));

    $('#sec-seguranca').onsubmit = async (e) => {
      e.preventDefault();
      if ($('#s-nova').value !== $('#s-conf').value) return resultado('seguranca', false, 'As senhas novas não são iguais.');
      try {
        await api('/api/admin/senha', { method: 'POST', body: { atual: $('#s-atual').value, nova: $('#s-nova').value } });
        e.target.reset(); resultado('seguranca', true, '✔ Senha trocada! Use a nova no próximo login.');
      } catch (err) { resultado('seguranca', false, err.message); }
    };
  }

  // ---------- Integrações ----------
  async function integracoes() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Verificando integrações…</p>';
    const i = await api('/api/admin/integracoes');
    const item = (ok, titulo, detalhe) => `<div style="display:flex;gap:.8rem;padding:.8rem 0;border-bottom:1px solid var(--linha)"><span style="font-size:1.1rem">${ok ? '✅' : '⚪'}</span><div><strong>${titulo}</strong><div class="suave" style="font-size:.88rem">${detalhe}</div></div></div>`;
    const kb = (b) => `${(b / 1024).toFixed(0)} KB`;
    c.innerHTML = `<div class="cabecalho"><h1>Integrações</h1><button class="btn pequeno" id="ir-config"><span>⚙️ Abrir Configurações</span></button></div>
      <p class="ajuda" style="margin-top:-.8rem">Aqui você vê o que está funcionando. Para preencher chaves e dados, use <b>Configurações</b>.</p>
      ${avisoHash.get('ml') === 'ok' ? '<div class="aviso ok">Mercado Livre conectado!</div>' : avisoHash.get('ml') === 'erro' ? '<div class="aviso erro">Não foi possível conectar o Mercado Livre. Tente de novo.</div>' : ''}
      ${avisoHash.get('tiktok') === 'ok' ? '<div class="aviso ok">TikTok Shop conectado!</div>' : avisoHash.get('tiktok') === 'erro' ? '<div class="aviso erro">Não foi possível conectar o TikTok Shop. Confira as chaves e a URL de redirecionamento do app, e tente de novo.</div>' : ''}
      <div class="caixa"><h3>Situação</h3>
        ${item(true, 'Identificação da loja', `${esc(i.loja.nome)} · ${esc(i.loja.cidade)} (altere em LOJA_NOME / LOJA_CIDADE)`)}
        ${item(i.mercado_pago, 'Mercado Pago', i.mercado_pago ? `Ativo · desconto no Pix: ${i.pix_desconto}% · webhook ${i.webhook_mp ? 'com assinatura ✔' : 'sem assinatura (preencha MP_WEBHOOK_SECRET)'}` : 'Preencha MP_ACCESS_TOKEN.')}
        ${item(i.melhor_envio, 'Melhor Envio: cálculo de frete', i.melhor_envio ? (i.sandbox_me ? 'Ativo (modo TESTE/sandbox)' : 'Ativo') : 'Preencha MELHOR_ENVIO_TOKEN e CEP_ORIGEM.')}
        ${item(i.etiqueta, 'Melhor Envio: etiquetas', i.etiqueta ? 'Ativo: gere etiquetas dentro do pedido.' : 'Preencha os dados REMETENTE_* (endereço e CPF/CNPJ de quem envia — só vão na etiqueta, não aparecem no site).')}
        ${item(i.email, 'E-mails automáticos', i.email ? `Ativo · avisos da loja vão para ${esc(i.email_admin)}` : 'Preencha RESEND_API_KEY (ou BREVO_API_KEY) e EMAIL_REMETENTE.')}
        ${item(i.celular, 'Aviso no celular de pedido pago', i.celular ? [i.telegram && 'Telegram', i.whatsapp_callmebot && 'WhatsApp (CallMeBot)'].filter(Boolean).join(' + ') : 'Preencha TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID ou CALLMEBOT_TELEFONE/CALLMEBOT_APIKEY.')}
        ${item(i.analytics.ga || i.analytics.pixel, 'Medição de visitas', [i.analytics.ga && 'Google Analytics', i.analytics.pixel && 'Meta Pixel'].filter(Boolean).join(' + ') || 'Opcional: preencha GA_ID e/ou META_PIXEL_ID.')}
        ${item(i.google, 'Login de clientes com Google', i.google ? 'Ativo: clientes entram em /conta e acompanham pedidos e rastreio.' : `Preencha GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET. URI de redirecionamento: <code>${esc(i.google_redirect)}</code>`)}
        ${item(true, 'Banco de dados', esc(i.banco))}
        ${item(true, 'Pedidos não pagos', `Cancelados automaticamente após ${i.expira_horas}h, devolvendo o estoque.`)}
        <div class="acoes-gaveta"><button class="btn contorno pequeno" id="testar"><span>Enviar aviso de teste</span></button></div>
      </div>

      <div class="caixa"><h3>Mercado Livre — estoque sincronizado</h3>
        ${!i.ml.configurado ? `<p class="suave">1. Crie um app em <a href="https://developers.mercadolivre.com.br/devcenter" target="_blank">developers.mercadolivre.com.br</a><br>2. Em "URI de redirect" use: <code>${esc(i.ml.redirect)}</code><br>3. Em "Notificações" use: <code>${esc(i.ml.webhook)}</code> e marque o tópico <b>orders_v2</b><br>4. Preencha App ID e Chave secreta em ⚙️ Configurações → Mercado Livre (vale na hora).</p>`
          : i.ml.conectado ? `<p>Importe seus anúncios como produtos da loja (já ficam vinculados e com o estoque sincronizado) ou vincule um produto existente ao anúncio (MLB…) na ficha dele. Um mesmo produto pode ter anúncios das duas contas — o estoque vai para os dois.</p>
            ${(i.ml.contas || []).map((c) => `<div style="display:flex;gap:.6rem;align-items:center;padding:.5rem 0;border-bottom:1px solid var(--linha)">
              <span style="font-size:1.1rem">${c.principal ? '⭐' : '🟡'}</span>
              <div style="flex:1;min-width:0"><strong>${esc(c.apelido || `Conta ${c.id}`)}</strong>${c.principal ? ' <span class="suave">(principal)</span>' : ''}<div class="suave" style="font-size:.85rem">ID ${esc(String(c.id))}${c.expira ? ` · token válido até ${new Date(c.expira).toLocaleString('pt-BR')}` : ''}${c.erro ? ` · <span class="vermelho">${esc(c.erro)}</span>` : ''}</div></div>
              ${c.principal ? '' : `<button type="button" class="btn pequeno contorno" data-ml-principal="${esc(String(c.id))}">tornar principal</button>`}
              <button type="button" class="link-btn" data-ml-sair="${esc(String(c.id))}">desconectar</button>
            </div>`).join('')}
            <div class="acoes-gaveta"><button class="btn pequeno" id="ml-importar"><span>📥 Importar anúncios</span></button><button class="btn pequeno contorno" id="ml-sync"><span>Enviar estoque agora</span></button><a class="btn pequeno contorno" href="/api/admin/ml/conectar"><span>Conectar outra conta</span></a></div>`
          : '<a class="btn pequeno" href="/api/admin/ml/conectar"><span>Conectar conta do Mercado Livre</span></a>'}
      </div>

      <div class="caixa"><h3>TikTok Shop — importar e publicar produtos</h3>
        ${!i.tiktok.configurado ? `<p class="suave">1. No <a href="https://partner.tiktokshop.com" target="_blank">Partner Center</a>, abra seu app (App &amp; Service)<br>2. Na configuração do app, a URL de redirecionamento (Redirect URL) precisa ser: <code>${esc(i.tiktok.redirect)}</code><br>3. Preencha App Key, App Secret e Service ID em ⚙️ Configurações → TikTok Shop (vale na hora).<br>4. Volte aqui e conecte a loja.</p>`
          : i.tiktok.conectado ? `<p>Importe os produtos do TikTok Shop como produtos da loja (com o desconto de importação), publique os produtos da loja no TikTok (preço do site + ${esc(String(i.tiktok.acrescimo_publicacao ?? 18))}% de acréscimo, estoque fixo de ${esc(String(i.tiktok.estoque_publicacao ?? 5))}) ou sincronize preço, estoque e status dos já vinculados.</p>
            <div style="display:flex;gap:.6rem;align-items:center;padding:.5rem 0;border-bottom:1px solid var(--linha)">
              <span style="font-size:1.1rem">🎵</span>
              <div style="flex:1;min-width:0"><strong>${esc(i.tiktok.situacao?.loja?.nome || i.tiktok.situacao?.vendedor || 'Loja conectada')}</strong><div class="suave" style="font-size:.85rem">${i.tiktok.situacao?.loja ? `ID ${esc(i.tiktok.situacao.loja.id)} · ${esc(i.tiktok.situacao.loja.regiao)} · ` : ''}token válido até ${i.tiktok.situacao?.expira ? new Date(i.tiktok.situacao.expira).toLocaleString('pt-BR') : '—'} (renova sozinho)</div></div>
              <button type="button" class="link-btn" id="tiktok-sair">desconectar</button>
            </div>
            <div class="acoes-gaveta"><button class="btn pequeno" id="tiktok-importar"><span>📥 Importar produtos</span></button><button class="btn pequeno" id="tiktok-publicar"><span>📤 Publicar produtos</span></button><button class="btn pequeno contorno" id="tiktok-sincronizar"><span>🔄 Sincronizar vinculados</span></button><a class="btn pequeno contorno" href="/api/admin/tiktok/conectar"><span>Reconectar loja</span></a></div>`
          : '<a class="btn pequeno" href="/api/admin/tiktok/conectar"><span>Conectar loja do TikTok Shop</span></a>'}
      </div>
      <div class="caixa"><h3>Backup</h3>
        <p class="suave" style="margin-top:0">Cópia automática do banco de dados todo dia (guarda ${esc(String(i.backups.length))} arquivo(s)). Último: ${i.ultimo_backup ? new Date(i.ultimo_backup).toLocaleString('pt-BR') : 'ainda não feito'}. Baixe de vez em quando para o seu computador.</p>
        ${i.backups.slice(0, 7).map((b) => `<div><a href="/api/admin/backup/${encodeURIComponent(b.arquivo)}">${esc(b.arquivo)}</a> <span class="suave">(${kb(b.tamanho)})</span></div>`).join('')}
        <div class="acoes-gaveta"><button class="btn contorno pequeno" id="backup-agora"><span>Fazer backup agora</span></button></div>
      </div>`;
    $('#ir-config').onclick = () => irPara('configuracoes');
    $('#testar').onclick = async () => { try { const r = await api('/api/admin/testar-avisos', { method: 'POST' }); toast(Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(' · ')); } catch (e) { toast(e.message); } };
    $('#backup-agora').onclick = async () => { try { await api('/api/admin/backup', { method: 'POST' }); toast('Backup feito.'); integracoes(); } catch (e) { toast(e.message); } };
    $('#ml-sync')?.addEventListener('click', async () => { try { const r = await api('/api/admin/ml/sincronizar', { method: 'POST' }); toast(`${r.enviados} anúncio(s) atualizado(s)${r.erros.length ? ` · ${r.erros.length} erro(s): ${r.erros[0]}` : ''}`); } catch (e) { toast(e.message); } });
    document.querySelectorAll('[data-ml-sair]').forEach((b) => b.addEventListener('click', async () => { if (confirm('Desconectar esta conta do Mercado Livre? Os produtos vinculados a ela deixam de sincronizar o estoque.')) { await api('/api/admin/ml/desconectar', { method: 'POST', body: { user_id: b.dataset.mlSair } }); integracoes(); } }));
    document.querySelectorAll('[data-ml-principal]').forEach((b) => b.addEventListener('click', async () => { await api('/api/admin/ml/principal', { method: 'POST', body: { user_id: b.dataset.mlPrincipal } }); integracoes(); }));
    $('#ml-importar')?.addEventListener('click', importarDoML);
    $('#tiktok-importar')?.addEventListener('click', importarDoTikTok);
  $('#tiktok-publicar')?.addEventListener('click', publicarNoTikTok);
    $('#tiktok-sincronizar')?.addEventListener('click', sincronizarTikTok);
    $('#tiktok-sair')?.addEventListener('click', async () => { if (confirm('Desconectar a loja do TikTok Shop? Os vínculos dos produtos ficam guardados.')) { await api('/api/admin/tiktok/desconectar', { method: 'POST' }); integracoes(); } });
  }

  // Importação de anúncios do Mercado Livre → produtos (com seletor de conta)
  async function importarDoML() {
    let contas = [];
    try { const i = await api('/api/admin/integracoes'); contas = i.ml.contas || []; } catch { contas = []; }
    let contaSel = String((contas.find((c) => c.principal) || contas[0] || {}).id || '');
    const seletor = () => contas.length > 1 ? `<label class="suave" style="display:block;margin-bottom:.6rem">Conta do Mercado Livre: <select id="ml-conta">${contas.map((c) => `<option value="${esc(String(c.id))}" ${String(c.id) === contaSel ? 'selected' : ''}>${esc(c.apelido || `Conta ${c.id}`)}${c.principal ? ' (principal)' : ''}</option>`).join('')}</select></label>` : '';
    const trocarConta = () => { contaSel = $('#ml-conta').value; carregar(); };
    const carregar = async () => {
    abrirGaveta(`<span class="etiqueta">Mercado Livre</span><h2>Importar anúncios</h2>${seletor()}<p class="carregando">Buscando seus anúncios no Mercado Livre…</p>`);
    $('#ml-conta')?.addEventListener('change', trocarConta);
    let lista;
    try { lista = await api('/api/admin/ml/anuncios' + (contaSel ? `?conta=${encodeURIComponent(contaSel)}` : '')); }
    catch (e) { $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">Mercado Livre</span><h2>Importar anúncios</h2>${seletor()}<div class="aviso erro">${esc(e.message)}</div>`; $('#ml-conta')?.addEventListener('change', trocarConta); return; }
    // Anúncios que só mudam de cor (mesmo título, cor no final) viram 1 linha só — importam juntos como 1 produto com variação de cor
    const porGrupo = new Map();
    for (const a of lista) { if (!porGrupo.has(a.grupo)) porGrupo.set(a.grupo, []); porGrupo.get(a.grupo).push(a); }
    const grupos = [...porGrupo.values()];
    const pendentes = grupos.filter((g) => g.some((a) => !a.importado));
    const linha = (g) => {
      const base = g[0], pend = g.filter((a) => !a.importado), todoImportado = !pend.length;
      const cores = g.map((a) => a.cor).filter(Boolean);
      const titulo = g.length > 1 ? base.titulo.replace(new RegExp(`\\s+${base.cor}$`, 'i'), '') : base.titulo;
      const quantidade = g.reduce((s, a) => s + a.quantidade, 0);
      return `<label style="display:flex;gap:.8rem;align-items:center;padding:.6rem 0;border-bottom:1px solid var(--linha);${todoImportado ? 'opacity:.55' : 'cursor:pointer'}">
        <input type="checkbox" class="ml-sel" data-ids="${esc(pend.map((a) => a.id).join(','))}" ${todoImportado ? 'disabled' : 'checked'}>
        ${base.miniatura ? `<img src="${esc(base.miniatura)}" alt="" style="width:48px;height:48px;object-fit:cover;border-radius:8px;background:#222">` : '<div class="placeholder" style="width:48px;height:48px">3D</div>'}
        <div style="flex:1;min-width:0"><div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(titulo)}</div>
          <div class="suave" style="font-size:.85rem">${brl(base.preco_cents)} no ML → <strong>${brl(base.preco_site_cents ?? base.preco_cents)} no site</strong> · ${quantidade} em estoque${base.variacoes ? ` · ${base.variacoes} variação(ões)` : ''} · ${base.status === 'active' ? 'ativo' : 'pausado'}${base.vendidos ? ` · ${base.vendidos} vendido(s)` : ''}
          ${cores.length > 1 ? ` · <strong>une ${cores.length} cores em 1 produto:</strong> ${esc(cores.join(', '))}` : ''}
          ${todoImportado ? ' · <strong>já importado</strong>' : pend.length < g.length ? ` · ${g.length - pend.length} cor(es) já importada(s)` : ''}${g.some((a) => a.existe_no_site) ? ' · <strong>produto já existe no site — vai só vincular</strong>' : ''} · <a href="${esc(base.link)}" target="_blank" rel="noopener">ver</a></div></div></label>`;
    };
    $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">Mercado Livre</span><h2>Importar anúncios</h2>${seletor()}
      ${grupos.length ? `<p class="suave" style="margin-top:0">${lista.length} anúncio(s) encontrado(s) em ${grupos.length} produto(s) (anúncios que só mudam de cor entram juntos, como 1 produto com variação de cor), ${pendentes.length} ainda não importado(s). Vêm título, preço do site (preço do ML com o desconto de importação, arredondado para ,90 — ajuste em Configurações → Mercado Livre), descrição, fotos, estoque, peso e medidas; o produto já fica vinculado ao(s) anúncio(s). Produtos que já existem no site são só vinculados, sem duplicar. Depois você pode editar tudo na ficha do produto.</p>
        <label style="display:flex;gap:.5rem;align-items:center;margin-bottom:.4rem"><input type="checkbox" id="ml-todos" ${pendentes.length ? 'checked' : 'disabled'}> Selecionar todos os pendentes</label>
        <div id="ml-lista">${grupos.map(linha).join('')}</div>
        <div class="acoes-gaveta" style="margin-top:1rem"><button class="btn" id="ml-importar-ok" ${pendentes.length ? '' : 'disabled'}><span>Importar selecionados</span></button><span class="suave" id="ml-progresso"></span></div>`
        : '<div class="aviso">Nenhum anúncio ativo ou pausado encontrado nesta conta.</div>'}`;
    $('#ml-conta')?.addEventListener('change', trocarConta);
    const marcados = () => [...document.querySelectorAll('.ml-sel:checked')].map((c) => c.dataset.ids.split(',').filter(Boolean));
    $('#ml-todos')?.addEventListener('change', (e) => document.querySelectorAll('.ml-sel:not(:disabled)').forEach((c) => { c.checked = e.target.checked; }));
    $('#ml-importar-ok')?.addEventListener('click', async () => {
      const grupos = marcados(); // cada item é a lista de ids (1 ou mais cores) de um produto
      if (!grupos.length) return toast('Marque pelo menos um anúncio.');
      const b = $('#ml-importar-ok'); b.disabled = true;
      const prog = $('#ml-progresso');
      const resultado = { importados: [], vinculados: [], pulados: [], erros: [] };
      // Em lotes de 3 produtos: as fotos são baixadas no servidor e cada um leva alguns segundos.
      // Um grupo (cores do mesmo produto) sempre vai inteiro no mesmo lote, pra não separar a mesclagem.
      for (let i = 0; i < grupos.length; i += 3) {
        prog.textContent = `Importando ${Math.min(i + 3, grupos.length)} de ${grupos.length}…`;
        try {
          const ids = grupos.slice(i, i + 3).flat();
          const r = await api('/api/admin/ml/importar', { method: 'POST', body: { ids, conta: contaSel } });
          resultado.importados.push(...r.importados); resultado.vinculados.push(...(r.vinculados || [])); resultado.pulados.push(...r.pulados); resultado.erros.push(...r.erros);
        } catch (e) { resultado.erros.push(e.message); }
      }
      prog.textContent = '';
      const semFoto = resultado.importados.filter((x) => !x.fotos).length;
      $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">Mercado Livre</span><h2>Importação concluída</h2>
        <div class="aviso ok">${resultado.importados.length} produto(s) criado(s)${resultado.vinculados.length ? ` · ${resultado.vinculados.length} vinculado(s) a produto(s) existente(s)` : ''}${resultado.pulados.length ? ` · ${resultado.pulados.length} já existia(m)` : ''}${semFoto ? ` · ${semFoto} sem foto (não foi possível baixar)` : ''}.</div>
        ${resultado.erros.length ? `<div class="aviso erro"><strong>${resultado.erros.length} erro(s):</strong><br>${resultado.erros.map(esc).join('<br>')}</div>` : ''}
        <ul style="padding-left:1.2rem">${resultado.importados.map((x) => `<li>${esc(x.nome)} <span class="suave">(${x.fotos} foto(s)${x.cores_unidas ? `, ${x.cores_unidas} cores unidas` : ''})</span></li>`).join('')}${resultado.vinculados.map((x) => `<li>${esc(x.nome)} <span class="suave">(só vinculado — já existia)</span></li>`).join('')}</ul>
        <p class="ajuda">Confira preço, prazo de produção e cores na ficha de cada produto. Anúncios pausados entraram como produtos inativos.</p>
        <div class="acoes-gaveta"><button class="btn" id="ml-ver-produtos"><span>Ver produtos</span></button></div>`;
      $('#ml-ver-produtos').onclick = () => { fecharGaveta(); irPara('produtos'); };
    });
    };
    await carregar();
  }

  // Importação de produtos do TikTok Shop → produtos da loja
  async function importarDoTikTok() {
    abrirGaveta('<span class="etiqueta">TikTok Shop</span><h2>Importar produtos</h2><p class="carregando">Buscando seus produtos no TikTok Shop…</p>');
    let lista;
    try { lista = await api('/api/admin/tiktok/produtos'); }
    catch (e) { $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Importar produtos</h2><div class="aviso erro">${esc(e.message)}</div>`; return; }
    const pendentes = lista.filter((a) => !a.importado);
    const linha = (a) => `<label style="display:flex;gap:.8rem;align-items:center;padding:.6rem 0;border-bottom:1px solid var(--linha);${a.importado ? 'opacity:.55' : 'cursor:pointer'}">
        <input type="checkbox" class="tt-sel" data-id="${esc(a.id)}" ${a.importado ? 'disabled' : 'checked'}>
        ${a.miniatura ? `<img src="${esc(a.miniatura)}" alt="" style="width:48px;height:48px;object-fit:cover;border-radius:8px;background:#222">` : '<div class="placeholder" style="width:48px;height:48px">3D</div>'}
        <div style="flex:1;min-width:0"><div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.titulo)}</div>
          <div class="suave" style="font-size:.85rem">${brl(a.preco_cents)} no TikTok → <strong>${brl(a.preco_site_cents ?? a.preco_cents)} no site</strong> · ${a.quantidade} em estoque${a.variacoes > 1 ? ` · ${a.variacoes} variação(ões)` : ''} · ${esc(a.status)}
          ${a.importado ? ' · <strong>já importado</strong>' : a.existe_no_site ? ' · <strong>produto já existe no site — vai só vincular</strong>' : ''}</div></div></label>`;
    $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Importar produtos</h2>
      ${lista.length ? `<p class="suave" style="margin-top:0">${lista.length} produto(s) encontrado(s), ${pendentes.length} ainda não importado(s). Vêm título (sem hashtags), preço do site (preço do TikTok com o desconto de importação, arredondado para ,90 — ajuste em Configurações → TikTok Shop), descrição, fotos, cores e medidas do pacote; o produto entra sob demanda, com prazo de 2 dias e já vinculado ao código do TikTok. Produtos que já existem no site são só vinculados, sem duplicar. Depois você pode editar tudo na ficha do produto.</p>
        <label style="display:flex;gap:.5rem;align-items:center;margin-bottom:.4rem"><input type="checkbox" id="tt-todos" ${pendentes.length ? 'checked' : 'disabled'}> Selecionar todos os pendentes</label>
        <div id="tt-lista">${lista.map(linha).join('')}</div>
        <div class="acoes-gaveta" style="margin-top:1rem"><button class="btn" id="tt-importar-ok" ${pendentes.length ? '' : 'disabled'}><span>Importar selecionados</span></button><span class="suave" id="tt-progresso"></span></div>`
        : '<div class="aviso">Nenhum produto encontrado nesta loja.</div>'}`;
    $('#tt-todos')?.addEventListener('change', (e) => document.querySelectorAll('.tt-sel:not(:disabled)').forEach((c) => { c.checked = e.target.checked; }));
    $('#tt-importar-ok')?.addEventListener('click', async () => {
      const ids = [...document.querySelectorAll('.tt-sel:checked')].map((c) => c.dataset.id);
      if (!ids.length) return toast('Marque pelo menos um produto.');
      const b = $('#tt-importar-ok'); b.disabled = true;
      const prog = $('#tt-progresso');
      const resultado = { importados: [], vinculados: [], pulados: [], erros: [] };
      // Em lotes de 3 produtos: as fotos são baixadas no servidor e cada um leva alguns segundos.
      for (let i = 0; i < ids.length; i += 3) {
        prog.textContent = `Importando ${Math.min(i + 3, ids.length)} de ${ids.length}…`;
        try {
          const r = await api('/api/admin/tiktok/importar', { method: 'POST', body: { ids: ids.slice(i, i + 3) } });
          resultado.importados.push(...r.importados); resultado.vinculados.push(...(r.vinculados || [])); resultado.pulados.push(...r.pulados); resultado.erros.push(...r.erros);
        } catch (e) { resultado.erros.push(e.message); }
      }
      prog.textContent = '';
      const semFoto = resultado.importados.filter((x) => !x.fotos).length;
      $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Importação concluída</h2>
        <div class="aviso ok">${resultado.importados.length} produto(s) criado(s)${resultado.vinculados.length ? ` · ${resultado.vinculados.length} vinculado(s) a produto(s) existente(s)` : ''}${resultado.pulados.length ? ` · ${resultado.pulados.length} já existia(m)` : ''}${semFoto ? ` · ${semFoto} sem foto (não foi possível baixar)` : ''}.</div>
        ${resultado.erros.length ? `<div class="aviso erro"><strong>${resultado.erros.length} erro(s):</strong><br>${resultado.erros.map(esc).join('<br>')}</div>` : ''}
        <ul style="padding-left:1.2rem">${resultado.importados.map((x) => `<li>${esc(x.nome)} <span class="suave">(${x.fotos} foto(s))</span></li>`).join('')}${resultado.vinculados.map((x) => `<li>${esc(x.nome)} <span class="suave">(só vinculado — já existia)</span></li>`).join('')}</ul>
        <p class="ajuda">Confira preço, categoria e cores na ficha de cada produto. Produtos desativados no TikTok entraram como inativos.</p>
        <div class="acoes-gaveta"><button class="btn" id="tt-ver-produtos"><span>Ver produtos</span></button></div>`;
      $('#tt-ver-produtos').onclick = () => { fecharGaveta(); irPara('produtos'); };
    });
  }

  // Publicação de produtos da loja → TikTok Shop (em lote, espelhando a importação)
  async function publicarNoTikTok() {
    abrirGaveta('<span class="etiqueta">TikTok Shop</span><h2>Publicar produtos</h2><p class="carregando">Buscando produtos da loja sem vínculo…</p>');
    let dados;
    try { dados = await api('/api/admin/tiktok/publicaveis'); }
    catch (e) { $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Publicar produtos</h2><div class="aviso erro">${esc(e.message)}</div>`; return; }
    const lista = dados.sem_vinculo || [];
    const publicaveis = lista.filter((a) => a.ativo && a.tem_foto);
    const linha = (a) => `<label style="display:flex;gap:.8rem;align-items:center;padding:.6rem 0;border-bottom:1px solid var(--linha);${a.ativo && a.tem_foto ? 'cursor:pointer' : 'opacity:.55'}">
        <input type="checkbox" class="tt-pub" data-id="${a.id}" ${a.ativo && a.tem_foto ? 'checked' : 'disabled'}>
        ${a.miniatura ? `<img src="${esc(a.miniatura)}" alt="" style="width:48px;height:48px;object-fit:cover;border-radius:8px;background:#222">` : '<div class="placeholder" style="width:48px;height:48px">3D</div>'}
        <div style="flex:1;min-width:0"><div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.nome)}</div>
          <div class="suave" style="font-size:.85rem">${brl(a.preco_cents)} no site → <strong>${brl(a.preco_tiktok_cents)} no TikTok</strong> · ${esc(a.categoria || 'sem categoria')}${!a.ativo ? ' · <strong>inativo no site</strong>' : ''}${!a.tem_foto ? ' · <strong>sem foto</strong>' : ''}</div></div></label>`;
    $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Publicar produtos</h2>
      ${lista.length ? `<p class="suave" style="margin-top:0">${lista.length} produto(s) da loja ainda sem vínculo com o TikTok (${dados.vinculados.length} já vinculado(s)). Vão título, descrição, fotos (até 9), cores/variações, peso e medidas da ficha; preço do site com o acréscimo de publicação (${esc(String(dados.acrescimo_pct))}%, arredondado para ,90) e estoque fixo de ${esc(String(dados.estoque))} — ajuste em Configurações → TikTok Shop. O anúncio entra em auditoria do TikTok e o código fica vinculado na ficha.</p>
        <label style="display:flex;gap:.5rem;align-items:center;margin-bottom:.4rem"><input type="checkbox" id="tt-pub-todos" ${publicaveis.length ? 'checked' : 'disabled'}> Selecionar todos os publicáveis</label>
        <div id="tt-pub-lista">${lista.map(linha).join('')}</div>
        <div class="acoes-gaveta" style="margin-top:1rem"><button class="btn" id="tt-publicar-ok" ${publicaveis.length ? '' : 'disabled'}><span>Publicar selecionados</span></button><span class="suave" id="tt-pub-progresso"></span></div>`
        : '<div class="aviso ok">Todos os produtos da loja já estão vinculados ao TikTok Shop.</div>'}`;
    $('#tt-pub-todos')?.addEventListener('change', (e) => document.querySelectorAll('.tt-pub:not(:disabled)').forEach((c) => { c.checked = e.target.checked; }));
    $('#tt-publicar-ok')?.addEventListener('click', async () => {
      const ids = [...document.querySelectorAll('.tt-pub:checked')].map((c) => Number(c.dataset.id));
      if (!ids.length) return toast('Marque pelo menos um produto.');
      if (!confirm(`Publicar ${ids.length} produto(s) no TikTok Shop? Eles entram em auditoria do TikTok.`)) return;
      const b = $('#tt-publicar-ok'); b.disabled = true;
      const prog = $('#tt-pub-progresso');
      const resultado = { publicados: [], pulados: [], erros: [] };
      // Em lotes de 3 produtos: as fotos sobem para o TikTok e cada um leva alguns segundos.
      for (let i = 0; i < ids.length; i += 3) {
        prog.textContent = `Publicando ${Math.min(i + 3, ids.length)} de ${ids.length}…`;
        try {
          const r = await api('/api/admin/tiktok/publicar', { method: 'POST', body: { ids: ids.slice(i, i + 3) } });
          resultado.publicados.push(...r.publicados); resultado.pulados.push(...(r.pulados || [])); resultado.erros.push(...r.erros);
        } catch (e) { resultado.erros.push(e.message); }
      }
      prog.textContent = '';
      $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Publicação concluída</h2>
        <div class="aviso ok">${resultado.publicados.length} produto(s) publicado(s) (em auditoria do TikTok)${resultado.pulados.length ? ` · ${resultado.pulados.length} pulado(s)` : ''}.</div>
        ${resultado.erros.length ? `<div class="aviso erro"><strong>${resultado.erros.length} erro(s):</strong><br>${resultado.erros.map(esc).join('<br>')}</div>` : ''}
        <ul style="padding-left:1.2rem">${resultado.publicados.map((x) => `<li>${esc(x.nome)} <span class="suave">(${x.fotos} foto(s) · ${esc(x.status)})</span></li>`).join('')}</ul>
        <p class="ajuda">Confira os anúncios no Seller Center quando a auditoria aprovar. Para atualizar preço, estoque e status depois, use "Sincronizar vinculados".</p>
        <div class="acoes-gaveta"><button class="btn" id="tt-pub-ver"><span>Ver produtos</span></button></div>`;
      $('#tt-pub-ver').onclick = () => { fecharGaveta(); irPara('produtos'); };
    });
  }

  // Sincronização manual de preço/estoque/status de todos os vinculados
  async function sincronizarTikTok() {
    abrirGaveta('<span class="etiqueta">TikTok Shop</span><h2>Sincronizar vinculados</h2><p class="carregando">Buscando produtos vinculados…</p>');
    let dados;
    try { dados = await api('/api/admin/tiktok/publicaveis'); }
    catch (e) { $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Sincronizar vinculados</h2><div class="aviso erro">${esc(e.message)}</div>`; return; }
    const ids = (dados.vinculados || []).map((a) => a.id);
    if (!ids.length) {
      $('#gaveta-conteudo').innerHTML = '<span class="etiqueta">TikTok Shop</span><h2>Sincronizar vinculados</h2><div class="aviso">Nenhum produto vinculado ao TikTok ainda.</div>';
      return;
    }
    const resultado = { sincronizados: [], pulados: [], erros: [] };
    for (let i = 0; i < ids.length; i += 3) {
      $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Sincronizar vinculados</h2><p class="carregando">Sincronizando ${Math.min(i + 3, ids.length)} de ${ids.length}…</p>`;
      try {
        const r = await api('/api/admin/tiktok/sincronizar', { method: 'POST', body: { ids: ids.slice(i, i + 3) } });
        resultado.sincronizados.push(...r.sincronizados); resultado.pulados.push(...(r.pulados || [])); resultado.erros.push(...r.erros);
      } catch (e) { resultado.erros.push(e.message); }
    }
    $('#gaveta-conteudo').innerHTML = `<span class="etiqueta">TikTok Shop</span><h2>Sincronização concluída</h2>
      <div class="aviso ok">${resultado.sincronizados.length} produto(s) sincronizado(s) (preço com acréscimo, estoque renovado, status conforme a ficha).</div>
      ${resultado.erros.length ? `<div class="aviso erro"><strong>${resultado.erros.length} erro(s):</strong><br>${resultado.erros.map(esc).join('<br>')}</div>` : ''}
      <ul style="padding-left:1.2rem">${resultado.sincronizados.map((x) => `<li>${esc(x.nome)} <span class="suave">(${esc(x.status)} · ${esc(x.acoes.join(', '))})</span></li>`).join('')}</ul>`;
  }
  
  iniciar().catch(() => telaLogin());
})();
