// Painel → Produção: quadro estilo Trello (arrastar e soltar), insumos e impressoras.
// Usa os utilitários do painel (admin.js), recebidos em Producao.abrir(ctx).
window.Producao = (() => {
  let ctx, dados, sub = 'quadro';
  const filtro = { busca: '', impressora: '', categoria: '' };
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const reaisTexto = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));

  async function abrir(c) {
    ctx = c;
    dados = await ctx.api('/api/admin/producao');
    const { esc } = ctx;
    ctx.conteudo.innerHTML = `<div class="cabecalho"><h1>Produção</h1>
        <nav class="abas-prod">${[['quadro', '🗂️ Quadro'], ['insumos', '🧵 Insumos'], ['impressoras', '🖨️ Impressoras']]
          .map(([k, v]) => `<button type="button" class="btn pequeno ${k === sub ? '' : 'contorno'}" data-sub="${k}"><span>${v}</span></button>`).join('')}</nav></div>
      <div id="sub-prod"></div>`;
    ctx.conteudo.querySelector('.abas-prod').onclick = (e) => { const b = e.target.closest('[data-sub]'); if (b) { sub = b.dataset.sub; abrir(ctx); } };
    ({ quadro, insumos, impressoras }[sub])(ctx.conteudo.querySelector('#sub-prod'), esc);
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
      <div class="titulo">${esc(c.titulo)}</div>
      <div class="etiquetas-prod">
        ${c.quantidade > 1 ? `<span>${c.quantidade}×</span>` : ''}${c.cor ? `<span>🎨 ${esc(c.cor)}</span>` : ''}${c.ams ? '<span>AMS</span>' : ''}
        ${c.tempo_min ? `<span>⏱ ${tempoTexto(c.tempo_min * c.quantidade)}</span>` : ''}${c.filamentos.some((f) => f.gramas) ? `<span>⚖ ${c.filamentos.reduce((s, f) => s + (f.gramas || 0), 0) * c.quantidade} g</span>` : ''}
        ${imp ? `<span class="imp">🖨️ ${esc(imp)}</span>` : ''}${c.pedido_codigo ? `<span class="ped">🧾 ${esc(c.pedido_codigo)}</span>` : ''}
        ${c.categoria ? `<span class="suave">${esc(c.categoria)}</span>` : ''}</div></article>`;
  }

  function quadro(el, esc) {
    const categorias = [...new Set(dados.cartoes.map((c) => c.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    el.innerHTML = `<div class="filtros-prod">
        <input id="f-busca" type="search" placeholder="Buscar peça, cor ou pedido" value="${esc(filtro.busca)}">
        <select id="f-imp"><option value="">Todas as impressoras</option>${dados.impressoras.map((i) => `<option value="${i.id}" ${String(i.id) === filtro.impressora ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select>
        <select id="f-cat"><option value="">Todas as categorias</option>${categorias.map((c) => `<option ${c === filtro.categoria ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <button type="button" class="btn pequeno contorno" id="importar"><span>📥 Importar planilha</span></button>
      </div>
      <div class="quadro">${Object.entries(dados.colunas).map(([k, nome]) => {
        const lista = dados.cartoes.filter((c) => c.coluna === k);
        return `<section class="coluna-prod" data-coluna="${k}">
          <header><strong>${esc(nome)}</strong> <span class="suave" data-contador="${k}">${lista.filter(visivel).length}</span></header>
          <div class="lista-prod" data-lista="${k}">${lista.map((c) => cartaoHtml(c, esc)).join('')}</div>
          <button type="button" class="link-btn" data-novo="${k}">+ Adicionar peça</button></section>`;
      }).join('')}</div>
      <p class="ajuda">Arraste os cartões entre as colunas. Ao chegar em <b>Pronto</b>, os insumos da peça saem do estoque (e voltam se ela sair de lá).</p>`;

    const filtrar = () => {
      el.querySelectorAll('[data-cartao]').forEach((n) => { n.hidden = !visivel(dados.cartoes.find((c) => c.id === Number(n.dataset.cartao))); });
      el.querySelectorAll('[data-contador]').forEach((n) => { n.textContent = n.closest('.coluna-prod').querySelectorAll('[data-cartao]:not([hidden])').length; });
    };
    el.querySelector('#f-busca').oninput = (e) => { filtro.busca = e.target.value; filtrar(); };
    el.querySelector('#f-imp').onchange = (e) => { filtro.impressora = e.target.value; filtrar(); };
    el.querySelector('#f-cat').onchange = (e) => { filtro.categoria = e.target.value; filtrar(); };
    el.querySelector('#importar').onclick = importar;
    el.onclick = (e) => {
      const novo = e.target.closest('[data-novo]');
      if (novo) return editarCartao({ coluna: novo.dataset.novo });
      const c = e.target.closest('[data-cartao]');
      if (c) editarCartao(dados.cartoes.find((x) => x.id === Number(c.dataset.cartao)));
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

  function linhaInsumo(i = {}, esc) {
    return `<div class="linha-campos insumo-cartao" style="--cols:3;align-items:end">
      <div class="campo" style="margin:0"><select name="ins">${dados.insumos.filter((x) => x.ativo || x.id === i.insumo_id).map((x) => `<option value="${x.id}" ${x.id === i.insumo_id ? 'selected' : ''}>${esc(nomeInsumo(x))} (${esc(x.unidade)})</option>`).join('')}</select></div>
      <div class="campo" style="margin:0"><input name="qtd" type="number" min="1" value="${i.quantidade || ''}" placeholder="Quantidade total"></div>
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
        <label>Outros insumos <span class="suave">(argolas, sacos… total para a quantidade; sai do estoque em Pronto)</span></label>
        <div id="insumos-cartao">${c.insumos.map((i) => linhaInsumo(i, esc)).join('')}</div>
        ${dados.insumos.length ? '<button type="button" class="link-btn" id="add-ins">+ adicionar insumo</button>' : '<p class="ajuda">Cadastre os insumos na aba 🧵 Insumos para controlar o gasto.</p>'}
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
        if (v != null) custo += v / qtd;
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
        if (semFilamento && fil.length) {
          $('#filamentos-cartao').innerHTML = fil.map((f) => linhaFilamento(f, esc)).join('');
          $('#c-ams').checked = igual.ams || fil.length > 1; $('#add-fil').hidden = !$('#c-ams').checked;
        }
      }
      $('#ajuda-titulo').textContent = igual ? '✔ Dados copiados da última vez que esta peça foi feita (só os campos vazios).' : '✔ Produto da loja: categoria preenchida.';
      resumir();
    });

    $('#add-ins')?.addEventListener('click', () => $('#insumos-cartao').insertAdjacentHTML('beforeend', linhaInsumo({}, esc)));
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
        insumos: [...document.querySelectorAll('.insumo-cartao')].map((l) => ({ insumo_id: l.querySelector('[name=ins]').value, quantidade: l.querySelector('[name=qtd]').value })) };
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
        <li>Com quantidade: <b>A imprimir</b>. Sem nada: <b>Ideias</b>.</li>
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
  function insumos(el, esc) {
    el.innerHTML = `<div class="cabecalho" style="margin-bottom:1rem"><span class="suave">Filamentos, argolas, sacos, embalagens e tudo que a produção gasta.</span>
        <button class="btn pequeno" id="novo-insumo"><span>+ Novo insumo</span></button></div>
      ${dados.insumos.length ? `<div class="tabela-wrap"><table><thead><tr><th>Insumo</th><th>Tipo</th><th>Estoque</th><th>Mínimo</th><th>Custo</th></tr></thead><tbody>
        ${dados.insumos.map((i) => `<tr data-insumo="${i.id}" ${i.ativo ? '' : 'style="opacity:.5"'}>
          <td><strong>${esc(i.nome)}</strong>${i.cor ? ` <span class="suave">· ${esc(i.cor)}</span>` : ''}${i.observacoes ? `<div class="suave" style="font-size:.8rem">${esc(i.observacoes)}</div>` : ''}</td>
          <td>${esc(dados.tipos[i.tipo] || i.tipo)}</td>
          <td><strong ${i.estoque <= i.estoque_minimo ? 'class="vermelho"' : ''}>${i.estoque.toLocaleString('pt-BR')} ${esc(i.unidade)}</strong>${i.estoque <= i.estoque_minimo ? ' ⚠️' : ''}</td>
          <td>${i.estoque_minimo.toLocaleString('pt-BR')} ${esc(i.unidade)}</td>
          <td>${i.custo_cents == null ? '<span class="suave">—</span>' : `${ctx.brl(i.custo_cents)} <span class="suave">${porUnidade(i.unidade)}</span>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="caixa vazio"><p class="suave">Nenhum insumo cadastrado ainda.</p></div>'}`;
    el.querySelector('#novo-insumo').onclick = () => editarInsumo({});
    el.querySelectorAll('[data-insumo]').forEach((tr) => tr.onclick = () => editarInsumo(dados.insumos.find((i) => i.id === Number(tr.dataset.insumo))));
  }

  function editarInsumo(i) {
    const { esc } = ctx;
    const novo = !i.id;
    i = { nome: '', tipo: 'filamento', cor: '', unidade: 'g', estoque: 0, estoque_minimo: 0, observacoes: '', ativo: 1, ...i };
    ctx.abrirGaveta(`<span class="etiqueta">${novo ? 'Novo insumo' : 'Insumo'}</span><h2>${esc(i.nome || 'Novo insumo')}</h2>
      <form id="form-insumo">
        <div class="campo"><label for="i-nome">Nome</label><input id="i-nome" value="${esc(i.nome)}" placeholder="Ex.: PLA Voolt3D 1kg, Argola 25mm, Saco 10x15" required></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="i-tipo">Tipo</label><select id="i-tipo">${Object.entries(dados.tipos).map(([k, v]) => `<option value="${k}" ${k === i.tipo ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="campo"><label for="i-cor">Cor</label><input id="i-cor" value="${esc(i.cor)}"></div>
          <div class="campo"><label for="i-uni">Unidade</label><select id="i-uni">${Object.entries(dados.unidades).map(([k, v]) => `<option value="${k}" ${k === i.unidade ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        </div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="i-est">Estoque atual</label><input id="i-est" type="number" value="${i.estoque}"></div>
          <div class="campo"><label for="i-ent">Entrada (+)</label><input id="i-ent" type="number" min="0" placeholder="Ex.: 1000"></div>
          <div class="campo"><label for="i-min">Avisar abaixo de</label><input id="i-min" type="number" min="0" value="${i.estoque_minimo}"></div>
        </div>
        <div class="campo"><label for="i-custo">Custo (R$) <span class="suave" id="i-custo-un">${porUnidade(i.unidade)}</span></label><input id="i-custo" inputmode="decimal" value="${reaisTexto(i.custo_cents)}" placeholder="Ex.: 120,00"></div>
        <div class="campo"><label for="i-obs">Observações</label><input id="i-obs" value="${esc(i.observacoes)}" placeholder="Marca, fornecedor, material…"></div>
        <label class="toggle"><input type="checkbox" id="i-ativo" ${i.ativo ? 'checked' : ''}> Em uso</label>
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-insumo" style="margin-left:auto">Excluir</button>'}</div>
      </form>`);
    const $ = (s) => document.querySelector(s);
    $('#i-uni').onchange = (e) => { $('#i-custo-un').textContent = porUnidade(e.target.value); };
    $('#i-tipo').onchange = (e) => { if (e.target.value === 'filamento') { $('#i-uni').value = 'g'; $('#i-custo-un').textContent = porUnidade('g'); } };
    $('#form-insumo').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { custo: $('#i-custo').value, nome: $('#i-nome').value, tipo: $('#i-tipo').value, cor: $('#i-cor').value, unidade: $('#i-uni').value,
        estoque: Number($('#i-est').value || 0) + Number($('#i-ent').value || 0), estoque_minimo: $('#i-min').value, observacoes: $('#i-obs').value, ativo: $('#i-ativo').checked };
      try { await ctx.api(novo ? '/api/admin/producao/insumos' : '/api/admin/producao/insumos/' + i.id, { method: novo ? 'POST' : 'PUT', body: corpo }); ctx.fecharGaveta(); recarregar(); }
      catch (err) { ctx.toast(err.message); }
    };
    $('#excluir-insumo')?.addEventListener('click', async () => {
      if (!confirm(`Excluir "${i.nome}"?`)) return;
      try { await ctx.api('/api/admin/producao/insumos/' + i.id, { method: 'DELETE' }); ctx.fecharGaveta(); recarregar(); } catch (err) { ctx.toast(err.message); }
    });
  }

  // ---------- Impressoras ----------
  function impressoras(el, esc) {
    const da = (id, coluna) => dados.cartoes.filter((c) => c.impressora_id === id && c.coluna === coluna);
    el.innerHTML = `<div class="cabecalho" style="margin-bottom:1rem"><span class="suave">Onde cada peça está sendo impressa.</span>
        <button class="btn pequeno" id="nova-imp"><span>+ Nova impressora</span></button></div>
      ${dados.impressoras.length ? `<div class="cards-resumo">${dados.impressoras.map((i) => {
        const agora = da(i.id, 'imprimindo');
        return `<button type="button" class="caixa" data-imp="${i.id}" ${i.ativo ? '' : 'style="opacity:.5"'}>
          <div style="display:flex;justify-content:space-between;gap:.5rem"><strong>🖨️ ${esc(i.nome)}</strong><span class="status-pedido ${agora.length ? 'st-em_preparacao' : 'st-entregue'}">${!i.ativo ? 'Parada' : agora.length ? 'Imprimindo' : 'Livre'}</span></div>
          <div class="suave" style="font-size:.85rem">${esc([i.modelo, i.local].filter(Boolean).join(' · '))}</div>
          <div style="margin-top:.6rem;font-size:.9rem">${agora.length ? agora.map((c) => `▶ ${esc(c.titulo)}${c.quantidade > 1 ? ` (${c.quantidade}×)` : ''}`).join('<br>') : '<span class="suave">Nada imprimindo</span>'}</div>
          <div class="suave" style="font-size:.8rem;margin-top:.5rem">Na fila: ${da(i.id, 'fila').length} · Prontas: ${da(i.id, 'pronto').length}</div></button>`;
      }).join('')}</div>` : '<div class="caixa vazio"><p class="suave">Nenhuma impressora cadastrada. Elas também são criadas ao importar a planilha.</p></div>'}
      ${(() => {
        const soltas = dados.cartoes.filter((c) => c.coluna === 'imprimindo' && !c.impressora_id);
        return soltas.length ? `<div class="caixa aviso" style="margin-top:1rem"><strong>⚠️ Imprimindo sem impressora definida</strong> <span class="suave">(toque para escolher)</span>
          ${soltas.map((c) => `<div><button type="button" class="link-btn" data-solta="${c.id}">▶ ${esc(c.titulo)}</button></div>`).join('')}</div>` : '';
      })()}`;
    el.querySelectorAll('[data-solta]').forEach((b) => b.onclick = () => escolherImpressora(dados.cartoes.find((c) => c.id === Number(b.dataset.solta))));
    el.querySelector('#nova-imp').onclick = () => editarImpressora({});
    el.querySelectorAll('[data-imp]').forEach((b) => b.onclick = () => editarImpressora(dados.impressoras.find((i) => i.id === Number(b.dataset.imp))));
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
