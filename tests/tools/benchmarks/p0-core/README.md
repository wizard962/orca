# Desktop P0 calibration

Run from the repository root with the pinned dependencies, Electron runtime and a fresh
`pnpm build:electron-vite --mode e2e` build of the revision being measured. Check the actual
build revision before starting. The recorded SHA is the checkout's HEAD. Do not rebuild or
switch branches during a pair. Run **one scenario at a time** on a dedicated machine.

```sh
export ORCA_BACKGROUND_LAUNCH=1
export P0_CONDITIONS='lab-1 AC 1200x800@1x Ethernet no-proxy no-other-load recorder-off'
pnpm bench:p0:smoke empty-cold
pnpm bench:p0:aa restore-warm
```

Use real conditions in this non-secret label. Record power mode, monitor scale, OS,
network/proxy, shell, cache policy and instrument versions. Pin the primary work area
to 1200×800 on an isolated display for the stock idle, jank and terminal scripts, which
inherit it. Startup seeds request 1200×800 bounds. Fleet and independent terminal runs
set a 1200×800 Playwright viewport. Keep the same display and window decorations across
runs. Hidden results cannot stand in for visible interaction.

Each command prints a new short temporary root. Each repetition uses a fresh HOME,
temporary directory and user data, without the launching Orca's environment. No packaged
app or owner profile is used. The stock dev harness picks a free CDP port. On Windows
only `daemon` is enabled here because the shared daemon cleanup uses POSIX process
identity checks. Use native harnesses in a dedicated Windows VM for other groups. Never
reuse or remove another run's directory. Raw harness output, app logs, stub receipts and
profiles are local only and may contain paths or secrets. Share numeric summaries only.
Check for surviving children before discarding a run, especially after interruption.

## Frozen workload

`smoke` runs A1 and A2 once each for startup, daemon, idle or jank and always marks
insufficient samples. `smoke stream` uses the full seed with 10 history turns and 30 seconds of streaming. Parking and stream endpoints include the Electron process ledger and the observed renderer’s private bytes. Missing counters stay null. `aa` uses the counts below. Each row is a separate invocation.

| Scene                       | Seed and measurement per round                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| empty-cold / empty-warm     | 10 fresh app processes, 0 cache files, no workspaces, only window geometry. Cold has no daemon at launch. Warm starts a real current-protocol daemon first, checks its nonce-backed PID and requires daemon-current-ready. No reused app cache.                                                                                                                                                           |
| restore-cold / restore-warm | Same matrix, two local Git roots, 100 saved terminal tabs each, main plus a local workspace claim in window-list v1. Synthetic PTY IDs do not prove live shell continuity.                                                                                                                                                                                                                                |
| daemon                      | 10 fresh bench:daemon-coldstart launches with recycled PID fixtures and 15 s linger. Keep separate from ordinary cold startup.                                                                                                                                                                                                                                                                            |
| idle                        | bench:idle-cpu, four worktrees, hidden, 20 s warmup then 120 s at 1 s cadence. Smoke uses 2 s + 10 s. CPU seconds/min = mean total CPU % × 0.6. RSS includes shared mappings.                                                                                                                                                                                                                             |
| jank                        | bench:main-thread-jank, one active repo, hidden, no log stream, 20 s warmup then 60 s. Harness check only. Visibility-gated probes may never run.                                                                                                                                                                                                                                                         |
| chat                        | fleet-gate-chat-memory, 10 then 200 live idle Claude stubs, one initial turn each. 15 s startup and chat settle. Pressure signal, 60 s release, lowest main footprint over 60 s at 5 s cadence.                                                                                                                                                                                                           |
| soak                        | Two independent 1 h fleet-gate-app-memory-soak runs per round. 10 then 200 chats, ~8 KB replies, one follow-up per 10 s, checkpoint every 15 min plus end. Checkpoint pauses excluded from load time. Preserve missed sends, displays and receipts, invalidate above 5%.                                                                                                                                  |
| stream                      | One mounted stub session, 100 completed long-reply turns targeted (200 user/assistant messages), then stream-load for 300 s, 200 ms tick, tool step each 25 ticks, heap every 5 s. Verify actual delivery before attribution.                                                                                                                                                                             |
| resource                    | bench:cold-park-resource, 16 linked worktrees plus primary, 2,000 history lines each, quiet after priming. Same-session OFF→ON with 1,500 ms override and forced GC. Diagnostic only.                                                                                                                                                                                                                     |
| reveal                      | bench:cold-park-reveal, 100 warm/cold pairs, 2,000 lines per activation, warm at 300 ms vs confirmed parking with 1,500 ms delay. Two animation frames are a paint proxy.                                                                                                                                                                                                                                 |
| park / park-fast            | Independent sessions, A1 OFF→ON, A2 ON→OFF. One synthetic Git repo per arm, 16 measured tabs, 2,000 numbered lines each before starting 1 numbered line/s for 60 s per PTY. Sample at delay + 5 s. Production has no override (30 s), fast requests 1,500 ms. POSIX sh-compatible shell and awk required. No forced GC. Check actual parked IDs, PTY identity, output sequence and first echo separately. |

Fleet workloads create the existing 1,800-worktree + 100-folder seed with 1,800 resting
chat tabs and 200 terminals per repetition. No attachments in any arm. Use only the
synthetic provider. Budget disk, processes and time for the full seed. Existing fleet
measurements after forced release are distinct from natural steady state. Linux soak
uses the gate's census, other platforms use Electron working set for observation only.

Startup runs the same script as bench:startup for one iteration per new profile, waits
for did-finish-load and lingers 3 s. This is a load milestone. Require independent
confirmation of two windows and 100 tabs per workspace, readable active content,
first input, background restore completion and first lazy open before claiming restore
success. Empty profiles may never request a daemon. Keep missing phases null.

## Power-state protocol

Only on a dedicated isolated display or CI with synthetic data. Keep background launch
policy enabled. Where it prevents visible interaction, record unavailable and use the
isolated native-focus lab journey. Do not activate desktop windows or put a shared Mac
to sleep. Repeat the same four-worktree seed per condition and per round.

1. Establish 20 s warmup and 120 s quiet reference. Separate focused foreground and
   unfocused background while awake. Record visibility, focus and OS power events.
2. For screen-off awake and real sleep use separate 8 h intervals. Require independent
   OS evidence of display blanking without suspend, or actual suspend and resume.
   A timer gap alone proves neither. Split Windows native and WSL.
3. At resume or display-on, click Bots then Items once each, timestamp input to first
   presented frame. For 60 s count real probes, CPU seconds, largest awake main-loop gap
   and gaps >250 ms. Exclude the suspended interval. Save raw values below 100 clicks.
   Leave wake fields null until recorded. Measure release at +1/+5/+15 min separately.

## Reading the baseline

Each sample has `A1-1/raw.json` etc. Original startup/jank artifacts also remain in
the stock results folder. `run.json` records start/end load averages and free bytes.
An interrupted command or failed child leaves partial files, never a complete pair.
`A1.json`, `A2.json` hold numeric summaries, distributions, series and issues.
`baseline.md` and `baseline.json` are the report templates populated per run.
The runner also calls the bench:compare implementation to write compare.md/json.
Its directional words describe arithmetic only. Use metric names for units.

- Per metric use the median, min and max of independent repetitions. A series retains
  its peak, range and median, plus the latter half's median and least-squares slope per
  wall hour (at least three valid steady points). Soak uses all 200-chat checkpoints,
  excluding the 10-chat step. Checkpoint peaks are lower bounds on instantaneous peaks.
- Noise is the absolute A1–A2 median difference in native units. For a positive A1
  also report noise / A1. Do not divide by zero. Missing metrics stay unavailable.
  Smoke, uncontrolled load, unequal conditions, incomplete coverage or insufficient
  samples mean **unconfirmed**. No p95 below 100 valid interactions per arm.
- For a candidate use identical configuration and alternate builds A/B then B/A on
  the same host. Run each build's command separately and retain its artifacts. Compare
  corresponding rounds, always passing A as baseline. For example
  `pnpm bench:compare --baseline "$A/A1.json" --candidate "$B/A1.json" --output "$B/ab.md" --json-output "$B/ab.json"`.
  Require both orderings to improve beyond calibrated noise and the preregistered
  target. At or below noise is unconfirmed. For non-target first frame, input and
  reveal p95, >5% regression blocks rollout. Noise >5% requires recalibration first.
  Any lost output, duplicate command, unsaved state loss, auth or host attribution
  failure blocks rollout. A/A alone never demonstrates improvement.

For the P0-1 join use sample id, UTC timestamp (ms), phase, monotonic elapsed ms,
host alias + PID + process start, role, attribution bucket, source/unit, freshness,
dropped samples, recorder mode and counts. Deduplicate before totaling. Keep macOS
footprint, Linux PSS/SwapPss/USS and Windows working set/private commit separate.
Join renderer private, heap, WebGL, replay bytes, SQL queue, decode bytes, verified
window/tab counts and release checkpoints without adding object gauges to process
totals. Unknown owners stay separate. Do not export paths, commands or content.
