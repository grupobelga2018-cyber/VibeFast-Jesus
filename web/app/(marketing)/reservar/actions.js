"use server"

// Acciones públicas de la página de reservas (/reservar). Las usa cualquier
// visitante sin iniciar sesión, así que todo se valida aquí en el servidor y
// se escribe con el cliente de servicio (la tabla appointments no acepta
// escrituras anónimas por RLS).

import { headers } from "next/headers"
import config from "@/config"
import { getAvailableSlots } from "@/lib/appointments/availability"
import { requestWebBooking } from "@/lib/appointments/lifecycle"
import { formatAppointmentWhen, getService } from "@/lib/appointments/helpers"

/** Horarios libres de un servicio para los próximos días. */
export async function loadSlots(serviceSlug) {
  const service = getService(serviceSlug)
  if (!service) return { ok: false, error: "Elige un servicio." }
  const availability = await getAvailableSlots({ service_slug: service.slug, days: 14 })
  const slots = (availability.slots || []).map((s) => ({
    starts_at: s.starts_at,
    local_date: s.local_date,
  }))
  return { ok: true, slots }
}

// Freno sencillo contra envíos en masa: máximo 5 intentos por IP cada hora.
// Vive en memoria de cada instancia de Vercel; no es perfecto, pero junto con
// el límite por teléfono basta para un salón.
const attempts = new Map()
const WINDOW_MS = 60 * 60_000
const MAX_PER_WINDOW = 5

function tooManyAttempts(ip) {
  const now = Date.now()
  const recent = (attempts.get(ip) || []).filter((t) => now - t < WINDOW_MS)
  recent.push(now)
  attempts.set(ip, recent)
  if (attempts.size > 1000) attempts.clear()
  return recent.length > MAX_PER_WINDOW
}

/** Teléfono mexicano a 10 dígitos; quita +52 / 521. Devuelve null si no es válido. */
function normalizePhone(raw) {
  let digits = String(raw || "").replace(/\D/g, "")
  if (digits.length === 13 && digits.startsWith("521")) digits = digits.slice(3)
  if (digits.length === 12 && digits.startsWith("52")) digits = digits.slice(2)
  return digits.length === 10 ? digits : null
}

const ERRORS = {
  horario_ocupado: "Ese horario acaba de ocuparse. Elige otro, por favor.",
  horario_invalido: "Ese horario no es válido. Elige otro, por favor.",
  demasiadas_citas:
    "Ya tienes 2 citas próximas con este teléfono. Si necesitas cambiarlas, llámanos.",
  no_se_guardo: "No pudimos guardar tu cita. Inténtalo de nuevo o llámanos.",
}

export async function bookAppointment(input) {
  // Campo trampa: las personas no lo ven; los robots lo llenan.
  if (input?.website) return { ok: false, error: ERRORS.no_se_guardo }

  const service = getService(input?.service_slug)
  if (!service) return { ok: false, error: "Elige un servicio." }

  const name = String(input?.client_name || "").replace(/\s+/g, " ").trim()
  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: "Escribe tu nombre." }
  }

  const phone = normalizePhone(input?.client_phone)
  if (!phone) return { ok: false, error: "Escribe un teléfono de 10 dígitos." }

  const email = String(input?.client_email || "").trim().toLowerCase()
  if (email && (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { ok: false, error: "Revisa tu correo o déjalo vacío." }
  }

  const notes = String(input?.notes || "").trim().slice(0, 300)

  const h = await headers()
  const ip = (h.get("x-forwarded-for") || "").split(",")[0].trim() || "local"
  if (tooManyAttempts(ip)) {
    return {
      ok: false,
      error: "Hiciste muchos intentos seguidos. Espera un rato o llámanos.",
    }
  }

  let result
  try {
    result = await requestWebBooking({
      service_slug: service.slug,
      starts_at: input?.starts_at,
      client_name: name,
      client_phone: phone,
      client_email: email || null,
      notes: notes || null,
    })
  } catch (err) {
    console.error("[reservar]", err.message)
    result = { ok: false, error: "no_se_guardo" }
  }

  if (!result.ok) {
    return { ok: false, error: ERRORS[result.error] || ERRORS.no_se_guardo }
  }

  return {
    ok: true,
    when: formatAppointmentWhen(result.appointment.starts_at),
    service: service.name,
    name,
    salon: config.app.name,
  }
}
