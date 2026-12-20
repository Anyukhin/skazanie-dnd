"""Малая верфь Штормберга. Запускать в Blender с HARBOR_DIR, заданным снаружи.
Метры. В glTF длина лодки направлена по Z, настил и груз — по X.
"""
import bpy
from math import exp, sin, cos, pi, tau
from mathutils import Vector
from random import Random

rng = Random(2319)
V, F, C, U = [], [], [], []
oak, heart, pale, black = 'a4774d','795338','c79b66','523522'
iron, copper, hemp, chalk = '4a4941','bf8551','cba36c','f4ecd3'
teal, madder = '286865','934531'


def face(points, color, strength=1, grain=None):
    points = [Vector(p) for p in points]
    F.append(tuple(range(len(V),len(V)+len(points))))
    V.extend(points)
    rgb = [min(1,strength*((int(color[i:i+2],16)/255+.055)/1.055)**2.4) for i in (0,2,4)]
    C.extend([(*rgb,1)]*len(points))
    first=points[0]
    for p in points:
        if color in (chalk,'f2e7ca','c2a575','a78455','cbae7a','c3ac86'):
            U.extend((p.x*.54+p.y*.27,.635+(p.z-.5)*.064+p.y*.019))
        elif grain is None:
            U.extend((.005,.005))
        else:
            axis, offset = grain
            a,b = (p.x,p.y) if axis=='x' else (p.y,p.x)
            center=first.y if axis=='x' else first.x
            U.extend((a*.45+offset,.38+(b-center)*.31+(p.z-first.z)*.36+.14*(offset-.5)))


def join(first,second,color,grain=None):
    for i in range(len(first)):
        face([first[i-1],first[i],second[i],second[i-1]],color,1,grain)


def block(x,y,z,w,d,h,color,bevel=.004):
    # Снятая кромка в несколько миллиметров вместо глубоких фасок.
    def ring(a,b,l):
        return [(x+u*a,y+v*b,l) for u,v in ((-1,-1),(1,-1),(1,1),(-1,1))]
    a,b=w/2,d/2
    g=('x' if w>d else 'y',rng.random())
    low=ring(a,b,z)
    high=ring(a,b,z+h-bevel)
    face(low[::-1],color,.65,g)
    join(low,high,color,g)
    if bevel:
        top=ring(a-bevel,b-bevel,z+h)
        join(high,top,color,g)
        high=top
    face(high,color,1.1,g)


def pipe(points,r,color,n=6,caps=True):
    points=[Vector(p) for p in points]
    side=Vector((0,0,1))
    length=0
    for i,p in enumerate(points):
        tangent=(points[min(i+1,len(points)-1)]-points[max(0,i-1)]).normalized()
        if abs(side.dot(tangent))>.97:
            side=Vector((0,1,0))
        side=(side-side.dot(tangent)*tangent).normalized()
        up=tangent.cross(side)
        size=r[i] if isinstance(r,list) else r
        row=[p+size*(side*cos(tau*j/n)+up*sin(tau*j/n)) for j in range(n)]
        if i:
            if color==hemp:
                end=length+(p-points[i-1]).length
                for j in range(n):
                    face([prev[j-1],prev[j],row[j],row[j-1]],color)
                    # Косая свивка из трёх прядей по длине каната.
                    for k,u in enumerate((length,length,end,end)):
                        U[-8+2*k]=u*.38
                        U[-7+2*k]=.773+.204*(j+(k in (1,2)))/n
                length=end
            else:
                join(prev,row,color)
        elif caps:
            face(row[::-1],color,.76)
        prev=row
    if caps:
        face(prev,color)


def deck():
    # Три продольных лежня, торцевая обвязка, просмолённое основание.
    block(0,0,-.186,4,4,.065,black)
    for y in (-1.89,0,1.89):
        block(0,y,-.395,4,.19,.22,heart,.008)
    for x in (-1.91,1.91):
        block(x,0,-.38,.16,3.58,.2,heart,.006)
    colors=['ad845f','a47c57','ae8962','9d775a','a67c53','ae835c','b38964','9b7553']
    count=15
    for i in range(count):
        x=-2+4*(i+.5)/count
        w=4/count-.007
        cuts=[-1.998,1.998]
        if i in (2,6,9,13):
            cuts.insert(1,rng.choice([-.97,.03,.87]))
        for a,b in zip(cuts,cuts[1:]):
            block(x,(a+b)/2,-.125,w,b-a-.004,.125,rng.choice(colors),.003)
        # Утопленные головки скоб. Сохраняем ровную поверхность досок.
        for y in (-1.88,1.88):
            if rng.random()<.48:
                continue
            u=x+rng.uniform(-.031,.031)
            v=y+rng.uniform(-.019,.019)
            face([(u+.019*cos(k*tau/7),v+.019*sin(k*tau/7),.001) for k in range(7)],iron)


def hull():
    # Пять поясов обшивки повторяют подъём форштевня и сужение кормы.
    stations=[(-1.65,.17,.22),(-1.37,.415,.11),(-.98,.55,.055),(-.46,.635,.012),
              (0,.66,0),(.5,.615,.024),(.95,.5,.062),(1.32,.32,.133),(1.65,.035,.275)]
    def at(j,t,s,lip=0):
        y,w,lift=stations[j]
        return (s*(w*(.44+.56*t**.67)+lip),y*(.95+.05*t),lift+.66*t)
    for s in (-1,1):
        for k,col in enumerate((heart,oak,oak,teal,pale)):
            lo=k/5
            hi=(k+1)/5
            for j in range(1,len(stations)):
                a,b=(j-1,j) if s>0 else (j,j-1)
                a0,b0=at(a,lo,s,.013),at(b,lo,s,.013)
                a1,b1=at(a,hi,s),at(b,hi,s)
                face([a0,b0,b1,a1],col,1,('y',k*.31))
                face([at(b,lo,s),at(a,lo,s),a0,b0],heart,.66)
                face([at(a,hi,s,-.024),at(b,hi,s,-.024),at(b,lo,s,-.024),at(a,lo,s,-.024)],oak,.85,('y',k*.31))
        for t,r,color in ((1,.04,heart),(.8,.014,chalk),(.2,.017,black)):
            pipe([at(j,t,s,.004) for j in range(len(stations))],r,color)
        for j in (1,3,5,7):
            pipe([at(j,k/5,s,-.036) for k in range(6)],.027,pale,6)
        for y in (-.43,.5):
            pipe([(s*.615,y,.665),(s*.615,y,.741)],.026,copper)
    for j in (0,len(stations)-1):
        for k in range(5):
            a,b=k/5,(k+1)/5
            pts=[at(j,a,-1),at(j,a,1),at(j,b,1),at(j,b,-1)]
            face(pts if j==0 else pts[::-1],heart if k!=3 else teal)
        pipe([at(j,1,-1),at(j,1,1)],.036,heart)
    for j in range(1,len(stations)):
        face([at(j-1,0,-1),at(j-1,0,1),at(j,0,1),at(j,0,-1)],heart)
    for y,w in [(-1.05,.6),(-.64,.72),(-.23,.8),(.18,.8),(.59,.75),(1,.57)]:
        block(0,y,.247,w,.398,.043,oak)
    for y,w in [(-.95,.98),(0,1.19),(.95,.91)]:
        block(0,y,.459,w,.33,.06,pale)
        for s in (-1,1):
            block(s*w*.33,y,.285,.054,.21,.174,heart)
    # Два весла вдоль бортов, рукоятки перехвачены кожей.
    for s in (-1,1):
        pipe([(s*.48,-1.07,.59),(s*.5,.92,.61)],.024,pale)
        pipe([(s*.48,-1.15,.59),(s*.484,-.91,.592)],.027,heart)
        pipe([(s*.5,.77,.61),(s*.43,.97,.66),(s*.29,1.3,.76)],[.028,.07,.075],oak,5)
    pipe([(0,1.57,.23),(0,1.68,.99)],.051,heart)
    pipe([(0,1.661,.875),(0,1.68,.99)],.054,copper)


def coil():
    # Конец троса остаётся свободным. Все витки образуют одну непрерывную бухту.
    path=[]
    for i in range(177):
        t=i/22
        r=.45-.124*(1-cos(pi*t/2))+.014*sin(3*t)
        path.append((r*cos(t*tau),r*.92*sin(t*tau),.035+.028*t))
    path.extend([(.48,.1,.18),(.53,.19,.076),(.49,.3,.04),(.37,.45,.04)])
    pipe(path,.035,hemp,6)
    for sign in (-1,1):
        for j in range(2):
            x=.01+j*.031
            pipe([(x,sign*(.353+.151*cos(tau*i/16)),.15+.158*sin(tau*i/16)) for i in range(17)],.016,heart,6)


def canvas():
    # Намотка вокруг деревянной оси с отдельными кромками и стяжками.
    total=20
    def profile(x,r):
        return [(x,r*cos(a),.456+r*sin(a)) for a in [tau*i/total for i in range(total)]]
    xs=[-1.54,-1.5,-1.35,-1.11,-.95,-.89,-.82,-.48,-.17,.23,.55,.82,.89,.95,1.2,1.48,1.54]
    for j,x in enumerate(xs):
        row=profile(x,.425+.009*cos(16*x)-.034*max(0,1-abs(abs(x)-.89)*12))
        if j: join(prev,row,chalk if j%3 else 'f2e7ca')
        prev=row
    pipe([(-1.62,0,.456),(1.62,0,.456)],.088,heart,12)
    for s in (-1,1):
        for j in range(6):
            a=.09+.055*j
            low=profile(s*(1.54+.012*(j%2)),a)
            high=profile(s*(1.54+.012*((j+1)%2)),a+.055)
            join(low,high,'e1cfa6' if j%2 else chalk)
        for k in (-1,0,1):
            ring=profile(s*(.89+.046*k),.425)
            pipe(ring+[ring[0]],.025,hemp,5)
        pipe([(s*.89,-.38,.69),(s*.91,-.43,.59),(s*.84,-.445,.5),(s*.92,-.45,.42)],.025,heart)
    # На ткани у поставщика вышит знак портовой мастерской.
    for sign in (-1,1):
        def stitch(coords):
            pipe([(x,sign*.434*cos(a),.456+.434*sin(a)) for x,a in coords],.012,teal,5)
        stitch([(.043*cos(i*tau/12),.45+.112*sin(i*tau/12)) for i in range(13)])
        stitch([(0,.36),(0,.22),(0,.06),(0,-.08),(0,-.22),(0,-.32)])
        stitch([(-.128,.168),(.128,.168)])
        stitch([(-.156,-.077),(-.13,-.204),(-.073,-.293),(0,-.32),(.073,-.293),(.13,-.204),(.156,-.077)])
        for k in (-1,1):
            stitch([(.108*k,-.121),(.156*k,-.077),(.175*k,-.2)])
    for x in (-1.396,1.396):
        rim=profile(x,.432)
        pipe(rim+[rim[0]],.008,teal,4)


def sled():
    for s in (-1,1):
        y=s*.53
        block(-.19,y,0,2.99,.145,.145,heart)
        pipe([(1.23,y,.068),(1.49,y,.109),(1.68,y,.266),(1.73,y,.43)],.081,heart,8)
        pipe([(1.24,y,.02),(1.49,y,.061),(1.71,y,.25),(1.78,y,.4)],.04,iron,6)
        for x in (-1.32,-.28,.94):
            block(x,y,.145,.12,.12,.17,oak)
        block(-.16,y,.274,2.86,.134,.093,heart)
    for j in range(10):
        block(-1.5+.289*j,0,.36,.28,1.42,.088,oak if j%2 else pale)
    for s in (-1,1):
        for x in (-1.45,1.02):
            block(x,s*.64,.405,.1,.11,.44,heart)
            block(x,s*.64,.79,.112,.12,.042,iron)
        block(-.215,s*.68,.55,2.56,.078,.139,oak)
    for k in range(3):
        x=-1.05+.77*k
        block(x,0,.45,.72,1.08,.42,('c2a575','a78455','cbae7a')[k],.053)
        for y in (-.32,.32):
            pipe([(x-.353,y,.51),(x-.36,y,.828),(x-.3,y,.882),(x+.3,y,.882),(x+.36,y,.828),(x+.353,y,.51)],.021,hemp)
    pipe([(1.69,-.52,.38),(1.86,-.265,.28),(1.92,0,.25),(1.86,.265,.28),(1.69,.52,.38)],.03,hemp)


def bolts():
    # Торцы мотков, кромки, поясные ленты и свободные концы на перекладине.
    block(0,0,0,1.64,.92,.11,heart)
    for x in (-.765,.765):
        block(x,.35,.1,.085,.09,1.45,oak)
    pipe([(-.85,.35,1.46),(.85,.35,1.46)],.042,heart)
    for j,col in enumerate(('994538','40647d','789062','b68b49')):
        x=-.54+j*.36
        h=1.1+.13*sin(3.2*j+1)
        pipe([(x,-.15,.105),(x,-.15,h)],.166,col,16)
        pipe([(x,-.15,h),(x,-.15,h+.01)],.13,'d1ac7c',16)
        pipe([(x,-.15,h+.01),(x,-.15,h+.033)],.049,heart,12)
        for z in (.19,h-.12):
            pipe([(x,-.15,z),(x,-.15,z+.035)],.168,hemp,16)
        block(x,.313,.68,.32,.035,.812,col)
        block(x,.295,.73,.318,.04,.027,chalk)
        block(x,.292,1.396,.316,.044,.022,hemp)


def rack():
    # Навесная парусная полка, лицевая сторона смотрит в сторону -Y.
    block(0,0,0,3.54,.56,.091,heart)
    for x in (-1.54,1.54):
        block(x,.205,-.48,.13,.115,1.46,oak)
        pipe([(x,.22,-.43),(x,-.21,0)],.05,heart)
        block(x,.19,.87,.151,.137,.063,copper)
    for x in (-.94,1.08):
        for j in range(3):
            block(x,.011,.094+.138*j,1.1-.064*j,.476,.135,(chalk,teal,'c3ac86')[j],.033)
            block(x-.19,-.224,.102+.138*j,.06,.025,.113,hemp)
    for i,col in enumerate((madder,teal,hemp,oak)):
        x=-.313+.216*i
        pipe([(x,0,.097),(x,0,.58+i*.06)],.098,col,12)
        pipe([(x,0,.58+i*.06),(x,0,.59+i*.06)],.058,heart,12)
    block(0,.202,.826,3.3,.082,.069,oak)
    for x in (-1.67,-1.34,1.42,1.65):
        pipe([(x,-.282,.039),(x,-.282,-.106)],.023,copper)
        pipe([(x+.094*cos(i*tau/16),-.31,-.34+.236*sin(i*tau/16)) for i in range(17)],.034,hemp)


def timber(image):
    # Волокна с местными завихрениями вокруг сучков. Смещение UV на каждой доске.
    noise=Random(814)
    pixels=[]
    for row in range(256):
        y=row/256
        for column in range(512):
            x=column/512
            q=y+.007*sin(tau*(2*x+3*y))+.004*cos(tau*(4*x-y))
            rings=0
            for i,j in [(.22,.32),(.72,.76),(.61,.13)]:
                dx=(x-i)*10
                dy=(y-j)*17
                d=dx**2+dy**2
                q+=.062*dy*exp(-d)
                rings+=.21*cos(19*d)*exp(-d)+.52*exp(-15*d)
            p=.846+.068*cos(tau*(q*24+.27*sin(tau*(q*10+x))))+.041*cos(tau*(q*84+x))
            p+=.05*sin(tau*(q*7-x))-.042*cos(tau*(q*60+2*x))-rings
            p=min(1,max(.16,p+noise.uniform(-.064,.064)))
            if .56<y<.723:
                p=.883+.036*cos(tau*x*168)*sin(tau*y*69)+.032*sin(tau*y*48)+.018*cos(tau*x*22)
            if y>.73:
                twist=tau*(54*x-3*(y-.773)/.204)
                p=.7+.22*cos(twist)+.046*sin(6*twist)+noise.uniform(-.031,.031)
            pixels.extend((p,p,p,1))
    image.pixels.foreach_set(pixels)
    image.pack()


def build():
    assert bpy.context.mode=='OBJECT'
    current=bpy.context.window.scene
    scene=bpy.data.scenes.new('Штормберг · верфь')
    image=bpy.data.images.new('HarborOak',512,256,alpha=False)
    mat=bpy.data.materials.new('HarborOak')
    try:
        bpy.context.window.scene=scene
        timber(image)
        mat.use_nodes=True
        nodes=mat.node_tree.nodes
        links=mat.node_tree.links
        bs=nodes.get('Principled BSDF')
        bs.inputs['Roughness'].default_value=.79
        tex=nodes.new('ShaderNodeTexImage')
        tex.image=image
        color=nodes.new('ShaderNodeVertexColor')
        color.layer_name='Pigment'
        mix=nodes.new('ShaderNodeMixRGB')
        mix.blend_type='MULTIPLY'
        mix.inputs[0].default_value=1
        links.new(tex.outputs['Color'],mix.inputs[1])
        links.new(color.outputs['Color'],mix.inputs[2])
        links.new(mix.outputs[0],bs.inputs['Base Color'])
        for key in ('deck','boat','sled','canvas','coil','bolts','rack'):
            if key=='deck': deck()
            elif key=='boat': hull()
            elif key=='sled': sled()
            elif key=='canvas': canvas()
            elif key=='coil': coil()
            elif key=='bolts': bolts()
            else: rack()
            mesh=bpy.data.meshes.new('Harbor-'+key)
            obj=bpy.data.objects.new('Harbor-'+key,mesh)
            scene.collection.objects.link(obj)
            mesh.from_pydata(V,[],F)
            mesh.update()
            assert not mesh.validate(), key
            attr=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='POINT')
            attr.data.foreach_set('color',[v for color in C for v in color])
            mesh.uv_layers.new(name='Fibre').data.foreach_set('uv',U)
            mesh.materials.append(mat)
            bpy.context.view_layer.objects.active=obj
            obj.select_set(True)
            bpy.context.view_layer.update()
            print(key,len(mesh.loop_triangles),tuple(round(v,3) for v in obj.dimensions))
            bpy.ops.export_scene.gltf(filepath=HARBOR_DIR+'/'+key+'.glb', export_format='GLB',
                use_selection=True,use_active_scene=True,export_animations=False,
                export_cameras=False,export_lights=False,export_vertex_color='ACTIVE',
                export_yup=True,export_extras=False)
            obj.select_set(False)
            V.clear()
            F.clear()
            C.clear()
            U.clear()
    finally:
        bpy.context.window.scene=current
        for obj in list(scene.objects):
            mesh=obj.data
            bpy.data.objects.remove(obj,do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        bpy.data.materials.remove(mat)
        bpy.data.images.remove(image)


build()
