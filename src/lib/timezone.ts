import { DateTime, IANAZone } from 'luxon';

/** Zone used for timed events unless the caller names another one. */
export const DEFAULT_EVENT_TIMEZONE = 'Europe/Bucharest';

export function isValidTimezone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

/**
 * Resolve a timed value to an ISO string carrying the correct offset for `zone`.
 * Offset-less values are read as wall-clock time in that zone; values that already carry an
 * offset keep the same instant. Date-only values are returned unchanged.
 */
export function toZonedIso(value: string, zone: string): string {
  if (!value.includes('T')) return value;
  const parsed = DateTime.fromISO(value, { zone });
  return parsed.isValid ? parsed.toISO()! : value;
}
