-- Ejecutar una vez en Supabase SQL Editor después de guardar los secretos en Vault.
-- En Supabase Dashboard -> Vault -> Secrets, crea:
--   barber_supabase_url       = URL del proyecto Supabase
--   barber_service_role_key   = service_role key del proyecto
--   barber_webhook_shared_secret = mismo valor que WEBHOOK_SHARED_SECRET en Edge Function Secrets

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table public.appointments
  add column if not exists reminder_sent boolean not null default false;

select cron.unschedule(jobid)
from cron.job
where jobname = 'barber-appointment-reminders';

select cron.schedule(
  'barber-appointment-reminders',
  '*/5 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'barber_supabase_url')
        || '/functions/v1/send-appointment-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'barber_service_role_key'
        ),
        'x-webhook-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'barber_webhook_shared_secret'
        )
      ),
      body := '{}'::jsonb
    );
  $job$
);