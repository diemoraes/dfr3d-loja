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
        ${c.quantidade > 1 ? `<span>${c.quantidade}×</span>` : ''}${c.cor ? `<span>🎨 ${esc(c.cor)}</span>` : ''}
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
        const ids = [...lista.querySelectorAll('[data-cartao]')].map((n) => Number(n.dataset.cartao));
        try { await ctx.api('/api/admin/producao/mover', { method: 'POST', body: { coluna, ids } }); }
        catch (err) { ctx.toast(err.message); }
        recarregar();
      });
    });
  }

  function linhaInsumo(i = {}, esc) {
    return `<div class="linha-campos insumo-cartao" style="--cols:3;align-items:end">
      <div class="campo" style="margin:0"><select name="ins">${dados.insumos.filter((x) => x.ativo || x.id === i.insumo_id).map((x) => `<option value="${x.id}" ${x.id === i.insumo_id ? 'selected' : ''}>${esc(nomeInsumo(x))} (${esc(x.unidade)})</option>`).join('')}</select></div>
      <div class="campo" style="margin:0"><input name="qtd" type="number" min="1" value="${i.quantidade || ''}" placeholder="Quantidade total"></div>
      <div><button type="button" class="link-btn" data-rm-ins>remover</button></div></div>`;
  }

  function editarCartao(c) {
    const { esc } = ctx;
    const novo = !c.id;
    c = { titulo: '', quantidade: 1, cor: '', categoria: '', link: '', observacoes: '', pedido_codigo: '', impressora_id: null, insumos: [], repasse_cents: null, revenda_cents: null, ...c };
    const categorias = [...new Set(dados.cartoes.map((x) => x.categoria).filter(Boolean))];
    ctx.abrirGaveta(`<span class="etiqueta">${novo ? 'Nova peça' : 'Peça'}</span><h2>${esc(c.titulo || 'Nova peça')}</h2>
      <form id="form-cartao">
        <div class="campo"><label for="c-titulo">Peça</label><input id="c-titulo" value="${esc(c.titulo)}" required></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="c-coluna">Etapa</label><select id="c-coluna">${Object.entries(dados.colunas).map(([k, v]) => `<option value="${k}" ${k === c.coluna ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
          <div class="campo"><label for="c-imp">Impressora</label><select id="c-imp"><option value="">—</option>${dados.impressoras.filter((i) => i.ativo || i.id === c.impressora_id).map((i) => `<option value="${i.id}" ${i.id === c.impressora_id ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select></div>
          <div class="campo"><label for="c-qtd">Quantidade</label><input id="c-qtd" type="number" min="1" value="${c.quantidade}"></div>
        </div>
        <div class="linha-campos">
          <div class="campo"><label for="c-cor">Cor impressa</label><input id="c-cor" value="${esc(c.cor)}"></div>
          <div class="campo"><label for="c-cat">Categoria</label><input id="c-cat" value="${esc(c.categoria)}" list="cats-prod"><datalist id="cats-prod">${categorias.map((x) => `<option>${esc(x)}`).join('')}</datalist></div>
        </div>
        <div class="campo"><label for="c-link">Link do modelo <span class="suave">(MakerWorld, Printables…)</span></label>
          <div class="copiar"><input id="c-link" value="${esc(c.link)}" placeholder="https://">${c.link ? `<a class="btn pequeno contorno" href="${esc(c.link)}" target="_blank" rel="noopener"><span>Abrir ↗</span></a>` : ''}</div></div>
        <div class="linha-campos" style="--cols:3">
          <div class="campo"><label for="c-rep">Repasse DFR (R$)</label><input id="c-rep" inputmode="decimal" value="${reaisTexto(c.repasse_cents)}"></div>
          <div class="campo"><label for="c-rev">Revenda Kelly (R$)</label><input id="c-rev" inputmode="decimal" value="${reaisTexto(c.revenda_cents)}"></div>
          <div class="campo"><label for="c-ped">Pedido</label><input id="c-ped" value="${esc(c.pedido_codigo)}" placeholder="DFR-… / REV-…"></div>
        </div>
        <div class="campo"><label for="c-obs">Observações</label><textarea id="c-obs" style="min-height:70px">${esc(c.observacoes)}</textarea></div>
        <label>Insumos gastos nesta peça <span class="suave">(total para a quantidade; sai do estoque em Pronto)</span></label>
        <div id="insumos-cartao">${c.insumos.map((i) => linhaInsumo(i, esc)).join('')}</div>
        ${dados.insumos.length ? '<button type="button" class="link-btn" id="add-ins">+ adicionar insumo</button>' : '<p class="ajuda">Cadastre os insumos na aba 🧵 Insumos para controlar o gasto.</p>'}
        ${c.insumos_baixados ? '<p class="ajuda">✔ Os insumos desta peça já foram descontados do estoque.</p>' : ''}
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-cartao" style="margin-left:auto">Excluir peça</button>'}</div>
      </form>`);
    const $ = (s) => document.querySelector(s);
    $('#add-ins')?.addEventListener('click', () => $('#insumos-cartao').insertAdjacentHTML('beforeend', linhaInsumo({}, esc)));
    $('#insumos-cartao').onclick = (e) => { const b = e.target.closest('[data-rm-ins]'); if (b) b.closest('.insumo-cartao').remove(); };
    $('#form-cartao').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { titulo: $('#c-titulo').value, coluna: $('#c-coluna').value, impressora_id: $('#c-imp').value || null, quantidade: $('#c-qtd').value,
        cor: $('#c-cor').value, categoria: $('#c-cat').value, link: $('#c-link').value.trim(), repasse: $('#c-rep').value, revenda: $('#c-rev').value,
        pedido_codigo: $('#c-ped').value, observacoes: $('#c-obs').value,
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
      ${dados.insumos.length ? `<div class="tabela-wrap"><table><thead><tr><th>Insumo</th><th>Tipo</th><th>Estoque</th><th>Mínimo</th></tr></thead><tbody>
        ${dados.insumos.map((i) => `<tr data-insumo="${i.id}" ${i.ativo ? '' : 'style="opacity:.5"'}>
          <td><strong>${esc(i.nome)}</strong>${i.cor ? ` <span class="suave">· ${esc(i.cor)}</span>` : ''}${i.observacoes ? `<div class="suave" style="font-size:.8rem">${esc(i.observacoes)}</div>` : ''}</td>
          <td>${esc(dados.tipos[i.tipo] || i.tipo)}</td>
          <td><strong ${i.estoque <= i.estoque_minimo ? 'class="vermelho"' : ''}>${i.estoque.toLocaleString('pt-BR')} ${esc(i.unidade)}</strong>${i.estoque <= i.estoque_minimo ? ' ⚠️' : ''}</td>
          <td>${i.estoque_minimo.toLocaleString('pt-BR')} ${esc(i.unidade)}</td></tr>`).join('')}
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
        <div class="campo"><label for="i-obs">Observações</label><input id="i-obs" value="${esc(i.observacoes)}" placeholder="Marca, fornecedor, material…"></div>
        <label class="toggle"><input type="checkbox" id="i-ativo" ${i.ativo ? 'checked' : ''}> Em uso</label>
        <div class="acoes-gaveta"><button class="btn"><span>${novo ? 'Criar' : 'Salvar'}</span></button>
          ${novo ? '' : '<button type="button" class="link-btn" id="excluir-insumo" style="margin-left:auto">Excluir</button>'}</div>
      </form>`);
    const $ = (s) => document.querySelector(s);
    $('#form-insumo').onsubmit = async (e) => {
      e.preventDefault();
      const corpo = { nome: $('#i-nome').value, tipo: $('#i-tipo').value, cor: $('#i-cor').value, unidade: $('#i-uni').value,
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
      }).join('')}</div>` : '<div class="caixa vazio"><p class="suave">Nenhuma impressora cadastrada. Elas também são criadas ao importar a planilha.</p></div>'}`;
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
