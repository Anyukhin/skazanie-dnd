"""Запуск через Blender MCP с ROOT = строка пути к корню проекта. Свою сцену сохраняем отдельно."""
import bpy
from math import cos, sin, pi
from mathutils import Vector, Euler
OUT = ROOT + '/public/assets/models/hero-species/'
SCENE = bpy.data.scenes.new('Облики героев')
# Размеры в миллиметрах, +Y вверх, +Z вперёд. Три канала с палитрой героя.
SKIN, HAIR, EYE = 'skin', 'hair', 'eye'
IVORY, DARK, GOLD, ROSE = 'f7dfa7', '22191c', 'd39944', '9c5052'
BASE = {SKIN: '96654a', HAIR: '412823', EYE: 'ffc051'}


def rgb(color):
    return tuple(int(BASE.get(color, color)[i:i+2], 16) / 255 for i in (0, 2, 4))


def Piece(socket):
    return dict(socket=socket, vertices=[], faces=[], colors=[], channels=[])


def ring(self, points, color, shade, first):
    start = len(self['vertices'])
    n = len(points)
    for i, point in enumerate(points):
        self['vertices'].append(tuple(point))
        self['colors'].append(tuple(c * shade for c in rgb(color)))
        self['channels'].append((list(BASE).index(color)+1 if color in BASE else 0, shade))
        if not first:
            a = start + i
            b = start + (i+1) % n
            self['faces'].extend([(a-n, b-n, a), (a, b-n, b)])

def oval(self, color, center, size, angle=0, n=14, shade=1):
    rotation = Euler((0, 0, angle)).to_matrix()
    for i in range(n//2+1):
        t = pi * (.002 + .996 * i/(n//2))
        points = [Vector(center) + rotation @ Vector((size[0]*sin(t)*cos(a), size[1]*cos(t), size[2]*sin(t)*sin(a)))
                  for a in (2*pi*j/n for j in range(n))]
        ring(self, points, color, shade*(.84+.16*cos(t)), i == 0)

def sweep(self, color, path, shade=1, n=10):
    across = Vector((1, 0, 0))
    for i, (x, y, z, r, *depth) in enumerate(path):
        tangent = (Vector(path[min(i+1, len(path)-1)][:3]) - Vector(path[max(0, i-1)][:3])).normalized()
        if abs(across.dot(tangent)) > .99:
            across = tangent.orthogonal()
        normal = tangent.cross(across).normalized()
        across = normal.cross(tangent).normalized()
        points = [Vector((x, y, z)) + across*r*cos(a) + normal*(depth or [r])[0]*sin(a)
                  for a in (2*pi*j/n for j in range(n))]
        ring(self, points, color, shade*(.78+.22*i/(len(path)-1)), i == 0)


def export(key, parts, replace=False):
    # Один материал на деталь. В UV храним номера каналов и затенение для перекраски.
    col = bpy.data.collections.new(key)
    SCENE.collection.children.link(col)
    for i, part in enumerate(parts):
        verts = [(x/1000, y/1000, z/1000) for x, y, z in part['vertices']]
        mesh = bpy.data.meshes.new(key + '.' + part['socket'])
        mesh.from_pydata([(x, -z, y) for x, y, z in verts], [], part['faces'])
        mesh.update()
        mesh.polygons.foreach_set('use_smooth', [True]*len(mesh.polygons))
        paint = mesh.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        paint.data.foreach_set('color', [v for color in part['colors'] for v in (*[c**2.2 for c in color], 1)])
        uv = mesh.attributes.new('_palette', 'FLOAT_VECTOR', 'POINT')
        uv.data.foreach_set('vector', [v for channel in part['channels'] for v in (*channel, 0)])
        obj = bpy.data.objects.new(mesh.name, mesh)
        col.objects.link(obj)
        obj['socket'] = part['socket']
        obj['replace'] = replace
    with bpy.context.temp_override(scene=SCENE, view_layer=SCENE.view_layers[0]):
        status = bpy.ops.export_scene.gltf(filepath=OUT+key+'.glb', export_format='GLB', collection=col.name,
            export_animations=False, export_extras=True, export_attributes=True, export_vertex_color='ACTIVE',
            export_normals=False, export_yup=True)
        if 'FINISHED' not in status:
            raise RuntimeError(status)
    for obj in col.objects:
        obj.location = ((len(SCENE.collection.children)-1)%9*1.6, (len(SCENE.collection.children)-1)//9*2, 1.6 if obj['socket'] == 'Head' else 0)


def beast(key):
    head = Piece('Head')
    def ball(*args, **kwargs): oval(head, *args, **kwargs)
    def horn(*args, **kwargs): sweep(head, *args, **kwargs)
    parts = [head]
    birds = key in ('kenku', 'aarakocra', 'owlin')
    reptile = key in ('kobold', 'lizardfolk', 'tortle', 'locathah', 'grung')
    feline = key in ('leonin', 'tabaxi', 'lupin', 'harengon', 'bugbear', 'hadozee')
    metal = key in ('autognome', 'warforged')
    width = 115 if key in ('giff', 'loxodon', 'minotaur', 'owlin', 'grung') else 96
    ball(SKIN, (0, 84, 5), (width, 108, 99), n=22)
    ball(SKIN, (0, 12, 24), (width*.74, 44, 75), shade=.84)
    if key == 'minotaur':
        ball(SKIN, (0, 54, 84), (81, 92, 83))
        ball(SKIN, (0, -6, 125), (72, 39, 68), shade=.76)
        ball('634341', (0, 18, 165), (85, 49, 50), n=20)
        for i in range(-4, 5):
            x = i*14
            horn(HAIR, [(x, 165, 31, 25), (x, 161, 67, 21), (x+9, 133+abs(i)*4, 96, 1)])
        for s in (-1, 1):
            horn(IVORY, [(s*68, 122, 1, 42), (s*119, 134, 5, 37), (s*166, 162, 15, 30),
                         (s*196, 200, 39, 20), (s*204, 239, 67, 10), (s*193, 277, 101, .5)], n=16)
            horn(GOLD, [(s*119, 134, 5, 40), (s*132, 141, 8, 39)])
            ball(SKIN, (s*132, 88, -4), (63, 26, 22), -s*.32)
            ball(ROSE, (s*139, 86, 13), (39, 15, 7), -s*.32)
            ball(DARK, (s*36, 27, 207), (15, 9, 8), s*.37)
            horn(HAIR, [(s*83, 74, 28, 27), (s*96, 39, 39, 22), (s*102, -7, 45, 1)])
        horn(GOLD, [(26*cos(a*.21), -1+26*sin(a*.21), 216, 4) for a in range(31)])
    elif birds:
        for s in (-1, 1):
            if key == 'owlin':
                ball(IVORY, (s*47, 90, 72), (57, 69, 29))
            for i in range(5):
                x = s*(75+i*3)
                horn(HAIR, [(x, 118-i*11, -22, 24), (s*100, 89-i*16, -56, 22), (s*112, 80-i*26, -115, .5)])
        length = {'kenku': 235, 'aarakocra': 188, 'owlin': 146}[key]
        horn(DARK if key == 'kenku' else GOLD, [(0, 65, 69, 45, 46), (0, 64, 108, 34, 41),
             (0, 47, length-19, 17, 26), (0, 13, length, .5)])
        horn(DARK, [(0, 18, 55, 37), (0, 22, length-31, 16), (0, 16, length-4, 1)])
    elif feline:
        dog = key == 'lupin'
        z = 162 if dog else 114
        ball(SKIN, (0, 47, z*.66), (61, 58, z*.51))
        ball(IVORY, (0, 12, z-9), (50, 29, 34), shade=.82)
        for s in (-1, 1):
            ball('ebc998', (s*21, 33, z), (31, 22, 26))
            for i in range(3):
                ball(DARK, (s*(20+i*6), 31+(i%2)*7, z+25), (2, 2, 2), n=6)
            if key == 'harengon':
                ball(SKIN, (s*67, 233, -22), (38, 135, 23), -s*.22)
                ball(ROSE, (s*68, 241, -3), (24, 104, 13), -s*.22)
            elif key in ('hadozee', 'leonin'):
                ball(SKIN, (s*93, 134, 1), (39, 41, 22))
                ball(ROSE, (s*96, 134, 17), (25, 28, 12))
            else:
                horn(SKIN, [(s*57, 135, -3, 42), (s*81, 174, 0, 29), (s*109, 222, 8, .5)])
                horn(ROSE, [(s*61, 146, 31, 20, 6), (s*83, 173, 25, 14, 5), (s*103, 210, 14, .5)])
            if key in ('leonin', 'bugbear'):
                for i in range(9):
                    a = i*pi/9
                    x, y = s*sin(a), cos(a)
                    horn(HAIR, [(x*71, 79+y*75, -26, 33), (x*114, 75+y*115, -16, 29),
                                (x*(135+i*4), 35+y*142, 1, .5)])
            if key == 'tabaxi':
                for i in range(3):
                    horn(HAIR, [(s*86, 72-i*12, 30, 7), (s*56, 65-i*13, 89, .5)])
        ball(DARK, (0, 52, z+19), (23, 12, 13))
    elif reptile or key == 'giff':
        size = dict(kobold=182, lizardfolk=173, tortle=126, locathah=117, grung=110, giff=164)[key]
        w = width*(.55 if key == 'kobold' else .89)
        ball(SKIN, (0, 13, size*.54), (w*.91, 33, size*.54), shade=.76)
        ball(DARK, (0, 27, size*.59), (w*.99, 14, size*.49))
        ball(SKIN, (0, 52, size*.57), (w, 42, size*.54))
        for s in (-1, 1):
            ball(DARK, (s*w*.38, 74, size*.96), (8, 5, 9))
            if key == 'giff':
                ball(SKIN, (s*86, 162, -11), (24, 31, 16), -s*.58)
                horn(IVORY, [(s*75, 4, 142, 14), (s*88, 52, 163, .5)])
            if key in ('kobold', 'lizardfolk'):
                horn(IVORY if key == 'kobold' else SKIN, [(s*53, 141, -16, 25), (s*72, 189, -89, 15), (s*79, 212, -164, .5)])
                for i in range(4):
                    horn(IVORY, [(s*(w*.72-i*5), 33, size*.91+i*6, 5), (s*(w*.72-i*5), 19, size*.91+i*6, .5)])
            if key == 'grung':
                ball(SKIN, (s*67, 138, 50), (41, 45, 46))
                for i in range(4):
                    ball(GOLD, (s*(90-i*9), 72+i*3, 65+i*7), (5, 5, 5), n=8)
        if key == 'tortle':
            shell = Piece('Back')
            parts.append(shell)
            oval(shell, '60452e', (0, 1230, -200), (316, 393, 186))
            for i in range(-1, 2):
                for j in range(-1, 2):
                    oval(shell, '977043', (i*151, 1230+j*190, -337+(i*i+j*j)*26), (95, 116, 49), n=8)
    elif key == 'loxodon':
        horn(SKIN, [(0, 94, 65, 58), (0, 21, 131, 46), (0, -97, 158, 32),
                    (0, -180, 193, 25), (0, -202, 242, 22), (0, -175, 273, 20)])
        for s in (-1, 1):
            ball(SKIN, (s*113, 70, -18), (77, 113, 23), -s*.31)
            ball(ROSE, (s*123, 80, 1), (53, 85, 11), -s*.31, shade=.72)
            horn(IVORY, [(s*47, 27, 82, 19), (s*64, -48, 147, 16), (s*84, -67, 193, 11), (s*87, -35, 249, .5)])
    elif metal:
        ball(DARK, (0, 89, 62), (88, 66, 54))
        ball(SKIN, (0, 32, 90), (61, 49, 39), n=8)
        for i in range(-2, 3):
            ball(DARK, (i*12, 35, 129-abs(i)*4), (3, 19, 3), n=8)
        for s in (-1, 1):
            ball(GOLD, (s*90, 90, 0), (19, 41, 41), n=10)
        if key == 'autognome':
            horn(GOLD, [(0, 166, 0, 9), (0, 242, 0, 5)])
            ball(EYE, (0, 241, 0), (16, 16, 16))
    elif key == 'thri-kreen':
        for s in (-1, 1):
            horn(SKIN, [(s*53, 141, 3, 11), (s*62, 241, 38, 7), (s*113, 299, 64, 1)])
            horn('513b2b', [(s*54, 47, 72, 28), (s*46, 9, 132, 17), (s*8, 24, 159, .5)])
            arm = Piece('Arm'+('L' if s > 0 else 'R'))
            parts.append(arm)
            sweep(arm, SKIN, [(s*110, 1250, 0, 43), (s*280, 1070, -122, 32), (s*301, 958, 33, 22), (s*279, 957, 166, 14)])
            for j in (-1, 1):
                sweep(arm, DARK, [(s*279, 957, 161, 15), (s*(272+j*24), 943, 199, 9), (s*265, 910, 226, .5)])
    for s in (-1, 1):
        x, y, z = (s*46, 91, 91)
        if key == 'minotaur': x, y, z = s*67, 85, 101
        if key == 'grung': x, y, z = s*68, 139, 91
        if key == 'loxodon': x, y, z = s*64, 93, 83
        if metal: z = 108
        r = {'owlin': 32, 'thri-kreen': 33, 'grung': 25, 'autognome': 25, 'plasmoid': 22}.get(key, 16)
        ball(DARK, (x, y, z), (r*1.23, r*1.11, 12))
        ball(EYE, (x, y, z+6), (r, r, 11))
        if not metal and key != 'plasmoid':
            ball(DARK, (x, y, z+14), (r*(.24 if reptile else .52), r*.69, 6))
        ball('ffffff', (x-4, y+5, z+19), (3, 3, 2), n=8)
        if r < 20:
            ball(SKIN, (x, y+18, z-3), (33, 12, 16), s*.26, shade=.79)
    return parts


def steed(ram):
    body = Piece('Back')
    pieces = [body]
    coat = '957152' if ram else '844730'
    rump = -690 if ram else -858
    oval(body, coat, (0, 856, rump*.48), (258, 254, -rump*.62), n=22)
    oval(body, coat, (0, 883, -34), (248, 279, 268), n=18)
    oval(body, coat, (0, 894, rump), (267, 248, 284), n=18)
    sweep(body, HAIR, [(0, 1002, rump-175, 59), (0, 888, rump-289, 49), (32, 675, rump-357, 44),
                     (61, 511, rump-377, 65), (114, 322, rump-397, 1)])
    for side in (-1, 1):
        for back in (False, True):
            leg = Piece(('Rear' if back else 'Fore') + ('L' if side > 0 else 'R'))
            pieces.append(leg)
            x = side*153
            z = rump if back else 0
            oval(leg, coat, (x, 792, z), (118, 228, 172))
            sweep(leg, coat, [(x, 815, z, 102), (x, 608, z+60, 92), (x, 424, z-84 if back else z+21, 54),
                           (x, 349, z-81 if back else z+15, 41), (x, 162, z-51 if back else z, 32),
                           (x, 112, z, 46), (x, 62, z+28, 38)])
            oval(leg, IVORY, (x, 131, z), (49, 51, 52), shade=.87)
            sweep(leg, DARK, [(x, 103, z+23, 45, 50), (x, 61, z+38, 57, 68), (x, 4, z+51, 64, 86), (x, 1, z+51, .1)])
        sweep(body, '452b22', [(side*166, 1085, 59, 21), (side*239, 1005, -12, 21), (side*255, 824, -94, 21),
                            (side*181, 687, -131, 21), (0, 624, -144, 21)])
        oval(body, GOLD, (side*256, 886, -68), (15, 39, 39))
    return pieces


def ornament(key):
    head = Piece('Head')
    def ball(*args, **kwargs): oval(head, *args, **kwargs)
    def horn(*args, **kwargs): sweep(head, *args, **kwargs)
    parts = [head]
    for s in (-1, 1):
        if key in ('goblin', 'hobgoblin', 'verdan', 'boggart', 'firbolg', 'orc', 'githyanki', 'githzerai'):
            size = dict(goblin=204, hobgoblin=171, verdan=180, boggart=210, firbolg=155, orc=135).get(key, 153)
            y = 52 if key == 'firbolg' else 159
            horn(SKIN, [(s*64, 80, 0, 36, 20), (s*106, 90, 2, 32, 16), (s*size, y, -28, .5)])
            horn(ROSE, [(s*84, 81, 19, 20, 7), (s*109, 94, 16, 17, 5), (s*(size-16), y-5, -19, .5)], .8)
            ball(GOLD, (s*107, 58, 4), (7, 11, 7))
            if key in ('goblin', 'boggart', 'hobgoblin', 'orc'):
                horn(IVORY, [(s*24, 16, 97, 8), (s*31, 31, 110, 6), (s*36, 49, 112, .5)])
                ball(SKIN, (0, 56, 103), (19, 21, 22), shade=.91)
        elif key in ('satyr', 'bariaur', 'hexblood', 'lorwyn-elf'):
            horn('89603a', [(s*49, 138, 23, 32), (s*97, 195, 21, 29), (s*136, 166, -53, 24),
                            (s*144, 104, -47, 19), (s*151, 92, 3, 13), (s*144, 124, 31, .5)])
            if key in ('hexblood', 'lorwyn-elf'):
                horn('5f4329', [(s*85, 177, 14, 14), (s*113, 251, -15, 10), (s*153, 284, -5, .5)])
        elif key in ('triton', 'sea-elf', 'water-genasi', 'locathah', 'simic-hybrid'):
            for j in range(5):
                horn('48aba7', [(s*69, 82, 0, 20), (s*111, 58+j*14, -17, 13), (s*(135+j*5), 33+j*31, -45, .5)])
        elif key in ('shifter', 'duskling'):
            horn(HAIR, [(s*65, 142, 1, 36), (s*94, 189, -14, 24), (s*110, 226, -6, .5)])
        elif key in ('dhampir', 'yuan-ti'):
            horn(IVORY, [(s*14, 30, 104, 4), (s*17, 16, 107, .5)])
            if key == 'yuan-ti':
                for i in range(4):
                    ball('d6ac47', (s*(55+i*4), 108-i*9, 69-i*4), (6, 8, 4), n=6)
        elif key in ('fairy', 'faerie', 'aasimar', 'astral-elf', 'kalashtar', 'eladrin', 'kender', 'kithkin'):
            color = '8edbf0' if key in ('faerie', 'astral-elf') else GOLD
            horn(color, [(0, 123, 92, 5), (s*48, 141, 77, 5), (s*84, 150, 21, 4), (s*84, 128, -28, 2)])
            ball(EYE, (0, 122, 96), (8, 14, 6), n=8)
            for i in range(3):
                horn(color, [(s*69, 144, 46, 9), (s*(91+i*12), 204-i*18, 19, .5)])
        elif key in ('fire-genasi', 'air-genasi', 'earth-genasi', 'flamekin', 'rimekin', 'gem-dragonborn', 'metallic-dragonborn', 'chromatic-dragonborn'):
            color = {'fire-genasi':'fa6930', 'air-genasi':'bff2ff', 'earth-genasi':'996846', 'flamekin':'ff9922',
                     'metallic-dragonborn':GOLD, 'chromatic-dragonborn':'c93928', 'gem-dragonborn':'b274dd'}.get(key, '96d3f0')
            for i in range(4):
                horn(color, [(s*(66-i*16), 143, 49, 12), (s*(81-i*16), 181+i*6, 40, 15),
                             (s*(76-i*17), 214+i*14, -12, .5)], n=5)
        elif key in ('changeling', 'lorwyn-changeling', 'vedalken', 'reborn', 'goliath', 'shadar-kai', 'deep-gnome', 'duergar'):
            color = '482934' if key in ('goliath', 'reborn', 'duergar') else '91d2e8'
            for i in range(3):
                x = 33+i*9
                ball(color, (s*x, 72-i*5, 85-i*6), (3, 8, 3), -s*.44, n=8)
            ball(GOLD, (s*83, 59, 6), (6, 19, 7))
    return parts


def wings(key):
    wings = Piece('Back')
    for s in (-1, 1):
        if key in ('fairy', 'faerie'):
            for i in range(2):
                oval(wings, '6393ae' if i else '6bbaa8', (s*352, 1167+i*325, -215), (122, 384-i*35, 29), s*(.97-i*1.83))
                oval(wings, 'ffd592', (s*511, 1072+i*534, -192), (67, 87, 13))
        else:
            for i in range(10):
                x = s*(152+i*24)
                sweep(wings, HAIR if key != 'aarakocra' else '995436',
                           [(s*88, 1423, -96, 42), (x, 1575-i*21, -235, 62), (x*1.22, 1268-i*22, -313, 44),
                            (x*1.24, 1033-i*38, -395, .5)], .86+i*.015)
    return wings


beasts = 'minotaur aarakocra kenku owlin leonin tabaxi lupin harengon bugbear hadozee kobold lizardfolk tortle locathah grung giff loxodon autognome warforged thri-kreen plasmoid'.split()
extra = 'goblin hobgoblin verdan boggart firbolg orc githyanki githzerai satyr bariaur hexblood lorwyn-elf triton sea-elf water-genasi simic-hybrid shifter duskling dhampir yuan-ti fairy faerie aasimar astral-elf kalashtar eladrin kender kithkin fire-genasi air-genasi earth-genasi flamekin rimekin gem-dragonborn metallic-dragonborn chromatic-dragonborn changeling lorwyn-changeling vedalken reborn goliath shadar-kai deep-gnome duergar'.split()
for key in beasts + extra + ['centaur']:
    parts = beast(key) if key in beasts else ornament(key) if key in extra else []
    if key in ('centaur', 'bariaur'):
        parts += steed(key == 'bariaur')
    if key in ('aarakocra', 'owlin', 'fairy', 'faerie'):
        parts.append(wings(key))
    if key == 'locathah':
        parts.append(ornament(key)[0])
    if key in ('tabaxi', 'leonin', 'lupin', 'kobold', 'lizardfolk'):
        tail = Piece('Tail')
        sweep(tail, SKIN, [(0, 995, -79, 63), (0, 857, -276, 45), (24, 681, -446, 34),
                         (110, 458, -501, 22), (221, 404, -512, 16), (302, 475, -556, .5)])
        parts.append(tail)
    export(key, parts, key in beasts)

previous = bpy.context.window.scene
try:
    bpy.context.window.scene = SCENE
    bpy.ops.wm.save_as_mainfile(filepath=ROOT+'/tools/blender-figures/hero-species.blend', copy=True, compress=True)
finally:
    bpy.context.window.scene = previous
print(len(SCENE.objects), 'деталей', len(SCENE.collection.children), 'комплектов')
# Удаляем только созданные здесь изолированные данные.
for obj in list(SCENE.objects):
    mesh = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
for col in list(SCENE.collection.children):
    bpy.data.collections.remove(col)
bpy.data.scenes.remove(SCENE)
