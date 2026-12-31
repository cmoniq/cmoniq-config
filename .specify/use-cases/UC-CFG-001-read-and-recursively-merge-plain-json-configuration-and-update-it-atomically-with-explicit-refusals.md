---
title: "UC-CFG-001 — Read and recursively merge plain JSON configuration, and update it atomically with explicit refusals"
sidebar_position: 1
description: "A Cmoniq tool reads and recursively merges plain JSON configuration and writes its updates atomically, with explicit refusals."
draft_state: ai-generated
---

# UC-CFG-001 — Read and recursively merge plain JSON configuration, and update it atomically with explicit refusals

> **Status:** Implemented.
>
> **Required by:** [PRQ-CFG-001](../intent/PRQ-CFG-001-every-cmoniq-tool-reads-and-writes-its-configuration-through-one-pure-json-layer.md)

- **Governing behavior:** WHEN a Cmoniq tool importing `@cmoniq/cmoniq-config` loads or saves its JSON configuration or resolves an XDG path, the Cmoniq tool shall use cmoniq-config to resolve paths, read or merge JSON configuration files, and write configuration updates atomically. WHEN a Cmoniq tool reads or merges JSON configuration through cmoniq-config, cmoniq-config shall return a plain JSON object according to the merge rules or explicitly refuse invalid input; WHEN a Cmoniq tool updates JSON configuration through cmoniq-config, cmoniq-config shall write the update atomically.
- **Primary actor:** a Cmoniq tool importing `@cmoniq/cmoniq-config`. **Supporting actor:** the developer.
- **Story:** The developer overrides one nested setting in the user `config.json` of the Cmoniq tool. The Cmoniq tool calls `readMergedJsonConfigs` over shipped defaults and user overrides; sibling defaults in the same nested object survive intact, and when the Cmoniq tool saves an updated setting via `writeJsonConfigAtomic`, concurrent readers never see a half-written file.
- **Trigger:** a Cmoniq tool loads or saves its JSON configuration or resolves an XDG path.
- **Preconditions:** none.
- **Basic flow:**
  1. The Cmoniq tool resolves its config, state, cache, or data path through cmoniq-config's XDG and tilde helpers.
  2. The Cmoniq tool reads or merges JSON config files through cmoniq-config; cmoniq-config returns a plain JSON object without any key named `__proto__`, at every depth.
  3. When persisting changes, the Cmoniq tool calls `writeJsonConfigAtomic`; cmoniq-config writes a sibling temp file and renames it onto the target path.
- **Alternative flows:**
  - 2a. IF any supplied named file is missing, unreadable, invalid JSON, or not a plain JSON object, THEN cmoniq-config shall refuse the call with an error that names the offending file, identifies the applicable cause, and states the corresponding action: provide the named file, make the named file readable, correct the JSON syntax of the named file, or replace the content of the named file with a plain JSON object.
  - 3a. IF a value cannot be serialized to JSON, or a target directory or target file cannot be written, THEN cmoniq-config shall remove every temporary file it created for the write and shall refuse the call with an error that names the target path, distinguishes the serialization failure from the directory-creation failure and the file-write failure, and states the corresponding action: provide a JSON-serializable value, create the target directory, or make the target path writable.
- **Postconditions:** valid configs are read with nested defaults intact and written atomically; invalid configs are refused without silent fallback.
- **Acceptance criteria:** `test/json-config.test.ts`, `test/json-file.test.ts`, and `test/xdg-paths.test.ts` cover single-file reads, the order of the defaults and the named files, recursive deep merges, the omission of `__proto__` keys at every depth, atomic writes, the refusals for a missing file, an unreadable file, invalid JSON, a file that holds no plain JSON object, a value that JSON cannot hold, and an unwritable target, the `path`, the `kind`, and the `value` that a refusal of a file carries, XDG env overrides/fallbacks for the four roots, and tilde expansion.

Covered by SRQ-CFG-001, SRQ-CFG-002, SRQ-CFG-003, and SRQ-CFG-014 in [the system requirements](../system-requirements/cmoniq-config.md).
