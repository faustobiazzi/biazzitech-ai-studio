// BiazziTech Studio - Pacote de Ícones SVG Padronizados (substitui emojis/unicodes que falham em sistemas antigos)
(function () {
  const TOOL_SVGS = {
    pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>',
    brush: '<svg viewBox="0 0 24 24" fill="none" stroke="#ec4899" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/></svg>',
    eraser: '<svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>',
    fill: '<svg viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M20 16s2 2.2 2 3.5a2 2 0 0 1-4 0c0-1.3 2-3.5 2-3.5Z" fill="#38bdf8"/></svg>',
    wand: '<svg viewBox="0 0 24 24" fill="none" stroke="#c084fc" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 4-1 1"/><path d="m20 9-1 1"/><path d="m17 2 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" fill="#fde047" stroke="#fde047"/><path d="M3 21 14 10"/><path d="m11 13 3 3"/></svg>',
    eyedropper: '<svg viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/></svg>',
    line: '<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="2.4" stroke-linecap="round"><line x1="4" y1="20" x2="20" y2="4"/></svg>',
    freeform: '<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="2.2" stroke-linecap="round"><path d="M3 16c3-7 6-7 9 0s6 7 9-4"/></svg>',
    polygon: '<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-linejoin="round"><polygon points="12 3 21 9 18 20 6 20 3 9"/></svg>',
    rect: '<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="2"><rect x="4" y="5" width="16" height="14" rx="1"/></svg>',
    ellipse: '<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="2"><ellipse cx="12" cy="12" rx="8" ry="6"/></svg>',
    select: '<svg viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="3 2"><rect x="4" y="4" width="16" height="16"/></svg>',
    lasso: '<svg viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2.2" stroke-linecap="round"><path d="M6 4v7a6 6 0 0 0 12 0V4"/><path d="M6 4h3v3H6zM15 4h3v3h-3z" fill="#e2e8f0" stroke="#e2e8f0"/></svg>',
    lasso_free: '<svg viewBox="0 0 24 24" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linecap="round"><ellipse cx="12" cy="10" rx="7" ry="5"/><path d="M12 15c0 3 3 5 5 5"/></svg>',
    frame: '<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="1"/><path d="M7 5v14M17 5v14M3 9h4M17 9h4M3 15h4M17 15h4"/></svg>',
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="#f8fafc" stroke-width="2.2" stroke-linecap="round"><path d="M5 6h14M12 6v13M9 19h6"/></svg>',
    gradient: '<svg viewBox="0 0 24 24"><defs><linearGradient id="btGradIco" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="50%" stop-color="#a855f7"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient></defs><rect x="3" y="4" width="18" height="16" rx="2" fill="url(#btGradIco)" stroke="#cbd5e1" stroke-width="1.5"/></svg>',
    pan: '<svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10V5a2 2 0 0 0-4 0v9"/><path d="M6 14l-1.5-1.5a2 2 0 0 0-2.8 2.8l4.8 4.8A4 4 0 0 0 9.3 21H15a5 5 0 0 0 5-5v-5a2 2 0 0 0-2-2z"/></svg>',
    move: '<svg viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>',
    rotate: '<svg viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
    rig: '<svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><line x1="8" y1="8" x2="16" y2="16"/></svg>',
  };

  const GLYPH_SVGS = {
    '🪣': TOOL_SVGS.fill,
    '🪄': TOOL_SVGS.wand,
    '🧽': TOOL_SVGS.eraser,
    '🧲': TOOL_SVGS.lasso,
    '🦴': TOOL_SVGS.rig,
    '🖍': '<svg viewBox="0 0 24 24" fill="none" stroke="#fde047" stroke-width="2"><path d="m9 11 8-8 4 4-8 8H9v-4Z"/><path d="M4 20h16"/></svg>',
    '🧅': '<svg viewBox="0 0 24 24" fill="none" stroke="#f472b6" stroke-width="2"><path d="M12 3c2 2 6 6 6 11a6 6 0 1 1-12 0c0-5 4-9 6-11Z"/><path d="M12 3v17"/></svg>',
    '🦋': '<svg viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2"><path d="M12 12c-3-6-9-6-9 0 0 4 5 5 9 0Zm0 0c3-6 9-6 9 0 0 4-5 5-9 0Z"/><path d="M12 6v13"/></svg>',
    '🧠': '<svg viewBox="0 0 24 24" fill="none" stroke="#f472b6" stroke-width="2"><path d="M9.5 4A3.5 3.5 0 0 0 6 7.5a3 3 0 0 0-2 3A3.5 3.5 0 0 0 6 17a3 3 0 0 0 6 0V7a3 3 0 0 0-2.5-3Zm5 0A3.5 3.5 0 0 1 18 7.5a3 3 0 0 1 2 3A3.5 3.5 0 0 1 18 17a3 3 0 0 1-6 0V7a3 3 0 0 1 2.5-3Z"/></svg>',
    '🖱️': '<svg viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="6"/><line x1="12" y1="7" x2="12" y2="11"/></svg>',
    '◧': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="12" height="12"/><rect x="2" y="2" width="6" height="12" fill="currentColor"/></svg>',
    '◨': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="12" height="12"/><rect x="8" y="2" width="6" height="12" fill="currentColor"/></svg>',
    '◩': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="12" height="12"/><polygon points="2,2 14,2 2,14" fill="currentColor"/></svg>',
    '◫': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="12" height="12"/><line x1="8" y1="2" x2="8" y2="14"/></svg>',
    '▣': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="12" height="12"/><rect x="5" y="5" width="6" height="6" fill="currentColor"/></svg>',
    '⤢': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><polyline points="10 2 14 2 14 6"/><polyline points="6 14 2 14 2 10"/><line x1="14" y1="2" x2="9" y2="7"/><line x1="2" y1="14" x2="7" y2="9"/></svg>',
    '⤒': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="3" y1="3" x2="13" y2="3"/><polyline points="4 9 8 5 12 9"/><line x1="8" y1="5" x2="8" y2="14"/></svg>',
    '⤓': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="3" y1="13" x2="13" y2="13"/><polyline points="4 7 8 11 12 7"/><line x1="8" y1="2" x2="8" y2="11"/></svg>',
  };

  const GLYPH_KEYS = Object.keys(GLYPH_SVGS);
  const GLYPH_RE = new RegExp('(' + GLYPH_KEYS.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'g');

  function applyToolboxIcons(root) {
    (root || document).querySelectorAll('.ed-tool[data-tool], .vid-tool[data-vtool]').forEach(btn => {
      if (btn.dataset.btIcoDone) return;
      const key = btn.dataset.tool || btn.dataset.vtool;
      const svg = TOOL_SVGS[key];
      if (!svg) return;
      const caret = btn.querySelector('.ed-fly-caret');
      btn.innerHTML = svg + (caret ? caret.outerHTML : '');
      btn.dataset.btIcoDone = '1';
    });
  }

  function replaceGlyphsInNode(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !GLYPH_RE.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p || /^(SCRIPT|STYLE|TEXTAREA|INPUT|OPTION|TITLE|SVG)$/.test(p.tagName) || p.closest('svg') || p.closest('.doc-block')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(tn => {
      const txt = tn.nodeValue;
      GLYPH_RE.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = GLYPH_RE.exec(txt)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
        const span = document.createElement('span');
        span.className = 'bt-svg-ico';
        span.innerHTML = GLYPH_SVGS[m[1]];
        frag.appendChild(span);
        last = m.index + m[0].length;
      }
      if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
      tn.parentNode.replaceChild(frag, tn);
    });
  }

  window.btStandardizeIcons = function (root) {
    applyToolboxIcons(root || document);
    replaceGlyphsInNode(root || document.body);
  };

  document.addEventListener('DOMContentLoaded', () => {
    window.btStandardizeIcons(document);
    let timer = null;
    const obs = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => window.btStandardizeIcons(document), 60);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  });
})();
