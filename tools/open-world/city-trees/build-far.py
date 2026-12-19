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


def tree(species, name, scene, material):
    rand = random.Random(901 + len(species))
    verts, faces, colors = [], [], []
    crowns = set()
    bark = list(map(pigment, ['633d30', '915b3c', 'ac7046', 'c38955']))
    leaves = list(map(pigment, {
        'oak': ['2d6956', '387742', '66983b', 'a9c668'],
        'crown': ['286959', '338345', '6eaf48', 'a4d458'],
        'pine': ['245d5a', '246b56', '438761', '72ae60'],
    }[species]))
    phase = rand.uniform(0, tau)
    axis = radial(phase)

    def point(p, color):
        verts.append(p)
        colors.append((*color, 1))
        return len(verts)-1

    def connect(a, b):
        for i in range(len(a)):
            faces.extend([(a[i-1], a[i], b[i]), (b[i], b[i-1], a[i-1])])

    def cap(ring, low, high, shade, light):
        bottom = point(low, shade)
        peak = point(high, light)
        for i in range(len(ring)):
            faces.extend([(bottom, ring[i], ring[i-1]), (peak, ring[i-1], ring[i])])

    oak, pine = species == 'oak', species == 'pine'
    radius = .49 if oak else .36
    rings = []
    for z, r in [(0, 1.10), (3.4, .74), (8.95 if pine else 6.8, .36)]:
        center = up*z + axis*z*(.076 if pine else .042)
        ring = [point(center + radial(i*tau/4+.2)*radius*r, bark[(i+1)%4]) for i in range(4)]
        if rings:
            connect(rings[-1], ring)
        rings.append(ring)
    faces.extend([tuple(reversed(rings[0])), tuple(rings[-1])])

    if pine:
        # Пары светлых верхних и тёмных нижних граней на каждой лапе.
        first = len(faces)
        for i in range(10):
            a = i*2.39 + phase
            z = 2.71 + i*.615
            reach = (10.4-z)*.435 + .26
            base = up*z + axis*z*.076
            ring = []
            for j in range(6):
                b = j*tau/6
                p = base + radial(a)*reach*(.43+.62*cos(b))
                p += radial(a+tau/4)*reach*.54*sin(b)
                p += up*rand.uniform(-.26,.17)
                ring.append(point(p, leaves[1].lerp(leaves[2],rand.uniform(.16,.88))))
            cap(ring,base+radial(a)*reach*.43-up*.46,
                base+radial(a)*reach*.2+up*(.86+.25*reach),leaves[0],leaves[3])
        center = up*8.46 + axis*.67
        ring = [point(center+radial(i*tau/8)*rand.uniform(.84,1.21),leaves[1+i%2]) for i in range(8)]
        cap(ring,center-up*.59,center+up*1.94,leaves[0],leaves[3])
    else:
        for i in range(2):
            a = phase + 2.39*i
            center = up*(3.28+.5*i) + axis*.12
            ring = [point(center+radial(j*tau/3)*.29,bark[j+1]) for j in range(3)]
            cap(ring,center-up*.24,center+radial(a)*(2.2 if oak else 1.57)+up*2.41,bark[0],bark[2])
        first = len(faces)
        # Пять разновысоких наружных пучков и верхняя крона.
        for i in range(6):
            a = phase + i*2.39
            top = i == 5
            z = (8.93 if oak else 9.02) if top else (5.4 if oak else 5.85) + .62*i
            distance = (2.12 if oak else 1.18)*(1-.068*i)
            center = up*z + (axis*.44 if top else radial(a)*distance)
            if i == 0:
                center.z += .29
            width = (2.25 if oak else 1.58)*rand.uniform(.94,1.06)
            h = 1.75 if oak else 2.14
            lower, upper = [], []
            for j in range(5):
                b = j*tau/5 + a
                lower.append(point(center + radial(b)*width*rand.uniform(.88,1.1) - up*rand.uniform(.12,.67),
                                   leaves[1].lerp(leaves[2],rand.uniform(.05,.46))))
                upper.append(point(center + radial(b+.43)*width*rand.uniform(.56,.89) + up*h*rand.uniform(.35,.76),
                                   leaves[2].lerp(leaves[3],rand.uniform(.14,.66))))
            connect(lower, upper)
            bottom = point(center-up*h*.73,leaves[0])
            peak = point(center+up*h,leaves[3])
            for j in range(5):
                faces.extend([(bottom,lower[j],lower[j-1]),(peak,upper[j-1],upper[j])])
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
        assert len(mesh.loop_triangles) <= 160, len(mesh.loop_triangles)
        attribute = mesh.color_attributes.new(name='Pigment', type='BYTE_COLOR', domain='POINT')
        attribute.data.foreach_set('color', [v for color in colors for v in color])
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        print(name, len(mesh.loop_triangles), tuple(round(n,2) for n in obj.dimensions))
        return obj


    return finish(name, scene, material)


def build():
    previous = bpy.context.window.scene
    scene = bpy.data.scenes.new('Штормберг · дальние деревья')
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
        for species in ('oak','crown','pine'):
            name = species + '-far'
            obj = tree(species, name, scene, material)
            bpy.context.view_layer.objects.active = obj
            obj.select_set(True)
            bpy.context.view_layer.update()
            bpy.ops.export_scene.gltf(filepath=out+'/'+name+'.glb', export_format='GLB',
                use_selection=True, use_active_scene=True, export_animations=False,
                export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
                export_yup=True, export_extras=False)
            obj.select_set(False)
    finally:
        bpy.context.window.scene = previous
        for obj in list(scene.objects):
            mesh = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        bpy.data.materials.remove(material)


build()
