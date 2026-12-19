"""Северные луга Штормберга. Запускать через Blender MCP, каталог — MEADOW_DIR.
Основание в нуле, один двусторонний материал с цветом вершин на каждую модель.
"""
import bpy
from math import sin, cos, pi, tau
from mathutils import Vector
from random import Random

rng=Random(93171)
V,F,C=[],[],[]
up=Vector((0,0,1))


def radial(a):
    return Vector((cos(a),sin(a),0))


def face(points,colors):
    F.append(tuple(range(len(V),len(V)+len(points))))
    V.extend(points)
    for code in colors:
        C.extend([((int(code[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4)]+[1])


def blade(root,direction,height,width,reach,tip,base='335127',mid='7f9b37'):
    across=up.cross(direction)*width
    elbow=root+direction*(reach*.31)+up*(height*.65)
    end=root+direction*reach+up*height
    face([root-across,root+across,elbow+across*.69,elbow-across*.69],[base,base,mid,mid])
    face([elbow-across*.69,elbow+across*.69,end],[mid,mid,tip])


def grass():
    # Неровная дернина из нескольких розеток. Полосы с разным наклоном
    # читаются и в профиль, и под ногами при поднятой камере.
    fill=Random(8823)
    for i in range(44):
        seed=rng if i<32 else fill
        a=i*2.39996
        p=radial(a+.24)*seed.uniform(.032,.435)
        h=seed.uniform(.69,1.02)-p.length*.12
        if i%4==0:
            h*=.66
        blade(p,radial(a+seed.uniform(-1.3,1.3)),h,seed.uniform(.018,.035),
              seed.uniform(.105,.32),seed.choice(['bbc85e','93b447','cabc6e']))


def fern():
    # Каждая вайя изгибается дугой, мелкие листочки сужаются к её вершине.
    for i in range(10):
        a=i*2.39996
        v=radial(a)
        w=up.cross(v)
        r=.52+.19*rng.random()
        h=.31+.23*rng.random()
        if i%3==0:
            h+=.16
            r*=.64
        def curve(t):
            return v*r*(.1*t+.9*t*t)+up*h*(1.9*t-1.11*t*t)
        for j in range(7):
            t=j/7
            p=curve(t)
            q=curve(t+1/7)
            k=.016+.019*sin(t*pi)
            face([p-w*k,p+w*k,q+w*k,q-w*k],['475f29','486c2b','779037','90a441'])
            if j<1:
                continue
            for sign in (-1,1):
                reach=(.047+.094*sin(t*pi))*(1.12-.33*t)
                tip=q+sign*w*reach+v*.039+up*(.04-t*.076)
                face([p,q+sign*w*.024,tip],['405e2a','64883b','b3bb59' if i%2 else '97b84f'])
        face([curve(.95)-w*.025,curve(.95)+w*.025,curve(1)+v*.10-up*.054],['6b8f3f','70973a','b7c866'])


def stem(root,end):
    for a in (0,pi/2):
        w=radial(a)*.0085
        face([root-w,root+w,end+w*.68,end-w*.68],['3d5924','3d5924','8eab4d','7f9e3f'])


def flowers():
    # Белые нивяники с охристыми сердцевинами.
    for i in range(5):
        a=i*2.39996
        root=radial(a)*rng.uniform(.035,.18)
        end=root+radial(a)*.126+up*rng.uniform(.6,.91)
        stem(root,end)
        for j in range(4):
            blade(root.lerp(end,.065+j*.073),radial(a+j*2.48),.13,.027,.138,'a1b548')
        radius=.082+.02*rng.random()
        for j in range(9):
            b=a+j*tau/9
            direction=radial(b)
            width=up.cross(direction)*.023
            outer=end+radius*direction+up*(.018+.042*sin(b+a))
            face([end,outer-width,outer+width],['f1c764','fff4d6','fffbe7'])
            center=end+direction*.037
            face([center,end+radial(b+tau/9)*.037,end+up*.041],['d8852a','eaaf33','ffda48'])


def heather():
    # Колосовидные соцветия. Цветки собраны мутовками вокруг стебля.
    for i in range(3):
        a=2.39996*i
        root=radial(a)*.11
        end=root+radial(a)*.097+up*(.84+.13*sin(a))
        stem(root,end)
        for j in range(7):
            blade(root.lerp(end,.025+j*.043),radial(a+j*2.39996),.19,.031,.18,'98b257')
        for j in range(9):
            hue=('ad83c9','bba8e9','d1bbee')[j//3]
            for k in range(3):
                b=j*.88+k*tau/3
                p=root.lerp(end,.54+j*.05)
                scale=1-j*.059
                q=p+radial(b)*(.084*scale)+up*.044
                w=radial(b+pi/2)*(.034*scale)
                face([p,q-w,q+up*.031,q+w],['5d449b','9272c7',hue,'7f5aaf'])


def build():
    assert bpy.context.mode=='OBJECT'
    initial=bpy.context.window.scene
    scene=bpy.data.scenes.new('Штормберг · северный луг')
    mat=bpy.data.materials.new('MeadowBlades')
    try:
        bpy.context.window.scene=scene
        mat.use_nodes=True
        bs=mat.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Roughness'].default_value=.97
        attr=mat.node_tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name='Pigment'
        mat.node_tree.links.new(attr.outputs['Color'],bs.inputs['Base Color'])
        for key in ('grass','fern','flower','blossom'):
            if key=='grass': grass()
            elif key=='fern': fern()
            elif key=='flower': flowers()
            else: heather()
            mesh=bpy.data.meshes.new('Meadow-'+key)
            obj=bpy.data.objects.new('Meadow-'+key,mesh)
            scene.collection.objects.link(obj)
            mesh.from_pydata(V,[],F)
            mesh.update()
            assert not mesh.validate(), key
            color=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='POINT')
            color.data.foreach_set('color',C)
            mesh.materials.append(mat)
            bpy.context.view_layer.objects.active=obj
            obj.select_set(True)
            bpy.context.view_layer.update()
            print(key,len(mesh.loop_triangles),tuple(round(v,3) for v in obj.dimensions))
            bpy.ops.export_scene.gltf(filepath=MEADOW_DIR+'/'+key+'.glb', export_format='GLB',
                use_selection=True,use_active_scene=True,export_animations=False,
                export_cameras=False,export_lights=False,export_vertex_color='ACTIVE',
                export_yup=True,export_extras=False)
            obj.select_set(False)
            V.clear()
            F.clear()
            C.clear()
    finally:
        bpy.context.window.scene=initial
        for obj in list(scene.objects):
            mesh=obj.data
            bpy.data.objects.remove(obj,do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        bpy.data.materials.remove(mat)


build()
