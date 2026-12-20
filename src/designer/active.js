// The ACTIVE designer settings the app is using right now: a plain in-memory holder (no storage access here).
// The app loads the active version from src/storage at start (and after the designer saves / activates one) and calls setActiveDesigner().
// null = nothing set anywhere: every scoring entry point then falls back to the config exactly as before.
let active = null;
export const getActiveDesigner = () => active;
export const setActiveDesigner = (settings) => { active = settings ?? null; };
