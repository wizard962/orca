# Vetta OCR

Orca 1.4.276+ 桌面端本地插件。右栏和本地 Agent 共用一个独立安装的 Python 运行时。模型与依赖都留在用户目录。插件包不包含权重，也不需要构建 Orca。

## 安装

在插件目录使用 CPython 3.12 和 pip。首次联网安装运行时和模型，之后可以断网使用。

```sh
python3.12 install.py
V="$HOME/.local/share/vetta-ocr/runtime-v1/bin/python"
"$V" -I -m vetta_ocr.models download
"$V" -I -m vetta_ocr.models verify
mkdir -p "$HOME/.local/share/vetta-ocr/inbox"
"$V" -I -m vetta_ocr.models allow "$HOME/.local/share/vetta-ocr/inbox"
orca plugin validate .
orca plugin install .
```

确认 Orca 展示的来源、文件指纹、可信 Worker、工作区读取权限和 MCP 命令后，按 CLI 提示用本次指纹批准。Worker 具有当前用户的本机权限。确保 Orca 进程的 PATH 包含 `~/.local/bin`，可执行文件名为 `vetta-ocr-mcp`。在设置的 MCP servers 中查看 From plugins，重新启动需要使用工具的 Agent。Windows 用 `py -3.12 install.py`，Python 和 MCP 可执行文件在 `%USERPROFILE%\.local\share\vetta-ocr\runtime-v1\Scripts`，把它加入 PATH。Linux 需安装系统对应的 Python venv 组件及 ONNX Runtime 所需的系统库。

用 `orca plugin disable local.vetta-ocr` 停用，用 `orca plugin enable local.vetta-ocr` 恢复。卸载插件后独立运行时和数据仍在本机。升级代码时重跑 install.py 并更新插件。插件不会自行启动 HTTP 服务。

## 离线导入与授权

- 在同平台同 Python 版本的联网机上，运行上面的 download，把 `~/.local/share/vetta-ocr/ppocrv5-rapid-v3.10.0/` 下 det.onnx 和 rec.onnx 一起复制到离线介质。识别字典嵌在 rec.onnx 中。下载源固定到 RapidAI/RapidOCR 提交 7d0781614ca1a83d5ad9603f713acb2e74855d72，逐文件哈希见 vetta_ocr/models.json。
- 如需离线装依赖，在联网机执行 `python3.12 -m pip download -d wheels "setuptools>=77" wheel rapidocr==3.10.1 onnxruntime==1.32.0 pypdfium2==5.15.2 mcp==1.30.0 Pillow==13.0.0`，转移 wheels 后执行 `python3.12 install.py --no-index --find-links /absolute/path/to/wheels`。
- 运行 `"$V" -I -m vetta_ocr.models import /absolute/model/folder` 和 verify，或在右栏输入模型目录并点击 Import and verify。下载缓存命中、导入、预检和识别均验证 SHA-256。缺失文件会阻止识别，download 可补齐缺件。损坏的缓存会阻止下载和导入，先移走报错文件再重试。预检检查依赖是否存在，首次推理时才加载原生库。
- 面板点击 List images and PDFs 列出当前本地工作区指定文件夹的前 100 个匹配文件，也可填相对路径。支持文件夹工作区和 Git 工作树。远程工作区不会自动映射到本机。移动端不运行本机 Worker。
- MCP 可能被多个会话共享，默认没有目录权限。allow **替换**授权清单。多目录时手动把 `~/.local/share/vetta-ocr/roots.json` 写成规范绝对目录的 JSON 数组。删除此文件即可撤销全部 MCP 目录权限。授权对所有接入此服务的 Agent 生效，推荐专用收件目录。工具不能更改授权，不能依赖 cwd。文件按真实路径及打开后的文件标识校验，拒绝越界符号链接。

## 工具与限制

- `ocr_status()` 返回 ready、推理引擎与授权目录数，失败返回错误信息。
- `ocr_image(filePath, options?)` 接收绝对路径，支持 PNG、JPEG、BMP、WebP、TIFF 首帧。options.minScore 为 0 到 1，默认 0.5。返回 text。
- `ocr_pdf(filePath, pageRange?, dpi?, forceOcr?)` 接收绝对路径。页码从 1 开始，如 `1-3,5`，升序且不重叠，省略则全部，最多 100 页。默认 180 DPI，可选 72–300。每页至少 20 个非空白字符时优先取文本层，否则用 PP-OCRv5。forceOcr 为 true 时全部识别。pages 中每项包含 page、source、text。
- 文件上限 64 MiB，图片或单页渲染上限 1600 万像素，PDF 文本结果上限 512000 字节。每块 4 页，逐页释放，单个任务复用模型。超限请缩小页码范围或 DPI。
- Worker 返回 jobId，推送进度，按 3500 个 UTF-16 单元分页读取结果，仅保留最近一个任务。状态栏显示面板任务和模型检查状态。独立 MCP 进程最多并发 2 个请求，日志与协议分流。两端均在 180 秒后终止推理子进程，支持面板取消和 MCP notifications/cancelled。

## 验证

安装运行时并准备模型后，在插件目录执行。Python 测试会在临时用户目录启动真实 stdio 服务。

```sh
export ORCA_BACKGROUND_LAUNCH=1
orca plugin check .
node --test tests/jobs.test.mjs
"$V" -B -m unittest discover -s tests -v
```
