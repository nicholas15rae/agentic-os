"""Section 17.2: the shared wallpaper library on the gateway (command_center_api /api/cc/wallpapers).

Images only (sniffed from the bytes), a size limit, same content stored once, files under the
store's own wallpapers/ folder, and no route that removes anything. Every test runs against a temp
store (cc.CC_DIR is redirected), never data/command-center.

Run with: python -m pytest tests/test_wallpapers_sync.py -q
"""
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import command_center_api as cc  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x01" * 64
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x02" * 32
GIF = b"GIF89a" + b"\x03" * 32
AVIF = b"\x00\x00\x00\x1cftypavif" + b"\x04" * 32
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'


class TempStore:
    def __enter__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="agentic-os-wp-"))
        self.saved = cc.CC_DIR
        cc.CC_DIR = self.tmp
        return self

    def __exit__(self, *exc):
        cc.CC_DIR = self.saved
        shutil.rmtree(self.tmp, ignore_errors=True)
        return False


class SniffTests(unittest.TestCase):
    def test_known_image_types(self):
        self.assertEqual(cc.sniff_image(PNG), ("image/png", ".png"))
        self.assertEqual(cc.sniff_image(JPEG), ("image/jpeg", ".jpg"))
        self.assertEqual(cc.sniff_image(WEBP), ("image/webp", ".webp"))
        self.assertEqual(cc.sniff_image(GIF), ("image/gif", ".gif"))
        self.assertEqual(cc.sniff_image(AVIF), ("image/avif", ".avif"))

    def test_everything_else_is_refused(self):
        for data in (SVG, b"%PDF-1.7 ...", b"MZ\x90\x00", b"", b"<html>", b"RIFF\x00\x00\x00\x00WAVEfmt "):
            with self.subTest(data=data[:8]):
                self.assertIsNone(cc.sniff_image(data))


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.store = TempStore().__enter__()

    def tearDown(self):
        self.store.__exit__(None, None, None)

    def test_store_list_and_read_back(self):
        row = cc.store_wallpaper(PNG, "Toronto night.png")
        self.assertEqual(row["name"], "Toronto night")
        self.assertEqual(row["mime"], "image/png")
        self.assertFalse(row["existing"])
        self.assertNotIn("file", row, "the on-disk name is never sent")
        listed = cc.list_wallpapers()["items"]
        self.assertEqual([i["id"] for i in listed], [row["id"]])
        path, mime = cc.wallpaper_path(row["id"])
        self.assertEqual(path.read_bytes(), PNG)
        self.assertEqual(mime, "image/png")
        self.assertEqual(path.parent, (self.store.tmp / "wallpapers").resolve())

    def test_same_bytes_are_stored_once(self):
        a = cc.store_wallpaper(JPEG, "a.jpg")
        b = cc.store_wallpaper(JPEG, "copy from the phone.jpg")
        self.assertEqual(a["id"], b["id"])
        self.assertTrue(b["existing"])
        self.assertEqual(len(cc.list_wallpapers()["items"]), 1)
        self.assertEqual(len(list((self.store.tmp / "wallpapers").glob("*.jpg"))), 1)

    def test_missing_file_is_hidden_then_repaired_under_the_same_id(self):
        row = cc.store_wallpaper(PNG, "a.png")
        other = cc.store_wallpaper(JPEG, "b.jpg")
        (self.store.tmp / "wallpapers" / f"{row['id']}.png").unlink()
        # Not listed (devices would fail to download it on every sync), the rest still is.
        self.assertEqual([i["id"] for i in cc.list_wallpapers()["items"]], [other["id"]])
        again = cc.store_wallpaper(PNG, "a again.png")
        self.assertEqual(again["id"], row["id"])
        self.assertTrue(again["existing"])
        self.assertEqual(len(cc._wp_index()), 2, "no second row for the same image")
        self.assertEqual(cc.wallpaper_path(row["id"])[0].read_bytes(), PNG)
        self.assertEqual({i["id"] for i in cc.list_wallpapers()["items"]}, {row["id"], other["id"]})

    def test_declared_type_is_ignored_bytes_decide(self):
        # A PNG named .jpg is stored as a PNG; an SVG named .png is refused.
        self.assertEqual(cc.store_wallpaper(PNG, "x.jpg")["mime"], "image/png")
        with self.assertRaises(HTTPException) as e:
            cc.store_wallpaper(SVG, "evil.png")
        self.assertEqual(e.exception.status_code, 415)

    def test_size_limit_and_empty(self):
        big = PNG + b"\x00" * (cc.WALLPAPER_MAX_BYTES + 1 - len(PNG))
        with self.assertRaises(HTTPException) as e:
            cc.store_wallpaper(big, "big.png")
        self.assertEqual(e.exception.status_code, 413)
        with self.assertRaises(HTTPException) as e:
            cc.store_wallpaper(b"", "empty.png")
        self.assertEqual(e.exception.status_code, 400)
        self.assertEqual(cc.list_wallpapers()["items"], [])

    def test_names_are_cleaned(self):
        self.assertEqual(cc._wp_name("..\\..\\evil\x07name.webp"), "evilname")
        self.assertEqual(cc._wp_name(""), "Wallpaper")
        self.assertEqual(len(cc._wp_name("x" * 300 + ".png")), 80)

    def test_bad_and_unknown_ids(self):
        for bad in ("../index", "ABC", "x" * 32, ""):
            with self.subTest(bad=bad), self.assertRaises(HTTPException) as e:
                cc.wallpaper_path(bad)
            self.assertEqual(e.exception.status_code, 400)
        with self.assertRaises(HTTPException) as e:
            cc.wallpaper_path("0" * 32)
        self.assertEqual(e.exception.status_code, 404)

    def test_tampered_index_cannot_escape_the_folder(self):
        row = cc.store_wallpaper(PNG, "a.png")
        idx = self.store.tmp / "wallpapers" / "index.json"
        doc = json.loads(idx.read_text(encoding="utf-8"))
        doc["items"][0]["file"] = "../config.json"
        (self.store.tmp / "config.json").write_text("{}", encoding="utf-8")
        idx.write_text(json.dumps(doc), encoding="utf-8")
        with self.assertRaises(HTTPException) as e:
            cc.wallpaper_path(row["id"])
        self.assertEqual(e.exception.status_code, 404)

    def test_corrupt_index_reads_as_empty(self):
        d = self.store.tmp / "wallpapers"
        d.mkdir(parents=True)
        (d / "index.json").write_text("not json", encoding="utf-8")
        self.assertEqual(cc.list_wallpapers(), {"items": []})
        cc.store_wallpaper(GIF, "g.gif")
        self.assertEqual(len(cc.list_wallpapers()["items"]), 1)

    def test_library_cap(self):
        saved = cc.WALLPAPER_MAX_ITEMS
        cc.WALLPAPER_MAX_ITEMS = 2
        try:
            cc.store_wallpaper(PNG, "1")
            cc.store_wallpaper(JPEG, "2")
            # Already stored content is still answered when full (a device re-migrating).
            self.assertTrue(cc.store_wallpaper(PNG, "1 again")["existing"])
            with self.assertRaises(HTTPException) as e:
                cc.store_wallpaper(GIF, "3")
            self.assertEqual(e.exception.status_code, 507)
        finally:
            cc.WALLPAPER_MAX_ITEMS = saved


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.store = TempStore().__enter__()
        app = FastAPI()
        app.include_router(cc.router)
        self.c = TestClient(app)

    def tearDown(self):
        self.store.__exit__(None, None, None)

    def test_upload_list_get(self):
        r = self.c.post("/api/cc/wallpapers", files={"file": ("e46.webp", WEBP, "image/webp")})
        self.assertEqual(r.status_code, 200, r.text)
        wid = r.json()["id"]
        self.assertEqual(self.c.get("/api/cc/wallpapers").json()["items"][0]["id"], wid)
        got = self.c.get(f"/api/cc/wallpapers/{wid}")
        self.assertEqual(got.status_code, 200)
        self.assertEqual(got.content, WEBP)
        self.assertEqual(got.headers["content-type"], "image/webp")

    def test_upload_refusals(self):
        r = self.c.post("/api/cc/wallpapers", files={"file": ("x.svg", SVG, "image/svg+xml")})
        self.assertEqual(r.status_code, 415)
        r = self.c.post("/api/cc/wallpapers", files={"file": ("x.png", b"not an image", "image/png")})
        self.assertEqual(r.status_code, 415)
        self.assertEqual(self.c.get("/api/cc/wallpapers").json()["items"], [])

    def test_no_route_removes_a_wallpaper(self):
        wid = self.c.post("/api/cc/wallpapers", files={"file": ("a.png", PNG, "image/png")}).json()["id"]
        self.assertEqual(self.c.delete(f"/api/cc/wallpapers/{wid}").status_code, 405)
        self.assertEqual(self.c.get(f"/api/cc/wallpapers/{wid}").status_code, 200)

    def test_routes_are_under_api_so_the_gateway_token_gates_them(self):
        paths = {r.path for r in cc.router.routes if "wallpapers" in getattr(r, "path", "")}
        self.assertEqual(paths, {"/api/cc/wallpapers", "/api/cc/wallpapers/{wid}"})


if __name__ == "__main__":
    unittest.main()
