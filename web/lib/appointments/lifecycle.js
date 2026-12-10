import { after } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { endsAtFromStart, parseSalonDateTime, namesMatch } from "@/lib/appointments/helpers"
import { resolveOpenAppointment } from "@/lib/appointments/find"
import { notifyGabyAppointment } from "@/lib/telegram/notify"
import {
  hasClientChat,
  parseClientChatId,
  sendClientMessage,
} from "@/lib/appointments/clientContact"
import {
  sendAppointmentConfirmation,
  sendRescheduleRejected,
  sendSlotUnavailable,
  sendWaitingForGaby,
} from "@/lib/appointments/notify"
import {
  bookCalendlyIfPossible,
  getAvailableSlots,
} from "@/lib/appointments/availability"
import { cancelCalendlyScheduledEvent } from "@/lib/calendly/client"
import {
  createGoogleCalendarEvent,
  persistGoogleEventId,
  upsertGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  searchGoogleCalendarByName,
} from "@/lib/google/calendar"

async function siblingAppointments(appointment) {
  if (!appointment?.id) return [appointment].filter(Boolean)
  const supabase = createAdminClient()
  const start = new Date(appointment.starts_at)
  if (Number.isNaN(start.getTime()) || !appointment.client_name) {
    return [appointment]
  }
  const { data } = await supabase
    .from("appointments")
    .select("*")
    .neq("status", "cancelled")
    .gte("starts_at", new Date(start.getTime() - 45 * 60 * 1000).toISOString())
    .lte("starts_at", new Date(start.getTime() + 45 * 60 * 1000).toISOString())
  const rows = (data || []).filter((row) =>
    namesMatch(row.client_name, appointment.client_name)
  )
  if (!rows.some((row) => row.id === appointment.id)) rows.push(appointment)
  return rows
}

function mergeExternalRefs(rows, fallback) {
  const list = rows?.length ? rows : [fallback]
  return {
    ...fallback,
    calendly_event_uri:
      list.find((row) => row.calendly_event_uri)?.calendly_event_uri ||
      fallback.calendly_event_uri,
    google_event_id:
      list.find((row) => row.google_event_id)?.google_event_id ||
      fallback.google_event_id,
    channel: list.some(
      (row) => row.channel === "calendly" || row.calendly_event_uri
    )
      ? "calendly"
      : fallback.channel,
    starts_at:
      list.find((row) => row.calendly_event_uri)?.starts_at || fallback.starts_at,
  }
}

async function removeFromExternalCalendars(appointment, { fromCalendly = false } = {}) {
  let calendly = { ok: true, skipped: true }
  if (
    !fromCalendly &&
    (appointment?.calendly_event_uri || appointment?.channel === "calendly")
  ) {
    try {
      calendly = await cancelCalendlyScheduledEvent(appointment)
    } catch (err) {
      calendly = { ok: false, error: err.message }
    }
    if (!calendly.ok && !calendly.skipped) {
      console.error("[calendly] cancel:", calendly.error)
    }
  }

  let gcal = { ok: true, skipped: true }
  try {
    gcal = await deleteGoogleCalendarEvent(appointment)
      const extras = await searchGoogleCalendarByName(appointment.client_name)
      for (const hit of extras) {
        const hitStart = new Date(hit.starts_at).getTime()
        const apptStart = new Date(appointment.starts_at).getTime()
        if (Number.isNaN(hitStart) || Number.isNaN(apptStart)) continue
        if (Math.abs(hitStart - apptStart) > 2 * 60 * 60 * 1000) continue
        const deleted = await deleteGoogleCalendarEvent({
          google_event_id: hit.google_event_id,
          google_calendar_id: hit.google_calendar_id,
          starts_at: hit.starts_at,
          client_name: appointment.client_name,
        })
        if (deleted.ok && !deleted.skipped) gcal = { ok: true }
      }
  } catch (err) {
    gcal = { ok: false, error: err.message }
  }
  if (!gcal.ok && !gcal.skipped) {
    console.error("[gcal] cancel:", gcal.error)
  }
  if (gcal.ok) {
    await persistGoogleEventId(appointment.id, null)
  }

  return { calendly, gcal }
}

export function needsGabyConfirm(appointment) {
  if (!appointment) return false
  if (appointment.proposed_starts_at) return true
  return appointment.status === "pending"
}

export async function confirmAppointment(id, { reschedule = false } = {}) {
  const supabase = createAdminClient()
  const { data: current, error } = await supabase
    .from("appointments")
    .select("*")
    .eq("id", id)
    .single()

  if (error || !current) return { ok: false, error: "Cita no encontrada" }
  if (current.status === "cancelled") {
    return { ok: false, error: "La cita ya estaba cancelada" }
  }

  const applyingReschedule = Boolean(
    reschedule || current.proposed_starts_at
  )
  const nextStart = applyingReschedule
    ? new Date(current.proposed_starts_at || current.starts_at)
    : new Date(current.starts_at)

  if (Number.isNaN(nextStart.getTime())) {
    return { ok: false, error: "Fecha inválida" }
  }

  const { data, error: updErr } = await supabase
    .from("appointments")
    .update({
      starts_at: nextStart.toISOString(),
      ends_at: endsAtFromStart(nextStart, current.service_slug).toISOString(),
      proposed_starts_at: null,
      status: applyingReschedule ? "rescheduled" : "confirmed",
      reminder_sent_at: null,
    })
    .eq("id", id)
    .select()
    .single()

  if (updErr) return { ok: false, error: updErr.message }

  const gcal = await upsertGoogleCalendarEvent(data)
  if (gcal.ok) {
    data.google_event_id = gcal.eventId
    await persistGoogleEventId(data.id, gcal.eventId)
  } else if (!gcal.skipped) {
    console.error("[gcal] confirm:", gcal.error)
  }

  await sendAppointmentConfirmation(data, {
    rescheduled: applyingReschedule,
    calendarSynced: Boolean(data.google_event_id),
  }).catch(() => {})

  return { ok: true, appointment: data, rescheduled: applyingReschedule }
}

export async function rejectAppointment(id, { reschedule = false } = {}) {
  const supabase = createAdminClient()
  const { data: current, error } = await supabase
    .from("appointments")
    .select("*")
    .eq("id", id)
    .single()

  if (error || !current) return { ok: false, error: "Cita no encontrada" }

  const rejectingReschedule = Boolean(
    reschedule || current.proposed_starts_at
  )

  if (rejectingReschedule && current.status !== "pending") {
    const { data, error: updErr } = await supabase
      .from("appointments")
      .update({ proposed_starts_at: null })
      .eq("id", id)
      .select()
      .single()
    if (updErr) return { ok: false, error: updErr.message }
    await sendRescheduleRejected(data).catch(() => {})
    return { ok: true, appointment: data, rescheduled: true }
  }

  const { data, error: updErr } = await supabase
    .from("appointments")
    .update({ status: "cancelled", proposed_starts_at: null })
    .eq("id", id)
    .select()
    .single()

  if (updErr) return { ok: false, error: updErr.message }
  const { calendly, gcal } = await removeFromExternalCalendars(data)
  await sendSlotUnavailable(data).catch(() => {})
  return {
    ok: true,
    appointment: data,
    rescheduled: false,
    calendarRemoved: Boolean(gcal.ok && !gcal.skipped),
    calendlyRemoved: Boolean(calendly.ok && !calendly.skipped),
  }
}

export async function cancelAppointment(
  id,
  { notifyClient = true, fromCalendly = false } = {}
) {
  const supabase = createAdminClient()
  const { data: current, error } = await supabase
    .from("appointments")
    .select("*")
    .eq("id", id)
    .single()

  if (error || !current) return { ok: false, error: "Cita no encontrada" }

  let data = current
  const siblings = await siblingAppointments(current)
  const target = mergeExternalRefs(siblings, current)

  const ids = [...new Set(siblings.map((row) => row.id).filter(Boolean))]
  for (const siblingId of ids) {
    const row = siblings.find((item) => item.id === siblingId)
    if (row?.status === "cancelled") continue
    const updated = await supabase
      .from("appointments")
      .update({ status: "cancelled", proposed_starts_at: null })
      .eq("id", siblingId)
      .select()
      .single()
    if (updated.error) return { ok: false, error: updated.error.message }
    if (siblingId === id) data = updated.data
  }

  const { calendly, gcal } = await removeFromExternalCalendars(target, {
    fromCalendly,
  })

  if (notifyClient && hasClientChat(data)) {
    await sendClientMessage(
      data,
      "Tu cita fue cancelada. Cuando quieras, coordinamos otra por este chat."
    ).catch(() => {})
  }

  return {
    ok: true,
    appointment: data,
    calendarRemoved: Boolean(gcal.ok && !gcal.skipped),
    calendlyRemoved: Boolean(calendly.ok && !calendly.skipped),
    calendlyError: calendly.ok ? null : calendly.error || null,
  }
}

export async function requestTelegramBooking(payload) {
  const availability = await getAvailableSlots({
    service_slug: payload.service_slug,
    days: 14,
    requested_at: payload.starts_at,
  })

  if (availability.requested && availability.requested.available === false) {
    const alts = (availability.slots || []).slice(0, 6).map((s) => s.label)
    return {
      ok: false,
      error: "horario_ocupado",
      message: alts.length
        ? `Ese horario no está libre. Alternativas: ${alts.join("; ")}`
        : "Ese horario no está libre. Pide otro día u hora.",
      alternatives: availability.slots.slice(0, 8),
    }
  }

  const booked = await bookCalendlyIfPossible({
    service_slug: payload.service_slug,
    starts_at: availability.requested?.starts_at || payload.starts_at,
    client_name: payload.client_name,
    client_email: payload.client_email,
    telegram_chat_id: payload.client_telegram_id,
  })

  const startIso = availability.requested?.starts_at || payload.starts_at
  // El chat puede ser de Telegram o de Meta ("messenger:…" / "instagram:…").
  // Cada uno va en su columna para que los avisos salgan por el mismo canal.
  const contact = parseClientChatId(payload.client_telegram_id)
  const row = {
    client_name: payload.client_name,
    client_phone: payload.client_phone || null,
    client_email: payload.client_email || booked.email || null,
    client_telegram_id: contact.telegramId,
    client_meta_id: contact.metaId,
    service_slug: payload.service_slug,
    starts_at: startIso,
    ends_at: endsAtFromStart(startIso, payload.service_slug).toISOString(),
    notes: payload.notes || null,
    channel: contact.channel,
    status: "confirmed",
    proposed_starts_at: null,
    calendly_event_uri: booked.eventUri || null,
  }

  let data = null
  let persistError = null
  try {
    const supabase = createAdminClient()
    const inserted = await supabase.from("appointments").insert(row).select().single()
    data = inserted.data
    persistError = inserted.error
  } catch (err) {
    persistError = { message: err.message }
  }

  const appointment = data || {
    id: crypto.randomUUID(),
    ...row,
  }

  if (persistError) {
    console.error("[appointments] persist:", persistError.message)
  }

  const syncGoogle = async () => {
    const gcal = await createGoogleCalendarEvent(appointment)
    if (gcal.ok) {
      appointment.google_event_id = gcal.eventId
      await persistGoogleEventId(appointment.id, gcal.eventId)
    } else {
      console.error("[gcal] telegram booking:", gcal.error || "skip")
    }
    await notifyGabyAppointment(appointment, {
      rescheduled: false,
      googleError: gcal.ok ? null : gcal.error || "no se pudo crear el evento",
    }).catch(() => {})
    await sendAppointmentConfirmation(appointment, {
      calendarSynced: Boolean(appointment.google_event_id),
    }).catch(() => {})
    return gcal
  }

  try {
    after(syncGoogle)
  } catch (err) {
    console.warn("[gcal] after() no disponible:", err.message)
    await syncGoogle()
  }

  const calendlyNote = booked.ok
    ? " También quedó en el calendario de Calendly."
    : booked.skipped
      ? ""
      : ` Calendly no pudo bloquear el cupo (${booked.error || "error"}).`

  const persistNote = persistError
    ? " Gaby ya recibió el aviso por Telegram."
    : ""

  return {
    ok: true,
    appointment,
    calendly: booked.ok,
    persisted: !persistError,
    message: `Cita registrada.${calendlyNote}${persistNote}`,
  }
}

export async function requestTelegramReschedule({
  appointment_id,
  client_name,
  starts_at,
}) {
  const start = parseSalonDateTime(starts_at)
  if (!start) {
    return { ok: false, error: "starts_at inválido" }
  }

  const found = await resolveOpenAppointment({
    appointment_id,
    client_name,
  })
  if (!found.ok) return found
  const id = found.appointment.appointment_id
  const supabase = createAdminClient()

  const { data: current, error: findErr } = await supabase
    .from("appointments")
    .select("*")
    .eq("id", id)
    .single()

  if (findErr || !current) {
    return { ok: false, error: findErr?.message || "Cita no encontrada" }
  }

  const stillWaitingFirstConfirm = current.status === "pending"
  const patch = stillWaitingFirstConfirm
    ? {
        starts_at: start.toISOString(),
        ends_at: endsAtFromStart(start, current.service_slug).toISOString(),
        proposed_starts_at: null,
        reminder_sent_at: null,
      }
    : {
        proposed_starts_at: start.toISOString(),
        reminder_sent_at: null,
      }

  const { data, error } = await supabase
    .from("appointments")
    .update(patch)
    .eq("id", id)
    .select()
    .single()

  if (error) return { ok: false, error: error.message }

  await notifyGabyAppointment(data, {
    rescheduled: !stillWaitingFirstConfirm,
  }).catch(() => {})
  await sendWaitingForGaby(data, {
    rescheduled: !stillWaitingFirstConfirm,
  }).catch(() => {})

  return {
    ok: true,
    appointment: data,
    message: stillWaitingFirstConfirm
      ? "Nuevo horario pedido. Gaby confirmará disponibilidad."
      : "Cambio pedido. Gaby confirmará y actualizará la cita.",
  }
}

export async function pushAppointmentToCalendly(appointment) {
  if (!appointment?.id) return { ok: false, error: "Cita no encontrada" }
  if (appointment.calendly_event_uri) {
    return { ok: true, skipped: true, reason: "already_synced" }
  }

  const booked = await bookCalendlyIfPossible({
    service_slug: appointment.service_slug,
    starts_at: appointment.starts_at,
    client_name: appointment.client_name,
    client_email: appointment.client_email,
    telegram_chat_id:
      appointment.client_telegram_id ||
      (appointment.client_meta_id
        ? `${appointment.channel}:${appointment.client_meta_id}`
        : null),
  })

  if (!booked.ok) {
    return {
      ok: false,
      error: booked.skipped
        ? "Falta CALENDLY_API_TOKEN en .env.local"
        : booked.error || "Calendly rechazó la cita",
    }
  }

  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("appointments")
      .update({
        calendly_event_uri: booked.eventUri,
        client_email: appointment.client_email || booked.email || null,
      })
      .eq("id", appointment.id)
      .select()
      .single()
    if (error) return { ok: false, error: error.message }
    return { ok: true, appointment: data, calendly: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

export async function pushAppointmentToGoogle(appointment) {
  if (!appointment?.id) return { ok: false, error: "Cita no encontrada" }
  if (appointment.google_event_id) {
    return { ok: true, skipped: true, reason: "already_synced" }
  }
  const gcal = await createGoogleCalendarEvent(appointment)
  if (!gcal.ok) {
    return {
      ok: false,
      error: gcal.skipped
        ? "Conecta Google Calendar en el dashboard"
        : gcal.error || "Google Calendar rechazó el evento",
    }
  }
  await persistGoogleEventId(appointment.id, gcal.eventId)
  return { ok: true, eventId: gcal.eventId, htmlLink: gcal.htmlLink }
}

/**
 * Cita pedida desde la página de reservas (/reservar).
 *
 * Igual que una cita por chat, pero sin chat: la clienta deja nombre y
 * teléfono, y la cita queda confirmada si el horario sigue libre en el momento
 * de guardar (se vuelve a revisar aquí, por si alguien lo tomó mientras ella
 * llenaba el formulario). Después, en segundo plano, se crea el evento en
 * Google Calendar y se avisa a Gaby por Telegram.
 */
export async function requestWebBooking({
  service_slug,
  starts_at,
  client_name,
  client_phone,
  client_email = null,
  notes = null,
}) {
  const start = new Date(starts_at)
  if (Number.isNaN(start.getTime())) {
    return { ok: false, error: "horario_invalido" }
  }

  // El horario debe ser uno de los cupos libres que calcula el salón.
  const availability = await getAvailableSlots({ service_slug, days: 14 })
  const slot = (availability.slots || []).find(
    (s) => new Date(s.starts_at).getTime() === start.getTime()
  )
  if (!slot) return { ok: false, error: "horario_ocupado" }

  const supabase = createAdminClient()

  // Freno contra abuso: una misma clienta (teléfono) no puede tener más de
  // 2 citas abiertas a futuro hechas desde la página.
  const { count } = await supabase
    .from("appointments")
    .select("id", { count: "exact", head: true })
    .eq("client_phone", client_phone)
    .eq("channel", "web")
    .in("status", ["pending", "confirmed", "rescheduled"])
    .gte("starts_at", new Date().toISOString())
  if ((count || 0) >= 2) return { ok: false, error: "demasiadas_citas" }

  const row = {
    client_name,
    client_phone,
    client_email,
    client_telegram_id: null,
    client_meta_id: null,
    service_slug,
    starts_at: slot.starts_at,
    ends_at: endsAtFromStart(slot.starts_at, service_slug).toISOString(),
    notes,
    channel: "web",
    status: "confirmed",
    proposed_starts_at: null,
  }

  const { data: appointment, error } = await supabase
    .from("appointments")
    .insert(row)
    .select()
    .single()
  if (error || !appointment) {
    console.error("[appointments] web persist:", error?.message || "sin fila")
    return { ok: false, error: "no_se_guardo" }
  }

  const syncGoogle = async () => {
    const gcal = await createGoogleCalendarEvent(appointment)
    if (gcal.ok && gcal.eventId) {
      appointment.google_event_id = gcal.eventId
      await persistGoogleEventId(appointment.id, gcal.eventId)
    } else if (!gcal.ok) {
      console.error("[gcal] web booking:", gcal.error || "skip")
    }
    await notifyGabyAppointment(appointment, {
      rescheduled: false,
      googleError: gcal.ok ? null : gcal.error || "no se pudo crear el evento",
    }).catch(() => {})
  }

  try {
    after(syncGoogle)
  } catch (err) {
    console.warn("[gcal] after() no disponible:", err.message)
    await syncGoogle()
  }

  return { ok: true, appointment }
}
