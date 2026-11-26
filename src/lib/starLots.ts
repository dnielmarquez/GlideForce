import type { StarLotSummary } from '@/types';

/** Days of validity for purchased/assigned stars (mirrors settings.star_validity_days default). */
export const STAR_VALIDITY_DAYS = 60;

/** Lots with an expiry date that are still active, soonest first. Legacy lots (no expiry) are excluded. */
export function expiringLots(lots: StarLotSummary[]): StarLotSummary[] {
    return lots
        .filter((l) => l.remaining > 0 && l.expires_at)
        .sort((a, b) => new Date(a.expires_at!).getTime() - new Date(b.expires_at!).getTime());
}

/** The soonest-expiring group: total stars that expire on the earliest expiry day. */
export function nextExpiry(lots: StarLotSummary[]): { amount: number; expiresAt: string } | null {
    const sorted = expiringLots(lots);
    if (sorted.length === 0) return null;
    const firstDay = formatExpiryDate(sorted[0].expires_at!);
    const amount = sorted
        .filter((l) => formatExpiryDate(l.expires_at!) === firstDay)
        .reduce((sum, l) => sum + l.remaining, 0);
    return { amount, expiresAt: sorted[0].expires_at! };
}

/** Whole days left until `iso` (0 = expires today). */
export function daysUntil(iso: string): number {
    return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

/** e.g. "15 ene 2027" in Bogotá time. */
export function formatExpiryDate(iso: string): string {
    return new Date(iso).toLocaleDateString('es-CO', {
        timeZone: 'America/Bogota',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

export function sessionsLabel(n: number): string {
    return `${n} ${n === 1 ? 'sesión' : 'sesiones'}`;
}
