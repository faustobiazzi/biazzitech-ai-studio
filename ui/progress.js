// BiazziTech Studio — barra de carregamento global ("não congelou, está trabalhando").
//
// Uso explícito (processos longos):
//   const job = btProgress.start('Importando modelo 3D', 'Lendo arquivo…');
//   job.update(0.4, 'Soldando vértices…');   // fração 0..1, ou null = indeterminada
//   job.done('Pronto!');  /  job.fail('Erro: …');
//   await btProgress.run('Título', async job => { … });   // done/fail automáticos
//
// Automático (sem mexer nas telas antigas):
//   - FileReader: toda leitura de arquivo mostra nome, tamanho e % lido.
//   - fetch: pedidos ao servidor de abrir/importar/salvar/exportar mostram a ação e o tamanho enviado.
// Só aparece se a ação passar de ~250 ms (ações rápidas não piscam). Vários trabalhos ao mesmo tempo
// aparecem empilhados. Nada aqui altera o resultado das funções originais: só observa.
(function () {
  'use strict';
  if (window.btProgress) return;

  const SHOW_DELAY = 250;
  const jobs = new Map();
  let seq = 0;
  let box = null;

  function fmtBytes(b) {
    if (!(b >= 0)) return '';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }

  function ensureBox() {
    if (box && document.body && document.body.contains(box)) return box;
    if (!document.body) return null;
    if (!document.getElementById('bt-progress-style')) {
      const css = document.createElement('style');
      css.id = 'bt-progress-style';
      css.textContent = `
#bt-progress{position:fixed;right:14px;bottom:14px;z-index:2147483000;display:flex;flex-direction:column;gap:8px;width:min(360px,calc(100vw - 28px));pointer-events:none;font-family:inherit}
#bt-progress .btp-item{pointer-events:auto;background:var(--panel,#161b22);color:var(--text,#e6edf3);border:1px solid var(--border,#30363d);border-radius:10px;padding:10px 12px;box-shadow:0 8px 24px rgba(0,0,0,.45);font-size:12.5px;animation:btpIn .15s ease-out}
#bt-progress .btp-title{display:flex;align-items:center;gap:8px;font-weight:600;margin-bottom:4px}
#bt-progress .btp-title span:first-child{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#bt-progress .btp-pct{font-variant-numeric:tabular-nums;color:var(--accent,#58a6ff)}
#bt-progress .btp-detail{color:#8b949e;font-size:11.5px;min-height:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#bt-progress .btp-track{height:6px;border-radius:4px;background:rgba(255,255,255,.08);overflow:hidden;margin-top:6px;position:relative}
#bt-progress .btp-bar{height:100%;width:0;background:var(--accent,#58a6ff);border-radius:4px;transition:width .15s}
#bt-progress .btp-item.ind .btp-bar{position:absolute;width:35%;animation:btpInd 1.1s ease-in-out infinite}
#bt-progress .btp-item.ok .btp-bar{background:#3fb950;width:100%}
#bt-progress .btp-item.err .btp-bar{background:#f85149;width:100%}
#bt-progress .btp-item.err .btp-detail{color:#f85149;white-space:normal}
#bt-progress .btp-cancel{margin-top:8px;background:transparent;color:var(--text,#e6edf3);border:1px solid var(--border,#30363d);border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit}
#bt-progress .btp-cancel:hover{border-color:#f85149;color:#f85149}
@keyframes btpInd{0%{left:-35%}100%{left:100%}}
@keyframes btpIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}`;
      document.head.appendChild(css);
    }
    box = document.createElement('div');
    box.id = 'bt-progress';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
    return box;
  }

  function render(job) {
    if (!job.el) return;
    const ind = job.frac == null;
    job.el.classList.toggle('ind', ind && !job.state);
    job.el.classList.toggle('ok', job.state === 'ok');
    job.el.classList.toggle('err', job.state === 'err');
    job.elTitle.textContent = job.title;
    const secs = Math.floor((Date.now() - job.t0) / 1000);
    job.elPct.textContent = job.state ? '' : (ind ? (secs >= 2 ? secs + 's' : '') : Math.round(job.frac * 100) + '%');
    job.elDetail.textContent = job.detail || '';
    job.elBar.style.width = ind ? '' : (job.frac * 100).toFixed(1) + '%';
  }

  function mount(job) {
    if (job.el || job.finished) return;
    const b = ensureBox();
    if (!b) return;
    const el = document.createElement('div');
    el.className = 'btp-item';
    el.innerHTML = '<div class="btp-title"><span></span><span class="btp-pct"></span></div><div class="btp-detail"></div><div class="btp-track"><div class="btp-bar"></div></div>' + (job.onCancel ? '<button type="button" class="btp-cancel">Cancelar</button>' : '');
    const cancelBtn = el.querySelector('.btp-cancel');
    if (cancelBtn) cancelBtn.onclick = () => { if (job.api) job.api.cancel(); };
    job.el = el;
    job.elTitle = el.querySelector('.btp-title span');
    job.elPct = el.querySelector('.btp-pct');
    job.elDetail = el.querySelector('.btp-detail');
    job.elBar = el.querySelector('.btp-bar');
    b.appendChild(el);
    render(job);
    job.clock = setInterval(() => render(job), 1000); // relógio da barra indeterminada
  }

  function unmount(job, delay) {
    clearTimeout(job.showTimer);
    clearInterval(job.clock);
    const el = job.el;
    jobs.delete(job.id);
    if (!el) return;
    setTimeout(() => { el.remove(); }, delay);
  }

  function start(title, detail, opts = {}) {
    const job = {
      id: ++seq, title: String(title || 'Processando'), detail: detail || '', frac: null,
      t0: Date.now(), el: null, state: '', finished: false,
      onCancel: typeof opts.onCancel === 'function' ? opts.onCancel : null,
      cancelled: false, api: null,
    };
    jobs.set(job.id, job);
    const delay = opts.immediate ? 0 : SHOW_DELAY;
    job.showTimer = setTimeout(() => mount(job), delay);
    const api = {
      id: job.id,
      get cancelled() { return job.cancelled; },
      cancel() {
        if (job.finished) return;
        job.cancelled = true;
        job.finished = true;
        job.state = 'err';
        job.detail = 'Cancelado pelo usuário';
        try { if (job.onCancel) job.onCancel(); } catch (e) {}
        if (!job.el) mount(job);
        render(job);
        unmount(job, 1200);
      },
      update(frac, text) {
        if (job.finished) return api;
        if (frac === null || frac === undefined || !isFinite(frac)) job.frac = null;
        else job.frac = Math.max(0, Math.min(1, frac));
        if (text !== undefined && text !== null) job.detail = String(text);
        render(job);
        return api;
      },
      detail(text) { return api.update(job.frac, text); },
      done(text) {
        if (job.finished) return;
        job.finished = true;
        job.state = 'ok';
        job.frac = 1;
        if (text) job.detail = String(text);
        render(job);
        unmount(job, job.el ? 900 : 0);
      },
      fail(text) {
        if (job.finished) return;
        job.finished = true;
        if (!job.el) mount(job); // erro sempre aparece
        job.state = 'err';
        job.detail = String(text || 'Falhou');
        render(job);
        unmount(job, 4500);
      },
    };
    job.api = api;
    return api;
  }

  async function run(title, fn, detail) {
    const ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const job = start(title, detail, ac ? { onCancel: () => ac.abort() } : {});
    job.signal = ac ? ac.signal : null;
    try {
      const r = await fn(job);
      job.done();
      return r;
    } catch (e) {
      if (!job.cancelled) job.fail((e && e.message) || String(e));
      throw e;
    }
  }

  window.btProgress = { start, run, fmtBytes };

  // ---------- Automático: leituras de arquivo (FileReader) ----------
  try {
    const FR = window.FileReader && window.FileReader.prototype;
    const verbs = { readAsDataURL: 1, readAsText: 1, readAsArrayBuffer: 1, readAsBinaryString: 1 };
    Object.keys(verbs).forEach(m => {
      const orig = FR && FR[m];
      if (typeof orig !== 'function') return;
      FR[m] = function (blob) {
        try {
          const name = (blob && blob.name) || 'arquivo';
          const size = blob && blob.size;
          if (size > 64 * 1024) { // arquivos minúsculos leem instantâneo
            const reader = this;
            const job = start('Abrindo ' + name, 'Lendo ' + fmtBytes(size) + '…', { onCancel: () => { try { reader.abort(); } catch (e) {} } });
            const onProg = ev => { if (ev.lengthComputable) job.update(ev.loaded / ev.total, `Lendo ${fmtBytes(ev.loaded)} de ${fmtBytes(ev.total)}`); };
            const end = ev => {
              this.removeEventListener('progress', onProg);
              this.removeEventListener('loadend', end);
              if (job.cancelled) { /* já mostrado como cancelado */ }
              else if (ev && ev.type === 'loadend' && this.error) job.fail('Não foi possível ler ' + name);
              else job.done('Arquivo lido (' + fmtBytes(size) + ')');
            };
            this.addEventListener('progress', onProg);
            this.addEventListener('loadend', end);
          }
        } catch (e) { /* nunca atrapalha a leitura */ }
        return orig.apply(this, arguments);
      };
    });
  } catch (e) { /* ignore */ }

  // ---------- Automático: pedidos ao servidor de abrir/importar/salvar/exportar ----------
  // Só observa o fetch: devolve exatamente a mesma promessa/resposta.
  const RULES = [
    [/^\/api\/image\/upload/, 'Salvando na Galeria'],
    [/^\/api\/image\/btpic/, 'Abrindo projeto .btpic'],
    [/^\/api\/image\/decode-psd/, 'Lendo arquivo .PSD'],
    [/^\/api\/editor\/export-psd/, 'Exportando .PSD'],
    [/^\/api\/editor\/export-pdf/, 'Exportando PDF'],
    [/^\/api\/editor\/vectorize-svg/, 'Vetorizando imagem (SVG)'],
    [/^\/api\/doc\/open/, 'Abrindo documento'],
    [/^\/api\/doc\/save/, 'Salvando documento'],
    [/^\/api\/doc\/import-pdf/, 'Importando PDF'],
    [/^\/api\/doc\/export-pdf/, 'Exportando PDF'],
    [/^\/api\/extract/, 'Lendo documento'],
    [/^\/api\/project\/open-file/, 'Abrindo arquivo do projeto'],
    [/^\/api\/video\/import-swf/, 'Importando animação .SWF'],
    [/^\/api\/video\/import-video/, 'Importando vídeo'],
    [/^\/api\/video\/export-mp4/, 'Exportando vídeo MP4'],
    [/^\/api\/video\/rigs/, 'Salvando/abrindo Rig'],
    [/^\/api\/spritesheet\/import-zip/, 'Importando spritesheet'],
    [/^\/api\/spritesheet\/export/, 'Exportando spritesheet'],
    [/^\/api\/sff\/parse/, 'Importando .SFF'],
    [/^\/api\/godot\/(export|download)/, 'Exportando para Godot'],
    [/^\/api\/guide3d\/models/, 'Salvando modelo 3D'],
    [/^\/api\/characters/, 'Salvando personagem'],
  ];
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (input, init) {
        let job = null, isGet = true, ac = null;
        try {
          const url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
          const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          isGet = method === 'GET';
          const path = url.startsWith('/') ? url.split('?')[0] : (new URL(url, location.href)).pathname;
          const sameOrigin = url.startsWith('/') || (new URL(url, location.href)).origin === location.origin;
          // GETs de leitura (listas, status) não mostram barra; só ações com corpo, ou abrir .btpic
          const rule = sameOrigin && RULES.find(r => r[0].test(path));
          if (rule && (method !== 'GET' || /btpic|open|download/.test(path))) {
            const body = init && init.body;
            const size = typeof body === 'string' ? body.length : (body && (body.size || body.byteLength)) || 0;
            ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            job = start(rule[1], size > 0 ? `Enviando ${fmtBytes(size)} ao servidor…` : 'Aguardando o servidor…',
              ac ? { onCancel: () => ac.abort() } : {});
            if (ac) {
              const prev = init && init.signal;
              if (prev) {
                if (prev.aborted) ac.abort(prev.reason);
                else prev.addEventListener('abort', () => ac.abort(prev.reason), { once: true });
              }
              init = Object.assign({}, init, { signal: ac.signal });
            }
          }
        } catch (e) { job = null; }
        const p = ac ? origFetch.call(this, input, init) : origFetch.apply(this, arguments);
        if (!job) return p;
        p.then(resp => {
          // GET sem resultado (ex.: imagem sem .btpic = 404) é resposta normal, não erro
          if (resp && (resp.ok || isGet)) job.done(resp.ok ? 'Concluído' : '');
          else job.fail('O servidor respondeu ' + (resp ? resp.status : 'com erro'));
        }, err => {
          if (job.cancelled || (err && err.name === 'AbortError')) { if (!job.cancelled) job.cancel(); }
          else job.fail('Falha de conexão' + (err && err.message ? ': ' + err.message : ''));
        });
        return p;
      };
    }
  } catch (e) { /* ignore */ }
})();
