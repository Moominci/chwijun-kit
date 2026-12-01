# 고용24 (Work24) URL reference

Investigated 2026-10-22. Host: `https://www.work24.go.kr`. UTF-8, server-rendered HTML, no login.

## robots.txt

`Allow: /`; `Disallow:` `/cm/common/`, `/sa/`, `/ei/`, `/cm/f/c/0100/selectUnifySearchPost.do` (bingbot additionally `/cm/c/b/1100/selectBbttList.do`).
The `/wk/` paths used here are not disallowed. Site terms (이용약관) were not reviewed.

## Search

`GET /wk/a/b/1200/retriveDtlEmpSrchList.do` (the form `POST .../retriveDtlEmpSrchListInPost.do` just 302-redirects to this GET with the same params).

| Param | Meaning |
|---|---|
| `srcKeyword` | Search text (space = AND, `\|` = OR). NOT `keyword` (that one is ignored by the list) |
| `region` | Region code (table below); omit for nationwide |
| `regDateStdt`, `regDateEndt` | Registration date range `YYYYMMDD` (used for `--jobage`) |
| `pageIndex` | 1-indexed page |
| `resultCnt` | 10 / 30 / 50 (CLI fixes 10 so `--page` maps 1:1) |
| `sortField` / `sortOrderBy` | `DATE` / `DESC` (newest first) |
| `siteClcd` | `all` |

Other (unused) filters seen in the form: `cloDateStdt`/`cloDateEndt` (deadline range), `empTpGbcd`, `careerTypes`, `academicGbn`, `payGbn`/`minPay`/`maxPay`, `occupation`.

### Response anchors

- Total hits: inline JS `totalRecordCount : 406` (paginationInfo object). The visible `majorCnt` span is a JS-filled other count; do not use.
- One posting per `<tr id="listN">`. Inside:
  - company: `<a class="cp_name ...">NAME</a>`
  - title + link: `<a href="/wk/a/b/1500/empDetailAuthView.do?wantedAuthNo=ID&infoTypeCd=CD&infoTypeGroup=GRP" class="t3_sb ..." data-emp-detail>TITLE</a>`
  - `<li class="dollar">` salary (e.g. `시급 10,320 원 ~ 13,200 원`, `월급 250만원`), `<li class="member">` two `<span class="item">`: 경력, 학력; `<li class="time">` work schedule; `<li class="site">` address
  - `alt="정보제공처 고용24"` source
  - Inline script per row: `var date = '2026-12-21'` (deadline), `var closeTpNm = ''|'상시'|'마감일까지'`, `var wantedYn = 'Y'` (= 채용시까지, date is nominal). `2099-12-31` = open-ended.
  - `<p class="s1_r">마감일 : YYYY-MM-DD</p>` and `등록일 : YYYY-MM-DD`

## Detail

`GET /wk/a/b/1500/empDetailAuthView.do?wantedAuthNo=ID&infoTypeCd=CD&infoTypeGroup=GRP`

| Posting type | id shape | infoTypeCd | infoTypeGroup |
|---|---|---|---|
| Regular (고용24/워크넷 등록) | `K...`, e.g. `KF00000000000000` | `VALIDATION` | `tb_workinfoworknet` |
| 공채 / external open recruiting | digits, e.g. `182211` | `OEW` | `tb_workinfoopen` |

Regular page anchors: `<p class="corp_info"><strong>COMPANY</strong>`, `<strong class="title">`, summary `<em class="tit">라벨</em><p>값</p>` (경력, 학력, 임금, 지역, 고용형태, 근무형태), tables `<th scope="row">라벨</th><td>값</td>` (모집 직종, 모집 인원, 임금 조건 ...), 모집요강 panel = from `<strong id="tab-panel01">` to `<strong id="tab-panel02"`, deadline = text after `<strong ...>접수 마감일</strong>` (`채용시까지` or a date), registration time = th `채용공고 등록일시`.
공채 page: same `corp_info`/`title`; deadline is the range under `접수 기간` (`2026.10.20 (화) ~ 2026.10.28 (수) 23:59`, last date is the deadline); the 모집요강 panel is a different table layout without the `<em class="tit">` summary.

## Region codes (`region`)

| 이름 | 코드 | 이름 | 코드 |
|---|---|---|---|
| 서울 | 11000 | 충북 | 43000 |
| 부산 | 26000 | 충남 | 44000 |
| 대구 | 27000 | 전남광주 (전남, 광주) | 12000 |
| 인천 | 28000 | 전북 | 52000 |
| 대전 | 30000 | 경북 | 47000 |
| 울산 | 31000 | 경남 | 48000 |
| 세종 | 36110 | 제주 | 50000 |
| 경기 | 41000 | 강원 | 51000 |
| 전체 | 00000 (= omit) | | |

Sub-regions (시/군/구) exist via `fn_requestRegionSubList` but are not wired in the CLI. Raw 5-digit codes are accepted by `--location`.

## Open API

고용24/워크넷 also has an official OpenAPI (needs an authKey). Not used: the public pages above work without credentials.

## Request policy (`src/net.ts`)

- Spacing: any two requests to www.work24.go.kr are at least 1 s apart, across processes. The last request time is kept in
  `${os.tmpdir()}/chwijun-kit-<uid>/ratelimit-work24.json` (a 0700 per-user folder; the slot is claimed before sleeping, and the file is replaced
  atomically). Best effort: two processes that read the file at the same instant can both go at once, and an
  unreadable or unwritable temp dir only loses the spacing; it never fails the request.
- HTTP 429: never retried. stderr gets `{ "error", "code": "RATE_LIMITED", "retryAfter" }` (the `Retry-After` value or
  `null`) and the process exits `3`, so the caller stops using this portal for the rest of the run.
- HTTP 5xx: one retry after 2 s (or after the server's `Retry-After` when that is 10 s or less; a longer one is not waited
  for). Network error or timeout (20 s): one retry.
- Per call: `search` sends 1 request (one page, at most 10 results); `detail` sends 1 request.
