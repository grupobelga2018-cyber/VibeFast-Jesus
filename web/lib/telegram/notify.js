import config from "@/config"
import {
  formatAppointmentWhen,
  displayServiceName,
  cleanClientName,
} from "@/lib/appointments/helpers"
import { loadGoogleCalendarAuth } from "@/lib/google/calendar"
import { whatsappLink } from "@/lib/appointments/whatsapp"
import {
  getAdminChatId,
  isTelegramConfigured,
  sendTelegramMessage,
} from "@/lib/telegram/client"

const CHAT_CHANNELS = {
  telegram: "Telegram",
  messenger: "Messenger",
  instagram: "Instagram",
}

function gabyKeyboard(appointmentId, rescheduled) {
  const prefix = rescheduled ? "r" : "a"
  return {
    inline_keyboard: [
      [
        {
          text: "Confirmar disponibilidad",
          callback_data: `${prefix}:ok:${appointmentId}`,
        },
        {
          text: "Sin cupo",
          callback_data: `${prefix}:no:${appointmentId}`,
        },
      ],
    ],
  }
}

export async function notifyGabyAppointment(
  appointment,
  { rescheduled = false, googleError = null } = {}
) {
  if (!isTelegramConfigured()) return { ok: false, skipped: true }
  const adminChatId = getAdminChatId()
  if (!adminChatId) return { ok: false, skipped: true, reason: "no_admin_chat" }

  const serviceLabel = displayServiceName(appointment)
  const proposed = appointment.proposed_starts_at
  const when = formatAppointmentWhen(appointment.starts_at)
  const proposedWhen = proposed ? formatAppointmentWhen(proposed) : null
  // Citas pedidas por chat (Telegram, Messenger o Instagram) esperan a Gaby.
  const waiting =
    Boolean(CHAT_CHANNELS[appointment.channel]) &&
    (appointment.status === "pending" || Boolean(proposed))
  const calendarEmail = (await loadGoogleCalendarAuth())?.email || ""
  const googleLine = appointment.google_event_id
    ? `Google Calendar: ya está en calendar.google.com${calendarEmail ? ` (${calendarEmail})` : ""}.`
    : googleError
      ? `Google Calendar: no se grabó (${googleError}).`
      : "Google Calendar: aún no se grabó."

  const lines = waiting
    ? [
        rescheduled
          ? "<b>Reprogramar · confirma el nuevo horario</b>"
          : `<b>Nueva cita por ${CHAT_CHANNELS[appointment.channel]} · confirma disponibilidad</b>`,
        `Clienta: ${cleanClientName(appointment.client_name) || "—"}`,
        `Servicio: ${serviceLabel}`,
        rescheduled && proposedWhen
          ? `Ahora: ${when}`
          : `Cuándo: ${proposedWhen || when}`,
        rescheduled && proposedWhen ? `Quiere cambiar a: ${proposedWhen}` : null,
        appointment.client_phone ? `Tel: ${appointment.client_phone}` : null,
        appointment.notes ? `Notas: ${appointment.notes}` : null,
        "",
        `Salón: ${config.app.name}`,
      ]
    : [
        `<b>Cita ${rescheduled ? "reprogramada" : "nueva"}</b> (${appointment.channel})`,
        `Estado: ${appointment.status}`,
        `Clienta: ${cleanClientName(appointment.client_name) || "—"}`,
        `Servicio: ${serviceLabel}`,
        `Cuándo: ${when}`,
        appointment.client_phone ? `Tel: ${appointment.client_phone}` : null,
        appointment.notes ? `Notas: ${appointment.notes}` : null,
        appointment.calendly_event_uri
          ? "Calendly: ya está en el calendario."
          : null,
        googleLine,
      ]

  // Cita sin chat (página web o manual): botón para confirmarle a la clienta
  // por WhatsApp. Abre el WhatsApp de Gaby con el mensaje ya escrito.
  const waLink =
    !waiting && !appointment.client_telegram_id && !appointment.client_meta_id
      ? whatsappLink(appointment, "confirm")
      : null

  return sendTelegramMessage(adminChatId, lines.filter(Boolean).join("\n"), {
    reply_markup: waiting
      ? gabyKeyboard(appointment.id, rescheduled)
      : waLink
        ? { inline_keyboard: [[{ text: "Confirmar por WhatsApp", url: waLink }]] }
        : undefined,
  })
}
