-- ============================================================================
-- BARBER CATS — REGLAS DE NEGOCIO, PROMOCIONES, RLS Y REALTIME
-- Ejecutar DESPUÉS de SQL_SCHEMA_BASE.sql.
-- El acceso de administradores se configura después en
-- SQL_HARDENING_AND_RECIPIENTS.sql mediante business_admins.
-- Este archivo NO crea funciones públicas de consulta o cancelación por teléfono.
-- ============================================================================

begin;

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 2 and 120),
  message text not null check (char_length(trim(message)) between 2 and 2000),
  promo_date date,
  promo_price numeric(10,2) check (promo_price is null or promo_price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.services enable row level security;
alter table public.customers enable row level security;
alter table public.appointments enable row level security;
alter table public.loyalty_accounts enable row level security;
alter table public.loyalty_events enable row level security;
alter table public.promotions enable row level security;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_valid_time_range') then
    alter table public.appointments
      add constraint appointments_valid_time_range check (end_at > start_at);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'appointments_non_negative_price') then
    alter table public.appointments
      add constraint appointments_non_negative_price check (final_price >= 0);
  end if;
end $$;

-- Los clientes sólo pueden leer el catálogo y las promociones activas.
drop policy if exists public_read_active_services on public.services;
create policy public_read_active_services
  on public.services for select to anon, authenticated
  using (active = true);

drop policy if exists public_read_active_promotions on public.promotions;
create policy public_read_active_promotions
  on public.promotions for select to anon, authenticated
  using (active = true);

grant select on public.services, public.promotions to anon, authenticated;
grant insert, update, delete on public.services, public.promotions to authenticated;

do $$
begin
  begin alter publication supabase_realtime add table public.appointments;
  exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.customers;
  exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.loyalty_accounts;
  exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.loyalty_events;
  exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.services;
  exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.promotions;
  exception when duplicate_object then null; when undefined_object then null; end;
end $$;

commit;
