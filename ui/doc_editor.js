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
    autosave: { enabled: false, mode: 'time', seconds: 45, actions: 12 }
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
      if (b.wrap === 'square-left' || b.wrap === 'square-right') return 24;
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

  function syncToolbarFromState() {
    if ($('doc-page-size')) $('doc-page-size').value = docState.pageSize;
    const curPg = docState.pages[docState.activePage] || docState.pages[0];
    if ($('doc-orient') && curPg) $('doc-orient').value = curPg.orientation || 'portrait';
    if ($('doc-font')) $('doc-font').value = docState.fontFamily;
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
        if (wMode === 'square-left' || wMode === 'square-right' || wMode === 'behind' || wMode === 'front') {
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
        imEl.style.objectFit = blkObj.height_px ? 'fill' : '';
      }

      (pg.blocks || []).forEach((blk, bIdx) => {
        const isAct = pIdx === docState.activePage && bIdx === docState.activeBlock;
        if (blk.type === 'toc') {
          const toc = document.createElement('div');
          toc.className = 'doc-block doc-toc-block' + (isAct ? ' active' : '');
          toc.innerHTML = '<strong>Sumário</strong>';
          docState.pages.forEach((p2, pi) => {
            p2.blocks.forEach(b2 => {
              if (b2.type === 'heading') {
                const ln = document.createElement('div');
                ln.style.paddingLeft = ((b2.level || 1) - 1) * 14 + 'px';
                ln.textContent = `${b2.text || '(Sem título)'} ...... p.${pi + 1}`;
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
          wrap.style.textAlign = blk.align || 'center';
          if (wrapMode === 'square-left' || wrapMode === 'square-right') {
            wrap.style.width = (blk.width_pct || 40) + '%';
          } else if (wrapMode === 'behind' || wrapMode === 'front') {
            wrap.style.width = (blk.width_pct || 45) + '%';
            wrap.style.left = (blk.x_px != null ? blk.x_px : 40) + 'px';
            wrap.style.top = (blk.y_px != null ? blk.y_px : 40) + 'px';
          }
          const im = document.createElement('img');
          im.src = blk.data_url;
          im.style.width = (wrapMode === 'square-left' || wrapMode === 'square-right' || wrapMode === 'behind' || wrapMode === 'front' || wrapMode === 'fill') ? '100%' : ((blk.width_pct || 60) + '%');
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
              ['▲', 'Mover acima', () => docMoveBlock(pIdx, bIdx, -1)],
              ['▼', 'Mover abaixo', () => docMoveBlock(pIdx, bIdx, 1)],
              ['−', 'Diminuir', () => docResizeImage(-10)],
              ['+', 'Aumentar', () => docResizeImage(10)],
              ['🎨 Ajustes', 'Opacidade, saturação, brilho, contraste, ângulo e dimensão livre', () => { docState.imgAdjOpen = !docState.imgAdjOpen; renderDocPages(); }]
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
                Object.assign(blk, { color_mode: 'orig', opacity: 100, saturate: 100, brightness: 100, contrast: 100, rotate: 0, flip_x: false, flip_y: false, height_px: 0 });
                renderDocPages();
                markDirty();
              };
              adj.appendChild(rst);
              tb.appendChild(adj);
            }
            activeImgTb = tb;
          }
          if (wrapMode === 'behind' || wrapMode === 'front') {
            wrap.onmousedown = ev => {
              if (ev.target.tagName === 'BUTTON') return;
              ev.preventDefault();
              pushUndo();
              const sx = ev.clientX, sy = ev.clientY;
              const ox = blk.x_px != null ? blk.x_px : 40;
              const oy = blk.y_px != null ? blk.y_px : 40;
              const onMove = mv => {
                blk.x_px = Math.max(0, ox + (mv.clientX - sx));
                blk.y_px = Math.max(0, oy + (mv.clientY - sy));
                wrap.style.left = blk.x_px + 'px';
                wrap.style.top = blk.y_px + 'px';
              };
              const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
                markDirty();
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            };
          }
          wrap.onclick = ev => { ev.stopPropagation(); docState.activePage = pIdx; docState.activeBlock = bIdx; renderDocPages(); };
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
              cell.textContent = cellVal == null ? '' : String(cellVal);
              cell.onfocus = () => {
                if (docState.activePage !== pIdx || docState.activeBlock !== bIdx) {
                  docState.activePage = pIdx;
                  docState.activeBlock = bIdx;
                }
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
        el.dataset.page = String(pIdx);
        el.dataset.block = String(bIdx);
        el.contentEditable = 'true';
        el.style.textAlign = blk.align || 'left';
        if (blk.type === 'heading') {
          el.textContent = blk.text || '';
        } else {
          const runs = blk.runs || [{ text: blk.text || '' }];
          const fullTxt = runs.map(r => r.text || '').join('');
          if (blk.toc_level && fullTxt.includes('\t')) {
            const [tTitle, tPage] = fullTxt.split(/\t+/);
            el.classList.add('doc-toc-entry');
            el.style.paddingLeft = ((blk.toc_level - 1) * 18) + 'px';
            el.innerHTML = `<span>${tTitle}</span><span class="doc-toc-dots"></span><span>${tPage || ''}</span>`;
            el.oncontextmenu = e => { e.preventDefault(); showTocCtx(e, pIdx, bIdx, 'entry'); };
          } else {
            el.textContent = fullTxt.replace(/\t/g, '    ');
          }
          const first = runs[0] || {};
          if (first.bold) el.style.fontWeight = 'bold';
          if (first.italic) el.style.fontStyle = 'italic';
          if (first.underline) el.style.textDecoration = 'underline';
        }
        el.onfocus = () => { docState.activePage = pIdx; docState.activeBlock = bIdx; };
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
            const before = txt.slice(0, offset);
            const after = txt.slice(offset);
            setBlkText(blk, before);
            pg.blocks.splice(bIdx + 1, 0, { type: 'paragraph', align: blk.align || 'left', runs: [{ text: after }] });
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
    if (!blk.runs || !blk.runs.length) blk.runs = [{ text: '' }];
    const val = !blk.runs[0][prop];
    blk.runs.forEach(r => { r[prop] = val; });
    renderDocPages();
  };

  window.docSetFont = function (font) { docState.fontFamily = font; renderDocPages(); };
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
          docState.pages.splice(pIdx + 1, 0, { orientation: pg.orientation || 'portrait', blocks: [{ type: 'table', rows: contRows, header_row: blk.header_row }] });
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
      const pRes = await fetch('/api/doc/pick-file', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'open' })
      }).then(r => r.json());
      if (!pRes.ok || !pRes.path) return;
      if (window.showLoading) showLoading('Abrindo documento .DOCX...', 35, pRes.path);
      const d = await fetch('/api/doc/open', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: pRes.path })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message);
      if (window.showLoading) showLoading('Renderizando páginas e sumário...', 80, d.name || '');
      await new Promise(r => setTimeout(r, 20));
      docState.diskPath = d.path || '';
      docState.name = d.name || 'documento.docx';
      docState.notes = d.notes || { universe_id: '', work_id: '', priority_refs: [], refs: [] };
      loadModelIntoPages(d.doc);
    } catch (e) { alert('Não deu para abrir: ' + e.message); }
    finally { if (window.hideLoading) hideLoading(); }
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
    docState.name = d.name || 'documento.docx';
    docState.notes = d.notes || { universe_id: '', work_id: '', priority_refs: [], refs: [] };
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
    if (op === 100 && sat === 100 && br === 100 && ct === 100 && rot === 0 && !blk.flip_x && !blk.flip_y) {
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
        ctx.globalAlpha = op / 100;
        ctx.filter = `brightness(${br}%) contrast(${ct}%) saturate(${sat}%)`;
        ctx.translate(cw / 2, ch / 2);
        ctx.rotate(rad);
        ctx.scale(blk.flip_x ? -1 : 1, blk.flip_y ? -1 : 1);
        ctx.drawImage(im, -w / 2, -h / 2, w, h);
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

  window.docSaveDocx = async function (toDisk, silent) {
    try {
      let path = docState.diskPath;
      if (toDisk && !path) {
        if (silent) return;
        const pRes = await fetch('/api/doc/pick-file', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'save' })
        }).then(r => r.json());
        if (!pRes.ok || !pRes.path) return;
        path = pRes.path;
      }
      const docPayload = await prepareDocForExport();
      const r = await fetch('/api/doc/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc: docPayload, notes: docState.notes, path, name: docState.name, to_disk: !!toDisk })
      });
      if (toDisk) {
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.message || 'Erro ao salvar');
        docState.diskPath = d.path;
        docState.name = d.path.split(/[\\/]/).pop();
        docState.dirty = false;
        docState.dirtyActions = 0;
        syncToolbarFromState();
        if (!silent && window.setStatus) setStatus(`Salvo: ${docState.diskPath} (+ .studio.json anexo)`);
        return;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = docState.name || 'documento.docx';
      a.click();
    } catch (e) { alert('Não deu para salvar .docx: ' + e.message); }
  };

  window.docExportPdf = async function () {
    try {
      const docPayload = await prepareDocForExport();
      const r = await fetch('/api/doc/export-pdf', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc: docPayload, name: docState.name })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (docState.name || 'documento').replace(/\.docx$/i, '') + '.pdf';
      a.click();
    } catch (e) { alert('Não deu para exportar PDF: ' + e.message); }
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
    else if ((mode === 'square-left' || mode === 'square-right') && (blk.width_pct || 60) > 65) blk.width_pct = 40;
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
        if (b.type === 'heading') headings.push({ text: (b.text || '(Sem título)').trim(), level: b.level || 1, page: pi + 1 });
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
    syncToolbarFromState();
    renderDocPages();
    document.addEventListener('click', () => {
      const menu = $('doc-toc-ctx');
      if (menu) menu.style.display = 'none';
    });
    document.addEventListener('keydown', e => {
      const pane = $('ed-pane-doc');
      if (!pane || pane.style.display === 'none') return;
      if (e.altKey && (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        window.docInsertEmDash();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        window.docUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        window.docRedo();
      }
    });
    const pagesEl = $('doc-pages');
    if (pagesEl) {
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
})();
