"""Build a portable, device-only public product from the service worker's allowlist.

Example: python scripts/build_public_product.py finance --output dist/finance --zip dist/finance.zip
Serve the resulting directory over HTTPS (or HTTP on localhost).
"""

import argparse
import hashlib
import json
import re
import sys
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit


DOCS = Path(__file__).resolve().parents[1] / "docs"
INVENTORY = "const productInventory = "
ARCHIVE = "https://shuboyu0520.github.io/report-evidence-workbench/archive-review.html"


def json_text(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"


def fingerprint(files):
    result = hashlib.sha256()
    for name, data in sorted(files.items()):
        result.update(name.encode("utf-8") + b"\0")
        result.update(len(data).to_bytes(8, "big"))
        result.update(data)
    return result.hexdigest()[:16]


class AssetLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.local = set()

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key not in ("src", "href", "poster") or not value:
                continue
            url = urlsplit(value)
            if not url.scheme and not url.netloc and url.path:
                self.local.add(url.path.removeprefix("./"))


def substitute_once(text, pattern, replacement):
    result, count = re.subn(pattern, lambda _: replacement, text, flags=re.DOTALL)
    if count != 1:
        raise ValueError(f"Unexpected source shape: {pattern}")
    return result


def build(product):
    sw = (DOCS / "studio-sw.js").read_text(encoding="utf-8")
    start = sw.index(INVENTORY) + len(INVENTORY)
    all_groups, length = json.JSONDecoder().raw_decode(sw[start:])
    groups = {key: all_groups[key] for key in ("shared", product)}
    entry, manifest = groups[product]["entry"], groups[product]["manifest"]
    names = {entry}
    lazy = set()
    for group in groups.values():
        for category in ("shell", "lazy", "notices"):
            names.update(group.get(category, ()))
        names.update(group.get("runtime", {}))
        lazy.update(group.get("lazy", ()))

    files = {}
    for name in sorted(names):
        parts = PurePosixPath(name)
        source = (DOCS / name).resolve()
        if parts.is_absolute() or ".." in parts.parts or "\\" in name or DOCS not in source.parents:
            raise ValueError(f"Invalid public asset path: {name}")
        data = source.read_bytes()
        # A Windows checkout and a Git archive may spell line endings differently.
        # Keep third-party runtimes, notices and binary assets byte-for-byte intact.
        if "vendor" not in parts.parts and parts.suffix in {".html", ".js", ".mjs", ".css", ".txt", ".json", ".webmanifest"}:
            data = data.replace(b"\r\n", b"\n")
        files[name] = data

    for group in groups.values():
        for name, expected in group.get("runtime", {}).items():
            if hashlib.sha256(files[name]).hexdigest() != expected:
                raise ValueError(f"Update the offline runtime digest for {name}")

    page = files[entry].decode("utf-8").replace("\r\n", "\n")
    if product == "finance":
        page = substitute_once(page, re.escape("'archive-review.html' + location.search + location.hash"),
                               f"'{ARCHIVE}' + location.hash")
    links = AssetLinks()
    links.feed(page)
    missing = links.local - files.keys() - {"index.html"}
    if missing:
        raise ValueError(f"Page references unlisted local assets: {sorted(missing)}")
    files["index.html"] = files[entry] = page.encode("utf-8")

    metadata = json.loads(files[manifest])
    # A relative manifest ID resolves against the origin, unlike start_url and scope.
    # Using the install directory as start_url also supplies its portable, unique default ID.
    metadata.pop("id", None)
    metadata.update(scope="../", start_url="../")
    files[manifest] = json_text(metadata).encode("utf-8")
    for icon in metadata.get("icons", []):
        name = str(PurePosixPath(manifest).parent / icon["src"])
        if name not in files:
            raise ValueError(f"Manifest icon missing: {name}")

    sw = sw[:start] + json_text(groups).rstrip() + sw[start + length:]
    sw = substitute_once(sw, r"const pagesWithAdditionalAssets = \{.*?\};",
                         "const pagesWithAdditionalAssets = {};")
    # Separate editions can share an origin under different paths, including during upgrades.
    sw = substitute_once(sw, re.escape("const prefix='agent-studio:'"),
                         f"const prefix='agent-studio:{product}:'")
    models_version = fingerprint({name: files[name] for name in lazy})
    sw = substitute_once(sw, r"const modelCacheName = prefix \+ '[^']+';",
                         f"const modelCacheName = prefix + 'models-{models_version}';")
    source_version = fingerprint({**files, "studio-sw.js": sw.encode("utf-8")})
    sw = substitute_once(sw, r"const cacheName=prefix\+'[^']+';",
                         f"const cacheName=prefix+'shell-{source_version}';")
    files["studio-sw.js"] = sw.encode("utf-8")
    return files


def write_outputs(files, directory, archive):
    directory = directory.absolute()
    if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
        raise ValueError("Output must be a directory.")
    if directory.exists() and any(directory.iterdir()):
        raise ValueError("Use a new or empty output directory to protect existing files.")
    if archive:
        archive = archive.absolute()
        if archive.exists() or archive.is_symlink():
            raise ValueError("The ZIP destination already exists.")
        if directory == archive or directory in archive.parents:
            raise ValueError("Place the ZIP outside the public directory.")
    directory.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory.parent) as temporary:
        staging = Path(temporary) / "site"
        staging.mkdir()
        for name, data in sorted(files.items()):
            destination = staging / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
        if archive:
            archive.parent.mkdir(parents=True, exist_ok=True)
            # Stage next to the final ZIP to support a different output volume.
            with tempfile.TemporaryDirectory(dir=archive.parent) as zipped:
                temp_zip = Path(zipped) / "site.zip"
                with zipfile.ZipFile(temp_zip, "w") as output:
                    for name, data in sorted(files.items()):
                        info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                        info.create_system = 3
                        info.external_attr = 0o100644 << 16
                        output.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
                temp_zip.rename(archive)
        if directory.exists():
            directory.rmdir()  # Only remove an empty placeholder; concurrent writes abort this.
        staging.rename(directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", choices=("finance", "split"))
    parser.add_argument("--output", required=True, type=Path, help="new or empty public directory")
    parser.add_argument("--zip", type=Path, help="optional new ZIP path outside that directory")
    args = parser.parse_args()
    try:
        files = build(args.product)
        write_outputs(files, args.output, args.zip)
    except (KeyError, OSError, ValueError) as exc:
        parser.exit(1, f"{parser.prog}: {exc}\n")
    print(f"{args.product}: {len(files)} files, build {fingerprint(files)}, {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
