import test from 'node:test';
import assert from 'node:assert/strict';
import {POST, build} from '../api/publish.js';

const room = 'abcdefghij0123456789abcd', home = 'https://bb.test/';
const req = (body, origin = 'https://bb.test') => new Request('https://bb.test/api/publish', {
  method: 'POST', body: JSON.stringify(body), headers: {host: 'bb.test', ...(origin && {origin})}
});

test('alerts go to the other person with fixed wording', () => {
  const m = build({room, by: 'marlon', alert: 'turn', message: 'spam', topic: 'x'}, home);
  assert.deepEqual([m.topic, m.message, m.priority], [`bb-${room}-jackson`, 'Marlon is back. Your turn!', 5]);
});
test('events keep only known fields', () => {
  assert.deepEqual(JSON.parse(build({room, by: 'marlon', a: 'go', n: 'a1', trip: 'x', junk: 1}, home).message), {a: 'go', by: 'marlon', n: 'a1'});
});
test('anything else is refused', () => {
  for (const b of [null, 'x', {}, {room: 'short', by: 'marlon', a: 'go', n: 'a'}, {room, by: 'toString', a: 'go', n: 'a'},
    {room, by: 'marlon', a: 'hack', n: 'a'}, {room, by: 'marlon', a: 'go', n: 'not ok!'}, {room, by: 'marlon', alert: 'constructor'},
    {room, by: 'marlon', a: 'reset', n: 'a'}]) assert.equal(build(b, home), null);
});
test('checks the site, forwards to ntfy, and reports failures', async t => {
  let sent = 0, status = 200;
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => { sent++; return Response.json({id: 'i', time: 1, event: 'message', message: 'm'}, {status}); });
  const good = {room, by: 'marlon', a: 'go', n: 'a1'};
  assert.equal((await POST(req(good, 'https://evil.test'))).status, 403);
  assert.equal((await POST(req(good, null))).status, 403);
  assert.equal((await POST(req({}))).status, 400);
  assert.equal(sent, 0);
  assert.equal((await (await POST(req(good))).json()).id, 'i');
  status = 429; assert.equal((await POST(req(good))).status, 429);
  status = 403; assert.equal((await POST(req(good))).status, 502);
});
