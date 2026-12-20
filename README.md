<div align="center">

# AUDHAT

**Auditory Attention Profiling through Everyday Auditory Tasks for ADHD-PI**

일상형 청각 과제로 ADHD-PI의 청각 주의력 수행을 기록하고, 전문가가 정한 점수 체계로 점수화하여 상담에 활용하는 웹 프로그램

[데모 주소]([https://audhat-demo.audhat-app.workers.dev/]) · [작동 원리](#작동-원리) · [실행 방법](#실행-방법-개발용)

데모 id : audhat-client1demo
데모 pw : kaistaudhatclient1#demo

</div>

---

## English summary

AUDHAT is a web application in which clients with ADHD-PI (predominantly inattentive presentation) perform everyday auditory tasks, and their response records are scored by weights set by an expert, so that the results can be used in counseling. It does **not** claim to diagnose or treat ADHD; it records changes in an individual's performance and shows trends over time.

This is a prototype. No user study or expert consultation has been conducted yet.

## 소개

AUDHAT은 ADHD-PI(부주의형)를 대상으로 청각 과제를 수행하게 한 뒤, 수행 결과를 점수화하여 상담에 활용할 수 있도록 하는 프로그램입니다.

- ADHD의 진단이나 치료를 주장하지 않습니다.
- 개인의 수행 변화를 기록하고 추이를 보여주기 위한 도구입니다.
- 청각 과제 중심으로 시각 자극을 최소화했고, 지시 사항은 텍스트로도 함께 제공합니다.

> **상태: 프로토타입.** 사용자 연구와 전문가 자문을 아직 거치지 않았습니다. 태그 조건, 가중치, 활동–요소 연결은 설계자가 정하는 값이며 비교 기준(규준)이 없어 해석에 한계가 있습니다.

## 목차

- [주요 기능](#주요-기능)
- [작동 원리](#작동-원리)
- [역할](#역할)
- [기술 스택](#기술-스택)
- [실행 방법 (개발용)](#실행-방법-개발용)
- [테스트](#테스트)
- [알려진 한계](#알려진-한계)
- [만든 사람](#만든-사람)
- [라이선스](#라이선스)

## 주요 기능

- **8가지 청각 활동:** 소음 속 듣기, 기억하고 답변하기, 노래 속 단어 찾기, 목소리 반응하기, 지시키 누르기, 모양 방향 바꾸기, 청기백기, 받아 말하기
- **5가지 청각 요소:** 지속적 주의력, 선택적 주의력, 전환 주의력, 작업 기억력, 청각 기반 억제력
- **개별화:** 내담자마다 활동 구성(빈도, 난이도 등)을 다르게 지정
- **점수화와 추이:** 활동별, 요소별, 날짜별 점수와 점수 추이 제공
- **참여 유지 설계:** 블록 단위 운영, 보상 메시지, 점수는 모든 활동을 마친 뒤에만 확인

## 작동 원리

```
반응 기록 원자료 → 태그 붙이기 → 계산값 만들기 → 활동 점수 / 요소 점수 / 날짜별 집계 → 추이 확인
```

| 단계 | 내용 |
|---|---|
| 1. 원자료 | 누른 키, 횟수, 시각을 기록합니다. |
| 2. 태그 | 원자료에 `COR`(맞음), `SHT`(적게 누름), `INS`(많이 누름), `WRG`(틀린 반응), `CRJ`(억제 지시에서 누르지 않음), `COM`(억제 지시에서 누름) 등을 붙입니다. |
| 3. 계산값 | 태그를 세어 정확도(`acc`), 억제 정확도(`crj_acc`), 평균 반응시간(`rt_mean_ms`) 등을 만듭니다. |
| 4. 점수 | 태그별 가중치로 활동 점수를 계산하고, 하루 단위로 요소 점수를 집계합니다. |

활동 점수는 다음과 같이 계산합니다.

```
점수 = 100 × (최대 − 총 감점) ÷ 최대
최대 = 유효 시행 수 × 맞음 가중치
감점 = 맞음 가중치 − 태그 가중치
```

태그 조건과 가중치는 설계자 화면에서 지정합니다. 저장소에 들어 있는 값은 예시 설정값이며 확정된 값이 아닙니다.

## 역할

| 역할 | 설명 |
|---|---|
| 내담자 | 과제를 수행하고 활동 후 참여도 평가와 코멘트를 남깁니다. |
| 전문가 | 점수 가중치와 프로그램 구성을 설계하고, 수행 결과를 상담에 활용합니다. |
| 보호자 | 내담자의 수행 결과를 확인합니다. |

## 기술 스택

| 구분 | 사용 기술 | 설명 |
|---|---|---|
| 프런트엔드 | Vite, JavaScript | 브라우저에서 동작하는 웹앱입니다. 설치가 필요 없습니다. |
| 서버 | Node.js, Fastify | 로그인, 수행 기록 저장, 점수 조회를 처리하는 API 서버입니다. |
| 데이터베이스 | SQLite (`node:sqlite`) | Node.js에 내장된 SQLite 모듈을 사용합니다. 별도 DB 서버가 필요 없습니다. |
| 음성 입력 | Web Speech API (`SpeechRecognition`) | 받아 말하기 등 음성으로 답하는 활동에 사용합니다. 브라우저에 따라 동작이 다릅니다. |
| 점수 설정 | JSON 설정 파일 | 태그 조건, 가중치, 활동–요소 연결, 용어 등을 `src/config`의 JSON 파일로 관리합니다. |
| 시연 배포 | Cloudflare Tunnel (`cloudflared`) | 로컬에서 돌리는 서버를 임시 주소로 공개해 시연에 사용했습니다. |

### 폴더 구조

```
src/
  activities/   8가지 활동(화면, 판정, 태그 붙이기)
  scoring_v3/   활동 점수 계산
  results/      날짜별 집계와 결과 화면용 계산
  designer/     설계자(전문가) 화면
  config/       태그, 가중치, 문구 등 설정 JSON
  speech/       음성 인식(Web Speech API)
  flow/         활동 진행 흐름
server/         서버(Fastify)와 개발용 DB
tools/seedDev/  개발용 데이터 시드와 계정 추가 도구
tests/          자동 테스트
docs/           개발 문서 (docs/run-locally.md 등)
```

> 위 폴더 설명은 개발 중 확인한 내용을 정리한 것입니다. 폴더가 바뀌면 이 부분도 고쳐 주세요. Node.js와 각 라이브러리의 버전, 테스트 도구는 `package.json`을 기준으로 적을 수 있습니다.

## 실행 방법 (개발용)

> 아래는 개발 환경 기준입니다. 자세한 내용과 시연용 계정 정보는 [`docs/run-locally.md`](docs/run-locally.md)를 확인하세요. 계정과 비밀번호는 이 저장소에 적지 않습니다.

```bash
npm install
npm run build
npm run server:seed-dev        # 개발용 DB 시드. --reset을 붙이면 DB를 초기화합니다.
PORT=3100 npm run server:start-dev
```

- 빌드를 바꾼 뒤에는 서버를 다시 시작해야 합니다.
- 프록시나 터널 뒤에서 돌릴 때는 `TRUST_PROXY=1`을 설정합니다.
- `--reset`을 하면 개발 DB가 새로 만들어져 개별 설정이 처음 값으로 돌아갑니다.

## 테스트

```bash
npm test
```
