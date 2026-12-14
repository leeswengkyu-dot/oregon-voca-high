import './style.css';
import { STAGES, TOPICS, ALL_WORDS, WORD_BY_ID, topicById } from './data/words.js';
import { stageById, wordProgress, levelProgress, masteryFor, masterySummary, reviewCandidates, quizForTopic, matchingWords, passingScore, clozeExample } from './data/levels.js';
import { SCENES, sceneById, sceneForUnit } from './data/scenes.js';
import { LAB_INFO, CSAT_LEVELS, CSAT_TYPE_INFO, CSAT_ITEMS, labItems, csatItems } from './data/csat-labs.js';
import { frequentExpressions, meaningSenses, confusableWords } from './data/learning-metadata.js';
import { api, isOnline, isStudentSessionError, store } from './db.js';
import { parseContentWorkbook } from './excel.js';

// ================= 공통 도우미 =================
const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sample = (a, n) => shuffle(a).slice(0, n);
const $ = (sel, root = app) => root.querySelector(sel);
const $$ = (sel, root = app) => [...root.querySelectorAll(sel)];

const RANKS = [
  { min: 0, name: 'Starter', icon: '🚀' },
  { min: 50, name: 'Explorer', icon: '📘' },
  { min: 150, name: 'Challenger', icon: '🔥' },
  { min: 300, name: 'Achiever', icon: '🏅' },
  { min: 500, name: 'Master', icon: '🏆' },
];
const rankOf = (n) => RANKS.filter((r) => n >= r.min).pop();
const nextRank = (n) => RANKS.find((r) => r.min > n);

// ---- 소리: 발음(TTS)과 효과음 ----
// 기기마다 음성이 늦게 로드되거나(크롬), 첫 터치 전에는 소리를 막거나(아이폰·안드로이드),
// 취소 직후 바로 말하면 소리가 사라지는(크롬) 문제가 있어 아래처럼 보완합니다.
const hasTTS = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
let enVoice = null; let voicesChecked = false; let ttsUnlocked = false; let speakTimer = null;
let speechFallbackTimer = null; let speechSequence = 0; let activeSpeech = null;
function pickVoice() {
  if (!hasTTS) return;
  const all = speechSynthesis.getVoices();
  if (all.length) voicesChecked = true;
  const vs = all.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const us = vs.filter((v) => /en[-_]US/i.test(v.lang));
  enVoice = us.find((v) => /Google|Samantha|Aria|Jenny|Ava|Zira|Natural/i.test(v.name))
    || us[0] || vs.find((v) => /GB|AU/i.test(v.lang)) || vs[0] || null;
}
if (hasTTS) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
  speechSynthesis.onvoiceschanged = pickVoice;
  // 일부 브라우저는 voiceschanged 이벤트를 보내지 않아 몇 번 더 확인
  let tries = 0; const poll = setInterval(() => { pickVoice(); if (enVoice || ++tries > 20) { voicesChecked = true; clearInterval(poll); } }, 250);
  // 첫 터치 때 무음 발화로 음성 기능을 깨워 둠 (모바일 자동재생 제한 대응)
  const unlock = () => {
    if (ttsUnlocked) return; ttsUnlocked = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'en-US'; speechSynthesis.speak(u); } catch { /* noop */ }
    try { speechSynthesis.resume(); } catch { /* noop */ }
  };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
}
function settleSpeech(sequence) {
  if (!activeSpeech || activeSpeech.sequence !== sequence) return;
  clearTimeout(speechFallbackTimer); speechFallbackTimer = null;
  const resolve = activeSpeech.resolve; activeSpeech = null; resolve();
}
function interruptSpeech() {
  speechSequence++;
  clearTimeout(speakTimer); speakTimer = null;
  clearTimeout(speechFallbackTimer); speechFallbackTimer = null;
  if (activeSpeech) { const resolve = activeSpeech.resolve; activeSpeech = null; resolve(); }
  if (hasTTS && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
}
function speak(text, rate = 0.85) {
  interruptSpeech();
  return speakPart(text, rate, speechSequence);
}
function speakPart(text, rate = 0.85, sequence = speechSequence) {
  if (!hasTTS || !text) return Promise.resolve();
  if (!enVoice) pickVoice();
  return new Promise((resolve) => {
    activeSpeech = { sequence, resolve };
    // 취소 직후 곧바로 말하면 크롬에서 소리가 사라지므로 잠깐 쉬고 말함
    speakTimer = setTimeout(() => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = enVoice ? enVoice.lang : 'en-US'; u.rate = rate; u.pitch = 1.05; u.volume = 1;
      if (enVoice) u.voice = enVoice;
      u.onend = () => settleSpeech(sequence);
      u.onerror = () => settleSpeech(sequence);
      // 일부 모바일 브라우저가 종료 이벤트를 누락해도 진행이 멈추지 않도록 안전 타이머를 둡니다.
      speechFallbackTimer = setTimeout(() => settleSpeech(sequence), Math.max(4000, text.length * 220));
      try { speechSynthesis.resume(); } catch { /* noop */ }
      speechSynthesis.speak(u);
    }, 80);
  });
}
async function speakExamples(first, second, onStep = () => {}) {
  interruptSpeech();
  const sequence = speechSequence;
  const texts = [first, second].filter(Boolean);
  for (let index = 0; index < texts.length; index++) {
    if (sequence !== speechSequence) return;
    onStep(index);
    await speakPart(texts[index], .78, sequence);
    if (sequence !== speechSequence) return;
    if (index < texts.length - 1) await new Promise((resolve) => setTimeout(resolve, 320));
  }
  if (sequence === speechSequence) onStep(-1);
}
function stopSpeak() { interruptSpeech(); }
function voiceHelp(always = false) {
  const st = voiceStatus();
  if (st.ok && !always) return '';
  return `<div class="voice-help ${st.ok ? 'ok' : ''}"><b>${st.ok ? '🔊' : '🔇'} ${st.msg}</b>
    ${st.ok ? '<small>소리가 안 들리면 기기 음량과 무음(매너) 모드를 확인해 주세요.</small>' : `<ul>
      <li><b>윈도우 PC</b>: 설정 → 시간 및 언어 → 음성 → 음성 추가 → <i>English (United States)</i> 설치 후 새로고침 (크롬·엣지 권장)</li>
      <li><b>안드로이드</b>: 설정 → 일반 → 텍스트 음성 변환 → Google 음성 엔진 → 영어(미국) 음성 데이터 설치</li>
      <li><b>아이폰·아이패드</b>: 설정 → 손쉬운 사용 → 읽기 및 말하기 → 음성 → 영어 음성 다운로드, 무음 모드 해제</li>
      <li>카카오톡·네이버 앱 안에서 열었다면 <b>크롬이나 사파리</b>로 다시 열어 주세요.</li></ul>`}</div>`;
}
function voiceStatus() {
  if (!hasTTS) return { ok: false, msg: '이 브라우저는 읽어 주기 기능을 지원하지 않아요. 크롬이나 사파리로 열어 주세요.' };
  if (enVoice) return { ok: true, msg: `영어 음성: ${enVoice.name}` };
  if (!voicesChecked) return { ok: false, msg: '음성을 불러오는 중이에요. 잠시 뒤 다시 눌러 주세요.' };
  return { ok: false, msg: '이 기기에 영어 음성이 없어요. 아래 방법으로 영어 음성을 추가해 주세요.' };
}
let actx = null;
function beep(good) {
  if (!state.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = good ? [660, 880] : [220, 180];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(); const g = actx.createGain();
      o.type = good ? 'triangle' : 'sawtooth'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, actx.currentTime + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.18, actx.currentTime + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + i * 0.12 + 0.18);
      o.connect(g).connect(actx.destination); o.start(actx.currentTime + i * 0.12); o.stop(actx.currentTime + i * 0.12 + 0.2);
    });
  } catch { /* 소리를 못 내는 환경 */ }
}
function confetti() {
  const box = document.createElement('div'); box.className = 'confetti';
  const items = ['⭐', '⭐', '🍃', '🎉', '✨'];
  for (let i = 0; i < 26; i++) {
    const s = document.createElement('span'); s.textContent = items[i % items.length];
    s.style.left = Math.random() * 100 + 'vw'; s.style.animationDelay = Math.random() * 0.5 + 's';
    s.style.fontSize = 18 + Math.random() * 18 + 'px'; box.appendChild(s);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 2600);
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2200);
}

// ================= 상태 =================
const state = {
  me: null,             // { id, name, class_name, acorns, badges, progress, token }
  sound: store.get('ovh_sound', true),
  subtitle: store.get('ovh_sub', true),
  stage: stageById(store.get('ovh_stage', 'grade1')).id,
  teacherPw: null,
  parentReady: false,
  restoreError: null,
};
const courseForClassName = (name='') => /고\s*[23]|고2|고3|2\s*[~～-]\s*3/i.test(name) ? 'grade23' : 'grade1';
const displayClassName = (name='') => courseForClassName(name) === 'grade23' ? '고2~3반' : '고1반';
const COURSE_LOGIN_CHOICES = [
  { id: 'grade1', name: '고1반' },
  { id: 'grade23', name: '고2~3반' },
];
const csatLevelForCourse = (course) => course === 'grade23' ? 'grade3' : 'grade1';
const teacherCourseLearned = (student, course) => {
  const counts = student.learned_by_stage || {};
  if (course === 'grade1') return Math.min(200, Number(counts.grade1_course ?? counts.prep ?? counts.grade1 ?? 0));
  return Math.min(400, Number(counts.grade23 ?? 0) || Number(counts.grade2 ?? 0) + Number(counts.grade3 ?? 0));
};
const diagnosticKey = (course) => `ovh_diagnostic:${state.me?.id || 'guest'}:${course}`;
const reviewKey = () => `ovh_review_schedule:${state.me?.id || 'guest'}`;
const reviewSchedule = () => store.get(reviewKey(), {});
function recordReviewAnswers(kind, answers=[]) {
  if (kind === 'learn' || kind === 'diagnostic') return;
  const schedule = reviewSchedule(); const now = Date.now(); const gaps = [1, 3, 7, 14];
  answers.forEach(({ id, ok }) => {
    if (!id) return;
    const row = schedule[id] || { streak: 0, step: 0, dueAt: now };
    if (ok) {
      row.streak += 1;
      if (row.streak >= 3) { delete schedule[id]; return; }
      row.step = Math.min(row.step + 1, gaps.length - 1);
    } else {
      row.streak = 0; row.step = 0;
    }
    row.dueAt = now + gaps[row.step] * 864e5;
    row.lastType = kind; schedule[id] = row;
  });
  store.set(reviewKey(), schedule);
}
const session = {
  get: () => store.get('ovh_session', null),
  set: (v) => store.set('ovh_session', v),
  remember: (me) => store.set('ovh_session', { id: me.id, token: me.token, profile: me, savedAt: Date.now() }),
  clear: () => store.del('ovh_session'),
};

async function restoreStudentSession() {
  const saved = session.get();
  if (!saved?.id || !saved?.token) { state.restoreError = null; return false; }
  try {
    const me = await api.state(saved.id, saved.token);
    state.me = me; state.restoreError = null; session.remember(me);
    if (!store.get('ovh_course_chosen', false)) state.stage = courseForClassName(me.class_name);
    return true;
  } catch (error) {
    if (isStudentSessionError(error)) {
      session.clear(); state.me = null; state.restoreError = null;
      return false;
    }
    state.restoreError = '서버와 연결하지 못했어요. 로그인 정보는 이 기기에 안전하게 남아 있어요.';
    return false;
  }
}

async function save(result) {
  result.requestId ||= crypto.randomUUID();const savedRoute=location.hash;
  for(;;){
    try{
      const me=await api.saveResult(state.me.id,state.me.token,result),before=rankOf(state.me.acorns);state.me=me;session.remember(me);recordReviewAnswers(result.kind,result.words);
      document.getElementById('save-retry-banner')?.remove();
      if(location.hash!==savedRoute)return new Promise(()=>{});
      const after=rankOf(me.acorns);if(after.min>before.min)setTimeout(()=>{confetti();toast(`${after.icon} ${after.name}(으)로 승급했어요!`);},600);
      return;
    }catch(error){
      if(location.hash!==savedRoute)return new Promise(()=>{});
      let banner=document.getElementById('save-retry-banner');if(!banner){banner=document.createElement('div');banner.id='save-retry-banner';banner.className='save-banner';banner.setAttribute('role','alert');app.prepend(banner);}
      banner.innerHTML=`<p>기록을 저장하지 못했어요. ${esc(error.message)}</p><button class="btn small" id="retry-result">다시 저장하기</button>`;
      await new Promise(resolve=>{document.getElementById('retry-result').onclick=()=>{document.getElementById('retry-result').disabled=true;resolve();};});
    }
  }
}
const learnedIn = (topic) => topic.words.filter((w) => wordProgress(state.me.progress, w)[0] > 0).length;

// ================= 라우터 =================
const routes = {};
let activeRouteTimer = null;
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
window.addEventListener('hashchange', render);
async function render() {
  if (activeRouteTimer) { clearInterval(activeRouteTimer); activeRouteTimer = null; }
  stopSpeak();
  if (api.needsPasswordSetup?.()) return routes.setPassword();
  const [path, ...args] = (location.hash.replace(/^#\/?/, '') || 'home').split('/');
  if (path === 'teacher') return routes.teacher();
  if (path === 'parent') return routes.parent();
  if (!state.me && state.restoreError) return routes.reconnect();
  if (!state.me) return routes.login();
  const fn = routes[path] || routes.home;
  window.scrollTo(0, 0);
  return fn(...args.map(decodeURIComponent));
}

routes.setPassword = async () => {
  app.innerHTML = `<div class="login">
    <img class="login-logo small" src="/logo.png" alt="뉴오리건영어학원">
    <h1 class="title-kid">관리자 계정 만들기</h1>
    <p class="muted">앞으로 선생님 화면에 로그인할 비밀번호를 정해 주세요.</p>
    <form class="card form" id="setup-password-form">
      <label for="setup-password">새 비밀번호 (8자 이상)</label>
      <input id="setup-password" type="password" minlength="8" autocomplete="new-password" required>
      <label for="setup-password-confirm">비밀번호 확인</label>
      <input id="setup-password-confirm" type="password" minlength="8" autocomplete="new-password" required>
      <p class="err" id="setup-password-error" role="alert"></p>
      <button class="btn big primary">비밀번호 설정하기</button>
    </form>
  </div>`;
  $('#setup-password-form').onsubmit = async (event) => {
    event.preventDefault();
    const password=$('#setup-password').value;
    if(password!==$('#setup-password-confirm').value){$('#setup-password-error').textContent='비밀번호가 서로 달라요';return;}
    const button=event.submitter;button.disabled=true;
    try{await api.completePasswordSetup(password);state.teacherPw='authenticated';location.hash='#/teacher';toast('관리자 계정이 준비됐어요');render();}
    catch(error){$('#setup-password-error').textContent=error.message;button.disabled=false;}
  };
};

function topbar(title, back = '#/home') {
  return `<header class="topbar">
    <a class="back" href="${back}" aria-label="뒤로">←</a>
    <h1>${title}</h1>
    <span class="acorn-pill">⭐ ${state.me ? state.me.acorns : 0}</span>
  </header>`;
}

// ================= 로그인 =================
routes.login = async () => {
  app.innerHTML = `<div class="login">
    <img class="login-logo" src="/logo.png" alt="뉴오리건영어학원">
    <h1 class="title-kid">Oregon Voca <span>High</span></h1>
    <p class="sub">고1 핵심 200 · 고2~3 파이널 빈출 400</p>
    <form class="card form" id="f">
      <label>우리 반</label>
      <div class="class-pick" id="classes"><span class="muted">불러오는 중…</span></div>
      <label for="nm">이름</label>
      <input id="nm" maxlength="20" autocomplete="off" placeholder="예) 김하늘" required>
      <label for="pin">비밀번호 (숫자 4자리)</label>
      <input id="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" type="password" placeholder="••••" required>
      <p class="hint">처음이면 이름과 비밀번호를 정해 바로 학습할 수 있어요.</p>
      <p class="err" id="err"></p>
      <button class="btn big primary" type="submit">학습 시작</button>
    </form>
    <a class="teacher-link" href="#/teacher">👩‍🏫 선생님 화면</a>
    ${isOnline ? '' : '<p class="demo">체험 모드: 기록이 이 기기에만 저장돼요</p>'}
  </div>`;
  let classId = store.get('ovh_last_class', null);
  try {
    const box = $('#classes');
    if (!COURSE_LOGIN_CHOICES.some((course) => course.id === classId)) classId = null;
    box.innerHTML = COURSE_LOGIN_CHOICES.map((course) => `<button type="button" class="chip ${course.id === classId ? 'on' : ''}" data-id="${course.id}">${esc(course.name)}</button>`).join('');
    box.onclick = (e) => {
      const b = e.target.closest('.chip'); if (!b) return;
      classId = b.dataset.id; $$('.chip', box).forEach((x) => x.classList.toggle('on', x === b));
    };
  } catch (e) { $('#classes').innerHTML = `<span class="err">반 목록을 못 불러왔어요 (${esc(e.message)})</span>`; }
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#err'); err.textContent = '';
    if (!classId) { err.textContent = '우리 반을 골라 주세요'; return; }
    const btn = $('#f button[type=submit]'); btn.disabled = true;
    try {
      const me = await api.enterCourse(classId, $('#nm').value, $('#pin').value);
      state.me = me; session.remember(me); state.restoreError = null; store.set('ovh_last_class', classId);
      state.stage = courseForClassName(me.class_name); store.set('ovh_stage', state.stage);
      speak('Welcome, explorer!');
      go('#/home');
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  };
};

routes.reconnect = () => {
  app.innerHTML = `<div class="login">
    <img class="login-logo" src="/logo.png" alt="뉴오리건영어학원">
    <h1 class="title-kid">로그인을 복원하는 중이에요</h1>
    <p class="muted">저장된 로그인은 지우지 않았어요.<br>인터넷 연결을 확인한 뒤 다시 시도해 주세요.</p>
    <p class="err" id="restore-error">${esc(state.restoreError || '')}</p>
    <button class="btn big primary" id="restore-session">다시 연결하기</button>
    <button class="btn ghost" id="restore-logout">다른 학생으로 로그인</button>
  </div>`;
  $('#restore-session').onclick = async () => {
    const button = $('#restore-session'); button.disabled = true; button.textContent = '연결하는 중…';
    await restoreStudentSession();
    if (state.me || !state.restoreError) render();
    else { button.disabled = false; button.textContent = '다시 연결하기'; $('#restore-error').textContent = state.restoreError; }
  };
  $('#restore-logout').onclick = () => { session.clear(); state.restoreError = null; render(); };
};

routes.parent = async () => {
  if (!state.parentReady) {
    app.innerHTML=`<div class="login"><img class="login-logo small" src="/logo.png" alt="뉴오리건영어학원"><h1 class="title-kid">보호자 화면</h1><p class="muted">연결된 자녀의 주간 학습량과 취약단어 수만 확인합니다.</p><form class="card form" id="pf"><label>보호자 이메일</label><input id="pemail" type="email" autocomplete="username" required><label>비밀번호</label><input id="ppw" type="password" autocomplete="current-password" required><p class="err" id="perr"></p><button class="btn big primary">확인하기</button></form><a class="teacher-link" href="#/home">← 학생 화면으로</a></div>`;
    $('#pf').onsubmit=async(e)=>{e.preventDefault();try{await api.parentLogin($('#pemail').value,$('#ppw').value);state.parentReady=true;render();}catch(ex){$('#perr').textContent=ex.message;}};return;
  }
  try {
    const children=await api.parentOverview();
    app.innerHTML=`<header class="topbar t"><a class="back" href="#/home" aria-label="학생 화면으로">←</a><h1>👨‍👩‍👧 보호자 학습 리포트</h1><button class="btn ghost small" id="pout">나가기</button></header><div class="page wide"><p class="muted">학습량과 복습이 필요한 단어만 표시하며, 다른 학생과 비교하지 않습니다.</p><div class="parent-grid">${children.map(c=>{const mastery=c.mastery||{};const weak=(c.weak_word_details||[]).map(item=>({item,word:WORD_BY_ID[item.word_id]})).filter(x=>x.word);return `<article class="card parent-report"><div class="report-head"><div><span class="level-kicker">${esc(c.class_name)}</span><h2>${esc(c.name)} 학생</h2></div><span class="report-points">⭐ ${c.acorns}</span></div><div class="stat-row"><div class="stat"><b>${c.week_sessions}</b><small>최근 7일</small></div><div class="stat"><b>${c.month_sessions??c.week_sessions}</b><small>최근 30일</small></div><div class="stat"><b>${c.learned}</b><small>익힌 단어</small></div><div class="stat"><b>${c.weak_words}</b><small>복습 필요</small></div></div><div class="mastery-mini"><span>학습 중 <b>${mastery.learning||0}</b></span><span>안정적 <b>${mastery.solid||0}</b></span><span>완전 암기 <b>${mastery.mastered||0}</b></span></div><h3>우선 복습 단어</h3><div class="weak-chips">${weak.length?weak.map(({item,word})=>`<span><b>${esc(word.en)}</b> ${esc(word.ko)} <small>오답 ${item.wrong}</small></span>`).join(''):'<span class="muted">현재 우선 복습 단어가 없어요.</span>'}</div><p class="muted small">최근 활동 ${c.last_active?new Date(c.last_active).toLocaleString('ko-KR'):'-'}</p></article>`;}).join('')||'<div class="card"><p class="muted">연결된 학생이 없어요. 학원 관리자에게 보호자 연결을 요청해 주세요.</p></div>'}</div></div>`;
    $('#pout').onclick=async()=>{await api.parentLogout();state.parentReady=false;go('#/home');};
  } catch(ex){state.parentReady=false;toast(ex.message);render();}
};

// ================= 홈(숲 지도) =================
routes.home = async () => {
  const me = state.me; const r = rankOf(me.acorns); const nx = nextRank(me.acorns);
  const pct = nx ? Math.round(((me.acorns - r.min) / (nx.min - r.min)) * 100) : 100;
  const topics = TOPICS.filter((t) => t.stage === state.stage);
  const stage = stageById(state.stage);
  const lp = levelProgress(me.progress, TOPICS, stage.id);
  const stageWords = topics.flatMap((topic) => topic.words);
  const mastery = masterySummary(me.progress, stageWords);
  const reviewCount = reviewCandidates(me.progress, stageWords, stageWords.length).length;
  let assignments = [];
  try { assignments = await api.studentAssignments(me.id, me.token); } catch { /* 과제는 보조 정보 */ }
  app.innerHTML = `
  <header class="hero">
    <div class="hero-row">
      <img src="/emblem.png" alt="" class="emblem">
      <div class="hero-txt">
        <div class="academy">New Oregon English Academy</div>
        <div class="hello">${r.icon} <b>${esc(me.name)}</b> 학생, 반가워요!</div>
        <div class="muted small">${esc(displayClassName(me.class_name))} · ${r.name}</div>
      </div>
      <button class="icon-btn" id="menu" aria-label="설정">⚙️</button>
    </div>
    <div class="rank-bar"><div style="width:${pct}%"></div></div>
    <div class="rank-meta"><span>⭐ 포인트 ${me.acorns}개</span><span>${nx ? `${nx.icon} ${nx.name}까지 ${nx.min - me.acorns}개` : '최고 계급 달성! 🏆'}</span></div>
  </header>

  <nav class="stage-tabs">
    ${STAGES.map((s) => `<button class="stage-tab ${s.id === state.stage ? 'on' : ''}" data-s="${s.id}"><span class="course-code">${s.icon}</span><span><b>${s.label}</b><small>${s.name} · ${s.target}단어</small></span></button>`).join('')}
  </nav>

  <section class="level-summary" aria-label="선택한 레벨 학습 현황">
    <div><span class="level-kicker">${stage.grade}</span><h2>${stage.description}</h2><p>${stage.skills}</p></div>
    <div class="level-counter"><strong>${lp.learned}<small> / ${lp.total}</small></strong><span>학습한 단어 · ${stage.units}개 단원</span></div>
    <div class="level-track" role="progressbar" aria-label="레벨 진도" aria-valuenow="${lp.learned}" aria-valuemin="0" aria-valuemax="${lp.total}"><i style="width:${lp.learned/lp.total*100}%"></i></div>
  </section>
  ${store.get(diagnosticKey(stage.id), null) ? '' : `<section class="diagnostic-callout"><div><span class="diagnostic-mark">20</span><div><h2>먼저 실력을 확인해 보세요</h2><p>20문항 진단으로 새 단어와 복습 단어의 비율을 맞춥니다.</p></div></div><a class="btn primary" href="#/diagnostic/${stage.id}">진단 시작</a></section>`}
  <section class="study-focus" aria-label="오늘의 학습 추천">
    <div class="focus-copy">
      <span class="focus-icon" aria-hidden="true">🧠</span>
      <div><span class="level-kicker">오늘의 추천</span><h2>오늘의 집중 복습</h2>
      <p>${reviewCount ? `틀렸거나 아직 익숙하지 않은 ${reviewCount}개 단어를 먼저 복습해 보세요.` : '현재 취약 단어가 없어요. 새 단원을 학습하면 맞춤 복습이 준비됩니다.'}</p></div>
    </div>
    <div class="mastery-strip" aria-label="단어 숙련도">
      <span><i class="m-new"></i><b>${mastery.new}</b><small>처음 봄</small></span>
      <span><i class="m-learning"></i><b>${mastery.learning}</b><small>학습 중</small></span>
      <span><i class="m-solid"></i><b>${mastery.solid}</b><small>안정적</small></span>
      <span><i class="m-mastered"></i><b>${mastery.mastered}</b><small>완전 암기</small></span>
    </div>
    <a class="btn primary review-start ${reviewCount ? '' : 'disabled'}" href="${reviewCount ? `#/review/${stage.id}` : '#/home'}" ${reviewCount ? '' : 'aria-disabled="true"'}>집중 복습 시작 →</a>
  </section>
  <section class="academy-labs" aria-labelledby="academy-labs-title">
    <div class="section-head"><div><span class="level-kicker">수능 사고력</span><h2 class="sec" id="academy-labs-title">수능 기초 연구소</h2></div><a href="#/csat/${csatLevelForCourse(state.stage)}" class="mini-link">수능훈련 보기 →</a></div>
    <div class="lab-home-grid">
      ${Object.entries(LAB_INFO).map(([key,info])=>`<a class="lab-home-card ${key}" href="#/lab/${key}/core"><span>${info.icon}</span><div><b>${info.title}</b><small>${info.description}</small></div><i>기본 코스 →</i></a>`).join('')}
    </div>
  </section>
  <section>
    ${assignments.length ? `<div class="card assignment-card"><h2 class="sec">📌 선생님 과제</h2>${assignments.slice(0, 5).map((a) => `<a class="class-row" href="#/topic/${encodeURIComponent(a.unit_id)}"><b>${esc(a.title_ko || a.unit_id)}</b><span>${a.due_at ? new Date(a.due_at).toLocaleDateString('ko-KR') + '까지' : '기한 없음'} →</span></a>`).join('')}</div>` : ''}
    <h2 class="sec">${stage.name} 단원 목록</h2>
    <div class="trail">
      ${topics.map((t, i) => {
        const n = learnedIn(t); const badge = me.badges.includes('topic:' + t.id);
        return `<a class="village ${i % 2 ? 'r' : 'l'}" href="#/topic/${t.id}">
          <span class="v-icon" aria-hidden="true">${t.icon}</span>
          <span class="v-name">${t.name}<small>${esc(t.theme)} · ${t.en}</small></span>
          <span class="v-prog"><i style="width:${Math.round(n / t.words.length * 100)}%"></i></span>
          <span class="v-count">${badge ? '🏅' : `${n}/${t.words.length}`}</span>
        </a>`;
      }).join('')}
    </div>
  </section>

  <section class="two">
    <div class="card">
      <h3>🏆 우리 반 누적 랭킹 TOP 10</h3>
      <div id="top5"><p class="muted">포인트를 모으는 중…</p></div>
    </div>
    <div class="card">
      <h3>🏅 내 배지 (${me.badges.length})</h3>
      <div class="badges">${me.badges.length ? me.badges.map(badgeChip).join('') : '<span class="muted">레벨별 단원 퀴즈에서 80% 이상 맞히면 배지를 받아요!</span>'}</div>
    </div>
  </section>
  <footer class="foot">뉴오리건영어학원 · New Oregon English Academy · <a href="/third-party-notices.txt" target="_blank" rel="noreferrer">콘텐츠 출처</a></footer>`;

  $$('.stage-tab').forEach((b) => b.onclick = () => { state.stage = b.dataset.s; store.set('ovh_stage', state.stage); store.set('ovh_course_chosen', true); render(); });
  $('#menu').onclick = settingsSheet;
  try {
    const top = await api.classTop10(me.id, me.token);
    if(!$('#top5'))return;
    $('#top5').innerHTML = top.length ? `<ol class="ranking-list">${top.map((item) => `<li class="${item.is_me ? 'me' : ''}"><b class="rank-no">${Number(item.rank_no) <= 3 ? ['🥇','🥈','🥉'][Number(item.rank_no)-1] : `${item.rank_no}위`}</b><span>${esc(item.name)}${item.is_me ? ' <small>나</small>' : ''}</span><strong>⭐ ${Number(item.acorns || 0)}</strong></li>`).join('')}</ol><p class="muted small">누적 포인트 기준 · 우리 반 학생에게만 공개됩니다.</p>` : '<p class="muted">아직 순위 기록이 없어요.</p>';
  } catch { if(!$('#top5'))return;$('#top5').innerHTML = '<p class="muted">순위를 불러오지 못했어요</p>'; }
};
function badgeChip(b) {
  const [kind, ...parts] = b.split(':'); const id=parts.join(':');
  if (kind === 'topic') { const t = topicById(id); return t ? `<span class="badge">${t.icon} ${t.name}</span>` : ''; }
  if (kind === 'scene') { const s = sceneById(id); return s ? `<span class="badge">${s.icon} ${s.name}</span>` : ''; }
  if (kind === 'lab') { const [lab] = id.split('-'); const info=LAB_INFO[lab]; return info ? `<span class="badge">${info.icon} ${info.title} 통과</span>` : ''; }
  if (kind === 'csat') { const [maybeLevel,maybeType]=parts;const level=CSAT_LEVELS[maybeLevel],type=level?maybeType:maybeLevel,info=CSAT_TYPE_INFO[type]; return info ? `<span class="badge">${info.icon} ${level?`${level.label} · `:''}${info.title} 통과</span>` : ''; }
  return '';
}
function settingsSheet() {
  const d = document.createElement('div'); d.className = 'sheet-bg';
  d.innerHTML = `<div class="sheet">
    <h3>설정</h3>
    <label class="row"><span>효과음</span><input type="checkbox" id="snd" ${state.sound ? 'checked' : ''}></label>
    <label class="row"><span>한글 자막 보기</span><input type="checkbox" id="sub" ${state.subtitle ? 'checked' : ''}></label>
    <button class="btn" id="test">🔊 발음 소리 확인</button>
    <div id="vstat"></div>
    <button class="btn danger" id="out">로그아웃</button>
    <button class="btn ghost" id="close">닫기</button>
  </div>`;
  document.body.appendChild(d);
  const close = () => d.remove();
  d.onclick = (e) => { if (e.target === d) close(); };
  d.querySelector('#snd').onchange = (e) => { state.sound = e.target.checked; store.set('ovh_sound', state.sound); };
  d.querySelector('#sub').onchange = (e) => { state.subtitle = e.target.checked; store.set('ovh_sub', state.subtitle); };
  d.querySelector('#test').onclick = () => {
    speak('Hello! Welcome to New Oregon English Academy.');
    setTimeout(() => { d.querySelector('#vstat').innerHTML = voiceHelp(true); }, 400);
  };
  d.querySelector('#out').onclick = () => { session.clear(); state.me = null; close(); go('#/login'); };
  d.querySelector('#close').onclick = close;
}

// ================= 주제(마을) =================
routes.topic = (id) => {
  const t = topicById(id); if (!t) return go('#/home');
  const badge = state.me.badges.includes('topic:' + t.id);
  app.innerHTML = `${topbar(`${t.icon} ${t.name}`)}
  <div class="page">
    <div class="unit-intro"><span class="unit-hero-icon" aria-hidden="true">${t.icon}</span><div><span>${stageById(t.stage).label} · ${esc(t.en)}</span><h2>${esc(t.theme)}</h2><p>20개 핵심 단어를 의미·철자·문맥으로 익혀요.</p></div></div>
    <div class="modes">
      <a class="mode m1" href="#/learn/${t.id}/0"><span class="mode-icon">Aa</span><b>단어·표현 학습</b><small>뜻·빈출 표현·두 예문을 5개씩 확인</small></a>
      <a class="mode m2" href="#/match/${t.id}/practice"><span class="mode-icon">A=가</span><b>스피드 매칭</b><small>영어와 우리말을 제한시간 안에 연결</small></a>
      <a class="mode m3" href="#/spell/${t.id}"><span class="mode-icon">🔤</span><b>철자 조립</b><small>소리를 듣고 철자 완성</small></a>
      <a class="mode sentence-mode" href="#/sentence/${t.id}"><span class="mode-icon">🧠</span><b>문맥 빈칸 훈련</b><small>해석과 앞뒤 문맥을 보고 알맞은 단어 선택</small></a>
      <a class="mode m5 wide" href="#/quiz/${t.id}"><span>${badge ? '🏅' : '🎯'}</span><b>단원 퀴즈</b><small>${badge ? '배지를 모았어요! 다시 도전할 수 있어요' : `${stageById(t.stage).quizSize}문제 중 ${passingScore(stageById(t.stage).quizSize)}개 이상 맞히면 배지!`}</small></a>
    </div>
    <section class="lesson-parts"><h2 class="sec">🌱 5개씩 집중 학습</h2><div class="part-grid">${Array.from({length:4},(_,part)=>{const cp=state.me.checkpoints?.[t.id+':'+part];return `<a href="#/learn/${t.id}/${part}" class="part-card ${cp?.complete?'complete':''}"><b>${cp?.complete?'✓':'📖'} 학습 ${part+1}</b><small>${t.words.slice(part*5,part*5+5).map(w=>esc(w.en)).join(' · ')}</small><span>${cp?.complete?'다시 만나기':cp?.index?'이어서 학습':'5개 단어 만나기'} →</span></a>`;}).join('')}</div></section>
    <h2 class="sec">이 단원 단어 (${learnedIn(t)}/${t.words.length} 학습)</h2>
    <div class="word-grid">
      ${t.words.map((w) => { const p = wordProgress(state.me.progress, w);
        return `<button class="word-tile ${p[0] > 0 ? 'done' : ''}" data-en="${esc(w.en)}"><span class="meaning-icon" aria-hidden="true">${w.icon}</span><b>${esc(w.en)}</b><small>${esc(w.ko)}</small></button>`; }).join('')}
    </div>
  </div>`;
  $$('.word-tile').forEach((b) => b.onclick = () => speak(b.dataset.en));
};

// ---- 첫 진단: 과정별 20문항으로 새 학습과 복습 비율을 조정 ----
routes.diagnostic = (stageId) => {
  const stage = stageById(stageId);
  const stageWords = TOPICS.filter((topic) => topic.stage === stage.id).flatMap((topic) => topic.words);
  if (!stageWords.length) return go('#/home');
  const stride = Math.max(1, Math.floor(stageWords.length / 20));
  const words = shuffle(Array.from({ length: 20 }, (_, index) => stageWords[Math.min(index * stride, stageWords.length - 1)]));
  let index = 0; let score = 0; const log = [];
  const finishDiagnostic = async () => {
    const result = { score, total: words.length, completedAt: new Date().toISOString() };
    store.set(diagnosticKey(stage.id), result);
    await save({ kind: 'diagnostic', topic: stage.id, score, total: words.length, acorns: Math.ceil(score / 4), words: log });
    const level = score >= 17 ? '상' : score >= 12 ? '중' : '기초';
    finish({ title: `${stage.label} 진단 완료`, emoji: '✓', lines: [`20문항 중 <b>${score}문항</b> 정답 · 시작 수준 <b>${level}</b>`, '결과를 반영해 새 단어와 복습 단어를 추천합니다.'], acorns: Math.ceil(score / 4), back: '#/home', again: '#/diagnostic/' + stage.id });
  };
  const draw = () => {
    const word = words[index]; const contextMode = index % 2 === 1;
    const samePos = shuffle(stageWords.filter((item) => item.id !== word.id && item.partOfSpeech === word.partOfSpeech && item.ko !== word.ko));
    const fallback = shuffle(stageWords.filter((item) => item.id !== word.id && item.ko !== word.ko));
    const choices = shuffle([word, ...[...samePos, ...fallback].filter((item, i, list) => list.findIndex((x) => x.id === item.id) === i).slice(0, 3)]);
    const cloze = clozeExample(word);
    app.innerHTML = `${topbar(`${stage.label} 진단평가`, '#/home')}<div class="page center diagnostic-page"><div class="qhead"><span>${index + 1} / ${words.length}</span><span>정답 ${score}</span></div><div class="progress"><i style="width:${index / words.length * 100}%"></i></div><section class="diagnostic-question">${contextMode ? `<span class="question-type">문맥 추론</span><p class="context-sentence">${esc(cloze)}</p><p class="context-translation">${esc(word.exKo)}</p>` : `<span class="question-type">핵심 의미</span><h2>${esc(word.en)}</h2><p>가장 알맞은 뜻을 고르세요.</p>`}</section><div class="sentence-choices">${choices.map((item) => `<button class="sentence-choice" data-id="${esc(item.id)}">${esc(contextMode ? item.en : item.ko)}</button>`).join('')}</div><div id="diagnostic-feedback" class="sentence-feedback" role="status"></div><button class="btn primary" id="diagnostic-next" hidden>${index === words.length - 1 ? '결과 보기' : '다음 문제'}</button></div>`;
    let checked = false;
    $$('.sentence-choice').forEach((button) => button.onclick = () => {
      if (checked) return; checked = true; const ok = button.dataset.id === word.id; log.push({ id: word.id, ok }); if (ok) score++;
      $$('.sentence-choice').forEach((choice) => { choice.disabled = true; if (choice.dataset.id === word.id) choice.classList.add('right'); });
      if (!ok) button.classList.add('wrong');
      $('#diagnostic-feedback').innerHTML = `<b class="${ok ? 'good' : 'err'}">${ok ? '정확해요.' : '정답을 확인하세요.'}</b><span><strong>${esc(word.en)}</strong> · ${esc(word.ko)}</span><small>${esc(word.ex)}</small>`;
      $('#diagnostic-next').hidden = false; beep(ok);
    });
    $('#diagnostic-next').onclick = () => { index++; if (index < words.length) draw(); else finishDiagnostic(); };
  };
  draw();
};

// ---- 맞춤복습: 오답을 다른 형식으로 다시 묻고 3회 연속 정답이면 졸업 ----
routes.review = (stageId) => {
  const stage = stageById(stageId);
  const stageWords = TOPICS.filter((topic) => topic.stage === stage.id).flatMap((topic) => topic.words);
  const schedule = reviewSchedule(); const now = Date.now();
  const due = stageWords.filter((word) => schedule[word.id] && Number(schedule[word.id].dueAt || 0) <= now);
  const words = [...due, ...reviewCandidates(state.me.progress, stageWords, 12)].filter((word, index, list) => list.findIndex((item) => item.id === word.id) === index).slice(0, 12);
  if (!words.length) return go('#/home');
  let index = 0; let score = 0; const log = [];
  const draw = () => {
    const word = words[index];
    const mode = index % 3;
    const pool = stageWords.filter((other) => other.id !== word.id && other.ko !== word.ko);
    const choices = shuffle([word, ...sample(pool, 3)]);
    const prompt = mode === 0
      ? `<span class="review-word">${esc(word.en)}</span><p>알맞은 뜻을 고르세요.</p>`
      : mode === 1
        ? `<span class="review-meaning">${esc(word.ko)}</span><p>알맞은 영어 단어를 고르세요.</p>`
        : `<p class="context-sentence">${esc(word.ex.replace(new RegExp(`\\b${word.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), '_____'))}</p><p class="context-translation">${esc(word.exKo)}</p><p>해석과 앞뒤 문맥에 알맞은 단어를 고르세요.</p>`;
    app.innerHTML = `${topbar('🧠 오늘의 집중 복습', '#/home')}<div class="page center review-page">
      <div class="qhead"><span>${index + 1} / ${words.length}</span><span>✅ ${score}</span></div>
      <div class="progress"><i style="width:${index / words.length * 100}%"></i></div>
      <div class="review-prompt"><span class="meaning-icon xl" aria-hidden="true">${word.icon}</span>${prompt}</div>
      <div class="sentence-choices">${choices.map((choice) => `<button class="sentence-choice" data-id="${esc(choice.id)}">${esc(mode === 0 ? choice.ko : choice.en)}</button>`).join('')}</div>
      <div class="sentence-feedback" id="review-feedback" role="status"></div>
      <button class="btn primary" id="review-next" hidden>${index === words.length - 1 ? '복습 마치기' : '다음 문제 →'}</button>
    </div>`;
    let locked = false;
    $$('.sentence-choice').forEach((button) => button.onclick = () => {
      if (locked) return; locked = true;
      const ok = button.dataset.id === word.id; log.push({ id: word.id, ok }); if (ok) score++;
      $$('.sentence-choice').forEach((choice) => { choice.disabled = true; if (choice.dataset.id === word.id) choice.classList.add('right'); });
      if (!ok) button.classList.add('wrong');
      $('#review-feedback').innerHTML = `<b class="${ok ? 'good' : 'err'}">${ok ? '✅ 정확해요!' : '정답을 확인하고 예문으로 익혀 보세요.'}</b><span>${esc(word.ex)}</span><small>${esc(word.exKo)}</small>`;
      $('#review-next').hidden = false; beep(ok); speak(word.ex);
    });
    $('#review-next').onclick = async () => {
      index++;
      if (index < words.length) return draw();
      const acorns = score;
      await save({ kind: 'review', topic: stage.id, score, total: words.length, acorns, words: log });
      finish({ title: '오늘의 집중 복습 완료!', emoji: '🧠', lines: [`취약 단어 ${words.length}개 중 <b>${score}개</b>를 맞혔어요.`], acorns, back: '#/home', again: '#/review/' + stage.id });
    };
  };
  draw();
};

// ---- 단어 카드 ----
routes.learn = (id, partValue='0') => {
  const t=topicById(id);if(!t)return go('#/home');const part=Number(partValue);if(!Number.isInteger(part)||part<0||part>3)return go('#/topic/'+id);
  const words=t.words.slice(part*5,part*5+5),key=t.id+':'+part;
  const cp=state.me.checkpoints?.[key];let i=cp&&!cp.complete?Math.min(4,cp.index):0,flipped=false;const completionId=crypto.randomUUID();
  const draw=()=>{const w=words[i];const expressions=frequentExpressions(w),senses=meaningSenses(w),confusables=confusableWords(w,ALL_WORDS);
    app.innerHTML=`${topbar('📖 다섯 단어 학습 '+(part+1),'#/topic/'+t.id)}<div class="page center">
      <p class="muted small">${stageById(t.stage).label} · ${t.name} · ${i+1} / ${words.length}</p>
      <div class="dots">${words.map((_,k)=>`<i class="${k===i?'on':k<i?'done':''}"></i>`).join('')}</div>
      <button class="flash ${flipped?'flipped':''}" id="card" aria-label="${esc(w.en)} 카드 뒤집기"><span class="face front"><span class="word-index">${String(w.order).padStart(3,'0')}</span><span class="meaning-icon xl" aria-hidden="true">${w.icon}</span><b class="word">${esc(w.en)}</b><small>${esc(w.partOfSpeech || '')} · 카드를 누르면 뜻과 수능 표현이 나와요</small></span><span class="face back"><span class="word-head"><b class="word">${esc(w.en)}</b><span>${esc(w.partOfSpeech || '')}</span></span><span class="sense-list">${senses.map((sense,index)=>`<span><b>${index+1}</b>${esc(sense)}</span>`).join('')}</span><span class="expression-box"><b>빈출 표현</b>${expressions.map((item)=>`<span>${esc(item)}</span>`).join('')}</span><span class="example-set"><span class="example-no">예문 1</span><span class="ex" data-example="0">${esc(w.ex)}</span>${state.subtitle?`<span class="ex-ko">${esc(w.exKo)}</span>`:''}</span><span class="example-set"><span class="example-no">예문 2</span><span class="ex second" data-example="1">${esc(w.ex2)}</span>${state.subtitle?`<span class="ex-ko">${esc(w.ex2Ko)}</span>`:''}</span>${confusables.length?`<span class="confusable-note"><b>혼동 주의</b> ${confusables.map(item=>`${esc(item.en)} · ${esc(item.ko)}`).join(' / ')}</span>`:''}</span></button>
      <div class="row-btns"><button class="btn" id="say">🔊 단어</button><button class="btn" id="slow">🐢 천천히</button><button class="btn" id="sent1">① 예문</button><button class="btn" id="sent2">② 예문</button><button class="btn" id="sent">💬 예문 2개 연속</button></div>
      <div class="row-btns"><button class="btn ghost" id="prev" ${i===0?'disabled':''}>◀ 이전</button><button class="btn primary" id="next">${i===words.length-1?'다 봤어요! ✅':'다음 ▶'}</button></div><p class="err" id="save-error" role="alert"></p><div id="vhelp"></div></div>`;
    const markExample=(index)=>{$$('[data-example]').forEach((node)=>node.classList.toggle('speaking',Number(node.dataset.example)===index));$('#sent').textContent=index<0?'💬 예문 2개 연속':`🔊 예문 ${index+1}/2 재생 중`;};
    speak(w.en);$('#card').onclick=()=>{flipped=!flipped;$('#card').classList.toggle('flipped',flipped);if(flipped)speak(w.ex);};
    $('#say').onclick=()=>speak(w.en);$('#slow').onclick=()=>speak(w.en,.5);$('#sent1').onclick=()=>{markExample(0);speak(w.ex).finally(()=>markExample(-1));};$('#sent2').onclick=()=>{markExample(1);speak(w.ex2).finally(()=>markExample(-1));};$('#sent').onclick=()=>speakExamples(w.ex,w.ex2,markExample);
    const step=async(next,complete=false)=>{const b=$('#next');b.disabled=true;$('#prev').disabled=true;try{state.me=await api.checkpoint(state.me.id,state.me.token,t.id,part,next,complete);session.remember(state.me);return true;}catch(err){$('#save-error').textContent='진도를 저장하지 못했어요: '+err.message;b.disabled=false;$('#prev').disabled=i===0;return false;}};
    $('#prev').onclick=async()=>{if(await step(i-1)){i--;flipped=false;draw();}};
    $('#next').onclick=async()=>{if(i<words.length-1){if(await step(i+1)){i++;flipped=false;draw();}return;}
      try{await save({requestId:completionId,kind:'learn',topic:t.id,score:words.length,total:words.length,acorns:3,words:words.map(w=>({id:w.id,ok:true}))});if(!await step(i,true))return;
      finish({title:'다섯 단어와 친구가 됐어요!',emoji:'📖',lines:[`${words.length}개 단어와 예문을 모두 살펴봤어요.`],acorns:3,back:'#/topic/'+t.id,again:'#/learn/'+t.id+'/'+part});}catch(err){$('#save-error').textContent='기록을 저장하지 못했어요: '+err.message;$('#next').disabled=false;}
    };
  };draw();
};

// ---- 결과 화면 ----
function finish({ title, emoji, lines = [], acorns = 0, stars = 0, back, again, badge }) {
  confetti(); beep(true);
  app.innerHTML = `${topbar('결과', back)}
  <div class="page center result">
    <div class="big-emoji bounce">${emoji}</div>
    <h2>${title}</h2>
    ${stars ? `<div class="stars">${'⭐'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>` : ''}
    ${lines.map((l) => `<p>${l}</p>`).join('')}
    <p class="earn">⭐ 포인트 +${acorns}</p>
    ${badge ? `<p class="new-badge">🏅 새 배지: ${badge}</p>` : ''}
    <div class="row-btns">
      ${again ? '<button class="btn" id="result-again" type="button">🔁 다시 하기</button>' : ''}
      <button class="btn primary" id="result-continue" type="button">계속하기 ▶</button>
    </div>
  </div>`;
  if (again) $('#result-again').onclick = () => go(again);
  $('#result-continue').onclick = () => go(back);
}

// ---- 단원 퀴즈 (듣고 고르기 + 보고 고르기) ----
routes.quiz = (id) => {
  const t = topicById(id); if (!t) return go('#/home');
  const qs = quizForTopic(t); const threshold=passingScore(qs.length);
  let i = 0; let score = 0; const log = [];
  const draw = () => {
    const q = qs[i];
    app.innerHTML = `${topbar('🎯 단원 퀴즈', '#/topic/' + t.id)}
    <div class="page center">
      <div class="qhead"><span>${i + 1} / ${qs.length}</span><span>✅ ${score}</span></div>
      <div class="progress"><i style="width:${(i / qs.length) * 100}%"></i></div>
      ${q.type === 'listen'
        ? `<p class="ask">잘 듣고 알맞은 그림을 골라요</p><button class="speaker" id="play">🔊</button>
           <div class="opts pics">${q.opts.map((o) => `<button class="opt" data-id="${o.id}"><span class="meaning-icon">${o.icon}</span><small>${esc(o.ko)}</small></button>`).join('')}</div>`
        : q.type==='context' ? `<p class="ask">해석과 문맥에 맞는 단어를 골라요</p><p class="context-ko">${esc(q.w.ko)}</p><p class="context-sentence">${esc(q.cloze)}</p><p class="context-translation">${esc(q.w.exKo)}</p><div class="opts words">${q.opts.map(o=>`<button class="opt" data-id="${o.id}">${esc(o.en)}</button>`).join('')}</div>` : `<p class="ask">아이콘과 뜻에 맞는 영어 단어를 골라요</p><div class="meaning-icon xl">${q.w.icon}</div>${state.subtitle ? `<p class="muted">${esc(q.w.ko)}</p>` : ''}
           <div class="opts words">${q.opts.map((o) => `<button class="opt" data-id="${o.id}">${esc(o.en)}</button>`).join('')}</div>`}
    </div>`;
    if (q.type === 'listen') {
      speak(q.w.en); $('#play').onclick = () => speak(q.w.en);
      if (i === 0) setTimeout(() => { const st = voiceStatus(); if (!st.ok && $('.page')) $('.page').insertAdjacentHTML('beforeend', voiceHelp()); }, 1500);
    }
    let locked = false;
    $$('.opt').forEach((b) => b.onclick = () => {
      if (locked) return; locked = true;
      const ok = b.dataset.id === q.w.id; log.push({ id: q.w.id, ok });
      if (ok) score++;
      beep(ok); b.classList.add(ok ? 'right' : 'wrong');
      if (!ok) $$('.opt').find((x) => x.dataset.id === q.w.id).classList.add('right');
      speak(q.w.en);
      setTimeout(async () => {
        i++; if (i < qs.length) return draw();
        const pass = score >= threshold; const key = 'topic:' + t.id; const isNew = pass && !state.me.badges.includes(key);
        const ac = score + (isNew ? 10 : 0);
        await save({ kind: 'quiz', topic: t.id, score, total: qs.length, acorns: ac, words: log, badge: pass ? key : null });
        finish({ title: pass ? '퀴즈 통과! 🎉' : '조금만 더 힘내요!', emoji: pass ? '🏆' : '💪', stars: score===qs.length?3:pass?2:score>=Math.ceil(qs.length*.5)?1:0,
          lines: [`${qs.length}문제 중 <b>${score}개</b> 맞혔어요.`, pass ? '' : `${threshold}개 이상 맞히면 배지를 받아요.`],
          acorns: ac, badge: isNew ? `${t.icon} ${t.name}` : null, back: '#/topic/' + t.id, again: '#/quiz/' + t.id });
      }, ok ? 900 : 1600);
    });
  };
  draw();
};

// ---- 스피드 매칭: 영어와 우리말을 동시에 보고 제한시간 안에 연결 ----
routes.match = (id, mode='practice') => {
  const t = topicById(id); if (!t) return go('#/home');
  const modes = { practice: { label: '연습', seconds: 60 }, normal: { label: '실전', seconds: 45 }, challenge: { label: '도전', seconds: 30 } };
  if (!modes[mode]) mode = 'practice';
  const words = matchingWords(t, 6); if (!words.length) return go('#/topic/' + t.id);
  const meanings = shuffle(words); const target = words.length; const missed = new Set();
  let selected = null; let found = 0; let mistakes = 0; let combo = 0; let bestCombo = 0; let points = 0; let remaining = modes[mode].seconds; let finished = false;
  const bestKey = `ovh_match_best:${state.me.id}:${t.id}:${mode}`;
  const updateHud = () => {
    if ($('#match-time')) $('#match-time').textContent = remaining;
    if ($('#match-found')) $('#match-found').textContent = found;
    if ($('#match-combo')) $('#match-combo').textContent = combo;
    if ($('#match-score')) $('#match-score').textContent = points;
  };
  const finishMatch = async (complete) => {
    if (finished) return; finished = true; if (activeRouteTimer) { clearInterval(activeRouteTimer); activeRouteTimer = null; }
    const elapsed = modes[mode].seconds - remaining; const previous = store.get(bestKey, null);
    const record = { complete, points, elapsed, mistakes, at: Date.now() };
    if (!previous || points > previous.points || (points === previous.points && elapsed < previous.elapsed)) store.set(bestKey, record);
    const acorns = complete ? Math.max(2, Math.min(10, 4 + bestCombo - mistakes)) : found;
    await save({ kind: 'match_speed', topic: t.id, score: found, total: target, acorns, words: words.map((word) => ({ id: word.id, ok: !missed.has(word.id) && complete })) });
    finish({ title: complete ? '스피드 매칭 완료' : '시간 종료', emoji: complete ? '✓' : '⏱', stars: complete ? (mistakes === 0 && remaining >= 10 ? 3 : mistakes <= 2 ? 2 : 1) : 0, lines: [`${found}/${target}쌍 · ${points}점 · 최고 콤보 ${bestCombo}`, mistakes ? `오답 ${mistakes}회는 다음 복습에 반영됩니다.` : '모든 짝을 정확히 연결했습니다.'], acorns, back: '#/topic/' + t.id, again: `#/match/${t.id}/${mode}` });
  };
  app.innerHTML = `${topbar('스피드 매칭', '#/topic/' + t.id)}<div class="page center match-page"><nav class="match-levels" aria-label="제한시간 선택">${Object.entries(modes).map(([key,item])=>`<a class="${key===mode?'on':''}" href="#/match/${t.id}/${key}"><b>${item.label}</b><small>${item.seconds}초</small></a>`).join('')}</nav><div class="match-hud"><span><small>남은 시간</small><b><i id="match-time">${remaining}</i>초</b></span><span><small>완성</small><b><i id="match-found">0</i>/${target}</b></span><span><small>콤보</small><b id="match-combo">0</b></span><span><small>점수</small><b id="match-score">0</b></span></div><p class="match-guide">왼쪽 영어를 누른 뒤 오른쪽 우리말 뜻을 연결하세요. 오답은 2초 감점됩니다.</p><div class="match-board"><div class="match-column english-column">${words.map((word,index)=>`<button class="match-choice match-en" data-id="${esc(word.id)}"><span>${String(index+1).padStart(2,'0')}</span><b>${esc(word.en)}</b></button>`).join('')}</div><div class="match-column korean-column">${meanings.map((word)=>`<button class="match-choice match-ko" data-id="${esc(word.id)}"><b>${esc(word.ko)}</b></button>`).join('')}</div></div></div>`;
  $$('.match-en').forEach((button) => button.onclick = () => {
    if (finished || button.classList.contains('matched')) return;
    $$('.match-en').forEach((item) => item.classList.remove('selected')); button.classList.add('selected'); selected = button.dataset.id;
    speak(words.find((word) => word.id === selected)?.en);
  });
  $$('.match-ko').forEach((button) => button.onclick = () => {
    if (finished || !selected || button.classList.contains('matched')) return;
    const englishButton = $$('.match-en').find((item) => item.dataset.id === selected); const ok = button.dataset.id === selected;
    if (ok) {
      found++; combo++; bestCombo = Math.max(bestCombo, combo); points += 100 + combo * 20 + Math.max(0, remaining); beep(true);
      englishButton.classList.add('matched'); button.classList.add('matched'); englishButton.classList.remove('selected'); selected = null; updateHud();
      if (found === target) setTimeout(() => finishMatch(true), 350);
    } else {
      mistakes++; combo = 0; remaining = Math.max(0, remaining - 2); missed.add(selected); beep(false); button.classList.add('wrong'); setTimeout(() => button.classList.remove('wrong'), 350); updateHud();
      if (remaining <= 0) finishMatch(false);
    }
  });
  activeRouteTimer = setInterval(() => { remaining--; updateHud(); if (remaining <= 0) finishMatch(false); }, 1000);
};

// ---- 스펠링 풍선 ----
routes.spell = (id) => {
  const t = topicById(id); if (!t) return go('#/home');
  const words = sample(t.words.filter((w) => /^[a-z]+$/.test(w.en) && w.en.length <= 10), 5);
  if (!words.length) return go('#/sentence/'+id);
  let i = 0; let total = 0; const log = [];
  const colors = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#4dabf7', '#9775fa', '#f783ac'];
  const draw = () => {
    const w = words[i]; let pos = 0; let miss = 0;
    const letters = shuffle(w.en.split('').map((ch, k) => ({ ch, k })));
    app.innerHTML = `${topbar('🎈 스펠링 풍선', '#/topic/' + t.id)}
    <div class="page center">
      <div class="qhead"><span>${i + 1} / ${words.length}</span><span>⭐ ${total}</span></div>
      <div class="meaning-icon xl" aria-hidden="true">${w.icon}</div>
      <p class="muted">${esc(w.ko)} <button class="mini" id="play">🔊</button></p>
      <div class="slots">${w.en.split('').map(() => '<span class="slot"></span>').join('')}</div>
      <p class="ask">순서대로 풍선을 터뜨려 철자를 완성해요!</p>
      <div class="balloons">${letters.map((l, k) => `<button class="balloon" data-ch="${l.ch}" style="--c:${colors[k % colors.length]};--d:${(k % 4) * 0.3}s">${l.ch}</button>`).join('')}</div>
      <button class="btn ghost small" id="hint">💡 힌트</button>
    </div>`;
    speak(w.en); $('#play').onclick = () => speak(w.en);
    $('#hint').onclick = () => { miss++; const b = $$('.balloon').find((x) => !x.classList.contains('pop') && x.dataset.ch === w.en[pos]); if (b) { b.classList.add('glow'); setTimeout(() => b.classList.remove('glow'), 1200); } };
    $$('.balloon').forEach((b) => b.onclick = () => {
      if (b.classList.contains('pop')) return;
      if (b.dataset.ch === w.en[pos]) {
        b.classList.add('pop'); $$('.slot')[pos].textContent = b.dataset.ch; $$('.slot')[pos].classList.add('fill'); pos++;
        beep(true);
        if (pos === w.en.length) {
          const ac = miss === 0 ? 2 : 1; total += ac; log.push({ id: w.id, ok: miss === 0 }); speak(w.en);
          setTimeout(async () => {
            i++; if (i < words.length) return draw();
            const good = log.filter((l) => l.ok).length;
            await save({ kind: 'spell', topic: t.id, score: good, total: words.length, acorns: total, words: log });
            finish({ title: '스펠링 완성!', emoji: '🎈', stars: good === 5 ? 3 : good >= 3 ? 2 : 1, lines: [`실수 없이 ${good}개 완성했어요.`], acorns: total, back: '#/topic/' + t.id, again: '#/spell/' + t.id });
          }, 900);
        }
      } else { miss++; beep(false); b.classList.add('shake'); setTimeout(() => b.classList.remove('shake'), 400); }
    });
  };
  draw();
};

// ================= 상황 시뮬레이션 =================
routes.scene = (id) => {
  const sc = sceneById(id); if (!sc) return go('#/home');
  const sceneBack = sc.unitId ? '#/topic/' + sc.unitId : '#/home';
  let i = -1; let miss = 0;
  const chat = [];
  const bubble = (who, en, ko) => `<div class="msg ${who}"><span class="ava">${who === 'npc' ? sc.npc : '🧒'}</span><div class="bub"><button class="say" data-say="${esc(en)}">🔊</button> ${esc(en)}${ko && state.subtitle ? `<small>${esc(ko)}</small>` : ''}</div></div>`;
  const draw = () => {
    const st = sc.steps[i];
    app.innerHTML = `${topbar(`${sc.icon} ${sc.name}`, sceneBack)}
    <div class="scene" style="background:${sc.bg}">
      <div class="stage-npc"><span class="npc-big">${sc.npc}</span><span class="npc-name">${sc.npcName}</span>
        <span class="step-dots">${sc.steps.map((_, k) => `<i class="${k < i ? 'done' : k === i ? 'on' : ''}"></i>`).join('')}</span></div>
      <div class="scene-mission"><span>📍 ${esc(sc.location)}</span><span>🎭 ${esc(sc.role)}</span><small>🎯 ${esc(sc.goal)}</small></div>
      <div class="chat" id="chat">${chat.join('')}</div>
      <div class="answer">
        <p class="ask">👉 ${esc(st.prompt)}</p>
        ${st.grammarTarget ? `<p class="level-kicker">문법 목표 · ${esc(st.grammarTarget)}</p>` : ''}
        <div class="opts ${st.type === 'pick' ? 'pics' : 'sentences'}">
          ${st.choices.map((c, k) => st.type === 'pick'
            ? `<button class="opt" data-k="${k}"><span class="pic">${c[0]}</span><small>${esc(c[1])}</small></button>`
            : `<button class="opt" data-k="${k}">${esc(c[0])}${state.subtitle ? `<small>${esc(c[1])}</small>` : ''}</button>`).join('')}
        </div>
      </div>
    </div>`;
    const ch = $('#chat'); ch.scrollTop = ch.scrollHeight;
    $$('.say').forEach((b) => b.onclick = () => speak(b.dataset.say));
    let locked = false;
    $$('.opt').forEach((b) => b.onclick = async () => {
      if (locked) return;
      const k = Number(b.dataset.k); const c = st.choices[k];
      if (k === st.answer) {
        locked = true; beep(true); b.classList.add('right');
        $$('.opt').forEach((option) => { option.disabled = true; });
        $$('.say').forEach((button) => { button.disabled = true; });
        const mine = st.type === 'pick' ? `${c[0]} ${c[1]}` : c[0];
        const mineKo = st.type === 'pick' ? c[2] : c[1];
        chat.push(bubble('me', mine, mineKo));
        const chatBox = $('#chat'); chatBox.insertAdjacentHTML('beforeend', bubble('me', mine, mineKo)); chatBox.scrollTop = chatBox.scrollHeight;
        await speak(st.type === 'pick' ? c[1] : c[0]);
        chat.push(bubble('npc', st.after, ''));
        chatBox.insertAdjacentHTML('beforeend', bubble('npc', st.after, '')); chatBox.scrollTop = chatBox.scrollHeight;
        await speak(st.after);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await step();
      } else {
        miss++; beep(false); b.classList.add('wrong', 'shake'); setTimeout(() => b.classList.remove('shake'), 400);
        speak(st.type === 'pick' ? c[1] : c[0]);
      }
    });
  };
  const step = async () => {
    i++;
    if (i < sc.steps.length) {
      const st = sc.steps[i]; chat.push(bubble('npc', st.say, st.sayKo)); draw(); speak(st.say); return;
    }
    const stars = miss === 0 ? 3 : miss <= 2 ? 2 : 1; const key = 'scene:' + sc.id; const isNew = !state.me.badges.includes(key);
    const ac = 4 + stars * 2 + (isNew ? 5 : 0);
    const words = sc.steps.map((stepItem) => stepItem.wordId ? { id: stepItem.wordId, ok: true } : null).filter(Boolean);
    await save({ kind: 'scene', topic: sc.id, score: sc.steps.length, total: sc.steps.length + miss, acorns: ac, words, badge: key });
    finish({ title: '미션 성공!', emoji: sc.icon, stars, lines: [miss ? `실수 ${miss}번, 그래도 끝까지 해냈어요!` : '한 번도 틀리지 않았어요. 완벽해요!'], acorns: ac,
      badge: isNew ? `${sc.icon} ${sc.name}` : null, back: sceneBack, again: '#/scene/' + sc.id });
  };
  app.innerHTML = `${topbar(`${sc.icon} ${sc.name}`, sceneBack)}
  <div class="page center">
    <div class="big-emoji">${sc.npc}</div>
    <h2>${sc.name}</h2>
    <p>${sc.intro}</p>
    <div class="scene-brief"><p><b>📍 장소</b> ${esc(sc.location)}</p><p><b>🎭 내 역할</b> ${esc(sc.role)}</p><p><b>🎯 미션</b> ${esc(sc.goal)}</p></div>
    <p class="muted small">${sc.level===1?'등장인물의 부탁을 듣고 그림을 골라 임무를 해결해요.':sc.level===2?'생활 속 상대방의 말을 듣고 알맞은 반응으로 대화를 이어가요.':'상황을 판단하고 이유·의견·제안으로 문제를 해결해요.'} 🔊를 누르면 다시 들을 수 있어요.</p>
    <button class="btn big primary" id="start">시작하기 ▶</button>
  </div>`;
  $('#start').onclick = step;
};

// ---- 문맥 빈칸 훈련: 해석과 앞뒤 의미로 알맞은 단어를 선택 ----
routes.sentence = (id) => {
  const t=topicById(id);if(!t)return go('#/home');
  const words=sample(t.words,10);let i=0,score=0;const log=[];
  const posNames={noun:'명사',verb:'동사',adjective:'형용사',adverb:'부사',preposition:'전치사',conjunction:'접속사',pronoun:'대명사'};
  const finishAll=async()=>{try{await save({kind:'sentence_context',topic:id,score,total:words.length,acorns:score*2,words:log});finish({title:'문맥 빈칸 훈련 완료!',emoji:'📝',lines:[`문맥 빈칸 ${words.length}문제 중 <b>${score}문제</b>를 맞혔어요.`],acorns:score*2,back:'#/topic/'+id,again:'#/sentence/'+id});}catch(err){toast(err.message);}};
  const next=()=>{i++;if(i<words.length)draw();else finishAll();};
  const draw=()=>{
    const w=words[i],example=i%2?w.ex2:w.ex,exampleKo=i%2?w.ex2Ko:w.exKo;
    const escapedWord=w.en.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),cloze=example.replace(new RegExp(`\\b${escapedWord}\\b`,'i'),'_____');
    const others=t.words.filter(o=>o.id!==w.id&&o.en.toLowerCase()!==w.en.toLowerCase());
    const sameRole=shuffle(others.filter(o=>o.partOfSpeech===w.partOfSpeech));
    const fallback=shuffle(others.filter(o=>o.partOfSpeech!==w.partOfSpeech));
    const distractors=[...sameRole,...fallback].filter((word,index,list)=>list.findIndex(x=>x.en.toLowerCase()===word.en.toLowerCase())===index).slice(0,3);
    const options=shuffle([w,...distractors]);
    app.innerHTML=`${topbar('📝 문맥 빈칸 훈련','#/topic/'+id)}<div class="page center"><div class="qhead"><span>${i+1} / ${words.length}</span><span>✅ ${score}</span></div><div class="progress"><i style="width:${(i/words.length)*100}%"></i></div><p class="sentence-kind">문맥 빈칸</p><div class="sentence-question"><p class="context-sentence">${esc(cloze)}</p><p class="context-translation">${esc(exampleKo)}</p><p class="muted">해석과 앞뒤 의미에 알맞은 단어를 고르세요.</p></div><div class="sentence-choices">${options.map(o=>`<button class="sentence-choice" data-id="${esc(o.id)}">${esc(o.en)}</button>`).join('')}</div><div class="sentence-feedback" id="sentence-feedback" role="status"></div><div class="row-btns"><button class="btn ghost" id="sentence-listen">🔊 문장 듣기</button><button class="btn primary" id="sentence-next" hidden>${i===words.length-1?'학습 마치기':'다음 문제 →'}</button></div></div>`;
    $('#sentence-listen').onclick=()=>speak(example);
    let checked=false;$$('.sentence-choice').forEach(button=>button.onclick=()=>{if(checked)return;checked=true;const ok=button.dataset.id===w.id;log.push({id:w.id,ok});if(ok)score++;$$('.sentence-choice').forEach(choice=>{choice.disabled=true;if(choice.dataset.id===w.id)choice.classList.add('right');});if(!ok)button.classList.add('wrong');$('#sentence-feedback').innerHTML=`<b class="${ok?'good':'err'}">${ok?'✅ 문맥을 정확히 읽었어요!':'정답 단어와 문맥을 다시 확인해 보세요.'}</b><span><strong>${esc(w.en)}</strong> · ${esc(w.ko)} · ${esc(posNames[w.partOfSpeech]||w.partOfSpeech||'품사')}</span><span>${esc(example)}</span><small>${esc(exampleKo)}</small>`;$('#sentence-next').hidden=false;beep(ok);speak(example);});
    $('#sentence-next').onclick=next;
  };draw();
};

// ---- 초등 앱의 단계형 연구소를 고등학생용 어휘·구문·논리 훈련으로 확장 ----
routes.lab = (kind, course='core') => {
  const info=LAB_INFO[kind];if(!info||!['core','challenge'].includes(course))return go('#/home');
  const challengeOpen=state.me.badges.includes(`lab:${kind}-core`);
  if(course==='challenge'&&!challengeOpen){toast('기본 코스를 먼저 통과해 주세요.');return go(`#/lab/${kind}/core`);}
  const items=shuffle(labItems(kind,course));let index=0,score=0,checked=false;
  const labels={noun:'명사',verb:'동사',adjective:'형용사',adverb:'부사'};
  const finishLab=async()=>{const pass=score>=Math.ceil(items.length*.8),badge=pass?`lab:${kind}-${course}`:null;await save({kind:`lab_${kind}`,topic:course,score,total:items.length,acorns:score*2,words:[],badge});finish({title:`${info.title} ${pass?'통과!':'완주!'}`,emoji:info.icon,lines:[`${items.length}문제 중 <b>${score}문제</b>를 맞혔어요.`,...(pass&&course==='core'?['🔓 도전 코스가 열렸어요!']:[])],acorns:score*2,back:'#/home',again:`#/lab/${kind}/${course}`,badge});};
  const draw=()=>{
    const item=items[index];checked=false;let prompt='',choices=[],answer='',explain=item.explain||item.example;
    if(kind==='family'){
      answer=item.answer;choices=item.choices.slice();
      prompt=`<p class="lab-eyebrow">제시어 ${esc(item.source)} · ${esc(item.ko)}</p><h2>문맥에 알맞은 ${labels[item.target]} 형태를 고르세요.</h2><p class="lab-example">${esc(item.sentence)}</p><p class="lab-translation">${esc(item.translation)}</p>`;
    }else if(kind==='syntax'){
      answer=item.chunks[item.answer];choices=item.chunks.slice();
      prompt=`<p class="lab-sentence">${esc(item.sentence)}</p><small>${esc(item.ko)}</small><h2>${esc(item.prompt)}</h2>`;
    }else{
      answer=item.answer;choices=item.choices.slice();
      prompt=`<p class="logic-pair"><span>${esc(item.before)}</span><b>_____</b><span>${esc(item.after)}</span></p>${item.ko?`<p class="lab-translation">${esc(item.ko)}</p>`:''}<h2>두 문장의 <em>${esc(item.relation)}</em> 관계에 알맞은 연결어는?</h2>`;
    }
    const coreOn=course==='core'?'on':'',challengeOn=course==='challenge'?'on':'';
    app.innerHTML=`${topbar(`${info.icon} ${info.title}`,'#/home')}<div class="page center lab-page"><nav class="course-tabs"><a class="${coreOn}" href="#/lab/${kind}/core">기본 코스 · ${labItems(kind,'core').length}문항</a><a class="${challengeOn} ${challengeOpen?'':'locked'}" href="${challengeOpen?`#/lab/${kind}/challenge`:`#/lab/${kind}/core`}">${challengeOpen?`도전 코스 · ${labItems(kind,'challenge').length}문항`:'🔒 도전 코스'}</a></nav><div class="qhead"><span>${index+1} / ${items.length}</span><span>✅ ${score}</span></div><div class="progress"><i style="width:${index/items.length*100}%"></i></div><section class="lab-prompt">${prompt}</section><div class="sentence-choices">${shuffle(choices).map(choice=>`<button class="sentence-choice" data-answer="${esc(choice)}">${esc(choice)}</button>`).join('')}</div><div class="sentence-feedback" id="lab-feedback" role="status"></div><button class="btn primary" id="lab-next" hidden>${index===items.length-1?'연구 마치기':'다음 문제 →'}</button></div>`;
    $$('.sentence-choice').forEach(button=>button.onclick=()=>{if(checked)return;checked=true;const ok=button.dataset.answer===answer;if(ok)score++;$$('.sentence-choice').forEach(x=>{x.disabled=true;if(x.dataset.answer===answer)x.classList.add('right');});if(!ok)button.classList.add('wrong');$('#lab-feedback').innerHTML=`<b class="${ok?'good':'err'}">${ok?'✅ 정확해요!':'정답을 확인해 보세요.'}</b><span>${esc(answer)}</span><small>${esc(explain)}</small>`;$('#lab-next').hidden=false;beep(ok);if(kind==='family')speak(item.sentence.replace('_____',answer));else if(kind==='syntax')speak(item.sentence);});
    $('#lab-next').onclick=()=>{index++;if(index<items.length)draw();else finishLab();};
  };draw();
};

// ---- 수능 독해 사고 과정을 짧은 앱 전용 지문으로 훈련 ----
routes.csat = (level='prep') => {
  if(!CSAT_LEVELS[level])level='prep';const levelInfo=CSAT_LEVELS[level];
  app.innerHTML=`${topbar('🎓 수능 독해 연구소','#/home')}<div class="page"><section class="csat-intro"><span>LEVEL CURRICULUM · 128문항</span><h2>${levelInfo.icon} ${levelInfo.grade} ${levelInfo.label} 코스</h2><p>${levelInfo.description} 정답만 확인하지 않고 전체 해석·근거 문장·오답 이유까지 학습합니다.</p></section><nav class="csat-level-tabs" aria-label="수능 훈련 난이도">${Object.entries(CSAT_LEVELS).map(([key,item])=>`<a class="${key===level?'on':''}" href="#/csat/${key}"><span>${item.icon}</span><b>${item.label}</b><small>${item.grade}</small></a>`).join('')}</nav><div class="csat-type-grid">${Object.entries(CSAT_TYPE_INFO).map(([key,info])=>{const done=state.me.badges.includes(`csat:${level}:${key}`),count=csatItems(key,level).length;return `<a class="csat-type-card" href="#/csatQuiz/${level}/${key}"><span>${info.icon}</span><div><b>${info.title}</b><small>${info.description} · ${count}문항</small></div><i>${done?'🏅 통과':'시작 →'}</i></a>`;}).join('')}</div><p class="curriculum-note">모든 지문은 이 앱을 위해 새로 작성한 콘텐츠입니다. 고2·고3도 ‘해석 보기’를 눌러 언제든 전체 해석을 확인할 수 있습니다.</p></div>`;
};

routes.csatQuiz = (level='prep',type='main') => {
  const info=CSAT_TYPE_INFO[type],levelInfo=CSAT_LEVELS[level],items=shuffle(csatItems(type,level));if(!info||!levelInfo||!items.length)return go('#/csat/prep');let index=0,score=0,checked=false;
  const finishCsat=async()=>{const pass=score>=Math.ceil(items.length*.75),badge=pass?`csat:${level}:${type}`:null;await save({kind:`csat_${level}_${type}`,topic:`${level}:${type}`,score,total:items.length,acorns:score*3,words:[],badge});finish({title:`${levelInfo.label} · ${info.title} 완료!`,emoji:info.icon,lines:[`${items.length}문제 중 <b>${score}문제</b>를 맞혔어요.`,`${pass?'정답 근거를 안정적으로 찾았어요.':'전체 해석과 근거를 읽고 같은 유형에 다시 도전해 보세요.'}`],acorns:score*3,back:`#/csat/${level}`,again:`#/csatQuiz/${level}/${type}`,badge});};
  const draw=()=>{const item=items[index],showTranslation=levelInfo.translation==='always',choiceCount=['prep','grade1'].includes(level)?4:5,choicePool=[item.choices[item.answer],...item.choices.filter((_,i)=>i!==item.answer).slice(0,choiceCount-1)],choiceOptions=shuffle(choicePool.map(text=>({text,sourceIndex:item.choices.indexOf(text)})));checked=false;app.innerHTML=`${topbar(`${info.icon} ${levelInfo.label} · ${info.title}`,`#/csat/${level}`)}<div class="page center csat-quiz"><div class="qhead"><span>${index+1} / ${items.length}</span><span>✅ ${score}</span></div><div class="progress"><i style="width:${index/items.length*100}%"></i></div><p class="csat-guide">${esc(item.guide)}</p><article class="passage-card"><p>${esc(item.passage)}</p><p class="passage-translation ${showTranslation?'':'is-hidden'}" id="passage-translation">${esc(item.passageKo)}</p>${showTranslation?'':`<button class="translation-toggle" id="translation-toggle">🇰🇷 전체 해석 보기</button>`}${level==='prep'?`<p class="evidence-hint"><b>근거 힌트</b> ${esc(item.evidence)}</p>`:''}</article><h2 class="csat-question">${esc(item.question)}</h2><div class="csat-choices">${choiceOptions.map((choice,i)=>`<button data-source-index="${choice.sourceIndex}"><b>${i+1}</b><span>${esc(choice.text)}</span></button>`).join('')}</div><div class="answer-rationale" id="csat-rationale" role="status"></div><button class="btn primary" id="csat-next" hidden>${index===items.length-1?'코스 마치기':'다음 문제 →'}</button></div>`;
    if($('#translation-toggle'))$('#translation-toggle').onclick=()=>{$('#passage-translation').classList.remove('is-hidden');$('#translation-toggle').remove();};
    $$('.csat-choices button').forEach(button=>button.onclick=()=>{if(checked)return;checked=true;const selected=Number(button.dataset.sourceIndex),ok=selected===item.answer;if(ok)score++;$$('.csat-choices button').forEach(x=>{x.disabled=true;if(Number(x.dataset.sourceIndex)===item.answer)x.classList.add('right');});if(!ok)button.classList.add('wrong');$('#passage-translation').classList.remove('is-hidden');if($('#translation-toggle'))$('#translation-toggle').remove();const wrongNote=ok?'':`<p class="wrong-reason"><b>내 선택이 틀린 이유</b> ‘${esc(item.choices[selected])}’은(는) 글의 핵심 근거와 일치하지 않아요.</p>`;$('#csat-rationale').innerHTML=`<b class="${ok?'good':'err'}">${ok?'✅ 정답 근거를 찾았어요!':'정답의 근거를 다시 연결해 보세요.'}</b><p><strong>근거 문장</strong> ${esc(item.evidence)}</p><p><strong>해설</strong> ${esc(item.explain)}</p>${wrongNote}`;$('#csat-next').hidden=false;beep(ok);});
    $('#csat-next').onclick=()=>{index++;if(index<items.length)draw();else finishCsat();};
  };draw();
};

async function showTeacherStudentDetail(pw, student) {
  const detail=await api.teacherStudentDetail(pw,student.id);const mastery=detail.mastery||{};
  const weak=(detail.weak_words||[]).map(item=>({item,word:WORD_BY_ID[item.word_id]})).filter(x=>x.word);
  const recent=detail.recent_activity||[],skills=detail.skill_breakdown||[];const overlay=document.createElement('div');overlay.className='sheet-bg detail-bg';
  const skillNames={sentence_context:'문맥 빈칸',lab_family:'파생어',lab_syntax:'구문',lab_logic:'논리',csat_main:'주제·요지',csat_blank:'빈칸',csat_flow:'순서·삽입',csat_usage:'어휘·어법',csat_summary:'요약·함축'};
  const skillName=(kind)=>{if(skillNames[kind])return skillNames[kind];if(kind.startsWith('csat_')){const parts=kind.slice(5).split('_'),hasLevel=Boolean(CSAT_LEVELS[parts[0]]),level=hasLevel?CSAT_LEVELS[parts.shift()]:null,type=CSAT_TYPE_INFO[parts.join('_')];if(type)return `${level?`${level.label} · `:''}${type.title}`;}return kind;};
  overlay.innerHTML=`<section class="sheet student-detail" role="dialog" aria-modal="true" aria-labelledby="student-detail-title"><div class="report-head"><div><span class="level-kicker">학생 상세 분석</span><h2 id="student-detail-title">${esc(student.name)}</h2></div><button class="icon-btn" id="detail-close" aria-label="닫기">✕</button></div><div class="stat-row"><div class="stat"><b>${detail.sessions_7d||0}</b><small>7일 학습</small></div><div class="stat"><b>${detail.sessions_30d||0}</b><small>30일 학습</small></div><div class="stat"><b>${mastery.solid||0}</b><small>안정적</small></div><div class="stat"><b>${mastery.mastered||0}</b><small>완전 암기</small></div></div><h3>유형·난이도별 학습 분석</h3><div class="skill-breakdown">${skills.length?skills.map(item=>{const pct=item.total?Math.round(item.score/item.total*100):0;return `<div><span><b>${esc(skillName(item.kind))}</b><small>${item.sessions}회 · ${item.score}/${item.total}</small></span><div><i style="width:${pct}%"></i></div><strong>${pct}%</strong></div>`;}).join(''):'<p class="muted">새 유형 학습 기록이 아직 없어요.</p>'}</div><h3>취약 단어</h3><div class="hard-list compact">${weak.length?weak.map(({item,word})=>`<div class="hard"><span class="meaning-icon">${word.icon}</span><b>${esc(word.en)}</b><small>${esc(word.ko)}</small><span class="num">정답 ${item.correct} · 오답 ${item.wrong}</span></div>`).join(''):'<p class="muted">아직 취약 단어가 없어요.</p>'}</div><h3>최근 학습 활동</h3><div class="activity-list">${recent.length?recent.map(item=>`<div><b>${esc(skillName(item.kind))}</b><span>${esc(item.topic||'전체 학습')}</span><span>${item.score}/${item.total}</span><small>${new Date(item.created_at||item.at).toLocaleString('ko-KR')}</small></div>`).join(''):'<p class="muted">최근 학습 기록이 없어요.</p>'}</div></section>`;
  document.body.appendChild(overlay);const close=()=>overlay.remove();overlay.onclick=(event)=>{if(event.target===overlay)close();};overlay.querySelector('#detail-close').onclick=close;overlay.querySelector('#detail-close').focus();
}

// ================= 선생님 화면 =================
routes.teacher = async () => {
  if (!state.teacherPw) {
    app.innerHTML = `<div class="login">
      <img class="login-logo small" src="/logo.png" alt="뉴오리건영어학원">
      <h1 class="title-kid">선생님 화면</h1>
      <form class="card form" id="tf">
        ${isOnline?'<label for="temail">선생님 이메일</label><input id="temail" type="email" autocomplete="username" required>':''}<label for="tpw">선생님 비밀번호</label>
        <input id="tpw" type="password" autocomplete="current-password" required>
        <p class="err" id="err"></p>
        <button class="btn big primary">들어가기</button>
      </form>
      <a class="teacher-link" href="#/home">← 학생 화면으로</a>
    </div>`;
    $('#tf').onsubmit = async (e) => {
      e.preventDefault();
      try { const pw = await api.teacherLogin(isOnline?$('#temail').value:'', $('#tpw').value); await api.teacherOverview(pw); state.teacherPw = pw; render(); }
      catch (ex) { $('#err').textContent = ex.message; }
    };
    return;
  }
  const pw = state.teacherPw;
  let data;
  try { data = await api.teacherOverview(pw); } catch (e) { state.teacherPw = null; toast(e.message); return render(); }
  const tab = store.get('ovh_ttab', 'students'); let cls = store.get('ovh_tcls', 'all');
  const cname = (id) => (data.classes.find((c) => c.id === id) || {}).name || '-';
  const fmt = (d) => { const x = new Date(d); return `${x.getMonth() + 1}/${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
  const studs = data.students.filter((s) => cls === 'all' || s.class_id === Number(cls));
  const hard = data.hard_words.filter((h) => cls === 'all' || h.class_id === Number(cls));
  const hardAgg = Object.values(hard.reduce((m, h) => { (m[h.word_id] ||= { word_id: h.word_id, wrong: 0, correct: 0 }); m[h.word_id].wrong += Number(h.wrong); m[h.word_id].correct += Number(h.correct); return m; }, {}))
    .sort((a, b) => b.wrong - a.wrong).slice(0, 20);

  app.innerHTML = `<header class="topbar t">
    <button class="back" id="tback" aria-label="선생님 로그아웃 후 학생 화면으로">←</button><h1>👩‍🏫 선생님 화면</h1>
    <button class="btn ghost small" id="tout">나가기</button></header>
  <div class="page wide">
    ${isOnline ? '' : '<p class="demo">체험 모드: 이 기기에 저장된 기록만 보여요. 초기 비밀번호 oregon1234</p>'}
    <nav class="ttabs">
      ${[['students', '학생 현황'], ['ranking', '반별 랭킹'], ['hard', '어려운 단어'], ['assignments', '과제'], ['content', 'Excel 콘텐츠'], ['classes', '반 관리'], ['settings', '설정']].map(([k, n]) => `<button class="${k === tab ? 'on' : ''}" data-t="${k}">${n}</button>`).join('')}
    </nav>
    ${tab === 'students' || tab === 'ranking' || tab === 'hard' ? `<div class="class-pick">
      <button class="chip ${cls === 'all' ? 'on' : ''}" data-c="all">전체</button>
      ${data.classes.map((c) => `<button class="chip ${String(c.id) === String(cls) ? 'on' : ''}" data-c="${c.id}">${esc(c.name)}</button>`).join('')}</div>` : ''}
    <div id="tbody"></div>
  </div>`;
  const body = $('#tbody');
  if (tab === 'students') {
    body.innerHTML = `
    <div class="stat-row">
      <div class="stat"><b>${studs.length}</b><small>학생 수</small></div>
      <div class="stat"><b>${studs.filter((s) => s.week_sessions > 0).length}</b><small>이번 주 참여</small></div>
      <div class="stat"><b>${studs.length ? Math.round(studs.reduce((t, s) => t + STAGES.reduce((sum,stage)=>sum+teacherCourseLearned(s,stage.id),0), 0) / studs.length) : 0}</b><small>평균 익힌 단어</small></div>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>반</th><th>이름</th><th>포인트</th><th>7일 포인트</th><th>7일 학습</th><th>익힌 단어</th><th>배지</th><th>최근 접속</th><th></th></tr></thead>
      <tbody>${studs.map((s) => `<tr>
        <td>${esc(cname(s.class_id))}</td><td><b>${esc(s.name)}</b></td><td>${s.acorns}</td><td>${s.week_acorns}</td><td>${s.week_sessions}회</td>
        <td>${STAGES.reduce((sum,stage)=>sum+teacherCourseLearned(s,stage.id),0)}/${ALL_WORDS.length}<br><small>${STAGES.map(stage=>`${stage.label} ${teacherCourseLearned(s,stage.id)}/${stage.target}`).join(' · ')}</small></td><td>${(s.badges || []).length}</td><td>${fmt(s.last_active)}</td>
        <td class="acts"><button class="mini" data-act="detail" data-id="${s.id}" title="학습 상세">📊 상세</button><button class="mini" data-act="pin" data-id="${s.id}" title="비밀번호 재설정">🔑</button>
          <button class="mini" data-act="move" data-id="${s.id}" title="반 이동">↔️</button>
          <button class="mini" data-act="del" data-id="${s.id}" data-n="${esc(s.name)}" title="삭제">🗑️</button></td></tr>`).join('') || '<tr><td colspan="10" class="muted">아직 학생이 없어요. 학생이 첫 로그인하면 자동으로 등록돼요.</td></tr>'}</tbody>
    </table></div>
    <form class="card form inline" id="addst">
      <b>학생 미리 등록</b>
      <select id="sc">${data.classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
      <input id="sn" placeholder="이름" required maxlength="20"><input id="sp" placeholder="비밀번호 4자리" inputmode="numeric" maxlength="4" required>
      <button class="btn primary">추가</button>
    </form>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      try {
        if (b.dataset.act === 'detail') { const student=data.students.find(item=>item.id===b.dataset.id);if(student)await showTeacherStudentDetail(pw,student);return; }
        if (b.dataset.act === 'pin') { const p = prompt('새 비밀번호(숫자 4자리)'); if (!p) return; await api.teacherResetPin(pw, b.dataset.id, p); toast('비밀번호를 바꿨어요'); }
        if (b.dataset.act === 'move') {
          const list = data.classes.map((c, k) => `${k + 1}. ${c.name}`).join('\n'); const n = Number(prompt('옮길 반 번호를 입력하세요\n' + list));
          const c = data.classes[n - 1]; if (!c) return; await api.teacherMoveStudent(pw, b.dataset.id, c.id); toast('반을 옮겼어요');
        }
        if (b.dataset.act === 'del') { if (!confirm(`${b.dataset.n} 학생과 학습 기록을 모두 지울까요?`)) return; await api.teacherDeleteStudent(pw, b.dataset.id); toast('삭제했어요'); }
        render();
      } catch (ex) { toast(ex.message); }
    };
    $('#addst').onsubmit = async (e) => {
      e.preventDefault();
      try { await api.teacherAddStudent(pw, Number($('#sc').value), $('#sn').value, $('#sp').value); toast('학생을 추가했어요'); render(); } catch (ex) { toast(ex.message); }
    };
  } else if (tab === 'ranking') {
    const classes = data.classes.filter((c) => cls === 'all' || String(c.id) === String(cls));
    body.innerHTML = `<p class="muted">누적 포인트 기준으로 각 반의 1위부터 10위까지 표시합니다.</p><div class="ranking-grid">${classes.map((c) => {
      const ranked = data.students.filter((s) => s.class_id === c.id).sort((a,b) => Number(b.acorns)-Number(a.acorns) || a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id))).slice(0,10);
      return `<section class="card ranking-card"><h2>${esc(c.name)} <small>TOP 10</small></h2>${ranked.length ? `<ol class="ranking-list">${ranked.map((s,index) => `<li><b class="rank-no">${index < 3 ? ['🥇','🥈','🥉'][index] : `${index+1}위`}</b><span>${esc(s.name)}</span><strong>⭐ ${Number(s.acorns||0)}</strong></li>`).join('')}</ol>` : '<p class="muted">등록된 학생이 없어요.</p>'}</section>`;
    }).join('')}</div>`;
  } else if (tab === 'hard') {
    body.innerHTML = `<p class="muted">퀴즈·스펠링·문장 학습에서 많이 틀린 단어예요. 수업 시간 복습에 활용하세요.</p>
    <div class="hard-list">${hardAgg.map((h) => { const w = WORD_BY_ID[h.word_id]; if (!w) return '';
      const rate = Math.round((h.wrong / (h.wrong + h.correct)) * 100);
      return `<div class="hard"><span class="meaning-icon">${w.icon}</span><b>${esc(w.en)}</b><small>${esc(w.ko)} · ${topicById(w.topic).name}</small>
        <span class="bar"><i style="width:${rate}%"></i></span><span class="num">오답 ${h.wrong}회 (${rate}%)</span></div>`; }).join('') || '<p class="muted">아직 기록이 없어요.</p>'}</div>`;
  } else if (tab === 'assignments') {
    body.innerHTML = `<form class="card form" id="assignment-form"><b>반 과제 배정</b>
      <label>반</label><select id="as-class">${data.classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
      <label>Unit</label><select id="as-unit">${TOPICS.map((t) => `<option value="${esc(t.id)}">${stageById(t.stage).label} · ${esc(t.name)} (${esc(t.en)})</option>`).join('')}</select>
      <label>마감일</label><input id="as-due" type="date"><button class="btn primary">과제 저장</button></form>`;
    $('#assignment-form').onsubmit = async (e) => { e.preventDefault(); const due=$('#as-due').value ? new Date($('#as-due').value+'T23:59:59+09:00').toISOString() : null; try { await api.teacherSetAssignment(pw,Number($('#as-class').value),$('#as-unit').value,due);toast('과제를 저장했어요'); } catch(ex){toast(ex.message);} };
  } else if (tab === 'content') {
    body.innerHTML = `<div class="card form"><b>Excel 콘텐츠 관리</b><p class="muted">양식을 내려받아 수정한 뒤 먼저 검증하세요. 오류가 있으면 데이터베이스는 바뀌지 않습니다.</p>
      <a class="btn ghost" href="/뉴오리건_VOCA_콘텐츠_업로드_양식.xlsx" download>📥 Excel 양식 다운로드</a>
      <input id="content-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
      <div class="row-btns"><button class="btn" id="content-validate">검증·미리보기</button><button class="btn primary" id="content-publish" disabled>게시</button></div><div id="content-result"></div></div><div class="card"><b>게시 버전·롤백</b><div id="content-versions"><p class="muted">버전을 불러오는 중…</p></div></div>`;
    let parsed=null; const result=$('#content-result');
    $('#content-validate').onclick=async()=>{const file=$('#content-file').files[0];if(!file)return toast('Excel 파일을 선택해 주세요');result.innerHTML='<p class="muted">파일을 검사하는 중…</p>';try{parsed=await parseContentWorkbook(file);if(parsed.errors.length){$('#content-publish').disabled=true;result.innerHTML=`<p class="err"><b>${parsed.errors.length}개 오류</b></p><ol>${parsed.errors.slice(0,50).map(x=>`<li>${esc(x.sheet)} ${x.row||'-'}행: ${esc(x.message)}</li>`).join('')}</ol>`;return;}$('#content-publish').disabled=false;result.innerHTML=`<p class="good"><b>검증 통과</b></p><p>단어 ${parsed.summary.vocabulary} · 문장 ${parsed.summary.sentences} · 문제 ${parsed.summary.exercises} · 자산 ${parsed.summary.assets}</p>`;}catch(ex){parsed=null;$('#content-publish').disabled=true;result.innerHTML=`<p class="err">${esc(ex.message)}</p>`;}};
    $('#content-publish').onclick=async()=>{const file=$('#content-file').files[0];if(!parsed||!file)return;if(!confirm('검증한 내용을 새 콘텐츠 버전으로 게시할까요?'))return;try{const out=await api.adminImportContent(file.name,parsed.payload,true);if(!out.ok){result.innerHTML=`<p class="err">게시 차단: ${esc(JSON.stringify(out.errors))}</p>`;return;}result.innerHTML=`<p class="good"><b>${esc(out.version)} 게시 완료</b></p><p>추가 ${out.added} · 수정 ${out.changed} · 보관 ${out.archived}</p>`;$('#content-publish').disabled=true;}catch(ex){result.innerHTML=`<p class="err">${esc(ex.message)}</p>`;}};
    try{const versions=await api.adminContentVersions();$('#content-versions').innerHTML=versions.map(v=>`<div class="class-row"><span><b>${esc(v.version)}</b><small> ${esc(v.status)}</small></span><button class="mini" data-rollback="${esc(v.version)}">이 버전으로 복원</button></div>`).join('')||'<p class="muted">저장된 버전이 없어요.</p>';$('#content-versions').onclick=async e=>{const b=e.target.closest('[data-rollback]');if(!b||!confirm(`${b.dataset.rollback} 버전으로 콘텐츠를 복원할까요? 학생 학습 기록은 유지됩니다.`))return;try{const out=await api.adminRollbackContent(b.dataset.rollback);toast(`${out.restored_from} 버전으로 복원했어요`);render();}catch(ex){toast(ex.message);}};}catch(ex){$('#content-versions').innerHTML=`<p class="err">${esc(ex.message)}</p>`;}
  } else if (tab === 'classes') {
    body.innerHTML = `<div class="card">
      ${data.classes.map((c) => `<div class="class-row"><b>${esc(c.name)}</b><span class="muted">${data.students.filter((s) => s.class_id === c.id).length}명</span>
        <button class="mini" data-act="ren" data-id="${c.id}">✏️ 이름 변경</button><button class="mini" data-act="cdel" data-id="${c.id}" data-n="${esc(c.name)}">🗑️ 삭제</button></div>`).join('')}
      <form class="form inline" id="addc"><input id="cn" placeholder="새 반 이름 (예: 3학년 화목반)" required maxlength="30"><button class="btn primary">반 추가</button></form>
    </div>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      try {
        if (b.dataset.act === 'ren') { const n = prompt('새 반 이름'); if (!n) return; await api.teacherRenameClass(pw, Number(b.dataset.id), n); }
        if (b.dataset.act === 'cdel') { if (!confirm(`${b.dataset.n}을(를) 삭제하면 그 반 학생 기록도 모두 지워져요. 계속할까요?`)) return; await api.teacherDeleteClass(pw, Number(b.dataset.id)); }
        render();
      } catch (ex) { toast(ex.message); }
    };
    $('#addc').onsubmit = async (e) => { e.preventDefault(); try { await api.teacherAddClass(pw, $('#cn').value); render(); } catch (ex) { toast(ex.message); } };
  } else {
    body.innerHTML = `<form class="card form" id="cpw">
      <b>선생님 비밀번호 변경</b>
      <input id="np" type="password" placeholder="새 비밀번호 (8자 이상)" required minlength="8" autocomplete="new-password">
      <input id="np2" type="password" placeholder="새 비밀번호 확인" required autocomplete="new-password">
      <button class="btn primary">변경</button></form>
      <div class="card"><b>앱 정보</b><p class="muted small">학습 항목 ${ALL_WORDS.length}개 · 단원 ${TOPICS.length}개<br>저장 방식: ${isOnline ? 'Supabase 온라인 저장' : '이 기기 저장(체험 모드)'}</p></div>`;
    $('#cpw').onsubmit = async (e) => {
      e.preventDefault(); const a = $('#np').value;
      if (a !== $('#np2').value) return toast('두 비밀번호가 달라요');
      try { await api.teacherSetPassword(pw, a); state.teacherPw = a; toast('비밀번호를 바꿨어요'); } catch (ex) { toast(ex.message); }
    };
  }
  $$('.ttabs button').forEach((b) => b.onclick = () => { store.set('ovh_ttab', b.dataset.t); render(); });
  $$('[data-c]').forEach((b) => b.onclick = () => { store.set('ovh_tcls', b.dataset.c); render(); });
  $('#tout').onclick = $('#tback').onclick = async () => { await api.teacherLogout(); state.teacherPw=null; go('#/home'); };
};

// ================= 시작 =================
(async function boot() {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  window.addEventListener('online', async () => {
    if (session.get() && (!state.me || state.restoreError)) { await restoreStudentSession(); render(); }
    const out=await api.flushPendingResults(); if(out.sent) toast(`오프라인 학습 ${out.sent}건을 저장했어요`);
  });
  if (typeof navigator !== 'undefined' && navigator.onLine) api.flushPendingResults().catch(() => {});
  const initialPath = (location.hash.replace(/^#\/?/, '') || 'home').split('/')[0];
  if ((initialPath === 'teacher' || initialPath === 'parent') && await api.hasAuthSession().catch(() => false)) {
    if (initialPath === 'teacher') state.teacherPw = 'authenticated';
    if (initialPath === 'parent') state.parentReady = true;
  }
  const s = session.get();
  if (s && s.profile?.id === s.id && s.profile?.token === s.token) {
    state.me = s.profile;
    render();
    await restoreStudentSession();
    if (!state.me) render();
  } else {
    if (s) await restoreStudentSession();
    render();
  }
})();
