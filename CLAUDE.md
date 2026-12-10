# Hair Color by Gabby · app de citas (sobre VibeFast)

## Contexto

Salón de belleza de Gaby Carmona («Hair Color by Gabby»). La app sale del boilerplate VibeFast del curso de vibecoding (Remotto × Startup Chihuahua) y ya está adaptada al salón: landing con catálogo de servicios, reservas con Calendly, bot de Telegram para clientas y para Gaby, sincronización con Google Calendar, recordatorios por cron y panel para el personal.

Usuarias principales: las clientas (desde el celular, por la landing y el bot de Telegram) y el personal del salón (panel, limitado a los correos de `public.staff`). Ninguna es usuaria técnica: interfaz simple, botones grandes, pocos pasos.

## Stack

- Next.js 15 (App Router, **JavaScript, sin TypeScript**) + Tailwind 4 + DaisyUI
- Supabase (Postgres, auth con Google, RLS)
- OpenAI + LangGraph.js + MCP (chat y agentes)
- Calendly, Telegram Bot API, Google Calendar API, Resend
- Vercel (Root Directory = `web`) · yarn 1.x con workspaces

## Estructura

```
web/            ← la app (Next.js). Branding, servicios y features en web/config.js
docs/           ← app de documentación (workspace aparte)
docs-content/   ← fuente MDX de la documentación
supabase/       ← migraciones numeradas (001…014) y seed
firmware/       ← referencia de hardware del curso; no se usa en el salón
design-system/  ← referencia visual
```

## Comandos

- `yarn install` (nunca `npm install`)
- `yarn dev` → http://localhost:3000 (usa `web/scripts/dev-local.mjs`, lee `web/.env.local`)
- `yarn lint` · `yarn build`

## Reglas y problemas conocidos

- Reglas de trabajo: `.claude/rules/` (se cargan solas):
  - `reglas-de-trabajo.md`: cómo trabajar, dependencias, datos, llaves
  - `formato-mexico.md`: idioma, moneda, fechas, teléfonos, tono de mensajes
  - `datos-reales-y-pruebas.md`: base de datos, Telegram, Calendly y Google Calendar reales
- Problemas conocidos: `gotchas.md` (léelo antes de tocar citas, calendario, Telegram o la base). Cuando encuentres uno nuevo, agrégalo ahí con fecha.
- Historial de fases del boilerplate: `CHECKPOINT*.md` (referencia; parte de lo que dicen ya cambió).
