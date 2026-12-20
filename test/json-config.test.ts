import assert from "node:assert/strict"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { readJsonConfig, readMergedJsonConfigs, writeJsonConfigAtomic } from "../src/index.js"

/** A folder of its own for a test: the configs of the machine are never touched. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-config-"))
}

test("a config file that holds an object is read as it is", () => {
  const dir = scratch()
  try {
    const path = join(dir, "config.json")
    writeFileSync(path, JSON.stringify({ version: 1, tools: { a: { package: "@cmoniq/a" } } }), "utf8")
    assert.deepEqual(readJsonConfig(path), {
      version: 1,
      tools: { a: { package: "@cmoniq/a" } },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file that is not there is a refusal that names the file and the way out", () => {
  const dir = scratch()
  try {
    const path = join(dir, "missing.json")
    assert.throws(() => readJsonConfig(path), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*missing\.json does not exist\./)
      assert.match(error.message, /Create the file, or point the caller at a file that exists\./)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file that cannot be read is a refusal that names the file and the way out", () => {
  const dir = scratch()
  try {
    const path = join(dir, "locked.json")
    writeFileSync(path, "{}", "utf8")
    chmodSync(path, 0o000)
    assert.throws(() => readJsonConfig(path), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*locked\.json cannot be read:/)
      assert.match(error.message, /Make the file readable, or point the caller at a file that can be read\./)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file that holds no JSON is a refusal that names the file", () => {
  const dir = scratch()
  try {
    const path = join(dir, "broken.json")
    writeFileSync(path, "{ not json", "utf8")
    assert.throws(() => readJsonConfig(path), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*broken\.json is not readable JSON/)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file that holds no JSON names the content the parser refused", () => {
  const dir = scratch()
  try {
    const path = join(dir, "broken.json")
    writeFileSync(path, "{ not json", "utf8")
    assert.throws(() => readJsonConfig(path), (error: Error) => {
      assert.match(error.message, /The file holds[^:]*: \{ not json/)
      assert.match(error.message, /Fix the JSON in .*broken\.json/)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file that holds no object is a refusal that names the file and the way out", () => {
  const dir = scratch()
  try {
    const path = join(dir, "list.json")
    writeFileSync(path, JSON.stringify(["a", "b"]), "utf8")
    assert.throws(() => readJsonConfig(path), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*list\.json holds an array instead of a JSON object\./)
      assert.match(error.message, /Fix the content of .*list\.json, or point the caller at a file that holds a JSON object\./)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("merged configs take the later file over the earlier one and the defaults", () => {
  const dir = scratch()
  try {
    const base = join(dir, "base.json")
    const user = join(dir, "user.json")
    writeFileSync(base, JSON.stringify({ port: 1, host: "localhost" }), "utf8")
    writeFileSync(user, JSON.stringify({ port: 2 }), "utf8")
    assert.deepEqual(readMergedJsonConfigs([base, user], { extra: true }), {
      extra: true,
      port: 2,
      host: "localhost",
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("merged configs deep-merge nested plain objects while replacing arrays and primitives", () => {
  const dir = scratch()
  try {
    const base = join(dir, "base.json")
    const user = join(dir, "user.json")
    const defaults = {
      features: { requests: true, tasks: true, worktrees: false },
      storage: { backend: "sqlite", remote: { timeoutMs: 5000, retries: 2 } },
      tags: ["default"],
    }
    writeFileSync(
      base,
      JSON.stringify({
        features: { worktrees: true },
        storage: { remote: { retries: 4 } },
        tags: ["base"],
      }),
      "utf8",
    )
    writeFileSync(
      user,
      JSON.stringify({
        features: { tasks: false },
        storage: { backend: "remote" },
      }),
      "utf8",
    )
    assert.deepEqual(readMergedJsonConfigs([base, user], defaults), {
      features: { requests: true, tasks: false, worktrees: true },
      storage: { backend: "remote", remote: { timeoutMs: 5000, retries: 4 } },
      tags: ["base"],
    })
    assert.deepEqual(defaults.features, { requests: true, tasks: true, worktrees: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file and merged configs omit the __proto__ key", () => {
  const dir = scratch()
  try {
    const path = join(dir, "config.json")
    writeFileSync(path, '{"__proto__": {"polluted": true}, "kept": 1}', "utf8")
    const single = readJsonConfig(path)
    assert.deepEqual(single, { kept: 1 })
    assert.equal(Object.hasOwn(single, "__proto__"), false)

    const defaults = JSON.parse('{"__proto__": {"polluted": true}, "default": 2}') as Record<string, unknown>
    const merged = readMergedJsonConfigs([path], defaults)
    assert.deepEqual(merged, { default: 2, kept: 1 })
    assert.equal(Object.hasOwn(merged, "__proto__"), false)
    assert.equal(({} as Record<string, unknown>)["polluted"], undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file and merged configs omit the __proto__ key at every depth", () => {
  const dir = scratch()
  try {
    const path = join(dir, "config.json")
    writeFileSync(
      path,
      '{"nested": {"__proto__": {"polluted": true}, "kept": 1}, "list": [{"__proto__": {"polluted": true}, "kept": 2}]}',
      "utf8",
    )
    const single = readJsonConfig(path)
    assert.deepEqual(single, { nested: { kept: 1 }, list: [{ kept: 2 }] })
    assert.equal(Object.hasOwn(single["nested"] as object, "__proto__"), false)
    assert.equal(Object.hasOwn((single["list"] as Record<string, unknown>[])[0], "__proto__"), false)

    const merged = readMergedJsonConfigs([path], { nested: { other: 3 } })
    assert.deepEqual(merged, { nested: { other: 3, kept: 1 }, list: [{ kept: 2 }] })
    assert.equal(Object.hasOwn(merged["nested"] as object, "__proto__"), false)
    assert.equal(({} as Record<string, unknown>)["polluted"], undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a merged read refuses a file of the list and names it", () => {
  const dir = scratch()
  try {
    const good = join(dir, "good.json")
    writeFileSync(good, JSON.stringify({ port: 1 }), "utf8")
    assert.throws(() => readMergedJsonConfigs([good, join(dir, "missing.json")]), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*missing\.json does not exist\./)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file is written in one step and leaves no temporary file behind", () => {
  const dir = scratch()
  try {
    const path = join(dir, "nested", "config.json")
    assert.equal(writeJsonConfigAtomic(path, { version: 1 }), path)
    assert.equal(readFileSync(path, "utf8"), '{\n  "version": 1\n}\n')
    assert.equal(existsSync(path), true)
    assert.deepEqual(readdirSync(join(dir, "nested")), ["config.json"])

    writeJsonConfigAtomic(path, { version: 2 })
    assert.deepEqual(readJsonConfig(path), { version: 2 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a value that JSON cannot hold is a refusal that names the file", () => {
  const dir = scratch()
  try {
    const path = join(dir, "config.json")
    const cyclic: Record<string, unknown> = {}
    cyclic["self"] = cyclic
    assert.throws(() => writeJsonConfigAtomic(path, cyclic), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*config\.json cannot hold the given value as JSON/)
      assert.match(error.message, /Give a value that JSON can hold/)
      return true
    })
    assert.throws(() => writeJsonConfigAtomic(path, undefined), (error: Error) => {
      assert.match(error.message, /cannot hold the given value as JSON/)
      assert.match(error.message, /the value is undefined/)
      return true
    })
    assert.equal(existsSync(path), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a target that cannot be written is a refusal and the temporary file is gone", () => {
  const dir = scratch()
  try {
    const path = join(dir, "config.json")
    mkdirSync(path)
    assert.throws(() => writeJsonConfigAtomic(path, { version: 1 }), (error: Error) => {
      assert.match(error.message, /ERROR: the config file .*config\.json cannot be written:/)
      assert.match(error.message, /Make the folder writable, or point the caller at a file that can be written\./)
      return true
    })
    assert.deepEqual(readdirSync(dir), ["config.json"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a folder that cannot be created is a refusal that names the path", () => {
  const dir = scratch()
  try {
    const locked = join(dir, "locked")
    mkdirSync(locked)
    chmodSync(locked, 0o500)
    const path = join(locked, "nested", "config.json")
    assert.throws(() => writeJsonConfigAtomic(path, { version: 1 }), (error: Error) => {
      assert.match(error.message, /ERROR: the folder .*nested of the config file .*config\.json cannot be created:/)
      assert.match(error.message, /Create the folder, or point the caller at a folder that exists\./)
      return true
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
