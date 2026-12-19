# Мельница Хольта. Стол, подставы и камень из artisan.py.
# Для запуска через Blender MCP передать CITY_DIR, определения guild.py
# до def bell(), затем artisan.py до def build(). Разделить millstone()
# после нижнего камня вызовом finish('MillBed'), верх назвать MillRunner.
scene.name='Митглайд · мельница Хольта'
try:
    bpy.context.window.scene=scene
    for args in [('GuildWood',0,.67),('GuildBrass',.43,.41),('GuildWool',0,.89)]:
        surface(*args)
    millstone()
    # Две стойки с опорными башмаками, железные скобы и медные нагели.
    for s in (-1,1):
        x=.812*s
        box(x,.31,1.28,.157,.165,1.92,oak,0,.016)
        for h in (.49,1.69,2.1):
            box(x,.31,h,.175,.183,.092,iron,1,.007)
            stud(x,.213,h,.025,gold)
        beam((x,.31,1.28),(.44*s,.31,1.7),.079,.09,light)
        box(x,-.004,1.779,.127,.91,.11,dark,0,.01)
        stud(x,-.46,1.78,.036)
    for s in (-1,1):
        box(0,.381*s,1.72,1.78,.098,.11,oak,0,.012)
        for i in (-1,1): stud(.59*i,.381*s-.06,1.72)
    # Воронка из клёпок с бирюзовым ободком.
    for i in range(12):
        t=i*tau/12
        def segment(h,r,offset):
            return (r*cos(t+offset),r*sin(t+offset),h)
        rings([[segment(h,r,a) for r,a in [(a1,.007),(a2,.007),(a2,.516),(a1,.516)]]
               for h,a1,a2 in [(1.37,.063,.109),(1.96,.406,.45)]],[oak,light,'ad6441'][i%3])
    for h,r,w,c,m in [(1.395,.129,.072,iron,1),(1.75,.338,.039,brass,1),(1.92,.454,.083,teal,0),(1.975,.47,.031,gold,1)]:
        band(0,0,h,r,.063,w,c,m,12)
    # Жёлоб над деревянной меркой, передняя часть свободна для подсыпки.
    for s in (-1,1):
        box(.166*s,-.834,.608,.036,.191,.107,oak,0,.007)
    box(0,-.834,.565,.32,.196,.035,light,0,.004)
    lathe(0,-.88,[(.008,.154),(.063,.179),(.328,.221)],oak,0,16)
    for h,r in [(.071,.186),(.293,.221)]:band(0,-.88,h,r,.018,.036,iron,1,16)
    disc(0,-.88,.333,.209,.017,dark,0,16)
    finish('MillFrame')
    # Верхний слой зерна опускается за стенками бункера.
    disc(0,0,1.837,.323,.078,honey,2,24)
    for i in range(130):
        a=tau*rng.random()
        r=.322*rng.random()**.5
        drop(r*cos(a),r*sin(a),1.875+.09*(1-r/.33),.023,[gold,honey,ivory][i%3],2)
    finish('MillGrain')
    for i in range(46):
        drop(rng.uniform(-.041,.041),rng.uniform(-.041,.041),rng.uniform(1.025,1.47),.016,honey,2)
    finish('MillFall')
    for i in range(52):
        drop(rng.uniform(-.046,.046),rng.uniform(-.971,-.936),rng.uniform(.35,.633),rng.uniform(.009,.025),ivory,2)
    finish('MillStream')
    box(0,-.833,.603,.223,.201,.045,ivory,2,.016)
    finish('MillHeap')
    lathe(0,-.88,[(0,.202),(.033,.162),(.106,.044),(.111,.025)],'f6e5c4',2,18)
    finish('MillFlour')
    objects['MillFlour'].location.z=.34
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=out+'/mittlayd-mill.glb',use_active_scene=True,
        export_animations=False,export_vertex_color='ACTIVE',export_yup=True)
    bpy.ops.wm.save_as_mainfile(filepath=out+'/mittlayd-mill.blend',copy=True,compress=True)
    print([(o.name,len(o.data.loop_triangles)) for o in scene.objects])
finally:
    bpy.context.window.scene=old_scene
