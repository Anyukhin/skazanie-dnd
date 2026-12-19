# В отдельном пустом процессе упаковываем только утверждённые экспорты.
# Моделирование и материалы — craft.py, исполняется через Blender MCP.
import bpy
from pathlib import Path
out=Path(__file__).parent
assert bpy.app.background
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.name='Штормберг · ремесло'
for i,key in enumerate(["bench","sk_lamp_post","detail_scales_table","sk_table_royal","detail_potion_cabinet","kenney_town_stall_green","kenney_town_stall_red"]):
    bpy.ops.import_scene.gltf(filepath=str(out/(key+'.glb')),merge_vertices=True)
    objects=list(bpy.context.selected_objects)
    meshes=[o for o in objects if o.type=='MESH']
    assert len(meshes)==1 and len(meshes[0].data.color_attributes) and len(meshes[0].data.uv_layers),key
    obj=meshes[0]
    obj.name=key
    obj.data.name=key
    obj.location=((i%4)*3.55,(i//4)*4.3,0)
    if key=='detail_potion_cabinet':
        obj.rotation_euler.z=3.141592653589793
bpy.ops.object.select_all(action='DESELECT')
assert len(scene.objects)==7 and len(bpy.data.scenes)==1
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=str(out/'stormberg-craft.blend'),compress=True)
print('Saved one scene, seven meshes.',len(bpy.data.materials))
