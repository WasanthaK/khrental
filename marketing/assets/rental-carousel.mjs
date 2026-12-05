for (const card of document.querySelectorAll('[data-carousel]')) {
  const slides = [...card.querySelectorAll('.journey-slides > li')];
  const controls = card.querySelector('.journey-pager');
  const count = controls.querySelector('[data-count]');
  let current = 0;

  function move(step) {
    slides[current].hidden = true;
    current = (current + step + slides.length) % slides.length;
    slides[current].hidden = false;
    count.textContent = (current + 1) + ' of ' + slides.length;
  }

  for (const button of controls.querySelectorAll('button[data-step]')) {
    button.addEventListener('click', () => move(Number(button.dataset.step)));
  }
  const track = card.querySelector('.journey-slides');
  let startTouch;
  track.addEventListener('touchstart', ({ touches }) => {
    startTouch = touches.length === 1 ? [touches[0].clientX, touches[0].clientY] : null;
  }, { passive: true });
  track.addEventListener('touchcancel', () => { startTouch = null; });
  track.addEventListener('touchend', ({ changedTouches }) => {
    if (startTouch && changedTouches.length === 1) {
      const x = changedTouches[0].clientX - startTouch[0];
      const y = changedTouches[0].clientY - startTouch[1];
      if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) {
        move(x < 0 ? 1 : -1);
      }
    }
    startTouch = null;
  }, { passive: true });
  controls.hidden = false;
}
