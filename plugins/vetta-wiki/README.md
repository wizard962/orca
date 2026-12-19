# Vetta Wiki

Orca 本地 Markdown 知识库插件。自带运行代码和 YAML 解析器，无需在 Orca 仓库安装依赖。需要 Orca 1.4.276 或更新版本、PATH 中的 Node.js 22 和支持 `agent send/wait` 的 Orca CLI。Linux 默认调用 `orca-ide`，其他平台调用 `orca`。

## 安装与登记

1. 在一个本地 Orca 工作区（也支持普通文件夹）内建立专用知识库目录，例如 `/Users/me/notes`，并创建 `raws/manual/`。把 UTF-8 文本或 Markdown 放在这里。每个库必须已有 `raws/`，库根之间不可重叠。
2. 在仓库根目录运行 `orca plugin validate plugins/vetta-wiki --json`，再运行 `orca plugin install plugins/vetta-wiki --json`。核对可信 Worker、工作区读写、插件设置和存储权限，按返回的指纹提示批准安装。Worker 以你的系统账户运行，工作区写权限用于打开文件。
3. 在插件设置「知识库」填入 JSON 数组。仅填 `id` 与 `root` 时执行扫描、移动对账、孤儿回收和索引维护。加上 `agent` 与固定 `worktree` 选择器后会自动启动聊天，可能产生模型费用。确认该聊天 Agent 能访问 Settings → MCP servers → From plugins 中的 `vetta_wiki`。勿用 active 或 current。

```json
[
  {
    "id": "notes",
    "root": "/Users/me/notes",
    "agent": "codex",
    "worktree": "path:/Users/me/notes"
  },
  { "id": "archive", "root": "/Users/me/archive" }
]
```

4. 修改设置后重启插件。右栏书本图标打开知识库，可切库、筛选标签、打开页面、立即扫描和重试。点击标题会在包含它的本地工作区打开 Markdown。远程工作区不会映射成本地路径。停用插件会断开 MCP、停止监听和等待，已发出的聊天仍可能继续，重新启用时按保存的请求编号恢复。

## 存储与恢复

- 只扫描 `raws/<source>/…`，忽略隐藏项、临时文件和符号链接。新增、修改按文件数量和字节分批（8 个或 512 KiB，超大文件单批），启动、变更后 750 ms、空闲每分钟对账。按原文 SHA-256 识别移动，副本独立。连续三轮未产出对应页面会隔离到 `failures.json`，内容变更或手动重试解除隔离。
- **请先备份已有库。** `wiki/` 用于生成页，源消失会标记孤儿，下一轮仍缺失会物理删除对应页面，包括人工编辑。原文在回收前回到原路径会复活页面。不要将普通笔记放入托管目录。缺少整个 raws 目录时停止对账。损坏页保留并计数。
- WikiFrontmatter 固定字段为 id、source、source_path、source_hash、tags、title、summary、created_at、updated_at、orphaned_at。正文可用 `[[id]]`。更新保留原路径、id 和创建时间。每轮从页面重建 `manifest.json`、`tags.json` 和 `indexes/INDEX.md`。
- 运行中的批次在 Orca 插件存储保存请求编号、授权摘要和来源清单。等待超时继续查询同一请求，授权最长一小时。仅支持 UTF-8 原文，无法读取或超出模型上下文的资料可能进入隔离。自动加工会把资料交给所选 Agent，请只登记允许该 Agent 读取的库。

## MCP 与安全边界

每次调用都必须携带已登记的 `libraryId`。库 ID 负责路由，拥有此 MCP 的会话可查询所有已登记库，不能据此隔离互不信任的用户。

| 工具                   | 参数与用途                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| kb_status              | 最近扫描计数、运行状态与错误                                                                     |
| kb_list_available_tags | 活跃标签及页数                                                                                   |
| kb_filter_by_tags      | 可选字符串数组 all、any、none，三个条件同时成立                                                  |
| kb_read_page           | 按 id 读活跃页。加工时可传 source_path 和 token 读本批原文                                       |
| kb_write_page          | 仅本批 token，传 source、source_path、source_hash、path、title、summary、tags、body，更新须带 id |

Worker 在 `127.0.0.1` 上由系统分配端口，将端口、随机密钥和进程号原子写入 `~/.vetta-wiki/endpoint.json`。POSIX 上目录为 `0700`、文件为 `0600`，已有目录若权限过宽会拒绝启动。Windows 使用用户目录的访问控制。私有目录内的独占锁保证同一用户只启动一个写入者，正常停用时删除端点文件和锁。进程异常退出后，下次启动会检查锁的进程号并回收失效锁。

清单中的 Node stdio 入口从端点文件发现 Worker，启动期间会短暂重试，不依赖工作目录。最多允许 64 个连接，认证帧上限为 128 字节，认证后每条请求上限为 4 MiB，每个连接按顺序处理请求。每库串行执行读写与对账，加工等待在队列外。写入令牌按库、批次、文件和哈希绑定，属于持有者凭证，请勿转发加工聊天。此机制不能隔离已能直接读写本机文件的进程。

插件不修改用户目录权限。写前逐层检查真实路径，拒绝穿越、链接和非普通文件。临时文件和目标同目录，提交前复查原文与已有页面，再 rename。单文件替换具备原子性，跨文件缓存可重建。请勿使用其他程序并发替换目录。

## 验证与来源

在插件目录内运行 `ORCA_BACKGROUND_LAUNCH=1 node --test knowledge.test.mjs`，或使用 `orca plugin test . --json` 与 `orca plugin check . --json`。测试只使用临时库和假 AgentRunner。

核心迁移自 Open Vetta runtime-knowledge 0.55.3，见 NOTICE 和 LICENSE。dist/yaml.mjs 是 yaml 2.8.3 的浏览器 ESM 包，在 `plugins/` 目录运行 `npm ci` 和 `npm run build` 可重新生成。
