"""Выполнять через Blender MCP, передав TREE_DIR с каталогом этого файла.
Авторская геометрия Штормберга. Никаких внешних моделей и текстур.
"""
import bpy
import random
from math import cos, sin, tau
from mathutils import Vector


out = TREE_DIR
assert bpy.context.mode == 'OBJECT'
up = Vector((0, 0, 1))


def radial(a):
    return Vector((cos(a), sin(a), 0))


def pigment(code):
    return Vector([((int(code[k:k+2], 16)/255+.055)/1.055)**2.4 for k in (0, 2, 4)])


def tree(species, variant, name, scene, material):
    rand = random.Random(901 + variant * 391 + len(species))
    verts, faces, colors = [], [], []
    crowns = set()
    fleck = random.Random(5701 + variant)
    bark = list(map(pigment, ['633d30', '915b3c', 'ac7046', 'c38955']))
    leaves = list(map(pigment, {
        'oak': ['2d6956', '387742', '66983b', 'a9c668'],
        'crown': ['286959', '338345', '6eaf48', 'a4d458'],
        'pine': ['245d5a', '246b56', '438761', '72ae60'],
    }[species]))
    phase = rand.uniform(0, tau)
    axis = radial(phase)
    turn = 1 if variant else -1

    def point(p, color):
        verts.append(p)
        colors.append((*color, 1))
        return len(verts)-1

    def connect(a, b):
        for i in range(len(a)):
            faces.extend([(a[i-1], a[i], b[i]), (b[i], b[i-1], a[i-1])])

    def wood(path, sides=5):
        # Продольные борозды ствола следуют изгибу ветвей.
        axis = (path[-1][0]-path[0][0]).normalized()
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        shade = [rand.uniform(.68, 1.2) for _ in range(sides)]
        previous = None
        for j, (center, width) in enumerate(path):
            ring = []
            for i in range(sides):
                angle = tau*i/sides + .16*sin(.7*j+i*.45)
                off = (u*cos(angle)+v*sin(angle))*width*(.85 if i % 2 else 1.12)
                if sides > 6:
                    off.z = 0
                tone = bark[1 + (i % 3)] * shade[i]
                tone = bark[0].lerp(tone, .4 if j == 0 else .9)
                ring.append(point(center + off, tone))
            if previous:
                connect(previous, ring)
            else:
                faces.append(tuple(reversed(ring)))
            previous = ring
        faces.append(tuple(ring))

    def tuft(center, azimuth, width, depth, height, count, glow, slope=0):
        # Изломанный край, прохладная изнанка, световые пятна наверху.
        first = len(faces)
        forward = radial(azimuth)
        across = up.cross(forward)
        tint = leaves
        base = point(center - up*height*.73, tint[0]*glow)
        previous = None
        for j, (r, z) in enumerate(((.86, -.32), (1, .10), (.6, .69))):
            ring = []
            for i in range(count):
                a = tau*(i + .34*j + rand.uniform(-.15,.15))/count
                radius = r*rand.uniform(.74, 1.23)
                lift = z + rand.uniform(-.23,.23) + slope*cos(a)*radius
                off = forward*(width*radius*cos(a)) + across*(depth*radius*sin(a))
                color = tint[j].lerp(tint[j+1], rand.uniform(.18,.84))*glow*rand.uniform(.83,1.12)
                ring.append(point(center + off + up*height*lift, color))
            if previous:
                connect(previous, ring)
            else:
                for i in range(count):
                    faces.append((base, ring[i], ring[i-1]))
            previous = ring
        tip = point(center + up*height + forward*width*rand.uniform(-.26,.24), tint[3]*glow)
        for i in range(count):
            faces.append((tip, ring[i-1], ring[i]))
        # На освещённой кромке отдельные пучки выбиваются из общей массы.
        for i in range(5):
            idx = first + count + (i*7 + 1) % (4*count)
            a, b, c = faces[idx]
            p = (verts[a]+verts[b]+verts[c])/3
            ray = (p-center).normalized()
            pointy = .17
            edge = p + (ray-up*.29)*width*fleck.uniform(.27,pointy+.16)
            peak = point(edge, tint[2 if i%2 else 1]*glow*fleck.uniform(.9,1.64))
            faces[idx] = (a,b,peak)
            faces.extend([(b,c,peak),(c,a,peak)])
        crowns.update(range(first, len(faces)))

    def trunk(radius, bend):
        shape = [(0,1.78),(.065,1.21),(.18,.93),(.31,.83),(.44,.67),
                 (.59,.52),(.73,.38),(.84,.24),(.93,.09)]
        side = up.cross(axis)
        def core(t):
            return up*10*t + axis*bend*t + side*sin(t*9)*.20*turn
        wood([(core(t),radius*w) for t,w in shape], 9)
        for i in range(5):
            direct = radial(i*tau/5 + phase)
            wood([(core(.08),radius*.63),
                       (direct*radius*1.6+up*.22,radius*.48),
                       (direct*radius*rand.uniform(2.4,3.8)+up*.09,.065)], 4)
        return core

    def deciduous():
        oak = species == 'oak'
        core = trunk(.44 if oak else .32, .62 if oak else .39)
        for i in range(7):
            a = phase + turn*(i*2.39 + rand.uniform(-.19,.19))
            direct = radial(a)
            side = up.cross(direct)
            start = core((.29 if oak else .35) + .059*i)
            span = (2.55 if oak else 1.48) * rand.uniform(.81,1.13) * (1.-.065*i)
            reach = direct*span
            knee = start + reach*.48 + up*rand.uniform(.57,1.13)
            end = start + reach + up*rand.uniform(1.7,2.52)
            elbow = knee.lerp(end,.53) + side*rand.uniform(-.43,.43)
            size = (.25 if oak else .175)*(1.-.068*i)
            wood([(start,size),(knee,size*.79),(elbow,size*.53),(end,.06)])
            fork = elbow + side*span*.58*turn + up*rand.uniform(.28,.92)
            wood([(knee,size*.51), (elbow.lerp(fork,.48),size*.35), (fork,.05)], 3)
            r = (1.72 if oak else 1.22)*rand.uniform(.86,1.11)
            light = rand.uniform(.72,.93)+.041*i
            tuft(end+up*.42,a,r,r*1.08,1.45 if oak else 1.71,6,light,.12)
            tuft(fork+up*.23,a+.67,r*.72,r*.70,r*.65,5,light*.87,-.08)
        tuft(core(.89),phase,1.78 if oak else 1.3,1.51 if oak else 1.34,1.58,6,1.16)
        tuft(core(.80)-axis*1.12,phase,1.37,1.18,1.22,5,1.04)

    def needles(origin, direction, length, radius, glow):
        # Ажурный веер из парных побегов. Наружные кончики опускаются
        # под собственной тяжестью, у основания ветви пробивается свет.
        first = len(faces)
        side = up.cross(direction)
        rim = []
        for i in range(22):
            a = tau*i/22
            x, y = cos(a), sin(a)
            reach = fleck.uniform(.96,1.25) if i%2 == 0 else fleck.uniform(.53,.71)
            edge = (.83+.16*x)*y*reach
            flat = direction*length*(.55 + x*.48*reach + .15*abs(edge)) + side*radius*edge
            lift = radius*(.17 - .32*x - .26*abs(edge) + fleck.uniform(-.19,.21))
            color = leaves[2 if i%2==0 else 1]*glow*fleck.uniform(.73,1.34)
            rim.append(point(origin + flat + up*lift, color))
        bottom = point(origin + direction*length*.48 - up*radius*.32, leaves[0]*glow)
        top = point(origin + direction*length*.26 + up*radius*.79, leaves[3]*glow)
        for i in range(len(rim)):
            faces.extend([(bottom, rim[i], rim[i-1]), (top, rim[i-1], rim[i])])
        crowns.update(range(first, len(faces)))

    def pine():
        core = trunk(.31, turn*.91)
        # Каждая лапа имеет свою развилку и наклон. Просветы между ярусами
        # оставляют видимым красноватый ствол даже у основания кроны.
        for i in range(17):
            t = .25 + .038*i
            a = phase + i*2.398*turn + rand.uniform(-.24,.24)
            direct = radial(a)
            length = (1-t)*3.55*rand.uniform(.81,1.09)
            start = core(t)
            bend = start + direct*length*.53 + up*rand.uniform(-.14,.11)
            tip = start + direct*length*.90 + up*rand.uniform(-.12,.10)
            wood([(start,.135*(1.-t)+.048),(bend,.085),(tip,.036)], 3)
            r = .55 + length*.4
            needles(start+up*.22, direct, length*1.21, r*1.14, rand.uniform(.75,1.09)+.20*t)
        # Верхушка продолжает рисунок лап и изгиб ствола.
        rim = []
        first = len(faces)
        for i in range(28):
            r = fleck.uniform(.75,.99) if i%2 else fleck.uniform(.42,.60)
            rim.append(point(core(.91) + radial(i*tau/28)*r - up*r*fleck.uniform(.35,.91),
                             leaves[1 if i%2 else 2]))
        peak = point(core(1.04), leaves[3]*1.18)
        bottom = point(core(.81), leaves[0])
        for i in range(len(rim)):
            faces.extend([(bottom, rim[i], rim[i-1]), (peak, rim[i-1], rim[i])])
        crowns.update(range(first, len(faces)))

    def finish(name, scene, material):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        for index in crowns:
            mesh.polygons[index].use_smooth = True
        mesh.update()
        # Сохраняем видимые грани, смягчая переход к изнанке.
        normals = []
        for face in mesh.polygons:
            for index in face.vertices:
                normal = face.normal
                if face.index in crowns:
                    normal = normal.lerp(mesh.vertices[index].normal, .56)
                    normal.z += .14
                normals.append(normal.normalized())
        mesh.normals_split_custom_set(normals)
        assert not mesh.validate(), name
        assert len(mesh.loop_triangles) <= 1300, len(mesh.loop_triangles)
        attribute = mesh.color_attributes.new(name='Pigment', type='BYTE_COLOR', domain='POINT')
        attribute.data.foreach_set('color', [v for color in colors for v in color])
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        print(name, len(mesh.loop_triangles), tuple(round(n,2) for n in obj.dimensions))
        return obj


    if species == 'pine':
        pine()
    else:
        deciduous()
    return finish(name, scene, material)


def build():
    previous = bpy.context.window.scene
    scene = bpy.data.scenes.new('Штормберг · деревья')
    material = bpy.data.materials.new('Stormberg · Pigment')
    material.use_nodes = True
    material.use_backface_culling = True
    nodes = material.node_tree.nodes
    surface = nodes.get('Principled BSDF')
    surface.inputs['Roughness'].default_value = .95
    vertex = nodes.new('ShaderNodeVertexColor')
    vertex.layer_name = 'Pigment'
    vertex.location = (-540,200)
    material.node_tree.links.new(vertex.outputs['Color'],surface.inputs['Base Color'])
    try:
        bpy.context.window.scene = scene
        for i, species in enumerate(('oak','crown','pine')):
            for j, suffix in enumerate('ab'):
                name = species + '-' + suffix
                obj = tree(species, j, name, scene, material)
                bpy.context.view_layer.objects.active = obj
                obj.select_set(True)
                bpy.context.view_layer.update()
                bpy.ops.export_scene.gltf(filepath=out+'/'+name+'.glb', export_format='GLB',
                    use_selection=True, use_active_scene=True, export_animations=False,
                    export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
                    export_yup=True, export_extras=False)
                obj.select_set(False)
                obj.location = ((i-1)*11, j*11, 0)
    finally:
        bpy.context.window.scene = previous
        for obj in list(scene.objects):
            mesh = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        bpy.data.materials.remove(material)


build()
