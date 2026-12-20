// @vitest-environment jsdom
// 설계자 모드의 두 부분: 「공통 설계」(지금의 모든 메뉴, 먼저 열림)와 「개별 설계」. 기존 탭 모양(frame-tab)을 쓴다.
import { afterEach, describe, expect, it } from 'vitest';
import { createDesignerScreens, NAV, PARTS } from '../../src/designer/screens.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { h, mount } from '../../src/ui/dom.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
let root;
afterEach(() => { root?.remove(); root = null; });
export async function openDesigner(extra = {}) {
  root = document.createElement('div'); document.body.append(root);
  const store = extra.store ?? createMemoryDesignerStore({ now: () => new Date('2026-12-09T00:00:00.000Z') });
  const screens = createDesignerScreens({ frame: (...c) => mount(root, h('main', { class: 'wrap' }, ...c)), store, recordsStorage: createMemoryStorage(), download: () => {}, readFile: async () => '', now: () => new Date('2026-12-09T00:00:00.000Z'), ...extra.options });
  await screens.showHome(extra.page); await sleep(5);
  return { screens, store };
}

describe('two parts', () => {
  it('공통 설계 opens first with every current menu; 개별 설계 is the second tab, in the existing tab style', async () => {
    const { screens } = await openDesigner();
    expect(PARTS.map((p) => p[1])).toEqual(['공통 설계', '개별 설계']);
    expect(qa('.designer-part').map((b) => b.textContent)).toEqual(['공통 설계', '개별 설계']);
    expect(qa('.designer-part').every((b) => b.classList.contains('frame-tab'))).toBe(true); expect(q('.designer-parts').classList.contains('frame-top-tabs')).toBe(true);
    expect(q('.part-common').getAttribute('aria-selected')).toBe('true');
    expect(qa('.designer-nav button')).toHaveLength(NAV.length); // nothing was removed from 공통 설계
    expect(screens.state.part).toBe('common');
  });
  it('every NAV menu is inside 공통 설계 (none moved to 개별 설계), and switching keeps the draft', async () => {
    const { screens } = await openDesigner();
    for (const [id] of NAV) { q(`.nav-${id}`).click(); await sleep(5); expect(q('.part-common').getAttribute('aria-selected')).toBe('true'); expect(q('.designer-nav')).toBeTruthy(); }
    q('.part-individual').click(); await sleep(5);
    expect(q('.part-individual').getAttribute('aria-selected')).toBe('true'); expect(q('.designer-nav')).toBeNull(); expect(q('.designer-individual h2').textContent).toBe('개별 설계');
    q('.part-common').click(); await sleep(5); expect(q('.designer-nav')).toBeTruthy(); expect(screens.state.part).toBe('common');
  });
});

describe('보호자 열람 범위 (공통 설계 > 결과 공개 범위)', () => {
  it('shows the narrowest default (only participation days), widening is saved in the document under guardianVisibility, and the participant block is untouched', async () => {
    const { screens } = await openDesigner({ page: 'visibility' });
    expect(q('.guardian-visibility h3').textContent).toBe('보호자 열람 범위'); expect(q('.guardian-base').textContent).toContain('날짜별 참여 여부');
    expect(qa('.guardian-visibility input[type="checkbox"]').map((c) => c.checked)).toEqual([false, false, false, false]);
    expect(q('.vis-activityScores').checked).toBe(true); // the participant defaults are separate
    const c = q('.gvis-elementScores'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); await sleep(0);
    expect(screens.draft.guardianVisibility).toEqual({ activityScores: false, elementScores: true, processingSpeedMs: false, trend: false }); expect(screens.draft.resultVisibility).toBeUndefined();
    expect(q('.validation').textContent).toContain('참가자에게는 보이지 않는'); // warning only
  });
});
