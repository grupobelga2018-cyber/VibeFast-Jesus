// Conversación de citas con la clienta, igual para todos los canales.
//
// Telegram, Messenger e Instagram usan este mismo flujo: cargan el hilo,
// actualizan el borrador de la cita, llaman al asistente y guardan el hilo.
// El hilo vive en telegram_conversations; para Meta la llave del chat lleva
// el canal al inicio ("messenger:…" / "instagram:…") y no choca con Telegram.

import config from "@/config"
import { runBookingAgent } from "@/lib/agents/bookingAgent"
import {
  loadTelegramConversation,
  resetTelegramConversation,
  saveTelegramConversation,
} from "@/lib/telegram/conversation"
import { extractBookingDraft } from "@/lib/telegram/draft"

const MAX_HISTORY = 12

/** Respuesta cuando el asistente no está configurado (sin OPENAI_API_KEY). */
export function offlineBookingReply() {
  const services = config.services
    .map((s) => `• ${s.name} (${s.durationMin} min, desde $${s.priceFrom})`)
    .join("\n")
  return [
    `Gracias por escribir a <b>${config.app.name}</b>.`,
    "",
    "Servicios:",
    services,
    "",
    `Mientras conectamos el asistente, reserva en línea: ${config.booking.calendlyUrl}`,
    "Cuando esté listo, coordinamos por este chat y Gaby confirma el cupo.",
  ].join("\n")
}

/** Borra el hilo y el borrador (cuando la clienta vuelve a empezar). */
export function resetBookingChat(chatId) {
  return resetTelegramConversation(chatId)
}

/**
 * Contesta un mensaje de la clienta con el asistente de citas.
 * Devuelve el texto (HTML de Telegram); cada canal lo adapta al enviarlo.
 */
export async function replyWithBookingAgent({ chatId, text, firstName, lastName }) {
  if (!process.env.OPENAI_API_KEY) {
    return offlineBookingReply()
  }

  const conv = await loadTelegramConversation(chatId)
  const draft = extractBookingDraft(text, conv.draft || {})
  const history = Array.isArray(conv.messages) ? conv.messages : []
  const messages = [
    ...history.slice(-MAX_HISTORY),
    { role: "user", content: text },
  ]

  // En el primer mensaje, si el canal nos da su nombre, se lo pasamos al
  // asistente como nombre por defecto para la cita.
  const agentMessages =
    !history.length && firstName
      ? [
          {
            role: "user",
            content: `(Mi nombre en el chat es ${firstName}${lastName ? ` ${lastName}` : ""}. Úsalo como client_name por defecto si no digo otro.)`,
          },
          ...messages,
        ]
      : messages

  const reply = await runBookingAgent({
    messages: agentMessages,
    chatId,
    draft,
  })

  const nextMessages = [
    ...history,
    { role: "user", content: text },
    { role: "assistant", content: reply },
  ].slice(-MAX_HISTORY)

  await saveTelegramConversation({
    chat_id: chatId,
    state: "active",
    messages: nextMessages,
    draft,
  })

  return reply
}
