import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { networkInterfaces, tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { test } from "node:test"
import { readConnectionData } from "../src/index.js"

const EXECUTABLE_SUFFIX = process.platform === "win32" ? ".cmd" : ""

interface Machine {
  readonly home: string
  readonly config: string
  readonly bin: string
  readonly env: NodeJS.ProcessEnv
}

/** Run a test on a machine of its own: home, config root and `PATH` are folders of the test. */
function withMachine(run: (machine: Machine) => void): void {
  const home = mkdtempSync(join(tmpdir(), "cmoniq-connection-data-"))
  const config = join(home, "config")
  const bin = join(home, "bin")
  mkdirSync(join(config, "cmoniq"), { recursive: true })
  mkdirSync(bin)
  const env = { HOME: home, XDG_CONFIG_HOME: config, PATH: [join(home, "gone"), bin].join(delimiter) }
  try {
    run({ home, config, bin, env })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function writeRegistry(machine: Machine, tools: Record<string, unknown>): void {
  writeFileSync(join(machine.config, "cmoniq", "cmoniq-tools.json"), JSON.stringify({ version: 1, tools }))
}

function writeExecutable(machine: Machine, name: string): void {
  const path = join(machine.bin, `${name}${EXECUTABLE_SUFFIX}`)
  writeFileSync(path, "")
  chmodSync(path, 0o755)
}

test("a tool is installed when the registry names it, it is not switched off and it is on PATH", () => {
  withMachine((machine) => {
    writeRegistry(machine, { a: {}, b: { enabled: true }, off: { enabled: false }, gone: {}, folder: {} })
    for (const name of ["a", "b", "off", "unregistered"]) writeExecutable(machine, name)
    mkdirSync(join(machine.bin, `folder${EXECUTABLE_SUFFIX}`))
    assert.deepEqual([...readConnectionData(machine.env).installedTools].sort(), ["a", "b"])
  })
})

test(
  "a file on PATH without the right to run is no installed tool",
  { skip: process.platform === "win32" ? "Windows has no right to run a file" : false },
  () => {
    withMachine((machine) => {
      writeRegistry(machine, { a: {} })
      writeFileSync(join(machine.bin, "a"), "", { mode: 0o644 })
      assert.deepEqual(readConnectionData(machine.env).installedTools, [])
    })
  },
)

test("a machine without a registry, a PATH and an extension has no installed tool", () => {
  withMachine((machine) => {
    const data = readConnectionData({ HOME: machine.home, XDG_CONFIG_HOME: join(machine.home, "gone") })
    assert.deepEqual(data.installedTools, [])
    assert.deepEqual(data.extension, { state: "absent", map: null })
    assert.deepEqual(data.readFile("a/config.json"), { state: "missing" })
  })
})

test("the connection data has the addresses, the environment and the personal extension", () => {
  withMachine((machine) => {
    const map = { tools: { interfaces: [{ from: "a", to: "b", type: "http" }] } }
    writeFileSync(join(machine.config, "cmoniq", "map.json"), JSON.stringify(map))
    const data = readConnectionData({ ...machine.env, A_URL: "http://127.0.0.1:1" })
    const expected = Object.values(networkInterfaces()).flatMap((entries) => (entries ?? []).map((e) => e.address))
    assert.deepEqual(new Set(data.machineAddresses), new Set(expected))
    assert.equal(data.env["A_URL"], "http://127.0.0.1:1")
    assert.deepEqual(data.extension, { state: "loaded", map })
  })
})

test("an invalid personal extension keeps the rest of the connection data", () => {
  withMachine((machine) => {
    writeRegistry(machine, { a: {} })
    writeExecutable(machine, "a")
    writeFileSync(join(machine.config, "cmoniq", "map.json"), "{")
    const data = readConnectionData(machine.env)
    assert.deepEqual(data.extension, { state: "invalid", map: null, reason: "invalid_json" })
    assert.deepEqual(data.installedTools, ["a"])
  })
})

test("a file is read below the config root, below a named folder and below the home", () => {
  withMachine((machine) => {
    mkdirSync(join(machine.home, "shop"))
    writeFileSync(join(machine.home, "shop", "start.sh"), "shop")
    writeFileSync(join(machine.config, "own.json"), "own")
    const { readFile } = readConnectionData(machine.env)
    assert.deepEqual(readFile("own.json"), { state: "read", text: "own" })
    assert.deepEqual(readFile("~/shop/start.sh"), { state: "read", text: "shop" })
    assert.deepEqual(readFile("start.sh", "~/shop"), { state: "read", text: "shop" })
    assert.deepEqual(readFile("start.sh", join(machine.home, "shop")), { state: "read", text: "shop" })
  })
})

test("a file without text says whether the file, the folder or the access is missing", () => {
  withMachine((machine) => {
    writeFileSync(join(machine.home, "file"), "")
    const { readFile } = readConnectionData(machine.env)
    assert.deepEqual(readFile("gone.json", "~"), { state: "missing" })
    assert.deepEqual(readFile("file/below.json", "~"), { state: "missing" })
    assert.deepEqual(readFile("start.sh", "~/gone"), { state: "folder-missing" })
    assert.deepEqual(readFile("start.sh", "~/file"), { state: "folder-missing" })
    assert.deepEqual(readFile("bin", "~"), { state: "unreadable" })
  })
})
