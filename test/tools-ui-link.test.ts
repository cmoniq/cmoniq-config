import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  buildToolUiLink,
  formatToolUiMarkdownLink,
  resolveRegisteredToolUiBase,
  setCmoniqToolUi,
  upsertCmoniqToolEntry,
} from "../src/index.js"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-ui-link-"))
}

test("resolveRegisteredToolUiBase returns direct registered uiUrl and ignores disabled/unregistered tools", () => {
  const dir = scratch()
  try {
    const registryPath = join(dir, "cmoniq-tools.json")
    assert.equal(resolveRegisteredToolUiBase("reqcoon", { registryPath }), undefined)

    // Even when wotter advertises a *.localhost uiProxyUrl, direct uiUrl stays untouched for IDE link interceptors.
    setCmoniqToolUi(registryPath, "wotter", {
      uiUrl: "http://127.0.0.1:4176/",
      uiProxyUrl: "http://wotter.localhost",
      uiLabel: "Wotter Cockpit",
    })
    setCmoniqToolUi(registryPath, "reqcoon", {
      uiUrl: "http://127.0.0.1:4173/",
      uiLabel: "Reqcoon Cockpit",
    })
    upsertCmoniqToolEntry(registryPath, "disabled-ui", {
      enabled: false,
      uiUrl: "http://127.0.0.1:4199/",
      uiLabel: "Disabled UI",
    })
    upsertCmoniqToolEntry(registryPath, "cli-only", { enabled: true })

    assert.equal(resolveRegisteredToolUiBase("reqcoon", { registryPath }), "http://127.0.0.1:4173")
    assert.equal(resolveRegisteredToolUiBase("wotter", { registryPath }), "http://127.0.0.1:4176")
    assert.equal(resolveRegisteredToolUiBase("cli-only", { registryPath }), undefined)
    assert.equal(resolveRegisteredToolUiBase("missing", { registryPath }), undefined)
    assert.equal(resolveRegisteredToolUiBase("disabled-ui", { registryPath }), undefined)
    assert.equal(
      resolveRegisteredToolUiBase("disabled-ui", { registryPath, includeDisabled: true }),
      "http://127.0.0.1:4199",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("buildToolUiLink composes path, query, hash, embed=pane, theme, label, and moment cleanly", () => {
  const dir = scratch()
  try {
    const registryPath = join(dir, "cmoniq-tools.json")
    setCmoniqToolUi(registryPath, "reqcoon", {
      uiUrl: "http://127.0.0.1:4173/",
      uiLabel: "Reqcoon Cockpit",
    })
    setCmoniqToolUi(registryPath, "rattorney", {
      uiUrl: "http://127.0.0.1:4175",
      uiLabel: "Rattorney Tasks",
    })
    setCmoniqToolUi(registryPath, "design-preview", {
      uiUrl: "http://127.0.0.1:4177/design-system/",
      uiLabel: "Design System Preview",
    })

    // Unregistered tool returns undefined (never emits a dead link).
    assert.equal(buildToolUiLink("benchhound", { hash: { run: "r-1" } }, { registryPath }), undefined)

    // Structured hash params + embed=pane + default label from registry.
    const reqcoonLink = buildToolUiLink(
      "reqcoon",
      { hash: { project: "cmoniq-config", node: "SRQ-CFG-013", skip: undefined }, moment: "drift-check" },
      { registryPath, embed: "pane" },
    )
    assert.deepEqual(reqcoonLink, {
      tool: "reqcoon",
      label: "Reqcoon Cockpit",
      url: "http://127.0.0.1:4173/?embed=pane#project=cmoniq-config&node=SRQ-CFG-013",
      moment: "drift-check",
    })

    // Query params + explicit label + theme hint; explicit query.embed is preserved.
    const rattorneyLink = buildToolUiLink(
      "rattorney",
      {
        query: { task: "t-abc123", view: "live", ignored: undefined },
        label: "Open task t-abc123 in Rattorney",
      },
      { registryPath, embed: "pane", theme: "dark" },
    )
    assert.deepEqual(rattorneyLink, {
      tool: "rattorney",
      label: "Open task t-abc123 in Rattorney",
      url: "http://127.0.0.1:4175/?task=t-abc123&view=live&embed=pane&theme=dark",
    })

    // Base URL with subpath prefix preserves prefix when appending path + string hash.
    const previewLink = buildToolUiLink(
      "design-preview",
      { path: "/preview.html", hash: "#lc-top-bar" },
      { registryPath, embed: "pane" },
    )
    assert.deepEqual(previewLink, {
      tool: "design-preview",
      label: "Design System Preview",
      url: "http://127.0.0.1:4177/design-system/preview.html?embed=pane#lc-top-bar",
    })

    // Explicit baseUrl override works for remote or ephemeral tools without registry entries.
    const pigeonholdLink = buildToolUiLink(
      "pigeonhold",
      { path: "/proposals/prop-42", label: "Review draft [email]", moment: "proposal-review" },
      { baseUrl: "https://outbox.example.test/", embed: "pane" },
    )
    assert.deepEqual(pigeonholdLink, {
      tool: "pigeonhold",
      label: "Review draft [email]",
      url: "https://outbox.example.test/proposals/prop-42?embed=pane",
      moment: "proposal-review",
    })
    assert.equal(
      formatToolUiMarkdownLink(pigeonholdLink!),
      "[Review draft \\[email\\]](https://outbox.example.test/proposals/prop-42?embed=pane)",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("buildToolUiLink and formatToolUiMarkdownLink refuse malformed inputs loudly", () => {
  const dir = scratch()
  try {
    const registryPath = join(dir, "cmoniq-tools.json")
    setCmoniqToolUi(registryPath, "reqcoon", { uiUrl: "http://127.0.0.1:4173" })

    assert.throws(() => resolveRegisteredToolUiBase("   ", { registryPath }), /non-empty string/)
    assert.throws(() => buildToolUiLink("", {}, { registryPath }), /non-empty string/)
    assert.throws(
      () => buildToolUiLink("reqcoon", { path: "proposals/1" }, { registryPath }),
      /single "\/"/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { path: "//evil.test/x" }, { registryPath }),
      /single "\/"/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { path: "/a?b=1" }, { registryPath }),
      /single "\/"/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { query: { "": "1" } }, { registryPath }),
      /empty parameter key/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { query: { n: 42 as unknown as string } }, { registryPath }),
      /must be a string/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { hash: "bad fragment" }, { registryPath }),
      /whitespace/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { hash: { "": "x" } }, { registryPath }),
      /empty parameter key/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", {}, { registryPath, embed: "fullscreen" as unknown as "pane" }),
      /embed must be one of/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", {}, { registryPath, theme: "sepia" as unknown as "dark" }),
      /theme must be one of/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", {}, { baseUrl: "javascript:alert(1)" }),
      /unsupported protocol/,
    )
    assert.throws(
      () => buildToolUiLink("reqcoon", { moment: "   " }, { registryPath }),
      /moment must be a non-empty string/,
    )
    assert.throws(
      () => formatToolUiMarkdownLink({ label: " ", url: "http://127.0.0.1:4173/" }),
      /non-empty uiLabel/,
    )
    assert.throws(
      () => formatToolUiMarkdownLink({ label: "Bad", url: "file:///etc/passwd" }),
      /unsupported protocol/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
