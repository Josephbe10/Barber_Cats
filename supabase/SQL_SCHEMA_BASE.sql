-- ============================================================================
-- BARBER CATS — ESQUEMA BASE
-- Ejecutar primero en un proyecto Supabase nuevo.
-- Después ejecutar SQL_PRODUCCION_Y_SEGURIDAD.sql y
-- SQL_HARDENING_AND_RECIPIENTS.sql, en ese orden.
-- ============================================================================

begin;

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(trim(name)) between 2 and 100),
  price numeric(10,2) not null check (price >= 0),
  duration_minutes integer not null check (duration_minutes between 10 and 240),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(trim(full_name)) between 2 and 80),
  phone text not null,
  marketing_opt_in boolean not null default false,
  marketing_consent_at timestamptz,
  marketing_opt_out_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  service_id uuid not null references public.services(id) on delete restrict,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'confirmed'
    check (status in ('confirmed', 'completed', 'cancelled')),
  final_price numeric(10,2) not null check (final_price >= 0),
  reminder_sent boolean not null default false,
  reminder_claimed_at timestamptz,
  reminder_sent_at timestamptz,
  whatsapp_service_opt_in boolean not null default false,
  whatsapp_service_opt_in_at timestamptz,
  created_at timestamptz not null default now(),
  constraint appointments_valid_time_range check (end_at > start_at)
);

create table if not exists public.loyalty_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null unique references public.customers(id) on delete restrict,
  visits_count integer not null default 0 check (visits_count between 0 and 9),
  facial_reward_available boolean not null default false,
  free_cut_reward_available boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.loyalty_events (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  event_type text not null check (event_type in ('visit_added', 'facial_redeemed', 'cut_redeemed')),
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists appointments_start_at_idx
  on public.appointments(start_at);
create index if not exists appointments_customer_start_idx
  on public.appointments(customer_id, start_at desc);
create index if not exists appointments_service_start_idx
  on public.appointments(service_id, start_at);
create index if not exists loyalty_events_customer_created_idx
  on public.loyalty_events(customer_id, created_at desc);
create unique index if not exists loyalty_events_one_visit_per_appointment_idx
  on public.loyalty_events(appointment_id)
  where event_type = 'visit_added' and appointment_id is not null;

-- Las tablas quedan cerradas por defecto. Las migraciones posteriores
-- conceden sólo los permisos necesarios con RLS.
alter table public.services enable row level security;
alter table public.customers enable row level security;
alter table public.appointments enable row level security;
alter table public.loyalty_accounts enable row level security;
alter table public.loyalty_events enable row level security;

revoke all on public.services, public.customers, public.appointments,
  public.loyalty_accounts, public.loyalty_events
from public, anon, authenticated;

commit;

-- Catálogo inicial sugerido (confirma duración y condiciones con Barber Cats):
-- insert into public.services(name, price, duration_minutes, active)
-- values
--   ('Corte de caballero', 150, 30, true),
--   ('Corte estudiante jueves', 100, 30, true)
-- on conflict (name) do nothing;
--
-- No se inserta automáticamente: los nombres, duraciones y servicios reales
-- deben ser aprobados por la barbería antes de recibir reservaciones.
