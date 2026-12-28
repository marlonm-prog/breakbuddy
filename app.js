import {NAMES, KEEP_MS, other, parseEvent, replay, merge, validRoom, newRoom, parseLink, linkHash, duration} from './state.js';

const NT = 'https://ntfy.sh/';
const STUCK_MS = 15 * 60 * 1000;
const QUIET_MS = 110 * 1000; // ntfy sends a keepalive about every 45s
const $ = id => document.getElementById(id);
const each = (sel, fn) => document.querySelectorAll(sel).forEach(fn);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const android = /Android/.test(navigator.userAgent);

// iPhones must save the full private link when adding to the Home Screen (the
// saved app doesn't share storage with Safari). A manifest would replace that
// link with start_url, so only other devices get one.
if (!ios) {
  const l = document.createElement('link');
  l.rel = 'manifest'; l.href = 'manifest.webmanifest';
  document.head.append(l);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// --- which room, and who am I ---
function load() {
  const room = store.get('bb-room'), me = store.get('rr-me');
  const saved = {room: validRoom(room) ? room : null, me: NAMES[me] ? me : null};
  const link = parseLink(location.hash);
  if (!link || (saved.room && store.get('bb-old-rooms')?.split(',').includes(link.room))) return saved;
  // Reopening the link for a room we're in keeps whoever this phone was switched to.
  if (link.room === saved.room && saved.me) return saved;
  return link;
}
function save(room, me) {
  store.set('bb-room', room); store.set('rr-me', me);
  history.replaceState(null, '', linkHash(room, me));
}

const who = load();
if (who.room && who.me) { save(who.room, who.me); start(who.room, who.me); } else setup(who.room);
addEventListener('hashchange', () => location.reload());

function setup(room) {
  const step = id => ['stepStart', 'stepLink', 'stepWho'].forEach(s => { $(s).hidden = s !== id; });
  const join = (r, me) => { save(r, me); $('setup').hidden = true; start(r, me); };
  $('setup').hidden = false;
  step(room ? 'stepWho' : 'stepStart');
  let created = false;
  $('startNew').onclick = () => { created = true; step('stepWho'); document.querySelector('[data-me]').focus(); };
  $('haveLink').onclick = () => { step('stepLink'); $('linkInput').focus(); };
  each('[data-restart]', b => { b.onclick = () => { room = null; created = false; step('stepStart'); $('startNew').focus(); }; });
  $('stepLink').onsubmit = e => {
    e.preventDefault();
    const l = parseLink($('linkInput').value);
    if (!l) { $('linkErr').textContent = 'That isn\'t a Break Buddy link. Copy the whole link and paste it again.'; return; }
    if (l.me) join(l.room, l.me); else { room = l.room; step('stepWho'); }
  };
  each('[data-me]', b => { b.onclick = () => {
    if (created) { room = newRoom(); store.set('bb-invite', '1'); }
    join(room, b.dataset.me);
  }; });
}

function start(room, me) {
  const them = other(me), ME = NAMES[me], THEM = NAMES[them];
  const stateTopic = `bb-${room}-state`;
  const alertTopic = n => `bb-${room}-${n}`;
  const HOME = location.origin + location.pathname;

  let events = [];
  let state = replay([]);
  let ready = false, busy = false, failedAlert = null;
  let es = null, lastHeard = 0, tries = 0, timer = 0;
  let skew = 0; // server clock minus this phone's clock
  const now = () => Date.now() + skew;

  $('top').hidden = $('app').hidden = $('more').hidden = false;
  $('meName').textContent = ME;
  each('.them', e => { e.textContent = THEM; });
  $('myTopic').textContent = alertTopic(me);
  $('reset').textContent = `${THEM} forgot to tap back? Mark as free`;
  if (android) { $('openNtfy').hidden = false; $('openNtfy').href = 'ntfy://ntfy.sh/' + alertTopic(me); }

  // --- ntfy ---
  const signal = () => AbortSignal.timeout?.(10000);
  async function post(body) {
    const r = await fetch(NT, {method: 'POST', body: JSON.stringify(body), signal: signal()});
    if (!r.ok) throw new Error('ntfy ' + r.status);
    return r.json();
  }
  function update(list) {
    events = list;
    state = replay(events);
    if (events.some(e => e.by === them)) store.del('bb-invite'); // they've joined
    render();
  }
  function add(m) {
    const e = parseEvent(m);
    if (e && !events.some(k => k.id === e.id)) update([...events, e]);
  }
  async function refresh() {
    const r = await fetch(`${NT}${stateTopic}/json?poll=1&since=all`, {signal: signal(), cache: 'no-store'});
    if (!r.ok) throw new Error('ntfy ' + r.status);
    const polled = [];
    for (const line of (await r.text()).split('\n')) {
      try { const e = parseEvent(JSON.parse(line)); if (e) polled.push(e); } catch {}
    }
    ready = true;
    update(merge(events, polled, now()));
  }
  // Publish an event. If the reply gets lost, check whether it arrived anyway.
  async function send(a, extra) {
    const n = newRoom().slice(0, 10);
    let failed;
    try { add(await post({topic: stateTopic, message: JSON.stringify({a, by: me, n, ...extra})})); }
    catch (e) { failed = e; }
    try { await refresh(); } catch (e) { if (failed) throw failed; }
    if (failed && !events.some(e => e.n === n)) throw failed;
  }
  // The status is already saved by now, so a failed alert gets its own message
  // and retry button and never looks like a failed tap.
  async function alertThem(message, priority = 4) {
    const body = {topic: alertTopic(them), title: 'Break Buddy', message, priority, click: HOME};
    failedAlert = null;
    try { await post(body); }
    catch { failedAlert = body; note(`Your status is saved, but ${THEM} didn't get an alert.`, true); }
  }

  // --- live connection ---
  function connect() {
    clearTimeout(timer);
    es?.close();
    lastHeard = Date.now();
    const src = es = new EventSource(`${NT}${stateTopic}/sse`);
    const heard = e => {
      lastHeard = Date.now();
      try { const t = JSON.parse(e.data).time * 1000; if (t && Math.abs(t - Date.now()) > 2000) skew = t - Date.now(); else if (t) skew = 0; } catch {}
    };
    src.onopen = () => {
      lastHeard = Date.now();
      // Catch up on anything sent while we were away before claiming to be live.
      refresh().then(() => { if (src !== es) return; tries = 0; setConn(true); }).catch(retryLater);
    };
    src.onerror = retryLater;
    src.addEventListener('open', e => { if (e.data) heard(e); });
    src.addEventListener('keepalive', heard);
    src.onmessage = e => { lastHeard = Date.now(); try { add(JSON.parse(e.data)); } catch {} };
    function retryLater() {
      if (src !== es) return;
      src.close();
      setConn(false);
      clearTimeout(timer);
      timer = setTimeout(connect, Math.min(30000, 2000 * 2 ** tries++));
    }
  }
  function setConn(on) {
    $('dot').className = on ? 'on' : 'off';
    $('connTxt').textContent = on ? 'Live' : 'Reconnecting…';
    if (!ready) $('sub').textContent = on ? 'Checking the restroom' : 'No connection yet. Still trying';
  }

  // --- screen ---
  function render() {
    const s = state, theirs = s.who === them, myTurn = ready && !s.who && s.next === me;
    let big = '…', sub = $('sub').textContent;
    if (ready) {
      if (!s.who) { big = 'Free'; sub = s.next === them ? `${THEM} called next` : myTurn ? 'Your turn. Tap when you go' : 'Tap when you go'; }
      else if (theirs) { big = `${THEM}'s out`; sub = s.next === me ? 'You\'re next' : 'Hold tight'; }
      else { big = 'You\'re out'; sub = s.next === them ? `${THEM}'s next. Tap when you're back` : 'Tap when you\'re back'; }
      const say = `${big}. ${sub}`;
      if ($('say').textContent !== say) $('say').textContent = say;
      document.title = `${big} · Break Buddy`;
    }
    $('big').textContent = big;
    $('sub').textContent = sub;
    const L = $('light');
    L.classList.toggle('loading', !ready);
    L.classList.toggle('busy', !!s.who);
    L.classList.toggle('wait', !ready || busy);
    L.classList.toggle('turn', myTurn);
    L.setAttribute('aria-disabled', !ready || busy || theirs);
    const N = $('next');
    N.hidden = !(ready && (theirs || myTurn));
    N.classList.toggle('on', theirs && s.next === me);
    N.textContent = myTurn ? 'Skip my turn' : s.next === me ? 'You\'re next · tap to cancel' : 'I\'m next';
    $('retry').hidden = !failedAlert;
    $('retry').textContent = `Alert ${THEM} again`;
    $('invite').hidden = !store.get('bb-invite');
    tick();
  }
  function tick() {
    const out = state.who ? now() - state.since : 0;
    if (state.who && out > KEEP_MS) return update([]);
    $('timer').hidden = !state.who;
    if (state.who) $('timer').textContent = duration(out);
    $('reset').hidden = !(ready && state.who === them && out > STUCK_MS);
  }
  function note(msg, err) { $('note').textContent = msg || ''; $('note').className = err ? 'err' : ''; }

  async function act(fn) {
    if (busy || !ready) return;
    busy = true; note(''); render();
    try { await fn(); }
    catch { note('That didn\'t go through. Check your signal and try again.', true); }
    finally { busy = false; render(); }
  }

  // What a tap means is fixed by what the screen showed, not by what we learn after.
  $('light').onclick = () => {
    if ($('light').getAttribute('aria-disabled') === 'true') return;
    const going = state.who !== me;
    navigator.vibrate?.(15);
    act(going ? go : back);
  };
  async function go() {
    await refresh();
    if (state.who !== me) {
      if (!state.who) await send('go');
      if (state.who !== me) { note(`${THEM} got there first.`); return; }
    }
    await alertThem(`${ME} is in the restroom`);
  }
  async function back() {
    await refresh();
    if (state.who !== me) { note('You were already marked as back.'); return; }
    await send('back');
    const turn = state.next === them;
    await alertThem(turn ? `${ME} is back. Your turn!` : `${ME} is back`, turn ? 5 : 4);
  }
  $('next').onclick = () => {
    const cancel = state.next === me;
    act(async () => {
      if (cancel) { await send('unnext'); return; }
      await refresh();
      if (state.who === them) await send('next');
      if (state.next !== me) { note(`${THEM} just got back. It's free.`); return; }
      await alertThem(`${ME} is next. Tap when you're back`, 3);
    });
  };
  $('reset').onclick = () => {
    const trip = state.trip;
    act(async () => {
      await send('reset', {trip});
      if (state.trip) return; // a newer trip has started
      await alertThem(`${ME} marked the restroom as free because you hadn't tapped back`, 3);
    });
  };
  $('retry').onclick = () => act(async () => {
    const b = failedAlert;
    await alertThem(b.message, b.priority);
    if (!failedAlert) note(`${THEM} has been alerted.`);
  });

  // --- link and settings ---
  async function copy(text, btn) {
    const label = btn.innerHTML;
    if (btn.dataset.busy) return;
    btn.dataset.busy = '1';
    let ok = true;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
    catch { ok = false; btn.textContent = 'Couldn\'t copy'; }
    setTimeout(() => { btn.innerHTML = label; delete btn.dataset.busy; }, 1600);
    return ok;
  }
  $('copy').onclick = () => copy(alertTopic(me), $('copy'));
  each('[data-share]', b => { b.onclick = async () => {
    const url = HOME + linkHash(room, them);
    if (navigator.share) {
      try { await navigator.share({title: 'Break Buddy', text: `${THEM}, open this on your phone to join me on Break Buddy.`, url}); }
      catch (e) { if (e.name === 'AbortError') return; await copy(url, b); }
    } else if (await copy(url, b)) note(`Link copied. Send it to ${THEM}.`);
  }; });
  $('swap').onclick = () => { save(room, them); location.reload(); };
  $('fresh').onclick = () => {
    if (!confirm(`Start a new private room? Your current link and alerts will stop working, and ${THEM} will need the new link.`)) return;
    store.set('bb-old-rooms', [store.get('bb-old-rooms'), room].filter(Boolean).join(','));
    store.set('bb-invite', '1');
    save(newRoom(), me); location.reload();
  };

  const wake = () => { if (document.visibilityState === 'visible') { tries = 0; connect(); } };
  document.addEventListener('visibilitychange', wake);
  addEventListener('online', wake);
  addEventListener('offline', () => setConn(false));
  setInterval(() => {
    tick();
    if (es.readyState === 1 && Date.now() - lastHeard > QUIET_MS) connect();
  }, 1000);
  render();
  connect();
}
