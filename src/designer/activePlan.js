// The participant's ACTIVE individual selection ({ version, document }) as the app uses it right now: a plain in-memory holder (no storage access here).
// The session loads it after login (src/storage/planLoader.js). null = nothing selected = the whole candidate pool, exactly as before.
let active = null;
export const getActivePlan = () => active;
export const setActivePlan = (plan) => { active = plan?.document ? { version: plan.version ?? null, document: plan.document } : null; };
