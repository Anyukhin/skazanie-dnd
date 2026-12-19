"""Ратуша и площадь Штормберга. Запускать через Blender MCP с CITY_DIR.
Приёмы обработки дерева и латуни общие с craft.py, исходных импортов нет.
"""
import bpy, math, random
from math import sin, cos, pi, tau
from mathutils import Vector, Matrix
out = CITY_DIR
old_scene = bpy.context.window.scene
assert bpy.context.mode == 'OBJECT'
scene = bpy.data.scenes.new('Штормберг · гильдии')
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
    if name=='GuildWood':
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
        image=bpy.data.images.new('Guild oak',256,128,alpha=False)
        image.pixels.foreach_set(pixels)
        image.pack()
        images.append(image)
        tex=tree.nodes.new('ShaderNodeTexImage');tex.image=image;tex.location=(-600,420)
        mix=tree.nodes.new('ShaderNodeMixRGB');mix.blend_type='MULTIPLY';mix.inputs[0].default_value=1
        mix.location=(-270,120)
        tree.links.new(tex.outputs['Color'],mix.inputs[1]);tree.links.new(vc.outputs['Color'],mix.inputs[2])
        tree.links.new(mix.outputs[0],bs.inputs['Base Color'])
    else: tree.links.new(vc.outputs['Color'],bs.inputs['Base Color'])
    materials.append(m)
images=[]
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
    if rod:lathe(*c.xy,[(-v.length/2,w/2),(v.length/2,w/2)],color,m,8,rot,c.z)
    else:box(*c,w,d,v.length,color,m,.009,rot)
def rod(a,b,d,c=gold,m=1):beam(a,b,d,d,c,m,True)
def stud(x,y,z,r=.022,col=gold):
    rod((x,y-.012,z),(x,y+.012,z),2*r,col)
def finish(key):
    mesh=bpy.data.meshes.new(key)
    mesh.from_pydata(V,[],F)
    indices=sorted(set(M))
    for i in indices:mesh.materials.append(materials[i])
    uv=mesh.uv_layers.new(name='Grain')
    color=mesh.color_attributes.new(name='Pigment',type='BYTE_COLOR',domain='CORNER')
    for f,mat,tint,uvs in zip(mesh.polygons,M,C,UV):
        f.material_index=indices.index(mat)
        for i,coords in zip(f.loop_indices,uvs):
            color.data[i].color=tint;uv.data[i].uv=coords
    mesh.update()
    assert not mesh.validate(),key
    obj=bpy.data.objects.new(key,mesh)
    scene.collection.objects.link(obj)
    objects[key]=obj
    for a in [V,F,C,M,UV]:a.clear()

sea='17616a'
ruby='a12927'
honey='efc16b'
paper='f0dbaf'


def poly(points,col,m=2):
    k=len(V)
    V.extend(points)
    addface(range(k,len(V)),col,m)


def torus(center,r,t,col=gold,axis='Z',count=24):
    rot=Matrix.Rotation(pi/2,3,'X') if axis=='Y' else Matrix.Identity(3)
    rows=[]
    for i in range(count+1):
        a=i*tau/count
        rows.append([Vector(center)+rot@Vector(((r+t*cos(b))*cos(a),(r+t*cos(b))*sin(a),t*sin(b)))
                     for b in (j*tau/6 for j in range(6))])
    rings(rows,col,1,False)


def bell():
    for s in (-1,1):
        x=.76*s
        box(x,0,.068,.33,1.14,.136,dark,0,.025)
        box(x,0,1.19,.178,.225,2.24,oak,0,.017)
        for t in (-1,1):
            beam((x,t*.456,.1),(x,t*.06,.84),.103,.106,light)
            box(x,t*.414,.137,.258,.147,.05,iron,1,.007)
            beam((x,t*.055,1.91),(.45*s,t*.055,2.29),.088,.08,light)
        for z in (.19,.91,1.89,2.15):
            box(x,0,z,.216,.249,.077,iron,1,.012)
            stud(x,-.134,z,.024)
            stud(x,.134,z,.024)
    box(0,0,2.32,1.96,.28,.189,dark,0,.025)
    box(0,0,2.44,2.02,.37,.09,light,0,.015)
    for s in (-1,1):
        for j in range(3):
            y=(j+.5)*.177*s
            box(0,y,2.71-abs(y)*.46,2.12,.225,.065,sea if j%2 else ink,2,.009,
                Matrix.Rotation(-s*.434,3,'X'))
        box(0,.528*s,2.439,2.11,.056,.075,gold,1,.012)
        for x in (-.88,-.63,.63,.88):
            stud(x,s*.144,2.32,.031)
    box(0,0,2.742,2.14,.094,.084,brass,1,.012)
    rod((-.81,0,2.06),(.81,0,2.06),.122,iron)
    for x in (-.13,.13):
        box(x,0,2.006,.095,.154,.31,brass,1,.017)
        stud(x,-.083,2.06,.041,honey)
        stud(x,.083,2.06,.041,honey)
    # Выточенная изнутри чаша, отливки и колокольный язык.
    profile=[(1.71,.045),(1.63,.228),(1.31,.326),(.99,.50),(.96,.54),(.99,.582),
             (1.052,.584),(1.119,.495),(1.21,.426),(1.43,.364),(1.68,.321),
             (1.78,.292),(1.851,.213),(1.884,.123),(1.884,.071)]
    lathe(0,0,profile,'ba7937',1,32)
    for z,r,w in [(1.046,.588,.043),(1.18,.462,.03),(1.46,.366,.022),
                  (1.67,.33,.033),(1.755,.313,.018),(1.879,.14,.037)]:
        disc(0,0,z,r,w,honey,1,32)
    for j in range(16):
        a=tau*j/16
        x,y=.35*cos(a),.35*sin(a)
        box(x,y,1.566,.076,.031,.078,gold,1,0,
            Matrix.Rotation(a+pi/2,3,'Z')@Matrix.Rotation(pi/4,3,'Y'))
    lathe(0,0,[(.77,.029),(.795,.079),(.88,.105),(.95,.073),(.988,.034),(1.72,.032)],iron,1,14)
    rod((0,0,.81),(0,0,.405),.026,edge,2)
    torus((0,0,.329),.077,.018,brass,'Y',16)
    finish('detail_bell_frame')


def notice():
    for s in (-1,1):
        x=s*.86
        box(x,0,.057,.25,.49,.114,dark,0,.013)
        box(x,0,1.122,.141,.161,2.21,oak,0,.015)
        for h in (.18,.63,2.073):
            box(x,0,h,.17,.182,.087,brass,1,.009)
        for t in (-1,1):
            stud(x,.099*t,.64,.027)
            beam((x,t*.18,.09),(x,t*.033,.45),.067,.067,dark)
            beam((x,t*.04,.44),(x*.72,t*.04,.76),.066,.062,light)
        box(0,s*.14,2.265,2.177,.327,.072,ink,2,.012,Matrix.Rotation(-s*.365,3,'X'))
        box(0,s*.283,2.206,2.2,.047,.046,brass,1,.008)
    box(0,0,2.323,2.23,.079,.087,gold,1,.01)
    for j in range(8):
        box((j-3.5)*.197,0,1.428,.193,.111,1.36,[dark,'733b2a','7c4629','6d3823'][j%4],0,.006)
    for z in (.766,2.117):
        box(0,0,z,2.024,.164,.118,light,0,.012)
        box(0,0,z+.045,1.995,.166,.019,edge)
    # Отдельный расклад листков с обеих сторон, включая печати и строки.
    for s in (-1,1):
        for x in (-.86,.86):
            for z in (.765,2.117):
                stud(x,s*.094,z,.032,gold)
        for j,(x,z,w,h,angle) in enumerate([(-.51,1.73,.411,.506,.052),(.016,1.69,.485,.647,-.071),
                                              (.525,1.756,.351,.464,.036),(-.48,1.158,.469,.443,-.096),
                                              (.131,1.095,.546,.392,.035),(.543,1.219,.241,.455,-.048)]):
            a=s*angle
            def p(u,v,d):
                return (x+u*cos(a)+v*sin(a),s*d,z+v*cos(a)-u*sin(a))
            def mark(u,v,wid,ht,dep,col):
                points=[p(u+i*wid/2,v+k*ht/2,dep) for i,k in ((-1,-1),(1,-1),(1,1),(-1,1))]
                poly(points if s<0 else points[::-1],col)
            mark(0,0,w,h,.066,ivory if j%2 else paper)
            mark(0,h*.323,w*.64,.027,.072,ruby if j%3==0 else ink)
            for k in range(5):
                wid=w*rng.uniform(.39,.8)
                mark(-.39*w+wid/2,(.2-.084*k)*h,wid,.01,.073,'855937')
            mark(-w*.138,-h*.254,w*.44,.013,.072,'885235')
            stud(*p(0,h*.447,.076),.014,iron)
            stud(*p(.25*w,-.294*h,.078),min(.052,w*.12),ruby)
            stud(*p(.25*w,-.294*h,.087),.018,brass)
            flap=[p(-w*.5,-h*.5,.067),p(-w*.5+.084,-h*.5,.068),p(-w*.5,-h*.5+.069,.096)]
            poly(flap if s<0 else flap[::-1],'d3ad79')
    finish('detail_notice_board')


def signpost():
    lathe(0,0,[(0,.195),(.095,.197),(.154,.148),(.28,.136),(.33,.096),
               (2.31,.083),(2.39,.139),(2.444,.095),(2.56,.014)],oak,0,8)
    for h,r in ((.098,.199),(.293,.149),(.426,.115),(1.26,.105),(2.31,.126),(2.402,.132)):
        disc(0,0,h,r,.045,gold,1,8)
    for j,(direction,z,color) in enumerate([(-1,2.105,sea),(1,1.742,ruby),(-1,1.371,ink)]):
        start=len(V)
        def outline(k,y):
            pts=[(direction*(.28+u*k),y,z+v*k) for u,v in
                 ((-.499,-.145),(.351,-.145),(.351,-.178),(.593,0),(.351,.178),(.351,.145),(-.499,.145))]
            return pts if direction==1 else pts[::-1]
        for s in (-1,1):
            front=outline(1,s*.169)
            back=outline(1,s*.101)
            poly(front if s<0 else front[::-1],light,0)
            poly(back if s>0 else back[::-1],dark,0)
            for k in range(7):
                edgepts=[front[k-1],back[k-1],back[k],front[k]]
                poly(edgepts if s<0 else edgepts[::-1],oak,0)
            trim=outline(.92,s*.174)
            field=outline(.847,s*.18)
            poly(trim if s<0 else trim[::-1],honey,1)
            poly(field if s<0 else field[::-1],color,2)
            for x in (-.076,.071):
                stud(x,s*.186,z,.022,brass)
            # Указатели к ткацким рядам, рыбе и озеру.
            def xy(u,v):
                return (.382*direction+u,s*.193,z+v)
            if j==0:
                for k in range(3):
                    rod(xy(-.123+k*.094,-.067),xy(-.062+k*.094,.068),.042,ivory,2)
                for v in (-.047,.047):
                    rod(xy(-.139,v),xy(.14,v),.018,gold)
            elif j==1:
                for shape in [[(-.097,0),(-.033,-.074),(.066,-.059),(.149,0),(.066,.059),(-.033,.074)],
                              [(-.081,0),(-.157,.068),(-.157,-.068)]]:
                    pts=[xy(u,v) for u,v in shape]
                    poly(pts if s<0 else pts[::-1],ivory)
                stud(*xy(.067,.016),.017,ink)
            else:
                for v in (-.035,.035):
                    for k in range(6):
                        rod(xy(-.152+k*.05,v+.022*sin(k*2)),xy(-.102+k*.05,v+.022*sin((k+1)*2)),.019,ivory,2)
        if j==2:
            for k in range(start,len(V)):
                x,y,h=V[k]
                V[k]=(-y,x*.62,h)
    finish('detail_sign_post_city')


def planter():
    # Дубовая кадка с выпуклыми клёпками и коваными обручами.
    n=14
    for i in range(n):
        a,b=tau*i/n+.008,tau*(i+1)/n-.008
        rows=[]
        for z,r in ((0,.307),(.25,.36),(.493,.373)):
            rows.append([(cos(t)*u,sin(t)*u,z) for t,u in ((a,r),(b,r),(b,r-.044),(a,r-.044))])
        rings(rows,[oak,light,'a4623a',dark][i%4])
    for z,r in ((.09,.336),(.381,.379),(.48,.381)):
        band=[]
        for h,rad in [(-.022,r-.049),(-.022,r),(.022,r),(.022,r-.049)]:
            band.append([(cos(i*tau/n)*rad,sin(i*tau/n)*rad,z+h) for i in range(n)])
        rings(band,iron if z<.45 else brass,1,False)
    disc(0,0,.46,.337,.026,'43251b',0,n)
    for i in range(10):
        a=i*tau/10
        lathe(.227*cos(a),.227*sin(a),[(.46,.064),(.521,.03)],'70933e',2,5)
    lathe(0,0,[(.45,.094),(.64,.066),(.9,.047),(1.54,.027)],dark,0,7)
    for j in range(11):
        a=2.398*j
        u=Vector((cos(a),sin(a),0))
        v=Vector((-sin(a),cos(a),0))
        h=.93+.071*j
        radius=.31*(1-j/14)
        center=u*radius+Vector((0,0,h))
        beam((0,0,h-.23),center,.064-.003*j,.052,oak,0,True)
        size=rng.uniform(.193,.258)
        # Тёмное сердце каждой ветки и отдельные складчатые листья.
        middle=[]
        for i in range(7):
            b=tau*i/7
            middle.append(center+(u*cos(b)+v*sin(b))*size*.76)
        for i in range(7):
            poly([middle[i-1],middle[i],center+Vector((0,0,size*.76))],'598d39')
            poly([middle[i],middle[i-1],center-Vector((0,0,size*.48))],'286149')
        for k in range(12):
            b=k*2.39
            axis=u*cos(b)+v*sin(b)
            cross=v*cos(b)-u*sin(b)
            start=center+Vector((0,0,(k%4-2)*.032))
            tip=start+axis*size*rng.uniform(.79,1.3)+Vector((0,0,(k%4-1.08)*.098))
            spine=start.lerp(tip,.54)+Vector((0,0,.068))
            left=spine+cross*.078-Vector((0,0,.048))
            right=spine-cross*.078-Vector((0,0,.048))
            color=['307746','529340','79ab37','a0c742'][k%4]
            for t in ((start,spine,left),(left,spine,tip),(right,spine,start),(tip,spine,right)):
                poly(t,color)
        if j%3!=1:
            fruit=center+u*.181
            lathe(*fruit.xy,[(h-.069,.02),(h-.034,.049),(h+.006,.04),(h+.022,.012)],'eb8424',2,7)
    finish('detail_street_planter')
    # Листья видны с обеих сторон. Один материал избавляет от копии геометрии.
    tree=objects['detail_street_planter']
    leaf=materials[2].copy()
    leaf.name='GuildLeaves'
    leaf.use_backface_culling=False
    tree.data.materials[2]=leaf
    materials.append(leaf)


def scrollrack():
    # Сквозная библиотечная полка. Стопки свитков читаются с обоих торцов.
    for s in (-1,1):
        for x in (-1.396,1.396):
            box(x,.193*s,.078,.228,.172,.156,dark,0,.016)
        box(s*1.464,0,1.066,.136,.493,1.89,oak,0,.012)
        for t in (-1,1):
            box(s*1.465,.25*t,1.083,.095,.052,1.66,light,0,.011)
            for h in (.28,1.9):
                box(s*1.467,.252*t,h,.159,.059,.093,gold,1,.009)
        for i in range(5):
            box((i-2)*.54,s*.246,.286,.486,.039,.21,'894026',0,.009)
            box((i-2)*.54,s*.273,.284,.211,.028,.099,brass,1,.006)
            box((i-2)*.54,s*.289,.284,.167,.008,.057,paper,2)
    for z,w,d,h,c in [(.169,3.126,.565,.117,dark),(.393,3.063,.536,.078,light),
                       (1.997,3.175,.593,.135,dark),(2.09,3.218,.62,.061,light)]:
        box(0,0,z,w,d,h,c,0,.016)
    box(0,0,.287,2.818,.46,.198,dark)
    for z in (.922,1.441):
        box(0,0,z,2.88,.521,.063,light,0,.009)
    for x in (-.696,0,.696):
        box(x,0,1.187,.054,.489,1.54,dark,0,.007)
    for i in range(4):
        for j in range(3):
            x=(i-1.5)*.695
            floor=[.432,.954,1.473][j]
            if (i+j*2)%5==0:
                for k in range(3):
                    z=floor+k*.122
                    w=.473+.049*k
                    box(x,0,z+.061,w,.41,.109,paper,2)
                    for h in (.011,.112):
                        box(x,0,z+h,w+.038,.452,.019,[ruby,ink,oak][k],2)
                    box(x+w/2,0,z+.061,.043,.436,.118,[ruby,ink,oak][k],2,.006)
                continue
            for k,(u,v) in enumerate([(-.19,.087),(0,.087),(.19,.087),(-.096,.24),(.096,.24)]):
                if k>=3 and (i*3+j+k)%4==0:
                    continue
                z=floor+v
                r=.09
                length=rng.uniform(.42,.525)
                col=[ivory,'d6b381','fae6b8'][(k+j)%3]
                lathe(x+u,0,[(-length/2,r),(length/2,r)],col,2,9,Matrix.Rotation(pi/2,3,'X'),z)
                for s in (-1,1):
                    end=s*length/2
                    for k2,(rr,c) in enumerate([(.063,'b18953'),(.052,paper),(.027,dark)]):
                        a=end+s*(.003+.004*k2)
                        pts=[(x+u+rr*cos(t*tau/9),-a,z+rr*sin(t*tau/9)) for t in range(9)]
                        poly(pts if s>0 else pts[::-1],c)
                if k>=3:
                    for side in (-1,1):
                        t=side*(length/2-.039)
                        lathe(x+u,0,[(t-.017,.095),(t+.017,.095)],ruby if i%2 else teal,2,8,Matrix.Rotation(pi/2,3,'X'),z)
                if (i+j+k)%4==0:
                    for side in (-1,1):
                        y=side*(length*.5+.019)
                        stud(x+u,y,z,.045,ruby)
                        stud(x+u,y+side*.012,z,.021,honey)
    finish('detail_scroll_rack')


def coat():
    lathe(0,0,[(0,.149),(.044,.166),(.106,.133),(.163,.088),(.247,.092),
               (.307,.058),(1.21,.052),(1.29,.083),(1.372,.064),(1.57,.052),
               (1.65,.083),(1.724,.037),(1.78,.086),(1.839,.038)],dark,0,12)
    for z,r in ((.197,.097),(.31,.072),(1.27,.09),(1.648,.09),(1.837,.046)):
        disc(0,0,z,r,.038,gold)
    for i in range(4):
        a=pi*.25+i*pi/2
        u,v=cos(a),sin(a)
        beam((0,0,.23),(.403*u,.403*v,.069),.091,.077,oak)
        lathe(.401*u,.401*v,[(0,.055),(.036,.064),(.109,.041)],brass,1,8)
    for i in range(6):
        a=i*tau/6
        u,v=cos(a),sin(a)
        h=1.54 if i%2==0 else 1.36
        beam((0,0,h),(.285*u,.242*v,h+.072),.049,.059,oak)
        rod((.282*u,.242*v,h+.068),(.326*u,.273*v,h+.16),.037,brass)
        lathe(.326*u,.273*v,[(h+.143,.027),(h+.176,.048),(h+.204,.024)],gold,1,9)
    # Дорожная шляпа с лентой и пером.
    turn=Matrix.Rotation(-.252,3,'Y')
    lathe(-.354,0,[(-.042,.206),(-.013,.32),(.009,.319),(.032,.184),
                  (.153,.166),(.186,.13)],'57362d',2,20,turn,1.607)
    lathe(-.354,0,[(.048,.186),(.093,.18)],ruby,2,20,turn,1.607)
    for i in range(6):
        t=i/6
        a=(-.501-.172*t,-.126,1.61+.247*t)
        b=(-.501-.172*(t+1/6),-.126,1.61+.247*(t+1/6))
        rod(a,b,.011,honey)
        for sign in (-1,1):
            vane=[a,b,(b[0]+.042*sign,b[1]+.017,b[2]+.032)]
            poly(vane,'d6e1bb')
            poly(vane[::-1],'90beb0')
    # Плащ с фалдами, кантом, отложным воротником и застёжкой.
    rows=[]
    for h,w,d in ((.264,.293,.255),(.298,.292,.256),(.686,.232,.207),
                  (1.27,.181,.172),(1.48,.23,.184),(1.582,.138,.117),(1.668,.055,.047)):
        ring=[]
        for i in range(28):
            a=tau*i/28
            f=1+.095*sin(a*7)
            ring.append((.36+w*f*cos(a),d*f*sin(a),h+.032*cos(a*3)*(1.7-h)))
        rows.append(ring)
    for i in range(len(rows)-1):
        rings(rows[i:i+2],honey if not i else '963344' if i<4 else '6b213a',2,False)
    lathe(.36,0,[(1.524,.182),(1.62,.159),(1.692,.094),(1.693,.053)],'682538',2,15)
    for s in (-1,1):
        stud(.36,s*.19,1.484,.044,gold)
        stud(.36,s*.187,1.346,.022,brass)
    finish('detail_coat_rack')


def globe():
    # Собственная картография: берега, румбы и переходы через океан.
    material=bpy.data.materials.new('GuildAtlas')
    index=len(materials)
    materials.append(material)
    material.use_nodes=True
    material.use_backface_culling=True
    tree=material.node_tree
    bs=tree.nodes.get('Principled BSDF')
    bs.inputs['Roughness'].default_value=.59
    texture=tree.nodes.new('ShaderNodeTexImage')
    texture.location=(-501,80)
    image=bpy.data.images.new('Chart of the straits',512,256,alpha=False)
    images.append(image)
    texture.image=image
    tree.links.new(texture.outputs['Color'],bs.inputs['Base Color'])
    pixels=[]
    for j in range(256):
        y=j/256*pi
        for i in range(512):
            x=i/512*tau
            h=sin(3*x+1.6*sin(y*5))+.74*cos(4*x-6*y)+.45*sin(6*x+8*y)
            h+=.24*sin(x*11-y*27)+.14*cos(22*x+41*y)+.078*sin(65*x-29*y)
            h+=.03*rng.uniform(-1,1)
            color=(.68,.46,.184) if h>.97 else (.347,.383,.146) if h>.49 else (.036,.185,.217)
            if .414<h<.49:
                color=(.963,.713,.321)
            elif i%32==0 or j%32==0:
                color=tuple(min(1,v+.114) for v in color)
            if abs(128+53*sin(3*x+.7)-j)<1.86 and i%9<6:
                color=(.72,.083,.045)
            if j<17 or j>238:
                color=(.83,.773,.615)
            pixels.extend((*color,1))
    image.pixels.foreach_set(pixels)
    image.pack()
    lathe(0,0,[(0,.41),(.041,.44),(.088,.44),(.13,.351),(.161,.302),(.205,.187),
               (.276,.133),(.414,.085),(.474,.158),(.52,.177),(.576,.12)],dark,0,24)
    for z,r in ((.05,.448),(.163,.308),(.258,.149),(.468,.164),(.555,.143)):
        disc(0,0,z,r,.026,gold,1,24)
    for i in range(4):
        a=tau*i/4
        x,y=cos(a),sin(a)
        beam((.16*x,.16*y,.16),(.57*x,.57*y,.643),.063,.069,oak)
        rod((.568*x,.568*y,.643),(.699*x,.699*y,1.14),.046,brass)
    center=Vector((0,0,1.173))
    tilt=Matrix.Rotation(-.339,3,'Y')
    r=.571
    def point(i,j):
        a=i*tau/40
        b=j*pi/24-pi/2
        return center+tilt@Vector((r*cos(a)*cos(b),r*sin(a)*cos(b),r*sin(b)))
    for i in range(40):
        for j in range(24):
            coords=[(i,j),(i+1,j),(i+1,j+1),(i,j+1)]
            if j==0:
                coords.pop(1)
            if j==23:
                coords.pop(3)
            poly([point(a,b) for a,b in coords],'ffffff',index)
            UV[-1]=[(a/40,b/24) for a,b in coords]
    torus(center,.623,.028,gold,'Y',40)
    torus(center,.701,.039,brass,'Z',40)
    torus(center,.674,.009,honey,'Z',40)
    for i in range(32):
        a=i*tau/32
        box(.701*cos(a),.701*sin(a),1.214,.062 if i%4==0 else .03,.014,.011,
            honey,1,0,Matrix.Rotation(a,3,'Z'))
    for s in (-1,1):
        p=center+tilt@Vector((0,0,s*.556))
        q=center+tilt@Vector((0,0,s*.683))
        rod(p,q,.055,brass)
        lathe(*q.xy,[(-.036,.022),(0,.047),(.044,.018)],gold,1,10,tilt,q.z)
    finish('detail_globe')

def build():
    try:
        bpy.context.window.scene=scene
        for args in [('GuildWood',0,.67),('GuildBrass',.43,.41),('GuildWool',0,.89)]:
            surface(*args)
        bell()
        notice()
        signpost()
        planter()
        scrollrack()
        coat()
        globe()
        for key,obj in objects.items():
            obj.select_set(True)
            bpy.context.view_layer.objects.active=obj
            bpy.context.view_layer.update()
            print(key,len(obj.data.loop_triangles),tuple(round(v,3) for v in obj.dimensions))
            bpy.ops.export_scene.gltf(filepath=out+'/'+key+'.glb',export_format='GLB',use_selection=True,
                use_active_scene=True,export_animations=False,export_cameras=False,export_lights=False,
                export_vertex_color='ACTIVE',export_yup=True,export_extras=False)
            obj.select_set(False)
    finally:
        bpy.context.window.scene=old_scene
        for obj in list(scene.objects):
            mesh=obj.data
            bpy.data.objects.remove(obj,do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        for mat in materials:
            bpy.data.materials.remove(mat)
        for image in images:
            bpy.data.images.remove(image)


build()
