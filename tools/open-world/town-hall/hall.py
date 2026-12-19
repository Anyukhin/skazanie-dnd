# В Blender MCP передайте перед этим кодом OUTPUT_DIR — абсолютный путь
# к каталогу tools/open-world/town-hall с прямыми косыми чертами.
# Экспортируются только объекты создаваемой здесь сцены. Для сохранения
# отдельного исходника запустите в чистом сеансе с SOURCE_COPY = OUTPUT_DIR + '/hall.blend'.
# Без сохранения всего сеанса укажите SOURCE_COPY = None.
import bpy, random
from math import sin,cos,pi,tau
from mathutils import Vector as V

out=OUTPUT_DIR.rstrip('/')
rng=random.Random(3108)
original=bpy.context.window.scene
hall=bpy.data.scenes.new('Stormberg · Guildhall')
bpy.context.window.scene=hall
beige='d9bc86'; ivory='ffe4a3'; stone='aa9275'; dark='301e22'; walnut='613226'; oak='91502e'; honey='af6a34'; gold='e7a744'; shine='ffd477'; blue='15437c'; sea='1b6999'; navy='0c264e'; red='a23b28'; ink='211e2c'; leaf='286d6b'; rope='9b653b'
def material(name,emission,metal):
 m=bpy.data.materials.new(name);m.use_nodes=True;m.use_backface_culling=True
 nodes=m.node_tree.nodes; b=nodes.get('Principled BSDF')
 c=nodes.new('ShaderNodeVertexColor');c.layer_name='Color'
 m.node_tree.links.new(c.outputs[0],b.inputs['Base Color'])
 b.inputs['Metallic'].default_value=metal;b.inputs['Roughness'].default_value=.43 if metal else .8
 if emission:
  b.inputs['Emission Color'].default_value=(1,.48,.12,1);b.inputs['Emission Strength'].default_value=3
 return m
materials=[material('Town hall • paint',0,0),material('Town hall • brass',0,.33),material('Town hall • lamps',1,0)]
verts=[];faces=[];colors=[];mats=[];parts={}
def build(name):
 mesh=bpy.data.meshes.new(name)
 mesh.from_pydata(verts,[],faces);mesh.update()
 col=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
 for d,c in zip(col.data,colors):d.color_srgb=c
 for mat in materials:mesh.materials.append(mat)
 mesh.polygons.foreach_set('material_index',mats)
 o=bpy.data.objects.new(name,mesh);hall.collection.objects.link(o);parts[name]=o
 verts.clear();faces.clear();colors.clear();mats.clear()
 return o
def piece(v,f,c):
 n=len(verts);verts.extend((x,-z,y) for x,y,z in v)
 faces.extend(tuple(n+i for i in p) for p in f)
 tint=tuple(int(c[i:i+2],16)/255 for i in (0,2,4))+(1,)
 colors.extend([tint]*len(v));mats.extend([2 if c=='fff7c0' else 1 if c in [gold,shine] else 0]*len(f))
def frame(p,u,w,t,c):
 p=V(p);u=V(u)/2;w=V(w)/2;t=V(t)/2
 piece([p+a*u+b*w+d*t for d in (-1,1) for b in (-1,1) for a in (-1,1)],[(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(0,4,6,2),(1,3,7,5)],c)
def box(x,y,z,w,h,d,c):
 frame((x,y,z),(w,0,0),(0,h,0),(0,0,d),c)
def basis(d):
 axis=d.normalized()
 u=axis.cross(V((0,0,1)) if abs(axis.z)<.95 else V((0,1,0))).normalized()
 return u,axis.cross(u)
def rod(a,b,r,c,N=8,r2=None):
 a=V(a);b=V(b);u,w=basis(b-a)
 v=[p+rad*(u*cos(i*tau/N)+w*sin(i*tau/N)) for p,rad in [(a,r),(b,r if r2 is None else r2)] for i in range(N)]
 piece(v,[(i,(i+1)%N,(i+1)%N+N,i+N) for i in range(N)]+[tuple(reversed(range(N))),tuple(range(N,2*N))],c)
def beam(a,b,w,d,c):
 a=V(a);b=V(b);u,v=basis(b-a)
 frame((a+b)/2,u*w,v*d,b-a,c)
def loop(points,r,c,close=True,n=6):
 for a,b in zip(points,points[1:]+([points[0]] if close else [])):rod(a,b,r,c,n)
def disc(x,y,z,r,d,c,N=24):
 rod((x,y,z-d/2),(x,y,z+d/2),r,c,N)
def star(x,y,z,r,c):
 pts=[(x+sin(i*pi/8)*r*(.32 if i%2 else (.72 if i%4 else 1)),y+cos(i*pi/8)*r*(.32 if i%2 else (.72 if i%4 else 1)),z) for i in range(16)]
 piece([(x,y,z+.035)]+pts,[(0,1+(i+1)%16,i+1) for i in range(16)],c)
def anchor(x,y,z,s):
 def pt(a,b):return (x+s*a,y+s*b,z)
 loop([pt(.145*cos(i*tau/16),.65+.145*sin(i*tau/16)) for i in range(16)],.035*s,shine)
 rod(pt(0,.55),pt(0,-.7),.064*s,gold,10)
 rod(pt(-.44,.32),pt(.44,.32),.055*s,shine)
 for side in (-1,1):
  loop([pt(side*a,b) for a,b in [(0,-.7),(.26,-.64),(.49,-.48),(.61,-.22)]],.063*s,shine,False)
  tri=[pt(side*a,b) for a,b in [(.42,-.27),(.72,-.06),(.75,-.42)]]
  piece(tri,[(2,1,0) if side>0 else (0,1,2)],gold)
def candle(x,y,z):
 rod((x,y,z),(x,y+.08,z),.045,gold,8,.096)
 rod((x,y+.08,z),(x,y+.28,z),.047,ivory)
 rod((x,y+.28,z),(x+.012,y+.425,z),.048,'fff7c0',6,.003)
def export(name,objs):
 for o in hall.objects:o.select_set(o in objs)
 bpy.context.view_layer.objects.active=objs[0]
 bpy.ops.export_scene.gltf(filepath=out+'/'+name+'.glb',export_format='GLB',use_selection=True,use_active_scene=True,export_vertex_color='ACTIVE',export_animations=False,export_cameras=False,export_lights=False)
 print(name, sum(len(o.data.polygons) for o in objs))
def make():
 for y,w,h,c in [(.08,.68,.16,stone),(.19,.62,.06,beige),(.27,.53,.1,walnut),(.37,.52,.09,gold),(.53,.49,.25,oak),(.69,.54,.07,gold),(3.14,.55,.13,beige),(3.245,.61,.08,gold),(3.332,.68,.096,walnut)]:
  box(0,y,0,w,h,w,c)
 for y,t,r,v,c in [(.7,.82,.29,.23,beige),(.82,2.93,.23,.19,ivory),(2.93,2.99,.23,.23,gold),(2.99,3.09,.22,.33,stone)]:
  rod((0,y,0),(0,t,0),r,c,16,v)
 for i in range(12):
  a=i*tau/12
  rod((.221*cos(a),.82,.221*sin(a)),(.181*cos(a),2.93,.181*sin(a)),.015,beige,5)
 for y,r in [(.85,.244),(2.84,.212),(2.92,.22)]:rod((0,y,0),(0,y+.024,0),r,gold,16)
 col=build('Council.Column')
 export('column',[col])
 for i,(y,w,h,d,c) in enumerate([(.055,4.34,.11,1.04,walnut),(.127,4.3,.034,1.01,gold),(.194,4.07,.1,.91,oak),(.252,4.07,.025,.91,honey)]):
  box(0,y,0,w,h,d,c)
 for k in [-2,-1,0,1,2]:
  x=k*.78;top=1.86-abs(k)*.135
  box(x,.62,-.09,.62,.12,.58,walnut);box(x,.7,-.09,.54,.065,.51,blue)
  for s in (-1,1):
   for j in (-1,1):box(x+s*.246,.43,-.09+j*.22,.077,.34,.077,dark)
   box(x+s*.28,(top+.65)/2,-.34,.075,top-.65,.085,oak)
   rod((x+s*.28,top-.11,-.34),(x+s*.28,top,-.34),.073,gold,8,.012)
  box(x,(top+.52)/2,-.34,.47,top-.82,.085,walnut)
  box(x,(top+.52)/2,-.281,.39,top-.89,.04,blue)
  box(x,top-.123,-.34,.61,.066,.12,honey)
  star(x,top-.33,-.25,.134,shine)
 box(0,.69,.32,3.98,.8,.2,walnut)
 for i in range(-4,5):
  x=i*.432;box(x,.7,.435,.387,.58,.04,oak);box(x,.7,.46,.32,.49,.021,dark)
  star(x,.7,.479,.106,gold)
 box(0,1.11,.315,4.05,.085,.38,honey);box(0,1.045,.444,3.99,.034,.07,gold)
 council=build('Council.Dais');export('council',[council]);council.location=(0,4.94,0)
 box(0,.066,0,.91,.132,.73,walnut);box(0,.155,0,.84,.05,.67,gold)
 box(0,.588,0,.72,.825,.52,oak);box(0,.61,.27,.54,.68,.053,navy)
 for s in (-1,1):
  box(.315*s,.58,.26,.061,.82,.065,gold)
 anchor(0,.61,.31,.334)
 box(0,1.015,0,.84,.052,.65,gold)
 frame((0,1.116,0),(.91,0,0),(0,.065,.013),(0,-.139,.68),walnut)
 for s in (-1,1):
  frame((s*.168,1.16,0),(.32,0,0),(0,.019,.004),(0,-.089,.437),ivory)
  for i in range(-3,4):
   box(s*.168,1.174-i*.01,i*.049,.25,.006,.009,ink)
 lect=build('Council.Lectern');export('lectern',[lect]);lect.location=(2.92,2.67,0)
 for s in (-1,1):
  for z in (-3.34,-1.66,2.52,5.04):
   d=col.copy();d.location=(4.35*s,-z,0);hall.collection.objects.link(d)
 hall.collection.objects.unlink(col)


 # Центральная дорожка с розой ветров и обрамлением из парных зубцов.
 box(0,.026,1.44,2.88,.028,7.85,navy)
 box(0,.043,1.44,2.57,.011,7.8,blue)
 for s in (-1,1):
  for x in (1.18,1.36):box(x*s,.052,1.44,.037,.008,7.76,gold)
  for i in range(31):
   z=-2.3+.247*i
   frame((s*1.27,.058,z),(.068,0,.068),(0,.006,0),(-.068,0,.068),shine)
 for radius,col in [(1.02,gold),(.985,navy),(.87,sea),(.8,navy)]:
  y=.056+(1.02-radius)*.03
  rod((0,y,1.06),(0,y+.004,1.06),radius,col,48)
 for i in range(16):
  a=tau*i/16;r=.936 if i%4==0 else .701 if i%2==0 else .47
  def compass(a,r):return (sin(a)*r,.076,1.06+cos(a)*r)
  for s in (-1,1):
   piece([(0,.076,1.06),compass(a,r),compass(a+s*.19,.28)],[(0,1,2) if s==1 else (0,2,1)],ivory if s==1 else gold)
 rod((0,.078,1.06),(0,.083,1.06),.124,gold,16)
 rug=build('Hall.Runner')
 # Задник и объёмный герб.
 box(0,4.52,-5.43,7.92,5.46,.13,walnut)
 for i in range(-14,15):
  box(i*.267,4.54,-5.349,.249,5.38,.053,oak if i%3 else honey)
 for y in (2.12,6.99,7.23):
  box(0,y,-5.24,8.29,.155,.26,dark);box(0,y+.07,-5.09,8.29,.029,.035,gold)
 for s in (-1,1):
  for x in (1.89,3.8):
   box(x*s,4.54,-5.236,.165,4.94,.18,walnut);box(x*s,4.54,-5.135,.045,4.94,.038,gold)
  for i in range(18):
   x=2.835*s+(i-8.5)*.084;bottom=2.35+.46*abs((i-8.5)/8.5);z=-5.112+.049*sin(i*1.44)
   box(x,(bottom+6.85)/2,z,.088,6.85-bottom,.073,[blue,sea,blue,navy][i%4] if i not in (0,17) else gold)
   box(x,bottom+.084,z+.045,.089,.096,.033,shine)
  rod((2*s,6.82,-5.06),(3.68*s,6.82,-5.06),.055,gold)
  star(s*2.83,5.7,-4.96,.376,shine)
  anchor(2.83*s,4.156,-4.94,.765)
 for r,d,z,c in [(1.91,.145,-5.17,dark),(1.834,.12,-5.045,gold),(1.766,.1,-4.973,navy),(1.54,.07,-4.902,shine),(1.49,.07,-4.86,blue)]:
  disc(0,4.52,z,r,d,c,48)
 for i in range(32):
  a=i*tau/32
  disc(sin(a)*1.664,4.52+cos(a)*1.664,-4.891,.048,.057,gold,8)
 for s in (-1,1):
  for i in range(3): star(s*(.87+.16*i),5.24-.27*i,-4.75,.13-i*.012,ivory)
 anchor(0,4.47,-4.698,1.49)
 for s in (-1,1):
  for y in (6.48,6.72):
   beam((0,y+.39,-4.99),(1.79*s,y-.14,-4.99),.098,.131,gold)
 star(0,6.813,-4.86,.285,shine)
 seal=build('Hall.Seal')

 # Боковые галереи, ограждения и дубовые арки.
 for s in (-1,1):
  x=4.35*s
  box(5.86*s,3.505,0,3.3,.25,11.02,walnut)
  for y,w,c in [(3.38,.16,honey),(3.48,.085,gold),(3.6,.18,oak),(3.7,.035,shine),(4.49,.14,walnut),(4.57,.045,gold)]:
   box(4.18*s,y,0,.24,w,11.035,c)
  for i in range(41):
   z=(i-20)*.268
   box(4.19*s,4.105,z,.1,.869,.075,oak if i%4 else dark)
   if i%4==0:
    box(4.19*s,4.24,z,.135,.18,.135,gold)
    rod((4.19*s,4.59,z),(4.19*s,4.787,z),.097,gold,6,.01)
  for z in (-5.43,-3.34,-1.66,2.52,5.04):
   box(x,5.54,z,.23,3.82,.235,walnut)
   for y in (4.72,6.27,7.16):
    box(x,y,z,.335,.16,.335,oak);box(x,y+.05,z,.348,.039,.348,gold)
   for y in (3.3,7.31):box(5.86*s,y,z,3.39,.16,.23,oak)
   for side in (-1,1):
    if abs(z+side*.8)<5.5:
     beam((x,2.825,z),(x,3.355,z+side*.79),.128,.134,walnut)
     beam((x,6.24,z),(x,7.232,z+side*.77),.14,.18,honey)
  for z1,z2 in zip([-5.43,-3.34,-1.66,2.52],[-3.34,-1.66,2.52,5.04]):
   points=[(x,6.28+.917*sin(pi*i/16),(z2+z1)/2+(z1-z2)/2*cos(pi*i/16)) for i in range(17)]
   loop(points,.102,oak,False,8)
   loop([(x-.063*s,y-.065,z) for x,y,z in points],.033,gold,False)
   for i in range(11):
    z=z1+(z2-z1)*(i+.5)/11
    h=.42+.245*sin(pi*(i+.5)/11)
    box(4.022*s,4.46-h/2,z,.06,h,(z2-z1)/11+.003,blue if i%2 else navy)
    box(3.987*s,4.48-h,z,.038,.053,(z2-z1)/11+.003,gold)
  # Ящики и переплёты городского архива за балюстрадой.
  for z in (-3.82,-1.32,1.18,3.68):
   box(7.31*s,4.967,z,.32,2.63,2.36,dark)
   for k in range(5):
    box(7.16*s,3.75+k*.566,z,.61,.082,2.42,oak)
    for i in range(12):
     h=rng.uniform(.31,.50)
     box(7.09*s,3.795+k*.566+h/2,z+(i-5.5)*.18,.398,h,.159,rng.choice([walnut,honey,leaf,blue,red,beige]))
   for j in (-1,1):box(7.17*s,4.967,z+1.157*j,.63,2.63,.092,honey)
 build('Hall.Gallery')
 # Кессоны с розетками, подвесные светильники с литыми венцами.
 for z in (-5.38,-3.34,-1.66,.43,2.52,5.04):
  box(0,7.297,z,8.85,.272,.211,walnut);box(0,7.157,z,8.77,.035,.092,gold)
  for s in (-1,1):
   beam((4.35*s,6.2,z),(3.08*s,7.224,z),.145,.145,honey)
 for x in (-4.35,-2.16,0,2.16,4.35):
  box(x,7.36,0,.155,.254,11.04,oak)
 for x in (-2.47,2.47):
  for z in (-2.34,2.56):
   box(x,7.334,z,1.06,.22,.21,walnut)
   rod((x,5.81,z),(x,7.26,z),.034,dark,8)
   for y,r,t,c in [(5.66,.238,.218,gold),(5.296,.113,.416,walnut),(4.989,.185,.326,gold),(4.81,.131,.215,honey)]:
    rod((x,y,z),(x,y+t,z),r,c,10,r*.55)
   for y,r,c in [(5.07,.064,gold),(5.157,.068,walnut),(5.235,.028,shine)]:
    loop([(x+.84*cos(i*tau/12),y,z+.84*sin(i*tau/12)) for i in range(12)],r,c)
   for i in range(12):
    a=tau*i/12;px=x+.84*cos(a);pz=z+.84*sin(a)
    if i%3==0:
     rod((x,5.88,z),(px,5.133,pz),.022,gold,6)
     rod((x,5.059,z),(px,5.133,pz),.036,walnut,6)
    candle(px,5.208,pz)
    rod((px,5.042,pz),(px,4.835,pz),.064,gold,6,.008)
 build('Hall.Ceiling')

 # Полки в двух существующих шкафах bookcase_2 у подиума.
 for s in (-1,1):
  for row,y in enumerate((.734,1.093,1.452,1.81)):
   for j in range(12):
    x=4.05*s+(j-5.5)*.09
    if row==1 and j>6:continue
    h=rng.uniform(.193,.274)
    box(x,y+h/2,-4.73,.085,h,.314,rng.choice([leaf,red,navy,walnut,honey]))
    for dy in (.041,h-.045):box(x,y+dy,-4.569,.077,.014,.011,gold)
   if row==1:
    for j in range(3):
     rod((4.05*s+.158+.133*j,y+.063,-4.928),(4.05*s+.158+.133*j,y+.063,-4.524),.06,beige,10)
     disc(4.05*s+.158+.133*j,y+.063,-4.52,.032,.01,walnut,10)
 # Чернильница, перо и оттиск печати на столе портового писаря.
 rod((5.52,.82,-4.55),(5.52,.928,-4.55),.061,ink,8,.049)
 rod((5.52,.909,-4.55),(5.52,.935,-4.55),.05,gold)
 rod((5.52,.919,-4.55),(5.411,1.283,-4.54),.008,ivory,6)
 for i in range(13):
  t=i/13;x=5.478-t*.063;y=1.054+t*.213
  rod((x-.043*(1-t*t),y+.025,-4.54),(x+.043*(1-t*t),y+.05,-4.54),.01,ivory,5)
 rod((6.283,.823,-4.528),(6.283,.845,-4.528),.053,red)
 build('Hall.Archive')


try:
 make()
 export('hall',[o for o in hall.objects if o.name.startswith('Hall.')])
 if SOURCE_COPY:
  bpy.ops.wm.save_as_mainfile(filepath=SOURCE_COPY,copy=True,compress=True)
finally:
 bpy.context.window.scene=original
 bpy.data.scenes.remove(hall)
