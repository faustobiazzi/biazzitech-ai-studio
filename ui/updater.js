// Atualização do BiazziTech AI Studio: aviso de versão nova, novidades, "Atualizar agora",
// desfazer e opção de desligar a verificação (Configurações → Sobre / About).
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let last = null;

  async function getJson(url, opts) {
    const r = await fetch(url, Object.assign({ cache: 'no-store' }, opts || {}));
    const j = await r.json().catch(() => ({}));
    if (!r.ok && j.ok !== false) j.ok = false;
    return j;
  }
  const post = (url, body) => getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

  // Markdown simples das notas do release (títulos, listas, negrito, código, links)
  function md(text) {
    const lines = esc(text || '').split(/\r?\n/);
    let html = '', inList = false;
    const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    lines.forEach(l => {
      const li = /^\s*[-*]\s+(.*)$/.exec(l);
      if (li) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inline(li[1]) + '</li>'; return; }
      if (inList) { html += '</ul>'; inList = false; }
      const h = /^(#{1,4})\s+(.*)$/.exec(l);
      if (h) html += `<h${Math.min(4, h[1].length + 2)}>${inline(h[2])}</h${Math.min(4, h[1].length + 2)}>`;
      else if (l.trim()) html += '<p>' + inline(l) + '</p>';
    });
    if (inList) html += '</ul>';
    return html || '<p>(sem notas)</p>';
  }

  function howText(st) {
    switch (st.kind) {
      case 'files': return 'Baixa o pacote do release, confere o SHA-256, guarda um backup dos arquivos que vão mudar e reinicia o Studio. Seus projetos, galeria, conversas e chaves não são tocados. Dá para desfazer.';
      case 'git': return 'Atualiza com <code>git pull</code> (cópia do GitHub) e reinicia o Studio. Seus dados ficam fora da pasta do app e não são tocados.';
      case 'exe': return 'Baixa o .exe novo, confere o SHA-256, guarda o .exe atual como backup e reabre o Studio já atualizado.';
      case 'deb': return 'Baixa o pacote .deb e confere o SHA-256. A instalação pede a senha de administrador, então o Studio mostra o comando para você rodar no terminal.';
      default: return 'Esta é uma cópia de desenvolvimento: o Studio só avisa. Atualize pelo git.';
    }
  }

  // ---------------- faixa de aviso
  function hideBanner() { $('bt-update-banner')?.remove(); }
  function showBanner(st) {
    if (!st || !st.available) return;
    try { if (sessionStorage.getItem('bt_upd_hide') === st.latest) return; } catch (e) { /* ok */ }
    hideBanner();
    const b = document.createElement('div');
    b.id = 'bt-update-banner';
    b.className = 'bt-update-banner';
    b.innerHTML = `<span>🔄 <b>Nova versão ${esc(st.latest)}</b> do BiazziTech Studio (você tem a ${esc(st.current)}${st.latest_channel ? ' · canal ' + esc(st.latest_channel) : ''}).</span>
      <button class="mini-btn" data-a="notes">Ver novidades</button>
      ${st.is_admin && st.can_apply ? `<button class="mini-btn key-save" data-a="apply">${st.kind === 'deb' ? 'Baixar e conferir' : 'Atualizar agora'}</button>` : ''}
      ${st.is_admin ? '<button class="mini-btn" data-a="skip" title="Não avisar mais desta versão">Pular esta versão</button>' : ''}
      <button class="mini-btn" data-a="x" title="Fechar (avisa de novo na próxima vez que abrir)">✕</button>`;
    b.querySelector('[data-a="notes"]').onclick = () => openNotes(st);
    const ap = b.querySelector('[data-a="apply"]');
    if (ap) ap.onclick = () => openNotes(st, true);
    const sk = b.querySelector('[data-a="skip"]');
    if (sk) sk.onclick = async () => { await post('/api/update/settings', { skip: st.latest }); hideBanner(); renderCard(); };
    b.querySelector('[data-a="x"]').onclick = () => { try { sessionStorage.setItem('bt_upd_hide', st.latest); } catch (e) { /* ok */ } hideBanner(); };
    document.body.appendChild(b);
  }

  // ---------------- janela de novidades + atualização
  function openNotes(st, focusApply) {
    document.querySelector('.bt-upd-modal')?.remove();
    const ov = document.createElement('div');
    ov.className = 'overlay bt-upd-modal';
    ov.style.display = 'flex';
    const canApply = st.is_admin && st.can_apply;
    ov.innerHTML = `<div class="modal-box bt-upd-box">
      <div class="modal-head"><strong>🔄 BiazziTech Studio ${esc(st.latest)}</strong><button class="mini-btn" data-a="x">✕</button></div>
      <div class="bt-upd-meta">Você tem a versão <b>${esc(st.current)}</b> · ${esc(st.kind_label || '')}${st.latest_channel ? ' · canal <b>' + esc(st.latest_channel) + '</b>' : ''}${st.published_at ? ' · publicada em ' + esc(new Date(st.published_at).toLocaleDateString()) : ''}</div>
      ${st.latest_channel === 'dev' ? '<div class="bt-upd-warn">⚠ Versão do canal de desenvolvedor (não-stable): pode ser instável.</div>' : ''}
      <div class="bt-upd-notes">${md(st.notes)}</div>
      <div class="bt-upd-how">${howText(st)}</div>
      ${st.assets_ok === false && st.kind !== 'dev' ? '<div class="bt-upd-warn">⚠ Este release não tem os arquivos de conferência (SHA256SUMS.txt) ou o pacote para esta instalação, então a atualização automática não está disponível. Baixe pela página de releases.</div>' : ''}
      ${!st.is_admin ? '<div class="bt-upd-warn">Só o administrador do Studio pode atualizar.</div>' : ''}
      <div class="bt-upd-prog" style="display:none"><div class="bt-upd-bar"><i></i></div><span></span></div>
      <div class="row" style="gap:6px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap">
        <a class="mini-btn" href="${esc(st.url || st.releases_url)}" target="_blank" rel="noopener">Abrir no GitHub</a>
        <button class="mini-btn" data-a="close">Fechar</button>
        ${canApply ? `<button class="primary-btn" data-a="go">${st.kind === 'deb' ? '⬇ Baixar e conferir' : '⬆ Atualizar agora'}</button>` : ''}
      </div></div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.querySelector('[data-a="x"]').onclick = close;
    ov.querySelector('[data-a="close"]').onclick = close;
    const go = ov.querySelector('[data-a="go"]');
    if (go) {
      if (focusApply) setTimeout(() => go.focus(), 50);
      go.onclick = () => runApply(st, ov);
    }
  }

  async function runApply(st, ov) {
    const go = ov.querySelector('[data-a="go"]');
    const prog = ov.querySelector('.bt-upd-prog');
    const bar = prog.querySelector('i');
    const lbl = prog.querySelector('span');
    go.disabled = true;
    prog.style.display = '';
    const r = await post('/api/update/apply', { version: st.latest });
    if (!r.ok) { lbl.textContent = '❌ ' + (r.message || 'não deu para começar.'); go.disabled = false; return; }
    for (let i = 0; i < 1200; i++) {
      await new Promise(res => setTimeout(res, 700));
      let p;
      try { p = await getJson('/api/update/progress'); } catch (e) { p = null; }
      if (!p) { lbl.textContent = 'Reiniciando o Studio…'; break; }
      bar.style.width = (p.pct || 0) + '%';
      lbl.textContent = p.error ? '❌ ' + p.error : (p.message || p.step || '');
      if (p.error) { go.disabled = false; return; }
      if (p.done) {
        if (st.kind === 'deb') { lbl.innerHTML = '✅ ' + esc(p.message); go.remove(); return; }
        lbl.textContent = '✅ ' + (p.message || 'Atualizado.') + ' Reiniciando…';
        break;
      }
    }
    // espera o servidor voltar e recarrega a página já na versão nova
    await new Promise(res => setTimeout(res, 2500));
    for (let i = 0; i < 90; i++) {
      try {
        const h = await fetch('/healthz', { cache: 'no-store' });
        if (h.ok) { location.reload(); return; }
      } catch (e) { /* ainda reiniciando */ }
      await new Promise(res => setTimeout(res, 1000));
    }
    lbl.textContent = 'O Studio não voltou sozinho. Feche e abra pelo atalho.';
  }

  // ---------------- cartão em Configurações → Sobre / About
  async function renderCard(force) {
    const box = $('bt-update-card');
    if (!box) return;
    box.innerHTML = '<div class="bt-upd-meta">⏳ Conferindo…</div>';
    const st = force ? await post('/api/update/check', {}) : await getJson('/api/update/status');
    last = st;
    let backups = [];
    if (st.kind === 'files' && st.is_admin) {
      try { backups = (await getJson('/api/update/backups')).items || []; } catch (e) { /* ok */ }
    }
    let status;
    if (st.ok === false && st.message) status = '⚠ ' + esc(st.message);
    else if (st.disabled) status = '⏸ Verificação automática desligada.';
    else if (st.available) status = `🔄 <b>Versão ${esc(st.latest)} disponível.</b>`;
    else if (st.latest) status = `✅ Você está na versão mais recente${st.latest !== st.current ? ' (último release: ' + esc(st.latest) + ')' : ''}.`;
    else status = 'Ainda não há release publicado.';
    box.innerHTML = `
      <h3 style="margin:0 0 6px;font-size:15px">🔄 Atualizações</h3>
      <div class="bt-upd-meta">Versão instalada: <b>${esc(st.current)}</b> · ${esc(st.kind_label || st.kind || '')}</div>
      <div class="bt-upd-meta">${status}</div>
      <div class="bt-upd-meta">Canal atual: <b>${st.dev_channel ? 'desenvolvedor' : 'normal (só stable)'}</b></div>
      <label class="bt-upd-toggle"><input type="checkbox" data-a="auto" ${st.auto_check ? 'checked' : ''} ${st.is_admin ? '' : 'disabled'}>
        Procurar atualizações automaticamente (ao abrir e a cada 6 horas)</label>
      <label class="bt-upd-toggle"><input type="checkbox" data-a="dev-channel" ${st.dev_channel ? 'checked' : ''} ${st.is_admin ? '' : 'disabled'}>
        Canal de desenvolvedor (receber também versões não-stable/prerelease; podem ser instáveis)</label>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">
        ${st.is_admin ? '<button class="mini-btn" data-a="check">Procurar agora</button>' : ''}
        ${st.available ? '<button class="mini-btn key-save" data-a="notes">Ver novidades / atualizar</button>' : ''}
        ${backups.length ? `<button class="mini-btn" data-a="rollback" title="Volta os arquivos do app para a versão ${esc(backups[0].version)}">↶ Voltar para a ${esc(backups[0].version)}</button>` : ''}
        <a class="mini-btn" href="${esc(st.repo_url || 'https://github.com/faustobiazzi/biazzitech-ai-studio')}" target="_blank" rel="noopener">Repositório no GitHub</a>
        <a class="mini-btn" href="${esc(st.releases_url || 'https://github.com/faustobiazzi/biazzitech-ai-studio/releases')}" target="_blank" rel="noopener">Todas as versões (releases)</a>
      </div>
      <div class="bt-upd-how" style="margin-top:8px">${howText(st)}</div>
      <div data-a="assoc-box"></div>`;
    renderAssoc(box.querySelector('[data-a="assoc-box"]'));
    const auto = box.querySelector('[data-a="auto"]');
    auto.onchange = async () => {
      if (!auto.checked) {
        const ok = confirm('Desligar a verificação de atualizações?\n\nVocê deixa de ser avisado de correções de erros e de segurança e de novas funções. ' +
          'Dá para atualizar à mão a qualquer momento pela página de releases no GitHub, ou religar aqui.');
        if (!ok) { auto.checked = true; return; }
      }
      await post('/api/update/settings', { auto_check: auto.checked });
      if (!auto.checked) hideBanner();
      renderCard();
    };
    const devCh = box.querySelector('[data-a="dev-channel"]');
    if (devCh) devCh.onchange = async () => {
      if (devCh.checked) {
        const ok = confirm('Ligar o canal de desenvolvedor?\n\nVocê passa a receber também versões não-stable/prerelease, que podem ser instáveis. ' +
          'O canal normal só recebe stable. Dá para desligar aqui a qualquer momento; desligar não faz downgrade, só volta a oferecer stable nas próximas.');
        if (!ok) { devCh.checked = false; return; }
      }
      await post('/api/update/settings', { dev_channel: devCh.checked });
      hideBanner();
      renderCard(true).then(() => showBanner(last));
    };
    box.querySelector('[data-a="check"]')?.addEventListener('click', () => renderCard(true).then(() => showBanner(last)));
    box.querySelector('[data-a="notes"]')?.addEventListener('click', () => openNotes(last));
    box.querySelector('[data-a="rollback"]')?.addEventListener('click', async () => {
      if (!confirm('Voltar os arquivos do Studio para a versão ' + backups[0].version + '? O Studio vai reiniciar. Seus dados não são alterados.')) return;
      const r = await post('/api/update/rollback', { id: backups[0].id });
      if (!r.ok) { alert(r.message || 'Não deu para desfazer.'); return; }
      box.querySelector('.bt-upd-meta').textContent = r.message;
      setTimeout(async function wait() {
        try { if ((await fetch('/healthz', { cache: 'no-store' })).ok) { location.reload(); return; } } catch (e) { /* ok */ }
        setTimeout(wait, 1000);
      }, 2500);
    });
  }

  // abrir arquivos do Studio com duplo clique (registro do Windows, só este usuário)
  async function renderAssoc(el) {
    if (!el) return;
    let a;
    try { a = await getJson('/api/fileassoc'); } catch (e) { return; }
    if (!a || !a.ok || !a.supported) return;
    const assocStatus = a.registered
      ? '✅ Associação ativa neste Windows (.btmask abre no Editor de Imagens).'
      : (a.enabled && a.needs_user_choice
        ? '⚠ Registrado em “Abrir com”, mas o Windows exige sua confirmação para virar padrão: botão direito no arquivo → Abrir com → BiazziTech Studio → Sempre (ou Configurações → Aplicativos → Aplicativos padrão).'
        : (a.enabled ? 'Será ativada na próxima vez que o Studio for aberto pelo atalho ou pelo .exe.' : 'Desligado.'));
    el.innerHTML = `<label class="bt-upd-toggle" style="margin-top:8px"><input type="checkbox" ${a.enabled ? 'checked' : ''} ${a.can_change ? '' : 'disabled'}>
        Abrir arquivos <code>.btpic</code>, <code>.btmask</code>, <code>.bt3d</code>, <code>.btvideo</code> e <code>.btdoc</code> no Studio com duplo clique</label>
      <div class="bt-upd-meta">${assocStatus}</div>`;
    const cb = el.querySelector('input');
    cb.onchange = async () => {
      const r = await post('/api/fileassoc', { enabled: cb.checked });
      if (!r.ok) alert(r.message || 'Não deu para mudar.');
      renderAssoc(el);
    };
  }

  window.btUpdateRenderCard = renderCard;
  window.btUpdateCheckNow = () => renderCard(true);
  window.btUpdateShowBanner = showBanner; // testes

  async function boot() {
    try {
      const st = await getJson('/api/update/status');
      last = st;
      showBanner(st);
    } catch (e) { /* sem rede: tudo bem */ }
    renderCard();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 3000));
  else setTimeout(boot, 3000);
})();
