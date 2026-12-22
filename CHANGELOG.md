# Changelog

All notable changes to `@cmoniq/cmoniq-config` are documented in this file.

## 0.2.2 - 2026-12-22

### changed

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
