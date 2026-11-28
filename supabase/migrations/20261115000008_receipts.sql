-- NORDFIT · 8 · Justificantes de pago
-- La plataforma genera un JUSTIFICANTE DE PAGO por cada bono cobrado. NO es una factura:
-- no lleva desglose de IVA ni datos fiscales. Las facturas las emite el dueño con su programa
-- de facturación o su gestor (así el sistema no actúa como software de facturación).

create table public.receipt_counters (
  year        smallint primary key,
  last_number integer not null default 0
);
comment on table public.receipt_counters is 'Último número de justificante emitido en cada año (R-2026-0001, R-2026-0002…).';

create table public.payment_receipts (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null references public.payments (id) on delete restrict,
  number      text not null unique,
  issued_at   timestamptz not null default now(),
  -- Copia de los datos en el momento del cobro: el justificante no cambia si luego se edita la ficha
  client_id   uuid not null references public.clients (id) on delete restrict,
  client_name text not null,
  plan_name   text not null,
  month       date not null,
  amount      numeric(8,2) not null,
  method      public.payment_method,
  paid_at     date not null,
  voided_at   timestamptz,
  created_at  timestamptz not null default now()
);
comment on table public.payment_receipts is 'Justificantes de pago (no son facturas). Si un pago vuelve a pendiente, su justificante se anula (voided_at), no se borra.';
create unique index payment_receipts_one_active on public.payment_receipts (payment_id) where voided_at is null;
create index payment_receipts_client on public.payment_receipts (client_id, month);

-- Al pasar un pago a «pagado» se emite su justificante; si vuelve a pendiente, se anula
create or replace function private.issue_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_year smallint;
  v_n    integer;
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then
    if not exists (select 1 from public.payment_receipts where payment_id = new.id and voided_at is null) then
      v_year := extract(year from new.paid_at);
      insert into public.receipt_counters as rc (year, last_number) values (v_year, 1)
        on conflict (year) do update set last_number = rc.last_number + 1
        returning last_number into v_n;
      insert into public.payment_receipts (payment_id, number, client_id, client_name, plan_name, month, amount, method, paid_at)
      select new.id, format('R-%s-%s', v_year, lpad(v_n::text, 4, '0')), c.id, c.full_name, p.name,
             new.month, new.amount, new.method, new.paid_at
      from public.clients c join public.plans p on p.code = c.plan_code
      where c.id = new.client_id;
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'paid' and new.status <> 'paid' then
    update public.payment_receipts set voided_at = now() where payment_id = new.id and voided_at is null;
  end if;
  return null;
end $$;
create trigger payments_issue_receipt after insert or update of status on public.payments
  for each row execute function private.issue_receipt();

-- Permisos: el cliente ve los suyos; el dueño todos; solo lectura (los emite el sistema)
alter table public.receipt_counters enable row level security;
alter table public.payment_receipts enable row level security;
revoke all on public.receipt_counters, public.payment_receipts from anon;
revoke insert, update, delete on public.payment_receipts from authenticated;
create policy "receipts: leer" on public.payment_receipts for select to authenticated using (
  (select private.is_owner()) or client_id = (select private.my_client_id())
);
