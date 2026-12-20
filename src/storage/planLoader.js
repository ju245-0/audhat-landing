// A participant's individual selection comes from the server (GET /my/plan). On failure: the last copy cached on this device for the SAME user, else nothing
// selected (the whole pool). The selection only narrows today's candidate list; it is never stored on records except the version number (data.allocation.planUsed).
import { setActivePlan } from '../designer/activePlan.js';

const cacheKey = (userCode) => `plan.${userCode}`;

export function createPlanLoader({ api, kv, userCode, apply = setActivePlan }) {
  async function load() {
    let plan = null; let fromServer = false;
    try {
      const res = await api.get('/my/plan');
      if (res.ok && res.body && 'document' in res.body) { plan = res.body; fromServer = true; kv.set(cacheKey(userCode), plan); }
    } catch { /* offline: use the cache */ }
    if (!fromServer) plan = kv.get(cacheKey(userCode)) ?? null;
    apply(plan);
    return plan?.document ? { version: plan.version ?? null, source: fromServer ? 'server' : 'cache' } : null;
  }
  return { load };
}
