// Rooms let phones follow and play along with a game running on the main screen.
// The main screen (host) owns all game logic. This module only relays: the host
// publishes its public state, and players' actions are forwarded to the host.
// Rooms live in memory; the host recreates its room if the API restarts.
const express = require('express');
const crypto = require('crypto');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{5}$`);
const ID_PATTERN = /^[0-9a-f]{32}$/;
const MAX_ROOMS = 200;
const MAX_PLAYERS = 60;
const ACTION_HISTORY = 200;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const HEARTBEAT_MS = 20 * 1000;
const ACTION_TYPES = ['join', 'select', 'guess', 'next'];

const rooms = new Map();
const router = express.Router();

const randomId = () => crypto.randomBytes(16).toString('hex');

function newCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function openStream(req, res, onClose) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no' // tell nginx to pass events on immediately
  });
  res.write('retry: 2000\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  req.on('close', () => {
    clearInterval(heartbeat);
    onClose();
  });
}

function send(stream, event, data, id) {
  if (!stream) return;
  stream.write(`${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function closeRoom(room) {
  rooms.delete(room.code);
  if (room.host) room.host.end();
  room.players.forEach(player => player.stream && player.stream.end());
}

function makeSpace() {
  if (rooms.size < MAX_ROOMS) return true;
  const idle = [...rooms.values()].filter(room => !room.host).sort((a, b) => a.lastUsed - b.lastUsed)[0];
  if (!idle) return false;
  closeRoom(idle);
  return true;
}

setInterval(() => {
  const limit = Date.now() - ROOM_TTL_MS;
  rooms.forEach(room => { if (room.lastUsed < limit) closeRoom(room); });
}, 10 * 60 * 1000).unref();

router.param('code', (req, res, next, code) => {
  req.room = rooms.get(String(code).toUpperCase());
  if (!req.room) return res.status(404).json({ error: 'Room not found' });
  next();
});

function requireHost(req, res, next) {
  if ((req.get('X-Host-Token') || req.query.token) !== req.room.hostToken) {
    return res.status(403).json({ error: 'Not the host of this room' });
  }
  next();
}

function requirePlayer(req, res, next) {
  const id = String((req.body && req.body.playerId) || req.query.player || '');
  const token = String((req.body && req.body.token) || req.query.token || '');
  const player = req.room.players.get(id);
  if (!player || player.token !== token) {
    return res.status(403).json({ error: 'Unknown player' });
  }
  req.player = player;
  next();
}

// Create a room, or resume one when the host sends the code and token it already has
router.post('/', (req, res) => {
  const { code, hostToken } = req.body || {};
  const resuming = CODE_PATTERN.test(code) && ID_PATTERN.test(hostToken);
  const existing = resuming && rooms.get(code);
  if (existing && existing.hostToken === hostToken) {
    return res.json({ code, hostToken, seq: existing.seq });
  }
  if (!makeSpace()) return res.status(503).json({ error: 'Too many active rooms' });

  const reuse = resuming && !existing;
  const room = {
    code: reuse ? code : newCode(),
    hostToken: reuse ? hostToken : randomId(),
    host: null,
    state: null,
    players: new Map(),
    actions: [],
    // Time-based so numbering keeps increasing when a room is recreated
    seq: Date.now(),
    lastUsed: Date.now()
  };
  rooms.set(room.code, room);
  res.status(201).json({ code: room.code, hostToken: room.hostToken, seq: room.seq });
});

// Host publishes the state that players may see
router.put('/:code/state', requireHost, (req, res) => {
  const { room } = req;
  room.state = req.body;
  room.lastUsed = Date.now();
  room.players.forEach(player => send(player.stream, 'state', room.state));
  res.status(204).end();
});

// Host listens for player actions. Missed actions are replayed after a reconnect.
router.get('/:code/host', requireHost, (req, res) => {
  const { room } = req;
  if (room.host) room.host.end();
  openStream(req, res, () => { if (room.host === res) room.host = null; });
  room.host = res;
  const after = Number(req.get('Last-Event-ID') || req.query.after) || 0;
  room.actions.filter(action => action.seq > after).forEach(action => send(res, 'action', action, action.seq));
  send(res, 'presence', [...room.players.values()].filter(p => p.stream).map(p => p.id));
});

function notifyPresence(room) {
  send(room.host, 'presence', [...room.players.values()].filter(p => p.stream).map(p => p.id));
}

// Public info shown before joining
router.get('/:code', (req, res) => {
  res.json({ code: req.room.code, state: req.room.state });
});

// A phone gets its own identity. The id is public, the token is not.
router.post('/:code/players', (req, res) => {
  const { room } = req;
  if (room.players.size >= MAX_PLAYERS) return res.status(409).json({ error: 'Room is full' });
  const player = { id: randomId(), token: randomId(), stream: null };
  room.players.set(player.id, player);
  res.status(201).json({ playerId: player.id, token: player.token });
});

router.get('/:code/events', requirePlayer, (req, res) => {
  const { room, player } = req;
  if (player.stream) player.stream.end();
  openStream(req, res, () => {
    if (player.stream === res) {
      player.stream = null;
      notifyPresence(room);
    }
  });
  player.stream = res;
  if (room.state) send(res, 'state', room.state);
  notifyPresence(room);
});

router.post('/:code/actions', requirePlayer, (req, res) => {
  const { room, player } = req;
  const { type, turn, position, name, teamId, teamName, replaces } = req.body.action || {};
  if (!ACTION_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid action' });

  const action = { seq: ++room.seq, type, playerId: player.id };
  if (type === 'join') {
    action.name = String(name || '').trim().slice(0, 20);
    action.teamId = Number.isInteger(teamId) ? teamId : null;
    action.teamName = String(teamName || '').trim().slice(0, 20);
    action.replaces = ID_PATTERN.test(replaces) ? replaces : null;
    if (!action.name) return res.status(400).json({ error: 'Name required' });
  } else {
    if (!Number.isInteger(turn)) return res.status(400).json({ error: 'Turn required' });
    action.turn = turn;
    if (type !== 'next') {
      if (!Number.isInteger(position)) return res.status(400).json({ error: 'Position required' });
      action.position = position;
    }
  }

  room.lastUsed = Date.now();
  room.actions.push(action);
  if (room.actions.length > ACTION_HISTORY) room.actions.shift();
  send(room.host, 'action', action, action.seq);
  res.status(202).json({ ok: true });
});

module.exports = router;
