import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, it } from "node:test"
import {
  prepareCommandInvocation,
  resolveWindowsExecutable,
  spawnSyncCommand,
} from "../src/spawn-command.js"

const tempDirs: string[] = []

function makeTempDir(prefix = "cmoniq-cfg-spawn-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe("Cross-platform command resolution and safe Windows .cmd invocation", () => {
  it("passes commands through unchanged on POSIX platforms", () => {
    const prepared = prepareCommandInvocation("reqcoon", ["show", "SRQ-1"], {
      platform: "linux",
      env: { PATH: "/usr/bin" },
    })
    assert.deepEqual(prepared, {
      command: "reqcoon",
      args: ["show", "SRQ-1"],
      windowsVerbatimArguments: false,
      windowsHide: false,
    })
  })

  it("ignores extensionless POSIX stubs and resolves .cmd/.exe honoring PATHEXT and case-insensitive env keys", () => {
    const root = makeTempDir()
    const binA = join(root, "Author Software", "bin")
    const binB = join(root, "fallback bin")
    mkdirSync(binA, { recursive: true })
    mkdirSync(binB, { recursive: true })

    writeFileSync(join(binA, "codex"), "#!/bin/sh\n")
    writeFileSync(join(binA, "codex.cmd"), "@ECHO OFF\r\n")
    writeFileSync(join(binA, "dual.cmd"), "@ECHO OFF\r\n")
    writeFileSync(join(binA, "dual.exe"), "MZ")
    mkdirSync(join(binA, "subdir.cmd"), { recursive: true })
    writeFileSync(join(binB, "subdir.cmd"), "@ECHO OFF\r\n")

    const env: NodeJS.ProcessEnv = {
      Path: `"${binA}";${binB}`,
      PathExt: ".COM;.EXE;.BAT;.CMD;.PS1",
      comspec: "C:\\Windows\\System32\\cmd.exe",
    }

    assert.equal(resolveWindowsExecutable("codex", env), join(binA, "codex.cmd"))
    assert.equal(resolveWindowsExecutable("dual", env), join(binA, "dual.exe"))
    assert.equal(resolveWindowsExecutable("subdir", env), join(binB, "subdir.cmd"))
    assert.equal(resolveWindowsExecutable("missing-tool", env), undefined)

    assert.equal(
      resolveWindowsExecutable("dual", { ...env, PathExt: ".CMD;.EXE" }),
      join(binA, "dual.cmd"),
    )

    const exePrepared = prepareCommandInvocation("dual", ["--version"], { platform: "win32", env })
    assert.deepEqual(exePrepared, {
      command: join(binA, "dual.exe"),
      args: ["--version"],
      windowsVerbatimArguments: false,
      windowsHide: true,
    })

    const cmdPrepared = prepareCommandInvocation("codex", ["plugin", "add", "a&b"], {
      platform: "win32",
      env,
    })
    assert.equal(cmdPrepared.command, "C:\\Windows\\System32\\cmd.exe")
    assert.deepEqual(cmdPrepared.args.slice(0, 3), ["/d", "/s", "/c"])
    assert.equal(cmdPrepared.windowsVerbatimArguments, true)
    assert.equal(cmdPrepared.windowsHide, true)
    assert.match(cmdPrepared.args[3]!, /Author\^ Software/)
  })

  it("refuses CR, LF, and NUL control characters for Windows batch invocations", () => {
    const root = makeTempDir()
    writeFileSync(join(root, "tool.cmd"), "@ECHO OFF\r\n")
    const env: NodeJS.ProcessEnv = { PATH: root }

    for (const bad of ["ok\necho PWNED", "ok\recho PWNED", "ok\0rest"]) {
      assert.throws(
        () => prepareCommandInvocation("tool", [bad], { platform: "win32", env }),
        /REFUSED: cannot safely pass command argument/,
      )
    }
  })

  it(
    "executes .cmd shims live via spawnSyncCommand preserving adversarial arguments",
    { skip: process.platform !== "win32" },
    () => {
      const root = makeTempDir()
      const binDir = join(root, "dir with spaces & parens (1)")
      mkdirSync(binDir, { recursive: true })

      writeFileSync(join(binDir, "echo-cli"), "#!/bin/sh\nexit 99\n")
      writeFileSync(
        join(binDir, "echo-cli.js"),
        "process.stdout.write(JSON.stringify(process.argv.slice(2)) + '\\n');\n",
      )
      writeFileSync(
        join(binDir, "echo-cli.cmd"),
        `@ECHO OFF\r\n"${process.execPath}" "%~dp0\\echo-cli.js" %*\r\n`,
      )

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: `${binDir};${process.env.SystemRoot ?? "C:\\Windows"}\\System32`,
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
      }
      const adversarial = [
        "hello world",
        "a&echo PWNED",
        "a|echo PWNED",
        '"&echo PWNED',
        'a\\"&echo PWNED',
        "%OS%",
        "!OS!",
        "C:\\foo bar\\",
        "",
      ]

      const res = spawnSyncCommand("echo-cli", adversarial, { encoding: "utf8", env })
      assert.equal(res.error, undefined)
      assert.equal(res.status, 0, res.stderr)
      assert.deepEqual(JSON.parse(res.stdout.trim()), adversarial)
    },
  )
})
