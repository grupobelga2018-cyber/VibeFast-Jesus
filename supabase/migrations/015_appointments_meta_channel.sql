-- ============================================================
-- 015 · Citas por Messenger e Instagram
-- ------------------------------------------------------------
-- La clienta puede escribir por Messenger o Instagram además de
-- Telegram. Guardamos su ID de Meta (PSID o IGSID) aparte de
-- client_telegram_id para que los avisos le lleguen por el mismo
-- canal por el que escribió y nunca se mezclen IDs entre canales.
--
-- No toca citas existentes: solo agrega una columna vacía y amplía
-- los valores permitidos de channel. La tabla ya tiene RLS (008/012);
-- la columna nueva hereda esas políticas.
-- ============================================================

alter table public.appointments
  add column if not exists client_meta_id text;

create index if not exists appointments_client_meta_id_idx
  on public.appointments (client_meta_id);

alter table public.appointments
  drop constraint if exists appointments_channel_check;

alter table public.appointments
  add constraint appointments_channel_check
  check (channel in ('calendly', 'telegram', 'manual', 'messenger', 'instagram'));
