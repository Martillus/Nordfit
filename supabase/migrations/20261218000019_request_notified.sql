-- NORDFIT · Aviso por email de solicitudes nuevas: cada solicitud se avisa una sola vez
alter table public.change_requests add column if not exists notified_at timestamptz;
comment on column public.change_requests.notified_at is 'Cuándo se avisó por email al estudio de esta solicitud.';
