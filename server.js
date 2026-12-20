'use strict';
const http = require('http');
const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Room, GameError } = require('./game');
const { createSongSource, createFakeSource } = require('./songs');

const PORT = process.env.PORT || 3000;
const source = process.env.FAKE_SONGS ? createFakeSource() : createSongSource();

const app = express();
app.disable('x-powered-by');
app.get('/healthz', (_req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

const rooms = new Map();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function newCode() {
  for (let i = 0; i < 50; i++) {
    let c = '';
    for (let j = 0; j < 4; j++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
  throw new GameError('Não foi possível criar a sala agora.');
}

function broadcast(room) {
  if (!room.conns) return;
  for (const [pid, ws] of room.conns) {
    if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'state', state: room.publicState(pid) }));
  }
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function attach(ws, room, pid) {
  if (ws.ctx && ws.ctx.room) detach(ws);
  const old = room.conns.get(pid);
  room.conns.set(pid, ws);
  ws.ctx = { room, pid };
  if (old && old !== ws) { old.ctx = null; try { old.close(); } catch (e) { /* ignore */ } }
  room.setConnected(pid, true);
  send(ws, { t: 'joined', code: room.code, pid });
  broadcast(room);
}

function detach(ws) {
  const ctx = ws.ctx;
  ws.ctx = null;
  if (!ctx) return;
  if (ctx.room.conns.get(ctx.pid) === ws) {
    ctx.room.conns.delete(ctx.pid);
    ctx.room.setConnected(ctx.pid, false);
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('close', () => detach(ws));
  ws.on('error', () => {});

  ws.on('message', async (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    try {
      if (m.t === 'create') {
        const room = new Room(newCode(), source, broadcast);
        room.conns = new Map();
        rooms.set(room.code, room);
        const p = room.addPlayer(m.name);
        attach(ws, room, p.id);
        return;
      }
      if (m.t === 'join') {
        const room = rooms.get(String(m.code || '').toUpperCase().trim());
        if (!room) throw new GameError('Sala não encontrada. Confira o código.');
        const p = room.addPlayer(m.name);
        attach(ws, room, p.id);
        return;
      }
      if (m.t === 'rejoin') {
        const room = rooms.get(String(m.code || '').toUpperCase());
        const p = room && room.byId(String(m.pid || ''));
        if (!p) return send(ws, { t: 'rejoin_failed' });
        attach(ws, room, p.id);
        return;
      }
      const ctx = ws.ctx;
      if (!ctx) return;
      const { room, pid } = ctx;
      switch (m.t) {
        case 'settings': room.setSettings(pid, m.settings || {}); break;
        case 'start': await room.start(pid); break;
        case 'place': room.place(pid, m); break;
        case 'steal': room.steal(pid, m.slot); break;
        case 'pass': room.pass(pid); break;
        case 'skip': await room.skipSong(pid); break;
        case 'next': await room.next(pid); break;
        case 'hostskip': await room.hostSkipTurn(pid); break;
        case 'reset': room.reset(pid); break;
        default: break;
      }
    } catch (e) {
      if (e instanceof GameError) send(ws, { t: 'error', message: e.message });
      else { console.error(e); send(ws, { t: 'error', message: 'Algo deu errado. Tente novamente.' }); }
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { /* ignore */ }
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = room.players.some((p) => p.connected);
    if (!anyone && now - room.lastActive > 30 * 60 * 1000) rooms.delete(code);
  }
}, 30000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log('Soundguess rodando na porta ' + PORT));
}

module.exports = { server };
