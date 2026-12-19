"""Вызов через Blender MCP. OUT — абсолютный каталог town-hall.
Исходный комплект зданий остаётся без изменений.
"""
import bpy
import bmesh

previous=bpy.context.window.scene
assert bpy.context.mode=='OBJECT'
scene=bpy.data.scenes.new('Штормберг · пол ратуши')
try:
    bpy.context.window.scene=scene
    bpy.ops.import_scene.gltf(filepath=OUT+'/../building-kit.glb',merge_vertices=False)
    obj=next(o for o in scene.objects if o.name=='Realm_CrownBase')
    mesh=obj.data
    model=bmesh.new()
    model.from_mesh(mesh)
    # Ворс до ±5,47 м, кисти бахромы доходят до ±5,605 м.
    rug=[v for v in model.verts if -.00001<=v.co.z<=.04201 and abs(v.co.x)<=1.47001 and abs(v.co.y)<=5.60501]
    assert len(rug)==3600,len(rug)
    bmesh.ops.delete(model,geom=rug,context='VERTS')
    assert len(model.verts)==888 and len(model.faces)==444
    model.to_mesh(mesh)
    model.free()
    mesh.update()
    assert len(mesh.color_attributes)==1
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=obj
    obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT+'/crown-floor.glb',export_format='GLB',use_selection=True,
        use_active_scene=True,export_animations=False,export_cameras=False,export_lights=False,
        export_vertex_color='ACTIVE',export_yup=True,export_extras=False)
    print(obj.name,len(mesh.polygons))
finally:
    bpy.context.window.scene=previous
    mats=set()
    for item in list(scene.objects):
        data=item.data
        if data:
            mats.update(data.materials)
        bpy.data.objects.remove(item,do_unlink=True)
        if data and not data.users:
            bpy.data.meshes.remove(data)
    bpy.data.scenes.remove(scene)
    for m in mats:
        if m and not m.users:
            bpy.data.materials.remove(m)
