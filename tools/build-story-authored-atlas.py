"""Собирает отдельный маленький top-down atlas для двух авторских GLB."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
STYLE = ROOT / "public" / "assets" / "styles" / "stylized"
ATLAS = STYLE / "story-topdown.png"
MANIFEST = STYLE / "manifest.json"


def scaled_canvas(width: int, height: int, scale: int = 3):
    return Image.new("RGBA", (width * scale, height * scale), (0, 0, 0, 0)), scale


def draw_broken_obelisk() -> Image.Image:
    image, scale = scaled_canvas(246, 90)
    draw = ImageDraw.Draw(image)
    s = scale
    draw.ellipse((15 * s, 66 * s, 232 * s, 86 * s), fill=(54, 38, 29, 55))
    draw.rounded_rectangle((24 * s, 27 * s, 151 * s, 59 * s), radius=7 * s, fill="#b9824d", outline="#67462f", width=2 * s)
    draw.rounded_rectangle((147 * s, 22 * s, 220 * s, 64 * s), radius=7 * s, fill="#b9824d", outline="#67462f", width=2 * s)
    draw.polygon([(9 * s, 44 * s), (25 * s, 24 * s), (42 * s, 44 * s), (25 * s, 62 * s)], fill="#d3a66a", outline="#67462f")
    draw.line((145 * s, 29 * s, 154 * s, 51 * s), fill="#67462f", width=3 * s)
    draw.line((105 * s, 31 * s, 111 * s, 54 * s), fill="#67462f", width=2 * s)
    import math
    for x, y, angle in ((58, 42, 0), (89, 42, 20), (121, 42, -15)):
        points = []
        for index in range(8):
            radius = 8 if index % 2 == 0 else 3.2
            a = (index * 45 + angle) * math.pi / 180
            points.append(((x + radius * math.cos(a)) * s, (y + radius * math.sin(a)) * s))
        draw.polygon(points, fill="#2aa9a5", outline="#176d72")
    draw.polygon([(184 * s, 51 * s), (209 * s, 40 * s), (228 * s, 50 * s), (206 * s, 61 * s)], fill="#d5b37a")
    return image.resize((246, 90), Image.Resampling.LANCZOS)


def draw_reliquary() -> Image.Image:
    image, scale = scaled_canvas(246, 230)
    draw = ImageDraw.Draw(image)
    s = scale
    draw.ellipse((28 * s, 200 * s, 218 * s, 226 * s), fill=(35, 25, 22, 65))
    draw.rounded_rectangle((39 * s, 22 * s, 207 * s, 205 * s), radius=13 * s, fill="#8f552e", outline="#4c2b21", width=4 * s)
    draw.polygon([(42 * s, 65 * s), (123 * s, 15 * s), (204 * s, 65 * s), (194 * s, 193 * s), (52 * s, 193 * s)], fill="#a96c37", outline="#c48743")
    draw.line((56 * s, 68 * s, 56 * s, 189 * s), fill="#c48743", width=5 * s)
    draw.line((190 * s, 68 * s, 190 * s, 189 * s), fill="#c48743", width=5 * s)
    draw.ellipse((84 * s, 76 * s, 162 * s, 154 * s), fill="#a62c35", outline="#c48743", width=6 * s)
    draw.ellipse((102 * s, 90 * s, 130 * s, 118 * s), fill="#ec5960")
    draw.polygon([(123 * s, 34 * s), (146 * s, 57 * s), (123 * s, 80 * s), (100 * s, 57 * s)], fill="#c48743", outline="#4c2b21", width=3 * s)
    draw.line((123 * s, 47 * s, 123 * s, 68 * s), fill="#4c2b21", width=3 * s)
    draw.line((112 * s, 57 * s, 134 * s, 57 * s), fill="#4c2b21", width=3 * s)
    draw.rectangle((79 * s, 188 * s, 167 * s, 207 * s), fill="#4c2b21")
    return image.resize((246, 230), Image.Resampling.LANCZOS)


def update_manifest(frames: dict[str, dict[str, int]]) -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    manifest["atlas"]["key"] = hashlib.sha256((STYLE / "topdown.webp").read_bytes()).hexdigest()
    manifest["props"]["broken_obelisk"][0] = {
        "key": "story-broken-obelisk-v2",
        "url": "props/story_broken_obelisk.glb",
        "yaw": 0,
        "maxHeight": 0.45,
        "preview": {"image": "story-topdown.png", **frames["broken_obelisk"]},
        "size": [1.4, 0.45, 0.5],
    }
    manifest["props"]["reliquary"][0] = {
        "key": "story-reliquary-v2",
        "url": "props/story_reliquary.glb",
        "yaw": 0,
        "maxHeight": 0.98,
        "preview": {"image": "story-topdown.png", **frames["reliquary"]},
        "size": [0.78, 0.98, 0.52],
    }
    sources = list(manifest.get("sources", []))
    for source in ["tools/build-story-authored-assets.mjs", "tools/build-story-authored-atlas.py", "story-authored-provenance.json"]:
        if source not in sources:
            sources.append(source)
    manifest["sources"] = sources
    existing_order = [entry["file"] for entry in manifest["files"]]
    files = {entry["file"]: entry for entry in manifest["files"]}
    for relative in ["topdown.webp", "story-topdown.png", "props/story_broken_obelisk.glb", "props/story_reliquary.glb", "story-authored-provenance.json"]:
        data = (STYLE / relative).read_bytes()
        files[relative] = {"file": relative, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    manifest["files"] = [files[key] for key in existing_order] + [entry for key, entry in files.items() if key not in existing_order]
    revision_source = "".join(entry["sha256"] for entry in manifest["files"]).encode()
    manifest["revision"] = hashlib.sha256(revision_source).hexdigest()[:16]
    with MANIFEST.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n")


def main() -> None:
    obelisk = draw_broken_obelisk()
    reliquary = draw_reliquary()
    atlas = Image.new("RGBA", (512, 256), (0, 0, 0, 0))
    atlas.alpha_composite(obelisk, (0, 0))
    atlas.alpha_composite(reliquary, (256, 0))
    atlas.save(ATLAS, format="PNG", optimize=True)
    provenance_path = STYLE / "story-authored-provenance.json"
    provenance = json.loads(provenance_path.read_text(encoding="utf-8"))
    provenance["atlas"] = {
        "file": "styles/stylized/story-topdown.png",
        "sha256": hashlib.sha256(ATLAS.read_bytes()).hexdigest(),
        "method": "programmatic top-down illustration aligned to the authored GLB dimensions",
        "frames": {
            "broken_obelisk": {"x": 0, "y": 0, "w": obelisk.width, "h": obelisk.height},
            "reliquary": {"x": 256, "y": 0, "w": reliquary.width, "h": reliquary.height},
        },
    }
    with provenance_path.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n")
    update_manifest({
        "broken_obelisk": {"x": 0, "y": 0, "w": obelisk.width, "h": obelisk.height},
        "reliquary": {"x": 256, "y": 0, "w": reliquary.width, "h": reliquary.height},
    })
    print(json.dumps({"atlas": str(ATLAS), "size": list(atlas.size)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
