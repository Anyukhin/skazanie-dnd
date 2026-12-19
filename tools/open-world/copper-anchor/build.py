"""Интерьер «Медного якоря». Для одного вызова Blender MCP передать CITY_DIR
и перед этим файлом добавить общий префикс ../city-props/guild.py до def bell():.
В Blender -Y соответствует +Z в сцене игры, ось Z направлена вверх.
"""
scene.name='Штормберг · Медный якорь'
copper='bd6938'
patina='347973'
plaster='d8bf93'
boards=['9a5836','a05936','8e4e30','ae6841','945233']


def anchor(x,y,z,scale):
    def p(u,v):
        return (x+u*scale,y,z+v*scale)
    torus(p(0,.248),.053*scale,.017*scale,honey,'Y',16)
    rod(p(0,.205),p(0,-.224),.053*scale,copper)
    rod(p(-.139,.11),p(.139,.11),.042*scale,honey)
    for s in (-1,1):
        for i in range(5):
            def curve(t):
                return p(s*.197*t,-.221+.165*t*t)
            rod(curve(i/5),curve((i+1)/5),.041*scale,honey)
        shape=[p(s*.143,-.06),p(s*.248,.022),p(s*.231,-.124)]
        poly(shape if s<0 else shape[::-1],gold,1)
        poly(shape[::-1] if s<0 else shape,gold,1)


def bottle(x,y,z,a,c):
    lathe(x,y,[(z+t*a,r*a) for t,r in [(0,.124),(.047,.14),(.615,.136),(.732,.071),
         (.901,.057),(.908,.079),(.962,.078)]],c,2,10)
    disc(x,y,z+.99*a,.051*a,.092*a,light,0,8)
    disc(x,y,z+.395*a,.143*a,.245*a,paper,2,10)
    disc(x,y,z+.421*a,.145*a,.061*a,ruby if c==teal else brass,2,10)


def bar():
    # Сегменты дубовой лицевой стенки с накладными медными рамками.
    box(0,-.286,.473,4.03,.168,.896,dark,0,.026)
    for i in range(5):
        x=(i-2)*.775
        box(x,-.38,.503,.712,.047,.616,copper,1,.024)
        box(x,-.41,.503,.654,.032,.554,ink if not i%2 else teal,2,.014)
        for s in (-1,1):
            box(x+s*.29,-.431,.503,.014,.017,.508,brass,1)
            box(x,-.431,.503+s*.244,.582,.017,.014,gold,1)
        if i==2:
            discplate=Matrix.Rotation(pi/2,3,'X')
            lathe(x,-.438,[(-.01,.286),(.007,.286),(.018,.262)],brass,1,24,discplate,.507)
            lathe(x,-.461,[(-.01,.242),(.004,.242)],teal,2,24,discplate,.507)
            anchor(x,-.477,.49,.79)
        else:
            for a in range(8):
                def pt(k,r):
                    return (x+cos(tau*k/8)*r,-.441,.507+sin(tau*k/8)*r)
                poly([pt(a,.203 if a%2==0 else .127),pt(a+.5,.057),pt(a-.5,.057)],gold,1)
            stud(x,-.443,.507,.047,copper)
    for i in range(6):
        x=(i-2.5)*.775
        box(x,-.378,.498,.079,.117,.752,oak,0,.011)
        for z in (.198,.803):
            box(x,-.393,z,.098,.132,.068,brass,1,.007)
            stud(x,-.461,z,.014,honey)
        for z in (.287,.682):
            stud(x,-.445,z,.018,gold)
    for z,h,c in [(.067,.134,dark),(.147,.044,copper),(.85,.078,oak),(.89,.034,brass)]:
        box(0,-.321,z,4.079,.208,h,c,int(c in (brass,copper)),.011)
    for s in (-1,1):
        box(1.967*s,.041,.469,.122,.828,.909,oak,0,.013)
        for j in range(3):
            box(2.033*s,-.223+j*.249,.478,.027,.221,.683,boards[j],0,.006)
        for z in (.107,.862):
            box(2.041*s,.037,z,.038,.831,.064,copper,1)
    # Полки, кассовые ящики и ряды кухонных заказов под стойкой.
    for z in (.077,.399,.742):
        box(0,.102,z,3.83,.646,.069,oak,0,.009)
        box(0,.431,z,3.83,.019,.042,brass,1)
    for i in (-1,0,1):
        box(i*.96,.097,.402,.067,.623,.702,dark)
    for i in range(7):
        x=(i-3)*.51
        box(x,.386,.817,.493,.081,.105,dark,0,.004)
        stud(x,.436,.821,.024)
    for i in range(8):
        bottle(-1.781+i*.208,.208,.432,.255,[teal,'693620',ruby][i%3])
    for i in range(5):
        x=.26+i*.32
        box(x,.356,.601,.202,.013,.224,paper,2,0,Matrix.Rotation((i-2)*.045,3,'Y'))
        for k in range(4):
            box(x,.365,.642-.031*k,.133-.012*k,.006,.008,dark)
        stud(x,.368,.696,.016,ruby)
    for i in range(6):
        box(0,(i-2.5)*.159,.97,4.196,.157,.12,boards[i%5],0,.008)
    for s in (-1,1):
        box(s*2.045,0,.971,.102,.957,.118,copper,1,.013)
        box(0,s*.472,.969,4.111,.016,.072,copper,1)
        for i in range(26):
            box((i-12.5)*.153,s*.482,.964,.041,.009,.021,patina if i%5==1 else gold,1)
    finish('copper_bar')


def backbar():
    for i in range(15):
        box((i-7)*.245,.203,1.145,.241,.077,2.184,boards[i%5])
    for z in (.081,.752,1.312,1.833,2.221):
        box(0,0,z,3.88,.517,.111 if z<.1 else .076,dark,0,.011)
        box(0,-.256,z,3.885,.019,.026,copper,1)
    for i in range(5):
        x=(i-2)*.938
        box(x,0,1.149,.104,.489,2.298,oak,0,.009)
        for z in (.13,.779,1.339,1.858,2.21):
            box(x,-.249,z,.121,.043,.089,brass,1,.007)
            stud(x,-.269,z,.016,honey)
    for i in range(4):
        x=(i-1.5)*.938
        turn=Matrix.Rotation(pi/2,3,'X')
        lathe(x,0,[(-.19,.238),(-.052,.268),(.05,.268),(.18,.239)],oak,0,16,turn,.41)
        for d in (-.136,.122):
            lathe(x,0,[(d,.269),(d+.031,.269)],iron,1,16,turn,.41)
        lathe(x,0,[(.18,.208),(.189,.208)],light,0,16,turn,.41)
        stud(x,-.207,.363,.041,copper)
        box(x,-.235,.328,.031,.044,.09,gold,1)
        for j in range(3):
            for k in range(4):
                bottle(x+(k-1.5)*.187,-.065,[.793,1.353,1.874][j],
                       [.391,.388,.292][j]*rng.uniform(.78,1.05),[teal,ink,'713828',ruby,'43603f'][(i+j+k)%5])
    finish('copper_backbar')


def door():
    for i in range(8):
        box((i+.5)*.1625,0,1.125,.161,.071,2.25,boards[i%5],0,.007)
    for s in (-1,1):
        for h in (.155,1.115,2.095):
            box(.65,s*.049,h,1.289,.039,.123,dark,0,.009)
        for x in (.064,1.236):
            box(x,s*.054,1.125,.114,.041,2.242,dark,0,.007)
        for h in (.293,1.895):
            box(.279,.078*s,h,.553,.027,.077,iron,1,.009)
            box(.553,.078*s,h,.127,.025,.127,iron,1,.006,Matrix.Rotation(pi/4,3,'Y'))
            for x in (.077,.301,.55):
                stud(x,s*.096,h,.021,honey)
        box(1.121,.081*s,1.009,.143,.029,.243,copper,1,.012)
        stud(1.121,.103*s,1.086,.034,honey)
        torus((1.121,.119*s,1.019),.073,.014,gold,'Y',16)
        box(.65,.069*s,1.556,.44,.028,.44,ink,2,.014,Matrix.Rotation(pi/4,3,'Y'))
        anchor(.65,.102*s,1.531,.808)
    for z in (.293,1.895):
        disc(.032,0,z,.037,.234,brass,1,10)
    finish('copper_door')


def wall():
    box(0,0,1.93,2.99,.088,3.83,plaster,2)
    for x in (-1.428,0,1.428):
        box(x,0,1.93,.144,.158,3.86,dark,0,.01)
    for h in (.097,.932,3.764):
        box(0,0,h,2.994,.16,.173,oak,0,.013)
    for side in (-1,1):
        for i in range(7):
            box(side*(.168+.19*i),0,.511,.184,.131,.654,boards[i%5])
        beam((side*.057,0,1.035),(side*1.351,0,3.68),.113,.107,dark)
        beam((side*.059,0,3.012),(side*.431,0,3.67),.097,.097,oak)
    finish('copper_wall')


def stairs():
    x=-4.57
    run=5.9
    n=21
    for i in range(n):
        y=-3+(i+.5)*run/n
        h=4*(i+1)/n
        box(x,y,h-.051,1.671,run/n+.013,.102,boards[i%5],0,.007)
        box(x,y-run/n/2+.033,h-.141,1.659,.054,.096,dark)
        box(x,y-run/n/2-.006,h-.033,1.667,.018,.035,copper,1)
    for s in (-1,1):
        u=x+.768*s
        beam((u,-2.945,.042),(u,2.89,3.869),.114,.219,dark)
        beam((u,-2.954,1.083),(u,2.87,4.93),.119,.123,oak)
        beam((u,-2.934,.713),(u,2.87,4.545),.063,.053,dark)
        for i in range(22):
            y=-2.934+5.794*i/21
            h=.057+3.838*i/21
            if i%7==0:
                box(u,y,h+.513,.132,.134,1.127,dark,0,.009)
                box(u,y,h+1.092,.147,.152,.092,copper,1,.009)
                lathe(u,y,[(h+1.135,.06),(h+1.191,.081),(h+1.242,.022)],gold,1,8)
            else:
                lathe(u,y,[(h,.036),(h+.216,.034),(h+.283,.058),(h+.438,.029),(h+.99,.034)],oak,0,8)
    finish('copper_stairs')


def floorboards():
    # Границы проёма совпадают с маршрутом и обеими тетивами.
    for left,right,front,back in [(-5.75,-5.41,-4.75,4.75),(-3.73,5.75,-4.75,4.75),
                                  (-5.41,-3.73,-4.75,-3),(-5.41,-3.73,2.9,4.75)]:
        w=right-left
        d=back-front
        n=round(d/.29)
        box((left+right)/2,(front+back)/2,3.894,w,d,.065,dark)
        for i in range(n):
            y=front+d*(i+.5)/n
            cuts=[left,right] if w<3 else [left,left+2.55+(i%3)*.65,left+6.23+(i%2)*.715,right]
            for a,b in zip(cuts,cuts[1:]):
                box((a+b)/2,y,3.959,b-a-.009,d/n-.007,.082,rng.choice(boards),0,.004)
    for i in range(7):
        y=(i-3)*1.44
        left=-3.699 if -3.1<y<3.01 else -5.75
        box((left+5.75)/2,y,3.791,5.75-left,.177,.155,dark)
    for x in (-5.497,-3.643):
        box(x,-.05,3.855,.17,5.926,.278,dark,0,.008)
    # На этаже этот торец шахты непроходим. Ограждение лежит на краю настила.
    for i in range(9):
        x=-5.34+i*.19
        if i in (0,8):
            box(x,-3.04,4.48,.117,.117,.96,dark,0,.009)
            box(x,-3.04,4.992,.132,.132,.086,copper,1,.009)
        else:
            lathe(x,-3.04,[(4,.034),(4.31,.059),(4.441,.029),(4.92,.034)],oak,0,8)
    box(-4.58,-3.04,4.899,1.644,.124,.119,light,0,.011)
    finish('copper_floor')


def hearth():
    warm='c09972'
    box(0,.387,1.131,1.92,.166,2.214,'593731',0)
    box(0,0,.074,2.05,.964,.148,warm,2,.021)
    for s in (-1,1):
        for i in range(8):
            box(.799*s,0,.238+i*.19,.377,.793,.186,plaster if i%2 else warm,2,.009)
        for i in range(6):
            box(.804*s,-.411,.339+.212*i,.277,.047,.197,teal,2,.006)
            box(.804*s,-.438,.339+.212*i,.086,.013,.086,honey,1,0,Matrix.Rotation(pi/4,3,'Y'))
    for i in range(10):
        for j in range(5):
            box((j-2)*.241,.252,.199+i*.147,.236,.111,.139,['773724','a05633','b05e38'][(i+j)%3])
    for i in range(11):
        a,b=i*pi/11+.006,(i+1)*pi/11-.006
        rings([[(r*cos(t),y,.951+r*sin(t)) for t,y in ((a,-.414),(b,-.414),(b,.285),(a,.285))]
               for r in (.844,.616)],plaster if i%2 else warm,2)
    box(0,0,1.878,2,.916,.173,dark,0,.015)
    box(0,0,1.988,2.046,.947,.075,copper,1,.015)
    box(0,.147,2.237,1.846,.63,.443,plaster,2)
    for x in (-.68,-.46,.46,.68):
        bottle(x,-.306,2.026,.336,teal if abs(x)>.5 else ruby)
    rod((-.736,-.372,1.185),(.736,-.372,1.185),.043,iron)
    torus((0,-.372,1.087),.094,.014,iron,'Y',14)
    lathe(0,-.221,[(.52,.136),(.576,.229),(.756,.264),(.895,.198),(.927,.24)],iron,1,20)
    disc(0,-.221,.912,.248,.041,copper,1,20)
    disc(0,-.221,.933,.193,.011,'b65b22',2,18)
    for s in (-1,1):
        rod((.207*s,-.223,.861),(0,-.372,1.031),.022,iron)
    for y in (-.26,-.048,.173):
        rod((-.46,y,.219),(.46,y+.036,.219),.153,dark,0)
    for i in range(15):
        x,y=rng.uniform(-.4,.4),rng.uniform(-.31,.153)
        h=rng.uniform(.135,.329)
        lathe(x,y,[(.26,.051),(.31,.075),(.26+h,.004)],'ff8423',3,6)
    finish('copper_hearth')


def chandelier():
    for i in range(12):
        a,b=tau*i/12,tau*(i+1)/12
        def p(t,r,h):
            return (r*cos(t),r*sin(t),h)
        beam(p(a,.458,.165),p(b,.458,.165),.074,.095,dark)
        for h in (.126,.204):
            rod(p(a,.466,h),p(b,.466,h),.024,copper)
        if i%2==0:
            rod(p(a,.415,.104),p(a,.493,.185),.033,brass)
            x,y,z=p(a,.493,.176)
            lathe(x,y,[(.184,.031),(.224,.083),(.248,.077),(.257,.058)],copper,1,10)
            disc(x,y,.329,.037,.157,ivory,2,10)
            lathe(x,y,[(.403,.022),(.431,.032),(.494,.002)],honey,3,7)
        if i%3==0:
            rod(p(a,.429,.173),(0,0,.604),.021,iron)
            rod(p(a,.428,.167),(0,0,.106),.018,brass)
    lathe(0,0,[(0,.018),(.064,.091),(.124,.069),(.18,.024),(.591,.026),(.651,.137),(.68,.117)],gold,1,12)
    finish('copper_chandelier')

def build():
    try:
        bpy.context.window.scene=scene
        for args in [('GuildWood',0,.66),('WornCopper',.47,.38),('Enamel',.09,.46),('Fire',0,.72,True)]:
            surface(*args)
        bar()
        backbar()
        door()
        wall()
        stairs()
        floorboards()
        hearth()
        chandelier()
        for key,obj in objects.items():
            obj.select_set(True)
            bpy.context.view_layer.objects.active=obj
            bpy.context.view_layer.update()
            print(key,len(obj.data.loop_triangles),tuple(round(v,3) for v in obj.dimensions))
            bpy.ops.export_scene.gltf(filepath=out+'/'+key+'.glb',export_format='GLB',use_selection=True,
                use_active_scene=True,export_animations=False,export_cameras=False,export_lights=False,
                export_vertex_color='ACTIVE',export_yup=True,export_extras=False)
            for part in scene.objects:
                part.select_set(False)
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
