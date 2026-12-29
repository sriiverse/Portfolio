/**
 * Lightweight homepage chrome for the assistant button.
 * Greeting and dock behaviour stay available before the assistant bundle loads.
 */

const d = document;

export function initFabChrome() {
  const fabNote = d.getElementById('fabNote');

  const hideGreeting = () => {
    if (!fabNote) return;
    fabNote.hidden = true;
    fabNote.replaceChildren();
    window.clearTimeout(showGreeting.timer);
  };

  const showGreeting = () => {
    if (!fabNote) return;
    const hour = new Date().getHours();
    const when = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const lead = d.createElement('strong');
    lead.textContent = `Hey! ${when}.`;
    fabNote.replaceChildren(lead, d.createTextNode('Ask about the shipped systems, the stack, or how to get in touch.'));
    fabNote.hidden = false;
    window.clearTimeout(showGreeting.timer);
    showGreeting.timer = window.setTimeout(hideGreeting, 7000);
  };

  const greetWhenDeskReady = () => {
    if (document.body.classList.contains('loaded') || !document.getElementById('hero')) {
      showGreeting();
      return;
    }
    const started = Date.now();
    const wait = window.setInterval(() => {
      if (document.body.classList.contains('loaded') || Date.now() - started > 4500) {
        window.clearInterval(wait);
        showGreeting();
      }
    }, 80);
  };

  window.addEventListener('scroll', () => {
    if (!document.body.classList.contains('at-desk')) hideGreeting();
  }, { passive: true });

  greetWhenDeskReady();
  return { hideGreeting };
}
