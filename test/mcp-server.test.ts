import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  readCmoniqMcpServer,
  readCmoniqToolsRegistry,
  upsertCmoniqToolEntry,
  writeCmoniqToolsRegistry,
  type CmoniqMcpServer,
} from "../src/index.js"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-mcp-server-"))
}

test("valid mcpServer declarations round-trip cleanly and preserve unknown fields", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const rattorneyMcp: CmoniqMcpServer = {
      command: "rattorney",
      args: ["mcp"],
      ideOverrides: {
        "claude-code": {
          alwaysLoad: true,
        },
        codex: {
          args: ["mcp", "--require-session"],
          enabledTools: ["read_request", "validate_request"],
          approvalMode: "approve",
          customOverride: "kept",
        },
      },
      customTop: 42,
    }
    const rizzMcp: CmoniqMcpServer = {
      command: "rizzstructions",
      args: ["mcp"],
      onlyWhenAbsent: ["rattorney"],
    }

    upsertCmoniqToolEntry(path, "rattorney", {
      package: "@cmoniq/cmoniq-rattorney",
      mcpServer: rattorneyMcp,
    })
    upsertCmoniqToolEntry(path, "rizzstructions", {
      package: "@cmoniq/cmoniq-rizzstructions",
      mcpServer: rizzMcp,
    })

    const registry = readCmoniqToolsRegistry(path)
    assert.deepEqual(registry.tools["rattorney"]?.mcpServer, rattorneyMcp)
    assert.deepEqual(registry.tools["rizzstructions"]?.mcpServer, rizzMcp)
    assert.equal(readCmoniqMcpServer(undefined, "absent"), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("malformed mcpServer declarations are refused loudly without mutating the registry", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const cases: Array<{ mcpServer: unknown; pattern: RegExp }> = [
      { mcpServer: "rattorney", pattern: /instead of an object/ },
      { mcpServer: {}, pattern: /instead of a non-empty command string/ },
      { mcpServer: { command: "   " }, pattern: /empty command/ },
      { mcpServer: { command: "rattorney", args: "mcp" }, pattern: /"args" field.*instead of a list of strings/ },
      { mcpServer: { command: "rattorney", args: [123] }, pattern: /item 1 of "args".*instead of a string/ },
      { mcpServer: { command: "rizzstructions", onlyWhenAbsent: "rattorney" }, pattern: /"onlyWhenAbsent" field.*instead of a list/ },
      { mcpServer: { command: "rizzstructions", onlyWhenAbsent: [""] }, pattern: /item 1 of "onlyWhenAbsent".*empty string/ },
      { mcpServer: { command: "rattorney", ideOverrides: [] }, pattern: /"ideOverrides" field.*instead of an object/ },
      { mcpServer: { command: "rattorney", ideOverrides: { codex: "bad" } }, pattern: /ideOverrides\.codex.*instead of an object/ },
      { mcpServer: { command: "rattorney", ideOverrides: { codex: { command: "" } } }, pattern: /"command" field of ideOverrides\.codex.*empty string/ },
      { mcpServer: { command: "rattorney", ideOverrides: { codex: { args: [null] } } }, pattern: /item 1 of "args" in ideOverrides\.codex/ },
      { mcpServer: { command: "rattorney", ideOverrides: { codex: { enabledTools: [""] } } }, pattern: /item 1 of "enabledTools" in ideOverrides\.codex.*empty string/ },
      { mcpServer: { command: "rattorney", ideOverrides: { codex: { approvalMode: 5 } } }, pattern: /"approvalMode" field of ideOverrides\.codex/ },
      { mcpServer: { command: "rattorney", ideOverrides: { "claude-code": { alwaysLoad: "yes" } } }, pattern: /"alwaysLoad" field of ideOverrides\.claude-code.*instead of a boolean/ },
    ]

    for (const { mcpServer, pattern } of cases) {
      const content = JSON.stringify({ version: 1, tools: { broken: { mcpServer } } })
      writeFileSync(path, content, "utf8")
      assert.throws(() => readCmoniqToolsRegistry(path), pattern)
      assert.equal(readFileSync(path, "utf8"), content)
    }

    assert.throws(
      () =>
        writeCmoniqToolsRegistry(path, {
          version: 1,
          tools: { broken: { mcpServer: { command: "" } } },
        }),
      /empty command/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
