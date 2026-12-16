import argparse
import hashlib
import json
import tempfile
from pathlib import Path
from urllib.request import urlopen

DATA = Path.home() / ".local/share/vetta-ocr"
MODELS = DATA / "ppocrv5-rapid-v3.10.0"
FILES = json.loads(Path(__file__).with_name("models.json").read_text())
LIMIT = 32 << 20


def checked(path, spec):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > LIMIT:
        raise ValueError(f"Missing or invalid model: {path.name}")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != spec["sha256"]:
        raise ValueError(f"SHA-256 mismatch: {path.name}")
    return data


def verify():
    for name, spec in FILES.items():
        checked(MODELS / name, spec)


def prepare(source=None):
    MODELS.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=MODELS) as tmp:
        for name, spec in FILES.items():
            dest = MODELS / name
            if dest.exists() or dest.is_symlink():
                checked(dest, spec)
            if source is not None:
                (Path(tmp) / name).write_bytes(checked(source / name, spec))
            elif not dest.exists():
                with urlopen(spec["url"], timeout=60) as response:
                    (Path(tmp) / name).write_bytes(response.read(LIMIT + 1))
                checked(Path(tmp) / name, spec)
        for path in Path(tmp).iterdir():
            path.replace(MODELS / path.name)
    verify()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["download", "verify", "import", "allow"])
    parser.add_argument("directory", nargs="?", type=Path)
    args = parser.parse_args()
    if args.action == "verify":
        verify()
    elif args.action == "download":
        prepare()
    elif not args.directory or not args.directory.is_dir():
        parser.error("Provide an existing directory")
    elif args.action == "import":
        prepare(args.directory)
    else:
        DATA.mkdir(parents=True, exist_ok=True)
        (DATA / "roots.json").write_text(
            json.dumps([str(args.directory.resolve(strict=True))])
        )
    print("OK", args.action, args.directory or MODELS)
