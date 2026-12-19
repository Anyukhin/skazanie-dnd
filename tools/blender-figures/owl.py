# Сова-фамильяр. Перед выполнением в Blender MCP задать SCOUT_DIR
# как абсолютный путь к public/assets/models/scouts. Размеры в сантиметрах.
import bpy
from math import sin, cos, pi
from mathutils import Vector


dst=SCOUT_DIR
old=bpy.context.window.scene
scene=bpy.data.scenes.new("OwlFlight")
bpy.context.window.scene=scene
scene.frame_start=0
scene.frame_end=24
scene.render.fps=40
material=bpy.data.materials.new('Owl Plumage')
material.use_nodes=True
nodes=material.node_tree.nodes
shader=nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value=.82
color=nodes.new('ShaderNodeVertexColor')
color.layer_name='Dye'
material.node_tree.links.new(color.outputs[0],shader.inputs[0])
tau=pi*2
def pos(p):
    x,y,z=p
    return Vector((x*1.0099,-z,y))*.01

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
    for face in self['mesh'].polygons: face.use_smooth=True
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
parts=[]
ink='251b27'
umber='4d2b24'
rust='a25830'
copper='ca8243'
feather='724133'
sand='e4b372'
cream='f6d69d'
milk='fff0cf'
gold='ffac1d'
soot='100e1a'
# Сечение пера — свод с тонкими краями и продольным стержнем.
def plume(obj,a,b,w,c,normal=(0,1,0),stripe='',t=.16,bow=.14):
    d=(Vector(b)-Vector(a)).normalized()
    u=Vector(normal).cross(d).normalized()
    v=d.cross(u)
    rings=[]
    pattern=[(0,.15,c),(.35,.76,c),(.68,1,c),(.88,.81,c),(.97,.41,c),(1,.05,c)]
    if stripe:
        pattern=[(0,.24,c),(.24,.71,c),(.31,.82,stripe),(.38,.88,stripe),(.41,.9,c),
                 (.58,1,c),(.61,1,stripe),(.68,.99,stripe),(.71,.99,c),(.86,.87,c),
                 (.89,.8,stripe),(.946,.62,stripe),(.965,.54,c),(1,.12,c)]
    for f,k,tone in pattern:
        p=Vector(a).lerp(Vector(b),f)+v*bow*sin(f*pi)
        rings.append([p+u*(x*k*w)+v*(y*t*k) for x,y in [(1,0),(.38,.85),(0,1.3),(-.38,.85),(-1,0),(0,-.52)]])
    loft(obj,rings,[tone for f,k,tone in pattern])
def quill(obj,a,b,w,c,stripe):
    plume(obj,a,b,w,c,stripe=stripe,t=.22,bow=.33)
    m=Vector(a).lerp(Vector(b),.47)+Vector((0,.58,0))
    rod(obj,a,m,.09,sand,.063,5)
    rod(obj,m,Vector(a).lerp(Vector(b),.916)+Vector((0,.31,0)),.064,copper,.02,5)
body=Part('Owl')
profile(body,[(-17,0,.7,1.6,1.3),(-13,0,.2,3.8,3.1),(-7,0,-.2,5.1,4.35),
    (0,0,-.18,6.1,5.7),(6,0,-.33,6.3,6.22),(9,0,-.48,5.6,5.57),(13,0,.4,2.1,2.9)],
    [umber,feather,feather,rust,copper,sand,cream],18)
ball(body,(0,-2.14,3.25),(5.72,4.68,8.05),cream,16)
# Шахматный рисунок на спинке и тёмные пестрины на брюшке.
for i in range(5):
    z=6.5-i*3.6
    half=5.1-i*.34
    for j in range(5):
        h=(j-2)*.39
        x=half*h
        y=(5.88-.46*i)*cos(h*1.23)
        plume(body,(x*.91,y-.52,z+2),(x,y-.45,z-4),1.53-i*.092,[feather,rust,umber][(i+j)%3],t=.37,bow=.65)
        plume(body,(x,y-.13,z-.52),(x,y-.41,z-3.23),.37,copper,t=.12,bow=.25)
for s in (-1,1):
    for i in range(3):
        for j in range(4):
            x=s*(1.12+1.52*i)
            z=8.82-3.07*j-.44*i
            y=-2.14-4.68*max(.015,1-(x/5.72)**2-((z-3.25)/8.05)**2)**.5
            plume(body,(x*.87,y+.13,z+.87),(x*1.11,y+.08,z-1.42),.34,feather,(0,-1,0),t=.19,bow=.27)
    # Оперённая голень, три пальца и загнутые коготки.
    ball(body,(s*2.83,-3.92,-4.17),(1.85,1.81,3.53),sand)
    rod(body,(s*2.8,-4.19,-5.7),(s*3,-5.66,-8.47),.69,copper,.47)
    for j in (-1,0,1):
        a=(s*3,-5.66,-8.43)
        b=(s*3+j*.81,-6.27,-9.41+.3*abs(j))
        c=(s*3+j*.89,-5.81,-10.07+.3*abs(j))
        rod(body,a,b,.327,sand,.244,7)
        rod(body,b,c,.242,copper,.215,7)
        rod(body,c,(c[0],-5.06,c[2]+.35),.215,ink,.028,7)
tail=Part('Fan',(0,.8,-10),body)
for i in range(-4,5):
    quill(tail,(.51*i,1.1-.09*abs(i),-10.18),(2.03*i,-.37-.26*abs(i),-26.55+.86*abs(i)),1.71,feather,sand)
# Лицевой диск, надбровья, радужки и чёрный крючок клюва.
head=Part('Mask',(0,2,9),body)
ball(head,(0,2.29,11.02),(7.81,6.83,6.52),feather,20)
for s in (-1,1):
    for i in range(4):
        plume(head,(s*(3.46+.76*i),6.59-.79*i,11.41),(s*(7.34+.48*i),11.72-1.14*i,9.87-i*.26),
            1.16,[rust,feather,umber,feather][i],(0,0,1),t=.43)
    ball(head,(s*3.21,2.29,14.24),(4.62,5.78,3.17),umber,16)
    ball(head,(s*3.14,2.15,14.88),(4.38,5.41,2.97),sand,16)
    ball(head,(s*3.02,2.12,15.48),(3.98,4.82,2.65),milk,16)
    for i in range(12):
        a=pi*(i/11*1.3-.76)
        plume(head,(s*(3.02+2.49*cos(a)),2.12+3.06*sin(a),17.35),
              (s*(3.02+4.37*cos(a)),2.12+5.23*sin(a),15.98),.47,[sand,cream,rust,cream][i%4],(0,0,1),t=.11,bow=.25)
    ball(head,(s*2.98,2.79,17.35),(2.62,2.62,1.22),ink,18)
    ball(head,(s*2.98,2.79,17.94),(2.12,2.18,1.03),gold,18)
    ball(head,(s*2.89,2.83,18.48),(1.46,1.59,.78),soot,16)
    ball(head,(s*2.89-.45,3.52,19.147),(.405,.414,.166),'fffdee',9)
    ball(head,(s*2.89+.44,2.29,19.175),(.146,.146,.114),cream,7)
    for i in range(3):
        plume(head,(s*.32,3.91+i*.8,18.15-i*.47),(s*(6.33-i*.75),6.48+i*.7,15.54),.77,[umber,cream,feather][i],(0,0,1),t=.38,bow=.81)
    plume(head,(s*.18,4,18.11),(s*.88,.24,18.42),.59,cream,(0,0,1),t=.26)
    for i in range(3):
        plume(head,(s*(1.44+1.98*i),7.92-.5*i,13.07),(s*(1.31+1.78*i),8.47-.43*i,10.18),.41,sand,t=.17)
for i in range(-3,4):
    x=1.44*i
    y=9.11-.13*i*i
    plume(head,(x,y-.97,14.61),(x*1.14,y-.27,9.43),.749,
          copper if i%2 else rust,t=.24,bow=.49)
profile(head,[(16.8,0,.32,1.11,1.13),(18.33,0,.46,1.04,1.27),(19.32,0,-.05,.81,1.12),
              (19.57,0,-1.03,.47,.77),(19.68,0,-1.86,.04,.09)],['97562b',copper,umber,ink,soot],12)

def rotate(part,axis,angles):
    for frame,angle in enumerate(angles):
        part['o'].rotation_euler[axis]=angle
        part['o'].keyframe_insert(data_path='rotation_euler',index=axis,frame=frame)
phases=[tau*i/24 for i in range(25)]
for s in (-1,1):
    label='Left' if s<0 else 'Right'
    shoulder=Part(label+'Wing',(s*4,.75,3),body)
    tip=Part(label+'Wrist',(s*23,1.31,5),shoulder)
    # Передняя кромка крыла и широкие второстепенные маховые.
    ball(shoulder,(s*14.15,.84,3.54),(12.48,1.97,5.68),feather,14)
    ball(tip,(s*29.08,1.08,4.36),(8.44,1.47,4.31),rust,12)
    for i in range(9):
        x=4.97+2.42*i
        quill(shoulder,(s*x,.88,.81),(s*(x+1.86+i*.43),-.84-i*.133,-13.21-2.37*sin(i*pi/8)),2.34,
              [umber,feather,rust][i%3],[copper,sand,copper][i%3])
    # Первостепенные маховые, в раскрытом положении кончики на ±50 см.
    for i,(x,z) in enumerate([(39.21,6.91),(44.82,5.61),(48.24,2.79),(49.985,-.67),(49.04,-4.21),
                              (47.36,-7.72),(44.71,-10.51),(41.29,-12.84),(37.74,-14.12),(33.75,-14.81)]):
        quill(tip,(s*(28.96-.42*i),1.16-.16*i,6.65-.65*i),(s*x,-.29-i*.21,z),2.37 if i>1 else 1.77,
              [ink,umber,feather,umber][i%4],[rust,copper,sand,copper][i%4])
    # Два вложенных слоя кроющих с пятнистыми светлыми кончиками.
    for row in (0,1):
        for i in range(14):
            x=4.78+i*2.15
            p=shoulder if x<23 else tip
            outer=max(0,(x-19)/15)
            h=2.91-.31*outer+.79*row-.62*abs((x-15)/18)
            z=4.9+3.75*row
            end=(s*(x+2.59+outer*6.66),h-1.46,-7.4+row*7.74+outer*outer*4.85)
            plume(p,(s*x,h,z),end,1.98,[rust,feather,umber,feather][(i+row)%4],t=.31,bow=.62)
            mark=Vector(end).lerp(Vector((s*x,h,z)),.22)
            ball(p,tuple(mark+Vector((0,.62,0))),(.55,.149,.71),[sand,cream,copper][i%3],7)
    for i in range(12):
        x=5.06+i*2.39
        p=shoulder if x<23 else tip
        h=2.75-.55*abs(x-15)/16
        plume(p,(s*x,h-.82,8.38),(s*(x+3.07),h+.22,3.54),1.58,
              [rust,feather,umber][i%3],t=.37,bow=.73)
    for i in range(10):
        x=5.1+i*3.13
        p=shoulder if x<23 else tip
        plume(p,(s*x,-.91,5.09),(s*(x+2.88),-1.6,-5.7),2.34,
              [sand,cream,copper][i%3],(0,-1,0),t=.24,bow=.31)
    rotate(shoulder,1,[-s*(.589*sin(t)+.043*sin(2*t)) for t in phases])
    rotate(shoulder,0,[.084*sin(t+.33) for t in phases])
    rotate(tip,1,[-s*(.325*sin(t-.76)-.062*cos(2*t)) for t in phases])
    rotate(tip,2,[s*.132*(1-cos(t)) for t in phases])
    rotate(tip,0,[.201*sin(t-.48) for t in phases])
rotate(tail,0,[.107*cos(t-.26) for t in phases])
rotate(head,0,[-.052*cos(t) for t in phases])
rotate(body,0,[.043*cos(t) for t in phases])
for i,t in enumerate(phases):
    body['o'].location.z=-.011*sin(t)
    body['o'].keyframe_insert(data_path='location',frame=i)
for p in parts: finish(p)
scene.frame_set(0)
try:
    bpy.ops.export_scene.gltf(filepath=str(dst+'/owl.glb'),use_active_scene=True,export_format='GLB',export_vertex_color='ACTIVE',export_animation_mode='SCENE',export_anim_scene_split_object=False,export_force_sampling=True,export_cameras=False,export_lights=False)
finally:
    bpy.context.window.scene=old
    bpy.data.scenes.remove(scene)
    for p in parts:
        if not p['o'].users: bpy.data.objects.remove(p['o'])
        if not p['mesh'].users: bpy.data.meshes.remove(p['mesh'])
    if not material.users: bpy.data.materials.remove(material)
