// Which screen a logged-in person starts in. PURE. The account TYPE (from GET /me) decides; the server checks the acting mode on every request.
//   admin = the admin screens | client = the activities | caregiver = the read-only guardian screen (src/guardian)
//   expert = one account with three modes, shown as tabs: 상담 모드 · 설계 모드 · 계정 발급
export const AREAS = Object.freeze({ activities: '활동 하기', designer: '설계 모드', admin: '관리자', counselor: '상담 모드', issuer: '계정 발급', caregiver: '보호자' });
/** Expert tabs, in the order they are shown. The landing order (when there is no earlier choice in this page) is the same. */
export const EXPERT_TABS = Object.freeze(['counselor', 'designer', 'issuer']);
const AREA_OF_TYPE = Object.freeze({ client: 'activities', admin: 'admin', caregiver: 'caregiver' });

/** The tab an expert lands on: the tab used last in this page (kept in memory only) when the account holds it, else 상담 모드 → 설계 모드 → 계정 발급. */
export function landingTab(modes = [], last = null) {
  if (last && modes.includes(last) && EXPERT_TABS.includes(last)) return last;
  return EXPERT_TABS.find((m) => modes.includes(m)) ?? null;
}

/** { kind: 'none' } | { kind: 'area', area } | { kind: 'tabs', tabs } */
export function routeFor(user) {
  if (user?.type === 'expert') {
    const tabs = EXPERT_TABS.filter((m) => (user.modes ?? []).includes(m));
    return tabs.length ? { kind: 'tabs', tabs } : { kind: 'none' };
  }
  const area = AREA_OF_TYPE[user?.type];
  return area ? { kind: 'area', area } : { kind: 'none' };
}
