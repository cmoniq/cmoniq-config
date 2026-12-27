---
title: "UC-CFG-002 — Register, update, or inspect a Cmoniq tool in the machine's tools registry"
sidebar_position: 2
description: "Resolve the tools registry path, inspect the registry entries of the installed Cmoniq tools, and write or update one Cmoniq tool's registry entry without clobbering the registry entries of the other Cmoniq tools."
draft_state: ai-generated
---

# UC-CFG-002 — Register, update, or inspect a Cmoniq tool in the machine's tools registry

> **Status:** Implemented.
>
> **Required by:** [PRQ-CFG-002](../intent/PRQ-CFG-002-the-tools-installed-on-a-machine-share-one-registry-without-overwriting-any-other-cmoniq-tools-registry-entry.md)

- **Primary actor:** the developer. **Supporting actor:** a Cmoniq tool importing `@cmoniq/cmoniq-config`.
- **Story:** The developer runs a Cmoniq tool's installer on a machine where `rattorney` and `rizzstructions` are already registered. The installer writes or updates the installing Cmoniq tool's own registry entry through cmoniq-config; cmoniq-config reads the existing tools registry, updates only the installing Cmoniq tool's registry entry, keeps the registry entries of `rattorney` and `rizzstructions` and every unknown field untouched, and writes the file atomically.
- **Trigger:** a Cmoniq tool installs, updates, or inspects the installed sibling Cmoniq tools on the machine.
- **Preconditions:** none (works even when `cmoniq-tools.json` does not exist yet).
- **Basic flow:**
  1. The Cmoniq tool resolves the registry path via `cmoniqToolsPath`.
  2. For inspection of the whole tools registry, the Cmoniq tool calls `readCmoniqToolsRegistry`; cmoniq-config returns the version, the runtime toggles of the machine, and the registry entry of every Cmoniq tool, or an empty version-1 registry when the tools registry file does not exist.
  3. For inspection of one Cmoniq tool, the Cmoniq tool calls `readCmoniqToolEntry`; cmoniq-config returns the registry entry of the named Cmoniq tool, `undefined` when the tools registry holds no registry entry for the named Cmoniq tool, and `undefined` when the tools registry file does not exist.
  4. For registration or update, the Cmoniq tool calls `upsertCmoniqToolEntry`; cmoniq-config writes or updates only the named Cmoniq tool's registry entry and writes the tools registry atomically.
  5. The registry entry of the named Cmoniq tool keeps the permissions the tool asks for, the runtime toggles of the tool, and the declaration of its local MCP server; cmoniq-config reads each of them, refuses a value that is not the vocabulary or the declaration, and keeps every unknown field.
  6. For the decision whether the Cmoniq runtime of the named Cmoniq tool runs in an IDE, the Cmoniq tool calls `isCmoniqToolEnabledForIde`; cmoniq-config answers with the environment switch, the global switch, the per-IDE switch, the per-tool switch, and the per-tool-per-IDE switch.
- **Alternative flows:**
  - 2a / 3a / 4a. The tools registry file is unreadable JSON, lacks a `tools` object, holds a tool entry that is not an object, or holds a missing or non-numeric `version` → cmoniq-config refuses with an error naming the file, the cause, and the way out, without overwriting the file.
  - 4b. The registry that cmoniq-config writes holds a missing or non-numeric `version` or no `tools` object → cmoniq-config refuses the write, so that the write never leaves behind a file that its own read would refuse.
  - 5a. The permissions of the tool are not the vocabulary, or the MCP server declaration of the tool is malformed → cmoniq-config refuses with an error naming the place the value came from, the cause, and the way out, without overwriting the file.
- **Postconditions:** only the registry entry of the named Cmoniq tool changed; every other Cmoniq tool's registry entry and every unknown field remain intact.
- **Acceptance criteria:** `test/tools-registry.test.ts` covers the missing tools registry (empty version 1), the unreadable or malformed tools registry refusal with an error naming the file, the cause, and the way out, the refusal for a tool entry that is not an object, the refusal for a missing or non-numeric `version`, the refusal of the write for a registry that the read would refuse, the answer of every registry API for a present entry, an absent entry, and a missing tools registry, the single-entry write/update isolation, and the two-space-indented JSON of the written tools registry; `test/tools-toggles.test.ts` covers the runtime toggles and their evaluation; `test/agent-permissions.test.ts` covers the permissions of a tool; `test/mcp-server.test.ts` covers the MCP server declaration of a tool.

Covered by SRQ-CFG-003, SRQ-CFG-004, SRQ-CFG-005, SRQ-CFG-006, SRQ-CFG-007, SRQ-CFG-008, SRQ-CFG-009, SRQ-CFG-010, and SRQ-CFG-011 in [the system requirements](../system-requirements/cmoniq-config.md).
