// Tela Inicial de Projetos + Explorador Lateral Colapsavel (Story IDE)
(function () {
  const projState = {
    universes: [],
    activeUid: '',
    tree: null,
    explorerOpen: false,
    activeFilePath: '',
    me: null,
    treeShow: {},
    treeCollapsed: {},
  };

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Busca com curinga: "*.psd", "*.ps*", "*nome*", "nome*.ext" casam o
  // texto inteiro (case-insensitive, resto escapado); sem "*" continua
  // substring, como antes. Compartilhado com a Galeria (studio.js).
  function btWildcardMatch(query, texts) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const list = (Array.isArray(texts) ? texts : [texts])
      .map(t => String(t || '').toLowerCase());
    if (!q.includes('*')) return list.some(t => t.includes(q));
    const rx = new RegExp('^' + q.split('*')
      .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*') + '$');
    return list.some(t => rx.test(t));
  }
  window.btWildcardMatch = btWildcardMatch;

  function fileIcon(ext) {
    if (ext === '.docx') return '📄';
    if (ext === '.pdf') return '📕';
    if (ext === '.md' || ext === '.txt' || ext === '.json') return '📝';
    if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') return '🖼️';
    if (ext === '.sff' || ext === '.zip') return '👾';
    return '📎';
  }

  function currentTabName() {
    const act = document.querySelector('.tab-btn.active');
    return act ? act.dataset.tab : 'projects';
  }

  function syncShellVisibility(tabName) {
    const shell = document.querySelector('.ide-shell');
    const exp = $('proj-explorer');
    const tog = $('proj-explorer-toggle');
    const cls = $('proj-close-btn');
    const onHome = tabName === 'projects';
    if (shell) shell.style.display = onHome ? 'none' : 'flex';
    if (tog) {
      tog.style.display = onHome ? 'none' : '';
      tog.classList.toggle('on', !onHome && projState.explorerOpen);
    }
    if (cls) {
      cls.style.display = onHome ? 'none' : '';
      cls.textContent = projState.activeUid ? '✖ Fechar Projeto' : '✖ Voltar a Projetos';
    }
    if (exp) exp.style.display = (!onHome && projState.explorerOpen) ? 'flex' : 'none';
  }

  function finishCloseProject() {
    if (window.docForceClear) window.docForceClear();
    if (window.edForceClear) window.edForceClear();
    projState.activeUid = '';
    projState.tree = null;
    projState.explorerOpen = false;
    projState.activeFilePath = '';
    const cu = $('chat-universe');
    if (cu) { cu.value = ''; cu.dispatchEvent(new Event('change')); }
    const ips = $('img-project-select');
    if (ips) ips.value = '';
    const gs = $('gallery-story');
    if (gs) { gs.value = ''; if (window.filterGalleryByStory) window.filterGalleryByStory(); }
    const ov = $('proj-close-modal');
    if (ov) ov.style.display = 'none';
    const projTab = document.querySelector('.tab-btn[data-tab="projects"]');
    if (projTab) projTab.click();
    if (window.setStatus) setStatus('Projeto fechado. Escolha outro projeto ou trabalhe livremente nos editores.');
  }

  window.projCloseProject = function () {
    const pending = [];
    const docD = window.docIsDirty ? window.docIsDirty() : { dirty: false };
    const imgD = window.edIsDirty ? window.edIsDirty() : { dirty: false };
    if (docD.dirty) pending.push({ id: 'doc', label: `📝 Documento: ${docD.label}${docD.hasDiskPath ? ' (no PC)' : ' (baixar/escolher local)'}` });
    if (imgD.dirty) pending.push({ id: 'img', label: `🎨 Imagem: ${imgD.label} (salvar na Galeria)` });
    if (!pending.length) {
      finishCloseProject();
      return;
    }
    const list = $('proj-close-list');
    if (list) {
      list.innerHTML = pending.map(it =>
        `<label class="ed-chk" style="font-size:12.5px"><input type="checkbox" data-close-item="${esc(it.id)}" checked> ${esc(it.label)}</label>`
      ).join('');
    }
    const ov = $('proj-close-modal');
    if (ov) ov.style.display = 'flex';
  };

  window.projConfirmClose = async function (saveSelected) {
    if (saveSelected) {
      const chks = [...document.querySelectorAll('#proj-close-list input[data-close-item]:checked')].map(c => c.dataset.closeItem);
      if (chks.includes('doc') && window.docSaveDocx) {
        const docD = window.docIsDirty ? window.docIsDirty() : {};
        await window.docSaveDocx(!!docD.hasDiskPath);
      }
      if (chks.includes('img') && window.edSaveToGallery) {
        await window.edSaveToGallery();
      }
    }
    finishCloseProject();
  };

  window.projOnTabChange = function (tabName) {
    syncShellVisibility(tabName);
    if (tabName === 'projects') window.projLoadProjects();
  };

  window.projToggleExplorer = function (force) {
    projState.explorerOpen = (typeof force === 'boolean') ? force : !projState.explorerOpen;
    syncShellVisibility(currentTabName());
    if (projState.explorerOpen && !projState.tree && projState.activeUid) {
      window.projRefreshTree();
    } else if (projState.explorerOpen && !projState.activeUid) {
      window.projRenderTree();
    }
  };

  window.projGoDirectToEditors = function () {
    const btn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (btn) btn.click();
  };

  window.projLoadProjects = async function () {
    try {
      const d = await fetch('/api/lore/universes').then(r => r.json());
      if (!d.ok) return;
      projState.universes = d.universes || [];
      renderProjectCards();
    } catch (e) { /* offline / auth */ }
  };

  function renderProjectCards() {
    const grid = $('projects-grid');
    if (!grid) return;
    if (!projState.universes.length) {
      grid.innerHTML = `
        <div class="proj-card" style="grid-column:1/-1;max-width:520px">
          <div class="proj-card-title">Nenhum projeto criado ainda</div>
          <div class="proj-card-desc">Crie seu primeiro Universo/Projeto e vincule as pastas do seu computador (textos, PDFs, imagens, sprites) sem copiar nada.</div>
          <div class="proj-card-actions">
            <button class="primary-btn" onclick="projNewProject()">+ Criar Primeiro Projeto</button>
            <button class="mini-btn key-save" onclick="projCreateSample(true)">✨ Criar Projeto de Exemplo</button>
            <button class="mini-btn" onclick="openGuideModal()">📖 Guia Rápido</button>
            <button class="mini-btn" onclick="projGoDirectToEditors()">Ir direto aos Editores</button>
          </div>
        </div>`;
      return;
    }
    grid.innerHTML = projState.universes.map(u => {
      const worksCount = (u.works || []).length;
      const pathsCount = (u.linked_paths || []).length + (u.works || []).reduce((a, w) => a + (w.linked_paths || []).length, 0);
      const isAct = u.id === projState.activeUid;
      return `
        <div class="proj-card${isAct ? ' active-proj' : ''}" tabindex="0" data-proj-universe="${esc(u.id)}"
             aria-label="Projeto ${esc(u.name)}. Shift+F10 abre o menu (editar, inserir, reordenar)."
             oncontextmenu="return loreUniverseContextMenu(event, '${esc(u.id)}')"
             onkeydown="if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) loreUniverseContextMenu(event, '${esc(u.id)}')">
          <div class="proj-card-title">
            <span>📚 ${esc(u.name)}</span>
            ${isAct ? '<span class="badge">Aberto</span>' : ''}
          </div>
          <div class="proj-card-desc">${esc(u.description || 'Sem descrição.')}</div>
          <div class="proj-card-meta">
            <span>📖 ${worksCount} obra(s)</span>
            <span>📁 ${pathsCount} pasta(s) vinculada(s)</span>
          </div>
          <div class="proj-card-actions">
            <button class="primary-btn" style="flex:1" onclick="projOpenProject('${esc(u.id)}')">Abrir Projeto</button>
            <button class="mini-btn" onclick="projManageUniverse('${esc(u.id)}')" title="Editar obras e pastas">⚙ Gerenciar</button>
          </div>
        </div>`;
    }).join('');
  }

  window.projNewProject = async function () {
    const name = prompt('Nome do novo Projeto / Universo (ex.: Solaris):');
    if (!name || !name.trim()) return;
    try {
      const d = await fetch('/api/lore/universes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_universe', name: name.trim(), description: '' }),
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao criar');
      await window.projLoadProjects();
      if (window.loadLoreUniverses) window.loadLoreUniverses();
      if (d.result && d.result.id) window.projManageUniverse(d.result.id);
    } catch (e) { alert('Erro ao criar projeto: ' + e.message); }
  };

  window.openGuideModal = function () {
    const ov = $('guide-overlay');
    if (ov) ov.style.display = 'flex';
  };

  window.closeGuideModal = function () {
    const ov = $('guide-overlay');
    if (ov) ov.style.display = 'none';
  };

  window.projCreateSample = async function (openNow) {
    if (window.showLoading) showLoading('Criando projeto de exemplo...', 40, 'Crônicas de Solaris');
    try {
      const d = await fetch('/api/lore/universes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_sample' }),
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao criar projeto de exemplo');
      const u = d.result?.universe || d.result;
      const sampleDocx = d.result?.sample_docx || '';
      await window.projLoadProjects();
      if (window.loadLoreUniverses) await window.loadLoreUniverses();
      if (openNow && u?.id) {
        await window.projOpenProject(u.id);
        if (sampleDocx) await window.projOpenFile(sampleDocx);
      }
    } catch (e) {
      alert('Erro ao criar projeto de exemplo: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  window.projManageUniverse = function (uid) {
    if (window.openLoreModal) window.openLoreModal(uid);
  };

  window.projManageCurrent = function () {
    window.projManageUniverse(projState.activeUid || '');
  };

  window.projOpenProject = async function (uid) {
    projState.activeUid = uid;
    projState.explorerOpen = true;
    // Sincroniza Auxiliar de Lore e Filtro da Galeria
    const chatU = $('chat-universe');
    if (chatU) { chatU.value = uid; chatU.dispatchEvent(new Event('change')); }
    const imgP = $('img-project-select');
    if (imgP) imgP.value = uid;
    const galS = $('gallery-story');
    if (galS) {
      galS.value = uid ? ('u:' + uid) : '';
      if (window.filterGalleryByStory) window.filterGalleryByStory();
    }
    await window.projRefreshTree();
    window.projGoDirectToEditors();
    syncShellVisibility(currentTabName());
  };

  window.projSetActiveFromSelect = async function (uid) {
    projState.activeUid = uid || '';
    if (uid) await window.projRefreshTree();
  };

  window.projRefreshTree = async function () {
    if (!projState.activeUid) return;
    try {
      const d = await fetch('/api/lore/universes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'tree', universe_id: projState.activeUid }),
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Erro ao listar arquivos');
      projState.tree = d.result;
      projState.treeShow = {};
      const titleEl = $('proj-exp-title');
      if (titleEl && d.result?.universe) titleEl.textContent = '📁 ' + d.result.universe.name;
      window.projRenderTree();
    } catch (e) {
      const box = $('proj-exp-tree');
      if (box) box.innerHTML = `<div class="ref-name" style="padding:8px">Erro: ${esc(e.message)}</div>`;
    }
  };


  // ----- organizacao da arvore (v1.12.13): seletor persistido -----
  const PROJ_SORT_KEY = 'bt_proj_tree_sort';
  const PROJ_SORT_MODES = ['origin', 'name-asc', 'name-desc', 'type',
    'mtime-desc', 'mtime-asc', 'size-desc', 'size-asc'];
  function projTreeSort() {
    try {
      const v = localStorage.getItem(PROJ_SORT_KEY);
      if (PROJ_SORT_MODES.includes(v)) return v;
    } catch (e) { /* sem storage */ }
    return 'origin';
  }
  window.projSetTreeSort = function (mode) {
    if (!PROJ_SORT_MODES.includes(mode)) mode = 'origin';
    try { localStorage.setItem(PROJ_SORT_KEY, mode); } catch (e) { /* idem */ }
    window.projRenderTree();
  };
  function projSyncSortSelect() {
    const sel = $('proj-exp-sort');
    if (sel && sel.value !== projTreeSort()) sel.value = projTreeSort();
  }
  // Comparacao estavel e igual em Linux/Windows: nome sem caixa/acentos
  // via localeCompare pt-BR, desempate pelo caminho.
  function projNameCmp(a, b) {
    const c = String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR',
      { sensitivity: 'base', numeric: true });
    return c || String(a.path || '').localeCompare(String(b.path || ''));
  }
  function projSortFiles(files, mode) {
    const arr = files.slice();
    if (mode === 'name-asc') arr.sort(projNameCmp);
    else if (mode === 'name-desc') arr.sort((a, b) => projNameCmp(b, a));
    else if (mode === 'type') arr.sort((a, b) =>
      String(a.ext || '').localeCompare(String(b.ext || '')) || projNameCmp(a, b));
    else if (mode === 'mtime-desc') arr.sort((a, b) =>
      ((b.mtime || 0) - (a.mtime || 0)) || projNameCmp(a, b));
    else if (mode === 'mtime-asc') arr.sort((a, b) =>
      ((a.mtime || 0) - (b.mtime || 0)) || projNameCmp(a, b));
    else if (mode === 'size-desc') arr.sort((a, b) =>
      ((b.size || 0) - (a.size || 0)) || projNameCmp(a, b));
    else if (mode === 'size-asc') arr.sort((a, b) =>
      ((a.size || 0) - (b.size || 0)) || projNameCmp(a, b));
    return arr;
  }
  window.btProjSortFiles = projSortFiles;
  const PROJ_TYPE_LABELS = {
    '.docx': 'Documentos Word', '.doc': 'Documentos Word', '.pdf': 'PDF',
    '.md': 'Texto/Markdown', '.txt': 'Texto/Markdown', '.json': 'JSON',
    '.png': 'Imagens', '.jpg': 'Imagens', '.jpeg': 'Imagens',
    '.webp': 'Imagens', '.gif': 'Imagens',
    '.mp4': 'Vídeo', '.webm': 'Vídeo', '.mov': 'Vídeo',
    '.mp3': 'Áudio', '.wav': 'Áudio', '.ogg': 'Áudio',
    '.btdoc': 'Documento Studio', '.btpic': 'Imagem Studio',
    '.btvideo': 'Vídeo Studio', '.bt3d': '3D Studio',
  };
  function projTypeLabel(ext) {
    return PROJ_TYPE_LABELS[ext] || ('Outros (' + (ext || 'sem extensão') + ')');
  }

  window.projTreeShowMore = function (encKey) {
    const key = decodeURIComponent(encKey || '');
    projState.treeShow[key] = (projState.treeShow[key] || 150) + 150;
    window.projRenderTree();
  };

  window.projToggleScope = function (encKey, btn) {
    const key = decodeURIComponent(encKey || '');
    const collapsed = !projState.treeCollapsed[key];
    if (collapsed) projState.treeCollapsed[key] = true;
    else delete projState.treeCollapsed[key];
    const scope = btn && btn.parentElement;
    if (scope) scope.classList.toggle('collapsed', collapsed);
    if (btn) btn.setAttribute('aria-expanded', String(!collapsed));
  };

  window.projRenderTree = function () {
    const box = $('proj-exp-tree');
    if (!box) return;
    const _fk = window.btA11yCaptureFocus ? btA11yCaptureFocus(box) : null;
    const _scrollTop = box.scrollTop, _scrollLeft = box.scrollLeft;
    if (!projState.activeUid || !projState.tree) {
      box.innerHTML = `
        <div class="ref-name" style="padding:10px">
          Nenhum projeto aberto.<br><br>
          <button class="mini-btn key-save" onclick="document.querySelector('.tab-btn[data-tab=projects]')?.click()">Escolher Projeto</button>
        </div>`;
      return;
    }
    const q = ($('proj-exp-filter')?.value || '').trim().toLowerCase();
    projSyncSortSelect();
    const mode = projTreeSort();
    const scopes = projState.tree.scopes || [];
    const match = f => btWildcardMatch(q, [f.name, f.rel || '', f.path || '']);
    const fileBtn = (f, sc) => `
              <button class="proj-file${f.path === projState.activeFilePath ? ' active' : ''}" data-path="${esc(f.path)}" data-work="${esc(sc.work_id || '')}" data-ext="${esc(f.ext || '')}" data-size="${f.size || 0}" data-mtime="${f.mtime || 0}" data-adult="${f.adult_content ? '1' : '0'}" oncontextmenu="return projFileContextMenu(event,this)" ${['.png','.jpg','.jpeg','.webp','.gif','.btpic','.pdf'].includes(f.ext) ? '' : `title="${esc(f.path)}"`} aria-current="${f.path === projState.activeFilePath ? 'true' : 'false'}" aria-label="Abrir ${esc(f.name)}" data-a11y-focus-key="tree-file-${esc(f.path)}" onclick="projOpenFile(this.dataset.path)">
                <span>${fileIcon(f.ext)}</span>
                <span class="proj-file-name">${esc(f.name)}</span>
                <span class="proj-file-ext">${esc((f.ext || '').replace('.', ''))}</span>
              </button>`;
    // Renderizacao preguicosa: no maximo PROJ_TREE_PAGE botoes por
    // escopo de cada vez (DOM leve no Yoga mesmo com obra de centenas
    // de arquivos); "Mostrar mais" amplia so aquele escopo. Com filtro
    // ativo mostra todos os que casam (ja carregados).
    const PROJ_TREE_PAGE = 150;
    const scopeHtml = (title, files, sc, emptyMsg) => {
      const key = (sc.work_id || '') + '|' + title;
      const shown = q ? files.length
        : Math.min(files.length, projState.treeShow[key] || PROJ_TREE_PAGE);
      const total = (typeof sc.total_count === 'number' && !q)
        ? sc.total_count : files.length;
      const counter = total > files.length
        ? `${files.length} de ${total}${sc.count_truncated ? '+' : ''}`
        : String(files.length);
      const more = shown < files.length
        ? `<button type="button" class="mini-btn" style="margin:4px 6px" onclick="projTreeShowMore('${esc(encodeURIComponent(key))}')">Mostrar mais (${files.length - shown} restantes)</button>`
        : (sc.truncated && !q
          ? `<div class="ref-name" style="padding:4px 6px;font-size:11px">Mostrando ${files.length} de ${total}${sc.count_truncated ? '+' : ''} arquivos desta obra (limite por obra).</div>`
          : '');
      return `
        <div class="proj-scope${projState.treeCollapsed[key] ? ' collapsed' : ''}" data-parent="${esc(sc.parent_id || '')}" data-depth="${sc.depth || 0}" style="margin-left:${(sc.depth || 0) * 14}px">
          <button type="button" class="proj-scope-head" aria-expanded="${projState.treeCollapsed[key] ? 'false' : 'true'}" data-a11y-focus-key="tree-scope-${esc(title)}" aria-label="Pasta ${esc(title)}, ${total} arquivo(s)" onclick="projToggleScope('${esc(encodeURIComponent(key))}',this)">
            <span>📂 ${esc(title)}</span>
            <span class="proj-file-ext">${counter}</span>
          </button>
          <div class="proj-scope-files">
            ${files.length ? files.slice(0, shown).map(f => fileBtn(f, f._sc || sc)).join('') : `<div class="ref-name" style="padding:4px 6px;font-size:11px">${emptyMsg}</div>`}
            ${more}
          </div>
        </div>`;
    };
    let html = '';
    if (mode === 'type') {
      // Agrupa por tipo atraves de todas as obras/pastas; a origem de
      // cada arquivo segue no data-work/menu de contexto.
      const groups = new Map();
      for (const sc of scopes) {
        for (const f of (sc.files || []).filter(match)) {
          const label = projTypeLabel(f.ext);
          if (!groups.has(label)) groups.set(label, []);
          groups.get(label).push(Object.assign({}, f, { _sc: sc }));
        }
      }
      for (const label of [...groups.keys()].sort((a, b) => a.localeCompare(b, 'pt-BR'))) {
        html += scopeHtml(label, projSortFiles(groups.get(label), 'type'), {},
          'Sem arquivos deste tipo.');
      }
    } else {
      for (const sc of scopes) {
        const files = projSortFiles((sc.files || []).filter(match), mode);
        if (q && !files.length) continue;
        html += scopeHtml(sc.title, files, sc,
          'Sem pastas/arquivos compatíveis vinculados.');
      }
    }
    if (!html) html = '<div class="ref-name" style="padding:10px">Nenhum arquivo encontrado para o filtro.</div>';
    box.innerHTML = html;
    box.setAttribute('role', 'tree');
    box.setAttribute('aria-label', 'Arquivos do projeto. Setas navegam; Enter abre.');
    const filesEls = Array.from(box.querySelectorAll('.proj-file'));
    projHideHoverPreview();
    filesEls.forEach((el, idx) => {
      el.addEventListener('mouseenter', () => projScheduleHoverPreview(el));
      el.addEventListener('mouseleave', projHideHoverPreview);
      el.addEventListener('focus', () => projScheduleHoverPreview(el));
      el.addEventListener('blur', projHideHoverPreview);
      el.onkeydown = e => {
        if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
          e.preventDefault();
          const r = el.getBoundingClientRect();
          window.projFileContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom }, el);
          return;
        }
        const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, idx, filesEls.length, true) : -1;
        if (nxt >= 0 && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) {
          e.preventDefault();
          filesEls[nxt].focus({ preventScroll: true });
        }
      };
    });
    if (window.btA11yRestoreFocus) btA11yRestoreFocus(box, _fk, '.proj-file.active, .proj-file');
    box.scrollTop = _scrollTop; box.scrollLeft = _scrollLeft;
  };

  window.projOpenFile = async function (filePath) {
    if (!filePath) return;
    projState.activeFilePath = filePath;
    window.btProjectOriginPath = filePath;
    window.projRenderTree();
    const ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const onCancel = ac ? () => ac.abort() : undefined;
    if (window.showLoading) showLoading('Abrindo arquivo do projeto...', 35, filePath, onCancel);
    try {
      const d = await fetch('/api/project/open-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath }),
        signal: ac ? ac.signal : undefined,
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao abrir arquivo');
      if (window.showLoading) showLoading('Carregando no editor...', 85, d.name || '', onCancel);
      await new Promise(r => setTimeout(r, 20));

      if (d.kind === 'docx' || d.kind === 'pdf' || d.kind === 'text') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('doc');
        if (window.docLoadExternal) window.docLoadExternal(d);
        if (window.setStatus) setStatus(`Aberto no Editor de Texto: ${d.name}`);
      } else if (d.kind === 'image') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('image');
        if (window.openInEditor) window.openInEditor(d.data_url, d.name);
        if (window.setStatus) setStatus(`Aberto no Editor de Imagem: ${d.name}`);
      } else if (d.kind === 'btdoc') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('doc');
        if (window.docLoadExternal) window.docLoadExternal(d);
        if (window.setStatus) setStatus(`Aberto no Editor de Texto: ${d.name}`);
      } else if (d.kind === 'btpic') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('image');
        if (window.edLoadBtpicData) await window.edLoadBtpicData(d.btpic, d.name);
        if (window.setStatus) setStatus(`Aberto no Editor de Imagem: ${d.name}` + ((d.warnings || []).length ? ' Avisos: ' + d.warnings.join(' ') : ''));
      } else if (d.kind === 'btvideo') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('video');
        if (window.vidLoadProject) await window.vidLoadProject({ files: [new File([JSON.stringify(d.project)], d.name)], value: '' });
        if (window.setStatus) setStatus(`Aberto no Editor de Vídeo: ${d.name}`);
      } else if (d.kind === 'bt3d') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('model3d');
        if (window.m3dLoadProject) window.m3dLoadProject({ files: [new File([JSON.stringify(d.project)], d.name)], value: '' });
        if (window.setStatus) setStatus(`Aberto no Editor 3D: ${d.name}`);
      } else if (d.kind === 'video' || d.kind === 'audio') {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (edBtn) switchTab('editors', edBtn);
        if (window.switchEditorTab) switchEditorTab('video');
        const blob = await (await fetch(d.data_url, { signal: ac ? ac.signal : undefined })).blob();
        if (window.vidImportVideoFile) await window.vidImportVideoFile({ files: [new File([blob], d.name)], value: '' });
        if (window.setStatus) setStatus(`Aberto no Editor de Vídeo: ${d.name}`);
      } else if (d.kind === 'model3d') {
        alert(d.message || 'Modelo 3D: use o menu de contexto para baixar/abrir no sistema.');
      } else if (d.kind === 'sff' || d.kind === 'zip') {
        if (window.ssOpen) window.ssOpen();
        if (window.setStatus) setStatus(`Pacote ${d.name} lido (${(d.parsed?.sprites || d.parsed?.frames || []).length} itens).`);
      }
    } catch (e) {
      if (e && e.name === 'AbortError') { if (window.setStatus) setStatus('Abertura cancelada.'); }
      else alert('Não foi possível abrir o arquivo: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };



  // ----- preview hover/foco da arvore (v1.12.14, opt-out em Configuracoes) -----
  const PROJ_HOVER_KEY = 'bt_tree_hover_preview';
  const PROJ_HOVER_SIZE_KEY = 'bt_tree_hover_preview_size';
  const PROJ_HOVER_SIZES = ['96x96', '120x120', '160x160', '200x200', '250x250', '320x440'];
  const PROJ_HOVER_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.psd', '.psb', '.tif', '.tiff', '.svg', '.avif', '.ora', '.kra', '.xcf', '.tga', '.ico', '.lip', '.btpic', '.pdf'];
  const projHoverCache = new Map();
  let projHoverTimer = null, projHoverAbort = null, projHoverSeq = 0;
  window.btTreeHoverPreviewEnabled = function () {
    try { return localStorage.getItem(PROJ_HOVER_KEY) !== '0'; } catch (e) { return true; }
  };
  window.btSetTreeHoverPreview = function (on) {
    try { localStorage.setItem(PROJ_HOVER_KEY, on ? '1' : '0'); } catch (e) { /* sem storage */ }
    if (!on) projHideHoverPreview();
    const cb = $('cfg-tree-hover-preview');
    if (cb) cb.checked = !!on;
  };
  window.btTreeHoverPreviewSize = function () {
    try {
      const v = localStorage.getItem(PROJ_HOVER_SIZE_KEY);
      if (PROJ_HOVER_SIZES.includes(v)) return v;
    } catch (e) { /* sem storage */ }
    return '120x120';
  };
  window.btSetTreeHoverPreviewSize = function (v) {
    if (!PROJ_HOVER_SIZES.includes(v)) v = '120x120';
    try { localStorage.setItem(PROJ_HOVER_SIZE_KEY, v); } catch (e) { /* idem */ }
    const sel = $('cfg-tree-hover-size');
    if (sel) sel.value = v;
  };
  function projFmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function projHideHoverPreview() {
    clearTimeout(projHoverTimer);
    projHoverSeq++;
    if (projHoverAbort) { projHoverAbort.abort(); projHoverAbort = null; }
    const pop = $('proj-hover-preview');
    if (pop) pop.remove();
  }
  window.projHideHoverPreview = projHideHoverPreview;
  function projScheduleHoverPreview(el) {
    clearTimeout(projHoverTimer);
    if (!window.btTreeHoverPreviewEnabled()) return;
    if (!PROJ_HOVER_EXTS.includes(el.dataset.ext || '')) return;
    projHoverTimer = setTimeout(() => projShowHoverPreview(el), 350);
  }
  async function projShowHoverPreview(el) {
    if (!el.isConnected || !window.btTreeHoverPreviewEnabled()) return;
    const seq = ++projHoverSeq;
    const size = window.btTreeHoverPreviewSize();
    const [w, h] = size.split('x').map(Number);
    const key = el.dataset.path + '|' + el.dataset.mtime + '|' + el.dataset.size + '|' + size;
    let pop = $('proj-hover-preview');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'proj-hover-preview';
      pop.className = 'proj-hover-preview';
      pop.setAttribute('role', 'tooltip');
      document.body.appendChild(pop);
    }
    const name = el.dataset.path.split(/[\\/]/).pop();
    pop.innerHTML = `<div class="proj-hover-name">${esc(name)}</div><div class="proj-hover-meta">Carregando prévia…</div>`;
    const r = el.getBoundingClientRect();
    pop.style.maxWidth = (w + 16) + 'px';
    pop.style.left = Math.min(r.right + 10, window.innerWidth - w - 26) + 'px';
    pop.style.top = Math.max(8, Math.min(r.top, window.innerHeight - h - 70)) + 'px';
    let d = projHoverCache.get(key);
    if (!d) {
      projHoverAbort = new AbortController();
      try {
        d = await fetch('/api/project/thumb?w=' + w + '&h=' + h + '&path=' +
          encodeURIComponent(el.dataset.path), { signal: projHoverAbort.signal })
          .then(x => x.json());
      } catch (e) { return; }
      if (seq !== projHoverSeq || !d || !d.ok) { projHideHoverPreview(); return; }
      projHoverCache.set(key, d);
      if (projHoverCache.size > 60) projHoverCache.delete(projHoverCache.keys().next().value);
    }
    if (seq !== projHoverSeq || !pop.isConnected) return;
    const meta = [projFmtSize(d.size),
      d.pages ? d.pages + ' página(s)' : '', d.dims || '', d.note || '']
      .filter(Boolean).join(' · ');
    const adultBlur = (el.dataset.adult === '1' || d.adult_content)
      && window.btAdultBlurEnabled && window.btAdultBlurEnabled();
    pop.innerHTML = (d.kind === 'image' && d.data_url
      ? `<span class="proj-hover-imgwrap"><img alt="" src="${d.data_url}" class="${adultBlur ? 'bt-adult-blurred' : ''}" style="max-width:${w}px;max-height:${h}px">${adultBlur ? '<span class="bt-adult-hover-badge">Conteúdo adulto</span>' : ''}</span>`
      : `<div class="proj-hover-icon">${fileIcon(el.dataset.ext)}</div>` +
        (d.text ? `<div class="proj-hover-text">${esc(d.text)}</div>` : ''))
      + `<div class="proj-hover-name">${esc(name)}</div>`
      + `<div class="proj-hover-meta">${esc(meta)}</div>`;
    const pr = pop.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.right + 10, window.innerWidth - pr.width - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(r.top, window.innerHeight - pr.height - 8)) + 'px';
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') projHideHoverPreview();
  }, true);
  document.addEventListener('scroll', projHideHoverPreview, true);

  // ---------- menu de contexto da arvore (botao direito / Shift+F10) ----------
  async function projMe() {
    if (!projState.me) {
      try { projState.me = await fetch('/api/auth/me').then(r => r.json()); } catch (e) { projState.me = {}; }
    }
    return projState.me;
  }

  function projCloseCtx() {
    const m = document.getElementById('proj-ctx-menu');
    if (m) m.remove();
    document.removeEventListener('click', projCloseCtx);
  }

  async function projFileAction(action, path, extra) {
    const d = await fetch('/api/project/file-action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action, universe_id: projState.activeUid, path }, extra || {})),
    }).then(r => r.json());
    if (!d.ok) throw new Error(d.message || 'Falha na ação');
    return d.result;
  }

  async function projCopyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* segue */ }
      ta.remove();
    }
    if (window.setStatus) setStatus(okMsg);
  }
  function projDownload(path) {
    window.location.href = '/api/project/download?universe_id=' +
      encodeURIComponent(projState.activeUid) + '&path=' + encodeURIComponent(path);
  }
  async function projShare(path, name) {
    // Web Share API com o arquivo de verdade; sem link publico. Fallback:
    // copiar o caminho (e o menu tambem oferece Baixar).
    try {
      const url = '/api/project/download?universe_id=' +
        encodeURIComponent(projState.activeUid) + '&path=' + encodeURIComponent(path);
      const blob = await (await fetch(url)).blob();
      const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return;
      }
      if (navigator.share) { await navigator.share({ title: name, text: path }); return; }
      throw new Error('sem Web Share');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      await projCopyText(path, 'Compartilhar indisponível aqui: caminho copiado (ou use Baixar).');
    }
  }
  async function projPrint(path, ext, mode) {
    await window.projOpenFile(path);
    if (ext === '.btpic' || ['.png','.jpg','.jpeg','.webp','.gif','.bmp'].includes(ext)) {
      if (mode === 'export' && window.edOpenExportModal) window.edOpenExportModal();
      else if (window.edOpenPrintPreview) window.edOpenPrintPreview();
    } else if (window.docExportPdf) window.docExportPdf();
  }

  window.projFileContextMenu = async function (ev, el) {
    ev.preventDefault();
    ev.stopPropagation();
    projCloseCtx();
    const path = el.dataset.path;
    const ext = (el.dataset.ext || '').toLowerCase();
    const name = path.split(/[\/]/).pop();
    const me = await projMe();
    const scopes = (projState.tree && projState.tree.scopes) || [];
    const menu = document.createElement('div');
    menu.id = 'proj-ctx-menu';
    menu.className = 'vid-ctx-menu';
    menu.setAttribute('role', 'menu');
    menu.style.display = 'flex';
    const act = (action, extra, after) => async () => {
      try { const r = await projFileAction(action, path, extra); if (after) after(r); await window.projRefreshTree(); }
      catch (e) { alert(e.message); }
    };
    const destItems = action => scopes.map(sc => {
      const label = (sc.work_id ? '  '.repeat(sc.depth || 0) + `obra “${sc.title}”` : `projeto “${sc.title}”`);
      return [label, act(action, { dest_work_id: sc.work_id || null },
        action === 'link' ? r => { if (window.setStatus) setStatus(`Vinculado (${r.kind}): ${r.path}`); } : null)];
    });
    const printExts = ['.btpic','.btdoc','.docx','.pdf','.txt','.md','.png','.jpg','.jpeg','.webp','.gif','.bmp'];
    const items = [];
    items.push(['📂 Abrir no editor do Studio', () => window.projOpenFile(path)]);
    if (me.is_local) {
      items.push(['🖥 Abrir com editor do sistema', act('open_system')]);
      items.push(['🗂 Revelar no Explorer/gerenciador de arquivos', act('reveal')]);
    }
    if (printExts.includes(ext)) {
      const sub = [];
      if (ext === '.btpic' || ['.png','.jpg','.jpeg','.webp','.gif','.bmp'].includes(ext)) {
        sub.push(['Visualizar impressão…', () => projPrint(path, ext, 'preview')]);
        sub.push(['Exportar / imprimir (PDF)…', () => projPrint(path, ext, 'export')]);
      } else {
        sub.push(['Imprimir / Exportar PDF…', () => projPrint(path, ext, 'doc')]);
      }
      sub.push(me.is_local
        ? ['Abrir no sistema para imprimir', act('open_system')]
        : ['Baixar para imprimir no aparelho', () => projDownload(path)]);
      items.push({ label: '🖨 Enviar para impressão', submenu: sub });
    }
    if (PROJ_HOVER_EXTS.includes(ext) && ext !== '.pdf') {
      const marked = el.dataset.adult === '1';
      items.push([marked ? 'Desmarcar conteúdo adulto (seguro)' : 'Marcar como conteúdo adulto',
        async () => {
          try {
            const d = await window.btSetAdultMark(path, '', !marked);
            el.dataset.adult = d.adult_content ? '1' : '0';
            if (window.setStatus) setStatus(d.adult_content
              ? 'Marcada como conteúdo adulto.' : 'Desmarcada: tratada como segura.');
            projHideHoverPreview();
          } catch (e) { alert('Não deu para marcar: ' + e.message); }
        }]);
    }
    items.push('sep');
    items.push({ label: '➡ Mover para', submenu: destItems('move') });
    items.push({ label: '🔗 Vincular em (sem duplicar)', submenu: destItems('link') });
    items.push({ label: '⧉ Copiar para', submenu: destItems('copy') });
    items.push(['⧉ Duplicar aqui', act('duplicate')]);
    items.push('sep');
    items.push(['↗ Compartilhar…', () => projShare(path, name)]);
    items.push(['⬇ Baixar', () => projDownload(path)]);
    items.push({ label: '📋 Copiar', submenu: [
      ['Nome do arquivo', () => projCopyText(name, 'Nome copiado.')],
      ['Caminho completo', () => projCopyText(path, 'Caminho copiado.')],
    ] });
    items.push('sep');
    items.push(['✏ Renomear…', async () => {
      const nn = prompt('Novo nome:', name);
      if (!nn || nn === name) return;
      try { await projFileAction('rename', path, { new_name: nn }); await window.projRefreshTree(); }
      catch (e) { alert(e.message); }
    }]);
    items.push(['ℹ Propriedades', () => {
      const scope = scopes.find(sc => (sc.work_id || '') === (el.dataset.work || ''));
      const mtime = Number(el.dataset.mtime) || 0;
      alert([
        'Nome: ' + name,
        'Tipo: ' + (ext ? ext.slice(1).toUpperCase() : 'arquivo'),
        'Tamanho: ' + projFmtSize(el.dataset.size),
        'Modificado: ' + (mtime ? new Date(mtime * 1000).toLocaleString() : '—'),
        'Origem: ' + (scope ? scope.title : 'projeto'),
        'Caminho: ' + path,
      ].join('\n'));
    }]);
    items.push(['🗑 Excluir arquivo…', async () => {
      if (!confirm(`Excluir “${name}” do disco do servidor?`)) return;
      try { await projFileAction('delete', path); await window.projRefreshTree(); }
      catch (e) { alert(e.message); }
    }]);

    function build(list, parent, isSub) {
      for (const it of list) {
        if (it === 'sep') {
          const hr = document.createElement('hr');
          hr.className = 'vid-ctx-sep'; hr.setAttribute('role', 'separator');
          parent.appendChild(hr); continue;
        }
        if (it.submenu) {
          const wrap = document.createElement('div');
          wrap.className = 'vid-ctx-subwrap';
          const b = document.createElement('button');
          b.type = 'button'; b.setAttribute('role', 'menuitem');
          b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
          b.innerHTML = '<span></span><span aria-hidden="true">▸</span>';
          b.firstChild.textContent = it.label;
          const sub = document.createElement('div');
          sub.className = 'vid-ctx-sub'; sub.setAttribute('role', 'menu');
          build(it.submenu, sub, true);
          const open = focusFirst => {
            menu.querySelectorAll('.vid-ctx-sub.open').forEach(x => { if (x !== sub) x.classList.remove('open'); });
            menu.querySelectorAll('[aria-expanded="true"]').forEach(x => { if (x !== b) x.setAttribute('aria-expanded', 'false'); });
            sub.classList.add('open'); b.setAttribute('aria-expanded', 'true');
            const r = sub.getBoundingClientRect();
            sub.classList.toggle('flip', r.right > window.innerWidth - 8);
            if (focusFirst) { const f = sub.querySelector('button'); if (f) f.focus(); }
          };
          const close = () => { sub.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); };
          b.onclick = e => { e.stopPropagation(); sub.classList.contains('open') ? close() : open(true); };
          b.onmouseenter = () => open(false);
          b.onkeydown = e => {
            if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(true); }
          };
          sub.addEventListener('keydown', e => {
            if (e.key === 'ArrowLeft') { e.preventDefault(); close(); b.focus(); }
          });
          wrap.appendChild(b); wrap.appendChild(sub); parent.appendChild(wrap);
          continue;
        }
        const [label, fn] = it;
        const b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = label;
        b.onclick = () => { projCloseCtx(); fn(); };
        if (!isSub) b.onmouseenter = () => menu.querySelectorAll('.vid-ctx-sub.open')
          .forEach(x => x.classList.remove('open'));
        parent.appendChild(b);
      }
    }
    build(items, menu, false);
    document.body.appendChild(menu);
    const x = Math.min(ev.clientX || 8, window.innerWidth - menu.offsetWidth - 8);
    const y = Math.min(ev.clientY || 8, window.innerHeight - menu.offsetHeight - 8);
    menu.style.left = Math.max(8, x) + 'px';
    menu.style.top = Math.max(8, y) + 'px';
    const first = menu.querySelector(':scope > button, :scope > .vid-ctx-subwrap > button');
    if (first) first.focus();
    menu.addEventListener('keydown', e => {
      const cur = document.activeElement;
      const container = cur.closest('.vid-ctx-sub') || menu;
      const btns = [...container.querySelectorAll(':scope > button, :scope > .vid-ctx-subwrap > button')];
      const i = btns.indexOf(cur);
      if (e.key === 'Escape') {
        const sub = cur.closest('.vid-ctx-sub');
        if (sub) { sub.classList.remove('open'); const p = sub.parentElement.querySelector(':scope > button'); if (p) { p.setAttribute('aria-expanded', 'false'); p.focus(); } }
        else { projCloseCtx(); el.focus(); }
      }
      else if (e.key === 'ArrowDown') { e.preventDefault(); (btns[i + 1] || btns[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (btns[i - 1] || btns[btns.length - 1]).focus(); }
      else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); btns[btns.length - 1].focus(); }
    });
    setTimeout(() => document.addEventListener('click', projCloseCtx), 0);
    return false;
  };


  document.addEventListener('DOMContentLoaded', () => {
    syncShellVisibility(currentTabName());
    const cb = $('cfg-tree-hover-preview');
    if (cb) cb.checked = window.btTreeHoverPreviewEnabled();
    const sel = $('cfg-tree-hover-size');
    if (sel) sel.value = window.btTreeHoverPreviewSize();
  });
})();
