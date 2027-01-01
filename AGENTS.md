# Project checks

- Offline runtime suite: `npm --prefix runtime test`.
- Mobile Spaces suite: `node --test test/spaces-mobile.test.mjs`.
- Cross-project acceptance (the bundle in a real pi-serverd): `npm --prefix ../phi-spaces run test:agent`.
- Do not run `runtime/test-remote-client.mjs` without explicit approval: it creates a real remote session and may make paid model calls.

# Runtime dependencies

- Agent-side Earendil packages are pinned to 1.10.0, the same version as phi-spaces (`spaces/agent`); move both together and rebuild the bundle. Schema builders come from `@earendil-works/pi-schema`.
- The in-app pi update installs exactly the pins of `runtime/package.json` (`runtime/pi-pins.mjs`), never `@latest`. A Pi upgrade migrates `harness.sqlite` one way: back it up first.
- Remote conversations need no pi-server/pi-client: pi-serverd answers them as calls over a space (`runtime/remote-calls.mjs`), on its conversation socket (reached over SSH) and optionally over a federation Space. One Chord, 1.10.0, no overrides.
- `runtime/common.mjs` adapts Conversation watches to self-contained snapshots for local SSE and remote polling. ConversationTranscript retains and pages history across watch windows.
- Regenerate `runtime/phi-spaces.mjs` and the mobile example modules using `npm --prefix ../phi-spaces run bundle`; do not hand-edit generated bundles.

## Processes and containers

(Lux, 1 January 2027; holds for every agent.)

- End only processes you started yourself, and by their number (PID): note it when you start one.
- No `pkill`, `killall` or `kill` by name or pattern. It can hit yourself, the running script or someone else's server.
- Stop containers only by your own project's name.
- Every command that waits needs a time limit (`timeout 60 …`, a loop with a last round).

## Tests

- Run only the tests a change needs. The full suite only when it is necessary, never as a matter of course.
