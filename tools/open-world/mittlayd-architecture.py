# Отдельная сцена для Blender MCP. WORLD_DIR указывает на tools/open-world.
import bpy, math
from math import sin,cos,pi
out=WORLD_DIR+'/mittlayd-architecture'
scene=bpy.data.scenes.new('Митглайд · ремесленные знаки')
mat=bpy.data.materials.new('Резьба и сусальное золото')
mat.use_nodes=True
tree=mat.node_tree
attr=tree.nodes.new('ShaderNodeVertexColor')
attr.layer_name='Color'
shader=tree.nodes.get('Principled BSDF')
tree.links.new(attr.outputs['Color'],shader.inputs['Base Color'])
shader.inputs['Roughness'].default_value=.73
oak='693522'
brass='d69742'
gold='ffda83'
ivory='fff1c8'
for name,paint in [('Hostel','933e2d'),('Guild','135567'),('Foundry','502e33'),('Market','427051'),('Mill','234764')]:
    v,f,colors=[],[],[]
    def relief(points,z,h,c):
        n=len(points)
        if sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(points,points[1:]+points[:1]))<0:points=points[::-1]
        k=len(v)
        for t in (z-h,z):
            for x,y in points:
                v.append((x,-t,y))
                colors.append(tuple((a/255)**2.2*(1 if t==z else .45) for a in bytes.fromhex(c))+(1,))
        f.append(tuple(range(k+n-1,k-1,-1)))
        f.append(tuple(range(k+n,k+n*2)))
        for i in range(n):
            a=k+i;b=k+(i+1)%n
            f.append((a,b,b+n,a+n))
    def bar(x,y,u,w,r,z=.142,c=gold):
        t=math.atan2(w-y,u-x)
        a,b=-sin(t)*r,cos(t)*r
        relief([(x+a,y+b),(u+a,w+b),(u-a,w-b),(x-a,y-b)],z,.032,c)
    def disk(x,y,r,z,c,n=16):
        relief([(x+r*cos(i*2*pi/n),y+r*sin(i*2*pi/n)) for i in range(n)],z,.038,c)
    for scale,z,h,c in [(1,.06,.148,oak),(.963,.081,.024,brass),(.909,.099,.022,paint)]:
        relief([(x*scale,y*scale) for x,y in [(-1.5,0),(-1.28,.27),(-.49,.33),(-.29,.43),(.29,.43),(.49,.33),(1.28,.27),(1.5,0),(1.28,-.27),(.49,-.33),(.29,-.43),(-.29,-.43),(-.49,-.33),(-1.28,-.27)]],z,h,c)
    for side in (-1,1):
        for y in (-.14,.14):
            bar(.56*side,y,1.14*side,y*.79,.014,.116,brass)
        disk(1.235*side,0,.048,.125,gold,8)
        for j in range(3):
            x=side*(.66+j*.16)
            relief([(x-.094,0),(x,.062),(x+.094,0),(x,-.062)],.123,.028,ivory if j==1 else brass)
    if name=='Hostel':
        for s in (-1,1):
            bar(-.45*s,-.22,.45*s,.22,.025,.121,ivory)
            relief([(.23*s,.114),(.39*s,.264),(.52*s,.236),(.46*s,.145)],.137,.042,gold)
        disk(0,0,.26,.159,brass,24)
        disk(0,0,.203,.167,ivory,24)
        disk(0,0,.083,.176,oak,8)
    elif name=='Guild':
        relief([(-.45,-.04),(-.32,-.19),(.27,-.19),(.48,-.04)],.12,.03,gold)
        bar(-.05,-.08,-.05,.31,.018,.14)
        relief([(-.01,.285),(.31,.005),(-.01,.005)],.125,.03,ivory)
        relief([(-.09,.205),(-.09,.005),(-.31,.005)],.125,.03,ivory)
        for j in range(-3,4):bar(.11*j-.055,-.25-.022*(-1)**j,.11*j+.055,-.25+.022*(-1)**j,.014,.121,ivory)
    elif name=='Foundry':
        relief([(-.46,.1),(.38,.1),(.38,-.04),(.2,-.04),(.145,-.16),(.3,-.24),(-.22,-.24),(-.1,-.16),(-.13,-.04),(-.28,-.04)],.123,.032,ivory)
        bar(-.18,.16,.34,.16,.024,.138)
        for i in range(3):bar(-.23+i*.11,.19,-.28+i*.16,.305,.018,.121)
    elif name=='Market':
        for j in (-1,0,1):
            bar(-.09*j,-.31,.26*j,.29,.014,.124)
            for i in range(4):
                x=j*(.09+.045*i);y=-.035+i*.08
                for s in (-1,1):bar(x,y,x+s*.075,y+.075,.027,.136,ivory if i%2 else gold)
    else:
        for i in range(4):
            t=.38+i*pi/2
            relief([(x*cos(t)-y*sin(t),x*sin(t)+y*cos(t)) for x,y in [(0,0),(.29,0),(.29,.148),(.104,.118),(.09,.039),(0,.039)]],.125,.029,ivory)
        disk(0,0,.073,.151,gold)
    # Две резные стороны видны при подходе с любой стороны улицы.
    v=[(x*.69,-.036-(max(-d,.026)-.026)*.58,y) for x,d,y in v]
    n=len(v)
    v.extend([(x,-d,y) for x,d,y in v])
    f.extend([tuple(i+n for i in reversed(face)) for face in f])
    colors.extend(colors[:])
    # Середина щита, кованый кронштейн, подвесы и латунный наконечник.
    relief([(-1.03,0),(-.83,.21),(.83,.21),(1.03,0),(.83,-.21),(-.83,-.21)],.041,.082,oak)
    iron='433538'
    relief([(-1.04,.59),(1.31,.59),(1.31,.68),(-1.04,.68)],.054,.108,iron)
    relief([(1.07,-.24),(1.3,-.24),(1.3,.73),(1.07,.73)],.071,.142,iron)
    bar(1.13,.14,.56,.63,.039,.018,iron)
    for x in (-.715,.715):
        relief([(x-.026,.15),(x+.026,.15),(x+.026,.63),(x-.026,.63)],.026,.052,iron)
        for q in (.53,.34):
            relief([(x-.044,q-.04),(x+.044,q-.04),(x+.044,q+.04),(x-.044,q+.04)],.045,.09,brass)
    disk(-1.054,.634,.089,.02,brass,10)
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(v,[],f)
    mesh.materials.append(mat)
    layer=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    layer.data.foreach_set('color',[q for c in colors for q in c])
    mesh.update()
    assert not mesh.validate() and all(p.area>.000001 for p in mesh.polygons)
    obj=bpy.data.objects.new('Trade_'+name,mesh)
    scene.collection.objects.link(obj)
old=bpy.context.window.scene
try:
    bpy.context.window.scene=scene
    bpy.ops.export_scene.gltf(filepath=out+'.glb',use_active_scene=True,export_vertex_color='ACTIVE',export_materials='EXPORT',export_cameras=False,export_lights=False)
    for i,o in enumerate(scene.objects):o.location.z=i*1.25
    bpy.ops.wm.save_as_mainfile(filepath=out+'.blend',copy=True,compress=True)
finally:
    bpy.context.window.scene=old
    objs=list(scene.objects)
    bpy.data.scenes.remove(scene)
    for obj in objs:
        mesh=obj.data
        bpy.data.objects.remove(obj)
        bpy.data.meshes.remove(mesh)
    bpy.data.materials.remove(mat)
