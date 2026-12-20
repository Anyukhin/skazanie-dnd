"""Крепость портовой стражи. Запускать через Blender MCP с каталогом CITADEL_DIR.
Оси в Blender: X вдоль стены, вход со стороны -Y. В glTF вход смотрит на +Z.
"""
import bpy
import random
from math import sin, cos, pi, tau
from mathutils import Vector

out = CITADEL_DIR
assert bpy.context.mode == 'OBJECT'
rng = random.Random(12701)
stone, ashlar, cream = 'c8bca9', 'a29484', 'eddbbe'
dark, mortar, base = '423738', '766659', '887665'
tile, lapis, copper = '244461', '24575d', 'a14332'
wood, bronze, gold = '633625', 'a46c32', 'ebba56'
ocean, silk, shade, lamp = '116373', 'a42828', '142735', 'f7bb55'
V, F, C, M, U = [], [], [], [], []


def linear(code):
    return [((int(code[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4)]


def face(points, color, factor=1):
    corners = [Vector(p) for p in points]
    normal = (corners[1]-corners[0]).cross(corners[-1]-corners[0]).normalized()
    if not normal.length:
        return
    F.append(tuple(range(len(V),len(V)+len(points))))
    V.extend(corners)
    material = int(color in (stone,ashlar,cream,base))
    M.append(material)
    light = factor * (.75 if normal.z < -.5 else 1)
    C.extend([(*[min(1,x*light) for x in linear(color)],1)]*len(points))
    tangent = Vector((-normal.y,normal.x,0)).normalized()
    for p in corners:
        U.extend((p.x/4,p.y/2) if abs(normal.z)>.85 else (p.dot(tangent)/4,p.z/2))


def loft(low, high, color, cap=True):
    if cap:
        face(low[::-1],color,.76)
        face(high,color,1.08)
    for i in range(len(low)):
        face([low[i-1],low[i],high[i],high[i-1]],color)


def rect(x,y,z,w,d,a=0):
    return [(x+u*cos(a)-v*sin(a),y+u*sin(a)+v*cos(a),z)
            for u,v in ((-w/2,-d/2),(w/2,-d/2),(w/2,d/2),(-w/2,d/2))]


def block(x,y,z,w,d,h,c,a=0):
    loft(rect(x,y,z,w,d,a),rect(x,y,z+h,w,d,a),c)


def circle(x,y,z,r,n):
    return [(x+r*cos((j+.5)*tau/n),y+r*sin((j+.5)*tau/n),z) for j in range(n)]


def drum(x,y,z,r,h,c,top=None,n=12):
    loft(circle(x,y,z,r,n),circle(x,y,z+h,r if top is None else top,n),c)


def flag(x,y,z,size=1):
    drum(x,y,z,.063*size,3.8*size,bronze,n=6)
    drum(x,y,z+3.75*size,.13*size,.36*size,gold,.013,6)
    def p(i,v):
        t=i/8
        return (x+size*(3.28*t-.68*t**4*(1-abs(v*2-1))),
                y+size*(.32*sin(t*7)+t*.29),
                z+size*(3.65-1.42*v-.15*sin(t*5)-.38*t))
    for i in range(8):
        for j in range(4):
            q=[p(i,j*.25),p(i+1,j*.25),p(i+1,(j+1)*.25),p(i,(j+1)*.25)]
            color = gold if i==0 or i==3 else silk
            face(q,color)
            face(q[::-1],color)


def window(x,y,z,w,h,a=0,lit=False):
    # Рельефные откосы, арочная фрамуга и переплёт.
    def local(u,v,t):
        return (x+u*cos(a)+v*sin(a),y+u*sin(a)-v*cos(a),z+t)
    def bar(u,v,t,width,depth,height,color):
        block(*local(u,v,t), width,depth,height,color,a)
    def pane(width,height,depth,color):
        pts=[local(-width/2,depth,0),local(width/2,depth,0)]
        for i in range(7):
            pts.append(local(cos(i*pi/6)*width/2,depth,height-width*.5+sin(i*pi/6)*width*.5))
        face(pts,color)
    pane(w+.28,h+.18,.034,cream)
    pane(w,h,.072,dark)
    pane(.74*w,h-.18,.10,lamp if lit else shade)
    for sign in (-1,1):
        bar(sign*(w/2+.065),.092,0,.135,.185,h-w/2,ashlar)
    bar(0,.14,-.12,w+.54,.47,.19,cream)
    if w>.63:
        bar(0,.117,0,.074,.07,h-.12,bronze)
        bar(0,.117,h*.57,w,.07,.085,bronze)


def cone(x,y,z,r,h,c):
    drum(x,y,z-.19,r,.23,wood,r*1.04)
    for i in range(7):
        low, high = i/7,(i+1)/7
        drum(x,y,z+low*h,r*(1.06-low),h/7,c,max(.08,r*(1.005-high)))
    drum(x,y,z+h-.21,.17,.55,gold,.106,8)


def tower(x,y,r,z,bottom,roof=None,peak=0,pennant=False):
    if bottom<0:
        drum(x,y,bottom,r*.99,1.1-bottom,base,r*.95)
        drum(x,y,1.1,r*.97,.28,cream,r*.89)
        drum(x,y,z*.54,r*.91,.22,cream)
    start=max(1.38,bottom)
    drum(x,y,start,r*.87,z-start,stone)
    drum(x,y,z-1.2,r*.89,.35,ashlar,r)
    drum(x,y,z-.85,r,.85,stone)
    drum(x,y,z-.14,r*1.01,.18,cream)
    for i in range(12):
        a = i*tau/12
        def at(d):
            return x+sin(a)*d,y-cos(a)*d
        block(*at(.886*r),z-1.63,.32,.5,.69,ashlar,a)
        if i%2==0 and z-4.58>start:
            window(*at(.87*r*cos(pi/12)),z-4.58,.51,2.25,a,i%4==0)
            if z>=12 and bottom<0:
                window(*at(.87*r*cos(pi/12)),z*.54-2.85,.41,1.73,a)
        if not roof:
            block(*at(.862*r),z,.265*r,.21*r,.93,stone,a)
            block(*at(.862*r),z+.93,.285*r,.23*r,.14,cream,a)
    if roof:
        cone(x,y,z+.04,r,peak,roof)
    if pennant:
        flag(x,y,z+peak if roof else z,1.12)


def merlons(x,y,z,w,depth=.68):
    count = max(1,round(w/1.82))
    for i in range(count):
        u=x+w*((i+.5)/count-.5)
        block(u,y,z,.57*w/count,depth,.89,stone)
        block(u,y,z+.89,.60*w/count,depth+.07,.14,cream)


def wall():
    block(0,0,-5,10,1.99,5.85,base)
    block(0,0,.85,10,1.76,4.52,stone)
    block(0,0,5.37,10,2,.61,ashlar)
    block(0,0,5.98,10,2,.18,cream)
    merlons(0,-.61,6.16,10)
    for x in (-4,-2,0,2,4):
        block(x,-.88,4.62,.31,.23,.77,ashlar)
    for x in (-2.9,2.9):
        block(x,-.89,2.73,.19,.04,1.39,shade)


def arc(r,spring,depth,ceiling,segments=16):
    # Настоящий сквозной свод, под которым нет пола и коллизии.
    for i in range(segments):
        a,b=i*pi/segments,(i+1)*pi/segments
        def p(angle,d,y):
            return (d*cos(angle),y,spring+sin(angle)*d)
        for side in (-1,1):
            y=side*depth/2
            front=[p(b,r,y),p(a,r,y),(r*cos(a),y,ceiling),(r*cos(b),y,ceiling)]
            face(front if side<0 else front[::-1],stone)
            y+=side*.22
            stones=[p(b-.008,r,y),p(a+.008,r,y),p(a+.008,r+.56,y),p(b-.008,r+.56,y)]
            face(stones if side<0 else stones[::-1],cream if i%3 else ashlar)
            for j in range(4):
                f=[stones[j],stones[j-1],(stones[j-1][0],side*depth/2,stones[j-1][2]),
                   (stones[j][0],side*depth/2,stones[j][2])]
                face(f if side<0 else f[::-1],ashlar)
        face([p(a,r,-depth/2),p(b,r,-depth/2),p(b,r,depth/2),p(a,r,depth/2)],ashlar)


def banner(x,y,z,w,h):
    def stripe(a,b,c):
        face([(x+a,y,z),(x+a,y,z-h*.8),(x+(a+b)*.5,y,z-h),
              (x+b,y,z-h*.8),(x+b,y,z)],c)
    stripe(-w/2,w/2,ocean)
    block(x,y-.05,z,w+.5,.17,.15,bronze)
    for sign in (-1,1):
        block(x+sign*w*.43,y-.03,z-h*.8,.072,.054,h*.8,gold)
    # Золотой якорь портовой стражи.
    block(x,y-.065,z-h*.69,.105,.065,h*.52,gold)
    block(x,y-.065,z-h*.35,w*.52,.065,.09,gold)
    for sign in (-1,1):
        points=[(x,y-.095,z-h*.72),(x+sign*w*.32,y-.095,z-h*.58),
                (x+sign*w*.32,y-.095,z-h*.51),(x,y-.095,z-h*.66)]
        face(points if sign>0 else points[::-1],gold)


def lantern(x,y,z):
    block(x,y,z,.33,.51,.22,dark)
    drum(x,y-.22,z+.19,.28,.16,bronze,.33,6)
    drum(x,y-.22,z+.35,.24,.63,lamp,n=6)
    drum(x,y-.22,z+.98,.35,.32,bronze,.069,6)
    for i in range(4):
        a=i*pi/2
        block(x+.22*cos(a),y-.22+.22*sin(a),z+.34,.06,.06,.68,dark)


def gateway():
    for s in (-1,1):
        block(s*7,0,-1.5,6,5.5,12.76,stone)
        tower(s*6.92,0,3.04,13.4,11.19,tile,5.6)
        for sy in (-1,1):
            block(s*4.29,sy*2.85,-1.5,.58,.35,7.5,cream)
            block(s*4.42,sy*2.85,5.74,.84,.47,.32,ashlar)
        banner(s*6.92,-2.91,10.6,1.88,4.12)
        lantern(s*5.13,-2.95,3.54)
        lantern(s*8.95,-2.95,3.54)
        for yy in (-2.79,2.79):
            block(s*8.35,yy,-1.5,1.02,.37,4.6,ashlar)
            block(s*8.35,yy,3.1,1.16,.41,.25,cream)
    arc(4,6,5.5,11.26)
    block(0,0,11.26,12,5.93,.36,cream)
    for y in (-2.6,2.6):
        merlons(0,y,11.62,10)
    for y in (-2.91,2.91):
        block(0,y,10.35,2.5,.34,.81,ashlar)
        block(0,y,10.47,2.21,.38,.55,ocean)
        for i in range(5):
            block((i-2)*.39,y*1.068,10.56,.19,.06,.31,gold)
    for s in (-1,1):
        for x in (5.91,8.14):
            window(s*x,2.75,7.44,.72,2.33,pi,x<7)
            block(s*x,2.86,5.65,.21,.29,.88,ashlar)
        block(s*7,3.02,6.52,4.91,.73,.35,cream)
        for x in (4.38,9.52):
            block(s*x,2.86,.02,.56,.37,10.43,ashlar)
        for z in (1,4.9):
            block(s*7.02,2.81,z,5.18,.21,.23,cream)
        for x in (4.62,9.43):
            block(s*x,-2.81,5.95,.41,.23,5.29,ashlar)
    flag(0,0,11.62,1.04)


def hall(x,y,z,w,d,h,c):
    for i in range(9):
        u,v=i/9,(i+1)/9
        loft(rect(x,y,z+h*u,w-d*u,d*(1.06-u)),rect(x,y,z+h*v,w-d*v,d*(1.005-v)),c)
    block(x,y,z+h,w-d+.41,.29,.26,bronze)


def keep():
    # На первом этаже оставляем сквозной объём зала и открытый портал.
    for z,w,d,h,c in [(-1.5,31.2,21.6,3.05,base),(1.55,30.8,21.24,.39,cream),
                      (1.94,30,20.8,4.76,stone)]:
        block(0,(d/2+3)/2,z,w,d/2-3,h,c)
        for side in (-1,1):
            block(side*(w/4+4),(-d/2+3)/2,z,w/2-8,d/2+3,h,c)
            block(side*5.1,-d/2+.24,z,5.8,.48,h,c)
    block(0,0,6.7,30,20.8,5.3,stone)
    block(0,0,7,30.4,21.11,.34,cream)
    block(0,0,12,30.8,21.62,.56,ashlar)
    block(0,0,12.56,31,21.87,.24,cream)
    for sign in (-1,1):
        for x in (-10,-7.41,-5,5,7.41,10):
            for z in (3.17,8.28):
                window(x,sign*10.4,z,1.17,2.95,pi if sign>0 else 0,x!=5)
        for y in (-5.53,-2.76,0,2.76,5.53):
            for z in (3.17,8.28):
                window(sign*15,y,z,1.04,2.88,sign*pi/2,z>6)
            block(sign*15.25,y,11.49,.62,.44,.74,ashlar)
        merlons(0,sign*10.46,12.8,24)
        for i in range(8):
            block(sign*15,1.81*i-6.3,12.8,.89,1.14,1.05,stone)
        tower(sign*13.53,-9.6,3.13,16.3,-1.5,lapis,7.7,True)
        tower(sign*13.22,8.94,3.53,18.55,-1.5,tile,8.55)
    # Верхний караульный зал.
    block(0,1,12.78,22.4,13.4,6.45,stone)
    block(0,1,13.64,22.88,13.92,.34,cream)
    block(0,1,18.94,23,14.1,.44,ashlar)
    for s in (-1,1):
        for i in range(7):
            x=(i-3)*2.98
            window(x,1+s*6.7,14.64,1.38,3.23,pi if s>0 else 0,i%3!=0)
            block(x,1+s*6.98,18.24,.49,.59,.78,cream)
        for y in (-3.72,-1.14,1.44,4.02,6.6):
            window(s*11.2,y,14.64,1.34,3.23,s*pi/2,True)
    hall(0,1,19.37,24.45,15.2,6.6,tile)
    # Слуховые окна под фальцевыми двускатными козырьками.
    for x in (-6.2,-3.1,0,3.1,6.2):
        block(x,-4.24,20.05,1.86,3.1,2.08,wood)
        block(x,-5.85,20.24,1.51,.19,1.68,cream)
        window(x,-5.945,20.46,.86,1.24,0,x!=0)
        for s in (-1,1):
            a=(x+s*1.16,-6.18,21.95)
            b=(x+s*1.16,-2.75,21.95)
            c=(x,-2.75,22.99)
            d=(x,-6.18,22.99)
            roof=[a,b,c,d]
            face(roof if s>0 else roof[::-1],lapis)
            face(roof[::-1] if s>0 else roof,wood)
            triangle=[(x,-6.18,21.95),a,d]
            face(triangle if s>0 else triangle[::-1],bronze)
        block(x,-4.4,22.93,.16,3.68,.13,bronze)
    block(9.06,3.64,20.9,1.19,1.53,4.87,ashlar)
    block(9.06,3.64,25.77,1.4,1.71,.23,cream)
    block(9.06,3.64,26,1.12,1.36,.18,dark)
    # Надвратная башня с арочным дубовым порталом.
    block(0,-10.65,6.54,8.5,3.83,8.26,stone)
    block(0,-12.69,-1.5,4.4,.59,1.53,cream)
    for side in (-1,1):
        block(side*3.225,-11.54,-1.5,2.05,2.05,8.04,stone)
    for i in range(20):
        a,b=i*pi/20,(i+1)*pi/20
        top=6.54
        x1,x2=cos(a)*2.2,cos(b)*2.2
        y1,y2=4.12+sin(a)*2.2,4.12+sin(b)*2.2
        face([(x2,-12.565,y2),(x1,-12.565,y1),(x1,-12.565,top),(x2,-12.565,top)],stone)
        face([(x1,-12.565,y1),(x2,-12.565,y2),(x2,-12.25,y2),(x1,-12.25,y1)],ashlar)
    block(0,-10.65,14.8,8.92,4.23,.54,cream)
    for i in range(7):
        block((i-3)*1.25,-12.55,14.18,.35,.44,.69,ashlar)
    for i in range(15):
        a,b=i*pi/15,(i+1)*pi/15
        def arch(t,r):
            return (cos(t)*r,-12.84,4.12+sin(t)*r)
        face([arch(b,2.22),arch(a,2.22),arch(a,2.76),arch(b,2.76)],cream if i%2 else ashlar)
    for sign in (-1,1):
        block(sign*2.49,-12.7,-1.5,.54,.56,5.62,cream)
        block(sign*2.49,-12.76,3.9,.76,.44,.27,ashlar)
        block(sign*3.65,-12.54,-1.5,.68,.78,13.7,ashlar)
        banner(sign*2.76,-12.89,13.6,1.42,5.37)
        lantern(sign*3.58,-12.91,3.46)
        window(sign*.72,-12.565,9.39,.83,3.41,0,True)
    # Морская роза на перемычке.
    for i in range(8):
        def spoke(a,r):
            return (sin(a)*r,-12.81,8.04+cos(a)*r)
        a=i*tau/8
        face([spoke(a,.95 if i%2==0 else .7),spoke(a-pi/4,.24),spoke(a+pi/4,.24)],gold)
    block(0,-12.78,7.88,.32,.13,.32,bronze)
    hall(0,-10.45,15.39,9.47,5.14,3.64,copper)
    # Асимметричная сигнальная башня и меньшая дозорная.
    tower(-5.1,3.68,4.43,30.1,18.6,lapis,7.44,True)
    tower(6.23,4.78,2.72,25.77,18.55,copper,5.7,True)


def leaf(sign):
    # Начало координат каждой створки лежит на оси её петель.
    for i in range(10):
        a,b=i*.22,(i+1)*.22
        x1,x2=sorted((-sign*a,-sign*b))
        h1=4.12+(max(0,2.2**2-(x1+sign*2.2)**2))**.5
        h2=4.12+(max(0,2.2**2-(x2+sign*2.2)**2))**.5
        low=rect((x1+x2)/2,0,.03,.22,.19)
        high=[(x,y,h1 if x<(x1+x2)/2 else h2) for x,y,z in low]
        loft(low,high,wood if i%2 else '794329')
    for s in (-1,1):
        for row in (.57,2.84,4.07):
            block(-sign*1.1,s*.112,row,2.16,.061,.145,dark)
            for i in range(4):
                block(-sign*(i*.53+.21),s*.153,row+.028,.08,.063,.08,gold)
        block(-sign*1.73,s*.132,1.71,.19,.16,.41,gold)
        block(-sign*2.14,s*.103,.04,.10,.045,6.22,dark)


def room(key):
    if key=='HallCeiling':
        # Перекрытие видно снизу. Поперечные балки заходят в верхнюю обвязку.
        block(0,-5,6.53,15.7,15.7,.12,wood)
        for i in range(24):
            block(-7.36+i*.64,-5,6.47,.626,15.58,.075,
                  ('985637','a46039','995936','94522f')[i%4])
        for i in range(5):
            y=-5+(i-2)*3.49
            block(0,y,6.08,15.74,.32,.39,wood)
            block(0,y,6.38,15.74,.47,.12,'8c5032')
            for s in (-1,1):
                block(s*6.86,y,6.05,.17,.36,.33,bronze)
                block(s*7.11,y,5.92,.74,.47,.16,wood)
        for x in (-3.82,0,3.82):
            block(x,-5,6.13,.23,15.5,.27,'74402b')
        return
    if key=='HallFloor':
        block(0,-4.7,-.35,16,15.4,.39,ashlar)
        block(0,-12.7,-.34,4.4,.6,.38,cream)
        for s in (-1,1):
            block(6.88*s,-5,.04,.1,13.87,.008,bronze)
            block(0,-5+6.88*s,.04,13.66,.1,.008,bronze)
        return
    if key=='HallFront':
        for s in (-1,1):
            block(s*5.1,-12.7,-.31,5.8,.6,6.9,stone)
            block(s*2.43,-12.37,.04,.46,.31,4.18,cream)
        block(0,-12.7,6.59,16,.66,.08,wood)
        for i in range(20):
            a,b=i*pi/20,(i+1)*pi/20
            x1,x2=cos(a)*2.2,cos(b)*2.2
            y1,y2=4.12+sin(a)*2.2,4.12+sin(b)*2.2
            face([(x1,-12.4,y1),(x2,-12.4,y2),(x2,-12.4,6.59),(x1,-12.4,6.59)],stone)
            face([(x2,-13,y2),(x1,-13,y1),(x1,-13,6.59),(x2,-13,6.59)],stone)
            face([(x1,-13,y1),(x2,-13,y2),(x2,-12.4,y2),(x1,-12.4,y1)],ashlar)
        return
    # Единая раскладка аркад вдоль трёх дальних стен.
    a={'HallWest':pi/2,'HallEast':-pi/2,'HallBack':0}[key]
    def local(u,d):
        return u*cos(a)-d*sin(a),-5+u*sin(a)+d*cos(a)
    block(*local(0,7.7),-.31,16,.6,6.9,stone,a)
    trim = 16 if key=='HallBack' else 15.18
    for z,h,d,c in ((.04,.47,.77,ashlar),(.51,.12,.85,cream),(5.87,.26,.85,cream),(6.13,.54,.72,wood)):
        block(*local(0,7.7),z,trim,d,h,c,a)
    for i in range(5):
        u=(i-2)*3.54
        block(*local(u,7.35),.61,.42,.42,5.26,ashlar,a)
        block(*local(u,7.35),5.41,.63,.54,.39,cream,a)
        if i<4:
            window(*local(u+1.77,7.4),2.22,1.07,2.87,a,True)
    if key=='HallBack':
        for s in (-1,1):
            banner(s*3.54,2.03,5.27,1.36,3.05)


def materials():
    result=[]
    for index,name in enumerate(('Harbour · Patina','Harbour · Limestone')):
        mat=bpy.data.materials.new(name)
        result.append(mat)
        mat.use_nodes=True
        mat.use_backface_culling=True
        nodes=mat.node_tree.nodes
        links=mat.node_tree.links
        bs=nodes.get('Principled BSDF')
        bs.inputs['Roughness'].default_value=.86
        vc=nodes.new('ShaderNodeVertexColor')
        vc.layer_name='Pigment'
        vc.location=(-640,-85)
        if not index:
            links.new(vc.outputs['Color'],bs.inputs['Base Color'])
            continue
        # Бесшовная кладка из четырёх рядов с перевязкой и светлой фаской.
        image=bpy.data.images.new('Harbour · Limestone',256,128,alpha=False)
        pixels=[]
        noise=random.Random(741)
        for y in range(128):
            for x in range(256):
                j=y//32
                u=(x+32*(j%2))%64
                i=((x+32*(j%2))//64)%4
                v=y%32
                f=.83+.11*sin(2.1*i+7.61*j)+noise.uniform(-.072,.072)
                if v<=1 or u<=1:
                    f=.48+noise.random()*.09
                elif v>=30 or u==2:
                    f=.98
                elif v==2:
                    f*=.68
                pixels.extend((f,f,f,1))
        image.pixels.foreach_set(pixels)
        image.pack()
        tex=nodes.new('ShaderNodeTexImage')
        tex.image=image
        tex.location=(-640,320)
        mix=nodes.new('ShaderNodeMixRGB')
        mix.blend_type='MULTIPLY'
        mix.inputs[0].default_value=1
        mix.location=(-270,120)
        links.new(tex.outputs['Color'],mix.inputs[1])
        links.new(vc.outputs['Color'],mix.inputs[2])
        links.new(mix.outputs[0],bs.inputs['Base Color'])
    return result,image


def build():
    previous=bpy.context.window.scene
    scene=bpy.data.scenes.new('Штормберг · портовая стража')
    mats,image=materials()
    try:
        bpy.context.window.scene=scene
        def part(key,location=(0,0,0)):
            mesh=bpy.data.meshes.new(key)
            mesh.from_pydata(V,[],F)
            mesh.update()
            assert not mesh.validate(), key
            attr=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='POINT')
            attr.data.foreach_set('color',[v for color in C for v in color])
            uv=mesh.uv_layers.new(name='Courses')
            uv.data.foreach_set('uv',U)
            for mat in mats:
                mesh.materials.append(mat)
            mesh.polygons.foreach_set('material_index',M)
            obj=bpy.data.objects.new(key,mesh)
            scene.collection.objects.link(obj)
            bpy.context.view_layer.objects.active=obj
            obj.location=location
            obj.select_set(True)
            bpy.context.view_layer.update()
            print(key,len(mesh.loop_triangles),tuple(round(v,2) for v in obj.dimensions))
            V.clear()
            F.clear()
            M.clear()
            U.clear()
            C.clear()
        for key in ('gate','wall','tower','keep'):
            if key=='gate':
                gateway()
            elif key=='wall':
                wall()
            elif key=='tower':
                tower(0,0,3.7,10.25,-5,tile,4.4)
            else:
                keep()
            part(key)
            if key=='keep':
                for sign,name in [(-1,'DoorLeft'),(1,'DoorRight')]:
                    leaf(sign)
                    part(name,(sign*2.2,-12.39,0))
                for name in ('HallFloor','HallCeiling','HallFront','HallBack','HallWest','HallEast'):
                    room(name)
                    part(name)
            bpy.ops.export_scene.gltf(filepath=out+'/'+key+'.glb', export_format='GLB',
                use_selection=True,use_active_scene=True,export_animations=False,
                export_cameras=False,export_lights=False,export_vertex_color='ACTIVE',
                export_yup=True,export_extras=False)
            for obj in scene.objects:
                obj.select_set(False)
    finally:
        bpy.context.window.scene=previous
        for obj in list(scene.objects):
            mesh=obj.data
            bpy.data.objects.remove(obj,do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        for mat in mats:
            bpy.data.materials.remove(mat)
        bpy.data.images.remove(image)


build()
