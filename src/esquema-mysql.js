// Tabelas da loja no MySQL/MariaDB (mesmas colunas do SQLite).
// Colunas TEXT não têm DEFAULT (compatível com versões antigas): quando ficam NULL, a leitura devolve ''.
const OPCOES = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const V = (n = 255) => `VARCHAR(${n}) NOT NULL DEFAULT ''`;
const AGORA = 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP';

export const TABELAS_MYSQL = [
  `CREATE TABLE IF NOT EXISTS produtos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(190) NOT NULL UNIQUE,
    nome VARCHAR(255) NOT NULL,
    descricao TEXT,
    categoria ${V(100)},
    preco_cents INT NOT NULL,
    estoque INT NULL,
    prazo_dias INT DEFAULT 3,
    cores ${V(500)},
    peso_g INT DEFAULT 200,
    largura_cm INT DEFAULT 10,
    altura_cm INT DEFAULT 10,
    comprimento_cm INT DEFAULT 10,
    imagens TEXT,
    ativo TINYINT DEFAULT 1,
    destaque TINYINT DEFAULT 0,
    criado_em ${AGORA},
    variacoes TEXT,
    variacao_rotulo VARCHAR(60) NOT NULL DEFAULT 'Tamanho',
    personalizacao ${V(100)},
    personalizacao_max INT DEFAULT 20,
    personalizacao_campos TEXT, -- JSON [{rotulo, max, obrigatorio}]
    ideia INT NOT NULL DEFAULT 0, -- 1 = ideia de impressão (pré-cadastro)
    caracteristicas TEXT, -- ficha técnica: JSON [{nome, valor}]
    makerworld_url TEXT, -- link do modelo no MakerWorld (uso interno)
    estoque_grade TEXT, -- estoque por combinação {"Tamanho|Cor": qtd}; vazio = um estoque só
    ml_item_id TEXT, -- 1 ou mais códigos MLB separados por vírgula (cores e tamanhos do mesmo produto importados juntos; até 30 códigos)
    tiktok_item_id TEXT, -- código do produto no TikTok Shop
    promo_pct INT DEFAULT 0,
    promo_ate ${V(20)},
    preco_revenda_cents INT NULL, -- preço para a vendedora (NULL = não aparece para ela)
    INDEX idx_produtos_ativo (ativo)
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS clientes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    google_sub VARCHAR(100) NULL UNIQUE,
    email VARCHAR(190) NULL UNIQUE, -- opcional (cliente do PDV)
    nome VARCHAR(255) NOT NULL,
    foto ${V(500)},
    telefone ${V(20)}, cpf ${V(14)}, cep ${V(10)},
    endereco ${V()}, numero ${V(30)}, complemento ${V(120)}, bairro ${V(120)}, cidade ${V(120)}, uf ${V(2)},
    criado_em ${AGORA},
    ultimo_login ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS pedidos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigo VARCHAR(40) NOT NULL UNIQUE,
    status VARCHAR(40) NOT NULL DEFAULT 'aguardando_pagamento',
    origem VARCHAR(20) NOT NULL DEFAULT 'loja',
    cliente_nome VARCHAR(255) NOT NULL,
    cliente_email VARCHAR(190) NOT NULL,
    cliente_telefone ${V(20)}, cliente_cpf ${V(14)}, cep ${V(10)},
    endereco ${V()}, numero ${V(30)}, complemento ${V(120)}, bairro ${V(120)}, cidade ${V(120)}, uf ${V(2)},
    entrega_tipo VARCHAR(20) NOT NULL,
    entrega_servico ${V(120)}, entrega_servico_id ${V(40)},
    entrega_prazo INT NULL,
    data_prometida VARCHAR(10) NULL, -- PDV: data prometida ao cliente (só consulta)
    frete_cents INT DEFAULT 0,
    subtotal_cents INT NOT NULL,
    total_cents INT NOT NULL,
    itens TEXT NOT NULL,
    observacoes TEXT,
    pagamento_status ${V(40)}, pagamento_metodo ${V(40)},
    mp_preference_id ${V(120)}, mp_payment_id ${V(60)},
    link_pagamento TEXT,
    rastreio ${V(60)},
    notas_internas TEXT,
    estoque_baixado TINYINT DEFAULT 0,
    criado_em ${AGORA},
    atualizado_em ${AGORA},
    desconto_cents INT DEFAULT 0,
    cupom ${V(60)},
    forma_pagamento ${V(20)},
    me_order_id ${V(60)},
    etiqueta_url TEXT,
    cupom_contado TINYINT DEFAULT 0,
    cliente_id INT NULL,
    rastreio_status ${V(40)},
    rastreio_verificado ${V(20)},
    vendedor_id INT NULL, -- quem registrou a venda no PDV
    insumos_usados TEXT, -- kit da venda [{insumo_id, quantidade}]
    custo_insumos_cents INT DEFAULT 0,
    pago_cents INT NULL, -- PDV: quanto já foi pago (sinal); NULL = tudo
    pagamentos TEXT, -- PDV: [{valor_cents, forma, em, por, tipo}]
    repasse_cents INT NULL, -- venda da vendedora: o que fica para a loja
    INDEX idx_pedidos_status (status),
    INDEX idx_pedidos_email (cliente_email),
    INDEX idx_pedidos_cliente (cliente_id)
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS historico (
    id INT AUTO_INCREMENT PRIMARY KEY,
    pedido_id INT NOT NULL,
    status VARCHAR(40) NOT NULL,
    nota ${V(500)},
    criado_em ${AGORA},
    INDEX idx_historico_pedido (pedido_id),
    CONSTRAINT fk_historico_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS encomendas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigo VARCHAR(40) NOT NULL UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'nova',
    nome VARCHAR(255) NOT NULL,
    email VARCHAR(190) NOT NULL,
    telefone ${V(20)},
    descricao TEXT NOT NULL,
    link_referencia ${V(600)},
    quantidade INT DEFAULT 1,
    cor ${V(100)},
    prazo_desejado ${V(100)},
    arquivos TEXT,
    valor_cents INT NULL,
    resposta TEXT,
    pedido_codigo ${V(40)},
    criado_em ${AGORA},
    cliente_id INT NULL
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS cupons (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigo VARCHAR(60) NOT NULL UNIQUE,
    tipo VARCHAR(10) NOT NULL DEFAULT 'pct',
    valor INT NOT NULL DEFAULT 0,
    minimo_cents INT DEFAULT 0,
    validade ${V(20)},
    usos_max INT NULL,
    usos INT DEFAULT 0,
    ativo TINYINT DEFAULT 1,
    criado_em ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS avaliacoes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    produto_id INT NOT NULL,
    pedido_id INT NULL,
    nome VARCHAR(255) NOT NULL,
    nota INT NOT NULL,
    comentario TEXT,
    foto ${V()},
    aprovada TINYINT DEFAULT 0,
    criado_em ${AGORA},
    UNIQUE KEY uq_avaliacao (produto_id, pedido_id),
    INDEX idx_avaliacoes_produto (produto_id, aprovada),
    CONSTRAINT fk_avaliacao_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE,
    CONSTRAINT fk_avaliacao_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id) ON DELETE SET NULL
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS posts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(190) NOT NULL UNIQUE,
    titulo VARCHAR(255) NOT NULL,
    resumo ${V(400)},
    conteudo MEDIUMTEXT,
    capa ${V()},
    categoria ${V(100)},
    produtos TEXT,
    publicado TINYINT DEFAULT 0,
    publicado_em ${V(20)},
    criado_em ${AGORA},
    atualizado_em ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS perguntas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    produto_id INT NOT NULL,
    cliente_id INT NULL,
    nome VARCHAR(255) NOT NULL,
    email VARCHAR(190) NOT NULL,
    pergunta TEXT NOT NULL,
    resposta TEXT,
    publicada TINYINT DEFAULT 1,
    respondida_em ${V(20)},
    ip ${V(60)},
    criado_em ${AGORA},
    INDEX idx_perguntas_produto (produto_id, publicada),
    CONSTRAINT fk_pergunta_produto FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS ajustes (
    chave VARCHAR(100) NOT NULL PRIMARY KEY,
    valor MEDIUMTEXT
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    usuario VARCHAR(60) NOT NULL UNIQUE,
    nome VARCHAR(120) NOT NULL,
    papel VARCHAR(20) NOT NULL DEFAULT 'vendedora',
    senha TEXT,
    ativo TINYINT DEFAULT 1,
    criado_em ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS revenda_pedidos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigo VARCHAR(40) NOT NULL UNIQUE,
    usuario_id INT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pendente',
    itens TEXT NOT NULL,
    total_cents INT NOT NULL,
    observacoes TEXT,
    resposta TEXT,
    pedido_codigo ${V(40)},
    criado_em ${AGORA},
    atualizado_em ${AGORA},
    INDEX idx_revenda_usuario (usuario_id),
    CONSTRAINT fk_revenda_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS impressoras (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(80) NOT NULL UNIQUE,
    modelo ${V(120)}, local ${V(120)},
    observacoes TEXT,
    ativo TINYINT DEFAULT 1,
    criado_em ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS insumos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(160) NOT NULL,
    tipo VARCHAR(20) NOT NULL DEFAULT 'outro',
    cor ${V(60)},
    marca ${V(120)}, cor_nome ${V(120)}, fornecedor_id INT NULL,
    unidade VARCHAR(10) NOT NULL DEFAULT 'un',
    estoque INT NOT NULL DEFAULT 0,
    estoque_minimo INT DEFAULT 0,
    custo_cents INT NULL,
    na_venda TINYINT DEFAULT 0,
    observacoes TEXT,
    ativo TINYINT DEFAULT 1,
    criado_em ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS producao_cartoes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    titulo VARCHAR(255) NOT NULL,
    coluna VARCHAR(20) NOT NULL DEFAULT 'fila',
    posicao INT NOT NULL DEFAULT 0,
    categoria ${V(120)},
    link ${V(600)},
    quantidade INT NOT NULL DEFAULT 1,
    cor ${V(120)},
    impressora_id INT NULL,
    observacoes TEXT,
    repasse_cents INT NULL,
    revenda_cents INT NULL,
    prioridade_ordem INT NULL,
    pedido_codigo ${V(40)},
    pedido_item INT NULL,
    destino VARCHAR(20) NOT NULL DEFAULT '', -- ao concluir: estoque | novo | pedido | nenhum
    destino_produto_id INT NULL,
    destino_chave VARCHAR(200) NOT NULL DEFAULT '',
    estoque_somado INT DEFAULT 0,
    insumos TEXT,
    insumos_baixados TINYINT DEFAULT 0,
    filamentos TEXT,
    ams TINYINT DEFAULT 0,
    tempo_min INT NULL,
    concluido_em DATETIME NULL,
    custo_cents INT NULL,
    imprimindo_desde DATETIME NULL,
    criado_em ${AGORA},
    atualizado_em ${AGORA},
    INDEX idx_producao_coluna (coluna, posicao),
    CONSTRAINT fk_cartao_impressora FOREIGN KEY (impressora_id) REFERENCES impressoras(id) ON DELETE SET NULL
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS fornecedores (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(120) NOT NULL UNIQUE,
    contato ${V(120)}, telefone ${V(30)}, email ${V(160)}, site ${V(300)}, documento ${V(30)}, endereco ${V(300)},
    observacoes TEXT,
    ativo TINYINT DEFAULT 1,
    criado_em ${AGORA}
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS insumo_compras (
    id INT AUTO_INCREMENT PRIMARY KEY,
    insumo_id INT NOT NULL,
    quantidade INT NOT NULL,
    valor_cents INT NOT NULL,
    fornecedor ${V(120)},
    fornecedor_id INT NULL,
    criado_em ${AGORA},
    INDEX idx_compras_insumo (insumo_id),
    CONSTRAINT fk_compra_insumo FOREIGN KEY (insumo_id) REFERENCES insumos(id) ON DELETE CASCADE
  ) ${OPCOES}`,

  `CREATE TABLE IF NOT EXISTS producao_perdas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    cartao_id INT NULL,
    titulo VARCHAR(255) NOT NULL,
    impressora_id INT NULL,
    pecas INT NOT NULL DEFAULT 1,
    percentual INT NOT NULL DEFAULT 100,
    gramas INT NOT NULL DEFAULT 0,
    custo_cents INT NOT NULL DEFAULT 0,
    motivo ${V(200)},
    consumo TEXT,
    criado_em ${AGORA},
    INDEX idx_perdas_cartao (cartao_id),
    CONSTRAINT fk_perda_cartao FOREIGN KEY (cartao_id) REFERENCES producao_cartoes(id) ON DELETE SET NULL,
    CONSTRAINT fk_perda_impressora FOREIGN KEY (impressora_id) REFERENCES impressoras(id) ON DELETE SET NULL
  ) ${OPCOES}`,
];

/** Ordem para copiar dados (pais antes dos filhos). */
export const ORDEM_TABELAS = ['produtos', 'clientes', 'pedidos', 'historico', 'encomendas', 'cupons', 'avaliacoes', 'posts', 'perguntas', 'ajustes', 'usuarios', 'revenda_pedidos', 'impressoras', 'insumos', 'producao_cartoes', 'fornecedores', 'insumo_compras', 'producao_perdas'];
