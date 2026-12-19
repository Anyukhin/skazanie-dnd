"""Авторский северный лес. Выполнять через Blender MCP с заданным TREE_DIR.
Три ступени детализации используют одну высоту, наклон, развилки и палитру.
Изображения коры и веток рисуются внутри Blender и входят в GLB.
"""
import bpy
import random
from math import sin, cos, tau, pi, floor, ceil, atan2, sqrt
from mathutils import Vector

up=Vector((0,0,1))
origin=Vector((0,0,0))
out=TREE_DIR
textures=[]
surfaces=[]
assert bpy.context.mode=='OBJECT'


def radial(a):
    return Vector((cos(a),sin(a),0))


def image(name,w,h,pixels):
    im=bpy.data.images.new(name,w,h,alpha=True)
    textures.append(im)
    im.alpha_mode='STRAIGHT'
    im.pixels.foreach_set(pixels)
    im.pack()
    return im


def surface(name,tex=None,leaf=False):
    m=bpy.data.materials.new(name)
    surfaces.append(m)
    m.use_nodes=True
    m.use_backface_culling=not leaf
    nodes=m.node_tree.nodes
    shader=nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value=.94
    color=nodes.new('ShaderNodeVertexColor')
    color.layer_name='Pigment'
    color.location=(-645,-20)
    if tex is None:
        m.node_tree.links.new(color.outputs['Color'],shader.inputs['Base Color'])
        return m
    mapped=nodes.new('ShaderNodeTexImage')
    mapped.image=tex
    mapped.location=(-645,310)
    mix=nodes.new('ShaderNodeMixRGB')
    mix.blend_type='MULTIPLY'
    mix.inputs[0].default_value=1
    mix.location=(-285,140)
    m.node_tree.links.new(mapped.outputs['Color'],mix.inputs[1])
    m.node_tree.links.new(color.outputs['Color'],mix.inputs[2])
    m.node_tree.links.new(mix.outputs[0],shader.inputs['Base Color'])
    if leaf:
        m.blend_method='CLIP'
        m.alpha_threshold=.32
        clip=nodes.new('ShaderNodeMath')
        clip.operation='GREATER_THAN'
        clip.inputs[1].default_value=.32
        clip.location=(-260,-184)
        m.node_tree.links.new(mapped.outputs['Alpha'],clip.inputs[0])
        m.node_tree.links.new(clip.outputs[0],shader.inputs['Alpha'])
    return m


def bark(species):
    # Контрастные чечевички берёзы и длинные растрескавшиеся пластины коры.
    w,h=128,256
    rand=random.Random(673)
    birch=species=='birch'
    base=(.89,.858,.746) if birch else ((.511,.374,.251) if species=='pine' else (.473,.372,.263))
    pixels=[]
    for j in range(h):
        y=tau*j/h
        for i in range(w):
            x=tau*i/w
            depth=sin(x*15+.8*sin(y*3+x*2)+.43*sin(x*3-y*7))
            if birch:
                level=.92+.046*sin(y*53+sin(x*4))+.034*sin(17*x+sin(y*4))
            else:
                seam=max(0,depth)**6
                level=.97+.115*sin(8*x+y+sin(7*x+y*3))+.09*sin(x*38+sin(2*y))-.53*seam
                level+=.083*sin(16*x+sin(y*6))+.058*sin(23*x-y*5)
                level+=.094*sin(29*x-5*y+.6*cos(9*y))+ .097*cos(17*x+13*y)
            level+=rand.uniform(-.064,.066)
            moss=max(0,sin(3*x+2*y)+.72*sin(8*x-5*y)+.39*sin(y*13+x*21)+rand.uniform(-.45,.45)-1.04)
            color=[v*level for v in base]
            if not birch:
                color[0]*=1-.23*moss
                color[1]*=1+.22*moss
            pixels.extend([max(0,min(1,k)) for k in color]+[1])
    for i in range(166 if birch else 94):
        x,y=rand.randrange(w),rand.randrange(h)
        length=rand.randrange(3,25 if birch else 10)
        width=(rand.randrange(3,9) if i%11==0 else rand.randrange(1,3)) if birch else 1
        shade=rand.uniform(.13,.41) if birch else rand.uniform(.49,.81)
        for k in range(length):
            for j in range(round(width*(.37+.7*sin(pi*k/length)))):
                p=4*(((y+j+round(.81*sin(k*.39)))%h)*w+(x+k)%w)
                for c in range(3):
                    pixels[p+c]*=shade
    return image('Bark '+species,w,h,pixels)


def spray(species):
    # Ветка в квадрате текстуры растёт снизу вверх, от черешка к краю.
    size=256
    rand=random.Random(31416)
    pixels=[.38,.54,.24,0]*size*size
    def mark(x,y,dx,dy,width,c,leaf=False):
        length=max(.001,sqrt(dx*dx+dy*dy))
        for j in range(max(0,floor(min(y,y+dy)-width)),min(size,ceil(max(y,y+dy)+width))):
            for i in range(max(0,floor(min(x,x+dx)-width)),min(size,ceil(max(x,x+dx)+width))):
                t=((i-x)*dx+(j-y)*dy)/(length*length)
                if t<0 or t>1:
                    continue
                side=((i-x)*dy-(j-y)*dx)/length
                bound=width*(sin(pi*t)**.63 if leaf else 1-.68*t)
                if abs(side)>bound:
                    continue
                v=1 if not leaf else (.81+.24*t+(.17 if side>0 else 0))
                p=(j*size+i)*4
                pixels[p:p+4]=[min(.998,k*v) for k in c]+[1]
    pine=species=='pine'
    wood=(.32,.224,.145)
    mark(128,0,0,246,3.8,wood)
    for k in range(15 if pine else 12):
        y=11+k*(14 if pine else 17)
        for side in (-1,1):
            if k%4==0 and side==1 and not pine:
                continue
            reach=(88 if pine else 81)*(.98-.64*(y/220)**2)*rand.uniform(.82,1.08)
            rise=rand.uniform(29,55)
            start=y+side*rand.uniform(0,8)
            mark(128,start,reach*side,rise,2.1,wood)
            for i in range(21 if pine else 9):
                t=(i+1)/(21 if pine else 9)
                x=128+reach*side*t
                v=start+rise*t
                a=(.94 if i%2 else -.56)+rand.uniform(-.46,.46)
                if pine:
                    a+=.36
                    length=rand.uniform(14,31)
                    width=rand.uniform(1.18,2.38)
                    color=(.287,.538,.356)
                else:
                    length=rand.uniform(13,29)
                    width=rand.uniform(4.1,8.35) if species=='oak' else rand.uniform(3.45,7.3)
                    color=(.531,.722,.239) if species=='birch' else (.423,.625,.228)
                x1=side*length*cos(a)
                y1=length*sin(a)
                scale=rand.uniform(.77,1.18)*(.84+.27*t)
                mark(x,v,x1,y1,width,[u*scale for u in color],True)
    for j in range(size):
        for i in range(4):
            for x,y in ((j,i),(i,j),(size-1-i,j),(j,size-1-i)):
                pixels[(y*size+x)*4+3]=0
    return image('Spray '+species,size,size,pixels)


def tree(name,species,variant,level,scene,materials):
    # Координаты основных ветвей не зависят от числа граней.
    seed=7139+variant*2687+len(species)*331
    rng=random.Random(seed)
    jitter=random.Random(seed+1)
    vertices,faces,uvs,colors,indices=[],[],[],[],[]
    pine=species=='pine'
    birch=species=='birch'
    elder=name=='elder'
    full=level==0
    far=level==2
    lean=radial(rng.random()*tau)
    side=up.cross(lean)
    phase=rng.random()*tau
    def add(p):
        vertices.append(tuple(p))
        return len(vertices)-1
    def face(points,uv,c,mat=0):
        faces.append(tuple(points))
        uvs.extend(uv)
        colors.extend([(*c,1)]*len(points))
        indices.append(mat)
    def shade(t):
        return (t,t,t)
    def core(t):
        return up*t+lean*((.028 if pine else .064)*t)+side*(sin(.83*t)*t*.024)
    radius=(.27 if pine else .218 if birch else .357)*(1.36 if elder else 1)
    def limb(path,sides,trunk=False):
        heading=(path[-1][0]-path[0][0]).normalized()
        a=heading.orthogonal().normalized()
        b=heading.cross(a)
        distance=jitter.random()
        old=None
        for j,(center,r) in enumerate(path):
            ring=[]
            for i in range(sides):
                angle=tau*i/sides+.042*sin(j+i*.75)
                off=(a*cos(angle)+b*sin(angle))*r*(1.105 if i%2 else .938)
                if trunk:
                    off.z=0
                ring.append(add(center+off))
            if old:
                end=distance+(center-path[j-1][0]).length/3.6
                for i in range(sides):
                    u=i/sides
                    v=(i+1)/sides
                    m=(i+1)%sides
                    light=(.69 if i%2 else .91)*(.62 if trunk and j==1 else 1)
                    if trunk and j==1:
                        light*=.86
                    if not trunk and birch:
                        light*=.59
                    color=((.53,.47,.36) if birch else (.115,.071,.044)) if far else shade(light)
                    face((old[i],old[m],ring[m],ring[i]),[(u,distance),(v,distance),(v,end),(u,end)],color)
                distance=end
            old=ring
    profile=[(0,1.77),(.53,1.23),(1.22,1),(2.57,.92),(3.74,.83),(4.83,.72),
             (5.8,.61),(6.9,.45),(7.81,.32),(8.83,.18),(9.63,.042)]
    if not full:
        profile=[profile[k] for k in ([0,3,7,10] if far else [0,1,3,5,7,9,10])]
    limb([(core(z),radius*(min(r,1.14) if far else r)) for z,r in profile],12 if full else 4 if far else 7,True)
    if full:
        for i in range(7):
            ray=radial(phase+i*tau/7)
            limb([(core(1.18),radius*.59),(ray*radius*1.42+up*.46,radius*.46),
                  (ray*radius*jitter.uniform(2.6,3.9)+up*.189,.073)],5)
    def fan(start,vector,width,twist,gain,drop):
        # Пространственный изгиб лапы, с подогнутыми концами и вогнутым краем.
        axis=vector.normalized()
        across=up.cross(axis).normalized()
        normal=axis.cross(across)
        cross=across*cos(twist)+normal*sin(twist)
        localUp=axis.cross(cross)
        rows=3 if full else 2
        cols=2 if full else 1
        prev=None
        for i in range(rows+1):
            t=i/rows
            row=[]
            for j in range(cols+1):
                u=2*j/cols-1
                offset=vector*t+cross*(width*u)-up*(drop*t*t)
                offset-=localUp*(abs(u)*width*.28*(.3+t))
                row.append(add(start+offset))
            if prev:
                for j in range(cols):
                    u,v=j/cols,(j+1)/cols
                    value=gain*(.76+.24*t)
                    face((prev[j],prev[j+1],row[j+1],row[j]),[(u,t-1/rows),(v,t-1/rows),(v,t),(u,t)],shade(value),1)
            prev=row
    def mass(center,r,w,h,c):
        mid=[]
        for i in range(6):
            theta=tau*i/6+phase
            p=center+Vector((cos(theta)*r,sin(theta)*w,jitter.uniform(-.26,.27)*h))
            mid.append(add(p))
        low=add(center-up*h*.68)
        tip=add(center+up*h)
        for i in range(6):
            face((mid[i-1],mid[i],tip),[(0,0)]*3,c)
            face((mid[i],mid[i-1],low),[(0,0)]*3,[v*.53 for v in c])

    if pine:
        for i in range(41):
            t=i/40
            z=2.06+7.41*t
            a=phase+i*2.39+rng.uniform(-.17,.17)
            ray=radial(a)
            wing=up.cross(ray)
            length=(2.76-2.21*t)*rng.uniform(.78,1.10)
            start=core(z)
            rise=rng.uniform(-.47,.31)+t*.51
            base=start+ray*length*.45+up*(rise*.39-.12)
            tip=start+ray*length*.89+up*rise
            if far:
                if i in (0,1,2,4,6,9,10,13,16,19,22,25,26,29,33,36,40):
                    extent=length*.755
                    mass(start+ray*length*.346+up*.13,extent,extent,.81+.32*(1-t),(.041,.122,.061))
                continue
            if full or i%2==0:
                limb([(start,.086*(1-t*.54)),(base,.057),(tip,.014)] if full else [(start,.073),(tip,.018)],4 if full else 3)
            for s in (-1,1):
                spread=wing*s*length*.286
                span=length*.44
                fan(start+ray*length*.085,ray*length*.92+spread+up*(rise+.18),span,s*.52,1.08+t*.23,.49)
                fan(base,ray*length*.65+spread*1.38+up*(rise*.57+.38),span*.81,s*.91,1.03+t*.32,.56)
                if full:
                    fan(base,ray*length*.65+spread*.44+up*(rise*.36+.28),span*.63,s*.15,1.27+t*.29,.49)
    else:
        for i in range(12):
            t=i/11
            start=core((3.11 if not birch else 3.74)+t*(5.32 if not birch else 4.81))
            a=phase+i*2.39+rng.uniform(-.26,.24)
            ray=radial(a)
            wing=up.cross(ray)
            length=(1.34 if birch else 2.34)*rng.uniform(.82,1.09)*(1-t*.52)
            rise=(rng.uniform(1.46,2.38) if birch else rng.uniform(1.22,2.07))*(1-.38*t)
            fork=start+ray*length*.49+up*rise*.41+wing*rng.uniform(-.26,.26)
            tip=start+ray*length+up*rise
            thick=radius*(.54-.25*t)
            if far:
                mass(tip.lerp(start,.149)+up*.35,1.33 if birch else 1.89,1.34 if birch else 1.84,
                     1.53 if birch else 1.47,(.19,.284,.053) if birch else (.111,.221,.044))
                continue
            limb([(start,thick),(fork,thick*.68),(tip,.041)],5 if full else 3)
            for s in (-1,0,1):
                direction=radial(a+s*.88)
                elbow=tip if not s else fork.lerp(tip,.53)
                twig=elbow+direction*(.54 if birch else .71)+up*(.44 if not s else .11)
                if full or s:
                    limb([(elbow,.067),(twig,.018)],4 if full else 3)
                for k in range(6 if full else 5):
                    theta=a+k*2.39+s*.92
                    raylet=radial(theta)
                    h=1.38 if k==0 else .65 if k%2 else .02
                    ext=.62 if k==0 else 1.02 if birch else 1.38
                    fall=.85 if birch and k!=0 else .22
                    startleaf=twig.lerp(elbow,.34)
                    lengthScale=1 if full else 1.12
                    fan(startleaf,(raylet*ext+up*h)*lengthScale,(.73 if birch else .91)*lengthScale,
                        (-1 if k%2 else 1)*(.51+.4*(k%3)),.89+.31*t+.09*(k%3),fall)
        if far:
            mass(core(6.23),1.24,1.24,2.38,(.133,.239,.062))
            mass(core(8.09),1.43,1.43,1.73,(.16,.258,.06))
        if not far:
            for i in range(7):
                fan(core(8.42),radial(i*2.39)*1.13+up*1.77,.72,i*.72,1.39,.46 if birch else .23)
    maximum=max(p[2] for p in vertices)
    vertices=[(x,y,z*10/maximum) for x,y,z in vertices]
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    assert not mesh.validate(),name
    for m in materials:
        mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index',indices)
    for f in mesh.polygons:
        f.use_smooth=True
    attrib=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='CORNER')
    attrib.data.foreach_set('color',[v for c in colors for v in c])
    if not far:
        uv=mesh.uv_layers.new(name='Forest')
        uv.data.foreach_set('uv',[v for p in uvs for v in p])
    obj=bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    obj.select_set(True)
    bpy.context.view_layer.update()
    print(name,len(mesh.loop_triangles),tuple(round(v,2) for v in obj.dimensions))
    bpy.ops.export_scene.gltf(filepath=out+'/'+name+'.glb',export_format='GLB',use_selection=True,
        use_active_scene=True,export_animations=False,export_cameras=False,export_lights=False,
        export_vertex_color='ACTIVE',export_yup=True,export_extras=False)
    obj.select_set(False)


def build():
    previous=bpy.context.window.scene
    scene=bpy.data.scenes.new('Северные рощи')
    try:
        bpy.context.window.scene=scene
        far=surface('NorthernFar')
        for species in ('oak','pine','birch'):
            wood=surface('NorthernBark',bark(species))
            leaf=surface('NorthernCrown',spray(species),True)
            for variant in (0,1):
                for level in (0,1):
                    name=species+('-b' if variant else '-a')+('-mid' if level else '')
                    tree(name,species,variant,level,scene,[wood,leaf])
            tree(species+'-far',species,0,2,scene,[far])
            if species=='oak':
                tree('elder',species,2,0,scene,[wood,leaf])
    finally:
        bpy.context.window.scene=previous
        for obj in list(scene.objects):
            mesh=obj.data
            bpy.data.objects.remove(obj,do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        for mat in surfaces:
            bpy.data.materials.remove(mat)
        for im in textures:
            bpy.data.images.remove(im)


build()
