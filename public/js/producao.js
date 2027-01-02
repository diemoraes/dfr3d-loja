// Painel → Produção: quadro estilo Trello (arrastar e soltar), insumos e impressoras.
// Usa os utilitários do painel (admin.js), recebidos em Producao.abrir(ctx).
window.Producao = (() => {
  let ctx, dados, sub = 'quadro';
  const filtro = { busca: '', impressora: '', categoria: '' };
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const centavos = (v) => { const t = String(v ?? '').replace(/R\$/i, '').trim(); const n = Math.round(parseFloat(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) * 100); return Number.isFinite(n) ? n : NaN; };
  const reaisTexto = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));

  async function abrir(c) {
    ctx = c;
    dados = await ctx.api('/api/admin/producao');
    const { esc } = ctx;
    ctx.conteudo.innerHTML = `<div class="cabecalho"><h1>Produção</h1>
        <nav class="abas-prod">${[['quadro', '🗂️ Quadro'], ['insumos', '🧵 Insumos'], ['impressoras', '🖨️ Impressoras'], ['fornecedores', '🏭 Fornecedores'], ['relatorio', '📊 Vendas × produção']]
          .map(([k, v]) => `<button type="button" class="btn pequeno ${k === sub ? '' : 'contorno'}" data-sub="${k}"><span>${v}</span></button>`).join('')}</nav></div>
      <div id="sub-prod"></div>`;
    ctx.conteudo.querySelector('.abas-prod').onclick = (e) => { const b = e.target.closest('[data-sub]'); if (b) { sub = b.dataset.sub; abrir(ctx); } };
    ({ quadro, insumos, impressoras, fornecedores, relatorio }[sub])(ctx.conteudo.querySelector('#sub-prod'), esc);
  }
  const recarregar = () => abrir(ctx).catch((e) => ctx.toast(e.message));
  const nomeImpressora = (id) => dados.impressoras.find((i) => i.id === id)?.nome || '';
  const nomeInsumo = (i) => `${i.nome}${i.cor ? ` · ${i.cor}` : ''}`;
  const porUnidade = (u) => ({ g: 'por kg', m: 'por metro' }[u] || 'por unidade');
  /** Custo (centavos) de `quantidade` na unidade do insumo; o custo do filamento é por kg. */
  const custoDe = (insumo, quantidade) => (insumo?.custo_cents == null ? null : insumo.custo_cents * quantidade / (insumo.unidade === 'g' ? 1000 : 1));

  // ---------- Quadro ----------
  function visivel(c) {
    if (filtro.impressora && String(c.impressora_id || '') !== filtro.impressora) return false;
    if (filtro.categoria && c.categoria !== filtro.categoria) return false;
    return !filtro.busca || semAcento(`${c.titulo} ${c.cor} ${c.pedido_codigo} ${c.categoria}`).includes(semAcento(filtro.busca));
  }

  function cartaoHtml(c, esc) {
    const imp = nomeImpressora(c.impressora_id);
    return `<article class="cartao-prod" draggable="true" data-cartao="${c.id}" ${visivel(c) ? '' : 'hidden'}>
      ${c.coluna === 'prioridade' ? `<div class="ordem-prod"><span class="posicao" title="Posição na linha de produção">${c.ordem}º</span>
        <label>Prioridade <input type="number" min="1" max="9999" inputmode="numeric" data-prioridade="${c.id}" value="${c.prioridade_ordem ?? ''}" placeholder="auto" title="Número da prioridade (1 = primeiro). Vazio: segue a ordem de chegada." aria-label="Prioridade de ${esc(c.titulo)}"></label></div>` : ''}
      <div class="linha-titulo">${c.imagem ? `<img class="foto-cartao" src="${esc(c.imagem)}" alt="" loading="lazy" draggable="false" onerror="this.remove()">` : ''}<div class="titulo">${esc(c.titulo)}</div></div>
      <div class="etiquetas-prod">
        ${c.quantidade > 1 ? `<span>${c.quantidade}×</span>` : ''}${c.cor ? `<span>🎨 ${esc(c.cor)}</span>` : ''}${c.ams ? '<span>AMS</span>' : ''}
        ${c.tempo_min ? `<span>⏱ ${tempoTexto(c.tempo_min * c.quantidade)}</span>` : ''}${c.filamentos.some((f) => f.gramas) ? `<span>⚖ ${c.filamentos.reduce((s, f) => s + (f.gramas || 0), 0) * c.quantidade} g</span>` : ''}
        ${imp ? `<span class="imp">🖨️ ${esc(imp)}</span>` : ''}${c.pedido_codigo ? `<span class="ped">🧾 ${esc(c.pedido_codigo)}</span>` : ''}${dados.perdas[c.id] ? `<span class="ped">⚠ ${dados.perdas[c.id]} perdida(s)</span>` : ''}
        ${c.categoria ? `<span class="suave">${esc(c.categoria)}</span>` : ''}${c.destino === 'estoque' || c.destino === 'novo' ? `<span class="ped">📦 +${c.estoque_somado} no estoque</span>` : ''}</div>
      ${c.coluna !== 'pronto' || (!c.destino && !c.pedido_codigo) ? `<button type="button" class="btn pequeno contorno" data-concluir="${c.id}" style="margin-top:.5rem"><span>${c.coluna === 'pronto' ? '📦 Dar destino' : '✔ Concluir'}</span></button>` : ''}</article>`;
  }

  function quadro(el, esc) {
    const categorias = [...new Set(dados.cartoes.map((c) => c.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    el.innerHTML = `<div class="filtros-prod">
        <input id="f-busca" type="search" placeholder="Buscar peça, cor ou pedido" value="${esc(filtro.busca)}">
        <select id="f-imp"><option value="">Todas as impressoras</option>${dados.impressoras.map((i) => `<option value="${i.id}" ${String(i.id) === filtro.impressora ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select>
        <select id="f-cat"><option value="">Todas as categorias</option>${categorias.map((c) => `<option ${c === filtro.categoria ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        ${ctx.semImportar ? '' : '<button type="button" class="btn pequeno contorno" id="importar"><span>📥 Importar planilha</span></button>'}
      </div>
      <div class="quadro">${Object.entries(dados.colunas).map(([k, nome]) => {
        const lista = dados.cartoes.filter((c) => c.coluna === k);
        return `<section class="coluna-prod" data-coluna="${k}">
          <header><strong>${esc(nome)}</strong> <span class="suave" data-contador="${k}">${lista.filter(visivel).length}</span></header>
          <div class="lista-prod" data-lista="${k}">${lista.map((c) => cartaoHtml(c, esc)).join('')}</div>
          <button type="button" class="link-btn" data-novo="${k}">+ Adicionar peça</button></section>`;
      }).join('')}</div>
      <p class="ajuda"><b>Linha de produção:</b> as peças vendidas entram por ordem de chegada (a encomenda mais antiga é a 1ª). Para furar a fila, digite um número em <b>Prioridade</b> (1 = primeiro); as outras seguem depois. Arraste os cartões entre as colunas. Ao chegar em <b>Pronto</b>, os insumos da peça saem do estoque (e voltam se ela sair de lá).</p>`;

    const filtrar = () => {
      el.querySelectorAll('[data-cartao]').forEach((n) => { n.hidden = !visivel(dados.cartoes.find((c) => c.id === Number(n.dataset.cartao))); });
      el.querySelectorAll('[data-contador]').forEach((n) => { n.textContent = n.closest('.coluna-prod').querySelectorAll('[data-cartao]:not([hidden])').length; });
    };
    el.querySelector('#f-busca').oninput = (e) => { filtro.busca = e.target.value; filtrar(); };
    el.querySelector('#f-imp').onchange = (e) => { filtro.impressora = e.target.value; filtrar(); };
    el.querySelector('#f-cat').onchange = (e) => { filtro.categoria = e.target.value; filtrar(); };
    const bImp = el.querySelector('#importar'); if (bImp) bImp.onclick = importar;
    el.onclick = (e) => {
      if (e.target.closest('.ordem-prod')) return; // mexer na prioridade não abre o cartão
      const conc = e.target.closest('[data-concluir]');
      if (conc) return concluir(dados.cartoes.find((x) => x.id === Number(conc.dataset.concluir)));
      const novo = e.target.closest('[data-novo]');
      if (novo) return editarCartao({ coluna: novo.dataset.novo });
      const c = e.target.closest('[data-cartao]');
      if (c) editarCartao(dados.cartoes.find((x) => x.id === Number(c.dataset.cartao)));
    };

    el.onchange = async (e) => {
      const campo = e.target.closest('[data-prioridade]'); if (!campo) return;
      try { await ctx.api(`/api/admin/producao/cartoes/${campo.dataset.prioridade}`, { method: 'PUT', body: { prioridade_ordem: campo.value } }); }
      catch (err) { ctx.toast(err.message); }
      recarregar();
    };

    // Arrastar e soltar (HTML5). No celular, mude a coluna dentro do cartão.
    let arrastando = null;
    el.addEventListener('dragstart', (e) => {
      arrastando = e.target.closest('[data-cartao]'); if (!arrastando) return;
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', arrastando.dataset.cartao);
      requestAnimationFrame(() => arrastando?.classList.add('arrastando'));
    });
    el.addEventListener('dragend', () => { arrastando?.classList.remove('arrastando'); arrastando = null; });
    el.querySelectorAll('[data-lista]').forEach((lista) => {
      lista.addEventListener('dragover', (e) => {
        if (!arrastando) return;
        e.preventDefault();
        const depois = [...lista.querySelectorAll('[data-cartao]:not(.arrastando):not([hidden])')]
          .find((n) => e.clientY < n.getBoundingClientRect().top + n.offsetHeight / 2);
        if (depois) lista.insertBefore(arrastando, depois); else lista.append(arrastando);
      });
      lista.addEventListener('drop', async (e) => {
        e.preventDefault();
        const coluna = lista.dataset.lista;
        const solto = dados.cartoes.find((c) => c.id === Number(arrastando?.dataset.cartao));
        const ids = [...lista.querySelectorAll('[data-cartao]')].map((n) => Number(n.dataset.cartao));
        try { await ctx.api('/api/admin/producao/mover', { method: 'POST', body: { coluna, ids } }); }
        catch (err) { ctx.toast(err.message); }
        await recarregar();
        // Foi para "Imprimindo" sem impressora: pergunta onde está imprimindo
        if (coluna === 'imprimindo' && solto && !solto.impressora_id) escolherImpressora(dados.cartoes.find((c) => c.id === solto.id));
      });
    });
  }

  /** Concluir a peça: pergunta o destino (somar no estoque de um produto, pré-cadastro ou só concluir). */
  async function concluir(c) {
    if (!c) return;
    const { esc } = ctx;
    const enviar = async (corpo) => {
      try {
        const r = await ctx.api(`/api/admin/producao/cartoes/${c.id}/concluir`, { method: 'POST', body: corpo });
        ctx.fecharGaveta();
        ctx.toast(r.destino === 'estoque' ? `+${c.quantidade} no estoque.` : r.destino === 'novo' ? 'Pré-cadastro criado (inativo): complete em Produtos.' : 'Peça concluída.');
        recarregar();
      } catch (err) { ctx.toast(err.message); }
    };
    if (c.pedido_codigo) { // peça vendida: o destino é o pedido
      ctx.abrirGaveta(`<span class="etiqueta">Concluir</span><h2>${esc(c.titulo)}</h2>
        <p>Peça do pedido <b>${esc(c.pedido_codigo)}</b>: vai para Pronto e fica separada para o cliente (não mexe no estoque).</p>
        <div class="acoes-gaveta"><button class="btn" id="conc-ok"><span>✔ Concluir</span></button></div>`);
      document.querySelector('#conc-ok').onclick = () => enviar({});
      return;
    }
    const produtos = (await ctx.api(ctx.produtosUrl || '/api/admin/produtos')).filter((p) => !p.sob_demanda);
    const norm = semAcento(c.titulo.replace(/\s*\(.*\)\s*$/, ''));
    const sugerido = produtos.find((p) => semAcento(p.nome) === norm);
    ctx.abrirGaveta(`<span class="etiqueta">Concluir</span><h2>${esc(c.titulo)}</h2>
      <p>${c.quantidade} peça(s) prontas. Para onde elas vão?</p>
      <div class="campo"><label class="toggle"><input type="radio" name="destino" value="estoque" ${sugerido || produtos.length ? 'checked' : 'disabled'}> Somar no estoque de um produto cadastrado</label>
        <input id="conc-busca" type="search" placeholder="Buscar produto" value="${esc(sugerido?.nome || '')}" style="margin:.4rem 0">
        <select id="conc-produto" size="5" style="width:100%">${produtos.map((p) => `<option value="${p.id}" ${p.id === sugerido?.id ? 'selected' : ''}>${esc(p.nome)} (estoque ${p.estoque})</option>`).join('')}</select>
        ${produtos.length ? '' : '<div class="ajuda">Nenhum produto com estoque controlado. Use o pré-cadastro.</div>'}
        <div id="conc-combo-box" hidden style="margin-top:.5rem"><label for="conc-combo">Em qual tamanho e cor entra?</label><select id="conc-combo"></select></div></div>
      <div class="campo"><label class="toggle"><input type="radio" name="destino" value="novo" ${produtos.length ? '' : 'checked'}> Produto novo: criar um pré-cadastro (fica inativo, ajuste depois em Produtos)</label>
        <input id="conc-nome" value="${esc(c.titulo)}" maxlength="120" aria-label="Nome do pré-cadastro"></div>
      <div class="campo"><label class="toggle"><input type="radio" name="destino" value="nenhum"> Só concluir (sem mexer no estoque)</label></div>
      <div class="acoes-gaveta"><button class="btn" id="conc-ok"><span>✔ Concluir</span></button></div>`);
    // Produto com estoque por tamanho/cor: escolhe a combinação que recebe a peça (sugere a cor e o tamanho do cartão)
    const tamDoCartao = (c.titulo.match(/\(([^)]*)\)\s*$/) || [])[1] || '';
    const mostrarCombos = () => {
      const p = produtos.find((x) => x.id === Number(document.querySelector('#conc-produto').value));
      const chaves = Object.keys(p?.estoque_grade || {});
      const caixa = document.querySelector('#conc-combo-box');
      caixa.hidden = !chaves.length;
      if (!chaves.length) return;
      const ideal = chaves.find((k) => semAcento(k.split('|')[1]) === semAcento(c.cor) && semAcento(k.split('|')[0]) === semAcento(tamDoCartao))
        || chaves.find((k) => semAcento(k.split('|')[1]) === semAcento(c.cor) && c.cor) || chaves[0];
      document.querySelector('#conc-combo').innerHTML = chaves.map((k) => { const [t, cor] = k.split('|'); return `<option value="${esc(k)}" ${k === ideal ? 'selected' : ''}>${esc([t, cor].filter(Boolean).join(' · ') || 'Único')} (estoque ${p.estoque_grade[k]})</option>`; }).join('');
    };
    document.querySelector('#conc-produto').addEventListener('change', mostrarCombos);
    mostrarCombos();
    const filtrarLista = () => {
      const t = semAcento(document.querySelector('#conc-busca').value);
      document.querySelectorAll('#conc-produto option').forEach((o) => { o.hidden = Boolean(t) && !semAcento(o.textContent).includes(t); });
    };
    document.querySelector('#conc-busca').oninput = () => { document.querySelector('[name=destino][value=estoque]').checked = true; filtrarLista(); };
    document.querySelector('#conc-produto').onchange = () => { document.querySelector('[name=destino][value=estoque]').checked = true; };
    document.querySelector('#conc-nome').oninput = () => { document.querySelector('[name=destino][value=novo]').checked = true; };
    document.querySelector('#conc-ok').onclick = () => {
      const destino = document.querySelector('[name=destino]:checked')?.value;
      if (!destino) return ctx.toast('Escolha o destino.');
      if (destino === 'estoque' && !document.querySelector('#conc-produto').value) return ctx.toast('Escolha o produto.');
      const combo = !document.querySelector('#conc-combo-box').hidden ? document.querySelector('#conc-combo').value.split('|') : [];
      enviar({ destino, produto_id: Number(document.querySelector('#conc-produto').value) || null, nome: document.querySelector('#conc-nome').value, variacao: combo[0] || '', cor: combo[1] || '' });
    };
  }

  const MOTIVOS = ['Descolou da mesa', 'Spaghetti / falha no meio', 'Entupiu o bico', 'Acabou o filamento', 'Erro de fatiamento', 'Queda de energia', 'Quebrou no acabamento', 'Defeito visual'];

  function escolherImpressora(c) {
    if (!c) return;
    const { esc } = ctx;
    const ativas = dados.impressoras.filter((i) => i.ativo);
    ctx.abrirGaveta(`<span class="etiqueta">Imprimindo</span><h2>${esc(c.titulo)}</h2>
      <p>Em qual impressora esta peça está sendo impressa?</p>
      ${ativas.length ? `<div class="cards-resumo">${ativas.map((i) => `<button type="button" class="caixa" data-escolher="${i.id}"><strong>🖨️ ${esc(i.nome)}</strong>
          <div class="suave" style="font-size:.85rem">${dados.cartoes.some((x) => x.impressora_id === i.id && x.coluna === 'imprimindo') ? 'Já imprimindo outra peça' : 'Livre'}</div></button>`).join('')}</div>`
        : '<p class="ajuda">Nenhuma impressora cadastrada. Cadastre em 🖨️ Impressoras.</p>'}`);
    document.querySelector('#gaveta-conteudo').onclick = async (e) => {
      const b = e.target.closest('[data-escolher]'); if (!b) return;
      try { await ctx.api('/api/admin/producao/cartoes/' + c.id, { method: 'PUT', body: { impressora_id: Number(b.dataset.escolher) } }); ctx.fecharGaveta(); ctx.toast('Impressora definida.'); recarregar(); }
      catch (err) { ctx.toast(err.message); }
    };
  }

  /** Outro insumo da peça (argola, NFC…). Quantidade POR PEÇA; linhas antigas sem `por_peca` continuam sendo o total do cartão. */
  function linhaInsumo(i = {}, esc, tipo = '') {
    const opcoes = dados.insumos.filter((x) => (x.ativo || x.id === i.insumo_id) && x.tipo !== 'filamento');
    const escolhido = i.insumo_id || opcoes.find((x) => x.tipo === tipo)?.id;
    const total = i.insumo_id && !i.por_peca;
    return `<div class="linha-campos insumo-cartao" style="--cols:3;align-items:end" ${total ? 'data-total="1"' : ''}>
      <div class="campo" style="margin:0"><select name="ins">${opcoes.map((x) => `<option value="${x.id}" ${x.id === escolhido ? 'selected' : ''}>${esc(dados.tipos[x.tipo] || x.tipo)}: ${esc(nomeInsumo(x))}</option>`).join('')}</select></div>
      <div class="campo" style="margin:0"><input name="qtd" type="number" min="1" value="${i.quantidade || 1}" aria-label="Quantidade"><span class="suave" style="font-size:.78rem">${total ? 'no total do cartão' : 'por peça'}</span></div>
      <div><button type="button" class="link-btn" data-rm-ins>remover</button></div></div>`;
  }

  // Tempo: "2h30", "2h 30m", "2:30", "2,5" (horas) ou "150m" → minutos
  function lerTempo(t) {
    t = String(t || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!t) return '';
    let m = /^(\d+)(?:h|:)(\d{1,2})?m?(?:in)?$/.exec(t);
    if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
    m = /^(\d+)m(?:in)?$/.exec(t);
    if (m) return Number(m[1]);
    const h = Number(t.replace(',', '.').replace(/h$/, ''));
    return Number.isFinite(h) && h >= 0 ? Math.round(h * 60) : NaN;
  }
  const tempoTexto = (min) => (min === null || min === undefined || min === '' ? '' : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`);

  const filamentosDoEstoque = () => dados.insumos.filter((x) => x.tipo === 'filamento');
  function linhaFilamento(f = {}, esc) {
    return `<div class="linha-campos filamento-cartao" style="--cols:4;align-items:end">
      <div class="campo" style="margin:0"><input name="fcor" list="cores-prod" value="${esc(f.cor || '')}" placeholder="Cor"></div>
      <div class="campo" style="margin:0"><input name="fg" type="number" min="0" step="1" value="${f.gramas || ''}" placeholder="Gramas por peça"></div>
      <div class="campo" style="margin:0"><select name="fins" title="Filamento do estoque (desconta as gramas em Pronto)"><option value="">Sem baixa no estoque</option>
        ${filamentosDoEstoque().filter((x) => x.ativo || x.id === f.insumo_id).map((x) => `<option value="${x.id}" ${x.id === f.insumo_id ? 'selected' : ''}>${esc(nomeInsumo(x))}</option>`).join('')}</select></div>
      <div><button type="button" class="link-btn" data-rm-fil>remover</button></div></div>`;
  }

  /** Sugestões para o autocompletar: peças do quadro + produtos da loja; cores e categorias já usadas. */
  function sugestoes() {
    const unicos = (lista) => [...new Set(lista.map((x) => String(x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const cores = [];
    for (const c of dados.cartoes) { cores.push(...c.filamentos.map((f) => f.cor)); cores.push(...String(c.cor || '').split(/\s+e\s+|,|\//)); }
    for (const i of dados.insumos) cores.push(i.cor);
    for (const p of dados.produtos) cores.push(...String(p.cores || '').split(','));
    return {
      pecas: unicos([...dados.cartoes.map((c) => c.titulo), ...dados.produtos.map((p) => p.nome)]),
      cores: unicos(cores),
      categorias: unicos([...dados.cartoes.map((c) => c.categoria), ...dados.produtos.map((p) => p.categoria)]),
    };
  }

  function editarCartao(c) {
    const { esc } = ctx;
    const novo = !c.id;
    c = { titulo: '', quantidade: 1, cor: '', categoria: '', link: '', observacoes: '', pedido_codigo: '', impressora_id: null, insumos: [], filamentos: [], ams: false, tempo_min: null, repasse_cents: null, revenda_cents: null, ...c };
    // Peça importada só com o texto da cor ("Rosa e Preto"): vira um filamento por cor
    let filamentos = c.filamentos;
    if (!filamentos.length && c.cor) filamentos = c.cor.split(/\s+e\s+|,|\//).map((cor) => ({ cor: cor.trim() })).filter((f) => f.cor);
    const ams = c.ams || filamentos.length > 1;
    const sug = sugestoes();
    const opcoes = (lista) => lista.map((x) => `<option value="${esc(x)}">`).join('');
    ctx.abrirGaveta(`<span class="etiqueta">${novo ? 'Nova peça' : 'Peça'}</span><h2>${esc(c.titulo || 'Nova peça')}</h2>
      <form id="form-cartao" autocomplete="off">
        <datalist id="pecas-prod">${opcoes(sug.pecas)}</datalist><datalist id="cores-prod">${opcoes(sug.cores)}</datalist><datalist id="cats-prod">${opcoes(sug.categorias)}</datalist>
        <div class="campo"><label for="c-titulo">Peça</label><input id="c-titulo" value="${esc(c.titulo)}" list="pecas-prod" required placeholder="Comece a digitar…">
          <div class="ajuda" id="ajuda-titulo"></div></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="c-coluna">Etapa</label><select id="c-coluna">${Object.entries(dados.colunas).map(([k, v]) => `<option value="${k}" ${k === c.coluna ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
          <div class="campo"><label for="c-imp">Impressora</label><select id="c-imp"><option value="">—</option>${dados.impressoras.filter((i) => i.ativo || i.id === c.impressora_id).map((i) => `<option value="${i.id}" ${i.id === c.impressora_id ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select></div>
          <div class="campo"><label for="c-qtd">Quantidade</label><input id="c-qtd" type="number" min="1" value="${c.quantidade}"></div>
        </div>
        <div class="linha-campos">
          <div class="campo"><label for="c-cat">Categoria</label><input id="c-cat" value="${esc(c.categoria)}" list="cats-prod"></div>
          <div class="campo"><label for="c-tempo">Tempo de impressão por peça</label><input id="c-tempo" value="${tempoTexto(c.tempo_min)}" placeholder="Ex.: 2h30 ou 2,5"></div>
        </div>
        <div class="caixa" style="padding:1rem;margin-bottom:1rem">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap">
            <strong>Filamento</strong><label class="toggle"><input type="checkbox" id="c-ams" ${ams ? 'checked' : ''}> AMS (várias cores)</label></div>
          <div class="ajuda" style="margin:.3rem 0 .6rem">Cor e gramas <b>por peça</b> (o fatiador mostra). Escolhendo o filamento do estoque, as gramas × quantidade saem do estoque em Pronto.</div>
          <div id="filamentos-cartao">${(filamentos.length ? filamentos : [{}]).map((f) => linhaFilamento(f, esc)).join('')}</div>
          <button type="button" class="link-btn" id="add-fil" ${ams ? '' : 'hidden'}>+ adicionar cor</button>
          <div class="ajuda" id="resumo-fil"></div>
        </div>
        <div class="campo"><label for="c-link">Link do modelo <span class="suave">(MakerWorld, Printables…)</span></label>
          <div class="copiar"><input id="c-link" value="${esc(c.link)}" placeholder="https://">${c.link ? `<a class="btn pequeno contorno" href="${esc(c.link)}" target="_blank" rel="noopener"><span>Abrir ↗</span></a>` : ''}</div></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="c-rep">Repasse DFR (R$)</label><input id="c-rep" inputmode="decimal" value="${reaisTexto(c.repasse_cents)}"></div>
          <div class="campo"><label for="c-rev">Revenda (R$)</label><input id="c-rev" inputmode="decimal" value="${reaisTexto(c.revenda_cents)}"></div>
          <div class="campo"><label for="c-ped">Pedido</label><input id="c-ped" value="${esc(c.pedido_codigo)}" placeholder="DFR-… / REV-…"></div>
        </div>
        <div class="campo"><label for="c-obs">Observações</label><textarea id="c-obs" style="min-height:70px">${esc(c.observacoes)}</textarea></div>
        ${novo ? '' : `<div class="caixa" style="padding:1rem;margin-bottom:1rem" id="perdas-cartao">
          <strong>⚠️ Perdas</strong> <span class="suave" style="font-size:.85rem">(impressão que falhou: o filamento gasto sai do estoque)</span>
          <datalist id="motivos-prod">${[...new Set([...MOTIVOS, ...dados.motivos])].map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
          <div class="linha-campos" style="--cols:4;align-items:end;margin-top:.6rem">
            <div class="campo" style="margin:0"><label for="pd-pecas" class="suave">Peças perdidas</label><input id="pd-pecas" type="number" min="1" value="1"></div>
            <div class="campo" style="margin:0"><label for="pd-pct" class="suave">Chegou a imprimir (%)</label><input id="pd-pct" type="number" min="1" max="100" value="100"></div>
            <div class="campo" style="margin:0"><label for="pd-motivo" class="suave">Motivo</label><input id="pd-motivo" list="motivos-prod" placeholder="Ex.: descolou da mesa"></div>
            <div class="campo" style="margin:0"><label for="pd-imp" class="suave">Impressora</label><select id="pd-imp"><option value="">—</option>${dados.impressoras.map((i) => `<option value="${i.id}" ${i.id === c.impressora_id ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select></div>
          </div>
          <button type="button" class="btn pequeno contorno" id="pd-registrar" style="margin-top:.6rem"><span>Registrar perda</span></button>
          <div id="perdas-lista" style="margin-top:.6rem"></div>
        </div>`}
        <label>Outros insumos <span class="suave">(argola do chaveiro, tag NFC… quantidade <b>por peça</b>; sai do estoque em Pronto)</span></label>
        <div id="insumos-cartao">${c.insumos.map((i) => linhaInsumo(i, esc)).join('')}</div>
        ${dados.insumos.some((x) => x.tipo !== 'filamento') ? `<div style="display:flex;gap:1rem;flex-wrap:wrap">
            ${dados.insumos.some((x) => x.tipo === 'argola' && x.ativo) ? '<button type="button" class="link-btn" data-add-ins="argola">+ Argola</button>' : ''}
            ${dados.insumos.some((x) => x.tipo === 'nfc' && x.ativo) ? '<button type="button" class="link-btn" data-add-ins="nfc">+ NFC</button>' : ''}
            <button type="button" class="link-btn" data-add-ins="">+ Outro insumo</button></div>`
          : '<p class="ajuda">Cadastre argolas, tags NFC e outros em 🧵 Insumos para registrar o gasto aqui.</p>'}
        ${c.insumos_baixados ? '<p class="ajuda">✔ Os insumos desta peça já foram descontados do estoque.</p>' : ''}
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-cartao" style="margin-left:auto">Excluir peça</button>'}</div>
      </form>`);
    const $ = (s) => document.querySelector(s);
    const linhasFil = () => [...document.querySelectorAll('.filamento-cartao')];

    const resumir = () => {
      const qtd = Math.max(1, Number($('#c-qtd').value) || 1);
      const g = linhasFil().reduce((s, l) => s + (Number(l.querySelector('[name=fg]').value) || 0), 0);
      const t = lerTempo($('#c-tempo').value);
      // Custo do material por peça: filamentos do estoque (gramas × R$/kg) + outros insumos (total ÷ quantidade)
      const insumo = (id) => dados.insumos.find((x) => x.id === Number(id));
      let custo = 0, semCusto = false;
      for (const l of linhasFil()) {
        const gr = Number(l.querySelector('[name=fg]').value) || 0;
        if (!gr) continue;
        const v = custoDe(insumo(l.querySelector('[name=fins]').value), gr);
        if (v == null) semCusto = true; else custo += v;
      }
      for (const l of document.querySelectorAll('.insumo-cartao')) {
        const v = custoDe(insumo(l.querySelector('[name=ins]').value), Number(l.querySelector('[name=qtd]').value) || 0);
        if (v != null) custo += l.dataset.total ? v / qtd : v;
      }
      $('#resumo-fil').textContent = [g && `${g} g por peça`, g && qtd > 1 && `${g * qtd} g no total`, Number.isFinite(t) && t && qtd > 1 && `tempo total ${tempoTexto(t * qtd)}`,
        custo > 0 && `material ≈ ${ctx.brl(Math.round(custo))} por peça${qtd > 1 ? ` (${ctx.brl(Math.round(custo * qtd))} no total)` : ''}${semCusto ? ' — falta o custo de alguma cor' : ''}`].filter(Boolean).join(' · ');
    };
    $('#form-cartao').addEventListener('input', resumir); $('#form-cartao').addEventListener('change', resumir); resumir();

    $('#c-ams').onchange = (e) => {
      $('#add-fil').hidden = !e.target.checked;
      if (!e.target.checked) linhasFil().slice(1).forEach((l) => l.remove()); // sem AMS: uma cor só
      resumir();
    };
    $('#add-fil').onclick = () => { if (linhasFil().length >= 16) return ctx.toast('No máximo 16 cores.'); $('#filamentos-cartao').insertAdjacentHTML('beforeend', linhaFilamento({}, esc)); };
    $('#filamentos-cartao').onclick = (e) => {
      const b = e.target.closest('[data-rm-fil]'); if (!b) return;
      if (linhasFil().length > 1) b.closest('.filamento-cartao').remove(); else b.closest('.filamento-cartao').querySelectorAll('input, select').forEach((x) => { x.value = ''; });
      resumir();
    };
    // Filamento do estoque escolhido: preenche a cor se estiver vazia
    $('#filamentos-cartao').onchange = (e) => {
      if (e.target.name !== 'fins' || !e.target.value) return;
      const ins = dados.insumos.find((x) => x.id === Number(e.target.value));
      const cor = e.target.closest('.filamento-cartao').querySelector('[name=fcor]');
      if (ins && !cor.value) cor.value = ins.cor || ins.nome;
    };

    // Autocompletar da peça: escolhendo uma que já existe, copia os dados que estiverem vazios
    $('#c-titulo').addEventListener('change', () => {
      const nome = $('#c-titulo').value.trim().toLowerCase();
      if (!nome) return;
      const igual = dados.cartoes.filter((x) => x.id !== c.id && x.titulo.toLowerCase() === nome).sort((a, b) => b.id - a.id)[0];
      const produto = dados.produtos.find((p) => p.nome.toLowerCase() === nome);
      if (!igual && !produto) { $('#ajuda-titulo').textContent = ''; return; }
      const vazio = (sel) => !$(sel).value.trim();
      const por = (sel, v) => { if (v && vazio(sel)) $(sel).value = v; };
      por('#c-cat', igual?.categoria || produto?.categoria);
      if (igual) {
        por('#c-link', igual.link); por('#c-tempo', tempoTexto(igual.tempo_min)); por('#c-rep', reaisTexto(igual.repasse_cents)); por('#c-rev', reaisTexto(igual.revenda_cents));
        const semFilamento = linhasFil().every((l) => !l.querySelector('[name=fcor]').value && !l.querySelector('[name=fg]').value);
        const fil = igual.filamentos.length ? igual.filamentos : String(igual.cor || '').split(/\s+e\s+|,|\//).map((cor) => ({ cor: cor.trim() })).filter((f) => f.cor);
        if (!document.querySelector('.insumo-cartao') && igual.insumos.length) {
          $('#insumos-cartao').innerHTML = igual.insumos.map((i) => linhaInsumo(i.por_peca ? i : { ...i, por_peca: true, quantidade: Math.max(1, Math.round(i.quantidade / (igual.quantidade || 1))) }, esc)).join('');
        }
        if (semFilamento && fil.length) {
          $('#filamentos-cartao').innerHTML = fil.map((f) => linhaFilamento(f, esc)).join('');
          $('#c-ams').checked = igual.ams || fil.length > 1; $('#add-fil').hidden = !$('#c-ams').checked;
        }
      }
      $('#ajuda-titulo').textContent = igual ? '✔ Dados copiados da última vez que esta peça foi feita (só os campos vazios).' : '✔ Produto da loja: categoria preenchida.';
      resumir();
    });

    // Perdas do cartão
    const carregarPerdas = async () => {
      const lista = await ctx.api(`/api/admin/producao/cartoes/${c.id}/perdas`);
      $('#perdas-lista').innerHTML = lista.length ? lista.map((p) => `<div style="font-size:.88rem;display:flex;gap:.5rem;justify-content:space-between;border-top:1px solid var(--linha);padding:.35rem 0">
          <span>${ctx.data(p.criado_em)} · <b>${p.pecas} peça(s)</b>${p.percentual < 100 ? ` a ${p.percentual}%` : ''} · ${p.gramas} g · ${ctx.brl(p.custo_cents)}${p.motivo ? ` · ${esc(p.motivo)}` : ''}${p.impressora ? ` · 🖨️ ${esc(p.impressora)}` : ''}</span>
          <button type="button" class="link-btn" data-rm-perda="${p.id}" title="Lançada por engano: apaga e devolve o filamento">desfazer</button></div>`).join('') : '<span class="suave" style="font-size:.85rem">Nenhuma perda registrada.</span>';
    };
    if (!novo) {
      carregarPerdas().catch((e) => ctx.toast(e.message));
      $('#pd-registrar').onclick = async () => {
        try {
          const r = await ctx.api(`/api/admin/producao/cartoes/${c.id}/perdas`, { method: 'POST',
            body: { pecas: $('#pd-pecas').value, percentual: $('#pd-pct').value, motivo: $('#pd-motivo').value, impressora_id: $('#pd-imp').value || null } });
          ctx.toast(`Perda registrada (${r.gramas} g de filamento).`); $('#pd-motivo').value = '';
          carregarPerdas(); dados.perdas[c.id] = (dados.perdas[c.id] || 0) + Number($('#pd-pecas').value);
        } catch (err) { ctx.toast(err.message); }
      };
      $('#perdas-lista').onclick = async (e) => {
        const b = e.target.closest('[data-rm-perda]'); if (!b || !confirm('Desfazer esta perda? O filamento volta para o estoque.')) return;
        try { await ctx.api('/api/admin/producao/perdas/' + b.dataset.rmPerda, { method: 'DELETE' }); carregarPerdas(); } catch (err) { ctx.toast(err.message); }
      };
    }

    $('#form-cartao').addEventListener('click', (e) => {
      const b = e.target.closest('[data-add-ins]'); if (!b) return;
      $('#insumos-cartao').insertAdjacentHTML('beforeend', linhaInsumo({}, esc, b.dataset.addIns)); resumir();
    });
    $('#insumos-cartao').onclick = (e) => { const b = e.target.closest('[data-rm-ins]'); if (b) b.closest('.insumo-cartao').remove(); };
    $('#form-cartao').onsubmit = async (e) => {
      e.preventDefault();
      const tempo = lerTempo($('#c-tempo').value);
      if (Number.isNaN(tempo)) return ctx.toast('Tempo inválido. Use, por exemplo, 2h30, 2:30 ou 2,5.');
      if ($('#c-coluna').value === 'imprimindo' && !$('#c-imp').value) return ctx.toast('Escolha em qual impressora a peça está imprimindo.');
      const corpo = { titulo: $('#c-titulo').value, coluna: $('#c-coluna').value, impressora_id: $('#c-imp').value || null, quantidade: $('#c-qtd').value,
        categoria: $('#c-cat').value, link: $('#c-link').value.trim(), repasse: $('#c-rep').value, revenda: $('#c-rev').value,
        pedido_codigo: $('#c-ped').value, observacoes: $('#c-obs').value, tempo_min: tempo, ams: $('#c-ams').checked, cor: '',
        filamentos: linhasFil().map((l) => ({ cor: l.querySelector('[name=fcor]').value.trim(), gramas: l.querySelector('[name=fg]').value, insumo_id: l.querySelector('[name=fins]').value || null })),
        insumos: [...document.querySelectorAll('.insumo-cartao')].map((l) => ({ insumo_id: l.querySelector('[name=ins]').value, quantidade: l.querySelector('[name=qtd]').value, por_peca: !l.dataset.total })) };
      try {
        await ctx.api(novo ? '/api/admin/producao/cartoes' : '/api/admin/producao/cartoes/' + c.id, { method: novo ? 'POST' : 'PUT', body: corpo });
        ctx.toast(novo ? 'Peça criada.' : 'Peça salva.'); ctx.fecharGaveta(); recarregar();
      } catch (err) { ctx.toast(err.message); }
    };
    $('#excluir-cartao')?.addEventListener('click', async () => {
      if (!confirm(`Excluir "${c.titulo}" do quadro?`)) return;
      try { await ctx.api('/api/admin/producao/cartoes/' + c.id, { method: 'DELETE' }); ctx.fecharGaveta(); recarregar(); } catch (err) { ctx.toast(err.message); }
    });
  }

  function importar() {
    ctx.abrirGaveta(`<span class="etiqueta">Importar</span><h2>Planilha do Google</h2>
      <p>Cada linha vira uma peça no quadro, com a categoria da seção, link, quantidade, cor e os valores de repasse e revenda.</p>
      <ul class="ajuda"><li>Com impressora na coluna “Feito”: vai para <b>Pronto</b>, e a impressora é cadastrada se ainda não existir.</li>
        <li>Entram em <b>Ideias de Impressão</b> (menu ao lado), para você enviar à produção quando quiser.</li>
        <li>Peças que já estão no quadro (mesmo nome e categoria) são puladas — pode importar de novo sem duplicar.</li></ul>
      <form id="form-importar"><div class="campo"><label for="url-planilha">Link da planilha</label>
        <input id="url-planilha" required placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=0"></div>
        <p class="ajuda">A planilha precisa estar compartilhada como “Qualquer pessoa com o link pode ver”.</p>
        <div class="acoes-gaveta"><button class="btn" id="btn-importar"><span>Importar</span></button></div></form>`);
    document.querySelector('#form-importar').onsubmit = async (e) => {
      e.preventDefault();
      const b = document.querySelector('#btn-importar'); b.disabled = true;
      try {
        const r = await ctx.api('/api/admin/producao/importar', { method: 'POST', body: { url: document.querySelector('#url-planilha').value.trim() } });
        ctx.toast(`${r.criados} peça(s) importada(s)${r.repetidos ? `, ${r.repetidos} já existiam` : ''}.`);
        ctx.fecharGaveta(); recarregar();
      } catch (err) { ctx.toast(err.message); b.disabled = false; }
    };
  }

  // ---------- Insumos ----------
  const nomeLoja = (i) => dados.fornecedores.find((f) => f.id === i.fornecedor_id)?.nome || '';

  function insumos(el, esc) {
    const padrao = dados.insumos.filter((i) => i.ativo && i.na_venda === 2);
    const custoPadrao = Math.round(padrao.reduce((s, i) => s + KitVenda.custoDe(i, 1), 0));
    el.innerHTML = `<div class="cabecalho" style="margin-bottom:1rem"><span class="suave">Filamentos, argolas, sacos, embalagens e tudo que a produção gasta.</span>
        <button class="btn pequeno" id="novo-insumo"><span>+ Novo insumo</span></button></div>
      <div class="caixa" style="padding:1rem">
        <strong>📦 Kit de cada venda:</strong> ${padrao.length ? `${padrao.map((i) => esc(nomeInsumo(i))).join(' + ')} = <b>${ctx.brl(custoPadrao)}</b> por venda
          ${padrao.some((i) => i.custo_cents == null) ? '<span class="suave">(falta o custo de algum item)</span>' : ''}` : '<span class="suave">nenhum item marcado como "Vai em toda venda".</span>'}
        <div class="ajuda">Use esse valor para compor o preço. No PDV e no pedido, esses itens já vêm marcados; os de "Escolher na venda" aparecem para tocar.</div></div>
      ${dados.insumos.length ? `<div class="tabela-wrap"><table><thead><tr><th>Insumo</th><th>Tipo</th><th>Estoque</th><th>Mínimo</th><th>Custo</th></tr></thead><tbody>
        ${dados.insumos.map((i) => `<tr data-insumo="${i.id}" ${i.ativo ? '' : 'style="opacity:.5"'}>
          <td><strong>${esc(i.nome)}</strong>${i.marca ? ` <span class="suave">· ${esc(i.marca)}</span>` : ''}${i.cor ? ` <span class="suave">· ${esc(i.cor)}${i.cor_nome ? ` (${esc(i.cor_nome)})` : ''}</span>` : (i.cor_nome ? ` <span class="suave">· ${esc(i.cor_nome)}</span>` : '')}${nomeLoja(i) ? `<div class="suave" style="font-size:.8rem">🏪 ${esc(nomeLoja(i))}</div>` : ''}${i.observacoes ? `<div class="suave" style="font-size:.8rem">${esc(i.observacoes)}</div>` : ''}</td>
          <td>${esc(dados.tipos[i.tipo] || i.tipo)}${i.na_venda ? `<div class="suave" style="font-size:.78rem">📦 ${i.na_venda === 2 ? 'toda venda' : 'na venda'}</div>` : ''}</td>
          <td><strong ${i.estoque <= i.estoque_minimo ? 'class="vermelho"' : ''}>${i.estoque.toLocaleString('pt-BR')} ${esc(i.unidade)}</strong>${i.estoque <= i.estoque_minimo ? ' ⚠️' : ''}</td>
          <td>${i.estoque_minimo.toLocaleString('pt-BR')} ${esc(i.unidade)}</td>
          <td>${i.custo_cents == null ? '<span class="suave">—</span>' : `${ctx.brl(i.custo_cents)} <span class="suave">${porUnidade(i.unidade)}</span>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhum insumo cadastrado ainda.</p></div>'}`;
    el.querySelector('#novo-insumo').onclick = () => editarInsumo({});
    el.querySelectorAll('[data-insumo]').forEach((tr) => tr.onclick = () => editarInsumo(dados.insumos.find((i) => i.id === Number(tr.dataset.insumo))));
  }

  function editarInsumo(i) {
    const { esc, brl } = ctx;
    const novo = !i.id;
    i = { nome: '', tipo: 'filamento', cor: '', marca: '', cor_nome: '', fornecedor_id: null, unidade: 'g', estoque: 0, estoque_minimo: 0, observacoes: '', ativo: 1, custo_cents: null, na_venda: 0, ...i };
    const unicos = (l) => [...new Set(l.map((x) => String(x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const opcoes = (l) => unicos(l).map((x) => `<option value="${esc(x)}">`).join('');
    // Quantidade da compra: filamento em kg (guardado em gramas); os outros na própria unidade
    const unCompra = (u) => ({ g: 'kg', un: 'unidades', m: 'metros' }[u]);
    ctx.abrirGaveta(`<span class="etiqueta">${novo ? 'Novo insumo' : 'Insumo'}</span><h2>${esc(i.nome || 'Novo insumo')}</h2>
      <form id="form-insumo" autocomplete="off">
        <datalist id="ins-nomes">${opcoes(dados.insumos.map((x) => x.nome))}</datalist>
        <datalist id="ins-cores">${opcoes([...dados.insumos.map((x) => x.cor), ...sugestoes().cores])}</datalist>
        <datalist id="ins-marcas">${opcoes(dados.insumos.map((x) => x.marca))}</datalist>
        <datalist id="ins-obs">${opcoes(dados.insumos.map((x) => x.observacoes))}</datalist>
        <datalist id="ins-forn">${opcoes(dados.fornecedores.filter((f) => f.ativo).map((f) => f.nome))}</datalist>
        <div class="campo"><label for="i-nome">Nome</label><input id="i-nome" value="${esc(i.nome)}" list="ins-nomes" placeholder="Ex.: PLA Voolt3D, Argola 25mm, Saco 10x15" required></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="i-tipo">Tipo</label><select id="i-tipo">${Object.entries(dados.tipos).map(([k, v]) => `<option value="${k}" ${k === i.tipo ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="campo"><label for="i-cor">Cor</label><input id="i-cor" value="${esc(i.cor)}" list="ins-cores"></div>
          <div class="campo"><label for="i-uni">Unidade</label><select id="i-uni">${Object.entries(dados.unidades).map(([k, v]) => `<option value="${k}" ${k === i.unidade ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        </div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="i-marca">Marca</label><input id="i-marca" value="${esc(i.marca)}" list="ins-marcas" placeholder="Ex.: Voolt3D, Bambu Lab"></div>
          <div class="campo"><label for="i-cor-nome">Nome da cor</label><input id="i-cor-nome" value="${esc(i.cor_nome)}" placeholder="Como vem na embalagem (ex.: Jade White)"></div>
          <div class="campo"><label for="i-forn">Loja onde comprou <span class="suave">(fornecedor)</span></label><input id="i-forn" value="${esc(nomeLoja(i))}" list="ins-forn" placeholder="Comece a digitar…"></div>
        </div>
        <div class="caixa" style="padding:1rem;margin-bottom:1rem">
          <strong>🛒 Registrar compra</strong> <span class="suave" style="font-size:.85rem">(soma ao estoque e atualiza o custo médio)</span>
          <div class="linha-campos" style="--cols:3;margin-top:.6rem">
            <div class="campo"><label for="cp-qtd">Quantidade comprada (<span id="cp-un">${unCompra(i.unidade)}</span>)</label><input id="cp-qtd" inputmode="decimal" placeholder="${i.unidade === 'g' ? 'Ex.: 3 (3 rolos de 1 kg)' : 'Ex.: 100'}"></div>
            <div class="campo"><label for="cp-valor">Valor pago no total (R$)</label><input id="cp-valor" inputmode="decimal" placeholder="Ex.: 359,70"></div>
            <div class="campo"><label for="cp-forn">Fornecedor <span class="suave">(opcional; nome novo entra no cadastro)</span></label><input id="cp-forn" value="${esc(nomeLoja(i))}" list="ins-forn" placeholder="Comece a digitar…"></div>
          </div>
          <div class="ajuda" id="cp-resumo"></div>
          <div id="compras-lista"></div>
        </div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="i-est">Estoque atual (${esc(i.unidade)})</label><input id="i-est" type="number" value="${i.estoque}"><div class="ajuda">Use para acertar o estoque (ex.: depois de contar).</div></div>
          <div class="campo"><label for="i-custo">Custo (R$) <span class="suave" id="i-custo-un">${porUnidade(i.unidade)}</span></label><input id="i-custo" inputmode="decimal" value="${reaisTexto(i.custo_cents)}" placeholder="calculado pelas compras"></div>
          <div class="campo"><label for="i-min">Avisar abaixo de</label><input id="i-min" type="number" min="0" value="${i.estoque_minimo}"></div>
        </div>
        <div class="campo"><label for="i-venda">📦 Na venda</label><select id="i-venda">${Object.entries(dados.na_venda).map(([k, v]) => `<option value="${k}" ${Number(k) === (i.na_venda || 0) ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <div class="ajuda">Sacola, cartão de visita, cartão de agradecimento…: "Vai em toda venda" já vem marcado no PDV e no pedido.</div></div>
        <div class="campo"><label for="i-obs">Observações</label><input id="i-obs" value="${esc(i.observacoes)}" list="ins-obs" placeholder="Material, detalhes…"></div>
        <label class="toggle"><input type="checkbox" id="i-ativo" ${i.ativo ? 'checked' : ''}> Em uso</label>
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-insumo" style="margin-left:auto">Excluir</button>'}</div>
      </form>`);
    const $ = (s) => document.querySelector(s);
    const numero = (v) => Number(String(v || '').replace(',', '.'));
    const qtdBase = () => { const q = numero($('#cp-qtd').value); return $('#i-uni').value === 'g' ? Math.round(q * 1000) : Math.round(q); };
    const resumoCompra = () => {
      const q = numero($('#cp-qtd').value), v = centavos($('#cp-valor').value);
      $('#cp-resumo').textContent = q > 0 && v >= 0 ? `≈ ${brl(Math.round(v / q))} ${porUnidade($('#i-uni').value)} nesta compra` : '';
    };
    $('#cp-qtd').oninput = resumoCompra; $('#cp-valor').oninput = resumoCompra;
    const trocarUnidade = () => { const u = $('#i-uni').value; $('#i-custo-un').textContent = porUnidade(u); $('#cp-un').textContent = unCompra(u); resumoCompra(); };
    $('#i-uni').onchange = trocarUnidade;
    $('#i-tipo').onchange = (e) => {
      if (e.target.value === 'filamento') { $('#i-uni').value = 'g'; trocarUnidade(); }
      else if (['saco', 'embalagem', 'cartao'].includes(e.target.value)) { $('#i-uni').value = 'un'; trocarUnidade(); if ($('#i-venda').value === '0') $('#i-venda').value = '1'; }
    };
    // Nome já usado: sugere tipo/unidade/marca do insumo parecido
    $('#i-nome').addEventListener('change', () => {
      const igual = dados.insumos.find((x) => x.id !== i.id && x.nome.toLowerCase() === $('#i-nome').value.trim().toLowerCase());
      if (!igual || !novo) return;
      $('#i-tipo').value = igual.tipo; $('#i-uni').value = igual.unidade; if (!$('#i-obs').value) $('#i-obs').value = igual.observacoes || '';
      if (!$('#i-min').value || $('#i-min').value === '0') $('#i-min').value = igual.estoque_minimo; trocarUnidade();
    });
    if (!novo) ctx.api(`/api/admin/producao/insumos/${i.id}/compras`).then((lista) => {
      if (!lista.length) return;
      const qtdTexto = (c) => (i.unidade === 'g' ? `${(c.quantidade / 1000).toLocaleString('pt-BR')} kg` : `${c.quantidade} ${i.unidade}`);
      $('#compras-lista').innerHTML = `<div class="suave" style="font-size:.85rem;margin-top:.6rem">Últimas compras</div>${lista.map((c) => `<div style="font-size:.88rem">${ctx.data(c.criado_em)} · ${qtdTexto(c)} · <strong>${brl(c.valor_cents)}</strong>${c.fornecedor ? ` · ${esc(c.fornecedor)}` : ''}</div>`).join('')}`;
    }).catch(() => {});
    $('#form-insumo').onsubmit = async (e) => {
      e.preventDefault();
      const temCompra = $('#cp-qtd').value.trim() || $('#cp-valor').value.trim();
      if (temCompra && (!(qtdBase() > 0) || !Number.isFinite(centavos($('#cp-valor').value)))) return ctx.toast('Na compra, informe a quantidade e o valor pago.');
      const corpo = { custo: $('#i-custo').value, nome: $('#i-nome').value, tipo: $('#i-tipo').value, cor: $('#i-cor').value, marca: $('#i-marca').value, cor_nome: $('#i-cor-nome').value, fornecedor: $('#i-forn').value, unidade: $('#i-uni').value,
        estoque: Number($('#i-est').value || 0), estoque_minimo: $('#i-min').value, observacoes: $('#i-obs').value, ativo: $('#i-ativo').checked, na_venda: $('#i-venda').value };
      try {
        const r = await ctx.api(novo ? '/api/admin/producao/insumos' : '/api/admin/producao/insumos/' + i.id, { method: novo ? 'POST' : 'PUT', body: corpo });
        if (temCompra) await ctx.api(`/api/admin/producao/insumos/${novo ? r.id : i.id}/compras`, { method: 'POST',
          body: { quantidade: qtdBase(), valor: $('#cp-valor').value, fornecedor: $('#cp-forn').value || $('#i-forn').value } });
        ctx.toast(temCompra ? 'Compra registrada.' : 'Insumo salvo.'); ctx.fecharGaveta(); recarregar();
      } catch (err) { ctx.toast(err.message); }
    };
    $('#excluir-insumo')?.addEventListener('click', async () => {
      if (!confirm(`Excluir "${i.nome}"?`)) return;
      try { await ctx.api('/api/admin/producao/insumos/' + i.id, { method: 'DELETE' }); ctx.fecharGaveta(); recarregar(); } catch (err) { ctx.toast(err.message); }
    });
  }

  // ---------- Fornecedores ----------
  function fornecedores(el, esc) {
    const { brl } = ctx;
    el.innerHTML = `<div class="cabecalho" style="margin-bottom:1rem"><span class="suave">De quem compramos filamento, argolas, sacolas e os outros insumos.</span>
        <button class="btn pequeno" id="novo-forn"><span>+ Novo fornecedor</span></button></div>
      ${dados.fornecedores.length ? `<div class="tabela-wrap"><table><thead><tr><th>Fornecedor</th><th>Contato</th><th>Compras</th><th>Total comprado</th><th>Última compra</th></tr></thead><tbody>
        ${dados.fornecedores.map((f) => `<tr data-forn="${f.id}" ${f.ativo ? '' : 'style="opacity:.5"'}>
          <td><strong>${esc(f.nome)}</strong>${f.documento ? `<div class="suave" style="font-size:.8rem">${esc(f.documento)}</div>` : ''}${f.endereco ? `<div class="suave" style="font-size:.8rem">📍 ${esc(f.endereco)}</div>` : ''}</td>
          <td>${esc([f.contato, f.telefone, f.email].filter(Boolean).join(' · '))}</td>
          <td>${f.compras}</td><td><strong>${brl(f.total_cents)}</strong></td><td>${f.ultima_compra ? ctx.data(f.ultima_compra) : '<span class="suave">—</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhum fornecedor cadastrado. Eles também entram aqui ao registrar uma compra com um nome novo.</p></div>'}`;
    el.querySelector('#novo-forn').onclick = () => editarFornecedor({});
    el.querySelectorAll('[data-forn]').forEach((tr) => tr.onclick = () => editarFornecedor(dados.fornecedores.find((f) => f.id === Number(tr.dataset.forn))));
  }

  function editarFornecedor(f) {
    const { esc, brl } = ctx;
    const novo = !f.id;
    f = { nome: '', contato: '', telefone: '', email: '', site: '', documento: '', endereco: '', observacoes: '', ativo: 1, ...f };
    const zap = String(f.telefone || '').replace(/\D/g, '');
    ctx.abrirGaveta(`<span class="etiqueta">${novo ? 'Novo fornecedor' : 'Fornecedor'}</span><h2>${esc(f.nome || 'Novo fornecedor')}</h2>
      <form id="form-forn">
        <div class="linha-campos">
          <div class="campo"><label for="f-nome">Nome</label><input id="f-nome" value="${esc(f.nome)}" placeholder="Ex.: Voolt3D, Loja X" required></div>
          <div class="campo"><label for="f-doc">CNPJ / CPF <span class="suave">(opcional)</span></label><input id="f-doc" value="${esc(f.documento)}"></div>
        </div>
        <div class="linha-campos">
          <div class="campo"><label for="f-contato">Contato</label><input id="f-contato" value="${esc(f.contato)}" placeholder="Nome de quem atende"></div>
          <div class="campo"><label for="f-tel">WhatsApp / telefone</label><div class="copiar"><input id="f-tel" value="${esc(f.telefone)}" inputmode="tel">${zap ? `<a class="btn pequeno contorno" href="https://wa.me/${zap.length <= 11 ? '55' + zap : zap}" target="_blank" rel="noopener"><span>WhatsApp ↗</span></a>` : ''}</div></div>
        </div>
        <div class="linha-campos">
          <div class="campo"><label for="f-email">E-mail</label><input id="f-email" type="email" value="${esc(f.email)}"></div>
          <div class="campo"><label for="f-site">Site / loja</label><div class="copiar"><input id="f-site" value="${esc(f.site)}" placeholder="https://">${f.site ? `<a class="btn pequeno contorno" href="${esc(f.site)}" target="_blank" rel="noopener"><span>Abrir ↗</span></a>` : ''}</div></div>
        </div>
        <div class="campo"><label for="f-end">Endereço físico</label><div class="copiar"><input id="f-end" value="${esc(f.endereco)}" placeholder="Rua, número, bairro, cidade – UF, CEP" autocomplete="street-address">${f.endereco ? `<a class="btn pequeno contorno" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(f.endereco)}" target="_blank" rel="noopener"><span>Mapa ↗</span></a>` : ''}</div></div>
        <div class="campo"><label for="f-obs">Observações</label><textarea id="f-obs" style="min-height:60px" placeholder="Prazo de entrega, frete, desconto…">${esc(f.observacoes)}</textarea></div>
        <label class="toggle"><input type="checkbox" id="f-ativo" ${f.ativo ? 'checked' : ''}> Ativo</label>
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-forn" style="margin-left:auto">Excluir</button>'}</div>
      </form>
      ${novo ? '' : `<h3 style="margin-top:1.5rem">Compras ${f.compras ? `<span class="suave" style="font-size:.9rem">· ${f.compras} · ${brl(f.total_cents)}</span>` : ''}</h3><div id="forn-compras"><p class="carregando">Carregando…</p></div>`}`);
    const $ = (s) => document.querySelector(s);
    if (!novo) ctx.api(`/api/admin/producao/fornecedores/${f.id}/compras`).then((lista) => {
      $('#forn-compras').innerHTML = lista.length ? lista.map((c) => `<div style="font-size:.9rem;border-top:1px solid var(--linha);padding:.35rem 0">${ctx.data(c.criado_em)} · ${esc(c.nome)}${c.cor ? ` ${esc(c.cor)}` : ''} ·
        ${c.unidade === 'g' ? `${(c.quantidade / 1000).toLocaleString('pt-BR')} kg` : `${c.quantidade} ${esc(c.unidade)}`} · <strong>${brl(c.valor_cents)}</strong></div>`).join('') : '<p class="suave">Nenhuma compra registrada.</p>';
    }).catch((e) => ctx.toast(e.message));
    $('#form-forn').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { nome: $('#f-nome').value, documento: $('#f-doc').value, contato: $('#f-contato').value, endereco: $('#f-end').value, telefone: $('#f-tel').value,
        email: $('#f-email').value.trim(), site: $('#f-site').value.trim(), observacoes: $('#f-obs').value, ativo: $('#f-ativo').checked };
      try { await ctx.api(novo ? '/api/admin/producao/fornecedores' : '/api/admin/producao/fornecedores/' + f.id, { method: novo ? 'POST' : 'PUT', body: corpo }); ctx.fecharGaveta(); recarregar(); }
      catch (err) { ctx.toast(err.message); }
    };
    $('#excluir-forn')?.addEventListener('click', async () => {
      if (!confirm(`Excluir "${f.nome}"?`)) return;
      try { await ctx.api('/api/admin/producao/fornecedores/' + f.id, { method: 'DELETE' }); ctx.fecharGaveta(); recarregar(); } catch (err) { ctx.toast(err.message); }
    });
  }

  // ---------- Relatório vendas × produção ----------
  let periodo = null;
  async function relatorio(el, esc) {
    const { brl } = ctx;
    const hoje = dados.agora.slice(0, 10);
    periodo ||= { de: `${hoje.slice(0, 8)}01`, ate: hoje };
    el.innerHTML = '<p class="carregando">Montando o relatório…</p>';
    const r = await ctx.api(`/api/admin/producao/relatorio?de=${periodo.de}&ate=${periodo.ate}`);
    const kg = (g) => (g >= 1000 ? `${(g / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} kg` : `${g} g`);
    const card = (rotulo, valor, detalhe = '') => `<div class="caixa"><div class="suave">${rotulo}</div><div class="valor">${valor}</div>${detalhe ? `<div class="suave">${detalhe}</div>` : ''}</div>`;
    const ORIGENS = { loja: 'Loja online', pdv: 'PDV', encomenda: 'Encomendas', revenda: 'Revenda' };
    const tabela = (cab, linhas) => (linhas.length ? `<div class="tabela-wrap"><table><thead><tr>${cab.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table></div>` : '<p class="suave">Nada no período.</p>');
    const semClique = 'style="cursor:default"';
    el.innerHTML = `<form class="filtros-prod" id="form-periodo">
        <label class="suave">De <input type="date" id="rel-de" value="${r.de}"></label>
        <label class="suave">até <input type="date" id="rel-ate" value="${r.ate}"></label>
        <button class="btn pequeno"><span>Ver</span></button>
        ${[['Este mês', `${hoje.slice(0, 8)}01`, hoje], ['Últimos 30 dias', new Date(quando(`${hoje} 12:00:00`) - 29 * 864e5).toISOString().slice(0, 10), hoje]]
          .map(([t, de, ate]) => `<button type="button" class="btn pequeno contorno" data-de="${de}" data-ate="${ate}"><span>${t}</span></button>`).join('')}
      </form>
      <h3>Vendas</h3>
      <div class="cards-resumo">
        ${card('Faturamento', brl(r.vendas.receita_cents), `${r.vendas.pedidos} venda(s) · ${r.vendas.pecas} peça(s)`)}
        ${Object.entries(r.vendas.por_origem).map(([o, v]) => card(ORIGENS[o] || o, brl(v.receita_cents), `${v.pedidos} venda(s)`)).join('')}
      </div>
      <h3>Produção</h3>
      <div class="cards-resumo">
        ${card('Peças produzidas', r.producao.pecas, `${kg(r.producao.gramas)} de filamento`)}
        ${card('Tempo de impressão', duracao(r.producao.tempo_min))}
        ${card('Custo do material', brl(r.producao.custo_cents))}
        ${card('Peças perdidas', `<span class="${r.perdas.pecas ? 'vermelho' : ''}">${r.perdas.pecas}</span>`, `taxa de perda ${r.perdas.taxa_pct.toLocaleString('pt-BR')}% · ${kg(r.perdas.gramas)}`)}
        ${card('Custo das perdas', brl(r.perdas.custo_cents))}
        ${card('Compras de insumos', brl(r.compras.valor_cents), `${r.compras.itens.length} compra(s)`)}
        ${card('Kit das vendas', brl(r.vendas.custo_kit_cents), 'sacolas, cartões e brindes')}
        ${card('A receber', brl(r.vendas.a_receber_cents), 'saldo dos sinais do PDV (hoje)')}
      </div>
      <p class="ajuda" style="margin-top:-1rem">Produção conta as peças que chegaram em <b>Pronto</b> no período (as importadas da planilha como já feitas não entram). O custo usa o preço médio dos insumos quando a peça ficou pronta.</p>
      <h3>Por peça: vendido × produzido</h3>
      ${tabela(['Peça', 'Vendidas', 'Faturamento', 'Produzidas', 'Perdidas', 'Custo material', 'Saldo (produzidas − vendidas)'],
        r.comparativo.map((l) => `<tr ${semClique}><td>${esc(l.peca)}</td><td>${l.vendidas}</td><td>${brl(l.receita_cents)}</td><td>${l.produzidas}</td>
          <td class="${l.perdidas ? 'vermelho' : ''}">${l.perdidas}</td><td>${brl(l.custo_cents + l.perdas_cents)}</td>
          <td><strong class="${l.produzidas - l.vendidas < 0 ? 'vermelho' : ''}">${l.produzidas - l.vendidas > 0 ? '+' : ''}${l.produzidas - l.vendidas}</strong></td></tr>`))}
      <p class="ajuda">A ligação entre venda e produção é pelo nome da peça (sem a opção entre parênteses). Peças com nomes diferentes na loja e no quadro aparecem em linhas separadas.</p>
      <h3>Por impressora</h3>
      ${tabela(['Impressora', 'Peças produzidas', 'Tempo', 'Filamento', 'Perdidas', 'Custo das perdas'],
        Object.entries(r.producao.por_impressora).map(([n, i]) => `<tr ${semClique}><td>🖨️ ${esc(n)}</td><td>${i.pecas}</td><td>${duracao(i.tempo_min)}</td><td>${kg(i.gramas)}</td><td class="${i.perdidas ? 'vermelho' : ''}">${i.perdidas}</td><td>${brl(i.perdas_cents)}</td></tr>`))}
      <h3>Perdas por motivo</h3>
      ${tabela(['Motivo', 'Peças', 'Custo'], Object.entries(r.perdas.por_motivo).sort((a, b) => b[1].pecas - a[1].pecas).map(([m, v]) => `<tr ${semClique}><td>${esc(m)}</td><td>${v.pecas}</td><td>${brl(v.custo_cents)}</td></tr>`))}
      <h3>Compras por fornecedor</h3>
      ${tabela(['Fornecedor', 'Compras', 'Valor'], Object.entries(r.compras.por_fornecedor).sort((a, b) => b[1].valor_cents - a[1].valor_cents)
        .map(([n, f]) => `<tr ${semClique}><td>🏭 ${esc(n)}</td><td>${f.compras}</td><td>${brl(f.valor_cents)}</td></tr>`))}
      <h3>Compras de insumos</h3>
      ${tabela(['Data', 'Insumo', 'Quantidade', 'Valor', 'Fornecedor'], r.compras.itens.map((c) => `<tr ${semClique}><td>${ctx.data(c.criado_em)}</td><td>${esc(c.nome)}${c.cor ? ` · ${esc(c.cor)}` : ''}</td>
        <td>${c.unidade === 'g' ? kg(c.quantidade) : `${c.quantidade} ${esc(c.unidade)}`}</td><td>${brl(c.valor_cents)}</td><td>${esc(c.fornecedor)}</td></tr>`))}`;
    el.querySelector('#form-periodo').onsubmit = (e) => { e.preventDefault(); periodo = { de: el.querySelector('#rel-de').value, ate: el.querySelector('#rel-ate').value }; relatorio(el, esc).catch((er) => ctx.toast(er.message)); };
    el.querySelectorAll('[data-de]').forEach((b) => b.onclick = () => { periodo = { de: b.dataset.de, ate: b.dataset.ate }; relatorio(el, esc).catch((er) => ctx.toast(er.message)); });
  }

  // ---------- Impressoras ----------
  // Hora "agora" no relógio do servidor (as datas do banco vêm no horário de São Paulo)
  const quando = (s) => new Date(String(s).replace(' ', 'T')).getTime();
  let desvio = 0;
  const agoraServidor = () => Date.now() - desvio;
  /** Andamento de uma peça imprimindo: {pct, falta_min, total_min} ou null (sem tempo / sem início). */
  function andamento(c) {
    const total = (c.tempo_min || 0) * c.quantidade;
    if (!total || !c.imprimindo_desde) return null;
    const passou = Math.max(0, (agoraServidor() - quando(c.imprimindo_desde)) / 60000);
    return { total_min: total, pct: Math.min(100, Math.round(100 * passou / total)), falta_min: Math.max(0, Math.round(total - passou)) };
  }
  const duracao = (min) => (min >= 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${min} min`);
  const ANIMACAO = `<svg class="anim-impressora" viewBox="0 0 120 100" aria-hidden="true">
    <rect x="8" y="6" width="104" height="8" rx="3" class="estrutura"/><rect x="10" y="6" width="6" height="86" class="estrutura"/><rect x="104" y="6" width="6" height="86" class="estrutura"/>
    <rect x="6" y="88" width="108" height="8" rx="3" class="estrutura"/><rect x="28" y="80" width="64" height="6" rx="2" class="mesa"/>
    <g class="peca"><rect x="44" y="60" width="32" height="20" rx="2"/></g>
    <g class="cabecote"><rect x="-8" y="0" width="16" height="12" rx="2"/><path d="M-3 12h6l-3 6z"/></g></svg>`;

  function impressoras(el, esc) {
    desvio = Date.now() - quando(dados.agora);
    const da = (id, coluna) => dados.cartoes.filter((c) => c.impressora_id === id && c.coluna === coluna);
    const andamentoHtml = (c) => {
      const a = andamento(c);
      return `<div class="andamento" data-andamento="${c.id}">
        <div style="display:flex;justify-content:space-between;gap:.5rem;font-size:.9rem"><span>▶ ${esc(c.titulo)}${c.quantidade > 1 ? ` (${c.quantidade}×)` : ''}</span>
          <strong data-falta>${a ? (a.falta_min ? `falta ${duracao(a.falta_min)}` : 'deve ter terminado') : ''}</strong></div>
        ${a ? `<div class="barra-prod" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${a.pct}"><span data-barra style="width:${a.pct}%"></span></div>
          <div class="suave" style="font-size:.78rem" data-pct>${a.pct}% de ${duracao(a.total_min)}</div>`
          : `<div class="suave" style="font-size:.8rem">${c.tempo_min ? '' : 'Informe o tempo de impressão na peça para ver quanto falta.'}</div>`}
        ${c.imprimindo_desde || c.tempo_min ? `<button type="button" class="link-btn" data-reiniciar="${c.id}" style="font-size:.8rem">↻ recomeçar contagem</button>` : ''}
        <div style="margin-top:.4rem"><button type="button" class="btn pequeno" data-concluir="${c.id}"><span>✔ Concluir</span></button></div></div>`;
    };
    el.innerHTML = `<div class="cabecalho" style="margin-bottom:1rem"><span class="suave">Onde cada peça está sendo impressa e quanto falta.</span>
        <button class="btn pequeno" id="nova-imp"><span>+ Nova impressora</span></button></div>
      ${dados.impressoras.length ? `<div class="grade-impressoras">${dados.impressoras.map((i) => {
        const agora = da(i.id, 'imprimindo');
        return `<div class="caixa cartao-impressora ${agora.length && i.ativo ? 'ativa' : ''}" ${i.ativo ? '' : 'style="opacity:.5"'}>
          <div style="display:flex;justify-content:space-between;gap:.5rem;align-items:center">
            <button type="button" class="link-btn" data-imp="${i.id}" style="font-weight:700;font-size:1rem;color:inherit;text-decoration:none">🖨️ ${esc(i.nome)}</button>
            <span class="status-pedido ${agora.length ? 'st-em_preparacao' : 'st-entregue'}">${!i.ativo ? 'Parada' : agora.length ? 'Imprimindo' : 'Livre'}</span></div>
          <div class="suave" style="font-size:.85rem">${esc([i.modelo, i.local].filter(Boolean).join(' · '))}</div>
          ${agora.length && i.ativo ? ANIMACAO : ''}
          <div style="margin-top:.6rem">${agora.length ? agora.map(andamentoHtml).join('') : '<span class="suave">Nada imprimindo</span>'}</div>
          <div class="suave" style="font-size:.8rem;margin-top:.5rem">Na fila: ${da(i.id, 'prioridade').length}${da(i.id, 'prioridade').length ? ` (🔥 ${da(i.id, 'prioridade').length})` : ''} · Prontas: ${da(i.id, 'pronto').length}</div></div>`;
      }).join('')}</div>` : '<div class="caixa vazio"><p class="suave">Nenhuma impressora cadastrada. Elas também são criadas ao importar a planilha.</p></div>'}
      ${(() => {
        const soltas = dados.cartoes.filter((c) => c.coluna === 'imprimindo' && !c.impressora_id);
        return soltas.length ? `<div class="caixa aviso" style="margin-top:1rem"><strong>⚠️ Imprimindo sem impressora definida</strong> <span class="suave">(toque para escolher)</span>
          ${soltas.map((c) => `<div><button type="button" class="link-btn" data-solta="${c.id}">▶ ${esc(c.titulo)}</button></div>`).join('')}</div>` : '';
      })()}`;
    el.querySelectorAll('[data-solta]').forEach((b) => b.onclick = () => escolherImpressora(dados.cartoes.find((c) => c.id === Number(b.dataset.solta))));
    el.querySelector('#nova-imp').onclick = () => editarImpressora({});
    el.querySelectorAll('[data-imp]').forEach((b) => b.onclick = () => editarImpressora(dados.impressoras.find((i) => i.id === Number(b.dataset.imp))));
    el.querySelectorAll('[data-concluir]').forEach((b) => b.onclick = () => concluir(dados.cartoes.find((c) => c.id === Number(b.dataset.concluir))));
    el.querySelectorAll('[data-reiniciar]').forEach((b) => b.onclick = async () => {
      if (!confirm('Recomeçar a contagem do tempo desta impressão a partir de agora?')) return;
      try { await ctx.api(`/api/admin/producao/cartoes/${b.dataset.reiniciar}/iniciar`, { method: 'POST' }); recarregar(); } catch (err) { ctx.toast(err.message); }
    });
    // Atualiza barras e tempo a cada 30 s enquanto a tela estiver aberta
    const timer = setInterval(() => {
      if (!document.body.contains(el) || sub !== 'impressoras') return clearInterval(timer);
      el.querySelectorAll('[data-andamento]').forEach((n) => {
        const a = andamento(dados.cartoes.find((c) => c.id === Number(n.dataset.andamento)));
        if (!a) return;
        n.querySelector('[data-falta]').textContent = a.falta_min ? `falta ${duracao(a.falta_min)}` : 'deve ter terminado';
        n.querySelector('[data-barra]').style.width = `${a.pct}%`;
        n.querySelector('[role=progressbar]').setAttribute('aria-valuenow', a.pct);
        n.querySelector('[data-pct]').textContent = `${a.pct}% de ${duracao(a.total_min)}`;
      });
    }, 30_000);
  }

  function editarImpressora(i) {
    const { esc } = ctx;
    const novo = !i.id;
    i = { nome: '', modelo: '', local: '', observacoes: '', ativo: 1, ...i };
    ctx.abrirGaveta(`<span class="etiqueta">${novo ? 'Nova impressora' : 'Impressora'}</span><h2>${esc(i.nome || 'Nova impressora')}</h2>
      <form id="form-imp">
        <div class="linha-campos">
          <div class="campo"><label for="m-nome">Nome</label><input id="m-nome" value="${esc(i.nome)}" placeholder="Ex.: DFR01" required></div>
          <div class="campo"><label for="m-modelo">Modelo</label><input id="m-modelo" value="${esc(i.modelo)}" placeholder="Ex.: Bambu Lab A1 + AMS"></div>
        </div>
        <div class="campo"><label for="m-local">Onde fica</label><input id="m-local" value="${esc(i.local)}" placeholder="Ex.: casa do Diego"></div>
        <div class="campo"><label for="m-obs">Observações</label><input id="m-obs" value="${esc(i.observacoes)}"></div>
        <label class="toggle"><input type="checkbox" id="m-ativo" ${i.ativo ? 'checked' : ''}> Funcionando</label>
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-imp" style="margin-left:auto">Excluir</button>'}</div>
      </form>`);
    const $ = (s) => document.querySelector(s);
    $('#form-imp').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { nome: $('#m-nome').value, modelo: $('#m-modelo').value, local: $('#m-local').value, observacoes: $('#m-obs').value, ativo: $('#m-ativo').checked };
      try { await ctx.api(novo ? '/api/admin/producao/impressoras' : '/api/admin/producao/impressoras/' + i.id, { method: novo ? 'POST' : 'PUT', body: corpo }); ctx.fecharGaveta(); recarregar(); }
      catch (err) { ctx.toast(err.message); }
    };
    $('#excluir-imp')?.addEventListener('click', async () => {
      if (!confirm(`Excluir "${i.nome}"? As peças dela ficam sem impressora.`)) return;
      try { await ctx.api('/api/admin/producao/impressoras/' + i.id, { method: 'DELETE' }); ctx.fecharGaveta(); recarregar(); } catch (err) { ctx.toast(err.message); }
    });
  }

  /** Envia os itens de um pedido (DFR-/PDV-) ou encomenda de revenda (REV-) para a fila do quadro. */
  async function enviarPedido(c, codigo) {
    const r = await c.api('/api/admin/producao/do-pedido', { method: 'POST', body: { codigo } });
    c.toast(`${r.criados} peça(s) na fila de produção.`);
  }

  return { abrir, enviarPedido };
})();
