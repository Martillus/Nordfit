/* NORDFIT — datos reales en Supabase
   Misma interfaz que la maqueta (window.NF): las lecturas son síncronas sobre
   una copia en memoria que se carga al entrar; cada cambio se guarda en la base
   de datos (que aplica las reglas y los permisos) y después se vuelve a cargar.
   Diferencias con la base de datos que se resuelven aquí:
   · días de la semana: la base usa ISO (1 = lunes … 7 = domingo), la interfaz 0 = domingo
   · meses: la base guarda el día 1 (2026-11-01), la interfaz usa '2026-11'
   · parejas: la base tiene una sesión por persona; la interfaz las junta en una */
window.NF = (() => {
  const cfg = window.NF_CONFIG;
  const sb = window.supabase.createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'nf-auth' }
  });

  const METHODS = { bizum: 'Bizum', transfer: 'Transferencia', cash: 'Efectivo' };

  /* ---------------- Fechas ---------------- */
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ym = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const addMonths = (s, n) => { const d = parse(s); d.setMonth(d.getMonth() + n); return ym(d); };
  // Las horas pueden ser en punto o y media: 9 = 9:00, 9.5 = 9:30
  const at = (date, h) => { const d = parse(date); d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0); return d; };
  const today = () => ymd(new Date());
  const thisMonth = () => ym(new Date());
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const monthName = m => MONTHS[parse(m).getMonth()];
  const monthLabel = m => `${monthName(m)} ${parse(m).getFullYear()}`;
  const dayLabel = s => { const d = parse(s); return `${DAYS[d.getDay()]} ${d.getDate()} de ${MONTHS[d.getMonth()]}`; };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const hourLabel = h => `${pad(Math.floor(h))}:${pad(Math.round((h % 1) * 60))}`;
  // Horas de inicio posibles entre dos horas, cada media hora (ambas incluidas)
  const halfSteps = (from, to) => { const out = []; for (let x = from; x <= to + 1e-9; x += 0.5) out.push(x); return out; };
  // Clave para ordenar por fecha y hora (las medias horas no ordenan bien como texto)
  const tkey = (date, h) => date + pad(Math.round(h * 2));
  const money = n => `${Number(n).toLocaleString('es-ES')} €`;
  const initials = n => n.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
  const toJsDow = iso => iso % 7;
  const toIsoDow = js => (js === 0 ? 7 : js);
  const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

  /* ---------------- Errores ----------------
     Los mensajes de las reglas de la base de datos ya vienen en castellano */
  function friendly(e) {
    const code = e && e.code;
    const msg = (e && e.message) || '';
    if (code === '23505') return msg.includes('email') ? 'Ya hay alguien con ese email.' : 'Eso ya existe.';
    if (code === '42501') return 'No tienes permiso para hacer esto.';
    if (/fetch|network|Failed to/i.test(msg)) return 'No hay conexión. Revisa internet e inténtalo de nuevo.';
    return msg || 'No se ha podido guardar. Inténtalo de nuevo.';
  }
  async function q(req) {
    const { data, error } = await req;
    if (error) throw error;
    return data;
  }
  // La API devuelve como mucho 1.000 filas por consulta: se piden por páginas
  async function all(build) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = await q(build().range(from, from + 999));
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }

  /* ---------------- Estado ---------------- */
  const api = { TRAINERS: [], PLANS: {}, STUDIO: {}, SHIFTS: {}, BANK: {}, CANCEL_HOURS: 24, MIN_CHANGE_HOURS: 24, SESSION_HOURS: 1 };
  let me = null;      // quién ha entrado
  let mem = null;     // copia en memoria de lo que puede ver
  let staffById = {};
  let slotCache = {};  // huecos libres por mes y entrenador (área de clientes)

  const BOOKING_STATUS = { scheduled: 'ok', cancelled: 'cancelled', late_cancelled: 'late' };

  async function load() {
    const since = addMonths(thisMonth(), -6) + '-01';
    const isStaff = me && me.kind === 'staff';
    const isOwner = isStaff && me.role === 'owner';
    const isClient = me && me.kind === 'client';
    const [settings, plans, staff, hours, shifts, groups, clients, sched, closures, absences, bookings, payments, requests, reminders, receipts] = await Promise.all([
      q(sb.from('settings').select('*').maybeSingle()),
      q(sb.from('plans').select('*').order('sort_order')),
      q(sb.from('staff').select('id, name, role, title, active').order('role').order('name')),
      q(sb.from('studio_hours').select('*')),
      q(sb.from('staff_shifts').select('*')),
      q(sb.from('class_groups').select('*').eq('active', true)),
      all(() => sb.from('clients').select('*').order('full_name')),
      all(() => sb.from('client_schedule').select('*')),
      q(sb.from('closures').select('*').gte('date', since)),
      isStaff ? q(sb.from('staff_absences').select('*').gte('date', since)) : Promise.resolve([]),
      all(() => sb.from('bookings').select('*').gte('date', since).order('date').order('start_hour')),
      all(() => sb.from('payments').select('*').gte('month', addMonths(thisMonth(), -12) + '-01')),
      all(() => sb.from('change_requests').select('*').or(`status.eq.pending,created_at.gte.${since}`)),
      isOwner ? q(sb.from('payment_reminders').select('*')) : Promise.resolve([]),
      isClient ? q(sb.from('payment_receipts').select('*').is('voided_at', null)) : Promise.resolve([])
    ]);
    slotCache = {};

    staffById = Object.fromEntries(staff.map(s => [s.id, { id: s.id, name: s.name, role: s.role, title: s.title, active: s.active, slug: slug(s.name) }]));
    api.TRAINERS = staff.filter(s => s.active).map(s => staffById[s.id]);
    api.PLANS = Object.fromEntries(plans.map(p => [p.code, {
      id: p.code, name: p.name, short: p.short_name, price: Number(p.monthly_price),
      single: p.single_price == null ? null : Number(p.single_price), perClass: Number(p.single_price || 0), sessions: p.sessions_per_month, isGroup: p.is_group
    }]));
    api.STUDIO = {};
    hours.forEach(x => { api.STUDIO[toJsDow(x.weekday)] = [x.first_hour, x.last_hour]; });
    api.SHIFTS = Object.fromEntries(staff.map(s => [s.id, {}]));
    shifts.forEach(x => { (api.SHIFTS[x.staff_id] = api.SHIFTS[x.staff_id] || {})[toJsDow(x.weekday)] = [x.first_hour, x.last_hour]; });
    api.BANK = { holder: settings?.bank_holder || '', iban: settings?.iban || '', bizum: settings?.bizum_phone || '' };
    api.CANCEL_HOURS = settings?.cancel_hours ?? 24;
    api.MIN_CHANGE_HOURS = settings?.min_change_hours ?? 24;
    api.SESSION_HOURS = (settings?.session_minutes ?? 60) / 60;

    const schedBy = {};
    sched.forEach(s => (schedBy[s.client_id] = schedBy[s.client_id] || []).push({
      dow: toJsDow(s.weekday), h: s.start_hour, trainer: s.trainer_id, group: s.group_id || undefined
    }));
    const cl = clients.map(c => ({
      id: c.id, name: c.full_name, email: c.email || '', phone: c.phone || '', plan: c.plan_code,
      price: Number(c.price_per_session), sessions: c.sessions_per_month, access: c.has_access,
      injuries: c.injuries || '', goals: c.goals || '', trainer: c.trainer_id,
      partner: c.partner_id, method: c.preferred_method, since: c.start_date, active: c.active, notes: c.notes || '',
      hasAccount: !!c.user_id,
      schedule: (schedBy[c.id] || []).sort((a, b) => ((a.dow + 6) % 7) - ((b.dow + 6) % 7) || a.h - b.h)
    }));
    const clientById = Object.fromEntries(cl.map(c => [c.id, c]));

    // Una sesión por persona en la base → una sesión con los dos en la interfaz (parejas)
    const merged = [];
    const pairs = new Map();
    bookings.forEach(r => {
      const c = clientById[r.client_id];
      const key = !r.group_id && c && c.partner
        ? [r.date, r.start_hour, r.trainer_id, r.status, [r.client_id, c.partner].sort().join()].join('|') : null;
      if (key && pairs.has(key)) { const b = pairs.get(key); b.clients.push(r.client_id); b.ids.push(r.id); return; }
      const b = {
        id: r.id, ids: [r.id], date: r.date, h: r.start_hour, trainer: r.trainer_id, kind: r.plan_code,
        group: r.group_id, clients: [r.client_id], status: BOOKING_STATUS[r.status],
        sched: r.source === 'schedule', moved: r.moved, source: r.source, created: (r.created_at || '').slice(0, 10)
      };
      if (key) pairs.set(key, b);
      merged.push(b);
    });

    mem = {
      clients: cl,
      groups: groups.map(g => ({ id: g.id, name: g.name || '', dow: toJsDow(g.weekday), h: g.start_hour, trainer: g.trainer_id, cap: g.capacity })),
      closures: closures.map(x => ({ id: x.id, date: x.date, reason: x.reason })),
      absences: absences.map(a => ({ id: a.id, trainer: a.staff_id, date: a.date, allDay: a.all_day, from: a.from_hour, to: a.to_hour, reason: a.reason })),
      bookings: merged,
      payments: payments.map(p => ({
        id: p.id, client: p.client_id, month: p.month.slice(0, 7), amount: Number(p.amount), status: p.status,
        method: p.method || (clientById[p.client_id] || {}).method || 'transfer', paidAt: p.paid_at, note: p.note || '',
        promised: p.status === 'pending' && !!p.client_notified_at, notifiedAt: p.client_notified_at
      })),
      requests: requests.map(r => ({
        id: r.id, client: r.client_id, booking: r.booking_id, kind: (clientById[r.client_id] || {}).plan,
        from: r.from_date ? { date: r.from_date, h: r.from_hour, trainer: r.from_trainer_id } : null,
        to: { date: r.to_date, h: r.to_hour, trainer: r.to_trainer_id, group: r.to_group_id },
        approver: r.approver_id, status: r.status, note: r.note || '', decisionNote: r.decision_note || '',
        created: r.created_at, decidedAt: r.decided_at, decidedBy: r.decided_by
      })),
      reminders: reminders.map(x => ({ client: x.client_id, month: x.month.slice(0, 7), at: x.sent_at })),
      receipts: receipts.map(x => ({
        id: x.id, payment: x.payment_id, number: x.number, issuedAt: x.issued_at, clientName: x.client_name,
        planName: x.plan_name, month: x.month.slice(0, 7), amount: Number(x.amount), method: x.method, paidAt: x.paid_at
      }))
    };
    return mem;
  }
  const db = () => mem;

  /* ---------------- Sesión ---------------- */
  async function identify(user) {
    me = null;
    if (!user) return null;
    const s = await q(sb.from('staff').select('id, name, role, title, active').eq('user_id', user.id).maybeSingle());
    if (s && s.active) {
      me = { kind: 'staff', role: s.role, trainer: s.id, name: s.name, title: s.title, email: user.email, initials: initials(s.name) };
    } else {
      const c = await q(sb.from('clients').select('id, full_name, active').eq('user_id', user.id).maybeSingle());
      if (c && c.active) me = { kind: 'client', role: 'client', id: c.id, name: c.full_name, email: user.email, initials: initials(c.full_name) };
    }
    try {
      if (me) localStorage.setItem('nf-who', JSON.stringify({ role: me.kind === 'client' ? 'client' : 'staff', initials: me.initials }));
      else localStorage.removeItem('nf-who');
      window.dispatchEvent(new Event('nf-session'));
    } catch (e) { /* sin almacenamiento */ }
    if (me) await load();
    return me;
  }
  // Al abrir la página: recupera la sesión guardada, si la hay
  async function init() {
    const { data } = await sb.auth.getSession();
    return identify(data.session && data.session.user);
  }
  const session = {
    get: () => (me && me.kind === 'client' ? me : null),
    admin: () => (me && me.kind === 'staff' ? me : null),
    async loginAdmin(email, pass) {
      const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password: pass });
      if (error) return { error: /invalid/i.test(error.message) ? 'Email o contraseña incorrectos.' : friendly(error) };
      const m = await identify(data.user);
      if (!m || m.kind !== 'staff') {
        await sb.auth.signOut(); me = null; mem = null;
        return { error: 'Esta cuenta no tiene acceso al panel.' };
      }
      return { ok: true, me: m };
    },
    async logout() {
      await sb.auth.signOut();
      me = null; mem = null;
      try { localStorage.removeItem('nf-who'); } catch (e) { /* sin almacenamiento */ }
    },
    // Clientes: enlace de acceso por email. Solo se crea la cuenta si el email está dado de alta
    // (lo comprueba el hook «Before User Created» de Supabase)
    async sendLink(email) {
      const redirect = new URL('cuenta.html', window.location.href).href;
      const { error } = await sb.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, emailRedirectTo: redirect } });
      if (!error) return { ok: true };
      if (error.status === 403 || /no está registrado|not allowed|signups/i.test(error.message)) return { unknown: true };
      if (error.status === 429 || /rate limit|only request this after/i.test(error.message)) return { error: 'Has pedido varios enlaces seguidos. Espera unos minutos y vuelve a intentarlo.' };
      return { error: friendly(error) };
    },
    async changePassword(pw) {
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) throw new Error(/should be different/i.test(error.message) ? 'La contraseña nueva tiene que ser distinta de la actual.' : friendly(error));
    }
  };
  session.logoutAdmin = session.logout;

  /* ---------------- Consultas (síncronas) ---------------- */
  const client = id => mem.clients.find(c => c.id === id);
  const trainer = id => staffById[id];
  const closure = date => mem.closures.find(x => x.date === date);
  const isOpen = date => !!api.STUDIO[parse(date).getDay()] && !closure(date);
  const absences = () => mem.absences;
  const absencesOn = (date, tid) => mem.absences.filter(b => b.date === date && (!tid || b.trainer === tid));
  const overlaps = (a, b) => Math.abs(a - b) < api.SESSION_HOURS;
  const inAbsence = (b, h) => b.allDay || (h < b.to && h + api.SESSION_HOURS > b.from);
  const isAbsent = (tid, date, h) => absencesOn(date, tid).some(b => inAbsence(b, h));
  const counts = b => b.status === 'ok' || b.status === 'late';
  const payment = (clientId, month) => mem.payments.find(p => p.client === clientId && p.month === month) || null;
  const bookingsOf = clientId => mem.bookings.filter(b => b.clients.includes(clientId))
    .sort((a, b) => tkey(a.date, a.h).localeCompare(tkey(b.date, b.h)));
  // Importe del bono: precio por clase × clases al mes. El del mes suma además las clases
  // extra (las que pasan del bono): precio por clase × el mayor de (bono, clases del mes)
  const monthly = c => Math.round(c.price * c.sessions * 100) / 100;
  const monthAmount = (c, used) => Math.round(c.price * Math.max(c.sessions, used) * 100) / 100;
  function usage(clientId, month) {
    const c = client(clientId);
    const p = payment(clientId, month);
    const used = mem.bookings.filter(b => b.clients.includes(clientId) && b.date.startsWith(month) && counts(b)).length;
    const due = monthAmount(c, used);
    const paid = !!p && p.status === 'paid';
    return {
      paid, promised: !!p && p.promised, canBook: true, payment: p,
      total: c.sessions, used, left: Math.max(0, c.sessions - used), extra: Math.max(0, used - c.sessions),
      bono: monthly(c), price: paid ? p.amount : due,
      // Si pagó y después cogió más clases, lo que falta por cobrar
      owed: paid ? Math.max(0, Math.round((due - p.amount) * 100) / 100) : 0
    };
  }
  const pendingTo = (date, h, exceptId) => mem.requests.filter(r => r.status === 'pending' && r.id !== exceptId && r.to.date === date && r.to.h === h);
  // Ocupado si ya tiene a esa hora algo que se solape (grupo, sesión o cambio pendiente)
  function trainerBusy(tid, date, h, exceptReq) {
    const dow = parse(date).getDay();
    if (mem.groups.some(g => g.dow === dow && g.trainer === tid && overlaps(g.h, h))) return true;
    if (mem.requests.some(r => r.status === 'pending' && r.id !== exceptReq && r.to.date === date && r.to.trainer === tid && !r.to.group && overlaps(r.to.h, h))) return true;
    return mem.bookings.some(b => b.trainer === tid && b.date === date && !b.group && b.status === 'ok' && overlaps(b.h, h));
  }
  const groupTaken = (date, h, exceptReq) =>
    mem.bookings.filter(b => b.group && b.date === date && b.h === h && b.status === 'ok').length
    + pendingTo(date, h, exceptReq).filter(r => r.to.group).length;
  const requestFor = bookingId => mem.requests.find(r => r.status === 'pending' && r.booking &&
    (r.booking === bookingId || (mem.bookings.find(b => b.id === bookingId) || { ids: [] }).ids.includes(r.booking))) || null;
  const requestsFor = trainerId => mem.requests.filter(r => r.status === 'pending' && (!trainerId || r.approver === trainerId))
    .sort((a, b) => tkey(a.to.date, a.to.h).localeCompare(tkey(b.to.date, b.to.h)));
  const lastReminder = (clientId, month) => {
    const r = mem.reminders.filter(x => x.client === clientId && x.month === month).sort((a, b) => a.at.localeCompare(b.at));
    return r.length ? r[r.length - 1].at : null;
  };
  const cancelInfo = b => {
    const hours = (at(b.date, b.h).getTime() - Date.now()) / 3600e3;
    return { hours, late: hours < api.CANCEL_HOURS, past: hours <= 0 };
  };
  const receiptFor = paymentId => mem.receipts.find(r => r.payment === paymentId) || null;
  // Huecos libres: los calcula la base de datos (ve las sesiones de todos, el cliente solo las suyas)
  const slotKey = (month, trainerId) => month + '|' + (trainerId || '');
  const slotsReady = (month, trainerId) => !!slotCache[slotKey(month, trainerId)];
  async function loadSlots(month, trainerId) {
    const c = me && me.kind === 'client' ? client(me.id) : null;
    if (!c) return [];
    const from = month < thisMonth() ? today() : (month === thisMonth() ? today() : month + '-01');
    const last = ymd(new Date(parse(month).getFullYear(), parse(month).getMonth() + 1, 0));
    const group = api.PLANS[c.plan].isGroup;
    const rows = from > last ? [] : await q(sb.rpc('available_slots_range', { p_from: from, p_to: last, p_trainer: group ? null : (trainerId || c.trainer) }));
    slotCache[slotKey(month, trainerId)] = rows.map(r => ({
      date: r.slot_date, h: r.start_hour, trainer: r.trainer_id, kind: group ? 'grupo' : c.plan, group: r.group_id,
      free: r.free, cap: r.capacity, mine: r.mine, away: false, ok: r.available
    }));
    return slotCache[slotKey(month, trainerId)];
  }
  const slots = (clientId, date, trainerId) => (slotCache[slotKey(date.slice(0, 7), trainerId)] || []).filter(x => x.date === date);
  const affectedBy = date => mem.bookings.filter(b => b.date === date && b.status === 'ok');
  const affectedByAbsence = f => mem.bookings.filter(b => b.date === f.date && b.trainer === f.trainer && b.status === 'ok' && inAbsence(f, b.h));

  /* ---------------- Cambios (asíncronos) ----------------
     Cada cambio se guarda y después se recarga todo: así la pantalla siempre
     muestra lo que hay de verdad en la base de datos */
  async function save(task) {
    try {
      const r = await task();
      await load();
      return r;
    } catch (e) {
      try { await load(); } catch (_) { /* sin conexión */ }
      throw new Error(friendly(e));
    }
  }
  const rpc = (fn, args) => q(sb.rpc(fn, args));
  const uid = async () => (await sb.auth.getUser()).data.user?.id || null;

  // Pagos
  const setPayment = (id, f) => save(() => q(sb.from('payments').update({
    status: f.status, method: f.method, amount: f.amount, note: f.note || '',
    paid_at: f.status === 'paid' ? (f.paidAt || today()) : null
  }).eq('id', id)));
  async function addPayment(clientId, month) {
    const c = client(clientId);
    await save(() => q(sb.from('payments').insert({ client_id: clientId, month: month + '-01', amount: usage(clientId, month).price })));
    return payment(clientId, month);
  }
  async function ensureMonth(month) {
    const rows = mem.clients.filter(c => c.active && c.since.slice(0, 7) <= month && !payment(c.id, month))
      .map(c => ({ client_id: c.id, month: month + '-01', amount: usage(c.id, month).price }));
    if (!rows.length) return 0;
    await save(() => q(sb.from('payments').upsert(rows, { onConflict: 'client_id,month', ignoreDuplicates: true })));
    return rows.length;
  }
  // Mantenimiento: sesiones del mes actual y del siguiente y cargos del mes (también lo hace la tarea diaria)
  const ensureMonths = () => save(() => rpc('ensure_months'));
  // Emails (función «notify» de Supabase, envía desde el Gmail del estudio)
  async function notify(body) {
    const { data, error } = await sb.functions.invoke('notify', { body });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); msg = j.error || msg; } catch (e) { /* sin detalle */ }
      throw new Error(msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }
  // Recordatorio de pago por email al cliente (queda apuntado en payment_reminders)
  const remind = (clientId, month) => save(() => notify({ type: 'payment_reminder', client: clientId, month }));

  // Clientes
  async function saveClient(f) {
    const row = {
      full_name: f.name, email: f.access ? f.email : null, phone: f.phone || null, plan_code: f.plan, trainer_id: f.trainer || null,
      preferred_method: f.method, notes: f.notes || '', injuries: f.injuries || '', goals: f.goals || '',
      price_per_session: f.price, sessions_per_month: f.sessions, has_access: f.access
    };
    if ('partner' in f) row.partner_id = f.partner || null;
    if (f.id) {
      if ('active' in f) row.active = f.active;
      await save(() => q(sb.from('clients').update(row).eq('id', f.id)));
      return client(f.id);
    }
    const created = await save(() => q(sb.from('clients').insert(row).select('id').single()));
    return client(created.id);
  }
  // Borra al cliente y todo lo suyo (sesiones, pagos, justificantes y su cuenta de acceso)
  const deleteClient = clientId => save(() => rpc('delete_client', { p_client: clientId }));
  const setSchedule = (clientId, schedule) => save(() => rpc('set_client_schedule', {
    p_client: clientId,
    p_slots: schedule.map(x => ({ weekday: toIsoDow(x.dow), start_hour: x.h, trainer_id: x.trainer, group_id: x.group || null }))
  }));

  // Agenda
  const adminCancel = bookingId => save(() => rpc('cancel_booking', { p_booking: bookingId }));
  async function adminBook(clientId, date, h, trainerId) {
    const c = client(clientId);
    const dow = parse(date).getDay();
    const g = api.PLANS[c.plan].isGroup ? mem.groups.find(x => x.dow === dow && x.h === h && x.trainer === trainerId) : null;
    const ids = !g && c.partner ? [c.id, c.partner] : [c.id];
    const by = await uid();
    return save(() => q(sb.from('bookings').insert(ids.map(id => ({
      client_id: id, date, start_hour: h, trainer_id: trainerId, plan_code: client(id)?.plan || c.plan,
      group_id: g ? g.id : null, source: 'admin', created_by: by
    })))));
  }
  // Mover una sesión concreta (todos sus participantes) a otro día, hora o entrenador
  const moveSession = (ids, date, h, trainerId) => save(() => rpc('move_session', { p_ids: ids, p_date: date, p_hour: h, p_trainer: trainerId }));
  async function decideRequest(reqId, accept) {
    try {
      await save(() => rpc('decide_request', { p_request: reqId, p_accept: accept, p_note: '' }));
      return { ok: true };
    } catch (e) { return { error: e.message }; }
  }

  // Calendario
  async function toggleClosure(date, reason) {
    const ex = closure(date);
    if (ex) { await save(() => q(sb.from('closures').delete().eq('id', ex.id))); return false; }
    await save(() => rpc('set_closure', { p_date: date, p_reason: reason || 'Cerrado', p_cancel_bookings: true }));
    return true;
  }
  const addAbsence = f => save(() => rpc('add_absence', {
    p_staff: f.trainer, p_date: f.date, p_all_day: !!f.allDay,
    p_from: f.allDay ? null : f.from, p_to: f.allDay ? null : f.to, p_reason: f.reason || '', p_cancel_bookings: true
  }));
  const removeAbsence = id => save(() => q(sb.from('staff_absences').delete().eq('id', id)));
  async function saveGroup(g) {
    const row = { name: g.name || '', weekday: toIsoDow(g.dow), start_hour: g.h, trainer_id: g.trainer, capacity: g.cap };
    if (g.id) { await save(() => q(sb.from('class_groups').update(row).eq('id', g.id))); return g.id; }
    const created = await save(() => q(sb.from('class_groups').insert(row).select('id').single()));
    return created.id;
  }
  // Quitar un grupo: deja de ofrecerse y sale del horario fijo de sus alumnos; las sesiones ya creadas se mantienen
  const removeGroup = id => save(async () => {
    await q(sb.from('client_schedule').delete().eq('group_id', id));
    await q(sb.from('class_groups').update({ active: false }).eq('id', id));
  });

  // Área de clientes
  async function requestChange(clientId, bookingId, to, note) {
    try {
      const c = client(clientId);
      const id = await save(() => rpc('request_change', {
        p_booking: bookingId, p_date: to.date, p_hour: to.h,
        p_trainer: api.PLANS[c.plan].isGroup ? null : to.trainer, p_note: note || ''
      }));
      // Aviso por email al estudio; si falla, la solicitud ya está hecha igualmente
      if (id) notify({ type: 'request', request: id }).catch(e => console.warn('Aviso por email no enviado:', e.message));
      return { ok: true };
    } catch (e) { return { error: e.message }; }
  }
  const cancelRequest = reqId => save(() => rpc('withdraw_request', { p_request: reqId }));
  const cancel = bookingId => save(() => rpc('cancel_booking', { p_booking: bookingId }));
  const pay = (clientId, month, method) => save(() => rpc('notify_payment', { p_month: month + '-01', p_method: method }));
  const updateProfile = (clientId, f) => save(() => rpc('update_my_profile', { p_phone: f.phone || '' }));

  // Recarga cuando la pestaña vuelve a estar visible (otra persona puede haber cambiado algo)
  const reload = () => (me ? load() : Promise.resolve(null));

  return Object.assign(api, {
    sb, METHODS, init, reload, db, session,
    ymd, ym, parse, addDays, addMonths, at, today, thisMonth, monthName, monthLabel, dayLabel, hourLabel, halfSteps, overlaps, cap, money, initials, DAYS, MONTHS,
    client, monthly, monthAmount, trainer, closure, isOpen, absences, absencesOn, isAbsent, payment, bookingsOf, usage, groupTaken, trainerBusy, counts,
    requestFor, requestsFor, lastReminder, affectedBy, affectedByAbsence, cancelInfo, receiptFor, slots, slotsReady, loadSlots,
    requestChange, cancelRequest, cancel, pay, updateProfile,
    setPayment, addPayment, ensureMonth, ensureMonths, remind, saveClient, deleteClient, setSchedule,
    adminCancel, adminBook, moveSession, decideRequest, toggleClosure, addAbsence, removeAbsence, saveGroup, removeGroup
  });
})();
