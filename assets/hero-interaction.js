(() => {
  const hero = document.querySelector('.hero-sketch');
  if (!hero) return;
  const catButton = hero.querySelector('.hero-cat-hit');
  const speech = hero.querySelector('.hero-cat-speech');
  const typed = hero.querySelector('.hero-cat-typed');
  const greetings = ['Welcome to Loka ˃ᴗ˂', 'Find your happy sip ♡'];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let greetingIndex = 0;
  let speechTimer;
  let typingTimer;

  catButton?.addEventListener('click', () => {
    if (!speech || !typed) return;
    clearTimeout(speechTimer);
    clearInterval(typingTimer);
    const message = greetings[greetingIndex % greetings.length];
    greetingIndex += 1;
    speech.setAttribute('aria-label', message);
    typed.textContent = '';
    speech.classList.add('is-visible');

    if (reducedMotion.matches) {
      typed.textContent = message;
      speechTimer = setTimeout(() => speech.classList.remove('is-visible'), 3600);
      return;
    }

    const characters = Array.from(message);
    let index = 0;
    const typeNext = () => {
      typed.textContent += characters[index];
      index += 1;
      if (index === characters.length) {
        clearInterval(typingTimer);
        speechTimer = setTimeout(() => speech.classList.remove('is-visible'), 3400);
      }
    };
    typeNext();
    typingTimer = setInterval(typeNext, 68);
  });

  hero.querySelectorAll('.hero-draggable').forEach((prop) => {
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let offsetX = 0;
    let offsetY = 0;
    let returnTimer;

    const moveTo = (x, y) => {
      offsetX = x;
      offsetY = y;
      prop.style.setProperty('--drag-x', `${x}px`);
      prop.style.setProperty('--drag-y', `${y}px`);
      prop.style.setProperty('--drag-rotate', `${Math.max(-5, Math.min(5, x / 45))}deg`);
    };

    const returnHome = () => {
      pointerId = null;
      prop.classList.remove('is-dragging');
      prop.classList.add('is-returning');
      hero.classList.remove('has-dragging');
      moveTo(0, 0);
      clearTimeout(returnTimer);
      returnTimer = setTimeout(() => prop.classList.remove('is-returning'), 470);
    };

    prop.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      clearTimeout(returnTimer);
      const current = new DOMMatrixReadOnly(getComputedStyle(prop).transform);
      moveTo(current.m41, current.m42);
      startX = event.clientX;
      startY = event.clientY;
      pointerId = event.pointerId;
      prop.classList.remove('is-returning');
      prop.classList.add('is-dragging');
      hero.classList.add('has-dragging');
      prop.setPointerCapture(pointerId);
      event.preventDefault();
    });

    prop.addEventListener('pointermove', (event) => {
      if (event.pointerId !== pointerId) return;
      moveTo(offsetX + event.clientX - startX, offsetY + event.clientY - startY);
      startX = event.clientX;
      startY = event.clientY;
    });

    prop.addEventListener('pointerup', (event) => {
      if (event.pointerId === pointerId) returnHome();
    });
    prop.addEventListener('pointercancel', (event) => {
      if (event.pointerId === pointerId) returnHome();
    });

    prop.addEventListener('keydown', (event) => {
      const steps = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
      if (!steps[event.key]) return;
      event.preventDefault();
      clearTimeout(returnTimer);
      prop.classList.remove('is-returning');
      prop.classList.add('is-dragging');
      moveTo(offsetX + steps[event.key][0], offsetY + steps[event.key][1]);
    });
    prop.addEventListener('keyup', (event) => {
      if (event.key.startsWith('Arrow')) returnHome();
    });
    prop.addEventListener('blur', returnHome);
  });

  const grinder = hero.querySelector('.hero-grinder');
  grinder?.addEventListener('click', () => {
    grinder.classList.remove('is-rattling');
    void grinder.offsetWidth;
    grinder.classList.add('is-rattling');
  });
  grinder?.addEventListener('animationend', () => grinder.classList.remove('is-rattling'));
  grinder?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    grinder.click();
  });

  hero.addEventListener('pointermove', (event) => {
    const bounds = hero.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    hero.style.setProperty('--cat-tilt', `${Math.max(-2, Math.min(2, x * 4))}deg`);
  });

  hero.addEventListener('pointerleave', () => {
    hero.style.setProperty('--cat-tilt', '0deg');
  });
})();
