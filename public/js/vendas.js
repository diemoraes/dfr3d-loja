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
        <button data-aba="encomendas">📦 Encomendas <span class="badge" id="b-entregar" hidden></span></button>
        <button data-aba="producao">🗂️ Produção</button>
        <button data-aba="produtos">🏷️ Produtos</button>
        <button data-aba="ideias">💡 Ideias de Impressão</button>
        ${vendedora ? '<button data-aba="perfil">👤 Meu perfil</button>' : '<button data-aba="vendedoras">👤 Vendedoras</button>'}
        <button data-aba="senha">🔑 Senha</button>
        <div class="rodape-menu"><span class="suave" style="font-size:.85rem;padding:.4rem .9rem">Olá, ${esc(me.nome)}</span>${vendedora ? '' : '<a href="/admin">🛠️ Painel ↗</a>'}<a href="#" id="sair">🚪 Sair</a></div>
      </aside>
      <section class="conteudo" id="conteudo"></section></div>`;
    MenuRetratil.ligar();
    $('aside').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b) irPara(b.dataset.aba); };
    $('#sair').onclick = async (e) => { e.preventDefault(); await api('/api/admin/logout', { method: 'POST' }); LoginPainel.mostrar($('#app'), iniciar); };
    dicaInstalar();
    const pedida = location.hash.slice(1);
    contarAEntregar();
    const alvo = pedida === 'entregar' ? 'encomendas' : pedida; // o link antigo #entregar continua valendo
    irPara(['pdv', 'senha', 'encomendas', 'produtos', 'ideias', 'producao'].includes(alvo) || (['revenda', 'perfil'].includes(alvo) && vendedora) || (alvo === 'vendedoras' && !vendedora) ? alvo : (vendedora ? 'encomendas' : 'pdv'));
  }

  // iPhone no Safari (ainda não instalado): ensina a "baixar como app"
  function dicaInstalar() {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const instalado = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    let dispensada = false;
    try { dispensada = localStorage.getItem('dfr-pdv-dica-app') === '1'; } catch {}
    if (!ios || instalado || dispensada || $('#dica-app')) return;
    const d = document.createElement('div');
    d.id = 'dica-app'; d.className = 'dica-app';
    d.innerHTML = `<div>📲 <b>Use o PDV como app:</b> toque em <b>Compartilhar</b> <span aria-hidden="true">⬆️</span> e depois em <b>Adicionar à Tela de Início</b>.</div>
      <button type="button" aria-label="Fechar dica">×</button>`;
    d.querySelector('button').onclick = () => { d.remove(); try { localStorage.setItem('dfr-pdv-dica-app', '1'); } catch {} };
    document.body.prepend(d);
  }

  /** Barra flutuante (celular): total da venda e atalho para finalizar. */
  function barraVenda(c, modo, alvo) {
    let b = c.querySelector('.barra-venda');
    if (!b) {
      b = document.createElement('button'); b.type = 'button'; b.className = 'barra-venda';
      b.onclick = () => {
        const f = c.querySelector(alvo);
        if (f.classList.contains('recolhido')) { carrinhoRecolhido = false; f.classList.remove('recolhido'); f.closest('.pdv')?.classList.remove('carrinho-fechado'); f.querySelector('.cab-carrinho')?.setAttribute('aria-expanded', 'true'); }
        f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      c.append(b);
      // Com o carrinho já na tela, a barra some (não cobre os botões de pagamento)
      if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => b.classList.toggle('carrinho-visivel', e.isIntersecting), { threshold: 0.15 }).observe(c.querySelector(alvo));
    }
    const n = carrinho[modo].reduce((s, i) => s + i.quantidade, 0);
    b.hidden = !n;
    b.innerHTML = `<span>🛒 ${n} ${n === 1 ? 'item' : 'itens'} · <b>${brl(subtotal(modo) - (modo === 'pdv' ? descontoCupom : 0))}</b></span><span>${modo === 'pdv' ? 'Ver carrinho' : 'Ver encomenda'} ›</span>`;
  }

  function irPara(nova) {
    aba = nova; history.replaceState(null, '', '#' + nova);
    document.querySelectorAll('aside [data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === (nova === 'revenda' ? 'encomendas' : nova)));
    ({ pdv, revenda, perfil, vendedoras, produtos, ideias, producao, senha, encomendas: entregar }[nova])().catch((e) => toast(e.message));
  }

  // ---------- Catálogo e escolha de opções (compartilhado entre PDV e revenda) ----------
  // No PDV a vendedora vende pelo preço da loja; o preço de revenda só vale na aba Encomendas (e no repasse do relatório)
  const usaRevenda = (modo) => modo === 'revenda';
  const precoDe = (p, modo, variacao) => {
    const v = p.variacoes.find((x) => x.nome === variacao);
    if (usaRevenda(modo)) return v ? v.preco_revenda_cents : p.preco_revenda_cents;
    return v ? v.preco_cents : p.preco_cents;
  };

  /** Valor de revenda (o que fica para a loja) do produto/opção; null = ainda não definido. */
  const repasseDe = (p, variacao) => { const v = p.variacoes.find((x) => x.nome === variacao); return (v ? v.preco_revenda_cents : p.preco_revenda_cents) ?? null; };

  function gradeHtml(lista, modo) {
    if (!lista.length) return `<div class="caixa vazio"><p class="suave">${modo === 'revenda' ? 'Nenhum produto com preço de revenda ainda. Peça para os sócios cadastrarem.' : 'Nenhum produto encontrado.'}</p></div>`;
    return lista.map((p) => {
      const esgotado = modo === 'pdv' && !p.disponivel;
      const preco = usaRevenda(modo)
        ? `<strong>${brl(p.preco_revenda_cents)}</strong><div class="suave" style="font-size:.78rem">loja ${brl(p.preco_original_cents)}</div>`
        : `<strong>${p.variacoes.length ? 'a partir de ' : ''}${brl(p.preco_cents)}</strong>${p.promo_pct ? ` <span class="suave" style="font-size:.78rem">-${p.promo_pct}%</span>` : ''}`;
      const rep = modo === 'pdv' && me.papel === 'vendedora' ? (p.preco_revenda_cents === null ? '<div class="suave" style="font-size:.78rem">sem valor de revenda</div>' : `<div class="suave" style="font-size:.78rem">loja ${brl(p.preco_revenda_cents)} · fica ${brl(p.preco_cents - p.preco_revenda_cents)}</div>`) : '';
      const estoque = modo === 'pdv' && !p.sob_demanda ? `<div class="suave" style="font-size:.78rem">${p.estoque > 0 ? `${p.estoque} em estoque` : '📦 Esgotado · vira encomenda'}</div>` : '';
      // O cartão não adiciona sozinho: "Detalhes" mostra tudo do produto e "Adicionar" manda para o carrinho
      return `<div class="card-pdv ${esgotado ? 'esgotado' : ''}">
        <div class="mini-foto" data-detalhes="${p.id}" style="cursor:pointer">${foto(p.imagens[0])}</div><div class="nome">${esc(p.nome)}</div>${preco}${rep}${estoque}
        <div class="acoes-card"><button type="button" class="btn pequeno contorno" data-detalhes="${p.id}" aria-label="Ver detalhes de ${esc(p.nome)}" title="Ver detalhes"><span aria-hidden="true">🔍</span></button>
          <button type="button" class="btn pequeno" data-produto="${p.id}" aria-label="Adicionar ${esc(p.nome)} ao carrinho" title="Adicionar"><span aria-hidden="true">＋</span></button></div></div>`;
    }).join('');
  }

  /** Tudo sobre o produto (fotos, preços por tamanho, cores, estoque por combinação, prazo…) e o botão de adicionar ao carrinho. */
  function detalhesProduto(p, modo, aoMudar) {
    if (!p) return;
    const vendedora = me.papel === 'vendedora' && modo === 'pdv', mostraRepasse = modo === 'pdv';
    const grade = p.estoque_grade || {}, porGrade = Object.keys(grade).length > 0;
    const tamanhos = p.variacoes.length ? p.variacoes.map((v) => v.nome) : [''], cores = p.cores.length ? p.cores : [''];
    const estoqueTam = (t) => (p.estoque === null ? 'sob demanda' : porGrade ? cores.reduce((n, c) => n + (Number(grade[`${t}|${c}`]) || 0), 0) : p.variacoes.length ? '—' : p.estoque);
    const precoLoja = (v) => (v ? v.preco_cents : p.preco_cents);
    const repasse = (v) => (v ? v.preco_revenda_cents : p.preco_revenda_cents);
    const fotos = p.imagens.length ? p.imagens : [''];
    abrirGaveta(`<span class="etiqueta">${esc(p.categoria || 'Produto')}</span><h2>${esc(p.nome)}</h2>
      <div class="detalhe-foto">${foto(fotos[0])}</div>
      ${fotos.length > 1 ? `<div class="detalhe-fotos">${fotos.map((f, i) => `<button type="button" data-foto="${esc(f)}" class="${i === 0 ? 'ativa' : ''}" aria-label="Foto ${i + 1}">${foto(f)}</button>`).join('')}</div>` : ''}
      <div class="detalhe-linha"><span class="suave">Preço</span><strong>${p.variacoes.length ? 'a partir de ' : ''}${brl(usaRevenda(modo) ? p.preco_revenda_cents : p.preco_cents)}</strong>${p.promo_pct ? ` <span class="suave">(promoção -${p.promo_pct}%)</span>` : ''}</div>
      ${mostraRepasse ? `<div class="detalhe-linha"><span class="suave">Valor de repasse (fica para a loja)</span><strong>${p.preco_revenda_cents === null ? 'não definido' : brl(p.preco_revenda_cents)}</strong></div>` : ''}
      <div class="detalhe-linha"><span class="suave">Estoque</span><strong>${p.estoque === null ? 'Feito sob demanda' : `${p.estoque} no total`}</strong></div>
      ${p.prazo_dias ? `<div class="detalhe-linha"><span class="suave">Prazo de produção</span><strong>${p.prazo_dias} dia(s)</strong></div>` : ''}
      ${p.variacoes.length ? `<h3>${esc(p.variacao_rotulo)}</h3><div class="tabela-wrap"><table><thead><tr><th>${esc(p.variacao_rotulo)}</th><th>Preço</th>${mostraRepasse ? `<th>Repasse</th>${vendedora ? '<th>Fica com você</th>' : ''}` : ''}<th>Estoque</th></tr></thead><tbody>
        ${p.variacoes.map((v) => `<tr><td>${esc(v.nome)}</td><td>${brl(usaRevenda(modo) ? repasse(v) : precoLoja(v))}</td>${mostraRepasse ? `<td>${repasse(v) === null ? '—' : brl(repasse(v))}</td>${vendedora ? `<td>${repasse(v) === null ? '—' : brl(precoLoja(v) - repasse(v))}</td>` : ''}` : ''}<td>${estoqueTam(v.nome)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${p.cores.length ? `<h3>Cores</h3><div class="caixas-cor">${p.cores.map((c) => `<span class="caixa-cor">${esc(c)}</span>`).join('')}</div>` : ''}
      ${porGrade ? `<h3>Estoque por ${p.variacoes.length ? 'tamanho' : ''}${p.variacoes.length && p.cores.length ? ' e ' : ''}${p.cores.length ? 'cor' : ''}</h3><div class="tabela-wrap"><table><thead><tr><th></th>${cores.map((c) => `<th>${esc(c || '—')}</th>`).join('')}</tr></thead><tbody>
        ${tamanhos.map((t) => `<tr><th>${esc(t || '—')}</th>${cores.map((c) => { const n = Number(grade[`${t}|${c}`]) || 0; return `<td class="${n ? '' : 'vermelho'}">${n}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
      ${(p.personalizacao_campos || []).length ? `<h3>Personalização</h3><p>${p.personalizacao_campos.map((c) => esc(c.rotulo) + (c.obrigatorio ? '' : ' (opcional)')).join(' · ')}</p>` : ''}
      ${(p.caracteristicas || []).length ? `<h3>Características</h3>${p.caracteristicas.map((c) => `<div class="detalhe-linha"><span class="suave">${esc(c.nome)}</span><strong>${esc(c.valor)}</strong></div>`).join('')}` : ''}
      ${p.descricao ? `<h3>Descrição</h3><p style="white-space:pre-wrap">${esc(p.descricao)}</p>` : ''}
      <div class="acoes-gaveta"><button type="button" class="btn" id="det-adicionar"><span>+ Adicionar ${modo === 'pdv' ? 'ao carrinho' : 'à encomenda'}</span></button></div>`);
    $('#gaveta-conteudo').querySelector('.detalhe-fotos')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-foto]'); if (!b) return;
      $('#gaveta-conteudo .detalhe-foto').innerHTML = foto(b.dataset.foto);
      $('#gaveta-conteudo').querySelectorAll('.detalhe-fotos button').forEach((x) => x.classList.toggle('ativa', x === b));
    });
    $('#det-adicionar').onclick = () => { fecharGaveta(); escolher(p, modo, aoMudar); };
  }

  function ligarGrade(el, lista, modo, aoMudar) {
    const filtrar = () => {
      const termo = semAcento($('#busca')?.value);
      $('#grade').innerHTML = gradeHtml(lista.filter((p) => !termo || semAcento(`${p.nome} ${p.categoria}`).includes(termo)), modo);
    };
    filtrar();
    $('#busca').oninput = filtrar;
    $('#grade').onclick = (e) => {
      const det = e.target.closest('[data-detalhes]');
      if (det) return detalhesProduto(lista.find((p) => p.id === Number(det.dataset.detalhes)), modo, aoMudar);
      const b = e.target.closest('[data-produto]');
      if (b) escolher(lista.find((p) => p.id === Number(b.dataset.produto)), modo, aoMudar);
    };
  }

  /**
   * PDV: o que passa do estoque vira encomenda sozinho (o que tem sai na hora; o resto vai para a produção).
   * Conta o estoque do produto somando todas as linhas dele que não são encomenda.
   */
  function dividirPorEstoque() {
    let avisos = 0;
    const usado = {};
    for (const item of [...carrinho.pdv]) {
      if (item.encomenda) continue;
      const p = catalogo.find((x) => x.id === item.produto_id);
      if (!p || p.estoque === null || p.estoque === undefined) continue;
      const porGrade = Object.keys(p.estoque_grade || {}).length > 0;
      const chave = porGrade ? `${p.id}|${item.variacao || ''}|${item.cor || ''}` : String(p.id);
      const livre = Math.max(estoqueDe(p, item.variacao, item.cor) - (usado[chave] || 0), 0);
      if (item.quantidade <= livre) { usado[chave] = (usado[chave] || 0) + item.quantidade; continue; }
      const sobra = item.quantidade - livre;
      usado[chave] = (usado[chave] || 0) + livre;
      if (livre > 0) item.quantidade = livre; else carrinho.pdv.splice(carrinho.pdv.indexOf(item), 1);
      adicionar('pdv', { ...item, quantidade: sobra, encomenda: true });
      avisos += sobra;
    }
    if (avisos) toast(`${avisos} peça(s) sem estoque foram para encomenda.`);
  }

  function adicionar(modo, item) {
    const chave = (i) => JSON.stringify([i.produto_id, i.variacao, i.cor, i.personalizacoes, Boolean(i.encomenda)]);
    const igual = carrinho[modo].find((i) => chave(i) === chave(item));
    if (igual) igual.quantidade += item.quantidade; else carrinho[modo].push(item);
  }

  /** Estoque da combinação (tamanho + cor) quando o produto tem estoque por combinação; senão o total. null = sob demanda. */
  const estoqueDe = (p, variacao, cor) => {
    const g = p.estoque_grade || {};
    return Object.keys(g).length ? Number(g[`${variacao || ''}|${cor || ''}`]) || 0 : p.estoque;
  };

  function escolher(p, modo, aoMudar) {
    const campos = modo === 'pdv' ? p.personalizacao_campos : [];
    // Esgotado no PDV: entra como encomenda (o cliente paga agora e a peça vai para a produção)
    const base = { produto_id: p.id, nome: p.nome, imagem: p.imagens[0] || '', variacao: '', cor: '', personalizacoes: [], quantidade: 1,
      prazo_dias: p.prazo_dias || 0, ...(modo === 'pdv' && !p.disponivel ? { encomenda: true } : {}) };
    // Uma cor só cadastrada: entra sozinha, sem pedir para escolher
    const corUnica = p.cores.length === 1 ? p.cores[0] : '';
    if (!p.variacoes.length && p.cores.length <= 1 && !campos.length) {
      adicionar(modo, { ...base, cor: corUnica, preco_cents: precoDe(p, modo, ''), preco_sugerido_cents: precoDe(p, modo, ''), repasse_cents: repasseDe(p, ''), preco_loja_cents: p.preco_original_cents });
      toast(`+1 ${p.nome}`);
      return aoMudar();
    }
    abrirGaveta(`<span class="etiqueta">${modo === 'pdv' ? 'Adicionar à venda' : 'Adicionar à encomenda'}</span><h2>${esc(p.nome)}</h2>
      <form id="form-opcoes">
        ${p.variacoes.length ? `<div class="campo"><label for="op-var">${esc(p.variacao_rotulo)}</label><select id="op-var" required><option value="">Escolha…</option>
          ${p.variacoes.map((v) => `<option value="${esc(v.nome)}">${esc(v.nome)} — ${brl(usaRevenda(modo) ? v.preco_revenda_cents : v.preco_cents)}</option>`).join('')}</select></div>` : ''}
        ${p.cores.length > 1 ? `<div class="campo"><label for="op-cor">Cor</label><select id="op-cor" required><option value="">Escolha…</option>${p.cores.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>` : ''}
        ${campos.map((c, i) => `<div class="campo"><label for="op-pers-${i}">${esc(c.rotulo)}${c.obrigatorio ? '' : ' <span class="suave">(opcional)</span>'}</label><input id="op-pers-${i}" maxlength="${c.max}" ${c.obrigatorio ? 'required' : ''}></div>`).join('')}
        ${modo === 'pdv' && p.estoque !== null ? '<div class="ajuda" id="op-estoque"></div>' : ''}
        <div class="campo"><label for="op-qtd">Quantidade</label><input id="op-qtd" type="number" min="1" max="${modo === 'revenda' ? 500 : 100}" value="1" required></div>
        <div class="acoes-gaveta"><button class="btn"><span>Adicionar</span></button></div>
      </form>`);
    // Estoque da combinação escolhida (tamanho + cor)
    const mostrarEstoque = () => {
      const el = $('#op-estoque'); if (!el) return;
      const v = $('#op-var')?.value || '', c = $('#op-cor')?.value || corUnica;
      if ((p.variacoes.length && !v) || (p.cores.length > 1 && !c)) { el.textContent = ''; return; }
      const n = estoqueDe(p, v, c);
      el.className = n > 0 ? 'ajuda' : 'ajuda vermelho';
      el.textContent = n > 0 ? `${n} em estoque` : 'Sem estoque: vai para encomenda (produção).';
    };
    $('#op-var')?.addEventListener('change', mostrarEstoque); $('#op-cor')?.addEventListener('change', mostrarEstoque);
    mostrarEstoque();
    $('#form-opcoes').onsubmit = (e) => {
      e.preventDefault();
      const variacao = $('#op-var')?.value || '';
      adicionar(modo, { ...base, variacao, cor: $('#op-cor')?.value || corUnica,
        personalizacoes: campos.map((c, i) => ({ rotulo: c.rotulo, valor: $('#op-pers-' + i).value.trim() })),
        quantidade: Math.max(1, Math.floor(Number($('#op-qtd').value) || 1)),
        preco_cents: precoDe(p, modo, variacao), preco_sugerido_cents: precoDe(p, modo, variacao), repasse_cents: repasseDe(p, variacao),
        preco_loja_cents: p.variacoes.find((v) => v.nome === variacao)?.preco_original_cents ?? p.preco_original_cents });
      fecharGaveta(); aoMudar();
    };
  }

  const detalhe = (i) => [i.variacao, i.cor, ...(i.personalizacoes || []).filter((x) => x.valor).map((x) => `“${x.valor}”`), i.personalizacao && `“${i.personalizacao}”`]
    .filter(Boolean).map((x) => ` <strong class="vermelho">· ${esc(x)}</strong>`).join('');

  /** Encomenda (acima do estoque): a cor ainda pode ser escolhida no carrinho quando o produto tem mais de uma. */
  function seletorCorEncomenda(i, idx) {
    const p = catalogo.find((x) => x.id === i.produto_id);
    if (!p || p.cores.length < 2) return '';
    return `<label class="cor-encomenda">Cor da encomenda <select data-cor-encomenda="${idx}" aria-label="Cor da encomenda">${!i.cor ? '<option value="">Escolha…</option>' : ''}${p.cores.map((c) => `<option ${c === i.cor ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`;
  }

  function itensCarrinhoHtml(modo) {
    const itens = carrinho[modo];
    if (!itens.length) return '<p class="suave" style="margin:.5rem 0">Toque nos produtos para adicionar.</p>';
    return itens.map((i, idx) => `<div class="item-carrinho"><div class="mini">${foto(i.imagem)}</div>
      <div>${esc(i.nome)}${detalhe(i)}<div class="qtd-pdv">
        <button type="button" class="btn pequeno contorno" data-menos="${idx}" aria-label="Diminuir">−</button><span>${i.quantidade}</span>
        <button type="button" class="btn pequeno contorno" data-mais="${idx}" aria-label="Aumentar">+</button>
        ${modo === 'pdv' && me.papel === 'socio'
          ? `<span class="suave">×</span> <input class="preco-item" data-preco="${idx}" inputmode="decimal" value="${reaisInput(i.preco_cents)}" aria-label="Preço unitário" style="width:5.5rem;padding:.25rem .4rem">
             ${i.preco_cents !== i.preco_sugerido_cents ? `<button type="button" class="link-btn" data-preco-padrao="${idx}" title="Voltar ao preço sugerido">sugerido ${brl(i.preco_sugerido_cents)}</button>` : ''}`
          : `<span class="suave">× ${brl(i.preco_cents)}</span>`}</div>
        ${modo === 'pdv' && i.encomenda ? seletorCorEncomenda(i, idx) : ''}
        ${modo === 'pdv' ? `<label class="check-encomenda ${i.encomenda ? 'ativo' : ''}" title="Não tem agora: o cliente paga e a peça vai para a produção"><input type="checkbox" data-encomenda="${idx}" ${i.encomenda ? 'checked' : ''}> 📦 Encomendar${i.encomenda ? ' <span class="suave">· vai para a produção</span>' : ''}</label>` : ''}</div>
      <span>${brl(i.preco_cents * i.quantidade)}<button type="button" class="link-btn vermelho" data-remover="${idx}" aria-label="Remover ${esc(i.nome)}" title="${i.encomenda ? 'Cancelar esta encomenda' : 'Remover do carrinho'}" style="display:block;margin-left:auto">${i.encomenda ? '✖ Cancelar encomenda' : '🗑 Remover'}</button></span></div>`).join('')
      + `<div style="text-align:right;margin-top:.4rem"><button type="button" class="link-btn" data-limpar>Limpar carrinho</button></div>`;
  }

  function ligarQuantidades(el, modo, aoMudar) {
    el.onchange = (e) => {
      const p = e.target.closest('[data-preco]');
      if (p) {
        const item = carrinho[modo][Number(p.dataset.preco)];
        const v = centavos(p.value);
        if (v === null || v === undefined || Number.isNaN(v) || v < 0) toast('Preço inválido.'); else item.preco_cents = v;
        return aoMudar();
      }
      const corEnc = e.target.closest('[data-cor-encomenda]');
      if (corEnc) {
        const item = carrinho[modo][Number(corEnc.dataset.corEncomenda)];
        item.cor = corEnc.value;
        // se já existe uma linha igual (mesma cor, encomenda), junta as quantidades
        const lista = carrinho[modo], outra = lista.find((x) => x !== item && x.encomenda && x.produto_id === item.produto_id && x.variacao === item.variacao && x.cor === item.cor && JSON.stringify(x.personalizacoes) === JSON.stringify(item.personalizacoes));
        if (outra) { outra.quantidade += item.quantidade; lista.splice(lista.indexOf(item), 1); }
        return aoMudar();
      }
      const c = e.target.closest('[data-encomenda]'); if (!c) return;
      carrinho[modo][Number(c.dataset.encomenda)].encomenda = c.checked;
      aoMudar();
    };
    el.onclick = (e) => {
      const remover = e.target.closest('[data-remover]');
      if (remover) { carrinho[modo].splice(Number(remover.dataset.remover), 1); return aoMudar(); }
      if (e.target.closest('[data-limpar]')) {
        if (confirm('Limpar todo o carrinho?')) { carrinho[modo].length = 0; aoMudar(); }
        return;
      }
      const padrao = e.target.closest('[data-preco-padrao]');
      if (padrao) {
        const item = carrinho[modo][Number(padrao.dataset.precoPadrao)];
        item.preco_cents = item.preco_sugerido_cents;
        return aoMudar();
      }
      const menos = e.target.closest('[data-menos]'), mais = e.target.closest('[data-mais]');
      if (!menos && !mais) return;
      const i = carrinho[modo][Number((menos || mais).dataset.menos ?? (menos || mais).dataset.mais)];
      i.quantidade += mais ? 1 : -1;
      if (i.quantidade < 1) carrinho[modo].splice(carrinho[modo].indexOf(i), 1);
      aoMudar();
    };
  }

  const subtotal = (modo) => carrinho[modo].reduce((s, i) => s + i.preco_cents * i.quantidade, 0);
  const paraApi = (i) => ({ produto_id: i.produto_id, quantidade: i.quantidade, variacao: i.variacao, cor: i.cor, personalizacoes: i.personalizacoes, encomenda: Boolean(i.encomenda),
    ...(me.papel === 'socio' && i.preco_cents !== i.preco_sugerido_cents ? { preco_cents: i.preco_cents } : {}) });

  // ---------- PDV ----------
  const FORMAS_PDV = { dinheiro: 'Dinheiro', pix: 'Pix (nossa chave)', credito: 'Crédito (maquininha)', debito: 'Débito (maquininha)' };
  let carrinhoRecolhido = matchMedia('(min-width: 901px)').matches; // no computador começa fechado: abre pelo ícone do carrinho no topo
  let ultimoNItens = 0; // o carrinho do PDV pode ser retraído para liberar a tela
  let formaPdv = '', cupomPdv = '', descontoCupom = 0, clientePdv = null, sinalAtivo = false, ultimoTotal = 0;
  const reaisInput = (c) => (c / 100).toFixed(2).replace('.', ',');
  /** Saldo que fica para a retirada quando é sinal (atualiza com o total da venda). */
  function atualizarSaldo(total = ultimoTotal) {
    ultimoTotal = total;
    const el = $('#saldo-pdv'); if (!el) return;
    const sinal = centavos($('#pdv-sinal').value);
    el.className = 'ajuda';
    if (!$('#pdv-sinal').value.trim()) { el.textContent = `Total ${brl(total)}. Digite o valor do sinal.`; return; }
    if (!(sinal >= 1 && sinal < total)) { el.className = 'ajuda vermelho'; el.textContent = `O sinal precisa ser maior que zero e menor que ${brl(total)}.`; return; }
    el.innerHTML = `Recebe agora <b>${brl(sinal)}</b> · falta <b>${brl(total - sinal)}</b> na retirada`;
  }

  // ---------- Cliente da venda: buscar no cadastro ou cadastrar na hora ----------
  function ligarCliente(el) {
    const mostrar = () => {
      if (clientePdv) {
        el.innerHTML = `<div class="cliente-escolhido"><span>👤 <b>${esc(clientePdv.nome)}</b>${clientePdv.telefone ? ` <span class="suave">· ${esc(clientePdv.telefone)}</span>` : ''}</span>
          <button type="button" class="link-btn" id="trocar-cliente">trocar</button></div>`;
        el.querySelector('#trocar-cliente').onclick = () => { clientePdv = null; mostrar(); el.querySelector('input')?.focus(); };
        return;
      }
      el.innerHTML = `<div class="copiar"><input id="pdv-busca-cliente" type="search" placeholder="Buscar por nome, WhatsApp ou CPF" autocomplete="off">
          <button type="button" class="btn pequeno contorno" id="novo-cliente"><span>+ Novo</span></button></div>
        <div class="sugestoes-cliente" id="sugestoes-cliente"></div>`;
      const busca = el.querySelector('#pdv-busca-cliente'), lista = el.querySelector('#sugestoes-cliente');
      let t, ultima = [];
      busca.oninput = () => {
        clearTimeout(t);
        const q = busca.value.trim();
        if (q.length < 2) { lista.innerHTML = ''; return; }
        t = setTimeout(async () => {
          try {
            ultima = await api('/api/vendas/clientes?q=' + encodeURIComponent(q));
            lista.innerHTML = ultima.length
              ? ultima.map((c, i) => `<button type="button" data-cli="${i}"><b>${esc(c.nome)}</b> <span class="suave">${esc([c.telefone, c.email].filter(Boolean).join(' · '))}</span></button>`).join('')
              : `<div class="suave" style="padding:.5rem">Nenhum cliente encontrado. <button type="button" class="link-btn" data-cadastrar>Cadastrar “${esc(q)}”</button></div>`;
          } catch (err) { toast(err.message); }
        }, 250);
      };
      lista.onclick = (e) => {
        const b = e.target.closest('[data-cli]');
        if (b) { clientePdv = ultima[Number(b.dataset.cli)]; return mostrar(); }
        if (e.target.closest('[data-cadastrar]')) novoCliente(busca.value.trim());
      };
      el.querySelector('#novo-cliente').onclick = () => novoCliente(/\d{4,}/.test(busca.value) ? '' : busca.value.trim(), /\d{4,}/.test(busca.value) ? busca.value : '');
    };
    const novoCliente = (nome = '', telefone = '') => {
      abrirGaveta(`<span class="etiqueta">Novo cliente</span><h2>Cadastrar cliente</h2>
        <form id="form-cliente" autocomplete="off">
          <div class="campo"><label for="nc-nome">Nome</label><input id="nc-nome" value="${esc(nome)}" required autocapitalize="words"></div>
          <div class="campo"><label for="nc-tel">WhatsApp com DDD <span class="suave">(opcional)</span></label><input id="nc-tel" value="${esc(telefone)}" inputmode="tel" placeholder="(12) 99999-9999"></div>
          <div class="linha-campos">
            <div class="campo"><label for="nc-email">E-mail <span class="suave">(opcional)</span></label><input id="nc-email" type="email" inputmode="email" autocapitalize="none"></div>
            <div class="campo"><label for="nc-cpf">CPF <span class="suave">(opcional)</span></label><input id="nc-cpf" inputmode="numeric"></div>
          </div>
          <p class="ajuda">Com e-mail, a pessoa vê estas compras se um dia entrar na loja com o Google.</p>
          <div class="acoes-gaveta"><button class="btn"><span>Cadastrar e usar na venda</span></button></div>
        </form>`);
      $('#form-cliente').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const c = await api('/api/vendas/clientes', { method: 'POST', body: { nome: $('#nc-nome').value, telefone: $('#nc-tel').value, email: $('#nc-email').value, cpf: $('#nc-cpf').value } });
          clientePdv = c; fecharGaveta(); mostrar();
          toast(c.existente ? `Já estava cadastrado: ${c.nome}` : 'Cliente cadastrado.');
        } catch (err) { toast(err.message); }
      };
    };
    mostrar();
  }
  async function pdv() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Carregando…</p>';
    const [lista, historico, itensKit] = await Promise.all([api('/api/vendas/catalogo'), api('/api/vendas/pdv'), api('/api/vendas/kit')]);
    const socio = me.papel === 'socio';
    catalogo = lista;
    const totalHoje = historico.hoje.reduce((s, h) => s + h.total, 0), nHoje = historico.hoje.reduce((s, h) => s + h.n, 0);
    c.innerHTML = `
      <div class="cabecalho cabecalho-pdv"><h1>PDV</h1><input id="busca" type="search" placeholder="Buscar produto" style="width:260px" autocomplete="off"></div>
      ${socio ? '' : '<p class="ajuda" style="margin-top:-.8rem">Os valores são o seu preço de revenda. Cada venda entra no seu histórico de encomendas como <b>Entregue</b>.</p>'}
      <div class="pdv ${carrinhoRecolhido ? 'carrinho-fechado' : ''}" id="pdv-area">
        <div class="grade-pdv" id="grade"></div>
        <form class="caixa carrinho-pdv ${carrinhoRecolhido ? 'recolhido' : ''}" id="form-pdv">
          <button type="button" class="cab-carrinho" id="retrair-carrinho" aria-expanded="${!carrinhoRecolhido}"><span title="Retrair o carrinho">🛒 Meu carrinho <span class="suave" id="resumo-carrinho"></span></span><span class="seta" aria-hidden="true"></span></button>
          <div id="itens-pdv"></div>
          <div class="resumo" style="position:static" id="totais-pdv"></div>
          ${me.papel !== 'vendedora' ? `<div class="campo"><label for="pdv-cupom">Cupom</label><div class="copiar">
            <input id="pdv-cupom" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(cupomPdv)}" placeholder="Código do cupom" style="text-transform:uppercase">
            <button type="button" class="btn pequeno contorno" id="aplicar-cupom"><span>${cupomPdv ? 'Tirar' : 'Aplicar'}</span></button></div>
            <div class="ajuda" id="cupom-info"></div></div>` : ''}
          ${socio ? '<div class="campo"><label for="pdv-desc">Desconto (R$)</label><input id="pdv-desc" inputmode="decimal" placeholder="0,00"><div class="ajuda" id="desc-max"></div></div>' : ''}
          <div class="campo"><label>Pagamento</label><div class="formas-pdv">${Object.entries(historico.formas).map(([k, v]) => `<button type="button" class="btn pequeno ${k === formaPdv ? '' : 'contorno'}" data-forma="${k}"><span>${esc(v)}</span></button>`).join('')}</div></div>
          <div class="campo"><label>📦 Itens da venda <span class="suave">(sacola, cartões… toque para marcar)</span></label><div id="kit-pdv"></div></div>
          <div id="encomenda-pdv"></div>
          <div class="campo"><label for="pdv-busca-cliente">Cliente <span class="suave" id="cliente-obrig">(opcional)</span></label>
            <div id="cliente-pdv"></div></div>
          <div class="campo"><label for="pdv-obs">Observação <span class="suave">(opcional)</span></label><input id="pdv-obs" autocomplete="off"></div>
          <button class="btn bloco" id="finalizar"><span>Finalizar venda</span></button>
        </form>
        <button type="button" class="carrinho-topo" id="alca-carrinho" aria-label="Abrir o carrinho" aria-expanded="${!carrinhoRecolhido}"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h2.4l2.2 11.2a1.6 1.6 0 0 0 1.6 1.3h8.1a1.6 1.6 0 0 0 1.6-1.2L20 7.5H6"/><circle cx="9.5" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/></svg><span class="a-n" id="a-n" hidden></span></button>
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
          <td><strong>${brl(v.total_cents)}</strong>${v.desconto_cents ? `<div class="suave" style="font-size:.8rem">desc. ${brl(v.desconto_cents)}</div>` : ''}${v.saldo_cents && v.status !== 'cancelado' ? `<div class="vermelho" style="font-size:.8rem">sinal · falta ${brl(v.saldo_cents)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhuma venda no PDV ainda.</p></div>'}
      ${socio ? '<p class="ajuda">Para cancelar uma venda (o estoque volta), abra o pedido no painel → Pedidos e mude o status para Cancelado.</p>' : ''}`;

    const maxPct = historico.desconto_max_pct;
    const totais = () => {
      const desc = socio ? centavos($('#pdv-desc').value) || 0 : 0;
      const sub = subtotal('pdv');
      const sugerido = carrinho.pdv.reduce((s, i) => s + (i.preco_sugerido_cents ?? i.preco_cents) * i.quantidade, 0);
      const reducao = Math.max(sugerido - sub, 0);
      const maximo = Math.floor(sugerido * maxPct / 100);
      const passou = desc + descontoCupom + reducao > maximo;
      if ($('#desc-max')) {
        $('#desc-max').className = passou ? 'ajuda vermelho' : 'ajuda';
        $('#desc-max').textContent = `Máximo ${maxPct}% = ${brl(maximo)}${descontoCupom ? ` (o cupom já usa ${brl(descontoCupom)})` : ''}${reducao ? ` (preço reduzido já usa ${brl(reducao)})` : ''}${passou ? ' — passou do limite' : ''}`;
      }
      $('#totais-pdv').innerHTML = `${desc || descontoCupom ? `<div class="linha"><span>Subtotal</span><span>${brl(sub)}</span></div>` : ''}
        ${descontoCupom ? `<div class="linha desconto"><span>Cupom ${esc(cupomPdv)}</span><span>- ${brl(descontoCupom)}</span></div>` : ''}
        ${desc ? `<div class="linha desconto"><span>Desconto</span><span>- ${brl(desc)}</span></div>` : ''}
        <div class="linha total"><span>Total</span><span>${brl(Math.max(sub - descontoCupom - desc, 0))}</span></div>${(() => {
          if (me.papel !== 'vendedora' || !carrinho.pdv.length) return '';
          const itens = carrinho.pdv, falta = itens.some((i) => i.repasse_cents === null || i.repasse_cents === undefined);
          const rep = itens.reduce((s, i) => s + (i.repasse_cents || 0) * i.quantidade, 0);
          return `<div class="linha"><span>Repasse à loja</span><span>${falta ? 'incompleto' : brl(rep)}</span></div>
            <div class="linha"><span><b>Fica com você</b></span><span><b>${falta ? '—' : brl(sub - rep)}</b></span></div>`;
        })()}`;
      const nItens = carrinho.pdv.reduce((n, i) => n + i.quantidade, 0);
      const badge = $('#a-n');
      badge.textContent = nItens; badge.hidden = !nItens;
      if (nItens > ultimoNItens) { // avisa que entrou item: o selo dá um pulo
        badge.classList.remove('pulo'); void badge.offsetWidth; badge.classList.add('pulo');
        const ic = $('#alca-carrinho'); ic.classList.remove('balanca'); void ic.offsetWidth; ic.classList.add('balanca');
      }
      ultimoNItens = nItens;
      $('#resumo-carrinho').textContent = nItens ? `· ${nItens} ${nItens === 1 ? 'item' : 'itens'} · ${brl(Math.max(sub - descontoCupom - desc, 0))}` : '· vazio';
      atualizarSaldo(Math.max(sub - descontoCupom - desc, 0));
      barraVenda(c, 'pdv', '#form-pdv');
    };
    // Cupom: o servidor confere (validade, mínimo, usos) e calcula o desconto sobre a venda atual
    const conferirCupom = async () => {
      const info = $('#cupom-info');
      if (!cupomPdv || !carrinho.pdv.length) { descontoCupom = 0; if (info) info.textContent = cupomPdv ? 'Adicione produtos para aplicar o cupom.' : ''; return totais(); }
      try {
        const r = await api('/api/vendas/pdv/resumo', { method: 'POST', body: { itens: carrinho.pdv.map(paraApi), cupom: cupomPdv } });
        descontoCupom = r.desconto_cupom_cents;
        info.className = 'ajuda'; info.textContent = `✔ ${r.cupom.descricao}`;
      } catch (err) { descontoCupom = 0; info.className = 'ajuda vermelho'; info.textContent = err.message; }
      totais();
    };
    const atualizar = () => {
      dividirPorEstoque();
      $('#itens-pdv').innerHTML = itensCarrinhoHtml('pdv');
      caixaEncomenda();
      totais();
      if (cupomPdv) conferirCupom();
    };
    $('#aplicar-cupom')?.addEventListener('click', () => {
      cupomPdv = cupomPdv ? '' : $('#pdv-cupom').value.trim().toUpperCase();
      if (!cupomPdv) $('#pdv-cupom').value = '';
      $('#aplicar-cupom span').textContent = cupomPdv ? 'Tirar' : 'Aplicar';
      conferirCupom();
    });
    $('#pdv-cupom')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#aplicar-cupom').click(); } });
    ligarGrade(c, catalogo, 'pdv', atualizar);
    ligarQuantidades($('#itens-pdv'), 'pdv', atualizar);
    $('#pdv-desc')?.addEventListener('input', totais);
    const aplicarRecolhido = () => {
      $('#form-pdv').classList.toggle('recolhido', carrinhoRecolhido);
      $('#pdv-area').classList.toggle('carrinho-fechado', carrinhoRecolhido);
      $('#retrair-carrinho').setAttribute('aria-expanded', String(!carrinhoRecolhido));
      $('#alca-carrinho').setAttribute('aria-label', carrinhoRecolhido ? 'Abrir o carrinho' : 'Recolher o carrinho');
      $('#alca-carrinho').setAttribute('aria-expanded', String(!carrinhoRecolhido));
    };
    $('#retrair-carrinho').onclick = () => { carrinhoRecolhido = !carrinhoRecolhido; aplicarRecolhido(); };
    $('#alca-carrinho').onclick = () => { carrinhoRecolhido = !carrinhoRecolhido; aplicarRecolhido(); };
    aplicarRecolhido();
    c.querySelector('.formas-pdv').onclick = (e) => {
      const b = e.target.closest('[data-forma]'); if (!b) return;
      formaPdv = b.dataset.forma;
      c.querySelectorAll('[data-forma]').forEach((x) => x.classList.toggle('contorno', x !== b));
    };
    atualizar();
    ligarCliente($('#cliente-pdv'));
    const kit = KitVenda.montar($('#kit-pdv'), itensKit, null, { esc, brl });

    $('#form-pdv').onsubmit = async (e) => {
      e.preventDefault();
      if (!carrinho.pdv.length) return toast('Adicione pelo menos um produto.');
      if (!formaPdv) return toast('Escolha a forma de pagamento.');
      const temEncomenda = carrinho.pdv.some((i) => i.encomenda);
      if (temEncomenda && !clientePdv) return toast('Venda com encomenda: escolha ou cadastre o cliente (só o nome já basta).');
      const comSinal = temEncomenda && sinalAtivo;
      const sinal = comSinal ? centavos($('#pdv-sinal').value) : null;
      if (comSinal && !(sinal >= 1 && sinal < ultimoTotal)) return toast(`O sinal precisa ser maior que zero e menor que ${brl(ultimoTotal)}.`);
      const desconto = socio ? centavos($('#pdv-desc').value) || 0 : 0;
      if (!Number.isFinite(desconto) || desconto < 0) return toast('Desconto inválido.');
      if (desconto + descontoCupom > Math.floor(subtotal('pdv') * maxPct / 100)) return toast(`O desconto máximo é de ${maxPct}% (cupom + desconto).`);
      const botao = $('#finalizar'); botao.disabled = true;
      try {
        const r = await api('/api/vendas/pdv', { method: 'POST', body: { itens: carrinho.pdv.map(paraApi), forma_pagamento: formaPdv, desconto_cents: desconto, kit: kit.valor(), cupom: cupomPdv,
          cliente_id: clientePdv?.id || null, observacoes: $('#pdv-obs').value, prazo_dias: temEncomenda ? $('#pdv-prazo').value : undefined, data_prometida: temEncomenda ? $('#pdv-prometida').value : undefined, sinal_cents: comSinal ? sinal : undefined } });
        carrinho.pdv = []; formaPdv = ''; cupomPdv = ''; descontoCupom = 0; clientePdv = null; sinalAtivo = false;
        toast(r.saldo_cents ? `Venda ${r.codigo}: sinal de ${brl(r.pago_cents)} recebido. Falta ${brl(r.saldo_cents)} na retirada (em “Encomendas”).`
          : r.encomenda ? `Venda ${r.codigo} registrada. Encomenda na produção (prazo ${r.prazo_dias} dia(s)). Acompanhe em “Encomendas”.` : `Venda ${r.codigo} registrada: ${brl(r.total_cents)}`);
        pdv();
      } catch (err) { toast(err.message); botao.disabled = false; }
    };
  }

  // ---------- Encomendas de revenda (vendedora) ----------
  async function revenda() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Carregando…</p>';
    const lista = await api('/api/vendas/catalogo');
    catalogo = lista.filter((p) => p.preco_revenda_cents !== null);
    c.innerHTML = `
      <div class="cabecalho"><h1>Nova encomenda</h1><div style="display:flex;gap:.6rem;flex-wrap:wrap"><button type="button" class="btn contorno" id="voltar-enc"><span>← Minhas encomendas</span></button><input id="busca" type="search" placeholder="Buscar produto" style="width:260px" autocomplete="off"></div></div>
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
      </div>`;

    $('#voltar-enc').onclick = () => irPara('encomendas');
    const atualizar = () => {
      $('#itens-rev').innerHTML = itensCarrinhoHtml('revenda');
      const loja = carrinho.revenda.reduce((s, i) => s + (i.preco_loja_cents || 0) * i.quantidade, 0);
      $('#totais-rev').innerHTML = `${loja ? `<div class="linha"><span>Na loja sairia</span><span>${brl(loja)}</span></div>` : ''}
        <div class="linha total"><span>Seu total</span><span>${brl(subtotal('revenda'))}</span></div>`;
      barraVenda(c, 'revenda', '#form-rev');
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
        toast(`Encomenda ${r.codigo} enviada! Acompanhe o status em “Encomendas”.`);
        irPara('encomendas');
      } catch (err) { toast(err.message); botao.disabled = false; }
    };
  }

  // Itens encomendados no carrinho: prazo de entrega e cliente obrigatório
  function caixaEncomenda() {
    const box = $('#encomenda-pdv'); if (!box) return;
    const encomendas = carrinho.pdv.filter((i) => i.encomenda);
    $('#cliente-obrig').textContent = encomendas.length ? '(obrigatório só o nome: tem encomenda)' : '(opcional)';
    if (!encomendas.length) { box.innerHTML = ''; sinalAtivo = false; return; }
    const pecas = encomendas.reduce((n, i) => n + i.quantidade, 0);
    const padrao = Math.max(1, ...encomendas.map((i) => i.prazo_dias || 0));
    if (!box.querySelector('#pdv-prazo')) {
      box.innerHTML = `<div class="caixa aviso-encomenda"><div id="enc-resumo"></div>
        <div class="campo" style="margin:.6rem 0 0"><label for="pdv-prazo">Prazo para entregar (dias)</label><input id="pdv-prazo" type="number" min="1" max="120" value="${padrao}"></div>
        <div class="campo" style="margin:.6rem 0 0"><label for="pdv-prometida">Data prometida ao cliente <span class="suave">(só consulta)</span></label><input id="pdv-prometida" type="date"><div class="ajuda">É a data que você combinou com o cliente. Não é a data de conclusão da impressão e não muda a produção.</div></div>
        ${me.papel !== 'vendedora' ? `<div class="campo" style="margin:.7rem 0 0"><label>💰 Pagamento agora</label>
          <div class="formas-pdv" id="modo-pag"><button type="button" class="btn pequeno ${sinalAtivo ? 'contorno' : ''}" data-modo="total"><span>Pagar tudo</span></button>
            <button type="button" class="btn pequeno ${sinalAtivo ? '' : 'contorno'}" data-modo="sinal"><span>Sinal</span></button></div>
          <div id="sinal-box" ${sinalAtivo ? '' : 'hidden'} style="margin-top:.5rem"><div class="copiar"><input id="pdv-sinal" inputmode="decimal" placeholder="Valor do sinal (R$)">
            <button type="button" class="btn pequeno contorno" id="sinal-50"><span>50%</span></button></div><div class="ajuda" id="saldo-pdv"></div></div></div>` : ''}
        <div class="ajuda">As peças vão para a produção e, quando ficarem prontas, aparecem em “📦 Encomendas”${me.papel !== 'vendedora' ? '. Com sinal, o saldo é recebido lá, antes da entrega final' : ''}.</div></div>`;
      $('#modo-pag')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-modo]'); if (!b) return;
        sinalAtivo = b.dataset.modo === 'sinal';
        $('#modo-pag').querySelectorAll('[data-modo]').forEach((x) => x.classList.toggle('contorno', x !== b));
        $('#sinal-box').hidden = !sinalAtivo;
        if (sinalAtivo) { $('#pdv-sinal').focus(); atualizarSaldo(); }
      });
      $('#pdv-sinal')?.addEventListener('input', () => atualizarSaldo());
      $('#sinal-50')?.addEventListener('click', () => { $('#pdv-sinal').value = reaisInput(Math.round(ultimoTotal / 2)); atualizarSaldo(); });
    }
    $('#enc-resumo').innerHTML = `📦 <b>${pecas} peça(s) para encomendar</b>: ${encomendas.map((i) => `${i.quantidade}× ${esc(i.nome)}`).join(', ')}`;
  }

  // ---------- A entregar: vendas do balcão pagas, em produção ou prontas ----------
  async function contarAEntregar() {
    try {
      const lista = await api('/api/vendas/a-entregar');
      const b = $('#b-entregar');
      const prontas = lista.filter((p) => p.status === 'pronto_retirada').length;
      if (b) { b.hidden = !lista.length; b.textContent = prontas ? `${prontas} pronta(s)` : lista.length; }
      return lista;
    } catch { return []; }
  }

  /** Card de uma encomenda da revenda (a vendedora pediu para a loja). */
  const cartaoRevenda = (r) => `<div class="caixa" style="padding:1rem 1.2rem">
        <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;align-items:center">
          <div><strong>${esc(r.codigo)}</strong> <span class="suave" style="font-size:.85rem">· ${data(r.criado_em)}</span></div>
          <span class="status-pedido st-${r.status}">${esc(r.status_nome)}</span></div>
        <div style="margin:.6rem 0;font-size:.92rem">${r.itens.map((i) => `<div>${i.quantidade}× ${esc(i.nome)}${detalhe(i)} <span class="suave">— ${brl(i.preco_cents * i.quantidade)}</span></div>`).join('')}</div>
        <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap"><span class="suave" style="font-size:.85rem">${r.observacoes ? 'Obs.: ' + esc(r.observacoes) : ''}</span><strong>Total: ${brl(r.total_cents)}</strong></div>
        ${r.resposta ? `<div class="aviso" style="margin:.8rem 0 0">💬 <b>Loja:</b> ${esc(r.resposta)}</div>` : ''}
      </div>`;

  const filtroEntrega = { status: 'linha', de: '', ate: '', busca: '' };
  // Em produção: só vira "Em andamento" quando alguma peça sai da fila e vai para Imprimindo (ou já está pronta)
  const grupoPdv = (p) => (p.status === 'em_producao' ? (p.producao.imprimindo > 0 || p.producao.prontas > 0 ? 'andamento' : 'linha') : ({ pronto_retirada: 'concluido', entregue: 'entregue', cancelado: 'cancelado' }[p.status] || 'andamento'));
  const GRUPO_REVENDA = { pendente: 'solicitado', em_preparacao: 'andamento', entregue: 'entregue', recusada: 'cancelado' };
  const STATUS_FILTRO = { linha: '🔥 Linha de produção', solicitado: '📝 Solicitado', andamento: '🛠️ Em andamento', concluido: '✅ Concluído', cancelado: '✖ Cancelado / recusado', todas: 'Todas' };

  async function entregar() {
    const c = $('#conteudo');
    c.innerHTML = '<p class="carregando">Carregando…</p>';
    const vendedora = me.papel === 'vendedora';
    const usaFiltro = filtroEntrega.de || filtroEntrega.ate || filtroEntrega.busca;
    const params = new URLSearchParams({ status: 'todas', ...Object.fromEntries(['de', 'ate', 'busca'].filter((k) => filtroEntrega[k]).map((k) => [k, filtroEntrega[k]])) });
    const [, lista, pedidosRevenda] = await Promise.all([contarAEntregar(), api(`/api/vendas/a-entregar?${params}`), vendedora ? api('/api/vendas/revenda').then((r) => r.pedidos) : []]);
    const emAberto = (p) => ['em_producao', 'pronto_retirada'].includes(p.status);
    const podeEntregar = filtroEntrega.status === 'concluido'; // entrega e recebimento só na aba Concluído
    const socio = me.papel === 'socio';
    const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');
    const hoje = new Date().toLocaleDateString('sv-SE');
    const zap = (p) => {
      const d = String(p.cliente_telefone || '').replace(/[^0-9]/g, '');
      const txt = p.status === 'pronto_retirada' ? `Olá ${p.cliente_nome.split(' ')[0]}! Sua encomenda ${p.codigo} da DFR 3D está pronta para retirada. 😊`
        : `Olá ${p.cliente_nome.split(' ')[0]}! Aqui é da DFR 3D, sobre a sua encomenda ${p.codigo}.`;
      return d ? `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(txt)}` : '';
    };
    // Junta as encomendas do balcão (PDV) com as da revenda e classifica cada uma num status
    const termo = semAcento(filtroEntrega.busca);
    const revenda = pedidosRevenda.filter((r) => (!filtroEntrega.de || r.criado_em.slice(0, 10) >= filtroEntrega.de) && (!filtroEntrega.ate || r.criado_em.slice(0, 10) <= filtroEntrega.ate)
      && (!termo || semAcento(`${r.codigo} ${r.itens.map((i) => i.nome).join(' ')}`).includes(termo)));
    const todas = [...lista.map((p) => ({ tipo: 'pdv', p, grupo: grupoPdv(p), em: p.criado_em, atrasado: Boolean(p.status === 'em_producao' && p.previsto && p.previsto < hoje) })),
      ...revenda.map((r) => ({ tipo: 'rev', r, grupo: GRUPO_REVENDA[r.status] || 'solicitado', em: r.criado_em }))].sort((a, b) => String(b.em).localeCompare(String(a.em)));
    const combina = (it, st) => (st === 'todas' ? true : st === 'linha' ? ['solicitado', 'linha'].includes(it.grupo) : it.grupo === st);
    const visiveis = todas.filter((it) => combina(it, filtroEntrega.status));
    c.innerHTML = `<div class="cabecalho"><h1>Encomendas</h1>${vendedora ? '<button type="button" class="btn" id="nova-enc"><span>+ Nova encomenda</span></button>' : ''}</div>
      <p class="ajuda" style="margin-top:-.8rem">Acompanhe cada encomenda: solicitada, em andamento (na produção), pronta para retirar ou entregue. Quando a produção termina todas as peças, a venda passa sozinha para <b>Pronto p/ retirar</b>.</p>
      <div class="chips-enc" role="group" aria-label="Filtrar por status">${Object.entries(STATUS_FILTRO).filter(([k]) => k !== 'solicitado' || vendedora).map(([k, t]) => `<button type="button" class="chip-enc ${k === filtroEntrega.status ? 'ativo' : ''}" data-chip="${k}">${t} <span class="n">${todas.filter((it) => combina(it, k)).length}</span></button>`).join('')}</div>
      <form class="caixa filtro-entrega" id="filtro-entrega">
        <div class="campo"><label for="fe-de">Pedida de</label><input id="fe-de" type="date" value="${filtroEntrega.de}"></div>
        <div class="campo"><label for="fe-ate">até</label><input id="fe-ate" type="date" value="${filtroEntrega.ate}"></div>
        <div class="campo"><label for="fe-busca">Cliente, código ou produto</label><input id="fe-busca" type="search" value="${esc(filtroEntrega.busca)}" placeholder="Buscar…"></div>
        <div class="acoes-filtro"><button class="btn pequeno" type="submit"><span>Filtrar</span></button>${usaFiltro ? '<button class="btn pequeno contorno" type="button" id="fe-limpar"><span>Limpar</span></button>' : ''}</div>
      </form>
      <p class="suave" style="font-size:.85rem">${visiveis.length} encomenda(s) · ${esc(STATUS_FILTRO[filtroEntrega.status])}</p>
      ${visiveis.length ? visiveis.map((it) => {
        if (it.tipo === 'rev') return cartaoRevenda(it.r);
        const p = it.p;
        const atrasado = p.status === 'em_producao' && p.previsto && p.previsto < hoje;
        const link = zap(p);
        const itemHtml = (i) => {
          if (!i.encomenda) return `<div class="item-entrega feito">✔ ${i.quantidade}× ${esc(i.nome)} <span class="suave">· levou na hora</span></div>`;
          const sugestao = i.para_retirar || i.faltam;
          return `<div class="item-entrega ${i.faltam ? '' : 'feito'}">
            <div><b>📦 ${i.quantidade}× ${esc(i.nome)}</b>${[i.variacao, i.cor].filter(Boolean).map((x) => ` · ${esc(x)}`).join('')}${i.personalizacao ? ` <span class="suave">“${esc(i.personalizacao)}”</span>` : ''}</div>
            <div class="contagem-entrega">
              <span>✔ <b>${i.entregue}</b> entregue(s)</span>
              ${i.faltam ? `<span class="${i.para_retirar ? 'verde' : ''}">🟢 <b>${i.para_retirar}</b> pronta(s) para retirar</span><span>⏳ faltam <b>${i.faltam}</b></span>` : '<span class="verde">tudo entregue</span>'}
            </div>
            ${(i.entregas || []).length ? `<div class="suave" style="font-size:.8rem">Retiradas: ${i.entregas.map((e) => `${e.quantidade} em ${data(e.em)} (${esc(e.por)})`).join(' · ')}</div>` : ''}
            ${i.faltam && emAberto(p) && podeEntregar ? `<div class="entregar-linha">
              <input type="number" min="1" max="${i.faltam}" value="${sugestao}" data-qtd-entrega="${i.indice}" aria-label="Quantas entregar agora">
              <button type="button" class="btn pequeno ${i.para_retirar ? '' : 'contorno'}" data-entregar="${p.id}" data-indice="${i.indice}"><span>Entregar</span></button>
              ${i.para_retirar < i.faltam ? '<span class="suave" style="font-size:.8rem">(nem todas estão prontas no quadro)</span>' : ''}</div>` : ''}
          </div>`;
        };
        const prontasTotal = emAberto(p) && podeEntregar ? p.itens.reduce((n, i) => n + (i.encomenda ? i.para_retirar : 0), 0) : 0;
        const formas = Object.entries(FORMAS_PDV).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
        const pagamentoHtml = p.saldo_cents && podeEntregar
          ? `<div class="pagamento-entrega">💰 Pago <b>${brl(p.pago_cents)}</b> de ${brl(p.total_cents)} · <b class="vermelho">falta ${brl(p.saldo_cents)}</b>
              <div class="suave" style="font-size:.8rem">${p.pagamentos.map((g) => `${g.tipo === 'sinal' ? 'Sinal' : 'Pago'} ${brl(g.valor_cents)} (${esc(FORMAS_PDV[g.forma] || g.forma)}) em ${data(g.em)}`).join(' · ')}</div>
              <div class="entregar-linha"><input inputmode="decimal" data-valor-receber="${p.id}" value="${reaisInput(p.saldo_cents)}" aria-label="Valor a receber">
                <select data-forma-receber="${p.id}" aria-label="Forma de pagamento">${formas}</select>
                <button type="button" class="btn pequeno" data-receber="${p.id}"><span>Receber</span></button></div>
              <div class="suave" style="font-size:.8rem">A entrega final só libera depois de receber o saldo.</div></div>`
              : `<div class="suave" style="font-size:.85rem;margin-bottom:.3rem">💰 Pago: ${brl(p.pago_cents ?? p.total_cents)} de ${brl(p.total_cents)}${p.saldo_cents ? ` · <b class="vermelho">falta ${brl(p.saldo_cents)}</b> (recebe na entrega, em Concluído)` : ''}${p.pagamentos.length > 1 ? ` (${p.pagamentos.length} pagamentos)` : ''}</div>`;
        return `<div class="caixa entrega-item ${p.status === 'pronto_retirada' ? 'pronta' : ''}" data-venda-bloco="${p.id}">
          <div style="display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap;align-items:center">
            <div><strong>${esc(p.cliente_nome)}</strong> <span class="suave" style="font-size:.85rem">· ${esc(p.codigo)}</span></div>
            <span class="status-pedido st-${p.status}">${esc(p.status_nome)}</span></div>
          <div style="margin:.6rem 0">${p.itens.map(itemHtml).join('')}</div>
          ${pagamentoHtml}
          ${p.status === 'em_producao' && !p.producao.imprimindo && !p.producao.prontas ? `<div class="fila-enc">🔥 <b>Linha de produção</b>${p.producao.fila ? ` · prioridade de impressão: <b>${p.producao.fila.ordem}º da fila</b>${p.producao.fila.prioridade ? ` (prioridade nº ${p.producao.fila.prioridade})` : ''}` : ' · ainda sem posição na fila'}${p.previsto ? ` · previsão de conclusão: <b class="${atrasado ? 'vermelho' : ''}">${dataBr(p.previsto)}${atrasado ? ' (atrasada)' : ''}</b>` : ' · sem data prevista'}</div>` : ''}
          ${p.data_prometida ? `<div style="font-size:.9rem;margin-bottom:.4rem">📅 Prometida ao cliente: <b>${dataBr(p.data_prometida)}</b> <span class="suave">(só consulta)</span></div>` : ''}
          <div class="suave" style="font-size:.85rem">
            ${p.producao.total ? `Produção: <b>${p.producao.prontas} de ${p.producao.total}</b> cartão(ões) pronto(s)${p.producao.imprimindo ? ` · ${p.producao.imprimindo} imprimindo` : ''}` : 'Sem peças no quadro de produção'}
            ${p.previsto ? ` · previsto para <b class="${atrasado ? 'vermelho' : ''}">${dataBr(p.previsto)}${atrasado ? ' (atrasado)' : ''}</b>` : ''}
            · vendido em ${data(p.criado_em)}${p.entregue_em ? ` · <b class="verde">entregue em ${data(p.entregue_em)}</b>` : ''}${socio && p.vendedor ? ` por ${esc(p.vendedor)}` : ''}</div>
          <div class="acoes-gaveta" style="margin-top:.7rem">
            ${prontasTotal ? `<button type="button" class="btn pequeno" data-entregar-prontas="${p.id}"><span>✅ Entregue${prontasTotal > 1 ? ` (${prontasTotal} peças)` : ''}</span></button>` : ''}
            ${p.status === 'em_producao' && socio ? `<button type="button" class="btn pequeno contorno" data-pronto="${p.id}"><span>Marcar tudo como pronto</span></button>` : ''}
            ${link ? `<a class="btn pequeno contorno" href="${link}" target="_blank" rel="noopener"><span>${p.status === 'pronto_retirada' || prontasTotal ? '💬 Avisar que está pronto' : '💬 WhatsApp'}</span></a>` : ''}
          </div></div>`;
      }).join('') : `<div class="caixa vazio"><p class="suave">${usaFiltro || filtroEntrega.status !== 'linha' ? 'Nenhuma encomenda com esse filtro.' : 'Nenhuma encomenda na linha de produção. As vendas com itens encomendados aparecem aqui.'}</p></div>`}`;
    $('#filtro-entrega').onsubmit = (e) => {
      e.preventDefault();
      Object.assign(filtroEntrega, { de: $('#fe-de').value, ate: $('#fe-ate').value, busca: $('#fe-busca').value.trim() });
      entregar();
    };
    c.querySelectorAll('[data-chip]').forEach((b) => b.onclick = () => { filtroEntrega.status = b.dataset.chip; entregar(); });
    $('#nova-enc')?.addEventListener('click', () => irPara('revenda'));
    $('#fe-limpar')?.addEventListener('click', () => { Object.assign(filtroEntrega, { de: '', ate: '', busca: '' }); entregar(); });
    const registrar = async (id, itens, botao) => {
      botao.disabled = true;
      try {
        const r = await api(`/api/vendas/pdv/${id}/entregar`, { method: 'POST', body: { itens } });
        toast(r.faltam ? `Entrega registrada. Faltam ${r.faltam} peça(s).` : 'Tudo entregue! Venda concluída.');
        entregar();
      } catch (err) { toast(err.message); botao.disabled = false; }
    };
    c.querySelectorAll('[data-entregar]').forEach((b) => b.onclick = () => {
      const bloco = b.closest('[data-venda-bloco]');
      const venda = lista.find((p) => p.id === Number(b.dataset.entregar));
      const item = venda.itens[Number(b.dataset.indice)];
      const qtd = Math.floor(Number(bloco.querySelector(`[data-qtd-entrega="${item.indice}"]`).value));
      if (!(qtd >= 1 && qtd <= item.faltam)) return toast(`Entregue de 1 a ${item.faltam}.`);
      if (qtd > item.para_retirar && !confirm(`Só ${item.para_retirar} estão prontas no quadro de produção. Entregar ${qtd} mesmo assim?`)) return;
      registrar(venda.id, [{ indice: item.indice, quantidade: qtd }], b);
    });
    c.querySelectorAll('[data-entregar-prontas]').forEach((b) => b.onclick = () => {
      const venda = lista.find((p) => p.id === Number(b.dataset.entregarProntas));
      const itens = venda.itens.filter((i) => i.encomenda && i.para_retirar).map((i) => ({ indice: i.indice, quantidade: i.para_retirar }));
      if (!confirm(`Registrar a entrega de ${itens.reduce((n, i) => n + i.quantidade, 0)} peça(s) pronta(s)?`)) return;
      registrar(venda.id, itens, b);
    });
    c.querySelectorAll('[data-receber]').forEach((b) => b.onclick = async () => {
      const id = b.dataset.receber;
      const valor = centavos(c.querySelector(`[data-valor-receber="${id}"]`).value);
      const venda = lista.find((p) => p.id === Number(id));
      if (!(valor >= 1 && valor <= venda.saldo_cents)) return toast(`Receba de R$ 0,01 até ${brl(venda.saldo_cents)}.`);
      b.disabled = true;
      try {
        const r = await api(`/api/vendas/pdv/${id}/receber`, { method: 'POST', body: { valor_cents: valor, forma: c.querySelector(`[data-forma-receber="${id}"]`).value } });
        toast(r.saldo_cents ? `Recebido. Ainda falta ${brl(r.saldo_cents)}.` : 'Saldo recebido: venda quitada.');
        entregar();
      } catch (err) { toast(err.message); b.disabled = false; }
    });
    c.querySelectorAll('[data-pronto]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { await api(`/api/vendas/pdv/${b.dataset.pronto}/pronto`, { method: 'POST' }); toast('Marcado como pronto para retirada.'); entregar(); }
      catch (err) { toast(err.message); b.disabled = false; }
    });
  }

  // ---------- Minha senha ----------
  // ---------- Produção (quadro, insumos, impressoras: public/js/producao.js) ----------
  const producao = () => Producao.abrir({ api, esc, brl, data: (s) => (s ? new Date(s.replace(' ', 'T')).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''),
    toast, abrirGaveta, fecharGaveta, conteudo: $('#conteudo'), produtosUrl: '/api/admin/produtos', semImportar: me.papel !== 'socio' });

  // ---------- Produtos: a vendedora cadastra e edita (sem excluir) ----------
  const reduzirFoto = (arquivo) => new Promise((ok, falha) => {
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

  let categoriasLoja = [];
  async function produtos() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/produtos');
    categoriasLoja = lista.map((p) => p.categoria);
    let termo = '';
    const linhas = () => {
      const t = semAcento(termo);
      const vis = lista.filter((p) => !t || semAcento(`${p.nome} ${p.categoria}`).includes(t));
      $('#lista-produtos').innerHTML = vis.length ? vis.map((p) => `<button type="button" class="card-pdv" data-produto="${p.id}">
        <div class="mini-foto">${foto(p.imagens[0])}</div><div class="nome">${esc(p.nome)}</div>
        <strong>${brl(p.preco_base_cents)}</strong><div class="suave" style="font-size:.78rem">${p.estoque === null ? 'sob demanda' : `${p.estoque} em estoque`}</div></button>`).join('')
        : '<div class="caixa vazio"><p class="suave">Nenhum produto encontrado.</p></div>';
    };
    c.innerHTML = `<div class="cabecalho"><h1>Produtos</h1><button class="btn" id="novo-produto"><span>+ Novo produto</span></button></div>
      <input id="busca-produtos" type="search" placeholder="Buscar produto" autocomplete="off" style="margin-bottom:1rem"><div class="grade-pdv" id="lista-produtos"></div>`;
    linhas();
    $('#busca-produtos').oninput = (e) => { termo = e.target.value; linhas(); };
    $('#lista-produtos').onclick = (e) => { const b = e.target.closest('[data-produto]'); if (b) formProduto(lista.find((p) => p.id === Number(b.dataset.produto))); };
    $('#novo-produto').onclick = () => formProduto(null);
  }

  // Mesma ficha do painel dos sócios (tamanhos, cores, promoção, fotos…), sem excluir nem os botões do ML/TikTok
  const formProduto = (p) => ProdutoForm.abrir(p, { api, esc, brl, toast, abrirGaveta, fecharGaveta, reduzirFoto, reaisTexto: (c) => (c === null || c === undefined ? '' : reaisInput(c)),
    categorias: () => categoriasLoja, aoMudar: produtos, canais: me.papel === 'socio', podeExcluir: me.papel === 'socio' });

  const ideias = () => Ideias.montar($('#conteudo'), { api, esc, toast, abrirGaveta, fecharGaveta, foto, semAcento, irParaProducao: () => irPara('producao'),
    formIdeia: (p, aoMudar) => ProdutoForm.abrir(p, { api, esc, brl, toast, abrirGaveta, fecharGaveta, reduzirFoto, reaisTexto: (c) => (c === null || c === undefined ? '' : reaisInput(c)),
      ideia: true, categorias: () => categoriasLoja, aoMudar, canais: false, podeExcluir: me.papel === 'socio' }) });

  // ---------- Perfil da vendedora: o que vendeu e o que recebeu ----------
  // Sócios: o perfil de cada vendedora (o que vendeu, o que recebeu e o repasse ajustável)
  let vendedoraSel = '';
  async function vendedoras() {
    const c = $('#conteudo');
    const lista = await api('/api/admin/vendedoras');
    if (!lista.length) { c.innerHTML = '<div class="cabecalho"><h1>Vendedoras</h1></div><div class="caixa vazio"><p class="suave">Nenhum acesso de revenda cadastrado (painel → Configurações).</p></div>'; return; }
    if (!lista.some((v) => String(v.id) === String(vendedoraSel))) vendedoraSel = lista[0].id;
    c.innerHTML = `<div class="cabecalho"><h1>Vendedoras</h1>
      <select id="sel-vendedora" style="width:auto">${lista.map((v) => `<option value="${v.id}" ${String(v.id) === String(vendedoraSel) ? 'selected' : ''}>${esc(v.nome)}${v.ativo ? '' : ' (inativa)'}</option>`).join('')}</select></div>
      <div id="perfil-corpo"></div>`;
    $('#sel-vendedora').onchange = (e) => { vendedoraSel = e.target.value; vendedoras(); };
    await PerfilVendedora.montar($('#perfil-corpo'), { esc, brl, api, toast, usuarioId: vendedoraSel, editavel: true });
  }

  async function perfil() {
    const c = $('#conteudo');
    c.innerHTML = `<div class="cabecalho"><h1>Meu perfil</h1></div><p class="ajuda" style="margin-top:-.8rem">${esc(me.nome)} · relatório das suas vendas e extrato do que você recebeu.</p><div id="perfil-corpo"><p class="carregando">Carregando…</p></div>`;
    await PerfilVendedora.montar($('#perfil-corpo'), { esc, brl, api, toast });
  }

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
