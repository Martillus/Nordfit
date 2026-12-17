-- NORDFIT · Mover una clase concreta (grupo, pareja o individual) a otro día, hora o entrenador
-- El horario fijo sigue igual: solo cambia esa sesión, para todos sus participantes a la vez.
-- Lo puede hacer el dueño o el entrenador de esa sesión.
create or replace function public.move_session(p_ids uuid[], p_date date, p_hour numeric, p_trainer uuid)
 returns integer language plpgsql security definer set search_path to '' as $function$
declare
  v_me     uuid := private.my_staff_id();
  v_dur    numeric := private.session_hours();
  v_group  uuid;
  v_keep   uuid;
  v_n      int;
begin
  if v_me is null then raise exception 'Solo para el equipo' using errcode = 'insufficient_privilege'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'No hay sesiones que mover'; end if;
  if p_hour * 2 <> trunc(p_hour * 2) then raise exception 'Las sesiones empiezan en punto o y media'; end if;
  if private.slot_ts(p_date, p_hour) <= now() then raise exception 'Esa hora ya ha pasado'; end if;

  perform 1 from public.bookings where id = any (p_ids) for update;
  if exists (select 1 from public.bookings where id = any (p_ids) and status <> 'scheduled') then
    raise exception 'Alguna de esas sesiones ya está cancelada';
  end if;
  if not private.is_owner() and exists (select 1 from public.bookings where id = any (p_ids) and trainer_id <> v_me) then
    raise exception 'Solo puedes mover tus sesiones' using errcode = 'insufficient_privilege';
  end if;

  perform private.lock_day(p_date);
  if private.is_closed(p_date) then raise exception 'El estudio está cerrado ese día'; end if;
  if private.is_absent(p_trainer, p_date, p_hour) then raise exception 'Ese entrenador no está disponible a esa hora'; end if;

  select max(group_id::text)::uuid into v_group from public.bookings where id = any (p_ids);
  -- Si la clase de grupo cae en su día, hora y entrenador de siempre, sigue siendo del grupo
  select g.id into v_keep from public.class_groups g
  where g.id = v_group and g.weekday = extract(isodow from p_date) and g.start_hour = p_hour and g.trainer_id = p_trainer;

  if exists (select 1 from public.class_groups g
             where g.active and g.trainer_id = p_trainer and g.weekday = extract(isodow from p_date)
               and abs(g.start_hour - p_hour) < v_dur and g.id is distinct from v_keep)
     or exists (select 1 from public.bookings b
                where b.trainer_id = p_trainer and b.date = p_date and b.status = 'scheduled'
                  and abs(b.start_hour - p_hour) < v_dur and not (b.id = any (p_ids))
                  and b.group_id is distinct from v_keep)
     or exists (select 1 from public.change_requests r
                where r.status = 'pending' and r.to_trainer_id = p_trainer and r.to_date = p_date
                  and abs(r.to_hour - p_hour) < v_dur and r.to_group_id is distinct from v_keep) then
    raise exception 'Ese entrenador ya tiene otra sesión a esa hora';
  end if;
  if exists (select 1 from public.bookings b
             where b.date = p_date and b.status = 'scheduled' and abs(b.start_hour - p_hour) < v_dur
               and not (b.id = any (p_ids))
               and b.client_id in (select client_id from public.bookings where id = any (p_ids))) then
    raise exception 'Algún participante ya tiene otra sesión a esa hora';
  end if;

  update public.change_requests set status = 'withdrawn'
  where status = 'pending' and booking_id = any (p_ids);

  update public.bookings
    set date = p_date, start_hour = p_hour, trainer_id = p_trainer, group_id = v_keep, moved = true
  where id = any (p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

revoke all on function public.move_session(uuid[], date, numeric, uuid) from public, anon;
grant execute on function public.move_session(uuid[], date, numeric, uuid) to authenticated;
