// A qué chat le contestamos a la clienta.
//
// El asistente de citas trabaja con un solo "chatId" de texto:
//   - Telegram:  "123456789"             (el chat_id numérico)
//   - Messenger: "messenger:<PSID>"
//   - Instagram: "instagram:<IGSID>"
// Al guardar la cita se separa en channel + client_telegram_id o
// client_meta_id (migración 015), y los avisos salen por ese mismo canal.

import { sendTelegramMessage, isTelegramConfigured } from "@/lib/telegram/client"
import { META_CHANNELS, sendMetaMessage } from "@/lib/meta/client"

/** "messenger:123" → { channel: "messenger", telegramId: null, metaId: "123" } */
export function parseClientChatId(chatId) {
  const raw = String(chatId || "").trim()
  const match = raw.match(/^(messenger|instagram):(\d+)$/)
  if (match) {
    return { channel: match[1], telegramId: null, metaId: match[2] }
  }
  return {
    channel: "telegram",
    telegramId: /^-?\d+$/.test(raw) ? raw : null,
    metaId: null,
  }
}

/** Arma el chatId del asistente para una clienta de Meta. */
export function metaChatId(channel, senderId) {
  return `${channel}:${senderId}`
}

/** ¿La cita tiene un chat al que podamos escribirle? */
export function hasClientChat(appointment) {
  if (!appointment) return false
  if (appointment.client_telegram_id) return isTelegramConfigured()
  return Boolean(
    appointment.client_meta_id && META_CHANNELS.includes(appointment.channel)
  )
}

/**
 * Manda un aviso a la clienta por el canal de su cita.
 * `text` va en HTML de Telegram; para Meta se convierte a texto plano.
 */
export async function sendClientMessage(appointment, text) {
  if (!appointment) return { ok: false, skipped: true }
  if (appointment.client_telegram_id) {
    return sendTelegramMessage(appointment.client_telegram_id, text)
  }
  if (appointment.client_meta_id && META_CHANNELS.includes(appointment.channel)) {
    return sendMetaMessage(appointment.channel, appointment.client_meta_id, text)
  }
  return { ok: false, skipped: true, reason: "no_client_chat" }
}
