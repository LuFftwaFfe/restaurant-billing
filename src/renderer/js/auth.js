// Login overlay + Lock button logic.
const Auth = (() => {
  let selectedRole = 'owner';

  function init() {
    document.querySelectorAll('.role-btn').forEach((btn) => {
      btn.addEventListener('click', () => selectRole(btn.dataset.role));
    });

    document.getElementById('loginSubmitBtn').addEventListener('click', attemptLogin);
    document.getElementById('loginPassword').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') attemptLogin();
    });

    document.getElementById('lockBtn').addEventListener('click', lock);
  }

  function selectRole(role) {
    selectedRole = role;
    document.querySelectorAll('.role-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.role === role);
    });
  }

  async function attemptLogin() {
    const passwordInput = document.getElementById('loginPassword');
    const errorEl = document.getElementById('loginError');
    const password = passwordInput.value;

    const result = await window.api.auth.login({ role: selectedRole, password });
    if (!result.success) {
      errorEl.textContent = result.error || 'Login failed.';
      passwordInput.value = '';
      passwordInput.focus();
      return;
    }

    errorEl.textContent = '';
    passwordInput.value = '';
    await onLoggedIn(result.role);
  }

  async function lock() {
    await window.api.auth.logout();
    Billing.reset();
    Modal.closeAll(); // force — logging out must never be blocked by an "unsaved changes" prompt
    document.getElementById('loginPassword').value = '';
    PasswordToggle.reset(); // don't leave the login box revealed for the next user
    document.getElementById('loginError').textContent = '';
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('loginOverlay').classList.remove('hidden');
  }

  return { init };
})();
