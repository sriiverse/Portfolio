/**
 * motion.js — Open Index choreography.
 *
 * Entrance letters, entrance-to-index handoff, band expansion, and
 * case-study reveals. Reduced motion skips the travel and leaves the
 * locked layout in place. Scroll is never captured.
 */
import { scrollToId } from './scroll.js';
import { resolvePlate } from './scene.js';

const w = window;
const d = document;
const SECTION = /^(hero|about|projects|stack|architecture|journey|contact|stats|project-.+)$/;

function reduced() {
  return w.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function whenLoaderDone(fn) {
  const loader = d.getElementById('loader');
  if (!loader || loader.classList.contains('is-done')) {
    fn();
    return;
  }
  const obs = new MutationObserver(() => {
    if (!loader.classList.contains('is-done')) return;
    obs.disconnect();
    fn();
  });
  obs.observe(loader, { attributes: true, attributeFilter: ['class'] });
}

export function playEntrance(gsap, scene) {
  const words = d.querySelectorAll('.hero__word');
  const rest = d.querySelectorAll('.hero__identity, .hero__foot');
  if (!gsap || reduced()) {
    words.forEach((el) => { el.style.opacity = '1'; el.style.transform = 'none'; });
    rest.forEach((el) => { el.style.opacity = '1'; el.style.transform = 'none'; });
    if (scene && scene.setReveal) scene.setReveal(1);
    if (scene && scene.refreshMask) scene.refreshMask();
    d.documentElement.classList.add('hero-lit');
    return;
  }
  gsap.set(words, { yPercent: 12, opacity: 0 });
  gsap.set(rest, { y: 18, opacity: 0 });
  const tl = gsap.timeline({
    onUpdate() {
      if (scene && scene.setReveal) scene.setReveal(Math.min(1, tl.progress() * 1.2));
    },
    onComplete() {
      if (scene && scene.refreshMask) scene.refreshMask();
      d.documentElement.classList.add('hero-lit');
    },
  });
  tl.to(rest, {
    y: 0,
    opacity: 1,
    duration: 0.8,
    ease: 'power2.out',
    stagger: 0.1,
  });
  tl.to(words, {
    yPercent: 0,
    opacity: 1,
    duration: 0.7,
    ease: 'power2.out',
  }, '-=0.45');
}

function bindCurtain(gsap, panels, curtain, ScrollTrigger) {
  let running = false;
  const park = () => gsap.set(panels, { x: 0, y: 0, xPercent: 100, yPercent: 0 });
  const finish = () => {
    running = false;
    curtain.classList.remove('is-running');
    park();
  };

  const playOpen = () => {
    running = true;
    curtain.classList.add('is-running');
    gsap.set(panels, { x: 0, y: 0, xPercent: 0, yPercent: 0 });
    const tl = gsap.timeline({ onComplete: finish });
    tl.to(panels, {
      x: 0,
      xPercent: -100,
      duration: 0.62,
      ease: 'power2.inOut',
      stagger: 0.08,
    });
  };

  const transitionTo = (id) => {
    if (running) return;
    running = true;
    curtain.classList.add('is-running');
    const tl = gsap.timeline({ onComplete: finish });
    tl.fromTo(panels,
      { x: 0, xPercent: 100 },
      { x: 0, xPercent: 0, duration: 0.42, ease: 'power2.inOut', stagger: 0.06 });
    tl.add(() => {
      scrollToId(id, { offset: -24, immediate: true });
      if (ScrollTrigger) ScrollTrigger.update();
    });
    tl.to(panels, {
      x: 0,
      xPercent: -100,
      duration: 0.5,
      ease: 'power2.inOut',
      stagger: 0.06,
    });
  };

  d.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href').slice(1);
    if (!SECTION.test(id) || !d.getElementById(id)) return;
    if (running) {
      e.preventDefault();
      e.sriiverseMotion = true;
      return;
    }
    const rect = d.getElementById(id).getBoundingClientRect();
    if (rect.top >= -80 && rect.top < w.innerHeight * 0.35) return;
    e.preventDefault();
    e.sriiverseMotion = true;
    transitionTo(id);
  }, true);

  const loader = d.getElementById('loader');
  if (loader && !loader.classList.contains('is-done')) whenLoaderDone(playOpen);
  else park();
}

function bindReveals(gsap, ScrollTrigger) {
  const items = d.querySelectorAll('[data-reveal]');
  items.forEach((el) => {
    const delay = (parseInt(el.dataset.revealDelay || '0', 10) || 0) / 1000;
    const from = { opacity: 0, y: 28 };
    if (!ScrollTrigger) {
      gsap.fromTo(el, from, { y: 0, opacity: 1, duration: 0.85, delay, ease: 'power2.out' });
      return;
    }
    gsap.fromTo(el, from, {
      y: 0,
      opacity: 1,
      duration: 0.85,
      delay,
      ease: 'power2.out',
      scrollTrigger: { trigger: el, start: 'top 90%', once: true },
    });
  });
}

function bindHandoff(gsap, ScrollTrigger, scene) {
  if (!ScrollTrigger) return;
  const hero = d.getElementById('hero');
  const identity = d.querySelector('.hero__identity');
  const foot = d.querySelector('.hero__foot');
  if (!hero) return;
  gsap.to([identity, foot].filter(Boolean), {
    y: -28,
    opacity: 0.15,
    ease: 'none',
    scrollTrigger: {
      trigger: hero,
      start: 'top top',
      end: 'bottom top',
      scrub: 0.6,
      onUpdate(self) {
        if (scene && scene.setOpen) scene.setOpen(self.progress);
      },
    },
  });
  gsap.from('.bands', {
    y: 64,
    opacity: 0.15,
    ease: 'none',
    scrollTrigger: {
      trigger: '#projects',
      start: 'top 94%',
      end: 'top 48%',
      scrub: 0.55,
    },
  });
}

function openBand(id, { jump = false } = {}) {
  const bands = [...d.querySelectorAll('.band')];
  const host = d.getElementById('projectBands');
  if (!host || !bands.length) return;
  const already = host.classList.contains('is-focused')
    && bands.find((b) => b.dataset.bandId === id)?.classList.contains('is-open');
  host.classList.toggle('is-focused', !already);
  bands.forEach((band) => {
    const on = !already && band.dataset.bandId === id;
    band.classList.toggle('is-open', on);
    const toggle = band.querySelector('.band__toggle');
    if (toggle) toggle.setAttribute('aria-expanded', String(on));
  });
  if (!already) {
    const project = d.getElementById(`project-${id}`);
    const img = project && project.querySelector('.project__plate img');
    const canvas = project && project.querySelector('.project__resolve');
    if (img && canvas) resolvePlate(img, canvas);
    if (jump && project) scrollToId(`project-${id}`, { offset: -24 });
  }
}

function bindBands() {
  const bands = [...d.querySelectorAll('.band')];
  if (!bands.length) return;
  bands.forEach((band) => {
    const toggle = band.querySelector('.band__toggle');
    if (!toggle) return;
    toggle.addEventListener('click', () => openBand(band.dataset.bandId));
  });
  d.querySelectorAll('.band__study').forEach((link) => {
    link.addEventListener('click', () => {
      const id = link.getAttribute('href').replace('#project-', '');
      openBand(id);
    });
  });
  if (w.matchMedia('(max-width: 860px)').matches) {
    bands.forEach((band) => band.classList.add('is-open'));
  } else {
    openBand('queryforge');
  }
}

function bindPointerDepth() {
  if (reduced() || !w.matchMedia('(pointer: fine) and (min-width: 861px)').matches) return;
  const plates = [...d.querySelectorAll('.project__plate, .band__plate')];
  plates.forEach((plate) => {
    const img = plate.querySelector('img');
    if (!img) return;
    plate.addEventListener('pointermove', (e) => {
      const rect = plate.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      img.style.transform = `scale(1.04) translate(${x * -12}px, ${y * -8}px)`;
      if (plate.classList.contains('band__plate')) {
        plate.style.transform = `perspective(1400px) rotateY(${-8 + x * 10}deg) rotateX(${4 + y * -8}deg)`;
      }
    });
    plate.addEventListener('pointerleave', () => {
      img.style.transform = '';
      plate.style.transform = '';
    });
  });
}

export function initMotion(gsap, ScrollTrigger, scene) {
  bindBands();
  bindPointerDepth();
  if (!gsap || reduced()) {
    d.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-in'));
    playEntrance(null, scene);
    return false;
  }
  d.documentElement.classList.add('motion-ready');
  const curtain = d.getElementById('curtain');
  const panels = curtain ? [...curtain.querySelectorAll('.curtain__panel')] : [];
  if (curtain && panels.length) bindCurtain(gsap, panels, curtain, ScrollTrigger);
  const start = () => playEntrance(gsap, scene);
  const loader = d.getElementById('loader');
  if (loader && !loader.classList.contains('is-done')) whenLoaderDone(start);
  else start();
  bindReveals(gsap, ScrollTrigger);
  bindHandoff(gsap, ScrollTrigger, scene);
  if (ScrollTrigger) ScrollTrigger.refresh();
  return true;
}
