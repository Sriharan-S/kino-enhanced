// The landing page's one module (brief 3.9: landing.js). Everything here enhances a page that is
// already complete without JavaScript.

import { initHero } from './hero.js';
import { initStory } from './story.js';
import { initServers } from './servers.js';
import { initLights } from './lights.js';

const loaded = new Promise((resolve) => {
  if (document.readyState === 'complete') resolve();
  else window.addEventListener('load', () => resolve(), { once: true });
});
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

// ---- S1 nav: solid background once a sentinel 24 px down leaves the viewport ------------------
function initNav() {
  const nav = document.querySelector('.nav');
  const sentinel = document.querySelector('.nav-sentinel');
  if (!nav || !sentinel) return;
  new IntersectionObserver((entries) => {
    nav.classList.toggle('solid', !entries[entries.length - 1].isIntersecting);
  }).observe(sentinel);
}

// ---- Section reveal: once, when 15% is visible; never the hero, never under reduced motion ----
function initReveal() {
  if (reduce.matches || !('IntersectionObserver' in window)) return;
  const sections = document.querySelectorAll('.reveal');
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const el = e.target;
        if (!el.dataset.seen) {
          // First report: anything already on screen stays as it is (no flash).
          el.dataset.seen = '1';
          if (e.isIntersecting) {
            io.unobserve(el);
            continue;
          }
          el.classList.add('pre');
          continue;
        }
        if (e.isIntersecting && e.intersectionRatio >= 0.15) {
          el.classList.add('in');
          el.classList.remove('pre');
          io.unobserve(el);
        }
      }
    },
    { threshold: [0, 0.15] },
  );
  sections.forEach((s) => io.observe(s));
  reduce.addEventListener('change', () => {
    if (reduce.matches) sections.forEach((s) => s.classList.remove('pre'));
  });
}

// ---- S10 FAQ: animate grid-template-rows 0fr -> 1fr over 220 ms; instant with reduced motion --
function initFaq() {
  for (const d of document.querySelectorAll('.faq details')) {
    const sum = d.querySelector('summary');
    const body = d.querySelector('.faq-a');
    sum.addEventListener('click', (e) => {
      if (reduce.matches) return;
      e.preventDefault();
      if (!d.open) {
        d.open = true;
        body.style.gridTemplateRows = '0fr';
        body.getBoundingClientRect();
        d.classList.add('opening');
        body.style.gridTemplateRows = '1fr';
      } else {
        d.classList.remove('opening');
        body.style.gridTemplateRows = '0fr';
        d.classList.add('closing');
        const end = () => {
          body.removeEventListener('transitionend', end);
          clearTimeout(t);
          d.classList.remove('closing');
          d.open = false;
          body.style.gridTemplateRows = '';
        };
        const t = setTimeout(end, 320);
        body.addEventListener('transitionend', end);
      }
    });
  }
}

initNav();
initReveal();
initFaq();
initHero(loaded);
initStory();
initServers();
initLights();
