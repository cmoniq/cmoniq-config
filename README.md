# @cmoniq/cmoniq-config

One pure-JSON config layer, XDG path resolver, and installed-tools registry shared across Cmoniq.

The library has no runtime dependency. Every config of the cmoniq tools is JSON — there is no
TOML to parse — and every config is read and written in one place, so two tools never
disagree about what a config says.

## Install

```bash
npm install @cmoniq/cmoniq-config
```

Requires Node.js >= 20. Zero runtime dependencies.

## Usage

```ts
import {
  // the JSON configs
  readJsonConfig,
  readMergedJsonConfigs,
  writeJsonConfigAtomic,
  readJsonFile,
  JsonConfigError,
  isPlainObject,
  // the paths of the machine
  homeDir,
  xdgConfigHome,
  xdgStateHome,
  xdgCacheHome,
  xdgDataHome,
  expandTilde,
  // the registry of the tools of the machine
  CMONIQ_DISABLED_ENV,
  cmoniqToolsPath,
  isCmoniqToolEnabledForIde,
  readCmoniqToolsRegistry,
  readCmoniqToolEntry,
  readCmoniqToolPause,
  setCmoniqToolPause,
  clearCmoniqToolPause,
  validateToolPause,
  validatePresentToolPause,
  isValidIso8601WithTimezone,
  writeCmoniqToolsRegistry,
  upsertCmoniqToolEntry,
  removeCmoniqToolEntry,
  // the neutral vocabulary of the permissions of an agent
  readAgentPermissions,
  AGENT_PERMISSION_EFFECTS,
  AGENT_PERMISSION_KINDS,
  // the declaration of the local stdio MCP server of a tool
  readCmoniqMcpServer,
  type CmoniqToolsRegistry,
  type CmoniqIdeToggle,
  type CmoniqToolEnablementQuery,
  type CmoniqToolEntry,
  type CmoniqToolPause,
  type CmoniqIdeHook,
  type CmoniqPushFunction,
  type CmoniqMcpServer,
  type CmoniqMcpServerIdeOverride,
  type JsonConfigRefusalKind,
  type AgentPermissions,
  type AgentPermission,
  type AgentPermissionEffect,
  type AgentPermissionKind,
} from "@cmoniq/cmoniq-config"

const config = readJsonConfig(join(xdgConfigHome(), "cmoniq", "config.json"))
const merged = readMergedJsonConfigs([defaults, user], { fallback: true })
writeJsonConfigAtomic(join(xdgConfigHome(), "cmoniq", "config.json"), merged)

upsertCmoniqToolEntry(cmoniqToolsPath(), "rizzstructions", {
  package: "@cmoniq/cmoniq-rizzstructions",
  enabled: true,
})
```

## API

| Export | What it does |
|---|---|
| `readJsonConfig(path)` | reads a JSON config file that has to hold an object |
| `readMergedJsonConfigs(paths, defaults?)` | reads several config files and merges them into one |
| `writeJsonConfigAtomic(path, data)` | writes a config file in one step, and returns its path |
| `readJsonFile(path)` | reads a JSON file as the parser reads it, `__proto__` keys included |
| `JsonConfigError` | the refusal of a JSON file: its `path`, its `kind` and the `value` that was read |
| `isPlainObject(value)` | tells whether a value is a plain object |
| `homeDir(env?)` | the home of the user: `$HOME`, else the home of the process |
| `xdgConfigHome(env?)` | the root of the config of the user: `$XDG_CONFIG_HOME`, else `$HOME/.config` |
| `xdgStateHome(env?)` | the root of the state of the user: `$XDG_STATE_HOME`, else `$HOME/.local/state` |
| `xdgCacheHome(env?)` | the root of the cache of the user: `$XDG_CACHE_HOME`, else `$HOME/.cache` |
| `xdgDataHome(env?)` | the root of the data of the user: `$XDG_DATA_HOME`, else `$HOME/.local/share` |
| `expandTilde(path)` | replaces the leading `~` of a path with the home of the user |
| `cmoniqToolsPath(env?)` | the path of the registry of the tools of the machine |
| `readConnectionData(env?)` | what this machine knows about the connections of the tools: the installed tools, the addresses, the environment, the personal extension of the map and a function that reads a file. `checkConnections` of `@cmoniq/cmoniq-map` takes it |
| `readMapExtension(env?)` | reads the personal extension of the map with its state: `loaded`, `absent`, or `invalid` with the reason `read_error`, `invalid_json` or `invalid_shape`; the reason never holds a text of the file |
| `cmoniqMapPath(env?)` | the path of the personal extension: `$CMONIQ_MAP_FILE`, else `cmoniq/map.json` in the root of the config of the user |
| `readCmoniqToolsRegistry(path)` | reads the registry of the tools of the machine |
| `readCmoniqUiUrls(path)` | reads normalized `http:`/`https:` `uiUrl` cockpit base URLs declared by registered tools |
| `readCmoniqToolUis(path, options?)` | reads registered tool UI entries (`tool`, `url`, `label`, `healthPath`), skipping disabled tools and `excludeTool` |
| `setCmoniqToolUi(path, toolName, input)` | validates and atomically writes `uiUrl`, optional `uiLabel`, and optional `uiHealthPath` on one tool entry without altering siblings |
| `clearCmoniqToolUi(path, toolName, options?)` | clears `uiUrl`/`uiLabel`/`uiHealthPath` on one tool entry (optionally guarded by `onlyIfUrlMatches`) |
| `validateToolUiUrl` / `validateToolUiLabel` / `validateToolUiHealthPath` | validates tool UI metadata fields and refuses malformed URLs, blank labels, or invalid health paths loudly |
| `probeToolUiHealth(baseUrl, options?)` | probes a tool UI's health endpoint (with optional fail-closed `expectedService` check) over tight timeouts |
| `discoverAvailableCmoniqUis(options?)` / `createCmoniqUiDiscoveryCache(options?)` | re-reads `cmoniq-tools.json` fresh and probes all registered UIs in parallel, returning only currently reachable cockpits |
| `openBrowserUrl(url, options?)` / `findRunningToolUi(options)` / `registerRunningToolUi(options)` | shared CLI helpers for cross-platform browser opening, reusing an already-running healthy local UI, and safe persistent/ephemeral UI registration |
| `resolveWindowsExecutable(file, env?, cwd?)` / `prepareCommandInvocation(file, args, options?)` / `spawnSyncCommand(file, args, options?)` | cross-platform command resolution and safe Windows `.cmd`/`.bat` shim invocation via `ComSpec /d /s /c` with `windowsVerbatimArguments: true` and double-escaped batch quoting |
| `resolveRegisteredToolUiBase(tool, options?)` / `buildToolUiLink(tool, target?, options?)` / `formatToolUiMarkdownLink(link)` | resolves direct registered `uiUrl` from `cmoniq-tools.json` (returning `undefined` when absent/disabled) and composes validated deep links with optional `?embed=pane` and `?theme=` hints for agentic IDE browsers |
| `readCmoniqToolEntry(path, toolName)` | the entry of one tool, when the registry holds one |
| `readCmoniqToolPause(path, toolName)` | reads the optional `paused` metadata of one tool entry (`undefined` when absent) |
| `setCmoniqToolPause(path, toolName, pause)` | validates and atomically writes `tools.<tool>.paused` without altering sibling fields or other tools |
| `clearCmoniqToolPause(path, toolName)` | removes `tools.<tool>.paused` without altering sibling fields or other tools (`false` when already absent) |
| `validateToolPause(path, toolName, rawPaused)` | validates optional `paused` metadata (`reason`, timezone-aware ISO-8601 `since`, `by`) while preserving unknown nested fields |
| `readCmoniqServiceOwner(path, toolName, field?)` | who starts, restarts and stops the service of a tool (`serviceOwner`, default) or its page (`uiServiceOwner`): `{ kind: "tool" }` (also when absent) or `{ kind: "systemd-user", unit }` |
| `setCmoniqServiceOwner(path, toolName, owner, field?)` | validates and atomically writes `tools.<tool>.serviceOwner` or `tools.<tool>.uiServiceOwner` without altering sibling fields or other tools |
| `validateServiceOwner(path, toolName, rawOwner, field?)` | validates an optional owner value and refuses an unknown kind or a malformed unit name |
| `supervisorCommand(owner, verb)` | the `systemctl --user <verb> <unit>` command of a supervised service, or `undefined` when the tool owns it |
| `isValidIso8601WithTimezone(value)` | checks calendar-valid ISO-8601 timestamps carrying a timezone designator (`Z`, `±HH:MM`, or `±HHMM`) |
| `writeCmoniqToolsRegistry(path, registry)` | writes the registry of the tools of the machine |
| `upsertCmoniqToolEntry(path, toolName, entry)` | writes the entry of one tool, keeping every other tool |
| `removeCmoniqToolEntry(path, toolName)` | removes the entry of one tool, keeping every other tool |
| `CMONIQ_DISABLED_ENV` | env var name (`"CMONIQ_DISABLED"`) that disables all Cmoniq runtime hooks and proxy pruning when set to `"1"` |
| `isCmoniqToolEnabledForIde(registry, query?)` | pure helper evaluating `CMONIQ_DISABLED=1`, top-level `enabled`, `ides[ide].enabled`, `tools[tool].enabled`, and `tools[tool].ides[ide]` |
| `readAgentPermissions(value, source)` | reads the permissions of a value as the neutral vocabulary |
| `AGENT_PERMISSION_EFFECTS` | the effects of the vocabulary, in order: `allow`, `ask`, `deny` |
| `AGENT_PERMISSION_KINDS` | the kinds of the vocabulary, in order: `command`, `mcp`, `readPath`, `subagent` |
| `readCmoniqMcpServer(value, source)` | validates an optional local stdio `mcpServer` declaration on a tool entry |
| `resolveTelemetryConfig(registry)` | resolves normalized opt-in `telemetry` defaults (`dailyPulse: false`, `checkIns: true`, `installId: null`) |
| `evaluateTelemetrySuppression(env?)` | evaluates `DO_NOT_TRACK=1`, `CMONIQ_TELEMETRY=0`, `CMONIQ_DISABLED=1`, and `CI=true\|1` |
| `enableTelemetryDailyPulse` / `muteTelemetryCheckIns` / `disableTelemetry` / `resetTelemetryInstallId` | atomic registry helpers managing `telemetry` consent and random UUIDv4 `installId` |
| `recordUsageActivity` / `recordCommandStart` / `recordCommandEnd` / `recordClosureAndEvaluateCheckIn` | strictly local 3-day `usage-state.json` rollup, Trigger A/B checks, and `1A` pre-idle predictor |
| `maybeSendDailyPulse` / `maybeSendUninstallPulse` | allowlist-only L2 pulse/uninstall senders (opt-in only, once/UTC day, silent offline) |
| `buildFeedbackPayload` / `sendFeedbackPayload` | fail-closed redacted L1 feedback builder (`human` vs. `agent_assisted`) and explicit sender |
| `runTelemetryCliCommand` / `runFeedbackCliCommand` | shared `<tool> telemetry ...` and `<tool> feedback ...` CLI handlers |
| `readTelemetryDoctorStatus` / `recordToolUsageActivity` / `maybeDispatchToolDailyPulse` / `maybeDispatchToolUninstallPulse` / `clearInstallIdIfLastToolPurged` / `finalizeToolCliTelemetry` | shared fail-open lifecycle telemetry helpers for CLI `doctor`, command usage recording, daily/uninstall pulses, and last-tool `--purge` `installId` cleanup |

The library exports the types `CmoniqToolsRegistry`, `CmoniqIdeToggle`, `CmoniqToolEnablementQuery`,
`CmoniqToolEntry`, `CmoniqToolPause`, `CmoniqIdeHook`, `CmoniqPushFunction`, `CmoniqMcpServer`, `CmoniqMcpServerIdeOverride`,
`JsonConfigRefusalKind`, `AgentPermissions`, `AgentPermission`, `AgentPermissionEffect`
and `AgentPermissionKind` beside the functions.

## What the library refuses

A config that cannot be read is a refusal and not an empty config: a tool that acts on a
config it does not understand acts on the wrong thing. Every refusal names the file, the
cause, the value that was found, and the way out.

| Call | Refuses |
|---|---|
| `readJsonConfig(path)` | a file that is not there, a file that cannot be read, a file that holds no JSON, a file that holds no object |
| `readMergedJsonConfigs(paths, defaults?)` | the same, for every file of the list |
| `writeJsonConfigAtomic(path, data)` | a value that JSON cannot hold, a folder that cannot be created, a file that cannot be written |
| `readCmoniqToolsRegistry(path)` | a registry that is not readable JSON, a registry that holds no numeric version, a registry that holds no tools map, a registry that holds a tool entry that is not an object, invalid `enabled`, `ides`, `paused`, or `telemetry` field types or values, a tool whose permissions are not the vocabulary, a tool whose `mcpServer` is not the declaration |
| `writeCmoniqToolsRegistry(path, registry)` | a registry that holds no numeric version, a registry that holds no tools map, invalid `enabled`, `ides`, `paused`, or `telemetry` field types or values, a tool whose permissions are not the vocabulary, a tool whose `mcpServer` is not the declaration |
| `setCmoniqToolPause(path, toolName, pause)` / `clearCmoniqToolPause(path, toolName)` | a non-object `paused` value, missing/non-string/empty `reason` or `by`, missing/non-string/invalid/timezone-less ISO-8601 `since`, or an unreadable/malformed existing registry — leaving disk untouched |
| `upsertCmoniqToolEntry(path, toolName, entry)` | a registry it does not understand — it is left as it is |
| `removeCmoniqToolEntry(path, toolName)` | a registry it does not understand — it is left as it is |
| `readAgentPermissions(value, source)` | a value that is not a list of permissions, a permission that is not an object, a kind or an effect the vocabulary does not know, a resource that is not a text |
| `readCmoniqMcpServer(value, source)` | a declaration that is not an object, a command that is not a non-empty text, an `args` or an `onlyWhenAbsent` that is not a list of strings, an `ideOverrides` that is not a map of objects |

The refusal of a JSON file is a `JsonConfigError`: it carries the `path` of the file, the
`kind` of the refusal (`missing`, `unreadable`, `not-json`, `not-object`) and the `value` that
was read, when the file holds no object.

A registry that is **not there** is an empty registry — no tool has registered itself yet.

A `__proto__` key in a config is omitted, at every depth of the config: it would change the
prototype of the object the reader of the config holds. The registry of the tools keeps the
name `__proto__` of a tool, because the name of a tool is data and not a key of a config.

## The registry of the tools of the machine

`~/.config/cmoniq/cmoniq-tools.json` (or `$CMONIQ_TOOLS_FILE`) belongs to the machine and
not to one tool. A tool that registers itself touches only its own entry and leaves every
other tool of the registry as it is.

```json
{
  "version": 1,
  "enabled": true,
  "ides": {
    "opencode": { "enabled": true },
    "claude-code": { "enabled": true }
  },
  "tools": {
    "rizzstructions": {
      "package": "@cmoniq/cmoniq-rizzstructions",
      "enabled": true,
      "ides": { "opencode": true },
      "playbook": "~/.config/cmoniq/playbook",
      "ideHooks": [{ "id": "rizzstructions", "entry": "/opt/rizzstructions.js", "create": "createTool" }],
      "governedBy": "self",
      "rizzdeck": "/opt/rizzdeck",
      "configFiles": ["/opt/config.json"],
      "nativeSkills": ["/opt/skills/a"],
      "rizzplay": "/opt/rizzplays/a.json",
      "rizzplays": ["/opt/rizzplays/a.json", "/opt/rizzplays/a.cli.json"],
      "pushFunction": { "entry": "/opt/push.js", "push": "pushRizzplay" },
      "agentPermissions": [{ "kind": "command", "resource": "rizzstructions", "effect": "allow" }],
      "mcpServer": { "command": "rizzstructions", "args": ["mcp"] }
    }
  }
}
```

`governedBy` names the tool that governs the skills of the tool: `self` or `rizzstructions`.
Optional top-level `enabled` (default `true`), top-level `ides[ide].enabled`, per-tool `enabled`,
and per-tool `ides[ide]` control Cmoniq runtime hooks and proxy passthrough (evaluated alongside
`CMONIQ_DISABLED=1` by `isCmoniqToolEnabledForIde`, with any outer `false` taking precedence).
Optional per-tool `paused` (`{ "reason": "<text>", "since": "<ISO-8601 with timezone>", "by": "<author>" }`)
records operational pause metadata (`SRQ-CFG-011`) while preserving unknown nested fields on round-trip
and leaving runtime enablement (`enabled`, `ides`, `CMONIQ_DISABLED`) completely unaffected; malformed
`paused` values are refused loudly on both read and write without modifying disk.
Optional per-tool `serviceOwner` (`{ "kind": "tool" }`, or `{ "kind": "systemd-user", "unit": "<name>.service" }`)
names the one program that starts, restarts and stops the service of the tool; every other program asks
that owner. An absent field means the tool itself. Optional `uiServiceOwner` holds the same for the web page of
a tool when the page is a second service of its own.
`pushFunction` names the module that exports the function that writes the rizzplay of the tool
and the name of that function, the way `ideHooks` names the module of an IDE hook and the name of
its factory. `rizzplays` names every rizzplay of the tool in the store; `rizzplay` names the
first of them. `mcpServer` names the local stdio MCP server of the tool, the way the next
section describes it. Unknown fields — both at the top level of `cmoniq-tools.json` (excluding
top-level `__proto__`) and inside tool entries — survive the round trip unchanged so older tools
never strip fields added by newer versions of cmoniq-config.

## The neutral vocabulary of the permissions of an agent

One vocabulary for every IDE: a permission says what an agent may do with a command, with an
MCP server, with a path, or with a sub-agent, and every IDE translates the permission into its own format. The
vocabulary knows no IDE and names no person — it is the part of the agent settings that every
tool and every developer can read.

```ts
type AgentPermissionEffect = "allow" | "ask" | "deny"
type AgentPermissionKind = "command" | "mcp" | "readPath" | "subagent"

interface AgentPermission {
  readonly kind: AgentPermissionKind
  readonly resource: string
  readonly effect: AgentPermissionEffect
}

type AgentPermissions = readonly AgentPermission[]
```

A tool declares the permissions it asks for in its entry of the registry, under
`agentPermissions`. The registry reads the field, keeps it through the round trip, and
refuses a field that is not the vocabulary — a permission that is read wrong is a permission
that does not hold.

```json
{ "agentPermissions": [{ "kind": "command", "resource": "rattorney", "effect": "allow" }] }
```

`readAgentPermissions(value, source)` reads the permissions of a value that was looked up
somewhere else — the source names the place, so that a refusal names the file and the tool
the permissions came from. A value that is not there is no permissions at all.

## The declaration of the local MCP server of a tool

A tool that speaks the Model Context Protocol declares its local stdio server in its entry of
the registry, under `mcpServer`. One source per fact: the command, its arguments, the tools
whose presence suppresses the wiring, and the per-IDE overrides — so every IDE is wired from
the same declaration instead of from a writer per tool.

```json
{
  "mcpServer": {
    "command": "rattorney",
    "args": ["mcp"],
    "onlyWhenAbsent": ["rizzstructions"],
    "ideOverrides": {
      "claude-code": {
        "alwaysLoad": true
      },
      "codex": {
        "args": ["mcp", "--require-session"],
        "enabledTools": ["read_request", "validate_request"],
        "approvalMode": "approve"
      }
    }
  }
}
```

`command` is the executable the IDE starts over stdio, and it has to be a non-empty text.
`args` are the arguments of the executable. `onlyWhenAbsent` names the MCP tools whose
presence in an IDE suppresses the wiring of this server. `ideOverrides` holds the fields that
differ per IDE id (including optional boolean `alwaysLoad` for IDEs supporting eager tool loading),
and every field of an override is optional.

The registry reads the declaration, keeps it through the round trip, and refuses a
declaration it does not understand — a server that is read wrong is a server that does not
start. `readCmoniqMcpServer(value, source)` reads a declaration that was looked up somewhere
else; the source names the place, so that a refusal names the file and the tool the
declaration came from. A value that is not there is no declaration at all.

## Opt-in telemetry, local usage state, and feedback

Optional top-level `telemetry` in `cmoniq-tools.json` defaults to strict OFF for all network
activity (`dailyPulse: false`, `checkIns: true`, `installId: null`). Hard environment overrides
(`DO_NOT_TRACK=1`, `CMONIQ_TELEMETRY=0`, `CMONIQ_DISABLED=1`, `CI=true`) always suppress both
daily pulses and local check-ins.

- **Local state (`$XDG_STATE_HOME/cmoniq/usage-state.json`):** retains only 3 UTC day buckets,
  `1A` Laplace pre-idle priors (`close_task`, `pr_create`), and the `inFlightCommandAt` negative
  idle guard — never leaves the machine.
- **L2 Daily Pulse (`POST /api/pulse`):** opt-in only, allowlist-only JSON, stamped atomically
  in `pulse-state.json` once per UTC day before a `1.5 s`-timeout POST that fails silently offline.
- **L1 Feedback (`POST /api/feedback`):** strictly explicit (`--dry-run` default, `--send` required),
  enforces human-only ratings (`agent_assisted` always refuses non-null ratings), and fails closed
  through a required redactor function plus local home-path scrubbing.

<!-- generated: public-kit.readme-footer -->
## Documentation

| Document | What's Inside |
| :--- | :--- |
| **[`llms.txt`](llms.txt)** | Compact machine-friendly entry point for coding agents |

## License

> [!NOTE]
> Licensed under **Apache License 2.0 (`Apache-2.0`)** — free, local, open source software running on your machine.

---

<p align="center">
  <img src="./assets/cmoniq-wordmark.svg" alt="Cmoniq" height="24" />
  <br />
  <sub>Part of the <strong>Cmoniq</strong> modular AI-engineering toolset &middot; <code>@cmoniq/cmoniq-config</code></sub>
</p>
<!-- /generated -->
