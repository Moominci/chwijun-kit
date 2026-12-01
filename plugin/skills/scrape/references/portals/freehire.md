# freehire (freehire) 검색 CLI

[freehire.me](https://freehire.me)는 여러 나라의 채용 시스템(ATS) 약 50곳에서 IT 공고를 모아 한 형식으로 보여 주는 오픈소스 채용 모음 사이트다.
공개 JSON API를 쓰며 로그인·API 키 불필요, `node`만 있으면 된다. 외국계·해외·원격 개발 직무를 찾을 때 쓴다.

## 범위와 주의

- **IT 중심.** 비개발 공고도 일부 있지만 기술·직무·경력 필터가 개발 직무에 맞춰져 있다. 비개발 직무에는 기대하지 않는다.
- **개인 운영 서비스(SLA 없음).** 응답이 없으면 CLI가 0이 아닌 종료 코드와 분명한 오류를 낸다. 그때는 이 포털만 건너뛴다.
- 읽기는 공개 API다. 지원·저장 같은 사용자 기능(키 필요)은 쓰지 않는다. 그래도 요청은 적게 한다.
- `FREEHIRE_API_URL` 환경 변수로 자체 호스팅 서버를 가리킬 수 있다(기본 `https://freehire.me`).

## 명령

```bash
node "${CLAUDE_SKILL_DIR}/scripts/portals/freehire.mjs" search [-q "<키워드>"] [facet flags]
node "${CLAUDE_SKILL_DIR}/scripts/portals/freehire.mjs" detail <slug|url> [--format json|plain]
```

> 이 플러그인에서는 검색할 때 항상 `--no-description`을 붙인다. 본문은 `detail`로 받아 무결성 검사를 거친 뒤 읽는다.

### search 플래그

| 플래그 | 설명 |
|---|---|
| `--query`, `-q <text>` | 키워드(직함, 기술, 역할). 선택. 아래 연산자 참고 |
| `--jobage <days>` | 최근 N일 안에 게시된 공고 |
| `--page <n>` | 1부터 |
| `--limit`, `-n <n>` | 페이지당 결과 수(API 값). 기본 25, **최대 50**(넘으면 `BAD_ARG`). 본문이 길어서 작게 둔다 |
| `--format json\|table\|plain` | 기본 `json`. 본문(`description`)은 `json`에만 들어 있다 |
| `--no-description` | 본문 없이 가볍게 훑기. 고른 공고만 나중에 `detail`로 본문을 읽는다 |
| `--description-format markdown\|text\|html` | 본문 형식. 기본 `markdown` |

위치·직무 필터(값은 freehire의 정해진 어휘, 쉼표 = OR):

| 플래그 | 설명 |
|---|---|
| `--country <codes>` | ISO 두 글자. **한국은 `--country KR`** |
| `--city <names>` | 도시 이름. 예: `--city Seoul` |
| `--region <codes>` | 큰 지역: `global`, `eu`, `uk`, `north_america`, `latam`, `apac`, `mena`, `africa`, `cis`. 나라 코드(`us` 등)는 여기에 넣지 않는다. `none`은 지역을 판별하지 못한 공고 |
| `--seniority <levels>` | `junior`, `middle`, `senior`, `staff`, `principal`, `lead` … |
| `--category <cats>` | `backend`, `frontend`, `fullstack`, `devops`, `ml_ai`, `qa` … |
| `--skill <names>` | 표준 기술 이름. 예: `--skill python,pytorch` |
| `--company <slug>` | 회사 slug(결과의 `company_slug`) |
| `--remote remote\|hybrid\|onsite` | 근무 형태. 그냥 `--remote`는 `remote` |
| `--facet <key=value>` | 그 밖의 필터(반복 가능). 예: `--facet salary_min=50000000` |

`--region`, `--country`, `--city`는 하나의 OR 묶음이다. 실제 쓸 수 있는 값은 `https://freehire.me/api/v1/jobs/facets?q=<직무>`에서 확인하고, 값을 지어내지 않는다.

**검색어 연산자**
- 대문자 `OR`로 대안을 묶는다: `-q "data scientist OR machine learning engineer"`(최대 5개). 띄어쓰기만 하면 AND처럼 좁아진다.
- 대안 앞에 `title:`을 붙이면 제목에서만 찾는다: `-q "title:ml engineer OR title:data scientist"`.

## 사용 예

```bash
# /scrape 기본형: 한국, 최근 14일
node "${CLAUDE_SKILL_DIR}/scripts/portals/freehire.mjs" search -q "backend OR data engineer" --country KR --jobage 14 --limit 15 --no-description --format json

# 본문 없이 가볍게 훑기
node "${CLAUDE_SKILL_DIR}/scripts/portals/freehire.mjs" search -q "machine learning" --country KR --no-description --format table

# 원격 ML 직무
node "${CLAUDE_SKILL_DIR}/scripts/portals/freehire.mjs" search --category ml_ai --remote remote --jobage 14 --format table

# slug로 공고 하나 보기
node "${CLAUDE_SKILL_DIR}/scripts/portals/freehire.mjs" detail golang-zensar-2bxu6dxm --format plain
```

## 출력

`search` JSON은 `{ "meta": { "count", "page", "total" }, "results": [...] }`. 각 결과에 `id`(freehire slug), `title`, `company`, `location`, `date`(`YYYY-MM-DD`, 없으면 `null`), `url`, `description`이 있다. 이 플러그인이 붙이는 `--no-description`이면 `description`은 `null`이다.

- **`url`은 회사 채용 시스템의 실제 공고 주소**다. 저장과 보고에는 이 `url`을 쓴다.
- **검색 결과에는 본문이 없다(`--no-description`).** 목록의 제목·회사·지역·날짜로 먼저 거르고, 관련 있는 공고만 `detail`로 받아 무결성 검사를 거친 뒤 읽는다. 검색한 공고마다 `detail`을 부르지 않는다. `detail`은 slug(`id`)나 `https://freehire.me/jobs/<slug>`만 받고, 다른 주소(회사 지원 링크 포함)는 `BAD_ID`로 거절한다.
- `detail`의 `salary`는 기간 단위를 함께 적는다(`/year`, `/month`). 단위를 맞춰 비교한다.
- `--region`에 모르는 값이 들어가면 stderr에 `REGION_VALUE_UNKNOWN` 경고를 내지만 종료 코드는 0이다.
- 오류는 stderr에 `{ "error": "...", "code": "..." }`, 종료 코드 1.
- 단, freehire가 429(요청이 너무 많음)를 돌려주면 다시 시도하지 않고 코드 `RATE_LIMITED`, 종료 코드 `3`으로 끝난다. stderr JSON의 `retryAfter`에 서버가 보낸 `Retry-After` 값(없으면 `null`)이 들어간다. 이때는 그 실행에서 freehire 요청을 모두 멈춘다.

## 부분 데이터

위치 정보는 공고마다 판별되지 않을 수 있다. `--country KR`로 거르면 나라를 판별하지 못한 한국 공고가 빠질 수 있다. 결과가 적으면 `--city Seoul`을 함께 OR로 넣거나 위치 필터를 빼고 `location`을 직접 본다. 빈 `countries`/`cities`는 "모름"이지 "해당 없음"이 아니다. 반대로 `--country KR`로 걸러도 다른 나라 공고가 섞여 나올 수 있으니 `location`을 꼭 확인한다.

## 접속 경로 (API가 바뀌었을 때 확인용)

- 검색: `GET /api/v1/agent/jobs/search`(본문 포함), `--no-description`은 `GET /api/v1/jobs/search`. 파라미터 `q`, `limit`, `offset`, `posted_within_days`, `regions`, `countries`, `cities`, `seniority`, `category`, `skills`, `company_slug`, `work_mode`. `offset + limit ≤ 10000`.
- 상세: `GET /api/v1/jobs/{slug}` — 마감된 공고도 `closed_at`과 함께 돌려준다. 없으면 404(`NOT_FOUND`).
- 필터 값 목록: `GET /api/v1/jobs/facets`.
- User-Agent는 `chwijun-kit/<버전> (+https://github.com/Moominci/chwijun-kit)`이다.
- 응답 형식: `{ "data": ..., "meta": { total, limit, offset } }`. 네트워크 오류는 재시도 없이 바로 실패한다(5xx만 한 번 다시 시도한다).
- 요청 간격: CLI는 freehire에 보내는 요청 사이를 1초 이상 띄운다. 운영체제 임시 폴더의 `chwijun-kit-<사용자 ID>/ratelimit-freehire.json`(이 사용자만 쓸 수 있는 폴더)에 마지막 요청 시각을 남겨, CLI를 여러 번 따로 실행해도 이 간격을 지킨다. 동시에 시작한 두 실행이 같은 순간에 기록을 읽으면 둘 다 바로 보낼 수 있는 최선 노력 방식이다.
- 429는 다시 시도하지 않는다(종료 코드 `3`, `RATE_LIMITED`). 5xx는 2초쯤(서버가 `Retry-After`로 10초 이하를 요청하면 그만큼) 기다린 뒤 한 번만 다시 시도한다.
