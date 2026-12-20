"""Штормберг. Тюремная решётка. Запускать через Blender MCP, передав
CITY_DIR — абсолютный путь к каталогу city-props. Наружная сторона по -Y Blender.
"""
import bpy
from math import cos,sin,pi,tau
from mathutils import Vector,Matrix
from random import Random
assert bpy.context.mode=='OBJECT'
previous=bpy.context.window.scene
scene=bpy.data.scenes.new('Штормберг · решётка')
bpy.context.window.scene=scene
rng=Random(81)
verts,faces,colors,metals=[],[],[],[]
black='242b32'
steel='47545c'
worn='6b7273'
brass='a27240'
gold='daab67'
def face(ids,color,value=1):
    faces.append(tuple(ids))
    colors.append(tuple((((int(color[i:i+2],16)/255+.055)/1.055)**2.4)*value for i in [0,2,4])+(1,))
    metals.append(int(color in (brass,gold)))
def sections(rows,color):
    n=len(rows[0]);i=len(verts)
    verts.extend([tuple(v) for row in rows for v in row])
    face(range(i+n-1,i-1,-1),color,.74)
    for k in range(len(rows)-1):
        for j in range(n):
            a=i+j;b=i+(j+1)%n
            strength=(1.34 if k==len(rows)-2 else .91)*rng.uniform(.83,1.12)
            face([a,b,b+n,a+n],color,strength)
        i+=n
    face(range(i,i+n),color,1.12)
def bar(x,y,z,w,d,h,col=steel,angle=0):
    a,b,c=w/2,d/2,h/2
    t=min(.009,a*.33,b*.33,c*.33)
    rows=[]
    for level,cut in [(-c,t*.57),(-c+t,0),(c-t,0),(c,t*.57)]:
        u,v=a-cut,b-cut
        corners=[(-u+t,-v),(u-t,-v),(u,-v+t),(u,v-t),(u-t,v),(-u+t,v),(-u,v-t),(-u,-v+t)]
        rows.append([Matrix.Rotation(angle,3,'Y')@Vector((i,j,level))+Vector((x,y,z)) for i,j in corners])
    sections(rows,col)
def turned(x,y,z,profile,color,n=8,front=False):
    rot=Matrix.Rotation(pi/2 if front else 0,3,'X')
    sections([[Vector((x,y,z))+rot@Vector((cos(tau*(i+.5)/n)*r,sin(tau*(i+.5)/n)*r,h)) for i in range(n)] for h,r in profile],color)
def pin(x,y,z,r=.013):
    turned(x,y,z,[(0,r),(.004,r),(.008,r*.74),(.01,r*.46)],gold,8,True)
def rod(x,lo,hi):
    turned(x,0,lo,[(0,.026),(.035,.024),(hi-lo-.035,.024),(hi-lo,.026)],steel,8)
    for z in [lo+.09,hi-.09]:
        turned(x,0,z,[(-.037,.028),(-.029,.037),(.029,.037),(.037,.028)],black)
        turned(x,0,z,[(-.008,.038),(.008,.038)],brass)
def jamb(x):
    bar(x,0,1.66,.111,.117,3.32,black)
    bar(x,-.06,1.66,.047,.009,3.162,steel)
    for z in [.135,.452,2.52,3.168]:
        bar(x,0,z,.144,.129,.124,steel)
        bar(x,-.065,z,.123,.009,.066,brass)
        pin(x,-.068,z,.02)
for x in [-2.253,-.22,1.245,2.253]:jamb(x)
for z in [.058,3.261,2.51]:
    bar(0,0,z,4.646,.102,.116,black)
    bar(0,-.052,z,4.622,.01,.042,steel)
for x in [-1.903,-1.477,-1.125,-.775,-.425,1.577,1.916]:
    rod(x,.096,2.474)
    for z in [.06,2.51]:pin(x,-.057,z)
for a,b in [(-2.193,-.275),(1.3,2.198)]:
    bar((a+b)/2,0,.455,b-a,.096,.073,steel)
    for x in [-1.903,-1.477,-1.125,-.775,-.425,1.577,1.916]:
        if a<x<b:pin(x,-.048,.455)
for a,b,count in [(-2.195,-.275,6),(-.17,1.191,4),(1.3,2.198,3)]:
    pitch=(b-a)/count
    for i in range(count):
        x=a+(i+.5)*pitch
        rod(x,2.559,3.206)
        pin(x,-.059,3.26)
        bar(x,-.034,2.882,.092,.028,.092,brass,pi/4)
        pin(x,-.048,2.882,.018)
# Накладные петли и кованая окантовка двери.
for x in [-.102,1.127]:
    bar(x,0,1.286,.098,.091,2.31,steel)
    bar(x,-.046,1.286,.042,.013,2.26,black)
for z in [.177,.46,2.366]:
    bar(.513,0,z,1.285,.095,.106,steel)
    bar(.513,-.049,z,1.11,.012,.024,brass)
for x in [.139,.389,.639,.889]:
    rod(x,.217,2.319)
    for z in [.18,.46,2.368]:pin(x,-.056,z)
for z in [.344,2.189]:
    turned(1.191,0,z,[(-.154,.039),(-.124,.061),(.124,.061),(.154,.039)],black)
    for s in [-1,1]:
        turned(1.191,0,z+s*.098,[(-.016,.063),(.016,.063)],brass)
    bar(.956,-.038,z,.464,.033,.081,brass)
    bar(.752,-.043,z,.108,.031,.108,brass,pi/4)
    for x in [.753,.925,1.101]:pin(x,-.058,z,.018)
# Компактный короб накладного замка с тёмной скважиной ниже уровня лица.
bar(-.017,0,1.022,.312,.107,.342,black)
bar(-.017,-.057,1.022,.273,.018,.302,brass)
bar(-.017,-.068,1.022,.168,.008,.204,steel)
bar(-.205,-.042,1.022,.13,.049,.092,brass)
for x in [-.123,.089]:
    for z in [.905,1.139]:pin(x,-.066,z,.015)
turned(-.017,-.072,1.056,[(0,.035),(.004,.035)],'101014',12,True)
bar(-.017,-.073,1.011,.036,.006,.071,'101014')
mesh=bpy.data.meshes.new('cell-screen')
mesh.from_pydata(verts,[],faces)
for name,metal,rough in [('Blackened iron',.53,.466),('Aged brass',.58,.385)]:
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    m.use_backface_culling=True
    node=m.node_tree.nodes.get('Principled BSDF')
    node.inputs['Metallic'].default_value=metal
    node.inputs['Roughness'].default_value=rough
    tint=m.node_tree.nodes.new('ShaderNodeVertexColor')
    tint.layer_name='Pigment'
    m.node_tree.links.new(tint.outputs['Color'],node.inputs['Base Color'])
    mesh.materials.append(m)
color=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='CORNER')
for f,m,c in zip(mesh.polygons,metals,colors):
    f.material_index=m
    for i in f.loop_indices:color.data[i].color=c
mesh.update()
assert not mesh.validate()
obj=bpy.data.objects.new('cell-screen',mesh)
scene.collection.objects.link(obj)
obj.select_set(True)
bpy.context.view_layer.objects.active=obj
bpy.context.view_layer.update()
print(tuple(obj.dimensions),len(faces))
bpy.ops.export_scene.gltf(filepath=CITY_DIR+'/cell-screen.glb',export_format='GLB',use_selection=True,use_active_scene=True,
    export_animations=False,export_cameras=False,export_lights=False,export_vertex_color='ACTIVE',export_yup=True,export_extras=False)
bpy.context.window.scene=previous
