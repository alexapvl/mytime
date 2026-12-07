import { DateTime } from 'luxon';

export type GoogleEventTime = {
  date?: string | null;
  dateTime?: string | null;
  timeZone?: string;
};

function dateOnly(value: string): string {
  return DateTime.fromISO(value).toISODate() ?? value.slice(0, 10);
}

/** PATCH must null the opposite field or Google keeps all-day `date` and rejects timed `dateTime`. */
export function googleEventBounds(
  start: string,
  end: string,
  allDay: boolean,
  timeZone?: string,
): { start: GoogleEventTime; end: GoogleEventTime } {
  if (allDay) {
    return {
      start: { date: dateOnly(start), dateTime: null },
      end: { date: dateOnly(end), dateTime: null },
    };
  }
  const zone = timeZone ? { timeZone } : {};
  return {
    start: { dateTime: start, date: null, ...zone },
    end: { dateTime: end, date: null, ...zone },
  };
}
