/**
 * Express web server for the bet slip form
 * - Discord OAuth2 login
 * - Spotify-style bet slip form
 * - API to save bets + post to Discord channel
 */
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const path = require('path');
const crypto = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { supabase } = require('../config/supabase');
const db = require('../database/queries');
const tailedBetsDb = require('../database/tailedBets');
const scoreboardDb = require('../database/scoreboards');
const { americanToDecimal, decimalToAmerican, formatOdds } = require('../utils/odds');
const { SPORT_NAMES, WAGER_TYPES, STATUS_EMOJI } = require('../config/constants');
const { buildBetEmbed } = require('../utils/embeds');
const { generateBetCardImage } = require('../utils/betCardImage');
const { generateScoreboardImage } = require('../utils/scoreboardImage');
const espn = require('../services/espn');
const { PREDICTION_PROMPT, applyPredictionTicket } = require('../services/predictionTicket');
const nbaProps = require('../services/nbaProps');
const nbaGamePicks = require('../services/nbaGamePicks');
const propPicksDb = require('../database/propPicks');
const gamePicksDb = require('../database/gamePicksDb');
const remindersDb = require('../database/reminders');
const { notifyFollowers } = require('../utils/notifications');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Exiting.');
  process.exit(1);
}
const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const DISCORD_REDIRECT_URI = `${BASE_URL}/auth/callback`;

let discordClient = null; // Will be set from index.js

const { canWhale, WHALE_DENIED } = require('../utils/whaleAccess');
const suggest = require('../services/suggest');
const manualEvents = require('../services/manualEvents');
const { WELCOME_FIELDS } = require('../utils/welcomeMessage');
const ADMIN_ROLES = ['admin', 'the king'];
const SITE_OWNER_ID = '1338301556973633577'; // Only this Discord user can view analytics

// Open bets mirror channels
const KING_DISCORD_ID = '1246525685749649441';
const slipChannels = require('../config/slipChannels');
// A bet's chat post never goes into an open-slips board (those hold open cards only)
const DEFAULT_CHAT_CHANNEL = '1465192261628330283';

// Helper: build message content with optional share link
function buildContentWithLink(baseContent, shareLink) {
  if (!shareLink) return baseContent;
  return `${baseContent}\n\n🔗 **Copy this bet:** <${shareLink}>`;
}

function setDiscordClient(client) {
  discordClient = client;
}

/**
 * Get a guild member, using cache first to avoid API calls
 */
async function fetchMember(guild, discordId) {
  return guild.members.cache.get(discordId) || await guild.members.fetch(discordId);
}

/**
 * Get a member's role names (lowercase) in a guild
 */
async function getMemberRoles(guildId, discordId) {
  try {
    const guild = discordClient?.guilds.cache.get(guildId);
    if (!guild) return [];
    const member = await fetchMember(guild, discordId);
    return member.roles.cache.map(r => r.name.toLowerCase());
  } catch (e) {
    return [];
  }
}

/**
 * Check if a member has admin-level perms (Admin role, The King role, or server Administrator)
 */
async function isAdminInGuild(guildId, discordId) {
  try {
    const guild = discordClient?.guilds.cache.get(guildId);
    if (!guild) return false;
    const member = await fetchMember(guild, discordId);
    if (member.permissions.has('Administrator')) return true;
    const roleNames = member.roles.cache.map(r => r.name.toLowerCase());
    return ADMIN_ROLES.some(r => roleNames.includes(r));
  } catch (e) {
    return false;
  }
}

function createWebServer() {
  const app = express();

  // In-memory active users (heartbeat-based, no DB)
  const activeUsers = new Map();
  const HEARTBEAT_TIMEOUT = 60000; // 60s — offline if no ping

  // Global JSON parser – skip the share endpoint so its own larger parser handles it
  const globalJsonParser = express.json({ limit: '100kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/share-to-discord' || req.path === '/api/ocr-slip' || req.path === '/api/golf/analyze' || req.path === '/api/content-image') return next();
    globalJsonParser(req, res, next);
  });

  // Larger limit specifically for image share endpoint
  const imageJsonParser = express.json({ limit: '10mb' });
  app.use(cookieParser());

  // Trust nginx reverse proxy (needed for rate limiting behind proxy)
  app.set('trust proxy', 1);

  // ─── Security Headers (helmet) ───
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "https://cdn.discordapp.com", "https://media.giphy.com", "https://media0.giphy.com", "https://media1.giphy.com", "https://media2.giphy.com", "https://media3.giphy.com", "https://media4.giphy.com", "https://a.espncdn.com", "data:"],
        connectSrc: ["'self'", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
        frameSrc: ["'self'", "https://e.widgetbot.io", "https://widgetbot.io", "https://discord.com"],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
  }));

  // ─── Rate Limiting ───
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 300, // 300 requests per minute per IP (background polling adds up fast)
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later' },
  });
  const postLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10, // 10 writes per minute per IP
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please slow down' },
  });
  const authLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 minutes
    max: 10, // 10 login attempts per 5 min
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts, please try again later' },
  });
  app.use('/api/', apiLimiter);
  app.use('/auth/', authLimiter);

  // Serve service-worker.js with no-cache so browser always checks for updates
  app.get('/service-worker.js', (req, res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.set('Service-Worker-Allowed', '/');
    res.sendFile(path.join(__dirname, 'public', 'service-worker.js'));
  });

  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
      // Never let the browser serve stale JS/CSS/HTML
      if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.html')) {
        res.set('Cache-Control', 'no-cache, must-revalidate');
      }
    }
  }));

  // ─── Auth Middleware ───
  function authMiddleware(req, res, next) {
    const token = req.cookies.fk_token;
    if (!token) return res.status(401).json({ error: 'Not authenticated' });

    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      req.user = decoded;
      next();
    } catch (e) {
      console.error('[Auth] JWT verify failed:', e.message, '| path:', req.path);
      res.clearCookie('fk_token', { path: '/', sameSite: 'lax', secure: true });
      return res.status(401).json({ error: 'Session expired' });
    }
  }

  // Owner-only middleware (must follow authMiddleware)
  function ownerMiddleware(req, res, next) {
    if (req.user.discordId !== SITE_OWNER_ID) {
      return res.status(403).json({ error: 'Access denied' });
    }
    next();
  }

  // ─── OAuth2 Routes ───

  // Redirect to Discord OAuth2
  app.get('/auth/login', (req, res) => {
    const state = crypto.randomBytes(16).toString('hex');
    res.cookie('oauth_state', state, { httpOnly: true, maxAge: 300000, sameSite: 'lax', secure: BASE_URL.startsWith('https') });
    // Save redirect destination so callback can return user to the right page
    if (req.query.redirect) {
      res.cookie('oauth_redirect', req.query.redirect, { httpOnly: true, maxAge: 300000, sameSite: 'lax', secure: BASE_URL.startsWith('https') });
    }
    const params = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      redirect_uri: DISCORD_REDIRECT_URI,
      response_type: 'code',
      scope: 'identify guilds',
      state,
    });
    res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
  });

  // OAuth2 callback
  app.get('/auth/callback', async (req, res) => {
    const { code, state } = req.query;
    if (!code) return res.redirect('/?error=no_code');

    // Verify OAuth state to prevent CSRF
    const savedState = req.cookies.oauth_state;
    res.clearCookie('oauth_state', { path: '/', sameSite: 'lax', secure: true });
    if (!state || !savedState || state !== savedState) {
      console.error('[Auth] OAuth state mismatch. savedState:', !!savedState, 'state:', !!state);
      return res.redirect('/?error=invalid_state');
    }

    try {
      // Exchange code for token
      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: DISCORD_CLIENT_ID,
          client_secret: DISCORD_CLIENT_SECRET,
          grant_type: 'authorization_code',
          code,
          redirect_uri: DISCORD_REDIRECT_URI,
        }),
      });

      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) return res.redirect('/?error=token_failed');

      // Get user info
      const userRes = await fetch('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userData = await userRes.json();

      // Get user's guilds to find ones the bot is also in
      const guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userGuilds = await guildsRes.json();

      // Filter to guilds the bot is in
      const botGuildIds = discordClient ? [...discordClient.guilds.cache.keys()] : [];
      const sharedGuilds = (userGuilds || []).filter(g => botGuildIds.includes(g.id));

      // Create JWT
      const avatar = userData.avatar
        ? `https://cdn.discordapp.com/avatars/${userData.id}/${userData.avatar}.png`
        : `https://cdn.discordapp.com/embed/avatars/${(BigInt(userData.id) >> 22n) % 6n}.png`;

      const jwtPayload = {
        discordId: userData.id,
        username: userData.username,
        displayName: userData.global_name || userData.username,
        avatar,
        guilds: sharedGuilds.map(g => ({ id: g.id, name: g.name, icon: g.icon })),
      };

      const token = jwt.sign(jwtPayload, JWT_SECRET, { expiresIn: '7d' });

      res.cookie('fk_token', token, {
        httpOnly: true,
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production' || BASE_URL.startsWith('https'),
      });

      // Log login event for analytics
      try {
        await supabase.from('web_analytics').insert({
          discord_id: userData.id,
          discord_username: userData.username,
          display_name: userData.global_name || userData.username,
          avatar,
          event_type: 'login',
          user_agent: req.headers['user-agent'] || null,
          ip_address: req.ip || null,
        });
      } catch (analyticsErr) {
        console.error('[Analytics] Failed to log login:', analyticsErr);
      }

      // Redirect to saved destination or default to /
      const redirectTo = req.cookies.oauth_redirect || '/';
      res.clearCookie('oauth_redirect', { path: '/', sameSite: 'lax', secure: true });
      console.log('[Auth] Login success for', userData.username, '| redirectTo:', redirectTo);
      res.redirect(redirectTo);
    } catch (err) {
      console.error('[OAuth2] Error:', err);
      res.redirect('/?error=auth_failed');
    }
  });

  // Get current user info
  // Lines page: the same DraftKings + FanDuel pull the Discord boards use
  app.get('/api/lines', authMiddleware, (req, res) => res.json(require('../services/lineBoards').getLatest()));

  app.get('/api/me', authMiddleware, async (req, res) => {
    const user = { ...req.user };
    // Refresh avatar from Discord bot cache if available
    if (discordClient) {
      try {
        const dUser = await discordClient.users.fetch(user.discordId).catch(() => null);
        if (dUser) {
          user.avatar = dUser.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true });
        }
      } catch (e) {}
    }
    // Provide a proxied avatar URL so browsers don't cache stale CDN images
    user.avatarProxy = `/api/avatar/${user.discordId}`;
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(user);
  });

  // Proxy avatar image through our server to avoid CDN cache issues
  app.get('/api/avatar/:discordId', async (req, res) => {
    try {
      let avatarUrl = null;
      if (discordClient) {
        const dUser = await discordClient.users.fetch(req.params.discordId).catch(() => null);
        if (dUser) {
          avatarUrl = dUser.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true });
        }
      }
      if (!avatarUrl) {
        // Default Discord avatar
        const index = Number((BigInt(req.params.discordId) >> 22n) % 6n);
        avatarUrl = `https://cdn.discordapp.com/embed/avatars/${index}.png`;
      }
      const response = await fetch(avatarUrl);
      if (!response.ok) throw new Error('Failed to fetch avatar');
      res.set('Content-Type', response.headers.get('content-type') || 'image/png');
      res.set('Cache-Control', 'no-cache, must-revalidate');
      const buffer = await response.arrayBuffer();
      res.send(Buffer.from(buffer));
    } catch (e) {
      res.redirect(`https://cdn.discordapp.com/embed/avatars/0.png`);
    }
  });

  // Logout
  app.get('/auth/logout', (req, res) => {
    res.clearCookie('fk_token', { path: '/', sameSite: 'lax' });
    res.clearCookie('bracket_token', { path: '/', sameSite: 'lax' });
    res.redirect('/');
  });

  // ─── API Routes ───

  // Get channels for a guild (text channels the bot can post to)
  app.get('/api/guilds/:guildId/channels', authMiddleware, async (req, res) => {
    try {
      const guild = discordClient?.guilds.cache.get(req.params.guildId);
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      // Verify user is in this guild
      const userGuild = req.user.guilds.find(g => g.id === req.params.guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const boards = slipChannels.allSlipChannels();
      const channels = guild.channels.cache
        .filter(c => c.isTextBased() && !c.isThread() && !c.isVoiceBased() && !boards.includes(c.id))
        .map(c => ({ id: c.id, name: c.name, category: c.parent?.name || null }))
        .sort((a, b) => a.name.localeCompare(b.name));

      // If ?sendable=1, only return channels where the bot can send messages
      if (req.query.sendable === '1') {
        const botMember = guild.members.me;
        const sendable = channels.filter(ch => {
          const dc = guild.channels.cache.get(ch.id);
          return dc && botMember && dc.permissionsFor(botMember)?.has(['SendMessages', 'EmbedLinks']);
        });
        return res.json(sendable);
      }

      res.json(channels);
    } catch (err) {
      console.error('[API] Channels error:', err);
      res.status(500).json({ error: 'Failed to fetch channels' });
    }
  });

  // Get user's roles/permissions in a guild
  app.get('/api/guilds/:guildId/roles', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const guild = discordClient?.guilds.cache.get(guildId);
      if (!guild) return res.json({ roles: [], isAdmin: false, canWhale: false });

      try {
        const member = await fetchMember(guild, req.user.discordId);
        const roleNames = member.roles.cache
          .filter(r => r.name !== '@everyone')
          .map(r => r.name);
        const roleNamesLower = roleNames.map(r => r.toLowerCase());
        const hasAdmin = member.permissions.has('Administrator') || ADMIN_ROLES.some(r => roleNamesLower.includes(r));
        const hasWhale = canWhale(req.user.discordId);

        res.json({ roles: roleNames, isAdmin: hasAdmin, canWhale: hasWhale });
      } catch (e) {
        res.json({ roles: [], isAdmin: false, canWhale: false });
      }
    } catch (err) {
      console.error('[API] Roles error:', err);
      res.status(500).json({ error: 'Failed to fetch roles' });
    }
  });

  // Get guild members (admin only) for user picker
  app.get('/api/guilds/:guildId/members', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const admin = await isAdminInGuild(guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Admin only' });

      const guild = discordClient?.guilds.cache.get(guildId);
      if (!guild) return res.json([]);

      // Fetch members using REST API (paginated, avoids gateway rate limits)
      const allMembers = [];
      let after = '0';
      while (true) {
        const batch = await guild.members.list({ limit: 1000, after });
        if (batch.size === 0) break;
        batch.forEach(m => allMembers.push(m));
        after = batch.lastKey();
        if (batch.size < 1000) break;
      }

      const memberList = allMembers
        .filter(m => !m.user.bot)
        .map(m => ({
          id: m.id,
          displayName: m.displayName,
          username: m.user.username,
          avatar: m.user.displayAvatarURL({ size: 64 }),
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));

      res.json(memberList);
    } catch (err) {
      console.error('[API] Members error:', err);
      res.status(500).json({ error: 'Failed to fetch members' });
    }
  });

  // Get server emojis
  app.get('/api/guilds/:guildId/emojis', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const guild = discordClient?.guilds.cache.get(guildId);
      if (!guild) return res.json([]);

      const emojis = guild.emojis.cache.map(e => ({
        id: e.id,
        name: e.name,
        animated: e.animated,
        url: e.imageURL({ size: 32 }),
        formatted: e.animated ? `<a:${e.name}:${e.id}>` : `<:${e.name}:${e.id}>`,
      }));

      res.json(emojis);
    } catch (err) {
      console.error('[API] Emojis error:', err);
      res.status(500).json({ error: 'Failed to fetch emojis' });
    }
  });

  // ─── Chat Channel ID (for Widgetbot embed) ───
  app.get('/api/guilds/:guildId/chat-channel', authMiddleware, async (req, res) => {
    try {
      const guild = discordClient?.guilds.cache.get(req.params.guildId);
      if (!guild) return res.json({ channelId: null });

      // Preferred chat channels, by ID so renaming them changes nothing: money printer, then crackhouse
      const textChannels = guild.channels.cache.filter(c => c.isTextBased() && !c.isThread() && !c.isVoiceBased());

      for (const id of ['1465192261628330283', '1469162172461613237']) {
        const ch = textChannels.get(id);
        if (ch) return res.json({ channelId: ch.id, channelName: ch.name });
      }

      // Fallback to first text channel
      const first = textChannels.first();
      res.json({ channelId: first?.id || null, channelName: first?.name || null });
    } catch (err) {
      console.error('[API] Chat channel error:', err);
      res.json({ channelId: null });
    }
  });

  // ─── Online Members (excludes bots) ───
  app.get('/api/guilds/:guildId/online-members', authMiddleware, async (req, res) => {
    try {
      const guild = discordClient?.guilds.cache.get(req.params.guildId);
      if (!guild) return res.json({ members: [] });

      const members = guild.members.cache
        .filter(m => !m.user.bot && m.presence && m.presence.status !== 'offline')
        .map(m => ({
          discordId: m.user.id,
          displayName: m.displayName || m.user.username,
          status: m.presence.status,
          avatar: m.user.displayAvatarURL({ size: 32, extension: 'png', forceStatic: true }),
        }))
        .sort((a, b) => {
          const order = { online: 0, idle: 1, dnd: 2 };
          return (order[a.status] ?? 3) - (order[b.status] ?? 3);
        });

      res.json({ members });
    } catch (err) {
      console.error('[API] Online members error:', err);
      res.json({ members: [] });
    }
  });

  // ─── Stats Helper ───
  function calcStats(bets) {
    const total = bets.length;
    const open = bets.filter(b => b.status === 'open').length;
    const wins = bets.filter(b => b.status === 'win').length;
    const losses = bets.filter(b => b.status === 'loss').length;
    const pushes = bets.filter(b => b.status === 'push').length;
    const cashouts = bets.filter(b => b.status === 'cashout').length;
    const closed = bets.filter(b => ['win', 'loss', 'push', 'cashout'].includes(b.status));
    const winPct = (wins + losses) > 0 ? Math.round((wins / (wins + losses)) * 1000) / 10 : 0;

    let netUnits = 0;
    let unitsWagered = 0;
    let cashoutNet = 0;
    for (const b of closed) {
      unitsWagered += Number(b.units);
      if (b.status === 'win') {
        netUnits += b.odds_american >= 0
          ? b.units * (b.odds_american / 100)
          : b.units * (100 / Math.abs(b.odds_american));
      } else if (b.status === 'loss') {
        netUnits -= Number(b.units);
      } else if (b.status === 'cashout') {
        const coNet = parseFloat(b.cash_out_amount) - Number(b.units);
        netUnits += coNet;
        cashoutNet += coNet;
      }
    }

    const roi = unitsWagered > 0 ? Math.round((netUnits / unitsWagered) * 1000) / 10 : 0;
    return { total, open, wins, losses, pushes, cashouts, winPct, netUnits: Math.round(netUnits * 100) / 100, unitsWagered: Math.round(unitsWagered * 100) / 100, roi, cashoutNet: Math.round(cashoutNet * 100) / 100 };
  }

  function addTeamStat(map, team, bet, legCount = 1) {
    if (!team || team.length < 2) return;
    const key = team.toUpperCase().trim();
    if (!map[key]) map[key] = { count: 0, wins: 0, losses: 0, netUnits: 0 };
    map[key].count++;
    if (bet.status === 'win') {
      map[key].wins++;
      const p = bet.odds_american >= 0 ? bet.units * (bet.odds_american / 100) : bet.units * (100 / Math.abs(bet.odds_american));
      map[key].netUnits += p / legCount;
    } else if (bet.status === 'loss') {
      map[key].losses++;
      map[key].netUnits -= Number(bet.units) / legCount;
    } else if (bet.status === 'cashout') {
      map[key].netUnits += (parseFloat(bet.cash_out_amount) - Number(bet.units)) / legCount;
    }
    map[key].netUnits = Math.round(map[key].netUnits * 100) / 100;
  }

  // All date calculations use America/New_York (EST/EDT)
  const EST_TZ = 'America/New_York';

  function nowInEST() {
    // Get current time expressed in EST
    const nowStr = new Date().toLocaleString('en-US', { timeZone: EST_TZ });
    return new Date(nowStr);
  }

  function estMidnightToUTC(year, month, day) {
    // Build an ISO string for midnight EST, then find the UTC equivalent
    // month is 0-indexed
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    // Create a date string and use Intl to resolve the UTC offset for that date
    const estDate = new Date(`${year}-${mm}-${dd}T00:00:00`);
    const utcStr = new Date(estDate.toLocaleString('en-US', { timeZone: 'UTC' }));
    const estStr = new Date(estDate.toLocaleString('en-US', { timeZone: EST_TZ }));
    const offsetMs = utcStr - estStr; // positive means EST is behind UTC
    // Midnight EST in UTC
    return new Date(Date.UTC(year, month, day) + offsetMs);
  }

  function toESTDateString(isoString) {
    // Convert a UTC timestamp to a YYYY-MM-DD string in EST
    return new Date(isoString).toLocaleDateString('en-CA', { timeZone: EST_TZ });
  }

  function getDateRange(period) {
    const est = nowInEST();
    let start;
    switch (period) {
      case 'last24h': start = new Date(Date.now() - 86400000); return start.toISOString();
      case 'today': return estMidnightToUTC(est.getFullYear(), est.getMonth(), est.getDate()).toISOString();
      case 'week': {
        const d = new Date(est);
        d.setDate(d.getDate() - d.getDay());
        return estMidnightToUTC(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
      }
      case 'month': return estMidnightToUTC(est.getFullYear(), est.getMonth(), 1).toISOString();
      case 'year': return estMidnightToUTC(est.getFullYear(), 0, 1).toISOString();
      default: return null;
    }
  }

  // ─── Stats API ───

  // Get stats for a user in a guild
  app.get('/api/guilds/:guildId/stats', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const { period = 'all', userId, startDate, endDate } = req.query;
      // If userId is specified and it's not the current user, require admin
      let targetDiscordId = req.user.discordId;
      if (userId && userId !== req.user.discordId) {
        const admin = await isAdminInGuild(guildId, req.user.discordId);
        if (!admin) return res.status(403).json({ error: 'Only admins can view other users\' stats' });
        targetDiscordId = userId;
      }

      // Build query
      let query = supabase
        .from('bets')
        .select('*, parlay_legs(*)')
        .eq('discord_id', targetDiscordId)
        .eq('guild_id', guildId)
        .neq('status', 'void');

      // Date filtering: custom range or preset period
      if (period === 'custom' && startDate) {
        // Validate YYYY-MM-DD format
        const dateRe = /^\d{4}-\d{2}-\d{2}$/;
        if (!dateRe.test(startDate) || (endDate && !dateRe.test(endDate))) {
          return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
        }
        // startDate/endDate are YYYY-MM-DD strings in EST
        const [sy, sm, sd] = startDate.split('-').map(Number);
        const customStart = estMidnightToUTC(sy, sm - 1, sd).toISOString();
        query = query.gte('created_at', customStart);
        if (endDate) {
          const [ey, em, ed] = endDate.split('-').map(Number);
          // End of the selected day: midnight of the NEXT day in EST
          const endDateObj = new Date(Date.UTC(ey, em - 1, ed));
          endDateObj.setUTCDate(endDateObj.getUTCDate() + 1);
          const [ey2, em2, ed2] = [endDateObj.getUTCFullYear(), endDateObj.getUTCMonth(), endDateObj.getUTCDate()];
          const customEnd = estMidnightToUTC(ey2, em2, ed2).toISOString();
          query = query.lt('created_at', customEnd);
        }
      } else {
        const dateStart = getDateRange(period);
        if (dateStart) query = query.gte('created_at', dateStart);
      }

      const { data: bets, error } = await query.order('created_at', { ascending: false });
      if (error) throw error;

      // If user has no bets, check if they have tail stats
      if (!bets || bets.length === 0) {
        let tailStats = null;
        try { tailStats = await tailedBetsDb.getTailStatsInGuild(targetDiscordId, guildId); } catch (e) {}
        if (tailStats) {
          // Return tail-only stats
          return res.json({
            tailOnly: true,
            overview: { total: 0, open: 0, wins: 0, losses: 0, pushes: 0, winPct: 0, netUnits: 0, unitsWagered: 0, roi: 0 },
            tailStats,
          });
        }
        return res.json({ empty: true });
      }

      // Overview
      const overall = calcStats(bets);
      const singles = calcStats(bets.filter(b => b.bet_type === 'single'));
      const parlays = calcStats(bets.filter(b => b.bet_type === 'parlay'));

      // By sport
      const sportBreakdown = {};
      for (const bet of bets) {
        const sport = (bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0)
          ? (bet.parlay_legs[0].sport || 'other') : (bet.sport || 'other');
        if (!sportBreakdown[sport]) sportBreakdown[sport] = [];
        sportBreakdown[sport].push(bet);
      }
      const bySport = Object.entries(sportBreakdown)
        .map(([sport, bets]) => ({ sport, name: SPORT_NAMES[sport] || sport, ...calcStats(bets) }))
        .sort((a, b) => b.total - a.total);

      // By wager type
      const wagerBreakdown = {};
      for (const bet of bets) {
        const wt = bet.bet_type === 'parlay' ? 'parlay' : (bet.wager_type || 'other');
        if (!wagerBreakdown[wt]) wagerBreakdown[wt] = [];
        wagerBreakdown[wt].push(bet);
      }
      const byWager = Object.entries(wagerBreakdown)
        .map(([w, bets]) => ({ wager: w, name: WAGER_TYPES[w] || (w === 'parlay' ? 'Parlay' : w), ...calcStats(bets) }))
        .sort((a, b) => b.total - a.total);

      // Whale bets
      const whaleBets = bets.filter(b => b.is_whale === true);
      const whaleStats = whaleBets.length > 0 ? calcStats(whaleBets) : null;
      const normalStats = calcStats(bets.filter(b => !b.is_whale));

      // Streak
      const closedBets = bets.filter(b => ['win', 'loss'].includes(b.status)).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      let streak = 0;
      let streakType = '';
      if (closedBets.length > 0) {
        streakType = closedBets[0].status;
        for (const b of closedBets) {
          if (b.status === streakType) streak++;
          else break;
        }
      }

      // Best / worst bet
      let bestBet = null, worstBet = null;
      const closedAll = bets.filter(b => ['win', 'loss', 'cashout'].includes(b.status));
      for (const b of closedAll) {
        let payout = 0;
        if (b.status === 'win') {
          payout = b.odds_american >= 0
            ? b.units * (b.odds_american / 100)
            : b.units * (100 / Math.abs(b.odds_american));
        } else if (b.status === 'cashout') {
          payout = parseFloat(b.cash_out_amount) - Number(b.units);
        } else {
          payout = -b.units;
        }
        b._payout = Math.round(payout * 100) / 100;
        if (!bestBet || payout > bestBet._payout) bestBet = b;
        if (!worstBet || payout < worstBet._payout) worstBet = b;
      }

      // Daily P&L (grouped by EST date)
      const dailyPnL = {};
      for (const b of bets.filter(b => ['win', 'loss', 'push', 'cashout'].includes(b.status))) {
        const day = toESTDateString(b.created_at);
        if (!dailyPnL[day]) dailyPnL[day] = { date: day, net: 0, bets: 0, wins: 0, losses: 0 };
        dailyPnL[day].bets++;
        if (b.status === 'win') {
          dailyPnL[day].wins++;
          dailyPnL[day].net += b.odds_american >= 0
            ? b.units * (b.odds_american / 100)
            : b.units * (100 / Math.abs(b.odds_american));
        } else if (b.status === 'loss') {
          dailyPnL[day].losses++;
          dailyPnL[day].net -= b.units;
        } else if (b.status === 'cashout') {
          dailyPnL[day].net += parseFloat(b.cash_out_amount) - Number(b.units);
        }
        dailyPnL[day].net = Math.round(dailyPnL[day].net * 100) / 100;
      }

      // Avg odds (convert to decimal, average, convert back to American)
      const allOdds = bets.filter(b => b.odds_american).map(b => b.odds_american);
      let avgOdds = 0;
      if (allOdds.length > 0) {
        const decArr = allOdds.map(o => o >= 0 ? (o / 100) + 1 : (100 / Math.abs(o)) + 1);
        const avgDec = decArr.reduce((a, b) => a + b, 0) / decArr.length;
        avgOdds = avgDec >= 2 ? Math.round((avgDec - 1) * 100) : Math.round(-100 / (avgDec - 1));
      }

      // Avg units
      const allUnits = bets.map(b => Number(b.units));
      const avgUnits = allUnits.length > 0 ? Math.round((allUnits.reduce((a, b) => a + b, 0) / allUnits.length) * 100) / 100 : 0;

      // Tail stats (guild-scoped)
      let tailStats = null;
      try { tailStats = await tailedBetsDb.getTailStatsInGuild(targetDiscordId, guildId); } catch (e) {}

      // Recent bets (last 10) — full format for ticket rendering
      const recentBets = bets.slice(0, 10).map(b => formatBetForApi(b));

      // Cashout summary
      const cashoutBets = bets.filter(b => b.status === 'cashout');
      let cashoutStats = null;
      if (cashoutBets.length > 0) {
        let totalCashedOut = 0;
        let totalStaked = 0;
        const cashoutList = cashoutBets.map(b => {
          const co = parseFloat(b.cash_out_amount);
          const staked = Number(b.units);
          const net = co - staked;
          totalCashedOut += co;
          totalStaked += staked;
          return {
            pick: b.pick || (b.bet_type === 'parlay' && b.parlay_legs ? `${b.parlay_legs.length}-Leg Parlay` : b.slip_number || 'Bet'),
            units: staked,
            cashOutAmount: co,
            net: Math.round(net * 100) / 100,
            sport: SPORT_NAMES[b.sport] || b.sport,
            date: toESTDateString(b.created_at),
          };
        });
        cashoutStats = {
          count: cashoutBets.length,
          totalCashedOut: Math.round(totalCashedOut * 100) / 100,
          totalStaked: Math.round(totalStaked * 100) / 100,
          netUnits: Math.round((totalCashedOut - totalStaked) * 100) / 100,
          bets: cashoutList,
        };
      }

      res.json({
        overview: overall,
        singles,
        parlays,
        bySport,
        byWager,
        whaleStats,
        normalStats,
        cashoutStats,
        streak: { count: streak, type: streakType },
        bestBet: bestBet ? { pick: bestBet.pick || (bestBet.bet_type === 'parlay' && bestBet.parlay_legs ? `${bestBet.parlay_legs.length}-Leg Parlay` : bestBet.slip_number || 'Bet'), payout: bestBet._payout, odds: bestBet.odds_american, units: bestBet.units, sport: SPORT_NAMES[bestBet.sport] || bestBet.sport } : null,
        worstBet: worstBet ? { pick: worstBet.pick || (worstBet.bet_type === 'parlay' && worstBet.parlay_legs ? `${worstBet.parlay_legs.length}-Leg Parlay` : worstBet.slip_number || 'Bet'), payout: worstBet._payout, odds: worstBet.odds_american, units: worstBet.units, sport: SPORT_NAMES[worstBet.sport] || worstBet.sport } : null,
        dailyPnL: Object.values(dailyPnL).sort((a, b) => a.date.localeCompare(b.date)),
        avgOdds,
        avgUnits,
        tailStats,
        recentBets,
        totalBets: bets.length,
      });
    } catch (err) {
      console.error('[API] Stats error:', err);
      res.status(500).json({ error: 'Failed to fetch stats' });
    }
  });

  // ─── Profile API ───
  // Returns full profile data for any user (badges, streaks, top teams, etc.)
  app.get('/api/guilds/:guildId/profile/:discordId', authMiddleware, async (req, res) => {
    try {
      const { guildId, discordId } = req.params;

      // Fetch all bets
      const { data: bets, error: betsErr } = await supabase
        .from('bets')
        .select('*, parlay_legs(*)')
        .eq('discord_id', discordId)
        .eq('guild_id', guildId)
        .neq('status', 'void')
        .order('created_at', { ascending: false });

      if (betsErr) throw betsErr;

      if (!bets || bets.length === 0) {
        return res.json({ empty: true });
      }

      const overall = calcStats(bets);

      // Avg odds
      const allOdds = bets.filter(b => b.odds_american).map(b => b.odds_american);
      let avgOdds = 0;
      if (allOdds.length > 0) {
        const decArr = allOdds.map(o => o >= 0 ? (o / 100) + 1 : (100 / Math.abs(o)) + 1);
        const avgDec = decArr.reduce((a, b) => a + b, 0) / decArr.length;
        avgOdds = avgDec >= 2 ? Math.round((avgDec - 1) * 100) : Math.round(-100 / (avgDec - 1));
      }

      // By sport breakdown
      const sportBreakdown = {};
      for (const bet of bets) {
        const sport = (bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0)
          ? (bet.parlay_legs[0].sport || 'other') : (bet.sport || 'other');
        if (!sportBreakdown[sport]) sportBreakdown[sport] = [];
        sportBreakdown[sport].push(bet);
      }
      const bySport = Object.entries(sportBreakdown)
        .map(([sport, sBets]) => ({ sport, name: SPORT_NAMES[sport] || sport, ...calcStats(sBets) }))
        .filter(s => (s.wins + s.losses) >= 2)
        .sort((a, b) => b.winPct - a.winPct);

      const bestSport = bySport.length > 0 ? { name: bySport[0].name, winPct: bySport[0].winPct, record: `${bySport[0].wins}-${bySport[0].losses}` } : { name: '—', winPct: 0, record: '' };
      const worstSport = bySport.length > 1 ? { name: bySport[bySport.length - 1].name, winPct: bySport[bySport.length - 1].winPct, record: `${bySport[bySport.length - 1].wins}-${bySport[bySport.length - 1].losses}` } : { name: '—', winPct: 0, record: '' };

      // Favorite bet type
      const wagerBreakdown = {};
      for (const bet of bets) {
        const wt = bet.bet_type === 'parlay' ? 'parlay' : (bet.wager_type || 'other');
        if (!wagerBreakdown[wt]) wagerBreakdown[wt] = 0;
        wagerBreakdown[wt]++;
      }
      const sortedWagers = Object.entries(wagerBreakdown).sort((a, b) => b[1] - a[1]);
      const favBetType = sortedWagers.length > 0
        ? { name: WAGER_TYPES[sortedWagers[0][0]] || (sortedWagers[0][0] === 'parlay' ? 'Parlay' : sortedWagers[0][0]), count: sortedWagers[0][1] }
        : { name: '—', count: 0 };

      // Streaks
      const closedBets = bets.filter(b => ['win', 'loss'].includes(b.status)).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      let streakCount = 0, streakType = '';
      if (closedBets.length > 0) {
        streakType = closedBets[0].status;
        for (const b of closedBets) {
          if (b.status === streakType) streakCount++;
          else break;
        }
      }

      let bestWinStreak = 0, worstLossStreak = 0;
      let cw = 0, cl = 0;
      const chrono = [...closedBets].reverse();
      for (const b of chrono) {
        if (b.status === 'win') { cw++; cl = 0; if (cw > bestWinStreak) bestWinStreak = cw; }
        else if (b.status === 'loss') { cl++; cw = 0; if (cl > worstLossStreak) worstLossStreak = cl; }
      }

      // Biggest win
      let biggestWin = null;
      for (const b of bets.filter(b => b.status === 'win')) {
        const payout = b.odds_american >= 0
          ? b.units * (b.odds_american / 100)
          : b.units * (100 / Math.abs(b.odds_american));
        if (!biggestWin || payout > biggestWin.payout) {
          biggestWin = { payout: Math.round(payout * 100) / 100, pick: b.pick || (b.bet_type === 'parlay' && b.parlay_legs ? `${b.parlay_legs.length}-Leg Parlay` : b.slip_number || 'Bet') };
        }
      }

      // Top 5 teams (parlay legs included, units split proportionally)
      const teamMap = {};
      for (const bet of bets) {
        if (bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0) {
          const legCount = bet.parlay_legs.length;
          for (const leg of bet.parlay_legs) { if (leg.team_a) addTeamStat(teamMap, leg.team_a, bet, legCount); }
        } else {
          if (bet.team_a) addTeamStat(teamMap, bet.team_a, bet, 1);
        }
      }
      const topTeams = Object.entries(teamMap)
        .filter(([, t]) => t.count >= 3)
        .map(([team, t]) => ({ team, count: t.count, wins: t.wins, losses: t.losses, record: `${t.wins}-${t.losses}`, netUnits: t.netUnits }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);

      // Badges (from Discord roles)
      let badges = [];
      if (discordClient) {
        try {
          const roleManagerMod = require('../services/roleManager');
          const guild = discordClient.guilds.cache.get(guildId);
          if (guild) {
            const member = await fetchMember(guild, discordId);
            badges = roleManagerMod.getUserRoleBadges(member);
          }
        } catch (e) {}
      }

      // Resolve display name and avatar
      let displayName = 'Unknown', avatar = null, memberSince = null;
      if (discordClient) {
        try {
          const guild = discordClient.guilds.cache.get(guildId);
          if (guild) {
            const member = await fetchMember(guild, discordId);
            displayName = member.displayName;
            avatar = member.user.displayAvatarURL({ size: 256, extension: 'png' });
            memberSince = member.joinedAt ? member.joinedAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
          }
        } catch (e) {}
      }

      res.json({
        displayName,
        avatar,
        avatarProxy: `/api/avatar/${discordId}`,
        memberSince,
        badges,
        ...overall,
        avgOdds,
        bestSport,
        worstSport,
        favBetType,
        bySport,
        streak: { count: streakCount, type: streakType },
        bestStreak: { count: bestWinStreak },
        worstStreak: { count: worstLossStreak },
        biggestWin,
        topTeams,
      });
    } catch (err) {
      console.error('[API] Profile error:', err);
      res.status(500).json({ error: 'Failed to fetch profile' });
    }
  });

  // Get leaderboard for a guild
  app.get('/api/guilds/:guildId/leaderboard', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;

      // Verify user is in guild
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const leaderboard = await db.getLeaderboard(guildId, 25);

      // Resolve display names from guild
      const guild = discordClient?.guilds.cache.get(guildId);
      if (guild) {
        for (const entry of leaderboard) {
          try {
            const member = await fetchMember(guild, entry.discord_id);
            entry.discord_username = member.displayName;
          } catch (e) {}
        }
      }

      res.json(leaderboard);
    } catch (err) {
      console.error('[API] Leaderboard error:', err);
      res.status(500).json({ error: 'Failed to fetch leaderboard' });
    }
  });

  // Full leaderboard with categories
  app.get('/api/guilds/:guildId/leaderboard/full', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      // Personal bets leaderboard
      const allBets = await db.getAllBetsInGuild(guildId, { limit: 10000 });
      const guild = discordClient?.guilds.cache.get(guildId);

      // Build per-user stats from bets
      const userMap = {};
      for (const b of allBets) {
        if (b.status === 'void' || b.status === 'open') continue;
        if (!userMap[b.discord_id]) {
          userMap[b.discord_id] = { discordId: b.discord_id, displayName: b.discord_id, wins: 0, losses: 0, pushes: 0, netUnits: 0, unitsWagered: 0, totalBets: 0 };
        }
        const u = userMap[b.discord_id];
        u.totalBets++;
        u.unitsWagered += Number(b.units) || 0;
        if (b.status === 'win') {
          u.wins++;
          const odds = Number(b.odds_american);
          u.netUnits += odds >= 0 ? (b.units * odds / 100) : (b.units * 100 / Math.abs(odds));
        } else if (b.status === 'loss') {
          u.losses++;
          u.netUnits -= Number(b.units);
        } else if (b.status === 'push') {
          u.pushes++;
        }
      }

      // Resolve display names
      for (const uid of Object.keys(userMap)) {
        try {
          if (guild) {
            const member = await fetchMember(guild, uid);
            userMap[uid].displayName = member.displayName;
          }
        } catch (e) {}
      }

      // Compute derived fields
      const users = Object.values(userMap).map(u => {
        u.netUnits = Math.round(u.netUnits * 100) / 100;
        u.unitsWagered = Math.round(u.unitsWagered * 100) / 100;
        const decided = u.wins + u.losses;
        u.winPct = decided > 0 ? Math.round((u.wins / decided) * 1000) / 10 : 0;
        u.roi = u.unitsWagered > 0 ? Math.round((u.netUnits / u.unitsWagered) * 1000) / 10 : 0;
        return u;
      }).filter(u => u.totalBets >= 1);

      // Tail leaderboard
      let tailUsers = [];
      try {
        const tailedBetsDb = require('../database/tailedBets');
        // Use the proper getTailersInGuild which joins through bets table
        const tailUserIds = await tailedBetsDb.getTailersInGuild(guildId);
        for (const tid of tailUserIds) {
          try {
            const ts = await tailedBetsDb.getTailStatsInGuild(tid, guildId);
            if (ts && ts.total_tails > 0) {
              let dname = tid;
              try {
                if (guild) { const m = await fetchMember(guild, tid); dname = m.displayName; }
              } catch (e) {}
              tailUsers.push({
                discordId: tid,
                displayName: dname,
                wins: ts.tail_wins,
                losses: ts.tail_losses,
                pushes: ts.tail_pushes,
                netUnits: ts.tail_net_units,
                unitsWagered: ts.tail_units_wagered,
                totalBets: ts.total_tails,
                winPct: ts.tail_win_pct,
                roi: ts.tail_roi,
              });
            }
          } catch (e) {}
        }
      } catch (e) {
        console.error('[API] Tail leaderboard error:', e.message);
      }

      // Whale 🐋 leaderboard (from bets with is_whale = true)
      const whaleMap = {};
      for (const b of allBets) {
        if (!b.is_whale || b.status === 'void' || b.status === 'open') continue;
        if (!whaleMap[b.discord_id]) {
          whaleMap[b.discord_id] = { discordId: b.discord_id, displayName: userMap[b.discord_id]?.displayName || b.discord_id, wins: 0, losses: 0, pushes: 0, netUnits: 0, unitsWagered: 0, totalBets: 0 };
        }
        const w = whaleMap[b.discord_id];
        w.totalBets++;
        w.unitsWagered += Number(b.units) || 0;
        if (b.status === 'win') {
          w.wins++;
          const odds = Number(b.odds_american);
          w.netUnits += odds >= 0 ? (b.units * odds / 100) : (b.units * 100 / Math.abs(odds));
        } else if (b.status === 'loss') {
          w.losses++;
          w.netUnits -= Number(b.units);
        } else if (b.status === 'push') {
          w.pushes++;
        }
      }
      const whaleUsers = Object.values(whaleMap).map(w => {
        w.netUnits = Math.round(w.netUnits * 100) / 100;
        w.unitsWagered = Math.round(w.unitsWagered * 100) / 100;
        const decided = w.wins + w.losses;
        w.winPct = decided > 0 ? Math.round((w.wins / decided) * 1000) / 10 : 0;
        w.roi = w.unitsWagered > 0 ? Math.round((w.netUnits / w.unitsWagered) * 1000) / 10 : 0;
        return w;
      }).filter(w => w.totalBets >= 1);

      res.json({ users, tailUsers, whaleUsers });
    } catch (err) {
      console.error('[API] Full leaderboard error:', err);
      res.status(500).json({ error: 'Failed to fetch leaderboard' });
    }
  });

  // ─── Follow / Unfollow ───
  const followsDb = require('../database/bettorFollows');

  // Toggle follow on a bettor
  app.post('/api/guilds/:guildId/follow', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const { bettorDiscordId } = req.body;
      const followerDiscordId = req.user.discordId;

      if (!bettorDiscordId) return res.status(400).json({ error: 'Missing bettorDiscordId' });
      if (bettorDiscordId === followerDiscordId) return res.status(400).json({ error: 'Cannot follow yourself' });

      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const result = await followsDb.toggleFollow(followerDiscordId, bettorDiscordId, guildId);
      res.json(result);
    } catch (err) {
      console.error('[API] Follow toggle error:', err);
      res.status(500).json({ error: 'Failed to toggle follow' });
    }
  });

  // Get who the current user follows in a guild (with display names)
  app.get('/api/guilds/:guildId/following', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const following = await followsDb.getFollowing(req.user.discordId, guildId);
      const guild = discordClient?.guilds.cache.get(guildId);

      // Resolve display names + avatars
      const detailed = await Promise.all(following.map(async (f) => {
        let displayName = f.bettor_discord_id;
        let avatar = null;
        try {
          if (guild) {
            const member = await fetchMember(guild, f.bettor_discord_id);
            displayName = member.displayName || member.user.username;
            avatar = member.user.displayAvatarURL({ size: 64 });
          }
        } catch (e) {}
        return { discordId: f.bettor_discord_id, displayName, avatar };
      }));

      res.json({ following: detailed.map(d => d.discordId), details: detailed });
    } catch (err) {
      console.error('[API] Get following error:', err);
      res.status(500).json({ error: 'Failed to get following' });
    }
  });

  const GAMBLING_KING_ID = '1246525685749649441';

  // Get all guild members with follow status (for The Inner Circle page)
  app.get('/api/guilds/:guildId/circle-members', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const guild = discordClient?.guilds.cache.get(guildId);
      if (!guild) {
        try {
          const fetchedGuild = await discordClient?.guilds.fetch(guildId);
          if (!fetchedGuild) return res.json({ members: [], followingIds: [] });
          await fetchedGuild.members.fetch();
          const members = fetchedGuild.members.cache
            .filter(m => !m.user.bot)
            .filter(m => m.id !== req.user.discordId)
            .map(m => ({
              discordId: m.id,
              displayName: m.displayName || m.user.username,
              username: m.user.username,
              avatar: m.user.displayAvatarURL({ size: 64 }),
              isKing: m.id === GAMBLING_KING_ID,
            }));
          const following = await followsDb.getFollowing(req.user.discordId, guildId);
          const followingIds = following.map(f => f.bettor_discord_id);
          return res.json({ members, followingIds });
        } catch (e) {
          console.error('[Circle] Fallback fetch failed:', e.message);
          return res.json({ members: [], followingIds: [] });
        }
      }

      // Use paginated list to avoid gateway rate limits
      const allMembers = [];
      let after = '0';
      while (true) {
        const batch = await guild.members.list({ limit: 1000, after });
        if (batch.size === 0) break;
        batch.forEach(m => allMembers.push(m));
        after = batch.lastKey();
        if (batch.size < 1000) break;
      }

      const members = allMembers
        .filter(m => !m.user.bot)
        .filter(m => m.id !== req.user.discordId)
        .map(m => ({
          discordId: m.id,
          displayName: m.displayName || m.user.username,
          username: m.user.username,
          avatar: m.user.displayAvatarURL({ size: 64 }),
          isKing: m.id === GAMBLING_KING_ID,
        }));

      const following = await followsDb.getFollowing(req.user.discordId, guildId);
      const followingIds = following.map(f => f.bettor_discord_id);

      res.json({ members, followingIds });
    } catch (err) {
      console.error('[API] Circle members error:', err.message);
      res.status(500).json({ error: 'Failed to fetch members' });
    }
  });

  // Get list of users in a guild (for user picker)
  app.get('/api/guilds/:guildId/users', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      // Get unique discord IDs who have bets in this guild
      const { data, error } = await supabase
        .from('bets')
        .select('discord_id')
        .eq('guild_id', guildId);

      if (error) throw error;
      const betUserIds = [...new Set((data || []).map(b => b.discord_id))];

      // Also get tailers in this guild (users who tailed but may not have placed bets)
      let tailerIds = [];
      try {
        tailerIds = await tailedBetsDb.getTailersInGuild(guildId);
      } catch (e) {}

      // Merge unique IDs
      const uniqueIds = [...new Set([...betUserIds, ...tailerIds])];

      const guild = discordClient?.guilds.cache.get(guildId);
      const users = [];
      for (const id of uniqueIds) {
        let name = id;
        try {
          if (guild) {
            const member = await fetchMember(guild, id);
            name = member.displayName;
          }
        } catch (e) {}
        users.push({ id, name });
      }
      users.sort((a, b) => a.name.localeCompare(b.name));

      res.json(users);
    } catch (err) {
      console.error('[API] Users error:', err);
      res.status(500).json({ error: 'Failed to fetch users' });
    }
  });

  // ─── My Bets API ───

  // Get bets user is tailing in a guild
  app.get('/api/guilds/:guildId/tailed-bets', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const { status } = req.query;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      // Get all tailed_bets rows for this user in this guild
      const { data: tailRows, error: tailErr } = await supabase
        .from('tailed_bets')
        .select('*, bets!inner(*, parlay_legs(*))')
        .eq('tailer_discord_id', req.user.discordId)
        .eq('tailed', true)
        .eq('bets.guild_id', guildId);

      if (tailErr) throw tailErr;
      if (!tailRows || tailRows.length === 0) return res.json([]);

      // Extract the bet objects, sorted newest first, and include tailed_units
      let bets = tailRows.map(t => {
        const bet = { ...t.bets };
        if (t.tailed_units != null) bet.tailed_units = t.tailed_units;
        return bet;
      }).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

      // Filter by status if requested
      if (status && status !== 'all') {
        bets = bets.filter(b => b.status === status);
      }

      // Resolve display names for bet owners
      const guild = discordClient?.guilds.cache.get(guildId);
      const nameCache = {};
      for (const bet of bets) {
        if (!nameCache[bet.discord_id]) {
          try {
            if (guild) {
              const member = await fetchMember(guild, bet.discord_id);
              nameCache[bet.discord_id] = member.displayName;
            }
          } catch (e) {}
          if (!nameCache[bet.discord_id]) nameCache[bet.discord_id] = bet.discord_id;
        }
      }

      res.json(bets.map(b => formatBetForApi(b, nameCache[b.discord_id])));
    } catch (err) {
      console.error('[API] Tailed bets error:', err);
      res.status(500).json({ error: 'Failed to fetch tailed bets' });
    }
  });

  // Get bets for a user (filterable) — admins can view all or specific users
  app.get('/api/guilds/:guildId/bets', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const { status, sport, team, search, minUnits, maxUnits, limit = 50, userId, slip, viewAll } = req.query;

      // If viewAll=true, admin can see all bets in guild; if userId set, see that user
      let targetId = req.user.discordId;
      if (viewAll === 'true' || userId) {
        const admin = await isAdminInGuild(guildId, req.user.discordId);
        if (admin) {
          targetId = userId || null; // null = all users
        }
      }

      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      // Slip lookup
      if (slip) {
        const bet = await db.getBetBySlip(slip, guildId);
        if (!bet) return res.json([]);
        return res.json([formatBetForApi(bet)]);
      }

      const bets = await db.getAllBetsInGuild(guildId, {
        status: status === 'all' ? undefined : status,
        discordId: targetId,
        sport,
        team: team || search,
        minUnits: minUnits ? parseFloat(minUnits) : undefined,
        maxUnits: maxUnits ? parseFloat(maxUnits) : undefined,
        limit: parseInt(limit),
      });

      // Resolve display names
      const guild = discordClient?.guilds.cache.get(guildId);
      const nameCache = {};
      for (const bet of bets) {
        if (!nameCache[bet.discord_id]) {
          try {
            if (guild) {
              const member = await fetchMember(guild, bet.discord_id);
              nameCache[bet.discord_id] = member.displayName;
            }
          } catch (e) {}
          if (!nameCache[bet.discord_id]) nameCache[bet.discord_id] = bet.discord_id;
        }
      }

      res.json(bets.map(b => formatBetForApi(b, nameCache[b.discord_id])));
    } catch (err) {
      console.error('[API] Bets error:', err);
      res.status(500).json({ error: 'Failed to fetch bets' });
    }
  });

  function formatBetForApi(bet, displayName) {
    // Derive overUnder from the pick text for total/team_total bets
    let overUnder = null;
    if ((bet.wager_type === 'total' || bet.wager_type === 'team_total') && bet.pick) {
      if (bet.pick.includes('Under')) overUnder = 'Under';
      else if (bet.pick.includes('Over')) overUnder = 'Over';
    }
    return {
      id: bet.id,
      slipNumber: bet.slip_number,
      discordId: bet.discord_id,
      displayName: displayName || bet.discord_id,
      betType: bet.bet_type,
      sport: bet.sport,
      sportName: SPORT_NAMES[bet.sport] || bet.sport,
      betCategory: bet.bet_category,
      wagerType: bet.wager_type,
      teamA: bet.team_a,
      teamB: bet.team_b,
      playerName: bet.player_name,
      propDescription: bet.prop_description,
      pick: bet.pick,
      oddsAmerican: bet.odds_american,
      spreadValue: bet.spread_value,
      units: bet.units,
      status: bet.status,
      betNote: bet.bet_note,
      shareLink: bet.share_link || null,
      eventStartTime: bet.event_start_time,
      espnGameId: bet.espn_game_id || null,
      isWhale: bet.is_whale,
      isRetro: bet.is_retro,
      createdAt: bet.created_at,
      messageId: bet.message_id,
      guildId: bet.guild_id,
      channelId: bet.channel_id,
      mirrorChannelId: bet.mirror_channel_id || null,
      mirrorScoreboardMsgId: bet.mirror_scoreboard_msg_id || null,
      period: bet.period || 'full_game',
      fightRound: bet.fight_round || null,
      fightMethod: bet.fight_method || null,
      golfHole: bet.golf_hole || null,
      golfRound: bet.golf_round || null,
      matchPlayerA:  bet.match_player_a  || null,
      matchPlayerA2: bet.match_player_a2 || null,
      matchPlayerB:  bet.match_player_b  || null,
      matchPlayerB2: bet.match_player_b2 || null,
      matchPlayerC:  bet.match_player_c  || null,
      overUnder,
      legs: (bet.parlay_legs || []).map(l => {
        let legOU = null;
        if ((l.wager_type === 'total' || l.wager_type === 'team_total') && l.pick) {
          if (l.pick.includes('Under')) legOU = 'Under';
          else if (l.pick.includes('Over')) legOU = 'Over';
        }
        return {
          id: l.id,
          legNumber: l.leg_number,
          sport: l.sport,
          sportName: SPORT_NAMES[l.sport] || l.sport,
          betCategory: l.bet_category,
          wagerType: l.wager_type,
          teamA: l.team_a,
          teamB: l.team_b,
          playerName: l.player_name,
          propDescription: l.prop_description,
          pick: l.pick,
          oddsAmerican: l.odds_american,
          spreadValue: l.spread_value,
          status: l.status,
          eventStartTime: l.event_start_time,
          espnGameId: l.espn_game_id || null,
          period: l.period || 'full_game',
          fightRound: l.fight_round || null,
          fightMethod: l.fight_method || null,
          golfHole: l.golf_hole || null,
          golfRound: l.golf_round || null,
          matchPlayerA:  l.match_player_a  || null,
          matchPlayerA2: l.match_player_a2 || null,
          matchPlayerB:  l.match_player_b  || null,
          matchPlayerB2: l.match_player_b2 || null,
          matchPlayerC:  l.match_player_c  || null,
          overUnder: legOU,
        };
      }),
    };
  }

  // Close a single parlay leg
  app.post('/api/bets/:betId/legs/:legId/close', authMiddleware, async (req, res) => {
    try {
      const { betId, legId } = req.params;
      const { status } = req.body;

      if (!['win', 'loss', 'push', 'void'].includes(status)) {
        return res.status(400).json({ error: 'Status must be win, loss, push, or void' });
      }

      const bet = await db.getBet(betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      // Allow admins to close others' legs
      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });
      if (bet.bet_type !== 'parlay') return res.status(400).json({ error: 'Not a parlay' });

      const leg = (bet.parlay_legs || []).find(l => l.id === legId);
      if (!leg) return res.status(404).json({ error: 'Leg not found' });
      if (leg.status !== 'open') return res.status(400).json({ error: 'Leg is already closed' });

      await db.updateParlayLegStatus(legId, status);

      // Recalculate parlay odds when leg is pushed or voided (removes that leg's contribution)
      if (status === 'push' || status === 'void') {
        const freshBet = await db.getBet(betId);
        const activeLegs = (freshBet.parlay_legs || []).filter(
          l => l.status !== 'push' && l.status !== 'void' && l.odds_american != null
        );
        if (activeLegs.length > 0) {
          const combinedDecimal = activeLegs.reduce((acc, l) => {
            const o = Number(l.odds_american);
            const dec = o > 0 ? (o / 100) + 1 : (100 / Math.abs(o)) + 1;
            return acc * dec;
          }, 1);
          const newOdds = combinedDecimal >= 2
            ? Math.round((combinedDecimal - 1) * 100)
            : Math.round(-100 / (combinedDecimal - 1));
          await db.updateBetFields(betId, { odds_american: newOdds });
        }
      }

      // Respond immediately — Discord update runs in background
      res.json({ success: true });

      setImmediate(async () => {
        try {
          const updatedBet = await db.getBet(betId);
          const { AttachmentBuilder: ABLeg } = require('discord.js');
          const imgBuffer = await generateBetCardImage(updatedBet, null, null);
          if (bet.message_id && bet.channel_id) {
            try {
              const channel = await discordClient.channels.fetch(bet.channel_id);
              const message = await channel.messages.fetch(bet.message_id);
              const attachment = new ABLeg(imgBuffer, { name: 'bet-card.png' });
              const legEditPayload = { files: [attachment], embeds: [], attachments: [] };
              if (updatedBet.share_link) legEditPayload.content = buildContentWithLink('', updatedBet.share_link);
              await message.edit(legEditPayload);
            } catch (e) { console.warn('Could not update primary parlay message:', e.message); }
          }
          if (bet.mirror_message_id && bet.mirror_channel_id) {
            try {
              const mirrorChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
              const mirrorMsg = await mirrorChannel.messages.fetch(bet.mirror_message_id);
              const mirrorAttachment = new ABLeg(imgBuffer, { name: 'bet-card.png' });
              const mirrorLegPayload = { files: [mirrorAttachment], embeds: [], attachments: [] };
              if (mirrorMsg.components?.length) mirrorLegPayload.components = mirrorMsg.components;
              if (updatedBet.share_link) mirrorLegPayload.content = buildContentWithLink('', updatedBet.share_link);
              await mirrorMsg.edit(mirrorLegPayload);
            } catch (e) { console.warn('Could not update mirror parlay leg:', e.message); }
          }
        } catch (e) { console.warn('[BG] Close leg Discord update error:', e.message); }
      });
    } catch (err) {
      console.error('[API] Close leg error:', err);
      res.status(500).json({ error: 'Failed to close leg' });
    }
  });

  // Edit (correct) a parlay leg result — works on any leg regardless of current status
  app.post('/api/bets/:betId/legs/:legId/edit', authMiddleware, async (req, res) => {
    try {
      const { betId, legId } = req.params;
      const { status } = req.body;

      if (!['win', 'loss', 'push', 'void'].includes(status)) {
        return res.status(400).json({ error: 'Status must be win, loss, push, or void' });
      }

      const bet = await db.getBet(betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });
      if (bet.bet_type !== 'parlay') return res.status(400).json({ error: 'Not a parlay' });

      const leg = (bet.parlay_legs || []).find(l => l.id === legId);
      if (!leg) return res.status(404).json({ error: 'Leg not found' });

      await db.updateParlayLegStatus(legId, status);

      // Always recalculate parlay odds to reflect corrected leg statuses
      const freshBet = await db.getBet(betId);
      const activeLegs = (freshBet.parlay_legs || []).filter(
        l => l.status !== 'push' && l.status !== 'void' && l.odds_american != null
      );
      let newOdds = null;
      if (activeLegs.length > 0) {
        const combinedDecimal = activeLegs.reduce((acc, l) => {
          const o = Number(l.odds_american);
          const dec = o > 0 ? (o / 100) + 1 : (100 / Math.abs(o)) + 1;
          return acc * dec;
        }, 1);
        newOdds = combinedDecimal >= 2
          ? Math.round((combinedDecimal - 1) * 100)
          : Math.round(-100 / (combinedDecimal - 1));
        await db.updateBetFields(betId, { odds_american: newOdds });
      }

      // Respond immediately — Discord update runs in background
      res.json({ success: true, newOdds });

      setImmediate(async () => {
        try {
          const updatedBet = await db.getBet(betId);
          const { AttachmentBuilder: ABEdit } = require('discord.js');
          const imgBuffer = await generateBetCardImage(updatedBet, null, null);
          if (bet.message_id && bet.channel_id) {
            try {
              const channel = await discordClient.channels.fetch(bet.channel_id);
              const message = await channel.messages.fetch(bet.message_id);
              const attachment = new ABEdit(imgBuffer, { name: 'bet-card.png' });
              const payload = { files: [attachment], embeds: [], attachments: [] };
              if (updatedBet.share_link) payload.content = buildContentWithLink('', updatedBet.share_link);
              await message.edit(payload);
            } catch (e) { console.warn('Could not update primary parlay message after leg edit:', e.message); }
          }
          if (bet.mirror_message_id && bet.mirror_channel_id) {
            try {
              const mirrorChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
              const mirrorMsg = await mirrorChannel.messages.fetch(bet.mirror_message_id);
              const mirrorAttachment = new ABEdit(imgBuffer, { name: 'bet-card.png' });
              const mirrorPayload = { files: [mirrorAttachment], embeds: [], attachments: [] };
              if (mirrorMsg.components?.length) mirrorPayload.components = mirrorMsg.components;
              if (updatedBet.share_link) mirrorPayload.content = buildContentWithLink('', updatedBet.share_link);
              await mirrorMsg.edit(mirrorPayload);
            } catch (e) { console.warn('Could not update mirror parlay leg edit:', e.message); }
          }
        } catch (e) { console.warn('[BG] Edit leg Discord update error:', e.message); }
      });
    } catch (err) {
      console.error('[API] Edit leg error:', err);
      res.status(500).json({ error: 'Failed to edit leg' });
    }
  });

  // Close a bet
  app.post('/api/bets/:betId/close', authMiddleware, async (req, res) => {
    try {
      const { betId } = req.params;
      const { status, resultNote, communityMessage, gifUrl, cashOutAmount } = req.body;

      if (!['win', 'loss', 'push', 'cashout'].includes(status)) {
        return res.status(400).json({ error: 'Status must be win, loss, push, or cashout' });
      }

      if (status === 'cashout') {
        const amt = parseFloat(cashOutAmount);
        if (!amt || amt < 0) return res.status(400).json({ error: 'Cash out requires a valid payout amount' });
      }

      const bet = await db.getBet(betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      // Allow admins to close others' bets
      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });
      if (bet.status !== 'open') return res.status(400).json({ error: 'Bet is already closed' });

      await db.closeBet(betId, status, resultNote || null, status === 'cashout' ? parseFloat(cashOutAmount) : null);

      // Close all parlay legs too if parlay
      if (bet.bet_type === 'parlay' && bet.parlay_legs) {
        for (const leg of bet.parlay_legs) {
          if (leg.status === 'open') {
            await db.updateParlayLegStatus(leg.id, status === 'cashout' ? 'void' : status);
          }
        }
      }

      // Respond immediately after DB is updated — all Discord/image work in background
      res.json({ success: true });

      setImmediate(async () => {
        try {
          // Delete mirror message
          if (bet.mirror_message_id && bet.mirror_channel_id) {
            try {
              const mirrorChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
              const mirrorMsg = await mirrorChannel.messages.fetch(bet.mirror_message_id);
              await mirrorMsg.delete();
              if (bet.mirror_scoreboard_msg_id) {
                try { const sbMsg = await mirrorChannel.messages.fetch(bet.mirror_scoreboard_msg_id); await sbMsg.delete(); } catch (e2) {}
              }
            } catch (e) { console.error('[BG] Mirror message delete error:', e.message); }
          }

          if (bet.id) { try { await scoreboardDb.endScoreboardsByBet(bet.id); } catch (e) {} }

          if (bet.message_id && bet.channel_id) {
            try {
              const channel = await discordClient.channels.fetch(bet.channel_id);
              const updatedBet = await db.getBet(betId);

              let bettorDisplayName = 'Unknown';
              try { const guild = discordClient.guilds.cache.get(bet.guild_id); if (guild) { const member = await fetchMember(guild, bet.discord_id); bettorDisplayName = member.displayName; } } catch (e) {}
              let closerDisplayName = req.user.displayName || req.user.username || 'Unknown';
              try { const guild = discordClient.guilds.cache.get(bet.guild_id); if (guild) { const member = await fetchMember(guild, req.user.discordId); closerDisplayName = member.displayName; } } catch (e) {}

              const resultEmoji = status === 'win' ? '✅' : status === 'loss' ? '❌' : status === 'cashout' ? '💸' : '🔄';
              const statusLabel = status === 'cashout' ? 'CASHED OUT' : status.toUpperCase();
              let content = `${resultEmoji} **${closerDisplayName}** closed a bet as **${statusLabel}**`;
              if (status === 'cashout' && cashOutAmount) content += ` (${parseFloat(cashOutAmount).toFixed(2)}u returned)`;
              if (communityMessage && communityMessage.trim()) content += `\n\n${communityMessage.trim()}`;
              if (gifUrl && gifUrl.trim()) content += `\n${gifUrl.trim()}`;

              const { AttachmentBuilder: ABClose } = require('discord.js');
              const imgBuffer = await generateBetCardImage(updatedBet, bettorDisplayName, null);
              const attachment = new ABClose(imgBuffer, { name: 'bet-card.png' });

              if (status === 'win' || status === 'cashout') {
                try { const oldMsg = await channel.messages.fetch(bet.message_id); await oldMsg.delete(); } catch (e) {}
                const newMsg = await channel.send({ content, files: [attachment] });
                await db.updateBetMessageId(betId, newMsg.id);
              } else {
                try {
                  const oldMsg = await channel.messages.fetch(bet.message_id);
                  await oldMsg.edit({ content, files: [attachment], embeds: [], components: [] });
                } catch (e) {
                  const newMsg = await channel.send({ content, files: [attachment] });
                  await db.updateBetMessageId(betId, newMsg.id);
                }
              }
            } catch (e) { console.error('[BG] Close bet Discord update error:', e.message); }
          }

          try {
            const roleManager = require('../services/roleManager');
            if (discordClient && bet.guild_id && bet.discord_id) {
              const guild = discordClient.guilds.cache.get(bet.guild_id);
              if (guild) roleManager.updateUserRoles(guild, bet.discord_id).catch(() => {});
            }
          } catch (e) {}
        } catch (e) { console.error('[BG] Close bet background error:', e.message); }
      });
    } catch (err) {
      console.error('[API] Close bet error:', err);
      res.status(500).json({ error: 'Failed to close bet' });
    }
  });

  // Reopen a closed bet (admin only)
  app.post('/api/bets/:betId/reopen', authMiddleware, async (req, res) => {
    try {
      const { betId } = req.params;
      const bet = await db.getBet(betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Only admins can reopen bets' });
      if (bet.status === 'open') return res.status(400).json({ error: 'Bet is already open' });

      await db.reopenBet(betId);

      // Reopen all parlay legs too
      if (bet.bet_type === 'parlay' && bet.parlay_legs) {
        for (const leg of bet.parlay_legs) {
          if (['win', 'loss', 'push', 'void', 'cashout'].includes(leg.status)) {
            await db.updateParlayLegStatus(leg.id, 'open');
          }
        }
      }

      // Update Discord message
      if (bet.message_id && bet.channel_id) {
        try {
          const channel = await discordClient.channels.fetch(bet.channel_id);
          const message = await channel.messages.fetch(bet.message_id);
          const updatedBet = await db.getBet(betId);
          const { AttachmentBuilder: ABReopen } = require('discord.js');
          const imgBuffer = await generateBetCardImage(updatedBet, null, null);
          const attachment = new ABReopen(imgBuffer, { name: 'bet-card.png' });
          await message.edit({ files: [attachment], embeds: [], attachments: [], components: [] });
        } catch (e) {}
      }

      res.json({ success: true });
    } catch (err) {
      console.error('[API] Reopen bet error:', err);
      res.status(500).json({ error: 'Failed to reopen bet' });
    }
  });

  // Get a single bet by ID
  app.get('/api/bets/:betId', authMiddleware, async (req, res) => {
    try {
      const bet = await db.getBet(req.params.betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });
      res.json(formatBetForApi(bet));
    } catch (err) {
      console.error('[API] Get bet error:', err);
      res.status(500).json({ error: 'Failed to fetch bet' });
    }
  });

  // Edit a bet
  app.patch('/api/bets/:betId', authMiddleware, async (req, res) => {
    try {
      const { betId } = req.params;
      const { oddsAmerican, units, pick, betNote, sport, wagerType, teamA, teamB,
              eventStartTime, playerName, propDescription, betCategory, spreadValue,
              shareLink, legs, period, fightRound, fightMethod, golfHole, golfRound, channelId: newChannelId } = req.body;

      const bet = await db.getBet(betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      // Allow admins to edit others' bets
      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });

      const fields = {};
      // Moving the bet to another channel: validate now, the card itself is moved after the response
      const movingChannel = !!newChannelId && newChannelId !== bet.channel_id;
      if (movingChannel) {
        const guild = discordClient?.guilds.cache.get(bet.guild_id);
        const target = guild?.channels.cache.get(newChannelId);
        const canPost = target && target.isTextBased() && !target.isThread() && !target.isVoiceBased()
          && !slipChannels.allSlipChannels().includes(target.id)
          && guild.members.me && target.permissionsFor(guild.members.me)?.has(['ViewChannel', 'SendMessages', 'AttachFiles']);
        if (!canPost) return res.status(400).json({ error: 'The bot cannot post in that channel' });
        fields.channel_id = newChannelId;
      }
      if (oddsAmerican !== undefined) fields.odds_american = parseInt(oddsAmerican);
      if (units !== undefined) fields.units = parseFloat(units);
      if (pick !== undefined) fields.pick = pick;
      if (betNote !== undefined) fields.bet_note = betNote;
      if (sport !== undefined) fields.sport = sport;
      if (wagerType !== undefined) fields.wager_type = wagerType;
      if (teamA !== undefined) fields.team_a = teamA;
      if (teamB !== undefined) fields.team_b = teamB;
      if (eventStartTime !== undefined) fields.event_start_time = eventStartTime || null;
      if (playerName !== undefined) fields.player_name = playerName;
      if (propDescription !== undefined) fields.prop_description = propDescription;
      if (betCategory !== undefined) fields.bet_category = betCategory;
      if (spreadValue !== undefined) fields.spread_value = spreadValue ? parseFloat(spreadValue) : null;
      if (shareLink !== undefined) fields.share_link = (typeof shareLink === 'string' ? shareLink.slice(0, 500) : shareLink) || null;
      if (period !== undefined) fields.period = period || 'full_game';
      if (fightRound !== undefined) fields.fight_round = fightRound ? parseInt(fightRound) : null;
      if (fightMethod !== undefined) fields.fight_method = fightMethod || null;
      if (golfHole !== undefined) fields.golf_hole = golfHole ? parseInt(golfHole) : null;
      if (golfRound !== undefined) fields.golf_round = golfRound ? parseInt(golfRound) : null;

      if (Object.keys(fields).length > 0) {
        // Reconstruct `pick` from edited field values + existing bet data
        const mergedBet = { ...bet, ...fields };
        const cat = mergedBet.bet_category || bet.bet_category;
        const wt = mergedBet.wager_type || bet.wager_type;
        const EDIT_PERIOD_LABELS = { '1st_half': '1H', '2nd_half': '2H', '1st_quarter': '1Q', '2nd_quarter': '2Q', '3rd_quarter': '3Q', '4th_quarter': '4Q', '1st_period': '1P', '2nd_period': '2P', '3rd_period': '3P', '1st_set': '1S', 'first_3': 'F3', 'first_5': 'F5', '1st_inning': '1st Inn', '2nd_inning': '2nd Inn', '3rd_inning': '3rd Inn', '4th_inning': '4th Inn', '5th_inning': '5th Inn' };
        const EDIT_FIGHT_METHOD_LABELS = { ko_tko: 'KO/TKO', submission: 'Sub', decision: 'Dec', unanimous_decision: 'UD', split_decision: 'SD', dq: 'DQ', points: 'Pts' };
        const editPeriod = mergedBet.period && mergedBet.period !== 'full_game' ? ` (${EDIT_PERIOD_LABELS[mergedBet.period] || mergedBet.period})` : '';
        if (cat === 'futures') {
          // pick comes pre-built from client for futures (market: selection)
          if (!fields.pick && bet.pick) fields.pick = bet.pick;
        } else if (cat === 'team_game') {
          const tA = mergedBet.team_a || '';
          if (wt === 'moneyline') fields.pick = `${tA} ML${editPeriod}`;
          else if (wt === 'spread') {
            const sv = parseFloat(mergedBet.spread_value || 0);
            fields.pick = `${tA} ${sv > 0 ? '+' : ''}${sv}${editPeriod}`;
          } else if (wt === 'total') {
            const sv = parseFloat(mergedBet.spread_value || 0);
            const ou = req.body.overUnder || (bet.pick?.includes('Under') ? 'Under' : 'Over');
            fields.pick = `${ou} ${Math.abs(sv)}${editPeriod}`;
          } else if (wt === 'team_total') {
            const sv = parseFloat(mergedBet.spread_value || 0);
            const ou = req.body.overUnder || (bet.pick?.includes('Under') ? 'Under' : 'Over');
            fields.pick = `${mergedBet.team_a || ''} ${ou} ${Math.abs(sv)}${editPeriod}`;
          } else if (wt === 'nrfi') {
            fields.pick = `NRFI ${mergedBet.team_a || ''} vs ${mergedBet.team_b || ''}`.trim();
          } else if (wt === 'yrfi') {
            fields.pick = `YRFI ${mergedBet.team_a || ''} vs ${mergedBet.team_b || ''}`.trim();
          } else if (wt === 'homerun') {
            const hrDir = req.body.overUnder || (bet.pick?.includes('No HR') ? 'No' : bet.pick?.includes('Yes HR') ? 'Yes' : 'Yes');
            if (hrDir === 'Yes' || hrDir === 'No') {
              fields.pick = `${hrDir} HR ${mergedBet.team_a || ''} vs ${mergedBet.team_b || ''}`.trim();
            } else {
              const sv = parseFloat(mergedBet.spread_value || 0);
              fields.pick = `${hrDir} ${Math.abs(sv)} HRs ${mergedBet.team_a || ''} vs ${mergedBet.team_b || ''}`.trim();
            }
          } else if (wt === 'double_chance') {
            fields.pick = `Double Chance: ${mergedBet.team_a || ''} or Draw`;
          } else if (wt === 'draw_no_bet') {
            fields.pick = `Draw No Bet: ${mergedBet.team_a || ''}`;
          } else if (wt === '2ball') {
            const rdTag = mergedBet.golf_round ? ` R${mergedBet.golf_round}` : '';
            const holeTag = mergedBet.golf_hole ? ` H${mergedBet.golf_hole}` : '';
            const isTie = mergedBet.team_a === 'Tie';
            fields.pick = isTie
              ? `2-Ball${rdTag}${holeTag}: Tie`.trim()
              : `2-Ball${rdTag}${holeTag}: ${mergedBet.team_a || ''} to beat ${mergedBet.team_b || ''}`.trim();
          } else if (wt === '3ball') {
            const rdTag = mergedBet.golf_round ? ` R${mergedBet.golf_round}` : '';
            const holeTag = mergedBet.golf_hole ? ` H${mergedBet.golf_hole}` : '';
            const isTie = mergedBet.team_a === 'Tie';
            fields.pick = isTie
              ? `3-Ball${rdTag}${holeTag}: Tie`.trim()
              : `3-Ball${rdTag}${holeTag}: ${mergedBet.team_a || ''} to win group`.trim();
          }
        } else if (cat === 'player_prop') {
          fields.pick = mergedBet.prop_description || mergedBet.pick || bet.pick;
        }
        // Append fight context
        if (['ufc', 'boxing'].includes(mergedBet.sport) && fields.pick) {
          const fParts = [];
          if (mergedBet.fight_round) fParts.push(`Rd ${mergedBet.fight_round}`);
          if (mergedBet.fight_method) fParts.push(EDIT_FIGHT_METHOD_LABELS[mergedBet.fight_method] || mergedBet.fight_method);
          if (fParts.length) fields.pick += ` (${fParts.join(', ')})`;
        }
        // Append golf context (only for non-2ball/3ball bets — those already include R/H tags in the pick string)
        if (mergedBet.sport?.startsWith('golf') && fields.pick && wt !== '2ball' && wt !== '3ball') {
          const gParts = [];
          if (mergedBet.golf_round) gParts.push(`R${mergedBet.golf_round}`);
          if (mergedBet.golf_hole) gParts.push(`Hole ${mergedBet.golf_hole}`);
          if (gParts.length) fields.pick += ` (${gParts.join(', ')})`;
        }

        // Re-resolve ESPN game ID if any game-identifying fields changed and the bet is not retro/futures
        const espnTriggerFields = ['sport', 'team_a', 'team_b', 'event_start_time'];
        const espnShouldResolve = !!req.body.espnGameId || espnTriggerFields.some(f => fields[f] !== undefined) || (!bet.espn_game_id && mergedBet.status === 'open');
        if (espnShouldResolve && mergedBet.bet_category !== 'futures' && !bet.is_retro && mergedBet.sport) {
          try {
            const resolved = await findBetGame(
              req.body.espnGameId, mergedBet.sport, mergedBet.team_a, mergedBet.team_b, mergedBet.event_start_time
            );
            if (resolved) fields.espn_game_id = resolved.gameId;
          } catch (e) {
            console.error('[ESPN] Edit bet game ID resolve error:', e.message);
          }
        }

        await db.updateBetFields(betId, fields);
      }

      // Update parlay legs if provided
      if (legs && Array.isArray(legs) && bet.bet_type === 'parlay') {
        for (const leg of legs) {
          if (!leg.id) continue;
          const legFields = {};
          if (leg.sport !== undefined) legFields.sport = leg.sport;
          if (leg.betCategory !== undefined) legFields.bet_category = leg.betCategory;
          if (leg.wagerType !== undefined) legFields.wager_type = leg.wagerType;
          if (leg.teamA !== undefined) legFields.team_a = leg.teamA;
          if (leg.teamB !== undefined) legFields.team_b = leg.teamB;
          if (leg.playerName !== undefined) legFields.player_name = leg.playerName;
          if (leg.propDescription !== undefined) legFields.prop_description = leg.propDescription;
          if (leg.oddsAmerican !== undefined) legFields.odds_american = leg.oddsAmerican ? parseInt(leg.oddsAmerican) : null;
          if (leg.spreadValue !== undefined) legFields.spread_value = leg.spreadValue ? parseFloat(leg.spreadValue) : null;
          if (leg.eventStartTime !== undefined) legFields.event_start_time = leg.eventStartTime || null;
          if (leg.period !== undefined) legFields.period = leg.period || 'full_game';
          if (leg.fightRound !== undefined) legFields.fight_round = leg.fightRound ? parseInt(leg.fightRound) : null;
          if (leg.fightMethod !== undefined) legFields.fight_method = leg.fightMethod || null;
          if (leg.golfHole !== undefined) legFields.golf_hole = leg.golfHole ? parseInt(leg.golfHole) : null;
          if (leg.golfRound !== undefined) legFields.golf_round = leg.golfRound ? parseInt(leg.golfRound) : null;

          // Reconstruct leg pick
          const lCat = leg.betCategory || 'team_game';
          const lWt = leg.wagerType || 'moneyline';
          const LEG_PERIOD_LABELS = { '1st_half': '1H', '2nd_half': '2H', '1st_quarter': '1Q', '2nd_quarter': '2Q', '3rd_quarter': '3Q', '4th_quarter': '4Q', '1st_period': '1P', '2nd_period': '2P', '3rd_period': '3P', '1st_set': '1S', 'first_3': 'F3', 'first_5': 'F5', '1st_inning': '1st Inn', '2nd_inning': '2nd Inn', '3rd_inning': '3rd Inn', '4th_inning': '4th Inn', '5th_inning': '5th Inn' };
          const LEG_FIGHT_LABELS = { ko_tko: 'KO/TKO', submission: 'Sub', decision: 'Dec', unanimous_decision: 'UD', split_decision: 'SD', dq: 'DQ', points: 'Pts' };
          const lPeriod = leg.period && leg.period !== 'full_game' ? ` (${LEG_PERIOD_LABELS[leg.period] || leg.period})` : '';
          if (lCat === 'futures') {
            // pick comes pre-built from client for futures legs
            if (leg.pick) legFields.pick = leg.pick;
          } else if (lCat === 'team_game') {
            const lTeamA = leg.teamA || '';
            if (lWt === 'moneyline') legFields.pick = `${lTeamA} ML${lPeriod}`;
            else if (lWt === 'spread') {
              const sv = parseFloat(leg.spreadValue || 0);
              legFields.pick = `${lTeamA} ${sv > 0 ? '+' : ''}${sv}${lPeriod}`;
            } else if (lWt === 'total') {
              const sv = parseFloat(leg.spreadValue || 0);
              legFields.pick = `${leg.overUnder || 'Over'} ${Math.abs(sv)}${lPeriod}`;
            } else if (lWt === 'team_total') {
              const sv = parseFloat(leg.spreadValue || 0);
              legFields.pick = `${lTeamA} ${leg.overUnder || 'Over'} ${Math.abs(sv)}${lPeriod}`;
            } else if (lWt === 'nrfi') {
              legFields.pick = `NRFI ${lTeamA} vs ${leg.teamB || ''}`.trim();
            } else if (lWt === 'yrfi') {
              legFields.pick = `YRFI ${lTeamA} vs ${leg.teamB || ''}`.trim();
            } else if (lWt === 'homerun') {
              const hrDir = leg.overUnder || 'Yes';
              if (hrDir === 'Yes' || hrDir === 'No') {
                legFields.pick = `${hrDir} HR ${lTeamA} vs ${leg.teamB || ''}`.trim();
              } else {
                const sv = parseFloat(leg.spreadValue || 0);
                legFields.pick = `${hrDir} ${Math.abs(sv)} HRs ${lTeamA} vs ${leg.teamB || ''}`.trim();
              }
            } else if (lWt === 'double_chance') {
              legFields.pick = `Double Chance: ${lTeamA} or Draw`;
            } else if (lWt === 'draw_no_bet') {
              legFields.pick = `Draw No Bet: ${lTeamA}`;
            }
          } else if (lCat === 'player_prop') {
            legFields.pick = leg.propDescription || '';
          }
          // Append fight context to leg pick
          if (['ufc', 'boxing'].includes(leg.sport) && legFields.pick) {
            const fParts = [];
            if (leg.fightRound) fParts.push(`Rd ${leg.fightRound}`);
            if (leg.fightMethod) fParts.push(LEG_FIGHT_LABELS[leg.fightMethod] || leg.fightMethod);
            if (fParts.length) legFields.pick += ` (${fParts.join(', ')})`;
          }
          // Append golf context to leg pick
          if (leg.sport?.startsWith('golf') && legFields.pick) {
            const gParts = [];
            if (leg.golfRound) gParts.push(`R${leg.golfRound}`);
            if (leg.golfHole) gParts.push(`Hole ${leg.golfHole}`);
            if (gParts.length) legFields.pick += ` (${gParts.join(', ')})`;
          }

          // Re-resolve ESPN game ID for this leg if game-identifying fields changed
          const legEspnTrigger = ['sport', 'team_a', 'team_b', 'event_start_time'].some(f => legFields[f] !== undefined);
          if (legEspnTrigger && (legFields.bet_category || leg.betCategory) !== 'futures' && !bet.is_retro && (legFields.sport || leg.sport)) {
            try {
              const lSport = legFields.sport || leg.sport;
              const lTeamA = legFields.team_a || leg.teamA || null;
              const lTeamB = leg.teamB || null;
              const lTime = legFields.event_start_time || leg.eventStartTime || null;
              const lResolved = await findBetGame(leg.espnGameId, lSport, lTeamA, lTeamB, lTime);
              if (lResolved) legFields.espn_game_id = lResolved.gameId;
            } catch (e) {
              console.error('[ESPN] Edit leg game ID resolve error:', e.message);
            }
          }

          if (Object.keys(legFields).length > 0) {
            await db.updateParlayLegFields(leg.id, legFields);
          }
        }
      }

      if (Object.keys(fields).length === 0 && (!legs || !Array.isArray(legs))) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      const updatedBet = await db.getBet(betId);

      // Respond immediately — Discord update runs in background
      res.json({ success: true, bet: formatBetForApi(updatedBet) });

      setImmediate(async () => {
        try {
          let moveDone = false;
          if (movingChannel) {
            // Post the card in the new channel first, then remove the original, so a failure never loses the card
            try {
              let name = req.user.displayName || req.user.username || 'Unknown';
              let avatar = req.user.avatar || null;
              const guild = discordClient.guilds.cache.get(updatedBet.guild_id);
              const member = guild ? await guild.members.fetch(updatedBet.discord_id).catch(() => null) : null;
              if (member) { name = member.displayName || member.user.username; avatar = member.user.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true }); }
              const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder: ABMove } = require('discord.js');
              const newChannel = await discordClient.channels.fetch(updatedBet.channel_id);
              const img = await generateBetCardImage(updatedBet, name, avatar);
              const pollRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`tailbet_yes_${updatedBet.id}`).setLabel('Yes').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`tailbet_no_${updatedBet.id}`).setLabel('No').setStyle(ButtonStyle.Danger),
              );
              const moved = await newChannel.send({
                files: [new ABMove(img, { name: 'bet-card.png' })],
                components: [pollRow],
                content: buildContentWithLink('Are You Tailing This Bet?', updatedBet.share_link),
              });
              await db.updateBetMessageId(updatedBet.id, moved.id);
              updatedBet.message_id = moved.id;
              moveDone = true;
              if (bet.message_id && bet.channel_id) {
                try {
                  const oldChannel = await discordClient.channels.fetch(bet.channel_id);
                  const oldMsg = await oldChannel.messages.fetch(bet.message_id);
                  await oldMsg.delete();
                } catch (e) { console.error('[BG] Edit bet: could not delete the card in the old channel:', e.message); }
              }
              // The open-slips card's Comment button links to the old message, so delete it and repost it with the new link
              if (updatedBet.mirror_channel_id || updatedBet.mirror_message_id) {
                try {
                  const mirrorChannelId = updatedBet.mirror_channel_id;
                  const mirrorChannel = await discordClient.channels.fetch(mirrorChannelId);
                  const mirrorPayload = {
                    files: [new ABMove(img, { name: 'bet-card.png' })],
                    components: [new ActionRowBuilder().addComponents(
                      new ButtonBuilder().setCustomId(`tailbet_yes_${updatedBet.id}`).setLabel('Tail').setStyle(ButtonStyle.Success),
                      new ButtonBuilder().setCustomId(`tailbet_no_${updatedBet.id}`).setLabel('Fade').setStyle(ButtonStyle.Danger),
                      new ButtonBuilder().setLabel('Comment').setStyle(ButtonStyle.Link).setURL(`https://discord.com/channels/${updatedBet.guild_id}/${updatedBet.channel_id}/${moved.id}`),
                    )],
                  };
                  if (updatedBet.share_link) mirrorPayload.content = buildContentWithLink('', updatedBet.share_link);
                  const newMirror = await mirrorChannel.send(mirrorPayload);
                  await db.updateBetMirrorMessageId(updatedBet.id, newMirror.id, mirrorChannelId);
                  if (updatedBet.mirror_message_id) {
                    const oldMirror = await mirrorChannel.messages.fetch(updatedBet.mirror_message_id).catch(() => null);
                    if (oldMirror) await oldMirror.delete().catch(() => {});
                  }
                  updatedBet.mirror_message_id = newMirror.id;
                } catch (e) { console.error('[BG] Edit bet: could not repost the open-slips card:', e.message); }
              }
              console.log(`[BG] Bet ${updatedBet.slip_number || updatedBet.id} moved to channel ${updatedBet.channel_id}`);
            } catch (e) {
              // Posting failed: put the bet back so the original card stays the live one
              console.error('[BG] Edit bet channel move failed, reverting:', e.message);
              try { await db.updateBetFields(updatedBet.id, { channel_id: bet.channel_id }); } catch (e2) { console.error('[BG] revert failed:', e2.message); }
              updatedBet.channel_id = bet.channel_id;
            }
          }

          if (updatedBet.message_id && updatedBet.channel_id && !moveDone) {
            try {
              // Resolve display name for the embed
              let embedName = req.user.displayName || req.user.username || 'Unknown';
              let embedAvatar = req.user.avatar || null;
              if (updatedBet.discord_id !== req.user.discordId && discordClient) {
                const guild = discordClient.guilds.cache.get(updatedBet.guild_id);
                if (guild) {
                  const member = await guild.members.fetch(updatedBet.discord_id).catch(() => null);
                  if (member) {
                    embedName = member.displayName || member.user.username;
                    embedAvatar = member.user.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true });
                  }
                }
              } else if (discordClient) {
                const dUser = await discordClient.users.fetch(req.user.discordId).catch(() => null);
                if (dUser) {
                  embedAvatar = dUser.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true });
                }
              }
              const channel = await discordClient.channels.fetch(updatedBet.channel_id);
              const message = await channel.messages.fetch(updatedBet.message_id);
              const { AttachmentBuilder: ABEdit } = require('discord.js');
              const imgBuffer = await generateBetCardImage(updatedBet, embedName, embedAvatar);
              const attachment = new ABEdit(imgBuffer, { name: 'bet-card.png' });
              const editPayload = { files: [attachment], embeds: [], attachments: [] };
              if (updatedBet.share_link) editPayload.content = buildContentWithLink('', updatedBet.share_link);
              else editPayload.content = '';
              await message.edit(editPayload);
            } catch (e) {
              console.error('[BG] Edit bet primary Discord update failed:', e.message);
            }
          }

          if (updatedBet.mirror_message_id && updatedBet.mirror_channel_id) {
            try {
              let mirrorName = req.user.displayName || req.user.username || 'Unknown';
              let mirrorAvatar = req.user.avatar || null;
              if (updatedBet.discord_id !== req.user.discordId && discordClient) {
                const guild = discordClient.guilds.cache.get(updatedBet.guild_id);
                if (guild) {
                  const member = await guild.members.fetch(updatedBet.discord_id).catch(() => null);
                  if (member) {
                    mirrorName = member.displayName || member.user.username;
                    mirrorAvatar = member.user.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true });
                  }
                }
              } else if (discordClient) {
                const dUser = await discordClient.users.fetch(req.user.discordId).catch(() => null);
                if (dUser) {
                  mirrorAvatar = dUser.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true });
                }
              }
              const mirrorChannel = await discordClient.channels.fetch(updatedBet.mirror_channel_id);
              const mirrorMsg = await mirrorChannel.messages.fetch(updatedBet.mirror_message_id);
              const { AttachmentBuilder: ABMirrorEdit } = require('discord.js');
              const mirrorImgBuffer = await generateBetCardImage(updatedBet, mirrorName, mirrorAvatar);
              const mirrorAttachment = new ABMirrorEdit(mirrorImgBuffer, { name: 'bet-card.png' });
              const mirrorEditPayload = { files: [mirrorAttachment], embeds: [], attachments: [] };
              if (mirrorMsg.components?.length) mirrorEditPayload.components = mirrorMsg.components;
              if (updatedBet.share_link) mirrorEditPayload.content = buildContentWithLink('', updatedBet.share_link);
              else mirrorEditPayload.content = '';
              await mirrorMsg.edit(mirrorEditPayload);
            } catch (e) {
              console.error('[BG] Edit bet mirror Discord update failed:', e.message);
            }
          }
        } catch (e) { console.error('[BG] Edit bet background error:', e.message); }
      });
    } catch (err) {
      console.error('[API] Edit bet error:', err);
      res.status(500).json({ error: 'Failed to edit bet' });
    }
  });

  // Delete a bet
  app.delete('/api/bets/:betId', authMiddleware, async (req, res) => {
    try {
      const { betId } = req.params;

      const bet = await db.getBet(betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      // Allow admins to delete others' bets
      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });

      // Delete Discord message
      if (bet.message_id && bet.channel_id) {
        try {
          const channel = await discordClient.channels.fetch(bet.channel_id);
          const message = await channel.messages.fetch(bet.message_id);
          await message.delete();
        } catch (e) {}
      }

      // Delete mirror message from open bets channel
      if (bet.mirror_message_id && bet.mirror_channel_id) {
        try {
          const mirrorChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
          const mirrorMsg = await mirrorChannel.messages.fetch(bet.mirror_message_id);
          await mirrorMsg.delete();

          // Also delete scoreboard placeholder
          if (bet.mirror_scoreboard_msg_id) {
            try {
              const sbMsg = await mirrorChannel.messages.fetch(bet.mirror_scoreboard_msg_id);
              await sbMsg.delete();
            } catch (e2) {}
          }
        } catch (e) {}
      }

      // End any active scoreboard for this bet
      try {
        await scoreboardDb.endScoreboardsByBet(betId);
      } catch (e) {}

      await db.deleteBet(betId, req.user.discordId, admin);
      res.json({ success: true });
    } catch (err) {
      console.error('[API] Delete bet error:', err);
      res.status(500).json({ error: 'Failed to delete bet' });
    }
  });

  // ─── GIPHY Search Proxy ───
  const GIPHY_API_KEY = process.env.GIPHY_API_KEY;
  const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

  app.get('/api/giphy-search', authMiddleware, apiLimiter, async (req, res) => {
    try {
      if (!GIPHY_API_KEY) {
        return res.status(503).json({ error: 'GIPHY not configured', results: [] });
      }
      const q = (req.query.q || '').trim();
      if (!q) return res.json({ results: [] });

      const url = `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(GIPHY_API_KEY)}&q=${encodeURIComponent(q)}&limit=20&rating=r`;
      const response = await fetch(url);
      const data = await response.json();

      const results = (data.data || []).map(g => ({
        url: g.images?.original?.url || g.url,
        preview: g.images?.fixed_width?.url || g.images?.fixed_width_small?.url,
        title: g.title,
      }));
      res.json({ results });
    } catch (err) {
      console.error('[API] GIPHY search error:', err);
      res.status(500).json({ error: 'GIPHY search failed', results: [] });
    }
  });

  // ─── Share to Discord API ───

  // ─── OCR Bet Slip (OpenAI Vision) ───
  const ocrJsonParser = express.json({ limit: '20mb' });

  app.post('/api/ocr-slip', authMiddleware, ocrJsonParser, postLimiter, async (req, res) => {
    try {
      if (!OPENAI_API_KEY) {
        return res.status(503).json({ error: 'OCR not configured. OPENAI_API_KEY missing.' });
      }

      const { imageData, imageDatas } = req.body;
      const images = imageDatas || (imageData ? [imageData] : []);
      if (!images.length) return res.status(400).json({ error: 'No image data provided' });

      const validSports = ['nfl','nba','mlb','nhl','ncaa_football','ncaa_mbb','ncaa_wbb','mls','epl','la_liga','serie_a','bundesliga','ligue_1','ucl','liga_mx','eredivisie','primeira_liga','world_cup','europa_league','ufc','boxing','tennis_atp','tennis_wta','tennis_gs','golf_pga','golf_liv','golf_dp','golf_lpga','golf_champions','kbo','npb','cpbl','nbl','fiba','gleague','saudi_bball','japan_bball','korea_bball','mex_baseball','dr_baseball','pr_baseball','ven_baseball','nascar','f1','wnba','rugby','cricket','olympics','cfl','xfl','afl','darts','table_tennis','esports','other'];

      const prompt = `You are an expert at reading sports betting slips/screenshots from sportsbooks like DraftKings, FanDuel, BetMGM, Caesars, Kalshi, ESPN Bet, etc.

Analyze this bet slip image and extract the bet details. Return a JSON object with this exact structure:

For a SINGLE bet:
{
  "betType": "single",
  "sport": "<one of: ${validSports.join(', ')}>",
  "betCategory": "<one of: team_game, player_prop, futures, mlb_live>",
  "wagerType": "<one of: moneyline, spread, total, team_total, prop, futures, nrfi, yrfi, double_chance, draw_no_bet, mlb_live, 2ball, 3ball>",
  "teamA": "<your pick — for team sports: the team you are backing. For golf player props: MUST equal playerName (the player whose stat you bet on).>",
  "teamB": "<opponent — for team sports: the opposing team. For golf player props: the groupmate/opponent shown in the matchup context.>",
  "spreadValue": "<spread or total line value like -1.5, 220.5, or null>",
  "overUnder": "<Over or Under or null>",
  "playerName": "<For player props: the athlete whose stat is wagered. CRITICAL for golf round score props: this is the player whose stroke total you are betting on — look at the SELECTED BET ROW (the one with the odds value), NOT the matchup header. The player name in the selected row is playerName.>",
  "propDescription": "<For golf round score/stroke props: MUST start with the player name, e.g. 'Shane Lowry Under 71.5 Round Score - Round 1'. This makes the player unambiguous. For all other props: full prop like 'Over 25.5 Points'.>",
  "futuresMarket": "<market name or null>",
  "futuresSelection": "<selection or null>",
  "oddsAmerican": "<American odds like -110, +150>",
  "wagerAmount": "<dollar wager/stake amount as a number, or null if not visible>",
  "eventStartTime": "<game date and time in format like 'Thu Mar 5 7:00 PM ET', or null>",
  "period": "<one of: full_game, 1st_half, 2nd_half, 1st_quarter, 2nd_quarter, 3rd_quarter, 4th_quarter, 1st_period, 2nd_period, 3rd_period, 1st_set, first_5, 1st_inning, 2nd_inning, 3rd_inning, 4th_inning, 5th_inning — default full_game>",
  "fightRound": "<round number 1-12 for UFC/Boxing bets, or null>",
  "fightMethod": "<one of: ko_tko, submission, decision, unanimous_decision, split_decision, dq, points — or null>",
  "golfRound": "<tournament round 1-4 for golf bets, or null>",
  "golfHole": "<hole number 1-18 for golf bets, or null>",
  "matchPlayerA": "<for 2ball/3ball: the FIRST player/partner in the side you're betting ON, or null>",
  "matchPlayerA2": "<for 2ball team format (e.g. Zurich): second player in the backed group, or null>",
  "matchPlayerB": "<for 2ball/3ball: opponent player 1, or null>",
  "matchPlayerB2": "<for 2ball team format: second player in the opponent group, or null>",
  "matchPlayerC": "<for 3ball: the third player in the group, or null>",
  "mlbLiveType": "<one of: next_pitch, at_bat, inning, pitch — only for mlb_live bets, null otherwise>",
  "nextPitchOutcome": "<one of: Strike/Foul, Ball/HBP, In Play — for next_pitch bets, or null>",
  "batterName": "<batter name for next_pitch bets, or null>",
  "npAbNumber": "<which at-bat number the pitch is in (1-10) — for next_pitch bets, or null>",
  "npPitchNumber": "<which pitch within that at-bat (1-30) — for next_pitch bets, or null>",
  "abNumber": "<at-bat number 1-10 or null>",
  "abMarket": "<one of: pitch_count, pitch_count_exact, exact_outcome, on_base — or null>",
  "abDirection": "<Over or Under — for pitch count O/U bets, or null>",
  "abLine": "<pitch count line like 4.5, or null>",
  "pitchCountExact": "<one of: 1, 2, 3, 4, 5, 6, 7+ — for pitch count exact bets, or null>",
  "exactOutcome": "<one of: In Play Out, Strikeout, Single, Walk/HBP, Double, Home Run, Reach on Error, Triple — or null>",
  "onBase": "<Yes or No — or null>",
  "inningNumber": "<inning number 1-15 or null>",
  "inningMarket": "<one of: runs, hits, home_run — or null>",
  "inningDirection": "<Over or Under — for inning runs/hits bets, or null>",
  "inningLine": "<line value like 0.5, or null>",
  "inningHomeRun": "<Yes or No — or null>",
  "pitcherName": "<pitcher name — for pitch-by-pitch bets, or null>",
  "pitchNumber": "<pitch number in game for this pitcher, or null>",
  "pitchMph": "<MPH line like 95, or null>",
  "pitchDirection": "<Faster or Slower — or null>",
  "mlbPlayerName": "<batter name for at-bat bets, or null>"
}

For a PARLAY (multiple legs):
{
  "betType": "parlay",
  "oddsAmerican": "<total parlay odds in American format>",
  "wagerAmount": "<dollar wager/stake amount as a number, or null if not visible>",
  "legs": [
    {
      "sport": "<sport value>",
      "betCategory": "<team_game, player_prop, futures, or mlb_live>",
      "wagerType": "<moneyline, spread, total, team_total, prop, futures, nrfi, yrfi, double_chance, draw_no_bet, mlb_live, 2ball, or 3ball>",
      "teamA": "<pick team or null>",
      "teamB": "<opponent or null>",
      "spreadValue": "<spread/line or null>",
      "overUnder": "<Over or Under or null>",
      "playerName": "<For player props: the athlete whose stat is wagered. CRITICAL for golf round score props: look at the SELECTED BET ROW with the odds, NOT the matchup header. That player is playerName.>",
      "propDescription": "<For golf round score/stroke props: MUST start with the player name, e.g. 'Shane Lowry Under 71.5 Round Score - Round 1'. For all other props: exact prop text.>",
      "futuresMarket": "<market or null>",
      "futuresSelection": "<selection or null>",
      "eventStartTime": "<game date and time in format like 'Thu Mar 5 7:00 PM ET', or null>",
      "period": "<period value — default full_game>",
      "fightRound": "<round number or null>",
      "fightMethod": "<method value or null>",
      "golfRound": "<round 1-4 or null>",
      "golfHole": "<hole 1-18 or null>",
      "matchPlayerA": "<2ball/3ball: player in the backed side (member 1), or null>",
      "matchPlayerA2": "<2ball team: second player in backed group, or null>",
      "matchPlayerB": "<2ball/3ball: opponent player 1, or null>",
      "matchPlayerB2": "<2ball team: second player in opponent group, or null>",
      "matchPlayerC": "<3ball: third player, or null>",
      "mlbLiveType": "<next_pitch, at_bat, inning, or pitch — only for mlb_live legs, null otherwise>",
      "nextPitchOutcome": "<Strike/Foul, Ball/HBP, or In Play — or null>",
      "batterName": "<batter name for next_pitch bets, or null>",
      "npAbNumber": "<which at-bat number the pitch is in — or null>",
      "npPitchNumber": "<which pitch within that at-bat — or null>",
      "abNumber": "<at-bat number or null>",
      "abMarket": "<pitch_count, pitch_count_exact, exact_outcome, on_base — or null>",
      "abDirection": "<Over or Under or null>",
      "abLine": "<pitch count line or null>",
      "pitchCountExact": "<1, 2, 3, 4, 5, 6, or 7+ — or null>",
      "exactOutcome": "<exact AB outcome or null>",
      "onBase": "<Yes or No or null>",
      "inningNumber": "<inning number or null>",
      "inningMarket": "<runs, hits, home_run — or null>",
      "inningDirection": "<Over or Under or null>",
      "inningLine": "<line value or null>",
      "inningHomeRun": "<Yes or No or null>",
      "pitcherName": "<pitcher name or null>",
      "pitchNumber": "<pitch number or null>",
      "pitchMph": "<MPH line or null>",
      "pitchDirection": "<Faster or Slower or null>",
      "mlbPlayerName": "<batter name or null>"
    }
  ]
}

Rules:
- American odds: negative for favorites (e.g. -110), positive for underdogs (e.g. +150)
- If odds shown are decimal, convert to American format
- For spreads, include the +/- sign (e.g. "-3.5", "+7")
- For over/under, set overUnder to "Over" or "Under" and put the line number in spreadValue
- TEAM NAMES: Always use the full official team name including city and nickname as it appears on the slip. Use the longest form visible — "Oklahoma City Thunder" is better than "OKC Thunder" which is better than "OKC". Read every part of the slip (matchup header, game title, team row) to find full names. If only an abbreviation is visible (e.g. "LAL", "NYK", "NE") use it as-is — do not invent a name that wasn't on the slip.
- BOTH TEAMS ALWAYS REQUIRED: For EVERY bet type — moneyline, spread, total, team_total, nrfi, yrfi, homerun, double_chance, draw_no_bet, prop — you MUST extract BOTH teamA and teamB from the matchup. Look at the full game header, surrounding context, or any visible matchup line on the slip. teamB should NEVER be null when two teams are playing. The only exceptions are futures (teamB is legitimately null) and golf 2ball/3ball (use matchPlayerB instead).
- For over/under and total bets, ALWAYS include teamA and teamB from the game the total belongs to. Look at the matchup header above the bet (e.g. "OKC Thunder @ DET Pistons") and use those teams. Never leave teamA/teamB null for total bets.
- In parlays, if a total/over-under leg appears under the same game header as a moneyline or spread leg, use that game's teams for the total leg too.
- For player props, set betCategory to "player_prop", wagerType to "prop"
- For player props, keep the EXACT prop description as shown on the slip. If the slip says "10+ Rebounds", use "10+ Rebounds" as propDescription (do NOT convert to "Over 10 Rebounds"). If it says "Over 25.5 Points", keep it as "Over 25.5 Points". Preserve the original format.
- For player props, ALWAYS include teamA and teamB from the game the player is in. Look at the matchup header (e.g. "NYK Knicks @ MIL Bucks") and fill in both teams. Never leave teamA/teamB null for player props. EXCEPTION — GOLF player props (round score, birdies, etc.): teamA MUST always be the player the bet is ON (same as playerName). teamB is the groupmate/opponent shown on the slip. Never put the opponent in teamA for a golf player prop — the player being bet on is always teamA.
- For over/under totals (team_game with wagerType "total"), the spreadValue should always end in .5 (e.g. 220.5, 45.5). If the line is a whole number, add .5.
- TEAM TOTALS: If the bet is on a single team's score (e.g. "Duke Over 71.5", "Lakers Under 108.5", "Team Total Over 112.5"), use wagerType "team_total" (NOT "total"). Set teamA to the team whose score is being bet on. The overUnder and spreadValue work the same as regular totals. Team totals typically have lower lines than game totals (e.g. 71.5 for a team vs 141.5 for the full game).
- NRFI/YRFI (Baseball): If the bet is "No Run First Inning", "NRFI", or a 1st Inning total with a line of exactly 0.5 (e.g. "1st Inning Under 0.5", "F1 Under 0.5"), set wagerType to "nrfi" and betCategory to "team_game". If it's "Yes Run First Inning", "YRFI", or "1st Inning Over 0.5", set wagerType to "yrfi" and betCategory to "team_game". Set teamA and teamB to the two teams in the matchup. No spreadValue or overUnder needed for nrfi/yrfi. IMPORTANT: a 1st inning line of 0.5 always maps to nrfi (Under) or yrfi (Over) — do NOT use wagerType "total" for these. A 1st inning line of 1.5 or higher is a regular "total" with period "1st_inning", overUnder, and spreadValue set normally.
- HOME RUN BETS (Baseball): If the bet is "Yes HR", "No HR", "Over/Under X.5 Home Runs" for a game, set wagerType to "homerun", betCategory to "team_game", and set teamA and teamB. For Yes/No bets, set overUnder to "Yes" or "No". For Over/Under HR line bets, set overUnder to "Over" or "Under" and spreadValue to the line (e.g. "1.5"). Note: "To Hit a Home Run" for a specific player is a player prop, NOT a homerun wager type.
- BASEBALL INNINGS: For bets on specific innings (e.g. "1st Inning Over 0.5", "First 5 Innings", "First 3 Innings"), use the appropriate period value: "first_3" for First 3 Innings (F3), "first_5" for First 5 Innings (F5), "1st_inning" through "5th_inning" for individual innings. Strikeout props, home run props, and hit props for baseball are player props — use betCategory "player_prop" and wagerType "prop".
- SOCCER BETS: "Double Chance" (e.g. "Team A or Draw", "1X", "X2") use wagerType "double_chance". Set teamA to the specific TEAM you are backing (never "Draw" — Draw is not a team). Set teamB to the opponent team. Both teamA and teamB are REQUIRED for double_chance so ESPN can find the game. "Draw No Bet" use wagerType "draw_no_bet" with teamA as the team you're backing and teamB as the opponent. For 3-way moneyline where you bet on a draw, use wagerType "moneyline" with teamA set to "Draw" and teamB as either team in the match. All soccer props (goals, assists, shots) use betCategory "player_prop", wagerType "prop".
- HOCKEY BETS: Anytime goal scorer, first goal scorer, multiple goals, assists, saves, shots on goal, and points are all player props — use betCategory "player_prop" and wagerType "prop". Keep the prop description exactly as shown on the slip.
- COMBO PROPS: For combination stat props like "PTS+REB+AST", "PTS+REB", "REB+AST", "Hits+Runs+RBIs", keep the full stat combo in propDescription (e.g. "Over 45.5 PTS+REB+AST"). These are player props.
- For futures, set betCategory to "futures", wagerType to "futures"
- FUTURES MARKET: For futuresMarket, ALWAYS include the event/tournament/league name along with the market type. Examples: "Masters Outright Winner" (not just "Outright Winner"), "Stanley Cup Winner", "Super Bowl LX Winner", "NBA Championship Winner", "AL MVP", "NL Cy Young". The futuresMarket should make it clear WHAT the bet is about without needing any other context.
- teamA should be the team/side being bet ON (the pick). For totals, teamA is the first-listed team in the matchup.
- If you can detect the wager/stake amount in dollars, put it in wagerAmount (just the number, no $ sign)
- If the slip has multiple bets/legs, return as parlay
- Map the sport to the closest value from the valid sports list. Getting the sport EXACTLY right is critical — it determines which ESPN scoreboard is searched. Use team/league names, sportsbook labels, and any visible league logos or headers to confirm the correct sport. When in doubt between two similar sports (e.g. nba vs ncaa_mbb), look for "NBA" or "College" labels on the slip.
- For eventStartTime, ALWAYS format as "Day Mon DD H:MM AM/PM ET" (e.g. "Thu Mar 5 7:00 PM ET"). Look everywhere on the slip for the game date and time — it often appears in small text near the matchup header, team names, or at the top of each leg. If only a time is visible (e.g. "7:00 PM"), assume today's date and use the full format. If a date is visible but no time, still include the date with a best-guess time if any hint is visible. If truly nothing is visible, use null. Accurate dates are important for matching the bet to the correct ESPN game.
- IMPORTANT: Today is ${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })}. Games on betting slips are almost always within the next 1-7 days from today. Use the CURRENT month and year when constructing dates. Do NOT guess old or future months — the event is happening very soon.
- PERIOD DETECTION: If the bet is for a specific half, quarter, period, or inning (e.g. "1st Half Over 110.5", "3rd Period ML", "1Q Spread -2.5", "First 5 Innings Over 4.5", "1st Inning Under 0.5"), set the period field accordingly. Look for indicators like "1H", "2H", "1st Half", "2nd Half", "1Q", "2Q", "3Q", "4Q", "1st Quarter", "1st Period", "2P", "3P", "1st Set", "F5", "First 5", "1st Inning", "2nd Inning", etc. Default to "full_game" if no period is specified.
- FIGHT BETS (UFC/Boxing): If the bet mentions a specific round (e.g. "Round 3", "Rd 1-2", "goes the distance"), extract fightRound as the round number. If a method of victory is specified (e.g. "by KO/TKO", "by Submission", "by Decision", "by Points"), set fightMethod to the matching value (ko_tko, submission, decision, unanimous_decision, split_decision, dq, points).
- GOLF BETS: If the bet involves a specific hole (e.g. "Hole 4 Birdie", "Hole-in-one #7"), extract golfHole. If it mentions a specific tournament round (e.g. "Round 1", "R3"), extract golfRound. Common golf props include birdies, eagles, bogeys, hole-in-one on specific holes/rounds, and round score Over/Under. For round score props and all golf player props: teamA = the player being bet ON (same as playerName), teamB = the groupmate/opponent. The bet subject always goes in teamA — never let the order players appear on the slip determine which is teamA. CRITICAL: For golf round score props, propDescription MUST start with the player name whose stat is wagered, e.g. if the bet is "Shane Lowry Under 71.5 Strokes - Round 1" then propDescription = "Shane Lowry Under 71.5 Round Score - Round 1", playerName = "Shane Lowry", teamA = "Shane Lowry", teamB = "Keegan Bradley". Never use the matchup header order — use the SELECTED BET ROW to determine who the bet is on.
- GOLF 2-BALL BETS (head-to-head matchup): If the bet is a "2 Ball", "2-Ball", "Golf H2H", "Tournament Matchup", or "Player vs Player" bet in golf, use betCategory "team_game" and wagerType "2ball". Set teamA to the name of the player/group you are betting ON (your pick), teamB to the opponent player/group name. CRITICALLY: also extract the individual player names — set matchPlayerA to the first player on your picked side, matchPlayerA2 to their partner (only for team formats like Zurich Classic where each "side" has 2 players), matchPlayerB to the first opponent player, matchPlayerB2 to the opponent's partner (team format). For standard singles 2-ball (Player A vs Player B), matchPlayerA = teamA and matchPlayerB = teamB, with matchPlayerA2 and matchPlayerB2 null. Set golfRound to the tournament round if specified.
- GOLF 3-BALL BETS: If the bet is a "3 Ball", "3-Ball", "Three Ball", "Three-Ball", "3-Way", or "3 Way" golf matchup with exactly three players listed in the same group, use betCategory "team_game" and wagerType "3ball". Set teamA to the player you are betting to win, teamB to the second player. Extract matchPlayerA (your pick), matchPlayerB (opponent 2), matchPlayerC (opponent 3). Set golfRound if specified.
- GOLF TIE BETS: ONLY applies when the sport is golf AND the wager is a 2ball or 3ball matchup. If the specific pick on the slip is wagering that all players in the group will tie (finish with the same score) — labels like "Tie", "Dead Heat", "Both Same Score", or "Tie - All Players Same Score" — set teamA to the exact string "Tie". Do NOT use this rule for soccer draws, money line pushes, or any non-golf bet. Do NOT confuse a soccer "Draw" or any standard "Push" with a golf tie bet.
- ZURICH CLASSIC TEAM FORMAT: The Zurich Classic is played as 2-player teams. A 2-ball bet here means Team A (Player1 + Player2) vs Team B (Player3 + Player4). Identify all four player names from the slip. teamA = "Player1 / Player2" (the team you're backing), teamB = "Player3 / Player4". Set matchPlayerA = Player1, matchPlayerA2 = Player2, matchPlayerB = Player3, matchPlayerB2 = Player4.
- MLB LIVE / AT BAT BETS: These are live in-game MLB bets on specific at-bats, innings, or pitches. Use betCategory "mlb_live" and wagerType "mlb_live" for ALL of these. Set sport to "mlb". There are 4 sub-types:
  1. NEXT PITCH (mlbLiveType "next_pitch"): Bets on the outcome of the very next pitch. DraftKings slips show the specific at-bat and pitch number (e.g. "At Bat 3, Pitch 2 — Next Pitch Result: Strike"). Set pitcherName, batterName, nextPitchOutcome to one of: "Strike/Foul", "Ball/HBP", "In Play". CRITICALLY: also extract npAbNumber (which at-bat number this pitch is in, e.g. 3) and npPitchNumber (which pitch within that AB, e.g. 2). These are REQUIRED for tracking.
  2. AT BAT BETS (mlbLiveType "at_bat"): Bets on a specific player's Nth at-bat in a game. Examples: "Ohtani 2nd AB Over 4.5 Pitches", "Judge 1st AB - Strikeout", "Soto 3rd AB to reach base". Set abNumber (1-10), mlbPlayerName to the batter, and:
     - Pitch Count O/U: Set abMarket "pitch_count", abDirection "Over"/"Under", abLine to the line (e.g. "4.5")
     - Pitch Count Exact: Set abMarket "pitch_count_exact", pitchCountExact to the exact count ("1", "2", "3", "4", "5", "6", or "7+")
     - Plate Appearance Exact: Set abMarket "exact_outcome", exactOutcome to the predicted result (In Play Out, Strikeout, Single, Walk/HBP, Double, Home Run, Reach on Error, Triple)
     - On Base: Set abMarket "on_base", onBase "Yes"/"No"
  3. INNING BETS (mlbLiveType "inning"): Bets on a specific inning's stats. Examples: "3rd Inning Over 0.5 Runs", "5th Inning HR Yes", "Inning 2 Under 1.5 Hits". Set inningNumber (1-15), and:
     - Runs O/U: Set inningMarket "runs", inningDirection "Over"/"Under", inningLine to the line
     - Hits O/U: Set inningMarket "hits", inningDirection "Over"/"Under", inningLine to the line
     - Home Run Yes/No: Set inningMarket "home_run", inningHomeRun "Yes"/"No"
  4. PITCH BY PITCH (mlbLiveType "pitch"): Bets on a specific pitch's velocity. Examples: "Gerrit Cole Pitch #45 Faster than 96 MPH", "Next pitch Over 92 MPH". Set pitcherName, pitchNumber, pitchMph, pitchDirection "Faster"/"Slower".
  - IMPORTANT: Do NOT confuse at-bat bets with regular player props. If the bet mentions a specific at-bat number (1st AB, 2nd AB, etc.), a specific inning for runs/hits/HR, or a specific pitch number/velocity, it is an mlb_live bet. Regular strikeout props, hit props, and HR props for a FULL GAME are still player_prop/prop.
  - ALWAYS set teamA and teamB for mlb_live bets from the matchup visible on the slip.
${PREDICTION_PROMPT}
- Return ONLY valid JSON, no markdown or explanation
- COUNT THE LEGS FIRST: put a top-level "legCount" (integer) in the JSON = the number of picks/legs on the slip. Read it from a header such as "13 Pick Parlay" if shown, otherwise count every row from top to bottom. Then list EVERY one of them in "legs" (the legs array must have exactly legCount entries). Never stop early or skip rows, even on long slips.
- KEEP THE JSON SHORT: leave out every field whose value is null (do not write "field": null). Only include fields that have a real value. This matters most for parlays with many legs.`;

      // Process each image through OpenAI Vision
      const results = [];
      for (const imgData of images) {
        // Ask up to 3 times: retry when the answer is cut off, or when a parlay comes back with fewer legs than the slip shows
        let parsed = null, extra = '', shortBy = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const oaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${OPENAI_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: 'gpt-4o',
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: prompt + extra },
                    { type: 'image_url', image_url: { url: imgData, detail: 'high' } },
                  ],
                },
              ],
              max_tokens: 12000,
              temperature: 0.1,
            }),
          });

          const oaiData = await oaiRes.json();

          if (oaiData.error) {
            console.error('[API] OpenAI error:', oaiData.error);
            return res.status(500).json({ error: 'AI analysis failed: ' + (oaiData.error.message || 'Unknown error') });
          }

          const content = oaiData.choices?.[0]?.message?.content;
          if (!content) {
            return res.status(500).json({ error: 'No response from AI' });
          }
          if (oaiData.choices?.[0]?.finish_reason === 'length') {
            console.error('[API] OCR response was cut off (too many legs for the token limit)');
          }

          // Parse JSON from response (strip markdown code fences if present)
          let p;
          try {
            const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
            p = JSON.parse(jsonStr);
          } catch (e) {
            console.error('[API] Failed to parse OCR response:', content);
            if (attempt < 2) { extra = '\n\nYour last answer was not valid JSON (it may have been cut off). Answer again, keeping every leg as short as possible.'; continue; }
            if (parsed) break;
            return res.status(500).json({ error: 'Could not parse bet details from image. Try a clearer screenshot.' });
          }

          const want = parseInt(p.legCount), got = Array.isArray(p.legs) ? p.legs.length : 0;
          if (!parsed || got > (Array.isArray(parsed.legs) ? parsed.legs.length : 0)) parsed = p;
          if (p.betType === 'parlay' && want > got) {
            console.error(`[API] OCR read ${got} of ${want} legs (attempt ${attempt + 1})`);
            extra = `\n\nIMPORTANT: your last answer listed ${got} legs but the slip has ${want}. List all ${want} legs, one per row on the slip, in order from top to bottom.`;
            continue;
          }
          shortBy = null;
          break;
        }
        {
          const want = parseInt(parsed.legCount), got = Array.isArray(parsed.legs) ? parsed.legs.length : 0;
          if (parsed.betType === 'parlay' && want > got) shortBy = { want, got };
        }
        if (shortBy) parsed.warnings = [...(parsed.warnings || []), `The slip shows ${shortBy.want} legs but only ${shortBy.got} were read. Check the legs and add the missing ones before submitting.`];

        results.push(parsed);
      }

      // Post-process: fix obviously wrong dates from OCR hallucinations
      const fixEventDate = (timeStr) => {
        if (!timeStr) return timeStr;
        // Parse "Day Mon DD H:MM AM/PM TZ" format
        const dateRx = /^(\w{3})\s+(\w{3})\s+(\d{1,2})\s+(.+)$/;
        const m = timeStr.match(dateRx);
        if (!m) return timeStr;

        const [, dayName, monthStr, dayNum, rest] = m;
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const parsedMonth = months.indexOf(monthStr);
        if (parsedMonth === -1) return timeStr;

        const now = new Date();
        const currentMonth = now.getMonth(); // 0-based

        // If the OCR date is more than 2 months away from now, it's likely wrong
        // Replace with current month and recalculate the day-of-week
        const monthDiff = Math.abs(parsedMonth - currentMonth);
        if (monthDiff > 2 && monthDiff < 10) {
          // Use current month/year, keep the day number and time
          const correctedDate = new Date(now.getFullYear(), currentMonth, parseInt(dayNum));
          const correctedDayName = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][correctedDate.getDay()];
          const correctedMonth = months[currentMonth];
          const fixed = `${correctedDayName} ${correctedMonth} ${dayNum} ${rest}`;
          console.log(`[OCR] Fixed hallucinated date: "${timeStr}" → "${fixed}"`);
          return fixed;
        }
        return timeStr;
      };

      for (const result of results) {
        if (result.eventStartTime) result.eventStartTime = fixEventDate(result.eventStartTime);
        if (result.legs) {
          for (const leg of result.legs) {
            if (leg.eventStartTime) leg.eventStartTime = fixEventDate(leg.eventStartTime);
          }
        }
      }

      // Post-process: for golf player props, enforce playerName and teamA from propDescription
      // propDescription now starts with the player name (e.g. "Shane Lowry Under 71.5 Round Score - Round 1")
      // This is the authoritative source — GPT can't confuse matchup order when it's baked into the description
      const fixGolfPropTeams = (item) => {
        if (
          item.betCategory === 'player_prop' &&
          item.sport?.startsWith('golf')
        ) {
          // Try to extract player name from propDescription (format: "FirstName LastName Under/Over ...")
          const pdMatch = item.propDescription?.match(/^([A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(Under|Over)/i);
          if (pdMatch) {
            const playerFromDesc = pdMatch[1].trim();
            item.playerName = playerFromDesc;
            item.teamA = playerFromDesc;
            // Strip player name prefix so propDescription stays "Under/Over X.X ..."
            item.propDescription = item.propDescription.replace(
              new RegExp('^' + playerFromDesc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+', 'i'), ''
            ).trim();
            // If teamB matches playerFromDesc, clear it (opponent unknown)
            if (item.teamB?.toLowerCase() === playerFromDesc.toLowerCase()) {
              item.teamB = null;
            }
            console.log(`[OCR] Golf prop player locked from propDescription: "${playerFromDesc}"`);
            return;
          }
          // Fallback: if teamA != playerName, swap teamA/teamB
          if (item.playerName && item.teamA && item.teamB &&
              item.teamA.toLowerCase().trim() !== item.playerName.toLowerCase().trim()) {
            const tmp = item.teamA;
            item.teamA = item.teamB;
            item.teamB = tmp;
            console.log(`[OCR] Golf prop teamA swap fallback: "${tmp}" ↔ "${item.teamA}"`);
          }
        }
      };

      for (const result of results) {
        fixGolfPropTeams(result);
        if (result.legs) {
          for (const leg of result.legs) fixGolfPropTeams(leg);
        }
      }

      // Kalshi / Robinhood tickets: compute odds and look up the matchup
      for (const result of results) await applyPredictionTicket(result);

      // Return single result or array for multi-image
      res.json({ success: true, data: results.length === 1 ? results[0] : results });
    } catch (err) {
      console.error('[API] OCR slip error:', err);
      res.status(500).json({ error: 'Failed to analyze bet slip' });
    }
  });

  // ─── Content Image Generator (Admin/Owner) ───
  app.post('/api/content-image', authMiddleware, ownerMiddleware, express.json({ limit: '5mb' }), postLimiter, async (req, res) => {
    try {
      const { prompt, imageData } = req.body;
      if (!prompt && !imageData) {
        return res.status(400).json({ error: 'Provide a prompt or image (or both)' });
      }
      if (!OPENAI_API_KEY) {
        return res.status(503).json({ error: 'OPENAI_API_KEY not configured' });
      }

      // Build GPT-4o message to structure the data
      const systemPrompt = `You are a data formatter for a sports betting Discord bot. The user will describe EXACTLY what table they want — follow their instructions precisely.

CRITICAL: The user's prompt IS the spec. If they say "show golfer, odds, and profit needed" then those are your columns — do NOT add extra columns they didn't ask for, and do NOT omit columns they did ask for. Match their wording for column headers.

If the user asks about a real event (e.g. Masters 2025 odds, NFL win totals), use accurate real-world data. If you don't have exact current data, use the most recent data you have and note it in the footer.

Return a JSON object with this EXACT structure:
{
  "title": "<short catchy title>",
  "subtitle": "<optional one-line context or null>",
  "columns": [
    { "header": "<column name>", "align": "left|center|right" }
  ],
  "rows": [
    ["cell1", "cell2", "cell3"]
  ],
  "footer": "<optional source/date note or null>"
}

EXAMPLE — User says: "Masters outright winner odds for top 5 favorites. Show golfer name, odds, and bet needed for $100 profit"
Response:
{
  "title": "⛳ Masters Outright Winner",
  "subtitle": "Top 5 Favorites — Bet Needed for $100 Profit",
  "columns": [
    { "header": "Golfer", "align": "left" },
    { "header": "Odds", "align": "center" },
    { "header": "Bet for $100", "align": "right" }
  ],
  "rows": [
    ["Scottie Scheffler", "+600", "$16.67"],
    ["Rory McIlroy", "+1200", "$8.33"],
    ["Jon Rahm", "+1400", "$7.14"],
    ["Xander Schauffele", "+1400", "$7.14"],
    ["Collin Morikawa", "+1800", "$5.56"]
  ],
  "footer": "Odds as of April 2025 — for reference only"
}

Rules:
- Follow the user's requested columns EXACTLY — do not add or remove columns
- Keep column headers SHORT (1-4 words)
- Format: currency with $ (e.g. "$9.10"), odds with +/- (e.g. "+1050"), percentages with %
- All cell data as strings
- Maximum 20 rows, 6 columns
- First column left-aligned, number/currency columns right-aligned
- Use emoji in title when relevant (⛳🏈🏀🏒⚾🏆)
- Return ONLY the JSON object`;

      const userContent = [];
      if (prompt) userContent.push({ type: 'text', text: prompt });
      if (imageData) {
        userContent.push({ type: 'image_url', image_url: { url: imageData, detail: 'high' } });
      }

      const oaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          max_tokens: 3000,
          temperature: 0,
          response_format: { type: 'json_object' },
        }),
      });

      const oaiData = await oaiRes.json();
      if (oaiData.error) {
        console.error('[Content Studio] OpenAI error:', JSON.stringify(oaiData.error));
        return res.status(502).json({ error: oaiData.error.message || 'OpenAI API error' });
      }
      if (!oaiData.choices?.[0]?.message?.content) {
        console.error('[Content Studio] No content in response:', JSON.stringify(oaiData).substring(0, 300));
        return res.status(502).json({ error: 'No response from AI — please try again' });
      }

      let raw = oaiData.choices[0].message.content.trim();
      // Strip markdown fences if present
      raw = raw.replace(/^```[\s\S]*?\n/, '').replace(/\n?```\s*$/, '');

      let tableData;
      try {
        tableData = JSON.parse(raw);
      } catch (e) {
        console.error('[Content Studio] JSON parse failed. Raw:', raw.substring(0, 500));
        return res.status(422).json({ error: 'AI returned invalid JSON — try again' });
      }

      // Validate structure
      if (!tableData.columns?.length || !tableData.rows?.length) {
        return res.status(422).json({ error: 'AI response missing columns or rows', raw });
      }

      // Generate the image
      const { generateContentImage } = require('../utils/contentImage');
      const imgBuffer = await generateContentImage(tableData);

      res.json({
        success: true,
        imageData: `data:image/png;base64,${imgBuffer.toString('base64')}`,
        tableData,
      });
    } catch (err) {
      console.error('[API] Content image error:', err);
      res.status(500).json({ error: 'Failed to generate content image' });
    }
  });

  app.post('/api/share-to-discord', authMiddleware, imageJsonParser, postLimiter, async (req, res) => {
    try {
      const { guildId, channelId, pageType, imageData, userName, periodLabel } = req.body;
      if (!guildId || !channelId || !pageType || !imageData) {
        const missing = [];
        if (!guildId) missing.push('guildId');
        if (!channelId) missing.push('channelId');
        if (!pageType) missing.push('pageType');
        if (!imageData) missing.push('imageData');
        return res.status(400).json({ error: `Missing required fields: ${missing.join(', ')}` });
      }

      // Validate base64 image (PNG or JPEG)
      const match = imageData.match(/^data:image\/(png|jpeg);base64,(.+)$/);
      if (!match) {
        return res.status(400).json({ error: 'Invalid image data format' });
      }

      const imgFormat = match[1]; // 'png' or 'jpeg'
      const imgBuffer = Buffer.from(match[2], 'base64');
      // Limit to 8MB (Discord file size limit)
      if (imgBuffer.length > 8 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image too large (max 8MB)' });
      }

      // Verify user is in guild
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const guild = discordClient?.guilds.cache.get(guildId);
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      const channel = await discordClient.channels.fetch(channelId);
      if (!channel) return res.status(404).json({ error: 'Channel not found' });

      // Resolve display name
      let displayName = req.user.displayName || req.user.username || 'Unknown';
      try {
        const member = await fetchMember(guild, req.user.discordId);
        displayName = member.displayName;
      } catch (e) {}

      const { EmbedBuilder, AttachmentBuilder } = require('discord.js');

      const ext = imgFormat === 'jpeg' ? 'jpg' : 'png';
      const filename = pageType === 'stats' ? `stats.${ext}` : pageType === 'content' ? `content.${ext}` : `leaderboard.${ext}`;
      const attachment = new AttachmentBuilder(imgBuffer, { name: filename });

      // Build a dynamic message
      const safeName = (userName || displayName || 'someone').replace(/[*_~`|]/g, '');
      const safePeriod = (periodLabel || '').replace(/[*_~`|]/g, '');
      let messageText;
      if (pageType === 'stats') {
        messageText = `Hey Boys! Check out **${safeName}'s** stats for **${safePeriod || 'All Time'}**! 💰`;
      } else if (pageType === 'content') {
        messageText = null; // Content posts send image only, no embed text
      } else {
        messageText = `Hey Boys! Check out the **${safeName}** leaderboard${safePeriod ? ' — **' + safePeriod + '**' : ''}! 💰`;
      }

      const embed = new EmbedBuilder()
        .setColor(0xF5C518)
        .setImage(`attachment://${filename}`)
        .setTimestamp()
        .setFooter({ text: `Shared by ${displayName} • TheGamblingKing` });

      if (pageType === 'stats') embed.setTitle('📊 Statistics');
      else if (pageType === 'content') embed.setTitle('🎨 Content Studio');
      else embed.setTitle('💰 Rankings');

      await channel.send({ content: messageText, embeds: [embed], files: [attachment] });

      res.json({ success: true });
    } catch (err) {
      console.error('[API] Share to Discord error:', err);
      if (err.code === 50001) {
        return res.status(403).json({ error: 'Bot doesn\'t have access to that channel. Check channel permissions.' });
      }
      if (err.code === 50013) {
        return res.status(403).json({ error: 'Bot is missing "Send Messages" or "Embed Links" permission in that channel.' });
      }
      res.status(500).json({ error: 'Failed to share to Discord' });
    }
  });

  // ─── Reminders API ───

  app.get('/api/guilds/:guildId/reminders', authMiddleware, async (req, res) => {
    try {
      const { guildId } = req.params;
      const userGuild = req.user.guilds.find(g => g.id === guildId);
      if (!userGuild) return res.status(403).json({ error: 'Not in this guild' });

      const admin = await isAdminInGuild(guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Admin only' });

      const reminders = await remindersDb.getActiveReminders(guildId, 50);

      // Get channel names
      const guild = discordClient?.guilds.cache.get(guildId);
      const result = reminders.map(r => {
        const channelIds = r.channel_ids && r.channel_ids.length ? r.channel_ids : [r.channel_id];
        const channelNames = channelIds.map(cid => guild?.channels.cache.get(cid)?.name || cid);
        return {
          id: r.id,
          type: r.type,
          message: r.message,
          channelId: r.channel_id,
          channelIds,
          channelNames,
          channelName: channelNames[0],
          scheduledAt: r.scheduled_at,
          repeat: r.repeat,
          creatorId: r.creator_discord_id,
          links: r.links || [],
        };
      });

      res.json(result);
    } catch (err) {
      console.error('[API] Reminders list error:', err);
      res.status(500).json({ error: 'Failed to fetch reminders' });
    }
  });

  app.post('/api/guilds/:guildId/reminders', authMiddleware, postLimiter, async (req, res) => {
    try {
      const { guildId } = req.params;

      // Admin-only check
      const admin = await isAdminInGuild(guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Only admins can create reminders' });

      const { type, message, scheduledAt, channelId, channelIds, repeat, links } = req.body;

      const resolvedChannelIds = channelIds && channelIds.length ? channelIds : (channelId ? [channelId] : []);
      if (!type || !message || !scheduledAt || !resolvedChannelIds.length) {
        return res.status(400).json({ error: 'Missing required fields' });
      }

      const schedDate = new Date(scheduledAt);
      if (isNaN(schedDate.getTime()) || schedDate.getTime() <= Date.now()) {
        return res.status(400).json({ error: 'Schedule time must be in the future' });
      }

      const reminder = await remindersDb.createReminder({
        guildId,
        channelId: resolvedChannelIds[0],
        channelIds: resolvedChannelIds,
        creatorId: req.user.discordId,
        type,
        message,
        scheduledAt: schedDate.toISOString(),
        repeat: repeat || 'none',
        links: Array.isArray(links) ? links : [],
      });

      res.json({ success: true, reminder });
    } catch (err) {
      console.error('[API] Create reminder error:', err);
      res.status(500).json({ error: 'Failed to create reminder' });
    }
  });

  app.delete('/api/guilds/:guildId/reminders/:reminderId', authMiddleware, async (req, res) => {
    try {
      const { guildId, reminderId } = req.params;

      // Admin-only check
      const admin = await isAdminInGuild(guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Only admins can cancel reminders' });

      // Exact ID match only (no partial matching to prevent unintended deletions)
      const reminders = await remindersDb.getActiveReminders(guildId, 100);
      const match = reminders.find(r => r.id === reminderId);

      if (!match) return res.status(404).json({ error: 'Reminder not found' });

      await remindersDb.deleteReminder(match.id, guildId);
      res.json({ success: true });
    } catch (err) {
      console.error('[API] Delete reminder error:', err);
      res.status(500).json({ error: 'Failed to delete reminder' });
    }
  });

  // Edit a reminder
  app.patch('/api/guilds/:guildId/reminders/:reminderId', authMiddleware, async (req, res) => {
    try {
      const { guildId, reminderId } = req.params;

      // Admin-only check
      const admin = await isAdminInGuild(guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Only admins can edit reminders' });

      const { type, message, scheduledAt, channelId, channelIds, repeat, links } = req.body;

      const fields = {};
      if (type) fields.type = type;
      if (message) fields.message = message;
      if (scheduledAt) {
        const schedDate = new Date(scheduledAt);
        if (isNaN(schedDate.getTime())) return res.status(400).json({ error: 'Invalid schedule time' });
        fields.scheduledAt = schedDate.toISOString();
      }
      if (channelIds && channelIds.length) {
        fields.channelIds = channelIds;
        fields.channelId = channelIds[0];
      } else if (channelId) {
        fields.channelId = channelId;
        fields.channelIds = [channelId];
      }
      if (repeat) fields.repeat = repeat;
      if (links !== undefined) fields.links = Array.isArray(links) ? links : [];

      const updated = await remindersDb.updateReminder(reminderId, guildId, fields);
      if (!updated) return res.status(400).json({ error: 'No changes provided' });

      res.json({ success: true, reminder: updated });
    } catch (err) {
      console.error('[API] Edit reminder error:', err);
      res.status(500).json({ error: 'Failed to edit reminder' });
    }
  });

  // ─── Announce / DM API ───

  // Send DM to one user or all members (admin only)
  app.post('/api/announce', authMiddleware, postLimiter, async (req, res) => {
    try {
      const { guildId, message, link, targetUserId } = req.body;
      if (!guildId || !message) {
        return res.status(400).json({ error: 'Guild and message are required' });
      }

      // Admin check for this guild
      const admin = await isAdminInGuild(guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Admin only' });

      const guild = discordClient?.guilds.cache.get(guildId);
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      // Build embed
      const { EmbedBuilder } = require('discord.js');
      const embed = new EmbedBuilder()
        .setColor(0xFFD700)
        .setTitle('👑 TheGamblingKing')
        .setDescription(message.slice(0, 2000))
        .setThumbnail('https://thegamblingkingapp.com/TheGamblingKing.jpg')
        .setTimestamp()
        .setFooter({ text: 'TheGamblingKing • thegamblingkingapp.com' });

      if (link) {
        embed.addFields({ name: '🔗 Link', value: link.slice(0, 500) });
      }

      if (targetUserId && targetUserId !== 'all') {
        // Single user
        try {
          const member = await fetchMember(guild, targetUserId);
          const dm = await member.createDM();
          await dm.send({ embeds: [embed] });
          return res.json({ success: true, sent: 1, failed: 0 });
        } catch (err) {
          return res.json({ success: false, sent: 0, failed: 1, error: 'Could not DM user — DMs may be disabled' });
        }
      } else {
        // All members — run async, respond immediately
        const members = await guild.members.fetch();
        const nonBots = members.filter(m => !m.user.bot);

        let sent = 0;
        let failed = 0;

        // Send response immediately with count
        res.json({ success: true, sending: true, totalMembers: nonBots.size });

        // Send DMs in background
        for (const [, member] of nonBots) {
          try {
            const dm = await member.createDM();
            await dm.send({ embeds: [embed] });
            sent++;
          } catch (err) {
            failed++;
          }
          // Rate limit delay
          await new Promise(r => setTimeout(r, 500));
        }
        console.log(`[Announce] Sent: ${sent}, Failed: ${failed}`);
      }
    } catch (err) {
      console.error('[API] Announce error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to send announcement' });
      }
    }
  });

  // Preview endpoint — returns the embed as JSON for preview rendering
  app.post('/api/announce/preview', authMiddleware, async (req, res) => {
    const { guildId } = req.body;
    if (!guildId) return res.status(400).json({ error: 'Guild ID required' });
    const admin = await isAdminInGuild(guildId, req.user.discordId);
    if (!admin) return res.status(403).json({ error: 'Admin only' });
    const { message, link } = req.body;
    res.json({
      title: '👑 TheGamblingKing',
      description: (message || '').slice(0, 2000),
      link: link || null,
      color: '#FFD700',
      thumbnail: 'https://thegamblingkingapp.com/TheGamblingKing.jpg',
      footer: 'TheGamblingKing • thegamblingkingapp.com',
      timestamp: new Date().toISOString(),
    });
  });

  // ─── Analytics API ───

  // Get welcome message settings for a guild
  app.get('/api/guilds/:guildId/welcome', authMiddleware, async (req, res) => {
    try {
      const admin = await isAdminInGuild(req.params.guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Admin only' });

      const { data } = await supabase
        .from('guild_settings')
        .select('*')
        .eq('guild_id', req.params.guildId)
        .single();

      const defaults = {
        welcome_enabled: true,
        welcome_message: {
          title: '👑 Welcome to TheGamblingKing!',
          description: 'Hey **{user}**, welcome to the server! Here\'s everything you need to get started:',
          fields: WELCOME_FIELDS,
        },
      };

      res.json(data || defaults);
    } catch (err) {
      console.error('[API] Welcome settings error:', err);
      res.status(500).json({ error: 'Failed to load welcome settings' });
    }
  });

  // Update welcome message settings
  app.put('/api/guilds/:guildId/welcome', authMiddleware, postLimiter, async (req, res) => {
    try {
      const admin = await isAdminInGuild(req.params.guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Admin only' });

      const { welcome_enabled, welcome_message } = req.body;

      // Validate
      if (welcome_message) {
        if (welcome_message.title && welcome_message.title.length > 256) {
          return res.status(400).json({ error: 'Title too long (max 256)' });
        }
        if (welcome_message.description && welcome_message.description.length > 2000) {
          return res.status(400).json({ error: 'Description too long (max 2000)' });
        }
        if (welcome_message.fields && welcome_message.fields.length > 10) {
          return res.status(400).json({ error: 'Too many fields (max 10)' });
        }
      }

      const { error } = await supabase
        .from('guild_settings')
        .upsert({
          guild_id: req.params.guildId,
          welcome_enabled: welcome_enabled !== false,
          welcome_message: welcome_message || {},
          updated_at: new Date().toISOString(),
        }, { onConflict: 'guild_id' });

      if (error) throw error;
      res.json({ success: true });
    } catch (err) {
      console.error('[API] Update welcome error:', err);
      res.status(500).json({ error: 'Failed to update welcome settings' });
    }
  });

  // Send test welcome DM to yourself
  app.post('/api/guilds/:guildId/welcome/test', authMiddleware, postLimiter, async (req, res) => {
    try {
      const admin = await isAdminInGuild(req.params.guildId, req.user.discordId);
      if (!admin) return res.status(403).json({ error: 'Admin only' });

      const { welcome_message } = req.body;
      const wm = welcome_message || {};

      const guild = discordClient?.guilds.cache.get(req.params.guildId);
      if (!guild) return res.status(404).json({ error: 'Guild not found' });

      const member = await fetchMember(guild, req.user.discordId);
      const title = wm.title || '👑 Welcome to TheGamblingKing!';
      const description = (wm.description || 'Hey **{user}**, welcome to the server!')
        .replace('{user}', member.displayName);

      const dm = await member.createDM();
      await dm.send({
        embeds: [{
          color: 0xf5c518,
          title,
          description,
          fields: wm.fields || [],
          thumbnail: { url: 'https://thegamblingkingapp.com/TheGamblingKing.jpg' },
          footer: { text: 'TheGamblingKing • Good luck out there 🎲' },
        }],
      });

      res.json({ success: true });
    } catch (err) {
      console.error('[API] Test welcome error:', err);
      res.status(500).json({ error: 'Failed to send test DM — DMs may be disabled' });
    }
  });

  // Log PWA install event
  app.post('/api/analytics/pwa-install', authMiddleware, postLimiter, async (req, res) => {
    try {
      await supabase.from('web_analytics').insert({
        discord_id: req.user.discordId,
        discord_username: req.user.username,
        display_name: req.user.displayName,
        avatar: req.user.avatar,
        event_type: 'pwa_install',
        user_agent: req.headers['user-agent'] || null,
        ip_address: req.ip || null,
      });
      res.json({ success: true });
    } catch (err) {
      console.error('[Analytics] PWA install log error:', err);
      res.status(500).json({ error: 'Failed to log install' });
    }
  });

  // Generic activity tracking endpoint
  const ALLOWED_EVENTS = ['page_view', 'bet_placed', 'view_leaderboard', 'view_stats', 'view_bets', 'view_tools', 'view_reminders', 'pwa_launch'];
  app.post('/api/analytics/track', authMiddleware, async (req, res) => {
    try {
      const { event, metadata } = req.body;
      if (!event || !ALLOWED_EVENTS.includes(event)) {
        return res.status(400).json({ error: 'Invalid event type' });
      }
      await supabase.from('web_analytics').insert({
        discord_id: req.user.discordId,
        discord_username: req.user.username,
        display_name: req.user.displayName,
        avatar: req.user.avatar,
        event_type: event,
        user_agent: req.headers['user-agent'] || null,
        ip_address: req.ip || null,
      });
      res.json({ success: true });
    } catch (err) {
      // Silent fail — don't block user experience for analytics
      res.json({ success: true });
    }
  });

  // Heartbeat — clients ping every 30s
  app.post('/api/heartbeat', authMiddleware, (req, res) => {
    activeUsers.set(req.user.discordId, {
      discordId: req.user.discordId,
      username: req.user.username,
      displayName: req.user.displayName,
      avatar: req.user.avatar,
      lastSeen: Date.now(),
    });
    res.json({ ok: true });
  });

  // Get online users (owner only)
  app.get('/api/analytics/online', authMiddleware, (req, res) => {
    if (req.user.discordId !== SITE_OWNER_ID) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const now = Date.now();
    const online = [];
    for (const [id, u] of activeUsers) {
      if (now - u.lastSeen < HEARTBEAT_TIMEOUT) {
        online.push(u);
      } else {
        activeUsers.delete(id);
      }
    }
    res.json({ count: online.length, users: online });
  });

  // Get analytics data (site owner only)
  app.get('/api/analytics', authMiddleware, async (req, res) => {
    try {
      // Hardcoded owner check — only the site owner can view analytics
      if (req.user.discordId !== SITE_OWNER_ID) {
        return res.status(403).json({ error: 'Access denied' });
      }

      // Fetch all analytics events, most recent first
      const { data: events, error } = await supabase
        .from('web_analytics')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(2000);

      if (error) throw error;

      // Build summary
      const uniqueLogins = new Map();
      const uniqueInstalls = new Map();
      let betsPlaced = 0;
      let leaderboardViews = 0;
      let pageViews = 0;

      (events || []).forEach(e => {
        if (e.event_type === 'login') {
          if (!uniqueLogins.has(e.discord_id)) {
            uniqueLogins.set(e.discord_id, e);
          }
        } else if (e.event_type === 'pwa_install' || e.event_type === 'pwa_launch') {
          if (!uniqueInstalls.has(e.discord_id)) {
            uniqueInstalls.set(e.discord_id, e);
          }
        } else if (e.event_type === 'bet_placed') {
          betsPlaced++;
        } else if (e.event_type === 'view_leaderboard') {
          leaderboardViews++;
        } else {
          pageViews++;
        }
      });

      res.json({
        totalLogins: events.filter(e => e.event_type === 'login').length,
        totalInstalls: events.filter(e => e.event_type === 'pwa_install' || e.event_type === 'pwa_launch').length,
        uniqueUsers: uniqueLogins.size,
        uniqueInstallers: uniqueInstalls.size,
        betsPlaced,
        leaderboardViews,
        pageViews,
        events,
      });
    } catch (err) {
      console.error('[API] Analytics error:', err);
      res.status(500).json({ error: 'Failed to fetch analytics' });
    }
  });

  // ─── Odds Converter API ───

  app.post('/api/convert-odds', authMiddleware, (req, res) => {
    const { format, odds } = req.body;
    const val = parseFloat(odds);
    if (isNaN(val)) return res.status(400).json({ error: 'Invalid odds value' });

    if (format === 'american') {
      const decimal = americanToDecimal(val, true);
      const impliedProb = val < 0
        ? Math.round((Math.abs(val) / (Math.abs(val) + 100)) * 1000) / 10
        : Math.round((100 / (val + 100)) * 1000) / 10;
      res.json({ american: formatOdds(val), decimal, impliedProbability: impliedProb });
    } else {
      const american = decimalToAmerican(val);
      const impliedProb = Math.round((1 / val) * 1000) / 10;
      res.json({ american: formatOdds(american), decimal: val, impliedProbability: impliedProb });
    }
  });

  // ══════════════════════════════════════════════════════════════
  // NBA Player Props Analysis Routes
  // ══════════════════════════════════════════════════════════════

  // Get today's NBA games
  app.get('/api/props/games', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const games = await nbaProps.getTodaysNBAGames();
      res.json(games);
    } catch (err) {
      console.error('[Props API] games error:', err);
      res.status(500).json({ error: 'Failed to fetch games' });
    }
  });

  // Get roster for a team
  app.get('/api/props/roster/:teamId', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const roster = await nbaProps.getTeamRoster(req.params.teamId);
      res.json(roster);
    } catch (err) {
      console.error('[Props API] roster error:', err);
      res.status(500).json({ error: 'Failed to fetch roster' });
    }
  });

  // Analyze a player: auto-generate lines based on season averages (uses real sportsbook lines + matchup context)
  app.get('/api/props/analyze/:playerId', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const { playerId } = req.params;
      const { opponentId, playerName, playerTeamId, homeAway, overUnder, spread } = req.query;
      if (!opponentId) return res.status(400).json({ error: 'opponentId query param required' });
      const gameCtx = {
        playerTeamId: playerTeamId || null,
        homeAway: homeAway || null,
        odds: (overUnder || spread) ? { overUnder: overUnder || null, spread: spread || null } : null,
      };
      const result = await nbaProps.autoAnalyzePlayer(playerId, opponentId, playerName || null, gameCtx);
      if (result.error) return res.status(404).json(result);
      res.json(result);
    } catch (err) {
      console.error('[Props API] analyze error:', err);
      res.status(500).json({ error: 'Failed to analyze player' });
    }
  });

  // Analyze a player with custom prop lines
  app.post('/api/props/analyze', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const { playerId, opponentId, propLines } = req.body;
      if (!playerId || !opponentId) return res.status(400).json({ error: 'playerId and opponentId required' });
      const result = await nbaProps.analyzePlayerForGame(playerId, opponentId, propLines || {});
      if (result.error) return res.status(404).json(result);
      res.json(result);
    } catch (err) {
      console.error('[Props API] custom analyze error:', err);
      res.status(500).json({ error: 'Failed to analyze player' });
    }
  });

  // Generate top 5 OVER and top 5 UNDER picks across all today's games
  app.get('/api/props/top-picks', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const result = await nbaProps.generateTopPicks();
      res.json(result);

      // Fire-and-forget: save picks to DB for tracking
      try {
        await propPicksDb.savePicks(result.overs, 'over');
        await propPicksDb.savePicks(result.unders, 'under');
      } catch (e) {
        console.error('[Props] Failed to save picks to DB:', e.message);
      }
    } catch (err) {
      console.error('[Props API] top-picks error:', err);
      res.status(500).json({ error: 'Failed to generate top picks' });
    }
  });

  // Get pick accuracy stats
  app.get('/api/props/accuracy', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const stats = await propPicksDb.getAccuracyStats();
      res.json(stats || { totalPicks: 0 });
    } catch (err) {
      console.error('[Props API] accuracy error:', err);
      res.status(500).json({ error: 'Failed to fetch accuracy stats' });
    }
  });

  // Resolve yesterday's picks by checking ESPN box scores
  app.post('/api/props/resolve', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      // Get yesterday's date in Eastern time (or provided date)
      const date = req.body.date || (() => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      })();

      const unresolved = await propPicksDb.getUnresolvedPicks(date);
      if (!unresolved.length) {
        return res.json({ message: 'No unresolved picks for ' + date, resolved: 0, unresolved: 0 });
      }

      const resolutions = await nbaProps.resolvePicksFromESPN(unresolved);
      const result = await propPicksDb.resolvePickBatch(resolutions);

      res.json({ date, unresolved: unresolved.length, resolved: result.resolved, dnpCount: result.dnpCount });
    } catch (err) {
      console.error('[Props API] resolve error:', err);
      res.status(500).json({ error: 'Failed to resolve picks' });
    }
  });

  // Get picks for a specific date
  app.get('/api/props/history/:date', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const picks = await propPicksDb.getPicksByDate(req.params.date);
      res.json(picks);
    } catch (err) {
      console.error('[Props API] history error:', err);
      res.status(500).json({ error: 'Failed to fetch pick history' });
    }
  });

  // Get all picks grouped by day with daily stats
  app.get('/api/props/daily-history', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const days = await propPicksDb.getDailyHistory();
      res.json(days);
    } catch (err) {
      console.error('[Props API] daily-history error:', err);
      res.status(500).json({ error: 'Failed to fetch daily history' });
    }
  });

  // ─── NBA Game Picks (ML, Spread, O/U) ───

  // Generate top game picks for today's NBA slate
  app.get('/api/game-picks/top', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const result = await nbaGamePicks.generateTopGamePicks();
      res.json(result);

      // Fire-and-forget: save picks to DB for tracking
      try {
        await gamePicksDb.savePicks(result.moneyline || [], 'ml');
        await gamePicksDb.savePicks(result.spread || [], 'spread');
        await gamePicksDb.savePicks(result.overUnder || [], 'ou');
      } catch (e) {
        console.error('[GamePicks] Failed to save picks to DB:', e.message);
      }
    } catch (err) {
      console.error('[GamePicks API] top picks error:', err);
      res.status(500).json({ error: 'Failed to generate game picks' });
    }
  });

  // Analyze a single game
  app.get('/api/game-picks/analyze/:gameId', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const games = await nbaGamePicks.getTodaysGames();
      const game = games.find(g => g.id === req.params.gameId);
      if (!game) return res.status(404).json({ error: 'Game not found' });
      const analysis = await nbaGamePicks.analyzeGame(game);
      res.json(analysis);
    } catch (err) {
      console.error('[GamePicks API] analyze error:', err);
      res.status(500).json({ error: 'Failed to analyze game' });
    }
  });

  // Game picks accuracy stats
  app.get('/api/game-picks/accuracy', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const stats = await gamePicksDb.getAccuracyStats();
      res.json(stats || { totalPicks: 0 });
    } catch (err) {
      console.error('[GamePicks API] accuracy error:', err);
      res.status(500).json({ error: 'Failed to fetch accuracy stats' });
    }
  });

  // Resolve yesterday's game picks by checking ESPN final scores
  app.post('/api/game-picks/resolve', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const date = req.body?.date || (() => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      })();

      const unresolved = await gamePicksDb.getUnresolvedPicks(date);
      if (!unresolved.length) {
        return res.json({ message: 'No unresolved game picks for ' + date, resolved: 0, unresolved: 0 });
      }

      const resolutions = await nbaGamePicks.resolveGamePicksFromESPN(unresolved);
      const result = await gamePicksDb.resolvePickBatch(resolutions);

      res.json({ date, unresolved: unresolved.length, resolved: result.resolved });
    } catch (err) {
      console.error('[GamePicks API] resolve error:', err);
      res.status(500).json({ error: 'Failed to resolve game picks' });
    }
  });

  // Get game picks for a specific date
  app.get('/api/game-picks/history/:date', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const picks = await gamePicksDb.getPicksByDate(req.params.date);
      res.json(picks);
    } catch (err) {
      console.error('[GamePicks API] history error:', err);
      res.status(500).json({ error: 'Failed to fetch game pick history' });
    }
  });

  // Get all game picks grouped by day with daily stats
  app.get('/api/game-picks/daily-history', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const days = await gamePicksDb.getDailyHistory();
      res.json(days);
    } catch (err) {
      console.error('[GamePicks API] daily-history error:', err);
      res.status(500).json({ error: 'Failed to fetch daily history' });
    }
  });

  // ─── Golf Round Totals (Screenshot → GPT-4o Vision → Picks) ───
  const golfJsonParser = express.json({ limit: '50mb' });
  const { generateGolfRoundOUCardImage } = require('../utils/golfPickCardImage');

  const GOLF_CHANNEL_ID = '1484034324217987112'; // Golf channel (primary posting target)

  // AI picks are off unless AI_PICKS_ENABLED=true in .env
  const requireAiPicks = (req, res, next) => process.env.AI_PICKS_ENABLED === 'true'
    ? next()
    : res.status(403).json({ error: 'AI picks are turned off' });

  // Analyze screenshots with GPT-4o Vision
  app.post('/api/golf/analyze', authMiddleware, requireAiPicks, golfJsonParser, ownerMiddleware, async (req, res) => {
    try {
      if (!OPENAI_API_KEY) {
        return res.status(503).json({ error: 'OPENAI_API_KEY not configured' });
      }

      const { images, tournament, round } = req.body;
      if (!images || !images.length) return res.status(400).json({ error: 'No images provided' });
      if (images.length > 10) return res.status(400).json({ error: 'Maximum 10 images allowed' });

      const imagePayloads = images.map(dataUrl => ({
        type: 'image_url',
        image_url: { url: dataUrl },
      }));

      const prompt = `You are an elite golf handicapper AI. I'm showing you ${images.length} screenshots from DraftKings containing golf round score over/under lines for the ${tournament || 'PGA Tournament'} (${round || 'Round 1'}).

TASK:
1. Extract ALL player round score over/under lines visible in these screenshots
2. From all the lines, select the TOP 10 best bets ranked by confidence (highest confidence first)
3. Include BOTH Overs AND Unders — do NOT bias toward one side. Pick whichever side (Over or Under) is the sharper play for each player.
4. For each pick, include a DETAILED analysis paragraph

For your analysis of each pick, include:
- Course analysis (how the course layout, conditions, length, and setup favor/disfavor this player's game)
- Current form (recent tournament results, scoring trends, momentum)
- Play style fit (driving accuracy/distance, iron play, short game, putting — how it matches course demands)
- Historical performance at this course or similar tracks
- Any relevant factors: weather, tee times, course position after prior rounds, injury/fatigue

Return a JSON array with exactly 10 picks, ranked by confidence (highest first):
[
  {
    "player_name": "<full name exactly as shown>",
    "line": <the over/under number, e.g. 69.5>,
    "pick_side": "Over" or "Under",
    "odds_american": <American odds integer, e.g. -115>,
    "confidence": <number 70-95>,
    "reasoning": "<4-6 sentence detailed analysis covering course analysis, current form, play style fit, and historical context. Be specific with stats and facts.>"
  }
]

IMPORTANT RULES:
- Return ONLY valid JSON array. No markdown, no explanation outside the JSON.
- Include a MIX of Over and Under picks — aim for roughly balanced recommendations
- Extract the exact odds shown in the screenshots (convert to American if shown as decimal)
- Player names must match exactly as displayed in the screenshots
- Confidence must range from 70-95 (no pick should be below 70 or above 95)
- Each reasoning must be substantial (4-6 sentences minimum)`;

      const oaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              ...imagePayloads,
            ],
          }],
          temperature: 0.7,
          max_tokens: 4000,
        }),
      });

      const oaiData = await oaiRes.json();
      if (oaiData.error) {
        console.error('[Golf] OpenAI error:', oaiData.error);
        return res.status(502).json({ error: oaiData.error.message || 'OpenAI API error' });
      }

      const content = oaiData.choices?.[0]?.message?.content?.trim();
      if (!content) return res.status(502).json({ error: 'Empty OpenAI response' });

      // Strip markdown fences and fix +120 style odds (not valid JSON — JSON forbids leading +)
      const jsonStr = content
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .replace(/:\s*\+(\d)/g, ': $1')   // "+120" → "120"
        .trim();
      const picks = JSON.parse(jsonStr);

      if (!Array.isArray(picks) || picks.length === 0) {
        return res.status(502).json({ error: 'GPT returned invalid picks format' });
      }

      console.log(`[Golf] GPT-4o analyzed ${images.length} screenshots → ${picks.length} picks for ${tournament}`);
      res.json({ success: true, picks });
    } catch (err) {
      console.error('[Golf] Analyze error:', err);
      res.status(500).json({ error: 'Failed to analyze screenshots' });
    }
  });

  // Post analyzed picks to Discord Golf channel
  app.post('/api/golf/post', authMiddleware, requireAiPicks, ownerMiddleware, postLimiter, async (req, res) => {
    try {
      const { picks, tournament, round } = req.body;
      if (!picks || !picks.length) return res.status(400).json({ error: 'No picks to post' });
      if (!discordClient) return res.status(503).json({ error: 'Discord client not available' });

      const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');

      const channel = await discordClient.channels.fetch(GOLF_CHANNEL_ID);
      if (!channel) return res.status(503).json({ error: 'Golf channel not found' });

      const guildId = channel.guildId;
      const golfAiPicksDb = require('../database/aiPicks');
      const record = await golfAiPicksDb.getGolfRoundRecord(guildId);

      // Resolve ESPN event ID for this tournament so picks can be auto-closed later
      // Try today + next 4 days (covers upcoming tournaments) then fall back to no-date (current/recent)
      let espnEventId = null;
      let espnPickDate = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      try {
        const tNorm = (tournament || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
        const tryUrls = [];
        for (let offset = 0; offset <= 4; offset++) {
          const d = new Date();
          d.setDate(d.getDate() + offset);
          const ds = d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
          tryUrls.push(`https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=${ds}`);
        }
        // Final fallback: no date = ESPN returns current/most-recent tournament
        tryUrls.push(`https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard`);

        for (const url of tryUrls) {
          const sbRes = await fetch(url);
          if (!sbRes.ok) continue;
          const events = (await sbRes.json()).events || [];
          const match = tNorm
            ? events.find(e => {
                const eName = (e.name || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
                return eName.includes(tNorm) || tNorm.includes(eName);
              })
            : events[0] || null;
          if (match) { espnEventId = match.id; break; }
        }
      } catch (e) {
        console.warn('[Golf] Could not fetch ESPN event ID:', e.message);
      }

      const totalPicks = picks.length;
      const posted = [];

      for (let i = 0; i < totalPicks; i++) {
        const p = picks[i];
        const pickStr = `${p.player_name} ${p.pick_side} ${p.line}`;

        const aiPick = await golfAiPicksDb.createAiPick({
          guild_id: guildId,
          channel_id: GOLF_CHANNEL_ID,
          sport: 'golf_pga',
          bet_category: 'total',
          wager_type: 'over_under',
          pick: pickStr,
          player_name: p.player_name,
          prop_description: `${round || 'Round 1'} Score ${p.pick_side} ${p.line}`,
          odds_american: p.odds_american,
          reasoning: p.reasoning,
          confidence: p.confidence,
          espn_sport: 'golf_pga',
          espn_game_id: espnEventId,
          pick_date: espnPickDate,
          record_wins: record.wins,
          record_losses: record.losses,
          record_pushes: record.pushes,
          record_units: 0,
          streak: 0,
          pick_type: 'golf_round',
          tournament_name: tournament || 'PGA Tournament',
          round_number: parseInt((round || 'Round 1').replace(/\D/g, '')) || 1,
        });

        const pickForCard = {
          player_name: p.player_name,
          line: p.line,
          pick_side: p.pick_side,
          odds_american: p.odds_american,
          confidence: p.confidence,
          reasoning: p.reasoning,
          tournament_name: tournament || 'PGA Tournament',
          round_label: round || 'Round 1',
        };

        const imgBuffer = await generateGolfRoundOUCardImage(pickForCard, record, i + 1, totalPicks);
        const attachment = new AttachmentBuilder(imgBuffer, { name: `golf-pick-${i + 1}.png` });

        const buttonRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`aipick_tail_${aiPick.id}`)
            .setLabel('\u26f3 Tail (0)')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`aipick_fade_${aiPick.id}`)
            .setLabel('Fade (0)')
            .setStyle(ButtonStyle.Danger),
        );

        let msgContent = `\u26f3 **GOLF ROUND TOTALS** \u2014 Pick ${i + 1}/${totalPicks}`;
        if (i === 0) {
          const guild = discordClient.guilds.cache.get(guildId);
          if (guild) {
            const role = guild.roles.cache.find(r => r.name === 'AI Picks');
            if (role) msgContent = `${role} ${msgContent}`;
          }
        }

        const message = await channel.send({
          content: msgContent,
          files: [attachment],
          components: [buttonRow],
        });

        await golfAiPicksDb.updateAiPickMessage(aiPick.id, message.id);
        posted.push({ id: aiPick.id, pick: pickStr });

        // Rate limit pause between posts
        if (i < totalPicks - 1) await new Promise(r => setTimeout(r, 1500));
      }

      console.log(`[Golf] Posted ${posted.length} picks to Discord Golf channel for ${tournament}`);
      res.json({ success: true, posted });
    } catch (err) {
      console.error('[Golf] Post error:', err);
      res.status(500).json({ error: 'Failed to post picks to Discord' });
    }
  });

  // Golf history — all golf_round picks
  app.get('/api/golf/history', authMiddleware, ownerMiddleware, async (req, res) => {
    try {
      const golfAiPicksDb = require('../database/aiPicks');
      const picks = await golfAiPicksDb.getGolfRoundHistory();
      res.json({ success: true, picks });
    } catch (err) {
      console.error('[Golf] History error:', err);
      res.status(500).json({ error: 'Failed to fetch golf history' });
    }
  });

  // Submit a bet
  app.post('/api/bets', authMiddleware, postLimiter, async (req, res) => {
    try {
      const {
        guildId, channelId: requestedChannelId, betType, sport, betCategory, wagerType,
        teamA, teamB, pick, playerName, propDescription,
        futuresMarket, futuresSelection,
        spreadValue, oddsAmerican, units, betNote, shareLink,
        eventStartTime, isWhale, overUnder,
        period, fightRound, fightMethod, golfHole, golfRound,
        onBehalfOf, // admin placing bet for another user
        // 2-ball / 3-ball match play fields
        matchPlayerA, matchPlayerA2, matchPlayerB, matchPlayerB2, matchPlayerC,
        // MLB Live fields
        mlbLiveType, abNumber, abMarket, abDirection, abLine, pitchCountExact, exactOutcome, onBase,
        inningNumber, inningMarket, inningDirection, inningLine, inningHomeRun,
        pitcherName, pitchNumber, pitchMph, pitchDirection, mlbPlayerName,
        // Parlay fields
        legs,
      } = req.body;
      const channelId = slipChannels.allSlipChannels().includes(requestedChannelId) ? DEFAULT_CHAT_CHANNEL : requestedChannelId;

      if (!guildId || !channelId || !betType || !sport) {
        return res.status(400).json({ error: 'Missing required fields' });
      }

      // ─── Server-side input validation ───
      const MAX_LEN = 500;
      const truncate = (s, max = MAX_LEN) => (typeof s === 'string' ? s.slice(0, max) : s);
      const safePick = truncate(pick);
      const safeBetNote = truncate(betNote);
      const safeShareLink = truncate(shareLink);
      const safeTeamA = truncate(teamA, 200);
      const safeTeamB = truncate(teamB, 200);
      const safePlayerName = truncate(playerName, 200);
      const safePropDesc = truncate(propDescription);
      const safeFuturesMarket = truncate(futuresMarket, 200);
      const safeFuturesSelection = truncate(futuresSelection, 200);

      // Validate numeric inputs
      const parsedUnits = parseFloat(units);
      const parsedOdds = parseInt(oddsAmerican);
      if (isNaN(parsedUnits) || parsedUnits <= 0 || parsedUnits > 10000) {
        return res.status(400).json({ error: 'Units must be between 0 and 10,000' });
      }
      if (isNaN(parsedOdds) || Math.abs(parsedOdds) > 1000000000 || (parsedOdds > -100 && parsedOdds < 100 && parsedOdds !== 0)) {
        return res.status(400).json({ error: 'Invalid odds value' });
      }

      if (legs && legs.length > 25) {
        return res.status(400).json({ error: 'Maximum 25 parlay legs allowed' });
      }

      // Whale access check
      if (isWhale && !canWhale(req.user.discordId)) {
        return res.status(403).json({ error: WHALE_DENIED });
      }

      // Determine target user (admin placing for someone else)
      let targetDiscordId = req.user.discordId;
      let targetUsername = req.user.username;
      let targetAvatar = req.user.avatar;
      let targetDisplayName = req.user.displayName;

      if (onBehalfOf && onBehalfOf !== req.user.discordId) {
        const admin = await isAdminInGuild(guildId, req.user.discordId);
        if (!admin) {
          return res.status(403).json({ error: 'Only admins can place bets for other users' });
        }
        targetDiscordId = onBehalfOf;

        const guild = discordClient?.guilds.cache.get(guildId);
        if (guild) {
          try {
            const member = await fetchMember(guild, onBehalfOf);
            targetUsername = member.user.username;
            targetAvatar = member.user.displayAvatarURL({ size: 128 });
            targetDisplayName = member.displayName || member.user.username;
          } catch (e) {}
        }
      }

      const oddsDecimal = parsedOdds ? americanToDecimal(parsedOdds) : null;

      // Get or create user in DB
      const discordUser = {
        id: targetDiscordId,
        username: targetUsername,
        displayAvatarURL: () => targetAvatar,
      };
      const user = await db.getOrCreateUser(discordUser);

      // Get display name from guild
      const guild = discordClient?.guilds.cache.get(guildId);
      let displayName = targetDisplayName;
      if (guild && !onBehalfOf) {
        try {
          const member = await fetchMember(guild, targetDiscordId);
          displayName = member.displayName || displayName;
        } catch (e) { /* use default */ }
      }

      if (betType === 'parlay' && legs?.length > 0) {
        // ── Parlay bet ──
        // Derive predominant sport from legs so the bet record is trackable
        const legSports = legs.map(l => l.sport).filter(Boolean);
        const parlayBetSport = legSports.length > 0
          ? legSports.reduce((a, b) => legSports.filter(s => s === b).length >= legSports.filter(s => s === a).length ? b : a)
          : null;

        const bet = await db.createBet({
          user_id: user.id,
          discord_id: targetDiscordId,
          guild_id: guildId,
          channel_id: channelId,
          bet_type: 'parlay',
          sport: parlayBetSport || null,
          odds_american: parsedOdds,
          odds_decimal: oddsDecimal,
          units: parsedUnits,
          bet_note: safeBetNote || null,
          share_link: safeShareLink || null,
          is_whale: isWhale || false,
          is_retro: false,
          status: 'open',
        }, displayName);

        const PERIOD_LABELS_P = { '1st_half': '1H', '2nd_half': '2H', '1st_quarter': '1Q', '2nd_quarter': '2Q', '3rd_quarter': '3Q', '4th_quarter': '4Q', '1st_period': '1P', '2nd_period': '2P', '3rd_period': '3P', '1st_set': '1S', 'first_3': 'F3', 'first_5': 'F5', '1st_inning': '1st Inn', '2nd_inning': '2nd Inn', '3rd_inning': '3rd Inn', '4th_inning': '4th Inn', '5th_inning': '5th Inn' };
        const FIGHT_METHOD_LABELS_P = { ko_tko: 'KO/TKO', submission: 'Sub', decision: 'Dec', unanimous_decision: 'UD', split_decision: 'SD', dq: 'DQ', points: 'Pts' };

        const legRecords = legs.map((leg, i) => {
          const legPeriod = leg.period && leg.period !== 'full_game' ? ` (${PERIOD_LABELS_P[leg.period] || leg.period})` : '';
          let legPick = truncate(leg.pick);
          if (leg.betCategory === 'futures') {
            legPick = `${truncate(leg.futuresMarket, 200)}: ${truncate(leg.futuresSelection, 200)}`;
          } else if (leg.betCategory === 'team_game') {
            if (leg.wagerType === 'moneyline') {
              legPick = `${truncate(leg.teamA, 200)} ML${legPeriod}`;
            } else if (leg.wagerType === 'spread') {
              const sv = parseFloat(leg.spreadValue);
              legPick = `${truncate(leg.teamA, 200)} ${sv > 0 ? '+' : ''}${sv}${legPeriod}`;
            } else if (leg.wagerType === 'total') {
              const sv = parseFloat(leg.spreadValue);
              legPick = `${leg.overUnder || 'Over'} ${Math.abs(sv)}${legPeriod}`;
            } else if (leg.wagerType === 'team_total') {
              const sv = parseFloat(leg.spreadValue);
              legPick = `${truncate(leg.teamA, 200)} ${leg.overUnder || 'Over'} ${Math.abs(sv)}${legPeriod}`;
            } else if (leg.wagerType === 'nrfi') {
              legPick = `NRFI ${truncate(leg.teamA, 200)} vs ${truncate(leg.teamB, 200)}`;
            } else if (leg.wagerType === 'yrfi') {
              legPick = `YRFI ${truncate(leg.teamA, 200)} vs ${truncate(leg.teamB, 200)}`;
            } else if (leg.wagerType === 'homerun') {
              const hrDir = leg.overUnder || 'Yes';
              if (hrDir === 'Yes' || hrDir === 'No') {
                legPick = `${hrDir} HR ${truncate(leg.teamA, 200)} vs ${truncate(leg.teamB, 200)}`;
              } else {
                const sv = parseFloat(leg.spreadValue);
                legPick = `${hrDir} ${isNaN(sv) ? '' : Math.abs(sv) + ' '}HRs ${truncate(leg.teamA, 200)} vs ${truncate(leg.teamB, 200)}`;
              }
            } else if (leg.wagerType === 'double_chance') {
              legPick = `Double Chance: ${truncate(leg.teamA, 200)} or Draw`;
            } else if (leg.wagerType === 'draw_no_bet') {
              legPick = `Draw No Bet: ${truncate(leg.teamA, 200)}`;
            } else if (leg.wagerType === '2ball') {
              const rdTag = leg.golfRound ? ` R${leg.golfRound}` : '';
              const holeTag = leg.golfHole ? ` H${leg.golfHole}` : '';
              const isTie = leg.teamA === 'Tie';
              legPick = isTie
                ? `2-Ball${rdTag}${holeTag}: Tie`
                : `2-Ball${rdTag}${holeTag}: ${truncate(leg.teamA, 200)} to beat ${truncate(leg.teamB, 200)}`;
            } else if (leg.wagerType === '3ball') {
              const rdTag = leg.golfRound ? ` R${leg.golfRound}` : '';
              const holeTag = leg.golfHole ? ` H${leg.golfHole}` : '';
              const isTie = leg.teamA === 'Tie';
              legPick = isTie
                ? `3-Ball${rdTag}${holeTag}: Tie`
                : `3-Ball${rdTag}${holeTag}: ${truncate(leg.teamA, 200)} to win group`;
            }
          } else if (leg.betCategory === 'mlb_live') {
            if (leg.mlbLiveType === 'next_pitch') {
              const abN = parseInt(leg.npAbNumber) || '?';
              const pitchN = parseInt(leg.npPitchNumber) || '?';
              legPick = `Next Pitch: ${leg.nextPitchOutcome || '?'} — ${truncate(leg.pitcherName, 200) || '?'} to ${truncate(leg.batterName, 200) || '?'} (AB ${abN}, Pitch ${pitchN})`;
            } else if (leg.mlbLiveType === 'at_bat') {
              if (leg.abMarket === 'pitch_count') legPick = `AB #${leg.abNumber} Pitch Count O/U`;
              else if (leg.abMarket === 'pitch_count_exact') legPick = `AB #${leg.abNumber} Pitch Count Exact: ${leg.pitchCountExact}`;
              else if (leg.abMarket === 'exact_outcome') legPick = `AB #${leg.abNumber} Exact Outcome`;
              else if (leg.abMarket === 'on_base') legPick = `AB #${leg.abNumber} On Base`;
            } else if (leg.mlbLiveType === 'inning') {
              legPick = `Inn ${leg.inningNumber} ${leg.inningMarket || 'runs'}`;
            } else if (leg.mlbLiveType === 'pitch') {
              legPick = `${truncate(leg.pitcherName, 200) || 'Pitcher'} Pitch #${leg.pitchNumber || '?'}`;
            }
          } else {
            legPick = truncate(leg.propDescription) || truncate(leg.pick);
          }

          // Append fight/golf context
          if (['ufc', 'boxing'].includes(leg.sport)) {
            const parts = [];
            if (leg.fightRound) parts.push(`Rd ${leg.fightRound}`);
            if (leg.fightMethod) parts.push(FIGHT_METHOD_LABELS_P[leg.fightMethod] || leg.fightMethod);
            if (parts.length) legPick += ` (${parts.join(', ')})`;
          }
          if (leg.sport?.startsWith('golf')) {
            const parts = [];
            if (leg.golfRound) parts.push(`R${leg.golfRound}`);
            if (leg.golfHole) parts.push(`Hole ${leg.golfHole}`);
            if (parts.length) legPick += ` (${parts.join(', ')})`;
          }

          return {
            bet_id: bet.id,
            leg_number: i + 1,
            sport: leg.sport,
            bet_category: leg.betCategory,
            team_a: truncate(leg.teamA, 200) || null,
            team_b: truncate(leg.teamB, 200) || null,
            player_name: truncate(leg.playerName, 200) || null,
            prop_description: truncate(leg.propDescription) || null,
            pick: legPick,
            wager_type: leg.wagerType,
            spread_value: leg.spreadValue ? parseFloat(leg.spreadValue) : null,
            odds_american: leg.oddsAmerican ? parseInt(leg.oddsAmerican) : null,
            odds_decimal: leg.oddsAmerican ? americanToDecimal(parseInt(leg.oddsAmerican)) : null,
            event_start_time: leg.eventStartTime || null,
            status: 'open',
            period: leg.period || 'full_game',
            fight_round: leg.fightRound ? parseInt(leg.fightRound) : null,
            fight_method: leg.fightMethod || null,
            golf_hole: leg.golfHole ? parseInt(leg.golfHole) : null,
            golf_round: leg.golfRound ? parseInt(leg.golfRound) : null,
            match_player_a:  leg.matchPlayerA  ? truncate(leg.matchPlayerA,  200) : null,
            match_player_a2: leg.matchPlayerA2 ? truncate(leg.matchPlayerA2, 200) : null,
            match_player_b:  leg.matchPlayerB  ? truncate(leg.matchPlayerB,  200) : null,
            match_player_b2: leg.matchPlayerB2 ? truncate(leg.matchPlayerB2, 200) : null,
            match_player_c:  leg.matchPlayerC  ? truncate(leg.matchPlayerC,  200) : null,
          };
        });

        // Resolve ESPN game IDs for each parlay leg
        const untrackedLegs = [];
        for (const record of legRecords) {
          // Correct sport if GPT returned 'other' but team names match a known sport
          if ((!record.sport || record.sport === 'other') && (record.team_a || record.team_b)) {
            const inferred = espn.inferSportFromTeams(record.team_a, record.team_b);
            if (inferred) {
              console.log(`[OCR] Corrected leg sport from '${record.sport}' to '${inferred}' for ${record.team_a} vs ${record.team_b}`);
              record.sport = inferred;
            }
          }
          if (record.bet_category !== 'futures' && record.sport) {
            try {
              const resolved = await findBetGame(
                legs[record.leg_number - 1]?.espnGameId, record.sport, record.team_a, record.team_b, record.event_start_time
              );
              if (resolved) {
                record.espn_game_id = resolved.gameId;
              } else if (espn.ESPN_SUPPORTED.has(record.sport)) {
                untrackedLegs.push(record);
              }
            } catch (e) {
              console.error('[ESPN] Web parlay leg game ID resolve error:', e.message);
            }
          }
        }

        try {
          await db.createParlayLegs(legRecords);
        } catch (legErr) {
          // Roll back: delete the orphan bet so we don't leave a zero-leg bet record
          await supabase.from('bets').delete().eq('id', bet.id).catch(() => {});
          throw legErr;
        }

        // Notify if any parlay legs couldn't be matched to an ESPN game
        if (untrackedLegs.length > 0) {
          const legNames = untrackedLegs.map(r => `${r.sport}: ${r.team_a || '?'} vs ${r.team_b || '?'}`).join(', ');
          try {
            const discordUser = await discordClient?.users.fetch(targetDiscordId).catch(() => null);
            if (discordUser) await discordUser.send(
              `⚠️ **Tracking Notice** — Your parlay was saved but ${untrackedLegs.length} leg(s) couldn't be matched to ESPN yet.\nWe'll keep checking every 15 minutes.\n> Untracked: ${legNames}`
            ).catch(() => {});
          } catch {}
          try {
            const owner = await discordClient?.users.fetch(SITE_OWNER_ID).catch(() => null);
            if (owner) await owner.send(
              `⚠️ **[TRACKING ALERT]** Parlay saved with ${untrackedLegs.length} untracked leg(s).\nUser: <@${targetDiscordId}>\nLegs: ${legNames}`
            ).catch(() => {});
          } catch {}
        }

        const fullBet = await db.getBet(bet.id);

        // Props the grader can't read will never auto-grade: tell the bettor now
        const manualLegs = legRecords.filter(r => espn.needsManualGrade(r.sport, r.bet_category, r.prop_description, r.player_name)).map(r => `leg ${r.leg_number} (${r.prop_description})`);
        const gradeWarnings = manualLegs.length ? [`${manualLegs.join(', ')} can't be graded automatically, so it will need to be closed by hand.`] : [];

        // Respond immediately — Discord posting runs in background
        res.json({ success: true, slipNumber: bet.slip_number, betId: bet.id, warnings: gradeWarnings });

        setImmediate(async () => {
          try {
            // Post to Discord
            const channel = await discordClient.channels.fetch(channelId);
            const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder: AB } = require('discord.js');

            const imgBuffer = await generateBetCardImage(fullBet, displayName, req.user.avatar);
            const attachment = new AB(imgBuffer, { name: 'bet-card.png' });
            const sendPayload = { files: [attachment] };

            const pollRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(`tailbet_yes_${bet.id}`).setLabel('Yes').setStyle(ButtonStyle.Success),
              new ButtonBuilder().setCustomId(`tailbet_no_${bet.id}`).setLabel('No').setStyle(ButtonStyle.Danger),
            );

            const whaleContent = `🚨🚨🐋🍆🐋🍆🐋🍆 <@${targetDiscordId}> JUST SUBMITTED A MF'ING WHALE DICK BET! 🍆🐋🍆🐋🍆🐋🚨🚨\n\nARE YOU READY TO MAKE SOME MF'ING MONEY. #JMM`;
            sendPayload.components = [pollRow];
            sendPayload.content = buildContentWithLink(isWhale ? whaleContent : 'Are You Tailing This Bet?', fullBet.share_link);
            const message = await channel.send(sendPayload);
            await db.updateBetMessageId(bet.id, message.id);

            // Mirror to open bets channel
            try {
              const mirrorChannelId = slipChannels.boardFor(targetDiscordId, legRecords.length > 0 && legRecords.every(r => r.bet_category === 'futures'));
              const mirrorChannel = await discordClient.channels.fetch(mirrorChannelId);
              const mirrorImgBuffer = await generateBetCardImage(fullBet, displayName, req.user.avatar);
              const { AttachmentBuilder: ABMirror } = require('discord.js');
              const mirrorAttachment = new ABMirror(mirrorImgBuffer, { name: 'bet-card.png' });

              const mirrorPollRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`tailbet_yes_${bet.id}`).setLabel('Tail').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`tailbet_no_${bet.id}`).setLabel('Fade').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setLabel('Comment').setStyle(ButtonStyle.Link).setURL(`https://discord.com/channels/${guildId}/${channelId}/${message.id}`),
              );

              const mirrorPayload2 = { files: [mirrorAttachment], components: [mirrorPollRow] };
              if (bet.share_link) mirrorPayload2.content = buildContentWithLink('', bet.share_link);
              const mirrorMsg = await mirrorChannel.send(mirrorPayload2);
              await db.updateBetMirrorMessageId(bet.id, mirrorMsg.id, mirrorChannelId);

              // [SCOREBOARD DISABLED] Placeholder posting disabled — feature dormant
              // To re-enable: uncomment below and the matching code in single bet section (~line 2687)
              // try {
              //   const placeholderMsg = await mirrorChannel.send({ content: '📡 *Scoreboard will appear here when game starts*', flags: [4096] });
              //   await db.updateBetScoreboardMsgId(bet.id, placeholderMsg.id);
              // } catch (phErr) {
              //   console.error('[API] Scoreboard placeholder error (parlay):', phErr.message);
              // }
            } catch (mirrorErr) {
              console.error('[API] Mirror post error (parlay):', mirrorErr);
            }

            // Notify followers
            notifyFollowers(discordClient, targetDiscordId, guildId, fullBet, displayName, false);
          } catch (e) { console.error('[BG] Submit parlay Discord error:', e.message); }
        });

        return;

      } else {
        // ── Single bet ──
        const PERIOD_LABELS = { '1st_half': '1H', '2nd_half': '2H', '1st_quarter': '1Q', '2nd_quarter': '2Q', '3rd_quarter': '3Q', '4th_quarter': '4Q', '1st_period': '1P', '2nd_period': '2P', '3rd_period': '3P', '1st_set': '1S', 'first_3': 'F3', 'first_5': 'F5', '1st_inning': '1st Inn', '2nd_inning': '2nd Inn', '3rd_inning': '3rd Inn', '4th_inning': '4th Inn', '5th_inning': '5th Inn' };
        const FIGHT_METHOD_LABELS = { ko_tko: 'KO/TKO', submission: 'Sub', decision: 'Dec', unanimous_decision: 'UD', split_decision: 'SD', dq: 'DQ', points: 'Pts' };
        const periodTag = period && period !== 'full_game' ? ` (${PERIOD_LABELS[period] || period})` : '';

        if (betCategory === 'team_game' && !wagerType) {
          return res.status(400).json({ error: 'Pick a wager type (Moneyline, Spread, Over/Under...)' });
        }

        let finalPick = safePick;
        if (betCategory === 'futures') {
          if (!safeFuturesMarket || !safeFuturesSelection) {
            return res.status(400).json({ error: 'Missing futures market or selection' });
          }
          finalPick = `${safeFuturesMarket}: ${safeFuturesSelection}`;
        } else if (betCategory === 'team_game') {
          if (wagerType === 'moneyline') {
            finalPick = `${safeTeamA} ML${periodTag}`;
          } else if (wagerType === 'spread') {
            const sv = parseFloat(spreadValue);
            finalPick = `${safeTeamA} ${sv > 0 ? '+' : ''}${sv}${periodTag}`;
          } else if (wagerType === 'total') {
            const sv = parseFloat(spreadValue);
            finalPick = `${overUnder || 'Over'} ${Math.abs(sv)}${periodTag}`;
          } else if (wagerType === 'team_total') {
            const sv = parseFloat(spreadValue);
            finalPick = `${safeTeamA} ${overUnder || 'Over'} ${Math.abs(sv)}${periodTag}`;
          } else if (wagerType === 'nrfi') {
            finalPick = `NRFI ${safeTeamA} vs ${safeTeamB}`;
          } else if (wagerType === 'yrfi') {
            finalPick = `YRFI ${safeTeamA} vs ${safeTeamB}`;
          } else if (wagerType === 'homerun') {
            const hrDir = overUnder || 'Yes';
            if (hrDir === 'Yes' || hrDir === 'No') {
              finalPick = `${hrDir} HR ${safeTeamA} vs ${safeTeamB}`;
            } else {
              const sv = parseFloat(spreadValue);
              finalPick = `${hrDir} ${isNaN(sv) ? '' : Math.abs(sv) + ' '}HRs ${safeTeamA} vs ${safeTeamB}`;
            }
          } else if (wagerType === 'double_chance') {
            finalPick = `Double Chance: ${safeTeamA} or Draw`;
          } else if (wagerType === 'draw_no_bet') {
            finalPick = `Draw No Bet: ${safeTeamA}`;
          } else if (wagerType === '2ball') {
            const rdTag = golfRound ? ` R${golfRound}` : '';
            const holeTag = golfHole ? ` H${golfHole}` : '';
            const isTie = safeTeamA === 'Tie';
            finalPick = isTie
              ? `2-Ball${rdTag}${holeTag}: Tie`
              : `2-Ball${rdTag}${holeTag}: ${safeTeamA} to beat ${safeTeamB}`;
          } else if (wagerType === '3ball') {
            const rdTag = golfRound ? ` R${golfRound}` : '';
            const holeTag = golfHole ? ` H${golfHole}` : '';
            const isTie = safeTeamA === 'Tie';
            finalPick = isTie
              ? `3-Ball${rdTag}${holeTag}: Tie`
              : `3-Ball${rdTag}${holeTag}: ${safeTeamA} to win group`;
          }
        } else {
          finalPick = safePropDesc || safePick;
        }

        // MLB Live pick construction
        if (betCategory === 'mlb_live') {
          const { mlbLiveType, abNumber, abMarket, abDirection, abLine, pitchCountExact, exactOutcome, onBase,
                  inningNumber, inningMarket, inningDirection, inningLine, inningHomeRun,
                  pitcherName, pitchNumber, pitchMph, pitchDirection, mlbPlayerName,
                  batterName, nextPitchOutcome, npAbNumber, npPitchNumber } = req.body;
          const safeMLBPlayer = truncate(mlbPlayerName, 200);
          const safePitcher = truncate(pitcherName, 200);
          const safeBatter = truncate(batterName, 200);
          if (mlbLiveType === 'next_pitch') {
            const abN = parseInt(npAbNumber) || '?';
            const pitchN = parseInt(npPitchNumber) || '?';
            finalPick = `Next Pitch: ${nextPitchOutcome} — ${safePitcher || '?'} to ${safeBatter || '?'} (AB ${abN}, Pitch ${pitchN})`;
          } else if (mlbLiveType === 'at_bat') {
            if (abMarket === 'pitch_count') {
              finalPick = `AB #${abNumber} Pitch Count ${abDirection} ${abLine}`;
            } else if (abMarket === 'pitch_count_exact') {
              finalPick = `AB #${abNumber} Pitch Count Exact: ${pitchCountExact}`;
            } else if (abMarket === 'exact_outcome') {
              finalPick = `AB #${abNumber} Exact Outcome: ${exactOutcome}`;
            } else if (abMarket === 'on_base') {
              finalPick = `AB #${abNumber} On Base: ${onBase}`;
            }
            if (safeMLBPlayer) finalPick += ` (${safeMLBPlayer})`;
          } else if (mlbLiveType === 'inning') {
            if (inningMarket === 'runs') {
              finalPick = `Inning ${inningNumber} Runs ${inningDirection} ${inningLine}`;
            } else if (inningMarket === 'hits') {
              finalPick = `Inning ${inningNumber} Hits ${inningDirection} ${inningLine}`;
            } else if (inningMarket === 'home_run') {
              finalPick = `Inning ${inningNumber} HR: ${inningHomeRun}`;
            }
          } else if (mlbLiveType === 'pitch') {
            finalPick = `${safePitcher} Pitch #${pitchNumber} ${pitchDirection} ${pitchMph} MPH`;
          }
          if (safeTeamA || safeTeamB) {
            finalPick += ` | ${safeTeamA || '?'} vs ${safeTeamB || '?'}`;
          }
        }

        // Append fight/golf context to pick text
        if (['ufc', 'boxing'].includes(sport)) {
          const parts = [];
          if (fightRound) parts.push(`Rd ${fightRound}`);
          if (fightMethod) parts.push(FIGHT_METHOD_LABELS[fightMethod] || fightMethod);
          if (parts.length) finalPick += ` (${parts.join(', ')})`;
        }
        if (sport?.startsWith('golf')) {
          const parts = [];
          if (golfRound) parts.push(`R${golfRound}`);
          if (golfHole) parts.push(`Hole ${golfHole}`);
          if (parts.length) finalPick += ` (${parts.join(', ')})`;
        }

        const betData = {
          user_id: user.id,
          discord_id: targetDiscordId,
          guild_id: guildId,
          channel_id: channelId,
          bet_type: 'single',
          sport,
          bet_category: betCategory,
          team_a: safeTeamA || null,
          team_b: safeTeamB || null,
          player_name: safePlayerName || (betCategory === 'futures' && sport?.startsWith('golf') ? safeFuturesSelection : null),
          prop_description: safePropDesc || null,
          pick: finalPick,
          wager_type: wagerType,
          spread_value: spreadValue ? parseFloat(spreadValue) : null,
          odds_american: parsedOdds,
          odds_decimal: oddsDecimal,
          units: parsedUnits,
          bet_note: safeBetNote || null,
          share_link: safeShareLink || null,
          event_start_time: eventStartTime || null,
          is_whale: isWhale || false,
          is_retro: false,
          status: 'open',
          period: period || 'full_game',
          fight_round: fightRound ? parseInt(fightRound) : null,
          fight_method: fightMethod || null,
          golf_hole: golfHole ? parseInt(golfHole) : null,
          golf_round: golfRound ? parseInt(golfRound) : null,
          match_player_a:  matchPlayerA  ? truncate(matchPlayerA,  200) : null,
          match_player_a2: matchPlayerA2 ? truncate(matchPlayerA2, 200) : null,
          match_player_b:  matchPlayerB  ? truncate(matchPlayerB,  200) : null,
          match_player_b2: matchPlayerB2 ? truncate(matchPlayerB2, 200) : null,
          match_player_c:  matchPlayerC  ? truncate(matchPlayerC,  200) : null,
        };

        // Correct sport if GPT returned 'other' but team names match a known sport
        if ((!sport || sport === 'other') && (safeTeamA || safeTeamB)) {
          const inferred = espn.inferSportFromTeams(safeTeamA, safeTeamB);
          if (inferred) {
            console.log(`[OCR] Corrected sport from '${sport}' to '${inferred}' for ${safeTeamA} vs ${safeTeamB}`);
            sport = inferred;
            betData.sport = inferred;
          }
        }

        // Resolve ESPN game ID for live tracking
        if (betCategory !== 'futures' && sport) {
          try {
            const resolved = await findBetGame(req.body.espnGameId, sport, safeTeamA, safeTeamB, eventStartTime);
            if (resolved) {
              betData.espn_game_id = resolved.gameId;
            } else if (espn.ESPN_SUPPORTED.has(sport)) {
              // No game found — alert user and owner; retry poller will keep trying every 15 min
              try {
                const discordUser = await discordClient?.users.fetch(targetDiscordId).catch(() => null);
                if (discordUser) await discordUser.send(
                  `⚠️ **Tracking Notice** — Your bet was saved but we couldn't match it to an ESPN game yet.\nWe'll keep checking every 15 minutes and notify you when it's matched. If the game is far in the future this is normal.\n> Pick: ${finalPick}`
                ).catch(() => {});
              } catch {}
              try {
                const owner = await discordClient?.users.fetch(SITE_OWNER_ID).catch(() => null);
                if (owner) await owner.send(
                  `⚠️ **[TRACKING ALERT]** Single bet placed with no ESPN game ID.\nUser: <@${targetDiscordId}> | Sport: ${sport}\nPick: ${finalPick}\nEvent: ${eventStartTime || 'unknown'}`
                ).catch(() => {});
              } catch {}
            }
          } catch (e) {
            console.error('[ESPN] Web single bet game ID resolve error:', e.message);
          }
        }

        const bet = await db.createBet(betData, displayName);

        const gradeWarnings = espn.needsManualGrade(sport, betCategory, safePropDesc, safePlayerName) ? [`"${safePropDesc}" can't be graded automatically, so it will need to be closed by hand.`] : [];

        // Respond immediately — Discord posting runs in background
        res.json({ success: true, slipNumber: bet.slip_number, betId: bet.id, warnings: gradeWarnings });

        setImmediate(async () => {
          try {
            // Post to Discord
            const channel = await discordClient.channels.fetch(channelId);
            const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder: AB2 } = require('discord.js');

            const imgBuffer = await generateBetCardImage(bet, displayName, req.user.avatar);
            const attachment = new AB2(imgBuffer, { name: 'bet-card.png' });
            const sendPayload = { files: [attachment] };

            const pollRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(`tailbet_yes_${bet.id}`).setLabel('Yes').setStyle(ButtonStyle.Success),
              new ButtonBuilder().setCustomId(`tailbet_no_${bet.id}`).setLabel('No').setStyle(ButtonStyle.Danger),
            );

            const whaleContent = `🚨🚨🐋🍆🐋🍆🐋🍆 <@${targetDiscordId}> JUST SUBMITTED A MF'ING WHALE DICK BET! 🍆🐋🍆🐋🍆🐋🚨🚨\n\nARE YOU READY TO MAKE SOME MF'ING MONEY. #JMM`;
            sendPayload.components = [pollRow];
            sendPayload.content = buildContentWithLink(isWhale ? whaleContent : 'Are You Tailing This Bet?', bet.share_link);
            const message = await channel.send(sendPayload);
            await db.updateBetMessageId(bet.id, message.id);

            // Mirror to open bets channel
            try {
              const mirrorChannelId = slipChannels.boardFor(targetDiscordId, betCategory === 'futures' || wagerType === 'futures');
              const mirrorChannel = await discordClient.channels.fetch(mirrorChannelId);
              const mirrorImgBuffer = await generateBetCardImage(bet, displayName, req.user.avatar);
              const { AttachmentBuilder: ABMirror2 } = require('discord.js');
              const mirrorAttachment = new ABMirror2(mirrorImgBuffer, { name: 'bet-card.png' });

              const mirrorPollRow2 = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`tailbet_yes_${bet.id}`).setLabel('Tail').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`tailbet_no_${bet.id}`).setLabel('Fade').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setLabel('Comment').setStyle(ButtonStyle.Link).setURL(`https://discord.com/channels/${guildId}/${channelId}/${message.id}`),
              );

              const mirrorPayload = { files: [mirrorAttachment], components: [mirrorPollRow2] };
              if (bet.share_link) mirrorPayload.content = buildContentWithLink('', bet.share_link);
              const mirrorMsg = await mirrorChannel.send(mirrorPayload);
              await db.updateBetMirrorMessageId(bet.id, mirrorMsg.id, mirrorChannelId);

              // [SCOREBOARD DISABLED] Placeholder posting disabled — feature dormant
              // To re-enable: uncomment below and the matching code in parlay section (~line 2596)
              // try {
              //   const placeholderMsg = await mirrorChannel.send({ content: '📡 *Scoreboard will appear here when game starts*', flags: [4096] });
              //   await db.updateBetScoreboardMsgId(bet.id, placeholderMsg.id);
              // } catch (phErr) {
              //   console.error('[API] Scoreboard placeholder error (single):', phErr.message);
              // }
            } catch (mirrorErr) {
              console.error('[API] Mirror post error (single):', mirrorErr);
            }

            // Notify followers
            notifyFollowers(discordClient, targetDiscordId, guildId, bet, displayName, false);
          } catch (e) { console.error('[BG] Submit bet Discord error:', e.message); }
        });
      }
    } catch (err) {
      console.error('[API] Submit bet error:', err);
      res.status(500).json({ error: 'Failed to save bet' });
    }
  });

  // ─── LIVE SCOREBOARD ENDPOINTS ───

  // Get today's games for a sport
  app.get('/api/scoreboard/games/:sport', authMiddleware, async (req, res) => {
    try {
      const { sport } = req.params;
      const games = await espn.getTodaysGames(sport);
      res.json({ games });
    } catch (err) {
      console.error('[API] Scoreboard games error:', err);
      res.status(500).json({ error: 'Failed to fetch games' });
    }
  });

  // ─── Bet slip autofill ───
  // Upcoming games for the game picker: /api/suggest/games?sport=ncaa_mbb
  app.get('/api/suggest/games', authMiddleware, async (req, res) => {
    try {
      const sport = String(req.query.sport || '');
      if (!suggest.validSport(sport)) return res.status(400).json({ error: 'Bad sport' });
      res.json({ kind: suggest.kindOf(sport), games: await suggest.upcomingGames(sport, undefined, req.user.discordId) });
    } catch (err) {
      console.error('[API] Suggest games error:', err.message);
      res.json({ kind: 'none', games: [] });
    }
  });

  // Games added by hand for sports with no data feed (boxing, table tennis, Saudi basketball, ...)
  app.post('/api/events', authMiddleware, postLimiter, async (req, res) => {
    try {
      const { sport, a, b, start } = req.body || {};
      if (!suggest.validSport(String(sport || ''))) return res.status(400).json({ error: 'Pick a sport first' });
      const ev = manualEvents.add({ sport, a, b, start, by: req.user.discordId });
      suggest.clearCache?.(sport);
      res.json({ game: manualEvents.asGame(ev, req.user.discordId) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/events/:id', authMiddleware, async (req, res) => {
    try {
      const id = String(req.params.id || '').replace(/^m:/, '');
      const ok = manualEvents.remove(id, req.user.discordId, req.user.discordId === SITE_OWNER_ID);
      res.json({ success: ok });
    } catch (err) {
      res.status(403).json({ error: err.message });
    }
  });

  // Typing suggestions: /api/suggest?sport=nba&q=lak&role=team|player&guildId=...
  app.get('/api/suggest', authMiddleware, async (req, res) => {
    try {
      const sport = String(req.query.sport || '');
      if (!suggest.validSport(sport)) return res.status(400).json({ error: 'Bad sport' });
      const role = req.query.role === 'player' ? 'player' : 'team';
      const guildId = String(req.query.guildId || '');
      const member = req.user.guilds.some(g => g.id === guildId); // only read a server's history for its members
      res.json({ items: await suggest.suggest({ sport, q: req.query.q, role, guildId: member ? guildId : null }) });
    } catch (err) {
      console.error('[API] Suggest error:', err.message);
      res.json({ items: [] });
    }
  });

  // Get today's games for ALL sports
  app.get('/api/scoreboard/games', authMiddleware, async (req, res) => {
    try {
      const allGames = await espn.getAllTodaysGames();
      // Convert array to object keyed by sport
      const sportsObj = {};
      for (const { sport, games } of allGames) {
        sportsObj[sport] = games;
      }
      res.json({ sports: sportsObj });
    } catch (err) {
      console.error('[API] Scoreboard all games error:', err);
      res.status(500).json({ error: 'Failed to fetch games' });
    }
  });

  // Activate scoreboard for a specific bet (edits the placeholder under the mirror slip)
  app.post('/api/scoreboard/activate/:betId', authMiddleware, async (req, res) => {
    try {
      const bet = await db.getBet(req.params.betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      // Only bet owner or admin
      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });

      if (!bet.mirror_channel_id) {
        return res.status(400).json({ error: 'This bet has no mirror channel — it may have been created before mirroring was enabled.' });
      }

      // If no placeholder message exists yet (bet created before scoreboard feature), create one now
      if (!bet.mirror_scoreboard_msg_id) {
        try {
          const placeholderChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
          const placeholderMsg = await placeholderChannel.send('📡 *Scoreboard will appear here when activated*');
          await db.updateBetScoreboardMsgId(bet.id, placeholderMsg.id);
          bet.mirror_scoreboard_msg_id = placeholderMsg.id;
        } catch (phErr) {
          console.error('[API] Failed to create scoreboard placeholder:', phErr);
          return res.status(500).json({ error: 'Failed to create scoreboard placeholder in mirror channel' });
        }
      }

      if (bet.status !== 'open') {
        return res.status(400).json({ error: 'Bet is already closed' });
      }

      // Try to match this bet to an ESPN game
      const sport = bet.sport;
      if (!sport) return res.status(400).json({ error: 'No sport on this bet' });

      const games = await espn.getTodaysGames(sport);
      const game = espn.matchTeamToGame(bet.team_a, games) || espn.matchTeamToGame(bet.team_b, games);

      if (!game) {
        return res.status(404).json({ error: `No matching game found today for ${bet.team_a || bet.player_name || 'this bet'}. The game may not be scheduled today.` });
      }

      // Check if already tracking this bet
      const existing = await scoreboardDb.getScoreboardByBet(bet.id);
      if (existing) {
        return res.status(400).json({ error: 'Scoreboard already active for this bet' });
      }

      // Build prop tracking data
      const props = [];
      if (bet.bet_category === 'player_prop' && bet.player_name && bet.prop_description) {
        const parsed = espn.parsePropDescription(bet.prop_description, bet.sport, bet.player_name);
        if (parsed) {
          props.push({
            playerName: bet.player_name,
            direction: parsed.direction,
            line: parsed.line,
            stat: parsed.stat,
            espnKey: parsed.espnKey,
            currentStat: null,
            status: 'tracking',
          });
        }
      }
      // Parlay legs
      if (bet.parlay_legs) {
        for (const leg of bet.parlay_legs) {
          if (leg.bet_category === 'player_prop' && leg.player_name && leg.prop_description) {
            const parsed = espn.parsePropDescription(leg.prop_description, leg.sport, leg.player_name);
            if (parsed) {
              props.push({
                playerName: leg.player_name,
                direction: parsed.direction,
                line: parsed.line,
                stat: parsed.stat,
                espnKey: parsed.espnKey,
                currentStat: null,
                status: 'tracking',
              });
            }
          }
        }
      }

      // Generate scoreboard image
      const imgBuffer = await generateScoreboardImage(game, props);
      const { AttachmentBuilder: ABScore } = require('discord.js');
      const attachment = new ABScore(imgBuffer, { name: 'scoreboard.png' });

      // Edit the placeholder message in the mirror channel
      const mirrorChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
      const placeholderMsg = await mirrorChannel.messages.fetch(bet.mirror_scoreboard_msg_id);
      await placeholderMsg.edit({
        content: '',
        files: [attachment],
      });

      // Save to scoreboard tracking table
      const scoreboard = await scoreboardDb.createScoreboard({
        guildId: bet.guild_id,
        channelId: bet.mirror_channel_id,
        messageId: bet.mirror_scoreboard_msg_id,
        discordId: bet.discord_id,
        sport,
        espnGameId: game.id,
        homeTeam: game.home.name,
        awayTeam: game.away.name,
        betIds: [bet.id],
      });

      res.json({ success: true, scoreboardId: scoreboard.id, game: `${game.away.abbreviation} @ ${game.home.abbreviation}`, props: props.length });
    } catch (err) {
      console.error('[API] Scoreboard activate error:', err);
      res.status(500).json({ error: 'Failed to activate scoreboard' });
    }
  });

  // Deactivate scoreboard for a bet (revert to placeholder)
  app.post('/api/scoreboard/deactivate/:betId', authMiddleware, async (req, res) => {
    try {
      const bet = await db.getBet(req.params.betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      const isOwner = bet.discord_id === req.user.discordId;
      const admin = await isAdminInGuild(bet.guild_id, req.user.discordId);
      if (!isOwner && !admin) return res.status(403).json({ error: 'Not your bet' });

      const scoreboard = await scoreboardDb.getScoreboardByBet(bet.id);
      if (!scoreboard) return res.status(404).json({ error: 'No active scoreboard for this bet' });

      await scoreboardDb.endScoreboard(scoreboard.id);

      // Revert to placeholder text
      if (bet.mirror_channel_id && bet.mirror_scoreboard_msg_id) {
        try {
          const mirrorChannel = await discordClient.channels.fetch(bet.mirror_channel_id);
          const msg = await mirrorChannel.messages.fetch(bet.mirror_scoreboard_msg_id);
          await msg.edit({ content: '📡 *Scoreboard stopped*', files: [] });
        } catch (e) {}
      }

      res.json({ success: true });
    } catch (err) {
      console.error('[API] Scoreboard deactivate error:', err);
      res.status(500).json({ error: 'Failed to deactivate scoreboard' });
    }
  });

  // Check scoreboard status for a bet
  app.get('/api/scoreboard/status/:betId', authMiddleware, async (req, res) => {
    try {
      const scoreboard = await scoreboardDb.getScoreboardByBet(req.params.betId);
      res.json({ active: !!scoreboard, scoreboard: scoreboard || null });
    } catch (err) {
      res.json({ active: false, scoreboard: null });
    }
  });

  // Get active scoreboards for a guild
  app.get('/api/guilds/:guildId/scoreboards', authMiddleware, async (req, res) => {
    try {
      const scoreboards = await scoreboardDb.getActiveScoreboardsForGuild(req.params.guildId);
      res.json({ scoreboards });
    } catch (err) {
      console.error('[API] Scoreboards list error:', err);
      res.status(500).json({ error: 'Failed to fetch scoreboards' });
    }
  });

  // Preview a scoreboard image (no Discord post)
  app.get('/api/scoreboard/preview/:sport/:gameId', authMiddleware, async (req, res) => {
    try {
      const { sport, gameId } = req.params;
      const games = await espn.getTodaysGames(sport);
      const game = games.find(g => g.id === gameId);
      if (!game) return res.status(404).json({ error: 'Game not found' });

      const imgBuffer = await generateScoreboardImage(game);
      res.set('Content-Type', 'image/png');
      res.send(imgBuffer);
    } catch (err) {
      console.error('[API] Scoreboard preview error:', err);
      res.status(500).json({ error: 'Failed to generate preview' });
    }
  });

  // ─── AI Picks API ───
  const aiPicksDb = require('../database/aiPicks');

  app.get('/api/guilds/:guildId/ai-picks', authMiddleware, async (req, res) => {
    try {
      const picks = await aiPicksDb.getAllAiPicks(req.params.guildId);
      res.json((picks || []).filter(p => p.pick_type === 'robo_royal'));
    } catch (err) {
      console.error('[API] AI picks error:', err.message);
      res.status(500).json({ error: 'Failed to fetch AI picks' });
    }
  });

  app.get('/api/guilds/:guildId/ai-picks/record', authMiddleware, async (req, res) => {
    try {
      const record = await aiPicksDb.getAiPickRecord(req.params.guildId);
      const streak = await aiPicksDb.getAiPickStreak(req.params.guildId);
      const fullRecord = await aiPicksDb.getAiPickFullRecord(req.params.guildId);
      res.json({ record, streak, fullRecord });
    } catch (err) {
      console.error('[API] AI picks record error:', err.message);
      res.status(500).json({ error: 'Failed to fetch record' });
    }
  });

  app.get('/api/guilds/:guildId/ai-picks/leaderboard', authMiddleware, async (req, res) => {
    try {
      const lb = await aiPicksDb.getTailLeaderboard(req.params.guildId);
      // Resolve usernames
      const guild = discordClient?.guilds?.cache?.get(req.params.guildId);
      const enriched = [];
      for (const row of (lb || [])) {
        let username = row.discord_id;
        if (guild) {
          try {
            const member = await guild.members.fetch(row.discord_id);
            username = member.displayName || member.user.username;
          } catch {}
        }
        enriched.push({ ...row, username });
      }
      res.json(enriched);
    } catch (err) {
      console.error('[API] AI picks leaderboard error:', err.message);
      res.status(500).json({ error: 'Failed to fetch leaderboard' });
    }
  });

  // ─── MLB Analysis Routes ───
  const mlbAnalysisDb = require('../database/mlbAnalysis');

  app.get('/api/guilds/:guildId/mlb-analysis', authMiddleware, async (req, res) => {
    try {
      const { date, market_type } = req.query;
      if (!date || !market_type) {
        return res.status(400).json({ error: 'date and market_type are required' });
      }
      const allowed = ['nrfi', 'f5ml', 'teamtotal'];
      if (!allowed.includes(market_type)) {
        return res.status(400).json({ error: 'Invalid market_type' });
      }
      const entries = await mlbAnalysisDb.getAnalysisByDate(date, market_type, req.params.guildId);
      const record = await mlbAnalysisDb.getRecord(market_type, req.params.guildId);
      const todayRecord = await mlbAnalysisDb.getTodayRecord(market_type, req.params.guildId, date);
      const streak = await mlbAnalysisDb.getStreak(market_type, req.params.guildId);
      res.json({ entries, record, todayRecord, streak });
    } catch (err) {
      console.error('[API] MLB analysis error:', err.message);
      res.status(500).json({ error: 'Failed to fetch MLB analysis' });
    }
  });

  app.get('/api/guilds/:guildId/mlb-analysis/dates', authMiddleware, async (req, res) => {
    try {
      const { supabase } = require('../config/supabase');
      const { data, error } = await supabase
        .from('mlb_daily_analysis')
        .select('analysis_date')
        .eq('guild_id', req.params.guildId)
        .order('analysis_date', { ascending: false });
      if (error) throw error;
      const dates = [...new Set((data || []).map(r => r.analysis_date))];
      res.json(dates);
    } catch (err) {
      console.error('[API] MLB analysis dates error:', err.message);
      res.status(500).json({ error: 'Failed to fetch dates' });
    }
  });

  app.get('/api/guilds/:guildId/mlb-analysis/analytics', authMiddleware, async (req, res) => {
    try {
      const { market_type } = req.query;
      const allowed = ['nrfi', 'f5ml', 'teamtotal'];
      if (!allowed.includes(market_type)) return res.status(400).json({ error: 'Invalid market_type' });

      const entries = await mlbAnalysisDb.getAllResolved(market_type, req.params.guildId);

      function groupStats(arr) {
        const hits = arr.filter(e => e.status === 'hit').length;
        const misses = arr.filter(e => e.status === 'miss').length;
        const pushes = arr.filter(e => e.status === 'push').length;
        const denom = hits + misses;
        return { hits, misses, pushes, pct: denom > 0 ? Math.round(hits / denom * 1000) / 10 : null };
      }
      function byConf(arr) {
        return [
          { tier: '55–64%', min: 0, max: 65 },
          { tier: '65–74%', min: 65, max: 75 },
          { tier: '75%+', min: 75, max: 101 },
        ].map(t => ({ tier: t.tier, ...groupStats(arr.filter(e => e.confidence >= t.min && e.confidence < t.max)) }))
          .filter(t => t.hits + t.misses + t.pushes > 0);
      }
      const pct = (h, m) => h + m > 0 ? Math.round(h / (h + m) * 1000) / 10 : null;

      const overall = groupStats(entries);
      const result = { market: market_type, totalResolved: entries.length, overall, byConfidence: byConf(entries) };

      if (market_type === 'nrfi') {
        result.bySuggestion = ['NRFI', 'YRFI'].map(s => ({
          suggestion: s,
          ...groupStats(entries.filter(e => e.suggestion === s)),
        })).filter(s => s.hits + s.misses + s.pushes > 0);

        const teamMap = {};
        for (const e of entries) {
          for (const [role, abbr] of [['home', e.home_abbr], ['away', e.away_abbr]]) {
            if (!abbr) continue;
            const key = `${abbr}_${role}`;
            if (!teamMap[key]) teamMap[key] = { team: abbr, role, nrfiHits: 0, nrfiMisses: 0, yrfiHits: 0, yrfiMisses: 0 };
            const isNrfi = e.suggestion === 'NRFI';
            if (e.status === 'hit') isNrfi ? teamMap[key].nrfiHits++ : teamMap[key].yrfiHits++;
            else if (e.status === 'miss') isNrfi ? teamMap[key].nrfiMisses++ : teamMap[key].yrfiMisses++;
          }
        }
        result.byTeam = Object.values(teamMap).map(t => ({
          ...t,
          total: t.nrfiHits + t.nrfiMisses + t.yrfiHits + t.yrfiMisses,
          nrfiPct: pct(t.nrfiHits, t.nrfiMisses),
          yrfiPct: pct(t.yrfiHits, t.yrfiMisses),
        })).filter(t => t.total >= 3).sort((a, b) => b.total - a.total);

      } else if (market_type === 'f5ml') {
        result.bySide = ['home', 'away'].map(side => ({
          side,
          ...groupStats(entries.filter(e => e.line === side)),
        })).filter(s => s.hits + s.misses + s.pushes > 0);

        const oddsRanges = [
          { range: 'Heavy Fav (<-150)', test: o => o < -150 },
          { range: 'Fav (-150 to -110)', test: o => o >= -150 && o <= -110 },
          { range: "Pick'em (-109 to +109)", test: o => o > -110 && o < 110 },
          { range: 'Dog (+110 or more)', test: o => o >= 110 },
        ];
        result.byOddsRange = oddsRanges.map(r => ({
          range: r.range,
          ...groupStats(entries.filter(e => { const o = parseInt(e.odds); return !isNaN(o) && r.test(o); })),
        })).filter(r => r.hits + r.misses + r.pushes > 0);

        const teamMap = {};
        for (const e of entries) {
          const abbr = (e.suggestion || '').split(' ')[0];
          if (!abbr || abbr.length > 4) continue;
          if (!teamMap[abbr]) teamMap[abbr] = { team: abbr, hits: 0, misses: 0, pushes: 0 };
          if (e.status === 'hit') teamMap[abbr].hits++;
          else if (e.status === 'miss') teamMap[abbr].misses++;
          else if (e.status === 'push') teamMap[abbr].pushes++;
        }
        result.byPickedTeam = Object.values(teamMap).map(t => ({
          ...t, total: t.hits + t.misses + t.pushes,
          pct: pct(t.hits, t.misses),
        })).filter(t => t.total >= 3).sort((a, b) => b.total - a.total);

      } else if (market_type === 'teamtotal') {
        result.byDirection = ['Over', 'Under'].map(dir => ({
          direction: dir,
          ...groupStats(entries.filter(e => (e.suggestion || '').includes(dir))),
        })).filter(d => d.hits + d.misses + d.pushes > 0);

        result.bySide = ['home', 'away'].map(side => ({
          side, label: side === 'home' ? 'Home Team' : 'Away Team',
          ...groupStats(entries.filter(e => (e.espn_game_id || '').endsWith(`_${side}`))),
        })).filter(s => s.hits + s.misses + s.pushes > 0);

        const lineRanges = [
          { range: '≤3.5', test: l => l <= 3.5 },
          { range: '4.0–4.5', test: l => l >= 4.0 && l <= 4.5 },
          { range: '5.0+', test: l => l >= 5.0 },
        ];
        result.byLine = lineRanges.map(r => ({
          range: r.range,
          ...groupStats(entries.filter(e => { const l = parseFloat(e.line); return !isNaN(l) && r.test(l); })),
        })).filter(r => r.hits + r.misses + r.pushes > 0);

        const teamMap = {};
        for (const e of entries) {
          const abbr = (e.suggestion || '').split(' ')[0];
          const isOver = (e.suggestion || '').includes('Over');
          if (!abbr || abbr.length > 4) continue;
          if (!teamMap[abbr]) teamMap[abbr] = { team: abbr, overHits: 0, overMisses: 0, underHits: 0, underMisses: 0 };
          if (isOver) { if (e.status === 'hit') teamMap[abbr].overHits++; else if (e.status === 'miss') teamMap[abbr].overMisses++; }
          else { if (e.status === 'hit') teamMap[abbr].underHits++; else if (e.status === 'miss') teamMap[abbr].underMisses++; }
        }
        result.byTeam = Object.values(teamMap).map(t => ({
          ...t, total: t.overHits + t.overMisses + t.underHits + t.underMisses,
          overPct: pct(t.overHits, t.overMisses),
          underPct: pct(t.underHits, t.underMisses),
        })).filter(t => t.total >= 3).sort((a, b) => b.total - a.total);
      }

      res.json(result);
    } catch (err) {
      console.error('[API] MLB analytics error:', err.message);
      res.status(500).json({ error: 'Failed to compute analytics' });
    }
  });

  // ─── Live Tracker API ───
  // Returns live game data for a bet's ESPN game IDs
  // Stored start time → YYYYMMDD (ET). Handles ISO times and "Tue Dec 15 4:27 PM ET"; null if unknown.
  function etDay(start) {
    if (!start) return null;
    const d = new Date(start);
    if (!isNaN(d.getTime())) return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
    const m = String(start).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\b/i);
    if (!m) return null;
    const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 + 1;
    return `${new Date().getFullYear()}${String(month).padStart(2, '0')}${m[2].padStart(2, '0')}`;
  }

  // The game for a bet. A game chosen in the app's picker comes with its ESPN id, so use that rather than
  // guessing again from team names; it must still exist and involve a team on the slip.
  async function findBetGame(pickedId, sport, teamA, teamB, eventStartTime) {
    if (pickedId && /^\d{4,15}$/.test(String(pickedId))) {
      const game = await espn.findGameById(sport, String(pickedId), etDay(eventStartTime));
      if (game && (espn.matchTeamToGame(teamA, [game]) || espn.matchTeamToGame(teamB, [game]))) return { gameId: game.id, game };
    }
    return espn.resolveGameId(sport, teamA, teamB, eventStartTime);
  }

  app.get('/api/live-tracker/:betId', authMiddleware, async (req, res) => {
    try {
      const bet = await db.getBet(req.params.betId);
      if (!bet) return res.status(404).json({ error: 'Bet not found' });

      const results = {};

      // ── 2-ball / 3-ball golf matchup live tracking ──
      if (['2ball', '3ball'].includes(bet.wager_type) && bet.match_player_a && bet.match_player_b) {
        try {
          const matchData = await espn.getGolf2BallLive({
            playerA:  bet.match_player_a,
            playerA2: bet.match_player_a2 || null,
            playerB:  bet.match_player_b,
            playerB2: bet.match_player_b2 || null,
            playerC:  bet.match_player_c  || null,
            roundNum: bet.golf_round || null,
            holeNum:  bet.golf_hole  || null,
          });
          if (matchData) results.matchPlay = matchData;
        } catch (e) {
          console.error('[LiveTracker] 2-ball fetch error:', e.message);
        }
        return res.json(results);
      }

      // For single bets
      if (bet.espn_game_id && bet.sport) {
        // By id across yesterday/today/tomorrow: a late game stays on the previous day's scoreboard
        const game = await espn.findGameById(bet.sport, bet.espn_game_id, etDay(bet.event_start_time));
        if (game) {
          const trackerData = {
            gameId: game.id,
            state: game.state,
            period: game.period,
            clock: game.clock,
            detail: game.detail,
            home: { name: game.home.name, abbreviation: game.home.abbreviation, score: game.home.score },
            away: { name: game.away.name, abbreviation: game.away.abbreviation, score: game.away.score },
            linescores: game.linescores || { home: [], away: [] },
          };

          // Add player prop tracking if applicable
          if (bet.bet_category === 'player_prop' && bet.player_name && bet.prop_description && game.state !== 'pre') {
            try {
              const summary = await espn.getGameSummary(bet.sport, bet.espn_game_id);
              if (summary) {
                const parsed = espn.parsePropDescription(bet.prop_description, bet.sport, bet.player_name);
                const player = espn.findPlayer(summary.players, bet.player_name);
                if (parsed && player) {
                  trackerData.propTracker = {
                    playerName: bet.player_name,
                    stat: parsed.stat,
                    direction: parsed.direction,
                    line: parsed.line,
                    current: parseFloat(player.stats?.[parsed.espnKey]) || 0,
                  };
                }
              }
            } catch (e) {}
          }

          results.bet = trackerData;
        }
      }

      // For parlay legs
      if (bet.bet_type === 'parlay' && bet.parlay_legs?.length) {
        results.legs = {};
        // Group legs by sport to minimize API calls
        const sportLegs = {};
        for (const leg of bet.parlay_legs) {
          if (!leg.espn_game_id || !leg.sport) continue;
          if (!sportLegs[leg.sport]) sportLegs[leg.sport] = [];
          sportLegs[leg.sport].push(leg);
        }

        for (const [sport, legs] of Object.entries(sportLegs)) {
          for (const leg of legs) {
            // 2ball / 3ball matchup legs — use match-play live tracker instead of game scores
            if (['2ball', '3ball'].includes(leg.wager_type) && leg.match_player_a && leg.match_player_b) {
              try {
                const matchData = await espn.getGolf2BallLive({
                  playerA: leg.match_player_a,
                  playerA2: leg.match_player_a2 || null,
                  playerB: leg.match_player_b,
                  playerB2: leg.match_player_b2 || null,
                  playerC: leg.match_player_c || null,
                  roundNum: leg.golf_round || null,
                  holeNum:  leg.golf_hole  || null,
                });
                if (matchData) results.legs[leg.id] = { matchPlay: matchData };
              } catch (e) {
                console.error('[LiveTracker] 2ball parlay leg error:', e.message);
              }
              continue;
            }

            const game = await espn.findGameById(sport, leg.espn_game_id, etDay(leg.event_start_time || bet.event_start_time));
            if (!game) continue;

            const legData = {
              gameId: game.id,
              state: game.state,
              period: game.period,
              clock: game.clock,
              detail: game.detail,
              home: { name: game.home.name, abbreviation: game.home.abbreviation, score: game.home.score },
              away: { name: game.away.name, abbreviation: game.away.abbreviation, score: game.away.score },
              linescores: game.linescores || { home: [], away: [] },
            };

            // Player prop tracking for parlay legs
            if (leg.bet_category === 'player_prop' && leg.player_name && leg.prop_description && game.state !== 'pre') {
              try {
                const summary = await espn.getGameSummary(sport, leg.espn_game_id);
                if (summary) {
                  const parsed = espn.parsePropDescription(leg.prop_description, leg.sport, leg.player_name);
                  const player = espn.findPlayer(summary.players, leg.player_name);
                  if (parsed && player) {
                    legData.propTracker = {
                      playerName: leg.player_name,
                      stat: parsed.stat,
                      direction: parsed.direction,
                      line: parsed.line,
                      current: parseFloat(player.stats?.[parsed.espnKey]) || 0,
                    };
                  }
                }
              } catch (e) {}
            }

            results.legs[leg.id] = legData;
          }
        }
      }

      res.json(results);
    } catch (err) {
      console.error('[API] Live tracker error:', err.message);
      res.status(500).json({ error: 'Failed to fetch live data' });
    }
  });

  // ─── Bracket Challenge Routes ───
  require('./bracketRoutes')(app, { jwt, JWT_SECRET, discordClient, path });

  // Fallback — serve index.html for SPA
  app.get('/{*splat}', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  // Cleanup stale heartbeats every 30s
  setInterval(() => {
    const now = Date.now();
    for (const [id, u] of activeUsers) {
      if (now - u.lastSeen >= HEARTBEAT_TIMEOUT) activeUsers.delete(id);
    }
  }, 30000);

  return app;
}

module.exports = { createWebServer, setDiscordClient };
