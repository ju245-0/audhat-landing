// What the 「입력 버튼 :」 line of the activity start screen shows for one activity (PURE; the table is src/config/inputButtons.json).
// Key activities: the key ids, drawn by the same keyImage() the activity's guide screen uses (src/ui/keyImages.js). Text / speech activities:
// 「음성」 (the normal way), or 「키보드 자판」 only when the regular input method is 'keyboard'. A speech activity that falls back to the
// keyboard during a session still shows what it normally uses.
import table from '../config/inputButtons.json';
import inputConfig from '../config/inputMethod.json';

/** @returns {{ keys: string[], text: string }} keys = key ids to draw (in order), or text = a plain word; both empty for an unknown activity */
export function inputButtonsOf(activityId, { method = inputConfig.method } = {}) {
  const row = table.activities[activityId];
  if (!row) return { keys: [], text: '' };
  if (row.kind === 'speech') return { keys: [], text: method === 'keyboard' ? table.keyboardText : table.speechText };
  if (row.kind === 'keyboard') return { keys: [], text: table.keyboardText };
  return { keys: [...row.keys], text: '' };
}
