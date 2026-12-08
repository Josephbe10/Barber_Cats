# The Barber Cats — Sistema de Reservaciones, Fidelidad y Dashboard

Aplicación web de producción construida con **Vue 3 + TypeScript + Vite + Supabase**.

## 1. Blindaje de Base de Datos en Supabase (Obligatorio antes de publicar)
1. Entra a tu proyecto en [Supabase](https://supabase.com/dashboard) -> **SQL Editor** -> **New Query**.
2. Copia y ejecuta todo el contenido del archivo `supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql`.
3. Este script activa:
   - **Row Level Security (RLS)** estricto: ningún usuario público puede descargar tu lista de clientes ni teléfonos.
   - **RPCs seguros (`get_booked_slots`, `lookup_customer_public`, `create_public_booking`, `cancel_appointment_by_phone`)**: validan horarios, precios reales en servidor y evitan doble reserva simultánea.
   - **Tabla `promotions`** y **Supabase Realtime** en todas las tablas del dashboard.

## 2. Notificaciones Automáticas por WhatsApp al Administrador (`7441089706`)
El proyecto incluye la Edge Function lista en `supabase/functions/notify-admin-whatsapp/index.ts`.
1. Despliega la función con Supabase CLI:
   ```bash
   supabase functions deploy notify-admin-whatsapp --no-verify-jwt
   ```
2. Configura los secretos en Supabase (**Edge Functions -> Secrets**):
   - Para demostración inmediata (CallMeBot):
     - `WHATSAPP_PROVIDER=callmebot`
     - `ADMIN_PHONE=5217441089706`
     - `CALLMEBOT_API_KEY=tu_apikey`
   - Cuando el cliente entregue su WhatsApp Business oficial (Meta Cloud API):
     - `WHATSAPP_PROVIDER=meta`
     - `ADMIN_PHONE=521XXXXXXXXXX`
     - `META_WHATSAPP_TOKEN=...`
     - `META_PHONE_NUMBER_ID=...`
3. En Supabase (**Database -> Webhooks -> Create a new hook**), crea un webhook en la tabla `appointments` para el evento `INSERT` apuntando a la Edge Function `notify-admin-whatsapp`.

## 3. Recordatorio automático una hora antes
La Edge Function `supabase/functions/send-appointment-reminders/index.ts` revisa cada cinco minutos las citas confirmadas que comienzan en aproximadamente una hora. Solo marca `reminder_sent` después de que Meta acepte el envío.

1. Despliega la función:
   ```bash
   supabase functions deploy send-appointment-reminders
   ```
2. En Edge Functions -> Secrets configura `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`, `WEBHOOK_SHARED_SECRET` y, opcionalmente, `REMINDER_TEMPLATE_NAME` (por defecto `recordatorio_cita`).
3. Crea y aprueba en WhatsApp Manager la plantilla `recordatorio_cita`, en español `es_MX`, con tres variables en el cuerpo: nombre, servicio y fecha/hora. El texto debe pedir al cliente que confirme su asistencia respondiendo al mensaje.
4. En Supabase -> Vault -> Secrets crea `barber_supabase_url`, `barber_service_role_key` y `barber_webhook_shared_secret` (este último con el mismo valor que `WEBHOOK_SHARED_SECRET`). Después ejecuta `supabase/SQL_RECORDATORIOS.sql` en SQL Editor para activar el trabajo de pg_cron.

La respuesta del cliente no se registra en el panel automáticamente; para eso se necesita configurar también un webhook entrante de WhatsApp Business.

## 4. Subir a GitHub y Desplegar en Vercel
1. **No subas el archivo `.zip` directamente a GitHub**; sube la carpeta descomprimida del proyecto (el archivo `.gitignore` ya protege tu `.env` local).
2. En Vercel, importa el repositorio y configura las variables de entorno en **Settings -> Environment Variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_ADMIN_EMAIL=belloj565@gmail.com`
   - `VITE_ADMIN_WHATSAPP=7441089706`
