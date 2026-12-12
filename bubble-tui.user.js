// ==UserScript==
// @name         Bubble TUI Player
// @version      0.8.0
// @description  Терминальный плеер на bubble-web.net
// @match        https://bubble-web.net/*
// @match        https://*.bubble-web.net/*
// @run-at       document-start
// @grant        none
// @inject-into  page
// @sandbox      raw
// ==/UserScript==
(() => {
  'use strict';
  // Звук и очередь остаются у сайта: мы читаем его плеер (section.music-player),
  // прячем его и нажимаем его же кнопки.
  const media = window.HTMLMediaElement.prototype, nativePlay = media.play;
  let audio = null;                       // нужен только для столбиков
  media.play = function (...a) { if (this instanceof HTMLAudioElement) audio = this; return nativePlay.apply(this, a); };

  const POS = 'bubbleTuiPos', LIST = 'bubbleTuiList';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const $ = (s, r = document) => r.querySelector(s);
  const site = () => $('section.music-player');
  const controls = s => $('.music-player__controls ' + s, site() || document);
  const click = n => n && n.click();
  const siteButton = label => click($(`[aria-label="${label}"]`, site()));
  // React замечает изменение ползунка только через нативный setter + событие input
  const setRange = (input, v) => {
    if (!input) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const timeline = () => $('.music-player__timeline input', site() || document);
  const volume = () => $('input[aria-label="Громкость"]', site() || document);
  const seekBy = d => { const t = timeline(); if (t) setRange(t, Math.max(0, Math.min(+t.max, +t.value + d))); };
  const volBy = d => { const v = volume(); if (v) setRange(v, Math.max(0, Math.min(1, +v.value + d))); };
  const fmt = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '--:--';

  let ui = null, listOpen = !!store.get(LIST), mini = false, original = false, query = '', art = 'auto', frame = 0, listKey = '';
  let pcm = null, pcmFor = '', pcmError = '', levels = new Array(18).fill(0);

  const act = {
    toggle: () => click(controls('.music-player__play--main')),
    prev: () => click(controls('[aria-label="Предыдущий трек"]')),
    next: () => click(controls('[aria-label="Следующий трек"]')),
    shuffle: () => click(controls('[aria-label="Перемешивание"]')),
    repeat: () => click(controls('.music-player__repeat')),
    library: () => click(controls('.music-player__library')),
    download: () => click(controls('.music-player__download')),
    back: () => seekBy(-10), fwd: () => seekBy(10), down: () => volBy(-0.05), up: () => volBy(0.05),
    disc: () => { art = 'disc'; }, bars: () => { art = 'bars'; }, image: () => { art = 'image'; },
    lyrics: () => { if (!listOpen) act.list(); view = 'lyrics'; adding = null; note = ''; listKey = ''; },
    edit: () => { const t = current(); if (t) edit(t); },
    list: () => { listOpen = !listOpen; mini = false; store.set(LIST, listOpen); apply(); },
    mini: () => { mini = !mini; apply(); },
    setup: () => { mini = false; ui.host.classList.toggle('setup'); apply(); },
    close: () => siteButton('Закрыть плеер'),
    search: () => { if (!listOpen) act.list(); ui.search.focus(); },
  };

  const CSS = `
    :host{position:fixed;left:12px;bottom:12px;z-index:2147483647;background:rgb(from var(--bg) r g b / var(--alpha));color:var(--fg);border:1px solid color-mix(in srgb,var(--fg) 40%,transparent);
      font:14px/19px "Cascadia Mono",Consolas,"DejaVu Sans Mono",monospace;outline:none;width:44ch;max-width:calc(100vw - 8px)}
    :host(.wide){width:104ch}
    *{box-sizing:border-box}
    .head{display:flex;gap:1ch;padding:3px 8px;cursor:move;user-select:none;touch-action:none;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent)}
    .head .t{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .main{display:flex;height:430px;max-height:calc(100vh - 80px)}
    .left{width:43ch;flex:none;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:4px 8px;overflow:hidden}
    .right{flex:1;display:none;flex-direction:column;min-width:0;padding:4px 8px;border-left:1px dashed color-mix(in srgb,var(--fg) 55%,transparent)}
    :host(.wide) .right{display:flex}
    :host(.mini) .main,:host(.mini) .foot{display:none}
    pre{margin:0;font:inherit;line-height:14px;height:210px;overflow:hidden}
    button,input{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;white-space:pre}
    button:hover,.on{background:var(--fg);color:var(--bg)}
    input{cursor:text;width:100%;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);outline:none}
    .name{text-align:center;width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .row{display:flex;gap:2ch}
    .seek{white-space:pre;cursor:pointer;padding:6px 0;user-select:none;touch-action:none}
    .list{overflow-y:auto;flex:1}
    .item{display:flex;gap:1ch;white-space:pre}
    .item .title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:left}
    .item.cur{background:var(--fg);color:var(--bg)}
    .foot{padding:3px 8px;border-top:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .err{color:#f66}
    pre[hidden]{display:none}
    .stage{display:none;height:210px;flex:none;width:100%;align-items:center;justify-content:center;perspective:520px}
    .stage.show{display:flex}
    .case{position:relative;width:168px;height:150px;transform-style:preserve-3d;animation:spin 6s steps(72) infinite}
    .case.paused{animation-play-state:paused}
    @keyframes spin{from{transform:rotateX(-10deg) rotateY(0)}to{transform:rotateX(-10deg) rotateY(360deg)}}
    .face{position:absolute;display:flex;border:1px solid #889;background:#223}
    .front,.back{inset:0;backface-visibility:hidden}
    .front{transform:translateZ(9px)}
    .back{transform:rotateY(180deg) translateZ(9px)}
    .back canvas{filter:brightness(.55)}
    .face canvas{width:148px;height:148px;image-rendering:pixelated}
    .hinge{flex:1;background:repeating-linear-gradient(#334 0 6px,#99a 6px 8px)}
    .side{width:18px;height:150px;left:75px;background:repeating-linear-gradient(#556 0 3px,#223 3px 6px)}
    .c-left{transform:rotateY(-90deg) translateZ(84px)}
    .c-right{transform:rotateY(90deg) translateZ(84px)}
    .cap{width:168px;height:18px;top:66px;background:#667}
    .c-top{transform:rotateX(90deg) translateZ(75px)}
    .c-bottom{transform:rotateX(-90deg) translateZ(75px)}
    .settings{display:none;flex-wrap:wrap;gap:4px 2ch;align-items:center;padding:4px 8px;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent)}
    :host(.setup) .settings{display:flex}
    :host(.mini) .settings{display:none}
    .settings label{display:flex;gap:1ch;align-items:center}
    .settings input[type=color]{width:4ch;height:18px;border:1px solid var(--fg);cursor:pointer}
    .settings input[type=range]{width:12ch;border:0;accent-color:var(--fg)}
    :host{border-radius:10px;overflow:hidden;box-shadow:0 10px 40px #0009}
    .head{padding:6px 10px}
    .row{flex-wrap:wrap;justify-content:center}
    .right>.row{justify-content:flex-start;gap:3ch;margin-bottom:6px}
    .right>.row button{border-bottom:2px solid transparent;padding:0 2px}
    .right>.row button.on{background:none;color:var(--fg);border-bottom-color:var(--fg)}
    .right>input{margin-bottom:4px;flex:none}
    .right>input[hidden]{display:none}
    .list{min-height:0;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--fg) 35%,transparent) transparent}
    .item{padding:1px 4px;border-radius:4px}
    .item:hover{background:color-mix(in srgb,var(--fg) 12%,transparent)}
    .item.cur:hover{background:var(--fg)}
    .item input{flex:1}
    .chip{border:1px solid color-mix(in srgb,var(--fg) 45%,transparent);border-radius:14px;padding:2px 12px;margin:2px 0}
    .form{display:flex;flex-direction:column;gap:3px;margin-bottom:8px}
    .form .row{justify-content:flex-start}
    .label{opacity:.6;font-size:12px}
    .field{font:inherit;color:inherit;background:color-mix(in srgb,var(--fg) 8%,transparent);border:1px solid color-mix(in srgb,var(--fg) 30%,transparent);
      border-radius:6px;padding:4px 8px;outline:none;width:100%}
    .field:focus{border-color:var(--fg)}
    textarea.field{height:150px;resize:vertical;flex:none}
    .lyric{display:block;width:100%;text-align:center;white-space:pre-wrap;padding:3px 6px;opacity:.45;border-radius:6px;transition:opacity .25s,font-size .25s}
    button.lyric:hover{background:color-mix(in srgb,var(--fg) 12%,transparent);color:var(--fg);opacity:1}
    .lyric.now{opacity:1;font-size:18px;line-height:26px;font-weight:bold}
    @media(max-width:850px){:host(.wide){width:44ch}.main{flex-direction:column}.left{flex:none}}`;

  const THEME = 'bubbleTuiTheme', DEFAULTS = { bg: '#0c0c0c', fg: '#cccccc', alpha: 100 };
  let theme = { ...DEFAULTS, ...store.get(THEME) };
  function paint() {
    const st = ui.host.style;
    st.setProperty('--bg', theme.bg); st.setProperty('--fg', theme.fg); st.setProperty('--alpha', theme.alpha / 100);
    ui.bg.value = theme.bg; ui.fg.value = theme.fg; ui.alpha.value = theme.alpha;
    put(ui.percent, theme.alpha + '%');
  }
  function settings() {
    const field = (key, type, label, extra) => {
      const input = el('input'); input.type = type; Object.assign(input, extra);
      input.oninput = () => { theme[key] = type === 'range' ? +input.value : input.value; store.set(THEME, theme); paint(); };
      ui[key] = input;
      const wrap = el('label', '', label); wrap.append(input);
      return wrap;
    };
    ui.percent = el('span');
    const file = el('input'); Object.assign(file, { type: 'file', accept: 'video/*' }); file.hidden = true;
    file.onchange = () => { pickVideo(file.files[0]); file.value = ''; };
    const rofl = el('button', '', '[видео в символы]', () => file.click());
    rofl.title = 'Выбрать видеофайл. g или e вернут диск или столбики';
    return box('settings', field('bg', 'color', 'фон'), field('fg', 'color', 'символы'),
      field('alpha', 'range', 'непрозрачность', { min: 0, max: 100, step: 5 }), ui.percent,
      el('button', '', 'сброс', () => { theme = { ...DEFAULTS }; store.set(THEME, theme); paint(); }), rofl, file, ...pictureControls());
  }
  function pictureControls() {
    const file = el('input'); Object.assign(file, { type: 'file', accept: 'image/*' }); file.hidden = true;
    file.onchange = () => { if (file.files[0]) usePicture(file.files[0], true); file.value = ''; };
    const view = el('button');
    const label = () => { view.textContent = picView === 'box' ? 'вид фото: [коробка]' : 'вид фото: [символы]'; };
    view.onclick = () => { picView = picView === 'box' ? 'ascii' : 'box'; store.set(PICVIEW, picView); art = 'image'; label(); tick(); };
    label();
    return [el('button', '', '[своя картинка]', () => file.click()), view, file];
  }

  // --- рофл-режим: свой видеофайл символами. Файл никуда не отправляется ---
  let video = null, videoError = '';
  const canvas = document.createElement('canvas');
  canvas.width = 40; canvas.height = 15;
  function pickVideo(file) {
    if (!file) return;
    if (video) { video.pause(); URL.revokeObjectURL(video.src); }
    const v = video = document.createElement('video');
    videoError = ''; v.muted = true; v.loop = true; v.playsInline = true;
    v.onerror = () => { if (v === video) videoError = 'это видео не открылось'; };
    v.src = URL.createObjectURL(file);
    art = 'video';
  }
  function drawVideo(playing) {
    const message = t => put(ui.art, '\n\n\n\n' + t);
    if (videoError) return message('       ' + videoError);
    if (!video || video.readyState < 2) return message('          открываю видео...');
    // видео идёт за треком: пауза, перемотка и скорость
    const time = audio?.currentSrc ? audio.currentTime : +timeline()?.value || 0;
    const target = time % video.duration || 0;
    video.playbackRate = audio?.playbackRate || 1;
    if (!video.seeking && Math.abs(video.currentTime - target) > 0.3) video.currentTime = target;
    if (playing && video.paused) video.play().catch(() => {});
    if (!playing && !video.paused) video.pause();
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, 40, 15);
    // знакоместо вытянуто по высоте (примерно 8.4x14 px), сохраняем пропорции кадра
    const k = Math.min(40 * 8.4 / video.videoWidth, 15 * 14 / video.videoHeight);
    const w = video.videoWidth * k / 8.4, h = video.videoHeight * k / 14;
    g.drawImage(video, (40 - w) / 2, (15 - h) / 2, w, h);
    const d = g.getImageData(0, 0, 40, 15).data, ramp = ' .:-=+*%#@';
    let out = '';
    for (let i = 0; i < d.length; i += 4) {
      out += ramp[Math.round((d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255 * (ramp.length - 1))];
      if ((i / 4) % 40 === 39) out += '\n';
    }
    put(ui.art, out);
  }

  // --- своя картинка: символами или коробкой от диска в духе 32-битных приставок ---
  const PIC = 'bubbleTuiPic', PICVIEW = 'bubbleTuiPicView';
  let pic = null, picText = '', picError = '', picView = store.get(PICVIEW) === 'ascii' ? 'ascii' : 'box';
  const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  async function usePicture(blob, save) {
    try {
      pic = await square(blob); picError = '';
      if (save) { store.set(PIC, pic.toDataURL('image/png')); art = 'image'; }
    } catch { picError = 'картинка не открылась'; if (save) art = 'image'; }
  }
  function restorePicture() {
    const url = store.get(PIC);
    if (typeof url !== 'string') return;
    try {   // разбираем base64 сами: так не мешают правила сайта о загрузке картинок
      const bytes = Uint8Array.from(atob(url.split(',')[1]), ch => ch.charCodeAt(0));
      usePicture(new Blob([bytes], { type: 'image/png' }), false);
    } catch {}
  }
  let rendered = null;
  function renderPicture(source) {
    rendered = source;
    // символы: 25 x 15 знакомест дают почти квадрат
    const small = newCanvas(25, 15), sg = small.getContext('2d', { willReadFrequently: true });
    sg.drawImage(source, 0, 0, 25, 15);
    const a = sg.getImageData(0, 0, 25, 15).data, ramp = ' .:-=+*%#@';
    picText = '';
    for (let i = 0; i < a.length; i += 4) {
      const light = (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) * a[i + 3] / 255;
      picText += ramp[Math.round(light / 255 * (ramp.length - 1))];
      if ((i / 4) % 25 === 24) picText += '\n';
    }
    // коробка: мало пикселей, мало цветов и узор дизеринга
    const low = newCanvas(80, 80), lg = low.getContext('2d', { willReadFrequently: true });
    lg.drawImage(source, 0, 0, 80, 80);
    const img = lg.getImageData(0, 0, 80, 80), d = img.data;
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let i = 0; i < d.length; i += 4) {
      const n = i / 4, t = (bayer[(Math.floor(n / 80) % 4) * 4 + n % 4] / 16 - 0.5) * 36;
      for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(7, Math.floor((d[i + k] + t) / 32))) * 255 / 7;
    }
    lg.putImageData(img, 0, 0);
    for (const c of ui.covers) { const g = c.getContext('2d'); g.clearRect(0, 0, 80, 80); g.drawImage(low, 0, 0); }
  }
  function caseBox() {
    const face = name => el('div', 'face ' + name);
    const front = face('front'), back = face('back');
    ui.covers = [newCanvas(80, 80), newCanvas(80, 80)];
    front.append(el('div', 'hinge'), ui.covers[0]);
    back.append(ui.covers[1], el('div', 'hinge'));
    ui.spin = box('case', front, back, face('side c-left'), face('side c-right'), face('cap c-top'), face('cap c-bottom'));
    return box('stage', ui.spin);
  }
  function drawImage(playing) {
    const source = cover || pic, empty = !source || (picError && !cover);
    if (!empty && source !== rendered) renderPicture(source);
    const asBox = !empty && picView === 'box';
    ui.stage.classList.toggle('show', asBox);
    ui.art.hidden = asBox;
    ui.spin.classList.toggle('paused', !playing);
    if (!asBox) put(ui.art, empty ? '\n\n\n\n    ' + (picError || 'выберите картинку в [*]')
      : picText.replace(/^/gm, '       '));
  }

  // --- свои названия, обложки и слова. Всё хранится только в этом браузере ---
  const META = 'bubbleTuiMeta', SESSION = 'bubble-music-session-v1';
  let meta = store.get(META) || {}, cover = null, coverFor = null;
  const session = () => { try { return JSON.parse(sessionStorage.getItem(SESSION)); } catch { return null; } };
  const nameOf = t => t.artist ? `${t.artist} — ${t.title}` : t.title;
  const info = t => ({ artist: meta[t.id]?.artist ?? t.artist ?? '', title: meta[t.id]?.title || t.title });
  const disp = t => nameOf(info(t));
  function current() {                     // трек, который сейчас в плеере
    const s = session(), t = s?.queue?.find(x => x.id === s.trackId);
    return t && nameOf(t) === $('.music-player__title', site() || document)?.textContent ? t : null;
  }
  let db = null;
  function covers(mode, run) {
    db ||= new Promise((ok, fail) => {
      const open = indexedDB.open('bubbleTui', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('covers');
      open.onsuccess = () => ok(open.result); open.onerror = () => fail(open.error);
    });
    return db.then(d => new Promise((ok, fail) => {
      const tx = d.transaction('covers', mode), req = run(tx.objectStore('covers'));
      tx.oncomplete = () => ok(req.result); tx.onerror = () => fail(tx.error);
    }));
  }
  async function square(blob) {            // квадрат 192x192 из середины картинки
    const bmp = await createImageBitmap(blob), side = Math.min(bmp.width, bmp.height), c = newCanvas(192, 192);
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 192, 192);
    return c;
  }
  async function loadCover(id) {
    coverFor = id; cover = null;
    if (!id) return;
    try {
      const blob = await covers('readonly', o => o.get(id));
      const c = blob && await square(blob);
      if (coverFor === id) cover = c || null;
    } catch {}
  }

  const el = (tag, cls = '', text = '', onclick) => {
    const n = document.createElement(tag);
    n.className = cls; n.textContent = text; if (onclick) n.onclick = onclick;
    return n;
  };
  const box = (cls, ...kids) => { const n = el('div', cls); n.append(...kids); return n; };
  const btn = (text, a, title = '') => { const b = el('button', '', text, () => { act[a](); tick(); }); b.title = title; return b; };
  const put = (n, text) => { if (n.textContent !== text) n.textContent = text; };

  function build() {
    const host = el('div'); host.id = 'bubble-tui'; host.tabIndex = 0;
    const root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet];
    const u = ui = {
      host, title: el('span', 't'), art: el('pre'), artist: el('div', 'name'), name: el('div', 'name'),
      play: btn('||', 'toggle', 'Пауза / играть'), shuffle: btn('shuf', 'shuffle', 'Перемешивание'),
      repeat: btn('rep', 'repeat', 'Повтор'), lib: btn('+lib', 'library', 'Добавить / убрать из библиотеки'),
      vol: el('span'), seek: el('div', 'seek'), list: el('div', 'list'), search: el('input'), err: el('div', 'name err'),
    };
    const head = box('head', u.title, btn('[✎]', 'edit', 'Название, обложка и слова'), btn('[*]', 'setup', 'Цвета и прозрачность'), btn('[_]', 'mini', 'Свернуть'), btn('[≡]', 'list', 'Список треков'), btn('[x]', 'close', 'Закрыть плеер'));
    const left = box('left', box('row', btn('g:диск', 'disc'), btn('e:столбики', 'bars'), btn('i:фото', 'image', 'Своя картинка')), u.art, u.stage = caseBox(),
      box('name', u.artist, u.name),
      box('row', btn('-10', 'back'), btn('|<', 'prev'), u.play, btn('>|', 'next'), btn('+10', 'fwd')),
      box('row', u.shuffle, u.repeat, u.lib, btn('save', 'download', 'Скачать трек')),
      box('row', btn('--', 'down'), btn('++', 'up'), u.vol), u.seek, u.err);
    u.search.placeholder = '/ поиск в списке...';
    u.search.oninput = () => { query = u.search.value.toLowerCase(); tick(); };
    root.append(head, settings(), box('main', left, box('right', box('row', u.tabQueue = el('button', '', 'очередь', () => { view = 'queue'; adding = null; note = ''; redraw(); }),
      u.tabLists = el('button', '', 'плейлисты', () => { view = 'lists'; adding = null; opened = null; note = ''; redraw(); }),
      u.tabText = el('button', '', 'текст', () => { act.lyrics(); tick(); })), u.search, u.list)),
      box('foot', el('span', '', 'space пауза  <> 10с  n/p трек  l список  t текст')));

    u.now = el('span'); u.bar = el('span'); u.len = el('span');
    u.seek.append(u.now, ' ', u.bar, ' ', u.len);
    const seekTo = e => {
      const t = timeline(); if (!t) return;
      const r = u.bar.getBoundingClientRect();
      setRange(t, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * +t.max);
      tick();
    };
    u.seek.onpointerdown = e => { if (e.button) return; e.preventDefault(); host.focus(); u.seek.setPointerCapture(e.pointerId); seekTo(e); };
    u.seek.onpointermove = e => { if (u.seek.hasPointerCapture(e.pointerId)) seekTo(e); };
    const keys = { Space: 'toggle', Comma: 'back', ArrowLeft: 'back', Period: 'fwd', ArrowRight: 'fwd', KeyN: 'next', KeyP: 'prev',
      Minus: 'down', Equal: 'up', KeyG: 'disc', KeyE: 'bars', KeyI: 'image', KeyT: 'lyrics', KeyL: 'list', KeyS: 'shuffle', KeyR: 'repeat', Slash: 'search', KeyQ: 'close' };
    host.addEventListener('keydown', e => {          // по e.code работает и в русской раскладке
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Enter' && sync && view === 'lyrics') { e.preventDefault(); if (!e.repeat) mark(); return; }
      if (/^(input|textarea)$/.test(root.activeElement?.localName)) { if (e.key === 'Escape') host.focus(); return; }
      if (keys[e.code]) { e.preventDefault(); act[keys[e.code]](); tick(); }
    });

    // перетаскивание за заголовок
    let drag = null;
    head.onpointerdown = e => {
      if (e.target.closest('button')) return;
      const r = host.getBoundingClientRect(); drag = { x: e.clientX - r.left, y: e.clientY - r.top };
      head.setPointerCapture(e.pointerId); e.preventDefault();
    };
    head.onpointermove = e => { if (drag) place(e.clientX - drag.x, e.clientY - drag.y); };
    head.onpointerup = () => { if (!drag) return; drag = null; const r = host.getBoundingClientRect(); store.set(POS, { x: r.left, y: r.top }); };
    addEventListener('resize', apply);
    document.documentElement.append(host);
    paint();
    apply();
    restorePicture();
  }
  function place(x, y) {
    const h = ui.host, v = document.documentElement;
    h.style.left = Math.max(0, Math.min(x, v.clientWidth - h.offsetWidth)) + 'px';
    h.style.top = Math.max(0, Math.min(y, v.clientHeight - h.offsetHeight)) + 'px';
    h.style.bottom = 'auto';
  }
  function apply() {
    ui.host.classList.toggle('wide', listOpen && !mini);
    ui.host.classList.toggle('mini', mini);
    const p = store.get(POS);
    if (p && ui.host.style.display !== 'none') place(p.x, p.y);
  }

  // Прячем оригинал. display:none не мешает программным click() по его кнопкам
  const hide = new CSSStyleSheet(); hide.replaceSync('section.music-player{display:none!important}');
  function hideOriginal(on) {
    const rest = document.adoptedStyleSheets.filter(s => s !== hide);
    if (on === (rest.length !== document.adoptedStyleSheets.length)) return;
    document.adoptedStyleSheets = on ? [...rest, hide] : rest;
  }

  // --- плейлисты. Названия хранятся в этом браузере; очередь переключаем тем же
  // сообщением, которым плеер сайта синхронизирует вкладки ---
  const LISTS = 'bubbleTuiPlaylists', CHANNEL = 'bubble-music-playback-v1';
  let playlists = store.get(LISTS); if (!Array.isArray(playlists)) playlists = [];
  let view = 'queue', opened = null, adding = null, confirmDrop = null, pending = null, note = '';
  const channel = new BroadcastChannel(CHANNEL);
  const save = () => { store.set(LISTS, playlists); listKey = ''; };
  const redraw = () => { listKey = ''; tick(); };

  function playFrom(tracks, i) {
    const now = session();
    if (!now?.accountId || !tracks[i]) { note = 'сначала включите любой трек на сайте'; return redraw(); }
    channel.postMessage({ kind: 'state', session: { accountId: now.accountId, trackId: tracks[i].id, queue: tracks,
      originalQueue: tracks, source: null, position: 0, resume: false, shuffled: false, repeat: now.repeat || 0 } });
    pending = { title: nameOf(tracks[i]), at: Date.now() };     // сайт загрузит трек на паузе, нажмём play
    view = 'queue'; redraw();
  }
  function resumePending() {
    if (!pending) return;
    const age = Date.now() - pending.at, main = controls('.music-player__play--main');
    if (age > 10000) pending = null;
    else if (age > 400 && main && !main.disabled && $('.music-player__title', site())?.textContent === pending.title) {
      if (main.getAttribute('aria-label') !== 'Пауза') click(main);
      pending = null;
    }
  }
  function create(name, first) {
    name = name.trim();
    if (!name) return;
    let list = playlists.find(l => l.name === name);
    if (!list) playlists.push(list = { name, tracks: [] });
    if (first) put_(list, first);
    save();
  }
  const put_ = (list, t) => { if (!list.tracks.some(x => x.id === t.id)) list.tracks.push(t); };

  function nameInput(label, done) {
    const input = el('input'); input.placeholder = 'название нового плейлиста';
    const ok = () => { done(input.value); redraw(); };
    input.onkeydown = e => { if (e.key === 'Enter') ok(); };
    return box('item', input, el('button', '', label, ok));
  }
  const line = (main, onMain, ...buttons) => box('item', el('button', 'title', main, onMain), ...buttons);
  const small = (text, title, onclick) => { const b = el('button', '', text, onclick); b.title = title; return b; };

  function renderPlaylists() {
    const key = JSON.stringify([view, opened?.name, adding?.id, confirmDrop?.name, query, note, playlists, window.bubbleLibrary?.length]);
    if (key === listKey) return;
    listKey = key;
    const items = [];
    if (adding) {
      items.push(el('div', 'name', 'добавить: ' + disp(adding)));
      for (const l of playlists) items.push(line(`${l.name} (${l.tracks.length})`, () => { put_(l, adding); adding = null; save(); redraw(); }));
      items.push(nameInput('создать', name => { if (name.trim()) { create(name, adding); adding = null; } }),
        line('< отмена', () => { adding = null; redraw(); }));
    } else if (opened) {
      items.push(line('< ' + opened.name, () => { opened = null; redraw(); }));
      opened.tracks.forEach((t, i) => {
        if (!disp(t).toLowerCase().includes(query)) return;
        items.push(line(`${String(i + 1).padStart(3)}  ${disp(t)}`, () => playFrom(opened.tracks, i),
          small('−', 'Убрать из плейлиста', () => { opened.tracks.splice(i, 1); save(); redraw(); })));
      });
      if (!opened.tracks.length) items.push(el('div', 'name', 'пусто: добавляйте треки кнопкой + в очереди'));
    } else {
      items.push(nameInput('создать', name => create(name)));
      if (window.bubbleLibrary?.length) items.push(line('все треки', () => playFrom(window.bubbleLibrary, 0)));
      for (const l of playlists) {
        items.push(line(`${l.name} (${l.tracks.length})`, () => { opened = l; redraw(); },
          small('play', 'Играть плейлист', () => playFrom(l.tracks, 0)),
          small(confirmDrop === l ? 'точно?' : 'x', 'Удалить плейлист', () => {
            if (confirmDrop === l) { playlists.splice(playlists.indexOf(l), 1); confirmDrop = null; save(); } else confirmDrop = l;
            redraw();
          })));
      }
    }
    if (note) items.push(el('div', 'name err', note));
    ui.list.replaceChildren(...items);
  }

  let draft = null, sync = null, lines = [], lineNow = -1;
  function edit(t) {
    if (!listOpen) act.list();
    draft = { t, ...info(t), lyrics: meta[t.id]?.lyrics || '', cover: undefined, ver: 0 };
    view = 'edit'; adding = null; note = ''; redraw();
  }
  async function saveDraft() {
    const { t, artist, title, lyrics, cover: picked } = draft, m = {};
    if (artist.trim() !== (t.artist || '')) m.artist = artist.trim();
    if (title.trim() && title.trim() !== t.title) m.title = title.trim();
    if (lyrics.trim()) m.lyrics = lyrics;
    if (Object.keys(m).length) meta[t.id] = m; else delete meta[t.id];
    store.set(META, meta);
    try {
      if (picked === null) await covers('readwrite', o => o.delete(t.id));
      else if (picked) await covers('readwrite', o => o.put(picked, t.id));
      if (picked !== undefined) { coverFor = null; if (picked) art = 'auto'; }
    } catch { note = 'обложку сохранить не удалось'; }
    view = 'queue'; draft = null; redraw();
  }
  function renderEdit() {
    const key = JSON.stringify(['edit', draft.t.id, draft.ver, note]);
    if (key === listKey) return;
    listKey = key;
    const field = (label, prop, tag = 'input', hint = '') => {
      const n = el(tag, 'field'); n.value = draft[prop]; n.placeholder = hint; n.oninput = () => { draft[prop] = n.value; };
      return box('form', el('span', 'label', label), n);
    };
    const file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    file.onchange = async () => {
      if (!file.files[0]) return;
      try {
        const c = await square(file.files[0]);
        draft.cover = await new Promise(ok => c.toBlob(ok, 'image/png'));
        note = '';
      } catch { note = 'картинка не открылась'; }
      draft.ver++; redraw();
    };
    const state = draft.cover === null ? 'будет убрана' : draft.cover ? 'выбрана новая' : 'без изменений';
    ui.list.replaceChildren(
      field('название', 'title'), field('исполнитель', 'artist'),
      box('form', el('span', 'label', 'обложка: ' + state), box('row', el('button', 'chip', 'выбрать картинку', () => file.click()),
        el('button', 'chip', 'убрать', () => { draft.cover = null; draft.ver++; redraw(); })), file),
      field('слова', 'lyrics', 'textarea', 'вставьте текст песни\nстроки с метками [01:23.45] подсвечиваются по времени'),
      box('row', el('button', 'chip on', 'сохранить', saveDraft), el('button', 'chip', 'отмена', () => { view = 'queue'; draft = null; redraw(); })),
      el('div', 'err', note));
  }

  function parse(text) {
    const timed = [], plain = [];
    for (const raw of text.split(/\r?\n/)) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      const words = raw.replace(/\[[^\]]*\]/g, '').trim();
      for (const m of stamps) timed.push({ time: +m[1] * 60 + +m[2], words });
      if (!stamps.length && !/^\s*\[\w+:/.test(raw)) plain.push({ time: null, words: raw.trim() });
    }
    return timed.length ? timed.sort((a, b) => a.time - b.time) : plain;
  }
  const now = () => audio?.currentSrc ? audio.currentTime : +timeline()?.value || 0;
  const stamp = s => `[${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}]`;
  function mark() {
    if (!sync || sync.i >= sync.lines.length) return;
    sync.lines[sync.i++].time = now(); redraw();
  }
  function saveSync() {
    const text = sync.lines.map(l => (l.time == null ? '' : stamp(l.time)) + l.words).join('\n');
    meta[sync.id] = { ...meta[sync.id], lyrics: text }; store.set(META, meta); sync = null; redraw();
  }
  function renderLyrics() {
    const t = current(), text = t && meta[t.id]?.lyrics;
    if (sync && sync.id !== t?.id) sync = null;
    const key = JSON.stringify(['lyrics', t?.id, text, sync?.i]);
    if (key !== listKey) {
      listKey = key; lineNow = -1;
      const items = [];
      if (!t) items.push(el('div', 'name', 'включите трек'));
      else if (sync) {
        lines = [];
        items.push(el('div', 'name', 'включите трек и отмечайте начало каждой строки'),
          box('row', el('button', 'chip on', 'отметить строку [Enter]', mark),
            el('button', 'chip', 'сохранить', saveSync), el('button', 'chip', 'отмена', () => { sync = null; redraw(); })),
          ...sync.lines.map((l, i) => el('div', 'lyric' + (i === sync.i ? ' now' : ''), (l.time == null ? '' : stamp(l.time) + ' ') + l.words)));
      } else if (!text) {
        lines = [];
        items.push(el('div', 'name', 'слов пока нет'), box('row', el('button', 'chip', 'добавить слова', () => edit(t))));
      } else {
        const parsed = parse(text), timed = parsed[0]?.time != null;
        items.push(box('row', el('button', 'chip', 'изменить', () => edit(t)),
          el('button', 'chip', timed ? 'разметить заново' : 'разметить по времени', () => {
            const words = parsed.map(l => l.words).filter(Boolean);
            sync = { id: t.id, i: 0, lines: words.map(w => ({ words: w, time: null })) }; redraw();
          })));
        lines = parsed.map(l => {
          const n = el(l.time == null ? 'div' : 'button', 'lyric', l.words || '♪');
          if (l.time != null) n.onclick = () => setRange(timeline(), l.time);
          n.time = l.time; items.push(n); return n;
        });
      }
      ui.list.replaceChildren(...items);
      if (sync) ui.list.querySelector('.lyric.now')?.scrollIntoViewIfNeeded?.();
    }
    let i = -1;
    while (i + 1 < lines.length && lines[i + 1].time != null && lines[i + 1].time <= now() + 0.05) i++;
    if (i !== lineNow) {
      lines[lineNow]?.classList.remove('now');
      lineNow = i;
      const n = lines[i];
      if (n) {
        n.classList.add('now');
        const a = n.getBoundingClientRect(), b = ui.list.getBoundingClientRect();
        ui.list.scrollBy({ top: a.top - b.top - (b.height - a.height) / 2, behavior: 'smooth' });
      }
    }
  }

  function renderList() {
    if (!listOpen) return;
    ui.tabQueue.classList.toggle('on', view === 'queue' && !adding);
    ui.tabLists.classList.toggle('on', view === 'lists' || !!adding);
    ui.tabText.classList.toggle('on', view === 'lyrics' && !adding);
    ui.search.hidden = view === 'edit' || view === 'lyrics';
    if (view === 'lists' || adding) return renderPlaylists();
    if (view === 'edit' && draft) return renderEdit();
    if (view === 'lyrics') return renderLyrics();
    const s = site();
    if (!$('.music-player__queue', s)) return siteButton('Показать очередь');   // сайт строит очередь, только когда она открыта
    const rows = [...s.querySelectorAll('.music-player__queue-row')].map((li, i) => ({
      i, cur: li.classList.contains('is-current'),
      title: $('.music-player__queue-title', li).textContent,
      time: $('.music-player__queue-duration', li).textContent,
      actions: [...li.querySelectorAll('.music-player__queue-action')].map(b => b.getAttribute('aria-label')),
    }));
    const queued = session()?.queue || [];
    rows.forEach(r => { const t = queued[r.i]; r.track = t && nameOf(t) === r.title ? t : null; r.shown = r.track ? disp(r.track) : r.title; });
    const key = query + JSON.stringify(rows);
    if (key === listKey) return;
    listKey = key;
    const row = i => site()?.querySelectorAll('.music-player__queue-row')[i];
    ui.list.replaceChildren(...rows.filter(r => r.shown.toLowerCase().includes(query)).map(r => {
      const play = () => click($('.music-player__queue-title', row(r.i)));
      const item = box('item' + (r.cur ? ' cur' : ''), el('span', '', (r.cur ? '>' : ' ') + String(r.i + 1).padStart(3)),
        el('button', 'title', r.shown, play), el('span', '', r.time.padStart(5)));
      r.actions.forEach((label, k) => {
        const b = el('button', '', k === 0 ? 'save' : label.startsWith('Убрать') ? 'del' : 'add',
          () => click(row(r.i)?.querySelectorAll('.music-player__queue-action')[k]));
        b.title = label; item.append(b);
      });
      item.append(small('+', 'В плейлист', () => {
        if (r.track) { adding = r.track; note = ''; redraw(); }
      }), small('✎', 'Название, обложка, слова', () => { if (r.track) edit(r.track); }));
      return item;
    }));
  }

  // Спектр считаем по копии файла, а не по выходу плеера: звук не затрагивается,
  // и это работает в Firefox. Нужно, чтобы сервер с музыкой разрешал чтение (CORS).
  const RATE = 22050, N = 1024;
  async function loadPcm(src) {
    pcmFor = src; pcm = null; pcmError = '';
    try {
      const res = await fetch(src, { cache: 'no-store' });   // из кэша плеера ответ пришёл бы без CORS
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.arrayBuffer();
      if (src !== pcmFor) return;
      const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
      if (src === pcmFor) pcm = decoded.getChannelData(0);
    } catch (e) {
      if (src === pcmFor) pcmError = e.name === 'TypeError' ? 'сервер не даёт прочитать файл' : 'ошибка: ' + e.message;
    }
  }
  function spectrum(start) {                                  // БПФ по N отсчётам
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N; i++) re[i] = (pcm[start + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j |= bit;
      if (i < j) [re[i], re[j]] = [re[j], re[i]];
    }
    for (let len = 2; len <= N; len *= 2) {
      for (let i = 0; i < N; i += len) {
        for (let k = 0; k < len / 2; k++) {
          const w = -2 * Math.PI * k / len, c = Math.cos(w), d = Math.sin(w), a = i + k, b = a + len / 2;
          const x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
          re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
    }
    return Array.from({ length: 18 }, (_, band) => {          // 18 полос по логарифмической шкале
      const lo = Math.floor(2 * 220 ** (band / 18)), hi = Math.max(lo + 1, Math.floor(2 * 220 ** ((band + 1) / 18)));
      let max = 0;
      for (let i = lo; i < hi; i++) max = Math.max(max, Math.hypot(re[i], im[i]));
      return Math.max(0, Math.min(1, (20 * Math.log10(max / (N / 4) + 1e-9) + 60) / 55));
    });
  }
  function drawBars(playing) {
    const message = t => put(ui.art, '\n\n\n\n' + t);
    if (!audio?.currentSrc) return message('      нажмите паузу и снова play');
    if (audio.currentSrc !== pcmFor) loadPcm(audio.currentSrc);
    if (pcmError) return message('  ' + pcmError);
    if (!pcm) return message('          загружаю трек...');
    const next = playing ? spectrum(Math.floor(audio.currentTime * RATE)) : [];
    levels = levels.map((v, i) => Math.max(next[i] || 0, v - 0.12));   // плавное падение
    let out = '';
    for (let y = 14; y >= 0; y--) { out += levels.map(v => v * 15 > y ? '# ' : '  ').join('') + '\n'; }
    put(ui.art, out);
  }

  function drawArt(playing) {
    const mode = art === 'auto' ? (cover ? 'image' : 'disc') : art;
    if (mode !== 'video' && video) video.pause();
    if (mode === 'image') return drawImage(playing);
    ui.stage.classList.remove('show'); ui.art.hidden = false;
    if (mode === 'video') return drawVideo(playing);
    if (mode === 'bars') return drawBars(playing);
    if (playing) frame++;
    let out = '';                                  // вращающаяся пластинка
    for (let y = -7; y <= 7; y++) {
      for (let x = -15; x <= 15; x++) {
        const r = Math.hypot(x / 2, y), a = Math.atan2(y, x / 2) - frame * 0.25;
        out += r > 7.3 ? ' ' : r < 0.8 ? 'o' : r < 2.6 ? '#' : Math.cos(2 * a) > 0.8 ? '!' : Math.round(r) % 2 ? ':' : '.';
      }
      out += '\n';
    }
    put(ui.art, out);
  }

  function tick() {
    const s = site();
    if (!s || original) { if (ui) ui.host.style.display = 'none'; hideOriginal(false); return; }
    if (!ui) build();
    if (!ui.host.isConnected) document.documentElement.append(ui.host);
    if (ui.host.style.display === 'none') { ui.host.style.display = ''; apply(); }
    hideOriginal(true);
    // узкое окно: сайт показывает урезанный плеер, разворачиваем его, чтобы были все кнопки
    if (s.classList.contains('music-player--compact')) siteButton('Развернуть плеер');

    const full = $('.music-player__title', s)?.textContent || '';
    const cut = full.indexOf(' — ');
    const t_ = current(), own = t_ && info(t_);
    if ((t_?.id || null) !== coverFor) loadCover(t_?.id || null);
    put(ui.title, t_ ? disp(t_) : full); ui.title.title = ui.title.textContent;
    put(ui.artist, own ? own.artist : cut < 0 ? '' : full.slice(0, cut));
    put(ui.name, own ? own.title : cut < 0 ? full : full.slice(cut + 3));
    const main = controls('.music-player__play--main'), playing = main?.getAttribute('aria-label') === 'Пауза';
    put(ui.play, main?.disabled ? '..' : playing ? '||' : '|>');
    ui.shuffle.classList.toggle('on', controls('[aria-label="Перемешивание"]')?.getAttribute('aria-pressed') === 'true');
    const rep = controls('.music-player__repeat')?.getAttribute('aria-label') || '';
    ui.repeat.classList.toggle('on', rep !== 'Повтор выключен');
    put(ui.repeat, rep === 'Повтор текущего трека' ? 'rep1' : 'rep');
    put(ui.lib, (controls('.music-player__library')?.getAttribute('aria-label') || '').startsWith('Убрать') ? '-lib' : '+lib');
    put(ui.vol, `<)) ${Math.round((volume()?.value || 0) * 100)}%`);
    const t = timeline(), now = +t?.value || 0, len = +t?.max || 0, pos = len ? Math.round(now / len * 25) : 0;
    put(ui.now, fmt(now)); put(ui.bar, '='.repeat(pos) + 'o' + '-'.repeat(25 - pos)); put(ui.len, fmt(len));
    put(ui.err, $('.music-player__error', s)?.textContent || '');
    resumePending();
    renderList();
    drawArt(playing);
  }
  addEventListener('keydown', e => {   // Alt+Shift+R — переключиться на старый плеер и обратно
    if (e.altKey && e.shiftKey && e.code === 'KeyR') original = !original;
  });
  setInterval(tick, 80);
})();
// ==UserScript==
// @name         Bubble TUI Player
// @version      0.7.2
// @description  Терминальный плеер на bubble-web.net (плейлисты, обложки на трек, теги, караоке)
// @match        https://bubble-web.net/*
// @match        https://*.bubble-web.net/*
// @run-at       document-start
// @grant        none
// @inject-into  page
// @sandbox      raw
// ==/UserScript==
(() => {
  'use strict';
  // Звук и очередь остаются у сайта: мы читаем его плеер (section.music-player),
  // прячем его и нажимаем его же кнопки.
  const media = window.HTMLMediaElement.prototype, nativePlay = media.play;
  let audio = null;
  media.play = function (...a) { if (this instanceof HTMLAudioElement) audio = this; return nativePlay.apply(this, a); };

  const POS = 'bubbleTuiPos', LIST = 'bubbleTuiList', TAB = 'bubbleTuiTab';
  const TRACK_META = 'bubbleTuiTrackMeta', PLAYLISTS = 'bubbleTuiPlaylists';

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const $ = (s, r = document) => r.querySelector(s);
  const site = () => $('section.music-player');
  const controls = s => $('.music-player__controls ' + s, site() || document);
  const click = n => n && n.click();
  const siteButton = label => click($(`[aria-label="${label}"]`, site()));

  const setRange = (input, v) => {
    if (!input) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const timeline = () => $('.music-player__timeline input', site() || document);
  const volume = () => $('input[aria-label="Громкость"]', site() || document);
  const seekBy = d => { const t = timeline(); if (t) setRange(t, Math.max(0, Math.min(+t.max, +t.value + d))); };
  const volBy = d => { const v = volume(); if (v) setRange(v, Math.max(0, Math.min(1, +v.value + d))); };
  const fmt = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '--:--';

  // --- IndexedDB для тяжёлых данных (обложки треков в base64, чтобы не упереться в лимит 5 МБ localStorage) ---
  const coverCache = new Map(); // [trackKey] -> dataUrl
  let coversPreloaded = false;

  const idb = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const req = indexedDB.open('bubbleTuiDB', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('covers')) {
          req.result.createObjectStore('covers');
        }
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => { console.warn('[BubbleTUI] IDB open err:', req.error); rej(req.error); };
    }));
    return {
      async get(key) {
        if (coverCache.has(key)) return coverCache.get(key);
        try {
          const db = await open();
          return await new Promise(res => {
            const r = db.transaction('covers', 'readonly').objectStore('covers').get(key);
            r.onsuccess = () => {
              const v = r.result || null;
              if (v) coverCache.set(key, v);
              res(v);
            };
            r.onerror = () => res(null);
          });
        } catch { return null; }
      },
      async set(key, val) {
        if (val == null) coverCache.delete(key);
        else coverCache.set(key, val);
        try {
          const db = await open();
          await new Promise((res, rej) => {
            const tx = db.transaction('covers', 'readwrite');
            if (val == null) tx.objectStore('covers').delete(key);
            else tx.objectStore('covers').put(val, key);
            tx.oncomplete = res; tx.onerror = rej;
          });
        } catch (e) { console.warn('[BubbleTUI] IDB set err:', e); }
      },
      async preloadAll() {
        if (coversPreloaded) return;
        try {
          const db = await open();
          await new Promise(res => {
            const tx = db.transaction('covers', 'readonly');
            const storeObj = tx.objectStore('covers');
            if (storeObj.getAllKeys && storeObj.getAll) {
              const kReq = storeObj.getAllKeys();
              const vReq = storeObj.getAll();
              tx.oncomplete = () => {
                const keys = kReq.result || [];
                const vals = vReq.result || [];
                keys.forEach((k, idx) => { if (vals[idx]) coverCache.set(String(k), vals[idx]); });
                coversPreloaded = true;
                res();
              };
              tx.onerror = () => res();
            } else {
              const curReq = storeObj.openCursor();
              curReq.onsuccess = e => {
                const cursor = e.target.result;
                if (cursor) {
                  if (cursor.value) coverCache.set(String(cursor.key), cursor.value);
                  cursor.continue();
                } else {
                  coversPreloaded = true;
                  res();
                }
              };
              curReq.onerror = () => res();
            }
          });
        } catch (e) { console.warn('[BubbleTUI] IDB preloadAll err:', e); }
      },
    };
  })();

  let ui = null, listOpen = !!store.get(LIST), mini = false, original = false, query = '', art = 'disc', frame = 0, listKey = '';
  let tab = store.get(TAB) || 'queue'; // 'queue' | 'playlists' | 'lyrics' | 'tags'
  let pcm = null, pcmFor = '', pcmError = '', levels = new Array(18).fill(0);

  let trackMeta = store.get(TRACK_META) || {};
  let playlists = store.get(PLAYLISTS) || {};
  let activePlaylist = Object.keys(playlists)[0] || '';
  let pendingPlaylist = null;
  let lastRawTrack = '';

  const normKey = raw => raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const saveMeta = () => store.set(TRACK_META, trackMeta);
  const savePlaylists = () => store.set(PLAYLISTS, playlists);

  function getTrackDisplay(rawFull) {
    const key = normKey(rawFull);
    const meta = trackMeta[key];
    const cut = rawFull.indexOf(' — ');
    const origArtist = cut < 0 ? '' : rawFull.slice(0, cut);
    const origTitle = cut < 0 ? rawFull : rawFull.slice(cut + 3);
    const artist = meta?.artist !== undefined && meta.artist !== '' ? meta.artist : origArtist;
    const title = meta?.title !== undefined && meta.title !== '' ? meta.title : origTitle;
    const full = artist ? `${artist} — ${title}` : title;
    return { key, rawFull, origArtist, origTitle, artist, title, full, meta: meta || {} };
  }

  // Сразу при старте скрипта подгружаем все сохранённые обложки из IndexedDB в кэш
  idb.preloadAll().then(() => {
    activeCoverForKey = null;
    const raw = $('.music-player__title', site())?.textContent || '';
    if (raw) loadCoverForTrack(normKey(raw), true);
  });

  function parseLrc(text) {
    if (!text) return [];
    const lines = [];
    const re = /\[(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\]/g;
    for (const rawLine of text.split(/\r?\n/)) {
      let m, times = [];
      re.lastIndex = 0;
      while ((m = re.exec(rawLine)) !== null) {
        const min = +m[1], sec = +m[2], ms = m[3] ? +m[3].padEnd(3, '0') : 0;
        times.push(min * 60 + sec + ms / 1000);
      }
      const lyric = rawLine.replace(re, '').trim();
      if (times.length) {
        for (const t of times) lines.push({ time: t, text: lyric || '♪' });
      } else if (rawLine.trim() && !/^\[(ti|ar|al|by|offset):/i.test(rawLine.trim())) {
        lines.push({ time: null, text: rawLine.trim() });
      }
    }
    return lines.sort((a, b) => (a.time ?? 999999) - (b.time ?? 999999));
  }

  const act = {
    toggle: () => click(controls('.music-player__play--main')),
    prev: () => {
      if (pendingPlaylist && playlists[pendingPlaylist.name]) {
        const list = playlists[pendingPlaylist.name].tracks;
        if (list.length) {
          pendingPlaylist.index = (pendingPlaylist.index - 1 + list.length) % list.length;
          playTrackFromQueueByKey(list[pendingPlaylist.index].key, list[pendingPlaylist.index].rawTitle);
          return;
        }
      }
      click(controls('[aria-label="Предыдущий трек"]'));
    },
    next: () => {
      if (pendingPlaylist && playlists[pendingPlaylist.name]) {
        const list = playlists[pendingPlaylist.name].tracks;
        if (list.length) {
          pendingPlaylist.index = (pendingPlaylist.index + 1) % list.length;
          playTrackFromQueueByKey(list[pendingPlaylist.index].key, list[pendingPlaylist.index].rawTitle);
          return;
        }
      }
      click(controls('[aria-label="Следующий трек"]'));
    },
    shuffle: () => click(controls('[aria-label="Перемешивание"]')),
    repeat: () => click(controls('.music-player__repeat')),
    library: () => click(controls('.music-player__library')),
    download: () => click(controls('.music-player__download')),
    back: () => seekBy(-10), fwd: () => seekBy(10), down: () => volBy(-0.05), up: () => volBy(0.05),
    disc: () => { art = 'disc'; }, bars: () => { art = 'bars'; }, image: () => { art = 'image'; },
    list: () => { listOpen = !listOpen; mini = false; store.set(LIST, listOpen); apply(); },
    mini: () => { mini = !mini; apply(); },
    setup: () => { mini = false; ui.host.classList.toggle('setup'); apply(); },
    close: () => siteButton('Закрыть плеер'),
    search: () => { if (!listOpen) act.list(); setTab('queue'); ui.search.focus(); },
  };

  function setTab(next) {
    tab = next;
    store.set(TAB, tab);
    listKey = '';
    updateTabView();
  }

  const CSS = `
    :host{position:fixed;left:12px;bottom:12px;z-index:2147483647;background:rgb(from var(--bg) r g b / var(--alpha));color:var(--fg);border:1px solid color-mix(in srgb,var(--fg) 40%,transparent);
      font:14px/19px "Cascadia Mono",Consolas,"DejaVu Sans Mono",monospace;outline:none;width:44ch;max-width:calc(100vw - 8px)}
    :host(.wide){width:108ch}
    *{box-sizing:border-box}
    .head{display:flex;gap:1ch;padding:3px 8px;cursor:move;user-select:none;touch-action:none;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent)}
    .head .t{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .main{display:flex;height:445px;max-height:calc(100vh - 80px)}
    .left{width:43ch;flex:none;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:4px 8px;overflow:hidden}
    .right{flex:1;display:none;flex-direction:column;min-width:0;padding:4px 8px;border-left:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);gap:4px}
    :host(.wide) .right{display:flex}
    :host(.mini) .main,:host(.mini) .foot{display:none}
    pre{margin:0;font:inherit;line-height:14px;height:210px;overflow:hidden}
    button,input,textarea,select{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;white-space:pre}
    button:hover,.on{background:var(--fg);color:var(--bg)}
    input,textarea,select{cursor:text;width:100%;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);outline:none}
    textarea{border:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);padding:4px;white-space:pre-wrap;resize:none;line-height:17px}
    select{cursor:pointer;background:var(--bg)}
    .name{text-align:center;width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .row{display:flex;gap:1.5ch;align-items:center}
    .tabs{display:flex;gap:1ch;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);padding-bottom:3px}
    .pane{display:none;flex-direction:column;flex:1;min-height:0;gap:5px}
    .pane.show{display:flex}
    .seek{white-space:pre;cursor:pointer;padding:6px 0;user-select:none;touch-action:none}
    .list{overflow-y:auto;flex:1}
    .item{display:flex;gap:1ch;white-space:pre;align-items:center}
    .item .title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:left}
    .item.cur{background:var(--fg);color:var(--bg)}
    .lrc-line{padding:1px 4px;white-space:pre-wrap;opacity:.65;cursor:pointer}
    .lrc-line:hover{opacity:1}
    .lrc-line.cur{background:var(--fg);color:var(--bg);opacity:1;font-weight:bold}
    .foot{padding:3px 8px;border-top:1px dashed color-mix(in srgb,var(--fg) 55%,transparent);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .err{color:#f66}
    .muted{opacity:.7;font-size:12px;white-space:normal}
    pre[hidden]{display:none}
    .stage{display:none;height:210px;flex:none;width:100%;align-items:center;justify-content:center;perspective:520px}
    .stage.show{display:flex}
    .case{position:relative;width:168px;height:150px;transform-style:preserve-3d;animation:spin 6s steps(72) infinite}
    .case.paused{animation-play-state:paused}
    @keyframes spin{from{transform:rotateX(-10deg) rotateY(0)}to{transform:rotateX(-10deg) rotateY(360deg)}}
    .face{position:absolute;display:flex;border:1px solid #889;background:#223}
    .front,.back{inset:0;backface-visibility:hidden}
    .front{transform:translateZ(9px)}
    .back{transform:rotateY(180deg) translateZ(9px)}
    .back canvas{filter:brightness(.55)}
    .face canvas{width:148px;height:148px;image-rendering:pixelated}
    .hinge{flex:1;background:repeating-linear-gradient(#334 0 6px,#99a 6px 8px)}
    .side{width:18px;height:150px;left:75px;background:repeating-linear-gradient(#556 0 3px,#223 3px 6px)}
    .c-left{transform:rotateY(-90deg) translateZ(84px)}
    .c-right{transform:rotateY(90deg) translateZ(84px)}
    .cap{width:168px;height:18px;top:66px;background:#667}
    .c-top{transform:rotateX(90deg) translateZ(75px)}
    .c-bottom{transform:rotateX(-90deg) translateZ(75px)}
    .settings{display:none;flex-wrap:wrap;gap:4px 2ch;align-items:center;padding:4px 8px;border-bottom:1px dashed color-mix(in srgb,var(--fg) 55%,transparent)}
    :host(.setup) .settings{display:flex}
    :host(.mini) .settings{display:none}
    .settings label{display:flex;gap:1ch;align-items:center}
    .settings input[type=color]{width:4ch;height:18px;border:1px solid var(--fg);cursor:pointer}
    .settings input[type=range]{width:12ch;border:0;accent-color:var(--fg)}
    @media(max-width:850px){:host(.wide){width:44ch}.main{flex-direction:column}.left{flex:none}}`;

  const THEME = 'bubbleTuiTheme', DEFAULTS = { bg: '#0c0c0c', fg: '#cccccc', alpha: 100 };
  let theme = { ...DEFAULTS, ...store.get(THEME) };
  function paint() {
    const st = ui.host.style;
    st.setProperty('--bg', theme.bg); st.setProperty('--fg', theme.fg); st.setProperty('--alpha', theme.alpha / 100);
    ui.bg.value = theme.bg; ui.fg.value = theme.fg; ui.alpha.value = theme.alpha;
    put(ui.percent, theme.alpha + '%');
  }
  function settings() {
    const field = (key, type, label, extra) => {
      const input = el('input'); input.type = type; Object.assign(input, extra);
      input.oninput = () => { theme[key] = type === 'range' ? +input.value : input.value; store.set(THEME, theme); paint(); };
      ui[key] = input;
      const wrap = el('label', '', label); wrap.append(input);
      return wrap;
    };
    ui.percent = el('span');
    const file = el('input'); Object.assign(file, { type: 'file', accept: 'video/*' }); file.hidden = true;
    file.onchange = () => { pickVideo(file.files[0]); file.value = ''; };
    const rofl = el('button', '', '[видео в символы]', () => file.click());
    rofl.title = 'Выбрать видеофайл. g или e вернут диск или столбики';

    const expBtn = el('button', '', '[экспорт бэкапа]', exportBackup);
    const impInput = el('input'); Object.assign(impInput, { type: 'file', accept: '.json,application/json' }); impInput.hidden = true;
    impInput.onchange = () => { if (impInput.files[0]) importBackup(impInput.files[0]); impInput.value = ''; };
    const impBtn = el('button', '', '[импорт бэкапа]', () => impInput.click());

    return box('settings', field('bg', 'color', 'фон'), field('fg', 'color', 'символы'),
      field('alpha', 'range', 'непрозрачность', { min: 0, max: 100, step: 5 }), ui.percent,
      el('button', '', 'сброс', () => { theme = { ...DEFAULTS }; store.set(THEME, theme); paint(); }), rofl, file, ...pictureControls(),
      expBtn, impBtn, impInput);
  }
  function pictureControls() {
    const file = el('input'); Object.assign(file, { type: 'file', accept: 'image/*' }); file.hidden = true;
    file.onchange = async () => { if (file.files[0]) { await usePicture(file.files[0], true, false); tick(); } file.value = ''; };
    const view = el('button');
    const label = () => { view.textContent = picView === 'box' ? 'вид фото: [коробка]' : 'вид фото: [символы]'; };
    view.onclick = () => { picView = picView === 'box' ? 'ascii' : 'box'; store.set(PICVIEW, picView); art = 'image'; label(); tick(); };
    label();
    return [el('button', '', '[общая картинка]', () => file.click()), view, file];
  }

  function exportBackup() {
    const payload = { version: 1, trackMeta, playlists, theme };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'bubble-tui-backup.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  async function importBackup(file) {
    try {
      const data = JSON.parse(await file.text());
      if (data.trackMeta) { trackMeta = { ...trackMeta, ...data.trackMeta }; saveMeta(); }
      if (data.playlists) { playlists = { ...playlists, ...data.playlists }; savePlaylists(); activePlaylist = Object.keys(playlists)[0] || ''; }
      if (data.theme) { theme = { ...theme, ...data.theme }; store.set(THEME, theme); paint(); }
      listKey = '';
      syncTagInputs();
      renderPlaylistsPane();
    } catch { alert('Не удалось прочитать файл бэкапа'); }
  }

  let video = null, videoError = '';
  const canvas = document.createElement('canvas');
  canvas.width = 40; canvas.height = 15;
  function pickVideo(file) {
    if (!file) return;
    if (video) { video.pause(); URL.revokeObjectURL(video.src); }
    const v = video = document.createElement('video');
    videoError = ''; v.muted = true; v.loop = true; v.playsInline = true;
    v.onerror = () => { if (v === video) videoError = 'это видео не открылось'; };
    v.src = URL.createObjectURL(file);
    art = 'video';
  }
  function drawVideo(playing) {
    const message = t => put(ui.art, '\n\n\n\n' + t);
    if (videoError) return message('       ' + videoError);
    if (!video || video.readyState < 2) return message('          открываю видео...');
    const time = audio?.currentSrc ? audio.currentTime : +timeline()?.value || 0;
    const target = time % video.duration || 0;
    video.playbackRate = audio?.playbackRate || 1;
    if (!video.seeking && Math.abs(video.currentTime - target) > 0.3) video.currentTime = target;
    if (playing && video.paused) video.play().catch(() => {});
    if (!playing && !video.paused) video.pause();
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, 40, 15);
    const k = Math.min(40 * 8.4 / video.videoWidth, 15 * 14 / video.videoHeight);
    const w = video.videoWidth * k / 8.4, h = video.videoHeight * k / 14;
    g.drawImage(video, (40 - w) / 2, (15 - h) / 2, w, h);
    const d = g.getImageData(0, 0, 40, 15).data, ramp = ' .:-=+*%#@';
    let out = '';
    for (let i = 0; i < d.length; i += 4) {
      out += ramp[Math.round((d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255 * (ramp.length - 1))];
      if ((i / 4) % 40 === 39) out += '\n';
    }
    put(ui.art, out);
  }

  // --- Обложки: индивидуальная на трек (IndexedDB + coverCache) или общая (localStorage) ---
  const PIC = 'bubbleTuiPic', PICVIEW = 'bubbleTuiPicView';
  let pic = null, picText = '', picError = '', picView = store.get(PICVIEW) === 'ascii' ? 'ascii' : 'box';
  let activeCoverForKey = null;
  const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  async function usePicture(blob, save, forTrackKey) {
    try {
      const bmp = await createImageBitmap(blob);
      const side = Math.min(bmp.width, bmp.height), c = newCanvas(192, 192);
      c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 192, 192);
      pic = c; picError = '';
      if (save) {
        const dataUrl = c.toDataURL('image/png');
        if (forTrackKey) {
          await idb.set(forTrackKey, dataUrl);
          activeCoverForKey = forTrackKey;
        } else {
          try { localStorage.setItem(PIC, dataUrl); } catch (e) { console.warn('[BubbleTUI] localStorage PIC err:', e); }
          activeCoverForKey = null;
        }
        art = 'image';
      }
      renderPicture();
    } catch (e) {
      console.warn('[BubbleTUI] usePicture err:', e);
      picError = 'картинка не открылась';
      if (save) art = 'image';
    }
  }

  async function applyDataUrlToPic(url) {
    if (typeof url !== 'string' || !url.includes(',')) {
      pic = null; picText = ''; picError = '';
      if (ui?.covers) {
        for (const c of ui.covers) { const g = c.getContext('2d'); g.clearRect(0, 0, 80, 80); }
      }
      return;
    }
    try {
      const bytes = Uint8Array.from(atob(url.split(',')[1]), ch => ch.charCodeAt(0));
      await usePicture(new Blob([bytes], { type: 'image/png' }), false, null);
    } catch (e) {
      console.warn('[BubbleTUI] applyDataUrlToPic err:', e);
    }
  }

  async function loadCoverForTrack(trackKey, force = false) {
    if (!coversPreloaded) await idb.preloadAll();
    if (!force && activeCoverForKey === trackKey) return;
    activeCoverForKey = trackKey;
    let url = trackKey ? (coverCache.get(trackKey) || await idb.get(trackKey)) : null;
    if (!url) {
      try { url = localStorage.getItem(PIC); } catch { url = null; }
    }
    await applyDataUrlToPic(url);
  }

  function renderPicture() {
    if (!pic) return;
    const small = newCanvas(25, 15), sg = small.getContext('2d', { willReadFrequently: true });
    sg.drawImage(pic, 0, 0, 25, 15);
    const a = sg.getImageData(0, 0, 25, 15).data, ramp = ' .:-=+*%#@';
    picText = '';
    for (let i = 0; i < a.length; i += 4) {
      const light = (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) * a[i + 3] / 255;
      picText += ramp[Math.round(light / 255 * (ramp.length - 1))];
      if ((i / 4) % 25 === 24) picText += '\n';
    }
    const low = newCanvas(80, 80), lg = low.getContext('2d', { willReadFrequently: true });
    lg.drawImage(pic, 0, 0, 80, 80);
    const img = lg.getImageData(0, 0, 80, 80), d = img.data;
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let i = 0; i < d.length; i += 4) {
      const n = i / 4, t = (bayer[(Math.floor(n / 80) % 4) * 4 + n % 4] / 16 - 0.5) * 36;
      for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(7, Math.floor((d[i + k] + t) / 32))) * 255 / 7;
    }
    lg.putImageData(img, 0, 0);
    for (const c of ui.covers) { const g = c.getContext('2d'); g.clearRect(0, 0, 80, 80); g.drawImage(low, 0, 0); }
  }
  function caseBox() {
    const face = name => el('div', 'face ' + name);
    const front = face('front'), back = face('back');
    ui.covers = [newCanvas(80, 80), newCanvas(80, 80)];
    front.append(el('div', 'hinge'), ui.covers[0]);
    back.append(ui.covers[1], el('div', 'hinge'));
    ui.spin = box('case', front, back, face('side c-left'), face('side c-right'), face('cap c-top'), face('cap c-bottom'));
    return box('stage', ui.spin);
  }
  function drawImage(playing) {
    const empty = !pic || picError;
    const asBox = !empty && picView === 'box';
    ui.stage.classList.toggle('show', asBox);
    ui.art.hidden = asBox;
    ui.spin.classList.toggle('paused', !playing);
    if (!asBox) put(ui.art, empty ? '\n\n\n\n  ' + (picError || 'задайте обложку во вкладке [теги]')
      : picText.replace(/^/gm, '       '));
  }

  const el = (tag, cls = '', text = '', onclick) => {
    const n = document.createElement(tag);
    n.className = cls; n.textContent = text; if (onclick) n.onclick = onclick;
    return n;
  };
  const box = (cls, ...kids) => { const n = el('div', cls); n.append(...kids); return n; };
  const btn = (text, a, title = '') => { const b = el('button', '', text, () => { act[a](); tick(); }); b.title = title; return b; };
  const put = (n, text) => { if (n.textContent !== text) n.textContent = text; };

  function build() {
    const host = el('div'); host.id = 'bubble-tui'; host.tabIndex = 0;
    const root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet];
    const u = ui = {
      host, title: el('span', 't'), art: el('pre'), artist: el('div', 'name'), name: el('div', 'name'),
      play: btn('||', 'toggle', 'Пауза / играть'), shuffle: btn('shuf', 'shuffle', 'Перемешивание'),
      repeat: btn('rep', 'repeat', 'Повтор'), lib: btn('+lib', 'library', 'Добавить / убрать из библиотеки'),
      vol: el('span'), seek: el('div', 'seek'), list: el('div', 'list'), search: el('input'), err: el('div', 'name err'),
    };
    const head = box('head', u.title, btn('[*]', 'setup', 'Цвета и прозрачность'), btn('[_]', 'mini', 'Свернуть'), btn('[≡]', 'list', 'Правая панель'), btn('[x]', 'close', 'Закрыть плеер'));
    const left = box('left',
      box('row', btn('g:диск', 'disc'), btn('e:столбики', 'bars'), btn('i:обложка', 'image', 'Обложка трека (3D коробка или ASCII)')),
      u.art, u.stage = caseBox(),
      box('name', u.artist, u.name),
      box('row', btn('-10', 'back'), btn('|<', 'prev'), u.play, btn('>|', 'next'), btn('+10', 'fwd')),
      box('row', u.shuffle, u.repeat, u.lib, btn('save', 'download', 'Скачать трек')),
      box('row', btn('--', 'down'), btn('++', 'up'), u.vol), u.seek, u.err
    );

    u.tabBtns = {
      queue: el('button', '', '[очередь]', () => setTab('queue')),
      playlists: el('button', '', '[плейлисты]', () => setTab('playlists')),
      lyrics: el('button', '', '[текст]', () => setTab('lyrics')),
      tags: el('button', '', '[теги]', () => setTab('tags')),
    };
    const tabsBar = box('tabs', u.tabBtns.queue, u.tabBtns.playlists, u.tabBtns.lyrics, u.tabBtns.tags);

    u.search.placeholder = '/ поиск в очереди...';
    u.search.oninput = () => { query = u.search.value.toLowerCase(); tick(); };
    u.paneQueue = box('pane', u.search, u.list);

    u.plSelect = el('select');
    u.plSelect.onchange = () => { activePlaylist = u.plSelect.value; renderPlaylistsPane(); };
    u.plNewInput = el('input'); u.plNewInput.placeholder = 'имя нового плейлиста...';
    u.plList = el('div', 'list');
    u.plStatus = el('div', 'muted');
    const plCreateBtn = el('button', '', '[+создать]', () => {
      const name = u.plNewInput.value.trim();
      if (!name) return;
      if (!playlists[name]) playlists[name] = { tracks: [] };
      activePlaylist = name;
      u.plNewInput.value = '';
      savePlaylists();
      renderPlaylistsPane();
    });
    const plDelBtn = el('button', '', '[удалить]', () => {
      if (!activePlaylist || !playlists[activePlaylist]) return;
      delete playlists[activePlaylist];
      if (pendingPlaylist?.name === activePlaylist) pendingPlaylist = null;
      activePlaylist = Object.keys(playlists)[0] || '';
      savePlaylists();
      renderPlaylistsPane();
    });
    const plAddCurBtn = el('button', '', '[+текущий трек]', () => {
      if (!activePlaylist) {
        const autoName = 'Мой плейлист';
        if (!playlists[autoName]) playlists[autoName] = { tracks: [] };
        activePlaylist = autoName;
      }
      const raw = $('.music-player__title', site())?.textContent || '';
      if (!raw) return;
      const key = normKey(raw);
      const list = playlists[activePlaylist].tracks;
      if (!list.some(t => t.key === key)) list.push({ key, rawTitle: raw });
      savePlaylists();
      renderPlaylistsPane();
    });
    const plPlayAllBtn = el('button', '', '[▶ играть плейлист]', () => {
      const pl = playlists[activePlaylist];
      if (!pl || !pl.tracks.length) return;
      pendingPlaylist = { name: activePlaylist, index: 0 };
      playTrackFromQueueByKey(pl.tracks[0].key, pl.tracks[0].rawTitle);
      renderPlaylistsPane();
    });
    u.panePlaylists = box('pane',
      box('row', u.plSelect, plDelBtn),
      box('row', u.plNewInput, plCreateBtn),
      box('row', plAddCurBtn, plPlayAllBtn),
      u.plStatus,
      u.plList
    );

    u.lrcView = el('div', 'list');
    u.lrcEditor = el('textarea');
    u.lrcEditor.rows = 12;
    u.lrcEditor.placeholder = '[00:12.50] Первая строчка песни\n[00:16.00] Вторая строчка...';
    u.lrcEditor.hidden = true;
    u.lrcOffsetLabel = el('span', '', 'сдвиг: 0.0с');
    let lrcEditMode = false;
    const toggleLrcEdit = el('button', '', '[редактировать LRC]', () => {
      lrcEditMode = !lrcEditMode;
      u.lrcEditor.hidden = !lrcEditMode;
      u.lrcView.hidden = lrcEditMode;
      toggleLrcEdit.textContent = lrcEditMode ? '[готово]' : '[редактировать LRC]';
      if (!lrcEditMode) saveCurrentLyrics();
    });
    const stampBtn = el('button', '', '[+таймкод сейчас]', () => {
      if (!lrcEditMode) toggleLrcEdit.click();
      const now = audio?.currentSrc ? audio.currentTime : +timeline()?.value || 0;
      const m = String(Math.floor(now / 60)).padStart(2, '0');
      const s = (now % 60).toFixed(2).padStart(5, '0');
      const stamp = `[${m}:${s}] `;
      const pos = u.lrcEditor.selectionStart || 0;
      const val = u.lrcEditor.value;
      const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
      u.lrcEditor.value = val.slice(0, lineStart) + stamp + val.slice(lineStart);
      u.lrcEditor.focus();
    });
    const shiftOffset = delta => {
      const raw = $('.music-player__title', site())?.textContent || '';
      if (!raw) return;
      const key = normKey(raw);
      trackMeta[key] = { ...(trackMeta[key] || {}), lrcOffset: Math.round(((trackMeta[key]?.lrcOffset || 0) + delta) * 10) / 10 };
      saveMeta();
      updateOffsetLabel(key);
    };
    u.paneLyrics = box('pane',
      box('row', toggleLrcEdit, stampBtn),
      box('row', el('button', '', '[-0.5с]', () => shiftOffset(-0.5)), el('button', '', '[+0.5с]', () => shiftOffset(0.5)), u.lrcOffsetLabel),
      u.lrcView,
      u.lrcEditor
    );

    u.tagTitle = el('input'); u.tagTitle.placeholder = 'Название трека';
    u.tagArtist = el('input'); u.tagArtist.placeholder = 'Исполнитель';
    u.tagInfo = el('div', 'muted');
    const coverInput = el('input'); Object.assign(coverInput, { type: 'file', accept: 'image/*' }); coverInput.hidden = true;
    coverInput.onchange = async () => {
      const f = coverInput.files[0];
      coverInput.value = '';
      if (!f) return;
      const raw = $('.music-player__title', site())?.textContent || '';
      const key = raw ? normKey(raw) : '';
      await usePicture(f, true, key || false);
      syncTagInputs();
      tick();
    };
    const saveTagsBtn = el('button', '', '[сохранить теги]', () => {
      const raw = $('.music-player__title', site())?.textContent || '';
      if (!raw) return;
      const key = normKey(raw);
      trackMeta[key] = {
        ...(trackMeta[key] || {}),
        title: u.tagTitle.value.trim(),
        artist: u.tagArtist.value.trim(),
      };
      saveMeta();
      listKey = '';
      syncTagInputs();
    });
    const resetTagsBtn = el('button', '', '[сбросить теги]', () => {
      const raw = $('.music-player__title', site())?.textContent || '';
      if (!raw) return;
      const key = normKey(raw);
      if (trackMeta[key]) {
        delete trackMeta[key].title;
        delete trackMeta[key].artist;
        saveMeta();
      }
      listKey = '';
      syncTagInputs();
    });
    const delCoverBtn = el('button', '', '[удалить обложку трека]', async () => {
      const raw = $('.music-player__title', site())?.textContent || '';
      if (!raw) return;
      const key = normKey(raw);
      await idb.set(key, null);
      await loadCoverForTrack(key, true);
      syncTagInputs();
      tick();
    });
    u.paneTags = box('pane',
      u.tagInfo,
      el('div', '', 'Исполнитель:'), u.tagArtist,
      el('div', '', 'Название:'), u.tagTitle,
      box('row', saveTagsBtn, resetTagsBtn),
      el('div', '', 'Обложка этого трека (на диск / 3D коробку):'),
      box('row', el('button', '', '[выбрать картинку]', () => coverInput.click()), delCoverBtn, coverInput)
    );

    const right = box('right', tabsBar, u.paneQueue, u.panePlaylists, u.paneLyrics, u.paneTags);
    root.append(head, settings(), box('main', left, right),
      box('foot', el('span', '', 'space пауза  <> 10с  n/p трек  l панель  1-4 вкладки')));

    u.now = el('span'); u.bar = el('span'); u.len = el('span');
    u.seek.append(u.now, ' ', u.bar, ' ', u.len);
    const seekTo = e => {
      const t = timeline(); if (!t) return;
      const r = u.bar.getBoundingClientRect();
      setRange(t, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * +t.max);
      tick();
    };
    u.seek.onpointerdown = e => { if (e.button) return; e.preventDefault(); host.focus(); u.seek.setPointerCapture(e.pointerId); seekTo(e); };
    u.seek.onpointermove = e => { if (u.seek.hasPointerCapture(e.pointerId)) seekTo(e); };

    const keys = {
      Space: 'toggle', Comma: 'back', ArrowLeft: 'back', Period: 'fwd', ArrowRight: 'fwd',
      KeyN: 'next', KeyP: 'prev', Minus: 'down', Equal: 'up',
      KeyG: 'disc', KeyE: 'bars', KeyI: 'image', KeyL: 'list',
      KeyS: 'shuffle', KeyR: 'repeat', Slash: 'search', KeyQ: 'close',
      Digit1: () => { if (!listOpen) act.list(); setTab('queue'); },
      Digit2: () => { if (!listOpen) act.list(); setTab('playlists'); },
      Digit3: () => { if (!listOpen) act.list(); setTab('lyrics'); },
      Digit4: () => { if (!listOpen) act.list(); setTab('tags'); },
    };
    host.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = root.activeElement?.localName;
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        if (e.key === 'Escape') host.focus();
        return;
      }
      const action = keys[e.code];
      if (action) {
        e.preventDefault();
        if (typeof action === 'function') action();
        else act[action]();
        tick();
      }
    });

    let drag = null;
    head.onpointerdown = e => {
      if (e.target.closest('button')) return;
      const r = host.getBoundingClientRect(); drag = { x: e.clientX - r.left, y: e.clientY - r.top };
      head.setPointerCapture(e.pointerId); e.preventDefault();
    };
    head.onpointermove = e => { if (drag) place(e.clientX - drag.x, e.clientY - drag.y); };
    head.onpointerup = () => { if (!drag) return; drag = null; const r = host.getBoundingClientRect(); store.set(POS, { x: r.left, y: r.top }); };
    addEventListener('resize', apply);
    document.documentElement.append(host);
    paint();
    apply();
    updateTabView();
    const initRaw = $('.music-player__title', site())?.textContent || '';
    if (initRaw) { lastRawTrack = initRaw; loadCoverForTrack(normKey(initRaw), true); }
  }

  function updateTabView() {
    if (!ui) return;
    for (const [k, b] of Object.entries(ui.tabBtns)) b.classList.toggle('on', k === tab);
    ui.paneQueue.classList.toggle('show', tab === 'queue');
    ui.panePlaylists.classList.toggle('show', tab === 'playlists');
    ui.paneLyrics.classList.toggle('show', tab === 'lyrics');
    ui.paneTags.classList.toggle('show', tab === 'tags');
    if (tab === 'playlists') renderPlaylistsPane();
    if (tab === 'tags' || tab === 'lyrics') syncTagInputs();
  }

  function updateOffsetLabel(key) {
    const off = trackMeta[key]?.lrcOffset || 0;
    put(ui.lrcOffsetLabel, `сдвиг: ${off > 0 ? '+' : ''}${off.toFixed(1)}с`);
  }

  function saveCurrentLyrics() {
    const raw = $('.music-player__title', site())?.textContent || '';
    if (!raw) return;
    const key = normKey(raw);
    trackMeta[key] = { ...(trackMeta[key] || {}), lrc: ui.lrcEditor.value };
    saveMeta();
    parsedLrcCache = { key: '', lines: [] };
  }

  async function syncTagInputs() {
    if (!ui) return;
    const raw = $('.music-player__title', site())?.textContent || '';
    if (!raw) return;
    const info = getTrackDisplay(raw);
    ui.tagTitle.value = info.title;
    ui.tagArtist.value = info.artist;
    ui.lrcEditor.value = info.meta.lrc || '';
    updateOffsetLabel(info.key);
    const hasCustomCover = coverCache.has(info.key) || !!(await idb.get(info.key));
    put(ui.tagInfo, `Оригинал: ${raw}\nОбложка трека: ${hasCustomCover ? 'установлена локально' : 'нет (используется общая)'}`);
  }

  function playTrackFromQueueByKey(targetKey, fallbackRaw) {
    const s = site();
    if (!s) return;
    if (!$('.music-player__queue', s)) siteButton('Показать очередь');
    setTimeout(() => {
      const rows = [...(site()?.querySelectorAll('.music-player__queue-row') || [])];
      const match = rows.find(li => normKey($('.music-player__queue-title', li)?.textContent || '') === targetKey);
      if (match) {
        click($('.music-player__queue-title', match));
      } else {
        put(ui.err, `Трек "${fallbackRaw}" не найден в текущей очереди сайта`);
      }
    }, 60);
  }

  function renderPlaylistsPane() {
    if (!ui) return;
    const names = Object.keys(playlists);
    if (!names.includes(activePlaylist)) activePlaylist = names[0] || '';
    ui.plSelect.replaceChildren(...(names.length
      ? names.map(n => { const o = el('option', '', `${n} (${playlists[n].tracks.length})`); o.value = n; o.selected = n === activePlaylist; return o; })
      : [el('option', '', '— нет плейлистов —')]));

    const pl = playlists[activePlaylist];
    put(ui.plStatus, pendingPlaylist ? `Активен плейлист: ${pendingPlaylist.name} [${pendingPlaylist.index + 1}/${playlists[pendingPlaylist.name]?.tracks.length || 0}]` : 'Локальные плейлисты (сохраняются в браузере)');
    if (!pl) { ui.plList.replaceChildren(); return; }

    ui.plList.replaceChildren(...pl.tracks.map((tr, idx) => {
      const disp = getTrackDisplay(tr.rawTitle);
      const isCur = pendingPlaylist?.name === activePlaylist && pendingPlaylist?.index === idx;
      const playBtn = el('button', 'title', disp.full, () => {
        pendingPlaylist = { name: activePlaylist, index: idx };
        playTrackFromQueueByKey(tr.key, tr.rawTitle);
        renderPlaylistsPane();
      });
      const delBtn = el('button', '', 'del', () => {
        pl.tracks.splice(idx, 1);
        savePlaylists();
        renderPlaylistsPane();
      });
      return box('item' + (isCur ? ' cur' : ''), el('span', '', (isCur ? '>' : ' ') + String(idx + 1).padStart(2)), playBtn, delBtn);
    }));
  }

  function place(x, y) {
    const h = ui.host, v = document.documentElement;
    h.style.left = Math.max(0, Math.min(x, v.clientWidth - h.offsetWidth)) + 'px';
    h.style.top = Math.max(0, Math.min(y, v.clientHeight - h.offsetHeight)) + 'px';
    h.style.bottom = 'auto';
  }
  function apply() {
    ui.host.classList.toggle('wide', listOpen && !mini);
    ui.host.classList.toggle('mini', mini);
    const p = store.get(POS);
    if (p && ui.host.style.display !== 'none') place(p.x, p.y);
  }

  const hide = new CSSStyleSheet(); hide.replaceSync('section.music-player{display:none!important}');
  function hideOriginal(on) {
    const rest = document.adoptedStyleSheets.filter(s => s !== hide);
    if (on === (rest.length !== document.adoptedStyleSheets.length)) return;
    document.adoptedStyleSheets = on ? [...rest, hide] : rest;
  }

  function renderList() {
    if (!listOpen || tab !== 'queue') return;
    const s = site();
    if (!$('.music-player__queue', s)) return siteButton('Показать очередь');
    const rows = [...s.querySelectorAll('.music-player__queue-row')].map((li, i) => {
      const rawTitle = $('.music-player__queue-title', li).textContent;
      const disp = getTrackDisplay(rawTitle);
      return {
        i, cur: li.classList.contains('is-current'),
        rawTitle, displayTitle: disp.full, key: disp.key,
        time: $('.music-player__queue-duration', li).textContent,
        actions: [...li.querySelectorAll('.music-player__queue-action')].map(b => b.getAttribute('aria-label')),
      };
    });
    const key = query + JSON.stringify(rows);
    if (key === listKey) return;
    listKey = key;
    const row = i => site()?.querySelectorAll('.music-player__queue-row')[i];
    ui.list.replaceChildren(...rows.filter(r => r.displayTitle.toLowerCase().includes(query) || r.rawTitle.toLowerCase().includes(query)).map(r => {
      const play = () => { pendingPlaylist = null; click($('.music-player__queue-title', row(r.i))); };
      const addToPl = el('button', '', '+pl', () => {
        const targetPl = activePlaylist || 'Мой плейлист';
        if (!playlists[targetPl]) playlists[targetPl] = { tracks: [] };
        activePlaylist = targetPl;
        if (!playlists[targetPl].tracks.some(t => t.key === r.key)) {
          playlists[targetPl].tracks.push({ key: r.key, rawTitle: r.rawTitle });
          savePlaylists();
        }
      });
      addToPl.title = `Добавить в плейлист "${activePlaylist || 'Мой плейлист'}"`;
      const item = box('item' + (r.cur ? ' cur' : ''), el('span', '', (r.cur ? '>' : ' ') + String(r.i + 1).padStart(3)),
        el('button', 'title', r.displayTitle, play), el('span', '', r.time.padStart(5)), addToPl);
      r.actions.forEach((label, k) => {
        const b = el('button', '', k === 0 ? 'save' : label.startsWith('Убрать') ? 'del' : 'add',
          () => click(row(r.i)?.querySelectorAll('.music-player__queue-action')[k]));
        b.title = label; item.append(b);
      });
      return item;
    }));
  }

  let parsedLrcCache = { key: '', raw: '', lines: [] }, lastActiveLrcIdx = -1;
  function renderLyrics(trackKey, rawLrc, nowSec, offsetSec) {
    if (!listOpen || tab !== 'lyrics' || !ui.lrcEditor.hidden) return;
    if (parsedLrcCache.key !== trackKey || parsedLrcCache.raw !== (rawLrc || '')) {
      parsedLrcCache = { key: trackKey, raw: rawLrc || '', lines: parseLrc(rawLrc) };
      lastActiveLrcIdx = -1;
      if (!parsedLrcCache.lines.length) {
        ui.lrcView.replaceChildren(el('div', 'muted', 'Для этого трека текст ещё не добавлен.\nНажмите [редактировать LRC], вставьте текст с таймкодами [мм:сс.мс] или без них.'));
        return;
      }
      ui.lrcView.replaceChildren(...parsedLrcCache.lines.map((ln, idx) => {
        const d = el('div', 'lrc-line', ln.text, () => {
          if (ln.time != null && timeline()) {
            setRange(timeline(), Math.max(0, ln.time - offsetSec));
          }
        });
        d.dataset.idx = idx;
        return d;
      }));
    }
    const lines = parsedLrcCache.lines;
    if (!lines.length) return;
    const t = nowSec + offsetSec;
    let activeIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time != null && lines[i].time <= t) activeIdx = i;
    }
    if (activeIdx !== lastActiveLrcIdx) {
      lastActiveLrcIdx = activeIdx;
      const nodes = ui.lrcView.children;
      for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('cur', i === activeIdx);
      if (activeIdx >= 0 && nodes[activeIdx]) {
        nodes[activeIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  const RATE = 22050, N = 1024;
  async function loadPcm(src) {
    pcmFor = src; pcm = null; pcmError = '';
    try {
      const res = await fetch(src, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.arrayBuffer();
      if (src !== pcmFor) return;
      const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
      if (src === pcmFor) pcm = decoded.getChannelData(0);
    } catch (e) {
      if (src === pcmFor) pcmError = e.name === 'TypeError' ? 'сервер не даёт прочитать файл' : 'ошибка: ' + e.message;
    }
  }
  function spectrum(start) {
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N; i++) re[i] = (pcm[start + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j |= bit;
      if (i < j) [re[i], re[j]] = [re[j], re[i]];
    }
    for (let len = 2; len <= N; len *= 2) {
      for (let i = 0; i < N; i += len) {
        for (let k = 0; k < len / 2; k++) {
          const w = -2 * Math.PI * k / len, c = Math.cos(w), d = Math.sin(w), a = i + k, b = a + len / 2;
          const x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
          re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
    }
    return Array.from({ length: 18 }, (_, band) => {
      const lo = Math.floor(2 * 220 ** (band / 18)), hi = Math.max(lo + 1, Math.floor(2 * 220 ** ((band + 1) / 18)));
      let max = 0;
      for (let i = lo; i < hi; i++) max = Math.max(max, Math.hypot(re[i], im[i]));
      return Math.max(0, Math.min(1, (20 * Math.log10(max / (N / 4) + 1e-9) + 60) / 55));
    });
  }
  function drawBars(playing) {
    const message = t => put(ui.art, '\n\n\n\n' + t);
    if (!audio?.currentSrc) return message('      нажмите паузу и снова play');
    if (audio.currentSrc !== pcmFor) loadPcm(audio.currentSrc);
    if (pcmError) return message('  ' + pcmError);
    if (!pcm) return message('          загружаю трек...');
    const next = playing ? spectrum(Math.floor(audio.currentTime * RATE)) : [];
    levels = levels.map((v, i) => Math.max(next[i] || 0, v - 0.12));
    let out = '';
    for (let y = 14; y >= 0; y--) { out += levels.map(v => v * 15 > y ? '# ' : '  ').join('') + '\n'; }
    put(ui.art, out);
  }

  function drawArt(playing) {
    if (art !== 'video' && video) video.pause();
    if (art === 'image') return drawImage(playing);
    ui.stage.classList.remove('show'); ui.art.hidden = false;
    if (art === 'video') return drawVideo(playing);
    if (art === 'bars') return drawBars(playing);
    if (playing) frame++;
    let out = '';
    for (let y = -7; y <= 7; y++) {
      for (let x = -15; x <= 15; x++) {
        const r = Math.hypot(x / 2, y), a = Math.atan2(y, x / 2) - frame * 0.25;
        out += r > 7.3 ? ' ' : r < 0.8 ? 'o' : r < 2.6 ? '#' : Math.cos(2 * a) > 0.8 ? '!' : Math.round(r) % 2 ? ':' : '.';
      }
      out += '\n';
    }
    put(ui.art, out);
  }

  let autoAdvanceLock = false;
  function tick() {
    const s = site();
    if (!s || original) { if (ui) ui.host.style.display = 'none'; hideOriginal(false); return; }
    if (!ui) build();
    if (!ui.host.isConnected) document.documentElement.append(ui.host);
    if (ui.host.style.display === 'none') { ui.host.style.display = ''; apply(); }
    hideOriginal(true);
    if (s.classList.contains('music-player--compact')) siteButton('Развернуть плеер');

    const rawFull = $('.music-player__title', s)?.textContent || '';
    const disp = getTrackDisplay(rawFull);

    // При смене трека или появлении названия подгружаем его индивидуальную обложку
    if (rawFull && (rawFull !== lastRawTrack || activeCoverForKey !== disp.key)) {
      lastRawTrack = rawFull;
      loadCoverForTrack(disp.key);
      if (tab === 'tags' || tab === 'lyrics') syncTagInputs();
    }

    put(ui.title, disp.full); ui.title.title = disp.full;
    put(ui.artist, disp.artist);
    put(ui.name, disp.title);

    const main = controls('.music-player__play--main'), playing = main?.getAttribute('aria-label') === 'Пауза';
    put(ui.play, main?.disabled ? '..' : playing ? '||' : '|>');
    ui.shuffle.classList.toggle('on', controls('[aria-label="Перемешивание"]')?.getAttribute('aria-pressed') === 'true');
    const rep = controls('.music-player__repeat')?.getAttribute('aria-label') || '';
    ui.repeat.classList.toggle('on', rep !== 'Повтор выключен');
    put(ui.repeat, rep === 'Повтор текущего трека' ? 'rep1' : 'rep');
    put(ui.lib, (controls('.music-player__library')?.getAttribute('aria-label') || '').startsWith('Убрать') ? '-lib' : '+lib');
    put(ui.vol, `<)) ${Math.round((volume()?.value || 0) * 100)}%`);
    const t = timeline(), now = +t?.value || 0, len = +t?.max || 0, pos = len ? Math.round(now / len * 25) : 0;
    put(ui.now, fmt(now)); put(ui.bar, '='.repeat(pos) + 'o' + '-'.repeat(25 - pos)); put(ui.len, fmt(len));
    put(ui.err, $('.music-player__error', s)?.textContent || '');

    if (pendingPlaylist && len > 2 && now >= len - 0.35 && !autoAdvanceLock) {
      autoAdvanceLock = true;
      act.next();
      setTimeout(() => { autoAdvanceLock = false; }, 1500);
    }

    renderList();
    renderLyrics(disp.key, disp.meta.lrc, audio?.currentSrc ? audio.currentTime : now, disp.meta.lrcOffset || 0);
    drawArt(playing);
  }
  addEventListener('keydown', e => {
    if (e.altKey && e.shiftKey && e.code === 'KeyR') original = !original;
  });
  setInterval(tick, 80);
})();
