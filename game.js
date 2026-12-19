'use strict';
const crypto = require('crypto');
const { norm } = require('./songs');

const MAX_PLAYERS = 10;
const START_TOKENS = 2;
const MAX_TOKENS = 5;
const CHALLENGE_MS = 20000;

class GameError extends Error {}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

function similar(a, b) {
  return 1 - lev(a, b) / Math.max(a.length, b.length);
}

function matchTitle(guess, truth) {
  const g = norm(guess), t = norm(truth);
  return !!g && !!t && (g === t || similar(g, t) >= 0.8);
}

function matchArtist(guess, truth) {
  const g = norm(guess);
  if (!g) return false;
  const cands = [truth].concat(String(truth).split(/\s*(?:,|&|\/| e | and )\s*/i));
  return cands.some((c) => {
    const t = norm(c);
    return !!t && (g === t || similar(g, t) >= 0.8);
  });
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const pubSong = (s) => ({ id: s.id, title: s.title, artist: s.artist, year: s.year, art: s.art });

class Room {
  constructor(code, source, onChange) {
    this.code = code;
    this.source = source;
    this.onChange = onChange || (() => {});
    this.players = [];
    this.hostId = null;
    this.phase = 'lobby'; // lobby | loading | placing | challenge | reveal | ended
    this.settings = { mode: 'known', country: 'BR', target: 10 };
    this.pool = [];
    this.seen = new Set();
    this.order = [];
    this.turn = 0;
    this.current = null;
    this.winnerId = null;
    this.timer = null;
    this.filling = null;
    this.notice = null;
    this.lastActive = Date.now();
  }

  emit() { this.lastActive = Date.now(); this.onChange(this); }
  byId(id) { return this.players.find((p) => p.id === id); }
  active() { return this.byId(this.order[this.turn]); }
  requireHost(pid) { if (pid !== this.hostId) throw new GameError('Só o anfitrião pode fazer isso.'); }
  need(phase) { if (this.phase !== phase) throw new GameError('Ação indisponível agora.'); }

  addPlayer(name) {
    if (this.phase !== 'lobby') throw new GameError('A partida já começou.');
    if (this.players.length >= MAX_PLAYERS) throw new GameError('Sala cheia (máximo de ' + MAX_PLAYERS + ' jogadores).');
    let base = String(name || '').trim().slice(0, 16) || 'Jogador';
    let finalName = base, i = 2;
    while (this.players.some((p) => p.name.toLowerCase() === finalName.toLowerCase())) finalName = base + ' ' + i++;
    const p = { id: crypto.randomBytes(8).toString('hex'), name: finalName, tokens: START_TOKENS, timeline: [], connected: true };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.emit();
    return p;
  }

  setConnected(pid, connected) {
    const p = this.byId(pid);
    if (!p) return;
    p.connected = connected;
    if (!connected && this.hostId === pid) {
      const next = this.players.find((x) => x.connected);
      if (next) this.hostId = next.id;
    }
    this.emit();
    if (!connected && this.phase === 'challenge') this.checkEarly();
  }

  setSettings(pid, s) {
    this.requireHost(pid);
    this.need('lobby');
    if (s.mode === 'known' || s.mode === 'random') this.settings.mode = s.mode;
    if (/^[A-Z]{2}$/.test(s.country)) this.settings.country = s.country;
    const t = Number(s.target);
    if (Number.isInteger(t) && t >= 3 && t <= 15) this.settings.target = t;
    this.emit();
  }

  async ensure(n) {
    for (let i = 0; i < 3 && this.pool.length < n; i++) await this.fillPool(n);
  }

  fillPool(min) {
    if (this.filling) return this.filling;
    this.filling = (async () => {
      let fails = 0;
      while (this.pool.length < min && fails < 6) {
        try {
          const batch = await this.source.fetch(this.settings);
          let added = 0;
          for (const s of batch) {
            if (this.seen.has(s.id) || this.seen.has(s.key)) continue;
            this.seen.add(s.id); this.seen.add(s.key);
            this.pool.push(s); added++;
          }
          if (!added) fails++;
        } catch (e) { fails++; }
      }
      this.pool = shuffle(this.pool);
    })().finally(() => { this.filling = null; });
    return this.filling;
  }

  async takeSong() {
    if (!this.pool.length) await this.ensure(1);
    if (!this.pool.length) throw new GameError('Não consegui carregar músicas agora. Tente novamente.');
    const s = this.pool.shift();
    if (this.pool.length < 4) this.ensure(4).catch(() => {});
    return s;
  }

  async start(pid) {
    this.requireHost(pid);
    this.need('lobby');
    if (this.players.length < 2) throw new GameError('São necessários pelo menos 2 jogadores.');
    this.phase = 'loading';
    this.notice = 'Preparando o baralho…';
    this.emit();
    try {
      await this.ensure(this.players.length + 2);
      if (this.pool.length < this.players.length + 1) throw new GameError('Não consegui carregar músicas suficientes. Tente novamente.');
    } catch (e) {
      this.phase = 'lobby'; this.notice = null; this.emit();
      throw e;
    }
    for (const p of this.players) { p.timeline = [this.pool.shift()]; p.tokens = START_TOKENS; }
    this.order = shuffle(this.players.map((p) => p.id));
    this.turn = 0;
    this.winnerId = null;
    await this.beginTurn();
  }

  async beginTurn() {
    this.phase = 'loading';
    this.notice = null;
    this.emit();
    try {
      const song = await this.takeSong();
      this.current = { song, slot: null, guess: null, challenges: [], acted: new Set(), deadline: null, result: null };
      this.phase = 'placing';
    } catch (e) {
      this.phase = 'lobby';
      this.notice = e.message;
      this.current = null;
    }
    this.emit();
  }

  place(pid, { slot, title, artist }) {
    this.need('placing');
    const act = this.active();
    if (act.id !== pid) throw new GameError('Não é a sua vez.');
    slot = Number(slot);
    if (!Number.isInteger(slot) || slot < 0 || slot > act.timeline.length) throw new GameError('Posição inválida.');
    const c = this.current;
    c.slot = slot;
    c.guess = { title: String(title || '').slice(0, 100), artist: String(artist || '').slice(0, 100) };
    this.phase = 'challenge';
    c.deadline = Date.now() + CHALLENGE_MS;
    this.timer = setTimeout(() => this.resolve(), CHALLENGE_MS);
    if (this.timer.unref) this.timer.unref();
    this.emit();
    this.checkEarly();
  }

  steal(pid, slot) {
    this.need('challenge');
    const act = this.active();
    const p = this.byId(pid);
    const c = this.current;
    if (!p || pid === act.id) throw new GameError('Você não pode roubar a própria jogada.');
    if (c.acted.has(pid)) throw new GameError('Você já decidiu nesta rodada.');
    if (p.tokens < 1) throw new GameError('Você não tem fichas.');
    slot = Number(slot);
    if (!Number.isInteger(slot) || slot < 0 || slot > act.timeline.length) throw new GameError('Posição inválida.');
    if (slot === c.slot || c.challenges.some((x) => x.slot === slot)) throw new GameError('Essa posição já foi escolhida.');
    p.tokens -= 1;
    c.acted.add(pid);
    c.challenges.push({ pid, slot });
    this.emit();
    this.checkEarly();
  }

  pass(pid) {
    this.need('challenge');
    const c = this.current;
    if (pid === this.active().id) throw new GameError('Você já jogou.');
    if (!this.byId(pid)) throw new GameError('Jogador desconhecido.');
    c.acted.add(pid);
    this.emit();
    this.checkEarly();
  }

  checkEarly() {
    if (this.phase !== 'challenge') return;
    const c = this.current;
    const act = this.active();
    const pending = this.players.filter((p) => p.id !== act.id && p.connected && p.tokens >= 1 && !c.acted.has(p.id));
    if (!pending.length) this.resolve();
  }

  resolve() {
    if (this.phase !== 'challenge') return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const c = this.current;
    const act = this.active();
    const tl = act.timeline;
    const year = c.song.year;
    const fits = (slot) => (slot === 0 || tl[slot - 1].year <= year) && (slot === tl.length || year <= tl[slot].year);

    let winnerId = null;
    if (fits(c.slot)) winnerId = act.id;
    else {
      const w = c.challenges.find((x) => fits(x.slot));
      if (w) winnerId = w.pid;
    }

    const titleOk = matchTitle(c.guess.title, c.song.title);
    const artistOk = matchArtist(c.guess.artist, c.song.artist);
    const tokenAwarded = titleOk && artistOk && act.tokens < MAX_TOKENS;
    if (titleOk && artistOk) act.tokens = Math.min(MAX_TOKENS, act.tokens + 1);

    if (winnerId) {
      const w = this.byId(winnerId);
      let idx = w.timeline.findIndex((s) => s.year > year);
      if (idx < 0) idx = w.timeline.length;
      w.timeline.splice(idx, 0, c.song);
    }

    c.result = {
      song: pubSong(c.song),
      correct: winnerId === act.id,
      winnerId,
      tokenAwarded,
      guess: { title: c.guess.title, artist: c.guess.artist, titleOk, artistOk }
    };

    const winner = winnerId ? this.byId(winnerId) : null;
    if (winner && winner.timeline.length >= this.settings.target) {
      this.phase = 'ended';
      this.winnerId = winner.id;
    } else {
      this.phase = 'reveal';
    }
    this.emit();
  }

  async next(pid) {
    this.need('reveal');
    if (pid !== this.hostId && pid !== this.active().id) throw new GameError('Só o jogador da vez ou o anfitrião pode avançar.');
    this.advance();
    await this.beginTurn();
  }

  advance() {
    const n = this.order.length;
    for (let i = 1; i <= n; i++) {
      const idx = (this.turn + i) % n;
      if (this.byId(this.order[idx]).connected) { this.turn = idx; return; }
    }
    this.turn = (this.turn + 1) % n;
  }

  async skipSong(pid) {
    this.need('placing');
    const act = this.active();
    if (act.id !== pid) throw new GameError('Não é a sua vez.');
    if (act.tokens < 1) throw new GameError('Você não tem fichas.');
    act.tokens -= 1;
    this.phase = 'loading';
    this.emit();
    try {
      this.current.song = await this.takeSong();
    } catch (e) {
      act.tokens += 1;
      this.phase = 'placing';
      this.emit();
      throw e;
    }
    this.phase = 'placing';
    this.emit();
  }

  async hostSkipTurn(pid) {
    this.requireHost(pid);
    if (this.phase !== 'placing' && this.phase !== 'challenge') throw new GameError('Ação indisponível agora.');
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    // devolve as fichas gastas em roubos desta rodada
    for (const ch of this.current.challenges) this.byId(ch.pid).tokens += 1;
    this.advance();
    await this.beginTurn();
  }

  reset(pid) {
    this.requireHost(pid);
    if (this.phase !== 'ended') throw new GameError('Ação indisponível agora.');
    for (const p of this.players) { p.timeline = []; p.tokens = START_TOKENS; }
    this.order = []; this.turn = 0; this.current = null; this.winnerId = null; this.notice = null;
    this.phase = 'lobby';
    this.emit();
  }

  publicState(pid) {
    const c = this.current;
    const act = this.order.length ? this.active() : null;
    const showCurrent = c && ['placing', 'challenge', 'reveal', 'ended'].includes(this.phase);
    return {
      code: this.code,
      phase: this.phase,
      notice: this.notice,
      me: pid,
      hostId: this.hostId,
      settings: this.settings,
      target: this.settings.target,
      activeId: act && this.phase !== 'lobby' ? act.id : null,
      winnerId: this.winnerId,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, tokens: p.tokens, connected: p.connected,
        timeline: p.timeline.map(pubSong)
      })),
      current: showCurrent ? {
        previewUrl: c.song.previewUrl,
        songId: c.song.id,
        slot: c.slot,
        challenges: c.challenges.map((x) => ({ pid: x.pid, slot: x.slot })),
        acted: [...c.acted],
        msLeft: this.phase === 'challenge' ? Math.max(0, c.deadline - Date.now()) : 0,
        result: c.result
      } : null
    };
  }
}

module.exports = { Room, GameError, MAX_PLAYERS, CHALLENGE_MS, matchTitle, matchArtist };
