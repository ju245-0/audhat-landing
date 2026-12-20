// Login, activation, password reset, role chooser and the small sync line. Korean, plain, keyboard friendly (real <form>, labels, role="alert" errors, no emoji).
import { h } from '../ui/dom.js';

const PASSWORD_MIN = 8;

export function createAuthScreens({ frame, session, onLoggedIn, download, interceptId = null }) {
  const field = (id, label, attrs = {}) => { const input = h('input', { id, ...attrs }); return { input, row: h('div', { class: 'field' }, h('label', { for: id }, label), input) }; };
  /** A password field with a show / hide button (the button never submits the form; the field starts hidden and is hidden again by the browser when the screen is replaced). */
  const passwordField = (id, label, attrs = {}) => {
    const input = h('input', { id, type: 'password', ...attrs });
    const toggle = h('button', { type: 'button', class: 'pw-toggle link', 'aria-controls': id, 'aria-pressed': 'false', onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.textContent = show ? '숨기기' : '보기';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
    } }, '보기');
    toggle.setAttribute('aria-label', '비밀번호 보기');
    return { input, row: h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'pw-wrap' }, input, toggle)) };
  };

  const EYE = 'M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.2A4.2 4.2 0 1 1 12 7.8a4.2 4.2 0 0 1 0 8.4Zm0-6.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z';
  const eyeSvg = (off) => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = globalThis.document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '22'); svg.setAttribute('height', '22'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    const body = globalThis.document.createElementNS(NS, 'path'); body.setAttribute('d', EYE); body.setAttribute('fill', 'currentColor'); svg.append(body);
    if (off) { const slash = globalThis.document.createElementNS(NS, 'path'); slash.setAttribute('d', 'M3.5 3.5 L20.5 20.5'); slash.setAttribute('stroke', 'currentColor'); slash.setAttribute('stroke-width', '2'); slash.setAttribute('fill', 'none'); svg.append(slash); }
    return svg;
  };
  /** The login password box: an eye icon INSIDE the box on the right (gray = hidden, black = shown). It never submits the form and is skipped by Tab (tabindex -1) but can be clicked. */
  const passwordFieldIcon = (id, label, attrs = {}) => {
    const input = h('input', { id, type: 'password', ...attrs });
    const toggle = h('button', { type: 'button', class: 'pw-eye', tabindex: '-1', 'aria-controls': id, 'aria-pressed': 'false', 'aria-label': '비밀번호 보기', onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
      toggle.replaceChildren(eyeSvg(show));
    } }, eyeSvg(false));
    return { input, row: h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'pw-wrap pw-wrap-eye' }, input, toggle)) };
  };

  function showLogin(message = '') {
    const error = h('p', { class: 'error', role: 'alert' }, message);
    const id = field('login-id', 'ID', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'login-id-hint' });
    id.row.append(h('p', { class: 'hint login-id-hint', id: 'login-id-hint' }, '대소문자 구분 없음.'));
    const pw = passwordFieldIcon('login-password', '비밀번호', { autocomplete: 'current-password' });
    const submit = h('button', { type: 'submit', class: 'login-submit' }, '로그인');
    const form = h('form', { class: 'login-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      if (interceptId?.(id.input.value)) { id.input.value = ''; return; }
      if (!id.input.value.trim() || !pw.input.value) { error.textContent = '아이디와 비밀번호를 입력해 주세요.'; return; }
      submit.disabled = true; error.textContent = '';
      const r = await session.login(id.input.value, pw.input.value);
      submit.disabled = false;
      if (r.ok) { pw.input.value = ''; onLoggedIn(r.user); } else { error.textContent = r.message; pw.input.value = ''; }
    } }, id.row, pw.row, submit, error);
    // Enter in the ID or the password box logs in (one submit; the browser's own implicit submit is cancelled so it cannot fire twice; not while a Korean IME is composing)
    for (const input of [id.input, pw.input]) input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    frame(
      h('h1', { class: 'brand' }, h('span', { class: 'logo-slot', 'data-logo-slot': '' }), 'AUDHAT'), // logo-slot: the AUDHAT logo image goes here later (empty on purpose)
      form,
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'to-activate link', onclick: () => showActivate() }, '회원가입'),
        h('button', { type: 'button', class: 'to-reset link', onclick: () => showReset() }, '재설정 코드로 비밀번호 바꾸기')));
  }

  async function backup() { download(await session.backupJson()); }

  function showActivate() {
    const error = h('p', { class: 'error', role: 'alert' }, '');
    const code = field('act-code', '활성화 코드', { type: 'text', autocomplete: 'off', spellcheck: 'false' });
    const id = field('act-login-id', '아이디', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'act-id-hint' });
    const pw = passwordField('act-password', '비밀번호', { autocomplete: 'new-password', 'aria-describedby': 'act-pw-hint' });
    const pw2 = passwordField('act-password2', '비밀번호 한 번 더', { autocomplete: 'new-password' });
    const personName = field('act-name', '이름', { type: 'text', maxlength: '40', autocomplete: 'name' });
    const birth = field('act-birth', '생년월일', { type: 'date', max: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), autocomplete: 'bday' });
    const submit = h('button', { type: 'submit', class: 'activate-submit' }, '계정 만들기');
    // Who signs up decides what is asked: only a client gives a name and a birth date (an expert or a caregiver has none; the server refuses them).
    const kind = h('select', { id: 'act-kind', class: 'act-kind', 'aria-label': '가입하는 사람', onchange: () => { const c = kind.value === 'client'; personName.row.hidden = !c; birth.row.hidden = !c; } },
      h('option', { value: 'client' }, '내담자'), h('option', { value: 'expert' }, '전문가'), h('option', { value: 'caregiver' }, '보호자'));
    const kindRow = h('div', { class: 'field' }, h('label', { for: 'act-kind' }, '가입하는 사람'), kind);
    const form = h('form', { class: 'activate-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); error.textContent = '';
      const isClient = kind.value === 'client';
      if (!code.input.value.trim() || !id.input.value.trim() || !pw.input.value || (isClient && (!personName.input.value.trim() || !birth.input.value))) { error.textContent = '빈 칸을 모두 채워 주세요.'; return; }
      if (isClient && personName.input.value.trim().length > 40) { error.textContent = '이름은 40자까지 적을 수 있어요.'; return; }
      if (isClient && birth.input.value > birth.input.max) { error.textContent = '생년월일은 오늘 이후일 수 없어요.'; return; }
      if (pw.input.value.length < PASSWORD_MIN) { error.textContent = `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.`; return; }
      if (pw.input.value !== pw2.input.value) { error.textContent = '비밀번호가 서로 달라요.'; return; }
      submit.disabled = true;
      const r = await session.activate(code.input.value, id.input.value, pw.input.value, isClient ? { name: personName.input.value, birthDate: birth.input.value } : null);
      submit.disabled = false;
      if (r.ok) showLogin('계정이 만들어졌어요. 방금 정한 아이디와 비밀번호로 로그인해 주세요.'); else error.textContent = r.message;
    } }, kindRow, code.row, personName.row, birth.row, id.row, h('p', { class: 'hint', id: 'act-id-hint' }, '아이디는 4~32자, 영문 소문자·숫자와 . _ - 만 써요. 대문자로 쓰면 소문자로 바뀌어요.'),
    pw.row, h('p', { class: 'hint', id: 'act-pw-hint' }, `비밀번호는 ${PASSWORD_MIN}자 이상이에요.`), pw2.row, submit, error);
    frame(h('h2', {}, '계정 만들기'), form, h('button', { type: 'button', class: 'back link', onclick: () => showLogin() }, '로그인으로 돌아가기'));
  }

  /** The code from the admin (비밀번호 재설정 코드) + a new password. The login id is not asked: the code belongs to one account. */
  function showReset() {
    const error = h('p', { class: 'error', role: 'alert' }, '');
    const code = field('reset-code', '재설정 코드', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
    const pw = passwordField('reset-password', '새 비밀번호', { autocomplete: 'new-password', 'aria-describedby': 'reset-pw-hint' });
    const pw2 = passwordField('reset-password2', '새 비밀번호 한 번 더', { autocomplete: 'new-password' });
    const submit = h('button', { type: 'submit', class: 'reset-submit' }, '비밀번호 바꾸기');
    const form = h('form', { class: 'activate-form reset-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); error.textContent = '';
      if (!code.input.value.trim() || !pw.input.value) { error.textContent = '빈 칸을 모두 채워 주세요.'; return; }
      if (pw.input.value.length < PASSWORD_MIN) { error.textContent = `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.`; return; }
      if (pw.input.value !== pw2.input.value) { error.textContent = '비밀번호가 서로 달라요.'; return; }
      submit.disabled = true;
      const r = await session.reset(code.input.value, pw.input.value);
      submit.disabled = false;
      if (r.ok) showLogin('비밀번호를 바꿨어요. 다른 기기의 로그인은 모두 풀렸어요. 새 비밀번호로 로그인해 주세요.'); else error.textContent = r.message;
    } }, code.row, pw.row, h('p', { class: 'hint', id: 'reset-pw-hint' }, `비밀번호는 ${PASSWORD_MIN}자 이상이에요. 재설정 코드는 코드를 발급한 전문가(또는 관리자)에게 받고, 만든 지 24시간 안에 한 번만 쓸 수 있어요.`), pw2.row, submit, error);
    frame(h('h2', {}, '비밀번호 바꾸기'), form, h('button', { type: 'button', class: 'back link', onclick: () => showLogin() }, '로그인으로 돌아가기'));
  }

  /**
   * The sync notice of the participant screens: null (nothing at all, no space) while everything is fine. A notice exists only while a problem exists:
   *   로그인이 필요해요 (401: sending paused)  |  서버에 연결되지 않음 (offline)  |  보낼 기록 N개 (only when sending failed or is paused)
   *   | 서버에 같은 번호의 다른 기록이 있어 보내지 못한 기록 N개 (conflict)  |  서버가 받지 않은 기록 N개 (invalid)  |  설정을 서버에서 받지 못함 (cache / builtin).
   * The queue keeps running in the background; the notice disappears as soon as the problem is gone.
   */
  function syncLine(status) {
    if (!status) return null;
    const bits = [];
    if (status.paused) bits.push('로그인이 필요해요. 기록 전송이 멈춰 있어요.');
    else if (status.offline) bits.push('서버에 연결되지 않아 기록을 이 기기에 보관 중이에요.');
    if (status.pending > 0 && (status.paused || status.offline || status.message)) bits.push(`보낼 기록 ${status.pending}개`);
    if (status.conflict > 0) bits.push(`서버에 같은 번호의 다른 기록이 있어 보내지 못한 기록 ${status.conflict}개(이 기기에는 그대로 있어요)`);
    if (status.invalid > 0) bits.push(`서버가 받지 않은 기록 ${status.invalid}개(이 기기에는 그대로 있어요)`);
    if (status.settings === 'cache') bits.push('설정을 서버에서 받지 못해 이 기기에 저장된 설정을 쓰고 있어요.');
    if (status.settings === 'builtin') bits.push('설정을 서버에서 받지 못해 기본 설정을 쓰고 있어요.');
    if (bits.length === 0) return null;
    return h('p', { class: `sync-line${status.conflict || status.invalid ? ' sync-warn' : ''}`, role: 'status' }, bits.join(' · '));
  }
  return { showLogin, showActivate, showReset, syncLine, backup };
}
