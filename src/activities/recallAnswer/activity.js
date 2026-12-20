// Recall answer (기억하고 답변하기, id recall_answer): listen to a story, then answer two questions about it (spoken on-device or typed).
// The flow is shared with 소음 속 듣기 (src/activities/qa/storyActivity.js); this file only adds the guide text and the id.
import { createStoryActivity, rescoreStoryUnits } from '../qa/storyActivity.js';

export const ACTIVITY_ID = 'recall_answer';
export const GUIDE_TEXT = '이야기를 듣고, 이어지는 질문에 답하세요. 질문이 끝난 뒤 입력창에 십 초 안에 답을 입력하세요. 답은 단어로만 입력하고, 답을 마치면 엔터를 눌러 답변을 제출하세요.';
export const GUIDE_KEYS = ['enter'];

export const createRecallAnswerActivity = (args) => createStoryActivity({ ...args, activityId: ACTIVITY_ID, guideText: GUIDE_TEXT });
export const rescoreUnits = (record) => rescoreStoryUnits(ACTIVITY_ID, record);
