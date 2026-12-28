/**
 * core.js — Core systems: Lenis smooth scroll, custom cursor + cursor light,
 * scroll reveals, nav state, mobile menu, loader, clock.
 * Depends on GSAP + ScrollTrigger + Lenis being on window (loaded in index.html).
 */
import { scrollToId } from './scroll.js';

const w = window;
const d = document;

/* ============================================================
   LOADER
   ============================================================ */
export function initLoader() {
  const loader = d.getElementById('loader');
  if (!loader) return;
  w.addEventListener('load', () => {
    setTimeout(() => loader.classList.add('is-done'), 600);
  });
  // Safety: never trap the user
  setTimeout(() => loader.classList.add('is-done'), 3200);
}

/* ============================================================
   LENIS SMOOTH SCROLL
   ============================================================ */
export function initLenis() {
  const Lenis = w.Lenis;
  if (!Lenis) return null;
  const lenis = new Lenis({
    duration: 1.1,
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    smoothWheel: true,
    smoothTouch: false,
  });
  let rafId = 0;
  function raf(time) {
    if (d.hidden) {
      rafId = 0;
      return;
    }
    lenis.raf(time);
    rafId = requestAnimationFrame(raf);
  }
  rafId = requestAnimationFrame(raf);
  d.addEventListener('visibilitychange', () => {
    if (!d.hidden && !rafId) rafId = requestAnimationFrame(raf);
  });

  // Pause Lenis entirely while hovering the assistant panel.
  // data-lenis-prevent on #assistantBody handles per-element prevention natively.
  const panel = d.getElementById('assistant');
  if (panel) {
    panel.addEventListener('mouseenter', () => lenis.stop(), { passive: true });
    panel.addEventListener('mouseleave', () => lenis.start(), { passive: true });
  }

  // Anchor links -> smooth scroll (shared scroll.js utility)
  d.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.sriiverseMotion) return;
      const id = a.getAttribute('href');
      if (id && id.length > 1 && d.querySelector(id)) {
        e.preventDefault();
        scrollToId(id.slice(1), { offset: -40 });
      }
    });
  });
  return lenis;
}





/* ============================================================
   CUSTOM CURSOR + CURSOR LIGHT
   ============================================================ */
export function initCursor() {
  // Native cursor. The ring and lamp nodes stay in the page for the
  // existing markup, and they are not painted.
}

/* ============================================================
   SCROLL REVEALS (IntersectionObserver)
   ============================================================ */
export function initReveals() {
  const items = d.querySelectorAll('[data-reveal]');
  if (!items.length) return;
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        const delay = parseInt(entry.target.dataset.revealDelay || '0', 10);
        setTimeout(() => entry.target.classList.add('is-in'), delay);
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
  items.forEach((el) => io.observe(el));
}

/* ============================================================
   NAV STATE + MOBILE MENU
   ============================================================ */
export function initNav() {
  const nav = d.getElementById('nav');
  const burger = d.getElementById('navBurger');
  const menu = d.getElementById('mobileMenu');

  if (!nav) return;
  w.addEventListener('scroll', () => {
    if (w.scrollY > 30) nav.classList.add('is-scrolled');
    else nav.classList.remove('is-scrolled');
  }, { passive: true });

  const toggle = (open) => {
    if (!burger || !menu) return;
    burger.classList.toggle('is-open', open);
    menu.classList.toggle('is-open', open);
    menu.setAttribute('aria-hidden', !open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    d.body.style.overflow = open ? 'hidden' : '';
    if (open) {
      const first = menu.querySelector('a, button');
      first && first.focus();
    } else if (document.activeElement && menu.contains(document.activeElement)) {
      burger.focus();
    }
  };
  if (burger && menu) {
    burger.setAttribute('aria-controls', 'mobileMenu');
    burger.addEventListener('click', () => toggle(!menu.classList.contains('is-open')));
    menu.querySelectorAll('a, button').forEach((el) => el.addEventListener('click', () => toggle(false)));
    d.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.classList.contains('is-open')) {
        e.preventDefault();
        toggle(false);
      }
    });
  }

  const desktopLinks = [...nav.querySelectorAll('.nav__links a')];
  const mobileLinks = menu ? [...menu.querySelectorAll('.mobile-menu__inner a')] : [];
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const id = `#${entry.target.id}`;
      desktopLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === id));
      mobileLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === id));
    });
  }, { rootMargin: '-45% 0px -45% 0px', threshold: 0 });
  desktopLinks.forEach((a) => {
    const section = d.querySelector(a.getAttribute('href'));
    if (section) spy.observe(section);
  });
  const hero = d.getElementById('hero');
  if (hero) {
    const heroSpy = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      desktopLinks.forEach((a) => a.classList.remove('is-active'));
      mobileLinks.forEach((a) => a.classList.remove('is-active'));
    }, { threshold: 0.55 });
    heroSpy.observe(hero);
  }
}

/* ============================================================
   HERO TITLE SPLIT REVEAL
   ============================================================ */
export function initHeroIntro(gsap) {
  if (!gsap) return;
  if (w.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const words = d.querySelectorAll('.hero__word');
  if (words.length) {
    gsap.from(words, {
      y: 36,
      opacity: 0,
      duration: 1.05,
      ease: 'power2.out',
      stagger: 0.1,
      delay: 0.05,
    });
  }
  const rest = d.querySelectorAll('.hero__identity, .hero__foot');
  if (rest.length) {
    gsap.from(rest, {
      y: 20,
      opacity: 0,
      duration: 0.85,
      ease: 'power2.out',
      stagger: 0.07,
      delay: 0.16,
    });
  }
}

/* ============================================================
   LIVE CLOCK
   ============================================================ */
export function initClock() {
  const el = d.getElementById('heroClock');
  if (!el) return;
  const tick = () => {
    const n = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    el.textContent = `${pad(n.getHours())}:${pad(n.getMinutes())}:${pad(n.getSeconds())}`;
  };
  tick();
  setInterval(tick, 1000);
}

/* ============================================================
   STATS COUNTERS (GSAP + ScrollTrigger)
   ============================================================ */
export function initStats(gsap, ScrollTrigger) {
  const nums = d.querySelectorAll('[data-count]');
  if (!nums.length || !gsap) {
    nums.forEach((n) => { n.textContent = n.dataset.display || n.textContent; });
    return;
  }
  nums.forEach((num) => {
    const target = parseFloat(num.dataset.count);
    const suffix = num.dataset.suffix || '';
    const display = num.dataset.display;
    const proxy = { v: 0 };
    gsap.to(proxy, {
      v: target,
      duration: 2,
      ease: 'power2.out',
      scrollTrigger: { trigger: num, start: 'top 88%', once: true },
      onUpdate() {
        const val = Math.round(proxy.v);
        // Display strings for large numbers already include their suffix.
        num.textContent = (display && String(target).length >= 4)
          ? display
          : val.toLocaleString() + suffix;
      },
    });
  });
}

/* ============================================================
   ARCHITECTURE NODE INTERACTION (keyboard + tap reveal)
   Makes the hover-only description reachable via Tab + Enter/Space
   and via tap on touch devices, without altering desktop hover behaviour.
   ============================================================ */
export function initArchInteraction() {
  const nodes = d.querySelectorAll('.arch__node');
  if (!nodes.length) return;

  const toggle = (node) => {
    const isOpen = node.classList.toggle('is-open');
    node.setAttribute('aria-expanded', String(isOpen));
  };

  nodes.forEach((node) => {
    node.addEventListener('click', () => toggle(node));
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        toggle(node);
      }
    });
  });
}

/* ============================================================
   PARALLAX (data-parallax speed via ScrollTrigger)
   ============================================================ */
export function initParallax(gsap, ScrollTrigger) {
  if (!gsap || !ScrollTrigger) return;
  d.querySelectorAll('[data-parallax]').forEach((el) => {
    const speed = parseFloat(el.dataset.parallax) || 0.2;
    gsap.to(el, {
      y: () => speed * 100,
      ease: 'none',
      scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true },
    });
  });
}
