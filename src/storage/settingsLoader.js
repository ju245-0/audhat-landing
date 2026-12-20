// A subject's settings come from the server (GET /my/settings). On failure: the last copy cached on this device for the SAME user, else the
// built-in fallback (null = the app's own config). The subject never sees version numbers; records are stamped with what was actually loaded.
import { setActiveDesigner } from '../designer/active.js';

const cacheKey = (userCode) => `settings.${userCode}`;

export function createSettingsLoader({ api, kv, userCode, apply = setActiveDesigner }) {
  let used = null; // { ownerType, ownerId, version, source: 'server' | 'cache' | 'builtin' }
  async function load() {
    let source = 'builtin'; let document = null; let settingsUsed = null;
    try {
      const res = await api.get('/my/settings');
      if (res.ok && res.body?.document !== undefined) { document = res.body.document; settingsUsed = res.body.settingsUsed; source = 'server'; kv.set(cacheKey(userCode), { document, settingsUsed }); }
    } catch { /* offline: use the cache */ }
    if (source !== 'server') {
      const cached = kv.get(cacheKey(userCode));
      if (cached?.document !== undefined) { document = cached.document; settingsUsed = cached.settingsUsed; source = 'cache'; }
    }
    apply(source === 'builtin' ? null : document);
    used = source === 'builtin' ? { ownerType: 'CONFIG', ownerId: null, version: null, source } : { ownerType: settingsUsed?.ownerType ?? 'CONFIG', ownerId: settingsUsed?.ownerId ?? null, version: settingsUsed?.version ?? null, source };
    return used;
  }
  /** What goes onto a record: the settings actually used when it was made. */
  const stamp = () => (used ? { ownerType: used.ownerType, ownerId: used.ownerId, version: used.version, source: used.source } : null);
  return { load, stamp, current: () => used };
}
