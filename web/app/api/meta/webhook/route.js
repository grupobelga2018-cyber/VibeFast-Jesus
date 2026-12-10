import { NextResponse, after } from "next/server"
import {
  verifyMetaSignature,
  verifyMetaSubscription,
} from "@/lib/meta/client"
import { handleMetaWebhook } from "@/lib/meta/handleWebhook"
import { syncOpenAppointmentsToGoogle } from "@/lib/google/calendar"

export const runtime = "nodejs"
export const maxDuration = 60

// GET: Meta lo llama una vez al dar de alta el webhook para comprobar
// que el texto de verificación (META_WEBHOOK_VERIFY_TOKEN) coincide.
export async function GET(request) {
  const challenge = verifyMetaSubscription(new URL(request.url).searchParams)
  if (challenge == null) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  return new Response(challenge, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  })
}

// POST: mensajes de Messenger e Instagram. Se valida la firma con
// META_APP_SECRET, se responde 200 de inmediato (Meta reintenta si tarda)
// y el asistente contesta después, igual que el webhook de Telegram.
export async function POST(request) {
  const rawBody = await request.text()
  if (!verifyMetaSignature(rawBody, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let payload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  after(async () => {
    try {
      await handleMetaWebhook(payload)
    } catch (err) {
      console.error("[meta] webhook:", err.message)
    }
    syncOpenAppointmentsToGoogle().catch((err) => {
      console.warn("[gcal] meta webhook backfill:", err.message)
    })
  })

  return NextResponse.json({ ok: true })
}
