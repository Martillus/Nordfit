/* NORDFIT — Mi cuenta: mi horario, mis sesiones, pagos y datos (datos reales en Supabase) */
(async () => {
  const NF = window.NF;
  const { h, btn, chip, icon, modal, confirm, toast, status } = window.UI;
  const loadingEl = document.querySelector('[data-loading]');
  let ses;
  try { ses = await NF.init(); } catch (e) {
    loadingEl.textContent = 'No se ha podido conectar. Revisa internet y recarga la página.';
    return;
  }
  if (!ses || ses.kind !== 'client') {
    // Con sesión pero sin ficha de cliente activa: el email no está dado de alta
    const { data } = await NF.sb.auth.getSession();
    if (data.session && !ses) { await NF.session.logout(); window.location.replace('acceso.html?sin-cuenta'); return; }
    window.location.replace('acceso.html');
    return;
  }
  loadingEl.hidden = true;
  document.querySelector('[data-app]').hidden = false;
  const T = id => NF.trainer(id) || { name: 'tu entrenador' };
  // Guarda un cambio, avisa del resultado y repinta. Los errores de las reglas llegan ya redactados
  async function act(task, ok) {
    try {
      const r = await task();
      if (ok) toast(ok, 'ok');
      renderAll();
      return r === undefined ? true : r;
    } catch (e) {
      toast(e.message || 'No se ha podido guardar.', 'warn');
      renderAll();
      return null;
    }
  }

  const me = () => NF.client(ses.id);
  const plan = () => NF.PLANS[me().plan];
  const cur = NF.thisMonth();
  const next = NF.addMonths(cur, 1);
  const state = {
    month: cur,
    trainer: me().trainer,
    day: null,
    changing: null // id de la sesión que se quiere cambiar, o 'recover'
  };
  const $ = s => document.querySelector(s);

  /* ---------------- Cabecera ---------------- */
  function renderHead() {
    const c = me();
    $('[data-first-name]').textContent = c.name.split(' ')[0];
    const u = NF.usage(c.id, cur);
    const done = NF.bookingsOf(c.id).filter(b => b.date.startsWith(cur) && NF.counts(b) && NF.at(b.date, b.h).getTime() < Date.now()).length;
    const pay = u.paid ? status('paid', 'Pagado') : u.promised ? status('pending', 'Pendiente de confirmar') : status('pending', 'Pendiente');
    const partner = c.partner ? NF.client(c.partner) : null;
    const dl = $('[data-stats]');
    dl.replaceChildren(
      h('div', null, h('dt', null, 'Plan'), h('dd', null, plan().name, partner ? h('small', null, ' con ' + partner.name.split(' ')[0]) : null)),
      h('div', null, h('dt', null, c.plan === 'grupo' ? 'Grupos' : 'Entrenador'), h('dd', null, c.plan === 'grupo' ? 'Todo el equipo' : T(c.trainer).name)),
      u.total ? h('div', null, h('dt', null, `Bono de ${NF.monthName(cur)}`),
        h('dd', null, h('span.num', null, `${done}/${u.total}`), h('small', null, ' hechas'),
          u.extra ? h('small', null, ` · +${u.extra} extra`) : null,
          meter(done, u.total)))
        : h('div', null, h('dt', null, `Clases de ${NF.monthName(cur)}`),
          h('dd', null, h('span.num', null, String(u.used)), h('small', null, ` · ${NF.money(c.price)} por clase`))),
      h('div', null, h('dt', null, 'Pago del mes'), h('dd', null, pay))
    );
  }
  function meter(v, max) {
    const m = h('span.meter', { role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(v), 'aria-label': `${v} de ${max} sesiones usadas` });
    for (let i = 0; i < max; i++) m.append(h('span' + (i < v ? '.is-on' : '')));
    return m;
  }

  /* ---------------- Pestañas ---------------- */
  const tabs = [...document.querySelectorAll('[data-tab]')];
  function openTab(name, focus) {
    tabs.forEach(t => {
      const on = t.dataset.tab === name;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== name; });
    render[name]();
    renderMobileBar();
    try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// */ }
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => openTab(t.dataset.tab));
    t.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); openTab(tabs[(i + d + tabs.length) % tabs.length].dataset.tab, true); }
    });
  });
  $('[data-logout]').addEventListener('click', async () => { await NF.session.logout(); window.location.href = 'index.html'; });

  /* ---------------- Mi horario ----------------
     Cada cliente tiene un horario fijo y sus sesiones del mes salen de él.
     Desde aquí pide cambiar una sesión concreta (o recuperar una perdida):
     la solicitud le llega a su entrenador, que la acepta o la rechaza. */
  const DOWS = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
  const when = (date, h) => `${NF.dayLabel(date)} a las ${NF.hourLabel(h)}`;
  const shortWhen = (date, h) => { const d = NF.parse(date); return `${NF.DAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${NF.MONTHS[d.getMonth()].slice(0, 3)} · ${NF.hourLabel(h)}`; };
  const bookingById = id => NF.db().bookings.find(b => b.id === id);
  // Se puede pedir cambio hasta settings.min_change_hours antes (24 h)
  const future = b => NF.at(b.date, b.h).getTime() - Date.now() > NF.MIN_CHANGE_HOURS * 3600e3;
  function myBookingsOn(date) {
    return NF.bookingsOf(me().id).filter(b => b.date === date && NF.counts(b));
  }
  // Clases pedidas aún sin respuesta en un mes (para saber si la siguiente ya es extra)
  const pendingClasses = month => NF.db().requests.filter(r => r.client === me().id && r.status === 'pending' && !r.from && r.to.date.startsWith(month)).length;
  // Clases del bono que quedan en el mes contando las ya pedidas
  const bonoLeft = month => Math.max(0, NF.usage(me().id, month).left - pendingClasses(month));
  function renderMobileBar() { document.querySelector('.mbar')?.remove(); }

  function startChange(bookingId) {
    const b = bookingId ? bookingById(bookingId) : null;
    state.changing = bookingId || 'recover';
    state.month = b ? b.date.slice(0, 7) : state.month;
    state.trainer = b ? b.trainer : me().trainer;
    state.day = null;
    openTab('reservar');
    document.querySelector('[data-panel="reservar"]').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function stopChange() { state.changing = null; state.day = null; renderReservar(); }

  function requestStatus(r) {
    if (r.status === 'pending') return status('pending', `Pendiente de ${T(r.approver).name}`);
    if (r.status === 'accepted') return status('paid', 'Aceptado');
    return status('off', 'Rechazado');
  }
  function requestText(r) {
    return r.from ? `${shortWhen(r.from.date, r.from.h)} → ${shortWhen(r.to.date, r.to.h)}` : `Clase: ${shortWhen(r.to.date, r.to.h)}`;
  }

  function renderReservar() {
    const panel = $('[data-panel="reservar"]');
    const c = me();
    const changing = state.changing;
    const moving = changing && changing !== 'recover' ? bookingById(changing) : null;
    if (changing && changing !== 'recover' && !moving) { state.changing = null; return renderReservar(); }
    if (changing && !NF.slotsReady(state.month, state.trainer)) {
      panel.replaceChildren(h('p.muted', null, 'Buscando huecos libres…'));
      NF.loadSlots(state.month, state.trainer).then(renderReservar)
        .catch(e => { toast('No se han podido cargar los huecos. Inténtalo de nuevo.', 'warn'); state.changing = null; renderReservar(); });
      return;
    }
    const u = NF.usage(c.id, state.month);
    // Sesiones por recuperar: las canceladas sin coste (por el cliente con tiempo, un cierre o una
    // ausencia del entrenador) menos las ya recuperadas, sin pasar de lo que queda del bono
    const inMonth = NF.bookingsOf(c.id).filter(b => b.date.startsWith(state.month));
    const lost = Math.min(u.left, Math.max(0,
      inMonth.filter(b => b.status === 'cancelled').length - inMonth.filter(b => b.source === 'request' && NF.counts(b)).length));

    // Parte de arriba: horario fijo y solicitudes, o aviso del cambio en curso
    let top;
    if (changing) {
      top = h('div.notice.notice--warn', null, icon('clock'),
        h('div', null,
          h('p', null, h('strong', null, moving ? `Cambiar tu sesión del ${when(moving.date, moving.h)}. ` : `Pedir una clase en ${NF.monthName(state.month)}. `),
            `Elige el nuevo día y hora. Se lo enviaremos a ${T(moving ? moving.trainer : c.trainer).name} para que lo confirme.`),
          h('button.link-btn', { type: 'button', onclick: stopChange }, 'Cancelar')));
    } else {
      const reqs = NF.db().requests.filter(r => r.client === c.id && r.status !== 'withdrawn').sort((a, b) => b.created.localeCompare(a.created)).slice(0, 4);
      const fixed = (c.schedule || []).slice().sort((a, b) => ((a.dow + 6) % 7) - ((b.dow + 6) % 7) || a.h - b.h);
      top = h('div.fixed-row', null,
        h('section.fixed', null,
          h('h3', null, 'Tu horario fijo'),
          fixed.length ? h('ul.fixed__list', null, fixed.map(x => h('li', null, h('strong', null, `${NF.cap(DOWS[x.dow])} · ${NF.hourLabel(x.h)}`), h('span', null, x.group ? `Grupo con ${T(x.trainer).name}` : `Con ${T(x.trainer).name}`))))
            : h('p.muted', null, 'Tu entrenador aún no ha fijado tu horario.'),
          h('p.fixed__note', null, '¿No puedes ir algún día? Toca esa sesión en el calendario y pide el cambio. Para cambiar tu horario fijo, habla con tu entrenador.')),
        h('section.fixed', null,
          h('h3', null, 'Tus solicitudes'),
          reqs.length ? h('ul.req-list', null, reqs.map(r => h('li', null,
            h('span', null, h('strong', null, requestText(r)), r.status === 'rejected' && r.decisionNote ? h('small', null, r.decisionNote) : null),
            h('span.req-list__st', null, requestStatus(r),
              r.status === 'pending' ? h('button.link-btn', { type: 'button', onclick: () => act(() => NF.cancelRequest(r.id), 'Solicitud anulada.') }, 'Anular') : null))))
            : h('p.muted', null, 'No has pedido ningún cambio.'),
          lost > 0 && state.month >= cur ? h('div.notice', null, icon('alert'), h('div', null,
            h('p', null, `Te ${lost > 1 ? 'quedan' : 'queda'} ${lost} ${lost > 1 ? 'sesiones' : 'sesión'} por recuperar en ${NF.monthName(state.month)}. Recupérala${lost > 1 ? 's' : ''} antes de que acabe el mes: las sesiones no pasan al siguiente.`),
            h('button.link-btn', { type: 'button', onclick: () => startChange(null) }, 'Pedir recuperación'))) : null),
        h('section.fixed', null,
          h('h3', null, '¿Quieres venir más?'),
          h('p.fixed__note', null, bonoLeft(state.month) > 0
            ? `Te ${bonoLeft(state.month) > 1 ? 'quedan' : 'queda'} ${bonoLeft(state.month)} ${bonoLeft(state.month) > 1 ? 'clases' : 'clase'} del bono en ${NF.monthName(state.month)}. Puedes pedir clases además de tu horario.`
            : `Pide las clases que quieras. ${c.sessions ? 'Ya has usado tu bono de este mes, así que cada' : 'Cada'} clase se suma a tu pago del mes: ${NF.money(c.price)}.`),
          h('button.btn.btn--dark', { type: 'button', style: 'justify-self:start', onclick: () => startChange(null) }, 'Pedir una clase'),
          h('p.extra-note', null, 'Tu entrenador la confirma. A final de mes pagas tu bono más las clases extra que hayas hecho.')));
    }

    // Calendario
    const monthNav = h('div.cal-nav', null,
      h('button.icon-btn', { type: 'button', 'aria-label': 'Mes anterior', disabled: state.month === cur, svg: window.UI.ICON.left, onclick: () => { state.month = cur; state.day = null; renderReservar(); } }),
      h('h2.cal-nav__title', { 'aria-live': 'polite' }, NF.monthLabel(state.month)),
      h('button.icon-btn', { type: 'button', 'aria-label': 'Mes siguiente', disabled: state.month === next, svg: window.UI.ICON.right, onclick: () => { state.month = next; state.day = null; renderReservar(); } }));
    const hint = h('p.cal-filter__note', null, changing
      ? (c.plan === 'grupo' ? 'Grupos con plazas libres' : `Huecos libres de ${T(state.trainer).name}`)
      : 'Tus sesiones del mes');
    const first = NF.parse(state.month);
    const grid = h('div.cal-grid', { role: 'grid', 'aria-label': `Calendario de ${NF.monthLabel(state.month)}` });
    ['L', 'M', 'X', 'J', 'V', 'S', 'D'].forEach((d, i) => grid.append(h('div.cal-dow', { role: 'columnheader', 'aria-label': ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'][i] }, d)));
    for (let i = 0; i < (first.getDay() + 6) % 7; i++) grid.append(h('div.cal-pad', { 'aria-hidden': 'true' }));
    const todayS = NF.today();
    let firstPick = null;
    for (let d = new Date(first); d.getMonth() === first.getMonth(); d = NF.addDays(d, 1)) {
      const date = NF.ymd(d);
      const past = date < todayS;
      const closed = NF.closure(date);
      const openDay = !!NF.STUDIO[d.getDay()];
      const mine = myBookingsOn(date);
      let info = ''; let selectable = false; let full = false;
      if (closed) info = closed.reason;
      else if (!openDay) info = 'Cerrado';
      else if (!past && changing) {
        const sl = NF.slots(c.id, date, state.trainer);
        const free = sl.filter(x => x.ok).length;
        selectable = free > 0;
        full = !free;
        info = free ? `${free} libre${free > 1 ? 's' : ''}` : sl.length && sl.every(x => x.away) ? 'No disponible' : 'Completo';
      } else if (mine.length) {
        info = mine.map(b => NF.hourLabel(b.h)).join(' · ');
        selectable = true;
      }
      if (selectable && !past && !firstPick) firstPick = date;
      const cls = ['cal-day'];
      if (past) cls.push('is-past');
      if (closed || !openDay) cls.push('is-closed');
      if (full) cls.push('is-full');
      if (date === todayS) cls.push('is-today');
      grid.append(h('button.' + cls.join('.'), {
        type: 'button', role: 'gridcell', 'data-date': date,
        'aria-label': `${NF.dayLabel(date)}. ${info}${mine.length ? '. Tienes sesión' : ''}`,
        disabled: !!closed || !openDay || (changing && (past || !selectable)),
        onclick: () => { state.day = date; renderReservar(); document.querySelector('.slots')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      },
      h('span.cal-day__n', null, d.getDate()),
      h('span.cal-day__info', null, info),
      h('span.cal-day__marks', { 'aria-hidden': 'true' }, mine.length ? h('span.mark-mine') : null,
        moving && moving.date === date ? h('span.mark-pick', null, '↺') : null)));
    }
    if (!state.day || !state.day.startsWith(state.month)) state.day = firstPick;
    const sel = state.day && grid.querySelector(`[data-date="${state.day}"]`);
    if (sel) { sel.classList.add('is-selected'); sel.setAttribute('aria-pressed', 'true'); }
    const legend = h('ul.cal-legend', null,
      h('li', null, h('span.mark-mine'), 'Tus sesiones'),
      changing && moving ? h('li', null, h('span.mark-pick', null, '↺'), 'Sesión que cambias') : null,
      h('li', null, h('span.lg-closed'), 'Cerrado'));
    const cal = h('div.cal-card', null, h('div.cal-top', null, monthNav, hint), grid, legend);

    panel.replaceChildren(
      h('div.panel__head', null, h('h2.display.h-sm', null, changing ? 'Elige el ' : 'Mi ', h('span.thin', null, changing ? 'nuevo hueco' : 'horario')), top),
      h('div.book', null, cal, h('div.book__side', null, changing ? renderSlots() : renderDay())));
  }

  // Detalle del día elegido: sus sesiones y el botón para pedir cambio
  function renderDay() {
    const box = h('div.slots');
    if (!state.day) { box.append(h('p.muted', null, 'No tienes sesiones este mes.')); return box; }
    box.append(h('h3.slots__title', null, NF.cap(NF.dayLabel(state.day))));
    const list = myBookingsOn(state.day);
    if (!list.length) { box.append(h('p.muted', null, 'No tienes sesión este día.')); return box; }
    box.append(h('ul.day-sess', null, list.map(b => {
      const r = NF.requestFor(b.id);
      return h('li', null,
        h('div', null, h('strong', null, `${NF.hourLabel(b.h)} – ${NF.hourLabel(b.h + NF.SESSION_HOURS)}`), h('span.muted', null, `${NF.PLANS[b.kind].name} con ${T(b.trainer).name}`),
          r ? h('small.day-sess__req', null, icon('clock'), `Cambio pedido al ${shortWhen(r.to.date, r.to.h)} · pendiente`) : null),
        r ? h('button.link-btn', { type: 'button', onclick: () => act(() => NF.cancelRequest(r.id), 'Solicitud anulada.') }, 'Anular solicitud')
          : future(b) ? btn('Pedir cambio', { cls: 'btn--dark btn--sm', noIcon: true, onclick: () => startChange(b.id) }) : h('span.muted.small', null, NF.at(b.date, b.h).getTime() < Date.now() ? 'Hecha' : 'Es en menos de 24 h'));
    })));
    return box;
  }

  // Huecos libres del día elegido mientras se pide un cambio
  function renderSlots() {
    const box = h('div.slots');
    if (!state.day) { box.append(h('p.muted', null, 'No quedan huecos libres este mes.')); return box; }
    const c = me();
    const list = NF.slots(c.id, state.day, state.trainer);
    box.append(h('h3.slots__title', null, NF.cap(NF.dayLabel(state.day))));
    if (!list.length) { box.append(h('p.muted', null, c.plan === 'grupo' ? 'Este día no hay grupos.' : `${T(state.trainer).name} no trabaja este día.`)); return box; }
    box.append(h('ul.slot-list', null, list.map(s => {
      let sub;
      if (s.mine) sub = 'Tu sesión';
      else if (s.kind === 'grupo') sub = s.free > 0 ? `${T(s.trainer).name} · ${s.free} de ${s.cap} plazas` : 'Grupo completo';
      else sub = s.ok ? T(s.trainer).name : s.away ? 'No disponible' : 'Ocupado';
      return h('li', null, h('button.slot' + (s.mine ? '.is-mine' : '') + (!s.ok && !s.mine ? '.is-off' : ''), {
        type: 'button', disabled: !s.ok, 'aria-label': `${NF.hourLabel(s.h)}, ${sub}`, onclick: () => requestModal(s)
      }, h('span.slot__h', null, NF.hourLabel(s.h)), h('span.slot__sub', null, sub)));
    })));
    return box;
  }

  function requestModal(s) {
    const c = me();
    const moving = state.changing !== 'recover' ? bookingById(state.changing) : null;
    const isExtra = !moving && bonoLeft(s.date.slice(0, 7)) <= 0;
    const who = T(moving ? moving.trainer : s.trainer).name;
    const note = h('textarea', { id: 'rq-note', rows: '2', maxlength: '140', placeholder: 'Opcional: el motivo, por si ayuda' });
    const m = modal({
      title: moving ? 'Pedir cambio de sesión' : isExtra ? 'Pedir clase extra' : 'Pedir clase',
      body: h('div.stack', null,
        h('dl.change', null,
          moving ? h('div', null, h('dt', null, 'Sesión actual'), h('dd', null, NF.cap(when(moving.date, moving.h)))) : null,
          h('div', null, h('dt', null, moving ? 'Nueva' : 'Sesión'), h('dd', null, NF.cap(when(s.date, s.h)), ` · ${T(s.trainer).name}`))),
        h('div.adm-form', null, h('label', { for: 'rq-note' }, `Mensaje para ${who}`), note),
        isExtra ? h('div.notice.notice--warn', null, icon('alert'), h('p', null, `Esta clase va fuera de tu bono: si te la confirman, se suma ${NF.money(c.price)} a tu pago de ${NF.monthName(s.date.slice(0, 7))}.`)) : null,
        h('p.muted.small', null, moving ? `${who} recibirá la solicitud en su panel. Hasta que la acepte, tu sesión sigue como estaba.` : `${who} recibirá la solicitud en su panel y te la confirmará.`)),
      actions: [h('button.link-btn', { type: 'button', onclick: () => m.close() }, 'Volver'), btn('Enviar solicitud', { cls: 'btn--dark', noIcon: true, onclick: async () => {
        m.close();
        const res = await NF.requestChange(c.id, moving ? moving.id : null, { date: s.date, h: s.h, trainer: s.trainer }, note.value.trim());
        if (res.error) { toast(res.error, 'warn'); renderReservar(); return; }
        toast(`Solicitud enviada a ${who}.`, 'ok');
        state.changing = null; state.day = s.date;
        renderAll();
      } })]
    });
  }

  /* Pago del bono: solo Bizum y transferencia. Se muestran los dos con sus
     datos y el concepto; el cliente indica cuál ha usado, sigue reservando y
     el pago queda pendiente hasta que el dueño lo confirma en /admin. */
  function copyBtn(text) {
    const b = h('button.chip-copy', { type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(text); b.textContent = 'Copiado'; } catch (e) { b.textContent = 'Selecciona y copia'; }
      setTimeout(() => { b.textContent = 'Copiar'; }, 1600);
    } }, 'Copiar');
    return b;
  }
  function payModal(month) {
    return new Promise(resolve => {
      const c = me();
      const u = NF.usage(c.id, month);
      let result = null;
      let how = u.payment && u.payment.method === 'transfer' ? 'transfer' : 'bizum';
      const concept = `NORDFIT ${c.name.split(' ')[0]} ${NF.monthName(month)}`.toUpperCase();
      const row = (label, value, copy) => h('div.bank-row', null, h('dt', null, label), h('dd', null, h('span', null, value), copy ? copyBtn(copy) : null));
      const body = h('div.pay', null,
        h('div.pay__sum', null,
          h('div', null, h('span', null, u.total ? `Bono ${plan().name}` : plan().name),
            h('small', null, `${NF.cap(NF.monthLabel(month))} · ` + (u.extra ? `${u.total} del bono + ${u.extra} extra = ${u.used}` : `${Math.max(u.total, u.used)}`) + ` clases × ${NF.money(c.price)}`)),
          h('strong', null, NF.money(u.price))),
        h('section.pay-way', null,
          h('h3.pay-way__t', null, h('span', null, '1'), 'Bizum'),
          h('dl.bank', null,
            row('Envía un Bizum a', NF.BANK.bizum || 'Pendiente', NF.BANK.bizum ? NF.BANK.bizum.replace(/\s/g, '') : null),
            row('Importe', NF.money(u.price)),
            row('Concepto', concept, concept))),
        h('section.pay-way', null,
          h('h3.pay-way__t', null, h('span', null, '2'), 'Transferencia bancaria'),
          h('dl.bank', null,
            row('Titular', NF.BANK.holder || 'Pendiente'),
            row('IBAN', NF.BANK.iban || 'Pendiente', NF.BANK.iban ? NF.BANK.iban.replace(/\s/g, '') : null),
            row('Importe', NF.money(u.price)),
            row('Concepto', concept, concept))),
        h('p.pay__note', null, 'Pon el concepto tal cual para que identifiquemos tu pago. Tus reservas quedan hechas y el pago aparece como pendiente hasta que lo comprobemos.'),
        h('div.pay-how', null,
          h('span', null, '¿Cómo lo has pagado?'),
          h('div.choices.choices--dark', { role: 'radiogroup', 'aria-label': 'Cómo has pagado' },
            [['bizum', 'Bizum'], ['transfer', 'Transferencia']].map(([v, t]) => [
              h('input', { type: 'radio', name: 'how', id: 'how-' + v, value: v, checked: v === how, onchange: () => { how = v; } }),
              h('label', { for: 'how-' + v }, t)]))),
        !NF.BANK.bizum && !NF.BANK.iban ? h('p.pay__note', null, 'Los datos de pago aún no están configurados. Pregunta en el estudio cómo pagar este mes.') : null,
        h('div.pay-actions', null,
          btn('Ya he hecho el pago', { cls: 'btn--dark', noIcon: true, onclick: async () => {
            m.close();
            if (await act(() => NF.pay(c.id, month, how), 'Gracias. Lo confirmaremos en cuanto lo recibamos.')) result = how;
          } })));
      const m = modal({ title: 'Pago del bono', body, onClose: () => resolve(result) });
    });
  }

  /* ---------------- Mis sesiones ---------------- */
  function renderSesiones() {
    const panel = $('[data-panel="sesiones"]');
    const all = NF.bookingsOf(me().id);
    const now = Date.now();
    const upcoming = all.filter(b => b.status === 'ok' && NF.at(b.date, b.h).getTime() > now);
    const past = all.filter(b => !(b.status === 'ok' && NF.at(b.date, b.h).getTime() > now)).reverse().slice(0, 12);

    const card = b => {
      const info = NF.cancelInfo(b);
      const partner = me().partner && b.clients.length > 1 ? ' · en pareja' : '';
      return h('li.sess', null,
        h('div.sess__date', null, h('span', null, NF.DAYS[NF.parse(b.date).getDay()].slice(0, 3)), h('strong', null, NF.parse(b.date).getDate()), h('span', null, NF.MONTHS[NF.parse(b.date).getMonth()].slice(0, 3))),
        h('div.sess__main', null,
          h('strong', null, `${NF.hourLabel(b.h)} – ${NF.hourLabel(b.h + NF.SESSION_HOURS)}`),
          h('span.muted', null, `${NF.PLANS[b.kind].name} con ${T(b.trainer).name}${partner}`),
          info.late ? h('small.sess__warn', null, icon('alert'), 'Faltan menos de 24 h: si cancelas, la sesión se descuenta') : null),
        (() => {
          const r = NF.requestFor(b.id);
          return h('div.sess__act', null,
            r ? h('small.day-sess__req', null, icon('clock'), `Cambio pedido al ${shortWhen(r.to.date, r.to.h)}`) : null,
            r ? h('button.link-btn', { type: 'button', onclick: () => act(() => NF.cancelRequest(r.id), 'Solicitud anulada.') }, 'Anular solicitud')
              : future(b) ? h('button.link-btn', { type: 'button', onclick: () => startChange(b.id) }, 'Pedir cambio') : null,
            r ? null : h('button.link-btn.link-btn--quiet', { type: 'button', onclick: () => cancelFlow(b) }, 'No podré ir'));
        })());
    };
    const pastRow = b => {
      const done = NF.at(b.date, b.h).getTime() <= now;
      const st = b.status === 'cancelled' ? status('off', 'Cancelada') : b.status === 'late' ? status('late', 'Cancelada tarde · descontada') : done ? status('paid', 'Hecha') : status('pending', 'Próxima');
      return h('tr', null, h('td', null, NF.cap(NF.dayLabel(b.date))), h('td', null, NF.hourLabel(b.h)), h('td', null, T(b.trainer).name), h('td', null, st));
    };
    panel.replaceChildren(
      h('div.panel__head', null, h('h2.display.h-sm', null, 'Próximas ', h('span.thin', null, 'sesiones'))),
      upcoming.length ? h('ul.sess-list', null, upcoming.map(card)) : h('div.empty', null, h('p', null, 'No tienes sesiones próximas.'), btn('Ver mi horario', { cls: 'btn--dark', onclick: () => openTab('reservar') })),
      h('h3.sub', null, 'Historial'),
      past.length ? h('div.table-wrap', null, h('table.tbl', null,
        h('thead', null, h('tr', null, ['Día', 'Hora', 'Entrenador', 'Estado'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, past.map(pastRow)))) : h('p.muted', null, 'Aún no hay historial.')
    );
  }
  async function cancelFlow(b) {
    const info = NF.cancelInfo(b);
    const when = `${NF.dayLabel(b.date)} a las ${NF.hourLabel(b.h)}`;
    const ok = await confirm(
      info.late ? 'Cancelar con menos de 24 h' : 'Cancelar sesión',
      info.late
        ? `La sesión del ${when} empieza en menos de 24 horas. Si la cancelas, se descuenta de tu bono igualmente.`
        : `Vas a cancelar la sesión del ${when}. No se descuenta y puedes pedir recuperarla otro día de este mismo mes.`,
      info.late ? 'Cancelar y perder la sesión' : 'Cancelar sesión', { danger: info.late, cancelText: 'Mantener' });
    if (!ok) return;
    act(() => NF.cancel(b.id), info.late ? 'Sesión cancelada. Se ha descontado del bono.' : 'Sesión cancelada. Puedes recuperarla antes de que acabe el mes.');
  }

  /* ---------------- Pagos ---------------- */
  function renderPagos() {
    const panel = $('[data-panel="pagos"]');
    const c = me();
    const pays = NF.db().payments.filter(p => p.client === c.id).sort((a, b) => b.month.localeCompare(a.month));
    const cards = [cur, next].map(m => {
      const u = NF.usage(c.id, m);
      const st = u.paid ? status('paid', `Pagado · ${NF.METHODS[u.payment.method]}`) : u.promised ? status('pending', 'Pendiente de confirmar') : status('pending', 'Pendiente');
      return h('article.bill' + (u.paid ? '' : '.bill--due'), null,
        h('div.bill__top', null, h('span.kicker', null, m === cur ? 'Este mes' : 'Próximo mes'), st),
        h('h3.display', null, NF.monthName(m)),
        h('p.bill__amt', null, h('b', null, u.price), h('span', null, ' € · ' + plan().name)),
        h('p.extra-note', null, u.total ? `Bono: ${u.total} clases × ${NF.money(c.price)}` + (u.extra ? ` + ${u.extra} ${u.extra > 1 ? 'clases extra' : 'clase extra'}` : '') : `${u.used} clases × ${NF.money(c.price)}`),
        u.owed ? h('p.extra-note', null, `Clases extra después de pagar: ${NF.money(u.owed)} pendiente.`) : null,
        u.paid ? null : btn(u.promised ? 'Ver datos de pago' : 'Pagar el mes', { cls: 'btn--dark', onclick: async () => { if (await payModal(m)) renderAll(); } }));
    });
    const row = p => h('tr', null,
      h('td', null, NF.cap(NF.monthLabel(p.month))),
      h('td', null, NF.money(p.amount)),
      h('td', null, NF.METHODS[p.method] || '—'),
      h('td', null, p.status === 'paid' ? status('paid', 'Pagado') : status('pending', 'Pendiente')),
      h('td', null, p.status === 'paid' && NF.receiptFor(p.id) ? h('button.link-btn', { type: 'button', onclick: () => receiptWindow(NF.receiptFor(p.id)) }, 'Justificante') : '—'));
    panel.replaceChildren(
      h('div.panel__head', null, h('h2.display.h-sm', null, 'Tus ', h('span.thin', null, 'pagos'))),
      h('div.bills', null, cards),
      h('h3.sub', null, 'Historial'),
      h('div.table-wrap', null, h('table.tbl', null,
        h('thead', null, h('tr', null, ['Mes', 'Importe', 'Forma de pago', 'Estado', ''].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, pays.map(row))))
    );
  }

  // Justificante de pago imprimible (no es una factura)
  function receiptWindow(rc) {
    const w = window.open('', '_blank');
    if (!w) { toast('Permite las ventanas emergentes para ver el justificante.', 'warn'); return; }
    const esc = v => String(v).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const row = (k, v) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`;
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Justificante ${esc(rc.number)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 20px;color:#161d28}h1{font-size:22px;margin:0}.n{color:#5a6472;margin:4px 0 0}table{width:100%;border-collapse:collapse;margin:24px 0}td{padding:10px 0;border-bottom:1px solid #dfe2e6}td:last-child{text-align:right;font-weight:600}.note{font-size:13px;color:#5a6472}button{margin-top:12px;padding:10px 16px;font:inherit;border-radius:999px;border:1px solid #161d28;background:#161d28;color:#fff;cursor:pointer}@media print{button{display:none}}</style></head><body>
<h1>Justificante de pago</h1><p class="n">Nº ${esc(rc.number)} · Nordfit · C. San Nazario 1, Madrid</p>
<table>${row('Cliente', rc.clientName)}${row('Concepto', `Bono ${rc.planName} · ${NF.cap(NF.monthLabel(rc.month))}`)}${row('Forma de pago', NF.METHODS[rc.method] || '—')}${row('Fecha de pago', NF.parse(rc.paidAt).toLocaleDateString('es-ES'))}${row('Importe', NF.money(rc.amount))}</table>
<p class="note">Justificante de pago. No es una factura.</p><button type="button" onclick="print()">Imprimir o guardar en PDF</button></body></html>`);
    w.document.close();
  }

  /* ---------------- Mis datos ---------------- */
  function renderDatos() {
    const panel = $('[data-panel="datos"]');
    const c = me();
    const field = (id, label, attrs) => h('div.field.field--half', null, h('label', { for: id }, label), h('input', Object.assign({ id }, attrs)), h('span.field__err', null, 'Revisa este campo.'));
    const form = h('form.form', { novalidate: true },
      field('d-name', 'Nombre', { name: 'name', value: c.name, readonly: true }),
      field('d-phone', 'Teléfono', { name: 'phone', value: c.phone, required: true, type: 'tel', pattern: '[0-9 +]{9,}', autocomplete: 'tel' }),
      field('d-email', 'Email (para entrar)', { name: 'email', value: c.email, type: 'email', readonly: true }),
      btn('Guardar cambios', { cls: 'btn--dark', type: 'submit' }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      let ok = true;
      form.querySelectorAll('[required]').forEach(i => { const v = i.value.trim() !== '' && i.checkValidity(); i.closest('.field').classList.toggle('is-error', !v); if (!v) ok = false; });
      if (!ok) return;
      act(() => NF.updateProfile(c.id, { phone: form.phone.value.trim() }), 'Teléfono guardado.');
    });
    panel.replaceChildren(
      h('div.panel__head', null, h('h2.display.h-sm', null, 'Mis ', h('span.thin', null, 'datos'))),
      h('div.datos', null,
        form,
        h('aside.datos__plan', null,
          h('h3', null, 'Tu plan'),
          h('p', null, h('strong', null, plan().name), me().sessions ? ` · bono de ${me().sessions} clases al mes · ${NF.money(me().price)} por clase · ${NF.money(NF.monthly(me()))} al mes. Las clases extra se suman a ${NF.money(me().price)} cada una.` : ` · sin bono · ${NF.money(me().price)} por cada clase que hagas`),
          h('p.muted', null, '¿Quieres cambiar de plan, de entrenador, tu nombre o tu email? Escríbenos y lo ajustamos.'),
          h('a.link-btn', { href: 'https://wa.me/34687386917', target: '_blank', rel: 'noopener' }, icon('wa'), 'Escribir por WhatsApp')))
    );
  }

  const render = { reservar: renderReservar, sesiones: renderSesiones, pagos: renderPagos, datos: renderDatos };
  function renderAll() {
    renderHead();
    const open = tabs.find(t => t.getAttribute('aria-selected') === 'true')?.dataset.tab || 'reservar';
    render[open]();
    renderMobileBar();
  }

  // Al volver a la pestaña se recargan los datos (el entrenador puede haber aceptado un cambio)
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || document.querySelector('dialog[open]')) return;
    try { await NF.reload(); renderAll(); } catch (e) { /* sin conexión */ }
  });

  renderHead();
  const start = (location.hash || '').slice(1);
  openTab(render[start] ? start : 'reservar');
})();
