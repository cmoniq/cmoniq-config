---
title: "PRQ-CFG-002 — The tools installed on a machine share one registry without overwriting any other Cmoniq tool's registry entry"
sidebar_position: 2
description: "Every Cmoniq tool registered in the machine tools registry reads the whole tools registry and writes or updates only the Cmoniq tool's own registry entry, preserving every other Cmoniq tool's registry entry and every unknown field."
draft_state: ai-generated
---

# PRQ-CFG-002 — The tools installed on a machine share one registry without overwriting any other Cmoniq tool's registry entry

> **Vision:** [VIS-CFG-001](../vision/VIS-CFG-001-safe-uniform-json-configuration-and-tool-registry.md)

## Statement

Every Cmoniq tool registered in the machine tools registry shall read the machine tools registry and write or update only the Cmoniq tool's own registry entry, preserving every other Cmoniq tool's registry entry and every unknown field unchanged.

## Rationale

Multiple Cmoniq tools (`rattorney`, `rizzstructions`, `squirrelevant`, `tracehound`, `rizzler`) share one machine tools registry to discover the hooks, the config files, and the skills of every sibling Cmoniq tool. A Cmoniq tool that clobbers another Cmoniq tool's registry entry or drops the fields a newer version added breaks every other Cmoniq tool of the machine.

## Scope

**In scope:** resolving the shared machine tools registry path, reading the whole tools registry or the registry entry of one Cmoniq tool, and atomically writing or updating one Cmoniq tool's registry entry while preserving every unknown field on the round trip.

**Deferred:** field-history tracking and developer nudges/warnings for cross-tool version mismatches and schema incompatibilities (the distinction between historical/retired fields, newer-version fields, and unknown fields; tracked in deferred task `t-538982`).

**Absolute prohibition:** cmoniq-config never overwrites or deletes any other Cmoniq tool's registry entry when writing or updating one Cmoniq tool's registry entry, and never replaces an existing unreadable or malformed tools registry with an empty tools registry.

**Not in scope:** tool-specific skill governance or lifecycle orchestration (`rizzler`, `rizzstructions`).

## Success evidence

`test/tools-registry.test.ts` verifies that writing or updating one Cmoniq tool preserves every other Cmoniq tool's registry entry and every unknown field, that the tools registry is written as two-space-indented JSON, and that an unreadable or malformed tools registry is refused with an error naming the file, the cause, and the way out, without overwriting the file. `test/tools-toggles.test.ts`, `test/agent-permissions.test.ts`, and `test/mcp-server.test.ts` verify that the runtime toggles, the permissions, and the local MCP server declaration of a registry entry survive the round trip and are refused when they are malformed.

See [UC-CFG-002](../use-cases/UC-CFG-002-register-update-or-inspect-a-cmoniq-tool-in-the-machines-tools-registry.md).
