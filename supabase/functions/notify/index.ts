// NORDFIT · Emails desde nordfit90@gmail.com (SMTP de Gmail)
// · payment_reminder: el dueño recuerda a un cliente que tiene el pago del mes pendiente.
// · request: un cliente acaba de pedir un cambio o una clase → aviso al email del estudio.
// Secretos necesarios (Supabase → Edge Functions → Secrets):
//   GMAIL_USER (nordfit90@gmail.com) y GMAIL_APP_PASSWORD (contraseña de aplicación de Google)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const money = (n: number) => `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
const hour = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}`;
const when = (date: string, h: number) => { const d = new Date(date + 'T12:00:00'); return `${DAYS[d.getDay()]} ${d.getDate()} de ${MONTHS[d.getMonth()]} a las ${hour(Number(h))}`; };
const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const ALLOWED = [/^https:\/\/(www\.)?nordfit\.es$/, /^https:\/\/[a-z0-9-]+\.vercel\.app$/, /^https:\/\/([a-z0-9]+\.)?nordfit-994\.pages\.dev$/, /^http:\/\/localhost(:\d+)?$/];
const site = (req: Request) => { const o = req.headers.get('origin') || ''; return ALLOWED.some(r => r.test(o)) ? o : 'https://nordfit.es'; };

function layout(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#f3f3f1;font-family:Arial,Helvetica,sans-serif;color:#1d1f22">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:14px;overflow:hidden">
<tr><td style="background:#16181b;padding:20px 28px;color:#fff;font-weight:800;letter-spacing:.18em;font-size:15px">NORDFIT</td></tr>
<tr><td style="padding:28px"><h1 style="margin:0 0 16px;font-size:20px">${title}</h1>${body}</td></tr>
<tr><td style="padding:16px 28px;background:#f7f7f5;color:#8a8d91;font-size:12px">Nordfit · C. de San Nazario, 1 · 28002 Madrid · 687 38 69 17</td></tr>
</table></td></tr></table></body></html>`;
}
const button = (href: string, text: string) =>
  `<p style="margin:24px 0 8px"><a href="${href}" style="background:#16181b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700;display:inline-block">${text}</a></p>`;

// Clases del mes que cuentan (programadas + canceladas tarde), como private.month_used
async function usedIn(db: any, clientId: string, anyDate: string) {
  const start = anyDate.slice(0, 7) + '-01';
  const d = new Date(start + 'T12:00:00'); d.setMonth(d.getMonth() + 1);
  const end = d.toISOString().slice(0, 10);
  const { count } = await db.from('bookings').select('id', { count: 'exact', head: true })
    .eq('client_id', clientId).gte('date', start).lt('date', end).in('status', ['scheduled', 'late_cancelled']);
  return count ?? 0;
}

async function send(to: string, subject: string, html: string) {
  const user = Deno.env.get('GMAIL_USER') || 'nordfit90@gmail.com';
  const pass = (Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s/g, '');
  if (!pass) throw new Error('Falta configurar el correo (GMAIL_APP_PASSWORD en Supabase).');
  const smtp = new SMTPClient({ connection: { hostname: 'smtp.gmail.com', port: 465, tls: true, auth: { username: user, password: pass } } });
  try {
    await smtp.send({ from: `Nordfit <${user}>`, to, subject, html, content: 'auto' });
  } finally {
    await smtp.close();
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'Inicia sesión de nuevo.' }, 401);
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const body = await req.json();
    const { data: settings } = await db.from('settings').select('contact_email, bizum_phone, iban, bank_holder').limit(1).single();

    // ---------- Recordatorio de pago (solo el dueño) ----------
    if (body.type === 'payment_reminder') {
      const { data: staff } = await db.from('staff').select('id, role').eq('user_id', user.id).eq('active', true).maybeSingle();
      if (!staff || staff.role !== 'owner') return json({ error: 'Solo el dueño puede enviar recordatorios.' }, 403);
      const month = String(body.month || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: 'Mes no válido.' }, 400);
      const { data: c } = await db.from('clients').select('id, full_name, email, price_per_session, sessions_per_month').eq('id', body.client).maybeSingle();
      if (!c) return json({ error: 'Cliente no encontrado.' }, 404);
      if (!c.email) return json({ error: 'Este cliente no tiene email.' }, 400);
      const { data: p } = await db.from('payments').select('amount, status').eq('client_id', c.id).eq('month', month + '-01').maybeSingle();
      if (p && p.status === 'paid') return json({ error: 'Ese mes ya está pagado.' }, 400);
      const amount = p ? Number(p.amount) : Number(c.price_per_session) * Math.max(c.sessions_per_month, await usedIn(db, c.id, month + '-01'));
      const mName = MONTHS[Number(month.slice(5)) - 1];
      const first = String(c.full_name).split(' ')[0];
      const concept = `NORDFIT ${first} ${mName}`.toUpperCase();
      const html = layout(`Tu pago de ${mName} está pendiente`, `
<p style="line-height:1.55">Hola ${esc(first)},</p>
<p style="line-height:1.55">Te recordamos que el pago de <strong>${mName}</strong>${amount != null ? ` (<strong>${money(Number(amount))}</strong>)` : ''} está pendiente.</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f7f7f5;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.7">
${settings?.bizum_phone ? `<tr><td style="color:#8a8d91;padding-right:12px">Bizum</td><td><strong>${esc(settings.bizum_phone)}</strong></td></tr>` : ''}
${settings?.iban ? `<tr><td style="color:#8a8d91;padding-right:12px">Transferencia</td><td><strong>${esc(settings.iban)}</strong><br>${esc(settings.bank_holder || '')}</td></tr>` : ''}
<tr><td style="color:#8a8d91;padding-right:12px">Concepto</td><td><strong>${esc(concept)}</strong></td></tr></table>
${button(site(req) + '/cuenta.html', 'Ir a mi área')}
<p style="line-height:1.55;color:#8a8d91;font-size:13px">Si ya lo has pagado, ignora este mensaje. ¡Gracias!</p>`);
      await send(c.email, `Nordfit · Pago de ${mName} pendiente`, html);
      await db.from('payment_reminders').insert({ client_id: c.id, month: month + '-01', sent_by: staff.id });
      return json({ ok: true });
    }

    // ---------- Aviso al estudio de una solicitud nueva ----------
    if (body.type === 'request') {
      const { data: me } = await db.from('clients').select('id, partner_id').eq('user_id', user.id).maybeSingle();
      if (!me) return json({ error: 'Solo para clientes.' }, 403);
      // Se marca como avisada a la vez que se lee: cada solicitud se avisa una sola vez
      const { data: r } = await db.from('change_requests').update({ notified_at: new Date().toISOString() })
        .eq('id', body.request).in('client_id', [me.id, me.partner_id].filter(Boolean)).is('notified_at', null)
        .select('id, client_id, booking_id, from_date, from_hour, to_date, to_hour, to_trainer_id, to_group_id, note').maybeSingle();
      if (!r) return json({ ok: true, skipped: true });
      const to = settings?.contact_email;
      if (!to) return json({ ok: true, skipped: true });
      const [{ data: c }, { data: t }] = await Promise.all([
        db.from('clients').select('full_name, email, phone, sessions_per_month, price_per_session').eq('id', r.client_id).single(),
        db.from('staff').select('name').eq('id', r.to_trainer_id).maybeSingle()
      ]);
      const isChange = !!r.booking_id;
      let extra = '';
      if (!isChange) {
        const used = await usedIn(db, r.client_id, r.to_date);
        if (c && used >= c.sessions_per_month) extra = `<p style="line-height:1.55">Es una <strong>clase extra</strong> (ya ha usado su bono): si la aceptas, se suman ${money(Number(c.price_per_session))} a su pago del mes.</p>`;
      }
      const html = layout(isChange ? 'Nueva solicitud de cambio' : 'Nueva solicitud de clase', `
<p style="line-height:1.55"><strong>${esc(c?.full_name || 'Un cliente')}</strong> ${isChange ? 'pide cambiar una sesión' : 'pide una clase'}:</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f7f7f5;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.7">
${isChange ? `<tr><td style="color:#8a8d91;padding-right:12px">Sesión actual</td><td>${when(r.from_date, r.from_hour)}</td></tr>` : ''}
<tr><td style="color:#8a8d91;padding-right:12px">${isChange ? 'Nueva' : 'Clase'}</td><td><strong>${when(r.to_date, r.to_hour)}</strong>${r.to_group_id ? ' · grupo' : ''}${t?.name ? ' · con ' + esc(t.name) : ''}</td></tr>
${r.note ? `<tr><td style="color:#8a8d91;padding-right:12px">Mensaje</td><td>«${esc(r.note)}»</td></tr>` : ''}
${c?.phone ? `<tr><td style="color:#8a8d91;padding-right:12px">Teléfono</td><td>${esc(c.phone)}</td></tr>` : ''}
</table>${extra}
${button(site(req) + '/admin#solicitudes', 'Ver solicitudes')}`);
      await send(to, `Nordfit · ${isChange ? 'Cambio' : 'Clase'} pedida por ${c?.full_name || 'un cliente'}`, html);
      return json({ ok: true });
    }

    return json({ error: 'Acción no válida.' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || 'No se ha podido enviar el email.' }, 500);
  }
});
