---
title: "PRQ-CFG-001 — Every Cmoniq tool reads and writes its configuration through one pure-JSON layer that never fails silently"
sidebar_position: 1
description: "Every configuration file read or written through cmoniq-config is plain JSON with zero runtime dependencies, atomic writes, recursive merging, and explicit refusals."
draft_state: ai-generated
---

# PRQ-CFG-001 — Every Cmoniq tool reads and writes its configuration through one pure-JSON layer that never fails silently

> **Vision:** [VIS-CFG-001](../vision/VIS-CFG-001-safe-uniform-json-configuration-and-tool-registry.md)

## Statement

Every configuration file read or written through cmoniq-config shall be plain JSON with zero runtime dependencies, atomic writes, recursive plain-object merging, and explicit refusals whenever a file cannot be read or written.

## Rationale

Before cmoniq-config, each Cmoniq tool implemented its own config parser, XDG path helper, and partial-write logic — leading to subtle discrepancies when merging defaults with user overrides or when a broken config silently fell back to an empty object. Centralizing config I/O in one zero-dependency JSON library ensures every tool behaves identically and fails loudly on malformed configs.

## Scope

**In scope:** reading single or merged JSON object configs, atomic JSON writes, XDG config/state/cache root resolution, and leading-tilde expansion.

**Absolute prohibition:** cmoniq-config never silently falls back to an empty config when a named config file is missing, unreadable, or invalid JSON, and never writes a half-written config file directly onto an existing target file.

**Not in scope:** TOML or YAML parsing; tool-specific config schemas or CLI subcommands; secret storage (`lockodile`).

## Success evidence

Cmoniq tools import `@cmoniq/cmoniq-config` for JSON config I/O and XDG paths with zero runtime dependencies, and `test/json-config.test.ts` and `test/xdg-paths.test.ts` pass.

See [UC-CFG-001](../use-cases/UC-CFG-001-read-and-recursively-merge-plain-json-configuration-and-update-it-atomically-with-explicit-refusals.md).
