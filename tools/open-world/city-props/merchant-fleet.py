"""Собрать торговый флот Штормберга в отдельной сцене Blender 5.x через MCP.
Запускать один раз из новой сессии, передавая каталог экспорта в CITY_DIR.
Все сетки, узоры дерева и цвета созданы для проекта, импортов моделей нет.
"""
import bpy, math, random
from math import sin, cos, pi, tau
from mathutils import Vector, Matrix
out = CITY_DIR
old_scene = bpy.context.window.scene
assert bpy.context.mode == 'OBJECT'
scene = bpy.data.scenes.new('Штормберг · торговый флот')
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
    m.use_backface_culling=name!='Linen'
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
    UV.append([(c[axes[0]]*.19+u,c[axes[1]]*.84+v) for c in corners])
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
def box(x,y,z,w,d,h,color=oak,m=0,bevel=0,rot=None):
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
    if rod:lathe(*c.xy,[(-v.length/2,w/2),(v.length/2,w/2)],color,m,5,rot,c.z)
    else:box(*c,w,d,v.length,color,m,0,rot)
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

# Координаты в метрах. Нос по +X, высота Blender Z, уровень моря 0.
def face(points,col,mat=0,lightness=1):
    i=len(V);V.extend(points);addface(range(i,i+len(points)),col,mat,lightness)
def cable(a,b,d=.046,color='493528'):
    rod(a,b,d,color,3)
def path(points,d,color,m=0):
    for a,b in zip(points,points[1:]):rod(a,b,d,color,m)
def planks(x,y,z,w,d,n=9):
    for i in range(n):
        box(x,y+d*((i+.5)/n-.5),z-.06,w,d/n-.009,.12,['a86742','ba8656','b4774a'][i%3])
def barrel(x,y,z,s):
    lathe(x,y,[(z,.339*s),(z+.18*s,.39*s),(z+.54*s,.432*s),(z+.93*s,.391*s),(z+1.06*s,.34*s)],oak,0,12)
    for k in [.14,.504,.908]:disc(x,y,z+k*s,(.445 if k==.504 else .4)*s,.079*s,iron,1)
def cargo(x,y,z,w):
    box(x,y,z+.45*w,w,w,.9*w,oak)
    for s in (-1,1):
        for t in (-1,1):
            box(x+.46*s*w,y+.46*t*w,z+.45*w,.105*w,.105*w,.9*w,light)
            box(x+.36*s*w,y,z+(.45+.411*t)*w,.12*w,w*1.04,.094*w,light)
        beam((x-.42*w,y+s*w*.51,z+.09*w),(x+.42*w,y+s*w*.51,z+.81*w),.102*w,.075*w,light)
def vessel(dawn):
    # Два разных обвода, характерная окраска борта и собственная кормовая галерея.
    paint='8d2431' if dawn else '12635e'
    shade='501f31' if dawn else '103a4e'
    deep='391e20' if dawn else '173043'
    sun='efb84d' if dawn else 'db9943'
    cloth='b63733' if dawn else '247f85'
    sail='f9e3b2' if dawn else 'f1ebc9'
    linen='e3c28b' if dawn else 'c7d7bd'
    glass='ffb149' if dawn else 'ffd979'
    golden='e7ae56'
    if dawn:
        stations=[(-16.5,2.77,4.35),(-15.6,3.32,4.16),(-13.1,3.84,3.77),(-10,4.18,3.54),(-6,4.4,3.24),(-1,4.52,3.06),(4,4.47,3.07),(8,4.15,3.2),(11,3.48,3.47),(13,2.67,3.77),(15,1.46,4.18),(16.5,.075,4.73)]
    else:
        stations=[(-16.5,2.15,3.87),(-15.6,2.74,3.76),(-13.1,3.57,3.61),(-10,4.15,3.42),(-6,4.56,3.13),(-1,4.68,3.02),(4,4.59,3.11),(8,4.28,3.31),(11,3.78,3.71),(13,3.04,4.17),(15,1.94,4.44),(16.5,.088,4.96)]
    def at(x,j=1):
        for a,b in zip(stations,stations[1:]):
            if x<=b[0]:
                return a[j]+(b[j]-a[j])*(x-a[0])/(b[0]-a[0])
        return stations[-1][j]
    levels=[(-3.45,.12,deep),(-2.61,.71,dark),(-1.43,.93,'673429'),(-.25,.99,'452b29'),(.135,1,deep),(.22,1,'925138'),(.315,1.009,oak),(.415,1.016,'88492f'),(.52,1.008,oak),(.59,1,deep),(.63,.995,paint),(.715,.986,paint),(.77,.98,deep),(.805,.976,shade),(.96,.96,paint),(1,.956,brass)]
    def point(a,h,w,s):
        x,y,z=a
        return (x*(1+min(0,h)*.049),s*w*y,h if h<0 else z*h)
    for s in (-1,1):
        for a,b in zip(stations,stations[1:]):
            for k,((u,w,col),(v,q,_)) in enumerate(zip(levels,levels[1:])):
                vertices=[point(a,u,w,s),point(b,u,w,s),point(b,v,q,s),point(a,v,q,s)]
                face(vertices if s==-1 else vertices[::-1],col,0,.92+.09*rng.random())
            for h,w,d,col,m in [(.15,1.006,.095,'d39b55',1),(.59,1,.144,deep,0),(.632,1,.082,gold,1),(.77,.984,.096,brass,1),(.968,.962,.153,sun,1),(1,.956,.165,dark,0)]:
                rod(point(a,h,w,s),point(b,h,w,s),d,col,m)
            for i in range(7):
                t=i/7;t2=(i+1)/7
                def deck(section,f):
                    x,y,z=section
                    return (x,s*y*.95*f,z-.018)
                quad=[deck(a,t),deck(b,t),deck(b,t2),deck(a,t2)]
                face(quad if s==1 else quad[::-1],['aa6940','b88250','b37a4d'][i%3],0)
            if a[0]>=-10:
                for h,d,col in [(.68,.083,dark),(.84,.126,sun)]:
                    rod((a[0],s*a[1]*.945,a[2]+h),(b[0],s*b[1]*.945,b[2]+h),d,col)
                steps=max(1,round((b[0]-a[0])/1.35))
                for i in range(steps):
                    x=a[0]+(b[0]-a[0])*i/steps
                    y=at(x)*s*.945;z=at(x,2)
                    box(x,y,z+.41,.116,.116,.86,dark)
                    disc(x,y,z+.865,.09,.078,brass,1,8)
        # Рёбра и глухие филёнки. Широкая полоса над ватерлинией остаётся цельной.
        for x in [-15.4,-13.7,-12,-10.3,-8.6,-6.9,-5.2,-3.5,-1.8,0,1.8,3.5,5.2,6.9,8.6,10.3,12,13.7,15.4]:
            w=at(x);h=at(x,2)
            rod((x,s*w*1.011,h*.35),(x,s*w*.965,h*.956),.119,dark)
            stud(x,w*s*.99,h*.88,.084,gold)
        for x in [-14.45,-11.15,-7.65,-4.34,-.92,2.64,6.05,9.42,12.85]:
            w=at(x);h=at(x,2)
            box(x,s*w*.978,h*.874,.236,.065,.236,sun,1,0,Matrix.Rotation(pi/4,3,'Y'))
    for a in [stations[0],stations[-1]]:
        for (u,w,col),(v,q,_) in zip(levels,levels[1:]):
            quad=[point(a,u,w,-1),point(a,u,w,1),point(a,v,q,1),point(a,v,q,-1)]
            face(quad if a[0]>0 else quad[::-1],col)
    for a,b in zip(stations,stations[1:]):
        face([point(a,-3.45,.12,-1),point(a,-3.45,.12,1),point(b,-3.45,.12,1),point(b,-3.45,.12,-1)],dark)
    # Кормовая надстройка с эркером, фигурными консолями и латунными переплётами.
    roof=7.42 if dawn else 6.62
    box(-13.08,0,(3.56+roof)*.5,6.82,5.89,roof-3.56,dark)
    for i in range(8):
        box(-13.08,0,3.82+(roof-3.8)*i/8,6.85,5.95,.22,oak if i%2 else '76422d')
    for s in [-1,1]:
        for x in [-16.1,-14.5,-12.95,-11.42,-9.96]:
            box(x,s*3.035,(roof+4.05)*.5,.159,.18,roof-4.05,paint)
            box(x,s*3.04,roof-.23,.26,.23,.21,gold,1)
        for x in [-15.32,-13.73,-12.17,-10.69]:
            box(x,s*3.014,roof-1.11,1.24,.08,1.34,shade)
            box(x,s*3.072,roof-1.11,.94,.06,1.05,glass,4)
            for i in [-1,0,1]:
                box(x+i*.49,s*3.116,roof-1.11,.069,.096,1.16,brass,1)
                box(x,s*3.12,roof-1.11+i*.524,1.05,.092,.068,brass,1)
        for z in [roof-1.94,roof-.332,roof-.154]:
            box(-13.1,s*3.094,z,7.23,.17,.126,gold,1)
        for x in [-16,-14.4,-12.8,-11.2,-9.75]:
            box(x,s*3.11,roof+.44,.119,.119,.91,dark)
            disc(x,s*3.11,roof+.92,.102,.107,gold,1,8)
        for z,col in [(roof+.51,paint),(roof+.86,gold)]:
            box(-12.96,3.11*s,z,6.89,.12,.099,col)
        beam((-9.93,s*2.68,roof),(-6.31,2.68*s,3.19),.19,.18,light)
        for i in range(10):
            t=(i+.5)/10
            box(-9.93+3.62*t,s*2.3,roof+(3.19-roof)*t,.395,.76,.119,light)
    planks(-13.06,0,roof,7.18,6.44,14)
    for s in [-1,1]:
        for y in [1.01,2.34]:
            beam((-16.33,y*s,3.82),(-17.354,y*s,roof-1.88),.17,.19,gold,1)
    for k in range(5):
        y=(k-2)*1.13
        box(-16.53,y,roof-1.1,.14,1.04,1.376,paint)
        box(-16.621,y,roof-1.1,.079,.883,1.167,glass,4)
        for j in [-1,0,1]:
            box(-16.676,y+.46*j,roof-1.1,.093,.076,1.234,gold,1)
            box(-16.676,y,roof-1.1+.57*j,.092,.967,.079,brass,1)
    planks(-17.07,0,roof-1.824,1.19,6.67,12)
    for j in range(11):
        y=(j-5)*.64
        box(-17.58,y,roof-1.374,.11,.115,.9,paint)
    box(-17.58,0,roof-.92,.165,6.65,.133,gold,1)
    for i in [-1,0,1]:
        box(-16.53,i*2.79,roof+.49,.18,.18,.979,dark)
        lathe(-16.53,i*2.79,[(roof+.93,.206),(roof+1.35,.258)],glass,4,8)
        lathe(-16.53,i*2.79,[(roof+1.35,.311),(roof+1.636,.061)],gold,1,8)
    for i in range(9):
        y=(i-4)*.69
        box(-16.46,y,roof+.369,.128,.116,.74,paint)
    box(-16.46,0,roof+.733,.145,5.75,.147,gold,1)
    # Палубный груз, крышки трюмов, шпиль и носовая фигура.
    for x in [2.41,9.54]:
        z=at(x,2)+.18
        box(x,0,z,2.88,2.82,.38,dark)
        for k in range(10):box(x+(k-4.5)*.271,0,z+.223,.25,2.593,.125,light)
        for k in [-1,1]:box(x,k*.76,z+.297,2.83,.11,.053,iron,1)
    for s in [-1,1]:
        for x in [-5.13,-3.96,-2.79,4.52,5.62]:
            cargo(x,s*2.99,at(x,2),1.03)
        for x in [-.71,.25,1.19]:
            barrel(x,3.407*s,at(x,2),1)
        for x in [-8.33,6.704,11.02]:
            y=at(x)*s*.78;z=at(x,2)
            disc(x,y,z+.275,.195,.51,dark,0)
            disc(x,y,z+.54,.246,.116,brass)
    lathe(12.16,0,[(3.599,.63),(3.86,.52),(4.34,.42),(4.62,.68),(4.87,.67)],oak,0,10)
    for i in range(3):
        vec=Vector((cos(i*pi/3),sin(i*pi/3),0))*1.28
        rod(Vector((12.16,0,4.68))-vec,Vector((12.16,0,4.68))+vec,.102,dark,0)
    bow=(22.45,0,7.44)
    rod((12.95,0,4.01),bow,.318,oak,0)
    for k in range(5):
        a=Vector((12.95,0,4.01));v=Vector(bow)-a
        rod(a+v*(.44+k*.13),a+v*(.457+k*.13),.365,brass)
    for s in [-1,1]:
        cable((16.27,.065*s,1.025),bow,.089)
        cable((13.26,s*2.401,3.99),bow,.078)
        for j in range(4):
            path([(13.1,2.54*s,3.24+j*.32),(15.11,1.46*s,3.28+j*.356),(16.57,.434*s,3.59+j*.369),(17.437,.174*s,4.65+j*.25)],.112,gold,1)
    beam((16.09,0,2.198),(17.617,0,5.335),.285,.252,gold,1)
    # Натянутые ванты с выбленками и полукруглым марсом.
    def mast(x,height,platform,flag):
        bottom=roof if x<-9 else at(x,2)
        lathe(x,0,[(bottom,.443),(bottom+.41,.445),(bottom+.46,.337),(platform,.278),(platform+.26,.217),(height-.16,.112)],oak,0,12)
        for k in range(9):disc(x,0,bottom+.33+(platform-bottom-.39)*k/9,.351,.127,iron)
        lathe(x,0,[(platform-.6,.354),(platform,.908),(platform+.14,1.01)],dark,0,12)
        disc(x,0,platform+.148,.986,.127,gold,1)
        for j in range(10):
            a=tau*j/10;b=tau*(j+1)/10
            p=(x+.917*cos(a),.917*sin(a),platform+.83)
            rod((p[0],p[1],platform+.16),p,.052,dark,0)
            rod(p,(x+.917*cos(b),.917*sin(b),platform+.83),.071,brass)
        for s in [-1,1]:
            base=roof+.18 if x<-9 else at(x,2)+.15
            yy=s*(3.125 if x<-9 else at(x)*.962)
            for dx in [-1.48,-.78,-.079,.631]:
                cable((x+dx,yy,base),(x,.66*s,platform),.062)
                disc(x+dx,yy,base+.102,.114,.258,dark,0,8)
            for k in range(1,int((platform-base)/.426)):
                t=k*.426/(platform-base)
                if t>.901:break
                y=yy*(1-t)+.66*s*t
                cable((x-1.48*(1-t),y,base+t*(platform-base)),(x+.631*(1-t),y,base+t*(platform-base)),.036,'78523a')
            cable((x-.17,s*.87,platform),(x,0,height-.53))
            cable((x-2.8,yy*.923,base),(x,0,height-2),.051)
        disc(x,0,height-.218,.171,.201,gold)
        lathe(x,0,[(height-.139,.112),(height,.03)],sun)
        for j in range(10):
            def flagp(t,s):
                return (x-.035-flag*t,.227*sin(t*9),height-.39+.202*sin(t*5)-s*(.906-.48*t))
            t=j/10;v=(j+1)/10
            for u,l,c in [(0,.17,sun),(.17,.91,cloth),(.91,1,sun)]:
                face([flagp(t,u),flagp(v,u),flagp(v,l),flagp(t,l)],c,3)
    # Парусные полотнища с выпуклостью, широкими каймами и вышитой розой ветров.
    def square(x,z,bottom,width,angle,main=False,top=False):
        span=width*.495
        def p(u,v,offset=0):
            k=(u-.5)*2
            y=k*span*(.895+.105*v)
            belly=sin(v*pi)
            ripple=.043*sin(12*pi*u)*belly
            return Vector((x+.38+y*angle+belly*(1.145-.775*k*k)+ripple+offset,y,z-(z-bottom)*v+.38*k*k*v-.21*belly))
        a=p(0,0);b=p(1,0);vec=(b-a).normalized()
        rod(a-vec*.511,b+vec*.511,.191 if top else .251,dark,0)
        for s in (0,1):
            t=vec*(1 if s else -1);end=p(s,0)
            rod(end+t*.26,end+t*.484,.268,brass)
            cable(end+t*.418,(x,0,z+2.06),.049)
            cable(end+t*.41,(x-3.521,s*5.45-2.725,at(x,2)+.44),.045)
            cable(p(s,1),(x-1.186,(s*2-1)*at(x)*.904,at(x,2)+.293),.049)
        for i in range(20):
            for j in range(14):
                u=i/20;v=j/14
                stripe=(i in (0,19) or j in (0,13))
                if i in (1,18) or j==12:col=sun
                elif stripe:col=shade if not dawn else paint
                elif top:col=cloth if i not in (4,5,14,15) else sail
                elif main:col=sail if dawn else cloth
                else:col=sail if (i//3)%2 else cloth
                face([p(u,v),p(u,v+1/14),p(u+.05,v+1/14),p(u+.05,v)],col,3,(.94 if i%2 else 1)*(1-.14*v))
        for i in range(11):
            path([p(i*.1,j/6) for j in range(7)],.029,linen if not top else sun,3)
        if main:
            for sign in (-1,1):
                def badge(a,r,lift):
                    return p(.5+sin(a)*r*(z-bottom)/width,.48+cos(a)*r,sign*lift)
                for k in range(32):
                    a=tau*k/32;b=tau*(k+1)/32
                    for r1,r2,c in [(0,.147,paint if dawn else ivory),(.147,.184,sun),(.184,.213,shade)]:
                        pts=[badge(a,r1,.128),badge(a,r2,.128),badge(b,r2,.128)]
                        if r1:pts.append(badge(b,r1,.128))
                        face(pts,c,3)
                    if k%2==0:
                        face([badge(a-.148,.218,.14),badge(a,.318 if k%4==0 else .259,.162),badge(a+.148,.218,.14)],paint if dawn else ivory,3)
                for k in range(8):
                    a=tau*k/8
                    face([badge(a-.39,.051,.172),badge(a,.143 if k%2==0 else .079,.182),badge(a+.39,.051,.172),p(.5,.48,.18*sign)],gold if dawn else ink,3)
    def triangular(a,b,c,accent):
        a,b,c=Vector(a),Vector(b),Vector(c)
        def triangle(i,j):
            x=i/15;y=j/15
            return a*(1-x-y)+b*x+c*y+Vector((0,.67*sin(pi*x)*sin(pi*y)*sin(pi*(1-x-y)),0))
        for i in range(15):
            for j in range(15-i):
                # Кайма нарезана по барицентрическим координатам: граница
                # параллельна тросу, не образует ступенек на диагонали.
                p=triangle(i,j);q=triangle(i+1,j);r=triangle(i,j+1)
                col=accent if i==0 or j==0 or i+j==14 else sail
                face([p,q,r],col,3,1-.009*j)
                if i+j<14:
                    col=accent if i==0 or j==0 or i+j==13 else sail
                    face([q,triangle(i+1,j+1),r],col,3,1-.009*j)
        for u,v in [(a,b),(b,c),(c,a)]:cable(u,v,.054)
        for step in (3,6,9,12):
            path([triangle(step,j) for j in range(16-step)],.031,linen,3)
    if dawn:
        mast(-12.168,19.65,13.43,3.89)
        mast(-2.613,29.96,19.815,4.92)
        mast(7.172,25.137,16.75,3.41)
        square(-2.613,18.86,8.48,15.01,.482,True)
        square(-2.613,26.485,20.822,10.597,.483,False,True)
        square(7.172,16.08,7.715,12.41,.462)
        square(7.172,22.17,17.704,8.87,.462,False,True)
        beam((-16.715,0,17.561),(-8.97,0,11.899),.157,.19,dark)
        triangular((-16.67,0,17.46),(-9.095,0,11.952),(-15.502,0,9.189),cloth)
        cable((-15.502,0,9.189),(-16.46,0,8.14))
        cable((-16.715,0,17.561),(-12.168,0,19.117))
        cable((-12.168,0,18.461),(-2.61,0,27.319))
        cable((-2.61,0,27.539),(7.17,0,23.44))
        triangular((7.659,0,22.271),(21.984,0,7.376),(11.81,0,8.524),cloth)
        cable((11.81,0,8.524),(12.04,-1.7,4.15))
        cable((7.172,0,23.6),bow,.081)
    else:
        mast(-7.35,27.112,17.47,5.405)
        mast(5.411,29.45,18.995,4.8)
        square(5.411,18.234,7.904,15.29,-.543,True)
        square(5.411,25.71,20.074,10.34,-.543,False,True)
        beam((-16.25,.25,22.24),(-6.862,.25,18.673),.189,.18,dark)
        beam((-16.91,.25,9.149),(-6.93,.25,8.018),.196,.195,oak)
        for j in range(14):
            for i in range(16):
                def gaff(u,v):
                    return (-7.731-u*(8.501+.63*v),.249+1.23*sin(u*pi)*sin(v*pi),18.604+3.516*u-(10.547+2.456*u)*v)
                col=shade if j in (0,13) or i in (0,15) else (sun if j in (1,12) else (cloth if j<5 else sail))
                face([gaff(i/16,j/14),gaff((i+1)/16,j/14),gaff((i+1)/16,(j+1)/14),gaff(i/16,(j+1)/14)],col,3,.93 if i%2 else 1)
        triangular((-7.55,.24,25.9),(-15.982,.24,22.378),(-7.634,.24,19.239),cloth)
        cable((-7.35,0,25.75),(5.411,0,28.46))
        cable((10.69,0,8.139),(12.04,-1.7,4.15))
        cable((5.411,0,27.806),bow,.089)
        triangular((5.621,0,26.969),(21.948,0,7.38),(10.69,0,8.139),cloth)
    finish('merchant-dawn' if dawn else 'merchant-tide')
vessel(True)
vessel(False)
for k,obj in objects.items():
    if k=='merchant-tide':
        for vertex in obj.data.vertices:
            vertex.co*=28/33
    obj.select_set(True)
    bpy.context.view_layer.objects.active=obj
    bpy.context.view_layer.update()
    print(k,tuple(obj.dimensions),len(obj.data.polygons))
    bpy.ops.export_scene.gltf(filepath=out+'/'+k+'.glb',export_format='GLB',use_selection=True,use_active_scene=True,
        export_animations=False,export_cameras=False,export_lights=False,export_vertex_color='ACTIVE',
        export_yup=True,export_extras=False,export_image_format='AUTO')
    obj.select_set(False)
objects['merchant-tide'].location.y=20
bpy.context.window.scene=old_scene
