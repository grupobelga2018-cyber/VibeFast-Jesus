// Mensajes de clientas por Messenger e Instagram → asistente de citas.
//
// Meta manda un lote de eventos por llamada:
//   { object: "page" | "instagram", entry: [{ id, messaging: [evento, …] }] }
// Cada evento trae sender.id (la clienta) y message.text o postback.

import {
  replyWithBookingAgent,
  resetBookingChat,
} from "@/lib/agents/bookingChat"
import { metaChatId } from "@/lib/appointments/clientContact"
import { isTelegramStartText } from "@/lib/telegram/client"
import { telegramWelcomeText } from "@/lib/telegram/welcome"
import {
  getMetaInstagramId,
  getMetaPageId,
  sendMetaMessage,
} from "@/lib/meta/client"

const OBJECT_TO_CHANNEL = { page: "messenger", instagram: "instagram" }

// Meta reintenta si no recibe 200 a tiempo: recordamos los últimos IDs de
// mensaje para no contestar dos veces el mismo (por instancia del servidor).
const seenMessageIds = new Set()
const MAX_SEEN = 500

function alreadySeen(mid) {
  if (!mid) return false
  if (seenMessageIds.has(mid)) return true
  seenMessageIds.add(mid)
  if (seenMessageIds.size > MAX_SEEN) {
    seenMessageIds.delete(seenMessageIds.values().next().value)
  }
  return false
}

/** Saca de un lote de Meta los mensajes de texto que hay que contestar. */
export function extractMetaMessages(payload) {
  const channel = OBJECT_TO_CHANNEL[payload?.object]
  if (!channel) return []

  // IDs propios del salón: no contestarnos a nosotros mismos.
  const ownIds = new Set([getMetaPageId(), getMetaInstagramId()].filter(Boolean))
  const out = []

  for (const entry of payload.entry || []) {
    for (const event of entry.messaging || []) {
      const senderId = event?.sender?.id ? String(event.sender.id) : ""
      if (!senderId || ownIds.has(senderId)) continue

      // Botón «Empezar» de Messenger o respuesta rápida.
      if (event.postback) {
        out.push({
          channel,
          senderId,
          mid: event.postback.mid || null,
          text: event.postback.title || "",
          isStart: event.postback.payload === "GET_STARTED",
        })
        continue
      }

      const message = event.message
      // Ecos (lo que manda la Página), borrados y mensajes sin texto
      // (fotos, audios, stickers) no se mandan al asistente.
      if (!message || message.is_echo || message.is_deleted) continue
      // Sin texto (foto, audio…) queda text "" y se le pide que escriba.
      const text = String(message.quick_reply?.payload || message.text || "").trim()
      out.push({ channel, senderId, mid: message.mid || null, text, isStart: false })
    }
  }
  return out
}

async function handleOne({ channel, senderId, mid, text, isStart }) {
  if (alreadySeen(mid)) return
  const chatId = metaChatId(channel, senderId)

  try {
    let reply
    if (!text) {
      reply = "Por ahora solo puedo leer texto. Escríbeme qué servicio, día y hora te gustaría."
    } else if (isStart || isTelegramStartText(text)) {
      await resetBookingChat(chatId).catch(() => {})
      reply = telegramWelcomeText()
    } else {
      reply = await replyWithBookingAgent({ chatId, text })
    }
    await sendMetaMessage(channel, senderId, reply)
  } catch (err) {
    console.error(`[meta] ${channel} handler:`, err.message)
    await sendMetaMessage(
      channel,
      senderId,
      "Lo siento, tuve un problema. Intenta de nuevo en un momento."
    ).catch(() => {})
  }
}

/** Contesta, en orden, cada mensaje del lote. */
export async function handleMetaWebhook(payload) {
  const messages = extractMetaMessages(payload)
  for (const message of messages) {
    await handleOne(message)
  }
  return { ok: true, handled: messages.length }
}
