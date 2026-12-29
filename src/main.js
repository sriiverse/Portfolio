/**
 * main.js — SRIIVERSEAI Workbench entry.
 */
import { initLenis, initNav } from './core.js';
import { scrollToId } from './scroll.js';
import { buildAll, mountProjectPlates } from './sections.js';
import { initWorkbench } from './workbench/index.js';
import { initFabChrome } from './fab.js';

function boot() {
  buildAll();
  const book = initWorkbench();
  document.addEventListener('workbench:ready', () => {
    if (book && book.isReady()) mountProjectPlates(book.getImages());
  });
  initNav();
  const chrome = initFabChrome();
  const lenis = initLenis();
  if (lenis) window.__lenis = lenis;

  const y = document.getElementById('year');
  if (y) y.textContent = new Date().getFullYear();

  const hero = document.getElementById('hero');
  const syncDesk = () => {
    const atDesk = hero ? hero.getBoundingClientRect().bottom > 80 : false;
    document.body.classList.toggle('at-desk', atDesk);
  };
  syncDesk();
  window.addEventListener('scroll', syncDesk, { passive: true });

  const hash = location.hash.slice(1);
  if (hash && document.getElementById(hash)) {
    requestAnimationFrame(() => scrollToId(hash, { immediate: true, offset: -72 }));
  }

  let assistantApi = null;
  let loading = null;
  const loadAssistant = () => {
    if (!loading) {
      loading = import('./assistant.js').then((mod) => {
        assistantApi = mod.initAssistant({ hideGreeting: chrome.hideGreeting });
        return assistantApi;
      });
    }
    return loading;
  };

  const openWhenReady = async (event) => {
    if (assistantApi) return;
    event.preventDefault();
    const api = await loadAssistant();
    api && api.open();
  };

  ['fab', 'fabNote', 'footerAssistant'].forEach((id) => {
    const el = document.getElementById(id);
    el && el.addEventListener('click', openWhenReady);
  });

  const scheduleAssistant = () => {
    const idle = window.requestIdleCallback || ((cb) => window.setTimeout(cb, 1));
    idle(() => { loadAssistant(); }, { timeout: 6000 });
  };
  window.addEventListener('load', scheduleAssistant, { once: true });
  window.setTimeout(() => { loadAssistant(); }, 8000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
