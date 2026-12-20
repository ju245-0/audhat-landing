"""기억하고 답변하기 새 지문(서술체, 3인칭) 시나리오 6개. 문장 템플릿과 값 목록은 모두 여기 있고, 출력은 정적 파일이다.
짧은 문장 = 한 문장 6~8어절, 긴 문장 = 10~12어절(passage_build가 검사한다). 이름은 NAMES에서, 두 사람이 나오면 이름으로 부른다.
"""
from __future__ import annotations

from scripts.content.passage_lib import (Scenario, Slot, V, car_v, exit_v, floor_v, line_v, page_v, time_v, word)

NAMES = ["준호", "도윤", "유나", "서연", "민재", "하은", "지우", "현우", "수빈", "태오", "나은", "시우"]
DAYS = ["월요일", "화요일", "수요일", "목요일", "금요일"]


def _day_pairs(days):
    return [(word(a, a[0]), word(b, b[0])) for a, b in days]


def _words(*items):
    return [word(i) for i in items]


# 시간은 (바뀌기 전, 바뀐 뒤). 소리가 분명히 다른 조합만(1과 7, 비슷한 소리 제외). 택배·약속은 오후, 병원은 오전/오후를 따로 표기.
PM_TIME_PAIRS = [(time_v(2, "오후"), time_v(5, "오후")), (time_v(3, "오후"), time_v(6, "오후")), (time_v(4, "오후"), time_v(9, "오후")),
                 (time_v(5, "오후"), time_v(9, "오후")), (time_v(3, "오후"), time_v(8, "오후")), (time_v(2, "오후"), time_v(6, "오후"))]
PM_TIME_VALUES = [time_v(h, "오후") for h in (2, 3, 4, 5, 6, 8, 9)]
PLACE_PAIRS = [(word("도서관"), word("카페")), (word("카페"), word("공원")), (word("서점"), word("식당")), (word("식당"), word("도서관")),
               (word("공원"), word("영화관")), (word("영화관"), word("서점")), (word("학교"), word("카페"))]
PLACE_VALUES = _words("도서관", "카페", "서점", "공원", "식당", "영화관", "학교")
DAY_PAIRS = _day_pairs([("월요일", "목요일"), ("화요일", "금요일"), ("수요일", "월요일"), ("목요일", "화요일"), ("금요일", "수요일"), ("월요일", "금요일")])
DAY_VALUES = [word(d, d[0]) for d in DAYS]


def _no_same_digit(ctx) -> bool:
    return True


PHONE = Scenario(
    key="phone", label="전화 통화", people=["A", "B"],
    opening="{A:은} 퇴근하고 집에 돌아와 잠시 쉬고 있었다.",
    slots=[
        Slot("topic", "{A:이} {B}에게 전화해서 이야기한 것은 무엇인가요?",
             "{A:이} {B}에게 전화를 걸어 {topic}에 대해 이야기했다.",
             "{A:이} 퇴근길에 {B}에게 전화를 걸어 다가오는 {topic}에 대해 한참 동안 이야기했다.",
             _words("생일 선물", "여행 계획", "동아리 행사", "수학 숙제", "이삿짐 정리", "봉사 활동"), category="object"),
        Slot("time", "{A:와} {B:이} 만나기로 한 시간은 몇 시인가요?",
             "둘은 시간을 맞춰 내일 오후 {time}에 만나기로 약속했다.",
             "둘은 서로 바쁜 일정을 조율한 끝에 내일 오후 {time}에 만나기로 겨우 약속했다.",
             PM_TIME_VALUES, PM_TIME_PAIRS,
             "그런데 {B:이} 사정이 생겨 시간을 {new:로} 바꾸자고 했다.",
             "그런데 잠시 뒤 {B:이} 급한 일이 생겨 약속 시간을 {new:로} 바꾸자고 했다.", category="time"),
        Slot("place", "{A:와} {B:이} 만나기로 한 장소는 어디인가요?",
             "두 사람은 만날 장소를 {place:로} 정하고 전화를 끊었다.",
             "두 사람은 한참 의논한 끝에 만날 장소를 {place:로} 정하고 서둘러 전화를 끊었다.",
             PLACE_VALUES, PLACE_PAIRS,
             "그런데 {A:이} 다시 생각해 장소를 {new:로} 옮기자고 했다.",
             "그런데 잠시 뒤 {A:이} 거리가 너무 멀다며 약속 장소를 {new:로} 옮기자고 했다.", category="place"),
        Slot("item", "{B:이} 챙겨 오기로 한 것은 무엇인가요?",
             "{B:은} 만날 때 필요한 {item:을} 챙겨 오기로 했다.",
             "{B:은} 약속한 날 꼭 필요한 {item:을} 잊지 말고 가방에 넣어 오기로 했다.",
             _words("우산", "노트북", "카메라", "돗자리", "사진첩", "충전기"), category="object"),
    ],
)

MEETING = Scenario(
    key="meeting", label="회의 지시", people=["A", "B", "C"],
    opening="{A:은} 아침 회의를 시작하며 팀원들을 둘러보았다.",
    slots=[
        Slot("task", "{A:이} {B}에게 준비하라고 지시한 것은 무엇인가요?",
             "회의에서 {A:이} {B}에게 {task:을} 준비하라고 지시했다.",
             "오전 회의가 끝나기 전에 {A:이} {B}에게 이번 분기 {task:을} 서둘러 준비하라고 지시했다.",
             _words("보고서", "발표문", "견적서", "회의록", "계획서", "설문지"), category="object"),
        Slot("deadline", "{B:은} 언제까지 끝내야 하나요?",
             "{B:은} 그것을 {deadline}까지 끝내야 한다는 말을 들었다.",
             "{B:은} 그 일을 다른 업무보다 먼저 {deadline}까지 반드시 끝내야 한다는 말을 들었다.",
             DAY_VALUES, DAY_PAIRS,
             "그런데 {A:이} 기한을 {new:로} 바꾼다고 알렸다.",
             "그런데 회의가 끝날 무렵 {A:이} 마감 기한을 {new:로} 바꾼다고 다시 알렸다.", category="time"),
        Slot("recipient", "{A:이} 완성된 파일을 보내라고 한 사람은 누구인가요?",
             "{A:은} 완성된 파일을 {C}에게 보내라고 덧붙였다.",
             "{A:은} 일이 모두 끝나면 완성된 파일을 지체하지 말고 곧바로 {C}에게 보내라고 덧붙였다.",
             [], [], "그런데 {A:이} 받을 사람을 {new:로} 바꾸라고 말했다.",
             "그런데 잠시 뒤 {A:이} 파일을 받을 사람을 {new:로} 바꾸라고 다시 말했다.", category="person"),
        Slot("method", "파일은 어떤 방법으로 보내야 하나요?",
             "{A:은} 파일은 {method:로} 보내야 한다고 말했다.",
             "{A:은} 보안 때문에 이번에는 파일을 꼭 {method:로} 보내야 한다고 힘주어 말했다.",
             _words("이메일", "출력본", "메신저"), category="object"),
    ],
)

DELIVERY = Scenario(
    key="delivery", label="택배 기사 통화", people=["A"],
    opening="{A:은} 집에서 청소를 하다가 걸려 온 전화를 받았다.",
    slots=[
        Slot("company", "{A}에게 전화를 건 택배 회사는 어디인가요?",
             "{company} 기사가 {A}에게 전화를 걸어 배송 소식을 전했다.",
             "{company} 기사가 점심시간이 지날 무렵 {A}에게 전화를 걸어 배송 소식을 조심스럽게 전했다.",
             [V(c + "택배", (c + "택배", c, "택배", c + " 택배")) for c in ("한빛", "하늘", "푸른", "바른")], category="place"),
        Slot("item", "{A:이} 주문한 물건은 무엇인가요?",
             "주문한 {item:이} 오늘 안에 도착한다고 했다.",
             "{A:이} 지난주에 주문한 {item:이} 오늘 안에 집 앞에 도착할 예정이라고 했다.",
             _words("운동화", "청소기", "가방", "선풍기", "모니터"), category="object"),
        Slot("time", "물건은 몇 시쯤 도착하나요?",
             "기사는 도로 사정을 살피고 오후 {time}쯤 도착한다고 알렸다.",
             "기사는 도로 사정과 남은 배송 물량을 따져 보고 오후 {time}쯤 도착한다고 알렸다.",
             PM_TIME_VALUES, [p for p in PM_TIME_PAIRS],
             "그런데 기사가 다시 전화해서 {new}쯤으로 늦어진다고 했다.",
             "그런데 잠시 뒤 기사가 다시 전화해서 배송할 물건이 많아 {new}쯤으로 늦어진다고 했다.", category="time"),
        Slot("place", "집에 사람이 없으면 물건을 어디에 맡기나요?",
             "집에 사람이 없으면 {place}에 맡기겠다고 했다.",
             "기사는 집에 아무도 없으면 물건을 잃어버리지 않게 {place}에 맡겨 두겠다고 했다.",
             _words("경비실", "무인함", "옆집", "편의점"),
             [(word("경비실"), word("무인함")), (word("옆집"), word("편의점")), (word("무인함"), word("옆집")), (word("편의점"), word("경비실"))],
             "잠시 후 기사는 맡길 곳을 {new:로} 바꾸겠다고 했다.",
             "그런데 잠시 후 기사는 사정이 생겼다며 맡길 곳을 {new:로} 바꾸겠다고 했다.", category="place"),
    ],
)

HOSPITAL_SYMPTOM = [("정형외과", "어깨가 아파서"), ("안과", "눈이 따갑고 아파서"), ("치과", "이가 아파서"), ("내과", "배가 자주 아파서"), ("피부과", "피부가 가려워서")]
HOSPITAL_TIME_PAIRS = [(time_v(9, "오전"), time_v(11, "오전")), (time_v(10, "오전"), time_v(3, "오후")), (time_v(11, "오전"), time_v(4, "오후")), (time_v(9, "오전"), time_v(3, "오후"))]
HOSPITAL_TIME_VALUES = [time_v(9, "오전"), time_v(10, "오전"), time_v(11, "오전"), time_v(3, "오후"), time_v(4, "오후")]
FLOOR_PAIRS = [(floor_v(3), floor_v(5)), (floor_v(2), floor_v(6)), (floor_v(4), floor_v(8)), (floor_v(5), floor_v(2)), (floor_v(6), floor_v(3))]
FLOOR_VALUES = [floor_v(n) for n in (2, 3, 4, 5, 6, 8)]

HOSPITAL = Scenario(
    key="hospital", label="병원 예약", people=["A"],
    opening="{A:은} 달력을 보며 이번 주 일정을 정리하고 있었다.",
    slots=[
        Slot("dept", "{A:이} 진료를 예약한 곳은 어느 과인가요?",
             "{A:은} {symptom} {dept}에 진료를 예약했다.",
             "{A:은} 며칠째 {symptom} 집 근처에 있는 {dept}에 진료를 예약했다.",
             [V(d, (d,)) for d, _ in HOSPITAL_SYMPTOM], category="place"),
        Slot("time", "{A}의 진료 예약 시간은 몇 시인가요?",
             "예약 시간은 {ampm} {time}라고 안내를 받았다.",
             "접수 직원은 {A}에게 예약 시간이 {ampm} {time}라고 전화로 친절하게 안내했다.",
             HOSPITAL_TIME_VALUES, HOSPITAL_TIME_PAIRS,
             "그런데 병원 사정으로 시간이 {ampm_new} {new}로 바뀌었다.",
             "그런데 담당 의사의 급한 일정 때문에 예약 시간이 {ampm_new} {new}로 바뀌었다고 했다.", category="time"),
        Slot("floor", "접수 창구는 몇 층에 있나요?",
             "접수 창구는 건물 {floor}에 있다고 알려 주었다.",
             "접수 창구는 정문에서 엘리베이터를 타고 올라가면 나오는 {floor}에 있다고 알려 주었다.",
             FLOOR_VALUES, FLOOR_PAIRS,
             "그런데 공사로 접수 창구가 {new:로} 옮겨졌다고 했다.",
             "그런데 건물 공사 때문에 접수 창구의 위치가 {new:로} 갑자기 옮겨졌다고 했다.", category="number"),
        Slot("bring", "{A:이} 진료 때 가져와야 하는 것은 무엇인가요?",
             "{A:은} 진료 때 {bring:을} 가져오라는 안내도 들었다.",
             "{A:은} 진료를 받으러 올 때 꼭 {bring:을} 챙겨 가져오라는 안내도 함께 들었다.",
             _words("신분증", "처방전", "수첩"), category="object"),
    ],
)

ROOM_PAIRS = [(word("과학실"), word("체육관")), (word("음악실"), word("도서실")), (word("미술실"), word("과학실")), (word("체육관"), word("음악실"))]
ROOM_VALUES = _words("과학실", "체육관", "음악실", "도서실", "미술실")

CLASS = Scenario(
    key="class", label="수업 공지", people=["T"],
    opening="{T} 선생님은 수업이 끝나기 전에 학생들에게 공지를 시작했다.",
    slots=[
        Slot("bring", "{T} 선생님이 다음 시간에 가져오라고 한 것은 무엇인가요?",
             "{T} 선생님은 다음 시간에 {bring:을} 가져오라고 말했다.",
             "{T} 선생님은 수업을 마치기 전에 학생들에게 다음 시간에 쓸 {bring:을} 가져오라고 말했다.",
             _words("색연필", "계산기", "사전", "줄자", "분필통"), category="object"),
        Slot("day", "수행 평가는 무슨 요일인가요?",
             "또 평가는 {day}에 보겠다고 알려 주었다.",
             "또 이번 단원의 수행 평가는 다음 주 {day}에 보겠다고 미리 알려 주었다.",
             DAY_VALUES, DAY_PAIRS,
             "그런데 {T} 선생님은 평가 요일을 {new:로} 바꾼다고 했다.",
             "그런데 수업이 끝나기 직전에 {T} 선생님은 평가 날짜를 {new:로} 바꾼다고 말했다.", category="time"),
        Slot("room", "평가는 어디에서 치르나요?",
             "평가는 늘 하던 교실이 아니라 {room}에서 치른다고 설명했다.",
             "평가는 늘 하던 교실이 아니라 시설이 잘 갖춰진 {room}에서 학생들이 치른다고 설명했다.",
             ROOM_VALUES, ROOM_PAIRS,
             "그런데 사정이 생겨 장소를 {new:로} 바꾼다고 덧붙였다.",
             "그런데 다른 반과 일정이 겹쳐서 평가 장소를 {new:로} 바꾼다고 덧붙였다.", category="place"),
        Slot("page", "숙제는 교재 몇 쪽인가요?",
             "숙제는 교재 {page}을 풀어 오라고 했다.",
             "숙제는 이번 단원 끝에 있는 교재 {page}을 모두 풀어 오라고 했다.",
             [page_v(n) for n in (24, 36, 48, 52, 63, 85)], category="number"),
    ],
)

STATIONS = [("시청역", ), ("대학로역", ), ("박물관역", ), ("공항역", ), ("강변역", )]
LINE_VALUES = [line_v(n) for n in (2, 3, 4, 5, 6, 9)]
CAR_PAIRS = [(car_v(3, 2), car_v(6, 4)), (car_v(2, 3), car_v(5, 4)), (car_v(4, 2), car_v(8, 3)), (car_v(5, 3), car_v(2, 4)), (car_v(6, 2), car_v(3, 4)), (car_v(8, 2), car_v(4, 3))]
CAR_VALUES = [car_v(a, b) for a in (2, 3, 4, 5, 6, 8) for b in (2, 3, 4)]
EXIT_PAIRS = [(exit_v(5), exit_v(8)), (exit_v(2), exit_v(6)), (exit_v(3), exit_v(8)), (exit_v(6), exit_v(2)), (exit_v(4), exit_v(5)), (exit_v(8), exit_v(3))]
EXIT_VALUES = [exit_v(n) for n in (2, 3, 4, 5, 6, 8)]

SUBWAY = Scenario(
    key="subway", label="지하철 환승 안내", people=["A"],
    opening="{A:은} 붐비는 지하철 안에서 손잡이를 잡고 서 있었다.",
    slots=[
        Slot("station", "{A:이} 가려는 역은 어디인가요?",
             "{A:이} 약속 때문에 {station:로} 가려고 지하철을 탔다.",
             "{A:이} 친구와 한 약속에 늦지 않으려고 {station:로} 가는 지하철을 서둘러 탔다.",
             [V(s[0], (s[0], s[0][:-1])) for s in STATIONS], category="place"),
        Slot("line", "{A:이} 갈아타야 하는 노선은 몇 호선인가요?",
             "{A:은} 갈아탈 노선이 {line}이라는 방송도 들었다.",
             "열차가 다음 역에 가까워지자 {A:은} 갈아탈 노선이 {line}이라는 안내 방송도 들었다.",
             LINE_VALUES, category="number"),
        Slot("car", "내려야 하는 칸은 몇 번인가요?",
             "방송은 갈아타기 편한 {car}칸에서 내리라고 안내했다.",
             "방송은 계단과 가까워서 갈아타기가 훨씬 편한 {car}칸에서 천천히 내리라고 안내했다.",
             CAR_VALUES, CAR_PAIRS,
             "그런데 곧이어 방송은 {new}칸에서 내리라고 정정했다.",
             "그런데 곧이어 같은 방송이 잘못된 안내였다며 다시 한번 {new}칸에서 내리라고 정정했다.", category="number"),
        Slot("exit", "이용해야 하는 출구는 몇 번인가요?",
             "개찰구를 나가면 {exit} 출구를 이용하라는 말도 들었다.",
             "열차에서 내려 개찰구를 나가면 가장 가까운 {exit} 출구를 이용하라는 말도 들었다.",
             EXIT_VALUES, EXIT_PAIRS,
             "다만 공사 때문에 {new} 출구로 바뀐다고 했다.",
             "다만 출구 한 곳이 공사 중이라서 {new} 출구를 이용해야 한다고 덧붙였다.", category="number"),
    ],
)

SCENARIOS = [PHONE, MEETING, DELIVERY, HOSPITAL, CLASS, SUBWAY]
