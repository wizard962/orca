import importlib.util
import io
import json
import math
import os
import re
import sys
import tempfile
from contextlib import closing, nullcontext
from itertools import batched
from pathlib import Path

from . import models

IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}
MAX_BYTES = 64 << 20
PIXELS = 16_000_000


def roots():
    path = models.DATA / "roots.json"
    entries = json.loads(path.read_text()) if path.exists() else []
    if not isinstance(entries, list):
        raise TypeError("Invalid roots.json")
    result = []
    for entry in entries:
        root = Path(entry)
        if (
            not root.is_absolute()
            or root.resolve(strict=True) != root
            or not root.is_dir()
        ):
            raise ValueError("Invalid authorized directory")
        result.append(root)
    return result


def read_file(filename, allowed, pdf):
    path = Path(filename)
    if not path.is_absolute():
        raise ValueError("An absolute path is required")
    path = path.resolve(strict=True)
    if not any(path.is_relative_to(root) for root in allowed):
        raise PermissionError("Outside authorized directories")
    if path.suffix.lower() not in ({".pdf"} if pdf else IMAGES) or not path.is_file():
        raise ValueError("Unsupported file")
    with path.open("rb") as stream:
        current = path.resolve(strict=True)
        if current != path or not os.path.samestat(
            current.stat(), os.fstat(stream.fileno())
        ):
            raise PermissionError("File changed while opening")
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("File exceeds 64 MiB")
    return data


def page_batches(value, count):
    pages = []
    for part in (value or f"1-{count}").split(","):
        if not re.fullmatch(r"[1-9][0-9]*(?:-[1-9][0-9]*)?", part.strip()):
            raise ValueError("Expected pages like 1-3,5")
        ends = list(map(int, part.split("-")))
        first, last = ends[0], ends[-1]
        if not 1 <= first <= last <= count or first <= (pages[-1] if pages else 0):
            raise ValueError("Pages must be in bounds, ascending and disjoint")
        if len(pages) + last - first + 1 > 100:
            raise ValueError("Select at most 100 pages")
        pages.extend(range(first, last + 1))
    return batched(pages, 4)


class PPocr:
    def __init__(self, directory, score):
        from rapidocr import ModelType, OCRVersion, RapidOCR

        for name, spec in models.FILES.items():
            (Path(directory) / name).write_bytes(
                models.checked(models.MODELS / name, spec)
            )
        self.engine = RapidOCR(
            params={
                "Global.use_cls": False,
                "Global.text_score": score,
                "Global.log_level": "error",
                "EngineConfig.onnxruntime.intra_op_num_threads": 2,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
                "Det.model_type": ModelType.MOBILE,
                "Rec.model_type": ModelType.MOBILE,
                "Det.limit_type": "max",
                "Det.limit_side_len": 1280,
                "Det.mean": [0.485, 0.456, 0.406],
                "Det.std": [0.229, 0.224, 0.225],
                "Det.ocr_version": OCRVersion.PPOCRV5,
                "Rec.ocr_version": OCRVersion.PPOCRV5,
                "Det.model_path": str(Path(directory) / "det.onnx"),
                "Rec.model_path": str(Path(directory) / "rec.onnx"),
            }
        )

    def __call__(self, image):
        return "\n".join(self.engine(image).txts or [])


def extract(page, recognize, dpi, force):
    if not force:
        with closing(page.get_textpage()) as layer:
            if layer.count_chars() > 250_000:
                raise ValueError("Text layer too large")
            text = layer.get_text_bounded().strip()
            if len("".join(text.split())) >= 20:
                return "text-layer", text
    scale = dpi / 72
    if math.prod(math.ceil(side * scale) for side in page.get_size()) > PIXELS:
        raise ValueError("PDF page too large, lower dpi")
    bitmap = page.render(scale=scale)
    try:
        return "ocr", recognize(bitmap.to_pil().convert("RGB"))
    finally:
        bitmap.close()


def run(request):
    action = request["action"]
    if action == "import":
        models.prepare(Path(request["directory"]))
    if action in ("status", "import"):
        try:
            models.verify()
            for module in ("onnxruntime", "rapidocr", "pypdfium2", "PIL"):
                if importlib.util.find_spec(module) is None:
                    raise ValueError(f"Missing dependency: {module}")
            return {
                "ready": True,
                "engine": "PP-OCRv5",
                "authorizedRoots": len(roots()),
            }
        except (ValueError, OSError, TypeError) as error:
            return {"ready": False, "error": str(error)}
    models.verify()
    pdf = action == "pdf"
    allowed = (
        [Path(request["workspace"]).resolve(strict=True)]
        if "workspace" in request
        else roots()
    )
    data = read_file(request["filePath"], allowed, pdf)
    scratch = request.get("scratch")
    with nullcontext(scratch) if scratch else tempfile.TemporaryDirectory() as tmp:
        engine = None

        def recognize(image):
            nonlocal engine
            if engine is None:
                engine = PPocr(tmp, request.get("score", 0.5))
            return engine(image)

        if not pdf:
            from PIL import Image, ImageOps

            with Image.open(
                io.BytesIO(data), formats=["PNG", "JPEG", "WEBP", "BMP", "TIFF"]
            ) as image:
                if image.width * image.height > PIXELS:
                    raise ValueError("Image too large")
                return {
                    "text": recognize(ImageOps.exif_transpose(image).convert("RGB"))
                }
        import pypdfium2 as pdfium

        pages = []
        size = 0
        with pdfium.PdfDocument(data) as doc:
            for batch in page_batches(request.get("pageRange"), len(doc)):
                for number in batch:
                    with closing(doc[number - 1]) as page:
                        source, text = extract(
                            page,
                            recognize,
                            request.get("dpi", 180),
                            request.get("forceOcr", False),
                        )
                    size += len(text.encode())
                    if size > 512_000:
                        raise ValueError("Result too large, select fewer pages")
                    pages.append({"page": number, "source": source, "text": text})
                print(f"Processed {len(pages)} pages", file=sys.stderr, flush=True)
        return {"pages": pages}


if __name__ == "__main__":
    import contextlib

    def offline(event, args):
        if event in {"socket.connect", "socket.getaddrinfo"}:
            raise PermissionError("Network disabled in OCR runtime")

    sys.addaudithook(offline)

    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = run(json.load(sys.stdin.buffer))
        print(json.dumps(result))
    except (ValueError, OSError, TypeError, RuntimeError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
