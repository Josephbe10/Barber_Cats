# THE BARBER CATS
## Plataforma de reservaciones, fidelidad y administración

**Stack:** Vue 3 · TypeScript · Vite · Supabase Auth · PostgreSQL/RLS · Supabase Edge Functions · WhatsApp Cloud API · Vercel

**Estado:** preparado para pruebas funcionales integradas en un proyecto Supabase de STAGING después de completar la configuración descrita aquí. **No declarar producción hasta terminar la matriz de aceptación y los bloqueadores de seguridad de este documento.**

Repositorio: https://github.com/Josephbe10/Barber_Cats  
Rama de implementación: security/production-readiness-final  
Pull request: https://github.com/Josephbe10/Barber_Cats/pull/5

---

## 1. Resumen ejecutivo

Barber Cats es una aplicación web para administrar citas, clientes, fidelidad, promociones y avisos internos. El proyecto tiene tres superficies:

1. **Portal del cliente:** catálogo de servicios, disponibilidad, reservación, asistente conversacional web y tarjeta de fidelidad.
2. **Panel administrativo:** agenda, clientes, ventas, métricas, control de citas, recompensas, promociones y números destinatarios de avisos.
3. **Servicios de servidor:** Supabase Auth/OTP, PostgreSQL con Row Level Security (RLS), funciones Edge y conexión con WhatsApp Cloud API.

La regla de fidelidad programada es:
- Quinta visita completada: se desbloquea un facial gratuito.
- Décima visita completada: se desbloquea un corte gratuito y el contador inicia un nuevo ciclo.
- El administrador debe registrar la cita como completada para acreditar el sello.
- El canje requiere autorización administrativa y queda registrado en el historial.

Los servicios de ejemplo incluidos en el esquema inicial reflejan los precios comunicados para Barber Cats:
- Corte Caballero: $150 MXN.
- Promo Jueves Estudiantes: $100 MXN.

Ambos se crean con una duración inicial de 30 minutos. Confirma la duración y el catálogo real antes de abrir el sistema al negocio.

## 2. Resultado de la auditoría del código

### Correcciones aplicadas en la rama de implementación

| Área | Hallazgo | Solución aplicada |
|---|---|---|
| Esquema de base de datos | El repositorio no incluía un script inicial para crear las tablas principales en un proyecto Supabase nuevo. | Se añadió SQL_00_ESQUEMA_BASE.sql con tablas, relaciones, índices y servicios de ejemplo. |
| SQL de producción | Dos funciones tenían delimitadores de bloque mal formados. | Se corrigió la apertura de los bloques PL/pgSQL a delimitadores $$ consistentes. |
| Reserva durante migración | La primera migración dejaba una RPC de reserva con permiso anónimo antes de instalar el hardening OTP. | La RPC intermedia queda revocada; la migración siguiente crea la versión OTP y concede ejecución sólo a authenticated. |
| Reservación sin titularidad | Una reserva podía depender de una validación de interfaz. | La RPC final compara el teléfono de la cita con el teléfono confirmado de la sesión Supabase. |
| Consultas por teléfono | Conocer un número no debe permitir consultar tarjeta o cancelar una cita. | Se utilizan sesiones OTP y RPC que deriva la identidad del teléfono desde auth.uid(). |
| Disponibilidad | Un error de Supabase podía producir horarios que parecían libres. | La interfaz falla de forma cerrada: no presenta horarios reservables ante error de consulta. |
| Empalmes | Dos solicitudes simultáneas podían competir por el mismo espacio. | La RPC comprueba intervalos y usa bloqueo transaccional antes de insertar la cita. |
| Fidelidad | Era necesario evitar acreditaciones repetidas o canjes no autorizados. | La acreditación y el canje se realizan con RPC transaccionales y rol administrativo. También se impide completar anticipadamente una cita futura. |
| Administrador | Un correo fijo en el frontend complicaba el cambio de responsable y no debía ser la autoridad real. | El acceso se decide mediante business_admins e is_business_admin(), no por una variable VITE_ADMIN_EMAIL. |
| Consentimientos | Marketing y recordatorios no deben considerarse el mismo permiso. | Se registran por separado; ambos están desactivados por defecto y se solicitan explícitamente. |
| Destinatarios WhatsApp | Se necesitaba agregar, bloquear y retirar números sin recompilar. | Se administra notification_recipients desde el panel, con baja lógica e historial. |
| Envío Meta | Una URL de administrador antigua podía usarse silenciosamente como destino. | ADMIN_PANEL_URL ahora es obligatoria y debe ser HTTPS válido. |
| Conectividad externa | Una petición a Meta podía tardar demasiado. | Se añadieron límites de tiempo a las solicitudes salientes. |
| Simulaciones | No existía una prueba automatizada práctica de reservas concurrentes. | Se añadió un simulador con OTP real, prueba anónima y escenarios de contención y horarios diferentes. |
| CI | El simulador debía revisarse sin ejecutar reservas reales. | GitHub Actions comprueba su sintaxis, además del build y el tipado de Edge Functions. |

### Qué significa la aprobación de CI

Un CI aprobado confirma que:
- npm puede instalar las dependencias bloqueadas.
- TypeScript/Vue compila.
- Vite produce el build.
- Deno revisa las dos Edge Functions.
- El archivo del simulador tiene sintaxis válida.

**No** confirma que tus credenciales de Supabase funcionen, que las migraciones se ejecuten en una base real, que el proveedor SMS entregue OTP, que Meta acepte las plantillas ni que los mensajes lleguen a los teléfonos. Esas pruebas deben hacerse en STAGING.

## 3. Alcance funcional real

### Reservaciones
El cliente selecciona servicio, fecha y hora. La disponibilidad se calcula a partir de intervalos ocupados obtenidos mediante una RPC que no expone nombre, teléfono ni identificador de cliente. Para reservar, el cliente verifica su teléfono por SMS. La RPC valida nuevamente la sesión, el teléfono, el servicio, el precio, la duración, el horario y los empalmes.

### Asistente conversacional
BookingChatbot.vue es un chatbot que vive dentro del sitio web. Puede guiar al usuario por el flujo de reservación y utiliza el mismo OTP y RPC que el formulario visual.

**No es un bot de mensajes entrantes de WhatsApp.** Para tener un bot dentro de WhatsApp será necesario desarrollar y configurar un webhook de mensajes entrantes, la lógica conversacional y la respuesta mediante Cloud API.

### Tarjeta digital
El cliente entra a /tarjeta, solicita un código SMS y consulta únicamente su ficha asociada al teléfono verificado. Puede consultar sus sellos, recompensas, historial y citas próximas. También puede cancelar una cita propia futura.

### Panel
El administrador entra en /admin con una cuenta de Supabase Auth. La cuenta debe tener un registro activo en public.business_admins. La autorización no depende de ocultar enlaces ni de un correo escrito en el frontend: RLS y las funciones de servidor deciden qué operaciones puede ejecutar.

### Promociones
El panel permite crear, activar, desactivar y eliminar promociones que aparecen en la web. También prepara un enlace y texto para difusión manual.

**No existe actualmente una cola de campañas promocionales masivas automatizadas por WhatsApp Cloud API.** El mensaje preparado debe revisarse y enviarse manualmente desde WhatsApp.

### Comunicación automática
Hay dos flujos salientes distintos:
- Aviso de una nueva reservación a los destinatarios internos activos.
- Recordatorio operativo al cliente que aceptó esa comunicación para esa cita.

La notificación de nueva cita se dirige al administrador, no confirma automáticamente la reservación al cliente. Esa confirmación automática al cliente todavía no está implementada.

---

## 4. Arquitectura y seguridad

### Componentes
- Frontend: Vue 3, TypeScript, Vue Router y Vite.
- Autenticación: Supabase Auth con contraseña para administrador y OTP SMS para cliente.
- Base de datos: PostgreSQL gestionado por Supabase.
- Autorización: RLS y funciones SQL SECURITY DEFINER con search_path controlado.
- Automatización: Supabase Edge Functions.
- Mensajería: WhatsApp Cloud API de Meta.
- Hosting: Vercel o un hosting estático compatible con fallback a index.html.

### Acceso por rol
- Los clientes autenticados por OTP pueden consultar sus datos, no los de otras personas.
- Los usuarios con registro activo en business_admins pueden operar el panel.
- Los visitantes anónimos pueden consultar catálogo y sólo los intervalos ocupados necesarios para elegir horario.
- Los visitantes anónimos no deben poder crear citas, consultar tarjetas ni cancelar citas.

### Secretos
Nunca publiques:
- SUPABASE_SERVICE_ROLE_KEY.
- META_WHATSAPP_TOKEN.
- WEBHOOK_SHARED_SECRET.
- Contraseñas de administrador.
- Tokens de sesión de clientes.

La clave anon/publishable de Supabase es una clave pública del cliente, pero no reemplaza RLS. Todo secreto de privilegio vive en Supabase Edge Function Secrets o Vault, nunca en variables VITE_*.

---

## 5. Requisitos e instalación local

Requisitos:
- Node.js 22.22 o superior; se recomienda Node 24.
- npm.
- Cuenta Supabase.
- Supabase CLI para desplegar Edge Functions.
- Proveedor SMS habilitado en Supabase Auth.
- Cuenta Meta Business y WhatsApp Business Platform si se usarán notificaciones automáticas.

Instalación:

~~~bash
npm ci
cp .env.example .env
~~~

Configura en .env:
- VITE_SUPABASE_URL
- VITE_SUPABASE_ANON_KEY
- BARBER_STAGING_PROJECT_REF para el simulador.

Inicia el entorno local:

~~~bash
npm run dev
~~~

Compila:

~~~bash
npm run build
~~~

Verifica la sintaxis del simulador:

~~~bash
npm run check:simulator
~~~

El archivo .env debe permanecer fuera de Git. El archivo .env.example sólo contiene nombres de variables y placeholders seguros.

---

## 6. Crear un proyecto Supabase nuevo

Para una instalación completamente nueva, ejecuta los archivos en este orden:

1. Crea el proyecto Supabase.
2. En Authentication → Users, crea el primer usuario administrador.
3. Ejecuta supabase/SQL_00_ESQUEMA_BASE.sql.
4. Abre supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql, sustituye admin@example.com por el correo del primer administrador y ejecuta el archivo.
5. Abre supabase/SQL_HARDENING_AND_RECIPIENTS.sql, sustituye su placeholder admin@example.com por el mismo correo de Auth y ejecuta el archivo completo.
6. Habilita Authentication → Providers → Phone y configura el proveedor SMS.
7. Configura límites de envío OTP y protecciones antiabuso.
8. Comprueba nombres, precios, duraciones y horarios del catálogo.

### Función de cada script

| Archivo | Función |
|---|---|
| SQL_00_ESQUEMA_BASE.sql | Crea servicios, clientes, citas, tarjetas e historial para una base vacía. Inserta dos servicios iniciales. |
| SQL_PRODUCCION_Y_SEGURIDAD.sql | Índices anti-empalmes, validaciones, RPC de disponibilidad, reglas iniciales y RLS. Deja temporalmente bloqueada la RPC intermedia de reserva. |
| SQL_HARDENING_AND_RECIPIENTS.sql | Instala reserva OTP, acceso privado a tarjeta/cancelaciones, roles, recompensas, consentimiento y destinatarios internos. |
| SQL_RECORDATORIOS.sql | Configura cron para recordar citas cuando esté habilitada la mensajería y Vault. |
| SQL_LIMPIAR_SIMULACIONES.sql | Elimina únicamente registros de prueba con prefijo reservado, sólo en STAGING. |

No omitas el tercer paso de seguridad. Si sólo ejecutas SQL_PRODUCCION_Y_SEGURIDAD.sql, las reservas quedan bloqueadas intencionalmente hasta instalar la versión OTP del siguiente script.

### Si ya tienes datos en Supabase

No ejecutes SQL_00_ESQUEMA_BASE.sql a ciegas en una base existente. Primero:
1. Haz respaldo.
2. Verifica que existan las tablas y columnas esperadas.
3. Comprueba duplicados de teléfonos y tarjetas.
4. Revisa restricciones y llaves foráneas.
5. Ajusta una migración incremental para esa instancia.

El script de esquema base está pensado para una base nueva. CREATE TABLE IF NOT EXISTS no transforma automáticamente un modelo previo personalizado.

### Bootstrap del administrador

El primer correo debe coincidir en Auth y en los dos scripts que contienen el placeholder. Después verifica:

~~~sql
select u.email, ba.role, ba.is_active
from public.business_admins ba
join auth.users u on u.id = ba.user_id;
~~~

La función is_business_admin() debe devolver true para la cuenta administradora.

---

## 7. Transferir el administrador temporal a Karen

Hay tres configuraciones independientes:

1. **Cuenta del panel:** usuario de Supabase Auth con correo y contraseña, autorizado en business_admins.
2. **Destinatarios internos:** números en notification_recipients que reciben avisos de nuevas citas.
3. **Remitente de WhatsApp:** número registrado en Meta, definido mediante META_PHONE_NUMBER_ID y META_WHATSAPP_TOKEN.

### Procedimiento
1. Crea el usuario de Karen en Supabase Auth.
2. Inserta su UUID y correo en public.business_admins con role='owner' e is_active=true. Hazlo desde SQL Editor con una cuenta autorizada.
3. Verifica que Karen pueda iniciar sesión y que is_business_admin() devuelva true.
4. Agrega su teléfono en /admin → Destinatarios WhatsApp si debe recibir avisos.
5. Comprueba un aviso real en STAGING.
6. Cuando Karen confirme el acceso, desactiva tu usuario temporal con is_active=false si ya no debe administrar el negocio.
7. Conserva tu acceso de soporte sólo si lo acuerdan explícitamente.

### Cambiar el número remitente
Cuando Barber Cats registre su número definitivo en Meta:
- Completa el alta/verificación del número en WhatsApp Business Platform.
- Actualiza META_PHONE_NUMBER_ID y META_WHATSAPP_TOKEN en Supabase Edge Function Secrets.
- Comprueba las plantillas y un envío de prueba.
- No es necesario recompilar el frontend para cambiar el remitente de la Cloud API.

El número temporal que recibe avisos no es necesariamente el remitente. Se administra por separado.

---

## 8. WhatsApp Cloud API: avisos de nuevas reservaciones

Configura en Supabase → Edge Functions → Secrets:

| Secreto | Uso |
|---|---|
| META_WHATSAPP_TOKEN | Token de acceso de WhatsApp Cloud API. |
| META_PHONE_NUMBER_ID | ID del número remitente de Meta. |
| META_GRAPH_API_VERSION | Versión Graph API; el código usa v27.0 por defecto. |
| META_NEW_APPOINTMENT_TEMPLATE | Nombre de la plantilla aprobada; por defecto nueva_reserva. |
| ADMIN_PANEL_URL | URL HTTPS real del panel; ahora es obligatoria. |
| WEBHOOK_SHARED_SECRET | Secreto aleatorio largo compartido con el webhook. |

SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY son variables servidor administradas por Supabase. No las pongas en el frontend.

Despliegue:

~~~bash
supabase functions deploy notify-admin-whatsapp --no-verify-jwt
~~~

La función se despliega con --no-verify-jwt porque autentica el webhook mediante x-webhook-secret. No omitas la comprobación de ese secreto ni lo publiques.

En Database → Webhooks configura:
- Tabla appointments.
- Evento INSERT.
- URL de la función notify-admin-whatsapp.
- Content-Type: application/json.
- x-webhook-secret: mismo valor de WEBHOOK_SHARED_SECRET.

### Plantilla nueva_reserva
Debe estar aprobada en Meta WhatsApp Manager, idioma es_MX, con cuatro variables de cuerpo en este orden:
1. Nombre del cliente.
2. Fecha y hora.
3. Servicio y precio.
4. URL del panel.

Sólo se notifican destinatarios activos, no bloqueados y con deleted_at nulo. Cada combinación de cita y destinatario se registra en whatsapp_notification_logs para reducir duplicados.

Una respuesta aceptada por Meta no asegura que el destinatario haya leído el mensaje. Si Meta aceptó el envío pero falló la actualización de la bitácora, puede quedar incertidumbre sobre si un reintento duplicaría el mensaje; verifica el estado del proveedor antes de reintentar.

La versión Graph API v27.0 es la versión más reciente que Meta muestra al 9 de diciembre de 2026. Revisa el changelog oficial antes de futuras actualizaciones:
https://developers.facebook.com/docs/graph-api/changelog/

---

## 9. Administración de destinatarios internos

Desde /admin → Destinatarios WhatsApp:
- Agregar un número y su etiqueta.
- Activar o desactivar.
- Bloquear o desbloquear.
- Eliminar mediante baja lógica.
- Registrar nuevamente el número después de darlo de baja.

La baja lógica evita nuevas notificaciones y conserva la referencia histórica. No bloquea al contacto dentro de la aplicación WhatsApp.

Los números se almacenan normalizados. La función acepta números mexicanos y números internacionales con formato E.164 de 11 a 15 dígitos.

---

## 10. Recordatorios automáticos a clientes

El recordatorio operativo es independiente del consentimiento comercial. El cliente puede aceptar de forma opcional recibir un recordatorio para una cita concreta; la casilla viene desmarcada por defecto.

La función sólo procesa citas:
- Confirmadas.
- Dentro de la ventana aproximada de una hora.
- Con whatsapp_service_opt_in=true.
- Con reminder_sent=false.

Configura:
- META_WHATSAPP_TOKEN.
- META_PHONE_NUMBER_ID.
- META_GRAPH_API_VERSION.
- REMINDER_TEMPLATE_NAME (por defecto recordatorio_cita).
- WEBHOOK_SHARED_SECRET.

Despliega:

~~~bash
supabase functions deploy send-appointment-reminders
~~~

Esta función conserva la verificación JWT estándar de Supabase. El cron envía el encabezado Authorization con la service_role key tomada de Vault y el secreto compartido en x-webhook-secret.

En Supabase Vault crea:
- barber_supabase_url.
- barber_service_role_key.
- barber_webhook_shared_secret.

El último valor debe coincidir exactamente con WEBHOOK_SHARED_SECRET de Edge Functions.

Ejecuta supabase/SQL_RECORDATORIOS.sql. Requiere pg_cron, pg_net y Vault disponibles en el proyecto/plan. Comprueba que exista el job barber-appointment-reminders en cron.job y revisa los logs de la función.

### Plantilla recordatorio_cita
Debe estar aprobada en idioma es_MX con tres variables:
1. Nombre del cliente.
2. Servicio.
3. Fecha y hora.

La función consulta y reclama la cita para reducir duplicados. Aun así existe una pequeña carrera distribuida si la cita se cancela después de la última comprobación del estado y antes del envío a Meta; concilia esos casos mediante logs.

---

## 11. Promociones: qué está y qué no está implementado

Implementado:
- Crear, activar, desactivar y eliminar promociones.
- Mostrar promociones activas en la web de clientes.
- Preparar texto y enlace para compartir manualmente por WhatsApp.
- Administrar consentimiento comercial desde la tarjeta OTP.

No implementado:
- Campañas masivas automáticas por WhatsApp Cloud API.
- Segmentación de audiencias.
- Cola de envíos, reintentos y bitácora de campañas.
- Gestión de opt-out comercial entrante por webhook.
- Chatbot de conversaciones entrantes de WhatsApp.

No suscribas a un cliente a promociones por el simple hecho de reservar. El consentimiento comercial debe ser explícito, registrado y revocable. La promoción de estudiantes comprueba que el día sea jueves, pero no verifica digitalmente una credencial escolar; el personal debe comprobarla en el local.

---

## 12. Simular reservas de varias personas en STAGING

Se añadió scripts/simulate-reservations.mjs. El simulador no usa service_role: solicita OTP SMS a cada participante, verifica los códigos y usa las sesiones resultantes para probar la RPC como lo haría un cliente.

### Configuración
En el archivo .env local define:
- VITE_SUPABASE_URL: URL del proyecto de STAGING.
- VITE_SUPABASE_ANON_KEY: clave pública del mismo proyecto.
- BARBER_STAGING_PROJECT_REF: project ref de ese proyecto.

El simulador verifica que el host sea exactamente REF.supabase.co. Aun así, confirma cuidadosamente que sea STAGING y no producción.

### Escenario 1: contención por el mismo horario

~~~bash
npm run simulate:reservas
~~~

Todos los clientes intentan reservar el mismo servicio y horario en paralelo. Resultado esperado:
- Exactamente una solicitud obtiene la reserva.
- Las demás son rechazadas por el bloqueo/validación de empalmes.
- La consulta posterior de disponibilidad refleja la reserva ganadora.

### Escenario 2: horas diferentes

~~~bash
npm run simulate:reservas -- --distinct
~~~

Cada cliente solicita un intervalo distinto del mismo día. Resultado esperado: todas las reservas válidas se guardan.

### Qué hace el simulador
1. Comprueba el host de STAGING.
2. Exige escribir SIMULAR EN STAGING.
3. Pide de 2 a 10 teléfonos de prueba diferentes.
4. Envía OTP SMS y solicita cada código.
5. Lee los servicios activos y la disponibilidad.
6. Rechaza si el horario ya está ocupado.
7. Prueba que una reserva anónima sea rechazada.
8. Ejecuta las solicitudes concurrentes.
9. Verifica que la disponibilidad muestre las citas aceptadas.

Usa sólo teléfonos de prueba que controles o cuyos titulares acepten participar. El proveedor SMS puede generar cargos. El simulador crea usuarios Auth y deja citas/clientes de prueba en STAGING. No ejecuta limpieza automática.

### Limpiar simulaciones
1. Revisa los registros cuyos nombres comiencen con SIMULACION BARBER CATS.
2. Confirma que estás conectado a STAGING.
3. Ejecuta supabase/SQL_LIMPIAR_SIMULACIONES.sql.
4. Si deseas eliminar también los usuarios de Auth creados para la prueba, hazlo por separado desde Supabase Authentication → Users después de confirmar que son cuentas de prueba.

El SQL de limpieza elimina eventos, citas, tarjetas y clientes con ese prefijo. Nunca uses ese prefijo en clientes reales.

---

## 13. Matriz de aceptación antes de producción

| Prueba | Resultado requerido |
|---|---|
| Catálogo con sesión anónima | Servicios activos visibles. |
| Disponibilidad normal | Se muestran los intervalos realmente libres. |
| Error de RPC de disponibilidad | No se muestran horarios como reservables. |
| Reservar sin OTP | Rechazo en interfaz y servidor. |
| Reservar con OTP y teléfono coincidente | Cita confirmada. |
| OTP de teléfono distinto al de la reserva | Rechazo. |
| Reserva anónima con clave pública | Rechazo. |
| Varias personas al mismo horario | Sólo una cita creada. |
| Varias personas en horas distintas | Todas las citas válidas creadas. |
| Consultar tarjeta sólo con teléfono | Rechazo; se requiere OTP. |
| Cancelar cita de otro cliente | Rechazo. |
| Cancelar cita propia futura | Éxito. |
| Completar una cita futura | Rechazo. |
| Completar una cita dos veces | Segundo intento rechazado. |
| Quinta visita completada | Facial desbloqueado. |
| Décima visita completada | Corte gratis desbloqueado y contador reiniciado. |
| Canje como cliente | Rechazo. |
| Canje como admin | Canje registrado una sola vez. |
| Dos destinatarios activos | Ambos reciben aviso. |
| Destinatario bloqueado/eliminado | No recibe avisos nuevos. |
| Cliente sin consentimiento de recordatorio | No recibe recordatorio. |
| Cliente sin consentimiento de marketing | No recibe promociones comerciales. |
| Meta sin token o plantilla aprobada | Error controlado y visible en logs. |
| Admin desactivado | RLS deniega las operaciones administrativas. |

Prueba también:
- OTP incorrecto, expirado y reenvío.
- Servicio de 60/90 minutos y empalme parcial.
- Cancelación mientras el recordatorio está en ejecución.
- Supabase, SMS, Meta y hosting temporalmente fuera de servicio.
- Navegación móvil, escritorio y conexión lenta.
- Cambio de admin temporal a Karen.

---

## 14. Riesgos y bloqueadores que siguen abiertos

### Bloqueadores antes de producción
1. **CAPTCHA y límites de abuso:** OTP comprueba el teléfono, pero el sistema aún requiere CAPTCHA/Turnstile verificado en servidor y limitación de frecuencia para frenar bots y abuso de SMS/reservas.
2. **Migraciones reales:** los SQL deben ejecutarse y probarse en STAGING. El CI no ejecuta migraciones en Supabase.
3. **OTP real:** comprobar entrega SMS, expiración, reenvío y límites del proveedor.
4. **WhatsApp real:** comprobar número remitente, token, permisos WABA, plantillas y entrega a teléfonos de prueba.
5. **Catálogo y horarios:** confirmar duración, precios, horarios y días de cierre con Karen.
6. **Agenda de un calendario:** la versión actual considera un único calendario de atención. Si existen varios barberos atendiendo simultáneamente, se requiere un modelo por recurso/barbero.
7. **Respaldos y recuperación:** configurar backup y procedimiento de recuperación del proyecto Supabase.

### Límites de funcionalidad
- No hay campañas promocionales masivas automáticas.
- No hay chatbot entrante de WhatsApp.
- No hay confirmación automática al cliente por WhatsApp al crear la cita; el aviso automático actual se dirige al administrador.
- La promoción de jueves limita el día, pero la credencial de estudiante se valida presencialmente.
- Los envíos externos dependen de Meta, sus plantillas, tokens, calidad del número y disponibilidad.
- Una respuesta HTTP aceptada por Meta no implica necesariamente que el destinatario haya leído el mensaje.

---

## 15. Privacidad y archivos de entrega

- No subas .env, claves service_role, tokens de Meta, contraseñas ni tokens de sesión a GitHub.
- Comparte .env.example, no un .env real.
- Si un token privilegiado se compartió accidentalmente, rótalo inmediatamente.
- Usa datos ficticios y teléfonos de prueba en STAGING.
- Restringe accesos de Supabase, Meta y Vercel a quienes administran el negocio.

**Advertencia sobre paquetes anteriores:** el archivo barber-cats-final-completo.zip entregado durante el desarrollo contenía un .env con identificadores de administrador de frontend. No compartas ese ZIP como versión final. El repositorio actual no debe incluir .env; genera un nuevo paquete desde la rama revisada y comprueba su contenido antes de enviarlo.

---

## 16. Despliegue y CI

Variables en Vercel:
- VITE_SUPABASE_URL.
- VITE_SUPABASE_ANON_KEY.

vercel.json configura el fallback de rutas SPA y encabezados básicos de seguridad. Confirma que /reservar, /tarjeta y /admin abren directamente.

GitHub Actions comprueba:
- npm ci.
- npm run build: vue-tsc y Vite.
- node --check del simulador.
- deno check de notify-admin-whatsapp y send-appointment-reminders.

El CI verde no sustituye pruebas en STAGING ni verificación de Meta.

---

## 17. Procedimiento de entrega

1. Revisar el pull request de implementación antes de fusionarlo.
2. Ejecutar las migraciones en STAGING en el orden indicado.
3. Activar Phone Auth y comprobar OTP.
4. Desplegar las Edge Functions y configurar secretos.
5. Configurar webhook de citas y cron de recordatorios si se utilizarán.
6. Ejecutar los dos escenarios del simulador.
7. Completar la matriz de aceptación y guardar evidencias sin datos personales.
8. Crear la cuenta de Karen y validar su rol antes de desactivar el acceso temporal.
9. Registrar el remitente definitivo de WhatsApp Business cuando Karen lo proporcione.
10. Desplegar producción sólo cuando todos los bloqueadores estén cerrados.

**No hagas merge ni despliegue por el solo hecho de que CI esté verde.** La compilación, la base de datos, OTP y la mensajería externa requieren comprobaciones distintas.

---

## 18. Referencias oficiales

- Supabase Phone Auth / OTP: https://supabase.com/docs/guides/auth/phone-login
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase Edge Functions: https://supabase.com/docs/guides/functions
- Meta Graph API changelog: https://developers.facebook.com/docs/graph-api/changelog/
- Meta WhatsApp Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api
