// ==UserScript==
// @name         Bubble TUI Player
// @version      0.6.0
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

  let ui = null, listOpen = !!store.get(LIST), mini = false, original = false, query = '', art = 'disc', frame = 0, listKey = '';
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
      const bmp = await createImageBitmap(blob);
      const side = Math.min(bmp.width, bmp.height), c = newCanvas(192, 192);    // квадрат из середины
      c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 192, 192);
      pic = c; picError = '';
      if (save) { store.set(PIC, c.toDataURL('image/png')); art = 'image'; }
      renderPicture();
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
  function renderPicture() {
    // символы: 25 x 15 знакомест дают почти квадрат
    const small = newCanvas(25, 15), sg = small.getContext('2d', { willReadFrequently: true });
    sg.drawImage(pic, 0, 0, 25, 15);
    const a = sg.getImageData(0, 0, 25, 15).data, ramp = ' .:-=+*%#@';
    picText = '';
    for (let i = 0; i < a.length; i += 4) {
      const light = (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) * a[i + 3] / 255;
      picText += ramp[Math.round(light / 255 * (ramp.length - 1))];
      if ((i / 4) % 25 === 24) picText += '\n';
    }
    // коробка: мало пикселей, мало цветов и узор дизеринга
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
    if (!asBox) put(ui.art, empty ? '\n\n\n\n    ' + (picError || 'выберите картинку в [*]')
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
    const head = box('head', u.title, btn('[*]', 'setup', 'Цвета и прозрачность'), btn('[_]', 'mini', 'Свернуть'), btn('[≡]', 'list', 'Список треков'), btn('[x]', 'close', 'Закрыть плеер'));
    const left = box('left', box('row', btn('g:диск', 'disc'), btn('e:столбики', 'bars'), btn('i:фото', 'image', 'Своя картинка')), u.art, u.stage = caseBox(),
      box('name', u.artist, u.name),
      box('row', btn('-10', 'back'), btn('|<', 'prev'), u.play, btn('>|', 'next'), btn('+10', 'fwd')),
      box('row', u.shuffle, u.repeat, u.lib, btn('save', 'download', 'Скачать трек')),
      box('row', btn('--', 'down'), btn('++', 'up'), u.vol), u.seek, u.err);
    u.search.placeholder = '/ поиск в списке...';
    u.search.oninput = () => { query = u.search.value.toLowerCase(); tick(); };
    root.append(head, settings(), box('main', left, box('right', u.search, u.list)),
      box('foot', el('span', '', 'space пауза  <> 10с  n/p трек  l список')));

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
      Minus: 'down', Equal: 'up', KeyG: 'disc', KeyE: 'bars', KeyI: 'image', KeyL: 'list', KeyS: 'shuffle', KeyR: 'repeat', Slash: 'search', KeyQ: 'close' };
    host.addEventListener('keydown', e => {          // по e.code работает и в русской раскладке
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (root.activeElement?.localName === 'input') { if (e.key === 'Escape') host.focus(); return; }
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

  function renderList() {
    if (!listOpen) return;
    const s = site();
    if (!$('.music-player__queue', s)) return siteButton('Показать очередь');   // сайт строит очередь, только когда она открыта
    const rows = [...s.querySelectorAll('.music-player__queue-row')].map((li, i) => ({
      i, cur: li.classList.contains('is-current'),
      title: $('.music-player__queue-title', li).textContent,
      time: $('.music-player__queue-duration', li).textContent,
      actions: [...li.querySelectorAll('.music-player__queue-action')].map(b => b.getAttribute('aria-label')),
    }));
    const key = query + JSON.stringify(rows);
    if (key === listKey) return;
    listKey = key;
    const row = i => site()?.querySelectorAll('.music-player__queue-row')[i];
    ui.list.replaceChildren(...rows.filter(r => r.title.toLowerCase().includes(query)).map(r => {
      const play = () => click($('.music-player__queue-title', row(r.i)));
      const item = box('item' + (r.cur ? ' cur' : ''), el('span', '', (r.cur ? '>' : ' ') + String(r.i + 1).padStart(3)),
        el('button', 'title', r.title, play), el('span', '', r.time.padStart(5)));
      r.actions.forEach((label, k) => {
        const b = el('button', '', k === 0 ? 'save' : label.startsWith('Убрать') ? 'del' : 'add',
          () => click(row(r.i)?.querySelectorAll('.music-player__queue-action')[k]));
        b.title = label; item.append(b);
      });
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
    if (art !== 'video' && video) video.pause();
    if (art === 'image') return drawImage(playing);
    ui.stage.classList.remove('show'); ui.art.hidden = false;
    if (art === 'video') return drawVideo(playing);
    if (art === 'bars') return drawBars(playing);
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
    put(ui.title, full); ui.title.title = full;
    put(ui.artist, cut < 0 ? '' : full.slice(0, cut));
    put(ui.name, cut < 0 ? full : full.slice(cut + 3));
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
// @version      0.5.1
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

  let ui = null, listOpen = !!store.get(LIST), mini = false, original = false, query = '', art = 'disc', frame = 0, listKey = '';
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
    disc: () => { art = 'disc'; }, bars: () => { art = 'bars'; },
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
    return box('settings', field('bg', 'color', 'фон'), field('fg', 'color', 'символы'),
      field('alpha', 'range', 'непрозрачность', { min: 0, max: 100, step: 5 }), ui.percent,
      el('button', '', 'сброс', () => { theme = { ...DEFAULTS }; store.set(THEME, theme); paint(); }), rofl, file);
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
    const head = box('head', u.title, btn('[*]', 'setup', 'Цвета и прозрачность'), btn('[_]', 'mini', 'Свернуть'), btn('[≡]', 'list', 'Список треков'), btn('[x]', 'close', 'Закрыть плеер'));
    const left = box('left', box('row', btn('g:диск', 'disc'), btn('e:столбики', 'bars')), u.art,
      box('name', u.artist, u.name),
      box('row', btn('-10', 'back'), btn('|<', 'prev'), u.play, btn('>|', 'next'), btn('+10', 'fwd')),
      box('row', u.shuffle, u.repeat, u.lib, btn('save', 'download', 'Скачать трек')),
      box('row', btn('--', 'down'), btn('++', 'up'), u.vol), u.seek, u.err);
    u.search.placeholder = '/ поиск в списке...';
    u.search.oninput = () => { query = u.search.value.toLowerCase(); tick(); };
    root.append(head, settings(), box('main', left, box('right', u.search, u.list)),
      box('foot', el('span', '', 'space пауза  <> 10с  n/p трек  l список')));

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
      Minus: 'down', Equal: 'up', KeyG: 'disc', KeyE: 'bars', KeyL: 'list', KeyS: 'shuffle', KeyR: 'repeat', Slash: 'search', KeyQ: 'close' };
    host.addEventListener('keydown', e => {          // по e.code работает и в русской раскладке
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (root.activeElement?.localName === 'input') { if (e.key === 'Escape') host.focus(); return; }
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

  function renderList() {
    if (!listOpen) return;
    const s = site();
    if (!$('.music-player__queue', s)) return siteButton('Показать очередь');   // сайт строит очередь, только когда она открыта
    const rows = [...s.querySelectorAll('.music-player__queue-row')].map((li, i) => ({
      i, cur: li.classList.contains('is-current'),
      title: $('.music-player__queue-title', li).textContent,
      time: $('.music-player__queue-duration', li).textContent,
      actions: [...li.querySelectorAll('.music-player__queue-action')].map(b => b.getAttribute('aria-label')),
    }));
    const key = query + JSON.stringify(rows);
    if (key === listKey) return;
    listKey = key;
    const row = i => site()?.querySelectorAll('.music-player__queue-row')[i];
    ui.list.replaceChildren(...rows.filter(r => r.title.toLowerCase().includes(query)).map(r => {
      const play = () => click($('.music-player__queue-title', row(r.i)));
      const item = box('item' + (r.cur ? ' cur' : ''), el('span', '', (r.cur ? '>' : ' ') + String(r.i + 1).padStart(3)),
        el('button', 'title', r.title, play), el('span', '', r.time.padStart(5)));
      r.actions.forEach((label, k) => {
        const b = el('button', '', k === 0 ? 'save' : label.startsWith('Убрать') ? 'del' : 'add',
          () => click(row(r.i)?.querySelectorAll('.music-player__queue-action')[k]));
        b.title = label; item.append(b);
      });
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
    if (art !== 'video' && video) video.pause();
    if (art === 'video') return drawVideo(playing);
    if (art === 'bars') return drawBars(playing);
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
    put(ui.title, full); ui.title.title = full;
    put(ui.artist, cut < 0 ? '' : full.slice(0, cut));
    put(ui.name, cut < 0 ? full : full.slice(cut + 3));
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
    renderList();
    drawArt(playing);
  }
  addEventListener('keydown', e => {   // Alt+Shift+R — переключиться на старый плеер и обратно
    if (e.altKey && e.shiftKey && e.code === 'KeyR') original = !original;
  });
  setInterval(tick, 80);
})();
