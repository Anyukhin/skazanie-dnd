"""Собрать предметы Штормберга в отдельной сцене Blender 5.x через MCP.
Запускать один раз из новой сессии, передавая каталог экспорта в CITY_DIR.
Все сетки, узоры дерева и цвета созданы для проекта, импортов моделей нет.
"""
import bpy, math, random
from math import sin, cos, pi, tau
from mathutils import Vector, Matrix
out = CITY_DIR
old_scene = bpy.context.window.scene
assert bpy.context.mode == 'OBJECT'
scene = bpy.data.scenes.new('Штормберг · ремесло')
bpy.context.window.scene = scene
rng = random.Random(127)
V,F,C,M,UV = [],[],[],[],[]
materials = []
objects = {}
def linear(s):
    return tuple(((int(s[k:k+2],16)/255+.055)/1.055)**2.4 for k in (0,2,4))
def surface(name, metallic, roughness, emission=False):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    m.use_backface_culling=True
    tree=m.node_tree
    bs=tree.nodes.get('Principled BSDF')
    bs.inputs['Metallic'].default_value=metallic
    bs.inputs['Roughness'].default_value=roughness
    if emission:
        bs.inputs['Emission Color'].default_value=(1,.398,.086,1)
        bs.inputs['Emission Strength'].default_value=1.15
    vc=tree.nodes.new('ShaderNodeVertexColor')
    vc.layer_name='Pigment'
    vc.location=(-550,80)
    if name=='Oak':
        texrng=random.Random(16)
        pixels=[]
        for j in range(128):
            y=j/128*tau
            for i in range(256):
                x=i/256*tau
                knots=sin(3*x+sin(2*y))**12 * cos(2*y+x)**8
                wave=y*15 + .85*sin(2*x+3*y) + .38*sin(x+11*y)+knots*4.6
                shade=.94+.025*sin(wave*2)+.026*cos(5*y+sin(x))-.15*(.5+.5*cos(wave))**9-.085*knots+texrng.uniform(-.01,.01)
                pixels.extend((shade,shade,shade,1))
        image=bpy.data.images.new('Harbour oak',256,128,alpha=False)
        image.pixels.foreach_set(pixels)
        image.pack()
        tex=tree.nodes.new('ShaderNodeTexImage');tex.image=image;tex.location=(-600,420)
        mix=tree.nodes.new('ShaderNodeMixRGB');mix.blend_type='MULTIPLY';mix.inputs[0].default_value=1
        mix.location=(-270,120)
        tree.links.new(tex.outputs['Color'],mix.inputs[1]);tree.links.new(vc.outputs['Color'],mix.inputs[2])
        tree.links.new(mix.outputs[0],bs.inputs['Base Color'])
    else: tree.links.new(vc.outputs['Color'],bs.inputs['Base Color'])
    materials.append(m)
for args in [('Oak',0,.66),('Patina',.54,.38),('Enamel',.07,.24),('Linen',0,.85),('Lamplight',.05,.36,True)]:
    surface(*args)
oak='925437'; dark='593428'; light='bd8051'; edge='cc955d';iron='34424a'; gold='d59c48'; brass='aa6e33';teal='22666a';ink='163b45';ivory='f1d7a4'
def addface(ids,color,mat=0,shade=1):
    ids=tuple(ids)
    F.append(ids);M.append(mat)
    C.append(tuple(min(1,v*shade) for v in linear(color))+(1,))
    corners=[Vector(V[i]) for i in ids]
    normal=(corners[1]-corners[0]).cross(corners[-1]-corners[0])
    absnorm=[abs(j) for j in normal];axis=absnorm.index(max(absnorm))
    axes=[k for k in range(3) if k!=axis]
    if max(c[axes[0]] for c in corners)-min(c[axes[0]] for c in corners)<max(c[axes[1]] for c in corners)-min(c[axes[1]] for c in corners): axes.reverse()
    u,v=rng.random(),rng.random()
    UV.append([(c[axes[0]]*.51+u,c[axes[1]]*2.7+v) for c in corners])
def rings(rows,color,mat=0,cap=True):
    n=len(rows[0]);i=len(V)
    V.extend([tuple(p) for row in rows for p in row])
    if cap:addface(range(i+n-1,i-1,-1),color,mat,.84)
    for k in range(len(rows)-1):
        for j in range(n):
            a=i+j;b=i+(j+1)%n
            shade=1 if mat else (.84+ .15*rng.random() if k<len(rows)-2 else 1.06)
            addface((a,b,b+n,a+n),color,mat,shade)
        i+=n
    if cap:addface(range(i,i+n),color,mat,1.08)
def box(x,y,z,w,d,h,color=oak,m=0,bevel=.014,rot=None):
    a,b,c=w/2,d/2,h/2
    t=min(a*.42,b*.42,c*.42,bevel)
    rows=[]
    for level,cut in ([(-c,t*.55),(-c+t,0),(c-t,0),(c,t*.55)] if t else [(-c,0),(c,0)]):
        u,v=a-cut,b-cut
        square=[(-u+t,-v),(u-t,-v),(u,-v+t),(u,v-t),(u-t,v),(-u+t,v),(-u,v-t),(-u,-v+t)] if t else [(-u,-v),(u,-v),(u,v),(-u,v)]
        rows.append([(rot@Vector((i,j,level)) if rot else Vector((i,j,level)))+Vector((x,y,z)) for i,j in square])
    rings(rows,color,m)
def lathe(x,y,profile,col,m=1,n=12,rot=None,base=0):
    rows=[]
    for z,r in profile:
        row=[]
        for i in range(n):
            a=tau*(i+.5)/n
            pt=Vector((cos(a)*r,sin(a)*r,z))
            row.append(Vector((x,y,base))+(rot@pt if rot else pt))
        rows.append(row)
    rings(rows,col,m)
def disc(x,y,z,r,h,col=gold,m=1,n=12):
    lathe(x,y,[(z-h/2,r),(z+h/2,r)],col,m,n)
def beam(a,b,w,d,color=oak,m=0,rod=False):
    v=Vector(b)-Vector(a);c=(Vector(b)+Vector(a))/2
    rot=v.to_track_quat('Z','Y').to_matrix()
    if rod:lathe(*c.xy,[(-v.length/2,w/2),(v.length/2,w/2)],color,m,8,rot,c.z)
    else:box(*c,w,d,v.length,color,m,.009,rot)
def rod(a,b,d,c=gold,m=1):beam(a,b,d,d,c,m,True)
def stud(x,y,z,r=.022,col=gold):
    rod((x,y-.012,z),(x,y+.012,z),2*r,col)
def finish(key):
    mesh=bpy.data.meshes.new(key)
    mesh.from_pydata(V,[],F)
    for m in materials:mesh.materials.append(m)
    uv=mesh.uv_layers.new(name='Grain')
    color=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='CORNER')
    for f,mat,tint,uvs in zip(mesh.polygons,M,C,UV):
        f.material_index=mat
        for i,coords in zip(f.loop_indices,uvs):
            color.data[i].color=tint;uv.data[i].uv=coords
    mesh.update()
    assert not mesh.validate(),key
    obj=bpy.data.objects.new(key,mesh)
    scene.collection.objects.link(obj)
    objects[key]=obj
    for a in [V,F,C,M,UV]:a.clear()
def table(w,d,h):
    for j in range(5):box(0,(j-2)*d/5,h-.047,w,d/5-.004,.094,[oak,'a96842',light,'ae6b40',oak][j])
    for s in [-1,1]:
        y=s*(d*.5-.092)
        box(0,y,h-.187,w-.12,.078,.2,dark)
        box(0,y+s*.044,h-.18,w-.19,.018,.112,teal,3,.004)
        for z in [h-.24,h-.12]:box(0,y+s*.05,z,w-.19,.018,.016,gold,1,0)
        for t in [-1,1]:
            x=t*(w/2-.155)
            lathe(x,y,[(0,.091),(.049,.102),(.11,.091),(.156,.065),(h-.34,.06),(h-.29,.093),(h-.094,.093)],dark,0,8)
            for z in [.075,h-.292]:disc(x,y,z,.107,.04,brass,1,8)
            box(x,y,h-.19,.19,.19,.2,oak)
            stud(x,y+s*.097,h-.19,.026)
            beam((x,y,h-.47),(x-.225*t,y,h-.25),.061,.074,oak)
            for dx in [.36,.48]:stud(x-t*dx,y+s*.058,h-.18,.017)
        box(s*(w/2-.16),0,.19,.11,d-.08,.095,dark)
        box(s*(w/2-.16),0,h-.19,.105,d-.16,.18,oak)
        box(0,y+s*.064,h-.18,.125,.02,.125,gold,1,.005,Matrix.Rotation(pi/4,3,'Y'))
        stud(0,y+s*.082,h-.18,.034,ink)
    box(0,0,.196,w-.15,.095,.104,oak)
    for s in [-1,1]:
        for t in [-1,1]:
            box((w/2-.064)*s,(d/2-.058)*t,h-.046,.128,.116,.092,brass,1,.01)
            stud((w/2-.066)*s,(d/2)*t,h-.045,.017)
table(2.26,.95,1)
finish('sk_table_royal')
for i,col in enumerate([oak,light,'af6b45']):
    box(0,(i-1)*.193,.495,2.46,.188,.09,col)
for s in (-1,1):
    x=s*.86
    box(x,0,.047,.235,.576,.094,dark)
    box(x,0,.415,.194,.55,.09,oak)
    box(x,0,.23,.14,.275,.355,oak)
    for q in (-1,1):
        beam((x,.205*q,.068),(x,.128*q,.334),.084,.093,dark)
        box(x,q*.193,.464,.185,.186,.035,iron,1,.004)
        for i in [-1,1]:disc(x+.045*i,.193*q,.537,.015,.006,brass,1,8)
        stud(x,.14*q,.253,.026)
    beam((x,0,.21),(x-s*.31,0,.433),.078,.081,oak)
    box(x,0,.123,.155,.31,.043,brass,1)
box(0,0,.188,2.08,.105,.112,dark)
for s in (-1,1):
    box(0,.234*s,.416,2.16,.045,.072,teal,3)
    for x in [-.84,-.38,0,.38,.84]:stud(x,.259*s,.416,.015)
finish('bench')
# Конусные чаши и гири рыночных весов.
table(1.95,.96,.805)
lathe(0,0,[(.805,.158),(.842,.158),(.859,.103),(.895,.087),(.923,.047),(1.428,.034),(1.463,.069),(1.501,.018)],brass)
for z,r in [(.87,.098),(.98,.062),(1.326,.054),(1.422,.063)]:disc(0,0,z,r,.026,gold)
beam((-.576,0,1.34),(.576,0,1.38),.044,.047,iron,1)
for s in [-1,1]:
    x=.52*s;z=1.36+s*.018
    disc(x,0,z,.049,.066,gold)
    for i in range(3):
        a=tau*i/3
        rod((x,0,z-.01),(x+.213*cos(a),.213*sin(a),z-.354),.011,gold)
    lathe(x,0,[(z-.414,.09),(z-.399,.155),(z-.358,.224),(z-.341,.229),(z-.341,.207),(z-.376,.148),(z-.399,.091)],gold,1,18)
    for i in range(3):
        r=.064-.011*i;y=s*.325;x1=s*(.084+i*.137)
        lathe(x1,y,[(.805,r),(.875-i*.01,r*.85),(.90-i*.012,r*.41),(.926-i*.013,r*.56)],iron,1,8)
        disc(x1,y,.824,r*1.03,.012,gold,1,8)
finish('detail_scales_table')

# Литой восьмигранный фонарь на каменном цоколе.
lathe(0,0,[(0,.292),(.063,.292),(.086,.265),(.203,.237),(.237,.182)],'7d7871',3,8)
lathe(0,0,[(.232,.189),(.28,.183),(.32,.147),(.51,.119),(.53,.131),(.57,.112),(.61,.073),(1.77,.066),(1.81,.092),(1.88,.085),(2,.215),(2.035,.243),(2.07,.221)],iron,1,8)
for z,r,h in [(.259,.195,.024),(.545,.14,.032),(.652,.084,.029),(1.74,.083,.042),(1.865,.104,.028),(2.033,.257,.027),(2.59,.281,.027)]:
    disc(0,0,z,r,h,gold,1,8)
lathe(0,0,[(2.064,.179),(2.56,.237)],'ffc668',4,8)
for i in range(8):
    a=tau*(i+.5)/8
    def pt(radius,z):return (radius*cos(a),radius*sin(a),z)
    rod(pt(.195,2.053),pt(.258,2.582),.035,iron)
    if i%2==0:
        rod(pt(.089,1.701),pt(.194,1.965),.027,brass)
        rod(pt(.128,1.81),pt(.218,1.84),.025,brass)
        rod(pt(.218,1.84),pt(.234,1.903),.025,brass)
        rod(pt(.234,1.903),pt(.18,1.926),.025,brass)
    lathe(*pt(.275,2.581)[:2],[(2.56,.017),(2.598,.029),(2.638,.009)],gold,1,6)
for z,r in [(2.153,.203),(2.491,.248)]:
    lathe(0,0,[(z-.011,r),(z+.011,r),(z+.011,r-.02),(z-.011,r-.02)],brass,1,8)
lathe(0,0,[(2.553,.293),(2.582,.311),(2.623,.287),(2.742,.135),(2.807,.067)],ink,1,8)
for i in range(8):
    a=tau*(i+.5)/8
    rod((.29*cos(a),.29*sin(a),2.602),(.077*cos(a),.077*sin(a),2.805),.014,brass)
lathe(0,0,[(2.794,.084),(2.835,.066),(2.852,.034),(2.902,.064),(2.96,.008)],gold,1,8)
finish('sk_lamp_post')

# Витрина развёрнута лицом к +Y в Blender, как исходный шкаф (turn=2).
for side in [-1,1]:
    x=side*.765
    for y in [-.24,.24]:
        lathe(x,y,[(0,.072),(.031,.075),(.083,.052),(.118,.076)],dark,0,8)
    box(x,0,1.065,.098,.545,1.887,dark)
    box(x,.274,1.18,.114,.081,1.51,teal,3)
    for z in [.438,1.913]:
        box(x,.269,z,.158,.104,.081,brass,1)
    for i in range(4):stud(x,.317,.62+i*.37,.024)
box(0,-.256,1,1.53,.036,1.816,'3b2420')
for z,w,h in [(.127,1.73,.087),(.428,1.68,.075),(.921,1.56,.046),(1.42,1.56,.046),(1.931,1.68,.07),(2.018,1.744,.099)]:
    box(0,0,z,w,.655,h,oak)
    box(0,.333,z,w,.012,h*.29,brass,1,.003)
for i in range(4):
    x=(i-1.5)*.352
    box(x,0,.276,.34,.573,.214,light)
    box(x,.291,.276,.295,.026,.162,dark)
    box(x,.317,.276,.106,.022,.054,brass,1)
    stud(x,.335,.276,.024)
for row,base in enumerate([.4655,.944,1.443]):
    for i in range(5):
        x=(i-2)*.27
        y=.078+rng.uniform(-.06,.06)
        col=['297877','782c42','719243','2d547f','a54d29','684370','237383'][(i+2*row)%7]
        size=rng.uniform(.31,.43)
        rad=rng.uniform(.086,.118)
        neck=.39 if i%2 else .57
        shape=[(0,.72),(.055,.91),(.28,1),(.48,.91),(.67,neck),(.828,neck),(.84,neck+.12),(.895,neck+.12),(.911,neck-.01)]
        if (row+i)%3==0:shape=[(0,.83),(.07,1),(.64,1),(.704,.79),(.735,.64),(.79,.64),(.84,.80),(.889,.8)]
        lathe(x,y,[(base+size*l,rad*r) for l,r in shape],col,2,10)
        disc(x,y,base+size*.923,rad*(neck-.043),size*.113,light,0,8)
        disc(x,y,base+size*.78,rad*(.67 if (row+i)%3==0 else neck+.03),.014,gold,1,10)
        box(x,y+rad*.97,base+size*.33,rad*1.05,.011,size*.19,ivory,3,.004)
        box(x,y+rad*.97+.007,base+size*.33,.034,.006,.034,col,3,.002,Matrix.Rotation(pi/4,3,'Y'))
finish('detail_potion_cabinet')
# Двускатный полосатый тент с фигурным подзором. После поворота на 90°
# длинная сторона выходит на улицу. Отметка товара — 0,295 высоты.
def stall(key,color,trim):
    for i in range(7):
        box((i-3)*.249,0,.895,.244,2.822,.087,[oak,'aa6747',light,'b77144'][i%4])
    for s in [-1,1]:
        for q in [-1,1]:
            x,y=s*.805,q*1.345
            box(x,y,.425,.145,.145,.85,dark)
            box(x,y,.079,.18,.18,.158,iron,1)
            box(x,y,1.77,.093,.093,1.695,dark)
            for z in [.2,.753,1.112,2.363,2.532]:
                box(x,y,z,.16 if z<.85 else .117,.16 if z<.85 else .117,.069,brass,1,.007)
            beam((x,y,2.058),(x,y-q*.462,2.53),.086,.092,oak)
            beam((x,y,2.19),(s*.307,y,2.703),.071,.074,oak)
        box(s*.805,0,2.523,.115,2.93,.115,oak)
        box(s*.807,0,.236,.11,2.795,.104,dark)
        for i in range(10):
            box(s*.775,(i-4.5)*.255,.538,.054,.248,.531,[oak,'a35d36',dark,oak][i%4])
        box(s*.818,0,.827,.112,2.816,.072,brass,1)
        for q in [-1,1]:
            x,y=s*.853,q*.638
            beam((x,y-.55*q,.257),(x,y+.55*q,.795),.065,.085,light)
        box(0,s*1.346,.457,1.636,.094,.1,oak)
        box(0,s*1.346,2.535,1.881,.122,.115,dark)
        box(0,s*1.345,2.821,.109,.115,.511,oak)
        for q in [-1,1]:
            beam((q*1.144,s*1.344,2.342),(0,s*1.344,2.97),.097,.097,dark)
        box(0,s*1.475,2.773,.24,.086,.24,color,3,.009,Matrix.Rotation(pi/4,3,'Y'))
        stud(0,s*1.53,2.773,.058,gold)
    box(0,0,3.034,.118,3.092,.106,dark)
    for s in [-1,1]:
        for i in range(11):
            a=-1.60+i*3.2/11
            b=-1.60+(i+1)*3.2/11
            col=color if i%2==0 else ivory
            rows=[]
            for j in range(6):
                x=j*1.2/5
                z=3.18-.676*j/5-.086*sin(pi*j/5)
                line=[(s*x,y,z-.013*sin(pi*t)) for t,y in [(0,a),(.5,(a+b)/2),(1,b)]]
                rows.append(line)
            for j in range(5):
                p=rows[j];q=rows[j+1]
                for k in (0,1):
                    for low in (False,True):
                        coords=[(x,y,z-(.026 if low else 0)) for x,y,z in (p[k],q[k],q[k+1],p[k+1])]
                        if (s<0)!=low:coords.reverse()
                        t=len(V);V.extend(coords);addface(range(t,t+4),col,3,1 if not low else .71)
                for k in (0,2):
                    if (k==0 and i==0) or (k==2 and i==10):
                        u,v=p[k],q[k]
                        coords=[u,v,(v[0],v[1],v[2]-.026),(u[0],u[1],u[2]-.026)]
                        if (s>0)==(k==0):coords.reverse()
                        t=len(V);V.extend(coords);addface(range(t,t+4),trim,3)
            # Швы и дуги кромки, обе стороны полотна.
            cut=[(s*1.197,a+(b-a)*t,2.382-.084*sin(t*pi)) for t in (0,.125,.25,.5,.75,.875,1)]
            for j in range(6):
                u,v=cut[j],cut[j+1]
                coords=[u,v,(v[0],v[1],2.505),(u[0],u[1],2.505)]
                for order in [coords,list(reversed(coords))]:
                    t=len(V);V.extend(order);addface(range(t,t+4),col,3,.9)
                rod(u,v,.013,trim,3)
            if i%2==0:
                rod((1.196*s,(a+b)/2,2.318),(1.196*s,(a+b)/2,2.227),.024,gold)
                disc(1.196*s,(a+b)/2,2.219,.032,.066,trim,3,8)
    finish(key)
stall('kenney_town_stall_green','208374','d9b167')
stall('kenney_town_stall_red','a33c32','e7ac5d')
for key,obj in objects.items():
    obj.select_set(True)
    bpy.context.view_layer.objects.active=obj
    bpy.ops.export_scene.gltf(filepath=out+'/'+key+'.glb',export_format='GLB',use_selection=True,use_active_scene=True,
        export_animations=False,export_cameras=False,export_lights=False,export_vertex_color='ACTIVE',
        export_yup=True,export_extras=False,export_image_format='AUTO')
    obj.select_set(False)
for i,obj in enumerate(objects.values()):
    obj.location=((i%4)*3.55,(i//4)*4.3,0)
bpy.context.view_layer.update()
if len(bpy.data.scenes)==2 and len(old_scene.objects)==0:
    bpy.ops.wm.save_as_mainfile(filepath=out+'/stormberg-craft.blend',copy=True,compress=True)
bpy.context.window.scene=old_scene
print([(key,len(obj.data.polygons)) for key,obj in objects.items()])
