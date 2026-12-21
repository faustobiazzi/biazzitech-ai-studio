// BiazziTech Studio - Importar & Exportar projetos (.btproj.zip)
// Exporta o universo inteiro num pacote autocontido (cópia forçada dos arquivos
// vinculados, conversas e memória) ou importa um pacote, com tela de conflito
// (tamanho, criação, alteração, abrir para comparar, sobrescrever/pular/renomear).
(function () {
  // UM selecionador só: o ambiente decide o modo (o usuário não escolhe).
  // - localhost / 127.0.0.1 / ::1: envio LOCAL — o pacote é lido direto do
  //   disco do PC (from_path), sem upload e sem o teto de 60 MB por pedido.
  //   O navegador não entrega o caminho completo do arquivo, então o campo
  //   de caminho é preenchido pelo diálogo comum do PC (pick_file, no
  //   servidor) ou digitado/colado — e o servidor confere de novo que o
  //   pedido veio do localhost antes de aceitar o caminho.
  // - qualquer outro endereço: envio VIA REDE — upload em partes de 8 MB até
  //   512 MB no total, e a mensagem de limite + "contate o administrador"
  //   aparece SÓ nesse caso.
  // Limites da importacao VIA REDE (teto global MAX_BODY = 60 MB por pedido, sem mudar):
  // pacote direto ate 40 MB; acima disso, em partes de 8 MB ate 512 MB no total.
  // Pacote maior que 512 MB: nao sobe - a tela orienta a contatar o administrador.
  const PT_DIRECT_MAX = 40 * 1024 * 1024;
  const PT_PACKAGE_MAX = 512 * 1024 * 1024;
  const PT_ADMIN_MSG = 'Pacote maior que o limite de 512 MB para importacao via rede. Contate o administrador para importar um pacote maior (por caminho local no PC ou com o limite ajustado).';
  const st = {
    universeId: '',
    items: [],
    conversations: [],
    extraPaths: [],
    job: null,
    plan: null,
    decisions: {}
  };

  function $(id) { return document.getElementById(id); }
  function fmtSize(n) {
    n = n || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function fmtDate(ts) {
    if (!ts) return '—';
    try { return new Date(ts * 1000).toLocaleString('pt-BR'); } catch (e) { return '—'; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  async function post(path, body, timeoutMs) {
    // Timeout explícito: sem ele, um diálogo do PC aberto atrás do navegador
    // deixava o pedido pendurado para sempre e o usuário não sabia o que fazer.
    const ctrl = new AbortController();
    const timer = timeoutMs ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let r;
    try {
      r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('O diálogo do PC não respondeu — ele pode estar atrás do navegador (procure na barra de tarefas do Windows). Se nada aparecer, digite ou cole o caminho no campo.');
      throw e;
    } finally { if (timer) clearTimeout(timer); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 413) throw new Error('Pedido grande demais (máx. 60 MB por pedido). Se precisar enviar um arquivo maior, contate o administrador.');
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    return d.result;
  }
  async function getJson(path) {
    const r = await fetch(path);
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    return d;
  }

  window.openProjectTransfer = async function (uid, tab) {
    st.universeId = uid || '';
    st.extraPaths = [];
    st.job = null;
    st.plan = null;
    st.decisions = {};
    $('pt-overlay').style.display = 'flex';
    showTab(tab === 'import' ? 'import' : 'export');
    await loadUniversesIntoSelect();
    if (st.universeId) await collectExport();
  };

  window.closeProjectTransfer = function () { $('pt-overlay').style.display = 'none'; };

  window.ptShowTab = function (tab) { showTab(tab); };
  function showTab(tab) {
    $('pt-tab-export').style.display = tab === 'export' ? '' : 'none';
    $('pt-tab-import').style.display = tab === 'import' ? '' : 'none';
    $('pt-btn-export').className = 'mini-btn' + (tab === 'export' ? ' key-save' : '');
    $('pt-btn-import').className = 'mini-btn' + (tab === 'import' ? ' key-save' : '');
    if (tab === 'import') ptUpdateImportMode();
  }

  // Detecção do ambiente pelo endereço da página. Localhost ESTRITO: só
  // localhost / 127.0.0.1 / ::1. Acesso pela LAN (192.168.x.x), pelo nome da
  // máquina ou pelo Tailscale é REDE — o navegador está noutro aparelho e o
  // arquivo não está no disco do servidor, então a cópia por caminho não
  // funcionaria. Isso aqui só decide o que a TELA mostra; o servidor
  // confere de novo (_is_local, pelo endereço do cliente) antes de aceitar
  // from_path ou pick_file.
  function ptIsLocalHost() {
    const h = (window.location.hostname || '').toLowerCase().replace(/\.$/, '');
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  }

  // Um selecionador só: mostra o caminho local OU o upload, nunca os dois.
  // A mensagem de limite aparece só no modo rede.
  function ptUpdateImportMode() {
    const local = ptIsLocalHost();
    st.importMode = local ? 'local' : 'network';
    const file = $('pt-import-file'), path = $('pt-import-path'),
      pick = $('pt-import-pick'), load = $('pt-import-load'),
      limit = $('pt-import-limit'), note = $('pt-import-local-note'),
      label = $('pt-import-label');
    if (file) file.style.display = local ? 'none' : '';
    if (path) path.style.display = local ? '' : 'none';
    if (pick) pick.style.display = local ? '' : 'none';
    if (limit) limit.style.display = local ? 'none' : '';
    if (note) note.style.display = local ? '' : 'none';
    if (label) label.textContent = local ? 'Pacote .btproj / .zip no PC:' : 'Pacote .btproj / .zip (via rede):';
    if (load) load.textContent = local ? 'Ler pacote do PC' : 'Enviar pacote';
  }

  // O botão único do selecionador: despacha para o modo do ambiente.
  window.ptLoadPackage = async function () {
    if (ptIsLocalHost()) await window.ptImportFromPath();
    else await window.ptUploadPackage();
  };

  // Diálogo comum do PC (aberto no servidor, onde o arquivo realmente está):
  // preenche o caminho; a leitura só acontece no botão único "Ler pacote do PC".
  // Buscar…: antes não dava nenhum feedback — se o diálogo abrisse atrás do
  // navegador (o que acontecia, porque o Tk rodava na thread do pedido), o
  // usuário achava que o botão não funcionava e ia copiar o caminho no Explorer.
  // Agora: avisa antes, espera com timeout e, se falhar ou cancelar, diz o que
  // fazer em vez de ficar em silêncio. O caminho continua podendo ser digitado
  // ou colado no campo (o navegador não entrega o caminho completo do arquivo).
  window.ptPickPackageFile = async function () {
    $('pt-import-status').textContent = 'Abrindo o diálogo do PC… Se a janela não aparecer, procure-a na barra de tarefas do Windows.';
    try {
      const res = await post('/api/project/import', { action: 'pick_file' }, 150000);
      if (res && res.path) {
        $('pt-import-path').value = res.path;
        $('pt-import-status').textContent = 'Pacote escolhido no PC. Clique em "Ler pacote do PC" para importar.';
      } else {
        $('pt-import-status').textContent = 'Nenhum pacote escolhido. Se a janela não apareceu, procure-a na barra de tarefas; se nada abrir, digite ou cole o caminho no campo.';
      }
    } catch (e) { $('pt-import-status').textContent = 'Erro: ' + e.message; }
  };

  // Destino automático: depois de ler o pacote, puxa o destino do projeto
  // correspondente (update) ou sugere uma pasta nova — nunca deixa o campo
  // vazio sem sugestão. O usuário pode trocar o destino antes de Analisar.
  window.ptSuggestDest = async function () {
    if (!st.job) return;
    try {
      const sug = await post('/api/project/import', { action: 'suggest_dest', job: st.job });
      if (sug && sug.dest) {
        $('pt-dest').value = sug.dest;
        const hint = $('pt-dest-hint');
        if (hint) hint.textContent = (sug.matched ? '✅ ' : '🆕 ') + (sug.message || '');
      }
    } catch (e) {
      const hint = $('pt-dest-hint');
      if (hint) hint.textContent = 'Não consegui sugerir o destino (' + e.message + ') — informe a pasta de destino.';
    }
  };

  async function loadUniversesIntoSelect() {
    try {
      if (window.loadLoreUniverses) await loadLoreUniverses();
      const d = await getJson('/api/lore/universes');
      const sel = $('pt-universe');
      const cur = st.universeId || sel.value;
      sel.innerHTML = '<option value="">Escolha o projeto (universo)...</option>';
      (d.universes || []).forEach(u => {
        const o = document.createElement('option');
        o.value = u.id; o.textContent = u.name;
        sel.appendChild(o);
      });
      if (cur) sel.value = cur;
      st.universeId = sel.value || '';
    } catch (e) { /* sem universos: a coleta avisa */ }
  }

  window.ptSelectUniverse = async function () {
    st.universeId = $('pt-universe').value || '';
    st.extraPaths = [];
    await collectExport();
  };

  async function collectExport() {
    const box = $('pt-export-list');
    if (!st.universeId) { box.innerHTML = '<span class="ref-name">Escolha um projeto acima.</span>'; return; }
    box.innerHTML = '<span class="ref-name">Coletando arquivos do projeto...</span>';
    try {
      const col = await post('/api/project/export', {
        action: 'collect', universe_id: st.universeId,
        extra_paths: st.extraPaths
      });
      st.items = (col.items || []).map(it => ({ ...it, selected: true }));
      const convs = await post('/api/project/export', { action: 'conversations', universe_id: st.universeId });
      st.conversations = (convs || []).map(c => ({ ...c, selected: !!c.linked }));
      renderExportList(col);
    } catch (e) { box.innerHTML = `<span class="prov-err">${esc(e.message)}</span>`; }
  }

  function thumbFor(it) {
    if (it.kind === 'imagem' && it.source) {
      return `<img src="/api/project/preview?path=${encodeURIComponent(it.source)}" style="display:none" onload="this.style.display='';this.nextElementSibling.style.display='none'" onerror="this.remove()">
        <span class="lore-badge">🖼️</span>`;
    }
    const icons = { documento: '📄', texto: '📝', vídeo: '🎬', 'modelo 3d': '🧊', dados: '🗂️', código: '💻', sprites: '🎮', pacote: '📦' };
    return `<span class="lore-badge">${icons[it.kind] || '📁'}</span>`;
  }

  function renderExportList(col) {
    const box = $('pt-export-list');
    box.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'ref-name';
    head.textContent = `${st.items.length} arquivo(s) · ${fmtSize(col.total_bytes || 0)}` +
      ((col.missing || []).length ? ` · ${col.missing.length} arquivo(s) não encontrado(s) no disco (não entram)` : '') +
      ((col.skipped || []).length ? ` · ${col.skipped.length} pulado(s) (teto/credencial)` : '');
    box.appendChild(head);
    st.items.forEach((it, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid var(--line,#ddd)';
      row.innerHTML = `
        <input type="checkbox" ${it.selected ? 'checked' : ''} onchange="ptToggleItem(${idx}, this.checked)" title="Incluir na exportação">
        <span style="width:34px;text-align:center">${thumbFor(it)}</span>
        <span style="flex:1;min-width:0">
          <strong>${esc(it.name)}</strong>
          <span class="ref-name">${esc(it.scope || '')} · ${fmtSize(it.size)}</span><br>
          <span class="ref-name" style="word-break:break-word">${esc(it.description || '')}</span>
        </span>
        <button class="mini-btn" onclick="ptPreviewItem(${idx})" title="Pré-visualizar">👁️</button>
        <button class="ed-layer-btn" onclick="ptRemoveItem(${idx})" title="Remover da seleção">✕</button>`;
      box.appendChild(row);
    });
    const convBox = $('pt-export-convs');
    convBox.innerHTML = '<strong>Conversas &amp; memória</strong>';
    st.conversations.forEach((c, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;align-items:center;padding:2px 0';
      row.innerHTML = `<input type="checkbox" ${c.selected ? 'checked' : ''} onchange="ptToggleConv(${idx}, this.checked)">
        <span style="flex:1"><strong>${esc(c.title || 'Conversa')}</strong>
        <span class="ref-name">${c.messages || 0} msg · ${c.has_memory ? 'com memória 🧠' : 'sem memória'}${c.linked ? ' · vinculada ao projeto' : ''}</span></span>`;
      convBox.appendChild(row);
    });
    $('pt-export-summary').textContent = '';
    $('pt-download').innerHTML = '';
  }

  window.ptToggleItem = function (idx, on) { st.items[idx].selected = on; };
  window.ptRemoveItem = function (idx) { st.items.splice(idx, 1); renderExportList({ total_bytes: st.items.reduce((a, i) => a + i.size, 0), missing: [], skipped: [] }); };
  window.ptToggleConv = function (idx, on) { st.conversations[idx].selected = on; };

  window.ptPreviewItem = async function (idx) {
    const it = st.items[idx];
    try {
      const d = await getJson('/api/project/preview?path=' + encodeURIComponent(it.source));
      if (d.kind === 'text') alert(it.name + '\n\n' + (d.text || '(vazio)'));
      else if (d.kind === 'image') window.open(d.data_url, '_blank');
      else alert(it.name + '\n' + (d.message || (it.kind + ' · ' + fmtSize(it.size))));
    } catch (e) { alert(e.message); }
  };

  window.ptAddExtraPath = async function () {
    const p = ($('pt-extra-path')?.value || '').trim();
    if (!p) return;
    st.extraPaths.push(p);
    $('pt-extra-path').value = '';
    await collectExport();
  };

  window.ptPickExtraFolder = async function () {
    try {
      const r = await post('/api/project/export', { action: 'pick_folder', universe_id: st.universeId });
      if (r && r.path) { st.extraPaths.push(r.path); await collectExport(); }
    } catch (e) { alert(e.message); }
  };

  window.ptBuildExport = async function () {
    if (!st.universeId) return alert('Escolha um projeto.');
    const selected = st.items.filter(i => i.selected).map(i => i.rel);
    if (!selected.length && !st.conversations.some(c => c.selected)) return alert('Nada selecionado para exportar.');
    $('pt-export-summary').textContent = 'Montando pacote...';
    try {
      const res = await post('/api/project/export', {
        action: 'build', universe_id: st.universeId, selected,
        extra_paths: st.extraPaths,
        extra_conversation_ids: st.conversations.filter(c => c.selected).map(c => c.id)
      });
      st.job = res.job;
      $('pt-export-summary').textContent =
        `Pacote pronto: ${res.total_files} arquivo(s), ${fmtSize(res.size)}` +
        (res.missing.length ? ` · ${res.missing.length} arquivo(s) sumido(s) ficaram de fora` : '') +
        (res.skipped.length ? ` · ${res.skipped.length} pulado(s)` : '');
      $('pt-download').innerHTML =
        `<a class="mini-btn key-save" href="/api/project/export/download?job=${res.job}" download="${esc(res.filename)}">⬇️ Baixar ${esc(res.filename)}</a>`;
    } catch (e) { $('pt-export-summary').textContent = 'Erro: ' + e.message; }
  };

  // ---- importação ----
  function readFileAsB64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',', 1)[1] || '');
      r.onerror = () => reject(new Error('Não consegui ler o arquivo.'));
      r.readAsDataURL(file);
    });
  }
  function readSliceAsB64(file, start, end) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',', 1)[1] || '');
      r.onerror = () => reject(new Error('Não consegui ler o trecho do arquivo.'));
      r.readAsDataURL(file.slice(start, end));
    });
  }

  window.ptUploadPackage = async function () {
    const input = $('pt-import-file');
    const file = input.files && input.files[0];
    if (!file) return alert('Escolha um pacote .btproj ou .zip.');
    if (file.size > PT_PACKAGE_MAX) {
      $('pt-import-status').textContent = PT_ADMIN_MSG;
      alert(PT_ADMIN_MSG);
      return;
    }
    $('pt-import-status').textContent = 'Enviando pacote...';
    try {
      if (file.size <= PT_DIRECT_MAX) {
        const res = await post('/api/project/import', { action: 'upload', data: await readFileAsB64(file) });
        st.job = res.job;
        $('pt-import-status').textContent = `Pacote "${(res.universe || {}).name || 'projeto'}" lido: ${res.total_files} arquivo(s). Escolha o destino e clique em Analisar.`;
        await window.ptSuggestDest();
      } else {
        const start = await post('/api/project/import', { action: 'start' });
        st.job = start.job;
        const CHUNK = 8 * 1024 * 1024;
        for (let off = 0; off < file.size; off += CHUNK) {
          $('pt-import-status').textContent = `Enviando ${Math.min(off + CHUNK, file.size)} de ${file.size} bytes...`;
          await post('/api/project/import', { action: 'part', job: st.job, data: await readSliceAsB64(file, off, off + CHUNK) });
        }
        await post('/api/project/import', { action: 'finish', job: st.job });
        $('pt-import-status').textContent = 'Pacote enviado e validado. Escolha o destino e clique em Analisar.';
        await window.ptSuggestDest();
      }
      $('pt-plan').innerHTML = '';
      $('pt-apply-result').innerHTML = '';
    } catch (e) { $('pt-import-status').textContent = 'Erro: ' + e.message; }
  };

  // Importar por caminho local: o pacote já está no PC, então não passa pelo
  // teto de 60 MB do POST (o servidor copia o arquivo em streaming).
  // File System Access API (showOpenFilePicker) foi avaliada e NÃO resolve aqui:
  // ela devolve um handle no navegador, não o caminho real no disco — o servidor
  // não conseguiria copiar por caminho com ele, e o conteúdo teria de subir
  // mesmo assim. Por isso o caminho vem do diálogo do servidor (pick_file).
  window.ptImportFromPath = async function () {
    const p = ($('pt-import-path')?.value || '').trim();
    if (!p) return alert('Informe o caminho do pacote .btproj ou .zip no PC.');
    $('pt-import-status').textContent = 'Lendo pacote do PC...';
    try {
      const res = await post('/api/project/import', { action: 'from_path', path: p });
      st.job = res.job;
      $('pt-import-status').textContent = `Pacote "${(res.universe || {}).name || 'projeto'}" lido do PC: ${res.total_files} arquivo(s). Escolha o destino e clique em Analisar.`;
      await window.ptSuggestDest();
      $('pt-plan').innerHTML = '';
      $('pt-apply-result').innerHTML = '';
    } catch (e) { $('pt-import-status').textContent = 'Erro: ' + e.message; }
  };

  window.ptPickDest = async function () {
    $('pt-import-status').textContent = 'Abrindo o diálogo do PC… Se a janela não aparecer, procure-a na barra de tarefas do Windows.';
    try {
      const r = await post('/api/project/export', { action: 'pick_folder', universe_id: st.universeId }, 150000);
      if (r && r.path) {
        $('pt-dest').value = r.path;
        $('pt-import-status').textContent = '';
      } else {
        $('pt-import-status').textContent = 'Nenhuma pasta escolhida. Se a janela não apareceu, procure-a na barra de tarefas; se nada abrir, digite ou cole o caminho no campo.';
      }
    } catch (e) { $('pt-import-status').textContent = 'Erro: ' + e.message; }
  };

  window.ptAnalyzeImport = async function () {
    if (!st.job) return alert('Envie um pacote primeiro.');
    const dest = ($('pt-dest')?.value || '').trim();
    if (!dest) return alert('Informe a pasta de destino.');
    $('pt-import-status').textContent = 'Conferindo o destino...';
    try {
      const plan = await post('/api/project/import', { action: 'plan', job: st.job, dest });
      st.plan = plan;
      st.decisions = {};
      plan.files.forEach(f => { st.decisions[f.rel] = f.decision || 'overwrite'; });
      renderPlan(plan);
      $('pt-import-status').textContent = plan.universe_exists
        ? `Projeto "${plan.universe_name}" já existe neste ambiente: a importação vai ATUALIZAR o ambiente. Confira os conflitos abaixo.`
        : `Projeto novo neste ambiente: ${plan.total_files} arquivo(s) vão para ${plan.dest_root}.`;
    } catch (e) { $('pt-import-status').textContent = 'Erro: ' + e.message; }
  };

  function renderPlan(plan) {
    const box = $('pt-plan');
    box.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'ref-name';
    head.textContent = `${plan.total_files} arquivo(s) · destino: ${plan.dest_root}`;
    box.appendChild(head);
    plan.files.forEach(f => {
      const row = document.createElement('div');
      row.style.cssText = 'padding:6px 0;border-bottom:1px solid var(--line,#ddd)';
      const badge = f.status === 'identical' ? '✅ igual' : f.status === 'conflict' ? '⚠️ conflito' : '🆕 novo';
      let html = `<div style="display:flex;gap:6px;align-items:center">
        <strong style="flex:1">${esc(f.name)}</strong><span class="lore-badge">${badge}</span></div>
        <div class="ref-name">vem: ${fmtSize(f.incoming.size)} · alterado ${fmtDate(f.incoming.modified)} · criado ${fmtDate(f.incoming.created)}</div>`;
      if (f.existing) {
        html += `<div class="ref-name">já está: ${fmtSize(f.existing.size)} · alterado ${fmtDate(f.existing.modified)} · criado ${fmtDate(f.existing.created)}</div>
        <div style="display:flex;gap:4px;margin-top:4px">
          <button class="mini-btn" onclick="ptOpenIncoming('${esc(f.rel)}')">👁️ Abrir o que vem</button>
          <button class="mini-btn" onclick="ptOpenExisting('${esc(f.dest)}')">👁️ Abrir o que já está</button>
          <select id="pt-dec-${esc(f.rel)}" onchange="ptSetDecision('${esc(f.rel)}', this.value)">
            <option value="overwrite" ${st.decisions[f.rel] === 'overwrite' ? 'selected' : ''}>Sobrescrever</option>
            <option value="skip" ${st.decisions[f.rel] === 'skip' ? 'selected' : ''}>Pular</option>
            <option value="rename" ${st.decisions[f.rel] === 'rename' ? 'selected' : ''}>Renomear (${esc(f.suggested_rename || '')})</option>
          </select>
        </div>`;
      }
      row.innerHTML = html;
      box.appendChild(row);
    });
  }

  window.ptSetDecision = function (rel, val) { st.decisions[rel] = val; };
  window.ptOpenIncoming = async function (rel) {
    try {
      const d = await getJson(`/api/project/import/preview?job=${st.job}&rel=${encodeURIComponent(rel)}`);
      if (d.kind === 'text') alert(rel + '\n\n' + (d.text || '(vazio)'));
      else if (d.kind === 'image') window.open(d.data_url, '_blank');
      else alert(rel + ' · ' + (d.message || d.kind));
    } catch (e) { alert(e.message); }
  };
  window.ptOpenExisting = async function (dest) {
    try {
      const d = await getJson('/api/project/preview?path=' + encodeURIComponent(dest));
      if (d.kind === 'text') alert(dest + '\n\n' + (d.text || '(vazio)'));
      else if (d.kind === 'image') window.open(d.data_url, '_blank');
      else alert(dest + ' · ' + (d.message || d.kind));
    } catch (e) { alert(e.message); }
  };

  window.ptApplyImport = async function () {
    if (!st.job || !st.plan) return alert('Analise o destino primeiro.');
    const dest = st.plan.dest_root;
    $('pt-import-status').textContent = 'Importando...';
    try {
      const res = await post('/api/project/import', {
        action: 'apply', job: st.job, dest, decisions: st.decisions,
        universe_name: st.plan.universe_name
      });
      $('pt-apply-result').innerHTML =
        `<div class="lore-card"><strong>✅ Importação concluída</strong><br>
        <span class="ref-name">Projeto "${esc(res.universe_name)}" em ${esc(res.dest_root)}<br>
        ${res.files_written} arquivo(s) gravado(s) · ${res.skipped} pulado(s) · ${res.renamed} renomeado(s) · ${res.conversations} conversa(s)<br>
        Registro de onde cada arquivo foi parar: ${esc(res.record_path)}</span></div>`;
      $('pt-import-status').textContent = '';
      if (window.loadLoreUniverses) await loadLoreUniverses();
    } catch (e) { $('pt-import-status').textContent = 'Erro: ' + e.message; }
  };
})();
