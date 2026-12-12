// Games and fights added by hand, for sports with no free data feed (boxing, darts, table tennis,
// Saudi / Japan / Korea basketball, KBO, NPB, esports, ...). Stored in a small JSON file on the server.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(__dirname, '..', '..', 'data', 'manual-events.json');
const SHOW_AFTER_START_MS = 6 * 60 * 60_000;      // keep listed while it is probably still on
const KEEP_AFTER_START_MS = 3 * 24 * 60 * 60_000; // then forget it
const MAX_ACTIVE_PER_USER = 15;
const MAX_AHEAD_MS = 90 * 24 * 60 * 60_000;

let events = null;

function load() {
  if (events) return events;
  try { events = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { events = []; }
  if (!Array.isArray(events)) events = [];
  return events;
}

function save() {
  const cutoff = Date.now() - KEEP_AFTER_START_MS;
  events = load().filter(e => new Date(e.start).getTime() > cutoff);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(events, null, 2));
  fs.renameSync(tmp, FILE);
}

const clean = (s) => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

/** Events for a sport that haven't wrapped up yet, soonest first. */
function listFor(sport) {
  const floor = Date.now() - SHOW_AFTER_START_MS;
  return load()
    .filter(e => e.sport === sport && new Date(e.start).getTime() > floor)
    .sort((a, b) => new Date(a.start) - new Date(b.start));
}

function add({ sport, a, b, start, by }) {
  a = clean(a); b = clean(b);
  if (!a || !b) throw new Error('Enter both sides');
  if (a.toLowerCase() === b.toLowerCase()) throw new Error('The two sides must be different');
  const t = new Date(start).getTime();
  if (!Number.isFinite(t)) throw new Error('Pick a date and time');
  if (t < Date.now() - 24 * 60 * 60_000) throw new Error('That start time is in the past');
  if (t > Date.now() + MAX_AHEAD_MS) throw new Error('That is too far ahead');
  const all = load();
  const iso = new Date(t).toISOString();
  const dupe = all.find(e => e.sport === sport && e.start === iso && [e.a, e.b].map(x => x.toLowerCase()).sort().join('|') === [a, b].map(x => x.toLowerCase()).sort().join('|'));
  if (dupe) return dupe;
  const mine = all.filter(e => e.by === by && new Date(e.start).getTime() > Date.now() - SHOW_AFTER_START_MS).length;
  if (mine >= MAX_ACTIVE_PER_USER) throw new Error('You have too many upcoming games listed already');
  const ev = { id: crypto.randomBytes(5).toString('hex'), sport, a, b, start: iso, by, createdAt: new Date().toISOString() };
  all.push(ev);
  save();
  return ev;
}

/** Only whoever added it (or an owner) can take it down. */
function remove(id, userId, isOwner = false) {
  const all = load();
  const ev = all.find(e => e.id === id);
  if (!ev) return false;
  if (ev.by !== userId && !isOwner) throw new Error('Only the person who added this can remove it');
  events = all.filter(e => e.id !== id);
  save();
  return true;
}

/** Shape the picker already understands. */
function asGame(e, userId) {
  const side = (name) => ({ name, short: name, abbr: '', logo: null, record: null });
  return {
    id: `m:${e.id}`, sport: e.sport, manual: true, mine: !!userId && e.by === userId,
    away: side(e.a), home: side(e.b), start: e.start, state: 'pre', detail: '',
    dateEt: new Date(e.start).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, ''),
    spread: null, total: null,
  };
}

module.exports = { listFor, add, remove, asGame };
