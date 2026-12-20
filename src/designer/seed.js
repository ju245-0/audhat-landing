// First-run seeding of the designer settings from the preset (src/config/designerPreset.json). Talks to the designer store only through the object passed in.
//   - no designer version exists AND the preset holds values  -> the preset becomes version 1 (every number is an example)
//   - a version exists, or the preset is empty                -> nothing happens (the app behaves exactly as before)
import { parseSettingsJson } from './io.js';
import { presetHasContent } from './preset.js';

/** The preset parsed like an import: { settings, errors } (settings null when it is not usable). */
export function loadPreset(raw) {
  const r = parseSettingsJson(JSON.stringify(raw));
  return { settings: r.settings, errors: r.errors };
}

export async function seedDesignerFromPreset(store, rawPreset) {
  const { settings, errors } = loadPreset(rawPreset);
  if (!settings) return { seeded: false, reason: 'preset_invalid', errors };
  if (!presetHasContent(settings)) return { seeded: false, reason: 'preset_empty' };
  if ((await store.listDesignerSettings()).length > 0) return { seeded: false, reason: 'already_has_versions' };
  const saved = await store.saveDesignerSettings({ ...settings, note: settings.note || '예시값 (확정 전)' });
  return { seeded: true, saved };
}
