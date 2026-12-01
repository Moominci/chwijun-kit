---
name: work24-search
version: 1.0.0
description: >
  Use this skill whenever the user wants to search Korean public job postings on
  고용24 (Work24, www.work24.go.kr, the successor of 워크넷 WorkNet), the
  government employment portal, or look up one posting in detail. Covers
  public-sector, 공채 and private openings across South Korea by region and
  keyword. Trigger phrases: 고용24, 워크넷, 공공 채용정보, 일자리, 채용정보,
  채용공고, 구인, 구직, 일자리 찾기, 서울 일자리, 데이터 분석 채용, 사무직 채용,
  Work24 job search, WorkNet jobs, Korean government job board, jobs in Korea,
  job openings in Seoul, look up this Work24 posting.
context: fork
enabled: true  # set to false to keep this portal installed but have /scrape skip it
allowed-tools: Bash(bun run .agents/skills/work24-search/cli/src/cli.ts *)
---

# 고용24 (Work24) 채용정보 검색

고용노동부의 공공 일자리 포털 고용24(옛 워크넷)의 채용정보를 검색합니다.
로그인, API 키, 런타임 의존성이 모두 필요 없고 `bun`만 있으면 됩니다.
공고는 한국어로 되어 있습니다.

## 접근 규칙

- 공개 페이지(`/wk/` 아래)만 읽습니다. `robots.txt`는 `/`를 허용하고 `/cm/common/`, `/sa/`, `/ei/`, 통합검색 주소만 막습니다. 이 스킬은 막힌 주소를 쓰지 않습니다.
- 서비스 이용약관의 자동 수집 조항은 직접 확인하지 않았습니다. 개인 구직용으로 소량만 쓰고, 대량 수집이나 상업적 이용은 하지 마세요.
- User-Agent는 `chwijun-kit/<버전> (+https://github.com/Moominci/chwijun-kit)`로 도구 이름과 저장소를 밝힙니다(버전은 플러그인의 `plugin.json`에서 읽습니다).

## 언제 쓰나요

- 지역과 검색어로 한국 채용공고를 찾을 때 (예: 서울의 "데이터 분석", 경기의 "사무")
- 최근 N일 안에 올라온 공고만 볼 때
- 공고 하나의 직무 내용, 급여, 경력/학력 조건, 마감일을 자세히 볼 때

## 명령어

```bash
bun run .agents/skills/work24-search/cli/src/cli.ts search [-q "<검색어>"] [-l <지역>] [flags]
bun run .agents/skills/work24-search/cli/src/cli.ts detail <wantedAuthNo|url> [--format json|plain]
```

### search 옵션

| 옵션 | 설명 |
|---|---|
| `--query`, `-q` | 검색어. 띄어쓰기는 AND, `\|`는 OR. 직종, 기술, 회사명 모두 가능 |
| `--location`, `-l` | 지역 이름(서울, 경기, 부산 ...) 또는 5자리 코드. 기본은 전국. 코드는 `url-reference.md` 참고 |
| `--jobage <days>` | 최근 N일 안에 등록된 공고만 (등록일 기준). 기본은 전체 |
| `--page <n>` | 1부터 시작. 쪽당 10건 |
| `--limit`, `-n <n>` | 출력 건수 제한 (화면에 보이는 결과만 자름) |
| `--format` | `json`(기본), `table`, `plain` |

없는 옵션이나 알 수 없는 지역은 오류로 처리합니다(stderr에 JSON, 종료 코드 1).
고용24가 429를 돌려주면 다시 시도하지 않고 코드 `RATE_LIMITED`, 종료 코드 `3`으로 끝납니다. 이때는 그 실행에서 고용24 요청을 멈추세요.
5xx와 네트워크 오류는 2초쯤 기다린 뒤 한 번만 다시 시도합니다. 요청 사이는 최소 1초를 두며, 운영체제 임시 폴더의
`chwijun-kit-<uid>/ratelimit-work24.json`에 마지막 요청 시각을 남겨 따로 실행한 CLI끼리도 간격을 지킵니다(최선 노력 방식).

### 예시

```bash
# 서울의 데이터 분석 공고 5건을 표로
bun run .agents/skills/work24-search/cli/src/cli.ts search -q "데이터 분석" -l 서울 --limit 5 --format table
# 경기도 사무직, 최근 7일
bun run .agents/skills/work24-search/cli/src/cli.ts search -q 사무 -l 경기 --jobage 7
# 부산의 "회계 | 경리" (OR 검색), 2쪽
bun run .agents/skills/work24-search/cli/src/cli.ts search -q "회계|경리" -l 부산 --page 2 --format plain
# 전국에서 최신 공고
bun run .agents/skills/work24-search/cli/src/cli.ts search --limit 10 --format table
# 공고 상세 (검색 결과의 id 또는 url)
bun run .agents/skills/work24-search/cli/src/cli.ts detail KF00000000000000 --format plain
```

## 출력

`search --format json`:

```json
{ "meta": { "count": 5, "total": 406, "page": 1 },
  "results": [ { "id", "title", "company", "location", "date", "url",
                 "deadline", "deadlineText", "salary", "career", "education",
                 "workSchedule", "source", "infoTypeCd", "infoTypeGroup" } ] }
```

| 필드 | 뜻 |
|---|---|
| `id` | `wantedAuthNo` (공고 번호) |
| `date` | 등록일 `YYYY-MM-DD` |
| `deadline` | 마감일 ISO. 채용시까지/상시 공고는 `null` |
| `deadlineText` | 마감 원문 (예: `채용시까지`, `2026-11-06`) |
| `salary` | 급여 원문 (예: `월급 250만원 ~ 300만원`, `시급 10,320원 ~ 13,200원`) |
| `career`, `education` | 경력/학력 조건 원문 (예: `경력무관`, `학력무관`) |
| `source` | 정보제공처 (고용24, 기관명 등) |

값이 없으면 키를 빼지 않고 `null`로 둡니다. `detail`은 여기에 `employmentType`, `workForm`, `description`(직무 내용 등 모집요강 전체), `fields`(모집 직종, 모집 인원 같은 표 항목)를 더합니다.

## 참고 사항

- 공고 종류가 둘입니다. 일반 공고(id가 `K...`로 시작, `infoTypeCd=VALIDATION`)와 공채/외부 공개 채용(id가 숫자, `infoTypeCd=OEW`)입니다. `detail`에는 검색 결과의 `url`을 그대로 넘기는 것이 가장 안전합니다. id만 주면 모양으로 종류를 추측합니다.
- 공채(OEW) 상세 페이지는 구성이 달라서 `location`, `career`, `education`, `salary`가 `null`일 수 있습니다. 이 값은 `description`과 `fields`에서 찾으세요.
- `--jobage`는 포털의 등록일 범위(`regDateStdt`~`regDateEndt`)로 바꿉니다.
- `전남`과 `광주`는 포털이 하나로 묶은 `전남광주`(12000)로 처리됩니다.
- 응답 인코딩은 UTF-8입니다.
- 마감 후 내려간 공고의 상세 페이지는 비어 있을 수 있고, 이때 `NOT_FOUND`로 종료합니다.
