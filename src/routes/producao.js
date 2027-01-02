// Produção: quadro estilo Trello (um cartão por peça), insumos e impressoras — painel → Produção
import { db, lerJson, STATUS_REVENDA } from '../db.js';
import { sendJson, readJson, HttpError, limpar, exigir, reais } from '../http.js';
import { exigirAdmin } from '../auth.js';

export const COLUNAS_PRODUCAO = { ideias: 'Ideias', fila: 'A imprimir', imprimindo: 'Imprimindo', acabamento: 'Acabamento', pronto: 'Pronto' };
export const TIPOS_INSUMO = { filamento: 'Filamento', argola: 'Argola', saco: 'Saco', embalagem: 'Embalagem', outro: 'Outro' };
export const UNIDADES = { g: 'gramas', un: 'unidades', m: 'metros' };

function transacao(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const buscar = (tabela, id, nome) => {
  const r = db.prepare(`SELECT * FROM ${tabela} WHERE id = ?`).get(Number(id));
  if (!r) throw new HttpError(404, `${nome} não encontrado(a).`);
  return r;
};
const cartaoSaida = (c) => ({ ...c, insumos: lerJson(c.insumos) });
const centavosOuNulo = (v, rotulo) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const c = reais(v);
  exigir(Number.isFinite(c) && c >= 0, `${rotulo} inválido.`);
  return c;
};
const proximaPosicao = (coluna) => (db.prepare('SELECT MAX(posicao) m FROM producao_cartoes WHERE coluna = ?').get(coluna).m ?? -1) + 1;

// ---------- Estoque de insumos: sai quando a peça chega em "Pronto", volta se ela sair de lá ----------
function movimentarInsumos(lista, sinal) {
  for (const i of lista) db.prepare('UPDATE insumos SET estoque = estoque + ? WHERE id = ?').run(sinal * i.quantidade, i.insumo_id);
}

/** Aplica nova coluna e/ou nova lista de insumos mantendo o estoque certo. Chamar dentro de transacao(). */
function aplicarMudancas(cartao, { coluna = cartao.coluna, insumos = lerJson(cartao.insumos) }) {
  if (cartao.insumos_baixados) movimentarInsumos(lerJson(cartao.insumos), +1);
  const baixar = coluna === 'pronto';
  if (baixar) movimentarInsumos(insumos, -1);
  db.prepare("UPDATE producao_cartoes SET coluna = ?, insumos = ?, insumos_baixados = ?, atualizado_em = datetime('now','localtime') WHERE id = ?")
    .run(coluna, JSON.stringify(insumos), baixar ? 1 : 0, cartao.id);
}

function dadosCartao(b, atual = {}) {
  const titulo = limpar(b.titulo ?? atual.titulo, 255);
  exigir(titulo, 'Informe o nome da peça.');
  const coluna = b.coluna ?? atual.coluna ?? 'fila';
  exigir(COLUNAS_PRODUCAO[coluna], 'Coluna inválida.');
  const quantidade = Math.floor(Number(b.quantidade ?? atual.quantidade ?? 1));
  exigir(quantidade >= 1 && quantidade <= 10000, 'Quantidade inválida.');
  const impressora = b.impressora_id === undefined ? atual.impressora_id ?? null : (b.impressora_id ? Number(b.impressora_id) : null);
  if (impressora) buscar('impressoras', impressora, 'Impressora');
  const link = limpar(b.link ?? atual.link, 600);
  exigir(!link || /^https?:\/\//i.test(link), 'O link precisa começar com http:// ou https://.');
  const insumos = b.insumos === undefined ? lerJson(atual.insumos) : (Array.isArray(b.insumos) ? b.insumos : [])
    .map((i) => ({ insumo_id: Number(i.insumo_id), quantidade: Math.floor(Number(i.quantidade)) }))
    .filter((i) => i.insumo_id && i.quantidade > 0);
  for (const i of insumos) buscar('insumos', i.insumo_id, 'Insumo');
  exigir(new Set(insumos.map((i) => i.insumo_id)).size === insumos.length, 'O mesmo insumo aparece duas vezes na peça.');
  return {
    titulo, coluna, quantidade, impressora_id: impressora, link, insumos,
    categoria: limpar(b.categoria ?? atual.categoria, 120),
    cor: limpar(b.cor ?? atual.cor, 120),
    observacoes: limpar(b.observacoes ?? atual.observacoes, 3000),
    pedido_codigo: limpar(b.pedido_codigo ?? atual.pedido_codigo, 40).toUpperCase(),
    repasse_cents: b.repasse === undefined ? atual.repasse_cents ?? null : centavosOuNulo(b.repasse, 'Valor de repasse'),
    revenda_cents: b.revenda === undefined ? atual.revenda_cents ?? null : centavosOuNulo(b.revenda, 'Valor de revenda'),
  };
}

const CAMPOS_CARTAO = ['titulo', 'categoria', 'link', 'quantidade', 'cor', 'impressora_id', 'observacoes', 'repasse_cents', 'revenda_cents', 'pedido_codigo'];

function novoCartao(d) {
  const info = db.prepare(`INSERT INTO producao_cartoes (coluna, posicao, ${CAMPOS_CARTAO.join(', ')}) VALUES (?, ?, ${CAMPOS_CARTAO.map(() => '?').join(', ')})`)
    .run(d.coluna, proximaPosicao(d.coluna), ...CAMPOS_CARTAO.map((c) => d[c]));
  const cartao = db.prepare('SELECT * FROM producao_cartoes WHERE id = ?').get(Number(info.lastInsertRowid));
  if (d.insumos.length || d.coluna === 'pronto') aplicarMudancas(cartao, { coluna: d.coluna, insumos: d.insumos });
  return Number(info.lastInsertRowid);
}

// ---------- Importação da planilha "Peças para Imprimir" (Google Sheets) ----------
/** Nomes diferentes na planilha para a mesma máquina. */
const MESMA_IMPRESSORA = { moraes01: 'Moraes' };

/** CSV (RFC 4180) → linhas. */
export function lerCsv(texto) {
  const linhas = []; let linha = [], campo = '', aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ',') { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

/**
 * Colunas: Feito | AMS | <seção> | Link | Quantidade | Cor impressa | Valor Repasse - DFR | Valor Revenda - Kelly.
 * Cada seção começa com uma linha de cabeçalho (coluna D = "Link"). "Feito" com um nome curto é a impressora
 * onde a peça foi feita (vai para Pronto); textos longos ali viram observação.
 */
export function cartoesDaPlanilha(linhas) {
  let secao = '';
  const cartoes = [];
  for (const bruta of linhas) {
    const [feito, ams, nome, link, qtd, cor, repasse, revenda] = [...bruta, '', '', '', '', '', '', '', ''].map((x) => String(x).trim());
    if (link.toLowerCase() === 'link') { secao = nome.replace(/^Produtos?\s+/i, ''); continue; }
    if (!nome) continue;
    const curto = feito && feito.length <= 12;
    const junto = curto ? feito.replace(/([A-Za-zÀ-ú])\s+(\d)/, '$1$2') : '';
    const impressora = MESMA_IMPRESSORA[junto.toLowerCase()] || junto;
    const qtdNum = parseInt(qtd, 10);
    const obs = [!curto && feito, ams && `AMS: ${ams}`, qtd && String(qtdNum) !== qtd && `Quantidade: ${qtd}`, link && !/^https?:\/\//i.test(link) && link !== nome && link]
      .filter(Boolean).join('\n');
    const preco = (v) => { const c = reais(v); return v && Number.isFinite(c) ? c : null; };
    cartoes.push({
      titulo: nome.slice(0, 255), categoria: secao.slice(0, 120), link: /^https?:\/\//i.test(link) ? link.slice(0, 600) : '',
      quantidade: qtdNum > 0 ? qtdNum : 1, cor: cor.slice(0, 120), impressora, observacoes: obs.slice(0, 3000),
      repasse_cents: preco(repasse), revenda_cents: preco(revenda),
      coluna: impressora ? 'pronto' : qtd ? 'fila' : 'ideias',
    });
  }
  return cartoes;
}

async function baixarPlanilha(url) {
  const id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(String(url || ''))?.[1];
  exigir(id, 'Cole o link da planilha do Google (docs.google.com/spreadsheets/d/...).');
  const gid = /[#&?]gid=(\d+)/.exec(url)?.[1] || '0';
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  const tipo = res.headers.get('content-type') || '';
  if (!res.ok || !tipo.includes('text/csv')) throw new HttpError(400, 'Não consegui ler a planilha. Ela precisa estar compartilhada como "Qualquer pessoa com o link pode ver".');
  return res.text();
}

export function rotasProducao(r) {
  r.get('/api/admin/producao', (req, res) => {
    exigirAdmin(req);
    sendJson(res, 200, {
      colunas: COLUNAS_PRODUCAO, tipos: TIPOS_INSUMO, unidades: UNIDADES,
      cartoes: db.prepare('SELECT * FROM producao_cartoes ORDER BY coluna, posicao, id').all().map(cartaoSaida),
      impressoras: db.prepare('SELECT * FROM impressoras ORDER BY ativo DESC, nome').all(),
      insumos: db.prepare('SELECT * FROM insumos ORDER BY ativo DESC, tipo, nome').all(),
    });
  });

  // ---------- Cartões ----------
  r.post('/api/admin/producao/cartoes', async (req, res) => {
    exigirAdmin(req);
    const d = dadosCartao(await readJson(req));
    const id = transacao(() => novoCartao(d));
    sendJson(res, 201, cartaoSaida(buscar('producao_cartoes', id, 'Cartão')));
  });

  r.put('/api/admin/producao/cartoes/:id', async (req, res, { params }) => {
    exigirAdmin(req);
    const atual = buscar('producao_cartoes', params.id, 'Cartão');
    const d = dadosCartao(await readJson(req), atual);
    transacao(() => {
      db.prepare(`UPDATE producao_cartoes SET ${CAMPOS_CARTAO.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...CAMPOS_CARTAO.map((c) => d[c]), atual.id);
      if (d.coluna !== atual.coluna) db.prepare('UPDATE producao_cartoes SET posicao = ? WHERE id = ?').run(proximaPosicao(d.coluna), atual.id);
      aplicarMudancas(atual, { coluna: d.coluna, insumos: d.insumos });
    });
    sendJson(res, 200, cartaoSaida(buscar('producao_cartoes', atual.id, 'Cartão')));
  });

  r.delete('/api/admin/producao/cartoes/:id', (req, res, { params }) => {
    exigirAdmin(req);
    const c = buscar('producao_cartoes', params.id, 'Cartão');
    transacao(() => {
      if (c.insumos_baixados) movimentarInsumos(lerJson(c.insumos), +1); // peça apagada: devolve o que tinha saído
      db.prepare('DELETE FROM producao_cartoes WHERE id = ?').run(c.id);
    });
    sendJson(res, 200, { ok: true });
  });

  // Arrastar e soltar: a coluna de destino com a ordem final dos cartões
  r.post('/api/admin/producao/mover', async (req, res) => {
    exigirAdmin(req);
    const { coluna, ids } = await readJson(req);
    exigir(COLUNAS_PRODUCAO[coluna], 'Coluna inválida.');
    exigir(Array.isArray(ids) && ids.length <= 2000, 'Lista de cartões inválida.');
    transacao(() => ids.forEach((id, posicao) => {
      const c = buscar('producao_cartoes', id, 'Cartão');
      if (c.coluna !== coluna) aplicarMudancas(c, { coluna });
      db.prepare('UPDATE producao_cartoes SET posicao = ? WHERE id = ?').run(posicao, c.id);
    }));
    sendJson(res, 200, { ok: true });
  });

  // Um cartão por item de um pedido da loja/PDV ou de uma encomenda de revenda
  r.post('/api/admin/producao/do-pedido', async (req, res) => {
    exigirAdmin(req);
    const codigo = limpar((await readJson(req)).codigo, 40).toUpperCase();
    const pedido = db.prepare('SELECT codigo, cliente_nome AS quem, itens FROM pedidos WHERE codigo = ?').get(codigo)
      || db.prepare('SELECT r.codigo, u.nome AS quem, r.itens, r.status FROM revenda_pedidos r JOIN usuarios u ON u.id = r.usuario_id WHERE r.codigo = ?').get(codigo);
    if (!pedido) throw new HttpError(404, 'Pedido não encontrado.');
    exigir(!db.prepare('SELECT 1 FROM producao_cartoes WHERE pedido_codigo = ?').get(codigo), `O pedido ${codigo} já está no quadro de produção.`);
    const itens = lerJson(pedido.itens);
    transacao(() => itens.forEach((i) => novoCartao({
      titulo: `${i.nome}${i.variacao ? ` (${i.variacao})` : ''}`.slice(0, 255), coluna: 'fila', quantidade: i.quantidade, cor: i.cor || '',
      categoria: (pedido.status ? `Revenda — ${pedido.quem}` : `Pedido — ${pedido.quem}`).slice(0, 120), link: '', impressora_id: null,
      observacoes: [i.personalizacao && `Personalização: ${i.personalizacao}`].filter(Boolean).join('\n'),
      repasse_cents: null, revenda_cents: null, pedido_codigo: codigo, insumos: [],
    })));
    sendJson(res, 201, { criados: itens.length, status_revenda: pedido.status ? STATUS_REVENDA[pedido.status] : undefined });
  });

  r.post('/api/admin/producao/importar', async (req, res) => {
    exigirAdmin(req);
    const cartoes = cartoesDaPlanilha(lerCsv(await baixarPlanilha((await readJson(req)).url)));
    exigir(cartoes.length, 'Não encontrei peças na planilha.');
    const resultado = transacao(() => {
      let criados = 0, repetidos = 0;
      const impressoras = new Map(db.prepare('SELECT id, nome FROM impressoras').all().map((i) => [i.nome.toLowerCase(), i.id]));
      for (const c of cartoes) {
        if (db.prepare('SELECT 1 FROM producao_cartoes WHERE titulo = ? AND categoria = ?').get(c.titulo, c.categoria)) { repetidos++; continue; }
        let impressoraId = null;
        if (c.impressora) {
          impressoraId = impressoras.get(c.impressora.toLowerCase());
          if (!impressoraId) {
            impressoraId = Number(db.prepare('INSERT INTO impressoras (nome) VALUES (?)').run(c.impressora).lastInsertRowid);
            impressoras.set(c.impressora.toLowerCase(), impressoraId);
          }
        }
        novoCartao({ ...c, impressora_id: impressoraId, pedido_codigo: '', insumos: [] });
        criados++;
      }
      return { criados, repetidos, impressoras: impressoras.size };
    });
    sendJson(res, 200, resultado);
  });

  // ---------- Impressoras ----------
  const dadosImpressora = (b) => {
    const nome = limpar(b.nome, 80);
    exigir(nome, 'Informe o nome da impressora.');
    return [nome, limpar(b.modelo, 120), limpar(b.local, 120), limpar(b.observacoes, 1000), b.ativo === false ? 0 : 1];
  };
  const nomeRepetido = (e) => { if (/UNIQUE|Duplicate/i.test(e.message)) throw new HttpError(400, 'Já existe uma impressora com esse nome.'); throw e; };
  r.post('/api/admin/producao/impressoras', async (req, res) => {
    exigirAdmin(req);
    const d = dadosImpressora(await readJson(req));
    try { db.prepare('INSERT INTO impressoras (nome, modelo, local, observacoes, ativo) VALUES (?, ?, ?, ?, ?)').run(...d); } catch (e) { nomeRepetido(e); }
    sendJson(res, 201, { ok: true });
  });
  r.put('/api/admin/producao/impressoras/:id', async (req, res, { params }) => {
    exigirAdmin(req);
    const i = buscar('impressoras', params.id, 'Impressora');
    const d = dadosImpressora(await readJson(req));
    try { db.prepare('UPDATE impressoras SET nome = ?, modelo = ?, local = ?, observacoes = ?, ativo = ? WHERE id = ?').run(...d, i.id); } catch (e) { nomeRepetido(e); }
    sendJson(res, 200, { ok: true });
  });
  r.delete('/api/admin/producao/impressoras/:id', (req, res, { params }) => {
    exigirAdmin(req);
    const i = buscar('impressoras', params.id, 'Impressora');
    transacao(() => {
      db.prepare('UPDATE producao_cartoes SET impressora_id = NULL WHERE impressora_id = ?').run(i.id);
      db.prepare('DELETE FROM impressoras WHERE id = ?').run(i.id);
    });
    sendJson(res, 200, { ok: true });
  });

  // ---------- Insumos ----------
  const dadosInsumo = (b) => {
    const nome = limpar(b.nome, 160);
    exigir(nome, 'Informe o nome do insumo.');
    exigir(TIPOS_INSUMO[b.tipo], 'Tipo de insumo inválido.');
    exigir(UNIDADES[b.unidade], 'Unidade inválida.');
    const estoque = Math.round(Number(b.estoque) || 0), minimo = Math.max(0, Math.round(Number(b.estoque_minimo) || 0));
    exigir(Math.abs(estoque) <= 100_000_000, 'Estoque inválido.');
    return [nome, b.tipo, limpar(b.cor, 60), b.unidade, estoque, minimo, limpar(b.observacoes, 1000), b.ativo === false ? 0 : 1];
  };
  r.post('/api/admin/producao/insumos', async (req, res) => {
    exigirAdmin(req);
    db.prepare('INSERT INTO insumos (nome, tipo, cor, unidade, estoque, estoque_minimo, observacoes, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...dadosInsumo(await readJson(req)));
    sendJson(res, 201, { ok: true });
  });
  r.put('/api/admin/producao/insumos/:id', async (req, res, { params }) => {
    exigirAdmin(req);
    const i = buscar('insumos', params.id, 'Insumo');
    db.prepare('UPDATE insumos SET nome = ?, tipo = ?, cor = ?, unidade = ?, estoque = ?, estoque_minimo = ?, observacoes = ?, ativo = ? WHERE id = ?').run(...dadosInsumo(await readJson(req)), i.id);
    sendJson(res, 200, { ok: true });
  });
  r.delete('/api/admin/producao/insumos/:id', (req, res, { params }) => {
    exigirAdmin(req);
    const i = buscar('insumos', params.id, 'Insumo');
    const emUso = db.prepare('SELECT insumos FROM producao_cartoes').all().some((c) => lerJson(c.insumos).some((x) => x.insumo_id === i.id));
    exigir(!emUso, 'Este insumo está em peças do quadro. Tire das peças ou desmarque "Em uso" em vez de excluir.');
    db.prepare('DELETE FROM insumos WHERE id = ?').run(i.id);
    sendJson(res, 200, { ok: true });
  });
}
