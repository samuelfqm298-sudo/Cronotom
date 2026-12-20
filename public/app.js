(() => {
  'use strict';

  const $app = document.getElementById('app');
  const aud = document.getElementById('aud');

  const HUES = { 1950: 190, 1960: 165, 1970: 35, 1980: 320, 1990: 215, 2000: 95, 2010: 270, 2020: 8 };
  const hue = (y) => HUES[Math.min(2020, Math.max(1950, Math.floor(y / 10) * 10))];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };

  let ws = null;
  let conn = 'connecting';
  let state = null;
  let deadline = 0;
  let listen = store.get('soundguess.listen') === '1';
  let toastMsg = null;
  let toastTimer = null;
  let lastKey = '';
  let loadedUrl = '';

  const draft = {
    name: store.get('soundguess.name') || '',
    code: (new URLSearchParams(location.search).get('sala') || '').toUpperCase().slice(0, 4),
    slot: null, title: '', artist: '', view: null
  };

  // ---------- conexão ----------
  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
    else toast('Sem conexão. Tentando reconectar…');
  }

  function session() {
    try { return JSON.parse(store.get('soundguess.session') || 'null'); } catch (e) { return null; }
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(proto + '://' + location.host + '/ws');
    ws.onopen = () => {
      conn = 'open';
      const s = session();
      if (s) send({ t: 'rejoin', code: s.code, pid: s.pid });
      render();
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.t === 'joined') store.set('soundguess.session', JSON.stringify({ code: m.code, pid: m.pid }));
      else if (m.t === 'state') onState(m.state);
      else if (m.t === 'error') toast(m.message);
      else if (m.t === 'rejoin_failed') { store.del('soundguess.session'); state = null; render(); }
    };
    ws.onclose = () => { conn = 'closed'; render(); setTimeout(connect, 1500); };
    ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
  }

  function onState(s) {
    state = s;
    deadline = s.current && s.current.msLeft ? Date.now() + s.current.msLeft : 0;
    const key = s.code + ':' + (s.current ? s.current.songId : '');
    if (key !== lastKey) {
      lastKey = key;
      draft.slot = null; draft.title = ''; draft.artist = ''; draft.view = null;
    }
    render();
  }

  function toast(msg, kind) {
    toastMsg = { msg, kind };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastMsg = null; render(); }, 4000);
    render();
  }

  // ---------- helpers ----------
  const P = (id) => state.players.find((p) => p.id === id);
  const nameOf = (id) => { const p = P(id); return p ? p.name : '?'; };

  function cardHTML(s) {
    return '<div class="card" style="--h:' + hue(s.year) + '"><div class="yr">' + s.year + '</div><div class="meta"><b>' +
      esc(s.title) + '</b><span>' + esc(s.artist) + '</span></div></div>';
  }

  function timelineHTML(player, marks, selectable, taken) {
    const tl = player.timeline;
    let h = '';
    for (let i = 0; i <= tl.length; i++) {
      const ms = marks.filter((m) => m.slot === i);
      for (const m of ms) {
        if (m.cls === 'mine') h += '<button class="ghost" data-act="slot" data-slot="' + i + '"><span class="q">?</span><span>' + esc(m.label) + '</span></button>';
        else h += '<div class="ghost ' + m.cls + '"><span class="q">?</span><span>' + esc(m.label) + '</span></div>';
      }
      if (selectable && !taken.has(i) && draft.slot !== i) {
        h += '<button class="slot" data-act="slot" data-slot="' + i + '" aria-label="Colocar a música aqui">+</button>';
      }
      if (i < tl.length) h += cardHTML(tl[i]);
    }
    return '<div class="timeline">' + h + '</div>';
  }

  // ---------- telas ----------
  function connLabel() {
    return conn === 'open' ? '' : '<div class="conn">' + (conn === 'closed' ? 'Reconectando…' : 'Conectando…') + '</div>';
  }

  function home() {
    const ok = conn === 'open' ? '' : ' disabled';
    const stripe = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020].map((y) => '<span style="--h:' + hue(y) + '"></span>').join('');
    return '<div class="hero"><div class="logo">Sound<i>guess</i></div>' +
      '<p class="tag">Ouça a música, adivinhe quando saiu e monte a sua linha do tempo.</p><div class="stripe">' + stripe + '</div></div>' +
      '<div class="panel"><label>Seu nome<input id="name" type="text" maxlength="16" autocomplete="nickname" value="' + esc(draft.name) + '"></label>' +
      '<button class="btn primary" data-act="create"' + ok + '>Criar sala</button></div>' +
      '<div class="panel"><label>Código da sala<input id="code" class="code" type="text" maxlength="4" autocomplete="off" autocapitalize="characters" value="' + esc(draft.code) + '"></label>' +
      '<button class="btn" data-act="join"' + ok + '>Entrar na sala</button></div>' + rules() + connLabel();
  }

  function rules() {
    const li = (t) => '<li>' + t + '</li>';
    return '<section class="panel rules" aria-labelledby="rules-h"><h2 id="rules-h">Como jogar</h2>' +
      '<h3>Objetivo</h3><p>Monte a sua linha do tempo musical. Vence quem chegar primeiro a 10 cartas (o anfitrião pode mudar entre 5 e 15).</p>' +
      '<h3>Começo</h3><ul>' +
      li('De 2 a 10 jogadores, cada um no próprio celular.') +
      li('Cada jogador começa com 1 carta já revelada e 2 fichas.') +
      li('A ordem das vezes é sorteada.') +
      li('Deixe o som ligado em um aparelho só, de preferência o que está numa caixa de som.') + '</ul>' +
      '<h3>Na sua vez</h3><ol>' +
      li('Ouça o trecho de 30 segundos da música misteriosa.') +
      li('Toque no “+” da sua linha do tempo onde a música entra, do ano mais antigo para o mais novo.') +
      li('Se quiser, escreva o título e o artista. Acertando os dois, você ganha 1 ficha (máximo de 5). Acentos, maiúsculas e pequenos erros de digitação não contam.') +
      li('Toque em “Confirmar posição”.') + '</ol>' +
      '<h3>Roubo</h3><ul>' +
      li('Depois da jogada, os outros têm 20 segundos para contestar.') +
      li('Quem tem ficha pode gastar 1 e escolher outro lugar na linha do tempo de quem jogou. A ficha é gasta mesmo que o palpite esteja errado.') +
      li('Cada posição só pode ser escolhida por uma pessoa.') +
      li('Ninguém é obrigado a contestar: é só tocar em “Passar”.') + '</ul>' +
      '<h3>Revelação</h3><ul>' +
      li('Se o jogador da vez acertou, a carta vai para a linha do tempo dele.') +
      li('Se errou, a carta vai para quem roubou e acertou, na linha do tempo de quem roubou. Havendo mais de um, vale o primeiro.') +
      li('Se ninguém acertou, a carta é descartada.') +
      li('Músicas do mesmo ano valem para qualquer lado.') + '</ul>' +
      '<h3>Fichas</h3><ul>' +
      li('Ganhe 1 ficha acertando título e artista.') +
      li('Gaste 1 ficha para roubar uma jogada.') +
      li('Gaste 1 ficha para pular uma música na sua vez.') + '</ul>' +
      '<h3>Fim do jogo</h3><p>A partida termina quando alguém completa o número de cartas combinado. O anfitrião pode iniciar uma nova partida na mesma sala.</p>' +
      '<h3>Dicas</h3><ul>' +
      li('O anfitrião escolhe o tipo de música (sucessos conhecidos ou aleatório total), o catálogo do país e o total de cartas.') +
      li('O anfitrião pode pular a vez de quem saiu ou travou.') +
      li('Quem perder a conexão volta para a mesma vaga ao abrir o link de novo.') + '</ul></section>';
  }

  function lobby() {
    const host = state.me === state.hostId;
    const s = state.settings;
    const list = state.players.map((p) => '<li><span>' + esc(p.name) + (p.id === state.hostId ? ' · anfitrião' : '') + '</span><span>' + (p.connected ? 'online' : 'offline') + '</span></li>').join('');
    const modeLabel = s.mode === 'random' ? 'Aleatório total' : 'Sucessos conhecidos';
    const settings = host
      ? '<label>Músicas<select id="mode" data-setting="mode"><option value="known"' + (s.mode === 'known' ? ' selected' : '') + '>Sucessos conhecidos</option><option value="random"' + (s.mode === 'random' ? ' selected' : '') + '>Aleatório total (pode ter músicas obscuras)</option></select></label>' +
        '<div class="row"><label>Catálogo<select id="country" data-setting="country"><option value="BR"' + (s.country === 'BR' ? ' selected' : '') + '>Brasil</option><option value="US"' + (s.country === 'US' ? ' selected' : '') + '>Estados Unidos</option><option value="PT"' + (s.country === 'PT' ? ' selected' : '') + '>Portugal</option></select></label>' +
        '<label>Cartas para vencer<select id="target" data-setting="target">' + [5, 7, 10, 12, 15].map((n) => '<option value="' + n + '"' + (s.target === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label></div>'
      : '<p class="muted small">' + modeLabel + ' · catálogo ' + esc(s.country) + ' · vence quem chegar a ' + s.target + ' cartas</p>';
    const start = host
      ? '<button class="btn primary" data-act="start"' + (state.players.length < 2 || state.phase === 'loading' ? ' disabled' : '') + '>' + (state.phase === 'loading' ? 'Preparando o baralho…' : 'Começar jogo') + '</button>' +
        (state.players.length < 2 ? '<p class="muted small">Convide pelo menos mais 1 jogador (até ' + 10 + ').</p>' : '')
      : '<p class="muted">Aguardando o anfitrião começar…</p>';
    return '<div class="top"><div class="room">' + esc(state.code) + '</div><button class="btn ghost sound" data-act="leave">Sair</button></div>' +
      '<div class="panel"><div class="muted small" style="text-align:center">Código da sala</div><div class="lobby-code">' + esc(state.code) + '</div>' +
      '<button class="btn" data-act="copy">Copiar link para convidar</button></div>' +
      '<div class="panel"><h3>Jogadores (' + state.players.length + '/10)</h3><ul class="plist">' + list + '</ul></div>' +
      '<div class="panel"><h3>Regras da partida</h3>' + settings + start +
      (state.notice ? '<div class="banner bad">' + esc(state.notice) + '</div>' : '') + '</div>';
  }

  function loadingScreen() {
    return '<div class="hero"><div class="logo">Sound<i>guess</i></div></div><div class="panel"><b>' + esc(state.notice || 'Carregando…') + '</b><p class="muted small">Buscando músicas com trecho de áudio. Pode levar alguns segundos.</p></div>';
  }

  function game() {
    const cur = state.current;
    const phase = state.phase;
    const act = state.activeId ? P(state.activeId) : null;
    const meP = P(state.me);
    const iAmActive = act && act.id === state.me;
    const isHost = state.me === state.hostId;
    const live = phase === 'placing' || phase === 'challenge' || phase === 'loading';

    // jogadores
    let viewId;
    if (live) viewId = state.activeId;
    else viewId = draft.view || (cur && cur.result && cur.result.winnerId) || state.winnerId || state.activeId;
    const viewP = P(viewId) || act;

    const chips = state.players.map((p) => {
      const cls = 'chip' + (p.id === viewP.id ? ' active' : '') + (p.connected ? '' : ' offline') + (p.id === state.me ? ' me' : '');
      return '<button class="' + cls + '" data-act="view" data-pid="' + p.id + '"><b>' + esc(p.name) + '</b><small>' + p.tokens + ' ficha' + (p.tokens === 1 ? '' : 's') + ' · ' + p.timeline.length + '/' + state.target + ' cartas</small></button>';
    }).join('');

    // disco / revelação
    let mystery = '';
    if (cur) {
      const revealed = cur.result;
      if (revealed) {
        const s = revealed.song;
        mystery = '<div class="mystery">' + (s.art ? '<img class="reveal-art" alt="" src="' + esc(s.art) + '">' : '<div class="reveal-art"></div>') +
          '<div class="info"><b>' + esc(s.title) + '</b><span class="muted">' + esc(s.artist) + ' · ' + s.year + '</span><div class="bar"><i id="prog"></i></div></div></div>';
      } else {
        mystery = '<div class="mystery"><button class="disc" data-act="toggle" aria-label="Tocar ou pausar"><span class="label">?</span></button>' +
          '<div class="info"><b>Música misteriosa</b><div class="bar"><i id="prog"></i></div>' +
          (listen ? '' : '<span class="muted small">Som desligado neste aparelho. Toque em “Som” para ouvir.</span>') + '</div></div>';
      }
    }

    // banner + ações
    let banner = '';
    let actions = '';
    let marks = [];
    let selectable = false;
    const taken = new Set();

    if (phase === 'loading') {
      banner = '<div class="banner">Buscando a próxima música…</div>';
    } else if (phase === 'placing') {
      if (iAmActive) {
        banner = '<div class="banner"><b>Sua vez.</b> Ouça e toque no “+” onde a música entra na sua linha do tempo.</div>';
        selectable = true;
        if (draft.slot != null) marks.push({ slot: draft.slot, cls: 'mine', label: 'Sua escolha' });
        actions = '<div class="panel"><p class="muted small" style="margin:0">Opcional: acerte título e artista para ganhar 1 ficha.</p>' +
          '<label>Título<input id="title" type="text" maxlength="100" autocomplete="off" value="' + esc(draft.title) + '"></label>' +
          '<label>Artista<input id="artist" type="text" maxlength="100" autocomplete="off" value="' + esc(draft.artist) + '"></label>' +
          '<button class="btn primary" data-act="place"' + (draft.slot == null ? ' disabled' : '') + '>Confirmar posição</button>' +
          '<button class="btn ghost" data-act="skip"' + (act.tokens < 1 ? ' disabled' : '') + '>Pular música (1 ficha)</button></div>';
      } else {
        banner = '<div class="banner"><b>' + esc(act.name) + '</b> está escolhendo onde colocar a música.</div>';
      }
    } else if (phase === 'challenge') {
      marks.push({ slot: cur.slot, cls: 'active', label: act.name + ' colocou aqui' });
      taken.add(cur.slot);
      for (const c of cur.challenges) { marks.push({ slot: c.slot, cls: 'other', label: nameOf(c.pid) + ' roubou aqui' }); taken.add(c.slot); }
      if (draft.slot != null && taken.has(draft.slot)) draft.slot = null;
      const acted = cur.acted.includes(state.me);
      const stole = cur.challenges.some((c) => c.pid === state.me);
      const cd = '<span class="cd" id="cd"></span>';
      if (iAmActive) {
        banner = '<div class="banner"><b>Jogada feita.</b> Aguardando possíveis roubos… ' + cd + '</div>';
      } else if (acted) {
        banner = '<div class="banner">' + (stole ? 'Você roubou a jogada.' : 'Você passou.') + ' Aguardando os outros… ' + cd + '</div>';
      } else if (meP.tokens < 1) {
        banner = '<div class="banner"><b>' + esc(act.name) + '</b> colocou a carta. Você não tem fichas para roubar. ' + cd + '</div>';
      } else {
        selectable = true;
        banner = '<div class="banner"><b>' + esc(act.name) + '</b> colocou a carta. Acha que está errado? Gaste 1 ficha e escolha outro lugar. ' + cd + '</div>';
        if (draft.slot != null) marks.push({ slot: draft.slot, cls: 'mine', label: 'Sua escolha' });
        actions = '<div class="panel"><button class="btn primary" data-act="steal"' + (draft.slot == null ? ' disabled' : '') + '>Roubar por 1 ficha</button>' +
          '<button class="btn ghost" data-act="pass">Passar</button></div>';
      }
    } else if (phase === 'reveal' || phase === 'ended') {
      const r = cur.result;
      const gl = [];
      if (r.guess.title || r.guess.artist) {
        gl.push('Título ' + (r.guess.titleOk ? 'certo' : 'errado') + ', artista ' + (r.guess.artistOk ? 'certo' : 'errado') + '.');
      }
      if (r.tokenAwarded) gl.push('+1 ficha para ' + esc(act.name) + '.');
      let head;
      let cls = 'banner';
      if (r.correct) { head = '<b>' + esc(act.name) + ' acertou!</b> A carta vai para a linha do tempo.'; cls += ' good'; }
      else if (r.winnerId) { head = '<b>' + esc(act.name) + ' errou.</b> ' + esc(nameOf(r.winnerId)) + ' roubou a carta!'; cls += ' bad'; }
      else { head = '<b>Ninguém acertou.</b> A carta foi descartada.'; cls += ' bad'; }
      banner = '<div class="' + cls + '">' + head + (gl.length ? '<br><span class="muted small">' + gl.join(' ') + '</span>' : '') + '</div>';
      if (phase === 'ended') {
        banner += '<div class="panel"><div class="winner">' + esc(nameOf(state.winnerId)) + ' completou ' + state.target + ' cartas e venceu!</div>' +
          (isHost ? '<button class="btn primary" data-act="reset">Jogar de novo</button>' : '<p class="muted small">O anfitrião pode iniciar uma nova partida.</p>') + '</div>';
      } else if (iAmActive || isHost) {
        actions = '<button class="btn primary" data-act="next">Próxima música</button>';
      } else {
        actions = '<p class="muted small" style="text-align:center">Aguardando ' + esc(act.name) + ' avançar…</p>';
      }
    }

    const hostSkip = isHost && (phase === 'placing' || phase === 'challenge')
      ? '<button class="btn ghost" data-act="hostskip">Pular a vez de ' + esc(act.name) + ' (anfitrião)</button>' : '';

    const header = '<div class="top"><div class="room">' + esc(state.code) + '</div>' +
      '<button class="btn sound' + (listen ? ' on' : '') + '" data-act="listen">Som: ' + (listen ? 'ligado' : 'desligado') + '</button></div>';

    const whoLine = '<div class="who"><h3>Linha do tempo de ' + esc(viewP.name) + '</h3><span class="muted small">' + viewP.timeline.length + '/' + state.target + '</span></div>';

    return header + '<div class="players">' + chips + '</div>' + mystery + banner +
      whoLine + timelineHTML(viewP, marks, selectable, taken) + actions + hostSkip +
      '<button class="btn ghost" data-act="leave">Sair da sala</button>' + connLabel();
  }

  function view() {
    if (!state) return home();
    if (state.phase === 'lobby') return lobby();
    if (state.phase === 'loading' && !state.activeId) return loadingScreen();
    return game();
  }

  // ---------- render ----------
  function render() {
    const ae = document.activeElement;
    const id = ae && ae.id;
    const sel = ae && typeof ae.selectionStart === 'number' ? ae.selectionStart : null;
    $app.innerHTML = view() + (toastMsg ? '<div class="toast' + (toastMsg.kind === 'info' ? ' info' : '') + '" role="status">' + esc(toastMsg.msg) + '</div>' : '');
    if (id) {
      const el = document.getElementById(id);
      if (el && el.tagName === 'INPUT') {
        el.focus();
        if (sel != null) { try { el.setSelectionRange(sel, sel); } catch (e) { /* ignore */ } }
      }
    }
    syncAudio();
    updateBar();
  }

  // ---------- áudio ----------
  function syncAudio() {
    const url = state && state.current ? state.current.previewUrl : '';
    if (url !== loadedUrl) {
      loadedUrl = url;
      if (url) {
        aud.src = url;
        if (listen) aud.play().catch(() => {});
      } else {
        aud.pause();
        aud.removeAttribute('src');
      }
    }
    if (!listen && !aud.paused) aud.pause();
    updateDisc();
  }
  function updateDisc() {
    const d = document.querySelector('.disc');
    if (d) d.classList.toggle('spin', !aud.paused && !aud.ended);
  }
  function updateBar() {
    const el = document.getElementById('prog');
    if (el) el.style.width = (aud.duration ? Math.min(100, (aud.currentTime / aud.duration) * 100) : 0) + '%';
  }
  ['play', 'pause', 'ended'].forEach((ev) => aud.addEventListener(ev, updateDisc));
  aud.addEventListener('timeupdate', updateBar);

  setInterval(() => {
    const el = document.getElementById('cd');
    if (el && deadline) el.textContent = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) + 's';
  }, 250);

  // ---------- eventos ----------
  $app.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'name') { draft.name = t.value; store.set('soundguess.name', t.value); }
    else if (t.id === 'code') { draft.code = t.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); t.value = draft.code; }
    else if (t.id === 'title') draft.title = t.value;
    else if (t.id === 'artist') draft.artist = t.value;
  });

  $app.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.setting) {
      const s = Object.assign({}, state.settings);
      s[t.dataset.setting] = t.dataset.setting === 'target' ? Number(t.value) : t.value;
      send({ t: 'settings', settings: s });
    }
  });

  $app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const a = b.dataset.act;
    switch (a) {
      case 'create':
        if (!draft.name.trim()) return toast('Digite seu nome.');
        listen = true; store.set('soundguess.listen', '1');
        send({ t: 'create', name: draft.name.trim() });
        break;
      case 'join':
        if (!draft.name.trim()) return toast('Digite seu nome.');
        if (draft.code.length !== 4) return toast('O código tem 4 letras.');
        send({ t: 'join', code: draft.code, name: draft.name.trim() });
        break;
      case 'copy': {
        const link = location.origin + '/?sala=' + state.code;
        if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => toast('Link copiado!', 'info'), () => toast('Compartilhe o código ' + state.code, 'info'));
        else toast('Compartilhe o código ' + state.code, 'info');
        break;
      }
      case 'leave':
        store.del('soundguess.session'); state = null; lastKey = '';
        try { ws.close(); } catch (err) { /* reconecta sozinho */ }
        render();
        break;
      case 'start': send({ t: 'start' }); break;
      case 'view': draft.view = b.dataset.pid; render(); break;
      case 'slot': draft.slot = Number(b.dataset.slot); render(); break;
      case 'place': send({ t: 'place', slot: draft.slot, title: draft.title, artist: draft.artist }); break;
      case 'steal': send({ t: 'steal', slot: draft.slot }); break;
      case 'pass': send({ t: 'pass' }); break;
      case 'skip': send({ t: 'skip' }); break;
      case 'next': send({ t: 'next' }); break;
      case 'hostskip': send({ t: 'hostskip' }); break;
      case 'reset': send({ t: 'reset' }); break;
      case 'listen':
        listen = !listen; store.set('soundguess.listen', listen ? '1' : '0');
        if (listen && aud.src) aud.play().catch(() => {});
        else aud.pause();
        render();
        break;
      case 'toggle':
        if (!listen) { listen = true; store.set('soundguess.listen', '1'); }
        if (aud.paused) aud.play().catch(() => {}); else aud.pause();
        render();
        break;
      default: break;
    }
  });

  render();
  connect();
})();
