/* ログインラボ — 講義モード（読み上げ・自動スクロール・自動操作）
 * 台本は lecture-script.js。画面の部品との接続は app.js の window.Lab。
 * 鍵交換ラボの講義モードと同じ作り。教材ごとに違うもの（読みの辞書など）は台本側に置く。 */
(function () {
  'use strict';
  const lab = window.Lab;
  if (!lab || !window.LabScript) return;
  const $ = (id) => document.getElementById(id);
  const q1 = (sel) => document.querySelector(sel);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const root = document.documentElement, scroller = $('scroller'), main = q1('main');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ================================================================ 設定
  const STORE = 'loginlab-lecture';
  const DEFAULTS = { voice: '', rate: 1.2, pitch: 1, volume: 1, mute: false, zoom: true, dim: true };
  let cfg = Object.assign({}, DEFAULTS), saved = null; // saved = { id, i }：前回の位置
  try { const d = JSON.parse(localStorage.getItem(STORE) || '{}'); Object.assign(cfg, d.cfg); saved = d.pos || null; } catch (e) {}
  const RATES = [0.9, 1, 1.1, 1.2, 1.3, 1.4]; // これより速いと、声によっては音がつぶれる
  cfg.rate = clamp(+cfg.rate || DEFAULTS.rate, RATES[0], RATES[RATES.length - 1]);
  const store = () => { try { localStorage.setItem(STORE, JSON.stringify({ cfg, pos: saved })); } catch (e) {} };

  // ================================================================ 台本
  const SECTIONS = window.LabScript(lab);
  const FLAT = [], LAST = SECTIONS[SECTIONS.length - 1].ch; // LAST：「まとめ」の章
  SECTIONS.forEach((sec) => { sec.start = FLAT.length; sec.beats.forEach((b, i) => FLAT.push({ sec, b, i })); });

  // ================================================================ 状態
  let mode = 'self';          // self / auto / manual
  let state = 'off';          // off / ready / playing / paused / ended
  let pos = 0, chunk = 0;     // 何番目の説明の、何文目か
  let ready = null;           // 画面の準備ができているセクション
  let replay = false;         // 画面が台本とずれたので、次に再生するとき操作をやり直す
  let doing = false;          // 自動操作の途中
  let used = [];              // 今の説明の間に、本人が触った部品
  let begun = false;
  const env = { get manual() { return mode === 'manual'; }, get narrow() { return isNarrow(); } };
  const isNarrow = () => scroller.clientWidth < 700;

  // ---------- 中断できる待ち ----------
  const ABORT = { abort: true };
  const aborts = new Set();
  let token = 0;
  const debug = { speed: 1 }; // 動作確認用：待ち時間を縮める
  function abortable(tk, start) {
    return new Promise((res, rej) => {
      if (tk !== token) { rej(ABORT); return; }
      let cleanup, settled = false;
      const end = (f, v) => { if (settled) return; settled = true; aborts.delete(ab); if (cleanup) cleanup(); f(v); };
      const ab = () => end(rej, ABORT);
      aborts.add(ab);
      cleanup = start((v) => end(res, v));
      if (settled && cleanup) cleanup();
    });
  }
  const wait = (tk, ms) => abortable(tk, (done) => { const t = setTimeout(done, ms / debug.speed); return () => clearTimeout(t); });
  function until(tk, fn, limit) {
    return abortable(tk, (done) => {
      const t0 = performance.now();
      const t = setInterval(() => { if (fn() || (limit && performance.now() - t0 > limit)) done(); }, 60);
      return () => clearInterval(t);
    });
  }
  function halt() {
    token++;
    [...aborts].forEach((f) => f());
    if (synth) synth.cancel();
    if (doing) { replay = true; doing = false; }
    pointer.classList.remove('on');
    endCountdown();
    setActions(null);
  }

  // ================================================================ 音声
  const synth = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window ? window.speechSynthesis : null;
  // 性別は標準の仕様では取得できないので、よくある声の名前から判断する（前にあるものほど優先）
  const FEMALE = ['nanami', '七海', 'google', 'kyoko', 'o-ren', 'oren', 'haruka', 'ayumi', 'sayaka', 'shiori', 'mayu', 'aoi', 'flo', 'sandy', 'shelley', 'jp-x-htm', 'jp-x-jab', 'grandma', 'female', '女'];
  const MALE = ['keita', '圭太', 'naoki', 'daichi', 'ichiro', 'otoya', 'hattori', 'eddy', 'reed', 'rocko', 'grandpa', 'jp-x-jac', 'jp-x-jad'];
  let voices = [], badVoices = new Set();
  const nameOf = (v) => (v.name + ' ' + v.voiceURI).toLowerCase();
  const femaleRank = (v) => FEMALE.findIndex((n) => nameOf(v).includes(n));
  const gender = (v) => (MALE.some((n) => nameOf(v).includes(n)) ? '男性' : femaleRank(v) >= 0 ? '女性' : '');
  function loadVoices() {
    if (!synth) return;
    const score = (v) => (gender(v) === '女性' ? femaleRank(v) : gender(v) === '' ? 50 : 100);
    voices = synth.getVoices().filter((v) => /^ja([-_]|$)/i.test(v.lang)).sort((a, b) => score(a) - score(b));
    renderVoices();
  }
  function currentVoice() {
    const ok = voices.filter((v) => !badVoices.has(v.voiceURI) && (v.localService || navigator.onLine !== false));
    return ok.find((v) => v.voiceURI === cfg.voice) || ok[0] || null;
  }
  const canSpeak = () => !!synth && !!currentVoice();
  if (synth) { synth.addEventListener ? synth.addEventListener('voiceschanged', loadVoices) : (synth.onvoiceschanged = loadVoices); }

  // 読み間違えやすい語の読み。台本の {表示|よみ} が優先される。教材ごとの語は台本の LabScript.read に足す
  const READ = Object.assign({
    'HTTPS': 'エイチティーティーピーエス', 'HTTP': 'エイチティーティーピー', 'ID': 'アイディー', 'URL': 'ユーアールエル', 'PC': 'ピーシー',
    '1桁': 'ひとけた', '2桁': 'ふたけた', '1つ': 'ひとつ', '2つ': 'ふたつ', '3つ': 'みっつ', '4つ': 'よっつ', '5つ': 'いつつ', '6つ': 'むっつ', '8つ': 'やっつ',
    '1人': 'ひとり', '2人': 'ふたり', '1日': 'イチニチ', '1行': 'イチギョウ', '第0章': 'ダイゼロショウ', '今日': 'キョウ', '明日': 'アス', '・': '、',
  }, window.LabScript.read);
  const LETTER = { a: 'エー', b: 'ビー', c: 'シー', d: 'ディー', e: 'イー', g: 'ジー', k: 'ケー', m: 'エム', n: 'エヌ', p: 'ピー', q: 'キュー', r: 'アール', x: 'エックス' };
  const READ_RE = new RegExp(Object.keys(READ).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + '|[A-Za-z]+', 'g');
  const plain = (s) => s.replace(/\{([^|}]*)\|([^}]*)\}/g, '$1');
  // 数字は、声によって日付などと間違えられる（1.3 → 1月3日）ので、カナにして渡す。「3回」「2048ビット」のように単位が続くものはそのまま
  const DIGIT = ['ゼロ', 'イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク', 'ナナ', 'ハチ', 'キュウ'];
  const LONG = Object.assign([...DIGIT], { 2: 'ニー', 5: 'ゴー' });
  const PLACE = [['', 'セン', 'ニセン', 'サンゼン', 'ヨンセン', 'ゴセン', 'ロクセン', 'ナナセン', 'ハッセン', 'キュウセン'],
    ['', 'ヒャク', 'ニヒャク', 'サンビャク', 'ヨンヒャク', 'ゴヒャク', 'ロッピャク', 'ナナヒャク', 'ハッピャク', 'キュウヒャク'],
    ['', 'ジュウ', 'ニジュウ', 'サンジュウ', 'ヨンジュウ', 'ゴジュウ', 'ロクジュウ', 'ナナジュウ', 'ハチジュウ', 'キュウジュウ'], ['', ...DIGIT.slice(1)]];
  const kanaInt = (n) => (+n > 9999 ? n : +n === 0 ? 'ゼロ' : [...n.padStart(4, '0').slice(-4)].map((d, i) => PLACE[i][d]).join(''));
  const kanaDec = (w, a, b) => (a === '1' ? 'イッ' : a === '8' ? 'ハッ' : a.length === 1 ? LONG[a] : kanaInt(a)) + 'テン' + [...b].map((d) => LONG[d]).join('');
  const symbols = (t) => t.replace(/（/g, '、').replace(/）/g, '').replace(/(\d)\/(?=\d)/g, '$1と').replace(/(\d)-(?=\d)/g, '$1の').replace(/([A-Za-z])-(?=\d)/g, '$1 ');
  const numbers = (t) => t.replace(/(\d+)\.(\d+)/g, kanaDec).replace(/\d+(?!\d|[一-龠]|ビット|ミリ|つ)/g, kanaInt);
  const lone = (t) => t.replace(/(^|[^一-龠々])(数|値|札)(?![一-龠々えか])/g, (w, a, k) => a + { 数: 'カズ', 値: 'アタイ', 札: 'フダ' }[k]);
  const reading = (s) => s.split(/(\{[^}]*\})/).map((t) => {
    const m = /^\{([^|]*)\|(.*)\}$/.exec(t);
    if (m) return m[2];
    return lone(numbers(symbols(t).replace(READ_RE, (w, at, whole) => {
      if (READ[w]) return /^\d/.test(w) && /[\d.]/.test(whole[at - 1] || '') ? w : READ[w];
      return (w.length === 1 && LETTER[w.toLowerCase()]) || w;
    })));
  }).join('');

  // 文ごとに区切る。止めたときは、その文の頭から再開する
  function sentences(text) {
    const out = []; let cur = '', depth = 0;
    for (const ch of text) {
      cur += ch;
      if (ch === '「') depth++; else if (ch === '」') depth--;
      if (depth <= 0 && /[。！？]/.test(ch)) { out.push(cur); cur = ''; }
    }
    if (cur.trim()) out.push(cur);
    return out;
  }
  const seconds = (text) => plain(text).length / (4.6 * cfg.rate);

  let keep = null; // 読み上げ中のオブジェクト（Chromeで途中解放されるのを防ぐ）
  function utter(text) {
    const u = new SpeechSynthesisUtterance(reading(text)), v = currentVoice();
    u.lang = 'ja-JP'; if (v) u.voice = v;
    u.rate = cfg.rate; u.pitch = cfg.pitch; u.volume = cfg.volume;
    keep = u;
    return u;
  }
  // iPhoneなどは、ボタンを押した瞬間に一度しゃべらせておかないと、以降の読み上げが許可されない
  let unlocked = false;
  function unlock() {
    if (unlocked || !synth) return;
    unlocked = true;
    const u = new SpeechSynthesisUtterance('、'); u.volume = 0; u.lang = 'ja-JP'; synth.speak(u);
  }

  async function speak(tk, text) {
    setCaption(plain(text));
    if (cfg.mute || !canSpeak()) { await wait(tk, seconds(text) * 1000 + 500); return; }
    if (synth.speaking || synth.pending) { synth.cancel(); await wait(tk, 60); }
    const result = await abortable(tk, (done) => {
      const u = utter(text), t0 = performance.now(), limit = seconds(text) * 1000 * 2.5 + 8000;
      let started = false;
      u.onstart = () => { started = true; };
      // 音を出せない環境では、始まらないまま一瞬で「終わった」と返ってくることがある
      u.onend = () => done(!started && performance.now() - t0 < 200 && text.length > 4 ? 'error' : 'ok');
      u.onerror = (e) => done(e.error === 'not-allowed' ? 'blocked' : 'error');
      synth.speak(u);
      // 終了の合図が来ないブラウザ対策
      const t = setInterval(() => {
        const dt = performance.now() - t0;
        if (!started && !synth.speaking && dt > 6000) done('error');
        else if (dt > limit) done(started ? 'ok' : 'error');
      }, 500);
      return () => { clearInterval(t); u.onend = u.onerror = u.onstart = null; };
    });
    if (result === 'ok') return;
    synth.cancel();
    if (document.hidden) { pause('画面が隠れて音声が止まったため、一時停止しました。▶ で続きから再開できます。'); throw ABORT; }
    if (result === 'blocked') { pause('ブラウザが音声の再生を止めました。もう一度 ▶ を押してください。'); throw ABORT; }
    // その声が使えない（通信が必要な声など）ときは、別の声に切り替えて言い直す
    const v = currentVoice();
    if (v) badVoices.add(v.voiceURI);
    renderVoices();
    toast(canSpeak() ? '声を再生できなかったため、別の声に切り替えました。' : '音声を再生できないため、字幕だけで進めます。');
    await speak(tk, text);
  }

  // ================================================================ 表示：枠・指さし・スクロール・拡大縮小
  const layer = document.createElement('div');
  layer.className = 'lec-layer'; layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = '<div class="lec-ring"><span class="lec-tag"></span></div><div class="lec-pointer">👆</div>';
  scroller.appendChild(layer);
  const ring = layer.firstChild, tag = ring.firstChild, pointer = layer.lastChild;
  let focusSel = null, userScrolled = false;

  // 拡大縮小した要素の位置を正しく取れるブラウザだけで、自動の拡大縮小を使う
  const ZOOM_OK = (() => {
    const o = document.createElement('div'), i = document.createElement('div');
    o.style.cssText = 'position:absolute;visibility:hidden;zoom:2'; i.style.cssText = 'width:50px;height:1px';
    o.appendChild(i); document.body.appendChild(o);
    const ok = Math.abs(i.getBoundingClientRect().width - 100) < 1;
    o.remove(); return ok;
  })();
  let zoom = 1;
  function setZoom(z) {
    z = Math.round(z * 100) / 100;
    if (z === zoom) return;
    zoom = z; main.style.zoom = z === 1 ? '' : String(z);
  }

  // 見えている範囲。広い画面では #scroller の中が、狭い画面ではページ自体がスクロールする（style.css の @media と同じ条件）
  // 位置はどちらも「本文の先頭からの距離」で表す
  const paged = window.matchMedia('(max-width: 700px), (max-height: 500px)');
  const topbar = $('topbar');
  const view = {
    get origin() { return scroller.getBoundingClientRect().top - (paged.matches ? 0 : scroller.scrollTop); },
    get edge() { return paged.matches ? topbar.offsetHeight : scroller.getBoundingClientRect().top; },
    get top() { return this.edge - this.origin; },
    get height() { return paged.matches ? window.innerHeight - topbar.offsetHeight - $('lecBar').offsetHeight : scroller.clientHeight; },
    clamp(top) {
      if (!paged.matches) return clamp(top, 0, scroller.scrollHeight - scroller.clientHeight);
      const min = this.top - window.scrollY;
      return clamp(top, min, min + Math.max(0, root.scrollHeight - window.innerHeight));
    },
    scrollTo(top, behavior) {
      if (paged.matches) window.scrollTo({ top: window.scrollY + top - this.top, behavior });
      else scroller.scrollTo({ top, behavior });
    },
  };

  // セレクタに当たる要素のうち、枠で囲むもの。閉じた折り畳みの中は、見えなくても位置を持つので除く。
  // 折り畳みの中と外の両方に当たったら、本文（外）だけを囲む
  function targets(sel) {
    const fold = (el) => { const d = el.parentElement && el.parentElement.closest('details'); return d && !el.closest('summary') ? d : null; };
    const shut = (el) => { for (let d = fold(el); d; d = fold(d)) if (!d.open) return true; return false; };
    const seen = [...document.querySelectorAll(sel)].filter((el) => { const c = el.getBoundingClientRect(); return (c.width || c.height) && !shut(el); });
    const body = seen.filter((el) => !fold(el));
    return body.length ? body : seen;
  }
  // セレクタに当たる要素全体を囲む四角（スクロール領域の中での位置）
  function rectOf(sel) {
    let r = null;
    targets(sel).forEach((el) => {
      const c = el.getBoundingClientRect();
      r = r ? { l: Math.min(r.l, c.left), t: Math.min(r.t, c.top), r: Math.max(r.r, c.right), b: Math.max(r.b, c.bottom) } : { l: c.left, t: c.top, r: c.right, b: c.bottom };
    });
    if (!r) return null;
    const s = scroller.getBoundingClientRect(), x = s.left + scroller.clientLeft, y = view.origin;
    return { left: Math.max(0, r.l - x), top: r.t - y, width: Math.min(r.r - x, scroller.clientWidth) - Math.max(0, r.l - x), height: r.b - r.t };
  }
  const sig = (r) => [r.left, r.top, r.width, r.height].map(Math.round).join();
  let lastSig = '', layerKey = '';
  // 枠や指の層を本文と同じ高さに切り取る（前の章の位置に残った指などが、スクロール範囲を広げないように）
  function fitLayer() {
    const key = main.getBoundingClientRect().height + '/' + scroller.clientHeight;
    if (key === layerKey) return;
    layerKey = key;
    layer.style.height = '0'; layer.style.height = scroller.scrollHeight + 'px';
  }
  function drawRing() {
    if (state !== 'off') fitLayer();
    const r = focusSel && state !== 'off' ? rectOf(focusSel) : null;
    ring.classList.toggle('on', !!r);
    let away = false;
    if (r) {
      const p = 6;
      if (sig(r) !== lastSig) {
        lastSig = sig(r);
        const left = Math.max(2, r.left - p), right = Math.min(scroller.clientWidth - 2, r.left + r.width + p);
        ring.style.cssText = `left:${left}px;top:${r.top - p}px;width:${right - left}px;height:${r.height + p * 2}px`;
        ring.classList.toggle('low', r.top < 30);
      }
      away = r.top + r.height < view.top + 20 || r.top > view.top + view.height - 20;
    }
    $('lecFollow').hidden = !away;
  }
  setInterval(() => { if (state !== 'off') drawRing(); }, 80);

  function fits(sel) { const r = rectOf(sel); return !r || r.height + 24 <= view.height; }
  // part: 0〜1。入りきらない大きさのとき、説明の進み具合に合わせて上から下へ動かす
  function reveal(sel, part) {
    const r = rectOf(sel); if (!r) return;
    const h = view.height, room = r.height + 40 - h;
    let top = room > 0 ? r.top - 28 + room * (part || 0) : r.top - Math.max(28, (h - r.height) * 0.4);
    top = view.clamp(top);
    if (Math.abs(top - view.top) < 4) return;
    scrollTo(top);
  }
  function scrollTo(top) { view.scrollTo(top, reduced.matches || document.hidden || debug.speed > 1 ? 'auto' : 'smooth'); }
  function focus(sel, label) {
    if (sel !== focusSel) { focusSel = sel; userScrolled = false; }
    tag.textContent = label || 'いまここ';
    ring.classList.toggle('turn', !!label);
    if (!rectOf(sel)) { console.warn('[講義] 説明する場所が見つかりません:', sel); return; }
    if (cfg.zoom && ZOOM_OK && !fits(sel)) setZoom(clamp(zoom * (view.height - 44) / rectOf(sel).height, isNarrow() ? 0.85 : 0.7, zoom));
    drawRing(); reveal(sel, 0);
    // 狭い画面で入りきらないときの案内
    const cut = !fits(sel) || targets(sel).some((el) => { const t = el.closest('.table-scroll') || el.querySelector('.table-scroll'); return t && t.scrollWidth > t.clientWidth + 4; });
    $('lecBar').classList.toggle('cut', cut);
  }
  // セクション全体で見やすい倍率を決める（説明のたびに倍率が変わると見づらいため）
  function fitSection(sec) {
    if (!cfg.zoom || !ZOOM_OK) { setZoom(1); return; }
    const base = isNarrow() ? 1 : clamp(scroller.clientWidth / 980, 1, 1.35);
    const tallest = Math.max(1, ...sec.beats.map((b) => { const r = rectOf(b.at); return r ? r.height / zoom : 0; }));
    setZoom(clamp((view.height - 44) / tallest, Math.min(base, 0.9), base));
  }
  ['wheel', 'touchmove'].forEach((ev) => scroller.addEventListener(ev, () => { userScrolled = true; }, { passive: true }));
  scroller.addEventListener('pointerdown', (e) => { if (e.target === scroller) userScrolled = true; });
  $('lecFollow').addEventListener('click', () => { userScrolled = false; if (focusSel) reveal(focusSel, 0); });
  let resizeTimer = 0, lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    // 狭い画面で高さだけ変わるのは、ブラウザのURL欄などの伸び縮み。ここで動かすと、本人のスクロールとぶつかる
    const same = window.innerWidth === lastWidth;
    lastWidth = window.innerWidth;
    if (state === 'off' || (paged.matches && same)) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state === 'off') return; fitSection(FLAT[Math.min(pos, FLAT.length - 1)].sec); if (focusSel) { focus(focusSel, ring.classList.contains('turn') ? tag.textContent : ''); } }, 250);
  });

  // ================================================================ 自動操作（台本の do に渡す道具）
  // lab.demo：自動操作の途中 / lab.fast：画面の準備のための早送り（教材側の演出の待ちも飛ばす）
  function demo(fn, fast) { lab.demo = true; lab.fast = !!fast; try { fn(); } finally { lab.demo = lab.fast = false; } }
  function hands(tk, fast) {
    const alive = () => { if (tk !== token) throw ABORT; };
    async function reach(sel, quick) {
      alive();
      const el = q1(sel); if (!el) throw new Error('操作する部品がありません: ' + sel);
      if (el.disabled) await until(tk, () => !el.disabled, 15000);
      if (fast) return el;
      const r = rectOf(sel);
      // 押すボタンが見えていなければ、見えるところまで最小限だけ動かす
      const above = r ? r.top - 14 - view.top : 0, below = r ? r.top + r.height + 14 - view.top - view.height : 0;
      if (r && !userScrolled && (above < 0 || below > 0)) { scrollTo(view.top + (above < 0 ? above : below)); await wait(tk, 450); }
      const c = rectOf(sel);
      if (c) { pointer.style.transform = `translate(${c.left + c.width / 2}px, ${c.top + c.height / 2}px)`; pointer.classList.add('on'); }
      await wait(tk, quick ? 180 : 650);
      pointer.classList.add('tap'); setTimeout(() => pointer.classList.remove('tap'), 260);
      await wait(tk, quick ? 60 : 160);
      return el;
    }
    const rest = async (ms) => { if (!fast) await wait(tk, ms); };
    const change = (sel, set) => reach(sel).then(async (el) => {
      demo(() => { set(el); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, fast);
      await rest(350);
    });
    return {
      fast,
      wait: rest,
      until: (fn) => until(tk, fn, 60000),
      async click(sel, o) { const el = await reach(sel, o && o.quick); demo(() => el.click(), fast); await rest(o && o.quick ? 80 : 350); },
      set: (sel, v) => change(sel, (el) => { el.value = v; }),
      type: (sel, v) => change(sel, (el) => { el.value = v; }),
      check: (sel, v) => change(sel, (el) => { el.checked = v; }),
    };
  }

  // ================================================================ 進行
  async function prepare(tk, sec, i) {
    ready = null;
    if (lab.chapter() !== sec.ch) lab.showChapter(sec.ch);
    demo(() => { if (sec.reset) sec.reset(); });
    const h = hands(tk, true);
    for (let j = 0; j < i; j++) if (sec.beats[j].do) { setCaption('画面を準備しています…'); await sec.beats[j].do(h); }
    if (tk !== token) throw ABORT; // 準備の途中で、別の場所へ移動していた
    fitSection(sec);
    ready = sec; replay = false; begun = false;
  }

  async function playBeat(tk) {
    const { sec, b, i } = FLAT[pos];
    if (ready !== sec || replay || (b.need && !b.need())) await prepare(tk, sec, i);
    if (tk !== token) throw ABORT;
    if (!begun) { begun = true; used = []; }
    renderPos();
    const yours = mode === 'manual' && !!b.ask;
    focus(b.at, yours ? 'あなたの番' : '');
    if (chunk === 0) await wait(tk, 450);

    const text = yours ? b.ask : b.say;
    const list = sentences(typeof text === 'function' ? text(env) : text);
    const talk = async () => {
      for (; chunk < list.length; chunk++) {
        if (chunk && !userScrolled && !fits(b.at)) reveal(b.at, chunk / Math.max(1, list.length - 1));
        await speak(tk, list[chunk]);
        await wait(tk, 180);
      }
    };
    const act = async () => {
      if (!b.do) return;
      doing = true;
      await b.do(hands(tk, false));
      if (tk !== token) throw ABORT;
      doing = false; pointer.classList.remove('on');
    };
    if (yours) {
      await talk();
      if (!(await yourTurn(tk, b, sec))) await act();
    } else if (b.par) {
      await Promise.all([talk(), act()]);
    } else {
      await talk();
      if (b.think) await countdown(tk, b.think);
      await act();
    }
    if (ready !== sec) ready = sec;
  }

  // クイズを考える時間。残り秒数を、字幕と問題の枠の両方に大きく出す
  async function countdown(tk, sec) {
    ring.classList.add('think');
    for (let n = sec; n > 0; n--) {
      const num = document.createElement('b'), text = document.createElement('span'), bar = document.createElement('i');
      num.textContent = n; text.textContent = '考える時間　答えはどれでしょう？';
      bar.style.width = `${(n / sec) * 100}%`;
      setCaption(''); $('lecCaption').classList.add('think'); $('lecCaption').append(num, text, bar);
      tag.textContent = `⏳ あと ${n} 秒`;
      await wait(tk, 1000);
    }
    endCountdown(); setCaption('');
  }
  function endCountdown() {
    if (!ring.classList.contains('think')) return;
    ring.classList.remove('think'); tag.textContent = 'いまここ';
  }

  // 「手動あり」：本人が操作するまで待つ。true = 本人ができた / false = 代わりに操作する
  async function yourTurn(tk, b, sec) {
    const usedSel = (sel) => used.some((el) => el.matches(sel));
    const done = () => b.done(usedSel);
    let choice = '', wrong = null;
    const quiz = sec.id.startsWith('quiz');
    if (!done()) {
      setActions([[quiz ? '答えを見る' : '代わりに操作', () => { choice = 'do'; }]], '✋ あなたの番です');
      while (!choice && !done()) {
        await until(tk, () => {
          const w = quiz && q1(b.at + ' .wrong');
          if (w && w !== wrong) return true;
          wrong = w || null;
          return choice || done();
        });
        if (!choice && !done()) { wrong = q1(b.at + ' .wrong'); await speak(tk, 'おしい。もう一度考えてみましょう。'); }
      }
      setActions(null);
    }
    if (choice) return false;
    await wait(tk, 500);
    return true;
  }

  async function run() {
    const tk = ++token;
    setState('playing');
    try {
      while (pos < FLAT.length) {
        await playBeat(tk);
        if (tk !== token) return;
        const last = FLAT[pos].sec;
        pos++; chunk = 0; begun = false;
        if (pos < FLAT.length) { remember(); await wait(tk, FLAT[pos].sec === last ? 250 : 900); }
      }
      pos = FLAT.length - 1; saved = null; store();
      focusSel = null; ready = null;
      setState('ended');
      setCaption('🎉 講義は終わりです。おつかれさまでした。');
    } catch (e) {
      if (e === ABORT) return;
      console.error('[講義]', e);
      if (tk === token) { pause('うまく進められなかったため、一時停止しました。▶ でもう一度試すか、⏭ で次の項目へ進んでください。'); replay = true; }
    }
  }
  function remember() { const { sec, i } = FLAT[pos]; saved = { id: sec.id, i }; store(); }
  function savedPos() {
    const s = saved && SECTIONS.find((x) => x.id === saved.id);
    return s ? s.start + clamp(saved.i, 0, s.beats.length - 1) : -1;
  }

  function play() {
    if (state === 'off' || state === 'playing') return;
    unlock();
    if (!currentVoice()) badVoices.clear(); // 前に失敗した声も、もう一度試す
    if (state === 'ended') { pos = 0; chunk = 0; ready = null; }
    remember(); keepAwake(true);
    run();
  }
  function pause(message) {
    if (state !== 'playing') return;
    halt(); setState('paused'); keepAwake(false);
    if (message) toast(message);
  }
  function jump(to, start) {
    to = clamp(to, 0, FLAT.length - 1);
    const playing = state === 'playing' || start, from = pos;
    halt();
    // 同じセクションの中で、間に自動操作がなければ、画面はそのまま使える
    const same = FLAT[to].sec === ready && FLAT[from].sec === ready;
    if (!same || FLAT.slice(Math.min(from, to), Math.max(from, to) + 1).some((x) => x.b.do)) ready = null;
    pos = to; chunk = 0; begun = false;
    if (state === 'ended' || state === 'ready' || state === 'playing') setState('paused');
    if (playing) { play(); return; }
    // 止まったまま移動したときは、場所と最初の文だけ見せる
    const { sec, b } = FLAT[pos];
    if (lab.chapter() !== sec.ch) lab.showChapter(sec.ch);
    remember(); renderPos();
    fitSection(sec);
    focus([b.at, sec.anchor].find(rectOf) || '.chapter:not([hidden]) h2');
    setCaption(typeof b.say === 'string' ? plain(sentences(b.say)[0]) : sec.title);
  }
  const jumpSection = (d) => {
    const s = SECTIONS.indexOf(FLAT[pos].sec);
    const to = d < 0 && pos > SECTIONS[s].start ? s : s + d; // 「前の項目」は、まず今の項目の頭へ
    if (to < SECTIONS.length) jump(SECTIONS[Math.max(0, to)].start);
  };

  // ---------- モードの切り替え ----------
  const modeBtns = [...document.querySelectorAll('[data-lec-mode]')];
  function setMode(m) {
    if (m === mode) return;
    const was = state;
    if (m === 'self') {
      halt(); mode = m; setState('off'); keepAwake(false);
      focusSel = null; ready = null; setZoom(1); ring.classList.remove('on');
      lab.leave();
    } else if (was === 'off') {
      mode = m; setState('ready'); greet();
    } else {
      if (was === 'playing') halt();
      mode = m;
      if (was === 'playing') run();
      else if (was === 'ready') greet();
    }
    modeBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.lecMode === mode)));
  }
  modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.lecMode)));

  function greet() {
    const s = savedPos(), here = SECTIONS.find((x) => x.ch === lab.chapter());
    pos = s >= 0 ? s : 0; chunk = 0; ready = null;
    renderPos();
    setCaption((mode === 'auto' ? '音声に合わせて、画面が自動で進みます。' : '音声で進みながら、ところどころで、あなたに操作をお願いします。') +
      (canSpeak() || cfg.mute ? '' : '（この端末では日本語の音声が見つからないため、字幕だけで進みます）') +
      (isNarrow() ? '画面が狭いので、横向きや大きめの画面がおすすめです。見切れたら、指で動かしてください。' : ''));
    const list = [];
    if (s > 0) list.push(['▶ 続きから', () => jump(s, true)]);
    list.push(['最初から', () => jump(0, true)]);
    if (here && here.start > 0) list.push([lab.chapter() === LAST ? 'まとめから' : `第${lab.chapter()}章から`, () => jump(here.start, true)]);
    setActions(list, s > 0 ? `前回は「${FLAT[s].sec.title}」まで` : '');
  }

  // ================================================================ 操作パネル
  function setState(s) {
    state = s;
    root.classList.toggle('lec-on', s !== 'off');
    root.classList.toggle('lec-playing', s === 'playing');
    root.classList.toggle('lec-dim', cfg.dim && s !== 'off');
    $('lecBar').hidden = s === 'off';
    $('lecPlay').textContent = s === 'playing' ? '⏸ 止める' : s === 'ended' ? '▶ もう一度' : '▶ 再生';
    if (s !== 'ready' && s !== 'playing') setActions(null);
    if (s === 'playing') { setActions(null); hideToast(); }
  }
  function setCaption(t) { $('lecCaption').classList.remove('think'); $('lecCaption').textContent = t; $('lecCaption').scrollTop = 0; }
  function setActions(list, label) {
    const el = $('lecActions'); el.innerHTML = ''; el.hidden = !list;
    if (!list) return;
    if (label) { const s = document.createElement('span'); s.textContent = label; el.appendChild(s); }
    list.forEach(([text, fn], i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; if (!i) b.className = 'primary'; b.addEventListener('click', fn); el.appendChild(b); });
  }
  const beatSeconds = ({ b }) => (typeof b.say === 'string' ? seconds(b.say) : 60 / (4.6 * cfg.rate)) + 1 + (b.do ? 2 : 0) + (b.think || 0);
  const minutes = (from, to) => Math.max(1, Math.round(FLAT.slice(from, to).reduce((s, x) => s + beatSeconds(x), 0) / 60));
  const chName = (ch) => (ch === LAST ? '' : `第${ch}章 `);
  function renderPos() {
    const { sec } = FLAT[pos];
    $('lecTitle').textContent = (sec.id.startsWith('quiz') ? '' : chName(sec.ch)) + sec.title;
    $('lecSeek').value = pos;
    $('lecSeek').setAttribute('aria-valuetext', $('lecTitle').textContent);
    $('lecTime').textContent = `残り約${minutes(pos)}分`;
  }
  $('lecSeek').max = FLAT.length - 1;
  $('lecSeek').addEventListener('input', () => { $('lecTitle').textContent = FLAT[+$('lecSeek').value].sec.title; });
  $('lecSeek').addEventListener('change', () => jump(+$('lecSeek').value));
  $('lecPlay').addEventListener('click', () => (state === 'playing' ? pause() : play()));
  $('lecPrev').addEventListener('click', () => jump(pos - 1));
  $('lecNext').addEventListener('click', () => jump(pos + 1));
  $('lecPrevSec').addEventListener('click', () => jumpSection(-1));
  $('lecNextSec').addEventListener('click', () => jumpSection(1));

  document.addEventListener('keydown', (e) => {
    if (state === 'off' || q1('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey) return;
    const el = document.activeElement;
    if (el && el.matches('input, select, textarea')) return;
    if (e.key === ' ' && !(el && el.matches('button, summary, a'))) { e.preventDefault(); state === 'playing' ? pause() : play(); }
    else if (e.key === 'ArrowLeft') jump(pos - 1);
    else if (e.key === 'ArrowRight') jump(pos + 1);
  });

  // 章の番号を押したら、講義もその章へ
  document.querySelectorAll('.chapters button').forEach((b) => b.addEventListener('click', () => {
    if (state !== 'off') jump(SECTIONS.find((s) => s.ch === +b.dataset.ch).start);
  }));

  // 各項目の「ここから」ボタン
  SECTIONS.forEach((sec) => {
    if (sec.extra) return; // 折りたたみの中の項目には置かない（目次から選べる）
    const at = q1(sec.anchor); if (!at) { console.warn('[講義] 項目の場所が見つかりません:', sec.anchor); return; }
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'lec-here'; b.textContent = '▶ ここから';
    b.setAttribute('aria-label', `講義を「${sec.title}」から再生`);
    b.addEventListener('click', () => jump(sec.start, true));
    if (at.matches('button')) at.after(b); else if (/^H\d$/.test(at.tagName)) at.appendChild(b); else at.prepend(b);
  });

  // 本人が教材を操作したとき。全自動では、画面と音声がずれないように止める
  ['click', 'input', 'change'].forEach((ev) => main.addEventListener(ev, (e) => {
    if (!e.isTrusted || state === 'off') return;
    const el = e.target.closest('button, input, select, summary');
    if (!el || el.matches('.lec-here')) return;
    used.push(el);
    if (mode !== 'auto') return;
    pause('操作されたので、一時停止しました。▶ を押すと、講義の画面に戻して続けます。');
    replay = true;
  }));

  // ---------- お知らせ ----------
  const toastEl = document.createElement('div');
  toastEl.className = 'lec-toast'; toastEl.setAttribute('role', 'status'); toastEl.hidden = true;
  $('lecBar').prepend(toastEl);
  let toastTimer = 0;
  function hideToast() { toastEl.hidden = true; clearTimeout(toastTimer); }
  function toast(t) { toastEl.textContent = t; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 8000); }

  // ---------- 再生中は画面を消さない ----------
  let lock = null, wantLock = false;
  async function keepAwake(on) {
    wantLock = on;
    if (!on) { if (lock) { lock.release().catch(() => {}); lock = null; } return; }
    if (!navigator.wakeLock || lock) return;
    try {
      const l = await navigator.wakeLock.request('screen');
      if (!wantLock) { l.release().catch(() => {}); return; }
      lock = l; l.addEventListener('release', () => { if (lock === l) lock = null; });
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state === 'playing') keepAwake(true); });
  window.addEventListener('pagehide', () => { if (synth) synth.cancel(); });

  // ================================================================ 音声の設定
  function renderVoices() {
    const sel = $('lecVoice'), note = $('lecVoiceNote'), cur = currentVoice();
    sel.innerHTML = '';
    voices.forEach((v) => {
      const o = document.createElement('option'), g = gender(v);
      o.value = v.voiceURI; o.textContent = v.name.replace(/^Microsoft /, '') + (g ? `（${g}）` : '') + (v.localService ? '' : ' ※要通信');
      sel.appendChild(o);
    });
    if (cur) sel.value = cur.voiceURI;
    sel.disabled = !voices.length;
    note.hidden = canSpeak();
    note.textContent = '⚠ 使える日本語の音声が見つかりません。講義は字幕だけで進みます。端末の設定で日本語の音声を追加するか、別のブラウザをお試しください。';
    $('lecTest').disabled = !canSpeak();
  }
  $('lecRateQuick').innerHTML = RATES.map((r) => `<option value="${r}">${r.toFixed(1)}倍</option>`).join('');
  function renderSettings() {
    $('lecRate').value = cfg.rate; $('lecRateQuick').value = String(cfg.rate); $('lecRateLbl').textContent = (+cfg.rate).toFixed(1) + '倍';
    $('lecPitch').value = cfg.pitch; $('lecPitchLbl').textContent = (+cfg.pitch).toFixed(1);
    $('lecVolume').value = cfg.volume; $('lecVolumeLbl').textContent = Math.round(cfg.volume * 100) + '%';
    $('lecMute').checked = cfg.mute; $('lecZoom').checked = cfg.zoom && ZOOM_OK; $('lecZoom').disabled = !ZOOM_OK; $('lecDim').checked = cfg.dim;
    renderVoices(); renderPos();
  }
  function update(patch) {
    Object.assign(cfg, patch); store(); renderSettings();
    root.classList.toggle('lec-dim', cfg.dim && state !== 'off');
    if ('zoom' in patch && state !== 'off') { fitSection(FLAT[pos].sec); if (focusSel) focus(focusSel); }
  }
  const num = (id, key, ev) => $(id).addEventListener(ev, () => update({ [key]: +$(id).value }));
  num('lecRate', 'rate', 'input'); num('lecRateQuick', 'rate', 'change'); num('lecPitch', 'pitch', 'input'); num('lecVolume', 'volume', 'input');
  [['lecMute', 'mute'], ['lecZoom', 'zoom'], ['lecDim', 'dim']].forEach(([id, key]) => $(id).addEventListener('change', () => update({ [key]: $(id).checked })));
  const test = () => { if (!canSpeak()) return; synth.cancel(); setTimeout(() => synth.speak(utter('こんにちは。ログインラボの講義は、この声でお届けします。')), 60); };
  $('lecVoice').addEventListener('change', () => { badVoices.clear(); update({ voice: $('lecVoice').value }); test(); });
  $('lecTest').addEventListener('click', test);
  $('lecReset').addEventListener('click', () => { badVoices.clear(); update(Object.assign({}, DEFAULTS)); });

  // ---------- 目次 ----------
  function renderToc() {
    const box = $('lecTocList'); box.innerHTML = '';
    SECTIONS.forEach((sec, k) => {
      if (!k || SECTIONS[k - 1].ch !== sec.ch) { const h = document.createElement('h4'); h.textContent = sec.ch === LAST ? 'まとめ' : `第${sec.ch}章`; box.appendChild(h); }
      const b = document.createElement('button'); b.type = 'button';
      const now = FLAT[pos].sec === sec;
      b.className = now ? 'now' : '';
      if (now) b.setAttribute('aria-current', 'true');
      const t = document.createElement('span'), m = document.createElement('small');
      t.textContent = sec.title; m.textContent = `約${minutes(sec.start, sec.start + sec.beats.length)}分`;
      b.append(t, m);
      b.addEventListener('click', () => { resumeAfter = false; $('lecTocDialog').close(); jump(sec.start, true); });
      box.appendChild(b);
    });
  }

  // ---------- ダイアログ（開いている間は講義を止め、閉じたら続ける） ----------
  let resumeAfter = false;
  const DIALOGS = { settings: ['lecSettings', renderSettings], toc: ['lecTocDialog', renderToc] };
  document.querySelectorAll('[data-lec-open]').forEach((b) => b.addEventListener('click', () => {
    const [id, render] = DIALOGS[b.dataset.lecOpen];
    resumeAfter = state === 'playing'; pause();
    render(); $(id).showModal();
    const now = $(id).querySelector('.now'); if (now) now.scrollIntoView({ block: 'center' });
  }));
  document.querySelectorAll('.lec-dialog').forEach((d) => {
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-lec-close]')) d.close(); });
    d.addEventListener('close', () => { if (synth && state !== 'playing') synth.cancel(); if (resumeAfter) { resumeAfter = false; play(); } });
  });

  loadVoices();
  renderSettings();
  window.LabLecture = { debug, SECTIONS, FLAT, get state() { return state; }, get pos() { return pos; }, reading, setMode, play, pause, jump };
})();
