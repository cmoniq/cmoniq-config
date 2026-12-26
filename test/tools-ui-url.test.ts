import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  readCmoniqToolsRegistry,
  readCmoniqUiUrls,
  upsertCmoniqToolEntry,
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

test("uiUrl validation refuses malformed URLs, empty strings, and non-http(s) schemes", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    assert.equal(validateToolUiUrl(undefined, "test"), undefined)
    assert.throws(() => validateToolUiUrl("", "test"), /instead of an http\(s\) uiUrl/)
    assert.throws(() => validateToolUiUrl(4175, "test"), /instead of an http\(s\) uiUrl/)
    assert.throws(() => validateToolUiUrl("not a url", "test"), /unreadable uiUrl/)
    assert.throws(() => validateToolUiUrl("javascript:alert(1)", "test"), /unsupported protocol/)
    assert.throws(() => validateToolUiUrl("file:///etc/passwd", "test"), /unsupported protocol/)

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
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
