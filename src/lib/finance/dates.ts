// Dates in Bangkok time. Stored as YYYY-MM-DD strings; Google Sheets uses day serial numbers.

const TZ = "Asia/Bangkok";

function parts(d: Date) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => f.find((p) => p.type === t)?.value ?? "00";
  return {
    y: get("year"),
    m: get("month"),
    d: get("day"),
    h: get("hour"),
    min: get("minute"),
    s: get("second"),
  };
}

export function todayBangkok(now = new Date()): string {
  const p = parts(now);
  return `${p.y}-${p.m}-${p.d}`;
}

export function nowBangkok(now = new Date()): string {
  const p = parts(now);
  return `${p.y}-${p.m}-${p.d} ${p.h}:${p.min}:${p.s}`;
}

/** Whole days from a to b (YYYY-MM-DD): positive when b is later. */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}

export function addDays(date: string, days: number): string {
  const t =
    Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) +
    days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

export function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    timeZone: "UTC",
  });
}

/** "8 Dec", for a short line in the chat. */
export function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Google Sheets day serial: days since 1899-12-30.
const SHEETS_EPOCH = Date.UTC(1899, 11, 30);

export function fromSheetSerial(serial: number): string {
  return new Date(SHEETS_EPOCH + Math.floor(serial) * 86400000)
    .toISOString()
    .slice(0, 10);
}

export function fromSheetDateTime(serial: number): string {
  const ms = SHEETS_EPOCH + Math.round(serial * 86400) * 1000;
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}
