"""Авторская текстура следа огненного шара для открытого мира.
В Blender MCP задайте ROOT (абсолютный путь к репозиторию с прямыми слешами).
Перед запуском создайте public/assets/effects и tmp/fireball-art.
После экспорта обновите реестр через node tools/register-asset-rights.mjs
effects/fireball-soot.png effects/fireball-embers.png.
"""
import bpy
from math import hypot, exp
from mathutils.noise import noise, voronoi


def sat(v):
    return min(1., max(0., v))


def burn(x, y):
    r = hypot(x, y)
    if r > .98:
        return (0.,) * 4, (0.,) * 4
    # Потоки пепла расходятся от места удара и рвутся на мелкие волокна.
    swirl = noise((x * 5, y * 5, 6.7))
    grit = noise((x * 94, y * 94, 4.1))
    grain = noise((x * 220, y * 220, 8.9))
    char = noise((x * 26, y * 26, 2.4))
    warp = .046 * swirl + .012 * char + .004 * grit
    u, v = (x + warp) / (r + .012), (y - warp) / (r + .012)
    streak = noise((u * 10, v * 10, 2 * r))
    sweep = noise((u * 38, v * 38, 4 * r))
    fibre = noise((u * 105, v * 105, 8 * r))
    fleck = .13 * char + .09 * grit + .09 * grain
    extent = .57 + .30 * streak + .21 * sweep + .09 * fibre + .20 * swirl
    edge = sat((.98 - r) * 9)
    cloud = sat((extent + .17 - r + fleck) * 2.9)
    soot = sat((extent - r + fleck) * 5)
    alpha = edge * sat((.34 * cloud + .52 * soot + .20 * sat(1 - 2 * r))
                       * (.94 + .38 * char + .37 * grain + .21 * grit))
    # Изломы корки с островками горячего угля между серыми чешуйками.
    d = voronoi((x * 12 + warp * 6, y * 12 - warp * 5, 1.7))[0]
    gap = d[1] - d[0]
    ash = sat(.38 + .47 * char + .33 * grain + .26 * grit + .33 * swirl)
    tone = (.055 + .26 * ash ** 2 + .08 * exp(-gap * 12)) * (.5 + .5 * sat(gap * 22))
    hot = sat((noise((x * 8, y * 8, 3.2)) + .24 * char + .22 * grit - .05) * 3)
    glow = hot * soot * edge * sat((.74 - r) * 4)
    heat = glow * sat(1.4 * exp(-gap * 31) + .27 * exp(-gap * 6) + sat(grain * 3 - 1.05))
    return (tone * 1.14, tone * .93, tone * .86, alpha), (1., .18 + heat * .52, .026 + heat ** 3 * .19, heat)


def export(root):
    layers = [[], [], []]
    for j in range(512):
        for i in range(512):
            base, fire = burn((i - 255.5) / 256, (j - 255.5) / 256)
            layers[0].extend(base)
            layers[1].extend(fire)
            for k, ground in enumerate((.52, .46, .38)):
                layers[2].append(sat(ground * (1 - base[3]) + base[k] * base[3] + fire[k] * fire[3]))
            layers[2].append(1.)
    scene = bpy.data.scenes.new("Fireball surface study")
    try:
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGBA'
        scene.render.image_settings.color_depth = '8'
        scene.view_settings.view_transform = 'Raw'
        scene.render.dither_intensity = 0
        for path, pixels in zip(('/public/assets/effects/fireball-soot.png',
                                 '/public/assets/effects/fireball-embers.png',
                                 '/tmp/fireball-art/preview.png'), layers):
            image = bpy.data.images.new("Fireball study", 512, 512, alpha=True)
            try:
                image.colorspace_settings.name = 'Non-Color'
                image.pixels.foreach_set(pixels)
                image.save_render(root + path, scene=scene)
            finally:
                bpy.data.images.remove(image)
    finally:
        bpy.data.scenes.remove(scene)


export(ROOT)
