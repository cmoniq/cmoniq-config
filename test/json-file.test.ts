import assert from "node:assert/strict"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { JsonConfigError, readJsonFile } from "../src/index.js"

/** A folder of its own for a test: the configs of the machine are never touched. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-json-file-"))
}

test("a JSON file is read as the parser reads it, the __proto__ key included", () => {
  const dir = scratch()
  try {
    const path = join(dir, "config.json")
    writeFileSync(path, '{"__proto__": {"polluted": true}, "kept": 1}', "utf8")
    const read = readJsonFile(path)
    // The reader of the registry keeps the key: the name of a tool is data and not a key of a config.
    assert.equal(Object.hasOwn(read, "__proto__"), true)
    assert.equal(read["kept"], 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the refusal of a JSON file carries the file, the cause and the value", () => {
  const dir = scratch()
  try {
    const missing = join(dir, "missing.json")
    assert.throws(() => readJsonFile(missing), (error: JsonConfigError) => {
      assert.equal(error.name, "JsonConfigError")
      assert.equal(error.path, missing)
      assert.equal(error.kind, "missing")
      assert.equal(error.value, undefined)
      return true
    })

    const locked = join(dir, "locked.json")
    writeFileSync(locked, "{}", "utf8")
    chmodSync(locked, 0o000)
    assert.throws(() => readJsonFile(locked), (error: JsonConfigError) => {
      assert.equal(error.path, locked)
      assert.equal(error.kind, "unreadable")
      assert.equal(error.value, undefined)
      return true
    })

    const broken = join(dir, "broken.json")
    writeFileSync(broken, "{ not json", "utf8")
    assert.throws(() => readJsonFile(broken), (error: JsonConfigError) => {
      assert.equal(error.path, broken)
      assert.equal(error.kind, "not-json")
      assert.equal(error.value, undefined)
      return true
    })

    const list = join(dir, "list.json")
    writeFileSync(list, JSON.stringify(["a"]), "utf8")
    assert.throws(() => readJsonFile(list), (error: JsonConfigError) => {
      assert.equal(error.path, list)
      assert.equal(error.kind, "not-object")
      assert.deepEqual(error.value, ["a"])
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
