# TOEIC RC 연습실

주간 RC 문제를 풀고 두 사용자의 진도와 점수를 각각 저장하는 개인 PC용 홈페이지입니다.

## 실행

Node.js 22.9 이상에서 이 폴더의 `Start-TOEIC.cmd`를 더블클릭하거나 `npm start`를 실행하세요. 브라우저에서 http://127.0.0.1:4317/ 을 엽니다. 외부 패키지 설치는 필요하지 않습니다.

## 문제팩과 Notion 연결

새 PC에서 Notion을 사용하려면 `.env.example`을 `.env`로 복사해 아래 값을 입력하고 서버를 시작하세요. 설정을 바꾼 뒤에는 서버를 다시 시작하세요.

| 환경 변수 | 용도 |
| --- | --- |
| `NOTION_TOKEN`, `NOTION_WEEKLY_DATA_SOURCE_ID` | 선택한 주의 ‘배포 완료’ 문제팩을 조회하는 토큰과 데이터 소스 ID |
| `NOTION_NOTEBOOK_TOKEN` | 단어장·오답노트·풀이 기록용 토큰. 생략하면 주간 문제팩 토큰을 사용합니다. |
| `NOTION_STUDY_DATA_SOURCE_ID` | 사용자별 답안과 점수를 저장하는 풀이 기록 데이터 소스 ID |
| `NOTION_FIRST_WORDS_DATABASE_ID`, `NOTION_FIRST_MISTAKES_DATABASE_ID` | 첫 번째 사용자의 단어장과 오답노트 데이터베이스 ID |
| `NOTION_SECOND_WORDS_DATABASE_ID`, `NOTION_SECOND_MISTAKES_DATABASE_ID` | 두 번째 사용자의 단어장과 오답노트 데이터베이스 ID |

Notion 없이 사용하려면 주간 문제팩 토큰을 비워 두고 **문제팩 관리**에서 주간 JSON을 등록하거나 `inbox/`에 넣으세요.

## 기존 PC의 기록 옮기기

서버를 종료한 뒤 `.env`, `.local/`, `packs/`를 새 PC로 별도 복사하면 기존 연결 설정, 사용자 이름과 PIN 정보, 로컬 답안 및 문제팩 버전을 이어 쓸 수 있습니다. 아직 가져올 JSON이 있으면 `inbox/`도 함께 옮기세요. 이 파일들은 Git에서 제외되며 데이터 폴더는 첫 실행 시 자동으로 생성됩니다.
