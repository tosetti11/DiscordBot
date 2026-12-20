/**
 * Private notes kept beside a bet and never shown on a card: which sportsbook a scanned slip came from,
 * and how many golfers tied in a 3-ball leg. Kept in data/slip-notes.json on the server.
 */
const fs = require('fs');
const path = require('path');
const FILE = process.env.SLIP_NOTES_FILE || path.join(__dirname, '..', '..', 'data', 'slip-notes.json');

const BOOKS = [
  [/draft\s*kings|\bdk\b/i, 'DraftKings'], [/fan\s*duel|\bfd\b/i, 'FanDuel'], [/fanatics/i, 'Fanatics'], [/bet\s*mgm|\bmgm\b/i, 'BetMGM'],
  [/caesars/i, 'Caesars'], [/espn\s*bet|the\s*score/i, 'ESPN Bet'], [/bet\s*365/i, 'bet365'], [/hard\s*rock/i, 'Hard Rock'],
  [/bet\s*rivers/i, 'BetRivers'], [/kalshi/i, 'Kalshi'], [/robinhood/i, 'Robinhood'],
];
function bookName(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  return BOOKS.find(([re]) => re.test(t))?.[1] || null;
}

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') console.error('[SlipNotes] read failed:', e.message);
    return {};
  }
}
function change(fn) {
  try {
    const notes = load();
    fn(notes);
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(notes));
    fs.renameSync(`${FILE}.tmp`, FILE);
    return true;
  } catch (e) { console.error('[SlipNotes] save failed:', e.message); return false; }
}

const getBook = (betId) => load().books?.[betId] || null;
const setBook = (betId, text) => { const book = bookName(text); if (book) change(n => { (n.books ||= {})[betId] = book; }); return book; };
/** Legs that tied for the lead: { legId: players tied } */
const getTies = () => load().ties || {};
const setTie = (legId, tied) => change(n => { (n.ties ||= {})[legId] = tied; });
/** True the first time only, so the owner is told once */
const firstTime = (key) => { if (load().told?.[key]) return false; change(n => { (n.told ||= {})[key] = Date.now(); }); return true; };

module.exports = { bookName, getBook, setBook, getTies, setTie, firstTime };
