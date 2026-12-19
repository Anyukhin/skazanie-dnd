# Мастерская обоза. Выполнить в Blender MCP, задать CARAVAN_DIR.
import bpy
from math import sin, cos, pi
from mathutils import Vector


dst=CARAVAN_DIR
old=bpy.context.window.scene
scene=bpy.data.scenes.new("Обоз Асстохана")
bpy.context.window.scene=scene
scene.frame_start=1
scene.frame_end=25
scene.render.fps=24
material=bpy.data.materials.new('Caravan Dye')
material.use_nodes=True
nodes=material.node_tree.nodes
shader=nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value=.82
color=nodes.new('ShaderNodeVertexColor')
color.layer_name='Dye'
material.node_tree.links.new(color.outputs[0],shader.inputs[0])
tau=pi*2
wood='93502a'
oak='bc793e'
edge='d39a55'
iron='39383b'
brass='d6a64f'
hide='824125'
dark='392126'
flax='e6c690'
red='a33924'
teal='21716e'
black='180f17'
white='efdcb4'
def pos(p):
    x,y,z=p
    return Vector((x,-z,y))

def Part(name,center=(0,0,0),parent=None):
    self={}
    self['v']=[]; self['f']=[]; self['c']=[]
    self['center']=Vector(center)
    self['mesh']=bpy.data.meshes.new(name)
    self['o']=bpy.data.objects.new(name,self['mesh'])
    scene.collection.objects.link(self['o'])
    self['o'].parent=parent['o'] if parent else None
    self['o'].location=pos(self['center']-(parent['center'] if parent else Vector((0,0,0))))
    parts.append(self)
    return self
def finish(self):
    self['mesh'].from_pydata(self['v'],[],self['f'])
    self['mesh'].materials.append(material)
    layer=self['mesh'].color_attributes.new(name='Dye',type='BYTE_COLOR',domain='POINT')
    for d,c in zip(layer.data,self['c']): d.color_srgb=c
    self['mesh'].update()
def loft(self,rings,col,cap=True):
    n=len(rings[0]); first=len(self['v'])
    for j,ring in enumerate(rings):
        base=len(self['v'])
        c=col if isinstance(col,str) else col[j]
        tint=tuple(i/255 for i in [int(c[k:k+2],16) for k in (0,2,4)])+(1,)
        for p in ring:
            self['v'].append(pos(Vector(p)-self['center'])); self['c'].append(tint)
        if j:
            for i in range(n):
                a=base+i; b=base+(i+1)%n
                self['f'].append((a-n,b-n,b,a))
    if cap:
        self['f'].extend((tuple(reversed(range(first,first+n))),tuple(range(base,base+n))))
def profile(self,sections,c,n=12):
    loft(self,[[(x+rx*cos(t*tau/n),y+ry*sin(t*tau/n),z) for t in range(n)] for z,x,y,rx,ry in sections],c)
def rod(self,a,b,r,c,r2=None,n=9):
    d=(Vector(b)-Vector(a)).normalized()
    u=d.orthogonal().normalized(); v=d.cross(u)
    loft(self,[[Vector(p)+w*(u*cos(t*tau/n)+v*sin(t*tau/n)) for t in range(n)] for p,w in [(a,r),(b,r if r2 is None else r2)]],c)
def ball(self,p,r,c,n=10):
    x,y,z=p; w,h,l=r
    profile(self,[(z+l*sin(t),x,y,w*cos(t),h*cos(t)) for t in [-1.46,-1,-.48,0,.48,1,1.46]],c,n)
def box(self,p,size,c):
    x,y,z=p; w,h,l=[i*.5 for i in size]
    loft(self,[[(x+a*w,y+b*h,z+i*l) for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]] for i in (-1,1)],c)
def ring(self,p,r,w,depth,c,n=24):
    x,y,z=p
    loft(self,[[(x+i*depth/2,y+j*cos(t*tau/n),z+j*sin(t*tau/n)) for i,j in [(-1,r-w),(1,r-w),(1,r),(-1,r)]] for t in range(n+1)],c,False)
parts=[]
# Упряжь и мерин
body=Part('Gelding')
profile(body,[(-.94,0,1.14,.085,.12),(-.83,0,1.18,.285,.32),(-.59,0,1.175,.365,.4),(-.27,0,1.14,.341,.365),(.08,0,1.11,.37,.398),(.44,0,1.16,.362,.432),(.65,0,1.17,.302,.35),(.78,0,1.2,.135,.21)],['53252a',hide,'994f2b',hide,'a2552b','8d4426',hide,'65312a'],16)
profile(body,[(.22,0,1.36,.129,.19),(.4,0,1.42,.235,.29),(.62,0,1.53,.252,.363),(.78,0,1.64,.211,.32),(.92,0,1.783,.157,.266),(1.04,0,1.88,.117,.164)],hide)
profile(body,[(.2,0,1.56,.04,.05),(.48,0,1.68,.092,.13),(.67,0,1.878,.10,.118),(.88,0,2.01,.082,.11),(1.09,0,2.045,.055,.05)],dark)
for i in range(7):
    z=.33+i*.096; y=1.575+i*.073
    rod(body,(-.048,y+.055,z+.08),(-.24,y-.145,z-.014),.074,dark,.008,6)
head=Part('Brow',(0,1.9,1),body)
profile(head,[(.83,0,1.89,.066,.094),(.97,0,1.89,.175,.201),(1.115,0,1.84,.186,.234),(1.23,0,1.735,.139,.174),(1.365,0,1.597,.136,.136),(1.452,0,1.58,.11,.09)],['673525',hide,'a25a31',hide,'452629','321e23'])
rod(head,(0,2.023,1.147),(0,1.716,1.372),.055,white,.021)
for s in (-1,1):
    rod(head,(s*.092,2.024,.994),(s*.133,2.25,1.048),.066,hide,.011,7)
    rod(head,(s*.096,2.08,1.069),(s*.13,2.211,1.066),.024,dark,.004)
    ball(head,(s*.167,1.926,1.135),(.031,.041,.046),black)
    ball(head,(s*.192,1.94,1.15),(.009,.011,.01),white,6)
    ball(head,(s*.105,1.607,1.426),(.029,.023,.029),black,7)
    rod(head,(s*.128,2.055,.95),(s*.191,1.844,1.087),.019,dark)
    rod(head,(s*.191,1.844,1.087),(s*.134,1.569,1.293),.018,dark)
    ball(head,(s*.189,1.842,1.086),(.02,.037,.036),brass,8)
    rod(body,(s*.321,1.038,.588),(s*.193,1.757,.534),.067,dark)
    rod(body,(s*.319,1.026,.623),(s*.196,1.757,.567),.026,brass)
    rod(body,(s*.337,1.026,.54),(s*.42,.996,-.999),.025,dark)
    ball(body,(s*.34,1.046,.566),(.058,.059,.059),brass,8)
rod(head,(-.14,1.69,1.26),(.14,1.69,1.26),.032,dark,n=8)
rod(head,(-.125,1.688,1.304),(.125,1.688,1.304),.02,brass,n=8)
tail=Part('Tail',(0,1.42,-.8),body)
profile(tail,[(-1.28,0,.434,.073,.064),(-1.19,0,.646,.098,.239),(-1.114,0,.888,.11,.305),(-1,0,1.193,.103,.25),(-.79,0,1.394,.071,.089)],dark)
def animate(part,axis,fn):
    for frame in range(25):
        part['o'].rotation_euler[axis]=fn[frame]
        part['o'].keyframe_insert(data_path='rotation_euler',frame=frame+1)
animate(head,0,[.051*sin(t*2) for t in (i*tau/24 for i in range(25))])
animate(tail,1,[.125*sin(t) for t in (i*tau/24 for i in range(25))])
for s in (-1,1):
    for fore in (False,True):
        z=.495 if fore else -.6
        x=s*.214
        k=z+(-.035 if fore else -.121)
        leg=Part(('Fore' if fore else 'Hind')+('L' if s<0 else 'R'),(x,1.17,z),body)
        ball(leg,(x,1.022,z),(.164,.337,.215 if fore else .253),hide)
        rod(leg,(x,1.046,z),(x,.548,k),.136,hide,.061)
        shin=Part(leg['o'].name+'Pastern',(x,.548,k),leg)
        ball(shin,(x,.543,k),(.074,.092,.075),hide,8)
        rod(shin,(x,.533,k),(x,.164,z-.042),.061,dark,.044)
        rod(shin,(x,.234,z-.047),(x,.083,z),.052,white if s>0 else dark,.067)
        hoof=Part(leg['o'].name+'Hoof',(x,.112,z),shin)
        rod(hoof,(x,.124,z),(x,.006,z+.016),.072,iron,.092)
        # За шаг корпус проходит 1,52 м. Опорное копыто на земле 7/12 цикла.
        # Во время переноса разгружаем ногу и сгибаем запястье или скакательный сустав.
        phase=(.5 if s<0 else 0)+(.25 if fore else 0)
        for frame in range(25):
            t=(frame/24+phase)%1
            swing=max(0,(t-7/12)*12/5)
            lift=sin(swing*pi)**2
            stride=.44333*cos(swing*pi) if swing else 1.52*(t-7/24)
            bend=(.87 if fore else -.82)*lift
            thigh=stride/1.065-.42*bend
            calf=thigh+bend
            reach=.622*cos(thigh)+(k-z)*sin(thigh)+.436*cos(calf)+(z-k)*sin(calf)
            leg['o'].location.z=reach+.112+lift*.163
            leg['o'].keyframe_insert(data_path='location',frame=frame+1)
            for part,value in [(leg,thigh),(shin,bend),(hoof,-calf)]:
                part['o'].rotation_euler.x=value
                part['o'].keyframe_insert(data_path='rotation_euler',frame=frame+1)

# Дубовые колёса на железном ходу
cart=Part('Wain')
for z in (-.88,.88):
    rod(cart,(-.755,.44,z),(.755,.44,z),.086,iron)
    for s in (-1,1):
        x=s*.712
        wheel=Part('Wheel'+str(len(parts)),(x,.44,z),cart)
        ring(wheel,(x,.44,z),.43,.074,.105,oak)
        ring(wheel,(x,.44,z),.44,.024,.115,iron)
        rod(wheel,(x-.095,.44,z),(x+.095,.44,z),.113,wood)
        rod(wheel,(x+s*.091,.44,z),(x+s*.122,.44,z),.084,brass,.048)
        for i in range(12):
            t=tau*i/12
            rod(wheel,(x,.44,z),(x,.44+.389*cos(t),z+.389*sin(t)),.031,oak,.02,6)
            ball(wheel,(x+s*.054,.44+.385*cos(t),z+.385*sin(t)),(.008,.015,.015),iron,5)
for s in (-1,1):
    box(cart,(s*.411,.557,0),(.115,.12,2.795),dark)
    box(cart,(s*.597,1.14,0),(.105,.075,2.916),edge)
    for i in range(4):
        box(cart,(s*.588,.758+i*.106,0),(.075,.098,2.82),[wood,oak,wood,oak][i])
    for z in (-1.332,-.74,.74,1.332):
        box(cart,(s*.632,.947,z),(.052,.524,.082),dark)
        for y in (.771,1.11):
            ball(cart,(s*.661,y,z),(.018,.021,.021),brass,7)
    for i in range(4):
        box(cart,(0,.758+i*.106,s*1.391),(1.134,.098,.064),[wood,oak,wood,oak][i])
    box(cart,(0,1.145,s*1.389),(1.13,.076,.084),edge)
    rod(cart,(s*.437,.634,1.066),(s*.421,1.008,2.197),.064,wood,.048)
    rod(cart,(s*.42,1.008,2.12),(s*.42,1.011,2.27),.052,iron)
box(cart,(0,.658,0),(1.275,.095,2.803),wood)
def barrel(obj,x,y,z):
    for i,(a,b,r,r2) in enumerate([(0,.34,.279,.319),(.34,.68,.319,.279)]):
        rod(obj,(x,y+a,z),(x,y+b,z),r,oak,r2,14)
    for h in (.06,.19,.49,.62):
        rod(obj,(x,y+h-.024,z),(x,y+h+.024,z),.294+min(h,.68-h)*.11,iron,n=14)
    rod(obj,(x,y+.68,z),(x,y+.696,z),.238,edge,n=14)
def crate(obj,x,y,z,w,h,d):
    box(obj,(x,y+h/2,z),(w,h,d),wood)
    for sign in (-1,1):
        for level in (.04,h-.04):
            box(obj,(x,y+level,z+sign*d/2),(w+.045,.074,.04),oak)
            box(obj,(x+sign*w/2,y+level,z),(.04,.074,d),oak)
        for side in (-1,1):
            box(obj,(x+sign*(w/2-.038),y+h/2,z+side*d/2),(.07,h,.04),edge)
        rod(obj,(x-w*.44,y+.05,z+sign*d/2),(x+w*.44,y+h-.05,z+sign*d/2),.043,oak,n=4)
        box(obj,(x+sign*w*.314,y+h+.007,z),(.047,.021,d),dark)
barrel(cart,-.198,.709,-1.022)
crate(cart,.328,.714,-1.007,.375,.561,.573)
crate(cart,0,.717,.986,.944,.714,.655)
# Полотнище на гнутых дугах с окрашенными кромками
def arch(r,z):
    return [(r*cos(i*pi/16),1.234+1.108*r*sin(i*pi/16),z) for i in range(17)]
for i in range(10):
    a=-.845+i*.17
    c=[teal,flax,flax,flax,flax,flax,flax,flax,flax,teal][i]
    loft(cart,[arch(.641,a),arch(.655,a+.081),arch(.641,a+.17)],c,False)
    for s in (-1,1):
        box(cart,(s*.627,1.221,a+.085),(.051,.208,.169),teal)
        ball(cart,(s*.656,1.151,a+.081),(.017,.018,.018),brass,6)
for a in (-.85,0,.86):
    arc=arch(.666,a)
    for p,q in zip(arc,arc[1:]): rod(cart,p,q,.021,dark,n=6)
    for s in (-1,1):
        rod(cart,(s*.648,.738,a),(s*.661,1.26,a),.022,dark)
for x,y,c in [(-.242,1.388,red),(.242,1.388,teal),(0,1.701,flax)]:
    rod(cart,(x,y,-.898),(x,y,.853),.171,c,n=12)
    for z in (-.689,.695):
        rod(cart,(x,y,z-.03),(x,y,z+.03),.182,oak,n=12)
    rod(cart,(x,y,-.908),(x,y,-.9),.098,edge,n=12)
camp=Part('TradingPost')
barrel(camp,-.258,0,-.377)
crate(camp,.212,0,.358,.72,.554,.662)
crate(camp,.268,.557,.339,.508,.409,.533)
for z,c in [(-.5,teal),(-.273,red)]:
    rod(camp,(-.577,.795,z),(.082,.795,z),.112,c)
    rod(camp,(-.302,.795,z),(-.254,.795,z),.121,flax)
rod(camp,(.449,0,-.29),(.449,2.432,-.29),.034,oak)
ball(camp,(.449,2.46,-.29),(.067,.082,.067),brass)
rod(camp,(.449,2.32,-.351),(.449,2.32,.499),.032,wood)
box(camp,(.449,1.973,.148),(.026,.675,.578),teal)
for s in (-1,1):
    box(camp,(.449,1.969,.148+s*.255),(.034,.696,.029),flax)
    rod(camp,(.423,2.174,.148),(.423,2.013,.148+s*.158),.023,brass)
    rod(camp,(.423,1.852,.148),(.423,2.013,.148+s*.158),.023,brass)
for s in (-1,1):
    rod(camp,(.475,2.174,.148),(.475,2.013,.148+s*.158),.023,brass)
    rod(camp,(.475,1.852,.148),(.475,2.013,.148+s*.158),.023,brass)
for p in parts: finish(p)
scene.frame_set(1)
try:
    bpy.ops.export_scene.gltf(filepath=str(dst+'/caravan.glb'),use_active_scene=True,export_format='GLB',export_vertex_color='ACTIVE',export_animation_mode='SCENE',export_anim_scene_split_object=False,export_force_sampling=True,export_cameras=False,export_lights=False)
finally:
    bpy.context.window.scene=old
    bpy.data.scenes.remove(scene)
    for p in parts:
        if not p['o'].users: bpy.data.objects.remove(p['o'])
        if not p['mesh'].users: bpy.data.meshes.remove(p['mesh'])
    if not material.users: bpy.data.materials.remove(material)
