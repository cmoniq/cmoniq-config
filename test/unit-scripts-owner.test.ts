/**
 * Every unit script of the workspace keeps the service owner in step — SRQ-RZL-016.
 *
 * The scripts are found, not listed: a new tool with a unit script is held to the rule as well.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { readCmoniqServiceOwner, upsertCmoniqToolEntry } from "../src/index.js"

const WORKSPACE = fileURLToPath(new URL("../../../", import.meta.url))
const LIB_OWNER_HELPER = join(WORKSPACE, "lib", "service_unit_owner.sh")
const HAS_MONOREPO_WORKSPACE = existsSync(LIB_OWNER_HELPER)
/** The unit of these tools runs only their page, which is a second service next to the service of the tool. */
const PAGE_UNIT_TOOLS = new Set(["rizzstructions"])

const scriptOf = (tool: string) => join(WORKSPACE, tool, "scripts", "install_systemd_unit.sh")
const helperOf = (tool: string) => join(WORKSPACE, tool, "scripts", "service_unit_owner.sh")
const tools = HAS_MONOREPO_WORKSPACE
  ? readdirSync(WORKSPACE).filter((tool) => existsSync(scriptOf(tool)))
  : []

test(
  "the workspace has unit scripts to check",
  { skip: HAS_MONOREPO_WORKSPACE ? false : "monorepo sibling tools are not present in the standalone repository" },
  () => assert.ok(tools.length > 0),
)

for (const tool of tools) {
  test(`TST-RZL-016: the unit script of ${tool} ships a synced service_unit_owner.sh, records its unit as the owner, and gives the service back`, (t) => {
    assert.ok(
      existsSync(helperOf(tool)),
      `missing ${tool}/scripts/service_unit_owner.sh. Way out: cp 08_devOps_projects/lib/service_unit_owner.sh 08_devOps_projects/${tool}/scripts/service_unit_owner.sh`,
    )
    assert.equal(
      readFileSync(helperOf(tool), "utf8"),
      readFileSync(LIB_OWNER_HELPER, "utf8"),
      `${tool}/scripts/service_unit_owner.sh drifted from 08_devOps_projects/lib/service_unit_owner.sh. Way out: cp 08_devOps_projects/lib/service_unit_owner.sh 08_devOps_projects/${tool}/scripts/service_unit_owner.sh`,
    )
    const field = PAGE_UNIT_TOOLS.has(tool) ? "uiServiceOwner" : "serviceOwner"
    const otherField = PAGE_UNIT_TOOLS.has(tool) ? "serviceOwner" : "uiServiceOwner"
    const home = mkdtempSync(join(tmpdir(), "unit-owner-"))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const bin = join(home, "bin")
    const calls = join(home, "calls.log")
    const entry = join(home, "entry.js")
    const registry = join(home, "cmoniq-tools.json")
    const unitDir = join(home, ".config", "systemd", "user")
    mkdirSync(bin)
    writeFileSync(entry, "")
    writeFileSync(join(bin, "systemctl"), `#!/bin/sh\necho "$*" >>"${calls}"\n`)
    chmodSync(join(bin, "systemctl"), 0o755)
    upsertCmoniqToolEntry(registry, tool, { package: "p", enabled: false })
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), CMONIQ_TOOLS_FILE: registry, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}` }
    const run = (...args: string[]) =>
      spawnSync("bash", [scriptOf(tool), "--entry", entry, "--node", process.execPath, ...args], { env, cwd: home, encoding: "utf8" })

    const installed = run("--no-start", "--unit", "own-name")
    assert.equal(installed.status, 0, installed.stderr)
    assert.ok(existsSync(join(unitDir, "own-name.service")))
    assert.deepEqual(readCmoniqServiceOwner(registry, tool, field), { kind: "systemd-user", unit: "own-name.service" })

    assert.deepEqual(readCmoniqServiceOwner(registry, tool, otherField), { kind: "tool" })

    assert.equal(run("--remove", "--unit", "not-there").status, 1)
    assert.deepEqual(readCmoniqServiceOwner(registry, tool, field), { kind: "systemd-user", unit: "own-name.service" })

    const removed = run("--remove", "--unit", "own-name")
    assert.equal(removed.status, 0, removed.stderr)
    assert.equal(existsSync(join(unitDir, "own-name.service")), false)
    assert.deepEqual(readCmoniqServiceOwner(registry, tool, field), { kind: "tool" })
    assert.match(readFileSync(calls, "utf8"), /--user disable --now own-name\.service/)
  })
}
