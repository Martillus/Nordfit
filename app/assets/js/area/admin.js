/* NORDFIT — panel privado /admin
   Resumen, agenda semanal, clientes, pagos, calendario (cierres y grupos) y
   estadísticas. Cada persona del equipo entra con su cuenta de Supabase: los
   datos que ve y lo que puede cambiar lo deciden los permisos de la base de datos. */
(() => {
  const NF = window.NF;
  const { h, btn, chip, icon, modal, confirm, toast, status, ICON } = window.UI;
  const loginEl = document.querySelector('[data-login]');
  const appEl = document.querySelector('.adm');
  const main = document.querySelector('[data-main]');
  const cur = NF.thisMonth();
  const state = { view: 'resumen', week: monday(new Date()), trainer: 'all', payMonth: cur, calMonth: cur, q: '', plan: 'all' };

  /* ---------------- Acceso ----------------
     Sergio (dueño) ve todo el panel. Verónica y Jesús, solo su día, su agenda
     y su calendario para bloquear días u horas. */
  const me = () => NF.session.admin();
  const isOwner = () => me()?.role === 'owner';
  const NAV = {
    owner: [['resumen', 'Resumen'], ['solicitudes', 'Solicitudes'], ['agenda', 'Agenda'], ['clientes', 'Clientes'], ['pagos', 'Pagos'], ['calendario', 'Calendario'], ['stats', 'Estadísticas'], ['clases', 'Grupos y parejas']],
    trainer: [['hoy', 'Mi día'], ['solicitudes', 'Solicitudes'], ['agenda', 'Mi agenda'], ['calendario', 'Mi calendario']]
  };
  const navEl = document.querySelector('[data-nav]');
  const userEl = document.querySelector('[data-user]');
  let navBtns = [];
  // Menú del panel en móvil y tablet: botón que despliega las secciones
  const side = document.querySelector('.adm-side');
  const burger = document.querySelector('[data-burger]');
  const currentEl = document.querySelector('[data-current]');
  const setMenu = open => {
    side.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  };
  burger.addEventListener('click', () => setMenu(!side.classList.contains('is-open')));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && side.classList.contains('is-open')) { setMenu(false); burger.focus(); } });
  document.addEventListener('click', e => { if (side.classList.contains('is-open') && !side.contains(e.target)) setMenu(false); });
  const loadingEl = document.querySelector('[data-loading]');
  function boot() {
    const s = me();
    if (loadingEl) loadingEl.hidden = true;
    if (s && NAV[s.role]) {
      loginEl.hidden = true; appEl.hidden = false;
      state.trainer = s.role === 'owner' ? 'all' : s.trainer;
      navBtns = NAV[s.role].map(([v, t]) => h('button', { type: 'button', 'data-view': v, onclick: () => go(v) }, t, v === 'solicitudes' ? h('span.nav-count', { 'aria-label': 'pendientes' }) : null));
      navEl.replaceChildren(...navBtns);
      userEl.textContent = `${s.name} · ${s.title || (s.role === 'owner' ? 'dueño' : 'entrenador')}`;
      go((location.hash || '').slice(1));
      // Sesiones del mes y cargos pendientes al día (además de la tarea diaria del servidor)
      if (s.role === 'owner') NF.ensureMonths().then(r => { if (r && (r.sessions_created || r.payments_created)) refresh(); }).catch(() => {});
    } else {
      appEl.hidden = true; loginEl.hidden = false; loginEl.querySelector('input').focus();
    }
  }
  const form = loginEl.querySelector('form');
  const errEl = form.querySelector('.adm-form__err');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    if (!form.user.value.trim() || !form.pass.value) { errEl.textContent = 'Escribe tu email y tu contraseña.'; errEl.hidden = false; return; }
    submit.disabled = true; errEl.hidden = true;
    try {
      const res = await NF.session.loginAdmin(form.user.value, form.pass.value);
      if (res.error) { errEl.textContent = res.error; errEl.hidden = false; return; }
      form.pass.value = '';
      history.replaceState(null, '', location.pathname);
      boot();
    } catch (err) {
      errEl.textContent = 'No se ha podido entrar. Revisa la conexión e inténtalo de nuevo.'; errEl.hidden = false;
    } finally { submit.disabled = false; }
  });
  document.querySelector('[data-logout]').addEventListener('click', async () => { await NF.session.logoutAdmin(); main.replaceChildren(); boot(); });
  document.querySelector('[data-password]').addEventListener('click', passwordModal);
  function passwordModal() {
    const p1 = h('input', { id: 'pw-1', type: 'password', autocomplete: 'new-password', minlength: '8' });
    const p2 = h('input', { id: 'pw-2', type: 'password', autocomplete: 'new-password', minlength: '8' });
    const m = modal({
      title: 'Cambiar contraseña',
      body: h('div.adm-form', null, h('label', { for: 'pw-1' }, 'Contraseña nueva (mínimo 8 caracteres)'), p1, h('label', { for: 'pw-2' }, 'Repítela'), p2),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn('Guardar', { noIcon: true, onclick: async () => {
        if (p1.value.length < 8) { p1.classList.add('is-error'); p1.focus(); toast('Mínimo 8 caracteres.', 'warn'); return; }
        if (p1.value !== p2.value) { p2.classList.add('is-error'); p2.focus(); toast('Las contraseñas no coinciden.', 'warn'); return; }
        try { await NF.session.changePassword(p1.value); m.close(); toast('Contraseña cambiada.', 'ok'); }
        catch (err) { toast(err.message, 'warn'); }
      } })]
    });
    p1.focus();
  }

  /* ---------------- Navegación ---------------- */
  function go(view) {
    const allowed = NAV[me().role].map(x => x[0]);
    if (!allowed.includes(view)) view = allowed[0];
    state.view = view;
    navBtns.forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
    currentEl.textContent = (NAV[me().role].find(x => x[0] === view) || [])[1] || '';
    setMenu(false);
    main.replaceChildren(views[view]());
    updateBadge();
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    try { history.replaceState(null, '', '#' + view); } catch (e) { /* file:// */ }
  }
  // En el móvil las tablas se ven como fichas: cada celda lleva el nombre de su columna
  const labelTables = root => root.querySelectorAll('table.tbl').forEach(t => {
    const names = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => { if (names[i] && !td.hasAttribute('colspan')) td.dataset.label = names[i]; }));
  });
  new MutationObserver(() => labelTables(main)).observe(main, { childList: true, subtree: true });
  const refresh = () => { main.replaceChildren(views[state.view]()); updateBadge(); };
  // Solicitudes que le tocan a quien ha entrado (Sergio, como dueño, ve todas)
  const myRequests = () => NF.requestsFor(isOwner() ? null : me().trainer);
  function updateBadge() {
    const n = myRequests().length;
    navBtns.forEach(b => { const c = b.querySelector('.nav-count'); if (c) { c.textContent = n || ''; c.hidden = !n; } });
    burger.classList.toggle('has-dot', !!n);
  }
  // Al volver a la pestaña se recargan los datos: otra persona del equipo o un cliente pueden haber cambiado algo
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !me() || appEl.hidden || document.querySelector('dialog[open]')) return;
    try { await NF.reload(); refresh(); } catch (e) { /* sin conexión: se queda lo que hay */ }
  });
  // Guarda un cambio, avisa del resultado y repinta. Los errores (reglas, permisos, conexión) se muestran tal cual
  async function run(task, ok) {
    try {
      const r = await task();
      if (ok) toast(typeof ok === 'function' ? ok(r) : ok, 'ok');
      refresh();
      return r === undefined ? true : r;
    } catch (e) {
      toast(e.message || 'No se ha podido guardar.', 'warn');
      refresh();
      return null;
    }
  }

  /* ---------------- Utilidades ---------------- */
  function monday(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  const first = n => n.split(' ')[0];
  const T = id => NF.trainer(id) || { name: '—', slug: '' };
  const short = n => { const p = n.split(' '); return p[0] + (p[1] ? ' ' + p[1][0] + '.' : ''); };
  const head = (title, thin, ...extra) => h('header.adm-head', null, h('h1.display.h-sm', null, title, ' ', h('span.thin', null, thin)), h('div.adm-head__tools', null, extra));
  const tile = (label, value, sub, cls = '') => h('div.tile' + cls, null, h('span.tile__label', null, label), h('strong.tile__value', null, value), sub ? h('span.tile__sub', null, sub) : null);
  const clientNames = b => b.clients.map(id => NF.client(id)).filter(Boolean).map(c => c.name);
  const tel = c => c.phone ? h('a.u-line', { href: 'tel:+34' + c.phone.replace(/\D/g, '').slice(-9) }, c.phone) : h('span.muted', null, 'sin teléfono');
  function weekDays(start) { const out = []; for (let i = 0; i < 6; i++) out.push(NF.ymd(NF.addDays(start, i))); return out; }
  function payStatus(p) {
    if (!p) return status('off', 'Sin cargo');
    if (p.status === 'paid') return status('paid', 'Pagado');
    return status('pending', p.promised ? `Pendiente · ${NF.METHODS[p.method].toLowerCase()}` : 'Pendiente');
  }

  /* ---------------- Acciones de pago ---------------- */
  /* Editor de pago: marcar pagado en efectivo/transferencia, cambiar la forma
     de pago, la fecha o el importe, o volver a dejarlo pendiente */
  // «10 clases × 40 € = 400 €»
  function billLine(c, month) {
    const u = NF.usage(c.id, month);
    return `${NF.PLANS[c.plan].name} · ${u.used} ${u.used === 1 ? 'clase' : 'clases'} × ${NF.money(c.price)} = ${NF.money(NF.monthAmount(c, u.used))}`;
  }
  function editPayment(p, preset = {}) {
    const c = NF.client(p.client);
    const f = {
      status: preset.status || p.status,
      method: preset.method || (p.status === 'paid' || ['cash', 'transfer', 'bizum'].includes(p.method) ? p.method : 'cash')
    };
    const radio = (name, value, label, checked, onchange) => [
      h('input', { type: 'radio', name, id: `${name}-${value}`, value, checked, onchange }),
      h('label', { for: `${name}-${value}` }, label)
    ];
    const statusGroup = h('div.choices.choices--dark', { role: 'radiogroup', 'aria-labelledby': 'ep-st-l' },
      radio('ep-st', 'paid', 'Pagado', f.status === 'paid', () => { f.status = 'paid'; sync(); }),
      radio('ep-st', 'pending', 'Pendiente', f.status === 'pending', () => { f.status = 'pending'; sync(); }));
    const methodGroup = h('div.choices.choices--dark', { role: 'radiogroup', 'aria-labelledby': 'ep-m-l' },
      ['bizum', 'transfer', 'cash'].map(v => radio('ep-m', v, NF.METHODS[v], f.method === v, () => { f.method = v; })));
    const date = h('input', { id: 'ep-date', type: 'date', value: p.paidAt || NF.today(), max: NF.today() });
    const amount = h('input', { id: 'ep-amt', type: 'number', min: '0', step: '1', value: p.amount, inputmode: 'numeric' });
    const note = h('input', { id: 'ep-note', value: p.note || '', maxlength: '80', placeholder: 'Ej.: en mano a Sergio, descuento por lesión…' });
    const paidOnly = h('div.adm-form.adm-form--grid', null,
      h('div', null, h('label', { for: 'ep-date' }, 'Fecha de pago'), date),
      h('div', null, h('label', { for: 'ep-amt' }, 'Importe (€)'), amount));
    const methodLabel = h('p.field-label', { id: 'ep-m-l' });
    const methodWrap = h('div.stack.stack--tight', null, methodLabel, methodGroup);
    const sync = () => { paidOnly.hidden = f.status !== 'paid'; methodLabel.textContent = f.status === 'paid' ? '¿Cómo ha pagado?' : 'Forma de pago prevista'; };
    const m = modal({
      title: `${c.name} · ${NF.cap(NF.monthLabel(p.month))}`,
      body: h('div.stack', null,
        h('p.muted', null, billLine(c, p.month)),
        h('div.stack.stack--tight', null, h('p.field-label', { id: 'ep-st-l' }, 'Estado'), statusGroup),
        methodWrap,
        paidOnly,
        h('div.adm-form', null, h('label', { for: 'ep-note' }, 'Nota (opcional)'), note)),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn('Guardar', { noIcon: true, onclick: () => {
        const amt = Math.round(Number(amount.value));
        if (f.status === 'paid' && (!Number.isFinite(amt) || amt < 0)) { amount.classList.add('is-error'); amount.focus(); return; }
        if (f.status === 'paid' && (!date.value || date.value > NF.today())) { date.classList.add('is-error'); date.focus(); return; }
        m.close();
        run(() => NF.setPayment(p.id, { status: f.status, method: f.method, paidAt: date.value, amount: f.status === 'paid' ? amt : p.amount, note: note.value.trim() }),
          f.status === 'paid' ? `${first(c.name)}: pagado en ${NF.METHODS[f.method].toLowerCase()}.` : `${first(c.name)}: pago pendiente.`);
      } })]
    });
    sync();
  }
  // Abre el editor del pago de un mes; si ese mes aún no tiene cargo, lo crea
  async function editMonth(clientId, month, preset) {
    const p = NF.payment(clientId, month) || await run(() => NF.addPayment(clientId, month));
    if (p && p !== true) editPayment(p, preset);
  }
  const paidBtn = p => h('button.mini-btn', { type: 'button', onclick: () => editPayment(p, { status: 'paid' }) }, icon('check'), 'Pagado');
  const editBtn = p => h('button.mini-btn', { type: 'button', onclick: () => editPayment(p) }, 'Editar');

  // Recordatorio de pago por email (lo envía el sistema desde el correo del estudio)
  function remindBtn(p) {
    const c = NF.client(p.client);
    if (!c.email) return h('button.mini-btn', { type: 'button', disabled: true, title: 'Este cliente no tiene email' }, icon('mail'), 'Sin email');
    const last = NF.lastReminder(c.id, p.month);
    return h('button.mini-btn', {
      type: 'button',
      title: last ? 'Último recordatorio: ' + new Date(last).toLocaleDateString('es-ES') : `Enviar un email a ${c.email}`,
      onclick: async () => {
        if (!(await confirm('Recordar por mail', `Se enviará un email a ${c.email} recordando que el pago de ${NF.monthName(p.month)} (${NF.money(p.amount)}) está pendiente, con los datos para pagar.`, 'Enviar email'))) return;
        run(() => NF.remind(c.id, p.month), `Recordatorio enviado a ${first(c.name)}.`);
      }
    }, icon('mail'), last ? 'Recordar otra vez' : 'Recordar por mail');
  }


  /* ---------------- Vistas ---------------- */
  const views = {};

  /* Resumen */
  views.resumen = () => {
    const pays = NF.db().payments.filter(p => p.month === cur);
    const paid = pays.filter(p => p.status === 'paid');
    const pending = pays.filter(p => p.status === 'pending');
    const active = NF.db().clients.filter(c => c.active);
    const today = NF.today();
    const week = weekDays(monday(new Date()));
    const weekSessions = sessionsIn(week);
    const occ = occupancy(week);
    // Si hoy está cerrado, se muestra el siguiente día con sesiones
    let day = today;
    for (let i = 0; i < 7 && !NF.isOpen(day); i++) day = NF.ymd(NF.addDays(NF.parse(day), 1));
    const grouped = groupSlots(NF.db().bookings.filter(b => b.date === day && NF.counts(b)));
    const dayTitle = day === today ? 'Hoy' : `Próximo día abierto · ${NF.dayLabel(day)}`;

    return h('div.view', null,
      head('Hola,', 'equipo', h('span.muted', null, NF.cap(NF.dayLabel(today)))),
      h('div.tiles', null,
        tile(`Cobrado en ${NF.monthName(cur)}`, NF.money(sum(paid)), `${paid.length} de ${pays.length} clientes`),
        tile('Pendiente de cobro', NF.money(sum(pending)), `${pending.length} cliente${pending.length === 1 ? '' : 's'}`, pending.length ? '.tile--warn' : ''),
        tile('Clientes activos', String(active.length), planMix(active)),
        tile('Sesiones esta semana', String(weekSessions), `${occ}% de las horas de entrenador ocupadas`)),
      h('div.adm-cols', null,
        requestsCard(3),
        h('section.card', null,
          h('h2.card__title', null, dayTitle),
          grouped.length ? h('ul.agenda-list', null, grouped.map(g => h('li', null,
            h('span.agenda-list__h', null, NF.hourLabel(g.h)),
            h('span', null, h('strong', null, g.label), h('small', null, `${NF.PLANS[g.kind].name} · ${T(g.trainer).name}`)))))
            : h('p.muted', null, 'No hay sesiones reservadas ese día.')),
        h('section.card', null,
          h('h2.card__title', null, 'Pendientes de pago', h('span.count', null, String(pending.length))),
          pending.length ? h('ul.due-list', null, pending.map(p => {
            const c = NF.client(p.client);
            return h('li', null,
              h('span', null, h('strong', null, c.name), h('small', null, `${NF.money(p.amount)} · ${p.promised ? 'dice que paga en ' + NF.METHODS[p.method].toLowerCase() : 'sin pagar'}`)),
              h('span.due-list__act', null, remindBtn(p), paidBtn(p)));
          })) : h('p.muted', null, 'Todo cobrado este mes.')))
    );
  };
  const sum = list => list.reduce((s, p) => s + p.amount, 0);
  function planMix(list) {
    const n = k => list.filter(c => c.plan === k).length;
    return `${n('personal')} en 1:1 · ${n('pareja')} en pareja · ${n('grupo')} en grupo`;
  }
  // Agrupa reservas por hora y entrenador (un grupo = una línea)
  function groupSlots(list) {
    const map = new Map();
    list.forEach(b => {
      const k = b.date + b.h + b.trainer;
      if (!map.has(k)) map.set(k, { h: b.h, date: b.date, trainer: b.trainer, kind: b.kind, items: [] });
      map.get(k).items.push(b);
    });
    return [...map.values()].sort((a, b) => a.h - b.h).map(g => {
      const names = g.items.flatMap(clientNames);
      g.label = g.kind === 'grupo' ? `Grupo (${names.length}): ${names.map(short).join(', ')}` : names.join(' y ');
      return g;
    });
  }
  function sessionsIn(days) {
    const set = new Set(NF.db().bookings.filter(b => days.includes(b.date) && NF.counts(b)).map(b => b.date + b.h + b.trainer));
    return set.size;
  }
  // Horas de entrenador ocupadas / horas de turno disponibles
  function occupancy(days) {
    let avail = 0;
    days.forEach(d => {
      if (!NF.isOpen(d)) return;
      const dow = NF.parse(d).getDay();
      NF.TRAINERS.forEach(t => { const s = NF.SHIFTS[t.id][dow]; if (s) avail += s[1] - s[0] + 1; });
    });
    return avail ? Math.round(sessionsIn(days) / avail * 100) : 0;
  }

  /* Solicitudes de cambio de sesión */
  const whenShort = x => { const d = NF.parse(x.date); return `${NF.DAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${NF.MONTHS[d.getMonth()].slice(0, 3)} ${NF.hourLabel(x.h)}`; };
  async function decide(r, ok) {
    const res = await NF.decideRequest(r.id, ok);
    if (res.error) toast(res.error, 'warn');
    else toast(ok ? `${r.from ? 'Cambio aceptado' : 'Clase aceptada'}. ${first(NF.client(r.client).name)} lo verá en su área.` : 'Solicitud rechazada.', 'ok');
    refresh();
  }
  // Solicitud de clase (sin sesión de origen): entra en el bono si aún le quedan clases;
  // si no, es una clase extra y se suma al pago del mes
  function classInfo(r) {
    const c = NF.client(r.client);
    const month = r.to.date.slice(0, 7);
    const u = NF.usage(c.id, month);
    const before = NF.db().requests.filter(x => x.status === 'pending' && !x.from && x.client === c.id && x.id !== r.id
      && x.to.date.startsWith(month) && (x.created || '') < (r.created || '')).length;
    const n = u.used + before + 1;
    return `+${NF.money(c.price)} · clase ${n} del mes` + (n > u.total ? ' (fuera del bono)' : '');
  }
  const requestText = r => r.from ? `${whenShort(r.from)} → ${whenShort(r.to)}` : `${whenShort(r.to)} · ${classInfo(r)}`;
  function requestRows(list, tagKind) {
    return h('ul.due-list', null, list.map(r => {
      const c = NF.client(r.client);
      return h('li', null,
        h('span', null, h('strong', null, c.name, tagKind ? h('small.req-kind', null, r.from ? ' · Cambio' : ' · Clase') : null),
          h('small', null, requestText(r) + (isOwner() && r.approver !== me().trainer ? ` · cliente de ${T(r.approver).name}` : '')),
          r.note ? h('small.req-note', null, `«${r.note}»`) : null),
        h('span.due-list__act', null,
          h('button.mini-btn', { type: 'button', onclick: () => decide(r, true) }, icon('check'), 'Aceptar'),
          h('button.mini-btn.mini-btn--danger', { type: 'button', onclick: () => decide(r, false) }, 'Rechazar')));
    }));
  }
  // kind: 'change' = cambios de una sesión, 'class' = clases pedidas, sin kind = todas (resúmenes)
  function requestsCard(limit, kind) {
    const list = myRequests().filter(r => !kind || (kind === 'change' ? !!r.from : !r.from));
    const title = kind === 'change' ? 'Solicitudes de cambios' : kind === 'class' ? 'Solicitudes de clases' : 'Solicitudes';
    const empty = kind === 'change' ? 'No hay cambios pendientes.' : kind === 'class' ? 'No hay clases pedidas pendientes.' : 'No hay solicitudes pendientes.';
    return h('section.card', null,
      h('h2.card__title', null, title, list.length ? h('span.count', null, String(list.length)) : null),
      kind === 'class' ? h('p.muted.small', null, 'Clases que piden los clientes además de su horario fijo. Si ya han usado su bono, la clase se suma a su pago del mes (precio por clase).') : null,
      kind === 'change' ? h('p.muted.small', null, 'Mover una sesión de su horario fijo a otro día u hora.') : null,
      list.length ? requestRows(limit ? list.slice(0, limit) : list, !kind) : h('p.muted', null, empty),
      limit && list.length > limit ? h('button.mini-btn', { type: 'button', onclick: () => go('solicitudes') }, `Ver las ${list.length}`) : null);
  }
  views.solicitudes = () => {
    const done = NF.db().requests.filter(r => (r.status === 'accepted' || r.status === 'rejected') && (isOwner() || r.approver === me().trainer))
      .sort((a, b) => (b.decidedAt || '').localeCompare(a.decidedAt || '')).slice(0, 8);
    return h('div.view', null,
      head('Solicitudes', '', h('span.muted', null, isOwner() ? 'De todos los clientes' : 'De tus clientes')),
      h('p.muted', null, 'Al aceptar, el cliente lo ve en su área. En un cambio, si rechazas, mantiene su sesión original.'),
      h('div.adm-cols', null,
        requestsCard(0, 'change'),
        requestsCard(0, 'class'),
        h('section.card', null, h('h2.card__title', null, 'Últimas decisiones'),
          done.length ? h('ul.due-list', null, done.map(r => h('li', null,
            h('span', null, h('strong', null, NF.client(r.client).name), h('small', null, r.from ? `Cambio: ${whenShort(r.from)} → ${whenShort(r.to)}` : `Clase: ${whenShort(r.to)}`)),
            r.status === 'accepted' ? status('paid', 'Aceptada') : status('off', 'Rechazada')))) : h('p.muted', null, 'Aún no hay decisiones.'))));
  };

  /* Mi día: inicio para Verónica y Jesús */
  views.hoy = () => {
    const tid = me().trainer;
    const today = NF.today();
    let day = today;
    for (let i = 0; i < 7 && (!NF.isOpen(day) || NF.absencesOn(day, tid).some(b => b.allDay)); i++) day = NF.ymd(NF.addDays(NF.parse(day), 1));
    const mine = b => b.trainer === tid && NF.counts(b);
    const grouped = groupSlots(NF.db().bookings.filter(b => b.date === day && mine(b)));
    const week = weekDays(monday(new Date()));
    const weekN = new Set(NF.db().bookings.filter(b => week.includes(b.date) && mine(b)).map(b => b.date + b.h)).size;
    const next = NF.absences().filter(b => b.trainer === tid && b.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    return h('div.view', null,
      head('Hola,', me().name, h('span.muted', null, NF.cap(NF.dayLabel(today)))),
      h('div.tiles', null,
        tile(day === today ? 'Sesiones hoy' : 'Próximo día con sesiones', String(grouped.length), day === today ? '' : NF.cap(NF.dayLabel(day))),
        tile('Sesiones esta semana', String(weekN), 'Contigo como entrenador'),
        tile('Próximo bloqueo', next.length ? NF.cap(NF.dayLabel(next[0].date)) : '—', next.length ? (next[0].allDay ? 'Todo el día' : `${NF.hourLabel(next[0].from)}–${NF.hourLabel(next[0].to)}`) : 'No tienes bloqueos', '.tile--text')),
      h('div.adm-cols', null,
        h('section.card', null,
          h('h2.card__title', null, day === today ? 'Hoy' : NF.cap(NF.dayLabel(day))),
          grouped.length ? h('ul.agenda-list', null, grouped.map(g => h('li', null,
            h('span.agenda-list__h', null, NF.hourLabel(g.h)),
            h('span', null, h('strong', null, g.label), h('small', null, NF.PLANS[g.kind].name))))) : h('p.muted', null, 'No tienes sesiones reservadas ese día.')),
        requestsCard(3),
        h('section.card', null,
          h('h2.card__title', null, '¿Vas a faltar?'),
          h('p.muted', null, 'Marca los días u horas en que no estarás y tus clientes no podrán reservar contigo en ese hueco.'),
          h('div', null, btn('Bloquear días u horas', { noIcon: true, onclick: () => go('calendario') })))));
  };

  /* Agenda semanal */
  views.agenda = () => {
    const days = weekDays(state.week);
    const end = NF.parse(days[5]);
    const label = `${state.week.getDate()} ${NF.MONTHS[state.week.getMonth()].slice(0, 3)} – ${end.getDate()} ${NF.MONTHS[end.getMonth()].slice(0, 3)}`;
    const nav = h('div.week-nav', null,
      h('button.icon-btn.icon-btn--dark', { type: 'button', 'aria-label': 'Semana anterior', svg: ICON.left, onclick: () => { state.week = NF.addDays(state.week, -7); refresh(); } }),
      h('strong', { 'aria-live': 'polite' }, label),
      h('button.icon-btn.icon-btn--dark', { type: 'button', 'aria-label': 'Semana siguiente', svg: ICON.right, onclick: () => { state.week = NF.addDays(state.week, 7); refresh(); } }),
      h('button.mini-btn', { type: 'button', onclick: () => { state.week = monday(new Date()); refresh(); } }, 'Hoy'));
    const filt = !isOwner() ? null : h('div.chips', { role: 'group', 'aria-label': 'Entrenador' },
      [['all', 'Todos'], ...NF.TRAINERS.map(t => [t.id, t.name])].map(([v, t]) => chip(t, { cls: 'chip--dark', pressed: state.trainer === v, onclick: () => { state.trainer = v; refresh(); } })));

    const table = h('table.week', null);
    table.append(h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('span.sr-only', null, 'Hora')), days.map(d => {
      const c = NF.closure(d);
      const away = NF.absencesOn(d).filter(b => b.allDay && (state.trainer === 'all' || b.trainer === state.trainer)).map(b => T(b.trainer).name);
      return h('th', { scope: 'col', class: (d === NF.today() ? 'is-today' : '') + (c ? ' is-closed' : '') }, h('span', null, NF.DAYS[NF.parse(d).getDay()].slice(0, 3)), h('strong', null, NF.parse(d).getDate()), c ? h('small', null, c.reason) : away.length ? h('small', null, `${away.join(' y ')} no ${away.length > 1 ? 'están' : 'está'}`) : null);
    }))));
    const tb = h('tbody');
    for (let hr = 7; hr <= 21; hr++) {
      const tr = h('tr', null, h('th', { scope: 'row' }, NF.hourLabel(hr)));
      days.forEach(d => {
        const dow = NF.parse(d).getDay();
        // Fila de las 9 = sesiones de 9:00 y 9:30
        const starts = NF.STUDIO[dow] ? [hr, hr + 0.5].filter(x => x >= NF.STUDIO[dow][0] && x <= NF.STUDIO[dow][1]) : [];
        const open = starts.length > 0 && !NF.closure(d);
        const awayHere = open ? NF.TRAINERS.filter(t => (state.trainer === 'all' || t.id === state.trainer) && starts.every(x => NF.isAbsent(t.id, d, x))) : [];
        const allAway = state.trainer !== 'all' && awayHere.length > 0;
        const td = h('td', { class: !open ? 'is-off' : allAway ? 'is-away' : '' });
        if (open) {
          awayHere.forEach(t => td.append(h('span.ev-away', null, `${t.name} · no disponible`)));
          const list = NF.db().bookings.filter(b => b.date === d && Math.floor(b.h) === hr && NF.counts(b) && (state.trainer === 'all' || b.trainer === state.trainer));
          const groups = groupSlots(list);
          // Grupos fijos aún vacíos también se muestran
          NF.db().groups.filter(g => g.dow === dow && Math.floor(g.h) === hr && (state.trainer === 'all' || g.trainer === state.trainer) && !groups.some(x => x.kind === 'grupo' && x.trainer === g.trainer && x.h === g.h))
            .forEach(g => groups.push({ h: g.h, date: d, trainer: g.trainer, kind: 'grupo', items: [], label: 'Grupo (0)' }));
          groups.sort((a, b) => a.h - b.h);
          groups.forEach(g => td.append(h('button.ev.ev--' + g.kind + (T(g.trainer).slug ? '.ev--' + T(g.trainer).slug : ''), { type: 'button', onclick: () => eventModal(g) },
            h('span.ev__who', null, g.kind === 'grupo' ? `Grupo ${g.items.length}/${(NF.db().groups.find(x => x.dow === dow && x.h === g.h && x.trainer === g.trainer) || { cap: '?' }).cap}` : g.items.flatMap(clientNames).map(short).join(' y ')),
            h('span.ev__tr', null, (g.h % 1 ? NF.hourLabel(g.h) + ' · ' : '') + T(g.trainer).name))));
          const canAdd = starts.some(x => freeAt(d, x).length);
          if (isOwner() && canAdd) td.append(h('button.ev-add', { type: 'button', 'aria-label': `Añadir sesión el ${NF.dayLabel(d)} a las ${NF.hourLabel(hr)} o ${NF.hourLabel(hr + 0.5)}`, onclick: () => addModal(d, starts), svg: ICON.plus }));
        }
        tr.append(td);
      });
      tb.append(tr);
    }
    table.append(tb);
    return h('div.view', null,
      head(isOwner() ? 'Agenda' : 'Mi agenda', 'semanal', nav),
      h('div.toolbar', null, filt, h('p.muted.small', null, isOwner() ? 'Toca una sesión para ver detalles o cancelarla. Usa + para reservar en nombre de un cliente.' : 'Tus sesiones de la semana. Toca una para ver quién viene. Para no estar disponible, ve a «Mi calendario».')),
      h('div.week-wrap', { 'data-lenis-prevent': true }, table));
  };
  function eventModal(g) {
    const names = g.items.flatMap(b => b.clients.map(id => NF.client(id)));
    const m = modal({
      title: `${NF.cap(NF.dayLabel(g.date))} · ${NF.hourLabel(g.h)}`,
      body: h('div.stack', null,
        h('p', null, h('strong', null, NF.PLANS[g.kind].name), ` con ${T(g.trainer).name}`),
        names.length ? h('ul.plain', null, names.filter(Boolean).map(c => h('li', null, c.name, ' · ', tel(c)))) : h('p.muted', null, 'Nadie apuntado todavía.'),
        g.items.length && isOwner() ? h('div.stack', null, h('p.muted', null, 'Cancelar libera el hueco y devuelve la sesión al bono del cliente.'),
          h('div.btn-row', null, g.items.map(b => h('button.mini-btn.mini-btn--danger', { type: 'button', onclick: async () => {
            m.close();
            if (await confirm('Cancelar sesión', `Se cancela la sesión de ${clientNames(b).join(' y ')} sin descontarla del bono. Recuerda avisarle.`, 'Cancelar sesión', { danger: true })) run(() => NF.adminCancel(b.id), 'Sesión cancelada.');
          } }, 'Cancelar ' + clientNames(b).map(first).join(' y '))))) : null,
        canMove(g) ? h('div.stack', null, h('p.muted', null, g.kind === 'grupo' ? 'Mover la clase solo este día, con todos sus participantes. El horario fijo del grupo no cambia.' : g.kind === 'pareja' ? 'Mover la sesión de la pareja solo este día. Su horario fijo no cambia.' : 'Mover esta sesión solo este día. El horario fijo no cambia.'),
          h('div.btn-row', null, h('button.mini-btn', { type: 'button', onclick: () => { m.close(); moveModal(g); } }, icon('clock'), g.kind === 'grupo' ? 'Mover esta clase' : 'Mover esta sesión'))) : null)
    });
  }
  const canMove = g => g.items.length > 0 && NF.at(g.date, g.h).getTime() > Date.now() && (isOwner() || g.trainer === me().trainer);
  // Mover una clase concreta (grupo, pareja o individual) a otro día, hora o entrenador
  function moveModal(g) {
    const ids = g.items.flatMap(b => b.ids || [b.id]);
    const who = g.items.flatMap(clientNames);
    const date = h('input', { id: 'mv-d', type: 'date', value: g.date, min: NF.today() });
    const hr = h('select', { id: 'mv-h' });
    const tr = h('select', { id: 'mv-t' }, NF.TRAINERS.filter(t => isOwner() || t.id === me().trainer).map(t => h('option', { value: t.id, selected: t.id === g.trainer }, t.name)));
    const fillHours = () => {
      const r = NF.STUDIO[NF.parse(date.value || g.date).getDay()];
      const keep = +hr.value || g.h;
      hr.replaceChildren(...(r ? NF.halfSteps(r[0], r[1]) : []).map(x => h('option', { value: x, selected: x === keep }, NF.hourLabel(x))));
      if (!r) hr.append(h('option', { value: '' }, 'Cerrado'));
    };
    date.addEventListener('change', fillHours);
    fillHours();
    const m = modal({
      title: g.kind === 'grupo' ? 'Mover clase de grupo' : 'Mover sesión',
      body: h('div.stack', null,
        h('p', null, h('strong', null, `${NF.cap(NF.dayLabel(g.date))} · ${NF.hourLabel(g.h)}`), ` · ${T(g.trainer).name}`, h('br'), h('small.muted', null, who.join(', '))),
        h('div.adm-form.adm-form--grid', null,
          h('div.span2', null, h('label', { for: 'mv-d' }, 'Nuevo día'), date),
          h('div', null, h('label', { for: 'mv-h' }, 'Hora'), hr),
          h('div', null, h('label', { for: 'mv-t' }, 'Entrenador'), tr)),
        h('p.muted.small', null, 'Se mueve para todos los participantes. No cuenta como sesión nueva: no cambia el bono ni el pago. Recuerda avisarles.')),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn('Mover', { noIcon: true, onclick: () => {
        if (!date.value || !hr.value) { toast('Elige un día con el estudio abierto.', 'warn'); return; }
        if (date.value === g.date && +hr.value === g.h && tr.value === g.trainer) { m.close(); return; }
        m.close();
        run(() => NF.moveSession(ids, date.value, +hr.value, tr.value), `Movida al ${NF.dayLabel(date.value)} a las ${NF.hourLabel(+hr.value)}.`);
      } })]
    });
  }
  // Entrenadores libres para empezar una sesión a esa hora (en su turno, sin ausencia ni choques)
  function freeAt(date, x) {
    const dow = NF.parse(date).getDay();
    return NF.TRAINERS.filter(t => (state.trainer === 'all' || t.id === state.trainer) && NF.SHIFTS[t.id][dow]
      && x >= NF.SHIFTS[t.id][dow][0] && x <= NF.SHIFTS[t.id][dow][1] && !NF.trainerBusy(t.id, date, x) && !NF.isAbsent(t.id, date, x));
  }
  // Reservar a mano: se elige la hora (en punto o y media), el cliente y el entrenador
  function addModal(date, starts) {
    const dow = NF.parse(date).getDay();
    const times = starts.filter(x => freeAt(date, x).length || NF.db().groups.some(g => g.dow === dow && g.h === x));
    const f = { h: times[0] };
    const tm = h('select', { id: 'add-h' }, times.map(x => h('option', { value: x }, NF.hourLabel(x))));
    const sel = h('select', { id: 'add-c' });
    const tsel = h('select', { id: 'add-t' });
    const who = h('label', { for: 'add-c' });
    const trainerWrap = h('div', null, h('label', { for: 'add-t' }, 'Entrenador'), tsel);
    const groupAt = x => NF.db().groups.find(g => g.dow === dow && g.h === x);
    const fill = () => {
      const grp = groupAt(f.h);
      const opts = NF.db().clients.filter(c => c.active && (grp ? c.plan === 'grupo' : c.plan !== 'grupo')).sort((a, b) => a.name.localeCompare(b.name));
      sel.replaceChildren(...opts.map(c => h('option', { value: c.id }, c.name)));
      tsel.replaceChildren(...freeAt(date, f.h).map(t => h('option', { value: t.id }, t.name)));
      who.textContent = grp ? 'Cliente (grupo)' : 'Cliente';
      trainerWrap.hidden = !!grp;
    };
    tm.addEventListener('change', () => { f.h = +tm.value; fill(); });
    fill();
    const m = modal({
      title: `Reservar · ${NF.dayLabel(date)}`,
      body: h('div.adm-form', null, h('label', { for: 'add-h' }, 'Hora'), tm, who, sel, trainerWrap,
        h('p.muted.small', null, 'La sesión se suma al pago del mes del cliente (precio por clase). Para parejas se reserva para los dos.')),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn('Reservar', { noIcon: true, onclick: async () => {
        const grp = groupAt(f.h);
        if (!sel.value) { toast(grp ? 'No hay clientes de grupo activos.' : 'No hay clientes activos.', 'warn'); return; }
        if (!grp && !tsel.value) { toast('No hay ningún entrenador libre a esa hora.', 'warn'); return; }
        const c = NF.client(sel.value);
        const u = NF.usage(c.id, date.slice(0, 7));
        const trainerId = grp ? grp.trainer : tsel.value;
        m.close();
        if (u.left <= 0 && !(await confirm('Clase extra', `${first(c.name)} ya ha usado ${u.total ? `sus ${u.total} clases del bono` : 'su bono (no tiene)'} este mes. Esta clase se suma a su pago: +${NF.money(c.price)}.`, 'Reservar clase extra'))) return;
        run(() => NF.adminBook(c.id, date, f.h, trainerId), 'Sesión reservada.');
      } })]
    });
  }

  /* Clientes */
  views.clientes = () => {
    const q = state.q.toLowerCase();
    const list = NF.db().clients
      .filter(c => (state.plan === 'all' || c.plan === state.plan) && (!q || (c.name + c.email + c.phone).toLowerCase().includes(q)))
      .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));
    const search = h('input.search', { type: 'search', placeholder: 'Buscar por nombre, email o teléfono', 'aria-label': 'Buscar cliente', value: state.q });
    search.addEventListener('input', () => { state.q = search.value; const pos = search.selectionStart; refresh(); const s = main.querySelector('.search'); s.focus(); s.setSelectionRange(pos, pos); });
    const chips = h('div.chips', { role: 'group', 'aria-label': 'Plan' }, [['all', 'Todos'], ...Object.values(NF.PLANS).map(p => [p.id, p.name])].map(([v, t]) =>
      chip(t, { cls: 'chip--dark', pressed: state.plan === v, onclick: () => { state.plan = v; refresh(); } })));
    const rows = list.map(c => {
      const u = NF.usage(c.id, cur);
      return h('tr', { class: c.active ? '' : 'is-muted' },
        h('th', { scope: 'row' }, h('button.row-link', { type: 'button', onclick: () => clientModal(c) }, c.name), c.access ? null : h('small', null, ' · sin acceso'), c.active ? null : h('small', null, ' · de baja')),
        h('td', null, NF.PLANS[c.plan].short, h('small.cell-note', null, `${NF.money(c.price)}/clase · ${c.sessions ? c.sessions + ' al mes' : 'sin bono'}`)),
        h('td', null, c.plan === 'grupo' ? '—' : T(c.trainer).name),
        h('td', null, c.active ? h('button.status-btn', { type: 'button', title: 'Cambiar el pago de este mes', onclick: () => editMonth(c.id, cur, u.paid ? {} : { status: 'paid' }) }, payStatus(u.payment)) : '—'),
        h('td.num', null, c.active ? (u.extra ? `${u.used}/${u.total} (+${u.extra})` : `${u.used}/${u.total}`) : '—'),
        h('td', null, NF.METHODS[c.method]),
        h('td', null, tel(c)));
    });
    return h('div.view', null,
      head('Clientes', `(${NF.db().clients.filter(c => c.active).length} activos)`, btn('Nuevo cliente', { icon: 'plus', onclick: () => clientModal(null) })),
      h('div.toolbar', null, search, chips),
      h('div.table-wrap', null, h('table.tbl.tbl--dark', null,
        h('thead', null, h('tr', null, ['Nombre', 'Plan', 'Entrenador', `Pago ${NF.monthName(cur)}`, 'Sesiones', 'Suele pagar', 'Teléfono'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: '7' }, 'Ningún cliente coincide con la búsqueda.'))))));
  };
  /* Horario fijo semanal del cliente: días, horas y entrenador (o grupos) */
  function scheduleEditor(initial, getPlan, getTrainer) {
    let rows = (initial || []).map(x => Object.assign({}, x));
    const el = h('div.sched-edit');
    const hoursFor = dow => { const r = NF.STUDIO[dow] || [7, 21]; return NF.halfSteps(r[0], r[1]); };
    function render() {
      const plan = getPlan();
      el.replaceChildren(h('p.field-label', null, 'Horario fijo semanal'));
      if (plan === 'grupo') {
        rows = rows.filter(r => r.group);
        if (!NF.db().groups.length) { el.append(h('p.muted.small', null, 'Aún no hay clases en grupo. Créala en «Grupos y parejas» y añade a este cliente desde «Ver participantes».')); return; }
        el.append(h('p.muted.small', null, 'Marca sus clases en grupo. También puedes apuntarlo desde «Grupos y parejas» → «Ver participantes».'));
        el.append(h('div.sched-groups', null, NF.db().groups.slice().sort((a, b) => ((a.dow + 6) % 7) - ((b.dow + 6) % 7) || a.h - b.h).map(g => {
          const n = NF.db().clients.filter(x => x.active && (x.schedule || []).some(s => s.group === g.id)).length;
          const id = 'sg-' + g.id;
          return h('label.check', { for: id }, h('input', { type: 'checkbox', id, checked: rows.some(r => r.group === g.id), onchange: e => {
            rows = e.target.checked ? rows.concat({ dow: g.dow, h: g.h, trainer: g.trainer, group: g.id }) : rows.filter(r => r.group !== g.id);
          } }), ` ${NF.cap(NF.DAYS[g.dow])} ${NF.hourLabel(g.h)} · ${T(g.trainer).name} · ${n}/${g.cap}`);
        })));
        return;
      }
      rows = rows.filter(r => !r.group);
      rows.forEach((r, i) => el.append(h('div.sched-row', null,
        h('select', { 'aria-label': 'Día', onchange: e => { r.dow = +e.target.value; render(); } }, [1, 2, 3, 4, 5, 6].map(d => h('option', { value: d, selected: r.dow === d }, NF.cap(NF.DAYS[d])))),
        h('select', { 'aria-label': 'Hora', onchange: e => { r.h = +e.target.value; } }, hoursFor(r.dow).map(x => h('option', { value: x, selected: r.h === x }, NF.hourLabel(x)))),
        h('select', { 'aria-label': 'Entrenador', onchange: e => { r.trainer = e.target.value; } }, NF.TRAINERS.map(t => h('option', { value: t.id, selected: r.trainer === t.id }, t.name))),
        h('button.mini-btn.mini-btn--danger', { type: 'button', onclick: () => { rows.splice(i, 1); render(); } }, 'Quitar'))));
      el.append(h('button.mini-btn', { type: 'button', onclick: () => { rows.push({ dow: 1, h: 9, trainer: getTrainer() }); render(); } }, icon('plus'), 'Añadir día'));
    }
    render();
    return { el, render, value: () => rows.map(r => Object.assign({}, r)) };
  }

  // Borrar un cliente: se explica qué desaparece con él y se pide confirmación
  async function deleteFlow(c) {
    const sessions = NF.bookingsOf(c.id).length;
    const paid = NF.db().payments.filter(p => p.client === c.id && p.status === 'paid');
    const lines = [`Se borra a ${c.name} del sistema para siempre, con su horario fijo, ${sessions} ${sessions === 1 ? 'sesión' : 'sesiones'} y su cuenta de acceso.`];
    if (paid.length) lines.push(`Tiene ${paid.length} ${paid.length === 1 ? 'pago cobrado' : 'pagos cobrados'} (${NF.money(paid.reduce((t, p) => t + p.amount, 0))}) que se borrarán con sus justificantes. Si solo se va del estudio, es mejor desmarcar «Cliente activo» en su ficha: así se conserva su historial.`);
    else lines.push('Si solo se va del estudio, es mejor desmarcar «Cliente activo» en su ficha para conservar su historial.');
    lines.push('No se puede deshacer.');
    if (!(await confirm('Borrar cliente', lines.join(' '), 'Borrar cliente', { danger: true, cancelText: 'Mantener' }))) return;
    run(() => NF.deleteClient(c.id), `${c.name} ha sido borrado.`);
  }

  function clientModal(c, preset = {}) {
    const isNew = !c;
    const defPlan = preset.plan || 'personal';
    c = c || { name: '', email: '', phone: '', plan: defPlan, price: (NF.PLANS[defPlan] || {}).perClass || 0, sessions: 8, access: true,
      trainer: (NF.TRAINERS[0] || {}).id, partner: null, method: 'transfer', active: true, notes: '', injuries: '', goals: '' };
    const f = h('form.adm-form.adm-form--grid', { novalidate: true });
    const st = { plan: c.plan, access: c.access !== false, sessions: c.sessions || 8 };
    const inp = (name, label, attrs = {}) => [h('label', { for: 'cf-' + name }, label), h('input', Object.assign({ id: 'cf-' + name, name, value: c[name] || '' }, attrs))];
    const sel = (name, label, options) => [h('label', { for: 'cf-' + name }, label), h('select', { id: 'cf-' + name, name }, options.map(([v, t]) => h('option', { value: v, selected: c[name] === v }, t)))];
    const area = (name, label, ph) => h('div.span2', null, h('label', { for: 'cf-' + name }, label), h('textarea', { id: 'cf-' + name, name, rows: '2', placeholder: ph }, c[name] || ''));
    const radio = (name, value, label, checked, onchange) => [
      h('input', { type: 'radio', name, id: `${name}-${value}`, value, checked, onchange }),
      h('label', { for: `${name}-${value}` }, label)];

    // Tipo de cliente: con área de cliente (entra con su email) o solo en el panel (sin email)
    const accessHelp = h('p.muted.small');
    const accessBox = h('div.span2', null, h('p.field-label', { id: 'cf-acc-l' }, 'Tipo de cliente'),
      h('div.choices.choices--dark', { role: 'radiogroup', 'aria-labelledby': 'cf-acc-l' },
        radio('cf-acc', 'yes', 'Con área de cliente', st.access, () => { st.access = true; syncAccess(); }),
        radio('cf-acc', 'no', 'Solo en el panel (sin email)', !st.access, () => { st.access = false; syncAccess(); })),
      accessHelp);
    const emailWrap = h('div', null, inp('email', 'Email (para entrar)', { type: 'email' }));

    // Plan y precio por clase: se elige uno de los tres y su precio se puede cambiar para este cliente
    const prices = {};
    const planCards = Object.values(NF.PLANS).map(p => {
      const price = h('input', { type: 'number', min: '0', step: '0.5', inputmode: 'decimal', 'aria-label': `Precio por clase · ${p.name}`,
        value: p.id === c.plan ? c.price : p.perClass, oninput: () => { pick(p.id); updateTotal(); } });
      prices[p.id] = price;
      const id = 'cf-plan-' + p.id;
      return h('div.plan-pick', { 'data-plan': p.id },
        h('input', { type: 'radio', name: 'cf-plan', id, value: p.id, checked: p.id === c.plan, onchange: () => pick(p.id) }),
        h('label', { for: id }, h('strong', null, p.name), h('small', null, `Precio normal ${NF.money(p.perClass)}`)),
        h('span.plan-pick__price', null, price, h('span', null, '€ / clase')));
    });
    function pick(id) {
      if (st.plan === id) return;
      st.plan = id;
      f.querySelector('#cf-plan-' + id).checked = true;
      sched.render(); syncPartner(); updateTotal();
    }
    const planBox = h('div.span2', null, h('p.field-label', null, 'Plan y precio por clase'), h('div.plan-picks', null, planCards),
      h('p.muted.small', null, 'El precio de cada plan se puede cambiar para este cliente (por ejemplo, si le cobras menos).'));

    // Clases al mes (su bono)
    const BONOS = [0, 4, 8, 12, 16];
    const other = h('input', { type: 'number', min: '1', max: '40', step: '1', inputmode: 'numeric', 'aria-label': 'Otro número de clases al mes',
      value: BONOS.includes(st.sessions) ? '' : st.sessions, placeholder: 'Otro', oninput: () => {
        const n = Math.round(+other.value);
        if (n >= 1 && n <= 40) { st.sessions = n; f.querySelectorAll('[name="cf-ses"]').forEach(r => { r.checked = false; }); updateTotal(); }
      } });
    const total = h('p.plan-total');
    const sesBox = h('div.span2', null, h('p.field-label', { id: 'cf-ses-l' }, 'Clases al mes'),
      h('div.ses-row', null,
        h('div.choices.choices--dark', { role: 'radiogroup', 'aria-labelledby': 'cf-ses-l' },
          BONOS.map(n => radio('cf-ses', n, n ? String(n) : 'Sin bono', st.sessions === n, () => { st.sessions = n; other.value = ''; updateTotal(); }))),
        other),
      total);
    const priceOf = () => Math.round(Number(prices[st.plan].value) * 100) / 100;
    function updateTotal() {
      const p = priceOf();
      total.textContent = !(Number.isFinite(p) && p >= 0) ? 'Escribe un precio válido.'
        : st.sessions ? `Bono al mes: ${NF.money(Math.round(p * st.sessions * 100) / 100)} (${st.sessions} clases × ${NF.money(p)}). Si coge más clases, cada una se suma a ${NF.money(p)}.`
        : `Sin bono: paga ${NF.money(p)} por cada clase que coja en el mes.`;
    }

    f.append(...[
      accessBox,
      h('div', null, inp('name', 'Nombre y apellidos', { required: true })),
      emailWrap,
      h('div', null, inp('phone', 'Teléfono (opcional)', { type: 'tel' })),
      h('div', null, sel('trainer', 'Entrenador', NF.TRAINERS.map(t => [t.id, t.name]))),
      h('div', null, sel('method', 'Suele pagar con', Object.entries(NF.METHODS))),
      partnerField(),
      planBox,
      sesBox,
      area('notes', 'Notas', 'Cualquier cosa que el equipo deba saber'),
      area('injuries', 'Lesiones', 'Ej.: rodilla derecha operada en 2023'),
      area('goals', 'Objetivos', 'Ej.: ganar fuerza, bajar de peso, preparar una carrera…'),
      isNew ? null : h('label.check.span2', null, h('input', { type: 'checkbox', name: 'active', checked: c.active }), ' Cliente activo')].filter(Boolean));
    const sched = scheduleEditor(c.schedule, () => st.plan, () => f.trainer.value);
    f.append(h('div.span2', null, sched.el));
    const syncPartner = () => { f.querySelector('[data-partner]').hidden = st.plan !== 'pareja'; };
    function syncAccess() {
      emailWrap.hidden = !st.access;
      f.email.required = st.access;
      accessHelp.textContent = st.access
        ? 'Entra en su área con su email: ve sus sesiones, pide cambios y avisa de sus pagos.'
        : 'Para quien no va a usar la web (por ejemplo, personas mayores). No necesita email: lo gestionas tú desde el panel y su horario fijo bloquea esas horas en la agenda.';
    }
    syncPartner(); syncAccess(); updateTotal();
    // Pareja: otro cliente del bono En pareja que aún no tenga pareja (el horario fijo se comparte)
    function partnerField() {
      const opts = NF.db().clients.filter(x => x.active && x.plan === 'pareja' && x.id !== c.id && (!x.partner || x.partner === c.id))
        .sort((a, b) => a.name.localeCompare(b.name));
      return h('div', { 'data-partner': true }, h('label', { for: 'cf-partner' }, 'Entrena en pareja con'),
        h('select', { id: 'cf-partner', name: 'partner' }, h('option', { value: '' }, 'Nadie todavía'),
          opts.map(x => h('option', { value: x.id, selected: c.partner === x.id }, x.name))));
    }
    let history = null;
    if (!isNew) {
      const pays = NF.db().payments.filter(p => p.client === c.id).sort((a, b) => b.month.localeCompare(a.month)).slice(0, 6);
      const next = NF.bookingsOf(c.id).filter(b => b.status === 'ok' && b.date >= NF.today()).slice(0, 6);
      history = h('div.client-hist', null,
        h('div', null, h('h3', null, 'Pagos'),
          h('ul.pay-rows', null, pays.map(p => h('li', null,
            h('span', null, NF.cap(NF.monthLabel(p.month)), h('small', null, `${NF.money(p.amount)}${p.status === 'paid' ? ' · ' + NF.METHODS[p.method] : ''}${p.note ? ' · ' + p.note : ''}`)),
            payStatus(p),
            h('button.mini-btn', { type: 'button', onclick: () => { m.close(); editPayment(p); } }, 'Editar')))),
          NF.payment(c.id, NF.addMonths(cur, 1)) ? null : h('button.mini-btn', { type: 'button', onclick: () => { m.close(); editMonth(c.id, NF.addMonths(cur, 1), { status: 'paid' }); } }, icon('plus'), `Registrar pago de ${NF.monthName(NF.addMonths(cur, 1))}`)),
        h('div', null, h('h3', null, 'Próximas sesiones'), next.length ? h('ul.plain', null, next.map(b => h('li', null, `${NF.dayLabel(b.date)} · ${NF.hourLabel(b.h)}`))) : h('p.muted', null, 'Ninguna.')));
    }
    const m = modal({
      title: isNew ? 'Nuevo cliente' : c.name, wide: true,
      body: h('div.stack', null, isNew ? h('p.muted', null, 'Después de la valoración inicial, da de alta al cliente con su plan, su precio, sus clases al mes y su horario fijo.') : null, f, history,
        isNew || !isOwner() ? null : h('div.client-danger', null, h('button.link-btn.link-btn--danger', { type: 'button', onclick: () => { m.close(); deleteFlow(c); } }, 'Borrar cliente'))),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn(isNew ? 'Crear cliente' : 'Guardar', { noIcon: true, onclick: () => f.requestSubmit() })]
    });
    let saving = false;
    f.addEventListener('submit', async e => {
      e.preventDefault();
      if (saving) return;
      const bad = [...f.querySelectorAll('[required]')].filter(i => !i.value.trim() || !i.checkValidity());
      f.querySelectorAll('input').forEach(i => i.classList.toggle('is-error', bad.includes(i)));
      if (bad.length) { bad[0].focus(); return; }
      const email = st.access ? f.email.value.trim().toLowerCase() : '';
      if (email && NF.db().clients.some(x => (x.email || '').toLowerCase() === email && x.id !== c.id)) { f.email.classList.add('is-error'); toast('Ya hay un cliente con ese email.', 'warn'); return; }
      const price = priceOf();
      if (!Number.isFinite(price) || price < 0 || prices[st.plan].value === '') { prices[st.plan].classList.add('is-error'); prices[st.plan].focus(); toast('Escribe el precio por clase.', 'warn'); return; }
      const data = { name: f.name.value.trim(), email, phone: f.phone.value.trim(), plan: st.plan, trainer: f.trainer.value, method: f.method.value,
        notes: f.notes.value.trim(), injuries: f.injuries.value.trim(), goals: f.goals.value.trim(),
        price, sessions: st.sessions, access: st.access,
        partner: st.plan === 'pareja' ? (f.partner.value || null) : null };
      if (!isNew) { data.id = c.id; data.active = f.active.checked; }
      // El hueco de un horario fijo no puede estar ya ocupado por otro cliente
      const newSched = sched.value();
      const ids = c.partner ? [c.id, c.partner] : [c.id];
      const clash = newSched.filter(x => !x.group).map(x => NF.db().clients.find(o => o.active && !ids.includes(o.id) && (o.schedule || []).some(y => !y.group && y.trainer === x.trainer && y.dow === x.dow && NF.overlaps(y.h, x.h)))).find(Boolean);
      if (clash) { toast(`Ese hueco choca con el horario de ${clash.name}.`, 'warn'); return; }
      saving = true;
      const saved = await run(() => NF.saveClient(data));
      if (!saved) { saving = false; return; }
      const schedChanged = JSON.stringify(newSched) !== JSON.stringify(c.schedule || []) || (data.partner || null) !== (c.partner || null);
      if (schedChanged && (newSched.length || (c.schedule || []).length)) {
        const ok = await run(() => NF.setSchedule(saved.id, newSched));
        if (!ok) { saving = false; return; }
      }
      m.close();
      toast(isNew ? `Cliente creado: ${data.name}.` : 'Cambios guardados.', 'ok');
    });
  }

  /* Pagos */
  views.pagos = () => {
    const m = state.payMonth;
    const pays = NF.db().payments.filter(p => p.month === m).sort((a, b) => (a.status === b.status ? NF.client(a.client).name.localeCompare(NF.client(b.client).name) : a.status === 'pending' ? -1 : 1));
    const paid = pays.filter(p => p.status === 'paid');
    const pending = pays.filter(p => p.status === 'pending');
    const byMethod = Object.keys(NF.METHODS).map(k => [k, sum(paid.filter(p => p.method === k))]).filter(x => x[1]);
    const nav = h('div.week-nav', null,
      h('button.icon-btn.icon-btn--dark', { type: 'button', 'aria-label': 'Mes anterior', svg: ICON.left, onclick: () => { state.payMonth = NF.addMonths(m, -1); refresh(); } }),
      h('strong', { 'aria-live': 'polite' }, NF.monthLabel(m)),
      h('button.icon-btn.icon-btn--dark', { type: 'button', 'aria-label': 'Mes siguiente', svg: ICON.right, onclick: () => { state.payMonth = NF.addMonths(m, 1); refresh(); } }));
    const rows = pays.map(p => {
      const c = NF.client(p.client);
      return h('tr', null,
        h('th', { scope: 'row' }, c.name),
        h('td', null, NF.PLANS[c.plan].short),
        h('td.num', null, NF.money(p.amount)),
        h('td', null, payStatus(p)),
        h('td', null, p.status === 'paid' ? `${NF.METHODS[p.method]} · ${NF.parse(p.paidAt).toLocaleDateString('es-ES')}` : '—', p.note ? h('small.cell-note', null, p.note) : null),
        h('td.actions', null, p.status === 'paid' ? editBtn(p) : [remindBtn(p), paidBtn(p), editBtn(p)]));
    });
    const csv = () => {
      const lines = [['Cliente', 'Plan', 'Mes', 'Importe', 'Estado', 'Forma de pago', 'Fecha de pago']].concat(pays.map(p => {
        const c = NF.client(p.client);
        return [c.name, NF.PLANS[c.plan].name, p.month, p.amount, p.status === 'paid' ? 'Pagado' : 'Pendiente', NF.METHODS[p.method], p.paidAt || ''];
      }));
      const blob = new Blob(['﻿' + lines.map(l => l.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `nordfit-pagos-${m}.csv` });
      document.body.append(a); a.click(); a.remove();
    };
    const missing = NF.db().clients.filter(c => c.active && c.since.slice(0, 7) <= m && !NF.payment(c.id, m)).length;
    return h('div.view', null,
      head('Pagos', 'del mes', nav),
      h('div.tiles', null,
        tile('Cobrado', NF.money(sum(paid)), `${paid.length} pagos`),
        tile('Pendiente', NF.money(sum(pending)), `${pending.length} clientes`, pending.length ? '.tile--warn' : ''),
        tile('Por forma de pago', byMethod.length ? byMethod.map(([k, v]) => `${NF.METHODS[k]} ${NF.money(v)}`).join(' · ') : '—', 'Bizum y transferencia se confirman en Pagos', '.tile--text')),
      h('div.toolbar', null,
        missing ? h('button.mini-btn', { type: 'button', onclick: () => run(() => NF.ensureMonth(m), n => `${n} cargos creados para ${NF.monthName(m)}.`) }, icon('plus'), `Crear cargos del mes (${missing})`) : null,
        h('button.mini-btn', { type: 'button', onclick: csv, disabled: !pays.length }, 'Exportar CSV para la gestoría'),
        h('p.muted.small', null, '«Recordar por mail» envía al cliente un email con el importe y los datos de pago.')),
      pays.length ? h('div.table-wrap', null, h('table.tbl.tbl--dark', null,
        h('thead', null, h('tr', null, ['Cliente', 'Plan', 'Importe', 'Estado', 'Pagado con', ''].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, rows))) : h('p.muted', null, 'Este mes aún no tiene cargos.'));
  };

  /* Calendario: bloqueos por días u horas.
     Cada entrenador bloquea lo suyo; Sergio, además, puede bloquear a
     cualquiera o cerrar el estudio entero (festivos). */
  const visibleAbsences = list => list.filter(b => isOwner() || b.trainer === me().trainer);
  const absLabel = b => `${T(b.trainer).name}${b.allDay ? '' : ` ${NF.hourLabel(b.from)}–${NF.hourLabel(b.to)}`}`;
  views.calendario = () => {
    const m = state.calMonth;
    const firstD = NF.parse(m);
    const grid = h('div.cal-grid.cal-grid--admin');
    ['L', 'M', 'X', 'J', 'V', 'S', 'D'].forEach(d => grid.append(h('div.cal-dow', null, d)));
    for (let i = 0; i < (firstD.getDay() + 6) % 7; i++) grid.append(h('div.cal-pad'));
    for (let d = new Date(firstD); d.getMonth() === firstD.getMonth(); d = NF.addDays(d, 1)) {
      const date = NF.ymd(d);
      const c = NF.closure(date);
      const open = !!NF.STUDIO[d.getDay()];
      const abs = visibleAbsences(NF.absencesOn(date));
      const info = c ? c.reason : !open ? 'Cerrado' : abs.length ? abs.map(absLabel).join(' · ') : '';
      grid.append(h('button.cal-day' + (c ? '.is-closed' : '') + (!open ? '.is-past' : '') + (abs.length && !c ? '.has-away' : '') + (date === NF.today() ? '.is-today' : ''), {
        type: 'button', disabled: !open || (!isOwner() && !!c), 'aria-label': `${NF.dayLabel(date)}. ${info || 'Sin bloqueos'}`,
        onclick: () => dayModal(date)
      }, h('span.cal-day__n', null, d.getDate()), h('span.cal-day__info', null, info)));
    }
    const nav = h('div.week-nav', null,
      h('button.icon-btn.icon-btn--dark', { type: 'button', 'aria-label': 'Mes anterior', svg: ICON.left, onclick: () => { state.calMonth = NF.addMonths(m, -1); refresh(); } }),
      h('strong', { 'aria-live': 'polite' }, NF.monthLabel(m)),
      h('button.icon-btn.icon-btn--dark', { type: 'button', 'aria-label': 'Mes siguiente', svg: ICON.right, onclick: () => { state.calMonth = NF.addMonths(m, 1); refresh(); } }));

    // Próximos bloqueos (cierres del estudio + ausencias)
    const today = NF.today();
    const upcoming = [
      ...NF.db().closures.filter(c => c.date >= today).map(c => ({ date: c.date, text: `Estudio cerrado · ${c.reason}`, remove: isOwner() ? () => run(() => NF.toggleClosure(c.date), 'Día abierto.') : null })),
      ...visibleAbsences(NF.absences()).filter(b => b.date >= today).map(b => ({ date: b.date, text: `${absLabel(b)}${b.allDay ? ' · todo el día' : ''}${b.reason ? ' · ' + b.reason : ''}`, remove: () => run(() => NF.removeAbsence(b.id), 'Bloqueo quitado.') }))
    ].sort((x, y) => x.date.localeCompare(y.date)).slice(0, 12);
    const list = h('section.card', null,
      h('h2.card__title', null, isOwner() ? 'Próximos bloqueos' : 'Tus próximos bloqueos'),
      upcoming.length ? h('ul.group-list', null, upcoming.map(u => h('li', null,
        h('span', null, h('strong', null, NF.cap(NF.dayLabel(u.date))), h('small', null, u.text)),
        u.remove ? h('button.mini-btn.mini-btn--danger', { type: 'button', onclick: u.remove }, 'Quitar') : null)))
        : h('p.muted', null, 'No hay bloqueos próximos.'));

    const left = h('section.card', null,
      h('h2.card__title', null, isOwner() ? 'Bloquear días u horas' : 'Cuándo no estás'),
      h('p.muted.small', null, isOwner()
        ? 'Toca un día para bloquear a una persona (todo el día o unas horas) o cerrar el estudio entero, por ejemplo un festivo. Los clientes no podrán reservar en ese hueco.'
        : 'Toca un día para marcar que no vas a estar, todo el día o solo unas horas. Tus clientes no podrán reservar contigo en ese hueco.'),
      grid);
    if (!isOwner()) return h('div.view', null, head('Mi', 'calendario', nav), h('div.adm-cols', null, left, list));

    const shifts = NF.TRAINERS.map(t => h('li', null, h('strong', null, t.name + ': '), [1, 2, 3, 4, 5, 6].filter(d => NF.SHIFTS[t.id][d]).map(d => `${NF.DAYS[d].slice(0, 3)} ${NF.hourLabel(NF.SHIFTS[t.id][d][0])}–${NF.hourLabel(NF.SHIFTS[t.id][d][1] + NF.SESSION_HOURS)}`).join(' · ')));
    return h('div.view', null,
      head('Calendario', 'y horarios', nav),
      h('div.adm-cols', null,
        left,
        h('div.stack', null,
          list,
          h('section.card', null, h('h2.card__title', null, 'Grupos y parejas'), h('p.muted.small', null, 'Las clases en grupo y las parejas se gestionan en su propia sección.'), h('button.mini-btn', { type: 'button', onclick: () => go('clases') }, 'Ir a Grupos y parejas')),
          h('section.card', null, h('h2.card__title', null, 'Turnos de entrenadores'), h('ul.plain', null, shifts), h('p.muted.small', null, 'Para cambiar los turnos, avísanos.')))));
  };

  // Ventana de un día: bloqueos que ya tiene y formulario para añadir uno nuevo
  function dayModal(date) {
    const dow = NF.parse(date).getDay();
    const [openH, lastH] = NF.STUDIO[dow];
    const c = NF.closure(date);
    const abs = visibleAbsences(NF.absencesOn(date));
    const f = { who: me().trainer, allDay: true, from: openH, to: openH + 2 };
    const radio = (name, value, label, checked, onchange) => [
      h('input', { type: 'radio', name, id: `${name}-${value}`, value, checked, onchange }),
      h('label', { for: `${name}-${value}` }, label)];

    const existing = (c || abs.length) ? h('div.stack.stack--tight', null,
      h('p.field-label', null, 'Ya bloqueado este día'),
      h('ul.group-list', null,
        c ? h('li', null, h('span', null, h('strong', null, 'Estudio cerrado'), h('small', null, c.reason)),
          isOwner() ? h('button.mini-btn', { type: 'button', onclick: () => { m.close(); run(() => NF.toggleClosure(date), 'Día abierto.'); } }, 'Abrir día') : null) : null,
        abs.map(b => h('li', null, h('span', null, h('strong', null, absLabel(b)), h('small', null, (b.allDay ? 'Todo el día' : 'Unas horas') + (b.reason ? ' · ' + b.reason : ''))),
          h('button.mini-btn.mini-btn--danger', { type: 'button', onclick: () => { m.close(); run(() => NF.removeAbsence(b.id), 'Bloqueo quitado.'); } }, 'Quitar'))))) : null;

    const hours = h('div.adm-form.adm-form--grid', null,
      h('div', null, h('label', { for: 'bl-from' }, 'Desde'), h('select', { id: 'bl-from', onchange: e => { f.from = +e.target.value; } }, NF.halfSteps(openH, lastH).map(x => h('option', { value: x, selected: x === f.from }, NF.hourLabel(x))))),
      h('div', null, h('label', { for: 'bl-to' }, 'Hasta'), h('select', { id: 'bl-to', onchange: e => { f.to = +e.target.value; } }, NF.halfSteps(openH + 0.5, lastH + NF.SESSION_HOURS).map(x => h('option', { value: x, selected: x === f.to }, NF.hourLabel(x))))));
    hours.hidden = true;
    const scope = h('div.choices.choices--dark', { role: 'radiogroup', 'aria-labelledby': 'bl-len' },
      radio('bl-len', 'day', 'Todo el día', true, () => { f.allDay = true; hours.hidden = true; }),
      radio('bl-len', 'hours', 'Solo unas horas', false, () => { f.allDay = false; hours.hidden = false; }));
    const scopeWrap = h('div.stack.stack--tight', null, h('p.field-label', { id: 'bl-len' }, '¿Cuánto tiempo?'), scope, hours);
    const who = isOwner() ? h('div.stack.stack--tight', null, h('p.field-label', { id: 'bl-who' }, '¿Quién no va a estar?'),
      h('div.choices.choices--dark', { role: 'radiogroup', 'aria-labelledby': 'bl-who' },
        NF.TRAINERS.map(t => radio('bl-who', t.id, t.name, t.id === f.who, () => { f.who = t.id; scopeWrap.hidden = false; })),
        c ? null : radio('bl-who', 'all', 'Nadie: estudio cerrado', false, () => { f.who = 'all'; scopeWrap.hidden = true; }))) : null;
    const reason = h('input', { id: 'bl-r', maxlength: '40', placeholder: 'Vacaciones, médico, festivo…' });

    const m = modal({
      title: NF.cap(NF.dayLabel(date)),
      body: h('div.stack', null, existing,
        c && !isOwner() ? h('p.muted', null, 'El estudio está cerrado este día.') : [
          h('p.field-label', null, existing ? 'Añadir otro bloqueo' : 'Nuevo bloqueo'),
          who, scopeWrap,
          h('div.adm-form', null, h('label', { for: 'bl-r' }, 'Motivo (opcional, solo lo ve el equipo)'), reason)]),
      actions: c && !isOwner() ? [] : [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn('Bloquear', { noIcon: true, onclick: async () => {
        if (f.who !== 'all' && !f.allDay && f.to <= f.from) { toast('La hora de fin tiene que ser posterior a la de inicio.', 'warn'); return; }
        const block = { trainer: f.who, date, allDay: f.allDay, from: f.from, to: f.to, reason: reason.value.trim() };
        const affected = f.who === 'all' ? NF.affectedBy(date) : NF.affectedByAbsence(block);
        m.close();
        if (affected.length) {
          const names = [...new Set(affected.flatMap(clientNames))].join(', ');
          const ok = await confirm('Hay sesiones reservadas', `En ese hueco hay ${affected.length} ${affected.length > 1 ? 'sesiones reservadas' : 'sesión reservada'} (${names}). Si bloqueas, se cancelan sin descontarse del bono y el cliente puede recuperarlas dentro del mes. Recuerda avisarles.`, 'Bloquear y cancelar', { danger: true });
          if (!ok) return;
        }
        run(() => (f.who === 'all' ? NF.toggleClosure(date, block.reason || 'Cerrado') : NF.addAbsence(block)),
          affected.length ? 'Bloqueo guardado y sesiones canceladas.' : 'Bloqueo guardado.');
      } })]
    });
  }
  function groupModal(g) {
    const isNew = !g;
    g = g || { name: '', dow: 1, h: 19, trainer: (NF.TRAINERS.find(t => t.role === 'trainer') || NF.TRAINERS[0] || {}).id, cap: 4 };
    const name = h('input', { id: 'g-n', value: g.name || '', maxlength: '40', placeholder: 'Ej.: Fuerza, Movilidad, Mayores…' });
    const dow = h('select', { id: 'g-d' }, [1, 2, 3, 4, 5, 6].map(d => h('option', { value: d, selected: g.dow === d }, NF.DAYS[d])));
    const hr = h('select', { id: 'g-h' }, NF.halfSteps(7, 21).map(x => h('option', { value: x, selected: g.h === x }, NF.hourLabel(x))));
    const tr = h('select', { id: 'g-t' }, NF.TRAINERS.map(t => h('option', { value: t.id, selected: g.trainer === t.id }, t.name)));
    const cap = h('input', { id: 'g-c', type: 'number', min: '2', max: '12', value: g.cap });
    const m = modal({
      title: isNew ? 'Nueva clase en grupo' : 'Editar clase en grupo',
      body: h('div.stack', null,
        h('div.adm-form.adm-form--grid', null, h('div.span2', null, h('label', { for: 'g-n' }, 'Nombre (opcional)'), name), h('div', null, h('label', { for: 'g-d' }, 'Día'), dow), h('div', null, h('label', { for: 'g-h' }, 'Hora'), hr), h('div', null, h('label', { for: 'g-t' }, 'Entrenador'), tr), h('div', null, h('label', { for: 'g-c' }, 'Plazas'), cap)),
        h('p.muted.small', null, isNew ? 'Después de crearla podrás añadir a sus participantes.' : 'Si cambias el día, la hora o el entrenador, cambia el horario fijo de todos sus participantes. Para mover solo una semana, hazlo desde la Agenda.')),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn(isNew ? 'Crear y añadir participantes' : 'Guardar', { noIcon: true, onclick: async () => {
        const data = { id: g.id, name: name.value.trim(), dow: +dow.value, h: +hr.value, trainer: tr.value, cap: Math.max(2, Math.min(12, +cap.value || 4)) };
        m.close();
        const id = await run(async () => {
          const id = await NF.saveGroup(data);
          // Si cambia el día, la hora o el entrenador, se pasa a sus participantes
          if (!isNew && (data.dow !== g.dow || data.h !== g.h || data.trainer !== g.trainer)) {
            for (const c of NF.db().clients.filter(x => (x.schedule || []).some(y => y.group === id))) {
              await NF.setSchedule(c.id, c.schedule.map(y => y.group === id ? { dow: data.dow, h: data.h, trainer: data.trainer, group: id } : y));
            }
          }
          return id;
        }, isNew ? 'Clase creada. Ahora añade a sus participantes.' : 'Clase guardada.');
        if (isNew && typeof id === 'string') participantsModal(NF.db().groups.find(x => x.id === id) || Object.assign({}, data, { id }));
      } })]
    });
  }

  // Participantes de una clase en grupo: se marcan o desmarcan clientes (también se hace desde la ficha del cliente)
  function participantsModal(g) {
    const inGroup = c => (c.schedule || []).some(x => x.group === g.id);
    const pool = NF.db().clients.filter(c => c.active && (c.plan === 'grupo' || inGroup(c)))
      .sort((a, b) => (inGroup(b) - inGroup(a)) || a.name.localeCompare(b.name));
    const picked = new Set(pool.filter(inGroup).map(c => c.id));
    const count = h('small.muted');
    const sync = () => { count.textContent = `${picked.size} de ${g.cap} plazas`; count.classList.toggle('is-error', picked.size > g.cap); };
    const otherGroups = c => (c.schedule || []).filter(x => x.group && x.group !== g.id)
      .map(x => NF.db().groups.find(y => y.id === x.group)).filter(Boolean);
    const list = pool.length ? h('div.pick-list', null, pool.map(c => {
      const cb = h('input', { type: 'checkbox', checked: picked.has(c.id) });
      cb.addEventListener('change', () => { cb.checked ? picked.add(c.id) : picked.delete(c.id); sync(); });
      const others = otherGroups(c);
      return h('label.pick', null, cb, h('span', null, c.name,
        h('small', null, others.length ? 'También: ' + others.map(x => `${NF.DAYS[x.dow].slice(0, 3)} ${NF.hourLabel(x.h)}`).join(', ') : (c.sessions ? `${c.sessions} clases al mes` : 'Sin bono'))));
    })) : h('p.muted.small', null, 'Aún no hay clientes de grupo.');
    sync();
    const m = modal({
      title: `Participantes · ${groupTitle(g)}`,
      body: h('div.stack', null,
        h('p', null, `${T(g.trainer).name} · `, count),
        list,
        h('p.muted.small', null, 'Al guardar, la clase se añade a su horario fijo (o se quita) y se crean sus sesiones del mes.'),
        h('div', null, h('button.mini-btn', { type: 'button', onclick: () => { m.close(); clientModal(null, { plan: 'grupo' }); } }, icon('plus'), 'Nuevo cliente de grupo'))),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Cancelar'), btn('Guardar participantes', { noIcon: true, onclick: () => {
        if (picked.size > g.cap) { toast(`Hay ${picked.size} clientes y ${g.cap} plazas. Quita alguno o sube las plazas en «Editar».`, 'warn'); return; }
        m.close();
        run(async () => {
          for (const c of pool) {
            const was = inGroup(c), want = picked.has(c.id);
            if (was === want) continue;
            const sched = (NF.client(c.id).schedule || []).filter(x => x.group !== g.id);
            if (want) sched.push({ dow: g.dow, h: g.h, trainer: g.trainer, group: g.id });
            await NF.setSchedule(c.id, sched);
          }
        }, 'Participantes guardados.');
      } })]
    });
  }

  /* Grupos y parejas: clases en grupo fijas (día, hora, entrenador, plazas y quién va)
     y parejas que entrenan juntas con su horario fijo */
  const byWeek = (a, b) => ((a.dow + 6) % 7 - (b.dow + 6) % 7) || a.h - b.h;
  const groupTitle = g => `${NF.cap(NF.DAYS[g.dow])} ${NF.hourLabel(g.h)}${g.name ? ' · ' + g.name : ''}`;
  views.clases = () => {
    const groups = NF.db().groups.slice().sort(byWeek);
    const members = g => NF.db().clients.filter(c => c.active && (c.schedule || []).some(x => x.group === g.id));
    const groupCard = h('section.card', null,
      h('h2.card__title', null, 'Clases en grupo', h('span.count', null, String(groups.length))),
      h('p.muted.small', null, 'Clases fijas de cada semana. Crea la clase y luego añade a sus participantes (o apúntalos desde la ficha de cada cliente). Para mover una clase solo un día, tócala en la Agenda.'),
      groups.length ? h('ul.group-list', null, groups.map(g => {
        const who = members(g);
        return h('li', null,
          h('span', null, h('strong', null, groupTitle(g)),
            h('small', null, `${T(g.trainer).name} · ${who.length}/${g.cap} plazas`),
            h('small', null, who.length ? who.map(c => short(c.name)).join(', ') : 'Nadie apuntado todavía')),
          h('span.btn-row', null,
            h('button.mini-btn', { type: 'button', onclick: () => participantsModal(g) }, `Ver participantes (${who.length})`),
            h('button.mini-btn', { type: 'button', onclick: () => groupModal(g) }, 'Editar'),
            h('button.mini-btn.mini-btn--danger', { type: 'button', onclick: async () => { if (await confirm('Quitar clase', `Se quita la clase de los ${NF.DAYS[g.dow]} a las ${NF.hourLabel(g.h)} y sale del horario fijo de sus alumnos. Las sesiones ya creadas se mantienen.`, 'Quitar', { danger: true })) run(() => NF.removeGroup(g.id), 'Clase quitada.'); } }, 'Quitar')));
      })) : h('p.muted', null, 'Aún no hay clases en grupo.'),
      h('div.btn-row', null,
        h('button.mini-btn', { type: 'button', onclick: () => groupModal(null) }, icon('plus'), 'Añadir clase en grupo'),
        h('button.mini-btn', { type: 'button', onclick: () => clientModal(null, { plan: 'grupo' }) }, icon('plus'), 'Nuevo cliente de grupo')));

    // Semana de un vistazo
    const days = [1, 2, 3, 4, 5, 6];
    const week = h('div.week-mini', null, days.map(d => h('div.week-mini__day', null,
      h('strong', null, NF.cap(NF.DAYS[d])),
      groups.filter(g => g.dow === d).length
        ? groups.filter(g => g.dow === d).map(g => h('button.ev.ev--grupo' + (T(g.trainer).slug ? '.ev--' + T(g.trainer).slug : ''), { type: 'button', onclick: () => participantsModal(g) },
            h('span.ev__who', null, `${NF.hourLabel(g.h)}${g.name ? ' · ' + g.name : ''}`), h('span.ev__tr', null, `${T(g.trainer).name} · ${members(g).length}/${g.cap}`)))
        : h('small.muted', null, '—'))));

    // Parejas: clientes del plan En pareja, juntos si ya tienen pareja
    const pareja = NF.db().clients.filter(c => c.active && c.plan === 'pareja').sort((a, b) => a.name.localeCompare(b.name));
    const seen = new Set();
    const pairs = [];
    pareja.forEach(c => { if (seen.has(c.id)) return; seen.add(c.id); const p = c.partner && NF.client(c.partner); if (p) seen.add(p.id); pairs.push([c, p]); });
    const schedText = c => (c.schedule || []).length ? c.schedule.map(x => `${NF.DAYS[x.dow].slice(0, 3)} ${NF.hourLabel(x.h)}`).join(' · ') : 'Sin horario fijo';
    const pairCard = h('section.card', null,
      h('h2.card__title', null, 'Parejas', h('span.count', null, String(pairs.length))),
      h('p.muted.small', null, 'Dos clientes del plan «En pareja» que entrenan juntos. El horario fijo se comparte: al cambiarlo en la ficha de uno, cambia para los dos.'),
      pairs.length ? h('ul.group-list', null, pairs.map(([a, b]) => h('li', null,
        h('span', null, h('strong.no-cap', null, b ? `${a.name} y ${b.name}` : a.name),
          h('small', null, b ? `${T(a.trainer).name} · ${schedText(a)}` : 'Aún sin pareja asignada'),
          h('small', null, b ? `${NF.money(a.price)} y ${NF.money(b.price)} por clase · ${a.sessions} clases al mes` : `${NF.money(a.price)} por clase · ${a.sessions} clases al mes`)),
        h('span.btn-row', null,
          h('button.mini-btn', { type: 'button', onclick: () => clientModal(a) }, 'Editar ' + first(a.name)),
          b ? h('button.mini-btn', { type: 'button', onclick: () => clientModal(b) }, 'Editar ' + first(b.name)) : null)))) : h('p.muted', null, 'Aún no hay parejas.'),
      h('button.mini-btn', { type: 'button', onclick: () => clientModal(null, { plan: 'pareja' }) }, icon('plus'), 'Nuevo cliente en pareja'));

    return h('div.view', null,
      head('Grupos', 'y parejas'),
      h('section.card', null, h('h2.card__title', null, 'Clases en grupo de la semana'), week),
      h('div.adm-cols', null, groupCard, pairCard));
  };

  /* Estadísticas */
  views.stats = () => {
    const months = Array.from({ length: 6 }, (_, i) => NF.addMonths(cur, i - 5));
    const rev = months.map(m => ({ m, v: sum(NF.db().payments.filter(p => p.month === m && p.status === 'paid')), due: sum(NF.db().payments.filter(p => p.month === m && p.status === 'pending')) }));
    const max = Math.max(...rev.map(r => r.v + r.due), 1);
    const avg = Math.round(rev.slice(0, 5).reduce((s, r) => s + r.v, 0) / 5);
    // Ocupación por día y hora en las últimas 4 semanas
    const start = NF.addDays(monday(new Date()), -28);
    const days = Array.from({ length: 28 }, (_, i) => NF.ymd(NF.addDays(start, i)));
    const heat = {};
    NF.db().bookings.filter(b => days.includes(b.date) && NF.counts(b)).forEach(b => {
      const k = NF.parse(b.date).getDay() + '-' + Math.floor(b.h);
      heat[k] = heat[k] || new Set(); heat[k].add(b.date + b.trainer);
    });
    const hmax = Math.max(1, ...Object.values(heat).map(s => s.size));
    const monthBookings = NF.db().bookings.filter(b => b.date.startsWith(cur));
    const late = monthBookings.filter(b => b.status === 'late').length;
    const canc = monthBookings.filter(b => b.status === 'cancelled').length;
    const perTrainer = NF.TRAINERS.map(t => ({ t, n: new Set(monthBookings.filter(b => b.trainer === t.id && NF.counts(b)).map(b => b.date + b.h)).size }));
    const tmax = Math.max(1, ...perTrainer.map(x => x.n));

    const tip = h('div.chart-tip', { role: 'status', hidden: true });
    const showTip = (e, title, value) => {
      tip.replaceChildren(h('strong', null, value), h('span', null, title));
      tip.hidden = false;
      const r = e.currentTarget.getBoundingClientRect();
      const host = tip.parentElement.getBoundingClientRect();
      tip.style.left = (r.left - host.left + r.width / 2) + 'px';
      tip.style.top = (r.top - host.top) + 'px';
    };
    const hideTip = () => { tip.hidden = true; };
    const hoverable = (el, title, value) => {
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${title}: ${value}`);
      ['pointerenter', 'focus'].forEach(ev => el.addEventListener(ev, e => showTip(e, title, value)));
      ['pointerleave', 'blur'].forEach(ev => el.addEventListener(ev, hideTip));
      return el;
    };

    const bars = h('div.bars', null, rev.map(r => h('div.bars__col', null,
      h('div.bars__track', null,
        r.due ? hoverable(h('div.bars__bar.bars__bar--due', { style: { height: (r.due / max * 100) + '%' } }), `Pendiente ${NF.monthLabel(r.m)}`, NF.money(r.due)) : null,
        hoverable(h('div.bars__bar', { style: { height: (r.v / max * 100) + '%' } }), `Cobrado ${NF.monthLabel(r.m)}`, NF.money(r.v))),
      h('span.bars__lbl', null, NF.MONTHS[NF.parse(r.m).getMonth()].slice(0, 3)),
      h('span.bars__val', null, NF.money(r.v)))));

    const hours = Array.from({ length: 15 }, (_, i) => i + 7);
    const hm = h('div.heat', { role: 'table', 'aria-label': 'Sesiones por día y hora, últimas 4 semanas' });
    hm.append(h('div.heat__row', { role: 'row' }, h('span', { role: 'columnheader' }), hours.map(x => h('span.heat__hh', { role: 'columnheader' }, x))));
    [1, 2, 3, 4, 5, 6].forEach(d => {
      hm.append(h('div.heat__row', { role: 'row' }, h('span.heat__dd', { role: 'rowheader' }, NF.DAYS[d].slice(0, 3)), hours.map(x => {
        const n = heat[d + '-' + x]?.size || 0;
        const open = NF.STUDIO[d] && x >= NF.STUDIO[d][0] && x <= NF.STUDIO[d][1];
        const cell = h('span.heat__c' + (open ? '' : '.is-off'), { role: 'cell', style: open ? { '--a': (n / hmax).toFixed(2) } : null });
        return open ? hoverable(cell, `${NF.DAYS[d]} ${NF.hourLabel(x)}`, `${n} sesiones`) : cell;
      })));
    });

    return h('div.view', null,
      head('Estadísticas', ''),
      h('div.tiles', null,
        tile('Ingreso medio mensual', NF.money(avg), 'Últimos 5 meses cerrados'),
        tile('Ocupación esta semana', occupancy(weekDays(monday(new Date()))) + '%', 'Horas de entrenador reservadas'),
        tile(`Cancelaciones en ${NF.monthName(cur)}`, String(canc + late), `${late} con menos de 24 h (descontadas)`),
        tile('Clientes activos', String(NF.db().clients.filter(c => c.active).length), planMix(NF.db().clients.filter(c => c.active)))),
      h('div.adm-cols', null,
        h('section.card.chart', null,
          h('h2.card__title', null, 'Ingresos por mes'),
          h('ul.legend', null, h('li', null, h('span.legend__sw'), 'Cobrado'), h('li', null, h('span.legend__sw.legend__sw--due'), 'Pendiente')),
          bars),
        h('section.card.chart', null,
          h('h2.card__title', null, 'Sesiones por entrenador · ', NF.monthName(cur)),
          h('ul.hbars', null, perTrainer.map(x => h('li', null, h('span', null, x.t.name), h('span.hbars__track', null, hoverable(h('span.hbars__bar', { style: { width: (x.n / tmax * 100) + '%' } }), x.t.name, `${x.n} sesiones`)), h('strong', null, x.n)))),
          h('h2.card__title', { style: { marginTop: '28px' } }, 'Horas con más demanda'),
          h('p.muted.small', null, 'Sesiones por día y hora en las últimas 4 semanas. Más oscuro, más sesiones.'),
          hm)),
      tip);
  };

  NF.init().then(boot).catch(() => {
    if (loadingEl) loadingEl.textContent = 'No se ha podido conectar. Revisa internet y recarga la página.';
  });
})();
