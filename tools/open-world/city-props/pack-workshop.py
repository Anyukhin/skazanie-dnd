"""Упаковка экспортов workshop.py в пустом процессе Blender."""
import bpy
from pathlib import Path

assert bpy.app.background
out = Path(__file__).parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = 'Штормберг · дом и трактир'
for i, key in enumerate(["sk_jug","sk_bowl_stew","sk_bread_loaf","sk_basket","stool","sk_table_round","sk_table_small","detail_writing_desk","book_5","extra_scroll_pile","extra_coin_pouch","detail_flower_bed","kenney_town_banner_green","kenney_town_banner_red","sk_fireplace","sk_hearth_fire","sk_brazier","sk_broom"]):
    bpy.ops.import_scene.gltf(filepath=str(out/(key+'.glb')), merge_vertices=True)
    obj, = bpy.context.selected_objects
    assert obj.type == 'MESH' and len(obj.data.color_attributes) and len(obj.data.uv_layers)
    obj.name = obj.data.name = key
    obj.location = ((i%5-2)*3.21, (i//5-1.5)*2.12, 0)
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        space = area.spaces.active
        space.shading.color_type = 'VERTEX'
        space.region_3d.view_distance = 15
        space.region_3d.view_location = (0,0,1.3)
assert len(scene.objects) == 18 and len(bpy.data.scenes) == 1
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'workshop.blend'),compress=True)
