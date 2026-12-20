"""소음 속 듣기 새 지문(구어체, 말하는 사람이 듣는 사람에게 직접 말함) 시나리오 6개.
- 첫 문장은 항상 말하는 사람이 누구인지 밝힌다(첫 번째 정보). 나머지 정보 3개의 순서는 지문마다 바꾼다.
- 변경: "아, 잠시만요." 같은 자연스러운 단서(CUES) + 바뀐 값을 말하는 문장. 바뀌기 전 값은 질문의 pre_change_accepted에 저장한다.
- 정보 값은 기억하고 답변하기 지문(narrative.py)과 겹치지 않게 따로 골랐다(시간·물건·장소 등).
- 질문은 듣는 사람 입장("전화한 곳은 어디인가요?").
"""
from __future__ import annotations

from scripts.content.passage_lib import Scenario, Slot, V, car_v, exit_v, floor_v, line_v, time_v, word


def _words(*items):
    return [word(i) for i in items]


CUES = ["아, 잠시만요.", "아니다, 잠깐만요.", "아, 죄송해요. 제가 잘못 말씀드렸어요.", "아, 잠깐만요. 다시 확인해 볼게요."]
CUES_BY_SCENARIO = {"subway": ["아, 잠시만요.", "아, 정정합니다.", "죄송합니다. 정정해 드리겠습니다."]}  # 안내 방송에 어울리는 말투
NAMES = ["준호", "도윤", "유나", "서연", "민재", "하은", "지우", "현우", "수빈", "태오", "나은", "시우"]

# 구어체 시간: 낮·오전 위주(기억하고 답변하기는 오후 2~9시를 썼다)
AM_PAIRS = [(time_v(10, "오전"), time_v(12, "낮")), (time_v(11, "오전"), time_v(1, "오후")), (time_v(10, "오전"), time_v(1, "오후")), (time_v(12, "낮"), time_v(11, "오전"))]
AM_VALUES = [time_v(10, "오전"), time_v(11, "오전"), time_v(12, "낮"), time_v(1, "오후")]

PHONE = Scenario(
    key="phone", label="전화 통화", people=["A"], opening="",
    slots=[
        Slot("who", "전화한 사람은 누구인가요?", "여보세요, 저는 {A:예}. 지금 통화 괜찮으세요?", "", [], category="person"),
        Slot("topic", "전화한 이유는 무엇인가요?", "오늘은 {topic}에 대해 의논하고 싶어서 전화했어요.", "",
             _words("독서 모임", "등산 일정", "이사 준비", "가족 사진", "김장 계획")),
        Slot("time", "약속 시간은 몇 시인가요?", "약속 시간은 내일 {ap} {time:로} 하면 어떨까요?", "", AM_VALUES, AM_PAIRS,
             "그날은 일이 있어서 {ap_new} {new:로} 해야겠어요.", "", category="time"),
        Slot("place", "만나기로 한 장소는 어디인가요?", "만날 장소는 {place:이} 괜찮을 것 같아요.", "",
             _words("정류장", "광장", "시장", "놀이터", "미술관", "수영장"),
             [(word("정류장"), word("시장")), (word("광장"), word("미술관")), (word("시장"), word("놀이터")), (word("수영장"), word("광장")), (word("놀이터"), word("정류장"))],
             "거기는 사람이 많으니 {new:로} 바꿔야겠어요.", "", category="place"),
        Slot("item", "전화한 사람이 챙겨 오겠다고 한 것은 무엇인가요?", "{item:은} 제가 미리 챙겨 갈게요.", "",
             _words("보온병", "간식", "지도", "담요", "장갑", "손전등")),
    ],
)

MEETING = Scenario(
    key="meeting", label="회의 지시", people=["A"], opening="",
    slots=[
        Slot("team", "말하는 사람은 어느 팀인가요?", "안녕하세요, 저는 {team}팀 팀장이에요.", "",
             [V(t, (t, t + "팀")) for t in ("기획", "영업", "개발", "디자인", "홍보")], category="place"),
        Slot("task", "부탁받은 일은 무엇인가요?", "이번 주에 부탁드릴 일은 {task:예}.", "",
             _words("자료 조사", "일정표", "예산안", "명단 정리", "설문 정리")),
        Slot("deadline", "마감은 언제인가요?", "마감은 {deadline:예}.", "",
             [word(d, d[0]) for d in ("월요일", "화요일", "수요일", "목요일", "금요일")],
             [(word("월요일", "월"), word("목요일", "목")), (word("화요일", "화"), word("금요일", "금")), (word("수요일", "수"), word("월요일", "월")), (word("목요일", "목"), word("화요일", "화"))],
             "제가 달력을 잘못 봤네요. 마감은 {new:예}.", "", category="time"),
        Slot("where", "완성한 뒤 어디에 올리라고 했나요?", "다 되면 {where}에 올려 주세요.", "",
             _words("공유 폴더", "게시판", "메일함"),
             [(word("공유 폴더"), word("게시판")), (word("게시판"), word("메일함")), (word("메일함"), word("공유 폴더"))],
             "올리는 곳은 {new:로} 바꿔 주세요.", "", category="place"),
    ],
)

DELIVERY = Scenario(
    key="delivery", label="택배 기사 통화", people=[], opening="",
    slots=[
        Slot("company", "전화한 곳은 어디인가요?", "여보세요, {company}입니다.", "",
             [V(c + "택배", (c + "택배", c, "택배", c + " 택배")) for c in ("한빛", "새벽", "가온", "다온")], category="place"),
        Slot("item", "배송되는 물건은 무엇인가요?", "주문하신 {item:이} 곧 도착할 거예요.", "",
             _words("화분", "의자", "이불", "책꽂이", "냄비")),
        Slot("time", "물건은 몇 시쯤 도착하나요?", "오늘 {ap} {time}쯤 도착할 거예요.", "", AM_VALUES, AM_PAIRS,
             "물건이 많아서 {ap_new} {new}쯤 도착할 것 같아요.", "", category="time"),
        Slot("place", "집에 아무도 없으면 어디에 맡기나요?", "집에 아무도 안 계시면 {place}에 맡겨 둘게요.", "",
             _words("현관 앞", "택배함", "관리소", "주차장"),
             [(word("현관 앞", "현관"), word("택배함")), (word("택배함"), word("관리소")), (word("관리소"), word("주차장")), (word("주차장"), word("현관 앞", "현관"))],
             "아무래도 {new}에 맡겨 두는 게 좋겠어요.", "", category="place"),
    ],
)

HOSPITAL = Scenario(
    key="hospital", label="병원 예약", people=[], opening="",
    slots=[
        Slot("hosp", "전화한 곳은 어디인가요?", "안녕하세요, {hosp} 접수처입니다.", "",
             [V(h + "병원", (h + "병원", h, "병원")) for h in ("새봄", "늘봄", "한솔", "다솜")], category="place"),
        Slot("dept", "예약한 진료과는 어디인가요?", "예약하신 진료는 {dept:예}.", "",
             _words("소아과", "신경과", "가정의학과", "이비인후과")),
        Slot("time", "진료는 몇 시인가요?", "진료 시간은 금요일 {ap} {time:예}.", "", AM_VALUES, AM_PAIRS,
             "의사 선생님 사정으로 {ap_new} {new:로} 바뀌었어요.", "", category="time"),
        Slot("floor", "접수 창구는 몇 층에 있나요?", "접수 창구는 {floor}에 있어요.", "",
             [floor_v(n) for n in (2, 3, 4, 5, 6, 8)],
             [(floor_v(3), floor_v(5)), (floor_v(2), floor_v(6)), (floor_v(4), floor_v(8)), (floor_v(5), floor_v(2)), (floor_v(6), floor_v(4))],
             "공사 때문에 {new:로} 옮겼어요.", "", category="number"),
    ],
)

CLASS = Scenario(
    key="class", label="수업 공지", people=["T"], opening="",
    slots=[
        Slot("subject", "말하는 사람은 무슨 과목 선생님인가요?", "여러분, 저는 {subject} 담당 {T} 선생님이에요.", "",
             [V(s, (s, s + " 선생님")) for s in ("수학", "과학", "영어", "국어", "음악")], category="object"),
        Slot("bring", "다음 시간에 가져오라고 한 것은 무엇인가요?", "다음 시간에는 {bring:을} 가져오세요.", "",
             _words("도화지", "풀", "가위", "물감", "붓")),
        Slot("date", "발표는 며칠인가요?", "발표는 이번 달 {date:예}.", "",
             [word(f"{n}일", f"{n}", f"{n}일에") for n in (9, 12, 15, 19, 23, 26)],
             [(word("12일", "12"), word("19일", "19")), (word("9일", "9"), word("23일", "23")), (word("15일", "15"), word("26일", "26")), (word("23일", "23"), word("12일", "12"))],
             "다른 반과 겹쳐서 {new:로} 바뀌었어요.", "", category="time"),
        Slot("room", "발표는 어디에서 하나요?", "발표는 {room}에서 해요.", "",
             _words("대강당", "시청각실", "운동장", "급식실", "상담실"),
             [(word("대강당"), word("시청각실")), (word("시청각실"), word("운동장")), (word("급식실"), word("대강당")), (word("운동장"), word("상담실"))],
             "{new}에서 하는 걸로 바뀌었어요.", "", category="place"),
    ],
)

SUBWAY = Scenario(
    key="subway", label="지하철 환승 안내", people=[], opening="",
    slots=[
        Slot("cur", "지금 타고 있는 열차는 몇 호선인가요?", "지금 타고 계신 {cur} 열차 안내 방송입니다.", "",
             [V(f"{n}호선", (f"{n}호선", f"{n}")) for n in (2, 3, 4, 5, 6, 8)], category="number"),
        Slot("to", "갈아타야 하는 노선은 몇 호선인가요?", "{to:로} 갈아타실 분은 안내에 따라 주세요.", "",
             [V(f"{n}호선", (f"{n}호선", f"{n}")) for n in (2, 3, 4, 5, 6, 9)], category="number"),
        Slot("car", "내려야 하는 칸은 몇 번인가요?", "갈아타기 편한 {car}칸에서 내리세요.", "",
             [car_v(a, b) for a in (2, 3, 4, 5, 6, 8) for b in (2, 3, 4)],
             [(car_v(3, 2), car_v(6, 4)), (car_v(2, 3), car_v(5, 4)), (car_v(4, 2), car_v(8, 3)), (car_v(5, 3), car_v(2, 4)), (car_v(8, 2), car_v(4, 3))],
             "칸 번호가 바뀌었습니다. {new}칸에서 내리세요.", "", category="number"),
        Slot("exit", "이용해야 하는 출구는 몇 번인가요?", "나가실 때는 {exit} 출구를 이용해 주세요.", "",
             [exit_v(n) for n in (2, 3, 4, 5, 6, 8)],
             [(exit_v(5), exit_v(8)), (exit_v(2), exit_v(6)), (exit_v(3), exit_v(8)), (exit_v(6), exit_v(2)), (exit_v(4), exit_v(5))],
             "공사 때문에 {new} 출구로 바뀌었습니다.", "", category="number"),
    ],
)

SCENARIOS = [PHONE, MEETING, DELIVERY, HOSPITAL, CLASS, SUBWAY]
