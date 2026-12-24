export function formatMs(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Long durations as h:mm:ss (1:31:40); under an hour as m:ss. */
export function formatLong(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 3600) return formatMs(ms);
  const h = Math.floor(s / 3600);
  return `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const DEFAULT_NAME_TEMPLATE = '{name} · {date}';

/** Fills a playlist name template: {date} becomes the given date, {name} the party name. */
export function applyNameTemplate(template: string | undefined, partyName: string, date = new Date()): string {
  const tpl = template?.trim() ? template : DEFAULT_NAME_TEMPLATE;
  const d = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return tpl
    .replace(/\{date\}/gi, d)
    .replace(/\{isodate\}/gi, iso)
    .replace(/\{name\}/gi, partyName)
    .trim();
}
