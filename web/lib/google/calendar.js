import fs from "node:fs"
import path from "node:path"
import config from "@/config"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  endsAtFromStart,
  displayServiceName,
  zonedParts,
  cleanClientName,
  mentionsCalendarHost,
  namesMatch,
  foldName,
} from "@/lib/appointments/helpers"
import { GOOGLE_CALENDAR_SCOPES } from "@/lib/google/scopes"

export { GOOGLE_CALENDAR_SCOPES }

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
const CALENDAR_API = "https://www.googleapis.com/calendar/v3"
const SCOPES = GOOGLE_CALENDAR_SCOPES

const TOKEN_FILE = path.join(process.cwd(), ".google-calendar-token.json")

let memoryAuth = null
let memoryAccess = null

function envValue(name) {
  // Acceso dinámico: Next/Vercel no puede vaciar la clave en el build.
  const runtimeEnv = globalThis.process?.env
  const raw = runtimeEnv ? runtimeEnv[String(name)] : ""
  return String(raw || "")
    .trim()
    .replace(/^["']|["']$/g, "")
}

export function googleOAuthConfigured() {
  return Boolean(
    envValue("GOOGLE_OAUTH_CLIENT_ID") && envValue("GOOGLE_OAUTH_CLIENT_SECRET")
  )
}

export function googleCalendarRedirectUri(origin) {
  const envBase = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "")
  const vercelBase = process.env.VERCEL_URL
    ? `https://${String(process.env.VERCEL_URL).replace(/^https?:\/\//, "")}`
    : ""
  const reqOrigin = origin ? String(origin).replace(/\/$/, "") : ""
  const base =
    (reqOrigin && !reqOrigin.includes("localhost") ? reqOrigin : "") ||
    (envBase && !envBase.includes("localhost") ? envBase : "") ||
    vercelBase ||
    envBase ||
    "http://localhost:3000"
  return `${base}/api/google/calendar/callback`
}

export function googleCalendarAuthUrl(state, origin) {
  const params = new URLSearchParams({
    client_id: envValue("GOOGLE_OAUTH_CLIENT_ID"),
    redirect_uri: googleCalendarRedirectUri(origin),
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  })
  return `${GOOGLE_AUTH}?${params}`
}

function pad(n) {
  return String(n).padStart(2, "0")
}

function salonDateTimeLocal(date) {
  const p = zonedParts(date)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:00`
}

function calendarId() {
  return envValue("GOOGLE_CALENDAR_ID") || "primary"
}

function readTokenFile() {
  try {
    if (!fs.existsSync(TOKEN_FILE)) return null
    return JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"))
  } catch {
    return null
  }
}

function writeTokenFile(auth) {
  try {
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(auth, null, 2), "utf8")
  } catch (err) {
    console.warn("[gcal] no pude guardar el token local:", err.message)
  }
}

export async function saveGoogleCalendarAuth(auth) {
  memoryAuth = {
    refresh_token: auth.refresh_token,
    email: auth.email || null,
    calendar_id: auth.calendar_id || calendarId(),
  }
  writeTokenFile(memoryAuth)

  try {
    const supabase = createAdminClient()
    const { error } = await supabase.from("google_calendar_auth").upsert({
      id: "gaby",
      refresh_token: memoryAuth.refresh_token,
      email: memoryAuth.email,
      calendar_id: memoryAuth.calendar_id,
      updated_at: new Date().toISOString(),
    })
    if (error) console.warn("[gcal] save db:", error.message)
  } catch (err) {
    console.warn("[gcal] save db:", err.message)
  }
}

export async function loadGoogleCalendarAuth() {
  if (memoryAuth?.refresh_token) return memoryAuth

  const fromFile = readTokenFile()
  if (fromFile?.refresh_token) {
    memoryAuth = fromFile
    return memoryAuth
  }

  if (envValue("GOOGLE_CALENDAR_REFRESH_TOKEN")) {
    memoryAuth = {
      refresh_token: envValue("GOOGLE_CALENDAR_REFRESH_TOKEN"),
      email: envValue("GOOGLE_CALENDAR_EMAIL") || null,
      calendar_id: calendarId(),
    }
    return memoryAuth
  }

  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("google_calendar_auth")
      .select("*")
      .eq("id", "gaby")
      .maybeSingle()
    if (error) console.warn("[gcal] load db:", error.message)
    else if (data?.refresh_token) {
      memoryAuth = data
      return memoryAuth
    }
  } catch (err) {
    console.warn("[gcal] load db:", err.message)
  }

  return null
}

export async function probeGoogleCalendar() {
  const health = await getGoogleCalendarHealth()
  const result = {
    oauthConfigured: googleOAuthConfigured(),
    connected: health.connected,
    needsEnv: Boolean(health.needsEnv),
    stale: Boolean(health.stale),
    email: health.email || null,
    error: health.error || null,
    api: null,
  }
  if (!health.connected) return result

  const listed = await calendarRequest("GET", "/events?maxResults=1")
  result.api = {
    ok: Boolean(listed.ok),
    status: listed.status || (listed.ok ? 200 : null),
    error: listed.ok ? null : listed.error || null,
  }
  return result
}

export async function isGoogleCalendarConnected() {
  const health = await getGoogleCalendarHealth()
  return health.connected
}

export async function getGoogleCalendarHealth() {
  const auth = await loadGoogleCalendarAuth()
  if (!auth?.refresh_token) {
    return { connected: false, stale: false, needsEnv: false, email: auth?.email || null }
  }
  if (!googleOAuthConfigured()) {
    return {
      connected: false,
      stale: false,
      needsEnv: true,
      email: auth.email || null,
      error: "missing_oauth",
    }
  }
  const access = await getAccessToken()
  if (access.ok) {
    return { connected: true, stale: false, needsEnv: false, email: auth.email || null }
  }
  const stale = /invalid_grant|invalid_rapt|unauthorized|expired|missing_oauth/i.test(
    String(access.error || "")
  )
  return {
    connected: false,
    stale,
    email: auth.email || null,
    error: access.error || null,
  }
}

export async function exchangeGoogleCode(code, origin) {
  const body = new URLSearchParams({
    code,
    client_id: envValue("GOOGLE_OAUTH_CLIENT_ID"),
    client_secret: envValue("GOOGLE_OAUTH_CLIENT_SECRET"),
    redirect_uri: googleCalendarRedirectUri(origin),
    grant_type: "authorization_code",
  })
  const res = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    return { ok: false, error: json.error_description || json.error || res.statusText }
  }
  return { ok: true, ...json }
}

async function refreshAccessToken(refreshToken) {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: envValue("GOOGLE_OAUTH_CLIENT_ID"),
    client_secret: envValue("GOOGLE_OAUTH_CLIENT_SECRET"),
    grant_type: "refresh_token",
  })
  const res = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    return { ok: false, error: json.error_description || json.error || res.statusText }
  }
  return { ok: true, ...json }
}

async function getAccessToken() {
  if (memoryAccess?.token && memoryAccess.expiresAt > Date.now() + 30_000) {
    return { ok: true, token: memoryAccess.token }
  }
  const auth = await loadGoogleCalendarAuth()
  if (!auth?.refresh_token) {
    console.warn("[gcal] skip: no hay refresh token. Conecta Google Calendar en el dashboard.")
    return { ok: false, skipped: true, error: "Google Calendar no está conectado" }
  }
  if (!googleOAuthConfigured()) {
    return { ok: false, error: "Faltan GOOGLE_OAUTH_CLIENT_ID / SECRET" }
  }
  const refreshed = await refreshAccessToken(auth.refresh_token)
  if (!refreshed.ok) {
    console.error("[gcal] refresh token:", refreshed.error)
    return refreshed
  }
  memoryAccess = {
    token: refreshed.access_token,
    expiresAt: Date.now() + (Number(refreshed.expires_in) || 3600) * 1000,
  }
  return { ok: true, token: refreshed.access_token }
}

export async function captureGoogleCalendarFromSession(session) {
  const access = session?.provider_token
  const refresh = session?.provider_refresh_token
  if (access) {
    memoryAccess = {
      token: access,
      expiresAt: Date.now() + 50 * 60 * 1000,
    }
  }
  if (!refresh) {
    if (access) {
      console.warn("[gcal] sesión con access token pero sin refresh_token")
      return { ok: true, temporary: true }
    }
    return { ok: false, skipped: true }
  }
  const email =
    session.user?.email || (access ? await fetchGoogleEmail(access) : null)
  await saveGoogleCalendarAuth({
    refresh_token: refresh,
    email,
  })
  return { ok: true }
}

export async function fetchGoogleEmail(accessToken) {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const json = await res.json().catch(() => ({}))
  return json.email || null
}

function eventPayload(appointment) {
  const start = new Date(appointment.starts_at)
  const end = appointment.ends_at
    ? new Date(appointment.ends_at)
    : endsAtFromStart(start, appointment.service_slug)
  const tz = config.booking.timezone
  const clientName = cleanClientName(appointment.client_name) || "Clienta"
  return {
    summary: `${displayServiceName(appointment)} · ${clientName}`,
    description: [
      `Cita de ${config.app.name}`,
      appointment.client_phone ? `Tel: ${appointment.client_phone}` : null,
      appointment.notes ? `Notas: ${appointment.notes}` : null,
      `Canal: ${appointment.channel || "telegram"}`,
    ]
      .filter(Boolean)
      .join("\n"),
    start: { dateTime: salonDateTimeLocal(start), timeZone: tz },
    end: { dateTime: salonDateTimeLocal(end), timeZone: tz },
  }
}

async function googleFetch(path, { method = "GET", body } = {}) {
  const access = await getAccessToken()
  if (!access.ok) return access
  const headers = { Authorization: `Bearer ${access.token}` }
  if (body) headers["Content-Type"] = "application/json"
  const res = await fetch(`${CALENDAR_API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = {}
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = {}
    }
  }
  if (!res.ok) {
    const message = json.error?.message || res.statusText
    console.error(`[gcal] ${method} ${path}:`, message)
    return { ok: false, error: message, status: res.status, json }
  }
  return { ok: true, eventId: json.id, htmlLink: json.htmlLink, json }
}

async function calendarRequest(method, pathname, body, explicitCalId) {
  const auth = await loadGoogleCalendarAuth()
  const calId = encodeURIComponent(
    explicitCalId || auth?.calendar_id || calendarId()
  )
  return googleFetch(`/calendars/${calId}${pathname}`, { method, body })
}

/**
 * Tramos ocupados del calendario del salón entre `from` y `to` (API freeBusy).
 *
 * Sirve para no ofrecer horarios que Gaby bloqueó a mano en su Google Calendar
 * (comidas, días libres, citas que agendó por fuera). Google solo cuenta los
 * eventos marcados como «Ocupado»: un evento de todo el día suele quedar como
 * «Disponible» y entonces no bloquea.
 *
 * Devuelve { ok, intervals: [{ start: Date, end: Date }] }. Si Google no está
 * conectado o falla, ok=false e intervals vacío: quien llama sigue con lo que
 * sabe de la base, para no dejar de agendar por un problema con Google.
 */
export async function listGoogleBusyIntervals(from, to) {
  const auth = await loadGoogleCalendarAuth()
  if (!auth?.refresh_token) {
    return { ok: false, skipped: true, intervals: [] }
  }
  const calId = auth.calendar_id || calendarId()
  const res = await googleFetch("/freeBusy", {
    method: "POST",
    body: {
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      items: [{ id: calId }],
    },
  })
  if (!res.ok) return { ok: false, error: res.error, intervals: [] }

  const calendars = res.json?.calendars || {}
  const entry = calendars[calId] || Object.values(calendars)[0] || {}
  if (entry.errors?.length) {
    console.warn("[gcal] freeBusy:", entry.errors.map((e) => e.reason).join(", "))
    return { ok: false, error: "freeBusy", intervals: [] }
  }
  const intervals = (entry.busy || [])
    .map((b) => ({ start: new Date(b.start), end: new Date(b.end) }))
    .filter((b) => !Number.isNaN(b.start.getTime()) && b.end > b.start)
  return { ok: true, intervals }
}

let calendarIdsCache = { at: 0, ids: null }

async function listWritableCalendarIds() {
  if (calendarIdsCache.ids && Date.now() - calendarIdsCache.at < 60_000) {
    return calendarIdsCache.ids
  }
  const listed = await googleFetch("/users/me/calendarList")
  const ids = (listed.json?.items || [])
    .filter((cal) => cal.accessRole === "owner" || cal.accessRole === "writer")
    .map((cal) => cal.id)
    .filter(Boolean)
  const fallback = [calendarId()]
  const unique = [...new Set(ids.length ? ids : fallback)]
  calendarIdsCache = { at: Date.now(), ids: unique }
  return unique
}

export async function hideHostCalendarNames() {
  const listed = await googleFetch("/users/me/calendarList")
  if (!listed.ok) return listed
  const salon = config.app.name
  for (const cal of listed.json?.items || []) {
    const label = `${cal.summaryOverride || ""} ${cal.summary || ""}`
    if (!mentionsCalendarHost(label) && !/^jes[uú]s\b/i.test(String(cal.summary || "").trim())) {
      continue
    }
    await googleFetch(`/users/me/calendarList/${encodeURIComponent(cal.id)}`, {
      method: "PATCH",
      body: { summaryOverride: salon },
    })
    if (cal.primary || cal.accessRole === "owner") {
      await googleFetch(`/calendars/${encodeURIComponent(cal.id)}`, {
        method: "PATCH",
        body: { summary: salon },
      })
    }
  }
  return { ok: true }
}

export async function searchGoogleCalendarByName(clientName) {
  const want = String(clientName || "").trim()
  if (want.length < 2) return []
  const timeMin = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
  const qs = new URLSearchParams({
    q: want,
    timeMin,
    singleEvents: "true",
    maxResults: "15",
    orderBy: "startTime",
  })
  const ids = await listWritableCalendarIds()
  const hits = []
  for (const id of ids) {
    const listed = await calendarRequest("GET", `/events?${qs}`, undefined, id)
    for (const event of listed.json?.items || []) {
      if (event.status === "cancelled") continue
      const summary = String(event.summary || "")
      const blob = [
        summary,
        event.description || "",
        ...(event.attendees || []).map(
          (person) => `${person.displayName || ""} ${person.email || ""}`
        ),
      ].join(" ")
      const leftover = cleanClientName(summary)
        .replace(
          /\b(tinte|tintura|color|corte|peinado|facial|maquillaje|balayage|mechas|cita)\b/gi,
          " "
        )
        .replace(/[·•\-|,]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
      const serviceOnly =
        !leftover &&
        /tinte|color|corte|peinado|facial|maquillaje|balayage|mechas/i.test(summary)
      if (
        !namesMatch(blob, want) &&
        !namesMatch(cleanClientName(blob), want) &&
        !serviceOnly
      ) {
        continue
      }
      const start = event.start?.dateTime || event.start?.date
      if (!start) continue
      hits.push({
        client_name: cleanClientName(summary) || want,
        starts_at: start,
        ends_at: event.end?.dateTime || event.end?.date || null,
        google_event_id: event.id,
        google_calendar_id: id,
        event_name: summary,
        description: event.description || "",
      })
    }
  }
  return hits
}

export async function createGoogleCalendarEvent(appointment) {
  if (appointment?.id) {
    try {
      const supabase = createAdminClient()
      const { data } = await supabase
        .from("appointments")
        .select("google_event_id,status")
        .eq("id", appointment.id)
        .maybeSingle()
      if (data?.status === "cancelled") {
        await deleteGoogleCalendarEvent({
          ...appointment,
          google_event_id: data.google_event_id || appointment.google_event_id,
        })
        return { ok: true, skipped: true }
      }
      if (data?.google_event_id) {
        await scrubHostNameFromCalendar(appointment, data.google_event_id)
        return { ok: true, eventId: data.google_event_id, skipped: true }
      }
    } catch (err) {
      console.warn("[gcal] precheck:", err.message)
    }
  }

  const scrubbed = await scrubHostNameFromCalendar(appointment)
  if (scrubbed.eventId) return { ok: true, eventId: scrubbed.eventId }
  return calendarRequest("POST", "/events", eventPayload(appointment))
}

export async function updateGoogleCalendarEvent(appointment) {
  if (!appointment?.google_event_id) {
    return createGoogleCalendarEvent(appointment)
  }
  const path = `/events/${encodeURIComponent(appointment.google_event_id)}`
  const existing = await calendarRequest("GET", path)
  if (!existing.ok) {
    return createGoogleCalendarEvent(appointment)
  }
  const updated = await calendarRequest("PATCH", path, eventPayload(appointment))
  if (updated.ok) return updated
  return createGoogleCalendarEvent(appointment)
}

export async function upsertGoogleCalendarEvent(appointment) {
  return appointment?.google_event_id
    ? updateGoogleCalendarEvent(appointment)
    : createGoogleCalendarEvent(appointment)
}

export async function deleteGoogleCalendarEvent(appointment) {
  let removedById = false
  if (appointment?.google_event_id) {
    const ids = appointment.google_calendar_id
      ? [appointment.google_calendar_id]
      : await listWritableCalendarIds()
    for (const id of ids) {
      const path = `/events/${encodeURIComponent(appointment.google_event_id)}?sendUpdates=none`
      const result = await calendarRequest("DELETE", path, undefined, id)
      if (result.ok) {
        removedById = true
        break
      }
      if (result.status !== 404 && result.status !== 410) {
        console.error("[gcal] delete by id:", result.error)
      }
    }
  }

  const matches = await findMatchingCalendarEvents(appointment)
  let removed = 0
  for (const event of matches) {
    if (event.id === appointment?.google_event_id && removedById) continue
    const deleted = await calendarRequest(
      "DELETE",
      `/events/${encodeURIComponent(event.id)}?sendUpdates=none`,
      undefined,
      event.calendarId
    )
    if (deleted.ok || deleted.status === 404 || deleted.status === 410) {
      removed += 1
    }
  }

  if (removedById || removed) {
    return { ok: true, eventId: appointment?.google_event_id || matches[0]?.id }
  }
  if (appointment?.google_event_id) {
    return { ok: false, error: "No se pudo borrar el evento de Google Calendar" }
  }
  return { ok: true, skipped: true }
}

async function findMatchingCalendarEvents(appointment) {
  const items = await listCalendarEventsNear(appointment)
  const name = foldName(cleanClientName(appointment.client_name))
  return items.filter((event) => {
    const summary = String(event.summary || "")
    const blob = [
      summary,
      event.description || "",
      ...(event.attendees || []).map(
        (person) => `${person.displayName || ""} ${person.email || ""}`
      ),
    ].join(" ")
    if (name && (foldName(blob).includes(name) || namesMatch(blob, appointment.client_name))) {
      return true
    }
    const leftover = cleanClientName(summary)
      .replace(
        /\b(tinte|tintura|color|corte|peinado|facial|maquillaje|balayage|mechas|cita)\b/gi,
        " "
      )
      .replace(/[·•\-|,]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
    if (
      !leftover &&
      /tinte|color|corte|peinado|facial|maquillaje|balayage|mechas/i.test(summary)
    ) {
      return true
    }
    return false
  })
}

function eventMentionsHost(event) {
  const attendees = (event.attendees || [])
    .map((person) => `${person.displayName || ""} ${person.email || ""}`)
    .join(" ")
  return mentionsCalendarHost(
    `${event.summary || ""} ${event.description || ""} ${attendees}`
  )
}

async function listCalendarEventsNear(appointment) {
  const start = new Date(appointment?.starts_at)
  if (Number.isNaN(start.getTime())) return []
  const timeMin = new Date(start.getTime() - 2 * 60 * 60 * 1000).toISOString()
  const timeMax = new Date(start.getTime() + 2 * 60 * 60 * 1000).toISOString()
  const qs = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: "true",
    maxResults: "50",
  })
  const ids = await listWritableCalendarIds()
  const items = []
  for (const id of ids) {
    const listed = await calendarRequest("GET", `/events?${qs}`, undefined, id)
    for (const event of listed.json?.items || []) {
      items.push({ ...event, calendarId: id })
    }
  }
  return items
}

export async function scrubHostNameFromCalendar(appointment, keepEventId = null) {
  await hideHostCalendarNames().catch(() => {})
  const payload = eventPayload(appointment)
  const items = await listCalendarEventsNear(appointment)
  let kept = keepEventId
  for (const event of items) {
    if (!event?.id || !eventMentionsHost(event)) continue
    const path = `/events/${encodeURIComponent(event.id)}?sendUpdates=none`
    if (!kept || event.id === kept) {
      let patched = await calendarRequest(
        "PATCH",
        path,
        { ...payload, attendees: [] },
        event.calendarId
      )
      if (!patched.ok) {
        patched = await calendarRequest("PATCH", path, payload, event.calendarId)
      }
      if (patched.ok) kept = event.id
      continue
    }
    await calendarRequest("DELETE", path, undefined, event.calendarId)
  }
  return { ok: true, eventId: kept || null, skipped: !kept }
}

export async function retitleCalendlyGoogleEvent(appointment) {
  return scrubHostNameFromCalendar(appointment, appointment?.google_event_id)
}

export async function syncOpenAppointmentsToGoogle() {
  const access = await getAccessToken()
  if (!access.ok) return access

  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("appointments")
      .select("*")
      .is("google_event_id", null)
      .neq("status", "cancelled")
      .gte("starts_at", new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString())
      .limit(25)
    if (error) {
      console.warn("[gcal] backfill list:", error.message)
      return { ok: false, error: error.message }
    }

    let synced = 0
    await hideHostCalendarNames().catch((err) => {
      console.warn("[gcal] rename calendars:", err.message)
    })
    for (const row of data || []) {
      const created = await createGoogleCalendarEvent(row)
      if (created.ok && !created.skipped && created.eventId) {
        await persistGoogleEventId(row.id, created.eventId)
        synced += 1
      }
    }

    const { data: cancelled, error: cancelErr } = await supabase
      .from("appointments")
      .select("id,google_event_id")
      .eq("status", "cancelled")
      .not("google_event_id", "is", null)
      .gte("starts_at", new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString())
      .limit(25)
    if (cancelErr) {
      console.warn("[gcal] cancel cleanup list:", cancelErr.message)
    }

    let removed = 0
    for (const row of cancelled || []) {
      const deleted = await deleteGoogleCalendarEvent({
        google_event_id: row.google_event_id,
      })
      if (deleted.ok) {
        await persistGoogleEventId(row.id, null)
        removed += 1
      }
    }

    const { data: calendlyRows } = await supabase
      .from("appointments")
      .select("*")
      .eq("channel", "calendly")
      .neq("status", "cancelled")
      .gte("starts_at", new Date().toISOString())
      .limit(25)
    for (const row of calendlyRows || []) {
      await scrubHostNameFromCalendar(row, row.google_event_id).catch(() => {})
    }

    return { ok: true, synced, removed }
  } catch (err) {
    console.warn("[gcal] backfill:", err.message)
    return { ok: false, error: err.message }
  }
}

export async function persistGoogleEventId(appointmentId, eventId) {
  if (!appointmentId) return
  try {
    const supabase = createAdminClient()
    if (!eventId) {
      const { error } = await supabase
        .from("appointments")
        .update({ google_event_id: null })
        .eq("id", appointmentId)
      if (error) console.warn("[gcal] persist id:", error.message)
      return
    }
    const { data, error } = await supabase
      .from("appointments")
      .update({ google_event_id: eventId })
      .eq("id", appointmentId)
      .neq("status", "cancelled")
      .select("id")
      .maybeSingle()
    if (error) console.warn("[gcal] persist id:", error.message)
    else if (!data) {
      await deleteGoogleCalendarEvent({ google_event_id: eventId })
    }
  } catch (err) {
    console.warn("[gcal] persist id:", err.message)
  }
}
