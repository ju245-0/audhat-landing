// DEVELOPER ENTRY (개발자 진입) — local development only.
//
// WHY: once the server, login and roles exist, the owner still needs the old code-based way to try every screen on one machine without any account.
// WHAT: typing DEV_CODE at the start screen's code boxes opens a launcher (일반 / 테스트 0000 / 시연 0001 / 점검 0002 / 상담가 화면 / 설계자 모드).
//       The old codes (0000, 0001, 0002, 8888, 9999) keep working exactly as before; the launcher only calls the same app functions.
//       Everything stays local: the browser's IndexedDB through src/storage (userId "DEV" for general mode); NOTHING is uploaded.
// PRODUCTION: src/ui/app.js reaches this module ONLY inside `if (import.meta.env.DEV)`; vite replaces that with `false` in `npm run build`, so the code, the code
//       number and the texts below are removed from the bundle (tree-shaken, not just hidden). tools/checkNoDevEntry.mjs and tests/dev/ fail if they appear.
// PHASE B: the login / role work can delete this file and the three `dev` lines in app.js (marked "DEV ENTRY"), or keep them; no activity code imports it.
import { h } from '../ui/dom.js';
import { CHECK_MODE_CODE, DEMO_MODE_CODE, TEST_MODE_CODE } from '../config/modeCodes.js';

export const DEV_ENTRY_MARKER = 'audhat-dev-entry-v1'; // unique text the production scan looks for
export const DEV_CODE = '7777';
export const DEV_USER_ID = 'DEV';
export const DEV_BANNER_TEXT = '개발자 버전 - 서버와 무관, 로컬 저장';

/**
 * FUTURE HOOK (disabled): a "서버 연결" switch for the developer launcher. It is always off and nothing reads it yet; when the server client exists
 * (phase B) it can be wired here without touching the activities. No server code lives in this file.
 */
export const DEV_SERVER_CONNECT = Object.freeze({ enabled: false });

/**
 * @param {{ frame: (...nodes) => void, actions: { regular: (userId: string) => void, toLauncher: (open: () => void) => void, mode: (code: string) => void, counselor: () => void, designer: () => void } }} deps
 * @returns {{ banner: HTMLElement, isCode: (text: string) => boolean, openLauncher: () => void, active: () => boolean }}
 */
// styles live here (not in src/style.css) so that the production CSS has no trace of the developer entry
const DEV_CSS = `.dev-banner{display:flex;align-items:center;justify-content:center;gap:12px;background:#b45309;color:#fff;padding:6px 10px;font-weight:700;font-size:.85rem}
.dev-banner[hidden]{display:none}.dev-banner button{background:#fff;color:#7c2d12;border-color:#fff;padding:2px 10px;font-size:.8rem}
.dev-banner button.link{background:none;color:#fff;border:none;text-decoration:underline}.dev-launcher{grid-template-columns:repeat(2,minmax(0,1fr))}`;

export function createDevEntry({ frame, actions }) {
  let active = false;
  const banner = h('div', { class: 'dev-banner', 'data-dev-entry': DEV_ENTRY_MARKER, role: 'status', hidden: true });
  const setActive = (on) => { active = on; banner.hidden = !on; };
  const fill = () => banner.replaceChildren(
    h('style', {}, DEV_CSS),
    h('span', { class: 'dev-banner-text' }, DEV_BANNER_TEXT),
    h('button', { type: 'button', class: 'dev-to-launcher', onclick: () => actions.toLauncher(openLauncher) }, '개발자 메뉴'));
  fill();
  const go = (fn) => () => { setActive(true); fn(); };
  function openLauncher() {
    setActive(true);
    const serverBox = h('label', { class: 'dev-server-connect note' }, h('input', { type: 'checkbox', class: 'dev-server-checkbox', disabled: true, checked: DEV_SERVER_CONNECT.enabled }), ' 서버 연결 (아직 없음: 꺼져 있어요)');
    frame(
      h('h2', { class: 'dev-launcher-title' }, '개발자 메뉴'),
      h('p', { class: 'note' }, '이 브라우저 안에서만 처리하고 아무 데도 올리지 않아요. 기록은 이 브라우저의 로컬 저장소에 들어가요.'),
      h('div', { class: 'dev-launcher list' },
        h('button', { type: 'button', class: 'dev-regular', onclick: go(() => actions.regular(DEV_USER_ID)) }, '일반 모드'),
        h('button', { type: 'button', class: 'dev-test', onclick: go(() => actions.mode(TEST_MODE_CODE)) }, '테스트 (0000)'),
        h('button', { type: 'button', class: 'dev-demo', onclick: go(() => actions.mode(DEMO_MODE_CODE)) }, '시연 (0001)'),
        h('button', { type: 'button', class: 'dev-check', onclick: go(() => actions.mode(CHECK_MODE_CODE)) }, '점검 (0002)'),
        h('button', { type: 'button', class: 'dev-counselor', onclick: go(() => actions.counselor()) }, '상담가 화면'),
        h('button', { type: 'button', class: 'dev-designer', onclick: go(() => actions.designer()) }, '설계자 모드')),
      serverBox,
      h('button', { type: 'button', class: 'dev-exit link', onclick: () => { setActive(false); actions.exit(); } }, '개발자 모드 나가기'));
  }
  banner.append(h('button', { type: 'button', class: 'dev-exit-banner link', onclick: () => { setActive(false); actions.exit(); } }, '나가기'));
  return { banner, isCode: (text) => String(text ?? '').trim() === DEV_CODE, openLauncher, active: () => active };
}
