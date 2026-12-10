// Messenger e Instagram (Meta Graph API) · solo servidor
//
// Ambos canales se contestan con el token de la Página de Facebook:
// POST /{PAGE_ID}/messages con el ID de la clienta (PSID en Messenger,
// IGSID en Instagram). Nunca registres el token ni el texto crudo de los
// errores de Graph API: a veces repiten el token.

import crypto from "node:crypto"

const GRAPH_VERSION = "v21.0"
const GRAPH_API = `https://graph.facebook.com/${GRAPH_VERSION}`

// Límite de caracteres por mensaje de cada canal.
const MAX_CHARS = { messenger: 2000, instagram: 1000 }

export const META_CHANNELS = ["messenger", "instagram"]

// .trim(): al pegar valores en Vercel a veces se cuela un salto de línea, y un
// encabezado Authorization con salto de línea hace que fetch falle.
function envValue(name) {
  return String(process.env[name] || "").trim()
}

export function getMetaPageToken() {
  return envValue("META_PAGE_ACCESS_TOKEN")
}

export function getMetaPageId() {
  return envValue("META_PAGE_ID")
}

export function getMetaInstagramId() {
  return envValue("META_INSTAGRAM_ACCOUNT_ID")
}

export function isMetaConfigured() {
  return Boolean(getMetaPageToken() && getMetaPageId())
}

/**
 * Valida la firma X-Hub-Signature-256 que Meta manda con cada evento.
 * Sin META_APP_SECRET solo se acepta en desarrollo local.
 */
export function verifyMetaSignature(rawBody, header) {
  const secret = envValue("META_APP_SECRET")
  if (!secret) return process.env.NODE_ENV !== "production"
  if (!header || !header.startsWith("sha256=")) return false

  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex")
  const received = header.slice("sha256=".length)
  if (received.length !== expected.length) return false
  return crypto.timingSafeEqual(
    Buffer.from(received, "hex"),
    Buffer.from(expected, "hex")
  )
}

/** Verificación del webhook (GET) al darlo de alta en Meta. */
export function verifyMetaSubscription(searchParams) {
  const expected = envValue("META_WEBHOOK_VERIFY_TOKEN")
  if (!expected) return null
  if (searchParams.get("hub.mode") !== "subscribe") return null
  if (searchParams.get("hub.verify_token") !== expected) return null
  return searchParams.get("hub.challenge")
}

/**
 * Los textos de la app están en HTML de Telegram (<b>, <code>).
 * Messenger e Instagram no lo entienden: se manda texto plano.
 */
export function htmlToPlainText(text) {
  return String(text || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim()
}

/** Corta el texto en partes que quepan en un mensaje, sin partir renglones si se puede. */
function splitMessage(text, max) {
  if (text.length <= max) return [text]
  const parts = []
  let current = ""
  for (const line of text.split("\n")) {
    const candidate = current ? `${current}\n${line}` : line
    if (candidate.length <= max) {
      current = candidate
      continue
    }
    if (current) parts.push(current)
    let rest = line
    while (rest.length > max) {
      parts.push(rest.slice(0, max))
      rest = rest.slice(max)
    }
    current = rest
  }
  if (current) parts.push(current)
  return parts
}

/**
 * Manda un mensaje de texto a una clienta de Messenger o Instagram.
 * Meta solo deja contestar dentro de las 24 h siguientes a su último
 * mensaje; fuera de esa ventana devuelve error y aquí solo se registra.
 */
export async function sendMetaMessage(channel, recipientId, text) {
  if (!META_CHANNELS.includes(channel)) {
    return { ok: false, error: "canal_desconocido" }
  }
  if (!recipientId || !isMetaConfigured()) {
    return { ok: false, skipped: true, reason: "missing_token_or_recipient" }
  }

  const plain = htmlToPlainText(text)
  if (!plain) return { ok: false, skipped: true, reason: "empty" }

  for (const part of splitMessage(plain, MAX_CHARS[channel])) {
    const res = await fetch(`${GRAPH_API}/${getMetaPageId()}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getMetaPageToken()}`,
      },
      body: JSON.stringify({
        recipient: { id: String(recipientId) },
        messaging_type: "RESPONSE",
        message: { text: part },
      }),
    }).catch((err) => {
      // Solo el tipo de error: el mensaje puede incluir el encabezado con el token.
      // Diagnóstico sin datos secretos: solo si los valores tienen la forma
      // esperada y la categoría del error.
      const msg = String(err?.message || "")
      const kind = /header/i.test(msg)
        ? "encabezado"
        : /url/i.test(msg)
          ? "url"
          : err?.cause?.code || "otro"
      console.error(
        `[meta] ${channel} send: fetch falló (${err?.name || "Error"}, ${kind}) ` +
          `token_ok=${/^[A-Za-z0-9]+$/.test(getMetaPageToken())} ` +
          `token_largo=${getMetaPageToken().length} ` +
          `page_id_ok=${/^\d+$/.test(getMetaPageId())}`
      )
      return null
    })

    const body = res ? await res.json().catch(() => ({})) : {}
    if (!res || !res.ok || body.error) {
      // Solo el código: el texto del error puede incluir el token.
      const code = body.error
        ? `${body.error.code}${body.error.error_subcode ? `/${body.error.error_subcode}` : ""}`
        : res
          ? String(res.status)
          : "network"
      console.error(`[meta] ${channel} send: error ${code}`)
      return { ok: false, error: `meta_${code}` }
    }
  }
  return { ok: true }
}
