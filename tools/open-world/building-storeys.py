# В отдельной сцене Blender MCP. Перед запуском задать каталог WORLD_DIR.
# Нижний этаж, крыши и дверные проёмы остаются из building-kit.glb.
import bpy, math
from math import sin, cos, pi
from mathutils import Vector
out=WORLD_DIR+'/building-storeys'
scene=bpy.data.scenes.new("Штормберг · второй свет")
mat=bpy.data.materials.new("Роспись дерева и меди")
mat.use_nodes=True
tree=mat.node_tree
col=tree.nodes.new('ShaderNodeVertexColor')
col.layer_name='Color'
shader=tree.nodes.get('Principled BSDF')
tree.links.new(col.outputs['Color'],shader.inputs['Base Color'])
shader.inputs['Roughness'].default_value=.85
dark='492b24';oak='835038';edge='b57845';gold='dfa345'

angle=[0]
v=[]; f=[]; colors=[]
def add(pts,faces,c):
    i=len(v)
    lower=min(p[1] for p in pts)
    upper=max(p[1] for p in pts)
    for x,y,z in pts:
        v.append((x*cos(angle[0])+z*sin(angle[0]),x*sin(angle[0])-z*cos(angle[0]),y))
        k=.69+.35*(y-lower)/max(.001,upper-lower)
        colors.append(tuple((a/255)**2.2*k for a in bytes.fromhex(c))+(1,))
    f.extend(tuple(i+j for j in face) for face in faces)
def finish(name):
    m=bpy.data.meshes.new(name)
    m.from_pydata(v,[],f)
    m.materials.append(mat)
    layer=m.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    layer.data.foreach_set('color',[q for c in colors for q in c])
    m.update()
    assert not m.validate() and all(p.area>.000001 for p in m.polygons)
    obj=bpy.data.objects.new('Upper_'+name,m)
    scene.collection.objects.link(obj)
    v.clear();f.clear();colors.clear()
def beam(a,b,w,h,c):
    a=Vector(a);b=Vector(b)
    axis=(b-a).normalized()
    t=Vector((0,1,0)) if abs(axis.y)<.99 else Vector((0,0,1))
    u=t.cross(axis).normalized()*w/2
    v=axis.cross(u).normalized()*h/2
    pts=[p+du*u+dv*v for p in (a,b) for du,dv in ((-1,-1),(1,-1),(1,1),(-1,1))]
    add(pts,[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],c)
def box(x,y,z,w,h,d,c):
    beam((x,y,z-d/2),(x,y,z+d/2),w,h,c)
stone='ab9e8e'
marble='d6c6ab'
plaster='e8bc83'
ink='163b46'
copper='ca7341'
def bar(x1,y1,x2,y2,z,w,d,c):
    # Доска в плоскости стены.
    X=(x1+x2)/2
    Y=(y1+y2)/2
    a=math.atan2(y2-y1,x2-x1)
    l=math.hypot(x2-x1,y2-y1)
    add([(X+i*cos(a)-j*sin(a),Y+i*sin(a)+j*cos(a),z+k)
        for k in (d/2,-d/2) for i,j in ((-l/2,-w/2),(l/2,-w/2),(l/2,w/2),(-l/2,w/2))],
        [(0,1,2,3),(7,6,5,4),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)],c)
def ring(x,y,z,r,w,d,c,n=16):
    for i in range(n):
        a,b=i*2*pi/n,(i+1)*2*pi/n
        bar(x+r*cos(a),y+r*sin(a),x+r*cos(b),y+r*sin(b),z,w,d,c)
def sign(z):
    # На выносных балках висит морской знак из медной полосы.
    for s in (-1,1):
        x=s*.66
        box(x,7.44,z+.55,.145,.18,1.42,dark)
        beam((x,6.94,z+.1),(x,7.45,z+.98),.085,.095,oak)
        box(x,7.18,z+1.08,.055,.61,.065,gold)
    box(0,7.39,z+1.11,1.95,.16,.18,edge)
    Z=z+1.11
    box(0,5.91,Z-.055,1.76,2.1,.145,ink)
    for s in (-1,1):
        bar(0,4.35,s*.877,4.93,Z-.056,.15,.135,edge)
        bar(0,4.44,s*.83,4.97,Z-.07,.122,.115,ink)
        box(s*.851,5.95,Z,.07,2.11,.1,copper)
        box(0,5.92+s*1.04,Z,1.83,.078,.115,gold)
    box(0,4.74,Z-.09,1.16,.33,.13,ink)
    box(0,4.54,Z-.09,.52,.19,.13,ink)
    # Отражения на меди отделяют объёмный якорь от подложки.
    for face,tone,size in [(Z+.065,copper,.176),(Z+.166,gold,.104)]:
        ring(0,6.54,face,.225,size*.63,.119,tone)
        box(0,5.64,face,size,1.44,.115,tone)
        box(0,6.14,face,1.07,size*.85,.118,tone)
        for s in (-1,1):
            bar(0,4.96,s*.42,5.14,face,size,.115,tone)
            bar(s*.42,5.14,s*.68,5.53,face,size,.115,tone)
            bar(s*.4,5.46,s*.72,5.59,face,size*.7,.115,tone)
            box(s*.69,5.42,face,.098,.325,.115,tone)
def arch(x,z,r):
    # Импосты проёма заданы на уровне 6,4 м. Арка собрана из клиньев.
    h=6.4
    for i in range(12):
        a=i*pi/12
        b=(i+1)*pi/12
        left=x+r*cos(b)
        right=x+r*cos(a)
        yl=h+r*sin(b)
        yr=h+r*sin(a)
        add([(X,Y,Z) for Z in (z,z-.36) for X,Y in ((left,yl),(right,yr),(right,7.57),(left,7.57))],
            [(0,1,2,3),(7,6,5,4),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)],stone)
        bar(x+r*cos(a),h+r*sin(a),x+r*cos(b),h+r*sin(b),z-.177,.154,.58,marble if i%2 else 'bfae92')
    box(x,h+r,z-.164,.225,.34,.677,gold)
    for s in (-1,1):
        bar(x,5.34,x+s*.51,6.37,z-.18,.057,.125,edge)
        bar(x,6.39,x+s*.46,6.93,z-.18,.055,.127,edge)
    box(x,6.04,z-.18,.088,2.18,.143,dark)
    box(x,h,z-.18,2*r,.105,.15,oak)
def shutter(x,z,r):
    for s in (-1,1):
        X=x+s*(r+.245)
        box(X,6,z+.055,.374,1.93,.12,'974931')
        for d in (-1,1):
            box(X+d*.102,6,z+.121,.16,1.81,.033,'ab5733')
            box(X,6+d*.66,z+.151,.38,.095,.073,dark)
            box(X+s*.105,6+d*.66,z+.195,.052,.054,.03,gold)
        bar(X-.17,5.4,X+.17,6.59,z+.142,.071,.07,oak)
        bar(x,6.43,x+s*.51,6.94,z-.15,.063,.12,edge)
    box(x,6,z-.15,.082,1.9,.13,oak)
    box(x,6.42,z-.16,r*2,.087,.13,oak)
def storey(name,w,d,palace):
    H=8.2 if palace else 8
    for side in range(4):
        angle[0]=side*pi/2
        L,z=(w/2,d/2) if side%2==0 else (d/2,w/2)
        n=round(2*L/3.1)
        if palace and side==0:n=5
        span=2*L/n
        r=.766 if palace else .64
        tone=stone if palace else plaster
        box(0,4.5,z-.18,2*L,1,.36,tone)
        box(0,(H+7.57)/2,z-.18,2*L,H-7.57,.36,tone)
        for i in range(n):
            x=-L+span*(i+.5)
            if not palace:box(x,7.285,z-.18,span,.57,.36,tone)
            for s in (-1,1):
                width=span/2-r
                box(x+s*(r+width/2),6.285 if palace else 6,z-.18,width,2.57 if palace else 2,.36,tone)
                box(x+s*r,5.7 if palace else 6,z-.18,.133,1.4 if palace else 2,.519,marble if palace else dark)
            box(x,4.99,z-.175,r*2+.42,.165,.71,marble if palace else oak)
            if palace:arch(x,z,r)
            else:
                shutter(x,z,r)
                box(x,7.04,z-.18,r*2+.36,.15,.53,oak)
                for s in (-1,1):
                    bar(x+s*(span*.5-.07),6.66,x+s*.61,7.61,z+.066,.142,.16,dark)
            if palace:
                for s in (-1,1):
                    box(x+s*.69,4.797,z-.17,.13,.228,.504,marble)
                box(x,4.489,z-.405,1.48,.408,.107,ink)
                bar(x-.21,4.49,x,4.687,z-.474,.059,.055,gold)
                bar(x+.21,4.49,x,4.687,z-.474,.059,.055,gold)
                bar(x-.21,4.49,x,4.294,z-.474,.059,.055,gold)
                bar(x+.21,4.49,x,4.294,z-.474,.059,.055,gold)
        for i in range(n+1):
            x=-L+i*span
            box(x,(H+4)/2,z-.166,.26 if palace else .182,H-4,.643,marble if palace else dark)
            if palace:
                for h in (4.39,7.53):
                    box(x,h,z-.15,.45,.228,.784,stone)
                    box(x,h+.114,z-.15,.494,.069,.805,gold)
                box(x,6.04,z-.181,.14,2.86,.736,'cabc9e')
            else:
                for h in (4.44,7.53):box(x,h,z-.173,.249,.252,.702,edge)
        for h in (4.12,H-.21):
            box(0,h,z-.18,2*L+.29,.238,.634,marble if palace else dark)
            box(0,h+.124,z-.181,2*L+.31,.056,.714,gold if palace else edge)
        if side==0 and not palace:sign(z)
        finish(name+str(side))
    angle[0]=0
    box(0,1.91,0,w,5.14,d,stone if palace else plaster)
    finish(name+'Plinth')
storey('Anchor',12,10,False)
storey('Crown',16,12,True)
old=bpy.context.window.scene
try:
    bpy.context.window.scene=scene
    bpy.ops.export_scene.gltf(filepath=out+'.glb',use_active_scene=True,export_vertex_color='ACTIVE',export_materials='EXPORT',export_cameras=False,export_lights=False)
    for o in scene.objects:
        if 'Crown' in o.name:o.location.x=17
        if 'Plinth' in o.name:o.hide_render=True
    bpy.ops.wm.save_as_mainfile(filepath=out+'.blend',copy=True,compress=True)
finally:
    bpy.context.window.scene=old
print([(obj.name,len(obj.data.polygons)) for obj in scene.objects])
