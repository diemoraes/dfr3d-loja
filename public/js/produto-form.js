// Ficha do produto (cadastro e edição): usada no painel dos sócios e em /vendas pela vendedora.
// Uso: ProdutoForm.abrir(produto|null, { api, esc, brl, toast, abrirGaveta, fecharGaveta, reduzirFoto, reaisTexto, categorias(), aoMudar(), canais, podeExcluir })
//   canais: mostra os botões de Mercado Livre/TikTok (só sócios) · podeExcluir: botão "Excluir produto" (só sócios)
window.ProdutoForm = (() => {
  // Precisam do esc do contexto: são preenchidas em abrir()
  let esc = (t) => t;
  function linhaPers(c) {
    return `<div class="pers linha-campos" style="--cols:4;align-items:end;margin-top:.5rem"><div class="campo" style="margin:0"><input name="pr" value="${esc(c.rotulo)}" placeholder="Ex.: Nome do pet"></div>
      <div class="campo" style="margin:0"><input name="pm" type="number" min="1" max="200" value="${c.max || 20}" title="Máx. de caracteres"></div>
      <label class="toggle" style="margin:0"><input type="checkbox" name="po" ${c.obrigatorio === false ? '' : 'checked'}> obrigatório</label>
      <div><button type="button" class="link-btn" data-rm-pers>remover</button></div></div>`;
  }

  const CARACS_PADRAO = ['Material', 'Acabamento', 'Dimensões', 'Peso', 'Uso', 'Tempo de impressão', 'Montagem', 'Cuidados'];
  // Cada característica: escolhe um nome da lista ou "✏️ Outra…" para escrever o próprio; o valor é sempre texto livre
  function linhaCarac(c) {
    const livre = Boolean(c.nome) && !CARACS_PADRAO.includes(c.nome);
    return `<div class="carac linha-campos" style="--cols:3;align-items:end;margin-top:.5rem">
      <div class="campo" style="margin:0"><select name="cs" aria-label="Característica">${!c.nome ? '<option value="">Escolha…</option>' : ''}${CARACS_PADRAO.map((n) => `<option ${n === c.nome ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="__outra" ${livre ? 'selected' : ''}>✏️ Outra (escrever)…</option></select>
        <input name="cn" value="${livre ? esc(c.nome) : ''}" maxlength="60" placeholder="Escreva o nome da característica" aria-label="Nome da característica" style="margin-top:.35rem" ${livre ? '' : 'hidden'}></div>
      <div class="campo" style="margin:0"><input name="cv" value="${esc(c.valor)}" maxlength="200" placeholder="Ex.: PLA, 12 cm…" aria-label="Valor"></div><div><button type="button" class="link-btn" data-rm-carac>remover</button></div></div>`;
  }

  function linhaVariacao(nome, preco) {
    return `<div class="var linha-campos" style="--cols:3;align-items:end;margin-top:.5rem"><div class="campo" style="margin:0"><input name="vn" value="${esc(nome)}" placeholder="Ex.: Médio (15 cm)"></div>
      <div class="campo" style="margin:0"><input name="vp" value="${esc(preco)}" inputmode="decimal" placeholder="Preço R$"></div><div><button type="button" class="link-btn" data-rm>remover</button></div></div>`;
  }


  function abrir(p, ctx) {
    esc = ctx.esc;
    const { api, brl, toast, abrirGaveta, fecharGaveta, reduzirFoto, reaisTexto, categorias, aoMudar, canais, podeExcluir } = ctx;
    const $ = (sel) => document.querySelector(sel);
    const editarProduto = (x) => abrir(x, ctx), produtos = () => aoMudar();
    const novo = !p;
    const ideia = Boolean(ctx.ideia || (p && p.ideia)); // Ideia de Impressão: mesma ficha, sem loja/estoque/canais
    p = p || { variacoes: [], variacao_rotulo: 'Tamanho', personalizacao: '', personalizacao_max: 20, personalizacao_campos: [], ml_item_id: '', tiktok_item_id: '', nome: '', descricao: '', categoria: '', preco_cents: null, estoque: 0, prazo_dias: 3, cores_texto: '', peso_g: 200, largura_cm: 15, altura_cm: 10, comprimento_cm: 15, ativo: true, destaque: false, imagens: [], arquivos_imagens: [] };
    abrirGaveta(`
      <span class="etiqueta">${ideia ? (novo ? 'Nova ideia de impressão' : 'Ideia de impressão') : (novo ? 'Novo produto' : 'Editar produto')}</span><h2>${esc(p.nome || (ideia ? 'Nova ideia' : 'Novo produto'))}</h2>
      ${`<label>Fotos <span class="suave">(a primeira é a capa${novo ? '' : ' · clique na ★ para trocar'})</span></label>
        <div class="fotos-produto" id="fotos">${p.arquivos_imagens.map((f, i) => `<div class="f"><img src="/uploads/${esc(f)}" alt="">${i === 0 ? '<span class="capa">CAPA</span>' : `<button type="button" title="Tornar capa" data-capa="${esc(f)}" style="right:32px">★</button>`}<button type="button" data-remover="${esc(f)}" title="Remover">×</button></div>`).join('')}<span id="fotos-novas" style="display:contents"></span>
        <label class="add">+ Fotos<input type="file" id="nova-foto" accept="image/*" multiple hidden></label></div>`}
      <form id="form-produto">
        <div class="campo"><label for="p-nome">Nome</label><input id="p-nome" value="${esc(p.nome)}" required></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="p-preco">Preço (R$)</label><input id="p-preco" inputmode="decimal" value="${reaisTexto(p.preco_base_cents ?? p.preco_cents)}" placeholder="0,00"></div>
          <div class="campo"><label for="p-cat">Categoria</label><input id="p-cat" value="${esc(p.categoria)}" placeholder="Ex.: Decoração"></div>
          <div class="campo"><label for="p-prazo">Dias p/ produzir</label><input id="p-prazo" type="number" min="0" value="${p.prazo_dias}"></div>
        </div>
        <div class="campo">${canais
          ? `<label for="p-revenda">Preço de revenda (R$) <span class="suave">(opcional — só produtos com esse preço aparecem para a revenda)</span></label>`
          : '<label for="p-revenda">Valor de revenda (R$) <span class="suave">— o que fica para a loja em cada venda</span></label>'}<input id="p-revenda" inputmode="decimal" value="${reaisTexto(p.preco_revenda_cents)}" placeholder="Ex.: 40,00" ${!canais && novo ? 'required' : ''}>
          <div class="ajuda" id="rev-info"></div>
          <div class="ajuda">Com opções de preço diferente, vale para a opção mais barata e as outras seguem a mesma proporção.</div></div>
        <div class="campo"><label for="p-maker">Link do MakerWorld <span class="suave">(modelo para imprimir — uso interno, vai para o cartão da produção)</span></label>
          <div class="copiar"><input id="p-maker" type="url" inputmode="url" autocapitalize="none" value="${esc(p.makerworld_url || '')}" placeholder="https://makerworld.com/pt/models/…">
          <a class="btn pequeno contorno" id="abrir-maker" target="_blank" rel="noopener" ${p.makerworld_url ? `href="${esc(p.makerworld_url)}"` : 'hidden'}><span>Abrir ↗</span></a><button type="button" class="btn pequeno" id="carregar-link"><span>⬇ Carregar informações</span></button></div>
          <details id="atalho-link" style="margin-top:.5rem"><summary class="suave" style="cursor:pointer">O site bloqueou (erro 403)? Copiar do seu navegador</summary>
            <ol class="ajuda" style="margin:.5rem 0 .5rem 1.1rem"><li>Arraste este botão para a barra de favoritos do navegador: <a class="btn pequeno contorno" id="atalho-marcador" href="#" onclick="return false"><span>📋 Copiar do MakerWorld</span></a></li>
              <li>Abra a página do modelo no MakerWorld e clique nesse favorito (ele copia nome, descrição, foto e o que o site informar).</li>
              <li>Volte aqui, cole no campo abaixo e clique em <b>Usar dados colados</b>.</li></ol>
            <textarea id="dados-colados" style="min-height:60px" placeholder="Cole aqui o que o favorito copiou"></textarea>
            <button type="button" class="btn pequeno" id="usar-colado" style="margin-top:.4rem"><span>Usar dados colados</span></button></details>
          <div class="ajuda" id="link-info">Cole o link e clique em <b>Carregar informações</b>: o sistema puxa o que o site publicar (nome, descrição, foto, autor, palavras-chave) e preenche só o que estiver em branco.</div></div>
        <div class="campo"><label>Características <span class="suave">(ficha técnica que aparece na página do produto e na lupa do PDV)</span></label>
          <div id="caracs">${(p.caracteristicas || []).map((c) => linhaCarac(c)).join('')}</div>
          <button type="button" class="link-btn" id="add-carac">+ adicionar característica (ex.: Material — PLA)</button></div>
        <div class="campo"><label for="p-desc">Descrição</label><textarea id="p-desc">${esc(p.descricao)}</textarea></div>
        <div class="campo"><label>Cores <span class="suave">(toque para marcar as que existem; o cliente escolhe uma · nenhuma marcada = sem escolha de cor)</span></label>
          <input id="p-cores" type="hidden" value="${esc(p.cores_texto)}">
          <div class="caixas-cor" id="cores-caixas"></div>
          <div class="copiar" style="margin-top:.5rem"><input id="cor-nova" placeholder="Outra cor (ex.: Azul petróleo)" maxlength="40" autocomplete="off"><button type="button" class="btn pequeno contorno" id="cor-add"><span>+ Adicionar</span></button></div></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="p-promo">Promoção (% de desconto)</label><input id="p-promo" type="number" min="0" max="90" value="${p.promo_pct_config || ''}" placeholder="0 = sem promoção"></div>
          <div class="campo"><label for="p-promo-ate">Promoção válida até</label><input id="p-promo-ate" type="date" value="${esc(p.promo_ate_config || '')}"></div>
          <div class="campo"><label class="suave">&nbsp;</label><div class="ajuda" style="margin-top:.7rem">${p.promo_pct ? `Em promoção agora: <strong style="color:#4ade80">-${p.promo_pct}%</strong>` : 'Aparece em “Promoções” com o preço riscado.'}</div></div>
        </div>
        <details class="caixa" style="padding:1rem;margin-bottom:1rem" open>
          <summary style="cursor:pointer;font-weight:600">Tamanhos (preço por tamanho) e personalização</summary>
          <div class="campo" style="margin-top:1rem"><label for="p-var-rot">Nome da opção de tamanho</label><input id="p-var-rot" value="${esc(p.variacao_rotulo)}" placeholder="Tamanho, Modelo, Kit…"></div>
          <div id="variacoes">${(p.variacoes_brutas || p.variacoes).map((v) => linhaVariacao(v.nome, reaisTexto(v.preco_cents))).join('')}</div>
          <button type="button" class="link-btn" id="add-var">+ adicionar tamanho (ex.: P / M / G)</button>
          <p class="ajuda">Com opções cadastradas, o preço de cada uma substitui o preço acima.</p>
          <div style="margin-top:1rem"><label>Campos de personalização <span class="suave">(opcional — o cliente preenche na ficha; ex.: Nome, Telefone)</span></label>
            <div id="pers-campos">${(p.personalizacao_campos || []).map((c) => linhaPers(c)).join('')}</div>
            <button type="button" class="link-btn" id="add-pers">+ adicionar campo de personalização</button>
          </div>
        </details>
        <div class="linha-campos" id="estoque-simples">
          <div class="campo"><label for="p-estoque">Estoque</label><input id="p-estoque" type="number" min="0" value="${p.estoque ?? ''}" placeholder="0" ${novo ? 'required' : ''}>
            ${!novo && p.estoque === null ? '<div class="ajuda">Sem controle de estoque (feito sob demanda). Digite uma quantidade para controlar.</div>' : ''}
            <button type="button" class="link-btn" id="dividir-estoque" hidden>📊 Dividir o estoque por tamanho e cor</button></div>
        </div>
        <div class="campo" id="estoque-grade" hidden>
          <label>Estoque por tamanho e cor <span class="suave">(total: <b id="grade-total">0</b>)</span></label>
          <div class="tabela-wrap"><table id="grade-tabela"></table></div>
          <button type="button" class="link-btn" id="unir-estoque">voltar a um estoque só</button>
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
          <button class="btn"><span>${novo ? (ideia ? 'Criar ideia' : 'Criar produto') : 'Salvar'}</span></button>
          ${novo ? '' : `<a class="btn contorno" href="/produto/${esc(p.slug)}" target="_blank"><span>Ver na loja ↗</span></a><button type="button" class="link-btn" id="excluir" style="margin-left:auto">Excluir produto</button>`}
        </div>
      </form>`);

    if (!canais) ['#ver-ml', '#ver-tiktok', '#publicar-tiktok', '#sincronizar-tiktok'].forEach((sel) => { const b = $(sel); if (b) b.style.display = 'none'; });
    if (!podeExcluir) $('#excluir')?.remove();
    if (ideia) {
      $('#p-ativo').closest('div').hidden = true; // não vai para a loja
      $('#preco-canais-info').hidden = true;
      $('#p-estoque').required = false;
      $('#p-revenda').required = false; // na ideia nem o valor de repasse da vendedora é obrigatório
      $('#p-preco').placeholder = 'opcional na ideia';
      // a categoria organiza as ideias: sobe para logo abaixo do nome
      const campoCat = $('#p-cat').closest('.campo');
      campoCat.querySelector('label').innerHTML = 'Categoria <span class="suave">(as ideias são organizadas por ela)</span>';
      $('#p-nome').closest('.campo').after(campoCat);
      document.querySelector('.acoes-gaveta a[href^="/produto/"]')?.remove();
    }
    let aoMudarCombos = () => {}; // redesenha a grade de estoque quando tamanhos/cores mudam
    // Cores em caixinhas: as comuns sempre aparecem; as cores do produto e as digitadas entram na lista. Vai para o servidor separado por vírgula.
    const COMUNS = ['Preto', 'Branco', 'Cinza', 'Vermelho', 'Azul', 'Verde', 'Amarelo', 'Laranja', 'Rosa', 'Roxo', 'Marrom', 'Dourado', 'Prata'];
    const marcadas = new Set($('#p-cores').value.split(',').map((c) => c.trim()).filter(Boolean));
    const todas = [...new Set([...COMUNS, ...marcadas])];
    const desenharCores = () => {
      $('#p-cores').value = [...marcadas].join(', ');
      aoMudarCombos();
      $('#cores-caixas').innerHTML = todas.map((c) => `<button type="button" class="caixa-cor ${marcadas.has(c) ? 'ativa' : ''}" data-cor="${esc(c)}" aria-pressed="${marcadas.has(c)}">${marcadas.has(c) ? '✓ ' : ''}${esc(c)}</button>`).join('');
    };
    $('#cores-caixas').onclick = (e) => { const b = e.target.closest('[data-cor]'); if (!b) return; marcadas.has(b.dataset.cor) ? marcadas.delete(b.dataset.cor) : marcadas.add(b.dataset.cor); desenharCores(); };
    const addCor = () => {
      const nome = $('#cor-nova').value.trim().replace(/,/g, ' ');
      if (!nome) return;
      const igual = todas.find((c) => c.toLowerCase() === nome.toLowerCase());
      if (igual) marcadas.add(igual); else { todas.push(nome); marcadas.add(nome); }
      $('#cor-nova').value = ''; desenharCores();
    };
    $('#cor-add').onclick = addCor;
    $('#cor-nova').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addCor(); } };
    desenharCores();
    // Quanto a loja recebe (revenda) e quanto sobra para quem vende, ao vivo
    const num = (v) => { const t = String(v || '').replace(/R\$/i, '').trim(); const n = parseFloat(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(n) ? Math.round(n * 100) : null; };
    const infoRev = () => {
      const venda = num($('#p-preco').value), rev = num($('#p-revenda').value);
      $('#rev-info').innerHTML = venda && rev !== null
        ? `Vende por <b>${brl(venda)}</b> · loja recebe <b>${brl(rev)}</b> · <b class="${venda - rev < 0 ? 'vermelho' : ''}">fica com você ${brl(venda - rev)}</b>` : '';
    };
    $('#p-preco').addEventListener('input', infoRev); $('#p-revenda').addEventListener('input', infoRev); infoRev();
    // Estoque por tamanho + cor: uma quantidade para cada combinação (o total é a soma)
    let gradeValores = { ...(p.estoque_grade || {}) };
    let gradeAtiva = novo || Object.keys(gradeValores).length > 0;
    const tamanhosAtuais = () => [...document.querySelectorAll('#variacoes .var [name=vn]')].map((i) => i.value.trim()).filter(Boolean);
    const comboAtual = () => ({ t: tamanhosAtuais(), c: [...marcadas] });
    const totalGrade = () => { const { t, c } = comboAtual(); return (t.length ? t : ['']).reduce((s, tt) => s + (c.length ? c : ['']).reduce((s2, cc) => s2 + (Number(gradeValores[`${tt}|${cc}`]) || 0), 0), 0); };
    const desenharGrade = () => {
      const { t, c } = comboAtual(), tem = t.length > 0 || c.length > 0;
      const mostra = tem && gradeAtiva;
      $('#estoque-grade').hidden = !mostra;
      $('#p-estoque').closest('.campo').hidden = mostra;
      $('#p-estoque').required = novo && !mostra && !ideia;
      $('#dividir-estoque').hidden = !(tem && !gradeAtiva);
      if (!mostra) return;
      const linhas = t.length ? t : [''], colunas = c.length ? c : [''];
      $('#grade-tabela').innerHTML = `<thead><tr><th></th>${colunas.map((cc) => `<th>${esc(cc || '—')}</th>`).join('')}</tr></thead><tbody>
        ${linhas.map((tt) => `<tr><th>${esc(tt || '—')}</th>${colunas.map((cc) => `<td><input type="number" min="0" data-k="${esc(`${tt}|${cc}`)}" value="${gradeValores[`${tt}|${cc}`] ?? 0}" style="width:4.5rem"></td>`).join('')}</tr>`).join('')}</tbody>`;
      $('#grade-total').textContent = totalGrade();
    };
    aoMudarCombos = desenharGrade;
    $('#grade-tabela').addEventListener('input', (e) => { const i = e.target.closest('[data-k]'); if (!i) return; gradeValores[i.dataset.k] = Math.max(0, Math.floor(Number(i.value) || 0)); $('#grade-total').textContent = totalGrade(); });
    $('#dividir-estoque').onclick = () => { // o estoque que já existe entra na primeira combinação (nada se perde)
      const { t, c } = comboAtual();
      gradeValores = { [`${(t[0] || '')}|${(c[0] || '')}`]: Number($('#p-estoque').value) || 0 };
      gradeAtiva = true; desenharGrade();
    };
    $('#unir-estoque').onclick = () => { $('#p-estoque').value = totalGrade(); gradeAtiva = false; desenharGrade(); };
    $('#variacoes').addEventListener('input', () => desenharGrade());
    new MutationObserver(() => desenharGrade()).observe($('#variacoes'), { childList: true });
    desenharGrade();
    $('#p-maker').addEventListener('input', (e) => { const a = $('#abrir-maker'), v = e.target.value.trim(); a.hidden = !/^https?:\/\//i.test(v); if (!a.hidden) a.href = v; });
    $('#atalho-marcador').setAttribute('href', "javascript:(()=>{const m=n=>{const e=document.querySelector('meta[property=\"'+n+'\"],meta[name=\"'+n+'\"]');return e?e.content:''};const ld=[...document.querySelectorAll('script[type=\"application/ld+json\"]')].map(s=>{try{return JSON.parse(s.textContent)}catch(e){return null}}).filter(Boolean);const h=document.querySelector('h1');const d={url:location.href,titulo:m('og:title')||(h?h.innerText:'')||document.title,descricao:m('og:description')||m('description'),imagem:m('og:image'),palavras:m('keywords'),ld:JSON.stringify(ld).slice(0,30000)};const t=JSON.stringify(d);navigator.clipboard.writeText(t).then(()=>alert('Copiado! Volte ao sistema e cole no campo.'),()=>prompt('Copie este texto e cole no sistema:',t))})()"); // só o navegador do usuário executa; href definido aqui para não passar pelo escape do template
    // Carregar informações do link (ou do que foi copiado do navegador): preenche só o que está em branco
    const carregarInfo = async (b, corpo) => {
      const rotulo = b.innerHTML; b.disabled = true; b.innerHTML = '<span>Carregando…</span>';
      try {
        const r = await api('/api/admin/link-info', { method: 'POST', body: corpo });
        const feito = [];
        if (r.titulo && !$('#p-nome').value.trim()) { $('#p-nome').value = r.titulo; feito.push('nome'); }
        if (r.descricao && !$('#p-desc').value.trim()) { $('#p-desc').value = r.descricao; feito.push('descrição'); }
        const jaTem = (n) => [...document.querySelectorAll('#caracs [name=cn], #caracs [name=cs]')].some((x) => x.value === n);
        const addCarac = (nome, valor) => { $('#caracs').insertAdjacentHTML('beforeend', linhaCarac({ nome, valor })); };
        if (r.autor && !jaTem('Autor do modelo')) { addCarac('Autor do modelo', r.autor); feito.push('autor'); }
        if (r.palavras?.length && !jaTem('Palavras-chave')) { addCarac('Palavras-chave', r.palavras.join(', ')); feito.push(`${r.palavras.length} palavra(s)-chave`); }
        if (r.imagem && (novo ? !pendentes.length : !p.arquivos_imagens.length)) {
          const blob = await (await fetch(r.imagem)).blob();
          const arquivo = new File([blob], 'capa-do-link.' + (blob.type.split('/')[1] || 'jpg'), { type: blob.type });
          if (novo) {
            pendentes.push(arquivo);
            $('#fotos-novas').insertAdjacentHTML('beforeend', `<div class="f"><img src="${URL.createObjectURL(arquivo)}" alt=""><span class="capa">CAPA</span></div>`);
          } else {
            const atual = await api(`/api/admin/produtos/${p.id}/imagens`, { method: 'POST', body: { dados: await reduzirFoto(arquivo) } });
            toast('Foto trazida do link.'); editarProduto(atual); produtos();
            return;
          }
          feito.push('foto');
        }
        const el = $('#link-info');
        const aviso = r.aviso ? ` <span class="vermelho">${esc(r.aviso)}</span>` : '';
        if (el) el.innerHTML = feito.length ? `✔ Carreguei: <b>${feito.join(', ')}</b>${r.site ? ` (de ${esc(r.site)})` : ''}. Confira e ajuste antes de salvar. A <b>categoria</b> e o tamanho você preenche à mão.${aviso}` : `Nada novo para preencher (os campos já estavam preenchidos).${aviso}`;
        toast(feito.length ? `Carreguei: ${feito.join(', ')}.` : 'Nada novo para preencher.');
        return true;
      } catch (err) {
        const el = $('#link-info'); if (el) el.innerHTML = `<span class="vermelho">${esc(err.message)}</span> Se o site bloqueia o sistema (erro 403), use o atalho abaixo: ele copia os dados direto do seu navegador.`;
        $('#atalho-link').open = true;
        toast(err.message);
      } finally { b.disabled = false; b.innerHTML = rotulo; }
    };
    $('#carregar-link').onclick = (e) => {
      const url = $('#p-maker').value.trim();
      if (!/^https?:\/\//i.test(url)) return toast('Cole primeiro o link (começa com https://).');
      carregarInfo(e.currentTarget, { url });
    };
    $('#usar-colado').onclick = (e) => {
      const texto = $('#dados-colados').value.trim();
      let colado;
      try { colado = JSON.parse(texto); } catch { return toast('Cole aqui o texto que o atalho copiou (clique no favorito com a página do modelo aberta).'); }
      if (!$('#p-maker').value.trim() && colado.url) { $('#p-maker').value = colado.url; $('#p-maker').dispatchEvent(new Event('input')); }
      carregarInfo(e.currentTarget, { colado }).then((ok) => { if (ok) $('#dados-colados').value = ''; });
    };
    const catCampo = CategoriaCampo.montar($('#p-cat'), categorias());
    $('#add-var').onclick = () => { $('#variacoes').insertAdjacentHTML('beforeend', linhaVariacao('', '')); $('#variacoes .var:last-child input').focus(); };
    $('#add-pers').onclick = () => { $('#pers-campos').insertAdjacentHTML('beforeend', linhaPers({ rotulo: '', max: 20, obrigatorio: true })); $('#pers-campos .pers:last-child input').focus(); };
    $('#add-carac').onclick = () => { $('#caracs').insertAdjacentHTML('beforeend', linhaCarac({ nome: '', valor: '' })); $('#caracs .carac:last-child select').focus(); };
    $('#caracs').onchange = (e) => {
      const s = e.target.closest('select[name=cs]'); if (!s) return;
      const campo = s.closest('.carac').querySelector('[name=cn]');
      campo.hidden = s.value !== '__outra';
      if (!campo.hidden) campo.focus();
    };
    $('#caracs').onclick = (e) => { const b = e.target.closest('[data-rm-carac]'); if (b) b.closest('.carac').remove(); };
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
    $('#form-produto').onsubmit = async (ev) => {
      ev.preventDefault();
      if (!catCampo.valida()) return toast('Categoria nova: clique em “Criar categoria” (ou escolha uma existente).');
      const corpo = {
        nome: $('#p-nome').value, preco: $('#p-preco').value, categoria: $('#p-cat').value, prazo_dias: $('#p-prazo').value,
        ideia, descricao: $('#p-desc').value, caracteristicas: [...document.querySelectorAll('#caracs .carac')].map((l) => ({ nome: l.querySelector('[name=cs]').value === '__outra' ? l.querySelector('[name=cn]').value : l.querySelector('[name=cs]').value, valor: l.querySelector('[name=cv]').value })), makerworld_url: $('#p-maker').value, cores: $('#p-cores').value, estoque: $('#p-estoque').value, estoque_grade: !$('#estoque-grade').hidden ? gradeValores : undefined,
        peso_g: $('#p-peso').value, largura_cm: $('#p-larg').value, altura_cm: $('#p-alt').value, comprimento_cm: $('#p-comp').value,
        ativo: $('#p-ativo').checked, destaque: $('#p-dest').checked,
        promo_pct: $('#p-promo').value, promo_ate: $('#p-promo-ate').value, preco_revenda: $('#p-revenda').value,
        variacao_rotulo: $('#p-var-rot').value,
        personalizacao_campos: [...document.querySelectorAll('#pers-campos .pers')].map((l) => ({ rotulo: l.querySelector('[name=pr]').value, max: l.querySelector('[name=pm]').value, obrigatorio: l.querySelector('[name=po]').checked })).filter((c) => c.rotulo.trim()), ml_item_id: $('#p-ml').value, tiktok_item_id: $('#p-tiktok').value,
        variacoes: [...document.querySelectorAll('#variacoes .var')].map((l) => ({ nome: l.querySelector('[name=vn]').value, preco: l.querySelector('[name=vp]').value })).filter((v) => v.nome.trim()),
      };
      try {
        const salvo = await api(novo ? '/api/admin/produtos' : '/api/admin/produtos/' + p.id, { method: novo ? 'POST' : 'PUT', body: corpo });
        let final = salvo;
        for (const arquivo of pendentes) {
          try { final = await api(`/api/admin/produtos/${salvo.id}/imagens`, { method: 'POST', body: { dados: await reduzirFoto(arquivo) } }); }
          catch (err) { toast(err.message); }
        }
        toast(novo ? 'Produto criado!' : 'Produto salvo.');
        produtos();
        if (novo && !pendentes.length) editarProduto(final);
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
    const pendentes = []; // produto novo: as fotos sobem depois que ele é criado
    $('#nova-foto')?.addEventListener('change', async (ev) => {
      if (novo) {
        for (const arquivo of ev.target.files) {
          pendentes.push(arquivo);
          $('#fotos-novas').insertAdjacentHTML('beforeend', `<div class="f"><img src="${URL.createObjectURL(arquivo)}" alt="">${pendentes.length === 1 ? '<span class="capa">CAPA</span>' : ''}</div>`);
        }
        ev.target.value = '';
        return;
      }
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


  return { abrir };
})();
