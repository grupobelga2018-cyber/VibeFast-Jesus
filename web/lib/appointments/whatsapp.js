// Enlaces de WhatsApp para que Gaby confirme o recuerde una cita con un toque.
//
// WhatsApp no deja que la app le escriba sola a una clienta. En su lugar se arma
// un enlace wa.me con el mensaje ya escrito: al abrirlo, se abre el WhatsApp del
// salón en el chat de la clienta y Gaby solo pulsa Enviar. Sin costo y sin
// permisos de Meta. (El envío automático necesitaría WhatsApp Business Platform.)

import config from "@/config"
import { displayServiceName, SALON_TZ } from "@/lib/appointments/helpers"

/** Teléfono mexicano guardado → "52" + 10 dígitos, o null si no es válido. */
export function whatsappNumber(phone) {
  let digits = String(phone || "").replace(/\D/g, "")
  if (digits.length === 13 && digits.startsWith("521")) digits = digits.slice(3)
  if (digits.length === 12 && digits.startsWith("52")) digits = digits.slice(2)
  return digits.length === 10 ? `52${digits}` : null
}

/** "lunes 14/12/2026 a las 10:00 a. m." en la hora del salón. */
function whenForClient(startsAt) {
  const date = new Date(startsAt)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("es-MX", {
      timeZone: SALON_TZ,
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  )
  const hour = new Intl.DateTimeFormat("es-MX", {
    timeZone: SALON_TZ,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(date)
    .replace(/\s*([ap])\.?\s?m\.?/i, (_, x) => ` ${x.toLowerCase()}. m.`)
  return `${parts.weekday} ${parts.day}/${parts.month}/${parts.year} a las ${hour}`
}

function firstName(name) {
  return String(name || "").trim().split(/\s+/)[0] || ""
}

/**
 * Enlace wa.me con el mensaje para la clienta.
 * kind: "confirm" (al agendar) o "reminder" (un día antes).
 * Devuelve null si la cita no tiene un teléfono válido.
 */
export function whatsappLink(appointment, kind = "confirm") {
  const number = whatsappNumber(appointment?.client_phone)
  if (!number) return null

  const name = firstName(appointment.client_name)
  const greeting = name ? `Hola, ${name}.` : "Hola."
  const service = displayServiceName(appointment)
  const raw = whenForClient(appointment.starts_at)
  const when = raw.charAt(0).toUpperCase() + raw.slice(1)

  // La hora termina en "a. m."/"p. m.": va al final de su línea para no
  // poner un punto doble.
  const body =
    kind === "reminder"
      ? `${greeting} Te recordamos tu cita de ${service}:\n${when}\nSi necesitas cambiarla, contéstanos por aquí.`
      : `${greeting} Tu cita de ${service} quedó así:\n${when}\nSi necesitas cambiarla, contéstanos por aquí. Te esperamos.`

  const text = `${body}\n— ${config.app.name}`
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`
}
