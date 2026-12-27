import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  clearCmoniqToolUi,
  readCmoniqToolUis,
  readCmoniqToolsRegistry,
  readCmoniqUiUrls,
  setCmoniqToolUi,
  upsertCmoniqToolEntry,
  validateToolUiHealthPath,
  validateToolUiLabel,
  validateToolUiUrl,
} from "../src/index.js"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-ui-url-"))
}

test("readCmoniqUiUrls returns normalized http(s) cockpit URLs and ignores tools without uiUrl", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    assert.deepEqual(readCmoniqUiUrls(path), {})

    upsertCmoniqToolEntry(path, "reqcoon", { uiUrl: "http://127.0.0.1:4173/" })
    upsertCmoniqToolEntry(path, "rizzstructions", { uiUrl: "http://127.0.0.1:4174" })
    upsertCmoniqToolEntry(path, "rattorney", { uiUrl: " https://tasks.example.test/// " })
    upsertCmoniqToolEntry(path, "quotapus", { enabled: true })

    assert.deepEqual(readCmoniqUiUrls(path), {
      reqcoon: "http://127.0.0.1:4173",
      rizzstructions: "http://127.0.0.1:4174",
      rattorney: "https://tasks.example.test",
    })
    assert.equal(readCmoniqToolsRegistry(path).tools["reqcoon"]?.uiUrl, "http://127.0.0.1:4173/")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("setCmoniqToolUi, readCmoniqToolUis, and clearCmoniqToolUi preserve sibling fields and respect enabled/excludeTool", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    upsertCmoniqToolEntry(path, "rattorney", {
      package: "@cmoniq/cmoniq-rattorney",
      enabled: true,
      customField: "keep-me",
    })
    setCmoniqToolUi(path, "rattorney", {
      uiUrl: "http://127.0.0.1:4175/",
      uiLabel: "Rattorney",
      uiHealthPath: "/healthz",
    })
    setCmoniqToolUi(path, "reqcoon", {
      uiUrl: "http://127.0.0.1:4173",
      uiLabel: "Reqcoon Cockpit",
      uiHealthPath: "/healthz",
      package: "@cmoniq/cmoniq-reqcoon",
    })
    upsertCmoniqToolEntry(path, "disabled-ui", {
      enabled: false,
      uiUrl: "http://127.0.0.1:4199",
      uiLabel: "Disabled",
    })

    const saved = readCmoniqToolsRegistry(path)
    assert.equal(saved.tools["rattorney"]?.["customField"], "keep-me")
    assert.equal(saved.tools["rattorney"]?.package, "@cmoniq/cmoniq-rattorney")
    assert.equal(saved.tools["rattorney"]?.uiUrl, "http://127.0.0.1:4175")
    assert.equal(saved.tools["rattorney"]?.uiLabel, "Rattorney")
    assert.equal(saved.tools["rattorney"]?.uiHealthPath, "/healthz")

    assert.deepEqual(readCmoniqToolUis(path, { excludeTool: "rattorney" }), [
      {
        tool: "reqcoon",
        url: "http://127.0.0.1:4173",
        label: "Reqcoon Cockpit",
        healthPath: "/healthz",
      },
    ])
    assert.equal(readCmoniqToolUis(path, { includeDisabled: true }).length, 3)

    // onlyIfUrlMatches skips clearing when another URL is registered.
    assert.equal(clearCmoniqToolUi(path, "rattorney", { onlyIfUrlMatches: "http://127.0.0.1:9999" }), false)
    assert.equal(readCmoniqToolsRegistry(path).tools["rattorney"]?.uiUrl, "http://127.0.0.1:4175")

    assert.equal(clearCmoniqToolUi(path, "rattorney", { onlyIfUrlMatches: "http://127.0.0.1:4175/" }), true)
    const afterClear = readCmoniqToolsRegistry(path)
    assert.equal(afterClear.tools["rattorney"]?.uiUrl, undefined)
    assert.equal(afterClear.tools["rattorney"]?.uiLabel, undefined)
    assert.equal(afterClear.tools["rattorney"]?.uiHealthPath, undefined)
    assert.equal(afterClear.tools["rattorney"]?.["customField"], "keep-me")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("uiUrl, uiLabel, and uiHealthPath validation refuses malformed values loudly", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    assert.equal(validateToolUiUrl(undefined, "test"), undefined)
    assert.equal(validateToolUiLabel(undefined, "test"), undefined)
    assert.equal(validateToolUiHealthPath(undefined, "test"), undefined)

    assert.throws(() => validateToolUiUrl("", "test"), /instead of an http\(s\) uiUrl/)
    assert.throws(() => validateToolUiUrl(4175, "test"), /instead of an http\(s\) uiUrl/)
    assert.throws(() => validateToolUiUrl("not a url", "test"), /unreadable uiUrl/)
    assert.throws(() => validateToolUiUrl("javascript:alert(1)", "test"), /unsupported protocol/)
    assert.throws(() => validateToolUiUrl("file:///etc/passwd", "test"), /unsupported protocol/)

    assert.throws(() => validateToolUiLabel("   ", "test"), /non-empty uiLabel/)
    assert.throws(() => validateToolUiLabel(123, "test"), /non-empty uiLabel/)

    assert.throws(() => validateToolUiHealthPath("healthz", "test"), /single-leading-slash/)
    assert.throws(() => validateToolUiHealthPath("//evil.test/healthz", "test"), /single-leading-slash/)
    assert.throws(() => validateToolUiHealthPath("/health z", "test"), /single-leading-slash/)
    assert.throws(() => validateToolUiHealthPath(42, "test"), /uiHealthPath/)

    assert.throws(
      () => upsertCmoniqToolEntry(path, "rattorney", { uiUrl: "javascript:alert(1)" }),
      /unsupported protocol/,
    )

    writeFileSync(
      path,
      JSON.stringify({ version: 1, tools: { bad: { uiUrl: "ftp://example.test" } } }),
      "utf8",
    )
    assert.throws(() => readCmoniqToolsRegistry(path), /unsupported protocol/)

    writeFileSync(
      path,
      JSON.stringify({ version: 1, tools: { bad: { uiUrl: "http://127.0.0.1:4175", uiHealthPath: "no-slash" } } }),
      "utf8",
    )
    assert.throws(() => readCmoniqToolsRegistry(path), /single-leading-slash/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
