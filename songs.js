'use strict';
// Fonte de músicas: iTunes Search API (gratuita, sem chave, com trecho de 30s e data de lançamento).
// Uma chamada devolve até 50 faixas; agrupamos por título+artista e usamos o ANO MAIS ANTIGO
// encontrado, para evitar anos de remasterizações e coletâneas.

const ARTISTS = [
  // Brasil
  'Legião Urbana', 'Titãs', 'Paralamas do Sucesso', 'Barão Vermelho', 'Cazuza', 'Raul Seixas', 'Rita Lee',
  'Caetano Veloso', 'Gilberto Gil', 'Jorge Ben Jor', 'Tim Maia', 'Djavan', 'Marisa Monte', 'Skank',
  'Charlie Brown Jr.', 'Engenheiros do Hawaii', 'Kid Abelha', 'Capital Inicial', 'Os Mutantes', 'Roberto Carlos',
  'Elis Regina', 'Cássia Eller', 'Lulu Santos', 'Ivete Sangalo', 'Jota Quest', 'O Rappa', 'Natiruts',
  'Vanessa da Mata', 'Seu Jorge', 'Anitta', 'Ludmilla', 'Luan Santana', 'Gusttavo Lima', 'Jorge e Mateus',
  'Chitãozinho e Xororó', 'Zezé Di Camargo e Luciano', 'Daniel', 'Alceu Valença', 'Zeca Pagodinho',
  'Racionais MC\'s', 'Sandy e Junior', 'Mamonas Assassinas', 'Raimundos', 'Pitty', 'Los Hermanos', 'Cavalera',
  // Internacional – clássicos
  'The Beatles', 'The Rolling Stones', 'Queen', 'Led Zeppelin', 'Pink Floyd', 'David Bowie', 'Elton John',
  'Fleetwood Mac', 'ABBA', 'Bee Gees', 'Eagles', 'Bob Marley', 'Elvis Presley', 'Stevie Wonder',
  'Marvin Gaye', 'Aretha Franklin', 'Earth, Wind & Fire', 'Donna Summer', 'Chic', 'Santana',
  // 80s
  'Michael Jackson', 'Madonna', 'Prince', 'Whitney Houston', 'Cyndi Lauper', 'a-ha', 'Duran Duran',
  'Depeche Mode', 'The Police', 'U2', 'Bon Jovi', 'Guns N\' Roses', 'AC/DC', 'Phil Collins', 'Tina Turner',
  'George Michael', 'Eurythmics', 'Journey', 'Bruce Springsteen', 'The Cure',
  // 90s
  'Nirvana', 'Red Hot Chili Peppers', 'Oasis', 'Blur', 'Radiohead', 'Spice Girls', 'Backstreet Boys',
  'NSYNC', 'Britney Spears', 'Celine Dion', 'Mariah Carey', 'TLC', 'Destiny\'s Child', 'Pearl Jam',
  'Green Day', 'Foo Fighters', 'Alanis Morissette', 'Shania Twain', 'Backstreet Boys', 'Eminem',
  // 2000s
  'Coldplay', 'Linkin Park', 'The Killers', 'Beyoncé', 'Rihanna', 'Shakira', 'Amy Winehouse', 'Black Eyed Peas',
  'Kelly Clarkson', 'Avril Lavigne', 'Jason Mraz', 'Maroon 5', 'Evanescence', 'Gorillaz', 'Daft Punk',
  // 2010s e 2020s
  'Adele', 'Ed Sheeran', 'Bruno Mars', 'Taylor Swift', 'Lady Gaga', 'Katy Perry', 'Imagine Dragons',
  'The Weeknd', 'Dua Lipa', 'Billie Eilish', 'Harry Styles', 'Post Malone', 'Ariana Grande', 'Justin Bieber',
  'Sam Smith', 'Lorde', 'Olivia Rodrigo', 'Lizzo', 'Drake', 'Kendrick Lamar', 'Bad Bunny', 'Luis Fonsi',
  'Maluma', 'J Balvin', 'Shawn Mendes', 'Charlie Puth', 'Miley Cyrus', 'Sia', 'Calvin Harris', 'Avicii'
];

const WORDS = [
  'love', 'night', 'dance', 'summer', 'heart', 'fire', 'dream', 'baby', 'city', 'rain', 'blue', 'gold',
  'amor', 'noite', 'saudade', 'verão', 'coração', 'festa', 'sol', 'mar', 'vida', 'sonho', 'baile',
  'rock', 'soul', 'party', 'road', 'light', 'moon', 'star', 'time', 'world', 'freedom', 'girl', 'boy'
];

const MIN_GAP_MS = 3200; // a Apple limita ~20 chamadas/min por IP
let lastCall = 0;
let chain = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function throttled(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, lastCall + MIN_GAP_MS - Date.now());
    if (wait) await sleep(wait);
    lastCall = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s+-\s+.*$/, ' ')
    .replace(/\b(feat\.?|ft\.?|featuring)\b.*$/, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanTitle(raw) {
  const t = String(raw || '').replace(/\s*[(\[].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim();
  return t || String(raw || '').trim();
}

const BAD = /karaoke|tribute|made famous|instrumental|\blive\b|ao vivo|cover version|originally performed|8-bit|lullaby/i;

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function groupResults(results, artistFilter) {
  const maxYear = new Date().getUTCFullYear();
  const groups = new Map();
  for (const r of results) {
    if (!r || !r.trackName || !r.artistName || !r.releaseDate) continue;
    if (BAD.test(r.trackName) || BAD.test(r.artistName) || BAD.test(r.collectionName || '')) continue;
    if (artistFilter && !norm(r.artistName).includes(artistFilter)) continue;
    const year = new Date(r.releaseDate).getUTCFullYear();
    if (!(year >= 1950 && year <= maxYear)) continue;
    const key = norm(r.artistName) + '|' + norm(r.trackName);
    if (!key.startsWith('|') && key.endsWith('|')) continue;
    const g = groups.get(key) || { key, minYear: year, preview: null, rec: null };
    if (year < g.minYear) g.minYear = year;
    if (r.previewUrl && (!g.preview || year <= g.minYear)) { g.preview = r.previewUrl; g.rec = r; }
    groups.set(key, g);
  }
  const songs = [];
  for (const g of groups.values()) {
    if (!g.preview || !g.rec) continue;
    songs.push({
      id: String(g.rec.trackId),
      key: g.key,
      title: cleanTitle(g.rec.trackName),
      artist: g.rec.artistName,
      year: g.minYear,
      art: (g.rec.artworkUrl100 || '').replace('100x100', '300x300'),
      previewUrl: g.preview
    });
  }
  return songs;
}

function createSongSource() {
  return {
    async fetch(settings) {
      const mode = settings.mode === 'random' ? 'random' : 'known';
      const country = /^[A-Z]{2}$/.test(settings.country) ? settings.country : 'BR';
      const term = mode === 'random' ? pick(WORDS) : pick(ARTISTS);
      const url = 'https://itunes.apple.com/search?media=music&entity=song&limit=50&country=' + country +
        '&term=' + encodeURIComponent(term);
      const res = await throttled(() => fetch(url, { signal: AbortSignal.timeout(10000) }));
      if (!res.ok) throw new Error('iTunes ' + res.status);
      const data = await res.json();
      const songs = groupResults(data.results || [], mode === 'known' ? norm(term) : null);
      return shuffle(songs).slice(0, mode === 'known' ? 4 : 6);
    }
  };
}

// Fonte falsa para testes locais (FAKE_SONGS=1) sem acesso à internet.
function createFakeSource() {
  let n = 0;
  return {
    async fetch() {
      const out = [];
      for (let i = 0; i < 5; i++) {
        n++;
        const year = 1955 + Math.floor(Math.random() * 70);
        out.push({
          id: 'fake' + n, key: 'fake artist ' + n + '|fake song ' + n,
          title: 'Música Teste ' + n, artist: 'Artista ' + n, year, art: '', previewUrl: ''
        });
      }
      return out;
    }
  };
}

module.exports = { createSongSource, createFakeSource, norm, groupResults, cleanTitle };
