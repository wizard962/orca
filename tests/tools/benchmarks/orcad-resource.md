# Isolated orcad resource census

On macOS with Node 24, build the current checkout with `pnpm build:mobile-web`, `pnpm build:orcad` and `pnpm build:cli`.
Install mobile dependencies first. The server checks the exact runtime path, so use the bundled Node below.
Run from the repository root. Each invocation creates and removes its own HOME, temporary directory
and profile, binds a fresh loopback port and refuses to overwrite an output file.

```sh
export ORCA_BACKGROUND_LAUNCH=1
run=$(mktemp -d)
runtime="out/runtimes/node-$(cat out/orcad/.runtime-node)/bin/node"
swiftc native/process-footprint-macos/main.swift -o "$run/footprint"
ORCA_RESOURCE_RECORDER=0 "$runtime" tests/tools/benchmarks/orcad-resource-bench.mjs "$run/footprint" "$run/off.json"
ORCA_RESOURCE_RECORDER=1 "$runtime" tests/tools/benchmarks/orcad-resource-bench.mjs "$run/footprint" "$run/on.json"
```

This macOS fixture only collects raw startup, status and idle samples. Terminal output, reconnects,
percentiles, throughput and growth trends belong to separate workload runs and analysis.

The external census runs in both cases. It follows the server and its reported terminal daemon,
including descendants, and records eight snapshots around one CLI status call, three pairs of
concurrent status calls and 30 seconds of idle time. CLI timings include client startup and pairing.
The helper's default output remains compatible with the app. Its optional `--census` columns are
PID, parent PID, monotonic start ticks, physical footprint bytes, RSS bytes and cumulative CPU ns.
Check `scanMs` for probe cost. Never combine RSS, heap, compressed pages and footprint.

Only this benchmark loads the optional probe. By default it adds no sampling timer or subprocess.
With `ORCA_RESOURCE_RECORDER=1` it keeps up to 720 five-second samples in memory and exports
the ring on clean exit. The four-second deadline requests cancellation. An unfinished read continues
to exclude new reads. The exported numeric counters cover the server process, including its direct
asynchronous Git spawns and active Node filesystem watcher handles. Lag is the largest delay above
the 25 ms monitor interval. A zero cannot rule out work in another process or native watcher.
Recorder output excludes identifiers other than a random session ID. The separate local census
contains numeric process identities. Keep raw results local.

## Fleet soak

The existing Linux gate still compares its own process set using PSS plus SwapPss in MiB.
The additional ledger uses resident PSS in MiB and reports SwapPss and estimated USS separately.
A missing required gate measurement drops the sample. Missing external measurements invalidate
the affected subtotal and inclusive total. Unknown children remain visible. Recognized provider
descendants count as tasks. A plugin fork is recognized by its entry file, with no arguments exported.

On macOS and Windows the desktop soak's legacy working-set comparison remains informational.
These inventories cover Electron-listed processes. macOS uses top MEM and CMPRS in bytes alongside
Electron working set in KiB. Windows uses working set in KiB, private working set and private commit
in bytes and system commit headroom in KiB. Localized or unavailable counters may be missing.
The application snapshot reports the macOS helper or top source and sample age when known.

Each host has its own ledger keyed by PID and start time. Use separate opaque host labels for a
remote host or WSL guest. No cross-host sum is produced. Shared UI renderers are counted once.
Pane counts and estimated terminal buffers explain occupancy and are never added to process memory.
