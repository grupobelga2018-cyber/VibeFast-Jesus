"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import { CalendarCheck, ChevronLeft } from "lucide-react"
import { bookAppointment, loadSlots } from "@/app/(marketing)/reservar/actions"

const money = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
  maximumFractionDigits: 0,
})

function dayLabel(iso, timeZone) {
  // iso = "2026-12-15" (fecha local del salón). Se fija a mediodía para que
  // la zona horaria no la mueva de día.
  const [y, m, d] = iso.split("-").map(Number)
  const noon = new Date(Date.UTC(y, m - 1, d, 18))
  const weekday = new Intl.DateTimeFormat("es-MX", { timeZone, weekday: "short" })
    .format(noon)
    .replace(".", "")
  return { weekday, date: `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}` }
}

function hourLabel(startsAt, timeZone) {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(new Date(startsAt))
    // Cada navegador escribe "p.m.", "p. m." o "PM": se unifica a "p. m.".
    .replace(/\s*([ap])\.?\s?m\.?/i, (_, x) => ` ${x.toLowerCase()}. m.`)
}

export default function BookingForm({ services, timezone, phone, tel }) {
  const [serviceSlug, setServiceSlug] = useState(null)
  const [slots, setSlots] = useState([])
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [day, setDay] = useState(null)
  const [startsAt, setStartsAt] = useState(null)
  const [error, setError] = useState("")
  const [done, setDone] = useState(null)
  const [pending, startTransition] = useTransition()

  const service = services.find((s) => s.slug === serviceSlug)

  useEffect(() => {
    if (!serviceSlug) return
    let cancelled = false
    setLoadingSlots(true)
    setSlots([])
    setDay(null)
    setStartsAt(null)
    loadSlots(serviceSlug)
      .then((res) => {
        if (cancelled) return
        if (res.ok) {
          setSlots(res.slots)
          setDay(res.slots[0]?.local_date || null)
        } else {
          setError(res.error)
        }
      })
      .catch(() => !cancelled && setError("No pudimos cargar los horarios. Recarga la página."))
      .finally(() => !cancelled && setLoadingSlots(false))
    return () => {
      cancelled = true
    }
  }, [serviceSlug])

  const days = useMemo(() => [...new Set(slots.map((s) => s.local_date))], [slots])
  const hours = slots.filter((s) => s.local_date === day)

  function submit(event) {
    event.preventDefault()
    setError("")
    const form = new FormData(event.currentTarget)
    startTransition(async () => {
      const res = await bookAppointment({
        service_slug: serviceSlug,
        starts_at: startsAt,
        client_name: form.get("client_name"),
        client_phone: form.get("client_phone"),
        client_email: form.get("client_email"),
        notes: form.get("notes"),
        website: form.get("website"),
      })
      if (res.ok) {
        setDone(res)
      } else {
        setError(res.error)
        // Si el horario se ocupó, refresca la lista para que elija otro.
        if (/horario/i.test(res.error)) {
          setStartsAt(null)
          const fresh = await loadSlots(serviceSlug)
          if (fresh.ok) setSlots(fresh.slots)
        }
      }
    })
  }

  if (done) {
    return (
      <div className="mt-8 rounded-2xl border border-success/30 bg-success/5 p-6">
        <CalendarCheck className="size-8 text-success" />
        <h2 className="mt-3 text-2xl font-semibold">¡Listo, {done.name}!</h2>
        <p className="mt-2 text-base-content/80">
          Tu cita de <b>{done.service}</b> quedó para el <b>{done.when}</b>.
        </p>
        <p className="mt-3 text-sm text-base-content/70">
          Si necesitas cambiarla o cancelarla, llámanos o escríbenos al{" "}
          <a className="link" href={tel}>
            {phone}
          </a>
          . Te esperamos.
        </p>
        <p className="mt-4 text-sm text-base-content/60">— {done.salon}</p>
      </div>
    )
  }

  return (
    <div className="mt-8 space-y-8">
      {/* Paso 1: servicio */}
      <div>
        <h2 className="text-lg font-semibold">1. ¿Qué servicio quieres?</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {services.map((s) => (
            <button
              key={s.slug}
              type="button"
              onClick={() => {
                setError("")
                setServiceSlug(s.slug)
              }}
              className={`rounded-xl border p-4 text-left transition ${
                s.slug === serviceSlug
                  ? "border-primary bg-primary/10"
                  : "border-base-300 hover:border-primary/50"
              }`}
            >
              <span className="block font-semibold">{s.name}</span>
              <span className="text-sm text-base-content/60">
                {s.durationMin} min · desde {money.format(s.priceFrom)}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Paso 2: día y hora */}
      {service && (
        <div>
          <h2 className="text-lg font-semibold">2. Elige día y hora</h2>
          {loadingSlots ? (
            <p className="mt-3 flex items-center gap-2 text-base-content/60">
              <span className="loading loading-spinner loading-sm" /> Buscando horarios libres…
            </p>
          ) : days.length === 0 ? (
            <p className="mt-3 text-base-content/70">
              No hay horarios libres en los próximos días para {service.name}. Llámanos al{" "}
              <a className="link" href={tel}>
                {phone}
              </a>
              .
            </p>
          ) : (
            <>
              <div className="mt-3 flex gap-2 overflow-x-auto pb-2">
                {days.map((d) => {
                  const label = dayLabel(d, timezone)
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setDay(d)
                        setStartsAt(null)
                      }}
                      className={`flex min-w-16 shrink-0 flex-col items-center rounded-xl border px-3 py-2 capitalize ${
                        d === day
                          ? "border-primary bg-primary text-primary-content"
                          : "border-base-300"
                      }`}
                    >
                      <span className="text-xs">{label.weekday}</span>
                      <span className="font-semibold">{label.date}</span>
                    </button>
                  )
                })}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {hours.map((s) => (
                  <button
                    key={s.starts_at}
                    type="button"
                    onClick={() => {
                      setError("")
                      setStartsAt(s.starts_at)
                    }}
                    className={`btn ${s.starts_at === startsAt ? "btn-primary" : "btn-outline"}`}
                  >
                    {hourLabel(s.starts_at, timezone)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Paso 3: datos */}
      {service && startsAt && (
        <form onSubmit={submit} className="space-y-4">
          <h2 className="text-lg font-semibold">3. Tus datos</h2>
          <label className="block">
            <span className="text-sm font-medium">Nombre</span>
            <input
              name="client_name"
              required
              maxLength={80}
              autoComplete="name"
              className="input input-bordered mt-1 w-full"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">Teléfono (WhatsApp)</span>
            <input
              name="client_phone"
              required
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="614 123 4567"
              className="input input-bordered mt-1 w-full"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">Correo (opcional)</span>
            <input
              name="client_email"
              type="email"
              autoComplete="email"
              maxLength={120}
              className="input input-bordered mt-1 w-full"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">¿Algo que debamos saber? (opcional)</span>
            <textarea
              name="notes"
              maxLength={300}
              rows={2}
              className="textarea textarea-bordered mt-1 w-full"
            />
          </label>
          {/* Campo trampa para robots: oculto para las personas. */}
          <input
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="hidden"
          />

          <p className="text-xs text-base-content/60">
            Al reservar aceptas nuestro{" "}
            <a className="link" href="/privacidad">
              aviso de privacidad
            </a>
            .
          </p>

          <div className="flex flex-col-reverse gap-3 sm:flex-row">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setStartsAt(null)}
              disabled={pending}
            >
              <ChevronLeft className="size-4" /> Cambiar hora
            </button>
            <button type="submit" className="btn btn-primary btn-lg flex-1" disabled={pending}>
              {pending ? <span className="loading loading-spinner" /> : null}
              Reservar {service.name.toLowerCase()} ·{" "}
              {dayLabel(day, timezone).date} {hourLabel(startsAt, timezone)}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="alert alert-error text-sm">
          {error}
        </p>
      )}
    </div>
  )
}
