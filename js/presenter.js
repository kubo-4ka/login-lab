/* ログインラボ — 進行役メモのタイマー */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), KEY = 'loginlab-timer';
  const chs = [...document.querySelectorAll('.note-ch[data-min]')];
  // 開始時刻と、止めた時点までの経過を保存し、再読み込みしても続ける
  let t = { start: null, acc: 0 };
  try { t = Object.assign(t, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {} };
  const elapsed = () => t.acc + (t.start ? Date.now() - t.start : 0);

  function render() {
    const sec = Math.floor(elapsed() / 1000);
    $('time').textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
    $('toggle').textContent = t.start ? '一時停止' : sec ? '再開' : '開始';
    let end = 0, now = null;
    for (const c of chs) { end += +c.dataset.min; if (sec < end * 60) { now = c; break; } }
    chs.forEach((c) => c.classList.toggle('now', !!sec && c === now));
    $('plan').textContent = !sec ? '開始を押すと、予定ではどの章にいるかを表示します。' : now ? `予定では「${now.dataset.name}」（あと${Math.ceil((end * 60 - sec) / 60)}分で次へ）` : '予定の60分を過ぎました。';
  }
  $('toggle').addEventListener('click', () => {
    if (t.start) t = { start: null, acc: elapsed() }; else t.start = Date.now();
    save(); render();
  });
  $('reset').addEventListener('click', () => {
    if (elapsed() > 0 && !confirm('タイマーを0に戻しますか？')) return;
    t = { start: null, acc: 0 }; save(); render();
  });
  render();
  setInterval(render, 500);
})();
