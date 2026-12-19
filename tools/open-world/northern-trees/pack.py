"""В чистом фоновом процессе упаковать экспорты build.py на трёх уровнях детализации."""
import bpy
from pathlib import Path

assert bpy.app.background
out=Path(__file__).parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.name='Северные рощи'
keys=['oak-a','oak-b','birch-a','birch-b','pine-a','pine-b']
for row, models in enumerate([keys+['elder'],[k+'-mid' for k in keys],['oak-far','birch-far','pine-far']]):
    for i, key in enumerate(models):
        bpy.ops.import_scene.gltf(filepath=str(out/(key+'.glb')), merge_vertices=True)
        obj, = bpy.context.selected_objects
        assert obj.type=='MESH' and len(obj.data.color_attributes)
        assert len(obj.data.materials)==(1 if row==2 else 2)
        assert abs(obj.dimensions.z-10)<.001
        obj.name=obj.data.name=key
        obj.location=((i*(2 if row==2 else 1)-3)*10,(row-1)*12,0)
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.shading.color_type='TEXTURE'
        area.spaces.active.region_3d.view_distance=70
        area.spaces.active.region_3d.view_location=(0,0,5)
assert len(scene.objects)==16 and len(bpy.data.scenes)==1
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'northern-trees.blend'),compress=True)
