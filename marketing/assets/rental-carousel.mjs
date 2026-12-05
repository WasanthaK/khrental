import { translate as t, hasMarketCopy } from './market-copy.mjs';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const interval = 9000;

for (const card of document.querySelectorAll('[data-carousel]')) {
  const track = card.querySelector('.journey-slides');
  const slides = [...track.children];
  const controls = card.querySelector('.journey-pager');
  const count = controls.querySelector('[data-count]');
  const rotation = controls.querySelector('[data-rotation]');
  let current = 0;
  let enabled = !reducedMotion.matches;
  let visible = false;
  let hovering = false;
  let timer;

  function move(step) {
    slides[current].hidden = true;
    current = (current + step + slides.length) % slides.length;
    slides[current].hidden = false;
    count.textContent = t('{n} of {total}').replace('{n}', current + 1).replace('{total}', slides.length);
  }

  function schedule() {
    window.clearTimeout(timer);
    const running = enabled && visible && !hovering && !document.hidden;
    const label = enabled ? 'Pause' : 'Play';
    rotation.textContent = t(label);
    rotation.setAttribute('aria-label', hasMarketCopy ? t(label) + ' · ' + t(rotation.dataset.role === 'owner' ? 'Owners & managers' : 'Renters') : label + ' ' + rotation.dataset.role + ' topics');
    track.setAttribute('aria-live', running ? 'off' : 'polite');
    if (running) timer = window.setTimeout(() => { move(1); schedule(); }, interval);
  }

  function manualStep(step) {
    enabled = false;
    move(step);
    schedule();
  }

  rotation.addEventListener('click', () => {
    enabled = !enabled;
    if (enabled) hovering = false;
    schedule();
  });
  for (const button of controls.querySelectorAll('button[data-step]')) {
    button.addEventListener('click', () => manualStep(Number(button.dataset.step)));
  }
  // Keep the current question still while reading. Keyboard interaction pauses
  // rotation until the visitor chooses Play, including when they follow a guide.
  card.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') { hovering = true; schedule(); }
  });
  card.addEventListener('pointerleave', () => { hovering = false; schedule(); });
  card.addEventListener('focusin', event => {
    if (event.target !== rotation || event.target.matches(':focus-visible')) {
      enabled = false;
      schedule();
    }
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) { enabled = false; schedule(); }
  });
  document.addEventListener('visibilitychange', schedule);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
    schedule();
  }, { threshold: [0, 0.5] }).observe(card);

  let startTouch;
  track.addEventListener('touchstart', ({ touches }) => {
    startTouch = touches.length === 1 ? [touches[0].clientX, touches[0].clientY] : null;
    enabled = false;
    schedule();
  }, { passive: true });
  track.addEventListener('touchcancel', () => { startTouch = null; });
  track.addEventListener('touchend', ({ changedTouches }) => {
    if (startTouch && changedTouches.length === 1) {
      const x = changedTouches[0].clientX - startTouch[0];
      const y = changedTouches[0].clientY - startTouch[1];
      if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) manualStep(x < 0 ? 1 : -1);
    }
    startTouch = null;
  }, { passive: true });
  controls.hidden = false;
  schedule();
}
