// BiazziTech AI Studio - Editor local de Imagens & Pixel Art (camadas, remoção de fundo, grade, régua e retícula)
(function () {
  const PALETTE = [
    '#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f',
    '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436',
    '#29adff', '#83769c', '#ff77a8', '#ffccaa', '#3a4466', '#ffffff'
  ];

  // ---- Papel, DPI, sangria e marcações (.btpic v2) ----
  // Tabela canônica de papéis em mm [largura, altura] (retrato).
  // Espelhada em doc_editor.py (PAPER_PRESETS) e ui/doc_editor.js — manter os 3 iguais.
  // Chave "Oficio" sem acento, igual ao Python (o servidor valida o paper do .btpic v2
  // contra essa tabela); o rótulo exibido na UI continua "Ofício".
  const PAPER_PRESETS = {
    A3: [297, 420],
    A4: [210, 297],
    A5: [148, 210],
    Oficio: [216, 330],
  };
  const DEFAULT_DPI = 150;
  const DEFAULT_BLEED_MM = 3;
  const SAFE_INSET_MM = 10; // Caixa de Desenho: recuo para texto/balões
  const NUMBERING_MM = { w: 30, h: 10, bottomOffset: 5 }; // área de numeração no rodapé
  const MAX_CANVAS_PX = 4096;
  // mm é o mestre: px = mm / 25.4 * DPI
  function mmToPx(mm, dpi) { return (Number(mm) || 0) / 25.4 * (Number(dpi) || DEFAULT_DPI); }
  function paperPx(paper, dpi, orientation) {
    const mm = PAPER_PRESETS[paper];
    if (!mm) return null;
    let [w, h] = mm;
    if (orientation === 'landscape') [w, h] = [h, w];
    const d = Number(dpi) || DEFAULT_DPI;
    return { w: Math.round(mmToPx(w, d)), h: Math.round(mmToPx(h, d)) };
  }

  // ---- Ajuste de visualização e página dupla (funções puras, testáveis no node) ----
  const FIT_PAD = 28; // folga interna do fit, igual à do edFitView original
  const SPREAD_GAP = 12; // vão entre as duas páginas do spread, em px do canvas
  // Zoom/pan para caber w×h em vpW×vpH, centralizado. Devolve null se o
  // retângulo for pequeno demais para medir (palco colapsado): quem chama não
  // inventa um fit com zoom/pan absurdos e tenta de novo quando o palco tiver tamanho real.
  function computeFit(vpW, vpH, w, h) {
    if (!vpW || !vpH || vpW < 50 || vpH < 50 || !w || !h) return null;
    let z = Math.max(0.25, Math.min(32, Math.min((vpW - FIT_PAD) / w, (vpH - FIT_PAD) / h)));
    if (w <= 128) z = Math.max(1, Math.floor(z));
    return { zoom: z, panX: Math.floor((vpW - w * z) / 2), panY: Math.floor((vpH - h * z) / 2) };
  }
  // ---- Direção de leitura: Ocidental / Mangá (funções puras) ----
  // A ordem ARMAZENADA é sempre a ordem de leitura: a página 1 do miolo é
  // a primeira que se lê, nos dois modos. A direção não reordena a lista:
  // ela muda como as páginas se encontram na impressão. Espelho de
  // reading_direction.py (mesmos nomes e regras) — ver
  // tests/test_reading_direction.py.
  // Ocidental: esquerda para a direita. Mangá: direita para a esquerda, a
  // partir do canto superior direito (aviso "STOP! YOU'RE READING THE
  // WRONG WAY" das edições ocidentais de mangá).
  function normalizeReadingDirection(value) {
    return String(value || '').trim().toLowerCase() === 'manga' ? 'manga' : 'ocidental';
  }
  // Ordem de imposição da brochura, espelho de doc_editor.booklet_order(n):
  // completa até múltiplo de 4 com páginas em branco; cada lado é
  // (esquerda, direita) 1-based; número > n = página em branco.
  // No mangá, cada lado é espelhado (esquerda <-> direita): o livreto é
  // dobrado ao contrário; a capa/contracapa continuam nas pontas.
  function bookletOrder(n, direction) {
    const total = Math.max(4, Math.ceil(n / 4) * 4);
    const sides = [];
    for (let k = 0; k < total / 4; k++) {
      sides.push([total - 2 * k, 2 * k + 1]);
      sides.push([2 * k + 2, total - 2 * k - 1]);
    }
    if (normalizeReadingDirection(direction) === 'manga') return { total, sides: sides.map(([l, r]) => [r, l]) };
    return { total, sides };
  }
  // Modo inicial da pré-visualização a partir do diálogo de exportação:
  // brochura ou prova = impresso (é para conferir a impressão); o resto = digital.
  function printPreviewInitialMode(layout, includeMarks) {
    return (layout === 'booklet' || !!includeMarks) ? 'print' : 'digital';
  }
  // Fração de pixels "com tinta" (não quase brancos) na faixa central vertical
  // de bandPx de largura. data: array plano RGBA (ImageData.data ou similar).
  // Usado para avisar quando a arte cruza a dobra no modo impresso.
  function centreBandInk(data, width, height, bandPx) {
    if (!data || !width || !height || !bandPx) return 0;
    const band = Math.max(1, Math.min(width, Math.round(bandPx)));
    const x0 = Math.floor((width - band) / 2);
    let ink = 0, total = 0;
    for (let y = 0; y < height; y++) {
      for (let x = x0; x < x0 + band; x++) {
        const i = (y * width + x) * 4;
        total++;
        if (data[i + 3] > 16 && (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235)) ink++;
      }
    }
    return total ? ink / total : 0;
  }
  // Ordem do livro para a pré-visualização: capa separada primeiro (sozinha),
  // miolo em duplas, contracapa no fim (sozinha).
  // metas: [{is_cover_front, is_cover_back, is_alert, title}, ...] na ordem do arquivo.
  // layout: 'normal'|'nup2' = duplas consecutivas; 'booklet' = lados da
  // imposição (a última pode ser página em branco da folha, null).
  // direction: 'ocidental'|'manga' — no mangá, a primeira página do miolo
  // fica sozinha à direita (verso da capa) e os pares são (2,3), (4,5)...
  // com a posterior à esquerda e a anterior à direita.
  // A página de alerta (is_alert) entra como página sozinha no seu lugar
  // na ordem do livro (primeira no ocidental, última no mangá), fora da
  // numeração do miolo.
  // Devolve {cover, spine, back, spreads:[{left, right, alert}]} — left/right são
  // índices 0-based no documento, ou null (página em branco da folha, só
  // em brochura; ou lado vazio do primeiro spread do mangá).
  // A última do miolo fica sozinha se ímpar; nenhuma página em branco é
  // inventada no arquivo — o null só existe na visualização da folha.
  // A lombada (is_spine) é uma unidade própria, fora do miolo e fora da
  // imposição da brochura: ela é a tira da encadernação, não uma página
  // da folha do livreto.
  function previewSpreads(metas, layout, direction) {
    const list = metas || [];
    const dir = normalizeReadingDirection(direction);
    const cover = list.findIndex(m => m && m.is_cover_front);
    const back = list.findIndex(m => m && m.is_cover_back);
    const spine = list.findIndex(m => m && m.is_spine);
    const alertIdx = list.findIndex(m => m && m.is_alert);
    const miolo = list.map((m, i) => i).filter(i => i !== cover && i !== back && i !== spine && i !== alertIdx);
    const spreads = [];
    if (layout === 'booklet') {
      // Na brochura, o alerta é uma página do livro e entra na imposição
      // (senão a folha fecharia com o total errado): ele ocupa o seu lugar
      // na sequência imposta, como qualquer página do miolo.
      const bookletPages = miolo.slice();
      if (alertIdx >= 0) bookletPages.splice(Math.min(miolo.filter(i => i < alertIdx).length, bookletPages.length), 0, alertIdx);
      const { sides } = bookletOrder(bookletPages.length, dir);
      sides.forEach(([l, r]) => {
        spreads.push({
          left: l <= bookletPages.length ? bookletPages[l - 1] : null,
          right: r <= bookletPages.length ? bookletPages[r - 1] : null,
        });
      });
    } else {
      // Duplas fixas marcadas valem aqui (validação básica: consecutivas,
      // mesmo formato, sem capa — a paridade é a validação completa, usada
      // para o aviso na prévia/exportação, não para desfazer a marcação).
      // Uma página marcada só emparelha com a sua parceira; a vizinha
      // anterior a um par marcado fica sozinha (é a direita do spread
      // anterior, que não existe sem a esquerda).
      const marked = markedSpreadPairs(list);
      // Validação BÁSICA aqui (sem paridade): a paridade é a validação
      // completa, usada para o aviso na prévia/exportação — não para
      // desfazer a marcação na prévia. Um par marcado com paridade
      // inválida continua aparecendo junto, com o aviso.
      const markedValid = idx => marked.some(p => (p.left === idx || p.right === idx) && spreadPairBasicValidation(list, p.left, p.right).valid);
      const used = new Set();
      const pushMarkedPair = idx => {
        const pair = marked.find(p => (p.left === idx || p.right === idx) && spreadPairBasicValidation(list, p.left, p.right).valid);
        if (!pair) return false;
        if (dir === 'manga') spreads.push({ left: Math.max(pair.left, pair.right), right: Math.min(pair.left, pair.right) });
        else spreads.push({ left: Math.min(pair.left, pair.right), right: Math.max(pair.left, pair.right) });
        used.add(pair.left); used.add(pair.right);
        return true;
      };
      if (dir === 'manga') {
        // Primeira do miolo sozinha à direita (verso da capa); depois os
        // pares (2,3), (4,5)... com a posterior à esquerda.
        for (let k = 0; k < miolo.length; k++) {
          const idx = miolo[k];
          if (used.has(idx)) continue;
          if (k === 0) { spreads.push({ left: null, right: idx }); used.add(idx); continue; }
          if (pushMarkedPair(idx)) continue;
          const nxt = miolo[k + 1];
          if (nxt != null && !used.has(nxt) && !markedValid(nxt)) {
            spreads.push({ left: nxt, right: idx });
            used.add(idx); used.add(nxt);
          } else {
            // Sozinha: no mangá, a última lida fica à DIREITA (verso da contracapa).
            spreads.push({ left: null, right: idx });
            used.add(idx);
          }
        }
      } else {
        for (let k = 0; k < miolo.length; k++) {
          const idx = miolo[k];
          if (used.has(idx)) continue;
          if (pushMarkedPair(idx)) continue;
          const nxt = miolo[k + 1];
          if (nxt != null && !used.has(nxt) && !markedValid(nxt)) {
            spreads.push({ left: idx, right: nxt });
            used.add(idx); used.add(nxt);
          } else {
            spreads.push({ left: idx, right: null });
            used.add(idx);
          }
        }
      }
    }
    // Página de alerta (só no modo normal/2 por folha): sozinha, no seu
    // lugar na ordem do livro. Na brochura ela já entrou na imposição acima.
    if (alertIdx >= 0 && layout !== 'booklet') {
      const before = miolo.filter(i => i < alertIdx).length;
      const at = Math.min(before, spreads.length);
      spreads.splice(at, 0, { left: alertIdx, right: null, alert: true });
    }
    return { cover: cover >= 0 ? cover : null, spine: spine >= 0 ? spine : null, back: back >= 0 ? back : null, spreads };
  }
  // Layout do palco: página única ou spread (dupla).
  // pages: [{w,h,is_alert}, ...]; activePage: índice da ativa; spread: true = dupla.
  // direction: 'ocidental'|'manga' — no mangá, a primeira página lida do
  // spread fica à DIREITA (os itens trocam de lado, a dobra continua no meio).
  // Devolve {w, h, items:[{index,x,y,w,h}], foldX} — x/y em px do canvas, origem
  // no canto superior esquerdo do conjunto. A dobra é só visualização: não cria
  // página em branco no arquivo; se a última ficar sozinha, items tem 1 só.
  // A página de alerta nunca faz dupla: fica sempre sozinha no palco.
  // ATENÇÃO: items ficam sempre na ORDEM DE LEITURA (primeira lida primeiro);
  // no mangá, só o x troca de lado (a primeira lida fica à DIREITA). Quem
  // consome o layout NÃO pode assumir items[0] = ativa nem items[1] = parceira:
  // a ativa é o item com index === activePage e a parceira é o outro item
  // (isso vale também para a dupla marcada com a ativa sendo a da direita,
  // nos dois modos — antes, items[0]/items[1] faziam o palco desenhar a
  // ativa nos dois lados do spread).
  function spreadLayout(pages, activePage, spread, pair, direction) {
    const list = pages || [];
    const a = Math.max(0, Math.min(activePage || 0, list.length - 1));
    const first = list[a];
    if (!first) return { w: 0, h: 0, items: [], foldX: null };
    const single = { w: first.w, h: first.h, items: [{ index: a, x: 0, y: 0, w: first.w, h: first.h }], foldX: null };
    if (first.is_alert || first.is_spine) return single;
    // No mangá, os dois itens do spread trocam de lado: a primeira lida
    // fica à direita. A dobra (foldX) continua no meio do conjunto.
    // Só o x troca — a ordem dos items (leitura) e cada página com o seu
    // próprio w/h/y são mantidos, senão o palco desenharia a ativa nos
    // dois lados (a ativa ia parar em items[1] e a parceira em items[0]).
    const maybeSwap = lay => {
      if (normalizeReadingDirection(direction) !== 'manga' || lay.items.length !== 2) return lay;
      const [i0, i1] = lay.items;
      return {
        w: lay.w, h: lay.h, foldX: lay.foldX,
        items: [
          { index: i0.index, x: i1.x, y: i0.y, w: i0.w, h: i0.h },
          { index: i1.index, x: i0.x, y: i1.y, w: i1.w, h: i1.h },
        ],
      };
    };
    // Dupla fixa marcada: se a ativa é uma das duas, o palco mostra o par
    // marcado (esquerda + direita), mesmo que a ativa seja a da direita.
    if (spread && pair && (a === pair.left || a === pair.right)) {
      const l = list[pair.left], r = list[pair.right];
      if (l && r) {
        const h = Math.max(l.h, r.h);
        return maybeSwap({
          w: l.w + SPREAD_GAP + r.w, h,
          items: [
            { index: pair.left, x: 0, y: Math.round((h - l.h) / 2), w: l.w, h: l.h },
            { index: pair.right, x: l.w + SPREAD_GAP, y: Math.round((h - r.h) / 2), w: r.w, h: r.h },
          ],
          foldX: l.w + SPREAD_GAP / 2,
        });
      }
    }
    if (!spread || a + 1 >= list.length) return single;
    const second = list[a + 1];
    if (second.is_alert || second.is_spine) return single;
    const h = Math.max(first.h, second.h);
    return maybeSwap({
      w: first.w + SPREAD_GAP + second.w, h,
      items: [
        { index: a, x: 0, y: Math.round((h - first.h) / 2), w: first.w, h: first.h },
        { index: a + 1, x: first.w + SPREAD_GAP, y: Math.round((h - second.h) / 2), w: second.w, h: second.h },
      ],
      foldX: first.w + SPREAD_GAP / 2,
    });
  }

  // ---- Página dupla linkada como uma só: "Junta" (unir pela sangria central) ----
  // A Junta é só visualização+edição: as duas páginas continuam separadas
  // no arquivo (.btpic v2, cada uma com as suas camadas), mas no palco elas
  // ficam juntas como uma tela só, sem o vão do spread, unidas pela
  // sangria central. Desenhar/pintar atravessa a dobra: o traço que cruza
  // o meio pinta nas duas páginas, e ao desunir (ou salvar/trocar de
  // página) as camadas voltam para a página certa, esquerda/direita,
  // conforme o estilo ocidental/mangá.
  // Sangria de uma página, em px (0 sem sangria): a sangria central é a
  // soma da sangria interna das duas páginas, centrada na dobra.
  function bleedPxOf(meta) {
    const m = meta || {};
    const mm = (m.bleed && m.bleed.enabled) ? (Number(m.bleed.mm) || 0) : 0;
    const dpi = Number(m.dpi) || 150;
    return mm / 25.4 * dpi;
  }
  // Geometria da Junta (pura, testada no node): as duas páginas lado a
  // lado, sem vão, cada uma com o seu próprio w/h/y (a mais baixa fica
  // centrada na vertical, como no spread). Devolve {w, h, foldX,
  // centreBleed:{x,w}, left:{x,y,w,h}, right:{x,y,w,h}} — left/right são
  // os lados VISUAIS (no mangá, a primeira lida fica à direita).
  function joinedSpreadGeometry(leftW, leftH, rightW, rightH, leftBleedPx, rightBleedPx) {
    const w = Math.max(0, leftW) + Math.max(0, rightW);
    const h = Math.max(leftH, rightH);
    const foldX = Math.max(0, leftW);
    const lb = Math.max(0, leftBleedPx || 0), rb = Math.max(0, rightBleedPx || 0);
    return {
      w, h, foldX,
      centreBleed: { x: foldX - lb, w: lb + rb },
      left: { x: 0, y: Math.round((h - leftH) / 2), w: leftW, h: leftH },
      right: { x: foldX, y: Math.round((h - rightH) / 2), w: rightW, h: rightH },
    };
  }
  // Mapeia um ponto da tela junta (coords do canvas junto) para a página
  // certa, em coords da página (pura, testada no node). Um traço que cruza
  // a dobra gera pontos dos dois lados conforme o ponteiro atravessa.
  function joinedPointToPage(x, y, geom) {
    if (!geom) return null;
    if (x < geom.foldX) return { side: 'left', x, y: y - geom.left.y };
    return { side: 'right', x: x - geom.foldX, y: y - geom.right.y };
  }

  // ---- Rótulo da página exibida no palco (#ed-current-page-label) ----
  // Nome de exibição de uma página: capa/contracapa pelo papel no livro,
  // as demais pelo número no documento ("Página 2").
  function pageDisplayName(metas, idx) {
    const m = (metas || [])[idx] || {};
    const title = String(m.title || '').trim();
    const role = m.is_cover_front ? 'Capa'
      : m.is_cover_back ? 'Contracapa'
      : m.is_spine ? 'Lombada'
      : m.is_alert ? 'Página de alerta' : '';
    if (role) return title && title !== role ? role + ' — ' + title : role;
    return title && !/^Página \d+$/.test(title) ? title : 'Página ' + (idx + 1);
  }
  // Vínculo automático página -> humor do .btmask pela convenção de nome
  // dos auto-rigs: normaliza caixa/acento com VidRig2D.normPtStr (mesma
  // função do Rig 2D) e reconhece palavras-chave da pré-lista de
  // expressões, com ou sem prefixo "Expressão —"/"Humor —". O nome de
  // exibição (meta.title) continua separado do ID interno
  // (meta.btmask.expression): renomear para um nome sem humor não desfaz
  // o vínculo; renomear para outro humor só revincula se o slot estiver
  // livre — duplicado vira conflito visível, nunca sobrescrita silenciosa.
  function btmaskExpressionFromPageName(name, defs) {
    const norm = (globalThis.VidRig2D && globalThis.VidRig2D.normPtStr)
      ? globalThis.VidRig2D.normPtStr
      : (v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const list = (defs && defs.length) ? defs : [
      { id: 'neutral', label: 'Neutra' }, { id: 'happy', label: 'Alegre' },
      { id: 'angry', label: 'Brava' }, { id: 'sad', label: 'Triste / preocupada' },
      { id: 'surprised', label: 'Surpresa' }, { id: 'bored', label: 'Entediada' },
      { id: 'embarrassed', label: 'Envergonhada' }, { id: 'pout', label: 'Beicinho' },
      { id: 'wink', label: 'Piscadinha / língua' },
      { id: 'mouthClosed', label: 'Boca fechada' },
      { id: 'mouthOpen', label: 'Boca aberta' }];
    const aliases = {
      mouthClosed: /\b(boca fechada|mouth ?closed)\b/,
      mouthOpen: /\b(boca aberta|mouth ?open)\b/,
      wink: /\b(piscadinha|piscada|lingua|wink)\b/,
      embarrassed: /\b(envergonhad[ao]|vergonha|embarrassed)\b/,
      surprised: /\b(surpres[ao]|surprised)\b/,
      bored: /\b(entediad[ao]|tedio|bored)\b/,
      pout: /\b(beicinho|beico|pout)\b/,
      angry: /\b(brav[ao]|raiva|angry)\b/,
      sad: /\b(triste|preocupad[ao]|sad)\b/,
      happy: /\b(alegre|feliz|happy)\b/,
      neutral: /\b(neutr[ao]|neutral|base)\b/,
    };
    const clean = norm(name).replace(/^\s*(expressao|humor)\b\s*[-—:/]?\s*/, '');
    for (const id of Object.keys(aliases)) {
      const def = list.find(d => d.id === id);
      if (!def) continue;
      const label = norm(def.label).replace(/\s*\/\s*/g, ' ');
      if (aliases[id].test(clean) || (label && clean.includes(label))) return def;
    }
    return null;
  }
  function btmaskNameLinkPlan(metas, idx, defs) {
    const list = metas || [];
    const meta = list[idx] || {};
    const def = btmaskExpressionFromPageName(meta.title, defs);
    if (!def) return { recognized: null, target: null, conflictIdx: -1, already: false };
    const target = def.id === 'neutral'
      ? { kind: 'base' } : { kind: 'expression', expression: def.id };
    const same = m => m && m.btmask && m.btmask.kind === target.kind &&
      (target.kind === 'base' || m.btmask.expression === target.expression);
    const conflictIdx = list.findIndex((m, i) => i !== idx && same(m));
    return { recognized: def, target, conflictIdx, already: same(meta) };
  }
  function btmaskPageLinkLabel(meta) {
    const link = meta && meta.btmask;
    if (!link) return '';
    if (link.kind === 'base') return 'Base / Neutra';
    if (link.kind !== 'expression') return '';
    const defs = (globalThis.BtVtuberMask && globalThis.BtVtuberMask.EXPRESSION_DEFS) || [];
    const def = defs.find(d => d.id === link.expression);
    return def ? def.label : link.expression;
  }
  // Tipo da página para o menu de contexto e os botões da faixa:
  // 'cover' | 'back' | 'spine' | 'alert' | 'miolo'. Pura, testada no node.
  function pageKind(metas, idx) {
    const m = (metas || [])[idx] || {};
    if (m.is_cover_front) return 'cover';
    if (m.is_cover_back) return 'back';
    if (m.is_spine) return 'spine';
    if (m.is_alert) return 'alert';
    return 'miolo';
  }
  // Numeração "Página X de Y" (pura, testada em node): conta só o miolo, na
  // ordem de leitura, e exclui capa, contracapa e página de alerta. A
  // direção não muda os números — a ordem armazenada já é a de leitura.
  // Devolve '' para capa/contracapa/lombada/alerta.
  function pageNumberLabel(metas, idx) {
    const list = metas || [];
    if (!list[idx] || list[idx].is_cover_front || list[idx].is_cover_back || list[idx].is_spine || list[idx].is_alert) return '';
    const miolo = mioloIndices(list);
    const pos = miolo.indexOf(idx);
    if (pos < 0) return '';
    return 'Página ' + (pos + 1) + ' de ' + miolo.length;
  }
  // ---- Texto alternativo por página (alt_text, .btpic v2) ----
  // Descrição opcional da página para leitor de tela (menu de contexto
  // da miniatura): página inteira ou por quadro, escrita pelo autor ou
  // rascunhada por IA e revisada por ele antes de salvar. Ausente/vazio
  // = sem descrição: a chave é omitida ao serializar e arquivo antigo
  // abre igual. alt_panels (opcional, v2) guarda [{text, poly}] com o
  // polígono normalizado (0..1) de cada quadro conhecido; alt_text
  // continua sendo a descrição composta que leitor de tela/PNG leem.
  // Funções puras, testadas no node.
  function normalizeAltText(value) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, 20000);
  }
  function pageAltText(meta) {
    return normalizeAltText(meta && meta.alt_text);
  }
  function normalizeAltPanels(value) {
    if (!Array.isArray(value)) return [];
    const out = value.slice(0, 64).map(item => {
      if (typeof item === 'string') return { text: normalizeAltText(item).slice(0, 5000), poly: null };
      if (!item || typeof item !== 'object') return { text: '', poly: null };
      let poly = null;
      if (Array.isArray(item.poly)) {
        const pts = item.poly.filter(pt => Array.isArray(pt) && pt.length >= 2
          && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
          .map(pt => [Math.round(Number(pt[0]) * 10000) / 10000,
                      Math.round(Number(pt[1]) * 10000) / 10000]);
        if (pts.length >= 3) poly = pts;
      }
      return { text: normalizeAltText(item.text).slice(0, 5000), poly };
    });
    while (out.length && !out[out.length - 1].text) out.pop();
    return out.some(x => x.text) ? out : [];
  }
  function pageAltPanels(meta) {
    return normalizeAltPanels(meta && meta.alt_panels);
  }
  function altPanelBounds(poly) {
    const pts = (poly || []).filter(pt => Array.isArray(pt) && pt.length >= 2
      && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])));
    if (pts.length < 3) return null;
    const xs = pts.map(pt => Number(pt[0])), ys = pts.map(pt => Number(pt[1]));
    const x = Math.min(...xs), y = Math.min(...ys);
    const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
    return (w > 0 && h > 0) ? { x, y, w, h } : null;
  }
  // Quadros conhecidos de uma página: camadas com panelPoly válido
  // (modelo/grade de quadrinhos importado). Sem panelPoly, nenhum
  // quadro é inventado. Polígonos idênticos (camada copiada) contam 1x.
  function altPanelsFromLayers(layers) {
    const seen = new Set(), out = [];
    (layers || []).forEach(layer => {
      const bounds = layer && altPanelBounds(layer.panelPoly);
      if (!bounds) return;
      const key = layer.panelPoly.map(pt => Math.round(pt[0]) + ',' + Math.round(pt[1])).join(';');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ index: out.length, name: layer.name || '', poly: layer.panelPoly, bounds });
    });
    return out;
  }
  // Ordem de leitura dos quadros: faixas de cima para baixo; dentro da
  // faixa, esquerda→direita no Ocidental e direita→esquerda no Mangá.
  // panels: [{bounds}] ou [{poly}]. Devolve índices na ordem de leitura.
  function altPanelReadingOrder(panels, direction) {
    const dir = normalizeReadingDirection(direction);
    const items = (panels || []).map((panel, i) => ({
      i, b: (panel && panel.bounds) || altPanelBounds(panel && panel.poly),
    })).filter(x => x.b);
    items.sort((a, b) => (a.b.y - b.b.y) || (a.b.x - b.b.x));
    const rows = [];
    items.forEach(item => {
      const cy = item.b.y + item.b.h / 2;
      const row = rows.find(r => {
        const overlap = Math.min(r.bottom, item.b.y + item.b.h) - Math.max(r.top, item.b.y);
        return overlap > 0.3 * Math.min(r.bottom - r.top, item.b.h) || (cy >= r.top && cy <= r.bottom);
      });
      if (row) {
        row.items.push(item);
        row.top = Math.min(row.top, item.b.y);
        row.bottom = Math.max(row.bottom, item.b.y + item.b.h);
      } else rows.push({ top: item.b.y, bottom: item.b.y + item.b.h, items: [item] });
    });
    const out = [];
    rows.forEach(row => {
      row.items.sort((a, b) => dir === 'manga' ? b.b.x - a.b.x : a.b.x - b.b.x);
      row.items.forEach(item => out.push(item.i));
    });
    return out;
  }
  // Compõe o alt_text da página a partir das descrições por quadro,
  // na ordem de leitura. Quadro sem descrição é pulado, mas a
  // numeração preserva a posição real ("Quadro 3" continua 3).
  function composeAltTextFromPanels(texts, panels, direction) {
    const list = texts || [];
    const order = panels && panels.length
      ? altPanelReadingOrder(panels, direction)
      : list.map((_, i) => i);
    return order.map((idx, pos) => {
      const text = normalizeAltText(list[idx]);
      return text ? 'Quadro ' + (pos + 1) + ': ' + text : '';
    }).filter(Boolean).join('\n').slice(0, 20000);
  }
  // Descrições por quadro guardadas, já na ordem de leitura.
  function altPanelsReadingEntries(meta, direction) {
    const panels = pageAltPanels(meta);
    if (!panels.length) return [];
    const order = panels.some(x => x.poly)
      ? altPanelReadingOrder(panels, direction)
      : panels.map((_, i) => i);
    return order.map((idx, pos) => ({
      n: pos + 1,
      alt_text: panels[idx].text,
      has_alt_text: !!panels[idx].text,
    }));
  }
  function altMissingSummary(metas) {
    const list = metas || [];
    const described = list.filter(m => pageAltText(m)).length;
    return { total: list.length, described, missing: list.length - described };
  }
  // Opt-out das descrições só faz sentido onde a descrição iria: o PNG
  // (iTXt) e o PDF marcado (patch v1.10.29). Acompanhante .txt/.json é
  // opt-in explícito; .btpic é o documento e continua guardando;
  // JPG/PSD/SVG já não levam alt. No PDF, o opt-out vence a opção de
  // incluir o texto alternativo, sem apagar a descrição do documento.
  function altOptOutApplies(fmt) {
    return fmt === 'png' || fmt === 'pdf';
  }
  // Opção "Incluir texto alternativo no PDF (PDF marcado)": só no PDF,
  // só com alguma descrição definida na criação/edição da página
  // (nada é gerado na exportação) e nunca com o opt-out marcado.
  // Desabilitada sempre com o motivo ao lado. Função pura.
  function altPdfOptionState(metas, fmt, optOut) {
    const sum = altMissingSummary(metas);
    if (fmt !== 'pdf') {
      return { visible: false, disabled: true, described: sum.described, total: sum.total,
        reason: 'Só vale para o PDF.' };
    }
    if (optOut) {
      return { visible: true, disabled: true, described: sum.described, total: sum.total,
        reason: 'O opt-out das descrições está marcado: o PDF sai sem texto alternativo (a descrição continua no documento).' };
    }
    if (!sum.described) {
      return { visible: true, disabled: true, described: 0, total: sum.total,
        reason: 'Nenhuma página tem descrição ainda — escreva em Texto alternativo (botão direito na miniatura) para poder incluir no PDF.' };
    }
    return { visible: true, disabled: false, described: sum.described, total: sum.total,
      reason: sum.described + ' de ' + sum.total + ' página(s) com descrição vão como texto alternativo (PDF marcado, ordem de leitura); página sem descrição sai sem alt inventado.' };
  }
  // Alerta discreto de páginas sem descrição no modal de exportar:
  // inline, nunca bloqueia. Some com opt-out marcado, formato que não
  // leva descrição, tudo descrito ou "não avisar de novo".
  function altExportWarningState(metas, fmt, optOut, dismissed) {
    const sum = altMissingSummary(metas);
    const relevant = ['png', 'pdf', 'btpic', 'alt-txt', 'alt-json'].includes(fmt);
    const show = relevant && !optOut && !dismissed && sum.missing > 0;
    return {
      show, missing: sum.missing, total: sum.total, described: sum.described,
      message: show
        ? '💬 ' + sum.missing + ' de ' + sum.total + ' página(s) sem texto alternativo. '
          + 'Você pode exportar assim mesmo — a descrição é opcional.'
        : '',
    };
  }
  // Botão de autogeração: IA desabilitada no Studio (bt_ai_disabled,
  // via window.btAiDisabled) desabilita o botão, com o motivo.
  function altAiButtonState(aiDisabled, busy) {
    if (aiDisabled) {
      return { disabled: true, reason: 'Recursos de IA desativados nas Configurações do Studio — a autogeração fica desabilitada. A descrição manual continua funcionando.' };
    }
    if (busy) return { disabled: true, reason: 'Gerando rascunho…' };
    return { disabled: false, reason: '' };
  }
  // Nome acessível da miniatura: identifica a página e diz se tem
  // descrição, sem despejar a descrição inteira na faixa (quem anuncia
  // o texto é o palco, ao abrir a página).
  function pageAccessibleName(metas, idx) {
    const list = metas || [];
    const label = pageNumberLabel(list, idx) || pageDisplayName(list, idx);
    const title = String((list[idx] || {}).title || '').trim();
    const named = title && !/^Página \d+$/.test(title) && !label.includes(title)
      ? ', nome: ' + title : '';
    const bt = (list[idx] || {}).btmask;
    const link = bt && bt.kind === 'base' ? 'Base / Neutra'
      : bt && bt.kind === 'expression' ? bt.expression : '';
    return label + named + (link ? ', vinculada ao humor ' + link + ' do .btmask' : '') +
      (pageAltText(list[idx]) ? ', com texto alternativo' : ', sem texto alternativo');
  }
  // Nome acessível do palco (canvas role=img): sem descrição, o nome
  // genérico do v1.10.25; com descrição, "Página X de Y. <descrição>"
  // (capa/contracapa/lombada/alerta pelo papel, fora da numeração).
  // Na dupla visível, as duas descrições na ordem de leitura.
  function stageAccessibleName(metas, activePage, spread, pair) {
    const generic = 'Palco do Editor de Imagens (página em edição)';
    const list = metas || [];
    if (!list.length) return generic;
    const a = Math.max(0, Math.min(activePage || 0, list.length - 1));
    let shown = [a];
    if (spread && pair && (a === pair.left || a === pair.right)) shown = [pair.left, pair.right];
    else if (spread && a + 1 < list.length) shown = [a, a + 1];
    const labelOf = i => pageNumberLabel(list, i) || pageDisplayName(list, i);
    if (shown.length === 2) {
      if (!shown.some(i => pageAltText(list[i]))) return generic;
      return 'Palco do Editor de Imagens. ' + shown.map(i =>
        labelOf(i) + ': ' + (pageAltText(list[i]) || 'sem texto alternativo')).join(' ');
    }
    const alt = pageAltText(list[a]);
    return alt ? labelOf(a) + '. ' + alt : generic;
  }
  // Descrições na ordem do documento, que já é a ordem de leitura
  // (capa, alerta na sua ponta, miolo, contracapa, lombada).
  function altTextEntries(metas) {
    return (metas || []).map((m, i) => ({
      index: i,
      label: pageNumberLabel(metas, i) || pageDisplayName(metas, i),
      alt_text: pageAltText(m),
    }));
  }
  // ---- Exportação acompanhante do texto alternativo (.txt/.json) ----
  // O metadado do PNG (iTXt Description) pode ser removido no upload
  // pelas plataformas; o arquivo acompanhante leva as descrições em
  // ordem de leitura, prontas para colar onde for publicar. A ordem é
  // montada explicitamente (não só a armazenada): capa primeiro; alerta
  // antes do miolo no ocidental e depois do miolo no mangá; miolo na
  // ordem de leitura; contracapa e lombada no fim, fora da numeração.
  // Página sem descrição entra marcada como sem descrição — nada é
  // inventado. Com quadros descritos, cada quadro entra na ordem de
  // leitura (campo opcional alt_panels no .json v1). Funções puras.
  function altTextReadingEntries(metas, direction) {
    const list = metas || [];
    const dir = normalizeReadingDirection(direction);
    const miolo = mioloIndices(list);
    const ofKind = kind => list.map((m, i) => i).filter(i => pageKind(list, i) === kind);
    const order = [
      ...ofKind('cover'),
      ...(dir === 'manga' ? [] : ofKind('alert')),
      ...miolo,
      ...(dir === 'manga' ? ofKind('alert') : []),
      ...ofKind('back'),
      ...ofKind('spine'),
    ];
    const seen = new Set(order);
    list.forEach((m, i) => { if (!seen.has(i)) order.push(i); });
    return order.map((idx, pos) => {
      const kind = pageKind(list, idx);
      const pageNumber = kind === 'miolo' ? miolo.indexOf(idx) + 1 : null;
      return {
        order: pos + 1,
        index: idx,
        kind,
        label: pageNumberLabel(list, idx) || pageDisplayName(list, idx),
        page_number: pageNumber,
        page_total: kind === 'miolo' ? miolo.length : null,
        alt_text: pageAltText(list[idx]),
        has_alt_text: !!pageAltText(list[idx]),
        ...(altPanelsReadingEntries(list[idx], dir).length
          ? { alt_panels: altPanelsReadingEntries(list[idx], dir) } : {}),
      };
    });
  }
  function altTextCompanionTxt(metas, direction, title) {
    const dir = normalizeReadingDirection(direction);
    const name = String(title || '').trim();
    const lines = [
      'Texto alternativo' + (name ? ' — ' + name : ''),
      'Direção de leitura: ' + (dir === 'manga'
        ? 'Mangá (da direita para a esquerda)'
        : 'Ocidental (da esquerda para a direita)'),
      '',
    ];
    altTextReadingEntries(metas, dir).forEach(e => {
      lines.push(e.label);
      if (e.alt_panels && e.alt_panels.length) {
        const composed = e.alt_panels.filter(p => p.alt_text)
          .map(p => 'Quadro ' + p.n + ': ' + p.alt_text).join('\n');
        if (e.alt_text && e.alt_text !== composed) lines.push(e.alt_text);
        e.alt_panels.forEach(p => lines.push(
          'Quadro ' + p.n + ': ' + (p.alt_text || '(sem descrição)')));
      } else {
        lines.push(e.alt_text || '(sem descrição)');
      }
      lines.push('');
    });
    return lines.join('\n');
  }
  function altTextCompanionJson(metas, direction, title) {
    const dir = normalizeReadingDirection(direction);
    return JSON.stringify({
      format: 'biazzitech-alt-text',
      version: 1,
      title: String(title || '').trim(),
      reading_direction: dir,
      pages: altTextReadingEntries(metas, dir),
    }, null, 2) + '\n';
  }
  // Nome do arquivo acompanhante: base do documento + sufixo claro.
  // Mantém acentos (UTF-8); tira extensão e caracteres proibidos em
  // nome de arquivo. Sem base utilizável, cai para "arte".
  function altTextCompanionFileName(baseName, fmt) {
    const ext = fmt === 'json' ? 'json' : 'txt';
    let base = String(baseName || '').trim().replace(/\.[a-z0-9]+$/i, '');
    base = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
    if (!base) base = 'arte';
    return base + '_texto-alternativo.' + ext;
  }
  // PNG: embute a descrição num chunk iTXt "Description" (UTF-8), logo
  // depois do IHDR, removendo um Description anterior para não duplicar.
  // Pura (bytes -> bytes), testada no node. Sem descrição ou sem ser
  // PNG, devolve os bytes como vieram.
  function pngCrc32(bytes) {
    let table = pngCrc32._table;
    if (!table) {
      table = [];
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table.push(c >>> 0);
      }
      pngCrc32._table = table;
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function pngWithAltText(bytes, altText) {
    const alt = normalizeAltText(altText);
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!alt || !bytes || bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) return bytes;
    const enc = new TextEncoder();
    const keyword = enc.encode('Description');
    const lang = enc.encode('pt-BR');
    const text = enc.encode(alt);
    const data = new Uint8Array(keyword.length + 1 + 2 + lang.length + 1 + 1 + text.length);
    let o = 0;
    data.set(keyword, o); o += keyword.length + 1; // palavra-chave + NUL
    data[o++] = 0; data[o++] = 0;                  // sem compressão
    data.set(lang, o); o += lang.length + 1;       // idioma + NUL
    o += 1;                                        // palavra traduzida vazia + NUL
    data.set(text, o);
    const type = enc.encode('iTXt');
    const chunk = new Uint8Array(12 + data.length);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, data.length);
    chunk.set(type, 4);
    chunk.set(data, 8);
    dv.setUint32(8 + data.length, pngCrc32(chunk.subarray(4, 8 + data.length)));
    // Reconstrói: assinatura + IHDR + iTXt novo + resto, sem um
    // Description antigo (iTXt/tEXt) para a descrição não duplicar.
    const parts = [bytes.subarray(0, 8)];
    let pos = 8, inserted = false;
    while (pos + 12 <= bytes.length) {
      const len = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getUint32(0);
      const end = pos + 12 + len;
      if (end > bytes.length) break;
      const name = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
      let drop = false;
      if (name === 'iTXt' || name === 'tEXt') {
        const kw = bytes.subarray(pos + 8, pos + 8 + Math.min(len, 80));
        const nul = kw.indexOf(0);
        drop = nul > 0 && String.fromCharCode.apply(null, Array.from(kw.subarray(0, nul))) === 'Description';
      }
      if (!drop) parts.push(bytes.subarray(pos, end));
      if (name === 'IHDR' && !inserted) { parts.push(chunk); inserted = true; }
      pos = end;
      if (name === 'IEND') break;
    }
    if (!inserted) return bytes;
    const total = parts.reduce((n, part) => n + part.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    parts.forEach(part => { out.set(part, at); at += part.length; });
    return out;
  }

  // Rótulo acima da visualização (puro, testado em node): a página ativa, ou
  // as duas do spread quando a dupla está ligada — "Página 2", "Páginas 2 e 3",
  // "Capa", "Contracapa". Espelha o que spreadLayout() mostra no palco: par
  // marcado só vale com a dupla ligada e a ativa sendo uma das duas; senão,
  // dupla ligada mostra a ativa e a seguinte; a última ímpar fica sozinha.
  function currentPageLabel(metas, activePage, spread, pair) {
    const list = metas || [];
    if (!list.length) return '';
    const a = Math.max(0, Math.min(activePage || 0, list.length - 1));
    let shown = [a];
    if (spread && pair && (a === pair.left || a === pair.right)) shown = [pair.left, pair.right];
    else if (spread && a + 1 < list.length) shown = [a, a + 1];
    if (shown.length === 2) {
      const plain = shown.every(i => !list[i].is_cover_front && !list[i].is_cover_back);
      const named = shown.some(i => {
        const t = String(list[i].title || '').trim();
        return t && !/^Página \d+$/.test(t);
      });
      if (plain && !named) return 'Páginas ' + (shown[0] + 1) + ' e ' + (shown[1] + 1);
      return pageDisplayName(list, shown[0]) + ' + ' + pageDisplayName(list, shown[1]);
    }
    const one = shown[0];
    const miolo = list.map((m, i) => i).filter(i =>
      !(list[i].is_cover_front || list[i].is_cover_back || list[i].is_spine || list[i].is_alert));
    const number = miolo.includes(one)
      ? 'Página ' + (miolo.indexOf(one) + 1) + ' de ' + miolo.length : '';
    const display = pageDisplayName(list, one);
    return number && display !== number && !/^Página \d+$/.test(display)
      ? number + ' — ' + display : display;
  }
  // Escreve o rótulo no cabeçalho do palco; chamada no fim de
  // renderPagesStrip(), que roda a cada troca de página, Dupla liga/desliga,
  // marcar/desmarcar dupla fixa, reordenar, duplicar e apagar.
  function updateCurrentPageLabel() {
    const el = $('ed-current-page-label');
    if (!el) return;
    const metas = state.pages.map(e => e.meta);
    el.textContent = currentPageLabel(metas, state.activePage, state.spread, markedPairOfActive()) + (state.joined ? ' — Junta' : '');
    const stage = $('ed-display');
    if (stage) {
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', stageAccessibleName(metas, state.activePage, state.spread, markedPairOfActive()));
    }
  }

  // ---- Marcar páginas como dupla fixa (.btpic v2, page.spread_id) ----
  // Uma dupla fixa é um spread que o usuário marcou: as duas páginas passam
  // a aparecer juntas como dupla no palco (⧉ Dupla), na Visualizar impressão
  // e na exportação, até desmarcar. Página única continua o padrão.
  // Regra principal (Fausto) — paridade/ordem do livro: capa sozinha, miolo
  // em duplas, contracapa sozinha. Contando só o miolo (1-based), um spread
  // válido é (1,2), (3,4), (5,6)...: a segunda página está numa posição PAR.
  // Se a segunda estiver numa posição ÍMPAR (ex.: miolo 2 e 3), ela sairia
  // sozinha em outra página na impressão, em vez de ficar junto com a
  // primeira como dupla — moldura vermelha.
  // Na brochura, a imposição (bookletOrder) decide quais páginas ficam
  // frente a frente na folha: lá os spreads são (2,3), (4,5)... do miolo.
  // Por isso a dupla marcada vale para a ordem do livro (digital/normal):
  // na prévia em modo Brochura, as duplas seguem a imposição, não a
  // marcação — o manual explica a diferença.
  // Índices de miolo (sem capa, contracapa, lombada e sem a página de alerta), na ordem do documento.
  function mioloIndices(metas) {
    const list = metas || [];
    return list.map((m, i) => i).filter(i => !(list[i] && (list[i].is_cover_front || list[i].is_cover_back || list[i].is_spine || list[i].is_alert)));
  }
  // Índices das páginas especiais, ou null. Puras, testadas no node.
  function coverFrontIndex(metas) {
    const list = metas || [];
    const i = list.findIndex(m => m && m.is_cover_front);
    return i >= 0 ? i : null;
  }
  function coverBackIndex(metas) {
    const list = metas || [];
    const i = list.findIndex(m => m && m.is_cover_back);
    return i >= 0 ? i : null;
  }
  function spinePageIndex(metas) {
    const list = metas || [];
    const i = list.findIndex(m => m && m.is_spine);
    return i >= 0 ? i : null;
  }
  // Onde uma página nova do miolo entra quando a ativa é especial
  // (capa/contracapa/lombada/alerta): logo depois do último miolo, sem
  // cair depois da contracapa nem da lombada. Pura, testada no node.
  function mioloInsertIndex(metas) {
    const list = metas || [];
    const miolo = mioloIndices(list);
    if (miolo.length) return miolo[miolo.length - 1] + 1;
    const cover = coverFrontIndex(list);
    return cover != null ? cover + 1 : list.length;
  }
  // Onde a contracapa entra: no fim do documento, antes da lombada
  // quando ela existe (a lombada fecha o livro, depois da contracapa).
  function backInsertIndex(metas) {
    const list = metas || [];
    const spine = spinePageIndex(list);
    return spine != null ? spine : list.length;
  }
  // Onde a lombada entra: depois da contracapa quando ela existe,
  // senão no fim do documento. Nunca no meio do miolo. Pura.
  function spineInsertIndex(metas) {
    const list = metas || [];
    const back = coverBackIndex(list);
    return back != null ? back + 1 : list.length;
  }
  // Largura da lombada em mm (pura, espelho de reading_direction.spine_width_mm):
  // folhas = teto(miolo/2), largura = folhas x 0,10 mm, mínimo 3 mm
  // (abaixo disso não cabe texto na lombada — mesma regra da capa para
  // gráfica do editor de texto).
  function spineMm(mioloCount) {
    const sheets = Math.ceil(Math.max(0, mioloCount || 0) / 2);
    return Math.max(3, Math.round(sheets * 0.1 * 10) / 10);
  }
  // Largura da lombada em px (pura, testada no node): com papel conhecido,
  // mm -> px pelo DPI; sem papel (pixel art livre), uma tira de 1/8 da
  // largura da página, com mínimo de 16 px. A altura é a da página.
  function spineWidthPx(mioloCount, paper, dpi, fallbackW) {
    const mm = spineMm(mioloCount);
    if (paper && PAPER_PRESETS[paper]) return Math.max(1, Math.round(mmToPx(mm, dpi)));
    return Math.max(16, Math.round((fallbackW || 128) / 8));
  }
  // Índice da página de alerta, ou null.
  function alertPageIndex(metas) {
    const list = metas || [];
    const i = list.findIndex(m => m && m.is_alert);
    return i >= 0 ? i : null;
  }
  // Onde o alerta entra no documento (posição de inserção): primeira página
  // do miolo na leitura ocidental, última na leitura mangá (sempre entre
  // capa e contracapa, quando existem).
  function alertInsertIndex(metas, direction) {
    const list = metas || [];
    const miolo = mioloIndices(list);
    if (miolo.length) {
      return normalizeReadingDirection(direction) === 'manga' ? miolo[miolo.length - 1] + 1 : miolo[0];
    }
    const cover = list.findIndex(m => m && m.is_cover_front);
    return cover >= 0 ? cover + 1 : list.length;
  }
  // Parceira da página idx numa dupla marcada, ou null.
  function spreadPairPartner(metas, idx) {
    const list = metas || [];
    const m = list[idx];
    if (!m || !m.spread_id) return null;
    const j = list.findIndex((x, k) => k !== idx && x && x.spread_id === m.spread_id);
    return j >= 0 ? j : null;
  }
  // Duplas marcadas, {left, right, spread_id}, na ordem do documento.
  function markedSpreadPairs(metas) {
    const list = metas || [];
    const seen = new Set(), out = [];
    list.forEach((m, i) => {
      if (!m || !m.spread_id || seen.has(m.spread_id)) return;
      const j = spreadPairPartner(list, i);
      if (j == null) return;
      seen.add(m.spread_id);
      out.push({ left: Math.min(i, j), right: Math.max(i, j), spread_id: m.spread_id });
    });
    return out;
  }
  // Validação básica de um par candidato (first, second na ordem do clique —
  // a ordem do clique NÃO importa: o par é ordenado pela ordem do documento
  // e a visualização respeita o estilo, ocidental/mangá): mesma página,
  // capa/alerta com miolo, não consecutivas, papel/orientação/DPI
  // diferentes, já marcada com outra página.
  function spreadPairBasicValidation(metas, first, second) {
    const list = metas || [];
    const reasons = [];
    const a = Math.min(first, second), b = Math.max(first, second); // ordem do documento, não do clique
    if (a === b) reasons.push('Selecione duas páginas diferentes.');
    const ma = list[a], mb = list[b];
    if (!ma || !mb) reasons.push('Página não encontrada.');
    else {
      if (ma.is_cover_front || ma.is_cover_back || mb.is_cover_front || mb.is_cover_back || ma.is_alert || mb.is_alert || ma.is_spine || mb.is_spine)
        reasons.push('Capa, contracapa, lombada ou página de alerta não pode ser dupla com o miolo — a capa fica sozinha no livro.');
      if (Math.abs(b - a) !== 1)
        reasons.push('Páginas não consecutivas — a impressão sairia fora de ordem.');
      if (ma.paper !== mb.paper || ma.orientation !== mb.orientation || ma.dpi !== mb.dpi)
        reasons.push('Papel, orientação ou DPI diferentes — as duas páginas teriam tamanhos diferentes no spread.');
      const pa = spreadPairPartner(list, a), pb = spreadPairPartner(list, b);
      if (pa != null && pa !== b)
        reasons.push('Página ' + (a + 1) + ' já está marcada como dupla com a página ' + (pa + 1) + '.');
      if (pb != null && pb !== a)
        reasons.push('Página ' + (b + 1) + ' já está marcada como dupla com a página ' + (pb + 1) + '.');
    }
    return { valid: reasons.length === 0, reasons };
  }
  // Paridade de um par, só ela (pura, testada no node): contando só o
  // miolo (1-based), a segunda página do spread tem que estar numa posição
  // PAR no ocidental e ÍMPAR no mangá (lá os pares válidos são (2,3),
  // (4,5)...). Segunda na posição errada sairia sozinha na impressão.
  // Capa/contracapa/alerta não entram na paridade: devolve válido.
  function spreadPairParityValid(metas, first, second, direction) {
    const list = metas || [];
    const a = Math.min(first, second), b = Math.max(first, second);
    if (!list[a] || !list[b] || list[a].is_cover_front || list[a].is_cover_back || list[b].is_cover_front || list[b].is_cover_back || list[a].is_alert || list[b].is_alert || list[a].is_spine || list[b].is_spine)
      return { valid: true, reasons: [] };
    const miolo = mioloIndices(list);
    const p = miolo.indexOf(a), q = miolo.indexOf(b);
    if (p < 0 || q < 0 || Math.abs(q - p) !== 1) return { valid: true, reasons: [] };
    const secondMioloPos = Math.max(p, q) + 1; // 1-based
    if (normalizeReadingDirection(direction) === 'manga') {
      if (secondMioloPos % 2 === 0)
        return { valid: false, reasons: ['No modo mangá, a dupla válida é (2,3), (4,5)... — a segunda página em ordem par sairia sozinha em outra página.'] };
    } else if (secondMioloPos % 2 === 1) {
      return { valid: false, reasons: ['Segunda página em ordem ímpar — na impressão ela sairia sozinha em outra página.'] };
    }
    return { valid: true, reasons: [] };
  }
  // Validação completa: básica + regra principal da paridade, conforme a
  // direção. Usa spreadPairParityValid para a paridade.
  function spreadPairValidation(metas, first, second, direction) {
    const base = spreadPairBasicValidation(metas, first, second);
    const parity = spreadPairParityValid(metas, first, second, direction);
    return { valid: base.valid && parity.valid, reasons: base.reasons.concat(parity.reasons) };
  }
  // A moldura vermelha só aparece na TENTATIVA de arrastar (regra do Fausto):
  // dada uma ordem hipotética das páginas (array de índices antigos, como a
  // que reorderPagesPlan devolve), diz se algum par marcado ficaria com a
  // paridade quebrada nessa ordem — ou seja, se soltar o arraste ali
  // quebraria o par na impressão. Pura, testada no node. Devolve
  // {breaks, pairs:[{left, right, oldLeft, oldRight, reasons}]} — left/right
  // são as posições na ordem nova, oldLeft/oldRight são os índices atuais
  // das páginas do par (as abas que ficam com a moldura vermelha durante
  // a tentativa). Só a paridade pode quebrar num arraste: o par viaja
  // junto e continua consecutivo, com o mesmo papel/DPI.
  function wouldBreakMarkedSpread(metas, order, direction) {
    const list = metas || [];
    const newMetas = (order || []).map(i => list[i]);
    const pairs = [];
    markedSpreadPairs(newMetas).forEach(pr => {
      const v = spreadPairParityValid(newMetas, pr.left, pr.right, direction);
      if (!v.valid) pairs.push({ left: pr.left, right: pr.right, oldLeft: order[pr.left], oldRight: order[pr.right], reasons: v.reasons });
    });
    return { breaks: pairs.length > 0, pairs };
  }
  // Duplas marcadas com disposição inválida, para avisar na
  // exportação/prévia (por escrito, não com moldura vermelha permanente).
  // {left, right, spread_id, valid, reasons}.
  function markedSpreadWarnings(metas, direction) {
    return markedSpreadPairs(metas).map(p => {
      const v = spreadPairValidation(metas, p.left, p.right, direction);
      return { left: p.left, right: p.right, spread_id: p.spread_id, valid: v.valid, reasons: v.reasons };
    }).filter(w => !w.valid);
  }

  // ---- Arrastar páginas na faixa (reordenar, tal como as layers) ----
  // Plano puro da reordenação por arraste: a unidade arrastada é a página,
  // ou o par marcado inteiro se ela for de uma dupla fixa — o par viaja
  // junto, na mesma ordem interna, sem separar. O alvo também é a unidade
  // inteira: soltar no meio de outro par marcado não o separa, cai antes
  // ou depois dele (side 'before'/'after' da aba-alvo).
  // Capa/contracapa não saem do lugar de capa: arrastar a capa (ou a
  // contracapa) para o meio do miolo é bloqueado, e uma página do miolo
  // não pode cair antes da capa nem depois da contracapa — as capas não
  // se separam. A paridade da dupla marcada BLOQUEIA o soltar: se a nova
  // posição deixar a segunda página em ordem ímpar, a moldura das duas
  // fica vermelha DURANTE a tentativa (startPageDrag, classe
  // .ed-page-tab-invalid-drop) e o edMovePage bloqueia o arraste com o
  // motivo na barra de status — sem moldura vermelha permanente na faixa
  // (regra do Fausto). wouldBreakMarkedSpread decide, com a ordem
  // hipotética que este plano devolve.
  // Devolve {order, active, movedUnit, blocked, reason}: order é a nova
  // ordem dos índices antigos; active é o novo índice da página ativa;
  // movedUnit é a unidade movida (1 página, ou as 2 do par); blocked diz
  // se o arraste não pode acontecer.
  function reorderPagesPlan(metas, from, target, side, activePage) {
    const list = metas || [];
    const n = list.length;
    const identity = list.map((_, i) => i);
    const blocked = reason => ({ order: identity, active: activePage, movedUnit: [], blocked: true, reason });
    if (!Number.isFinite(from) || !Number.isFinite(target) || from < 0 || from >= n || target < 0 || target >= n)
      return blocked('Página não encontrada.');
    const unitOf = idx => {
      const p = spreadPairPartner(list, idx);
      return p == null ? [idx] : [Math.min(idx, p), Math.max(idx, p)];
    };
    const unit = unitOf(from);
    const targetUnit = unitOf(target);
    // Capa/contracapa/lombada não se arrastam para o meio do miolo.
    if (unit.some(i => list[i] && (list[i].is_cover_front || list[i].is_cover_back || list[i].is_spine)))
      return blocked('A capa fica na borda do livro — não dá para arrastar a capa, a contracapa nem a lombada para o meio do miolo.');
    // Soltar sobre a própria unidade: nada muda.
    if (unit.includes(target))
      return { order: identity, active: activePage, movedUnit: [], blocked: false, reason: '' };
    // Nova ordem: tira a unidade e insere antes/depois da unidade-alvo inteira.
    const rest = identity.filter(i => !unit.includes(i));
    let at = rest.indexOf(targetUnit[0]);
    if (side === 'after') at = rest.indexOf(targetUnit[targetUnit.length - 1]) + 1;
    if (at < 0) at = rest.length;
    const order = [...rest.slice(0, at), ...unit, ...rest.slice(at)];
    // A capa continua no começo e a contracapa no fim do livro (quando já
    // estavam nas bordas): o miolo não pode cair antes da capa nem depois
    // da contracapa, e as capas não se separam. A lombada fecha o livro:
    // fica sempre por último, logo depois da contracapa, e o miolo não
    // pode cair depois dela.
    const front = list.findIndex(m => m && m.is_cover_front);
    const back = list.findIndex(m => m && m.is_cover_back);
    const spine = list.findIndex(m => m && m.is_spine);
    if (front === 0 && order.indexOf(front) !== 0)
      return blocked('Não dá para colocar uma página do miolo antes da capa.');
    if (spine >= 0 && order.indexOf(spine) !== n - 1)
      return blocked('Não dá para colocar uma página do miolo depois da lombada.');
    if (back >= 0) {
      const expectedBack = spine >= 0 ? n - 2 : n - 1;
      if (back === expectedBack && order.indexOf(back) !== expectedBack)
        return blocked('Não dá para colocar uma página do miolo depois da contracapa.');
    }
    return { order, active: order.indexOf(activePage), movedUnit: unit, blocked: false, reason: '' };
  }

  const state = {
    inited: false,
    w: 32,
    h: 32,
    layers: [],
    activeLayer: 0,
    // Multipágina (.btpic v2): só a página ativa vive como camadas-canvas;
    // as demais vivem como payload serializado em pages[i].payload.
    pages: [],
    activePage: 0,
    spread: false, // página dupla: só visualização (ativa + seguinte lado a lado); padrão: página única
    joined: false, // Junta: as duas páginas do spread como uma tela só (edição atravessa a dobra); sessão, não vai para o arquivo
    _joined: null, // dados da Junta ativa: índices, geometria, undos e camadas originais de cada lado
    readingDirection: 'ocidental', // direção de leitura do documento: 'ocidental' (esquerda→direita) ou 'manga' (direita→esquerda)
    selectedPages: [], // seleção para marcar como dupla: índices na ordem do clique (0, 1, 2 ou mais; com 3+ o botão não linka)
    btpicVersion: 2, // 1 = arquivo v1 legado aberto (só leitura/1 página); 2 = v2
    title: '',
    tool: 'pencil',
    shape: 'square',
    size: 1,
    tol: 24,
    paintTransparent: false,
    zoom: 12,
    panX: 0,
    panY: 0,
    viewRot: 0, // rotação da VISTA (multi-touch), em graus; não altera a arte
    opts: { grid: true, gridStep: 1, ruler: true, reticle: true, checker: true },
    cursor: { x: -1, y: -1, inside: false },
    drawing: false,
    panning: false,
    spaceDown: false,
    lastPt: null,
    shapeStart: null,
    selection: null,
    polySelection: null,
    selInverted: false,
    lassoPts: [],
    freePts: [],
    polyPts: [],
    shapePreview: null,
    pendingShape: null,
    shapeDrag: null,
    customBrush: null,
    sym: { mode: 'off', cx: null, cy: null, angle: 45, guides: true, dragging: false },
    undoStack: [],
    redoStack: [],
    sourceName: '',
    galleryFileName: '',
    btmaskSource: null, // .btmask de origem (round-trip editor -> .btmask)
  };

  function $(id) { return document.getElementById(id); }

  function createLayer(name, w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return { id: Math.random().toString(36).slice(2, 9), name, visible: true, opacity: 1, blend: 'source-over', canvas: c, ctx: c.getContext('2d', { willReadFrequently: true }) };
  }

  function cloneLayersSnapshot() {
    return {
      w: state.w,
      h: state.h,
      activeLayer: state.activeLayer,
      layers: state.layers.map(l => {
        const copy = createLayer(l.name, state.w, state.h);
        copy.id = l.id;
        copy.visible = l.visible;
        copy.opacity = l.opacity;
        copy.blend = l.blend || 'source-over';
        if (l.isGroup) copy.isGroup = true;
        if (l.groupId) copy.groupId = l.groupId;
        if (l.collapsed) copy.collapsed = true;
        if (l.linked) copy.linked = true;
        if (l.isRef) copy.isRef = true;
        if (l.kind) copy.kind = l.kind; // ex.: 'bleed-marks' (camada paramétrica, sem raster)
        if (l.isGuide3D) copy.isGuide3D = true;
        if (l.guide3d) copy.guide3d = JSON.parse(JSON.stringify(l.guide3d));
        if (l.panelPoly) copy.panelPoly = l.panelPoly.map(p => [p[0], p[1]]);
        if (l.panelOverflow) copy.panelOverflow = true;
        if (l.panelHiddenFrame) copy.panelHiddenFrame = true;
        if (l.textData) { copy.textData = JSON.parse(JSON.stringify(l.textData)); if (l.textBox) copy.textBox = { ...l.textBox }; }
        if (l.psdText) copy.psdText = JSON.parse(JSON.stringify(l.psdText));
        if (l.btmask) copy.btmask = JSON.parse(JSON.stringify(l.btmask));
        copy.ctx.drawImage(l.canvas, 0, 0);
        return copy;
      })
    };
  }

  function pushUndo() {
    state.undoStack.push(cloneLayersSnapshot());
    if (state.undoStack.length > 30) state.undoStack.shift();
    state.redoStack.length = 0;
    state._thumbDirty = true; // miniatura da página ativa precisa ser refeita
  }

  function restoreSnapshot(snap) {
    state.w = snap.w;
    state.h = snap.h;
    state.layers = snap.layers;
    state.activeLayer = Math.min(snap.activeLayer, state.layers.length - 1);
    $('ed-w').value = state.w;
    $('ed-h').value = state.h;
    syncMarksLayer(); // a camada de marcações é paramétrica: volta conforme os metadados da página
    renderLayersList();
    renderAll();
  }

  // ---------------- Páginas (.btpic v2) ----------------
  function defaultPageMeta(over) {
    return Object.assign({
      id: Math.random().toString(36).slice(2, 10),
      title: 'Página 1',
      paper: 'custom', // chave de PAPER_PRESETS ou 'custom' (pixel art / livre)
      orientation: 'portrait',
      dpi: DEFAULT_DPI,
      bleed: { enabled: false, mm: DEFAULT_BLEED_MM },
      marks: { enabled: false, include_in_proof: false },
      // Simetria por página: mode 'off'|'vertical'|'horizontal'|'angle'|'2'|'radial';
      // center null = centro do canvas (acompanha resize); guides mostra as linhas.
      symmetry: { mode: 'off', center: null, guides: true, angle: 45 },
      layout_id: null,
      is_cover_front: false, // capa: primeira página do livro, fora da numeração do miolo
      is_cover_back: false, // contracapa: última página do livro, fora da numeração do miolo
      is_spine: false, // lombada: tira estreita da encadernação, fora da numeração do miolo, nunca faz dupla
      is_alert: false, // página de alerta (mangá): fora da numeração do miolo, nunca faz dupla
      spread_id: null, // dupla fixa: id compartilhado com a outra página do spread, ou null
      alt_text: '', // texto alternativo opcional (leitor de tela); vazio = sem descrição, chave omitida no .btpic
      alt_panels: [], // descrições por quadro [{text, poly normalizado}]; vazio = chave omitida no .btpic
      btmask: null, // página vinda de .btmask: {kind:'base'|'expression', expression:id}
    }, over || {});
  }
  function newPageEntry(meta, payload) {
    return { meta: meta || defaultPageMeta(), payload: payload || null, undoStack: [], redoStack: [], thumb: '' };
  }
  function curPageEntry() { return state.pages[state.activePage] || null; }
  function curPageMeta() { const e = curPageEntry(); return e ? e.meta : null; }
  // Dimensões de uma página do documento (ativa: state.w/h reais; demais: payload ou papel).
  function pageDims(entry, isActive) {
    if (!entry) return null;
    const flags = { is_alert: !!(entry.meta && entry.meta.is_alert), is_cover_front: !!(entry.meta && entry.meta.is_cover_front), is_cover_back: !!(entry.meta && entry.meta.is_cover_back), is_spine: !!(entry.meta && entry.meta.is_spine) };
    if (isActive) return { w: state.w, h: state.h, ...flags };
    if (entry.payload) return { w: entry.payload.w, h: entry.payload.h, ...flags };
    const dims = paperCanvasPx(entry.meta);
    return dims ? { w: dims.w, h: dims.h, ...flags } : { w: state.w, h: state.h, ...flags };
  }
  function spreadPagesDims() {
    return state.pages.map((e, i) => pageDims(e, i === state.activePage) || { w: state.w, h: state.h });
  }
  // Dupla fixa marcada da página ativa, {left, right} ou null.
  function markedPairOfActive() {
    const metas = state.pages.map(e => e.meta);
    const j = spreadPairPartner(metas, state.activePage);
    if (j == null) return null;
    return { left: Math.min(state.activePage, j), right: Math.max(state.activePage, j) };
  }
  function spreadContentSize() {
    if (state.joined && state._joined) return { w: state._joined.geom.w, h: state._joined.geom.h };
    const pages = spreadPagesDims();
    if (!pages.length) return { w: state.w, h: state.h };
    const lay = spreadLayout(pages, state.activePage, state.spread, markedPairOfActive(), state.readingDirection);
    return { w: lay.w, h: lay.h };
  }
  // Origem (canto superior esquerdo, em px de tela) da página ATIVA no palco.
  // Em spread, a ativa pode estar deslocada em Y se a seguinte for mais alta.
  function activePageOrigin() {
    // Junta: o canvas junto é uma tela só — a origem é o pan, e o layout
    // são os dois lados juntos (o da esquerda em x=0, o da direita na dobra).
    if (state.joined && state._joined) {
      const j = state._joined, g = j.geom;
      return {
        x: state.panX, y: state.panY,
        layout: {
          w: g.w, h: g.h, foldX: g.foldX,
          items: [
            { index: j.leftIdx, x: g.left.x, y: g.left.y, w: g.left.w, h: g.left.h },
            { index: j.rightIdx, x: g.right.x, y: g.right.y, w: g.right.w, h: g.right.h },
          ],
        },
      };
    }
    const lay = spreadLayout(spreadPagesDims(), state.activePage, state.spread, markedPairOfActive(), state.readingDirection);
    // A ativa é o item com index === activePage, não items[0]: no mangá a
    // primeira lida fica à direita, e na dupla marcada a ativa pode ser a
    // segunda do par (items[0] é a parceira). Localizar por índice vale
    // nos dois modos e nas duas direções.
    const it = lay.items.find(i => i.index === state.activePage) || lay.items[0] || { x: 0, y: 0 };
    return { x: state.panX + it.x * state.zoom, y: state.panY + it.y * state.zoom, layout: lay };
  }
  // Liga/desliga a página dupla (spread): ativa + seguinte lado a lado, com a
  // dobra no centro. Só visualização — o .btpic v2 não muda, exportar continua por página.
  window.edToggleSpread = function () {
    if (state.spread && state.joined) { window.edUnjoinSpread(); return; } // desliga a Junta primeiro; ligue a Dupla de novo depois
    state.spread = !state.spread;
    const b = $('ed-spread-toggle');
    if (b) { b.setAttribute('aria-pressed', String(state.spread)); b.textContent = state.spread ? '⧉ Dupla ✓' : '⧉ Dupla'; }
    edFitView();
    renderPagesStrip();
  };
  // ---- Junta: duas páginas linkadas como uma só ----
  // Os dois lados do spread, na ordem VISUAL (no mangá, a primeira lida
  // fica à direita), ou null se a dupla não tiver duas páginas.
  function joinedSpreadItems() {
    const lay = spreadLayout(spreadPagesDims(), state.activePage, state.spread, markedPairOfActive(), state.readingDirection);
    if (!lay || lay.items.length !== 2) return null;
    const [a, b] = lay.items.slice().sort((p, q) => p.x - q.x);
    return { visualLeft: a, visualRight: b, layout: lay };
  }
  // Camada em branco de uma página sem payload (nunca visitada).
  function blankPageLayers(w, h) { return [createLayer('Camada 1', Math.max(1, w), Math.max(1, h))]; }
  // Junta as pilhas de camadas dos dois lados numa só, no canvas junto:
  // cada camada junta tem a largura das duas páginas e desenha o lado
  // esquerdo em (left.x, left.y) e o direito em (right.x, right.y).
  // Texto e quadros (panelPoly) mudam de coordenadas junto (cx/cy e os
  // pontos ganham o deslocamento do lado); se os dois lados tiverem texto
  // ou quadro na MESMA camada, fica o da esquerda editável e o da direita
  // vira raster (já desenhado no canvas) — não dá para guardar dois
  // textos/quadros numa camada só. Guia 3D vira imagem (o guia não
  // atravessa a dobra). A camada paramétrica de sangria/marcações não
  // entra: ela é por página e volta com syncMarksLayer ao desunir.
  function joinLayerStacks(leftLayers, rightLayers, geom) {
    const out = [];
    const n = Math.max((leftLayers || []).length, (rightLayers || []).length);
    for (let i = 0; i < n; i++) {
      const L = (leftLayers || [])[i] || null, R = (rightLayers || [])[i] || null;
      if (!L && !R) continue;
      const base = L || R;
      const jl = createLayer(base.name || 'Camada', geom.w, geom.h);
      jl.id = base.id;
      jl.visible = base.visible !== false;
      jl.opacity = base.opacity != null ? base.opacity : 1;
      jl.blend = base.blend || 'source-over';
      if (base.isGroup) jl.isGroup = true;
      if (base.groupId) jl.groupId = base.groupId;
      if (base.collapsed) jl.collapsed = true;
      if (base.linked) jl.linked = true;
      if (base.isRef) jl.isRef = true;
      if (base.exportable) jl.exportable = true;
      jl._join = { leftId: L ? L.id : null, rightId: R ? R.id : null };
      if (L) jl.ctx.drawImage(L.canvas, geom.left.x, geom.left.y);
      if (R) jl.ctx.drawImage(R.canvas, geom.right.x, geom.right.y);
      // Texto: o da esquerda fica editável (coords juntas); o da direita
      // também, se for o único texto da camada — com o deslocamento.
      const lt = L && L.textData ? JSON.parse(JSON.stringify(L.textData)) : null;
      const rt = R && R.textData ? JSON.parse(JSON.stringify(R.textData)) : null;
      if (lt) { lt.cx = Math.round(lt.cx + geom.left.x); lt.cy = Math.round(lt.cy + geom.left.y); jl.textData = lt; }
      else if (rt) { rt.cx = Math.round(rt.cx + geom.right.x); rt.cy = Math.round(rt.cy + geom.right.y); jl.textData = rt; }
      if (jl.textData) computeTextBox(jl);
      // Quadro: só um por camada junta — o da esquerda, se houver; senão o da direita.
      const lp = L && L.panelPoly ? L.panelPoly.map(pt => [pt[0] + geom.left.x, pt[1] + geom.left.y]) : null;
      const rp = R && R.panelPoly ? R.panelPoly.map(pt => [pt[0] + geom.right.x, pt[1] + geom.right.y]) : null;
      if (lp) jl.panelPoly = lp;
      else if (rp) jl.panelPoly = rp;
      if ((L && L.panelOverflow) || (R && R.panelOverflow)) jl.panelOverflow = true;
      if ((L && L.panelHiddenFrame) || (R && R.panelHiddenFrame)) jl.panelHiddenFrame = true;
      out.push(jl);
    }
    return out.length ? out : [createLayer('Camada 1', geom.w, geom.h)];
  }
  // Recorta um lado de uma camada junta (canvas): devolve a camada daquele
  // lado, com texto/quadro de volta às coords da página, ou null.
  function splitJoinedLayer(jl, geom, side) {
    const box = side === 'left' ? geom.left : geom.right;
    const offX = side === 'left' ? geom.left.x : geom.right.x;
    const offY = side === 'left' ? geom.left.y : geom.right.y;
    const nl = createLayer(jl.name || 'Camada', Math.max(1, box.w), Math.max(1, box.h));
    nl.id = jl.id;
    nl.visible = jl.visible !== false;
    nl.opacity = jl.opacity != null ? jl.opacity : 1;
    nl.blend = jl.blend || 'source-over';
    if (jl.isGroup) nl.isGroup = true;
    if (jl.groupId) nl.groupId = jl.groupId;
    if (jl.collapsed) nl.collapsed = true;
    if (jl.linked) nl.linked = true;
    if (jl.isRef) nl.isRef = true;
    if (jl.exportable) nl.exportable = true;
    nl.ctx.drawImage(jl.canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    if (jl.textData) {
      const td = JSON.parse(JSON.stringify(jl.textData));
      td.cx = Math.round(td.cx - offX);
      td.cy = Math.round(td.cy - offY);
      nl.textData = td;
      computeTextBox(nl);
    }
    if (jl.panelPoly) nl.panelPoly = jl.panelPoly.map(pt => [pt[0] - offX, pt[1] - offY]);
    if (jl.panelOverflow) nl.panelOverflow = true;
    if (jl.panelHiddenFrame) nl.panelHiddenFrame = true;
    return nl;
  }
  // Tem algum pixel opaco neste canvas? (para não devolver cópias vazias
  // de uma camada nova criada na Junta para o lado onde ela não pintou.)
  function canvasHasPixels(cv) {
    try {
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    } catch (e) { return true; }
    return false;
  }
  // Grava um lado de volta no seu payload, como buildBtpicPage mas com as
  // camadas dadas (não as do state).
  function payloadFromLayers(meta, layers, w, h, activeLayer) {
    const s = serializeLayers(layers, w, h, activeLayer);
    return {
      id: meta.id, title: meta.title, w: s.w, h: s.h,
      paper: meta.paper, orientation: meta.orientation, dpi: meta.dpi,
      bleed: { enabled: !!meta.bleed.enabled, mm: meta.bleed.mm },
      marks: { enabled: !!meta.marks.enabled, include_in_proof: !!meta.marks.include_in_proof },
      symmetry: normalizeSymmetryMeta(meta.symmetry),
      layout_id: meta.layout_id || null,
      is_cover_front: !!meta.is_cover_front, is_cover_back: !!meta.is_cover_back,
      is_alert: !!meta.is_alert, is_spine: !!meta.is_spine, spread_id: meta.spread_id || null,
      ...(pageAltText(meta) ? { alt_text: pageAltText(meta) } : {}),
      ...(pageAltPanels(meta).length ? { alt_panels: pageAltPanels(meta) } : {}),
      ...(meta.btmask ? { btmask: meta.btmask } : {}),
      activeLayer: s.activeLayer, layers: s.layers,
    };
  }
  // Desune sem recarregar nada (síncrono): recorta as camadas juntas de
  // volta para cada página e grava os dois payloads; cada página volta
  // com o seu próprio undo. Devolve false se não estava junta.
  function splitJoinedNow() {
    const j = state._joined;
    if (!state.joined || !j) return false;
    const geom = j.geom;
    const leftLayers = [], rightLayers = [];
    state.layers.forEach(jl => {
      const L = splitJoinedLayer(jl, geom, 'left');
      const R = splitJoinedLayer(jl, geom, 'right');
      // A camada fica num lado se já existia lá antes de juntar, ou se
      // tem pixels/texto nesse lado (camada nova criada na Junta só vai
      // para o lado onde pintou — senão o outro lado ganharia uma cópia
      // vazia com o texto fora da página).
      const keepSide = (sideLayers, side, idSet) => {
        const lay = side === 'left' ? L : R;
        const origId = side === 'left' ? (jl._join && jl._join.leftId) : (jl._join && jl._join.rightId);
        if (origId && idSet.has(origId)) { sideLayers.push(lay); return; }
        if (canvasHasPixels(lay.canvas)) { sideLayers.push(lay); return; }
        if (lay.textData && lay.textBox && lay.textBox.x < (side === 'left' ? geom.left.w : geom.right.w) && lay.textBox.x + lay.textBox.w > 0) sideLayers.push(lay);
      };
      keepSide(leftLayers, 'left', j.leftIds);
      keepSide(rightLayers, 'right', j.rightIds);
    });
    const leftEntry = state.pages[j.leftIdx], rightEntry = state.pages[j.rightIdx];
    if (leftEntry) {
      leftEntry.payload = payloadFromLayers(leftEntry.meta, leftLayers.length ? leftLayers : blankPageLayers(j.leftW, j.leftH), j.leftW, j.leftH, Math.min(j.leftActiveLayer, Math.max(0, leftLayers.length - 1)));
      leftEntry.undoStack = j.leftUndo || [];
      leftEntry.redoStack = j.leftRedo || [];
      leftEntry.thumb = '';
    }
    if (rightEntry) {
      rightEntry.payload = payloadFromLayers(rightEntry.meta, rightLayers.length ? rightLayers : blankPageLayers(j.rightW, j.rightH), j.rightW, j.rightH, Math.min(j.rightActiveLayer, Math.max(0, rightLayers.length - 1)));
      rightEntry.undoStack = j.rightUndo || [];
      rightEntry.redoStack = j.rightRedo || [];
      rightEntry.thumb = '';
    }
    state.joined = false;
    state._joined = null;
    return true;
  }
  // Desune e recarrega a página ativa (que continua sendo a ativa).
  window.edUnjoinSpread = async function (opts) {
    if (!state.joined) return;
    splitJoinedNow();
    state._thumbDirty = true;
    await loadPageEntry(curPageEntry(), true);
    syncJoinButton();
    renderPagesStrip();
    if (!opts || !opts.silent) {
      if (window.setStatus) setStatus('⧉ Junta desfeita: cada página voltou separada no arquivo, com as suas camadas.');
    }
  };
  // Unir / Desunir pela sangria central: as duas páginas do spread como
  // uma tela só. Só funciona com a Dupla ligada e duas páginas no spread
  // (a última ímpar fica sozinha). Não muda o arquivo: a Junta é da
  // sessão — ao desunir, salvar ou trocar de página, cada lado volta
  // para a sua página, com as suas camadas.
  window.edToggleJoinedSpread = async function () {
    ensureDefaultPage();
    if (state.joined) { await window.edUnjoinSpread(); return; }
    if (!state.spread) {
      if (window.setStatus) setStatus('⧉ Junta: ligue a Dupla (⧉ Dupla) primeiro — a Junta trabalha as duas páginas do spread como uma só.');
      return;
    }
    const items = joinedSpreadItems();
    if (!items) {
      if (window.setStatus) setStatus('⧉ Junta: a dupla precisa ter duas páginas — a última ímpar fica sozinha.');
      return;
    }
    const leftIdx = items.visualLeft.index, rightIdx = items.visualRight.index;
    stashActivePage(); // guarda a ativa (payload + undo) antes de juntar
    const leftEntry = state.pages[leftIdx], rightEntry = state.pages[rightIdx];
    const leftDims = pageDims(leftEntry, leftIdx === state.activePage);
    const rightDims = pageDims(rightEntry, rightIdx === state.activePage);
    const leftLayers = leftIdx === state.activePage
      ? state.layers.filter(l => l.kind !== 'bleed-marks')
      : (leftEntry.payload ? await loadLayerObjects(leftEntry.payload.layers, leftDims.w, leftDims.h) : blankPageLayers(leftDims.w, leftDims.h));
    const rightLayers = rightIdx === state.activePage
      ? state.layers.filter(l => l.kind !== 'bleed-marks')
      : (rightEntry.payload ? await loadLayerObjects(rightEntry.payload.layers, rightDims.w, rightDims.h) : blankPageLayers(rightDims.w, rightDims.h));
    const geom = joinedSpreadGeometry(leftDims.w, leftDims.h, rightDims.w, rightDims.h, bleedPxOf(leftEntry.meta), bleedPxOf(rightEntry.meta));
    const joinedLayers = joinLayerStacks(leftLayers, rightLayers, geom);
    state._joined = {
      leftIdx, rightIdx, geom,
      leftW: leftDims.w, leftH: leftDims.h, rightW: rightDims.w, rightH: rightDims.h,
      leftIds: new Set(leftLayers.map(l => l.id)), rightIds: new Set(rightLayers.map(l => l.id)),
      leftUndo: leftEntry.undoStack || [], rightUndo: rightEntry.undoStack || [],
      leftRedo: leftEntry.redoStack || [], rightRedo: rightEntry.redoStack || [],
      leftActiveLayer: leftIdx === state.activePage ? state.activeLayer : (leftEntry.payload ? (leftEntry.payload.activeLayer || 0) : 0),
      rightActiveLayer: rightIdx === state.activePage ? state.activeLayer : (rightEntry.payload ? (rightEntry.payload.activeLayer || 0) : 0),
    };
    state.layers = joinedLayers;
    state.w = geom.w;
    state.h = geom.h;
    state.activeLayer = Math.max(0, Math.min(state.activeLayer, joinedLayers.length - 1));
    state.undoStack = []; // o undo da Junta é só da sessão junta; ao desunir, cada página volta ao seu próprio undo
    state.redoStack = [];
    state.joined = true;
    syncJoinButton();
    renderPagesStrip();
    edFitView();
    if (window.setStatus) setStatus('⧉ Junta: páginas ' + (leftIdx + 1) + ' e ' + (rightIdx + 1) + ' como uma só — desenhe atravessando a dobra; a sangria central está marcada em magenta. Para voltar a editar cada página separada, clique em "⧉ Desunir pela sangria central".');
  };
  // Botão Unir/Desunir: só aparece com a Dupla ligada e duas páginas no spread (ou enquanto junta).
  function syncJoinButton() {
    const b = $('ed-join-spread-btn');
    if (!b) return;
    const canJoin = state.joined || (!!state.spread && !!joinedSpreadItems());
    b.style.display = canJoin ? '' : 'none';
    b.setAttribute('aria-pressed', String(!!state.joined));
    b.textContent = state.joined ? '⧉ Desunir pela sangria central' : '⧉ Unir pela sangria central';
    b.title = state.joined
      ? 'Desfaz a Junta: cada página volta separada no arquivo, com as suas camadas (o que você pintou atravessando a dobra fica no lado certo).'
      : 'Une as duas páginas do spread como uma só tela, pela sangria central: dá para desenhar atravessando a dobra, e ao desunir cada lado volta para a sua página (o arquivo continua com as páginas separadas).';
  }
  // Faixa da sangria central na Junta (overlay do palco, nunca exportada):
  // banda magenta na junção, com a linha da dobra e o rótulo.
  function drawJoinedCentreBleed(ctx, ox, oy) {
    const j = state._joined;
    if (!j) return;
    const g = j.geom, cb = g.centreBleed;
    const x0 = ox + cb.x * state.zoom, wpx = Math.max(2, cb.w * state.zoom);
    ctx.save();
    ctx.fillStyle = 'rgba(255,0,255,0.12)';
    ctx.fillRect(x0, oy, wpx, g.h * state.zoom);
    ctx.strokeStyle = '#ff00ff';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x0 + 0.5, oy + 0.5, wpx - 1, g.h * state.zoom - 1);
    ctx.setLineDash([]);
    const fx = ox + g.foldX * state.zoom;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.moveTo(fx, oy); ctx.lineTo(fx, oy + g.h * state.zoom); ctx.stroke();
    ctx.fillStyle = '#ff00ff';
    ctx.font = '11px monospace';
    ctx.fillText('Sangria central', x0 + 4, oy + 14);
    ctx.restore();
  }
  // ---- Direção de leitura: Ocidental / Mangá + página de alerta ----
  // Direção é do DOCUMENTO, não da página: muda como as páginas se
  // encontram na impressão (spreads, brochura, validação da dupla marcada)
  // e onde fica a página de alerta. A ordem armazenada já é a de leitura,
  // então trocar a direção não reordena as páginas — só o alerta muda de
  // ponta do miolo (primeira no ocidental, última no mangá).
  window.edSetReadingDirection = function (dir) {
    if (state.joined) { window.edUnjoinSpread({ silent: true }).then(() => window.edSetReadingDirection(dir)); return; }
    ensureDefaultPage();
    const next = normalizeReadingDirection(dir);
    if (next === state.readingDirection) { syncReadingDirectionControls(); return; }
    const alertEntry = state.pages.find(e => e.meta && e.meta.is_alert) || null;
    const activeEntry = curPageEntry();
    state.readingDirection = next;
    if (alertEntry) {
      // Move o alerta para a outra ponta do miolo, sem mudar a ordem do resto.
      stashActivePage();
      const idx = state.pages.indexOf(alertEntry);
      state.pages.splice(idx, 1);
      const target = alertInsertIndex(state.pages.map(e => e.meta), next);
      state.pages.splice(Math.max(0, Math.min(target, state.pages.length)), 0, alertEntry);
      state.activePage = state.pages.indexOf(activeEntry);
    }
    renderPagesStrip();
    edFitView();
    if (window.setStatus) setStatus(next === 'manga'
      ? '📖 Direção de leitura: Mangá — da direita para a esquerda, a partir do canto superior direito. Os spreads passam a ser (2,3), (4,5)... e a brochura espelha cada lado da folha.'
      : '📖 Direção de leitura: Ocidental — da esquerda para a direita. Os spreads voltam a ser (1,2), (3,4)...');
  };
  function syncReadingDirectionControls() {
    const sel = $('ed-reading-direction');
    if (sel) sel.value = state.readingDirection || 'ocidental';
    const btn = $('ed-alert-page-btn');
    if (btn) {
      const has = state.pages.some(e => e.meta && e.meta.is_alert);
      btn.textContent = has ? '⚠ Alerta ✓' : '⚠ Página de alerta';
      btn.setAttribute('aria-pressed', String(has));
      btn.title = has
        ? 'Página de alerta já incluída (fora da numeração do miolo, editável como uma página normal). Clique para remover.'
        : 'Inclui a página de alerta do mangá (modelo editável "STOP! VOCÊ ESTÁ LENDO DO LADO ERRADO!"): primeira página na leitura ocidental, última na leitura mangá, fora da numeração do miolo.';
    }
    // Botões de capa / contracapa / lombada (mesmo padrão do alerta):
    // a direção não muda onde elas ficam na ordem armazenada (que já é a
    // de leitura: capa primeiro, contracapa por último, lombada depois
    // dela) — o que o mangá espelha é a folha da capa inteira
    // (contracapa | lombada | capa vira capa | lombada | contracapa).
    const syncSpecialBtn = (id, has, label, titleHas, titleHasNot) => {
      const b = $(id);
      if (!b) return;
      b.textContent = has ? label + ' ✓' : label;
      b.setAttribute('aria-pressed', String(has));
      b.title = has ? titleHas : titleHasNot;
    };
    const hasCover = state.pages.some(e => e.meta && e.meta.is_cover_front);
    const hasBack = state.pages.some(e => e.meta && e.meta.is_cover_back);
    const hasSpine = state.pages.some(e => e.meta && e.meta.is_spine);
    syncSpecialBtn('ed-cover-front-btn', hasCover, '📕 Capa',
      'Capa já incluída (primeira página do livro, fora da numeração do miolo, editável como uma página normal). Clique para remover.',
      'Inclui a capa do livro (primeira página, fora da numeração do miolo, editável como uma página normal).');
    syncSpecialBtn('ed-cover-back-btn', hasBack, '📗 Contracapa',
      'Contracapa já incluída (última página do livro, fora da numeração do miolo, editável como uma página normal). Clique para remover.',
      'Inclui a contracapa do livro (última página, fora da numeração do miolo, editável como uma página normal).');
    syncSpecialBtn('ed-spine-page-btn', hasSpine, '📏 Lombada',
      'Lombada já incluída (tira da encadernação, depois da contracapa, fora da numeração do miolo, editável como uma página normal). Clique para remover.',
      'Inclui a lombada do livro (tira estreita depois da contracapa, fora da numeração do miolo, editável como uma página normal). A largura vem do miolo (folhas × 0,10 mm, mínimo 3 mm).');
  }
  // Modelo inicial da página de alerta, espelho do aviso das edições
  // ocidentais de mangá (ex.: One-Punch Man): "STOP! / VOCÊ ESTÁ LENDO DO
  // LADO ERRADO! / Este mangá é lido da direita para a esquerda, começando
  // no canto superior direito." São camadas de texto EDITÁVEIS — o usuário
  // troca o texto e a arte à vontade; não é arte final.
  function addAlertTemplateText() {
    const TA = window.BtTextArt;
    if (!TA || !TA.defaults || !TA.render) return false;
    const lines = [
      { text: 'STOP!', size: Math.max(48, Math.round(state.w * 0.11)), bold: true, y: 0.14 },
      { text: 'VOCÊ ESTÁ LENDO DO LADO ERRADO!', size: Math.max(16, Math.round(state.w * 0.028)), bold: true, y: 0.32 },
      { text: 'Este mangá é lido da direita para a esquerda,', size: Math.max(12, Math.round(state.w * 0.02)), bold: false, y: 0.48 },
      { text: 'começando no canto superior direito.', size: Math.max(12, Math.round(state.w * 0.02)), bold: false, y: 0.54 },
    ];
    lines.forEach(L => {
      const td = TA.defaults('text', state.w, state.h);
      Object.assign(td, { text: L.text, size: L.size, bold: L.bold, color: '#111111', align: 'center' });
      const r = TA.render(td);
      applyTextData(td, null, { x: Math.max(0, Math.round((state.w - r.w) / 2)), y: Math.round(state.h * L.y) });
    });
    return true;
  }
  window.edToggleAlertPage = async function () {
    ensureDefaultPage();
    convertV1ToV2Notice();
    const existing = state.pages.findIndex(e => e.meta && e.meta.is_alert);
    if (existing >= 0) {
      if (!confirm('Remover a página de alerta? A arte dela será apagada junto.')) return;
      stashActivePage();
      const wasActive = existing === state.activePage;
      state.pages.splice(existing, 1);
      if (state.activePage > existing) state.activePage -= 1;
      if (state.activePage >= state.pages.length) state.activePage = state.pages.length - 1;
      await loadPageEntry(curPageEntry(), true);
      if (window.setStatus) setStatus('⚠ Página de alerta removida.');
      return;
    }
    stashActivePage();
    const cur = curPageMeta();
    const meta = defaultPageMeta({
      title: 'Página de alerta',
      is_alert: true,
      paper: cur.paper,
      orientation: cur.orientation,
      dpi: cur.dpi,
      bleed: { ...(cur.bleed || {}) },
      marks: { ...(cur.marks || {}) },
      symmetry: normalizeSymmetryMeta(cur.symmetry),
      layout_id: cur.layout_id,
    });
    const metas = state.pages.map(e => e.meta);
    // Primeira na leitura ocidental, última na leitura mangá.
    const pos = alertInsertIndex(metas, state.readingDirection);
    state.pages.splice(pos, 0, newPageEntry(meta, null));
    state.activePage = pos;
    await loadPageEntry(curPageEntry(), true);
    const withText = addAlertTemplateText();
    if (window.setStatus) setStatus(withText
      ? '⚠ Página de alerta criada com o modelo editável — troque o texto e a arte à vontade (camadas de texto, duplo clique para editar).'
      : '⚠ Página de alerta criada em branco — desenhe ou escreva a arte do aviso (o editor de texto não carregou nesta sessão).');
  };
  // ---- Capa / contracapa / lombada (mesmo padrão do botão de alerta) ----
  // Criam uma página editável como qualquer outra, fora da numeração do
  // miolo e sem fazer dupla. A posição respeita a direção de leitura
  // porque a ordem armazenada JÁ é a ordem de leitura: capa primeiro,
  // contracapa por último, lombada depois dela — nos dois modos. O que o
  // mangá espelha é a folha da capa inteira na prévia/exportação
  // (contracapa | lombada | capa vira capa | lombada | contracapa).
  // A lombada nasce como tira estreita: largura = folhas x 0,10 mm
  // (mínimo 3 mm, mesma regra da capa para gráfica), altura = a da página.
  async function _removeSpecialPage(idx, label) {
    if (!confirm('Remover ' + label + '? A arte dela será apagada junto.')) return false;
    if (state.joined) await edUnjoinSpread({ silent: true });
    stashActivePage();
    state.pages.splice(idx, 1);
    if (state.activePage > idx) state.activePage -= 1;
    if (state.activePage >= state.pages.length) state.activePage = state.pages.length - 1;
    state.selectedPages = [];
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus(label + ' removida.');
    return true;
  }
  window.edToggleCoverFront = async function () {
    ensureDefaultPage();
    convertV1ToV2Notice();
    const existing = state.pages.findIndex(e => e.meta && e.meta.is_cover_front);
    if (existing >= 0) { await _removeSpecialPage(existing, 'a capa'); return; }
    if (state.joined) await edUnjoinSpread({ silent: true });
    stashActivePage();
    const cur = curPageMeta();
    const meta = defaultPageMeta({
      title: 'Capa', is_cover_front: true,
      paper: cur.paper, orientation: cur.orientation, dpi: cur.dpi,
      bleed: { ...(cur.bleed || {}) }, marks: { ...(cur.marks || {}) },
      symmetry: normalizeSymmetryMeta(cur.symmetry), layout_id: cur.layout_id,
    });
    state.pages.splice(0, 0, newPageEntry(meta, null));
    state.activePage = 0;
    state.selectedPages = [];
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus('📕 Capa criada — primeira página do livro, fora da numeração do miolo. Desenhe a arte da capa aqui.');
  };
  window.edToggleCoverBack = async function () {
    ensureDefaultPage();
    convertV1ToV2Notice();
    const existing = state.pages.findIndex(e => e.meta && e.meta.is_cover_back);
    if (existing >= 0) { await _removeSpecialPage(existing, 'a contracapa'); return; }
    if (state.joined) await edUnjoinSpread({ silent: true });
    stashActivePage();
    const cur = curPageMeta();
    const meta = defaultPageMeta({
      title: 'Contracapa', is_cover_back: true,
      paper: cur.paper, orientation: cur.orientation, dpi: cur.dpi,
      bleed: { ...(cur.bleed || {}) }, marks: { ...(cur.marks || {}) },
      symmetry: normalizeSymmetryMeta(cur.symmetry), layout_id: cur.layout_id,
    });
    const pos = backInsertIndex(state.pages.map(e => e.meta));
    state.pages.splice(pos, 0, newPageEntry(meta, null));
    state.activePage = pos;
    state.selectedPages = [];
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus('📗 Contracapa criada — última página do livro, fora da numeração do miolo. Desenhe a arte da contracapa aqui.');
  };
  window.edToggleSpinePage = async function () {
    ensureDefaultPage();
    convertV1ToV2Notice();
    const existing = state.pages.findIndex(e => e.meta && e.meta.is_spine);
    if (existing >= 0) { await _removeSpecialPage(existing, 'a lombada'); return; }
    if (state.joined) await edUnjoinSpread({ silent: true });
    stashActivePage();
    const cur = curPageMeta();
    const mioloCount = mioloIndices(state.pages.map(e => e.meta)).length;
    const spineW = spineWidthPx(mioloCount, cur.paper, cur.dpi, state.w);
    const spineH = state.h;
    const meta = defaultPageMeta({
      title: 'Lombada', is_spine: true,
      paper: cur.paper, orientation: cur.orientation, dpi: cur.dpi,
      bleed: { enabled: false, mm: 0 }, marks: { ...(cur.marks || {}) },
      symmetry: normalizeSymmetryMeta(cur.symmetry), layout_id: null,
    });
    // A tira nasce já com o tamanho certo (payload próprio): sem ele, o
    // loadPageEntry usaria o tamanho do papel e a lombada viraria uma
    // página inteira. A largura vem do miolo atual; se o miolo crescer,
    // o menu de contexto tem "Recalcular largura da lombada".
    const blank = createLayer('Camada 1', spineW, spineH);
    const payload = serializeLayers([blank], spineW, spineH, 0);
    const pos = spineInsertIndex(state.pages.map(e => e.meta));
    state.pages.splice(pos, 0, newPageEntry(meta, payload));
    state.activePage = pos;
    state.selectedPages = [];
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus('📏 Lombada criada — ' + spineMm(mioloCount) + ' mm de largura (' + mioloCount + ' páginas de miolo), fora da numeração do miolo. Desenhe a arte da lombada aqui; se o miolo crescer, recalcule a largura no menu de contexto.');
  };
  // Recalcula a largura da lombada ativa a partir do miolo atual
  // (folhas x 0,10 mm, mínimo 3 mm) e redimensiona a tela. Só vale para
  // a página de lombada; nas outras, avisa e não faz nada.
  window.edRecalcSpineWidth = function () {
    const entry = curPageEntry();
    if (!entry || !entry.meta || !entry.meta.is_spine) {
      if (window.setStatus) setStatus('A página ativa não é a lombada.', 'warn');
      return;
    }
    const mioloCount = mioloIndices(state.pages.map(e => e.meta)).length;
    const w = spineWidthPx(mioloCount, entry.meta.paper, entry.meta.dpi, state.w);
    const inp = $('ed-w');
    if (inp) inp.value = String(w);
    edResizeCanvas();
    if (window.setStatus) setStatus('📏 Largura da lombada recalculada: ' + spineMm(mioloCount) + ' mm (' + mioloCount + ' páginas de miolo).');
  };
  // ---- Visualizar impressão ----
  // Achata cada página (reaproveita flattenAllPages, o mesmo do PDF multipágina)
  // e converte o RGBA em PNG data URL para mostrar na pré-visualização.
  // Devolve os dados prontos para o HTML da prévia; não exporta nada.
  async function buildPrintPreviewData(opts) {
    const o = opts || {};
    const layout = ['normal', 'booklet', 'nup2'].includes(o.layout) ? o.layout : 'normal';
    const mode = o.mode === 'print' || o.mode === 'digital' ? o.mode : 'digital';
    const includeMarks = !!o.includeMarks;
    const exportDpi = o.exportDpi || 'auto';
    stashActivePage();
    const flats = await flattenAllPages({ includeMarks });
    const pages = flats.map(f => {
      const cv = document.createElement('canvas');
      cv.width = f.width; cv.height = f.height;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(f.width, f.height);
      const raw = atob(f.rgba_b64);
      for (let i = 0; i < img.data.length; i++) img.data[i] = raw.charCodeAt(i) & 0xff;
      ctx.putImageData(img, 0, 0);
      // Tinta na faixa central (5% da largura): avisa se a arte cruza a dobra.
      const band = Math.max(8, Math.round(f.width * 0.05));
      return {
        index: f.index, name: f.name, width: f.width, height: f.height,
        paper: f.paper, paper_mm: f.paper_mm, dpi: f.dpi, bleed_mm: f.bleed_mm,
        dataUrl: cv.toDataURL('image/png'),
        alt_text: normalizeAltText(f.alt_text),
        centreInk: centreBandInk(img.data, f.width, f.height, band),
      };
    });
    const metas = state.pages.map((e, i) => {
      const m = (e && e.meta) || {};
      // As duplas marcadas precisam chegar aqui: previewSpreads honra os
      // pares fixos e markedSpreadWarnings avisa os inválidos — sem
      // spread_id (e sem paper/orientação/DPI, usados na validação básica)
      // a prévia ignorava TODAS as duplas marcadas e só mostrava o
      // pareamento consecutivo padrão. Várias duplas: cada uma com o seu
      // spread_id, todas chegam aqui.
      return { is_cover_front: !!m.is_cover_front, is_cover_back: !!m.is_cover_back, is_alert: !!m.is_alert, is_spine: !!m.is_spine, spread_id: m.spread_id || null, paper: m.paper, orientation: m.orientation, dpi: m.dpi, alt_text: pageAltText(m), title: m.title || ('Página ' + (i + 1)) };
    });
    const order = previewSpreads(metas, layout, state.readingDirection);
    // Duplas marcadas com disposição inválida: avisa na prévia (não bloqueia).
    const spreadWarnings = markedSpreadWarnings(metas, state.readingDirection);
    return { layout, mode, includeMarks, exportDpi, pages, order, spreadWarnings, direction: state.readingDirection };
  }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  // HTML completo da pré-visualização (documento autônomo, sem servidor).
  // Digital: as duplas se emendam, sem vão e sem dobra. Impresso: faixa preta
  // da dobra no meio + linha de dobra + área de segurança, por cima da arte.
  // Só leitura — não há edição, e mudar o modo aqui não volta ao diálogo.
  function buildPrintPreviewHtml(d) {
    const pageHtml = (idx, role) => {
      if (idx == null) return `<div class="pv-page pv-blank" role="img" aria-label="Página em branco da folha (brochura)"><span>Página em branco<br>(folha da brochura)</span></div>`;
      const p = d.pages[idx];
      const warn = p.centreInk > 0.02
        ? `<div class="pv-warn" title="Conteúdo atravessa o centro: no impresso a dobra vai comer esta parte">⚠ Arte cruza a dobra (${Math.round(p.centreInk * 100)}% da faixa central com tinta)</div>` : '';
      return `<figure class="pv-page" data-role="${escHtml(role)}">
        <img src="${p.dataUrl}" alt="${escHtml(p.alt_text || p.name)}" style="aspect-ratio:${p.width}/${p.height}">
        <figcaption>${escHtml(p.name)}${p.paper ? ' · ' + escHtml(p.paper) : ''}${p.bleed_mm ? ' · sangria ' + escHtml(p.bleed_mm) + ' mm' : ''}</figcaption>${warn}</figure>`;
    };
    const unitHtml = (u) => {
      if (u.kind === 'cover' || u.kind === 'back') {
        const idx = u.kind === 'cover' ? d.order.cover : d.order.back;
        const label = u.kind === 'cover' ? 'Capa' : 'Contracapa';
        return `<section class="pv-unit pv-single"><h2>${label}</h2><div class="pv-spread pv-alone">${pageHtml(idx, label)}</div></section>`;
      }
      if (u.kind === 'spine') {
        const idx = d.order.spine;
        const wrap = d.direction === 'manga'
          ? 'Na folha da capa, a ordem espelhada do mangá é: capa | lombada | contracapa.'
          : 'Na folha da capa, a ordem é: contracapa | lombada | capa.';
        return `<section class="pv-unit pv-single"><h2>📏 Lombada — tira da encadernação, fora da numeração do miolo</h2><div class="pv-spread pv-alone">${pageHtml(idx, 'lombada')}</div><p style="font-size:12px;color:#bbb;text-align:center">${wrap} A lombada não entra na imposição da brochura.</p></section>`;
      }
      if (u.alert) {
        const idx = u.left;
        return `<section class="pv-unit pv-single"><h2>⚠ Página de alerta — fora da numeração do miolo</h2><div class="pv-spread pv-alone">${pageHtml(idx, 'alerta')}</div></section>`;
      }
      const left = u.left, right = u.right;
      const warn = (left != null && right != null && d.pages[left].centreInk + d.pages[right].centreInk > 0.04)
        ? `<div class="pv-spread-warn">⚠ No modo impresso a dobra come o centro deste spread — texto ou rosto perto do meio pode sumir ou distorcer. No digital, as páginas se emendam sem vão.</div>` : '';
      // Título na ordem de leitura: no mangá, a página da direita é lida primeiro.
      const firstName = d.direction === 'manga'
        ? (d.pages[right] ? d.pages[right].name : (d.pages[left] ? d.pages[left].name : '—'))
        : (d.pages[left] ? d.pages[left].name : '—');
      const secondName = d.direction === 'manga'
        ? (d.pages[left] ? d.pages[left].name : null)
        : (d.pages[right] ? d.pages[right].name : null);
      return `<section class="pv-unit"><h2>Spread — ${escHtml(firstName)}${secondName != null ? ' + ' + escHtml(secondName) : ' (sozinha, ímpar)'}</h2>
        <div class="pv-spread">${pageHtml(left, 'esquerda')}<div class="pv-fold" aria-hidden="true"><span>DOBRA</span></div>${pageHtml(right, 'direita')}</div>${warn}</section>`;
    };
    const units = [];
    if (d.order.cover != null) units.push({ kind: 'cover' });
    d.order.spreads.forEach(s => units.push({ kind: 'spread', left: s.left, right: s.right, alert: !!s.alert }));
    if (d.order.back != null) units.push({ kind: 'back' });
    if (d.order.spine != null) units.push({ kind: 'spine' });
    const layoutName = { normal: 'Normal (1 por folha)', booklet: 'Brochura (livreto)', nup2: '2 por folha' }[d.layout];
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Visualizar impressão — ${escHtml(layoutName)}</title><style>
      body{font-family:system-ui,sans-serif;background:#22252c;color:#eee;margin:0;padding:16px}
      header{position:sticky;top:0;background:#22252c;padding:8px 0 12px;border-bottom:1px solid #444;z-index:5}
      header h1{font-size:18px;margin:0 0 6px}
      header p{margin:4px 0;font-size:13px;color:#bbb}
      .pv-mode{display:inline-flex;gap:6px;margin:6px 0}
      .pv-mode button{padding:6px 14px;border-radius:6px;border:1px solid #666;background:#333;color:#eee;cursor:pointer}
      .pv-mode button[aria-pressed="true"]{background:#2b6cb0;border-color:#2b6cb0;color:#fff}
      .pv-unit{margin:22px 0}
      .pv-unit h2{font-size:14px;margin:0 0 8px;color:#ddd}
      .pv-spread{display:flex;align-items:flex-start;justify-content:center}
      .pv-page{margin:0;max-width:46vw}
      .pv-page img{display:block;width:100%;height:auto;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.5)}
      .pv-page figcaption{font-size:12px;color:#bbb;margin-top:6px;text-align:center}
      .pv-blank{display:flex;align-items:center;justify-content:center;min-height:200px;background:#fff;color:#888;font-size:12px;text-align:center;box-shadow:0 2px 12px rgba(0,0,0,.5)}
      .pv-fold{display:none;width:26px;align-self:stretch;background:#000;color:#fff;font-size:9px;letter-spacing:1px;justify-content:center;align-items:center;flex:none}
      .pv-fold span{writing-mode:vertical-rl}
      .pv-warn,.pv-spread-warn{background:#7a2e0e;color:#ffe0b3;border:1px solid #c05621;border-radius:6px;padding:6px 8px;font-size:12px;margin-top:8px;text-align:center}
      body.mode-print .pv-fold{display:flex}
      body.mode-print .pv-spread{gap:0}
      body.mode-print .pv-page img{outline:2px dashed #e53e3e;outline-offset:-13px}
      body.mode-digital .pv-spread{gap:0}
      body.mode-digital .pv-fold{display:none}
      @media print{header{position:static}.pv-mode{display:none}}
    </style></head><body class="mode-${d.mode}">
      <header><h1>🖨 Visualizar impressão — ${escHtml(layoutName)}</h1>
      <p>Pré-visualização só de leitura, ${d.pages.length} página(s)${d.includeMarks ? ' · com marcações (prova)' : ' · sem marcações'}${d.exportDpi && d.exportDpi !== 'auto' ? ' · exportação a ' + escHtml(d.exportDpi) + ' dpi' : ''}. A ordem é a do livro: capa, miolo em duplas, contracapa${d.order.spine != null ? ' e lombada' : ''}. Direção de leitura: ${d.direction === 'manga' ? 'Mangá — da direita para a esquerda, a partir do canto superior direito' : 'Ocidental — da esquerda para a direita'}.</p>
      <div class="pv-mode" role="group" aria-label="Formato">
        <button type="button" data-mode="digital" aria-pressed="${d.mode === 'digital'}">📱 Digital — duplas emendadas, sem vão</button>
        <button type="button" data-mode="print" aria-pressed="${d.mode === 'print'}">🖨 Impresso — dobra e vão no meio</button>
      </div>
      <p class="pv-mode-note">${d.mode === 'print' ? 'Modo impresso: a faixa preta é a dobra/lombada — ela come o centro. A linha tracejada vermelha é a área de segurança.' : 'Modo digital: as páginas duplas se emendam e viram uma coisa só, sem dobra nem vão no meio.'}</p>
      ${d.spreadWarnings && d.spreadWarnings.length ? `<div class="pv-spread-warn">⚠ Dupla(s) fixa(s) com disposição inválida: ${d.spreadWarnings.map(w => 'páginas ' + (w.left + 1) + ' e ' + (w.right + 1) + ' — ' + escHtml(w.reasons.join(' '))).join(' | ')}</div>` : ''}</header>
      <main>${units.map(unitHtml).join('')}</main>
      <script>
        document.querySelectorAll('.pv-mode button').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = b.getAttribute('data-mode');
            document.body.className = 'mode-' + m;
            document.querySelectorAll('.pv-mode button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
            var note = document.querySelector('.pv-mode-note');
            if (note) note.textContent = m === 'print'
              ? 'Modo impresso: a faixa preta é a dobra/lombada — ela come o centro. A linha tracejada vermelha é a área de segurança.'
              : 'Modo digital: as páginas duplas se emendam e viram uma coisa só, sem dobra nem vão no meio.';
          });
        });
      <\/script></body></html>`;
  }
  // Abre a pré-visualização sempre em tela cheia dentro do próprio Studio
  // (overlay #ed-print-preview-overlay), com botão ✕ Fechar bem visível.
  // Decisão do Fausto (1.11.0): sem nova janela/aba. A versão anterior abria
  // window.open('', '_blank', 'noopener') e escrevia o HTML na janela com
  // document.write — na prática, no navegador do Fausto, a guia abria em
  // about:blank vazia e o retorno vinha nulo, então a detecção de bloqueio
  // caía no overlay mesmo a guia tendo aberto. Removido o window.open e
  // toda a lógica de detecção de bloqueio/fallback: não há mais guia em
  // branco para trás, e fechar volta ao editor sem perder a página ativa
  // (a prévia só achata as páginas; não muda state.pages).
  // opts: {layout, mode, includeMarks, exportDpi} — tudo opcional.
  window.edOpenPrintPreview = async function (opts) {
    const o = opts || {};
    const data = await buildPrintPreviewData({
      layout: o.layout || 'normal',
      mode: o.mode || printPreviewInitialMode(o.layout || 'normal', !!o.includeMarks),
      includeMarks: !!o.includeMarks,
      exportDpi: o.exportDpi || 'auto',
    });
    const html = buildPrintPreviewHtml(data);
    const ov = $('ed-print-preview-overlay'), frame = $('ed-print-preview-frame');
    if (ov && frame) {
      frame.srcdoc = html;
      ov.style.display = 'flex';
      return true;
    }
    return false;
  };
  // Fecha a pré-visualização em tela cheia dentro do Studio.
  window.edClosePrintPreview = function () {
    const ov = $('ed-print-preview-overlay');
    if (ov) ov.style.display = 'none';
    const frame = $('ed-print-preview-frame');
    if (frame) frame.srcdoc = '';
  };
  // Botão "Visualizar impressão" do diálogo Exportar/PDF: abre a prévia já com
  // o layout, a prova e o DPI escolhidos no diálogo (digital ou impresso,
  // normal/brochura/2 por folha, mesmas páginas, capa e sangria). Não exporta
  // nada e não muda o diálogo: ao voltar, os valores continuam os mesmos.
  window.edOpenPrintPreviewFromExport = function () {
    const layout = $('ed-exp-pdf-layout')?.value || 'normal';
    const proof = !!$('ed-exp-proof')?.checked;
    const dpi = $('ed-exp-dpi')?.value || 'auto';
    return window.edOpenPrintPreview({
      layout,
      mode: printPreviewInitialMode(layout, proof),
      includeMarks: proof,
      exportDpi: dpi,
    });
  };

  function ensureDefaultPage() {
    if (!state.pages.length) state.pages = [newPageEntry()];
    state.activePage = Math.max(0, Math.min(state.activePage, state.pages.length - 1));
  }
  // Tamanho da tela derivado do papel + sangria: canvas = papel + 2*bleed.
  function paperCanvasPx(meta) {
    const m = meta || curPageMeta() || {};
    const px = m.paper && PAPER_PRESETS[m.paper] ? paperPx(m.paper, m.dpi, m.orientation) : null;
    if (!px) return null;
    const b = (m.bleed && m.bleed.enabled) ? Math.round(mmToPx(m.bleed.mm, m.dpi)) : 0;
    return { w: Math.min(MAX_CANVAS_PX, px.w + 2 * b), h: Math.min(MAX_CANVAS_PX, px.h + 2 * b), paper: px, bleedPx: b };
  }
  // Dimensões do papel em mm (retrato ou paisagem conforme a página) — é o que vai
  // para o PDF (MediaBox em mm, nunca px como pontos).
  function pagePaperMm() {
    const m = curPageMeta() || {};
    if (m.paper && PAPER_PRESETS[m.paper]) {
      let [w, h] = PAPER_PRESETS[m.paper];
      if (m.orientation === 'landscape') [w, h] = [h, w];
      return [w, h];
    }
    const dpi = m.dpi || DEFAULT_DPI;
    const g = marksGeom();
    return [Math.round(g.cut.w / dpi * 25.4 * 10) / 10, Math.round(g.cut.h / dpi * 25.4 * 10) / 10];
  }
  // Serializa uma lista de camadas (não só as do state): a Junta usa para
  // gravar cada lado de volta na sua página, sem misturar as duas.
  function serializeLayers(layers, w, h, activeLayer) {
    return {
      w,
      h,
      activeLayer,
      layers: (layers || []).filter(l => l.kind !== 'bleed-marks').map(l => ({
        id: l.id,
        name: l.name,
        visible: !!l.visible,
        opacity: l.opacity,
        blend: l.blend || 'source-over',
        isGroup: !!l.isGroup,
        groupId: l.groupId || null,
        collapsed: !!l.collapsed,
        linked: !!l.linked,
        isRef: !!l.isRef,
        isGuide3D: !!l.isGuide3D,
        exportable: !!l.exportable,
        guide3d: l.guide3d || null,
        panelPoly: l.panelPoly || null,
        panelOverflow: !!l.panelOverflow,
        panelHiddenFrame: !!l.panelHiddenFrame,
        textData: l.textData || null,
        psdText: l.psdText || null,
        btmask: l.btmask || null,
        data_url: l.isGroup ? '' : l.canvas.toDataURL('image/png'),
      })),
    };
  }
  function serializePageLayers() {
    return serializeLayers(state.layers, state.w, state.h, state.activeLayer);
  }
  function buildBtpicPage(meta) {
    const s = serializePageLayers();
    return {
      id: meta.id,
      title: meta.title,
      w: s.w,
      h: s.h,
      paper: meta.paper,
      orientation: meta.orientation,
      dpi: meta.dpi,
      bleed: { enabled: !!meta.bleed.enabled, mm: meta.bleed.mm },
      marks: { enabled: !!meta.marks.enabled, include_in_proof: !!meta.marks.include_in_proof },
      symmetry: normalizeSymmetryMeta(meta.symmetry),
      layout_id: meta.layout_id || null,
      is_cover_front: !!meta.is_cover_front,
      is_cover_back: !!meta.is_cover_back,
      is_alert: !!meta.is_alert,
      is_spine: !!meta.is_spine,
      spread_id: meta.spread_id || null,
      ...(pageAltText(meta) ? { alt_text: pageAltText(meta) } : {}),
      ...(pageAltPanels(meta).length ? { alt_panels: pageAltPanels(meta) } : {}),
      ...(meta.btmask ? { btmask: meta.btmask } : {}),
      activeLayer: s.activeLayer,
      layers: s.layers,
    };
  }
  // Guarda a página ativa como payload (para trocar de aba / salvar o documento).
  function stashActivePage() {
    ensureDefaultPage();
    const e = curPageEntry();
    e.payload = buildBtpicPage(e.meta);
    e.undoStack = state.undoStack;
    e.redoStack = state.redoStack;
    e.thumb = pageThumbDataUrl();
    return e;
  }
  let _thumbRefreshTimer = null;
  function scheduleThumbRefresh() {
    if (!state._thumbDirty || state.joined) return;
    if (_thumbRefreshTimer) clearTimeout(_thumbRefreshTimer);
    _thumbRefreshTimer = setTimeout(() => {
      _thumbRefreshTimer = null;
      if (state._thumbDirty && !state.joined) renderPagesStrip();
    }, 400);
  }
  // Miniatura da página = mesmo raster do preview: compõe os canvases
  // das camadas como renderAll (inclusive referência/guia visíveis e o
  // raster original de texto PSD ainda não editado — nunca re-renderiza
  // texto por fora), sem suavização divergente na redução.
  function pageThumbDataUrl() {
    try {
      const flat = flattenToCanvas({ previewRaster: true });
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 96;
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 96);
      const k = Math.min(64 / flat.width, 96 / flat.height);
      const dw = flat.width * k, dh = flat.height * k;
      g.drawImage(flat, (64 - dw) / 2, (96 - dh) / 2, dw, dh);
      return cv.toDataURL('image/png');
    } catch (e) { return ''; }
  }
  function buildBtpicDoc() {
    ensureDefaultPage();
    if (state.joined) splitJoinedNow(); // salvar é por página: desune primeiro, cada lado volta para a sua
    stashActivePage();
    const pages = state.pages.map(e => e.payload);
    return {
      format: 'biazzitech-pic-v2',
      version: 2,
      title: state.title || state.sourceName || 'projeto',
      activePage: state.activePage,
      reading_direction: state.readingDirection || 'ocidental',
      // Paleta personalizada do documento: volta ao reabrir o arquivo.
      ...(loadCustomPalette().length ? { custom_colors: loadCustomPalette() } : {}),
      pages,
      ...(state.btmaskSource ? { btmask_source: state.btmaskSource } : {}),
      // Prévia achatada LIMPA da página ativa (sem marcações): galeria e importação usam esta.
      preview: (() => { try { return flattenToCanvas().toDataURL('image/png'); } catch (e) { return ''; } })(),
    };
  }
  // Formato legado v1 (mono página): só para manter arquivo antigo em v1 ao salvar.
  function buildBtpicPayloadV1() {
    const s = serializePageLayers();
    return {
      format: 'biazzitech-pic-v1',
      ...(loadCustomPalette().length ? { custom_colors: loadCustomPalette() } : {}),
      w: s.w,
      h: s.h,
      activeLayer: s.activeLayer,
      layers: s.layers,
      preview: (() => { try { return flattenToCanvas().toDataURL('image/png'); } catch (e) { return ''; } })(),
    };
  }

  window.edUndo = function () {
    if (!state.undoStack.length) return;
    state.redoStack.push(cloneLayersSnapshot());
    restoreSnapshot(state.undoStack.pop());
  };

  window.edRedo = function () {
    if (!state.redoStack.length) return;
    state.undoStack.push(cloneLayersSnapshot());
    restoreSnapshot(state.redoStack.pop());
  };

  function curLayer() {
    return state.layers[state.activeLayer] || state.layers[0];
  }

  function requireVisibleLayer() {
    const l = curLayer();
    if (!l || l.visible === false) {
      if (window.setStatus) setStatus('🔒 Camada oculta — ative o olho (👁) para editar ou apagar.');
      return null;
    }
    if (l.textData && !textLayerGuard(l)) return null;
    return l;
  }

  // Camada de texto é editável (guarda o texto); pintar/apagar/filtrar exige convertê-la em imagem antes,
  // como no Photoshop ("Rasterizar"). Devolve true se pode seguir (já convertida ou não é texto).
  function textLayerGuard(l) {
    if (!l || !l.textData) return true;
    const ok = confirm(`"${l.name}" é uma camada de TEXTO editável.\n\nPara pintar, apagar ou aplicar efeitos de pixel nela, é preciso converter o texto em imagem (o texto deixa de ser editável).\n\nConverter agora?`);
    if (!ok) {
      if (window.setStatus) setStatus('✏ Camada de texto: use a ferramenta T para mover/editar, ou "🖼 Converter texto em imagem".');
      return false;
    }
    pushUndo();
    delete l.textData;
    delete l.textBox;
    renderLayersList();
    if (window.setStatus) setStatus(`🖼 "${l.name}" convertida em imagem.`);
    return true;
  }

  function hexToRgba(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
  }

  function rgbaToHex(r, g, b) {
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  // Cores personalizadas: dono é o ui/color_picker.js (preferências do
  // usuário no servidor + cache localStorage + arquivo do projeto).
  // Sem ele (HTML aberto solto), cai no localStorage histórico.
  function loadCustomPalette() {
    if (window.BTColorPicker) return window.BTColorPicker.getCustomColors();
    try { return JSON.parse(localStorage.getItem('bt_ed_custom_palette') || '[]'); } catch (e) { return []; }
  }

  function saveCustomPalette(list) {
    if (window.BTColorPicker) { window.BTColorPicker.setCustomColors(list); return; }
    try { localStorage.setItem('bt_ed_custom_palette', JSON.stringify(list.slice(0, 60))); } catch (e) { }
  }

  function buildPalette() {
    const box = $('ed-palette');
    if (!box) return;
    box.innerHTML = '';
    PALETTE.forEach(hex => {
      const btn = document.createElement('button');
      btn.className = 'ed-swatch';
      btn.style.background = hex;
      btn.title = hex;
      btn.onclick = () => { $('ed-color').value = hex; edSyncHexFromColor(); };
      box.appendChild(btn);
    });
    loadCustomPalette().forEach((hex, idx) => {
      const btn = document.createElement('button');
      btn.className = 'ed-swatch custom';
      btn.style.background = hex;
      btn.title = hex + ' (personalizada — clique direito para remover)';
      btn.onclick = () => { $('ed-color').value = hex; edSyncHexFromColor(); };
      btn.oncontextmenu = e => {
        e.preventDefault();
        const cur = loadCustomPalette();
        cur.splice(idx, 1);
        saveCustomPalette(cur);
        buildPalette();
      };
      box.appendChild(btn);
    });
  }

  window.edBuildPalette = buildPalette;

  window.edSyncHexFromColor = function () {
    const c = $('ed-color')?.value;
    if (c && $('ed-hex')) $('ed-hex').value = c;
  };

  window.edSetHexColor = function (val) {
    const v = (val || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      $('ed-color').value = v.toLowerCase();
    } else {
      edSyncHexFromColor();
    }
  };

  window.edAddCustomColor = function () {
    const hex = ($('ed-color')?.value || '').toLowerCase();
    if (!hex) return;
    const list = loadCustomPalette();
    if (!list.includes(hex) && !PALETTE.includes(hex)) {
      list.push(hex);
      saveCustomPalette(list);
      buildPalette();
    }
  };

  function syncOptButtons() {
    $('ed-btn-grid').classList.toggle('on', state.opts.grid);
    $('ed-btn-ruler').classList.toggle('on', state.opts.ruler);
    $('ed-btn-reticle').classList.toggle('on', state.opts.reticle);
    $('ed-btn-checker').classList.toggle('on', state.opts.checker);
    $('ed-stage-wrap').classList.toggle('no-ruler', !state.opts.ruler);
    const zl = $('ed-zoom-lbl');
    if (zl && document.activeElement !== zl) zl.value = Math.round(state.zoom * 100) + '%';
  }

  // Zoom digitado (valor personalizado, 15% a 4000%)
  window.edSetZoomPct = function (v, inp) {
    if (inp && inp.dataset.cancel) { delete inp.dataset.cancel; syncOptButtons(); return; }
    const n = parseFloat(String(v).replace(',', '.').replace(/[^\d.]/g, ''));
    if (!(n > 0)) { syncOptButtons(); return; }
    window.edZoomBy((n / 100) / state.zoom);
    if (inp) inp.value = Math.round(state.zoom * 100) + '%';
  };

  window.edToggleOpt = function (key) {
    state.opts[key] = !state.opts[key];
    syncOptButtons();
    renderAll();
  };

  window.edSetGridStep = function (val) {
    state.opts.gridStep = Math.max(1, parseInt(val, 10) || 1);
    renderAll();
  };

  function getSymOrigin() {
    return {
      cx: state.sym.cx != null ? state.sym.cx : state.w / 2,
      cy: state.sym.cy != null ? state.sym.cy : state.h / 2,
    };
  }

  // ---- Simetria: modos, núcleo puro e metadados por página (.btpic v2) ----
  // Modos (state.sym.mode e page.symmetry.mode usam os mesmos valores):
  // 'off' (desligado) | 'vertical' (1 eixo |) | 'horizontal' (1 eixo —) |
  // 'angle' (1 eixo livre, legado) | '2' (vertical + horizontal cruzados,
  // 1 traço gera 4 cópias) | 'radial' (4 eixos a 45°: | — ╱ ╲, 8 setores
  // de 45°, 1 traço gera 8 cópias, como no vídeo do Gravstock).
  // Um "op" é um elemento do grupo de simetria: reflexão num eixo que passa
  // pelo centro (ângulo θ) ou rotação em torno do centro (ângulo φ).
  // '2' é o grupo diedral D2 (4 elementos); 'radial' é o D4 (8 elementos:
  // identidade + 4 reflexões + rotações de 90°/180°/270° — as rotações de
  // 45° NÃO pertencem ao grupo, mas a órbita de um ponto genérico cai uma
  // vez em cada um dos 8 setores de 45°).
  const SYMMETRY_MODES = ['off', 'vertical', 'horizontal', 'angle', '2', 'radial'];
  function symmetryOps(mode, angleDeg) {
    const ops = [{ kind: 'identity' }];
    const refl = th => ({ kind: 'reflect', theta: th });
    const rot = th => ({ kind: 'rotate', theta: th });
    if (mode === 'vertical') ops.push(refl(Math.PI / 2));
    else if (mode === 'horizontal') ops.push(refl(0));
    else if (mode === 'angle') ops.push(refl(((angleDeg || 0) * Math.PI) / 180));
    else if (mode === '2') ops.push(refl(Math.PI / 2), refl(0), rot(Math.PI));
    else if (mode === 'radial') {
      ops.push(refl(0), refl(Math.PI / 4), refl(Math.PI / 2), refl(3 * Math.PI / 4),
        rot(Math.PI / 2), rot(Math.PI), rot(3 * Math.PI / 2));
    }
    return ops;
  }
  // Ângulos dos eixos-guia de cada modo (para desenhar as linhas no palco).
  function symmetryAxisAngles(mode, angleDeg) {
    if (mode === 'vertical') return [Math.PI / 2];
    if (mode === 'horizontal') return [0];
    if (mode === 'angle') return [((angleDeg || 0) * Math.PI) / 180];
    if (mode === '2') return [0, Math.PI / 2];
    if (mode === 'radial') return [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4];
    return [];
  }
  function applySymOp(op, x, y, cx, cy) {
    const dx = x - cx, dy = y - cy;
    if (op.kind === 'reflect') {
      const ux = Math.cos(op.theta), uy = Math.sin(op.theta);
      const dot = dx * ux + dy * uy;
      return [cx + 2 * dot * ux - dx, cy + 2 * dot * uy - dy];
    }
    if (op.kind === 'rotate') {
      const c = Math.cos(op.theta), s = Math.sin(op.theta);
      return [cx + dx * c - dy * s, cy + dx * s + dy * c];
    }
    return [x, y];
  }
  // Dado um ponto, devolve todos os pontos espelhados (incluindo o original),
  // já arredondados para px inteiros. Pura: não toca em state/DOM — é o que
  // tests/test_symmetry.py exercita no node. Pontos repetidos (ponto sobre um
  // eixo) voltam repetidos; quem chama deduplica (ver applySymmetry).
  function symmetryPoints(x, y, mode, cx, cy, angleDeg) {
    return symmetryOps(mode, angleDeg).map(op => {
      const [px, py] = applySymOp(op, x, y, cx, cy);
      return [Math.round(px), Math.round(py)];
    });
  }
  // Aplica um op ao contexto 2D (para espelhar formas na ancoragem):
  // reflexão = gira θ, espelha Y, desgira; rotação = gira φ. Tudo em torno do centro.
  function applySymOpToCtx(ctx, op, cx, cy) {
    ctx.translate(cx, cy);
    if (op.kind === 'reflect') {
      ctx.rotate(op.theta);
      ctx.scale(1, -1);
      ctx.rotate(-op.theta);
    } else if (op.kind === 'rotate') {
      ctx.rotate(op.theta);
    }
    ctx.translate(-cx, -cy);
  }
  // Valida/normaliza o campo page.symmetry do .btpic v2. Ausente (v1 e arquivos
  // antigos) ou inválido => desligado, sem quebrar a abertura.
  function normalizeSymmetryMeta(s) {
    if (!s || typeof s !== 'object') return { mode: 'off', center: null, guides: true, angle: 45 };
    const mode = SYMMETRY_MODES.includes(s.mode) ? s.mode : 'off';
    let center = null;
    if (s.center && typeof s.center === 'object' && isFinite(s.center.x) && isFinite(s.center.y)) {
      center = { x: Number(s.center.x), y: Number(s.center.y) };
    }
    return {
      mode,
      center,
      guides: s.guides !== false,
      angle: isFinite(s.angle) ? Number(s.angle) : 45,
    };
  }
  // Leva a simetria da página ativa para o estado do editor (+ controles).
  function syncSymmetryFromPage() {
    const m = curPageMeta();
    const s = normalizeSymmetryMeta(m && m.symmetry);
    state.sym.mode = s.mode;
    state.sym.cx = s.center ? Math.max(0, Math.min(state.w, s.center.x)) : null;
    state.sym.cy = s.center ? Math.max(0, Math.min(state.h, s.center.y)) : null;
    state.sym.angle = s.angle;
    state.sym.guides = s.guides;
    state.sym.dragging = false;
    syncSymmetryControls();
  }
  // Devolve a simetria atual do editor para os metadados da página ativa
  // (é o que buildBtpicPage serializa; v1 não tem o campo).
  function saveSymmetryToPage() {
    const m = curPageMeta();
    if (!m) return;
    m.symmetry = {
      mode: state.sym.mode,
      center: (state.sym.cx != null && state.sym.cy != null) ? { x: state.sym.cx, y: state.sym.cy } : null,
      guides: state.sym.guides !== false,
      angle: state.sym.angle,
    };
  }
  function syncSymmetryControls() {
    const sel = $('ed-sym-axis');
    if (sel) sel.value = state.sym.mode;
    const aw = $('ed-sym-angle-wrap');
    if (aw) aw.style.display = state.sym.mode === 'angle' ? 'flex' : 'none';
    const g = $('ed-sym-guides');
    if (g) g.checked = state.sym.guides !== false;
  }

  window.edSetSymAxis = function (mode) {
    state.sym.mode = SYMMETRY_MODES.includes(mode) ? mode : 'off';
    if (state.sym.cx == null) state.sym.cx = state.w / 2;
    if (state.sym.cy == null) state.sym.cy = state.h / 2;
    syncSymmetryControls();
    saveSymmetryToPage();
    renderAll();
  };

  window.edSetSymAngle = function (deg) {
    state.sym.angle = Number(deg) || 0;
    if ($('ed-sym-angle-lbl')) $('ed-sym-angle-lbl').textContent = state.sym.angle + '°';
    saveSymmetryToPage();
    renderAll();
  };

  window.edSetSymGuides = function (on) {
    state.sym.guides = !!on;
    saveSymmetryToPage();
    renderAll();
  };

  window.edResetSymAxis = function () {
    state.sym.cx = state.w / 2;
    state.sym.cy = state.h / 2;
    saveSymmetryToPage();
    renderAll();
  };

  window.edSetTool = function (tool) {
    if (state.tool === 'polygon' && tool !== 'polygon' && state.polyPts.length >= 3) commitPolygon();
    state.tool = tool;
    document.querySelectorAll('.ed-tool').forEach(b => {
      const match = b.dataset.tool === tool || (b.id === 'ed-shape-tool-btn' && tool !== 'line' && SHAPE_TOOLS.has(tool));
      b.classList.toggle('active', match);
    });
    const vp = $('ed-viewport');
    if (vp) vp.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
    if (window.syncToolOptsVisibility) syncToolOptsVisibility('#ed-pane-image .ed-tool-opts', tool);
    if (tool === 'artbrush') edSyncArtOpts();
  };

  const SHAPE_ICONS = { rect: '▭', ellipse: '◯', tri_iso: '△', tri_eq: '▲', tri_right: '⊿', diamond: '◆', star: '★', arrow: '➡' };
  window.edSelectShapeType = function (tool) {
    const t = tool || 'rect';
    const btn = $('ed-shape-tool-btn');
    if (btn) {
      btn.dataset.tool = t;
      btn.innerHTML = `${SHAPE_ICONS[t] || '▭'}<span class="ed-fly-caret">▾</span>`;
    }
    window.edSetTool(t);
  };

  window.edPickShapeTool = function (tool, icon) {
    if ($('ed-shape-type')) $('ed-shape-type').value = tool;
    const btn = $('ed-shape-tool-btn');
    if (btn) {
      btn.dataset.tool = tool;
      btn.innerHTML = icon + '<span class="ed-fly-caret">▾</span>';
    }
    const menu = $('ed-shape-menu');
    if (menu) menu.style.display = 'none';
    edSetTool(tool);
  };

  function bindShapeFlyout() {
    const btn = $('ed-shape-tool-btn');
    const menu = $('ed-shape-menu');
    if (!btn || !menu) return;
    let holdTimer = null;
    let held = false;
    const showMenu = () => {
      const r = btn.getBoundingClientRect();
      menu.style.left = Math.round(r.right + 4) + 'px';
      menu.style.top = Math.round(r.top) + 'px';
      menu.style.display = 'flex';
    };
    btn.addEventListener('pointerdown', e => {
      if (e.button === 2) return;
      held = false;
      holdTimer = setTimeout(() => {
        held = true;
        showMenu();
      }, 280);
    });
    btn.addEventListener('pointerup', () => {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (!held) edSetTool(btn.dataset.tool || 'rect');
    });
    btn.addEventListener('pointerleave', () => {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    });
    btn.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (menu.style.display === 'none') showMenu();
      else menu.style.display = 'none';
    });
    document.addEventListener('pointerdown', e => {
      if (menu.style.display !== 'none' && !btn.contains(e.target) && !menu.contains(e.target)) {
        menu.style.display = 'none';
      }
    });
  }

  window.edSetSize = function (v) {
    state.size = Math.max(1, parseInt(v, 10) || 1);
    $('ed-size-lbl').textContent = state.size;
    if (window.edUpdatePendingStyle) edUpdatePendingStyle();
    renderAll();
  };

  window.edSetShape = function (v) {
    state.shape = v || 'square';
    renderAll();
  };

  // Ponta importada vai para a biblioteca compartilhada (fica salva e aparece nos outros editores)
  window.edImportBrushStamp = async function (input) {
    const files = input.files;
    if (!files || !files.length) return;
    try {
      const got = window.BtBrush ? await window.BtBrush.importFiles(files) : [];
      if (got.length) {
        state.shape = 'custom';
        if ($('ed-shape')) $('ed-shape').value = 'custom';
        if (window.setStatus) setStatus(`🖌 Ponta "${got[got.length - 1].name}" importada e salva na biblioteca de pontas.`);
      }
    } catch (e) { alert('Não foi possível importar a ponta: ' + e.message); }
    input.value = '';
    renderAll();
  };

  window.edOpenBrushLibrary = function () {
    if (!window.BtBrush) { alert('ui/brush_engine.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    window.BtBrush.openLibrary({
      onPick: t => {
        if (window.BtBrush.isArtTip(t)) {
          window.edSetTool('artbrush');
          edSyncArtOpts();
          if (window.setStatus) setStatus(`🎨 Pincel de arte "${t.name}" em uso — arraste para desenhar o caminho (Shift = reto, Esc cancela).`);
          renderAll();
          return;
        }
        state.shape = 'custom';
        if ($('ed-shape')) $('ed-shape').value = 'custom';
        if (window.setStatus) setStatus(`🖌 Ponta "${t.name}" em uso (formato "★ Ponta da biblioteca").`);
        renderAll();
      },
    });
  };


  // ---------------- Pincel de arte (Art Brush) ----------------
  // Recorte vira pincel que estica ao longo do caminho (guias preservam
  // base/ponta). Prévia ao vivo no shapePreview; só grava na camada ao
  // soltar (um undo por traço); Esc cancela sem gravar. Simetria espelha o
  // caminho inteiro; na Junta a simetria fica suspensa, como o resto.
  function edArtTip() {
    const t = window.BtBrush && window.BtBrush.current();
    return t && window.BtBrush.isArtTip(t) ? t : null;
  }
  function edArtWidth() {
    const v = Number($('ed-art-width')?.value);
    if (v > 0) return v;
    try { return Number(localStorage.getItem('bt_art_width')) || 64; } catch (e) { return 64; }
  }
  window.edSetArtWidth = function (v) {
    const w = Math.max(4, Math.min(400, Number(v) || 64));
    if ($('ed-art-width')) $('ed-art-width').value = w;
    if ($('ed-art-width-lbl')) $('ed-art-width-lbl').textContent = w;
    try { localStorage.setItem('bt_art_width', String(w)); } catch (e) { /* ok */ }
  };
  function edSyncArtOpts() {
    const t = edArtTip();
    if ($('ed-art-name')) $('ed-art-name').textContent = t ? `🎨 ${t.name}` : '🎨 nenhum pincel de arte — crie da seleção/camada ou escolha na biblioteca (selo Arte)';
    if (t) window.edSetArtWidth(window.BtBrush.normalizeArtCfg(t.cfg).width);
  }
  function artSymmetryPaths(pts) {
    if (!pts.length) return [pts];
    const first = mirrorShapePoint(pts[0].x, pts[0].y);
    const paths = [];
    const seen = new Set();
    for (let i = 0; i < first.length; i++) {
      const path = pts.map(p => {
        const m = mirrorShapePoint(p.x, p.y)[i] || [p.x, p.y];
        return { ...p, x: m[0], y: m[1] };
      });
      const mid = path[Math.floor(path.length / 2)];
      const sig = [path[0], mid, path[path.length - 1]].map(p => Math.round(p.x) + ',' + Math.round(p.y)).join('|');
      if (!seen.has(sig)) { seen.add(sig); paths.push(path); }
    }
    return paths;
  }
  function drawArtStrokeTo(ctx, pts, isPreview) {
    const t = edArtTip();
    if (!t || !window.BtBrush) return;
    const opts = {
      width: edArtWidth(),
      opacity: Math.max(0.05, Math.min(1, (Number($('ed-brush-op')?.value) || 100) / 100)),
      color: $('ed-color')?.value || '#000000',
      erase: !!state.paintTransparent && !isPreview,
    };
    artSymmetryPaths(pts).forEach(path => window.BtBrush.drawArtPath(ctx, t, path, opts));
  }
  function renderArtPreview() {
    if (!state.artStroke) return;
    if (!state.shapePreview) state.shapePreview = document.createElement('canvas');
    state.shapePreview.width = state.w;
    state.shapePreview.height = state.h;
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    drawArtStrokeTo(pctx, state.artStroke.pts, true);
  }
  function cancelArtStroke() {
    if (!state.artStroke) return false;
    state.artStroke = null;
    state.drawing = false;
    state.shapePreview = null;
    state.brushStroke = null;
    state.penSample = null;
    if (state._touchUndoLen != null && state.undoStack.length > state._touchUndoLen) state.undoStack.pop();
    if (window.setStatus) setStatus('🎨 Traço de arte cancelado (nada foi gravado).');
    renderAll();
    return true;
  }
  function artCanvasFromSelection() {
    const l = curLayer();
    if (!l || !l.canvas) return null;
    if (state.floatingSel && state.floatingSel.canvas) return state.floatingSel.canvas;
    const out = document.createElement('canvas');
    out.width = state.w; out.height = state.h;
    const g = out.getContext('2d');
    g.drawImage(l.canvas, 0, 0);
    const clipPath = ctx => {
      ctx.beginPath();
      if (state.polySelection && state.polySelection.length >= 3) {
        state.polySelection.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.closePath();
      } else if (state.selection) {
        ctx.rect(state.selection.x, state.selection.y, state.selection.w, state.selection.h);
      }
    };
    if (state.selection || state.polySelection) {
      g.globalCompositeOperation = 'destination-in';
      if (state.selInverted) {
        // invertida: mantém tudo menos a seleção
        g.globalCompositeOperation = 'destination-out';
        g.fillStyle = '#000';
        clipPath(g);
        g.fill();
      } else {
        g.fillStyle = '#000';
        clipPath(g);
        g.fill();
      }
      g.globalCompositeOperation = 'source-over';
    }
    return out;
  }
  window.edCreateArtBrush = function (source) {
    if (!window.BtBrush) { alert('ui/brush_engine.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    let canvas = null;
    let name = 'Pincel de arte';
    if (source === 'selection') {
      if (!state.selection && !state.polySelection && !state.floatingSel) {
        if (window.setStatus) setStatus('🎨 Selecione primeiro o recorte (retângulo ou laço) e depois "Criar da seleção".');
        return;
      }
      canvas = artCanvasFromSelection();
      name = 'Recorte de arte';
    } else {
      const l = curLayer();
      if (!l || !l.canvas) { if (window.setStatus) setStatus('🎨 Nenhuma camada de desenho ativa para virar pincel de arte.'); return; }
      canvas = l.canvas;
      name = l.name || 'Camada de arte';
    }
    if (!canvas) return;
    window.BtBrush.openArtDialog({
      canvas, name,
      onDone: t => {
        window.edSetTool('artbrush');
        edSyncArtOpts();
        if (window.setStatus) setStatus(`🎨 Pincel de arte "${t.name}" criado — arraste na tela para desenhar o caminho (Shift = reto, Esc cancela).`);
        renderAll();
      },
    });
  };
  window.edImportArtBrush = async function (input) {
    if (!window.BtBrush || !input.files || !input.files.length) return;
    try {
      await window.BtBrush.importArtFiles(input.files, t => {
        window.edSetTool('artbrush');
        edSyncArtOpts();
        if (window.setStatus) setStatus(`🎨 Pincel de arte "${t.name}" criado da imagem importada.`);
        renderAll();
      });
    } catch (e) { alert('Não foi possível criar o pincel de arte: ' + e.message); }
    input.value = '';
  };

  window.edSetTol = function (v) {
    state.tol = Math.max(0, parseInt(v, 10) || 0);
    $('ed-tol-lbl').textContent = state.tol;
  };

  window.edApplyPreset = function (val) {
    if (val === 'custom') return;
    if (typeof val === 'string' && val.indexOf('paper:') === 0) { window.edApplyPaperPreset(val.slice(6)); return; }
    const [w, h] = val.split('x').map(n => parseInt(n, 10));
    if (w && h) {
      $('ed-w').value = w; $('ed-h').value = h;
      // Preset de pixel art: volta a ser tela livre (sem papel/DPI/sangria).
      const m = curPageMeta();
      if (m) { m.paper = 'custom'; m.bleed.enabled = false; m.marks.enabled = false; }
      syncMarksLayer();
      syncPaperControls();
    }
  };

  // Preset de papel (mm -> px em tempo real): resolve A3/A4/A5/Ofício para #ed-w/#ed-h.
  window.edApplyPaperPreset = function (key) {
    ensureDefaultPage();
    const m = curPageMeta();
    if (!key || key === 'custom') {
      if (m) m.paper = 'custom';
      syncMarksLayer();
      syncPaperControls();
      return;
    }
    if (!PAPER_PRESETS[key]) return;
    m.paper = key;
    const dims = paperCanvasPx(m);
    if (dims) { $('ed-w').value = dims.w; $('ed-h').value = dims.h; }
    const pxSel = $('ed-preset');
    if (pxSel) pxSel.value = 'custom';
    syncMarksLayer();
    syncPaperControls();
    // Trocar o papel REDIMENSIONA a página ativa (o título do controle promete
    // isso): antes só mudavam os inputs e o estado ficava no tamanho antigo,
    // então a página na tela não correspondia ao papel escolhido.
    if (dims && (dims.w !== state.w || dims.h !== state.h)) resizeCanvasTo(dims.w, dims.h, 0, 0, true);
    else renderAll();
  };

  window.edSetOrientation = function (o) {
    ensureDefaultPage();
    const m = curPageMeta();
    if (!m || (o !== 'portrait' && o !== 'landscape')) return;
    if (m.orientation === o) return;
    m.orientation = o;
    const dims = paperCanvasPx(m);
    if (dims && (dims.w !== state.w || dims.h !== state.h)) resizeCanvasTo(dims.w, dims.h, 0, 0, true);
    syncPaperControls();
    renderAll();
  };

  window.edSetDpi = function (val) {
    ensureDefaultPage();
    const m = curPageMeta();
    if (!m) return;
    let dpi;
    if (val === 'custom') {
      const inp = $('ed-dpi-custom');
      if (inp) inp.style.display = '';
      dpi = Math.max(36, Math.min(600, parseInt(inp ? inp.value : '', 10) || DEFAULT_DPI));
    } else {
      const inp = $('ed-dpi-custom');
      if (inp) inp.style.display = 'none';
      dpi = Math.max(36, Math.min(600, parseInt(val, 10) || DEFAULT_DPI));
    }
    if (dpi === m.dpi) { syncPaperControls(); return; }
    m.dpi = dpi;
    const dims = paperCanvasPx(m);
    if (dims && (dims.w !== state.w || dims.h !== state.h)) resizeCanvasTo(dims.w, dims.h, 0, 0, true);
    syncPaperControls();
    renderAll();
  };

  // Mantém os controles de papel/DPI/sangria/marcações sincronizados com a página ativa.
  function syncPaperControls() {
    const m = curPageMeta();
    if (!m) return;
    const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
    const setChk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
    setVal('ed-paper', m.paper || 'custom');
    setVal('ed-orient', m.orientation || 'portrait');
    const dpiSel = $('ed-dpi');
    if (dpiSel) {
      const known = ['72', '150', '300'];
      dpiSel.value = known.includes(String(m.dpi)) ? String(m.dpi) : 'custom';
      const ci = $('ed-dpi-custom');
      if (ci) { ci.style.display = dpiSel.value === 'custom' ? '' : 'none'; ci.value = m.dpi || DEFAULT_DPI; }
    }
    setChk('ed-bleed', !!(m.bleed && m.bleed.enabled));
    setVal('ed-bleed-mm', m.bleed ? m.bleed.mm : DEFAULT_BLEED_MM);
    setChk('ed-marks', !!(m.marks && m.marks.enabled));
    const info = $('ed-paper-info');
    if (info) {
      if (m.paper && PAPER_PRESETS[m.paper]) {
        const [mw, mh] = m.orientation === 'landscape' ? [PAPER_PRESETS[m.paper][1], PAPER_PRESETS[m.paper][0]] : PAPER_PRESETS[m.paper];
        const px = paperPx(m.paper, m.dpi, m.orientation);
        const b = (m.bleed && m.bleed.enabled) ? ` + sangria ${m.bleed.mm} mm → ${state.w}×${state.h} px` : '';
        info.textContent = `${m.paper} · ${mw}×${mh} mm → ${px.w}×${px.h} px @ ${m.dpi} dpi${b}`;
      } else {
        info.textContent = `${state.w}×${state.h} px · ${m.dpi || DEFAULT_DPI} dpi`;
      }
    }
  }

  window.edSetBleedEnabled = function (on) {
    ensureDefaultPage();
    const m = curPageMeta();
    if (!m) return;
    const oldBleedPx = marksGeom().bleedPx;
    m.bleed.enabled = !!on;
    applyBleedCanvasChange(oldBleedPx);
  };

  window.edSetBleedMm = function (v) {
    ensureDefaultPage();
    const m = curPageMeta();
    if (!m) return;
    const oldBleedPx = marksGeom().bleedPx;
    m.bleed.mm = Math.max(0, Math.min(10, parseFloat(v) || 0));
    if (m.bleed.enabled) applyBleedCanvasChange(oldBleedPx);
    else syncPaperControls();
  };

  window.edSetMarksEnabled = function (on) {
    ensureDefaultPage();
    const m = curPageMeta();
    if (!m) return;
    m.marks.enabled = !!on;
    pushUndo();
    syncMarksLayer();
    syncPaperControls();
    renderLayersList();
    renderAll();
  };

  // Aplica a mudança de sangria redimensionando a tela (conteúdo ancorado na linha de corte).
  function applyBleedCanvasChange(oldBleedPx) {
    const m = curPageMeta();
    const dims = paperCanvasPx(m);
    let tw, th, nb;
    if (dims) { tw = dims.w; th = dims.h; nb = dims.bleedPx; }
    else {
      // Tela livre: a tela cresce/encolhe 2× a variação da sangria.
      nb = (m.bleed && m.bleed.enabled) ? Math.round(mmToPx(m.bleed.mm, m.dpi)) : 0;
      const d = nb - (oldBleedPx || 0);
      tw = state.w + 2 * d;
      th = state.h + 2 * d;
    }
    const dx = nb - (oldBleedPx || 0), dy = dx;
    resizeCanvasTo(tw, th, dx, dy, false);
    syncMarksLayer();
    syncPaperControls();
  }

  // Redimensiona a tela; (dx,dy) desloca o conteúdo antigo (usado pela sangria).
  // scaleContent: reamostra o conteúdo para o novo tamanho (DPI/orientação), escalando
  // também panelPoly e textData para acompanhar.
  function resizeCanvasTo(w, h, dx, dy, scaleContent) {
    w = Math.max(1, Math.min(MAX_CANVAS_PX, w));
    h = Math.max(1, Math.min(MAX_CANVAS_PX, h));
    if (w === state.w && h === state.h && !dx && !dy) return;
    const fx = w / state.w, fy = h / state.h;
    const fs = Math.min(fx, fy);
    pushUndo();
    state.layers = state.layers.map(l => {
      const nl = createLayer(l.name, w, h);
      nl.visible = l.visible;
      nl.opacity = l.opacity;
      if (l.isRef) nl.isRef = true;
      if (l.kind) nl.kind = l.kind;
      if (l.isGroup) nl.isGroup = true;
      if (l.groupId) nl.groupId = l.groupId;
      if (l.collapsed) nl.collapsed = true;
      if (l.linked) nl.linked = true;
      if (l.isGuide3D) nl.isGuide3D = true;
      if (l.exportable) nl.exportable = true;
      if (l.guide3d) nl.guide3d = JSON.parse(JSON.stringify(l.guide3d));
      if (l.panelPoly) nl.panelPoly = scaleContent
        ? l.panelPoly.map(p => [Math.round(p[0] * fx), Math.round(p[1] * fy)])
        : l.panelPoly.map(p => [p[0], p[1]]);
      if (l.panelOverflow) nl.panelOverflow = true;
      if (l.panelHiddenFrame) nl.panelHiddenFrame = true;
      if (l.textData) {
        nl.textData = JSON.parse(JSON.stringify(l.textData));
        if (scaleContent) {
          nl.textData.cx = Math.round(nl.textData.cx * fx);
          nl.textData.cy = Math.round(nl.textData.cy * fy);
          nl.textData.size = Math.max(4, Math.round((nl.textData.size || 18) * fs));
        }
        if (nl.textData) computeTextBox(nl);
      }
      if (scaleContent) nl.ctx.drawImage(l.canvas, 0, 0, w, h);
      else nl.ctx.drawImage(l.canvas, dx || 0, dy || 0);
      return nl;
    });
    state.w = w;
    state.h = h;
    $('ed-w').value = w;
    $('ed-h').value = h;
    syncMetaToCanvas();
    renderLayersList();
    edFitView();
  }

  // Se a tela já não corresponde ao papel+DPI+sangria, a página vira 'custom'.
  function syncMetaToCanvas() {
    const m = curPageMeta();
    if (!m || !m.paper || !PAPER_PRESETS[m.paper]) return;
    const dims = paperCanvasPx(m);
    if (!dims || dims.w !== state.w || dims.h !== state.h) {
      m.paper = 'custom';
      syncPaperControls();
    }
  }

  window.edMarkCustomPreset = function () {
    const sel = $('ed-preset');
    if (sel) sel.value = 'custom';
  };

  window.edNewCanvas = function (wOverride, hOverride, keepMeta) {
    const w = Math.max(1, Math.min(MAX_CANVAS_PX, parseInt(wOverride || $('ed-w').value, 10) || 32));
    const h = Math.max(1, Math.min(MAX_CANVAS_PX, parseInt(hOverride || $('ed-h').value, 10) || 32));
    $('ed-w').value = w;
    $('ed-h').value = h;
    state.w = w;
    state.h = h;
    state.layers = [createLayer('Camada 1', w, h)];
    state.activeLayer = 0;
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.sourceName = '';
    state.btmaskSource = null;
    state.galleryFileName = ''; state.galleryOwnedFile = '';
    // Arquivo novo: sempre v2, 1 página. Sem keepMeta (ex.: capa, fechar), volta a 'custom'.
    const prevMeta = curPageMeta();
    const meta = (keepMeta && prevMeta) ? defaultPageMeta({
      paper: prevMeta.paper, orientation: prevMeta.orientation, dpi: prevMeta.dpi,
      bleed: { ...prevMeta.bleed }, marks: { ...prevMeta.marks },
      ...(prevMeta.symmetry ? { symmetry: normalizeSymmetryMeta(prevMeta.symmetry) } : {}),
    }) : defaultPageMeta();
    state.pages = [newPageEntry(meta)];
    state.activePage = 0;
    state.selectedPages = [];
    state.btpicVersion = 2;
    syncMarksLayer();
    syncSymmetryFromPage();
    syncPaperControls();
    state._thumbDirty = true;
    renderLayersList();
    renderPagesStrip();
    edFitView();
  };

  window.edResizeCanvas = function () {
    const w = Math.max(1, Math.min(MAX_CANVAS_PX, parseInt($('ed-w').value, 10) || state.w));
    const h = Math.max(1, Math.min(MAX_CANVAS_PX, parseInt($('ed-h').value, 10) || state.h));
    if (w === state.w && h === state.h) return;
    resizeCanvasTo(w, h, 0, 0, false);
  };

  function getGuide3DLayer() {
    return state.layers.find(x => x.isGuide3D) || null;
  }

  function syncGuide3DBar() {
    const bar = $('ed-guide3d-bar');
    if (!bar) return;
    const l = curLayer();
    if (!l || !l.isGuide3D || !l.guide3d || !window.EdGuide3D) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    const sc = l.guide3d;
    const focus = sc.editFocus || 'object';
    if ($('g3d-sketch-btn')) $('g3d-sketch-btn').classList.toggle('on', !!sc.sketchMode);
    if ($('g3d-sketch-clr')) $('g3d-sketch-clr').style.display = sc.sketchMode ? '' : 'none';
    if ($('g3d-exportable')) $('g3d-exportable').checked = !!l.exportable;
    ['object', 'light', 'camera'].forEach(k => {
      const p = $('g3d-pane-' + k);
      if (p) p.style.display = (k === focus) ? 'flex' : 'none';
      const b = $('g3d-tab-' + k);
      if (b) b.classList.toggle('on', k === focus);
    });

    const camN = window.EdGuide3D.normalizeCamera(sc.camera);
    if ($('g3d-cam-yaw')) $('g3d-cam-yaw').value = camN.yaw;
    if ($('g3d-cam-pitch')) $('g3d-cam-pitch').value = camN.pitch;
    if ($('g3d-cam-dist')) $('g3d-cam-dist').value = camN.dist;
    if ($('g3d-cam-fov')) $('g3d-cam-fov').value = camN.fov;
    if ($('g3d-cam-projection')) $('g3d-cam-projection').value = camN.projection;
    if ($('g3d-cam-distortion')) {
      $('g3d-cam-distortion').value = camN.distortion;
      $('g3d-cam-distortion').disabled = !(camN.projection === 'fisheye' || camN.projection === 'panoramic');
    }
    if ($('g3d-cam-focus-preset')) $('g3d-cam-focus-preset').value = camN.focusPreset;
    if ($('g3d-cam-focus-dist')) {
      $('g3d-cam-focus-dist').value = camN.focusDist;
      $('g3d-cam-focus-dist').disabled = camN.focusPreset === 'none' || camN.focusPreset === 'tiltshift';
    }
    if ($('g3d-cam-focus-amount')) {
      $('g3d-cam-focus-amount').value = camN.focusAmount;
      $('g3d-cam-focus-amount').disabled = camN.focusPreset === 'none';
    }

    const lights = window.EdGuide3D.ensureLights(sc);
    const lSel = $('g3d-light-sel');
    if (lSel) {
      lSel.innerHTML = lights.map(lt => `<option value="${lt.id}">${lt.name}</option>`).join('');
      lSel.value = sc.selectedLightId;
    }
    const curLight = lights.find(x => x.id === sc.selectedLightId) || lights[0];
    if (curLight) {
      if ($('g3d-light-col')) $('g3d-light-col').value = curLight.color || '#ffffff';
      if ($('g3d-light-az')) $('g3d-light-az').value = curLight.az;
      if ($('g3d-light-el')) $('g3d-light-el').value = curLight.el;
      if ($('g3d-light-dist')) $('g3d-light-dist').value = curLight.dist;
      if ($('g3d-light-int')) $('g3d-light-int').value = curLight.intensity;
      if ($('g3d-light-sh')) $('g3d-light-sh').checked = !!curLight.castShadow;
    }
    if ($('g3d-ambient')) $('g3d-ambient').value = sc.ambient != null ? sc.ambient : 0.24;

    const sel = $('g3d-obj-sel');
    if (sel) {
      sel.innerHTML = (sc.objects || []).map(o => `<option value="${o.id}">${o.name}</option>`).join('');
      if (sc.selectedObjId) sel.value = sc.selectedObjId;
    }
    const obj = (sc.objects || []).find(o => o.id === sc.selectedObjId) || sc.objects[0] || null;
    if (obj && !sc.selectedObjId) sc.selectedObjId = obj.id;
    const box = $('g3d-obj-props');
    if (!box) return;
    if (!obj) { box.innerHTML = ''; box.dataset.objId = ''; return; }
    if (box.dataset.objId === obj.id && box.contains(document.activeElement)) return;
    box.dataset.objId = obj.id;
    const buildModelSelect = (type, curId) => {
      if (!window.EdGuide3DModels) return '';
      const list = window.EdGuide3DModels.list(type);
      if (!list.length) return '';
      const opts = list.map(m => `<option value="${m.id}" ${(curId === m.id || (!curId && m.isDefault)) ? 'selected' : ''}>${m.name}</option>`).join('');
      return `<select style="width:auto;max-width:135px" title="Modelo 3D (${type})" onchange="edG3dSetObjStr('modelId',this.value)">${opts}</select>
        <button class="mini-btn" style="padding:2px 6px" title="Escolher modelo com preview 3D" onclick="edG3dOpenPicker('${type}')">🖼️</button>
        <button class="mini-btn" style="padding:2px 6px" title="Configurar pasta externa de modelos 3D" onclick="edG3dConfigModelsDir()">📁</button>`;
    };
    if (obj.type === 'cube') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        <label>L: <input type="range" min="0.4" max="3.5" step="0.1" value="${obj.w}" style="width:42px" oninput="edG3dSetObjProp('w',this.value)"></label>
        <label>A: <input type="range" min="0.4" max="3.5" step="0.1" value="${obj.h}" style="width:42px" oninput="edG3dSetObjProp('h',this.value)"></label>
        <label>P: <input type="range" min="0.4" max="3.5" step="0.1" value="${obj.d}" style="width:42px" oninput="edG3dSetObjProp('d',this.value)"></label>
        <label title="Afunilar topo">Afun: <input type="range" min="-0.5" max="0.7" step="0.05" value="${obj.taperX || 0}" style="width:42px" oninput="edG3dSetObjProp('taperX',this.value);edG3dSetObjProp('taperZ',this.value)"></label>
        <label title="Inclinar / Deformar">Incl: <input type="range" min="-1" max="1" step="0.05" value="${obj.skewX || 0}" style="width:42px" oninput="edG3dSetObjProp('skewX',this.value)"></label>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}`;
    } else if (obj.type === 'sphere') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        <label>Raio: <input type="range" min="0.25" max="2.2" step="0.05" value="${obj.r}" style="width:52px" oninput="edG3dSetObjProp('r',this.value)"></label>`;
    } else if (obj.type === 'mannequin') {
      const jk = sc.selectedJoint && sc.selectedJoint.objId === obj.id && sc.selectedJoint.poseKey !== 'root' ? sc.selectedJoint.poseKey : '';
      const jv = jk && obj.pose && obj.pose[jk] ? obj.pose[jk] : null;
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${buildModelSelect('mannequin', obj.modelId)}
        <select style="width:auto" onchange="edG3dSetPose(this.value)">
          <option value="stand" ${obj.poseName === 'stand' ? 'selected' : ''}>🧍 Em pé</option>
          <option value="walk" ${obj.poseName === 'walk' ? 'selected' : ''}>🚶 Andando</option>
          <option value="run" ${obj.poseName === 'run' ? 'selected' : ''}>🏃 Correndo</option>
          <option value="sit" ${obj.poseName === 'sit' ? 'selected' : ''}>🪑 Sentado</option>
          <option value="action" ${obj.poseName === 'action' ? 'selected' : ''}>🥊 Ação</option>
        </select>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}
        ${jv ? `<label title="Rotação Z/Y da junta selecionada">Junta Y: <input type="range" min="-150" max="150" value="${jv[1] || 0}" style="width:44px" oninput="edG3dSetJointY(this.value)"></label>` : '<span style="color:var(--muted)">Arraste juntas azuis</span>'}`;
    } else if (obj.type === 'hand') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${buildModelSelect('hand', obj.modelId)}
        <select style="width:auto" onchange="edG3dSetObjStr('side',this.value)">
          <option value="right" ${obj.side !== 'left' ? 'selected' : ''}>🤚 Direita</option>
          <option value="left" ${obj.side === 'left' ? 'selected' : ''}>✋ Esquerda</option>
        </select>
        <select style="width:auto" onchange="edG3dSetHandPose(this.value)">
          <option value="open" ${obj.poseName === 'open' ? 'selected' : ''}>🖐 Aberta</option>
          <option value="fist" ${obj.poseName === 'fist' ? 'selected' : ''}>✊ Punho</option>
          <option value="point" ${obj.poseName === 'point' ? 'selected' : ''}>☝ Apontar</option>
          <option value="peace" ${obj.poseName === 'peace' ? 'selected' : ''}>✌ Paz</option>
          <option value="grab" ${obj.poseName === 'grab' ? 'selected' : ''}>🤏 Segurar</option>
        </select>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}`;
    } else if (obj.type === 'bust') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${buildModelSelect('bust', obj.modelId)}
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}
        <span style="color:var(--muted)">Arraste cabeça/ombros</span>`;
    } else if (obj.type === 'mesh') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}`;
    }
  }

  window.edAddGuide3D = function (kind) {
    if (!window.EdGuide3D) return;
    pushUndo();
    if (!curLayer()?.isGuide3D && state.activeLayer > 0) state.lastNormalLayer = state.activeLayer;
    let idx = state.layers.findIndex(x => x.isGuide3D);
    if (idx < 0) {
      const g = createLayer('💡🦴 Guia 3D', state.w, state.h);
      g.isRef = true;
      g.isGuide3D = true;
      g.opacity = 0.85;
      g.guide3d = window.EdGuide3D.createDefaultScene();
      state.layers.unshift(g);
      if (state.lastNormalLayer != null) state.lastNormalLayer += 1;
      idx = 0;
    }
    const gl = state.layers[idx];
    const count = (gl.guide3d.objects || []).filter(o => o.type === kind).length + 1;
    let obj = null;
    if (kind === 'cube') obj = window.EdGuide3D.makeCubeObj(count);
    else if (kind === 'sphere') obj = window.EdGuide3D.makeSphereObj(count);
    else if (kind === 'cylinder') obj = window.EdGuide3D.makeCylinderObj(count);
    else if (kind === 'pyramid') obj = window.EdGuide3D.makePyramidObj(count);
    else if (kind === 'trapezoid') obj = window.EdGuide3D.makeTrapezoidObj(count);
    else if (kind === 'mannequin') obj = window.EdGuide3D.makeMannequinObj(count);
    else if (kind === 'hand') obj = window.EdGuide3D.makeHandObj(count);
    else if (kind === 'bust') obj = window.EdGuide3D.makeBustObj(count);
    if (obj) {
      gl.guide3d.objects.push(obj);
      gl.guide3d.selectedObjId = obj.id;
      gl.guide3d.editFocus = 'object';
    }
    state.activeLayer = idx;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('💡 Camada Guia 3D selecionada (nunca exportada). Clique em "✕ Fechar (Desenhar)" para voltar à última camada.');
  };

  window.edOpenGuide3DModels = function () {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.openPicker) {
      edAddGuide3D('mannequin');
      return;
    }
    window.EdGuide3DModels.openPicker(null, null, (id, itemMeta) => {
      const m = itemMeta || window.EdGuide3DModels.get(id);
      if (m && m.meshData && window.EdGuide3D.makeCustomMeshObj) {
        if (!curLayer()?.isGuide3D && state.activeLayer > 0) state.lastNormalLayer = state.activeLayer;
        let idx = state.layers.findIndex(x => x.isGuide3D);
        if (idx < 0) { edAddGuide3D('cube'); idx = state.layers.findIndex(x => x.isGuide3D); state.layers[idx].guide3d.objects = []; }
        const gl = state.layers[idx];
        const obj = window.EdGuide3D.makeCustomMeshObj(m.name || 'Modelo 3D', m.meshData);
        gl.guide3d.objects.push(obj);
        gl.guide3d.selectedObjId = obj.id;
        gl.guide3d.editFocus = 'object';
        state.activeLayer = idx;
        renderLayersList();
        renderAll();
        return;
      }
      const t = (m && m.type) || 'mannequin';
      edAddGuide3D(t);
      const gl = getGuide3DLayer();
      if (gl && gl.guide3d && gl.guide3d.objects && gl.guide3d.objects.length) {
        const last = gl.guide3d.objects[gl.guide3d.objects.length - 1];
        last.modelId = id;
        if (m && m.name) last.name = m.name;
        renderAll();
      }
    });
  };

  window.edToggleG3dSection = function () {
    const body = $('ed-g3d-sec-body');
    const btn = $('ed-g3d-sec-btn');
    if (!body) return;
    const hide = body.style.display !== 'none';
    body.style.display = hide ? 'none' : '';
    if (btn) btn.textContent = hide ? '▸' : '▾';
  };

  window.edG3dImportMesh = function (input) {
    const file = input.files && input.files[0];
    if (!file || !window.EdGuide3D || !window.EdGuide3D.parseMeshFile) return;
    window.EdGuide3D.parseMeshFile(file, (err, meshData) => {
      if (err || !meshData) { alert('Erro ao importar modelo 3D: ' + (err ? err.message : 'formato inválido')); return; }
      pushUndo();
      if (!curLayer()?.isGuide3D && state.activeLayer > 0) state.lastNormalLayer = state.activeLayer;
      let idx = state.layers.findIndex(x => x.isGuide3D);
      if (idx < 0) {
        const g = createLayer('💡🦴 Guia 3D', state.w, state.h);
        g.isRef = true;
        g.isGuide3D = true;
        g.exportable = false;
        g.opacity = 0.85;
        g.guide3d = window.EdGuide3D.createDefaultScene();
        g.guide3d.objects = [];
        state.layers.unshift(g);
        if (state.lastNormalLayer != null) state.lastNormalLayer += 1;
        idx = 0;
      }
      const gl = state.layers[idx];
      const obj = window.EdGuide3D.makeCustomMeshObj(file.name.replace(/\.(obj|stl|bt3d|json)$/i, ''), meshData);
      gl.guide3d.objects.push(obj);
      gl.guide3d.selectedObjId = obj.id;
      gl.guide3d.editFocus = 'object';
      state.activeLayer = idx;
      renderLayersList();
      renderAll();
      if (window.setStatus) setStatus(`📥 Modelo "${file.name}" importado na Guia 3D (apenas referência por padrão; marque "Exportar na cena" se desejar exportar).`);
    });
    input.value = '';
  };

  window.edG3dToggleExportable = function (val) {
    const l = getGuide3DLayer();
    if (!l) return;
    l.exportable = !!val;
    l.isRef = !l.exportable;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(l.exportable ? '✅ Guia 3D marcada como Exportável (sairá na imagem final).' : '💡 Guia 3D voltou para modo Referência (não será exportada).');
  };

  window.edG3dBakeToLayer = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    pushUndo();
    const nl = createLayer('🎨 3D na Cena', state.w, state.h);
    window.EdGuide3D.render(nl.ctx, l.guide3d, state.w, state.h, { hideHandles: true });
    state.layers.splice(state.activeLayer + 1, 0, nl);
    state.activeLayer = state.activeLayer + 1;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('🖼️ Modelo 3D convertido em camada de desenho editável na cena!');
  };

  window.edCloseGuide3D = function () {
    let target = state.lastNormalLayer;
    if (target == null || !state.layers[target] || state.layers[target].isGuide3D) {
      target = state.layers.findIndex(x => !x.isGuide3D);
    }
    if (target >= 0) {
      state.activeLayer = target;
      renderLayersList();
      renderAll();
    }
  };
  window.edG3dSetFocus = function (focus) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.editFocus = focus || 'object';
    syncGuide3DBar();
  };
  window.edG3dToggleSketch = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.sketchMode = !l.guide3d.sketchMode;
    syncGuide3DBar();
    if (window.setStatus) {
      setStatus(l.guide3d.sketchMode ? 'Modo Rascunhar no 3D ativo: use Lápis/Pincel/Borracha, Cor e Tamanho para desenhar direto no modelo!' : 'Modo Rascunhar no 3D desativado.');
    }
  };
  window.edG3dClearSketch = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (obj) obj.strokes = [];
    renderAll();
  };
  window.edG3dSelectLight = function (id) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.selectedLightId = id;
    renderAll();
  };
  window.edG3dAddLight = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const lights = window.EdGuide3D.ensureLights(l.guide3d);
    const nl = window.EdGuide3D.makeLightObj(lights.length + 1);
    lights.push(nl);
    l.guide3d.selectedLightId = nl.id;
    l.guide3d.editFocus = 'light';
    renderAll();
  };
  window.edG3dRemoveLight = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const lights = window.EdGuide3D.ensureLights(l.guide3d);
    if (lights.length <= 1) return;
    l.guide3d.lights = lights.filter(x => x.id !== l.guide3d.selectedLightId);
    l.guide3d.selectedLightId = l.guide3d.lights[0].id;
    renderAll();
  };
  window.edG3dSetAmbient = function (v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.ambient = Number(v) || 0.24;
    renderAll();
  };

  window.edG3dSelectObj = function (id) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.selectedObjId = id;
    l.guide3d.selectedJoint = null;
    renderAll();
  };
  window.edG3dRemoveObj = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.objects = (l.guide3d.objects || []).filter(o => o.id !== l.guide3d.selectedObjId);
    l.guide3d.selectedObjId = (l.guide3d.objects[0] && l.guide3d.objects[0].id) || null;
    renderAll();
  };
  window.edG3dSetCam = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    l.guide3d.camera = window.EdGuide3D.setCameraValue(l.guide3d.camera, k, v);
    renderAll();
  };
  window.edG3dCamPreset = function (p) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const c = l.guide3d.camera;
    if (p === '34') { c.yaw = 32; c.pitch = 20; c.fov = 45; }
    else if (p === 'front') { c.yaw = 0; c.pitch = 6; c.fov = 38; }
    else if (p === 'top') { c.yaw = 0; c.pitch = 80; c.fov = 35; }
    else if (p === 'low') { c.yaw = 26; c.pitch = -14; c.fov = 62; }
    renderAll();
  };
  window.edG3dSetLight = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const lights = window.EdGuide3D.ensureLights(l.guide3d);
    const cur = lights.find(x => x.id === l.guide3d.selectedLightId) || lights[0];
    if (!cur) return;
    cur[k] = k === 'castShadow' ? !!v : (k === 'color' ? String(v || '#ffffff') : (Number(v) || 0));
    renderAll();
  };
  window.edG3dSetObjProp = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (!obj) return;
    obj[k] = Number(v) || 0;
    renderAll();
  };
  window.edG3dSetObjStr = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (obj) { obj[k] = String(v || ''); renderAll(); updateGuide3DUi(); }
  };
  window.edG3dOpenPicker = function (type) {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.openPicker) return;
    const l = getGuide3DLayer();
    const obj = l && l.guide3d && (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    window.EdGuide3DModels.openPicker(type, obj && obj.modelId, id => {
      edG3dSetObjStr('modelId', id);
    });
  };
  window.edG3dConfigModelsDir = async function () {
    if (!window.EdGuide3DModels) return;
    try {
      const cfg = await window.EdGuide3DModels.getConfig();
      const cur = (cfg && cfg.models_dir) || '';
      const val = prompt('Pasta externa de modelos 3D (.js / .json):\n(Deixe vazio para usar o padrão)', cur);
      if (val === null) return;
      const res = await window.EdGuide3DModels.setCustomDir(val.trim());
      if (res && res.ok) {
        updateGuide3DUi();
        renderAll();
      } else {
        alert((res && res.message) || 'Erro ao configurar pasta.');
      }
    } catch (e) {
      alert('Falha ao consultar configurações de modelos 3D.');
    }
  };
  if (window.EdGuide3DModels) {
    window.EdGuide3DModels.onChange(() => {
      if (getGuide3DLayer()) { updateGuide3DUi(); renderAll(); }
    });
  }
  window.edG3dSetHandPose = function (name) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    const pr = window.EdGuide3D.HAND_PRESETS && window.EdGuide3D.HAND_PRESETS[name];
    if (obj && obj.type === 'hand' && pr) { obj.poseName = name; obj.pose = window.EdGuide3D.clonePose(pr); renderAll(); }
  };
  window.edG3dSetPose = function (name) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (!obj || obj.type !== 'mannequin') return;
    const preset = window.EdGuide3D.POSE_PRESETS[name];
    if (!preset) return;
    obj.poseName = name;
    obj.pose = window.EdGuide3D.clonePose(preset);
    renderAll();
  };
  window.edG3dSetJointY = function (v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !l.guide3d.selectedJoint) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedJoint.objId);
    const pk = l.guide3d.selectedJoint.poseKey;
    if (obj && obj.pose && obj.pose[pk]) {
      obj.pose[pk][1] = Number(v) || 0;
      renderAll();
    }
  };

  window.edFitView = function () {
    const vp = $('ed-viewport');
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    // Em spread, o fit é do conjunto (duas páginas + vão); em página única, da página.
    const content = spreadContentSize();
    const fit = computeFit(rect.width, rect.height, content.w, content.h);
    if (!fit) return; // palco ainda sem tamanho real (aba escondida/colapsado): não inventa fit
    state.zoom = fit.zoom;
    state.panX = fit.panX;
    state.panY = fit.panY;
    state.viewRot = 0; // enquadrar também endireita a vista girada no toque
    state.lastFit = { zoom: fit.zoom, panX: fit.panX, panY: fit.panY, w: content.w, h: content.h };
    syncOptButtons();
    renderAll();
  };

  // A área de desenho mudou de tamanho (girar o celular, abrir/fechar gaveta, redimensionar janela):
  // se a visão ainda é a do "Ajustar", reajusta; se o usuário deu zoom/arrastou, mantém o mesmo centro.
  let edVpSize = null;
  function onViewportResize() {
    const vp = $('ed-viewport');
    if (!vp) return;
    const r = vp.getBoundingClientRect();
    if (!r.width || !r.height) return; // aba escondida: espera aparecer
    const prev = edVpSize;
    edVpSize = { w: r.width, h: r.height };
    if (!prev || (Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1)) return;
    const f = state.lastFit;
    const content = spreadContentSize();
    if (!prev.w || !prev.h || (f && f.zoom === state.zoom && f.panX === state.panX && f.panY === state.panY && f.w === content.w && f.h === content.h)) {
      window.edFitView();
      return;
    }
    state.panX = Math.round(state.panX + (r.width - prev.w) / 2);
    state.panY = Math.round(state.panY + (r.height - prev.h) / 2);
    renderAll();
  }

  window.edZoomBy = function (factor, anchorX, anchorY) {
    const vp = $('ed-viewport');
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const cx = anchorX != null ? anchorX : rect.width / 2;
    const cy = anchorY != null ? anchorY : rect.height / 2;
    const wx = (cx - state.panX) / state.zoom;
    const wy = (cy - state.panY) / state.zoom;
    state.zoom = Math.max(0.15, Math.min(40, state.zoom * factor));
    state.panX = Math.round(cx - wx * state.zoom);
    state.panY = Math.round(cy - wy * state.zoom);
    syncOptButtons();
    renderAll();
  };

  // ---------------- Camadas & Pastas ----------------
  function findGroup(gid) {
    return gid ? state.layers.find(x => x.id === gid && x.isGroup) : null;
  }

  function resolveLayerProps(l) {
    const grp = findGroup(l.groupId);
    const linkedPanel = (!l.panelPoly && l.linked) ? state.layers.find(x => x.linked && x.panelPoly) : null;
    const panelSrc = l.panelPoly ? l : (grp && grp.panelPoly ? grp : linkedPanel);
    return {
      visible: !!l.visible && (grp ? !!grp.visible : true),
      opacity: grp ? (l.opacity * grp.opacity) : l.opacity,
      isRef: !!l.isRef || (grp ? !!grp.isRef : false),
      panelPoly: panelSrc ? panelSrc.panelPoly : null,
      panelOverflow: panelSrc ? !!panelSrc.panelOverflow : false,
      panelHiddenFrame: panelSrc ? !!panelSrc.panelHiddenFrame : false,
    };
  }

  window.edAddGroup = function () {
    pushUndo();
    const g = createLayer(`Pasta ${state.layers.filter(x => x.isGroup).length + 1}`, state.w, state.h);
    g.isGroup = true;
    g.collapsed = false;
    state.layers.push(g);
    state.activeLayer = state.layers.length - 1;
    renderLayersList();
    renderAll();
  };

  window.edAddSubLayer = function (idx) {
    const target = state.layers[idx];
    if (!target) return;
    pushUndo();
    if (target.isGroup) {
      const sub = createLayer(`Subcamada`, state.w, state.h);
      sub.groupId = target.id;
      target.collapsed = false;
      state.layers.splice(idx, 0, sub);
      state.activeLayer = idx;
    } else {
      // Promove camada/quadrinho para pasta mantendo moldura no grupo
      const grp = createLayer(target.name, state.w, state.h);
      grp.isGroup = true;
      grp.collapsed = false;
      if (target.panelPoly) {
        grp.panelPoly = target.panelPoly;
        grp.panelOverflow = !!target.panelOverflow;
        grp.panelHiddenFrame = !!target.panelHiddenFrame;
        delete target.panelPoly;
      }
      target.name = target.name + ' (Base)';
      target.groupId = grp.id;
      const sub = createLayer('Camada extra', state.w, state.h);
      sub.groupId = grp.id;
      state.layers.splice(idx + 1, 0, sub, grp);
      state.activeLayer = idx + 1;
    }
    renderLayersList();
    renderAll();
  };

  window.edToggleNest = function (idx) {
    const l = state.layers[idx];
    if (!l || l.isGroup) return;
    pushUndo();
    if (l.groupId) {
      l.groupId = '';
    } else {
      for (let j = idx + 1; j < state.layers.length; j++) {
        if (state.layers[j].isGroup) { l.groupId = state.layers[j].id; break; }
      }
    }
    renderLayersList();
    renderAll();
  };

  function renderLayersList() {
    const list = $('ed-layers-list');
    if (!list) return;
    const _fk = window.btA11yCaptureFocus ? btA11yCaptureFocus(list) : null;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Camadas. Setas selecionam a camada. Menu de contexto: Shift+F10.');
    list.innerHTML = '';
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const l = state.layers[i];
      const grp = findGroup(l.groupId);
      if (grp && grp.collapsed) continue;

      const row = document.createElement('div');
      row.className = 'ed-layer-row' + (i === state.activeLayer ? ' active' : '');
      if (grp) row.style.cssText = 'margin-left:14px;border-left:2px solid #ffc107;padding-left:4px';
      row.onclick = () => {
        if (!l.isGuide3D) state.lastNormalLayer = i;
        state.activeLayer = i;
        renderLayersList();
        renderAll();
      };
      row.oncontextmenu = e => showLayerContextMenu(e, i);

      if (l.isGroup) {
        const colBtn = document.createElement('button');
        colBtn.className = 'ed-layer-btn';
        colBtn.textContent = l.collapsed ? '▸' : '▾';
        colBtn.title = 'Expandir/recolher pasta'; colBtn.setAttribute('aria-label', (l.collapsed ? 'Expandir' : 'Recolher') + ' pasta ' + l.name); colBtn.setAttribute('aria-expanded', String(!l.collapsed)); colBtn.dataset.a11yFocusKey = 'layer-col-' + (l.id || i);
        colBtn.onclick = e => { e.stopPropagation(); l.collapsed = !l.collapsed; renderLayersList(); };
        row.appendChild(colBtn);
      }

      const eye = document.createElement('button');
      eye.className = 'ed-layer-btn';
      eye.textContent = l.visible ? '👁' : '🚫';
      eye.title = 'Mostrar/ocultar camada'; eye.setAttribute('aria-label', (l.visible ? 'Ocultar' : 'Mostrar') + ' camada ' + l.name); eye.setAttribute('aria-pressed', String(!!l.visible)); eye.dataset.a11yFocusKey = 'layer-eye-' + (l.id || i);
      eye.onclick = e => { e.stopPropagation(); l.visible = !l.visible; state._thumbDirty = true; renderLayersList(); renderAll(); };

      const name = document.createElement('span');
      name.className = 'ed-layer-name';
      name.dataset.a11yFocusKey = 'layer-main-' + (l.id || i);
      name.setAttribute('role', 'option');
      name.setAttribute('aria-selected', String(i === state.activeLayer));
      name.setAttribute('aria-label', 'Camada ' + l.name + (l.isGroup ? ', pasta' : '') + (l.visible ? ', visível' : ', oculta') + ', opacidade ' + Math.round(l.opacity * 100) + '%');
      name.tabIndex = i === state.activeLayer ? 0 : -1;
      name.onkeydown = e => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          const r = name.getBoundingClientRect();
          showLayerContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom }, i);
          return;
        }
        const visibleIdx = [];
        for (let j = state.layers.length - 1; j >= 0; j--) {
          const g = findGroup(state.layers[j].groupId);
          if (!g || !g.collapsed) visibleIdx.push(j);
        }
        const pos = visibleIdx.indexOf(i);
        const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, pos, visibleIdx.length, true) : -1;
        if (nxt >= 0 && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) {
          e.preventDefault();
          const ti = visibleIdx[nxt], tl = state.layers[ti];
          if (!tl.isGuide3D) state.lastNormalLayer = ti;
          state.activeLayer = ti;
          if (window.btA11yPendFocus) btA11yPendFocus(list, 'layer-main-' + (tl.id || ti));
          renderLayersList(); renderAll();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); row.onclick();
        }
      };
      name.textContent = (l.isRef ? '📌 ' : '') + (l.isGroup ? '📁 ' : '') + (l.textData ? (l.textData.kind === 'wordart' ? '💥 ' : '🅣 ') : '') + l.name;
      if (l.textData) name.title = 'Camada de texto editável — duplo clique para editar o texto';
      else if (l.psdText && l.psdText.text) name.title = 'Texto PSD guardado (raster preservado): ' + String(l.psdText.text).slice(0, 120);
      if (l.isRef) row.style.borderStyle = 'dashed';
      name.ondblclick = e => {
        e.stopPropagation();
        if (l.textData) { state.activeLayer = i; window.edEditTextLayer(); return; }
        const nn = prompt('Nome da camada:', l.name);
        if (nn && nn.trim()) { l.name = nn.trim(); renderLayersList(); }
      };

      const opBadge = document.createElement('span');
      opBadge.className = 'ed-layer-op';
      opBadge.dataset.layerIdx = String(i);
      opBadge.textContent = Math.round(l.opacity * 100) + '%';

      // Arrastar e soltar para reorganizar (substitui as setinhas ↑ ↓ da linha).
      // Mouse: arraste a linha inteira. Toque: use a alça ⠿ (o resto da lista continua rolando).
      row.dataset.idx = String(i);
      const handle = document.createElement('span');
      handle.className = 'ed-layer-drag';
      handle.textContent = '⠿';
      handle.title = 'Arraste para reorganizar a camada';
      row.prepend(handle);
      row.addEventListener('pointerdown', e => startLayerDrag(e, i, row));

      if (l.linked) { const lk = document.createElement('span'); lk.className = 'ed-layer-flag'; lk.textContent = '🔗'; lk.title = 'Camada vinculada'; row.append(eye, name, lk, opBadge); }
      else row.append(eye, name, opBadge);
      list.appendChild(row);
      if (l.panelPoly) {
        const sub = document.createElement('div');
        sub.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:3px 6px 5px;margin:-2px 0 4px;background:rgba(255,255,255,0.03);border:1px solid var(--border);border-top:none;border-radius:0 0 5px 5px;font-size:10.5px';
        const mkChk = (lbl, checked, title, fn) => {
          const lb = document.createElement('label');
          lb.style.cssText = 'display:inline-flex;align-items:center;gap:3px;cursor:pointer';
          lb.title = title;
          const inp = document.createElement('input');
          inp.type = 'checkbox';
          inp.checked = !!checked;
          inp.onchange = () => { fn(inp.checked); state._thumbDirty = true; renderAll(); };
          lb.append(inp, document.createTextNode(lbl));
          return lb;
        };
        const ovChk = mkChk('Vazar', l.panelOverflow, 'Permite a imagem vazar e ser exibida sobre as outras camadas', v => { l.panelOverflow = v; });
        const hidChk = mkChk('Ocultar moldura', l.panelHiddenFrame, 'Mantém a área da moldura sem desenhar a borda na tela', v => { l.panelHiddenFrame = v; });
        const bGal = document.createElement('button');
        bGal.className = 'mini-btn';
        bGal.style.cssText = 'font-size:10px;padding:1px 5px';
        bGal.textContent = '🖼 Galeria';
        bGal.onclick = e => { e.stopPropagation(); edOpenPanelGallery(i); };
        const bAi = document.createElement('button');
        bAi.className = 'mini-btn';
        bAi.style.cssText = 'font-size:10px;padding:1px 5px';
        bAi.textContent = '✨ IA';
        bAi.onclick = e => { e.stopPropagation(); edOpenPanelAi(i); };
        sub.append(ovChk, hidChk, bGal, bAi);
        list.appendChild(sub);
      }
    }
    if (!list.querySelector('.ed-layer-name[tabindex="0"]')) {
      const first = list.querySelector('.ed-layer-name');
      if (first) first.tabIndex = 0;
    }
    if (window.btA11yRestoreFocus) btA11yRestoreFocus(list, _fk, '.ed-layer-name[aria-selected="true"]');
    renderLayerActions();
    renderPagesStrip();
    const cur = curLayer();
    if (cur) {
      const pct = Math.round(cur.opacity * 100);
      $('ed-op').value = pct;
      $('ed-op-lbl').textContent = pct + '%';
      if ($('ed-blend')) $('ed-blend').value = cur.blend || 'source-over';
    }
  }

  // Ações da camada selecionada: ficam na barra do painel (junto de + 📁+ ⎘ ⤓), não em cada linha,
  // para a linha mostrar o nome inteiro.
  function renderLayerActions() {
    const bar = $('ed-layer-actions');
    if (!bar) return;
    bar.innerHTML = '';
    const i = state.activeLayer, l = state.layers[i];
    if (!l) return;
    const mk = (txt, title, fn, on) => {
      const b = document.createElement('button');
      b.className = 'mini-btn' + (on ? ' ed-act-on' : '');
      b.textContent = txt;
      b.title = title;
      b.onclick = e => { e.stopPropagation(); fn(); };
      bar.appendChild(b);
      return b;
    };
    if (l.textData) {
      mk('✏ Texto', 'Editar o texto desta camada (continua editável)', () => window.edEditTextLayer());
      mk('🖼 Em imagem', 'Converter texto em imagem (o texto deixa de ser editável; Ctrl+Z desfaz)', () => window.edRasterizeTextLayer());
    } else if (l.psdText && l.psdText.suggestedTextData) {
      mk('🅣 Recuperar texto', 'Converter o texto PSD guardado em camada editável (a aparência pode mudar; Ctrl+Z desfaz)', () => window.edRecoverPsdText());
    }
    if (l.kind === 'bleed-marks') {
      mk('📌', 'Marcações de impressão (régua, corte, caixa de desenho e numeração) — clique para ligar/desligar', () => {
        const m = curPageMeta();
        if (!m) return;
        m.marks.enabled = !m.marks.enabled;
        if (!m.marks.enabled && !(m.bleed && m.bleed.enabled)) { syncMarksLayer(); }
        else { const ml = getMarksLayer(); if (ml) ml.visible = m.marks.enabled; }
        syncPaperControls();
        renderLayersList();
        renderAll();
        if (window.setStatus) setStatus(m.marks.enabled ? '📐 Marcações ligadas (régua, corte, caixa de desenho e numeração).' : '📐 Marcações desligadas.');
      }, !!(curPageMeta() && curPageMeta().marks && curPageMeta().marks.enabled));
      return;
    }
    mk('📌', l.isRef ? 'Camada de Referência/Guia (NUNCA é exportada) — clique para tornar exportável' : 'Marcar como Referência/Guia (visível só no editor, nunca exportada)', () => {
      pushUndo();
      l.isRef = !l.isRef;
      renderLayersList();
      renderAll();
      if (window.setStatus) setStatus(l.isRef ? `📌 "${l.name}" marcada como Referência (não será exportada).` : `"${l.name}" voltou a ser camada normal (exportável).`);
    }, l.isRef);
    mk('+Sub', 'Adicionar subcamada aninhada', () => window.edAddSubLayer(i));
    if (!l.isGroup) {
      mk('🔗', l.linked ? 'Camada vinculada (compartilha crop de quadrinho e mescla junta) — clique para desvincular' : 'Vincular camada (🔗)', () => { l.linked = !l.linked; renderLayersList(); renderAll(); }, l.linked);
      mk(l.groupId ? '↖' : '↳', l.groupId ? 'Desaninhar da pasta' : 'Aninhar na pasta acima', () => window.edToggleNest(i));
    }
    mk('↑', 'Subir camada (ou arraste a camada na lista)', () => moveLayer(i, 1));
    mk('↓', 'Descer camada (ou arraste a camada na lista)', () => moveLayer(i, -1));
    mk('✕', 'Excluir camada', () => deleteLayer(i)).classList.add('ed-act-del');
  }


  // ---- Menu de contexto das camadas (botão direito / Shift+F10) ----
  // Só opções aplicáveis ao tipo/estado da camada; ordem fundo->topo
  // (índice maior = mais à frente). Grupo move como bloco (filhas +
  // cabeçalho). Funções puras testadas no node: layerContextMenuItems,
  // layerMovePlan, applyLayerProperties.
  function layerKindOf(l) {
    if (!l) return 'none';
    if (l.kind === 'bleed-marks') return 'marks';
    if (l.isGroup) return 'group';
    if (l.isGuide3D) return 'guide3d';
    if (l.textData) return 'text';
    if (l.isRef) return 'ref';
    return 'raster';
  }
  // Plano de movimento de uma unidade (índices) dentro de n camadas.
  // delta: +1/+2 subir, -1/-2 descer, 'front'/'back'. Devolve
  // {order:[índices na nova ordem], active:novo índice do 1º da unidade}
  // ou null se já está no limite.
  function layerMovePlan(n, unit, delta) {
    const u = [...unit].sort((a, b) => a - b);
    if (!u.length || n <= 1) return null;
    const rest = [];
    for (let i = 0; i < n; i++) if (!u.includes(i)) rest.push(i);
    let insertAt;
    if (delta === 'front') insertAt = rest.length;
    else if (delta === 'back') insertAt = 0;
    else {
      const lo = u[0], hi = u[u.length - 1];
      // posição no array "rest" correspondente a mover a unidade
      const restBefore = rest.filter(i => i < lo).length;
      if (delta > 0) insertAt = Math.min(rest.length, restBefore + (hi - lo + 1 - u.length) + delta);
      else insertAt = Math.max(0, restBefore + delta);
    }
    const order = [...rest.slice(0, insertAt), ...u, ...rest.slice(insertAt)];
    if (order.every((v, i) => v === i)) return null;
    return { order, active: order.indexOf(u[u.length - 1]) };
  }
  function layerUnitIndices(idx) {
    const l = state.layers[idx];
    if (!l) return [];
    if (!l.isGroup) return [idx];
    const unit = [idx];
    state.layers.forEach((x, j) => { if (x.groupId === l.id && j !== idx) unit.push(j); });
    return unit.sort((a, b) => a - b);
  }
  // Aplica propriedades validadas; devolve true se algo mudou.
  function applyLayerProperties(l, props) {
    if (!l || !props) return false;
    let changed = false;
    const set = (k, v) => { if (l[k] !== v) { l[k] = v; changed = true; } };
    if (typeof props.name === 'string' && props.name.trim()) set('name', props.name.trim());
    if (typeof props.visible === 'boolean') set('visible', props.visible);
    if (props.opacity != null && Number.isFinite(Number(props.opacity))) {
      set('opacity', Math.max(0, Math.min(1, Number(props.opacity))));
    }
    if (typeof props.blend === 'string' && props.blend) set('blend', props.blend);
    if (typeof props.linked === 'boolean' && !l.isGroup) set('linked', props.linked);
    if (typeof props.isRef === 'boolean' && l.kind !== 'bleed-marks') set('isRef', props.isRef);
    if (typeof props.exportable === 'boolean' && l.isGuide3D) set('exportable', props.exportable);
    if (typeof props.collapsed === 'boolean' && l.isGroup) set('collapsed', props.collapsed);
    if ('groupId' in props && !l.isGroup) set('groupId', props.groupId || '');
    return changed;
  }
  // ctx: {idx,count,kind,visible,hasPsdText,groupId,hasGroupAbove,
  //       linked,isRef,collapsed,canMergeDown,mergeDownHint,
  //       visibleCount,linkedCount,childCount}
  function layerContextMenuItems(ctx) {
    const c = ctx || {};
    const item = (id, icon, label, disabled, hint) => ({ id, icon, label, disabled: !!disabled, hint: hint || '' });
    const n = c.count || 1, i = c.idx || 0;
    const atTop = i >= n - 1, atBottom = i <= 0;
    const order = [
      item('up1', '↑', 'Subir uma', atTop, atTop ? 'Já é a camada da frente.' : ''),
      item('up2', '⇈', 'Subir duas', atTop, atTop ? 'Já é a camada da frente.' : ''),
      item('front', '⤒', 'Trazer para frente', atTop, atTop ? 'Já é a camada da frente.' : ''),
      item('down1', '↓', 'Descer uma', atBottom, atBottom ? 'Já é a camada do fundo.' : ''),
      item('down2', '⇊', 'Descer duas', atBottom, atBottom ? 'Já é a camada do fundo.' : ''),
      item('back', '⤓', 'Enviar para trás', atBottom, atBottom ? 'Já é a camada do fundo.' : ''),
    ];
    if (c.kind === 'marks') {
      return [
        item('toggle-visible', c.visible ? '🚫' : '👁', c.visible ? 'Ocultar marcações' : 'Mostrar marcações'),
        item('properties', '⚙', 'Propriedades…', true, 'Camada paramétrica: ajuste em Papel & DPI / Marcações.'),
        { sep: true },
        item('delete', '🗑', 'Excluir', true, 'Paramétrica: desligue nas Marcações da barra da tela.'),
      ];
    }
    const items = [];
    if (c.kind === 'text') {
      items.push(item('edit-text', '🅣', 'Editar texto'));
      items.push(item('rasterize-text', '🖼', 'Converter texto em imagem'));
    } else if (c.hasPsdText) {
      items.push(item('recover-text', '🅣', 'Recuperar texto (PSD)'));
    }
    if (c.kind === 'group') {
      items.push(item('toggle-collapse', c.collapsed ? '▸' : '▾', c.collapsed ? 'Expandir pasta' : 'Recolher pasta'));
      items.push(item('add-sub', '+', 'Nova subcamada na pasta'));
    }
    items.push(item('properties', '⚙', 'Propriedades…'));
    items.push(item('rename', '✏️', 'Renomear…'));
    items.push(item('toggle-visible', c.visible ? '🚫' : '👁', c.visible ? 'Ocultar camada' : 'Mostrar camada'));
    items.push({ sep: true }, ...order, { sep: true });
    items.push(item('duplicate', '⧉', c.kind === 'group' ? 'Duplicar pasta (com filhas)' : 'Duplicar camada'));
    if (c.kind !== 'group') {
      items.push(item('merge-down', '⤓', 'Mesclar com a de baixo', !c.canMergeDown, c.mergeDownHint || ''));
      items.push(item('merge-visible', '👁', 'Mesclar visíveis', (c.visibleCount || 0) < 2,
        (c.visibleCount || 0) < 2 ? 'Precisa de 2+ camadas visíveis.' : ''));
      items.push(item('merge-linked', '🔗', 'Mesclar vinculadas', (c.linkedCount || 0) < 2,
        (c.linkedCount || 0) < 2 ? 'Precisa de 2+ camadas vinculadas.' : ''));
      items.push({ sep: true });
      items.push(item('new-group', '📁', 'Nova pasta a partir desta camada'));
      items.push(item('toggle-nest', c.groupId ? '↖' : '↳', c.groupId ? 'Desaninhar da pasta' : 'Aninhar na pasta acima',
        !c.groupId && !c.hasGroupAbove, !c.groupId && !c.hasGroupAbove ? 'Não há pasta acima.' : ''));
      items.push(item('toggle-linked', '🔗', c.linked ? 'Desvincular camada' : 'Vincular camada'));
      items.push(item('toggle-ref', '📌', c.isRef ? 'Tornar exportável' : 'Marcar como referência/guia'));
    }
    items.push({ sep: true });
    if (c.kind === 'group') {
      items.push(item('delete-group-keep', '🗑', 'Excluir pasta (manter filhas)', n <= 1, n <= 1 ? 'É preciso manter ao menos 1 camada.' : ''));
      items.push(item('delete-group-all', '🗑', 'Excluir pasta e filhas', n - (c.childCount || 0) - 1 < 1,
        n - (c.childCount || 0) - 1 < 1 ? 'É preciso manter ao menos 1 camada.' : ''));
    } else {
      items.push(item('delete', '🗑', 'Excluir camada', n <= 1, n <= 1 ? 'É preciso manter ao menos 1 camada.' : ''));
    }
    return items;
  }
  function layerMenuCtx(idx) {
    const l = state.layers[idx];
    const below = state.layers[idx - 1];
    let canMergeDown = !!below && !l.isGroup;
    let mergeDownHint = '';
    if (!below) mergeDownHint = 'Não há camada abaixo.';
    else if (below.isGroup) { canMergeDown = false; mergeDownHint = 'Abaixo é uma pasta.'; }
    else if (l.textData || below.textData) { canMergeDown = false; mergeDownHint = 'Texto editável: converta em imagem antes de mesclar.'; }
    else if (l.isRef || below.isRef || l.isGuide3D || below.isGuide3D || below.kind === 'bleed-marks') {
      canMergeDown = false; mergeDownHint = 'Referência/guia não mescla.';
    }
    return {
      idx, count: state.layers.length, kind: layerKindOf(l),
      visible: !!l.visible, hasPsdText: !!(l.psdText && l.psdText.suggestedTextData),
      groupId: l.groupId || '', linked: !!l.linked, isRef: !!l.isRef,
      collapsed: !!l.collapsed,
      hasGroupAbove: state.layers.slice(idx + 1).some(x => x.isGroup),
      canMergeDown, mergeDownHint,
      visibleCount: state.layers.filter(x => !x.isGroup && resolveLayerProps(x).visible && !resolveLayerProps(x).isRef).length,
      linkedCount: state.layers.filter(x => !x.isGroup && x.linked).length,
      childCount: l.isGroup ? state.layers.filter(x => x.groupId === l.id).length : 0,
    };
  }
  function moveLayerUnit(idx, delta) {
    const unit = layerUnitIndices(idx);
    const plan = layerMovePlan(state.layers.length, unit, delta);
    if (!plan) return false;
    pushUndo();
    const old = state.layers;
    state.layers = plan.order.map(j => old[j]);
    state.activeLayer = plan.active;
    if (!state.layers[state.activeLayer].isGuide3D) state.lastNormalLayer = state.activeLayer;
    state._thumbDirty = true;
    renderLayersList(); renderAll();
    return true;
  }
  function cloneLayerDeep(src, newName) {
    const copy = createLayer(newName || src.name, state.w, state.h);
    copy.visible = src.visible; copy.opacity = src.opacity;
    copy.blend = src.blend || 'source-over';
    if (src.isGroup) copy.isGroup = true;
    if (src.groupId) copy.groupId = src.groupId;
    if (src.collapsed) copy.collapsed = true;
    if (src.linked) copy.linked = true;
    if (src.isRef) copy.isRef = true;
    if (src.isGuide3D) copy.isGuide3D = true;
    if (src.exportable) copy.exportable = true;
    if (src.guide3d) copy.guide3d = JSON.parse(JSON.stringify(src.guide3d));
    if (src.panelPoly) { copy.panelPoly = src.panelPoly.map(p => [p[0], p[1]]); copy.panelOverflow = !!src.panelOverflow; copy.panelHiddenFrame = !!src.panelHiddenFrame; }
    if (src.textData) { copy.textData = JSON.parse(JSON.stringify(src.textData)); if (src.textBox) copy.textBox = { ...src.textBox }; }
    if (src.psdText) copy.psdText = JSON.parse(JSON.stringify(src.psdText));
    if (src.btmask) copy.btmask = JSON.parse(JSON.stringify(src.btmask));
    copy.ctx.drawImage(src.canvas, 0, 0);
    return copy;
  }
  function duplicateLayerAt(idx) {
    const src = state.layers[idx];
    if (!src || src.kind === 'bleed-marks') return;
    pushUndo();
    if (src.isGroup) {
      const unit = layerUnitIndices(idx);
      const grpCopy = cloneLayerDeep(src, src.name + ' cópia');
      const copies = unit.filter(j => j !== idx).map(j => {
        const c = cloneLayerDeep(state.layers[j]);
        c.groupId = grpCopy.id;
        return c;
      });
      state.layers.splice(idx + 1, 0, ...copies, grpCopy);
      state.activeLayer = idx + 1 + copies.length;
    } else {
      const copy = cloneLayerDeep(src, src.name + ' cópia');
      state.layers.splice(idx + 1, 0, copy);
      state.activeLayer = idx + 1;
    }
    state._thumbDirty = true;
    renderLayersList(); renderAll();
  }
  function closeLayerContextMenu(returnFocus) {
    const m = $('ed-layer-context-menu');
    if (m) m.remove();
    document.removeEventListener('pointerdown', _closeLayerCtxOutside, { capture: true });
    document.removeEventListener('keydown', _closeLayerCtxEsc);
    window.removeEventListener('resize', closeLayerContextMenu);
    if (returnFocus) {
      const el = document.querySelector('#ed-layers-list .ed-layer-name[aria-selected="true"]');
      if (el) el.focus();
    }
  }
  function _closeLayerCtxOutside(ev) {
    const m = $('ed-layer-context-menu');
    if (m && !m.contains(ev.target)) closeLayerContextMenu(false);
  }
  function _closeLayerCtxEsc(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); closeLayerContextMenu(true); }
  }
  function showLayerContextMenu(e, idx) {
    e.preventDefault();
    e.stopPropagation();
    const l = state.layers[idx];
    if (!l) return;
    closeLayerContextMenu(false);
    if (!l.isGuide3D) state.lastNormalLayer = idx;
    state.activeLayer = idx;
    renderLayersList(); renderAll();
    const items = layerContextMenuItems(layerMenuCtx(idx));
    const menu = document.createElement('div');
    menu.id = 'ed-layer-context-menu';
    menu.className = 'doc-ctx';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Opções da camada ' + l.name);
    items.forEach(it => {
      if (it.sep) {
        const s = document.createElement('div');
        s.className = 'ed-page-ctx-sep';
        menu.appendChild(s);
        return;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'doc-ctx-item';
      b.setAttribute('role', 'menuitem');
      b.disabled = !!it.disabled;
      if (it.disabled && it.hint) b.setAttribute('aria-disabled', 'true');
      b.innerHTML = '<span class="doc-ctx-ico">' + it.icon + '</span><span class="doc-ctx-lbl">' + escHtml(it.label) + '</span>' + (it.hint ? '<span class="doc-ctx-hint">' + escHtml(it.hint) + '</span>' : '');
      b.title = it.hint || it.label;
      b.onclick = () => { closeLayerContextMenu(false); runLayerContextAction(it.id, idx); };
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    const mw = menu.offsetWidth || 280, mh = menu.offsetHeight || 200;
    menu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - mw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - mh - 8)) + 'px';
    menu.addEventListener('keydown', ev => {
      const btns = [...menu.querySelectorAll('[role="menuitem"]:not([disabled])')];
      const cur = btns.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const nxt = ev.key === 'ArrowDown' ? (cur + 1) % btns.length : (cur - 1 + btns.length) % btns.length;
        if (btns[nxt]) btns[nxt].focus();
      } else if (ev.key === 'Home' && btns[0]) { ev.preventDefault(); btns[0].focus(); }
      else if (ev.key === 'End' && btns.length) { ev.preventDefault(); btns[btns.length - 1].focus(); }
    });
    const first = menu.querySelector('[role="menuitem"]:not([disabled])');
    if (first) first.focus();
    setTimeout(() => {
      document.addEventListener('pointerdown', _closeLayerCtxOutside, { capture: true });
      document.addEventListener('keydown', _closeLayerCtxEsc);
      window.addEventListener('resize', closeLayerContextMenu);
    }, 0);
  }
  function runLayerContextAction(id, idx) {
    const l = state.layers[idx];
    if (!l) return;
    state.activeLayer = idx;
    switch (id) {
      case 'edit-text': window.edEditTextLayer(); break;
      case 'recover-text': window.edRecoverPsdText(); break;
      case 'rasterize-text':
        if (confirm('Converter "' + l.name + '" em imagem? O texto deixa de ser editável (Ctrl+Z desfaz).')) window.edRasterizeTextLayer();
        break;
      case 'properties': openLayerPropertiesDialog(idx); break;
      case 'rename': {
        const nn = prompt('Nome da camada:', l.name);
        if (nn && nn.trim() && nn.trim() !== l.name) { pushUndo(); l.name = nn.trim(); renderLayersList(); }
        break;
      }
      case 'toggle-visible':
        if (l.kind === 'bleed-marks') {
          const m = curPageMeta();
          if (m) { m.marks.enabled = !m.marks.enabled; syncMarksLayer(); syncPaperControls(); }
        } else { pushUndo(); l.visible = !l.visible; }
        state._thumbDirty = true;
        renderLayersList(); renderAll();
        break;
      case 'toggle-collapse': l.collapsed = !l.collapsed; renderLayersList(); break;
      case 'add-sub': window.edAddSubLayer(idx); break;
      case 'up1': moveLayerUnit(idx, 1); break;
      case 'up2': moveLayerUnit(idx, 2); break;
      case 'front': moveLayerUnit(idx, 'front'); break;
      case 'down1': moveLayerUnit(idx, -1); break;
      case 'down2': moveLayerUnit(idx, -2); break;
      case 'back': moveLayerUnit(idx, 'back'); break;
      case 'duplicate': duplicateLayerAt(idx); break;
      case 'merge-down': window.edMergeDown(); break;
      case 'merge-visible': window.edMergeVisible(); break;
      case 'merge-linked': window.edMergeLinked(); break;
      case 'new-group': {
        pushUndo();
        const g = createLayer(l.name, state.w, state.h);
        g.isGroup = true; g.collapsed = false;
        l.groupId = g.id;
        state.layers.splice(idx + 1, 0, g);
        state.activeLayer = idx + 1;
        renderLayersList(); renderAll();
        break;
      }
      case 'toggle-nest': window.edToggleNest(idx); break;
      case 'toggle-linked': pushUndo(); l.linked = !l.linked; renderLayersList(); renderAll(); break;
      case 'toggle-ref':
        pushUndo(); l.isRef = !l.isRef; state._thumbDirty = true;
        renderLayersList(); renderAll();
        if (window.setStatus) setStatus(l.isRef ? `📌 "${l.name}" marcada como Referência (não será exportada).` : `"${l.name}" voltou a ser camada normal (exportável).`);
        break;
      case 'delete': deleteLayer(idx); break;
      case 'delete-group-keep': {
        if (state.layers.length <= 1) break;
        pushUndo();
        state.layers.forEach(x => { if (x.groupId === l.id) x.groupId = ''; });
        state.layers.splice(idx, 1);
        state.activeLayer = Math.max(0, Math.min(idx, state.layers.length - 1));
        state._thumbDirty = true;
        renderLayersList(); renderAll();
        break;
      }
      case 'delete-group-all': {
        const unit = layerUnitIndices(idx);
        if (state.layers.length - unit.length < 1) break;
        if (!confirm('Excluir a pasta "' + l.name + '" e suas ' + (unit.length - 1) + ' camada(s)? (Ctrl+Z desfaz)')) break;
        pushUndo();
        state.layers = state.layers.filter((_, j) => !unit.includes(j));
        state.activeLayer = Math.max(0, Math.min(idx, state.layers.length - 1));
        state._thumbDirty = true;
        renderLayersList(); renderAll();
        break;
      }
    }
  }
  // Propriedades direto no objeto: nome, visibilidade, opacidade,
  // blend, vínculo/referência/pasta conforme o modelo real da camada.
  // Aplicar = um undo; cancelar/Esc não muda nada.
  function openLayerPropertiesDialog(idx) {
    const l = state.layers[idx];
    if (!l || l.kind === 'bleed-marks') return;
    closeLayerContextMenu(false);
    const old = $('ed-layer-props-modal');
    if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'ed-layer-props-modal';
    ov.className = 'overlay';
    ov.style.display = 'flex';
    const blendOpts = [...($('ed-blend') ? $('ed-blend').options : [])]
      .map(o => '<option value="' + escHtml(o.value) + '"' + (o.value === (l.blend || 'source-over') ? ' selected' : '') + '>' + escHtml(o.textContent) + '</option>').join('');
    const groups = state.layers.filter(x => x.isGroup && x.id !== l.id);
    ov.innerHTML =
      '<div class="modal-box doc-ctx-form" role="dialog" aria-modal="true" aria-label="Propriedades da camada ' + escHtml(l.name) + '" style="min-width:280px;max-width:min(92vw,380px)">' +
      '<h3 style="margin:0">⚙ Propriedades — ' + escHtml(l.name) + '</h3>' +
      '<label>Nome <input id="ed-lp-name" type="text" value="' + escHtml(l.name) + '"></label>' +
      '<label class="chk"><input id="ed-lp-visible" type="checkbox"' + (l.visible ? ' checked' : '') + '> Visível</label>' +
      '<label>Opacidade (%) <input id="ed-lp-opacity" type="number" min="0" max="100" value="' + Math.round(l.opacity * 100) + '" style="width:70px"></label>' +
      '<label>Mesclagem <select id="ed-lp-blend">' + blendOpts + '</select></label>' +
      (l.isGroup
        ? '<label class="chk"><input id="ed-lp-collapsed" type="checkbox"' + (l.collapsed ? ' checked' : '') + '> Pasta recolhida</label>'
        : '<label class="chk"><input id="ed-lp-linked" type="checkbox"' + (l.linked ? ' checked' : '') + '> Vinculada (🔗)</label>' +
          '<label class="chk"><input id="ed-lp-ref" type="checkbox"' + (l.isRef ? ' checked' : '') + '> Referência/guia (📌, nunca exportada)</label>' +
          (l.isGuide3D ? '<label class="chk"><input id="ed-lp-exportable" type="checkbox"' + (l.exportable ? ' checked' : '') + '> Exportável</label>' : '') +
          '<label>Pasta <select id="ed-lp-group"><option value="">(nenhuma)</option>' +
          groups.map(g => '<option value="' + escHtml(g.id) + '"' + (l.groupId === g.id ? ' selected' : '') + '>' + escHtml(g.name) + '</option>').join('') +
          '</select></label>') +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">' +
      '<button type="button" class="mini-btn" id="ed-lp-cancel">Cancelar</button>' +
      '<button type="button" class="mini-btn key-save" id="ed-lp-apply">Aplicar</button></div></div>';
    document.body.appendChild(ov);
    const close = () => {
      ov.remove();
      const el = document.querySelector('#ed-layers-list .ed-layer-name[aria-selected="true"]');
      if (el) el.focus();
    };
    ov.querySelector('#ed-lp-cancel').onclick = close;
    ov.addEventListener('pointerdown', ev => { if (ev.target === ov) close(); });
    ov.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); close(); }
      else if (ev.key === 'Enter' && ev.target.id === 'ed-lp-name') { ev.preventDefault(); ov.querySelector('#ed-lp-apply').click(); }
      else if (ev.key === 'Tab') {
        const f = [...ov.querySelectorAll('input,select,button:not([disabled])')];
        const cur = f.indexOf(document.activeElement);
        if (ev.shiftKey && cur <= 0) { ev.preventDefault(); f[f.length - 1].focus(); }
        else if (!ev.shiftKey && cur === f.length - 1) { ev.preventDefault(); f[0].focus(); }
      }
    });
    ov.querySelector('#ed-lp-apply').onclick = () => {
      const props = {
        name: ov.querySelector('#ed-lp-name').value,
        visible: ov.querySelector('#ed-lp-visible').checked,
        opacity: (Number(ov.querySelector('#ed-lp-opacity').value) || 0) / 100,
        blend: ov.querySelector('#ed-lp-blend').value,
      };
      if (l.isGroup) props.collapsed = ov.querySelector('#ed-lp-collapsed').checked;
      else {
        props.linked = ov.querySelector('#ed-lp-linked').checked;
        props.isRef = ov.querySelector('#ed-lp-ref').checked;
        props.groupId = ov.querySelector('#ed-lp-group').value;
        const ex = ov.querySelector('#ed-lp-exportable');
        if (ex) props.exportable = ex.checked;
      }
      // Testa mudança numa cópia rasa antes de empurrar undo.
      const probe = { ...l };
      if (applyLayerProperties(probe, props)) {
        pushUndo();
        applyLayerProperties(l, props);
        state._thumbDirty = true;
        renderLayersList(); renderAll();
      }
      close();
    };
    const nameInput = ov.querySelector('#ed-lp-name');
    nameInput.focus();
    nameInput.select();
  }

  // Arrastar/soltar camadas na lista
  function startLayerDrag(e, from, row) {
    if (e.button !== 0) return;
    if (e.target.closest('button, input, select, label')) return;
    const onHandle = !!e.target.closest('.ed-layer-drag');
    if (e.pointerType !== 'mouse' && !onHandle) return; // no toque, só pela alça (para a lista poder rolar)
    const list = $('ed-layers-list');
    const sx = e.clientX, sy = e.clientY;
    let dragging = false, drop = null;
    const clearMarks = () => list.querySelectorAll('.drop-before, .drop-after').forEach(r => r.classList.remove('drop-before', 'drop-after'));
    const move = ev => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        dragging = true;
        row.classList.add('dragging');
        document.body.classList.add('ed-layer-dragging');
      }
      ev.preventDefault();
      // rolagem automática perto das bordas da lista
      const lr = list.getBoundingClientRect();
      if (ev.clientY < lr.top + 18) list.scrollTop -= 8;
      else if (ev.clientY > lr.bottom - 18) list.scrollTop += 8;
      clearMarks();
      drop = null;
      const el = document.elementFromPoint(lr.left + lr.width / 2, Math.max(lr.top + 1, Math.min(lr.bottom - 1, ev.clientY)));
      const over = el && el.closest('.ed-layer-row');
      if (!over || !list.contains(over)) return;
      const t = parseInt(over.dataset.idx, 10);
      if (!Number.isFinite(t)) return;
      const rr = over.getBoundingClientRect();
      const above = ev.clientY < rr.top + rr.height / 2; // em cima na lista = índice maior (mais à frente)
      over.classList.add(above ? 'drop-before' : 'drop-after');
      drop = { t, above };
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      clearMarks();
      row.classList.remove('dragging');
      document.body.classList.remove('ed-layer-dragging');
      if (!dragging) return;
      // o clique que vem depois do arraste não deve reselecionar outra camada
      const eat = ce => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 0);
      if (drop) moveLayerTo(from, drop.t, drop.above);
    };
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }

  function moveLayerTo(from, t, above) {
    const n = state.layers.length;
    let to = above ? t + 1 : t; // posição final antes de tirar o item
    if (from < to) to -= 1;
    to = Math.max(0, Math.min(n - 1, to));
    if (to === from) return;
    pushUndo();
    const [item] = state.layers.splice(from, 1);
    state.layers.splice(to, 0, item);
    state.activeLayer = to;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(`↕ "${item.name}" reposicionada.`);
  }

  // Arrastar/soltar páginas na faixa — tal como as layers (startLayerDrag),
  // mas na horizontal: o indicador é antes/depois da aba (esquerda/direita),
  // a faixa rola sozinha perto das bordas, e o clique que vem depois do
  // arraste não troca de página. A unidade é a página, ou o par marcado
  // inteiro (reorderPagesPlan): arrastar uma página da dupla puxa as duas.
  function startPageDrag(e, from, tab) {
    if (e.button !== 0) return;
    // No toque, só pela alça ⠿ (para a faixa poder rolar); com o mouse, a aba inteira arrasta.
    const onHandle = !!e.target.closest('.ed-page-drag');
    if (e.pointerType !== 'mouse' && !onHandle) return;
    const strip = $('ed-pages-strip-pages') || $('ed-pages-strip');
    const tabs = $('ed-pages-tabs');
    const sx = e.clientX, sy = e.clientY;
    let dragging = false, drop = null;
    // Moldura vermelha só na tentativa: as abas do par que quebraria
    // ficam vermelhas enquanto o arraste passa sobre o alvo inválido,
    // com o motivo no tooltip; soltar ali é bloqueado (edMovePage).
    const clearInvalidDrop = () => tabs.querySelectorAll('.ed-page-tab-invalid-drop').forEach(t => {
      t.classList.remove('ed-page-tab-invalid-drop');
      if (t.dataset.origTitle != null) { t.title = t.dataset.origTitle; delete t.dataset.origTitle; }
    });
    const clearMarks = () => { tabs.querySelectorAll('.drop-before, .drop-after').forEach(t => t.classList.remove('drop-before', 'drop-after')); clearInvalidDrop(); };
    const move = ev => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        dragging = true;
        tab.classList.add('dragging');
        document.body.classList.add('ed-page-dragging');
      }
      ev.preventDefault();
      // rolagem automática perto das bordas da faixa
      if (strip) {
        const sr = strip.getBoundingClientRect();
        if (ev.clientX < sr.left + 24) strip.scrollLeft -= 8;
        else if (ev.clientX > sr.right - 24) strip.scrollLeft += 8;
      }
      clearMarks();
      drop = null;
      const lr = tabs.getBoundingClientRect();
      const el = document.elementFromPoint(Math.max(lr.left + 1, Math.min(lr.right - 1, ev.clientX)), lr.top + lr.height / 2);
      const over = el && el.closest('.ed-page-tab');
      if (!over || !tabs.contains(over)) return;
      const t = parseInt(over.dataset.idx, 10);
      if (!Number.isFinite(t)) return;
      // Sobre a própria unidade arrastada: sem indicador, sem soltar.
      const metas = state.pages.map(pg => pg.meta);
      const p = spreadPairPartner(metas, from);
      if (t === from || t === p) return;
      const rr = over.getBoundingClientRect();
      const before = ev.clientX < rr.left + rr.width / 2; // esquerda = antes na faixa
      over.classList.add(before ? 'drop-before' : 'drop-after');
      drop = { t, before };
      // A tentativa quebra a paridade? Se sim, pinta de vermelho as abas
      // do par que quebraria (os índices atuais dele) e explica no tooltip.
      // Só durante a tentativa: soltar ali é bloqueado (edMovePage).
      {
        const _metas = state.pages.map(pg => pg.meta);
        const _plan = reorderPagesPlan(_metas, from, t, before ? 'before' : 'after', state.activePage);
        if (!_plan.blocked && _plan.movedUnit.length) {
          const _br = wouldBreakMarkedSpread(_metas, _plan.order, state.readingDirection);
          _br.pairs.forEach(pr => {
            [pr.oldLeft, pr.oldRight].forEach(oi => {
              const _tab = tabs.querySelector(`.ed-page-tab[data-idx="${oi}"]`);
              if (!_tab) return;
              if (_tab.dataset.origTitle == null) _tab.dataset.origTitle = _tab.title || '';
              _tab.classList.add('ed-page-tab-invalid-drop');
              _tab.title = '⚠ Soltar aqui quebraria a dupla na impressão: ' + pr.reasons.join(' ');
            });
          });
        }
      }
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      clearMarks();
      tab.classList.remove('dragging');
      document.body.classList.remove('ed-page-dragging');
      if (!dragging) return;
      // O clique que vem depois do arraste não deve trocar de página —
      // mas SÓ quando o arraste vai soltar de fato (drop != null). Se o
      // usuário só mexeu o mouse >= 5 px durante um clique (ex.: um
      // Ctrl+clique com o mouse tremendo), o clique tem que passar: antes,
      // o "come-clique" engolia também esse clique, a seleção da segunda
      // página se perdia e o botão "Marcar como página dupla" nunca
      // aparecia com 2 selecionadas. Sem soltar, não há reordenação e não
      // há clique para comer.
      if (!drop) return;
      const eat = ce => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 0);
      window.edMovePage(from, drop.t, drop.before ? 'before' : 'after');
    };
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }

  function moveLayer(idx, dir) {
    const target = idx + dir;
    if (target < 0 || target >= state.layers.length) return;
    pushUndo();
    const [item] = state.layers.splice(idx, 1);
    state.layers.splice(target, 0, item);
    state.activeLayer = target;
    renderLayersList();
    renderAll();
  }

  function deleteLayer(idx) {
    if (state.layers.length <= 1) return alert('É preciso manter ao menos 1 camada.');
    const l = state.layers[idx];
    if (l && l.kind === 'bleed-marks') {
      alert('A camada "Sangria & Marcações" é paramétrica: desligue-a no botão "Marcações" da barra da tela.');
      return;
    }
    pushUndo();
    state.layers.splice(idx, 1);
    state.activeLayer = Math.max(0, Math.min(state.activeLayer, state.layers.length - 1));
    renderLayersList();
    renderAll();
  }

  // ---------------- Páginas: trocar, criar, duplicar, apagar, reordenar ----------------
  // Trocar de aba = guardar a ativa (payload + undo da página) + carregar a próxima.
  // Undo por página: cada página guarda o próprio undoStack/redoStack.
  async function loadPageEntry(entry, keepView) {
    const prevW = state.w, prevH = state.h;
    state.undoStack = entry.undoStack;
    state.redoStack = entry.redoStack;
    if (entry.payload) {
      await loadPageLayers(entry.payload, null, { clearUndo: false });
    } else {
      const dims = paperCanvasPx(entry.meta);
      state.w = dims ? dims.w : state.w;
      state.h = dims ? dims.h : state.h;
      if ($('ed-w')) $('ed-w').value = state.w;
      if ($('ed-h')) $('ed-h').value = state.h;
      state.layers = [createLayer('Camada 1', state.w, state.h)];
      state.activeLayer = 0;
      syncMarksLayer();
      syncSymmetryFromPage();
      renderLayersList();
    }
    state._thumbDirty = true;
    syncPaperControls();
    // Se a página nova tem outro tamanho, o zoom/pan antigo não serve: refaz o
    // fit em vez de manter a visão (antes, trocar de página com tamanho
    // diferente deixava a página fora do centro / fora da tela).
    if (keepView) { if (state.w !== prevW || state.h !== prevH) edFitView(); else renderAll(); }
    else edFitView();
    renderPagesStrip();
  }

  window.edSwitchPage = async function (idx) {
    ensureDefaultPage();
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    idx = Math.max(0, Math.min(idx, state.pages.length - 1));
    if (idx === state.activePage) return;
    stashActivePage();
    state.activePage = idx;
    await loadPageEntry(curPageEntry(), true);
  };

  function convertV1ToV2Notice() {
    if (state.btpicVersion !== 1) return;
    state.btpicVersion = 2;
    alert('O projeto estava no formato antigo (.btpic v1, 1 página) e foi atualizado para v2 para permitir várias páginas.\nAo salvar, ele será gravado como v2 (recomendado).');
  }

  // Aplica o vínculo automático por nome quando há contexto .btmask
  // (documento vindo de .btmask, página já vinculada ou prefixo
  // explícito Expressão/Humor). Conflito não altera o vínculo atual.
  function applyBtmaskNameLink(idx) {
    const entry = state.pages[idx];
    if (!entry) return null;
    const title = String(entry.meta.title || '');
    const norm = (window.VidRig2D && window.VidRig2D.normPtStr)
      ? window.VidRig2D.normPtStr(title) : title.toLowerCase();
    if (!state.btmaskSource && !entry.meta.btmask &&
        !/^\s*(expressao|humor)\b/.test(norm)) return null;
    const defs = window.BtVtuberMask && window.BtVtuberMask.EXPRESSION_DEFS;
    const plan = btmaskNameLinkPlan(state.pages.map(e => e.meta), idx, defs);
    if (!plan.recognized) return plan;
    if (plan.conflictIdx >= 0) return plan;
    entry.meta.btmask = plan.target;
    if (entry.payload) entry.payload.btmask = plan.target;
    return plan;
  }
  function btmaskLinkStatus(plan, idx) {
    if (!plan || !plan.recognized) return '';
    if (plan.conflictIdx >= 0) {
      const other = state.pages[plan.conflictIdx];
      return '⚠ Nome reconhece o humor "' + plan.recognized.label +
        '", mas ele já está vinculado à página ' + (plan.conflictIdx + 1) +
        ' ("' + ((other && other.meta.title) || '') + '"); vínculo não alterado.';
    }
    return '🎭 Página vinculada ao humor "' + plan.recognized.label + '" do .btmask.';
  }

  window.edAddPage = async function (title) {
    ensureDefaultPage();
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    convertV1ToV2Notice();
    stashActivePage();
    const cur = curPageMeta();
    const meta = defaultPageMeta({
      title: String(title || '').trim() || ('Página ' + (state.pages.length + 1)),
      paper: cur.paper,
      orientation: cur.orientation,
      dpi: cur.dpi,
      bleed: { ...(cur.bleed || {}) },
      marks: { ...(cur.marks || {}) },
      symmetry: normalizeSymmetryMeta(cur.symmetry),
      layout_id: cur.layout_id,
    });
    // Página nova do miolo entra depois da ativa — salvo quando a ativa
    // é capa/contracapa/lombada/alerta: aí ela entra no fim do miolo,
    // sem cair depois da contracapa nem da lombada.
    const activeKind = pageKind(state.pages.map(e => e.meta), state.activePage);
    const pos = activeKind === 'miolo' ? state.activePage + 1 : mioloInsertIndex(state.pages.map(e => e.meta));
    state.pages.splice(pos, 0, newPageEntry(meta, null));
    state.activePage = pos;
    const linkPlan = applyBtmaskNameLink(pos);
    await loadPageEntry(curPageEntry(), true);
    renderPagesStrip();
    if (window.setStatus) setStatus(`📄 Página ${state.activePage + 1} criada (${meta.paper !== 'custom' ? meta.paper + ' · ' : ''}${state.w}×${state.h} px).` +
      (btmaskLinkStatus(linkPlan, pos) ? ' ' + btmaskLinkStatus(linkPlan, pos) : ''));
  };

  window.edDuplicatePage = async function () {
    ensureDefaultPage();
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    convertV1ToV2Notice();
    stashActivePage();
    const src = curPageEntry();
    const meta = defaultPageMeta(Object.assign({}, src.meta, { title: (src.meta.title || 'Página') + ' cópia' }));
    meta.id = Math.random().toString(36).slice(2, 10);
    meta.spread_id = null; // a cópia não herda a dupla fixa da original
    // Nem as flags especiais: duplicar uma capa/alerta/lombada criaria
    // uma segunda capa/alerta/lombada (o .btpic v2 só admite uma de cada).
    // A cópia nasce como página do miolo.
    meta.alt_panels = pageAltPanels(src.meta); // cópia própria, sem compartilhar a lista
    meta.is_cover_front = false; meta.is_cover_back = false;
    meta.is_alert = false; meta.is_spine = false;
    meta.btmask = null; // cópia não herda vínculo de humor: duplicado não sobrescreve o slot
    const payload = JSON.parse(JSON.stringify(src.payload));
    payload.layers.forEach(l => { l.id = Math.random().toString(36).slice(2, 9); });
    const srcKind = pageKind(state.pages.map(e => e.meta), state.activePage);
    const pos = srcKind === 'miolo' ? state.activePage + 1 : mioloInsertIndex(state.pages.map(e => e.meta));
    state.pages.splice(pos, 0, newPageEntry(meta, payload));
    state.activePage = pos;
    const linkPlan = applyBtmaskNameLink(pos);
    await loadPageEntry(curPageEntry(), true);
    renderPagesStrip();
    if (window.setStatus) setStatus(`📄 Página ${state.activePage + 1} duplicada.` +
      (btmaskLinkStatus(linkPlan, pos) ? ' ' + btmaskLinkStatus(linkPlan, pos) : ''));
  };

  window.edDeletePage = async function () {
    ensureDefaultPage();
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    if (state.pages.length <= 1) { alert('É preciso manter ao menos 1 página.'); return; }
    const n = state.activePage + 1;
    if (!confirm(`Apagar a página ${n} ("${(curPageMeta() || {}).title || ''}")? Esta ação não pode ser desfeita.`)) return;
    // Apagar uma página de uma dupla fixa desfaz a dupla: a parceira volta ao normal.
    const partner = spreadPairPartner(state.pages.map(e => e.meta), state.activePage);
    state.pages.splice(state.activePage, 1);
    if (partner != null) {
      const pIdx = partner > state.activePage ? partner - 1 : partner;
      if (state.pages[pIdx]) state.pages[pIdx].meta.spread_id = null;
    }
    state.selectedPages = [];
    if (state.activePage >= state.pages.length) state.activePage = state.pages.length - 1;
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus(`🗑 Página ${n} apagada.`);
  };

  // Renomear uma página (menu de contexto): o título aparece na aba
  // ("N · título") e na prévia. Prompt, mesmo padrão do renomear camada.
  window.edActivePageIndex = function () { return state.activePage; };
  window.edRenamePage = function (idx) {
    const entry = state.pages[idx];
    if (!entry) return;
    const cur = entry.meta.title || ('Página ' + (idx + 1));
    const link = btmaskPageLinkLabel(entry.meta);
    const name = prompt('Novo nome da página' +
      (link ? ' (vinculada ao humor "' + link + '" do .btmask)' : '') +
      ' — humor no nome vincula automaticamente:', cur);
    if (name == null) return;
    const clean = String(name).trim();
    if (!clean) return;
    entry.meta.title = clean;
    if (entry.payload) entry.payload.title = clean;
    const plan = applyBtmaskNameLink(idx);
    if (idx === state.activePage) stashActivePage();
    renderPagesStrip();
    const note = btmaskLinkStatus(plan, idx);
    if (plan && plan.conflictIdx >= 0) alert(note);
    if (window.setStatus) setStatus('Página renomeada para "' + clean + '".' +
      (note ? ' ' + note : ''));
  };
  // Definir uma página do miolo como capa ou contracapa (menu de
  // contexto): a página vai para a borda do livro (capa = primeira,
  // contracapa = última, antes da lombada) e sai do miolo — sem fazer
  // dupla e sem entrar na numeração "Página X de Y". Só há uma de cada:
  // se já existir, o menu desabilita a ação com o motivo.
  window.edSetPageAsCover = async function (idx, which) {
    const entry = state.pages[idx];
    if (!entry) return;
    const flag = which === 'back' ? 'is_cover_back' : 'is_cover_front';
    const label = which === 'back' ? 'contracapa' : 'capa';
    if (state.pages.some(e => e.meta && e.meta[flag])) {
      if (window.setStatus) setStatus('Já existe uma ' + label + ' neste documento.', 'warn');
      return;
    }
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    stashActivePage();
    // Se era dupla fixa, desfaz a dupla (a parceira volta ao normal).
    const partner = spreadPairPartner(state.pages.map(e => e.meta), idx);
    entry.meta.spread_id = null;
    if (partner != null && state.pages[partner]) state.pages[partner].meta.spread_id = null;
    entry.meta.is_cover_front = false; entry.meta.is_cover_back = false;
    entry.meta.is_alert = false; entry.meta.is_spine = false;
    entry.meta[flag] = true;
    const [moved] = state.pages.splice(idx, 1);
    const metas = state.pages.map(e => e.meta);
    const pos = which === 'back' ? backInsertIndex(metas) : 0;
    state.pages.splice(pos, 0, moved);
    state.activePage = pos;
    state.selectedPages = [];
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus('📕 Página definida como ' + label + ' — fora da numeração do miolo, na borda do livro.');
  };
  // Tirar uma capa/contracapa do posto (menu de contexto): a página
  // volta a ser miolo e fica onde está (capa vira a página 1 do miolo;
  // contracapa vira a última). A numeração "Página X de Y" a inclui.
  window.edUnsetSpecialPage = async function (idx) {
    const entry = state.pages[idx];
    if (!entry) return;
    if (!entry.meta.is_cover_front && !entry.meta.is_cover_back) return;
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    stashActivePage();
    entry.meta.is_cover_front = false;
    entry.meta.is_cover_back = false;
    state.selectedPages = [];
    await loadPageEntry(curPageEntry(), true);
    if (window.setStatus) setStatus('A página voltou a ser do miolo.');
  };
  // Mover uma página um passo para trás/frente (menu de contexto):
  // usa o mesmo reorderPagesPlan do arraste — par marcado viaja junto,
  // capa/contracapa/lombada não entram no miolo e o miolo não passa
  // delas. dir: -1 = para trás (antes), +1 = para frente (depois).
  window.edMovePageBy = function (idx, dir) {
    window.edMovePage(idx, idx + dir, dir < 0 ? 'before' : 'after');
  };

  // Reordena páginas por arraste (faixa de Páginas): from é a aba de onde
  // saiu, target é a aba-alvo e side diz se cai antes ('before') ou depois
  // ('after') dela. A unidade é a página, ou o par marcado inteiro
  // (reorderPagesPlan). Depois do arraste, a faixa, o rótulo da página
  // ativa, a numeração "Página X de Y" e a prévia acompanham a nova ordem
  // (tudo lê state.pages na ordem do arquivo, que é a ordem do .btpic v2).
  window.edMovePage = function (from, target, side) {
    ensureDefaultPage();
    if (state.joined) { if (window.setStatus) setStatus('⧉ Desuna a dupla antes de reordenar as páginas.'); return; }
    const metas = state.pages.map(e => e.meta);
    const plan = reorderPagesPlan(metas, from, target, side === 'before' ? 'before' : 'after', state.activePage);
    if (plan.blocked) {
      if (window.setStatus) setStatus('⚠ ' + plan.reason);
      return;
    }
    if (!plan.movedUnit.length) return; // soltou no mesmo lugar: nada muda
    // A moldura vermelha só aparece na TENTATIVA de arrastar: se soltar
    // aqui quebraria a paridade de um par marcado na impressão, o arraste
    // é BLOQUEADO (não reordena) e o editor avisa o motivo na barra de
    // status. Soltar numa posição válida não tem moldura vermelha.
    const br = wouldBreakMarkedSpread(metas, plan.order, state.readingDirection);
    if (br.breaks) {
      const p0 = br.pairs[0];
      if (window.setStatus) setStatus('⚠ Não dá para soltar aqui: a dupla das páginas ' + (p0.oldLeft + 1) + ' e ' + (p0.oldRight + 1) + ' ficaria com disposição inválida — ' + p0.reasons.join(' ') + ' Solte o par numa posição que mantenha a paridade.');
      return;
    }
    stashActivePage();
    state.selectedPages = []; // índices mudam com a reordenação: limpa a seleção
    state.pages = plan.order.map(i => state.pages[i]);
    state.activePage = plan.active;
    renderPagesStrip(); // faixa, rótulo da página ativa e numeração acompanham a nova ordem
    const newPos = idx => plan.order.indexOf(idx) + 1;
    let msg;
    if (plan.movedUnit.length === 2) {
      msg = `⧉ Dupla (páginas ${plan.movedUnit[0] + 1} e ${plan.movedUnit[1] + 1}) movida junta para as posições ${newPos(plan.movedUnit[0])} e ${newPos(plan.movedUnit[1])}.`;
    } else {
      msg = `📄 Página ${plan.movedUnit[0] + 1} movida para a posição ${newPos(plan.movedUnit[0])}.`;
    }
    if (window.setStatus) setStatus(msg);
  };

  // Seleção para marcar como dupla: Ctrl/Cmd+clique alterna a página na
  // seleção sem trocar a ativa; com 1 selecionada, um clique simples noutra
  // página completa o par (também sem trocar a ativa). Com 2 selecionadas,
  // aparece o botão "Marcar como página dupla". Um clique simples com a
  // seleção vazia, com 2 ou com 3 ou mais é o comportamento antigo: limpa
  // a seleção e troca a página ativa. Com 3 ou mais selecionadas o botão
  // aparece desabilitado e as molduras indicam que só dá para marcar 2
  // por vez (regra do Fausto: "selecionou 2 itens, o botão aparece;
  // selecionou 3 ou mais, moldura e não linka").
  // Pura, para testar no node: devolve {sel, action} — action 'toggle'
  // (Ctrl+clique, soma ou tira da seleção), 'complete' (1 selecionada +
  // clique simples noutra, completa o par) ou 'switch' (limpa e troca).
  function nextPageSelection(sel, idx, isCtrl) {
    const cur = (sel || []).filter(i => Number.isInteger(i) && i >= 0);
    if (isCtrl) {
      const at = cur.indexOf(idx);
      if (at >= 0) cur.splice(at, 1); else cur.push(idx);
      return { sel: cur, action: 'toggle' };
    }
    if (cur.length === 1 && cur[0] !== idx) return { sel: [...cur, idx], action: 'complete' };
    return { sel: [], action: 'switch' };
  }
  // Pura, para testar no node: estado do botão "Marcar como página dupla"
  // conforme a quantidade de páginas selecionadas. Regra do Fausto:
  // com exatamente 2 o botão aparece; com 3 ou mais ele SOME (não fica
  // desabilitado visível) — a moldura âmbar nas selecionadas é o aviso.
  function markSpreadButtonState(selCount) {
    if (selCount === 2) return { visible: true, disabled: false };
    return { visible: false, disabled: false };
  }
  // Itens do menu de contexto da faixa de Páginas (pura, testada no node):
  // só as ações que fazem sentido para aquele tipo de página. kind:
  // 'cover' | 'back' | 'spine' | 'alert' | 'miolo'. ctx:
  // {hasCover, hasBack, markedPartner ('next'|'prev'|null),
  //  canMarkNext, canMarkNextHint, canMarkPrev, canMarkPrevHint,
  //  canJoin, joined, canMovePrev, canMoveNext, isOnlyPage}.
  // Devolve [{id, icon, label, disabled, hint}] ou {sep:true}.
  function pageContextMenuItems(kind, ctx) {
    const c = ctx || {};
    const item = (id, icon, label, disabled, hint) => ({ id, icon, label, disabled: !!disabled, hint: hint || '' });
    const open = item('open', '📄', 'Abrir página');
    const rename = item('rename', '✏️', 'Renomear…');
    const altText = item('alt-text', '💬', c.hasAltText
      ? 'Texto alternativo… ✓' : 'Texto alternativo… (sem descrição)');
    const dupDisabled = kind !== 'miolo'
      ? 'A cópia de uma página especial seria outra igual — duplique a partir de uma página do miolo.'
      : '';
    if (kind === 'cover') return [open, rename, altText, { sep: true },
      item('unset', '↩', 'Tirar de capa (virar página do miolo)'),
      item('delete', '🗑', 'Remover capa', c.isOnlyPage, 'É preciso manter ao menos 1 página.'),
      item('duplicate', '⧉', 'Duplicar página', true, dupDisabled)];
    if (kind === 'back') return [open, rename, altText, { sep: true },
      item('unset', '↩', 'Tirar de contracapa (virar página do miolo)'),
      item('delete', '🗑', 'Remover contracapa', c.isOnlyPage, 'É preciso manter ao menos 1 página.'),
      item('duplicate', '⧉', 'Duplicar página', true, dupDisabled)];
    if (kind === 'spine') return [open, rename, altText, { sep: true },
      item('recalc-spine', '📏', 'Recalcular largura da lombada'),
      item('delete', '🗑', 'Remover lombada', c.isOnlyPage, 'É preciso manter ao menos 1 página.'),
      item('duplicate', '⧉', 'Duplicar página', true, dupDisabled)];
    if (kind === 'alert') return [open, rename, altText, { sep: true },
      item('delete', '🗑', 'Remover página de alerta', c.isOnlyPage, 'É preciso manter ao menos 1 página.'),
      item('duplicate', '⧉', 'Duplicar página', true, dupDisabled)];
    // miolo
    const markNext = c.markedPartner === 'next'
      ? item('unmark', '⧉', 'Desmarcar dupla')
      : item('mark-next', '⧉', 'Marcar como dupla com a próxima', !c.canMarkNext, c.canMarkNextHint || '');
    const markPrev = c.markedPartner === 'prev'
      ? item('unmark', '⧉', 'Desmarcar dupla')
      : item('mark-prev', '⧉', 'Marcar como dupla com a anterior', !c.canMarkPrev, c.canMarkPrevHint || '');
    const join = c.joined
      ? item('unjoin', '⧉', 'Desunir pela sangria central')
      : item('join', '⧉', 'Unir pela sangria central', !c.canJoin, 'Ligue a Dupla (⧉) e fique numa das duas páginas do spread.');
    return [open, rename, altText, { sep: true },
      item('duplicate', '⧉', 'Duplicar página'),
      item('delete', '🗑', 'Apagar página', c.isOnlyPage, 'É preciso manter ao menos 1 página.'),
      item('move-prev', '←', 'Mover para trás', !c.canMovePrev, 'Já é a primeira página do miolo.'),
      item('move-next', '→', 'Mover para frente', !c.canMoveNext, 'Já é a última página do miolo.'),
      { sep: true }, markNext, markPrev, join,
      { sep: true },
      item('set-cover', '📕', 'Definir como capa', c.hasCover, 'Já existe uma capa neste documento.'),
      item('set-back', '📗', 'Definir como contracapa', c.hasBack, 'Já existe uma contracapa neste documento.')];
  }
  window.edSelectPageTab = function (idx, ev) {
    ensureDefaultPage();
    idx = Math.max(0, Math.min(idx, state.pages.length - 1));
    const sel = (state.selectedPages || []).filter(i => i >= 0 && i < state.pages.length);
    const r = nextPageSelection(sel, idx, !!(ev && (ev.ctrlKey || ev.metaKey)));
    state.selectedPages = r.sel;
    if (r.action === 'switch') {
      window.edSwitchPage(idx);
      return;
    }
    renderPagesStrip();
  };
  // Marca/desmarca as duas páginas selecionadas como dupla fixa (spread_id
  // compartilhado no .btpic v2). Par inválido não é marcado: o botão avisa
  // os motivos e as molduras ficam vermelhas enquanto o par estiver
  // selecionado. Desmarcar é só clicar de novo com o par selecionado.
  window.edToggleMarkedSpread = function () {
    ensureDefaultPage();
    if (state.joined) { if (window.setStatus) setStatus('⧉ Desuna a dupla antes de marcar ou desmarcar a dupla fixa.'); return; }
    const sel = (state.selectedPages || []).filter(i => i >= 0 && i < state.pages.length);
    if (sel.length !== 2) {
      if (window.setStatus) setStatus(`⚠ Marcar como página dupla só funciona com exatamente 2 páginas selecionadas — você selecionou ${sel.length}. Ctrl+clique numa selecionada para tirar da seleção.`);
      return;
    }
    const a = Math.min(sel[0], sel[1]), b = Math.max(sel[0], sel[1]); // ordem do documento, não do clique
    const metas = state.pages.map(e => e.meta);
    const already = markedSpreadPairs(metas).find(p => (p.left === Math.min(a, b) && p.right === Math.max(a, b)));
    if (already) {
      state.pages[a].meta.spread_id = null;
      state.pages[b].meta.spread_id = null;
      state.selectedPages = [];
      renderPagesStrip();
      if (window.setStatus) setStatus(`⧉ Dupla desmarcada: páginas ${Math.min(a, b) + 1} e ${Math.max(a, b) + 1} voltaram ao normal.`);
      return;
    }
    const v = spreadPairValidation(metas, a, b, state.readingDirection);
    if (!v.valid) {
      alert('Não dá para marcar como dupla:\n\n' + v.reasons.map(r => '• ' + r).join('\n'));
      renderPagesStrip();
      return;
    }
    const id = 'sp_' + Math.random().toString(36).slice(2, 10);
    state.pages[a].meta.spread_id = id;
    state.pages[b].meta.spread_id = id;
    state.selectedPages = [];
    renderPagesStrip();
    if (window.setStatus) setStatus(`⧉ Dupla marcada: páginas ${Math.min(a, b) + 1} e ${Math.max(a, b) + 1} agora são um spread fixo.`);
  };
  // Faixa de miniaturas + abas com número da página, embaixo do palco.
  // ---- Menu de contexto da faixa de Páginas ----
  // Botão direito numa miniatura: abre o menu com as ações DAQUELA
  // página (capa/contracapa/lombada/alerta têm opções diferentes do
  // miolo). O menu usa as classes .doc-ctx/.doc-ctx-item do CSS global
  // (mesmo visual do menu do editor de texto) e fecha com clique fora,
  // Esc ou redimensionar. O clique direito não arrasta (startPageDrag
  // só aceita o botão 0) e não troca de página sozinho: o menu abre a
  // página clicada primeiro (edSwitchPage), para as ações agirem nela.
  function closePageContextMenu() {
    const m = $('ed-page-context-menu');
    if (m) m.remove();
    document.removeEventListener('pointerdown', _closePageCtxOutside, { capture: true });
    document.removeEventListener('keydown', _closePageCtxEsc);
    window.removeEventListener('resize', closePageContextMenu);
  }
  function _closePageCtxOutside(ev) {
    const m = $('ed-page-context-menu');
    if (m && !m.contains(ev.target)) closePageContextMenu();
  }
  function _closePageCtxEsc(ev) {
    if (ev.key === 'Escape') closePageContextMenu();
  }
  async function showPageContextMenu(e, idx) {
    e.preventDefault();
    closePageContextMenu();
    if (state.joined) await window.edUnjoinSpread({ silent: true });
    if (idx !== state.activePage) await window.edSwitchPage(idx);
    const metas = state.pages.map(pg => pg.meta);
    const kind = pageKind(metas, idx);
    const partner = spreadPairPartner(metas, idx);
    const markedPartner = partner === idx + 1 ? 'next' : (partner === idx - 1 ? 'prev' : null);
    const basicNext = (idx + 1 < metas.length) ? spreadPairBasicValidation(metas, idx, idx + 1) : null;
    const basicPrev = (idx - 1 >= 0) ? spreadPairBasicValidation(metas, idx - 1, idx) : null;
    const canJoin = (() => {
      if (!state.spread || state.joined) return false;
      const lay = spreadLayout(spreadPagesDims(), state.activePage, state.spread, null, state.readingDirection);
      return lay.items.length === 2;
    })();
    const items = pageContextMenuItems(kind, {
      hasCover: metas.some(m => m && m.is_cover_front),
      hasBack: metas.some(m => m && m.is_cover_back),
      markedPartner,
      canMarkNext: !!basicNext && basicNext.valid,
      canMarkNextHint: basicNext && !basicNext.valid ? basicNext.reasons.join(' ') : '',
      canMarkPrev: !!basicPrev && basicPrev.valid,
      canMarkPrevHint: basicPrev && !basicPrev.valid ? basicPrev.reasons.join(' ') : '',
      canJoin,
      joined: !!state.joined,
      canMovePrev: !reorderPagesPlan(metas, idx, idx - 1, 'before', state.activePage).blocked,
      canMoveNext: !reorderPagesPlan(metas, idx, idx + 1, 'after', state.activePage).blocked,
      isOnlyPage: state.pages.length <= 1,
      hasAltText: !!pageAltText(metas[idx]),
    });
    const menu = document.createElement('div');
    menu.id = 'ed-page-context-menu';
    menu.className = 'doc-ctx';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Opções da página');
    items.forEach(it => {
      if (it.sep) {
        const s = document.createElement('div');
        s.className = 'ed-page-ctx-sep';
        menu.appendChild(s);
        return;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'doc-ctx-item';
      b.setAttribute('role', 'menuitem');
      b.disabled = !!it.disabled;
      b.innerHTML = '<span class="doc-ctx-ico">' + it.icon + '</span><span class="doc-ctx-lbl">' + escHtml(it.label) + '</span>' + (it.hint ? '<span class="doc-ctx-hint">' + escHtml(it.hint) + '</span>' : '');
      b.title = it.hint || it.label;
      b.onclick = () => { closePageContextMenu(); runPageContextAction(it.id, idx); };
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    const mw = menu.offsetWidth || 280, mh = menu.offsetHeight || 200;
    const x = Math.min(e.clientX, window.innerWidth - mw - 8);
    const y = Math.min(e.clientY, window.innerHeight - mh - 8);
    menu.style.left = Math.max(8, x) + 'px';
    menu.style.top = Math.max(8, y) + 'px';
    menu.addEventListener('keydown', ev => {
      const items = [...menu.querySelectorAll('[role="menuitem"]:not([disabled])')];
      const i = items.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const n = ev.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        if (items[n]) items[n].focus();
      } else if (ev.key === 'Home' && items[0]) { ev.preventDefault(); items[0].focus(); }
      else if (ev.key === 'End' && items.length) { ev.preventDefault(); items[items.length - 1].focus(); }
    });
    const firstItem = menu.querySelector('[role="menuitem"]:not([disabled])');
    if (firstItem) firstItem.focus();
    setTimeout(() => {
      document.addEventListener('pointerdown', _closePageCtxOutside, { capture: true });
      document.addEventListener('keydown', _closePageCtxEsc);
      window.addEventListener('resize', closePageContextMenu);
    }, 0);
  }
  // Executa uma ação do menu (a página já é a ativa quando chega aqui).
  function runPageContextAction(id, idx) {
    const metas = state.pages.map(pg => pg.meta);
    const kind = pageKind(metas, idx);
    const partner = spreadPairPartner(metas, idx);
    switch (id) {
      case 'open': break; // já é a ativa
      case 'rename': window.edRenamePage(idx); break;
      case 'alt-text': window.edOpenAltTextDialog(idx); break;
      case 'duplicate': window.edDuplicatePage(); break;
      case 'delete':
        if (kind === 'cover') window.edToggleCoverFront();
        else if (kind === 'back') window.edToggleCoverBack();
        else if (kind === 'spine') window.edToggleSpinePage();
        else if (kind === 'alert') window.edToggleAlertPage();
        else window.edDeletePage();
        break;
      case 'unset': window.edUnsetSpecialPage(idx); break;
      case 'move-prev': window.edMovePageBy(idx, -1); break;
      case 'move-next': window.edMovePageBy(idx, 1); break;
      case 'mark-next':
        state.selectedPages = [idx, idx + 1];
        renderPagesStrip();
        window.edToggleMarkedSpread();
        break;
      case 'mark-prev':
        state.selectedPages = [idx - 1, idx];
        renderPagesStrip();
        window.edToggleMarkedSpread();
        break;
      case 'unmark':
        if (partner != null) {
          state.selectedPages = [idx, partner];
          renderPagesStrip();
          window.edToggleMarkedSpread();
        }
        break;
      case 'join': case 'unjoin': window.edToggleJoinedSpread(); break;
      case 'set-cover': window.edSetPageAsCover(idx, 'front'); break;
      case 'set-back': window.edSetPageAsCover(idx, 'back'); break;
      case 'recalc-spine': window.edRecalcSpineWidth(); break;
    }
  }

  // ---- Diálogo do texto alternativo da página ----
  // Campo opcional: página inteira ou por quadro (quadros conhecidos
  // do modelo/grade, via panelPoly; sem grade, só página inteira e o
  // diálogo explica — nenhum quadro é inventado). Rascunho por IA é
  // opcional, editável e nunca salvo sem revisão. Diálogo APG:
  // role=dialog/aria-modal no HTML, labels associados, foco entra no
  // campo ao abrir, Esc fecha (v1.10.25) e o foco volta à miniatura.
  function altDialogPanels(entry, idx) {
    const layers = idx === state.activePage
      ? state.layers
      : ((entry && entry.payload && entry.payload.layers) || []);
    return altPanelsFromLayers(layers);
  }
  function altDialogPageDims(entry, idx) {
    if (idx === state.activePage) return { w: state.w, h: state.h };
    const pl = (entry && entry.payload) || {};
    return { w: Math.max(1, pl.w || state.w), h: Math.max(1, pl.h || state.h) };
  }
  function altDialogMode() {
    return $('ed-alt-mode-panels')?.checked ? 'panels' : 'page';
  }
  // IA desabilitada no Studio desabilita a autogeração (mesma condição
  // de sempre: window.btAiDisabled / bt_ai_disabled). Manual segue.
  window.edRefreshAltAiButton = function () {
    const btn = $('ed-alt-ai-btn');
    if (!btn) return;
    const off = !!(window.btAiDisabled && window.btAiDisabled());
    const st = altAiButtonState(off, !!state._altAiBusy);
    btn.disabled = st.disabled;
    btn.setAttribute('aria-disabled', String(st.disabled));
    btn.title = st.reason || 'Gerar um rascunho editável com um modelo que enxerga imagens (local/grátis primeiro). Nada é salvo sem revisão.';
    const status = $('ed-alt-ai-status');
    if (status && off) status.textContent = st.reason;
    else if (status && status.dataset.aiOff === '1') status.textContent = '';
    if (status) status.dataset.aiOff = off ? '1' : '';
  };
  window.edAltTextModeChanged = function () {
    const panels = altDialogMode() === 'panels';
    if ($('ed-alt-text-page-wrap')) $('ed-alt-text-page-wrap').style.display = panels ? 'none' : 'flex';
    if ($('ed-alt-text-panels')) $('ed-alt-text-panels').style.display = panels ? 'flex' : 'none';
  };
  window.edOpenAltTextDialog = function (idx) {
    const entry = state.pages[idx];
    const ov = $('ed-alt-text-modal');
    if (!entry || !ov) return;
    state._altTextPageIdx = idx;
    state._altAiBusy = false;
    const metas = state.pages.map(e => e.meta);
    const label = pageNumberLabel(metas, idx) || pageDisplayName(metas, idx);
    const title = $('ed-alt-text-title');
    if (title) title.textContent = '💬 Texto alternativo — ' + label;
    const hint = $('ed-alt-text-hint');
    if (hint) hint.textContent = 'Descreva a arte desta página para quem usa leitor de tela (o que acontece, falas importantes), na página inteira ou quadro a quadro. Opcional: deixe vazio para ficar sem descrição. Fica salvo no .btpic v2 e vai no PNG exportado (dá para optar por não incluir na exportação); não vai no PDF (PDF com tags é um passo separado).';
    const ta = $('ed-alt-text-input');
    if (ta) ta.value = pageAltText(entry.meta);
    // Quadros conhecidos e campos por quadro, na ordem de leitura.
    const panels = altDialogPanels(entry, idx);
    state._altTextPanels = panels;
    const saved = pageAltPanels(entry.meta);
    const order = altPanelReadingOrder(panels, state.readingDirection);
    const box = $('ed-alt-text-panels');
    if (box) {
      box.innerHTML = '';
      order.forEach((panelIdx, pos) => {
        const lab = document.createElement('label');
        lab.style.cssText = 'font-size:var(--fs-md);display:flex;flex-direction:column;gap:4px';
        lab.textContent = 'Quadro ' + (pos + 1) + ' de ' + panels.length + ':';
        const field = document.createElement('textarea');
        field.rows = 3;
        field.maxLength = 5000;
        field.style.resize = 'vertical';
        field.dataset.panelIndex = String(panelIdx);
        field.setAttribute('aria-label', 'Descrição do quadro ' + (pos + 1) + ' de ' + panels.length);
        field.placeholder = 'O que acontece neste quadro, falas visíveis…';
        field.value = (saved[panelIdx] && saved[panelIdx].text) || '';
        lab.appendChild(field);
        box.appendChild(lab);
      });
    }
    const radioPanels = $('ed-alt-mode-panels');
    const radioPage = $('ed-alt-mode-page');
    const note = $('ed-alt-text-panels-note');
    if (radioPanels) radioPanels.disabled = !panels.length;
    if (note) {
      note.textContent = panels.length
        ? panels.length + ' quadro(s) conhecido(s) nesta página (modelo/grade de quadrinhos), em ordem de leitura '
          + (state.readingDirection === 'manga' ? 'Mangá (direita → esquerda)' : 'Ocidental (esquerda → direita)')
          + '. As descrições por quadro compõem o texto da página ao salvar.'
          + (saved.length && saved.length !== panels.length
            ? ' Atenção: há ' + saved.length + ' descrição(ões) por quadro guardada(s) e a grade atual tem ' + panels.length + ' quadro(s) — confira os campos antes de salvar.'
            : '')
        : 'Esta página não tem modelo/grade de quadrinhos com quadros conhecidos, então a descrição é da página inteira (nenhum quadro é inventado). Importe um modelo de quadrinhos para descrever por quadro.';
    }
    const startPanels = panels.length > 0 && saved.length > 0;
    if (radioPanels) radioPanels.checked = startPanels;
    if (radioPage) radioPage.checked = !startPanels;
    window.edAltTextModeChanged();
    const status = $('ed-alt-ai-status');
    if (status) { status.textContent = ''; status.dataset.aiOff = ''; }
    window.edRefreshAltAiButton();
    ov.style.display = 'flex';
    const focusEl = startPanels
      ? document.querySelector('#ed-alt-text-panels textarea')
      : ta;
    if (focusEl) requestAnimationFrame(() => {
      focusEl.focus();
      if (focusEl.setSelectionRange) focusEl.setSelectionRange(focusEl.value.length, focusEl.value.length);
    });
  };
  window.edCloseAltTextDialog = function () {
    const ov = $('ed-alt-text-modal');
    if (ov) ov.style.display = 'none';
    const idx = state._altTextPageIdx;
    state._altTextPageIdx = null;
    state._altTextPanels = [];
    const tab = document.querySelector('.ed-page-tab[data-idx="' + idx + '"]');
    if (tab) tab.focus();
  };
  function altDialogPanelTexts() {
    const panels = state._altTextPanels || [];
    const texts = panels.map(() => '');
    document.querySelectorAll('#ed-alt-text-panels textarea').forEach(field => {
      const i = Number(field.dataset.panelIndex);
      if (Number.isInteger(i) && i >= 0 && i < texts.length) texts[i] = normalizeAltText(field.value).slice(0, 5000);
    });
    return texts;
  }
  window.edSaveAltText = function () {
    const idx = state._altTextPageIdx;
    const entry = state.pages[idx];
    if (!entry) { window.edCloseAltTextDialog(); return; }
    if (altDialogMode() === 'panels' && (state._altTextPanels || []).length) {
      const panels = state._altTextPanels;
      const texts = altDialogPanelTexts();
      const dims = altDialogPageDims(entry, idx);
      entry.meta.alt_panels = normalizeAltPanels(panels.map((panel, i) => ({
        text: texts[i],
        poly: panel.poly.map(pt => [pt[0] / dims.w, pt[1] / dims.h]),
      })));
      entry.meta.alt_text = composeAltTextFromPanels(texts, panels, state.readingDirection);
    } else {
      const ta = $('ed-alt-text-input');
      entry.meta.alt_text = normalizeAltText(ta ? ta.value : '');
      entry.meta.alt_panels = [];
    }
    if (idx === state.activePage) stashActivePage();
    else if (entry.payload) {
      if (entry.meta.alt_text) entry.payload.alt_text = entry.meta.alt_text;
      else delete entry.payload.alt_text;
      if (pageAltPanels(entry.meta).length) entry.payload.alt_panels = pageAltPanels(entry.meta);
      else delete entry.payload.alt_panels;
    }
    renderPagesStrip();  // antes de fechar: o foco volta p/ a miniatura nova
    window.edCloseAltTextDialog();
    if (window.setStatus) setStatus(entry.meta.alt_text
      ? '💬 Texto alternativo salvo nesta página.'
      : '💬 Página sem texto alternativo.');
  };
  window.edClearAltText = function () {
    if (altDialogMode() === 'panels') {
      const fields = document.querySelectorAll('#ed-alt-text-panels textarea');
      fields.forEach(field => { field.value = ''; });
      if (fields[0]) fields[0].focus();
      return;
    }
    const ta = $('ed-alt-text-input');
    if (ta) { ta.value = ''; ta.focus(); }
  };
  // Imagem (página ou recorte de quadro) reduzida para a IA: fundo
  // branco, maior lado até 1024 px, JPEG. Só é montada/enviada no
  // clique explícito em "Gerar rascunho com IA".
  function altAiImageDataUrl(flat, bounds) {
    const sx = Math.max(0, Math.floor(bounds ? bounds.x : 0));
    const sy = Math.max(0, Math.floor(bounds ? bounds.y : 0));
    const sw = Math.max(1, Math.min(flat.width - sx, Math.ceil(bounds ? bounds.w : flat.width)));
    const sh = Math.max(1, Math.min(flat.height - sy, Math.ceil(bounds ? bounds.h : flat.height)));
    const k = Math.min(1, 1024 / Math.max(sw, sh));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(sw * k));
    cv.height = Math.max(1, Math.round(sh * k));
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(flat, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.85);
  }
  window.edGenerateAltTextAi = async function () {
    const status = $('ed-alt-ai-status');
    // Trava primeiro: IA desabilitada = nenhuma chamada, texto intacto.
    if (window.btAiDisabled && window.btAiDisabled()) {
      window.edRefreshAltAiButton();
      return;
    }
    const idx = state._altTextPageIdx;
    const entry = state.pages[idx];
    if (!entry || state._altAiBusy) return;
    const mode = altDialogMode();
    const panels = state._altTextPanels || [];
    const order = altPanelReadingOrder(panels, state.readingDirection);
    if (mode === 'panels' && !panels.length) {
      if (status) status.textContent = 'Sem quadros conhecidos nesta página: use a descrição da página inteira.';
      return;
    }
    if (mode === 'panels' && panels.length > 16) {
      if (status) status.textContent = 'A autogeração por quadro aceita até 16 quadros por vez (esta página tem ' + panels.length + '). Descreva manualmente ou gere pela página inteira.';
      return;
    }
    state._altAiBusy = true;
    window.edRefreshAltAiButton();
    if (status) status.textContent = 'Gerando rascunho… (local/grátis primeiro; pode demorar)';
    try {
      if (state.joined) await window.edUnjoinSpread({ silent: true });
      const flat = idx === state.activePage
        ? flattenToCanvas()
        : await flattenPayloadToCanvas(entry.payload);
      const images = mode === 'panels'
        ? order.map(panelIdx => altAiImageDataUrl(flat, panels[panelIdx].bounds))
        : [altAiImageDataUrl(flat, null)];
      const resp = await fetch('/api/editor/alt-text-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          direction: state.readingDirection,
          panel_count: mode === 'panels' ? panels.length : 0,
          images,
          ai_disabled: !!(window.btAiDisabled && window.btAiDisabled()),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.message || ('HTTP ' + resp.status));
      // Rascunho editável: preenche os campos, NÃO salva nada.
      if (mode === 'panels') {
        const draft = Array.isArray(data.panels) ? data.panels : [];
        if (draft.length !== panels.length) throw new Error('A IA devolveu ' + draft.length + ' descrição(ões) para ' + panels.length + ' quadro(s); nada foi alterado.');
        document.querySelectorAll('#ed-alt-text-panels textarea').forEach(field => {
          const panelIdx = Number(field.dataset.panelIndex);
          const pos = order.indexOf(panelIdx);
          if (pos >= 0) field.value = normalizeAltText(draft[pos]).slice(0, 5000);
        });
      } else {
        const ta = $('ed-alt-text-input');
        if (ta) ta.value = normalizeAltText(data.alt_text);
      }
      if (status) status.textContent = '✨ Rascunho gerado' + (data.provider ? ' por ' + data.provider + (data.model ? ' (' + data.model + ')' : '') : '')
        + '. Revise/edite e clique em Salvar descrição — nada foi salvo ainda.';
    } catch (e) {
      if (status) status.textContent = '⚠ Não deu para gerar o rascunho: ' + (e.message || e)
        + ' Seu texto manual continua como estava.';
    } finally {
      state._altAiBusy = false;
      window.edRefreshAltAiButton();
    }
  };

  function renderPagesStrip() {
    const tabs = $('ed-pages-tabs');
    if (!tabs) return;
    ensureDefaultPage();
    state.selectedPages = (state.selectedPages || []).filter(i => i >= 0 && i < state.pages.length);
    // Com 3 ou mais selecionadas não dá para marcar (só 2 por vez): a
    // seleção NÃO é cortada em silêncio — as molduras das selecionadas
    // ficam âmbar e o botão SOME (não fica desabilitado visível); a
    // moldura âmbar com o tooltip é o aviso.
    const tooMany = state.selectedPages.length >= 3;
    const metas = state.pages.map(e => e.meta);
    // A moldura vermelha NÃO é permanente: um par marcado numa posição
    // com a paridade quebrada não fica vermelho parado na faixa — o
    // vermelho só aparece na TENTATIVA de arrastar o par para uma posição
    // que quebraria ele na impressão (startPageDrag/edMovePage, com
    // wouldBreakMarkedSpread). O par inválido continua sendo avisado
    // por escrito na exportação e na Visualizar impressão
    // (markedSpreadWarnings), sem bloquear em silêncio.
    // Par candidato (selecionado) inválido: só o tooltip do botão
    // "Marcar como página dupla" lista os motivos — sem moldura vermelha.
    let selReasons = [];
    if (state.selectedPages.length === 2) {
      const v = spreadPairValidation(metas, state.selectedPages[0], state.selectedPages[1], state.readingDirection);
      if (!v.valid) selReasons = v.reasons;
    }
    tabs.innerHTML = '';
    // Indicador discreto de descrição: só aparece quando alguma página
    // já tem texto alternativo (quem não usa não é punido com selo em
    // tudo). Com descrição: selo ALT cheio; sem: selo ALT vazado.
    const anyAltText = metas.some(m => pageAltText(m));
    state.pages.forEach((e, i) => {
      const b = document.createElement('button');
      b.className = 'ed-page-tab' + (i === state.activePage ? ' active' : '');
      const isMarked = spreadPairPartner(metas, i) != null;
      const isSelected = state.selectedPages.includes(i);
      const border = (tooMany && isSelected ? '2px solid #dd6b20'
        : (isMarked ? '2px solid var(--accent)' : '1px solid ' + (i === state.activePage ? 'var(--accent)' : 'var(--border)')));
      b.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:2px;padding:4px;background:var(--panel-alt);border:' + border + ';border-radius:6px;cursor:pointer;flex-shrink:0' + (isSelected ? ';outline:2px solid #2b6cb0;outline-offset:1px' : '');
      b.dataset.idx = String(i);
      let title = (e.meta.title || ('Página ' + (i + 1))) + ' — arraste para reordenar (tal como as layers)';
      if (isMarked) {
        const p = spreadPairPartner(metas, i);
        title += ' — ⧉ Dupla fixa com a página ' + (p + 1) + ': arrastar puxa as duas juntas, na mesma ordem';
      }
      if (e.meta.is_cover_front) title += ' — Capa: fica no começo do livro, não dá para arrastar para o miolo';
      if (e.meta.is_cover_back) title += ' — Contracapa: fica no fim do livro, não dá para arrastar para o miolo';
      if (e.meta.is_spine) title += ' — Lombada: tira da encadernação, depois da contracapa, fora da numeração do miolo; botão direito tem "Recalcular largura da lombada"';
      if (tooMany && isSelected) title += ' — ⚠ ' + state.selectedPages.length + ' páginas selecionadas: só dá para marcar 2 por vez como dupla (Ctrl+clique numa selecionada para tirar da seleção)';
      if (isSelected) title += ' — selecionada para marcar como dupla (Ctrl+clique para selecionar outra)';
      b.title = title;
      b.onclick = ev => window.edSelectPageTab(i, ev);
      b.ondblclick = ev => { ev.preventDefault(); window.edRenamePage(i); };
      b.onkeydown = ev => {
        if (ev.key === 'F2') { ev.preventDefault(); window.edRenamePage(i); }
        else if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
          ev.preventDefault();
          const r = b.getBoundingClientRect();
          showPageContextMenu({ preventDefault() {}, clientX: r.left, clientY: r.bottom }, i);
        }
      };
      b.onpointerdown = ev => startPageDrag(ev, i, b);
      // Botão direito: menu de contexto com as ações desta página.
      b.oncontextmenu = ev => showPageContextMenu(ev, i);
      const thumb = document.createElement('img');
      thumb.alt = '';
      thumb.style.cssText = 'width:64px;height:96px;object-fit:contain;background:#fff;border-radius:3px;display:block';
      // Dirty vence thumb antigo: abrir outro arquivo/editar na mesma
      // pagina nao pode manter a miniatura da imagem anterior.
      if (i === state.activePage && state._thumbDirty && !state.joined) {
        e.thumb = pageThumbDataUrl();
        state._thumbDirty = false;
      }
      if (e.thumb) thumb.src = e.thumb;
      const lbl = document.createElement('span');
      lbl.style.cssText = 'font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:76px';
      const grip = document.createElement('span');
      grip.className = 'ed-page-drag';
      grip.textContent = '⠿ ';
      grip.title = 'Arrastar para reordenar (no toque, arraste por aqui)';
      lbl.append(grip, document.createTextNode(`${i + 1} · ${e.meta.title || 'Página'}` + (isMarked ? ' ⧉' : '') + (e.meta.is_cover_front ? ' 📕' : '') + (e.meta.is_cover_back ? ' 📗' : '') + (e.meta.is_spine ? ' 📏' : '') + (e.meta.is_alert ? ' ⚠' : '')));
      if (e.meta.is_alert) b.title = (b.title || '') + ' — ⚠ Página de alerta (fora da numeração do miolo; edite a arte ou remova pelo botão "⚠ Página de alerta")';
      const linkLabel = btmaskPageLinkLabel(e.meta);
      const linkPlan = btmaskNameLinkPlan(metas, i,
        window.BtVtuberMask && window.BtVtuberMask.EXPRESSION_DEFS);
      const linkConflict = linkPlan.recognized && linkPlan.conflictIdx >= 0;
      if (linkLabel) b.title += ' — 🎭 Vinculada ao humor "' + linkLabel + '" do .btmask';
      if (linkConflict) b.title += ' — ⚠ Nome reconhece "' + linkPlan.recognized.label +
        '", já vinculado à página ' + (linkPlan.conflictIdx + 1) + '; esta página não sobrescreve o slot';
      b.title += ' — duplo clique ou F2 renomeia';
      b.title += pageAltText(e.meta)
        ? ' — 💬 Com texto alternativo (botão direito: "Texto alternativo…")'
        : ' — Sem texto alternativo (botão direito: "Texto alternativo…")';
      b.setAttribute('aria-label', pageAccessibleName(metas, i));
      if (i === state.activePage) b.setAttribute('aria-current', 'page');
      b.append(thumb, lbl);
      if (linkLabel || linkConflict) {
        const badge = document.createElement('span');
        badge.className = 'ed-page-btmask-badge';
        badge.style.cssText = 'font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:76px';
        badge.textContent = linkConflict ? '⚠ ' + linkPlan.recognized.label
          : '🎭 ' + linkLabel;
        badge.setAttribute('aria-hidden', 'true');
        b.appendChild(badge);
      }
      if (anyAltText) {
        const badge = document.createElement('span');
        badge.className = 'ed-page-alt-badge' + (pageAltText(e.meta) ? '' : ' is-missing');
        badge.textContent = 'ALT';
        badge.setAttribute('aria-hidden', 'true');
        b.appendChild(badge);
      }
      tabs.appendChild(b);
    });
    syncReadingDirectionControls();
    // Botão "Marcar como página dupla": com exatamente 2 selecionadas
    // aparece habilitado; com 3 ou mais SOME (a moldura âmbar é o aviso);
    // com 0 ou 1, some. O estado vem de markSpreadButtonState.
    // (Regra do Fausto: clicou num terceiro, some a opção de linkar.)
    const markBtn = $('ed-mark-spread-btn');
    if (markBtn) {
      const btnState = markSpreadButtonState(state.selectedPages.length);
      if (btnState.visible) {
        const [a, bb] = state.selectedPages;
        const already = state.selectedPages.length === 2
          ? markedSpreadPairs(metas).find(p => p.left === Math.min(a, bb) && p.right === Math.max(a, bb))
          : null;
        markBtn.style.display = '';
        markBtn.disabled = btnState.disabled;
        markBtn.textContent = already ? '⧉ Desmarcar dupla' : '⧉ Marcar como página dupla';
        markBtn.title = already
          ? 'Desfaz a dupla fixa das páginas ' + (Math.min(a, bb) + 1) + ' e ' + (Math.max(a, bb) + 1) + ' — voltam ao normal.'
          : (selReasons.length
            ? 'Par inválido: ' + selReasons.join(' ')
            : 'Marca as páginas ' + (Math.min(a, bb) + 1) + ' e ' + (Math.max(a, bb) + 1) + ' como um spread fixo (fica gravado no .btpic v2).');
        // A ordem do clique não importa: o par é ordenado pela ordem do documento.
      } else {
        markBtn.style.display = 'none';
        markBtn.disabled = false;
      }
    }
    const count = $('ed-pages-count');
    if (count) count.textContent = state.pages.length > 1 ? `${state.pages.length} páginas` : '';
    syncJoinButton();
    updateCurrentPageLabel();
  }

  window.edAddLayer = function () {
    pushUndo();
    const l = createLayer('Camada ' + (state.layers.length + 1), state.w, state.h);
    state.layers.splice(state.activeLayer + 1, 0, l);
    state.activeLayer += 1;
    renderLayersList();
    renderAll();
  };

  window.edDupLayer = function () {
    if (!curLayer()) return;
    duplicateLayerAt(state.activeLayer);
  };

  window.edMergeDown = function () {
    if (state.activeLayer <= 0) return;
    pushUndo();
    const top = state.layers[state.activeLayer];
    const bot = state.layers[state.activeLayer - 1];
    bot.ctx.save();
    bot.ctx.globalAlpha = top.opacity;
    bot.ctx.drawImage(top.canvas, 0, 0);
    bot.ctx.restore();
    state.layers.splice(state.activeLayer, 1);
    state.activeLayer -= 1;
    renderLayersList();
    renderAll();
  };

  function mergeLayerSubset(predicate, mergedName) {
    const picked = state.layers.filter(l => !l.isGroup && predicate(l));
    if (picked.length < 2) {
      alert('É necessário pelo menos 2 camadas correspondentes para mesclar.');
      return;
    }
    pushUndo();
    const out = createLayer(mergedName, state.w, state.h);
    const panelOwner = picked.find(l => l.panelPoly);
    if (panelOwner) {
      out.panelPoly = panelOwner.panelPoly.map(p => [p[0], p[1]]);
      out.panelOverflow = !!panelOwner.panelOverflow;
      out.panelHiddenFrame = !!panelOwner.panelHiddenFrame;
    }
    picked.forEach(l => {
      const rp = resolveLayerProps(l);
      out.ctx.save();
      out.ctx.globalAlpha = rp.opacity;
      out.ctx.globalCompositeOperation = l.blend || 'source-over';
      if (rp.panelPoly && !rp.panelOverflow) {
        out.ctx.beginPath();
        rp.panelPoly.forEach(([px, py], k) => { if (k === 0) out.ctx.moveTo(px, py); else out.ctx.lineTo(px, py); });
        out.ctx.closePath();
        out.ctx.clip();
      }
      out.ctx.drawImage(l.canvas, 0, 0);
      out.ctx.restore();
    });
    const firstIdx = state.layers.findIndex(l => picked.includes(l));
    const remaining = state.layers.filter(l => !picked.includes(l));
    remaining.splice(Math.min(firstIdx, remaining.length), 0, out);
    state.layers = remaining;
    state.activeLayer = state.layers.indexOf(out);
    renderLayersList();
    renderAll();
  }

  window.edMergeVisible = function () {
    mergeLayerSubset(l => { const rp = resolveLayerProps(l); return rp.visible && !rp.isRef; }, 'Camadas visíveis');
  };

  window.edMergeLinked = function () {
    mergeLayerSubset(l => !!l.linked, 'Camadas vinculadas');
  };

  window.edSetLayerOpacity = function (val) {
    const cur = curLayer();
    if (!cur) return;
    cur.opacity = Math.max(0, Math.min(1, parseInt(val, 10) / 100));
    state._thumbDirty = true;
    const pct = Math.round(cur.opacity * 100) + '%';
    $('ed-op-lbl').textContent = pct;
    const badge = document.querySelector(`.ed-layer-op[data-layer-idx="${state.activeLayer}"]`);
    if (badge) badge.textContent = pct;
    renderAll();
  };

  window.edSetLayerBlend = function (val) {
    const cur = curLayer();
    if (!cur) return;
    cur.blend = val || 'source-over';
    state._thumbDirty = true;
    renderAll();
  };

  // ---------------- Desenho & Remoção de Fundo ----------------
  // Toque do pincel: o desenho vem do motor compartilhado (ui/brush_engine.js), igual nos outros editores.
  function brushOpts(tool, size, color) {
    const isErase = tool === 'eraser' || state.paintTransparent;
    const shape = state.shape || 'square';
    // Pressão da caneta (mesa): só modula com pointerType 'pen' real; mouse/toque intactos.
    const pen = window.BtBrush && window.BtBrush.mapPressure
      ? window.BtBrush.mapPressure({ size, opacity: Math.max(0.05, Math.min(1, (Number($('ed-brush-op')?.value) || 100) / 100)) }, state.penSample)
      : { size, opacity: Math.max(0.05, Math.min(1, (Number($('ed-brush-op')?.value) || 100) / 100)) };
    return {
      size: pen.size, color,
      opacity: pen.opacity,
      shape: shape === 'custom' ? 'tip' : shape,
      erase: isErase && tool !== 'clone',
      pixel: true,
      spray: tool === 'spray' ? { rand: !!$('ed-spray-rand')?.checked, angle: Number($('ed-spray-ang')?.value) || 0, dist: Number($('ed-spray-dist')?.value) || 35 } : null,
      clone: tool === 'clone' ? state.cloneJob : null,
      stroke: state.brushStroke || null,
    };
  }

  function drawStamp(ctx, x, y, tool, size, color) {
    if (!window.BtBrush) { if (window.setStatus) setStatus('⚠ ui/brush_engine.js não carregou — reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    if (tool === 'clone' && !state.cloneJob) return;
    window.BtBrush.stamp(ctx, x, y, brushOpts(tool, size, color));
  }

  // Um ponto do traço: respeita o espaçamento da ponta e depois aplica as simetrias do editor.
  function paintStrokePoint(ctx, x, y, col) {
    if (window.BtBrush && !window.BtBrush.gate(state.brushStroke, x, y, brushOpts(state.tool, state.size, col))) return;
    applySymmetry(x, y, (px, py) => drawStamp(ctx, px, py, state.tool, state.size, col));
  }

  // ---------------- Carimbo de clonagem ----------------
  // Alt+clique (ou o botão "🎯 Origem" e um clique) marca a origem; ao pintar, copia dali com a ponta atual.
  function startCloneStroke(pt) {
    if (!state.cloneSrc) return false;
    const aligned = $('ed-clone-aligned') ? $('ed-clone-aligned').checked : true;
    if (!aligned || !state.cloneOffset) state.cloneOffset = { x: state.cloneSrc.x - pt.x, y: state.cloneSrc.y - pt.y };
    const all = ($('ed-clone-sample')?.value || 'layer') === 'all';
    const l = curLayer();
    const src = all ? flattenToCanvas() : (() => { const c = document.createElement('canvas'); c.width = state.w; c.height = state.h; c.getContext('2d').drawImage(l.canvas, 0, 0); return c; })();
    state.cloneJob = { src, ox: state.cloneOffset.x, oy: state.cloneOffset.y };
    return true;
  }
  window.edCloneSetSourceMode = function () {
    state.clonePickNext = true;
    if (window.setStatus) setStatus('🎯 Clique na imagem para marcar a ORIGEM do carimbo (no computador também dá para usar Alt+clique).');
  };

  function mirrorShapePoint(x, y) {
    // Na Junta a simetria fica suspensa: o espelho é por página e o centro
    // do canvas junto não é o centro de nenhuma das duas — espelhar ali
    // pintaria no lugar errado. Desuna para voltar a usar a simetria.
    if (state.joined) return [[x, y]];
    const out = [[x, y]];
    if (state.sym && state.sym.mode !== 'off') {
      const { cx, cy } = getSymOrigin();
      symmetryPoints(x, y, state.sym.mode, cx, cy, state.sym.angle).forEach(p => out.push(p));
    }
    // Espelhos legados na borda do canvas (checkboxes Espelho X/Y): somam-se
    // ao modo de simetria, como antes.
    const sx = $('ed-sym-x') && $('ed-sym-x').checked;
    const sy = $('ed-sym-y') && $('ed-sym-y').checked;
    if (sx) out.push([state.w - 1 - x, y]);
    if (sy) out.push([x, state.h - 1 - y]);
    if (sx && sy) out.push([state.w - 1 - x, state.h - 1 - y]);
    return out;
  }

  function applySymmetry(x, y, fn) {
    const pts = mirrorShapePoint(x, y);
    const seen = new Set();
    pts.forEach(([px, py]) => {
      const k = px + ',' + py;
      if (!seen.has(k)) { seen.add(k); fn(px, py); }
    });
  }

  function drawLinePoints(x0, y0, x1, y1, cb) {
    let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    let dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      cb(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  function colorDist(d, idx, r, g, b, a) {
    return Math.abs(d[idx] - r) + Math.abs(d[idx + 1] - g) + Math.abs(d[idx + 2] - b) + Math.abs(d[idx + 3] - a);
  }

  function floodAction(startX, startY, eraseMode) {
    const l = curLayer();
    if (!l) return;
    const w = state.w, h = state.h;
    if (startX < 0 || startY < 0 || startX >= w || startY >= h) return;
    const img = l.ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const i0 = (startY * w + startX) * 4;
    const sr = d[i0], sg = d[i0 + 1], sb = d[i0 + 2], sa = d[i0 + 3];
    const [tr, tg, tb, ta] = eraseMode ? [0, 0, 0, 0] : hexToRgba($('ed-color').value);
    if (!eraseMode && sr === tr && sg === tg && sb === tb && sa === ta) return;
    if (eraseMode && sa === 0) return;

    const tol = state.tol * 3;
    const visited = new Uint8Array(w * h);
    const stack = [startX, startY];
    while (stack.length) {
      const y = stack.pop();
      const x = stack.pop();
      const p = y * w + x;
      if (visited[p]) continue;
      const idx = p * 4;
      if (colorDist(d, idx, sr, sg, sb, sa) > tol) continue;
      visited[p] = 1;
      d[idx] = tr; d[idx + 1] = tg; d[idx + 2] = tb; d[idx + 3] = ta;
      if (x > 0) stack.push(x - 1, y);
      if (x + 1 < w) stack.push(x + 1, y);
      if (y > 0) stack.push(x, y - 1);
      if (y + 1 < h) stack.push(x, y + 1);
    }
    l.ctx.putImageData(img, 0, 0);
  }

  window.edRemoveBgCorners = function () {
    const l = curLayer();
    if (!l) return;
    pushUndo();
    [[0, 0], [state.w - 1, 0], [0, state.h - 1], [state.w - 1, state.h - 1]].forEach(([cx, cy]) => {
      floodAction(cx, cy, true);
    });
    renderAll();
  };

  function clearColorOnLayer(l, hexColor) {
    const [tr, tg, tb] = hexToRgba(hexColor);
    const tol = state.tol * 3;
    const img = l.ctx.getImageData(0, 0, state.w, state.h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 0 && Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) <= tol) {
        d[i + 3] = 0;
      }
    }
    l.ctx.putImageData(img, 0, 0);
  }

  window.edRemoveSelectedColor = function () {
    const l = curLayer();
    if (!l) return;
    pushUndo();
    clearColorOnLayer(l, $('ed-color').value);
    renderAll();
  };

  window.edSwapColors = function () {
    const c1 = $('ed-color'), c2 = $('ed-color2');
    if (!c1 || !c2) return;
    const tmp = c1.value;
    c1.value = c2.value;
    c2.value = tmp;
    edSyncHexFromColor();
    edUpdatePendingStyle();
  };

  window.edResetBWColors = function () {
    const c1 = $('ed-color'), c2 = $('ed-color2');
    if (c1) c1.value = '#000000';
    if (c2) c2.value = '#ffffff';
    edSyncHexFromColor();
    edUpdatePendingStyle();
  };

  window.edToggleTranspPaint = function () {
    state.paintTransparent = !state.paintTransparent;
    $('ed-btn-transp-use')?.classList.toggle('on', state.paintTransparent);
    edUpdatePendingStyle();
    if (window.setStatus) setStatus(state.paintTransparent ? 'Modo cor transparente ativo: ferramentas pintam transparente.' : 'Modo cor transparente desativado.');
  };

  window.edOnTranspDialChange = function (val) {
    if ($('ed-transp-hex')) $('ed-transp-hex').value = val;
    edApplyTranspColor(false);
  };

  window.edOnTranspHexInput = function (val) {
    const v = (val || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      if ($('ed-transp-color')) $('ed-transp-color').value = v.toLowerCase();
      edApplyTranspColor(false);
    }
  };

  window.edApplyTranspColor = function (allLayers) {
    const keyHex = $('ed-transp-color')?.value || '#ff00ff';
    pushUndo();
    const targets = allLayers ? state.layers : [curLayer()].filter(Boolean);
    targets.forEach(l => clearColorOnLayer(l, keyHex));
    renderAll();
  };

  // ---------------- Renderização (Canvas + Grade + Régua + Retícula) ----------------
  // ---------------- Sangria e marcações ----------------
  // Geometria em px de tela (canvas): origem 0 na linha de corte.
  // Canvas de trabalho = papel + 2*bleed; o corte é o retângulo exato do papel.
  function marksGeom() {
    const meta = curPageMeta() || {};
    const dpi = meta.dpi || DEFAULT_DPI;
    const bleedMm = (meta.bleed && meta.bleed.enabled) ? Math.max(0, Math.min(10, Number(meta.bleed.mm) || 0)) : 0;
    const bleedPx = mmToPx(bleedMm, dpi);
    const cut = { x: bleedPx, y: bleedPx, w: Math.max(0, state.w - 2 * bleedPx), h: Math.max(0, state.h - 2 * bleedPx) };
    const safePx = mmToPx(SAFE_INSET_MM, dpi);
    const safe = { x: cut.x + safePx, y: cut.y + safePx, w: Math.max(0, cut.w - 2 * safePx), h: Math.max(0, cut.h - 2 * safePx) };
    const numW = mmToPx(NUMBERING_MM.w, dpi), numH = mmToPx(NUMBERING_MM.h, dpi);
    const num = {
      x: cut.x + (cut.w - numW) / 2,
      y: cut.y + cut.h - mmToPx(NUMBERING_MM.bottomOffset, dpi) - numH,
      w: numW, h: numH,
    };
    return { dpi, bleedMm, bleedPx, cut, safe, num, mmPx: dpi / 25.4 };
  }
  function marksLayerWanted() {
    const m = curPageMeta();
    return !!(m && ((m.marks && m.marks.enabled) || (m.bleed && m.bleed.enabled)));
  }
  function getMarksLayer() { return state.layers.find(l => l.kind === 'bleed-marks') || null; }
  // Camada de referência paramétrica: isRef, kind 'bleed-marks', SEM raster próprio.
  // Não entra no .btpic como pixels — viaja como metadados da página (page.marks/page.bleed).
  function syncMarksLayer() {
    ensureDefaultPage();
    const meta = curPageMeta();
    const want = marksLayerWanted();
    const ex = getMarksLayer();
    if (want && !ex) {
      const ml = createLayer('📐 Sangria & Marcações', state.w, state.h);
      ml.isRef = true;
      ml.kind = 'bleed-marks';
      ml.visible = !!(meta.marks && meta.marks.enabled);
      state.layers.push(ml);
    } else if (!want && ex) {
      const idx = state.layers.indexOf(ex);
      state.layers.splice(idx, 1);
      if (state.activeLayer > idx) state.activeLayer -= 1;
      state.activeLayer = Math.max(0, Math.min(state.activeLayer, state.layers.length - 1));
    } else if (ex && meta) {
      ex.visible = !!(meta.marks && meta.marks.enabled);
    }
  }
  // Desenha as marcações em coordenadas de canvas (px). `u` = px de tela por px de
  // canvas (zoom no palco, 1 no flatten): linhas ficam com espessura constante na tela.
  function drawBleedMarksOn(ctx, u) {
    const meta = curPageMeta() || {};
    const g = marksGeom();
    const lw = v => Math.max(0.5, v / (u || 1));
    const showMarks = !!(meta.marks && meta.marks.enabled);
    const showBleed = g.bleedMm > 0;
    if (!showMarks && !showBleed) return;
    ctx.save();
    // Faixa de sangria (fora do corte)
    if (showBleed) {
      ctx.fillStyle = 'rgba(255,0,255,0.07)';
      ctx.fillRect(0, 0, state.w, g.cut.y);
      ctx.fillRect(0, g.cut.y + g.cut.h, state.w, state.h - g.cut.y - g.cut.h);
      ctx.fillRect(0, g.cut.y, g.cut.x, g.cut.h);
      ctx.fillRect(g.cut.x + g.cut.w, g.cut.y, state.w - g.cut.x - g.cut.w, g.cut.h);
    }
    if (!showMarks) { ctx.restore(); return; }
    // Linha de corte (retângulo exato do papel)
    ctx.strokeStyle = '#ff00ff';
    ctx.lineWidth = lw(1.5);
    ctx.setLineDash([6 / (u || 1), 4 / (u || 1)]);
    ctx.strokeRect(g.cut.x, g.cut.y, g.cut.w, g.cut.h);
    ctx.setLineDash([]);
    // Marcas de corte nos 4 cantos (~5 mm de comprimento, ~3 mm afastadas do corte)
    const len = mmToPx(5, g.dpi), off = mmToPx(3, g.dpi);
    ctx.strokeStyle = '#ff00ff';
    ctx.lineWidth = lw(1.5);
    ctx.beginPath();
    [[g.cut.x, g.cut.y, -1, -1], [g.cut.x + g.cut.w, g.cut.y, 1, -1],
     [g.cut.x, g.cut.y + g.cut.h, -1, 1], [g.cut.x + g.cut.w, g.cut.y + g.cut.h, 1, 1]].forEach(([cx, cy, sx, sy]) => {
      ctx.moveTo(cx + sx * off, cy);
      ctx.lineTo(cx + sx * (off + len), cy);
      ctx.moveTo(cx, cy + sy * off);
      ctx.lineTo(cx, cy + sy * (off + len));
    });
    ctx.stroke();
    // Caixa de Desenho (recuo de 10 mm para texto/balões)
    if (g.safe.w > 0 && g.safe.h > 0) {
      ctx.strokeStyle = '#29adff';
      ctx.lineWidth = lw(1);
      ctx.setLineDash([5 / (u || 1), 4 / (u || 1)]);
      ctx.strokeRect(g.safe.x, g.safe.y, g.safe.w, g.safe.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#29adff';
      ctx.font = `${Math.max(8, mmToPx(3, g.dpi))}px monospace`;
      ctx.fillText('Caixa de Desenho', g.safe.x + 2, g.safe.y + mmToPx(3.5, g.dpi));
    }
    // Área de numeração no rodapé: "Página X de Y" (só o miolo, na ordem de
    // leitura; capa, contracapa e alerta não têm número — mostram o nome)
    const _numLabel = pageNumberLabel(state.pages.map(e => e.meta), state.activePage);
    const label = _numLabel || pageDisplayName(state.pages.map(e => e.meta), state.activePage);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillRect(g.num.x, g.num.y, g.num.w, g.num.h);
    ctx.strokeStyle = '#ff00ff';
    ctx.lineWidth = lw(1);
    ctx.setLineDash([4 / (u || 1), 3 / (u || 1)]);
    ctx.strokeRect(g.num.x, g.num.y, g.num.w, g.num.h);
    ctx.setLineDash([]);
    ctx.fillStyle = '#111111';
    ctx.font = `${Math.max(8, mmToPx(4, g.dpi))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, g.num.x + g.num.w / 2, g.num.y + g.num.h / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }
  function drawBleedMarksOverlay(ctx, ox, oy) {
    if (!marksLayerWanted()) return;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(state.zoom, state.zoom);
    drawBleedMarksOn(ctx, state.zoom);
    ctx.restore();
  }

  function drawRulers(vpW, vpH) {
    const rb = $('ed-ruler-bottom');
    const rr = $('ed-ruler-right');
    if (!state.opts.ruler) {
      if (rb) rb.style.display = 'none';
      if (rr) rr.style.display = 'none';
      return;
    }
    if (rb) rb.style.display = '';
    if (rr) rr.style.display = '';
    const rt = $('ed-ruler-top');
    const rl = $('ed-ruler-left');
    if (!rt || !rl) return;
    rt.width = vpW; rt.height = 22;
    rl.width = 22; rl.height = vpH;
    if (rb) { rb.width = vpW; rb.height = 22; }
    if (rr) { rr.width = 22; rr.height = vpH; }

    // Modo papel: régua milimetrada nos 4 lados, origem 0 na linha de corte,
    // tiques a cada 1 mm e rótulos a cada 10 mm (a sangria aparece em mm negativos).
    const meta = curPageMeta();
    const paperMode = !!(meta && meta.paper && PAPER_PRESETS[meta.paper]);
    if (paperMode) {
      drawMmRulers(vpW, vpH, rt, rl, rb, rr);
      return;
    }

    let step = 1;
    const pxPerUnit = state.zoom;
    if (pxPerUnit < 4) step = 32;
    else if (pxPerUnit < 8) step = 16;
    else if (pxPerUnit < 18) step = 8;
    else if (pxPerUnit < 32) step = 4;

    const ct = rt.getContext('2d');
    ct.fillStyle = '#171a21';
    ct.fillRect(0, 0, vpW, 22);
    ct.strokeStyle = '#4b5563';
    ct.fillStyle = '#9aa4b2';
    ct.font = '10px monospace';
    for (let x = 0; x <= state.w; x += step) {
      const sx = Math.round(state.panX + x * state.zoom) + 0.5;
      if (sx < 0 || sx > vpW) continue;
      ct.beginPath(); ct.moveTo(sx, 14); ct.lineTo(sx, 22); ct.stroke();
      ct.fillText(String(x), sx + 2, 11);
    }
    if (state.cursor.inside) {
      const cx = state.panX + (state.cursor.x + 0.5) * state.zoom;
      ct.fillStyle = 'rgba(245, 166, 35, 0.85)';
      ct.fillRect(cx - 1, 0, 2, 22);
    }

    const cl = rl.getContext('2d');
    cl.fillStyle = '#171a21';
    cl.fillRect(0, 0, 22, vpH);
    cl.strokeStyle = '#4b5563';
    cl.fillStyle = '#9aa4b2';
    cl.font = '9px monospace';
    for (let y = 0; y <= state.h; y += step) {
      const sy = Math.round(state.panY + y * state.zoom) + 0.5;
      if (sy < 0 || sy > vpH) continue;
      cl.beginPath(); cl.moveTo(14, sy); cl.lineTo(22, sy); cl.stroke();
      cl.fillText(String(y), 2, sy + 9);
    }
    if (state.cursor.inside) {
      const cy = state.panY + (state.cursor.y + 0.5) * state.zoom;
      cl.fillStyle = 'rgba(245, 166, 35, 0.85)';
      cl.fillRect(0, cy - 1, 22, 2);
    }
  }

  // Réguas milimetradas nos 4 lados (modo papel). Origem 0 na linha de corte.
  function drawMmRulers(vpW, vpH, rt, rl, rb, rr) {
    const g = marksGeom();
    const mmPx = g.mmPx; // px de canvas por mm
    const pxPerMm = mmPx * state.zoom; // px de tela por mm
    const stepMm = pxPerMm < 3 ? 10 : pxPerMm < 6 ? 5 : 1;
    const bg = '#171a21', fg = '#9aa4b2', ln = '#4b5563', cutCol = '#ff00ff';
    const paint = (cv, horizontal, fromTop) => {
      if (!cv) return;
      const c = cv.getContext('2d');
      const W = cv.width, H = cv.height;
      c.fillStyle = bg;
      c.fillRect(0, 0, W, H);
      c.strokeStyle = ln;
      c.fillStyle = fg;
      c.font = '10px monospace';
      const totalMm = horizontal ? (state.w / mmPx) : (state.h / mmPx);
      const cutOff = horizontal ? g.cut.x : g.cut.y; // px de canvas onde começa o corte
      for (let m = -Math.ceil(g.bleedMm); m <= totalMm; m += stepMm) {
        const cp = cutOff + m * mmPx; // px de canvas
        const sp = Math.round((horizontal ? state.panX : state.panY) + cp * state.zoom) + 0.5;
        const lim = horizontal ? vpW : vpH;
        if (sp < 0 || sp > lim) continue;
        const isCut = m === 0;
        const isLabel = m % 10 === 0;
        const tickLen = isCut ? 22 : isLabel ? 14 : (m % 5 === 0 ? 10 : 6);
        c.strokeStyle = isCut ? cutCol : ln;
        c.beginPath();
        if (horizontal) { c.moveTo(sp, fromTop ? 22 : 0); c.lineTo(sp, fromTop ? 22 - tickLen : tickLen); }
        else { c.moveTo(fromTop ? 22 : 0, sp); c.lineTo(fromTop ? 22 - tickLen : tickLen, sp); }
        c.stroke();
        if (isLabel) {
          c.fillStyle = isCut ? cutCol : fg;
          if (horizontal) c.fillText(String(m), sp + 2, fromTop ? 11 : 11);
          else c.fillText(String(m), 2, sp + 3);
          c.fillStyle = fg;
        }
      }
    };
    paint(rt, true, true);   // topo: tiques para baixo
    paint(rb, true, false);  // base: tiques para cima
    paint(rl, false, true);  // esquerda: tiques para a direita
    paint(rr, false, false); // direita: tiques para a esquerda
    // Cursor nas réguas
    if (state.cursor.inside) {
      const cx = state.panX + (state.cursor.x + 0.5) * state.zoom;
      const cy = state.panY + (state.cursor.y + 0.5) * state.zoom;
      const ct = rt.getContext('2d');
      ct.fillStyle = 'rgba(245, 166, 35, 0.85)';
      ct.fillRect(cx - 1, 0, 2, 22);
      const cl = rl.getContext('2d');
      cl.fillStyle = 'rgba(245, 166, 35, 0.85)';
      cl.fillRect(0, cy - 1, 22, 2);
    }
  }

  // Guias dos eixos de simetria no palco: linhas finas tracejadas atravessando
  // o canvas + ponto central azul arrastável (move o centro do espelhamento).
  // Desenhadas no canvas do palco (overlay), NUNCA como camada: não entram no
  // flattenToCanvas, no PNG/PDF/PSD nem no .btpic como pixels — igual à Guia 3D
  // e às marcações de sangria (isRef). O toggle "Mostrar guias" (ou o modo
  // 'off') esconde as linhas; o ponto central continua arrastável enquanto o
  // modo estiver ligado.
  function drawSymmetryGuides(ctx, ox, oy, vpW, vpH) {
    if (state.joined) return; // suspensa na Junta, como o espelho (ver mirrorShapePoint)
    if (!state.sym || state.sym.mode === 'off') return;
    if (state.sym.guides === false) return;
    const { cx, cy } = getSymOrigin();
    const sx = ox + cx * state.zoom;
    const sy = oy + cy * state.zoom;
    const span = Math.max(vpW, vpH) * 1.5;
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    symmetryAxisAngles(state.sym.mode, state.sym.angle).forEach(th => {
      const dx = Math.cos(th) * span, dy = Math.sin(th) * span;
      ctx.moveTo(sx - dx, sy - dy);
      ctx.lineTo(sx + dx, sy + dy);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = state.sym.dragging ? '#ffec27' : '#00e5ff';
    ctx.strokeStyle = '#0f1115';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Achatado de um payload de página que NÃO é a ativa (para o spread): cria
  // um canvas temporário sem tocar em state.layers. Devolve Promise<canvas>.
  async function flattenPayloadToCanvas(payload) {
    const w = Math.max(1, payload.w || 32), h = Math.max(1, payload.h || 32);
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const octx = out.getContext('2d');
    octx.fillStyle = '#ffffff'; octx.fillRect(0, 0, w, h);
    octx.imageSmoothingEnabled = false;
    for (const ld of payload.layers || []) {
      if (ld.visible === false) continue;
      if (ld.isRef) continue;
      if (ld.isGuide3D) {
        if (!ld.exportable || !ld.guide3d || !window.EdGuide3D) continue;
        octx.save();
        octx.globalAlpha = ld.opacity != null ? ld.opacity : 1;
        window.EdGuide3D.render(octx, ld.guide3d, w, h, { hideHandles: true });
        octx.restore();
        continue;
      }
      if (ld.isGroup || !ld.data_url) continue;
      await new Promise(res => {
        const im = new Image();
        im.onload = () => {
          octx.save();
          octx.globalAlpha = ld.opacity != null ? ld.opacity : 1;
          octx.globalCompositeOperation = ld.blend || 'source-over';
          if (ld.panelPoly && !ld.panelOverflow) {
            octx.beginPath();
            ld.panelPoly.forEach(([px, py], k) => { if (k === 0) octx.moveTo(px, py); else octx.lineTo(px, py); });
            octx.closePath(); octx.clip();
          }
          octx.drawImage(im, 0, 0, w, h);
          octx.restore();
          res();
        };
        im.onerror = res;
        im.src = ld.data_url;
      });
    }
    return out;
  }
  // Desenha a página seguinte do spread (achatada) + dobra. A página seguinte
  // vive como payload; o achatado é cacheado por página e refeito quando o
  // payload muda (troca de página / salvar). Sem cache pronto, desenha a
  // página em branco e dispara a construção assíncrona.
  // A parceira é o item com index !== activeIndex, não items[1]: no mangá a
  // primeira lida (a ativa) fica à direita, e na dupla marcada a ativa pode
  // ser a segunda do par — items[1] seria a própria ativa e o palco a
  // desenharia nos dois lados.
  function drawSpreadPartner(ctx, layout, vpW, vpH, activeIndex) {
    const item = layout.items.find(i => i.index !== activeIndex) || layout.items[1];
    if (!item) return;
    const entry = state.pages[item.index];
    const sx = state.panX + item.x * state.zoom;
    const sy = state.panY + item.y * state.zoom;
    const sw = item.w * state.zoom, sh = item.h * state.zoom;
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx, sy, sw, sh);
    const flat = entry && entry._spreadFlat && entry._spreadFlatFor === entry.payload ? entry._spreadFlat : null;
    if (flat) ctx.drawImage(flat, sx, sy, sw, sh);
    else if (entry && entry.payload) {
      const payload = entry.payload;
      flattenPayloadToCanvas(payload).then(cv => {
        if (entry.payload === payload) { entry._spreadFlat = cv; entry._spreadFlatFor = payload; renderAll(); }
      }).catch(() => {});
      ctx.fillStyle = '#8b949e';
      ctx.font = '12px monospace';
      ctx.fillText('Carregando página ' + (item.index + 1) + '…', sx + 8, sy + 20);
    }
    ctx.strokeStyle = 'rgba(245, 166, 35, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
    // Dobra no centro do vão, tracejada, com o número da página seguinte.
    const fx = state.panX + layout.foldX * state.zoom;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(fx, state.panY); ctx.lineTo(fx, state.panY + layout.h * state.zoom); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#8b949e';
    ctx.font = '11px monospace';
    ctx.fillText('Página ' + (item.index + 1), sx + 6, sy + sh - 8);
    ctx.restore();
    ctx.restore();
  }

  function renderAll() {
    const vp = $('ed-viewport');
    const disp = $('ed-display');
    if (!vp || !disp) return;
    const rect = vp.getBoundingClientRect();
    const vpW = Math.max(1, Math.floor(rect.width));
    const vpH = Math.max(1, Math.floor(rect.height));
    if (disp.width !== vpW || disp.height !== vpH) {
      disp.width = vpW;
      disp.height = vpH;
    }

    const ctx = disp.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, vpW, vpH);
    if (state.viewRot) { // rotação da vista em volta do centro do palco
      ctx.translate(vpW / 2, vpH / 2);
      ctx.rotate((state.viewRot * Math.PI) / 180);
      ctx.translate(-vpW / 2, -vpH / 2);
    }

    const drawW = state.w * state.zoom;
    const drawH = state.h * state.zoom;
    // Origem da página ATIVA: em spread ela pode estar deslocada em Y se a
    // seguinte for mais alta; o panX/panY é a origem do CONJUNTO, não da página.
    const _origin = activePageOrigin();
    const ox = _origin.x;
    const oy = _origin.y;
    const _layout = _origin.layout;

    // Fundo xadrez (transparência) ou sólido (visão limpa)
    if (state.opts.checker) {
      const cell = Math.max(6, Math.min(16, state.zoom));
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, drawW, drawH);
      ctx.clip();
      ctx.fillStyle = '#222733';
      ctx.fillRect(ox, oy, drawW, drawH);
      ctx.fillStyle = '#2d3343';
      for (let y = 0; y < drawH; y += cell) {
        for (let x = ((Math.floor(y / cell) % 2) * cell); x < drawW; x += cell * 2) {
          ctx.fillRect(ox + x, oy + y, cell, cell);
        }
      }
      ctx.restore();
    } else {
      ctx.fillStyle = '#1b1f29';
      ctx.fillRect(ox, oy, drawW, drawH);
    }

    // Camadas
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    state.layers.forEach((l, idx) => {
      const rp = resolveLayerProps(l);
      if (!rp.visible) return;
      if (!l.isGroup) {
        ctx.save();
        ctx.globalAlpha = rp.opacity;
        ctx.globalCompositeOperation = l.blend || 'source-over';
        if (rp.panelPoly && !rp.panelOverflow) {
          ctx.beginPath();
          rp.panelPoly.forEach(([px, py], k) => {
            const sx = ox + px * state.zoom, sy = oy + py * state.zoom;
            if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
          });
          ctx.closePath();
          ctx.clip();
        }
        if (l.isGuide3D && l.guide3d && window.EdGuide3D) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(ox, oy, drawW, drawH);
          ctx.clip();
          ctx.translate(ox, oy);
          window.EdGuide3D.render(ctx, l.guide3d, drawW, drawH, { hideHandles: idx !== state.activeLayer });
          ctx.restore();
        } else {
          ctx.drawImage(l.canvas, ox, oy, drawW, drawH);
        }
        if (idx === state.activeLayer && state.floatingSel && !state.selDrag) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            state.floatingSel.canvas,
            ox + state.floatingSel.x * state.zoom,
            oy + state.floatingSel.y * state.zoom,
            state.floatingSel.canvas.width * state.zoom,
            state.floatingSel.canvas.height * state.zoom
          );
          ctx.restore();
        }
        if (idx === state.activeLayer && state.selDrag) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            state.selDrag.canvas,
            ox + (state.selDrag.origX + state.selDrag.dx) * state.zoom,
            oy + (state.selDrag.origY + state.selDrag.dy) * state.zoom,
            state.selDrag.canvas.width * state.zoom,
            state.selDrag.canvas.height * state.zoom
          );
          ctx.restore();
        }
        if (idx === state.activeLayer && state.freeTransform) {
          renderFreeTransformPreview(ctx, ox, oy);
        }
        if (idx === state.activeLayer && state.shapePreview) {
          ctx.drawImage(state.shapePreview, ox, oy, drawW, drawH);
        }
        ctx.restore();
      }
      if (l.panelPoly && !l.panelHiddenFrame) {
        ctx.save();
        ctx.beginPath();
        l.panelPoly.forEach(([px, py], k) => {
          const sx = ox + px * state.zoom, sy = oy + py * state.zoom;
          if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.strokeStyle = idx === state.activeLayer ? '#ffc107' : '#000000';
        ctx.lineWidth = idx === state.activeLayer ? 2 : 1.5;
        ctx.stroke();
        ctx.restore();
      }
    });
    ctx.restore();

    // Grade
    if (state.opts.grid) {
      const step = state.opts.gridStep;
      if (step * state.zoom >= 4) {
        ctx.save();
        ctx.strokeStyle = step === 1 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.24)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= state.w; x += step) {
          const px = Math.round(ox + x * state.zoom) + 0.5;
          ctx.moveTo(px, oy); ctx.lineTo(px, oy + drawH);
        }
        for (let y = 0; y <= state.h; y += step) {
          const py = Math.round(oy + y * state.zoom) + 0.5;
          ctx.moveTo(ox, py); ctx.lineTo(ox + drawW, py);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Borda da tela
    ctx.strokeStyle = 'rgba(245, 166, 35, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, drawW, drawH);

    // Página dupla (spread): a página seguinte, achatada, ao lado da ativa,
    // com a dobra no centro. Só visualização — não é editável aqui (clique nela
    // para torná-la a ativa) e não entra na exportação por página.
    // Na Junta a parceira já está nas camadas vivas juntas — não desenha
    // a parceira achatada ao lado (senão ela apareceria duas vezes).
    if (_layout.items.length > 1 && !state.joined) drawSpreadPartner(ctx, _layout, vpW, vpH, state.activePage);

    // Guias de simetria (overlay do palco, nunca viram camada nem exportação)
    drawSymmetryGuides(ctx, ox, oy, vpW, vpH);

    // Retangulo de selecao ativo
    if (state.selection) {
      const sel = state.selection;
      const sx = ox + sel.x * state.zoom;
      const sy = oy + sel.y * state.zoom;
      const sw = sel.w * state.zoom;
      const sh = sel.h * state.zoom;
      ctx.save();
      if (state.selInverted) {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(sx, sy, sw, sh);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
        ctx.strokeStyle = '#00e5ff';
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      ctx.strokeStyle = '#00e5ff';
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      ctx.restore();
    }

    // Selecao poligonal / laco magnetico
    const polyDraw = (state.lassoPts && state.lassoPts.length > 1) ? state.lassoPts : state.polySelection;
    if (polyDraw && polyDraw.length > 1) {
      ctx.save();
      ctx.beginPath();
      polyDraw.forEach((p, k) => {
        const px = ox + p.x * state.zoom, py = oy + p.y * state.zoom;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      if (state.polySelection && polyDraw === state.polySelection) {
        ctx.closePath();
        if (state.selInverted) {
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          ctx.fill();
        }
      }
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      if (state.selInverted && state.polySelection && polyDraw === state.polySelection) {
        ctx.setLineDash([]);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
        ctx.strokeStyle = '#00e5ff';
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
      }
      ctx.restore();
    }

    // Alças da transformação livre / distorção
    if (state.freeTransform) {
      renderFreeTransformHandles(ctx, ox, oy);
    }

    // Alças da forma selecionável antes da ancoragem
    if (state.pendingShape) {
      const box = shapeBounds(state.pendingShape);
      const sx = ox + box.x * state.zoom;
      const sy = oy + box.y * state.zoom;
      const sw = box.w * state.zoom;
      const sh = box.h * state.zoom;
      ctx.save();
      ctx.strokeStyle = '#00e436';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      ctx.setLineDash([]);
      getShapeHandles(state.pendingShape).forEach(h => {
        const hx = ox + h.x * state.zoom;
        const hy = oy + h.y * state.zoom;
        if (h.id === 'rot') {
          ctx.strokeStyle = '#29adff';
          ctx.beginPath();
          ctx.moveTo(sx + sw / 2, sy);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.fillStyle = '#29adff';
          ctx.beginPath();
          ctx.arc(hx, hy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#000000';
          ctx.stroke();
          return;
        }
        ctx.fillStyle = '#ffec27';
        ctx.strokeStyle = '#000000';
        ctx.fillRect(hx - 4, hy - 4, 8, 8);
        ctx.strokeRect(hx - 4, hy - 4, 8, 8);
      });
      ctx.restore();
    }

    // Retícula (eixos centrais + mira do cursor + área do pincel)
    if (state.opts.reticle) {
      ctx.save();
      ctx.strokeStyle = 'rgba(41, 173, 255, 0.32)';
      ctx.setLineDash([4, 4]);
      const midX = Math.round(ox + drawW / 2) + 0.5;
      const midY = Math.round(oy + drawH / 2) + 0.5;
      ctx.beginPath();
      ctx.moveTo(midX, oy); ctx.lineTo(midX, oy + drawH);
      ctx.moveTo(ox, midY); ctx.lineTo(ox + drawW, midY);
      ctx.stroke();
      ctx.setLineDash([]);

      // marcador da origem do carimbo de clonagem (acompanha o pincel enquanto pinta)
      if (state.tool === 'clone' && state.cloneSrc) {
        const off = state.cloneOffset;
        const sp = off && state.cursor.inside ? { x: state.cursor.x + off.x, y: state.cursor.y + off.y } : state.cloneSrc;
        const sx = ox + (sp.x + 0.5) * state.zoom, sy = oy + (sp.y + 0.5) * state.zoom;
        const rr = Math.max(6, state.size * state.zoom / 2);
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.beginPath(); ctx.arc(sx, sy, rr + 1, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2);
        ctx.moveTo(sx - rr - 5, sy); ctx.lineTo(sx + rr + 5, sy);
        ctx.moveTo(sx, sy - rr - 5); ctx.lineTo(sx, sy + rr + 5);
        ctx.stroke();
        ctx.restore();
      }

      if (state.cursor.inside) {
        const cx = ox + (state.cursor.x + 0.5) * state.zoom;
        const cy = oy + (state.cursor.y + 0.5) * state.zoom;
        ctx.strokeStyle = 'rgba(245, 166, 35, 0.55)';
        ctx.beginPath();
        ctx.moveTo(cx, 0); ctx.lineTo(cx, vpH);
        ctx.moveTo(0, cy); ctx.lineTo(vpW, cy);
        ctx.stroke();

        const half = Math.floor(state.size / 2);
        const bx = ox + (state.cursor.x - half) * state.zoom;
        const by = oy + (state.cursor.y - half) * state.zoom;
        const bw = state.size * state.zoom;
        ctx.strokeStyle = '#ffec27';
        if ((state.shape === 'circle_px' || state.shape === 'soft') && state.size > 2) {
          ctx.beginPath();
          ctx.arc(bx + bw / 2, by + bw / 2, bw / 2, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.strokeRect(bx + 0.5, by + 0.5, bw, bw);
        }
      }
      ctx.restore();
    }

    // Quadros demarcados de spritesheet (se houver)
    if (window.ssGetOverlayRects) {
      const ov = window.ssGetOverlayRects();
      if (ov && ov.length) {
        ctx.save();
        ctx.font = '10px monospace';
        ov.forEach((r, idx) => {
          const rx = ox + r.x * state.zoom;
          const ry = oy + r.y * state.zoom;
          const rw = r.w * state.zoom;
          const rh = r.h * state.zoom;
          ctx.strokeStyle = r.active ? '#00e436' : 'rgba(41, 173, 255, 0.85)';
          ctx.lineWidth = r.active ? 2 : 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
          ctx.fillStyle = r.active ? '#00e436' : '#29adff';
          ctx.fillText(r.label || ('#' + (idx + 1)), rx + 3, ry + 11);
        });
        ctx.restore();
      }
    }

    // Sangria e marcações por cima de tudo (camada paramétrica, nunca exportada no achatado limpo).
    // Na Junta, as marcações por página não valem (o canvas é junto): mostra
    // só a faixa da sangria central.
    if (state.joined) drawJoinedCentreBleed(ctx, ox, oy);
    else drawBleedMarksOverlay(ctx, ox, oy);

    drawRulers(vpW, vpH);
    syncGuide3DBar();
    scheduleThumbRefresh();
    const hud = $('ed-hud');
    if (hud) {
      const _metas = state.pages.map(e => e.meta);
      const _miolo = mioloIndices(_metas);
      const _mioloPos = idx => _miolo.indexOf(idx) + 1;
      const spreadTxt = _layout.items.length > 1
        ? ` | Dupla ${_mioloPos(_layout.items[0].index) || (_layout.items[0].index + 1)}–${_mioloPos(_layout.items[1].index) || (_layout.items[1].index + 1)} de ${_miolo.length || state.pages.length}`
        : ` | ${pageNumberLabel(_metas, state.activePage) || pageDisplayName(_metas, state.activePage)}`;
      hud.textContent = (state.cursor.inside ? `X: ${state.cursor.x}, Y: ${state.cursor.y}` : 'Fora da tela') +
        ` | ${state.w}×${state.h} | ${Math.round(state.zoom * 100)}%` + spreadTxt;
    }
  }

  // ---------------- Eventos de Ponteiro ----------------
  function screenToPixel(clientX, clientY) {
    const rect = $('ed-viewport').getBoundingClientRect();
    let sx = clientX - rect.left;
    let sy = clientY - rect.top;
    // Vista girada (multi-touch): volta ao espaço sem rotação, para todo o
    // resto (pixel, alças, simetria) continuar nas coordenadas de sempre.
    if (state.viewRot) {
      const cx = rect.width / 2, cy = rect.height / 2;
      const rad = (-state.viewRot * Math.PI) / 180;
      const dx = sx - cx, dy = sy - cy;
      sx = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      sy = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
    }
    // Origem da página ATIVA, não do conjunto (em spread ela pode estar
    // deslocada em Y se a seguinte for mais alta).
    const o = activePageOrigin();
    return {
      x: Math.floor((sx - o.x) / state.zoom),
      y: Math.floor((sy - o.y) / state.zoom),
      sx, sy
    };
  }

  const SHAPE_TOOLS = new Set(['line', 'rect', 'ellipse', 'tri_iso', 'tri_eq', 'tri_right', 'diamond', 'star', 'arrow']);

  function shapeBounds(s) {
    if (s.tool === 'line') {
      const x = Math.min(s.x1, s.x2);
      const y = Math.min(s.y1, s.y2);
      return { x, y, w: Math.abs(s.x2 - s.x1) + 1, h: Math.abs(s.y2 - s.y1) + 1 };
    }
    return { x: s.x, y: s.y, w: Math.max(1, s.w), h: Math.max(1, s.h) };
  }

  function getShapeHandles(s) {
    if (s.tool === 'line') {
      return [
        { id: 'p1', x: s.x1 + 0.5, y: s.y1 + 0.5 },
        { id: 'p2', x: s.x2 + 0.5, y: s.y2 + 0.5 }
      ];
    }
    const { x, y, w, h } = shapeBounds(s);
    const rotOffset = 18 / Math.max(0.25, state.zoom);
    return [
      { id: 'rot', x: x + w / 2, y: y - rotOffset },
      { id: 'nw', x, y },
      { id: 'n', x: x + w / 2, y },
      { id: 'ne', x: x + w, y },
      { id: 'e', x: x + w, y: y + h / 2 },
      { id: 'se', x: x + w, y: y + h },
      { id: 's', x: x + w / 2, y: y + h },
      { id: 'sw', x, y: y + h },
      { id: 'w', x, y: y + h / 2 }
    ];
  }

  function hitTestHandle(s, sx, sy) {
    const handles = getShapeHandles(s);
    for (const h of handles) {
      const hx = state.panX + h.x * state.zoom;
      const hy = state.panY + h.y * state.zoom;
      if (Math.abs(sx - hx) <= 7 && Math.abs(sy - hy) <= 7) return h.id;
    }
    return null;
  }

  function fillPolygonPixels(pctx, pts, color) {
    let minY = Infinity, maxY = -Infinity;
    pts.forEach(p => { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; });
    minY = Math.floor(minY); maxY = Math.ceil(maxY);
    pctx.fillStyle = color;
    for (let y = minY; y <= maxY; y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const x0 = Math.round(xs[i]);
        const x1 = Math.round(xs[i + 1]);
        if (x1 >= x0) pctx.fillRect(x0, y, x1 - x0 + 1, 1);
      }
    }
  }

  function drawShapeGeometry(pctx, s, opts) {
    const color = state.paintTransparent ? 'transparent' : (s.color || '#ffffff');
    const fillColor = state.paintTransparent ? 'transparent' : (s.fillColor || $('ed-color2')?.value || color);
    const size = s.size || 1;
    const style = s.style || 'outline';
    const fill = style === 'fill';
    const dashed = style === 'dashed';
    const paintMode = state.paintTransparent ? 'eraser' : 'pencil';
    let step = 0;
    const stampIf = (px, py) => {
      if (!dashed || (step++ % 4) < 2) drawStamp(pctx, px, py, paintMode, size, color);
    };

    if (s.tool === 'line') {
      // opts.noSymmetry: a simetria já vem do transform do ctx (ancoragem) —
      // sem isso cada ponto seria carimbado uma vez por elemento do grupo.
      if (opts && opts.noSymmetry) drawLinePoints(s.x1, s.y1, s.x2, s.y2, stampIf);
      else drawLinePoints(s.x1, s.y1, s.x2, s.y2, (x, y) => applySymmetry(x, y, stampIf));
      return;
    }
    const { x, y, w, h } = shapeBounds(s);
    if (s.tool === 'rect') {
      if (fill) {
        if (state.paintTransparent) pctx.clearRect(x, y, w, h);
        else { pctx.fillStyle = fillColor; pctx.fillRect(x, y, w, h); }
        const t = Math.min(size, w, h);
        if (!state.paintTransparent && color !== fillColor) {
          pctx.fillStyle = color;
          pctx.fillRect(x, y, w, t);
          pctx.fillRect(x, y + h - t, w, t);
          pctx.fillRect(x, y, t, h);
          pctx.fillRect(x + w - t, y, t, h);
        }
      } else if (dashed) {
        drawLinePoints(x, y, x + w - 1, y, stampIf);
        drawLinePoints(x + w - 1, y, x + w - 1, y + h - 1, stampIf);
        drawLinePoints(x + w - 1, y + h - 1, x, y + h - 1, stampIf);
        drawLinePoints(x, y + h - 1, x, y, stampIf);
      } else {
        const t = Math.min(size, w, h);
        if (state.paintTransparent) {
          pctx.clearRect(x, y, w, t);
          pctx.clearRect(x, y + h - t, w, t);
          pctx.clearRect(x, y, t, h);
          pctx.clearRect(x + w - t, y, t, h);
        } else {
          pctx.fillStyle = color;
          pctx.fillRect(x, y, w, t);
          pctx.fillRect(x, y + h - t, w, t);
          pctx.fillRect(x, y, t, h);
          pctx.fillRect(x + w - t, y, t, h);
        }
      }
      return;
    }
    if (s.tool === 'ellipse') {
      const cx = x + (w - 1) / 2;
      const cy = y + (h - 1) / 2;
      const rx = Math.max(0.5, (w - 1) / 2);
      const ry = Math.max(0.5, (h - 1) / 2);
      for (let py = y; py < y + h; py++) {
        for (let px = x; px < x + w; px++) {
          const nx = (px - cx) / rx;
          const ny = (py - cy) / ry;
          const d = nx * nx + ny * ny;
          const innerRx = Math.max(0.1, rx - size);
          const innerRy = Math.max(0.1, ry - size);
          const di = ((px - cx) / innerRx) ** 2 + ((py - cy) / innerRy) ** 2;
          const isEdge = d <= 1.08 && (rx <= size || ry <= size || di >= 0.92);
          if (fill && d <= 1.05) {
            if (state.paintTransparent) pctx.clearRect(px, py, 1, 1);
            else { pctx.fillStyle = isEdge ? color : fillColor; pctx.fillRect(px, py, 1, 1); }
          } else if (!fill && isEdge) {
            if (!dashed || ((px + py) % 4) < 2) {
              if (state.paintTransparent) pctx.clearRect(px, py, 1, 1);
              else { pctx.fillStyle = color; pctx.fillRect(px, py, 1, 1); }
            }
          }
        }
      }
      return;
    }
    let pts = [];
    if (s.tool === 'tri_iso') {
      pts = [{ x: x + Math.floor(w / 2), y }, { x: x + w - 1, y: y + h - 1 }, { x, y: y + h - 1 }];
    } else if (s.tool === 'tri_eq') {
      const side = Math.max(1, w);
      const eqH = Math.max(1, Math.round(side * Math.sqrt(3) / 2));
      const topY = y + Math.max(0, h - eqH);
      pts = [{ x: x + Math.floor(w / 2), y: topY }, { x: x + w - 1, y: y + h - 1 }, { x, y: y + h - 1 }];
    } else if (s.tool === 'tri_right') {
      pts = [{ x, y }, { x: x + w - 1, y: y + h - 1 }, { x, y: y + h - 1 }];
    } else if (s.tool === 'diamond') {
      const mx = x + Math.floor(w / 2), my = y + Math.floor(h / 2);
      pts = [{ x: mx, y }, { x: x + w - 1, y: my }, { x: mx, y: y + h - 1 }, { x, y: my }];
    } else if (s.tool === 'star') {
      const cx = x + w / 2, cy = y + h / 2;
      const rx = Math.max(2, w / 2), ry = Math.max(2, h / 2);
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const rMul = k % 2 === 0 ? 1 : 0.42;
        pts.push({ x: Math.round(cx + Math.cos(a) * rx * rMul), y: Math.round(cy + Math.sin(a) * ry * rMul) });
      }
    } else if (s.tool === 'arrow') {
      const yTop = y + Math.round(h * 0.28), yBot = y + Math.round(h * 0.72), xHead = x + Math.round(w * 0.58);
      pts = [
        { x, y: yTop }, { x: xHead, y: yTop }, { x: xHead, y },
        { x: x + w - 1, y: y + Math.floor(h / 2) },
        { x: xHead, y: y + h - 1 }, { x: xHead, y: yBot }, { x, y: yBot },
      ];
    }
    if (pts.length) {
      if (fill) {
        if (!state.paintTransparent) fillPolygonPixels(pctx, pts, fillColor);
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          drawLinePoints(a.x, a.y, b.x, b.y, (px, py) => drawStamp(pctx, px, py, paintMode, size, color));
        }
      } else {
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          drawLinePoints(a.x, a.y, b.x, b.y, stampIf);
        }
      }
    }
  }

  function drawShapeToCtx(pctx, s, opts) {
    const ang = Number(s.angle) || 0;
    if (!ang) {
      drawShapeGeometry(pctx, s, opts);
      return;
    }
    const tmp = document.createElement('canvas');
    tmp.width = state.w;
    tmp.height = state.h;
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    drawShapeGeometry(tctx, s, opts);
    const b = shapeBounds(s);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    pctx.save();
    pctx.imageSmoothingEnabled = false;
    pctx.translate(cx, cy);
    pctx.rotate(ang * Math.PI / 180);
    pctx.translate(-cx, -cy);
    pctx.drawImage(tmp, 0, 0);
    pctx.restore();
  }

  function syncPendingPreview() {
    const bar = $('ed-anchor-bar');
    if (!state.pendingShape) {
      state.shapePreview = null;
      if (bar) bar.style.display = 'none';
      return;
    }
    if (bar) bar.style.display = 'flex';
    if ($('ed-shape-angle')) $('ed-shape-angle').value = Math.round(state.pendingShape.angle || 0);
    if (!state.shapePreview) state.shapePreview = document.createElement('canvas');
    state.shapePreview.width = state.w;
    state.shapePreview.height = state.h;
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    drawShapeToCtx(pctx, state.pendingShape);
  }

  window.edAnchorShape = function () {
    if (!state.pendingShape) return;
    pushUndo();
    const l = curLayer();
    if (l) {
      const s = state.pendingShape;
      if (state.sym && state.sym.mode !== 'off') {
        // Uma passada por elemento do grupo (identidade + reflexões/rotação):
        // cada passada carimba a forma UMA vez, sem simetria interna, então
        // pincel translúcido não escurece as cópias (antes a linha era
        // carimbada 2× por ponto; no radial seriam 8×).
        const { cx, cy } = getSymOrigin();
        symmetryOps(state.sym.mode, state.sym.angle).forEach(op => {
          l.ctx.save();
          if (op.kind !== 'identity') applySymOpToCtx(l.ctx, op, cx, cy);
          drawShapeToCtx(l.ctx, s, { noSymmetry: true });
          l.ctx.restore();
        });
      } else {
        drawShapeToCtx(l.ctx, state.pendingShape);
      }
      const sx = $('ed-sym-x')?.checked, sy = $('ed-sym-y')?.checked;
      const mirrorBox = (mx, my) => {
        l.ctx.save();
        l.ctx.translate(mx ? state.w : 0, my ? state.h : 0);
        l.ctx.scale(mx ? -1 : 1, my ? -1 : 1);
        drawShapeToCtx(l.ctx, s);
        l.ctx.restore();
      };
      if (sx) mirrorBox(true, false);
      if (sy) mirrorBox(false, true);
      if (sx && sy) mirrorBox(true, true);
    }
    state.pendingShape = null;
    state.shapeDrag = null;
    syncPendingPreview();
    renderAll();
  };

  window.edCancelShape = function () {
    state.pendingShape = null;
    state.shapeDrag = null;
    syncPendingPreview();
    renderAll();
  };

  window.edUpdatePendingStyle = function () {
    if (!state.pendingShape) return;
    state.pendingShape.color = $('ed-color')?.value || state.pendingShape.color;
    state.pendingShape.fillColor = $('ed-color2')?.value || state.pendingShape.fillColor;
    state.pendingShape.size = state.size;
    state.pendingShape.style = $('ed-shape-style')?.value || 'outline';
    syncPendingPreview();
    renderAll();
  };

  window.edSetPendingAngle = function (val) {
    if (!state.pendingShape) return;
    state.pendingShape.angle = parseFloat(val) || 0;
    syncPendingPreview();
    renderAll();
  };

  function renderShapePreview(x0, y0, x1, y1) {
    if (!state.shapePreview) state.shapePreview = document.createElement('canvas');
    state.shapePreview.width = state.w;
    state.shapePreview.height = state.h;
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    if (state.tool === 'frame' || state.tool === 'select') {
      const rx = Math.min(x0, x1), ry = Math.min(y0, y1);
      const rw = Math.abs(x1 - x0) + 1, rh = Math.abs(y1 - y0) + 1;
      pctx.strokeStyle = state.tool === 'select' ? '#00e5ff' : '#00e436';
      pctx.lineWidth = 1;
      pctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
      return;
    }
    const style = $('ed-shape-style')?.value || 'outline';
    const temp = state.tool === 'line'
      ? { tool: 'line', x1: x0, y1: y0, x2: x1, y2: y1, color: $('ed-color').value, size: state.size, style, angle: 0 }
      : { tool: state.tool, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0) + 1, h: Math.abs(y1 - y0) + 1, color: $('ed-color').value, size: state.size, style, angle: 0 };
    drawShapeToCtx(pctx, temp);
  }

  function drawPolyShape(pctx, pts, closed, color, fillColor, size, style) {
    if (!pts || pts.length < 2) return;
    const fill = closed && style === 'fill';
    const dashed = style === 'dashed';
    const paintMode = state.paintTransparent ? 'eraser' : 'pencil';
    if (fill) {
      pctx.save();
      pctx.beginPath();
      pts.forEach((pt, idx) => { if (idx === 0) pctx.moveTo(pt.x + 0.5, pt.y + 0.5); else pctx.lineTo(pt.x + 0.5, pt.y + 0.5); });
      pctx.closePath();
      if (state.paintTransparent) {
        pctx.globalCompositeOperation = 'destination-out';
        pctx.fillStyle = '#000000';
      } else {
        pctx.fillStyle = fillColor;
      }
      pctx.fill();
      pctx.restore();
    }
    let step = 0;
    const stampIf = (px, py) => {
      if (!dashed || (step++ % 4) < 2) drawStamp(pctx, px, py, paintMode, size, color);
    };
    for (let i = 0; i < pts.length - 1; i++) {
      drawLinePoints(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, stampIf);
    }
    if (closed && pts.length >= 3) {
      drawLinePoints(pts[pts.length - 1].x, pts[pts.length - 1].y, pts[0].x, pts[0].y, stampIf);
    }
  }

  function renderPolyPreview(pts, closed) {
    if (!state.shapePreview) {
      state.shapePreview = document.createElement('canvas');
      state.shapePreview.width = state.w;
      state.shapePreview.height = state.h;
    }
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    const style = $('ed-shape-style')?.value || 'outline';
    const col = state.paintTransparent ? 'transparent' : ($('ed-color')?.value || '#ffffff');
    const col2 = state.paintTransparent ? 'transparent' : ($('ed-color2')?.value || col);
    drawPolyShape(pctx, pts, closed, col, col2, state.size, style);
  }

  function commitPolygon() {
    if (state.polyPts.length >= 3) {
      const l = curLayer();
      if (l) {
        pushUndo();
        const style = $('ed-shape-style')?.value || 'outline';
        const col = state.paintTransparent ? 'transparent' : ($('ed-color')?.value || '#ffffff');
        const col2 = state.paintTransparent ? 'transparent' : ($('ed-color2')?.value || col);
        drawPolyShape(l.ctx, state.polyPts, true, col, col2, state.size, style);
      }
    }
    state.polyPts = [];
    state.shapePreview = null;
    renderAll();
  }

  // Multi-touch: 2º dedo/toque longo desfaz o traço em curso (rollback do
  // snapshot empurrado no pointerdown), sem marca parcial.
  function cancelTouchStroke() {
    if (state.artStroke) { cancelArtStroke(); return; }
    const hadWork = state.drawing || state.panning || state.textDrag || state.selDrag || state.shapeDrag || state.g3dDrag;
    if (!hadWork) return;
    if ((state.drawing || state.textDrag || state.selDrag) &&
        state._touchUndoLen != null && state.undoStack.length > state._touchUndoLen) {
      restoreSnapshot(state.undoStack.pop());
    }
    state.drawing = false;
    state.panning = false;
    state.textDrag = null;
    state.selDrag = null;
    state.shapeDrag = null;
    state.g3dDrag = null;
    if (state.sym) state.sym.dragging = false;
    state.shapePreview = null;
    state.shapeStart = null;
    state.lassoPts = [];
    state.freePts = [];
    state.lastPt = null;
    state.cloneJob = null;
    state.brushStroke = null;
    state.penSample = null;
    renderAll();
  }
  function touchEyedropper(clientX, clientY) {
    const pt = screenToPixel(clientX, clientY);
    const l = curLayer();
    if (l && pt.x >= 0 && pt.y >= 0 && pt.x < state.w && pt.y < state.h) {
      const d = l.ctx.getImageData(pt.x, pt.y, 1, 1).data;
      if (d[3] > 0) { $('ed-color').value = rgbaToHex(d[0], d[1], d[2]); edSyncHexFromColor(); }
    }
  }
  function touchAction(action, pt) {
    if (action === 'undo') window.edUndo();
    else if (action === 'redo') window.edRedo();
    else if (action === 'eyedropper') touchEyedropper(pt.x, pt.y);
    else if (action === 'context') {
      $('ed-viewport').dispatchEvent(new MouseEvent('contextmenu', { clientX: pt.x, clientY: pt.y, bubbles: true, cancelable: true }));
    }
  }

  function bindEvents() {
    const vp = $('ed-viewport');
    if (!vp) return;

    // Multi-touch antes dos handlers do editor (captura): gesto consome e
    // não chega ao desenho; mouse/caneta passam direto.
    if (window.BtTouch) {
      window.BtTouch.attach(vp, {
        onCancelStroke: cancelTouchStroke,
        onAction: touchAction,
        onPan: (dx, dy) => {
          const rad = (-(state.viewRot || 0) * Math.PI) / 180;
          state.panX += dx * Math.cos(rad) - dy * Math.sin(rad);
          state.panY += dx * Math.sin(rad) + dy * Math.cos(rad);
          renderAll();
        },
        onTransform: tr => {
          const rect = vp.getBoundingClientRect();
          if (tr.rotDeg) state.viewRot = ((state.viewRot || 0) + tr.rotDeg) % 360;
          const rad = (-(state.viewRot || 0) * Math.PI) / 180;
          state.panX += tr.dx * Math.cos(rad) - tr.dy * Math.sin(rad);
          state.panY += tr.dx * Math.sin(rad) + tr.dy * Math.cos(rad);
          if (tr.scale && tr.scale !== 1) {
            const anchor = screenToPixel(tr.cx, tr.cy);
            edZoomBy(tr.scale, anchor.sx, anchor.sy);
          } else renderAll();
        },
      });
      window.BtTouch.mountFloating(vp, {
        undo: () => window.edUndo(),
        redo: () => window.edRedo(),
        eraser: () => window.edSetTool(state.tool === 'eraser' ? 'pencil' : 'eraser'),
        sizeMinus: () => { const i = $('ed-size'); if (i) { i.value = Math.max(1, Number(i.value) - 1); window.edSetSize && edSetSize(i.value); } },
        sizePlus: () => { const i = $('ed-size'); if (i) { i.value = Math.min(64, Number(i.value) + 1); window.edSetSize && edSetSize(i.value); } },
        mirror: () => { const c = $('ed-sym-x'); if (c) { c.checked = !c.checked; c.dispatchEvent(new Event('change')); } renderAll(); },
        eyedropper: () => window.edSetTool('eyedropper'),
        fit: () => window.edFitView(),
      });
    }

    vp.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      edZoomBy(e.deltaY < 0 ? 1.15 : 0.87, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });

    vp.addEventListener('pointerdown', e => {
      state._touchUndoLen = state.undoStack.length;
      vp.setPointerCapture(e.pointerId);
      const pt = screenToPixel(e.clientX, e.clientY);
      // Em spread, clicar na página seguinte torna-a a ativa (ela é só
      // visualização, não editável direto): troca de página e não desenha.
      if (state.spread && e.button === 0) {
        const lay = spreadLayout(spreadPagesDims(), state.activePage, true, markedPairOfActive(), state.readingDirection);
        // A parceira é o item com index !== ativa, não items[1] (no mangá
        // a ativa fica à direita e items[1] seria ela mesma).
        const nxt = lay.items.find(i => i.index !== state.activePage) || lay.items[1];
        if (nxt) {
          const nx = state.panX + nxt.x * state.zoom, ny = state.panY + nxt.y * state.zoom;
          if (pt.sx >= nx && pt.sx < nx + nxt.w * state.zoom && pt.sy >= ny && pt.sy < ny + nxt.h * state.zoom) {
            window.edSwitchPage(nxt.index);
            return;
          }
        }
      }
      if (e.button === 0 && !state.spaceDown && state.freeTransform) {
        if (!requireVisibleLayer()) return;
        if (handleFreeTransformDown(pt)) return;
      }
      if (e.button === 0 && !state.spaceDown && (state.selection || state.polySelection)) {
        const isSelTool = state.tool === 'select' || state.tool === 'lasso' || state.tool === 'lasso_free';
        if (state.tool === 'pan' || (isSelTool && isPointInSelection(pt.x, pt.y))) {
          if (state.tool !== 'pan' && !requireVisibleLayer()) return;
          if (startSelectionDrag(pt)) return;
        }
      }
      if (state.floatingSel && e.button === 0 && !state.spaceDown) {
        commitFloatingSel();
      }
      if (e.button === 1 || state.tool === 'pan' || state.spaceDown) {
        state.panning = true;
        state.lastPt = { x: e.clientX, y: e.clientY };
        vp.style.cursor = 'grabbing';
        return;
      }
      if (e.button !== 0) return;

      // A camada de Marcações é paramétrica (sem raster): não aceita pintura.
      if (curLayer() && curLayer().kind === 'bleed-marks') {
        if (window.setStatus) setStatus('📐 Esta é a camada de Marcações (paramétrica) — selecione uma camada de desenho para pintar.');
        return;
      }

      // Carimbo de clonagem: Alt+clique (ou modo "🎯 Origem") marca de onde copiar
      if (state.tool === 'clone' && (e.altKey || state.clonePickNext)) {
        state.cloneSrc = { x: pt.x, y: pt.y };
        state.cloneOffset = null;
        state.clonePickNext = false;
        if (window.setStatus) setStatus(`🎯 Origem do carimbo em X: ${pt.x}, Y: ${pt.y}. Agora pinte onde quer a cópia.`);
        renderAll();
        return;
      }

      // Arraste da alça central da barra de simetria
      if (state.sym && state.sym.mode !== 'off') {
        const { cx, cy } = getSymOrigin();
        const _o = activePageOrigin();
        const hsx = _o.x + cx * state.zoom;
        const hsy = _o.y + cy * state.zoom;
        if (Math.hypot(pt.sx - hsx, pt.sy - hsy) <= 12) {
          state.sym.dragging = true;
          renderAll();
          return;
        }
      }

      if (state.pendingShape) {
        const hid = hitTestHandle(state.pendingShape, pt.sx, pt.sy);
        if (hid) {
          state.shapeDrag = { mode: 'handle', handle: hid, startPt: pt, orig: { ...state.pendingShape } };
          return;
        }
        const b = shapeBounds(state.pendingShape);
        if (pt.x >= b.x && pt.x < b.x + b.w && pt.y >= b.y && pt.y < b.y + b.h) {
          state.shapeDrag = { mode: 'move', startPt: pt, orig: { ...state.pendingShape } };
          return;
        }
        edAnchorShape();
      }

      const l = curLayer();
      if (l && l.visible === false) {
        if (window.setStatus) setStatus('🔒 Camada oculta — ative o olho (👁) para editar ou apagar.');
        return;
      }
      if (l && l.textData && !TEXT_SAFE_TOOLS.has(state.tool) && !textLayerGuard(l)) return;
      if (l && l.isGuide3D && l.guide3d && window.EdGuide3D) {
        const _og = activePageOrigin(); const lx = pt.sx - _og.x, ly = pt.sy - _og.y;
        if (l.guide3d.sketchMode && window.EdGuide3D.hitTestSurface) {
          const sHit = window.EdGuide3D.hitTestSurface(l.guide3d, lx, ly);
          if (sHit) {
            l.guide3d.selectedObjId = sHit.objId;
            const sz = state.size || 4;
            if (state.tool === 'eraser' || state.paintTransparent) {
              window.EdGuide3D.eraseStrokeAt(l.guide3d, sHit, Math.max(0.12, sz * 0.03));
            } else {
              const col = $('ed-color')?.value || '#111111';
              window.EdGuide3D.addStrokePt(l.guide3d, sHit, col, Math.max(1.5, sz * 0.8), true);
            }
            state.g3dDrag = { mode: 'sketch' };
            renderAll();
            return;
          }
        }
        const lHit = window.EdGuide3D.hitTestLight(l.guide3d, lx, ly, 13);
        if (lHit) {
          l.guide3d.selectedLightId = lHit.lightId;
          l.guide3d.editFocus = 'light';
          const lights = window.EdGuide3D.ensureLights(l.guide3d);
          const lt = lights.find(x => x.id === lHit.lightId);
          state.g3dDrag = { mode: 'light', lightId: lHit.lightId, startX: e.clientX, startY: e.clientY, origAz: lt ? lt.az : 0, origEl: lt ? lt.el : 45 };
          syncGuide3DBar();
          renderAll();
          return;
        }
        const jHit = window.EdGuide3D.hitTestJoint(l.guide3d, lx, ly, 14);
        if (jHit) {
          l.guide3d.selectedJoint = jHit;
          l.guide3d.selectedObjId = jHit.objId;
          l.guide3d.editFocus = 'object';
          const obj = (l.guide3d.objects || []).find(o => o.id === jHit.objId);
          const origPose = obj && obj.pose ? JSON.parse(JSON.stringify(obj.pose)) : null;
          state.g3dDrag = { mode: jHit.isRoot ? 'root' : 'joint', hit: jHit, startX: e.clientX, startY: e.clientY, origPose, origObj: obj ? { x: obj.x || 0, y: obj.y || 0, z: obj.z || 0, rotY: obj.rotY || 0 } : null };
          syncGuide3DBar();
          renderAll();
          return;
        }
        const oHitId = window.EdGuide3D.hitTestObject(l.guide3d, lx, ly);
        if (oHitId && !e.shiftKey && l.guide3d.selectedObjId !== oHitId) {
          l.guide3d.selectedObjId = oHitId;
          l.guide3d.selectedJoint = null;
          l.guide3d.editFocus = 'object';
          syncGuide3DBar();
          renderAll();
        }
        state.g3dDrag = {
          mode: e.shiftKey ? 'pan' : 'orbit',
          startX: e.clientX,
          startY: e.clientY,
          origCam: { ...l.guide3d.camera },
        };
        return;
      }

      if (state.tool === 'eyedropper') {
        const l = curLayer();
        if (l && pt.x >= 0 && pt.y >= 0 && pt.x < state.w && pt.y < state.h) {
          const d = l.ctx.getImageData(pt.x, pt.y, 1, 1).data;
          if (d[3] > 0) { $('ed-color').value = rgbaToHex(d[0], d[1], d[2]); edSyncHexFromColor(); }
        }
        return;
      }

      if (state.tool === 'fill' || state.tool === 'wand') {
        pushUndo();
        const eraseMode = state.tool === 'wand' || state.paintTransparent;
        // Balde/varinha também espelham: cada ponto simétrico preenche a sua
        // própria região (região já preenchida vira no-op pelo early-return).
        mirrorShapePoint(pt.x, pt.y).forEach(([fx, fy]) => floodAction(fx, fy, eraseMode));
        renderAll();
        return;
      }

      if (state.tool === 'lasso_free') {
        state.lassoPts = [{ x: pt.x, y: pt.y }];
        state.polySelection = null;
        state.selection = null;
        state.selInverted = false;
        state.drawing = true;
        renderAll();
        return;
      }

      if (state.tool === 'lasso') {
        if (state.lassoPts.length >= 3) {
          const p0 = state.lassoPts[0];
          if (Math.hypot(pt.x - p0.x, pt.y - p0.y) <= Math.max(4, 8 / state.zoom)) {
            state.polySelection = state.lassoPts.slice();
            state.lassoPts = [];
            state.selection = null;
            state.selInverted = false;
            renderAll();
            return;
          }
        }
        const rad = (state.zoom >= 4 || Math.max(state.w, state.h) <= 128) ? 2 : 5;
        const snapped = e.shiftKey ? pt : snapToEdge(pt.x, pt.y, rad);
        state.drawing = true;
        state.lassoPts.push(snapped);
        renderAll();
        return;
      }

      if (state.tool === 'polygon') {
        if (state.polyPts.length >= 3) {
          const p0 = state.polyPts[0];
          if (Math.hypot(pt.x - p0.x, pt.y - p0.y) <= Math.max(3, 6 / state.zoom)) {
            commitPolygon();
            return;
          }
        }
        state.polyPts.push({ x: pt.x, y: pt.y });
        renderPolyPreview(state.polyPts, false);
        renderAll();
        return;
      }

      if (state.tool === 'freeform') {
        state.drawing = true;
        state.freePts = [{ x: pt.x, y: pt.y }];
        renderPolyPreview(state.freePts, false);
        renderAll();
        return;
      }

      if (state.tool === 'text') {
        const tl = curLayer();
        const hitBox = tl && tl.textData && tl.textBox && pt.x >= tl.textBox.x - 2 && pt.x <= tl.textBox.x + tl.textBox.w + 2 && pt.y >= tl.textBox.y - 2 && pt.y <= tl.textBox.y + tl.textBox.h + 2;
        if (hitBox) { // arrasta o texto (mover sem perder a edição)
          pushUndo();
          state.textDrag = { l: tl, sx: pt.x, sy: pt.y, cx: tl.textData.cx, cy: tl.textData.cy, moved: false };
          return;
        }
        state.editingTextLayer = null;
        state.pendingTextPt = { x: Math.max(0, pt.x), y: Math.max(0, pt.y) };
        openImgTextDialog(null, state.pendingTextPt);
        return;
      }

      if (state.tool === 'artbrush') {
        if (!edArtTip()) {
          if (window.setStatus) setStatus('🎨 Nenhum pincel de arte selecionado — crie da seleção/camada ou escolha um com selo Arte na biblioteca.');
          window.edOpenBrushLibrary();
          return;
        }
        pushUndo();
        state.drawing = true;
        state.lastPt = pt;
        state.brushStroke = window.BtBrush ? window.BtBrush.newStroke() : null;
        state.penSample = window.BtBrush ? window.BtBrush.sampleEvent(e, state.brushStroke) : null;
        const smp = state.penSample || {};
        state.artStroke = { pts: [{ x: pt.x, y: pt.y, pointerType: smp.pointerType, pressure: smp.pressure }], start: { x: pt.x, y: pt.y, pointerType: smp.pointerType, pressure: smp.pressure } };
        renderArtPreview();
      } else if (SHAPE_TOOLS.has(state.tool) || state.tool === 'frame' || state.tool === 'select' || state.tool === 'gradient') {
        state.drawing = true;
        state.lastPt = pt;
        state.shapeStart = pt;
        renderShapePreview(pt.x, pt.y, pt.x, pt.y);
      } else {
        if (state.tool === 'clone' && !startCloneStroke(pt)) {
          if (window.setStatus) setStatus('🎯 Primeiro marque a origem: Alt+clique na imagem (ou botão "🎯 Origem" e um clique).');
          return;
        }
        pushUndo();
        state.drawing = true;
        state.lastPt = pt;
        state.brushStroke = window.BtBrush ? window.BtBrush.newStroke() : null;
        state.penSample = window.BtBrush ? window.BtBrush.sampleEvent(e, state.brushStroke) : null;
        const l = curLayer();
        if (l) {
          const col = $('ed-color').value;
          paintStrokePoint(l.ctx, pt.x, pt.y, col);
        }
      }
      renderAll();
    });

    vp.addEventListener('pointermove', e => {
      if (window.BtBrush && !state.drawing) window.BtBrush.sampleEvent(e, null);
      const pt = screenToPixel(e.clientX, e.clientY);
      state.cursor = { x: pt.x, y: pt.y, inside: pt.x >= 0 && pt.y >= 0 && pt.x < state.w && pt.y < state.h };
      if (state.textDrag) {
        const d = state.textDrag;
        d.l.textData.cx = Math.round(d.cx + (pt.x - d.sx));
        d.l.textData.cy = Math.round(d.cy + (pt.y - d.sy));
        d.moved = true;
        renderTextLayer(d.l);
        renderAll();
        return;
      }
      if (state.sym && state.sym.dragging) {
        const _o2 = activePageOrigin();
        const fx = (pt.sx - _o2.x) / state.zoom;
        const fy = (pt.sy - _o2.y) / state.zoom;
        state.sym.cx = Math.max(0, Math.min(state.w, Math.round(fx * 2) / 2));
        state.sym.cy = Math.max(0, Math.min(state.h, Math.round(fy * 2) / 2));
        renderAll();
        return;
      }
      if (state.freeTransform && state.freeTransform.drag) {
        handleFreeTransformMove(pt);
        return;
      }
      if (state.selDrag) {
        const dx = pt.x - state.selDrag.startPt.x;
        const dy = pt.y - state.selDrag.startPt.y;
        state.selDrag.dx = dx;
        state.selDrag.dy = dy;
        if (state.selDrag.isFloating && state.floatingSel) {
          state.floatingSel.x = state.selDrag.origX + dx;
          state.floatingSel.y = state.selDrag.origY + dy;
        }
        if (state.selDrag.origSel) {
          state.selection = { ...state.selDrag.origSel, x: state.selDrag.origSel.x + dx, y: state.selDrag.origSel.y + dy };
        } else if (state.selDrag.origPoly) {
          state.polySelection = state.selDrag.origPoly.map(p => ({ x: p.x + dx, y: p.y + dy }));
        }
        renderAll();
        return;
      }
      if (!state.drawing && !state.panning) {
        const isSelTool = state.tool === 'select' || state.tool === 'lasso' || state.tool === 'lasso_free' || state.tool === 'pan';
        if ((state.selection || state.polySelection) && isSelTool && isPointInSelection(pt.x, pt.y)) {
          vp.style.cursor = 'move';
        } else if (!state.spaceDown) {
          vp.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair';
        }
      }
      if (state.panning && state.lastPt) {
        state.panX += e.clientX - state.lastPt.x;
        state.panY += e.clientY - state.lastPt.y;
        state.lastPt = { x: e.clientX, y: e.clientY };
        renderAll();
        return;
      }
      if (state.g3dDrag) {
        const l = curLayer();
        const sc = l && l.guide3d;
        if (!sc) { state.g3dDrag = null; return; }
        const dx = e.clientX - state.g3dDrag.startX;
        const dy = e.clientY - state.g3dDrag.startY;
        if (state.g3dDrag.mode === 'orbit') {
          sc.camera.yaw = Math.max(-180, Math.min(180, Math.round(state.g3dDrag.origCam.yaw - dx * 0.45)));
          sc.camera.pitch = Math.max(-45, Math.min(85, Math.round(state.g3dDrag.origCam.pitch + dy * 0.35)));
          syncGuide3DBar();
        } else if (state.g3dDrag.mode === 'pan') {
          sc.camera.panX = Math.round((state.g3dDrag.origCam.panX || 0) + dx);
          sc.camera.panY = Math.round((state.g3dDrag.origCam.panY || 0) + dy);
        } else if (state.g3dDrag.mode === 'sketch' && window.EdGuide3D.hitTestSurface) {
          const _og = activePageOrigin(); const lx = pt.sx - _og.x, ly = pt.sy - _og.y;
          const sHit = window.EdGuide3D.hitTestSurface(sc, lx, ly);
          if (sHit) {
            const sz = state.size || 4;
            if (state.tool === 'eraser' || state.paintTransparent) {
              window.EdGuide3D.eraseStrokeAt(sc, sHit, Math.max(0.12, sz * 0.03));
            } else {
              const col = $('ed-color')?.value || '#111111';
              window.EdGuide3D.addStrokePt(sc, sHit, col, Math.max(1.5, sz * 0.8), false);
            }
          }
        } else if (state.g3dDrag.mode === 'light') {
          const lights = window.EdGuide3D.ensureLights(sc);
          const lt = lights.find(x => x.id === state.g3dDrag.lightId);
          if (lt) {
            lt.az = Math.max(-180, Math.min(180, Math.round(state.g3dDrag.origAz + dx * 0.6)));
            lt.el = Math.max(5, Math.min(88, Math.round(state.g3dDrag.origEl - dy * 0.5)));
            syncGuide3DBar();
          }
        } else if (state.g3dDrag.mode === 'root') {
          const obj = (sc.objects || []).find(o => o.id === state.g3dDrag.hit.objId);
          if (obj && state.g3dDrag.origObj) {
            if (e.shiftKey) obj.rotY = Math.round(state.g3dDrag.origObj.rotY + dx * 0.7);
            else if (e.altKey) obj.y = +(state.g3dDrag.origObj.y - dy * 0.015).toFixed(2);
            else {
              obj.x = +(state.g3dDrag.origObj.x + dx * 0.015).toFixed(2);
              obj.z = +(state.g3dDrag.origObj.z + dy * 0.015).toFixed(2);
            }
            syncGuide3DBar();
          }
        } else if (state.g3dDrag.mode === 'joint') {
          const obj = (sc.objects || []).find(o => o.id === state.g3dDrag.hit.objId);
          const pk = state.g3dDrag.hit.poseKey;
          const orig = state.g3dDrag.origPose && state.g3dDrag.origPose[pk];
          if (obj && obj.pose && orig) {
            obj.pose[pk] = window.EdGuide3D.dragJointInScreen(sc, obj, pk, orig, dx, dy);
            syncGuide3DBar();
          }
        }
        renderAll();
        return;
      }
      if (state.shapeDrag && state.pendingShape) {
        const dx = pt.x - state.shapeDrag.startPt.x;
        const dy = pt.y - state.shapeDrag.startPt.y;
        const o = state.shapeDrag.orig;
        const s = state.pendingShape;
        if (state.shapeDrag.mode === 'move') {
          if (s.tool === 'line') { s.x1 = o.x1 + dx; s.y1 = o.y1 + dy; s.x2 = o.x2 + dx; s.y2 = o.y2 + dy; }
          else { s.x = o.x + dx; s.y = o.y + dy; }
        } else {
          const h = state.shapeDrag.handle;
          if (h === 'rot') {
            const b = shapeBounds(o);
            const cx = b.x + b.w / 2;
            const cy = b.y + b.h / 2;
            s.angle = Math.round((Math.atan2(pt.y - cy, pt.x - cx) * 180 / Math.PI) + 90);
          } else if (s.tool === 'line') {
            if (h === 'p1') { s.x1 = o.x1 + dx; s.y1 = o.y1 + dy; }
            else { s.x2 = o.x2 + dx; s.y2 = o.y2 + dy; }
          } else {
            let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
            if (h.includes('w')) x1 += dx;
            if (h.includes('e')) x2 += dx;
            if (h.includes('n')) y1 += dy;
            if (h.includes('s')) y2 += dy;
            s.x = Math.min(x1, x2);
            s.y = Math.min(y1, y2);
            s.w = Math.max(1, Math.abs(x2 - x1));
            s.h = Math.max(1, Math.abs(y2 - y1));
          }
        }
        syncPendingPreview();
        renderAll();
        return;
      }
      if ((state.tool === 'lasso' || state.tool === 'lasso_free') && state.drawing) {
        const isFree = state.tool === 'lasso_free';
        const isPx = state.zoom >= 4 || Math.max(state.w, state.h) <= 128;
        const snapped = (isFree || e.shiftKey) ? { x: pt.x, y: pt.y } : snapToEdge(pt.x, pt.y, isPx ? 2 : 5);
        const last = state.lassoPts[state.lassoPts.length - 1];
        const minStep = (isFree || isPx) ? 1 : 2;
        if (!last || Math.hypot(snapped.x - last.x, snapped.y - last.y) >= minStep) {
          state.lassoPts.push(snapped);
          renderAll();
        }
        return;
      }
      if (state.tool === 'polygon' && state.polyPts.length) {
        renderPolyPreview([...state.polyPts, { x: pt.x, y: pt.y }], false);
        renderAll();
        return;
      }
      if (state.drawing) {
        if (state.artStroke) {
          const events = window.BtBrush ? window.BtBrush.coalesced(e) : [e];
          for (const ev of events) {
            const p2 = ev === e ? pt : screenToPixel(ev.clientX, ev.clientY);
            state.penSample = window.BtBrush ? window.BtBrush.sampleEvent(ev, state.brushStroke) : null;
            const smp = state.penSample || {};
            const np = { x: p2.x, y: p2.y, pointerType: smp.pointerType, pressure: smp.pressure };
            if (ev.shiftKey) state.artStroke.pts = [state.artStroke.start, np];
            else {
              const last = state.artStroke.pts[state.artStroke.pts.length - 1];
              if (!last || Math.hypot(np.x - last.x, np.y - last.y) >= 1) state.artStroke.pts.push(np);
              else state.artStroke.pts[state.artStroke.pts.length - 1] = np;
            }
          }
          state.lastPt = pt;
          renderArtPreview();
        } else if (state.tool === 'freeform') {
          const last = state.freePts[state.freePts.length - 1];
          if (!last || last.x !== pt.x || last.y !== pt.y) {
            state.freePts.push({ x: pt.x, y: pt.y });
            renderPolyPreview(state.freePts, false);
          }
        } else if (SHAPE_TOOLS.has(state.tool) || state.tool === 'frame' || state.tool === 'select' || state.tool === 'gradient') {
          renderShapePreview(state.shapeStart.x, state.shapeStart.y, pt.x, pt.y);
          state.lastPt = pt;
        } else {
          const l = curLayer();
          if (l && state.lastPt) {
            const col = $('ed-color').value;
            // Eventos coalescidos: cada subponto da caneta entra com a própria pressão.
            const events = window.BtBrush ? window.BtBrush.coalesced(e) : [e];
            let from = state.lastPt;
            for (const ev of events) {
              const p2 = ev === e ? pt : screenToPixel(ev.clientX, ev.clientY);
              state.penSample = window.BtBrush ? window.BtBrush.sampleEvent(ev, state.brushStroke) : null;
              drawLinePoints(from.x, from.y, p2.x, p2.y, (x, y) => {
                paintStrokePoint(l.ctx, x, y, col);
              });
              from = p2;
            }
          }
          state.lastPt = pt;
        }
      }
      renderAll();
    });

    const endDraw = () => {
      if (state.textDrag) {
        const moved = state.textDrag.moved;
        state.textDrag = null;
        if (!moved) state.undoStack.pop(); // só clicou: não deixa um passo vazio no Ctrl+Z
        else if (window.setStatus) setStatus('✥ Texto movido (continua editável).');
        renderAll();
        return;
      }
      if (state.sym && state.sym.dragging) {
        state.sym.dragging = false;
        saveSymmetryToPage();
        renderAll();
        return;
      }
      if (state.freeTransform && state.freeTransform.drag) {
        state.freeTransform.drag = null;
        renderAll();
        return;
      }
      if (state.selDrag) {
        if (!state.selDrag.isFloating) {
          const l = curLayer();
          if (l) {
            l.ctx.drawImage(state.selDrag.canvas, state.selDrag.origX + state.selDrag.dx, state.selDrag.origY + state.selDrag.dy);
          }
          renderLayersList();
        }
        state.selDrag = null;
        renderAll();
        return;
      }
      if (state.panning) {
        state.panning = false;
        vp.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair';
      }
      if (state.shapeDrag) {
        state.shapeDrag = null;
        renderAll();
        return;
      }
      if (state.artStroke) {
        const l = curLayer();
        if (l && l.canvas) drawArtStrokeTo(l.ctx, state.artStroke.pts);
        state.artStroke = null;
        state.shapePreview = null;
        renderLayersList();
      } else if (state.drawing && state.tool === 'freeform') {
        if (state.freePts.length >= 2) {
          const l = curLayer();
          if (l) {
            pushUndo();
            const style = $('ed-shape-style')?.value || 'outline';
            const col = state.paintTransparent ? 'transparent' : ($('ed-color')?.value || '#ffffff');
            const col2 = state.paintTransparent ? 'transparent' : ($('ed-color2')?.value || col);
            drawPolyShape(l.ctx, state.freePts, true, col, col2, state.size, style);
          }
        }
        state.freePts = [];
        state.shapePreview = null;
      } else if (state.drawing && state.tool === 'select' && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const sx = Math.max(0, Math.min(state.shapeStart.x, end.x));
        const sy = Math.max(0, Math.min(state.shapeStart.y, end.y));
        const sw = Math.min(state.w - sx, Math.abs(end.x - state.shapeStart.x) + 1);
        const sh = Math.min(state.h - sy, Math.abs(end.y - state.shapeStart.y) + 1);
        state.selection = (sw > 0 && sh > 0) ? { x: sx, y: sy, w: sw, h: sh } : null;
        state.shapePreview = null;
        state.shapeStart = null;
      } else if (state.drawing && state.tool === 'frame' && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const fx = Math.max(0, Math.min(state.shapeStart.x, end.x));
        const fy = Math.max(0, Math.min(state.shapeStart.y, end.y));
        const fw = Math.min(state.w - fx, Math.abs(end.x - state.shapeStart.x) + 1);
        const fh = Math.min(state.h - fy, Math.abs(end.y - state.shapeStart.y) + 1);
        if (fw > 0 && fh > 0 && window.ssAddManualFrame) {
          window.ssAddManualFrame({ x: fx, y: fy, w: fw, h: fh });
        }
        state.shapePreview = null;
        state.shapeStart = null;
      } else if (state.drawing && state.tool === 'lasso_free') {
        if (state.lassoPts.length >= 3) {
          state.polySelection = state.lassoPts.slice();
          state.selection = null;
        }
        state.lassoPts = [];
      } else if (state.drawing && state.tool === 'gradient' && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const l = curLayer();
        if (l && !l.isGroup && !l.isGuide3D) {
          pushUndo();
          const ctx = l.ctx;
          const c1 = $('ed-color')?.value || '#000000';
          const c2 = $('ed-color2')?.value || 'rgba(0,0,0,0)';
          const grad = ctx.createLinearGradient(state.shapeStart.x, state.shapeStart.y, end.x, end.y);
          grad.addColorStop(0, c1);
          grad.addColorStop(1, state.paintTransparent ? 'rgba(0,0,0,0)' : c2);
          ctx.save();
          if (state.selection) {
            ctx.beginPath();
            ctx.rect(state.selection.x, state.selection.y, state.selection.w, state.selection.h);
            ctx.clip();
          }
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, state.w, state.h);
          ctx.restore();
        }
        state.shapePreview = null;
        state.shapeStart = null;
      } else if (state.drawing && SHAPE_TOOLS.has(state.tool) && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const style = $('ed-shape-style')?.value || 'outline';
        state.pendingShape = state.tool === 'line'
          ? { tool: 'line', x1: state.shapeStart.x, y1: state.shapeStart.y, x2: end.x, y2: end.y, color: $('ed-color').value, fillColor: $('ed-color2')?.value, size: state.size, style, angle: 0 }
          : { tool: state.tool, x: Math.min(state.shapeStart.x, end.x), y: Math.min(state.shapeStart.y, end.y), w: Math.abs(end.x - state.shapeStart.x) + 1, h: Math.abs(end.y - state.shapeStart.y) + 1, color: $('ed-color').value, fillColor: $('ed-color2')?.value, size: state.size, style, angle: 0 };
        state.shapeStart = null;
        syncPendingPreview();
      }
      state.drawing = false;
      state.g3dDrag = null;
      state.lastPt = null;
      state.cloneJob = null;
      state.brushStroke = null;
      state.penSample = null;
      renderAll();
    };
    vp.addEventListener('pointerup', endDraw);
    vp.addEventListener('pointercancel', cancelTouchStroke);
    vp.addEventListener('dblclick', () => {
      if (state.tool === 'text' && curLayer() && curLayer().textData) { window.edEditTextLayer(); return; }
      if (state.tool === 'polygon' && state.polyPts.length >= 3) commitPolygon();
      if (state.tool === 'lasso' && state.lassoPts.length >= 3) {
        state.polySelection = state.lassoPts.slice();
        state.lassoPts = [];
        state.selection = null;
        renderAll();
      }
    });
    vp.addEventListener('pointerleave', () => { state.cursor.inside = false; renderAll(); });
    vp.addEventListener('contextmenu', e => {
      if (!window.EdGuide3D) return;
      e.preventDefault();
      const pt = screenToPixel(e.clientX, e.clientY);
      const gl = getGuide3DLayer();
      const sc = gl && gl.guide3d;
      const _og = activePageOrigin(); const lx = pt.sx - _og.x, ly = pt.sy - _og.y;
      const items = window.EdGuide3D.buildCtxItems(sc, lx, ly, {
        openGuide: () => {
          const idx = state.layers.findIndex(x => x.isGuide3D);
          if (idx >= 0) {
            if (!curLayer()?.isGuide3D) state.lastNormalLayer = state.activeLayer;
            state.layers[idx].visible = true;
            state.activeLayer = idx;
            renderLayersList();
            renderAll();
          }
        },
        toggleGuideVisible: gl ? () => { gl.visible = !gl.visible; renderLayersList(); renderAll(); } : null,
        render: () => renderAll(),
        commonItems: [
          { label: '↶ Desfazer (Ctrl+Z)', action: () => window.edUndo && edUndo() },
          { label: '↷ Refazer (Ctrl+Y)', action: () => window.edRedo && edRedo() },
          { label: '⬚ Selecionar Tudo (Ctrl+A)', action: () => { state.selection = { x: 0, y: 0, w: state.w, h: state.h }; state.polySelection = null; state.selInverted = false; renderAll(); } },
          { label: '⇄ Inverter Seleção (Ctrl+Shift+I)', action: () => window.edInvertSelection && edInvertSelection() },
          { label: '📐 Ajustar Zoom na Tela', action: () => window.edFitView && edFitView() },
        ],
      });
      window.EdGuide3D.showCtxMenu(e.clientX, e.clientY, items);
    });

    window.addEventListener('keydown', e => {
      const editorsView = $('view-editors');
      const imgPane = $('ed-pane-image');
      if (!editorsView || !editorsView.classList.contains('active') || !imgPane || imgPane.style.display === 'none' || imgPane.offsetParent === null) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.code === 'Space') { state.spaceDown = true; vp.style.cursor = 'grab'; }
      if (e.key === 'Enter' && state.tool === 'polygon' && state.polyPts.length >= 3) { e.preventDefault(); commitPolygon(); }
      if (e.key === 'Enter' && state.tool === 'lasso' && state.lassoPts.length >= 3) {
        e.preventDefault();
        state.polySelection = state.lassoPts.slice();
        state.lassoPts = [];
        state.selection = null;
        state.selInverted = false;
        renderAll();
      }
      if (e.key === 'Escape' && state.artStroke) { e.preventDefault(); cancelArtStroke(); return; }
      if (e.key === 'Escape' && state.tool === 'polygon' && state.polyPts.length) { e.preventDefault(); state.polyPts = []; state.shapePreview = null; renderAll(); }
      if (e.key === 'Escape' && (state.tool === 'lasso' || state.tool === 'lasso_free') && state.lassoPts.length) { e.preventDefault(); state.lassoPts = []; renderAll(); }
      if (e.key === 'Enter' && state.freeTransform) { e.preventDefault(); edCommitFreeTransform(); }
      if (e.key === 'Escape' && state.freeTransform) { e.preventDefault(); edCancelFreeTransform(); }
      if (e.key === 'Enter' && state.floatingSel) { e.preventDefault(); commitFloatingSel(); renderAll(); return; }
      if (e.key === 'Enter' && state.pendingShape) { e.preventDefault(); edAnchorShape(); }
      if (e.key === 'Escape' && state.pendingShape) { e.preventDefault(); edCancelShape(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'c') { e.preventDefault(); window.edCopySelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'x') { e.preventDefault(); window.edCutSelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'v') { e.preventDefault(); window.edPasteSelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 't') { e.preventDefault(); edStartFreeTransform(); }
      if (e.key === 'Escape' && state.floatingSel) { e.preventDefault(); commitFloatingSel(); state.selection = null; state.polySelection = null; renderAll(); return; }
      if (e.key === 'Escape' && !state.pendingShape && (state.selection || state.polySelection)) { e.preventDefault(); state.selection = null; state.polySelection = null; state.selInverted = false; renderAll(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.floatingSel) {
        e.preventDefault();
        state.floatingSel = null;
        state.selection = null;
        state.polySelection = null;
        state.selInverted = false;
        renderAll();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && (state.selection || state.polySelection)) {
        e.preventDefault();
        const l = requireVisibleLayer();
        if (l) {
          pushUndo();
          l.ctx.save();
          applySelectionClip(l.ctx);
          l.ctx.clearRect(0, 0, state.w, state.h);
          l.ctx.restore();
          renderAll();
        }
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        state.selection = { x: 0, y: 0, w: state.w, h: state.h };
        state.polySelection = null;
        state.selInverted = false;
        renderAll();
        if (window.setStatus) setStatus('Tudo selecionado (Ctrl+A).');
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); window.edInvertSelection(); }
      else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); window.edInvertColors(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); edUndo(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); edRedo(); }
    });
    window.addEventListener('keyup', e => {
      if (e.code === 'Space') { state.spaceDown = false; vp.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair'; }
    });
    window.addEventListener('resize', () => {
      if ($('view-editor')?.classList.contains('active')) renderAll();
    });
    if (window.ResizeObserver) {
      try { new ResizeObserver(() => onViewportResize()).observe(vp); } catch (e) { /* navegador antigo: segue sem */ }
    }
  }

  // ---------------- Abrir & Exportar ----------------
  // Achatado LIMPO por padrão: pula camadas de referência (📌/Guia 3D/marcações).
  // opts.includeMarks: desenha as marcações por cima só nesta saída (prova, sufixo _prova).
  function flattenToCanvas(opts) {
    const out = document.createElement('canvas');
    out.width = state.w;
    out.height = state.h;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = false;
    state.layers.forEach(l => {
      const rp = resolveLayerProps(l);
      if (!rp.visible) return;
      if (l.isGuide3D) {
        if (!l.exportable && !(opts && opts.previewRaster)) return;
        if (l.guide3d && window.EdGuide3D) {
          octx.save();
          octx.globalAlpha = rp.opacity;
          window.EdGuide3D.render(octx, l.guide3d, state.w, state.h, { hideHandles: true });
          octx.restore();
        }
        return;
      }
      // Referência/guia nunca entram no achatado limpo (exportação);
      // na miniatura (previewRaster) entram como no preview. Marcações
      // paramétricas (bleed-marks) são overlay de tela: fora dos dois.
      if (rp.isRef && !(opts && opts.previewRaster && l.kind !== 'bleed-marks')) return;
      if (!l.isGroup) {
        octx.save();
        octx.globalAlpha = rp.opacity;
        octx.globalCompositeOperation = l.blend || 'source-over';
        if (rp.panelPoly && !rp.panelOverflow) {
          octx.beginPath();
          rp.panelPoly.forEach(([px, py], k) => { if (k === 0) octx.moveTo(px, py); else octx.lineTo(px, py); });
          octx.closePath();
          octx.clip();
        }
        octx.drawImage(l.canvas, 0, 0);
        octx.restore();
      }
      if (l.panelPoly && !l.panelHiddenFrame) {
        octx.save();
        octx.beginPath();
        l.panelPoly.forEach(([px, py], k) => { if (k === 0) octx.moveTo(px, py); else octx.lineTo(px, py); });
        octx.closePath();
        octx.strokeStyle = '#000000';
        octx.lineWidth = 2;
        octx.stroke();
        octx.restore();
      }
    });
    if (opts && opts.includeMarks && marksLayerWanted()) drawBleedMarksOn(octx, 1);
    return out;
  }

  function loadImageUrlIntoEditor(url, name) {
    edInitOnce();
    const img = new Image();
    img.onload = () => {
      const w = Math.min(4096, img.naturalWidth || 64);
      const h = Math.min(4096, img.naturalHeight || 64);
      state.w = w;
      state.h = h;
      $('ed-w').value = w;
      $('ed-h').value = h;
      const presetEl = $('ed-preset');
      if (presetEl) {
        const key = `${w}x${h}`;
        presetEl.value = [...presetEl.options].some(o => o.value === key) ? key : 'custom';
      }
      // Imagem externa: tela livre (sem papel/DPI/sangria).
      ensureDefaultPage();
      const m = curPageMeta();
      if (m) { m.paper = 'custom'; m.bleed.enabled = false; m.marks.enabled = false; }
      syncMarksLayer();
      syncPaperControls();
      const l = createLayer(name || 'Imagem', w, h);
      l.ctx.drawImage(img, 0, 0, w, h);
      state.layers = [l];
      state.activeLayer = 0;
      state.undoStack.length = 0;
      state.redoStack.length = 0;
      state.sourceName = name || 'editada';
      state.btmaskSource = null;
      state.galleryFileName = ''; state.galleryOwnedFile = '';
      state.projectPath = window.btProjectOriginPath || ''; window.btProjectOriginPath = '';
      // Documento novo na mesma pagina: invalida miniatura anterior.
      const entry = curPageEntry();
      if (entry) entry.thumb = '';
      state._thumbDirty = true;
      renderLayersList();
      renderPagesStrip();
      edFitView();
    };
    img.src = url;
  }

  window.openInEditor = async function (url, fileName) {
    const tabBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (tabBtn) tabBtn.click();
    if (window.switchEditorTab) switchEditorTab('image');
    // Se a imagem da galeria tem projeto .btpic anexo, reabre com todas as camadas
    if (fileName) {
      try {
        const chk = await fetch('/api/image/exists?name=' + encodeURIComponent(fileName)).then(r => r.json());
        if (chk && chk.has_btpic) {
          const r = await fetch('/api/image/btpic?name=' + encodeURIComponent(fileName));
          if (r.ok) {
            await loadBtpicData(await r.json(), fileName);
            state.galleryFileName = fileName;
            state.galleryOwnedFile = fileName;
            if (window.setStatus) setStatus(`📂 "${fileName}" reaberto com ${state.layers.length} camadas (projeto .btpic da galeria).`);
            return;
          }
        }
      } catch (e) { }
    }
    loadImageUrlIntoEditor(url, fileName || 'galeria');
    setTimeout(() => { state.galleryFileName = fileName || ''; state.galleryOwnedFile = ''; }, 50);
  };

  window.edCloseImage = function () {
    if (state.undoStack.length && !confirm('Fechar a imagem atual e limpar a tela do Editor?')) return;
    state.pendingShape = null;
    state.shapeDrag = null;
    edNewCanvas(32, 32);
    if (window.setStatus) setStatus('Imagem fechada.');
  };

  window.edIsDirty = function () {
    return { dirty: state.undoStack.length > 0, label: state.sourceName || state.galleryFileName || 'imagem.png' };
  };

  window.edForceClear = function () {
    state.pendingShape = null;
    state.shapeDrag = null;
    state.polyPts = [];
    state.freePts = [];
    edNewCanvas(32, 32);
  };

  window.edOpenFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (/\.btmask$/i.test(file.name)) { window.edOpenBtmaskFile(input); return; }
    if (/\.(ps[db]|ora|kra|xcf|lip)$/i.test(file.name)) {
      input.value = '';
      (async () => {
        try {
          if (window.showLoading) showLoading('Lendo arquivo .PSD...', 40, file.name);
          const bytes = new Uint8Array(await file.arrayBuffer());
          let bin = '';
          for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
          const r = await fetch('/api/image/decode-psd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data_b64: btoa(bin) }) });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.ok) throw new Error(d.message || 'Falha ao ler .PSD');
          if (d.btpic && Array.isArray(d.btpic.layers)) {
            await loadBtpicData(d.btpic, file.name);
            if (window.setStatus) setStatus(`📂 "${file.name}" aberto com ${d.btpic.layers.length} camada(s) do PSD.` + ((d.warnings || []).length ? ' Avisos: ' + d.warnings.join(' ') : ''));
          } else {
            loadImageUrlIntoEditor(d.data_url, file.name.replace(/\.[^.]+$/, ''));
            if ((d.warnings || []).length && window.setStatus) setStatus(d.warnings.join(' '));
          }
        } catch (e) { alert('Não foi possível abrir o PSD: ' + e.message); }
        finally { if (window.hideLoading) hideLoading(); }
      })();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => loadImageUrlIntoEditor(reader.result, file.name.replace(/\.[^.]+$/, ''));
    reader.readAsDataURL(file);
    input.value = '';
  };

  // PNG exportado leva a descrição da página ativa num chunk iTXt
  // "Description" (UTF-8) — ver pngWithAltText. JPG/PSD/SVG não levam;
  // o PDF leva como PDF marcado quando a opção está marcada
  // (patch v1.10.29, ver altPdfOptionState).
  async function pngBlobWithAltText(blob, includeAlt) {
    const alt = includeAlt === false ? '' : pageAltText(curPageMeta());
    if (!alt || !blob) return blob;
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return new Blob([pngWithAltText(bytes, alt)], { type: 'image/png' });
    } catch (e) { return blob; }
  }
  function pngDataUrlWithAltText(dataUrl, includeAlt) {
    const alt = includeAlt === false ? '' : pageAltText(curPageMeta());
    if (!alt || !dataUrl || !dataUrl.startsWith('data:image/png;base64,')) return dataUrl;
    try {
      const raw = atob(dataUrl.slice('data:image/png;base64,'.length));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const out = pngWithAltText(bytes, alt);
      let bin = '';
      for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, Array.from(out.subarray(i, i + 32768)));
      return 'data:image/png;base64,' + btoa(bin);
    } catch (e) { return dataUrl; }
  }
  window.edDownloadPng = async function () {
    const blob = await new Promise(res => flattenToCanvas().toBlob(res, 'image/png'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await pngBlobWithAltText(blob));
    a.download = (state.sourceName || 'pixelart') + '_edit.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // Opt-out + alerta discreto das descrições neste modal. O opt-out
  // só vale onde a descrição iria (PNG iTXt) e nunca apaga a
  // descrição do documento; o alerta é inline, ignorável e não
  // bloqueia. "Não avisar de novo" fica em localStorage
  // (bt_ed_alt_export_warn = '0'); "Ignorar" esconde só nesta abertura.
  window.edRefreshAltExportUi = function () {
    const fmt = $('ed-exp-fmt')?.value || 'png';
    const chk = $('ed-exp-alt-optout');
    const note = $('ed-exp-alt-optout-note');
    const applies = altOptOutApplies(fmt);
    if (chk) {
      chk.disabled = !applies;
      if (!applies) chk.checked = false;
    }
    if (note) {
      note.textContent = applies
        ? (fmt === 'pdf'
          ? 'Vale para o PDF marcado: marcado, o PDF sai sem texto alternativo. Não apaga a descrição do documento: o .btpic continua guardando.'
          : 'Vale para o PNG (iTXt). Não apaga a descrição do documento: o .btpic continua guardando.')
        : (fmt === 'btpic'
          ? 'Salvar o .btpic continua guardando as descrições no documento; o opt-out vale para a exportação em PNG e no PDF marcado.'
          : ((fmt === 'alt-txt' || fmt === 'alt-json')
            ? 'Você escolheu exportar só as descrições, então o opt-out não se aplica a este formato.'
            : 'Este formato já não leva descrição, então o opt-out não se aplica.'));
    }
    // Opção do PDF marcado: visível só no PDF, desabilitada com o
    // motivo (sem descrição ou opt-out marcado). Texto sempre visível.
    const pdfState = altPdfOptionState(
      state.pages.map(e => e.meta), fmt, !!(chk && chk.checked));
    const pdfWrap = $('ed-exp-alt-pdf-wrap');
    if (pdfWrap) pdfWrap.style.display = pdfState.visible ? 'flex' : 'none';
    const pdfChk = $('ed-exp-alt-pdf');
    if (pdfChk) {
      pdfChk.disabled = pdfState.disabled;
      if (pdfState.disabled) pdfChk.checked = false;
    }
    const pdfNote = $('ed-exp-alt-pdf-note');
    if (pdfNote) pdfNote.textContent = pdfState.reason;
    let dismissed = !!state._altWarnIgnored;
    try { dismissed = dismissed || localStorage.getItem('bt_ed_alt_export_warn') === '0'; } catch (e) { }
    const warn = altExportWarningState(
      state.pages.map(e => e.meta), fmt, !!(chk && chk.checked), dismissed);
    const box = $('ed-exp-alt-warning');
    if (box) box.style.display = warn.show ? 'flex' : 'none';
    const txt = $('ed-exp-alt-warning-text');
    if (txt) txt.textContent = warn.message;
  };
  window.edDismissAltExportWarning = function (forever) {
    if (forever) {
      try { localStorage.setItem('bt_ed_alt_export_warn', '0'); } catch (e) { }
    } else {
      state._altWarnIgnored = true;
    }
    window.edRefreshAltExportUi();
  };

  const EXP_HINTS = {
    png: 'Exporta imagem achatada (sem camadas 📌/Guia 3D). Marque ou desmarque fundo transparente e escolha a escala. O texto alternativo da página vai embutido no PNG (chunk iTXt Description), salvo se você marcar o opt-out das descrições.',
    jpg: 'Formato compactado ideal para fotos. Fundo transparente é preenchido com a cor escolhida.',
    btmask: 'Máscara VTuber (.btmask): só para documento aberto de um .btmask — devolve partes, páginas de humor/componentes, nomes/ordem, transparência, posição/escala/rotação e os metadados não editados do modelo.',
    btpic: 'Formato nativo editável (.btpic): preserva todas as camadas, pastas, referências 📌, Guia 3D, quadros de HQ e o texto alternativo de cada página, SEM crop automático.',
    psd: 'Exporta camadas e pastas para Photoshop/Krita/GIMP (aplica crop nos quadros não vazáveis; omite 📌/Guia 3D).',
    svg: 'Abre o vetorizador para gerar arte vetorial (.SVG) compatível com CorelDRAW, Illustrator e Inkscape.',
    pdf: 'Exporta a(s) página(s) achatada(s) como documento .PDF (papel, DPI e sangria vão em mm; com mais de 1 página escolha normal, brochura ou 2 por folha). Marcando "Incluir texto alternativo no PDF (PDF marcado)", a descrição definida em cada página vai no PDF para leitor de tela, na ordem de leitura; sem marcar (ou com o opt-out das descrições), o PDF sai como antes, sem descrição.',
    'alt-txt': 'Exporta só as descrições (texto alternativo) de todas as páginas num arquivo .TXT em ordem de leitura (capa, alerta na sua ponta, miolo numerado, contracapa, lombada), pronto para colar onde for publicar. Página sem descrição sai marcada como "(sem descrição)"; descrição por quadro sai quadro a quadro.',
    'alt-json': 'Exporta só as descrições (texto alternativo) de todas as páginas num arquivo .JSON estruturado, em ordem de leitura, com tipo da página, número/rótulo e alt_text (vazio quando não há descrição); com quadros descritos, cada página ganha o campo opcional alt_panels.',
  };

  // Arquivo acompanhante do texto alternativo (.txt/.json): só as
  // descrições, em ordem de leitura, UTF-8. Não mexe na arte nem no
  // que já funciona (.btpic, PNG iTXt, prévia, PDF marcado opcional);
  // JPG/PSD/SVG continuam sem alt.
  window.edExportAltTextCompanion = async function (fmt, baseName, dest) {
    const kind = fmt === 'alt-json' ? 'json' : 'txt';
    const metas = state.pages.map(e => e.meta);
    const content = kind === 'json'
      ? altTextCompanionJson(metas, state.readingDirection, baseName)
      : altTextCompanionTxt(metas, state.readingDirection, baseName);
    const blob = new Blob([content], {
      type: kind === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const fileName = altTextCompanionFileName(baseName, kind);
    const described = metas.filter(m => pageAltText(m)).length;
    await saveBlobWithDest(blob, fileName, kind, dest === 'gallery' ? 'browser' : dest,
      `💬 ${fileName} salvo! (${described} de ${metas.length} página(s) com descrição)`);
  };

  window.edExportFmtChanged = function () {
    const fmt = $('ed-exp-fmt')?.value || 'png';
    if ($('ed-exp-png-opts')) $('ed-exp-png-opts').style.display = fmt === 'png' ? 'flex' : 'none';
    if ($('ed-exp-jpg-opts')) $('ed-exp-jpg-opts').style.display = fmt === 'jpg' ? 'flex' : 'none';
    if ($('ed-exp-hint')) $('ed-exp-hint').textContent = EXP_HINTS[fmt] || '';
    // Prova (marcações) e DPI de exportação: só para raster e PDF.
    const showProof = fmt === 'png' || fmt === 'jpg' || fmt === 'pdf';
    if ($('ed-exp-proof-wrap')) $('ed-exp-proof-wrap').style.display = showProof ? 'flex' : 'none';
    if ($('ed-exp-dpi-wrap')) $('ed-exp-dpi-wrap').style.display = showProof ? 'flex' : 'none';
    // Layout do PDF: só aparece com mais de 1 página.
    const showPdfLayout = fmt === 'pdf' && state.pages.length > 1;
    if ($('ed-exp-pdf-layout-wrap')) $('ed-exp-pdf-layout-wrap').style.display = showPdfLayout ? 'flex' : 'none';
    // "Visualizar impressão" no diálogo de exportação: só para PDF/impressão.
    // O botão abre a prévia com o layout, a prova e o DPI já escolhidos aqui.
    if ($('ed-exp-preview-wrap')) $('ed-exp-preview-wrap').style.display = fmt === 'pdf' ? 'flex' : 'none';
    // Versão do .btpic: v1 só é ofertado com 1 página.
    if ($('ed-exp-btpic-ver-wrap')) $('ed-exp-btpic-ver-wrap').style.display = fmt === 'btpic' ? 'flex' : 'none';
    const v1opt = $('ed-exp-btpic-ver')?.querySelector('option[value="v1"]');
    if (v1opt) {
      v1opt.disabled = state.pages.length > 1;
      v1opt.textContent = state.pages.length > 1 ? 'v1 (só 1 página — indisponível)' : 'v1 (legado, só 1 página)';
    }
    const destSel = $('ed-exp-dest');
    if (destSel) {
      const galOpt = destSel.querySelector('option[value="gallery"]');
      const galOk = fmt === 'png' || fmt === 'jpg' || fmt === 'btpic';
      if (galOpt) galOpt.disabled = !galOk;
      if (!galOk && destSel.value === 'gallery') destSel.value = 'browser';
    }
    const destWrap = $('ed-exp-dest-wrap');
    if (destWrap) destWrap.style.display = fmt === 'svg' ? 'none' : 'flex';
    window.edRefreshAltExportUi();
  };

  window.edOpenExportModal = function () {
    const m = $('ed-export-modal');
    if (!m) return;
    if ($('ed-exp-name')) $('ed-exp-name').value = (state.sourceName || 'arte').replace(/\.[a-z0-9]+$/i, '');
    if ($('ed-exp-dpi')) $('ed-exp-dpi').value = 'auto';
    if ($('ed-exp-proof')) $('ed-exp-proof').checked = false;
    if ($('ed-exp-pdf-layout')) $('ed-exp-pdf-layout').value = 'normal';
    if ($('ed-exp-btpic-ver')) $('ed-exp-btpic-ver').value = 'auto';
    if ($('ed-exp-alt-optout')) $('ed-exp-alt-optout').checked = false;
    if ($('ed-exp-alt-pdf')) $('ed-exp-alt-pdf').checked = false;
    const _orig = state.projectPath || '';
    ['ed-exp-dest-original', 'ed-exp-dest-copy'].forEach(id => {
      const o = $(id); if (o) o.style.display = _orig ? '' : 'none';
    });
    const _note = $('ed-exp-dest-path');
    if (_note) _note.textContent = _orig
      ? 'Arquivo original do projeto: ' + _orig + ' — “Salvar no original” sobrescreve esse caminho (backup automático antes); “cópia/.btpic” grava ao lado, sem tocar nele.'
      : '';
    state._altWarnIgnored = false;
    window.edExportFmtChanged();
    m.style.display = 'flex';
  };

  async function saveBlobWithDest(blob, fileName, ext, dest, statusOk) {
    if (dest === 'choose' && window.showSaveFilePicker) {
      const mimeMap = {
        png: { 'image/png': ['.png'] },
        jpg: { 'image/jpeg': ['.jpg', '.jpeg'] },
        btpic: { 'application/json': ['.btpic'] },
        btmask: { 'application/json': ['.btmask'] },
        psd: { 'application/octet-stream': ['.psd'] },
        pdf: { 'application/pdf': ['.pdf'] },
        txt: { 'text/plain': ['.txt'] },
        json: { 'application/json': ['.json'] },
      };
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: mimeMap[ext] ? [{ description: ext.toUpperCase(), accept: mimeMap[ext] }] : undefined,
        });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        if (window.setStatus && statusOk) setStatus(statusOk + ' (' + handle.name + ')');
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    if (window.setStatus && statusOk) setStatus(statusOk);
  }

  async function saveRasterToGallery(dataUrl, fileName, withBtpic, btpicVersion) {
    const clean = (fileName || 'arte.png').replace(/[^\w.-]/g, '_');
    let overwrite = false;
    try {
      const chk = await fetch('/api/image/exists?name=' + encodeURIComponent(clean)).then(r => r.json());
      if (chk.exists) {
        if (state.galleryOwnedFile && state.galleryOwnedFile === clean) {
          overwrite = true;
        } else {
          const mode = await openSaveDialog(true, clean);
          if (mode === 'cancel') return;
          overwrite = mode === 'overwrite';
        }
      }
    } catch (e) {}
    const label = clean.replace(/\.[a-z0-9]+$/i, '');
    if (window.setStatus) setStatus('Salvando na Galeria...');
    const r = await fetch('/api/image/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label,
        file_name: clean,
        overwrite,
        data_url: dataUrl,
        btpic: withBtpic ? await buildBtpicJsonWithProgress(btpicVersion === 'v1' ? 'v1' : 'v2') : null,
        prompt: 'Exportada no Editor de Imagens',
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || d.error || ('HTTP ' + r.status));
    state.galleryFileName = d.file_name || clean;
    state.galleryOwnedFile = state.galleryFileName;
    state.sourceName = state.galleryFileName.replace(/\.[a-z0-9]+$/i, '');
    if (window.setStatus) setStatus((d.overwritten ? 'Atualizado na Galeria: ' : 'Salvo na Galeria: ') + state.galleryFileName + (d.has_btpic ? ' (+ .btpic)' : ''));
    if (window.loadGallery && d.overwritten) loadGallery(true);
    else if (window.prependGalleryCard) prependGalleryCard(d, 'Exportada no Editor');
  }

  // DPI de exportação: padrão = DPI da página; pode subir para 300 (reescala os px).
  function exportDpiValue() {
    const v = $('ed-exp-dpi')?.value || 'auto';
    if (v === 'auto') return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  }


  async function saveToProjectFile(fmt, dataUrl, btpicTxt, mode) {
    const orig = state.projectPath || '';
    if (!orig) { alert('Esta imagem não veio de um arquivo de projeto.'); return; }
    if (mode === 'original' && !confirm('Sobrescrever o arquivo original do projeto?\n\n' + orig + '\n\nUm backup (.bak com data/hora) será criado ao lado antes.')) return;
    const r = await fetch('/api/project/save-image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: orig, mode, format: fmt, data_url: dataUrl || '', btpic: btpicTxt || '' }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
    if (window.setStatus) setStatus('💾 Salvo em: ' + d.path + (d.backup ? ' (backup: ' + d.backup + ')' : ''));
    if (window.loadGallery) loadGallery();
  }

  async function exportFlatRaster(fmt, baseName, dest) {
    const proof = !!$('ed-exp-proof')?.checked;
    const flat = flattenToCanvas({ includeMarks: proof });
    let sc = fmt === 'png' ? (parseInt($('ed-exp-scale')?.value, 10) || 1) : 1;
    const expDpi = exportDpiValue();
    const pageDpi = (curPageMeta() && curPageMeta().dpi) || DEFAULT_DPI;
    if (expDpi && expDpi !== pageDpi) sc = sc * expDpi / pageDpi;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(flat.width * sc));
    out.height = Math.max(1, Math.round(flat.height * sc));
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const useTransp = fmt === 'png' && ($('ed-exp-transp')?.checked !== false);
    if (!useTransp) {
      ctx.fillStyle = fmt === 'jpg' ? ($('ed-exp-jpg-bg')?.value || '#ffffff') : ($('ed-exp-bg')?.value || '#ffffff');
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(flat, 0, 0, out.width, out.height);
    const mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
    const q = fmt === 'jpg' ? Math.max(0.1, Math.min(1, (parseInt($('ed-exp-q')?.value, 10) || 92) / 100)) : undefined;
    const fileName = `${baseName}${proof ? '_prova' : ''}.${fmt}`;
    const includeAlt = !($('ed-exp-alt-optout')?.checked);
    if (dest === 'project-original' || dest === 'project-copy') {
      try { await saveToProjectFile(fmt, fmt === 'png' ? pngDataUrlWithAltText(out.toDataURL(mime, q), includeAlt) : out.toDataURL(mime, q), '', dest === 'project-original' ? 'original' : 'copy'); }
      catch (e) { alert('Não deu para salvar no projeto: ' + e.message); }
      return;
    }
    if (dest === 'gallery') {
      try { await saveRasterToGallery(fmt === 'png' ? pngDataUrlWithAltText(out.toDataURL(mime, q), includeAlt) : out.toDataURL(mime, q), fileName, needsBtpic()); }
      catch (e) { alert('Não deu para salvar na galeria: ' + e.message); }
      return;
    }
    let blob = await new Promise(res => out.toBlob(res, mime, q));
    if (fmt === 'png') blob = await pngBlobWithAltText(blob, includeAlt);
    await saveBlobWithDest(blob, fileName, fmt, dest, `💾 ${fileName} salvo!`);
  }

  // Documento .btpic v2 (multipágina). Arquivo novo é sempre v2.
  // (Antes: payload v1 de página única; o v1 só é gerado por buildBtpicPayloadV1 ao salvar legado.)
  function buildBtpicPayload() {
    return buildBtpicDoc();
  }

  // Barra de progresso (ui/progress.js); sem ela, um objeto vazio que não faz nada.
  function edJob(title, detail) {
    if (window.btProgress) return window.btProgress.start(title, detail, { immediate: true });
    return { update() { return this; }, detail() { return this; }, done() {}, fail() {} };
  }
  const edNextFrame = () => new Promise(r => setTimeout(r, 0));

  // Monta o .btpic (camadas -> PNG) mostrando a barra antes, para a tela não parecer travada.
  // version: 'v2' (padrão) ou 'v1' (só mono página, legado).
  async function buildBtpicJsonWithProgress(version) {
    const job = edJob('Preparando projeto', `Convertendo ${state.layers.length} camada(s)…`);
    await edNextFrame();
    try {
      const doc = version === 'v1' ? buildBtpicPayloadV1() : buildBtpicPayload();
      const txt = JSON.stringify(doc);
      job.done(`Projeto pronto (${(txt.length / 1048576).toFixed(1)} MB)`);
      return txt;
    } catch (e) {
      job.fail(e.message || String(e));
      throw e;
    }
  }

  // Decide a versão ao salvar. v1 aberto: pergunta manter v1 ou atualizar para v2 (recomendado).
  // Retorna 'v1', 'v2' ou null (cancelado). v1 só é ofertado com 1 página.
  function resolveSaveVersion() {
    const forced = $('ed-exp-btpic-ver')?.value || 'auto';
    if (state.pages.length > 1) {
      if (forced === 'v1') {
        alert('O formato .btpic v1 só guarda 1 página. Este projeto tem ' + state.pages.length + ' páginas — salve como v2.');
        return null;
      }
      return 'v2';
    }
    if (forced === 'v1') {
      // alt_text é dado só-v2, como papel/sangria: salvar em v1 perde.
      if (state.pages.some(e => pageAltText(e.meta) || pageAltPanels(e.meta).length)
          && !confirm('O texto alternativo da página (inclusive por quadro) só existe no .btpic v2. Salvar como v1 (legado) perde a descrição.\n\nSalvar como v1 mesmo assim?')) return null;
      return 'v1';
    }
    if (forced === 'v2') { state.btpicVersion = 2; return 'v2'; }
    if (state.btpicVersion === 1) {
      const upgrade = confirm('Este projeto foi aberto no formato antigo (.btpic v1, 1 página).\n\nOK = Atualizar para v2 (recomendado: várias páginas, papel/DPI/sangria e texto alternativo por página)\nCancelar = Manter v1 (só 1 página, sem os metadados novos — inclusive sem o texto alternativo)');
      if (upgrade) { state.btpicVersion = 2; return 'v2'; }
      return 'v1';
    }
    return 'v2';
  }

  // Precisa do projeto editável? (mais de uma camada ou recursos que se perdem ao achatar)
  function needsBtpic() {
    return state.layers.length > 1 || state.layers.some(l => l.isGroup || l.isRef || l.isGuide3D || l.panelPoly || l.opacity < 1 || (l.blend && l.blend !== 'source-over'));
  }

  window.edSaveBtpic = async function (baseName, dest) {
    const version = resolveSaveVersion();
    if (!version) return;
    if (dest === 'gallery') {
      try { await saveRasterToGallery(flattenToCanvas().toDataURL('image/png'), `${baseName || 'projeto'}.png`, true, version); }
      catch (e) { alert('Não deu para salvar na galeria: ' + e.message); }
      return;
    }
    if (dest === 'project-original' || dest === 'project-copy') {
      try { await saveToProjectFile('btpic', '', await buildBtpicJsonWithProgress(version), dest === 'project-original' ? 'original' : 'copy'); }
      catch (e) { alert('Não deu para salvar no projeto: ' + e.message); }
      return;
    }
    const blob = new Blob([await buildBtpicJsonWithProgress(version)], { type: 'application/json' });
    await saveBlobWithDest(blob, `${baseName || 'projeto'}.btpic`, 'btpic', dest || 'browser', `💾 Projeto .btpic (${version}) salvo com todas as camadas e quadros sem crop!`);
  };

  // Carrega as camadas de UM payload de página no estado (usado por loadBtpicData e pela troca de aba).
  // Carrega os objetos-camada de um payload (sem tocar no state): a Junta
  // usa para materializar a página parceira sem trocar a página ativa.
  async function loadLayerObjects(layerData, w, h, job) {
    const loaded = [];
    let li = 0;
    for (const ld of (layerData || [])) {
      li++;
      if (job) job.update((li - 1) / (layerData.length || 1), `Camada ${li} de ${layerData.length}: ${ld.name || 'Camada'}`);
      const nl = createLayer(ld.name || 'Camada', w, h);
        nl.id = ld.id || nl.id;
        nl.visible = ld.visible !== false;
        nl.opacity = ld.opacity != null ? ld.opacity : 1;
        nl.blend = ld.blend || 'source-over';
        if (ld.isGroup) nl.isGroup = true;
        if (ld.groupId) nl.groupId = ld.groupId;
        if (ld.collapsed) nl.collapsed = true;
        if (ld.linked) nl.linked = true;
        if (ld.isRef) nl.isRef = true;
        if (ld.isGuide3D) nl.isGuide3D = true;
        if (ld.exportable) nl.exportable = true;
        if (ld.guide3d) nl.guide3d = ld.guide3d;
        if (ld.panelPoly) nl.panelPoly = ld.panelPoly;
        if (ld.panelOverflow) nl.panelOverflow = true;
        if (ld.panelHiddenFrame) nl.panelHiddenFrame = true;
        if (ld.textData && typeof ld.textData === 'object') nl.textData = ld.textData;
        if (ld.psdText && typeof ld.psdText === 'object') nl.psdText = ld.psdText;
        if (ld.btmask && typeof ld.btmask === 'object') nl.btmask = ld.btmask;
      if (ld.data_url && !nl.isGroup) {
        await new Promise(res => {
          const im = new Image();
          im.onload = () => { nl.ctx.drawImage(im, 0, 0, w, h); res(); };
          im.onerror = res;
          im.src = ld.data_url;
        });
      }
      loaded.push(nl);
    }
    return loaded;
  }
  async function loadPageLayers(payload, displayName, opts) {
    if (!payload || !Array.isArray(payload.layers)) throw new Error('Arquivo .btpic inválido.');
    const w = Math.max(1, Math.min(MAX_CANVAS_PX, Number(payload.w) || 32));
    const h = Math.max(1, Math.min(MAX_CANVAS_PX, Number(payload.h) || 32));
    state.w = w;
    state.h = h;
    if ($('ed-w')) $('ed-w').value = w;
    if ($('ed-h')) $('ed-h').value = h;
    const job = edJob('Abrindo ' + (displayName || 'projeto'), `${payload.layers.length} camada(s)…`);
    let loaded;
    try {
      loaded = await loadLayerObjects(payload.layers, w, h, job);
    } catch (e) {
      job.fail(e.message || String(e));
      throw e;
    }
    job.done(`${loaded.length} camada(s) carregada(s)`);
    state.layers = loaded.length ? loaded : [createLayer('Camada 1', w, h)];
    state.layers.forEach(l => { if (l.textData) computeTextBox(l); });
    state.activeLayer = Math.max(0, Math.min(state.layers.length - 1, Number(payload.activeLayer) || 0));
    if (!opts || opts.clearUndo !== false) {
      state.undoStack.length = 0;
      state.redoStack.length = 0;
    }
    syncMarksLayer();
    syncSymmetryFromPage();
    renderLayersList();
  }

  async function loadBtpicData(data, displayName) {
    edInitOnce();
    if (window.btProjectOriginPath) { state.projectPath = window.btProjectOriginPath; window.btProjectOriginPath = ''; }
    // Paleta gravada no arquivo: mescla na de trabalho (sem duplicar) e
    // reconstrói as amostras — é o round-trip salvar/reabrir.
    if (data && Array.isArray(data.custom_colors) && window.BTColorPicker) {
      window.BTColorPicker.mergeDocumentColors(data.custom_colors);
      buildPalette();
    }
    state.btmaskSource = (data && data.btmask_source && typeof data.btmask_source === 'object')
      ? data.btmask_source : null;
    state.selectedPages = [];
    // v2: documento multipágina {format:'biazzitech-pic-v2', version:2, pages:[...]}.
    // V2 sem pages é recusado com o erro atual.
    if (data && (data.format === 'biazzitech-pic-v2' || data.version === 2)) {
      if (!Array.isArray(data.pages) || !data.pages.length) throw new Error('Arquivo .btpic inválido.');
      state.btpicVersion = 2;
      state.title = String(data.title || displayName || 'projeto').replace(/\.[a-z0-9]+$/i, '');
      state.readingDirection = normalizeReadingDirection(data.reading_direction);
      state.pages = data.pages.map((p, i) => {
        if (!p || !Array.isArray(p.layers)) throw new Error('Arquivo .btpic inválido.');
        // Normaliza a chave legada acentuada para a canônica do Python ("Oficio").
        const paperKey = p.paper === 'Ofício' ? 'Oficio' : (p.paper || 'custom');
        const meta = defaultPageMeta({
          id: p.id,
          title: p.title || ('Página ' + (i + 1)),
          paper: paperKey,
          orientation: p.orientation || 'portrait',
          dpi: p.dpi || DEFAULT_DPI,
          bleed: { enabled: !!(p.bleed && p.bleed.enabled), mm: (p.bleed && p.bleed.mm) || DEFAULT_BLEED_MM },
          marks: { enabled: !!(p.marks && p.marks.enabled), include_in_proof: !!(p.marks && p.marks.include_in_proof) },
          symmetry: normalizeSymmetryMeta(p.symmetry),
          layout_id: p.layout_id || null,
          is_cover_front: !!p.is_cover_front,
          is_cover_back: !!p.is_cover_back,
          is_alert: !!p.is_alert,
          is_spine: !!p.is_spine,
          spread_id: p.spread_id || null,
          alt_text: normalizeAltText(p.alt_text),
          alt_panels: normalizeAltPanels(p.alt_panels),
          btmask: (p.btmask && typeof p.btmask === 'object') ? p.btmask : null,
        });
        const entry = newPageEntry(meta, { w: p.w, h: p.h, activeLayer: p.activeLayer || 0, layers: p.layers });
        if (p.thumb) entry.thumb = p.thumb;
        return entry;
      });
      if (state.btmaskSource) state.pages.forEach((e, i) => applyBtmaskNameLink(i));
      state.activePage = Math.max(0, Math.min(Number(data.activePage) || 0, state.pages.length - 1));
      const entry = curPageEntry();
      state.undoStack = entry.undoStack;
      state.redoStack = entry.redoStack;
      await loadPageLayers(entry.payload, displayName);
      state.sourceName = state.title;
      syncPaperControls();
      renderPagesStrip();
      edFitView();
      return;
    }
    // v1 legado: abre normal, embrulhado como 1 página, sem converter em disco.
    // Ao salvar, pergunta manter v1 ou atualizar para v2 (ver edSaveBtpic).
    if (!data || !Array.isArray(data.layers)) throw new Error('Arquivo .btpic inválido.');
    state.btpicVersion = 1;
    state.readingDirection = 'ocidental'; // v1 não tem direção: padrão ocidental
    const meta = defaultPageMeta({
      title: String(displayName || 'projeto').replace(/\.[a-z0-9]+$/i, ''),
      paper: 'custom',
      dpi: null,
      bleed: { enabled: false, mm: 0 },
      marks: { enabled: false, include_in_proof: false },
    });
    state.pages = [newPageEntry(meta, { w: data.w, h: data.h, activeLayer: data.activeLayer || 0, layers: data.layers })];
    state.activePage = 0;
    state.title = meta.title;
    const entry = curPageEntry();
    state.undoStack = entry.undoStack;
    state.redoStack = entry.redoStack;
    await loadPageLayers(entry.payload, displayName);
    state.sourceName = meta.title;
    syncPaperControls();
    renderPagesStrip();
    edFitView();
  }

  // ---------- Modo capa: o Editor de Texto usa este editor para a capa/contracapa ----------
  // Guarda o que estava aberto, edita a capa e, ao concluir, devolve { btpic, png } e restaura tudo.
  let coverSess = null;
  function coverBar(show, title) {
    let bar = $('ed-cover-bar');
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ed-cover-bar';
      bar.className = 'ed-cover-bar';
      const pane = $('ed-pane-image');
      if (pane) pane.insertBefore(bar, pane.firstChild);
    }
    bar.innerHTML = '';
    const lbl = document.createElement('span');
    lbl.innerHTML = '📕 Editando: <b></b> <small>— tudo do editor vale aqui (camadas, textos, letreiros, imagens). Importe a arte em 📄 Arquivo.</small>';
    lbl.querySelector('b').textContent = title || 'capa';
    const ok = document.createElement('button');
    ok.className = 'primary-btn'; ok.textContent = '✔ Concluir e voltar ao documento';
    ok.onclick = () => window.edCoverFinish(true);
    const no = document.createElement('button');
    no.className = 'mini-btn'; no.textContent = '✕ Descartar alterações';
    no.onclick = () => { if (confirm('Descartar as alterações desta capa?')) window.edCoverFinish(false); };
    bar.append(lbl, ok, no);
  }
  window.edCoverActive = () => !!coverSess;
  window.edCoverSession = async function (o) {
    if (coverSess) { alert('Já tem uma capa aberta no Editor de Imagens. Conclua ou descarte antes.'); return false; }
    edInitOnce();
    const stash = buildBtpicPayload();
    stash.preview = '';
    coverSess = { o, stash, keep: { sourceName: state.sourceName, galleryFileName: state.galleryFileName, galleryOwnedFile: state.galleryOwnedFile } };
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (window.switchTab) switchTab('editors', edBtn);
    if (window.switchEditorTab) switchEditorTab('image');
    try {
      if (o.btpic) await loadBtpicData(o.btpic, o.title);
      else {
        window.edNewCanvas(o.w, o.h);
        const l = state.layers[0];
        l.name = 'Fundo';
        l.ctx.fillStyle = o.bg || '#ffffff';
        l.ctx.fillRect(0, 0, state.w, state.h);
        if (o.imageUrl) {   // imagem pronta: entra numa camada, cobrindo a página
          await new Promise(res => {
            const im = new Image();
            im.onload = () => {
              const nl = createLayer('Arte', state.w, state.h);
              const z = Math.max(state.w / im.width, state.h / im.height);
              const dw = im.width * z, dh = im.height * z;
              nl.ctx.imageSmoothingEnabled = true;
              nl.ctx.imageSmoothingQuality = 'high';
              nl.ctx.drawImage(im, (state.w - dw) / 2, (state.h - dh) / 2, dw, dh);
              state.layers.push(nl);
              state.activeLayer = state.layers.length - 1;
              res();
            };
            im.onerror = res;
            im.src = o.imageUrl;
          });
        }
        renderLayersList();
        renderAll();
      }
      state.sourceName = String(o.title || 'capa');
      state.galleryFileName = ''; state.galleryOwnedFile = '';
      state.undoStack.length = 0; state.redoStack.length = 0;
    } catch (e) {
      coverSess = null;
      alert('Não deu para abrir a capa: ' + e.message);
      return false;
    }
    coverBar(true, o.title);
    if (window.setStatus) setStatus(`📕 ${o.title || 'Capa'}: ${state.w}×${state.h} px. Ao terminar, clique em "Concluir e voltar ao documento".`);
    return true;
  };
  window.edCoverFinish = async function (keepIt) {
    if (!coverSess) return;
    const sess = coverSess;
    let res = null;
    if (keepIt) {
      const job = edJob('Guardando a capa', 'Montando a imagem…');
      await edNextFrame();
      try { const bt = buildBtpicPayload(); res = { btpic: bt, png: bt.preview, w: state.w, h: state.h }; job.done('Capa pronta'); }
      catch (e) { job.fail(e.message); alert('Não deu para guardar a capa: ' + e.message); return; }
    }
    coverSess = null;
    coverBar(false);
    try { await loadBtpicData(sess.stash, sess.keep.sourceName || 'projeto'); } catch (e) { window.edNewCanvas(); }
    Object.assign(state, sess.keep);
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (window.switchTab) switchTab('editors', edBtn);
    if (window.switchEditorTab) switchEditorTab('doc');
    try { if (res) await sess.o.onDone(res); else if (sess.o.onCancel) sess.o.onCancel(); }
    catch (e) { alert('Erro ao aplicar a capa: ' + e.message); }
  };

  // ---------------- .btmask no Editor de Imagens ----------------
  // Abre a máscara VTuber como documento multipágina 640x640 (palco da
  // máscara): página Base/Neutra com cada parte como camada nomeada na
  // ordem de render e uma página por humor/expressão, com os
  // componentes como camadas sobre cópias identificadas da base.
  // Cada camada guarda em layer.btmask a geometria neutra (centro,
  // caixa, escala, rotação, âncora) e a parte original; exportar de
  // volta recorta a camada editada pela transformada inversa e
  // preserva os metadados não editados do arquivo de origem
  // (state.btmaskSource, que também viaja no .btpic).
  function btmaskHash(str) {
    let h = 5381;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return s.length + ':' + h.toString(36);
  }
  function btmaskDraw(part, cx, cy, bw, bh, rot, scaleY, opacity) {
    const p = part || {};
    return {
      cx: cx + (Number(p.offsetX) || 0), cy: cy + (Number(p.offsetY) || 0),
      bw, bh, rot: (rot || 0) + (Number(p.rotOffset) || 0),
      scale: Math.max(0.05, Math.min(4, p.scale == null ? 1 : Number(p.scale) || 1)),
      scaleY: scaleY == null ? 1 : scaleY,
      anchorX: p.anchorX == null ? 0.5 : Math.max(0, Math.min(1, Number(p.anchorX))),
      anchorY: p.anchorY == null ? 0.5 : Math.max(0, Math.min(1, Number(p.anchorY))),
      flipH: !!p.flipH, opacity: opacity == null ? 1 : opacity,
      sourceRect: Array.isArray(p.sourceRect) ? p.sourceRect.slice() : null,
    };
  }
  function btmaskLayerSpecs(cfgRaw) {
    const M = window.BtVtuberMask;
    if (!M) throw new Error('Módulo VTuber não carregado.');
    const cfg = M.sanitizeConfig(cfgRaw);
    const anchors = M.neutralAnchors();
    const neu = cfg.neutral || {};
    const layerOpts = M.sanitizeLayerOptions(cfg.layerOptions);
    const orderIds = M.layerOrder(layerOpts);
    const model = cfg.model;
    const isCustom = cfg.example === 'custom' && !!model;
    const shift = parent => parent === 'head'
      ? { x: (neu.headX || 0) * 34 + (neu.yaw || 0) * 14, y: (neu.headY || 0) * 22 + (neu.pitch || 0) * 10, rot: (neu.roll || 0) * 7 }
      : { x: (neu.headX || 0) * 10 + (neu.yaw || 0) * 5, y: (neu.headY || 0) * 7 + (neu.pitch || 0) * 3, rot: (neu.roll || 0) * 2 };
    const defOf = id => M.PART_DEFS.find(d => d.id === id);
    function partSpec(def, part, setting) {
      const merged = Object.assign({}, part, setting || {});
      const sh = shift(def.parent);
      let x = anchors[def.id].x + def.offset[0] + sh.x;
      let y = anchors[def.id].y + def.offset[1] + sh.y;
      if ((def.id === 'earL' || def.id === 'earR') && model) {
        const side = def.id === 'earL' ? -1 : 1;
        if (model.ears.position === 'side') { x += side * 28; y += 72; }
        if (model.ears.position === 'low') { x += side * 8; y += 150; }
      }
      if (def.id === 'eyeL' || def.id === 'eyeR') { x += (neu.gazeX || 0) * 7; y += (neu.gazeY || 0) * 4; }
      const scaleY = def.id === 'mouth' ? 0.38 + (neu.mouthOpen || 0) * 0.85 : 1;
      return {
        name: def.label, dataUrl: part.dataUrl, visible: merged.visible !== false,
        btmask: { role: 'part', id: def.id, original: part, setting: setting || null,
                  draw: btmaskDraw(merged, x, y, def.box[0], def.box[1], sh.rot, scaleY) },
      };
    }
    function eyeClosedSpec(eyeId, part, setting) {
      const def = defOf(eyeId);
      const merged = Object.assign({}, part, setting || {});
      const sh = shift('head');
      const x = anchors[eyeId].x + def.offset[0] + sh.x;
      const y = anchors[eyeId].y + def.offset[1] + sh.y;
      return {
        name: def.label + ' fechado', dataUrl: part.dataUrl, visible: false,
        btmask: { role: 'eyeClosed', id: eyeId, original: part, setting: setting || null,
                  draw: btmaskDraw(merged, x, y, def.box[0], def.box[1], sh.rot, 1) },
      };
    }
    function viewSpec(view, part) {
      const aspect = Math.max(0.25, Math.min(2.5, (part.w || 1) / Math.max(1, part.h || 1)));
      let bh = 590, bw = Math.min(560, bh * aspect);
      if (bw >= 560) bh = bw / aspect;
      return {
        name: 'Vista — ' + view.label, dataUrl: part.dataUrl,
        visible: view.id === 'front' && model.baseVisible,
        btmask: { role: 'view', id: view.id, original: part,
                  draw: btmaskDraw(part, 320, 330, bw, bh, 0, 1,
                                   view.id === 'front' ? model.baseOpacity : 1) },
      };
    }
    function itemSpec(item) {
      const aspect = Math.max(0.1, Math.min(5, (item.w || 1) / Math.max(1, item.h || 1)));
      return {
        name: item.name || 'Item customizado', dataUrl: item.dataUrl,
        visible: item.visible !== false,
        btmask: { role: 'item', id: item.id, original: item,
                  draw: btmaskDraw(item, item.x, item.y,
                                   150 * Math.min(1, aspect), 150 / Math.max(1, aspect), 0, 1) },
      };
    }
    function componentSpec(exprId, compId, part) {
      const comp = M.EXPRESSION_COMPONENTS.find(c => c.id === compId);
      const def = defOf(comp.part);
      const sh = shift('head');
      const bw = compId === 'brows' ? 230 : def.box[0];
      const bh = compId === 'brows' ? 44 : def.box[1];
      const cx = compId === 'brows' ? 320 + sh.x : anchors[def.id].x + def.offset[0] + sh.x;
      const cy = anchors[def.id].y + def.offset[1] + sh.y + (compId === 'brows' ? -(neu.brow || 0) * 4 : 0);
      return {
        name: comp.label, dataUrl: part.dataUrl, visible: part.visible !== false,
        btmask: { role: 'component', id: compId, expression: exprId, original: part,
                  draw: btmaskDraw(part, cx, cy, bw, bh, sh.rot, 1) },
      };
    }
    function legacySpec(exprId, part) {
      const sh = shift('head');
      return {
        name: 'Expressão (imagem legada)', dataUrl: part.dataUrl, visible: part.visible !== false,
        btmask: { role: 'legacy', id: 'legacy', expression: exprId, original: part,
                  draw: btmaskDraw(part, 320 + sh.x, 285 + sh.y, 360, 300, sh.rot, 1) },
      };
    }
    function lizSpec(id, name, role, expression) {
      const assets = window.BtLizandraPng || {};
      const asset = assets[id];
      const geo = M.lizandraStageRect(id);
      if (!asset || !geo) return null;
      const rect = geo.rect;
      const original = { dataUrl: asset.src, w: asset.w, h: asset.h, scale: 1,
                         offsetX: 0, offsetY: 0, rotOffset: 0, flipH: false,
                         visible: true, z: 0, anchorX: 0.5, anchorY: 0.5 };
      return {
        name, dataUrl: asset.src, visible: role !== 'eyeClosed',
        btmask: { role, id, expression: expression || null, original, lizandraAsset: id,
                  draw: { cx: rect[0] + rect[2] / 2, cy: rect[1] + rect[3] / 2,
                          bw: rect[2], bh: rect[3], rot: geo.rot || 0, scale: 1,
                          scaleY: 1, anchorX: 0.5, anchorY: 0.5, flipH: false,
                          opacity: 1, sourceRect: null } },
      };
    }
    // Ordem de render: partes (z + ordem combinável), itens, mãos/cauda
    // à frente e franja por último — igual ao renderCustomMask.
    const frontIds = ['handL', 'handR'];
    if (layerOpts.tailFront) frontIds.push('tail');
    const isFront = spec => (spec.btmask.role === 'part' || spec.btmask.role === 'base-copy') &&
      (frontIds.includes(spec.btmask.id) ||
       (layerOpts.fringeFront && spec.btmask.id === 'hairFront'));
    const base = [];
    let warning = '';
    if (isCustom) {
      M.VIEW_DEFS.forEach(v => { if (model.views[v.id]) base.push(viewSpec(v, model.views[v.id])); });
      const defs = M.PART_DEFS.slice().sort((a, b) => {
        const za = (model.partSettings[a.id] && model.partSettings[a.id].z) ||
                   (cfg.parts[a.id] && cfg.parts[a.id].z) || 0;
        const zb = (model.partSettings[b.id] && model.partSettings[b.id].z) ||
                   (cfg.parts[b.id] && cfg.parts[b.id].z) || 0;
        return (za - zb) || (orderIds.indexOf(a.id) - orderIds.indexOf(b.id));
      });
      const partSpecs = [];
      defs.forEach(def => {
        if (def.id === 'tail' && !model.tailEnabled) return;
        const part = cfg.parts[def.id];
        if (part) partSpecs.push(partSpec(def, part, model.partSettings[def.id]));
        if ((def.id === 'eyeL' || def.id === 'eyeR') && model.eyeClosed[def.id])
          partSpecs.push(eyeClosedSpec(def.id, model.eyeClosed[def.id], model.partSettings[def.id]));
      });
      base.push(...partSpecs.filter(sp => !isFront(sp)));
      model.items.slice().sort((a, b) => (a.z || 0) - (b.z || 0))
        .forEach(item => base.push(itemSpec(item)));
      base.push(...partSpecs.filter(isFront));
    } else {
      orderIds.forEach(id => {
        const def = defOf(id);
        if (cfg.parts[id]) base.push(partSpec(def, cfg.parts[id], null));
        else if (cfg.example === 'lizandra') {
          const sp = lizSpec(id, def.label, 'part');
          if (sp) base.push(sp);
        }
        if (cfg.example === 'lizandra' && (id === 'eyeL' || id === 'eyeR')) {
          const sp = lizSpec(id === 'eyeL' ? 'eyeClosedL' : 'eyeClosedR',
                             def.label + ' fechado', 'eyeClosed');
          if (sp) { sp.btmask.id = id; base.push(sp); }
        }
      });
      if (cfg.example === 'lizandra')
        warning = 'Lizandra padrão: as PNGs embutidas foram materializadas em camadas para editar.';
      if (!base.length) {
        warning = 'Este .btmask não guarda PNGs das partes (personagem desenhado por código); nada para editar em camadas.';
        base.push({ name: 'Sem PNGs no .btmask (desenhado por código)', dataUrl: '',
                    visible: true, btmask: { role: 'placeholder', id: cfg.example, export: false } });
      }
    }
    const pages = [{ title: 'Base / Neutra', btmask: { kind: 'base' }, layers: base }];
    function expressionPage(exprId, label, compSpecs, hideIds) {
      const layers = base.map(sp => {
        const copy = JSON.parse(JSON.stringify(sp));
        copy.name = 'Base — ' + sp.name;
        copy.btmask = Object.assign({}, copy.btmask, { role: 'base-copy', export: false });
        if (hideIds.includes(sp.btmask.id) && sp.btmask.role === 'part') copy.visible = false;
        return copy;
      });
      let at = layers.findIndex(isFront);
      if (at < 0) at = layers.length;
      layers.splice(at, 0, ...compSpecs);
      pages.push({ title: 'Expressão — ' + label,
                   btmask: { kind: 'expression', expression: exprId }, layers });
    }
    if (isCustom) {
      M.EXPRESSION_DEFS.forEach(expr => {
        const e = model.expressions[expr.id];
        if (!e) return;
        const comps = [];
        const hide = [];
        if (e.legacy) comps.push(legacySpec(expr.id, e.legacy));
        M.EXPRESSION_COMPONENTS.forEach(comp => {
          const part = e.components && e.components[comp.id];
          if (!part) return;
          comps.push(componentSpec(expr.id, comp.id, part));
          if (comp.id === 'brows') hide.push('browL', 'browR');
          else hide.push(comp.part);
        });
        expressionPage(expr.id, expr.label, comps, hide);
      });
    } else if (cfg.example === 'lizandra') {
      const lizExpr = [['happy', 'Alegre', 'exprHappy'], ['angry', 'Brava', 'exprAngry'],
        ['sad', 'Triste / preocupada', 'exprSad'], ['surprised', 'Surpresa', 'exprSurprised'],
        ['bored', 'Entediada', 'exprBored'], ['embarrassed', 'Envergonhada', 'exprEmbarrassed'],
        ['pout', 'Beicinho', 'exprPout'], ['wink', 'Piscadinha / língua', 'exprWink']];
      lizExpr.forEach(([id, label, asset]) => {
        const sp = lizSpec(asset, 'Patch de expressão — ' + label, 'liz-expression', id);
        if (sp) expressionPage(id, label, [sp], ['eyeL', 'eyeR', 'browL', 'browR', 'mouth']);
      });
      const mo = lizSpec('mouthOpen', 'Boca aberta', 'liz-mouth-open', 'mouthOpen');
      if (mo) expressionPage('mouthOpen', 'Boca aberta', [mo], ['mouth']);
    }
    return { cfg, pages, warning };
  }
  function btmaskLoadImage(dataUrl) {
    return new Promise((res, rej) => {
      if (!dataUrl) { res(null); return; }
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('Imagem de parte inválida no .btmask.'));
      im.src = dataUrl;
    });
  }
  async function btmaskSpecsToBtpic(specs, title) {
    const pages = [];
    for (const page of specs.pages) {
      const layers = [];
      for (const spec of page.layers) {
        const c = document.createElement('canvas');
        c.width = 640; c.height = 640;
        const g = c.getContext('2d');
        const img = await btmaskLoadImage(spec.dataUrl);
        const d = spec.btmask && spec.btmask.draw;
        if (img && d) {
          let sx = 0, sy = 0, sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
          if (Array.isArray(d.sourceRect) && d.sourceRect.length === 4) {
            sx = d.sourceRect[0] * sw; sy = d.sourceRect[1] * sh;
            sw *= d.sourceRect[2]; sh *= d.sourceRect[3];
          }
          g.save();
          g.globalAlpha = d.opacity == null ? 1 : d.opacity;
          g.translate(d.cx, d.cy);
          g.rotate((d.rot || 0) * Math.PI / 180);
          g.scale(d.scale * (d.flipH ? -1 : 1), d.scale * (d.scaleY == null ? 1 : d.scaleY));
          g.drawImage(img, sx, sy, sw, sh, -d.bw * d.anchorX, -d.bh * d.anchorY, d.bw, d.bh);
          g.restore();
        }
        const dataUrl = c.toDataURL('image/png');
        const meta = JSON.parse(JSON.stringify(spec.btmask || {}));
        meta.importHash = btmaskHash(dataUrl);
        layers.push({ name: spec.name, visible: spec.visible !== false, opacity: 1,
                      blend: 'source-over', btmask: meta, data_url: dataUrl });
      }
      const thumbC = document.createElement('canvas');
      thumbC.width = 128; thumbC.height = 128;
      const tg = thumbC.getContext('2d');
      for (const layer of layers) {
        if (layer.visible === false) continue;
        const im = await btmaskLoadImage(layer.data_url);
        if (im) tg.drawImage(im, 0, 0, 128, 128);
      }
      pages.push({ title: page.title, w: 640, h: 640, paper: 'custom', dpi: null,
                   thumb: thumbC.toDataURL('image/png'),
                   bleed: { enabled: false, mm: 0 }, marks: { enabled: false, include_in_proof: false },
                   btmask: page.btmask, activeLayer: Math.max(0, layers.length - 1), layers });
    }
    return { format: 'biazzitech-pic-v2', version: 2, title, activePage: 0,
             reading_direction: 'ocidental', pages, btmask_source: specs.cfg };
  }
  async function edOpenBtmaskData(data, displayName) {
    if (!data || data.format !== 'biazzitech-mask' || (data.version !== 1 && data.version !== 2))
      throw new Error('Arquivo .btmask inválido ou incompatível.');
    const specs = btmaskLayerSpecs(data);
    const title = String(displayName || 'mascara').replace(/\.btmask$/i, '');
    const doc = await btmaskSpecsToBtpic(specs, title);
    await loadBtpicData(doc, displayName);
    state.galleryFileName = ''; state.galleryOwnedFile = '';
    if (window.setStatus) setStatus(`🎭 .btmask "${displayName}" aberto: ${specs.pages.length} página(s) (base + expressões), ` +
      `${specs.pages[0].layers.length} camadas nomeadas na base. Edite e exporte de volta em 📦 Exportar / Salvar → BTMASK.` +
      (specs.warning ? ' ' + specs.warning : ''));
    return specs;
  }
  window.edOpenBtmaskFile = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      await edOpenBtmaskData(JSON.parse(await file.text()), file.name);
    } catch (err) {
      alert('Erro ao abrir .btmask: ' + err.message);
    }
    input.value = '';
  };
  // Recorta a camada editada de volta para a imagem da parte, pela
  // transformada inversa da geometria neutra guardada na camada.
  async function btmaskCropLayer(layer) {
    const meta = layer.btmask;
    const d = meta.draw, orig = meta.original || {};
    const sr = d.sourceRect;
    const ow = Math.max(1, Math.round((orig.w || d.bw) * (sr ? sr[2] : 1)));
    const oh = Math.max(1, Math.round((orig.h || d.bh) * (sr ? sr[3] : 1)));
    const img = await btmaskLoadImage(layer.data_url);
    const out = document.createElement('canvas');
    out.width = ow; out.height = oh;
    const g = out.getContext('2d');
    const rad = (d.rot || 0) * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const sx = d.scale * (d.flipH ? -1 : 1);
    const sy = d.scale * (d.scaleY == null ? 1 : d.scaleY);
    // out = A * layer + t, com A = diag(ow/bw, oh/bh) * S^-1 * R^-1
    const a = (ow / d.bw) * cos / sx, b = (oh / d.bh) * -sin / sy;
    const c = (ow / d.bw) * sin / sx, dd = (oh / d.bh) * cos / sy;
    const ex = ow * d.anchorX - (a * d.cx + c * d.cy);
    const ey = oh * d.anchorY - (b * d.cx + dd * d.cy);
    g.setTransform(a, b, c, dd, ex, ey);
    g.drawImage(img, 0, 0);
    const part = Object.assign({}, orig, { dataUrl: out.toDataURL('image/png'), w: ow, h: oh });
    delete part.sourceRect;
    return part;
  }
  // Componente reconhecido pelo nome da camada, mesma convenção dos
  // auto-rigs (normPtStr + palavras-chave), para página de humor criada
  // no editor sem metadado de componente.
  function btmaskComponentFromLayerName(name) {
    const norm = (window.VidRig2D && window.VidRig2D.normPtStr)
      ? window.VidRig2D.normPtStr
      : (v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const nm = norm(name);
    if (/\b(olho esquerdo|eye ?l|eyel)\b/.test(nm)) return 'eyeL';
    if (/\b(olho direito|eye ?r|eyer)\b/.test(nm)) return 'eyeR';
    if (/sobrancelha|brow/.test(nm)) return 'brows';
    if (/\b(boca|mouth)\b/.test(nm)) return 'mouth';
    if (/rosto|face|expressao|humor|patch|legad/.test(nm)) return 'legacy';
    return null;
  }
  // Camada solta da página de humor -> parte do componente: recorta o
  // bbox alfa, completa com transparência até o aspecto da caixa do
  // componente (sem distorcer) e guarda escala/offset pela posição.
  async function btmaskPartFromCanvasLayer(layer, compId) {
    const M = window.BtVtuberMask;
    const img = await btmaskLoadImage(layer.data_url);
    if (!img) return null;
    const src = document.createElement('canvas');
    src.width = img.naturalWidth || img.width || 640;
    src.height = img.naturalHeight || img.height || 640;
    const sg = src.getContext('2d');
    sg.drawImage(img, 0, 0);
    let data;
    try { data = sg.getImageData(0, 0, src.width, src.height).data; }
    catch (e) { return null; }
    let minX = src.width, minY = src.height, maxX = -1, maxY = -1;
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
      if (data[(y * src.width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX < minX) return null;
    const anchors = M.neutralAnchors();
    let cx = 320, cy = 285, bw = 360, bh = 300;
    if (compId && compId !== 'legacy') {
      const comp = M.EXPRESSION_COMPONENTS.find(c => c.id === compId);
      const def = M.PART_DEFS.find(d => d.id === comp.part);
      bw = compId === 'brows' ? 230 : def.box[0];
      bh = compId === 'brows' ? 44 : def.box[1];
      cx = compId === 'brows' ? 320 : anchors[def.id].x + def.offset[0];
      cy = anchors[def.id].y + def.offset[1];
    }
    const cropW = maxX - minX + 1, cropH = maxY - minY + 1;
    const aspect = bw / bh;
    const padW = Math.max(cropW, Math.round(cropH * aspect));
    const padH = Math.max(cropH, Math.round(cropW / aspect));
    const out = document.createElement('canvas');
    out.width = padW; out.height = padH;
    out.getContext('2d').drawImage(src, minX, minY, cropW, cropH,
      Math.round((padW - cropW) / 2), Math.round((padH - cropH) / 2), cropW, cropH);
    return { dataUrl: out.toDataURL('image/png'), w: padW, h: padH,
             scale: Math.max(0.05, Math.min(4, padW / bw)),
             offsetX: (minX + cropW / 2) - cx, offsetY: (minY + cropH / 2) - cy,
             rotOffset: 0, flipH: false, visible: layer.visible !== false,
             z: 0, anchorX: 0.5, anchorY: 0.5 };
  }
  async function buildBtmaskFromEditor() {
    const M = window.BtVtuberMask;
    if (!M || !state.btmaskSource)
      throw new Error('Este documento não veio de um .btmask. Abra um .btmask no Editor de Imagens primeiro.');
    stashActivePage();
    const cfg = JSON.parse(JSON.stringify(state.btmaskSource));
    const pages = state.pages.map(e => ({ meta: e.meta, payload: e.payload }));
    // Nome com humor vincula também na exportação (página criada/renomeada
    // fora do fluxo); duplicado/conflito para com erro claro, sem
    // sobrescrever silenciosamente o slot já vinculado.
    pages.forEach((p, i) => {
      const plan = btmaskNameLinkPlan(pages.map(x => x.meta), i, M.EXPRESSION_DEFS);
      if (plan.recognized && plan.conflictIdx >= 0)
        throw new Error('Conflito de humor: "' + plan.recognized.label +
          '" está no nome da página ' + (i + 1) + ' ("' + (p.meta.title || '') +
          '"), mas já está vinculado à página ' + (plan.conflictIdx + 1) +
          '. Renomeie uma delas ou apague a duplicada.');
      if (plan.recognized) p.meta.btmask = plan.target;
    });
    const seenLinks = {};
    pages.forEach((p, i) => {
      const link = p.meta.btmask;
      if (!link) return;
      const key = link.kind === 'base' ? 'base' : 'expression:' + link.expression;
      if (seenLinks[key] != null)
        throw new Error('Conflito de humor: duas páginas vinculadas ao mesmo slot (' +
          btmaskPageLinkLabel(p.meta) + '): páginas ' + (seenLinks[key] + 1) +
          ' e ' + (i + 1) + '. Renomeie ou apague a duplicada.');
      seenLinks[key] = i;
    });
    const basePage = pages.find(p => p.meta.btmask && p.meta.btmask.kind === 'base') || pages[0];
    const exprPages = {};
    pages.forEach(p => {
      if (p.meta.btmask && p.meta.btmask.kind === 'expression')
        exprPages[p.meta.btmask.expression] = p;
    });
    const edited = [];
    const isEdited = layer => layer.btmask && layer.btmask.importHash &&
      btmaskHash(layer.data_url) !== layer.btmask.importHash;
    pages.forEach(p => (p.payload.layers || []).forEach(l => {
      if (l.btmask && l.btmask.export !== false && isEdited(l)) edited.push(l);
      else if (!l.btmask && p.meta.btmask && p.meta.btmask.kind === 'expression' &&
               btmaskComponentFromLayerName(l.name)) edited.push(l);
    }));
    const ignored = pages.reduce((n, p) => n + (p.payload.layers || [])
      .filter(l => !l.btmask && !(p.meta.btmask && p.meta.btmask.kind === 'expression' &&
        btmaskComponentFromLayerName(l.name))).length, 0);
    // Lizandra padrão editada vira modelo próprio: o arquivo dela não
    // guarda PNGs, então as camadas materializadas passam a ser as
    // partes/expressões do modelo (sem edição, sai o arquivo original).
    if (cfg.example === 'lizandra' && edited.length) {
      const model = M.createCustomModel('Lizandra (editada)');
      const out = Object.assign({}, cfg, { example: 'custom', version: 2,
        template: 'vtuber-mask-v2', parts: {}, model });
      const anchors = M.neutralAnchors();
      for (const layer of basePage.payload.layers || []) {
        const meta = layer.btmask;
        if (!meta || meta.export === false) continue;
        const part = isEdited(layer) ? await btmaskCropLayer(layer)
                                     : Object.assign({}, meta.original);
        if (meta.role === 'part') {
          const def = M.PART_DEFS.find(x => x.id === meta.id);
          const d = meta.draw;
          part.scale = Math.max(0.05, Math.min(4, d.bw / def.box[0]));
          part.anchorX = 0.5; part.anchorY = 0.5;
          part.offsetX = d.cx - (anchors[meta.id].x + def.offset[0]);
          part.offsetY = d.cy - (anchors[meta.id].y + def.offset[1]);
          part.rotOffset = d.rot || 0;
          part.visible = layer.visible !== false;
          out.parts[meta.id] = part;
        } else if (meta.role === 'eyeClosed') {
          model.eyeClosed[meta.id] = part;
        }
      }
      model.views.front = out.parts.torso || null;
      model.baseVisible = false;
      for (const [exprId, page] of Object.entries(exprPages)) {
        for (const layer of page.payload.layers || []) {
          const meta = layer.btmask;
          if (meta && meta.export === false) continue;
          if (!meta) {
            const compId = btmaskComponentFromLayerName(layer.name);
            if (!compId) continue;
            const part = await btmaskPartFromCanvasLayer(layer, compId);
            if (!part) continue;
            model.expressions[exprId] = model.expressions[exprId] || { components: {} };
            if (compId === 'legacy') model.expressions[exprId].legacy = part;
            else model.expressions[exprId].components[compId] = part;
            continue;
          }
          const part = isEdited(layer) ? await btmaskCropLayer(layer)
                                       : Object.assign({}, meta.original);
          if (meta.role === 'component') {
            model.expressions[exprId] = model.expressions[exprId] || { components: {} };
            model.expressions[exprId].components[meta.id] = part;
          } else if (meta.role === 'legacy') {
            model.expressions[exprId] = model.expressions[exprId] || { components: {} };
            model.expressions[exprId].legacy = part;
          } else if (meta.role === 'liz-expression') {
            part.scale = meta.draw.bw / 360;
            part.anchorX = 0.5; part.anchorY = 0.5;
            part.offsetX = meta.draw.cx - 320;
            part.offsetY = meta.draw.cy - 285;
            model.expressions[exprId] = { components: {}, legacy: part };
          } else if (meta.role === 'liz-mouth-open') {
            model.expressions.mouthOpen = { components: { mouth: part } };
          }
        }
      }
      return { cfg: M.sanitizeConfig(out), edited: edited.length, ignored, converted: true };
    }
    const model = cfg.model;
    const seen = { part: {}, view: {}, item: {}, eyeClosed: {} };
    const layers = (basePage.payload.layers || []);
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i], meta = layer.btmask;
      if (!meta || meta.export === false) continue;
      if (seen[meta.role]) seen[meta.role][meta.id] = true;
      const part = isEdited(layer) ? await btmaskCropLayer(layer) : null;
      if (meta.role === 'part') {
        if (part) cfg.parts[meta.id] = part;
        if (model) {
          model.partSettings[meta.id] = Object.assign({}, model.partSettings[meta.id] || {},
            { visible: layer.visible !== false, z: i });
        } else if (cfg.parts[meta.id]) cfg.parts[meta.id].visible = layer.visible !== false;
      } else if (meta.role === 'view' && model) {
        if (part) model.views[meta.id] = part;
        if (meta.id === 'front') model.baseVisible = layer.visible !== false;
      } else if (meta.role === 'eyeClosed' && model) {
        if (part) model.eyeClosed[meta.id] = part;
      } else if (meta.role === 'item' && model) {
        const item = model.items.find(x => x.id === meta.id);
        if (item) {
          if (part) Object.assign(item, part);
          item.name = layer.name; item.visible = layer.visible !== false; item.z = i;
        }
      }
    }
    // Camada apagada no editor apaga o slot no .btmask.
    Object.keys(cfg.parts || {}).forEach(id => { if (!seen.part[id]) delete cfg.parts[id]; });
    if (model) {
      M.VIEW_DEFS.forEach(v => { if (model.views[v.id] && !seen.view[v.id]) model.views[v.id] = null; });
      ['eyeL', 'eyeR'].forEach(id => {
        if (model.eyeClosed[id] && !seen.eyeClosed[id]) model.eyeClosed[id] = null;
      });
      model.items = model.items.filter(item => seen.item[item.id]);
      const exprIds = [...new Set([...Object.keys(model.expressions || {}),
                                    ...Object.keys(exprPages)])];
      for (const exprId of exprIds) {
        const page = exprPages[exprId];
        if (!page) { delete model.expressions[exprId]; continue; }
        const expr = model.expressions[exprId] || { components: {} };
        model.expressions[exprId] = expr;
        const seenComp = {};
        for (const layer of page.payload.layers || []) {
          const meta = layer.btmask;
          if (meta && meta.export === false) continue;
          if (!meta) {
            const compId = btmaskComponentFromLayerName(layer.name);
            if (!compId) continue;
            const part = await btmaskPartFromCanvasLayer(layer, compId);
            if (!part) continue;
            seenComp[compId] = true;
            if (compId === 'legacy') expr.legacy = part;
            else expr.components[compId] = part;
          } else if (meta.role === 'component') {
            seenComp[meta.id] = true;
            if (isEdited(layer)) expr.components[meta.id] = await btmaskCropLayer(layer);
            else expr.components[meta.id] = Object.assign({}, meta.original,
              { visible: layer.visible !== false });
          } else if (meta.role === 'legacy') {
            seenComp.legacy = true;
            if (isEdited(layer)) expr.legacy = await btmaskCropLayer(layer);
            else expr.legacy = Object.assign({}, meta.original,
              { visible: layer.visible !== false });
          }
        }
        M.EXPRESSION_COMPONENTS.forEach(comp => {
          if (expr.components[comp.id] && !seenComp[comp.id])
            delete expr.components[comp.id];
        });
        if (expr.legacy && !seenComp.legacy) delete expr.legacy;
        if (!expr.legacy && !Object.keys(expr.components || {}).length)
          delete model.expressions[exprId];
      }
    }
    return { cfg: M.sanitizeConfig(cfg), edited: edited.length, ignored, converted: false };
  }
  window.edSaveBtmask = async function (baseName, dest) {
    try {
      const built = await buildBtmaskFromEditor();
      const blob = new Blob([JSON.stringify(built.cfg, null, 2)], { type: 'application/json' });
      const name = `${baseName || state.sourceName || 'mascara'}.btmask`;
      await saveBlobWithDest(blob, name, 'btmask', dest === 'gallery' ? 'browser' : (dest || 'browser'),
        `🎭 ${name} salvo (${built.edited} camada(s) editada(s) recortada(s) de volta` +
        (built.converted ? '; Lizandra editada virou modelo próprio' : '') +
        (built.ignored ? `; ${built.ignored} camada(s) sem vínculo .btmask ignorada(s)` : '') + ')!');
    } catch (err) {
      alert('Erro ao exportar .btmask: ' + err.message);
    }
  };
  window.edOpenBtmaskData = edOpenBtmaskData;
  window.edBtmaskLayerSpecs = btmaskLayerSpecs;
  window.edBuildBtmaskFromEditor = buildBtmaskFromEditor;

  window.edOpenBtpicFile = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data && data.format === 'biazzitech-mask') {
        await edOpenBtmaskData(data, file.name);
        input.value = '';
        return;
      }
      await loadBtpicData(data, file.name);
      state.galleryFileName = ''; state.galleryOwnedFile = '';
      state.galleryOwnedFile = '';
      if (window.setStatus) setStatus(`📂 Projeto "${file.name}" carregado (${state.pages.length} página(s), ${state.layers.length} camadas na ativa)${state.btpicVersion === 1 ? ' — formato v1 antigo: ao salvar, escolha manter v1 ou atualizar para v2.' : ''}!`);
    } catch (err) {
      alert('Erro ao abrir .btpic: ' + err.message);
    }
    input.value = '';
  };

  window.edRunUnifiedExport = function () {
    const fmt = $('ed-exp-fmt')?.value || 'png';
    const dest = $('ed-exp-dest')?.value || 'browser';
    const baseName = ($('ed-exp-name')?.value || state.sourceName || 'arte').trim().replace(/\.[a-z0-9]+$/i, '') || 'arte';
    if ($('ed-export-modal')) $('ed-export-modal').style.display = 'none';
    if (fmt === 'png' || fmt === 'jpg') exportFlatRaster(fmt, baseName, dest);
    else if (fmt === 'btpic') window.edSaveBtpic(baseName, dest);
    else if (fmt === 'btmask') window.edSaveBtmask(baseName, dest);
    else if (fmt === 'psd') window.edExportPsd(baseName, dest);
    else if (fmt === 'svg') window.edOpenVectorizeModal();
    else if (fmt === 'pdf') window.edExportPdf(baseName, dest);
    else if (fmt === 'alt-txt' || fmt === 'alt-json') window.edExportAltTextCompanion(fmt, baseName, dest);
  };

  function populateSaveStorySelect() {
    const sel = $('ed-save-story');
    if (!sel) return;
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

  let _saveResolver = null;
  window.edResolveSaveModal = function (choice) {
    const ov = $('ed-save-overlay');
    if (ov) ov.style.display = 'none';
    if ((choice === 'overwrite' || choice === 'copy') && $('ed-save-remember')?.checked) {
      try { localStorage.setItem('bt_ed_save_mode', choice); } catch (e) { }
    }
    if (_saveResolver) {
      const fn = _saveResolver;
      _saveResolver = null;
      fn(choice || 'cancel');
    }
  };

  function openSaveDialog(isExisting, suggestedName) {
    populateSaveStorySelect();
    const ov = $('ed-save-overlay');
    $('ed-save-title').textContent = isExisting ? '💾 Imagem já existe na galeria' : '💾 Salvar na Galeria';
    $('ed-save-msg').textContent = isExisting ? `O arquivo "${suggestedName}" já consta na galeria. O que deseja fazer?` : '';
    $('ed-save-name-wrap').style.display = isExisting ? 'none' : 'flex';
    $('ed-save-name').value = suggestedName.replace(/\.png$/i, '');
    $('ed-save-rem-wrap').style.display = isExisting ? 'flex' : 'none';
    $('ed-save-remember').checked = false;
    $('ed-save-btn-new').style.display = isExisting ? 'none' : '';
    $('ed-save-btn-copy').style.display = isExisting ? '' : 'none';
    $('ed-save-btn-over').style.display = isExisting ? '' : 'none';
    ov.style.display = 'flex';
    return new Promise(res => { _saveResolver = res; });
  }

  window.edSaveToGallery = async function () {
    if (window.loadLoreUniverses && (!window.loreListUniverses || !loreListUniverses().length)) {
      await loadLoreUniverses();
    }
    const dataUrl = flattenToCanvas().toDataURL('image/png');
    let fileName = state.galleryFileName || '';
    let overwrite = false;
    let storyMeta = { universe_id: '', universe_name: '', work_id: '', work_title: '' };

    const readStoryMeta = () => {
      const v = $('ed-save-story')?.value;
      if (v) { try { storyMeta = JSON.parse(v); } catch (e) { } }
    };

    // Primeira vez salvando este desenho (novo ou vindo de fora do Editor): deixa escolher o nome
    if (!fileName || state.galleryOwnedFile !== fileName) {
      const suggested = (fileName || state.sourceName || 'pixelart').replace(/\.[a-z0-9]+$/i, '');
      const act = await openSaveDialog(false, suggested);
      if (act === 'cancel') return;
      const clean = (($('ed-save-name').value || suggested).trim()).replace(/[^\w-]/g, '_');
      fileName = clean + '.png';
      readStoryMeta();
    }

    try {
      const chk = await fetch('/api/image/exists?name=' + encodeURIComponent(fileName)).then(r => r.json());
      if (chk.exists) {
        let mode = 'ask';
        try { mode = localStorage.getItem('bt_ed_save_mode') || 'ask'; } catch (e) { }
        // Projeto já salvo/reaberto pelo próprio Editor: salvar de novo sobrescreve direto (sem duplicar)
        if (mode !== 'copy' && state.galleryOwnedFile && state.galleryOwnedFile === fileName) mode = 'overwrite';
        if (mode !== 'overwrite' && mode !== 'copy') {
          mode = await openSaveDialog(true, fileName);
          if (mode === 'cancel') return;
          readStoryMeta();
        }
        overwrite = mode === 'overwrite';
      }
    } catch (e) { }

    const label = fileName.replace(/\.png$/i, '');
    if (window.setStatus) setStatus('Salvando imagem na Galeria...');
    try {
      const btpicTxt = needsBtpic() ? await buildBtpicJsonWithProgress() : null;
      const r = await fetch('/api/image/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, file_name: fileName, overwrite, data_url: dataUrl, btpic: btpicTxt, prompt: 'Editada no Editor de Pixel Art', ...storyMeta })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.message || d.error || ('HTTP ' + r.status));
      state.galleryFileName = d.file_name || fileName;
      state.galleryOwnedFile = state.galleryFileName;
      state.sourceName = state.galleryFileName.replace(/\.png$/i, '');
      const layersNote = d.has_btpic ? ` (+ projeto .btpic com ${state.layers.length} camadas)` : (needsBtpic() ? ' — ⚠ camadas NÃO salvas: reinicie o Studio (servidor antigo sem suporte a .btpic)' : '');
      if (window.setStatus) setStatus((d.overwritten ? 'Imagem sobrescrita na Galeria: ' : 'Imagem salva na Galeria: ') + state.galleryFileName + layersNote);
      if (window.loadGallery && d.overwritten) loadGallery(true);
      else if (window.prependGalleryCard) prependGalleryCard(d, 'Editada no Editor');
    } catch (e) {
      alert('Não deu para salvar na galeria: ' + e.message);
    }
  };

  // ---------------- Quadrinhos: Criar Modelo P&B, Importar como Layers e Preencher ----------------
  function polyBounds(poly) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    (poly || []).forEach(([x, y]) => {
      if (x < minX) minX = x; if (y < minY) minY = y;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    });
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  function drawImageCoverIntoPanel(layer, img) {
    const b = layer.panelPoly ? polyBounds(layer.panelPoly) : { x: 0, y: 0, w: state.w, h: state.h };
    const iw = img.naturalWidth || img.width || b.w;
    const ih = img.naturalHeight || img.height || b.h;
    const sc = Math.max(b.w / iw, b.h / ih);
    const dw = iw * sc, dh = ih * sc;
    const dx = b.x + (b.w - dw) / 2;
    const dy = b.y + (b.h - dh) / 2;
    pushUndo('Preencher quadrinho');
    layer.ctx.clearRect(0, 0, state.w, state.h);
    layer.ctx.drawImage(img, dx, dy, dw, dh);
    renderAll();
  }

  window.edOpenComicTemplateCreator = async function () {
    let pw = 768, ph = 1152;
    try {
      const d = await fetch('/api/comic/layouts').then(r => r.json());
      if (d?.page?.width && d?.page?.height) { pw = d.page.width; ph = d.page.height; }
    } catch (e) { }
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (edBtn && window.switchTab) switchTab('editors', edBtn);
    if (window.switchEditorTab) switchEditorTab('image');
    edInitOnce();
    edNewCanvas(pw, ph);
    const l = state.layers[0];
    if (l) {
      l.name = 'Modelo P&B';
      l.ctx.fillStyle = '#ffffff';
      l.ctx.fillRect(0, 0, pw, ph);
    }
    state.color = '#000000';
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('Desenhe as bordas pretas no fundo branco e clique em "📐 Salvar Modelo P&B" para importar!');
  };

  window.edSaveAsComicLayout = async function () {
    const name = prompt('Nome do novo Modelo de Página (P&B):', 'Meu Modelo');
    if (!name || !name.trim()) return;
    const flat = flattenToCanvas();
    const white = document.createElement('canvas');
    white.width = flat.width; white.height = flat.height;
    const wctx = white.getContext('2d');
    wctx.fillStyle = '#ffffff';
    wctx.fillRect(0, 0, white.width, white.height);
    wctx.drawImage(flat, 0, 0);
    const dataUrl = white.toDataURL('image/png');
    try {
      const d = await fetch('/api/comic/layouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import', name: name.trim(), data_url: dataUrl })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao importar modelo');
      if (window.loadLayouts) await loadLayouts(true, d.layout.id);
      if (window.setStatus) setStatus(d.message || 'Modelo P&B importado!');
      alert(d.message || 'Modelo P&B importado com sucesso!');
    } catch (e) {
      alert('Erro ao salvar Modelo P&B: ' + e.message);
    }
  };

  window.edOpenImportLayoutModal = async function () {
    const ov = $('ed-comic-modal'), grid = $('ed-comic-grid');
    if (!ov || !grid) return;
    ov.style.display = 'flex';
    grid.innerHTML = '<span class="ref-name">Carregando modelos...</span>';
    try {
      // Pede o modelo já dimensionado para a página atual (papel/DPI/sangria):
      // o servidor estende o poly do painel com bleed_panel até a borda da sangria.
      const m = curPageMeta();
      let url = '/api/comic/layouts';
      if (m && m.paper && PAPER_PRESETS[m.paper]) {
        const q = new URLSearchParams({
          paper: m.paper,
          dpi: String(m.dpi || DEFAULT_DPI),
          bleed_mm: String((m.bleed && m.bleed.enabled) ? m.bleed.mm : 0),
        });
        url += '?' + q.toString();
      }
      const data = await fetch(url).then(r => r.json());
      updateComicModalInfo(data);
      const rs = $('ed-comic-resize');
      if (rs) rs.onchange = () => updateComicModalInfo(data);
      // "Ajustar modelo à Caixa de Desenho" só existe com a Caixa visível:
      // Marcações ligadas desenham a Caixa de Desenho (recuo de 10 mm do corte).
      // Sangria sozinha não desenha a Caixa, então não habilita a opção.
      const fs = $('ed-comic-fit-safe');
      if (fs) {
        fs.disabled = !comicSafeBoxAvailable();
        fs.title = fs.disabled
          ? 'Ligue Marcações (Caixa de Desenho) na aba Tela & Visão para ajustar o modelo à Caixa de Desenho.'
          : 'Ajusta a grade do modelo para caber dentro da Caixa de Desenho (área segura, recuo de 10 mm do corte), em vez de ocupar a página inteira. Quadros com sangria continuam vazando até a borda da sangria.';
        fs.onchange = () => updateComicModalInfo(data);
      }
      grid.innerHTML = '';
      (data.layouts || []).forEach(lay => {
        const card = document.createElement('button');
        card.className = 'mini-btn';
        card.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px';
        const cv = document.createElement('canvas');
        cv.width = 64; cv.height = 96;
        const g = cv.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 96);
        const k = 64 / data.page.width;
        (lay.panels || []).forEach(p => {
          g.beginPath();
          p.poly.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k));
          g.closePath(); g.fillStyle = '#d6e4f5'; g.fill(); g.strokeStyle = '#000'; g.stroke();
        });
        const lbl = document.createElement('span');
        lbl.style.fontSize = '11px';
        lbl.textContent = `${lay.name} (${lay.count})`;
        card.append(cv, lbl);
        card.onclick = () => {
          ov.style.display = 'none';
          importLayoutAsLayers(lay, data.page);
        };
        grid.appendChild(card);
      });
    } catch (e) {
      grid.innerHTML = `<span class="ref-name">Erro: ${e.message}</span>`;
    }
  };

  // Caixa de Desenho disponível para "Ajustar modelo à Caixa de Desenho":
  // Marcações ligadas (é o toggle que desenha a Caixa, recuo de 10 mm do corte)
  // e área segura com tamanho > 0 na página atual.
  function comicSafeBoxAvailable() {
    const m = curPageMeta();
    if (!m || !(m.marks && m.marks.enabled)) return false;
    const g = marksGeom().safe;
    return g.w > 0 && g.h > 0;
  }

  // Mostra o preset atual e avisa quando o modelo vai ser centrado com sobra
  // (aspecto diferente de 2:3) em vez de distorcer em silêncio.
  function updateComicModalInfo(data) {
    const info = $('ed-comic-preset-info');
    if (!info) return;
    const m = curPageMeta();
    const preset = (m && m.paper && PAPER_PRESETS[m.paper])
      ? `${m.paper} ${m.orientation === 'landscape' ? '(Paisagem)' : '(Retrato)'} · ${m.dpi || DEFAULT_DPI} dpi`
      : `Livre ${state.w}×${state.h} px`;
    const doResize = !!$('ed-comic-resize')?.checked;
    const fitSafe = !!$('ed-comic-fit-safe')?.checked && comicSafeBoxAvailable();
    let warn = '';
    if (data && data.page && data.page.width && data.page.height) {
      const modelAsp = data.page.width / data.page.height;
      const pageAsp = state.w / Math.max(1, state.h);
      const modelTxt = `modelo ${data.page.width}×${data.page.height} px (aspecto ${modelAsp.toFixed(2)})`;
      if (fitSafe) warn = `O modelo vai caber dentro da Caixa de Desenho (área segura, recuo de 10 mm do corte) — sem vazar para a sangria, exceto quadros com sangria.`;
      else if (doResize) warn = `O tamanho da tela vai mudar para o ${modelTxt} (escala 1:1, sem sobra).`;
      else if (Math.abs(modelAsp - pageAsp) > 0.02) warn = `⚠ O ${modelTxt} tem aspecto diferente da tela atual — será centralizado com sobra nas laterais, sem distorcer.`;
      else warn = `O ${modelTxt} cabe na tela atual sem sobra.`;
    }
    if ($('ed-comic-fit-safe') && !comicSafeBoxAvailable()) {
      warn += (warn ? ' ' : '') + 'Ajustar à Caixa de Desenho está desabilitado: ligue Marcações (Caixa de Desenho) na aba Tela & Visão.';
    }
    info.textContent = `Preset atual: ${preset}. ${warn}`;
  }

  function importLayoutAsLayers(lay, page) {
    edInitOnce();
    const doResize = !!$('ed-comic-resize')?.checked;
    const oldW = state.w, oldH = state.h;
    if (doResize && page?.width && page?.height) {
      state.w = page.width; state.h = page.height;
      if ($('ed-w')) $('ed-w').value = state.w;
      if ($('ed-h')) $('ed-h').value = state.h;
    }
    // "Ajustar modelo à Caixa de Desenho": a grade é dimensionada para caber
    // dentro da Caixa (área segura, recuo de 10 mm do corte), não até a borda
    // da página nem até a sangria. A Caixa é o corte menos o recuo, em px de tela.
    const fitSafe = !!$('ed-comic-fit-safe')?.checked && comicSafeBoxAvailable();
    const safe = marksGeom().safe;
    let s, ox, oy, mapPt, mapBleedPt;
    if (fitSafe && safe.w > 0 && safe.h > 0) {
      // O modelo chega em coordenadas da página cheia (corte + sangria):
      // trim é o corte, bleedPxPage é a sangria em px do modelo.
      const trimW = page?.trim_width_px || page?.width || state.w;
      const trimH = page?.trim_height_px || page?.height || state.h;
      const bleedPxPage = Math.max(0, ((page?.width || trimW) - trimW) / 2);
      // Escala UNIFORME do corte para dentro da Caixa, centralizada nela.
      s = Math.min(safe.w / trimW, safe.h / trimH);
      ox = safe.x + (safe.w - trimW * s) / 2;
      oy = safe.y + (safe.h - trimH * s) / 2;
      mapPt = ([x, y]) => [Math.round(ox + (x - bleedPxPage) * s), Math.round(oy + (y - bleedPxPage) * s)];
      // Quadro com sangria segue a regra já existente: vaza até a borda da
      // sangria (borda da tela). Pontos na borda da página cheia vão para a
      // borda da tela; os demais usam o mesmo mapa da Caixa. Sem sangria
      // (bleedPxPage = 0) não há o que vazar: usa o mapa normal.
      mapBleedPt = ([x, y]) => {
        if (bleedPxPage <= 0) return mapPt([x, y]);
        const mx = x <= 0 ? 0 : (x >= (page?.width || state.w) ? state.w : Math.round(ox + (x - bleedPxPage) * s));
        const my = y <= 0 ? 0 : (y >= (page?.height || state.h) ? state.h : Math.round(oy + (y - bleedPxPage) * s));
        return [mx, my];
      };
    } else {
      const sx = state.w / (page?.width || state.w);
      const sy = state.h / (page?.height || state.h);
      // Escala UNIFORME (nunca distorce): o modelo é centralizado na caixa de desenho
      // e a sobra é distribuída nas laterais. Com "Ajustar tamanho" marcado, s = 1, sem sobra.
      s = Math.min(sx, sy);
      ox = (state.w - (page?.width || state.w) * s) / 2;
      oy = (state.h - (page?.height || state.h) * s) / 2;
      mapPt = ([x, y]) => [Math.round(ox + x * s), Math.round(oy + y * s)];
      mapBleedPt = mapPt;
    }
    const bg = createLayer('Fundo Página', state.w, state.h);
    bg.ctx.fillStyle = '#ffffff';
    bg.ctx.fillRect(0, 0, state.w, state.h);
    const newLayers = [bg];
    (lay.panels || []).forEach((p, idx) => {
      const l = createLayer(`Quadrinho ${idx + 1}`, state.w, state.h);
      if (p.bleed_panel) {
        // Quadro com sangria: o polígono estende até a borda da sangria e
        // panelOverflow passa a significar isso (sem crop na moldura).
        l.panelPoly = Array.isArray(p.bleed_panel)
          ? p.bleed_panel.map(mapBleedPt)
          : (p.poly || []).map(mapBleedPt);
        l.panelOverflow = true;
      } else {
        l.panelPoly = (p.poly || []).map(mapPt);
        l.panelOverflow = false;
      }
      l.panelHiddenFrame = false;
      newLayers.push(l);
    });
    // Textos/balões existentes são preservados: escalam pelo mesmo s uniforme e
    // se reposicionam pelo mesmo centro (relativo ao centro da página).
    // Com "Ajustar à Caixa", o centro de destino é o centro da Caixa.
    let outsideSafe = 0;
    const cx0 = fitSafe ? safe.x + safe.w / 2 : state.w / 2;
    const cy0 = fitSafe ? safe.y + safe.h / 2 : state.h / 2;
    state.layers.forEach(l => {
      if (!l.textData) return;
      const td = JSON.parse(JSON.stringify(l.textData));
      td.cx = Math.round(cx0 + (td.cx - oldW / 2) * s);
      td.cy = Math.round(cy0 + (td.cy - oldH / 2) * s);
      td.size = Math.max(4, Math.round((td.size || 18) * s));
      const nl = createLayer(l.name, state.w, state.h);
      nl.textData = td;
      if (window.BtTextArt) renderTextLayer(nl); else computeTextBox(nl);
      newLayers.push(nl);
      if (safe.w > 0 && (td.cx < safe.x || td.cx > safe.x + safe.w || td.cy < safe.y || td.cy > safe.y + safe.h)) outsideSafe++;
    });
    state.layers = newLayers;
    state.activeLayer = newLayers.length > 1 ? 1 : 0;
    state.undoStack.length = 0; state.redoStack.length = 0;
    state._thumbDirty = true;
    if (($('ed-color')?.value || '').toLowerCase() === '#ffffff') {
      $('ed-color').value = '#000000';
      edSyncHexFromColor();
    }
    renderLayersList();
    edFitView();
    if (window.setStatus) setStatus(`Modelo "${lay.name}" importado em ${lay.count} camadas de quadrinhos.`);
    if (outsideSafe > 0) {
      alert(`⚠ ${outsideSafe} texto(s)/balão(ões) ficaram fora da Caixa de Desenho após o redimensionamento do modelo. Eles NÃO foram cortados — revise a posição deles.`);
    }
  }

  let _panelTargetIdx = -1;
  let _panelGalCache = [];
  window.edOpenPanelGallery = async function (layerIdx) {
    _panelTargetIdx = layerIdx;
    const ov = $('ed-panel-gal-modal'), grid = $('ed-panel-gal-grid');
    if (!ov || !grid) return;
    ov.style.display = 'flex';
    grid.innerHTML = '<span class="ref-name">Carregando imagens da galeria...</span>';
    try {
      const d = await fetch('/api/images').then(r => r.json());
      _panelGalCache = d.images || [];
      window.edRenderPanelGallery();
    } catch (e) {
      grid.innerHTML = `<span class="ref-name">Erro: ${e.message}</span>`;
    }
  };

  window.edRenderPanelGallery = function () {
    const grid = $('ed-panel-gal-grid');
    if (!grid) return;
    const projUid = $('img-project-select')?.value || '';
    const onlyProj = !!$('ed-panel-gal-proj-only')?.checked;
    let imgs = _panelGalCache;
    if (onlyProj && projUid) imgs = imgs.filter(im => (im.universe_id || '') === projUid);
    grid.innerHTML = '';
    if (!imgs.length) { grid.innerHTML = '<span class="ref-name">Nenhuma imagem encontrada. Use "📂 Do PC" acima ou desmarque "Só do projeto".</span>'; return; }
    imgs.forEach(item => {
      const card = document.createElement('button');
      card.className = 'mini-btn';
      card.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:4px';
      const imEl = document.createElement('img');
      imEl.src = item.url || ('/imagens/' + encodeURIComponent(item.file_name));
      imEl.style.cssText = 'width:100%;height:96px;object-fit:cover;border-radius:4px';
      const nm = document.createElement('span');
      nm.style.cssText = 'font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%';
      nm.textContent = item.label || item.file_name;
      card.append(imEl, nm);
      card.onclick = () => {
        $('ed-panel-gal-modal').style.display = 'none';
        const layer = state.layers[_panelTargetIdx];
        if (!layer) return;
        const loader = new Image();
        loader.onload = () => drawImageCoverIntoPanel(layer, loader);
        loader.src = imEl.src;
      };
      grid.appendChild(card);
    });
  };

  window.edFillPanelFromFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const layer = state.layers[_panelTargetIdx];
    if (!layer) return;
    const reader = new FileReader();
    reader.onload = () => {
      const loader = new Image();
      loader.onload = () => {
        drawImageCoverIntoPanel(layer, loader);
        if ($('ed-panel-gal-modal')) $('ed-panel-gal-modal').style.display = 'none';
      };
      loader.src = reader.result;
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  function u8ToBase64(u8) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function layerRgbaForExport(l) {
    const rp = resolveLayerProps(l);
    // Se o quadrinho nao for vazavel (!panelOverflow), faz crop fisico nos pixels fora da moldura!
    if (rp.panelPoly && !rp.panelOverflow) {
      const tmp = document.createElement('canvas');
      tmp.width = state.w; tmp.height = state.h;
      const tctx = tmp.getContext('2d');
      tctx.save();
      tctx.beginPath();
      rp.panelPoly.forEach(([px, py], k) => { if (k === 0) tctx.moveTo(px, py); else tctx.lineTo(px, py); });
      tctx.closePath();
      tctx.clip();
      tctx.drawImage(l.canvas, 0, 0);
      tctx.restore();
      if (!rp.panelHiddenFrame && !l.groupId) {
        tctx.save();
        tctx.beginPath();
        rp.panelPoly.forEach(([px, py], k) => { if (k === 0) tctx.moveTo(px, py); else tctx.lineTo(px, py); });
        tctx.closePath();
        tctx.strokeStyle = '#000000';
        tctx.lineWidth = 2;
        tctx.stroke();
        tctx.restore();
      }
      return u8ToBase64(tctx.getImageData(0, 0, state.w, state.h).data);
    }
    return u8ToBase64(l.ctx.getImageData(0, 0, state.w, state.h).data);
  }

  function buildPsdLayersPayload() {
    const out = [];
    const emitted = new Set();
    state.layers.forEach(l => {
      if (emitted.has(l.id) || resolveLayerProps(l).isRef) return;
      if (l.isGroup) {
        out.push({ name: '</Group>', opacity: 1, visible: true, blend: 'source-over', section_type: 3, rgba_b64: '' });
        state.layers.forEach(ch => {
          if (ch.groupId === l.id && !ch.isGroup && !resolveLayerProps(ch).isRef) {
            emitted.add(ch.id);
            out.push({ name: ch.name, opacity: ch.opacity, visible: !!ch.visible, blend: ch.blend || 'source-over', rgba_b64: layerRgbaForExport(ch) });
          }
        });
        out.push({ name: l.name, opacity: l.opacity, visible: !!l.visible, blend: l.blend || 'source-over', section_type: l.collapsed ? 2 : 1, rgba_b64: '' });
        emitted.add(l.id);
      } else if (!findGroup(l.groupId)) {
        emitted.add(l.id);
        out.push({ name: l.name, opacity: l.opacity, visible: !!l.visible, blend: l.blend || 'source-over', rgba_b64: layerRgbaForExport(l) });
      }
    });
    return out;
  }

  window.edExportPsd = async function (baseName, dest) {
    if (window.showLoading) showLoading('Exportando .PSD com camadas e pastas...', 40, (baseName || state.sourceName || 'pagina') + '.psd');
    try {
      const flat = flattenToCanvas();
      const mergedB64 = u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data);
      const layersPayload = buildPsdLayersPayload();
      const r = await fetch('/api/editor/export-psd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ width: state.w, height: state.h, name: baseName || state.sourceName || 'pagina', merged_rgba_b64: mergedB64, layers: layersPayload })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const fn = (baseName || state.sourceName || 'pagina').replace(/\.[a-z0-9]+$/i, '') + '.psd';
      await saveBlobWithDest(blob, fn, 'psd', dest || 'browser', 'PSD exportado com camadas e recorte aplicado!');
    } catch (e) {
      alert('Erro ao exportar PSD: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  // Achatado de todas as páginas (para o PDF multipágina): troca de aba, achata, volta.
  async function flattenAllPages(opts) {
    if (state.joined) await window.edUnjoinSpread({ silent: true }); // achatar é por página: desune primeiro
    const cur = state.activePage;
    const out = [];
    for (let i = 0; i < state.pages.length; i++) {
      await window.edSwitchPage(i);
      const m = curPageMeta() || {};
      const flat = flattenToCanvas({ includeMarks: !!(opts && opts.includeMarks) });
      out.push({
        index: i,
        name: m.title || ('Página ' + (i + 1)),
        width: state.w,
        height: state.h,
        paper: (m.paper && m.paper !== 'custom') ? m.paper : null,
        paper_mm: pagePaperMm(),
        dpi: m.dpi || null,
        bleed_mm: (m.bleed && m.bleed.enabled) ? m.bleed.mm : 0,
        // Descrição definida na criação/edição da página, para o PDF
        // marcado opcional (v1.10.29): alt_text + quadros em ordem de
        // leitura + papel da página (ordem de leitura da árvore).
        alt_text: pageAltText(m),
        alt_panels: altPanelsReadingEntries(m, state.readingDirection),
        kind: pageKind(state.pages.map(e => e.meta), i),
        is_cover_front: !!m.is_cover_front,
        is_cover_back: !!m.is_cover_back,
        is_alert: !!m.is_alert,
        is_spine: !!m.is_spine,
        rgba_b64: u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data),
      });
    }
    await window.edSwitchPage(cur);
    return out;
  }

  window.edExportPdf = async function (baseName, dest) {
    // Dupla fixa com disposição inválida: avisa antes de exportar, sem
    // bloquear silenciosamente — o usuário decide se exporta mesmo assim.
    const _spreadWarnings = markedSpreadWarnings(state.pages.map(e => e.meta), state.readingDirection);
    if (_spreadWarnings.length) {
      const ok = confirm('⚠ Dupla(s) fixa(s) com disposição inválida:\n\n' + _spreadWarnings.map(w => '• Páginas ' + (w.left + 1) + ' e ' + (w.right + 1) + ' — ' + w.reasons.join(' ')).join('\n') + '\n\nExportar mesmo assim?');
      if (!ok) return;
    }
    const proof = !!$('ed-exp-proof')?.checked;
    const layout = $('ed-exp-pdf-layout')?.value || 'normal';
    const expDpi = exportDpiValue();
    // PDF marcado opcional (v1.10.29): o opt-out geral vence a opção.
    const altOptOut = !!$('ed-exp-alt-optout')?.checked;
    const includeAltPdf = !!$('ed-exp-alt-pdf')?.checked && !altOptOut;
    const meta = curPageMeta() || {};
    const paperMm = pagePaperMm(); // mm (retrato/paisagem conforme a página) — nunca px como pontos
    const paperKey = (meta.paper && meta.paper !== 'custom') ? meta.paper : null;
    const bleedMm = (meta.bleed && meta.bleed.enabled) ? meta.bleed.mm : 0;
    const cleanBase = (baseName || state.sourceName || 'pagina').replace(/\.[a-z0-9]+$/i, '');
    const fn = cleanBase + (proof ? '_prova' : '') + '.pdf';
    if (window.showLoading) showLoading('Exportando página como .PDF...', 40, fn);
    try {
      // Mais de 1 página + brochura/2-por-folha: rota nova do servidor.
      // Contrato: { name, pages: [{width,height,rgba_b64,paper,dpi,bleed_mm}],
      //            options: {layout, include_marks} }.
      if (state.pages.length > 1 && layout !== 'normal') {
        let pages = await flattenAllPages({ includeMarks: proof });
        // Brochura: a lombada não é uma página da folha do livreto (é a
        // tira da encadernação) — fora da imposição, senão o total deixa
        // de fechar em múltiplo de 4 e as duplas deslocam. Na prévia ela
        // já é uma unidade própria, fora da brochura (previewSpreads).
        if (layout === 'booklet') {
          const spineIdx = state.pages.findIndex(e => e.meta && e.meta.is_spine);
          if (spineIdx >= 0) pages = pages.filter(p => p.index !== spineIdx);
        }
        // Duplas marcadas: o servidor (nup2) pareava só páginas
        // consecutivas e ignorava a marcação — uma publicação com várias
        // duplas saía com os pares desfeitos (e, no mangá, com o
        // pareamento errado). Envia os pares fixos (índices 0-based no
        // documento, na ordem do documento, só os básicos-válidos — um par
        // com paridade inválida continua junto, com o aviso) para o
        // servidor montar as folhas 2-por-folha com eles.
        const _metas = state.pages.map(e => e.meta);
        const _spreads = markedSpreadPairs(_metas)
          .filter(p => spreadPairBasicValidation(_metas, p.left, p.right).valid)
          .map(p => ({ left: p.left, right: p.right }));
        let r = null;
        try {
          r = await fetch('/api/image/export-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: cleanBase,
              pages,
              options: { layout, include_marks: proof, export_dpi: expDpi, reading_direction: state.readingDirection, spreads: _spreads, include_alt_text: includeAltPdf, alt_opt_out: altOptOut },
            })
          });
        } catch (e) { r = null; }
        if (r && r.ok) {
          const blob = await r.blob();
          await saveBlobWithDest(blob, fn, 'pdf', dest || 'browser', `PDF (${layout}) exportado com ${pages.length} páginas!`);
          return;
        }
        // Rota ainda não existe no servidor: avisa e cai para a página atual na rota antiga.
        alert('A exportação multipágina (' + layout + ') ainda não está disponível no servidor (rota /api/image/export-pdf).\nExportando só a página atual no layout normal.');
      }
      const flat = flattenToCanvas({ includeMarks: proof });
      const mergedB64 = u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data);
      const r = await fetch('/api/editor/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          width: state.w, height: state.h, name: cleanBase, merged_rgba_b64: mergedB64,
          paper: paperKey, paper_mm: paperMm, dpi: meta.dpi || null, bleed_mm: bleedMm,
          export_dpi: expDpi, layout: 'normal',
          include_alt_text: includeAltPdf, alt_opt_out: altOptOut,
          alt_text: pageAltText(meta),
          alt_panels: altPanelsReadingEntries(meta, state.readingDirection),
        })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      await saveBlobWithDest(blob, fn, 'pdf', dest || 'browser', 'Página exportada em .PDF!');
    } catch (e) {
      alert('Erro ao exportar PDF: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  window.edOpenPanelAi = function (layerIdx) {
    _panelTargetIdx = layerIdx;
    const ov = $('ed-panel-ai-modal');
    if (!ov) return;
    const layer = state.layers[layerIdx];
    if ($('ed-panel-ai-title')) $('ed-panel-ai-title').textContent = `✨ Gerar Imagem — ${layer?.name || 'Quadrinho'}`;
    if ($('ed-panel-ai-msg')) $('ed-panel-ai-msg').textContent = '';
    ov.style.display = 'flex';
  };

  window.edRunPanelAiFill = async function () {
    const promptTxt = ($('ed-panel-ai-prompt')?.value || '').trim();
    const layer = state.layers[_panelTargetIdx];
    if (!promptTxt || !layer) return;
    const btn = $('ed-panel-ai-go'), msg = $('ed-panel-ai-msg');
    if (btn) btn.disabled = true;
    if (msg) msg.textContent = 'Gerando imagem com IA...';
    try {
      const b = layer.panelPoly ? polyBounds(layer.panelPoly) : { w: 512, h: 512 };
      const r = await fetch('/api/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptTxt,
          model: 'auto',
          width: Math.max(256, Math.min(1024, Math.round(b.w / 64) * 64 || 512)),
          height: Math.max(256, Math.min(1024, Math.round(b.h / 64) * 64 || 512)),
          universe_id: $('img-project-select')?.value || ''
        })
      }).then(res => res.json());
      if (!r.ok) throw new Error(r.message || 'Falha na geração');
      const url = r.url || (r.file_name ? ('/imagens/' + encodeURIComponent(r.file_name)) : '') || r.data_url;
      if (!url) throw new Error('Nenhuma imagem retornada');
      const loader = new Image();
      loader.onload = () => {
        drawImageCoverIntoPanel(layer, loader);
        if ($('ed-panel-ai-modal')) $('ed-panel-ai-modal').style.display = 'none';
      };
      loader.src = url;
    } catch (e) {
      if (msg) msg.textContent = 'Erro: ' + e.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  function snapToEdge(px, py, radius) {
    const l = curLayer();
    if (!l || l.isGroup) return { x: px, y: py };
    const r = radius || 4;
    const x0 = Math.max(1, px - r), y0 = Math.max(1, py - r);
    const x1 = Math.min(state.w - 2, px + r), y1 = Math.min(state.h - 2, py + r);
    if (x1 <= x0 || y1 <= y0) return { x: px, y: py };
    const gw = x1 - x0 + 3, gh = y1 - y0 + 3;
    const data = l.ctx.getImageData(x0 - 1, y0 - 1, gw, gh).data;
    const edgeSample = (ix, iy) => {
      const o = ((iy - (y0 - 1)) * gw + (ix - (x0 - 1))) * 4;
      const a = data[o + 3];
      return [(data[o] + data[o + 1] + data[o + 2]) * (a / 255), a];
    };
    let bestX = px, bestY = py, bestG = 24;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [lx1, ax1] = edgeSample(x + 1, y), [lx0, ax0] = edgeSample(x - 1, y);
        const [ly1, ay1] = edgeSample(x, y + 1), [ly0, ay0] = edgeSample(x, y - 1);
        const g = Math.abs(lx1 - lx0) + Math.abs(ly1 - ly0) + (Math.abs(ax1 - ax0) + Math.abs(ay1 - ay0)) * 1.5;
        const distPen = Math.hypot(x - px, y - py) * 6;
        if (g - distPen > bestG) { bestG = g - distPen; bestX = x; bestY = y; }
      }
    }
    return { x: bestX, y: bestY };
  }

  function pointInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function getSelectionBounds() {
    if (state.selInverted && (state.selection || (state.polySelection && state.polySelection.length >= 3))) {
      return { x: 0, y: 0, w: state.w, h: state.h, poly: null, inverted: true };
    }
    if (state.polySelection && state.polySelection.length >= 3) {
      let minX = state.w, minY = state.h, maxX = 0, maxY = 0;
      state.polySelection.forEach(p => {
        if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
      });
      minX = Math.max(0, Math.floor(minX)); minY = Math.max(0, Math.floor(minY));
      maxX = Math.min(state.w - 1, Math.ceil(maxX)); maxY = Math.min(state.h - 1, Math.ceil(maxY));
      return { x: minX, y: minY, w: Math.max(1, maxX - minX + 1), h: Math.max(1, maxY - minY + 1), poly: state.polySelection };
    }
    if (state.selection && state.selection.w > 0 && state.selection.h > 0) {
      return { ...state.selection, poly: null };
    }
    return null;
  }

  window.edCleanSelectionBg = function () {
    const l = curLayer();
    const sb = getSelectionBounds();
    if (!l || l.isGroup || !sb) {
      alert('Selecione primeiro o trecho (com ⬚ Seleção ou 🧲 Laço Magnético) na camada desejada.');
      return;
    }
    pushUndo();
    const imgData = l.ctx.getImageData(sb.x, sb.y, sb.w, sb.h);
    const d = imgData.data;
    const w = sb.w, h = sb.h;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (sb.inverted ? isPointInSelection(sb.x + x + 0.5, sb.y + y + 0.5) : (!sb.poly || pointInPoly(sb.x + x + 0.5, sb.y + y + 0.5, sb.poly))) {
          mask[y * w + x] = 1;
        }
      }
    }
    const tol = Math.max(4, Number(state.tol || 24));
    const visited = new Uint8Array(w * h);
    const queue = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!mask[idx]) continue;
        const isEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[idx - 1] || !mask[idx + 1] || !mask[idx - w] || !mask[idx + w];
        if (isEdge && d[idx * 4 + 3] > 0) {
          visited[idx] = 1;
          queue.push(idx);
        }
      }
    }
    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++];
      const o = idx * 4;
      const r0 = d[o], g0 = d[o + 1], b0 = d[o + 2];
      d[o + 3] = 0;
      const x = idx % w, y = (idx / w) | 0;
      const nbrs = [];
      if (x > 0) nbrs.push(idx - 1);
      if (x + 1 < w) nbrs.push(idx + 1);
      if (y > 0) nbrs.push(idx - w);
      if (y + 1 < h) nbrs.push(idx + w);
      for (let k = 0; k < nbrs.length; k++) {
        const ni = nbrs[k];
        if (!mask[ni] || visited[ni]) continue;
        const no = ni * 4;
        if (d[no + 3] === 0) { visited[ni] = 1; continue; }
        const dist = Math.abs(d[no] - r0) + Math.abs(d[no + 1] - g0) + Math.abs(d[no + 2] - b0);
        if (dist <= tol * 3) {
          visited[ni] = 1;
          queue.push(ni);
        }
      }
    }
    l.ctx.putImageData(imgData, sb.x, sb.y);
    renderAll();
    if (window.setStatus) setStatus('Fundo do trecho selecionado limpo!');
  };

  window.edAiCleanSelection = async function () {
    const l = curLayer();
    const sb = getSelectionBounds();
    if (!l || l.isGroup || !sb) {
      alert('Selecione primeiro o trecho (com ⬚ Seleção ou 🧲 Laço Magnético).');
      return;
    }
    const crop = document.createElement('canvas');
    crop.width = sb.w; crop.height = sb.h;
    const cctx = crop.getContext('2d');
    if (sb.poly) {
      cctx.beginPath();
      sb.poly.forEach((p, k) => { if (k === 0) cctx.moveTo(p.x - sb.x, p.y - sb.y); else cctx.lineTo(p.x - sb.x, p.y - sb.y); });
      cctx.closePath();
      cctx.clip();
    }
    cctx.drawImage(l.canvas, sb.x, sb.y, sb.w, sb.h, 0, 0, sb.w, sb.h);
    if (window.showLoading) showLoading('Limpando fundo do trecho selecionado...', 45, `${sb.w}×${sb.h}px`);
    try {
      const d = await fetch('/api/editor/ai-clean-selection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_url: crop.toDataURL('image/png') })
      }).then(r => r.json());
      if (d.ok && d.data_url) {
        const im = new Image();
        im.onload = () => {
          pushUndo();
          l.ctx.save();
          if (sb.poly) {
            l.ctx.beginPath();
            sb.poly.forEach((p, k) => { if (k === 0) l.ctx.moveTo(p.x, p.y); else l.ctx.lineTo(p.x, p.y); });
            l.ctx.closePath();
            l.ctx.clip();
          }
          l.ctx.clearRect(sb.x, sb.y, sb.w, sb.h);
          l.ctx.drawImage(im, sb.x, sb.y, sb.w, sb.h);
          l.ctx.restore();
          renderAll();
          if (window.setStatus) setStatus('Trecho limpo com assistente de IA (' + (d.engine || 'IA') + ')!');
        };
        im.src = d.data_url;
      } else {
        window.edCleanSelectionBg();
        if (window.setStatus && d.message) setStatus(d.message);
      }
    } catch (e) {
      window.edCleanSelectionBg();
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  let _lastVecSvg = '';
  window.edToggleVecMode = function () {
    const m = $('ed-vec-mode')?.value || 'bw';
    if ($('ed-vec-thr-wrap')) $('ed-vec-thr-wrap').style.display = m === 'bw' ? '' : 'none';
    if ($('ed-vec-col-wrap')) $('ed-vec-col-wrap').style.display = m === 'color' ? '' : 'none';
  };

  window.edOpenVectorizeModal = function () {
    const ov = $('ed-vec-modal');
    if (!ov) return;
    ov.style.display = 'flex';
    window.edToggleVecMode();
    window.edRunVectorize();
  };

  window.edRunVectorize = async function () {
    const prev = $('ed-vec-preview'), info = $('ed-vec-info'), dl = $('ed-vec-dl');
    if (prev) prev.innerHTML = '<span style="color:#333">Vetorizando...</span>';
    if (dl) dl.disabled = true;
    try {
      const flat = flattenToCanvas();
      const rgbaB64 = u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data);
      const d = await fetch('/api/editor/vectorize-svg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          width: state.w,
          height: state.h,
          rgba_b64: rgbaB64,
          mode: $('ed-vec-mode')?.value || 'bw',
          threshold: parseInt($('ed-vec-thr')?.value, 10) || 140,
          max_colors: parseInt($('ed-vec-cols')?.value, 10) || 8,
          smoothness: parseFloat($('ed-vec-smooth')?.value) || 1.4
        })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Erro ao vetorizar');
      _lastVecSvg = d.svg || '';
      if (prev) {
        prev.innerHTML = _lastVecSvg;
        const svgEl = prev.querySelector('svg');
        if (svgEl) { svgEl.style.maxWidth = '100%'; svgEl.style.maxHeight = '48vh'; svgEl.style.height = 'auto'; }
      }
      if (info) info.textContent = `Motor: ${d.engine} | Caminhos vetoriais: ${d.paths}`;
      if (dl) dl.disabled = !_lastVecSvg;
    } catch (e) {
      if (prev) prev.innerHTML = `<span style="color:#c62828">Erro: ${e.message}</span>`;
    }
  };

  window.edDownloadSvg = function () {
    if (!_lastVecSvg) return;
    const blob = new Blob([_lastVecSvg], { type: 'image/svg+xml;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (state.sourceName || 'arte-final').replace(/\.[a-z0-9]+$/i, '') + '.svg';
    a.click();
  };

  window.edToggleLayersPanel = function () {
    const p = $('ed-layers-panel');
    const b = $('ed-layers-collapse-btn');
    const ws = document.querySelector('.ed-workspace');
    if (!p) return;
    const col = p.classList.toggle('collapsed');
    if (ws) ws.classList.toggle('layers-collapsed', col);
    if (b) b.textContent = col ? '«' : '»';
    setTimeout(() => renderAll(), 20);
  };

  // Recolhe/expande a faixa de páginas (#ed-pages-strip): páginas e
  // ferramentas estão em divs SEPARADAS (v1.10.16) — colapsada, as
  // ferramentas (#ed-pages-strip-tools, menos o botão ▾/▸) E as miniaturas
  // (#ed-pages-strip-pages) somem; só o botão ▾/▸ Páginas fica visível e
  // o palco ganha o espaço. Expandida, as ferramentas ficam sempre
  // acessíveis (não rolam com as miniaturas). Não mexe na página ativa.
  window.edTogglePagesStrip = function () {
    const strip = $('ed-pages-strip');
    const btn = $('ed-pages-strip-toggle');
    if (!strip || !btn) return;
    const collapsed = strip.classList.toggle('collapsed');
    btn.textContent = collapsed ? '▸ Páginas' : '▾ Páginas';
    btn.setAttribute('aria-expanded', String(!collapsed));
    if (typeof renderAll === 'function') setTimeout(() => renderAll(), 20);
  };

  // Manual do Editor de Imagens (papel/DPI/sangria/marcações/multipágina/PDF):
  // abre o modal de referência rápida; o manual completo está em
  // docs/MANUAL_EDITOR_IMAGENS_PAPEL.md (link dentro do modal).
  window.edOpenPaperManual = function () {
    const ov = $('ed-paper-manual-modal');
    if (ov) ov.style.display = 'flex';
  };

  window.edClosePaperManual = function () {
    const ov = $('ed-paper-manual-modal');
    if (ov) ov.style.display = 'none';
  };

  window.edInvertColors = function () {
    let targets = [curLayer()].filter(Boolean);
    if (!targets.length) return;
    if (state.layers.length > 1) {
      const choice = prompt(
        `Há ${state.layers.length} camadas no editor.\nDigite:\n1 = Inverter apenas a camada atual (${targets[0].name})\n2 = Inverter TODAS as camadas`,
        '1'
      );
      if (choice === null) return;
      if (String(choice).trim() === '2') targets = state.layers.slice();
    }
    const sel = state.selection || { x: 0, y: 0, w: state.w, h: state.h };
    if (sel.w <= 0 || sel.h <= 0) return;
    pushUndo();
    targets.forEach(l => {
      const imgData = l.ctx.getImageData(sel.x, sel.y, sel.w, sel.h);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] = 255 - d[i];
        d[i + 1] = 255 - d[i + 1];
        d[i + 2] = 255 - d[i + 2];
      }
      l.ctx.putImageData(imgData, sel.x, sel.y);
    });
    renderAll();
    if (window.setStatus) setStatus(`Cores invertidas (${targets.length > 1 ? 'todas as camadas' : targets[0].name}).`);
  };

  window.edSwitchRibbon = function (tab, btn) {
    document.querySelectorAll('.ed-rib-tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.ed-ribbon-pane').forEach(p => { p.style.display = 'none'; });
    if (btn) btn.classList.add('active');
    const pane = $('ed-rib-' + tab);
    if (pane) pane.style.display = 'flex';
  };

  let _kfReturnCb = null;
  window.edOpenFromKeyframe = function (dataUrl, label, cb) {
    _kfReturnCb = cb;
    if ($('ed-return-kf-btn')) $('ed-return-kf-btn').style.display = '';
    if ($('ed-return-kf-btn2')) $('ed-return-kf-btn2').style.display = '';
    if (window.switchEditorTab) switchEditorTab('image');
    loadImageUrlIntoEditor(dataUrl, label || 'Keyframe');
  };

  window.edReturnToKeyframe = function () {
    const flat = flattenToCanvas();
    const cb = _kfReturnCb;
    _kfReturnCb = null;
    if ($('ed-return-kf-btn')) $('ed-return-kf-btn').style.display = 'none';
    if ($('ed-return-kf-btn2')) $('ed-return-kf-btn2').style.display = 'none';
    if (window.switchEditorTab) switchEditorTab('video');
    if (cb) cb(flat);
  };

  window.edFlattenCanvas = flattenToCanvas;
  // Núcleo puro da simetria, exposto para testes (tests/test_symmetry.py).
  window.BtSymmetry = { ops: symmetryOps, axes: symmetryAxisAngles, points: symmetryPoints };
  window.edLoadImageUrl = loadImageUrlIntoEditor;
  window.edLoadBtpicData = loadBtpicData;
  window.edRender = renderAll;

  function bindLayersResizer() {
    const res = $('ed-layers-resizer');
    const panel = $('ed-layers-panel');
    const ws = document.querySelector('.ed-workspace');
    if (!res || !panel || !ws) return;
    const saved = parseInt(localStorage.getItem('bt_ed_layers_w') || '', 10);
    if (saved >= 220) ws.style.setProperty('--ed-layers-w', Math.min(560, saved) + 'px');
    let drag = null;
    res.addEventListener('pointerdown', e => {
      if (panel.classList.contains('collapsed')) return;
      e.preventDefault();
      drag = { startX: e.clientX, startW: Math.max(220, panel.getBoundingClientRect().width) };
      res.classList.add('dragging');
      document.body.style.cursor = 'ew-resize';
    });
    window.addEventListener('pointermove', e => {
      if (!drag) return;
      const maxW = Math.max(260, Math.min(560, Math.round(window.innerWidth * 0.55)));
      const w = Math.max(220, Math.min(maxW, Math.round(drag.startW + (drag.startX - e.clientX))));
      ws.style.setProperty('--ed-layers-w', w + 'px');
    });
    window.addEventListener('pointerup', () => {
      if (!drag) return;
      drag = null;
      res.classList.remove('dragging');
      document.body.style.cursor = '';
      const cur = parseInt(ws.style.getPropertyValue('--ed-layers-w') || '220', 10);
      if (cur >= 220) localStorage.setItem('bt_ed_layers_w', String(cur));
    });
    res.addEventListener('dblclick', () => {
      ws.style.setProperty('--ed-layers-w', '220px');
      localStorage.removeItem('bt_ed_layers_w');
    });
  }

  window.edInitOnce = function () {
    if (state.inited) { renderAll(); return; }
    state.inited = true;
    buildPalette();
    bindShapeFlyout();
    bindEvents();
    bindLayersResizer();
    edNewCanvas(32, 32);
    edSetTool(state.tool || 'pencil');
  };

  // ---------------- Camadas de texto editáveis (T e Letreiros/Onomatopeias) ----------------
  const TEXT_SAFE_TOOLS = new Set(['text', 'pan', 'eyedropper', 'select', 'lasso', 'lasso_free']);

  // Redesenha a camada a partir do texto guardado (centro em textData.cx/cy).
  function renderTextLayer(l) {
    if (!l || !l.textData || !window.BtTextArt) return;
    const r = window.BtTextArt.render(l.textData);
    l.ctx.clearRect(0, 0, l.canvas.width, l.canvas.height);
    const x = Math.round(l.textData.cx - r.w / 2), y = Math.round(l.textData.cy - r.h / 2);
    l.ctx.drawImage(r.canvas, x, y);
    l.textBox = { x, y, w: r.w, h: r.h };
  }
  function computeTextBox(l) {
    if (!l.textData || !window.BtTextArt) return;
    const r = window.BtTextArt.render(l.textData);
    l.textBox = { x: Math.round(l.textData.cx - r.w / 2), y: Math.round(l.textData.cy - r.h / 2), w: r.w, h: r.h };
  }
  window.edRenderTextLayer = renderTextLayer;
  window.addEventListener('bt-fonts-loaded', e => {
    const fam = e.detail && e.detail.family;
    let any = false;
    state.layers.forEach(l => { if (l.textData && l.textData.font === fam) { renderTextLayer(l); any = true; } });
    if (any) renderAll();
  });

  function layerNameFromText(td) {
    const t = String(td.text || '').replace(/\s+/g, ' ').trim();
    return (t.length > 22 ? t.slice(0, 22) + '…' : t) || 'Texto';
  }

  // Cria (sem camada) ou atualiza (com camada) e mantém tudo editável.
  function applyTextData(td, layer, anchorTopLeft) {
    if (!window.BtTextArt) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return null; }
    pushUndo();
    let l = layer;
    if (!l) {
      l = createLayer(layerNameFromText(td), state.w, state.h);
      state.layers.splice(state.activeLayer + 1, 0, l);
      state.activeLayer += 1;
    } else if (l.textData && l.name === layerNameFromText(l.textData)) {
      l.name = layerNameFromText(td); // o nome acompanha o texto, a não ser que o usuário tenha renomeado
    }
    l.textData = td;
    if (anchorTopLeft) { // ferramenta T: o clique marca o canto superior esquerdo
      const r = window.BtTextArt.render(td);
      td.cx = Math.round(anchorTopLeft.x + r.w / 2);
      td.cy = Math.round(anchorTopLeft.y + r.h / 2);
    }
    renderTextLayer(l);
    renderLayersList();
    renderAll();
    return l;
  }

  function fillTextOverlay(td) {
    const d = td || {};
    if ($('ed-txt-val')) $('ed-txt-val').value = td ? (d.text || '') : '';
    if (td) {
      const sel = $('ed-txt-font');
      if (sel) {
        if (![...sel.options].some(o => o.value === d.font)) sel.add(new Option(d.font, d.font));
        sel.value = d.font || 'Arial';
      }
      if ($('ed-txt-size')) $('ed-txt-size').value = d.size || 18;
      if ($('ed-txt-bold')) $('ed-txt-bold').checked = !!d.bold;
      if ($('ed-txt-italic')) $('ed-txt-italic').checked = !!d.italic;
      if ($('ed-txt-color')) $('ed-txt-color').value = d.color || '#ffffff';
    }
    const title = $('ed-txt-title');
    if (title) title.textContent = td ? '🔤 Editar Texto (camada editável)' : '🔤 Inserir Texto (nova camada editável)';
    const btn = $('ed-txt-apply');
    if (btn) btn.textContent = td ? '✔ Atualizar Texto' : '✔ Criar Camada de Texto';
  }

  window.edCommitTextTool = function () {
    const ov = $('ed-text-overlay');
    const txt = $('ed-txt-val')?.value || '';
    if (ov) ov.style.display = 'none';
    const editing = state.editingTextLayer && state.layers.includes(state.editingTextLayer) ? state.editingTextLayer : null;
    state.editingTextLayer = null;
    if (!txt.trim()) return;
    const base = editing ? JSON.parse(JSON.stringify(editing.textData)) : window.BtTextArt ? window.BtTextArt.defaults('text', state.w, state.h) : {};
    Object.assign(base, {
      text: txt,
      font: $('ed-txt-font')?.value || 'Arial',
      size: Math.max(4, Math.min(600, parseInt($('ed-txt-size')?.value, 10) || 18)),
      bold: !!$('ed-txt-bold')?.checked,
      italic: !!$('ed-txt-italic')?.checked,
      color: $('ed-txt-color')?.value || $('ed-color')?.value || '#ffffff',
    });
    if (!editing) { base.align = 'left'; base.crisp = state.w <= 128 && state.h <= 128; }
    const pt = state.pendingTextPt || { x: Math.round(state.w * 0.1), y: Math.round(state.h * 0.5) };
    const l = applyTextData(base, editing, editing ? null : pt);
    if (l && window.setStatus) setStatus(editing ? '✏ Texto atualizado (continua editável).' : '🅣 Camada de texto criada — arraste com T para mover, duplo clique para editar.');
  };

  // Abre o editor certo para a camada de texto ativa
  window.edEditTextLayer = function () {
    const l = curLayer();
    if (!l || !l.textData) return;
    renderLayersList();
    if (l.textData.kind === 'wordart') { window.edOpenWordArt(l); return; }
    openImgTextDialog(l, null);
  };

  // Janela da ferramenta T (compartilhada com a Animação): cria ou edita a camada de texto
  function openImgTextDialog(layer, pt) {
    const TA = window.BtTextArt;
    if (!TA || !TA.openTextDialog) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    const editing = layer && layer.textData ? layer : null;
    const td = editing ? JSON.parse(JSON.stringify(editing.textData)) : TA.defaults('text', state.w, state.h);
    if (!editing) {
      td.text = '';
      td.align = 'left';
      td.crisp = state.w <= 128 && state.h <= 128;
      td.color = $('ed-color')?.value || '#ffffff';
    }
    TA.openTextDialog({
      td, editing: !!editing,
      onApply: res => {
        const l = applyTextData(res, editing, editing ? null : (pt || { x: Math.round(state.w * 0.1), y: Math.round(state.h * 0.5) }));
        if (l && window.setStatus) setStatus(editing ? '✏ Texto atualizado (continua editável).' : '🅣 Camada de texto criada — arraste com T para mover, duplo clique para editar.');
      },
      onWordArt: res => window.edOpenWordArt(editing, res.text, editing ? null : pt),
    });
  }

  // Texto comum -> letreiro: leva o texto da janela T para o editor de onomatopeias
  window.edTextToWordArt = function () {
    const ov = $('ed-text-overlay');
    if (ov) ov.style.display = 'none';
    const editing = state.editingTextLayer && state.layers.includes(state.editingTextLayer) ? state.editingTextLayer : null;
    state.editingTextLayer = null;
    if (editing) {
      window.edOpenWordArt(editing, $('ed-txt-val')?.value || ''); // mantém a posição; ganha o estilo de letreiro
    } else {
      window.edOpenWordArt(null, $('ed-txt-val')?.value || '', state.pendingTextPt);
    }
  };

  // Texto PSD complexo entrou como raster; o texto extraído fica guardado
  // (psdText) e só vira editável por decisão explícita do usuário.
  window.edRecoverPsdText = function () {
    const l = curLayer();
    if (!l || l.textData || !l.psdText || !l.psdText.suggestedTextData) return;
    applyTextData(JSON.parse(JSON.stringify(l.psdText.suggestedTextData)), l, null);
    if (window.setStatus) setStatus('🅣 Texto PSD recuperado como editável — confira fonte/métrica (Ctrl+Z desfaz).');
  };

  window.edRasterizeTextLayer = function () {
    const l = curLayer();
    if (!l || !l.textData) { if (window.setStatus) setStatus('A camada ativa não é de texto.'); return; }
    pushUndo();
    delete l.textData;
    delete l.textBox;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(`🖼 "${l.name}" convertida em imagem (agora pode pintar/apagar; Ctrl+Z desfaz).`);
  };

  // ---------------- Editor de Onomatopeias / Letreiros (estilo WordArt) ----------------
  window.edOpenWordArt = function (layer, initialText, atPoint) {
    const TA = window.BtTextArt;
    if (!TA) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    window.edInitOnce();
    const editing = layer && layer.textData ? layer : null;
    const td = editing ? JSON.parse(JSON.stringify(editing.textData)) : TA.defaults('wordart', state.w, state.h);
    if (editing) { // camada T virando letreiro: completa os campos que o texto simples não tem
      const d = TA.defaults('wordart', state.w, state.h);
      for (const k of Object.keys(d)) if (td[k] === undefined) td[k] = d[k];
    }
    td.kind = 'wordart';
    if (initialText && initialText.trim()) td.text = initialText;
    TA.openWordArtEditor({
      td, editing: !!editing,
      onApply: res => {
        if (!editing) {
          if (atPoint) { res.cx = atPoint.x; res.cy = atPoint.y; } else { res.cx = Math.round(state.w / 2); res.cy = Math.round(state.h / 2); }
        }
        const l = applyTextData(res, editing, null);
        if (l && window.setStatus) setStatus(editing ? '💥 Letreiro atualizado (continua editável).' : '💥 Letreiro criado como camada editável — arraste com T para mover, duplo clique para editar.');
      },
    });
  };

  window.edFlip = function (axis) {
    const l = requireVisibleLayer();
    if (!l || l.isGroup || l.isGuide3D) return;
    pushUndo();
    const tmp = document.createElement('canvas');
    tmp.width = state.w;
    tmp.height = state.h;
    const tctx = tmp.getContext('2d');
    tctx.save();
    if (axis === 'h') {
      tctx.translate(state.w, 0);
      tctx.scale(-1, 1);
    } else {
      tctx.translate(0, state.h);
      tctx.scale(1, -1);
    }
    tctx.drawImage(l.canvas, 0, 0);
    tctx.restore();
    l.ctx.clearRect(0, 0, state.w, state.h);
    l.ctx.drawImage(tmp, 0, 0);
    renderLayersList();
    renderAll();
  };

  window.edRotate90 = function (dir) {
    pushUndo();
    const nw = state.h;
    const nh = state.w;
    state.layers.forEach(l => {
      if (l.isGroup) return;
      const nl = createLayer(l.name, nw, nh);
      nl.ctx.save();
      if ((dir || 1) >= 0) {
        nl.ctx.translate(nw, 0);
        nl.ctx.rotate(Math.PI / 2);
      } else {
        nl.ctx.translate(0, nh);
        nl.ctx.rotate(-Math.PI / 2);
      }
      nl.ctx.drawImage(l.canvas, 0, 0);
      nl.ctx.restore();
      l.canvas = nl.canvas;
      l.ctx = nl.ctx;
    });
    state.w = nw;
    state.h = nh;
    state.selection = null;
    if ($('ed-w')) $('ed-w').value = nw;
    if ($('ed-h')) $('ed-h').value = nh;
    renderLayersList();
    edFitView();
  };

  window.edCropToSelection = function () {
    const sel = state.selection;
    if (!sel || sel.w <= 0 || sel.h <= 0) {
      if (window.setStatus) setStatus('Faça uma seleção retangular primeiro para recortar.');
      return;
    }
    pushUndo();
    const nw = sel.w;
    const nh = sel.h;
    state.layers.forEach(l => {
      if (l.isGroup) return;
      const nl = createLayer(l.name, nw, nh);
      nl.ctx.drawImage(l.canvas, sel.x, sel.y, nw, nh, 0, 0, nw, nh);
      l.canvas = nl.canvas;
      l.ctx = nl.ctx;
    });
    state.w = nw;
    state.h = nh;
    state.selection = null;
    if ($('ed-w')) $('ed-w').value = nw;
    if ($('ed-h')) $('ed-h').value = nh;
    renderLayersList();
    edFitView();
    if (window.setStatus) setStatus(`Recortado para ${nw}×${nh}px.`);
  };

  window.edResetFiltersModal = function () {
    const defs = [['br', 100], ['ct', 100], ['sat', 100], ['hue', 0], ['blur', 0], ['shp', 0]];
    defs.forEach(([k, v]) => {
      if ($('ed-flt-' + k)) $('ed-flt-' + k).value = String(v);
      if ($('ed-flt-' + k + '-lbl')) $('ed-flt-' + k + '-lbl').textContent = String(v);
    });
  };

  window.edOpenFiltersModal = function () {
    const l = curLayer();
    if (!l || l.isGroup || l.isGuide3D) {
      if (window.setStatus) setStatus('Selecione uma camada de desenho para aplicar filtros.');
      return;
    }
    window.edResetFiltersModal();
    const ov = $('ed-filters-overlay');
    if (ov) ov.style.display = 'flex';
  };

  window.edApplyFilters = function () {
    const ov = $('ed-filters-overlay');
    if (ov) ov.style.display = 'none';
    const l = requireVisibleLayer();
    if (!l || l.isGroup || l.isGuide3D) return;
    const br = parseFloat($('ed-flt-br')?.value || '100');
    const ct = parseFloat($('ed-flt-ct')?.value || '100');
    const sat = parseFloat($('ed-flt-sat')?.value || '100');
    const hue = parseFloat($('ed-flt-hue')?.value || '0');
    const blur = parseFloat($('ed-flt-blur')?.value || '0');
    const shp = parseFloat($('ed-flt-shp')?.value || '0');
    pushUndo();
    const tmp = document.createElement('canvas');
    tmp.width = state.w;
    tmp.height = state.h;
    const tctx = tmp.getContext('2d');
    tctx.filter = `brightness(${br}%) contrast(${ct}%) saturate(${sat}%) hue-rotate(${hue}deg) blur(${blur}px)`;
    tctx.drawImage(l.canvas, 0, 0);
    tctx.filter = 'none';
    if (shp > 0) {
      const k = (shp / 100) * 0.9;
      const src = tctx.getImageData(0, 0, state.w, state.h);
      const dst = tctx.createImageData(state.w, state.h);
      const s = src.data, d = dst.data, w = state.w, h = state.h;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
            d[i] = s[i]; d[i + 1] = s[i + 1]; d[i + 2] = s[i + 2]; d[i + 3] = s[i + 3];
            continue;
          }
          const up = ((y - 1) * w + x) * 4, dn = ((y + 1) * w + x) * 4;
          const lf = (y * w + (x - 1)) * 4, rt = (y * w + (x + 1)) * 4;
          for (let c = 0; c < 3; c++) {
            const sharp = s[i + c] * (1 + 4 * k) - k * (s[up + c] + s[dn + c] + s[lf + c] + s[rt + c]);
            d[i + c] = Math.max(0, Math.min(255, Math.round(sharp)));
          }
          d[i + 3] = s[i + 3];
        }
      }
      tctx.putImageData(dst, 0, 0);
    }
    l.ctx.clearRect(0, 0, state.w, state.h);
    l.ctx.drawImage(tmp, 0, 0);
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('Filtros aplicados na camada.');
  };

  function isPointInPoly(pts, px, py) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function applySelectionClip(ctx, ox = 0, oy = 0) {
    ctx.beginPath();
    if (state.selInverted) ctx.rect(ox, oy, state.w, state.h);
    if (state.polySelection && state.polySelection.length >= 3) {
      state.polySelection.forEach((p, k) => {
        if (k === 0) ctx.moveTo(ox + p.x, oy + p.y); else ctx.lineTo(ox + p.x, oy + p.y);
      });
      ctx.closePath();
    } else if (state.selection && state.selection.w > 0 && state.selection.h > 0) {
      ctx.rect(ox + state.selection.x, oy + state.selection.y, state.selection.w, state.selection.h);
    }
    if (state.selInverted) ctx.clip('evenodd');
    else ctx.clip();
  }

  window.edInvertSelection = function () {
    if (!state.selection && (!state.polySelection || state.polySelection.length < 3)) {
      if (window.setStatus) setStatus('Faça uma seleção (⬚ ou 🧲 Laço) primeiro para inverter.');
      return;
    }
    state.selInverted = !state.selInverted;
    renderAll();
    if (window.setStatus) setStatus(state.selInverted ? 'Seleção invertida (área externa selecionada).' : 'Seleção normal restaurada.');
  };

  function isPointInSelection(px, py) {
    let inside = false;
    if (state.selection) {
      const s = state.selection;
      inside = px >= s.x && px < s.x + s.w && py >= s.y && py < s.y + s.h;
    } else if (state.polySelection && state.polySelection.length >= 3) {
      inside = isPointInPoly(state.polySelection, px, py);
    } else {
      return false;
    }
    return state.selInverted ? !inside : inside;
  }

  function extractSelectionRegion(allowFullLayer, keepSource) {
    const l = curLayer();
    if (!l || l.isGroup || l.isGuide3D) return null;
    if (state.selInverted && (state.selection || (state.polySelection && state.polySelection.length >= 3))) {
      const tmp = document.createElement('canvas');
      tmp.width = state.w; tmp.height = state.h;
      const tctx = tmp.getContext('2d');
      tctx.save();
      applySelectionClip(tctx);
      tctx.drawImage(l.canvas, 0, 0);
      tctx.restore();
      if (!keepSource) {
        l.ctx.save();
        applySelectionClip(l.ctx);
        l.ctx.clearRect(0, 0, state.w, state.h);
        l.ctx.restore();
      }
      return { canvas: tmp, bx: 0, by: 0, bw: state.w, bh: state.h };
    }
    let bx = 0, by = 0, bw = state.w, bh = state.h;
    if (state.selection && state.selection.w > 0 && state.selection.h > 0) {
      bx = state.selection.x; by = state.selection.y; bw = state.selection.w; bh = state.selection.h;
    } else if (state.polySelection && state.polySelection.length >= 3) {
      const xs = state.polySelection.map(p => p.x), ys = state.polySelection.map(p => p.y);
      bx = Math.max(0, Math.floor(Math.min(...xs)));
      by = Math.max(0, Math.floor(Math.min(...ys)));
      const ex = Math.min(state.w, Math.ceil(Math.max(...xs)) + 1);
      const ey = Math.min(state.h, Math.ceil(Math.max(...ys)) + 1);
      bw = Math.max(1, ex - bx); bh = Math.max(1, ey - by);
    } else if (!allowFullLayer) {
      return null;
    } else {
      const img = l.ctx.getImageData(0, 0, state.w, state.h).data;
      let minX = state.w, minY = state.h, maxX = -1, maxY = -1;
      for (let y = 0; y < state.h; y++) {
        for (let x = 0; x < state.w; x++) {
          if (img[(y * state.w + x) * 4 + 3] > 0) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX && maxY >= minY) {
        bx = minX; by = minY; bw = maxX - minX + 1; bh = maxY - minY + 1;
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = bw; tmp.height = bh;
    const tctx = tmp.getContext('2d');
    if (state.polySelection && state.polySelection.length >= 3) {
      tctx.save();
      tctx.beginPath();
      state.polySelection.forEach((p, k) => {
        if (k === 0) tctx.moveTo(p.x - bx, p.y - by); else tctx.lineTo(p.x - bx, p.y - by);
      });
      tctx.closePath();
      tctx.clip();
      tctx.drawImage(l.canvas, bx, by, bw, bh, 0, 0, bw, bh);
      tctx.restore();
      if (!keepSource) {
        l.ctx.save();
        l.ctx.beginPath();
        state.polySelection.forEach((p, k) => {
          if (k === 0) l.ctx.moveTo(p.x, p.y); else l.ctx.lineTo(p.x, p.y);
        });
        l.ctx.closePath();
        l.ctx.clip();
        l.ctx.clearRect(0, 0, state.w, state.h);
        l.ctx.restore();
      }
    } else {
      tctx.drawImage(l.canvas, bx, by, bw, bh, 0, 0, bw, bh);
      if (!keepSource) l.ctx.clearRect(bx, by, bw, bh);
    }
    return { canvas: tmp, bx, by, bw, bh };
  }

  function commitFloatingSel() {
    if (!state.floatingSel) return;
    const l = curLayer();
    if (l && !l.isGroup && !l.isGuide3D) {
      pushUndo();
      l.ctx.drawImage(state.floatingSel.canvas, state.floatingSel.x, state.floatingSel.y);
      renderLayersList();
    }
    state.floatingSel = null;
  }

  function startSelectionDrag(pt) {
    if (state.floatingSel) {
      state.selDrag = {
        startPt: pt,
        origX: state.floatingSel.x,
        origY: state.floatingSel.y,
        dx: 0,
        dy: 0,
        canvas: state.floatingSel.canvas,
        isFloating: true,
        origSel: state.selection ? { ...state.selection } : null,
        origPoly: null,
      };
      renderAll();
      return true;
    }
    pushUndo();
    const reg = extractSelectionRegion(false, false);
    if (!reg) return false;
    state.selDrag = {
      startPt: pt,
      origX: reg.bx,
      origY: reg.by,
      dx: 0,
      dy: 0,
      canvas: reg.canvas,
      origSel: state.selection ? { ...state.selection } : null,
      origPoly: state.polySelection ? state.polySelection.map(p => ({ ...p })) : null,
    };
    renderAll();
    return true;
  }

  function tfBoxToCorners(ft) {
    const cx = ft.x + ft.w / 2, cy = ft.y + ft.h / 2;
    const rad = ((ft.angle || 0) * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const rotPt = (lx, ly) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
    const hw = ft.w / 2, hh = ft.h / 2;
    return [rotPt(-hw, -hh), rotPt(hw, -hh), rotPt(hw, hh), rotPt(-hw, hh)];
  }

  function drawTriAffine(ctx, src, sx0, sy0, sx1, sy1, sx2, sy2, dx0, dy0, dx1, dy1, dx2, dy2) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dx0, dy0); ctx.lineTo(dx1, dy1); ctx.lineTo(dx2, dy2);
    ctx.closePath();
    ctx.clip();
    const denom = (sx0 - sx2) * (sy1 - sy2) - (sx1 - sx2) * (sy0 - sy2);
    if (Math.abs(denom) > 1e-6) {
      const m11 = ((dx0 - dx2) * (sy1 - sy2) - (dx1 - dx2) * (sy0 - sy2)) / denom;
      const m12 = ((dx1 - dx2) * (sx0 - sx2) - (dx0 - dx2) * (sx1 - sx2)) / denom;
      const m21 = ((dy0 - dy2) * (sy1 - sy2) - (dy1 - dy2) * (sy0 - sy2)) / denom;
      const m22 = ((dy1 - dy2) * (sx0 - sx2) - (dy0 - dy2) * (sx1 - sx2)) / denom;
      const dx = dx2 - m11 * sx2 - m12 * sy2;
      const dy = dy2 - m21 * sx2 - m22 * sy2;
      ctx.transform(m11, m21, m12, m22, dx, dy);
      ctx.drawImage(src, 0, 0);
    }
    ctx.restore();
  }

  function drawWarpQuad(ctx, src, corners, gridN) {
    const N = gridN || 8;
    const sw = src.width, sh = src.height;
    const bilerp = (u, v) => {
      const x = (1 - u) * (1 - v) * corners[0].x + u * (1 - v) * corners[1].x + u * v * corners[2].x + (1 - u) * v * corners[3].x;
      const y = (1 - u) * (1 - v) * corners[0].y + u * (1 - v) * corners[1].y + u * v * corners[2].y + (1 - u) * v * corners[3].y;
      return { x, y };
    };
    for (let iy = 0; iy < N; iy++) {
      const v0 = iy / N, v1 = (iy + 1) / N;
      for (let ix = 0; ix < N; ix++) {
        const u0 = ix / N, u1 = (ix + 1) / N;
        const p00 = bilerp(u0, v0), p10 = bilerp(u1, v0), p11 = bilerp(u1, v1), p01 = bilerp(u0, v1);
        const sx0 = u0 * sw, sx1 = u1 * sw, sy0 = v0 * sh, sy1 = v1 * sh;
        drawTriAffine(ctx, src, sx0, sy0, sx1, sy0, sx1, sy1, p00.x, p00.y, p10.x, p10.y, p11.x, p11.y);
        drawTriAffine(ctx, src, sx0, sy0, sx1, sy1, sx0, sy1, p00.x, p00.y, p11.x, p11.y, p01.x, p01.y);
      }
    }
  }

  function renderFreeTransformPreview(ctx, ox, oy) {
    const ft = state.freeTransform;
    if (!ft) return;
    ctx.save();
    ctx.imageSmoothingEnabled = state.zoom < 4;
    if (ft.mode === 'distort') {
      const sc = ft.corners.map(c => ({ x: ox + c.x * state.zoom, y: oy + c.y * state.zoom }));
      drawWarpQuad(ctx, ft.canvas, sc, 8);
    } else {
      const cx = ox + (ft.x + ft.w / 2) * state.zoom;
      const cy = oy + (ft.y + ft.h / 2) * state.zoom;
      ctx.translate(cx, cy);
      ctx.rotate(((ft.angle || 0) * Math.PI) / 180);
      ctx.drawImage(ft.canvas, (-ft.w / 2) * state.zoom, (-ft.h / 2) * state.zoom, ft.w * state.zoom, ft.h * state.zoom);
    }
    ctx.restore();
  }

  function getFtHandles(ft, ox, oy) {
    if (ft.mode === 'distort') {
      return ft.corners.map((c, idx) => ({ id: 'c' + idx, sx: ox + c.x * state.zoom, sy: oy + c.y * state.zoom }));
    }
    const cs = tfBoxToCorners(ft).map(c => ({ x: ox + c.x * state.zoom, y: oy + c.y * state.zoom }));
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const tm = mid(cs[0], cs[1]);
    const rad = ((ft.angle || 0) * Math.PI) / 180;
    return [
      { id: 'tl', sx: cs[0].x, sy: cs[0].y },
      { id: 'tr', sx: cs[1].x, sy: cs[1].y },
      { id: 'br', sx: cs[2].x, sy: cs[2].y },
      { id: 'bl', sx: cs[3].x, sy: cs[3].y },
      { id: 't', sx: tm.x, sy: tm.y },
      { id: 'r', sx: mid(cs[1], cs[2]).x, sy: mid(cs[1], cs[2]).y },
      { id: 'b', sx: mid(cs[2], cs[3]).x, sy: mid(cs[2], cs[3]).y },
      { id: 'l', sx: mid(cs[3], cs[0]).x, sy: mid(cs[3], cs[0]).y },
      { id: 'rot', sx: tm.x + Math.sin(rad) * 24, sy: tm.y - Math.cos(rad) * 24 },
    ];
  }

  function renderFreeTransformHandles(ctx, ox, oy) {
    const ft = state.freeTransform;
    if (!ft) return;
    const cs = (ft.mode === 'distort' ? ft.corners : tfBoxToCorners(ft)).map(c => ({ x: ox + c.x * state.zoom, y: oy + c.y * state.zoom }));
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    cs.forEach((c, i) => { if (i === 0) ctx.moveTo(c.x, c.y); else ctx.lineTo(c.x, c.y); });
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    const hs = getFtHandles(ft, ox, oy);
    if (ft.mode === 'box') {
      const t = hs.find(h => h.id === 't'), r = hs.find(h => h.id === 'rot');
      if (t && r) { ctx.beginPath(); ctx.moveTo(t.sx, t.sy); ctx.lineTo(r.sx, r.sy); ctx.stroke(); }
    }
    hs.forEach(h => {
      ctx.fillStyle = h.id === 'rot' ? '#f59e0b' : (ft.mode === 'distort' ? '#38bdf8' : '#ffffff');
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (h.id === 'rot') ctx.arc(h.sx, h.sy, 6, 0, Math.PI * 2);
      else ctx.rect(h.sx - 5, h.sy - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  function handleFreeTransformDown(pt) {
    const ft = state.freeTransform;
    if (!ft) return false;
    const ox = state.panX, oy = state.panY;
    const hs = getFtHandles(ft, ox, oy);
    const hit = hs.find(h => Math.hypot(pt.sx - h.sx, pt.sy - h.sy) <= 11);
    if (hit) {
      ft.drag = {
        handle: hit.id,
        startPt: pt,
        orig: { x: ft.x, y: ft.y, w: ft.w, h: ft.h, angle: ft.angle, corners: ft.corners.map(c => ({ ...c })) },
      };
      return true;
    }
    const poly = ft.mode === 'distort' ? ft.corners : tfBoxToCorners(ft);
    if (isPointInPoly(poly, pt.x, pt.y)) {
      ft.drag = {
        handle: 'move',
        startPt: pt,
        orig: { x: ft.x, y: ft.y, w: ft.w, h: ft.h, angle: ft.angle, corners: ft.corners.map(c => ({ ...c })) },
      };
      return true;
    }
    return false;
  }

  function handleFreeTransformMove(pt) {
    const ft = state.freeTransform;
    if (!ft || !ft.drag) return;
    const o = ft.drag.orig;
    const dx = pt.x - ft.drag.startPt.x;
    const dy = pt.y - ft.drag.startPt.y;
    const h = ft.drag.handle;
    if (h === 'move') {
      ft.x = o.x + dx; ft.y = o.y + dy;
      ft.corners = o.corners.map(c => ({ x: c.x + dx, y: c.y + dy }));
    } else if (ft.mode === 'distort' && h.startsWith('c')) {
      const idx = parseInt(h.slice(1), 10);
      ft.corners[idx] = { x: o.corners[idx].x + dx, y: o.corners[idx].y + dy };
    } else if (h === 'rot') {
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      ft.angle = Math.round((Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90);
      if ($('ed-tf-angle')) $('ed-tf-angle').value = String(ft.angle);
      ft.corners = tfBoxToCorners(ft);
    } else {
      let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
      if (h.includes('l')) { nx = Math.min(o.x + o.w - 2, o.x + dx); nw = o.w - (nx - o.x); }
      if (h.includes('r')) { nw = Math.max(2, o.w + dx); }
      if (h.includes('t')) { ny = Math.min(o.y + o.h - 2, o.y + dy); nh = o.h - (ny - o.y); }
      if (h.includes('b')) { nh = Math.max(2, o.h + dy); }
      ft.x = nx; ft.y = ny; ft.w = nw; ft.h = nh;
      ft.corners = tfBoxToCorners(ft);
    }
    renderAll();
  }

  window.edStartFreeTransform = function () {
    if (state.pendingShape) edAnchorShape();
    if (state.freeTransform) return;
    let reg = null;
    if (state.floatingSel) {
      reg = {
        canvas: state.floatingSel.canvas,
        bx: state.floatingSel.x,
        by: state.floatingSel.y,
        bw: state.floatingSel.canvas.width,
        bh: state.floatingSel.canvas.height,
      };
      state.floatingSel = null;
    } else {
      pushUndo();
      reg = extractSelectionRegion(true, false);
    }
    if (!reg) {
      if (window.setStatus) setStatus('Selecione uma camada de desenho para transformar.');
      return;
    }
    state.selection = null;
    state.polySelection = null;
    state.freeTransform = {
      canvas: reg.canvas,
      bx: reg.bx,
      by: reg.by,
      bw: reg.bw,
      bh: reg.bh,
      mode: 'box',
      x: reg.bx,
      y: reg.by,
      w: reg.bw,
      h: reg.bh,
      angle: 0,
      corners: [
        { x: reg.bx, y: reg.by },
        { x: reg.bx + reg.bw, y: reg.by },
        { x: reg.bx + reg.bw, y: reg.by + reg.bh },
        { x: reg.bx, y: reg.by + reg.bh },
      ],
      drag: null,
    };
    const bar = $('ed-transform-bar');
    if (bar) bar.style.display = 'flex';
    if ($('ed-tf-mode')) $('ed-tf-mode').value = 'box';
    if ($('ed-tf-angle')) $('ed-tf-angle').value = '0';
    if ($('ed-tf-ang-wrap')) $('ed-tf-ang-wrap').style.display = '';
    renderAll();
    if (window.setStatus) setStatus('Transformação Livre: arraste alças, troque para Distorção Livre (4 cantos) ou Enter para aplicar.');
  };

  window.edSetTransformMode = function (mode) {
    const ft = state.freeTransform;
    if (!ft) return;
    if (mode === 'distort' && ft.mode !== 'distort') ft.corners = tfBoxToCorners(ft);
    ft.mode = mode === 'distort' ? 'distort' : 'box';
    if ($('ed-tf-ang-wrap')) $('ed-tf-ang-wrap').style.display = ft.mode === 'distort' ? 'none' : '';
    renderAll();
  };

  window.edSetTransformAngle = function (deg) {
    const ft = state.freeTransform;
    if (!ft) return;
    ft.angle = Number(deg) || 0;
    ft.corners = tfBoxToCorners(ft);
    renderAll();
  };

  window.edCommitFreeTransform = function () {
    const ft = state.freeTransform;
    if (!ft) return;
    const l = curLayer();
    if (l) {
      l.ctx.save();
      l.ctx.imageSmoothingEnabled = ft.mode === 'distort' || Math.abs(ft.angle) > 0.1;
      if (ft.mode === 'distort') {
        drawWarpQuad(l.ctx, ft.canvas, ft.corners, 12);
      } else {
        const cx = ft.x + ft.w / 2, cy = ft.y + ft.h / 2;
        l.ctx.translate(cx, cy);
        l.ctx.rotate(((ft.angle || 0) * Math.PI) / 180);
        l.ctx.drawImage(ft.canvas, -ft.w / 2, -ft.h / 2, ft.w, ft.h);
      }
      l.ctx.restore();
    }
    state.freeTransform = null;
    if ($('ed-transform-bar')) $('ed-transform-bar').style.display = 'none';
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('Transformação aplicada na camada.');
  };

  window.edCancelFreeTransform = function () {
    const ft = state.freeTransform;
    if (!ft) return;
    const l = curLayer();
    if (l) l.ctx.drawImage(ft.canvas, ft.bx, ft.by);
    state.freeTransform = null;
    if ($('ed-transform-bar')) $('ed-transform-bar').style.display = 'none';
    renderAll();
    if (window.setStatus) setStatus('Transformação cancelada.');
  };

  window.edCopySelection = function () {
    if (state.floatingSel) {
      const c = document.createElement('canvas');
      c.width = state.floatingSel.canvas.width;
      c.height = state.floatingSel.canvas.height;
      c.getContext('2d').drawImage(state.floatingSel.canvas, 0, 0);
      const ts = Date.now();
      state.clipboard = { canvas: c, bx: state.floatingSel.x, by: state.floatingSel.y, bw: c.width, bh: c.height, ts };
      window.btSharedClipboard = { kind: 'image', dataUrl: c.toDataURL('image/png'), width: c.width, height: c.height, bx: state.floatingSel.x, by: state.floatingSel.y, ts };
      if (window.setStatus) setStatus('Seleção flutuante copiada (Ctrl+C).');
      return;
    }
    const reg = extractSelectionRegion(true, true);
    if (!reg) return;
    reg.ts = Date.now();
    state.clipboard = reg;
    window.btSharedClipboard = { kind: 'image', dataUrl: reg.canvas.toDataURL('image/png'), width: reg.bw, height: reg.bh, bx: reg.bx, by: reg.by, ts: reg.ts };
    if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
      reg.canvas.toBlob(b => {
        if (b) navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).catch(() => {});
      });
    }
    if (window.setStatus) setStatus(`Copiado ${reg.bw}×${reg.bh}px (Ctrl+C).`);
  };

  window.edCutSelection = function () {
    if (!requireVisibleLayer()) return;
    if (state.floatingSel) {
      window.edCopySelection();
      state.floatingSel = null;
      state.selection = null;
      state.polySelection = null;
      renderAll();
      if (window.setStatus) setStatus('Recortado para a área de transferência (Ctrl+X).');
      return;
    }
    pushUndo();
    const reg = extractSelectionRegion(true, false);
    if (!reg) return;
    reg.ts = Date.now();
    state.clipboard = reg;
    window.btSharedClipboard = { kind: 'image', dataUrl: reg.canvas.toDataURL('image/png'), width: reg.bw, height: reg.bh, bx: reg.bx, by: reg.by, ts: reg.ts };
    state.selection = null;
    state.polySelection = null;
    state.selInverted = false;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(`Cortado ${reg.bw}×${reg.bh}px (Ctrl+X).`);
  };

  function placeFloatingPaste(srcCanvas, bx, by) {
    commitFloatingSel();
    const c = document.createElement('canvas');
    c.width = srcCanvas.width;
    c.height = srcCanvas.height;
    c.getContext('2d').drawImage(srcCanvas, 0, 0);
    const px = Math.max(0, Math.min(Math.max(0, state.w - c.width), bx != null ? bx : Math.round((state.w - c.width) / 2)));
    const py = Math.max(0, Math.min(Math.max(0, state.h - c.height), by != null ? by : Math.round((state.h - c.height) / 2)));
    state.floatingSel = { canvas: c, x: px, y: py };
    state.polySelection = null;
    state.selection = { x: px, y: py, w: c.width, h: c.height };
    if (state.tool !== 'select' && state.tool !== 'pan') window.edSetTool('select');
    renderAll();
    if (window.setStatus) setStatus(`Colado (${c.width}×${c.height}px) — arraste, use Ctrl+T ou Enter para fixar.`);
  }

  window.edPasteSelection = async function () {
    if (!requireVisibleLayer()) return;
    const shared = window.btSharedClipboard;
    if (shared && shared.kind === 'image' && shared.dataUrl && (!state.clipboard || (shared.ts || 0) > (state.clipboard.ts || 0))) {
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas');
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        placeFloatingPaste(c, shared.bx, shared.by);
      };
      im.src = shared.dataUrl;
      return;
    }
    if (state.clipboard && state.clipboard.canvas) {
      placeFloatingPaste(state.clipboard.canvas, state.clipboard.bx, state.clipboard.by);
      return;
    }
    if (navigator.clipboard && navigator.clipboard.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find(t => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const url = URL.createObjectURL(blob);
            const im = new Image();
            im.onload = () => {
              const c = document.createElement('canvas');
              c.width = im.naturalWidth; c.height = im.naturalHeight;
              c.getContext('2d').drawImage(im, 0, 0);
              URL.revokeObjectURL(url);
              placeFloatingPaste(c, 0, 0);
            };
            im.src = url;
            return;
          }
        }
      } catch (e) { /* clipboard permission denied or empty */ }
    }
    if (window.setStatus) setStatus('Nada copiado para colar.');
  };
})();
