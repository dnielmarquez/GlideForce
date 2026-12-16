/**
 * Pure HTML builders for transactional emails (no I/O), so they can be
 * previewed and tested without sending anything.
 */

export interface BookingEmailSession {
  title: string;
  instructorName: string;
  date: string;          // YYYY-MM-DD
  startTime: string;     // HH:MM[:SS]
  durationMinutes: number;
  machineLabel: string | null;
}

// Light-gray card: dark text keeps high contrast (#1F2937 on #F3F4F6 ≈ 13:1),
// and the title uses a darker orange so it stays readable on gray (≈ 4.6:1).
const CARD_BG = '#F3F4F6';
const CARD_ACCENT = '#ea7034';
const CARD_TITLE = '#B4501F';
const LABEL = '#374151';
const VALUE = '#1F2937';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** "2026-11-24" → "Martes 11-24-26" */
export function formatBookingDate(date: string): string {
  const [y, m, d] = date.split('-');
  if (!y || !m || !d) return date;
  const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString('es-CO', {
    weekday: 'long',
    timeZone: 'UTC',
  });
  const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  return `${capitalized} ${m}-${d}-${y.slice(2)}`;
}

/** "08:15:00" → "8:15 AM" */
export function formatBookingTime(time: string): string {
  const [hStr, mStr] = (time || '').split(':');
  const hour = parseInt(hStr, 10);
  const min = parseInt(mStr, 10);
  if (isNaN(hour) || isNaN(min)) return time;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${min.toString().padStart(2, '0')} ${suffix}`;
}

function row(label: string, value: string) {
  return `
          <tr>
            <td style="padding: 5px 0; font-weight: 700; width: 110px; color: ${LABEL}; vertical-align: top;">${label}:</td>
            <td style="padding: 5px 0; color: ${VALUE};">${value}</td>
          </tr>`;
}

/** One card per booked session (also reused by the admin notification). */
export function bookingSessionsHtml(sessions: BookingEmailSession[]): string {
  return sessions.map((s) => `
      <div style="background-color: ${CARD_BG}; border-left: 4px solid ${CARD_ACCENT}; border-radius: 12px; padding: 18px 20px; margin-bottom: 16px; text-align: left;">
        <h3 style="color: ${CARD_TITLE}; font-size: 18px; font-weight: 800; margin: 0 0 12px 0;">${escapeHtml(s.title)}</h3>
        <table style="width: 100%; font-size: 15px; border-collapse: collapse;">
          ${row('Instructora', escapeHtml(s.instructorName))}
          ${row('Fecha', formatBookingDate(s.date))}
          ${row('Hora', `${formatBookingTime(s.startTime)} (${s.durationMinutes} Min)`)}
          ${row('Reformer', s.machineLabel ? `<strong>${escapeHtml(s.machineLabel)}</strong>` : 'Orden de llegada')}
        </table>
      </div>`).join('');
}

export function bookingConfirmationHtml(params: {
  fullName: string;
  sessions: BookingEmailSession[];
  cancelHours: number;
  validityDays: number;
}): string {
  const { fullName, sessions, cancelHours, validityDays } = params;

  const notes = [
    'Por favor llega <strong>10 min antes</strong> de la clase',
    'Trae <strong>medias para Pilates</strong> (hay a la venta en el estudio si las necesitas)',
    `Política de cancelación: <strong>${cancelHours} horas</strong> antes de la clase`,
    `Vigencia de clases: <strong>${validityDays} días</strong>`,
  ];

  return `
      <div style="font-family: sans-serif; max-width: 600px; padding: 30px; border: 1px solid ${CARD_ACCENT}; border-radius: 20px; background-color: #ffffff; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: ${CARD_ACCENT}; margin: 0; font-size: 28px; font-weight: 900; letter-spacing: -0.5px;">Glideforce</h1>
          <p style="color: #666; margin: 4px 0 0 0; font-size: 14px; font-weight: 600;">Reserva Confirmada</p>
        </div>
        <div style="height: 1px; background-color: #f0f0f0; margin-bottom: 24px;"></div>

        <p style="color: ${VALUE}; font-size: 18px; font-weight: 600; margin: 0 0 6px 0; text-align: left;">Hola ${escapeHtml(fullName)},</p>
        <h2 style="color: ${VALUE}; font-size: 22px; font-weight: 900; margin: 0 0 20px 0; text-align: left; letter-spacing: 0.3px;">¡GRACIAS POR TU RESERVA!</h2>

        ${bookingSessionsHtml(sessions)}

        <ul style="font-size: 15px; color: ${LABEL}; line-height: 1.7; margin: 20px 0 0 0; padding-left: 20px; text-align: left;">
          ${notes.map((n) => `<li style="margin-bottom: 4px;">${n}</li>`).join('')}
        </ul>

        <p style="color: ${CARD_ACCENT}; font-size: 20px; font-weight: 900; text-align: center; margin: 28px 0 0 0; letter-spacing: 0.5px;">¡TE ESPERAMOS!</p>

        <div style="height: 1px; background-color: #f0f0f0; margin-top: 24px; margin-bottom: 20px;"></div>
        <p style="font-size: 12px; color: #999; text-align: center; margin: 0;">
          Glideforce — Studio de Fitness. Todos los derechos reservados.
        </p>
      </div>
    `;
}
