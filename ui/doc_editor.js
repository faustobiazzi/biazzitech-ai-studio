// BiazziTech Studio - Editor de Documentos multi-página (.docx, .pdf, cabeçalho/rodapé, notas, sumário e .studio.json de referências)
(function () {
  const docState = {
    inited: false,
    diskPath: '',
    name: 'documento.docx',
    pageSize: 'A4',
    theme: 'classic',
    pageW: 0,
    pageH: 0,
    margins: null,
    fontFamily: 'Georgia',
    fontSize: 12,
    header: { text: '', align: 'center' },
    footer: { text: '', align: 'center', show_page_num: true },
    pages: [
      { blocks: [{ type: 'heading', level: 1, align: 'center', text: 'Capítulo 1' }, { type: 'paragraph', align: 'left', runs: [{ text: 'Escreva aqui...' }] }] }
    ],
    footnotes: [],
    notes: { universe_id: '', work_id: '', priority_refs: [], refs: [] },
    pdfRefUrl: '',
    encoding: 'utf-8',  // codificação do .txt/.md aberto (preservada ao salvar)
    lastSyncedPage: 1,
    tocCollapsed: false,
    activePage: 0,
    activeBlock: 1,
    undoStack: [],
    redoStack: [],
    dirty: false,
    dirtyActions: 0,
    tocCtxTarget: null,
    imgAdjOpen: false,
    showMarks: false,
    autosave: { enabled: false, mode: 'time', seconds: 45, actions: 12 },
    covers: { front: null, back: null },
    coverOpts: { show: true, pdf: true, blank_inside: true }
  };

  function $(id) { return document.getElementById(id); }

  function snapshotDoc() {
    return JSON.stringify({
      pages: docState.pages,
      header: docState.header,
      footer: docState.footer,
      fontFamily: docState.fontFamily,
      fontSize: docState.fontSize,
      theme: docState.theme,
      pageSize: docState.pageSize,
      footnotes: docState.footnotes
    });
  }

  function pushUndo() {
    const snap = snapshotDoc();
    const stack = docState.undoStack;
    if (stack.length && stack[stack.length - 1] === snap) return;
    stack.push(snap);
    if (stack.length > 40) stack.shift();
    docState.redoStack = [];
  }

  function restoreSnap(snapStr) {
    const s = JSON.parse(snapStr);
    docState.pages = s.pages || docState.pages;
    docState.header = s.header || docState.header;
    docState.footer = s.footer || docState.footer;
    docState.fontFamily = s.fontFamily || docState.fontFamily;
    docState.fontSize = s.fontSize || docState.fontSize;
    docState.theme = s.theme || docState.theme;
    docState.pageSize = s.pageSize || docState.pageSize;
    docState.footnotes = s.footnotes || [];
    syncToolbarFromState();
    renderDocPages();
  }

  function loadAutosaveCfg() {
    try {
      const raw = localStorage.getItem('biazzitech.doc.autosave');
      if (raw) Object.assign(docState.autosave, JSON.parse(raw));
    } catch (e) { /* ignore */ }
    updateAutosaveLbl();
  }

  function updateAutosaveLbl(extra) {
    const lbl = $('doc-autosave-lbl');
    if (!lbl) return;
    if (extra) { lbl.textContent = extra; return; }
    lbl.textContent = docState.autosave.enabled ? `Auto: ${docState.autosave.seconds}s / ${docState.autosave.actions}aç` : 'Auto: off';
  }

  async function runSilentAutosave() {
    if (!docState.dirty || !docState.autosave.enabled) return;
    docState.dirty = false;
    docState.dirtyActions = 0;
    const now = new Date();
    const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    if (docState.diskPath) {
      await window.docSaveDocx(true, true);
      updateAutosaveLbl('Salvo auto ' + hhmm);
    } else {
      try {
        localStorage.setItem('biazzitech.doc.draft', JSON.stringify({ name: docState.name, doc: buildDocModel(), notes: docState.notes }));
        updateAutosaveLbl('Rascunho ' + hhmm);
      } catch (e) { /* quota */ }
    }
  }

  function markDirty() {
    docState.dirty = true;
    docState.dirtyActions += 1;
    if (docState.autosave.enabled && (docState.autosave.mode === 'actions' || docState.autosave.mode === 'both')) {
      if (docState.dirtyActions >= (docState.autosave.actions || 12)) {
        runSilentAutosave();
      }
    }
  }

  function curBlock() {
    const pg = docState.pages[docState.activePage] || docState.pages[0];
    return pg ? (pg.blocks[docState.activeBlock] || pg.blocks[0]) : null;
  }

  function buildDocModel() {
    const blocks = [];
    let prevOrient = (docState.pages[0] && docState.pages[0].orientation) || 'portrait';
    docState.pages.forEach((pg, pIdx) => {
      const curOrient = pg.orientation || 'portrait';
      if (pIdx > 0) {
        if (pg.section_break || curOrient !== prevOrient) {
          blocks.push({ type: 'sectionbreak', orientation: curOrient });
        } else {
          blocks.push({ type: 'pagebreak' });
        }
      }
      prevOrient = curOrient;
      (pg.blocks || []).forEach(b => blocks.push(b));
    });
    return {
      page_size: docState.pageSize,
      page_orientation: (docState.pages[0] && docState.pages[0].orientation) || 'portrait',
      font_family: docState.fontFamily,
      font_size: docState.fontSize,
      header: docState.header,
      footer: docState.footer,
      blocks,
      footnotes: docState.footnotes
    };
  }

  function loadModelIntoPages(model) {
    docState.pageSize = model.page_size || 'A4';
    docState.pageW = model.page_w_pt || 0;
    docState.pageH = model.page_h_pt || 0;
    docState.margins = model.margins_pt || null;
    docState.fontFamily = model.font_family || 'Georgia';
    docState.fontSize = model.font_size || 12;
    docState.header = model.header || { text: '', align: 'center' };
    docState.footer = model.footer || { text: '', align: 'center', show_page_num: true };
    docState.footnotes = model.footnotes || [];

    const defOrient = model.page_orientation || 'portrait';
    const pages = paginateBlocks(model.blocks || [], defOrient);
    if (!pages[0].blocks.length && pages.length === 1) {
      pages[0].blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: '' }] });
    }
    docState.pages = pages;
    docState.activePage = 0;
    docState.activeBlock = 0;
    syncToolbarFromState();
    renderDocPages();
  }

  window._docLoadModel = loadModelIntoPages; // testes

  function estimateBlockHeight(b, usableW, fs) {
    if (!b) return 26;
    const avgCharW = fs * 0.52;
    const charsPerLine = Math.max(20, Math.floor(usableW / avgCharW));
    const lineH = Math.round(fs * 1.5);
    if (b.type === 'heading') {
      const hfs = b.level === 1 ? fs * 1.55 : (b.level === 2 ? fs * 1.3 : fs * 1.15);
      const hLines = Math.max(1, Math.ceil((b.text || '').length / Math.max(16, Math.floor(usableW / (hfs * 0.54)))));
      return hLines * Math.round(hfs * 1.35) + 14;
    }
    if (b.type === 'table') {
      return (b.rows ? b.rows.length : 1) * 32 + 16;
    }
    if (b.type === 'image') {
      if (b.wrap === 'behind' || b.wrap === 'front') return 0;
      if (b.wrap === 'square-left' || b.wrap === 'square-right' || b.wrap === 'tight') return 24;
      return b.height_px ? (b.height_px + 12) : 220;
    }
    if (b.type === 'toc') {
      return 180;
    }
    const txt = (b.runs || []).map(r => r.text || '').join('') || (b.text || '');
    if (!txt) return lineH + 6;
    const rawLines = txt.split('\n');
    let totalLines = 0;
    rawLines.forEach(ln => { totalLines += Math.max(1, Math.ceil(ln.length / charsPerLine)); });
    return totalLines * lineH + 8;
  }

  function paginateBlocks(blocks, defOrient) {
    const PAGE_DIM_PX = { A4: [744, 1052], A5: [525, 744], Letter: [765, 990] };
    const baseDim = (docState.pageW && docState.pageH)
      ? [Math.round(Math.min(docState.pageW, docState.pageH) * 1.25), Math.round(Math.max(docState.pageW, docState.pageH) * 1.25)]
      : (PAGE_DIM_PX[docState.pageSize] || PAGE_DIM_PX.A4);
    const m = docState.margins || { top: 72, right: 72, bottom: 72, left: 72 };
    const fs = docState.fontSize || 12;
    const pages = [{ orientation: defOrient, blocks: [] }];
    let accH = 0;

    function pageMetrics(orient) {
      const pw = orient === 'landscape' ? baseDim[1] : baseDim[0];
      const ph = orient === 'landscape' ? baseDim[0] : baseDim[1];
      const uw = Math.max(200, pw - Math.round((m.left + m.right) * 1.1));
      const uh = Math.max(240, ph - Math.round((m.top + m.bottom) * 1.1) - 70);
      return { uw, uh };
    }

    (blocks || []).forEach(b => {
      if (b.type === 'pagebreak') {
        pages.push({ orientation: pages[pages.length - 1].orientation || defOrient, blocks: [] });
        accH = 0;
        return;
      }
      if (b.type === 'sectionbreak') {
        pages.push({ orientation: b.orientation || defOrient, section_break: true, blocks: [] });
        accH = 0;
        return;
      }
      const curPg = pages[pages.length - 1];
      const { uw, uh } = pageMetrics(curPg.orientation || defOrient);
      const bh = estimateBlockHeight(b, uw, fs);
      if (curPg.blocks.length > 0 && accH + bh > uh) {
        pages.push({ orientation: curPg.orientation || defOrient, blocks: [b] });
        accH = bh;
      } else {
        curPg.blocks.push(b);
        accH += bh;
      }
    });
    return pages;
  }

  function updateDocStats() {
    const lbl = $('doc-stats-lbl');
    if (!lbl) return;
    let words = 0, chars = 0, paras = 0;
    docState.pages.forEach(pg => {
      (pg.blocks || []).forEach(b => {
        if (b.type === 'paragraph' || b.type === 'heading') {
          const t = b.type === 'heading' ? (b.text || '') : (b.runs || []).map(r => r.text || '').join('');
          const trimmed = t.trim();
          if (trimmed) {
            paras += 1;
            chars += t.length;
            words += trimmed.split(/\s+/).length;
          }
        } else if (b.type === 'table') {
          (b.rows || []).forEach(r => r.forEach(c => {
            const ct = String(c || '').trim();
            if (ct) { chars += ct.length; words += ct.split(/\s+/).length; }
          }));
        }
      });
    });
    lbl.textContent = `${words.toLocaleString('pt-BR')} palavras · ${chars.toLocaleString('pt-BR')} carac. · ${paras} parág. · ${docState.pages.length} pág.`;
  }

  let _statsTimer = null;
  function scheduleDocStats() {
    clearTimeout(_statsTimer);
    _statsTimer = setTimeout(updateDocStats, 350);
  }

  function getBlkText(b) {
    if (!b) return '';
    return b.type === 'heading' ? (b.text || '') : (b.runs || []).map(r => r.text || '').join('');
  }

  function setBlkText(b, txt) {
    if (!b) return;
    if (b.type === 'heading') b.text = txt;
    else {
      const first = (b.runs && b.runs[0]) || {};
      b.runs = [{ ...first, text: txt }];
    }
  }

  function getCaretOffset(el) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return { offset: 0, collapsed: true };
    const range = sel.getRangeAt(0);
    const pre = range.cloneRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.startContainer, range.startOffset);
    return { offset: pre.toString().length, collapsed: range.collapsed };
  }

  function setCaretOffset(el, pos) {
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    const tn = el.firstChild;
    if (tn && tn.nodeType === 3) {
      const p = Math.max(0, Math.min(pos, tn.nodeValue.length));
      range.setStart(tn, p);
    } else {
      range.selectNodeContents(el);
      range.collapse(pos <= 0);
    }
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function focusBlockAt(pIdx, bIdx, offset) {
    setTimeout(() => {
      const host = $('doc-pages');
      const sheet = host && host.querySelectorAll('.doc-sheet')[pIdx];
      const target = sheet && sheet.querySelector(`.doc-block[data-block="${bIdx}"]`);
      if (target) setCaretOffset(target, offset < 0 ? (target.textContent || '').length : offset);
    }, 5);
  }

  window.docToggleMarks = function () {
    docState.showMarks = !docState.showMarks;
    const host = $('doc-pages');
    if (host) host.classList.toggle('doc-show-marks', docState.showMarks);
    const btn = $('doc-btn-marks');
    if (btn) btn.classList.toggle('on', docState.showMarks);
  };

  window.docRepaginate = function () {
    pushUndo();
    loadModelIntoPages(buildDocModel());
    if (window.setStatus) setStatus(`Documento repaginado: ${docState.pages.length} página(s).`);
  };

  // Fontes: as fixas + importadas + do sistema (BtFonts, ligadas por padrão)
  const DOC_BASE_FONTS = ['Georgia', 'Arial', 'Times New Roman', 'Courier New', 'Segoe UI'];
  function docEnsureFont(font) {
    if (!window.BtFonts || !font) return;
    window.BtFonts.ensure(font).then(ok => { if (ok && docState.inited) renderDocPages(); });
  }
  function docInitFontControls() {
    const sel = $('doc-font');
    if (!sel || !window.BtFonts || sel.dataset.btFonts) return;
    sel.dataset.btFonts = '1';
    window.BtFonts.fillSelect(sel, DOC_BASE_FONTS, docState.fontFamily);
    const ctl = window.BtFonts.controls(sel, DOC_BASE_FONTS, f => window.docSetFont(f));
    ctl.style.display = 'inline-flex';
    sel.after(ctl);
  }

  function syncToolbarFromState() {
    if ($('doc-page-size')) $('doc-page-size').value = docState.pageSize;
    const curPg = docState.pages[docState.activePage] || docState.pages[0];
    if ($('doc-orient') && curPg) $('doc-orient').value = curPg.orientation || 'portrait';
    if ($('doc-font')) {
      if (window.BtFonts) window.BtFonts.fillSelect($('doc-font'), DOC_BASE_FONTS, docState.fontFamily);
      else $('doc-font').value = docState.fontFamily;
    }
    docEnsureFont(docState.fontFamily);
    if ($('doc-fsize')) $('doc-fsize').value = String(docState.fontSize);
    if ($('doc-hdr-txt')) $('doc-hdr-txt').value = docState.header.text || '';
    if ($('doc-ftr-txt')) $('doc-ftr-txt').value = docState.footer.text || '';
    if ($('doc-pgnum')) $('doc-pgnum').checked = docState.footer.show_page_num !== false;
    if ($('doc-path-lbl')) $('doc-path-lbl').textContent = docState.diskPath || docState.name;
  }

  function scrollToBlock(pIdx, bIdx) {
    docState.activePage = pIdx;
    docState.activeBlock = bIdx;
    const host = $('doc-pages');
    if (!host) return;
    const target = host.querySelector(`[data-page="${pIdx}"][data-block="${bIdx}"]`);
    host.querySelectorAll('.doc-block.active').forEach(el => el.classList.remove('active'));
    if (target) {
      target.classList.add('active');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (target.isContentEditable) target.focus({ preventScroll: true });
    }
    renderTocAndNotes();
    updateDocStats();
    if (host) host.classList.toggle('doc-show-marks', !!docState.showMarks);
  }

  window.docSwitchRibbon = function (tab, btn) {
    document.querySelectorAll('.doc-rib-tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.doc-ribbon-pane').forEach(p => { p.style.display = 'none'; });
    if (btn) btn.classList.add('active');
    const pane = $('doc-rib-' + tab);
    if (pane) pane.style.display = 'flex';
    if (tab === 'cover' && window.docSyncCoverRibbon) window.docSyncCoverRibbon();
  };

  window.docToggleCard = function (bodyId, btn) {
    const el = $(bodyId);
    if (!el) return;
    const collapsed = el.style.display !== 'none';
    el.style.display = collapsed ? 'none' : 'flex';
    if (btn) btn.textContent = collapsed ? '▸' : '▾';
  };

  window.docToggleSidebar = function () {
    const ws = $('doc-workspace');
    const btn = $('doc-btn-sidebar');
    if (!ws) return;
    const hidden = ws.classList.toggle('no-sidebar');
    if (btn) btn.classList.toggle('on', !hidden);
    if ($('doc-view-side')) $('doc-view-side').checked = !hidden;
  };

  window.docToggleToc = function () {
    docToggleCard('doc-toc-list', $('doc-toc-toggle'));
  };

  window.docJumpHeading = function (dir) {
    const headings = [];
    docState.pages.forEach((pg, pIdx) => {
      pg.blocks.forEach((b, bIdx) => {
        if (b.type === 'heading') headings.push({ pIdx, bIdx });
      });
    });
    if (!headings.length) return;
    let cur = headings.findIndex(h => h.pIdx > docState.activePage || (h.pIdx === docState.activePage && h.bIdx >= docState.activeBlock));
    if (cur < 0) cur = headings.length - 1;
    const next = Math.max(0, Math.min(headings.length - 1, cur + dir));
    scrollToBlock(headings[next].pIdx, headings[next].bIdx);
  };

  function renderTocAndNotes() {
    const tocBox = $('doc-toc-list');
    if (tocBox) {
      tocBox.innerHTML = '';
      docState.pages.forEach((pg, pIdx) => {
        pg.blocks.forEach((b, bIdx) => {
          if (b.type === 'heading') {
            const item = document.createElement('div');
            const isCur = pIdx === docState.activePage && bIdx === docState.activeBlock;
            item.className = 'doc-toc-item lvl-' + (b.level || 1) + (isCur ? ' active' : '');
            item.textContent = `${b.text || '(Sem título)'} · p.${pIdx + 1}`;
            item.onclick = () => scrollToBlock(pIdx, bIdx);
            tocBox.appendChild(item);
          }
        });
      });
      if (!tocBox.childElementCount) tocBox.innerHTML = '<span class="ref-name">Adicione títulos (H1/H2/H3) para gerar o sumário.</span>';
    }

    const renderRefCards = (boxId, list, emptyMsg) => {
      const box = $(boxId);
      if (!box) return;
      box.innerHTML = '';
      (list || []).forEach((rf, idx) => {
        const card = document.createElement('div');
        card.className = 'lore-card';
        card.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center">
          <span class="lore-badge">${rf.tag || 'Ref'}</span>
          <button class="ed-layer-btn" title="Remover marcação">✕</button>
        </div>
        <strong>"${rf.quote || ''}"</strong>
        <span class="ref-name">${rf.note || ''}</span>`;
        card.querySelector('button').onclick = () => {
          list.splice(idx, 1);
          renderTocAndNotes();
        };
        box.appendChild(card);
      });
      if (!box.childElementCount) box.innerHTML = `<span class="ref-name">${emptyMsg}</span>`;
    };
    renderRefCards('doc-priority-list', docState.notes.priority_refs, 'Nenhum texto prioritário selecionado.');
    renderRefCards('doc-refs-list', docState.notes.refs, 'Nenhuma marcação ainda. Selecione um trecho e clique em 🔖 Marcar Ref.');
  }

  function renderDocPages() {
    const host = $('doc-pages');
    if (!host) return;
    host.innerHTML = '';
    const total = docState.pages.length;

    const PAGE_DIM_PX = { A4: [744, 1052], A5: [525, 744], Letter: [765, 990] };
    docState.pages.forEach((pg, pIdx) => {
      host.appendChild(buildSheetElement(pg, pIdx, total, PAGE_DIM_PX));
    });
    if (window.docRenderCovers) window.docRenderCovers(host);

    renderTocAndNotes();
    updateDocStats();
    if (host) host.classList.toggle('doc-show-marks', !!docState.showMarks);
  }

  function rerenderPage(pIdx) {
    const host = $('doc-pages');
    if (!host) return;
    const PAGE_DIM_PX = { A4: [744, 1052], A5: [525, 744], Letter: [765, 990] };
    const total = docState.pages.length;
    const oldSheet = host.children[pIdx];
    const pg = docState.pages[pIdx];
    if (oldSheet && pg) {
      host.replaceChild(buildSheetElement(pg, pIdx, total, PAGE_DIM_PX), oldSheet);
    } else {
      renderDocPages();
    }
    scheduleDocStats();
  }

  function buildSheetElement(pg, pIdx, total, PAGE_DIM_PX) {
      const host = $('doc-pages');
      const sheet = document.createElement('div');
      const orient = pg.orientation || 'portrait';
      sheet.className = 'doc-sheet size-' + docState.pageSize.toLowerCase() + ' theme-' + (docState.theme || 'classic');
      const baseDim = (docState.pageW && docState.pageH)
        ? [Math.round(Math.min(docState.pageW, docState.pageH) * 1.25), Math.round(Math.max(docState.pageW, docState.pageH) * 1.25)]
        : (PAGE_DIM_PX[docState.pageSize] || PAGE_DIM_PX.A4);
      const pwPx = orient === 'landscape' ? baseDim[1] : baseDim[0];
      const phPx = orient === 'landscape' ? baseDim[0] : baseDim[1];
      sheet.style.width = pwPx + 'px';
      sheet.style.minHeight = phPx + 'px';
      if (docState.margins) {
        const m = docState.margins;
        sheet.style.padding = `${Math.round(m.top * 1.1)}px ${Math.round(m.right * 1.1)}px ${Math.round(m.bottom * 1.1)}px ${Math.round(m.left * 1.1)}px`;
      }
      sheet.style.fontFamily = docState.fontFamily;
      sheet.style.fontSize = docState.fontSize + 'px';

      const hdr = document.createElement('div');
      hdr.className = 'doc-sheet-hdr';
      hdr.style.textAlign = docState.header.align || 'center';
      hdr.textContent = docState.header.text || '';

      const body = document.createElement('div');
      body.className = 'doc-sheet-body';
      if (pIdx > 0) {
        const brk = document.createElement('div');
        brk.className = 'doc-break-badge';
        brk.textContent = pg.section_break
          ? `=== Quebra de Seção (${orient === 'landscape' ? 'Paisagem' : 'Retrato'}) ===`
          : '--- Quebra de Página ---';
        body.appendChild(brk);
      }

      function applyImgVisuals(wrapEl, imEl, blkObj, wMode) {
        const op = blkObj.opacity != null ? blkObj.opacity : 100;
        const sat = blkObj.saturate != null ? blkObj.saturate : 100;
        const br = blkObj.brightness != null ? blkObj.brightness : 100;
        const ct = blkObj.contrast != null ? blkObj.contrast : 100;
        const rot = blkObj.rotate || 0;
        const fx = blkObj.flip_x ? -1 : 1;
        const fy = blkObj.flip_y ? -1 : 1;
        imEl.style.opacity = String(op / 100);
        imEl.style.filter = `brightness(${br}%) contrast(${ct}%) saturate(${sat}%)`;
        imEl.style.transform = `rotate(${rot}deg) scaleX(${fx}) scaleY(${fy})`;
        if (wMode === 'square-left' || wMode === 'square-right' || wMode === 'tight' || wMode === 'behind' || wMode === 'front') {
          wrapEl.style.width = (blkObj.width_pct || 45) + '%';
          imEl.style.width = '100%';
        } else if (wMode === 'fill') {
          wrapEl.style.width = '100%';
          imEl.style.width = '100%';
        } else {
          wrapEl.style.width = '';
          imEl.style.width = (blkObj.width_pct || 60) + '%';
        }
        imEl.style.height = blkObj.height_px ? (blkObj.height_px + 'px') : 'auto';
        imEl.style.border = blkObj.border_px ? `${blkObj.border_px}px ${blkObj.border_style || 'solid'} ${blkObj.border_color || '#000000'}` : '';
        imEl.style.borderRadius = blkObj.radius_px ? (blkObj.radius_px + 'px') : '';
        imEl.style.boxSizing = 'border-box';
        if (blkObj.alt) imEl.alt = blkObj.alt;
        imEl.style.objectFit = blkObj.height_px ? 'fill' : '';
      }

      let _olCounter = 0;
      (pg.blocks || []).forEach((blk, bIdx) => {
        if (blk.list_type === 'ordered') _olCounter += 1;
        else _olCounter = 0;
        const isAct = pIdx === docState.activePage && bIdx === docState.activeBlock;
        if (blk.type === 'toc') {
          const toc = document.createElement('div');
          toc.className = 'doc-block doc-toc-block' + (isAct ? ' active' : '');
          toc.innerHTML = '<strong>Sumário</strong>';
          docState.pages.forEach((p2, pi) => {
            p2.blocks.forEach((b2, bi2) => {
              if (b2.type === 'heading') {
                const ln = document.createElement('div');
                ln.style.paddingLeft = ((b2.level || 1) - 1) * 14 + 'px';
                ln.textContent = `${b2.text || '(Sem título)'} ...... p.${pi + 1}`;
                ln.className = 'doc-toc-link';
                ln.dataset.goPage = pi;
                ln.dataset.goBlock = bi2;
                ln.title = 'Ctrl+clique para ir até este título';
                toc.appendChild(ln);
              }
            });
          });
          toc.onclick = () => { docState.activePage = pIdx; docState.activeBlock = bIdx; renderDocPages(); };
          toc.oncontextmenu = e => { e.preventDefault(); showTocCtx(e, pIdx, bIdx, 'toc'); };
          body.appendChild(toc);
          return;
        }

        if (blk.type === 'image') {
          const wrapMode = blk.wrap || 'top-bottom';
          const wrap = document.createElement('div');
          wrap.className = `doc-block doc-img-block wrap-${wrapMode}` + (isAct ? ' active' : '');
          wrap.dataset.ipage = String(pIdx);
          wrap.dataset.iblock = String(bIdx);
          wrap.style.textAlign = blk.align || 'center';
          if (wrapMode === 'square-left' || wrapMode === 'square-right' || wrapMode === 'tight') {
            wrap.style.width = (blk.width_pct || 40) + '%';
          } else if (wrapMode === 'behind' || wrapMode === 'front') {
            wrap.style.width = (blk.width_pct || 45) + '%';
            wrap.style.left = (blk.x_px != null ? blk.x_px : 40) + 'px';
            wrap.style.top = (blk.y_px != null ? blk.y_px : 40) + 'px';
          } else if (blk.x_px || blk.y_px) {
            wrap.style.position = 'relative';
            wrap.style.left = (blk.x_px || 0) + 'px';
            wrap.style.top = (blk.y_px || 0) + 'px';
          }
          if (blk.z_index != null) wrap.style.zIndex = String(blk.z_index);
          const im = document.createElement('img');
          im.src = blk.data_url;
          im.style.width = (wrapMode === 'square-left' || wrapMode === 'square-right' || wrapMode === 'tight' || wrapMode === 'behind' || wrapMode === 'front' || wrapMode === 'fill') ? '100%' : ((blk.width_pct || 60) + '%');
          applyImgVisuals(wrap, im, blk, wrapMode);
          wrap.appendChild(im);
          let activeImgTb = null;
          if (isAct) {
            const tb = document.createElement('div');
            tb.className = 'doc-img-toolbar';
            tb.onclick = ev => ev.stopPropagation();
            const row1 = document.createElement('div');
            row1.className = 'doc-img-tb-row';
            const modes = [
              ['inline', 'Alinhado', 'Alinhado com o texto'],
              ['square-left', '◧ Esq', 'Quadrado à esquerda (texto contorna)'],
              ['square-right', '◨ Dir', 'Quadrado à direita (texto contorna)'],
              ['tight', '◩ Justo', 'Justo (texto contorna rente à imagem)'],
              ['top-bottom', '⬛ Sup/Inf', 'Superior e inferior'],
              ['behind', '◫ Atrás', 'Atrás do texto (arrastável)'],
              ['front', '▣ Frente', 'Na frente do texto (arrastável)'],
              ['fill', '↔ Preencher', 'Preencher largura']
            ];
            modes.forEach(([m, lbl, tip]) => {
              const b = document.createElement('button');
              b.textContent = lbl;
              b.title = tip;
              if (wrapMode === m) b.className = 'on';
              b.onclick = () => docSetImageWrap(pIdx, bIdx, m);
              row1.appendChild(b);
            });
            const acts = [
              ['⇄', 'Inverter horizontal', () => { pushUndo(); blk.flip_x = !blk.flip_x; applyImgVisuals(wrap, im, blk, wrapMode); markDirty(); }],
              ['⇅', 'Inverter vertical', () => { pushUndo(); blk.flip_y = !blk.flip_y; applyImgVisuals(wrap, im, blk, wrapMode); markDirty(); }],
              ['▲', 'Mover bloco acima', () => docMoveBlock(pIdx, bIdx, -1)],
              ['▼', 'Mover bloco abaixo', () => docMoveBlock(pIdx, bIdx, 1)],
              ['⤒', 'Trazer para frente (camada Z +1)', () => {
                pushUndo();
                const baseZ = blk.z_index != null ? blk.z_index : (wrapMode === 'behind' ? 1 : (wrapMode === 'front' ? 12 : 6));
                blk.z_index = baseZ + 1;
                wrap.style.zIndex = String(blk.z_index);
                markDirty();
                if (window.setStatus) setStatus(`Camada Z: ${blk.z_index}`);
              }],
              ['⤓', 'Enviar para trás (camada Z -1)', () => {
                pushUndo();
                const baseZ = blk.z_index != null ? blk.z_index : (wrapMode === 'behind' ? 1 : (wrapMode === 'front' ? 12 : 6));
                blk.z_index = Math.max(0, baseZ - 1);
                wrap.style.zIndex = String(blk.z_index);
                markDirty();
                if (window.setStatus) setStatus(`Camada Z: ${blk.z_index}`);
              }],
              ['−', 'Diminuir', () => docResizeImage(-10)],
              ['+', 'Aumentar', () => docResizeImage(10)],
              ['🎨 Ajustes', 'Opacidade, saturação, brilho, contraste, ângulo e dimensão livre', () => { docState.imgAdjOpen = !docState.imgAdjOpen; renderDocPages(); }],
              ['⚙ Formatar…', 'Formatar Imagem: layout, ajustes, borda e texto alternativo com prévia (ou botão direito na imagem)', () => docImgProps(pIdx, bIdx)]
            ];
            acts.forEach(([lbl, tip, fn]) => {
              const b = document.createElement('button');
              b.textContent = lbl;
              b.title = tip;
              if (lbl === '🎨 Ajustes' && docState.imgAdjOpen) b.className = 'on';
              b.onclick = fn;
              row1.appendChild(b);
            });
            tb.appendChild(row1);

            if (docState.imgAdjOpen) {
              const adj = document.createElement('div');
              adj.className = 'doc-img-adj';
              const mkRange = (lbl, key, min, max, def, unit) => {
                const lb = document.createElement('label');
                const val = blk[key] != null ? blk[key] : def;
                const sp = document.createElement('span');
                sp.textContent = `${lbl}:${val}${unit}`;
                const inp = document.createElement('input');
                inp.type = 'range';
                inp.min = String(min);
                inp.max = String(max);
                inp.value = String(val);
                inp.onmousedown = () => pushUndo();
                inp.oninput = () => {
                  blk[key] = Number(inp.value);
                  sp.textContent = `${lbl}:${blk[key]}${unit}`;
                  applyImgVisuals(wrap, im, blk, wrapMode);
                  markDirty();
                };
                lb.append(sp, inp);
                adj.appendChild(lb);
              };
              mkRange('Opac', 'opacity', 5, 100, 100, '%');
              mkRange('Sat', 'saturate', 0, 200, 100, '%');
              mkRange('Brilho', 'brightness', 20, 200, 100, '%');
              mkRange('Contr', 'contrast', 20, 200, 100, '%');
              mkRange('Âng', 'rotate', -180, 180, 0, '°');
              mkRange('Larg', 'width_pct', 10, 100, 60, '%');

              const hLb = document.createElement('label');
              hLb.textContent = 'Alt(px):';
              const hInp = document.createElement('input');
              hInp.type = 'number';
              hInp.min = '0';
              hInp.max = '1000';
              hInp.placeholder = 'auto';
              hInp.value = blk.height_px ? String(blk.height_px) : '';
              hInp.onchange = () => {
                pushUndo();
                const v = parseInt(hInp.value, 10);
                blk.height_px = (!v || v <= 0) ? 0 : Math.max(20, Math.min(1000, v));
                applyImgVisuals(wrap, im, blk, wrapMode);
                markDirty();
              };
              hLb.appendChild(hInp);
              adj.appendChild(hLb);

              const mkPos = (lbl, key, defVal) => {
                const pLb = document.createElement('label');
                pLb.textContent = lbl;
                const pInp = document.createElement('input');
                pInp.type = 'number';
                pInp.min = '-600';
                pInp.max = '1200';
                pInp.value = String(blk[key] != null ? Math.round(blk[key]) : defVal);
                pInp.oninput = () => {
                  blk[key] = parseInt(pInp.value, 10) || 0;
                  if (wrapMode !== 'behind' && wrapMode !== 'front') wrap.style.position = 'relative';
                  wrap.style[key === 'x_px' ? 'left' : 'top'] = blk[key] + 'px';
                  markDirty();
                };
                pLb.appendChild(pInp);
                adj.appendChild(pLb);
              };
              const defXY = (wrapMode === 'behind' || wrapMode === 'front') ? 40 : 0;
              mkPos('X(px):', 'x_px', defXY);
              mkPos('Y(px):', 'y_px', defXY);

              const cLb = document.createElement('label');
              cLb.textContent = 'Cores:';
              const cSel = document.createElement('select');
              cSel.style.cssText = 'font-size:10.5px;padding:1px 3px;background:#12161d;color:#fff;border:1px solid #3c4657;border-radius:3px';
              [
                ['orig', 'Original'],
                ['gray', 'Escala de cinza'],
                ['bw', 'Preto e branco'],
                ['16', '16 cores'],
                ['256', '256 cores']
              ].forEach(([val, txt]) => {
                const opt = document.createElement('option');
                opt.value = val;
                opt.textContent = txt;
                if ((blk.color_mode || 'orig') === val) opt.selected = true;
                cSel.appendChild(opt);
              });
              cSel.onchange = () => {
                pushUndo();
                applyColorScale(blk, cSel.value, () => {
                  im.src = blk.data_url;
                  markDirty();
                });
              };
              cLb.appendChild(cSel);
              adj.appendChild(cLb);

              const rst = document.createElement('button');
              rst.textContent = '↺ Reset';
              rst.onclick = () => {
                pushUndo();
                if (blk.orig_data_url) blk.data_url = blk.orig_data_url;
                Object.assign(blk, { color_mode: 'orig', opacity: 100, saturate: 100, brightness: 100, contrast: 100, rotate: 0, flip_x: false, flip_y: false, height_px: 0, x_px: (wrapMode === 'behind' || wrapMode === 'front') ? 40 : 0, y_px: (wrapMode === 'behind' || wrapMode === 'front') ? 40 : 0, z_index: null });
                renderDocPages();
                markDirty();
              };
              adj.appendChild(rst);
              tb.appendChild(adj);
            }
            activeImgTb = tb;
          }
          let _imgMoved = false;
          wrap.style.cursor = 'grab';
          wrap.onmousedown = ev => {
            if (ev.target.tagName === 'BUTTON' || ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT') return;
            ev.preventDefault();
            _imgMoved = false;
            const sx = ev.clientX, sy = ev.clientY;
            const isAbs = (wrapMode === 'behind' || wrapMode === 'front');
            const ox = blk.x_px != null ? blk.x_px : (isAbs ? 40 : 0);
            const oy = blk.y_px != null ? blk.y_px : (isAbs ? 40 : 0);
            let pushed = false;
            const onMove = mv => {
              const zf = docState.viewZoom || 1;
              const dx = (mv.clientX - sx) / zf, dy = (mv.clientY - sy) / zf;
              if (!pushed && Math.hypot(dx, dy) < 3) return;
              if (!pushed) { pushUndo(); pushed = true; _imgMoved = true; wrap.style.cursor = 'grabbing'; }
              blk.x_px = isAbs ? Math.max(0, Math.round(ox + dx)) : Math.round(ox + dx);
              blk.y_px = isAbs ? Math.max(0, Math.round(oy + dy)) : Math.round(oy + dy);
              if (!isAbs) wrap.style.position = 'relative';
              wrap.style.left = blk.x_px + 'px';
              wrap.style.top = blk.y_px + 'px';
            };
            const onUp = () => {
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
              wrap.style.cursor = 'grab';
              if (pushed) { markDirty(); if (isAct && docState.imgAdjOpen) renderDocPages(); }
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
          };
          wrap.onclick = ev => {
            ev.stopPropagation();
            if (_imgMoved) { _imgMoved = false; return; }
            if (docState.selectObjMode) {
              docState.selectObjMode = false;
              $('doc-pages')?.classList.remove('doc-select-obj-mode');
              $('doc-btn-pick-obj')?.classList.remove('on');
            }
            docState.activePage = pIdx;
            docState.activeBlock = bIdx;
            renderDocPages();
          };
          body.appendChild(wrap);
          if (activeImgTb) {
            body.appendChild(activeImgTb);
            requestAnimationFrame(() => {
              activeImgTb.style.top = Math.max(0, wrap.offsetTop - 36) + 'px';
            });
          }
          return;
        }

        if (blk.type === 'table') {
          const wrap = document.createElement('div');
          wrap.className = 'doc-block doc-tbl-block' + (isAct ? ' active' : '');
          wrap.dataset.tpage = String(pIdx);
          wrap.dataset.tblock = String(bIdx);
          if (isAct) {
            const tb = document.createElement('div');
            tb.className = 'doc-tbl-toolbar';
            tb.onclick = ev => ev.stopPropagation();
            [
              ['+ Linha', () => docTableOp(pIdx, bIdx, 'add_row')],
              ['− Linha', () => docTableOp(pIdx, bIdx, 'del_row')],
              ['+ Coluna', () => docTableOp(pIdx, bIdx, 'add_col')],
              ['− Coluna', () => docTableOp(pIdx, bIdx, 'del_col')],
              ['▲', () => docMoveBlock(pIdx, bIdx, -1)],
              ['▼', () => docMoveBlock(pIdx, bIdx, 1)],
              ['⚙ Propriedades', () => docTblProps(pIdx, bIdx, 0, 0, 'borders')],
              ['🗑 Excluir', () => docTableOp(pIdx, bIdx, 'delete')]
            ].forEach(([lbl, fn]) => {
              const b = document.createElement('button');
              b.textContent = lbl;
              b.onclick = fn;
              tb.appendChild(b);
            });
            wrap.appendChild(tb);
          }
          const tbl = document.createElement('table');
          tbl.className = 'doc-table';
          (blk.rows || []).forEach((row, rIdx) => {
            const tr = document.createElement('tr');
            const isHdr = blk.header_row && rIdx === 0;
            row.forEach((cellVal, cIdx) => {
              const cell = document.createElement(isHdr ? 'th' : 'td');
              cell.contentEditable = 'true';
              cell.dataset.r = String(rIdx);
              cell.dataset.c = String(cIdx);
              cell.textContent = cellVal == null ? '' : String(cellVal);
              cell.onfocus = () => {
                docState.activePage = pIdx;
                docState.activeBlock = bIdx;
                clearFloatingObjSelection(wrap);
                docSyncContextRibbons();
              };
              let _tTimer = null;
              cell.oninput = () => {
                if (!_tTimer) pushUndo();
                clearTimeout(_tTimer);
                _tTimer = setTimeout(() => { _tTimer = null; }, 500);
                blk.rows[rIdx][cIdx] = cell.textContent;
                markDirty();
              };
              tr.appendChild(cell);
            });
            tbl.appendChild(tr);
          });
          docTblApply(tbl, blk, true);
          wrap.appendChild(tbl);
          wrap.onclick = ev => {
            ev.stopPropagation();
            if (docState.activePage !== pIdx || docState.activeBlock !== bIdx) {
              docState.activePage = pIdx;
              docState.activeBlock = bIdx;
              renderDocPages();
            }
          };
          body.appendChild(wrap);
          return;
        }

        const el = document.createElement(blk.type === 'heading' ? ('h' + (blk.level || 1)) : 'div');
        el.className = 'doc-block' + (isAct ? ' active' : '');
        if (blk.list_type === 'bullet') el.classList.add('doc-list-bullet');
        else if (blk.list_type === 'ordered') {
          el.classList.add('doc-list-ordered');
          el.dataset.listNum = String(_olCounter || 1);
        }
        el.dataset.page = String(pIdx);
        el.dataset.block = String(bIdx);
        el.contentEditable = 'true';
        el.style.textAlign = blk.align || 'left';
        if (blk.line_height) el.style.lineHeight = String(blk.line_height);
        if (blk.indent) {
          const basePad = blk.list_type ? 26 : 4;
          el.style.paddingLeft = (basePad + blk.indent * 22) + 'px';
        }
        if (blk.type === 'heading') {
          el.textContent = blk.text || '';
        } else {
          const runs = blk.runs || [{ text: blk.text || '' }];
          const fullTxt = runs.map(r => r.text || '').join('');
          if (blk.toc_level && fullTxt.includes('\t')) {
            const [tTitle, tPage] = fullTxt.split(/\t+/);
            el.classList.add('doc-toc-entry');
            el.title = 'Ctrl+clique para ir até o capítulo';
            el.style.paddingLeft = ((blk.toc_level - 1) * 18) + 'px';
            el.innerHTML = `<span>${tTitle}</span><span class="doc-toc-dots"></span><span>${tPage || ''}</span>`;
            el.oncontextmenu = e => { e.preventDefault(); showTocCtx(e, pIdx, bIdx, 'entry'); };
          } else {
            el.textContent = fullTxt.replace(/\t/g, '    ');
            if (blk.toc_level || blk.link_anchor) { el.classList.add('doc-toc-entry-plain'); el.title = 'Ctrl+clique para ir até o capítulo'; }
          }
          const first = runs[0] || {};
          if (first.bold) el.style.fontWeight = 'bold';
          if (first.italic) el.style.fontStyle = 'italic';
          if (first.underline) el.style.textDecoration = 'underline';
          if (first.color) el.style.color = first.color;
          if (first.highlight) el.style.backgroundColor = first.highlight;
        }
        el.onfocus = () => {
          docState.activePage = pIdx;
          docState.activeBlock = bIdx;
          clearFloatingObjSelection(el);
          docSyncContextRibbons();
          if (docState.copiedFormat) {
            docApplyCopiedFormat(blk);
          }
        };
        let _typeTimer = null;
        el.oninput = () => {
          if (!_typeTimer) pushUndo();
          clearTimeout(_typeTimer);
          _typeTimer = setTimeout(() => { _typeTimer = null; }, 500);
          // Converte "-- " em travessao "— " automaticamente, mantendo "-" normal intacto
          const sel = window.getSelection();
          if (sel && sel.rangeCount && sel.anchorNode && sel.anchorNode.nodeType === 3) {
            const node = sel.anchorNode;
            const pos = sel.anchorOffset;
            const before = node.nodeValue.slice(0, pos);
            if (before.endsWith('-- ')) {
              const nv = before.slice(0, -3) + '— ' + node.nodeValue.slice(pos);
              node.nodeValue = nv;
              const r = document.createRange();
              r.setStart(node, pos - 1);
              r.collapse(true);
              sel.removeAllRanges();
              sel.addRange(r);
            }
          }
          if (blk.type === 'heading') {
            blk.text = el.textContent;
            renderTocAndNotes();
          } else {
            const first = (blk.runs && blk.runs[0]) || {};
            blk.runs = [{ ...first, text: el.textContent }];
          }
          markDirty();
          scheduleDocStats();
        };
        el.onkeydown = e => {
          const { offset, collapsed } = getCaretOffset(el);
          const txt = el.textContent || '';

          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            pushUndo();
            if (blk.list_type && !txt.trim()) {
              delete blk.list_type;
              markDirty();
              rerenderPage(pIdx);
              focusBlockAt(pIdx, bIdx, 0);
              return;
            }
            const before = txt.slice(0, offset);
            const after = txt.slice(offset);
            setBlkText(blk, before);
            const newBlk = { type: 'paragraph', align: blk.align || 'left', runs: [{ text: after }] };
            if (blk.list_type) newBlk.list_type = blk.list_type;
            if (blk.indent) newBlk.indent = blk.indent;
            if (blk.line_height) newBlk.line_height = blk.line_height;
            pg.blocks.splice(bIdx + 1, 0, newBlk);
            docState.activePage = pIdx;
            docState.activeBlock = bIdx + 1;
            markDirty();
            rerenderPage(pIdx);
            focusBlockAt(pIdx, bIdx + 1, 0);
            return;
          }

          if (e.key === 'Backspace' && collapsed && offset === 0) {
            let prevP = pIdx, prevB = bIdx - 1;
            if (prevB < 0 && pIdx > 0) {
              prevP = pIdx - 1;
              prevB = (docState.pages[prevP].blocks || []).length - 1;
            }
            if (prevB < 0) return;
            const prevPg = docState.pages[prevP];
            const prevBlk = prevPg.blocks[prevB];
            if (!prevBlk || (prevBlk.type !== 'paragraph' && prevBlk.type !== 'heading')) {
              if (!txt && pg.blocks.length > 1) {
                e.preventDefault();
                pushUndo();
                pg.blocks.splice(bIdx, 1);
                markDirty();
                rerenderPage(pIdx);
              }
              return;
            }
            e.preventDefault();
            pushUndo();
            const prevTxt = getBlkText(prevBlk);
            const mergeAt = prevTxt.length;
            setBlkText(prevBlk, prevTxt + txt);
            pg.blocks.splice(bIdx, 1);
            if (!pg.blocks.length && docState.pages.length > 1) {
              docState.pages.splice(pIdx, 1);
              docState.activePage = prevP;
              docState.activeBlock = prevB;
              markDirty();
              renderDocPages();
            } else {
              docState.activePage = prevP;
              docState.activeBlock = prevB;
              markDirty();
              rerenderPage(pIdx);
              if (prevP !== pIdx) rerenderPage(prevP);
            }
            focusBlockAt(prevP, prevB, mergeAt);
            return;
          }

          if (e.key === 'Delete' && collapsed && offset >= txt.length) {
            let nxtP = pIdx, nxtB = bIdx + 1;
            if (nxtB >= pg.blocks.length && pIdx + 1 < docState.pages.length) {
              nxtP = pIdx + 1;
              nxtB = 0;
            }
            const nxtPg = docState.pages[nxtP];
            const nxtBlk = nxtPg && nxtPg.blocks[nxtB];
            if (!nxtBlk || (nxtBlk.type !== 'paragraph' && nxtBlk.type !== 'heading')) return;
            e.preventDefault();
            pushUndo();
            const curLen = txt.length;
            if (!txt && pg.blocks.length > 1 && nxtP === pIdx) {
              pg.blocks.splice(bIdx, 1);
              docState.activePage = pIdx;
              docState.activeBlock = bIdx;
              markDirty();
              rerenderPage(pIdx);
              focusBlockAt(pIdx, bIdx, 0);
              return;
            }
            setBlkText(blk, txt + getBlkText(nxtBlk));
            nxtPg.blocks.splice(nxtB, 1);
            if (!nxtPg.blocks.length && docState.pages.length > 1) {
              docState.pages.splice(nxtP, 1);
              markDirty();
              renderDocPages();
            } else {
              markDirty();
              rerenderPage(pIdx);
              if (nxtP !== pIdx) rerenderPage(nxtP);
            }
            focusBlockAt(pIdx, bIdx, curLen);
            return;
          }

          if (e.key === 'ArrowUp' && offset === 0) {
            if (bIdx > 0) { e.preventDefault(); focusBlockAt(pIdx, bIdx - 1, -1); }
            else if (pIdx > 0) { e.preventDefault(); focusBlockAt(pIdx - 1, docState.pages[pIdx - 1].blocks.length - 1, -1); }
          } else if (e.key === 'ArrowDown' && offset >= txt.length) {
            if (bIdx + 1 < pg.blocks.length) { e.preventDefault(); focusBlockAt(pIdx, bIdx + 1, 0); }
            else if (pIdx + 1 < docState.pages.length) { e.preventDefault(); focusBlockAt(pIdx + 1, 0, 0); }
          }
        };
        body.appendChild(el);
      });

      const fnDiv = document.createElement('div');
      fnDiv.className = 'doc-sheet-footnotes';
      if (pIdx === total - 1 && docState.footnotes.length) {
        fnDiv.innerHTML = '<hr>' + docState.footnotes.map(f => `<div><sup>${f.id}</sup> ${f.text}</div>`).join('');
      }

      const ftr = document.createElement('div');
      ftr.className = 'doc-sheet-ftr';
      ftr.style.textAlign = docState.footer.align || 'center';
      const fParts = [docState.footer.text || ''];
      if (docState.footer.show_page_num !== false) fParts.push(`Página ${pIdx + 1} de ${total}`);
      ftr.textContent = fParts.filter(Boolean).join('   |   ');

      sheet.append(hdr, body, fnDiv, ftr);
      return sheet;
  }

  window.docSetBlockType = function (val) {
    const blk = curBlock();
    if (!blk || blk.type === 'image' || blk.type === 'toc') return;
    const txt = blk.type === 'heading' ? (blk.text || '') : (blk.runs || []).map(r => r.text || '').join('');
    if (val === 'p') {
      Object.keys(blk).forEach(k => delete blk[k]);
      Object.assign(blk, { type: 'paragraph', align: 'left', runs: [{ text: txt }] });
    } else {
      const lvl = parseInt(val.replace('h', ''), 10) || 1;
      Object.keys(blk).forEach(k => delete blk[k]);
      Object.assign(blk, { type: 'heading', level: lvl, align: 'left', text: txt });
    }
    renderDocPages();
  };

  window.docSetAlign = function (align) {
    const blk = curBlock();
    if (!blk) return;
    blk.align = align;
    renderDocPages();
  };

  window.docToggleFormat = function (prop) {
    const blk = curBlock();
    if (!blk || blk.type !== 'paragraph') return;
    pushUndo();
    if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
    const val = !blk.runs[0][prop];
    blk.runs.forEach(r => { r[prop] = val; });
    markDirty();
    renderDocPages();
  };

  window.docSetTextColor = function (color) {
    const blk = curBlock();
    if (!blk || blk.type !== 'paragraph') return;
    pushUndo();
    if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
    blk.runs.forEach(r => { r.color = color; });
    markDirty();
    rerenderPage(docState.activePage);
  };

  window.docSetHighlight = function (color) {
    const blk = curBlock();
    if (!blk || blk.type !== 'paragraph') return;
    pushUndo();
    if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
    blk.runs.forEach(r => { r.highlight = color; });
    markDirty();
    rerenderPage(docState.activePage);
  };

  window.docClearHighlight = function () {
    const blk = curBlock();
    if (!blk || blk.type !== 'paragraph' || !blk.runs) return;
    pushUndo();
    blk.runs.forEach(r => { delete r.highlight; });
    markDirty();
    rerenderPage(docState.activePage);
  };

  window.docToggleList = function (kind) {
    const blk = curBlock();
    if (!blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) return;
    pushUndo();
    if (blk.list_type === kind) delete blk.list_type;
    else blk.list_type = kind;
    markDirty();
    rerenderPage(docState.activePage);
  };

  window.docChangeIndent = function (delta) {
    const blk = curBlock();
    if (!blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) return;
    pushUndo();
    blk.indent = Math.max(0, Math.min(6, (blk.indent || 0) + delta));
    markDirty();
    rerenderPage(docState.activePage);
  };

  window.docSetLineHeight = function (lh) {
    const blk = curBlock();
    if (!blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) return;
    pushUndo();
    blk.line_height = parseFloat(lh) || 1.5;
    markDirty();
    rerenderPage(docState.activePage);
  };

  window.docSetFont = function (font) { docState.fontFamily = font; renderDocPages(); docEnsureFont(font); };
  window.docSetFontSize = function (sz) { docState.fontSize = Math.max(8, parseInt(sz, 10) || 12); renderDocPages(); };
  window.docSetPageSize = function (sz) { docState.pageSize = sz || 'A4'; docState.pageW = 0; docState.pageH = 0; renderDocPages(); };
  window.docSetOrientation = function (orient) {
    pushUndo();
    const pg = docState.pages[docState.activePage] || docState.pages[0];
    if (pg) pg.orientation = orient === 'landscape' ? 'landscape' : 'portrait';
    syncToolbarFromState();
    markDirty();
    renderDocPages();
  };
  window.docSetTheme = function (th) { docState.theme = th || 'classic'; renderDocPages(); };
  window.docUpdateHdrFtr = function () {
    docState.header.text = $('doc-hdr-txt')?.value || '';
    docState.footer.text = $('doc-ftr-txt')?.value || '';
    docState.footer.show_page_num = !!$('doc-pgnum')?.checked;
    renderDocPages();
  };

  window.docAddPage = function () {
    pushUndo();
    const curPg = docState.pages[docState.activePage] || docState.pages[docState.pages.length - 1];
    const orient = (curPg && curPg.orientation) || 'portrait';
    docState.pages.splice(docState.activePage + 1, 0, { orientation: orient, blocks: [{ type: 'paragraph', align: 'left', runs: [{ text: '' }] }] });
    docState.activePage = docState.activePage + 1;
    docState.activeBlock = 0;
    markDirty();
    syncToolbarFromState();
    renderDocPages();
  };

  window.docAddSectionBreak = function () {
    pushUndo();
    const curPg = docState.pages[docState.activePage] || docState.pages[docState.pages.length - 1];
    const nextOrient = (curPg && curPg.orientation) === 'landscape' ? 'portrait' : 'landscape';
    docState.pages.splice(docState.activePage + 1, 0, {
      orientation: nextOrient,
      section_break: true,
      blocks: [{ type: 'paragraph', align: 'left', runs: [{ text: '' }] }]
    });
    docState.activePage = docState.activePage + 1;
    docState.activeBlock = 0;
    markDirty();
    syncToolbarFromState();
    renderDocPages();
    if (window.setStatus) setStatus(`Quebra de seção inserida (página ${docState.activePage + 1} em ${nextOrient === 'landscape' ? 'Paisagem' : 'Retrato'}).`);
  };

  function getPageUsableMetrics(pIdx) {
    const PAGE_DIM_PX = { A4: [744, 1052], A5: [525, 744], Letter: [765, 990] };
    const pg = docState.pages[pIdx] || docState.pages[0];
    const orient = (pg && pg.orientation) || 'portrait';
    const baseDim = (docState.pageW && docState.pageH)
      ? [Math.round(Math.min(docState.pageW, docState.pageH) * 1.25), Math.round(Math.max(docState.pageW, docState.pageH) * 1.25)]
      : (PAGE_DIM_PX[docState.pageSize] || PAGE_DIM_PX.A4);
    const pw = orient === 'landscape' ? baseDim[1] : baseDim[0];
    const ph = orient === 'landscape' ? baseDim[0] : baseDim[1];
    const m = docState.margins || { top: 72, right: 72, bottom: 72, left: 72 };
    const usableW = Math.max(200, pw - Math.round((m.left + m.right) * 1.1));
    const usableH = Math.max(240, ph - Math.round((m.top + m.bottom) * 1.1) - 80);
    return { usableW, usableH, minColW: 40, orient };
  }

  window.docCheckTableFit = function () {
    const cols = Math.max(1, parseInt($('doc-tbl-cols')?.value, 10) || 1);
    const rows = Math.max(1, parseInt($('doc-tbl-rows')?.value, 10) || 1);
    const { usableW, usableH, minColW, orient } = getPageUsableMetrics(docState.activePage);
    const maxCols = Math.max(1, Math.floor(usableW / minColW));
    const maxRowsPerPg = Math.max(2, Math.floor(usableH / 32));
    const msgEl = $('doc-tbl-fit-msg');
    if (!msgEl) return cols <= maxCols;
    if (cols > maxCols) {
      msgEl.style.color = '#ff8a80';
      msgEl.textContent = `⚠ ${cols} colunas não cabem na página ${docState.pageSize} (${orient === 'landscape' ? 'Paisagem' : 'Retrato'}, máx. ${maxCols} colunas legíveis para ${usableW}px úteis). Reduza colunas ou mude para Paisagem/página maior.`;
      return false;
    }
    const colW = Math.floor(usableW / cols);
    const splitNote = rows > maxRowsPerPg ? ` Será dividida automaticamente em ${Math.ceil(rows / maxRowsPerPg)} páginas (~${maxRowsPerPg} linhas/pág).` : '';
    msgEl.style.color = '#80cbc4';
    msgEl.textContent = `✓ Cabe na página (${colW}px por coluna).${splitNote}`;
    return true;
  };

  window.docOpenTableDialog = function () {
    const ov = $('doc-table-overlay');
    if (!ov) return;
    ov.style.display = 'flex';
    window.docCheckTableFit();
  };

  window.docInsertTable = function () {
    const rows = Math.max(1, Math.min(120, parseInt($('doc-tbl-rows')?.value, 10) || 3));
    const cols = Math.max(1, Math.min(20, parseInt($('doc-tbl-cols')?.value, 10) || 3));
    const hdr = !!$('doc-tbl-hdr')?.checked;
    if (!window.docCheckTableFit()) {
      alert('A tabela requerida não cabe na configuração de página selecionada. Reduza as colunas ou altere o tamanho/orientação da página.');
      return;
    }
    pushUndo();
    const { usableH } = getPageUsableMetrics(docState.activePage);
    const maxRowsPerPg = Math.max(2, Math.floor(usableH / 32));
    const makeRow = (rIdx) => Array.from({ length: cols }, (_, cIdx) => (hdr && rIdx === 0) ? `Coluna ${cIdx + 1}` : '');
    const allRows = Array.from({ length: rows }, (_, rIdx) => makeRow(rIdx));

    const pg = docState.pages[docState.activePage] || docState.pages[0];
    const orient = pg.orientation || 'portrait';
    const firstChunk = allRows.slice(0, maxRowsPerPg);
    pg.blocks.splice(docState.activeBlock + 1, 0, { type: 'table', rows: firstChunk, header_row: hdr });
    let insPg = docState.activePage;
    let idx = maxRowsPerPg;
    while (idx < allRows.length) {
      const take = hdr ? (maxRowsPerPg - 1) : maxRowsPerPg;
      const slice = allRows.slice(idx, idx + Math.max(1, take));
      const chunkRows = hdr ? [[...allRows[0]], ...slice] : slice;
      insPg += 1;
      docState.pages.splice(insPg, 0, { orientation: orient, blocks: [{ type: 'table', rows: chunkRows, header_row: hdr }] });
      idx += Math.max(1, take);
    }
    const ov = $('doc-table-overlay');
    if (ov) ov.style.display = 'none';
    markDirty();
    renderDocPages();
  };

  function docTableOp(pIdx, bIdx, op) {
    const pg = docState.pages[pIdx];
    const blk = pg && pg.blocks[bIdx];
    if (!blk || blk.type !== 'table') return;
    const rows = blk.rows || [['']];
    const ncols = Math.max(1, (rows[0] || []).length);
    if (op === 'add_col') {
      const { usableW, minColW } = getPageUsableMetrics(pIdx);
      if ((ncols + 1) * minColW > usableW) {
        alert(`Não cabe mais uma coluna (${ncols + 1}) na largura útil da página (${usableW}px). Altere para Paisagem ou página maior.`);
        return;
      }
      pushUndo();
      rows.forEach((r, ri) => r.push((blk.header_row && ri === 0) ? `Coluna ${ncols + 1}` : ''));
    } else if (op === 'del_col') {
      if (ncols <= 1) return;
      pushUndo();
      rows.forEach(r => r.pop());
    } else if (op === 'add_row') {
      pushUndo();
      const { usableH } = getPageUsableMetrics(pIdx);
      const maxRowsPerPg = Math.max(2, Math.floor(usableH / 32));
      if (rows.length >= maxRowsPerPg) {
        const nextPg = docState.pages[pIdx + 1];
        const newRow = Array.from({ length: ncols }, () => '');
        const contRows = blk.header_row ? [[...rows[0]], newRow] : [newRow];
        if (nextPg && nextPg.blocks[0] && nextPg.blocks[0].type === 'table') {
          nextPg.blocks[0].rows.push(newRow);
        } else {
          docState.pages.splice(pIdx + 1, 0, { orientation: pg.orientation || 'portrait', blocks: [{ type: 'table', rows: contRows, header_row: blk.header_row, ...tblStyleCopy(blk) }] });
        }
        if (window.setStatus) setStatus('Limite da página atingido: nova linha movida para a próxima página.');
      } else {
        rows.push(Array.from({ length: ncols }, () => ''));
      }
    } else if (op === 'del_row') {
      if (rows.length <= 1) return;
      pushUndo();
      rows.pop();
    } else if (op === 'delete') {
      pushUndo();
      pg.blocks.splice(bIdx, 1);
      if (!pg.blocks.length) pg.blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: '' }] });
    }
    markDirty();
    renderDocPages();
  }

  window.docInsertToc = function () {
    const pg = docState.pages[docState.activePage] || docState.pages[0];
    pg.blocks.splice(docState.activeBlock, 0, { type: 'toc' });
    renderDocPages();
  };

  window.docAddFootnote = function () {
    const txt = prompt('Texto da nota de rodapé:');
    if (!txt || !txt.trim()) return;
    const id = String(docState.footnotes.length + 1);
    docState.footnotes.push({ id, text: txt.trim() });
    const blk = curBlock();
    if (blk && blk.type === 'paragraph') {
      if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
      blk.runs[blk.runs.length - 1].text += `[${id}]`;
    }
    renderDocPages();
  };

  window.docInsertImageFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const pg = docState.pages[docState.activePage] || docState.pages[0];
      pg.blocks.splice(docState.activeBlock + 1, 0, { type: 'image', align: 'center', width_pct: 60, data_url: reader.result });
      renderDocPages();
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  window.docResizeImage = function (delta) {
    const blk = curBlock();
    if (!blk || blk.type !== 'image') return;
    blk.width_pct = Math.max(15, Math.min(100, (blk.width_pct || 60) + delta));
    renderDocPages();
  };

  window.docAddRefAnnotation = function (isPriority) {
    const sel = (window.getSelection()?.toString() || '').trim();
    const quote = sel || prompt('Trecho de referência (invisível na exportação):', '');
    if (quote === null) return;
    const tag = prompt('Tag / Personagem / Obra (ex.: Kael, Solaris):', 'Lore') || 'Lore';
    const note = prompt('Nota de referência (gravada no .studio.json anexo):', '') || '';
    const item = { id: Date.now().toString(36), quote, tag, note };
    if (isPriority) {
      docState.notes.priority_refs = docState.notes.priority_refs || [];
      docState.notes.priority_refs.push(item);
    } else {
      docState.notes.refs = docState.notes.refs || [];
      docState.notes.refs.push(item);
    }
    renderTocAndNotes();
    updateDocStats();
    if (host) host.classList.toggle('doc-show-marks', !!docState.showMarks);
  };

  function docResetBlank(confirmMsg) {
    if (confirmMsg && !confirm(confirmMsg)) return false;
    docState.diskPath = '';
    docState.name = 'documento.docx';
    docState.pdfRefUrl = '';
    docState.lastSyncedPage = 1;
    docState.undoStack = [];
    docState.redoStack = [];
    docState.dirty = false;
    docState.dirtyActions = 0;
    docState.notes = { universe_id: '', work_id: '', priority_refs: [], refs: [] };
    docState.covers = { front: null, back: null };
    const frame = $('doc-pdf-frame');
    if (frame) frame.src = 'about:blank';
    docShowPdfPane(false);
    loadModelIntoPages({
      page_size: 'A4',
      font_family: 'Georgia',
      font_size: 12,
      header: { text: '', align: 'center' },
      footer: { text: '', align: 'center', show_page_num: true },
      blocks: [{ type: 'paragraph', align: 'left', runs: [{ text: '' }] }],
      footnotes: []
    });
    return true;
  }

  window.docNewFile = function () {
    const msg = docState.dirty ? 'Há alterações não salvas. Descartar e criar um documento em branco?' : '';
    if (docResetBlank(msg) && window.setStatus) setStatus('Novo documento em branco.');
  };

  window.docCloseFile = function () {
    if (docResetBlank('Fechar o documento atual e limpar o editor (incluindo PDF de referência)?') && window.setStatus) {
      setStatus('Documento fechado.');
    }
  };

  window.docIsDirty = function () {
    return { dirty: !!docState.dirty, label: docState.name || 'documento.docx', hasDiskPath: !!docState.diskPath };
  };

  window.docForceClear = function () {
    docResetBlank('');
  };

  window.docClearPdfRef = function () {
    docState.pdfRefUrl = '';
    docState.lastSyncedPage = 1;
    const frame = $('doc-pdf-frame');
    if (frame) frame.src = 'about:blank';
    docShowPdfPane(false);
    if (window.setStatus) setStatus('PDF de referência removido do visor.');
  };

  window.docOpenDisk = async function () {
    try {
      if (window.showOpenFilePicker) {
        const [handle] = await window.showOpenFilePicker({
          types: [{ description: 'Documento (.docx ou projeto .btdoc)', accept: { 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'], 'application/x-biazzitech-btdoc': ['.btdoc'] } }],
          multiple: false
        });
        if (!handle) return;
        const file = await handle.getFile();
        if (window.showLoading) showLoading('Abrindo documento .DOCX...', 35, file.name);
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(r.result);
          r.onerror = () => rej(new Error('Falha ao ler arquivo'));
          r.readAsDataURL(file);
        });
        const d = await fetch('/api/doc/open', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name, data: dataUrl })
        }).then(r => r.json());
        if (!d.ok) throw new Error(d.message);
        docState.fileHandle = handle;
        docState.diskPath = '';
        docState.name = d.name || file.name;
        docState.notes = d.notes || { universe_id: '', work_id: '', priority_refs: [], refs: [] };
        docApplyCovers(d);
        loadModelIntoPages(d.doc);
        return;
      }
      const inp = document.querySelector('#doc-rib-file input[accept=".docx,.btdoc"]');
      if (inp) inp.click();
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      alert('Não deu para abrir: ' + e.message);
    } finally { if (window.hideLoading) hideLoading(); }
  };

  window.docLoadExternal = function (d) {
    if (!d || !d.doc) return;
    if (d.kind === 'pdf') {
      docState.pdfRefUrl = d.pdf_data_url || '';
      docState.diskPath = '';
      docState.name = (d.name || 'documento.pdf').replace(/\.pdf$/i, '') + '.docx';
      docState.notes = { universe_id: '', work_id: '', priority_refs: [], refs: [] };
      loadModelIntoPages(d.doc);
      docShowPdfPane(true, 1);
      return;
    }
    docState.pdfRefUrl = '';
    docShowPdfPane(false);
    docState.diskPath = d.path || '';
    docState.encoding = d.encoding || 'utf-8';
    docState.name = d.name || 'documento.docx';
    docState.notes = d.notes || { universe_id: '', work_id: '', priority_refs: [], refs: [] };
    docApplyCovers(d);
    loadModelIntoPages(d.doc);
  };

  window.docUploadDocx = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (window.showLoading) showLoading('Lendo arquivo .DOCX...', 20, file.name);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (window.showLoading) showLoading('Extraindo texto, títulos e imagens...', 55, file.name);
        const d = await fetch('/api/doc/open', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name, data: reader.result })
        }).then(r => r.json());
        if (!d.ok) throw new Error(d.message);
        if (window.showLoading) showLoading('Montando páginas no editor...', 85, file.name);
        await new Promise(r => setTimeout(r, 20));
        docState.diskPath = '';
        docState.name = d.name || file.name;
        if (d.notes) docState.notes = d.notes;
        docApplyCovers(d);
        loadModelIntoPages(d.doc);
      } catch (e) { alert('Erro ao abrir .docx: ' + e.message); }
      finally { if (window.hideLoading) hideLoading(); }
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  const PAL_16 = [
    [0,0,0],[128,0,0],[0,128,0],[128,128,0],[0,0,128],[128,0,128],[0,128,128],[192,192,192],
    [128,128,128],[255,0,0],[0,255,0],[255,255,0],[0,0,255],[255,0,255],[0,255,255],[255,255,255]
  ];

  function applyColorScale(blk, mode, cb) {
    if (!blk.orig_data_url) blk.orig_data_url = blk.data_url;
    blk.color_mode = mode || 'orig';
    if (blk.color_mode === 'orig') {
      blk.data_url = blk.orig_data_url;
      if (cb) cb();
      return;
    }
    const im = new Image();
    im.onload = () => {
      const maxW = 1200;
      const sc = im.naturalWidth > maxW ? (maxW / im.naturalWidth) : 1;
      const w = Math.max(1, Math.round((im.naturalWidth || 300) * sc));
      const h = Math.max(1, Math.round((im.naturalHeight || 200) * sc));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d');
      ctx.drawImage(im, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (mode === 'gray') {
          const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
          d[i] = d[i + 1] = d[i + 2] = y;
        } else if (mode === 'bw') {
          const v = (0.299 * r + 0.587 * g + 0.114 * b) >= 128 ? 255 : 0;
          d[i] = d[i + 1] = d[i + 2] = v;
        } else if (mode === '256') {
          d[i] = Math.round((r / 255) * 7) * 36;
          d[i + 1] = Math.round((g / 255) * 7) * 36;
          d[i + 2] = Math.round((b / 255) * 3) * 85;
        } else if (mode === '16') {
          let best = PAL_16[0], bestD = 1e9;
          for (let k = 0; k < 16; k++) {
            const p = PAL_16[k];
            const dist = (r - p[0]) * (r - p[0]) + (g - p[1]) * (g - p[1]) + (b - p[2]) * (b - p[2]);
            if (dist < bestD) { bestD = dist; best = p; }
          }
          d[i] = best[0]; d[i + 1] = best[1]; d[i + 2] = best[2];
        }
      }
      ctx.putImageData(id, 0, 0);
      blk.data_url = cv.toDataURL('image/png');
      if (cb) cb();
    };
    im.src = blk.orig_data_url;
  }

  function bakeImgForExport(blk) {
    const op = blk.opacity != null ? blk.opacity : 100;
    const sat = blk.saturate != null ? blk.saturate : 100;
    const br = blk.brightness != null ? blk.brightness : 100;
    const ct = blk.contrast != null ? blk.contrast : 100;
    const rot = blk.rotate || 0;
    if (op === 100 && sat === 100 && br === 100 && ct === 100 && rot === 0 && !blk.flip_x && !blk.flip_y && !blk.border_px && !blk.radius_px) {
      return Promise.resolve(blk);
    }
    return new Promise(resolve => {
      const im = new Image();
      im.onload = () => {
        const rad = (rot * Math.PI) / 180;
        const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
        const w = im.naturalWidth || 300, h = im.naturalHeight || 200;
        const cw = Math.max(1, Math.round(w * cos + h * sin));
        const ch = Math.max(1, Math.round(w * sin + h * cos));
        const cv = document.createElement('canvas');
        cv.width = cw;
        cv.height = ch;
        const ctx = cv.getContext('2d');
        // 1) imagem com filtros, cantos e borda (escala: px da tela -> px da imagem)
        const src = document.createElement('canvas');
        src.width = w;
        src.height = h;
        const sx = src.getContext('2d');
        const kk = w / Math.max(60, 6 * (blk.width_pct || 60));
        const rr = (blk.radius_px || 0) * kk;
        const rpath = (x, y, ww, hh, rad2) => { sx.beginPath(); if (rad2 > 0 && sx.roundRect) sx.roundRect(x, y, ww, hh, rad2); else sx.rect(x, y, ww, hh); };
        if (rr > 0) { rpath(0, 0, w, h, rr); sx.clip(); }
        sx.filter = `brightness(${br}%) contrast(${ct}%) saturate(${sat}%)`;
        sx.drawImage(im, 0, 0, w, h);
        sx.filter = 'none';
        if (blk.border_px) {
          const lw = Math.max(1, blk.border_px * kk);
          const stl = blk.border_style || 'solid';
          sx.strokeStyle = blk.border_color || '#000000';
          if (stl === 'dashed') sx.setLineDash([lw * 3, lw * 2]);
          else if (stl === 'dotted') sx.setLineDash([lw, lw * 1.5]);
          if (stl === 'double') {
            const t = Math.max(1, lw / 3);
            sx.lineWidth = t;
            rpath(t / 2, t / 2, w - t, h - t, Math.max(0, rr - t / 2)); sx.stroke();
            rpath(lw - t / 2, lw - t / 2, w - 2 * lw + t, h - 2 * lw + t, Math.max(0, rr - lw)); sx.stroke();
          } else {
            sx.lineWidth = lw;
            rpath(lw / 2, lw / 2, w - lw, h - lw, Math.max(0, rr - lw / 2)); sx.stroke();
          }
        }
        // 2) rotação, espelho e opacidade
        ctx.globalAlpha = op / 100;
        ctx.translate(cw / 2, ch / 2);
        ctx.rotate(rad);
        ctx.scale(blk.flip_x ? -1 : 1, blk.flip_y ? -1 : 1);
        ctx.drawImage(src, -w / 2, -h / 2, w, h);
        resolve({ ...blk, data_url: cv.toDataURL('image/png') });
      };
      im.onerror = () => resolve(blk);
      im.src = blk.data_url;
    });
  }

  async function prepareDocForExport() {
    const model = buildDocModel();
    model.blocks = await Promise.all(model.blocks.map(b => (b && b.type === 'image') ? bakeImgForExport(b) : b));
    return model;
  }

  // fmt: 'docx' | 'btdoc' (sem fmt: o formato do arquivo aberto); saveAs: pergunta onde salvar
  window.docSaveDocx = async function (toDisk, silent, fmt, saveAs) {
    try {
      const isBt = /\.btdoc$/i.test(docState.name || '');
      if (!fmt) {
        fmt = isBt ? 'btdoc' : (/\.(txt|md|srt|csv|rst|ya?ml)$/i.test(docState.name || '') ? 'text' : 'docx');
        if (fmt === 'docx' && docHasCovers() && !silent && toDisk && !docState.coverAskedDocx) {
          if (confirm('Este documento tem capa/contracapa, que não cabe no .docx.\n\nSalvar como projeto .btdoc (texto + capa + notas)? O .docx fica dentro dele e pode ser extraído com qualquer programa de zip.\n\nOK = salvar .btdoc ao lado    Cancelar = salvar só o .docx, sem a capa')) {
            fmt = 'btdoc';
            if (docState.diskPath) docState.diskPath = docState.diskPath.replace(/\.docx$/i, '') + '.btdoc';
          } else docState.coverAskedDocx = true;
        }
      }
      const ext = fmt === 'btdoc' ? '.btdoc' : (fmt === 'text' ? ((docState.name.match(/\.[^.]+$/) || ['.txt'])[0].toLowerCase()) : '.docx');
      let path = docState.diskPath;
      if (path && !path.toLowerCase().endsWith(ext)) path = toDisk && fmt === 'btdoc' && !saveAs ? path.replace(/\.[^.\\/]+$/, '') + ext : '';
      if (saveAs) path = '';
      if (toDisk && !path) {
        if (silent) return;
        const pRes = await fetch('/api/doc/pick-file', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'save', ext: fmt })
        }).then(r => r.json());
        if (!pRes.ok || !pRes.path) return;
        path = pRes.path;
      }
      const docPayload = await prepareDocForExport();
      const stem = (docState.name || 'documento').replace(/\.(docx|btdoc|txt|md|srt|csv|rst|ya?ml)$/i, '');
      const body = { doc: docPayload, notes: docState.notes, path, name: stem + ext, to_disk: !!toDisk, format: fmt, encoding: docState.encoding || 'utf-8' };
      if (fmt === 'btdoc') {
        body.covers = docCoversPayload();
        body.title = stem;
        body.editor = { page_size: docState.pageSize, theme: docState.theme };
      }
      const r = await fetch('/api/doc/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (toDisk) {
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.message || 'Erro ao salvar');
        docState.diskPath = d.path;
        docState.name = d.path.split(/[\\/]/).pop();
        docState.dirty = false;
        docState.dirtyActions = 0;
        syncToolbarFromState();
        if (!silent && window.setStatus) setStatus(fmt === 'btdoc' ? `Salvo: ${docState.diskPath} (projeto com texto, capa e notas)` : `Salvo: ${docState.diskPath} (+ .studio.json anexo)`);
        return;
      }
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.message || ('HTTP ' + r.status));
      }
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = stem + ext;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch (e) { alert('Não deu para salvar: ' + e.message); }
  };


  function parseMdInlineRuns(text) {
    const runs = [];
    const re = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|_[^_]+_|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) runs.push({ text: text.slice(last, m.index) });
      const tok = m[0];
      if (tok.startsWith('**') || tok.startsWith('__')) {
        runs.push({ text: tok.slice(2, -2), bold: true });
      } else if (tok.startsWith('~~')) {
        runs.push({ text: tok.slice(2, -2), strike: true });
      } else if (tok.startsWith('*') || tok.startsWith('_')) {
        runs.push({ text: tok.slice(1, -1), italic: true });
      } else if (tok.startsWith('`')) {
        runs.push({ text: tok.slice(1, -1) });
      } else if (tok.startsWith('[')) {
        const lm = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        runs.push({ text: lm ? lm[1] : tok, underline: true });
      }
      last = m.index + tok.length;
    }
    if (last < text.length) runs.push({ text: text.slice(last) });
    return runs.length ? runs : [{ text: '' }];
  }

  function parseMarkdownToBlocks(mdText) {
    const lines = String(mdText || '').replace(/\r/g, '').split('\n');
    const blocks = [];
    let i = 0;
    let inCode = false;
    let codeBuf = [];

    while (i < lines.length) {
      const ln = lines[i];
      if (/^```/.test(ln.trim())) {
        if (!inCode) { inCode = true; codeBuf = []; }
        else {
          inCode = false;
          codeBuf.forEach(cl => blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: cl }] }));
          codeBuf = [];
        }
        i++; continue;
      }
      if (inCode) { codeBuf.push(ln); i++; continue; }

      if (!ln.trim()) { i++; continue; }

      // Tabela Markdown (| col1 | col2 |)
      if (ln.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = rowStr => rowStr.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
        const tRows = [parseRow(ln)];
        i += 2;
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          tRows.push(parseRow(lines[i]));
          i++;
        }
        const ncols = Math.max(1, ...tRows.map(r => r.length));
        tRows.forEach(r => { while (r.length < ncols) r.push(''); });
        blocks.push({ type: 'table', header_row: true, rows: tRows });
        continue;
      }

      const hm = ln.match(/^(#{1,3})\s+(.+)$/);
      if (hm) {
        blocks.push({ type: 'heading', level: hm[1].length, align: 'left', text: hm[2].replace(/\*\*/g, '').trim() });
        i++; continue;
      }

      if (/^(\*\s*\*\s*\*|---|___)\s*$/.test(ln.trim())) {
        blocks.push({ type: 'paragraph', align: 'center', runs: [{ text: '───────────────' }] });
        i++; continue;
      }

      if (ln.trim().startsWith('>')) {
        blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: ln.replace(/^\s*>\s?/, ''), italic: true }] });
        i++; continue;
      }

      const lm = ln.match(/^\s*[-*+]\s+(.+)$/);
      if (lm) {
        blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: '• ' }, ...parseMdInlineRuns(lm[1])] });
        i++; continue;
      }

      blocks.push({ type: 'paragraph', align: 'left', runs: parseMdInlineRuns(ln) });
      i++;
    }
    return blocks.length ? blocks : [{ type: 'paragraph', align: 'left', runs: [{ text: '' }] }];
  }

  window.docImportMd = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const blocks = parseMarkdownToBlocks(txt);
      docShowPdfPane(false);
      docState.pdfRefUrl = '';
      docState.diskPath = '';
      docState.name = file.name.replace(/\.(md|markdown)$/i, '') + '.docx';
      docState.notes = { universe_id: '', work_id: '', priority_refs: [], refs: [] };
      loadModelIntoPages({
        page_size: 'A4',
        page_orientation: 'portrait',
        font_family: 'Georgia',
        font_size: 12,
        header: { text: '', align: 'center' },
        footer: { text: '', align: 'center', show_page_num: true },
        blocks,
        footnotes: [],
      });
      if (window.setStatus) setStatus(`Markdown aberto: ${file.name} (${blocks.length} bloco(s)).`);
    } catch (e) {
      alert('Erro ao abrir .MD: ' + e.message);
    }
    input.value = '';
  };


  // ---- SRT (legenda): abrir/editar/salvar preservando numeração e
  // timestamps; validar ao salvar sem destruir o arquivo ----
  function srtTextFromDoc() {
    const model = buildDocModel();
    const parts = [];
    (model.blocks || []).forEach(b => {
      if (b.type === 'paragraph') {
        const txt = (b.runs || []).map(r => r.text || '').join('');
        if (txt.trim()) parts.push(txt.trim());
      } else if (b.type === 'heading' && (b.text || '').trim()) {
        parts.push(String(b.text).trim());
      }
    });
    return parts.join('\n\n') + '\n';
  }
  window.docOpenSrtText = function (srt, name) {
    if (!window.BtSrt) { alert('Módulo SRT não carregado.'); return false; }
    const parsed = window.BtSrt.parseSrt(srt);
    if (parsed.errors.length) {
      alert('SRT com erro de sintaxe (nada foi aberto):\n' +
        parsed.errors.map(e => (e.line ? 'Linha ' + e.line + ': ' : '') + e.message).join('\n'));
      return false;
    }
    const blocks = parsed.cues.map(c => ({
      type: 'paragraph', align: 'left',
      runs: [{ text: (c.index != null ? c.index : '') + '\n' +
        c.startRaw + ' --> ' + c.endRaw + '\n' + c.text }],
    }));
    docShowPdfPane(false);
    docState.pdfRefUrl = '';
    docState.diskPath = '';
    docState.name = (name || 'legendas.srt').replace(/\.srt$/i, '') + '.docx';
    docState.srtName = name || 'legendas.srt';
    docState.notes = { universe_id: '', work_id: '', priority_refs: [], refs: [] };
    loadModelIntoPages({
      page_size: 'A4', page_orientation: 'portrait',
      font_family: 'Georgia', font_size: 12,
      header: { text: '', align: 'center' },
      footer: { text: '', align: 'center', show_page_num: true },
      blocks, footnotes: [],
    });
    if (window.setStatus) setStatus(
      `SRT aberto para revisão: ${docState.srtName} (${blocks.length} legenda(s)). ` +
      'Edite o texto sem mexer na numeração/timestamps e use Salvar como SRT.');
    return true;
  };
  window.docImportSrt = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      window.docOpenSrtText(await file.text(), file.name);
    } catch (e) { alert('Erro ao abrir .SRT: ' + e.message); }
    input.value = '';
  };
  window.docSaveAsSrt = function () {
    if (!window.BtSrt) { alert('Módulo SRT não carregado.'); return; }
    const text = srtTextFromDoc();
    const v = window.BtSrt.validateSrt(text);
    if (!v.ok) {
      alert('SRT não salvo — erro de sintaxe (o arquivo original não foi tocado):\n' +
        v.errors.map(e => (e.line ? 'Linha ' + e.line + ': ' : '') + e.message).join('\n'));
      return;
    }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = docState.srtName ||
      (docState.name || 'legendas').replace(/\.(docx|btdoc|md)$/i, '') + '.srt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (window.setStatus) setStatus(`📝 SRT salvo: ${a.download} (${v.cues.length} legenda(s)).`);
  };

  window.docExportMd = async function () {
    try {
      const docPayload = await prepareDocForExport();
      const out = [];
      (docPayload.blocks || []).forEach(b => {
        if (b.type === 'heading') {
          const hashes = '#'.repeat(Math.max(1, Math.min(3, Number(b.level) || 1)));
          out.push(`${hashes} ${b.text || ''}`, '');
        } else if (b.type === 'table') {
          const rows = b.rows || [];
          if (!rows.length) return;
          const esc = s => String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
          out.push('| ' + rows[0].map(esc).join(' | ') + ' |');
          out.push('| ' + rows[0].map(() => '---').join(' | ') + ' |');
          rows.slice(1).forEach(r => out.push('| ' + r.map(esc).join(' | ') + ' |'));
          out.push('');
        } else if (b.type === 'pagebreak' || b.type === 'sectionbreak') {
          out.push('---', '');
        } else if (b.type === 'paragraph') {
          const txt = (b.runs || []).map(r => {
            let t = r.text || '';
            if (r.bold) t = `**${t}**`;
            if (r.italic) t = `*${t}*`;
            if (r.strike) t = `~~${t}~~`;
            return t;
          }).join('');
          out.push(txt, '');
        }
      });
      const blob = new Blob([out.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (docState.name || 'documento').replace(/\.(docx|md)$/i, '') + '.md';
      a.click();
    } catch (e) { alert('Erro ao exportar .MD: ' + e.message); }
  };

  window.docImportPdf = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (docState.pdfRefUrl) URL.revokeObjectURL(docState.pdfRefUrl);
    docState.pdfRefUrl = URL.createObjectURL(file);
    if (window.showLoading) showLoading('Lendo arquivo .PDF...', 20, file.name);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (window.showLoading) showLoading('Extraindo páginas e reconstruindo texto contínuo...', 55, file.name);
        const d = await fetch('/api/doc/import-pdf', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name, data: reader.result })
        }).then(r => r.json());
        if (!d.ok) throw new Error(d.message);
        if (window.showLoading) showLoading(`Renderizando ${d.doc.page_count || ''} páginas e visor lado a lado...`, 88, file.name);
        await new Promise(r => setTimeout(r, 20));
        docState.diskPath = '';
        docState.name = file.name.replace(/\.pdf$/i, '') + '.docx';
        docState.notes = { universe_id: '', work_id: '', priority_refs: [], refs: [] };
        loadModelIntoPages(d.doc);
        docShowPdfPane(true, 1);
        if (window.setStatus) setStatus(`PDF importado (${d.doc.page_count || docState.pages.length} páginas). Confira lado a lado!`);
      } catch (e) { alert('Erro ao importar PDF: ' + e.message); }
      finally { if (window.hideLoading) hideLoading(); }
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  function docShowPdfPane(show, pageNum) {
    const ws = $('doc-workspace');
    const pane = $('doc-pdf-pane');
    const frame = $('doc-pdf-frame');
    if ($('doc-btn-pdfref')) $('doc-btn-pdfref').style.display = docState.pdfRefUrl ? '' : 'none';
    if ($('doc-btn-aireflow')) $('doc-btn-aireflow').style.display = docState.pdfRefUrl ? '' : 'none';
    if (!ws || !pane || !frame) return;
    pane.style.display = show ? 'flex' : 'none';
    ws.classList.toggle('with-pdf', !!show);
    if (show && docState.pdfRefUrl) {
      const pg = pageNum || docState.lastSyncedPage || 1;
      docState.lastSyncedPage = pg;
      frame.src = docState.pdfRefUrl + '#page=' + pg;
      if ($('doc-pdf-pg-lbl')) $('doc-pdf-pg-lbl').textContent = 'p.' + pg;
    }
  }

  window.docTogglePdfPane = function () {
    const pane = $('doc-pdf-pane');
    if (!pane) return;
    docShowPdfPane(pane.style.display === 'none');
  };

  window.docAiReflowPage = async function () {
    const pg = docState.pages[docState.activePage];
    if (!pg) return;
    const rawText = (pg.blocks || []).map(b => b.type === 'heading' ? b.text : (b.runs || []).map(r => r.text).join('')).join('\n');
    if (window.setStatus) setStatus('Refluindo página ativa com IA...');
    try {
      const d = await fetch('/api/doc/pdf-ai-clean', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText })
      }).then(r => r.json());
      if (!d.ok) { alert(d.message || 'IA indisponível.'); return; }
      const paras = (d.text || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
      if (paras.length) {
        pg.blocks = paras.map(t => ({ type: 'paragraph', align: 'left', runs: [{ text: t }] }));
        renderDocPages();
        if (window.setStatus) setStatus('Página refluída com IA (' + (d.provider || '') + ').');
      }
    } catch (e) { alert('Erro ao usar IA: ' + e.message); }
  };

  function docSetImageWrap(pIdx, bIdx, mode) {
    const pg = docState.pages[pIdx];
    const blk = pg && pg.blocks[bIdx];
    if (!blk || blk.type !== 'image') return;
    pushUndo();
    blk.wrap = mode;
    if (mode === 'fill') blk.width_pct = 100;
    else if ((mode === 'square-left' || mode === 'square-right' || mode === 'tight') && (blk.width_pct || 60) > 65) blk.width_pct = 40;
    markDirty();
    renderDocPages();
  }

  function docMoveBlock(pIdx, bIdx, delta) {
    const pg = docState.pages[pIdx];
    if (!pg || !pg.blocks) return;
    const ni = bIdx + delta;
    if (ni < 0 || ni >= pg.blocks.length) return;
    pushUndo();
    const [item] = pg.blocks.splice(bIdx, 1);
    pg.blocks.splice(ni, 0, item);
    docState.activePage = pIdx;
    docState.activeBlock = ni;
    markDirty();
    renderDocPages();
  }

  function showTocCtx(e, pIdx, bIdx, kind) {
    const menu = $('doc-toc-ctx');
    if (!menu) return;
    docState.tocCtxTarget = { pIdx, bIdx, kind };
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.visibility = 'hidden';
    menu.style.display = 'flex';
    const r = menu.getBoundingClientRect();
    const pad = 8;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = (e.clientX + r.width + pad > vw && e.clientX - r.width >= pad) ? (e.clientX - r.width) : e.clientX;
    let top = (e.clientY + r.height + pad > vh && e.clientY - r.height >= pad) ? (e.clientY - r.height) : e.clientY;
    left = Math.max(pad, Math.min(vw - r.width - pad, left));
    top = Math.max(pad, Math.min(vh - r.height - pad, top));
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
    menu.style.visibility = 'visible';
  }

  window.docUpdateToc = function (mode) {
    const menu = $('doc-toc-ctx');
    if (menu) menu.style.display = 'none';
    const tgt = docState.tocCtxTarget;
    if (!tgt) return;
    pushUndo();
    const headings = [];
    docState.pages.forEach((p, pi) => {
      (p.blocks || []).forEach(b => {
        if (b.type === 'heading') {
          let anchor = (b.bookmarks || []).find(n => /^_Toc/.test(n)) || (b.bookmarks || [])[0];
          if (!anchor) { anchor = '_Toc' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1e4); b.bookmarks = [anchor].concat(b.bookmarks || []); }
          headings.push({ text: (b.text || '(Sem título)').trim(), level: b.level || 1, page: pi + 1, anchor });
        }
      });
    });

    if (tgt.kind === 'toc') {
      // Bloco TOC dinâmico já recalcula ao renderizar
      markDirty();
      renderDocPages();
      if (window.setStatus) setStatus(mode === 'pages' ? 'Números de página do sumário atualizados.' : 'Sumário completo atualizado.');
      return;
    }

    const pg = docState.pages[tgt.pIdx];
    if (!pg) return;
    if (mode === 'pages') {
      const pageMap = new Map();
      headings.forEach(h => pageMap.set(h.text.toLowerCase(), h.page));
      pg.blocks.forEach(b => {
        if (!b.toc_level) return;
        const txt = (b.runs || []).map(r => r.text || '').join('');
        if (!txt.includes('\t')) return;
        const title = txt.split(/\t+/)[0].trim();
        const foundPg = pageMap.get(title.toLowerCase());
        if (foundPg) b.runs = [{ ...((b.runs && b.runs[0]) || {}), text: `${title}\t${foundPg}` }];
      });
    } else {
      // Atualiza o índice inteiro substituindo o bloco contínuo de entradas toc_level
      let start = tgt.bIdx;
      let end = tgt.bIdx;
      while (start > 0 && pg.blocks[start - 1].toc_level) start--;
      while (end + 1 < pg.blocks.length && pg.blocks[end + 1].toc_level) end++;
      const rebuilt = headings.map(h => ({
        type: 'paragraph',
        align: 'left',
        toc_level: h.level,
        link_anchor: h.anchor,
        runs: [{ text: `${h.text}\t${h.page}` }]
      }));
      if (rebuilt.length) pg.blocks.splice(start, end - start + 1, ...rebuilt);
    }
    markDirty();
    renderDocPages();
    if (window.setStatus) setStatus(mode === 'pages' ? 'Números de página do sumário atualizados.' : 'Índice completo do sumário atualizado.');
  };

  window.docUndo = function () {
    if (!docState.undoStack.length) return;
    docState.redoStack.push(snapshotDoc());
    const prev = docState.undoStack.pop();
    restoreSnap(prev);
    if (window.setStatus) setStatus('Desfeito.');
  };

  window.docRedo = function () {
    if (!docState.redoStack.length) return;
    docState.undoStack.push(snapshotDoc());
    const nxt = docState.redoStack.pop();
    restoreSnap(nxt);
    if (window.setStatus) setStatus('Refeito.');
  };

  window.docOpenAutosaveCfg = function () {
    const ov = $('doc-autosave-overlay');
    if (!ov) return;
    if ($('doc-as-enabled')) $('doc-as-enabled').checked = !!docState.autosave.enabled;
    if ($('doc-as-mode')) $('doc-as-mode').value = docState.autosave.mode || 'time';
    if ($('doc-as-secs')) $('doc-as-secs').value = docState.autosave.seconds || 45;
    if ($('doc-as-acts')) $('doc-as-acts').value = docState.autosave.actions || 12;
    ov.style.display = 'flex';
  };

  let _autosaveTimer = null;
  function restartAutosaveTimer() {
    clearInterval(_autosaveTimer);
    if (docState.autosave.enabled && (docState.autosave.mode === 'time' || docState.autosave.mode === 'both')) {
      const ms = Math.max(5, Number(docState.autosave.seconds) || 45) * 1000;
      _autosaveTimer = setInterval(runSilentAutosave, ms);
    }
  }

  window.docSaveAutosaveCfg = function () {
    docState.autosave = {
      enabled: !!$('doc-as-enabled')?.checked,
      mode: $('doc-as-mode')?.value || 'time',
      seconds: Math.max(5, parseInt($('doc-as-secs')?.value, 10) || 45),
      actions: Math.max(1, parseInt($('doc-as-acts')?.value, 10) || 12)
    };
    try { localStorage.setItem('biazzitech.doc.autosave', JSON.stringify(docState.autosave)); } catch (e) { /* ignore */ }
    updateAutosaveLbl();
    restartAutosaveTimer();
    const ov = $('doc-autosave-overlay');
    if (ov) ov.style.display = 'none';
  };

  window.docInsertEmDash = function () {
    const host = $('doc-pages');
    const sheets = host ? host.querySelectorAll('.doc-sheet') : [];
    const curSheet = sheets[docState.activePage];
    const editables = curSheet ? curSheet.querySelectorAll('.doc-block[contenteditable="true"]') : [];
    const activeEl = document.activeElement && document.activeElement.classList?.contains('doc-block')
      ? document.activeElement
      : (editables[docState.activeBlock] || editables[0]);
    if (!activeEl) return;
    pushUndo();
    activeEl.focus();
    const sel = window.getSelection();
    const insertStr = '— ';
    if (sel && sel.rangeCount && activeEl.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const tn = document.createTextNode(insertStr);
      range.insertNode(tn);
      range.setStartAfter(tn);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      activeEl.textContent = insertStr + (activeEl.textContent || '');
    }
    activeEl.dispatchEvent(new Event('input', { bubbles: true }));
  };

  window.docInitOnce = function () {
    if (docState.inited) return;
    docState.inited = true;
    loadAutosaveCfg();
    restartAutosaveTimer();
    docInitFontControls();
    syncToolbarFromState();
    renderDocPages();
    document.addEventListener('click', () => {
      const menu = $('doc-toc-ctx');
      if (menu) menu.style.display = 'none';
    });
    document.addEventListener('keydown', e => {
      const editorsView = $('view-editors');
      const pane = $('ed-pane-doc');
      if (!editorsView || !editorsView.classList.contains('active') || !pane || pane.style.display === 'none' || pane.offsetParent === null) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        window.docPaste('plain');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'h')) {
        e.preventDefault();
        window.docOpenFindReplace(e.key.toLowerCase() === 'h');
        return;
      }
      if (e.altKey && (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        window.docInsertEmDash();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        window.docUndo();
        return;
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        window.docRedo();
        return;
      }
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'c') {
        e.preventDefault();
        window.docToggleFormatPainter();
      } else if ((e.ctrlKey || e.metaKey) && e.altKey && k === 'v') {
        e.preventDefault();
        window.docOpenPasteSpecialModal();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'c') {
        e.preventDefault();
        window.docCopy();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'x') {
        e.preventDefault();
        window.docCut();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'a') {
        e.preventDefault();
        window.docSelectAll();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'b') {
        e.preventDefault();
        window.docToggleFormat('bold');
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'i') {
        e.preventDefault();
        window.docToggleFormat('italic');
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'u') {
        e.preventDefault();
        window.docToggleFormat('underline');
      }
    });
    const pagesEl = $('doc-pages');
    if (pagesEl) {
      pagesEl.addEventListener('paste', e => {
        const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
        const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
        const hasText = !!(e.clipboardData && e.clipboardData.getData('text/plain'));
        const shared = window.btSharedClipboard;
        if (imgItem) {
          e.preventDefault();
          const file = imgItem.getAsFile();
          if (file) {
            const r = new FileReader();
            r.onload = () => {
              pushUndo();
              const pg = docState.pages[docState.activePage] || docState.pages[0];
              if (pg) {
                pg.blocks.splice((docState.activeBlock || 0) + 1, 0, { type: 'image', data_url: r.result, width_pct: 55, wrap: 'top-bottom' });
                docState.activeBlock = (docState.activeBlock || 0) + 1;
                markDirty();
                renderDocPages();
              }
            };
            r.readAsDataURL(file);
          }
        } else if (!hasText && shared && shared.kind === 'image' && shared.dataUrl) {
          e.preventDefault();
          pushUndo();
          const pg = docState.pages[docState.activePage] || docState.pages[0];
          if (pg) {
            pg.blocks.splice((docState.activeBlock || 0) + 1, 0, { type: 'image', data_url: shared.dataUrl, width_pct: 55, wrap: 'top-bottom' });
            docState.activeBlock = (docState.activeBlock || 0) + 1;
            markDirty();
            renderDocPages();
            if (window.setStatus) setStatus('Imagem colada no documento.');
          }
        }
      });
      pagesEl.addEventListener('scroll', () => {
        if (!docState.pdfRefUrl || !$('doc-pdf-sync')?.checked) return;
        const pane = $('doc-pdf-pane');
        if (!pane || pane.style.display === 'none') return;
        const sheets = pagesEl.querySelectorAll('.doc-sheet');
        const top = pagesEl.scrollTop + 80;
        let curPg = 1;
        sheets.forEach((sh, i) => { if (sh.offsetTop <= top) curPg = i + 1; });
        if (curPg !== docState.lastSyncedPage) {
          docState.lastSyncedPage = curPg;
          $('doc-pdf-frame').src = docState.pdfRefUrl + '#page=' + curPg;
          if ($('doc-pdf-pg-lbl')) $('doc-pdf-pg-lbl').textContent = 'p.' + curPg;
        }
      });
    }
  };

  const _findState = { matches: [], idx: -1 };

  function collectFindMatches() {
    const q = $('doc-find-input')?.value || '';
    const matchCase = !!$('doc-find-case')?.checked;
    _findState.matches = [];
    if (!q) {
      if ($('doc-find-count')) $('doc-find-count').textContent = '0/0';
      return;
    }
    const needle = matchCase ? q : q.toLowerCase();
    docState.pages.forEach((pg, pIdx) => {
      (pg.blocks || []).forEach((blk, bIdx) => {
        if (blk.type === 'heading' || blk.type === 'paragraph') {
          const txt = getBlkText(blk);
          const hay = matchCase ? txt : txt.toLowerCase();
          let pos = 0;
          while ((pos = hay.indexOf(needle, pos)) !== -1) {
            _findState.matches.push({ pIdx, bIdx, start: pos, len: q.length });
            pos += Math.max(1, q.length);
          }
        } else if (blk.type === 'table' && Array.isArray(blk.rows)) {
          blk.rows.forEach((row, rIdx) => {
            (row || []).forEach((cell, cIdx) => {
              const txt = cell == null ? '' : String(cell);
              const hay = matchCase ? txt : txt.toLowerCase();
              let pos = 0;
              while ((pos = hay.indexOf(needle, pos)) !== -1) {
                _findState.matches.push({ pIdx, bIdx, rIdx, cIdx, start: pos, len: q.length });
                pos += Math.max(1, q.length);
              }
            });
          });
        }
      });
    });
    if (_findState.matches.length === 0) _findState.idx = -1;
    else if (_findState.idx < 0 || _findState.idx >= _findState.matches.length) _findState.idx = 0;
    if ($('doc-find-count')) {
      $('doc-find-count').textContent = _findState.matches.length ? `${_findState.idx + 1}/${_findState.matches.length}` : '0/0';
    }
  }

  function clearFindHighlights() {
    const host = $('doc-pages');
    if (!host) return;
    host.querySelectorAll('.doc-find-hit').forEach(el => el.classList.remove('doc-find-hit'));
    host.querySelectorAll('mark.doc-find-mark').forEach(mk => {
      const parent = mk.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(mk.textContent || ''), mk);
        parent.normalize();
      }
    });
  }

  function focusFindMatch() {
    clearFindHighlights();
    const m = _findState.matches[_findState.idx];
    if (!m) return;
    docState.activePage = m.pIdx;
    docState.activeBlock = m.bIdx;
    const host = $('doc-pages');
    const sheet = host?.querySelectorAll('.doc-sheet')[m.pIdx];
    const el = sheet?.querySelector(`.doc-block[data-page="${m.pIdx}"][data-block="${m.bIdx}"]`);
    if (el) {
      el.classList.add('doc-find-hit');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const tn = el.firstChild;
      if (tn && tn.nodeType === 3 && !el.contains(document.activeElement)) {
        try {
          const s = Math.min(m.start, tn.nodeValue.length);
          const e = Math.min(m.start + m.len, tn.nodeValue.length);
          if (e > s) {
            const before = tn.nodeValue.slice(0, s);
            const mid = tn.nodeValue.slice(s, e);
            const after = tn.nodeValue.slice(e);
            const mk = document.createElement('mark');
            mk.className = 'doc-find-mark';
            mk.textContent = mid;
            const frag = document.createDocumentFragment();
            if (before) frag.appendChild(document.createTextNode(before));
            frag.appendChild(mk);
            if (after) frag.appendChild(document.createTextNode(after));
            el.replaceChild(frag, tn);
          }
        } catch (err) { /* ignore */ }
      }
    }
    if ($('doc-find-count')) $('doc-find-count').textContent = `${_findState.idx + 1}/${_findState.matches.length}`;
  }

  window.docOpenFindReplace = function (focusReplace) {
    const bar = $('doc-find-bar');
    if (!bar) return;
    bar.style.display = 'flex';
    const inp = focusReplace ? $('doc-replace-input') : $('doc-find-input');
    if (inp) { inp.focus(); inp.select(); }
    window.docFindRefresh();
  };

  window.docCloseFindReplace = function () {
    clearFindHighlights();
    const bar = $('doc-find-bar');
    if (bar) bar.style.display = 'none';
  };

  window.docFindRefresh = function () {
    collectFindMatches();
    if (_findState.matches.length) focusFindMatch();
  };

  window.docFindStep = function (dir) {
    if (!_findState.matches.length) collectFindMatches();
    if (!_findState.matches.length) return;
    const n = _findState.matches.length;
    _findState.idx = (_findState.idx + dir + n) % n;
    focusFindMatch();
  };

  window.docReplaceOne = function () {
    if (!_findState.matches.length) collectFindMatches();
    const m = _findState.matches[_findState.idx];
    if (!m) return;
    const rep = $('doc-replace-input')?.value ?? '';
    const pg = docState.pages[m.pIdx];
    const blk = pg?.blocks[m.bIdx];
    if (!blk) return;
    pushUndo();
    if (m.rIdx != null) {
      const txt = String(blk.rows[m.rIdx][m.cIdx] ?? '');
      blk.rows[m.rIdx][m.cIdx] = txt.slice(0, m.start) + rep + txt.slice(m.start + m.len);
    } else {
      const txt = getBlkText(blk);
      setBlkText(blk, txt.slice(0, m.start) + rep + txt.slice(m.start + m.len));
    }
    markDirty();
    rerenderPage(m.pIdx);
    collectFindMatches();
    if (_findState.matches.length) focusFindMatch();
  };

  window.docReplaceAll = function () {
    const q = $('doc-find-input')?.value || '';
    if (!q) return;
    const rep = $('doc-replace-input')?.value ?? '';
    const matchCase = !!$('doc-find-case')?.checked;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, matchCase ? 'g' : 'gi');
    let count = 0;
    pushUndo();
    docState.pages.forEach(pg => {
      (pg.blocks || []).forEach(blk => {
        if (blk.type === 'heading' || blk.type === 'paragraph') {
          const txt = getBlkText(blk);
          const next = txt.replace(rx, () => { count++; return rep; });
          if (next !== txt) setBlkText(blk, next);
        } else if (blk.type === 'table' && Array.isArray(blk.rows)) {
          blk.rows.forEach((row, rIdx) => {
            (row || []).forEach((cell, cIdx) => {
              const txt = cell == null ? '' : String(cell);
              const next = txt.replace(rx, () => { count++; return rep; });
              if (next !== txt) blk.rows[rIdx][cIdx] = next;
            });
          });
        }
      });
    });
    markDirty();
    renderDocPages();
    collectFindMatches();
    if (window.setStatus) setStatus(`${count} ocorrência(s) substituída(s).`);
  };

  let _docClip = null;

  function activeBlockEl() {
    const host = $('doc-pages');
    const sheet = host?.querySelectorAll('.doc-sheet')[docState.activePage];
    return sheet?.querySelector(`.doc-block[data-page="${docState.activePage}"][data-block="${docState.activeBlock}"]`) || null;
  }

  function extractBlockStyle(blk) {
    if (!blk) return {};
    const r0 = (blk.runs && blk.runs[0]) || {};
    return {
      align: blk.align || 'left',
      line_height: blk.line_height || null,
      indent: blk.indent || 0,
      list_type: blk.list_type || '',
      bold: !!r0.bold,
      italic: !!r0.italic,
      underline: !!r0.underline,
      color: r0.color || '',
      highlight: r0.highlight || '',
    };
  }

  function applyStyleToBlock(blk, st) {
    if (!blk || !st) return;
    blk.align = st.align || 'left';
    if (st.line_height) blk.line_height = st.line_height;
    else delete blk.line_height;
    if (st.indent) blk.indent = st.indent;
    else delete blk.indent;
    if (st.list_type) blk.list_type = st.list_type;
    else delete blk.list_type;
    if (blk.type === 'paragraph') {
      if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
      blk.runs.forEach(r => {
        r.bold = !!st.bold;
        r.italic = !!st.italic;
        r.underline = !!st.underline;
        if (st.color) r.color = st.color; else delete r.color;
        if (st.highlight) r.highlight = st.highlight; else delete r.highlight;
      });
    }
  }

  function docApplyCopiedFormat(blk) {
    const st = docState.copiedFormat;
    docState.copiedFormat = null;
    if ($('doc-btn-fmt-paint')) $('doc-btn-fmt-paint').classList.remove('on');
    if (!st || !blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) return;
    pushUndo();
    applyStyleToBlock(blk, st);
    markDirty();
    rerenderPage(docState.activePage);
    if (window.setStatus) setStatus('Formatação aplicada.');
  }

  window.docCopy = function () {
    const sel = window.getSelection();
    const selTxt = sel ? sel.toString() : '';
    const blk = curBlock();
    const txt = selTxt || (blk ? getBlkText(blk) : '');
    if (!txt && !(blk && blk.type === 'image')) return;
    if (blk && blk.type === 'image' && !selTxt) {
      _docClip = { kind: 'image', data_url: blk.data_url, width_pct: blk.width_pct || 55, wrap: blk.wrap || 'top-bottom' };
      window.btSharedClipboard = { kind: 'image', dataUrl: blk.data_url, ts: Date.now() };
      if (window.setStatus) setStatus('Imagem copiada.');
      return;
    }
    const style = extractBlockStyle(blk);
    _docClip = { kind: 'text', text: txt, style };
    window.btSharedClipboard = { kind: 'text', text: txt, style, ts: Date.now() };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).catch(() => {});
    }
    if (window.setStatus) setStatus('Copiado para a área de transferência.');
  };

  window.docCut = function () {
    window.docCopy();
    const sel = window.getSelection();
    const el = activeBlockEl();
    if (sel && sel.rangeCount && el && el.contains(sel.anchorNode) && !sel.isCollapsed) {
      pushUndo();
      sel.deleteFromDocument();
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const pg = docState.pages[docState.activePage];
    const blk = curBlock();
    if (!pg || !blk) return;
    pushUndo();
    if (blk.type === 'image') {
      pg.blocks.splice(docState.activeBlock, 1);
      if (!pg.blocks.length) pg.blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: '' }] });
      docState.activeBlock = Math.max(0, Math.min(docState.activeBlock, pg.blocks.length - 1));
    } else {
      setBlkText(blk, '');
    }
    markDirty();
    rerenderPage(docState.activePage);
  };

  function insertTextIntoActiveBlock(txt, styleToApply) {
    const pg = docState.pages[docState.activePage] || docState.pages[0];
    if (!pg) return;
    const lines = String(txt || '').replace(/\r\n/g, '\n').split('\n');
    const el = activeBlockEl();
    const sel = window.getSelection();
    if (lines.length === 1 && el && sel && sel.rangeCount && el.contains(sel.anchorNode)) {
      pushUndo();
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const tn = document.createTextNode(lines[0]);
      range.insertNode(tn);
      range.setStartAfter(tn);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (styleToApply) {
        const blk = curBlock();
        applyStyleToBlock(blk, styleToApply);
        rerenderPage(docState.activePage);
      }
      return;
    }
    pushUndo();
    let idx = docState.activeBlock || 0;
    const blk = pg.blocks[idx];
    if (lines.length === 1 && blk && (blk.type === 'paragraph' || blk.type === 'heading') && !getBlkText(blk)) {
      setBlkText(blk, lines[0]);
      if (styleToApply) applyStyleToBlock(blk, styleToApply);
    } else {
      lines.forEach((ln, k) => {
        const nb = { type: 'paragraph', align: (styleToApply && styleToApply.align) || 'left', runs: [{ text: ln }] };
        if (styleToApply) applyStyleToBlock(nb, styleToApply);
        pg.blocks.splice(idx + 1 + k, 0, nb);
      });
      docState.activeBlock = idx + lines.length;
    }
    markDirty();
    rerenderPage(docState.activePage);
  }

  window.docPaste = async function (mode) {
    const m = mode || 'normal';
    const shared = window.btSharedClipboard;
    if (m !== 'plain' && shared && shared.kind === 'image' && shared.dataUrl) {
      pushUndo();
      const pg = docState.pages[docState.activePage] || docState.pages[0];
      if (pg) {
        pg.blocks.splice((docState.activeBlock || 0) + 1, 0, { type: 'image', data_url: shared.dataUrl, width_pct: 55, wrap: 'top-bottom' });
        docState.activeBlock = (docState.activeBlock || 0) + 1;
        markDirty();
        renderDocPages();
      }
      return;
    }
    let clipTxt = '';
    if (navigator.clipboard && navigator.clipboard.readText) {
      try { clipTxt = await navigator.clipboard.readText(); } catch (e) { /* ignore */ }
    }
    if (!clipTxt && _docClip && _docClip.kind === 'text') clipTxt = _docClip.text;
    if (!clipTxt && shared && shared.kind === 'text') clipTxt = shared.text;
    if (!clipTxt) {
      if (window.setStatus) setStatus('Área de transferência vazia.');
      return;
    }
    let st = null;
    if (m === 'normal' && _docClip && _docClip.kind === 'text' && _docClip.text === clipTxt) {
      st = _docClip.style;
    } else if (m === 'merge') {
      st = extractBlockStyle(curBlock());
    }
    insertTextIntoActiveBlock(clipTxt, st);
    if (window.setStatus) setStatus(m === 'plain' ? 'Colado somente texto.' : 'Colado no documento.');
  };

  window.docOpenPasteSpecialModal = function () {
    const ov = $('doc-paste-special-overlay');
    if (ov) ov.style.display = 'flex';
  };

  window.docConfirmPasteSpecial = function (mode) {
    const ov = $('doc-paste-special-overlay');
    if (ov) ov.style.display = 'none';
    window.docPaste(mode);
  };

  window.docToggleFormatPainter = function () {
    if (docState.copiedFormat) {
      docState.copiedFormat = null;
      if ($('doc-btn-fmt-paint')) $('doc-btn-fmt-paint').classList.remove('on');
      if (window.setStatus) setStatus('Pincel de formatação desativado.');
      return;
    }
    const blk = curBlock();
    if (!blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) return;
    docState.copiedFormat = extractBlockStyle(blk);
    if ($('doc-btn-fmt-paint')) $('doc-btn-fmt-paint').classList.add('on');
    if (window.setStatus) setStatus('Formatação copiada! Clique em outro parágrafo para aplicar.');
  };

  window.docClearFormatting = function () {
    const blk = curBlock();
    if (!blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) return;
    pushUndo();
    applyStyleToBlock(blk, { align: 'left', bold: false, italic: false, underline: false });
    markDirty();
    rerenderPage(docState.activePage);
    if (window.setStatus) setStatus('Formatação do parágrafo limpa.');
  };

  window.docSelectAll = function () {
    const el = activeBlockEl() || $('doc-pages');
    if (!el) return;
    const r = document.createRange();
    r.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  };

  function clearFloatingObjSelection(activeEl) {
    const host = $('doc-pages');
    if (!host) return;
    host.querySelectorAll('.doc-img-toolbar, .doc-tbl-toolbar').forEach(tb => tb.remove());
    host.querySelectorAll('.doc-block.active').forEach(b => {
      if (b !== activeEl) b.classList.remove('active');
    });
    if (activeEl) activeEl.classList.add('active');
  }

  function docSyncContextRibbons() {
    const blk = curBlock();
    const tblOps = $('doc-tbl-rib-ops');
    if (tblOps) tblOps.style.display = (blk && blk.type === 'table') ? 'inline-flex' : 'none';
  }

  window.docToggleSelectObjMode = function () {
    docState.selectObjMode = !docState.selectObjMode;
    $('doc-pages')?.classList.toggle('doc-select-obj-mode', !!docState.selectObjMode);
    $('doc-btn-pick-obj')?.classList.toggle('on', !!docState.selectObjMode);
    if (window.setStatus) {
      setStatus(docState.selectObjMode ? 'Modo Selecionar: clique em uma imagem (mesmo atrás do texto) ou tabela para editar.' : 'Modo Selecionar desativado.');
    }
  };

  window.docActiveTableOp = function (op) {
    const blk = curBlock();
    if (!blk || blk.type !== 'table') return;
    docTableOp(docState.activePage, docState.activeBlock, op);
  };
  // ===================== Menu de contexto (botão direito) no estilo do Word =====================
  // Recortar/Copiar/Opções de Colagem, Fonte..., Parágrafo..., Pesquisar (Web, Auxiliar de Código & Lore,
  // no documento), Sinônimos (IA), Ler em Voz Alta, Traduzir (IA), Link e Novo Comentário.
  const _ctx = { range: null, text: '', blockEl: null, pIdx: 0, bIdx: 0 };
  const CTX_ENGINES = {
    google: { label: 'Google', url: 'https://www.google.com/search?q=' },
    bing: { label: 'Bing', url: 'https://www.bing.com/search?q=' },
    duck: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
    brave: { label: 'Brave', url: 'https://search.brave.com/search?q=' },
  };
  function ctxEngine() {
    let k = 'google';
    try { k = localStorage.getItem('bt_doc_search_engine') || 'google'; } catch (e) { /* ok */ }
    return CTX_ENGINES[k] ? k : 'google';
  }
  function ctxEsc(v) { return String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function ctxAiOn() { return typeof window.btAiActive === 'function' ? !!window.btAiActive() : true; }
  function ctxShort(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
  function ctxUrl(t) {
    const s = String(t || '').trim();
    if (!s || /\s/.test(s)) return '';
    if (/^https?:\/\/\S+$/i.test(s)) return s;
    if (/^www\.\S+\.\S+$/i.test(s) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s)) return 'https://' + s;
    return '';
  }

  function ctxRestoreSel() {
    if (!_ctx.range) return false;
    const sel = window.getSelection();
    if (_ctx.blockEl && document.activeElement !== _ctx.blockEl) { try { _ctx.blockEl.focus({ preventScroll: true }); } catch (e) { /* ok */ } }
    sel.removeAllRanges();
    sel.addRange(_ctx.range);
    return true;
  }

  // troca o trecho selecionado por outro texto (Ctrl+Z desfaz)
  function ctxReplaceSelection(txt) {
    const el = _ctx.blockEl;
    if (!_ctx.range || !el || !el.isConnected || !el.contains(_ctx.range.commonAncestorContainer)) {
      alert('A seleção não está mais no documento. Selecione o trecho de novo.');
      return;
    }
    ctxRestoreSel();
    pushUndo();
    const r = _ctx.range;
    r.deleteContents();
    const tn = document.createTextNode(txt);
    r.insertNode(tn);
    r.setStartAfter(tn);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function ctxClose() {
    const m = $('doc-ctx');
    if (m) m.remove();
  }

  function ctxPlace(menu, x, y) {
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.visibility = 'hidden';
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    const pad = 8, vw = window.innerWidth, vh = window.innerHeight;
    let left = x + r.width + pad > vw ? Math.max(pad, x - r.width) : x;
    let top = y + r.height + pad > vh ? Math.max(pad, vh - r.height - pad) : y;
    menu.style.left = Math.round(Math.max(pad, Math.min(vw - r.width - pad, left))) + 'px';
    menu.style.top = Math.round(Math.max(pad, top)) + 'px';
    menu.style.visibility = 'visible';
  }

  // Submenu flutuante ao lado do item
  function ctxSub(item, build) {
    const old = document.querySelector('.doc-ctx-sub');
    if (old && old.dataset.owner === item.dataset.key) return;
    if (old) old.remove();
    const sub = document.createElement('div');
    sub.className = 'doc-ctx doc-ctx-sub';
    sub.dataset.owner = item.dataset.key;
    sub.addEventListener('mousedown', e => { if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') e.preventDefault(); });
    build(sub);
    const r = item.getBoundingClientRect();
    sub.style.visibility = 'hidden';
    document.body.appendChild(sub);
    const sr = sub.getBoundingClientRect();
    let left = r.right - 2;
    if (left + sr.width > window.innerWidth - 8) left = Math.max(8, r.left - sr.width + 2);
    let top = Math.min(r.top - 4, window.innerHeight - sr.height - 8);
    sub.style.left = Math.round(left) + 'px';
    sub.style.top = Math.round(Math.max(8, top)) + 'px';
    sub.style.visibility = 'visible';
    $('doc-ctx')?.appendChild(sub); // fecha junto com o menu
  }

  function ctxItem(parent, o) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'doc-ctx-item' + (o.sub ? ' has-sub' : '');
    b.dataset.key = o.key || o.label;
    b.dataset.search = (o.label + ' ' + (o.keys || '')).toLowerCase();
    b.innerHTML = `<span class="doc-ctx-ico">${o.icon || ''}</span><span class="doc-ctx-lbl">${o.html || ctxEsc(o.label)}</span>` +
      (o.hint ? `<span class="doc-ctx-hint">${ctxEsc(o.hint)}</span>` : '') + (o.sub ? '<span class="doc-ctx-arrow">›</span>' : '');
    if (o.title) b.title = o.title;
    if (o.disabled) { b.disabled = true; b.classList.add('disabled'); }
    if (o.sub && !o.disabled) {
      b.onmouseenter = () => ctxSub(b, o.sub);
      b.onclick = e => { e.stopPropagation(); ctxSub(b, o.sub); };
    } else if (!o.disabled) {
      b.onmouseenter = () => { const s = document.querySelector('.doc-ctx-sub'); if (s && !b.closest('.doc-ctx-sub')) s.remove(); };
      b.onclick = e => { e.stopPropagation(); if (!o.keepOpen) ctxClose(); o.run(); };
    }
    parent.appendChild(b);
    return b;
  }
  function ctxSep(parent) { const d = document.createElement('div'); d.className = 'doc-ctx-sep'; parent.appendChild(d); }
  function ctxNote(parent, txt) { const d = document.createElement('div'); d.className = 'doc-ctx-note'; d.textContent = txt; parent.appendChild(d); }

  async function ctxAi(task, text, lang) {
    const r = await fetch('/api/doc/ai-text', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, text, lang }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status + ' — reinicie o Studio para ativar este recurso.'));
    return d;
  }

  // ---------- ações ----------
  function ctxSearchWeb(engineKey) {
    const q = ctxShort(_ctx.text, 400);
    if (!q) return;
    const eng = CTX_ENGINES[engineKey || ctxEngine()];
    window.open(eng.url + encodeURIComponent(q), '_blank', 'noopener');
  }

  function ctxSearchAssistant() {
    const q = String(_ctx.text || '').trim();
    if (!q) return;
    if (typeof window.btAskAssistant === 'function') window.btAskAssistant(q);
  }

  function ctxFindInDoc() {
    window.docOpenFindReplace(false);
    const inp = $('doc-find-input');
    if (inp && _ctx.text) { inp.value = ctxShort(_ctx.text, 200); inp.select(); window.docFindRefresh(); }
  }

  function ctxSpeak() {
    const ss = window.speechSynthesis;
    if (!ss) { alert('Este navegador não tem leitura em voz alta.'); return; }
    if (ss.speaking) { ss.cancel(); return; }
    const blk = docState.pages[_ctx.pIdx] && docState.pages[_ctx.pIdx].blocks[_ctx.bIdx];
    const txt = _ctx.text || (blk ? getBlkText(blk) : '');
    if (!String(txt).trim()) return;
    const u = new SpeechSynthesisUtterance(txt);
    u.lang = 'pt-BR';
    const v = ss.getVoices().find(x => /^pt(-|_)BR/i.test(x.lang)) || ss.getVoices().find(x => /^pt/i.test(x.lang));
    if (v) u.voice = v;
    ss.speak(u);
    if (window.setStatus) setStatus('🔊 Lendo em voz alta… (botão direito → Parar leitura)');
  }

  function ctxSynonyms(sub) {
    const word = String(_ctx.text || '').trim();
    if (!ctxAiOn()) { ctxNote(sub, 'Sinônimos usam a IA: ative um provedor em Configurações.'); return; }
    if (!word || word.split(/\s+/).length > 4) { ctxNote(sub, 'Selecione uma palavra (ou expressão curta).'); return; }
    ctxNote(sub, 'Buscando sinônimos…');
    ctxAi('synonyms', word).then(d => {
      sub.innerHTML = '';
      const list = (d.items || []).slice(0, 12);
      if (!list.length) ctxNote(sub, 'Nenhum sinônimo encontrado.');
      list.forEach(w => ctxItem(sub, { label: w, run: () => ctxReplaceSelection(w) }));
      ctxSep(sub);
      ctxItem(sub, { icon: '📋', label: 'Copiar lista', run: () => navigator.clipboard?.writeText(list.join(', ')).catch(() => {}) });
    }).catch(e => { sub.innerHTML = ''; ctxNote(sub, 'IA indisponível: ' + e.message); });
  }

  const CTX_LANGS = [['pt-BR', 'Português'], ['en', 'Inglês'], ['es', 'Espanhol'], ['fr', 'Francês'], ['it', 'Italiano'], ['de', 'Alemão'], ['ja', 'Japonês']];
  async function ctxTranslate(lang, label) {
    const src = String(_ctx.text || '').trim();
    if (!src) return;
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    ov.innerHTML = `<div class="modal-box" style="max-width:560px;width:94vw">
      <div class="modal-head"><strong>🌐 Traduzir para ${ctxEsc(label)}</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div style="font-size:11.5px;color:#8b949e;margin:6px 0 4px">Original</div>
      <div class="doc-ctx-quote">${ctxEsc(ctxShort(src, 600))}</div>
      <div style="font-size:11.5px;color:#8b949e;margin:10px 0 4px">Tradução</div>
      <textarea data-a="out" rows="5" style="width:100%;box-sizing:border-box" readonly>Traduzindo…</textarea>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap">
        <button class="mini-btn" data-a="copy" disabled>📋 Copiar</button>
        <button class="mini-btn" data-a="below" disabled>⤵ Inserir abaixo</button>
        <button class="primary-btn" data-a="rep" disabled>Substituir seleção</button>
      </div></div>`;
    document.body.appendChild(ov);
    const q = a => ov.querySelector(`[data-a="${a}"]`);
    const close = () => ov.remove();
    q('x').onclick = close;
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    try {
      const d = await ctxAi('translate', src, label);
      const out = String(d.text || '').trim();
      q('out').value = out;
      q('out').readOnly = false;
      ['copy', 'below', 'rep'].forEach(a => { q(a).disabled = false; });
      q('copy').onclick = () => navigator.clipboard?.writeText(q('out').value).catch(() => {});
      q('rep').onclick = () => { close(); ctxReplaceSelection(q('out').value); };
      q('below').onclick = () => {
        close();
        const pg = docState.pages[_ctx.pIdx];
        if (!pg) return;
        pushUndo();
        const blk = pg.blocks[_ctx.bIdx];
        const st = extractBlockStyle(blk);
        const nb = { type: 'paragraph', align: (st && st.align) || 'left', runs: [{ text: q('out').value }] };
        if (st) applyStyleToBlock(nb, st);
        pg.blocks.splice(_ctx.bIdx + 1, 0, nb);
        docState.activePage = _ctx.pIdx;
        docState.activeBlock = _ctx.bIdx + 1;
        markDirty();
        rerenderPage(_ctx.pIdx);
      };
    } catch (e) { q('out').value = 'IA indisponível: ' + e.message; }
  }

  // Fonte...: estilo do parágrafo (N/I/S, cor, realce) + fonte e tamanho do documento
  function ctxFontDialog() {
    const blk = docState.pages[_ctx.pIdx] && docState.pages[_ctx.pIdx].blocks[_ctx.bIdx];
    const isP = blk && blk.type === 'paragraph';
    const r0 = (isP && blk.runs && blk.runs[0]) || {};
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    ov.innerHTML = `<div class="modal-box" style="max-width:440px;width:94vw">
      <div class="modal-head"><strong>A Fonte</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="doc-ctx-form">
        <label>Fonte do documento <select data-a="font"></select></label>
        <label>Tamanho (pt) <input data-a="size" type="number" min="8" max="48" value="${docState.fontSize}"></label>
        <fieldset ${isP ? '' : 'disabled'}><legend>Este parágrafo</legend>
          <label class="chk"><input data-a="b" type="checkbox" ${r0.bold ? 'checked' : ''}> <b>Negrito</b></label>
          <label class="chk"><input data-a="i" type="checkbox" ${r0.italic ? 'checked' : ''}> <i>Itálico</i></label>
          <label class="chk"><input data-a="u" type="checkbox" ${r0.underline ? 'checked' : ''}> <u>Sublinhado</u></label>
          <label>Cor <input data-a="color" type="color" value="${ctxEsc(r0.color || '#111111')}"></label>
          <label class="chk"><input data-a="hl" type="checkbox" ${r0.highlight ? 'checked' : ''}> Realce <input data-a="hlc" type="color" value="${ctxEsc(r0.highlight || '#fff59d')}"></label>
        </fieldset>
        <div data-a="prev" class="doc-ctx-preview">AaBbCc — Visualização</div>
      </div>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px">
        <button class="mini-btn" data-a="cancel">Cancelar</button><button class="primary-btn" data-a="ok">OK</button>
      </div></div>`;
    document.body.appendChild(ov);
    const q = a => ov.querySelector(`[data-a="${a}"]`);
    const base = ['Georgia', 'Arial', 'Times New Roman', 'Courier New', 'Segoe UI'];
    if (window.BtFonts) window.BtFonts.fillSelect(q('font'), base, docState.fontFamily);
    else q('font').innerHTML = base.map(f => `<option>${ctxEsc(f)}</option>`).join('');
    q('font').value = docState.fontFamily;
    const prev = () => {
      const p = q('prev');
      p.style.fontFamily = `'${q('font').value}'`;
      p.style.fontSize = Math.max(8, parseInt(q('size').value, 10) || 12) + 'px';
      p.style.fontWeight = q('b').checked ? 'bold' : 'normal';
      p.style.fontStyle = q('i').checked ? 'italic' : 'normal';
      p.style.textDecoration = q('u').checked ? 'underline' : 'none';
      p.style.color = q('color').value;
      p.style.background = q('hl').checked ? q('hlc').value : '#fff';
    };
    ov.querySelectorAll('input,select').forEach(x => x.addEventListener('input', prev));
    q('font').addEventListener('change', () => { if (window.BtFonts) window.BtFonts.ensure(q('font').value).then(prev); });
    prev();
    const close = () => ov.remove();
    q('x').onclick = close; q('cancel').onclick = close;
    q('ok').onclick = () => {
      close();
      pushUndo();
      if (isP) {
        if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
        blk.runs.forEach(r => {
          r.bold = q('b').checked; r.italic = q('i').checked; r.underline = q('u').checked;
          r.color = q('color').value;
          if (q('hl').checked) r.highlight = q('hlc').value; else delete r.highlight;
        });
      }
      const f = q('font').value;
      if (f) { docState.fontFamily = f; docEnsureFont(f); }
      docState.fontSize = Math.max(8, parseInt(q('size').value, 10) || docState.fontSize);
      markDirty();
      renderDocPages();
      syncToolbarFromState();
    };
  }

  // Parágrafo...: alinhamento, recuo, entrelinhas, lista e tipo
  function ctxParagraphDialog() {
    const blk = docState.pages[_ctx.pIdx] && docState.pages[_ctx.pIdx].blocks[_ctx.bIdx];
    if (!blk || (blk.type !== 'paragraph' && blk.type !== 'heading')) { alert('Clique com o botão direito dentro de um parágrafo ou título.'); return; }
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    const typ = blk.type === 'heading' ? 'h' + (blk.level || 1) : 'p';
    ov.innerHTML = `<div class="modal-box" style="max-width:420px;width:94vw">
      <div class="modal-head"><strong>¶ Parágrafo</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="doc-ctx-form">
        <label>Tipo <select data-a="type"><option value="p">Texto</option><option value="h1">Título 1</option><option value="h2">Título 2</option><option value="h3">Título 3</option></select></label>
        <label>Alinhamento <select data-a="align"><option value="left">Esquerda</option><option value="center">Centralizado</option><option value="right">Direita</option><option value="justify">Justificado</option></select></label>
        <label>Recuo (0–6) <input data-a="indent" type="number" min="0" max="6" value="${blk.indent || 0}"></label>
        <label>Entrelinhas <select data-a="lh"><option value="1">Simples (1,0)</option><option value="1.15">1,15</option><option value="1.5">1,5</option><option value="2">Duplo (2,0)</option><option value="2.5">2,5</option><option value="3">3,0</option></select></label>
        <label>Lista <select data-a="list"><option value="">Nenhuma</option><option value="bullet">• Marcadores</option><option value="ordered">1. Numerada</option></select></label>
      </div>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px">
        <button class="mini-btn" data-a="cancel">Cancelar</button><button class="primary-btn" data-a="ok">OK</button>
      </div></div>`;
    document.body.appendChild(ov);
    const q = a => ov.querySelector(`[data-a="${a}"]`);
    q('type').value = typ;
    q('align').value = blk.align || 'left';
    q('lh').value = String(blk.line_height || 1.5);
    if (!q('lh').value) q('lh').value = '1.5';
    q('list').value = blk.list_type || '';
    const close = () => ov.remove();
    q('x').onclick = close; q('cancel').onclick = close;
    q('ok').onclick = () => {
      close();
      pushUndo();
      docState.activePage = _ctx.pIdx;
      docState.activeBlock = _ctx.bIdx;
      if (q('type').value !== typ) window.docSetBlockType(q('type').value);
      const b = docState.pages[_ctx.pIdx].blocks[_ctx.bIdx];
      b.align = q('align').value;
      b.indent = Math.max(0, Math.min(6, parseInt(q('indent').value, 10) || 0));
      if (!b.indent) delete b.indent;
      b.line_height = parseFloat(q('lh').value) || 1.5;
      if (q('list').value) b.list_type = q('list').value; else delete b.list_type;
      markDirty();
      rerenderPage(_ctx.pIdx);
    };
  }

  function ctxComment() {
    ctxRestoreSel();
    window.docAddRefAnnotation(false);
  }

  function showDocCtx(e) {
    ctxClose();
    const tWrap = e.target.closest('.doc-tbl-block');
    if (tWrap) { showTableCtx(e, tWrap, e.target.closest('td, th')); return; }
    const iWrap = e.target.closest('.doc-img-block');
    if (iWrap) { showImageCtx(e, iWrap); return; }
    const el = e.target.closest('.doc-block');
    const sel = window.getSelection();
    _ctx.blockEl = el;
    _ctx.pIdx = el ? parseInt(el.dataset.page, 10) || 0 : docState.activePage;
    _ctx.bIdx = el ? parseInt(el.dataset.block, 10) || 0 : docState.activeBlock;
    _ctx.range = sel && sel.rangeCount && el && el.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0).cloneRange() : null;
    _ctx.text = _ctx.range ? sel.toString() : '';
    if (el) { docState.activePage = _ctx.pIdx; docState.activeBlock = _ctx.bIdx; }
    const has = !!String(_ctx.text).trim();
    const short = ctxShort(_ctx.text, 28);
    const ai = ctxAiOn();
    const url = ctxUrl(_ctx.text);

    const m = document.createElement('div');
    m.id = 'doc-ctx';
    m.className = 'doc-ctx';
    m.setAttribute('role', 'menu');
    m.addEventListener('mousedown', e2 => { if (e2.target.tagName !== 'INPUT') e2.preventDefault(); });
    m.addEventListener('contextmenu', e2 => e2.preventDefault());

    const sw = document.createElement('input');
    sw.className = 'doc-ctx-search';
    sw.placeholder = 'Pesquisar os menus';
    sw.oninput = () => {
      const t = sw.value.trim().toLowerCase();
      m.querySelectorAll(':scope > .doc-ctx-item, :scope > .doc-ctx-paste').forEach(b => {
        b.style.display = !t || (b.dataset.search || '').includes(t) ? '' : 'none';
      });
      m.querySelectorAll(':scope > .doc-ctx-sep, :scope > .doc-ctx-title').forEach(x => { x.style.display = t ? 'none' : ''; });
    };
    sw.onkeydown = ev => {
      if (ev.key === 'Escape') { ctxClose(); return; }
      if (ev.key === 'Enter') { const b = [...m.querySelectorAll(':scope > .doc-ctx-item')].find(x => x.style.display !== 'none' && !x.disabled); if (b) b.click(); }
    };
    m.appendChild(sw);

    ctxItem(m, { key: 'cut', icon: '✂', label: 'Recortar', hint: 'Ctrl+X', disabled: !has, run: () => { ctxRestoreSel(); window.docCut(); } });
    ctxItem(m, { key: 'copy', icon: '⧉', label: 'Copiar', hint: 'Ctrl+C', disabled: !has, run: () => { ctxRestoreSel(); window.docCopy(); } });
    const pt = document.createElement('div');
    pt.className = 'doc-ctx-title';
    pt.innerHTML = '<span class="doc-ctx-ico">📋</span>Opções de Colagem:';
    m.appendChild(pt);
    const pr = document.createElement('div');
    pr.className = 'doc-ctx-paste';
    pr.dataset.search = 'colar opções de colagem manter formatação mesclar somente texto paste';
    [['normal', '📋', 'Manter Formatação Original'], ['merge', '🖌', 'Mesclar Formatação'], ['plain', '🅰', 'Manter Somente Texto']].forEach(([mode, ico, tip]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'doc-ctx-pbtn';
      b.textContent = ico;
      b.title = tip;
      b.onclick = ev => { ev.stopPropagation(); ctxClose(); ctxRestoreSel(); window.docPaste(mode); };
      pr.appendChild(b);
    });
    m.appendChild(pr);
    ctxSep(m);
    ctxItem(m, { key: 'font', icon: '<b style="font-family:Georgia">A</b>', label: 'Fonte...', keys: 'negrito italico sublinhado cor realce tamanho', run: ctxFontDialog });
    ctxItem(m, { key: 'para', icon: '¶', label: 'Parágrafo...', keys: 'alinhamento recuo entrelinhas espaçamento lista', run: ctxParagraphDialog });
    ctxSep(m);
    ctxItem(m, {
      key: 'search', icon: '🔎', label: has ? `Pesquisar "${short}"` : 'Pesquisar', keys: 'web google internet auxiliar lore ia localizar',
      sub: sub => {
        const eng = ctxEngine();
        ctxItem(sub, { icon: '🌐', label: `Pesquisar na Web (${CTX_ENGINES[eng].label})`, disabled: !has, title: 'Abre uma nova guia com a busca', run: () => ctxSearchWeb(eng) });
        ctxItem(sub, {
          icon: '🧠', label: 'Pesquisar no Auxiliar de Código & Lore', disabled: !has || !ai,
          title: ai ? 'Abre o Auxiliar de Código & Lore e pergunta sobre o trecho' : 'Requer os recursos de IA ativos (um provedor de texto em Configurações)',
          run: ctxSearchAssistant,
        });
        if (!ai) ctxNote(sub, 'Auxiliar indisponível: ative um provedor de IA em Configurações.');
        ctxItem(sub, { icon: '🔍', label: 'Localizar no documento', hint: 'Ctrl+F', run: ctxFindInDoc });
        ctxSep(sub);
        const row = document.createElement('label');
        row.className = 'doc-ctx-note';
        row.style.cssText = 'display:flex;gap:6px;align-items:center';
        row.title = 'O navegador não deixa a página usar o buscador padrão dele; escolha aqui qual abrir (fica salvo).';
        row.innerHTML = 'Buscador: ';
        const s = document.createElement('select');
        s.innerHTML = Object.entries(CTX_ENGINES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
        s.value = eng;
        s.onchange = () => {
          try { localStorage.setItem('bt_doc_search_engine', s.value); } catch (er) { /* ok */ }
          const first = sub.querySelector('.doc-ctx-item .doc-ctx-lbl');
          if (first) first.textContent = `Pesquisar na Web (${CTX_ENGINES[s.value].label})`;
          const fb = sub.querySelector('.doc-ctx-item');
          if (fb && has) fb.onclick = ev => { ev.stopPropagation(); ctxClose(); ctxSearchWeb(s.value); };
        };
        row.appendChild(s);
        sub.appendChild(row);
      },
    });
    ctxItem(m, { key: 'syn', icon: '', label: 'Sinônimos', keys: 'dicionario palavra ia', title: ai ? 'Sinônimos da palavra selecionada (IA)' : 'Requer os recursos de IA ativos', sub: ctxSynonyms });
    const speaking = window.speechSynthesis && window.speechSynthesis.speaking;
    ctxItem(m, { key: 'speak', icon: '🔊', label: speaking ? 'Parar Leitura' : 'Ler em Voz Alta', keys: 'voz falar audio tts', run: ctxSpeak });
    ctxItem(m, {
      key: 'tr', icon: '🌐', label: 'Traduzir', keys: 'idioma ingles espanhol ia', disabled: !has,
      title: ai ? 'Traduz o trecho selecionado (IA)' : 'Requer os recursos de IA ativos',
      sub: sub => {
        if (!ai) { ctxNote(sub, 'Tradução usa a IA: ative um provedor em Configurações.'); return; }
        CTX_LANGS.forEach(([code, lbl]) => ctxItem(sub, { label: lbl, run: () => ctxTranslate(code, lbl) }));
      },
    });
    ctxSep(m);
    ctxItem(m, {
      key: 'link', icon: '🔗', label: 'Link', keys: 'url endereço abrir',
      sub: sub => {
        ctxItem(sub, { icon: '↗', label: 'Abrir link', disabled: !url, title: url ? url : 'Selecione um endereço (ex.: www.site.com)', run: () => window.open(url, '_blank', 'noopener') });
        ctxItem(sub, { icon: '📋', label: 'Copiar link', disabled: !url, run: () => navigator.clipboard?.writeText(url).catch(() => {}) });
        ctxItem(sub, {
          icon: '➕', label: 'Inserir link...', title: 'Insere o endereço no texto (o documento guarda texto simples)',
          run: () => { const u = prompt('Endereço do link:', url || 'https://'); if (u && u.trim()) ctxReplaceSelection(has && !url ? `${_ctx.text} (${u.trim()})` : u.trim()); },
        });
      },
    });
    ctxItem(m, { key: 'cmt', icon: '💬', label: 'Novo Comentário', keys: 'nota referencia anotação', title: 'Nota de referência ligada ao trecho (não aparece na exportação)', run: ctxComment });

    ctxPlace(m, e.clientX, e.clientY);
    m.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') ctxClose();
      else if (ev.key.length === 1 && document.activeElement !== sw && !ev.ctrlKey && !ev.metaKey) { sw.focus(); }
    });
  }

  document.addEventListener('contextmenu', e => {
    const host = $('doc-pages');
    if (!host || !host.contains(e.target)) return;
    if (e.target.closest('.doc-toc-entry, .doc-toc, input, textarea, select, .doc-img-toolbar, .doc-tbl-toolbar')) return; // menus próprios
    if (e.shiftKey) return; // Shift + botão direito: menu do navegador (corretor ortográfico)
    e.preventDefault();
    showDocCtx(e);
  });
  document.addEventListener('mousedown', e => { if (!e.target.closest('.doc-ctx')) ctxClose(); }, true);
  document.addEventListener('keydown', e => {
    const m = $('doc-ctx');
    if (!m) return;
    if (e.key === 'Escape') { ctxClose(); return; }
    const sw = m.querySelector('.doc-ctx-search');
    if (sw && document.activeElement !== sw && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('.doc-ctx-sub')) {
      sw.focus();
    }
  }, true);
  window.addEventListener('resize', ctxClose);
  document.addEventListener('scroll', e => { if (!(e.target.closest && e.target.closest('.doc-ctx'))) ctxClose(); }, true);
  window._docCtxReplace = ctxReplaceSelection; // testes
  // ===================== Tabelas e imagens: estilos, menus de contexto e janelas com prévia =====================
  const TBL_LINE = { single: 'solid', dashed: 'dashed', dotted: 'dotted', double: 'double' };
  const TBL_LINE_OPTS = [['single', 'Contínua'], ['dashed', 'Tracejada'], ['dotted', 'Pontilhada'], ['double', 'Dupla'], ['none', 'Nenhuma']];
  const TBL_WIDTHS = [0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];
  const TBL_STYLE_KEYS = ['border', 'header_bg', 'stripe', 'width_pct', 'tbl_align', 'pad'];
  const SWATCHES = ['#ffffff', '#efefef', '#d9d9d9', '#fff2cc', '#fce5cd', '#f4cccc', '#d9ead3', '#d0e0e3', '#cfe2f3', '#d9d2e9', '#1f2937', '#c00000', '#2e75b6', '#548235'];

  function docTblBorder(blk) {
    return Object.assign({ top: 'single', bottom: 'single', left: 'single', right: 'single', inner_h: 'single', inner_v: 'single', color: '#999999', inner_color: '#999999', width: 0.75 }, blk.border || {});
  }
  function docTblFill(blk, cs, r) {
    if (cs && cs.bg) return cs.bg;
    if (blk.header_row && r === 0) return blk.header_bg !== undefined ? blk.header_bg : '#efefef';
    if (blk.stripe && ((r - (blk.header_row ? 1 : 0)) % 2 === 1)) return blk.stripe;
    return '';
  }
  // aplica bordas/sombreamento/alinhamentos numa <table> (editor e prévia)
  function docTblApply(tbl, blk, editor) {
    const b = docTblBorder(blk);
    tbl.style.width = Math.max(20, Math.min(100, blk.width_pct || 100)) + '%';
    tbl.style.marginLeft = (blk.tbl_align === 'center' || blk.tbl_align === 'right') ? 'auto' : '';
    tbl.style.marginRight = blk.tbl_align === 'center' ? 'auto' : '';
    const px = Math.max(1, b.width * 1.333);
    const line = (st, col) => {
      if (!TBL_LINE[st]) return editor ? '1px dashed rgba(127,127,127,0.28)' : 'none';
      return `${st === 'double' ? Math.max(3, Math.round(px * 3)) : px}px ${TBL_LINE[st]} ${col}`;
    };
    const trs = [...tbl.rows];
    trs.forEach((tr, ri) => {
      const cells = [...tr.cells];
      cells.forEach((cell, ci) => {
        const r = cell.dataset.r != null ? Number(cell.dataset.r) : ri;
        const c = cell.dataset.c != null ? Number(cell.dataset.c) : ci;
        const cs = (blk.cells && blk.cells[r + ',' + c]) || {};
        cell.style.borderTop = ri === 0 ? line(b.top, b.color) : line(b.inner_h, b.inner_color);
        cell.style.borderBottom = ri === trs.length - 1 ? line(b.bottom, b.color) : line(b.inner_h, b.inner_color);
        cell.style.borderLeft = ci === 0 ? line(b.left, b.color) : line(b.inner_v, b.inner_color);
        cell.style.borderRight = ci === cells.length - 1 ? line(b.right, b.color) : line(b.inner_v, b.inner_color);
        cell.style.background = docTblFill(blk, cs, r) || 'transparent';
        cell.style.color = cs.color || '';
        cell.style.fontWeight = cs.bold === true ? '700' : (cs.bold === false ? '400' : '');
        cell.style.fontStyle = cs.italic ? 'italic' : '';
        cell.style.textAlign = cs.align || '';
        cell.style.verticalAlign = cs.valign || '';
        cell.style.padding = blk.pad != null ? `${blk.pad}px ${blk.pad + 2}px` : '';
      });
    });
  }
  window._docTblApply = docTblApply;

  function tblAt(p, b) { const x = docState.pages[p] && docState.pages[p].blocks[b]; return x && x.type === 'table' ? x : null; }
  function imgAt(p, b) { const x = docState.pages[p] && docState.pages[p].blocks[b]; return x && x.type === 'image' ? x : null; }
  function tblStyleCopy(blk) {
    const o = {};
    TBL_STYLE_KEYS.forEach(k => { if (blk[k] !== undefined) o[k] = JSON.parse(JSON.stringify(blk[k])); });
    return o;
  }
  window._docTblStyleCopy = tblStyleCopy;
  function tblRemap(blk, fn) {
    if (!blk.cells) return;
    const n = {};
    Object.entries(blk.cells).forEach(([k, v]) => {
      const [r, c] = k.split(',').map(Number);
      const t = fn(r, c);
      if (t) n[t[0] + ',' + t[1]] = v;
    });
    blk.cells = n;
  }

  // inserir/excluir no ponto clicado
  function docTableOpAt(pIdx, bIdx, op, r, c) {
    const blk = tblAt(pIdx, bIdx);
    if (!blk) return;
    const rows = blk.rows || (blk.rows = [['']]);
    const ncols = Math.max(1, (rows[0] || []).length);
    if (op === 'col_left' || op === 'col_right') {
      const { usableW, minColW } = getPageUsableMetrics(pIdx);
      if ((ncols + 1) * minColW > usableW) { alert(`Não cabe mais uma coluna (${ncols + 1}) na largura útil da página (${usableW}px). Mude para Paisagem ou página maior.`); return; }
    }
    pushUndo();
    if (op === 'row_above' || op === 'row_below') {
      const at = op === 'row_above' ? r : r + 1;
      rows.splice(at, 0, Array.from({ length: ncols }, () => ''));
      tblRemap(blk, (rr, cc) => [rr >= at ? rr + 1 : rr, cc]);
    } else if (op === 'col_left' || op === 'col_right') {
      const at = op === 'col_left' ? c : c + 1;
      rows.forEach((row, ri) => row.splice(at, 0, (blk.header_row && ri === 0) ? 'Coluna' : ''));
      tblRemap(blk, (rr, cc) => [rr, cc >= at ? cc + 1 : cc]);
    } else if (op === 'del_row') {
      if (rows.length <= 1) { docTableOp(pIdx, bIdx, 'delete'); return; }
      rows.splice(r, 1);
      tblRemap(blk, (rr, cc) => rr === r ? null : [rr > r ? rr - 1 : rr, cc]);
    } else if (op === 'del_col') {
      if (ncols <= 1) { docTableOp(pIdx, bIdx, 'delete'); return; }
      rows.forEach(row => row.splice(c, 1));
      tblRemap(blk, (rr, cc) => cc === c ? null : [rr, cc > c ? cc - 1 : cc]);
    } else if (op === 'clear_cell') {
      if (rows[r]) rows[r][c] = '';
    } else if (op === 'toggle_header') {
      blk.header_row = !blk.header_row;
    }
    markDirty();
    renderDocPages();
  }
  window._docTableOpAt = docTableOpAt;

  function cellTargets(blk, scope, r, c) {
    const nR = (blk.rows || []).length, nC = Math.max(1, ((blk.rows || [])[0] || []).length);
    const out = [];
    for (let i = 0; i < nR; i++) for (let j = 0; j < nC; j++) {
      if (scope === 'table' || (scope === 'row' && i === r) || (scope === 'col' && j === c) || (scope === 'cell' && i === r && j === c)) out.push(i + ',' + j);
    }
    return out;
  }
  function setCellProp(blk, keys, prop, val) {
    blk.cells = blk.cells || {};
    keys.forEach(k => {
      const cs = blk.cells[k] || (blk.cells[k] = {});
      if (val === undefined || val === null || val === '') delete cs[prop]; else cs[prop] = val;
      if (!Object.keys(cs).length) delete blk.cells[k];
    });
  }
  function tblQuickCell(pIdx, bIdx, scope, r, c, prop, val) {
    const blk = tblAt(pIdx, bIdx);
    if (!blk) return;
    pushUndo();
    setCellProp(blk, cellTargets(blk, scope, r, c), prop, val);
    markDirty();
    renderDocPages();
  }

  function ctxNewMenu() {
    ctxClose();
    const m = document.createElement('div');
    m.id = 'doc-ctx';
    m.className = 'doc-ctx';
    m.setAttribute('role', 'menu');
    m.addEventListener('mousedown', e2 => { if (e2.target.tagName !== 'INPUT') e2.preventDefault(); });
    m.addEventListener('contextmenu', e2 => e2.preventDefault());
    const sw = document.createElement('input');
    sw.className = 'doc-ctx-search';
    sw.placeholder = 'Pesquisar os menus';
    sw.oninput = () => {
      const t = sw.value.trim().toLowerCase();
      m.querySelectorAll(':scope > .doc-ctx-item').forEach(b => { b.style.display = !t || (b.dataset.search || '').includes(t) ? '' : 'none'; });
      m.querySelectorAll(':scope > .doc-ctx-sep, :scope > .doc-ctx-title, :scope > .doc-ctx-paste').forEach(x => { x.style.display = t ? 'none' : ''; });
    };
    sw.onkeydown = ev => {
      if (ev.key === 'Escape') { ctxClose(); return; }
      if (ev.key === 'Enter') { const b = [...m.querySelectorAll(':scope > .doc-ctx-item')].find(x => x.style.display !== 'none' && !x.disabled); if (b) b.click(); }
    };
    m.appendChild(sw);
    return m;
  }
  function swatchRow(parent, onPick, current) {
    const row = document.createElement('div');
    row.className = 'doc-ctx-swatches';
    SWATCHES.forEach(col => {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.background = col;
      b.title = col;
      if (current && current.toLowerCase() === col) b.classList.add('on');
      b.onclick = ev => { ev.stopPropagation(); ctxClose(); onPick(col); };
      row.appendChild(b);
    });
    parent.appendChild(row);
  }

  // ---------- menu da tabela ----------
  function showTableCtx(e, wrap, cell) {
    const pIdx = Number(wrap.dataset.tpage), bIdx = Number(wrap.dataset.tblock);
    const blk = tblAt(pIdx, bIdx);
    if (!blk) return;
    const r = cell ? Number(cell.dataset.r) : 0, c = cell ? Number(cell.dataset.c) : 0;
    docState.activePage = pIdx;
    docState.activeBlock = bIdx;
    const sel = window.getSelection();
    _ctx.blockEl = cell || null;
    _ctx.pIdx = pIdx; _ctx.bIdx = bIdx;
    _ctx.range = cell && sel && sel.rangeCount && cell.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0).cloneRange() : null;
    _ctx.text = _ctx.range ? sel.toString() : '';
    const has = !!String(_ctx.text).trim();
    const cs = (blk.cells && blk.cells[r + ',' + c]) || {};
    const m = ctxNewMenu();
    const op = o => () => docTableOpAt(pIdx, bIdx, o, r, c);

    ctxItem(m, { key: 'cut', icon: '✂', label: 'Recortar', hint: 'Ctrl+X', disabled: !has, run: () => { navigator.clipboard?.writeText(_ctx.text).catch(() => {}); ctxReplaceSelection(''); } });
    ctxItem(m, { key: 'copy', icon: '⧉', label: 'Copiar', hint: 'Ctrl+C', disabled: !has, run: () => { navigator.clipboard?.writeText(_ctx.text).catch(() => {}); if (window.setStatus) setStatus('Copiado.'); } });
    ctxItem(m, {
      key: 'paste', icon: '📋', label: 'Colar na célula', hint: 'Ctrl+V', disabled: !cell, keys: 'colar',
      run: async () => {
        let t = '';
        try { t = await navigator.clipboard.readText(); } catch (er) { /* sem permissão */ }
        if (!t && window.btSharedClipboard && window.btSharedClipboard.kind === 'text') t = window.btSharedClipboard.text;
        if (!t) { if (window.setStatus) setStatus('Área de transferência vazia.'); return; }
        if (!_ctx.range) { const rg = document.createRange(); rg.selectNodeContents(cell); rg.collapse(false); _ctx.range = rg; }
        ctxReplaceSelection(t.replace(/\r?\n/g, ' '));
      },
    });
    ctxSep(m);
    ctxItem(m, {
      key: 'ins', icon: '➕', label: 'Inserir', keys: 'linha coluna acima abaixo esquerda direita adicionar',
      sub: sub => {
        ctxItem(sub, { icon: '⬆', label: 'Inserir Linha Acima', run: op('row_above') });
        ctxItem(sub, { icon: '⬇', label: 'Inserir Linha Abaixo', run: op('row_below') });
        ctxItem(sub, { icon: '⬅', label: 'Inserir Coluna à Esquerda', run: op('col_left') });
        ctxItem(sub, { icon: '➡', label: 'Inserir Coluna à Direita', run: op('col_right') });
      },
    });
    ctxItem(m, {
      key: 'del', icon: '✖', label: 'Excluir', keys: 'remover apagar linha coluna tabela conteudo',
      sub: sub => {
        ctxItem(sub, { icon: '▭', label: 'Excluir Linha', run: op('del_row') });
        ctxItem(sub, { icon: '▯', label: 'Excluir Coluna', run: op('del_col') });
        ctxItem(sub, { icon: '⌫', label: 'Limpar Conteúdo da Célula', disabled: !cell, run: op('clear_cell') });
        ctxSep(sub);
        ctxItem(sub, { icon: '🗑', label: 'Excluir Tabela', run: () => docTableOp(pIdx, bIdx, 'delete') });
      },
    });
    ctxItem(m, { key: 'hdr', icon: blk.header_row ? '☑' : '☐', label: 'Linha de Cabeçalho', keys: 'titulo primeira linha', run: op('toggle_header') });
    ctxSep(m);
    ctxItem(m, {
      key: 'shade', icon: '🎨', label: 'Sombreamento', keys: 'cor fundo preenchimento celula',
      sub: sub => {
        let scope = 'cell';
        const sr = document.createElement('label');
        sr.className = 'doc-ctx-note';
        sr.style.cssText = 'display:flex;gap:6px;align-items:center';
        sr.innerHTML = 'Aplicar a: ';
        const ss = document.createElement('select');
        ss.innerHTML = '<option value="cell">Célula</option><option value="row">Linha</option><option value="col">Coluna</option><option value="table">Tabela</option>';
        ss.onchange = () => { scope = ss.value; };
        sr.appendChild(ss);
        sub.appendChild(sr);
        swatchRow(sub, col => tblQuickCell(pIdx, bIdx, scope, r, c, 'bg', col), cs.bg);
        ctxItem(sub, { icon: '⃠', label: 'Sem Cor', run: () => tblQuickCell(pIdx, bIdx, scope, r, c, 'bg', null) });
        ctxItem(sub, { icon: '…', label: 'Mais Cores e Opções...', run: () => docTblProps(pIdx, bIdx, r, c, 'cell') });
      },
    });
    ctxItem(m, {
      key: 'align', icon: '☰', label: 'Alinhamento da Célula', keys: 'esquerda centro direita topo meio base vertical',
      sub: sub => {
        [['left', '⇤', 'Esquerda'], ['center', '↔', 'Centralizado'], ['right', '⇥', 'Direita'], ['justify', '☰', 'Justificado']].forEach(([v, i, l]) =>
          ctxItem(sub, { icon: i, label: l + (cs.align === v ? '  ✓' : ''), run: () => tblQuickCell(pIdx, bIdx, 'cell', r, c, 'align', v) }));
        ctxSep(sub);
        [['top', '⤒', 'Topo'], ['middle', '↕', 'Meio'], ['bottom', '⤓', 'Base']].forEach(([v, i, l]) =>
          ctxItem(sub, { icon: i, label: l + (cs.valign === v ? '  ✓' : ''), run: () => tblQuickCell(pIdx, bIdx, 'cell', r, c, 'valign', v) }));
      },
    });
    ctxItem(m, {
      key: 'brd', icon: '▦', label: 'Bordas', keys: 'linhas grade visibilidade espessura cor',
      sub: sub => {
        const set = preset => () => {
          pushUndo();
          blk.border = Object.assign(docTblBorder(blk), tblPreset(preset, docTblBorder(blk)));
          markDirty();
          renderDocPages();
        };
        ctxItem(sub, { icon: '▦', label: 'Todas as Bordas', run: set('all') });
        ctxItem(sub, { icon: '□', label: 'Bordas Externas', run: set('outer') });
        ctxItem(sub, { icon: '╋', label: 'Bordas Internas', run: set('inner') });
        ctxItem(sub, { icon: '☰', label: 'Só Horizontais', run: set('horiz') });
        ctxItem(sub, { icon: '⬚', label: 'Sem Borda', run: set('none') });
        ctxSep(sub);
        ctxItem(sub, { icon: '…', label: 'Bordas e Sombreamento...', run: () => docTblProps(pIdx, bIdx, r, c, 'borders') });
      },
    });
    ctxItem(m, { key: 'props', icon: '⚙', label: 'Propriedades da Tabela...', keys: 'largura alinhamento zebra cabecalho espacamento bordas', run: () => docTblProps(pIdx, bIdx, r, c, 'borders') });
    ctxSep(m);
    ctxItem(m, {
      key: 'move', icon: '↕', label: 'Mover Tabela', keys: 'acima abaixo ordem',
      sub: sub => {
        ctxItem(sub, { icon: '▲', label: 'Mover para Cima', run: () => docMoveBlock(pIdx, bIdx, -1) });
        ctxItem(sub, { icon: '▼', label: 'Mover para Baixo', run: () => docMoveBlock(pIdx, bIdx, 1) });
      },
    });
    if (has) {
      ctxItem(m, {
        key: 'search', icon: '🔎', label: `Pesquisar "${ctxShort(_ctx.text, 24)}"`, keys: 'web google auxiliar',
        sub: sub => {
          ctxItem(sub, { icon: '🌐', label: `Pesquisar na Web (${CTX_ENGINES[ctxEngine()].label})`, run: () => ctxSearchWeb() });
          ctxItem(sub, { icon: '🧠', label: 'Pesquisar no Auxiliar de Código & Lore', disabled: !ctxAiOn(), run: ctxSearchAssistant });
        },
      });
    }
    ctxPlace(m, e.clientX, e.clientY);
  }

  function tblPreset(p, b) {
    const st = [b.top, b.inner_h, b.left, b.inner_v, b.bottom, b.right].find(x => TBL_LINE[x]) || 'single';
    const all = (o, i) => ({ top: o, bottom: o, left: o, right: o, inner_h: i, inner_v: i });
    if (p === 'all') return all(st, st);
    if (p === 'outer') return all(st, 'none');
    if (p === 'inner') return all('none', st);
    if (p === 'horiz') return { top: st, bottom: st, left: 'none', right: 'none', inner_h: st, inner_v: 'none' };
    return all('none', 'none');
  }

  // ---------- janela Propriedades da Tabela (com prévia) ----------
  function docTblProps(pIdx, bIdx, r, c, tab) {
    const blk = tblAt(pIdx, bIdx);
    if (!blk) return;
    const draft = { header_row: !!blk.header_row, ...tblStyleCopy(blk), cells: JSON.parse(JSON.stringify(blk.cells || {})), rows: blk.rows };
    draft.border = docTblBorder(draft);
    const cs0 = draft.cells[r + ',' + c] || {};
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    const lineSel = k => `<select data-b="${k}">${TBL_LINE_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
    ov.innerHTML = `<div class="modal-box doc-prop-dlg">
      <div class="modal-head"><strong>⚙ Propriedades da Tabela</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="doc-prop-body">
        <div class="doc-prop-prev"><div class="doc-prop-prev-lbl">Prévia</div><div class="doc-prop-paper" data-a="pv"></div>
          <div class="doc-prop-prev-lbl">Célula clicada: linha ${r + 1}, coluna ${c + 1}</div></div>
        <div class="doc-prop-ctl">
          <div class="doc-prop-tabs">
            <button data-tab="borders">Bordas</button><button data-tab="cell">Célula / Sombreamento</button><button data-tab="table">Tabela</button>
          </div>
          <div class="doc-prop-pane" data-pane="borders">
            <div class="doc-prop-presets">
              <button data-p="all" title="Todas as bordas">▦ Todas</button><button data-p="outer" title="Só a moldura externa">□ Externas</button>
              <button data-p="inner" title="Só as linhas internas">╋ Internas</button><button data-p="horiz" title="Só linhas horizontais">☰ Horizontais</button>
              <button data-p="none" title="Sem bordas (no editor aparecem tracejadas de leve)">⬚ Nenhuma</button>
            </div>
            <label>Superior ${lineSel('top')}</label><label>Inferior ${lineSel('bottom')}</label>
            <label>Esquerda ${lineSel('left')}</label><label>Direita ${lineSel('right')}</label>
            <label>Internas horizontais ${lineSel('inner_h')}</label><label>Internas verticais ${lineSel('inner_v')}</label>
            <label>Cor externa <input type="color" data-b="color"></label>
            <label>Cor interna <input type="color" data-b="inner_color"></label>
            <label>Espessura <select data-b="width">${TBL_WIDTHS.map(w => `<option value="${w}">${String(w).replace('.', ',')} pt</option>`).join('')}</select></label>
          </div>
          <div class="doc-prop-pane" data-pane="cell">
            <label>Aplicar a <select data-a="scope"><option value="cell">Esta célula</option><option value="row">Linha inteira</option><option value="col">Coluna inteira</option><option value="table">Tabela inteira</option></select></label>
            <label>Sombreamento <span><input type="color" data-c="bg"> <label class="chk"><input type="checkbox" data-a="nobg"> Sem cor</label></span></label>
            <div class="doc-ctx-swatches" data-a="sw"></div>
            <label>Cor do texto <span><input type="color" data-c="color"> <label class="chk"><input type="checkbox" data-a="nocolor"> Automática</label></span></label>
            <label>Negrito <select data-c="bold"><option value="">Padrão</option><option value="1">Sim</option><option value="0">Não</option></select></label>
            <label class="chk"><input type="checkbox" data-c="italic"> Itálico</label>
            <label>Alinhamento <select data-c="align"><option value="">Padrão</option><option value="left">Esquerda</option><option value="center">Centralizado</option><option value="right">Direita</option><option value="justify">Justificado</option></select></label>
            <label>Vertical <select data-c="valign"><option value="">Topo (padrão)</option><option value="middle">Meio</option><option value="bottom">Base</option></select></label>
            <button class="mini-btn" data-a="clearfmt">↺ Limpar formatação (no alcance escolhido)</button>
          </div>
          <div class="doc-prop-pane" data-pane="table">
            <label class="chk"><input type="checkbox" data-t="header_row"> Linha de cabeçalho (repete nas páginas)</label>
            <label>Fundo do cabeçalho <span><input type="color" data-t="header_bg"> <label class="chk"><input type="checkbox" data-a="nohdr"> Sem cor</label></span></label>
            <label class="chk"><input type="checkbox" data-a="zebra"> Linhas alternadas (zebra) <input type="color" data-t="stripe"></label>
            <label>Largura <span><input type="range" min="30" max="100" data-t="width_pct"> <b data-a="wlbl"></b></span></label>
            <label>Alinhamento da tabela <select data-t="tbl_align"><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></label>
            <label>Espaçamento interno <span><input type="range" min="0" max="16" data-t="pad"> <b data-a="plbl"></b></span></label>
          </div>
        </div>
      </div>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px">
        <button class="mini-btn" data-a="cancel">Cancelar</button><button class="primary-btn" data-a="ok">OK</button>
      </div></div>`;
    document.body.appendChild(ov);
    const q = s => ov.querySelector(s);
    const qa = s => [...ov.querySelectorAll(s)];
    const close = () => ov.remove();
    q('[data-a="x"]').onclick = close;
    q('[data-a="cancel"]').onclick = close;

    const showTab = t => {
      qa('.doc-prop-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
      qa('.doc-prop-pane').forEach(p => { p.style.display = p.dataset.pane === t ? 'flex' : 'none'; });
    };
    qa('.doc-prop-tabs button').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
    showTab(tab || 'borders');

    const preview = () => {
      const pv = q('[data-a="pv"]');
      pv.innerHTML = '';
      const p1 = document.createElement('p');
      p1.textContent = 'Texto do documento antes da tabela.';
      const t = document.createElement('table');
      t.className = 'doc-table';
      const nR = Math.min(6, (draft.rows || []).length), nC = Math.min(5, ((draft.rows || [])[0] || []).length);
      const r0 = Math.max(0, Math.min(r - 2, (draft.rows.length - nR))), rr = [];
      if (draft.header_row && r0 > 0) rr.push(0);
      for (let i = r0; rr.length < nR && i < draft.rows.length; i++) if (!rr.includes(i)) rr.push(i);
      rr.forEach(ri => {
        const tr = document.createElement('tr');
        for (let ci = 0; ci < nC; ci++) {
          const td = document.createElement(draft.header_row && ri === 0 ? 'th' : 'td');
          td.dataset.r = ri; td.dataset.c = ci;
          td.textContent = String(draft.rows[ri][ci] || '') || (draft.header_row && ri === 0 ? 'Título' : '—');
          if (ri === r && ci === c) td.classList.add('doc-prop-cur');
          tr.appendChild(td);
        }
        t.appendChild(tr);
      });
      docTblApply(t, draft, false);
      const p2 = document.createElement('p');
      p2.textContent = 'Texto depois da tabela.';
      pv.append(p1, t, p2);
    };

    // bordas
    const syncBorders = () => {
      qa('[data-b]').forEach(x => { x.value = String(draft.border[x.dataset.b]); });
      if (!q('[data-b="width"]').value) q('[data-b="width"]').value = '0.75';
    };
    qa('[data-b]').forEach(x => {
      x.addEventListener('input', () => {
        draft.border[x.dataset.b] = x.dataset.b === 'width' ? parseFloat(x.value) : x.value;
        preview();
      });
    });
    qa('[data-p]').forEach(b => { b.onclick = () => { Object.assign(draft.border, tblPreset(b.dataset.p, draft.border)); syncBorders(); preview(); }; });
    syncBorders();

    // célula
    const scope = () => q('[data-a="scope"]').value;
    const setC = (prop, val) => { setCellProp(draft, cellTargets(draft, scope(), r, c), prop, val); preview(); };
    q('[data-c="bg"]').value = cs0.bg || '#ffffff';
    q('[data-a="nobg"]').checked = !cs0.bg;
    q('[data-c="color"]').value = cs0.color || '#111111';
    q('[data-a="nocolor"]').checked = !cs0.color;
    q('[data-c="bold"]').value = cs0.bold === true ? '1' : (cs0.bold === false ? '0' : '');
    q('[data-c="italic"]').checked = !!cs0.italic;
    q('[data-c="align"]').value = cs0.align || '';
    q('[data-c="valign"]').value = cs0.valign || '';
    q('[data-c="bg"]').oninput = () => { q('[data-a="nobg"]').checked = false; setC('bg', q('[data-c="bg"]').value); };
    q('[data-a="nobg"]').onchange = () => setC('bg', q('[data-a="nobg"]').checked ? null : q('[data-c="bg"]').value);
    q('[data-c="color"]').oninput = () => { q('[data-a="nocolor"]').checked = false; setC('color', q('[data-c="color"]').value); };
    q('[data-a="nocolor"]').onchange = () => setC('color', q('[data-a="nocolor"]').checked ? null : q('[data-c="color"]').value);
    q('[data-c="bold"]').onchange = () => setC('bold', q('[data-c="bold"]').value === '' ? null : q('[data-c="bold"]').value === '1');
    q('[data-c="italic"]').onchange = () => setC('italic', q('[data-c="italic"]').checked || null);
    q('[data-c="align"]').onchange = () => setC('align', q('[data-c="align"]').value || null);
    q('[data-c="valign"]').onchange = () => setC('valign', q('[data-c="valign"]').value || null);
    q('[data-a="clearfmt"]').onclick = () => { cellTargets(draft, scope(), r, c).forEach(k => { delete draft.cells[k]; }); preview(); };
    SWATCHES.forEach(col => {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.background = col;
      b.title = col;
      b.onclick = () => { q('[data-c="bg"]').value = col; q('[data-a="nobg"]').checked = false; setC('bg', col); };
      q('[data-a="sw"]').appendChild(b);
    });

    // tabela
    q('[data-t="header_row"]').checked = draft.header_row;
    q('[data-t="header_bg"]').value = draft.header_bg || '#efefef';
    q('[data-a="nohdr"]').checked = draft.header_bg === '';
    q('[data-a="zebra"]').checked = !!draft.stripe;
    q('[data-t="stripe"]').value = draft.stripe || '#f3f6fa';
    q('[data-t="width_pct"]').value = String(draft.width_pct || 100);
    q('[data-t="tbl_align"]').value = draft.tbl_align || 'left';
    q('[data-t="pad"]').value = String(draft.pad != null ? draft.pad : 5);
    const lbls = () => { q('[data-a="wlbl"]').textContent = q('[data-t="width_pct"]').value + '%'; q('[data-a="plbl"]').textContent = q('[data-t="pad"]').value + 'px'; };
    lbls();
    q('[data-t="header_row"]').onchange = () => { draft.header_row = q('[data-t="header_row"]').checked; preview(); };
    q('[data-t="header_bg"]').oninput = () => { q('[data-a="nohdr"]').checked = false; draft.header_bg = q('[data-t="header_bg"]').value; preview(); };
    q('[data-a="nohdr"]').onchange = () => { draft.header_bg = q('[data-a="nohdr"]').checked ? '' : q('[data-t="header_bg"]').value; preview(); };
    const zebra = () => { draft.stripe = q('[data-a="zebra"]').checked ? q('[data-t="stripe"]').value : ''; if (!draft.stripe) delete draft.stripe; preview(); };
    q('[data-a="zebra"]').onchange = zebra;
    q('[data-t="stripe"]').oninput = () => { q('[data-a="zebra"]').checked = true; zebra(); };
    q('[data-t="width_pct"]').oninput = () => { draft.width_pct = Number(q('[data-t="width_pct"]').value); lbls(); preview(); };
    q('[data-t="tbl_align"]').onchange = () => { draft.tbl_align = q('[data-t="tbl_align"]').value; preview(); };
    q('[data-t="pad"]').oninput = () => { draft.pad = Number(q('[data-t="pad"]').value); lbls(); preview(); };
    preview();

    q('[data-a="ok"]').onclick = () => {
      close();
      pushUndo();
      blk.header_row = draft.header_row;
      blk.border = draft.border;
      ['header_bg', 'stripe', 'width_pct', 'tbl_align', 'pad'].forEach(k => { if (draft[k] === undefined) delete blk[k]; else blk[k] = draft[k]; });
      if (blk.width_pct === 100) delete blk.width_pct;
      blk.cells = draft.cells;
      if (!Object.keys(blk.cells).length) delete blk.cells;
      markDirty();
      renderDocPages();
      if (window.setStatus) setStatus('Tabela atualizada (Ctrl+Z desfaz).');
    };
  }
  window.docTableProperties = function () {
    const blk = curBlock();
    if (!blk || blk.type !== 'table') { alert('Clique numa tabela primeiro.'); return; }
    docTblProps(docState.activePage, docState.activeBlock, 0, 0, 'borders');
  };

  // ---------- imagens ----------
  const IMG_WRAPS = [['inline', 'Alinhado com o Texto'], ['square-left', 'Quadrado à Esquerda'], ['square-right', 'Quadrado à Direita'], ['tight', 'Justo'],
    ['top-bottom', 'Superior e Inferior'], ['behind', 'Atrás do Texto'], ['front', 'Na Frente do Texto'], ['fill', 'Preencher Largura']];
  const IMG_COLORS = [['orig', 'Original'], ['gray', 'Escala de cinza'], ['bw', 'Preto e branco'], ['16', '16 cores'], ['256', '256 cores']];
  const IMG_FRAMES = {
    none: { border_px: 0, radius_px: 0 },
    thin: { border_px: 1, border_color: '#000000', border_style: 'solid', radius_px: 0 },
    thick: { border_px: 6, border_color: '#ffffff', border_style: 'solid', radius_px: 0 },
    round: { border_px: 2, border_color: '#555555', border_style: 'solid', radius_px: 18 },
  };
  function imgUpdate(pIdx, bIdx, fn) {
    const blk = imgAt(pIdx, bIdx);
    if (!blk) return;
    pushUndo();
    fn(blk);
    markDirty();
    renderDocPages();
  }
  function imgDownload(blk) {
    bakeImgForExport(blk).then(b => {
      const a = document.createElement('a');
      a.href = b.data_url;
      const ext = /^data:image\/(png|jpeg|gif|webp)/i.exec(b.data_url || '');
      a.download = 'imagem_documento.' + (ext ? ext[1].replace('jpeg', 'jpg') : 'png');
      a.click();
    });
  }
  function imgReplace(pIdx, bIdx) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => imgUpdate(pIdx, bIdx, b => { b.data_url = rd.result; delete b.orig_data_url; b.color_mode = 'orig'; });
      rd.readAsDataURL(f);
    };
    inp.click();
  }
  function imgResetObj(b) {
    const abs = b.wrap === 'behind' || b.wrap === 'front';
    if (b.orig_data_url) b.data_url = b.orig_data_url;
    Object.assign(b, { color_mode: 'orig', opacity: 100, saturate: 100, brightness: 100, contrast: 100, rotate: 0, flip_x: false, flip_y: false, height_px: 0, x_px: abs ? 40 : 0, y_px: abs ? 40 : 0, z_index: null, border_px: 0, radius_px: 0 });
  }

  function showImageCtx(e, wrap) {
    const pIdx = Number(wrap.dataset.ipage), bIdx = Number(wrap.dataset.iblock);
    const blk = imgAt(pIdx, bIdx);
    if (!blk) return;
    docState.activePage = pIdx;
    docState.activeBlock = bIdx;
    window.getSelection()?.removeAllRanges();
    const m = ctxNewMenu();
    const up = fn => () => imgUpdate(pIdx, bIdx, fn);
    const mode = blk.wrap || 'top-bottom';
    ctxItem(m, { key: 'cut', icon: '✂', label: 'Recortar', hint: 'Ctrl+X', run: () => { docState.activePage = pIdx; docState.activeBlock = bIdx; window.docCut(); } });
    ctxItem(m, { key: 'copy', icon: '⧉', label: 'Copiar', hint: 'Ctrl+C', run: () => { docState.activePage = pIdx; docState.activeBlock = bIdx; window.docCopy(); } });
    ctxItem(m, { key: 'paste', icon: '📋', label: 'Colar depois da imagem', hint: 'Ctrl+V', keys: 'colar', run: () => { docState.activePage = pIdx; docState.activeBlock = bIdx; window.docPaste('normal'); } });
    ctxSep(m);
    ctxItem(m, { key: 'fmt', icon: '🖼', label: 'Formatar Imagem...', keys: 'propriedades ajustes brilho contraste opacidade borda tamanho', run: () => docImgProps(pIdx, bIdx) });
    ctxItem(m, {
      key: 'wrap', icon: '⧉', label: 'Disposição do Texto', keys: 'quebra contorno atras frente alinhado',
      sub: sub => IMG_WRAPS.forEach(([v, l]) => ctxItem(sub, { icon: v === mode ? '✓' : '', label: l, run: () => docSetImageWrap(pIdx, bIdx, v) })),
    });
    ctxItem(m, {
      key: 'size', icon: '⤡', label: 'Tamanho', keys: 'largura redimensionar',
      sub: sub => {
        [25, 50, 75, 100].forEach(p => ctxItem(sub, { icon: (blk.width_pct || 60) === p ? '✓' : '', label: `${p}% da largura`, run: up(b => { b.width_pct = p; }) }));
        ctxSep(sub);
        ctxItem(sub, { icon: '−', label: 'Diminuir 10%', run: up(b => { b.width_pct = Math.max(10, (b.width_pct || 60) - 10); }) });
        ctxItem(sub, { icon: '+', label: 'Aumentar 10%', run: up(b => { b.width_pct = Math.min(100, (b.width_pct || 60) + 10); }) });
        ctxItem(sub, { icon: '↺', label: 'Altura automática', run: up(b => { b.height_px = 0; }) });
      },
    });
    const rot = d => b => { let a = ((b.rotate || 0) + d) % 360; if (a > 180) a -= 360; if (a <= -180) a += 360; b.rotate = a; };
    ctxItem(m, {
      key: 'rot', icon: '⟳', label: 'Girar e Inverter', keys: 'rotacionar espelhar',
      sub: sub => {
        ctxItem(sub, { icon: '↻', label: 'Girar 90° à Direita', run: up(rot(90)) });
        ctxItem(sub, { icon: '↺', label: 'Girar 90° à Esquerda', run: up(rot(-90)) });
        ctxItem(sub, { icon: '⇄', label: 'Inverter Horizontalmente', run: up(b => { b.flip_x = !b.flip_x; }) });
        ctxItem(sub, { icon: '⇅', label: 'Inverter Verticalmente', run: up(b => { b.flip_y = !b.flip_y; }) });
      },
    });
    const zBase = b => (b.z_index != null ? b.z_index : (b.wrap === 'behind' ? 1 : (b.wrap === 'front' ? 12 : 6)));
    ctxItem(m, {
      key: 'order', icon: '⧈', label: 'Ordem', keys: 'camada frente tras mover acima abaixo',
      sub: sub => {
        ctxItem(sub, { icon: '⤒', label: 'Trazer para a Frente', run: up(b => { b.z_index = zBase(b) + 1; }) });
        ctxItem(sub, { icon: '⤓', label: 'Enviar para Trás', run: up(b => { b.z_index = Math.max(0, zBase(b) - 1); }) });
        ctxSep(sub);
        ctxItem(sub, { icon: '▲', label: 'Mover Bloco para Cima', run: () => docMoveBlock(pIdx, bIdx, -1) });
        ctxItem(sub, { icon: '▼', label: 'Mover Bloco para Baixo', run: () => docMoveBlock(pIdx, bIdx, 1) });
      },
    });
    ctxItem(m, {
      key: 'colors', icon: '🎨', label: 'Cores', keys: 'cinza preto branco paleta',
      sub: sub => IMG_COLORS.forEach(([v, l]) => ctxItem(sub, {
        icon: (blk.color_mode || 'orig') === v ? '✓' : '', label: l,
        run: () => { const b = imgAt(pIdx, bIdx); if (!b) return; pushUndo(); applyColorScale(b, v, () => { markDirty(); renderDocPages(); }); },
      })),
    });
    ctxItem(m, {
      key: 'frame', icon: '🔲', label: 'Moldura', keys: 'borda contorno cantos arredondados',
      sub: sub => {
        ctxItem(sub, { icon: '⬚', label: 'Sem Moldura', run: up(b => Object.assign(b, IMG_FRAMES.none)) });
        ctxItem(sub, { icon: '▫', label: 'Linha Fina Preta', run: up(b => Object.assign(b, IMG_FRAMES.thin)) });
        ctxItem(sub, { icon: '⬜', label: 'Borda Branca Grossa', run: up(b => Object.assign(b, IMG_FRAMES.thick)) });
        ctxItem(sub, { icon: '▢', label: 'Cantos Arredondados', run: up(b => Object.assign(b, IMG_FRAMES.round)) });
        ctxSep(sub);
        ctxItem(sub, { icon: '…', label: 'Mais Opções de Borda...', run: () => docImgProps(pIdx, bIdx, 'border') });
      },
    });
    ctxSep(m);
    ctxItem(m, { key: 'alt', icon: '💬', label: 'Texto Alternativo...', keys: 'descricao acessibilidade', run: () => docImgProps(pIdx, bIdx, 'alt') });
    ctxItem(m, { key: 'repl', icon: '🔁', label: 'Alterar Imagem...', keys: 'substituir trocar arquivo', run: () => imgReplace(pIdx, bIdx) });
    ctxItem(m, { key: 'save', icon: '💾', label: 'Salvar como Imagem...', keys: 'baixar download exportar png', run: () => imgDownload(blk) });
    ctxItem(m, { key: 'reset', icon: '↺', label: 'Redefinir Imagem', keys: 'reset original', run: up(imgResetObj) });
    ctxItem(m, { key: 'del', icon: '🗑', label: 'Excluir Imagem', keys: 'apagar remover', run: () => { const pg = docState.pages[pIdx]; if (!pg) return; pushUndo(); pg.blocks.splice(bIdx, 1); if (!pg.blocks.length) pg.blocks.push({ type: 'paragraph', align: 'left', runs: [{ text: '' }] }); docState.activeBlock = Math.max(0, bIdx - 1); markDirty(); renderDocPages(); } });
    ctxPlace(m, e.clientX, e.clientY);
  }

  // ---------- janela Formatar Imagem (com prévia numa mini página) ----------
  function docImgProps(pIdx, bIdx, tab) {
    const blk = imgAt(pIdx, bIdx);
    if (!blk) return;
    const KEYS = ['wrap', 'align', 'width_pct', 'height_px', 'x_px', 'y_px', 'z_index', 'opacity', 'saturate', 'brightness', 'contrast', 'rotate', 'flip_x', 'flip_y', 'color_mode', 'border_px', 'border_color', 'border_style', 'radius_px', 'alt'];
    const d = {};
    KEYS.forEach(k => { if (blk[k] !== undefined) d[k] = blk[k]; });
    const def = { wrap: 'top-bottom', align: 'center', width_pct: 60, height_px: 0, opacity: 100, saturate: 100, brightness: 100, contrast: 100, rotate: 0, color_mode: 'orig', border_px: 0, border_color: '#000000', border_style: 'solid', radius_px: 0, alt: '' };
    Object.keys(def).forEach(k => { if (d[k] === undefined || d[k] === null) d[k] = def[k]; });
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    const rng = (k, lbl, min, max, unit) => `<label>${lbl} <span><input type="range" min="${min}" max="${max}" data-k="${k}"> <b data-l="${k}"></b>${unit}</span></label>`;
    ov.innerHTML = `<div class="modal-box doc-prop-dlg">
      <div class="modal-head"><strong>🖼 Formatar Imagem</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="doc-prop-body">
        <div class="doc-prop-prev"><div class="doc-prop-prev-lbl">Prévia na página</div><div class="doc-prop-paper doc-prop-page" data-a="pv"></div>
          <div class="doc-prop-prev-lbl" data-a="pvnote"></div></div>
        <div class="doc-prop-ctl">
          <div class="doc-prop-tabs"><button data-tab="layout">Layout</button><button data-tab="adjust">Ajustes</button><button data-tab="border">Borda</button><button data-tab="alt">Texto alt.</button></div>
          <div class="doc-prop-pane" data-pane="layout">
            <div class="doc-prop-presets" data-a="wraps"></div>
            <label>Alinhamento <select data-k="align"><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></label>
            ${rng('width_pct', 'Largura', 10, 100, '%')}
            <label>Altura (px, 0 = automática) <input type="number" min="0" max="1000" data-k="height_px" style="width:80px"></label>
            <label>Posição X (px) <input type="number" min="-600" max="1200" data-k="x_px" style="width:80px"></label>
            <label>Posição Y (px) <input type="number" min="-600" max="1200" data-k="y_px" style="width:80px"></label>
            <label>Camada (Z) <input type="number" min="0" max="50" data-k="z_index" style="width:80px" placeholder="auto"></label>
          </div>
          <div class="doc-prop-pane" data-pane="adjust">
            ${rng('brightness', 'Brilho', 20, 200, '%')}${rng('contrast', 'Contraste', 20, 200, '%')}
            ${rng('saturate', 'Saturação', 0, 200, '%')}${rng('opacity', 'Opacidade', 5, 100, '%')}
            ${rng('rotate', 'Rotação', -180, 180, '°')}
            <div class="row" style="gap:6px;flex-wrap:wrap"><button class="mini-btn" data-a="r-90">↺ 90°</button><button class="mini-btn" data-a="r90">↻ 90°</button>
              <label class="chk"><input type="checkbox" data-k="flip_x"> Inverter ⇄</label><label class="chk"><input type="checkbox" data-k="flip_y"> Inverter ⇅</label></div>
            <label>Cores <select data-k="color_mode">${IMG_COLORS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
          </div>
          <div class="doc-prop-pane" data-pane="border">
            <div class="doc-prop-presets"><button data-f="none">⬚ Nenhuma</button><button data-f="thin">▫ Fina</button><button data-f="thick">⬜ Grossa branca</button><button data-f="round">▢ Arredondada</button></div>
            ${rng('border_px', 'Espessura', 0, 20, 'px')}
            <label>Cor <input type="color" data-k="border_color"></label>
            <label>Estilo <select data-k="border_style"><option value="solid">Contínua</option><option value="dashed">Tracejada</option><option value="dotted">Pontilhada</option><option value="double">Dupla</option></select></label>
            ${rng('radius_px', 'Cantos arredondados', 0, 80, 'px')}
          </div>
          <div class="doc-prop-pane" data-pane="alt">
            <label style="flex-direction:column;align-items:stretch">Descrição da imagem (leitores de tela / acessibilidade; vai no .docx)
              <textarea data-k="alt" rows="5" style="width:100%;box-sizing:border-box;margin-top:4px"></textarea></label>
          </div>
        </div>
      </div>
      <div class="row" style="gap:6px;justify-content:space-between;margin-top:10px;flex-wrap:wrap">
        <button class="mini-btn" data-a="reset">↺ Redefinir</button>
        <span class="row" style="gap:6px"><button class="mini-btn" data-a="cancel">Cancelar</button><button class="primary-btn" data-a="ok">OK</button></span>
      </div></div>`;
    document.body.appendChild(ov);
    const q = s => ov.querySelector(s);
    const qa = s => [...ov.querySelectorAll(s)];
    const close = () => ov.remove();
    q('[data-a="x"]').onclick = close;
    q('[data-a="cancel"]').onclick = close;
    const showTab = t => {
      qa('.doc-prop-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
      qa('.doc-prop-pane').forEach(p => { p.style.display = p.dataset.pane === t ? 'flex' : 'none'; });
    };
    qa('.doc-prop-tabs button').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
    showTab(tab || 'layout');

    const wrapsEl = q('[data-a="wraps"]');
    IMG_WRAPS.forEach(([v, l]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.w = v;
      b.textContent = l;
      b.onclick = () => {
        d.wrap = v;
        if (v === 'fill') d.width_pct = 100;
        else if ((v === 'square-left' || v === 'square-right' || v === 'tight') && d.width_pct > 65) d.width_pct = 40;
        if ((v === 'behind' || v === 'front') && d.x_px == null) { d.x_px = 40; d.y_px = 40; }
        sync();
      };
      wrapsEl.appendChild(b);
    });

    const sync = () => {
      qa('[data-k]').forEach(x => {
        const v = d[x.dataset.k];
        if (x.type === 'checkbox') x.checked = !!v;
        else x.value = v == null ? '' : String(v);
      });
      qa('[data-l]').forEach(x => { x.textContent = String(d[x.dataset.l]); });
      qa('[data-w]').forEach(b => b.classList.toggle('on', b.dataset.w === d.wrap));
      preview();
    };
    qa('[data-k]').forEach(x => {
      x.addEventListener('input', () => {
        const k = x.dataset.k;
        if (x.type === 'checkbox') d[k] = x.checked;
        else if (x.type === 'range' || x.type === 'number') d[k] = x.value === '' ? (k === 'z_index' ? null : 0) : Number(x.value);
        else d[k] = x.value;
        const l = q(`[data-l="${k}"]`);
        if (l) l.textContent = String(d[k]);
        preview();
      });
    });
    q('[data-a="r90"]').onclick = () => { d.rotate = ((d.rotate + 90 + 180) % 360) - 180; sync(); };
    q('[data-a="r-90"]').onclick = () => { d.rotate = ((d.rotate - 90 + 540) % 360) - 180; sync(); };
    qa('[data-f]').forEach(b => { b.onclick = () => { Object.assign(d, IMG_FRAMES[b.dataset.f]); sync(); }; });
    q('[data-a="reset"]').onclick = () => { const tmp = { wrap: d.wrap }; imgResetObj(tmp); Object.assign(d, tmp); d.alt = d.alt || ''; delete d.data_url; sync(); };

    function preview() {
      const pv = q('[data-a="pv"]');
      pv.innerHTML = '';
      const k = (pv.clientWidth || 260) / 600;
      const para = t => { const p = document.createElement('p'); p.textContent = t; return p; };
      const L = 'O texto do documento continua aqui para mostrar como ele fica ao redor da imagem. ';
      const holder = document.createElement('div');
      holder.className = 'doc-prop-imgwrap';
      const im = document.createElement('img');
      im.src = blk.orig_data_url && d.color_mode === 'orig' ? blk.orig_data_url : blk.data_url;
      const w = d.wrap;
      const abs = w === 'behind' || w === 'front';
      if (w === 'square-left' || w === 'tight') { holder.style.cssText = `float:left;width:${d.width_pct}%;margin:0 8px 4px 0`; im.style.width = '100%'; }
      else if (w === 'square-right') { holder.style.cssText = `float:right;width:${d.width_pct}%;margin:0 0 4px 8px`; im.style.width = '100%'; }
      else if (abs) { holder.style.cssText = `position:absolute;left:${(d.x_px || 0) * k}px;top:${(d.y_px || 0) * k}px;width:${d.width_pct}%;z-index:${w === 'behind' ? 0 : 3}`; im.style.width = '100%'; }
      else if (w === 'fill') { holder.style.cssText = 'width:100%'; im.style.width = '100%'; }
      else { holder.style.cssText = `text-align:${d.align || 'center'}`; im.style.width = d.width_pct + '%'; if (d.x_px || d.y_px) { holder.style.position = 'relative'; holder.style.left = (d.x_px || 0) * k + 'px'; holder.style.top = (d.y_px || 0) * k + 'px'; } }
      const cm = d.color_mode === 'gray' ? ' grayscale(1)' : (d.color_mode === 'bw' ? ' grayscale(1) contrast(6)' : '');
      im.style.opacity = String(d.opacity / 100);
      im.style.filter = `brightness(${d.brightness}%) contrast(${d.contrast}%) saturate(${d.saturate}%)${cm}`;
      im.style.transform = `rotate(${d.rotate}deg) scaleX(${d.flip_x ? -1 : 1}) scaleY(${d.flip_y ? -1 : 1})`;
      im.style.height = d.height_px ? d.height_px * k + 'px' : 'auto';
      im.style.objectFit = d.height_px ? 'fill' : '';
      im.style.border = d.border_px ? `${Math.max(1, d.border_px * k)}px ${d.border_style} ${d.border_color}` : '';
      im.style.borderRadius = d.radius_px ? d.radius_px * k + 'px' : '';
      im.style.boxSizing = 'border-box';
      holder.appendChild(im);
      const txt = [para(L + L), holder, para(L + L + L), para(L + L)];
      txt.forEach(x => { if (x.tagName === 'P') { x.style.position = 'relative'; x.style.zIndex = '1'; } });
      pv.append(...txt);
      q('[data-a="pvnote"]').textContent = (d.color_mode === '16' || d.color_mode === '256') ? 'Redução de cores aparece ao aplicar (OK).' : '';
    }
    sync();

    q('[data-a="ok"]').onclick = () => {
      close();
      pushUndo();
      const cmChanged = (blk.color_mode || 'orig') !== d.color_mode;
      KEYS.forEach(kk => { if (kk !== 'color_mode') { if (d[kk] === undefined) delete blk[kk]; else blk[kk] = d[kk]; } });
      if (!blk.alt) delete blk.alt;
      if (blk.z_index === 0 && !(blk.wrap === 'behind')) blk.z_index = null;
      const done = () => { markDirty(); renderDocPages(); if (window.setStatus) setStatus('Imagem atualizada (Ctrl+Z desfaz).'); };
      if (cmChanged) applyColorScale(blk, d.color_mode, done); else done();
    };
  }
  window.docImageProperties = function () {
    const blk = curBlock();
    if (!blk || blk.type !== 'image') { alert('Clique numa imagem primeiro.'); return; }
    docImgProps(docState.activePage, docState.activeBlock);
  };

  // ===================== Exibição: zoom, páginas lado a lado, modos de leitura/impressão/web =====================
  const DOC_VIEW_KEY = 'bt_doc_view';
  docState.viewZoom = 1;
  docState.viewMode = 'print';
  docState.pagesView = 'one';
  function docViewSave() {
    try { localStorage.setItem(DOC_VIEW_KEY, JSON.stringify({ z: docState.viewZoom, p: docState.pagesView, m: docState.viewMode === 'read' ? 'print' : docState.viewMode })); } catch (e) { /* ok */ }
  }
  function docSyncViewUi() {
    const host = $('doc-pages');
    if (host) {
      host.style.setProperty('--doc-zoom', String(docState.viewZoom));
      host.classList.toggle('view-side', docState.pagesView === 'side' || docState.viewMode === 'read');
      host.classList.toggle('view-multi', docState.pagesView === 'multi' && docState.viewMode !== 'read');
      host.classList.toggle('view-booklet', docState.pagesView === 'booklet' && docState.viewMode === 'print');
      host.classList.toggle('view-web', docState.viewMode === 'web');
    }
    const zl = $('doc-zoom-lbl');
    if (zl && document.activeElement !== zl) zl.value = Math.round(docState.viewZoom * 100) + '%';
    const rz = $('doc-read-zoom');
    if (rz) rz.textContent = Math.round(docState.viewZoom * 100) + '%';
    document.querySelectorAll('[data-docmode]').forEach(b => b.classList.toggle('on', b.dataset.docmode === docState.viewMode));
    document.querySelectorAll('[data-docpages]').forEach(b => b.classList.toggle('on', b.dataset.docpages === docState.pagesView));
    if ($('doc-view-marks')) $('doc-view-marks').checked = !!docState.showMarks;
    docLockEditing(docState.viewMode === 'read');
    if (typeof docApplyBooklet === 'function') docApplyBooklet();
  }
  // modo de leitura: nada é editável (volta ao sair)
  function docLockEditing(lock) {
    const host = $('doc-pages');
    if (!host) return;
    if (lock) {
      host.querySelectorAll('[contenteditable="true"]').forEach(el => { el.contentEditable = 'false'; el.dataset.readLock = '1'; });
    } else {
      host.querySelectorAll('[data-read-lock]').forEach(el => { el.contentEditable = 'true'; delete el.dataset.readLock; });
    }
  }
  window.docSetZoom = function (z, anchor) {
    const host = $('doc-pages');
    const old = docState.viewZoom || 1;
    const nz = Math.max(0.25, Math.min(4, Math.round(z * 100) / 100));
    let rel = null;
    if (host) {
      const r = host.getBoundingClientRect();
      const ax = anchor ? anchor.x - r.left : host.clientWidth / 2;
      const ay = anchor ? anchor.y - r.top : host.clientHeight / 2;
      rel = { ax, ay, x: (host.scrollLeft + ax) / old, y: (host.scrollTop + ay) / old };
    }
    docState.viewZoom = nz;
    docSyncViewUi();
    if (host && rel) {
      host.scrollLeft = rel.x * nz - rel.ax;
      host.scrollTop = rel.y * nz - rel.ay;
    }
    docViewSave();
  };
  window.docZoomBy = function (f, anchor) { window.docSetZoom((docState.viewZoom || 1) * f, anchor); };
  window.docSetZoomPct = function (v, inp) {
    if (inp && inp.dataset.cancel) { delete inp.dataset.cancel; docSyncViewUi(); return; }
    const n = parseFloat(String(v).replace(',', '.').replace(/[^\d.]/g, ''));
    if (!(n > 0)) { docSyncViewUi(); return; }
    window.docSetZoom(n / 100);
    if (inp) inp.value = Math.round(docState.viewZoom * 100) + '%';
  };
  // ajusta à janela: largura da página, página inteira, ou N páginas lado a lado
  window.docZoomFit = function (kind) {
    const host = $('doc-pages');
    const sheet = host && host.querySelector('.doc-sheet');
    if (!host || !sheet) return;
    const z = docState.viewZoom || 1;
    const sw = sheet.getBoundingClientRect().width / z;
    const sh = sheet.getBoundingClientRect().height / z;
    const availW = host.clientWidth - 48;
    const availH = host.clientHeight - 40;
    const cols = (docState.pagesView === 'side' || docState.pagesView === 'booklet' || docState.viewMode === 'read') ? 2 : 1;
    let nz;
    if (kind === 'page') nz = Math.min((availW - (cols - 1) * 22) / (sw * cols), availH / sh);
    else nz = (availW - (cols - 1) * 22) / (sw * cols);
    window.docSetZoom(nz);
  };
  window.docSetPagesView = function (v) {
    docState.pagesView = v || 'one';
    docSyncViewUi();
    if (v === 'side' || v === 'booklet') setTimeout(() => window.docZoomFit('page'), 30);
    docViewSave();
  };
  let _docReadPrev = null;
  window.docSetViewMode = function (mode) {
    const ws = $('doc-workspace');
    const pane = $('ed-pane-doc');
    const prev = docState.viewMode;
    if (mode === 'read' && prev !== 'read') _docReadPrev = { z: docState.viewZoom, side: ws ? !ws.classList.contains('no-sidebar') : true };
    docState.viewMode = mode || 'print';
    if (pane) pane.classList.toggle('doc-reading', docState.viewMode === 'read');
    let bar = $('doc-read-bar');
    if (docState.viewMode === 'read') {
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'doc-read-bar';
        bar.className = 'doc-read-bar';
        bar.innerHTML = `<strong>📖 Modo de Leitura</strong>
          <button class="mini-btn" onclick="docReadPage(-1)" title="Páginas anteriores (←, PageUp)">◀</button>
          <button class="mini-btn" onclick="docReadPage(1)" title="Próximas páginas (→, PageDown, Espaço)">▶</button>
          <span class="doc-read-sep"></span>
          <button class="mini-btn" onclick="docZoomBy(1/1.1)">−</button><span id="doc-read-zoom">100%</span><button class="mini-btn" onclick="docZoomBy(1.1)">+</button>
          <button class="mini-btn" onclick="docZoomFit('page')" title="Ajustar páginas à tela">Ajustar</button>
          <select id="doc-read-theme" onchange="docSetReadTheme(this.value)" title="Cor da página">
            <option value="light">Página clara</option><option value="sepia">Sépia</option><option value="dark">Noturno</option>
          </select>
          <button class="mini-btn" onclick="docSetViewMode('print')" title="Voltar à edição (Esc)">✕ Sair</button>`;
        pane.appendChild(bar);
      }
      let th = 'light';
      try { th = localStorage.getItem('bt_doc_read_theme') || 'light'; } catch (e) { /* ok */ }
      $('doc-read-theme').value = th;
      window.docSetReadTheme(th);
      bar.style.display = 'flex';
      setTimeout(() => window.docZoomFit('page'), 40);
    } else {
      if (bar) bar.style.display = 'none';
      if (prev === 'read' && _docReadPrev) { docState.viewZoom = _docReadPrev.z; _docReadPrev = null; }
    }
    docSyncViewUi();
    docViewSave();
  };
  window.docSetReadTheme = function (th) {
    const pane = $('ed-pane-doc');
    if (!pane) return;
    pane.classList.remove('read-sepia', 'read-dark');
    if (th === 'sepia' || th === 'dark') pane.classList.add('read-' + th);
    try { localStorage.setItem('bt_doc_read_theme', th); } catch (e) { /* ok */ }
  };
  window.docReadPage = function (dir) {
    const host = $('doc-pages');
    if (!host) return;
    const sheets = [...host.querySelectorAll('.doc-sheet')];
    if (!sheets.length) return;
    const top = host.getBoundingClientRect().top;
    // primeira página visível
    let idx = sheets.findIndex(s => s.getBoundingClientRect().bottom > top + 30);
    if (idx < 0) idx = 0;
    const step = host.classList.contains('view-side') ? 2 : 1;
    const target = sheets[Math.max(0, Math.min(sheets.length - 1, idx + dir * step))];
    host.scrollTop += target.getBoundingClientRect().top - top - 16;
  };
  // painel lateral recolhível (fica uma faixa estreita à direita)
  window.docToggleSideCollapse = function (force) {
    const ws = $('doc-workspace');
    if (!ws) return;
    const col = typeof force === 'boolean' ? force : !ws.classList.contains('side-collapsed');
    ws.classList.toggle('side-collapsed', col);
    const b = document.querySelector('.doc-side-collapse-btn');
    if (b) b.textContent = col ? '«' : '»';
    try { localStorage.setItem('bt_doc_side_col', col ? '1' : '0'); } catch (e) { /* ok */ }
  };
  (function docInitView() {
    const host = $('doc-pages');
    if (!host) { setTimeout(docInitView, 400); return; }
    try {
      const v = JSON.parse(localStorage.getItem(DOC_VIEW_KEY) || 'null');
      if (v) { docState.viewZoom = Math.max(0.25, Math.min(4, Number(v.z) || 1)); docState.pagesView = v.p || 'one'; docState.viewMode = v.m === 'web' ? 'web' : 'print'; }
      if (localStorage.getItem('bt_doc_side_col') === '1') window.docToggleSideCollapse(true);
    } catch (e) { /* ok */ }
    docSyncViewUi();
    // páginas redesenhadas durante a leitura continuam travadas
    new MutationObserver(() => { if (docState.viewMode === 'read') docLockEditing(true); }).observe(host, { childList: true, subtree: true });
    host.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      window.docZoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, { x: e.clientX, y: e.clientY });
    }, { passive: false });
    // modo de leitura: sem edição, setas/PageUp/PageDown viram página, Esc sai
    host.addEventListener('beforeinput', e => { if (docState.viewMode === 'read') e.preventDefault(); }, true);
    host.addEventListener('paste', e => { if (docState.viewMode === 'read') e.preventDefault(); }, true);
    host.addEventListener('drop', e => { if (docState.viewMode === 'read') e.preventDefault(); }, true);
    document.addEventListener('keydown', e => {
      if (docState.viewMode !== 'read') return;
      const pane = $('ed-pane-doc');
      if (!pane || pane.offsetParent === null) return;
      if (e.target.closest && e.target.closest('input, select, textarea')) return;
      if (e.key === 'Escape') { e.preventDefault(); window.docSetViewMode('print'); }
      else if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); window.docReadPage(1); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); window.docReadPage(-1); }
      else if (!e.ctrlKey && !e.metaKey && e.key.length === 1) e.preventDefault();
      else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter') e.preventDefault();
    }, true);
  })();
  // ===================== Exportar PDF: normal, brochura (livreto), 2 por folha; opções do arquivo =====================
  // Mesma regra de imposição do servidor: completa até múltiplo de 4 com páginas em branco no fim.
  function docBookletOrder(n) {
    const total = Math.max(4, Math.ceil(n / 4) * 4);
    const sides = [];
    for (let k = 0; k < total / 4; k++) {
      sides.push([total - 2 * k, 2 * k + 1]);
      sides.push([2 * k + 2, total - 2 * k - 1]);
    }
    return { total, sides };
  }
  window._docBookletOrder = docBookletOrder;
  function docParseRange(spec, n) {
    const s = String(spec || '').trim();
    if (!s) return Array.from({ length: n }, (_, i) => i);
    const out = [];
    s.split(/[,;\s]+/).forEach(part => {
      const m = /^(\d*)-(\d*)$/.exec(part);
      if (m && (m[1] || m[2])) {
        let a = parseInt(m[1] || '1', 10), b = parseInt(m[2] || String(n), 10);
        if (a > b) [a, b] = [b, a];
        for (let i = a; i <= b; i++) if (i >= 1 && i <= n) out.push(i - 1);
      } else if (/^\d+$/.test(part)) {
        const i = parseInt(part, 10);
        if (i >= 1 && i <= n) out.push(i - 1);
      }
    });
    return out.length ? out : Array.from({ length: n }, (_, i) => i);
  }
  const PDF_OPTS_KEY = 'bt_doc_pdf_opts';

  async function docExportPdfRun(opts) {
    const docPayload = await prepareDocForExport();
    const r = await fetch('/api/doc/export-pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc: docPayload, name: docState.name, options: opts }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.message || ('HTTP ' + r.status));
    }
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const suf = opts.layout === 'booklet' ? '_brochura' : (opts.layout === 'nup2' ? '_2porfolha' : '');
    a.download = (docState.name || 'documento').replace(/\.(docx|btdoc)$/i, '') + suf + '.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // Motor do PDF: "fiel" (navegador sem janela no servidor) ou "simples" (PDF de texto do Studio)
  let _pdfEngine = null;
  async function docPdfEngine(force) {
    if (_pdfEngine && !force) return _pdfEngine;
    try {
      const r = await fetch('/api/doc/pdf-engine', { cache: 'no-store' });
      _pdfEngine = await r.json();
    } catch (e) { _pdfEngine = { ok: false, engine: 'simples', hint: '' }; }
    return _pdfEngine;
  }
  const blobToDataUrl = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });

  // PDF fiel: as folhas já montadas (mesma ordem da brochura) vão para o servidor, que imprime
  // com Chrome/Edge/Chromium sem janela. Imagens viram data: (o navegador do servidor não acessa a rede).
  async function docExportPdfFiel(opts, onStep) {
    const step = t => { if (onStep) onStep(t); };
    step('Montando as folhas…');
    await new Promise(r => setTimeout(r, 20));
    const b = docBuildPrintSheets(opts);
    if (!b) throw new Error('documento vazio');
    const imgs = [...b.root.querySelectorAll('img')];
    for (const im of imgs) {
      const src = im.getAttribute('src') || '';
      if (!src || src.startsWith('data:')) continue;
      try { im.setAttribute('src', await blobToDataUrl(await (await fetch(src)).blob())); }
      catch (e) { im.removeAttribute('src'); }
    }
    const fams = new Set();
    const host = $('doc-pages');
    [...(host ? host.querySelectorAll('.doc-sheet, .doc-sheet *') : [])].slice(0, 4000).forEach(el => {
      const ff = el.style && el.style.fontFamily ? el.style.fontFamily : (el.classList.contains('doc-sheet') ? getComputedStyle(el).fontFamily : '');
      ff.split(',').forEach(f => { f = f.trim().replace(/^["']|["']$/g, ''); if (f && !/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|inherit|initial)$/i.test(f)) fams.add(f); });
    });
    const css = `@page { size: ${b.paperW}mm ${b.paperH}mm; margin: 0; }
      html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; height: auto !important; min-height: 0 !important; display: block !important; }
      #doc-print-root { display: block !important; }
      ${b.css}`;
    const postJson = async (url, data) => {
      const rr = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!rr.ok) {
        const j = await rr.json().catch(() => ({}));
        const err = new Error(j.message || ('HTTP ' + rr.status));
        err.missingBrowser = !!j.missing_browser;
        throw err;
      }
      return rr;
    };
    // sobe as folhas em partes de ~16 MB (livros com imagens passam do limite de um pedido só)
    const job = (await (await postJson('/api/doc/export-pdf-fiel/start', {})).json()).job;
    const sides = [...b.root.children];
    const LIMIT = 16 * 1024 * 1024;
    const parts = [];
    let cur = '';
    sides.forEach(s => {
      const h = s.outerHTML;
      if (cur && cur.length + h.length > LIMIT) { parts.push(cur); cur = ''; }
      cur += h;
    });
    if (cur) parts.push(cur);
    for (let i = 0; i < parts.length; i++) {
      step(`Enviando parte ${i + 1} de ${parts.length}…`);
      await postJson('/api/doc/export-pdf-fiel/part', { job, html: parts[i] });
    }
    step(`Gerando o PDF (${sides.length} página(s) de PDF)…`);
    const r = await postJson('/api/doc/export-pdf-fiel', { job, css, fonts: [...fams], name: docState.name, options: opts });
    step('Baixando o PDF…');
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const suf = opts.layout === 'booklet' ? '_brochura' : (opts.layout === 'nup2' ? '_2porfolha' : '');
    a.download = (docState.name || 'documento').replace(/\.(docx|btdoc)$/i, '') + suf + '.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // Impressão fiel à tela (imagens, fontes, cores): monta as folhas na ordem pedida e abre a impressão
  // do navegador ("Salvar como PDF" gera um PDF pesquisável com tudo o que aparece na tela).
  // Tabela canônica de papéis em mm [largura, altura] (retrato).
  // Espelhada em doc_editor.py (PAPER_PRESETS) e ui/pixel_editor.js — manter os 3 iguais.
  // Chave "Oficio" sem acento, igual ao Python (o servidor valida o paper do .btpic v2
  // contra essa tabela); o rótulo exibido na UI continua "Ofício".
  const PAPER_PRESETS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], Oficio: [216, 330] };
  const DOC_DEFAULT_DPI = 150;
  // mm é o mestre: px = mm / 25.4 * DPI
  function docMmToPx(mm, dpi) { return (Number(mm) || 0) / 25.4 * (Number(dpi) || DOC_DEFAULT_DPI); }
  function docPaperPx(paper, dpi, orientation) {
    const mm = PAPER_PRESETS[paper];
    if (!mm) return null;
    let [w, h] = mm;
    if (orientation === 'landscape') [w, h] = [h, w];
    const d = Number(dpi) || DOC_DEFAULT_DPI;
    return { w: Math.round(docMmToPx(w, d)), h: Math.round(docMmToPx(h, d)) };
  }
  window._docPaperPresets = PAPER_PRESETS; // testes
  window._docMmToPx = docMmToPx; // testes
  window._docPaperPx = docPaperPx; // testes
  const PAPER_MM = { A4: [297, 210], A3: [420, 297], Letter: [279.4, 215.9], Tabloid: [431.8, 279.4], A5: [210, 148] };
  // Monta as folhas (normal, brochura ou 2 por folha). Devolve { root, css } com o CSS das folhas
  // sem o @media print, para servir tanto à impressão do navegador quanto ao PDF fiel do servidor.
  function docBuildPrintSheets(opts) {
    const host = $('doc-pages');
    const all = host ? [...host.querySelectorAll(':scope > .doc-sheet')] : [];
    if (!all.length) return null;
    let order = docParseRange(opts.pages, all.length).map(i => all[i]);
    if (opts.covers && !String(opts.pages || '').trim() && docHasCovers()) order = docWithCovers(order, opts);
    const pxmm = 96 / 25.4;
    const sz = s => ({ w: parseFloat(s.style.width) || s.offsetWidth, h: Math.max(parseFloat(s.style.minHeight) || 0, s.getBoundingClientRect().height / (docState.viewZoom || 1)) });
    const clone = s => {
      const c = s.cloneNode(true);
      c.querySelectorAll('[contenteditable]').forEach(e => e.removeAttribute('contenteditable'));
      c.querySelectorAll('.doc-img-toolbar, .doc-tbl-toolbar').forEach(e => e.remove());
      c.querySelectorAll('.active').forEach(e => e.classList.remove('active'));
      c.querySelectorAll('td, th').forEach(e => { ['borderTop', 'borderBottom', 'borderLeft', 'borderRight'].forEach(k => { if (/dashed rgba\(127, 127, 127/.test(e.style[k])) e.style[k] = 'none'; }); });
      c.style.boxShadow = 'none';
      c.style.margin = '0';
      c.style.borderRadius = '0';
      return c;
    };
    let paperW, paperH;
    const sides = [];
    if (opts.layout === 'booklet' || opts.layout === 'nup2') {
      if (opts.sheet === 'double') {
        const base = { A4: 'A3', A5: 'A4', Letter: 'Tabloid' }[docState.pageSize] || 'A3';
        [paperW, paperH] = PAPER_MM[base];
      } else [paperW, paperH] = PAPER_MM[opts.sheet] || PAPER_MM.A4;
      const n = order.length;
      const pairs = opts.layout === 'booklet' ? docBookletOrder(n).sides : Array.from({ length: Math.ceil(n / 2) }, (_, k) => [2 * k + 1, 2 * k + 2]);
      pairs.forEach(p => sides.push(p.map(x => (x <= n ? order[x - 1] : null))));
    } else {
      const f = sz(order[0]);
      paperW = 210; paperH = 297;
      if (docState.pageSize === 'A5') { paperW = 148; paperH = 210; } else if (docState.pageSize === 'Letter') { paperW = 215.9; paperH = 279.4; }
      if (f.w > f.h) [paperW, paperH] = [paperH, paperW];
      order.forEach(s => sides.push([s]));
    }
    const gut = Math.max(0, Math.min(40, Number(opts.gutter_mm) || 0));
    const root = document.createElement('div');
    root.id = 'doc-print-root';
    const css = `#doc-print-root, #doc-print-root * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .dp-side { width: ${paperW}mm; height: ${paperH}mm; display: flex; position: relative; overflow: hidden; break-after: page; page-break-after: always; background: #fff; }
        .dp-side:last-child { break-after: auto; page-break-after: auto; }
        .dp-half { height: 100%; display: flex; align-items: center; overflow: hidden; }
        .dp-fold { position: absolute; left: 50%; width: 0; border-left: 0.3mm dashed #888; height: 6mm; }
        ${opts.grayscale ? '#doc-print-root .doc-sheet { filter: grayscale(1); }' : ''}`;
    sides.forEach(list => {
      const side = document.createElement('div');
      side.className = 'dp-side';
      const halves = list.length === 1 ? [{ s: list[0], w: paperW, just: 'center' }] :
        [{ s: list[0], w: (paperW - gut) / 2, just: 'flex-end' }, { s: list[1], w: (paperW - gut) / 2, just: 'flex-start' }];
      halves.forEach((hv, k) => {
        const h = document.createElement('div');
        h.className = 'dp-half';
        h.style.width = hv.w + 'mm';
        h.style.justifyContent = hv.just;
        if (k === 1) h.style.marginLeft = gut + 'mm';
        if (hv.s) {
          const d = sz(hv.s);
          const z = Math.min((hv.w * pxmm) / d.w, (paperH * pxmm) / d.h);
          const c = clone(hv.s);
          c.style.zoom = String(z);
          c.style.height = d.h + 'px';
          c.style.overflow = 'hidden';
          h.appendChild(c);
        }
        side.appendChild(h);
      });
      if (list.length === 2 && opts.fold_marks) {
        const t = document.createElement('div'); t.className = 'dp-fold'; t.style.top = '0';
        const b = document.createElement('div'); b.className = 'dp-fold'; b.style.bottom = '0';
        side.append(t, b);
      }
      root.appendChild(side);
    });
    return { root, css, paperW, paperH };
  }

  function docPrintLayout(opts) {
    const b = docBuildPrintSheets(opts);
    if (!b) return;
    const { root, paperW, paperH } = b;
    const style = document.createElement('style');
    style.id = 'doc-print-style';
    style.textContent = `@page { size: ${paperW}mm ${paperH}mm; margin: 0; }
      #doc-print-root { display: none; }
      @media print {
        body > *:not(#doc-print-root) { display: none !important; }
        html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; height: auto !important; }
        #doc-print-root { display: block !important; }
        ${b.css}
      }`;
    document.getElementById('doc-print-root')?.remove();
    document.getElementById('doc-print-style')?.remove();
    document.head.appendChild(style);
    document.body.appendChild(root);
    const done = () => { root.remove(); style.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 60);
  }
  window._docPrintLayout = docPrintLayout;
  window._docBuildPrintSheets = docBuildPrintSheets; // testes

  window.docExportPdf = function () {
    const host = $('doc-pages');
    const nPages = host ? host.querySelectorAll(':scope > .doc-sheet').length : docState.pages.length;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PDF_OPTS_KEY) || '{}') || {}; } catch (e) { /* ok */ }
    const o = Object.assign({ engine: 'auto', layout: 'normal', sheet: 'A4', gutter_mm: 0, fold_marks: true, pages: '', compress: 'fast', grayscale: false, bookmarks: true, open_two: false, title: '', author: '', subject: '', keywords: '' }, saved);
    o.pages = '';
    o.covers = !!docState.coverOpts.pdf;
    o.blank_inside = docState.coverOpts.blank_inside !== false;
    if (!o.title) o.title = (docState.name || '').replace(/\.(docx|btdoc)$/i, '');
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    ov.innerHTML = `<div class="modal-box doc-prop-dlg doc-pdf-dlg">
      <div class="modal-head"><strong>📄 Exportar PDF</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="doc-prop-body">
        <div class="doc-prop-ctl">
          <div class="doc-pdf-layouts">
            <label class="doc-pdf-lay"><input type="radio" name="pdflay" value="normal"><b>📄 Normal</b><span>Uma página do documento por página do PDF.</span></label>
            <label class="doc-pdf-lay"><input type="radio" name="pdflay" value="booklet"><b>📖 Brochura (livreto)</b><span>Para imprimir frente e verso, dobrar ao meio e grampear pelo centro.</span></label>
            <label class="doc-pdf-lay"><input type="radio" name="pdflay" value="nup2"><b>▯▯ 2 páginas por folha</b><span>Páginas em sequência, duas lado a lado (economiza papel).</span></label>
          </div>
          <div data-a="sheetopts" class="doc-pdf-grid">
            <label>Folha <select data-k="sheet">
              <option value="A4">A4 deitada (cada página vira A5)</option>
              <option value="A3">A3 deitada (cada página fica A4)</option>
              <option value="Letter">Carta deitada</option>
              <option value="double">Dobro do tamanho do documento (sem reduzir)</option>
            </select></label>
            <label>Margem central (lombada) <span><input type="number" min="0" max="40" step="1" data-k="gutter_mm" style="width:60px"> mm</span></label>
            <label class="chk"><input type="checkbox" data-k="fold_marks"> Marcas de dobra no centro</label>
          </div>
          <label>Páginas <input data-k="pages" placeholder="todas (ou ex.: 1-8, 12)" style="width:170px"></label>
          <div data-a="coveropts" class="doc-pdf-grid" style="display:none">
            <label class="chk"><input type="checkbox" data-k="covers"> 📕 Incluir capa e contracapa</label>
            <label class="chk"><input type="checkbox" data-k="blank_inside"> Verso da capa e da contracapa em branco</label>
          </div>
          <details class="doc-pdf-more" open><summary>Arquivo PDF</summary>
            <div class="doc-pdf-grid">
              <label>Compactação <select data-k="compress">
                <option value="none">Sem compactação (maior, máxima compatibilidade)</option>
                <option value="fast">Padrão (rápida)</option>
                <option value="max">Máxima (menor arquivo)</option>
              </select></label>
              <label class="chk"><input type="checkbox" data-k="grayscale"> Tons de cinza (impressora P&amp;B)</label>
              <label class="chk"><input type="checkbox" data-k="bookmarks"> Marcadores a partir dos títulos (sumário lateral do leitor)</label>
              <label class="chk"><input type="checkbox" data-k="open_two"> Abrir mostrando duas páginas</label>
              <label>Título <input data-k="title" style="width:200px"></label>
              <label>Autor <input data-k="author" style="width:200px"></label>
              <label>Assunto <input data-k="subject" style="width:200px"></label>
              <label>Palavras-chave <input data-k="keywords" style="width:200px" placeholder="separadas por vírgula"></label>
            </div>
          </details>
        </div>
        <div class="doc-prop-prev">
          <div class="doc-prop-prev-lbl">Como vai sair</div>
          <div class="doc-pdf-explain" data-a="explain"></div>
        </div>
      </div>
      <div class="doc-pdf-note" data-a="engine-note">⏳ Verificando o motor de PDF…</div>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap;align-items:center">
        <label style="margin-right:auto;font-size:12.5px;display:flex;gap:6px;align-items:center">Motor
          <select data-k="engine" title="Fiel: igual à tela (imagens, fontes, cores), gerado por um Chrome/Edge/Chromium sem janela no servidor. Simples: PDF de texto do Studio, funciona em qualquer lugar.">
            <option value="auto">Automático (fiel quando possível)</option>
            <option value="fiel">Fiel à tela</option>
            <option value="simples">Simples (só texto)</option>
          </select></label>
        <button class="mini-btn" data-a="cancel">Cancelar</button>
        <button class="mini-btn" data-a="print" title="Abre a impressão do navegador com as folhas já montadas (imprimir direto ou Salvar como PDF)">🖨 Imprimir…</button>
        <button class="primary-btn" data-a="ok">📄 Exportar PDF</button>
      </div></div>`;
    document.body.appendChild(ov);
    const q = s => ov.querySelector(s);
    const close = () => ov.remove();
    q('[data-a="x"]').onclick = close;
    q('[data-a="cancel"]').onclick = close;
    ov.querySelectorAll('[name="pdflay"]').forEach(r => { r.checked = r.value === o.layout; });
    ov.querySelectorAll('[data-k]').forEach(x => {
      const v = o[x.dataset.k];
      if (x.type === 'checkbox') x.checked = !!v; else x.value = v == null ? '' : String(v);
    });
    const read = () => {
      o.layout = (ov.querySelector('[name="pdflay"]:checked') || {}).value || 'normal';
      ov.querySelectorAll('[data-k]').forEach(x => { o[x.dataset.k] = x.type === 'checkbox' ? x.checked : (x.type === 'number' ? Number(x.value) || 0 : x.value); });
    };
    const box = (p, n, cls) => `<div class="doc-pdf-pg ${p > n ? 'blank' : ''} ${cls || ''}">${p > n ? 'em<br>branco' : p}</div>`;
    const explain = () => {
      read();
      q('[data-a="sheetopts"]').style.display = o.layout === 'normal' ? 'none' : '';
      q('[data-a="coveropts"]').style.display = docHasCovers() ? '' : 'none';
      ov.querySelectorAll('.doc-pdf-lay').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
      const sel = docParseRange(o.pages, nPages);
      const coverN = (o.covers && docHasCovers() && !String(o.pages || '').trim()) ? docCoverPageCount(o) : 0;
      const n = sel.length + coverN;
      const ex = q('[data-a="explain"]');
      if (o.layout === 'booklet') {
        const { total, sides } = docBookletOrder(n);
        const blanks = total - n;
        let sheetsHtml = '';
        sides.slice(0, 6).forEach((p, i) => {
          sheetsHtml += `<div class="doc-pdf-side"><div class="doc-pdf-cap">Folha ${Math.floor(i / 2) + 1} · ${i % 2 ? 'verso' : 'frente'}</div><div class="doc-pdf-pair">${box(p[0], n)}${box(p[1], n)}</div></div>`;
        });
        if (sides.length > 6) sheetsHtml += `<div class="doc-pdf-cap" style="align-self:center">… mais ${sides.length - 6} lados</div>`;
        ex.innerHTML = `<p><b>${n}</b> página(s)${coverN ? ` (com ${coverN} da capa/contracapa)` : ''}${blanks ? ` + <b>${blanks}</b> em branco ${coverN && docState.covers.back ? 'antes da contracapa' : 'no fim'} (a brochura precisa de múltiplos de 4)` : ''} = <b>${total}</b> páginas em <b>${total / 4}</b> folha(s) de papel, impressas frente e verso.</p>
          <div class="doc-pdf-sides">${sheetsHtml}</div>
          <ol class="doc-pdf-steps">
            <li>Imprima <b>frente e verso</b>, virando pela <b>borda curta</b> (o PDF já pede isso à impressora). Sem duplex automático: imprima as páginas ímpares do PDF, recoloque o maço e imprima as pares.</li>
            <li>Deixe em <b>tamanho real / 100%</b> (não "ajustar à página").</li>
            <li>Empilhe as folhas na ordem (folha 1 por fora), <b>dobre ao meio</b> e <b>grampeie na dobra</b>.</li>
          </ol>
          <p class="doc-pdf-why">Por que a ordem é assim? Cada folha leva 4 páginas: na frente a última e a primeira (${total} | 1), no verso a 2ª e a penúltima (2 | ${total - 1}), e assim por diante até o miolo. Dobradas juntas, as páginas ficam em sequência.</p>
          ${n > 48 ? '<p class="doc-pdf-why">⚠ Muitas páginas para um só caderno: acima de ~12 folhas a dobra fica grossa e as páginas do miolo "avançam". Considere dividir em partes (use o campo Páginas).</p>' : ''}`;
      } else if (o.layout === 'nup2') {
        const sides = Math.ceil(n / 2);
        let html = '';
        for (let k = 0; k < Math.min(sides, 6); k++) html += `<div class="doc-pdf-side"><div class="doc-pdf-cap">Página ${k + 1} do PDF</div><div class="doc-pdf-pair">${box(2 * k + 1, n)}${box(2 * k + 2, n)}</div></div>`;
        ex.innerHTML = `<p><b>${n}</b> página(s) em <b>${sides}</b> página(s) de PDF, duas lado a lado, em sequência.</p><div class="doc-pdf-sides">${html}</div>`;
      } else {
        ex.innerHTML = `<p><b>${n}</b> página(s), uma por página do PDF, no tamanho do documento.</p>
          <div class="doc-pdf-sides">${sel.slice(0, 8).map(i => `<div class="doc-pdf-pair">${box(i + 1, nPages + 1)}</div>`).join('')}</div>`;
      }
    };
    ov.querySelectorAll('input, select').forEach(x => x.addEventListener('input', explain));
    ov.querySelectorAll('[name="pdflay"]').forEach(x => x.addEventListener('change', explain));
    explain();
    const persist = () => {
      const keep = { ...o }; delete keep.pages; delete keep.title; delete keep.covers; delete keep.blank_inside;
      try { localStorage.setItem(PDF_OPTS_KEY, JSON.stringify(keep)); } catch (e) { /* ok */ }
      if (docHasCovers() && (docState.coverOpts.pdf !== !!o.covers || docState.coverOpts.blank_inside !== !!o.blank_inside)) {
        docState.coverOpts.pdf = !!o.covers; docState.coverOpts.blank_inside = !!o.blank_inside;
        if (window.docSyncCoverRibbon) window.docSyncCoverRibbon();
      }
    };
    let eng = null;
    const engineNote = () => {
      const note = q('[data-a="engine-note"]');
      if (!note || !eng) return;
      const want = (q('[data-k="engine"]') || {}).value || 'auto';
      if (want === 'simples') {
        note.innerHTML = '🔎 <b>PDF simples</b>: texto pesquisável e copiável, marcadores e metadados, com fontes padrão e <b>sem imagens</b> (nem a capa). Funciona em qualquer instalação.';
      } else if (eng.ok) {
        note.innerHTML = `✅ <b>PDF fiel à tela</b> com o <b>${eng.browser}</b> (sem janela): imagens, fontes, cores e bordas como você vê, texto pesquisável, na mesma ordem de ${o.layout === 'booklet' ? 'brochura' : 'páginas'} mostrada acima. As fontes usadas são as instaladas no computador que roda o Studio (e as importadas no app).`;
      } else {
        note.innerHTML = `⚠ Nenhum Chrome, Edge ou Chromium encontrado no computador que roda o Studio, então o PDF sai <b>simples</b> (texto, sem imagens).${want === 'fiel' ? ' <b>O modo Fiel não vai funcionar.</b>' : ''} ${eng.hint ? 'Para o PDF fiel: <code>' + eng.hint.replace(/</g, '&lt;') + '</code>. ' : ''}Enquanto isso, <b>🖨 Imprimir…</b> → <i>Salvar como PDF</i> também sai igual à tela.`;
      }
    };
    docPdfEngine(true).then(e => { eng = e; engineNote(); });
    q('[data-k="engine"]').addEventListener('change', engineNote);
    ov.querySelectorAll('[name="pdflay"]').forEach(x => x.addEventListener('change', engineNote));
    q('[data-a="ok"]').onclick = async () => {
      read(); persist();
      const b = q('[data-a="ok"]');
      b.disabled = true; b.textContent = 'Gerando…';
      const e0 = eng || await docPdfEngine();
      try {
        let msg = 'PDF exportado.';
        if (o.engine === 'simples' || (o.engine === 'auto' && !e0.ok)) {
          await docExportPdfRun(o);
          if (o.engine === 'auto') msg = 'PDF simples exportado (sem Chrome/Edge/Chromium no servidor).';
          if (o.covers && docHasCovers()) msg += ' A capa só sai no PDF fiel.';
        } else {
          try { await docExportPdfFiel(o, t => { b.textContent = t; if (window.setStatus) setStatus(t); }); msg = 'PDF fiel exportado.'; }
          catch (err) {
            if (o.engine === 'auto' && err.missingBrowser) { await docExportPdfRun(o); msg = 'PDF simples exportado (sem navegador no servidor).'; }
            else throw err;
          }
        }
        close();
        if (window.setStatus) setStatus(msg);
      } catch (e) { alert('Não deu para exportar PDF: ' + e.message); b.disabled = false; b.textContent = '📄 Exportar PDF'; }
    };
    q('[data-a="print"]').onclick = () => { read(); persist(); close(); docPrintLayout(o); };
  };

  // ---------- Visualização "Livreto" no Layout de Impressão: folhas na ordem de impressão ----------
  function docApplyBooklet() {
    const host = $('doc-pages');
    if (!host) return;
    host.querySelectorAll(':scope > .doc-bk-helper').forEach(x => x.remove());
    const sheets = [...host.querySelectorAll(':scope > .doc-sheet')];
    const on = docState.pagesView === 'booklet' && docState.viewMode === 'print';
    if (!on) { sheets.forEach(s => { s.style.order = ''; s.classList.remove('doc-bk-left', 'doc-bk-right'); }); return; }
    const { sides } = docBookletOrder(sheets.length);
    const ref = sheets[0];
    let ord = 0;
    sides.forEach((pair, si) => {
      const lbl = document.createElement('div');
      lbl.className = 'doc-bk-helper doc-bk-label';
      lbl.textContent = `Folha ${Math.floor(si / 2) + 1} — ${si % 2 ? 'verso' : 'frente'}  (páginas ${pair[0] > sheets.length ? 'em branco' : pair[0]} | ${pair[1] > sheets.length ? 'em branco' : pair[1]})`;
      lbl.style.order = String(ord++);
      host.appendChild(lbl);
      pair.forEach((p, k) => {
        if (p <= sheets.length) {
          const s = sheets[p - 1];
          s.style.order = String(ord++);
          s.classList.toggle('doc-bk-left', k === 0);
          s.classList.toggle('doc-bk-right', k === 1);
        } else {
          const b = document.createElement('div');
          b.className = 'doc-bk-helper doc-bk-blank' + (k === 0 ? ' doc-bk-left' : ' doc-bk-right');
          b.textContent = 'página em branco';
          if (ref) { b.style.width = ref.style.width || '740px'; b.style.minHeight = ref.style.minHeight || '1000px'; }
          b.style.order = String(ord++);
          host.appendChild(b);
        }
      });
    });
  }
  (function docInitBooklet() {
    const host = $('doc-pages');
    if (!host) { setTimeout(docInitBooklet, 400); return; }
    new MutationObserver(muts => {
      if (docState.pagesView !== 'booklet') return;
      const onlyHelpers = muts.every(m => [...m.addedNodes, ...m.removedNodes].every(nd => nd.classList && nd.classList.contains('doc-bk-helper')));
      if (!onlyHelpers) docApplyBooklet();
    }).observe(host, { childList: true });
  })();
  // ---------- Ctrl+clique no sumário: vai até o capítulo ----------
  // Usa o marcador do Word (_Toc…) gravado no item; sem marcador, procura o título com o mesmo texto.
  function docNormTitle(t) {
    return String(t || '').replace(/\t[\s\S]*$/, '').replace(/[\s.…·_]+\d+\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }
  function docFindLinkTarget(blk) {
    const anchor = blk && blk.link_anchor;
    const want = docNormTitle(getBlkText(blk));
    let byText = null;
    for (let pi = 0; pi < docState.pages.length; pi++) {
      const bl = docState.pages[pi].blocks || [];
      for (let bi = 0; bi < bl.length; bi++) {
        const b = bl[bi];
        if (b === blk) continue;
        if (anchor && (b.bookmarks || []).includes(anchor)) return { pi, bi };
        if (!byText && b.type === 'heading' && want && docNormTitle(b.text) === want) byText = { pi, bi };
      }
    }
    return byText;
  }
  function docGoToBlock(pi, bi) {
    const host = $('doc-pages');
    const el = host && host.querySelector(`.doc-block[data-page="${pi}"][data-block="${bi}"]`);
    if (!el) return false;
    docState.activePage = pi;
    docState.activeBlock = bi;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('doc-goto-flash');
    void el.offsetWidth;
    el.classList.add('doc-goto-flash');
    setTimeout(() => el.classList.remove('doc-goto-flash'), 1600);
    try {
      if (el.isContentEditable) {
        el.focus({ preventScroll: true });
        const r = document.createRange();
        r.selectNodeContents(el);
        r.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } catch (e) { /* ok */ }
    return true;
  }
  window.docFollowLink = function (pIdx, bIdx) {
    const blk = docState.pages[pIdx] && docState.pages[pIdx].blocks[bIdx];
    if (!blk) return false;
    const t = docFindLinkTarget(blk);
    if (!t) { if (window.setStatus) setStatus('Não achei o capítulo deste item do sumário (o título pode ter mudado).'); return false; }
    return docGoToBlock(t.pi, t.bi);
  };
  (function docInitFollowLinks() {
    const host = $('doc-pages');
    if (!host) { setTimeout(docInitFollowLinks, 500); return; }
    const linkBlock = el => {
      const pg = el && docState.pages[+el.dataset.page];
      const b = pg && pg.blocks[+el.dataset.block];
      return b && (b.toc_level || b.link_anchor) ? b : null;
    };
    host.addEventListener('mousedown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return;
      const ln = e.target.closest('.doc-toc-link');
      const el = e.target.closest('.doc-block[data-page][data-block]');
      if (!ln && !linkBlock(el)) return;
      e.preventDefault();
      e.stopPropagation();
      if (ln) docGoToBlock(+ln.dataset.goPage, +ln.dataset.goBlock);
      else window.docFollowLink(+el.dataset.page, +el.dataset.block);
    }, true);
    // mãozinha nos itens de sumário enquanto Ctrl estiver apertado
    const setCtrl = on => host.classList.toggle('doc-ctrl-down', !!on);
    window.addEventListener('keydown', e => { if (e.key === 'Control' || e.key === 'Meta') setCtrl(true); });
    window.addEventListener('keyup', e => { if (e.key === 'Control' || e.key === 'Meta') setCtrl(false); });
    window.addEventListener('blur', () => setCtrl(false));
  })();
  // ---------- Capa e contracapa ----------
  // Cada uma é um projeto .btpic (editado no Editor de Imagens, em "modo capa") + o .png pronto.
  // Ficam no .btdoc; aparecem antes/depois das páginas e entram no PDF fiel (opção).
  const COVER_MM = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] };
  function docTitle() { return (docState.name || 'documento').replace(/\.(docx|btdoc|pdf)$/i, ''); }
  function docHasCovers() { return !!((docState.covers.front && docState.covers.front.png) || (docState.covers.back && docState.covers.back.png)); }
  function docPageMm() {
    let w, h;
    if (docState.pageW && docState.pageH) {
      w = Math.min(docState.pageW, docState.pageH) * 25.4 / 72;
      h = Math.max(docState.pageW, docState.pageH) * 25.4 / 72;
    } else [w, h] = COVER_MM[docState.pageSize] || COVER_MM.A4;
    const land = (docState.pages[0] && docState.pages[0].orientation) === 'landscape';
    return land ? { w: h, h: w } : { w, h };
  }
  // 300 dpi (qualidade de gráfica), limitado aos 4096 px do Editor de Imagens
  function docCoverPx() {
    const mm = docPageMm();
    const w = mm.w / 25.4 * 300, h = mm.h / 25.4 * 300;
    const k = Math.min(1, 4096 / Math.max(w, h));
    return { w: Math.round(w * k), h: Math.round(h * k) };
  }
  function docApplyCovers(d) {
    const c = (d && d.covers) || {};
    const op = c.options || {};
    docState.covers = { front: c.front || null, back: c.back || null };
    docState.coverOpts = { show: op.show !== false, pdf: op.pdf !== false, blank_inside: op.blank_inside !== false };
    docState.coverAskedDocx = false;
    docSyncCoverRibbon();
  }
  function docCoversPayload() {
    return { front: docState.covers.front, back: docState.covers.back, options: docState.coverOpts };
  }
  function docCoverPageCount(o) {
    const f = docState.covers.front && docState.covers.front.png ? 1 : 0;
    const b = docState.covers.back && docState.covers.back.png ? 1 : 0;
    return (f + b) * (o && o.blank_inside ? 2 : 1);
  }
  // Para a impressão: capa (+ verso em branco), páginas, (verso em branco +) contracapa.
  // Na brochura, as páginas em branco que completam o múltiplo de 4 entram antes da contracapa.
  function docWithCovers(order, opts) {
    const ref = order[0];
    const w = parseFloat(ref.style.width) || ref.offsetWidth;
    const h = parseFloat(ref.style.minHeight) || ref.offsetHeight;
    const mk = png => {
      const el = document.createElement('div');
      el.className = 'doc-print-cover';
      el.style.cssText = `width:${w}px;min-height:${h}px;height:${h}px;position:relative;background:#fff;overflow:hidden`;
      if (png) {
        const im = document.createElement('img');
        im.src = png;
        im.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;display:block';
        el.appendChild(im);
      }
      return el;
    };
    const front = [], back = [];
    const cf = docState.covers.front, cb = docState.covers.back;
    if (cf && cf.png) { front.push(mk(cf.png)); if (opts.blank_inside) front.push(mk(null)); }
    if (cb && cb.png) { if (opts.blank_inside) back.push(mk(null)); back.push(mk(cb.png)); }
    const mid = order.slice();
    if (opts.layout === 'booklet' && back.length) {
      const tot = front.length + mid.length + back.length;
      for (let i = 0; i < (4 - tot % 4) % 4; i++) mid.push(mk(null));
    }
    return front.concat(mid, back);
  }

  window.docRenderCovers = function (host) {
    host.querySelectorAll(':scope > .doc-cover-sheet').forEach(x => x.remove());
    if (!docState.coverOpts.show) return;
    const first = host.querySelector(':scope > .doc-sheet');
    if (!first) return;
    [['front', '📕 Capa'], ['back', '📗 Contracapa']].forEach(([k, lbl]) => {
      const c = docState.covers[k];
      if (!c || !c.png) return;
      const el = document.createElement('div');
      el.className = 'doc-cover-sheet doc-cover-' + k;
      el.style.width = first.style.width;
      el.style.height = first.style.minHeight;
      if (k === 'front') el.style.order = '-1';
      el.title = lbl + ': clique para editar no Editor de Imagens';
      const im = document.createElement('img');
      im.src = c.png;
      im.alt = lbl;
      const tag = document.createElement('div');
      tag.className = 'doc-cover-tag';
      tag.textContent = lbl + ' · clique para editar';
      el.append(im, tag);
      el.onclick = () => window.docEditCover(k);
      host.appendChild(el);
    });
  };

  function docSyncCoverRibbon() {
    const f = docState.covers.front && docState.covers.front.png, b = docState.covers.back && docState.covers.back.png;
    const set = (id, prop, v) => { const el = $(id); if (el) el[prop] = v; };
    set('doc-cover-btn-front', 'textContent', f ? '📕 Editar capa' : '📕 Criar capa');
    set('doc-cover-btn-back', 'textContent', b ? '📗 Editar contracapa' : '📗 Criar contracapa');
    set('doc-cover-del-front', 'disabled', !f);
    set('doc-cover-del-back', 'disabled', !b);
    set('doc-cover-show', 'checked', !!docState.coverOpts.show);
    set('doc-cover-pdf', 'checked', !!docState.coverOpts.pdf);
    set('doc-cover-blank', 'checked', !!docState.coverOpts.blank_inside);
    const st = $('doc-cover-state');
    if (st) {
      const px = docCoverPx(), mm = docPageMm();
      st.textContent = `${f ? 'capa ✔' : 'sem capa'} · ${b ? 'contracapa ✔' : 'sem contracapa'} · ${Math.round(mm.w)}×${Math.round(mm.h)} mm (${px.w}×${px.h} px)`;
    }
  }
  window.docSyncCoverRibbon = docSyncCoverRibbon;

  function docCoverDone(which, cov, how) {
    docState.covers[which] = cov;
    docState.coverOpts.show = true;
    markDirty();
    renderDocPages();
    docSyncCoverRibbon();
    if (window.setStatus) setStatus(`${which === 'front' ? 'Capa' : 'Contracapa'} ${how}. Ela é guardada ao salvar como .btdoc.`);
  }

  window.docEditCover = async function (which) {
    if (typeof window.edCoverSession !== 'function') { alert('O Editor de Imagens ainda não carregou. Tente de novo em instantes.'); return; }
    const px = docCoverPx();
    const cur = docState.covers[which];
    await window.edCoverSession({
      title: (which === 'front' ? 'Capa' : 'Contracapa') + ' de "' + docTitle() + '"',
      w: px.w, h: px.h,
      btpic: cur && cur.btpic,
      onDone: res => docCoverDone(which, { btpic: res.btpic, png: res.png }, 'atualizada'),
    });
  };

  // Imagem pronta (arte feita fora): ajusta à página, cobrindo tudo, e já vira capa editável
  window.docCoverFromImage = function (which, input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const fr = new FileReader();
    fr.onload = () => {
      const im = new Image();
      im.onload = () => {
        const px = docCoverPx();
        const c = document.createElement('canvas');
        c.width = px.w; c.height = px.h;
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, px.w, px.h);
        const z = Math.max(px.w / im.width, px.h / im.height);
        g.imageSmoothingQuality = 'high';
        g.drawImage(im, (px.w - im.width * z) / 2, (px.h - im.height * z) / 2, im.width * z, im.height * z);
        const png = c.toDataURL('image/png');
        const btpic = { format: 'biazzitech-pic-v1', w: px.w, h: px.h, activeLayer: 0, preview: png,
          layers: [{ id: 'cv' + Date.now().toString(36), name: file.name.replace(/\.[a-z0-9]+$/i, '') || 'Arte', visible: true, opacity: 1, blend: 'source-over', data_url: png }] };
        const off = Math.abs(im.width / im.height - px.w / px.h) > 0.03;
        docCoverDone(which, { btpic, png }, off ? 'criada (a imagem tinha outra proporção: as bordas foram cortadas para cobrir a página)' : 'criada');
      };
      im.onerror = () => alert('Não deu para ler a imagem.');
      im.src = fr.result;
    };
    fr.readAsDataURL(file);
  };

  window.docRemoveCover = function (which) {
    if (!docState.covers[which]) return;
    if (!confirm(`Remover a ${which === 'front' ? 'capa' : 'contracapa'} deste documento?`)) return;
    docState.covers[which] = null;
    markDirty();
    renderDocPages();
    docSyncCoverRibbon();
  };

  window.docSetCoverOpt = function (k, v) {
    docState.coverOpts[k] = !!v;
    markDirty();
    if (k === 'show') renderDocPages();
    docSyncCoverRibbon();
  };

  // ---------- Capa para gráfica: contracapa + lombada + capa numa folha só, com sangria ----------
  async function docFielPdf(html, css, fileName, opts, onStep) {
    const step = t => { if (onStep) onStep(t); };
    const post = async (url, data) => {
      const rr = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!rr.ok) {
        const j = await rr.json().catch(() => ({}));
        throw new Error(j.message || ('HTTP ' + rr.status));
      }
      return rr;
    };
    const job = (await (await post('/api/doc/export-pdf-fiel/start', {})).json()).job;
    const LIMIT = 16 * 1024 * 1024;
    for (let i = 0, k = 1; i < html.length; k++) {
      let j = Math.min(html.length, i + LIMIT);
      const cc = html.charCodeAt(j - 1);
      if (j < html.length && cc >= 0xD800 && cc <= 0xDBFF) j--;   // não corta um emoji ao meio
      step(`Enviando parte ${k}…`);
      await post('/api/doc/export-pdf-fiel/part', { job, html: html.slice(i, j) });
      i = j;
    }
    step('Gerando o PDF…');
    const r = await post('/api/doc/export-pdf-fiel', { job, css, fonts: [docState.fontFamily], name: fileName, options: opts });
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function docEdgeColor(png) {
    return new Promise(res => {
      const im = new Image();
      im.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 8; c.height = 64;
          const g = c.getContext('2d');
          g.drawImage(im, 0, 0, Math.max(1, im.width * 0.02), im.height, 0, 0, 8, 64);
          const d = g.getImageData(0, 0, 8, 64).data;
          let r = 0, gg = 0, b = 0;
          for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
          const n = d.length / 4;
          res('#' + [r, gg, b].map(v => Math.round(v / n).toString(16).padStart(2, '0')).join(''));
        } catch (e) { res('#ffffff'); }
      };
      im.onerror = () => res('#ffffff');
      im.src = png;
    });
  }

  window.docExportCoverSpread = async function () {
    const cf = docState.covers.front, cb = docState.covers.back;
    if (!cf || !cf.png) { alert('Crie a capa primeiro (📕 Criar capa).'); return; }
    const host = $('doc-pages');
    const nPages = host ? host.querySelectorAll(':scope > .doc-sheet').length : docState.pages.length;
    const mm = docPageMm();
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('bt_doc_spread_opts') || '{}') || {}; } catch (e) { /* ok */ }
    const o = Object.assign({ paper: 0.1, bleed: 3, spine_text: docTitle(), guides: false }, saved);
    o.pages = nPages;
    o.spine_color = await docEdgeColor(cf.png);
    const ov = document.createElement('div');
    ov.className = 'overlay doc-ctx-modal';
    ov.style.display = 'flex';
    ov.innerHTML = `<div class="modal-box doc-prop-dlg doc-pdf-dlg">
      <div class="modal-head"><strong>📐 Capa para gráfica (capa inteira com lombada)</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="doc-prop-body">
        <div class="doc-prop-ctl">
          <p style="margin:0 0 8px;font-size:12.5px">Uma folha só com <b>contracapa | lombada | capa</b>, do jeito que gráficas e plataformas (KDP, Clube de Autores…) pedem. A lombada sai do número de páginas e da espessura do papel.</p>
          <div class="doc-pdf-grid">
            <label>Páginas do miolo <input type="number" min="4" step="2" data-k="pages" style="width:80px"></label>
            <label>Papel <select data-k="paper">
              <option value="0.1">Offset 75 g (0,10 mm por folha)</option>
              <option value="0.11">Pólen 80 g (0,11 mm)</option>
              <option value="0.12">Offset 90 g (0,12 mm)</option>
              <option value="0.07">Papel bíblia / fino (0,07 mm)</option>
              <option value="0.15">Couché 115 g (0,15 mm)</option>
            </select></label>
            <label>Sangria <span><input type="number" min="0" max="10" step="0.5" data-k="bleed" style="width:60px"> mm</span></label>
            <label>Cor da lombada <input type="color" data-k="spine_color"></label>
            <label>Texto da lombada <input data-k="spine_text" style="width:220px" placeholder="Título — Autor"></label>
            <label class="chk"><input type="checkbox" data-k="guides"> Mostrar linhas de corte e dobra (só para conferir)</label>
          </div>
        </div>
        <div class="doc-prop-prev">
          <div class="doc-prop-prev-lbl">Como vai sair</div>
          <div data-a="prev" class="doc-spread-prev"></div>
          <div data-a="dims" class="doc-pdf-explain"></div>
        </div>
      </div>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px">
        <button class="mini-btn" data-a="cancel">Cancelar</button>
        <button class="primary-btn" data-a="ok">📄 Gerar PDF da capa</button>
      </div></div>`;
    document.body.appendChild(ov);
    const q = s => ov.querySelector(s);
    const close = () => ov.remove();
    q('[data-a="x"]').onclick = close;
    q('[data-a="cancel"]').onclick = close;
    ov.querySelectorAll('[data-k]').forEach(x => { const v = o[x.dataset.k]; if (x.type === 'checkbox') x.checked = !!v; else x.value = String(v); });
    const calc = () => {
      ov.querySelectorAll('[data-k]').forEach(x => { o[x.dataset.k] = x.type === 'checkbox' ? x.checked : (x.type === 'number' ? Number(x.value) || 0 : x.value); });
      o.paper = Number(o.paper) || 0.1;
      const sheets = Math.ceil(Math.max(0, o.pages) / 2);
      const spine = Math.round(sheets * o.paper * 10) / 10;
      const W = 2 * mm.w + spine + 2 * o.bleed, H = mm.h + 2 * o.bleed;
      const scale = 300 / W;
      q('[data-a="prev"]').innerHTML = `<div style="position:relative;width:${W * scale}px;height:${H * scale}px;background:#fff;margin:auto;box-shadow:0 1px 6px rgba(0,0,0,.4)">
          ${cb && cb.png ? `<img src="${cb.png}" style="position:absolute;left:0;top:0;width:${(mm.w + o.bleed) * scale}px;height:100%;object-fit:cover">` : `<div style="position:absolute;left:0;top:0;width:${(mm.w + o.bleed) * scale}px;height:100%;display:flex;align-items:center;justify-content:center;color:#999;font-size:11px">contracapa<br>em branco</div>`}
          <div style="position:absolute;left:${(mm.w + o.bleed) * scale}px;top:0;width:${Math.max(1, spine * scale)}px;height:100%;background:${o.spine_color}"></div>
          <img src="${cf.png}" style="position:absolute;left:${(mm.w + o.bleed + spine) * scale}px;top:0;width:${(mm.w + o.bleed) * scale}px;height:100%;object-fit:cover">
        </div>`;
      q('[data-a="dims"]').innerHTML = `<p>Lombada: <b>${spine.toLocaleString('pt-BR')} mm</b> (${sheets} folhas × ${o.paper.toLocaleString('pt-BR')} mm)<br>
        Arquivo: <b>${(Math.round(W * 10) / 10).toLocaleString('pt-BR')} × ${(Math.round(H * 10) / 10).toLocaleString('pt-BR')} mm</b> (cada lado ${Math.round(mm.w)}×${Math.round(mm.h)} mm + ${o.bleed} mm de sangria)</p>
        ${spine < 3 ? '<p class="doc-pdf-why">⚠ Lombada fina demais para texto (menos de 3 mm): o texto fica de fora.</p>' : ''}
        <p class="doc-pdf-why">Confirme a espessura com a gráfica: ela muda conforme o papel. O texto da lombada é lido de cima para baixo.</p>`;
      return { spine, W, H };
    };
    ov.querySelectorAll('input, select').forEach(x => x.addEventListener('input', calc));
    calc();
    q('[data-a="ok"]').onclick = async () => {
      const { spine, W, H } = calc();
      const keep = { paper: o.paper, bleed: o.bleed, spine_text: o.spine_text, guides: o.guides };
      try { localStorage.setItem('bt_doc_spread_opts', JSON.stringify(keep)); } catch (e) { /* ok */ }
      const btn = q('[data-a="ok"]');
      btn.disabled = true;
      const eng = await docPdfEngine();
      if (!eng.ok) { alert('A capa para gráfica precisa do PDF fiel (Chrome, Edge ou Chromium no computador que roda o Studio).' + (eng.hint ? '\n\n' + eng.hint : '')); btn.disabled = false; return; }
      const esc = t => String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const rgb = parseInt(String(o.spine_color).slice(1), 16) || 0xffffff;
      const lum = (0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)) / 255;
      const fsPt = Math.min(16, spine * 0.55 * 2.835);
      const side = mm.w + o.bleed;
      const guides = o.guides ? [o.bleed, side, side + spine, W - o.bleed].map(x => `<div class="cv-guide" style="left:${x}mm"></div>`).join('')
        + `<div class="cv-guide-h" style="top:${o.bleed}mm"></div><div class="cv-guide-h" style="top:${H - o.bleed}mm"></div>` : '';
      const html = `<div class="cv-spread">
          ${cb && cb.png ? `<img src="${cb.png}" style="left:0;width:${side}mm">` : ''}
          <div class="cv-spine" style="left:${side}mm;width:${spine}mm;background:${esc(o.spine_color)};color:${lum > 0.55 ? '#111' : '#fff'};font-size:${fsPt.toFixed(1)}pt">${spine >= 3 ? esc(o.spine_text) : ''}</div>
          <img src="${cf.png}" style="left:${side + spine}mm;width:${side}mm">
          ${guides}
        </div>`;
      const css = `@page { size: ${W}mm ${H}mm; margin: 0; }
        html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; height: auto !important; min-height: 0 !important; display: block !important; }
        #doc-print-root { display: block !important; }
        .cv-spread { position: relative; width: ${W}mm; height: ${H}mm; overflow: hidden; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .cv-spread img { position: absolute; top: 0; height: ${H}mm; object-fit: cover; display: block; }
        .cv-spine { position: absolute; top: 0; height: ${H}mm; display: flex; align-items: center; justify-content: center; writing-mode: vertical-rl; white-space: nowrap; overflow: hidden; font-family: '${String(docState.fontFamily || 'Georgia').replace(/'/g, '')}', serif; letter-spacing: 0.04em; }
        .cv-guide { position: absolute; top: 0; height: 100%; border-left: 0.2mm dashed #e0f; }
        .cv-guide-h { position: absolute; left: 0; width: 100%; border-top: 0.2mm dashed #e0f; }`;
      try {
        await docFielPdf(html, css, docTitle() + '_capa_grafica.pdf', { title: docTitle() + ' (capa)' }, t => { btn.textContent = t; });
        close();
        if (window.setStatus) setStatus(`PDF da capa gerado: ${(Math.round(W * 10) / 10)} × ${(Math.round(H * 10) / 10)} mm, lombada de ${spine} mm.`);
      } catch (e) { alert('Não deu para gerar a capa: ' + e.message); btn.disabled = false; btn.textContent = '📄 Gerar PDF da capa'; }
    };
  };
})();
