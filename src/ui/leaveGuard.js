// Leaving the page (closing the tab or window, reload, address bar) while an activity or a day is running asks the browser's own confirm
// prompt. When nothing is running the page leaves silently. The browser decides the wording (a custom text is not allowed any more).
/** @returns {{ stop(): void }} */
export function installLeaveGuard({ win = globalThis.window, isBusy }) {
  if (!win?.addEventListener) return { stop() {} };
  const onBeforeUnload = (event) => {
    if (!isBusy()) return undefined;
    event.preventDefault();
    event.returnValue = ''; // some browsers need this to show the prompt
    return '';
  };
  win.addEventListener('beforeunload', onBeforeUnload);
  return { stop() { win.removeEventListener('beforeunload', onBeforeUnload); } };
}
