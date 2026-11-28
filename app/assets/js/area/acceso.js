/* NORDFIT — acceso al área de clientes con enlace por email (Supabase) */
(() => {
  const NF = window.NF;
  const root = document.querySelector('.auth__card');
  if (!root) return;
  const steps = root.querySelectorAll('[data-step]');
  const form = root.querySelector('[data-login]');
  const input = form.querySelector('input');
  const submit = form.querySelector('button[type="submit"]');
  const errEl = root.querySelector('[data-error]');
  let email = '';

  const show = name => {
    steps.forEach(s => { s.hidden = s.dataset.step !== name; });
    root.querySelectorAll('[data-email]').forEach(e => { e.textContent = email; });
    if (name !== 'email') root.querySelector(`[data-step="${name}"] button, [data-step="${name}"] a`)?.focus();
  };

  // Si ya hay sesión de cliente, directo a su cuenta
  NF.init().then(me => { if (me && me.kind === 'client') window.location.replace('cuenta.html'); }).catch(() => {});

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const field = input.closest('.field');
    const ok = input.value.trim() !== '' && input.checkValidity();
    field.classList.toggle('is-error', !ok);
    errEl.hidden = true;
    if (!ok) { input.focus(); return; }
    email = input.value.trim();
    submit.disabled = true;
    try {
      const res = await NF.session.sendLink(email);
      if (res.ok) show('sent');
      else if (res.unknown) show('unknown');
      else { errEl.textContent = res.error; errEl.hidden = false; }
    } catch (err) {
      errEl.textContent = 'No se ha podido enviar el enlace. Revisa la conexión e inténtalo de nuevo.'; errEl.hidden = false;
    } finally { submit.disabled = false; }
  });
  input.addEventListener('input', () => { input.closest('.field').classList.remove('is-error'); errEl.hidden = true; });
  root.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => { show('email'); input.focus(); }));

  // Llega aquí desde Mi cuenta cuando el email no corresponde a ningún cliente activo
  if (new URLSearchParams(window.location.search).has('sin-cuenta')) {
    email = '';
    show('unknown');
  }
})();
