/* BiazziTech Studio — foco/seleção por teclado (v1.12.11, P0 acessibilidade).
   Listas reconstruídas via innerHTML destroem o elemento focado e o foco cai
   para <body> (leitor de tela perde o ponto). Este helper captura a chave
   estável (data-a11y-focus-key) antes do rerender e restaura no elemento
   equivalente depois; navegação por setas pode pedir foco pendente noutra
   chave (o item recém-selecionado). Sem foco dentro do container, não rouba. */
(function () {
  'use strict';
  function keyOf(el) {
    const host = el && el.closest ? el.closest('[data-a11y-focus-key]') : null;
    return host ? host.getAttribute('data-a11y-focus-key') : null;
  }
  function capture(container) {
    if (!container || !document.activeElement) return null;
    if (!container.contains(document.activeElement)) return null;
    return keyOf(document.activeElement);
  }
  function find(container, key) {
    if (!container || !key) return null;
    const all = container.querySelectorAll('[data-a11y-focus-key]');
    for (const el of all) if (el.getAttribute('data-a11y-focus-key') === key) return el;
    return null;
  }
  function restore(container, key, fallbackSelector) {
    if (!container) return false;
    const pending = container.dataset ? container.dataset.a11yPendingFocus : null;
    if (pending) delete container.dataset.a11yPendingFocus;
    const target = find(container, pending || key) ||
      (key && fallbackSelector ? container.querySelector(fallbackSelector) : null);
    if (!target) return false;
    target.focus({ preventScroll: true });
    return true;
  }
  function pend(container, key) {
    if (container && container.dataset && key) container.dataset.a11yPendingFocus = key;
  }
  /* Índice destino p/ setas/Home/End numa lista (sem volta nas pontas). */
  function nextIndex(key, idx, count, vertical) {
    if (!count) return -1;
    const fwd = vertical ? 'ArrowDown' : 'ArrowRight';
    const back = vertical ? 'ArrowUp' : 'ArrowLeft';
    if (key === fwd) return Math.min(count - 1, idx + 1);
    if (key === back) return Math.max(0, idx - 1);
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    return -1;
  }
  window.btA11yCaptureFocus = capture;
  window.btA11yRestoreFocus = restore;
  window.btA11yPendFocus = pend;
  window.btA11yNextIndex = nextIndex;
})();
