# The Barber Cats — Reservaciones, fidelidad y administración

Aplicación web de Barber Cats construida con Vue 3, TypeScript, Vite y Supabase. Incluye reservaciones públicas, panel de administración, tarjeta de fidelidad, OTP para el portal del cliente y funciones Edge para avisos operativos por WhatsApp.

> **Importante:** el código del repositorio no activa por sí solo Supabase Auth, las migraciones, las plantillas de Meta ni los cron jobs. No publiques el sistema como producción hasta completar los pasos de esta guía y ejecutar las pruebas de aceptación.

## 1. Requisitos

- Node.js 22.22 o superior (se recomienda Node 24 LTS).
- npm.
- Cuenta de Supabase.
- Cuenta de Meta Business y un número habilitado para WhatsApp Business Platform si se usarán mensajes automáticos.
- Supabase CLI para desplegar Edge Functions y gestionar secretos.

## 2. Instalar y ejecutar localmente

```bash
npm ci
cp .env.example .env
# Edita .env con los valores públicos de tu proyecto Supabase
npm run dev
```

Para compilar: `npm run build`. El archivo `.env` está ignorado por Git. No guardes nunca `service_role`, tokens de Meta, secretos de webhook ni credenciales privadas en variables `VITE_*`: Vite las incorpora al bundle público.

Variables del frontend:

| Variable | Uso |
|---|---|
| `VITE_SUPABASE_URL` | URL pública del proyecto Supabase. |
| `VITE_SUPABASE_ANON_KEY` | Clave anon/publishable del proyecto. |
| `VITE_TURNSTILE_SITE_KEY` | Site Key pública de Cloudflare Turnstile. |

## 3. Preparar Supabase (orden obligatorio)

Trabaja primero en un proyecto de staging. Si ya tienes datos, genera un respaldo antes de ejecutar migraciones.

1. Ejecuta `supabase/SQL_SCHEMA_BASE.sql` en SQL Editor. Crea `services`, `customers`, `appointments`, `loyalty_accounts` y `loyalty_events`. Este archivo está pensado para un proyecto nuevo; si las tablas ya existen, no lo ejecutes a ciegas: compara primero columnas, tipos y restricciones.
2. Crea un usuario Email/Password en **Authentication → Users** para la administración temporal.
3. Ejecuta `supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql`.
4. En `supabase/SQL_HARDENING_AND_RECIPIENTS.sql`, sustituye el único `admin@example.com` por el correo exacto del usuario Auth temporal y ejecuta el archivo completo.
5. Verifica el usuario:
   ```sql
   select u.email, ba.role, ba.is_active
   from public.business_admins ba join auth.users u on u.id = ba.user_id;
   ```
6. Activa Phone Auth y configura un proveedor SMS admitido. Configura los límites OTP y CAPTCHA/Turnstile en Supabase Auth.
7. Registra los dominios de staging/producción en Authentication → URL Configuration.
8. Inserta y valida el catálogo en `public.services` antes de abrir reservaciones. Los precios conocidos son $150 MXN corte normal y $100 MXN promoción de estudiantes de jueves; confirma nombres y duración real de cada servicio.

La migración de hardening:
- Elimina las consultas/cancelaciones públicas basadas únicamente en un teléfono escrito.
- Exige OTP telefónico verificado para consultar la tarjeta y cancelar citas.
- Deja `create_public_booking` ejecutable sólo por `service_role`; el navegador no llama directamente al RPC.
- Protege reservas con Turnstile validado en servidor, lista de dominios/orígenes y rate limits por HMAC.
- Separa consentimiento de promociones y recordatorio operativo.
- Acredita sellos y canjea premios de forma transaccional.
- Crea `notification_recipients` y `whatsapp_notification_logs`.

**Datos existentes:** la migración se detiene si detecta teléfonos duplicados tras normalizar lada o más de una tarjeta por cliente. Resuelve con respaldo; no borres registros a ciegas.

## 4. Configurar seguridad y desplegar funciones

### Turnstile para reservas públicas

Crea un widget Cloudflare Turnstile para staging y otro para producción. Configura en Vercel `VITE_TURNSTILE_SITE_KEY` y en Supabase Edge Function Secrets `TURNSTILE_SECRET_KEY`.

También configura:
- `BOOKING_ALLOWED_ORIGINS`: orígenes completos exactos, separados por coma, por ejemplo `https://tu-dominio.com,https://tu-preview.vercel.app`.
- `BOOKING_ALLOWED_HOSTNAMES`: hostnames autorizados por Turnstile, sin `https://`.
- `BOOKING_RATE_LIMIT_SECRET`: secreto aleatorio fuerte, no reutilizado.

La Edge Function `create-booking` verifica el token con Siteverify en el servidor, comprueba hostname y acción `barber_booking`, aplica límites por IP/teléfono con HMAC y sólo entonces llama el RPC privado. Si falta CAPTCHA o rate limit, la reserva falla de forma segura.

### Secretos de WhatsApp

Configura estos secretos en Supabase → Edge Functions → Secrets:

| Secreto | Uso |
|---|---|
| `META_WHATSAPP_TOKEN` | Token de WhatsApp Cloud API. |
| `META_PHONE_NUMBER_ID` | ID del número remitente registrado en Meta; no es el número del administrador ni de los destinatarios. |
| `META_GRAPH_API_VERSION` | Graph API version; el código usa `v27.0` por defecto. |
| `META_NEW_APPOINTMENT_TEMPLATE` | Plantilla aprobada para aviso interno; por defecto `nueva_reserva`. |
| `REMINDER_TEMPLATE_NAME` | Plantilla aprobada de recordatorio; por defecto `recordatorio_cita`. |
| `WEBHOOK_SHARED_SECRET` | Secreto compartido para autenticar webhooks. |
| `ADMIN_PANEL_URL` | URL pública del panel. |

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` deben estar disponibles para Edge Functions. Nunca coloques `service_role`, tokens de Meta ni secretos Turnstile en el frontend o variables `VITE_*`.

Despliega:

```bash
supabase functions deploy create-booking
supabase functions deploy notify-admin-whatsapp
supabase functions deploy send-appointment-reminders
```

`supabase/config.toml` desactiva verificación JWT para `create-booking` y `notify-admin-whatsapp`; ambas hacen controles propios. `send-appointment-reminders` conserva JWT porque Cron la invoca con el bearer de service_role.

En Database → Webhooks crea un webhook de `appointments`, evento `INSERT`, a `/functions/v1/notify-admin-whatsapp`, con encabezado `x-webhook-secret` igual a `WEBHOOK_SHARED_SECRET`.

### Plantillas de Meta

Crea y espera aprobación de:
- `nueva_reserva`: cuatro variables de cuerpo: nombre, fecha/hora, servicio/precio y URL del panel.
- `recordatorio_cita`: tres variables: nombre, servicio y fecha/hora.

Idioma `es_MX`; nombres, categorías y orden de variables deben coincidir con la plantilla aprobada. Requiere un número habilitado en WhatsApp Business Platform.

## 5. Administrar varios teléfonos destinatarios

Después de ejecutar la migración y entrar como administradora, abre el panel → **Destinatarios WhatsApp**. Allí puedes:

- Agregar un número con una etiqueta, por ejemplo “Karen — Administración”, confirmando que la persona aceptó recibir avisos operativos.
- Los destinatarios sin `consent_confirmed_at` quedan fuera de los envíos. El consentimiento puede confirmarse después desde el panel.
- Bloquear/desbloquear temporalmente un destinatario.
- Activar/desactivar un destinatario.
- Eliminarlo mediante baja lógica; deja de recibir notificaciones y conserva la referencia histórica del registro.
- Volver a registrar posteriormente el mismo número: la restricción única sólo aplica a los registros no eliminados.

Sólo los destinatarios activos, no bloqueados y no eliminados reciben los avisos de nuevas reservaciones. La función manda la notificación de una reserva a cada destinatario de esta lista. El bloqueo aquí significa **dejar de enviarle avisos desde Barber Cats**, no bloquear al número dentro de WhatsApp.

## 6. Administración temporal y entrega a Karen

Hay tres identidades independientes:

1. **Cuenta de administración del panel:** usuario Email/Password de Supabase Auth enlazado a `business_admins`. No es un número de WhatsApp ni una variable pública.
2. **Destinatarios de avisos:** teléfonos que Karen administra desde el panel → Destinatarios WhatsApp. Puedes registrar primero tu teléfono temporal y después añadir el de Karen; bloquea/desactiva o elimina lógicamente tu número temporal cuando termines la transición.
3. **Número remitente de WhatsApp Business:** número habilitado en Meta WhatsApp Business Platform. Se identifica en el servidor con `META_PHONE_NUMBER_ID` y `META_WHATSAPP_TOKEN`. No es necesariamente el número que recibe las alertas.

Para transferir el panel a Karen:
- Crea su usuario en Supabase Auth → Users.
- Actívala como propietaria en la tabla de roles:

```sql
insert into public.business_admins(user_id, email, role, is_active)
select id, email, 'owner', true
from auth.users
where lower(email) = lower('CORREO_AUTH_DE_KAREN')
on conflict (user_id) do update
set role = 'owner', is_active = true, email = excluded.email;
```

- Verifica que Karen inicia sesión y que `is_business_admin()` devuelve `true` para su sesión.
- Después de confirmar el acceso de Karen, desactiva tu cuenta temporal:

```sql
update public.business_admins
set is_active = false
where user_id = (
  select id from auth.users
  where lower(email) = lower('TU_CORREO_TEMPORAL')
);
```

- Añade el teléfono de Karen en Destinatarios WhatsApp. Desactiva/elimina tu número temporal de esa lista.
- Si también migrarán el número emisor, registra y verifica el nuevo número en Meta, crea/valida sus plantillas y actualiza los secretos `META_PHONE_NUMBER_ID` y `META_WHATSAPP_TOKEN` en Supabase. No basta con cambiar un destinatario en el panel.

No compartas aquí contraseñas, tokens ni claves. `VITE_SUPABASE_ANON_KEY` y la Site Key son públicas; `service_role`, `META_WHATSAPP_TOKEN`, `TURNSTILE_SECRET_KEY` y `BOOKING_RATE_LIMIT_SECRET` son secretos de servidor.

## 7. Recordatorios automáticos a clientes

El recordatorio es una comunicación operativa de la cita y no depende del consentimiento para promociones. La función busca citas confirmadas que comienzan dentro de la ventana de una hora y que tienen `whatsapp_service_opt_in = true`, reclama cada cita para evitar ejecuciones concurrentes y marca el envío tras la aceptación del proveedor. El cliente acepta este recordatorio de forma separada y opcional al reservar, tanto en el formulario como en el chatbot web. La reserva no activa este consentimiento por defecto; el cliente debe marcar expresamente la casilla opcional del formulario.

Para programarla:

1. En Supabase → Vault → Secrets registra `barber_supabase_url`, `barber_service_role_key` y `barber_webhook_shared_secret`.
2. El valor de `barber_webhook_shared_secret` debe ser exactamente el mismo que `WEBHOOK_SHARED_SECRET` de Edge Functions.
3. Ejecuta `supabase/SQL_RECORDATORIOS.sql` en SQL Editor. Requiere que estén disponibles `pg_cron`, `pg_net` y Vault en el plan/proyecto.
4. Revisa en `cron.job` que exista `barber-appointment-reminders` y comprueba los logs de la función.

## 8. Alcance real de promociones

El panel permite publicar promociones en el sitio y generar enlaces/mensajes de WhatsApp para difusión manual. **Este repositorio todavía no contiene un envío masivo automatizado de campañas promocionales por WhatsApp Cloud API.** Esa función debe desarrollarse por separado con consentimiento registrado, plantillas de marketing aprobadas, bajas/opt-out, segmentación, límites de Meta, control de costos y bitácora de entregas. No confundas los avisos operativos de nuevas citas con campañas comerciales.

## 9. Desplegar el frontend

En Vercel configura únicamente:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_TURNSTILE_SITE_KEY`

Configura los dominios reales en `BOOKING_ALLOWED_ORIGINS`, `BOOKING_ALLOWED_HOSTNAMES`, Cloudflare Turnstile y Supabase Auth URL Configuration. No hay correo ni teléfono administrador en el bundle del navegador.

## 10. Comprobaciones antes de abrir al público

- [ ] Se ejecutaron las dos migraciones SQL en el orden indicado.
- [ ] Existe una cuenta administrativa y `is_business_admin()` devuelve `true` para ella.
- [ ] Una cuenta normal no puede entrar al panel ni consultar datos de clientes de otros.
- [ ] Una persona no puede consultar tarjeta o cancelar cita sólo conociendo un número.
- [ ] El OTP funciona con un teléfono de prueba y el proveedor SMS está configurado.
- [ ] El booking RPC rechaza intervalos superpuestos incluso con dos solicitudes concurrentes.
- [ ] Turnstile se verifica por Siteverify desde `create-booking`, se valida hostname/action y se prueban límites por IP/teléfono.
- [ ] `create_public_booking` no es ejecutable por anon/authenticated; sólo la Edge Function service_role lo invoca.
- [ ] El cliente no queda suscrito a marketing por el mero hecho de reservar.
- [ ] El consentimiento para recordatorios de WhatsApp es opcional, separado y está desmarcado por defecto; las citas sin consentimiento no reciben recordatorios.
- [ ] En la tarjeta OTP puede activar y retirar el consentimiento de promociones.
- [ ] La quinta visita desbloquea facial y la décima desbloquea corte, exactamente una vez por cita completada.
- [ ] El canje del premio sólo se permite a administradores autorizados.
- [ ] Dos destinatarios activos reciben el aviso de una nueva cita; un destinatario bloqueado/eliminado no lo recibe.
- [ ] Los mensajes de WhatsApp usan plantillas aprobadas y los números están en formato internacional válido.
- [ ] El recordatorio no se envía a una cita cancelada y no requiere consentimiento de marketing.
- [ ] Se probó recuperación ante falla de SMS, Meta, Supabase y hosting.
- [ ] No hay `.env`, tokens, service-role keys ni credenciales dentro del repositorio o del bundle público.
- [ ] Se revisaron copias de seguridad y recuperación de Supabase.

## 11. Limitaciones conocidas

- La autenticación OTP depende del proveedor SMS, CAPTCHA y límites de Supabase Auth. El OTP mostrado en este portal es SMS; WhatsApp OTP sólo está disponible en Supabase con Twilio/Twilio Verify.
- El chatbot actual vive en el sitio web; no hay webhook entrante ni bot conversacional de WhatsApp.
- El recordatorio de cita por WhatsApp utiliza una casilla voluntaria; el cliente aún no valida la titularidad del número durante la reserva. Considera exigir OTP antes de activar recordatorios operativos.
- WhatsApp Cloud API requiere una cuenta Meta correctamente configurada, número remitente habilitado, token válido y plantillas aprobadas. El teléfono remitente y los teléfonos que reciben avisos son distintos.
- Los envíos externos pueden ser aceptados por Meta y fallar después en la entrega; revisa logs y estado de mensajes, no sólo la respuesta de la API.
- El catálogo de servicios se modifica actualmente desde Supabase, no desde el dashboard.
- La agenda es de un solo calendario; no tiene asignación multi-barbero. El horizonte máximo de reserva es de 60 días.
- Horarios, dirección y coordenadas del local deben confirmarse con Barber Cats.
- La casilla de recordatorio es una declaración de consentimiento, no comprueba por sí sola que quien reserva sea titular del teléfono. Para eliminar ese riesgo, exige OTP en el proceso de reserva antes de habilitar recordatorios.
- No existe envío masivo automatizado de promociones ni chatbot entrante de WhatsApp.
- La agenda de esta versión trabaja con un único calendario de servicio. Si Barber Cats agrega varios barberos atendiendo simultáneamente, debe ampliarse la asignación de recursos y las reglas de disponibilidad.
- Los horarios actuales están configurados de 10:00 a 21:00; confirma con Karen que coincidan con la operación real.
- La eliminación de destinatarios es lógica, no una destrucción física de los registros históricos.