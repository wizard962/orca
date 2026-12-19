# P0-2B · Git 风暴、同主机观察与重连

基线为 2026-12-19 的 `origin/main`（`196ed2252f11`）。**先查刚切分支和新增文件的 diff 回退。** 两次独立运行各启动 100 个 Git 根进程，其中 70 个是 cat-file。普通文件没有触发 ls-tree，刻意加入的 Git 子模块指针才稳定触发。下面的排名按复现证据和下一步排查价值排列，只有 Git 部分有当前机器的进程计数，不能据此给整个应用的内存或 CPU 排名。

## 复跑与口径

从仓库根目录执行，使用项目依赖和 Node 22.17+。下面是 POSIX 示例，PowerShell 用 `$env:ORCA_BACKGROUND_LAUNCH='1'` 并替换输出路径。两个 Node 进程只用临时目录、合成数据，退出时清理，无网络、窗口或调试端口。禁止把脚本 import 到服务进程，storm 会在进程内包装调度器、读取入口并隔离 Git 环境变量。

```sh
export ORCA_BACKGROUND_LAUNCH=1
d=tests/tools/benchmarks/p0-git-multiwindow
out=$(mktemp -d)
echo "$out"
node config/scripts/performance/source-control/worktree-refresh-churn-benchmark.mjs > "$out/churn.txt"
node "$d/storm.mjs" > "$out/final1.json"
node "$d/storm.mjs" > "$out/final2.json"
node "$d/reconnect.mjs" > "$out/reconnect.json"
```

- `bench:worktree-refresh-churn` 单独测 655 个工作区、1,895 个标签、10 次刷新。15 轮，每轮 25 批。本次模拟前后分别为 4.543 / 3.996 ms，目录发布 10→0、排序写入 6,550→0。它不执行 Git，不能折算成进程收益。
- `storm.mjs` 先向非 Git 目录和仓库各并行写 64 个文件，等 Parcel 回调覆盖全部路径。仓库回调后重放 64 个 signal 给真实刷新调度器（125 ms 防抖、3 s 最小间隔、60 s 安全周期），一次任务并发 8 个相同 getStatus。保留未暂存修改，外部 checkout 至只增加 8 个文件的 next，再读 8 次。随后 4 轮，每轮 16 个工作区文件和 8 个新增文件各并发读两份 diff，第 2 轮后静置 2.5 s。再串行读同一合成 gitlink 根提交 4 次，静置 2 s，最后 8 次核对状态。逐次校验分支、全部路径、暂存区、状态、diff 文本及指针，关闭批读池。
- 通过 Node 子进程的成功 spawn 事件计数，记录阶段、PID 和 batch 标志。同步建库、切分支等驱动命令及 Git 的孙进程不计。固定 `ORCA_CHILD_PROCESS_WORKER_DISABLED=1` 让产品命令在同一 Node 进程可见。排队 p95 取 admission grant 的 queueWaitMs 最近秩，批读池有独立启动，不能把 grant 直接算作 spawn。合并率为 1 − 实际进入 load 的次数 / 请求数，包含进入 load 后才命中的缓存。事件到一致含最多约 50 ms 的轮询粒度和退订，切换到一致从 checkout 返回开始。两者止于服务结果校验，未经过 IPC、实际侧栏订阅或绘制。
- `reconnect.mjs` 在无 Git 的临时目录接一个真实 Parcel 源，使用 `src/main/runtime/client/runtime-subscription-registry.ts:36,140,185` 及 `runtime/rpc/methods/files/file-watch-stream-lifecycle.ts:7–143`。常驻观察者加 50 个依次重连的客户端，每次新建唯一文件，双方收到后按 connection 清理。单个共享事件源由脚本注入，只验证流和释放逻辑，不证明生产端会合并物理 watcher 或无 Git 轮询。

## 本机 A/A 冒烟

原始文件在本机 `/tmp/orca-p02b-196ed225/{churn.txt,final1.json,final2.json,reconnect.json}`。Darwin 27.3.0，12 个可用逻辑核，Node 22.17.0，Apple Git 2.54.0。借用同一提交的相邻 worktree 已装依赖。两次启动的一分钟负载分别为 17.50、16.66，另有并行任务，排队时间波动明显。两轮只能确认功能和计数，不设延迟门禁。

| 子命令       | 启动数 A / A | 每轮 grant | 排队 p95 ms A / A |
| ------------ | -----------: | ---------: | ----------------: |
| cat-file     |      70 / 70 |         68 |   21.512 / 36.196 |
| config       |      13 / 13 |         13 |     0.186 / 0.173 |
| rev-parse    |        5 / 5 |          5 |     0.017 / 0.026 |
| ls-tree      |        4 / 4 |          4 |     0.009 / 0.013 |
| status       |        3 / 3 |          3 |     0.108 / 0.139 |
| diff         |        3 / 3 |          3 |     0.089 / 0.109 |
| symbolic-ref |        2 / 2 |          2 |     0.066 / 0.050 |

两轮 status 均为 24→3（87.5%），diff 为 196→100（49.0%，含 4 次串行）。最后一批编辑事件到一致 206.9 / 221.6 ms，切分支后 33.7 / 43.6 ms。静置阶段均无新 Git。重连 50 次监听回调数始终 2→1，最后归零，100 次目标交付无额外事件，双端收到耗时 p95 146.0 ms（含 10 ms 轮询）。此处没有真实 SSH、移动客户端、Electron 或升级。

## 三条优先排查链

下文 M 为 `src/main`，R 为 `src/renderer/src`，S 为 `src/shared`。历史 [#53209](https://github.com/stablyai/orca/issues/53209) 汇总 Windows 多周日志，17,444 条 git.exec 中 ls-tree 5,007、cat-file 3,103、status 752。[维护者说明](https://github.com/stablyai/orca/issues/53209#issuecomment-7341842362) 提到早期状态保留和部分重扫已修，后续还有 [批读优化](https://github.com/stablyai/orca/pull/58129)。不能把旧日志当当前进程数或将这次复现认定为旧挂起的根因。

1. **P1 首选，diff 逐路径回退。** M/ipc/filesystem/source-control/filesystem-git-status-handlers.ts:240–262 → M/git/source-control/diffs/file-diff.ts:43–94（同键在途合并和有条件缓存）。下列路径均相对 M/git/source-control。
   - 切分支后的 working-1/2 各 16 次单读，working-3/4 共启动 1 个批读。见 diffs/git-cat-file-batch-pool.ts:190–216 与 input-stamps/worktree-diff-stamp.ts:19–31，HEAD/index 过新时无法证明不变，2 秒保护兼容粗粒度文件系统。不要缩短安全窗口。先测同一次刷新有无重复读取可共享。
   - comparisons/commit-diff.ts:23–57 与 branch-diff.ts:22–55 按不同键并读两侧。新增路径在父提交中缺失，diffs/git-cat-file-batch-framing.ts:28–33 将 missing 等交回单读，git-blob-read.ts:147–174 再取 blob。added 四轮均有 8 次单读，另有 1 个批读启动。优先验证能否复用已证明缺失的不可变一侧，保留缺对象、权限、replace ref 与真正失败的区别。
   - git-blob-read.ts:86–126,219–260 在失败后辨别树和指针，旧 Git 也可能额外查缺失。gitlink 每轮产生 1 次 cat-file 和 1 次 ls-tree，串行无法共享在途结果。另有 file-diff.ts:197–200 → submodules/submodule-gitlink-oid.ts:13–24、S/git/branches/git-branch-tree-proof.ts:96–109、M/plugins/catalog/plugin-catalog-fetch-round.ts:155,230 等不同用途。生产 trace 按调用方、host、仓库、OID、路径匿名键及回退原因分组。目标为同负载实际启动下降至少 25%，保持所有结果一致。
2. **P1 次选，文件事件驱动状态和辅助查询。** M/ipc/filesystem/watchers/filesystem-watcher-local-events.ts:139–211,249–258 串行排空批次，filesystem-watcher-event-batch.ts:21–37 超过 5,000 条转 overflow。远端 M/runtime/rpc/methods/files/file-watch-event-batcher.ts:7–65 另有合并窗口。R/components/right-sidebar/source-control/sync/git-status-file-watch-refresh.ts:134–183 按可见性过滤，use-worktree-git-status-observation.ts:42–51,218–239 对后台降频。M/git/source-control/status/status-read.ts:48–88,135,233–250 按选项合并并按需取行数和上游，S/git/admission/git-admission-state.ts:5–17 已分预算。三次状态阶段合计有 3 status、3 diff、6 config、4 rev-parse、2 symbolic-ref，其余 config 和 rev-parse 来自 diff 阶段。先按 host/root 记录原始事件→批次→调度→实际启动→状态改变，只有跨窗重复才合并，保留主动刷新、取消和写后失效。
3. **P1 条件项，隐藏视图与状态发布。** 旧报告 renderer private 峰值 818 MB，未取得当前堆快照。R/store/slices/agent-status/projection/agent-status-projection.ts:219–266 发布计数、行和工作区通知，同目录 agent-status-projection-capacity.ts:96–165 已按容量筛选。用 config/scripts/performance/fleet-gate/fleet-gate-store-notify.mjs 观察通知次数与耗时，和 R/diagnostics/memory/renderer-memory-sampling.ts:185–245、模型数、终端数同步采样。R/components/terminal-pane/parking/lifecycle/use-terminal-tab-cold-parking.ts:82–117 检查挂载租约和 SSH，R/components/editor/model-lifetime/retention/closed-editor-tab-controller.ts:207 枚举模型，M/browser/guest-lifecycle/browser-page-idle-discard.ts:25–70 已考虑压力。先识别无 owner 的对象，切回后核对脏文本、撤销、PTY 和滚动位置。只有私有内存降幅超过 A/A 噪声且回切 p95 增幅不超 5% 才推进。

另查 [#73773](https://github.com/stablyai/orca/issues/73773) 唤醒线索。R/components/agent-cli-update/use-local-agent-cli-update-check.ts:10–49 延后 15 秒、可见时按小时检查。M/agent-cli-update/agent-cli-update-service.ts:130–169,190–209 已按 agent 共享在途检查，但 agent-cli-update-gate.ts:133–157 允许不同工具并发及更新后重读。Windows 隔夜恢复前后各 60 秒对齐 Grok/agy 实际启动、PR 轮询、最大主线程间隙与首次输入，复现重叠再错峰。S/plugins/workers/plugin-host-protocol.ts:121–128 普通并发 5、保温软限 16、空闲 5 分钟、每分钟扫描，M/plugins/workers/plugin-worker-manager.ts:254–262 执行回收。分别记保温理由、在途数、重启次数和首次调用耗时。两项均未取得本机热点证据。

## 仍需专用环境的复跑协议

所有应用继承 `ORCA_BACKGROUND_LAUNCH=1`。每轮新建空 profile、使用独占空闲端口，确认目标是本轮隐藏 dev renderer，禁止连接正式版。每组先同机 A/A，再交错测改动，保存版本、负载、开关和原始时间线。缺失数据记 unknown。

- **Windows/WSL** 本机为 macOS。在 Windows 用相同种子分别建 WSL ext4 和挂载盘仓库，PowerShell 运行 `pnpm bench:wsl-git-shell --distro Ubuntu --native-repo /home/test/fixture --mounted-repo /mnt/c/fixture --samples 20 --warmups 3 --login-delay-ms 0`，再用 100 ms 重跑。该脚本比 shell 路由。另在隐藏应用按 storm 顺序修改、切换、打开 diff，分别从宿主和 guest 记 Git 根进程与队列，按父子关系关联 wsl.exe，不能重复相加。
- **多窗和模式** 本 worktree 无构建产物及指定 Electron 技能，未执行桌面验证。在隔离显示环境先跑 `pnpm exec playwright test tests/e2e/golden-journeys/golden-multi-window.spec.ts --config tests/playwright.config.ts --project electron-headless --workers=1`，重点看 :59、312、641 的移出、恢复和 PID。另用全新 ORCA_DEV_USER_DATA_PATH、REMOTE_DEBUGGING_PORT（示例 19455）启动隐藏 dev 实例。固定 1440×900、DPR 1、侧栏展开、3 个可见工作区 A/B/C，初始 A，B/C 各 1 终端、1 文本、1 diff。单窗和第二窗观察同 host/root 各跑 `node tests/tools/benchmarks/workspace-switch-paint-latency.mjs --port 19455 --switches 50 --settle 2500 --out switch.json`，分目录保存。脚本取首个有侧栏的 renderer，确保观察窗无侧栏。另做 25 次 IDE→另一模式→IDE 往返，若当前构建无该模式则跳过。帧代理与首次可输入分列，后者用合成编辑器键入回显并撤销。每 10 次及关窗后 1/5/15 分钟记录 registry 注册与清理差、watchedRoots 和 listeners、Monaco getModels、guest、PTY 与进程树。M/ipc/filesystem/watchers/filesystem-watcher-lifecycle-state.ts:19–22 有 30 秒释放宽限。排除有租约的 daemon，按 PID 加启动时间核对退出和持续台阶。
- **升级** 未提供隔离旧包和已签名目标包。在可回滚虚拟机固定同渠道相邻版本并保存散列，预置一个长任务、脏文档、两窗。分别记录下载、校验、准入、退出、替换、重启、恢复可输入的单调耗时，关联 M/updater/lifecycle/updater-install-admission.ts:10–45、updater-install-execution.ts:30–248 与退出 watchdog。核对任务只执行一次、草稿保留、无孤儿进程。
- **SSH、移动端、文件夹** 未提供测试主机与配对设备。固定同版本 relay、1 个桌面写者和 1 个手机只读观察者，Git 和无 .git 目录各跑一组。每组 5 轮，在线 30 秒、断链 10 秒、恢复 60 秒，期间每秒写一个带序号的文件并保留后台任务。按连接代次记录 RPC、ready/end、重放、overflow 后快照、最终文件集合和任务可达性，断开手机后再等 60 秒查残留。无 Git 目录确认无持续 status/ref 探测。重连时允许快照补齐，不能把底层事件合并算成丢文件。
