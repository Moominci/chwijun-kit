# 포털 CLI 호스트 표 (공고 상세를 어느 CLI로 여는지)

공고 URL의 상세 본문을 포털 CLI로 가져올지, 가져온다면 어느 CLI로 가져올지 정하는 **유일한 표**다. scrape·rank·apply·upskill 스킬과 posting-fetcher·posting-scorer 에이전트가 모두 이 표를 따른다. 다른 문서에는 호스트와 CLI의 짝을 따로 적지 않는다. 포털 CLI를 더하거나 빼면 이 표만 고친다.

## 고르는 법

1. URL의 호스트(소문자, 끝의 `.` 제거)가 아래 표의 호스트와 같거나 `.<호스트>`로 끝나는 줄을 찾는다. 여러 줄이 맞으면 **가장 긴 호스트**의 줄을 쓴다(하위 도메인 줄이 상위 도메인 줄보다 먼저다).
2. 맞는 줄이 있고 `<포털 CLI 폴더>/<포털>.mjs` 파일이 있으면 그 CLI의 `detail`로 가져온다(`web-research.md`의 "공고 본문 처리 표준 절차" 3). 포털 CLI 폴더는 스킬에서는 `${CLAUDE_SKILL_DIR}/scripts/portals`, 에이전트에서는 프롬프트로 받은 경로다.
3. 맞는 줄이 없으면 포털 CLI를 쓰지 않는다. 그 호스트가 `web-research.md`의 "페이지를 열지 않는 사이트"에 있으면 페이지를 열지 않는다(검색 결과 요약과 링크만 쓰고, 본문은 사용자가 붙여 넣은 것만 쓴다). 그 밖의 호스트는 `fetch_page.py`부터 시작한다.

## 표

| 포털 CLI | 호스트 (하위 도메인 포함) | 이름 |
|---|---|---|
| `jobkorea` | `jobkorea.co.kr` | 잡코리아 |
| `work24` | `work24.go.kr` | 고용24 |
| `freehire` | `freehire.me` | freehire(프리하이어) |

- **포털 CLI** 칸의 이름은 `scripts/portals/<포털>.mjs`의 파일 이름, scrape 스킬의 `references/portals/<포털>.md` 문서 이름, 작업공간 `profile/search-queries.md`의 `사용할 포털` 목록에 쓰는 이름, 저장하는 `portal` 값이 모두 같다.
- scrape 7단계의 `scrape_state.py history --domain <포털 호스트>`에는 이 표의 호스트를 넣는다.
- 빌드(`build.py`)는 이 표의 포털마다 CLI 소스(`src/cli/<포털>/`)와 scrape 포털 문서가 있는지 확인하고, 없으면 빌드를 멈춘다.
