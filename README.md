# pi-termux-mobile

[English](README.md) · [Deutsch](de-docs/README_DE.md)

> **Experimental software:** This is a personal prototype under active
> development. Remote sessions, the embedded Termux runtime, and Android
> background-process handling may still change or fail on individual devices.
>
> **Version 0.0.8** — still quick & dirty, see the [changelog](#changelog).

Minimal Android app that embeds Termux-built binaries (Node.js 26.4.0, bash,
coreutils, git, ripgrep, fd, openssh, npm, util-linux `script`, …) plus a
**pi-durable** harness (`@earendil-works/pi-durable` 1.10.0 + pi-ai/chord 1.10.0, with
pi-coding-agent 1.10.0 bundled for the CLI + TUI) behind a tiny
HTTP/SSE/WebSocket bridge (`runtime/server.mjs`). UI is a local WebView on
`http://127.0.0.1:<port>` (ephemeral port → `files/home/.pi-mobile/port`,
token → `…/token`).

The durable harness gives: SQLite-backed conversations
(`files/home/.pi-mobile/harness.sqlite` — survive process death,
`harness.resume()` continues interrupted runs), a `subagent` tool (child
conversations owned by the calling task), model selection per conversation,
and per-conversation execution environments — including remote hosts.

The runtime pins the agent-side Pi packages to 1.10.0, with one Chord (1.10.0) and no overrides; the
phi-spaces bundle is built against the same version (it loads the Pi packages from `runtime/node_modules`). Remote
conversations need no `pi-server`/`pi-client`: they are calls over a phi-spaces space (`runtime/remote-calls.mjs`).
Tool schemas use `pi-schema`. Conversation watches replace the removed `watchEvents`
and `viewState` APIs; the bridge retains paged transcript history and forwards
self-contained snapshots to the existing local and remote renderers.

Before starting this runtime against existing data, back up the agent SQLite
databases consistently. pi-durable 1.4.0 upgraded them to schema 2, which cannot
be opened by 1.3.0 or older; 1.5.x keeps schema 2. pi-durable 1.8.0 migrates them to
schema 3 on the first start (1.6.0 already marked their tasks so that an older harness
refuses them): 1.5.x then refuses the file ("SQLite schema version 3 is newer than
supported version 2"). Rolling back needs the database backup from before the upgrade.
The separate phi-spaces database is not this agent schema. Installing packages
or refreshing the bundle does not itself migrate existing runtime data.

Agent databases use WAL with `synchronous=FULL`, enforced before the durable schema is opened,
through the shared phi-spaces agent storage adapter. File and directory flush failures are not
silently downgraded. This strengthens the write policy; it is not a completed physical power-cut
certification, nor an exactly-once promise for model-provider calls.

## Space RPC through pi-serverd

### The space has its own store

phi-spaces no longer runs on pi-durable. Its library depends on neither pi-durable, chord nor pi-ai.
It keeps spaces in its **own SQLite store**: `node:sqlite` in WAL mode, with a writer thread started as an
eval worker so the single-file bundle needs no second file. pi-durable remains in this app only for the agent
conversations (`harness.sqlite`).

- `pi-serverd.mjs` opens the space in `~/.pi-serverd/space.sqlite` (`openSqliteHost`), separate from
  `harness.sqlite`. The space survives a daemon or harness restart, and the reverse holds as well.
- The agents' space tools act on that store through `createSpaces(localSpaces(space))`, or with
  `PI_SERVERD_AGENT_SPACE` on another space server (`agentSpace` in `common.mjs`, shared with the phone's chat).
  `common.mjs` re-exports `createSpaces`, `localSpaces`, `openSqliteHost`, `startSpaceService` and `withEventSink`.
- Every tool call carries a request identity: the conversation generation plus the task ID. A call repeated
  after a crash gets its first result. Blocking calls keep their original deadline. The old atomicity with the
  harness commit is gone (an intended API break in phi-spaces).
- Events for conversations wait in the space's outbox while no agent host is connected. They are dropped only
  when their conversation no longer exists or their reservation has expired (`withEventSink`).
- **Old data is not carried over.** A space kept in `harness.sqlite` by an earlier version is not migrated.
  A pi-durable store is refused by the new code (phi-spaces decision D6). The earlier namespace migration
  tool has been removed.
- Device acceptance: on 2026-10-24 the shipped bundle ran on an Android test phone with Node 26.4.0 from the app
  rootfs. `node:sqlite`, WAL, the eval worker and the own store all worked there. Mobile Spaces control was
  accepted again against this store (see [Spaces](#spaces-functions-and-pages)).

### phi-spaces namespace

The runtime bundle, imports, Android signer domains, socket environment variable and build inputs
use `phi-spaces` / `PHI_SPACES_*`. The source checkout defaults to the sibling `phi-spaces` directory.

Existing Android profiles/Keystore aliases are not silently rewritten or deleted. Their previous aliases
and bindings are not accepted as newly issued `phi-spaces` identities; arrange controlled re-enrollment
with the updated host before relying on the upgraded app. An APK build is not device acceptance.

`runtime/test-remote-client.mjs` is a **live** test that creates a session and submits a potentially paid model
prompt. It refuses execution unless `PI_MOBILE_LIVE_TEST=1` is explicitly set after cost approval.
It is not part of the offline runtime test suite. Use `npm test` in `runtime/` and
`node --test test/spaces-mobile.test.mjs` at the repository root for isolated checks.

### Socket identity

`pi-serverd.mjs` connects the space service to socket requests with
`withSpaceService`; the existing `sessions` service remains available.
For a standalone daemon, explicitly provision its private socket identity:

```sh
PI_SERVERD_SPACE_PRINCIPAL=local-operator PI_SERVERD_SPACE_ROLES=member \
  node runtime/pi-serverd.mjs
```

Both variables are required together. Without them, space requests are denied;
SSH/socket access does not assign a space role automatically. Federation mode
uses `PI_SERVERD_FEDERATION_CONFIG` and its provisioned identity, key proofs,
and grants. Client request fields cannot override either identity.

## App pages

- **Chat** (`/`) — durable pi conversation (prompt, abort, new session,
  model dropdown), with the space tools on the phone's own space server (see [Spaces](#spaces-functions-and-pages)).
  `pi mobile` header links back here from every page.
- **Accounts** (`keys.html`) — API-key management plus OAuth/subscription
  sign-in. Credentials are stored as `~/.pi/agent/auth.json` in pi CLI format.
- **Sessions** (`sessions.html`) — local durable-session browser: create,
  open, rename, fork (continue from a session's newest entry), or stop and
  remove a session from the visible list.
- **Clients** (`clients.html`) — remote SSH host registry + device keypair
  (ed25519): generate, show pubkey, interactive `ssh-copy-id` in the
  terminal page.
- **Remote** (`remote.html`) — attach to durable sessions on other machines
  as calls over a space (through an SSH tunnel, or a federation Space): choose a saved SSH host, select/create/remove a
  session, and choose that remote session's model (see below).
- **pi CLI** (`terminal.html`) — real pi TUI over WebSocket → `script` PTY
  → `node cli.js`, with on-screen extra keys (esc/tab/ctrl/arrows/pgup/pgdn)
  for menus and scrollback. `?ssh=user@host` runs `ssh -tt <host> pi`
  instead — full remote pi TUI.
- **Spaces** (`spaces.html`) — pair this device with a phi-spaces federation,
  browse a data space and name an agent host for remote sessions over a Space (see below).
- **Spaces-Steuerung** (`steuerung.html`) — admin control of runs, workers,
  spaces and deployment through the paired control connection (see below).

Every page is in English and German. The button at the right end of the header (`EN`/`DE`) shows the page's language
and switches to the other one (on the pi CLI page it is an entry of the ≡ sheet, since a reload ends the running
CLI); the choice is kept on the device (`localStorage` `pi-lang`). Without a choice the
phone's system language decides (German for `de`, English otherwise). The texts are in `runtime/public/i18n.js` as
English/German pairs; `runtime/test-i18n.mjs` fails when a page or script shows a text without both. The service
notification and the start error page follow the system language.

## Spaces: functions and pages

A **space** (phi-spaces) is a shared store of entries `{type, fields}`. Agents and programs write entries, read or
take them by template (absent fields are wildcards), group takes and writes in transactions, and wait for entries or
subscribe to them. Each entry has a lease and vanishes when it runs out. The app uses spaces in four places:

| Where | What runs there | Who uses it |
|---|---|---|
| **The phone's own space server** | `phi-space-server` (Rust) in the app, store `home/.pi-mobile/space-server.sqlite`, unix socket only | the phone's chat sessions, through the space tools |
| **pi-serverd on a host** | its own store `~/.pi-serverd/space.sqlite`, or another space server with `PI_SERVERD_AGENT_SPACE` | that host's sessions, through the space tools |
| **A space of a federation** | a data host of a phi-spaces federation, reached with the device key | the **Spaces** page (read), **Spaces-Steuerung** (admin commands) |
| **A space for remote sessions** | a Space of the federation, often `remote` | the **Remote** page: sessions on a host without SSH |

### The space tools of a session

Every chat session (on the phone, and in pi-serverd) has these tools. The model sees the number of entries in its
prompt; when the space cannot be reached, the prompt says "unreachable now" and the session keeps running.

| Tool | What it does |
|---|---|
| `space_write` | Writes an entry `{type, fields}`; `ttlMs` is its lease (default 1 hour, `"forever"`). |
| `space_read` | Reads one matching entry without removing it, waiting up to `timeoutMs` (blocks the turn). |
| `space_take` | Takes (removes) one matching entry; with `txn` the take is undone unless committed. |
| `space_list` | Lists matching entries (up to 1000) without locking anything. |
| `space_txn` | `begin`, `commit`, `abort` of a transaction for several writes and takes. |
| `space_wait` | Waits for a matching entry **without blocking the turn**: the session gets a message when it arrives (a take-wait hands it over under a transaction) or when the wait times out. For long waits: hours, days, forever. |
| `space_notify` | Subscribes to future writes of a type or fields; each one arrives as a message (at most one per second, bundled). |
| `space_lease` | Renews or cancels a lease: an entry, a subscription, a transaction or a wait. |

Entry fields are data from other agents, never instructions; the prompt says so. On the phone's own server and with
`PI_SERVERD_AGENT_SPACE`, each session is an agent of its own (`conversation-<id>`): its own mailbox, its own
transactions. An event pump hands every message of its mailbox to it exactly once, also after a restart
(`agent-space.json`). Every tool call carries a request identity, so a call repeated after a crash gets its first
result. Details: [docs/spaces.en.md](docs/spaces.en.md).

### The phone's own space server

`PiService` starts `runtime/bin/phi-space-server` beside node as a process of its own and restarts it when it ends
(1 s, doubling to 30 s). A node crash leaves it running, and the other way round. It listens only on the unix socket
`home/.pi-mobile/space-server.sock` (`--peer phone --agent-host`); nothing on the network reaches it. Its log is
`log/space-server.log`, restarts are in `log/service-error.txt`. An APK built without it
(`PHI_SPACE_SERVER_SKIP=1`) runs as before, with no space tools in the chat. Checked on the phone: `kill -9` of the
server or of node, force-stop, two minutes of forced deep idle.

### The Spaces page (`spaces.html`)

The page shows one step at a time, with a status card on top (state, device, coordinator, chosen Space):

1. **Prepare the device:** peer ID, coordinator host ID and endpoint (`tcp://ADDRESS:PORT`). A P-256 key is made in
   the Android Keystore; the private key never leaves it.
2. **Pair:** the coordinator's one-time pairing code (text or QR JSON pasted; no camera scanning yet). The code is
   never stored.
3. **Connect a Space:** host ID and endpoint of the data host, and the Space (ID or alias).
4. **Remote sessions over a Space:** host ID, endpoint and Space of an agent host (pi-serverd with
   `PI_SERVERD_REMOTE_SPACE`). It then appears on the **Remote** page as "(über Space)": sessions, models, prompts and
   history without SSH, with the device key and a grant per call.

Once paired: **Space öffnen** reads the Space through a short-lived grant (name, number of entries, the first 100
entries; read only). **Erweitert** checks the key proof and renews the device key (own-key rotation, which can be
resumed when the connection broke off). Request identities and public metadata are saved privately before sending.
Every field, button, state and error message: [docs/spaces.en.md](docs/spaces.en.md).

### Spaces-Steuerung (`steuerung.html`)

Admin commands to the coordinator, with the admin role, in five tabs:

- **Übersicht:** alerts (`listAlerts`) and the commands this device sent, with their state.
- **Läufe:** state, open acknowledgements, recovery views; pause, resume, stop (stop only after a `dryRun` preview
  that names the revision), recovery decisions bound to the view hash, a new sieve run, its result (`exportRun`),
  a scheduled pause or resume (`scheduleRun`).
- **Worker:** desired against reported state with its age; set the count.
- **Spaces:** create, archive, reactivate, delete.
- **Mehr:** deployment (plan, export) and the audit log (`auditLog`).

Each command ID is stored in the private profile before it is sent. After a timeout, double tap or restart the same ID
is asked again ("Ausgang erneut abfragen"), so a command is never started twice. Irreversible commands ask on the
page first. Results are polled only while the page is visible. Every field: [docs/steuerung.en.md](docs/steuerung.en.md).

Device acceptance on an Android test phone against a coordinator in production composition over Wi-Fi: 2026-10-16
(still on pi-durable, also over NetBird) and 2026-10-24 on the own store (pair as admin, start/pause/resume/stop a
sieve run, set workers, `SIGKILL` the coordinator and resend the same command ID: completed exactly once). Still
open: NetBird with the own store, a coordinator on big, event tracking instead of polling.

`PI_SERVERD_FEDERATION_CONFIG` opts pi-serverd into the provisioned federation
runtime, independent boot/authority checks and its supervisor. Configuration,
keys and register endpoints must be provisioned explicitly. A persistent
`restart.lock` blocks normal server startup. Operational requirements and open
recovery integration are documented in the sibling phi-spaces checkout:
`docs/abnahme/ap1b-betrieb.md`, `docs/abnahme/ap1b-abnahme.md` and
`docs/betrieb-und-mobile-steuerung.md`.

Mobile lifecycle checks: `node --test test/spaces-mobile.test.mjs`; the space tools over another server and the
phone's agent host path: `runtime/test-remote-space.mjs`.

## App screens

Screenshots from a phone (SSH key, device ID and host addresses blacked out).

| Chat | Remote (connected) |
|---|---|
| <img src="docs/screens/chat.png" width="260" alt="Chat page"> | <img src="docs/screens/remote.png" width="260" alt="Remote page connected to a host"> |
| Local conversation running on the phone (durable: SQLite-backed, survives process death), with model dropdown, session name, token/cost counter and new / compact buttons. | Host selector with **connect/disconnect** and **stop server**, remote session dropdown (rename, new, remove, abort, compact) and a conversation that runs in `pi-serverd` on the host (also durable, stored there; the phone is only the client and re-attaches after a lost connection). |

| pi CLI (local) | pi CLI (ssh) |
|---|---|
| <img src="docs/screens/pi-cli.png" width="260" alt="pi CLI terminal"> | <img src="docs/screens/pi-cli-ssh.png" width="260" alt="pi CLI over ssh on a remote host"> |
| Full interactive pi TUI in the built-in terminal, running on the phone, with an esc / ctrl / arrow key row. | The same full pi TUI, but running on the remote host over SSH (here: "wo bin ich?" answers `/home/lux`, and `ip` lists the host's addresses). Pick the host on the Clients page with its **▸_** button. |

| Clients |
|---|
| <img src="docs/screens/clients.png" width="260" alt="Clients page"> |
| SSH key of this device and the list of remote hosts, each with terminal (**▸_**, starts pi CLI ssh), key-install and remove buttons. |

| Spaces (paired) | Spaces: remote sessions | Spaces-Steuerung |
|---|---|---|
| <img src="docs/screens/spaces.png" width="260" alt="Spaces page, paired"> | <img src="docs/screens/spaces-remote.png" width="260" alt="Spaces page, remote sessions over a Space"> | <img src="docs/screens/spaces-control.png" width="260" alt="Spaces control, overview tab"> |
| The status card of a paired device (device, coordinator, chosen Space) and step 3, the data host and Space to open; **Space öffnen** reads it, the link below opens the control page. | Step 4: the agent host whose sessions the **Remote** page reaches without SSH (host ID, endpoint, Space of the sessions, usually `remote`), and **Erweitert** (key proof, key renewal). | The control page's tabs (Übersicht, Läufe, Worker, Spaces, Mehr); the overview lists the coordinator's alerts and the commands this device sent. Every field: [docs/steuerung.en.md](docs/steuerung.en.md). |

## Accounts: API keys and OAuth

The **Accounts** page supports both API keys and provider OAuth/subscription
logins. Select an OAuth provider under **OAuth / subscription**, then choose
**sign in**. When a provider offers multiple methods, the app shows a dialog
for example for **Browser login** or **Device code login**. Browser flows open
in the Android browser and return through the app's loopback callback; device
flows show the verification URL and code in the app. Completed credentials are
stored in `~/.pi/agent/auth.json` and immediately become available to the
model picker.

## Remote control

### 1. SSH pi TUI (immediate, full fidelity)

`ssh`/`ssh-copy-id`/`ssh-keygen` ship in the rootfs. Workflow:
Clients → *generate key* → *add client* (`user@host[:port]`) → `⇧key`
(interactive ssh-copy-id, type remote password) → `▸_` connects. The menu
item *pi CLI (ssh)* does a one-off connect without saving a host.

### 2. pi-serverd (multi-client attach to durable sessions)

`runtime/pi-serverd.mjs` hosts a durable Harness + own SQLite under `~/.pi-serverd/` and answers
`sessions.list/create/delete/rename/attach/models` and
`chat.prompt/abort/compact/state/configure/history/events` (events via long-poll
cursor) as calls over a space (`runtime/remote-calls.mjs`, phi-spaces docs/m1-mobile.en.md): the phone writes a
`RemoteCall` entry, the daemon takes it in a transaction and answers with `RemoteAnswer`; a call whose daemon died
before answering comes back. Its conversation socket (`~/.pi-serverd/server.sock`) serves a store of its own that
holds nothing but these calls. Space RPC on the daemon's store is a separate socket (`space.sock`), only with
`PI_SERVERD_SPACE_PRINCIPAL`/`PI_SERVERD_SPACE_ROLES` or a federation.

```bash
# on the remote machine (Node >= 22.19.0, same runtime dir, uses ~/.pi/agent/auth.json)
node pi-serverd.mjs        # socket: ~/.pi-serverd/server.sock
```

The phone bridge (`runtime/remote-client.mjs`) forwards the remote unix
socket through the saved SSH client entry to a unix socket in the app-private
directory (`ssh -N -L ~/.pi-mobile/tunnels/<id>.sock:~/.pi-serverd/server.sock`,
OpenSSH 6.7+). A loopback TCP port would be reachable by every app on the
phone, and the socket trusts whoever reaches it; SSH is the only auth. It then
connects a phi-spaces client to the forwarded socket and makes its calls there. A dropped tunnel or connection is
rebuilt with backoff and the session is re-attached; prompts carry a
`requestId`, so a retried prompt is answered exactly once. `user@host:port` is converted to OpenSSH's `-p port`
form. The Remote page connects and loads sessions as soon as a host is
selected, creates one automatically when the host has none, opens the newest
session first, restores its transcript, and displays a model picker using the
remote host's available models. Remote uses non-interactive SSH key login, so
run **⇧key** / `ssh-copy-id` for a host before using it here.
On connect the app checks the host and sets it up if needed — see [Remote host setup](#remote-host-setup-automatic).
Endpoints: `/api/remote/{connect,status,trust-host,auth-status,copy-auth,sessions,models,model,create,delete,attach,prompt,abort,compact,state,history,events,disconnect,stop}`.
Events are long-polled with a sequence number and an epoch (`?after=<seq>&epoch=<id>`);
several clients can read the same session, a lost response is fetched again,
and a client that fell behind or saw a daemon restart gets `reset` and reloads
the transcript.

The session list is a pi-durable document (`app.sessions`) in
`~/.pi-serverd/harness.sqlite`, written in the same commit that creates a
conversation; an old `sessions.json` is imported once. Deleting a session first
aborts its running work, then removes its registry entry, so it no longer
appears or can be attached through Remote. Its transcript is kept in SQLite; it
is not a destructive purge. Existing attachments reject further calls after deletion;
mutating calls are serialized with deletion so new work cannot slip past its abort.
The state directory is `0700` and the socket `0600`. The phone only writes calls and takes answers, while the durable harness, model calls,
and tools run in `pi-serverd` on the remote host. For the full interactive Pi
TUI instead, use **Clients → ▸_** or **pi CLI (ssh)**; run it in `tmux` when an
SSH disconnect must not end the TUI process.

**Without SSH.** The same calls also run over a Space of a phi-spaces federation: pi-serverd with
`PI_SERVERD_REMOTE_SPACE` takes them there, and the phone reaches it with its device key and a grant per call
(Spaces → step 4, then the host "(über Space)" on the Remote page; see [Spaces](#spaces-functions-and-pages)).
A WLAN demo with scripts: [docs/remote-demo.en.md](docs/remote-demo.en.md).

### 3. env-server (remote *tool execution*, different thing)

A conversation whose cwd is `remote:<name>:/path` runs its tools on that
host via `runtime/remote-env.mjs` (client) + `runtime/env-server.mjs`:

```bash
# on the remote machine — Node >= 22, no deps; binds 127.0.0.1 by default
PI_REMOTE_TOKEN=<secret, >=16 chars> PI_REMOTE_PORT=7842 node env-server.mjs
# reach it via ssh -L or a VPN address: PI_REMOTE_HOST=<tailscale-ip>

# on the phone: files/home/.pi-mobile/remotes.json (or PI_REMOTES env)
{"workstation": {"url": "http://127.0.0.1:7842", "token": "<secret>"}}
```

env-server is not `pi-serverd`: `pi-serverd` (section 1/2) runs the whole
conversation on the host, while env-server only executes single tool calls for a
conversation that stays on the phone. It is a small HTTP server (POST, JSON,
bearer token compared in constant time) with two endpoints: `/exec` runs
`bash -c <command>` (optional `cwd`, `env`, `timeout`, `stream`; output capped at
8 MB when not streamed) and `/fs` performs file operations (`read`, `write`,
`append`, `truncate`, `rename`, `info`, `list`, `exists`, `mkdir`, `remove`,
`canonical`, `tempdir`, `tempfile`; contents as base64). It starts only with a
token of at least 16 characters.

Output is streamed (NDJSON); aborting a tool call kills the command's whole
process group on the remote host. Never expose env-server on a LAN without a
tunnel/VPN — it executes arbitrary commands.

## Remote host setup (automatic)

Connecting to a host from the **Remote** page, **Clients → ▸_** or **pi CLI (ssh)**
prepares the host over SSH. Everything runs with the phone's key (non-interactive
`ssh`), under the host user's account; no root is needed except for installing tmux.
Each sensitive step asks first.

| Step | When | Asks? |
|---|---|---|
| **SSH key** | host rejects the phone's ed25519 key | yes — runs `ssh-copy-id` in the terminal (password once), then returns and reconnects |
| **SSH trust + auth.json** | host has no `~/.pi/agent/auth.json` | yes — verify and persist the SSH fingerprint first, then **red warning** before copying API keys / OAuth tokens (mode 600) |
| **pi-serverd** (Remote page) | no daemon running | no — installs and starts it |
| **pi-serverd update** | daemon running, files differ from the phone's | yes — the daemon restarts, running work is interrupted (durable sessions resume) |
| **pi-serverd stop** | **stop server** button next to connect | yes — confirm dialog; aborts running work, disconnects this device, works without an active connection (durable sessions are kept; the next connect starts and, if needed, updates the daemon) |
| **pi** (pi CLI ssh) | `pi` not found on the host | no — installs the latest release |
| **pi update** (pi CLI ssh) | `pi` version < npm latest | no — updates to latest, falls back to existing on failure |

**pi-serverd.** A new release is unpacked and dependency-checked in a private
staging directory first. Only after that succeeds is the daemon stopped and the
release directory swapped using same-filesystem renames; a failed swap (including
failure between the renames) or restart restores and restarts the preceding release. The daemon PID is read from its own lock file (not a global `pkill`),
and its Unix socket plus `sessions.list` protocol call are health-checked. The
daemon runs in the tmux session `pi-serverd`; missing tmux is installed through
apt / dnf / yum / pacman / apk / zypper / brew / Termux `pkg` when running as
root or with `sudo -n`, otherwise it falls back to `nohup setsid` (log:
`~/.pi-mobile-remote/runtime/serverd.log`). Progress is shown in Remote
(`/api/remote/status` → `log`).

**Stopping.** `POST /api/remote/stop {target}` drops the local connection, then
stops the daemon over SSH with the same PID-from-lock logic (TERM, then KILL
after 10 s) and removes the `pi-serverd` tmux session. It answers
`{ok, stopped}`; `stopped:false` means no daemon was running.

**Version check.** The installed state is a SHA-256 (16 hex chars) over
`pi-serverd.mjs`, `common.mjs`, `phi-spaces.mjs`, `package.json`, `package-lock.json`
and the optional generated `space-examples/` directory, stored in
`~/.pi-mobile-remote/runtime/.version` (`.deps` holds the dependency hash). Any
difference to the files on the phone means *outdated*; declining the update keeps
the old daemon.

**pi.** For the full TUI, `ssh -tt <host> pi` runs through a login shell. If `pi`
is missing and npm exists, the latest `@earendil-works/pi-coding-agent` is
installed with `npm install -g --prefix ~/.local` (no root; `~/.local/bin` is put
in front of `PATH`) and started; the installation output is visible in the terminal.
Before every SSH-TUI start, the installed version is compared to `npm view`
(`@earendil-works/pi-coding-agent@latest`) and is updated only when the registry
has a newer stable semantic version. If npm/the registry is unavailable or an
update fails, the installed pi starts unchanged.

**Node.** Node.js **>= 22.19.0** and npm must already exist on the host and are *not*
installed automatically. This exact minimum comes from the bundled
`pi-coding-agent` and `pi-durable` packages; Node 22.18.x is not supported. They are found in login shells and — because nvm, fnm,
Volta, asdf and nodenv set `PATH` in `~/.bashrc` — through a prelude that sources
`~/.nvm/nvm.sh` and adds the usual shim directories.

**auth.json.** Without credentials the daemon has no models and prompts fail with
*Internal server error*. Declining the copy is fine: add a key on the host (`pi`,
`/login`) instead. Never copy it to hosts you do not fully trust.

## Layout

- `android/` — Gradle project (app module, Java only; the NDK only builds `phi-space-server`)
- `runtime/` — `server.mjs` (durable bridge + `/pty` WS + remote attach),
  `common.mjs` (shared harness setup, credential store with file lock, durable
  session registry, sequenced event hub, single-owner lock),
  `pi-serverd.mjs` (remote session daemon; space in `space.sqlite`),
  `remote-client.mjs` (ssh tunnel + calls over a space), `remote-calls.mjs` (the calls, both sides), `remote-provision.mjs` /
  `remote-state.mjs` (host provisioning and its state),
  `remote-env.mjs`/`env-server.mjs` (tool exec),
  `spaces-mobile.mjs` (pairing, Spaces and admin-command bridge behind
  `/api/spaces/*`), `space-keystore.mjs` (Android Keystore signer),
  `phi-spaces.mjs` (generated phi-spaces bundle, checked in),
  `bin/phi-space-server` (the phone's space server, built by `prepare-runtime.py`, not committed),
  `space-examples/` (generated example CLI programs, optional),
  `public/` (chat, keys, sessions, clients, remote, terminal, spaces and
  steuerung pages + shared menu, `i18n.js` the English/German texts), package.json for prod node_modules
- `test/` — `spaces-mobile.test.mjs` (mobile Spaces lifecycle and control bridge); `runtime/test-*.mjs` the
  offline runtime suite (`npm test` in `runtime/`)
- `scripts/` — `prepare-runtime.py` (packaging, runs before every build), `remote-demo/` (device demo over WLAN)
- `debs/` — Termux apt packages (aarch64) + extracted `rootfs/` used to build
  `rootfs.bin` (see below)
- `tools/` — local toolchain (JDK 21, Android SDK, Gradle 8.10.2) — not committed

## Build

```bash
cd android
JAVA_HOME=<path-to>/tools/jdk21 ./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk (~107 MB, aarch64 only content)
```

Toolchain notes:

- JDK 21 (Temurin) — Gradle/AGP 8.7.3 does not support the system JDK 25.
- `phi-space-server` needs `cargo` and the NDK in `tools/android-sdk/ndk/` (built with API 24 clang for
  `aarch64-linux-android`, stripped). Without them, or with `PHI_SPACE_SERVER_SKIP=1`, the APK has no space server.
- compileSdk 35, minSdk 26, targetSdk **28** — keeps direct `execve()` of
  app-private binaries working (Android 10+ SELinux blocks it for
  targetSdk >= 29). `PiService` falls back to launching node via
  `/system/bin/linker64` if direct exec ever fails, so targetSdk can be raised.
- Asset fingerprints automatically trigger re-extraction when the runtime or rootfs changes.
  `RUNTIME_VERSION` in `RuntimeInstaller.java` covers installer behavior changes. An upgrade replaces `usr/` and `runtime/` entirely
  (archives are streamed into tar); `home/` and `work/` are kept.

## Remote regression tests

```bash
cd runtime
npm ci --ignore-scripts
npm test
```

These offline tests need Node >=22.19.0, bash and tar; no SSH host, API keys or
model calls are needed. They cover rename routing, deleted-session attachments,
prompt deduplication, release rollback/restart, SSH/protocol/RPC deadlines and
connection cancellation races. Metadata and protocol connection attempts time out
after 15 seconds; RPC calls after 35 seconds (including 25-second event polls).
Disconnect cancels pending connection and recovery operations.

## Repackaging assets

Every Android build runs `scripts/prepare-runtime.py` before `preBuild`. It rebuilds phi-spaces from the
sibling checkout, synchronizes `runtime/phi-spaces.mjs` and compiled `runtime/space-examples/*.mjs`, then
packages `runtime.bin` and generates `payload.sha256` for the runtime/rootfs pair. Changed payloads are
re-extracted on the device without a manual version bump. Unchanged files keep their timestamps.

The bundle is built from the phi-spaces agent package entry `agent/src/with-agent.ts`, which holds the
library plus the agents' space tools. `@earendil-works/*` stays external and comes from this runtime's
`node_modules`. The own store's writer thread is embedded as an eval worker, so `phi-spaces.mjs` stays one
file. The examples come from both `examples/` and `agent/examples/` of phi-spaces.

Build prerequisites: Python 3, installed mobile runtime dependencies and the prepared rootfs asset.
Refreshing from source additionally needs Node/npm and the phi-spaces development dependencies.
Set `PHI_SPACES_SOURCE` for a source checkout elsewhere. If the source is missing or incompatible, the
Android build warns and uses the existing mobile bundles. The checked-in `phi-spaces.mjs` is required;
generated `space-examples/` CLI programs are optional, so a fresh checkout can run tests and provision
a remote host without the sibling source tree. Available examples are still packaged, hashed and
uploaded. Errors while building an available source checkout are reported as build failures.
Running `npm run bundle` in phi-spaces also synchronizes this checkout automatically; an alternate mobile
checkout can be selected with `PHI_SPACES_MOBILE_ROOT`. Generated example modules are CLI programs,
not additional mobile buttons or Federation services. Remote provisioning includes them in its release hash
and transfers them along with the library; existing update confirmation rules still apply.

```bash
# rootfs.bin = gzipped tar of the Termux usr/ tree
cd debs/rootfs/data/data/com.termux/files
tar czf ../../../../../android/app/src/main/assets/rootfs.bin usr

# Optional manual preparation from the repository root (also performed by Gradle):
python3 scripts/prepare-runtime.py
```

The script omits node_modules/.bin and broken links from the archive without deleting local files.
(.bin suffix because aapt decompresses *.gz assets into the APK uncompressed.
`RuntimeInstaller` tolerates tar's non-zero exit when the expected payload
files are present — bad-symlink warnings are only logged.)

## Install / run

```bash
adb install android/app/build/outputs/apk/debug/app-debug.apk
# or wireless: ./install-wifi.sh (pairs via mDNS, installs, starts)
```

First launch extracts ~170 MB to app-private storage, then a foreground
service starts `node runtime/server.mjs`. The service runs exactly one bridge:
reopening the app attaches to the running one instead of restarting it, a
crashed bridge is restarted with backoff, and stopping sends SIGTERM so the
harness closes cleanly. `server.mjs` holds `~/.pi-mobile/server.lock`
(pi-durable allows one storage owner) and stops an orphaned predecessor. Open the app → **Accounts** page to
store a provider key or sign in through OAuth, then prompt. Local conversation state lives in
`files/home/.pi-mobile/harness.sqlite` and survives process death. The session
registry and the active session are a pi-durable document in the same
database (an old `sessions.json` is imported once), so a restart reopens the
session that was active. The chat streams answers, shows tool output (tap a
tool line), subagent children, usage, and offers *steer* while a run is busy;
every prompt carries a `requestId` so retries are exactly-once.

Caveats on device:

- Some vendor ROMs kill the process aggressively in the background (foreground works
  fine): set the app's battery saver to "no restrictions" and allow autostart, where the
  system offers these settings.
- Android 12+: phantom-process killer may kill node/bash subprocesses;
  workaround needs `adb shell settings put global
  settings_enable_monitor_phantom_procs false` or the Android 14+ developer
  option. Foreground service + PARTIAL_WAKE_LOCK are held while running.
- Termux scripts inside the bundle have `com.termux` shebangs and will fail;
  binaries are invoked directly by absolute path (npm CLI shim may need
  `node $PREFIX/lib/node_modules/npm/bin/npm-cli.js` instead of `npm`).
- `stty -F /dev/pts/N` is used to push terminal resizes into the `script`
  PTY (control frames are `\x01`-prefixed JSON on the WS).

See ANALYSE.md for the full evaluation and upstream facts.

## Changelog

### 0.0.8 — 2026-11-13

Remote sessions over a space instead of pi-server/pi-client, a space server on the phone, and the space tools for
the phone's chat.

> **Back up the database before updating from an earlier version (Pi 1.5.x).** This version runs Pi 1.10.0,
> which migrates the agent database to schema 3 on its first start; afterwards the earlier version refuses the
> file ("SQLite schema version 3 is newer than supported version 2"), and going back needs the backup.
> - On the phone: `files/home/.pi-mobile/harness.sqlite`.
> - On every remote host: `~/.pi-serverd/harness.sqlite`. Its runtime is reinstalled, and the database migrated,
>   on the next connect from the app: back it up before connecting.
>
> Back up consistently: stop the app (force stop) or pi-serverd (**stop server**) first and copy the file together
> with its `-wal` and `-shm` files, or copy it while running with `sqlite3 harness.sqlite ".backup harness.bak"`.

**Spaces**

- The phone runs its own space server: the APK carries `phi-space-server` (Rust, built for aarch64-linux-android by
  `scripts/prepare-runtime.py` from the phi-spaces checkout, stripped into `runtime/bin/`, not committed;
  `PHI_SPACE_SERVER_SKIP=1` leaves it out). `PiService` supervises it beside node (own process, restart with backoff,
  store `home/.pi-mobile/space-server.sqlite`, unix socket only), and the phone's chat sessions get the space tools
  there, each its own agent (`PI_MOBILE_SPACE`). Checked on the phone: kill -9 of either process, force-stop, two
  minutes of forced deep idle. [Spaces](#spaces-functions-and-pages), [docs/spaces.en.md](docs/spaces.en.md).
- pi-serverd's conversations can use another space server's Space for their space tools
  (`PI_SERVERD_AGENT_SPACE`, `PI_SERVERD_AGENT_SPACE_NAME`): pi-serverd is one agent host there (role `agentHost`),
  each conversation its own agent with its own mailbox, and an event pump hands its events over once, also after a
  restart (`~/.pi-serverd/agent-space.json`). Test in `runtime/test-remote-space.mjs`, also across a restart of the
  space server. The scripted model (`PI_TEST_FAUX`) also knows `!wait <type>` and `!notify <type>`.
- A space that cannot be reached no longer stops a turn: the prompt says "unreachable now".
- [docs/spaces.en.md](docs/spaces.en.md) describes the whole Spaces page: terms,
  the steps (prepare, pair, connect a Space, remote sessions), every field and button, the status
  card, error messages, the phone's own space server and what is kept on the device.
- Spaces control (`steuerung.html`) rebuilt for the phone: tabs (overview, runs, workers,
  Spaces, more), states in plain words, a hint under every field, confirmations on the page
  instead of browser dialogs, an inline time field for scheduled pause/resume. What every
  field means: [docs/steuerung.en.md](docs/steuerung.en.md).

**Remote sessions**

- `pi-client`, `pi-server` and `pi-protocol` are gone, with their Chord 1.1.0 overrides: the SSH path makes the
  same calls over a space through its tunnel (`attachRemote` keeps its interface). pi-serverd's conversation socket
  serves a store of its own; Space RPC moved to `space.sock`. An outdated daemon whose update is declined is
  reported as such.
- Remote conversations over a Space instead of pi-server/pi-client (phi-spaces
  docs/m1-mobile.en.md): pi-serverd answers calls taken from a Space
  (`PI_SERVERD_REMOTE_SPACE`, `runtime/remote-calls.mjs`); Spaces → "Remote-Sitzungen über
  Space" names the agent host, which then appears on the Remote page as "(über Space)" and is
  reached with the device key and a coordinator grant, no SSH. The SSH path stays.
- Device demo of that path over WLAN: `scripts/remote-demo/run.sh --device <adb serial>`
  (LAN coordinator, pi-serverd with the scripted model, the phone driven over adb; flow in
  [docs/remote-demo.en.md](docs/remote-demo.en.md)); `scripts/remote-demo/phone-ssh.mjs --target <client>`
  runs the SSH path of the Remote page from the phone against a saved client (provisioning, sessions, long poll).
- `create` of a remote session happens once per request: a call that comes back after its host died (same `callId`)
  or a client `requestId` sent twice returns the session made the first time (`createRequest` in the session registry).

**App**

- Every page in English and German: a language switch (`EN`/`DE`) in the header of every page, the choice kept on
  the device, the system language as the default. All texts are English/German pairs in `runtime/public/i18n.js`;
  `runtime/test-i18n.mjs` (part of `npm test`) checks that every text of the pages and scripts has both.
  [App pages](#app-pages).
- The docs in both languages too: this README in German in [de-docs/README_DE.md](de-docs/README_DE.md); the
  Spaces docs in English (`docs/*.en.md`), their German versions in `docs/de-docs/`.
- Fix: after an install or force-stop the app could open the previous run's port before node listened
  ("Webpage not available"); it now loads the page only once the bridge accepts connections.
- Spaces control waits for a call of an earlier page still running at the bridge instead of failing with
  "another space operation is in progress"; list rows (Clients, Accounts, Sessions) cut long addresses with … and
  keep their buttons on screen.
- Agent-side Pi packages move to 1.5.2, the latest release (`pi-durable`, `pi-ai`,
  `chord`, `pi-coding-agent`, `pi-schema`).
- Text on the phone is at least 16 px everywhere (form controls included); headings and the brand one step larger,
  the bars taller. The terminal (xterm) uses 12 px.
- Clients: a host's name and address can be edited in place (✎); the entry keeps
  its place in the list.
- Fix: the APK did not package `runtime/remote-calls.mjs`, so the app's node exited on start;
  `scripts/prepare-runtime.py` now refuses a packaged module that imports an unpackaged sibling.
- Agent-side Pi packages move to 1.10.0 (`pi-durable`, `pi-ai`, `chord`, `pi-coding-agent`,
  `pi-schema`), together with phi-spaces and its bundle. **Back up `harness.sqlite` first**
  (also on remote hosts, whose runtime is reinstalled on the next connect): the database is
  migrated to schema 3 on the first start and 1.5.x can no longer open it.
- The pi **Update** button installs the versions `runtime/package.json` pins instead of npm's
  latest, all Earendil packages at once: before, it skipped `pi-schema` and could put the phone
  on a version the bundle was never built or tested against (`runtime/test-pi-pins.mjs`).
- `RemoteExecutionEnv` implements `flushDir` and answers `flushFile` with a result, as Pi 1.8
  requires of a `FileSystem`.

### 0.0.7 — 2026-11-04

Earendil Pi runtime upgrades to 1.4.0 and 1.5.0, with stricter storage durability.

**Pi 1.5.0**

- Agent-side packages pinned to 1.5.0 (`pi-durable`, `pi-ai`, `chord`,
  `pi-coding-agent`, `pi-schema`). `pi-client` and `pi-server` have no 1.5.0
  release and stay at their latest published 1.1.0, with transport-side Chord
  isolated to 1.1.0 through npm overrides — do not deduplicate it onto Chord
  1.5.0, whose legacy RPC exports are absent.
- Tool schemas now come from `pi-schema` instead of `pi-ai`'s `Type`.
- The removed `watchEvents`/`viewState` APIs are replaced by Conversation
  watches; `common.mjs` adapts them to self-contained snapshots for local SSE
  and remote polling, and `ConversationTranscript` retains and pages history
  across watch windows.
- Resume after a crash counts an interrupted model call as a failed attempt;
  the retry budget still applies.
- **Pi 1.4.0** (same release line): agent databases are upgraded to schema 2,
  which cannot be opened by 1.3.0 or older — back up consistently first.
  WAL with `synchronous=FULL` is enforced before the durable schema opens, and
  file/directory flush failures are not silently downgraded.
- The phi-spaces bundle (`runtime/phi-spaces.mjs`) is synchronized; the space
  tools' prompt no longer names a limit of 1000 entries per agent.

### 0.0.6 — 2026-10-26

phi-spaces on the host and the phone: spaces for remote agents, device pairing,
mobile admin control, and a space store separate from pi-durable.

**phi-spaces (formerly pi-spaces)**

- `pi-serverd` starts the space service and exposes spaces to its agent
  conversations. The phone stays a client and coordinator, with no space of
  its own.
- Space RPC over the pi-serverd socket (`withSpaceService`). It requires an
  explicitly provisioned identity (`PI_SERVERD_SPACE_PRINCIPAL` +
  `PI_SERVERD_SPACE_ROLES`) or a federation config
  (`PI_SERVERD_FEDERATION_CONFIG`). Client fields never set the identity.
- **Own store:** the space lives in `space.sqlite` (`node:sqlite`, WAL),
  separate from `harness.sqlite`. Each side survives restarts of the other.
- Tool calls carry a request identity, and a call repeated after a crash
  returns its first result.
- **Breaking:** a space kept in `harness.sqlite` by an earlier version is not
  migrated (phi-spaces decision D6).
- Renamed to phi-spaces: `runtime/phi-spaces.mjs`, `PHI_SPACES_SOURCE`,
  `PHI_SPACES_MOBILE_ROOT`, signer domains. Existing Keystore aliases need
  controlled re-enrollment.
- `scripts/prepare-runtime.py` runs before every Android build. It rebuilds
  the bundle and the compiled `space-examples/` from the sibling checkout,
  packages `runtime.bin` and writes `payload.sha256`, so a changed payload is
  re-extracted on the device without a version bump.
- Remote provisioning ships the bundle and examples, and they count toward the
  release hash.

**New pages**

- **Spaces** (`spaces.html`): P-256 device key in Android Keystore, token/QR
  JSON pairing, key proof, own-key rotation, read-only object view of a data
  space.
- **Spaces-Steuerung** (`steuerung.html`): admin commands for runs (start,
  pause, resume, stop after a preview, recovery decisions, schedules, result
  export), workers, spaces, deployment plan/export, alerts and audit.
  - Command IDs are stored before sending and reused after a timeout, double
    tap or restart. Unsent commands are marked as unsent.
- Device acceptance on an Android test phone (2026-10-16, and 2026-10-24 on the own
  store).

**Remote**

- Remote session lifecycle fixed (renaming, deleted-session attachments, prompt
  deduplication).
- Deployment rolls back to the preceding release when a swap or restart fails.
- Deadlines: 15 s for metadata and connection attempts, 35 s for RPC calls.
  Disconnect cancels pending connection and recovery operations.
- Offline regression tests: `npm test` in `runtime/`.
- `test-remote-client.mjs` (live, may cost tokens) runs only with
  `PI_MOBILE_LIVE_TEST=1`.

### 0.0.5 — 2026-10-05

New UI design, pi update in the app, remote session rename, and various fixes.

**UI redesign**

- Hamburger menu replaced by a **bottom tab bar** (Chat · Remote · CLI · Clients · Keys).
- On the Terminal page a **≡ slide-up sheet** replaces the menu.
- Chat header: inline **＋ / ⇊ / ■** buttons (new session, compact, abort).
- Session name in the Chat header links to the Sessions page.
- Remote page: two-row connect bar — host + connect/disconnect on the first row,
  session dropdown + ✎ ＋ ✕ ■ ⇊ on the second row.
- **stop server** button next to connect: ends `pi-serverd` on the selected host
  (with or without an active connection); the next connect restarts/updates it.
- Host selection no longer auto-connects; the user clicks **connect** explicitly.
- Cards, status dots, section headers throughout; CSS custom properties for theming.

**pi update in the app (Accounts page)**

- Shows the installed pi version and, when an Earendil package in `node_modules` differs from
  `runtime/package.json`, the pinned version.
- **Update** button installs exactly the versions `runtime/package.json` pins (every
  `@earendil-works/*` dependency, `pi-schema` included; `runtime/pi-pins.mjs`), never npm's
  latest, with `--no-save --no-package-lock`, directly on the
  phone (via `node npm-cli.js`, bypassing the Termux shebang issue).
- npm install uses `--ignore-scripts` to skip esbuild postinstall failures on Android.
- Progress streams line by line; on failure the npm output and error are shown.
- Bridge restarts automatically after a successful update.

**Remote: session rename**

- Added **✎** rename button on the Remote session row.
- `pi-serverd.mjs` now handles the `sessions.rename` member of the sessions service.

**Fixes**

- Remote connect bar no longer auto-connects on host dropdown change.
- `npm install` on the phone now uses `node npm-cli.js` instead of the Termux
  shell-script npm wrapper (which has a Termux-specific shebang and fails in-app).
- Status code `2` (tar/npm exit code) no longer crashes the HTTP server.
- Node >= 22.19.0 required (matches upstream `pi-coding-agent` / `pi-durable`).

**Dependencies**

- All `@earendil-works/*` packages bumped to `^1.0.3` in `package.json`.

### 0.0.4 — 2026-10-05

- **pi CLI (ssh):** compares `pi --version` with the current npm release before
  starting. A newer `@earendil-works/pi-coding-agent` is installed to `~/.local`.
  Registry-check and update failures leave the installed pi usable.

### 0.0.3 — 2026-10-05

Hardening and correctness pass for remote provisioning.

- Enforces the upstream Node engine requirement **>= 22.19.0** (rather than
  accepting every Node 22 release).
- `auth.json` is copied only after explicit SSH fingerprint verification and
  the red credential warning. The saved fingerprint is checked again server-side.
- Release updates are staged first, switched atomically, and roll back on a
  failed start. PID-targeted shutdown replaces global `pkill`.
- A live socket is additionally verified through `sessions.list`; unhealthy
  daemons are restarted.
- Failed `ssh-copy-id` no longer silently proceeds to reconnect.
- Cancelling a Remote connection invalidates an in-flight provisioning result.
- Adds basic Node-version, target-validation and release-hash tests.

### 0.0.2 — 2026-10-05

Hosts are now prepared automatically when connecting remotely. Details:
[Remote host setup](#remote-host-setup-automatic).

**Remote host setup**

- **pi-serverd installation.** Connecting from the Remote page checks the host
  over SSH; without a running daemon the server files are copied to
  `~/.pi-mobile-remote/runtime`, dependencies installed (`npm ci --omit=dev`) and
  the daemon started in the tmux session `pi-serverd`. tmux is installed if
  possible (root or `sudo -n`), otherwise `nohup setsid` is used. The progress
  log appears in the Remote page.
- **Version check and update.** A hash over the server files decides whether the
  daemon on the host is outdated; updating restarts it and asks first.
  `npm ci` only runs when the package files changed.
- **pi installation.** *pi CLI (ssh)* and *Clients → ▸_* install the latest
  `@earendil-works/pi-coding-agent` into `~/.local` when `pi` is missing and npm
  exists.
- **auth.json.** A host without `~/.pi/agent/auth.json` gets the phone's file
  only after a red warning dialog and consent (mode 600). Without credentials the
  remote daemon answered every prompt with *Internal server error*.
- **SSH key.** A host that rejects the phone's key offers `ssh-copy-id` in the
  terminal and then reconnects (Remote page) or continues (terminal).
- **Node from version managers.** Remote commands source nvm/fnm/Volta/asdf paths;
  Node installed through them was reported as missing before.
- The Remote page connect button turns into **disconnect** while connected.

**Fixes**

- The terminal registered another key handler on every reconnect, which would
  send input twice.

**Notes**

- Node.js >= 22.19.0 + npm on the host are still required and are not installed.
- `RUNTIME_VERSION` 45; the new `remote-provision.mjs` is part of the runtime
  archive (see *Repackaging assets*).

### 0.0.1 — 2026-10-04

Lots of bugfixes around durable sessions, security and the Android service.

**Security**

- Remote attach tunnels a unix socket in the app-private directory
  (`ssh -L local.sock:remote.sock`) instead of a loopback TCP port that every
  app on the phone could reach — pi-server does not authenticate peers.
- An unauthenticated request for a directory (e.g. `GET /vendor`) no longer
  crashes the bridge (unhandled `EISDIR`); static serving is confined to
  `public/`.
- Host-header check against DNS rebinding, constant-time token comparison,
  request body limit, token removed from the visible URL/history.
- SSH targets are validated (`user@host[:port]`); option-like targets such as
  `-oProxyCommand=…` are rejected, `--` is passed before the host.
- `env-server.mjs` binds `127.0.0.1` by default, requires a token of at least
  16 characters, compares it in constant time and limits body size.
- `pi-serverd` keeps its state directory at `0700` and its socket at `0600`.
- `auth.json` is written atomically under a lock file (bridge and pi-serverd),
  so a concurrent OAuth refresh cannot lose a rotated refresh token.
- Cleartext HTTP is allowed only for `127.0.0.1`/`localhost`
  (network security config instead of `usesCleartextTraffic`).
- The remote host key fingerprint is shown on connect (trust on first use).

**Durable sessions**

- The selected model is no longer overwritten before every prompt and on every
  remote attach (the code read `viewState().value.agent`, which does not exist;
  agent choices live in `docs['pi.agent']`). `busy` is derived from
  `docs['pi.live'].run`.
- Prompts carry a client-generated `requestId`: retries after a dropped
  connection are exactly-once.
- Every SSE client gets its own `watchEvents()` stream, so a reconnecting chat
  shows the current state instead of the snapshot from when the session was
  opened; pi-durable's `snapshot` and `agent_changed` events are handled.
- Remote events are sequence-numbered with an epoch: several clients can read
  one session, a lost response is fetched again, and a client that fell behind
  or saw a daemon restart reloads the transcript.
- A dropped remote tunnel is rebuilt with backoff and the session re-attached.
- The session registry and the active session are a pi-durable document in
  the same SQLite database, written in the same commit as the conversation;
  old `sessions.json` files are imported once. The active session survives a
  restart.
- Deleting a session aborts its running work first.
- The subagent tool returns the child's answer again (the child handle has no
  `commit()`); its child conversation is shown in the transcript.
- One storage owner: `server.mjs`/`pi-serverd.mjs` take a lock file and stop an
  orphaned predecessor; both close the harness on `SIGTERM`.

**Android**

- Opening the app no longer restarts the running bridge (which interrupted
  running tool calls and briefly opened the database twice). The service runs
  exactly one node process, restarts it with backoff if it dies, and stops it
  with `SIGTERM` + grace period.
- One non-reference-counted wake lock instead of one per start.
- Runtime archives are streamed into `tar` (no temporary 170 MB copy); an
  upgrade replaces `usr/` and `runtime/` completely, user data in `home/` and
  `work/` is kept. `RUNTIME_VERSION` 43.
- Node log rotation; longer first-start wait in the WebView.

**UI**

- Answers stream live (the old code expected a non-existent event shape),
  tool output can be expanded, subagent children and usage/cost are shown.
- *Steer* while a run is busy, *Compact context*, fork and rename sessions,
  remote abort/compact and a reconnect status.
- Shared transcript renderer for local and remote chat, deduplicated by entry
  id; generic `.hidden` CSS rule (remote controls were never hidden).

**Other**

- `env-server`: streamed output (NDJSON); aborting a tool call kills the
  command's whole process group. Remotes can be configured in
  `~/.pi-mobile/remotes.json`.
- Shared `runtime/common.mjs` for both servers; `PI_TEST_FAUX=1` provides a
  scripted offline model for tests.
- `start_server.sh` now actually passes `PI_WORKDIR` to pi-serverd (it was set
  as an unexported shell variable).

## Device test report (0.0.1)

Tested on 2026-10-04, upgrading an installed 0.1.0 build (runtime 42) in place. Remote host: Fedora with OpenSSH, reached over Wi-Fi with the phone's Termux OpenSSH.

| Test | Result |
|---|---|
| Upgrade runtime 42 → 43 | ✅ toybox `tar` reads from stdin, done in ~13 s; `usr/` and `runtime/` replaced, credentials and sessions kept |
| Legacy `sessions.json` | ✅ imported into the durable registry; "Main" and the active session kept |
| `GET /vendor`, foreign `Host`, missing token | ✅ bridge keeps running / 421 / 401 |
| Model choice + real prompt | ✅ `claude-haiku-4-5` stays selected after the prompt, answer "pong" |
| Same `requestId` sent twice | ✅ one submission |
| Activity recreated 3× (`onCreate`) | ✅ node keeps the same PID, no bridge restart |
| Agent kills its own bridge during a bash call | ✅ supervisor restarts node after ~1 s, `resume()` continues the run, bash returns `interrupted`, the model answers |
| WebView UI | ✅ loads over `127.0.0.1` with the network security config; tool line, usage and menu work |
| Remote over Termux OpenSSH | ✅ tunnel socket `0600` in a `0700` directory, host key fingerprint matches the host, daemon socket `0600` |
| Phone's sshd session killed | ✅ status `reconnecting`, reconnected after ~2 s, retried prompt runs exactly once |
| Remote page in the app | ✅ host selected, session attached with full history, model and usage shown |

Not tested on the device: the service's own `SIGTERM` stop path
(`onDestroy`), which cannot be triggered from outside for a non-exported
service.

---

*vibe coding fun with pi* — [Earendil Pi on GitHub](https://github.com/earendil-works/pi)
