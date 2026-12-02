import { DateTime } from 'luxon';
import type { calendar_v3 } from '@googleapis/calendar';
import { getCalendarClient } from './auth.js';
import {
  META_KEYS,
  clearSyncToken,
  deleteMeta,
  getCalendarFetchPrefs,
  getMeta,
  setCalendarFetchPref,
  setMeta,
} from '../db/meta.js';
import { isSyncTokenExpired } from './errors.js';
import type { AttendeeResponseStatus, EventAttendee, Reminder } from '../db/types.js';
import { remindersToGoogle } from '../lib/reminders.js';
import { isMytimeCalendarName } from '../calendar/backend.js';

const CALENDAR_NAME = 'mytime-google';
const LEGACY_CALENDAR_NAME = 'mytime';
const CALENDAR_COLOR = '#4285F4';

export type CalendarInfo = {
  id: string;
  summary: string;
  primary?: boolean;
  googleSelected?: boolean;
  accessRole?: string;
};

export function isCalendarFetchEnabled(
  calendar: CalendarInfo,
  mytimeCalendarId: string,
  prefs: Record<string, boolean>,
): boolean {
  if (calendar.id === mytimeCalendarId) return true;
  if (calendar.id in prefs) return prefs[calendar.id]!;
  return calendar.googleSelected !== false;
}

export async function listAccountCalendars(): Promise<CalendarInfo[]> {
  const calendar = getCalendarClient();
  const list = await calendar.calendarList.list();
  return (list.data.items ?? [])
    .filter((c) => c.id)
    .map((c) => ({
      id: c.id!,
      summary: c.summaryOverride ?? c.summary ?? c.id!,
      primary: c.primary ?? false,
      googleSelected: c.selected !== false,
      accessRole: c.accessRole ?? undefined,
    }));
}

export async function getPrimaryGoogleCalendarId(): Promise<string> {
  const calendar = getCalendarClient();
  const primary = await calendar.calendarList.get({ calendarId: 'primary' });
  if (!primary.data.id) throw new Error('Google Calendar did not return the primary calendar ID');
  return primary.data.id;
}

export function setCalendarEnabled(calendarId: string, enabled: boolean): void {
  setCalendarFetchPref(calendarId, enabled);
  if (!enabled) clearSyncToken(calendarId);
}

export async function getOrCreateMytimeCalendarId(): Promise<string> {
  const cached = getMeta(META_KEYS.googleCalendarId);
  if (cached) return cached;

  const calendar = getCalendarClient();
  const list = await calendar.calendarList.list();
  const existing = list.data.items?.find((c) =>
    c.summary === CALENDAR_NAME || c.summary === LEGACY_CALENDAR_NAME,
  );
  if (existing?.id) {
    setMeta(META_KEYS.googleCalendarId, existing.id);
    return existing.id;
  }

  const created = await calendar.calendars.insert({
    requestBody: {
      summary: CALENDAR_NAME,
      description: 'Tasks scheduled via mytime CLI',
    },
  });

  const calendarId = created.data.id!;
  await calendar.calendarList.insert({
    requestBody: {
      id: calendarId,
      backgroundColor: CALENDAR_COLOR,
      foregroundColor: '#ffffff',
    },
  });

  setMeta(META_KEYS.googleCalendarId, calendarId);
  return calendarId;
}

export async function ensureMytimeGoogleCalendarName(): Promise<string> {
  const calendarId = await getOrCreateMytimeCalendarId();
  const calendar = getCalendarClient();
  const current = await calendar.calendars.get({ calendarId });
  if (current.data.summary !== CALENDAR_NAME) {
    await calendar.calendars.patch({
      calendarId,
      requestBody: { summary: CALENDAR_NAME },
    });
  }
  return calendarId;
}

export async function deleteMytimeGoogleCalendar(): Promise<boolean> {
  const calendarId = getMeta(META_KEYS.googleCalendarId);
  if (!calendarId) return false;

  const calendar = getCalendarClient();
  try {
    await calendar.calendars.delete({ calendarId });
  } catch (error) {
    const status =
      (error as { code?: number; response?: { status?: number } }).code ??
      (error as { response?: { status?: number } }).response?.status;
    if (status !== 404 && status !== 410) throw error;
  }

  deleteMeta(META_KEYS.googleCalendarId);
  clearSyncToken(calendarId);
  return true;
}

export async function listSelectedCalendars(): Promise<CalendarInfo[]> {
  const all = await listAccountCalendars();
  const mytimeCalendarId = getMeta(META_KEYS.googleCalendarId) ?? (await getOrCreateMytimeCalendarId());
  const prefs = getCalendarFetchPrefs();
  return all.filter((c) =>
    c.id === mytimeCalendarId ||
    (!isMytimeCalendarName(c.summary) && isCalendarFetchEnabled(c, mytimeCalendarId, prefs)),
  );
}

export type GoogleEventPayload = {
  id?: string;
  summary: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  allDay?: boolean;
  /** IANA zone sent with timed start/end so Google never has to guess. */
  timeZone?: string;
  reminders?: Reminder[];
  mytimeType?: 'task' | 'event';
  mytimeId?: string;
  attendees?: EventAttendee[];
  conferenceRequestId?: string;
};

export async function upsertEvent(calendarId: string, event: GoogleEventPayload, eventId?: string) {
  const calendar = getCalendarClient();
  const start = event.allDay
    ? { date: event.start }
    : { dateTime: event.start, ...(event.timeZone ? { timeZone: event.timeZone } : {}) };
  const end = event.allDay
    ? { date: event.end }
    : { dateTime: event.end, ...(event.timeZone ? { timeZone: event.timeZone } : {}) };
  const body: calendar_v3.Schema$Event = {
    summary: event.summary,
    description: event.description,
    location: event.location,
    start,
    end,
  };

  if (event.attendees !== undefined) {
    body.attendees = event.attendees.map((attendee) => ({
      email: attendee.email,
      displayName: attendee.displayName,
      optional: attendee.optional,
      responseStatus: attendee.responseStatus,
    }));
  }

  if (event.conferenceRequestId) {
    body.conferenceData = {
      createRequest: {
        requestId: event.conferenceRequestId,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  if (event.mytimeType || event.mytimeId) {
    body.extendedProperties = {
      private: {
        ...(event.mytimeType ? { mytime_type: event.mytimeType } : {}),
        ...(event.mytimeId ? { mytime_id: event.mytimeId } : {}),
      },
    };
  }

  if (event.reminders !== undefined) {
    body.reminders = remindersToGoogle(event.reminders);
  }

  if (eventId) {
    return calendar.events.patch({
      calendarId,
      eventId,
      requestBody: body,
      conferenceDataVersion: 1,
      sendUpdates: event.attendees !== undefined ? 'all' : undefined,
    });
  }
  return calendar.events.insert({
    calendarId,
    requestBody: body,
    conferenceDataVersion: 1,
    sendUpdates: event.attendees !== undefined ? 'all' : undefined,
  });
}

export async function deleteEvent(calendarId: string, eventId: string, notifyGuests = false) {
  const calendar = getCalendarClient();
  return calendar.events.delete({ calendarId, eventId, sendUpdates: notifyGuests ? 'all' : undefined });
}

export async function patchGoogleEvent(
  calendarId: string,
  eventId: string,
  requestBody: calendar_v3.Schema$Event,
  options: { etag?: string; notifyGuests?: boolean } = {},
) {
  const calendar = getCalendarClient();
  return calendar.events.patch(
    {
      calendarId,
      eventId,
      requestBody,
      conferenceDataVersion: 1,
      sendUpdates: options.notifyGuests ? 'all' : 'none',
    },
    options.etag ? { headers: { 'If-Match': options.etag } } : undefined,
  );
}

export async function deleteGoogleEvent(
  calendarId: string,
  eventId: string,
  options: { etag?: string; notifyGuests?: boolean } = {},
): Promise<void> {
  const calendar = getCalendarClient();
  await calendar.events.delete(
    {
      calendarId,
      eventId,
      sendUpdates: options.notifyGuests ? 'all' : 'none',
    },
    options.etag ? { headers: { 'If-Match': options.etag } } : undefined,
  );
}

export async function restoreGoogleEvent(
  calendarId: string,
  eventId: string,
  snapshot: calendar_v3.Schema$Event,
  notifyGuests = false,
) {
  const calendar = getCalendarClient();
  const requestBody: calendar_v3.Schema$Event = {
    summary: snapshot.summary,
    description: snapshot.description,
    location: snapshot.location,
    start: snapshot.start,
    end: snapshot.end,
    recurrence: snapshot.recurrence,
    attendees: snapshot.attendees,
    reminders: snapshot.reminders,
    conferenceData: snapshot.conferenceData,
    transparency: snapshot.transparency,
    visibility: snapshot.visibility,
    colorId: snapshot.colorId,
    guestsCanInviteOthers: snapshot.guestsCanInviteOthers,
    guestsCanModify: snapshot.guestsCanModify,
    guestsCanSeeOtherGuests: snapshot.guestsCanSeeOtherGuests,
    anyoneCanAddSelf: snapshot.anyoneCanAddSelf,
    attachments: snapshot.attachments,
    extendedProperties: snapshot.extendedProperties,
    eventType: snapshot.eventType,
    focusTimeProperties: snapshot.focusTimeProperties,
    outOfOfficeProperties: snapshot.outOfOfficeProperties,
    workingLocationProperties: snapshot.workingLocationProperties,
    birthdayProperties: snapshot.birthdayProperties,
    status: 'confirmed',
  };
  return calendar.events.update({
    calendarId,
    eventId,
    requestBody,
    conferenceDataVersion: 1,
    supportsAttachments: Boolean(snapshot.attachments?.length),
    sendUpdates: notifyGuests ? 'all' : 'none',
  });
}

export async function respondToGoogleEvent(
  calendarId: string,
  eventId: string,
  attendeeEmail: string,
  responseStatus: AttendeeResponseStatus,
) {
  const calendar = getCalendarClient();
  return calendar.events.patch({
    calendarId,
    eventId,
    requestBody: {
      attendeesOmitted: true,
      attendees: [{ email: attendeeEmail, responseStatus }],
    },
  });
}

export async function getGoogleEvent(calendarId: string, eventId: string) {
  return getCalendarClient().events.get({ calendarId, eventId });
}

export async function listEventsIncremental(calendarId: string, syncToken?: string) {
  const calendar = getCalendarClient();

  if (syncToken) {
    try {
      return await calendar.events.list({ calendarId, syncToken, showDeleted: true });
    } catch (err: unknown) {
      if (!isSyncTokenExpired(err)) throw err;
    }
  }

  return listEventsFull(calendarId);
}

type CalendarEvent = calendar_v3.Schema$Event;

export type GoogleEventIdentity = {
  eventId: string;
  iCalUID: string;
  mytimeItemId?: string;
  mytimeItemType?: 'task' | 'event';
};

export async function listMytimeGoogleEventIdentities(): Promise<GoogleEventIdentity[]> {
  if (!getMeta(META_KEYS.googleCalendarId)) return [];
  const calendarId = getMeta(META_KEYS.googleCalendarId)!;
  const response = await listEventsFull(calendarId);
  return (response.data.items ?? []).flatMap((event) => {
    if (!event.id || !event.iCalUID || event.status === 'cancelled') return [];
    const type = event.extendedProperties?.private?.mytime_type;
    return [{
      eventId: event.id,
      iCalUID: event.iCalUID,
      mytimeItemId: event.extendedProperties?.private?.mytime_id,
      mytimeItemType: type === 'task' || type === 'event' ? type : undefined,
    }];
  });
}

async function listEventsFull(calendarId: string) {
  const calendar = getCalendarClient();
  const timeMin = DateTime.local().minus({ days: 30 }).toISO();
  const timeMax = DateTime.local().plus({ days: 365 }).toISO();

  const allItems: CalendarEvent[] = [];
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;

  do {
    const response = await calendar.events.list({
      calendarId,
      showDeleted: true,
      singleEvents: true,
      timeMin: timeMin ?? undefined,
      timeMax: timeMax ?? undefined,
      maxResults: 250,
      pageToken,
    });

    allItems.push(...(response.data.items ?? []));
    pageToken = response.data.nextPageToken ?? undefined;
    nextSyncToken = response.data.nextSyncToken ?? nextSyncToken;
  } while (pageToken);

  return {
    data: {
      items: allItems,
      nextSyncToken,
    },
  };
}
