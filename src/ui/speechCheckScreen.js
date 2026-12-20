// "음성 인식 점검" (start screen link): is on-device Korean speech recognition usable in this browser? The participant / tester can install the
// language pack (a button: browsers need a click) and try it in a practice area that shows the recognized text. NOTHING is saved or sent;
// no audio is kept (the recognizer gives text only). When it is not usable, the activities use keyboard input.
import { h } from './dom.js';

export function createSpeechCheckScreen({ frame, speech, onBack }) {
  return {
    async show() {
      const state = { recognizer: null };
      const message = h('p', { class: 'sc-message', role: 'status' }, '확인하는 중이에요…');
      const progress = h('p', { class: 'sc-progress', role: 'status' }, '');
      const heard = h('p', { class: 'sc-heard', 'aria-live': 'polite' }, '');
      const practiceNote = h('p', { class: 'note' }, '아래 버튼을 누르고 말해 보세요. 인식된 글자만 화면에 보이고, 소리와 글자는 저장되지 않아요.');
      const install = h('button', { type: 'button', class: 'sc-install', hidden: true, onclick: async () => {
        install.disabled = true;
        try { await speech.install((st, text) => { progress.textContent = text ?? st; }); } finally { install.disabled = false; }
        await refresh(true);
      } }, '한국어 언어 팩 설치');
      const talk = h('button', { type: 'button', class: 'sc-talk', hidden: true, onclick: () => toggle() }, '말해 보기');
      const recheck = h('button', { type: 'button', class: 'sc-recheck link', onclick: () => refresh(true) }, '다시 확인');

      function stop() {
        const r = state.recognizer;
        state.recognizer = null;
        talk.textContent = '말해 보기';
        if (r) r.finish().then((result) => { heard.textContent = result.text === '' ? '(인식된 글자가 없어요)' : `인식된 글: ${result.text}`; }, () => {});
      }
      function toggle() {
        if (state.recognizer) { stop(); return; }
        const r = speech.createRecognizer('speech');
        state.recognizer = r;
        talk.textContent = '그만 말하기';
        heard.textContent = '듣고 있어요…';
        try {
          r.start({
            onInterim: (text) => { heard.textContent = text === '' ? '듣고 있어요…' : `인식 중: ${text}`; },
            onFinal: (text) => { heard.textContent = `인식된 글: ${text}`; },
            onError: (e) => { progress.textContent = `음성 인식 오류: ${e.code}${e.code === 'not-allowed' ? ' (마이크 사용을 허용해 주세요)' : ''}`; },
          });
        } catch (error) {
          state.recognizer = null;
          talk.textContent = '말해 보기';
          heard.textContent = '';
          progress.textContent = `시작할 수 없어요: ${error.message}`;
        }
      }
      async function refresh(again = false) {
        const a = await speech.availability({ refresh: again });
        message.textContent = a.message;
        install.hidden = !a.canInstall;
        talk.hidden = !a.usable;
        practiceNote.hidden = !a.usable;
        if (!a.usable && !a.canInstall) progress.textContent = '이 브라우저에서는 키보드로 입력하게 돼요.';
        else if (a.usable) progress.textContent = '';
      }

      frame(
        h('h2', {}, '음성 인식 점검'),
        h('p', { class: 'note' }, '받아 말하기, 기억하고 답변하기, 소음 속 듣기는 이 기기 안에서만 돌아가는 음성 인식을 쓸 수 있어요. 소리는 저장되거나 전송되지 않아요.'),
        message, install, progress, practiceNote, talk, heard, recheck,
        h('button', { type: 'button', class: 'back link', onclick: () => { state.recognizer?.abort(); state.recognizer = null; onBack(); } }, '처음으로'));
      await refresh(false);
    },
  };
}
