const MINUTE = 60_000;
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysAgo = date => Math.round((startOfDay(new Date()) - startOfDay(new Date(date))) / 86_400_000);

export const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();

/** Stable hue (0-359) so a person always gets the same avatar colour. */
export function hueFor(text) {
  let h = 0;
  for (const c of text || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}

export const timeOf = date => new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function dayLabel(date) {
  const diff = daysAgo(date);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = new Date(date);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Compact timestamp for the conversation list. */
export function shortStamp(date) {
  const diff = daysAgo(date);
  if (diff === 0) return timeOf(date);
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return new Date(date).toLocaleDateString([], { weekday: 'short' });
  return new Date(date).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** Union of two message lists by id, oldest first. */
export function mergeMessages(a, b) {
  const byId = new Map();
  for (const m of [...a, ...b]) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => new Date(x.createdAt) - new Date(y.createdAt));
}

/** Turns messages into a timeline of day separators and messages flagged as first/last of a run. */
export function buildTimeline(messages) {
  const sameRun = (a, b) =>
    a && b && a.sender === b.sender && daysAgo(a.createdAt) === daysAgo(b.createdAt) &&
    Math.abs(new Date(b.createdAt) - new Date(a.createdAt)) < 5 * MINUTE;
  const items = [];
  messages.forEach((msg, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    if (!prev || daysAgo(prev.createdAt) !== daysAgo(msg.createdAt))
      items.push({ type: 'day', key: `day-${msg.id}`, label: dayLabel(msg.createdAt) });
    items.push({ type: 'msg', msg, first: !sameRun(prev, msg), last: !sameRun(msg, next) });
  });
  return items;
}
