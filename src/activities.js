// 활동 목록. id는 기존 파이썬 v2의 활동 ID와 같다(기록 호환·검증용).
// status: 'planned' = 아직 웹으로 옮기지 않음, 'ready' = 사용 가능,
//         'waiting_content' = 만들어졌지만 쓸 수 있는 음원이 아직 없음, 'later' = 아직 만들지 않음 (7단계에서 글자/음성 입력 활동 3개를 만들어 모두 ready가 되었다)
// 이 목록은 5단계(활동 구현)에서 하나씩 'ready'로 바뀐다.
export const ACTIVITIES = [
  { id: 'instruction_key', name: '지시키 누르기', input: '6키 패드', status: 'ready' },
  { id: 'cheongbaek_flags', name: '청기백기', input: '6키 패드', status: 'ready' },
  { id: 'shape_direction_switch', name: '모양 방향 바꾸기', input: '6키 패드', status: 'ready' },
  { id: 'voice_reaction', name: '목소리 반응하기', input: '6키 패드', status: 'ready' },
  { id: 'song_word', name: '노래 속 단어 찾기', input: '6키 패드', status: 'ready' },
  { id: 'recall_answer', name: '기억하고 답변하기', input: '음성 또는 키보드', status: 'ready' },
  { id: 'listening_in_noise', name: '소음 속 듣기', input: '음성 또는 키보드', status: 'ready' },
  { id: 'dictation', name: '받아 말하기', input: '음성 또는 키보드', status: 'ready' },
];

export const STATUS_LABEL = {
  ready: '사용 가능',
  planned: '준비 중',
  later: '나중에',
  waiting_content: '음원 대기',
};
