import json
import sys
import tempfile
from contextlib import chdir
from pathlib import Path
from typing import Annotated, Any

import anyio
from mcp.server.fastmcp import FastMCP
from pydantic import BaseModel, ConfigDict, Field

# FastMCP reads .env relative to cwd, which may be an untrusted workspace.
with chdir(Path(__file__).parent):
    server = FastMCP("vetta_ocr", log_level="WARNING")
slots = anyio.Semaphore(2)


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid")
    minScore: float = Field(default=0.5, ge=0, le=1)


async def execute(request, timeout=180):
    try:
        with anyio.fail_after(timeout):
            async with slots:
                with tempfile.TemporaryDirectory() as scratch:
                    process = await anyio.run_process(
                        [sys.executable, "-I", "-m", "vetta_ocr.runtime"],
                        input=json.dumps({**request, "scratch": scratch}).encode(),
                        check=False,
                    )
    except TimeoutError:
        raise TimeoutError("OCR timed out") from None
    if process.returncode:
        raise ValueError(
            process.stderr.decode(errors="replace")[-1000:] or "OCR failed"
        )
    return json.loads(process.stdout)


@server.tool()
async def ocr_image(filePath: str, options: Options | None = None) -> dict[str, Any]:
    """Read an image by absolute path in a locally authorized directory."""
    return await execute(
        {
            "action": "image",
            "filePath": filePath,
            "score": (options or Options()).minScore,
        }
    )


@server.tool()
async def ocr_pdf(
    filePath: str,
    pageRange: str | None = None,
    dpi: Annotated[int, Field(ge=72, le=300)] = 180,
    forceOcr: bool = False,
) -> dict[str, Any]:
    """Read a local absolute PDF path. Select up to 100 pages, e.g. 1-3,5. Prefer embedded text."""
    return await execute(
        {
            "action": "pdf",
            "filePath": filePath,
            "pageRange": pageRange,
            "dpi": dpi,
            "forceOcr": forceOcr,
        }
    )


@server.tool()
async def ocr_status() -> dict[str, Any]:
    """Verify installed model hashes and report the number of authorized roots."""
    return await execute({"action": "status"})


def main():
    server.run(transport="stdio")
