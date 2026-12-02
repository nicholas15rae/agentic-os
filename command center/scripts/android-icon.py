"""Android adaptive launcher icon for Gabagoul (run after `npx tauri icon`, which writes a white
adaptive background and puts the whole rounded-square icon in the foreground, so the S22 would
show a white circle with a small dark tile).

    node scripts/render-icon.mjs src-tauri/icons/icon-source.svg src-tauri/icons/icon-source.png --android-foreground <tmp>/fg.png
    python scripts/android-icon.py <tmp>/fg.png

Writes `ic_launcher_foreground.png` at every density (108 dp canvas) and sets the adaptive
background to the icon's dark colour. The legacy `ic_launcher.png` / `ic_launcher_round.png`
(pre-Android 8) stay as `tauri icon` made them.
"""
import sys
from pathlib import Path

from PIL import Image

RES = Path(__file__).resolve().parent.parent / "src-tauri/gen/android/app/src/main/res"
SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
BACKGROUND = "#1C1417"  # the icon's dark background, between its gradient's two ends


def main(fg_png: str) -> None:
    src = Image.open(fg_png).convert("RGBA")
    for dpi, px in SIZES.items():
        out = RES / f"mipmap-{dpi}" / "ic_launcher_foreground.png"
        src.resize((px, px), Image.LANCZOS).save(out, optimize=True)
        print("wrote", out.relative_to(RES))
    (RES / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'  <color name="ic_launcher_background">{BACKGROUND}</color>\n</resources>\n',
        encoding="utf-8",
    )
    print("background", BACKGROUND)


if __name__ == "__main__":
    main(sys.argv[1])
