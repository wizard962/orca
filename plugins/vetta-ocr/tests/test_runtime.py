import asyncio
import hashlib
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vetta_ocr import models, runtime
from vetta_ocr.server import execute


class Boundaries(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.allowed = self.root / "allowed"
        self.allowed.mkdir()

    def test_model_import_and_cache_fail_closed(self):
        spec = {"det.onnx": {"sha256": hashlib.sha256(b"trusted").hexdigest()}}
        cache = self.root / "cache"
        with patch.object(models, "MODELS", cache), patch.object(models, "FILES", spec):
            with self.assertRaisesRegex(ValueError, "Missing"):
                models.prepare(self.allowed)
            (self.allowed / "det.onnx").write_bytes(b"trusted")
            models.prepare(self.allowed)
            models.prepare()
            (cache / "det.onnx").write_bytes(b"modified")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                models.prepare()
            (cache / "det.onnx").unlink()
            with self.assertRaisesRegex(ValueError, "Missing"):
                models.verify()

    def test_paths(self):
        outside = self.root / "allowed-sibling.jpg"
        outside.write_bytes(b"outside")
        inside = self.allowed / "ok.jpg"
        inside.write_bytes(b"inside")
        self.assertEqual(runtime.read_file(inside, [self.allowed], False), b"inside")
        link = self.allowed / "link.jpg"
        link.symlink_to(outside)
        for path in [outside, link, self.allowed / ".." / outside.name]:
            with self.assertRaises(PermissionError):
                runtime.read_file(path, [self.allowed], False)
        with self.assertRaises(ValueError):
            runtime.read_file(inside, [self.allowed], True)

    def test_bounded_batches(self):
        self.assertEqual(
            list(runtime.page_batches("1-3,5-7", 8)), [(1, 2, 3, 5), (6, 7)]
        )
        for value in ["0", "2-1", "1,1", "3-9", "1-", "1-999999999"]:
            with self.assertRaises(ValueError):
                runtime.page_batches(value, 8)
        with self.assertRaises(ValueError):
            runtime.page_batches(None, 101)


class Protocol(unittest.IsolatedAsyncioTestCase):
    async def test_deadline_and_cancel(self):
        with self.assertRaisesRegex(TimeoutError, "timed out"):
            await execute({"action": "status"}, timeout=0.001)
        task = asyncio.create_task(execute({"action": "status"}))
        await asyncio.sleep(0)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task

    async def test_stdio(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            data = home / ".local/share/vetta-ocr"
            shutil.copytree(models.MODELS, data / models.MODELS.name)
            (data / "roots.json").write_text(json.dumps([str(home)]))
            process = await asyncio.create_subprocess_exec(
                sys.executable,
                "-I",
                "-c",
                "from vetta_ocr.server import main; main()",
                env={**os.environ, "HOME": str(home), "USERPROFILE": str(home)},
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
            )

            async def send(method, params, number=None):
                msg = {"jsonrpc": "2.0", "method": method, "params": params}
                if number is not None:
                    msg["id"] = number
                process.stdin.write(json.dumps(msg).encode() + b"\n")
                await process.stdin.drain()

            async def reply(number):
                msg = json.loads(await asyncio.wait_for(process.stdout.readline(), 15))
                self.assertEqual(msg["id"], number)
                return msg["result"]

            try:
                await send(
                    "initialize",
                    {
                        "protocolVersion": "2025-06-18",
                        "capabilities": {},
                        "clientInfo": {"name": "test", "version": "1"},
                    },
                    1,
                )
                await reply(1)
                await send("notifications/initialized", {})
                await send("tools/list", {}, 2)
                self.assertEqual(
                    {t["name"] for t in (await reply(2))["tools"]},
                    {"ocr_image", "ocr_pdf", "ocr_status"},
                )
                await send("tools/call", {"name": "ocr_status", "arguments": {}}, 3)
                self.assertTrue((await reply(3))["structuredContent"]["ready"])
                await send(
                    "tools/call",
                    {"name": "ocr_image", "arguments": {"filePath": __file__}},
                    4,
                )
                self.assertTrue((await reply(4))["isError"])
                from PIL import Image

                image = home / "cancel.png"
                Image.new("RGB", (400, 200), "white").save(image)
                await send(
                    "tools/call",
                    {"name": "ocr_image", "arguments": {"filePath": str(image)}},
                    5,
                )
                await send("ping", {}, 7)
                await reply(7)
                await send("notifications/cancelled", {"requestId": 5}, None)
                cancelled = json.loads(
                    await asyncio.wait_for(process.stdout.readline(), 15)
                )
                self.assertEqual(cancelled["id"], 5)
                self.assertIn("cancel", cancelled["error"]["message"].lower())
                await send("ping", {}, 6)
                await reply(6)
            finally:
                process.stdin.close()
                await asyncio.wait_for(process.wait(), 10)
