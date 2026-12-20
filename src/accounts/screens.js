// Account screens (wording: 내담자 here, 참가자 on the results / research screens).
// ADMIN: create experts, list every account (type, status, issuer, caregiver link), reissue codes, disable / enable, link extra experts as counselors, change the responsible expert. The admin does not issue clients.
// EXPERT in 「계정 발급」 mode (showIssue): issue a client (+ its caregiver) code, list OWN clients with name / birth date, reissue codes, deactivate, make a missing caregiver code.
// EXPERT in 「설계자」 mode (showSubjects, read-only): the list of own participants with the result-disclosure switch.
// A one-time code is shown in a box that stays until it is dismissed (a copy button and a warning); the code itself is never kept anywhere else.
import { h } from '../ui/dom.js';
import { messageOf } from '../storage/index.js';

const TYPE_LABEL = { admin: '관리자', expert: '전문가', client: '내담자', caregiver: '보호자' };
const STATUS_LABEL = { active: '사용 중', invited: '활성화 전', disabled: '비활성' };

export function createAccountScreens({ frame, api, copyText, back, now = () => new Date() }) {
  const notice = h('p', { class: 'notice', role: 'status' }, '');
  const errorLine = h('p', { class: 'error', role: 'alert' }, '');
  const say = (t, bad = false) => { (bad ? errorLine : notice).textContent = t; (bad ? notice : errorLine).textContent = ''; };
  const run = async (promise, okText, after) => {
    const r = await promise;
    if (!r.ok) { say(messageOf(r), true); return null; }
    if (okText) say(okText);
    if (after) await after(r);
    return r;
  };

  /** The code box. `code` exists only in this node: it stays on the screen until the person closes it (닫기) or leaves the screen, and cannot be shown again after that. */
  function codeBox(title, code, expiresAt) {
    const copied = h('span', { class: 'copied', role: 'status' }, '');
    const box = h('div', { class: 'once-code card', role: 'group', 'aria-label': title },
      h('h3', {}, title),
      h('p', { class: 'code-value' }, code),
      h('p', { class: 'warn' }, '이 코드는 지금 한 번만 보여요. 아래 닫기를 누르거나 화면을 벗어나면 다시 볼 수 없어요. 지금 복사해서 본인에게 전해 주세요.'),
      expiresAt ? h('p', { class: 'hint' }, `사용 기한: ${new Date(expiresAt).toLocaleString('ko-KR')}`) : null,
      h('button', { type: 'button', class: 'copy-code', onclick: async () => { try { await copyText(code); copied.textContent = '복사했어요.'; } catch { copied.textContent = '복사하지 못했어요. 코드를 직접 선택해 복사해 주세요.'; } } }, '복사'), copied,
      h('button', { type: 'button', class: 'dismiss-code link', onclick: () => box.remove() }, '닫기 (코드를 다 전했어요)'));
    return box;
  }
  /** New codes are added on top and none is replaced: a code that was not dismissed yet stays visible. */
  const showCode = (slot, title, code, expiresAt) => slot.prepend(codeBox(title, code, expiresAt));
  const codeFrom = (r) => r.body.activationCode ?? r.body.resetCode;
  /** A confirmation box (예 / 취소) in `slot`; `action` runs only after 예. */
  function askConfirm(slot, text, label, action, onCancel = null) {
    slot.replaceChildren(h('div', { class: 'confirm-box card', role: 'alertdialog', 'aria-label': '확인' }, h('p', { class: 'confirm-text' }, text),
      h('button', { type: 'button', class: 'confirm-yes', onclick: async () => { slot.replaceChildren(); await action(); } }, label),
      h('button', { type: 'button', class: 'confirm-no link', onclick: () => { slot.replaceChildren(); onCancel?.(); } }, '취소')));
  }

  // ------------------------------------------------------------ admin: accounts
  async function showAdmin() {
    const onceSlot = h('div', { class: 'code-slot' });
    const confirmSlot = h('div', { class: 'confirm-slot', role: 'group' });
    const list = h('div', { class: 'user-list' });
    const createExpert = h('button', { type: 'button', class: 'create-expert', onclick: () => run(api.post('/experts', {}), '전문가 계정을 만들었어요.', (r) => { showCode(onceSlot, `${r.body.code} 활성화 코드`, codeFrom(r), r.body.expiresAt); return refresh(); }) }, '전문가 코드 만들기');
    const issue = (u) => {
      const activation = u.status === 'invited';
      const what = activation ? '활성화 코드' : '비밀번호 재설정 코드';
      askConfirm(confirmSlot, `${u.code}의 ${what}를 새로 만들까요? 이전에 만든 코드는 바로 쓸 수 없게 돼요.${activation ? '' : ' 새 코드로 비밀번호를 바꾸면 이 계정의 로그인은 모두 풀려요.'} 코드를 받는 사람이 맞는지 먼저 확인해 주세요.`, `${what} 만들기`,
        () => run(api.post(`/users/${u.code}/reset-code`), '새 코드를 만들었어요.', (x) => { showCode(onceSlot, `${u.code} ${x.body.purpose === 'activation' ? '활성화' : '재설정'} 코드`, codeFrom(x), x.body.expiresAt); }));
    };
    const deactivate = (u) => askConfirm(confirmSlot, `${u.code} 계정을 비활성화할까요? 이 계정은 바로 로그인할 수 없게 되고, 지금 로그인해 있다면 풀려요.${u.type === 'client' ? ' 이 내담자의 보호자 계정도 함께 비활성화돼요.' : ''} 기록은 지워지지 않고, 나중에 "다시 사용"으로 되돌릴 수 있어요.`, '비활성화',
      () => run(api.post(`/users/${u.code}/disable`), `${u.code} 계정을 비활성화했어요.`, refresh));
    async function refresh() {
      const r = await api.get('/users');
      if (!r.ok) { say(messageOf(r, '목록을 불러오지 못했어요'), true); return; }
      list.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'users' },
        h('caption', {}, '계정 목록 (아이디는 관리자에게만 보여요)'),
        h('thead', {}, h('tr', {}, ['코드', '종류', '상태', '아이디', '발급한 사람', '연결', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, r.body.users.map((u) => h('tr', { 'data-code': u.code },
          h('th', { scope: 'row' }, u.code), h('td', {}, TYPE_LABEL[u.type] ?? u.type), h('td', {}, STATUS_LABEL[u.status] ?? u.status), h('td', {}, u.loginId ?? '-'),
          h('td', {}, u.issuedByCode ?? '-'), h('td', {}, u.caregiverCode ?? u.clientCode ?? '-'),
          h('td', { class: 'row-actions' }, u.type === 'admin' ? '' : [
            u.status !== 'disabled' ? h('button', { type: 'button', class: 'reset-code', onclick: () => issue(u) }, u.status === 'invited' ? '활성화 코드 다시 만들기' : '비밀번호 재설정 코드') : null,
            u.status === 'disabled'
              ? h('button', { type: 'button', class: 'enable', onclick: () => run(api.post(`/users/${u.code}/enable`), `${u.code} 계정을 다시 사용해요.`, refresh) }, '다시 사용')
              : h('button', { type: 'button', class: 'disable', onclick: () => deactivate(u) }, '비활성화')])))))));
    }
    frame(h('h2', {}, '계정 관리'), h('div', { class: 'row' }, createExpert),
      h('p', { class: 'note' }, '내담자(와 보호자) 코드는 전문가가 「계정 발급」에서 만들어요. 여기서는 전문가 코드를 만들고, 모든 계정의 코드를 다시 만들거나 비활성화해요.'), notice, errorLine, onceSlot, confirmSlot, list,
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'));
    await refresh();
  }

  // ------------------------------------------------------------ expert, 「계정 발급」 mode: own clients and their caregivers
  async function showIssue() {
    const onceSlot = h('div', { class: 'code-slot' });
    const confirmSlot = h('div', { class: 'confirm-slot', role: 'group' });
    const list = h('div', { class: 'client-list' });
    const create = h('button', { type: 'button', class: 'create-client', onclick: () => run(api.post('/clients', {}), '내담자 코드와 보호자 코드를 만들었어요.', (r) => {
      showCode(onceSlot, `보호자 ${r.body.caregiver.code} 활성화 코드`, r.body.caregiver.activationCode, r.body.caregiver.expiresAt);
      showCode(onceSlot, `내담자 ${r.body.client.code} 활성화 코드`, r.body.client.activationCode, r.body.client.expiresAt);
      return refresh();
    }) }, '내담자 코드 만들기');
    const who = (c) => `${c.code}${c.profile?.name ? ` (${c.profile.name})` : ''}`;
    const reissue = (kind, code, status, label) => askConfirm(confirmSlot, `${label}의 ${status === 'invited' ? '활성화' : '비밀번호 재설정'} 코드를 새로 만들까요? 이전에 만든 코드는 바로 쓸 수 없게 돼요.${status === 'invited' ? '' : ' 새 코드로 비밀번호를 바꾸면 이 계정의 로그인은 모두 풀려요.'} 코드를 받는 사람이 맞는지 이름과 생년월일을 확인해 주세요.`, '코드 만들기',
      () => run(api.post(`/${kind}/${code}/reset-code`), '새 코드를 만들었어요.', (x) => { showCode(onceSlot, `${code} ${x.body.purpose === 'activation' ? '활성화' : '재설정'} 코드`, codeFrom(x), x.body.expiresAt); }));
    const deactivate = (c) => askConfirm(confirmSlot, `${who(c)} 내담자를 비활성화할까요? 이 내담자와 보호자는 바로 로그인할 수 없게 돼요. 기록은 지워지지 않고, 나중에 "다시 사용"으로 되돌릴 수 있어요.`, '비활성화', () => run(api.post(`/clients/${c.code}/disable`), `${c.code}를 비활성화했어요.`, refresh));
    async function refresh() {
      const r = await api.get('/clients');
      if (!r.ok) { say(messageOf(r, '목록을 불러오지 못했어요'), true); return; }
      list.replaceChildren(r.body.clients.length === 0 ? h('p', { class: 'empty clients-empty' }, '아직 내담자가 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'clients' },
        h('caption', {}, '내 내담자 (이름과 생년월일은 내가 담당하는 내담자만 보여요)'),
        h('thead', {}, h('tr', {}, ['코드', '이름', '생년월일', '상태', '보호자 코드', '보호자 상태', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, r.body.clients.map((c) => h('tr', { 'data-code': c.code },
          h('th', { scope: 'row' }, c.code), h('td', { class: 'profile-name' }, c.profile?.name ?? '-'), h('td', { class: 'profile-birth' }, c.profile?.birthDate ?? '-'),
          h('td', {}, STATUS_LABEL[c.status] ?? c.status), h('td', { class: 'caregiver-code' }, c.caregiver?.code ?? '-'), h('td', {}, c.caregiver ? (STATUS_LABEL[c.caregiver.status] ?? c.caregiver.status) : '-'),
          h('td', { class: 'row-actions' },
            c.status !== 'disabled' ? h('button', { type: 'button', class: 'reset-code', onclick: () => reissue('clients', c.code, c.status, who(c)) }, c.status === 'invited' ? '활성화 코드 다시 만들기' : '비밀번호 재설정 코드') : null,
            c.caregiver && c.caregiver.status !== 'disabled' ? h('button', { type: 'button', class: 'reset-caregiver-code', onclick: () => reissue('caregivers', c.caregiver.code, c.caregiver.status, `${c.caregiver.code} (${c.code}의 보호자)`) }, c.caregiver.status === 'invited' ? '보호자 활성화 코드' : '보호자 비밀번호 재설정 코드') : null,
            !c.caregiver ? h('button', { type: 'button', class: 'make-caregiver', onclick: () => run(api.post(`/clients/${c.code}/caregiver`), '보호자 코드를 만들었어요.', (x) => { showCode(onceSlot, `보호자 ${x.body.caregiver.code} 활성화 코드`, x.body.caregiver.activationCode, x.body.caregiver.expiresAt); return refresh(); }) }, '보호자 코드 만들기') : null,
            c.status === 'disabled'
              ? h('button', { type: 'button', class: 'enable', onclick: () => run(api.post(`/clients/${c.code}/enable`), `${c.code}를 다시 사용해요.`, refresh) }, '다시 사용')
              : h('button', { type: 'button', class: 'disable', onclick: () => deactivate(c) }, '비활성화'))))))));
    }
    frame(h('h2', {}, '계정 발급'), h('div', { class: 'row' }, create),
      h('p', { class: 'note' }, '내담자 코드를 만들면 보호자 코드도 함께 만들어져요. 두 코드는 지금 한 번만 보여요. 이름과 생년월일은 내담자가 회원가입 때 직접 적어요.'),
      notice, errorLine, onceSlot, confirmSlot, list);
    await refresh();
  }

  // ------------------------------------------------------------ clients. ADMIN: every client, reset code, change the responsible expert, extra expert links. EXPERT in 설계자 mode: own participants, read-only (+ the disclosure switch).
  async function showSubjects({ admin = false } = {}) {
    const onceSlot = h('div', { class: 'code-slot' });
    const confirmSlot = h('div', { class: 'confirm-slot', role: 'group' });
    const list = h('div', { class: 'subject-list' });
    let designers = [];
    const settingsText = (s) => (s.settingsSource?.ownerType === 'DESIGNER' ? `내 설정 버전 ${s.settingsSource.version}` : (s.settingsSource?.ownerType === 'SYSTEM' ? `전체 기본 설정 버전 ${s.settingsSource.version}` : '내장 기본값'));
    const ownerSelect = (value, id, onchange) => h('select', { id, class: 'owner-select', 'aria-label': '담당 전문가', onchange },
      h('option', { value: '' }, '선택해 주세요'), h('option', { value: 'none', selected: value === 'none' }, '담당 없음 (관리자가 직접 관리)'),
      designers.map((d) => h('option', { value: d.code, selected: value === d.code }, `${d.code} 전문가`)));
    const loadDesigners = async () => { if (admin) { const u = await api.get('/users'); designers = u.ok ? u.body.users.filter((x) => x.type === 'expert' && x.status !== 'disabled') : []; } };
    async function refresh() {
      await loadDesigners();
      const r = await api.get('/subjects');
      if (!r.ok) { say(messageOf(r, '목록을 불러오지 못했어요'), true); return; }
      const reissue = (s) => askConfirm(confirmSlot, `${s.code}의 ${s.status === 'invited' ? '활성화' : '비밀번호 재설정'} 코드를 새로 만들까요? 이전에 만든 코드는 바로 쓸 수 없게 돼요. 코드를 받는 사람이 맞는지 먼저 확인해 주세요.`, '코드 만들기',
        () => run(api.post(`/clients/${s.code}/reset-code`), '새 코드를 만들었어요.', (x) => { showCode(onceSlot, `${s.code} ${x.body.purpose === 'activation' ? '활성화' : '재설정'} 코드`, codeFrom(x), x.body.expiresAt); }));
      const editProfile = (s) => {
        const nm = h('input', { type: 'text', maxlength: '40', value: s.profile?.name ?? '', 'aria-label': '이름', class: 'profile-name-input' });
        const bd = h('input', { type: 'date', value: s.profile?.birthDate ?? '', max: new Date(now().getTime() - now().getTimezoneOffset() * 60000).toISOString().slice(0, 10), 'aria-label': '생년월일', class: 'profile-birth-input' });
        confirmSlot.replaceChildren(h('div', { class: 'confirm-box card', role: 'group', 'aria-label': `${s.code} 이름·생년월일` },
          h('p', { class: 'confirm-text' }, `${s.code}의 이름과 생년월일을 고쳐요. 두 칸 모두 적어 주세요.`), nm, bd,
          h('button', { type: 'button', class: 'profile-save', onclick: async () => { const r = await run(api.put(`/subjects/${s.code}/profile`, { name: nm.value.trim(), birthDate: bd.value }), `${s.code}의 이름·생년월일을 저장했어요.`); if (r) { confirmSlot.replaceChildren(); await refresh(); } } }, '저장'),
          h('button', { type: 'button', class: 'confirm-no link', onclick: () => confirmSlot.replaceChildren() }, '취소')));
      };
      const reassign = (s, v) => askConfirm(confirmSlot, `${s.code}의 담당 전문가를 ${v === 'none' ? '"담당 없음"' : v}(으)로 바꿀까요? 이 내담자에게 적용되는 설정과 코드 발급 권한이 바로 새 담당 전문가에게 넘어가요. 이미 쌓인 기록은 그대로예요.`, '바꾸기',
        async () => { await run(api.put(`/subjects/${s.code}/designer`, { designerCode: v === 'none' ? null : v }), `${s.code}의 담당 전문가를 바꿨어요.`); await refresh(); }, refresh);
      list.replaceChildren(r.body.subjects.length === 0 ? h('p', {}, admin ? '아직 내담자가 없어요.' : '아직 참가자가 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'subjects' },
        h('caption', {}, admin ? '전체 내담자' : '내 참가자'),
        h('thead', {}, h('tr', {}, ['코드', admin ? '이름' : null, admin ? '생년월일' : null, '담당 전문가', '상태', '결과 공개', '적용 설정', admin ? '' : null].filter((t) => t !== null).map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, r.body.subjects.map((s) => h('tr', { 'data-code': s.code },
          h('th', { scope: 'row' }, s.code),
          admin ? h('td', { class: 'profile-name' }, s.profile?.name ?? '-') : null, admin ? h('td', { class: 'profile-birth' }, s.profile?.birthDate ?? '-') : null,
          h('td', {}, admin ? ownerSelect(s.ownerDesignerCode ?? 'none', `owner-${s.code}`, (e) => { const v = e.target.value; if (v === '') { refresh(); return; } if (v === (s.ownerDesignerCode ?? 'none')) return; reassign(s, v); }) : (s.ownerDesignerCode ?? '-')),
          h('td', {}, STATUS_LABEL[s.status] ?? s.status),
          h('td', {}, h('label', {}, h('input', { type: 'checkbox', class: 'disclosure', checked: s.resultDisclosure, onchange: (e) => run(api.put(`/subjects/${s.code}/disclosure`, { resultDisclosure: e.target.checked }), '결과 공개 설정을 바꿨어요.', refresh) }), ' 결과 공개 표시(기록용)')),
          h('td', {}, settingsText(s)),
          admin ? h('td', { class: 'row-actions' }, h('button', { type: 'button', class: 'reset-code', onclick: () => reissue(s) }, s.status === 'invited' ? '활성화 코드 다시 만들기' : '비밀번호 재설정 코드'),
            h('button', { type: 'button', class: 'manage-links', 'data-code': s.code, onclick: () => showLinks(s.code, { admin }) }, '전문가 연결'),
            h('button', { type: 'button', class: 'edit-profile', 'data-code': s.code, onclick: () => editProfile(s) }, '이름·생년월일 고치기')) : null))))));
    }
    frame(h('h2', {}, admin ? '내담자 관리' : '내 참가자'),
      h('p', { class: 'note' }, admin ? '내담자 코드는 담당 전문가가 「계정 발급」에서 만들어요. 여기서는 담당 전문가 바꾸기, 코드 다시 만들기, 전문가 연결을 해요.' : '코드 만들기와 비밀번호 재설정은 「계정 발급」 탭에서 해요. 여기서는 내 참가자와 결과 공개 표시만 볼 수 있어요.'),
      notice, errorLine, onceSlot, confirmSlot, list,
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'));
    await refresh();
  }

  // ------------------------------------------------------------ B2b: who is linked to one subject (admin / owning designer). Unlinking deletes nothing.
  const timeOf = (iso) => (iso ?? '').replace('T', ' ').slice(0, 16);
  async function showLinks(code, { admin = false } = {}) {
    const [links, log] = await Promise.all([api.get(`/subjects/${code}/counselors`), api.get(`/subjects/${code}/notes`)]);
    const input = h('input', { type: 'text', id: 'link-code-input', autocomplete: 'off', placeholder: 'E-0001', 'aria-label': '연결할 전문가 코드' });
    const confirmSlot = h('div', { class: 'confirm-slot', role: 'group' });
    const askConfirm = (text, label, action) => {
      confirmSlot.replaceChildren(h('div', { class: 'confirm-box card' }, h('p', { class: 'confirm-text' }, text),
        h('button', { type: 'button', class: 'confirm-yes', onclick: async () => { confirmSlot.replaceChildren(); const r = await action(); if (r) await showLinks(code, { admin }); } }, label),
        h('button', { type: 'button', class: 'confirm-no link', onclick: () => confirmSlot.replaceChildren() }, '취소')));
    };
    const doLink = (c) => run(api.post(`/subjects/${code}/counselors`, { counselorCode: c }), `${code}에 전문가 ${c}를 연결했어요(상담자 모드로 읽기·메모).`);
    const doUnlink = (c) => run(api.del(`/subjects/${code}/counselors`, { counselorCode: c }), `${code}에서 전문가 ${c}의 연결을 풀었어요.`);
    const exclusions = log.ok ? log.body.notes.filter((n) => n.entryType !== 'note') : [];
    frame(
      h('button', { type: 'button', class: 'back link', onclick: () => showSubjects({ admin }) }, '← 내담자 목록'),
      h('h2', {}, `${code} 전문가 연결`), notice, errorLine,
      !links.ok ? h('p', { class: 'error', role: 'alert' }, messageOf(links, '연결 목록을 불러오지 못했어요')) : h('div', {},
        h('h3', {}, '지금 연결된 전문가'),
        links.body.linked.length === 0 ? h('p', { class: 'empty linked-empty' }, '연결된 전문가가 없어요.') : h('ul', { class: 'list linked' }, links.body.linked.map((l) => h('li', { class: 'card linked-row', 'data-counselor': l.counselorCode },
          h('span', {}, h('strong', {}, l.counselorCode), ` · ${timeOf(l.linkedAt)}부터`),
          h('button', { type: 'button', class: 'unlink', onclick: () => askConfirm(`${l.counselorCode}의 연결을 풀까요? 이 전문가는 ${code}의 기록을 상담자 모드에서 바로 볼 수 없게 돼요. 이미 남긴 메모와 제외 표시는 지워지지 않아요.`, '연결 풀기', () => doUnlink(l.counselorCode)) }, '연결 풀기')))),
        links.body.former.length ? h('details', { class: 'former' }, h('summary', {}, `이전에 연결했던 전문가 ${links.body.former.length}건`), h('ul', { class: 'list' }, links.body.former.map((l) => h('li', { class: 'card' }, `${l.counselorCode} · ${timeOf(l.linkedAt)} ~ ${timeOf(l.unlinkedAt)}`)))) : null),
      h('div', { class: 'field link-add' }, h('label', { for: 'link-code-input' }, '연결할 전문가 코드'), input,
        h('button', { type: 'button', class: 'link-counselor', onclick: () => { const c = input.value.trim(); if (!c) { say('연결할 전문가 코드를 먼저 적어 주세요.', true); return; } askConfirm(`전문가 ${c}를 ${code}에 연결할까요? 연결하면 이 전문가가 상담자 모드에서 ${code}의 모든 기록을 볼 수 있어요. (코드를 만들거나 비밀번호를 바꾸는 권한은 생기지 않아요.)`, '연결하기', () => doLink(c)); } }, '연결')),
      confirmSlot,
      h('h3', {}, '제외 표시 (보기만 가능)'),
      h('p', { class: 'note' }, '연결된 전문가 누구나 세션 기록을 리포트에서 제외하거나 되돌릴 수 있어요. 기록 자체는 바뀌지 않아요.'),
      exclusions.length === 0 ? h('p', { class: 'empty exclusions-empty' }, '제외 표시가 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'exclusion-table' },
        h('thead', {}, h('tr', {}, ['시각', '작성자', '구분', '기록', '사유'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, exclusions.slice().reverse().map((n) => h('tr', {}, h('td', {}, timeOf(n.createdAt)), h('td', {}, n.counselorCode), h('td', {}, n.entryType === 'exclusion' ? '제외' : '제외 취소'), h('td', { class: 'wrap' }, n.recordId), h('td', { class: 'wrap' }, n.reason ?? '')))))));
  }
  return { showAdmin, showIssue, showSubjects, showLinks };
}
