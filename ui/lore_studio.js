// BiazziTech Studio - Universos (Obras Guarda-Chuva), Pastas Vinculadas (sem copiar) & Coerência de Lore
(function () {
  const st = {
    universes: [],
    roles: [],
    activeUid: '',
    activeWorkId: '',
    focusKey: ''
  };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  async function reload(focusKey) {
    if (focusKey) st.focusKey = focusKey;
    await loadLoreUniverses();
    if (st.focusKey) {
      const el = document.querySelector(`[data-lore-focus="${st.focusKey}"]`);
      if (el) el.focus({ preventScroll: true });
      st.focusKey = '';
    }
  }

  // Menu de contexto acessível, mesmo padrão dos menus de camada:
  // botão direito ou Shift+F10/Menu, setas/Home/End/Esc, foco volta.
  function closeMenu() {
    const m = $('lore-ctx-menu');
    if (m) m.remove();
    document.removeEventListener('mousedown', menuOutside, true);
  }
  function menuOutside(e) {
    const m = $('lore-ctx-menu');
    if (m && !m.contains(e.target)) closeMenu();
  }
  function showMenu(x, y, items, returnEl) {
    closeMenu();
    const menu = document.createElement('div');
    menu.id = 'lore-ctx-menu';
    menu.className = 'vid-ctx-menu lore-ctx-menu';
    menu.setAttribute('role', 'menu');
    menu.style.display = 'flex';
    const btns = [];
    items.forEach(it => {
      if (it.sep) {
        const hr = document.createElement('div');
        hr.className = 'lore-ctx-sep';
        hr.setAttribute('role', 'separator');
        menu.appendChild(hr);
        return;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.textContent = it.label;
      if (it.danger) b.style.color = '#ff8a80';
      if (it.disabled) {
        b.disabled = true;
        if (it.reason) b.title = it.reason;
      }
      b.onclick = async () => {
        closeMenu();
        try { await it.action(); }
        catch (e) { alert(e.message); }
        if (returnEl && document.contains(returnEl)) returnEl.focus({ preventScroll: true });
      };
      menu.appendChild(b);
      btns.push(b);
    });
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 8)) + 'px';
    document.addEventListener('mousedown', menuOutside, true);
    menu.addEventListener('keydown', e => {
      const enabled = btns.filter(b => !b.disabled);
      const i = enabled.indexOf(document.activeElement);
      let n = null;
      if (e.key === 'ArrowDown') n = enabled[(i + 1) % enabled.length];
      else if (e.key === 'ArrowUp') n = enabled[(i - 1 + enabled.length) % enabled.length];
      else if (e.key === 'Home') n = enabled[0];
      else if (e.key === 'End') n = enabled[enabled.length - 1];
      else if (e.key === 'Escape') {
        closeMenu();
        if (returnEl) returnEl.focus({ preventScroll: true });
        return;
      } else return;
      e.preventDefault();
      if (n) n.focus();
    });
    const first = btns.find(b => !b.disabled);
    if (first) first.focus();
  }
  function menuAtEvent(e, items, el) {
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const x = e.clientX || r.left;
    const y = e.clientY || r.bottom;
    showMenu(x, y, items, el);
  }
  function menuKeys(e, itemsFn, el) {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      menuAtEvent(e, itemsFn(), el);
      return true;
    }
    return false;
  }

  // Diálogo direto no objeto (editar/inserir), Esc cancela sem mudar.
  function showDialog(title, bodyHtml, onSave) {
    const prevFocus = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'lore-dialog-overlay';
    overlay.innerHTML = `<div class="lore-dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h3>${esc(title)}</h3><div class="lore-dialog-body">${bodyHtml}</div>
      <div class="lore-dialog-actions">
        <button type="button" class="mini-btn key-save" data-save>Salvar</button>
        <button type="button" class="mini-btn" data-cancel>Cancelar</button>
      </div></div>`;
    document.body.appendChild(overlay);
    const close = () => {
      overlay.remove();
      if (prevFocus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    };
    overlay.querySelector('[data-cancel]').onclick = close;
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    overlay.querySelector('[data-save]').onclick = async () => {
      try {
        if (await onSave(overlay) !== false) close();
      } catch (err) { alert(err.message); }
    };
    const first = overlay.querySelector('input,select,textarea');
    if (first) { first.focus(); if (first.select) first.select(); }
    return overlay;
  }
  const field = (label, inner) =>
    `<label class="lore-field"><span>${esc(label)}</span>${inner}</label>`;

  function universeDialog(u, insert) {
    // u = editar; insert = {beforeId} ou {afterId} para criar na posição
    const title = u ? `Editar universo — ${u.name}`
      : insert && insert.beforeId ? 'Novo universo (antes deste)'
      : insert && insert.afterId ? 'Novo universo (depois deste)'
      : 'Novo universo';
    showDialog(title,
      field('Nome', `<input id="ld-name" value="${esc(u ? u.name : '')}">`) +
      field('Descrição', `<input id="ld-desc" value="${esc(u ? (u.description || '') : '')}">`) +
      (u ? field('Posição (1 = primeiro)',
        `<input id="ld-pos" type="number" min="1" max="${st.universes.length}" value="${st.universes.findIndex(x => x.id === u.id) + 1}">`) : ''),
      async ov => {
        const name = ov.querySelector('#ld-name').value.trim();
        if (!name) { alert('Informe o nome do universo.'); return false; }
        const description = ov.querySelector('#ld-desc').value;
        if (u) {
          await apiPost({ action: 'update_universe', universe_id: u.id, name, description });
          const pos = parseInt(ov.querySelector('#ld-pos').value, 10);
          const cur = st.universes.findIndex(x => x.id === u.id) + 1;
          if (pos && pos !== cur) {
            await apiPost({ action: 'move_universe', universe_id: u.id, to: pos - 1 });
          }
          await reload('u:' + u.id);
        } else {
          const created = await apiPost({
            action: 'create_universe', name, description,
            before_id: insert && insert.beforeId || null,
            after_id: insert && insert.afterId || null
          });
          st.activeUid = created.id;
          st.activeWorkId = '';
          await reload('u:' + created.id);
        }
      });
  }

  function descendantsOf(u, wid) {
    const out = new Set();
    const walk = id => (u.works || []).forEach(w => {
      if ((w.parent_id || null) === id && !out.has(w.id)) { out.add(w.id); walk(w.id); }
    });
    walk(wid);
    return out;
  }

  function workDialog(u, w, create) {
    // w = editar; create = {parentId, beforeId, afterId}
    const title = w ? `Editar obra — ${w.title}` : 'Nova obra';
    const roleOpts = (st.roles || []).map(r =>
      `<option value="${esc(r.id)}" ${w && w.role === r.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('');
    const uniOpts = st.universes.map(x =>
      `<option value="${esc(x.id)}" ${x.id === u.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    const ov = showDialog(title,
      field('Título', `<input id="ld-title" value="${esc(w ? w.title : '')}">`) +
      field('Papel', `<select id="ld-role">${roleOpts}</select>`) +
      (w ? field('Universo', `<select id="ld-uni">${uniOpts}</select>`) : '') +
      field('Obra pai', '<select id="ld-parent"></select>') +
      field('Ordem cronológica (posição)',
        `<input id="ld-order" type="number" min="1" value="${w ? w.order : (u.works || []).length + 1}">`) +
      field('Resumo', `<input id="ld-summary" value="${esc(w ? (w.summary || '') : '')}">`),
      async ov2 => {
        const wtitle = ov2.querySelector('#ld-title').value.trim();
        if (!wtitle) { alert('Informe o título da obra.'); return false; }
        const role = ov2.querySelector('#ld-role').value;
        const parentId = ov2.querySelector('#ld-parent').value || null;
        const order = parseInt(ov2.querySelector('#ld-order').value, 10) || null;
        const summary = ov2.querySelector('#ld-summary').value;
        if (w) {
          const destUid = ov2.querySelector('#ld-uni').value;
          if (destUid !== u.id) {
            await apiPost({ action: 'move_work', universe_id: u.id, work_id: w.id,
              dest_universe_id: destUid, parent_id: parentId });
            await apiPost({ action: 'upsert_work', universe_id: destUid, work_id: w.id,
              title: wtitle, role, order, summary, parent_id: parentId });
            st.activeUid = destUid;
          } else {
            await apiPost({ action: 'upsert_work', universe_id: u.id, work_id: w.id,
              title: wtitle, role, order, summary, parent_id: parentId });
          }
          await reload('w:' + w.id);
        } else {
          const created = await apiPost({ action: 'upsert_work', universe_id: u.id,
            title: wtitle, role, summary, parent_id: parentId,
            order: (create && (create.beforeId || create.afterId)) ? null : order,
            before_id: create && create.beforeId || null,
            after_id: create && create.afterId || null });
          await reload('w:' + created.id);
        }
      });
    const parentSel = ov.querySelector('#ld-parent');
    const uniSel = ov.querySelector('#ld-uni');
    const fillParents = () => {
      const target = st.universes.find(x => x.id === (uniSel ? uniSel.value : u.id)) || u;
      const banned = w ? descendantsOf(u, w.id) : new Set();
      if (w) banned.add(w.id);
      const cur = w && target.id === u.id ? (w.parent_id || '')
        : create && create.parentId ? create.parentId : '';
      parentSel.innerHTML = '<option value="">(sem pai)</option>' +
        (target.works || []).filter(x => !banned.has(x.id)).map(x =>
          `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''}>${'  '.repeat(x.depth || 0)}${esc(x.title)}</option>`).join('');
    };
    fillParents();
    if (uniSel) uniSel.onchange = fillParents;
  }

  async function moveUniverse(u, body) {
    await apiPost({ action: 'move_universe', universe_id: u.id, ...body });
    await reload('u:' + u.id);
  }
  async function moveWork(u, w, body) {
    await apiPost({ action: 'move_work', universe_id: u.id, work_id: w.id, ...body });
    await reload('w:' + w.id);
  }

  function universeMenuItems(u) {
    const i = st.universes.findIndex(x => x.id === u.id);
    const n = st.universes.length;
    const at = (cond, reason) => cond ? { disabled: true, reason } : {};
    return [
      { label: '✎ Editar / propriedades…', action: () => universeDialog(u) },
      { sep: true },
      { label: '＋ Novo universo antes…', action: () => universeDialog(null, { beforeId: u.id }) },
      { label: '＋ Novo universo depois…', action: () => universeDialog(null, { afterId: u.id }) },
      { label: '＋ Nova obra neste universo…', action: () => { st.activeUid = u.id; renderUniversesList(); renderUniverseDetail(); workDialog(u, null, {}); } },
      { sep: true },
      { label: '↑ Subir uma', ...at(i <= 0, 'Já é o primeiro'), action: () => moveUniverse(u, { delta: -1 }) },
      { label: '↑↑ Subir duas', ...at(i <= 0, 'Já é o primeiro'), action: () => moveUniverse(u, { delta: -2 }) },
      { label: '⤒ Trazer para o início', ...at(i <= 0, 'Já é o primeiro'), action: () => moveUniverse(u, { to: 'start' }) },
      { label: '↓ Descer uma', ...at(i >= n - 1, 'Já é o último'), action: () => moveUniverse(u, { delta: 1 }) },
      { label: '↓↓ Descer duas', ...at(i >= n - 1, 'Já é o último'), action: () => moveUniverse(u, { delta: 2 }) },
      { label: '⤓ Enviar para o fim', ...at(i >= n - 1, 'Já é o último'), action: () => moveUniverse(u, { to: 'end' }) },
      { sep: true },
      { label: '⎘ Duplicar estrutura (sem fatos)', action: async () => {
          const c = await apiPost({ action: 'duplicate_universe', universe_id: u.id });
          st.activeUid = c.id; await reload('u:' + c.id);
        } },
      { label: '🗑 Excluir universo…', danger: true, action: () => loreAskDelete(u) },
    ];
  }
  window.loreUniverseContextMenu = async function (e, uid) {
    if (!st.universes.length) await loadLoreUniverses();
    const u = st.universes.find(x => x.id === uid);
    if (u) menuAtEvent(e, universeMenuItems(u), e.currentTarget || document.body);
  };

  function workMenuItems(u, w) {
    const siblings = (u.works || []).filter(
      x => (x.parent_id || null) === (w.parent_id || null));
    const i = siblings.findIndex(x => x.id === w.id);
    const n = siblings.length;
    const at = (cond, reason) => cond ? { disabled: true, reason } : {};
    return [
      { label: '✎ Editar / propriedades…', action: () => workDialog(u, w) },
      { sep: true },
      { label: '＋ Nova obra antes…', action: () => workDialog(u, null, { beforeId: w.id }) },
      { label: '＋ Nova obra depois…', action: () => workDialog(u, null, { afterId: w.id }) },
      { label: '＋ Nova obra filha…', action: () => workDialog(u, null, { parentId: w.id }) },
      { sep: true },
      { label: '↑ Subir uma', ...at(i <= 0, 'Primeira entre as irmãs'), action: () => moveWork(u, w, { delta: -1 }) },
      { label: '↑↑ Subir duas', ...at(i <= 0, 'Primeira entre as irmãs'), action: () => moveWork(u, w, { delta: -2 }) },
      { label: '⤒ Trazer para o início', ...at(i <= 0, 'Primeira entre as irmãs'), action: () => moveWork(u, w, { to: 'start' }) },
      { label: '↓ Descer uma', ...at(i >= n - 1, 'Última entre as irmãs'), action: () => moveWork(u, w, { delta: 1 }) },
      { label: '↓↓ Descer duas', ...at(i >= n - 1, 'Última entre as irmãs'), action: () => moveWork(u, w, { delta: 2 }) },
      { label: '⤓ Enviar para o fim', ...at(i >= n - 1, 'Última entre as irmãs'), action: () => moveWork(u, w, { to: 'end' }) },
      { sep: true },
      { label: '⎘ Duplicar estrutura (sem fatos)', action: async () => {
          const c = await apiPost({ action: 'duplicate_work', universe_id: u.id, work_id: w.id });
          await reload('w:' + c.id);
        } },
      { label: '🗑 Excluir obra…', danger: true, action: async () => {
          if (!confirm(`Excluir a obra "${w.title}"? As filhas sobem para o pai dela e os fatos ligados ficam no universo.`)) return;
          await apiPost({ action: 'delete_work', universe_id: u.id, work_id: w.id });
          await reload('u:' + u.id);
        } },
    ];
  }

  function smallBtn(label, title, onclick, disabled) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ed-layer-btn';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    if (disabled) b.disabled = true;
    b.onclick = async e => {
      e.stopPropagation();
      try { await onclick(e); } catch (err) { alert(err.message); }
    };
    return b;
  }

  // Arrastar para reordenar (antes/depois conforme a metade do alvo).
  let dragPayload = null;
  function makeDraggable(el, payload, onDrop) {
    el.draggable = true;
    el.addEventListener('dragstart', e => {
      dragPayload = payload;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', payload.id); } catch (err) {}
    });
    el.addEventListener('dragend', () => { dragPayload = null; });
    el.addEventListener('dragover', e => {
      if (!dragPayload || dragPayload.kind !== payload.kind
          || dragPayload.id === payload.id) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      el.classList.toggle('lore-drop-before', e.clientY < r.top + r.height / 2);
      el.classList.toggle('lore-drop-after', e.clientY >= r.top + r.height / 2);
    });
    el.addEventListener('dragleave', () =>
      el.classList.remove('lore-drop-before', 'lore-drop-after'));
    el.addEventListener('drop', async e => {
      el.classList.remove('lore-drop-before', 'lore-drop-after');
      if (!dragPayload || dragPayload.kind !== payload.kind
          || dragPayload.id === payload.id) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      const dragged = dragPayload;
      dragPayload = null;
      try { await onDrop(dragged, before); }
      catch (err) { alert(err.message); }
    });
  }


  function $(id) { return document.getElementById(id); }

  async function apiPost(body) {
    const r = await fetch('/api/lore/universes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    return d.result;
  }

  window.loreListUniverses = function () { return st.universes || []; };

  window.loadLoreUniverses = async function () {
    try {
      const r = await fetch('/api/lore/universes');
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) return;
      st.universes = d.universes || [];
      st.roles = d.roles || [];
      if (st.activeUid && !st.universes.some(u => u.id === st.activeUid)) st.activeUid = '';
      if (!st.activeUid && st.universes.length) st.activeUid = st.universes[0].id;
      syncDropdowns();
      if ($('lore-overlay')?.style.display === 'flex') {
        renderUniversesList();
        renderUniverseDetail();
      }
    } catch (e) {}
  };

  function syncDropdowns() {
    const cu = $('chat-universe');
    if (cu) {
      const cur = cu.value;
      cu.innerHTML = '<option value="">Sem universo</option>';
      st.universes.forEach(u => {
        const o = document.createElement('option');
        o.value = u.id;
        o.textContent = u.name;
        cu.appendChild(o);
      });
      if (cur && st.universes.some(u => u.id === cur)) cu.value = cur;
    }

    const gs = $('gallery-story');
    if (gs) {
      const cur = gs.value;
      gs.innerHTML = '<option value="">Todas as histórias</option><option value="__none__">Sem projeto/história</option>';
      st.universes.forEach(u => {
        const ou = document.createElement('option');
        ou.value = 'u:' + u.id;
        ou.textContent = '📚 ' + u.name + ' (todo o universo)';
        gs.appendChild(ou);
        (u.works || []).forEach(w => {
          const ow = document.createElement('option');
          ow.value = 'w:' + w.id;
          ow.textContent = `   ↳ ${w.title} (${w.role})`;
          gs.appendChild(ow);
        });
      });
      gs.value = cur;
      filterGalleryByStory();
    }

    const ips = $('img-project-select');
    if (ips) {
      const cur = ips.value;
      ips.innerHTML = '<option value="">Sem projeto</option>';
      st.universes.forEach(u => {
        const o = document.createElement('option');
        o.value = u.id;
        o.textContent = '📚 ' + u.name;
        ips.appendChild(o);
      });
      if (cur && st.universes.some(u => u.id === cur)) ips.value = cur;
    }
  }

  window.imgOnProjectChange = function (uid) {
    const cu = $('chat-universe');
    if (cu) { cu.value = uid || ''; cu.dispatchEvent(new Event('change')); }
    const gs = $('gallery-story');
    if (gs) {
      gs.value = uid ? ('u:' + uid) : '';
      filterGalleryByStory();
    }
    if (uid && window.projSetActiveFromSelect) window.projSetActiveFromSelect(uid);
  };

  window.filterGalleryByStory = function () {
    if (window.applyGalleryFilters) { window.applyGalleryFilters(); return; }
    const val = $('gallery-story')?.value || '';
    document.querySelectorAll('#image-gallery .img-card').forEach(card => {
      if (!val) { card.style.display = ''; return; }
      const uid = card.dataset.universeId || '';
      const wid = card.dataset.workId || '';
      if (val === '__none__') card.style.display = (!uid && !wid) ? '' : 'none';
      else if (val.startsWith('u:')) card.style.display = uid === val.slice(2) ? '' : 'none';
      else if (val.startsWith('w:')) card.style.display = wid === val.slice(2) ? '' : 'none';
    });
  };

  window.loreTagGalleryImage = async function (data, onUpdated) {
    if (!st.universes.length) await loadLoreUniverses();
    if (!st.universes.length) return alert('Crie primeiro um Universo em "Auxiliar de Código & Lore > 📚 Universos & Lore".');

    const choices = ['0: (Sem projeto/história)'];
    const map = [null];
    st.universes.forEach(u => {
      choices.push(`${map.length}: ${u.name} (universo geral)`);
      map.push({ universe_id: u.id, universe_name: u.name, work_id: '', work_title: '' });
      (u.works || []).forEach(w => {
        choices.push(`${map.length}: ${u.name} -> ${w.title}`);
        map.push({ universe_id: u.id, universe_name: u.name, work_id: w.id, work_title: w.title });
      });
    });

    const ans = prompt('Vincular imagem a qual Universo/História? Digite o número:\n\n' + choices.join('\n'), '1');
    if (ans === null) return;
    const idx = parseInt(ans.trim(), 10);
    if (isNaN(idx) || idx < 0 || idx >= map.length) return alert('Opção inválida.');
    const chosen = map[idx] || { universe_id: '', universe_name: '', work_id: '', work_title: '' };
    try {
      const r = await fetch('/api/image/tag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: data.file_name, ...chosen })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.message || 'Erro ao vincular');
      Object.assign(data, chosen);
      if (onUpdated) onUpdated(data);
      filterGalleryByStory();
    } catch (e) {
      alert('Não deu para vincular: ' + e.message);
    }
  };

  window.openLoreModal = async function () {
    $('lore-overlay').style.display = 'flex';
    await loadLoreUniverses();
    renderUniversesList();
    renderUniverseDetail();
  };

  window.closeLoreModal = function () {
    $('lore-overlay').style.display = 'none';
  };

  window.loreCreateUniverse = async function () {
    const inp = $('lore-u-name');
    const name = (inp?.value || '').trim();
    if (!name) return;
    try {
      const u = await apiPost({ action: 'create_universe', name });
      inp.value = '';
      st.activeUid = u.id;
      st.activeWorkId = '';
      await loadLoreUniverses();
    } catch (e) { alert(e.message); }
  };

  function renderUniversesList() {
    const box = $('lore-u-list');
    if (!box) return;
    box.innerHTML = '';
    st.universes.forEach((u, idx) => {
      const card = document.createElement('div');
      card.className = 'lore-card' + (u.id === st.activeUid ? ' active' : '');
      card.style.cursor = 'pointer';
      card.tabIndex = 0;
      card.dataset.loreFocus = 'u:' + u.id;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label',
        `Universo ${u.name}, posição ${idx + 1} de ${st.universes.length}. Enter seleciona, Shift+F10 abre o menu.`);
      const select = () => {
        st.activeUid = u.id; st.activeWorkId = '';
        renderUniversesList(); renderUniverseDetail();
        const el = document.querySelector(`[data-lore-focus="u:${u.id}"]`);
        if (el) el.focus({ preventScroll: true });
      };
      card.onclick = select;
      card.onkeydown = async e => {
        if (menuKeys(e, () => universeMenuItems(u), card)) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
        else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); await moveUniverse(u, { delta: -1 }); }
        else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); await moveUniverse(u, { delta: 1 }); }
      };
      card.oncontextmenu = e => menuAtEvent(e, universeMenuItems(u), card);
      makeDraggable(card, { kind: 'universe', id: u.id }, async (dragged, before) => {
        const du = st.universes.find(x => x.id === dragged.id);
        if (du) await moveUniverse(du, before ? { before_id: u.id } : { after_id: u.id });
      });

      const top = document.createElement('div');
      top.style.display = 'flex'; top.style.justifyContent = 'space-between'; top.style.alignItems = 'center';
      const title = document.createElement('strong');
      title.textContent = u.name;
      const actions = document.createElement('span');
      actions.style.display = 'flex'; actions.style.gap = '2px';
      actions.append(
        smallBtn('↑', `Subir ${u.name}`, () => moveUniverse(u, { delta: -1 }), idx === 0),
        smallBtn('↓', `Descer ${u.name}`, () => moveUniverse(u, { delta: 1 }), idx === st.universes.length - 1),
        smallBtn('✎', `Editar ${u.name}`, () => universeDialog(u)),
        smallBtn('⋯', `Menu de ${u.name}`, e => menuAtEvent(e, universeMenuItems(u), card)),
        smallBtn('✕', 'Excluir universo', () => loreAskDelete(u)),
      );
      top.append(title, actions);

      const sub = document.createElement('span');
      sub.className = 'ref-name';
      sub.textContent = `${u.migrated ? '📁 pasta de projeto' : 'JSON (legado)'} · ${(u.works || []).length} obra(s) · ${(u.events || []).length} fato(s)`
        + (u.description ? ` · ${u.description}` : '');
      card.append(top, sub);
      box.appendChild(card);
    });
  }

  function renderUniverseDetail() {
    const box = $('lore-detail');
    if (!box) return;
    const u = st.universes.find(x => x.id === st.activeUid);
    if (!u) {
      box.innerHTML = '<div class="ref-name">Crie ou selecione um Universo ao lado.</div>';
      return;
    }

    const roleOpts = (st.roles || []).map(r => `<option value="${r.id}">${r.label}</option>`).join('');
    const workOpts = [`<option value="">(Universo geral)</option>`]
      .concat((u.works || []).map(w => `<option value="${w.id}" ${w.id === st.activeWorkId ? 'selected' : ''}>${'  '.repeat(w.depth || 0)}[${w.order}] ${w.title} (${w.role})</option>`))
      .join('');

    box.innerHTML = `
      <div class="ss-subhead"><strong>📚 ${esc(u.name)}</strong><span class="ref-name">Pastas vinculadas são lidas direto do disco (zero cópias) · botão direito/Shift+F10 num universo ou obra abre o menu (editar, inserir, reordenar)</span>
        <button type="button" class="mini-btn" id="lore-edit-universe">✎ Editar universo</button></div>

      <div class="lore-card">
        <strong>1. Obras / Histórias no Guarda-Chuva (ordem cronológica)</strong>
        <div class="lore-form-row">
          <input id="lw-title" placeholder="Título (ex.: Obra-Inicial)">
          <select id="lw-role" style="max-width:120px">${roleOpts}</select>
          <select id="lw-parent" title="Obra pai (opcional)"><option value="">(sem pai)</option>${(u.works || []).map(w => `<option value="${w.id}">${'  '.repeat(w.depth || 0)}${w.title}</option>`).join('')}</select>
          <input id="lw-order" type="number" min="1" value="${(u.works || []).length + 1}" style="max-width:56px" title="Ordem cronológica">
          <button class="mini-btn key-save" onclick="loreAddWork()">+ Obra</button>
        </div>
        <input id="lw-summary" placeholder="Resumo curto da obra (opcional)" style="width:100%">
        <div id="lw-list" style="display:flex;flex-direction:column;gap:4px;margin-top:4px"></div>
      </div>

      <div class="lore-card">
        <strong>2. Pastas &amp; Arquivos Vinculados (sem copiar)</strong>
        <div class="lore-form-row">
          <select id="lp-work" style="max-width:190px" onchange="loreSelectWorkScope(this.value)">${workOpts}</select>
          <input id="lp-path" placeholder="Caminho da pasta ou arquivo (ex.: C:\\...\\projetos\\solaris)">
          <button class="mini-btn" onclick="lorePickFolder()" title="Abrir seletor de pasta">📁 Escolher</button>
          <button class="mini-btn key-save" onclick="loreLinkPath()">Vincular</button>
        </div>
        <div id="lp-list" style="display:flex;flex-direction:column;gap:3px"></div>
      </div>

      <div class="lore-card">
        <strong>3. Acontecimentos &amp; Regras Linkadas</strong>
        <div class="lore-form-row">
          <select id="le-work" style="max-width:180px">${workOpts}</select>
          <input id="le-title" placeholder="Fato / Regra (ex.: Pacto do Gelo)">
          <input id="le-tags" placeholder="Tags (ex.: Kael, magia)" style="max-width:150px">
          <button class="mini-btn key-save" onclick="loreAddEvent()">+ Fato</button>
        </div>
        <input id="le-notes" placeholder="Detalhes do acontecimento/regra..." style="width:100%">
        <div id="le-list" style="display:flex;flex-direction:column;gap:3px;margin-top:4px"></div>
      </div>

      <div class="lore-card">
        <strong>5. Pasta de Projeto (opção 3)</strong>
        <div class="ref-name">${u.migrated
          ? `📁 Este universo é uma pasta de projeto: ${(u.project_dir || '')}. Os arquivos vinculados foram copiados para dentro dela (originais intactos). O project.json é o manifesto versionado da pasta.`
          : 'Este universo ainda é só uma entrada no lore_universes.json, com arquivos vinculados por referência (sem cópia). Migrar copia os arquivos para uma pasta de projeto com project.json — os originais ficam onde estão.'}</div>
        <div class="lore-form-row">
          ${u.migrated
            ? `<button class="mini-btn" onclick="loreUndoMigration()">↩ Desfazer migração (voltar para JSON)</button>`
            : `<button class="mini-btn key-save" onclick="loreMigrateUniverse()">📁 Migrar para pasta de projeto</button>`}
        </div>
      </div>

      <div class="lore-card">
        <strong>4. Busca de Coerência por Todo o Universo (100% Offline)</strong>
        <div class="lore-form-row">
          <input id="ls-query" placeholder="Pergunte ou busque personagem/poder/evento (ex.: Kael magia)" onkeydown="if(event.key==='Enter') loreSearch()">
          <button class="mini-btn key-save" onclick="loreSearch()">🔍 Buscar em tudo</button>
        </div>
        <div id="ls-results" style="display:flex;flex-direction:column;gap:6px"></div>
      </div>
    `;

    const editU = $('lore-edit-universe');
    if (editU) editU.onclick = () => universeDialog(u);

    // Render obras
    const lwList = $('lw-list');
    (u.works || []).forEach(w => {
      const siblings = (u.works || []).filter(
        x => (x.parent_id || null) === (w.parent_id || null));
      const si = siblings.findIndex(x => x.id === w.id);
      const row = document.createElement('div');
      row.className = 'lore-work-row';
      row.style.marginLeft = ((w.depth || 0) * 18) + 'px';
      row.tabIndex = 0;
      row.dataset.loreFocus = 'w:' + w.id;
      row.setAttribute('aria-label',
        `Obra ${w.title}, ordem ${w.order}. Shift+F10 abre o menu, Alt+setas reordenam.`);
      row.innerHTML = `<span class="lore-badge">${w.order}. ${esc(w.role)}</span><strong>${esc(w.title)}</strong><span class="ref-name" style="flex:1">${esc(w.summary || '')}</span>`;
      row.onkeydown = async e => {
        if (menuKeys(e, () => workMenuItems(u, w), row)) return;
        if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); await moveWork(u, w, { delta: -1 }); }
        else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); await moveWork(u, w, { delta: 1 }); }
        else if (e.key === 'Enter') { e.preventDefault(); workDialog(u, w); }
      };
      row.oncontextmenu = e => menuAtEvent(e, workMenuItems(u, w), row);
      row.ondblclick = () => workDialog(u, w);
      makeDraggable(row, { kind: 'work', id: w.id }, async (dragged, before) => {
        const dw = (u.works || []).find(x => x.id === dragged.id);
        if (dw) await moveWork(u, dw, before ? { before_id: w.id } : { after_id: w.id });
      });
      row.append(
        smallBtn('↑', `Subir ${w.title}`, () => moveWork(u, w, { delta: -1 }), si === 0),
        smallBtn('↓', `Descer ${w.title}`, () => moveWork(u, w, { delta: 1 }), si === siblings.length - 1),
        smallBtn('✎', `Editar ${w.title}`, () => workDialog(u, w)),
        smallBtn('⋯', `Menu de ${w.title}`, e => menuAtEvent(e, workMenuItems(u, w), row)),
        smallBtn('✕', `Excluir ${w.title}`, async () => {
          if (!confirm(`Excluir a obra "${w.title}"? As filhas sobem para o pai dela.`)) return;
          await apiPost({ action: 'delete_work', universe_id: u.id, work_id: w.id });
          await reload('u:' + u.id);
        }),
      );
      lwList.appendChild(row);
    });

    // Render caminhos vinculados (do universo e das obras)
    const lpList = $('lp-list');
    const scopes = [{ id: '', label: 'Universo geral', paths: u.linked_paths || [] }]
      .concat((u.works || []).map(w => ({ id: w.id, label: w.title, paths: w.linked_paths || [] })));
    scopes.forEach(sc => {
      sc.paths.forEach(p => {
        const row = document.createElement('div');
        row.style.display = 'flex'; row.style.gap = '6px'; row.style.alignItems = 'center';
        row.innerHTML = `<span class="lore-badge">${esc(sc.label)}</span><span class="ref-name" style="flex:1;word-break:break-all">${esc(p)}</span>`;
        const del = document.createElement('button');
        del.className = 'ed-layer-btn'; del.textContent = '✕'; del.title = 'Desvincular (não apaga do disco)';
        del.onclick = async () => { await apiPost({ action: 'unlink_path', universe_id: u.id, work_id: sc.id || null, path: p }); await loadLoreUniverses(); };
        row.appendChild(del);
        lpList.appendChild(row);
      });
    });

    // Render eventos
    const leList = $('le-list');
    const wMap = Object.fromEntries((u.works || []).map(w => [w.id, w.title]));
    (u.events || []).forEach(ev => {
      const row = document.createElement('div');
      row.style.display = 'flex'; row.style.gap = '6px'; row.style.alignItems = 'center';
      const wName = wMap[ev.work_id] || 'Geral';
      row.innerHTML = `<span class="lore-badge">${wName}</span><strong>${ev.title}</strong><span class="ref-name" style="flex:1">${ev.notes || ''} ${(ev.tags || []).map(t => '#' + t).join(' ')}</span>`;
      const del = document.createElement('button');
      del.className = 'ed-layer-btn'; del.textContent = '✕';
      del.onclick = async () => { await apiPost({ action: 'delete_event', universe_id: u.id, event_id: ev.id }); await loadLoreUniverses(); };
      row.appendChild(del);
      leList.appendChild(row);
    });
  }

  window.loreMigrateUniverse = async function () {
    const u = st.universes.find(x => x.id === st.activeUid);
    if (!u) return;
    if (!confirm(`Migrar "${u.name}" para pasta de projeto?\n\nOs arquivos vinculados serão COPIADOS para <dados>/projetos/<nome>/ (os originais ficam onde estão, sem apagar nem mover nada). Antes, é feito um backup do lore_universes.json. Você pode desfazer depois.`)) return;
    try {
      const res = await apiPost({ action: 'migrate', universe_id: u.id });
      alert(res.already ? 'Este universo já é uma pasta de projeto.' : `Migração pronta: ${res.copied.length} arquivo(s) copiado(s) para ${res.project_dir}.${res.missing.length ? `\n${res.missing.length} arquivo(s) não encontrado(s) no disco (ficaram como referência).` : ''}${res.backup ? `\nBackup: ${res.backup}` : ''}`);
      await loadLoreUniverses();
    } catch (e) { alert(e.message); }
  };

  window.loreUndoMigration = async function () {
    const u = st.universes.find(x => x.id === st.activeUid);
    if (!u) return;
    if (!confirm(`Desfazer a migração de "${u.name}"?\n\nO universo volta a apontar para os arquivos originais. A pasta do projeto fica no disco (órfã) — apague-a à mão se não quiser mais ela.`)) return;
    try {
      const res = await apiPost({ action: 'undo_migration', universe_id: u.id });
      alert(res.message || 'Migração desfeita.');
      await loadLoreUniverses();
    } catch (e) { alert(e.message); }
  };

  // Exclusão com pergunta explícita: mostra a lista de arquivos (com a
  // localidade de cada um e "Abrir local") e duas opções claras — Manter
  // (só desvincula, não apaga nada) ou Deletar (pasta do projeto +
  // externos MARCADOS aqui; externo sem marca não é apagado).
  window.loreAskDelete = async function (u) {
    let plan;
    try {
      plan = await apiPost({ action: 'delete_plan', universe_id: u.id });
    } catch (e) { return alert(e.message); }
    const overlay = document.createElement('div');
    overlay.className = 'bt-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:9999';
    const box = document.createElement('div');
    box.style.cssText = 'background:var(--hatch-widget-surface,#fff);color:var(--hatch-widget-text,#111);border-radius:10px;padding:16px;max-width:640px;width:92%;max-height:84vh;overflow:auto';
    const filesHtml = (plan.files || []).map((f, i) => {
      const name = f.path.split(/[\\/]/).pop();
      const tag = f.inside_project ? '📁 na pasta do projeto' : '🌐 externo (fora da pasta)';
      const check = f.inside_project ? '' : `<input type="checkbox" data-del-ext="${i}" title="Marque para apagar este arquivo externo junto">`;
      return `<div style="display:flex;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid #8883">
        ${check}<span style="flex:1;word-break:break-all"><strong>${name}</strong><br><span class="ref-name">${f.location} · ${tag}</span></span>
        <button class="mini-btn" data-open-loc="${i}">📂 Abrir local</button></div>`;
    }).join('') || '<div class="ref-name">Nenhum arquivo vinculado.</div>';
    box.innerHTML = `<h3 style="margin-top:0">Excluir universo "${esc(u.name)}"?</h3>
      <p class="ref-name">Escolha o que acontece com os arquivos. Nada é apagado sem esta confirmação.</p>
      <div>${filesHtml}</div>
      <p class="ref-name">Deletar apaga a <strong>pasta do projeto inteira</strong>${plan.migrated ? ` (${plan.inside_project} arquivo(s) dentro dela)` : ''} + só os arquivos externos <strong>marcados</strong> acima. Externo sem marca NÃO é apagado. Manter só retira os dados de conexão (entrada no lore_universes.json + project.json) e deixa os arquivos órfãos no disco.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="mini-btn key-save" id="lore-del-keep">Manter os arquivos (só desvincular)</button>
        <button class="mini-btn" id="lore-del-delete" style="background:#a33;color:#fff">🗑 Deletar os arquivos</button>
        <button class="mini-btn" id="lore-del-cancel">Cancelar</button>
      </div>`;
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    box.querySelector('#lore-del-cancel').onclick = close;
    box.querySelectorAll('[data-open-loc]').forEach(btn => {
      btn.onclick = async () => {
        const f = plan.files[parseInt(btn.dataset.openLoc, 10)];
        try { await apiPost({ action: 'open_location', universe_id: u.id, path: f.path }); }
        catch (e) { alert(e.message); }
      };
    });
    box.querySelector('#lore-del-keep').onclick = async () => {
      try {
        await apiPost({ action: 'delete_universe', universe_id: u.id, mode: 'keep' });
        close();
        await loadLoreUniverses();
      } catch (e) { alert(e.message); }
    };
    box.querySelector('#lore-del-delete').onclick = async () => {
      const confirmed = [];
      box.querySelectorAll('[data-del-ext]:checked').forEach(cb => {
        confirmed.push(plan.files[parseInt(cb.dataset.delExt, 10)].path);
      });
      const extMarked = confirmed.length;
      if (!confirm(`Apagar DE VEZ?\n\n- A pasta do projeto inteira${plan.migrated ? ` (${plan.inside_project} arquivo(s))` : ''}\n- ${extMarked} arquivo(s) externo(s) marcado(s)\n\nArquivos externos NÃO marcados não serão apagados. Esta ação não tem desfazer.`)) return;
      try {
        await apiPost({ action: 'delete_universe', universe_id: u.id, mode: 'delete', confirm_paths: confirmed });
        close();
        await loadLoreUniverses();
      } catch (e) { alert(e.message); }
    };
  };

  window.loreSelectWorkScope = function (wid) { st.activeWorkId = wid || ''; };

  window.loreAddWork = async function () {
    const title = ($('lw-title')?.value || '').trim();
    if (!title) return;
    try {
      await apiPost({
        action: 'upsert_work',
        universe_id: st.activeUid,
        title,
        role: $('lw-role')?.value || 'principal',
        order: parseInt($('lw-order')?.value || '1', 10) || 1,
        summary: $('lw-summary')?.value || '', parent_id: $('lw-parent')?.value || null
      });
      await loadLoreUniverses();
    } catch (e) { alert(e.message); }
  };

  window.lorePickFolder = async function () {
    try {
      const res = await apiPost({ action: 'pick_folder', universe_id: st.activeUid });
      if (res && res.path && $('lp-path')) $('lp-path').value = res.path;
    } catch (e) { alert(e.message); }
  };

  window.loreLinkPath = async function () {
    const p = ($('lp-path')?.value || '').trim();
    if (!p) return;
    try {
      await apiPost({ action: 'link_path', universe_id: st.activeUid, work_id: $('lp-work')?.value || null, path: p });
      $('lp-path').value = '';
      await loadLoreUniverses();
    } catch (e) { alert(e.message); }
  };

  window.loreAddEvent = async function () {
    const title = ($('le-title')?.value || '').trim();
    if (!title) return;
    try {
      await apiPost({
        action: 'add_event',
        universe_id: st.activeUid,
        work_id: $('le-work')?.value || '',
        title,
        tags: $('le-tags')?.value || '',
        notes: $('le-notes')?.value || ''
      });
      await loadLoreUniverses();
    } catch (e) { alert(e.message); }
  };

  window.loreSearch = async function () {
    const q = ($('ls-query')?.value || '').trim();
    const out = $('ls-results');
    if (!out) return;
    out.innerHTML = '<span class="ref-name">Buscando em obras e arquivos vinculados...</span>';
    try {
      const hits = await apiPost({ action: 'search', universe_id: st.activeUid, query: q });
      out.innerHTML = '';
      if (!hits.length) { out.innerHTML = '<span class="ref-name">Nenhuma referência encontrada.</span>'; return; }
      hits.forEach(h => {
        const div = document.createElement('div');
        div.className = 'lore-hit';
        div.innerHTML = `<strong>[${h.work_title} · ${h.work_role}]</strong> ${h.title}<pre>${h.snippet || ''}</pre>`;
        out.appendChild(div);
      });
    } catch (e) { out.innerHTML = `<span class="prov-err">${e.message}</span>`; }
  };
})();
