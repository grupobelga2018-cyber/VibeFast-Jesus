import config from "@/config"

// Aviso de privacidad del salón. Meta lo pide como URL pública para activar la
// app de Messenger e Instagram (también sirve como instrucciones para borrar
// datos). Los datos del responsable los dio el dueño de la app el 2026-12-10.

const RESPONSABLE = "Gabriela Carmona Paez"
const DOMICILIO = "Egipto No. 9124, Col. Nuevo Paraíso, C.P. 31123, Chihuahua, Chihuahua, México"
const TELEFONO = "614 286 0158"
const ACTUALIZADO = "10/12/2026"

export const metadata = {
  title: `Aviso de privacidad · ${config.app.name}`,
  description: `Cómo ${config.app.name} usa los datos que compartes al agendar una cita.`,
}

function Section({ title, children }) {
  return (
    <section className="mt-8">
      <h2 className="font-heading text-xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 text-base-content/80">{children}</div>
    </section>
  )
}

export default function PrivacyPage() {
  const { contact } = config

  return (
    <article className="mx-auto max-w-3xl px-4 py-12 leading-relaxed">
      <h1 className="font-heading text-3xl font-semibold">Aviso de privacidad</h1>
      <p className="mt-2 text-sm text-base-content/60">Última actualización: {ACTUALIZADO}</p>

      <Section title="Quién es responsable de tus datos">
        <p>
          {RESPONSABLE}, con el nombre comercial <b>{config.app.name}</b>, con domicilio en{" "}
          {DOMICILIO}, es responsable del uso y protección de tus datos personales.
        </p>
      </Section>

      <Section title="Qué datos usamos">
        <p>Cuando nos escribes por Telegram, Messenger o Instagram, o agendas en línea, usamos:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Tu nombre y, si nos los das, tu teléfono y correo.</li>
          <li>El servicio, la fecha y la hora de tu cita.</li>
          <li>
            El identificador de tu chat en Telegram, Messenger o Instagram, para contestarte y
            avisarte de tu cita.
          </li>
          <li>Los mensajes que nos mandas sobre tu cita.</li>
        </ul>
        <p>No pedimos datos financieros ni datos sensibles.</p>
      </Section>

      <Section title="Para qué los usamos">
        <ul className="list-disc space-y-1 pl-6">
          <li>Agendar, confirmar, cambiar o cancelar tu cita.</li>
          <li>Mandarte la confirmación y el recordatorio de tu cita.</li>
          <li>Llevar el registro de citas del salón.</li>
        </ul>
        <p>No usamos tus datos para publicidad ni los vendemos.</p>
      </Section>

      <Section title="Con quién se comparten">
        <p>
          Para dar el servicio usamos proveedores que guardan o procesan tus datos por cuenta del
          salón: Meta (Messenger e Instagram), Telegram, Google Calendar, Calendly, OpenAI (el
          asistente que contesta los mensajes), Supabase (base de datos) y Vercel (sitio web).
          Solo reciben lo necesario para la cita.
        </p>
      </Section>

      <Section title="Cómo pedir que borremos tus datos">
        <p>
          Puedes pedir en cualquier momento ver, corregir o borrar tus datos, o que dejemos de
          usarlos (derechos ARCO). Escríbenos o llámanos al <b>{TELEFONO}</b>
          {contact?.whatsapp && (
            <>
              {" "}
              (también por{" "}
              <a className="link" href={contact.whatsapp} target="_blank" rel="noopener noreferrer">
                WhatsApp
              </a>
              )
            </>
          )}{" "}
          o mándanos un mensaje por el mismo chat donde agendaste, con tu nombre y lo que quieres
          que hagamos.
        </p>
        <p>
          Borramos tus citas y tus conversaciones con el asistente, y te confirmamos por el mismo
          medio en un plazo máximo de 20 días hábiles.
        </p>
      </Section>

      <Section title="Cambios a este aviso">
        <p>Si cambiamos este aviso, lo publicaremos en esta misma página con la fecha nueva.</p>
      </Section>
    </article>
  )
}
