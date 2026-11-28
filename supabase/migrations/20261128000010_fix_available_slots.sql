-- NORDFIT · 10 · Corrección: generate_series con horas smallint era ambiguo
create or replace function public.available_slots(p_date date, p_trainer uuid default null)
returns table (slot_date date, start_hour smallint, trainer_id uuid, group_id uuid,
               capacity smallint, free smallint, mine boolean, available boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_client public.clients;
  v_plan   public.plans;
  v_dow    int := extract(isodow from p_date);
  v_lead   interval;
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
                              where b.client_id = v_client.id and b.date = p_date and b.start_hour = g.start_hour and b.status <> 'cancelled'))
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
    select p_date, h::smallint, v_tid, null::uuid, null::smallint, null::smallint,
           exists (select 1 from public.bookings b
                   where b.client_id = v_client.id and b.date = p_date and b.start_hour = h and b.status = 'scheduled'),
           (not private.is_absent(v_tid, p_date, h)
            and private.slot_ts(p_date, h) - now() >= v_lead
            and not private.trainer_busy(v_tid, p_date, h)
            and not exists (select 1 from public.bookings b
                            where b.client_id = v_client.id and b.date = p_date and b.start_hour = h and b.status <> 'cancelled'))
    from generate_series(greatest(v_shift.first_hour, v_open.first_hour)::int, least(v_shift.last_hour, v_open.last_hour)::int) as h;
end $$;
