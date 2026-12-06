#!/usr/bin/env python3
"""Собирает локальные покрытия карты из одного листа 3 × 2. Требуется Pillow."""

import argparse
import hashlib
import io
import json
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageEnhance, ImageFilter, ImageOps, ImageStat


ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(__file__).parent / "fixtures/authored-terrain-v1.png"
PACK = "styles/stylized"
VERSION = "story-v1"
# Ключ, колонка, ряд, контраст, яркость, повтор и глубина в 3D.
FLOORS = (
    ("grass", 0, 0, .97, 1.0, 8, .018),
    ("earth", 1, 0, .86, .83, 8, .023),
    ("flagstone", 2, 0, .86, .98, 4, .04),
    ("wood", 0, 1, .83, .91, 4, .014),
    ("planks-dark", 0, 1, .82, .74, 4, .014),
    ("sand", 1, 1, .84, .98, 8, .015),
    ("cave", 2, 1, .86, .90, 4, .036),
)


def join_edges(image, overlap):
    """Края в зоне повтора продолжают соседние пиксели исходного листа."""
    width, height = image.size
    first = image.crop((0, 0, overlap, height))
    last = image.crop((width - overlap, 0, width, height))
    # Нулевой вес на краю оставляет естественный градиент к последней колонке.
    ramp = bytes(round(255 * (.5 - .5 * math.cos(math.pi * x / (overlap - 1))))
                 for x in range(overlap))
    mask = Image.frombytes("L", (overlap, height), ramp * height)
    stitched = image.crop((0, 0, width - overlap, height))
    stitched.paste(Image.composite(first, last, mask), (0, 0))
    return stitched


def make_color(sheet, column, row, contrast, brightness):
    # Снимаем 6 пикселей с границ, чтобы на стыке не попал соседний материал.
    left, top = column * 512 + 6, row * 512 + 6
    source = sheet.crop((left, top, left + 500, top + 500))
    horizontal = join_edges(source, 32)
    joined = join_edges(horizontal.transpose(Image.Transpose.TRANSPOSE), 32).transpose(Image.Transpose.TRANSPOSE)
    tile = joined.resize((512, 512), Image.Resampling.LANCZOS)
    if column == 0 and row == 0:
        # Приглушаем пятна света размером в несколько клеток: они повторялись
        # по полю. Узкие травинки и мелкие пятна остаются в самой фактуре.
        luma = tile.convert("L")
        light = wrapped_blur(luma, 24)
        average = ImageStat.Stat(light).mean[0]
        correction = light.point(lambda value: round(128 + .67 * (average - value)))
        tile = ImageChops.add(tile, correction.convert("RGB"), offset=-128)
        red, green, blue = tile.split()
        tile = Image.merge("RGB", (red.point(lambda value: round(.88 * value)),
                                   green.point(lambda value: round(1.03 * value)),
                                   blue.point(lambda value: value + 5)))
    return ImageEnhance.Brightness(ImageEnhance.Contrast(tile).enhance(contrast)).enhance(brightness)


def wrapped_blur(image, radius):
    side = image.width
    padding = math.ceil(radius * 3)
    wrapped = Image.new("L", (side * 3, side * 3))
    for y in range(3):
        for x in range(3):
            wrapped.paste(image, (x * side, y * side))
    slab = wrapped.crop((side - padding, side - padding, 2 * side + padding, 2 * side + padding))
    return slab.filter(ImageFilter.GaussianBlur(radius)).crop((padding, padding, side + padding, side + padding))


def material_maps(color):
    """Простейший рельеф из яркости, с циклической выборкой цвета по краям."""
    side = 256
    luma = color.resize((side, side), Image.Resampling.LANCZOS).convert("L")
    height = ImageOps.autocontrast(wrapped_blur(luma, 1.1), cutoff=2)
    differences = zip(*(ImageChops.offset(height, x, y).get_flattened_data() for x, y in ((-1, 0), (1, 0), (0, -1), (0, 1))))
    normal = bytearray()
    for right, left, bottom, top in differences:
        dx, dy = (left - right) / 85, (bottom - top) / 85
        scale = 127.5 / math.sqrt(1 + dx * dx + dy * dy)
        normal.extend(round(127.5 + value * scale) for value in (dx, dy, 1))
    occlusion = height.point(lambda value: round(192 + 63 * value / 255))
    roughness = height.point(lambda value: round(244 - 28 * value / 255))
    orm = Image.merge("RGB", (occlusion, roughness, Image.new("L", height.size)))
    return {"color": color, "normal": Image.frombytes("RGB", height.size, normal), "orm": orm, "height": height}


def write_or_check(path, data, check):
    if check:
        if not path.is_file() or path.read_bytes() != data:
            raise SystemExit(f"Пересоберите покрытие {path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.is_file() or path.read_bytes() != data:
        path.write_bytes(data)


def json_bytes(value, indent):
    return (json.dumps(value, ensure_ascii=False, indent=indent) + "\n").encode("utf-8")


def main(root, check, tiles_only):
    assets = root / "public/assets"
    style_path = assets / PACK / "manifest.json"
    terrain_path = assets / "maps/terrain/terrain-tiles.json"
    terrain = None if tiles_only else json.loads(terrain_path.read_text(encoding="utf-8"))
    style = None if tiles_only else json.loads(style_path.read_text(encoding="utf-8"))
    published_files = {entry["file"]: entry for entry in style["files"]} if style else {}
    records = []
    with Image.open(SOURCE) as original:
        if original.size != (1536, 1024):
            raise SystemExit(f"Ожидался лист 1536 × 1024, получено {original.size}")
        sheet = original.convert("RGB")
    for key, x, y, contrast, brightness, cells, relief in FLOORS:
        paths = {}
        for kind, tile in material_maps(make_color(sheet, x, y, contrast, brightness)).items():
            file = f"floors/{VERSION}-{key}/{kind}.png"
            buffer = io.BytesIO()
            if kind == "color":
                tile = tile.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
            tile.save(buffer, format="PNG", optimize=True)
            data = buffer.getvalue()
            write_or_check(assets / PACK / file, data, check)
            records.append({"file": file, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
            paths[kind] = file
        if terrain is not None and style is not None:
            floor_path = f"{PACK}/{paths['color']}"
            style_floor = dict(paths, cells=cells, relief=relief)
            if key == "grass":
                style_floor["turf"] = False
            if check and (terrain["floors"].get(key) != floor_path or style["floors"].get(key) != style_floor):
                raise SystemExit(f"Пересоберите запись покрытия {key}")
            terrain["floors"][key] = floor_path
            style["floors"][key] = style_floor
    if check and not tiles_only and any(published_files.get(record["file"]) != record for record in records):
        raise SystemExit("Пересоберите хеши покрытий в манифесте стиля")
    if check or terrain is None or style is None:
        return
    terrain["version"] = "skazanie:terrain-tiles-v2"
    style["files"] = sorted([entry for entry in style["files"] if not entry["file"].startswith(f"floors/{VERSION}-")] + records,
                            key=lambda entry: entry["file"])
    if "tools/build-story-terrain.py" not in style["sources"]:
        style["sources"].append("tools/build-story-terrain.py")
    style["revision"] = hashlib.sha256(json_bytes({key: value for key, value in style.items() if key != "revision"}, 1)).hexdigest()[:16]
    write_or_check(terrain_path, json_bytes(terrain, 2), check)
    write_or_check(style_path, json_bytes(style, 1), check)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--check", action="store_true", help="сравнить с опубликованными файлами")
    parser.add_argument("--tiles-only", action="store_true", help="подготовить только изображения в отдельном каталоге")
    args = parser.parse_args()
    main(args.root, args.check, args.tiles_only)
