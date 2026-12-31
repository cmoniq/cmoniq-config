# Changelog

All notable changes to `@cmoniq/cmoniq-config` are documented in this file.

## 0.11.0 - 2026-12-31

### added

- Add readConnectionData and readMapExtension helpers to read installed tools, configured addresses, and personal interface-map extensions. (SRQ-CFG-014, SRQ-MAP-001, SRQ-MAP-002, SRQ-MAP-003, SRQ-MAP-004)
- Record each tool's service command, health address, and configuration requirement in the tools registry. (SRQ-RZL-013)

## 0.10.0 - 2026-12-29

### Added

- Add shared cross-platform command resolution and safe Windows `.cmd`/`.bat` spawning helpers (`prepareCommandInvocation`, `resolveWindowsExecutable`, `spawnSyncCommand`, `WIN32_DEFAULT_PATHEXT`) for Cmoniq tools.

### Documentation

- Document the shared Windows `.cmd` spawn-command helpers in `README.md` and `llms.txt`.

## 0.9.0 - 2026-12-28

### Added

- `serviceOwner` on a tool entry of the tools registry names who starts, restarts and stops the service of the tool: the tool itself, or a systemd user unit. `uiServiceOwner` holds the same for a web page that is a second service of the tool. `readCmoniqServiceOwner`, `setCmoniqServiceOwner` and `supervisorCommand` read it, write it and give the command to run.
- `resolveRegisteredToolUiBase`, `buildToolUiLink` and `formatToolUiMarkdownLink` build checked links into the web page of a registered tool.

### Documentation

- Describe the service owner and the link functions in the README.

## 0.8.2 - 2026-12-28

### Changed

- The tools registry and the discovery of tool interfaces carry an optional short local address (`uiProxyUrl`, `http://<tool>.localhost`); `prettyToolSlug` and `formatPrettyLocalUrl` build it. (SRQ-CFG-012)

## 0.8.1 - 2026-12-28

### Fixed

- Preserve unknown top-level keys in `cmoniq-tools.json` across read/write round trips for forward compatibility, while omitting top-level `__proto__`.

### Documentation

- Document top-level unknown-key preservation in the tools registry reference.

## 0.8.0 - 2026-12-27

### Added

- Add validated per-tool loopback UI metadata helpers (`setCmoniqToolUi`, `clearCmoniqToolUi`, `readCmoniqToolUi`, `validateToolUi`, `validatePresentToolUi`, `CmoniqToolUi`) in `cmoniq-tools.json`.
- Add live loopback UI discovery cache (`createCmoniqUiDiscoveryCache`) and running-service UI registration/launch reuse helpers (`registerRunningToolUi`) for local cockpit UIs.

### Documentation

- Document the shared UI discovery, metadata, and launch reuse helpers in `README.md` and `llms.txt`.

## 0.7.0 - 2026-12-26

### added

- add subagent kind to neutral agent permission vocabulary (SRQ-CFG-006)
- add validated uiUrl cockpit discovery to tools registry (SRQ-CFG-004)

### Documentation

- document subagent permission kind (SRQ-CFG-006)

## 0.6.0 - 2026-12-26

### Added

- Add structured per-tool operational `paused` metadata helpers (`readCmoniqToolPause`, `setCmoniqToolPause`, `clearCmoniqToolPause`, `validateToolPause`, `validatePresentToolPause`, and `CmoniqToolPause`) in `cmoniq-tools.json` without affecting runtime enablement.
- Export `isValidIso8601WithTimezone` for strict calendar-valid ISO-8601 timestamp validation with required timezone designators.

### Documentation

- Document the per-tool `paused` registry schema, helpers, validation refusals, and `isValidIso8601WithTimezone` in `README.md` and `llms.txt`.

## 0.5.0 - 2026-12-23

### Added

- Add opt-in telemetry configuration (`telemetry`), 3-day local usage rollups with pre-idle prediction, zero-PII daily pulse and feedback senders, shared CLI handlers, and fail-open lifecycle helpers (`telemetry-lifecycle`).
- Validate the optional boolean `alwaysLoad` field in `mcpServer.ideOverrides`.

### Documentation

- Document the opt-in telemetry schema, local usage state, zero-PII pulse and feedback senders, and shared CLI handlers in `README.md` and `llms.txt`.

## 0.4.1 - 2026-12-23

### Fixed

- Reject invalid tool registry entries consistently on writes using the same validation rules enforced on reads, and centralize tilde (`~`) home-directory resolution in a single helper.

### Documentation

- Document all exported path helpers, JSON refusal behaviors, and local MCP server declarations across `README.md` and `llms.txt`.

## 0.4.0 - 2026-12-22

### Added

- Add declarative `mcpServer` registry schema and validation helpers for Cmoniq tools in `cmoniq-tools.json`.

### Changed

- Relicense `@cmoniq/cmoniq-config` from FSL-1.1-ALv2 to Apache-2.0, update package `homepage` to `https://cmoniq.eu/#tools`, and add thin GitHub Actions CI workflow and live npm/CI badges.

### Documentation

- Document the declarative `mcpServer` schema in `README.md` and `llms.txt`.

## 0.3.0 - 2026-12-22

### Added

- Add global (`enabled`), per-IDE (`ides.<ide>.enabled`), per-tool (`tools.<tool>.enabled`), and per-tool-per-IDE (`tools.<tool>.ides.<ide>`) runtime toggle fields to `cmoniq-tools.json`, with strict boolean validation in `readCmoniqToolsRegistry` and `writeCmoniqToolsRegistry`.
- Export `CMONIQ_DISABLED_ENV`, `isCmoniqToolEnabledForIde`, `CmoniqIdeToggle`, and `CmoniqToolEnablementQuery` to evaluate combined environment (`CMONIQ_DISABLED=1`) and manifest runtime toggles.

### Documentation

- Document runtime off-switch and per-IDE toggle fields, precedence order, and `isCmoniqToolEnabledForIde` in `README.md` and `llms.txt`.

## 0.2.2 - 2026-12-22

### Changed

- ship verbatim FSL-1.1-ALv2 LICENSE, align Node >=22 engines, and add GitHub Actions OIDC publish workflow (SRQ-HRN-116, SRQ-HRN-117)

## 0.2.1 - 2026-12-22

### Fixed

- Stage TypeScript build output and swap compiled files into `dist/` atomically during rebuilds so concurrent readers never observe missing modules.

## 0.2.0 - 2026-12-20

### Added

- Neutral agent-permission vocabulary and `agentPermissions` field on tool entries in `cmoniq-tools.json`.

### Changed

- Refusals on unreadable or malformed JSON configuration files now name the file, exact parser cause, and corrective action; XDG path resolution follows `HOME` from the environment.

### Fixed

- Recursively strip `__proto__` keys at every nesting depth when reading and merging JSON configs.
- Refuse tool registry files that omit a numeric `version` instead of silently accepting them.

### Documentation

- Documented all exported APIs, refusal messages, `__proto__` stripping, agent permissions, and tool entry metadata in `README.md`.
