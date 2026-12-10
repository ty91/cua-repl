# cua-repl

로컬 에이전트가 Cua Driver를 JavaScript REPL에서 다룰 수 있게 하는 프로젝트입니다. Codex, Claude Code, Antigravity CLI가 같은 MCP 인터페이스를 사용하며, 한 셀에서 얻은 앱이나 브라우저 탭 객체를 다음 셀에서도 사용할 수 있도록 설계합니다.

이 저장소는 macOS 네이티브 앱과 Cua Driver에서 탭 조작을 지원하는 Chromium 브라우저를 대상으로 한 1-3단계 핵심 구현을 포함하며, 전체 63개 `cua-driver` 도구 커버리지를 위한 4-8단계 확장 계획을 함께 관리합니다.

- [제품과 클린룸 구현 명세](SPEC.md)
- [4-8단계 구현 로드맵](ROADMAP.md)
- [에이전트 스킬 (`skills/cua`)](skills/cua/SKILL.md)
