-- 016 · Canal "web" para las citas de la página de reservas propia (/reservar).
-- Sustituye a Calendly como forma de agendar en línea. Solo amplía la lista de
-- canales permitidos; no toca filas ni las políticas RLS de appointments.

alter table public.appointments drop constraint if exists appointments_channel_check;
alter table public.appointments add constraint appointments_channel_check
  check (channel in ('calendly', 'telegram', 'manual', 'messenger', 'instagram', 'web'));
