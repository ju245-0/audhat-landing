// @vitest-environment jsdom
// Counselor record detail for the text / speech activities (step 7): input mode, the transcript (TEXT only), other candidates, and the matching result.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { session } from '../counselor/data.test.js';

const until = async (fn, label) => { for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timed out waiting for ${label}`); };
const q = (s) => document.querySelector(s);
let app = null;
afterEach(() => { app?.dispose(); app = null; });

const question = { question_id: 'Q1', story_id: 'S1', order_in_block: 1, question_type: 'basic', answer_category: 'object', question_text: '식탁 위에 올려 둔 것은 무엇인가요?', units: [{ unit_id: 'u1', canonical: '사과', accepted: ['사과'], pending_accepted: [] }], confusables: ['사자'], input_error_candidates: [], difficulty_metadata: {} };
const story = { story_id: 'S1', text: '서진은 사과를 샀다.', info_units: [{ forms: ['사과'] }], difficulty_metadata: {} };

describe('record detail of the text / speech activities', () => {
  it('dictation: input mode, engine, transcript, other candidates, original sentence, word-level matching; recall: question, expected, matching', async () => {
    const storage = createMemoryStorage();
    await storage.saveRecord(session({ id: 'd1', activityId: 'dictation', data: {
      units: [], presented: [{ trialId: 'b1t1', role: 'sentence', index: 1, onsetPerfMs: 1000 }],
      raw: [
        { type: 'problem', trialId: 'b1t1', sentence: { sentence_id: 'S1', text: '노란 나비가 날아간다.', words: ['노란', '나비가', '날아간다'].map((w, i) => ({ word_id: `w${i + 1}`, surface_form: w, pos_role: 'head_noun' })) } },
        { type: 'answer', trialId: 'b1t1', inputMode: 'speech', recognizer: { engine: 'web-speech-api', onDevice: true, lang: 'ko-KR' }, text: '노란 날아간다', scoredText: '노란 날아간다', alternatives: [{ text: '노란 날아간다', confidence: 0.8 }, { text: '노란 날아 간다', confidence: 0.3 }], submitBy: 'enter', autoSubmitted: false, timingNote: 'speech timing is approximate', error: null },
      ],
    } }));
    await storage.saveRecord(session({ id: 'r1', activityId: 'recall_answer', recordedAt: '2026-11-18T11:00:00.000Z', data: {
      units: [], presented: [],
      raw: [
        { type: 'problem', trialId: 'b1s1q1', snapshot: { question, story } },
        { type: 'answer', trialId: 'b1s1q1', inputMode: 'keyboard', recognizer: { engine: 'keyboard', onDevice: null, lang: 'ko-KR' }, text: '사자', scoredText: '사자', alternatives: [], submitBy: 'enter', autoSubmitted: false, error: null },
      ],
    } }));
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    app = createApp({ root, services: {
      storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
      createProvider: (m) => createStimulusProvider({ loader: { loadManifest: async () => { throw new Error('none'); }, loadClip: async () => ({}) }, mode: m }),
      clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, now: () => new Date('2026-11-18T12:30:00.000Z'),
      speech: { availability: async () => ({ state: 'unavailable', usable: false, canInstall: false, message: '' }) },
    } });
    app.start();
    q('.counselor-toggle').click();
    await until(() => q('.participant-open[data-user="P001"]'), 'list');
    q('.participant-open[data-user="P001"]').click();
    await until(() => q('.session-row[data-id="d1"]'), 'overview');
    q('.session-row[data-id="d1"] .open-record').click();
    await until(() => q('.answer'), 'detail');
    const text = q('.answer').textContent;
    expect(text).toContain('음성(기기 안 인식)');
    expect(text).toContain('web-speech-api');
    expect(text).toContain('기기 안에서 처리');
    expect(text).toContain('끝낸 방법: 엔터');
    expect(text).toContain('전사(인식된/입력한 글): 노란 날아간다');
    expect(text).toContain('다른 후보: 노란 날아 간다 (0.30)');
    expect(text).toContain('원문: 노란 나비가 날아간다.');
    expect(text).toContain('빠짐 나비가');
    expect(text).toContain('대략값');
    q('.back').click();
    await until(() => q('.session-row[data-id="r1"]'));
    q('.session-row[data-id="r1"] .open-record').click();
    await until(() => q('.answer'));
    const t2 = q('.answer').textContent;
    expect(t2).toContain('키보드');
    expect(t2).toContain('전사(인식된/입력한 글): 사자');
    expect(t2).toContain('정답: 사과');
    expect(t2).toContain('판정: incorrect');
    expect(t2).not.toContain('기기 안에서 처리');
  });
});
