-- NORDFIT · 15 · Sesiones a las horas en punto y a las y media
-- Las horas pasan de número entero (9) a número con medias horas (9.0, 9.5 = 9:30).
-- Como una sesión de 9:30 se solapa con una de 9:00 y otra de 10:00, los choques ya no se
-- comprueban por hora exacta sino por solapamiento, según la duración de la sesión (settings.session_minutes).

-- ---------- Columnas: horas con medias horas ----------
alter table public.studio_hours    alter column first_hour type numeric(3,1), alter column last_hour type numeric(3,1);
alter table public.staff_shifts    alter column first_hour type numeric(3,1), alter column last_hour type numeric(3,1);
alter table public.class_groups    alter column start_hour type numeric(3,1);
alter table public.client_schedule alter column start_hour type numeric(3,1);
alter table public.staff_absences  alter column from_hour  type numeric(3,1), alter column to_hour   type numeric(3,1);
alter table public.bookings        alter column start_hour type numeric(3,1), alter column schedule_origin_hour type numeric(3,1);
alter table public.change_requests alter column from_hour  type numeric(3,1), alter column to_hour   type numeric(3,1);

-- Solo en punto o y media
alter table public.studio_hours    add constraint studio_hours_half    check (first_hour * 2 = trunc(first_hour * 2) and last_hour * 2 = trunc(last_hour * 2));
alter table public.staff_shifts    add constraint staff_shifts_half    check (first_hour * 2 = trunc(first_hour * 2) and last_hour * 2 = trunc(last_hour * 2));
alter table public.class_groups    add constraint class_groups_half    check (start_hour * 2 = trunc(start_hour * 2));
alter table public.client_schedule add constraint client_schedule_half check (start_hour * 2 = trunc(start_hour * 2));
alter table public.staff_absences  add constraint staff_absences_half  check (from_hour * 2 = trunc(from_hour * 2) and to_hour * 2 = trunc(to_hour * 2));
alter table public.bookings        add constraint bookings_half        check (start_hour * 2 = trunc(start_hour * 2));
alter table public.change_requests add constraint change_requests_half check (from_hour * 2 = trunc(from_hour * 2) and to_hour * 2 = trunc(to_hour * 2));

-- ---------- Las funciones con horas enteras se sustituyen ----------
drop function if exists public.available_slots_range(date, date, uuid);
drop function if exists public.available_slots(date, uuid);
drop function if exists public.request_change(uuid, date, int, uuid, text);
drop function if exists public.add_absence(uuid, date, boolean, int, int, text, boolean);
drop function if exists private.trainer_busy(uuid, date, int, uuid);
drop function if exists private.is_absent(uuid, date, int);
drop function if exists private.slot_ts(date, int);

-- Duración de una sesión en horas (1 con sesiones de 60 minutos)
create or replace function private.session_hours()
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select session_minutes from public.settings limit 1), 60) / 60.0
$$;

create or replace function private.slot_ts(p_date date, p_hour numeric)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select (p_date + make_time(floor(p_hour)::int, ((p_hour - floor(p_hour)) * 60)::int, 0)) at time zone private.tz()
$$;

-- Ausente si la sesión [hora, hora + duración) se solapa con la ausencia [desde, hasta)
create or replace function private.is_absent(p_staff uuid, p_date date, p_hour numeric)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff_absences a
    where a.staff_id = p_staff and a.date = p_date
      and (a.all_day or (p_hour < a.to_hour and p_hour + private.session_hours() > a.from_hour))
  )
$$;

-- Ocupado si a esa hora ya tiene (o se le ha pedido) algo que se solape
create or replace function private.trainer_busy(p_staff uuid, p_date date, p_hour numeric, p_except_request uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_groups g
                 where g.active and g.trainer_id = p_staff and g.weekday = extract(isodow from p_date)
                   and abs(g.start_hour - p_hour) < private.session_hours())
      or exists (select 1 from public.bookings b
                 where b.trainer_id = p_staff and b.date = p_date and b.group_id is null and b.status = 'scheduled'
                   and abs(b.start_hour - p_hour) < private.session_hours())
      or exists (select 1 from public.change_requests r
                 where r.status = 'pending' and r.to_trainer_id = p_staff and r.to_date = p_date and r.to_group_id is null
                   and r.id is distinct from p_except_request
                   and abs(r.to_hour - p_hour) < private.session_hours())
$$;

-- Huecos de un día para el cliente: cada media hora dentro del turno de su entrenador
create or replace function public.available_slots(p_date date, p_trainer uuid default null)
returns table (slot_date date, start_hour numeric, trainer_id uuid, group_id uuid,
               capacity smallint, free smallint, mine boolean, available boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_client public.clients;
  v_plan   public.plans;
  v_dow    int := extract(isodow from p_date);
  v_lead   interval;
  v_dur    numeric := private.session_hours();
  v_open   public.studio_hours;
  v_shift  public.staff_shifts;
  v_tid    uuid;
begin
  select * into v_client from public.clients where id = private.my_client_id();
  if not found then
    raise exception 'Solo disponible para clientes' using errcode = 'insufficient_privilege';
  end if;
  if private.is_closed(p_date) then return; end if;

  select * into v_plan from public.plans where code = v_client.plan_code;
  select make_interval(hours => min_change_hours) into v_lead from public.settings;
  select * into v_open from public.studio_hours where weekday = v_dow;

  if v_plan.is_group then
    return query
      select p_date, g.start_hour, g.trainer_id, g.id, g.capacity,
             (g.capacity - private.group_taken(g.id, p_date))::smallint,
             exists (select 1 from public.bookings b
                     where b.client_id = v_client.id and b.date = p_date and b.start_hour = g.start_hour and b.status = 'scheduled'),
             (private.slot_ts(p_date, g.start_hour) - now() >= v_lead
              and private.group_taken(g.id, p_date) < g.capacity
              and not exists (select 1 from public.bookings b
                              where b.client_id = v_client.id and b.date = p_date and b.status <> 'cancelled'
                                and abs(b.start_hour - g.start_hour) < v_dur))
      from public.class_groups g
      where g.active and g.weekday = v_dow and not private.is_absent(g.trainer_id, p_date, g.start_hour)
      order by g.start_hour;
    return;
  end if;

  v_tid := coalesce(p_trainer, v_client.trainer_id);
  select * into v_shift from public.staff_shifts s
    where s.staff_id = v_tid and s.weekday = v_dow
      and exists (select 1 from public.staff st where st.id = v_tid and st.active);
  if not found then return; end if;

  return query
    select p_date, h, v_tid, null::uuid, null::smallint, null::smallint,
           exists (select 1 from public.bookings b
                   where b.client_id = v_client.id and b.date = p_date and b.start_hour = h and b.status = 'scheduled'),
           (not private.is_absent(v_tid, p_date, h)
            and private.slot_ts(p_date, h) - now() >= v_lead
            and not private.trainer_busy(v_tid, p_date, h)
            and not exists (select 1 from public.bookings b
                            where b.client_id = v_client.id and b.date = p_date and b.status <> 'cancelled'
                              and abs(b.start_hour - h) < v_dur))
    from generate_series(greatest(v_shift.first_hour, v_open.first_hour), least(v_shift.last_hour, v_open.last_hour), 0.5::numeric) as h;
end $$;

create or replace function public.available_slots_range(p_from date, p_to date, p_trainer uuid default null)
returns table (slot_date date, start_hour numeric, trainer_id uuid, group_id uuid,
               capacity smallint, free smallint, mine boolean, available boolean)
language plpgsql stable security definer set search_path = '' as $$
declare d date;
begin
  if p_to < p_from or p_to - p_from > 62 then raise exception 'Rango de fechas no válido'; end if;
  for d in select gs::date from generate_series(p_from, p_to, interval '1 day') gs loop
    return query select * from public.available_slots(d, p_trainer);
  end loop;
end $$;

create or replace function public.request_change(p_booking uuid, p_date date, p_hour numeric,
                                                 p_trainer uuid default null, p_note text default '')
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_client uuid := private.my_client_id();
  b        public.bookings;
  s        record;
  v_plan   public.plans;
  v_id     uuid;
begin
  if v_client is null then
    raise exception 'Solo disponible para clientes' using errcode = 'insufficient_privilege';
  end if;
  perform private.lock_day(p_date);

  if p_booking is not null then
    select * into b from public.bookings where id = p_booking and client_id = v_client for update;
    if not found then raise exception 'Sesión no encontrada'; end if;
    if b.status <> 'scheduled' or private.slot_ts(b.date, b.start_hour) <= now() then
      raise exception 'Esta sesión ya no se puede cambiar';
    end if;
    if exists (select 1 from public.change_requests where booking_id = p_booking and status = 'pending') then
      raise exception 'Ya tienes un cambio pendiente para esa sesión';
    end if;
  else
    select p.* into v_plan from public.plans p join public.clients c on c.plan_code = p.code where c.id = v_client;
    if private.month_used(v_client, p_date)
       + (select count(*) from public.change_requests r
          where r.client_id = v_client and r.booking_id is null and r.status = 'pending'
            and date_trunc('month', r.to_date) = date_trunc('month', p_date)) >= v_plan.sessions_per_month then
      raise exception 'Ya tienes todas las sesiones de ese mes';
    end if;
  end if;

  select * into s from public.available_slots(p_date, p_trainer) a where a.start_hour = p_hour limit 1;
  if not found or not s.available then
    raise exception 'Ese hueco ya no está libre. Elige otro.';
  end if;

  insert into public.change_requests (client_id, booking_id, from_date, from_hour, from_trainer_id,
                                      to_date, to_hour, to_trainer_id, to_group_id, approver_id, note)
  values (v_client, b.id, b.date, b.start_hour, b.trainer_id,
          p_date, p_hour, s.trainer_id, s.group_id, coalesce(b.trainer_id, s.trainer_id), coalesce(p_note, ''))
  returning id into v_id;
  return v_id;
end $$;

-- Ausencia: cancela sin coste las sesiones que se solapen con ella
create or replace function public.add_absence(p_staff uuid, p_date date, p_all_day boolean,
                                              p_from numeric default null, p_to numeric default null,
                                              p_reason text default '', p_cancel_bookings boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me  uuid := private.my_staff_id();
  v_dur numeric := private.session_hours();
  v_id  uuid;
  v_n   int := 0;
begin
  if v_me is null or not (private.is_owner() or p_staff = v_me) then
    raise exception 'Sin permiso' using errcode = 'insufficient_privilege';
  end if;
  perform private.lock_day(p_date);
  insert into public.staff_absences (staff_id, date, all_day, from_hour, to_hour, reason, created_by)
  values (p_staff, p_date, p_all_day,
          case when p_all_day then null else p_from end,
          case when p_all_day then null else p_to end,
          coalesce(p_reason, ''), v_me)
  returning id into v_id;

  if p_cancel_bookings then
    with upd as (
      update public.bookings set status = 'cancelled'
      where trainer_id = p_staff and date = p_date and status = 'scheduled'
        and (p_all_day or (start_hour < p_to and start_hour + v_dur > p_from))
      returning id
    ), rej as (
      update public.change_requests
        set status = 'rejected', decision_note = 'El entrenador no está ese día', decided_by = v_me, decided_at = now()
      where status = 'pending'
        and (booking_id in (select id from upd)
             or (to_trainer_id = p_staff and to_date = p_date and (p_all_day or (to_hour < p_to and to_hour + v_dur > p_from))))
      returning 1
    )
    select count(*) into v_n from upd;
  end if;
  return jsonb_build_object('id', v_id, 'cancelled', v_n);
end $$;

-- Horario fijo: el hueco no puede solaparse con el de otro cliente ni con un grupo del mismo entrenador
create or replace function public.set_client_schedule(p_client uuid, p_slots jsonb)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ids   uuid[];
  v_me    uuid := private.my_staff_id();
  v_today date := private.local_today();
  v_dur   numeric := private.session_hours();
  x       record;
  v_made  int := 0;
  v_id    uuid;
begin
  if not private.is_owner() then raise exception 'Solo el dueño' using errcode = 'insufficient_privilege'; end if;
  select array_remove(array[c.id, c.partner_id], null) into v_ids from public.clients c where c.id = p_client;
  if v_ids is null then raise exception 'Cliente no encontrado'; end if;

  for x in select * from jsonb_to_recordset(coalesce(p_slots, '[]'::jsonb))
           as t(weekday int, start_hour numeric, trainer_id uuid, group_id uuid)
  loop
    if x.start_hour * 2 <> trunc(x.start_hour * 2) then
      raise exception 'Las sesiones empiezan en punto o y media';
    end if;
    if x.group_id is null and (
         exists (select 1 from public.client_schedule s
                 where s.trainer_id = x.trainer_id and s.weekday = x.weekday and s.group_id is null
                   and abs(s.start_hour - x.start_hour) < v_dur and not (s.client_id = any (v_ids)))
         or exists (select 1 from public.class_groups g
                    where g.active and g.trainer_id = x.trainer_id and g.weekday = x.weekday
                      and abs(g.start_hour - x.start_hour) < v_dur)) then
      raise exception 'El hueco del día % a las % ya lo tiene otro cliente o un grupo',
        x.weekday, to_char(make_time(floor(x.start_hour)::int, ((x.start_hour - floor(x.start_hour)) * 60)::int, 0), 'HH24:MI');
    end if;
  end loop;

  delete from public.client_schedule where client_id = any (v_ids);
  insert into public.client_schedule (client_id, weekday, start_hour, trainer_id, group_id)
  select cid, t.weekday, t.start_hour, t.trainer_id, t.group_id
  from unnest(v_ids) as cid
  cross join jsonb_to_recordset(coalesce(p_slots, '[]'::jsonb)) as t(weekday int, start_hour numeric, trainer_id uuid, group_id uuid);

  update public.change_requests
    set status = 'rejected', decision_note = 'Horario cambiado', decided_by = v_me, decided_at = now()
  where status = 'pending' and booking_id in (
    select id from public.bookings
    where client_id = any (v_ids) and source = 'schedule' and not moved and status = 'scheduled' and date > v_today);
  delete from public.bookings
  where client_id = any (v_ids) and source = 'schedule' and not moved and status = 'scheduled' and date > v_today;

  foreach v_id in array v_ids loop
    v_made := v_made
      + public.generate_month_sessions(v_today, v_id, v_today + 1)
      + public.generate_month_sessions((date_trunc('month', v_today) + interval '1 month')::date, v_id, v_today + 1);
  end loop;
  return v_made;
end $$;

-- ---------- Permisos ----------
revoke all on function private.session_hours(), private.slot_ts(date, numeric), private.is_absent(uuid, date, numeric),
  private.trainer_busy(uuid, date, numeric, uuid) from public, anon;
revoke all on function public.available_slots(date, uuid), public.available_slots_range(date, date, uuid),
  public.request_change(uuid, date, numeric, uuid, text), public.add_absence(uuid, date, boolean, numeric, numeric, text, boolean)
  from public, anon;
grant execute on function public.available_slots(date, uuid), public.available_slots_range(date, date, uuid),
  public.request_change(uuid, date, numeric, uuid, text), public.add_absence(uuid, date, boolean, numeric, numeric, text, boolean)
  to authenticated;
