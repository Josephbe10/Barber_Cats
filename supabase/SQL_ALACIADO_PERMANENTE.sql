-- Barber_Cats: agregar "Alaciado Permanente (precio aprox.)"
-- Ejecutar manualmente en Supabase -> SQL Editor -> New query -> Run.
--
-- Precio PROVISIONAL de demostración: $600 MXN, 120 minutos.
-- Investigado el 2026-12-17 (referencia local: permanente/permacología
-- de caballero en Coatepec $600; salones de Veracruz, alisado hasta
-- hombros $900; cabello corto en salón $1,300). NO es el precio
-- confirmado de Karen: debe confirmarlo o ajustarlo antes de venderlo
-- como definitivo. El precio final puede variar según largo, volumen
-- y estado del cabello (sujeto a valoración).
--
-- Idempotente: si ya existe un servicio "Alisado"/"Alaciado..." lo
-- actualiza en lugar de duplicarlo; si no existe, lo inserta.

do $$
declare
  v_id uuid;
begin
  select id into v_id
  from public.services
  where lower(name) like '%alaciado%'
     or lower(name) like '%alisado%'
  limit 1;

  if v_id is null then
    insert into public.services (name, price, duration_minutes, active)
    values ('Alaciado Permanente (precio aprox.)', 600, 120, true);
  else
    update public.services
    set name = 'Alaciado Permanente (precio aprox.)',
        price = 600,
        duration_minutes = 120,
        active = true
    where id = v_id;
  end if;
end $$;

-- Verificación: debe aparecer el servicio activo con $600 y 120 min.
select name, price, duration_minutes, active
from public.services
where active = true
order by price desc;
