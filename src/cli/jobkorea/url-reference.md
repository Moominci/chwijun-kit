# JobKorea (잡코리아) URL reference

Verified live on 2026-11-22 (with an earlier User-Agent). Every request now sends
`User-Agent: chwijun-kit/<version> (+https://github.com/Moominci/chwijun-kit)` (`USER_AGENT` in `src/net.ts`;
the version is read from the plugin's `.claude-plugin/plugin.json`) and no `Referer`.
No login or API key was needed. HTML is UTF-8, Korean. The site is a Next.js app: the useful data is
server-rendered into `self.__next_f.push([1, "..."])` script chunks (RSC flight data), which the CLI joins
and reads as JSON. Parameter names were read from the search page's own JS chunks
(`frontend-app-cdn.jobkorea.co.kr/jobs/_next/static/chunks/app/Search/page-*.js`, `@filter/page-*.js`).

## Access check

- `robots.txt` v3.0 (2026-08-21): AI *training* crawlers (GPTBot, ClaudeBot, anthropic-ai, Google-Extended ...)
  are `Disallow: /`. `User-agent: *` and Claude-User / ChatGPT-User only disallow `/login/`, `/user/`, `/my/`,
  `/account/`, `/RecrtMng/`, `/corp/`, `/text_co/`, `/Salary/mylist`, `/Recruit/JobList/SpaceClick`
  (both letter cases). `/Search/`, `/Recruit/GI_Read/{id}` and `/Recruit/GI_Read_Comt_Ifrm` are allowed.
  The CLI checks every URL against this list (`assertAllowedUrl` in `cli/src/helpers.ts`) and only talks to `www.jobkorea.co.kr`.
- Terms (잡코리아·알바몬 통합, 2026-01-29): §18 ④ no copying/passing on service data without prior consent; ⑤ 7 no acts
  that disturb stable operation. No explicit crawler clause. Supreme Court 2017다224395 (Saramin crawling JobKorea
  postings: DB right infringement / unfair competition). -> SKILL.md carries a personal-use, no-redistribution warning.

## Search

`GET https://www.jobkorea.co.kr/Search/?stext=...&tabType=recruit`

| Param | Meaning | Verified |
|-------|---------|----------|
| `stext` | Keywords. The page ignores keywords longer than 30 characters (`keyword: stext.length<=30 ? stext : ""`) | yes |
| `tabType` | `recruit` (채용정보 tab) | yes |
| `careerType` | `1` 신입, `2` 경력, `4` 경력무관; comma list. `1` also returns 신입·경력 (`careerType 3`) postings | yes (`1`, `2`) |
| `period` | 등록일 filter: `1` 전체, `2` 오늘, `3` 최근3일, `4` 최근1주일, `5` 최근1개월 | yes (`4`) |
| `ord` | `RelevanceDesc` (default), `RegDtDesc` 등록일순, `EditDtDesc` 최신업데이트순, `ApplyCloseDtAsc` 마감임박순, `ReadCntDesc`, `ApplicantDesc` | `RegDtDesc` yes; others from JS |
| `Page_No` | 1-indexed page, 20 per page; values above 500 are clamped to 500 | yes (`2`) |
| `local` | Area codes (comma list). **Ignored by the server render**: see the cookie below. The CLI still sends it, as the site's UI does | - |
| Cookie `searchBarLocal` | Area codes (URL-encoded comma list, e.g. `I000%2CB150`). The server-rendered list reads the region from this cookie (`localFromCookie`) | yes |

Other params seen in the JS but not used: `careerMin`, `careerMax`, `edu`, `jobtype` (고용형태), `cotype`, `duty`,
`industry`, `payType`, `payMin`, `payMax`, `excludeText`, `position`, `filter`, `featureWel`.

### Data (`JOB_LIST`)

In the joined flight data, find `{"dehydratedAt":...,"queryKey":["JOB_LIST",20,<page-1>,"<sort>","DESC","<stext>",...]}`;
`state.data` is `{pageSize, pageNumber, totalElements, totalPages, content: [...]}`. The `queryKey` echoes the filters the
server applied (handy for checking a parameter). Per job:

| Field | Source |
|-------|--------|
| id, title | `id`, `title` |
| company | `postingCompanyName` |
| companyUrl | `urlName` -> `/Company/{urlName}`, else `/Recruit/Co_Read/{userRefType}/{memberSystemNo}` |
| date | `createdAt` (KST ISO) |
| deadline | `applicationPeriod.end`; year >= 2070 means 상시채용 |
| location | `areaCodeList` -> names via the `CODES` area list (`cli/src/locations.ts`); first + `외 N` like the card |
| experience | `careerType` + `careerRange` (`1` 신입, `2` 경력N년↑, `3` 신입·경력N년↑, else 경력무관; range 0/100 = no years) |
| education | `educationCode`: `0` 학력무관, `3` 고졸↑, `4` 초대졸↑, `5` 대졸↑, `6` 석사↑, `7` 박사↑ |
| employmentType | `employmentTypeCodeList` (`"1/0"`; the part before `/`: 1 정규직, 2 계약직, 3 인턴, 4 파견직, 5 도급, 6 프리랜서, 7 아르바이트, 8 연수생/교육생, 9 병역특례, 10 위촉직/개인사업자) |
| salary | `payTypeCode` (1 연봉, 2 월급, 3 주급, 4 일급, 5 시급, 6 건별) + `payRange {start,end}`; 연봉 in 만원 (card: `연봉 4,500만원~`) |
| sectors | `jobClassificationOrIndustry` (comma list) |

Label rules were taken from the page JS (`eF`, `ez` functions). The visible card HTML (`data-sentry-component="CardJob"`)
has title/company/location/career text but no deadline, so it is not parsed. Paid slots (`JOB_CPC_SLOT_LIST`) are skipped.

## Region codes (지역 코드)

From the `CODES` query in the same payload (`area`, 607 rows without the `*_` "전지역" rows). Top level: 서울 `I000`,
경기 `B000`, 인천 `K000`, 대전 `G000`, 세종 `1000`, 충남 `O000`, 충북 `P000`, 전남광주 `L000`, 전북 `M000`, 대구 `F000`,
경북 `D000`, 부산 `H000`, 울산 `J000`, 경남 `C000`, 강원 `A000`, 제주 `N000`, 전국 `Q000` (+ overseas `R000`-`W000`).
Districts: 서울 강남구 `I010`, 서초구 `I150`, 마포구 `I130`, 영등포구 `I200`; 성남시 분당구 `B150` (판교), 수정구 `B160`,
중원구 `B170`; 부산 해운대구 `H160`; 인천 연수구 `K080` (송도).
`--location` accepts names (`서울`, `서울 강남구`, unique bare districts like `강남구`), city names that cover several
districts (`성남시`, `수원시`, `용인시`, `고양시`), a few colloquial names (`판교`, `분당`, `일산`, `여의도`, `상암`, `송도`, `동탄`), or codes.

## Posting detail

1. `GET /Recruit/GI_Read/{id}` (404 for unknown/removed ids)
   - JSON-LD `<script type="application/ld+json">` `JobPosting`: title, `hiringOrganization.name`, `datePosted`,
     `validThrough`, `experienceRequirements`, `educationRequirements`, `jobLocation.address.streetAddress` (fallbacks).
   - 모집요강 / 지원자격: rows `<div class="flex gap-[20px]"><span class="min-w-[80px]">{label}</span>{value}</div>`
     (모집분야's label is wrapped in `<div class="min-w-[80px]">`). Labels: 모집분야, 모집인원, 고용형태, 직급/직책, 급여,
     근무시간 (a `<ul>`), 근무지주소, 인근지하철, 경력, 학력, 스킬.
   - 접수기간: `<span ...>시작일</span></div><div ...><span ...>2026.09.30(수)</span>` and the same for 마감일.
   - Company link: `https://www.jobkorea.co.kr/Recruit/Co_Read/C/{memberSystemNo}`.
   - The description iframe URL is in the payload: `/Recruit/GI_Read_Comt_Ifrm?Gno={id}&isHiringCenter=false&hideMapView=true`.
2. `GET /Recruit/GI_Read_Comt_Ifrm?Gno={id}&...` returns the employer's HTML inside `<div id="detail-content">`.
   It mixes text and `<img>`; some postings are images only. Nested `<iframe>`s are reported, not followed.

## Request policy (`src/net.ts`)

- Spacing: any two requests to www.jobkorea.co.kr are at least 1.5 s apart, across processes. The last request time is kept in
  `${os.tmpdir()}/chwijun-kit-<uid>/ratelimit-jobkorea.json` (a 0700 per-user folder; the slot is claimed before sleeping, and the file is replaced
  atomically). Best effort: two processes that read the file at the same instant can both go at once, and an
  unreadable or unwritable temp dir only loses the spacing; it never fails the request.
- HTTP 429: never retried. stderr gets `{ "error", "code": "RATE_LIMITED", "retryAfter" }` (the `Retry-After` value or
  `null`) and the process exits `3`, so the caller stops using this portal for the rest of the run.
- HTTP 5xx: one retry after 2 s (or after the server's `Retry-After` when that is 10 s or less; a longer one is not waited
  for). Network error or timeout (20 s): one retry.
- Redirects: fetched with `redirect: "manual"`; at most 5 hops are followed by hand, and every hop passes
  `assertAllowedUrl` (host `www.jobkorea.co.kr`, https, outside the robots.txt disallow list) BEFORE it is requested.
- Per call: `search` sends 1 request (at most 20 results); `detail` reads 1 posting with 2 requests.
