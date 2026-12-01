# chwijun-kit (한국 취업 도우미)

한국 채용 포털에서 공고를 찾고, 내 프로필 기준으로 적합도를 매기고, 문항형 자기소개서·경력기술서 초안과 면접 준비를 돕는 Claude 플러그인입니다. **개인 구직 목적 전용**이며 어느 포털과도 제휴 관계가 없습니다. 라이선스는 MIT입니다.

## 설치

Claude Code에서 아래 두 줄을 차례로 실행합니다.

```
/plugin marketplace add Moominci/chwijun-kit
/plugin install chwijun-kit@chwijun-kit
```

Claude Desktop Cowork에서는 [Releases](https://github.com/Moominci/chwijun-kit/releases)의 `chwijun-kit-<버전>.zip`을 받아 압축을 풀지 않은 채 **Customize → Plugins → Add → Upload plugin**으로 올립니다.

## 사용법·포털·이용 주의

명령, 작업 순서, 포털별 방식(잡코리아·고용24·freehire는 CLI, 사람인·점핏·캐치·LinkedIn·원티드·리멤버는 웹 검색 링크만), 약관 관련 이용 주의, 포털 운영자용 삭제·수정 요청 방법은 [plugin/README.md](plugin/README.md)에 있습니다. 설치 전에 "이용 주의" 절을 읽어 주세요.

포털 운영자·권리자는 [포털 삭제·수정 요청](https://github.com/Moominci/chwijun-kit/issues/new?template=portal-request.md)으로 알려 주세요.

## 저장소 구조

| 경로 | 내용 |
|---|---|
| `plugin/` | 직접 작성한 플러그인 파일(스킬, 에이전트, hook, 문서) |
| `src/tools/` | 공통 Python 도구 |
| `src/cli/` | 포털 검색 CLI 소스(TypeScript) |
| `shared/references/` | 스킬이 함께 쓰는 참고 문서 |
| `build.py` | CLI를 묶고 `dist/`에 플러그인 폴더와 zip을 만드는 빌드 스크립트 |
| `tests/` | 테스트 |

빌드: `python3 build.py` (CLI를 묶을 때 bun이 필요합니다. 사용자는 node와 python3만 있으면 됩니다.) 릴리스 zip은 같은 입력이면 Windows와 WSL에서 만들어도 바이트가 같아(sha256이 같음), `build.py`가 그 sha256을 `.claude-plugin/marketplace.json`에 기록합니다.

## 출처와 라이선스

[ai-job-search](https://github.com/ai-job-search-dev/ai-job-search)(MIT)를 바탕으로 한국 시장에 맞게 고쳤습니다. 자세한 내용은 [plugin/NOTICE](plugin/NOTICE)와 [LICENSE](LICENSE)를 보세요.
