# The Barber Cats — Sistema de Reservaciones, Fidelidad y Dashboard

Aplicación web de producción construida con **Vue 3 + TypeScript + Vite + Supabase**.

## 1. Seguridad para simulaciones (obligatorio antes de compartir)
1. Entra a tu proyecto en [Supabase](https://supabase.com/dashboard) -> **SQL Editor** -> **New Query**.
2. Si el proyecto aún no tiene las políticas `admin_all_*`, ejecuta primero `supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql`.
3. Ejecuta completo `supabase/SQL_SIMULACION_SEGURA.sql`. Es idempotente y:
   - elimina `lookup_customer_public` y `cancel_appointment_by_phone`;
   - conserva reservar solo mediante `create_public_booking` validado en servidor;
   - activa RLS y revoca acceso directo anónimo a clientes, citas y fidelidad;
   - limita a 3 citas futuras y 5 reservaciones creadas en 24 horas por teléfono.
4. La consulta de tarjeta solo con teléfono queda desactivada: conocer un número no prueba identidad. Para producción real falta OTP/verificación y protección anti-abuso (por ejemplo Turnstile verificado en servidor), porque los límites por teléfono no detienen a quien use números distintos.

### Tarjeta privada con QR
1. Ejecuta completo `supabase/SQL_TARJETA_QR.sql` en Supabase -> **SQL Editor** -> **Run** (idempotente; requiere las políticas `admin_all_*`).
2. En `/admin` -> **Clientes y Tarjetas**, usa **Generar QR** por cliente. El token es aleatorio, en la base de datos solo se guarda su hash SHA-256 y el enlace `/tarjeta?t=TOKEN` solo se muestra al generarlo.
3. **Regenerar QR** invalida de inmediato el enlace anterior y **Revocar QR** lo desactiva. El token nunca se entrega automáticamente al reservar; lo emite el administrador tras verificar al cliente.

## 2. Notificaciones Automáticas por WhatsApp al Administrador
El proyecto incluye la Edge Function lista en `supabase/functions/notify-admin-whatsapp/index.ts`.
1. Despliega la función con Supabase CLI:
   ```bash
   supabase functions deploy notify-admin-whatsapp --no-verify-jwt
   ```
2. Configura los secretos en Supabase (**Edge Functions -> Secrets**):
   - Para demostración inmediata (CallMeBot):
     - `WHATSAPP_PROVIDER=callmebot`
     - `ADMIN_PHONE=<telefono-administrador>`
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
3. Crea y aprueba en WhatsApp Manager la plantilla `recordatorio_cita`, en español `es_MX`, con cuatro variables en el cuerpo: nombre, servicio, fecha y hora. El texto debe pedir al cliente que confirme su asistencia respondiendo al mensaje.
4. En Supabase -> Vault -> Secrets crea `barber_supabase_url`, `barber_service_role_key` y `barber_webhook_shared_secret` (este último con el mismo valor que `WEBHOOK_SHARED_SECRET`). Después ejecuta `supabase/SQL_RECORDATORIOS.sql` en SQL Editor para activar el trabajo de pg_cron.

La respuesta del cliente no se registra en el panel automáticamente; para eso se necesita configurar también un webhook entrante de WhatsApp Business.

## 4. Subir a GitHub y Desplegar en Vercel
1. **No subas el archivo `.zip` directamente a GitHub**; sube la carpeta descomprimida del proyecto (el archivo `.gitignore` ya protege tu `.env` local).
2. En Vercel, importa el repositorio y configura las variables de entorno en **Settings -> Environment Variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_ADMIN_EMAIL=<correo-administrador>` (sin este valor el panel rechaza el acceso; todo `VITE_*` es visible en el bundle y la autorización real depende de RLS)
   - `VITE_ADMIN_WHATSAPP=` (opcional, solo precarga la herramienta demo del panel)
