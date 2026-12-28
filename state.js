// Break Buddy status logic. No DOM or network here, so it can be tested alone.
//
// Phones never publish "the status is X". They publish what happened
// ("marlon went"), and every phone replays the same events in the order the
// server received them. An event that no longer makes sense is ignored, so a
// stale screen, a wrong clock or two taps at once can't corrupt the status.

export const NAMES = {marlon: 'Marlon', jackson: 'Jackson'};
export const other = who => (who === 'marlon' ? 'jackson' : 'marlon');
export const KEEP_MS = 12 * 3600 * 1000; // ntfy.sh forgets messages after 12 hours

export const ACTIONS = ['go', 'back', 'next', 'unnext', 'reset'];

// Alerts sent to the other person's phone
export const ALERTS = {
  out: {text: me => `${me} is in the restroom`, priority: 4},
  back: {text: me => `${me} is back`, priority: 4},
  turn: {text: me => `${me} is back. Your turn!`, priority: 5},
  next: {text: me => `${me} is next. Tap when you're back`, priority: 3},
  reset: {text: me => `${me} marked the restroom as free because you hadn't tapped back`, priority: 3}
};

// ntfy message -> event, or null if it isn't one of ours
export function parseEvent(m) {
  if (!m || m.event !== 'message' || !m.id) return null;
  let b;
  try { b = JSON.parse(m.message); } catch { return null; }
  if (!b || !Object.hasOwn(NAMES, b.by) || !ACTIONS.includes(b.a)) return null;
  return {id: m.id, at: Number(m.time) * 1000 || 0, a: b.a, by: b.by, n: b.n, trip: b.trip};
}

// who: who's out. trip: id of the event that started it. next: who called next.
export function replay(events) {
  let s = {who: null, since: 0, trip: null, next: null};
  for (const e of events) {
    if (e.a === 'go' && !s.who) {
      s = {who: e.by, since: e.at, trip: e.id, next: s.next === e.by ? null : s.next};
    } else if (e.a === 'back' && s.who === e.by) {
      s = {who: null, since: 0, trip: null, next: s.next};
    } else if (e.a === 'next' && s.who === other(e.by)) {
      s = {...s, next: e.by};
    } else if (e.a === 'unnext' && s.next === e.by) {
      s = {...s, next: null};
    } else if (e.a === 'reset' && s.who && s.trip === e.trip) {
      s = {who: null, since: 0, trip: null, next: null};
    }
  }
  return s;
}

// Combine a fresh server history with events we already know about. The server's
// order wins; anything newer that its history doesn't show yet goes on the end.
export function merge(known, polled, now) {
  const ids = new Set(polled.map(e => e.id));
  const lastAt = polled.length ? polled[polled.length - 1].at : 0;
  const extra = known.filter(e => !ids.has(e.id) && e.at >= lastAt && now - e.at < KEEP_MS);
  return [...polled, ...extra];
}

// --- private room links: https://site/#room=<secret>&me=jackson ---
export const validRoom = r => typeof r === 'string' && /^[a-z0-9]{20,40}$/.test(r);

export function newRoom() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, b => (b % 32).toString(32)).join(''); // 120 random bits
}

export function parseLink(text) {
  const i = String(text).indexOf('#');
  const p = new URLSearchParams(i < 0 ? '' : String(text).slice(i + 1).trim());
  const room = p.get('room'), me = p.get('me');
  return validRoom(room) ? {room, me: Object.hasOwn(NAMES, me || '') ? me : null} : null;
}

export const linkHash = (room, me) => `#room=${room}&me=${me}`;

export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60);
  return m >= 60
    ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
    : `${m}:${String(s % 60).padStart(2, '0')}`;
}
