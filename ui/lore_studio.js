// BiazziTech Studio - Universos (Obras Guarda-Chuva), Pastas Vinculadas (sem copiar) & Coerência de Lore
(function () {
  const st = {
    universes: [],
    roles: [],
    activeUid: '',
    activeWorkId: ''
  };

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
    st.universes.forEach(u => {
      const card = document.createElement('div');
      card.className = 'lore-card' + (u.id === st.activeUid ? ' active' : '');
      card.style.cursor = 'pointer';
      card.onclick = () => { st.activeUid = u.id; st.activeWorkId = ''; renderUniversesList(); renderUniverseDetail(); };

      const top = document.createElement('div');
      top.style.display = 'flex'; top.style.justifyContent = 'space-between'; top.style.alignItems = 'center';
      const title = document.createElement('strong');
      title.textContent = u.name;
      const del = document.createElement('button');
      del.className = 'ed-layer-btn'; del.textContent = '✕'; del.title = 'Excluir universo';
      del.onclick = async e => {
        e.stopPropagation();
        if (!confirm(`Excluir universo "${u.name}"? (Os arquivos vinculados no seu PC NÃO são apagados.)`)) return;
        await apiPost({ action: 'delete_universe', universe_id: u.id });
        await loadLoreUniverses();
      };
      top.append(title, del);

      const sub = document.createElement('span');
      sub.className = 'ref-name';
      sub.textContent = `${(u.works || []).length} obra(s) · ${(u.events || []).length} fato(s)`;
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
      .concat((u.works || []).map(w => `<option value="${w.id}" ${w.id === st.activeWorkId ? 'selected' : ''}>[${w.order}] ${w.title} (${w.role})</option>`))
      .join('');

    box.innerHTML = `
      <div class="ss-subhead"><strong>📚 ${u.name}</strong><span class="ref-name">Pastas vinculadas são lidas direto do disco (zero cópias)</span></div>

      <div class="lore-card">
        <strong>1. Obras / Histórias no Guarda-Chuva (ordem cronológica)</strong>
        <div class="lore-form-row">
          <input id="lw-title" placeholder="Título (ex.: Creatures of Darkness)">
          <select id="lw-role" style="max-width:120px">${roleOpts}</select>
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
        <strong>4. Busca de Coerência por Todo o Universo (100% Offline)</strong>
        <div class="lore-form-row">
          <input id="ls-query" placeholder="Pergunte ou busque personagem/poder/evento (ex.: Kael magia)" onkeydown="if(event.key==='Enter') loreSearch()">
          <button class="mini-btn key-save" onclick="loreSearch()">🔍 Buscar em tudo</button>
        </div>
        <div id="ls-results" style="display:flex;flex-direction:column;gap:6px"></div>
      </div>
    `;

    // Render obras
    const lwList = $('lw-list');
    (u.works || []).forEach(w => {
      const row = document.createElement('div');
      row.style.display = 'flex'; row.style.gap = '6px'; row.style.alignItems = 'center';
      row.innerHTML = `<span class="lore-badge">${w.order}. ${w.role}</span><strong>${w.title}</strong><span class="ref-name" style="flex:1">${w.summary || ''}</span>`;
      const del = document.createElement('button');
      del.className = 'ed-layer-btn'; del.textContent = '✕';
      del.onclick = async () => { await apiPost({ action: 'delete_work', universe_id: u.id, work_id: w.id }); await loadLoreUniverses(); };
      row.appendChild(del);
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
        row.innerHTML = `<span class="lore-badge">${sc.label}</span><span class="ref-name" style="flex:1;word-break:break-all">${p}</span>`;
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
        summary: $('lw-summary')?.value || ''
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
