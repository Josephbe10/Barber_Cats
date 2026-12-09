-- BARBER CATS — ESQUEMA BASE PARA UN PROYECTO SUPABASE NUEVO
-- Ejecutar primero. No elimina ni reescribe datos. No es una migración de
-- reconciliación para esquemas personalizados: haz respaldo antes de adaptar uno existente.
create extension if not exists pgcrypto;

create table if not exists public.services (
 id uuid primary key default gen_random_uuid(),
 name text not null,
 price numeric(10,2) not null check(price>=0),
 duration_minutes integer not null default 30 check(duration_minutes between 10 and 240),
 active boolean not null default true,
 created_at timestamptz not null default now()
);

create table if not exists public.customers (
 id uuid primary key default gen_random_uuid(),
 full_name text not null,
 phone text not null,
 marketing_opt_in boolean not null default false,
 created_at timestamptz not null default now()
);

create table if not exists public.appointments (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references public.customers(id) on delete restrict,
 service_id uuid not null references public.services(id) on delete restrict,
 start_at timestamptz not null,
 end_at timestamptz not null,
 status text not null default 'confirmed' check(status in ('confirmed','completed','cancelled')),
 final_price numeric(10,2) not null,
 reminder_sent boolean not null default false,
 created_at timestamptz not null default now(),
 constraint appointments_valid_time_range check(end_at>start_at),
 constraint appointments_non_negative_price check(final_price>=0)
);

create table if not exists public.loyalty_accounts (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references public.customers(id) on delete cascade,
 visits_count integer not null default 0 check(visits_count between 0 and 9),
 facial_reward_available boolean not null default false,
 free_cut_reward_available boolean not null default false,
 updated_at timestamptz not null default now()
);

create table if not exists public.loyalty_events (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references public.customers(id) on delete cascade,
 appointment_id uuid references public.appointments(id) on delete set null,
 event_type text not null check(event_type in ('visit_added','facial_redeemed','cut_redeemed')),
 notes text,
 created_at timestamptz not null default now()
);

create unique index if not exists services_name_ci_unique_base on public.services(lower(name));
create unique index if not exists customers_phone_unique_idx on public.customers(phone);
create unique index if not exists loyalty_accounts_customer_unique_idx on public.loyalty_accounts(customer_id);
create index if not exists appointments_start_at_base_idx on public.appointments(start_at);
create index if not exists appointments_customer_start_base_idx on public.appointments(customer_id,start_at desc);
create index if not exists loyalty_events_customer_created_base_idx on public.loyalty_events(customer_id,created_at desc);

-- Valores iniciales derivados de los precios indicados por Barber Cats.
-- Si ya existe un servicio homónimo, se conserva su configuración actual.
insert into public.services(name,price,duration_minutes,active)
select 'Corte Caballero',150.00,30,true
where not exists(select 1 from public.services where lower(name)=lower('Corte Caballero'));

insert into public.services(name,price,duration_minutes,active)
select 'Promo Jueves Estudiantes',100.00,30,true
where not exists(select 1 from public.services where lower(name)=lower('Promo Jueves Estudiantes'));

comment on table public.services is 'Catálogo de servicios, precios y duración de Barber Cats.';
comment on table public.customers is 'Fichas de clientes; teléfonos mexicanos normalizados a 10 dígitos.';
comment on table public.appointments is 'Reservaciones y estado operativo de cada cita.';
comment on table public.loyalty_accounts is 'Tarjeta de fidelidad; contador entre 0 y 9.';
comment on table public.loyalty_events is 'Bitácora de sellos y recompensas canjeadas.';
