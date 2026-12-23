import "server-only";
import {
  toEvents,
  type CalendarReader,
  type GoogleEvent,
} from "@/lib/finance/calendar";
import { addDays } from "@/lib/finance/dates";
import { GoogleApiError, google } from "@/lib/server/sheets";

const EVENTS =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const MAX_EVENTS = 250;
const TIMEOUT_MS = 2500; // for all pages together: a slow calendar must not hold up the reply
// Only what is used. Never the description; attendees is only the user's own reply (maxAttendees=1).
const FIELDS =
  "nextPageToken,items(id,status,summary,location,visibility,eventType,start(date,dateTime),end(date,dateTime),attendees(self,responseStatus))";

/** The user's own events that touch these days (both included), from their main calendar. */
export async function listEvents(
  accessToken: string,
  from: string,
  to: string,
): Promise<GoogleEvent[]> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const events: GoogleEvent[] = [];
  let pageToken: string | undefined;
  try {
    do {
      const params = new URLSearchParams({
        singleEvents: "true",
        orderBy: "startTime",
        timeZone: "Asia/Bangkok",
        timeMin: `${from}T00:00:00+07:00`,
        timeMax: `${addDays(to, 1)}T00:00:00+07:00`,
        maxResults: String(MAX_EVENTS),
        maxAttendees: "1",
        fields: FIELDS,
        ...(pageToken && { pageToken }),
      });
      const page = await google<{
        items?: GoogleEvent[];
        nextPageToken?: string;
      }>(accessToken, `${EVENTS}?${params}`, { signal });
      events.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken && events.length < MAX_EVENTS);
  } catch (err) {
    // Only the status: Google's answer or an event's text must never reach the log.
    const why =
      err instanceof GoogleApiError
        ? err.status
        : signal.aborted
          ? "timeout"
          : "network";
    console.error(`calendar read failed: ${why}`);
    throw new Error("calendar read failed");
  }
  return events.slice(0, MAX_EVENTS);
}

/** The calendar for one chat reply: an event keeps its short id however often it is read. */
export function calendarOf(accessToken: string): CalendarReader {
  const ids = new Map<string, string>();
  return {
    list: async (from, to) =>
      toEvents(await listEvents(accessToken, from, to), ids),
  };
}
