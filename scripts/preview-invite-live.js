// Renders the invite splash with the King's live stats to previews/ (does NOT touch Discord).
require('dotenv').config();
const fs = require('fs');
const { gatherData } = require('../src/services/inviteSplashService');
const { render } = require('../src/utils/inviteSplash');
(async () => {
  const d = await gatherData();
  console.log(JSON.stringify({ ...d, curve: d.curve && d.curve.length }));
  fs.mkdirSync('previews', { recursive: true });
  fs.writeFileSync('previews/invite-live.png', render(d, false));
  fs.writeFileSync('previews/invite-live-sim.png', render(d, true));
})();
