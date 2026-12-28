// Passes Break Buddy taps and alerts on to ntfy.sh, which doesn't accept posts
// from web pages on other sites. Only our own fixed actions and wording get
// through, so this can't be used to send arbitrary messages.
import {NAMES, ACTIONS, ALERTS, other, validRoom} from '../state.js';

const reply = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const token = v => typeof v === 'string' && /^[A-Za-z0-9]{1,40}$/.test(v);

// Request body -> ntfy message, or null if it isn't something the app sends.
export function build(b, home) {
  if (!b || typeof b !== 'object' || !validRoom(b.room) || !has(NAMES, b.by)) return null;
  if (has(ALERTS, b.alert)) {
    const {text, priority} = ALERTS[b.alert];
    return {topic: `bb-${b.room}-${other(b.by)}`, title: 'Break Buddy', message: text(NAMES[b.by]), priority, click: home};
  }
  if (!ACTIONS.includes(b.a) || !token(b.n)) return null;
  if (b.a === 'reset' && !token(b.trip)) return null;
  const event = {a: b.a, by: b.by, n: b.n, ...(b.a === 'reset' && {trip: b.trip})};
  return {topic: `bb-${b.room}-state`, message: JSON.stringify(event)};
}

export async function POST(request) {
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  let from;
  try { from = new URL(request.headers.get('origin')).host; } catch {}
  if (!host || from !== host) return reply(403, {error: 'Wrong site'});

  let body;
  try { body = JSON.parse((await request.text()).slice(0, 1000)); } catch {}
  const message = build(body, `https://${host}/`);
  if (!message) return reply(400, {error: 'Bad request'});

  const headers = {'Content-Type': 'application/json'};
  if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
  try {
    const r = await fetch('https://ntfy.sh/', {method: 'POST', headers, body: JSON.stringify(message), signal: AbortSignal.timeout(7000)});
    if (!r.ok) {
      console.error('ntfy refused:', r.status, (await r.text()).slice(0, 200));
      return reply(r.status === 429 ? 429 : 502, {error: 'ntfy refused', status: r.status});
    }
    const {id, time, event, message: text} = await r.json();
    return reply(200, {id, time, event, message: text});
  } catch (e) {
    console.error('ntfy unreachable:', e.name);
    return reply(504, {error: 'ntfy unreachable'});
  }
}
