# Reglas de trabajo

Mismas reglas que la app del taller (Servicio Santillanes), adaptadas a este proyecto.

## Cómo trabajar

- Trabaja por pasos. Al terminar cada cambio grande, detente, resume lo hecho y cómo probarlo, y espera confirmación antes de seguir.
- Si una instrucción es ambigua, pregunta antes de asumir.
- Antes de agregar cualquier dependencia que no esté ya en `web/package.json`, explica para qué sirve y espera confirmación.
- Usa versiones estables actuales.

## Datos

- No inventes datos: nada de precios, duraciones, horarios, servicios ni clientas de ejemplo fuera del modo de desarrollo. Los precios y servicios de `web/config.js` los define Gaby.
- Los datos de prueba deben verse claramente como prueba (por ejemplo, nombre «PRUEBA …»).

## Llaves y secretos

- Las llaves (Supabase, OpenAI, Telegram, Calendly, Google, Resend, `CRON_SECRET`) van en `web/.env.local` y en las variables de entorno de Vercel, nunca en el código ni en el repositorio.
- Si se agrega una variable nueva, documéntala en `web/.env.example` sin valor real.

## Código

- Código claro y comentado en español en las partes de lógica de negocio (citas, horarios, cancelaciones, sincronización con Calendly y Google Calendar).
- JavaScript, no TypeScript.
- Toda tabla nueva lleva Row Level Security desde su migración (RLS inline, como 008 y 012). En las server actions, además de RLS, filtra por usuario: son dos defensas, no quites una por la otra.
- Migraciones nuevas: siguiente número de la serie en `supabase/migrations/`, nunca editar una ya aplicada.

## Pantalla y conexión

- Prioriza que funcione bien en celular con pantalla pequeña y conexión lenta.
- Interfaz completamente en español de México.
