/* BiazziTech Studio — seletor de cor com estilos alternáveis (v1.12.10).
 *
 * Pedido (Fausto): na seleção de cor do Editor de Vídeo, do Editor de
 * Imagens e da barra de ferramentas, poder alternar o TIPO de seleção —
 * o gradiente (quadrado saturação/brilho, como o nativo), a roda de cor
 * (color wheel) e outros tipos, por questão de estilo — com troca rápida
 * e a escolha PERSISTIDA.
 *
 * Estilos: 'gradient' (gradiente SV + matiz), 'wheel' (roda HSV +
 * brilho), 'sliders' (controles RGB/HSV), 'swatches' (amostras +
 * personalizadas) e 'native' (seletor do sistema, direto no clique).
 * A troca é pelas abas do popover; o botão ◐ ao lado da Cor 1/Cor 2 abre
 * o popover mesmo no estilo 'native' (para poder voltar).
 *
 * Persistência (três camadas, mesma paleta):
 *  1. Arquivo de preferências do usuário no servidor
 *     (_preferencias.json, via /api/auth/prefs): estilo + cores
 *     personalizadas, por usuário — vale em qualquer navegador/máquina.
 *  2. localStorage (bt_color_picker_style / bt_ed_custom_palette):
 *     cache imediato e fallback sem servidor (arquivo aberto direto).
 *  3. Arquivo do projeto/documento: .btpic (custom_colors) e .btvideo
 *     (custom_colors) gravam a paleta personalizada; ao reabrir, ela é
 *     mesclada na paleta de trabalho (sem duplicar) — round-trip.
 *
 * Os <input type="color"> marcados com data-bt-color-picker continuam
 * sendo a fonte da verdade: o popover só escreve neles e dispara
 * input (ao vivo) + change (ao fechar), então os handlers existentes
 * (oninput/onchange) seguem valendo sem mudança.
 */
(function () {
  'use strict';

  var STYLES = ['gradient', 'wheel', 'sliders', 'swatches', 'native'];
  var STYLE_LABELS = {
    gradient: 'Gradiente', wheel: 'Roda', sliders: 'Controles',
    swatches: 'Amostras', native: 'Sistema'
  };
  var STYLE_KEY = 'bt_color_picker_style';
  var CUSTOM_KEY = 'bt_ed_custom_palette'; // chave histórica do Editor de Imagens
  var MAX_CUSTOM = 60;
  var PRESET_SWATCHES = [
    '#000000', '#434343', '#666666', '#999999', '#cccccc', '#ffffff',
    '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7',
    '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff',
    '#83769c', '#ff77a8', '#ffccaa', '#7f0000', '#ff0000', '#ff7f00',
    '#ffff00', '#7fff00', '#00ff00', '#00ff7f', '#00ffff', '#007fff',
    '#0000ff', '#7f00ff', '#ff00ff', '#ff007f', '#8b4513', '#d49b38'
  ];

  /* ---------- funções puras (testáveis no node) ---------- */

  function normalizeStyle(v) {
    return STYLES.indexOf(v) >= 0 ? v : 'gradient';
  }

  function normalizeHex(v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) {
      return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    if (/^[0-9a-f]{6}$/.test(s)) return '#' + s;
    return null;
  }

  function normalizeCustomColors(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && out.length < MAX_CUSTOM; i++) {
      var hex = normalizeHex(list[i]);
      if (hex && out.indexOf(hex) < 0) out.push(hex);
    }
    return out;
  }

  // Mescla incoming na base sem duplicar (ordem da base primeiro).
  function mergeCustomColors(base, incoming) {
    return normalizeCustomColors(
      normalizeCustomColors(base).concat(normalizeCustomColors(incoming)));
  }

  function hexToRgb(hex) {
    var h = normalizeHex(hex) || '#000000';
    return {
      r: parseInt(h.slice(1, 3), 16),
      g: parseInt(h.slice(3, 5), 16),
      b: parseInt(h.slice(5, 7), 16)
    };
  }

  function rgbToHex(r, g, b) {
    function part(v) {
      v = Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
      return v.toString(16).padStart(2, '0');
    }
    return '#' + part(r) + part(g) + part(b);
  }

  function hexToHsv(hex) {
    var c = hexToRgb(hex);
    var r = c.r / 255, g = c.g / 255, b = c.b / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    var h = 0;
    if (d > 0) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    return { h: h, s: max === 0 ? 0 : d / max, v: max };
  }

  function hsvToHex(h, s, v) {
    h = ((Number(h) || 0) % 360 + 360) % 360;
    s = Math.max(0, Math.min(1, Number(s) || 0));
    v = Math.max(0, Math.min(1, Number(v) || 0));
    var c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    var rgb;
    if (h < 60) rgb = [c, x, 0];
    else if (h < 120) rgb = [x, c, 0];
    else if (h < 180) rgb = [0, c, x];
    else if (h < 240) rgb = [0, x, c];
    else if (h < 300) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    return rgbToHex((rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255);
  }

  var api = {
    STYLES: STYLES, STYLE_LABELS: STYLE_LABELS, STYLE_KEY: STYLE_KEY,
    CUSTOM_KEY: CUSTOM_KEY, MAX_CUSTOM: MAX_CUSTOM,
    PRESET_SWATCHES: PRESET_SWATCHES,
    normalizeStyle: normalizeStyle, normalizeHex: normalizeHex,
    normalizeCustomColors: normalizeCustomColors,
    mergeCustomColors: mergeCustomColors,
    hexToRgb: hexToRgb, rgbToHex: rgbToHex,
    hexToHsv: hexToHsv, hsvToHex: hsvToHex
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------- estado + persistência ---------- */

  var style = 'gradient';
  var customColors = [];
  try { style = normalizeStyle(localStorage.getItem(STYLE_KEY)); } catch (e) { /* ok */ }
  try { customColors = normalizeCustomColors(JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]')); } catch (e) { customColors = []; }

  var saveTimer = null;
  function persistLocal() {
    try {
      localStorage.setItem(STYLE_KEY, style);
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(customColors));
    } catch (e) { /* sem localStorage: o servidor ainda guarda */ }
  }
  function persistServer() {
    if (typeof fetch === 'undefined') return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      fetch('/api/auth/prefs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ color_picker_style: style, custom_colors: customColors })
      }).catch(function () { /* offline/sem login: fica o cache local */ });
    }, 300);
  }
  function persist() { persistLocal(); persistServer(); }

  function refreshPalettes() {
    if (window.edBuildPalette) window.edBuildPalette();
    if (window.vidBuildPalette) window.vidBuildPalette();
  }

  // Servidor manda quando já tem preferência gravada; se não tem e o
  // navegador tem (paleta antiga só no localStorage), sobe a local.
  function loadServerPrefs() {
    if (typeof fetch === 'undefined') return;
    fetch('/api/auth/prefs').then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (d) {
      if (!d || !d.ok) return;
      var serverHas = d.color_picker_style != null || Array.isArray(d.custom_colors);
      if (!serverHas) {
        if (style !== 'gradient' || customColors.length) persistServer();
        return;
      }
      if (d.color_picker_style != null) style = normalizeStyle(d.color_picker_style);
      if (Array.isArray(d.custom_colors)) {
        // Servidor já tem registro: ele vence (inclusive paleta limpa
        // em outra máquina não ressuscita pelo cache deste navegador).
        customColors = normalizeCustomColors(d.custom_colors);
      }
      persistLocal();
      refreshPalettes();
      if (pop && pop.style.display !== 'none') renderPanel();
    }).catch(function () { /* sem servidor: cache local */ });
  }

  api.getStyle = function () { return style; };
  api.setStyle = function (v) {
    style = normalizeStyle(v);
    persist();
    if (pop && pop.style.display !== 'none') renderPanel();
    return style;
  };
  api.getCustomColors = function () { return customColors.slice(); };
  api.setCustomColors = function (list) {
    customColors = normalizeCustomColors(list);
    persist();
    refreshPalettes();
    return customColors.slice();
  };
  api.addCustomColor = function (hex) {
    var h = normalizeHex(hex);
    if (!h || customColors.indexOf(h) >= 0) return false;
    customColors = normalizeCustomColors(customColors.concat([h]));
    persist();
    refreshPalettes();
    return true;
  };
  api.removeCustomColor = function (hex) {
    var h = normalizeHex(hex);
    var i = customColors.indexOf(h);
    if (i < 0) return false;
    customColors.splice(i, 1);
    persist();
    refreshPalettes();
    return true;
  };
  // Paleta vinda do arquivo do projeto/documento (.btpic/.btvideo):
  // mescla na de trabalho e persiste (preferências + cache).
  api.mergeDocumentColors = function (list) {
    var before = customColors.length;
    customColors = mergeCustomColors(customColors, list);
    if (customColors.length !== before) { persist(); refreshPalettes(); }
    return customColors.slice();
  };
  api.refreshPalettes = refreshPalettes;

  /* ---------- popover ---------- */

  var pop = null, els = {};
  var target = null, anchorEl = null, originalHex = '#000000';
  var hsv = { h: 0, s: 0, v: 0 };
  var bypassNative = false;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function buildPopover() {
    pop = el('div', 'bt-cp-pop');
    pop.id = 'bt-color-picker-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Seletor de cor');
    pop.style.display = 'none';

    var head = el('div', 'bt-cp-head');
    els.title = el('span', 'bt-cp-title', 'Cor');
    var closeBtn = el('button', 'bt-cp-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = 'Fechar (mantém a cor escolhida)';
    closeBtn.setAttribute('aria-label', 'Fechar seletor de cor');
    closeBtn.onclick = function () { close(true); };
    head.appendChild(els.title);
    head.appendChild(closeBtn);
    pop.appendChild(head);

    els.tabs = el('div', 'bt-cp-tabs');
    els.tabs.setAttribute('role', 'tablist');
    els.tabs.setAttribute('aria-label', 'Estilo do seletor de cor');
    STYLES.forEach(function (st) {
      var b = el('button', 'bt-cp-tab', STYLE_LABELS[st]);
      b.type = 'button';
      b.dataset.style = st;
      b.setAttribute('role', 'tab');
      b.title = 'Estilo ' + STYLE_LABELS[st] + ' (a escolha fica salva)';
      b.onclick = function () { api.setStyle(st); };
      els.tabs.appendChild(b);
    });
    pop.appendChild(els.tabs);

    els.body = el('div', 'bt-cp-body');
    pop.appendChild(els.body);

    var foot = el('div', 'bt-cp-foot');
    els.preview = el('span', 'bt-cp-preview');
    els.preview.title = 'Cor atual';
    els.hex = document.createElement('input');
    els.hex.type = 'text';
    els.hex.className = 'bt-cp-hex';
    els.hex.maxLength = 7;
    els.hex.title = 'Hex da cor (#rrggbb)';
    els.hex.setAttribute('aria-label', 'Hex da cor');
    els.hex.onchange = function () {
      var h = normalizeHex(els.hex.value);
      if (h) setHex(h, true); else syncFooter();
    };
    els.saveCustom = el('button', 'mini-btn', '+ Salvar');
    els.saveCustom.type = 'button';
    els.saveCustom.title = 'Salvar a cor atual nas personalizadas (fica nas preferências e no arquivo do projeto)';
    els.saveCustom.onclick = function () {
      api.addCustomColor(currentHex());
      if (style === 'swatches') renderPanel();
    };
    var cancel = el('button', 'mini-btn', 'Cancelar');
    cancel.type = 'button';
    cancel.title = 'Voltar para a cor de antes de abrir (Esc)';
    cancel.onclick = function () { close(false); };
    var ok = el('button', 'mini-btn key-save', 'Pronto');
    ok.type = 'button';
    ok.onclick = function () { close(true); };
    foot.appendChild(els.preview);
    foot.appendChild(els.hex);
    foot.appendChild(els.saveCustom);
    foot.appendChild(cancel);
    foot.appendChild(ok);
    pop.appendChild(foot);

    document.body.appendChild(pop);
  }

  function currentHex() { return hsvToHex(hsv.h, hsv.s, hsv.v); }

  function applyToTarget(dispatchChange) {
    if (!target) return;
    var hex = currentHex();
    if (target.value !== hex) target.value = hex;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    if (dispatchChange) target.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function setHex(hex, rerender) {
    var h = normalizeHex(hex);
    if (!h) return;
    hsv = hexToHsv(h);
    applyToTarget(false);
    syncFooter();
    if (rerender) renderPanel(); else syncPanel();
  }

  function syncFooter() {
    var hex = currentHex();
    els.preview.style.background = hex;
    if (document.activeElement !== els.hex) els.hex.value = hex;
  }

  function pointerDrag(elm, onPos) {
    elm.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      elm.setPointerCapture(e.pointerId);
      onPos(e);
      var move = function (ev) { onPos(ev); };
      var up = function () {
        elm.removeEventListener('pointermove', move);
        elm.removeEventListener('pointerup', up);
        elm.removeEventListener('pointercancel', up);
      };
      elm.addEventListener('pointermove', move);
      elm.addEventListener('pointerup', up);
      elm.addEventListener('pointercancel', up);
    });
  }

  function sliderRow(label, min, max, value, onInput, fmt) {
    var row = el('label', 'bt-cp-slider-row');
    var name = el('span', 'bt-cp-slider-name', label);
    var input = document.createElement('input');
    input.type = 'range';
    input.min = min; input.max = max; input.value = value;
    input.setAttribute('aria-label', label);
    var val = el('span', 'bt-cp-slider-val', fmt ? fmt(value) : String(value));
    input.oninput = function () {
      val.textContent = fmt ? fmt(Number(input.value)) : input.value;
      onInput(Number(input.value));
    };
    row.appendChild(name);
    row.appendChild(input);
    row.appendChild(val);
    row._input = input;
    row._val = val;
    row._fmt = fmt;
    return row;
  }
  function setSlider(row, value) {
    if (!row) return;
    row._input.value = value;
    row._val.textContent = row._fmt ? row._fmt(value) : String(Math.round(value));
  }

  /* painéis por estilo; syncPanel atualiza sem reconstruir (arraste) */
  var panelSync = null;

  function renderPanel() {
    if (!pop) return;
    Array.prototype.forEach.call(els.tabs.children, function (b) {
      var on = b.dataset.style === style;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    els.body.innerHTML = '';
    panelSync = null;
    if (style === 'gradient') renderGradient();
    else if (style === 'wheel') renderWheel();
    else if (style === 'sliders') renderSliders();
    else if (style === 'swatches') renderSwatches();
    else renderNative();
    syncFooter();
    position();
  }
  function syncPanel() { if (panelSync) panelSync(); syncFooter(); }

  function renderGradient() {
    var area = el('div', 'bt-cp-sv');
    area.tabIndex = 0;
    area.setAttribute('role', 'slider');
    area.setAttribute('aria-label', 'Saturação e brilho (setas do teclado ajustam)');
    var marker = el('span', 'bt-cp-marker');
    area.appendChild(marker);
    var hue = sliderRow('Matiz', 0, 360, Math.round(hsv.h), function (v) {
      hsv.h = v; applyToTarget(false); syncPanel();
    }, function (v) { return Math.round(v) + '°'; });
    hue.querySelector('input').classList.add('bt-cp-hue');
    els.body.appendChild(area);
    els.body.appendChild(hue);
    pointerDrag(area, function (e) {
      var r = area.getBoundingClientRect();
      hsv.s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      hsv.v = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
      applyToTarget(false); syncPanel();
    });
    area.onkeydown = function (e) {
      var step = e.shiftKey ? 0.1 : 0.01, used = true;
      if (e.key === 'ArrowLeft') hsv.s = Math.max(0, hsv.s - step);
      else if (e.key === 'ArrowRight') hsv.s = Math.min(1, hsv.s + step);
      else if (e.key === 'ArrowUp') hsv.v = Math.min(1, hsv.v + step);
      else if (e.key === 'ArrowDown') hsv.v = Math.max(0, hsv.v - step);
      else used = false;
      if (used) { e.preventDefault(); applyToTarget(false); syncPanel(); }
    };
    panelSync = function () {
      area.style.background =
        'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(' +
        Math.round(hsv.h) + ',100%,50%))';
      marker.style.left = (hsv.s * 100) + '%';
      marker.style.top = ((1 - hsv.v) * 100) + '%';
      setSlider(hue, Math.round(hsv.h));
    };
    panelSync();
  }

  function renderWheel() {
    var wrap = el('div', 'bt-cp-wheel-wrap');
    var canvas = document.createElement('canvas');
    canvas.width = 176; canvas.height = 176;
    canvas.className = 'bt-cp-wheel';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'slider');
    canvas.setAttribute('aria-label', 'Roda de cor: matiz e saturação (setas do teclado ajustam)');
    var marker = el('span', 'bt-cp-marker');
    wrap.appendChild(canvas);
    wrap.appendChild(marker);
    var bright = sliderRow('Brilho', 0, 100, Math.round(hsv.v * 100), function (v) {
      hsv.v = v / 100; applyToTarget(false); syncPanel();
    }, function (v) { return Math.round(v) + '%'; });
    els.body.appendChild(wrap);
    els.body.appendChild(bright);

    var drawnV = -1;
    function draw() {
      if (Math.abs(drawnV - hsv.v) < 0.004) return;
      drawnV = hsv.v;
      var ctx = canvas.getContext('2d');
      var img = ctx.createImageData(176, 176);
      for (var y = 0; y < 176; y++) {
        for (var x = 0; x < 176; x++) {
          var dx = x - 88, dy = y - 88;
          var dist = Math.sqrt(dx * dx + dy * dy);
          var i = (y * 176 + x) * 4;
          if (dist > 87) { img.data[i + 3] = 0; continue; }
          var hue = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
          var rgb = hexToRgb(hsvToHex(hue, dist / 87, hsv.v));
          img.data[i] = rgb.r; img.data[i + 1] = rgb.g; img.data[i + 2] = rgb.b;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    pointerDrag(canvas, function (e) {
      var r = canvas.getBoundingClientRect();
      var dx = (e.clientX - r.left) / r.width * 176 - 88;
      var dy = (e.clientY - r.top) / r.height * 176 - 88;
      hsv.h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      hsv.s = Math.max(0, Math.min(1, Math.sqrt(dx * dx + dy * dy) / 87));
      applyToTarget(false); syncPanel();
    });
    canvas.onkeydown = function (e) {
      var used = true;
      if (e.key === 'ArrowLeft') hsv.h = (hsv.h + 358) % 360;
      else if (e.key === 'ArrowRight') hsv.h = (hsv.h + 2) % 360;
      else if (e.key === 'ArrowUp') hsv.s = Math.min(1, hsv.s + 0.02);
      else if (e.key === 'ArrowDown') hsv.s = Math.max(0, hsv.s - 0.02);
      else used = false;
      if (used) { e.preventDefault(); applyToTarget(false); syncPanel(); }
    };
    panelSync = function () {
      draw();
      var ang = hsv.h * Math.PI / 180, rad = hsv.s * 87;
      marker.style.left = ((88 + Math.cos(ang) * rad) / 176 * 100) + '%';
      marker.style.top = ((88 + Math.sin(ang) * rad) / 176 * 100) + '%';
      setSlider(bright, Math.round(hsv.v * 100));
    };
    panelSync();
  }

  function renderSliders() {
    var rows = {};
    function rgbChanged() {
      setHex(rgbToHex(rows.r._input.value, rows.g._input.value, rows.b._input.value), false);
    }
    rows.r = sliderRow('R', 0, 255, 0, rgbChanged);
    rows.g = sliderRow('G', 0, 255, 0, rgbChanged);
    rows.b = sliderRow('B', 0, 255, 0, rgbChanged);
    rows.h = sliderRow('Matiz', 0, 360, 0, function (v) { hsv.h = v; applyToTarget(false); syncPanel(); },
      function (v) { return Math.round(v) + '°'; });
    rows.s = sliderRow('Saturação', 0, 100, 0, function (v) { hsv.s = v / 100; applyToTarget(false); syncPanel(); },
      function (v) { return Math.round(v) + '%'; });
    rows.v = sliderRow('Brilho', 0, 100, 0, function (v) { hsv.v = v / 100; applyToTarget(false); syncPanel(); },
      function (v) { return Math.round(v) + '%'; });
    ['r', 'g', 'b', 'h', 's', 'v'].forEach(function (k) { els.body.appendChild(rows[k]); });
    panelSync = function () {
      var rgb = hexToRgb(currentHex());
      setSlider(rows.r, rgb.r); setSlider(rows.g, rgb.g); setSlider(rows.b, rgb.b);
      setSlider(rows.h, Math.round(hsv.h));
      setSlider(rows.s, Math.round(hsv.s * 100));
      setSlider(rows.v, Math.round(hsv.v * 100));
    };
    panelSync();
  }

  function swatchButton(hex, custom) {
    var b = el('button', 'bt-cp-swatch' + (custom ? ' custom' : ''));
    b.type = 'button';
    b.style.background = hex;
    b.title = hex + (custom ? ' (personalizada — clique direito remove)' : '');
    b.setAttribute('aria-label', 'Cor ' + hex);
    b.onclick = function () { setHex(hex, false); };
    if (custom) {
      b.oncontextmenu = function (e) {
        e.preventDefault();
        api.removeCustomColor(hex);
        renderPanel();
      };
    }
    return b;
  }

  function renderSwatches() {
    var grid = el('div', 'bt-cp-swatches');
    PRESET_SWATCHES.forEach(function (hex) { grid.appendChild(swatchButton(hex, false)); });
    els.body.appendChild(grid);
    var label = el('div', 'bt-cp-label',
      customColors.length ? 'Personalizadas (salvas nas preferências e no projeto):'
                          : 'Personalizadas: nenhuma ainda — use + Salvar.');
    els.body.appendChild(label);
    if (customColors.length) {
      var grid2 = el('div', 'bt-cp-swatches');
      customColors.forEach(function (hex) { grid2.appendChild(swatchButton(hex, true)); });
      els.body.appendChild(grid2);
    }
  }

  function renderNative() {
    var p = el('p', 'bt-cp-note',
      'Estilo Sistema: clicar na cor abre direto o seletor do sistema operacional/navegador. ' +
      'Para trocar de estilo depois, use o botão ◐ ao lado da Cor 1/Cor 2.');
    var btn = el('button', 'mini-btn key-save', 'Abrir seletor do sistema…');
    btn.type = 'button';
    btn.onclick = function () { openNative(); };
    els.body.appendChild(p);
    els.body.appendChild(btn);
  }

  function openNative() {
    if (!target) return;
    var input = target;
    close(true, true);
    bypassNative = true;
    try {
      if (input.showPicker) input.showPicker();
      else input.click();
    } catch (e) {
      try { input.click(); } catch (e2) { /* navegador recusou */ }
    }
    setTimeout(function () { bypassNative = false; }, 0);
  }

  function position() {
    if (!pop || pop.style.display === 'none' || !anchorEl) return;
    var r = anchorEl.getBoundingClientRect();
    var w = pop.offsetWidth || 264, h = pop.offsetHeight || 380;
    var x = Math.max(6, Math.min(r.left, window.innerWidth - w - 6));
    var y = r.bottom + 6;
    if (y + h > window.innerHeight - 6) y = Math.max(6, r.top - h - 6);
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  function openFor(input, anchor, force) {
    if (!input) return;
    if (!force && style === 'native') return; // clique segue para o nativo
    if (!pop) buildPopover();
    target = input;
    anchorEl = anchor || input;
    originalHex = normalizeHex(input.value) || '#000000';
    hsv = hexToHsv(originalHex);
    els.title.textContent = input.title || 'Cor';
    pop.style.display = 'flex';
    renderPanel();
    var first = els.tabs.querySelector('.bt-cp-tab.on') || els.tabs.children[0];
    if (first) first.focus();
  }

  function close(apply, skipFocus) {
    if (!pop || pop.style.display === 'none') return;
    if (!apply && target) {
      hsv = hexToHsv(originalHex);
      applyToTarget(true);
    } else if (target && target.value !== originalHex) {
      target.dispatchEvent(new Event('change', { bubbles: true }));
    }
    pop.style.display = 'none';
    var back = target;
    target = null;
    if (!skipFocus && back && back.focus) back.focus();
  }
  api.openFor = openFor;
  api.close = close;

  window.BTColorPicker = api;
  // Botão ◐ nas barras: abre o popover (mesmo no estilo Sistema) mirando
  // a Cor 1 do editor, para trocar o estilo rapidamente.
  window.btOpenColorPickerStyle = function (btn) {
    var input = btn && btn.dataset && btn.dataset.target
      ? document.getElementById(btn.dataset.target) : null;
    openFor(input, btn, true);
  };

  /* ---------- interceptação dos inputs marcados ---------- */

  document.addEventListener('click', function (e) {
    if (bypassNative) return;
    var input = e.target && e.target.closest
      ? e.target.closest('input[type="color"][data-bt-color-picker]') : null;
    if (!input || style === 'native') return;
    e.preventDefault();
    e.stopPropagation();
    openFor(input, input, false);
  }, true);

  document.addEventListener('keydown', function (e) {
    if (pop && pop.style.display !== 'none' && e.key === 'Escape') {
      e.preventDefault();
      close(false);
      return;
    }
    var input = e.target && e.target.matches &&
      e.target.matches('input[type="color"][data-bt-color-picker]') ? e.target : null;
    if (input && style !== 'native' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openFor(input, input, false);
    }
  }, true);

  document.addEventListener('pointerdown', function (e) {
    if (!pop || pop.style.display === 'none') return;
    if (pop.contains(e.target)) return;
    if (anchorEl && (e.target === anchorEl || anchorEl.contains(e.target))) return;
    if (target && e.target === target) return;
    close(true, true);
  }, true);

  window.addEventListener('resize', function () { position(); });

  loadServerPrefs();
})();
