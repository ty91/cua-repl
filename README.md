# cua-repl

로컬 에이전트가 Cua Driver를 JavaScript REPL에서 다룰 수 있게 하는 프로젝트입니다. Codex, Claude Code, Antigravity CLI가 같은 MCP 인터페이스를 사용하며, 한 셀에서 얻은 앱이나 브라우저 탭 객체를 다음 셀에서도 사용할 수 있도록 설계합니다.

이 저장소는 macOS 네이티브 앱과 Cua Driver에서 탭 조작을 지원하는 Chromium 브라우저, 데스크톱·가상 디스플레이·시각 파싱·클립보드·시스템 네임스페이스 및 동적 드라이버 브리지까지 `cua-driver` 전체 도구(63개 기준 0% 공백)를 커버하는 구현을 포함합니다.

## 로컬 빌드 및 전역 설치

```bash
pnpm install
pnpm run build
pnpm run install:local
```

설치 후 `cua-repl` 바이너리를 로컬 `stdio` MCP 서버로 직접 실행할 수 있습니다.

## 문서

- [제품과 클린룸 구현 명세](SPEC.md)
- [4-8단계 구현 로드맵](ROADMAP.md)
- [에이전트 스킬 (`skills/cua`)](skills/cua/SKILL.md)
