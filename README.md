# The Barber Cats — Reservaciones, fidelidad y administración

Aplicación web de Barber Cats construida con Vue 3, TypeScript, Vite y Supabase. Incluye reservaciones con verificación OTP, panel de administración por rol en base de datos, tarjeta de fidelidad y funciones Edge para avisos operativos por WhatsApp.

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


## 3. Preparar Supabase (orden obligatorio)

1. Crea el proyecto Supabase.
2. En **Authentication → Users**, crea la cuenta del administrador de Barber Cats. Usa una cuenta dedicada al negocio, no una cuenta de desarrollo personal.
3. Abre `supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql`, cambia el correo `admin@example.com` en sus políticas provisionales por el correo real del administrador y ejecuta el archivo completo en **SQL Editor**.
4. Abre `supabase/SQL_HARDENING_AND_RECIPIENTS.sql`. En la sección **BOOTSTRAP**, cambia `admin@example.com` por el mismo correo de la cuenta que ya creaste en Supabase Auth. Ejecuta el archivo completo.
5. Verifica el registro del administrador con `select u.email, ba.role, ba.is_active from public.business_admins ba join auth.users u on u.id = ba.user_id;`. Después inicia sesión en `/admin`; el panel comprueba `is_business_admin()` con la sesión real.
6. En **Authentication → Providers**, habilita Phone y configura un proveedor SMS válido. El portal de fidelidad y el flujo de reservación envían un código OTP por SMS. La consulta de la tarjeta, la cancelación y la creación de citas sólo se permiten después de verificar el teléfono. Configura límites de envío, CAPTCHA/anti-abuso y las políticas de expiración de OTP de acuerdo con tu proyecto.
7. Confirma que el horario operativo almacenado en el SQL (10:00–21:00, `America/Mexico_City`) y los servicios/precios de `public.services` coincidan con los acuerdos de Barber Cats. El servidor valida el precio y la duración desde esa tabla.

La migración `SQL_HARDENING_AND_RECIPIENTS.sql` hace lo siguiente:

- Sustituye las consultas públicas de clientes por acceso con sesión telefónica verificada mediante OTP.
- Elimina las RPC antiguas `lookup_customer_public` y `cancel_appointment_by_phone`, que confiaban sólo en un teléfono escrito.
- Exige que las citas públicas se creen mediante `create_public_booking`; si falta el RPC, el frontend falla de forma segura.
- Serializa reservas y valida intervalos para evitar que se solapen.
- Completa una cita y acredita su sello en una sola transacción.
- Canjea premios mediante RPC autorizado para administradores.
- Registra consentimiento de marketing sólo cuando el cliente autenticado y verificado lo cambia desde su tarjeta digital. Reservar una cita no suscribe a promociones.
- Registra por separado el consentimiento opcional y por cita para recibir recordatorios operativos por WhatsApp; los recordatorios sólo se envían a citas con esa casilla aceptada.
- Crea `notification_recipients` para administrar varios números de avisos de nuevas citas y `whatsapp_notification_logs` para registrar intentos.
- Restringe las tablas con RLS y el rol `business_admins`.

**Atención a datos existentes:** la migración se detiene si detecta teléfonos duplicados una vez normalizados o más de una tarjeta de fidelidad por cliente. Resuelve esos duplicados antes de volver a ejecutarla; no borres registros a ciegas.

## 4. Desplegar funciones de WhatsApp

Las Edge Functions se ejecutan en el servidor. No coloques sus secretos en `.env` del frontend. Configura estos secretos desde Supabase Dashboard → Edge Functions → Secrets o con `supabase secrets set`:

| Secreto | Uso |
|---|---|
| `META_WHATSAPP_TOKEN` | Token de acceso de WhatsApp Cloud API. |
| `META_PHONE_NUMBER_ID` | ID del número remitente de WhatsApp Business. |
| `WEBHOOK_SHARED_SECRET` | Secreto aleatorio compartido para autenticar el webhook de base de datos. |
| `META_GRAPH_API_VERSION` | Versión Graph API compatible con tu app de Meta; actualmente el código usa `v27.0` por defecto. |
| `META_NEW_APPOINTMENT_TEMPLATE` | Plantilla aprobada para aviso de nueva cita; por defecto `nueva_reserva`. |
| `REMINDER_TEMPLATE_NAME` | Plantilla aprobada de recordatorio; por defecto `recordatorio_cita`. |
| `ADMIN_PANEL_URL` | URL pública del panel, por ejemplo `https://tu-dominio.com/admin`. |

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` son variables de entorno proporcionadas por Supabase a las Edge Functions. Nunca las copies al frontend.

Despliega las funciones:

```bash
supabase functions deploy notify-admin-whatsapp --no-verify-jwt
supabase functions deploy send-appointment-reminders
```

`notify-admin-whatsapp` comprueba `x-webhook-secret`, por eso se despliega con `--no-verify-jwt`; la función valida el secreto propio antes de procesar datos. En **Database → Webhooks**, crea un webhook para `appointments`, evento `INSERT`, apuntando a `/functions/v1/notify-admin-whatsapp`. Incluye `Content-Type: application/json` y `x-webhook-secret: <mismo valor de WEBHOOK_SHARED_SECRET>`. No publiques el secreto en capturas, logs o repositorios.

### Plantillas requeridas en WhatsApp Manager

Crea y espera la aprobación de estas plantillas en idioma `es_MX`:

- `nueva_reserva`: cuatro variables de cuerpo, en este orden: nombre del cliente, fecha/hora, servicio y precio, URL del panel administrativo.
- `recordatorio_cita`: tres variables de cuerpo, en este orden: nombre del cliente, servicio, fecha/hora.

Los nombres, idioma y cantidad/orden de variables deben coincidir exactamente con lo configurado en Meta. La API puede rechazar mensajes si la plantilla o parámetros no coinciden.

## 5. Administrar varios teléfonos destinatarios

Después de ejecutar la migración y entrar como administradora, abre el panel → **Destinatarios WhatsApp**. Allí puedes:

- Agregar un número con una etiqueta, por ejemplo “Karen — Administración”.
- Bloquear/desbloquear temporalmente un destinatario.
- Activar/desactivar un destinatario.
- Eliminarlo mediante baja lógica; deja de recibir notificaciones y conserva la referencia histórica del registro.
- Volver a registrar posteriormente el mismo número: la restricción única sólo aplica a los registros no eliminados.

Sólo los destinatarios activos, no bloqueados y no eliminados reciben los avisos de nuevas reservaciones. La función manda la notificación de una reserva a cada destinatario de esta lista. El bloqueo aquí significa **dejar de enviarle avisos desde Barber Cats**, no bloquear al número dentro de WhatsApp.

## 6. Recordatorios automáticos a clientes

El recordatorio es una comunicación operativa de la cita y no depende del consentimiento para promociones. La función busca citas confirmadas que comienzan dentro de la ventana de una hora y que tienen `whatsapp_service_opt_in = true`, reclama cada cita para evitar ejecuciones concurrentes y marca el envío tras la aceptación del proveedor. El cliente acepta este recordatorio de forma separada y opcional al reservar, tanto en el formulario como en el chatbot web. La reserva no activa este consentimiento por defecto; el cliente debe marcar expresamente la casilla opcional del formulario.

Para programarla:

1. En Supabase → Vault → Secrets registra `barber_supabase_url`, `barber_service_role_key` y `barber_webhook_shared_secret`.
2. El valor de `barber_webhook_shared_secret` debe ser exactamente el mismo que `WEBHOOK_SHARED_SECRET` de Edge Functions.
3. Ejecuta `supabase/SQL_RECORDATORIOS.sql` en SQL Editor. Requiere que estén disponibles `pg_cron`, `pg_net` y Vault en el plan/proyecto.
4. Revisa en `cron.job` que exista `barber-appointment-reminders` y comprueba los logs de la función.

## 7. Alcance real de promociones

El panel permite publicar promociones en el sitio y generar enlaces/mensajes de WhatsApp para difusión manual. **Este repositorio todavía no contiene un envío masivo automatizado de campañas promocionales por WhatsApp Cloud API.** Esa función debe desarrollarse por separado con consentimiento registrado, plantillas de marketing aprobadas, bajas/opt-out, segmentación, límites de Meta, control de costos y bitácora de entregas. No confundas los avisos operativos de nuevas citas con campañas comerciales.

## 8. Desplegar el frontend

Puedes desplegar el sitio en Vercel u otro hosting estático compatible. En el proveedor configura estas variables en el entorno Production:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- La cuenta administrativa autorizada en `business_admins` (no se configura mediante variables `VITE_*`).

Ejecuta el build y confirma que la ruta `/admin` carga correctamente. Las reglas de RLS son la protección real; ocultar una pestaña en el frontend no sustituye los permisos de base de datos.

## 9. Comprobaciones antes de abrir al público

- [ ] Se ejecutaron las dos migraciones SQL en el orden indicado.
- [ ] Existe una cuenta administrativa y `is_business_admin()` devuelve `true` para ella.
- [ ] Una cuenta normal no puede entrar al panel ni consultar datos de clientes de otros.
- [ ] Una persona no puede consultar tarjeta o cancelar cita sólo conociendo un número.
- [ ] El OTP funciona con un teléfono de prueba y el proveedor SMS está configurado.
- [ ] El booking RPC rechaza intervalos superpuestos incluso con dos solicitudes concurrentes.
- [ ] Se integró CAPTCHA/Turnstile verificado por servidor y se limitó el abuso del RPC público antes de difundir la URL.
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

## 10. Limitaciones conocidas

- La autenticación OTP depende del proveedor SMS y de la configuración/rate limits de Supabase Auth.
- WhatsApp Cloud API requiere una cuenta Meta correctamente configurada, número habilitado, token válido y plantillas aprobadas.
- Los envíos externos pueden ser aceptados por Meta y fallar después en la entrega; revisa logs y estado de mensajes, no sólo la respuesta de la API.
- La reservación pública todavía no valida un CAPTCHA/Turnstile en el servidor ni tiene un límite de frecuencia por IP. Antes de difundir el enlace públicamente, integra verificación anti-bots en una Edge Function y revoca el acceso anónimo directo al RPC de reservación, o coloca una protección equivalente en una capa de confianza.
- La agenda de esta versión trabaja con un único calendario de servicio. Si Barber Cats agrega varios barberos atendiendo simultáneamente, debe ampliarse la asignación de recursos y las reglas de disponibilidad.
- Los horarios actuales están configurados de 10:00 a 21:00; confirma con Karen que coincidan con la operación real.
- La eliminación de destinatarios es lógica, no una destrucción física de los registros históricos.

## 8. Diferencia entre administrador, destinatario y número remitente

Son tres configuraciones independientes:

1. **Cuenta que entra al panel:** usuario de Supabase Auth (correo y contraseña) autorizado por la tabla `public.business_admins`. El frontend consulta `is_business_admin()`; no depende de un correo fijo en `VITE_*`.
2. **Destinatarios de avisos internos:** números registrados en `public.notification_recipients`. Son las personas que reciben avisos de nuevas citas. Puedes registrar tu número temporal ahora y agregar el de Karen posteriormente. Desde el panel se puede bloquear, desactivar o eliminar lógicamente un número sin recompilar el sitio.
3. **Número remitente de WhatsApp Business:** el número registrado en Meta, representado por `META_PHONE_NUMBER_ID` y `META_WHATSAPP_TOKEN` en Supabase Edge Function Secrets. Cuando Barber Cats use su número definitivo, habilítalo en Meta y sustituye los secretos; no cambies el remitente editando la lista de destinatarios.

### Transferir el panel a Karen

1. Crea la cuenta de Karen en Supabase Auth.
2. Inserta su usuario en `public.business_admins` con rol `owner` y `is_active=true`.
3. Verifica que Karen pueda iniciar sesión y que `is_business_admin()` devuelva `true`.
4. Desactiva tu usuario temporal (`is_active=false`) cuando termine la transición. Conserva tu propio acceso sólo si acuerdan que seguirás dando soporte.
5. Cambiar el usuario de administración no cambia el número remitente de Meta ni los teléfonos destinatarios; son configuraciones independientes.

No guardes tokens de Meta, la clave `service_role` ni contraseñas en GitHub o en variables `VITE_*`. Los secretos de WhatsApp viven únicamente en Supabase Edge Function Secrets.

## 9. Alcance real de la mensajería

- `BookingChatbot.vue` es un asistente conversacional **dentro de la página web**; no es un bot que recibe mensajes entrantes de WhatsApp.
- Los avisos de nuevas reservaciones al administrador y los recordatorios operativos al cliente son automatizaciones salientes distintas.
- La sección de promociones permite publicar promociones y preparar/copiar un enlace y mensaje para difusión manual. **No existe todavía una cola de campañas masivas automatizadas** por WhatsApp. Para ofrecerla hacen falta una función de campañas, consentimiento comercial registrado, plantillas de marketing aprobadas, bajas/opt-out, límites de Meta, control de costos y bitácora.
- La promoción del jueves valida el día, pero la condición de estudiante debe verificarse en la barbería.
- Antes de producción configura CAPTCHA/protección anti-abuso y límites de envío OTP en Supabase Auth. Ejecuta las pruebas de aceptación en staging.

