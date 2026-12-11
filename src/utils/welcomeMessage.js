// What a new member sees: the post in the welcome channel and the DM.
const INVITE_URL = 'https://discord.gg/juzbMpg33k'; // never expires
const SITE_URL = 'https://thegamblingkingapp.com';
const BET_SLIP_URL = `${SITE_URL}/#slip`;

const CHANNELS = {
  disclaimer: '<#1478666009639518239>',
  placeBet: '<#1476401305038622721>',
  kingsSlips: '<#1477318450618695692>',
  communitySlips: '<#1477318238273802480>',
  robotSlips: '<#1485903920906895370>',
  talk: '<#1494664726532325507>',
};

const WELCOME_FIELDS = [
  { name: '🎟️ Start here', value: `Read ${CHANNELS.disclaimer}, then place your first bet in ${CHANNELS.placeBet}.` },
  { name: '👀 Follow the action', value: `${CHANNELS.kingsSlips} ${CHANNELS.communitySlips} ${CHANNELS.robotSlips}\nTail or fade any slip you like.` },
  { name: '👑 The Royal Court', value: 'Your bets earn Crown Points and a rank. Ranks reset monthly. Type `/rank` to see yours.' },
  { name: '💬 Talk it out', value: `Wins, bad beats and trash talk go in ${CHANNELS.talk}.` },
  { name: '📣 Bring a friend', value: INVITE_URL },
  { name: '⚠️ Bet responsibly', value: 'Only bet what you can afford to lose. Help is free, 24/7: **1-800-MY-RESET**.' },
];

const welcomeEmbed = (member) => ({
  color: 0xf5c518,
  title: `👑 Welcome to The Gambling King, ${member.displayName}!`,
  description: '**#JMM — Just Make Money** 💰\nTrack your bets, tail the sharps and climb the court.',
  thumbnail: { url: member.user.displayAvatarURL({ size: 128 }) },
  fields: WELCOME_FIELDS,
  footer: { text: 'The Gambling King • #JMM' },
  timestamp: new Date().toISOString(),
});

module.exports = { INVITE_URL, BET_SLIP_URL, WELCOME_FIELDS, welcomeEmbed };
