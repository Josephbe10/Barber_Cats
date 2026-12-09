-- BARBER CATS — HARDENING, OTP, RECOMPENSAS Y DESTINATARIOS
-- Ejecutar después de SQL_PRODUCCION_Y_SEGURIDAD.sql.
-- Cambia admin@example.com por el correo ya registrado en Supabase Auth.
begin;

create table if not exists public.business_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'owner' check (role in ('owner','manager')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.business_admins enable row level security;
revoke all on public.business_admins from public, anon, authenticated;
insert into public.business_admins(user_id,email,role,is_active)
select id,email,'owner',true from auth.users
where lower(email)=lower('admin@example.com')
on conflict(user_id) do update set email=excluded.email,is_active=true;

create or replace function public.is_business_admin()
returns boolean language sql stable security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
 select exists(select 1 from public.business_admins where user_id=auth.uid() and is_active=true);
$$;
revoke all on function public.is_business_admin() from public,anon;
grant execute on function public.is_business_admin() to authenticated;

create or replace function public.current_verified_customer_phone()
returns text language sql stable security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
 select case
  when u.phone_confirmed_at is null then null
  when regexp_replace(coalesce(u.phone,''),'\D','','g') ~ '^[0-9]{10}$'
   then regexp_replace(u.phone,'\D','','g')
  when regexp_replace(coalesce(u.phone,''),'\D','','g') ~ '^52(1)?[0-9]{10}$'
   then right(regexp_replace(u.phone,'\D','','g'),10)
  else null end
 from auth.users u where u.id=auth.uid();
$$;
revoke all on function public.current_verified_customer_phone() from public,anon;
grant execute on function public.current_verified_customer_phone() to authenticated;

create table if not exists public.notification_recipients (
 id uuid primary key default gen_random_uuid(),
 label text not null check(char_length(trim(label)) between 1 and 60),
 phone text not null check(phone ~ '^[0-9]{11,15}$'),
 is_active boolean not null default true,
 is_blocked boolean not null default false,
 deleted_at timestamptz,
 created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.notification_recipients add column if not exists consent_confirmed_at timestamptz;
create unique index if not exists notification_recipients_phone_active_uq
 on public.notification_recipients(phone) where deleted_at is null;
create index if not exists notification_recipients_delivery_idx
 on public.notification_recipients(is_active,is_blocked) where deleted_at is null;
alter table public.notification_recipients enable row level security;
revoke all on public.notification_recipients from public,anon,authenticated;
grant select,insert,update on public.notification_recipients to authenticated;

create table if not exists public.whatsapp_notification_logs (
 id uuid primary key default gen_random_uuid(),
 appointment_id uuid not null references public.appointments(id) on delete cascade,
 recipient_id uuid not null references public.notification_recipients(id) on delete restrict,
 recipient_phone text not null,
 status text not null default 'processing' check(status in ('processing','sent','failed')),
 provider_message_id text,
 error_message text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(appointment_id,recipient_id)
);
alter table public.whatsapp_notification_logs enable row level security;
revoke all on public.whatsapp_notification_logs from public,anon,authenticated;
grant select on public.whatsapp_notification_logs to authenticated;
-- Rate limit privado. Sólo almacena HMACs, nunca IP ni teléfono en claro.
create table if not exists public.booking_rate_limits (
 rate_key text primary key check (rate_key ~ '^[0-9a-f]{64}$'),
 window_started_at timestamptz not null default now(),
 request_count integer not null default 0 check (request_count >= 0),
 updated_at timestamptz not null default now()
);
alter table public.booking_rate_limits enable row level security;
revoke all on public.booking_rate_limits from public,anon,authenticated;
grant all on public.booking_rate_limits to service_role;

create or replace function public.consume_booking_rate_limit(
 p_rate_key text,
 p_max_requests integer default 12,
 p_window_seconds integer default 600
)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare v_count integer;
begin
 if p_rate_key !~ '^[0-9a-f]{64}$' or p_max_requests < 1 or p_window_seconds < 1 then
  raise exception 'Rate-limit key or policy is invalid.';
 end if;
 insert into public.booking_rate_limits(rate_key,window_started_at,request_count,updated_at)
 values(p_rate_key,now(),1,now())
 on conflict(rate_key) do update set
  window_started_at = case
   when public.booking_rate_limits.window_started_at
     + make_interval(secs => p_window_seconds) <= now()
   then now() else public.booking_rate_limits.window_started_at end,
  request_count = case
   when public.booking_rate_limits.window_started_at
     + make_interval(secs => p_window_seconds) <= now()
   then 1 else public.booking_rate_limits.request_count + 1 end,
  updated_at = now()
 returning request_count into v_count;
 return v_count <= p_max_requests;
end;
$$;
revoke all on function public.consume_booking_rate_limit(text,integer,integer) from public,anon,authenticated;
grant execute on function public.consume_booking_rate_limit(text,integer,integer) to service_role;


alter table public.customers add column if not exists marketing_consent_at timestamptz,
 add column if not exists marketing_opt_out_at timestamptz;
alter table public.customers alter column marketing_opt_in set default false;
update public.customers set marketing_opt_in=false
where marketing_opt_in=true and marketing_consent_at is null;

alter table public.appointments
 add column if not exists reminder_sent boolean not null default false,
 add column if not exists reminder_claimed_at timestamptz,
 add column if not exists reminder_sent_at timestamptz,
 add column if not exists whatsapp_service_opt_in boolean not null default false,
 add column if not exists whatsapp_service_opt_in_at timestamptz;

-- No normalizar automáticamente si el resultado uniría clientes históricos distintos.
do $$ begin
 if exists (
  select right(regexp_replace(phone,'\D','','g'),10) from public.customers
  where length(regexp_replace(phone,'\D','','g'))>=10
  group by right(regexp_replace(phone,'\D','','g'),10) having count(*)>1
 ) then raise exception 'Teléfonos duplicados tras normalizar lada: concilia customers manualmente.'; end if;
 if exists(select 1 from public.loyalty_accounts group by customer_id having count(*)>1)
 then raise exception 'Hay más de una tarjeta por cliente: concilia loyalty_accounts.'; end if;
end $$;
update public.customers set phone=right(regexp_replace(phone,'\D','','g'),10)
where length(regexp_replace(phone,'\D','','g'))>=10
 and phone<>right(regexp_replace(phone,'\D','','g'),10);
create unique index if not exists customers_phone_unique_idx on public.customers(phone);
create unique index if not exists loyalty_accounts_customer_unique_idx on public.loyalty_accounts(customer_id);

create or replace function public.get_booked_slots(p_date date)
returns table(start_at timestamptz,end_at timestamptz,status text)
language plpgsql stable security definer
set search_path=pg_catalog,public,auth,pg_temp
as $
declare
 v_today_local date := (now() at time zone 'America/Mexico_City')::date;
begin
 -- La disponibilidad pública sólo revela ocupación dentro del horizonte de reserva.
 if p_date is null or p_date < v_today_local or p_date > v_today_local + 60 then
  return;
 end if;

 return query
 select a.start_at,a.end_at,a.status::text
 from public.appointments a
 where a.status<>'cancelled'
 and (a.start_at at time zone 'America/Mexico_City')::date=p_date
 order by a.start_at;
end;
$;
revoke all on function public.get_booked_slots(date) from public;
grant execute on function public.get_booked_slots(date) to anon,authenticated;

drop function if exists public.create_public_booking(text,text,uuid,timestamptz,boolean,uuid);
create or replace function public.create_public_booking(
 p_full_name text,p_phone text,p_service_id uuid,p_start_at timestamptz,
 p_marketing_opt_in boolean default false,p_promo_id uuid default null,
 p_whatsapp_service_opt_in boolean default false
)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
 v_digits text; v_phone text; v_name text;
 v_service public.services%rowtype; v_promo public.promotions%rowtype;
 v_start timestamptz; v_end timestamptz; v_local_start timestamp; v_local_end timestamp;
 v_customer public.customers%rowtype; v_loyalty public.loyalty_accounts%rowtype;
 v_appointment public.appointments%rowtype; v_price numeric(10,2);
begin
 v_digits:=regexp_replace(coalesce(p_phone,''),'\D','','g');
 if length(v_digits)=10 then v_phone:=v_digits;
 elsif length(v_digits)=12 and left(v_digits,2)='52' then v_phone:=right(v_digits,10);
 elsif length(v_digits)=13 and left(v_digits,3)='521' then v_phone:=right(v_digits,10);
 else raise exception 'Ingresa un número mexicano válido de 10 dígitos.'; end if;

 v_name:=left(trim(coalesce(p_full_name,'')),80);
 if char_length(v_name)<2 then raise exception 'Ingresa tu nombre completo.'; end if;
 select * into v_service from public.services where id=p_service_id and active=true;
 if not found then raise exception 'El servicio seleccionado no está disponible.'; end if;
 if v_service.duration_minutes is null or v_service.duration_minutes<10 or v_service.duration_minutes>240
 then raise exception 'La duración del servicio no está configurada.'; end if;
 if p_start_at is null or p_start_at<>date_trunc('minute',p_start_at)
 or extract(minute from p_start_at)::int not in (0,30)
 then raise exception 'Selecciona un horario válido en intervalos de 30 minutos.'; end if;
 v_start:=p_start_at;
 if v_start<=now() then raise exception 'Ese horario ya pasó.'; end if;
 v_end:=v_start+make_interval(mins=>v_service.duration_minutes);
 v_local_start:=v_start at time zone 'America/Mexico_City';
 v_local_end:=v_end at time zone 'America/Mexico_City';
 if v_local_start::date > (now() at time zone 'America/Mexico_City')::date + 60 then
  raise exception 'Las reservaciones sólo están disponibles hasta 60 días adelante.';
 end if;
 if v_local_start::time<time '10:00' or v_local_end::time>time '21:00'
 or v_local_start::date<>v_local_end::date
 then raise exception 'El servicio debe comenzar y terminar dentro del horario de 10:00 a 21:00.'; end if;
 if position('jueves' in lower(v_service.name))>0
 and extract(dow from v_local_start)::int<>4
 then raise exception 'La promoción de jueves sólo aplica los jueves.'; end if;

 -- El calendario es único en esta versión: el bloqueo global impide intervalos solapados.
 perform pg_advisory_xact_lock(771204,1);
 if exists(select 1 from public.appointments a where a.status<>'cancelled'
  and a.start_at<v_end and a.end_at>v_start)
 then raise exception 'Ese horario acaba de ser ocupado. Selecciona otro.'; end if;

 v_price:=v_service.price;
 if p_promo_id is not null then
  select * into v_promo from public.promotions
  where id=p_promo_id and active=true and (promo_date is null or promo_date=v_local_start::date);
  if found and v_promo.promo_price is not null and v_promo.promo_price>=0
  then v_price:=v_promo.promo_price; end if;
 end if;

 -- No se modifica el perfil ni el consentimiento de un cliente por un teléfono escrito.
 insert into public.customers(full_name,phone,marketing_opt_in)
 values(v_name,v_phone,false) on conflict(phone) do nothing;
 select * into v_customer from public.customers where phone=v_phone for update;
 insert into public.loyalty_accounts(customer_id,visits_count)
 values(v_customer.id,0) on conflict(customer_id) do nothing;
 select * into v_loyalty from public.loyalty_accounts where customer_id=v_customer.id;

 insert into public.appointments(customer_id,service_id,start_at,end_at,status,final_price,
  reminder_sent,whatsapp_service_opt_in,whatsapp_service_opt_in_at)
 values(v_customer.id,v_service.id,v_start,v_end,'confirmed',v_price,false,
  coalesce(p_whatsapp_service_opt_in,false),
  case when coalesce(p_whatsapp_service_opt_in,false) then now() else null end)
 returning * into v_appointment;

 return jsonb_build_object(
  'appointment',to_jsonb(v_appointment),
  'customer',jsonb_build_object('full_name',v_name,'phone',v_phone),
  'loyalty',null,'isReturningCustomer',false
 );
end;
$$;
revoke all on function public.create_public_booking(text,text,uuid,timestamptz,boolean,uuid,boolean) from public;
revoke all on function public.create_public_booking(text,text,uuid,timestamptz,boolean,uuid,boolean) from public,anon,authenticated;
grant execute on function public.create_public_booking(text,text,uuid,timestamptz,boolean,uuid,boolean) to service_role;

drop function if exists public.lookup_customer_public(text);
drop function if exists public.cancel_appointment_by_phone(uuid,text);

create or replace function public.cancel_my_appointment(p_appointment_id uuid)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare v_phone text; v_rows integer;
begin
 if auth.uid() is null then raise exception 'Inicia sesión y verifica tu teléfono.'; end if;
 v_phone:=public.current_verified_customer_phone();
 if length(coalesce(v_phone,''))<>10 then raise exception 'El teléfono no está verificado.'; end if;
 update public.appointments a set status='cancelled'
 from public.customers c where a.id=p_appointment_id and a.customer_id=c.id
 and c.phone=v_phone and a.status='confirmed' and a.start_at>now();
 get diagnostics v_rows=row_count;
 if v_rows=0 then raise exception 'No se encontró una cita futura confirmada asociada al teléfono verificado.'; end if;
 return true;
end;
$$;
revoke all on function public.cancel_my_appointment(uuid) from public,anon;
grant execute on function public.cancel_my_appointment(uuid) to authenticated;

create or replace function public.set_my_marketing_consent(p_opt_in boolean)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare v_phone text; v_rows integer;
begin
 if auth.uid() is null then raise exception 'Verifica tu teléfono mediante OTP.'; end if;
 v_phone:=public.current_verified_customer_phone();
 if length(coalesce(v_phone,''))<>10 then raise exception 'El teléfono no está verificado.'; end if;
 update public.customers set
  marketing_opt_in=coalesce(p_opt_in,false),
  marketing_consent_at=case when coalesce(p_opt_in,false) then now() else marketing_consent_at end,
  marketing_opt_out_at=case when coalesce(p_opt_in,false) then null else now() end
 where phone=v_phone;
 get diagnostics v_rows=row_count;
 if v_rows=0 then raise exception 'No existe una tarjeta para el teléfono verificado.'; end if;
 return true;
end;
$$;
revoke all on function public.set_my_marketing_consent(boolean) from public,anon;
grant execute on function public.set_my_marketing_consent(boolean) to authenticated;

create or replace function public.complete_appointment_and_add_stamp(p_appointment_id uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare v_appt public.appointments%rowtype; v_loyalty public.loyalty_accounts%rowtype;
 v_next integer; v_saved integer; v_service_name text;
begin
 if not public.is_business_admin() then raise exception 'No tienes permisos para completar citas.'; end if;
 select * into v_appt from public.appointments where id=p_appointment_id for update;
 if not found then raise exception 'La cita no existe.'; end if;
 if v_appt.status<>'confirmed' then raise exception 'Sólo se pueden completar citas confirmadas.'; end if;
 insert into public.loyalty_accounts(customer_id,visits_count)
 values(v_appt.customer_id,0) on conflict(customer_id) do nothing;
 select * into v_loyalty from public.loyalty_accounts where customer_id=v_appt.customer_id for update;
 v_next:=(coalesce(v_loyalty.visits_count,0)%10)+1;
 v_saved:=case when v_next=10 then 0 else v_next end;
 update public.appointments set status='completed' where id=p_appointment_id;
 update public.loyalty_accounts set visits_count=v_saved,
  facial_reward_available=facial_reward_available or (v_next=5),
  free_cut_reward_available=free_cut_reward_available or (v_next=10),
  updated_at=now() where id=v_loyalty.id;
 select name into v_service_name from public.services where id=v_appt.service_id;
 insert into public.loyalty_events(customer_id,appointment_id,event_type,notes)
 values(v_appt.customer_id,p_appointment_id,'visit_added',
  format('Visita #%s acreditada (%s).%s%s',v_next,coalesce(v_service_name,'Servicio'),
   case when v_next=5 then ' Desbloqueó Facial gratis.' else '' end,
   case when v_next=10 then ' Desbloqueó Corte gratis y reinició ciclo.' else '' end));
 return jsonb_build_object('newVisitsCount',v_saved,'unlockedFacial',v_next=5,'unlockedFreeCut',v_next=10);
end;
$$;
revoke all on function public.complete_appointment_and_add_stamp(uuid) from public,anon;
grant execute on function public.complete_appointment_and_add_stamp(uuid) to authenticated;

create or replace function public.redeem_loyalty_reward(p_customer_id uuid,p_reward_type text)
returns boolean language plpgsql security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare v_loyalty public.loyalty_accounts%rowtype;
begin
 if not public.is_business_admin() then raise exception 'No tienes permisos para canjear recompensas.'; end if;
 if p_reward_type not in ('facial','cut') then raise exception 'Tipo de recompensa inválido.'; end if;
 select * into v_loyalty from public.loyalty_accounts where customer_id=p_customer_id for update;
 if not found then raise exception 'El cliente no tiene tarjeta de fidelidad.'; end if;
 if p_reward_type='facial' then
  if not v_loyalty.facial_reward_available then raise exception 'El facial gratis no está disponible.'; end if;
  update public.loyalty_accounts set facial_reward_available=false,updated_at=now() where id=v_loyalty.id;
  insert into public.loyalty_events(customer_id,appointment_id,event_type,notes)
  values(p_customer_id,null,'facial_redeemed','Facial de cortesía canjeado en barbería.');
 else
  if not v_loyalty.free_cut_reward_available then raise exception 'El corte gratis no está disponible.'; end if;
  update public.loyalty_accounts set free_cut_reward_available=false,updated_at=now() where id=v_loyalty.id;
  insert into public.loyalty_events(customer_id,appointment_id,event_type,notes)
  values(p_customer_id,null,'cut_redeemed','Corte gratis de décima visita canjeado en barbería.');
 end if;
 return true;
end;
$$;
revoke all on function public.redeem_loyalty_reward(uuid,text) from public,anon;
grant execute on function public.redeem_loyalty_reward(uuid,text) to authenticated;

-- Retirar políticas previas potencialmente permisivas y recrear con roles explícitos.
do $$ declare p record; begin
 for p in select schemaname,tablename,policyname from pg_policies
  where schemaname='public' and tablename in
  ('services','customers','appointments','loyalty_accounts','loyalty_events','promotions',
   'notification_recipients','whatsapp_notification_logs')
 loop execute format('drop policy if exists %I on %I.%I',p.policyname,p.schemaname,p.tablename); end loop;
end $$;
create policy admin_services_all on public.services for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy public_services_read on public.services for select to anon,authenticated using(active=true);
create policy admin_customers_all on public.customers for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy customers_read_self on public.customers for select to authenticated
 using(phone=public.current_verified_customer_phone());
create policy admin_appointments_all on public.appointments for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy appointments_read_self on public.appointments for select to authenticated
 using(exists(select 1 from public.customers c where c.id=appointments.customer_id
  and c.phone=public.current_verified_customer_phone()));
create policy admin_loyalty_accounts_all on public.loyalty_accounts for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy loyalty_accounts_read_self on public.loyalty_accounts for select to authenticated
 using(exists(select 1 from public.customers c where c.id=loyalty_accounts.customer_id
  and c.phone=public.current_verified_customer_phone()));
create policy admin_loyalty_events_all on public.loyalty_events for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy loyalty_events_read_self on public.loyalty_events for select to authenticated
 using(exists(select 1 from public.customers c where c.id=loyalty_events.customer_id
  and c.phone=public.current_verified_customer_phone()));
create policy admin_promotions_all on public.promotions for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy public_promotions_read on public.promotions for select to anon,authenticated using(active=true);
create policy admin_recipients_all on public.notification_recipients for all to authenticated
 using(public.is_business_admin()) with check(public.is_business_admin());
create policy admin_whatsapp_logs_read on public.whatsapp_notification_logs for select to authenticated
 using(public.is_business_admin());

revoke all on public.customers,public.appointments,public.loyalty_accounts,public.loyalty_events,
 public.notification_recipients,public.whatsapp_notification_logs from anon;
grant select on public.customers,public.appointments,public.loyalty_accounts,public.loyalty_events to authenticated;
grant update on public.appointments to authenticated;
grant select on public.services,public.promotions to anon,authenticated;
grant insert,update,delete on public.services,public.promotions to authenticated;
grant select,insert,update on public.notification_recipients to authenticated;
grant select on public.whatsapp_notification_logs to authenticated;

do $$ begin
 begin alter publication supabase_realtime add table public.notification_recipients;
 exception when duplicate_object then null; when undefined_object then null; end;
 begin alter publication supabase_realtime add table public.whatsapp_notification_logs;
 exception when duplicate_object then null; when undefined_object then null; end;
end $$;

commit;

-- Configuración adicional requerida:
-- * activar Supabase Auth Phone y un proveedor SMS para OTP;
-- * crear la cuenta admin en Auth y sustituir admin@example.com antes de ejecutar;
-- * configurar Meta Cloud API, tokens, plantillas, webhooks y cron;
-- * implementar CAPTCHA/Turnstile verificado en servidor y rate limit antes de publicar
--   la URL: la RPC de reserva pública todavía puede ser abusada por bots;
-- * ejecutar pruebas RLS en staging para anon, cliente OTP y usuario admin.
