import test from 'node:test';
import assert from 'node:assert/strict';
import {replay, merge, parseEvent, parseLink, linkHash, newRoom, validRoom, duration} from '../state.js';

let n = 0;
const ev = (a, by, extra = {}) => ({id: 'e' + ++n, at: 1e12 + n * 1000, a, by, ...extra});

test('go then back', () => {
  const go = ev('go', 'marlon');
  assert.equal(replay([go]).who, 'marlon');
  assert.equal(replay([go]).since, go.at);
  assert.equal(replay([go, ev('back', 'marlon')]).who, null);
});
test('back after a reset does not start a new trip', () => {
  const go = ev('go', 'marlon');
  assert.equal(replay([go, ev('reset', 'jackson', {trip: go.id}), ev('back', 'marlon')]).who, null);
});
test('calling next after they returned does not mark them out', () => {
  const s = replay([ev('go', 'jackson'), ev('back', 'jackson'), ev('next', 'marlon')]);
  assert.deepEqual([s.who, s.next], [null, null]);
});
test('two taps at once: the first to reach the server wins', () => {
  assert.equal(replay([ev('go', 'jackson'), ev('go', 'marlon')]).who, 'jackson');
});
test('a late reset cannot end a newer trip', () => {
  const a = ev('go', 'marlon');
  assert.equal(replay([a, ev('back', 'marlon'), ev('go', 'marlon'), ev('reset', 'jackson', {trip: a.id})]).who, 'marlon');
});
test('next survives the return, is used up by going, and can be cancelled', () => {
  const l = [ev('go', 'jackson'), ev('next', 'marlon'), ev('back', 'jackson')];
  assert.equal(replay(l).next, 'marlon');
  assert.equal(replay([...l, ev('go', 'marlon')]).next, null);
  assert.equal(replay([...l, ev('unnext', 'marlon')]).next, null);
  assert.equal(replay([...l, ev('unnext', 'jackson')]).next, 'marlon');
});
test('merge keeps server order, new extras, and drops forgotten events', () => {
  const [a, b, c] = [ev('go', 'marlon'), ev('back', 'marlon'), ev('go', 'jackson')];
  assert.deepEqual(merge([b, a, c], [a, b], c.at), [a, b, c]);
  assert.deepEqual(merge([a], [b, c], c.at), [b, c]);
  assert.deepEqual(merge([a], [], a.at + 13 * 3600e3), []);
});
test('junk messages are ignored', () => {
  for (const message of ['hi', 'null', '{"a":"go","by":"toString"}', '{"a":"x","by":"marlon"}'])
    assert.equal(parseEvent({event: 'message', id: 'x', time: 1, message}), null);
});
test('links round-trip', () => {
  const room = newRoom();
  assert.ok(validRoom(room));
  assert.notEqual(room, newRoom());
  assert.deepEqual(parseLink('https://x.y/z/' + linkHash(room, 'jackson') + ' '), {room, me: 'jackson'});
  assert.equal(parseLink('https://x.y/#me=marlon'), null);
  assert.equal(parseLink('nope'), null);
});
test('duration', () => {
  assert.deepEqual([duration(-5), duration(65000), duration(3720000)], ['0:00', '1:05', '1h 02m']);
});
