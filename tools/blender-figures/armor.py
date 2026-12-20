"""Выкройки Quaternius для Blender MCP. Запуск и проверка описаны в README."""
import bpy
from math import cos, sin, pi
from mathutils import Vector

STYLES = {
    # ткань или основа, рельеф, окантовка, металл, шероховатость
    'padded': ('344b49', '527573', 'd4ac73', .04, .86),
    'leather': ('502920', '995435', 'd9a763', .06, .71),
    'studded': ('342427', '603f3f', 'd59b57', .20, .58),
    'hide': ('623d27', '9c6746', 'e2c29a', .04, .88),
    'chainshirt': ('36404c', '8a9eaf', 'd2b178', .36, .51),
    'scalemail': ('26433f', '65968a', 'd5ad61', .44, .44),
    'breastplate': ('456076', '849baa', 'd3a454', .49, .36),
    'halfplate': ('444958', '8794a2', 'e0b56d', .51, .38),
    'ringmail': ('492e23', 'b59874', 'c79353', .29, .59),
    'chainmail': ('223542', '7b96a5', 'ba854a', .42, .48),
    'splint': ('33262a', '81544a', 'db9a4c', .38, .51),
    'plate': ('344757', '708ca2', 'f1c47a', .54, .34),
    'cloak': ('232844', '42477a', 'dcb879', .05, .83),
}
TAU = 2*pi
STRAP = '522c20'
EDGE = '2a1c1a'


def rgb(code):
    return [((x/255+.055)/1.055)**2.4 for x in bytes.fromhex(code)]


def uv(u, v, loop=False):
    return [(i/u, j/v) for j in range(v+1) for i in range(u if loop else u+1)]


def grid(self, u, v, points, loop=False):
    start = len(self['v'])
    width = u if loop else u+1
    for (x,y,z), (hue, weight) in points:
        self['v'].append((x,-z,y))
        self['c'].append([min(1, n*weight) for n in rgb(hue)] + [1])
    for j in range(v):
        for i in range(u):
            a = start + j*width+i
            b = start + j*width+(i+1)%width
            self['f'].append((a, b, b+width, a+width))


def line(self, pts, r, color, sides=4):
    path = [Vector(p) for p in pts]
    rails = []
    last = None
    for j, p in enumerate(path):
        tangent = (path[min(len(path)-1, j+1)]-path[max(0, j-1)]).normalized()
        a = (tangent.orthogonal() if last is None else tangent.cross(last).cross(tangent)).normalized()
        rails.append((p, a*r, tangent.cross(a)*r))
        last = a

    def point(s, t):
        p, a, b = rails[round(t*(len(path)-1))]
        return p+cos(TAU*s)*a+sin(TAU*s)*b

    grid(self, sides, len(path)-1, [(point(s,t),(color,1)) for s,t in uv(sides,len(path)-1,True)], True)

def stud(self, p, r, color):
    x, y, z = p
    i = len(self['v'])
    for dx, dy, dz in ((1,0,0), (0,1,0), (-1,0,0), (0,-1,0), (0,0,.8), (0,0,-.8)):
        self['v'].append((x+r*dx, -z-r*dz, y+r*dy))
        self['c'].append(rgb(color)+[1])
    for a in range(4):
        b = (a+1)%4
        self['f'].extend([(i+a, i+b, i+4), (i+b, i+a, i+5)])

def link(self, p, w, h, color, r, tilt=0):
    line(self, [(p[0]+w*cos(a), p[1]+h*sin(a), p[2]+tilt*cos(a))
               for a in [i*TAU/10 for i in range(11)]], r, color, 4)

def finish(self, collection, material, key, fit):
    mesh = bpy.data.meshes.new(key + '-' + self['bone'])
    mesh.from_pydata(self['v'], [], self['f'])
    mesh.update()
    if mesh.validate():
        raise ValueError(self['bone'])
    mesh.polygons.foreach_set('use_smooth', [True]*len(mesh.polygons))
    attr = mesh.color_attributes.new(name='Tint', type='BYTE_COLOR', domain='POINT')
    attr.data.foreach_set('color', [v for color in self['c'] for v in color])
    mesh.materials.append(material)
    obj = bpy.data.objects.new(key+'-'+self['bone'], mesh)
    obj['anchor'], obj['item'], obj['fit'] = self['bone'], key, fit
    obj['lining'] = '#'+STYLES[key.removeprefix('armor-')][1]
    collection.objects.link(obj)
    return obj


def costume(style, female):
    base, accent, trim, _, _ = STYLES[style]
    heavy = style in ('plate', 'halfplate', 'splint')
    plate = style in ('plate', 'halfplate', 'breastplate')
    chain = style in ('chainshirt', 'chainmail', 'ringmail')
    shoulder = style not in ('leather', 'breastplate', 'chainshirt', 'cloak')
    panels = []
    top = 1.49 if female else 1.53
    belt = 1.052 if female else 1.079
    width = .162 if female else .19
    depth = .201 if female else .166

    def part(bone):
        p = {'bone':bone, 'v':[], 'f':[], 'c':[]}
        panels.append(p)
        return p

    if style == 'cloak':
        cape = part('spine_03')

        def drape(u, t):
            a = (u-.5)*2
            fold = (sin(8.5*pi*a+.5*t) + .35*cos(14*pi*a+1.1*t))*(1-.82*max(0,1-abs(t-.85)*7))
            x = a*(.166+.21*t)+.021*t*t
            y = top-.006-1.14*t-.037*a*a*(1-t)+(.10*a*a+.014*fold)*t**4
            z = -.221-.061*t+(.017+.05*t)*a*a+(.012+.02*t)*fold
            return x, y, z

        grid(cape, 80, 22, [(drape(s,t), (accent, .75+.27*sin(17*pi*s+.5*t)-.19*t)) for s,t in uv(80, 22)])
        for t, r, col in [(.971,.005,trim),(.984,.003,trim),(1,.008,base)]:
            line(cape, [drape(i/80,t) for i in range(81)], r, col)
        for u in (0,1):
            line(cape, [drape(u,t/22) for t in range(23)], .007, trim)
        for u in (.25,.5,.75):
            for d in (.026,.055):
                path = []
                for i in range(25):
                    a = i//6*pi/2
                    f = (i%6)/6
                    x,y,z = drape(u+d*((1-f)*sin(a)+f*cos(a)), .85+1.5*d*((1-f)*cos(a)-f*sin(a)))
                    path.append((x,y,z-.009))
                line(cape, path, .005, trim)
        # Накидка из трёх перекрывающихся складок. Открыта у горла.
        for j in range(3):
            def mantle(u,t):
                a = .55+u*(TAU-1.1)
                v = (j+t)/3
                return (.125+.129*v)*sin(a), top+.043-.112*v-.04*cos(a), -.019+(.177+.074*v)*cos(a)
            grid(cape, 42, 4, [(mantle(s,t), (accent,.52+.53*sin(pi*t))) for s,t in uv(42, 4)])
            line(cape, [mantle(i/42,1) for i in range(43)], .005, trim if j==2 else base)
        for side in (-1,1):
            stud(cape, (side*.101,top-.058,.151),.025,trim)
        line(cape, [(.202*(i/16-.5),top-.058-.041*sin(i*pi/16),.15+.016*sin(i*pi/16)) for i in range(17)],.005,trim)
        return panels

    chest = part('spine_03')
    waist = part('spine_01')

    # Выкройка по сечениям основы в T-позе. У кирасы выражено центральное ребро.
    def front(a,t,offset=0):
        x = (width*(.91+.13*sin(pi*t)) + offset)*sin(a)
        y = belt+.053+t*(top-belt-.08)-.066*t**4*max(0,cos(a))**2
        z = -.011+((depth if cos(a)>0 else .169)*(.96+.1*sin(pi*t)-.13*t**4)+offset)*cos(a)
        z += (.027 if plate else .007)*max(0,cos(a))**32*sin(pi*t)
        if style=='padded':
            z += .009*sin(18*a+5*pi*t)*sin(18*a-5*pi*t)
        return x, y, z

    grid(chest, 64, 24 if style=='padded' else 12, [(front(TAU*s,t), (base,.64+.35*sin(t*pi)+.09*cos(s*TAU*16))) for s,t in uv(64, 24 if style=='padded' else 12, True)], True)
    for t,col,r in [(0,EDGE,.012),(.035,trim,.004),(1,trim,.009),(.968,EDGE,.006)]:
        line(chest, [front(TAU*i/48,t,.003) for i in range(49)],r,col)
    for side in (-1,1):
        angle = side*.84
        line(chest, [front(angle+.08*side*sin(t*pi/14),t/14,.002) for t in range(15)],.009,STRAP if not plate else trim)
        for t in (.11,.52,.9):
            stud(chest, front(angle+.08*side*sin(t*pi),t,.012),.009,trim)
    # Воротник закрывает стык ткани и нагрудника.
    if plate or style in ('splint','hide','scalemail','chainmail'):
        def yoke(s,t):
            a = s*TAU
            x,y,z = front(a,1,.005)
            return x*(1-.48*t), y+t*(top+.015-y), z*(1-.32*t)-.026*t
        grid(chest, 40, 4, [(yoke(s,t), (accent if style=='hide' else base,.63+.35*t)) for s,t in uv(40,4,True)],True)
        for t in (.85,1):
            line(chest, [yoke(i/40,t) for i in range(41)],.006,trim if t==1 else EDGE)
    if plate:
        for side in (-1,1):
            for j in range(3):
                def ridge(u,t):
                    a = side*(.03+.7*u)
                    return front(a,.055+.14*j+.32*u+.092*t,.006+.011*sin(t*pi))
                grid(chest, 12, 5, [(ridge(s,t), (accent,.47+.54*t)) for s,t in uv(12, 5)])
                line(chest, [ridge(i/12,1) for i in range(13)],.004,trim)
        line(chest, [front(0,t/16,.012) for t in range(17)],.008,trim)
        for size in (.15,.086):
            line(chest, [front(sin(i*pi/2)*size,.73+cos(i*pi/2)*size,.014) for i in range(5)],.005,trim)
        stud(chest, front(0,.73,.021),.017, '68c8bf')
    elif style=='scalemail':
        for row in range(7):
            for col in range(-9,10):
                a = (col+.5*(row%2))*.228
                def scale(s,t):
                    return front(a+(s-.5)*.24,.088+.118*row+.135*t-.061*(1-t)*sin(pi*s),
                                 .004+.022*(1-t)+.004*sin(pi*s))
                grid(chest, 6, 3, [(scale(s,t), (trim if row in (0,6) else accent,.58+.36*sin(pi*s)+.18*(1-t))) for s,t in uv(6, 3)])
                line(chest, [scale(i/6,0) for i in range(7)],.0026,base)
    elif chain:
        large = style=='ringmail'
        for row in range(5 if large else 9):
            for col in range(-4 if large else -6,5 if large else 7):
                a = (col+.5*(row%2))*(.32 if large else .191)
                p = front(a,.14+row*(.18 if large else .092),.012)
                r = .022 if large else .016
                link(chest, p,r*max(.47,cos(a)),r*.92,accent if row else trim,.005 if large else .0038,-r*sin(a))
        if style=='chainmail':
            for j in range(2):
                line(chest, [front(-1+i/12,.76+.14*abs(i/12-1)-.075*j,.023) for i in range(25)],.01,STRAP if j else trim)
    elif style=='splint':
        for i in range(-9,10):
            def splint(s,t):
                return front(i*.188+(s-.5)*.166,.066+.84*t,.005+.012*sin(pi*s))
            grid(chest, 4, 8, [(splint(s,t), (accent,.78+.4*sin(pi*s))) for s,t in uv(4, 8)])
            for t in (.09,.91):
                stud(chest, splint(.5,t),.008,trim)
    elif style=='padded':
        for i in range(-7,8):
            for sign in (-1,1):
                line(chest, [front(i*.28+sign*.86*(j/24-.5),j/24,.008) for j in range(25)],.003,'ac925e',4)
    elif style=='hide':
        for i in range(28):
            a = i*TAU/28
            def tuft(s,t):
                return front(a+(s-.5)*.34*(.12+.92*t),1-(.24+.13*cos(i*4.3))*(1-t),.025+.015*sin(pi*t))
            grid(chest, 4, 5, [(tuft(s,t), (trim if i%3 else accent,.57+.42*sin(pi*s))) for s,t in uv(4, 5)])
        line(chest, [front(-1.1+2.25*i/22,.12+.59*i/22,.015) for i in range(23)],.021,STRAP)
    else:
        for j in range(4):
            def layer(s,t):
                return front((s-.5)*2.8,.11+.203*j+.173*t-.055*cos(pi*(s-.5)),.014-.01*t)
            grid(chest, 28, 4, [(layer(s,t), (accent,.48+.41*t)) for s,t in uv(28, 4)])
            line(chest, [layer(i/28,0) for i in range(29)],.005,EDGE)
            if style=='studded':
                for i in range(11):
                    stud(chest, layer((i+.5)/11,.45),.012,trim)
        if style=='leather':
            for sign in (-1,1):
                line(chest, [front(sign*(i/12-.65),i/20,.022) for i in range(20)],.014,STRAP)
            link(chest, front(0,.39,.031),.026,.026,trim,.006)

    # Пояс, пряжка и накладные пластины ниже подвижного стыка с грудью.
    buckle = -.32 if style in ('hide','leather','padded','studded','chainshirt') else 0

    def belt_point(a, t, radius=0):
        w = (.17 if female else .181)+.012*(1-t)
        return (w+radius)*sin(a),belt-.045+.139*t,-.019+(.177+radius-.009*t)*cos(a)

    grid(waist, 40, 8, [(belt_point(TAU*s,t), (STRAP if t<.69 else base,.72+.25*t)) for s,t in uv(40, 8,True)],True)
    for t,col,r in [(0,EDGE,.009),(.12,trim,.004),(.67,trim,.005),(.81,base,.012),(1,EDGE,.007)]:
        line(waist, [belt_point(TAU*i/40,t,.004) for i in range(41)],r,col)
    for j in range(12):
        stud(waist, belt_point((j+.5)*TAU/12,.38,.006),.008,trim)
    line(waist, [belt_point(a+buckle,t,.011) for a,t in [(-.22,.19),(.22,.19),(.22,.58),(-.22,.58),(-.22,.19)]],.008,trim)
    line(waist, [belt_point(buckle,.39,.021),belt_point(buckle+.22,.39,.021)],.005,trim)

    if style in ('ringmail','scalemail','hide','chainmail','splint','plate'):
        def apron(s,t):
            a = (s-.5)*.87
            return .204*sin(a), belt-.044-.21*t+.038*t*abs(s*2-1), -.022+(.194+.008*t)*cos(a)
        grid(waist, 12, 4, [(apron(s,t),(base,.94-.35*t)) for s,t in uv(12,4)])
        line(waist, [apron(i/12,1) for i in range(13)],.007,trim)
        for s in (0,1):
            line(waist, [apron(s,i/4) for i in range(5)],.005,trim)
        for j in range(3):
            stud(waist, apron(.5,.2+.2*j),.009,trim)
    for sign, suffix in [(-1,'r'), (1,'l')]:
        if shoulder:
            arm = part('upperarm_'+suffix)
            count = 3 if heavy else 2 if style in ('chainmail','scalemail','hide') else 1
            for j in range(count):
                def lamella(s,t):
                    phi = (s-.5)*3.94
                    r = (.124 if heavy else .106) - j*.009 + .016*sin(t*pi/1.5)
                    x = (.152 if female else .192)-.048+j*.054+.092*t
                    if j==0:
                        r -= .051*(1-t)**3
                    return sign*x, (1.418 if female else 1.456)+r*cos(phi),(-.054 if female else -.065)+r*sin(phi)
                grid(arm, 20, 7, [(lamella(s,t), (accent if j==0 else base,.55+.47*sin(pi*t*.8))) for s,t in uv(20, 7)])
                for t,r,color in [(1,.008,trim),(.9,.004,EDGE)]:
                    line(arm, [lamella(i/20,t) for i in range(21)],r,color)
                for s in (.13,.36,.64,.87):
                    stud(arm, lamella(s,.76),.008,trim)
        if heavy or style in ('chainmail','scalemail','ringmail','hide'):
            thigh = part('thigh_'+suffix)
            for j in range(3 if heavy or style=='scalemail' else 2):
                def guard(s,t):
                    a = (s-.5)*2.1+.2
                    return (sign*((.112 if female else .092)+(.119-.01*j)*sin(a)),
                            belt-.053-.061*j-.091*t+.021*(2*s-1)**2,
                            -.021+(.173-.014*j+.009*t)*cos(a))
                grid(thigh, 14, 4, [(guard(s,t), (accent if heavy else base,.51+.48*t)) for s,t in uv(14, 4)])
                line(thigh, [guard(i/14,1) for i in range(15)],.005,trim)
                for ss in (.12,.88):
                    stud(thigh, guard(ss,.57),.009,trim)
        if style in ('plate','splint'):
            for shin in (False,True):
                limb = part(('calf_' if shin else 'lowerarm_')+suffix)
                def cuff(s,t):
                    a = (s-.5)*4.45
                    if shin:
                        r = .087+.028*t+.019*sin(pi*t)
                        return sign*((.111 if female else .091)+r*sin(a)), .205+.323*t+.057*cos(a)*t**3, -.057+.03*t+(r+.013*t)*cos(a)
                    r = (.073 if female else .068)+.032*(1-t)
                    return sign*((.418 if female else .469)+.157*t), (1.418 if female else 1.456)+r*cos(a),(-.054 if female else -.065)+r*sin(a)
                grid(limb, 20, 8, [(cuff(s,t), (accent,.61+.25*cos((s-.5)*5)+.19*cos(s*TAU*7))) for s,t in uv(20, 8)])
                for t in (0,1):
                    line(limb, [cuff(i/20,t) for i in range(21)],.006,trim)
                line(limb, [cuff(.5,i/8) for i in range(9)],.006,trim if plate else base)
                if shin:
                    def knee(s,t):
                        a = (s-.5)*2.75
                        r = .127+.016*sin(pi*t)
                        return sign*((.111 if female else .091)+r*sin(a)), .487+.132*t+.021*(2*t-1)*cos(a), -.022+r*cos(a)
                    grid(limb, 16, 6, [(knee(s,t),(accent,.76+.24*sin(pi*t))) for s,t in uv(16,6)])
                    for row in (0,1):
                        line(limb, [knee(i/16,row) for i in range(17)],.006,trim)
                    stud(limb, knee(.5,.46),.016,trim)
    return panels


def export_one(folder, style, fit):
    key = 'cloak' if style=='cloak' else 'armor-'+style
    name = key+'-'+fit
    base = folder+'/armor-atelier/'+key+'/'+fit+'/'+name
    target = base+'.glb'
    previous = bpy.context.window.scene
    scene = bpy.data.scenes.new(name)
    material = bpy.data.materials.new(name)
    try:
        material.use_nodes = True
        nodes = material.node_tree.nodes
        tint = nodes.new('ShaderNodeVertexColor')
        tint.layer_name = 'Tint'
        bsdf = nodes.get('Principled BSDF')
        bsdf.inputs['Metallic'].default_value = STYLES[style][3]
        bsdf.inputs['Roughness'].default_value = STYLES[style][4]
        material.node_tree.links.new(tint.outputs['Color'],bsdf.inputs['Base Color'])
        objects = [finish(panel, scene.collection,material,key,fit) for panel in costume(style,fit=='female')]
        with bpy.context.temp_override(scene=scene,view_layer=scene.view_layers[0]):
            status = bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',use_active_scene=True,
                export_animations=False,export_cameras=False,export_lights=False,export_extras=True,
                export_vertex_color='MATERIAL',export_normals=True,export_yup=True)
            if 'FINISHED' not in status:
                raise RuntimeError(status)
        print(name,len(objects))
    finally:
        if bpy.context.window.scene != previous:
            bpy.context.window.scene = previous
        for obj in list(scene.objects):
            mesh = obj.data
            bpy.data.objects.remove(obj,do_unlink=True)
            bpy.data.meshes.remove(mesh)
        bpy.data.scenes.remove(scene)
        bpy.data.materials.remove(material)


def build(folder, styles=None):
    for style in styles or STYLES:
        for fit in ('male','female'):
            export_one(folder,style,fit)
