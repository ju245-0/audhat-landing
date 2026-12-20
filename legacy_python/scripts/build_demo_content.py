"""시연 모드 전용 문제 세트(demo_content/)를 만든다: 문제 파일(JSON)과 미리 만든 음성(mp3).

실행: python -m scripts.build_demo_content            (문제 파일 + 음성 모두)
      python -m scripts.build_demo_content --no-audio (문제 파일만)
이 문제들은 실제 운영용이 아니라 시연용이다. 기존 문제은행(data/question_bank.json, data/question_bank.d/, data/recall_answer/, data/voice_scripts.json)은
건드리지 않고, 일반 모드와 테스트 모드(0000)에서는 읽지 않는다(core/integration/question_sets.py).

음성: 받아 말하기 문장과 기억하고 답변하기 지문·질문은 기존과 같은 InJoon(config TTS_VOICES)으로, 목소리 반응하기 대본은 기존 VOICE_POOL 3개 음성으로
미리 만든다. 실패한 항목은 목록으로 출력하고, 다시 실행하면 이미 만든 파일은 건너뛴다.
"""
from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from core.integration import config as integration_config  # noqa: E402
from core.integration import question_sets  # noqa: E402

DEMO_ROOT = question_sets.DEMO_ROOT
M, N, V = "modifier", "head_noun", "head_verb"

# 받아 말하기: (난이도, [(단어, pos_role), ...]) - 단어는 띄어쓰기 단위, 마지막 단어가 head_verb
DICTATION = [
    (1, [("작은", M), ("새가", N), ("노래한다.", V)]),
    (1, [("하얀", M), ("고양이가", N), ("잔다.", V)]),
    (1, [("뜨거운", M), ("물이", N), ("끓는다.", V)]),
    (2, [("높은", M), ("나무가", N), ("바람에", N), ("흔들린다.", V)]),
    (2, [("귀여운", M), ("아기가", N), ("엄마를", N), ("부른다.", V)]),
    (2, [("동그란", M), ("공이", N), ("언덕을", N), ("굴러간다.", V)]),
    (3, [("친절한", M), ("아저씨가", N), ("무거운", M), ("짐을", N), ("옮긴다.", V)]),
    (3, [("배고픈", M), ("강아지가", N), ("밥그릇을", N), ("천천히", M), ("비운다.", V)]),
    (3, [("따뜻한", M), ("햇살이", N), ("넓은", M), ("마당을", N), ("비춘다.", V)]),
    (4, [("작은", M), ("소녀가", N), ("예쁜", M), ("꽃을", N), ("정원에", N), ("심었다.", V)]),
    (4, [("늦은", M), ("밤에", N), ("시원한", M), ("바람이", N), ("창문으로", N), ("들어온다.", V)]),
    (4, [("씩씩한", M), ("형이", N), ("무거운", M), ("상자를", N), ("번쩍", M), ("들었다.", V)]),
    (5, [("어린", M), ("동생이", N), ("따뜻한", M), ("방에서", N), ("동화책을", N), ("조용히", M), ("읽는다.", V)]),
    (5, [("부지런한", M), ("농부가", N), ("이른", M), ("아침에", N), ("밭에서", N), ("감자를", N), ("캔다.", V)]),
    (5, [("커다란", M), ("배가", N), ("푸른", M), ("바다", N), ("위를", N), ("천천히", M), ("지나간다.", V)]),
]

# 기억하고 답변하기: 지문, info_units, 질문 [(유형, 범주, 질문, [(정답, [인정 답...])], [혼동 단어])]
RECALL = [
    {
        "id": "DEMO_S01",
        "text": "하린은 일요일 오후에 도서관에 갔다. 도서관에서 초록색 표지의 동화책을 두 권 빌렸다. 돌아오는 길에 빵집에 들러 식빵을 하나 샀다. 집에 온 하린은 책을 침대 옆에 두었다.",
        "info_units": ["하린", "일요일", "오후", "도서관", "초록색", "표지", "동화책", {"forms": ["두권", "2권", "두", "2"]}, "빵집", "식빵",
                       {"forms": ["하나", "1개", "한", "1"]}, "침대"],
        "questions": [
            ("basic", "object", "하린이 빵집에서 산 것은 무엇인가요?", [("식빵", ["식빵"])], ["식당", "식초"]),
            ("attribute", "attribute", "하린이 빌린 동화책의 표지는 무슨 색인가요?", [("초록색", ["초록색", "초록", "녹색"])], ["연두색", "파란색"]),
            ("attribute", "number", "하린은 동화책을 몇 권 빌렸나요?", [("두 권", ["두 권", "두권", "2권", "두", "2"])], []),
            ("basic", "time", "하린이 도서관에 간 날은 무슨 요일인가요?", [("일요일", ["일요일"])], ["월요일"]),
        ],
    },
    {
        "id": "DEMO_S02",
        "text": "준호는 금요일 저녁에 친구와 공원에서 만났다. 준호와 도윤은 빨간색 연을 함께 날렸다. 바람이 세게 불어서 연이 나무에 걸렸다. 준호는 긴 막대기로 연을 겨우 꺼냈다.",
        "info_units": ["준호", "금요일", "저녁", "친구", "공원", "도윤", "빨간색", "연", "바람", "나무", {"forms": ["막대기", "긴막대기", "막대", "긴막대"]}],
        "questions": [
            ("basic", "object", "준호가 공원에서 친구와 함께 날린 것은 무엇인가요?", [("연", ["연"])], ["엽", "면"]),
            ("attribute", "attribute", "연은 무슨 색인가요?", [("빨간색", ["빨간색", "빨강", "빨강색", "빨간"])], ["분홍색"]),
            ("basic", "person", "준호의 친구 이름은 무엇인가요?", [("도윤", ["도윤", "도윤이"])], ["도운", "동윤"]),
            ("basic", "object", "준호는 무엇으로 연을 꺼냈나요?", [("막대기", ["막대기", "긴 막대기", "막대", "긴 막대"])], ["지팡이"]),
        ],
    },
    {
        "id": "DEMO_S03",
        "text": "수아는 화요일 아침에 엄마와 꽃집에 갔다. 꽃집에서 노란색 장미를 다섯 송이 샀다. 수아는 꽃을 하얀 꽃병에 꽂았다. 그 꽃병은 거실 창가에 놓여 있다.",
        "info_units": ["수아", "화요일", "아침", "엄마", "꽃집", "노란색", "장미", {"forms": ["다섯송이", "5송이", "다섯", "5"]}, "하얀", "꽃병", "거실", "창가"],
        "questions": [
            ("basic", "object", "수아가 꽃집에서 산 꽃은 무엇인가요?", [("장미", ["장미", "장미꽃"])], ["장비", "잔디"]),
            ("attribute", "attribute", "수아가 산 장미는 무슨 색인가요?", [("노란색", ["노란색", "노랑", "노랑색", "노란"])], ["누런색"]),
            ("attribute", "number", "수아는 장미를 몇 송이 샀나요?", [("다섯 송이", ["다섯 송이", "다섯송이", "5송이", "다섯", "5"])], []),
            ("basic", "place", "꽃병은 어디에 놓여 있나요?", [("창가", ["창가", "거실 창가", "거실"])], ["창고", "장가"]),
        ],
    },
]

VOICE_SCRIPTS = {
    "demo_001": [
        ("A", "다음 주 금요일이 민지 생일이라서 깜짝 파티를 준비해 보면 어떨까 해."),
        ("A", "학교 끝나고 다 같이 모이면 시간도 넉넉할 것 같아."),
        ("B", "좋은 생각이야, 민지가 좋아하는 딸기 케이크를 주문하면 정말 기뻐할 거야."),
        ("C", "그럼 나는 풍선이랑 생일 축하 현수막을 준비해 볼게."),
        ("C", "문구점에 가면 예쁜 장식도 많이 팔더라."),
        ("A", "장소는 우리 집 거실이 넓으니까 거기서 하면 될 것 같아."),
        ("B", "그날 민지가 눈치채지 못하게 내가 다른 핑계를 대고 데려올게."),
        ("B", "도서관에 같이 가자고 하면 의심하지 않을 거야."),
        ("B", "다섯 시쯤 출발하면 시간도 딱 맞을 거야."),
        ("C", "선물은 다 같이 돈을 모아서 예쁜 필통을 사 주면 어때?"),
        ("A", "좋아, 그럼 내일까지 각자 할 일을 정리해서 다시 이야기하자."),
        ("A", "비밀이 새지 않게 다들 조심해야 해."),
    ],
    "demo_002": [
        ("B", "이번 연휴에 가족끼리 캠핑을 가기로 했는데 준비할 게 많아서 걱정이야."),
        ("A", "텐트는 미리 한 번 펼쳐 보는 게 좋아, 현장에서 헤매면 시간이 오래 걸리거든."),
        ("A", "작년에 우리 가족도 그것 때문에 해가 질 때까지 고생했어."),
        ("C", "밤에는 생각보다 많이 추우니까 두꺼운 담요를 꼭 챙겨 가."),
        ("B", "고마워, 담요랑 손전등은 벌써 가방에 넣어 두었어."),
        ("B", "먹을 건 고기랑 채소를 조금 사 가려고 해."),
        ("A", "장작은 캠핑장에서 파는 경우가 많으니까 미리 확인해 봐."),
        ("C", "그리고 근처에 계곡이 있으면 물놀이할 옷도 챙기는 게 좋아."),
        ("C", "아이들은 물만 보면 들어가고 싶어 하거든."),
        ("C", "갈아입을 옷이 없으면 곤란해질 수도 있어."),
        ("B", "다들 알려 줘서 정말 고마워, 다녀와서 사진 보여 줄게."),
        ("A", "즐겁게 다녀오고 날씨도 좋기를 바랄게."),
    ],
    "demo_003": [
        ("C", "이번 학기에 요리 수업을 들어 볼까 고민 중인데 너희 생각은 어때?"),
        ("A", "나는 찬성이야, 혼자 밥을 해 먹을 일이 많으니까 분명 도움이 될 거야."),
        ("B", "나도 작년에 들어 봤는데 생각보다 재미있었어."),
        ("B", "매주 다른 요리를 배워서 지루할 틈이 없더라."),
        ("C", "수업은 일주일에 몇 번 하는지 알아?"),
        ("B", "화요일이랑 목요일 저녁에 한 번씩, 두 시간 정도 해."),
        ("A", "재료비는 따로 내야 하는 거야?"),
        ("A", "그게 부담되면 조금 고민될 것 같아."),
        ("B", "재료비는 수강료에 포함되어 있어서 따로 낼 필요는 없어."),
        ("C", "그럼 같이 신청하자, 혼자 듣는 것보다 훨씬 즐거울 것 같아."),
        ("C", "신청은 다음 주 월요일까지라고 했어."),
        ("A", "좋아, 오늘 저녁에 바로 신청서를 써 볼게."),
        ("B", "첫 수업은 김밥 만들기였으니까 앞치마를 챙겨 오면 돼."),
        ("B", "끝나고 만든 음식은 집에 가져갈 수도 있어."),
    ],
    "demo_004": [
        ("A", "이번 방학에 바닷가로 이틀 정도 여행을 가 보면 어떨까?"),
        ("A", "요즘 바다 근처 숙소 가격이 많이 내렸다고 하더라."),
        ("C", "좋아, 그런데 버스보다는 기차를 타는 게 덜 피곤할 것 같아."),
        ("B", "기차표는 빨리 매진되니까 오늘 저녁에 바로 예매하자."),
        ("B", "창가 자리로 맞춰서 세 자리를 나란히 잡아 볼게."),
        ("C", "숙소는 바다가 보이는 곳이면 좋겠는데 너무 비싸지 않았으면 해."),
        ("C", "아침에 창문을 열면 바다가 보이는 방이 꿈이었거든."),
        ("A", "내가 몇 군데 찾아봤는데 해변에서 걸어서 오 분 거리인 곳이 괜찮더라."),
        ("B", "저녁에는 시장에 가서 회를 먹어 보자."),
        ("A", "둘째 날 아침에는 일출을 보러 일찍 나가자."),
        ("A", "다섯 시 반쯤 일어나면 충분할 거야."),
        ("A", "알람은 내가 맞춰 둘게."),
        ("C", "그럼 짐은 최대한 가볍게 싸서 가자."),
        ("B", "좋아, 그럼 출발 전날 다시 한번 준비물을 확인하자."),
    ],
}


def transitions(lines) -> int:
    """F/J 판정 대상(화자가 바뀌는 발화) 수. 첫 발화는 전환이 아니다."""
    return sum(1 for previous, current in zip(lines, lines[1:]) if previous[0] != current[0])


def dump(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build_dictation() -> list[dict]:
    sentences = []
    for number, (level, words) in enumerate(DICTATION, start=1):
        sentences.append({
            "sentence_id": f"DEMO_S{number:03d}", "text": " ".join(w for w, _ in words), "word_count": len(words), "difficulty_level": level,
            "words": [{"word_id": f"w{i}", "surface_form": w, "pos_role": role, "phonetic_neighbors": [], "semantic_neighbors": []}
                      for i, (w, role) in enumerate(words, start=1)],
        })
    dump(question_sets.DEMO_DICTATION_BANK, sentences)
    return sentences


def build_recall() -> dict:
    stories, questions = [], []
    for story in RECALL:
        sentence_count = story["text"].count(".")
        stories.append({"story_id": story["id"], "text": story["text"], "info_units": story["info_units"], "audio_id": None, "duration_ms": None,
                        "word_count": len(story["text"].split()), "sentence_count": sentence_count, "difficulty_metadata": {}})
        for order, (qtype, category, text, units, confusables) in enumerate(story["questions"], start=1):
            questions.append({
                "question_id": f"{story['id']}Q{order}", "story_id": story["id"], "order_in_block": order, "question_type": qtype,
                "answer_category": category, "question_text": text,
                "units": [{"unit_id": f"u{i}", "canonical": canonical, "accepted": accepted, "pending_accepted": []}
                          for i, (canonical, accepted) in enumerate(units, start=1)],
                "confusables": confusables,
            })
    bank = {"stories": stories, "questions": questions}
    dump(question_sets.DEMO_RECALL_BANK, bank)
    return bank


def build_voice_scripts() -> dict:
    scripts = {sid: [[speaker, text] for speaker, text in lines] for sid, lines in VOICE_SCRIPTS.items()}
    dump(REPO_ROOT / question_sets.DEMO_VOICE_SCRIPTS, scripts)
    return scripts


# ------------------------------------------------------------------ 음성
def _synth(text: str, voice: str, path: Path, failures: list[str], label: str) -> bool:
    from speech.service import default_service

    if path.is_file() and path.stat().st_size > 0:
        return True
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, 4):
        try:
            default_service().synthesize_to_file(text, voice, str(path))
            if path.is_file() and path.stat().st_size > 0:
                return True
        except Exception as error:  # noqa: BLE001
            last = f"{type(error).__name__}: {error}"
    failures.append(f"{label}: {last if 'last' in locals() else 'empty file'}")
    return False


def build_speech(sentences: list[dict], bank: dict) -> tuple[int, list[str]]:
    """받아 말하기 문장과 기억하고 답변하기 지문·질문·"다음 질문입니다."를 InJoon으로 미리 만든다. 색인은 demo_content/speech_index.json."""
    failures: list[str] = []
    jobs = []  # (voice, text, relative file)
    dictation_voice = integration_config.TTS_VOICES["dictation_sentence"]
    recall_voice = integration_config.TTS_VOICES["recall_story"]
    for sentence in sentences:
        jobs.append((dictation_voice, sentence["text"], f"dictation/audio/{sentence['sentence_id']}.mp3"))
    for story in bank["stories"]:
        jobs.append((recall_voice, story["text"], f"recall_answer/audio/{story['story_id']}.mp3"))
    for question in bank["questions"]:
        jobs.append((recall_voice, question["question_text"], f"recall_answer/audio/{question['question_id']}.mp3"))
    jobs.append((recall_voice, "다음 질문입니다.", "recall_answer/audio/NEXT_QUESTION.mp3"))

    def run(job):
        voice, text, relative = job
        return job, _synth(text, voice, DEMO_ROOT / relative, failures, relative)

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(run, jobs))
    index = [{"voice": voice, "text": text, "file": relative} for (voice, text, relative), ok in results if ok]
    dump(question_sets.DEMO_SPEECH_INDEX, index)
    return len(index), failures


def build_voice_audio(scripts: dict) -> tuple[int, list[str]]:
    """목소리 반응하기 대본 음성(대본 x 줄 x 화자 음성 3개)과 안내·기준 화자 음성("이번엔 내 목소리를 맞추면 돼")을 미리 만들고 manifest를 쓴다."""
    from activities.voice_reaction.config import CUE_TEXT, GUIDE_TEXT, MIN_UTT_MS, VOICE_POOL
    from activities.voice_reaction.manifest import Manifest, save_manifest
    from activities.voice_reaction.schema import ManifestEntry, VoiceLineEntry
    from activities.voice_reaction.tts_prerender import _duration_ms, _trim_silence

    failures: list[str] = []
    audio_dir = REPO_ROOT / "demo_content" / "voice_reaction" / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    jobs = []  # (kind, script_id, index, voice, text, basename)
    for script_id, lines in scripts.items():
        for index, (_speaker, text) in enumerate(lines):
            for voice in VOICE_POOL:
                jobs.append(("utterance", script_id, index, voice, text, f"{script_id}_{index}_{voice}"))
    for kind, text in (("guide", GUIDE_TEXT), ("cue", CUE_TEXT)):
        for voice in VOICE_POOL:
            jobs.append((kind, None, None, voice, text, f"{kind}_{voice}"))

    def render(job):
        kind, script_id, index, voice, text, basename = job
        final = audio_dir / f"{basename}.mp3"
        if not (final.is_file() and final.stat().st_size > 0):
            raw = audio_dir / f"{basename}.raw.mp3"
            if not _synth(text, voice, raw, failures, basename):
                return job, None
            try:
                _trim_silence(raw, final)
            except Exception as error:  # noqa: BLE001
                failures.append(f"{basename}: trim failed {type(error).__name__}: {error}")
                return job, None
            finally:
                if raw.exists():
                    raw.unlink()
        return job, (str(final.relative_to(REPO_ROOT)).replace("\\", "/"), _duration_ms(final))

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(render, jobs))
    utterances, voice_lines = [], []
    for (kind, script_id, index, voice, _text, basename), rendered in results:
        if rendered is None:
            continue
        file, duration = rendered
        if kind == "utterance":
            if duration < MIN_UTT_MS:
                failures.append(f"{basename}: {duration}ms < {MIN_UTT_MS}ms (제외)")
                continue
            utterances.append(ManifestEntry(script_id=script_id, index=index, voice=voice, file=file, duration_ms=duration))
        else:
            voice_lines.append(VoiceLineEntry(kind=kind, voice=voice, file=file, duration_ms=duration))
    save_manifest(Manifest(utterances=utterances, voice_lines=voice_lines), question_sets.DEMO_VOICE_MANIFEST)
    return len(utterances) + len(voice_lines), failures


def main(argv: list[str]) -> int:
    audio = "--no-audio" not in argv
    sentences = build_dictation()
    bank = build_recall()
    scripts = build_voice_scripts()
    print(f"문제 파일: 받아 말하기 {len(sentences)}문장, 기억하고 답변하기 지문 {len(bank['stories'])}개 x 질문 {len(bank['questions']) // len(bank['stories'])}개, "
          f"목소리 반응하기 대본 {len(scripts)}개")
    for script_id, lines in VOICE_SCRIPTS.items():
        print(f"  {script_id}: {len(lines)}문장, 전환(F/J 판정 대상) {transitions(lines)}개")
    if not audio:
        return 0
    all_failures: list[str] = []
    count, failures = build_speech(sentences, bank)
    print(f"받아 말하기·기억하고 답변하기 음성: {count}개")
    all_failures += failures
    count, failures = build_voice_audio(scripts)
    print(f"목소리 반응하기 음성: {count}개")
    all_failures += failures
    if all_failures:
        print("실패한 항목:")
        for item in all_failures:
            print(" -", item)
        return 1
    print("실패 없음")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
