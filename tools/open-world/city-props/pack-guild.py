"""Упаковка семи экспортов guild.py в пустом процессе Blender."""
import bpy
from pathlib import Path

assert bpy.app.background
out = Path(__file__).parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = 'Штормберг · площадь и ратуша'
for i, key in enumerate(('detail_bell_frame', 'detail_notice_board', 'detail_sign_post_city',
                         'detail_street_planter', 'detail_scroll_rack', 'detail_coat_rack', 'detail_globe')):
    bpy.ops.import_scene.gltf(filepath=str(out/(key+'.glb')), merge_vertices=True)
    obj, = bpy.context.selected_objects
    assert obj.type == 'MESH' and len(obj.data.color_attributes) and len(obj.data.uv_layers)
    obj.name = obj.data.name = key
    obj.location = ((i%4-1.5)*3.35, (i//4-.5)*3.62, 0)
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        space = area.spaces.active
        space.shading.color_type = 'VERTEX'
        space.region_3d.view_distance = 15
        space.region_3d.view_location = (0,0,1.3)
assert len(scene.objects) == 7 and len(bpy.data.scenes) == 1
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'guild.blend'),compress=True)
