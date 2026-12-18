// Preço automático site → Mercado Livre e TikTok Shop (ao salvar a ficha no painel).
//
// Regra: ao mudar o preço no site, cada canal vinculado é atualizado pela fórmula
// do canal — ML inverte o desconto de importação (site ÷ (1 − desconto)) e o
// TikTok aplica o acréscimo de publicação — sempre terminando em ,90.
//
// TRAVA: um canal (ou variação/SKU) só é atualizado se o preço atual dele for o
// esperado a partir do preço ANTIGO do site, ou seja, se ele estava em sincronia
// com a regra. Preço divergente (ajustado à mão de propósito, ex.: Urso Polar
// R$ 20,00 no site × R$ 35,00 no ML) é pulado e reportado — nunca sobrescrito
// em silêncio.
//
// Este módulo é puro (sem banco, sem rede): as fórmulas, a trava e o plano de
// atualização de cada anúncio moram aqui para poderem ser testados isolados.
// Quem fala com as APIs são src/mercadolivre.js e src/tiktokshop.js.

const paraCentavos = (reais) => Math.round(Number(reais) * 100);

/**
 * Preço no Mercado Livre a partir do preço do site: inverte o desconto de
 * importação configurado (padrão 15%) e sobe para o próximo valor terminado
 * em ,90. Ex.: site R$ 29,90 → 29,90 ÷ 0,85 = R$ 35,18 → R$ 35,90 (o mesmo
 * valor editado à mão em 18/12/2026); site R$ 50,90 → R$ 59,88 → R$ 59,90.
 * O arredondamento é para cima (e não para o ,90 mais próximo, que daria
 * R$ 34,90 no primeiro exemplo) para o anúncio nunca ficar abaixo do preço
 * do site somado à margem do canal.
 */
export function precoMercadoLivreDoSite(precoSiteCents, descontoPct = 15) {
  const pct = Math.min(Math.max(Number(descontoPct) || 0, 0), 90);
  const bruto = precoSiteCents * 100 / (100 - pct);
  return Math.max(90, Math.ceil((bruto - 90) / 100) * 100 + 90);
}

/**
 * Preço no TikTok Shop a partir do preço do site: acréscimo de publicação
 * configurado (padrão 18%) e arredondamento para o ,90 mais próximo — mesma
 * conta que a publicação/sincronização já fazia. Ex.: R$ 29,90 → R$ 34,90.
 */
export function precoTikTokDoSite(precoSiteCents, acrescimoPct = 18) {
  const pct = Math.max(Number(acrescimoPct) || 0, 0);
  const comAcrescimo = Math.round(precoSiteCents * (100 + pct) / 100);
  return Math.max(90, Math.round((comAcrescimo - 90) / 100) * 100 + 90);
}

/**
 * A trava: o preço atual do canal está em sincronia com a regra aplicada ao
 * preço antigo do site? Compara em centavos já arredondados (tolerância de
 * 1 centavo para o vai-e-vem float das APIs).
 */
export function emSincronia(precoAtualCents, precoEsperadoCents) {
  return Number.isFinite(precoAtualCents) && Math.abs(Math.round(precoAtualCents) - Math.round(precoEsperadoCents)) <= 1;
}

const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const normalizarTexto = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Plano de atualização de UM anúncio do ML, a partir do item lido da API
 * (GET /items/{id}) e do produto do site antes/depois ({preco_cents,
 * variacoes:[{nome, preco_cents}]}). Sem variações: atualiza `price` se
 * estiver em sincronia com o preço antigo. Com variações: cada variação é
 * casada pelo nome com a opção da ficha (preço próprio dela) ou cai no preço
 * base; só as em sincronia são atualizadas, as divergentes são puladas e
 * contadas. Não faz rede: devolve o corpo do PUT para quem chamou enviar.
 */
export function planejarPrecoML(item, produtoAntigo, produtoNovo, descontoPct = 15) {
  const precoNovo = precoMercadoLivreDoSite(produtoNovo.preco_cents, descontoPct);
  const variacoes = item?.variations || [];
  if (variacoes.length) {
    const precoSiteDaVariacao = (produto, v) => {
      const valores = (v.attribute_combinations || []).map((c) => normalizarTexto(c.value_name));
      const opcao = (produto.variacoes || []).find((o) => valores.includes(normalizarTexto(o.nome)));
      return opcao ? Number(opcao.preco_cents) : Number(produto.preco_cents);
    };
    const elegiveis = variacoes.filter((v) => emSincronia(
      paraCentavos(v.price ?? item.price),
      precoMercadoLivreDoSite(precoSiteDaVariacao(produtoAntigo, v), descontoPct)));
    const puladas = variacoes.length - elegiveis.length;
    if (!elegiveis.length) {
      const esperadoAntigo = precoMercadoLivreDoSite(produtoAntigo.preco_cents, descontoPct);
      return { atualizar: false, preco_novo_cents: precoNovo, variacoes_puladas: puladas,
        motivo: `preço divergente da regra (esperado ${brl(esperadoAntigo)} pelo preço antigo do site) — não alterado` };
    }
    return { atualizar: true, preco_novo_cents: precoNovo, variacoes_puladas: puladas,
      corpo: { variations: elegiveis.map((v) => ({
        id: v.id,
        price: precoMercadoLivreDoSite(precoSiteDaVariacao(produtoNovo, v), descontoPct) / 100,
      })) } };
  }
  const esperadoAntigo = precoMercadoLivreDoSite(produtoAntigo.preco_cents, descontoPct);
  const atual = paraCentavos(item?.price);
  if (!emSincronia(atual, esperadoAntigo)) {
    return { atualizar: false, preco_novo_cents: precoNovo, variacoes_puladas: 0,
      motivo: `preço ${brl(atual)} divergente da regra (esperado ${brl(esperadoAntigo)} pelo preço antigo do site) — não alterado` };
  }
  return { atualizar: true, preco_novo_cents: precoNovo, variacoes_puladas: 0, corpo: { price: precoNovo / 100 } };
}

/**
 * Plano de atualização do produto no TikTok Shop. `skus` traz, por SKU, o
 * preço atual no TikTok e o preço do site correspondente ANTES da mudança
 * (base ou variação casada). Só atualiza com o produto ativo (a API de preço
 * não aceita em auditoria/desativado) e com todos os SKUs em sincronia;
 * qualquer divergência pula o canal inteiro (a sincronização existente
 * atualiza todos os SKUs de uma vez, não dá para pular um só).
 */
export function planejarPrecoTikTok({ status, skus }, precoNovoSiteCents, acrescimoPct = 18) {
  const precoNovo = precoTikTokDoSite(precoNovoSiteCents, acrescimoPct);
  if (status !== 'ACTIVATE') {
    return { atualizar: false, preco_novo_cents: precoNovo,
      motivo: `produto não está ativo no TikTok (status ${status || 'desconhecido'}) — preço não atualizado` };
  }
  const divergente = (skus || []).find((s) => !emSincronia(s.preco_atual_cents, precoTikTokDoSite(s.preco_site_antigo_cents, acrescimoPct)));
  if (divergente) {
    const esperado = precoTikTokDoSite(divergente.preco_site_antigo_cents, acrescimoPct);
    return { atualizar: false, preco_novo_cents: precoNovo,
      motivo: `preço ${brl(divergente.preco_atual_cents)} divergente da regra (esperado ${brl(esperado)} pelo preço antigo do site) — não alterado` };
  }
  return { atualizar: true, preco_novo_cents: precoNovo };
}

/**
 * Dispara a atualização nos canais vinculados quando o preço do site muda.
 * Preço inalterado: não chama nenhum canal (comportamento de antes intacto).
 * Cada canal roda isolado: falha ou divergência em um não bloqueia o outro
 * nem desfaz o salvamento no site. Retorna um resultado por canal, na ordem
 * pedida: { canal, rotulo, status: 'atualizado'|'parcial'|'pulado'|'erro',
 * preco_cents, mensagem, detalhes? }.
 */
export async function atualizarPrecosCanais({ precoAntigoCents, precoNovoCents, canais }) {
  if (precoAntigoCents === precoNovoCents || !canais?.length) return [];
  return Promise.all(canais.map(async ({ canal, rotulo, executar }) => {
    try {
      const r = await executar();
      return { canal, rotulo, ...r };
    } catch (e) {
      return { canal, rotulo, status: 'erro', mensagem: e.message || 'falha ao atualizar o preço' };
    }
  }));
}
