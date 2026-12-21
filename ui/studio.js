// BiazziTech Studio - lógica do painel (servido em /ui/studio.js)
const PRESETS = {
  gdscript: "Você é um programador sênior especialista em Godot 4.7 GDScript, shaders e arquitetura de jogos. Escreva código limpo, tipado e direto ao ponto.",
  lua: "Você é um programador sênior de jogos em Lua (LÖVE 2D, Defold, Roblox Luau, Pico-8, scripts embutidos). Escreva código Lua idiomático, comentado e direto; diga para qual engine/versão é quando fizer diferença.",
  python: "Você é um programador sênior em Python (Pygame, Arcade, Ren'Py, ferramentas e automação para jogos). Escreva código Python 3 tipado, limpo e direto, seguindo a PEP 8.",
  csharp: "Você é um programador sênior em C# para jogos (Godot .NET e Unity). Escreva código C# limpo, tipado e direto ao ponto.",
  lore: "Você é um roteirista e escritor especialista em narrativa de jogos: lore, diálogos de NPCs, descrições de cenários e documentos do mundo do jogo. Mantenha consistência com o material de referência fornecido e com o tom pedido. Escreva em português do Brasil.",
  free: "Você é um assistente técnico e criativo prestativo. Responda em português."
};

let currentConv = null;     // id da conversa aberta (null = nova, criada no 1º envio)
let convEditable = true;
let convData = null;
let chatDisplay = '';

function showLoading(msg, pct, sub, onCancel) {
  const ov = document.getElementById('studio-loader');
  if (!ov) return;
  ov.style.display = 'flex';
  const m = document.getElementById('loader-msg');
  const b = document.getElementById('loader-bar');
  const s = document.getElementById('loader-sub');
  const cb = document.getElementById('loader-cancel-btn');
  if (m && msg) m.textContent = msg;
  if (b && pct != null) b.style.width = Math.max(5, Math.min(100, pct)) + '%';
  if (s) s.textContent = sub || 'Processando...';
  if (cb) {
    if (typeof onCancel === 'function') {
      cb.style.display = '';
      cb.onclick = () => { hideLoading(); onCancel(); };
    } else {
      cb.style.display = 'none';
      cb.onclick = null;
    }
  }
}
function hideLoading() {
  const ov = document.getElementById('studio-loader');
  if (ov) ov.style.display = 'none';
  const cb = document.getElementById('loader-cancel-btn');
  if (cb) { cb.style.display = 'none'; cb.onclick = null; }
}

function syncToolOptsVisibility(rootSelector, tool) {
  const root = document.querySelector(rootSelector);
  if (!root) return;
  const GEO = new Set(['rect', 'ellipse', 'tri_iso', 'tri_eq', 'tri_right', 'diamond', 'star', 'arrow']);
  const DRAW = new Set(['pencil', 'brush', 'spray', 'eraser', 'clone']);
  const SHAPES = new Set(['line', 'freeform', 'polygon', ...GEO]);
  const FILL = new Set(['fill', 'wand']);
  const show = {
    size: DRAW.has(tool) || SHAPES.has(tool),
    pressure: DRAW.has(tool) || tool === 'artbrush',
    brush_shape: tool === 'pencil' || tool === 'brush' || tool === 'eraser' || tool === 'clone',
    art: tool === 'artbrush',
    clone: tool === 'clone',
    spray: tool === 'spray',
    tol: FILL.has(tool),
    mirror: DRAW.has(tool) || SHAPES.has(tool) || tool === 'artbrush',
    geo_type: GEO.has(tool),
    shape_style: tool === 'freeform' || tool === 'polygon' || GEO.has(tool),
  };
  root.querySelectorAll('[data-tool-opt]').forEach(el => {
    const k = el.dataset.toolOpt;
    if (k in show) el.style.display = show[k] ? (k === 'art' ? 'flex' : '') : 'none';
  });
}

// Editor sob demanda (lazy load): baixa o pacote da sub-aba na primeira
// abertura e só então inicializa. Se baixar falhar, o loader mostra o
// aviso com "Tentar de novo" e o onReady roda no retry bem-sucedido.
const BT_EDITOR_INIT = { image: 'edInitOnce', doc: 'docInitOnce',
                         video: 'vidInitOnce', model3d: 'm3dInitOnce' };
let _btLazyScriptPromise = null;
// Se o próprio lazy_editors.js não baixou na abertura (rede local
// tropeçou, cache velho da casca), btLoadEditor não existe e o editor
// ficava preto em silêncio: HUD inicial, sem página, sem aviso. Aqui a
// casca tenta buscar o loader de novo uma vez por abertura da aba; se
// nem assim vier, avisa na barra de status em vez de fingir que abriu.
function btEnsureLazyLoader() {
  if (window.btLoadEditor) return Promise.resolve(true);
  if (_btLazyScriptPromise) return _btLazyScriptPromise;
  _btLazyScriptPromise = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = '/ui/lazy_editors.js';
    s.async = false;
    s.onload = () => resolve(!!window.btLoadEditor);
    s.onerror = () => { s.remove(); _btLazyScriptPromise = null; resolve(false); };
    document.body.appendChild(s);
  });
  return _btLazyScriptPromise;
}
function btOpenEditorSub(sub) {
  const init = () => {
    const fn = window[BT_EDITOR_INIT[sub]];
    if (fn) fn();
    else if (window.setStatus)
      setStatus('⚠ O editor baixou mas não inicializou. Feche e abra a aba de novo; se persistir, recarregue o Studio.');
  };
  if (window.btLoadEditor) btLoadEditor(sub, init).catch(() => {});
  else btEnsureLazyLoader().then(ok => {
    if (ok && window.btLoadEditor) btLoadEditor(sub, init).catch(() => {});
    else if (window.setStatus)
      setStatus('⚠ Não deu para carregar o editor (lazy_editors.js não respondeu). Confira se o Studio continua aberto e abra a aba de novo.');
  });
}
// switchTab('editors') costuma vir seguido, no mesmo tick, de
// switchEditorTab(alvo) (deep-link, start_tab, abrir arquivo): adiar a
// decisão um tick evita baixar o editor padrão E o alvo.
let _btEditorLoadTimer = null;
function btScheduleEditorLoad() {
  clearTimeout(_btEditorLoadTimer);
  _btEditorLoadTimer = setTimeout(() => {
    if (document.getElementById('view-editors')?.classList.contains('active'))
      btOpenEditorSub(btCurrentEditorSub());
  }, 0);
}
function btCurrentEditorSub() {
  if (document.getElementById('ed-tab-doc')?.classList.contains('on')) return 'doc';
  if (document.getElementById('ed-tab-video')?.classList.contains('on')) return 'video';
  if (document.getElementById('ed-tab-model3d')?.classList.contains('on')) return 'model3d';
  return 'image';
}

function switchTab(name, btn) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('view-' + name).classList.add('active');
  if (btn) btn.classList.add('active');
  document.body.classList.toggle('in-editors-tab', name === 'editors');
  btCloseMobPanes();
  document.body.classList.remove('mob-nav-open');
  if (window.projOnTabChange) window.projOnTabChange(name);
  if (name === 'image') loadGallery();
  if (name === 'editors') btScheduleEditorLoad();
  if (name === 'config') {
    const accOn = document.getElementById('cfg-tab-access')?.classList.contains('on');
    if (accOn) loadAccess();
  }
}

function switchEditorTab(sub) {
  const isDoc = sub === 'doc';
  const isVid = sub === 'video';
  const is3d = sub === 'model3d';
  const isImg = !isDoc && !isVid && !is3d;
  const pImg = document.getElementById('ed-pane-image');
  const pDoc = document.getElementById('ed-pane-doc');
  const pVid = document.getElementById('ed-pane-video');
  const p3d = document.getElementById('ed-pane-model3d');
  if (pImg) { pImg.style.display = isImg ? '' : 'none'; pImg.classList.toggle('active', isImg); }
  if (pDoc) { pDoc.style.display = isDoc ? '' : 'none'; pDoc.classList.toggle('active', isDoc); }
  if (pVid) { pVid.style.display = isVid ? '' : 'none'; pVid.classList.toggle('active', isVid); }
  if (p3d) { p3d.style.display = is3d ? '' : 'none'; p3d.classList.toggle('active', is3d); }
  const mobToolsBtn = document.getElementById('mob-btn-tools');
  if (mobToolsBtn) mobToolsBtn.style.display = isDoc ? 'none' : '';
  const mobLayersBtn = document.getElementById('mob-btn-layers');
  if (mobLayersBtn) mobLayersBtn.textContent = isDoc ? '📚 Painel' : (isVid ? '📦 Assets' : (is3d ? '🦴 Código/Rig' : '📚 Camadas'));
  if (window.btCloseMobPanes) btCloseMobPanes();
  document.getElementById('ed-tab-image')?.classList.toggle('on', isImg);
  document.getElementById('ed-tab-doc')?.classList.toggle('on', isDoc);
  document.getElementById('ed-tab-video')?.classList.toggle('on', isVid);
  document.getElementById('ed-tab-model3d')?.classList.toggle('on', is3d);
  if (document.getElementById('view-editors')?.classList.contains('active'))
    btScheduleEditorLoad();
  else btOpenEditorSub(isDoc ? 'doc' : isVid ? 'video' : is3d ? 'model3d' : 'image');
}

function switchConfigTab(sub) {
  document.querySelectorAll('#view-config .cfg-pane').forEach(p => {
    p.style.display = (p.id === 'cfg-pane-' + sub) ? '' : 'none';
  });
  document.querySelectorAll('#view-config [id^="cfg-tab-"]').forEach(b => {
    b.classList.toggle('on', b.id === 'cfg-tab-' + sub);
  });
  if (sub === 'access') loadAccess();
}

// ================= CONVERSAS (guardadas no servidor, com memória) =================
async function convPost(body) {
  const r = await fetch('/api/conversations', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
  return d.result;
}

async function loadConversations(selectId) {
  const sel = document.getElementById('conv-select');
  if (!sel) return;
  const all = document.getElementById('conv-all').checked;
  let d;
  try { d = await (await fetch('/api/conversations' + (all ? '?all=1' : ''))).json(); } catch (e) { return; }
  if (!d.ok) return;
  convPrefs = d.prefs || {};
  document.getElementById('opt-ai-confirm').checked = !!convPrefs.ai_confirm;
  document.getElementById('opt-partial').checked = !!convPrefs.partial_reset;
  document.getElementById('conv-all-wrap').style.display = d.is_admin ? '' : 'none';
  sel.innerHTML = '';
  const mk = (c, label) => { const o = el('option', null, label); o.value = c.id; return o; };
  const fresh = el('option', null, '(nova conversa)'); fresh.value = ''; sel.appendChild(fresh);
  const mineKeys = d.mine || [d.me];
  const when = ts => { const t = new Date((ts || 0) * 1000); return t.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + t.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
  const mine = d.conversations.filter(c => mineKeys.includes(c.owner));
  const others = d.conversations.filter(c => !mineKeys.includes(c.owner));
  mine.forEach(c => sel.appendChild(mk(c, when(c.updated) + ' · ' + c.title + ' · ' + c.messages + ' msg' +
                                          (c.owner !== d.me ? ' (feita neste PC sem login)' : ''))));
  if (others.length) {
    const g = el('optgroup'); g.label = 'De outros usuários (só leitura)';
    others.forEach(c => g.appendChild(mk(c, '[' + c.owner + '] ' + when(c.updated) + ' · ' + c.title + ' · ' + c.messages + ' msg')));
    sel.appendChild(g);
  }
  const want = selectId !== undefined ? selectId : currentConv;
  if (want && [...sel.options].some(o => o.value === want)) sel.value = want;
  else if (selectId === undefined && currentConv === null && mine.length) { sel.value = mine[0].id; return openConversation(mine[0].id); }
  else sel.value = '';
}

function renderWelcome() {
  const box = document.getElementById('chat-messages');
  box.innerHTML = '';
  addMessage('assistant', 'Conversa nova. Ela fica guardada no servidor (só você e os administradores veem). ' +
             'Quando ela crescer, a IA resume o que importa na 🧠 Memória e as mensagens antigas saem do contexto.', 'Sistema Local');
}

function setConvEditable(editable, owner) {
  convEditable = editable;
  const ro = document.getElementById('conv-readonly');
  ro.style.display = editable ? 'none' : '';
  ro.textContent = editable ? '' : '👁 Conversa de ' + owner + ' (só leitura: administradores podem ver, mas não escrever nela).';
  document.getElementById('chat-input').disabled = !editable;
  document.getElementById('chat-send').disabled = !editable;
}

async function openConversation(id) {
  currentConv = id || null;
  convData = null;
  if (!id) { renderWelcome(); setConvEditable(true); fillMemory(); return; }
  try {
    const d = await (await fetch('/api/conversations/' + encodeURIComponent(id))).json();
    if (!d.ok) throw new Error(d.message);
    convData = d.conversation;
  } catch (e) { alert('Não deu para abrir a conversa: ' + e.message); return; }
  const box = document.getElementById('chat-messages');
  box.innerHTML = '';
  const upto = convData.summarized_upto || 0;
  convData.messages.forEach((m, i) => {
    if (i === upto && upto > 0) box.appendChild(el('div', 'ref-name', '— acima: já resumido na 🧠 Memória (fora do contexto) —'));
    addMessage(m.role, m.display || m.content, m.role === 'assistant' ? 'Modelo: ' + (m.provider ? m.provider + ' / ' : '') + (m.model || '') : undefined, i);
  });
  if (!convData.messages.length) renderWelcome();
  document.getElementById('chat-preset').value = convData.preset && PRESETS[convData.preset] ? convData.preset : 'free';
  setConvEditable(convData.can_edit, convData.owner);
  fillMemory();
  box.scrollTop = box.scrollHeight;
}

function fillMemory() {
  const info = document.getElementById('conv-info');
  const ta = document.getElementById('conv-memory-text');
  if (!convData) { ta.value = ''; info.textContent = '(a conversa é criada na 1ª mensagem)'; renderAnchors(); renderPinsAndUndo(); return; }
  ta.value = convData.memory || '';
  ta.readOnly = !convData.can_edit;
  renderAnchors();
  renderPinsAndUndo();
  const i = convData.info || {};
  info.textContent = i.messages + ' mensagens · ' + Math.round((i.context_chars || 0) / 1000) + ' mil caracteres no contexto · ' +
                     (i.compactions || 0) + ' compactação(ões)';
}

// Contexto inicial: as primeiras perguntas do assunto, guardadas para resgatar se a IA perder o fio
function renderAnchors() {
  const box = document.getElementById('conv-anchors');
  box.innerHTML = '';
  const list = (convData && convData.anchors) || [];
  const head = el('div', 'assist-row');
  head.appendChild(el('strong', null, convData && convData.context_reset ? '📌 Contexto vigente (redefinido por você)' : '📌 Contexto inicial (consulta)'));
  head.appendChild(el('span', 'ref-name', convData && convData.context_reset
    ? 'vai junto em toda resposta; o que conflitar com ele não vale mais.'
    : 'não vai em toda resposta: é resgatado quando você diz que a IA esqueceu/perdeu o contexto. ' +
      'Para trocar, diga algo como "o contexto mudou: agora é...".'));
  box.appendChild(head);
  if (!list.length) { box.appendChild(el('div', 'ref-name', 'Vazio: as primeiras perguntas da conversa (3 a 10, do mesmo assunto) aparecem aqui.')); return; }
  list.forEach((a, i) => {
    const row = el('div', 'anchor-row');
    row.appendChild(el('span', null, (i + 1) + '. ' + (a.text.length > 220 ? a.text.slice(0, 220) + '…' : a.text)));
    if (convData.can_edit) {
      const x = el('button', 'mini-btn', '×'); x.title = 'Tirar do contexto inicial';
      x.onclick = async () => { try { await convPost({ action: 'anchor_remove', id: currentConv, index: i }); await openConversation(currentConv); document.getElementById('conv-memory').style.display = ''; } catch (e) { alert(e.message); } };
      row.appendChild(x);
    }
    box.appendChild(row);
  });
}

let convPrefs = {};

async function saveConvPrefs() {
  try {
    const r = await convPost({ action: 'prefs', ai_confirm: document.getElementById('opt-ai-confirm').checked,
                               partial_reset: document.getElementById('opt-partial').checked });
    convPrefs = r.prefs || {};
    setStatus('Opções com IA salvas' + (convPrefs.ai_confirm || convPrefs.partial_reset ? ' (gastam consulta extra quando usadas).' : '.'));
  } catch (e) { alert(e.message); }
}

async function togglePin(index) {
  if (!currentConv) return;
  const box = document.getElementById('chat-messages');
  const pos = box.scrollTop;
  try { await convPost({ action: 'pin', id: currentConv, index }); await openConversation(currentConv); box.scrollTop = pos; }
  catch (e) { alert(e.message); }
}

// Aviso logo depois de uma redefinição de contexto, com o que saiu e o botão de desfazer
function showUndo(removed) {
  const bar = document.getElementById('chat-messages');
  const n = el('div', 'policy-warn undo-bar');
  n.appendChild(el('div', null, '📌 Entendi como mudança de contexto.' +
    (removed.length ? ' Saiu do contexto: ' + removed.map(t => '“' + (t.length > 80 ? t.slice(0, 80) + '…' : t) + '”').join('; ') : '')));
  const b = el('button', 'mini-btn key-save', '↩ Desfazer (não era mudança de contexto)');
  b.onclick = () => undoReset();
  n.appendChild(b);
  bar.appendChild(n);
  bar.scrollTop = bar.scrollHeight;
}

async function undoReset() {
  try {
    await convPost({ action: 'undo_reset', id: currentConv });
    await openConversation(currentConv);
    setStatus('↩ Redefinição desfeita: o contexto e a memória voltaram como estavam.');
  } catch (e) { alert(e.message); }
}

function renderPinsAndUndo() {
  const pinsBox = document.getElementById('conv-pins');
  const undoBox = document.getElementById('conv-undo');
  pinsBox.innerHTML = '';
  undoBox.style.display = 'none';
  if (!convData) return;
  if (convData.undo && convData.can_edit) {
    undoBox.style.display = '';
    undoBox.innerHTML = '';
    undoBox.appendChild(el('span', null, 'A última redefinição de contexto pode ser desfeita. '));
    const b = el('button', 'mini-btn', '↩ Desfazer redefinição'); b.onclick = () => undoReset();
    undoBox.appendChild(b);
  }
  const pins = convData.pins || [];
  const head = el('div', 'assist-row');
  head.appendChild(el('strong', null, '📌 Mensagens fixadas'));
  head.appendChild(el('span', 'ref-name', pins.length ? 'vão em toda resposta.' : 'nenhuma: use o 📌 de qualquer mensagem.'));
  pinsBox.appendChild(head);
  pins.forEach(i => {
    const m = convData.messages[i];
    if (!m) return;
    const t = m.display || m.content || '';
    const row = el('div', 'anchor-row');
    row.appendChild(el('span', null, (m.role === 'user' ? 'Você: ' : 'IA: ') + (t.length > 200 ? t.slice(0, 200) + '…' : t)));
    if (convData.can_edit) { const x = el('button', 'mini-btn', '×'); x.title = 'Desafixar'; x.onclick = () => togglePin(i); row.appendChild(x); }
    pinsBox.appendChild(row);
  });
}

function toggleMemory() {
  const p = document.getElementById('conv-memory');
  p.style.display = p.style.display === 'none' ? '' : 'none';
  fillMemory();
}

function newConversation() {
  document.getElementById('conv-select').value = '';
  openConversation('');
}

async function saveMemory() {
  if (!currentConv) { alert('Mande a primeira mensagem para criar a conversa.'); return; }
  try {
    await convPost({ action: 'memory', id: currentConv, memory: document.getElementById('conv-memory-text').value });
    await openConversation(currentConv);
    setStatus('Memória salva.');
  } catch (e) { alert(e.message); }
}

async function compactConversation(btn) {
  if (!currentConv) return;
  btn.disabled = true;
  setStatus('Compactando: a IA está resumindo as mensagens antigas na memória...');
  try {
    const r = await convPost({ action: 'compact', id: currentConv, model: document.getElementById('chat-model').value });
    await openConversation(currentConv);
    document.getElementById('conv-memory').style.display = '';
    setStatus(r.summarized + ' mensagem(ns) resumida(s) na memória.');
  } catch (e) { alert(e.message); setStatus('Compactação não feita.'); } finally { btn.disabled = false; }
}

async function clearChat() {
  if (!currentConv) { renderWelcome(); return; }
  if (!convEditable) return;
  if (!confirm('Limpar esta conversa? Apaga as mensagens e a memória (o nome continua).')) return;
  try { await convPost({ action: 'clear', id: currentConv }); await openConversation(currentConv); loadConversations(); setStatus('Conversa limpa.'); }
  catch (e) { alert(e.message); }
}

async function deleteConversation() {
  if (!currentConv) return;
  if (!confirm('Apagar esta conversa de vez?')) return;
  try { await convPost({ action: 'delete', id: currentConv }); currentConv = null; renderWelcome(); await loadConversations(''); setStatus('Conversa apagada.'); }
  catch (e) { alert(e.message); }
}

function addMessage(role, text, metaLabel, index) {
  const box = document.getElementById('chat-messages');
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  if (index !== undefined && convData && convData.can_edit) {
    const pinned = (convData.pins || []).includes(index);
    if (pinned) div.classList.add('pinned');
    const pin = el('button', 'pin-btn' + (pinned ? ' on' : ''), '📌');
    pin.title = pinned ? 'Desafixar' : 'Fixar: esta mensagem vai junto em toda resposta, mesmo depois de compactar';
    pin.onclick = () => togglePin(index);
    div.appendChild(pin);
  }

  if (role === 'assistant') {
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const span = document.createElement('span');
    span.textContent = metaLabel || 'IA';
    const copyBtn = document.createElement('button');
    copyBtn.className = 'mini-btn';
    copyBtn.textContent = 'Copiar';
    copyBtn.onclick = () => {
      navigator.clipboard.writeText(text);
      copyBtn.textContent = 'Copiado!';
      setTimeout(() => copyBtn.textContent = 'Copiar', 1500);
    };
    meta.appendChild(span);
    meta.appendChild(copyBtn);
    div.appendChild(meta);
  }

  const body = document.createElement('div');
  if (role === 'assistant') linkify(body, text); else body.textContent = text;
  div.appendChild(body);
  if (role === 'assistant') {
    const files = codeFilesBar(text);
    if (files) div.appendChild(files);
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

// URLs http(s) da resposta viram links (abre em outra aba); o resto continua texto puro
function linkify(node, text) {
  const re = /https?:\/\/[^\s<>"')\]]+/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    node.appendChild(document.createTextNode(text.slice(last, m.index)));
    const a = el('a', null, m[0]); a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer';
    node.appendChild(a);
    last = m.index + m[0].length;
  }
  node.appendChild(document.createTextNode(text.slice(last)));
}

// ================= BUSCA NA WEB / LUGARES PERTO =================
const PLACES_HINT = /(perto|pr[oó]xim|aqui do lado|redondezas|ao redor|por aqui|nearby|na minha regi[aã]o|no meu bairro|onde (tem|fica|h[aá]|acho|encontro|compro|posso))/i;
const HTTPS_HINT = '📍 Para maior precisão nas respostas de lugares perto e para usar sua localização, habilite o HTTPS (aba Acesso): sem ele o navegador bloqueia a localização.';
let lastLocation = null;

function getLocation() {
  return new Promise(resolve => {
    if (!window.isSecureContext || !navigator.geolocation) return resolve(null);
    if (lastLocation && Date.now() - lastLocation.t < 5 * 60 * 1000) return resolve(lastLocation);
    navigator.geolocation.getCurrentPosition(
      p => { lastLocation = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, t: Date.now() }; resolve(lastLocation); },
      () => resolve(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 });
  });
}

(function initWebMode() {
  const sel = document.getElementById('web-mode');
  if (!sel) return;
  try { const v = localStorage.getItem('bt_web_mode'); if (v) sel.value = v; } catch (e) {}
  sel.onchange = () => { try { localStorage.setItem('bt_web_mode', sel.value); } catch (e) {} };
})();

// Blocos ```código``` da resposta viram arquivos que dá para copiar ou baixar.
// (A IA só devolve texto: nada é executado na sua máquina.)
const CODE_EXT = {
  gdscript: 'gd', gd: 'gd', godot: 'gd', gdshader: 'gdshader', glsl: 'gdshader', shader: 'gdshader',
  python: 'py', py: 'py', javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', json: 'json',
  html: 'html', css: 'css', csharp: 'cs', cs: 'cs', 'c#': 'cs', cpp: 'cpp', c: 'c', java: 'java',
  lua: 'lua', bash: 'sh', sh: 'sh', powershell: 'ps1', ps1: 'ps1', bat: 'bat', cmd: 'bat',
  xml: 'xml', yaml: 'yml', yml: 'yml', toml: 'toml', ini: 'ini', sql: 'sql', md: 'md', markdown: 'md',
  tscn: 'tscn', tres: 'tres', csv: 'csv', txt: 'txt', text: 'txt'
};

function extractCodeBlocks(text) {
  const re = /```([\w#+.-]*)[^\n]*\n([\s\S]*?)```/g;
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const lang = (m[1] || 'txt').toLowerCase();
    out.push({ lang, code: m[2].replace(/\n$/, ''), ext: CODE_EXT[lang] || 'txt' });
  }
  return out;
}

function downloadText(name, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function codeFilesBar(text) {
  const blocks = extractCodeBlocks(text);
  if (!blocks.length) return null;
  const bar = el('div', 'code-files');
  bar.appendChild(el('span', 'code-files-title', 'Arquivos na resposta:'));
  blocks.forEach((b, i) => {
    const item = el('span', 'code-file');
    const nameIn = el('input');
    nameIn.value = (blocks.length > 1 ? `arquivo_${i + 1}` : 'arquivo') + '.' + b.ext;
    nameIn.title = 'Nome do arquivo (pode editar)';
    const dl = el('button', 'mini-btn', 'Baixar');
    dl.onclick = () => downloadText(nameIn.value.trim() || ('arquivo.' + b.ext), b.code);
    const cp = el('button', 'mini-btn', 'Copiar');
    cp.onclick = () => { navigator.clipboard.writeText(b.code); cp.textContent = 'Copiado!'; setTimeout(() => cp.textContent = 'Copiar', 1500); };
    item.appendChild(el('span', 'code-lang', b.lang));
    item.appendChild(nameIn);
    item.appendChild(dl);
    item.appendChild(cp);
    bar.appendChild(item);
  });
  return bar;
}

// Controle de ações longas (permite cancelar chat, geração de arte ou planejamento a qualquer momento)
const activeTasks = { chat: null, img: null };

function syncCancelButtons() {
  const cc = document.getElementById('chat-cancel');
  const ic = document.getElementById('img-cancel');
  const sc = document.getElementById('status-cancel');
  if (cc) cc.style.display = activeTasks.chat ? '' : 'none';
  if (ic) ic.style.display = activeTasks.img ? '' : 'none';
  if (sc) sc.style.display = (activeTasks.img || activeTasks.chat) ? '' : 'none';
}

function beginTask(kind, opts) {
  if (activeTasks[kind]) activeTasks[kind].ctrl.abort();
  const ctrl = new AbortController();
  activeTasks[kind] = { ctrl, ...(opts || {}) };
  syncCancelButtons();
  return ctrl.signal;
}

function endTask(kind, signal) {
  if (activeTasks[kind] && activeTasks[kind].ctrl.signal === signal) {
    activeTasks[kind] = null;
    syncCancelButtons();
  }
}

function isAbort(err) {
  return !!(err && (err.name === 'AbortError' || /aborted|abort/i.test(err.message || '')));
}

function cancelActiveTask(kind) {
  const k = kind || (activeTasks.img ? 'img' : (activeTasks.chat ? 'chat' : null));
  const t = k && activeTasks[k];
  if (!t) return;
  const prov = t.provider;
  t.ctrl.abort();
  activeTasks[k] = null;
  syncCancelButtons();
  if (prov === 'sdlocal') {
    fetch('/api/image/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
  }
  setStatus('⏹ Ação cancelada.');
}


function chatProgressBubble(){
 const box=document.getElementById('chat-messages');const div=el('div','msg assistant chat-progress');
 div.setAttribute('role','status');div.setAttribute('aria-live','polite');div.setAttribute('aria-busy','true');
 const head=el('div','chat-progress-head','⏳ Preparando consulta…');
 const list=el('ul','chat-progress-list');const foot=el('div','chat-progress-foot');
 const time=el('span',null,'0s');const cancel=el('button','mini-btn','⏹ Cancelar');cancel.type='button';
 cancel.onclick=()=>cancelActiveTask('chat');foot.append(time,cancel);div.append(head,list,foot);box.appendChild(div);box.scrollTop=box.scrollHeight;
 const t0=Date.now();const timer=setInterval(()=>{time.textContent=Math.floor((Date.now()-t0)/1000)+'s decorridos';},500);
 const labels={preparing:'Preparando consulta',routing:'Decidindo rota da consulta',lore:'Montando contexto do universo/lore',context:'Montando contexto da conversa',web:'Buscando na internet/lugares',saving:'Salvando resposta'};
 return {div,event(e){
   let txt=labels[e.stage]||'Consultando';
   if(e.stage==='skipped')txt='Pulando '+e.label+': '+e.reason;
   if(e.stage==='waiting')txt='Aguardando rodízio de chave em '+e.label+' ('+e.seconds+'s)';
   if(e.stage==='trying')txt='Tentando '+e.label+' / '+e.model+' — aguardando resposta';
   if(e.stage==='connected')txt='Conectado a '+e.label+' / '+e.model+' — aguardando tokens';
   if(e.stage==='failed')txt=e.label+' / '+e.model+' falhou ('+e.error+') — tentando próximo';
   if(e.stage==='payment')txt=e.label+' pediu pagamento/saldo — jogado para o fim do rodízio, tentando próximo';
   if(e.stage==='streaming')txt='Recebendo resposta de '+e.label+' / '+e.model+' — '+e.chars+' caracteres em '+e.chunks+' trecho(s)';
   head.textContent='⏳ '+txt+'…';setStatus(txt+'...');
   if(e.stage!=='streaming'||!list.lastChild||list.lastChild.dataset.stage!=='streaming'){
     const li=el('li',null,txt);li.dataset.stage=e.stage;list.appendChild(li);
     while(list.children.length>6)list.firstChild.remove();
   } else list.lastChild.textContent=txt;
   box.scrollTop=box.scrollHeight;
 },done(){clearInterval(timer);div.remove();}};
}

// Provedor pediu pagamento/saldo: a consulta já caiu para o próximo; aqui só pergunta a
// preferência (último / desabilitar / manter), sem travar nada. Escolha persiste no servidor.
async function setPaymentPolicy(id, policy) {
  const r = await fetch('/api/providers/payment-policy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, policy }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}
function paymentPolicyButtons(id, label, done) {
  const line = el('div', 'key-line'); line.style.flexWrap = 'wrap';
  [['last', 'Jogar para o último'], ['disabled', 'Desabilitar'], ['keep', 'Manter como está']].forEach(([policy, txt]) => {
    const b = el('button', 'mini-btn', txt); b.type = 'button';
    b.onclick = async () => {
      line.querySelectorAll('button').forEach(x => x.disabled = true);
      try { const d = await setPaymentPolicy(id, policy); setStatus(d.message); refreshKeys(); done(d.message); }
      catch (e) { line.querySelectorAll('button').forEach(x => x.disabled = false); setStatus('Erro: ' + e.message); }
    };
    line.appendChild(b);
  });
  return line;
}
function showPaymentAsks(asks) {
  const box = document.getElementById('chat-messages');
  (asks || []).forEach(a => {
    if (box.querySelector('[data-payment-ask="' + a.provider + '"]')) return;
    const div = el('div', 'msg assistant payment-ask'); div.dataset.paymentAsk = a.provider;
    div.setAttribute('role', 'status');
    div.appendChild(el('div', null, '💳 ' + a.label + ' pediu pagamento/saldo' +
      (a.message ? ' (“' + String(a.message).slice(0, 140) + '”)' : '') +
      '. Já joguei para o fim do rodízio e segui com o próximo provedor. O que você prefere?'));
    div.appendChild(paymentPolicyButtons(a.provider, a.label, msg => { div.textContent = '💳 ' + msg; }));
    box.appendChild(div);
  });
  if ((asks || []).length) box.scrollTop = box.scrollHeight;
}

async function sendChat() {
  const input = document.getElementById('chat-input');
  const btn = document.getElementById('chat-send');
  const prompt = input.value.trim();
  if (!prompt) return;

  if (demoState && demoState.demo) {
    await refreshDemo();
    if (demoState.demo) {
      document.getElementById('demo-chat').scrollIntoView({ behavior: 'smooth' });
      setStatus('Modo demo: cadastre uma chave grátis (Gemini, Groq ou OpenRouter) para usar o chat.');
      return;
    }
  }
  const model = document.getElementById('chat-model').value;
  const presetKey = document.getElementById('chat-preset').value;
  const sysPrompt = PRESETS[presetKey] || PRESETS.free;

  input.value = '';
  // Anexos viram material de referência dentro da mensagem
  let content = prompt;
  chatDisplay = prompt;
  if (chatAttachments.length) {
    chatDisplay = prompt + '\n📎 ' + chatAttachments.map(a => a.name).join(', ');
    content = 'Material de referência anexado (use como base):\n\n' +
      chatAttachments.map(a => '### Arquivo: ' + a.name + '\n"""\n' + a.text + '\n"""').join('\n\n') +
      '\n\n---\nPedido: ' + prompt;
    addMessage('user', prompt + '\n📎 ' + chatAttachments.map(a => a.name).join(', '));
    chatAttachments = [];
    renderChatAttach();
  } else {
    addMessage('user', prompt);
  }
  const display = chatDisplay;

  btn.disabled = true;
  const signal = beginTask('chat');
  const progress=chatProgressBubble(); progress.event({stage:'preparing'});
  const paymentAsks=[];

  try {
    const webMode = document.getElementById('web-mode').value;
    let location_ = null;
    if (webMode !== 'off' && PLACES_HINT.test(prompt)) {
      if (window.isSecureContext) { setStatus('📍 Pegando sua localização (o navegador pode pedir permissão)...'); location_ = await getLocation(); }
      else setStatus(HTTPS_HINT);
    }
    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation_id: currentConv, content, display, model, system: sysPrompt,
                             preset: presetKey, temperature: 0.7, web: webMode, location: location_,
                             universe_id: document.getElementById('chat-universe')?.value || '',
                             secure: window.isSecureContext, progress:true }),
      signal
    });
    let data={};
    if((resp.headers.get('content-type')||'').includes('ndjson')&&resp.body){
      const reader=resp.body.getReader(),dec=new TextDecoder();let buf='';
      for(;;){const {done,value}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});
        let i;while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);if(!line.trim())continue;
          const e=JSON.parse(line);if(e.stage==='done')data=e.data||{};else {progress.event(e);if(e.stage==='payment'&&e.ask)paymentAsks.push({provider:e.provider,label:e.label,message:e.message});}}}
      if(buf.trim()){const e=JSON.parse(buf);if(e.stage==='done')data=e.data||{};}
    } else data=await resp.json().catch(()=>({}));
    (data.payment_asks || []).forEach(a => { if (!paymentAsks.some(x => x.provider === a.provider)) paymentAsks.push(a); });
    if (!resp.ok || !data.ok) {
      const err = new Error(data.message || ('HTTP ' + resp.status)); err.paymentAsks = paymentAsks; throw err;
    }
    const reply = data.reply || '(Sem conteúdo)';
    const usedModel = data.model || model;
    const prov = data.provider ? data.provider + ' / ' : '';
    const wasNew = !currentConv;
    currentConv = data.conversation_id;
    await openConversation(currentConv);
    if (data.can_undo) showUndo(data.removed_anchors || []);
    const rs = data.rescue || {};
    document.getElementById('status-txt').textContent = 'Resposta recebida (' + prov + usedModel + ')' +
      (data.intent === 'rescue' ? ' — 🔎 resgatei o contexto do início (' + (rs.anchors || 0) + ' pedido(s) iniciais, ' + (rs.snippets || 0) + ' trecho(s) antigos).' : '') +
      (data.intent === 'reset' ? ' — 📌 contexto redefinido: o anterior saiu e a memória está sendo reescrita.' : '') +
      (data.compacting ? ' — a conversa cresceu: compactando a memória em segundo plano.' : '') +
      (data.extra_calls ? ' (+' + data.extra_calls + ' consulta(s) extra da IA)' : '') +
      (data.question ? ' — 💡 respondi com uma pergunta sobre as opções com IA.' : '') +
      (data.kind === 'web' ? ' — 🌐 busca na internet (confira as fontes).' : '') +
      (data.kind === 'places' && !window.isSecureContext ? ' — ' + HTTPS_HINT : '');
    if (data.intent === 'reset' || data.intent === 'rescue') setTimeout(() => { if (currentConv === data.conversation_id) fetch('/api/conversations/' + currentConv).then(r => r.json()).then(d => { if (d.ok) { convData = d.conversation; fillMemory(); } }); }, data.intent === 'reset' ? 15000 : 500);
    if (wasNew || data.compacting) loadConversations(currentConv);
    if (data.compacting) setTimeout(() => { if (currentConv === data.conversation_id) fetch('/api/conversations/' + currentConv).then(r => r.json()).then(d => { if (d.ok) { convData = d.conversation; fillMemory(); } }); }, 20000);
    refreshKeys();
    showPaymentAsks(paymentAsks);
  } catch (err) {
    if (isAbort(err)) {
      if (!input.value.trim()) input.value = prompt;
      setStatus('⏹ Pedido cancelado (texto devolvido para a caixa).');
    } else {
      addMessage('assistant', 'Erro: ' + err.message, 'Falha');
      showPaymentAsks(err.paymentAsks || paymentAsks);
      document.getElementById('status-txt').textContent = 'Erro na requisição';
    }
  } finally {
    progress.done();
    endTask('chat', signal);
    btn.disabled = false;
  }
}

function setStatus(txt) {
  document.getElementById('status-txt').textContent = txt;
}

async function imageAction(action, name) {
  const r = await fetch('/api/image/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}

// Converte a imagem do cartão em PNG (a área de transferência só aceita PNG)
function imageToPngBlob(img) {
  return new Promise((resolve, reject) => {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    c.toBlob(b => b ? resolve(b) : reject(new Error('falha ao converter')), 'image/png');
  });
}

async function shareImage(data, img, prompt) {
  const src = data.data_url || data.url;
  const blob = await (await fetch(src)).blob();
  const file = new File([blob], data.file_name || 'imagem.jpg', { type: blob.type || 'image/jpeg' });
  // 1) Menu "Compartilhar" do sistema (Windows/Android), quando o navegador permite
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'BiazziTech Studio', text: prompt || '' });
      setStatus('Imagem compartilhada.');
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // usuário cancelou
    }
  }
  // 2) Copia a imagem para colar em WhatsApp, Discord, e-mail...
  try {
    const png = await imageToPngBlob(img);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    setStatus('Imagem copiada! Cole (Ctrl+V) no WhatsApp, Discord, e-mail...');
    return;
  } catch (e) {}
  // 3) Último recurso: baixar o arquivo
  const a = document.createElement('a');
  a.href = src;
  a.download = data.file_name || 'imagem.jpg';
  a.click();
  setStatus('Seu navegador não permite compartilhar daqui; a imagem foi baixada.');
}

// ----- menu de contexto dos cartões da Galeria (geradas + projetos) -----
// Cartão mostra só imagem + descrição breve; TODAS as ações vivem aqui:
// botão direito, Shift+F10/ContextMenu ou botão ⋯ (teclado/leitor de tela).
function closeGalleryCardMenu(returnFocus) {
  const m = document.getElementById('gallery-card-menu');
  if (!m) return;
  const btn = m._returnFocus;
  m.remove();
  document.removeEventListener('click', closeGalleryCardMenu);
  if (btn && btn.isConnected) {
    btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) btn.focus();
  }
}
function showGalleryCardMenu(ev, items, returnFocus) {
  ev.preventDefault(); ev.stopPropagation();
  closeGalleryCardMenu(false);
  const menu = el('div', 'vid-ctx-menu gallery-card-menu');
  menu.id = 'gallery-card-menu';
  menu.setAttribute('role', 'menu');
  menu.style.display = 'flex';
  menu._returnFocus = returnFocus || null;
  if (returnFocus) returnFocus.setAttribute('aria-expanded', 'true');
  items.forEach(it => {
    if (it === 'sep') {
      const hr = el('hr', 'vid-ctx-sep'); hr.setAttribute('role', 'separator');
      menu.appendChild(hr); return;
    }
    const b = el('button', it.className || null, it.label);
    b.type = 'button'; b.setAttribute('role', 'menuitem');
    if (it.title) b.title = it.title;
    if (it.disabled) b.disabled = true;
    b.onclick = () => { closeGalleryCardMenu(false); if (it.action) it.action(); };
    menu.appendChild(b);
  });
  document.body.appendChild(menu);
  const x = Math.min(ev.clientX || 8, window.innerWidth - menu.offsetWidth - 8);
  const y = Math.min(ev.clientY || 8, window.innerHeight - menu.offsetHeight - 8);
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';
  const btns = () => [...menu.querySelectorAll('button:not(:disabled)')];
  const first = btns()[0]; if (first) first.focus();
  menu.addEventListener('keydown', e => {
    const list = btns(); const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeGalleryCardMenu(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (list[i + 1] || list[0]).focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (list[i - 1] || list[list.length - 1]).focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1].focus(); }
    else if (e.key === 'Tab') closeGalleryCardMenu(false);
  });
  setTimeout(() => document.addEventListener('click', closeGalleryCardMenu), 0);
  return false;
}
function attachGalleryCardMenu(card, label, itemsFactory) {
  card.tabIndex = 0;
  card.setAttribute('aria-label', label + '. Ações: botão direito, Shift+F10 ou botão de ações.');
  const btn = el('button', 'img-card-menu-btn', '⋯');
  btn.type = 'button';
  btn.title = 'Ações';
  btn.setAttribute('aria-label', 'Ações de ' + label);
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.onclick = e => {
    const r = btn.getBoundingClientRect();
    showGalleryCardMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom },
      itemsFactory(), btn);
    e.stopPropagation();
  };
  card.appendChild(btn);
  card.addEventListener('contextmenu', e => showGalleryCardMenu(e, itemsFactory(), btn));
  card.addEventListener('keydown', e => {
    if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
      const r = card.getBoundingClientRect();
      showGalleryCardMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left + 8, clientY: r.top + 8 },
        itemsFactory(), btn);
    }
  });
  return btn;
}
async function copyGalleryText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e2) {}
    ta.remove();
  }
  setStatus(okMsg);
}
function galleryFmtSize(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}


// ----- conteudo adulto: marcacao manual + borrar previas (opt-in) -----
// Sem detector nesta etapa: so o usuario marca/desmarca (menu de contexto
// da Galeria e da arvore). Opt-in desligado por padrao; desligado, nada
// borra e as marcacoes continuam guardadas/editaveis. Revelar e
// temporario por item nesta sessao e nunca desmarca.
const BT_ADULT_BLUR_KEY = 'bt_adult_blur';
const btAdultRevealed = new Set();
function btAdultBlurEnabled() {
  try { return localStorage.getItem(BT_ADULT_BLUR_KEY) === '1'; } catch (e) { return false; }
}
function btSetAdultBlur(on) {
  try { localStorage.setItem(BT_ADULT_BLUR_KEY, on ? '1' : '0'); } catch (e) {}
  const cb = document.getElementById('cfg-adult-blur');
  if (cb) cb.checked = !!on;
  document.querySelectorAll('#image-gallery .img-card').forEach(btRefreshAdultCard);
  if (window.projHideHoverPreview) window.projHideHoverPreview();
  setStatus(on ? 'Prévias de imagens marcadas como conteúdo adulto serão borradas.'
               : 'Borrar prévias de conteúdo adulto desligado (marcações guardadas).');
}
window.btAdultBlurEnabled = btAdultBlurEnabled;
window.btSetAdultBlur = btSetAdultBlur;
async function btSetAdultMark(path, fileName, adult) {
  const r = await fetch('/api/image/adult-mark', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: path || '', file_name: fileName || '', adult: !!adult }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}
window.btSetAdultMark = btSetAdultMark;
function btAdultCardKey(card) {
  return card.dataset.path || card.dataset.file || card.dataset.name || '';
}
function btRefreshAdultCard(card) {
  if (!card || !card.dataset) return;
  const img = card.querySelector(':scope > img');
  const btn = card.querySelector(':scope > .bt-adult-reveal');
  if (!img || !btn) return;
  const marked = card.dataset.adult === '1';
  const revealed = btAdultRevealed.has(btAdultCardKey(card));
  const blurred = marked && btAdultBlurEnabled() && !revealed;
  img.classList.toggle('bt-adult-blurred', blurred);
  card.classList.toggle('bt-adult-card-blurred', blurred);
  btn.style.display = (marked && btAdultBlurEnabled()) ? '' : 'none';
  btn.classList.toggle('bt-adult-reveal-on', revealed && marked && btAdultBlurEnabled());
  btn.textContent = blurred ? 'Conteúdo adulto — clique para revelar' : 'Ocultar prévia';
  btn.setAttribute('aria-pressed', revealed ? 'true' : 'false');
  btn.setAttribute('aria-label', blurred
    ? 'Conteúdo adulto. Revelar prévia temporariamente, sem desmarcar'
    : 'Ocultar prévia de conteúdo adulto novamente');
  if (blurred) {
    if (img.dataset.btAlt == null) img.dataset.btAlt = img.alt || '';
    img.alt = 'Imagem marcada como conteúdo adulto (prévia borrada)';
    img.title = 'Conteúdo adulto — use o selo para revelar ou o menu para abrir';
  } else if (img.dataset.btAlt != null) {
    img.alt = img.dataset.btAlt;
    img.title = card.dataset.source === 'project'
      ? 'Clique para abrir no Editor de Imagens' : 'Clique para abrir';
  }
}
window.btRefreshAdultCard = btRefreshAdultCard;
function btAttachAdultCard(card, adult) {
  card.dataset.adult = adult ? '1' : '0';
  const btn = el('button', 'bt-adult-reveal', 'Conteúdo adulto — clique para revelar');
  btn.type = 'button';
  btn.setAttribute('aria-pressed', 'false');
  btn.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    const key = btAdultCardKey(card);
    if (btAdultRevealed.has(key)) btAdultRevealed.delete(key);
    else btAdultRevealed.add(key);
    btRefreshAdultCard(card);
  };
  card.appendChild(btn);
  btRefreshAdultCard(card);
  return btn;
}
function btAdultMenuItem(card, path, fileName) {
  const marked = card.dataset.adult === '1';
  return {
    label: marked ? 'Desmarcar conteúdo adulto (seguro)' : 'Marcar como conteúdo adulto',
    title: 'Marcação manual guardada no Studio; o arquivo original não muda',
    action: async () => {
      try {
        const d = await btSetAdultMark(path, fileName, !marked);
        card.dataset.adult = d.adult_content ? '1' : '0';
        if (d.adult_content) btAdultRevealed.delete(btAdultCardKey(card));
        btRefreshAdultCard(card);
        setStatus(d.adult_content ? 'Marcada como conteúdo adulto.'
                                  : 'Desmarcada: tratada como segura.');
      } catch (e) { alert('Não deu para marcar: ' + e.message); }
    },
  };
}


// ----- visualizador lightbox/blackbox da Galeria -----
// Navega a lista filtrada atual (fonte/filtro/busca/organizar/pasta-obra)
// ou, se o item aberto esta na selecao multipla, so os selecionados na
// ordem da grade. Para nas pontas (sem loop), botoes desabilitados.
window.btLbPickScope = function (visibleIds, selectedIds, currentId) {
  const sel = visibleIds.filter(id => selectedIds.includes(id));
  if (sel.length > 1 && sel.includes(currentId)) return { ids: sel, scope: 'selected' };
  return { ids: visibleIds.slice(), scope: 'filtered' };
};
window.btLbNextIndex = function (index, delta, total) {
  if (!total) return -1;
  return Math.min(total - 1, Math.max(0, index + delta));
};
let _lbLastSelected = null;
function galleryVisibleCards() {
  return [...document.querySelectorAll('#image-gallery > .img-card')]
    .filter(c => c.style.display !== 'none' && c._btLb);
}
function gallerySelectedCards() {
  return galleryVisibleCards().filter(c => c.classList.contains('bt-card-selected'));
}
function updateGallerySelectionUi() {
  const n = document.querySelectorAll('#image-gallery > .img-card.bt-card-selected').length;
  const btn = document.getElementById('gallery-view-selected');
  if (btn) {
    btn.disabled = !n;
    btn.textContent = n ? ('⛶ Visualizar selecionados (' + n + ')') : '⛶ Visualizar selecionados';
  }
  const clear = document.getElementById('gallery-clear-selection');
  if (clear) clear.disabled = !n;
}
window.clearGallerySelection = function () {
  document.querySelectorAll('#image-gallery > .img-card.bt-card-selected').forEach(c => {
    c.classList.remove('bt-card-selected'); c.setAttribute('aria-selected', 'false');
    const cb = c.querySelector(':scope > .bt-card-select'); if (cb) cb.checked = false;
  });
  _lbLastSelected = null; updateGallerySelectionUi();
};
function setCardSelected(card, on) {
  card.classList.toggle('bt-card-selected', !!on);
  card.setAttribute('aria-selected', on ? 'true' : 'false');
  const cb = card.querySelector(':scope > .bt-card-select');
  if (cb) cb.checked = !!on;
  updateGallerySelectionUi();
}
function attachGallerySelection(card) {
  card.setAttribute('aria-selected', 'false');
  const cb = el('input', 'bt-card-select');
  cb.type = 'checkbox'; cb.title = 'Selecionar para visualizar em sequência (Ctrl+clique; Shift+clique = intervalo)';
  cb.setAttribute('aria-label', 'Selecionar ' + (card.dataset.name || 'imagem'));
  cb.onclick = e => { e.stopPropagation(); setCardSelected(card, cb.checked); _lbLastSelected = card; };
  card.appendChild(cb);
  const view = el('button', 'img-card-view-btn', '⛶');
  view.type = 'button'; view.title = 'Visualizar em tela cheia (Enter ou duplo clique)';
  view.setAttribute('aria-label', 'Visualizar ' + (card.dataset.name || 'imagem') + ' em tela cheia');
  view.onclick = e => { e.stopPropagation(); openGalleryLightbox(card); };
  card.appendChild(view);
  card.addEventListener('click', e => {
    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    if (e.target.closest('button,input,.bt-adult-reveal')) return;
    e.preventDefault(); e.stopPropagation();
    if (e.shiftKey && _lbLastSelected && _lbLastSelected.isConnected) {
      const cards = galleryVisibleCards();
      const a = cards.indexOf(_lbLastSelected), b = cards.indexOf(card);
      if (a >= 0 && b >= 0) {
        cards.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(c => setCardSelected(c, true));
        return;
      }
    }
    setCardSelected(card, !card.classList.contains('bt-card-selected'));
    _lbLastSelected = card;
  }, true);
  card.addEventListener('dblclick', e => {
    if (e.target.closest('button,input,.bt-adult-reveal')) return;
    e.preventDefault(); openGalleryLightbox(card);
  });
  card.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target === card) { e.preventDefault(); openGalleryLightbox(card); }
    else if (e.key === ' ' && e.target === card) {
      e.preventDefault();
      setCardSelected(card, !card.classList.contains('bt-card-selected'));
      _lbLastSelected = card;
    }
  });
}
function galleryScopeLabel(scope) {
  if (scope === 'selected') return 'Selecionados';
  const f = galleryProjectFilter || {};
  const story = document.getElementById('gallery-story');
  const q = (document.getElementById('gallery-search')?.value || '').trim();
  const bits = [];
  if (f.folder) bits.push('Pasta ' + f.folder);
  else if (f.work_id) bits.push('Obra selecionada');
  else if (f.universe_id) bits.push('Universo selecionado');
  else if (story && story.value) bits.push(story.options[story.selectedIndex]?.textContent || 'História');
  if (q) bits.push('busca “' + q + '”');
  return bits.length ? bits.join(' · ') : 'Galeria (lista atual)';
}
const _lb = { open: false, cards: [], index: 0, scope: 'filtered', token: 0,
  scale: 1, tx: 0, ty: 0, rot: 0, bg: 'checker', returnFocus: null, cache: new Map() };
function lbEl(tag, cls, text) { const e = el(tag, cls, text); return e; }
function buildLightboxDom() {
  if (document.getElementById('gallery-lightbox')) return;
  const root = lbEl('div', 'bt-lightbox bt-modal-overlay');
  root.id = 'gallery-lightbox'; root.style.display = 'none';
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Visualizador de imagens da Galeria');
  root.innerHTML =
    '<div class="bt-lb-top">' +
      '<div class="bt-lb-title"><strong id="bt-lb-name"></strong>' +
      '<span id="bt-lb-pos" aria-live="polite"></span></div>' +
      '<div class="bt-lb-actions">' +
        '<button type="button" data-lb="bg" title="Fundo: xadrez/preto/branco">◐ Fundo</button>' +
        '<button type="button" data-lb="rotate" title="Girar vista 90°">⟳</button>' +
        '<button type="button" data-lb="fit" title="Ajustar à tela">⛶ Ajustar</button>' +
        '<button type="button" data-lb="close" title="Fechar (Esc)" aria-label="Fechar visualizador">✕</button>' +
      '</div></div>' +
    '<div class="bt-lb-stage" id="bt-lb-stage">' +
      '<button type="button" class="bt-lb-nav bt-lb-prev" data-lb="prev" aria-label="Anterior">‹</button>' +
      '<div class="bt-lb-media" id="bt-lb-media"></div>' +
      '<div class="bt-lb-msg" id="bt-lb-msg" style="display:none"></div>' +
      '<button type="button" class="bt-lb-nav bt-lb-next" data-lb="next" aria-label="Próxima">›</button>' +
    '</div>' +
    '<div class="bt-lb-bottom">' +
      '<div class="bt-lb-bar">' +
        '<button type="button" data-lb="editor">✏️ Abrir no editor</button>' +
        '<button type="button" data-lb="reference">Usar como referência</button>' +
        '<button type="button" data-lb="download">⬇ Baixar</button>' +
        '<button type="button" data-lb="reveal">🗂 Revelar</button>' +
        '<button type="button" data-lb="adult"></button>' +
        '<button type="button" data-lb="delete" class="danger">🗑 Excluir</button>' +
        '<button type="button" data-lb="info" aria-expanded="false">ℹ Detalhes</button>' +
      '</div>' +
      '<div class="bt-lb-info" id="bt-lb-info" style="display:none"></div>' +
    '</div>';
  document.body.appendChild(root);
  root.querySelectorAll('[data-lb]').forEach(b => {
    b.addEventListener('click', () => lbAction(b.dataset.lb));
  });
  root.addEventListener('keydown', lbKeydown);
  const stage = root.querySelector('#bt-lb-stage');
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    lbZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
  }, { passive: false });
  stage.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    if (_lb.scale > 1.01) lbFit(); else lbZoom(2, e.clientX, e.clientY);
  });
  const pointers = new Map(); let pinch0 = 0, scale0 = 1, lastTap = 0, swipeX = null;
  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const p = [...pointers.values()];
      pinch0 = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); scale0 = _lb.scale; swipeX = null;
    } else if (pointers.size === 1) {
      swipeX = e.clientX;
      const now = Date.now();
      if (now - lastTap < 320 && e.pointerType === 'touch') {
        if (_lb.scale > 1.01) lbFit(); else lbZoom(2, e.clientX, e.clientY);
        lastTap = 0;
      } else lastTap = now;
    }
  });
  stage.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch0 > 0) {
      const p = [...pointers.values()];
      const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      _lb.scale = Math.min(12, Math.max(0.2, scale0 * d / pinch0));
      lbApplyTransform();
    } else if (pointers.size === 1 && _lb.scale > 1.01) {
      _lb.tx += e.clientX - prev.x; _lb.ty += e.clientY - prev.y;
      lbApplyTransform();
    }
  });
  const endPointer = e => {
    const wasSwipe = pointers.size === 1 && swipeX != null && _lb.scale <= 1.01;
    pointers.delete(e.pointerId);
    if (wasSwipe && Math.abs(e.clientX - swipeX) > 56) {
      lbGo(e.clientX < swipeX ? 1 : -1);
    }
    if (!pointers.size) { pinch0 = 0; swipeX = null; }
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
}
function lbApplyTransform() {
  const media = document.getElementById('bt-lb-media');
  if (media) media.style.transform =
    'translate(' + _lb.tx + 'px,' + _lb.ty + 'px) scale(' + _lb.scale + ') rotate(' + _lb.rot + 'deg)';
}
function lbFit() { _lb.scale = 1; _lb.tx = 0; _lb.ty = 0; _lb.rot = 0; lbApplyTransform(); }
function lbZoom(factor, cx, cy) {
  const stage = document.getElementById('bt-lb-stage');
  const r = stage.getBoundingClientRect();
  const px = (cx == null ? r.left + r.width / 2 : cx) - (r.left + r.width / 2);
  const py = (cy == null ? r.top + r.height / 2 : cy) - (r.top + r.height / 2);
  const next = Math.min(12, Math.max(0.2, _lb.scale * factor));
  const k = next / _lb.scale;
  _lb.tx = px - (px - _lb.tx) * k; _lb.ty = py - (py - _lb.ty) * k;
  _lb.scale = next; lbApplyTransform();
}
function lbCurrent() { return _lb.cards[_lb.index] || null; }
async function lbLoad(card) {
  const item = card._btLb;
  if (_lb.cache.has(card)) return _lb.cache.get(card);
  const p = Promise.resolve().then(() => item.load());
  _lb.cache.set(card, p);
  try { return await p; } catch (e) { _lb.cache.delete(card); throw e; }
}
function lbPreload() {
  [_lb.index - 1, _lb.index + 1].forEach(i => {
    const c = _lb.cards[i];
    if (c) lbLoad(c).catch(() => {});
  });
}
async function lbRender() {
  const card = lbCurrent(); if (!card) { closeGalleryLightbox(); return; }
  const item = card._btLb, token = ++_lb.token;
  lbFit();
  const root = document.getElementById('gallery-lightbox');
  root.querySelector('#bt-lb-name').textContent = item.name || 'Imagem';
  root.querySelector('#bt-lb-pos').textContent =
    galleryScopeLabel(_lb.scope) + ' · ' + (_lb.index + 1) + ' de ' + _lb.cards.length;
  root.querySelector('[data-lb="prev"]').disabled = _lb.index <= 0;
  root.querySelector('[data-lb="next"]').disabled = _lb.index >= _lb.cards.length - 1;
  const adultBtn = root.querySelector('[data-lb="adult"]');
  adultBtn.textContent = card.dataset.adult === '1'
    ? 'Desmarcar conteúdo adulto (seguro)' : 'Marcar como conteúdo adulto';
  root.querySelector('[data-lb="reveal"]').disabled = !item.reveal;
  root.querySelector('[data-lb="reference"]').disabled = !item.reference;
  root.querySelector('[data-lb="editor"]').disabled = !item.openEditor;
  const info = root.querySelector('#bt-lb-info');
  info.textContent = [item.meta, item.path ? 'Caminho: ' + item.path : '',
    item.prompt ? 'Descrição/prompt: ' + item.prompt : ''].filter(Boolean).join('\n');
  const media = root.querySelector('#bt-lb-media');
  const msg = root.querySelector('#bt-lb-msg');
  media.innerHTML = ''; msg.style.display = 'none';
  media.className = 'bt-lb-media bt-lb-bg-' + _lb.bg;
  const marked = card.dataset.adult === '1';
  const blurred = marked && btAdultBlurEnabled() && !btAdultRevealed.has(btAdultCardKey(card));
  try {
    const src = await lbLoad(card);
    if (token !== _lb.token || !_lb.open) return;
    if (!src) throw new Error('Sem prévia para este formato.');
    let node;
    if (/\.(mp4|webm|mov)(\?|$)/i.test(src) || /\.(mp4|webm|mov)$/i.test(item.name || '')) {
      node = lbEl('video', 'bt-lb-img'); node.src = src; node.controls = true;
      node.playsInline = true; node.autoplay = true; node.loop = true;
    } else if (/\.pdf$/i.test(item.name || '')) {
      msg.textContent = 'PDF: prévia da primeira página indisponível aqui — use Abrir no editor/Baixar.';
      msg.style.display = '';
      node = lbEl('img', 'bt-lb-img'); node.src = src; node.alt = item.name || '';
    } else {
      node = lbEl('img', 'bt-lb-img'); node.src = src;
      node.alt = blurred ? 'Imagem marcada como conteúdo adulto (prévia borrada)' : (item.prompt || item.name || '');
      node.draggable = false;
      node.onerror = () => {
        if (token !== _lb.token) return;
        media.innerHTML = '';
        msg.textContent = 'Não deu para carregar a prévia deste arquivo. Navegue ou use Abrir no editor/Baixar.';
        msg.style.display = '';
      };
    }
    if (blurred) node.classList.add('bt-adult-blurred');
    media.appendChild(node);
    if (blurred) {
      const reveal = lbEl('button', 'bt-lb-adult-reveal', 'Conteúdo adulto — clique para revelar');
      reveal.type = 'button';
      reveal.onclick = () => {
        btAdultRevealed.add(btAdultCardKey(card));
        btRefreshAdultCard(card); lbRender();
      };
      media.appendChild(reveal);
    }
    lbPreload();
  } catch (e) {
    if (token !== _lb.token || !_lb.open) return;
    msg.textContent = 'Erro ao carregar: ' + e.message + ' — navegue ou use Abrir no editor/Baixar.';
    msg.style.display = '';
  }
}
function lbGo(delta) {
  const next = window.btLbNextIndex(_lb.index, delta, _lb.cards.length);
  if (next === _lb.index) return;
  _lb.index = next; lbRender();
}
function lbKeydown(e) {
  const root = document.getElementById('gallery-lightbox');
  if (e.key === 'Escape') { e.preventDefault(); closeGalleryLightbox(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); lbGo(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); lbGo(-1); }
  else if (e.key === 'Home') { e.preventDefault(); _lb.index = 0; lbRender(); }
  else if (e.key === 'End') { e.preventDefault(); _lb.index = _lb.cards.length - 1; lbRender(); }
  else if (e.key === '+' || e.key === '=') lbZoom(1.2);
  else if (e.key === '-') lbZoom(1 / 1.2);
  else if (e.key === '0') lbFit();
  else if (e.key === 'Tab') {
    const focusables = [...root.querySelectorAll('button:not(:disabled),video[controls]')];
    if (!focusables.length) return;
    const i = focusables.indexOf(document.activeElement);
    e.preventDefault();
    const next = e.shiftKey
      ? focusables[(i <= 0 ? focusables.length : i) - 1]
      : focusables[(i + 1) % focusables.length];
    next.focus();
  }
}
async function lbAction(action) {
  const card = lbCurrent(); if (!card && action !== 'close') return;
  const item = card ? card._btLb : null;
  try {
    if (action === 'close') closeGalleryLightbox();
    else if (action === 'prev') lbGo(-1);
    else if (action === 'next') lbGo(1);
    else if (action === 'fit') lbFit();
    else if (action === 'rotate') { _lb.rot = (_lb.rot + 90) % 360; lbApplyTransform(); }
    else if (action === 'bg') {
      _lb.bg = _lb.bg === 'checker' ? 'black' : _lb.bg === 'black' ? 'white' : 'checker';
      document.getElementById('bt-lb-media').className = 'bt-lb-media bt-lb-bg-' + _lb.bg;
    } else if (action === 'info') {
      const info = document.getElementById('bt-lb-info');
      const open = info.style.display === 'none';
      info.style.display = open ? '' : 'none';
      document.querySelector('[data-lb="info"]').setAttribute('aria-expanded', open ? 'true' : 'false');
    } else if (action === 'editor' && item.openEditor) { closeGalleryLightbox(); item.openEditor(); }
    else if (action === 'reference' && item.reference) { await item.reference(); setStatus('Imagem definida como referência.'); }
    else if (action === 'download' && item.download) item.download();
    else if (action === 'reveal' && item.reveal) await item.reveal();
    else if (action === 'adult') {
      const marked = card.dataset.adult === '1';
      const d = await btSetAdultMark(item.adultPath || '', item.adultFile || '', !marked);
      card.dataset.adult = d.adult_content ? '1' : '0';
      if (d.adult_content) btAdultRevealed.delete(btAdultCardKey(card));
      btRefreshAdultCard(card); lbRender();
    } else if (action === 'delete' && item.delete) {
      const ok = await item.delete();
      if (ok === false) return;
      _lb.cache.delete(card);
      _lb.cards = _lb.cards.filter(c => c !== card);
      updateGallerySelectionUi();
      if (!_lb.cards.length) { closeGalleryLightbox(); return; }
      _lb.index = Math.min(_lb.index, _lb.cards.length - 1);
      lbRender();
    }
  } catch (e) { alert(e.message); }
}
function openGalleryLightbox(card) {
  if (!card || !card._btLb) return;
  buildLightboxDom();
  const visible = galleryVisibleCards();
  const picked = window.btLbPickScope(
    visible.map(c => c), gallerySelectedCards(), card);
  _lb.cards = picked.ids; _lb.scope = picked.scope;
  _lb.index = Math.max(0, _lb.cards.indexOf(card));
  _lb.open = true; _lb.returnFocus = card;
  const root = document.getElementById('gallery-lightbox');
  root.style.display = 'flex';
  document.body.classList.add('bt-modal-open');
  lbRender();
  const close = root.querySelector('[data-lb="close"]');
  if (close) close.focus();
}
window.openGalleryLightbox = openGalleryLightbox;
window.openGalleryLightboxSelected = function () {
  const sel = gallerySelectedCards();
  if (sel.length) openGalleryLightbox(sel[0]);
};
function closeGalleryLightbox() {
  const root = document.getElementById('gallery-lightbox');
  if (root) root.style.display = 'none';
  _lb.open = false; _lb.token++;
  document.body.classList.remove('bt-modal-open');
  if (_lb.returnFocus && _lb.returnFocus.isConnected) _lb.returnFocus.focus();
}
window.closeGalleryLightbox = closeGalleryLightbox;

function buildImageCard(data, prompt) {
  const effectivePrompt = prompt !== undefined ? prompt : (data.prompt || '');
  const src = data.data_url || data.url;
  const card = el('div', 'img-card');
  if (data.file_name) card.dataset.file = data.file_name;
  card.dataset.name = data.file_name || data.label || '';
  card.dataset.ext = ((data.file_name || '').match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
  card.dataset.search = [data.file_name, data.label, effectivePrompt, data.model,
    data.universe_name, data.work_title].filter(Boolean).join(' ');
  if (data.url) card.dataset.url = data.url;
  const img = el('img');
  img.src = src;
  img.loading = 'lazy';
  img.alt = effectivePrompt || 'Arte gerada';
  img.title = 'Clique para abrir';
  img.style.cursor = 'zoom-in';
  card.appendChild(img);

  const footer = el('div', 'img-card-footer');
  footer.appendChild(el('strong', null, data.model + (data.width ? ` (${data.width}x${data.height})` : '')));
  img.addEventListener('load', () => {
    if (!data.width) footer.firstChild.textContent = data.model + ` (${img.naturalWidth}x${img.naturalHeight})`;
  });
  if (galleryAdmin) footer.appendChild(el('span', 'ref-name', '👤 ' + (data.owner ? (data.owner === galleryMe ? 'você' : data.owner) : 'sem dono (imagem antiga)')));
  const storyBadge = el('span', 'ref-name', '');
  const updateStoryBadge = d => {
    card.dataset.universeId = d.universe_id || '';
    card.dataset.workId = d.work_id || '';
    const txt = [d.universe_name, d.work_title].filter(Boolean).join(' · ');
    storyBadge.textContent = txt ? ('📚 ' + txt) : '';
    storyBadge.style.display = txt ? '' : 'none';
  };
  updateStoryBadge(data);
  footer.appendChild(storyBadge);
  if (data.has_btpic) {
    const bt = el('span', 'ref-name', '🗂 .btpic (camadas)');
    bt.style.color = 'var(--accent)';
    footer.appendChild(bt);
  }

  const openIt = async () => {
    try {
      await imageAction('open', data.file_name);
      setStatus('Imagem aberta no visualizador do Windows.');
    } catch (e) {
      if (data.url) window.open(data.url, '_blank', 'noopener');
      else setStatus('Não deu para abrir: ' + e.message);
    }
  };
  img.onclick = openIt;
  const shareIt = async () => {
    try { await shareImage(data, img, effectivePrompt); }
    catch (e) { setStatus('Falha ao compartilhar: ' + e.message); }
  };
  const deleteIt = async () => {
    if (!confirm('Excluir esta imagem do computador?\n\n' + data.saved_path)) return false;
    try {
      await imageAction('delete', data.file_name);
      card.remove(); setStatus('Imagem excluída.'); updateGallerySelectionUi();
      return true;
    } catch (e) {
      if (/não encontrada/i.test(e.message)) { card.remove(); setStatus('A imagem já não existia; removida da galeria.'); updateGallerySelectionUi(); return true; }
      alert('Não deu para excluir: ' + e.message); return false;
    }
  };
  const animateAi = async () => {
    const action = prompt_('Qual ação animar? (ex.: walking, idle, attack, jump)', 'walking');
    if (!action) return;
    const signal = beginTask('img');
    setStatus('Animando com a PixelLab (pode levar alguns minutos)...');
    try {
      const d = await requestImages({ provider: 'pixellab', mode: 'animar', prompt: action, reference_name: data.file_name,
                                      transparent: true, frames: 8 }, signal);
      (d.images || [d]).slice().reverse().forEach(im => prependGalleryCard(im, action));
      setStatus((d.images || [d]).length + ' quadro(s) da animação salvos.');
    } catch (e) {
      if (!isAbort(e)) { alert('Não deu para animar: ' + e.message); setStatus('Falha ao animar'); }
    } finally { endTask('img', signal); }
  };
  const animateLocal = () => {
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (typeof switchTab === 'function') switchTab('editors', edBtn);
    if (typeof switchEditorTab === 'function') switchEditorTab('video');
    setTimeout(() => { if (window.vidOpenImageUrl) window.vidOpenImageUrl(src, data.label || data.file_name || 'imagem'); }, 80);
  };
  const noPrompt = !data.prompt;
  const noFile = !data.file_name;
  const noPng = !/\.png$/i.test(data.file_name || '');
  card._btLb = {
    name: data.file_name || data.label || data.model || 'Imagem',
    path: data.saved_path || '', prompt: effectivePrompt,
    meta: [data.model, (data.width && data.height) ? data.width + '×' + data.height : '',
      storyBadge.textContent.replace(/^📚 /, '')].filter(Boolean).join(' · '),
    adultPath: data.saved_path || '', adultFile: data.file_name || '',
    load: async () => src,
    openEditor: () => { if (window.openInEditor) openInEditor(src, data.file_name); },
    reference: () => setRef(src, data.file_name, data.file_name),
    download: () => { const a = document.createElement('a'); a.href = src; a.download = data.file_name || 'imagem.jpg'; a.click(); },
    reveal: null,
    delete: deleteIt,
  };
  attachGalleryCardMenu(card, data.model || data.file_name || 'imagem gerada', () => [
    { label: '⛶ Visualizar', action: () => openGalleryLightbox(card) },
    { label: 'Reutilizar prompt', className: 'ai-only', disabled: noPrompt,
      title: noPrompt ? 'Sem prompt registrado para esta imagem' : 'Volta o prompt e as configurações para a caixa de geração',
      action: () => reusePrompt(data) },
    { label: 'Corrigir', className: 'ai-only', disabled: noPrompt,
      title: noPrompt ? 'Sem prompt registrado para esta imagem' : 'Diga o que saiu errado: o auxiliar olha a imagem e escreve um prompt corrigido',
      action: () => fixImagePrompt(data) },
    { label: 'Abrir', disabled: noFile, action: openIt },
    { label: data.has_btpic ? '✏️ Editar (camadas)' : '✏️ Editar',
      title: data.has_btpic ? 'Reabre o projeto .btpic com todas as camadas' : 'Abre no Editor de Imagens & Pixel Art',
      action: () => { if (window.openInEditor) openInEditor(src, data.file_name); } },
    { label: '🎬 Animar local', title: 'Editor de Animação / Vídeo (2D), sem IA', action: animateLocal },
    { label: '🏷 História', disabled: noFile, title: 'Vincular a Universo / História',
      action: () => { if (window.loreTagGalleryImage) loreTagGalleryImage(data, updateStoryBadge); } },
    { label: 'Compartilhar', action: shareIt },
    { label: 'Usar como referência', className: 'ai-only',
      action: () => setRef(src, data.file_name, data.file_name) },
    { label: 'Animar com IA', className: 'ai-only', disabled: noFile,
      title: 'PixelLab (precisa de chave da PixelLab)', action: animateAi },
    { label: '🎮 Godot', disabled: noPng, title: noPng ? 'Só imagens PNG da galeria' : 'Exporta spritesheet/tileset para o Godot 4',
      action: () => openGodot(data) },
    'sep',
    { label: '⬇ Baixar', action: () => { const a = document.createElement('a'); a.href = src; a.download = data.file_name || 'imagem.jpg'; a.click(); } },
    { label: '📋 Copiar caminho', disabled: !data.saved_path,
      action: () => copyGalleryText(data.saved_path, 'Caminho copiado.') },
    { label: 'ℹ Propriedades', action: () => alert([
        'Nome: ' + (data.file_name || '—'),
        'Modelo: ' + (data.model || '—'),
        'Dimensões: ' + ((data.width && data.height) ? data.width + 'x' + data.height : (img.naturalWidth + 'x' + img.naturalHeight)),
        data.owner ? 'Dono: ' + data.owner : '',
        storyBadge.textContent ? 'História: ' + storyBadge.textContent.replace(/^📚 /, '') : '',
        data.prompt ? 'Prompt: ' + data.prompt : 'Sem prompt registrado.',
        'Caminho: ' + (data.saved_path || '—'),
      ].filter(Boolean).join('\n')) },
    btAdultMenuItem(card, data.saved_path || '', data.file_name || ''),
    { label: '🗑 Excluir', className: 'danger', disabled: noFile, action: deleteIt },
  ]);
  btAttachAdultCard(card, !!data.adult_content);
  attachGallerySelection(card);
  card.appendChild(footer);
  return card;
}

function prependGalleryCard(im, prompt) {
  const gal = document.getElementById('image-gallery');
  if (!gal) return;
  if (im.file_name) {
    gal.querySelectorAll('.img-card').forEach(c => { if (c.dataset.file === im.file_name) c.remove(); });
  }
  gal.prepend(buildImageCard(im, prompt));
}


// ----- imagens dos projetos/obras na Galeria -----
let galleryProjectFilter = { universe_id: '', work_id: '', folder: '' };
const _projThumbObs = ('IntersectionObserver' in window) ? new IntersectionObserver(es => {
  es.forEach(async e => {
    if (!e.isIntersecting) return;
    _projThumbObs.unobserve(e.target);
    try {
      const d = await fetch('/api/project/thumb?w=320&h=240&path=' + encodeURIComponent(e.target.dataset.path)).then(r => r.json());
      if (d.ok && d.kind === 'image' && d.data_url) e.target.src = d.data_url;
    } catch (err) {}
  });
}, { rootMargin: '200px' }) : null;

async function fetchProjectImageData(im) {
  const d = await fetch('/api/project/open-file', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: im.path }),
  }).then(r => r.json());
  if (!d.ok) throw new Error(d.message || 'Falha ao ler a imagem do projeto');
  if (d.kind === 'btpic') {
    const bw = Math.max(1, Number(d.btpic.w) || 256), bh = Math.max(1, Number(d.btpic.h) || 256);
    d.data_url = await composeBtpicPreview(d.btpic, bw, bh);
    d.width = bw; d.height = bh;
  }
  return d;
}
async function importProjectImageToGallery(im) {
  const d = await fetchProjectImageData(im);
  if (!d.data_url) throw new Error('Não deu para montar a imagem para importar.');
  const stem = (im.name || 'imagem').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w-]/g, '_') || 'imagem';
  const ext = /^data:image\/jpeg/i.test(d.data_url) ? 'jpg' : (/^data:image\/webp/i.test(d.data_url) ? 'webp' : 'png');
  const r = await fetch('/api/image/upload', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      label: stem, file_name: stem + '.' + ext, overwrite: false,
      data_url: d.data_url,
      btpic: d.kind === 'btpic' ? JSON.stringify(d.btpic) : null,
      prompt: im.prompt || 'Importada do projeto ' + [im.universe_name, im.work_title].filter(Boolean).join(' · '),
      provider: im.provider || '', settings: im.settings || {},
      universe_id: im.universe_id || '', universe_name: im.universe_name || '',
      work_id: im.work_id || '', work_title: im.work_title || '',
    }),
  });
  const saved = await r.json().catch(() => ({}));
  if (!r.ok || !saved.ok) throw new Error(saved.message || saved.error || ('HTTP ' + r.status));
  prependGalleryCard(saved, saved.prompt || im.prompt || '');
  setStatus('📥 Importada para a galeria: ' + (saved.file_name || im.name));
  return saved;
}
async function projectFileAction(im, action) {
  const d = await fetch('/api/project/file-action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, universe_id: im.universe_id, path: im.path }),
  }).then(r => r.json());
  if (!d.ok) throw new Error(d.message || 'Falha na ação');
  return d.result;
}
function buildProjectImageCard(im) {
  const card = el('div', 'img-card');
  card.dataset.source = 'project';
  card.dataset.path = im.path;
  card.dataset.universeId = im.universe_id || '';
  card.dataset.workId = im.work_id || '';
  card.dataset.folder = im.folder || '';
  card.dataset.name = im.name || '';
  card.dataset.ext = (im.ext || ((im.name || '').match(/\.[a-z0-9]+$/i) || [''])[0]).toLowerCase();
  card.dataset.search = [im.name, im.path, im.folder, im.prompt,
    im.universe_name, im.work_title].filter(Boolean).join(' ');
  const img = el('img');
  img.loading = 'lazy'; img.alt = im.name || 'Imagem do projeto';
  img.title = 'Clique para abrir no Editor de Imagens';
  img.style.cursor = 'zoom-in'; img.dataset.path = im.path;
  card.appendChild(img);
  if (_projThumbObs) _projThumbObs.observe(img);
  else fetch('/api/project/thumb?w=320&h=240&path=' + encodeURIComponent(im.path)).then(r => r.json())
    .then(d => { if (d.ok && d.data_url) img.src = d.data_url; }).catch(() => {});
  const footer = el('div', 'img-card-footer');
  footer.appendChild(el('strong', null, im.name || ''));
  footer.appendChild(el('span', 'ref-name', '📚 ' + [im.universe_name, im.work_title, im.folder].filter(Boolean).join(' · ')));
  const openIt = () => { if (window.projOpenFile) window.projOpenFile(im.path); };
  img.onclick = openIt;
  const downloadUrl = '/api/project/download?universe_id=' + encodeURIComponent(im.universe_id || '') +
    '&path=' + encodeURIComponent(im.path);
  const meta = { prompt: im.prompt || '', provider: im.provider || '', settings: im.settings || {},
                 negative: im.negative || '', file_name: '', image_data_url: '' };
  const withData = fn => async () => {
    try { await fn(await fetchProjectImageData(im)); }
    catch (e) { alert(e.message); }
  };
  const animateAi = async () => {
    const action = prompt_('Qual ação animar? (ex.: walking, idle, attack, jump)', 'walking');
    if (!action) return;
    const signal = beginTask('img');
    setStatus('Animando com a PixelLab (pode levar alguns minutos)...');
    try {
      const d0 = await fetchProjectImageData(im);
      const d = await requestImages({ provider: 'pixellab', mode: 'animar', prompt: action,
                                      reference_data: d0.data_url, transparent: true, frames: 8 }, signal);
      (d.images || [d]).slice().reverse().forEach(x => prependGalleryCard(x, action));
      setStatus((d.images || [d]).length + ' quadro(s) da animação salvos.');
    } catch (e) {
      if (!isAbort(e)) { alert('Não deu para animar: ' + e.message); setStatus('Falha ao animar'); }
    } finally { endTask('img', signal); }
  };
  const deleteProjectIt = async () => {
    if (!confirm('Excluir “' + im.name + '” do disco do servidor?\n\n' + im.path)) return false;
    try { await projectFileAction(im, 'delete'); card.remove(); setStatus('Arquivo excluído.'); updateGallerySelectionUi(); return true; }
    catch (e) { alert(e.message); return false; }
  };
  card._btLb = {
    name: im.name || 'Imagem do projeto', path: im.path, prompt: im.prompt || '',
    meta: [[im.universe_name, im.work_title, im.folder].filter(Boolean).join(' · '),
      galleryFmtSize(im.size),
      im.mtime ? new Date(im.mtime * 1000).toLocaleString() : ''].filter(Boolean).join(' · '),
    adultPath: im.path, adultFile: '',
    load: async () => {
      try { const d = await fetchProjectImageData(im); if (d.data_url) return d.data_url; }
      catch (e) { /* cai para a previa grande */ }
      const d = await fetch('/api/project/thumb?w=1600&h=1600&path=' +
        encodeURIComponent(im.path)).then(r => r.json());
      if (d.ok && d.data_url) return d.data_url;
      throw new Error(d.message || 'Sem prévia para este formato.');
    },
    openEditor: openIt,
    reference: async () => { const d = await fetchProjectImageData(im); setRef(d.data_url, null, im.name); },
    download: () => { window.location.href = downloadUrl; },
    reveal: async () => { try { await projectFileAction(im, 'reveal'); }
      catch (e) { alert(e.message + '\nPela rede, use Baixar.'); } },
    delete: deleteProjectIt,
  };
  attachGalleryCardMenu(card, im.name || 'imagem do projeto', () => [
    { label: '⛶ Visualizar', action: () => openGalleryLightbox(card) },
    ...(im.prompt ? [
      { label: 'Reutilizar prompt', className: 'ai-only', action: () => reusePrompt(meta) },
      { label: 'Corrigir', className: 'ai-only',
        action: withData(d => fixImagePrompt({ ...meta, image_data_url: d.data_url })) },
    ] : []),
    { label: 'Abrir no editor do Studio', action: openIt },
    { label: (im.ext || '').toLowerCase() === '.btpic' ? '✏️ Editar (camadas)' : '✏️ Editar', action: openIt },
    { label: '🖥 Abrir com editor do sistema',
      action: async () => { try { await projectFileAction(im, 'open_system'); }
        catch (e) { alert(e.message + '\nPela rede, use Baixar.'); } } },
    { label: '🎬 Animar local', action: withData(d => {
        const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
        if (typeof switchTab === 'function') switchTab('editors', edBtn);
        if (typeof switchEditorTab === 'function') switchEditorTab('video');
        setTimeout(() => { if (window.vidOpenImageUrl) window.vidOpenImageUrl(d.data_url, im.name || 'imagem'); }, 80);
      }) },
    { label: '🏷 História', action: () => alert([
        'Universo: ' + (im.universe_name || '—'),
        'Obra: ' + (im.work_title || '—'),
        im.folder ? 'Pasta: ' + im.folder : '',
        'Ao importar para a galeria, esse vínculo vai junto.',
      ].filter(Boolean).join('\n')) },
    { label: 'Compartilhar', action: async () => {
        try { await shareImage({ url: downloadUrl, file_name: im.name }, img, im.prompt || ''); }
        catch (e) { setStatus('Falha ao compartilhar: ' + e.message); }
      } },
    { label: 'Usar como referência', className: 'ai-only',
      action: withData(d => setRef(d.data_url, null, im.name)) },
    { label: 'Animar com IA', className: 'ai-only',
      title: 'PixelLab (precisa de chave da PixelLab)', action: animateAi },
    { label: '🎮 Godot', disabled: !/\.png$/i.test(im.name || ''),
      title: /\.png$/i.test(im.name || '') ? 'Exporta spritesheet/tileset para o Godot 4' : 'Só imagens PNG',
      action: withData(d => openGodot({ data_url: d.data_url, file_name: im.name })) },
    'sep',
    { label: '📥 Importar para a galeria',
      action: async () => { try { await importProjectImageToGallery(im); } catch (e) { alert(e.message); } } },
    { label: '🗂 Revelar no Explorer/gerenciador de arquivos',
      action: async () => { try { await projectFileAction(im, 'reveal'); }
        catch (e) { alert(e.message + '\nPela rede, use Baixar.'); } } },
    { label: '⬇ Baixar', action: () => { window.location.href = downloadUrl; } },
    { label: '📋 Copiar caminho', action: () => copyGalleryText(im.path, 'Caminho copiado.') },
    { label: '📋 Copiar nome', action: () => copyGalleryText(im.name || '', 'Nome copiado.') },
    { label: 'ℹ Propriedades', action: () => alert([
        'Nome: ' + (im.name || '—'),
        'Tipo: ' + ((im.ext || '').replace('.', '').toUpperCase() || 'imagem'),
        'Tamanho: ' + galleryFmtSize(im.size),
        im.mtime ? 'Modificado: ' + new Date(im.mtime * 1000).toLocaleString() : '',
        'Origem: ' + [im.universe_name, im.work_title, im.folder].filter(Boolean).join(' · '),
        im.model ? 'Modelo: ' + im.model : '',
        im.prompt ? 'Prompt: ' + im.prompt : 'Sem prompt/metadados de geração registrados.',
        'Caminho: ' + im.path,
      ].filter(Boolean).join('\n')) },
    btAdultMenuItem(card, im.path, ''),
    { label: '🗑 Excluir arquivo…', className: 'danger', action: deleteProjectIt },
  ]);
  btAttachAdultCard(card, !!im.adult_content);
  attachGallerySelection(card);
  card.appendChild(footer);
  return card;
}

function applyGalleryProjectFilter() {
  const f = galleryProjectFilter;
  document.querySelectorAll('#gallery-project-tree button').forEach(b =>
    b.classList.toggle('active', b.dataset.filter === JSON.stringify(f)));
  applyGalleryFilters();
}

// Filtro unificado da Galeria: historia + pasta de projeto + busca com
// curinga (*.psd etc., mesmo matcher da arvore). Um so lugar decide o
// display, para um filtro nao desfazer o outro.
function applyGalleryFilters() {
  const story = document.getElementById('gallery-story')?.value || '';
  const q = document.getElementById('gallery-search')?.value || '';
  const f = galleryProjectFilter;
  const match = window.btWildcardMatch
    || ((query, texts) => !query || texts.join(' ').toLowerCase()
        .includes(String(query).toLowerCase()));
  document.querySelectorAll('#image-gallery .img-card').forEach(c => {
    let ok = true;
    if (story === '__none__') ok = !(c.dataset.universeId || c.dataset.workId);
    else if (story.startsWith('u:')) ok = c.dataset.universeId === story.slice(2);
    else if (story.startsWith('w:')) ok = c.dataset.workId === story.slice(2);
    if (ok && c.dataset.source === 'project') {
      ok = (!f.universe_id || c.dataset.universeId === f.universe_id)
        && (!f.work_id || c.dataset.workId === f.work_id)
        && (!f.folder || c.dataset.folder === f.folder
            || (c.dataset.folder || '').startsWith(f.folder + '/'));
    }
    if (ok && q.trim()) {
      ok = match(q, [c.dataset.name || c.dataset.file || '',
                     c.dataset.search || '', c.dataset.path || '']);
    }
    c.style.display = ok ? '' : 'none';
  });
}
window.applyGalleryFilters = applyGalleryFilters;

// Organizar galeria: padrao (ordem de chegada) / tipo-extensao agrupado
// (extensao + nome) / nome. Reordena os cartoes no DOM; a ordem padrao
// e restaurada pelo indice gravado na primeira ordenacao.
let gallerySortMode = 'default';
try { gallerySortMode = localStorage.getItem('bt_gallery_sort') || 'default'; } catch (e) {}
function galleryCardName(c) {
  return String(c.dataset.name || c.dataset.file || '').toLowerCase();
}
function applyGallerySort() {
  const gal = document.getElementById('image-gallery');
  if (!gal) return;
  const cards = [...gal.querySelectorAll(':scope > .img-card')];
  cards.forEach((c, i) => {
    if (c.dataset.defaultIndex == null) c.dataset.defaultIndex = String(i);
  });
  const byName = (a, b) => galleryCardName(a).localeCompare(
    galleryCardName(b), 'pt-BR', { sensitivity: 'base', numeric: true });
  if (gallerySortMode === 'type') {
    cards.sort((a, b) => String(a.dataset.ext || '')
      .localeCompare(String(b.dataset.ext || '')) || byName(a, b));
  } else if (gallerySortMode === 'name-asc') cards.sort(byName);
  else if (gallerySortMode === 'name-desc') cards.sort((a, b) => byName(b, a));
  else cards.sort((a, b) => Number(a.dataset.defaultIndex)
    - Number(b.dataset.defaultIndex));
  cards.forEach(c => gal.appendChild(c));
}
function setGallerySort(mode) {
  gallerySortMode = ['type', 'name-asc', 'name-desc'].includes(mode)
    ? mode : 'default';
  try { localStorage.setItem('bt_gallery_sort', gallerySortMode); } catch (e) {}
  applyGallerySort();
}
window.setGallerySort = setGallerySort;
window.btGallerySortCards = (cards, mode) => {
  const byName = (a, b) => String(a.name || '').toLowerCase().localeCompare(
    String(b.name || '').toLowerCase(), 'pt-BR',
    { sensitivity: 'base', numeric: true });
  const arr = cards.slice();
  if (mode === 'type') arr.sort((a, b) => String(a.ext || '')
    .localeCompare(String(b.ext || '')) || byName(a, b));
  else if (mode === 'name-asc') arr.sort(byName);
  else if (mode === 'name-desc') arr.sort((a, b) => byName(b, a));
  return arr;
};
(function initGallerySort() {
  const sel = document.getElementById('gallery-sort');
  if (sel) sel.value = gallerySortMode;
})();

function applyGalleryTreeCollapsed(collapsed) {
  const sb = document.getElementById('gallery-project-sidebar');
  const btn = document.getElementById('gallery-tree-toggle');
  if (!sb) return;
  sb.classList.toggle('collapsed', !!collapsed);
  if (btn) { btn.textContent = collapsed ? '▶' : '◀'; btn.title = collapsed ? 'Expandir pastas' : 'Recolher pastas'; btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true'); }
}
function toggleGalleryProjectTree() {
  const sb = document.getElementById('gallery-project-sidebar');
  const collapsed = !(sb && sb.classList.contains('collapsed'));
  try { localStorage.setItem('bt_gallery_tree_collapsed', collapsed ? '1' : '0'); } catch (e) {}
  applyGalleryTreeCollapsed(collapsed);
}
try { applyGalleryTreeCollapsed(localStorage.getItem('bt_gallery_tree_collapsed') === '1'); } catch (e) {}

const GALLERY_THUMB_SIZES = [32, 64, 128, 256, 320];
let galleryThumbSize = 128;
function applyGalleryThumbSize(size, persist) {
  galleryThumbSize = GALLERY_THUMB_SIZES.includes(size) ? size : 128;
  const gal = document.getElementById('image-gallery');
  if (gal) {
    gal.style.setProperty('--gallery-thumb-size', galleryThumbSize + 'px');
    gal.classList.toggle('thumb-small', galleryThumbSize <= 64);
    gal.classList.toggle('thumb-tiny', galleryThumbSize <= 32);
  }
  const label = document.getElementById('gallery-thumb-size-value');
  if (label) label.textContent = galleryThumbSize + ' × ' + galleryThumbSize;
  const smaller = document.getElementById('gallery-thumb-smaller');
  const larger = document.getElementById('gallery-thumb-larger');
  if (smaller) smaller.disabled = galleryThumbSize === GALLERY_THUMB_SIZES[0];
  if (larger) larger.disabled = galleryThumbSize === GALLERY_THUMB_SIZES[GALLERY_THUMB_SIZES.length - 1];
  if (persist) { try { localStorage.setItem('bt_gallery_thumb_size', String(galleryThumbSize)); } catch (e) {} }
}
function changeGalleryThumbSize(step) {
  const i = GALLERY_THUMB_SIZES.indexOf(galleryThumbSize);
  const next = GALLERY_THUMB_SIZES[Math.min(GALLERY_THUMB_SIZES.length - 1, Math.max(0, i + step))];
  applyGalleryThumbSize(next, true);
}
try { applyGalleryThumbSize(parseInt(localStorage.getItem('bt_gallery_thumb_size'), 10), false); }
catch (e) { applyGalleryThumbSize(128, false); }

const galleryTreeOpen = {}; // chave universo/obra -> aberto? (preserva colapso no rerender)
function renderGalleryProjectTree(universes, images) {
  const nav = document.getElementById('gallery-project-tree');
  if (!nav) return;
  const _st = nav.scrollTop, _sl = nav.scrollLeft;
  const sidebar = document.getElementById('gallery-project-sidebar');
  const _sst = sidebar ? sidebar.scrollTop : 0;
  nav.innerHTML = '';
  const mkBtn = (label, filter) => {
    const b = el('button', null, label);
    b.type = 'button'; b.dataset.filter = JSON.stringify(filter);
    b.onclick = () => { galleryProjectFilter = filter; applyGalleryProjectFilter(); };
    return b;
  };
  nav.appendChild(mkBtn('📚 Todos os projetos', { universe_id: '', work_id: '', folder: '' }));
  const foldersOf = (uid, wid) => [...new Set(images
    .filter(i => i.universe_id === uid && (i.work_id || '') === wid && i.folder)
    .map(i => i.folder))].sort();
  const folderTree = (uid, wid) => {
    const wrap = el('div');
    foldersOf(uid, wid).forEach(folder => {
      const depth = folder.split('/').length - 1;
      const b = mkBtn('📁 ' + folder, { universe_id: uid, work_id: wid, folder });
      b.style.marginLeft = (14 + depth * 14) + 'px';
      wrap.appendChild(b);
    });
    return wrap;
  };
  (universes || []).forEach(u => {
    const du = el('details'); du.open = galleryTreeOpen['u:' + u.id] !== false;
    du.addEventListener('toggle', () => { galleryTreeOpen['u:' + u.id] = du.open; });
    const su = el('summary', null, '📚 ' + u.name); du.appendChild(su);
    du.appendChild(mkBtn('Todas as imagens de ' + u.name, { universe_id: u.id, work_id: '', folder: '' }));
    const works = u.works || [];
    const byParent = new Map();
    works.forEach(w => {
      const k = w.parent_id || '';
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k).push(w);
    });
    const renderWork = w => {
      const dw = el('details'); dw.open = galleryTreeOpen['w:' + u.id + ':' + w.id] !== false;
      dw.addEventListener('toggle', () => { galleryTreeOpen['w:' + u.id + ':' + w.id] = dw.open; });
      dw.appendChild(el('summary', null, '📖 ' + w.title));
      dw.appendChild(mkBtn('Todas de ' + w.title, { universe_id: u.id, work_id: w.id, folder: '' }));
      dw.appendChild(folderTree(u.id, w.id));
      (byParent.get(w.id) || []).forEach(c => dw.appendChild(renderWork(c)));
      return dw;
    };
    (byParent.get('') || []).forEach(w => du.appendChild(renderWork(w)));
    du.appendChild(folderTree(u.id, ''));
    nav.appendChild(du);
  });
  applyGalleryProjectFilter();
  nav.scrollTop = _st; nav.scrollLeft = _sl;
  if (sidebar) sidebar.scrollTop = _sst;
}

async function loadProjectGalleryImages() {
  const gal = document.getElementById('image-gallery');
  const nav = document.getElementById('gallery-project-tree');
  const sidebar = document.getElementById('gallery-project-sidebar');
  try {
    const r = await fetch('/api/project/gallery-images', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    gal.querySelectorAll('.img-card[data-source="project"]').forEach(c => c.remove());
    (d.images || []).forEach(im => gal.appendChild(buildProjectImageCard(im)));
    if (sidebar) sidebar.style.display = '';
    renderGalleryProjectTree(d.universes || [], d.images || []);
    applyGallerySort();
    applyGalleryFilters();
  } catch (e) {
    if (sidebar) sidebar.style.display = ''; if (nav) nav.textContent = 'Imagens dos projetos: ' + e.message;
  }
}

let _loadingGallery = false;
let galleryAdmin = false, galleryMe = '';

document.addEventListener('DOMContentLoaded', () => {
  const cb = document.getElementById('cfg-adult-blur');
  if (cb) cb.checked = btAdultBlurEnabled();
});
async function loadGallery(notify) {
  if (_loadingGallery) return;
  _loadingGallery = true;
  try {
    const source = document.getElementById('gallery-source')?.value || 'gallery';
    const nav = document.getElementById('gallery-project-sidebar');
    if (source === 'gallery') {
      document.querySelectorAll('#image-gallery .img-card[data-source="project"]').forEach(c => c.remove());
      if (nav) nav.style.display = 'none';
    }
    if (source === 'projects') {
      document.querySelectorAll('#image-gallery .img-card:not([data-source="project"])').forEach(c => c.remove());
      await loadProjectGalleryImages();
      return;
    }
    const r = await fetch('/api/images', { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    const gal = document.getElementById('image-gallery');
    if (!gal) return;
    galleryAdmin = !!d.is_admin; galleryMe = d.me || '';
    const filt = document.getElementById('gallery-owner');
    if (filt) filt.style.display = galleryAdmin ? '' : 'none';
    const onlyMine = filt && filt.value === 'mine';
    const list = (d.images || []).filter(im => !onlyMine || im.owner === galleryMe);
    const diskMap = new Map(list.map(im => [im.file_name, im]));
    // Remove cartões de imagens que foram apagadas no disco
    [...gal.querySelectorAll('.img-card:not([data-source="project"])')].forEach(c => {
      const fn = c.dataset.file;
      if (fn && !diskMap.has(fn)) c.remove();
    });
    const byFile = new Map([...gal.querySelectorAll('.img-card:not([data-source="project"])')].filter(c => c.dataset.file).map(c => [c.dataset.file, c]));
    let cursor = gal.firstElementChild;
    for (const im of list) {
      let card = byFile.get(im.file_name);
      if (card) {
        card.dataset.adult = im.adult_content ? '1' : '0';
        btRefreshAdultCard(card);
        // Se a imagem foi editada/alterada no disco, reconstrói o cartão com o cache-buster novo
        if (im.url && card.dataset.url && card.dataset.url !== im.url) {
          const fresh = buildImageCard(im, im.prompt || '');
          card.replaceWith(fresh);
          card = fresh;
        }
        if (card === cursor) cursor = cursor.nextElementSibling;
      } else {
        card = buildImageCard(im, im.prompt || '');
        gal.insertBefore(card, cursor || null);
      }
    }
    if (source === 'both') await loadProjectGalleryImages();
    applyGallerySort();
    applyGalleryFilters();
    if (notify) setStatus(list.length + ' imagem(ns) sincronizada(s) na galeria.');
  } catch (e) {} finally {
    _loadingGallery = false;
  }
}

function prompt_(msg, def) { return window.prompt(msg, def); }

// ================= AUXILIAR DE PROMPT =================
let currentPlan = null;

function onAssistToggle() {
  const on = document.getElementById('assist-on').checked;
  if (on) { loadLayouts(); loadCharacters(); }
  document.getElementById('assist-panel').style.display = on ? '' : 'none';
  document.getElementById('img-send').textContent = on ? 'Planejar quadros' : 'Gerar Arte';
  document.getElementById('assist-single').style.display = on ? '' : 'none';
  document.getElementById('img-input').placeholder = on
    ? 'O que você quer? Ex.: "página de 5 quadros estilo anime shonen dos anos 80 com os personagens das imagens; cada parágrafo é um quadro"'
    : (PIX_HINTS[document.getElementById('img-provider').value] || '');
}

async function applySettings(d) {
  const sel = document.getElementById('img-provider');
  const prov = d.provider && [...sel.options].some(o => o.value === d.provider) ? d.provider : 'pollinations';
  sel.value = prov;
  await onImgProviderChange();
  const st = d.settings || {};
  if (prov === 'pollinations') {
    if (st.model) document.getElementById('img-model').value = st.model;
    if (st.aspect) document.getElementById('img-aspect').value = st.aspect;
  } else if (prov === 'sdlocal' || isRemoteSd(prov)) {
    const sm = document.getElementById('sd-model');
    if (st.model && [...sm.options].some(o => o.value === st.model)) sm.value = st.model;
    if (st.aspect) document.getElementById('sd-aspect').value = st.aspect;
    if (st.fast != null) document.getElementById('sd-fast').checked = !!st.fast;
    if (st.strength != null) document.getElementById('sd-strength').value = st.strength;
  } else {
    if (st.mode) { document.getElementById('pix-mode').value = st.mode; onPixModeChange(); }
    if (st.width) document.getElementById('pix-w').value = st.width;
    if (st.height) document.getElementById('pix-h').value = st.height;
    if (st.transparent != null) document.getElementById('pix-transp').checked = !!st.transparent;
    if (st.model_id) document.getElementById('pix-model-id').value = st.model_id;
  }
}

async function reusePrompt(d) {
  await applySettings(d);
  if (document.getElementById('assist-on').checked) { document.getElementById('assist-on').checked = false; onAssistToggle(); }
  const inp = document.getElementById('img-input');
  inp.value = d.prompt || '';
  inp.focus();
  setStatus('Prompt e configurações recolocados. Ajuste se quiser e clique em Gerar Arte.');
}

async function fixImagePrompt(d, btn) {
  const problem = prompt_('O que saiu errado nesta imagem?\n(ex.: mãos deformadas; o cabelo deveria ser branco; apareceu texto; estilo errado; faltou um personagem)', '');
  if (!problem) return;
  if (btn) btn.disabled = true;
  const signal = beginTask('img');
  setStatus('O auxiliar está analisando a imagem e corrigindo o prompt...');
  try {
    const r = await fetch('/api/prompt-fix', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: d.prompt, problem, image_name: d.file_name, image_data_url: d.image_data_url || '', generator: d.provider || 'pollinations',
                             model: document.getElementById('assist-model').value }), signal });
    const f = await r.json().catch(() => ({}));
    if (!r.ok || !f.ok) throw new Error(f.message || ('HTTP ' + r.status));
    showAssistWarning(f);
    await applySettings(d);
    if (document.getElementById('assist-on').checked) { document.getElementById('assist-on').checked = false; onAssistToggle(); }
    const full = f.prompt + (f.negative ? '\nAvoid: ' + f.negative : '');
    document.getElementById('img-input').value = full;
    const again = confirm('Prompt corrigido por ' + (f.provider || '') + ' / ' + (f.model || '') + '.\n\nO que mudou: ' +
                          (f.explanation || '-') + '\n\nGerar de novo agora com o prompt corrigido?');
    setStatus('Prompt corrigido colocado na caixa de geração.');
    endTask('img', signal);
    if (again) generateImage({ direct: true });
  } catch (e) {
    if (!isAbort(e)) { alert('Não deu para corrigir: ' + e.message); setStatus('Falha ao corrigir o prompt'); }
  } finally { endTask('img', signal); if (btn) btn.disabled = false; }
}

function setAspectSelects(aspect) {
  if (!aspect) return;
  for (const id of ['img-aspect', 'sd-aspect']) {
    const asp = document.getElementById(id);
    if (asp && [...asp.options].some(o => o.value === aspect)) asp.value = aspect;
  }
}

async function assistSinglePrompt() {
  const instruction = document.getElementById('img-input').value.trim();
  const text = document.getElementById('assist-text').value;
  const layout = document.getElementById('comic-layout').value;
  const layout_text = document.getElementById('layout-text').value;
  const sfx_text = document.getElementById('sfx-text').value;
  const layObj = layoutById(layout);
  if (!instruction && !text.trim()) { alert('Escreva na caixa de baixo o que você quer na imagem/página (ou cole um texto de referência).'); return; }
  const btn = document.getElementById('assist-single');
  const sendBtn = document.getElementById('img-send');
  btn.disabled = sendBtn.disabled = true;
  const signal = beginTask('img');
  setStatus((layObj && layObj.count > 1 ? 'O auxiliar está gerando os prompts dos ' + layObj.count + ' quadros' : 'O auxiliar está escrevendo o(s) prompt(s)') +
            (refs.length ? ' e analisando ' + refs.length + ' imagem(ns)' : '') + '...');
  try {
    const images = [], image_names = [];
    for (const r of refs) {
      if (r.name) image_names.push(r.name);
      else images.push(await shrinkDataUrl(r.data));
    }
    const resp = await fetch('/api/prompt-assist', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', instruction, text, images, image_names,
                             model: document.getElementById('assist-model').value,
                             generator: document.getElementById('img-provider').value,
                             layout, layout_text, sfx_text,
                             sfx_mode: document.getElementById('sfx-draw').checked ? 'draw' : 'overlay',
                             characters: [...selectedChars], auto_characters: true }), signal });
    const d = await resp.json().catch(() => ({}));
    if (!resp.ok || !d.ok) throw new Error(d.message || ('HTTP ' + resp.status));
    showAssistWarning(d);
    if (refs.length && d.images_used) refsInPrompt = refsKey();
    if (d.kind === 'panels') {
      currentPlan = d;
      currentPlan.instruction = instruction;
      renderPlan();
      (d.characters_used || []).forEach(id => selectedChars.add(id));
      renderCharChips();
      setStatus('Prompts gerados para ' + d.panels.length + ' quadro(s) por ' + (d.provider || '') + ' / ' + (d.model || '') + '. Gere cada quadro como imagem ou todos de uma vez.');
      return;
    }
    (d.characters_used || []).forEach(id => selectedChars.add(id));
    renderCharChips();
    document.getElementById('assist-on').checked = false;
    onAssistToggle();
    setAspectSelects(d.aspect);
    const inp = document.getElementById('img-input');
    inp.value = d.prompt + (d.negative ? '\nAvoid: ' + d.negative : '');
    inp.focus();
    setStatus('Prompt de tela inteira (splash) escrito por ' + (d.provider || '') + ' / ' + (d.model || '') +
              (d.explanation ? ' — ' + d.explanation : '') + ' Revise e clique em Gerar Arte.');
  } catch (e) {
    if (!isAbort(e)) {
      alert('O auxiliar não conseguiu escrever o prompt: ' + e.message);
      setStatus('Falha no auxiliar de prompt');
    }
  } finally { endTask('img', signal); btn.disabled = sendBtn.disabled = false; }
}

async function planPanels() {
  const instruction = document.getElementById('img-input').value.trim();
  if (!instruction) { alert('Escreva o pedido na caixa de baixo (ex.: página de 5 quadros...).'); return; }
  const btn = document.getElementById('img-send');
  if (btn) btn.disabled = true;
  const signal = beginTask('img');
  setStatus('O auxiliar está planejando os quadros' + (refs.length ? ' e analisando ' + refs.length + ' imagem(ns)' : '') + '...');
  try {
    const images = [], image_names = [];
    for (const r of refs) {
      if (r.name) image_names.push(r.name);
      else images.push(await shrinkDataUrl(r.data));
    }
    const resp = await fetch('/api/prompt-assist', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction, text: document.getElementById('assist-text').value, images, image_names,
                             model: document.getElementById('assist-model').value,
                             generator: document.getElementById('img-provider').value,
                             layout: document.getElementById('comic-layout').value,
                             layout_text: document.getElementById('layout-text').value,
                             sfx_text: document.getElementById('sfx-text').value,
                             sfx_mode: document.getElementById('sfx-draw').checked ? 'draw' : 'overlay',
                             characters: [...selectedChars], auto_characters: true }), signal });
    const d = await resp.json().catch(() => ({}));
    if (!resp.ok || !d.ok) throw new Error(d.message || ('HTTP ' + resp.status));
    showAssistWarning(d);
    currentPlan = d;
    currentPlan.instruction = instruction;
    renderPlan();
    (d.characters_used || []).forEach(id => selectedChars.add(id));
    renderCharChips();
    setStatus(d.panels.length + ' quadro(s) planejados por ' + (d.provider || '') + ' / ' + (d.model || '') +
              (d.images_used ? ' (viu ' + d.images_used + ' imagem(ns))' : '') +
              ((d.characters_used || []).length ? ', fichas: ' + d.characters_used.length : '') + '. Revise e gere.');
  } catch (e) {
    if (!isAbort(e)) {
      alert('O auxiliar não conseguiu planejar: ' + e.message);
      setStatus('Falha no auxiliar de prompt');
    }
  } finally { endTask('img', signal); if (btn) btn.disabled = false; }
}

function renderPlan() {
  const box = document.getElementById('assist-plan');
  box.innerHTML = '';
  const p = currentPlan;
  if (!p) return;
  const head = el('div', 'plan-head');
  if (p.style) head.appendChild(row('Estilo', p.style));
  const lay = layoutById(p.layout);
  if (lay) head.appendChild(row('Página', lay.name + ' — ' + lay.count + ' quadros'));
  (p.characters || []).forEach(c => {
    const r = row('Personagem ' + (c.name || ''), c.look || '');
    const known = charList.some(k => (k.name || '').toLowerCase() === (c.name || '').toLowerCase());
    if (!known && c.name && c.look) {
      const b = el('button', 'mini-btn', '💾 Salvar como ficha');
      b.title = 'Guarda esta descrição para usar em outras páginas';
      b.onclick = () => openCharacters({ name: c.name, look: c.look });
      r.appendChild(b);
    }
    head.appendChild(r);
  });
  if (p.notes) head.appendChild(el('div', 'policy-warn', '💡 ' + p.notes));
  box.appendChild(head);

  const actions = el('div', 'plan-actions');
  const all = el('button', 'mini-btn key-save', 'Gerar todos os quadros');
  all.onclick = () => generateAllPanels(all);
  const mont = el('button', 'mini-btn', 'Montar página');
  mont.onclick = () => montagePage(mont);
  actions.appendChild(all); actions.appendChild(mont);
  actions.appendChild(el('span', 'ref-name', 'Cada quadro usa o gerador e as configurações escolhidos lá em cima. Os prompts podem ser editados.'));
  box.appendChild(actions);

  p.panels.forEach((pn, i) => {
    const card = el('div', 'panel-card');
    const left = el('div');
    left.appendChild(el('strong', null, 'Quadro ' + (pn.n || i + 1) + (pn.shot ? ' — ' + pn.shot : '')));
    if (pn.excerpt) left.appendChild(el('div', 'excerpt', '“' + pn.excerpt + '”'));
    const ta = el('textarea'); ta.value = pn.prompt || ''; ta.oninput = () => { pn.prompt = ta.value; };
    left.appendChild(ta);
    const neg = el('input'); neg.placeholder = 'evitar (negativo)'; neg.value = pn.negative || '';
    neg.oninput = () => { pn.negative = neg.value; };
    left.appendChild(neg);
    left.appendChild(panelExtras(pn));
    const side = el('div', 'panel-side');
    const asp = el('select');
    ['16:9', '4:3', '1:1', '3:4', '9:16'].forEach(a => { const o = el('option', null, a); o.value = a; asp.appendChild(o); });
    asp.value = pn.aspect || '1:1'; asp.onchange = () => { pn.aspect = asp.value; };
    asp.title = 'Proporção (usada pelo Flux/Pollinations)';
    const thumb = el('img'); thumb.style.display = pn.result ? '' : 'none'; if (pn.result) thumb.src = pn.result.data_url;
    const gen = el('button', 'mini-btn', pn.result ? 'Gerar de novo' : 'Gerar este');
    gen.onclick = () => generatePanel(i, gen, thumb);
    side.appendChild(asp); side.appendChild(thumb); side.appendChild(gen);
    card.appendChild(left); card.appendChild(side);
    pn._thumb = thumb; pn._btn = gen;
    box.appendChild(card);
  });
}

async function generatePanel(i, btn, thumb, sharedSignal) {
  const pn = currentPlan.panels[i];
  const prompt = (pn.prompt || '').trim() + (pn.negative ? '\nAvoid: ' + pn.negative : '');
  if (!prompt.trim()) return true;
  btn.disabled = true;
  const req = withCharacterLoras(currentImageRequest(prompt, pn.aspect));
  const ownSignal = sharedSignal ? null : beginTask('img', { provider: req.provider });
  const signal = sharedSignal || ownSignal;
  setStatus('Gerando quadro ' + (pn.n || i + 1) + '...');
  try {
    const data = await requestImages(req, signal);
    const list = data.images || [data];
    list.slice().reverse().forEach(im => prependGalleryCard(im, prompt));
    pn.result = list[0];
    thumb.src = list[0].data_url; thumb.style.display = '';
    btn.textContent = 'Gerar de novo';
    setStatus('Quadro ' + (pn.n || i + 1) + ' pronto.');
    return true;
  } catch (e) {
    if (isAbort(e)) return false;
    alert('Quadro ' + (pn.n || i + 1) + ': ' + e.message);
    setStatus('Falha no quadro ' + (pn.n || i + 1));
    return true;
  } finally {
    if (ownSignal) endTask('img', ownSignal);
    btn.disabled = false;
  }
}

async function generateAllPanels(btn) {
  btn.disabled = true;
  const prov = document.getElementById('img-provider').value;
  const signal = beginTask('img', { provider: prov });
  try {
    for (let i = 0; i < currentPlan.panels.length; i++) {
      if (signal.aborted) break;
      const pn = currentPlan.panels[i];
      const cont = await generatePanel(i, pn._btn, pn._thumb, signal);
      if (!cont || signal.aborted) break;
    }
    if (!signal.aborted) setStatus('Todos os quadros gerados. Use "Montar página" para juntar.');
  } finally {
    endTask('img', signal);
    btn.disabled = false;
  }
}

function loadImg(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}

// Junta os quadros gerados numa página (linhas de 1 ou 2 quadros; quadros largos ocupam a linha toda)
async function montagePage(btn) {
  const done = (currentPlan ? currentPlan.panels : []).filter(p => p.result);
  if (!done.length) { alert('Gere pelo menos um quadro primeiro.'); return; }
  if (layoutById(currentPlan.layout)) return montageLayout(btn);
  btn.disabled = true;
  try {
    const imgs = await Promise.all(done.map(p => loadImg(p.result.data_url)));
    const W = 1600, G = 24, B = 6;
    const wide = im => im.naturalWidth / im.naturalHeight > 1.25;
    const rows = [];
    for (let i = 0; i < imgs.length;) {
      if (wide(imgs[i]) || i === imgs.length - 1 || wide(imgs[i + 1])) { rows.push([i]); i += 1; }
      else { rows.push([i, i + 1]); i += 2; }
    }
    const rowH = rows.map(r => {
      const cw = (W - G * (r.length + 1)) / r.length;
      const hs = r.map(k => cw * imgs[k].naturalHeight / imgs[k].naturalWidth);
      return Math.round(Math.min(Math.max(...hs), cw * 1.5));
    });
    const H = G + rowH.reduce((s, h) => s + h + G, 0);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = !(document.getElementById('img-provider').value !== 'pollinations');
    let y = G;
    rows.forEach((r, ri) => {
      const cw = (W - G * (r.length + 1)) / r.length, ch = rowH[ri];
      r.forEach((k, j) => {
        const im = imgs[k], x = G + j * (cw + G);
        const s = Math.max(cw / im.naturalWidth, ch / im.naturalHeight);   // "cover"
        const sw = cw / s, sh = ch / s;
        g.drawImage(im, (im.naturalWidth - sw) / 2, (im.naturalHeight - sh) / 2, sw, sh, x, y, cw, ch);
        g.lineWidth = B; g.strokeStyle = '#000'; g.strokeRect(x, y, cw, ch);
      });
      y += ch + G;
    });
    const dataUrl = c.toDataURL('image/png');
    const r = await fetch('/api/image/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: dataUrl, label: 'pagina_quadros', prompt: currentPlan.instruction || '' }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    prependGalleryCard(d, currentPlan.instruction || 'página');
    setStatus('Página montada com ' + done.length + ' quadro(s) e salva em ' + d.saved_path);
  } catch (e) {
    alert('Não deu para montar a página: ' + e.message);
  } finally { btn.disabled = false; }
}

async function requestImages(req, signal) {
  const resp = await fetch('/api/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) throw new Error(data.error || ('HTTP ' + resp.status));
  return data;
}

// ----- imagens de referência (até 6): a 1ª vai para PixelLab/Retro Diffusion, todas para o auxiliar
const MAX_REFS = 6;
let refs = [];  // {data, name (arquivo da galeria ou null), label}
let refsInPrompt = '';  // assinatura das referências já usadas pelo auxiliar no prompt da caixa
const refsKey = () => refs.map(r => r.name || r.data.slice(-40)).join('|');
// geradores que recebem a imagem de referência (os outros só usam o texto do prompt)
const usesReference = p => p !== 'pollinations';
function showAssistWarning(d) { if (d && d.warning) alert('Atenção: ' + d.warning); }
const REF_EMPTY = 'nenhuma (até 6 — a 1ª vai para PixelLab/Retro Diffusion; todas vão para o auxiliar)';

function renderRefs() {
  const list = document.getElementById('ref-list');
  list.innerHTML = '';
  refs.forEach((r, i) => {
    const it = el('span', 'ref-item');
    const im = el('img'); im.src = r.data; im.title = (i === 0 ? '1ª (vai para o gerador): ' : '') + r.label;
    const x = el('button', null, '×'); x.title = 'Remover'; x.onclick = () => { refs.splice(i, 1); renderRefs(); };
    it.appendChild(im); it.appendChild(x); list.appendChild(it);
  });
  document.getElementById('ref-name').textContent = refs.length ? refs.length + ' imagem(ns)' : REF_EMPTY;
  document.getElementById('ref-clear').style.display = refs.length ? '' : 'none';
}

function setRef(dataUrl, fileName, label) {
  if (refs.some(r => r.data === dataUrl)) return;
  if (refs.length >= MAX_REFS) { alert('Máximo de ' + MAX_REFS + ' imagens de referência.'); return; }
  refs.push({ data: dataUrl, name: fileName || null, label: label || 'imagem' });
  renderRefs();
  setStatus('Referência adicionada (' + refs.length + '/' + MAX_REFS + ').');
}

function clearRef() {
  refs = [];
  renderRefs();
  document.getElementById('ref-file').value = '';
}

// Reduz imagens grandes antes de enviar ao auxiliar (máx. 1024 px, JPEG)
function shrinkDataUrl(dataUrl, max = 1024) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      if (k >= 1 && dataUrl.length < 1500000) return resolve(dataUrl);
      const c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.9));
    };
    im.onerror = () => resolve(dataUrl);
    im.src = dataUrl;
  });
}

function onRefFile(input) {
  [...(input.files || [])].forEach(f => {
    if (f.size > 8 * 1024 * 1024) { alert(f.name + ': imagem muito grande (máx. 8 MB).'); return; }
    const r = new FileReader();
    r.onload = () => setRef(r.result, null, f.name);
    r.readAsDataURL(f);
  });
  input.value = '';
}

// ----- anexos de texto (.docx/.md/.txt/.pdf)
let chatAttachments = [];

function readAsDataUrl(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}

async function extractFile(file) {
  const data = await readAsDataUrl(file);
  const r = await fetch('/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                         body: JSON.stringify({ name: file.name, data }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}

function renderChatAttach() {
  const bar = document.getElementById('chat-attach-bar');
  bar.innerHTML = '';
  bar.style.display = chatAttachments.length ? '' : 'none';
  chatAttachments.forEach((a, i) => {
    const c = el('span', 'chip' + (a.warning ? ' warn' : ''), '📎 ' + a.name + ' (' + a.text.length.toLocaleString('pt-BR') + ' caract.)');
    if (a.warning) c.title = a.warning;
    const x = el('button', null, '×'); x.title = 'Remover'; x.onclick = () => { chatAttachments.splice(i, 1); renderChatAttach(); };
    c.appendChild(x); bar.appendChild(c);
  });
}

async function onChatFiles(input) {
  const files = [...(input.files || [])];
  input.value = '';
  for (const f of files) {
    setStatus('Lendo ' + f.name + '...');
    try {
      const d = await extractFile(f);
      chatAttachments.push({ name: f.name, text: d.text, warning: d.warning });
      setStatus('Anexado: ' + f.name + (d.warning ? ' — ' + d.warning : ''));
    } catch (e) { alert(f.name + ': ' + e.message); setStatus('Falha ao ler ' + f.name); }
  }
  renderChatAttach();
}

async function onAssistFile(input) {
  const f = input.files && input.files[0];
  input.value = '';
  if (!f) return;
  setStatus('Lendo ' + f.name + '...');
  try {
    const d = await extractFile(f);
    const ta = document.getElementById('assist-text');
    ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + d.text;
    setStatus('Texto de ' + f.name + ' carregado' + (d.warning ? ' — ' + d.warning : '.'));
  } catch (e) { alert(f.name + ': ' + e.message); }
}

// ----- geradores de pixel art
let imgOptions = null;
const GEN_PROVIDERS = new Set(['gemini_image', 'huggingface', 'openai_image', 'together', 'fal', 'stability']);
const GEN_DEFAULT_MODELS = {
  gemini_image: 'gemini-2.5-flash-image',
  huggingface: 'black-forest-labs/FLUX.1-schnell',
  openai_image: 'gpt-image-1',
  together: 'black-forest-labs/FLUX.1-schnell-Free',
  fal: 'fal-ai/flux/schnell',
  stability: 'core',
};
const PIX_HINTS = {
  pollinations: 'Descreva a arte (ex: dark dieselpunk bunker corridor, eerie green emergency light, gothic soldier)...',
  gemini_image: 'Descreva a cena (aceita imagem de referência anexada acima)...',
  huggingface: 'Descreva a imagem para o FLUX.1-schnell (em inglês costuma renderizar melhor)...',
  openai_image: 'Descreva a imagem para o gpt-image-1...',
  together: 'Descreva a imagem para o Together AI (Flux)...',
  fal: 'Descreva a imagem para o Fal.ai (Flux rápido)...',
  stability: 'Descreva a imagem para o Stability AI (core / ultra / sd3)...',
  pixellab: 'Descreva o sprite/personagem em inglês (ex: knight with red cape, side view). Tileset: "grass | dirt path". Animar: a ação (walking).',
  retrodiffusion: 'Descreva em inglês (ex: small slime monster, idle). Estilos "Animar referência" usam a imagem de referência.',
  scenario: 'Descreva o asset. Informe o modelId do modelo da Scenario ao lado.',
  sdlocal: 'Descreva em inglês (ex: pixel art knight, side view, red cape). Roda no seu PC, sem internet; escolha LoRAs no botão ao lado.'
};

async function loadImgOptions() {
  if (imgOptions) return imgOptions;
  try { imgOptions = await (await fetch('/api/image/options')).json(); } catch (e) { imgOptions = {}; }
  return imgOptions;
}

async function onImgProviderChange() {
  const prov = document.getElementById('img-provider').value;
  const sd = prov === 'sdlocal' || isRemoteSd(prov);
  const gen = GEN_PROVIDERS.has(prov);
  const pix = prov !== 'pollinations' && !sd && !gen;
  document.getElementById('pix-controls').style.display = pix ? '' : 'none';
  document.getElementById('poll-controls').style.display = prov === 'pollinations' ? '' : 'none';
  document.getElementById('gen-controls').style.display = gen ? '' : 'none';
  document.getElementById('sd-controls').style.display = sd ? '' : 'none';
  document.getElementById('pix-model-id').style.display = prov === 'scenario' ? '' : 'none';
  if (gen) {
    const gm = document.getElementById('gen-model');
    gm.value = '';
    gm.placeholder = GEN_DEFAULT_MODELS[prov] || 'padrão do provedor';
  }
  document.getElementById('img-input').placeholder = PIX_HINTS[prov] || '';
  if (!sd) document.getElementById('lora-panel').style.display = 'none';
  if (sd) { await loadSdLocal(true); return; }
  if (!pix) return;
  const opts = (await loadImgOptions())[prov] || [];
  const sel = document.getElementById('pix-mode');
  sel.innerHTML = '';
  opts.forEach(o => {
    const op = el('option', null, o.label);
    op.value = o.id;
    op.dataset.fixed = o.fixed ? o.fixed.join('x') : '';
    sel.appendChild(op);
  });
  if (prov === 'scenario') { document.getElementById('pix-w').value = 512; document.getElementById('pix-h').value = 512; }
  else if (parseInt(document.getElementById('pix-w').value, 10) > 256) {
    document.getElementById('pix-w').value = 64; document.getElementById('pix-h').value = 64;
  }
  onPixModeChange();
}

// ----- Stable Diffusion local (offline, LoRAs)
let sdStatus = null;
const sdLoraSel = {};   // nome da LoRA -> peso

function isRemoteSd(prov) {
  const o = document.querySelector('#img-provider option[value="' + prov + '"]');
  return !!(o && o.dataset.custom);
}

async function loadSdLocal(force) {
  const prov = document.getElementById('img-provider').value;
  const remote = isRemoteSd(prov);
  if (force || !sdStatus) {
    setStatus(remote ? 'Consultando os modelos e LoRAs do servidor...' : 'Carregando o Stable Diffusion local...');
    try {
      const r = await fetch('/api/image/sd-info?id=' + encodeURIComponent(remote ? prov : 'sdlocal'));
      sdStatus = await r.json();
      if (!r.ok) { setStatus('Servidor de imagens: ' + (sdStatus.message || 'não respondeu')); sdStatus = { models: [], loras: [] }; return; }
    } catch (e) { sdStatus = {}; }
  }
  if (remote) {
    const sel0 = document.getElementById('sd-model');
    sel0.innerHTML = '';
    (sdStatus.models || []).forEach(m => { const o = el('option', null, m.label); o.value = m.file; sel0.appendChild(o); });
    sel0.value = sdStatus.default_model || '';
    updateLoraButton();
    setStatus((sdStatus.label || 'Servidor') + ': ' + (sdStatus.models || []).length + ' modelo(s), ' +
              (sdStatus.loras || []).length + ' LoRA(s) disponíveis.');
    return;
  }
  const sel = document.getElementById('sd-model');
  const cur = sel.value;
  sel.innerHTML = '';
  (sdStatus.models || []).forEach(m => {
    const o = el('option', null, m.label + (m.family === 'sdxl' ? ' (SDXL, pesado)' : ' (SD 1.5, leve)'));
    o.value = m.file; sel.appendChild(o);
  });
  sel.value = cur && [...sel.options].some(o => o.value === cur) ? cur : (sdStatus.default_model || '');
  updateLoraButton();
  if (!sdStatus.installed) {
    setStatus('Stable Diffusion local não instalado: rode bat\\Instalar_SD_Local_IA.bat (ele analisa a máquina e instala a versão leve).');
  } else if (!sdStatus.enabled) {
    setStatus('Stable Diffusion local instalado mas desligado: SDLOCAL_ENABLED=1 no ~/.env (o instalador grava).');
  } else {
    setStatus('Stable Diffusion local pronto' + (sdStatus.running ? ' (motor ligado).' : ': o motor liga sozinho na primeira imagem (pode levar ~1 min).'));
  }
}

function updateLoraButton() {
  const n = Object.keys(sdLoraSel).length;
  const b = document.getElementById('sd-lora-btn');
  if (b) b.textContent = 'LoRAs (' + n + ')';
}

function toggleLoraPanel() {
  const box = document.getElementById('lora-panel');
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  box.innerHTML = '';
  box.appendChild(el('strong', null, 'LoRAs instaladas'));
  const fam = ((sdStatus.models || []).find(m => m.file === document.getElementById('sd-model').value) || {}).family || 'sd15';
  const loras = (sdStatus.loras || []).filter(l => !l.lcm);
  if (!loras.length) {
    box.appendChild(el('div', 'ref-name', 'Nenhuma LoRA ainda (a LCM do modo rápido é usada sozinha e não aparece aqui).'));
  }
  loras.forEach(l => {
    const line = el('div', 'key-line');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = l.name in sdLoraSel;
    const w = el('input'); w.type = 'number'; w.min = -2; w.max = 2; w.step = 0.05; w.style.width = '64px';
    w.value = sdLoraSel[l.name] ?? 0.8; w.title = 'peso (0.6 a 1.0 costuma funcionar)';
    const sync = () => { if (cb.checked) sdLoraSel[l.name] = parseFloat(w.value) || 0.8; else delete sdLoraSel[l.name]; updateLoraButton(); };
    cb.onchange = sync; w.oninput = sync;
    const lab = el('label', null, ' ' + l.file); lab.prepend(cb);
    line.appendChild(lab); line.appendChild(w);
    box.appendChild(line);
  });
  box.appendChild(el('div', 'ref-name', 'Use LoRAs do mesmo tipo do modelo (' + (fam === 'sdxl' ? 'SDXL' : 'SD 1.5') +
    '). Para adicionar: baixe o .safetensors (ex.: civitai.com, huggingface.co) e coloque em ' + (sdStatus.folder_loras || 'sdlocal\\models\\loras') +
    '. Muitas LoRAs pedem uma palavra de ativação no prompt (veja a página dela).'));
  const re = el('button', 'mini-btn', 'Atualizar lista');
  re.onclick = async () => { await loadSdLocal(true); box.style.display = 'none'; toggleLoraPanel(); };
  box.appendChild(re);
  box.style.display = '';
}

// No SD local, soma as LoRAs e as palavras de ativação das fichas em cena ao pedido
function withCharacterLoras(req) {
  if (req.provider !== 'sdlocal' && !isRemoteSd(req.provider)) return req;
  const ex = characterLoraExtras();
  const names = new Set((req.loras || []).map(l => l.name));
  req.loras = (req.loras || []).concat(ex.loras.filter(l => !names.has(l.name)));
  const missing = ex.triggers.filter(t => !req.prompt.toLowerCase().includes(t.toLowerCase()));
  if (missing.length) req.prompt = missing.join(', ') + ', ' + req.prompt;
  return req;
}

// LoRAs e palavras de ativação das fichas citadas no plano (só para o SD local)
function characterLoraExtras() {
  const ids = new Set([...(currentPlan && currentPlan.characters_used || []), ...selectedChars, ...autoChars]);
  const loras = [], triggers = [];
  charList.filter(c => ids.has(c.id)).forEach(c => {
    if (c.lora) loras.push({ name: c.lora, weight: c.lora_weight || 0.8 });
    if (c.trigger) triggers.push(c.trigger);
  });
  return { loras, triggers };
}

function onPixModeChange() {
  const sel = document.getElementById('pix-mode');
  const op = sel.options[sel.selectedIndex];
  const fixed = op && op.dataset.fixed;
  const w = document.getElementById('pix-w'), h = document.getElementById('pix-h');
  if (fixed) { const [a, b] = fixed.split('x'); w.value = a; h.value = b; }
  w.disabled = h.disabled = !!fixed;
}

// Monta o pedido de geração com as configurações atuais da tela
function currentImageRequest(prompt, aspectOverride) {
  const provider = document.getElementById('img-provider').value;
  const req = { provider, prompt };
  if (provider === 'pollinations') {
    req.model = document.getElementById('img-model').value;
    req.aspect = aspectOverride || document.getElementById('img-aspect').value;
  } else if (GEN_PROVIDERS.has(provider)) {
    const gm = document.getElementById('gen-model').value.trim();
    if (gm) req.model = gm;
    req.aspect = aspectOverride || document.getElementById('gen-aspect').value;
    const r0 = refs[0];
    if (r0 && r0.name) req.reference_name = r0.name;
    else if (r0) req.reference_data = r0.data;
  } else if (provider === 'sdlocal' || isRemoteSd(provider)) {
    req.model = document.getElementById('sd-model').value;
    req.aspect = aspectOverride || document.getElementById('sd-aspect').value;
    req.fast = document.getElementById('sd-fast').checked;
    req.loras = Object.entries(sdLoraSel).map(([name, weight]) => ({ name, weight }));
    req.strength = parseFloat(document.getElementById('sd-strength').value) || 0.6;
    const r0 = refs[0];
    if (r0 && r0.name) req.reference_name = r0.name;
    else if (r0) req.reference_data = r0.data;
  } else {
    req.mode = document.getElementById('pix-mode').value;
    req.width = parseInt(document.getElementById('pix-w').value, 10) || 64;
    req.height = parseInt(document.getElementById('pix-h').value, 10) || 64;
    req.transparent = document.getElementById('pix-transp').checked;
    req.model_id = document.getElementById('pix-model-id').value.trim();
    const r0 = refs[0];
    if (r0 && r0.name) req.reference_name = r0.name;
    else if (r0) req.reference_data = r0.data;
  }
  return req;
}

async function generateImage(opts) {
  opts = opts || {};
  if (!opts.direct && document.getElementById('assist-on').checked) return planPanels();
  const input = document.getElementById('img-input');
  const btn = document.getElementById('img-send');
  const prompt = input.value.trim();
  if (!prompt) return;

  const req = withCharacterLoras(currentImageRequest(prompt));
  const provider = req.provider;
  if (!opts.direct && refs.length && !usesReference(provider) && refsInPrompt !== refsKey()) {
    const ok = confirm('O Flux/Pollinations não recebe a imagem de referência: ele só lê o texto do prompt.\n\n' +
                       'OK = o auxiliar olha a(s) ' + refs.length + ' referência(s) e reescreve o prompt descrevendo o ' +
                       'personagem/estilo (depois é só clicar em Gerar Arte).\n' +
                       'Cancelar = gerar agora só com o texto.\n\n' +
                       'Para usar a imagem de verdade, escolha o Stable Diffusion local, PixelLab ou Retro Diffusion.');
    if (ok) return assistSinglePrompt();
  }

  btn.disabled = true;
  const signal = beginTask('img', { provider });
  setStatus(provider === 'pollinations'
    ? 'Gerando imagem privada (' + req.model + ', ' + req.aspect + ')...'
    : (provider === 'sdlocal' || isRemoteSd(provider))
      ? (isRemoteSd(provider) ? 'Gerando no servidor de imagens' : 'Gerando no seu PC') + ' (' + req.model + (req.loras.length ? ', ' + req.loras.length + ' LoRA(s)' : '') + ')... a 1ª imagem liga o motor e demora mais.'
      : 'Gerando com ' + provider + ' (' + req.mode + ')... pode levar alguns minutos.');

  try {
    const data = await requestImages(req, signal);
    const list = data.images || [data];
    list.slice().reverse().forEach(im => prependGalleryCard(im, prompt));
    setStatus(list.length > 1 ? list.length + ' imagens salvas em ' + list[0].saved_path.replace(/[^\\/]+$/, '')
                              : 'Imagem salva em ' + list[0].saved_path);
  } catch (err) {
    if (!isAbort(err)) {
      alert('Erro ao gerar imagem: ' + err.message);
      document.getElementById('status-txt').textContent = 'Erro ao gerar imagem';
    }
  } finally {
    endTask('img', signal);
    btn.disabled = false;
  }
}

document.getElementById('chat-input').addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'Enter') sendChat();
});
document.getElementById('img-input').addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'Enter') generateImage();
});

function fmtWait(secs) {
  if (!secs) return '';
  if (secs < 90) return secs + ' s';
  if (secs < 5400) return Math.round(secs / 60) + ' min';
  return (secs / 3600).toFixed(1) + ' h';
}

function fmtTime(ts) {
  return ts ? new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function row(label, value) {
  const d = el('div', 'prov-row');
  d.appendChild(document.createTextNode(label + ': '));
  d.appendChild(el('b', null, value));
  return d;
}

let showHiddenProviders = false;

function toggleHiddenProviders() {
  showHiddenProviders = !showHiddenProviders;
  renderProviders(lastProvidersData);
}

async function providerEdit(body) {
  const r = await fetch('/api/providers/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}

// Editar um provedor padrão (ou uma chave extra): nome exibido, modelo fixo, ligado/desligado, remover
function providerEditForm(p, card) {
  if (card.querySelector('.prov-edit')) return;
  const box = el('div', 'key-box prov-edit');
  const mk = (label, input) => { const l = el('div', 'key-line'); const t = el('label', null, label); t.style.minWidth = '95px'; l.appendChild(t); l.appendChild(input); box.appendChild(l); return input; };
  const name = mk('Nome exibido', el('input')); name.value = p.label; name.placeholder = p.orig_label || p.label;
  let model = null;
  if (!p.local && p.kind !== 'image') {
    model = mk('Modelo fixo', el('input')); model.value = p.user_model || '';
    model.placeholder = 'vazio = automático (ex.: ' + (p.last_model || 'nome-do-modelo') + ')';
  }
  const lab = el('label'); const on = el('input'); on.type = 'checkbox'; on.checked = !p.disabled;
  lab.appendChild(on); lab.appendChild(document.createTextNode(' ligado (participa do rodízio / da lista)'));
  box.appendChild(lab);
  const msg = el('div', 'key-msg');
  const line = el('div', 'key-line');
  const save = el('button', 'mini-btn key-save', 'Salvar');
  save.onclick = async () => {
    try {
      const body = { id: p.id, label: name.value, disabled: !on.checked };
      if (model) body.model = model.value;
      await providerEdit(body);
      loadProviders(true);
    } catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; }
  };
  const rm = el('button', 'mini-btn danger', p.instance ? 'Remover esta chave' : 'Remover');
  rm.onclick = async () => {
    const txt = p.instance
      ? 'Remover a chave extra "' + p.label + '"? Ela é apagada do ~/.env.'
      : 'Remover "' + p.label + '" do painel e do rodízio?\n\n' + (p.local ? '' : 'A chave dele é apagada do ~/.env. ') +
        'Dá para trazer de volta em "Mostrar removidos" (aí é só cadastrar a chave de novo).';
    if (!confirm(txt)) return;
    try { const d = await providerEdit({ id: p.id, action: 'remove' }); setStatus(d.message); loadProviders(true); }
    catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; }
  };
  const cancel = el('button', 'mini-btn', 'Cancelar'); cancel.onclick = () => box.remove();
  line.appendChild(save); line.appendChild(rm); line.appendChild(cancel);
  box.appendChild(line); box.appendChild(msg);
  card.insertBefore(box, card.children[1] || null);
}

async function deglutidorAction(action) {
  const r = await fetch('/api/providers/deglutidor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || 'Falha no deglutidor.');
  if (d.status) { lastProvidersData = d.status; renderProviders(d.status); }
  return d;
}
let deglutidorPoll = null;
function renderDeglutidorCard(p, card, head, title) {
  const st = p.deglutidor || {};
  const inst = st.install || {};
  head.appendChild(title);
  head.appendChild(el('span', 'prov-state', !st.enabled ? 'DESLIGADO' : (st.installed ? 'ATIVO · MODELO INSTALADO' : 'ATIVO · SEM MODELO')));
  card.appendChild(head);
  card.appendChild(el('div', 'prov-row', 'Lê dossiês e docs dos seus projetos e passa os trechos certos, com fonte, para o provedor grande responder — sem competir com ele. Desligar aqui para a injeção de trechos e o serviço a máquinas pareadas; desativar os recursos de IA também desliga o deglutidor.'));
  card.appendChild(el('div', 'prov-row', st.installed
    ? 'Modelo local instalado: ' + st.modelo + ' (SHA-256 conferido, fora do git).'
    : 'Modelo local opcional não instalado: ' + st.modelo + ' (~1,1 GB, Apache 2.0). Sem ele, os trechos vêm dos arquivos/máquina pareada.'));
  const downloading = inst.state === 'downloading' || inst.state === 'verifying';
  if (downloading || inst.downloaded) {
    const pct = inst.pct || 0;
    const bar = el('div', 'prov-row');
    bar.innerHTML = '<progress max="100" value="' + pct + '" style="width:100%" aria-label="Progresso do download do modelo"></progress>' +
      '<span>' + (inst.state === 'verifying' ? 'Conferindo SHA-256…' : 'Baixando… ' + pct + '% (' + Math.round((inst.downloaded || 0) / 1048576) + ' de ' + Math.round((inst.total || st.tamanho || 0) / 1048576) + ' MB)') + '</span>';
    card.appendChild(bar);
  }
  if (inst.error) card.appendChild(el('div', 'prov-err', '⚠ ' + inst.error));
  if (canAdmin()) {
    const line = el('div', 'key-line');
    const toggle = el('button', 'mini-btn' + (st.enabled ? ' danger' : ' key-save'), st.enabled ? 'Desativar deglutidor' : 'Ativar deglutidor');
    toggle.onclick = async () => { try { const d = await deglutidorAction(st.enabled ? 'disable' : 'enable'); setStatus(d.message); } catch (e) { alert(e.message); } };
    line.appendChild(toggle);
    if (!st.installed && !downloading) {
      const ib = el('button', 'mini-btn key-save', inst.downloaded ? '⬇ Retomar instalação do modelo' : '⬇ Instalar modelo (~1,1 GB)');
      ib.onclick = async () => { if (!confirm('Baixar o modelo do deglutidor (~1,1 GB)? Fica fora do git, com SHA-256 conferido, e dá para cancelar.')) return; try { const d = await deglutidorAction('install'); setStatus(d.message); } catch (e) { alert(e.message); } };
      line.appendChild(ib);
    }
    if (downloading) {
      const cb = el('button', 'mini-btn danger', 'Cancelar download');
      cb.onclick = async () => { try { await deglutidorAction('cancel'); } catch (e) { alert(e.message); } };
      line.appendChild(cb);
    }
    card.appendChild(line);
  }
  if (downloading && !deglutidorPoll) {
    deglutidorPoll = setInterval(() => {
      const cur = ((lastProvidersData || {}).providers || []).find(x => x.kind === 'deglutidor');
      const s2 = cur && cur.deglutidor && cur.deglutidor.install;
      if (!s2 || (s2.state !== 'downloading' && s2.state !== 'verifying')) { clearInterval(deglutidorPoll); deglutidorPoll = null; }
      loadProviders(false);
    }, 2000);
  }
}

async function localRunnerAction(action, extra) {
  const r = await fetch('/api/providers/local-runner', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ action }, extra || {}))
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || 'Falha no runner local.');
  if (d.status) { lastProvidersData = d.status; renderProviders(d.status); }
  return d;
}
let localRunnerPoll = null;
function renderLocalRunnerCard(p, st, card, head, title) {
  if (st.supported === false) {
    head.appendChild(title);
    head.appendChild(el('span', 'prov-state', 'INDISPONÍVEL NO ANDROID'));
    card.appendChild(head);
    card.appendChild(el('div', 'prov-row', st.unsupported_reason || 'Indisponível no Android: o sistema bloqueia executar binários baixados fora do APK (W^X) e modelos .gguf consomem muita RAM no celular. Use o Deglutidor pareado com um PC ou provedores em nuvem.'));
    return;
  }
  const eng = st.engine_install || {};
  const mdl = st.model_download || {};
  const engBusy = eng.state === 'downloading' || eng.state === 'extracting';
  const mdlBusy = mdl.state === 'downloading';
  head.appendChild(title);
  head.appendChild(el('span', 'prov-state', st.running ? ('ATIVO · PORTA ' + st.port) : (st.engine_installed ? 'MOTOR PRONTO' : 'OPCIONAL')));
  card.appendChild(head);
  card.appendChild(el('div', 'prov-row', 'Roda modelos .gguf localmente (llama-server embutido opcional), 100% offline e sem depender de Ollama ou ferramentas externas. Já consulta os trechos dos seus projetos pelo Deglutidor.'));
  card.appendChild(el('div', 'policy-warn', '⚠ Ressalva de alucinação: modelos compactos (como Qwen3 1.7B) rodam leves em hardware modesto, mas têm maior chance de alucinar em raciocínios longos ou código complexo. Para mais precisão, troque para um modelo maior (4B/8B) se seu PC aguentar.'));
  if (engBusy) {
    const pct = eng.pct || 0;
    const bar = el('div', 'prov-row');
    bar.innerHTML = '<progress max="100" value="' + pct + '" style="width:100%" aria-label="Progresso da instalação do motor"></progress>' +
      '<span>' + (eng.state === 'extracting' ? 'Extraindo motor llama-server…' : 'Baixando motor… ' + pct + '% (' + Math.round((eng.downloaded || 0) / 1048576) + ' MB)') + '</span>';
    card.appendChild(bar);
  }
  if (eng.error) card.appendChild(el('div', 'prov-err', '⚠ Motor: ' + eng.error));
  if (mdlBusy) {
    const pct = mdl.pct || 0;
    const bar = el('div', 'prov-row');
    bar.innerHTML = '<progress max="100" value="' + pct + '" style="width:100%" aria-label="Progresso do download do modelo GGUF"></progress>' +
      '<span>Baixando ' + (mdl.filename || '') + '… ' + pct + '% (' + Math.round((mdl.downloaded || 0) / 1048576) + ' MB)</span>';
    card.appendChild(bar);
  }
  if (mdl.error) card.appendChild(el('div', 'prov-err', '⚠ Modelo: ' + mdl.error));

  const inst = st.installed_models || [];
  const avail = st.available_models || [];
  const instMap = new Map(inst.map(m => [m.filename, m]));
  const availMap = new Map(avail.map(m => [m.filename, m]));
  const allOptions = [];
  inst.forEach(m => allOptions.push({ filename: m.filename, installed: true, label: `✓ ${m.filename} (${m.size_mb} MB)`, meta: availMap.get(m.filename) || {} }));
  avail.filter(m => !instMap.has(m.filename)).forEach(m => allOptions.push({ filename: m.filename, installed: false, label: `⬇ ${m.label} (${m.size_label} · ${m.ram_label})`, meta: m }));

  if (allOptions.length) {
    const rowSel = el('div', 'key-line');
    rowSel.style.flexWrap = 'wrap';
    rowSel.style.gap = '6px';
    const sel = document.createElement('select');
    sel.style.flex = '1 1 180px';
    sel.style.minWidth = '0';
    sel.style.maxWidth = '100%';
    sel.setAttribute('aria-label', 'Selecionar ou baixar modelo GGUF');
    allOptions.forEach(opt => {
      const o = el('option', null, opt.label);
      o.value = opt.filename;
      if (opt.filename === st.selected_model) o.selected = true;
      sel.appendChild(o);
    });
    const actBtn = el('button', 'mini-btn', 'Trocar modelo');
    const hfLink = el('a', 'key-link', 'Hugging Face ↗');
    hfLink.target = '_blank'; hfLink.rel = 'noopener';
    const noteEl = el('div', 'prov-row');
    const syncSelUi = () => {
      const cur = allOptions.find(x => x.filename === sel.value) || allOptions[0];
      const isInst = !!(cur && cur.installed);
      const m = (cur && cur.meta) || {};
      actBtn.textContent = isInst ? 'Trocar modelo' : '⬇ Baixar';
      actBtn.className = 'mini-btn' + (isInst ? '' : ' key-save');
      actBtn.disabled = !isInst && mdlBusy;
      hfLink.href = m.page_url || 'https://huggingface.co/models?library=gguf';
      noteEl.textContent = m.note ? `${m.label || cur.filename}: ${m.note}` : `Arquivo local em ${st.modelos_dir || '~/.biazzitech/modelos'}.`;
    };
    sel.onchange = syncSelUi;
    actBtn.onclick = async () => {
      const cur = allOptions.find(x => x.filename === sel.value);
      if (!cur) return;
      if (cur.installed) {
        try { const d = await localRunnerAction('select_model', { model: cur.filename }); setStatus(d.message); } catch (e) { alert(e.message); }
      } else {
        const m = cur.meta || {};
        if (!confirm(`Baixar ${m.label || cur.filename} (${m.size_label || ''}) para a pasta de modelos?`)) return;
        try { const d = await localRunnerAction('download_model', { model: cur.filename }); setStatus(d.message); } catch (e) { alert(e.message); }
      }
    };
    rowSel.appendChild(sel);
    if (canAdmin()) rowSel.appendChild(actBtn);
    rowSel.appendChild(hfLink);
    card.appendChild(rowSel);
    card.appendChild(noteEl);
    syncSelUi();
  }

  if (canAdmin()) {
    const line = el('div', 'key-line');
    if (!st.engine_installed && !engBusy) {
      const ib = el('button', 'mini-btn key-save', '⬇ Instalar motor (~25 MB)');
      ib.onclick = async () => { try { const d = await localRunnerAction('install_engine'); setStatus(d.message); } catch (e) { alert(e.message); } };
      line.appendChild(ib);
    } else if (engBusy) {
      const cb = el('button', 'mini-btn danger', 'Cancelar motor');
      cb.onclick = async () => { try { await localRunnerAction('cancel_engine'); } catch (e) { alert(e.message); } };
      line.appendChild(cb);
    } else {
      const tb = el('button', 'mini-btn' + (st.running ? ' danger' : ' key-save'), st.running ? '⏹ Desligar Runner Local' : '▶ Ligar Runner Local');
      tb.onclick = async () => { try { const d = await localRunnerAction(st.running ? 'stop' : 'start', { model: st.selected_model }); setStatus(d.message); refreshModelMenus(); } catch (e) { alert(e.message); } };
      line.appendChild(tb);
    }
    const pb = el('button', 'mini-btn', '⚙ Propriedades');
    pb.title = 'Configurar perfil de hardware e parâmetros livres do llama-server';
    pb.onclick = () => openLocalRunnerPropsModal(st);
    line.appendChild(pb);
    if (mdlBusy) {
      const cbm = el('button', 'mini-btn danger', 'Cancelar download do modelo');
      cbm.onclick = async () => { try { await localRunnerAction('cancel_model'); } catch (e) { alert(e.message); } };
      line.appendChild(cbm);
    }
    card.appendChild(line);
  }

  if ((engBusy || mdlBusy) && !localRunnerPoll) {
    localRunnerPoll = setInterval(() => {
      const s2 = (lastProvidersData || {}).local_gguf_runner || {};
      const e2 = s2.engine_install || {};
      const m2 = s2.model_download || {};
      if (e2.state !== 'downloading' && e2.state !== 'extracting' && m2.state !== 'downloading') {
        clearInterval(localRunnerPoll); localRunnerPoll = null;
      }
      loadProviders(false);
    }, 2000);
  }
}

function openLocalRunnerPropsModal(st) {
  const old = document.getElementById('local-runner-props-modal');
  if (old) old.remove();
  const presets = st.presets || {};
  const cur = st.params || { preset: 'equilibrada', ctx_size: 6144, threads: 4, n_gpu_layers: 0, max_tokens: 1024, batch_size: 512, extra_args: '' };
  const overlay = document.createElement('div');
  overlay.id = 'local-runner-props-modal';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Propriedades do Runner Local (GGUF)');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.68);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px';
  const box = document.createElement('div');
  box.style.cssText = 'background:var(--panel,#1c212b);border:1px solid var(--border,#30363d);border-radius:12px;max-width:520px;width:100%;padding:16px 18px;color:var(--fg,#e6edf3);display:flex;flex-direction:column;gap:10px;max-height:90vh;overflow:auto';
  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px';
  hdr.innerHTML = '<strong>⚙ Propriedades do Runner Local (GGUF)</strong>';
  const xBtn = el('button', 'mini-btn', '✕');
  xBtn.setAttribute('aria-label', 'Fechar');
  xBtn.onclick = () => overlay.remove();
  hdr.appendChild(xBtn);
  box.appendChild(hdr);
  box.appendChild(el('div', 'prov-row', 'Escolha um perfil pronto ou ajuste os parâmetros livremente. Se o runner estiver ligado, ele reinicia aplicando na hora.'));

  const pSel = document.createElement('select');
  pSel.setAttribute('aria-label', 'Perfil de hardware');
  Object.keys(presets).forEach(k => {
    const o = el('option', null, presets[k].label || k);
    o.value = k;
    if (cur.preset === k) o.selected = true;
    pSel.appendChild(o);
  });
  const oCust = el('option', null, 'Personalizado (campo livre)');
  oCust.value = 'custom';
  if (cur.preset === 'custom' || !presets[cur.preset]) oCust.selected = true;
  pSel.appendChild(oCust);
  const pRow = el('label', 'prov-row', 'Perfil rápido: ');
  pRow.style.display = 'flex'; pRow.style.flexDirection = 'column'; pRow.style.gap = '4px';
  pRow.appendChild(pSel);
  box.appendChild(pRow);

  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px';
  const mkNum = (lbl, val, min, max) => {
    const w = document.createElement('label');
    w.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px';
    w.textContent = lbl;
    const inp = document.createElement('input');
    inp.type = 'number'; inp.min = String(min); inp.max = String(max); inp.value = String(val);
    inp.oninput = () => { pSel.value = 'custom'; };
    w.appendChild(inp);
    grid.appendChild(w);
    return inp;
  };
  const iCtx = mkNum('Contexto (-c, tokens)', cur.ctx_size, 512, 131072);
  const iThr = mkNum('Threads CPU (-t)', cur.threads, 1, 128);
  const iGpu = mkNum('Camadas GPU (-ngl, 0=CPU)', cur.n_gpu_layers, 0, 999);
  const iTok = mkNum('Máx. tokens resposta', cur.max_tokens, 64, 16384);
  const iBat = mkNum('Batch (-b)', cur.batch_size, 32, 8192);
  box.appendChild(grid);

  const wExt = document.createElement('label');
  wExt.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px';
  wExt.textContent = 'Argumentos extras (campo livre, ex.: --flash-attn --temp 0.6)';
  const iExt = document.createElement('input');
  iExt.type = 'text'; iExt.value = cur.extra_args || '';
  iExt.placeholder = '--flash-attn --mlock';
  iExt.oninput = () => { pSel.value = 'custom'; };
  wExt.appendChild(iExt);
  box.appendChild(wExt);

  pSel.onchange = () => {
    const pr = presets[pSel.value];
    if (!pr) return;
    iCtx.value = String(pr.ctx_size);
    iThr.value = String(pr.threads);
    iGpu.value = String(pr.n_gpu_layers);
    iTok.value = String(pr.max_tokens);
    iBat.value = String(pr.batch_size);
    iExt.value = pr.extra_args || '';
  };

  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:4px';
  const cancelB = el('button', 'mini-btn', 'Cancelar');
  cancelB.onclick = () => overlay.remove();
  const saveB = el('button', 'mini-btn key-save', 'Salvar e aplicar');
  saveB.onclick = async () => {
    saveB.disabled = true;
    try {
      const d = await localRunnerAction('set_params', {
        params: {
          preset: pSel.value,
          ctx_size: Number(iCtx.value),
          threads: Number(iThr.value),
          n_gpu_layers: Number(iGpu.value),
          max_tokens: Number(iTok.value),
          batch_size: Number(iBat.value),
          extra_args: iExt.value,
        }
      });
      setStatus(d.message);
      overlay.remove();
    } catch (e) {
      alert(e.message);
      saveB.disabled = false;
    }
  };
  foot.appendChild(cancelB);
  foot.appendChild(saveB);
  box.appendChild(foot);
  overlay.appendChild(box);
  overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
  document.body.appendChild(overlay);
}

function renderProviders(data) {
  const list = document.getElementById('providers-list');
  list.innerHTML = '';
  const hiddenCount = (data.providers || []).filter(p => p.hidden).length;
  const hb = document.getElementById('btn-show-hidden');
  if (hb) {
    hb.style.display = hiddenCount && canAdmin() ? '' : 'none';
    hb.textContent = showHiddenProviders ? 'Esconder removidos' : 'Mostrar removidos (' + hiddenCount + ')';
  }
  let n = 0;
  const rawList = (data.providers || []).slice();
  const topLocal = rawList.filter(p => p.kind === 'deglutidor' || p.id === 'local_gguf');
  const restProviders = rawList.filter(p => p.kind !== 'deglutidor' && p.id !== 'local_gguf');
  topLocal.concat(restProviders).forEach((p) => {
    if (p.hidden && !showHiddenProviders) return;
    const isTopLocal = p.kind === 'deglutidor' || p.id === 'local_gguf';
    const idx = p.kind === 'image' || isTopLocal || p.hidden ? -1 : n++;
    const cls = p.hidden ? 'off' : (!p.configured || p.disabled ? 'off' : (p.available ? 'ok' : 'wait'));
    const card = el('div', 'prov-card ' + cls);
    const head = el('div', 'prov-head');
    const title = el('strong', null, (idx < 0 ? '' : (idx + 1) + '. ') + p.label);
    if (p.kind === 'image') title.appendChild(el('span', 'kind-badge', 'imagem'));
    if (p.kind === 'deglutidor') title.appendChild(el('span', 'kind-badge', 'local'));
    if (p.kind === 'deglutidor') { renderDeglutidorCard(p, card, head, title); list.appendChild(card); return; }
    if (p.id === 'local_gguf') {
      title.appendChild(el('span', 'kind-badge', 'offline'));
      renderLocalRunnerCard(p, data.local_gguf_runner || {}, card, head, title);
      list.appendChild(card);
      return;
    }
    if (!p.custom && canAdmin() && !p.hidden) {
      const eb = el('button', 'mini-btn', '✎');
      eb.title = 'Editar: nome, modelo fixo, ligar/desligar, remover';
      eb.style.marginLeft = '6px';
      eb.onclick = () => providerEditForm(p, card);
      title.appendChild(eb);
    }
    head.appendChild(title);
    let state = 'ATIVO';
    if (p.hidden) state = 'REMOVIDO';
    else if (p.payment_policy === 'disabled') state = 'DESABILITADO · PAGAMENTO';
    else if (p.disabled) state = 'DESLIGADO';
    else if (!p.configured) state = p.local ? 'DESATIVADO' : 'SEM CHAVE';
    else if (!p.available) state = 'EM ESPERA' + (p.cooldown_seconds ? ' · volta em ' + fmtWait(p.cooldown_seconds) : '');
    head.appendChild(el('span', 'prov-state', state));
    card.appendChild(head);

    if (p.hidden) {
      card.appendChild(el('div', 'prov-row', 'Removido por você: fora do painel e do rodízio.'));
      const rb = el('button', 'mini-btn key-save', 'Restaurar');
      rb.onclick = async () => { try { const d = await providerEdit({ id: p.id, action: 'restore' }); setStatus(d.message); loadProviders(true); } catch (e) { alert(e.message); } };
      card.appendChild(rb);
      list.appendChild(card);
      return;
    }
    if (p.disabled) card.appendChild(el('div', 'prov-row', '⏸ Desligado por você: não participa do rodízio. Use ✎ para ligar de novo.'));
    if (p.payment_pending || p.payment_policy) {
      const polTxt = { last: 'por último no rodízio', disabled: 'desabilitado', keep: 'mantido na posição normal' }[p.payment_policy];
      card.appendChild(el('div', 'prov-err', '💳 Pediu pagamento/saldo' +
        (p.payment_message ? ' (“' + String(p.payment_message).slice(0, 140) + '”)' : '') +
        (p.payment_pending ? '. Está por último enquanto você não decide — o que prefere?' : ' — preferência: ' + polTxt + '.')));
      if (canAdmin()) {
        const holder = el('div');
        holder.appendChild(paymentPolicyButtons(p.id, p.label, () => loadProviders(true)));
        card.appendChild(holder);
      }
    }
    if (p.user_model) card.appendChild(row('Modelo fixo', p.user_model));

    if (!p.configured) {
      if (p.id === 'sdlocal') {
        card.appendChild(el('div', 'prov-row', 'Gerador de imagens offline (com LoRAs) desativado. Rode bat\\Instalar_SD_Local_IA.bat: ele analisa a placa de vídeo e instala a versão leve (SD 1.5) — e a pesada (SDXL), se a máquina aguentar.'));
      } else if (p.local) {
        card.appendChild(el('div', 'prov-row', 'IA local desativada. Rode bat\\Instalar_Ollama_IA.bat (analisa a máquina antes de instalar).'));
        const a = el('a', 'key-link', 'Baixar Ollama ↗');
        a.href = p.key_url; a.target = '_blank'; a.rel = 'noopener';
        card.appendChild(a);
      } else {
        card.appendChild(el('div', 'prov-row', 'Nenhuma chave encontrada' + (p.free_tier ? ' — este provedor tem plano grátis.' : ' — provedor pago (crédito pré-pago).')));
        if (canAdmin()) card.appendChild(keyEditor(p));
      }
    } else {
      if (p.custom) {
        card.appendChild(row('Usado para', (p.uses || ['texto']).map(u => u === 'imagens' ? 'imagens (Stable Diffusion)' : 'texto').join(' e ')));
      card.appendChild(row('Servidor', p.base_url || ''));
        card.appendChild(row('Modelo', p.custom_model || 'automático (o servidor escolhe/lista)'));
        card.appendChild(row('Chave', p.has_key ? (p.key_mask || '••••') : 'nenhuma'));
        card.appendChild(row('Posição', (lastProvidersData.custom_positions || {})[p.position] || p.position || ''));
        if (p.vision) card.appendChild(el('div', 'prov-row', '👁 enxerga imagens (usado pelo auxiliar de prompt)'));
        if (canAdmin()) {
          const line = el('div', 'key-line');
          const ed = el('button', 'mini-btn', 'Editar');
          ed.onclick = () => openCustomForm(p.id);
          const rm = el('button', 'mini-btn danger', 'Remover');
          rm.onclick = async () => {
            if (!confirm('Remover o provedor personalizado "' + p.label + '"?')) return;
            try { await customPost({ action: 'delete', id: p.id }); loadProviders(true); refreshModelMenus(); }
            catch (e) { alert(e.message); }
          };
          line.appendChild(ed); line.appendChild(rm);
          card.appendChild(line);
        }
      } else if (!p.local && canAdmin()) {
        const kr = row('Chave', p.key_mask || '••••');
        const tb = el('button', 'mini-btn', 'Trocar chave');
        tb.style.marginLeft = '8px';
        tb.onclick = () => {
          if (card.querySelector('.key-box')) return;
          card.insertBefore(keyEditor(p, true), kr.nextSibling);
        };
        kr.appendChild(tb);
        if (!p.instance) {
          // Mais uma chave do mesmo provedor (vira "Provedor #2", "#3"...)
          const ab = el('button', 'mini-btn', '+ Outra chave');
          ab.style.marginLeft = '6px';
          ab.title = 'Adicionar outra chave deste provedor ao rodízio';
          ab.onclick = () => {
            if (card.querySelector('.key-box')) return;
            const ok = confirm(
              'Atenção às políticas de uso\n\n' +
              'Ter mais de uma chave é normal em alguns casos (conta pessoal e do trabalho, projetos separados).\n' +
              'Mas criar várias contas no mesmo serviço só para somar limites gratuitos costuma VIOLAR os termos de uso, ' +
              'e o provedor pode bloquear TODAS as contas envolvidas.\n\n' +
              'A responsabilidade é sua. O rodízio espera ' + (lastProvidersData.key_delay || 5) +
              ' s entre o uso de uma chave e outra do mesmo provedor (ROUTER_KEY_DELAY).\n\nContinuar?');
            if (!ok) return;
            card.insertBefore(keyEditor(p, false, true), kr.nextSibling);
          };
          kr.appendChild(ab);
        }
        card.appendChild(kr);
      }
      if (p.reason) card.appendChild(row('Motivo', p.reason));
      if (p.note) card.appendChild(el('div', 'prov-err', '⚠ ' + p.note));
      const t = p.today || {};
      card.appendChild(row('Hoje', `${t.ok || 0} ok · ${t.errors || 0} erros` + (p.daily_limit ? ` · limite local ${p.daily_limit}` : '')));
      if (p.last_model) card.appendChild(row('Modelo', p.last_model));
      card.appendChild(row('Último sucesso', fmtTime(p.last_ok)));
      const rl = p.ratelimit || {};
      const remReq = rl['x-ratelimit-remaining-requests'] || rl['x-ratelimit-remaining'];
      const limReq = rl['x-ratelimit-limit-requests'] || rl['x-ratelimit-limit'];
      if (remReq) card.appendChild(row('Pedidos restantes (informado)', remReq + (limReq ? ' de ' + limReq : '')));
      if (rl['x-ratelimit-remaining-tokens']) card.appendChild(row('Tokens restantes', rl['x-ratelimit-remaining-tokens']));
      if (p.account) {
        const a = p.account;
        card.appendChild(row('Conta', (a.is_free_tier ? 'plano grátis' : 'com créditos') +
          (a.limit_remaining != null ? ' · restante ' + a.limit_remaining : '') +
          (a.usage_daily != null ? ' · uso hoje $' + a.usage_daily : '')));
      }
      if (p.last_error) {
        card.appendChild(el('div', 'prov-err', 'Último erro (' + fmtTime(p.last_error.at) + ', ' + (p.last_error.code || 'rede') + '): ' + (p.last_error.message || '').slice(0, 160)));
      }
      if (!p.available) {
        const b = el('button', 'mini-btn', 'Tentar de novo agora');
        b.onclick = () => resetProvider(p.id);
        card.appendChild(b);
      }
    }
    list.appendChild(card);
  });
}

// Editor de chave: link para criar a chave + campo para colar + salvar/remover
function keyEditor(p, isChange, isAdd) {
  const box = el('div', 'key-box');
  const a = el('a', 'key-link', (isChange || isAdd ? 'Abrir site da chave' : (p.free_tier ? 'Criar chave grátis' : 'Criar chave')) + ' ↗');
  a.href = p.key_url; a.target = '_blank'; a.rel = 'noopener';
  box.appendChild(a);
  if (isAdd) box.appendChild(el('div', 'policy-warn', 'Nova chave extra deste provedor: fica no FIM do rodízio (só é usada se todos os outros provedores falharem, ou quando você pedir um modelo deste serviço).'));
  if (p.key_hint) box.appendChild(el('div', 'prov-row', p.key_hint));

  const line = el('div', 'key-line');
  const inp = el('input');
  inp.type = 'password';
  inp.placeholder = isAdd ? 'Cole aqui a chave extra' : 'Cole aqui a chave ' + p.key_env;
  inp.autocomplete = 'off';
  inp.spellcheck = false;
  const save = el('button', 'mini-btn key-save', 'Salvar');
  line.appendChild(inp);
  line.appendChild(save);
  box.appendChild(line);

  const msg = el('div', 'key-msg');
  box.appendChild(msg);

  if (isChange) {
    const actions = el('div', 'key-line');
    const cancel = el('button', 'mini-btn', 'Cancelar');
    cancel.onclick = () => { box.remove(); };
    actions.appendChild(cancel);
    const rm = el('button', 'mini-btn danger', 'Remover chave');
    rm.onclick = async () => {
      if (!confirm('Remover a chave de ' + p.label + ' do ~/.env?')) return;
      await sendKey(p, { action: 'remove' }, msg, box);
    };
    actions.appendChild(rm);
    box.appendChild(actions);
  }

  const doSave = async () => {
    const key = inp.value.trim();
    if (!key) { msg.className = 'key-msg err'; msg.textContent = 'Cole a chave primeiro.'; return; }
    save.disabled = true;
    msg.className = 'key-msg'; msg.textContent = 'Testando a chave...';
    await sendKey(p, isAdd ? { key, action: 'add' } : { key }, msg, box);
    save.disabled = false;
  };
  save.onclick = doSave;
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') doSave(); });
  return box;
}

async function sendKey(p, payload, msg, box) {
  try {
    const r = await fetch('/api/providers/key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ provider: p.id }, payload))
    });
    const d = await r.json();
    msg.className = 'key-msg ' + (d.ok ? 'ok' : 'err');
    msg.textContent = d.message || (d.ok ? 'OK' : 'Falhou');
    if (d.ok) {
      box.querySelectorAll('input').forEach(i => i.value = '');
      setTimeout(() => { if (d.status) renderProviders(d.status); }, 1200);
    }
  } catch (e) {
    msg.className = 'key-msg err';
    msg.textContent = 'Erro: ' + e.message;
  }
}

// Não redesenha os cartões enquanto o usuário está digitando uma chave
function isEditingKey() {
  return [...document.querySelectorAll('.key-box input')].some(i => i.value || i === document.activeElement);
}

let lastProvidersData = {};
let customPositions = null;
let customUses = null;

async function customPost(body) {
  const r = await fetch('/api/custom-providers', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                  body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) { const e = new Error(d.message || ('HTTP ' + r.status)); e.data = d; throw e; }
  return d;
}

// Coloca os provedores personalizados nos menus de modelo (chat e auxiliar)
function refreshModelMenus() {
  const all = (lastProvidersData.providers || []).filter(p => p.custom);
  const customs = all.filter(p => (p.uses || ['texto']).includes('texto'));
  const imgSel = document.getElementById('img-provider');
  if (imgSel) {
    const cur = imgSel.value;
    [...imgSel.querySelectorAll('option[data-custom]')].forEach(o => o.remove());
    all.filter(p => (p.uses || []).includes('imagens')).forEach(p => {
      const o = el('option', null, '★ ' + p.label + ' (Stable Diffusion de outro PC)');
      o.value = p.id; o.dataset.custom = '1'; imgSel.appendChild(o);
    });
    if ([...imgSel.options].some(o => o.value === cur)) imgSel.value = cur;
  }
  const runner = (lastProvidersData && lastProvidersData.local_gguf_runner) || {};
  const runnerActive = !!(runner.engine_installed && runner.running);
  [['chat-model', ''], ['assist-model', 'vision-or-text']].forEach(([id]) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prevVal = sel.value;
    [...sel.querySelectorAll('option[data-custom], option[data-local-gguf]')].forEach(o => o.remove());
    if (runnerActive) {
      const o = el('option', null, '🖥️ Runner Local (' + (runner.selected_model || 'GGUF') + ', offline)');
      o.value = 'local_gguf/auto';
      o.dataset.localGguf = '1';
      sel.appendChild(o);
    }
    customs.forEach(p => {
      const o = el('option', null, '★ ' + p.label + ' (personalizado' + (id === 'assist-model' ? (p.vision ? ', vê imagens' : ', só texto') : '') + ')');
      o.value = p.id + '/auto';
      o.dataset.custom = '1';
      sel.appendChild(o);
    });
    if ([...sel.options].some(o => o.value === prevVal)) sel.value = prevVal;
  });
  filterModelMenus();
}

// Mostra nas listas só os modelos/geradores com chave funcionando e ativos (os em espera curta ficam marcados)
async function filterModelMenus() {
  const ids = ['chat-model', 'assist-model', 'img-provider'];
  const sels = ids.map(id => document.getElementById(id)).filter(Boolean);
  const values = [...new Set(sels.flatMap(sel => [...sel.options].map(o => o.value)).filter(v => v && v !== 'pollinations'))];
  let av = {};
  try {
    const r = await fetch('/api/models/availability?' + values.map(v => 'm=' + encodeURIComponent(v)).join('&'));
    av = (await r.json()).models || {};
  } catch (e) { return; }  // sem resposta: deixa as listas como estão
  sels.forEach(sel => {
    let selectedHidden = false;
    [...sel.options].forEach(o => {
      if (o.dataset.label === undefined) o.dataset.label = o.textContent;
      const a = av[o.value];
      if (!a) { o.hidden = false; o.disabled = false; return; }
      const keep = a.provider === null;  // "Automático" nunca some (sem ele a lista ficaria vazia no modo demo)
      o.hidden = o.disabled = !a.show && !keep;
      o.textContent = o.dataset.label + (a.show && a.waiting ? ' — em espera' : '') + (!a.show && keep ? ' — sem provedor ativo' : '');
      o.title = a.reason || '';
      if (!a.show && o.selected) selectedHidden = true;
    });
    if (selectedHidden) {
      const first = [...sel.options].find(o => !o.hidden);
      if (first) { sel.value = first.value; sel.dispatchEvent(new Event('change')); }
    }
  });
}

async function openCustomForm(editId) {
  const slot = document.getElementById('custom-form-slot');
  slot.innerHTML = '';
  let positions = customPositions;
  let existing = null;
  try {
    const d = await (await fetch('/api/custom-providers')).json();
    positions = customPositions = d.positions || {};
    customUses = d.uses || null;
    existing = (d.providers || []).find(c => c.id === editId) || null;
  } catch (e) {}
  const f = el('div', 'acc-section custom-form');
  f.appendChild(el('h3', null, existing ? 'Editar provedor personalizado' : 'Novo provedor personalizado'));
  f.appendChild(el('div', 'prov-row', 'Texto: qualquer servidor compatível com a API da OpenAI — Ollama de outro PC (http://IP:11434/v1), LM Studio (http://localhost:1234/v1), vLLM/SGLang, um modelo aberto hospedado. Imagens: um Stable Diffusion de outro PC com a API WebUI ligada — stable-diffusion.cpp (http://IP:1234), AUTOMATIC1111/Forge com --api (http://IP:7860); os modelos e LoRAs dele aparecem na aba Imagens.'));
  const mk = (label, input) => { const l = el('div', 'key-line'); const t = el('label', null, label); t.style.minWidth = '120px'; l.appendChild(t); l.appendChild(input); f.appendChild(l); return input; };
  const uses = el('select');
  Object.entries(customUses || { texto: 'Texto', imagens: 'Imagens', ambos: 'Os dois' }).forEach(([k, v]) => { const o = el('option', null, v); o.value = k; uses.appendChild(o); });
  uses.value = existing ? (existing.uses || 'texto') : 'texto';
  mk('Usar para', uses);
  const name = mk('Nome', el('input')); name.placeholder = 'ex.: Ollama do PC da sala / SD do Fulano'; name.value = existing ? existing.label : '';
  const base = mk('URL do servidor', el('input')); base.placeholder = 'ex.: http://192.168.0.20:11434/v1'; base.value = existing ? existing.base : '';
  const key = mk('Chave (opcional)', el('input')); key.type = 'password'; key.autocomplete = 'off';
  key.placeholder = existing && existing.has_key ? '(manter a atual)' : 'deixe vazio se o servidor não pede chave';
  const modelSel = el('select');
  const optAuto = el('option', null, 'automático (primeiro modelo do servidor)'); optAuto.value = ''; modelSel.appendChild(optAuto);
  if (existing && existing.model) { const o = el('option', null, existing.model); o.value = existing.model; modelSel.appendChild(o); modelSel.value = existing.model; }
  mk('Modelo', modelSel);
  const pos = el('select');
  Object.entries(positions || {}).forEach(([k, v]) => { const o = el('option', null, v); o.value = k; pos.appendChild(o); });
  pos.value = existing ? existing.position : 'antes_locais';
  mk('Posição no rodízio', pos);
  const syncUses = () => {
    const txt = uses.value !== 'imagens';
    pos.parentNode.style.display = txt ? '' : 'none';
    base.placeholder = txt ? 'ex.: http://192.168.0.20:11434/v1' : 'ex.: http://192.168.0.20:7860';
    key.placeholder = existing && existing.has_key ? '(manter a atual)'
      : (txt ? 'deixe vazio se o servidor não pede chave' : 'vazio, a --api-key do sd-server ou usuario:senha do --api-auth');
  };
  uses.onchange = () => { syncUses(); visionLabel.style.display = uses.value === 'imagens' ? 'none' : ''; };
  const checks = el('div', 'key-line');
  const cb = (txt, val) => { const l = el('label'); const c = el('input'); c.type = 'checkbox'; c.checked = !!val; l.appendChild(c); l.appendChild(document.createTextNode(' ' + txt)); checks.appendChild(l); return c; };
  const vision = cb('enxerga imagens (pode ser usado pelo auxiliar com referências)', existing && existing.vision);
  const visionLabel = vision.parentNode;
  const paid = cb('é pago', existing && existing.paid);
  const skip = cb('salvar mesmo se não conectar agora', false);
  const rmKey = existing && existing.has_key ? cb('remover a chave', false) : null;
  f.appendChild(checks);
  syncUses(); visionLabel.style.display = uses.value === 'imagens' ? 'none' : '';
  const msg = el('div', 'key-msg');
  const btns = el('div', 'key-line');
  const test = el('button', 'mini-btn', 'Testar conexão e listar modelos');
  test.onclick = async () => {
    msg.className = 'key-msg'; msg.textContent = 'Testando...';
    try {
      const d = await customPost({ action: 'test', base: base.value, key: key.value, id: existing && existing.id, uses: uses.value });
      base.value = d.base;
      const cur = modelSel.value;
      [...modelSel.options].slice(1).forEach(o => o.remove());
      (d.models || []).forEach(m => { const o = el('option', null, m); o.value = m; modelSel.appendChild(o); });
      if (cur && [...modelSel.options].some(o => o.value === cur)) modelSel.value = cur;
      msg.className = 'key-msg ok'; msg.textContent = d.message;
    } catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; }
  };
  const save = el('button', 'mini-btn key-save', 'Salvar');
  save.onclick = async () => {
    msg.className = 'key-msg'; msg.textContent = 'Salvando...';
    try {
      const d = await customPost({ action: 'save', id: existing && existing.id, label: name.value, base: base.value,
        key: key.value, model: modelSel.value, position: pos.value, vision: vision.checked, paid: paid.checked,
        skip_test: skip.checked, remove_key: rmKey ? rmKey.checked : false, uses: uses.value });
      msg.className = 'key-msg ok'; msg.textContent = d.message;
      setTimeout(() => { slot.innerHTML = ''; loadProviders(true); }, 800);
    } catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; }
  };
  const cancel = el('button', 'mini-btn', 'Cancelar');
  cancel.onclick = () => { slot.innerHTML = ''; };
  btns.appendChild(test); btns.appendChild(save); btns.appendChild(cancel);
  f.appendChild(btns);
  f.appendChild(msg);
  slot.appendChild(f);
  name.focus();
}

// ================= MODO DEMO (instalação sem chaves) =================
let demoState = null;

async function refreshDemo() {
  try { demoState = await (await fetch('/api/demo')).json(); } catch (e) { return; }
  if (!demoState || !demoState.ok) return;
  const chat = document.getElementById('demo-chat');
  const img = document.getElementById('demo-img');
  chat.innerHTML = ''; img.innerHTML = '';
  chat.style.display = demoState.demo ? '' : 'none';
  if (demoState.demo) {
    chat.appendChild(el('strong', null, '🎮 Modo demo: nenhum provedor de texto com chave ainda.'));
    chat.appendChild(el('div', null, 'As imagens já funcionam (Flux/Pollinations sem chave). Para o chat, o auxiliar de prompt e a memória, crie uma chave GRÁTIS — leva uns 2 minutos e não pede cartão:'));
    const ol = el('ol');
    (demoState.free_keys || []).forEach(k => {
      const li = el('li');
      const a = el('a', null, k.label + ' ↗'); a.href = k.url; a.target = '_blank'; a.rel = 'noopener';
      li.appendChild(a);
      li.appendChild(document.createTextNode(' — entre com sua conta, crie a chave e copie.'));
      ol.appendChild(li);
    });
    chat.appendChild(ol);
    const row = el('div', 'assist-row');
    const go = el('button', 'mini-btn key-save', 'Colar a chave na aba Provedores');
    go.onclick = () => { const b = document.querySelector('.tab-btn[data-tab="config"]'); if (b) b.click(); switchConfigTab('providers'); };
    row.appendChild(go);
    row.appendChild(el('span', 'ref-name', 'Sem internet ou sem conta? Use uma IA no próprio PC: Ollama (bat\\Instalar_Ollama_IA.bat), se a máquina aguentar.'));
    chat.appendChild(row);
  }
  img.style.display = demoState.image_key ? 'none' : '';
  if (!demoState.image_key) {
    img.appendChild(el('span', null, '🎮 Imagens em modo demo: o Flux/Pollinations gera sem chave, com marca d\'água e limite menor (só os modelos Flux e Turbo). '));
    const a = el('a', null, 'Chave grátis do Pollinations ↗'); a.href = demoState.pollinations_url; a.target = '_blank'; a.rel = 'noopener';
    img.appendChild(a);
    if (demoState.demo) img.appendChild(el('span', null, ' · O auxiliar de prompt precisa de uma chave de texto (veja a aba Código & Lore).'));
  }
}

// Recursos de IA ativos? (há provedor de texto disponível e não está em modo demo)
window.btAiActive = function () {
  if (demoState && demoState.demo) return false;
  const list = (lastProvidersData && lastProvidersData.providers) || null;
  if (!list) return true; // lista ainda não carregou: deixa tentar
  if (window.btAiDisabled && window.btAiDisabled()) return false;
  return list.some(p => p.available && p.kind !== 'image' && p.kind !== 'deglutidor');
};

// Abre o Auxiliar de Código & Lore e pergunta sobre um trecho (menu de contexto do editor de texto)
window.btAskAssistant = function (text) {
  const b = document.querySelector('.tab-btn[data-tab="chat"]');
  if (b) b.click();
  const input = document.getElementById('chat-input');
  if (!input) return;
  const t = String(text || '').trim().slice(0, 4000);
  input.value = `Pesquise e explique este trecho (contexto, significado, referências e coerência com a lore, se houver):\n\n"${t}"`;
  input.focus();
  setTimeout(() => sendChat(), 50);
};

async function loadProviders(refresh) {
  if (isEditingKey()) return;
  try {
    const r = await fetch('/api/providers' + (refresh ? '?refresh=1' : ''));
    const d = await r.json();
    lastProvidersData = d;
    refreshModelMenus();
    refreshDemo();
    renderProviders(d);
    const active = (d.providers || []).filter(p => p.available && p.kind !== 'image' && p.kind !== 'deglutidor').map(p => p.id);
    document.getElementById('keys-txt').textContent =
      'Ativos: ' + (active.length ? active.join(', ') : 'nenhum') + ' | Porta: ' + location.port;
    if (window.btUpdateAiBadge) window.btUpdateAiBadge();
  } catch (e) {}
}

async function resetProvider(id) {
  await fetch('/api/providers/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: id })
  });
  loadProviders(true);
}

function refreshKeys() { loadProviders(false); }

// ================= QUADRINHOS: modelos de página, onomatopeias, vazamento =================
let comicLayouts = null;        // {page, layouts: [{id, name, count, panels: [{n, poly, aspect}]}]}

async function loadLayouts(force = false, selectId = null) {
  if (comicLayouts && !force) return comicLayouts;
  try {
    const r = await fetch('/api/comic/layouts');
    if (!r.ok) return null;
    comicLayouts = await r.json();
    const sel = document.getElementById('comic-layout');
    const prev = selectId !== null ? selectId : sel.value;
    [...sel.options].slice(2).forEach(o => o.remove());
    comicLayouts.layouts.forEach(l => { const o = el('option', null, l.name + ' (' + l.count + ')'); o.value = l.id; sel.appendChild(o); });
    if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
    onLayoutChange();
  } catch (e) {}
  return comicLayouts;
}

function layoutById(id) {
  return comicLayouts && id ? comicLayouts.layouts.find(l => l.id === id) || null : null;
}

function drawLayoutThumb(canvas, lay) {
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
  if (!lay || !comicLayouts) {
    g.fillStyle = '#999'; g.font = '20px sans-serif'; g.textAlign = 'center';
    g.fillText(canvas.parentNode && document.getElementById('comic-layout').value === 'auto' ? '?' : '–', canvas.width / 2, canvas.height / 2 + 7);
    return;
  }
  const k = canvas.width / comicLayouts.page.width;
  lay.panels.forEach(p => {
    g.beginPath();
    p.poly.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k));
    g.closePath(); g.fillStyle = '#d6e4f5'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#000'; g.stroke();
  });
}

function onLayoutChange() {
  const lay = layoutById(document.getElementById('comic-layout').value);
  drawLayoutThumb(document.getElementById('layout-preview'), lay);
  const delBtn = document.getElementById('layout-del-btn');
  if (delBtn) delBtn.style.display = lay && lay.custom ? '' : 'none';
  const sbtn = document.getElementById('assist-single');
  if (sbtn) sbtn.textContent = (lay && lay.count > 1) ? ('✨ Gerar prompts (' + lay.count + ' quadros)') : '✨ Gerar prompt';
}

async function onLayoutFile(input) {
  const f = input.files && input.files[0];
  input.value = '';
  if (!f) return;
  const defName = (f.name || 'meu_modelo').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const name = prompt_('Nome para este modelo de página:', defName || 'Meu modelo');
  if (!name) return;
  try {
    const rawUrl = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(new Error('Falha ao ler arquivo'));
      fr.readAsDataURL(f);
    });
    // Converte qualquer formato (BMP/JPG/WEBP/PNG do Paint) em PNG normalizado
    const im = await loadImg(rawUrl);
    const maxSide = 720;
    const sc = Math.min(1, maxSide / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
    const c = document.createElement('canvas');
    c.width = Math.max(16, Math.round(im.naturalWidth * sc));
    c.height = Math.max(16, Math.round(im.naturalHeight * sc));
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, 0, 0, c.width, c.height);
    const r = await fetch('/api/comic/layouts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'import', name: name.trim(), data_url: c.toDataURL('image/png') })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    await loadLayouts(true, d.layout.id);
    setStatus(d.message);
  } catch (e) {
    alert('Não deu para importar o modelo: ' + e.message);
  }
}

async function deleteCurrentLayout() {
  const lay = layoutById(document.getElementById('comic-layout').value);
  if (!lay || !lay.custom) return;
  if (!confirm('Excluir o modelo personalizado "' + lay.name + '"?')) return;
  try {
    const r = await fetch('/api/comic/layouts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id: lay.id })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    await loadLayouts(true, 'auto');
    setStatus(d.message);
  } catch (e) {
    alert('Erro ao excluir modelo: ' + e.message);
  }
}

const SFX_STYLES = { hachurado: 'Hachurado', explosao: 'Explosão', tremido: 'Tremido', neutro: 'Simples' };
const SFX_POS = { left: 'esquerda', right: 'direita', top: 'em cima', bottom: 'embaixo', center: 'centro',
                  'top-left': 'sup. esquerdo', 'top-right': 'sup. direito', 'bottom-left': 'inf. esquerdo', 'bottom-right': 'inf. direito' };

// Onomatopeias e "vaza do quadro" editáveis em cada quadro do plano
function panelExtras(pn) {
  const box = el('div');
  pn.sfx = pn.sfx || [];
  const list = el('div');
  const mkSel = (opts, val, on) => {
    const s = el('select');
    Object.entries(opts).forEach(([k, v]) => { const o = el('option', null, v); o.value = k; s.appendChild(o); });
    s.value = val; s.onchange = () => on(s.value); return s;
  };
  const draw = () => {
    list.innerHTML = '';
    pn.sfx.forEach((s, i) => {
      const line = el('div', 'sfx-line');
      const t = el('input'); t.value = s.text; t.placeholder = 'SOC!'; t.oninput = () => { s.text = t.value; };
      line.appendChild(t);
      line.appendChild(mkSel(SFX_STYLES, s.style, v => { s.style = v; }));
      line.appendChild(mkSel(SFX_POS, s.position, v => { s.position = v; }));
      line.appendChild(mkSel({ s: 'P', m: 'M', l: 'G' }, s.size, v => { s.size = v; }));
      const x = el('button', 'mini-btn danger', '×'); x.title = 'Remover efeito';
      x.onclick = () => { pn.sfx.splice(i, 1); draw(); };
      line.appendChild(x);
      list.appendChild(line);
    });
  };
  draw();
  const flags = el('div', 'panel-flags');
  const add = el('button', 'mini-btn', '+ Onomatopeia');
  add.onclick = () => { pn.sfx.push({ text: 'POW!', style: 'explosao', position: 'right', size: 'm', angle: -8 }); draw(); };
  const bl = el('label');
  const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!pn.bleed; cb.onchange = () => { pn.bleed = cb.checked; };
  bl.appendChild(cb); bl.appendChild(document.createTextNode(' vaza do quadro (fica por cima dos vizinhos na montagem)'));
  flags.appendChild(add); flags.appendChild(bl);
  if (pn.layout_note) flags.appendChild(el('span', 'ref-name', '📐 ' + pn.layout_note));
  box.appendChild(list); box.appendChild(flags);
  return box;
}

function polyPath(g, poly, scale = 1, cx = 0, cy = 0) {
  g.beginPath();
  poly.forEach(([x, y], i) => {
    const px = cx + (x - cx) * scale, py = cy + (y - cy) * scale;
    i ? g.lineTo(px, py) : g.moveTo(px, py);
  });
  g.closePath();
}

function bboxOf(poly) {
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, cx: xs.reduce((a, b) => a + b) / xs.length,
           cy: ys.reduce((a, b) => a + b) / ys.length };
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

// Maior retângulo interno de um quadro (4 cantos inclinados ou N cantos côncavos vindos do Paint)
function innerBox(poly) {
  const b = bboxOf(poly);
  if (poly.length === 4) {
    const [tl, tr, br, bl] = poly;
    const x = Math.max(tl[0], bl[0]), r = Math.min(tr[0], br[0]);
    const y = Math.max(tl[1], tr[1]), bt = Math.min(bl[1], br[1]);
    if (r > x + 20 && bt > y + 20) return { x, y, w: r - x, h: bt - y, cx: (x + r) / 2, cy: (y + bt) / 2 };
  }
  const N = 24, cw = b.w / N, ch = b.h / N;
  if (cw < 1 || ch < 1) return b;
  const h = new Array(N).fill(0);
  let best = { area: 0, x: b.x + b.w * 0.15, y: b.y + b.h * 0.15, w: b.w * 0.7, h: b.h * 0.7 };
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      h[c] = pointInPoly(b.x + (c + 0.5) * cw, b.y + (r + 0.5) * ch, poly) ? h[c] + 1 : 0;
    }
    for (let c1 = 0; c1 < N; c1++) {
      let minH = h[c1];
      for (let c2 = c1; c2 < N && minH > 0; c2++) {
        if (h[c2] < minH) minH = h[c2];
        const wPx = (c2 - c1 + 1) * cw, hPx = minH * ch, area = wPx * hPx;
        if (area > best.area) best = { area, x: b.x + c1 * cw, y: b.y + (r - minH + 1) * ch, w: wPx, h: hPx };
      }
    }
  }
  return { x: best.x, y: best.y, w: best.w, h: best.h, cx: best.x + best.w / 2, cy: best.y + best.h / 2 };
}

function drawCover(g, im, b) {
  const s = Math.max(b.w / im.naturalWidth, b.h / im.naturalHeight);
  const sw = b.w / s, sh = b.h / s;
  g.drawImage(im, (im.naturalWidth - sw) / 2, (im.naturalHeight - sh) / 2, sw, sh, b.x, b.y, b.w, b.h);
}

function hatchPattern(g) {
  const c = document.createElement('canvas'); c.width = c.height = 10;
  const h = c.getContext('2d');
  h.fillStyle = '#fff'; h.fillRect(0, 0, 10, 10);
  h.strokeStyle = '#111'; h.lineWidth = 2.2;
  h.beginPath(); h.moveTo(-2, 12); h.lineTo(12, -2); h.moveTo(-2, 2); h.lineTo(2, -2); h.moveTo(8, 12); h.lineTo(12, 8); h.stroke();
  return g.createPattern(c, 'repeat');
}

// Letreiro de onomatopeia sobre o quadro (estilos: hachurado, explosão, tremido, simples)
function drawSfx(g, s, b) {
  const text = (s.text || '').toUpperCase();
  const font = px => `900 ${Math.round(px)}px Impact, "Arial Black", sans-serif`;
  // tamanho pedido, reduzido se a palavra não couber em ~85% da largura do quadro
  let size = { s: 0.12, m: 0.18, l: 0.26 }[s.size] * Math.min(b.w, b.h * 1.4);
  g.font = font(size);
  const fit = (b.w * 0.85) / Math.max(1, g.measureText(text).width * (s.style === 'explosao' ? 1.6 : 1.15));
  if (fit < 1) size *= fit;
  g.font = font(size);
  const w = g.measureText(text).width;
  // meia-largura/altura ocupadas (com contorno ou explosão), para manter o efeito dentro do quadro
  const hw = (s.style === 'explosao' ? w * 0.75 + size * 0.3 : w / 2 + size * 0.2) + 6;
  const hh = (s.style === 'explosao' ? size * 1.05 : size * 0.65) + 6;
  const L = b.x + hw, R = b.x + b.w - hw, T = b.y + hh, B = b.y + b.h - hh;
  const mid = (lo, hi) => lo > hi ? (lo + hi) / 2 : null;
  const px = { left: L, right: R, 'top-left': L, 'bottom-left': L, 'top-right': R, 'bottom-right': R }[s.position] ?? b.cx;
  const py = { top: T, bottom: B, 'top-left': T, 'top-right': T, 'bottom-left': B, 'bottom-right': B }[s.position] ?? b.cy;
  const clamp = (v, lo, hi) => mid(lo, hi) ?? Math.min(Math.max(v, lo), hi);
  const pos = [clamp(px, L, R), clamp(py, T, B)];
  g.save();
  g.translate(pos[0], pos[1]);
  g.rotate((s.angle || (s.style === 'tremido' ? 0 : -8)) * Math.PI / 180);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  if (s.style === 'explosao') {
    g.beginPath();
    const rx = w * 0.75 + size * 0.3, ry = size * 1.05, spikes = 14;
    for (let i = 0; i < spikes * 2; i++) {
      const a = Math.PI * i / spikes, r = i % 2 ? 0.62 : 1;
      i ? g.lineTo(Math.cos(a) * rx * r, Math.sin(a) * ry * r) : g.moveTo(Math.cos(a) * rx * r, Math.sin(a) * ry * r);
    }
    g.closePath(); g.fillStyle = '#ffe14d'; g.fill(); g.lineWidth = size * 0.06; g.strokeStyle = '#111'; g.stroke();
  }
  const paint = (dx, dy, fill, str = text) => {
    g.lineWidth = size * 0.32; g.strokeStyle = '#fff'; g.strokeText(str, dx, dy);
    g.lineWidth = size * 0.14; g.strokeStyle = '#111'; g.strokeText(str, dx, dy);
    g.fillStyle = fill; g.fillText(str, dx, dy);
  };
  if (s.style === 'tremido') {
    // letra por letra, sacudidas, com um "rastro" apagado ao lado
    // contornos de todas as letras primeiro, depois o miolo (um contorno não cobre a letra vizinha)
    const letters = [];
    let x = -w / 2;
    [...text].forEach((ch, i) => { const cw = g.measureText(ch).width; letters.push([ch, x + cw / 2, i]); x += cw; });
    const each = fn => letters.forEach(([ch, cx, i]) => {
      g.save(); g.translate(cx, (i % 2 ? -1 : 1) * size * 0.07); g.rotate((i % 2 ? 6 : -6) * Math.PI / 180); fn(ch); g.restore();
    });
    each(ch => { g.globalAlpha = 0.25; g.fillStyle = '#ffd23f'; g.fillText(ch, -size * 0.1, 0); g.globalAlpha = 1; });
    each(ch => { g.lineWidth = size * 0.32; g.strokeStyle = '#fff'; g.strokeText(ch, 0, 0); });
    each(ch => { g.lineWidth = size * 0.14; g.strokeStyle = '#111'; g.strokeText(ch, 0, 0); });
    each(ch => { g.fillStyle = '#ffd23f'; g.fillText(ch, 0, 0); });
  } else if (s.style === 'hachurado') {
    paint(0, 0, hatchPattern(g));
  } else if (s.style === 'explosao') {
    paint(0, 0, '#e8301c');
  } else {
    paint(0, 0, '#ffd23f');
  }
  g.restore();
}

// Monta a página no modelo escolhido: quadros recortados no formato, vazamentos por cima, onomatopeias por último
async function montageLayout(btn) {
  const lay = layoutById(currentPlan.layout);
  const W = comicLayouts.page.width, H = comicLayouts.page.height;
  btn.disabled = true;
  try {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = document.getElementById('img-provider').value === 'pollinations';
    const slots = lay.panels.map((slot, i) => ({ slot, pn: currentPlan.panels[i] }));
    const imgs = await Promise.all(slots.map(s => s.pn && s.pn.result ? loadImg(s.pn.result.data_url) : null));
    const order = slots.map((s, i) => i).sort((a, b) => (slots[a].pn && slots[a].pn.bleed ? 1 : 0) - (slots[b].pn && slots[b].pn.bleed ? 1 : 0));
    for (const i of order) {
      const { slot, pn } = slots[i];
      const b = bboxOf(slot.poly);
      const bleed = pn && pn.bleed;
      const k = bleed ? 1.06 : 1;
      const bb = bleed ? { x: b.cx - b.w * k / 2, y: b.cy - b.h * k / 2, w: b.w * k, h: b.h * k, cx: b.cx, cy: b.cy } : b;
      g.save();
      polyPath(g, slot.poly, k, b.cx, b.cy);
      if (bleed) { g.lineWidth = 22; g.strokeStyle = '#fff'; g.stroke(); }
      g.clip();
      if (imgs[i]) drawCover(g, imgs[i], bb);
      else { g.fillStyle = '#eef1f5'; g.fillRect(bb.x, bb.y, bb.w, bb.h); }
      g.restore();
      polyPath(g, slot.poly, k, b.cx, b.cy);
      g.lineWidth = 7; g.strokeStyle = '#000'; g.stroke();
    }
    if ((currentPlan.sfx_mode || 'overlay') === 'overlay') {
      slots.forEach(({ slot, pn }) => (pn && pn.sfx || []).forEach(s => drawSfx(g, s, innerBox(slot.poly))));
    }
    const dataUrl = c.toDataURL('image/png');
    const r = await fetch('/api/image/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: dataUrl, label: 'pagina_' + lay.id, prompt: currentPlan.instruction || '' }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    prependGalleryCard(d, currentPlan.instruction || 'página');
    const missing = slots.filter(s => !(s.pn && s.pn.result)).length;
    setStatus('Página "' + lay.name + '" montada' + (missing ? ' (' + missing + ' quadro(s) ainda vazios)' : '') + ' e salva em ' + d.saved_path);
  } catch (e) {
    alert('Não deu para montar a página: ' + e.message);
  } finally { btn.disabled = false; }
}

// ================= FICHAS DE PERSONAGEM =================
let charList = [];
const selectedChars = new Set();
const autoChars = new Set();

async function loadCharacters() {
  try {
    const r = await fetch('/api/characters');
    if (!r.ok) return;
    charList = (await r.json()).characters || [];
  } catch (e) { return; }
  [...selectedChars].forEach(id => { if (!charList.some(c => c.id === id)) selectedChars.delete(id); });
  renderCharChips();
  renderCharList();
  detectCharsSoon();
}

function renderCharChips() {
  const box = document.getElementById('char-chips');
  if (!box) return;
  box.innerHTML = '';
  if (!charList.length) { box.appendChild(el('span', 'ref-name', 'nenhuma ficha ainda')); return; }
  charList.forEach(c => {
    const on = selectedChars.has(c.id) || autoChars.has(c.id);
    const chip = el('span', 'char-chip' + (on ? ' on' : ''));
    const im = el('img'); if (c.image_urls && c.image_urls[0]) im.src = c.image_urls[0]; chip.appendChild(im);
    chip.appendChild(document.createTextNode(c.name));
    if (autoChars.has(c.id) && !selectedChars.has(c.id)) chip.appendChild(el('span', 'auto', '(citado)'));
    chip.title = on ? 'Vai para o auxiliar. Clique para tirar' : 'Clique para usar nesta cena';
    chip.onclick = () => {
      if (selectedChars.has(c.id)) selectedChars.delete(c.id);
      else if (autoChars.has(c.id)) { autoChars.delete(c.id); }
      else selectedChars.add(c.id);
      renderCharChips();
    };
    box.appendChild(chip);
  });
}

let detectTimer = null;
function detectCharsSoon() {
  clearTimeout(detectTimer);
  detectTimer = setTimeout(async () => {
    if (!charList.length) return;
    const text = document.getElementById('img-input').value + '\n' + document.getElementById('assist-text').value;
    try {
      const r = await fetch('/api/characters', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                 body: JSON.stringify({ action: 'detect', text }) });
      const d = await r.json();
      autoChars.clear(); (d.ids || []).forEach(id => autoChars.add(id));
      renderCharChips();
    } catch (e) {}
  }, 600);
}
document.getElementById('img-input').addEventListener('input', () => { if (document.getElementById('assist-on').checked) detectCharsSoon(); });
document.getElementById('assist-text').addEventListener('input', detectCharsSoon);

function openCharacters(prefill) {
  document.getElementById('char-overlay').style.display = 'flex';
  loadCharacters().then(() => { if (prefill) openCharForm(null, prefill); });
}
function closeCharacters() {
  const o = document.getElementById('char-overlay');
  if (o) o.style.display = 'none';
}

function renderCharList() {
  const box = document.getElementById('char-list');
  if (!box) return;
  box.innerHTML = '';
  if (!charList.length) { box.appendChild(el('div', 'ref-name', 'Nenhuma ficha. Clique em "+ Nova ficha" ou salve um personagem de um plano do auxiliar.')); return; }
  charList.forEach(c => {
    const card = el('div', 'char-card');
    const title = el('strong', null, c.name + (c.aliases && c.aliases.length ? ' (' + c.aliases.join(', ') + ')' : ''));
    card.appendChild(title);
    const th = el('div', 'thumbs');
    (c.image_urls || []).forEach(u => { const im = el('img'); im.src = u; th.appendChild(im); });
    card.appendChild(th);
    card.appendChild(el('div', 'look', c.look || '(sem descrição: o auxiliar descreve pelas imagens)'));
    const line = el('div', 'key-line');
    const ed = el('button', 'mini-btn', 'Editar'); ed.onclick = () => openCharForm(c);
    const use = el('button', 'mini-btn', selectedChars.has(c.id) ? 'Na cena ✓' : 'Usar na cena');
    use.onclick = () => { selectedChars.has(c.id) ? selectedChars.delete(c.id) : selectedChars.add(c.id); renderCharChips(); renderCharList(); };
    const rm = el('button', 'mini-btn danger', 'Apagar');
    rm.onclick = async () => {
      if (!confirm('Apagar a ficha de ' + c.name + ' (e as imagens dela)?')) return;
      try { await charPost({ action: 'delete', id: c.id }); selectedChars.delete(c.id); loadCharacters(); }
      catch (e) { alert(e.message); }
    };
    line.appendChild(ed); line.appendChild(use); line.appendChild(rm);
    card.appendChild(line);
    box.appendChild(card);
  });
}

async function charPost(body) {
  const r = await fetch('/api/characters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}

function openCharForm(c, prefill) {
  const slot = document.getElementById('char-form-slot');
  slot.innerHTML = '';
  c = c || null;
  const f = el('div', 'char-form');
  f.appendChild(el('strong', null, c ? 'Editar ficha' : 'Nova ficha'));
  const name = el('input'); name.placeholder = 'Nome (ex.: Kael)'; name.value = c ? c.name : (prefill && prefill.name) || '';
  const aliases = el('input'); aliases.placeholder = 'Apelidos, separados por vírgula (ex.: o mestre, capitão)'; aliases.value = c ? (c.aliases || []).join(', ') : '';
  const look = el('textarea'); look.placeholder = 'Aparência em inglês, como vai no prompt (ex.: young man, spiky silver hair, scar over left eye, black armor with gold trim...). Pode deixar o auxiliar escrever pelas imagens.';
  look.value = c ? c.look || '' : (prefill && prefill.look) || '';
  const notes = el('textarea'); notes.placeholder = 'Notas (opcional): personalidade, idade, o que nunca muda...'; notes.style.minHeight = '40px';
  notes.value = c ? c.notes || '' : '';
  const keep = c ? [...(c.images || [])] : [];
  const removed = [];
  const added = [];
  const th = el('div', 'thumbs');
  const drawThumbs = () => {
    th.innerHTML = '';
    keep.forEach((n, i) => {
      const w = el('span', 'thumb-wrap'); const im = el('img'); im.src = '/api/characters/img/' + n;
      const x = el('button', null, '×'); x.onclick = () => { removed.push(n); keep.splice(i, 1); drawThumbs(); };
      w.appendChild(im); w.appendChild(x); th.appendChild(w);
    });
    added.forEach((u, i) => {
      const w = el('span', 'thumb-wrap'); const im = el('img'); im.src = u;
      const x = el('button', null, '×'); x.onclick = () => { added.splice(i, 1); drawThumbs(); };
      w.appendChild(im); w.appendChild(x); th.appendChild(w);
    });
  };
  drawThumbs();
  const file = el('input'); file.type = 'file'; file.multiple = true; file.accept = 'image/png,image/jpeg,image/webp'; file.style.display = 'none';
  file.onchange = () => {
    [...file.files].forEach(fl => {
      if (keep.length + added.length >= 4) { alert('Até 4 imagens por ficha.'); return; }
      const rd = new FileReader();
      rd.onload = async () => { added.push(await shrinkDataUrl(rd.result, 1024)); drawThumbs(); };
      rd.readAsDataURL(fl);
    });
    file.value = '';
  };
  const addImg = el('button', 'mini-btn', '🖼 Adicionar imagens');
  addImg.onclick = () => file.click();
  const fromRefs = el('button', 'mini-btn', 'Usar as referências atuais');
  fromRefs.title = 'Copia as imagens de referência que estão na barra "Referências"';
  fromRefs.onclick = async () => {
    for (const r of refs) { if (keep.length + added.length < 4) added.push(await shrinkDataUrl(r.data, 1024)); }
    drawThumbs();
  };
  const msg = el('div', 'key-msg');
  const describe = el('button', 'mini-btn', '✨ Descrever pelas imagens (IA)');
  describe.title = 'Um modelo que enxerga imagens escreve a aparência a partir das fotos da ficha';
  describe.onclick = async () => {
    describe.disabled = true; msg.className = 'key-msg'; msg.textContent = 'Analisando as imagens...';
    try {
      const d = await charPost({ action: 'describe', id: c && c.id, images: added, name: name.value,
                                 model: document.getElementById('assist-model').value });
      look.value = d.look;
      if (d.notes && !notes.value) notes.value = d.notes;
      msg.className = 'key-msg ok'; msg.textContent = 'Descrição escrita por ' + (d.provider || '') + ' / ' + (d.model || '') + '. Revise e salve.';
    } catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; }
    finally { describe.disabled = false; }
  };
  const save = el('button', 'mini-btn key-save', 'Salvar ficha');
  save.onclick = async () => {
    save.disabled = true;
    try {
      const d = await charPost({ action: 'save', id: c && c.id, name: name.value, aliases: aliases.value, look: look.value,
                                 notes: notes.value, new_images: added, remove_images: removed,
                                 lora: lora.value, lora_weight: loraW.value, trigger: trigger.value });
      msg.className = 'key-msg ok'; msg.textContent = d.message;
      selectedChars.add(d.character.id);
      slot.innerHTML = '';
      loadCharacters();
    } catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; save.disabled = false; }
  };
  const cancel = el('button', 'mini-btn', 'Cancelar'); cancel.onclick = () => { slot.innerHTML = ''; };
  [name, aliases].forEach(x => f.appendChild(x));
  const imgLine = el('div', 'key-line'); imgLine.appendChild(addImg); imgLine.appendChild(fromRefs); imgLine.appendChild(file);
  f.appendChild(th); f.appendChild(imgLine);
  f.appendChild(look); f.appendChild(notes);
  // LoRA do personagem (usada pelo Stable Diffusion local)
  const loraLine = el('div', 'key-line');
  const lora = el('input'); lora.placeholder = 'LoRA do personagem (nome do arquivo, opcional)'; lora.value = c ? c.lora || '' : '';
  lora.setAttribute('list', 'char-lora-options');
  const dl = el('datalist'); dl.id = 'char-lora-options';
  ((sdStatus && sdStatus.loras) || []).filter(l => !l.lcm).forEach(l => { const o = el('option'); o.value = l.name; dl.appendChild(o); });
  const loraW = el('input'); loraW.type = 'number'; loraW.min = -2; loraW.max = 2; loraW.step = 0.05; loraW.style.width = '70px';
  loraW.value = c && c.lora_weight != null ? c.lora_weight : 0.8; loraW.title = 'peso da LoRA';
  const trigger = el('input'); trigger.placeholder = 'palavra de ativação (ex.: kael_hero)'; trigger.value = c ? c.trigger || '' : '';
  loraLine.appendChild(lora); loraLine.appendChild(dl); loraLine.appendChild(loraW); loraLine.appendChild(trigger);
  f.appendChild(el('div', 'ref-name', 'Stable Diffusion local: com uma LoRA treinada do personagem, ele sai igual em todos os quadros. A palavra de ativação entra sozinha no prompt.'));
  f.appendChild(loraLine);
  const btns = el('div', 'key-line'); btns.appendChild(describe); btns.appendChild(save); btns.appendChild(cancel);
  if (c && (c.images || []).length) {
    const ds = el('button', 'mini-btn', '📦 Pacote para treinar LoRA');
    ds.title = 'Baixa as imagens da ficha com legendas, no formato dos treinadores de LoRA (Civitai, kohya, OneTrainer)';
    ds.onclick = async () => {
      const r = await fetch('/api/characters', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                 body: JSON.stringify({ action: 'dataset', id: c.id }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); alert(e.message || 'Não deu para gerar o pacote.'); return; }
      const a = el('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'dataset_' + c.id + '.zip'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    btns.appendChild(ds);
  }
  f.appendChild(btns); f.appendChild(msg);
  slot.appendChild(f);
  name.focus();
}

// ================= EXPORTAR PARA O GODOT =================
function closeGodot() {
  const o = document.getElementById('godot-overlay');
  if (o) o.style.display = 'none';
}

function openGodot(data) {
  document.getElementById('godot-overlay').style.display = 'flex';
  const body = document.getElementById('godot-body');
  body.innerHTML = '';
  const img = el('img', 'godot-preview'); img.src = data.data_url || data.url;
  const canvas = el('canvas', 'godot-preview');
  const box = el('div', 'modal-box'); box.style.cssText = 'border:none;padding:0;width:100%';
  const grid = el('div', 'godot-grid');
  const field = (label, input) => { const l = el('label', null, label); l.appendChild(input); grid.appendChild(l); return input; };
  const kind = el('select');
  [['spriteframes', 'Animação (SpriteFrames)'], ['tileset', 'Tileset (TileSet)']].forEach(([v, t]) => { const o = el('option', null, t); o.value = v; kind.appendChild(o); });
  field('Tipo', kind);
  const num = v => { const i = el('input'); i.type = 'number'; i.min = 1; i.value = v; return i; };
  const pixW = parseInt(document.getElementById('pix-w').value, 10) || 0;
  const fw = field('Largura do quadro (px)', num(pixW || ''));
  const fh = field('Altura do quadro (px)', num(parseInt(document.getElementById('pix-h').value, 10) || ''));
  const nm = el('input'); nm.value = (data.file_name || 'sprite').replace(/\.png$/i, '').replace(/_\d{9,}$/, '');
  field('Nome', nm);
  const resp = el('input'); resp.value = 'res://assets/' + nm.value.toLowerCase().replace(/[^a-z0-9_]+/g, '_') + '/';
  field('Pasta no projeto Godot', resp);
  const margin = field('Margem (tileset)', num(0)); margin.min = 0;
  const sep = field('Espaço entre tiles', num(0)); sep.min = 0;
  const info = el('div', 'ref-name');
  const animsBox = el('div');
  const anims = [];
  const drawAnims = () => {
    animsBox.innerHTML = '';
    if (kind.value !== 'spriteframes') return;
    const hd = el('div', 'anim-line anim-head');
    ['nome', 'linha', '1º quadro', 'qtde', 'fps', 'repete', ''].forEach(t => hd.appendChild(el('span', null, t)));
    animsBox.appendChild(hd);
    anims.forEach((a, i) => {
      const line = el('div', 'anim-line');
      const inp = (k, type) => { const x = el('input'); x.type = type || 'number'; x.value = a[k]; x.oninput = () => { a[k] = type === 'text' ? x.value : parseFloat(x.value); }; return x; };
      line.appendChild(inp('name', 'text')); line.appendChild(inp('row')); line.appendChild(inp('start'));
      line.appendChild(inp('count')); line.appendChild(inp('fps'));
      const lp = el('input'); lp.type = 'checkbox'; lp.checked = a.loop; lp.onchange = () => { a.loop = lp.checked; }; line.appendChild(lp);
      const x = el('button', 'mini-btn danger', '×'); x.onclick = () => { anims.splice(i, 1); drawAnims(); }; line.appendChild(x);
      animsBox.appendChild(line);
    });
    const add = el('button', 'mini-btn', '+ Animação');
    add.onclick = () => { anims.push({ name: ['idle', 'andar', 'atacar', 'pular', 'morrer'][anims.length] || 'anim_' + (anims.length + 1), row: anims.length + 1, start: 1, count: 0, fps: 8, loop: true }); drawAnims(); };
    animsBox.appendChild(add);
    animsBox.appendChild(el('div', 'ref-name', 'Linha e 1º quadro contam a partir de 1; qtde 0 = a linha inteira. Sem animações, cada linha vira uma animação. Quadros vazios (transparentes) ficam de fora.'));
  };
  const redraw = () => {
    const W = img.naturalWidth, H = img.naturalHeight;
    if (!W) return;
    if (!fw.value) { fw.value = H <= W ? H : W; }
    if (!fh.value) { fh.value = H <= W ? H : W; }
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0);
    const w = +fw.value, h = +fh.value, m = kind.value === 'tileset' ? +margin.value : 0, s = kind.value === 'tileset' ? +sep.value : 0;
    if (w > 0 && h > 0) {
      g.strokeStyle = 'rgba(255,80,80,0.9)'; g.lineWidth = Math.max(1, W / 400);
      const cols = Math.floor((W - 2 * m + s) / (w + s)), rows = Math.floor((H - 2 * m + s) / (h + s));
      for (let r = 0; r < rows; r++) for (let c2 = 0; c2 < cols; c2++) g.strokeRect(m + c2 * (w + s) + 0.5, m + r * (h + s) + 0.5, w - 1, h - 1);
      info.textContent = `Imagem ${W}x${H} → ${cols} coluna(s) x ${rows} linha(s) de ${w}x${h}.`;
    }
    margin.parentNode.style.display = sep.parentNode.style.display = kind.value === 'tileset' ? '' : 'none';
  };
  [fw, fh, margin, sep].forEach(x => x.oninput = redraw);
  kind.onchange = () => { redraw(); drawAnims(); };
  img.onload = redraw;
  const msg = el('div', 'key-msg');
  const go = el('button', 'mini-btn key-save', 'Exportar');
  go.onclick = async () => {
    go.disabled = true; msg.className = 'key-msg'; msg.textContent = 'Exportando...';
    try {
      const payload = { image: data.file_name, kind: kind.value, frame_w: +fw.value, frame_h: +fh.value, name: nm.value,
                        res_path: resp.value, margin: +margin.value, separation: +sep.value,
                        animations: anims.map(a => ({ name: a.name, row: Math.max(0, (a.row || 1) - 1), start: Math.max(0, (a.start || 1) - 1),
                                                       count: a.count || 0, fps: a.fps || 8, loop: a.loop })) };
      const r = await fetch('/api/godot/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
      msg.className = 'key-msg ok';
      msg.textContent = '✔ ' + d.how + '  Arquivos em: ' + d.folder;
      const dl = el('button', 'mini-btn', '⬇ Baixar .zip');
      dl.onclick = async () => {
        const z = await fetch('/api/godot/download', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: d.zip }) });
        if (!z.ok) { alert('Não deu para baixar.'); return; }
        const a = el('a'); a.href = URL.createObjectURL(await z.blob()); a.download = d.zip; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      };
      msg.appendChild(document.createElement('br')); msg.appendChild(dl);
    } catch (e) { msg.className = 'key-msg err'; msg.textContent = e.message; }
    finally { go.disabled = false; }
  };
  body.appendChild(canvas);
  body.appendChild(info);
  body.appendChild(grid);
  body.appendChild(animsBox);
  const btns = el('div', 'key-line'); btns.appendChild(go); body.appendChild(btns);
  body.appendChild(msg);
  drawAnims();
  if (img.complete) redraw();
}

// ================= APOIO (cafézinho) — dados em um lugar só =================
const DONATE = {
  pix: 'fausto@biazzitech.com.br',
  beneficiary: 'Favorecido: BiazziTech / Fausto Sousa',
  picpayUser: '@faustobiazzi',
  picpayUrl: 'https://picpay.me/faustobiazzi'
};

function openCoffee() {
  document.getElementById('coffee-pix').textContent = DONATE.pix;
  document.getElementById('coffee-benef').textContent = DONATE.beneficiary;
  document.getElementById('coffee-picpay').textContent = DONATE.picpayUser;
  document.getElementById('coffee-copy-pp').textContent = '⧉ Copiar ' + DONATE.picpayUser;
  document.getElementById('coffee-pp-link').href = DONATE.picpayUrl;
  document.getElementById('coffee-msg').textContent = '';
  document.getElementById('coffee-overlay').style.display = 'flex';
}

function closeCoffee() { document.getElementById('coffee-overlay').style.display = 'none'; }

async function copyCoffee(kind) {
  const val = kind === 'pix' ? DONATE.pix : DONATE.picpayUser;
  const msg = document.getElementById('coffee-msg');
  try { await navigator.clipboard.writeText(val); msg.className = 'key-msg ok'; msg.textContent = (kind === 'pix' ? 'Chave PIX copiada: ' : 'Usuário PicPay copiado: ') + val + ' — obrigado! ☕'; }
  catch (e) { msg.className = 'key-msg'; msg.textContent = 'Copie manualmente: ' + val; }
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeCoffee(); closeCharacters(); closeGodot(); } });

// ================= ACESSO: login, permissões, rede, porta, usuários =================
let me = { perms: ['chat', 'imagens', 'admin'], auth_enabled: false };
function canAdmin() { return (me.perms || []).includes('admin'); }

// Qualquer resposta 401 pedindo login abre a tela de login
const _origFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const r = await _origFetch(...args);
  if (r.status === 401) {
    r.clone().json().then(d => { if (d && d.login) showLogin(); }).catch(() => {});
  }
  return r;
};

function showLogin(msg) {
  document.getElementById('login-overlay').style.display = 'flex';
  document.getElementById('login-msg').textContent = msg || '';
  setTimeout(() => document.getElementById('login-user').focus(), 50);
}

async function doLogin(ev) {
  ev.preventDefault();
  const user = document.getElementById('login-user').value.trim();
  const password = document.getElementById('login-pass').value;
  const r = await _origFetch('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user, password })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) { document.getElementById('login-msg').textContent = d.message || 'Falha no login'; return; }
  location.reload();
}

async function doLogout() {
  await _origFetch('/api/auth/logout', { method: 'POST' });
  location.reload();
}

function populateStartTabOptions() {
  const sel = document.getElementById('cfg-start-tab');
  if (!sel) return;
  const opts = [];
  document.querySelectorAll('.tab-btn[data-tab]').forEach(b => {
    if (b.style.display === 'none' || b.dataset.noStart === '1') return;
    const tab = b.dataset.tab;
    const label = b.textContent.trim();
    opts.push({ value: tab === 'projects' ? '' : tab, label: tab === 'projects' ? `${label} (Padrão)` : label });
    if (tab === 'editors') {
      document.querySelectorAll('#view-editors [id^="ed-tab-"]').forEach(sb => {
        if (sb.style.display === 'none' || sb.dataset.noStart === '1') return;
        const sub = sb.id.replace('ed-tab-', '');
        opts.push({ value: 'editors:' + sub, label: `Editores → ${sb.textContent.trim()}` });
      });
    }
    if (tab === 'config') {
      document.querySelectorAll('#view-config [id^="cfg-tab-"]').forEach(cb => {
        if (cb.style.display === 'none' || cb.dataset.noStart === '1') return;
        const sub = cb.id.replace('cfg-tab-', '');
        opts.push({ value: 'config:' + sub, label: `Configurações → ${cb.textContent.trim()}` });
      });
    }
  });
  sel.innerHTML = opts.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
  sel.value = (me && me.start_tab && opts.some(o => o.value === me.start_tab)) ? me.start_tab : '';
}

async function saveStartTabPref(target) {
  if (!me || (!me.user && !me.is_local)) return;
  const globalChk = document.getElementById('cfg-start-global');
  const msgEl = document.getElementById('cfg-start-msg');
  const isGlobal = !!(globalChk && globalChk.checked);
  try {
    const r = await _origFetch('/api/auth/prefs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start_tab: target || '', global_default: isGlobal }),
    });
    const d = await r.json();
    if (d && d.ok) {
      me.start_tab = d.start_tab || '';
      const txt = me.start_tab
        ? (d.global ? '✔ Tela inicial global salva (ADM/localhost).' : '✔ Tela inicial salva no seu perfil.')
        : '✔ Restaurada para o padrão (Projetos).';
      if (msgEl) msgEl.textContent = txt;
      setStatus(txt);
    }
  } catch (e) {
    if (msgEl) msgEl.textContent = 'Erro ao salvar preferência.';
  }
}

async function loadMe() {
  setStatus('Pronto — Endpoint OpenAI em ' + location.origin + '/v1' + (window.isSecureContext ? '' : ' · ' + HTTPS_HINT));
  try { me = await (await _origFetch('/api/auth/me')).json(); } catch (e) { return; }
  const chip = document.getElementById('user-chip');
  if (me.user) {
    chip.style.display = '';
    chip.textContent = '👤 ' + me.user + ' ';
    const out = el('button', 'mini-btn', 'Sair');
    out.onclick = doLogout;
    chip.appendChild(out);
  } else if (me.auth_enabled && !me.is_local) {
    chip.style.display = 'none';
  }
  // Mostra só as abas que o usuário pode usar
  const can = p => (me.perms || []).includes(p);
  const vis = { projects: can('imagens') || can('chat'), editors: can('imagens') || can('chat'), image: can('imagens'), chat: can('chat'), config: can('chat') || can('admin') };
  const addBtn = document.getElementById('btn-add-custom');
  if (addBtn) addBtn.style.display = can('admin') ? '' : 'none';
  const edImgSub = document.getElementById('ed-tab-image');
  if (edImgSub) edImgSub.style.display = can('imagens') ? '' : 'none';
  const edVidSub = document.getElementById('ed-tab-video');
  if (edVidSub) edVidSub.style.display = can('imagens') ? '' : 'none';
  const edDocSub = document.getElementById('ed-tab-doc');
  if (edDocSub) edDocSub.style.display = can('chat') ? '' : 'none';
  const accSub = document.getElementById('cfg-tab-access');
  if (accSub) accSub.style.display = can('admin') ? '' : 'none';
  const provSub = document.getElementById('cfg-tab-providers');
  if (provSub) provSub.style.display = (can('chat') || can('admin')) ? '' : 'none';
  document.querySelectorAll('.tab-btn[data-tab]').forEach(b => { b.style.display = vis[b.dataset.tab] ? '' : 'none'; });
  if (!(me.perms || []).length) { showLogin(me.auth_enabled ? '' : 'Sem permissão.'); return; }
  const active = document.querySelector('.tab-btn.active');
  if (active && active.style.display === 'none') {
    const first = [...document.querySelectorAll('.tab-btn[data-tab]')].find(b => b.style.display !== 'none');
    if (first) first.click();
  }
  if (vis.editors && document.getElementById('view-editors')?.classList.contains('active')) {
    if (can('imagens')) btOpenEditorSub(btCurrentEditorSub());
    else if (can('chat')) switchEditorTab('doc');
  }
  if (vis.chat) loadConversations();
  if (vis.projects && window.projLoadProjects) projLoadProjects();
  if ((vis.chat || vis.image) && window.loadLoreUniverses) loadLoreUniverses();
  if (vis.chat || vis.image) refreshDemo();
  if (vis.image) loadGallery(false);
  if (vis.config) {
    loadProviders(true);
    const engSel = document.getElementById('cfg-3d-engine');
    if (engSel) engSel.value = btGetDefault3DEngine();
    fetch('/api/config/console-log').then(r => r.json()).then(d => {
      const cb = document.getElementById('cfg-net-log');
      if (cb && d && d.ok) cb.checked = !!d.monitor_network;
    }).catch(() => {});
    fetch('/api/config/app-window').then(r => r.json()).then(d => {
      const cb = document.getElementById('cfg-app-window');
      if (cb && d && d.ok) cb.checked = !!d.app_window;
    }).catch(() => {});
    setInterval(() => {
      if (document.hidden) return;
      const aiActive = ['view-chat', 'view-image', 'view-config'].some(id => document.getElementById(id)?.classList.contains('active'));
      if (aiActive) loadProviders(false);
    }, 15000);
  }
  const startBar = document.getElementById('cfg-start-bar');
  if (startBar) startBar.style.display = (me.user || me.is_local) ? '' : 'none';
  const screenTab = document.getElementById('cfg-tab-screen');
  if (screenTab) screenTab.style.display = (me.user || me.is_local) ? '' : 'none';
  const globalWrap = document.getElementById('cfg-start-global-wrap');
  if (globalWrap) globalWrap.style.display = (me.is_admin || me.is_local) ? 'inline-flex' : 'none';
  populateStartTabOptions();
  // ?tab=editor|image|chat|config|providers|access abre direto numa aba
  const want = new URLSearchParams(location.search).get('tab');
  if (want === 'providers' || want === 'access' || want === 'screen') {
    const cb = document.querySelector('.tab-btn[data-tab="config"]');
    if (cb && cb.style.display !== 'none') { cb.click(); switchConfigTab(want); }
  } else if (want) {
    const wb = document.querySelector(`.tab-btn[data-tab="${want}"]`);
    if (wb && wb.style.display !== 'none') wb.click();
  } else if ((me.user || me.is_local) && me.start_tab) {
    if (me.start_tab.startsWith('editors:')) {
      const sub = me.start_tab.split(':')[1];
      const eb = document.querySelector('.tab-btn[data-tab="editors"]');
      if (eb && eb.style.display !== 'none') { eb.click(); switchEditorTab(sub); }
    } else if (me.start_tab.startsWith('config:')) {
      const sub = me.start_tab.split(':')[1];
      const cb = document.querySelector('.tab-btn[data-tab="config"]');
      if (cb && cb.style.display !== 'none' && sub !== 'about') { cb.click(); switchConfigTab(sub); }
    } else {
      const sb = document.querySelector(`.tab-btn[data-tab="${me.start_tab}"]`);
      if (sb && sb.style.display !== 'none') sb.click();
    }
  }
}

function permBoxes(selected, disabled) {
  const wrap = el('span', 'perm-boxes');
  [['chat', 'Chat/código'], ['imagens', 'Imagens'], ['admin', 'Admin']].forEach(([id, label]) => {
    const l = el('label');
    const c = el('input'); c.type = 'checkbox'; c.value = id; c.checked = selected.includes(id); c.disabled = !!disabled;
    l.appendChild(c); l.appendChild(document.createTextNode(' ' + label));
    wrap.appendChild(l);
  });
  wrap.values = () => [...wrap.querySelectorAll('input:checked')].map(c => c.value);
  return wrap;
}

async function accessPost(path, body) {
  const r = await fetch('/api/access/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || ('HTTP ' + r.status));
  return d;
}

function section(title) {
  const s = el('div', 'acc-section');
  s.appendChild(el('h3', null, title));
  return s;
}

async function loadAccess() {
  const box = document.getElementById('access-body');
  box.innerHTML = '';
  let d;
  try {
    const r = await fetch('/api/access');
    d = await r.json();
    if (!r.ok) { box.appendChild(el('div', 'prov-err', d.message || 'Sem permissão.')); return; }
  } catch (e) { box.appendChild(el('div', 'prov-err', 'Erro: ' + e.message)); return; }
  const noUsers = !d.users.length;
  const msgLine = el('div', 'key-msg');

  // ---- Rede
  const net = section('Acesso pela rede');
  const lanOn = d.config.lan;
  const https = d.https || {};
  const lanActive = !!d.lan_active;
  net.appendChild(row('Situação', lanActive ? ('LIBERADO para outras máquinas da rede' + (https.ready ? ' (HTTPS)' : ' (sem HTTPS)'))
    : (lanOn && noUsers ? 'Somente este PC (a rede espera um usuário ser criado)' : 'Somente este PC')));
  if (lanActive) {
    const addrs = (d.lan_ips || []).map(ip => https.ready ? `https://${ip}:${https.port}` : `http://${ip}:${d.running_port}`).join('   ');
    net.appendChild(row('Endereço para outras máquinas', addrs || '(IP não detectado)'));
    if (!https.ready) {
      net.appendChild(el('div', 'policy-warn', '⚠ Sem HTTPS: a senha e as conversas trafegam sem criptografia na rede. Use só em rede de confiança ou ative o HTTPS (abaixo).'));
    }
  }
  if (noUsers) {
    net.appendChild(el('div', 'policy-warn', '🔒 Para liberar na rede é preciso ter pelo menos um usuário com senha (crie em "Usuários e permissões", abaixo). Sem usuários o painel funciona livre, mas só neste PC.'));
  }
  const tgl = el('button', 'mini-btn key-save', lanOn ? 'Desligar acesso pela rede' : 'Liberar acesso pela rede');
  if (!lanOn && noUsers) tgl.disabled = true;
  tgl.onclick = async () => {
    let body = { lan: !lanOn };
    if (!lanOn) {
      if (!confirm('LIBERAR O ACESSO PELA REDE\n\n' + (d.risk_text || '') +
        '\n\nClique em OK para confirmar que você leu e entende esses riscos.')) return;
      body.accept_risk = true;
    }
    tgl.disabled = true;
    try {
      const r = await accessPost('network', body);
      msgLine.className = 'key-msg ok'; msgLine.textContent = r.message;
      setTimeout(loadAccess, 1500);
    } catch (e) { msgLine.className = 'key-msg err'; msgLine.textContent = e.message; tgl.disabled = false; }
  };
  net.appendChild(tgl);
  net.appendChild(msgLine);
  box.appendChild(net);

  // ---- Preferências do Editor (local)
  const edSec = section('Editor de Imagens (preferências locais)');
  const modeSel = el('select'); modeSel.setAttribute('aria-label', 'Ao salvar imagem já existente');
  [['ask', 'Perguntar sempre (sobrescrever ou copiar)'], ['overwrite', 'Sempre sobrescrever'], ['copy', 'Sempre criar cópia']].forEach(([val, lbl]) => {
    const o = el('option', null, lbl); o.value = val; modeSel.appendChild(o);
  });
  try { modeSel.value = localStorage.getItem('bt_ed_save_mode') || 'ask'; } catch (e) {}
  modeSel.onchange = () => {
    try { localStorage.setItem('bt_ed_save_mode', modeSel.value); } catch (e) {}
    setStatus('Preferência do Editor salva.');
  };
  const edRow = el('div', 'prov-row');
  edRow.append(document.createTextNode('Ao salvar imagem já existente: '), modeSel);
  edSec.appendChild(edRow);
  box.appendChild(edSec);

  // ---- HTTPS
  const hs = section('HTTPS na rede (criptografia)');
  hs.appendChild(row('Situação', https.ready ? `Ativo: a rede usa https na porta ${https.port}; a porta ${d.running_port} fica só neste PC.`
    : 'Não configurado'));
  if (!https.ready) {
    hs.appendChild(el('div', 'prov-row', 'Para ativar: instale o mkcert (winget install FiloSottile.mkcert), rode "mkcert -install" e gere o certificado com o IP deste PC:'));
    const ip = (d.lan_ips || [])[0] || 'IP-DESTE-PC';
    const cmd = `cd "${https.folder}"\nmkcert -cert-file cert.pem -key-file key.pem ${ip} localhost 127.0.0.1`;
    const pre = el('pre', 'acc-code', cmd);
    hs.appendChild(pre);
    hs.appendChild(el('div', 'prov-row', `Pronto: com a rede ligada, o painel passa a responder em https://${ip}:${https.port} em alguns segundos. Nas outras máquinas o navegador pode avisar que não conhece o certificado (rode "mkcert -install" nelas com o mesmo certificado raiz, ou aceite o aviso). Para acessar de fora de casa, use uma VPN como o Tailscale — nunca abra a porta no roteador.`));
  }
  box.appendChild(hs);

  // ---- Porta e Servidor
  const portS = section('Porta e Servidor');
  portS.appendChild(row('Em uso agora', String(d.running_port)));
  const pl = el('div', 'key-line');
  const pin = el('input'); pin.type = 'number'; pin.setAttribute('aria-label', 'Porta do servidor'); pin.min = 1024; pin.max = 65535; pin.value = d.config.port; pin.style.width = '110px';
  const pbtn = el('button', 'mini-btn', 'Salvar porta');
  const rbtn = el('button', 'mini-btn danger', '↻ Reiniciar servidor');
  rbtn.title = 'Recarrega configurações, chaves e aplica mudança de porta (só administradores)';
  const pmsg = el('div', 'key-msg');
  pbtn.onclick = async () => {
    try { const r = await accessPost('port', { port: parseInt(pin.value, 10) }); pmsg.className = 'key-msg ok'; pmsg.textContent = r.message; }
    catch (e) { pmsg.className = 'key-msg err'; pmsg.textContent = e.message; }
  };
  rbtn.onclick = async () => {
    if (!confirm('Reiniciar o servidor do BiazziTech Studio agora?\n\nPedidos em andamento serão interrompidos e configurações/porta serão recarregadas.')) return;
    rbtn.disabled = true;
    pmsg.className = 'key-msg'; pmsg.textContent = 'Reiniciando servidor... aguarde alguns segundos.';
    try {
      const r = await accessPost('restart', {});
      const targetPort = r.port || d.running_port;
      const samePort = String(targetPort) === String(location.port || d.running_port);
      const targetOrigin = samePort ? location.origin : (location.protocol + '//' + location.hostname + ':' + targetPort);
      await new Promise(res => setTimeout(res, 900));
      let up = false;
      for (let i = 0; i < 25; i++) {
        try {
          const h = await fetch(targetOrigin + '/healthz', { cache: 'no-store' });
          if (h.ok) { up = true; break; }
        } catch (e) {}
        await new Promise(res => setTimeout(res, 600));
      }
      if (!samePort && up) { location.href = targetOrigin + '/?tab=access'; return; }
      if (up) {
        pmsg.className = 'key-msg ok'; pmsg.textContent = 'Servidor reiniciado e pronto!';
        setStatus('Servidor reiniciado com sucesso.');
        loadMe(); loadProviders(true); setTimeout(loadAccess, 800);
      } else {
        pmsg.className = 'key-msg err'; pmsg.textContent = 'O servidor demorou para voltar. Atualize a página (ou acesse a porta ' + targetPort + ').';
      }
    } catch (e) {
      pmsg.className = 'key-msg err'; pmsg.textContent = e.message;
    } finally { rbtn.disabled = false; }
  };
  pl.appendChild(pin); pl.appendChild(pbtn); pl.appendChild(rbtn);
  portS.appendChild(pl); portS.appendChild(pmsg);
  box.appendChild(portS);

  // ---- Usuários
  const us = section('Usuários e permissões');
  us.appendChild(el('div', 'prov-row', noUsers
    ? 'Nenhum usuário: o acesso é livre, só neste PC. O primeiro usuário criado vira administrador.'
    : 'Com usuários cadastrados, quem acessa pela rede precisa entrar com usuário e senha. O token serve para Continue/Cline (no lugar da chave de API).'));
  d.users.forEach(u => {
    const line = el('div', 'user-line');
    line.appendChild(el('strong', null, u.name));
    const pb = permBoxes(u.perms);
    line.appendChild(pb);
    const save = el('button', 'mini-btn', 'Salvar');
    const pw = el('button', 'mini-btn', 'Nova senha');
    const tk = el('button', 'mini-btn', 'Novo token');
    const del = el('button', 'mini-btn danger', 'Excluir');
    const um = el('div', 'key-msg');
    save.onclick = async () => { try { const r = await accessPost('users', { action: 'update', name: u.name, perms: pb.values() }); um.className = 'key-msg ok'; um.textContent = r.message; } catch (e) { um.className = 'key-msg err'; um.textContent = e.message; } };
    pw.onclick = async () => {
      const np = prompt_('Nova senha para ' + u.name + ' (mín. 6 caracteres):', '');
      if (!np) return;
      try { const r = await accessPost('users', { action: 'update', name: u.name, password: np }); um.className = 'key-msg ok'; um.textContent = r.message; } catch (e) { um.className = 'key-msg err'; um.textContent = e.message; }
    };
    tk.onclick = async () => {
      if (!confirm('Gerar um novo token para ' + u.name + '? O antigo para de funcionar.')) return;
      try { const r = await accessPost('users', { action: 'token', name: u.name }); um.className = 'key-msg ok'; um.textContent = 'Novo token (copie agora, ele não aparece de novo): ' + r.token; } catch (e) { um.className = 'key-msg err'; um.textContent = e.message; }
    };
    del.onclick = async () => {
      if (!confirm('Excluir o usuário ' + u.name + '?')) return;
      try { const r = await accessPost('users', { action: 'delete', name: u.name }); alert(r.message); loadAccess(); loadMe(); } catch (e) { um.className = 'key-msg err'; um.textContent = e.message; }
    };
    [save, pw, tk, del].forEach(b => line.appendChild(b));
    us.appendChild(line);
    us.appendChild(um);
  });
  // novo usuário
  const nf = el('div', 'user-line new-user');
  const nn = el('input'); nn.placeholder = 'novo usuário'; nn.style.width = '140px';
  const np = el('input'); np.type = 'password'; np.placeholder = 'senha (mín. 6)'; np.style.width = '140px';
  const npb = permBoxes(noUsers ? ['chat', 'imagens', 'admin'] : ['chat', 'imagens'], noUsers);
  const nb = el('button', 'mini-btn key-save', noUsers ? 'Criar administrador' : 'Criar usuário');
  const nm = el('div', 'key-msg');
  nb.onclick = async () => {
    try {
      const r = await accessPost('users', { action: 'add', name: nn.value.trim(), password: np.value, perms: npb.values() });
      nm.className = 'key-msg ok';
      nm.textContent = r.message + ' Token de API (copie agora, não aparece de novo): ' + r.token;
      nn.value = np.value = '';
      setTimeout(() => { loadAccess(); loadMe(); }, 4000);
    } catch (e) { nm.className = 'key-msg err'; nm.textContent = e.message; }
  };
  [nn, np, npb, nb].forEach(x => nf.appendChild(x));
  us.appendChild(nf);
  us.appendChild(nm);
  if (!noUsers) {
    const al = el('label', 'prov-row');
    const ac = el('input'); ac.type = 'checkbox'; ac.checked = !!d.config.auth_local;
    ac.onchange = async () => { try { await accessPost('auth_local', { value: ac.checked }); } catch (e) { alert(e.message); } };
    al.appendChild(ac);
    al.appendChild(document.createTextNode(' Exigir login também neste PC (por padrão, quem usa o próprio PC do servidor entra direto)'));
    us.appendChild(al);
  }
  box.appendChild(us);

  // ---- Máquinas pareadas + deglutidor remoto (fase 0 entre máquinas)
  const ms = section('Máquinas pareadas (deglutidor entre máquinas)');
  ms.id = 'cfg-paired-machines';
  if (window.btAiDisabled && window.btAiDisabled()) ms.style.display = 'none';
  ms.appendChild(el('div', 'prov-row', 'Outra máquina pareada pode pedir só trechos com fonte dos projetos deste PC (escopo deglutidor) — nunca arquivo inteiro, nunca admin. Token próprio por máquina, com prazo e revogação individual. Só via Tailscale ou HTTPS.'));
  const mm = el('div', 'key-msg');
  (d.machines || []).forEach(m => {
    const line = el('div', 'user-line');
    const exp = m.expires ? new Date(m.expires * 1000).toLocaleDateString() : '?';
    const seen = m.last_seen ? new Date(m.last_seen * 1000).toLocaleString() : 'nunca';
    line.appendChild(el('strong', null, m.name));
    line.appendChild(el('span', null, ` ${(m.scopes || []).join(', ')} · vence ${exp} · último acesso ${seen}` + (m.revoked ? ' · REVOGADA' : '')));
    if (!m.revoked) {
      const ren = el('button', 'mini-btn', 'Renovar 90 dias');
      const rev = el('button', 'mini-btn danger', 'Revogar');
      ren.onclick = async () => { try { const r = await accessPost('machines', { action: 'renew', id: m.id }); mm.className = 'key-msg ok'; mm.textContent = r.message; setTimeout(loadAccess, 800); } catch (e) { mm.className = 'key-msg err'; mm.textContent = e.message; } };
      rev.onclick = async () => { if (!confirm('Revogar a máquina ' + m.name + '? O token dela para de funcionar na hora.')) return; try { const r = await accessPost('machines', { action: 'revoke', id: m.id }); mm.className = 'key-msg ok'; mm.textContent = r.message; setTimeout(loadAccess, 800); } catch (e) { mm.className = 'key-msg err'; mm.textContent = e.message; } };
      line.appendChild(ren); line.appendChild(rev);
    }
    ms.appendChild(line);
  });
  const mf = el('div', 'user-line');
  const mn = el('input'); mn.placeholder = 'nome da máquina (ex.: Sauron)'; mn.style.width = '200px'; mn.setAttribute('aria-label', 'Nome da máquina a parear');
  const mb = el('button', 'mini-btn key-save', 'Gerar código de pareamento');
  mb.onclick = async () => {
    try {
      const r = await accessPost('machines', { action: 'pair_code', name: mn.value.trim() });
      mm.className = 'key-msg ok';
      mm.textContent = r.message + ' Código (digite na outra máquina, não aparece de novo): ' + r.code;
      mn.value = '';
    } catch (e) { mm.className = 'key-msg err'; mm.textContent = e.message; }
  };
  mf.appendChild(mn); mf.appendChild(mb);
  ms.appendChild(mf);
  const rem = d.deglutidor_remoto || {};
  ms.appendChild(el('div', 'prov-row', rem.has_token
    ? ('Deglutidor remoto LIGADO: os trechos vêm de ' + rem.url + ' (se ela não responder, usa os arquivos locais).')
    : 'Deglutidor remoto desligado: os trechos vêm dos arquivos deste PC. Para usar outra máquina, gere o código nela e pareie aqui:'));
  const rf = el('div', 'user-line');
  const ru = el('input'); ru.placeholder = 'http://outra-maquina:9090'; ru.style.width = '240px'; ru.value = rem.url || ''; ru.setAttribute('aria-label', 'Endereço do outro Studio');
  const rc = el('input'); rc.placeholder = 'código XXXX-XXXX'; rc.style.width = '150px'; rc.setAttribute('aria-label', 'Código de pareamento');
  const rb = el('button', 'mini-btn key-save', 'Parear com a outra máquina');
  rb.onclick = async () => {
    try { const r = await accessPost('machines', { action: 'remote_pair', url: ru.value.trim(), code: rc.value.trim() }); mm.className = 'key-msg ok'; mm.textContent = r.message; rc.value = ''; setTimeout(loadAccess, 1000); }
    catch (e) { mm.className = 'key-msg err'; mm.textContent = e.message; }
  };
  rf.appendChild(ru); rf.appendChild(rc); rf.appendChild(rb);
  if (rem.has_token) {
    const off = el('button', 'mini-btn danger', 'Desligar remoto');
    off.onclick = async () => { try { const r = await accessPost('machines', { action: 'remote_clear' }); mm.className = 'key-msg ok'; mm.textContent = r.message; setTimeout(loadAccess, 800); } catch (e) { mm.className = 'key-msg err'; mm.textContent = e.message; } };
    rf.appendChild(off);
  }
  ms.appendChild(rf);
  ms.appendChild(mm);
  box.appendChild(ms);

  // ---- Modo Sem IA (Offline / Tradicional)
  const aiS = section('Recursos de IA (Modo Offline / Tradicional)');
  const aiLbl = el('label', 'prov-row');
  const aiChk = el('input');
  aiChk.type = 'checkbox';
  aiChk.checked = window.btAiDisabled ? window.btAiDisabled() : false;
  aiChk.onchange = async () => {
    const off = !!aiChk.checked;
    if (off) {
      const ok = confirm(
        'Atenção: ao desativar os recursos de IA, o pareamento entre máquinas será ocultado/desativado (sem excluir os pareamentos salvos) e usuários/outras máquinas que usam o Deglutidor instalado nesta máquina terão o acesso cortado enquanto os recursos de IA estiverem desativados.\n\nDeseja continuar?'
      );
      if (!ok) {
        aiChk.checked = false;
        return;
      }
    }
    localStorage.setItem('bt_ai_disabled', off ? '1' : '0');
    if (window.btApplyAiMode) window.btApplyAiMode();
    try { await accessPost('ai_disabled', { value: off }); } catch (e) {}
    setStatus(off ? '🚫 Recursos de IA desativados (pareamento ocultado e acesso remoto ao Deglutidor bloqueado, sem excluir).' : '✨ Recursos de IA reativados.');
  };
  aiLbl.appendChild(aiChk);
  aiLbl.appendChild(document.createTextNode(' Desejo desativar os recursos de IA (oculta chat, geradores e assistentes de IA)'));
  aiS.appendChild(aiLbl);
  box.appendChild(aiS);

  // ---- Motores Locais & Utilitários (FFmpeg, Ollama, Stable Diffusion)
  const toolsS = section('Motores Locais & Utilitários (FFmpeg, Ollama, Stable Diffusion)');
  const toolsList = el('div', 'prov-row', 'Verificando ferramentas instaladas...');
  const toolsMsg = el('div', 'key-msg');
  toolsS.appendChild(toolsList);
  toolsS.appendChild(toolsMsg);
  box.appendChild(toolsS);

  async function refreshLocalTools() {
    try {
      const st = await api('/api/tools/status');
      toolsList.innerHTML = '';
      const defs = [
        { key: 'ffmpeg', label: 'FFmpeg', desc: 'Importar .avi/.wmv, separar áudio e exportar .MP4 no Estúdio 2D', ok: st.ffmpeg },
        { key: 'ollama', label: 'Ollama (IA local)', desc: 'Modelos de texto/código offline no seu PC', ok: st.ollama },
        { key: 'sd_local', label: 'Stable Diffusion local', desc: 'Geração de imagens offline com LoRAs', ok: st.sd_local },
      ];
      defs.forEach(item => {
        const row = el('div', 'user-line');
        row.style.justifyContent = 'space-between';
        const left = document.createElement('span');
        left.innerHTML = `<strong>${item.label}</strong> <span class="ref-name">— ${item.desc}</span>`;
        row.appendChild(left);
        if (item.ok) {
          const badge = el('span', 'key-msg ok', '✓ Instalado');
          badge.style.margin = '0';
          row.appendChild(badge);
        } else {
          const btn = el('button', 'mini-btn key-save', st.installing === item.key ? 'Instalando...' : '⬇ Instalar agora');
          btn.disabled = !!st.installing;
          btn.onclick = async () => {
            btn.disabled = true;
            toolsMsg.className = 'key-msg';
            toolsMsg.textContent = `Iniciando instalação de ${item.label}...`;
            try {
              const r = await fetch('/api/tools/install', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tool: item.key })
              }).then(x => x.json());
              if (!r.ok) throw new Error(r.message || 'Falha');
              toolsMsg.className = 'key-msg ok';
              toolsMsg.textContent = r.message;
              const timer = setInterval(async () => {
                const s2 = await api('/api/tools/status').catch(() => null);
                if (s2 && !s2.installing) {
                  clearInterval(timer);
                  refreshLocalTools();
                }
              }, 3000);
            } catch (e) {
              toolsMsg.className = 'key-msg err';
              toolsMsg.textContent = e.message;
              btn.disabled = false;
            }
          };
          row.appendChild(btn);
        }
        toolsList.appendChild(row);
      });
      if (st.last_msg && !toolsMsg.textContent) {
        toolsMsg.className = 'key-msg';
        toolsMsg.textContent = st.last_msg;
      }
    } catch (e) {
      toolsList.innerHTML =
        '<div style="display:flex;flex-direction:column;gap:6px;width:100%">' +
        '<span>Não foi possível verificar automaticamente. <strong>Quer tentar instalar um dos motores opcionais?</strong></span>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">' +
        '<a class="mini-btn" href="https://github.com/BtbN/FFmpeg-Builds/releases" target="_blank" rel="noopener">⬇ Baixar FFmpeg</a>' +
        '<a class="mini-btn" href="https://ollama.com/download" target="_blank" rel="noopener">⬇ Baixar Ollama</a>' +
        '<a class="mini-btn" href="https://github.com/leejet/stable-diffusion.cpp/releases" target="_blank" rel="noopener">⬇ Baixar SD Local</a>' +
        '<a class="mini-btn" href="https://github.com/faustobiazzi/biazzitech-ai-studio" target="_blank" rel="noopener">📦 Scripts no GitHub</a>' +
        '</div>' +
        '<span class="ref-name">Ou execute na pasta do projeto: <code>powershell -ExecutionPolicy Bypass -File instalar_motores.ps1</code> (e reinicie o servidor se acabou de atualizar).</span>' +
        '</div>';
    }
  }
  refreshLocalTools();
}

window.btAiDisabled = function () {
  return localStorage.getItem('bt_ai_disabled') === '1';
};

window.btUpdateAiBadge = function () {
  const badge = document.getElementById('ai-status-badge') || document.querySelector('header .brand .badge');
  if (!badge) return;
  if (window.btAiDisabled && window.btAiDisabled()) {
    // IA desativada desliga o badge também (some, sem vazar status).
    badge.style.display = 'none';
    badge.textContent = '';
    return;
  }
  badge.style.display = '';
  const list = (lastProvidersData && Array.isArray(lastProvidersData.providers)) ? lastProvidersData.providers : null;
  if (!list) {
    badge.className = 'badge ai-warn';
    badge.textContent = '✨ IA ativa · verificando...';
    badge.title = 'Recursos de IA ativados. Verificando saúde dos provedores...';
    return;
  }
  const configured = list.filter(p => !p.hidden && !p.disabled && p.payment_policy !== 'disabled' && p.configured && p.kind !== 'deglutidor' && p.kind !== 'image');
  if (!configured.length) {
    badge.className = 'badge ai-warn';
    badge.textContent = '✨ IA ativa · Modo Demo';
    badge.title = 'Recursos de IA ativados sem chave/motor configurado (imagens em modo demo). Clique para configurar.';
    return;
  }
  const healthy = configured.filter(p => p.available);
  const pct = Math.round((healthy.length / configured.length) * 100);
  const namesOk = healthy.map(p => p.label || p.id).join(', ');
  const namesWait = configured.filter(p => !p.available)
    .map(p => (p.label || p.id) + (p.cooldown_seconds ? ' (' + p.cooldown_seconds + 's)' : '')).join(', ');
  if (healthy.length === configured.length) {
    badge.className = 'badge ai-ok';
    badge.textContent = `✨ IA ativa · Saúde ${pct}% (${healthy.length}/${configured.length})`;
  } else if (healthy.length > 0) {
    badge.className = 'badge ai-warn';
    badge.textContent = `✨ IA ativa · Saúde ${pct}% (${healthy.length}/${configured.length})`;
  } else {
    badge.className = 'badge ai-down';
    badge.textContent = `⚠️ IA ativa · Saúde 0% (0/${configured.length})`;
  }
  badge.title = 'Recursos de IA ativados. Disponíveis: ' + (namesOk || 'nenhum') +
    (namesWait ? ' | Em espera/indisponíveis: ' + namesWait : '') + '. Clique para configurar.';
};

window.btApplyAiMode = function () {
  const off = window.btAiDisabled();
  document.body.classList.toggle('no-ai-mode', off);
  const pm = document.getElementById('cfg-paired-machines');
  if (pm) pm.style.display = off ? 'none' : '';
  // Autogeração de texto alternativo segue o mesmo interruptor.
  if (window.edRefreshAltAiButton) window.edRefreshAltAiButton();
  if (window.btVtuberRefreshAiButtons) window.btVtuberRefreshAiButtons();
  if (window.btUpdateAiBadge) window.btUpdateAiBadge();
  if (off) {
    const activeChat = document.querySelector('#view-chat.active');
    if (activeChat) {
      const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
      if (edBtn) switchTab('editors', edBtn);
    }
    const provOn = document.getElementById('cfg-tab-providers')?.classList.contains('on');
    if (provOn && typeof switchConfigTab === 'function') switchConfigTab('access');
  }
};

window.btIsLightMode = function () {
  return localStorage.getItem('bt_light_mode') === '1';
};

window.btApplyThemeMode = function () {
  const light = window.btIsLightMode();
  document.body.classList.toggle('light-mode', light);
  const btn = document.getElementById('cfg-theme-btn');
  if (btn) {
    btn.classList.toggle('on', light);
    btn.textContent = light ? '💡 Modo Claro (Ativo)' : '💡 Modo Claro';
  }
};

window.btToggleLightMode = function () {
  localStorage.setItem('bt_light_mode', window.btIsLightMode() ? '0' : '1');
  window.btApplyThemeMode();
};


// Tela cheia + layout forçado (v1.13.7): Automático segue a largura;
// Mobile/Desktop reescrevem as media queries mobile do CSS principal
// (<=900px / altura<=520) para sempre/nunca, num <style> inline — sem duplicar CSS.
// (blob: em <link> era bloqueado pela CSP style-src 'self' e derrubava todo o CSS.)
window.btTransformLayoutCss = function (css, mode) {
  if (mode !== 'mobile' && mode !== 'desktop') return css;
  return css.replace(/@media[^{]+/g, function (q) {
    var m = q.match(/max-width:\s*(\d+)px/);
    var mobileQ = (m && +m[1] <= 900) || /max-height:\s*520px/.test(q);
    var desktopQ = /min-width:\s*769px/.test(q);
    if (mobileQ) return mode === 'mobile' ? '@media all ' : '@media (max-width: 0px) ';
    if (desktopQ) return mode === 'desktop' ? '@media all ' : '@media (max-width: 0px) ';
    return q;
  });
};
var _btCssCache = null;
var _btLayoutSeq = 0;
var _btLayoutApplied = null;
window.btLayoutMode = function () {
  try { var v = localStorage.getItem('bt_layout_mode'); return (v === 'mobile' || v === 'desktop') ? v : 'auto'; } catch (e) { return 'auto'; }
};
// Check pos-troca: o CSS principal esta mesmo aplicado? (variavel --bg
// definida e fundo do body pintado; sem CSS os dois somem.)
window.btLayoutCssOk = function () {
  try {
    var bgVar = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    var bodyBg = getComputedStyle(document.body).backgroundColor;
    return !!bgVar && !!bodyBg && bodyBg !== 'transparent' && bodyBg !== 'rgba(0, 0, 0, 0)';
  } catch (e) { return false; }
};
window.btApplyLayoutMode = async function () {
  var seq = ++_btLayoutSeq;
  var mode = window.btLayoutMode();
  document.body.classList.toggle('bt-force-mobile', mode === 'mobile');
  document.body.classList.toggle('bt-force-desktop', mode === 'desktop');
  document.body.dataset.layoutMode = mode;
  var sel = document.getElementById('cfg-layout-mode');
  if (sel) sel.value = mode;
  var link = document.getElementById('bt-main-css');
  if (!link) return false;
  var style = document.getElementById('bt-layout-css');
  // Folha unica inline depois da primeira troca: voltar ao Automatico
  // poe o CSS ORIGINAL no <style>, sem reativar o <link> — reativar
  // link.disabled=false nao reaplicava a folha no Chrome (v1.13.9:
  // alternar entre os 3 e voltar ao Automatico = Studio sem CSS).
  if (mode === 'auto' && !style) {
    link.disabled = false;
  } else {
    try {
      if (!_btCssCache) {
        var resp = await fetch('/ui/studio.css');
        if (!resp.ok) throw new Error('css ' + resp.status);
        _btCssCache = await resp.text();
        if (_btCssCache.length < 1000 || _btCssCache.indexOf('@media') < 0) throw new Error('css invalido');
      }
      if (seq !== _btLayoutSeq) return false; // troca mais nova venceu
      if (!style) { style = document.createElement('style'); style.id = 'bt-layout-css'; document.head.appendChild(style); }
      style.textContent = mode === 'auto' ? _btCssCache : window.btTransformLayoutCss(_btCssCache, mode);
      link.disabled = true;
    } catch (e) {
      if (seq !== _btLayoutSeq) return false;
      if (style) style.remove();
      link.disabled = false;
    }
  }
  setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 60);
  // Confere depois do paint; quem chamou decide o rollback.
  await new Promise(function (r) { requestAnimationFrame(function () { setTimeout(r, 30); }); });
  if (seq !== _btLayoutSeq) return false;
  var ok = window.btLayoutCssOk();
  if (ok) _btLayoutApplied = mode;
  return ok;
};
window.btSetLayoutMode = async function (mode) {
  var prev = _btLayoutApplied || window.btLayoutMode();
  try { localStorage.setItem('bt_layout_mode', mode); } catch (e) {}
  var ok = await window.btApplyLayoutMode();
  if (!ok && window.btLayoutMode() === mode && prev !== mode) {
    // CSS nao aplicou: volta sozinho ao modo anterior que funcionava.
    try { localStorage.setItem('bt_layout_mode', prev); } catch (e) {}
    var back = await window.btApplyLayoutMode();
    var msg = document.getElementById('cfg-start-msg');
    if (msg) msg.textContent = back
      ? 'O modo de layout não aplicou e voltou sozinho ao anterior.'
      : 'O modo de layout não aplicou; recarregue a página se a interface ficar sem estilo.';
  }
};
window.btSyncFullscreenBtn = function () {
  var on = !!document.fullscreenElement;
  var btn = document.getElementById('cfg-fullscreen-btn');
  if (btn) { btn.setAttribute('aria-pressed', on ? 'true' : 'false'); btn.classList.toggle('on', on); btn.textContent = on ? '⛶ Sair da tela cheia' : '⛶ Tela cheia'; }
};
window.btToggleFullscreen = async function () {
  var msg = document.getElementById('cfg-start-msg');
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else if (msg) msg.textContent = 'Tela cheia não é permitida neste navegador/aparelho — use o modo App instalado.';
  } catch (e) { if (msg) msg.textContent = 'O navegador recusou a tela cheia (permissão/gesto). Tente de novo pelo botão.'; }
  window.btSyncFullscreenBtn();
};
document.addEventListener('fullscreenchange', function () { window.btSyncFullscreenBtn(); window.dispatchEvent(new Event('resize')); });

window.btToggleMobNav = function () {
  document.body.classList.toggle('mob-nav-open');
  const mob = document.getElementById('mob-nav-btn');
  if (mob) mob.setAttribute('aria-expanded',
    document.body.classList.contains('mob-nav-open') ? 'true' : 'false');
};

// Modo compacto da moldura externa do app: header em uma unica linha e
// botoes fora dos editores colapsados no sanduiche. Persistido; ribbons
// e opcoes dos editores nao mudam.
window.btApplyFrameCompact = function () {
  let on = false;
  try { on = localStorage.getItem('bt_frame_compact') === '1'; } catch (e) { /* ok */ }
  document.body.classList.toggle('frame-compact', on);
  if (!on) document.body.classList.remove('mob-nav-open');
  ['frame-compact-btn', 'cfg-compact-btn'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('on', on);
    }
  });
};

window.btToggleFrameCompact = function () {
  const on = !document.body.classList.contains('frame-compact');
  try { localStorage.setItem('bt_frame_compact', on ? '1' : '0'); } catch (e) { /* ok */ }
  window.btApplyFrameCompact();
  window.dispatchEvent(new Event('resize')); // palcos/canvas se reajustam
};

window.btToggleToolsPanel = function (btn) {
  const panel = btn && btn.closest('.ed-tools');
  const ws = btn && btn.closest('.ed-workspace, .vid-workspace, .m3d-workspace');
  if (!panel) return;
  const col = panel.classList.toggle('collapsed');
  if (ws) ws.classList.toggle('tools-collapsed', col);
  btn.textContent = col ? '»' : '«';
  try { if (panel.id) localStorage.setItem('bt_tools_col_' + panel.id, col ? '1' : '0'); } catch (e) { /* ok */ }
  setTimeout(() => {
    if (ws && ws.classList.contains('ed-workspace') && window.edRender) window.edRender();
    window.dispatchEvent(new Event('resize')); // palcos/canvas se reajustam
  }, 20);
};

// Painel lateral do Modelador 3D (Código / Juntas / Modelos) recolhível
window.btToggleM3dSide = function (btn) {
  const ws = btn && btn.closest('.m3d-workspace');
  if (!ws) return;
  const col = ws.classList.toggle('side-collapsed');
  btn.textContent = col ? '«' : '»';
  try { localStorage.setItem('bt_m3d_side_col', col ? '1' : '0'); } catch (e) { /* ok */ }
  setTimeout(() => window.dispatchEvent(new Event('resize')), 20);
};

// ── RIBBON SÓ COMPACTA (Fase 0, v1.13.3) ──
// A ribbon expandida foi removida (decisão do Fausto, 2026-12-18): todas
// as ribbons (texto, imagens, vídeo e 3D) ficam só com os ícones, sem
// toggle de densidade. TODOS os menus sanduíche permanecem intactos
// (moldura externa, ☰ Menu, submenus/contexto e o ☰ de overflow).
// A descoberta do comando é compensada sem poluir a tela: tooltip com
// nome + atalho (quando o atalho existe no código/title), rótulo visível
// ao focar por teclado (:focus-visible, data-rib-label) e busca de
// comandos Ctrl+K sob demanda (btOpenCommandPalette, sem barra fixa).
// A preferência antiga 'bt_rib_density' é ignorada e limpa na carga
// (migração sem quebrar quem tinha 'expanded' salvo).
// Exceções que mantêm texto visível: abas da ribbon (navegação),
// checkbox (regra v1.10.19: nunca perde o texto) e botão só de texto
// sem ícone (o rótulo inteiro fica, não vira 1ª letra).
window.btIsReleaseBuild = function () { return window.BT_RELEASE === true; };

// Pura (testável em node, sem DOM): devolve só o ícone de um innerHTML.
// - Começa com elemento (svg, <strong>N</strong>, <span>📖</span>): o 1º.
// - Começa com texto ("📄 Novo", "— Travessão", "Novo"): o 1º grafema.
// - <input> (arquivo, cor) nunca é descartado: é a ação do botão.
// - REGRA (v1.10.19, Fausto): checkbox NUNCA perde o texto — em nenhuma
//   ribbon. Um rótulo com
//   <input type="checkbox"> volta inteiro, sem cortar o rótulo: sem o
//   texto ("Sangria", "Marcações", "Painel lateral") o checkbox vira um
//   quadradinho sem sentido. Era o bug da compacta: o Marcações sumia.
function ribIconOnlyHtml(html) {
  if (!html) return html;
  const s = String(html);
  if (/<input\b[^>]*type\s*=\s*["']checkbox["']/i.test(s)) return s;
  const inputs = (s.match(/<input\b[^>]*>/gi) || []).join('');
  const trimmed = s.trim();
  if (/^<input\b/i.test(trimmed)) return inputs;
  const noInputs = s.replace(/<input\b[^>]*>/gi, '').trim();
  if (!noInputs) return inputs;
  if (noInputs[0] === '<') {
    const m = noInputs.match(/^<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?>/);
    if (!m) return inputs || noInputs;
    const tag = m[1].toLowerCase();
    if (tag === 'img' || tag === 'br' || tag === 'hr') return m[0] + inputs;
    const close = '</' + tag + '>';
    const end = noInputs.indexOf(close, m[0].length);
    if (end === -1) return m[0] + inputs;
    return noInputs.slice(0, end + close.length) + inputs;
  }
  const first = Array.from(noInputs)[0] || '';
  return first + inputs;
}

// ── ÍCONE × RÓTULO (base da compacta e da descoberta) ──
// ribSplitIconText (pura e testável) separa ícone/rótulo/inputs de cada
// botão: é dela que saem o nome do tooltip/aria-label, o rótulo do foco
// por teclado e o nome buscável no Ctrl+K — e é ela que diz quando um
// botão é só de texto (sem ícone), para o rótulo inteiro ficar visível
// em vez de virar 1ª letra. O agrupamento por .ed-sep
// (ribGroupRibbonPanes) continua porque o menu ☰ de overflow move
// grupos inteiros; as legendas de grupo da expandida saíram com ela.
function _ribFirstGrapheme(s) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const it = seg.segment(s)[Symbol.iterator]().next();
    if (!it.done) return it.value.segment;
  }
  const chars = Array.from(s);
  let g = chars[0] || '';
  let i = 1;
  while (i < chars.length && (chars[i] === '\uFE0F' || chars[i] === '\u200D')) {
    g += chars[i];
    i++;
    if (chars[i - 1] === '\u200D' && i < chars.length) { g += chars[i]; i++; }
  }
  return g;
}

function _ribIsIconChar(ch) {
  if (!ch) return false;
  if (/[\p{L}\p{N}]/u.test(ch)) return false;
  if (/^[.,:;!?'"()[\]{}<>\\/]$/.test(ch)) return false;
  return true;
}

// Pura (testável em node, sem DOM): separa {icon, text, inputs} do
// innerHTML de um botão da ribbon.
// - Começa com <svg>/<img>: o elemento é o ícone, o resto é o rótulo.
// - Começa com <span>/<strong>/<em>/<u>: ícone só se o conteúdo for um
//   símbolo/emoji (ex.: <span>📖</span>); se for letra (ex.: <strong>N</strong>)
//   é o próprio rótulo, sem ícone.
// - Começa com texto: o 1º grafema é o ícone se for símbolo/emoji
//   ("📄 Novo" → ícone 📄, rótulo "Novo"); se for letra/dígito ("Novo",
//   "Ajustar") não há ícone — o texto inteiro é o rótulo.
// - <input> (arquivo, cor, checkbox) nunca é descartado: vai em inputs.
// - Começa com <input> (rótulo de checkbox): ícone e rótulo vazios.
function ribSplitIconText(html) {
  if (!html) return { icon: '', text: '', inputs: '' };
  const s = String(html);
  const inputs = (s.match(/<input\b[^>]*>/gi) || []).join('');
  let work = s.replace(/<input\b[^>]*>/gi, '').trim();
  // REGRA (v1.10.19): rótulo de checkbox é controle, não botão — o texto
  // nunca é cortado. Antes voltava
  // text: '' e o rótulo sumia ("Marcações", "Painel lateral").
  if (/^<input\b/i.test(s.trim())) {
    const stripTags0 = t => t.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    return { icon: '', text: stripTags0(work), inputs };
  }
  if (!work) return { icon: '', text: '', inputs };
  const stripTags = t => t.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  if (work[0] === '<') {
    const m = work.match(/^<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?>/);
    if (!m) return { icon: '', text: stripTags(work), inputs };
    const tag = m[1].toLowerCase();
    if (tag === 'br' || tag === 'hr') return ribSplitIconText(work.slice(m[0].length));
    if (tag === 'svg' || tag === 'img') {
      const close = '</' + tag + '>';
      const end = work.indexOf(close, m[0].length);
      const el = end === -1 ? m[0] : work.slice(0, end + close.length);
      return { icon: el, text: stripTags(work.slice(el.length)), inputs };
    }
    const close = '</' + tag + '>';
    const end = work.indexOf(close, m[0].length);
    if (end === -1) return { icon: '', text: stripTags(work), inputs };
    const el = work.slice(0, end + close.length);
    const inner = work.slice(m[0].length, end);
    const innerText = stripTags(inner);
    if (innerText && Array.from(innerText).every(_ribIsIconChar)) {
      return { icon: el, text: stripTags(work.slice(el.length)), inputs };
    }
    return { icon: '', text: stripTags(work), inputs };
  }
  const g = _ribFirstGrapheme(work);
  if (_ribIsIconChar(g)) return { icon: g, text: stripTags(work.slice(g.length)), inputs };
  return { icon: '', text: stripTags(work), inputs };
}

// Separa ícone/rótulo de um botão da ribbon em .rib-ico/.rib-txt, para a
// compacta mostrar só o ícone (ou o texto inteiro, se não há ícone).
// Não toca em .doc-view-big, no botão
// "?" de ajuda do Morph (dentro de .vid-hint-wrap) nem nos botões de
// aba/toggle (fora das abas). Idempotente via dataset.ribStyled.
function ribWrapRibbonButton(el) {
  if (!el || el.dataset.ribStyled) return;
  if (el.classList.contains('doc-view-big')) return;
  if (el.closest('.vid-hint-wrap')) return;
  // REGRA (v1.10.19): rótulo com checkbox nunca vira botão vertical —
  // o checkbox e o texto ficam como estão, nos dois modos.
  if (el.querySelector && el.querySelector('input[type="checkbox"]')) return;
  const split = ribSplitIconText(el.innerHTML);
  let out = '';
  if (split.icon) out += '<span class="rib-ico">' + split.icon + '</span>';
  if (split.text) out += '<span class="rib-txt' + (split.icon ? '' : ' rib-txt-only') + '">' + split.text + '</span>';
  if (split.inputs) out += '<span class="rib-ctl">' + split.inputs + '</span>';
  if (out) el.innerHTML = out;
  el.classList.add('rib-v');
  el.dataset.ribStyled = '1';
}

// Agrupa cada aba da ribbon em .rib-group (um por trecho entre .ed-sep)
// e separa ícone/rótulo dos botões. O grupo é a unidade do menu ☰ de
// overflow (grupo inteiro, nunca partido). Idempotente via
// dataset.ribGrouped. Chamado no início de btInitCollapsibles, antes de
// aplicar a compacta.
function ribGroupRibbonPanes() {
  document.querySelectorAll('.doc-ribbon-pane:not(.doc-view-pane)').forEach(pane => {
    if (pane.dataset.ribGrouped) return;
    pane.dataset.ribGrouped = '1';
    const children = Array.from(pane.children);
    const runs = [];
    let cur = [];
    children.forEach(ch => {
      if (ch.classList && ch.classList.contains('ed-sep')) {
        if (cur.length) runs.push(cur);
        cur = [];
        ch.remove();
      } else cur.push(ch);
    });
    if (cur.length) runs.push(cur);
    let lastGroup = null;
    runs.forEach(run => {
      const onlyNote = run.length === 1 && run[0].classList && run[0].classList.contains('ref-name');
      if (onlyNote && lastGroup) {
        const note = document.createElement('div');
        note.className = 'rib-note';
        note.textContent = run[0].textContent.trim();
        lastGroup.appendChild(note);
        run[0].remove();
        return;
      }
      const group = document.createElement('div');
      group.className = 'rib-group';
      const isDetailsOnly = run.length === 1 && run[0].tagName === 'DETAILS';
      if (isDetailsOnly) {
        group.appendChild(run[0]);
      } else {
        const body = document.createElement('div');
        body.className = 'rib-group-btns';
        run.forEach(el => body.appendChild(el));
        group.appendChild(body);
      }
      pane.appendChild(group);
      lastGroup = group;
    });
  });
  // O grupo do zoom (.ed-zoom-wrap) fica alinhado à direita — a classe
  // só pode ser marcada aqui, porque o grupo só existe depois do
  // agrupamento por .ed-sep.
  document.querySelectorAll('#ed-rib-canvas .rib-group').forEach(g => {
    if (g.querySelector('.ed-zoom-wrap')) g.classList.add('rib-group-zoom');
  });
  // Hambúrguer de overflow (v1.10.19): um por aba, depois do agrupamento.
  document.querySelectorAll('.doc-ribbon-pane').forEach(ribInitOverflow);
  document.querySelectorAll('.doc-ribbon-pane button.mini-btn, .doc-ribbon-pane label.mini-btn').forEach(ribWrapRibbonButton);
}

// ── RIBBON: OVERFLOW PARA O MENU HAMBÚRGUER (v1.10.19) ──
// Regra do Fausto: a ribbon nunca esconde, corta ou compacta um item sem
// texto para caber — se o espaço não der, os grupos que não couberem vão
// inteiros para um menu hambúrguer (☰), acessível, em vez de sumirem.
// Um grupo nunca é partido ao meio e um checkbox nunca vai sozinho: o
// grupo inteiro (com o texto do checkbox) vai para o menu.
// Como funciona: ribApplyOverflow(pane) primeiro devolve todos os grupos
// ao lugar, mede a largura da aba visível e move os grupos do fim para o
// menu até caber (sempre fica pelo menos 1 grupo visível). O botão ☰
// mostra quantos grupos estão no menu. Roda na carga, ao trocar de aba
// e ao redimensionar a janela (debounce).
// Abas escondidas (display:none) têm largura 0 e são puladas — o overflow
// delas é aplicado quando a aba é aberta.
function ribOverflowSplit(widths, avail) {
  if (!widths || !widths.length) return { visible: [], overflow: [] };
  const visible = widths.map((_, i) => i);
  const overflow = [];
  let total = widths.reduce((a, b) => a + b, 0);
  while (visible.length > 1 && total > avail) {
    const last = visible.pop();
    overflow.unshift(last);
    total -= widths[last];
  }
  return { visible, overflow };
}

function ribInitOverflow(pane) {
  if (!pane || pane.dataset.ribOverflowInit) return;
  pane.dataset.ribOverflowInit = '1';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mini-btn rib-overflow-btn';
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  btn.title = 'Mais itens da ribbon: os grupos que não couberam nesta largura estão aqui';
  btn.setAttribute('aria-label', 'Mais itens da ribbon');
  btn.textContent = '☰';
  btn.style.display = 'none';
  const menu = document.createElement('div');
  menu.className = 'rib-overflow-menu';
  menu.style.display = 'none';
  menu.setAttribute('role', 'menu');
  pane.appendChild(btn);
  pane.appendChild(menu);
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const open = menu.style.display !== 'none';
    if (open) { menu.style.display = 'none'; btn.setAttribute('aria-expanded', 'false'); return; }
    menu.style.display = 'flex';
    btn.setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('click', e => {
    if (menu.style.display === 'none') return;
    if (!menu.contains(e.target) && e.target !== btn) {
      menu.style.display = 'none';
      btn.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.style.display !== 'none') {
      menu.style.display = 'none';
      btn.setAttribute('aria-expanded', 'false');
    }
  });
}

function ribApplyOverflow(pane) {
  if (!pane) return;
  const btn = pane.querySelector(':scope > .rib-overflow-btn');
  const menu = pane.querySelector(':scope > .rib-overflow-menu');
  if (!btn || !menu) return;
  // Devolve os grupos ao lugar, na ordem original, antes de medir.
  const back = Array.from(menu.querySelectorAll(':scope > .rib-group'))
    .sort((a, b) => (+a.dataset.ribOverflowIndex || 0) - (+b.dataset.ribOverflowIndex || 0));
  back.forEach(g => pane.insertBefore(g, btn));
  menu.style.display = 'none';
  btn.setAttribute('aria-expanded', 'false');
  if (!pane.clientWidth) return; // aba escondida: mede quando abrir
  const groups = Array.from(pane.querySelectorAll(':scope > .rib-group'));
  groups.forEach((g, i) => { if (g.dataset.ribOverflowIndex === undefined) g.dataset.ribOverflowIndex = String(i); });
  const widths = groups.map(g => g.offsetWidth || 0);
  const btnW = 48;
  const split = ribOverflowSplit(widths, pane.clientWidth - btnW);
  if (!split.overflow.length) { btn.style.display = 'none'; return; }
  split.overflow.forEach(i => menu.appendChild(groups[i]));
  btn.textContent = '☰ ' + split.overflow.length;
  btn.style.display = '';
}

function ribApplyOverflowAll() {
  document.querySelectorAll('.doc-ribbon-pane').forEach(ribApplyOverflow);
}
let _ribOverflowResizeT = null;
window.addEventListener('resize', () => {
  clearTimeout(_ribOverflowResizeT);
  _ribOverflowResizeT = setTimeout(ribApplyOverflowAll, 150);
});

// Pura (testável em node, sem DOM): atalho declarado num title, só quando
// o parêntese é só o atalho — "(Ctrl+Z)", "(Ctrl+Y / Ctrl+Shift+Z)",
// "(atalho: Alt+- ou digite -- + espaço)". Parêntese descritivo que só
// menciona um atalho no meio ("(o texto some; Ctrl+Z desfaz)") NÃO é o
// atalho do comando e volta ''. Nada é inventado: sem atalho no title,
// sem atalho no tooltip.
function ribShortcutFromTitle(title) {
  if (!title) return '';
  const s = String(title);
  const sole = s.match(/\((?:atalho:\s*)?((?:Ctrl|Alt|Shift)(?:\+[^\s()/]+)+(?:\s*\/\s*(?:Ctrl|Alt|Shift)(?:\+[^\s()/]+)+)*)\)/);
  if (sole) return sole[1].replace(/\s+/g, ' ').trim();
  const named = s.match(/\(atalho:\s*((?:Ctrl|Alt|Shift)(?:\+[^\s()/]+)+)(?:\s+ou\s+[^)]*)?\)/);
  return named ? named[1] : '';
}

// Pura (testável em node, sem DOM): nome buscável sem acento/caixa, para
// o Ctrl+K achar "Retícula" digitando "reticula".
function ribCommandNormalize(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

// Pura (testável em node, sem DOM): filtra comandos [{name, shortcut}]
// pela busca — todos os termos precisam aparecer no nome ou no atalho.
// Busca vazia devolve tudo (a lista inicial do painel).
function ribCommandFilter(commands, query) {
  const terms = ribCommandNormalize(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return (commands || []).slice();
  return (commands || []).filter(c => {
    const hay = ribCommandNormalize((c.name || '') + ' ' + (c.shortcut || ''));
    return terms.every(t => hay.indexOf(t) !== -1);
  });
}

// Aplica a ribbon compacta (único modo) em todas as ribbons: só o ícone
// visível, nome + atalho no title/aria-label e em data-rib-label (rótulo
// do foco por teclado e nome do Ctrl+K). Idempotente: rodar de novo não
// perde nome nem ícone (o nome já gravado em data-rib-label vence).
function btApplyRibbonCompact() {
  document.body.classList.add('rib-compact');
  // Migração da Fase 0: a preferência de densidade não existe mais.
  try { localStorage.removeItem('bt_rib_density'); } catch (e) { /* ok */ }
  // Só os botões/rótulos da ribbon; selects e inputs de valor (zoom, DPI,
  // tamanho de fonte) continuam — são controles, não botões com rótulo.
  document.querySelectorAll('.doc-ribbon button.mini-btn, .doc-ribbon label.mini-btn, .doc-ribbon button.doc-view-big, .doc-ribbon label.ed-chk, .doc-ribbon label.doc-cover-chk').forEach(el => {
    if (el.classList.contains('rib-collapse-btn') || el.classList.contains('rib-overflow-btn')) return;
    const split = ribSplitIconText(el.innerHTML);
    const title = (el.getAttribute('title') || '').trim().replace(/\s+/g, ' ');
    const shortcut = ribShortcutFromTitle(title);
    // Nome do comando: rótulo visível original; sem rótulo (só ícone/SVG),
    // o title sem o parêntese do atalho; por fim o texto que sobrou.
    // Rótulo curto demais ("N", "I", "A", "+") não é nome de comando:
    // nesses, o nome vem do title ("Negrito", "Cor do texto"...).
    let name = (el.dataset.ribLabel || (split.text && split.text.length > 2 ? split.text : '') || '').trim();
    if (!name && title) name = title.replace(/\s*\((?:atalho:\s*)?(?:Ctrl|Alt|Shift)(?:\+[^\s()/]+)+(?:\s*\/\s*(?:Ctrl|Alt|Shift)(?:\+[^\s()/]+)+)*\)\s*$/, '').trim();
    if (!name) name = (split.text || '').trim();
    if (!name) name = (el.textContent || '').trim().replace(/\s+/g, ' ');
    if (name) {
      el.dataset.ribLabel = name;
      if (shortcut) el.dataset.ribShortcut = shortcut;
      // Tooltip nome + atalho: title descritivo existente fica (já traz
      // os dois); sem title, monta "Nome (Atalho)".
      if (!title) el.setAttribute('title', shortcut ? name + ' (' + shortcut + ')' : name);
      if (!el.getAttribute('aria-label')) {
        el.setAttribute('aria-label', shortcut ? name + ' (' + shortcut + ')' : name);
      }
    }
    // REGRA (v1.10.19, Fausto): checkbox NUNCA perde o texto — em TODAS
    // as ribbons. Qualquer rótulo com <input type="checkbox"> fica fora
    // da transformação, com o texto visível.
    if (el.querySelector && el.querySelector('input[type="checkbox"]')) return;
    // Botão só de texto (sem ícone): o rótulo inteiro fica visível —
    // virar 1ª letra ("Novo" → "N") esconderia o comando.
    if (!split.icon && split.text) return;
    el.innerHTML = ribIconOnlyHtml(el.innerHTML);
  });
}

// ── BUSCA DE COMANDOS Ctrl+K (Fase 0) ──
// Painel sob demanda (nada permanente na tela): digitar o nome da ação,
// setas navegam, Enter executa o comando existente (o clique no próprio
// botão/rótulo da ribbon — nenhum comando novo nem duplicado), Esc fecha
// e devolve o foco. Lista só o que está no editor/ribbon visível agora
// (inclui grupos no menu ☰ de overflow e as abas da ribbon); comando de
// outro editor escondido não entra, para não executar fora de contexto.
let _btCmdkEl = null;
let _btCmdkItems = [];
let _btCmdkSel = 0;
let _btCmdkReturnFocus = null;

function btCollectRibbonCommands() {
  const out = [];
  document.querySelectorAll('.doc-ribbon').forEach(rib => {
    if (!rib.getClientRects().length) return; // editor escondido
    rib.querySelectorAll('button.doc-rib-tab').forEach(el => {
      const name = (el.textContent || '').trim().replace(/\s+/g, ' ');
      if (name) out.push({ name: 'Aba ' + name, shortcut: '', el });
    });
    rib.querySelectorAll('.doc-ribbon-pane').forEach(pane => {
      if (pane.style.display === 'none') return; // aba não aberta
      pane.querySelectorAll('button.mini-btn, label.mini-btn, button.doc-view-big, label.ed-chk, label.doc-cover-chk').forEach(el => {
        if (el.classList.contains('rib-overflow-btn') || el.disabled) return;
        const name = (el.dataset.ribLabel || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
        if (name) out.push({ name, shortcut: el.dataset.ribShortcut || '', el });
      });
    });
  });
  return out;
}

function btCloseCommandPalette() {
  if (_btCmdkEl) { _btCmdkEl.remove(); _btCmdkEl = null; }
  _btCmdkItems = [];
  if (_btCmdkReturnFocus && _btCmdkReturnFocus.focus) _btCmdkReturnFocus.focus();
  _btCmdkReturnFocus = null;
}

function btRenderCommandPalette(listEl, query) {
  const found = ribCommandFilter(btCollectRibbonCommands(), query).slice(0, 40);
  _btCmdkItems = found;
  _btCmdkSel = Math.min(_btCmdkSel, Math.max(0, found.length - 1));
  listEl.innerHTML = '';
  found.forEach((c, i) => {
    const item = document.createElement('div');
    item.className = 'bt-cmdk-item' + (i === _btCmdkSel ? ' sel' : '');
    item.id = 'bt-cmdk-item-' + i;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', i === _btCmdkSel ? 'true' : 'false');
    const nm = document.createElement('span');
    nm.textContent = c.name;
    item.appendChild(nm);
    if (c.shortcut) {
      const sc = document.createElement('span');
      sc.className = 'bt-cmdk-sc';
      sc.textContent = c.shortcut;
      item.appendChild(sc);
    }
    item.addEventListener('click', () => btRunCommandPaletteItem(i));
    listEl.appendChild(item);
  });
  if (!found.length) {
    const empty = document.createElement('div');
    empty.className = 'bt-cmdk-empty';
    empty.textContent = 'Nenhum comando com esse nome nesta ribbon.';
    listEl.appendChild(empty);
  }
  const input = _btCmdkEl && _btCmdkEl.querySelector('.bt-cmdk-input');
  if (input) input.setAttribute('aria-activedescendant', found.length ? 'bt-cmdk-item-' + _btCmdkSel : '');
  const sel = listEl.children[_btCmdkSel];
  if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
}

function btRunCommandPaletteItem(i) {
  const c = _btCmdkItems[i];
  if (!c) return;
  const el = c.el;
  btCloseCommandPalette();
  // Executa a ação existente: o clique no próprio botão/rótulo (rótulo de
  // arquivo/cor abre o seletor, checkbox alterna, aba troca de aba).
  el.click();
}

window.btOpenCommandPalette = function () {
  if (_btCmdkEl) { btCloseCommandPalette(); return; }
  if (typeof btAnyModalOpen === 'function' && btAnyModalOpen()) return;
  _btCmdkReturnFocus = document.activeElement;
  _btCmdkSel = 0;
  const wrap = document.createElement('div');
  wrap.className = 'bt-cmdk-overlay';
  const panel = document.createElement('div');
  panel.className = 'bt-cmdk';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Buscar comando da ribbon');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'bt-cmdk-input';
  input.placeholder = 'Buscar comando… (setas + Enter, Esc fecha)';
  input.setAttribute('aria-label', 'Buscar comando');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'bt-cmdk-list');
  const list = document.createElement('div');
  list.className = 'bt-cmdk-list';
  list.id = 'bt-cmdk-list';
  list.setAttribute('role', 'listbox');
  panel.appendChild(input);
  panel.appendChild(list);
  wrap.appendChild(panel);
  wrap.addEventListener('click', e => { if (e.target === wrap) btCloseCommandPalette(); });
  input.addEventListener('input', () => { _btCmdkSel = 0; btRenderCommandPalette(list, input.value); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); btCloseCommandPalette(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); _btCmdkSel = Math.min(_btCmdkItems.length - 1, _btCmdkSel + 1); btRenderCommandPalette(list, input.value); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); _btCmdkSel = Math.max(0, _btCmdkSel - 1); btRenderCommandPalette(list, input.value); }
    else if (e.key === 'Enter') { e.preventDefault(); btRunCommandPaletteItem(_btCmdkSel); }
  });
  document.body.appendChild(wrap);
  _btCmdkEl = wrap;
  btRenderCommandPalette(list, '');
  input.focus();
};

// Ctrl+K (Cmd+K no Mac): não rouba de campo de formulário (input/
// textarea/select) nem de modal aberto; no texto do documento
// (contentEditable) abre, como nos editores — nenhum atalho existente
// usa Ctrl+K.
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if ((e.key || '').toLowerCase() !== 'k') return;
  const t = e.target;
  if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')) return;
  e.preventDefault();
  window.btOpenCommandPalette();
});

// ── RIBBON AUTO-OCULTAR NO MOUSE OVER (v1.10.34, Fausto) ──
// Checkbox "Auto-ocultar ribbon" em todas as ribbons (texto, imagens,
// vídeo e 3D), desligado por padrão. Ligado, cada ribbon recolhe para
// uma faixa fina com alça; passar o mouse sobre a faixa/ribbon mostra o
// painel como overlay sobre o topo do palco (position:absolute), sem
// empurrar nem redimensionar o palco a cada hover. Sair oculta de novo.
// Foco de teclado dentro da ribbon e menu de overflow aberto mantêm o
// painel visível; toque/clique na alça fixa/abre em telas sem hover.
// A preferência é por usuário (localStorage bt_rib_autohide) e não
// vai para o documento. No celular a gaveta continua
// sendo o mecanismo (CSS desliga o overlay no breakpoint mobile).
const RIB_AUTOHIDE_KEY = 'bt_rib_autohide';
function ribAutoHideSaved(saved) { return saved === '1'; }
// Modal/tela sobreposta aberta trava a revelação da ribbon: ela fica
// atrás do overlay (z-index) e hover/foco/toque não a trazem para a
// frente. Vale para qualquer overlay, não só Universos & Coerência.
const BT_MODAL_SELECTOR = '.overlay, .lore-dialog-overlay, .bt-modal-overlay, #ed-print-preview-overlay';
function btIsModalOverlayVisible(display, visibility, rectCount) {
  return display !== 'none' && visibility !== 'hidden' && rectCount > 0;
}
function btAnyModalOpen() {
  if (typeof document === 'undefined' || !document.querySelectorAll) return false;
  return [...document.querySelectorAll(BT_MODAL_SELECTOR)].some(el => {
    const s = getComputedStyle(el);
    return btIsModalOverlayVisible(s.display, s.visibility, el.getClientRects().length);
  });
}
let btModalOpenState = false;
function btSyncModalOpenState() {
  if (typeof document === 'undefined' || !document.body) return false;
  const open = btAnyModalOpen();
  if (open && !btModalOpenState) {
    // Ao abrir, desfaz qualquer revelação em curso (hover/foco/toque):
    // fechar o modal não deve ressuscitar a ribbon já aberta.
    document.querySelectorAll('.doc-ribbon').forEach(rib => {
      rib.classList.remove('rib-autohide-hover', 'rib-autohide-open', 'rib-autohide-focus');
      ribAutoHideSync(rib);
    });
  }
  btModalOpenState = open;
  document.body.classList.toggle('bt-modal-open', open);
  return open;
}
let btModalObserverStarted = false;
function btInitModalOpenWatch() {
  if (btModalObserverStarted || typeof document === 'undefined' || !document.body) return;
  btModalObserverStarted = true;
  btSyncModalOpenState();
  new MutationObserver(() => btSyncModalOpenState()).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'],
  });
}
if (typeof window !== 'undefined') {
  window.btAnyModalOpen = btAnyModalOpen;
  window.btSyncModalOpenState = btSyncModalOpenState;
}
function ribAutoHideRevealed(rib) {
  if (btModalOpenState || document.body.classList.contains('bt-modal-open')) return false;
  if (!document.body.classList.contains('rib-autohide')) return true;
  if (rib.classList.contains('rib-autohide-hover')) return true;
  if (rib.classList.contains('rib-autohide-open')) return true;
  if (rib.classList.contains('rib-autohide-focus')) return true;
  const menu = rib.querySelector('.rib-overflow-menu');
  if (menu && menu.style.display !== 'none' && menu.style.display !== '') return true;
  return false;
}
function ribAutoHideSync(rib) {
  const handle = rib.querySelector(':scope > .rib-autohide-handle');
  if (handle) handle.setAttribute('aria-expanded', ribAutoHideRevealed(rib) ? 'true' : 'false');
}
window.btSetRibbonAutoHide = function (enabled, save, sourceRib) {
  const on = !!enabled;
  document.body.classList.toggle('rib-autohide', on);
  document.querySelectorAll('.rib-autohide-check').forEach(c => { c.checked = on; });
  document.querySelectorAll('.doc-ribbon').forEach(rib => {
    if (!on || rib !== sourceRib) {
      rib.classList.remove('rib-autohide-hover', 'rib-autohide-open');
    }
    if (on && rib === sourceRib && !btSyncModalOpenState()) rib.classList.add('rib-autohide-hover');
    ribAutoHideSync(rib);
  });
  if (save !== false) { try { localStorage.setItem(RIB_AUTOHIDE_KEY, on ? '1' : '0'); } catch (e) { /* ok */ } }
  setTimeout(() => { ribApplyOverflowAll(); window.dispatchEvent(new Event('resize')); }, 20);
};
function ribInitAutoHide(rib, tabs) {
  if (!rib || !tabs || rib.querySelector(':scope > .rib-autohide-handle')) return;
  const body = rib.querySelector(':scope > .doc-ribbon-body');
  if (!body) return;
  const panel = document.createElement('div');
  panel.className = 'rib-autohide-panel';
  rib.insertBefore(panel, tabs);
  panel.appendChild(tabs);
  panel.appendChild(body);
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'rib-autohide-handle';
  handle.textContent = '▾ Ribbon';
  handle.title = 'Mostrar a ribbon: passe o mouse sobre esta faixa, ou toque/clique para fixar aberta';
  handle.setAttribute('aria-label', 'Mostrar ou ocultar a ribbon');
  handle.setAttribute('aria-expanded', 'true');
  rib.insertBefore(handle, panel);
  const label = document.createElement('label');
  label.className = 'ed-chk rib-autohide-toggle';
  label.title = 'Auto-ocultar a ribbon para devolver espaço ao palco: ela recolhe para uma faixa fina e reaparece ao passar o mouse sobre a faixa, com foco de teclado dentro dela, ou tocando na faixa';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'rib-autohide-check';
  check.setAttribute('aria-label', 'Auto-ocultar ribbon');
  label.appendChild(check);
  label.appendChild(document.createTextNode(' Auto-ocultar ribbon'));
  check.addEventListener('change', () => window.btSetRibbonAutoHide(check.checked, true, rib));
  const quick = tabs.querySelector('.doc-ribbon-quick');
  if (quick) quick.appendChild(label); else tabs.appendChild(label);
  handle.addEventListener('click', e => {
    e.stopPropagation();
    if (btSyncModalOpenState()) return;
    if (!document.body.classList.contains('rib-autohide')) return;
    rib.classList.toggle('rib-autohide-open');
    ribAutoHideSync(rib);
  });
  rib.addEventListener('pointerenter', e => {
    if (e.pointerType === 'touch') return;
    if (btSyncModalOpenState()) return;
    if (!document.body.classList.contains('rib-autohide')) return;
    rib.classList.add('rib-autohide-hover');
    ribAutoHideSync(rib);
  });
  rib.addEventListener('pointerleave', e => {
    if (e.pointerType === 'touch') return;
    rib.classList.remove('rib-autohide-hover');
    ribAutoHideSync(rib);
  });
  rib.addEventListener('focusin', () => {
    if (btSyncModalOpenState()) { rib.classList.remove('rib-autohide-focus'); ribAutoHideSync(rib); return; }
    rib.classList.add('rib-autohide-focus'); ribAutoHideSync(rib);
  });
  rib.addEventListener('focusout', e => {
    if (!e.relatedTarget || !rib.contains(e.relatedTarget)) {
      rib.classList.remove('rib-autohide-focus');
      ribAutoHideSync(rib);
    }
  });
  rib.addEventListener('click', () => setTimeout(() => ribAutoHideSync(rib), 0));
}

// Todas as faixas (ribbons) podem ser recolhidas: botão ▴ na linha das abas ou duplo clique numa aba.
// Recolhida, fica só a linha das abas; clicar numa aba abre de novo.
function btInitCollapsibles() {
  btInitModalOpenWatch();
  // Agrupa os botões (unidade do ☰ de overflow) e separa ícone/rótulo
  // antes de aplicar a compacta, para o nome do comando sair do rótulo
  // original (tooltip/foco/Ctrl+K).
  ribGroupRibbonPanes();
  document.querySelectorAll('.doc-ribbon').forEach((rib, idx) => {
    const tabs = rib.querySelector('.doc-ribbon-tabs');
    if (!tabs || tabs.querySelector('.rib-collapse-btn')) return;
    const key = 'bt_rib_col_' + (rib.id || ('r' + idx));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-btn rib-collapse-btn';
    btn.title = 'Recolher/expandir a faixa de botões (ribbon). Duplo clique numa aba também recolhe.';
    btn.textContent = '▴';
    const apply = col => {
      rib.classList.toggle('rib-collapsed', col);
      btn.textContent = col ? '▾' : '▴';
      try { localStorage.setItem(key, col ? '1' : '0'); } catch (e) { /* ok */ }
      setTimeout(() => { if (window.edRender) window.edRender(); window.dispatchEvent(new Event('resize')); }, 20);
    };
    btn.onclick = e => { e.stopPropagation(); apply(!rib.classList.contains('rib-collapsed')); };
    const quick = tabs.querySelector('.doc-ribbon-quick');
    if (quick) quick.appendChild(btn); else { btn.style.marginLeft = 'auto'; tabs.appendChild(btn); }
    ribInitAutoHide(rib, tabs);
    tabs.querySelectorAll('.doc-rib-tab').forEach(t => {
      t.addEventListener('click', () => { if (rib.classList.contains('rib-collapsed')) apply(false); });
      t.addEventListener('dblclick', () => apply(true));
    });
    let saved = false;
    try { saved = localStorage.getItem(key) === '1'; } catch (e) { /* ok */ }
    if (saved) apply(true);
  });
  // ferramentas e painel 3D: lembram se estavam recolhidos
  document.querySelectorAll('.ed-tools[id]').forEach(panel => {
    let col = false;
    try { col = localStorage.getItem('bt_tools_col_' + panel.id) === '1'; } catch (e) { /* ok */ }
    const b = panel.querySelector('.ed-tools-collapse-btn');
    if (col && b && !panel.classList.contains('collapsed')) window.btToggleToolsPanel(b);
  });
  try {
    const b = document.querySelector('.m3d-side-collapse-btn');
    if (b && localStorage.getItem('bt_m3d_side_col') === '1') window.btToggleM3dSide(b);
  } catch (e) { /* ok */ }
  // Ribbon só compacta (Fase 0): sem toggle nem preferência de
  // densidade — btApplyRibbonCompact limpa o 'bt_rib_density' antigo.
  btApplyRibbonCompact();
  let autoHide = false;
  try { autoHide = ribAutoHideSaved(localStorage.getItem(RIB_AUTOHIDE_KEY)); } catch (e) { /* ok */ }
  window.btSetRibbonAutoHide(autoHide, false);
  // Overflow (v1.10.19): mede as abas visíveis agora; ao trocar de aba,
  // a aba que abre (antes escondida, largura 0) é medida na hora.
  setTimeout(ribApplyOverflowAll, 50);
  document.addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('.doc-rib-tab')) {
      setTimeout(ribApplyOverflowAll, 30);
    }
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', btInitCollapsibles);
else setTimeout(btInitCollapsibles, 0);

window.btCloseMobPanes = function () {
  ['ribbon', 'tools', 'layers'].forEach(k => {
    document.body.classList.remove('mob-pane-' + k);
    document.getElementById('mob-btn-' + k)?.classList.remove('on');
  });
};

window.btToggleMobPane = function (which) {
  const cls = 'mob-pane-' + which;
  const wasOn = document.body.classList.contains(cls);
  window.btCloseMobPanes();
  if (!wasOn) {
    document.body.classList.add(cls);
    document.getElementById('mob-btn-' + which)?.classList.add('on');
    // A ribbon estava escondida (display:none) no celular, então o
    // overflow (☰) não tinha como ser medido antes — e sem recalcular
    // ao abrir a gaveta os grupos ficavam estourando a gaveta em vez
    // de irem para o menu. Mede de novo com a gaveta visível.
    if (which === 'ribbon') setTimeout(ribApplyOverflowAll, 30);
  }
};

window.btMobUndo = function () {
  if (document.getElementById('ed-tab-video')?.classList.contains('on') && window.vidUndo) window.vidUndo();
  else if (document.getElementById('ed-tab-doc')?.classList.contains('on') && window.docUndo) window.docUndo();
  else if (window.edUndo) window.edUndo();
};

window.btMobRedo = function () {
  if (document.getElementById('ed-tab-video')?.classList.contains('on') && window.vidRedo) window.vidRedo();
  else if (document.getElementById('ed-tab-doc')?.classList.contains('on') && window.docRedo) window.docRedo();
  else if (window.edRedo) window.edRedo();
};

document.addEventListener('pointerdown', e => {
  if (window.innerWidth > 768 && window.innerHeight > 520) return; // só no layout de celular (em pé ou deitado)
  if (e.target && e.target.closest && (e.target.closest('#ed-viewport') || e.target.closest('#vid-stage') || e.target.closest('.doc-pages'))) {
    window.btCloseMobPanes();
    document.body.classList.remove('mob-nav-open');
  }
});

loadMe();
window.btApplyAiMode();
window.btApplyThemeMode();
window.btApplyFrameCompact();
window.btApplyLayoutMode();
window.btSyncFullscreenBtn();

(function applyInitialViewParam() {
  const v = new URLSearchParams(window.location.search).get('view');
  if (v && ['doc', 'image', 'video', 'model3d'].includes(v)) {
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    switchTab('editors', edBtn);
    switchEditorTab(v);
    return;
  }
  // Deep-link por hash: #editors:video, #editors, #image, #chat,
  // #projects, #config (e #doc/#video/#model3d como atalho do editor).
  // Hash desconhecido é ignorado (âncoras internas continuam valendo).
  const applyHash = () => {
    const h = decodeURIComponent((location.hash || '').replace(/^#/, '')).trim();
    if (!h) return;
    const [head, sub] = h.split(/[:/]/);
    const editorSubs = ['image', 'doc', 'video', 'model3d'];
    // #image é a Galeria (data-tab); editor de imagens é #editors:image.
    if (head === 'editors' || ['doc', 'video', 'model3d'].includes(head)) {
      const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
      if (edBtn && edBtn.style.display === 'none') return;
      switchTab('editors', edBtn);
      switchEditorTab(editorSubs.includes(sub) ? sub
                      : editorSubs.includes(head) ? head : btCurrentEditorSub());
    } else if (['projects', 'image', 'chat', 'config'].includes(head)) {
      const btn = document.querySelector(`.tab-btn[data-tab="${head}"]`);
      if (btn && btn.style.display !== 'none') btn.click();
    }
  };
  applyHash();
  window.addEventListener('hashchange', applyHash);
})();

// ================= APP INSTALÁVEL (PWA) =================
// O navegador só registra o service worker em contexto seguro (HTTPS ou localhost).
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  const b = document.getElementById('btn-install');
  if (b) b.style.display = '';
});
async function installApp() {
  if (!installPrompt) { alert('Use o menu do navegador → "Instalar app" / "Adicionar à tela inicial".'); return; }
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
  const b = document.getElementById('btn-install');
  if (b) b.style.display = 'none';
}

window.btGetDefault3DEngine = function () {
  try { return localStorage.getItem('bt_3d_engine') === 'webgl2' ? 'webgl2' : 'canvas2d'; } catch (e) { return 'canvas2d'; }
};

window.btSaveDefault3DEngine = function (val) {
  const v = val === 'webgl2' ? 'webgl2' : 'canvas2d';
  try { localStorage.setItem('bt_3d_engine', v); } catch (e) {}
  if (window.m3dSetEngine) m3dSetEngine(v, true);
  if (window.setStatus) setStatus(`Motor 3D padrão definido: ${v === 'webgl2' ? 'WebGL2 (GPU MatCap)' : 'Canvas 2D (Universal)'}.`);
};

window.toggleConsoleNetLog = async function (enabled) {
  try {
    const r = await fetch('/api/config/console-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ monitor_network: !!enabled }),
    });
    const d = await r.json();
    if (window.setStatus) setStatus(d && d.monitor_network ? 'Monitoramento de rede no console ativado.' : 'Console de rede silenciado.');
  } catch (e) { /* ignore */ }
};

window.toggleAppWindowMode = async function (enabled) {
  try {
    const r = await fetch('/api/config/app-window', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_window: !!enabled }),
    });
    const d = await r.json();
    if (window.setStatus) setStatus(d && d.app_window ? 'Modo janela dedicada ativado (vale na próxima abertura do Studio).' : 'Abertura no navegador padrão restaurada.');
  } catch (e) { /* ignore */ }
};

let _galImportState = null;

// Mescla um .btpic como o Editor faz ao exportar: usa a prévia gravada ('preview') quando existe;
// em arquivos antigos, remonta as camadas respeitando pastas (visibilidade/opacidade), referências,
// modo de mesclagem e recorte de quadro. Guia 3D fica de fora (precisa do motor 3D do Editor).
async function composeBtpicPreview(data, bw, bh) {
  if (typeof data.preview === 'string' && data.preview.startsWith('data:image/')) return data.preview;
  const c = document.createElement('canvas');
  c.width = bw; c.height = bh;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const layers = data.layers.filter(l => l && typeof l === 'object');
  const groups = {};
  layers.forEach(l => { if (l.isGroup && l.id) groups[l.id] = l; });
  const linkedPanel = layers.find(x => x.linked && x.panelPoly);
  for (const l of layers) {
    if (!l.data_url || l.isGroup || l.isGuide3D) continue;
    const grp = groups[l.groupId] || null;
    if (l.visible === false || (grp && grp.visible === false)) continue;
    if (l.isRef || (grp && grp.isRef)) continue;
    const op = (l.opacity ?? 1) * (grp ? (grp.opacity ?? 1) : 1);
    if (op <= 0) continue;
    const panelSrc = l.panelPoly ? l : (grp && grp.panelPoly ? grp : (l.linked ? linkedPanel : null));
    const im = await new Promise(res => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = l.data_url;
    });
    if (!im) continue;
    ctx.save();
    ctx.globalAlpha = op;
    ctx.globalCompositeOperation = l.blend || 'source-over';
    if (panelSrc && panelSrc.panelPoly && !panelSrc.panelOverflow) {
      ctx.beginPath();
      panelSrc.panelPoly.forEach(([px, py], k) => { if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.closePath();
      ctx.clip();
    }
    ctx.drawImage(im, 0, 0); // camadas do .btpic têm o tamanho do documento: sem esticar
    ctx.restore();
  }
  return c.toDataURL('image/png');
}

window.openGalleryImportModal = async function () {
  if (window.loadLoreUniverses && (!window.loreListUniverses || !loreListUniverses().length)) {
    await loadLoreUniverses().catch(() => {});
  }
  const sel = document.getElementById('gal-imp-story');
  if (sel) {
    sel.innerHTML = '<option value="">(Sem projeto/história)</option>';
    const universes = window.loreListUniverses ? loreListUniverses() : [];
    universes.forEach(u => {
      const ou = document.createElement('option');
      ou.value = JSON.stringify({ universe_id: u.id, universe_name: u.name, work_id: '', work_title: '' });
      ou.textContent = '📚 ' + u.name + ' (universo geral)';
      sel.appendChild(ou);
      (u.works || []).forEach(w => {
        const ow = document.createElement('option');
        ow.value = JSON.stringify({ universe_id: u.id, universe_name: u.name, work_id: w.id, work_title: w.title });
        ow.textContent = `   ↳ ${u.name} · ${w.title}`;
        sel.appendChild(ow);
      });
    });
  }
  _galImportState = null;
  const f = document.getElementById('gal-imp-file');
  if (f) f.value = '';
  const pw = document.getElementById('gal-imp-prev-wrap');
  if (pw) pw.style.display = 'none';
  const prev = document.getElementById('gal-imp-preview');
  if (prev) prev.src = '';
  const info = document.getElementById('gal-imp-info');
  if (info) info.textContent = 'Selecione um arquivo (JPG, BMP, GIF, PNG, PSD ou BTPIC) para visualizar.';
  const nm = document.getElementById('gal-imp-name');
  if (nm) nm.value = '';
  const btn = document.getElementById('gal-imp-save-btn');
  if (btn) btn.disabled = true;
  const ov = document.getElementById('gal-import-modal');
  if (ov) ov.style.display = 'flex';
};

window.onGalleryImportFile = async function (input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const base = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[^\w-]/g, '_') || 'imagem';
  const nm = document.getElementById('gal-imp-name');
  const info = document.getElementById('gal-imp-info');
  const prev = document.getElementById('gal-imp-preview');
  const pw = document.getElementById('gal-imp-prev-wrap');
  const btn = document.getElementById('gal-imp-save-btn');
  if (nm) nm.value = base;
  if (btn) btn.disabled = true;
  if (info) info.textContent = 'Carregando pré-visualização...';
  try {
    let dataUrl = '', btpicJson = null, dims = '';
    if (ext === 'btpic') {
      const txt = await file.text();
      const data = JSON.parse(txt);
      if (!data || !Array.isArray(data.layers)) throw new Error('Arquivo .btpic inválido.');
      const bw = Math.max(1, Number(data.w) || 256);
      const bh = Math.max(1, Number(data.h) || 256);
      dataUrl = await composeBtpicPreview(data, bw, bh);
      btpicJson = txt;
      dims = `${bw}×${bh}px · ${data.layers.length} camada(s) (.btpic)`;
    } else if (ext === 'psd' || ext === 'psb') {
      // O servidor aceita até 60 MB por pedido; em base64 o arquivo cresce ~4/3.
      if (file.size * 4 / 3 > 58 * 1024 * 1024) {
        throw new Error(`PSD grande demais (${(file.size / 1048576).toFixed(1)} MB; máx. ~43 MB). Exporte uma versão achatada/menor.`);
      }
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      }
      const r = await fetch('/api/image/decode-psd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_b64: btoa(bin) })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.message || 'Falha ao ler .PSD');
      dataUrl = d.data_url;
      if (d.btpic && Array.isArray(d.btpic.layers)) {
        btpicJson = JSON.stringify(d.btpic);
        dims = `${d.width}×${d.height}px · PSD com ${d.btpic.layers.length} camada(s) (projeto .btpic anexo)`;
      } else {
        dims = `${d.width}×${d.height}px · PSD mesclado`;
      }
      if ((d.warnings || []).length) dims += ' · ' + d.warnings.join(' ');
    } else {
      const rawUrl = await new Promise((res, rej) => {
        const rd = new FileReader();
        rd.onload = () => res(rd.result);
        rd.onerror = rej;
        rd.readAsDataURL(file);
      });
      const im = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = () => rej(new Error('Formato de imagem não suportado pelo navegador.'));
        img.src = rawUrl;
      });
      if (ext === 'gif' && /^data:image\/gif;base64,/i.test(rawUrl)) {
        dataUrl = rawUrl;
      } else {
        const c = document.createElement('canvas');
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        dataUrl = ext === 'jpg' || ext === 'jpeg' ? c.toDataURL('image/jpeg', 0.94) : c.toDataURL('image/png');
      }
      dims = `${im.naturalWidth}×${im.naturalHeight}px · ${ext.toUpperCase()}`;
    }
    _galImportState = { dataUrl, btpicJson, ext };
    if (prev) prev.src = dataUrl;
    if (pw) pw.style.display = 'flex';
    if (info) info.textContent = '✅ ' + dims;
    if (btn) btn.disabled = false;
  } catch (e) {
    _galImportState = null;
    if (pw) pw.style.display = 'none';
    if (info) info.textContent = '❌ Erro: ' + e.message;
  }
};

window.confirmGalleryImport = async function () {
  if (!_galImportState) return;
  const btn = document.getElementById('gal-imp-save-btn');
  if (btn) btn.disabled = true;
  const rawName = (document.getElementById('gal-imp-name')?.value || 'imagem').trim().replace(/[^\w-]/g, '_') || 'imagem';
  const extOut = _galImportState.ext === 'jpg' || _galImportState.ext === 'jpeg' ? 'jpg' : (_galImportState.ext === 'gif' && /^data:image\/gif/i.test(_galImportState.dataUrl) ? 'gif' : 'png');
  const fileName = `${rawName}.${extOut}`;
  let storyMeta = { universe_id: '', universe_name: '', work_id: '', work_title: '' };
  const sv = document.getElementById('gal-imp-story')?.value;
  if (sv) { try { storyMeta = JSON.parse(sv); } catch (e) {} }
  try {
    const r = await fetch('/api/image/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: rawName,
        file_name: fileName,
        overwrite: false,
        data_url: _galImportState.dataUrl,
        btpic: _galImportState.btpicJson || null,
        prompt: 'Importada para a Galeria',
        ...storyMeta,
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || d.error || ('HTTP ' + r.status));
    document.getElementById('gal-import-modal').style.display = 'none';
    if (typeof prependGalleryCard === 'function') prependGalleryCard(d, 'Importada para a Galeria');
    if (typeof setStatus === 'function') setStatus('📥 Imagem importada na Galeria: ' + (d.file_name || fileName));
  } catch (e) {
    alert('Não deu para importar na galeria: ' + e.message);
    if (btn) btn.disabled = false;
  }
};

// Barras recolhíveis genéricas (propriedades do keyframe, timeline...): lembram o estado
window.btToggleBar = function (id, btn, force) {
  const el = document.getElementById(id);
  if (!el) return;
  const col = typeof force === 'boolean' ? force : !el.classList.contains('bar-collapsed');
  el.classList.toggle('bar-collapsed', col);
  const b = btn || el.querySelector('.bt-bar-toggle');
  if (b) b.textContent = (col ? '▸' : '▾') + b.textContent.replace(/^[▸▾]/, '');
  try { localStorage.setItem('bt_bar_col_' + id, col ? '1' : '0'); } catch (e) { /* ok */ }
  setTimeout(() => window.dispatchEvent(new Event('resize')), 20);
};
(function btRestoreBars() {
  const go = () => document.querySelectorAll('.bt-bar-toggle').forEach(b => {
    const m = /btToggleBar\('([^']+)'/.exec(b.getAttribute('onclick') || '');
    let col = false;
    try { col = m && localStorage.getItem('bt_bar_col_' + m[1]) === '1'; } catch (e) { /* ok */ }
    if (col) window.btToggleBar(m[1], b, true);
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else setTimeout(go, 0);
})();

// ============ ABRIR COM DUPLO CLIQUE (.btpic / .btmask / .bt3d / .btvideo) ============
// O lançador abre /?abrir=CÓDIGO; aqui buscamos o arquivo e abrimos no editor certo.
(function btOpenLaunchFile() {
  const HANDLERS = { image: 'edOpenBtpicFile', btmask: 'edOpenBtmaskFile', video: 'vidLoadProject', model3d: 'm3dLoadProject' };
  const EDITOR_TABS = { btmask: 'image' };
  const go = async () => {
    const params = new URLSearchParams(location.search);
    const tok = params.get('abrir');
    if (!tok) return;
    let d;
    try {
      const r = await fetch('/api/launch/file?t=' + encodeURIComponent(tok));
      d = await r.json();
      if (r.status === 401) { alert('Entre na sua conta e abra o arquivo de novo.'); return; }
    } catch (e) { d = { ok: false, message: String(e) }; }
    params.delete('abrir');
    const q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
    if (!d || !d.ok) { alert('Não consegui abrir o arquivo: ' + ((d && d.message) || 'erro desconhecido')); return; }
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (d.kind === 'doc') {   // .btdoc: o servidor abre o zip; Salvar grava de volta no mesmo arquivo
      if (typeof switchTab === 'function') switchTab('editors', edBtn);
      if (typeof switchEditorTab === 'function') switchEditorTab('doc');
      for (let i = 0; i < 100 && typeof window.docLoadExternal !== 'function'; i++) await new Promise(res => setTimeout(res, 100));
      const r = await fetch('/api/doc/open', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: d.name, data: 'data:application/zip;base64,' + d.data_b64 }) }).then(x => x.json()).catch(e => ({ ok: false, message: String(e) }));
      if (!r.ok) { alert('Não consegui abrir o documento: ' + (r.message || '')); return; }
      r.path = d.path;
      window.docLoadExternal(r);
      document.title = d.name + ' — BiazziTech Studio';
      return;
    }
    const fn = HANDLERS[d.kind];
    if (!fn) return;
    if (typeof switchTab === 'function') switchTab('editors', edBtn);
    if (typeof switchEditorTab === 'function') switchEditorTab(EDITOR_TABS[d.kind] || d.kind);
    for (let i = 0; i < 100 && typeof window[fn] !== 'function'; i++) await new Promise(res => setTimeout(res, 100));
    await new Promise(res => setTimeout(res, 250));   // deixa o editor terminar de montar
    if (typeof window[fn] !== 'function') { alert('O editor deste arquivo não carregou.'); return; }
    const file = new File([d.text], d.name, { type: 'application/json' });
    window[fn]({ files: [file], value: '' });
    document.title = d.name + ' — BiazziTech Studio';
  };
  if (document.readyState === 'complete') setTimeout(go, 300);
  else window.addEventListener('load', () => setTimeout(go, 300));
})();


/* ── Acessibilidade (v1.10.25): WCAG 2.2 AA + WAI-ARIA APG ──
   Camada de adequação sem redesenho: nome acessível em botão só de
   ícone (a partir do title), tabs com role/aria-selected/setas,
   diálogos com Esc, foco preso e foco restaurado, rótulo de reserva
   em campo sem label, canvas com nome e estado de ferramenta como
   aria-pressed. Roda na carga e quando o DOM muda (menus e modais
   são montados por JS), sem tocar em fluxo nem formato de arquivo. */
function btA11yIconOnlyName(text, title) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const letters = t.replace(/[^\p{L}\p{N}]/gu, '');
  if (letters.length > 1) return null;          // já tem nome no texto
  const name = String(title || '').trim();
  return name || null;
}
function btA11yTabIndex(selected, index, count) {
  return index === selected ? 0 : -1;
}
function btA11yNextTab(key, index, count) {
  if (!count) return index;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return index;
}
if (typeof window !== 'undefined') {
  window.btA11yIconOnlyName = btA11yIconOnlyName;
  window.btA11yNextTab = btA11yNextTab;
}
(function btA11yInit() {
  if (typeof document === 'undefined') return;
  const TAB_GROUPS = [
    '.tabs .tab-btn',
    '#ed-tab-image, #ed-tab-doc, #ed-tab-video, #ed-tab-model3d',
    '[id^="cfg-tab-"]',
    '.ed-rib-tab', '.vid-rib-tab', '.m3d-rib-tab',
    '.doc-rib-tab:not(.ed-rib-tab):not(.vid-rib-tab):not(.m3d-rib-tab)',
  ];
  const CANVAS_NAMES = {
    'ed-display': 'Palco do Editor de Imagens (página em edição)',
    'vid-stage': 'Palco da Animação / Vídeo',
    'm3d-stage': 'Palco do Modelador 3D',
    'ss-preview': 'Pré-visualização do spritesheet',
    'layout-preview': 'Modelo da página',
  };
  let lastFocus = null;
  const visible = el => {
    if (!el) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && el.getClientRects().length > 0;
  };
  const focusables = root => [...root.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]),' +
    ' textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(visible);
  const openDialogs = () => [...document.querySelectorAll(BT_MODAL_SELECTOR)]
    .filter(visible)
    .sort((a, b) => (parseInt(getComputedStyle(a).zIndex) || 0) - (parseInt(getComputedStyle(b).zIndex) || 0));

  function enhanceTabs() {
    for (const sel of TAB_GROUPS) {
      const tabs = [...document.querySelectorAll(sel)];
      if (!tabs.length) continue;
      // Agrupa por pai: cada ribbon tem o seu conjunto de abas.
      const byParent = new Map();
      tabs.forEach(t => {
        const p = t.parentElement;
        if (!byParent.has(p)) byParent.set(p, []);
        byParent.get(p).push(t);
      });
      byParent.forEach((group, parent) => {
        if (parent && !parent.getAttribute('role')) parent.setAttribute('role', 'tablist');
        const selected = Math.max(0, group.findIndex(t =>
          t.classList.contains('active') || t.classList.contains('on')));
        group.forEach((t, i) => {
          t.setAttribute('role', 'tab');
          t.setAttribute('aria-selected', i === selected ? 'true' : 'false');
          t.tabIndex = btA11yTabIndex(selected, i, group.length);
          t.dataset.btA11yTabGroup = sel;
          if (t.dataset.tab) {
            if (!t.id) t.id = 'bt-tab-' + t.dataset.tab;
            const panel = document.getElementById('view-' + t.dataset.tab);
            if (panel) {
              panel.setAttribute('role', 'tabpanel');
              panel.setAttribute('aria-labelledby', t.id);
              t.setAttribute('aria-controls', panel.id);
            }
          }
        });
      });
    }
  }
  function enhance() {
    document.querySelectorAll('button').forEach(b => {
      if (!b.getAttribute('aria-label')) {
        const name = btA11yIconOnlyName(b.textContent, b.title);
        if (name) b.setAttribute('aria-label', name);
      }
    });
    document.querySelectorAll('.ed-tool').forEach(b =>
      b.setAttribute('aria-pressed', b.classList.contains('active') ? 'true' : 'false'));
    document.querySelectorAll('input, select, textarea').forEach(el => {
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return;
      if (el.id && document.querySelector('label[for="' + el.id + '"]')) return;
      if (el.closest('label')) return;
      const name = (el.title || el.placeholder || '').trim();
      if (name) el.setAttribute('aria-label', name);
    });
    document.querySelectorAll('img:not([alt])').forEach(img =>
      img.setAttribute('alt', (img.title || '').trim()));
    Object.entries(CANVAS_NAMES).forEach(([id, name]) => {
      const c = document.getElementById(id);
      if (c && !c.getAttribute('aria-label')) {
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', name);
      }
    });
    document.querySelectorAll('.overlay').forEach(ov => {
      const box = ov.querySelector(':scope > div');
      if (!box) return;
      if (!box.getAttribute('role')) box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      if (!box.getAttribute('aria-label') && !box.getAttribute('aria-labelledby')) {
        const h = box.querySelector('h2, h3');
        if (h && h.textContent.trim()) box.setAttribute('aria-label', h.textContent.trim());
      }
    });
    const mob = document.getElementById('mob-nav-btn');
    if (mob) mob.setAttribute('aria-expanded',
      document.body.classList.contains('mob-nav-open') ? 'true' : 'false');
    enhanceTabs();
  }
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; enhance(); }, 60);
  };

  document.addEventListener('keydown', e => {
    const dialogs = openDialogs();
    const top = dialogs[dialogs.length - 1];
    if (top && e.key === 'Escape') {
      // Fecha pelo mesmo caminho do clique fora (onclick do overlay);
      // login e loader não têm esse caminho e não fecham no Esc.
      if (top.id !== 'login-overlay' && top.id !== 'studio-loader') {
        e.preventDefault();
        top.click();
        queue();
      }
      return;
    }
    if (top && e.key === 'Tab') {
      const items = focusables(top);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    const tab = e.target.closest && e.target.closest('[role="tab"]');
    if (tab && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      const group = [...tab.parentElement.querySelectorAll(':scope > [role="tab"]')];
      const next = group[btA11yNextTab(e.key, group.indexOf(tab), group.length)];
      if (next && next !== tab) { e.preventDefault(); next.focus(); next.click(); queue(); }
    }
  }, true);

  // Foco entra no diálogo ao abrir e volta para quem abriu ao fechar.
  const seenOpen = new Set();
  const watchDialogs = () => {
    const now = new Set(openDialogs());
    now.forEach(d => {
      if (!seenOpen.has(d)) {
        lastFocus = document.activeElement;
        const items = focusables(d);
        if (items.length && !d.contains(document.activeElement)) items[0].focus();
      }
    });
    seenOpen.forEach(d => {
      if (!now.has(d) && lastFocus && document.contains(lastFocus)) lastFocus.focus();
    });
    seenOpen.clear();
    now.forEach(d => seenOpen.add(d));
  };
  const start = () => {
    enhance();
    new MutationObserver(() => { queue(); watchDialogs(); }).observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'],
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
