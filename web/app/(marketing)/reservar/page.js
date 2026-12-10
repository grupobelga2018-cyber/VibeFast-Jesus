import config from "@/config"
import BookingForm from "@/components/booking/BookingForm"

// Página de reservas propia. Sustituye al enlace de Calendly: los horarios
// salen de la base y del Google Calendar del salón, y la cita queda en el
// panel y en el calendario como las del bot.

export const metadata = {
  title: "Reservar cita",
  description: `Agenda tu cita en ${config.app.name}: elige servicio, día y hora.`,
}

export default function ReservarPage() {
  const services = config.services.map((s) => ({
    slug: s.slug,
    name: s.name,
    durationMin: s.durationMin,
    priceFrom: s.priceFrom,
  }))

  return (
    <section className="mx-auto max-w-3xl px-4 py-10 md:py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-primary">Reservar</p>
      <h1 className="mt-2 font-heading text-3xl font-semibold md:text-4xl">Agenda tu cita</h1>
      <p className="mt-3 text-base-content/70">
        Elige el servicio, el día y la hora. Te esperamos en el salón.
      </p>

      <BookingForm
        services={services}
        timezone={config.booking.timezone}
        phone={config.contact.phone}
        tel={config.contact.tel}
      />
    </section>
  )
}
