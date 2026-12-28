/* ログインラボ — アプリ本体 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const all = (sel, root) => [...(root || document).querySelectorAll(sel)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  // 講義モード（lecture.js）との接続。lab.demo = 自動操作の途中、lab.fast = 早送りの途中
  const lab = window.Lab = { demo: false, fast: false, QUIZ: {} };

  // ================================================================ テーマ
  const themeBtns = all('[data-theme-btn]');
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    themeBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeBtn === t)));
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--card').trim();
    try { localStorage.setItem('loginlab-theme', t); } catch (e) {}
  }
  themeBtns.forEach((b) => b.addEventListener('click', () => applyTheme(b.dataset.themeBtn)));

  // ================================================================ 章ナビ
  const chapters = all('.chapter'), navBtns = all('.chapters button');
  let current = 0;
  function showChapter(n) {
    current = n;
    chapters.forEach((c, i) => { c.hidden = i !== n; });
    navBtns.forEach((b, i) => { b.classList.toggle('active', i === n); b.setAttribute('aria-current', i === n ? 'step' : 'false'); });
    $('prevCh').disabled = n === 0;
    $('nextCh').disabled = n === chapters.length - 1;
    $('chPos').textContent = (n + 1) + ' / ' + chapters.length;
    history.replaceState(null, '', '#ch' + n);
    $('scroller').scrollTop = 0; window.scrollTo(0, 0); // 狭い画面では、ページ自体がスクロールする
    const nav = navBtns[n].parentElement;
    nav.scrollLeft = navBtns[n].offsetLeft - (nav.clientWidth - navBtns[n].offsetWidth) / 2;
    if (n === 2) renderFlow(); // 文字幅は表示中でないと測れない
  }
  navBtns.forEach((b, i) => b.addEventListener('click', () => showChapter(i)));
  $('prevCh').addEventListener('click', () => showChapter(current - 1));
  $('nextCh').addEventListener('click', () => showChapter(current + 1));

  // ================================================================ 共通部品
  // ボタン群から1つを選ぶ
  function choose(sel, key, value) {
    all(sel).forEach((b) => { const on = b.dataset[key] === value; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  }
  const result = (cls, head, text) => `<div class="result ${cls}"><p><b>${head}</b></p>${text ? `<p>${text}</p>` : ''}</div>`;
  // ソース中の «…» は強調
  const mark = (s) => esc(s).replace(/«/g, '<b>').replace(/»/g, '</b>');
  // [問い, 選択肢, 正解の番号, 正解のときの説明, 不正解のときのヒント]
  function quiz(id, items) {
    const root = $(id);
    lab.QUIZ[id] = items;
    root.innerHTML = items.map(([q, opts], i) => `<div class="case" data-c="${i}"><b>${q}</b>
      <div class="row">${opts.map((o, j) => `<button type="button" data-j="${j}">${o}</button>`).join('')}</div><p class="exp" aria-live="polite" hidden></p></div>`).join('');
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const box = b.closest('.case'), [, , a, why, hint] = items[+box.dataset.c], ok = +b.dataset.j === a, exp = box.querySelector('.exp');
      all('button', box).forEach((x) => x.classList.remove('correct', 'wrong'));
      b.classList.add(ok ? 'correct' : 'wrong');
      exp.hidden = false;
      exp.textContent = ok ? '⭕ ' + why : '❌ ' + hint;
    });
  }

  // ================================================================ 0-1 忘れっぽいHTTP
  const REQ = {
    login: ['リクエスト', '私はアリスです。パスワードはこれです', 'レスポンス', 'アリスさんですね。確かめました！'],
    orders: ['リクエスト', '私の注文を見せてください', 'レスポンス', 'どなたですか？'],
  };
  const sent = [];
  function renderChat() {
    $('chat').innerHTML = sent.map((k) => {
      const [req, say, code, ans] = REQ[k];
      return `<div class="trip"><p class="from-alice"><small>アリス → ボブ　${req}</small>${say}</p><p class="from-bob"><small>ボブ → アリス　${code}</small>${ans}</p><p class="forget">── 話はここで終わり。ボブは忘れます ──</p></div>`;
    }).join('') || '<p class="note">まだ何も送っていません。</p>';
    const i = sent.indexOf('login');
    $('chatEnd').innerHTML = i >= 0 && sent.indexOf('orders', i) > i
      ? result('bad', 'さっき名乗ったばかりなのに、忘れられてしまいました。', 'このボブは、パスワードを確かめただけで、<b>その結果をどこにも残していません</b>。HTTPも、前のやり取りとつないではくれません。覚えておく仕組みは、<b>アプリの側で用意する</b>必要があります。') : '';
  }
  all('[data-req]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.req === 'clear') sent.length = 0;
    else { sent.push(b.dataset.req); if (sent.length > 4) sent.shift(); }
    renderChat();
  }));
  renderChat();

  // ================================================================ 1-1 4つの案
  const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const ALICE_ID = hex(16), MALLORY_ID = hex(16); // 128ビットの本物の乱数。開くたびに変わる
  const SAMPLE_PW = 'alice:sakura2026', BASIC = btoa(SAMPLE_PW);
  const LEDGER = { seq: { 1001: 'アリス', 1002: 'マロリー', 1003: 'デイブ' }, rnd: { [ALICE_ID]: 'アリス', [MALLORY_ID]: 'マロリー' } };
  const NAMES = { alice: 'アリス', mallory: 'マロリー', dave: 'デイブ' };
  const PLANS = {
    pw: {
      lead: '毎回ログイン画面を出すのは大変なので、ブラウザがパスワードを覚えて<b>毎回送る</b>ことにします。',
      req: `GET /orders HTTP/1.1\n<b>Authorization: Basic\n  ${BASIC}</b>`,
      code: '毎回、パスワードが正しいか確かめる\n→ 正しければ、その人の注文を見せる',
      tryIt: '通信はHTTPSで守られています。でも、サーバーの記録（ログ）などから、この1行が漏れたとしたら？',
      btns: [['decode', '漏れた1行を読んでみる']],
    },
    name: {
      lead: 'パスワードを送るのは最初の1回だけ。確かめたら、Cookieに<b>名前</b>を書いてブラウザに預けます。',
      req: 'GET /orders HTTP/1.1\n<b>Cookie: user=alice</b>',
      code: 'Cookieに書いてある名前を読む\n→ その人の注文を見せる',
      tryIt: 'マロリーは自分のアカウントでログインしました。Cookieは<b>自分のブラウザの中にある</b>ので、書き換えられます。',
      init: 'user=mallory', btns: [['fill:user=alice', '「user=alice」に書き換える']],
    },
    seq: {
      lead: '名前を書くのをやめて、<b>番号札</b>を渡します。番号が誰のものかは、ボブの<b>台帳</b>に書いておきます。',
      secret: '1001', req: 'GET /orders HTTP/1.1\n<b>Cookie: session=«A»</b>',
      code: '届いた番号を、台帳で引く\n→ 見つかった人の注文を見せる',
      tryIt: 'マロリーがログインすると、番号は1002でした。アリスは、その少し前にログインしたようです。',
      init: 'session=1002', btns: [['fill:session=1001', '1つ前の番号にしてみる']],
    },
    rnd: {
      lead: '仕組みは案3と同じです。番号だけを、<b>推測できない、でたらめな値</b>にします。',
      secret: ALICE_ID, req: 'GET /orders HTTP/1.1\n<b>Cookie: session=\n  «A»</b>',
      code: '届いた番号を、台帳で引く\n→ 見つかった人の注文を見せる\n（案3と同じ）',
      tryIt: 'マロリーの番号は下のとおりです。ここから、アリスの番号を当てられるでしょうか？',
      init: 'session=' + MALLORY_ID, btns: [['next', '最後の1文字を変えてみる'], ['brute', '10万回、でたらめに試す']],
    },
  };
  let plan = 'pw';
  // アリスの番号は、挑戦が終わるまで伏せておく
  function renderSecret(open) {
    const x = PLANS[plan], show = (v) => (v === x.secret && !open ? '？？？？' : v);
    $('planReq').innerHTML = x.secret ? x.req.replace('«A»', show(x.secret)) : x.req;
    $('planLedger').innerHTML = x.secret ? `<h4>ボブの台帳（ブラウザからは見えない）</h4><div class="table-scroll"><table class="data"><thead><tr><th>番号</th><th>誰？</th></tr></thead><tbody>${Object.entries(LEDGER[plan]).map(([k, v]) => `<tr><td class="mono wrap">${show(k)}</td><td>${v}</td></tr>`).join('')}</tbody></table></div>
      <div class="row"><button type="button" class="ghost" id="planReveal" aria-pressed="${!!open}">${open ? 'アリスの番号を隠す' : '答え合わせ：アリスの番号を見る'}</button></div>` : '';
  }
  $('planLedger').addEventListener('click', (e) => {
    const b = e.target.closest('#planReveal'); if (!b) return;
    renderSecret(b.getAttribute('aria-pressed') !== 'true');
    if (!lab.demo) $('planReveal').focus({ preventScroll: true });
  });
  function setPlan(p) {
    plan = p;
    const x = PLANS[p];
    choose('[data-plan]', 'plan', p);
    $('planLead').innerHTML = x.lead; renderSecret(false); $('planCode').textContent = x.code; $('planTry').innerHTML = x.tryIt;
    $('planForm').hidden = !x.init; $('planIn').value = x.init || '';
    $('planBtns').innerHTML = x.btns.map(([a, t]) => `<button type="button" data-try="${a}">${t}</button>`).join('');
    $('planOut').innerHTML = '';
  }
  function sendCookie() {
    const raw = $('planIn').value.trim(), m = /^(\w+)=(.*)$/.exec(raw), out = $('planOut');
    const key = plan === 'name' ? 'user' : 'session';
    const table = plan === 'name' ? NAMES : LEDGER[plan];
    const val = m && m[1] === key ? m[2].trim() : '';
    const who = Object.prototype.hasOwnProperty.call(table, val) ? table[val] : null;
    if (!who) out.innerHTML = result('good', 'ボブ：「どなたですか？」', `<code>${esc(raw) || '（空）'}</code> では、誰か分かりませんでした。` + (plan === 'rnd' ? '1文字違うだけでも、台帳には見つかりません。' : ''));
    else if (who === 'マロリー') out.innerHTML = result('', 'ボブ：「マロリーさんですね」', 'これは自分の注文です。書き換えてみましょう。');
    else out.innerHTML = result('bad', `😈 ボブ：「${who}さんですね。注文はこちらです」`, plan === 'name'
      ? '<b>ブラウザから届くものは、利用者が自由に書き換えられます</b>。名前を書いてもらうだけでは、本人の証明になりません。→ 誰なのかは、ボブの側に書いておく必要があります。'
      : plan === 'rnd' ? '台帳にある番号が届いたので、受け付けました。当てたのではなく、<b>番号を知っていた</b>からです。でたらめな番号でも、<b>知られたら使われてしまいます</b>（第3章）。'
      : '台帳はボブの側にあるので安全です。でも、<b>番号を簡単に当てられました</b>。→ 推測できない番号にする必要があります。');
  }
  $('planForm').addEventListener('submit', (e) => { e.preventDefault(); sendCookie(); });
  $('planBtns').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.try;
    if (a === 'decode') {
      $('planOut').innerHTML = result('bad', '😈 パスワードそのものが読めました', `<code>${esc(atob(BASIC))}</code><br>この形は暗号ではなく、書き方を変えただけなので、誰でも元に戻せます。<b>毎回送るほど漏れる機会が増え、漏れたらパスワードを変えるまで使われます</b>。→ 送るのは最初の1回だけにしたいところです。`);
    } else if (a === 'brute') {
      const N = 100000, t0 = performance.now(), buf = new Uint8Array(16 * 4000); let hit = 0;
      const goal = ALICE_ID.match(/../g).map((x) => parseInt(x, 16));
      for (let i = 0; i < N; i++) { // 4000個ずつまとめて乱数を作る
        const at = (i % 4000) * 16;
        if (at === 0) crypto.getRandomValues(buf);
        if (goal.every((v, j) => buf[at + j] === v)) hit++;
      }
      $('planOut').innerHTML = result(hit ? 'bad' : 'good', `🛡️ 10万回試して、当たりは${hit}回`, `この端末で実際に${Math.round(performance.now() - t0)}ミリ秒かけて試しました。番号は全部で、3のあとに0が38個並ぶほどの数があり、当てるのは現実的ではありません。<b>だからマロリーは、当てるのをやめて「盗む」ことを考えます</b>（第3章）。`);
    } else {
      $('planIn').value = a === 'next' ? 'session=' + MALLORY_ID.slice(0, -1) + (MALLORY_ID.endsWith('0') ? '1' : '0') : a.slice(5);
      sendCookie();
    }
  });
  all('[data-plan]').forEach((b) => b.addEventListener('click', () => setPlan(b.dataset.plan)));
  setPlan('pw');

  // ================================================================ 2-1 ログインの全体
  // path: 札が通る場所。1か所だけなら、その場での作業。part: ①確かめる ②覚えておく ③思い出す
  const OPEN = { path: ['alice', 'bob'], pk: '🙋 注文を見せて', t: 'アリスが、注文のページを開く', d: 'まだ番号札がありません。ボブは誰だか分からないので、<b>ログイン画面へ案内</b>します。',
    http: 'GET /orders HTTP/1.1\nHost: print.bob.example\n\n→ HTTP/1.1 302 Found\n   Location: /login' };
  const AFTER = [
    { part: 2, path: ['bob', 'ledger'], pk: '📒 書いておく', t: 'ボブが、台帳に書く', d: 'でたらめな番号を新しく作り、「<b>この番号はアリス</b>」と書きます。確かめた結果を覚えておくのは、ここです。',
      http: 'ボブの台帳（セッションストア）：\n\n番号      | 誰     | 期限\n<b>x8Qz…     | アリス | 使わないまま30分</b>' },
    { part: 2, path: ['bob', 'alice'], pk: '🎫 番号札', t: 'ボブが、番号札を渡す', d: 'ブラウザに「次からこれを付けて」と頼みます。<b>これでログイン完了</b>です。番号札に、アリスの名前は書いてありません。',
      http: 'HTTP/1.1 302 Found\nLocation: /orders\n<b>Set-Cookie: session=x8Qz…; Path=/; Secure; HttpOnly; SameSite=Lax</b>\n\nSecure    … HTTPSのときだけ送る\nHttpOnly  … 画面のプログラムに読ませない\nSameSite  … 別サイトからの送信に付けるかを決める' },
    { part: 3, path: ['alice', 'bob'], pk: '🎫 注文を見せて', t: 'ブラウザが、番号札を自動で付ける', d: 'アリスは何もしていません。<b>ブラウザが</b>送り先を見て、番号札を付けます。HTTPは、それを運ぶだけです。',
      http: 'GET /orders/101 HTTP/1.1\nHost: print.bob.example\n<b>Cookie: session=x8Qz…</b>' },
    { part: 3, path: ['bob', 'ledger'], pk: '🔍 この番号は誰？', t: 'ボブが、台帳を引く', d: '「x8Qz… はアリス。期限内」。<b>忘れっぽいHTTPの上で、ボブが思い出しました</b>。これをリクエストのたびに行います。',
      http: '利用者 = 台帳.引く("x8Qz…")\n\n見つからない、または期限切れ → ログイン画面へ\n<b>見つかった → アリス</b>' },
    { path: ['bob', 'alice'], pk: '📦 注文101', t: 'ボブが、見せてよいか判断して返す', d: '注文101の持ち主はアリスなので、見せます。<b>これが認可</b>です。誰か分かっただけで、何でも見せてよいわけではありません。',
      http: 'SELECT * FROM orders\n WHERE id = 101\n   <b>AND user_id = \'alice\'</b>;  -- 台帳で分かった利用者\n\n→ HTTP/1.1 200 OK' },
    { path: ['bob', 'ledger'], pk: '❌ 番号を消す', t: 'ログアウト：ボブが、台帳から消す', d: 'アリスがログアウトを押すと、<b>台帳から番号を消し</b>、ブラウザにもCookieを消すよう伝えます。古い番号札が届いても、もう誰だか分かりません。',
      http: 'POST /logout HTTP/1.1\nCookie: session=x8Qz…\n\n<b>台帳.消す("x8Qz…")</b>\n\n→ HTTP/1.1 302 Found\n   Set-Cookie: session=; Path=/; Max-Age=0' },
  ];
  const FLOWS = {
    pw: {
      lead: 'アリスが注文を見て、ログアウトするまでの流れです。手順の横の<b>①②③</b>は、第1章の「確かめる・覚えておく・思い出す」です。',
      steps: [OPEN,
        { part: 1, path: ['alice', 'bob'], pk: '🔑 IDとパスワード', t: 'アリスが、IDとパスワードを送る', d: '送るのは、<b>この1回だけ</b>です。',
          http: 'POST /login HTTP/1.1\nHost: print.bob.example\n\nusername=alice&<b>password=…</b>' },
        { part: 1, path: ['bob', 'users'], pk: '🔍 合っている？', t: 'ボブが、会員名簿と照らし合わせる', d: '名簿にあるのは、パスワードを<b>元に戻せない形に変えた値</b>です。合えばアリス本人とみなします。<b>これが認証</b>です。',
          http: '会員名簿：\nalice | $argon2id$v=19$…  ← パスワードのハッシュ\n\n<b>照合("届いたパスワード", 名簿のハッシュ) → 一致</b>' },
        ...AFTER],
    },
    pk: {
      lead: '<b>✨が付いた手順が、パスワードとの違い</b>です。その後は、まったく同じです。',
      steps: [OPEN,
        { part: 1, path: ['bob', 'alice'], pk: '📝 これにサインして', vs: '「パスワードを入力してください」と頼んでいました。', t: 'ボブが、「これにサインして」と頼む', d: 'アリスの鍵を持っているか確かめるため、<b>その場で作った、でたらめな文字列</b>を渡してサインを頼みます。文字列は毎回変わるので、<b>前に書いたサインの使い回しはできません</b>。',
          http: '{\n  <b>"challenge": "cQfd…"</b>,          ← サインしてほしい文字列（チャレンジ）\n  "rpId": "print.bob.example",     ← ボブのサイト用の鍵で\n  "userVerification": "required"   ← 顔や指紋、PINの確認も必ずする\n}' },
        { part: 1, path: ['alice'], pk: '✍️ 秘密の鍵でサイン', vs: 'アリスがパスワードを思い出して、入力していました。', t: 'アリスの端末が、秘密の鍵でサインする', d: 'アリスがすることは、<b>顔や指紋、暗証番号で端末のロックを外すのと同じ操作</b>だけです。本人だと分かると、端末が代わりにサインします。サインには「<b>どのサイト向けか</b>」も入ります。',
          http: '// ブラウザの機能を呼び出す（WebAuthn）\nconst signed = await <b>navigator.credentials.get</b>({\n  publicKey: { challenge, rpId: "print.bob.example",\n               userVerification: "required" }\n});\n\nブラウザが、いま開いているサイトに合う鍵だけを使わせる' },
        { part: 1, path: ['alice', 'bob'], pk: '✍️ サイン', vs: 'パスワードという<b>秘密そのもの</b>を送っていました。', t: 'アリスのブラウザが、サインを送る', d: 'サインと、それを確かめるための情報を送ります。<b>秘密の鍵も、顔や指紋のデータも送りません</b>。サインを誰かに見られても、次のログインには使えません。',
          http: 'POST /login/webauthn HTTP/1.1\nHost: print.bob.example\n\n{\n  "id": "…",                     ← どの鍵か\n  "response": {\n    "clientDataJSON": "…",       ← 渡された文字列、開いていたサイト\n    "authenticatorData": "…",    ← 顔や指紋、PINで確認したか、など\n    <b>"signature": "MEUC…"</b>       ← サイン（署名）\n  }\n}' },
        { part: 1, path: ['bob', 'users'], pk: '🔍 アリスのサイン？', vs: '名簿にあったのは、パスワードを元に戻せない形に変えた値でした。', t: 'ボブが、公開鍵でサインを確かめる', d: '名簿の<b>公開鍵</b>で、アリスの鍵で書いたサインだと分かります。<b>これも認証</b>です。公開鍵でできるのは確かめることだけなので、漏れてもサインは作れません。',
          http: '会員名簿：\nalice | 公開鍵 MFkw…\n\n<b>1. アリスの公開鍵で確かめて、正しいサインか</b>\n2. さっき渡した文字列へのサインか\n3. 自分のサイト向けのサインか\n4. 顔や指紋、PINの確認は済んでいるか\n\nすべて正しい → アリス' },
        ...AFTER],
    },
  };
  // [持ち主, 表示, 何手目から, 何手目で消えるか]
  const KNOW = {
    pw: [['alice', '🧠 パスワード（本人の頭の中など）', 0], ['alice', '🎫 番号札 x8Qz…', 4, 8], ['users', '🔒 パスワードを変えた値（元に戻せない）', 0], ['ledger', '📒 x8Qz… ＝ アリス', 3, 8]],
    pk: [['alice', '🗝️ 秘密の鍵（サインを書く）', 0], ['alice', '🎫 番号札 x8Qz…', 6, 10], ['users', '🔓 公開鍵（サインを確かめる）', 0], ['ledger', '📒 x8Qz… ＝ アリス', 5, 10]],
  };
  const OWNERS = [['alice', 'alice', 'アリスとブラウザ'], ['http', '', 'HTTP（通信）'], ['users', 'bob', 'ボブの会員名簿'], ['ledger', 'bob', 'ボブの台帳']];

  const NODES = {
    alice: { x: 80, y: 205, l: 'A', name: 'アリス', role: 'ブラウザ', ty: 260, c: 'alice' },
    bob: { x: 240, y: 95, l: 'B', name: 'ボブ', role: '自分たちのアプリ', ty: 28, c: 'bob' },
    users: { x: 400, y: 205, l: '👥', name: '会員名簿', role: '誰が会員か', ty: 260, c: 'bob', icon: 1 },
    ledger: { x: 240, y: 315, l: '📒', name: '台帳', role: '誰がログイン中か', ty: 370, c: 'bob', icon: 1 },
  };
  const EDGES = [['alice', 'bob'], ['bob', 'users'], ['bob', 'ledger']];
  $('stage').innerHTML = '<svg viewBox="0 0 480 400">' +
    EDGES.map(([a, b]) => `<line class="edge" data-e="${a}-${b}" x1="${NODES[a].x}" y1="${NODES[a].y}" x2="${NODES[b].x}" y2="${NODES[b].y}"/>`).join('') +
    Object.entries(NODES).map(([k, n]) => `<g class="node" data-n="${k}"><circle class="halo" cx="${n.x}" cy="${n.y}" r="37"/>
      <circle cx="${n.x}" cy="${n.y}" r="31" ${n.icon ? `class="disc" style="stroke:var(--${n.c})"` : `style="fill:var(--${n.c})"`}/><text class="letter" x="${n.x}" y="${n.y + 9}">${n.l}</text>
      <text class="name" x="${n.x}" y="${n.ty}">${n.name}</text><text class="role" x="${n.x}" y="${n.ty + 19}">${n.role}</text></g>`).join('') +
    '<g class="pk" id="pk"><rect y="-17" height="34" rx="17"/><text y="5"></text></g></svg>';

  let mode = 'pw', step = 0, anim = null;
  const PART = { 1: '① 確かめる', 2: '② 覚えておく', 3: '③ 思い出す' };

  function movePacket(s) {
    const pk = $('pk'), text = pk.querySelector('text'), rect = pk.querySelector('rect');
    text.textContent = s.pk;
    const w = text.getComputedTextLength() + 26;
    rect.setAttribute('x', -w / 2); rect.setAttribute('width', w);
    const pts = s.path.map((k) => NODES[k]);
    const last = pts[pts.length - 1], prev = pts[pts.length - 2];
    // 最後は相手の少し手前で止め、顔を隠さない。その場の作業は、顔の上に出す
    const end = prev ? { x: prev.x + (last.x - prev.x) * .55, y: prev.y + (last.y - prev.y) * .55 } : { x: last.x + 10, y: last.y - 58 };
    const at = (p) => `translate(${p.x}px, ${p.y}px)`;
    pk.style.transform = at(end);
    if (anim) anim.cancel();
    if (prev && !calm.matches) anim = pk.animate([{ transform: at(prev) }, { transform: at(end) }], { duration: 850, easing: 'ease-in-out' });
  }

  function renderFlow() {
    const flow = FLOWS[mode], s = flow.steps[step], last = step === flow.steps.length - 1;
    choose('[data-mode]', 'mode', mode);
    $('modeLead').innerHTML = flow.lead;
    $('pkIntro').hidden = mode !== 'pk';
    $('dots').innerHTML = flow.steps.map((x, i) => `<button type="button" data-i="${i}" class="${i === step ? 'cur' : i < step ? 'past' : ''}${x.vs ? ' diff' : ''}"
      aria-label="手順${i + 1}${x.vs ? '（パスワードとの違いあり）' : ''}"${i === step ? ' aria-current="step"' : ''}>${i + 1}</button>`).join('');
    $('stepBody').innerHTML = `<h4>${step + 1}. ${s.t}</h4>${s.part ? `<span class="tag new">${PART[s.part]}</span>` : ''}<p>${s.d}</p>` + (s.vs ? `<div class="vs"><b>✨ パスワードのときは：</b>${s.vs}</div>` : '');
    $('http').innerHTML = s.http;
    $('stepPrev').disabled = step === 0;
    $('stepNext').textContent = !last ? '次の一歩 →' : mode === 'pw' ? 'パスキーだと何が変わる？ →' : '最初から見る';
    $('know').innerHTML = OWNERS.map(([k, c, name]) => {
      const items = KNOW[mode].filter(([o, , from, to]) => o === k && step >= from && (to === undefined || step < to));
      return `<div><h5 class="${c ? c + '-c' : ''}">${name}</h5>` + (items.map(([, label, from]) => `<span class="tag${from === step && step > 0 ? ' new' : ''}">${label}</span>`).join('')
        || `<span class="note">${k === 'http' ? '何も覚えていない（ずっと）' : 'なし'}</span>`) + '</div>';
    }).join('');
    all('.stage .node').forEach((n) => n.classList.toggle('on', s.path.includes(n.dataset.n)));
    all('.stage .edge').forEach((e) => e.classList.toggle('on', s.path.length > 1 && e.dataset.e.split('-').every((k) => s.path.includes(k))));
    movePacket(s);
  }
  all('[data-mode]').forEach((b) => b.addEventListener('click', () => { if (mode !== b.dataset.mode) step = 0; mode = b.dataset.mode; renderFlow(); }));
  $('dots').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    step = +b.dataset.i; renderFlow();
    if (!lab.demo) $('dots').children[step].focus({ preventScroll: true });
  });
  $('stepPrev').addEventListener('click', () => { step--; renderFlow(); });
  $('stepNext').addEventListener('click', () => {
    if (step < FLOWS[mode].steps.length - 1) step++;
    else { step = 0; mode = mode === 'pw' ? 'pk' : 'pw'; }
    renderFlow();
  });

  const WHO = ['HTTP', 'ブラウザ', 'ボブのアプリ'];
  quiz('quiz2', [
    ['番号札を、リクエストに付けて送る', WHO, 1, 'アリスが意識しなくても、ブラウザが自動で付けます。', 'HTTPは運ぶだけ。番号札を持っているのは誰でしょう？'],
    ['届いた番号札が、誰のものか調べる', WHO, 2, '台帳を持っているのは、ボブのアプリだけです。', '台帳を持っているのは誰でしょう？'],
    ['アリスがログイン中だと、覚えておく', WHO, 2, '台帳に書いて覚えているのは、アプリです。ブラウザは、意味の分からない番号を預かっているだけです。', 'HTTPは覚えていません。ブラウザの番号札に、名前は書いてありません。'],
  ]);

  // ================================================================ 3 攻撃
  const M = ['mallory', 'マロリー'], A = ['alice', 'アリス'], W = ['alice', 'アリスのブラウザ'], B = ['bob', 'ボブ'];
  const ATTACKS = [
    { name: '盗む', sub: '画面に仕込んだプログラムで', term: '<b>XSS</b>（Cross-Site Scripting、クロスサイトスクリプティング）。その後の、番号札を盗んで本人になりすますことを、<b>セッションハイジャック</b>といいます', more: '<b>HttpOnly</b> が「画面のプログラムに見せない」、<b>Secure</b> が「HTTPSのときだけ送る」という設定です。根本の対策の「入力された内容を、そのままプログラムとして動かさない」処理は、<b>エスケープ</b>と呼びます。',
      intro: 'ボブのアプリには、誰でも書ける写真のコメント欄があります。書かれた内容を、そのまま画面に出していました。',
      weak: { label: '番号札を、画面のプログラムからも読める', code: '番号札 x8Qz… の設定：\n画面のプログラムにも見せる', raw: 'Set-Cookie: session=x8Qz…; Secure',
        steps: [[M, 'コメント欄に、文章のふりをした<b>小さなプログラム</b>を書き込む'], [A, 'そのページを開く。プログラムが、ボブの画面の一部として動く'], [M, 'プログラムがCookieを読み取り、番号札 <code>x8Qz…</code> がマロリーに届く'], [M, '自分のブラウザに同じ番号を入れて、ボブのページを開く'], [B, '台帳を引く。「アリスさんですね。ようこそ」']],
        out: ['😈 攻撃成功：アリスになりすましました', 'パスワードも確認コードも要りませんでした。ボブにとっては、<b>番号札を持っている人がアリス</b>だからです。'] },
      strong: { label: '画面のプログラムには見せない', code: '番号札 x8Qz… の設定：\n«画面のプログラムには見せない»', raw: 'Set-Cookie: session=x8Qz…; Secure; «HttpOnly»',
        steps: [[M, 'コメント欄に、文章のふりをした<b>小さなプログラム</b>を書き込む'], [A, 'そのページを開く。プログラムが動く'], [W, 'プログラムがCookieを読もうとしても、<b>見せない設定の番号札なので、渡さない</b>'], [M, '番号札が手に入らない']],
        out: ['🛡️ 番号札は盗まれませんでした', 'ただし、<b>プログラムは動いてしまっています</b>。アリスの画面で勝手な操作をされるおそれは残るので、根本の対策は「入力された内容を、そのままプログラムとして動かさない」ことです。'] } },
    { name: '勝手に使わせる', sub: '盗まずに、本人のブラウザから', term: '<b>CSRF</b>（Cross-Site Request Forgery、クロスサイトリクエストフォージェリ）', more: '<b>SameSite</b> が「別のサイトからの送信に付けるか」を決める設定です。<code>None</code> は付ける、<code>Lax</code> は、こうした送信には付けない。画面に埋め込む合言葉は、<b>CSRFトークン</b>と呼びます。',
      intro: '番号札は、ブラウザが<b>自動で</b>付けてくれます。マロリーは、その便利さを逆手に取ります。',
      weak: { label: '番号札だけで判断する', code: '番号札 x8Qz… の設定：\n別のサイトからの送信にも付ける\n\n番号札がアリスのもの → 退会を受け付ける', raw: 'Set-Cookie: session=x8Qz…; Secure; HttpOnly; SameSite=None',
        steps: [[A, 'ボブにログインしたまま、マロリーのサイト「無料占い」を開く'], [M, 'ページに仕込んだフォームが、<b>ボブの「退会する」</b>へ自動で送信する'], [W, '送り先がボブなので、アリスの番号札を<b>自動で付ける</b>'], [B, '台帳を引く。「アリスさんですね。退会を受け付けました」']],
        out: ['😈 攻撃成功：アリスが勝手に退会させられました', 'マロリーは番号札を見てもいません。<b>番号札は「アリスのブラウザから来た」ことを示すだけで、「アリスがそうしたかった」証拠ではありません</b>。'] },
      strong: { label: '別のサイトからは付けない＋合言葉', code: '番号札 x8Qz… の設定：\n«別のサイトからの送信には付けない»\n\n番号札がアリスのもの\n«＋ ボブの画面に埋め込んだ合言葉も届いた» → 受け付ける', raw: 'Set-Cookie: session=x8Qz…; Secure; HttpOnly; «SameSite=Lax»',
        steps: [[A, 'ボブにログインしたまま、マロリーのサイト「無料占い」を開く'], [M, 'ページに仕込んだフォームが、<b>ボブの「退会する」</b>へ自動で送信する'], [W, '別のサイトからの送信なので、<b>番号札を付けない</b>'], [B, '番号札も合言葉もない。「受け付けられません」']],
        out: ['🛡️ 攻撃失敗：退会は受け付けられませんでした', '2つは役割が違います。「付けない設定」は<b>ブラウザ</b>が守り、合言葉は<b>ボブ</b>が確かめます。片方をすり抜けられても、もう片方で止められます。'] } },
    { name: '先に仕込む', sub: 'ログイン前の番号を知っておく', term: '<b>セッション固定攻撃</b>（Session Fixation、セッションフィクセーション）',
      intro: 'ボブのアプリは、ログイン前の人にも番号札を渡しています（買い物かごなどのため）。場所は、みんなで使う共用パソコンです。',
      weak: { label: 'ログイン前の番号を、そのまま使う', code: 'パスワードが正しい\n→ 台帳：いまの番号 m4Lw… に「アリス」と書く',
        steps: [[M, '共用パソコンでボブのページを開き、付いた番号 <code>m4Lw…</code> を<b>控えて</b>席を立つ'], [A, '同じパソコンで、アリスとしてログインする'], [B, '台帳の <code>m4Lw…</code> に「アリス」と書く'], [M, '自分のパソコンから、控えた番号でボブのページを開く'], [B, '台帳を引く。「アリスさんですね。ようこそ」']],
        out: ['😈 攻撃成功：アリスになりすましました', '盗んだのではなく、<b>知っている番号を、アリスに使わせました</b>。'] },
      strong: { label: 'ログインしたら、番号を付け替える', code: 'パスワードが正しい\n→ «新しい番号 x8Qz… を作り»、台帳に「アリス」と書く\n→ «古い番号 m4Lw… は捨てる»',
        steps: [[M, '共用パソコンでボブのページを開き、付いた番号 <code>m4Lw…</code> を<b>控えて</b>席を立つ'], [A, '同じパソコンで、アリスとしてログインする'], [B, '<b>新しい番号</b> <code>x8Qz…</code> を渡し、<code>m4Lw…</code> は捨てる'], [M, '自分のパソコンから、控えた番号でボブのページを開く'], [B, '「その番号は台帳にありません」']],
        out: ['🛡️ 攻撃失敗：控えた番号は使えませんでした', '開発に使う部品の多くは、<b>ログイン時に番号を自動で付け替えます</b>。自作するときや、設定を変えるときに注意します。'] } },
    { name: '入口でだます', sub: '偽サイトで、本人に入力させる', term: '<b>フィッシング</b>（Phishing）。届いたものをすぐに中継するので、中継型と呼ばれます',
      intro: 'ここだけは番号札ではなく、最初の「① 確かめる」を狙います。マロリーは、本物そっくりの <code>print-bob.example</code> を用意しました（本物は <code>print.bob.example</code>）。',
      weak: { label: 'パスワード＋6桁の確認コード', code: 'パスワードが正しい ＋ 確認コードが正しい\n→ アリス本人とみなす',
        steps: [[A, 'メールのリンクから偽サイトを開き、本物だと思ってパスワードと確認コードを入力する'], [M, '届いた2つを、<b>すぐに本物のボブへ送る</b>'], [B, '「どちらも正しい。アリスさんですね」と、番号札を<b>マロリーに</b>渡す']],
        out: ['😈 攻撃成功：マロリーがアリスとしてログインしました', '確認コードも、<b>人が入力できるものは、人がだまされると渡せてしまいます</b>。それでも、パスワードだけよりはずっと安全です。'] },
      strong: { label: 'パスキー', code: '«今回渡した文字列への、アリスのサイン ＋ 自分のサイト向けのサイン»\n→ アリス本人とみなす',
        steps: [[A, 'メールのリンクから偽サイトを開き、本物だと思ってパスキーでログインしようとする'], [W, 'アドレスを見て、「<code>print-bob.example</code> 用のパスキーはありません」'], [M, '中継できるものが、何も手に入らない']],
        out: ['🛡️ 攻撃失敗：アリスはだまされたのに、破られませんでした', '偽サイトを見分けたのは、<b>人の目ではなくブラウザ</b>です。ただし、「パスキーが使えないときはパスワードで」という入口が残っていると、そちらを狙われます。'] } },
  ];
  let atk = 0, guard = 'weak', atkRun = 0;
  $('atkPick').innerHTML = ATTACKS.map((x, i) => `<button type="button" data-atk="${i}">${i + 1}. ${x.name}<small>${x.sub}</small></button>`).join('');
  function renderAtk() {
    atkRun++;
    const x = ATTACKS[atk];
    choose('[data-atk]', 'atk', String(atk));
    $('atkTitle').textContent = `手口${atk + 1}：${x.name}`;
    $('atkIntro').innerHTML = x.intro;
    $('atkMore').innerHTML = `<p>正式な名前：${x.term}。</p>` + (x[guard].raw ? `<p>いま選んでいる対策を、実際の通信で書くと、こうなります。</p><pre class="http">${mark(x[guard].raw)}</pre>` : '') + (x.more ? `<p class="note">${x.more}</p>` : '');
    $('atkGuard').innerHTML = ['weak', 'strong'].map((g) => `<button type="button" data-guard="${g}">${x[g].label}</button>`).join('');
    choose('[data-guard]', 'guard', guard);
    $('atkCode').innerHTML = mark(x[guard].code);
    $('atkLog').innerHTML = $('atkOut').innerHTML = '';
  }
  $('atkPick').addEventListener('click', (e) => { const b = e.target.closest('[data-atk]'); if (b) { atk = +b.dataset.atk; guard = 'weak'; renderAtk(); } });
  $('atkGuard').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    guard = b.dataset.guard; renderAtk();
    if (!lab.demo) document.querySelector(`[data-guard="${guard}"]`).focus({ preventScroll: true });
  });
  $('atkRun').addEventListener('click', async () => {
    const { steps, out } = ATTACKS[atk][guard], my = ++atkRun, fast = lab.fast;
    $('atkLog').innerHTML = $('atkOut').innerHTML = '';
    for (const [[k, name], text] of steps) {
      $('atkLog').insertAdjacentHTML('beforeend', `<li class="by-${k}"><b class="${k}-c">${name}</b>：${text}</li>`);
      if (!calm.matches && !fast) await new Promise((r) => setTimeout(r, 1200));
      if (my !== atkRun) return; // 途中で切り替えられたら止める
    }
    $('atkOut').innerHTML = result(guard === 'weak' ? 'bad' : 'good', ...out);
  });
  renderAtk();

  quiz('quiz3', [
    ['6桁の確認コードも使ってログインした後に、番号札を盗まれた。マロリーは入れる？', ['入れる', '入れない'], 0, '確認コードが守るのは入口です。番号札は「もう確かめた人」の印なので、改めて聞かれません。', '番号札が届いたとき、ボブは台帳を引くだけでした。もう一度確認コードを聞いていましたか？'],
    ['通信をHTTPSにすれば、4つの手口は防げる？', ['防げる', '防げない'], 1, 'HTTPSが守るのは通信の途中です。4つとも、暗号化された通信の向こう側で起きています。', '4つの手口の中に、通信の途中を盗み見たものはありましたか？'],
  ]);

  // ================================================================ 4-1 終わり方
  // [アリスのCookie, ボブの台帳, 結果の種類, 見出し, 説明]
  const END = {
    login: [1, 1, '', 'アリスもマロリーも入れる状態です', '同じ番号札なので、ボブには見分けがつきません。'],
    cookie: [0, 1, 'bad', '😈 マロリーは、まだ入れます', 'アリスの画面はログアウトしたように見えます。でも、<b>台帳に番号が残っている</b>ので、控えはまだ有効です。'],
    logout: [0, 0, 'good', '🛡️ マロリーも締め出せました', '<b>これが正しいログアウト</b>です。台帳にない番号は、誰が持ってきても無効です。'],
    expire: [1, 0, 'good', '🛡️ 期限が切れて、マロリーも入れなくなりました', 'ログアウトを忘れても、期限があれば被害を抑えられます。ただし、<b>マロリーが使い続けると「放置」にならない</b>ので、「ログインから最長で何時間」という期限も合わせて決めます。'],
  };
  function setEnd(k) {
    const [c, l, cls, head, text] = END[k];
    choose('[data-end]', 'end', k);
    const box = (ok, title, big, note) => `<div class="gate ${ok ? 'good' : 'skip'}"><b>${title}</b><p class="code">${big}</p><p>${note}</p></div>`;
    $('endState').innerHTML = box(c && l, 'アリスのブラウザ', c ? '🎫 x8Qz…' : 'なし', c ? (l ? '開くと、ログイン中' : '番号札はあるが、もう無効') : '開くと、ログイン画面') + '<div class="gate-arrow">→</div>' +
      box(l, 'ボブの台帳', l ? '📒 アリス' : 'なし', l ? 'x8Qz… はアリス' : 'x8Qz… は知らない番号') + '<div class="gate-arrow">←</div>' +
      `<div class="gate ${l ? 'bad' : 'skip'}"><b class="mallory-c">マロリーの控え</b><p class="code">🎫 x8Qz…</p><p>${l ? '開くと、アリスとして入れる' : '開いても、ログイン画面'}</p></div>`;
    $('endOut').innerHTML = result(cls, head, text);
  }
  all('[data-end]').forEach((b) => b.addEventListener('click', () => setEnd(b.dataset.end)));
  setEnd('login');

  // ================================================================ まとめ
  const checks = all('#checklist input');
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('loginlab-check')) || []; } catch (e) {}
  checks.forEach((c, i) => {
    c.checked = !!saved[i];
    c.addEventListener('change', () => { try { localStorage.setItem('loginlab-check', JSON.stringify(checks.map((x) => x.checked))); } catch (e) {} });
  });

  // ================================================================ 巻末 Springの実装イメージ
  $('spring').innerHTML = [
    ['Cookieの条件と期限（application.yml）', `server:
  servlet:
    session:
      timeout: «30m»           # 使わないまま30分で、台帳から消す
      cookie:
        secure: «true»         # HTTPSのときだけ送る
        http-only: «true»      # 画面のプログラムに読ませない
        same-site: «lax»       # 別サイトからのPOSTなどに付けない`],
    ['入口の設定', `@Bean
SecurityFilterChain security(HttpSecurity http) throws Exception {
  http
    .authorizeHttpRequests(a -> a.anyRequest().authenticated())
    .«formLogin»(Customizer.withDefaults())      // 従来：パスワード
    .«webAuthn»(w -> w                           // 最近：パスキー
      .rpId("print.bob.example")
      .allowedOrigins("https://print.bob.example"));
  // 番号の付け替え、CSRF対策、ログアウトは、書かなくても有効
  return http.build();
}`],
    ['自分たちにしか書けない部分（認可）', `@GetMapping("/orders/{id}")
Order order(@PathVariable Long id, Principal user) {
  // user は、Springが番号札から思い出してくれた人
  return orders.«findByIdAndUserId(id, user.getName())»
      .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
}`],
  ].map(([t, src]) => `<h4>${t}</h4><pre class="http">${mark(src)}</pre>`).join('');

  // ================================================================ 講義モードとの接続
  Object.assign(lab, {
    showChapter,
    chapter: () => current,
    resetChat() { sent.length = 0; renderChat(); },
    plan: () => plan,
    setPlan,
    flow: () => ({ mode, step }),
    setFlow(m, i) { mode = m; step = i; renderFlow(); },
    atk: () => ({ i: atk, guard }),
    setAtk(i, g) { atk = i; guard = g; renderAtk(); },
    setEnd,
    clearQuiz(id) {
      all('#' + id + ' .case').forEach((c) => { all('button', c).forEach((b) => b.classList.remove('correct', 'wrong')); c.querySelector('.exp').hidden = true; });
    },
    // 講義をやめて自習に戻るとき、講義が答えたクイズを消して、自分で解けるようにする
    leave() { Object.keys(lab.QUIZ).forEach(lab.clearQuiz); },
  });

  // ================================================================ 起動
  applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
  const fromHash = () => { const m = /^#ch([0-5])$/.exec(location.hash); return m ? +m[1] : 0; };
  showChapter(fromHash());
  window.addEventListener('hashchange', () => { if (fromHash() !== current) showChapter(fromHash()); });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
