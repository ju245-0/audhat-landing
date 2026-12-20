// Modes: regular (default), test, demo, check. Which code opens which mode, which user id a mode stores, and its behavior flags.
import behaviors from '../config/modeBehaviors.json';
import todays from '../config/todaysActivities.json';
import todaysExtra from '../config/todaysActivitiesExtra.json';
import todaysStep7 from '../config/todaysActivitiesStep7.json';
import daily from '../config/dailyActivities.json';
import defaultDay from '../config/defaultDaySchedule.json';
import {
  CHECK_MODE_CODE, CHECK_USER_ID, DEMO_MODE_CODE, DEMO_USER_ID, TEST_MODE_CODE, TEST_USER_ID,
} from '../config/modeCodes.js';
import { MAX_USER_ID_LENGTH, RECORD_MODES } from '../storage/index.js';

export const MODES = RECORD_MODES; // ['regular', 'test', 'demo', 'check']
export const MODE_LABEL_KO = Object.freeze({ regular: '일반', test: '테스트', demo: '시연', check: '점검' });

/** 'test' | 'demo' | 'check' for a code typed in the hidden field, otherwise null (wrong code). Spaces around the code are ignored. */
export function modeForCode(code) {
  const c = typeof code === 'string' ? code.trim() : '';
  if (c === TEST_MODE_CODE) return 'test';
  if (c === DEMO_MODE_CODE) return 'demo';
  if (c === CHECK_MODE_CODE) return 'check';
  return null;
}

const FIXED_USER_IDS = Object.freeze({ test: TEST_USER_ID, demo: DEMO_USER_ID, check: CHECK_USER_ID });

/** Regular mode: the participant code (trimmed); other modes: their fixed id. Throws TypeError for an invalid participant code. */
export function userIdFor(mode, participantCode) {
  if (!MODES.includes(mode)) throw new TypeError(`unknown mode "${mode}"`);
  if (mode !== 'regular') return FIXED_USER_IDS[mode];
  const check = validateParticipantCode(participantCode);
  if (!check.ok) throw new TypeError(check.error);
  return participantCode.trim();
}

/** Same rules as the storage uses for userId (non-empty, not only spaces, at most 64 characters). */
export function validateParticipantCode(code) {
  if (typeof code !== 'string' || code.trim() === '') return { ok: false, error: '참가자 코드를 입력해 주세요.' };
  if (code.trim().length > MAX_USER_ID_LENGTH) return { ok: false, error: `참가자 코드는 ${MAX_USER_ID_LENGTH}자 이하로 입력해 주세요.` };
  return { ok: true, error: null };
}

/** Behavior flags of a mode (a frozen copy). */
export function behaviorsFor(mode) {
  const b = behaviors.modes[mode];
  if (!b) throw new TypeError(`unknown mode "${mode}"`);
  return Object.freeze({ ...b });
}

export const extraTrialsOnPreference = () => behaviors.extraTrialsOnPreference;
export const instructionKeyExampleFor = (mode) => behaviors.instructionKeyExample[mode] === true;
export const dailyActivityCount = () => daily.dailyActivityCount;
/** The built-in day schedule (rows like personalization.daySchedule), a fresh copy. Used only when there are no usable designer settings. */
export const builtinDaySchedule = () => defaultDay.daySchedule.map((r) => ({ ...r }));
export const personalizationStubActivities = () => [...new Set([...todays.stubActivities, ...todaysExtra.add, ...todaysStep7.add])];
