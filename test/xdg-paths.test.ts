import assert from "node:assert/strict"
import { homedir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  expandTilde,
  homeDir,
  xdgCacheHome,
  xdgConfigHome,
  xdgDataHome,
  xdgStateHome,
} from "../src/index.js"

test("the XDG roots follow the environment and fall back to the home of the user", () => {
  assert.equal(xdgConfigHome({ XDG_CONFIG_HOME: "/tmp/xdg-config" }), "/tmp/xdg-config")
  assert.equal(xdgStateHome({ XDG_STATE_HOME: "/tmp/xdg-state" }), "/tmp/xdg-state")
  assert.equal(xdgCacheHome({ XDG_CACHE_HOME: "/tmp/xdg-cache" }), "/tmp/xdg-cache")
  assert.equal(xdgDataHome({ XDG_DATA_HOME: "/tmp/xdg-data" }), "/tmp/xdg-data")

  assert.equal(xdgConfigHome({}), join(homedir(), ".config"))
  assert.equal(xdgStateHome({}), join(homedir(), ".local", "state"))
  assert.equal(xdgCacheHome({}), join(homedir(), ".cache"))
  assert.equal(xdgDataHome({}), join(homedir(), ".local", "share"))
})

test("an empty root of the environment falls back to the home of the user", () => {
  assert.equal(xdgConfigHome({ XDG_CONFIG_HOME: "  " }), join(homedir(), ".config"))
  assert.equal(xdgStateHome({ XDG_STATE_HOME: "" }), join(homedir(), ".local", "state"))
  assert.equal(xdgCacheHome({ XDG_CACHE_HOME: " " }), join(homedir(), ".cache"))
  assert.equal(xdgDataHome({ XDG_DATA_HOME: "  " }), join(homedir(), ".local", "share"))
})

test("the roots follow the home of the environment, as the convention of the XDG roots says", () => {
  assert.equal(xdgConfigHome({ HOME: "/home/user" }), "/home/user/.config")
  assert.equal(xdgStateHome({ HOME: "/home/user" }), "/home/user/.local/state")
  assert.equal(xdgCacheHome({ HOME: "/home/user" }), "/home/user/.cache")
  assert.equal(xdgDataHome({ HOME: "/home/user" }), "/home/user/.local/share")

  assert.equal(xdgConfigHome({ HOME: "/home/user", XDG_CONFIG_HOME: "/tmp/xdg-config" }), "/tmp/xdg-config")
  assert.equal(xdgStateHome({ HOME: "/home/user", XDG_STATE_HOME: "/tmp/xdg-state" }), "/tmp/xdg-state")
})

test("the home of the user follows the environment", () => {
  assert.equal(homeDir({ HOME: "/home/user" }), "/home/user")
  assert.equal(homeDir({ HOME: "  /home/user  " }), "/home/user")
  assert.equal(homeDir({}), homedir())
})

test("the tilde of a path becomes the home of the user", () => {
  assert.equal(expandTilde("~"), homedir())
  assert.equal(expandTilde("~/.config/cmoniq/playbook"), join(homedir(), ".config/cmoniq/playbook"))
  assert.equal(expandTilde("/absolute/path"), "/absolute/path")
  assert.equal(expandTilde("relative/path"), "relative/path")
})

test("the tilde of a path follows the home of the environment of the process", () => {
  const previous = process.env["HOME"]
  process.env["HOME"] = "/home/user"
  try {
    assert.equal(expandTilde("~"), "/home/user")
    assert.equal(expandTilde("~/.config/cmoniq/playbook"), "/home/user/.config/cmoniq/playbook")
    assert.equal(expandTilde("/absolute/path"), "/absolute/path")
  } finally {
    if (previous === undefined) delete process.env["HOME"]
    else process.env["HOME"] = previous
  }
})
