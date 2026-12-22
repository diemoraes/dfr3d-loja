// Visualizador de modelos 3D (STL, OBJ, 3MF) em tela cheia, usando Three.js via CDN.
// Compartilhado entre o painel admin (arquivos de encomenda já enviados) e a página
// pública de "Sob encomenda" (preview do arquivo antes de enviar).
//
// 3MF de fatiador (Bambu Studio, OrcaSlicer, PrusaSlicer) usa a "extensão de
// produção": a geometria fica em arquivos separados dentro do pacote
// (3D/Objects/*.model), referenciados por p:path a partir do modelo principal.
// O ThreeMFLoader do Three.js não segue essas referências e quebra com
// "Cannot read properties of undefined (reading 'mesh')". Por isso, quando o
// loader padrão falha (ou não encontra nenhuma malha), caímos para o leitor
// próprio abaixo, que resolve os componentes entre arquivos aplicando as
// transformações de cada peça e da mesa (<build>).
(() => {
  const VISOR3D_EXTENSOES = ['stl', 'obj', '3mf'];
  const CDN_THREE = 'https://esm.sh/three@0.160.0';
  const CDN_FFLATE = 'https://esm.sh/fflate@0.8.2';
  let estado = null;

  const extensao = (nome) => String(nome ?? '').split('.').pop().toLowerCase();
  const erroAmigavel = (mensagem) => Object.assign(new Error(mensagem), { amigavel: true });

  function fechar() {
    const overlay = document.getElementById('visor3d');
    if (estado) {
      cancelAnimationFrame(estado.raf);
      window.removeEventListener('resize', estado.onResize);
      try { estado.renderer.dispose(); } catch { /* ignora */ }
      estado = null;
    }
    overlay?.remove();
  }

  // ---------- 3MF de fatiador (extensão de produção) ----------
  // Transformação 3MF: 12 números "m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz",
  // aplicada como vetor-linha: x' = x·m00 + y·m10 + z·m20 + tx (idem y', z').
  const IDENTIDADE = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

  const atributo = (attrs, nome) => {
    const m = new RegExp(`(?:^|\\s)${nome.replace(':', '\\:')}="([^"]*)"`).exec(attrs);
    return m ? m[1] : null;
  };

  function lerTransformacao(texto) {
    if (!texto) return IDENTIDADE;
    const v = texto.trim().split(/\s+/).map(Number);
    return v.length === 12 && v.every(Number.isFinite) ? v : IDENTIDADE;
  }

  /** Compõe duas transformações 3MF: aplica `a` primeiro, depois `b`. */
  function compor(a, b) {
    const A = [[a[0], a[1], a[2], 0], [a[3], a[4], a[5], 0], [a[6], a[7], a[8], 0], [a[9], a[10], a[11], 1]];
    const B = [[b[0], b[1], b[2], 0], [b[3], b[4], b[5], 0], [b[6], b[7], b[8], 0], [b[9], b[10], b[11], 1]];
    const M = A.map((linha) => [0, 1, 2, 3].map((j) => linha.reduce((s, valor, k) => s + valor * B[k][j], 0)));
    return [M[0][0], M[0][1], M[0][2], M[1][0], M[1][1], M[1][2], M[2][0], M[2][1], M[2][2], M[3][0], M[3][1], M[3][2]];
  }

  /** Lê um arquivo .model (XML) e devolve objetos e itens da mesa. */
  function lerModelo(texto) {
    const objetos = new Map();
    for (const [, attrs, corpo] of texto.matchAll(/<object\s+([^>]*)>([\s\S]*?)<\/object>/g)) {
      const id = atributo(attrs, 'id');
      if (id === null) continue;
      let malha = null;
      if (corpo.includes('<mesh')) {
        const posicoes = [];
        for (const [, vAttrs] of corpo.matchAll(/<vertex\s+([^>]*?)\/>/g)) {
          posicoes.push(parseFloat(atributo(vAttrs, 'x')), parseFloat(atributo(vAttrs, 'y')), parseFloat(atributo(vAttrs, 'z')));
        }
        const indices = [];
        for (const [, tAttrs] of corpo.matchAll(/<triangle\s+([^>]*?)\/>/g)) {
          indices.push(parseInt(atributo(tAttrs, 'v1'), 10), parseInt(atributo(tAttrs, 'v2'), 10), parseInt(atributo(tAttrs, 'v3'), 10));
        }
        if (posicoes.length && indices.length) {
          malha = { posicoes: new Float32Array(posicoes), indices: new Uint32Array(indices) };
        }
      }
      const componentes = [];
      for (const [, cAttrs] of corpo.matchAll(/<component\s+([^>]*?)\/>/g)) {
        componentes.push({
          caminho: atributo(cAttrs, 'p:path'),
          objectid: atributo(cAttrs, 'objectid'),
          transformacao: lerTransformacao(atributo(cAttrs, 'transform')),
        });
      }
      objetos.set(id, { malha, componentes });
    }

    const itens = [];
    const mesa = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(texto);
    if (mesa) {
      for (const [, iAttrs] of mesa[1].matchAll(/<item\s+([^>]*?)\/>/g)) {
        itens.push({
          caminho: atributo(iAttrs, 'p:path'),
          objectid: atributo(iAttrs, 'objectid'),
          transformacao: lerTransformacao(atributo(iAttrs, 'transform')),
          imprimivel: atributo(iAttrs, 'printable') !== '0',
        });
      }
    }
    return { objetos, itens };
  }

  /**
   * Resolve um 3MF já descompactado ({ caminho: Uint8Array }) seguindo os
   * componentes entre arquivos. Devolve [{ posicoes, indices, transformacao }].
   * Exposto em Visor3D._parse3mfProducao para teste fora do navegador.
   */
  function parse3mfProducao(arquivos) {
    const normalizar = (caminho) => String(caminho).replace(/\\/g, '/').replace(/^\//, '');
    const porCaminho = new Map(Object.entries(arquivos).map(([caminho, dados]) => [normalizar(caminho), dados]));
    const caminhos = [...porCaminho.keys()];
    const raiz = caminhos.find((c) => c.toLowerCase() === '3d/3dmodel.model')
      || caminhos.find((c) => /^3d\/[^/]+\.model$/i.test(c))
      || caminhos.find((c) => c.toLowerCase().endsWith('.model'));
    if (!raiz) throw erroAmigavel('Não foi possível pré-visualizar este arquivo em 3D.');

    const modelos = new Map();
    const modelo = (caminho) => {
      const chave = normalizar(caminho);
      if (!modelos.has(chave)) {
        const dados = porCaminho.get(chave);
        if (!dados) return null;
        modelos.set(chave, lerModelo(typeof dados === 'string' ? dados : new TextDecoder().decode(dados)));
      }
      return modelos.get(chave);
    };

    const malhas = [];
    const resolver = (caminho, objectid, transformacao, pilha) => {
      const chave = `${normalizar(caminho)}#${objectid}`;
      if (pilha.has(chave)) return; // referência circular: ignora o ramo
      const objeto = modelo(caminho)?.objetos.get(String(objectid));
      if (!objeto) return;
      if (objeto.malha) malhas.push({ ...objeto.malha, transformacao });
      pilha.add(chave);
      for (const componente of objeto.componentes) {
        resolver(componente.caminho || caminho, componente.objectid, compor(componente.transformacao, transformacao), pilha);
      }
      pilha.delete(chave);
    };

    const itens = modelo(raiz).itens;
    const naMesa = itens.some((item) => item.imprimivel) ? itens.filter((item) => item.imprimivel) : itens;
    if (naMesa.length) {
      for (const item of naMesa) resolver(item.caminho || raiz, item.objectid, item.transformacao, new Set());
    } else {
      // Sem <build>: mostra todos os objetos com malha do modelo principal.
      for (const id of modelo(raiz).objetos.keys()) resolver(raiz, id, IDENTIDADE, new Set());
    }
    if (!malhas.length) throw erroAmigavel('Não foi possível pré-visualizar este arquivo em 3D.');
    return malhas;
  }

  async function carregar3mfFatiador(THREE, buffer) {
    const { unzipSync } = await import(/* webpackIgnore: true */ CDN_FFLATE);
    // Só os .model interessam; o resto do pacote é miniatura/configuração do fatiador.
    const arquivos = unzipSync(new Uint8Array(buffer), {
      filter: (arquivo) => arquivo.name.toLowerCase().endsWith('.model'),
    });
    const malhas = parse3mfProducao(arquivos);
    const grupo = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({ color: 0xcbd0d6, metalness: 0.1, roughness: 0.7 });
    for (const { posicoes, indices, transformacao: v } of malhas) {
      const geometria = new THREE.BufferGeometry();
      geometria.setAttribute('position', new THREE.Float32BufferAttribute(posicoes, 3));
      geometria.setIndex(new THREE.BufferAttribute(indices, 1));
      geometria.computeVertexNormals();
      const peca = new THREE.Mesh(geometria, material);
      // 3MF é vetor-linha; Matrix4 do Three.js é vetor-coluna: transpor a rotação.
      peca.applyMatrix4(new THREE.Matrix4().set(
        v[0], v[3], v[6], v[9],
        v[1], v[4], v[7], v[10],
        v[2], v[5], v[8], v[11],
        0, 0, 0, 1,
      ));
      grupo.add(peca);
    }
    return grupo;
  }

  /**
   * @param {string|ArrayBuffer} fonte URL (será baixada) ou ArrayBuffer já em mãos.
   * @param {string} nomeArquivo nome do arquivo, usado para detectar a extensão e no título.
   */
  async function abrir(fonte, nomeArquivo) {
    fechar();
    const ext = extensao(nomeArquivo);
    const overlay = document.createElement('div');
    overlay.id = 'visor3d';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(10,10,12,.94);display:flex;flex-direction:column';
    overlay.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:.9rem 1.2rem;color:#fff;flex:none">
        <strong style="font-size:.95rem">${String(nomeArquivo ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</strong>
        <button type="button" id="visor3d-fechar" style="background:none;border:none;color:#fff;font-size:1.7rem;line-height:1;cursor:pointer">×</button>
      </div>
      <div id="visor3d-area" style="flex:1;position:relative;min-height:0">
        <p id="visor3d-msg" style="color:#ddd;text-align:center;margin-top:3rem">Carregando modelo…</p>
      </div>`;
    document.body.append(overlay);
    document.getElementById('visor3d-fechar').onclick = fechar;
    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) fechar(); });

    const msg = () => document.getElementById('visor3d-msg');
    try {
      if (!VISOR3D_EXTENSOES.includes(ext)) {
        throw erroAmigavel(`Pré-visualização não disponível para .${ext}. Baixe o arquivo para abrir num programa de CAD.`);
      }

      const [THREE, { OrbitControls }] = await Promise.all([
        import(/* webpackIgnore: true */ CDN_THREE),
        import(/* webpackIgnore: true */ `${CDN_THREE}/examples/jsm/controls/OrbitControls.js`),
      ]);

      let buffer;
      if (typeof fonte === 'string') {
        const resp = await fetch(fonte);
        if (!resp.ok) throw erroAmigavel('Não foi possível baixar o arquivo.');
        buffer = await resp.arrayBuffer();
      } else {
        buffer = fonte;
      }

      let objeto;
      if (ext === 'stl') {
        const { STLLoader } = await import(/* webpackIgnore: true */ `${CDN_THREE}/examples/jsm/loaders/STLLoader.js`);
        const geometria = new STLLoader().parse(buffer);
        geometria.computeVertexNormals();
        objeto = new THREE.Mesh(geometria, new THREE.MeshStandardMaterial({ color: 0xcbd0d6, metalness: 0.1, roughness: 0.7 }));
      } else if (ext === 'obj') {
        const { OBJLoader } = await import(/* webpackIgnore: true */ `${CDN_THREE}/examples/jsm/loaders/OBJLoader.js`);
        objeto = new OBJLoader().parse(new TextDecoder().decode(buffer));
        objeto.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshStandardMaterial({ color: 0xcbd0d6, metalness: 0.1, roughness: 0.7 }); });
      } else {
        const { ThreeMFLoader } = await import(/* webpackIgnore: true */ `${CDN_THREE}/examples/jsm/loaders/3MFLoader.js`);
        try {
          objeto = new ThreeMFLoader().parse(buffer);
          let temMalha = false;
          objeto.traverse((o) => { if (o.isMesh) temMalha = true; });
          if (!temMalha) throw new Error('3MF sem malha no modelo principal');
        } catch {
          // Provável 3MF de fatiador (extensão de produção): leitor próprio.
          const m = msg();
          if (m) m.textContent = 'Lendo o modelo do fatiador…';
          objeto = await carregar3mfFatiador(THREE, buffer);
        }
      }

      if (!document.getElementById('visor3d')) return; // fechado enquanto carregava
      const area = document.getElementById('visor3d-area');
      msg()?.remove();

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x15151a);
      const camera = new THREE.PerspectiveCamera(50, area.clientWidth / area.clientHeight, 0.1, 100000);
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(area.clientWidth, area.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      area.append(renderer.domElement);

      scene.add(new THREE.AmbientLight(0xffffff, 0.7));
      const luz1 = new THREE.DirectionalLight(0xffffff, 0.9); luz1.position.set(1, 2, 3); scene.add(luz1);
      const luz2 = new THREE.DirectionalLight(0xffffff, 0.4); luz2.position.set(-2, -1, -2); scene.add(luz2);

      scene.add(objeto);
      const caixa = new THREE.Box3().setFromObject(objeto);
      const centro = caixa.getCenter(new THREE.Vector3());
      const tamanho = caixa.getSize(new THREE.Vector3());
      const raio = Math.max(tamanho.x, tamanho.y, tamanho.z, 1);
      objeto.position.sub(centro);
      camera.position.set(raio * 1.3, raio * 1.1, raio * 1.3);
      camera.lookAt(0, 0, 0);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 0, 0);
      controls.enableDamping = true;

      const onResize = () => {
        if (!area.isConnected) return;
        camera.aspect = area.clientWidth / area.clientHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(area.clientWidth, area.clientHeight);
      };
      window.addEventListener('resize', onResize);

      estado = { raf: 0, renderer, onResize };
      const animar = () => {
        controls.update();
        renderer.render(scene, camera);
        estado.raf = requestAnimationFrame(animar);
      };
      animar();
    } catch (err) {
      console.error('Visor3D:', err);
      const m = msg();
      if (m) m.textContent = err?.amigavel ? err.message : 'Não foi possível pré-visualizar este arquivo em 3D.';
    }
  }

  window.Visor3D = { abrir, fechar, extensoes: VISOR3D_EXTENSOES, extensao, _parse3mfProducao: parse3mfProducao };
})();
