# cua-repl 4-8단계 구현 로드맵

이 문서는 [SPEC.md](SPEC.md)의 1-3단계 핵심 구현 이후, 설치된 `cua-driver mcp`가 제공하는 전체 기능(63개 도구, `cua-driver 0.73.7` 기준)에 대해 기능 공백 0%를 달성하고 `cua-repl` MCP 서버와 [skills/cua/SKILL.md](skills/cua/SKILL.md)만으로 기존 `cua-driver` MCP·스킬을 완전 대체하기 위한 4-8단계 계획을 정의한다.

## 설계 원칙

- **전송 계층 유지**: MCP 연결당 `cua-driver mcp` `stdio` 자식 프로세스 하나와 고유 `sessionLabel`을 유지한다. 호스트에 설치된 `cua-driver` 바이너리와 버전 정합성을 그대로 따르며, 연결 시 `tools/list`로 런타임 가용 도구를 탐지한다.
- **객체 중심 1급 API 우선**: 창·탭 정체성, 요소 참조(`ref`) 수명, 캡처 식별자(`captureId`) 검증, `emit` 관찰 파이프라인이 개입하는 동작은 `app`·`tab`·`cua.*` 메서드로 제공한다.
- **안전 경계 일관성**: 기본 백그라운드 전달, 명시적 포그라운드 승격, 만료·교차 참조 거부, 프로필 무동의 자동 전환 금지 등 [SPEC.md](SPEC.md)의 계약을 모든 확장 API에 동일하게 적용한다.
- **미래 호환 동적 브리지**: 7단계에서 `cua.driver` 동적 브리지를 제공해, 향후 `cua-driver`에 새 도구가 추가되어도 1급 래퍼가 추가되기 전까지 세션 주입과 출력 상한을 유지한 채 호출할 수 있게 한다.

## 현재 상태와 63개 도구 분류 요약

| 구분 | 도구 수 | 상태 | 비고 |
| --- | ---: | --- | --- |
| 1-3단계 (디스커버리·네이티브 기본·브라우저 기본) | 14 | 구현됨 | 4-6단계에서 옵션·액션·데스크톱 범위 확장 |
| 제외·대체 (드라이버 deprecated 3개 + REPL 대체 2개) | 5 | 1급 래퍼 제외 | 필요 시 7단계 `cua.driver.call()`로 호출 가능 |
| 4단계 (네이티브 앱 1급 API 완성) | 11 | 구현됨 | 기존 4개 도구 옵션 확장 포함 |
| 5단계 (브라우저 1급 API 완성) | 6 | 구현됨 | `browser_pointer` 나머지 4개 액션 포함 |
| 6단계 (데스크톱·가상 디스플레이·시각 파싱·클립보드) | 9 | 구현됨 | 기존 입력 도구의 데스크톱 범위 포함 |
| 7단계 (시스템·녹화·커서·세션 + 동적 브리지) | 18 | 구현됨 | 향후 신규 도구 동적 수용 포함 |
| **합계** | **63** | 구현됨 | **8단계 CI 가드 및 텔레메트리 검증 완료** |

제외·대체 대상 5개 도구는 다음과 같다.

- 드라이버 deprecated(2026-11-26 이후 제거 예정): `get_accessibility_tree`(`get_window_state`로 대체), `install_ffmpeg`(패키지 매니저 설치로 대체), `replay_trajectory`(REPL에서 직접 재생)
- `cua-repl` 자체가 대체: `run_steps`(REPL 셀의 순차·분기 실행으로 대체), `run_script`(REPL 영속 JavaScript 워커로 대체)

---

## 4단계: 네이티브 앱 1급 API 완성

### 목표

네이티브 macOS 앱 조작에서 `cua-driver`와 기능 공백이 없도록 `AppHandle`과 `cua.launch()`를 완성한다.

### 추가 및 확장 API

| `cua-repl` API | 대상 드라이버 도구 | 주요 계약 |
| --- | --- | --- |
| `app.setValue(ref, value, opts?)` | `set_value` | 팝업·드롭다운, 단일 행 텍스트 필드, 슬라이더·스텝퍼·날짜 선택기, Finder 이름 변경 등에 값 설정 |
| `app.invokeMenu(path, opts?)` | `invoke_menu` | `["File", "Save As..."]` 형태의 앱 메뉴 경로를 네이티브 접근성 계층으로 실행 |
| `app.scroll(target?, opts)` | `scroll` | `direction`(`up`/`down`/`left`/`right`), `amount`, `by`(`line`/`page`). 대상 지정 시 휠 스크롤, 미지정 시 키 입력 스크롤 |
| `app.drag(from, to, opts?)` | `drag` | 창 스크린샷 좌표 또는 zoom 좌표 기준 드래그(`button`, `durationMs`, `steps`, `modifiers`, `fromZoom`, `foreground`) |
| `app.doubleClick(target, opts?)` | `double_click` | 요소 번호(`ref`) 또는 창 `captureId` 좌표 대상 더블클릭 |
| `app.rightClick(target, opts?)` | `right_click` | 요소 번호(`ref`) 또는 창 `captureId` 좌표 대상 우클릭(`modifiers`, `foreground`) |
| `app.hotkey(keys, opts?)` | `hotkey` | `["cmd", "c"]` 등 단축키 조합 전송(`ref`, 좌표, `foreground`, `postActionWait`) |
| `app.bringToFront()` | `bring_to_front` | 앱 창을 명시적으로 전면에 활성화 |
| `app.setFrame({ x, y, width, height })` | `set_window_frame` | 데스크톱 좌표계에서 해당 창의 위치·크기 설정(가상 디스플레이 이동 포함) |
| `app.kill()` | `kill_app` | 해당 프로세스 강제 종료 |
| `app.verifyState(expect, opts?)` | `verify_state` | 창·요소 조건 1-8개를 드라이버에서 결정적으로 검증(`stableSamples`, `timeoutMs`, `includeScreenshot`, `emit`) |
| `cua.launch(target, opts?)` 확장 | `launch_app` | `name`, `bundleId`, `urls`, `additionalArguments`, `webkitInspectorPort`, `newInstance` 옵션 지원 |
| 기존 입력 메서드 옵션 확장 | `click`, `type_text`, `press_key` | `delayMs`, `lockedInput`, `literal`, `postActionWait`, `debugImageOut`, `fromZoom` 지원 |

### 세부 계약과 안전 규칙

- `ref`를 받는 모든 메서드는 기존 `resolveRef` 검증과 단조 증가 번호·`ui_tree_revision` 계약을 그대로 따른다. 만료된 번호는 드라이버 호출 전에 `StaleElementRefError`로 거부한다.
- 좌표를 받는 메서드는 해당 창의 `captureId`를 검증(`CaptureWindowMismatchError`)하고, `fromZoom: true`는 6단계 `app.zoom()`이 생성한 활성 zoom 컨텍스트가 있을 때만 허용한다.
- `app.kill()`이 성공하면 해당 `AppHandle`을 즉시 종료 상태로 전환해, 이후 동일 핸들 호출이 `WindowClosedError`를 반환하게 한다.
- `app.invokeMenu()`, `app.drag()`, `app.scroll()` 등에서 드라이버가 `background_unavailable`로 거부할 경우 원인을 그대로 반환하고 자동으로 `foreground`로 전환하지 않는다.
- `app.verifyState()`는 드라이버의 `satisfied`·`unsatisfied`·`unknown` 3값 판정을 보존하며(`unknown`을 성공으로 취급하지 않음), `includeScreenshot: true`일 때 관찰 파이프라인으로 MCP 이미지를 방출한다.

### 변경 대상 및 완료 기준

- 수정 대상: [src/driver/native-app.ts](src/driver/native-app.ts), [src/api/cua.ts](src/api/cua.ts), [src/server/session.ts](src/server/session.ts), [src/driver/capabilities.ts](src/driver/capabilities.ts), [test/native-app.test.ts](test/native-app.test.ts)
- 완료 기준:
  - 11개 신규 도구와 4개 확장 옵션의 단위 테스트(정상 경로, 만료 ref, 교차 창 `captureId`, 종료 핸들, `background_unavailable` 보존)가 모두 통과한다.
  - `pnpm run typecheck && pnpm run build && pnpm run test` 통과.

---

## 5단계: 브라우저 1급 API 완성

### 목표

Chromium 탭 조작에서 `browser_*` 전체 도구와 비-Chromium 브라우저 읽기 호환 경로(`page`)를 1급 API로 완성한다.

### 추가 및 확장 API

| `cua-repl` API | 대상 드라이버 도구 | 주요 계약 |
| --- | --- | --- |
| `tab.select(target, { label \| value })` | `browser_select` | 네이티브 `<select>` 옵션을 팝업 없이 `label` 또는 `value`로 정확히 선택 |
| `tab.dialog(action, opts?)` | `browser_dialog` | 페이지 `alert`·`confirm`·`prompt`·`beforeunload` 조회(`inspect`) 및 처리(`accept`/`dismiss`, `dialogId`, `promptText`, `foreground`) |
| `tab.setInputFiles(target, files)` | `browser_set_input_files` | `<input type="file">` 요소에 로컬 일반 파일 절대 경로 1-32개 지정(네이티브 파일 선택기 우회) |
| `tab.download(target, { destinationRoot, timeoutMs? })` | `browser_download` | live page ref로 다운로드를 트리거해 승인된 디렉터리에 저장 |
| `tab.hover(target, opts?)` | `browser_pointer` | `action: "hover"`(`locator \| ref \| { captureId, x, y }`, `inputRoute`, `foreground`) |
| `tab.rightClick(target, opts?)` | `browser_pointer` | `action: "right_click"` |
| `tab.doubleClick(target, opts?)` | `browser_pointer` | `action: "double_click"` |
| `tab.drag(from, to, opts?)` | `browser_pointer` | `action: "drag"`(`destination_ref` 또는 `to_x`/`to_y` 지원) |
| `tab.setMotionPolicy(mode)` | `browser_motion_policy` | 격리 프로필 탭에서 `prefers-reduced-motion` 에뮬레이션(`"reduce"` \| `"default"`) |
| `app.readPage({ action, cssSelector?, attributes?, emit? })` | `page` | Safari·Firefox·WKWebView·Tauri·Electron 등 `browser_*` 비지원 창의 읽기 전용 텍스트·DOM 조회(`get_text` \| `query_dom`) |

### 세부 계약과 안전 규칙

- `tab.select()`, `tab.setInputFiles()`, `tab.download()`, `tab.hover()`, `tab.rightClick()`, `tab.doubleClick()`, `tab.drag()`는 모두 현재 탭·현재 스냅샷의 `ref` 검증(`StalePageRefError`, `CrossTabRefError`)을 통과해야 한다.
- `tab.click()` 실행 결과에 열린 JavaScript 대화상자 메타데이터가 포함된 경우 이를 그대로 반환해, 호출자가 즉시 `tab.dialog("inspect")` 및 `tab.dialog("accept" | "dismiss", { dialogId })`로 처리할 수 있게 한다.
- `tab.drag(from, to)`는 `from`과 `to` 모두 `Locator | ref | { captureId, x, y }`를 허용한다. `captureId` 좌표가 주어지면 `tab.getScreenshot()`이 기록한 `pixelToCssScaleX/Y`로 뷰포트 CSS 픽셀로 변환하고, 만료·타 탭 캡처는 `StaleCaptureError`·`CaptureTabMismatchError`로 거부한다.
- `tab.setInputFiles()`와 `tab.download()`는 드라이버의 경로 검증·비노출 정책(심볼릭 링크 거부, 경로 미반환 등)을 그대로 따른다.
- `app.readPage()`는 읽기 전용 호환 경로로 `AppHandle`에 두며, Chromium 탭 조작의 기본 경로로 자동 전환하지 않는다.

### 변경 대상 및 완료 기준

- 수정 대상: [src/driver/browser.ts](src/driver/browser.ts), [src/driver/native-app.ts](src/driver/native-app.ts), [src/api/cua.ts](src/api/cua.ts), [src/server/session.ts](src/server/session.ts), [test/browser.test.ts](test/browser.test.ts)
- 완료 기준:
  - `<select>`, `alert`/`confirm`/`prompt`, `<input type="file">`, `hover`/`rightClick`/`doubleClick`/`drag`, `prefers-reduced-motion`, `app.readPage()`의 단위 테스트가 통과한다.
  - 격리 Chromium 브라우저에서 로컬 테스트 페이지를 대상으로 `select`·`dialog`·`hover`·`drag` 라이브 E2E를 확인한다.

---

## 6단계: 데스크톱, 가상 디스플레이, 시각 파싱, 클립보드

### 목표

단일 앱 창 밖의 전체 화면 조작, 가상 디스플레이 작업 공간, 확대 크롭(`zoom`) 기반 정밀 클릭, 모델 중립 시각 영역 파싱, 시스템 클립보드 조작을 1급 API로 제공한다.

### 추가 API

| `cua-repl` API | 대상 드라이버 도구 | 주요 계약 |
| --- | --- | --- |
| `cua.desktop.getState({ maxDimension?, emit? })` | `get_desktop_state` | 전체 디스플레이 PNG 캡처, `captureId`, 화면 논리 크기·스케일 팩터 반환(AX 트리 미수집) |
| `cua.desktop.getScreenSize()` | `get_screen_size` | 메인 디스플레이 논리 크기(points)와 backing scale factor 반환 |
| `cua.desktop.getCursorPosition()` | `get_cursor_position` | 현재 OS 커서 좌표(screen points) 반환 |
| `cua.desktop.moveCursor(x, y, opts?)` | `move_cursor` | 데스크톱 좌표계 이동(`scope: "desktop"`, `foreground` 명시 필요 시 거부 유지) |
| `cua.desktop.click({ captureId, x, y }, opts?)` | `click` | 데스크톱 캡처 좌표 클릭(`scope: "desktop"`, `target: { kind: "desktop", display_id: "primary" }`) |
| `cua.desktop.typeText(text, opts?)` · `pressKey(key, opts?)` · `hotkey(keys, opts?)` | `type_text`, `press_key`, `hotkey` | 데스크톱 범위 키보드 입력 |
| `cua.desktop.scroll({ captureId, x, y }, opts)` · `drag(from, to, opts?)` | `scroll`, `drag` | 데스크톱 캡처 좌표 기준 스크롤·드래그 |
| `app.moveCursor(x, y, opts?)` | `move_cursor` | 창 스크린샷 좌표로 에이전트 커서 이동(지원되는 백그라운드 호버 포함) |
| `app.zoom({ x1, y1, x2, y2 }, opts?)` | `zoom` | 창 영역 확대 JPEG 캡처(20% 여백, 최대 폭 500px) 반환 및 `fromZoom: true` 컨텍스트 등록 |
| `cua.parseVisualRegions(captureId, opts?)` | `parse_visual_regions` | 등록된 창·데스크톱 `captureId`에서 텍스트·아이콘 영역(`kinds`, `maxRegions`, `minConfidence`) 파싱 |
| `cua.displays.create(opts?)` · `list()` · `remove(displayId)` | `agent_display` | 세션 귀속 가상 디스플레이 생성(`width`, `height`, `name`)·조회·제거(1:1 비-Retina, TCC 불필요) |
| `cua.clipboard.read({ includeText? })` | `clipboard_read` | 시스템 클립보드 타입 목록 조회(기본 `includeText: false`, 명시 요청 시에만 평문 반환) |
| `cua.clipboard.write({ text \| imagePath \| filePath })` | `clipboard_write` | 평문, 로컬 이미지, 로컬 파일 URL 중 정확히 하나로 시스템 클립보드 설정 |

### 세부 계약과 안전 규칙

- **캡처 범위 분리**: 데스크톱 캡처(`get_desktop_state`)와 창 캡처(`get_window_state`)의 `captureId`를 분리 추적한다. 창 캡처 ID를 `cua.desktop.*`에 넘기거나 데스크톱 캡처 ID를 `app.*`에 넘기면 즉시 오류로 거부한다.
- **`zoom` 수명 관리**: `app.zoom()`은 해당 창의 활성 스크린샷 컨텍스트에 귀속된다. 같은 창에서 새 스크린샷을 찍거나 창이 닫히면 이전 zoom 컨텍스트를 무효화하고, 만료된 상태에서 `fromZoom: true`를 전달하면 재촬영을 안내한다.
- **데스크톱 입력의 포커스 경계**: `scope: "desktop"` 동작은 실제 포인터·포커스에 영향을 줄 수 있으므로 드라이버의 `delivery_mode` 거부를 우회하지 않는다.
- **클립보드 개인정보 보호**: `cua.clipboard.read()`는 기본값 `includeText: false`를 유지한다. `cua.clipboard.write()`는 `text`·`imagePath`·`filePath` 중 둘 이상이 동시에 전달되거나 모두 비어 있으면 호출 전에 검증 오류를 발생시킨다.
- **가상 디스플레이 정리**: `cua.displays.create()`는 현재 `sessionLabel`을 전달해 생성하며, 세션 종료·리셋 시 드라이버의 세션 정리 훅으로 회수된다.

### 변경 대상 및 완료 기준

- 신설·수정 대상: `src/driver/desktop.ts`(신설), [src/driver/native-app.ts](src/driver/native-app.ts), [src/api/cua.ts](src/api/cua.ts), [src/server/session.ts](src/server/session.ts), `test/desktop.test.ts`(신설)
- 완료 기준:
  - 데스크톱 캡처·입력, `app.zoom()` + `fromZoom` 연계, `parseVisualRegions`, `displays`, `clipboard` 단위 테스트와 범위 교차 거부 테스트가 모두 통과한다.

---

## 7단계: 시스템·녹화·커서·세션 네임스페이스와 범용 동적 브리지

### 목표

나머지 18개 운영·진단·녹화·커서·세션 도구를 정리된 네임스페이스로 노출하고, 미래의 신규 `cua-driver` 도구까지 수용하는 범용 동적 브리지를 추가한다.

### 추가 API

| 네임스페이스 | 메서드 | 대상 드라이버 도구 |
| --- | --- | --- |
| `cua.system` | `checkPermissions(opts?)`, `healthReport(opts?)`, `getConfig()`, `setConfig(patch)`, `getGuide(topic?)`, `checkForUpdate()`, `installExtension(name, { confirm? })` | `check_permissions`, `health_report`, `get_config`, `set_config`, `get_guide`, `check_for_update`, `install_extension` |
| `cua.recording` | `start({ outputDir, includeAccessibilityTree?, recordVideo?, redactValues?, stateTimeoutMs? })`, `stop()`, `state()` | `start_recording`, `stop_recording`, `get_recording_state` |
| `cua.cursor` | `getState()`, `setEnabled(enabled)`, `setMotion(opts)`, `setTheme(themeId, opts?)`, `setBadge(showSessionLabel)` | `get_agent_cursor_state`, `set_agent_cursor_enabled`, `set_agent_cursor_motion`, `set_agent_cursor_theme`, `set_agent_cursor_badge` |
| `cua.sessions` | `start(opts?)`, `current()`, `list({ cursor?, limit? })` | `start_session`, `get_session`, `list_sessions` (`end_session`은 기존 리셋·종료 훅 유지) |
| `cua.driver` | `list()`, `describe(toolName)`, `call(toolName, args?)` | 연결된 드라이버의 `tools/list` 전체 |
| 핸들 동적 호출 | `app.driverCall(toolName, args?)`, `tab.driverCall(toolName, args?)` | 창·탭 식별자를 자동 주입하는 동적 호출 |

### 세부 계약과 안전 규칙

- `cua.driver.list()`와 `cua.driver.describe(toolName)`는 `DriverClient`가 연결 시 수집한 `tools/list` 메타데이터(도구 이름, 설명, 입력 JSON Schema)를 반환한다.
- `cua.driver.call(toolName, args?)`는 다음을 자동으로 수행한다.
  1. 대상 도구 스키마에 `session` 파라미터가 존재하고 호출자가 생략한 경우 현재 `sessionLabel`을 자동 주입한다.
  2. 셀당 드라이버 요청 수 상한, `SessionMetrics` 기록, 텍스트·이미지 출력 크기 상한을 일반 1급 API와 동일하게 적용한다.
  3. 이미지 블록이 반환되면 관찰 파이프라인으로 전달해 MCP 이미지로 표시할 수 있게 한다(`{ emit?: boolean }`).
- `app.driverCall()`은 대상 창의 `{ pid, window_id }`를, `tab.driverCall()`은 `{ target_id, tab_id }`를 자동 병합하며, 종료된 창·만료된 탭 상태에서는 호출 전에 오류를 반환한다.
- `cua.help()` 출력과 [skills/cua/SKILL.md](skills/cua/SKILL.md)를 4-7단계 전체 API 체계에 맞춰 갱신한다.

### 변경 대상 및 완료 기준

- 신설·수정 대상: `src/driver/namespaces.ts`(신설), [src/driver/client.ts](src/driver/client.ts), [src/driver/capabilities.ts](src/driver/capabilities.ts), [src/api/cua.ts](src/api/cua.ts), [src/server/session.ts](src/server/session.ts), [skills/cua/SKILL.md](skills/cua/SKILL.md), `test/namespaces.test.ts`(신설)
- 완료 기준:
  - 18개 네임스페이스 도구와 `cua.driver`·`app.driverCall`·`tab.driverCall`의 단위 테스트(세션 자동 주입, 스키마 조회, 출력 상한, 만료 핸들 거부)가 모두 통과한다.
  - `cua.help()`가 연결된 드라이버의 실제 `tools/list`를 기준으로 가용·비가용 기능을 정확히 표시한다.

---

## 8단계: 텔레메트리 보고, 100% 커버리지 CI 가드, 3-클라이언트 Drop-In 검증

### 목표

[SPEC.md](SPEC.md)의 수용 기준 6(타이밍·연결 재사용 계측)과 수용 기준 1-9(3-클라이언트 호환)를 완료하고, 향후 `cua-driver` 업그레이드 시 기능 공백이 재발하지 않도록 자동 검증 장치를 고정한다.

### 구현 항목

1. **텔레메트리 보고 완성**
   - [src/telemetry/metrics.ts](src/telemetry/metrics.ts)가 수집하는 지표(`serverStartupDurationMs`, 셀별 `durationMs`, `gapSincePreviousCellMs`, `driverCallCount`, `driverDurationMs`, 누적 E2E 시간, 워커·드라이버 연결 재사용 여부)를 `cua.metrics()` 또는 구조화 메타데이터로 조회·기록할 수 있게 노출한다.
   - 외부 모델 응답 대기가 없는 순수 GUI 벤치마크 시나리오와 터미널 `agy` E2E 시나리오를 분리해, GUI 조작 시간과 외부 모델 응답 대기 시간을 구분해 기록한다.
2. **100% 커버리지 CI 가드**
   - `cua-driver` 도구 매핑 레지스트리를 코드로 유지하고, 자동화 테스트에서 실제 `tools/list` 결과와 대조해 명시적 제외 목록(deprecated 3개 + REPL 대체 2개)을 제외한 모든 도구가 1급 API에 매핑되어 있는지 검증한다.
   - `cua-driver`가 새 도구를 추가하면 테스트가 미매핑 도구 이름을 출력하며 즉시 실패하도록 구성한다.
3. **3-클라이언트 수용 기준 1-9 E2E 및 Drop-In 전환**
   - Codex, Claude Code, Antigravity CLI 세 클라이언트에서 동일한 로컬 `cua-repl` MCP 서버를 연결해 수용 기준 1-9를 검증한다.
   - Drop-In 전환 체크리스트:
     - 각 클라이언트·에이전트 환경에서 `cua-repl` MCP 서버 등록 및 연결 확인
     - 기존 `cua-driver` MCP 서버 등록 제거
     - 기존 `cua-driver` 스킬을 [skills/cua/SKILL.md](skills/cua/SKILL.md)로 교체
     - 교체 후 네이티브 앱·격리 브라우저·기존 프로필 거부·데스크톱·클립보드 회귀 시나리오 최종 확인

### 완료 기준

- 수용 기준 1-9 전체가 세 클라이언트에서 재현·검증된다.
- 커버리지 가드 테스트가 설치된 `cua-driver` 기준 미매핑 도구 0개를 확인한다.

---

## 부록: `cua-driver` 63개 도구 전체 매핑 기준표

| # | `cua-driver` 도구 | 단계 | `cua-repl` 매핑 | 비고 |
| ---: | --- | --- | --- | --- |
| 1 | `agent_display` | 6단계 | `cua.displays.create/list/remove` | 세션 귀속 가상 디스플레이 |
| 2 | `bring_to_front` | 4단계 | `app.bringToFront()` | 명시적 전면 활성화 |
| 3 | `browser_click` | 3단계 / 5단계 | `tab.click()` | 5단계에서 열린 dialog 메타데이터 전달 |
| 4 | `browser_dialog` | 5단계 | `tab.dialog()` | `inspect`/`accept`/`dismiss` |
| 5 | `browser_download` | 5단계 | `tab.download()` | 승인 디렉터리 저장 |
| 6 | `browser_motion_policy` | 5단계 | `tab.setMotionPolicy()` | 격리 프로필 `prefers-reduced-motion` |
| 7 | `browser_navigate` | 3단계 | `tab.goto()` | 구현됨 |
| 8 | `browser_pointer` | 3단계 / 5단계 | `tab.scroll()`, `hover()`, `rightClick()`, `doubleClick()`, `drag()` | 3단계 `scroll` 구현, 5단계 나머지 4개 완성 |
| 9 | `browser_prepare` | 3단계 | `cua.prepareBrowser()` | 구현됨 |
| 10 | `browser_select` | 5단계 | `tab.select()` | 네이티브 `<select>` 선택 |
| 11 | `browser_set_input_files` | 5단계 | `tab.setInputFiles()` | `<input type="file">` 경로 지정 |
| 12 | `browser_type` | 3단계 | `tab.typeText()` | 구현됨 |
| 13 | `check_for_update` | 7단계 | `cua.system.checkForUpdate()` | 릴리스 확인 |
| 14 | `check_permissions` | 7단계 | `cua.system.checkPermissions()` | TCC 권한 확인 |
| 15 | `click` | 2단계 / 4단계 / 6단계 | `app.click()`, `cua.desktop.click()` | 4단계 옵션 확장, 6단계 데스크톱 범위 |
| 16 | `clipboard_read` | 6단계 | `cua.clipboard.read()` | 기본 `includeText: false` |
| 17 | `clipboard_write` | 6단계 | `cua.clipboard.write()` | `text` / `imagePath` / `filePath` 중 택 1 |
| 18 | `double_click` | 4단계 | `app.doubleClick()` | ref 또는 창 캡처 좌표 |
| 19 | `drag` | 4단계 / 6단계 | `app.drag()`, `cua.desktop.drag()` | `fromZoom` 및 데스크톱 범위 포함 |
| 20 | `end_session` | 1단계 / 7단계 | 리셋·종료 훅 자동 호출 | 세션 정리 |
| 21 | `get_accessibility_tree` | 제외 | - | 드라이버 deprecated (`get_window_state` 대체) |
| 22 | `get_agent_cursor_state` | 7단계 | `cua.cursor.getState()` | 세션 커서 상태 |
| 23 | `get_browser_state` | 3단계 | `cua.getBrowser()`, `browser.listTabs()`, `tab.getState()`, `tab.getScreenshot()` | 구현됨 |
| 24 | `get_config` | 7단계 | `cua.system.getConfig()` | 드라이버 설정 조회 |
| 25 | `get_cursor_position` | 6단계 | `cua.desktop.getCursorPosition()` | 화면 포인트 좌표 |
| 26 | `get_desktop_state` | 6단계 | `cua.desktop.getState()` | 전체 화면 캡처 |
| 27 | `get_guide` | 7단계 | `cua.system.getGuide()` | 내장 가이드 조회 |
| 28 | `get_recording_state` | 7단계 | `cua.recording.state()` | 녹화 상태 조회 |
| 29 | `get_screen_size` | 6단계 | `cua.desktop.getScreenSize()` | 논리 화면 크기·스케일 |
| 30 | `get_session` | 7단계 | `cua.sessions.current()` | 세션 상태 조회 |
| 31 | `get_window_state` | 2단계 | `app.getAXState()`, `app.getScreenshot()`, `app.getAXStateAndScreenshot()` | 구현됨 |
| 32 | `health_report` | 7단계 | `cua.system.healthReport()` | 엔드투엔드 진단 |
| 33 | `hotkey` | 4단계 / 6단계 | `app.hotkey()`, `cua.desktop.hotkey()` | 키 조합 입력 |
| 34 | `install_extension` | 7단계 | `cua.system.installExtension()` | 선택 확장 미리보기·설치 |
| 35 | `install_ffmpeg` | 제외 | - | 드라이버 deprecated |
| 36 | `invoke_menu` | 4단계 | `app.invokeMenu()` | 네이티브 메뉴 경로 실행 |
| 37 | `kill_app` | 4단계 | `app.kill()` | 강제 종료 및 핸들 무효화 |
| 38 | `launch_app` | 2단계 / 4단계 | `cua.launch()` | 4단계에서 전체 실행 옵션 확장 |
| 39 | `list_apps` | 1단계 | `cua.listApps()`, `cua.getState()` | 구현됨 |
| 40 | `list_sessions` | 7단계 | `cua.sessions.list()` | 연결된 세션 목록 |
| 41 | `list_windows` | 1단계 | `cua.listWindows()`, `cua.getState()`, `cua.getApp()` | 구현됨 |
| 42 | `move_cursor` | 6단계 | `app.moveCursor()`, `cua.desktop.moveCursor()` | 창 오버레이·데스크톱 포인터 |
| 43 | `page` | 5단계 | `app.readPage()` | Safari·Firefox·WKWebView 읽기 호환 |
| 44 | `parse_visual_regions` | 6단계 | `cua.parseVisualRegions()` | 텍스트·아이콘 영역 파싱 |
| 45 | `press_key` | 2단계 / 4단계 / 6단계 | `app.pressKey()`, `cua.desktop.pressKey()` | 4단계 옵션 확장, 6단계 데스크톱 범위 |
| 46 | `replay_trajectory` | 제외 | - | 드라이버 deprecated |
| 47 | `right_click` | 4단계 | `app.rightClick()` | ref 또는 창 캡처 좌표 |
| 48 | `run_script` | 제외 | - | `cua-repl` 워커가 대체 |
| 49 | `run_steps` | 제외 | - | `cua-repl` 셀 배치 실행이 대체 |
| 50 | `scroll` | 4단계 / 6단계 | `app.scroll()`, `cua.desktop.scroll()` | 대상 휠·키 입력·데스크톱 스크롤 |
| 51 | `set_agent_cursor_badge` | 7단계 | `cua.cursor.setBadge()` | 세션 배지 표시 |
| 52 | `set_agent_cursor_enabled` | 7단계 | `cua.cursor.setEnabled()` | 에이전트 커서 활성 여부 |
| 53 | `set_agent_cursor_motion` | 7단계 | `cua.cursor.setMotion()` | 커서 모션 설정 |
| 54 | `set_agent_cursor_theme` | 7단계 | `cua.cursor.setTheme()` | 커서 테마 선택 |
| 55 | `set_config` | 7단계 | `cua.system.setConfig()` | 드라이버 설정 변경 |
| 56 | `set_value` | 4단계 | `app.setValue()` | AX 값·드롭다운·셀·파일명 설정 |
| 57 | `set_window_frame` | 4단계 | `app.setFrame()` | 창 위치·크기 설정 |
| 58 | `start_recording` | 7단계 | `cua.recording.start()` | 궤적·비디오 녹화 시작 |
| 59 | `start_session` | 7단계 | `cua.sessions.start()` | 라이프사이클 세션 명시 생성 |
| 60 | `stop_recording` | 7단계 | `cua.recording.stop()` | 녹화 중지 |
| 61 | `type_text` | 2단계 / 4단계 / 6단계 | `app.typeText()`, `cua.desktop.typeText()` | 4단계 옵션 확장, 6단계 데스크톱 범위 |
| 62 | `verify_state` | 4단계 | `app.verifyState()` | 결정적 상태 검증 |
| 63 | `zoom` | 6단계 | `app.zoom()` | 창 영역 확대 크롭 및 `fromZoom` 연계 |
