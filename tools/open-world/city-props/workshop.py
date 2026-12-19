"""Вещи городских мастерских для открытого мира.
В Blender MCP передать CITY_DIR и начало guild.py до def bell():,
затем этот файл. Все предметы создаются во временной сцене.
"""
scene.name='Штормберг · дом и трактир'
clay='a85132'
glaze='e7d8b8'
moss='33764a'
sprout='91b942'


def strap(x,y,z,r,h,c=brass,m=1,n=18):
    rows=[]
    for t,b in ((-.5,.953),(-.5,1),(.5,1),(.5,.953)):
        rows.append([(x+r*b*cos(i*tau/n),y+r*b*sin(i*tau/n),z+t*h) for i in range(n)])
    rings(rows,c,m,False)


def fleck(x,y,z,rx,ry,c,m=2,a=0):
    poly([(x+rx*cos(t)*cos(a)-ry*sin(t)*sin(a),
           y+rx*cos(t)*sin(a)+ry*sin(t)*cos(a),z) for t in (tau*i/8 for i in range(8))],c,m)


def kitchen():
    # Гончарная глазурь, терракотовая ножка и ручка из гнутой глины.
    lathe(0,0,[(0,.092),(.026,.109),(.047,.094),(.099,.127),(.199,.14),(.267,.124),
                (.323,.079),(.361,.067),(.397,.083),(.427,.079),(.429,.062),
                (.372,.053),(.253,.087)],glaze,2,20)
    disc(0,0,.026,.108,.028,clay,2,20)
    disc(0,0,.106,.133,.026,teal,2,20)
    strap(0,0,.367,.077,.034,teal,2)
    strap(0,0,.407,.085,.023,brass)
    for i in range(14):
        a=tau*i/14
        turn=Matrix.Rotation(a+pi/2,3,'Z')@Matrix.Rotation(pi/4,3,'Y')
        box(.138*cos(a),.138*sin(a),.203,.048,.009,.048,teal,2,0,turn)
        box(.144*cos(a),.144*sin(a),.203,.021,.006,.021,honey,2,0,turn)
    points=[(.061,0,.349),(.136,0,.355),(.18,0,.329),(.198,0,.27),(.187,0,.197),(.132,0,.163)]
    for p,q in zip(points,points[1:]):
        rod(p,q,.038,teal,2)
    disc(0,0,.26,.081,.013,'4d3321',2,18)
    finish('sk_jug')

    # Похлёбка с луком, корнеплодами и зеленью.
    lathe(0,0,[(0,.086),(.019,.087),(.039,.112),(.078,.149),(.132,.178),(.149,.175),
                (.151,.164),(.119,.152),(.061,.108)],clay,2,20)
    strap(0,0,.138,.181,.019,glaze,2,20)
    strap(0,0,.114,.172,.013,teal,2,20)
    disc(0,0,.119,.157,.012,'b8481d',2,24)
    for x,y,r in [(-.068,.038,.046),(-.025,.007,.037),(.071,-.056,.043),(.022,.082,.025)]:
        strap(x,y,.129,r,.009,ivory,2,12)
    for i in range(25):
        a=i*2.39
        r=.127*(i/25)**.5
        x,y=r*cos(a),r*sin(a)
        if i%4==0:
            box(x,y,.131,.035,.025,.017,['e88936','e3b46c'][i%3==0],2,0,Matrix.Rotation(a,3,'Z'))
        else:
            fleck(x,y,.132+i*.00017,.012,.006,[moss,sprout,honey][i%3],2,a)
    finish('sk_bowl_stew')

    # Надрезы запекаются непосредственно в корке.
    def crust(i,j):
        a=i*tau/32
        t=-pi*.49+j*pi*.98/32
        x=.211*sin(t)
        y=.124*cos(a)*cos(t)
        cut=min(abs(x-.27*y-u) for u in (-.09,0,.09))
        z=.09+.09*sin(a)*cos(t)-(.013 if sin(a)>.43 and cut<.017 else 0)
        return (x,y,z),cut
    for j in range(32):
        for i in range(32):
            quad=[crust(u,v) for u,v in ((i,j),(i+1,j),(i+1,j+1),(i,j+1))]
            crumb=sum(q[1] for q in quad)/4<.018 and sum(q[0][2] for q in quad)/4>.114
            poly([p for p,d in quad],'ffdc8a' if crumb else ['d28031','dc8938','df913e'][int(sin((i+.5)*tau/32)+1)])
    for i in range(13):
        x=rng.uniform(-.135,.135)
        y=rng.uniform(-.067,.067)
        lift=.091+.09*max(0,1-(x/.211)**2-(y/.124)**2)**.5
        fleck(x,y,lift,.008,.003,ivory,2,rng.random()*pi)
    finish('sk_bread_loaf')


def weave():
    # Чередование лозы перед стойкой и за ней.
    disc(0,0,.033,.266,.066,dark,0,24)
    for j in range(7):
        strips=[]
        for v in (0,1):
            row=[]
            for i in range(49):
                a=tau*i/48
                r=.262+.084*sin((j+v)*.247)+.009*cos(a*12+j*pi)
                row.append((r*cos(a),r*sin(a),.054+.042*j+.04*v))
            strips.append(row)
        for i in range(48):
            pts=[strips[0][i],strips[0][i+1],strips[1][i+1],strips[1][i]]
            poly(pts,[light,'bf894d','a06734'][j%3],0)
            poly(pts[::-1],oak,0)
    for i in range(24):
        a=i*tau/24
        rod((.266*cos(a),.266*sin(a),.055),(.346*cos(a),.346*sin(a),.346),.019,dark,0)
    for h in (.344,.367):
        strap(0,0,h,.363,.022,edge if h<.36 else dark,0,24)
    for s in (-1,1):
        a=[(.344*cos(i*pi/16),s*.022,.333+.304*sin(i*pi/16)) for i in range(17)]
        for p,q in zip(a,a[1:]):
            rod(p,q,.034,light,0)
    for x in (-.075,0,.075):
        box(x,0,.63,.062,.088,.048,dark,0,.006)
    finish('sk_basket')


def joinery():
    for s in (-1,1):
        for t in (-1,1):
            rod((.168*s,.168*t,.007),(.121*s,.121*t,.453),.067,oak,0)
            disc(.163*s,.163*t,.036,.038,.044,dark,0,8)
            disc(.128*s,.128*t,.412,.041,.039,brass,1,8)
        box(0,.154*s,.148,.316,.04,.039,light)
        box(.15*s,0,.188,.041,.315,.041,light)
    lathe(0,0,[(.414,.187),(.446,.225),(.492,.235),(.521,.217)],oak,0,14)
    strap(0,0,.458,.234,.019,teal,0,14)
    for i in range(8):
        a=tau*i/8
        disc(.161*cos(a),.161*sin(a),.521,.011,.005,brass,1,6)
    finish('stool')

    lathe(0,0,[(0,.165),(.079,.193),(.111,.145),(.165,.102),(.221,.137),(.263,.093),
                (.481,.085),(.563,.133),(.621,.122),(.662,.273)],dark,0,12)
    for h,r in [(.102,.166),(.242,.134),(.562,.143)]:
        disc(0,0,h,r,.03,brass,1,12)
    for i in range(4):
        a=tau*i/4+pi/4
        x,y=.519*cos(a),.519*sin(a)
        beam((0,0,.28),(x,y,.054),.098,.089,oak)
        lathe(x,y,[(0,.081),(.062,.066),(.091,.077)],dark,0,8)
        beam((0,0,.424),(x,y,.69),.087,.076,oak)
    lathe(0,0,[(.648,.68),(.689,.76),(.768,.767),(.781,.745)],oak,0,32)
    strap(0,0,.708,.774,.049,teal,0,32)
    strap(0,0,.744,.779,.018,brass,1,32)
    for i in range(16):
        a=tau*i/16
        box(.779*cos(a),.779*sin(a),.707,.039,.016,.034,honey,1,0,Matrix.Rotation(a+pi/2,3,'Z'))
    for i in (-3,-2,-1,0,1,2,3):
        y=i*.187
        box(0,y,.782,2*(.734**2-y*y)**.5,.008,.003,dark,0)
    finish('sk_table_round')

    for desk in (False,True):
        w,d,h=(2.18,.98,.82) if desk else (.88,.88,.77)
        for s in (-1,1):
            for t in (-1,1):
                x,y=s*(w/2-.117),t*(d/2-.117)
                lathe(x,y,[(0,.066),(.056,.076),(.11,.053),(.475,.047),(.536,.079),(h-.062,.072)],dark,0,8)
                disc(x,y,.094,.069,.025,brass,1,8)
            box(s*(w/2-.117),0,.193,.068,d-.198,.061,light)
            box(0,s*(d/2-.119),h-.178,w-.184,.094,.179,oak,0,.008)
            box(s*(w/2-.117),0,h-.178,.096,d-.188,.179,oak)
        for i in range(5):
            box(0,(i-2)*d/5,h-.041,w,d/5-.004,.082,[light,'ac673e','9a5934',light,'b16a3d'][i],0,.009)
        if desk:
            for i in (-1,0,1):
                box(i*.615,-d/2+.065,h-.177,.569,.072,.149,dark,0,.009)
                box(i*.615,-d/2+.026,h-.177,.516,.026,.109,teal)
                stud(i*.615,-d/2+.003,h-.177,.041)
            box(0,0,h+.003,w*.623,d*.81,.006,ink)
            for s in (-1,1):
                box(s*w*.302,0,h+.006,.009,d*.78,.004,gold,1)
                box(0,s*d*.386,h+.006,w*.606,.009,.004,gold,1)
        finish('detail_writing_desk' if desk else 'sk_table_small')


def paperworks():
    # Переплёт с золотым тиснением и застёжкой.
    for sign in (-1,1):
        box(0,0,.045+sign*.038,.336,.428,.016,'753430',0,.005)
    box(-.157,0,.045,.032,.42,.089,'572934',0,.007)
    for i in range(4):
        box(-.157,-.15+i*.101,.045,.044,.014,.091,brass,1)
    box(0,0,.045,.306,.394,.066,paper,2)
    for sign in (-1,1):
        box(.133*sign,0,.092,.008,.384,.004,gold,1)
        box(0,.188*sign,.092,.273,.008,.004,gold,1)
        box(.141,sign*.187,.093,.052,.054,.006,brass,1)
    box(.155,0,.055,.041,.045,.082,brass,1,.004)
    box(0,0,.095,.154,.154,.006,teal,2,0,Matrix.Rotation(pi/4,3,'Z'))
    for i in range(8):
        def p(j,r):
            a=j*tau/8
            return r*cos(a),r*sin(a),.101
        poly([p(i,.085 if i%2==0 else .058),p(i+.5,.026),p(i-.5,.026)],gold,1)
    disc(0,0,.102,.017,.007,honey,1,8)
    finish('book_5')

    for i in range(3):
        y,z=[(-.103,.079),(.099,.079),(.003,.206)][i]
        length=.58-.03*i
        turn=Matrix.Rotation(pi/2,3,'Y')
        lathe(0,y,[(-length/2,.078),(length/2,.078)],ivory if i==1 else paper,2,12,turn,z)
        for side in (-1,1):
            t=side*length/2
            for j,(r,c) in enumerate([(.062,'ad7a47'),(.052,ivory),(.038,edge),(.026,'663f2c')]):
                coords=[(t+side*(.003+j*.003),y+r*cos(k*tau/12),z+r*sin(k*tau/12)) for k in range(12)]
                poly(coords if side>0 else coords[::-1],c)
            x=side*length*.245
            lathe(0,y,[(x-.018,.084),(x+.018,.084)],teal if i==1 else ruby,2,12,turn,z)
    disc(.12,.003,.291,.043,.023,ruby,2,12)
    disc(.12,.003,.307,.019,.009,gold,1,8)
    finish('extra_scroll_pile')

    # Складки кожаного кошеля, витой шнур, чеканка на монетах.
    rows=[]
    for h,r,k in [(0,.089,0),(.044,.129,.03),(.137,.142,.06),(.239,.109,.13),(.278,.066,.19),(.343,.102,.28)]:
        row=[]
        for i in range(24):
            a=tau*i/24
            b=r*(1+k*sin(6*a))
            row.append((b*cos(a),b*sin(a),h+.08*k*cos(3*a)))
        rows.append(row)
    rings(rows,'934632',0,False)
    rim=[(x*.835,y*.835,z-.019) for x,y,z in rows[-1]]
    rings([rows[-1],rim,[(x*.57,y*.57,.28) for x,y,z in rim]],'78422b',0,False)
    disc(0,0,.303,.066,.013,dark,0,20)
    for h in (.263,.279):
        strap(0,0,h,.085,.014,honey,1,16)
    for s in (-1,1):
        rod((0,-.074,.271),(.058*s,-.133,.182),.013,edge,0)
        lathe(.058*s,-.133,[(.153,.014),(.181,.019)],gold,1,8)
    for i in range(5):
        a=tau*i/5
        disc(.028*cos(a),.028*sin(a),.311+i*.008,.038,.011,gold,1,10)
    stud(0,-.145,.135,.033,gold)
    finish('extra_coin_pouch')


def flowerbed():
    # Вместо тяжёлых сфер отдельные розетки и стебли между плитами.
    box(0,0,.169,2.77,1.04,.338,'a09182',2,.023)
    box(0,0,.324,2.51,.806,.079,'52402e',2)
    for s in (-1,1):
        for i in range(7):
            x=(i-3)*.417
            box(x,.49*s,.205,.405,.165,.41,'cfbe98' if i%2 else 'b9a886',2,.016)
            box(x,.49*s,.41,.414,.205,.053,'e6d3ac',2,.008)
        box(1.37*s,0,.201,.174,.82,.402,'beaa86',2,.015)
        box(1.37*s,0,.41,.201,.82,.053,'e6d3ac',2,.009)
    for j in range(26):
        x=(j%9-4)*.277+rng.uniform(-.046,.043)
        y=(j//9-1)*.233+rng.uniform(-.056,.045)
        h=rng.uniform(.508,.784)
        for i in range(7):
            a=i*2.39+j
            mid=(x+.08*cos(a),y+.08*sin(a),.457)
            tip=(x+.161*cos(a),y+.161*sin(a),rng.uniform(.394,.528))
            for s in (-1,1):
                leaf=[(x,y,.352),mid,tip]
                leaf.insert(1,(mid[0]+s*.054*sin(a),mid[1]-s*.054*cos(a),.425))
                poly(leaf,sprout if s>0 else moss)
                poly(leaf[::-1],moss)
        if j%5==1:
            continue
        rod((x,y,.351),(x,y,h),.018,moss,2)
        for i in range(6):
            a=tau*i/6
            def tip(r,offset,z):
                return x+r*cos(a+offset),y+r*sin(a+offset),h+z
            shape=[tip(.012,0,0),tip(.069,-.46,.029),tip(.092,0,.042),tip(.069,.46,.029)]
            poly(shape,[ivory,'d03e36','e7a729','ea6b63'][j%4])
            poly(shape[::-1],ruby)
        disc(x,y,h+.023,.031,.026,honey,2,6)
    finish('detail_flower_bed')


def flags():
    for key,c,border in [('green',sea,'2c8a83'),('red',ruby,'be4541')]:
        rod((0,-.59,1.93),(0,.59,1.93),.061,oak,0)
        for side in (-1,1):
            rod((0,side*.541,1.93),(0,side*.603,1.93),.092,gold)
        def cloth(u,v,offset=0):
            return .021*sin(u*12+v*.63)+offset,u,v+.405*abs(u)*max(0,1-v*1.6)
        for i in range(20):
            a,b=(i-10)*.048,(i-9)*.048
            for z,h,paint in ((0,.074,honey),(.074,.05,border),(.124,1.565,c),(1.689,.064,border),(1.753,.032,honey),(1.785,.157,c)):
                row=[cloth(a,z),cloth(b,z),cloth(b,z+h),cloth(a,z+h)]
                col=honey if i in (0,19) else paint
                poly(row,col)
                poly(row[::-1],col)
        for s in (-1,1):
            for i in range(8):
                def star(k,r):
                    a=tau*k/8
                    return s*.032,r*cos(a),1.043+r*sin(a)*1.45
                triangle=[star(i,.327 if i%2==0 else .213),star(i+.5,.079),star(i-.5,.079)]
                poly(triangle if s>0 else triangle[::-1],ivory if i%2 else gold,2)
            center=[star(i,.068) for i in range(8)]
            poly(center if s>0 else center[::-1],honey,2)
        finish('kenney_town_banner_'+key)


def fire():
    # Изразцовый камин с открытой нишей. Дрова ставятся из плана комнаты.
    stone='c9b392'
    lightstone='e5cead'
    brick='83452d'
    box(0,.255,.941,1.97,.18,1.735,dark,0)
    box(0,0,.048,2.03,.82,.096,stone,2,.014)
    for s in (-1,1):
        for i in range(7):
            box(s*.781,-.037,.214+.213*i,.449,.668,.209,stone if i%2 else 'b89f84',2,.011)
        box(s*.781,-.384,.918,.178,.081,1.42,teal,2,.009)
        for i in range(5):
            box(s*.781,-.438,.343+.26*i,.106,.017,.106,gold,1,0,Matrix.Rotation(pi/4,3,'Y'))
        for z in (.132,1.563):
            box(.777*s,-.056,z,.499,.768,.119,lightstone,2,.014)
    for i in range(6):
        for j in range(4):
            box((j-1.5)*.274,.141,.174+i*.165,.262,.064,.148,brick if (i+j)%3 else '9c5130',2)
    for i in range(9):
        a,b=i*pi/9+.008,(i+1)*pi/9-.008
        rows=[]
        for r in (.551,.795):
            rows.append([(cos(t)*r,y,.844+sin(t)*r) for t,y in ((a,-.418),(b,-.418),(b,.12),(a,.12))])
        rings(rows,lightstone if i%2==0 else stone,2)
    box(0,0,1.663,2.04,.807,.145,stone,2,.016)
    box(0,-.021,1.795,2.15,.887,.148,dark,0,.017)
    box(0,-.024,1.882,2.166,.914,.047,light,0,.01)
    for s in (-1,1):
        box(s*.677,-.317,1.922,.492,.168,.085,brass,1,.009)
    finish('sk_fireplace')

    def flames(z,scale):
        for i in range(10):
            a=tau*i/10
            pt=Vector((cos(a)*.194,sin(a)*.113,0)) if i else Vector((0,0,0))
            size=rng.uniform(.25,.42) if i else .545
            rows=[]
            for h,r,x in [(0,.071,0),(.32,.107,-.01),(.65,.053,.038),(1,.006,-.022)]:
                rows.append([Vector((0,0,z))+scale*(pt+Vector((r*cos(k*tau/6)+x,r*sin(k*tau/6),h*size))) for k in range(6)])
            rings(rows,'ffab27' if i%3 else 'ff6024',3)
    for i in range(3):
        rod((-.357,-.186+i*.172,.083),(.357,-.157+i*.172,.087),.142,oak if i==0 else dark,0)
    flames(.104,1)
    finish('sk_hearth_fire')
    lathe(0,0,[(0,.27),(.057,.295),(.135,.211),(.203,.089),(.628,.081),(.728,.206),
                (.856,.339),(.983,.376),(.989,.326),(.883,.242)],iron,1,12)
    for h,r in ((.058,.293),(.201,.112),(.643,.116),(.991,.39)):
        strap(0,0,h,r,.044,gold,1,12)
    for i in range(8):
        a=tau*i/8
        rod((.108*cos(a),.108*sin(a),.647),(.37*cos(a),.37*sin(a),.991),.036,brass)
    flames(.938,1.06)
    finish('sk_brazier')


def broom():
    rod((0,0,.214),(0,0,1.397),.044,oak,0)
    lathe(0,0,[(1.36,.028),(1.392,.041),(1.423,.022)],brass,1,10)
    for i in range(12):
        a=tau*i/12
        lower=.103 if i%2 else .078
        rod((lower*cos(a),.71*lower*sin(a),.018),(.016*cos(a),.016*sin(a),.368),.041,
            ['bd8840','d9a855','c5954a'][i%3],2)
    for z in (.234,.262,.338):
        disc(0,0,z,.075 if z<.3 else .054,.026,'80402b',0,12)
    finish('sk_broom')

def build():
    try:
        bpy.context.window.scene=scene
        for args in [('GuildWood',0,.67),('GuildBrass',.43,.41),('GuildWool',0,.89)]:
            surface(*args)
        surface('Embers',0,.86,True)
        kitchen()
        weave()
        joinery()
        paperworks()
        flowerbed()
        flags()
        fire()
        broom()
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
