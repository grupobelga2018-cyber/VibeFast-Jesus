# Datos reales y pruebas

Lección del taller: el 2026-11-03 una prueba en el navegador guardó un cliente «PRUEBA error» en la base real. Aquí el riesgo es mayor, porque la app también escribe fuera de la base: manda mensajes de Telegram a clientas y a Gaby, crea y cancela citas en Calendly y crea y borra eventos en Google Calendar.

## Reglas

- Nunca escribas datos de prueba en la base de producción. Si no hay un proyecto Supabase de pruebas separado, pregunta antes de guardar cualquier cosa.
- Migraciones: primero en pruebas (si existe), luego en producción, y avisa antes de aplicarlas en producción.
- Pregunta antes de borrar cualquier cosa en producción (filas, citas, eventos de calendario).
- No mandes mensajes de Telegram a clientas reales ni a `TELEGRAM_ADMIN_CHAT_ID` en pruebas sin avisar antes.
- No crees ni canceles citas reales en Calendly ni eventos en el calendario real del salón para probar. Usa citas marcadas como prueba y bórralas al terminar, con permiso.
- `TELEGRAM_LOCAL_POLLER=1` en local pausa el bot de Vercel: si lo usas, avisa y vuelve a dejarlo como estaba (`/api/telegram/setup`).
- En pruebas en el navegador, elige campos por referencia (`ref`), no por coordenadas de captura.
