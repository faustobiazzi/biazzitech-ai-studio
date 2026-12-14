// Tela Inicial de Projetos + Explorador Lateral Colapsavel (Story IDE)
(function () {
  const projState = {
    universes: [],
    activeUid: '',
    tree: null,
    explorerOpen: false,
    activeFilePath: '',
  };

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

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
        <div class="proj-card${isAct ? ' active-proj' : ''}">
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
      const titleEl = $('proj-exp-title');
      if (titleEl && d.result?.universe) titleEl.textContent = '📁 ' + d.result.universe.name;
      window.projRenderTree();
    } catch (e) {
      const box = $('proj-exp-tree');
      if (box) box.innerHTML = `<div class="ref-name" style="padding:8px">Erro: ${esc(e.message)}</div>`;
    }
  };

  window.projRenderTree = function () {
    const box = $('proj-exp-tree');
    if (!box) return;
    const _fk = window.btA11yCaptureFocus ? btA11yCaptureFocus(box) : null;
    if (!projState.activeUid || !projState.tree) {
      box.innerHTML = `
        <div class="ref-name" style="padding:10px">
          Nenhum projeto aberto.<br><br>
          <button class="mini-btn key-save" onclick="document.querySelector('.tab-btn[data-tab=projects]')?.click()">Escolher Projeto</button>
        </div>`;
      return;
    }
    const q = ($('proj-exp-filter')?.value || '').trim().toLowerCase();
    const scopes = projState.tree.scopes || [];
    let html = '';
    for (const sc of scopes) {
      const files = (sc.files || []).filter(f => !q || f.name.toLowerCase().includes(q) || (f.rel || '').toLowerCase().includes(q));
      if (q && !files.length) continue;
      html += `
        <div class="proj-scope">
          <button type="button" class="proj-scope-head" aria-expanded="true" data-a11y-focus-key="tree-scope-${esc(sc.title)}" aria-label="Pasta ${esc(sc.title)}, ${files.length} arquivo(s)" onclick="const c=this.parentElement.classList.toggle('collapsed');this.setAttribute('aria-expanded',String(!c))">
            <span>📂 ${esc(sc.title)}</span>
            <span class="proj-file-ext">${files.length}</span>
          </button>
          <div class="proj-scope-files">
            ${files.length ? files.map(f => `
              <button class="proj-file${f.path === projState.activeFilePath ? ' active' : ''}" data-path="${esc(f.path)}" title="${esc(f.path)}" aria-current="${f.path === projState.activeFilePath ? 'true' : 'false'}" aria-label="Abrir ${esc(f.name)}" data-a11y-focus-key="tree-file-${esc(f.path)}" onclick="projOpenFile(this.dataset.path)">
                <span>${fileIcon(f.ext)}</span>
                <span class="proj-file-name">${esc(f.name)}</span>
                <span class="proj-file-ext">${esc((f.ext || '').replace('.', ''))}</span>
              </button>`).join('') : '<div class="ref-name" style="padding:4px 6px;font-size:11px">Sem pastas/arquivos compatíveis vinculados.</div>'}
          </div>
        </div>`;
    }
    if (!html) html = '<div class="ref-name" style="padding:10px">Nenhum arquivo encontrado para o filtro.</div>';
    box.innerHTML = html;
    box.setAttribute('role', 'tree');
    box.setAttribute('aria-label', 'Arquivos do projeto. Setas navegam; Enter abre.');
    const filesEls = Array.from(box.querySelectorAll('.proj-file'));
    filesEls.forEach((el, idx) => {
      el.onkeydown = e => {
        const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, idx, filesEls.length, true) : -1;
        if (nxt >= 0 && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) {
          e.preventDefault();
          filesEls[nxt].focus({ preventScroll: true });
        }
      };
    });
    if (window.btA11yRestoreFocus) btA11yRestoreFocus(box, _fk, '.proj-file.active, .proj-file');
  };

  window.projOpenFile = async function (filePath) {
    if (!filePath) return;
    projState.activeFilePath = filePath;
    window.projRenderTree();
    if (window.showLoading) showLoading('Abrindo arquivo do projeto...', 35, filePath);
    try {
      const d = await fetch('/api/project/open-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath }),
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao abrir arquivo');
      if (window.showLoading) showLoading('Carregando no editor...', 85, d.name || '');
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
      } else if (d.kind === 'sff' || d.kind === 'zip') {
        if (window.ssOpen) window.ssOpen();
        if (window.setStatus) setStatus(`Pacote ${d.name} lido (${(d.parsed?.sprites || d.parsed?.frames || []).length} itens).`);
      }
    } catch (e) {
      alert('Não foi possível abrir o arquivo: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    syncShellVisibility(currentTabName());
  });
})();
