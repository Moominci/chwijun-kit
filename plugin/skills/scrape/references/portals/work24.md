# 고용24 (work24) 검색 CLI

고용노동부 공공 일자리 포털 [고용24](https://www.work24.go.kr)(옛 워크넷)의 채용정보를 검색한다.
공공기관·공채·민간 공고를 지역과 검색어로 찾을 수 있다. 로그인·API 키 불필요, `node`만 있으면 된다.

## 이용 주의

- CLI가 만드는 주소는 공개 페이지(`/wk/` 아래)뿐이다. `robots.txt`는 `/`를 허용하고 `/cm/common/`, `/sa/`, `/ei/`, 통합검색 주소만 막는다. CLI는 막힌 주소를 쓰지 않는다.
- 이용약관의 자동 수집 조항은 확인하지 않았다. **개인 구직용으로 소량만** 쓰고, 대량 수집이나 상업적 이용은 하지 않는다.
- User-Agent는 `chwijun-kit/<버전> (+https://github.com/Moominci/chwijun-kit)`로 도구 이름과 저장소를 밝힌다.
- CLI는 고용24에 보내는 요청 사이를 1초 이상 띄운다. 운영체제 임시 폴더의 `chwijun-kit-<사용자 ID>/ratelimit-work24.json`(이 사용자만 쓸 수 있는 폴더)에 마지막 요청 시각을 남겨, CLI를 여러 번 따로 실행해도 이 간격을 지킨다. 동시에 시작한 두 실행이 같은 순간에 기록을 읽으면 둘 다 바로 보낼 수 있는 최선 노력 방식이다. 한 번 호출은 요청 1번이다(`search`는 한 쪽, 최대 10건).
- 429(요청이 너무 많음)는 다시 시도하지 않는다. stderr에 `{ "error", "code": "RATE_LIMITED", "retryAfter" }`를 쓰고 종료 코드 `3`으로 끝난다. 이때는 그 실행에서 고용24 요청을 모두 멈춘다. 5xx와 네트워크 오류는 2초쯤 기다린 뒤 한 번만 다시 시도한다.
- 리다이렉트 주소도 요청하기 전에 확인한다. 확인하는 것은 주소가 `https://www.work24.go.kr`로 시작하는지(scheme과 호스트)이고, 경로는 확인하지 않는다. 다른 호스트로 가는 리다이렉트는 요청하지 않고 실패한다.
- 대량 용도라면 고용24/워크넷 공식 OpenAPI(authKey 필요)를 쓴다.

## 명령

```bash
node "${CLAUDE_SKILL_DIR}/scripts/portals/work24.mjs" search [-q "<검색어>"] [-l <지역>] [flags]
node "${CLAUDE_SKILL_DIR}/scripts/portals/work24.mjs" detail <wantedAuthNo|url> [--format json|plain]
```

### search 플래그

| 플래그 | 설명 |
|---|---|
| `--query`, `-q <text>` | 검색어. 띄어쓰기는 AND, `\|`는 OR. 직종, 기술, 회사명 모두 가능 |
| `--location`, `-l <지역>` | 지역 이름 또는 5자리 코드. 기본은 전국. 아래 표 참고 |
| `--jobage <days>` | 최근 N일 안에 등록된 공고만(포털의 등록일 범위 조건으로 바꿔 보냄) |
| `--page <n>` | 1부터, 쪽당 10건 |
| `--limit`, `-n <n>` | 출력 건수 제한(CLI 쪽) |
| `--format json\|table\|plain` | 기본 `json` |

없는 플래그나 모르는 지역은 오류(stderr JSON, 종료 코드 1)로 끝난다.

## 사용 예

```bash
# /scrape 기본형: 서울, 최근 14일
node "${CLAUDE_SKILL_DIR}/scripts/portals/work24.mjs" search -q "데이터 분석" -l 서울 --jobage 14 --limit 20 --format json

# 부산의 "회계 | 경리" (OR 검색), 2쪽
node "${CLAUDE_SKILL_DIR}/scripts/portals/work24.mjs" search -q "회계|경리" -l 부산 --page 2 --format plain

# 공고 상세 (검색 결과의 url을 그대로 넘기는 것이 가장 안전)
node "${CLAUDE_SKILL_DIR}/scripts/portals/work24.mjs" detail KF00000000000000 --format plain
```

## 출력

`search` JSON: `{ "meta": { "count", "total", "page" }, "results": [ { "id", "title", "company", "location", "date", "url", "deadline", "deadlineText", "salary", "career", "education", "workSchedule", "source", "infoTypeCd", "infoTypeGroup" } ] }`

| 필드 | 뜻 |
|---|---|
| `id` | `wantedAuthNo`(공고 번호) |
| `date` | 등록일 `YYYY-MM-DD` |
| `deadline` | 마감일 ISO. 채용시까지/상시는 `null` |
| `deadlineText` | 마감 원문(예: `채용시까지`, `2026-11-06`) |
| `salary` | 급여 원문(예: `월급 250만원 ~ 300만원`) |
| `career`, `education` | 경력/학력 조건 원문(예: `경력무관`) |
| `source` | 정보제공처(고용24, 기관명 등) |

값이 없으면 `null`. `detail`은 여기에 `employmentType`, `workForm`, `description`(모집요강 전체), `fields`(모집 직종, 모집 인원 등)를 더한다.

## 주의할 점

- 공고 종류가 둘이다. 일반 공고(id가 `K...`, `infoTypeCd=VALIDATION`)와 공채/외부 공개 채용(id가 숫자, `infoTypeCd=OEW`). `detail`에는 검색 결과의 `url`을 넘긴다. id만 주면 모양으로 종류를 추측한다.
- 공채(OEW) 상세는 구성이 달라 `location`, `career`, `education`, `salary`가 `null`일 수 있다. 이때는 `description`과 `fields`에서 찾는다.
- `전남`과 `광주`는 포털이 묶은 `전남광주`(12000)로 처리된다.
- 마감 후 내려간 공고는 상세가 비어 `NOT_FOUND`로 끝날 수 있다.

## 지역 코드 (`--location`)

| 이름 | 코드 | 이름 | 코드 |
|---|---|---|---|
| 서울 | 11000 | 충북 | 43000 |
| 부산 | 26000 | 충남 | 44000 |
| 대구 | 27000 | 전남광주 | 12000 |
| 인천 | 28000 | 전북 | 52000 |
| 대전 | 30000 | 경북 | 47000 |
| 울산 | 31000 | 경남 | 48000 |
| 세종 | 36110 | 제주 | 50000 |
| 경기 | 41000 | 강원 | 51000 |

시·군·구 단위는 CLI가 지원하지 않는다. 필요하면 시·도로 검색한 뒤 `location`으로 거른다.

## 접속 경로 (사이트 구조가 바뀌었을 때 확인용)

2026-10-22 확인. 서버에서 그린 HTML, UTF-8, 로그인 없음.

- 검색: `GET https://www.work24.go.kr/wk/a/b/1200/retriveDtlEmpSrchList.do` — `srcKeyword`, `region`, `regDateStdt`/`regDateEndt`(`YYYYMMDD`), `pageIndex`, `resultCnt`(10), `sortField=DATE`, `sortOrderBy=DESC`. 전체 건수는 인라인 JS `totalRecordCount`, 공고는 `<tr id="listN">` 한 줄씩.
- 상세: `GET /wk/a/b/1500/empDetailAuthView.do?wantedAuthNo=<id>&infoTypeCd=<CD>&infoTypeGroup=<GRP>` — 일반 공고는 `VALIDATION`/`tb_workinfoworknet`, 공채는 `OEW`/`tb_workinfoopen`. 마감일은 `접수 마감일`(일반) 또는 `접수 기간`의 끝 날짜(공채).
