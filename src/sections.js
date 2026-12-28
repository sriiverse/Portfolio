/**
 * sections.js — Builds the reading surfaces from content.js.
 */
import { PROJECTS, STACK, ARCHITECTURE, JOURNEY, STATS } from './content.js';
import { safeHref as allowHref } from './safeUrl.js';

const d = document;

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeHref(url) {
  return esc(allowHref(url));
}

const SHOTS = {
  queryforge: { src: './assets/workbench/workshop-0.webp', alt: 'QueryForgeAI engineering notebook with a printed query plan' },
  placementpro: { src: './assets/workbench/workshop-1.webp', alt: 'Placement Pro+ engineering notebook with a printed skill tree' },
  reporadar: { src: './assets/workbench/workshop-2.webp', alt: 'RepoRadarAI engineering notebook with printed git history' },
};

function usedBy(name) {
  return PROJECTS.filter((p) => p.stack.includes(name)).map((p) => p.name);
}

function buildSpread(p) {
  return `
    <article class="spread" data-project-id="${esc(p.id)}" data-stack="${esc(p.stack.join('|'))}" id="project-${esc(p.id)}">
      <figure class="spread__figure">
        <img src="${SHOTS[p.id].src}" alt="${esc(SHOTS[p.id].alt)}" width="1672" height="941" loading="lazy" decoding="async" />
      </figure>
      <div class="spread__body">
        <p class="spread__meta">Project ${esc(p.index)} · ${esc(p.title)}</p>
        <h3>${esc(p.name)}</h3>
        <p>${esc(p.problem)}</p>
        <p>${esc(p.solution)}</p>
        <p class="spread__label">Decisions</p>
        <ul>${p.decisions.map((dec) => `<li>${esc(dec)}</li>`).join('')}</ul>
        <p class="spread__stack"><span>Stack</span> ${esc(p.stack.join(' · '))}</p>
        <div class="spread__links">
          <a href="${safeHref(p.live)}" target="_blank" rel="noopener noreferrer">Open live project</a>
          <a href="${safeHref(p.repo)}" target="_blank" rel="noopener noreferrer">Read the repository</a>
          <a href="./projects/${esc(p.slug)}/">Read the ${esc(p.name)} case study</a>
        </div>
      </div>
    </article>`;
}

function buildProjects() {
  const mount = d.getElementById('projectMount');
  if (!mount) return;
  if (mount.querySelector('.notebook .spread')) return;
  mount.innerHTML = `<div class="notebook">${PROJECTS.map(buildSpread).join('')}</div>`;
}

export function mountProjectPlates(images) {
  PROJECTS.forEach((p, i) => {
    const figure = d.querySelector(`#project-${p.id} .spread__figure`);
    if (!figure) return;
    const img = figure.querySelector('img');
    if (img) {
      img.src = SHOTS[p.id].src;
      img.alt = SHOTS[p.id].alt;
      return;
    }
    const source = images && images[i];
    if (!source) return;
    const canvas = d.createElement('canvas');
    canvas.width = 1672;
    canvas.height = 941;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', SHOTS[p.id].alt);
    canvas.getContext('2d').drawImage(source, 0, 0);
    figure.replaceChildren(canvas);
  });
}

function buildStack() {
  const mount = d.getElementById('orbField');
  if (!mount) return;
  const groups = [
    ['lang', 'Languages'],
    ['back', 'Backend'],
    ['front', 'Frontend'],
    ['data', 'Data and infrastructure'],
  ];
  mount.innerHTML = `
    <div class="inventory">
      ${groups.map(([id, label]) => `
        <section class="inventory__group">
          <h3>${label}</h3>
          <ul class="inventory__list">
            ${STACK.filter((s) => s.group === id).map((s) => `
              <li>
                <button type="button" class="inventory__part" data-tech="${esc(s.name)}" aria-pressed="false">
                  <span>${esc(s.name)}</span>
                  <small>${esc(usedBy(s.name).join(' · ') || 'Listed in the practice stack')}</small>
                </button>
              </li>`).join('')}
          </ul>
        </section>`).join('')}
      <p class="inventory__note" id="inventoryNote">Select a part to mark the notebooks that use it.</p>
    </div>`;

  const note = d.getElementById('inventoryNote');
  mount.querySelectorAll('.inventory__part').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tech = btn.dataset.tech;
      const active = btn.getAttribute('aria-pressed') === 'true';
      mount.querySelectorAll('.inventory__part').forEach((other) => other.setAttribute('aria-pressed', 'false'));
      d.querySelectorAll('.spread').forEach((spread) => spread.classList.remove('is-marked'));
      if (active) {
        if (note) note.textContent = 'Select a part to mark the notebooks that use it.';
        return;
      }
      btn.setAttribute('aria-pressed', 'true');
      const names = usedBy(tech);
      d.querySelectorAll('.spread').forEach((spread) => {
        const stack = (spread.dataset.stack || '').split('|');
        spread.classList.toggle('is-marked', stack.includes(tech));
      });
      if (note) {
        note.textContent = names.length
          ? `${tech} is used in ${names.join(', ')}.`
          : `${tech} is listed in the practice stack.`;
      }
    });
  });
}

function buildArchitecture() {
  const mount = d.getElementById('archMount');
  if (!mount) return;
  const boxes = ARCHITECTURE.map((n, i) => {
    const y = 28 + i * 78;
    return `
      <g>
        <rect x="168" y="${y}" width="304" height="52" rx="2"></rect>
        <text x="188" y="${y + 22}">${String(i + 1).padStart(2, '0')}  ${esc(n.label)}</text>
        <text class="drawing__sub" x="188" y="${y + 40}">${esc(n.sub)}</text>
        ${i < ARCHITECTURE.length - 1 ? `<path d="M320 ${y + 52} V ${y + 78}"></path>` : ''}
      </g>`;
  }).join('');
  mount.innerHTML = `
    <div class="drawing">
      <svg class="drawing__sheet" viewBox="0 0 640 430" role="img" aria-labelledby="archDrawTitle archDrawDesc">
        <title id="archDrawTitle">Five-layer teaching diagram</title>
        <desc id="archDrawDesc">Frontend, backend, AI layer, database, and deployment, drawn as a vertical path.</desc>
        ${boxes}
      </svg>
      <ol>
        ${ARCHITECTURE.map((n, i) => `
          <li>
            <span>${String(i + 1).padStart(2, '0')}</span>
            <div>
              <strong>${esc(n.label)}</strong>
              <small>${esc(n.sub)}</small>
              <p>${esc(n.desc)}</p>
            </div>
          </li>`).join('')}
      </ol>
    </div>`;
}

function buildTimeline() {
  const mount = d.getElementById('timelineMount');
  if (!mount) return;
  mount.innerHTML = `<ol class="log">${JOURNEY.map((j, i) => `
    <li>
      <span class="log__phase">${String(i + 1).padStart(2, '0')} · ${esc(j.phase)}</span>
      <div>
        <h3>${esc(j.title)}</h3>
        <p>${esc(j.desc)}</p>
      </div>
    </li>`).join('')}</ol>`;
}

function buildStats() {
  const mount = d.getElementById('statsMount');
  if (!mount) return;
  const verified = STATS.filter((s) => !s.placeholder);
  mount.innerHTML = verified.map((s) => `
    <div>
      <strong>${esc(s.display)}${esc(s.suffix)}</strong>
      <span>${esc(s.label)}</span>
    </div>`).join('');
}

export function buildAll() {
  buildProjects();
  buildStack();
  buildArchitecture();
  buildTimeline();
  buildStats();
}
