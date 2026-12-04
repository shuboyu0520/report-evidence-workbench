"""Public package contents and deterministic ZIP checks, using only the standard library."""

import hashlib
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILDER = ROOT / "scripts" / "build_public_product.py"
VENDOR = ROOT / "docs" / "studio" / "vendor"


class PublicPackages(unittest.TestCase):
    def test_packages(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for product in ("finance", "split"):
                with self.subTest(product=product):
                    hashes = []
                    for index in range(2):
                        dest = root / f"{product}{index}"
                        archive = dest.with_suffix(".zip")
                        command = [sys.executable, str(BUILDER), product,
                                   "--output", str(dest), "--zip", str(archive)]
                        built = subprocess.run(command, capture_output=True)
                        self.assertEqual(built.returncode, 0, built.stderr)
                        hashes.append(hashlib.sha256(archive.read_bytes()).hexdigest())
                        with zipfile.ZipFile(archive) as package:
                            files = {p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file()}
                            self.assertEqual(set(package.namelist()), files)
                            self.assertEqual(len(package.namelist()), len(files))
                            self.assertIn("index.html", files)
                            self.assertIn("studio/document-ocr.js", files)
                            self.assertIn("studio-sw.js", files)
                            for name in files:
                                self.assertEqual(package.read(name), (dest / name).read_bytes())
                                relpath = Path(name)
                                if "vendor" in relpath.parts:
                                    self.assertEqual(package.read(name), (ROOT / "docs" / name).read_bytes())
                                elif relpath.suffix in {".html", ".js", ".mjs", ".css", ".txt", ".json", ".webmanifest"}:
                                    self.assertNotIn(b"\r\n", package.read(name), name)
                                self.assertFalse(any(x in name.casefold() for x in (
                                    "archive-review", "splitagent-evaluation", "resume", ".pdf", ".docx",
                                    ".sqlite", ".env", ".git", "tests/", "scripts/", "case.html")))
                            # Cover every checked-in vendor notice belonging to the included libraries.
                            for notice in VENDOR.rglob("*"):
                                if not notice.is_file() or not any(word in notice.name.lower() for word in ("notice","license")):
                                    continue
                                rel = notice.relative_to(ROOT / "docs").as_posix()
                                expected = "ocr" in notice.parts or (
                                    ("bge" in notice.parts) if product == "split" else ("PDFJS" in notice.name))
                                self.assertEqual(rel in files, expected, rel)
                            if product == "finance":
                                self.assertIn("studio/financial-comparison.mjs", files)
                                self.assertFalse(any("/split" in "/" + f or "/bge/" in f for f in files))
                            else:
                                self.assertIn("studio/split-activities.js", files)
                                self.assertFalse(any("financial-" in f or "finance-" in f or "pdf." in f for f in files))
                        refused = subprocess.run(command, capture_output=True)
                        self.assertNotEqual(refused.returncode, 0)
                        self.assertEqual(hashlib.sha256(archive.read_bytes()).hexdigest(), hashes[-1])
                    self.assertEqual(hashes[0], hashes[1], "Identical inputs must produce identical ZIP bytes")


if __name__ == "__main__":
    unittest.main()
