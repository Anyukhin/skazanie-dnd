"""Ремесленные предметы и фонтан Штормберга, оригинальные модели проекта.
Для запуска одним запросом Blender MCP передайте CITY_DIR и добавьте
перед этим файлом начало guild.py до строки «def bell():» (общие примитивы).
"""
scene.name='Штормберг · камень, медь и вода'
stone='ccbca3'
lime='ebd9b8'
slate='7d7a71'
shade='575957'
blue='16677a'
foam='d0fcf8'


def torch():
    # Ноль на стене. Чаша раскрыта кверху, фитиль на Y=.56, Z=.45 в игре.
    box(0,-.021,0,.148,.042,.335,iron,1,.014)
    for s in (-1,1):
        box(0,-.029,s*.171,.125,.043,.125,brass,1,.009,Matrix.Rotation(pi/4,3,'Y'))
        stud(0,-.054,s*.171,.028,honey)
    beam((0,-.049,-.105),(0,-.352,.068),.042,.052,iron,1)
    beam((0,-.046,.043),(0,-.351,.072),.056,.048,brass,1)
    lathe(0,-.354,[(.023,.069),(.068,.081),(.106,.067)],iron,1,8)
    rod((0,-.245,-.34),(0,-.421,.312),.074,dark,0)
    for i in range(5):
        h=.158+.027*i
        disc(0,-.337-h*.27,h,.052,.022,edge,0,9)
    lathe(0,-.449,[(.268,.038),(.294,.069),(.346,.073),(.452,.111),(.487,.113)],iron,1,10)
    for h,r in ((.301,.075),(.483,.124)):
        disc(0,-.45,h,r,.03,gold,1,10)
    for i in range(6):
        a=tau*i/6
        rod((.063*cos(a),-.45+.063*sin(a),.31),(.117*cos(a),-.45+.117*sin(a),.487),.017,brass)
    lathe(0,-.45,[(.491,.091),(.528,.082),(.56,.054)],'532516',0,10)
    finish('wall-torch')


def band(x,y,height,r,w,t,col,m=1,n=24):
    rows=[]
    for z,b in ((-t/2,r-w),(-t/2,r),(t/2,r),(t/2,r-w),(-t/2,r-w)):
        rows.append([(x+b*cos(i*tau/n),y+b*sin(i*tau/n),height+z) for i in range(n)])
    rings(rows,col,m,False)


def drop(x,y,z,r,col=foam,m=3):
    lathe(x,y,[(z-r,.32*r),(z,r),(z+r,.35*r)],col,m,6)


def pool(x,y,z,r,colors,n=40):
    # Непрозрачная глубина с мозаичным бликом, без сортировки прозрачных слоёв.
    def p(i,k):
        a=tau*i/n
        b=r*k/8
        h=.009*r*sin(i*tau*5/n+k*.74)*sin(k*1.41)
        return x+b*cos(a),y+b*sin(a),z+h
    for i in range(n):
        for k in range(8):
            f=[p(i,k),p(i,k+1),p(i+1,k+1),p(i+1,k)]
            col=colors[0 if k==7 else 1+int((sin(i*1.35+k*.6)+1)*1.48)]
            poly(f if k else f[:3],col,3)


def ripple(x,y,z,r,start,span,col):
    for i in range(12):
        def p(j,d):
            a=start+span*j/12
            b=r+d*sin(.13+2.88*j/12)
            return (x+b*cos(a),y+b*sin(a),z)
        poly([p(i,0),p(i,.011),p(i+1,.011),p(i+1,0)],col,3)


def spout(a):
    rows=[]
    for i in range(15):
        t=i/14
        r=.716+.507*t
        z=1.731+.58*t-1.872*t*t
        thickness=.047*(1-.38*t)
        ring=[]
        slope=.58-3.744*t
        length=math.hypot(.507,slope)
        for j in range(8):
            b=tau*j/8
            dx,dy=thickness*cos(b),thickness*sin(b)
            radial=r-dx*slope/length
            ring.append((radial*cos(a)-dy*sin(a),radial*sin(a)+dy*cos(a),z+dx*.507/length))
        rows.append(ring[::-1])
    for i in range(14):
        for j in range(8):
            poly([rows[i][j-1],rows[i][j],rows[i+1][j],rows[i+1][j-1]],
                 [foam,'71dbdc','4bc3cc','a2f5ea'][j%4],3)
    x,y=1.217*cos(a),1.217*sin(a)
    for i in range(9):
        b=rng.random()*tau
        u=rng.uniform(.016,.09)
        drop(x+cos(b)*u,y+sin(b)*u,.465+rng.random()**3*.139,rng.uniform(.011,.029))
    for j in range(3):
        ripple(x,y,.467+j*.001,.096+.068*j,a+j,4.85-j*.44,'99e8df')


def fountain():
    # Известняковые блоки с перевязкой и врезной бирюзовой полосой.
    lathe(0,0,[(0,1.708),(.051,1.774),(.12,1.774),(.18,1.677),(.47,1.647),
               (.545,1.705),(.55,1.482),(.19,1.447),(.142,1.408)],slate,2,48)
    band(0,0,.148,1.719,.08,.04,lime,2,48)
    for i in range(24):
        a=i*tau/24
        def row(z,r1,r2,offset):
            return [(r*cos(a+b+offset),r*sin(a+b+offset),z)
                    for b,r in ((-.126,r1),(-.126,r2),(.126,r2),(.126,r1))]
        rings([row(.177,1.629,1.666,0),row(.194,1.62,1.695,0),row(.47,1.62,1.692,0),
               row(.493,1.63,1.67,0)],[stone,'bfae93','d3c4a8'][i%3],2)
        rings([row(.514,1.479,1.705,.131),row(.54,1.454,1.742,.131),row(.603,1.454,1.742,.131),
               row(.63,1.495,1.697,.131)],lime if i%2 else 'dec9a7',2)
        box(1.698*cos(a),1.698*sin(a),.341,.14,.026,.14,teal,2,0,
            Matrix.Rotation(a+pi/2,3,'Z')@Matrix.Rotation(pi/4,3,'Y'))
        box(1.715*cos(a),1.715*sin(a),.341,.065,.021,.065,honey,1,0,
            Matrix.Rotation(a+pi/2,3,'Z')@Matrix.Rotation(pi/4,3,'Y'))
    for z in (.232,.451):
        band(0,0,z,1.708,.039,.028,lime,2,48)
    pool(0,0,.444,1.509,('137b84','21a5ad','22a1ae','29aeb3'),56)
    lathe(0,0,[(.17,.493),(.538,.471),(.582,.49),(.642,.401),(.708,.341),
               (1.176,.218),(1.318,.291),(1.343,.426),(1.402,.434)],stone,2,24)
    for z,r,h in ((.583,.493,.045),(.686,.385,.062),(1.26,.314,.058),(1.4,.455,.064)):
        disc(0,0,z,r,h,lime,2,24)
    for i in range(12):
        a=tau*i/12
        rod((.333*cos(a),.333*sin(a),.735),(.218*cos(a),.218*sin(a),1.18),.072,lime,2)
    lathe(0,0,[(1.365,.29),(1.416,.508),(1.50,.608),(1.675,.699),(1.745,.695),
               (1.747,.586),(1.513,.474)],stone,2,32)
    for z,r,h,c,m in ((1.424,.512,.045,lime,2),(1.57,.659,.055,teal,2),
                       (1.611,.683,.025,gold,1),(1.725,.736,.069,lime,2)):
        band(0,0,z,r,.116,h,c,m,32)
    pool(0,0,1.697,.615,('188c8e','29b4bf','2cb5c3','3dcdc5'),32)
    for i in range(8):
        a=i*tau/8+pi/8
        rod((.645*cos(a),.645*sin(a),1.704),(.762*cos(a),.762*sin(a),1.704),.143,brass)
        spout(a)
    # Позолоченные лепестки вокруг верхнего ключа.
    lathe(0,0,[(1.69,.178),(1.763,.165),(1.872,.098),(1.91,.123)],gold,1,16)
    for i in range(8):
        a=i*tau/8
        tip=(.245*cos(a),.245*sin(a),2.018)
        left=(.174*cos(a-.39),.174*sin(a-.39),1.864)
        right=(.174*cos(a+.39),.174*sin(a+.39),1.864)
        mid=(.22*cos(a),.22*sin(a),1.881)
        root=(.101*cos(a),.101*sin(a),1.751)
        for t in ((root,mid,left),(left,mid,tip),(mid,root,right),(tip,mid,right)):
            poly(t,honey,1)
            poly(t[::-1],brass,1)
    lathe(0,0,[(1.89,.081),(2.06,.044),(2.176,.102),(2.221,.056)],'6deded',3,12)
    drop(.012,.006,2.284,.034)
    for i in range(18):
        a=tau*i/18
        r=.119+.188*rng.random()
        drop(r*cos(a),r*sin(a),2.24-4.19*r*r,.018,foam)
    finish('detail_fountain')


def laundry():
    # Лохань стоит на двух коротких полозьях. Клёпки имеют толщину и внутренний борт.
    for sign in (-1,1):
        box(.266*sign,0,.053,.104,.706,.106,dark,0,.015)
    disc(0,0,.113,.414,.052,dark,0,20)
    n=22
    for i in range(n):
        a,b=i*tau/n+.003,(i+1)*tau/n-.003
        rows=[]
        for z,r in ((.086,.424),(.127,.44),(.486,.536),(.512,.542)):
            rows.append([(u*cos(t),u*sin(t),z) for t,u in ((a,r),(b,r),(b,r-.047),(a,r-.047))])
        rings(rows,[oak,'ad6845','824224',light][i%4])
    for h,r in ((.157,.458),(.398,.526),(.491,.551)):
        band(0,0,h,r,.032,.046,brass if h>.44 else iron,1,n)
    for sign in (-1,1):
        x=sign*.552
        for d in (-1,1):
            rod((sign*.472,d*.094,.345),(x,d*.094,.384),.047,iron)
        rod((x,-.11,.384),(x,.11,.384),.044,gold)
    pool(0,0,.391,.475,('103e58','1d6586','2d7891','19628a'),32)
    # Стиральная доска, гофрированная вставка, верхний валик.
    tilt=Matrix.Rotation(-.562,3,'X')@Matrix.Rotation(.051,3,'Y')
    origin=Vector((.135,.162,.52))
    def part(x,y,z,w,d,h,c,m=0):
        box(*(origin+tilt@Vector((x,y,z))),w,d,h,c,m,.004,tilt)
    part(0,0,0,.326,.032,.548,light)
    for sign in (-1,1):
        part(sign*.162,-.008,0,.039,.059,.605,oak)
    for i in range(13):
        part(0,-.021,.151-.026*i,.297,.034,.016,'9bafa3' if i%2 else '839d9c',1)
    part(0,-.015,.212,.301,.048,.077,edge)
    part(0,0,.274,.388,.058,.06,dark)
    def cloth(u,v):
        # Край белья свешивается через обруч.
        path=[(-.112,.411),(-.21,.434),(-.315,.462),(-.437,.53),(-.499,.55),
              (-.557,.543),(-.58,.492),(-.571,.415),(-.552,.316),(-.536,.255)]
        y,z=path[v]
        fold=.018*sin(u*5*pi+.28*v)+.009*cos(u*9*pi)
        return (-.116+.424*(u-.5)+.013*sin(v),y+fold*.36+.052*(u-.5)**2,
                z+fold+.014*cos(u*5) + .032*(u-.5))
    for j in range(9):
        for i in range(16):
            p=[cloth(i/16,j),cloth((i+1)/16,j),cloth((i+1)/16,j+1),cloth(i/16,j+1)]
            c='387c97' if i in (1,14) or j==7 else 'f3e7c7'
            poly(p,c)
            poly(p[::-1],c)
    for i in range(26):
        a=rng.uniform(-.63,1.05) if i<12 else rng.uniform(2.16,3.54)
        r=rng.uniform(.271,.405)
        drop(r*cos(a),r*sin(a),.399,rng.uniform(.012,.036),'c4eef0')
    finish('detail_washtub')


def washbasin():
    # Глазурованная фаянсовая чаша с настоящим дном, сливом и латунным краном.
    glaze='f8edd3'
    lathe(0,0,[(0,.349),(.053,.368),(.105,.313),(.129,.247),(.177,.214),
               (.31,.143),(.501,.116),(.582,.186),(.62,.251),(.662,.264)],'d3be99',2,24)
    for h,r,c in ((.051,.37,brass),(.137,.242,gold),(.543,.164,brass),(.606,.25,gold)):
        disc(0,0,h,r,.031,c,1,24)
    for i in range(12):
        a=tau*i/12
        rod((.181*cos(a),.181*sin(a),.206),(.113*cos(a),.113*sin(a),.483),.046,glaze,2)
    lathe(0,0,[(.603,.192),(.639,.287),(.692,.376),(.783,.444),(.873,.476),
               (.89,.462),(.899,.409),(.844,.394),(.738,.301),(.688,.181),(.68,.073)],glaze,2,40)
    band(0,0,.804,.463,.024,.062,teal,2,40)
    for h,r,w in ((.767,.446,.013),(.841,.479,.021),(.887,.48,.02)):
        band(0,0,h,r,.032,w,brass,1,40)
    for i in range(16):
        a=tau*i/16
        box(.464*cos(a),.464*sin(a),.806,.036,.012,.036,honey,1,0,
            Matrix.Rotation(a+pi/2,3,'Z')@Matrix.Rotation(pi/4,3,'Y'))
    disc(0,0,.689,.077,.023,brass,1,20)
    for i in range(6):
        a=tau*i/6
        disc(.047*cos(a),.047*sin(a),.702,.009,.006,shade,2,7)
    # Носик изогнут над чашей, краны расположены на площадке.
    box(0,.387,.889,.387,.145,.041,glaze,2,.014)
    lathe(0,.391,[(.903,.062),(.954,.045),(1.074,.029)],brass,1,14)
    points=[]
    for i in range(11):
        a=i*pi/10
        points.append((0,.268+.123*cos(a),1.066+.122*sin(a)))
    for i in range(10):
        rod(points[i],points[i+1],.052,gold)
    disc(0,.145,1.055,.046,.054,brass,1,12)
    disc(0,.145,1.022,.03,.017,'383629',2,12)
    drop(0,.145,.986,.014)
    for s in (-1,1):
        x=.124*s
        lathe(x,.38,[(.905,.041),(.934,.037),(.961,.021),(.98,.027)],gold,1,10)
        rod((x-.05,.38,.971),(x+.05,.38,.971),.024,brass)
        rod((x,.33,.971),(x,.43,.971),.024,brass)
        disc(x,.38,.992,.023,.017,ruby if s<0 else teal,2,10)
    finish('sk_washbasin')


def embroidery(pattern):
    # Роспись нанесена на само полотно. На изгибах нет вторых поверхностей.
    width,height=256,512
    red=(.576,.20,.205)
    pix=[]
    for j in range(height):
        for i in range(width):
            yarn=1+.040*sin(i*2.7)+.043*sin(j*2.23)+rng.uniform(-.041,.041)
            pix.extend((*[c*yarn for c in red],1))
    for outline,code in pattern:
        color=[x**(1/2.2) for x in linear(code)]
        pts=[((x+.389)*width/.778,(z-.363)*height/1.359) for x,z in outline]
        for j in range(max(0,int(min(p[1] for p in pts))),min(height,1+int(max(p[1] for p in pts)))):
            y=j+.5
            intersections=[]
            for k,(x1,y1) in enumerate(pts):
                x2,y2=pts[k-1]
                if (y1>y)!=(y2>y):
                    intersections.append(x1+(x2-x1)*(y-y1)/(y2-y1))
            intersections.sort()
            for k in range(1,len(intersections),2):
                start=max(0,round(intersections[k-1]))
                end=min(width,round(intersections[k]))
                for i in range(start,end):
                    p=4*(width*j+i)
                    f=.925+.072*cos((i+j)*1.32)
                    pix[p:p+3]=[v*f for v in color]
    mat=bpy.data.materials.new('Gilt brocade')
    mat.use_nodes=True
    mat.use_backface_culling=False
    materials.append(mat)
    image=bpy.data.images.new('Stormberg · brocade',width,height,alpha=False)
    images.append(image)
    image.pixels.foreach_set(pix)
    image.pack()
    tree=mat.node_tree
    tex=tree.nodes.new('ShaderNodeTexImage')
    tex.image=image
    tex.location=(-530,140)
    bs=tree.nodes.get('Principled BSDF')
    bs.inputs['Roughness'].default_value=.82
    tree.links.new(tex.outputs['Color'],bs.inputs['Base Color'])


def screen():
    # Три поворотные створки. Профиль ткани и вышивка совпадают с обеих сторон.
    fabric=len(materials)
    pattern=[]
    for j in range(3):
        angle=.334 if j!=1 else -.334
        turn=Matrix.Rotation(angle,3,'Z')
        root=Vector(((j-1)*.86,0,0))
        def local(x,y,z):
            return root+turn@Vector((x,y,z))
        def rail(x,y,z,w,d,h,c,m=0,b=.008):
            box(*local(x,y,z),w,d,h,c,m,b,turn)
        for s in (-1,1):
            x=.417*s
            rail(x,0,1.016,.082,.092,1.831,dark)
            rail(x,0,.108,.107,.116,.216,oak)
            rail(x,0,.055,.139,.147,.089,brass,1)
            rail(x,0,1.895,.106,.114,.072,brass,1)
            lathe(*local(x,0,0).xy,[(1.925,.025),(1.953,.047),(2.012,.011)],gold,1,8)
            for t in (-1,1):
                rail(x,t*.051,1.025,.024,.016,1.651,light)
        rail(0,0,.195,.806,.081,.099,oak)
        rail(0,0,1.861,.806,.081,.095,oak)
        for s in (-1,1):
            for h in (.2,1.863):
                rail(0,.044*s,h,.766,.014,.024,brass,1,0)
        def cloth(u,v,d=0):
            return local(u,.034*sin(9*pi*u+.48*v)+.012*cos(17*pi*u)-d,v-.028*cos(3*u))
        def sew(corners,c):
            if j==0:
                pattern.append((corners,c))
        for i in range(36):
            u,v=-.389+.778*i/36,-.389+.778*(i+1)/36
            for z,h,c in ((.257,.082,'683437'),(.339,.024,honey),(.363,1.359,'943f38'),
                          (1.722,.022,honey),(1.744,.103,'713637')):
                pts=[cloth(u,z),cloth(v,z),cloth(v,z+h),cloth(u,z+h)]
                if z==.363:
                    poly(pts,'ffffff',fabric)
                    UV[-1]=[(i/36,0),((i+1)/36,0),((i+1)/36,1),(i/36,1)]
                else:
                    poly(pts,c)
                    poly(pts[::-1],c)
        for i in range(7):
            x=(i-3)*.103
            for h in (.417,1.666):
                sew([(x-.034,h),(x,h-.036),(x+.034,h),(x,h+.036)],edge)
        # Вышитые колосья, центральная розетка в виде звезды.
        for sign in (-1,1):
            def sprig(t):
                return sign*(.065+.188*sin(t*pi)),.597+.899*t
            for i in range(24):
                x,z=sprig(i/24)
                a,b=sprig((i+1)/24)
                sew([(x-.006,z),(x+.006,z),(a+.006,b),(a-.006,b)],honey)
            for i in range(7):
                x,z=sprig((i+1)/8)
                for k in (-1,1):
                    arrow=.082*sign*k
                    shape=[(x,z),(x+arrow*.68,z+.021),(x+arrow,z+.095),(x+arrow*.25,z+.067)]
                    sew(shape if arrow>0 else shape[::-1],ivory if k>0 else edge)
        for i in range(8):
            a=tau*i/8
            def star(t,r):
                return (r*cos(t),1.061+r*sin(t)*1.46)
            sew([star(a-pi/6,.066),star(a,.153 if i%2==0 else .113),star(a+pi/6,.066),star(a,.021)],honey)
    for s in (-1,1):
        for h in (.442,1.019,1.588):
            y=-s*.149
            lathe(.43*s,y,[(h-.091,.031),(h-.071,.043),(h+.071,.043),(h+.091,.031)],gold,1,10)
            for t in (-1,1):
                box(s*.43+.067*t,y+s*.049,h,.128,.052,.086,brass,1,.008)
    embroidery(pattern)
    finish('detail_folding_screen')


def millstone():
    # Ручная мельница: резной камень вращается на цапфе, зерно идёт в глазок.
    for sign in (-1,1):
        box(0,.468*sign,.093,1.66,.196,.186,dark,0,.027)
        box(.566*sign,0,.21,.188,1.524,.182,oak,0,.021)
        for end in (-1,1):
            box(.563*sign,.651*end,.274,.197,.114,.057,iron,1,.009)
            disc(.563*sign,.651*end,.307,.03,.021,brass,1,7)
    for i in range(7):
        box(0,(i-3)*.214,.358,1.837,.209,.118,[oak,light,'a46032'][i%3],0,.007)
    lathe(0,0,[(.415,.739),(.458,.799),(.618,.799),(.647,.748)],slate,2,36)
    band(0,0,.497,.812,.042,.084,iron,1,36)
    for i in range(18):
        t=i*tau/18
        box(.816*cos(t),.816*sin(t),.503,.049,.022,.047,brass,1,0,Matrix.Rotation(t,3,'Z'))
    disc(0,0,.651,.746,.019,'594439',2,36)
    lathe(0,0,[(.664,.69),(.713,.748),(.916,.748),(.947,.705),(.951,.172),
               (.916,.126),(.699,.105)],'b3a68e',2,36)
    disc(0,0,.705,.102,.017,dark,2,16)
    band(0,0,.935,.229,.068,.025,lime,2,36)
    for i in range(28):
        t=i*tau/28
        for j in range(3):
            def p(k,l):
                r=.232+.143*k
                a=t+.045*k+l
                return r*cos(a),r*sin(a),.953
            poly([p(j,0),p(j+1,0),p(j+1,.023),p(j,.039)],slate)
            poly([p(j,.04),p(j+1,.024),p(j+1,.038),p(j,.06)],lime)
    # Отпечаток в муке совпадает с находкой при осмотре.
    x,y=-.323,-.244
    disc(x,y,.959,.092,.008,'e5d7b1',2,10)
    for i in range(5):
        a=.33+i*.58
        rod((x+.094*cos(a),y-.094*sin(a),.962),(x+.16*cos(a),y-.16*sin(a),.963),.028,'e5d7b1',2)
    x,y=.435,.225
    disc(x,y,.976,.132,.066,iron,1,12)
    disc(x,y,1.01,.094,.036,brass,1,12)
    lathe(x,y,[(1.025,.054),(1.095,.071),(1.267,.055),(1.316,.086),(1.371,.053)],light,0,12)
    disc(x,y,1.305,.084,.043,gold,1,12)
    for j in range(29):
        a=tau*rng.random()
        r=rng.uniform(.082,.235)
        drop(r*cos(a),r*sin(a),.957,rng.uniform(.009,.025),honey,2)
    finish('detail_millstone')

def build():
    try:
        bpy.context.window.scene=scene
        for args in [('GuildWood',0,.67),('GuildBrass',.43,.41),('GuildWool',0,.89)]:
            surface(*args)
        surface('Water',.035,.25)
        torch()
        fountain()
        laundry()
        washbasin()
        screen()
        millstone()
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
