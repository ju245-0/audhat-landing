// The counselor area as the app mounts it: a thin adapter over the self-contained module (src/counselor/consult/screens.js).
import { createCounselorModule, settingsLabel } from './consult/screens.js';

export { settingsLabel };
export function createServerCounselorScreens({ frame, data, now, print, back = null, hasBack = () => true }) {
  return createCounselorModule({ frame, data, now, print, back, hasBack });
}
