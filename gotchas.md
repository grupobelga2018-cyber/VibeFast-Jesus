# Gotchas (problemas conocidos)

Agrega cada problema nuevo con fecha (aaaa-mm-dd), qué pasó y cómo se resolvió.

## Entorno

- **Node:** el repo pide Node 20, 22 o 24+ (`engines`). Node 23 rompe el `yarn install` (`eslint-visitor-keys`). En esta compu hay Node 24.18 (2026-12-09), que sí entra en el rango; `.nvmrc` dice 22.
- **yarn 1.x con workspaces** (`web`, `docs`): nunca `npm install`. Las dependencias de la app se agregan con `yarn workspace web add <paquete>`.
- **En Vercel, Root Directory = `web`.**
- **`web/config.js` se evalúa al compilar:** cambiar precios, servicios o features en producción requiere un nuevo deploy.
- **`docs-content/` vive en la raíz**, no en `web/` (`web/lib/docs.js` lo resuelve con `..`).
- **MDX:** un `{texto}` en prosa rompe el build; escapar como `\{texto}`.
- **El middleware deja pasar todo si no hay variables de Supabase** (a propósito, para que la landing funcione sin configurar nada).
- **Compu lenta y con poca memoria** (2 núcleos, ~0.9 GB libres; ver `~/.claude/gotchas.md`): `yarn build` tarda; cerrar otras apps antes.

## Base de datos (Supabase)

- **IDs de Telegram no caben en `integer`:** `appointments.client_telegram_id` es `bigint` (migración 014).
- **Funciones con `security definer` deben fijar `search_path`** (`handle_new_user`, `set_updated_at`; migración 011). Hazlo en cualquier función nueva.
- **El panel solo lo ven los correos de `public.staff`** (migración 012). Un login con Google que no esté ahí no entra al dashboard.

## Calendly

- **Crear citas por API (`POST /invitees`) requiere plan de pago** de Calendly.
- **Calendly reescribe el título del evento en Google Calendar** con el nombre de la clienta y del dueño de la cuenta (Jesus Beltran). Hay código que lo limpia en todos los calendarios con permiso de escritura; si cambias la sincronización, no lo rompas.
- **A veces Calendly solo devuelve horarios entre semana:** el sábado del salón se ofrece aparte.
- **Una clienta de Calendly puede no estar en la tabla local:** la búsqueda por nombre consulta Calendly y Google Calendar en vivo, no solo `appointments`.
- **Cancelar desde Telegram debe cancelar en Calendly**, no solo cambiar el estado local.
- El servicio «tinte» de Calendly se muestra como «Tinte» en Telegram.

## Google Calendar

- **Las variables de Google OAuth se leen en tiempo de ejecución**, no al compilar. Si faltan en Vercel, la app no debe mostrar el calendario como conectado.
- **`.google-calendar-token.json` no se sube al deploy:** en Vercel se usa `GOOGLE_CALENDAR_REFRESH_TOKEN`.
- **Al cancelar quedaban eventos duplicados:** se borran todos los que coincidan y se bloquea que se vuelvan a crear al mismo tiempo. El `google_event_id` es único en `appointments` (migración 013).
- **La sincronización con Calendar corre después de que el webhook de Telegram responde**, para no pasar el tiempo límite de Telegram.
- **2026-12-10 · El permiso de Calendar vencía cada 7 días** (error «[gcal] refresh token: Bad Request») porque la app de Google (proyecto `color-hair-by-gabby`) estaba en modo «Prueba». Se publicó a producción, sin verificación de Google, y se reconectó. Si vuelve a fallar, revisa en Google Cloud → Público que siga «En producción» y pulsa «Volver a conectar» en el panel. En Vercel no hay `GOOGLE_CALENDAR_REFRESH_TOKEN`: el permiso vive en la tabla `google_calendar_auth`.

## Telegram

- `TELEGRAM_LOCAL_POLLER=1` en local pausa el webhook del bot en Vercel. Para reactivarlo: `POST https://<proyecto>.vercel.app/api/telegram/setup?key=…`.
- El chat ID de Gaby se obtiene con `/id` en el bot y va en `TELEGRAM_ADMIN_CHAT_ID`.

## Messenger e Instagram (Meta)

- **2026-12-09 · El token de la Página se filtró al imprimir un error de Graph API:** el mensaje «Malformed access token» repite el token completo. Nunca registres ni imprimas el texto de los errores de Graph API; solo `code`/`error_subcode` (así lo hace `lib/meta/client.js`).
- **El token de la Página se genera en Casos de uso → Messenger → «Configuración de Instagram»** (Agregar o eliminar páginas → Generar). El de «Configuración de la API de Messenger» no trae `instagram_manage_messages` y en Instagram da error 230.
- **Instagram exige «Permitir el acceso a los mensajes»** en la app del celular (Mensajes y respuestas a historias → Herramientas conectadas). No existe en la web; sin eso Graph da 200/2534041.
- **Los IDs de Meta (PSID/IGSID) van en `appointments.client_meta_id`**, nunca en `client_telegram_id` (migración 015). El chat del asistente se escribe `messenger:<id>` o `instagram:<id>`; lo separa `lib/appointments/clientContact.js`.
- **Ventana de 24 h:** Meta solo deja contestar hasta 24 h después del último mensaje de la clienta. El recordatorio de un día antes puede fallar; queda en el log como error de Meta y no rompe nada.
- **Mientras la app esté en desarrollo, solo contesta a cuentas con rol en la app.**
- **2026-12-09 · Token mal pegado en Vercel:** `META_PAGE_ACCESS_TOKEN` quedó con 1,639 caracteres (varios renglones de `.env.local`) y `fetch` tronaba con TypeError de encabezado. El log `[meta] … token_ok=… token_largo=…` lo detecta sin mostrar el valor. Las variables *Sensitive* no se pueden editar: se borran y se crean de nuevo, y luego **Redeploy**.
- **Para escribirle a la Página correcta usa `m.me/383685134836238`:** hay otro perfil con el mismo nombre y los mensajes ahí no llegan al webhook.

## Vercel

- **2026-12-09 · Un build falló en `next/font` (Google Fonts) con «Cannot read properties of null (reading '1')»:** fue momentáneo; otro Redeploy del mismo commit pasó.

## Pendientes por confirmar

- ¿Hay un proyecto Supabase de pruebas separado del de producción? Hoy solo existe `web/.env.local`.
- ¿Los precios y duraciones de `web/config.js` ya son los reales de Gaby?
