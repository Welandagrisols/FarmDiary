/**
 * Today's date (or any date) as YYYY-MM-DD in the phone's own time zone.
 *
 * `new Date().toISOString().split("T")[0]` gives the UTC date, which in Kenya (UTC+3)
 * is still "yesterday" between midnight and 3 a.m. Use this instead for anything the
 * farmer sees or records as a calendar date.
 */
export function localDateISO(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
