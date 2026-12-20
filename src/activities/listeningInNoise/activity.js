// Listening in noise (소음 속 듣기, id listening_in_noise): the 기억하고 답변하기 flow with babble noise under the passage
// (src/activities/qa/storyActivity.js, noise mixed in memory by src/activities/qa/noiseMix.js; a new noise at every playback; the noise level,
// the seed and the noise sentences used are saved in raw).
import { createStoryActivity, rescoreStoryUnits } from '../qa/storyActivity.js';

export const ACTIVITY_ID = 'listening_in_noise';
export const GUIDE_TEXT = '웅성거리는 소리 속에서 들어야 할 목소리를 찾고, 그 사람의 이야기를 잘 들은 뒤 이어지는 질문에 답하세요. 질문이 끝난 뒤 입력창에 십 초 안에 답을 입력하세요. 답은 단어로만 입력하고, 답을 마치면 엔터를 눌러 답변을 제출하세요.';
export const GUIDE_KEYS = ['enter'];

export const createListeningInNoiseActivity = (args) => createStoryActivity({ ...args, activityId: ACTIVITY_ID, guideText: GUIDE_TEXT });
export const rescoreUnits = (record) => rescoreStoryUnits(ACTIVITY_ID, record);
