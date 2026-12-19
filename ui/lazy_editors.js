// BiazziTech Studio — carregamento sob demanda dos editores (lazy load).
//
// Antes, studio_ui.html incluía TODOS os scripts dos editores no load
// (~3,2 MB de JS: imagem, texto, vídeo, 3D, VTuber/Lizandra...), mesmo
// para quem só abria Projetos/Galeria. Agora o load inicial traz só a
// casca (progresso, acessibilidade, lore/projetos, studio.js, ícones,
// updater e este loader) e cada editor é buscado na primeira vez em que
// a aba dele abre — ou quando algo de fora (projeto, galeria, arquivo
// lançado por duplo clique, deep-link) pede uma função dele.
//
// Ordem de dependências: dentro de cada pacote a ordem é a MESMA dos
// antigos <script> do HTML (guia 3D/modelos antes dos editores que o
// usam, brush/fonts/text_art/color_picker antes do editor de imagens,
// rig/morph antes do vídeo, Lizandra antes da máscara VTuber). Scripts
// já carregados nunca são reinjetados (globais let/const não podem ser
// redeclarados), e pacotes compartilham dependências sem duplicar.
//
// Falha de rede/servidor: o pacote volta para "error", aparece um aviso
// acessível (role=alert) com "Tentar de novo" e a chamada que pediu o
// editor é rejeitada — nada fica meio-carregado em silêncio. Tentar de
// novo só reinjeta os scripts que ainda não executaram.
(function () {
  'use strict';

  var GUIDE_3D = [
    '/ui/mesh_tools.js',
    '/ui/guide_3d_models.js',
    '/ui/models/bust_anatomical.js',
    '/ui/models/bust_lowpoly.js',
    '/ui/models/mannequin_anatomical.js',
    '/ui/models/mannequin_lowpoly.js',
    '/ui/models/hand_anatomical.js',
    '/ui/guide_3d.js',
  ];

  // Pacote por editor. "ready" é o global que prova que o editor montou;
  // se o pacote baixar mas o global não existir, tratamos como erro
  // recuperável em vez de deixar a aba morta sem explicação.
  var BUNDLES = {
    image: {
      label: 'Editor de Imagens',
      ready: 'edInitOnce',
      scripts: GUIDE_3D.concat([
        '/ui/brush_engine.js',
        '/ui/fonts.js',
        '/ui/text_art.js',
        '/ui/color_picker.js',
        '/ui/pixel_editor.js',
        '/ui/spritesheet_studio.js',
      ]),
    },
    doc: {
      label: 'Editor de Texto',
      ready: 'docInitOnce',
      scripts: [
        '/ui/fonts.js',
        '/ui/srt_tools.js',
        '/ui/doc_editor.js',
      ],
    },
    video: {
      label: 'Editor de Vídeo',
      ready: 'vidInitOnce',
      scripts: GUIDE_3D.concat([
        '/ui/brush_engine.js',
        '/ui/color_picker.js',
        '/ui/srt_tools.js',
        '/ui/video_rig2d.js',
        '/ui/video_morph.js',
        '/ui/video_studio.js',
      ]),
    },
    model3d: {
      label: 'Editor 3D',
      ready: 'm3dInitOnce',
      scripts: GUIDE_3D.concat([
        '/ui/brush_engine.js',
        '/ui/model3d_studio.js',
      ]),
    },
    // Máscara VTuber + arte da Lizandra (~765 KB embutidos): só quem
    // abre a máscara, um .btmask ou um projeto com camada VTuber paga.
    vtuber: {
      label: 'Máscara VTuber',
      ready: 'BtVtuberMask',
      scripts: [
        '/ui/video_rig2d.js',
        '/ui/lizandra_png.js',
        '/ui/vtuber_mask.js',
      ],
    },
  };

  var state = {};        // nome -> {status, promise, waiters:[fn]}
  var loadedScripts = {}; // src -> true (executou; nunca reinjetar)

  function bundleState(name) {
    if (!state[name]) state[name] = { status: 'idle', promise: null, waiters: [] };
    return state[name];
  }

  // ---------- aviso de carregamento / erro (acessível, sem poluir) ----------
  var ui = null;
  function ensureUi() {
    if (ui || typeof document === 'undefined' || !document.body) return ui;
    ui = document.createElement('div');
    ui.id = 'bt-lazy-loading';
    ui.className = 'bt-lazy-loading';
    ui.hidden = true;
    ui.innerHTML =
      '<span class="bt-lazy-spinner" aria-hidden="true"></span>' +
      '<span class="bt-lazy-msg" role="status" aria-live="polite"></span>' +
      '<button type="button" class="mini-btn bt-lazy-retry" hidden>Tentar de novo</button>' +
      '<button type="button" class="mini-btn bt-lazy-close" hidden aria-label="Fechar aviso">✕</button>';
    document.body.appendChild(ui);
    ui.querySelector('.bt-lazy-close').addEventListener('click', hideUi);
    return ui;
  }
  function showLoading(label) {
    var el = ensureUi(); if (!el) return;
    el.hidden = false;
    el.removeAttribute('role');
    el.querySelector('.bt-lazy-spinner').hidden = false;
    el.querySelector('.bt-lazy-retry').hidden = true;
    el.querySelector('.bt-lazy-close').hidden = true;
    el.querySelector('.bt-lazy-msg').textContent = 'Carregando ' + label + '…';
  }
  function showError(name, label) {
    var el = ensureUi(); if (!el) return;
    el.hidden = false;
    el.setAttribute('role', 'alert');
    el.querySelector('.bt-lazy-spinner').hidden = true;
    var retry = el.querySelector('.bt-lazy-retry');
    var close = el.querySelector('.bt-lazy-close');
    retry.hidden = false;
    close.hidden = false;
    el.querySelector('.bt-lazy-msg').textContent =
      'Não deu para carregar o ' + label + '. Confira se o Studio continua aberto e tente de novo.';
    retry.onclick = function () {
      var st = bundleState(name);
      // Pacote já baixado e quem falhou foi o init da aba: "tentar de
      // novo" é rodar o init outra vez, não baixar tudo de novo.
      if (st.status === 'loaded' && st.onReady) {
        try { st.onReady(); hideUi(); }
        catch (e) {
          if (typeof console !== 'undefined') console.error('[bt-lazy] init de ' + name + ' falhou:', e);
          showError(name, label);
        }
      } else btLoadEditor(name).catch(function () {});
    };
    if (retry.focus) retry.focus();
  }
  function hideUi() { if (ui) ui.hidden = true; }

  function loadScript(src) {
    if (loadedScripts[src]) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      // async=false: downloads em paralelo, execução na ordem de inserção
      // (a ordem de dependência dos antigos <script> é preservada).
      s.async = false;
      s.dataset.btLazy = '1';
      s.onload = function () { loadedScripts[src] = true; resolve(); };
      s.onerror = function () {
        s.remove();
        reject(new Error('Falha ao baixar ' + src));
      };
      document.body.appendChild(s);
    });
  }

  // btLoadEditor('image'|'doc'|'video'|'model3d'|'vtuber'[, onReady])
  // -> Promise. onReady roda quando o pacote estiver pronto (inclusive
  // depois de um "Tentar de novo" bem-sucedido), para a aba que pediu
  // poder inicializar sem o usuário precisar clicar de novo.
  function btLoadEditor(name, onReady) {
    var bundle = BUNDLES[name];
    if (!bundle) return Promise.reject(new Error('Editor desconhecido: ' + name));
    var st = bundleState(name);
    if (typeof onReady === 'function') { st.waiters.push(onReady); st.onReady = onReady; }
    if (st.status === 'loaded') { flushWaiters(name, st); return Promise.resolve(); }
    if (st.status === 'loading' && st.promise) return st.promise;
    st.status = 'loading';
    showLoading(bundle.label);
    var pane = typeof document !== 'undefined' &&
      document.getElementById('ed-pane-' + name);
    if (pane) pane.setAttribute('aria-busy', 'true');
    st.promise = Promise.all(bundle.scripts.map(loadScript)).then(function () {
      if (typeof window !== 'undefined' && bundle.ready &&
          typeof window[bundle.ready] === 'undefined') {
        throw new Error(bundle.label + ' baixou mas não inicializou (' +
                        bundle.ready + ' ausente).');
      }
      st.status = 'loaded';
      st.promise = null;
      if (pane) pane.removeAttribute('aria-busy');
      hideUi();
      flushWaiters(name, st);
    }).catch(function (err) {
      st.status = 'error';
      st.promise = null;
      if (pane) pane.removeAttribute('aria-busy');
      showError(name, bundle.label);
      throw err;
    });
    return st.promise;
  }
  function flushWaiters(name, st) {
    var waiters = st.waiters.splice(0);
    waiters.forEach(function (fn) {
      try { fn(); } catch (e) {
        // Init que explode NÃO pode morrer em silêncio: era o canvas
        // preto sem página, sem aviso e sem jeito de tentar de novo.
        if (typeof console !== 'undefined') console.error('[bt-lazy] init de ' + name + ' falhou:', e);
        showError(name, BUNDLES[name].label);
      }
    });
  }

  function btEditorLoaded(name) {
    return !!(state[name] && state[name].status === 'loaded');
  }

  // ---------- pontos de entrada chamados de fora do editor ----------
  // Projetos/Galeria/arquivo lançado chamam funções do editor direto
  // (window.openInEditor, docLoadExternal, vidLoadProject...). Antes do
  // pacote carregar, um substituto enfileira a chamada: baixa o editor
  // e repete a chamada na função de verdade, devolvendo o resultado.
  // O script do editor sobrescreve o substituto ao carregar.
  function queueStub(bundle, name) {
    var stub = function () {
      var args = arguments;
      return btLoadEditor(bundle).then(function () {
        var real = window[name];
        if (!real || real === stub) {
          throw new Error(name + ' não ficou disponível após carregar o editor.');
        }
        return real.apply(window, args);
      });
    };
    stub._btLazyStub = true;
    if (typeof window !== 'undefined' && typeof window[name] === 'undefined') {
      window[name] = stub;
    }
  }
  // Chamadas de "se estiver aberto" (desfazer, redesenhar, limpar):
  // editor nunca aberto = nada a fazer, sem baixar pacote à toa.
  function noopStub(name, result) {
    if (typeof window === 'undefined' || typeof window[name] !== 'undefined') return;
    var stub = function () { return result; };
    stub._btLazyStub = true;
    window[name] = stub;
  }

  [
    // imagem (galeria, projetos, arquivo lançado, vídeo -> imagem)
    ['image', 'openInEditor'], ['image', 'edOpenBtpicFile'],
    ['image', 'edOpenBtmaskFile'], ['image', 'edLoadBtpicData'],
    ['image', 'edLoadImageUrl'], ['image', 'edOpenFromKeyframe'],
    ['image', 'edOpenExportModal'], ['image', 'edOpenPrintPreview'],
    ['image', 'edSaveToGallery'], ['image', 'ssOpen'],
    // ações/macros (4.2): abrir o painel de fora baixa o editor
    ['image', 'edToggleActions'],
    // texto (projetos, arquivo lançado, vídeo -> legenda no texto)
    ['doc', 'docLoadExternal'], ['doc', 'docSaveDocx'],
    ['doc', 'docExportPdf'], ['doc', 'docOpenSrtText'],
    // vídeo (galeria "animar local", projetos, arquivo lançado)
    ['video', 'vidLoadProject'], ['video', 'vidImportVideoFile'],
    ['video', 'vidOpenImageUrl'],
    // 3D (projetos, arquivo lançado)
    ['model3d', 'm3dLoadProject'],
  ].forEach(function (pair) { queueStub(pair[0], pair[1]); });

  noopStub('edUndo'); noopStub('edRedo'); noopStub('edRender');
  noopStub('edForceClear'); noopStub('edRefreshAltAiButton');
  noopStub('docUndo'); noopStub('docRedo'); noopStub('docForceClear');
  noopStub('vidUndo'); noopStub('vidRedo');
  noopStub('btVtuberRefreshAiButtons');
  // "Sujo?" de editor nunca aberto é falso por definição — trocar de
  // projeto não pode baixar o editor só para perguntar isso.
  noopStub('edIsDirty', { dirty: false });
  noopStub('docIsDirty', { dirty: false });

  // Botão 🎭 Máscara VTuber (aba de vídeo): baixa o pacote VTuber e abre.
  function btOpenVtuberMask() {
    return btLoadEditor('vtuber').then(function () {
      if (window.BtVtuberMask && window.BtVtuberMask.open) window.BtVtuberMask.open();
    }).catch(function () { /* aviso com retry já está na tela */ });
  }

  if (typeof window !== 'undefined') {
    window.btLoadEditor = btLoadEditor;
    window.btEditorLoaded = btEditorLoaded;
    window.btOpenVtuberMask = btOpenVtuberMask;
    window.BT_LAZY_BUNDLES = BUNDLES;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BUNDLES: BUNDLES, GUIDE_3D: GUIDE_3D };
  }
})();
