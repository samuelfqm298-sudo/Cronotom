'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Room, matchTitle, matchArtist } = require('../game');
const { groupResults, norm } = require('../songs');

function makeSource(years) {
  let i = 0;
  return {
    async fetch() {
      const out = [];
      for (let k = 0; k < 5; k++) {
        const y = years[i % years.length];
        i++;
        out.push({ id: 's' + i, key: 'k' + i, title: 'Song ' + i, artist: 'Artist ' + i, year: y, art: '', previewUrl: 'x' });
      }
      return out;
    }
  };
}

async function setup(nPlayers, years) {
  const room = new Room('TEST', makeSource(years), () => {});
  const ps = [];
  for (let i = 0; i < nPlayers; i++) ps.push(room.addPlayer('P' + i));
  await room.start(ps[0].id);
  return { room, ps };
}

test('texto: títulos e artistas com tolerância', () => {
  assert.ok(matchTitle('bohemian rhapsody', 'Bohemian Rhapsody (Remastered 2011)'));
  assert.ok(matchTitle('Imagne', 'Imagine'));
  assert.ok(!matchTitle('Hello', 'Imagine'));
  assert.ok(matchArtist('Legiao Urbana', 'Legião Urbana'));
  assert.ok(matchArtist('Jorge', 'Jorge & Mateus'));
  assert.ok(!matchArtist('', 'Queen'));
});

test('agrupamento usa o ano mais antigo e filtra ao vivo/karaokê', () => {
  const base = { artistName: 'Queen', collectionName: 'X', previewUrl: 'p', artworkUrl100: 'a/100x100.jpg' };
  const songs = groupResults([
    { ...base, trackId: 1, trackName: 'Radio Ga Ga - Remastered 2011', releaseDate: '2011-01-01T00:00:00Z' },
    { ...base, trackId: 2, trackName: 'Radio Ga Ga', releaseDate: '1984-03-26T00:00:00Z' },
    { ...base, trackId: 3, trackName: 'Radio Ga Ga (Live)', releaseDate: '1986-01-01T00:00:00Z' },
    { ...base, trackId: 4, trackName: 'Karaoke Song', releaseDate: '1990-01-01T00:00:00Z' }
  ], norm('Queen'));
  assert.strictEqual(songs.length, 1);
  assert.strictEqual(songs[0].year, 1984);
  assert.strictEqual(songs[0].title, 'Radio Ga Ga');
});

test('início: cada jogador recebe 1 carta e 2 fichas; música oculta até a revelação', async () => {
  const { room, ps } = await setup(3, [1980, 1990, 2000]);
  assert.strictEqual(room.phase, 'placing');
  for (const p of room.players) { assert.strictEqual(p.timeline.length, 1); assert.strictEqual(p.tokens, 2); }
  const st = room.publicState(ps[1].id);
  assert.strictEqual(st.current.result, null);
  assert.ok(!('title' in st.current));
  assert.ok(!JSON.stringify(st.current).includes('Song'));
});

test('jogada correta leva a carta e ordena a linha do tempo', async () => {
  const { room } = await setup(2, [1980]);
  const act = room.active();
  act.timeline = [{ id: 'a', title: 'A', artist: 'A', year: 1970 }, { id: 'b', title: 'B', artist: 'B', year: 1990 }];
  room.current.song.year = 1980;
  room.place(act.id, { slot: 1, title: '', artist: '' });
  assert.strictEqual(room.phase, 'challenge');
  room.pass(room.players.find((p) => p.id !== act.id).id);
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(room.current.result.correct, true);
  assert.deepStrictEqual(act.timeline.map((s) => s.year), [1970, 1980, 1990]);
});

test('roubo: custa ficha, ganha a carta no próprio baralho', async () => {
  const { room } = await setup(3, [1980]);
  const act = room.active();
  const [x, y] = room.players.filter((p) => p.id !== act.id);
  act.timeline = [{ id: 'a', year: 1960, title: 'A', artist: 'A' }, { id: 'b', year: 1990, title: 'B', artist: 'B' }];
  room.current.song.year = 1980;
  room.place(act.id, { slot: 0, title: '', artist: '' }); // errado
  assert.throws(() => room.steal(x.id, 0), /já foi escolhida/);
  room.steal(x.id, 1); // certo
  assert.strictEqual(x.tokens, 1);
  room.pass(y.id);
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(room.current.result.winnerId, x.id);
  assert.strictEqual(x.timeline.length, 2);
  assert.strictEqual(act.timeline.length, 2);
});

test('ficha por acertar título e artista; sem fichas ninguém bloqueia', async () => {
  const { room } = await setup(2, [1980]);
  const act = room.active();
  const other = room.players.find((p) => p.id !== act.id);
  other.tokens = 0;
  act.timeline = [{ id: 'a', year: 1970, title: 'A', artist: 'A' }];
  const s = room.current.song;
  s.year = 1980; s.title = 'Imagine'; s.artist = 'John Lennon';
  room.place(act.id, { slot: 1, title: 'imagine', artist: 'john lennon' });
  assert.strictEqual(room.phase, 'reveal'); // outros sem ficha: resolve na hora
  assert.strictEqual(act.tokens, 3);
  assert.strictEqual(room.current.result.tokenAwarded, true);
});

test('vitória ao completar o alvo e reinício', async () => {
  const { room } = await setup(2, [1980]);
  room.settings.target = 3;
  const act = room.active();
  const other = room.players.find((p) => p.id !== act.id);
  other.tokens = 0;
  act.timeline = [{ id: 'a', year: 1970, title: 'A', artist: 'A' }, { id: 'b', year: 1990, title: 'B', artist: 'B' }];
  room.current.song.year = 1980;
  room.place(act.id, { slot: 1, title: '', artist: '' });
  assert.strictEqual(room.phase, 'ended');
  assert.strictEqual(room.winnerId, act.id);
  room.reset(room.hostId);
  assert.strictEqual(room.phase, 'lobby');
  assert.strictEqual(room.players[0].timeline.length, 0);
});

test('limite de 10 jogadores e sala só aceita entrada no lobby', async () => {
  const room = new Room('T2', makeSource([1980]), () => {});
  for (let i = 0; i < 10; i++) room.addPlayer('J' + i);
  assert.throws(() => room.addPlayer('extra'), /Sala cheia/);
});

test('passar a vez avança o turno e pular música gasta ficha', async () => {
  const { room } = await setup(3, [1980, 1960, 2000]);
  const act = room.active();
  const first = room.current.song.id;
  await room.skipSong(act.id);
  assert.strictEqual(act.tokens, 1);
  assert.notStrictEqual(room.current.song.id, first);
  const idx = room.turn;
  await room.hostSkipTurn(room.hostId);
  assert.notStrictEqual(room.turn, idx);
  assert.strictEqual(room.phase, 'placing');
});
