/* BiazziTech Studio — fontes do sistema e importadas (compartilhado pelos editores de texto/letreiros).
 *
 * O próprio servidor do Studio lista as fontes instaladas (Windows, Linux, Android/Termux, macOS) e
 * entrega os arquivos; a página carrega cada fonte só quando ela é usada. Assim funciona em qualquer
 * navegador, sem depender de permissão especial.
 *
 *   BtFonts.names()                 famílias extras disponíveis (importadas + do sistema, se ligado)
 *   BtFonts.ensure(family)          Promise: carrega a fonte antes de desenhar
 *   BtFonts.setSystem(on)           liga/desliga "Carregar fontes do sistema" (fica salvo)
 *   BtFonts.importFiles(files)      importa .ttf/.otf/.woff/.woff2 para a pasta fonts/ do app
 *   BtFonts.controls(selectEl, onChange)  switch + botão "Importar fonte" para uma janela de texto
 * Evento window 'bt-fonts-loaded' (detail.family) quando uma fonte termina de carregar.
 */
(function () {
  'use strict';
  const LS_SYS = 'bt_fonts_system';
  let userFonts = [];   // { id, family }
  let systemFonts = []; // { id, family }
  let systemOn = true; // padrão: fontes do sistema ligadas (o usuário pode desligar; fica salvo)
  try { systemOn = localStorage.getItem(LS_SYS) !== '0'; } catch (e) { /* ok */ }
  const loaded = new Map(); // family -> Promise
  let listing = null;

  async function refresh(withSystem) {
    const r = await fetch('/api/fonts' + (withSystem ? '?system=1' : ''), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    userFonts = j.user || [];
    if (withSystem) systemFonts = j.system || [];
    api.dir = j.dir || '';
    return j;
  }

  function init() {
    if (!listing) listing = refresh(systemOn).catch(() => { /* servidor antigo: só as fontes fixas */ });
    return listing;
  }

  function names() {
    const fams = userFonts.map(f => f.family);
    if (systemOn) systemFonts.forEach(f => fams.push(f.family));
    return [...new Set(fams)].sort((a, b) => a.localeCompare(b));
  }

  function find(family) {
    return userFonts.find(f => f.family === family) || (systemOn ? systemFonts.find(f => f.family === family) : null)
      || systemFonts.find(f => f.family === family);
  }

  function ensure(family) {
    if (!family) return Promise.resolve(false);
    if (loaded.has(family)) return loaded.get(family);
    const f = find(family);
    if (!f || typeof FontFace === 'undefined') return Promise.resolve(false);
    const p = new FontFace(family, `url(/api/fonts/file?id=${encodeURIComponent(f.id)})`).load()
      .then(face => {
        document.fonts.add(face);
        window.dispatchEvent(new CustomEvent('bt-fonts-loaded', { detail: { family } }));
        return true;
      })
      .catch(() => { loaded.delete(family); return false; });
    loaded.set(family, p);
    return p;
  }

  async function setSystem(on) {
    systemOn = !!on;
    try { localStorage.setItem(LS_SYS, systemOn ? '1' : '0'); } catch (e) { /* ok */ }
    if (systemOn && !systemFonts.length) await refresh(true);
    return names();
  }

  async function importFiles(files) {
    const out = [];
    for (const file of [...(files || [])]) {
      if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) { alert(`"${file.name}" não é uma fonte (.ttf, .otf, .woff ou .woff2).`); continue; }
      const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
      const r = await fetch('/api/fonts/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, data }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || ('HTTP ' + r.status + ' — reinicie o Studio para ativar a importação de fontes.'));
      out.push(j.font);
    }
    await refresh(systemOn);
    await Promise.all(out.map(f => ensure(f.family)));
    return out;
  }

  // Preenche um <select> de fontes: fixas do editor + importadas + do sistema (se ligado)
  function fillSelect(sel, base, current) {
    const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const mine = userFonts.map(f => f.family);
    const sys = systemOn ? systemFonts.map(f => f.family).filter(f => !base.includes(f) && !mine.includes(f)) : [];
    const group = (label, list) => list.length ? `<optgroup label="${esc(label)}">${list.map(f => `<option value="${esc(f)}" style="font-family:'${esc(f)}'">${esc(f)}</option>`).join('')}</optgroup>` : '';
    const all = [...base, ...mine, ...sys];
    const extra = current && !all.includes(current) ? [current] : [];
    sel.innerHTML = group('Fontes do editor', [...extra, ...base]) + group('Importadas', mine) + group(`Do sistema (${sys.length})`, sys);
    if (current) sel.value = current;
  }

  // Switch "Carregar fontes do sistema" + botão "Importar fonte", ao lado do <select> de fontes.
  // Empilhados (v1.10.14): o switch em cima e o botão "Importar fonte"
  // embaixo, em vez de lado a lado — a barra da Formatação fica mais
  // baixa. O número de fontes do sistema ("218 fontes do sistema") não
  // fica visível na barra: vai para o mouseover do switch (sw.title).
  // O <span> info só mostra mensagens transitórias (carregando,
  // importando, erro) e fica escondido no estado normal.
  function controls(sel, base, onChange) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;align-items:flex-start;flex-wrap:wrap;font-size:11.5px';
    const sw = document.createElement('label');
    sw.style.cssText = 'display:inline-flex;align-items:center;gap:5px;cursor:pointer';
    sw.title = 'Lista as fontes instaladas neste computador/celular (Windows, Linux, Android/Termux). Fica salvo.';
    const SYS_TITLE = sw.title;
    const updateSysTitle = () => { sw.title = systemOn ? SYS_TITLE + ' (' + systemFonts.length + ' fontes do sistema)' : SYS_TITLE + ' (fontes do sistema desligadas)'; };
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = systemOn;
    sw.append(chk, document.createTextNode('Carregar fontes do sistema'));
    const imp = document.createElement('label');
    imp.className = 'mini-btn';
    imp.style.cssText = 'cursor:pointer';
    imp.title = 'Importa .ttf/.otf/.woff/.woff2 e guarda na pasta fonts/ do app (fica disponível em todos os editores)';
    imp.textContent = '📥 Importar fonte';
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.ttf,.otf,.woff,.woff2';
    inp.multiple = true;
    inp.style.display = 'none';
    imp.appendChild(inp);
    const info = document.createElement('span');
    info.style.cssText = 'color:#8b949e;display:none';
    const setInfo = msg => { info.textContent = msg || ''; info.style.display = msg ? '' : 'none'; };
    wrap.append(sw, imp, info);
    const reload = () => { const cur = sel.value; fillSelect(sel, base, cur); };
    chk.onchange = async () => {
      setInfo(chk.checked ? 'carregando lista…' : '');
      try { await setSystem(chk.checked); setInfo(''); updateSysTitle(); }
      catch (e) { setInfo('reinicie o Studio para listar as fontes do sistema'); chk.checked = false; systemOn = false; updateSysTitle(); }
      reload();
    };
    inp.onchange = async () => {
      try {
        setInfo('importando…');
        const got = await importFiles(inp.files);
        reload();
        if (got.length) { sel.value = got[got.length - 1].family; if (onChange) onChange(sel.value); }
        setInfo(got.length ? `✔ ${got.map(f => f.family).join(', ')}` : '');
      } catch (e) { setInfo(''); alert('Não foi possível importar a fonte: ' + e.message); }
      inp.value = '';
    };
    init().then(() => { reload(); updateSysTitle(); });
    sel.addEventListener('change', () => { ensure(sel.value).then(ok => { if (ok && onChange) onChange(sel.value); }); });
    return wrap;
  }

  const api = { init, names, ensure, setSystem, importFiles, fillSelect, controls, refresh, dir: '' };
  window.BtFonts = api;
  setTimeout(init, 1200);
})();
