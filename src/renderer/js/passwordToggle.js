// Adds a show/hide (eye) button to the right of every password box, so a
// mistyped password can be checked before submitting. Applied to all six:
// the login screen's box plus the five in Settings.
//
// Done by enhancing every input[type="password"] found in the DOM rather
// than repeating wrapper markup six times in index.html — that keeps the
// markup clean and covers any password field added later for free.
const PasswordToggle = (() => {
  // Inline SVG rather than an eye emoji: emoji glyphs depend on whichever
  // emoji font the machine happens to have and can render as a blank box on
  // another PC — the same class of bug already hit with Tamil text in this
  // app. SVG looks identical everywhere and needs no font at all.
  const EYE_OPEN = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
    </svg>`;
  const EYE_CLOSED = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>`;

  function init() {
    for (const input of document.querySelectorAll('input[type="password"]')) {
      enhance(input);
    }
  }

  function enhance(input) {
    const wrapper = document.createElement('div');
    wrapper.className = 'password-field';
    input.replaceWith(wrapper);
    wrapper.appendChild(input);

    const button = document.createElement('button');
    // Explicitly type="button": inside the login box a default submit-type
    // button could trigger form submission on click.
    button.type = 'button';
    button.className = 'password-toggle';
    setButtonState(button, false);

    button.addEventListener('click', () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      setButtonState(button, reveal);
      input.focus();
    });

    wrapper.appendChild(button);
  }

  function setButtonState(button, revealed) {
    button.innerHTML = revealed ? EYE_CLOSED : EYE_OPEN;
    const label = revealed ? 'Hide password' : 'Show password';
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  /** Re-masks every password box — used when Settings opens and on logout. */
  function reset() {
    for (const input of document.querySelectorAll('.password-field input')) {
      input.type = 'password';
    }
    for (const button of document.querySelectorAll('.password-toggle')) {
      setButtonState(button, false);
    }
  }

  return { init, reset };
})();
