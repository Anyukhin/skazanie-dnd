"""Упаковка экспортов Blender MCP в отдельном пустом процессе Blender."""
import bpy
from pathlib import Path

assert bpy.app.background
out = Path(__file__).parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = 'Штормберг · крепость портовой стражи'
for key, position in [('keep',(0,14,0)), ('gate',(0,-17,0)),
                      ('tower',(-30,-17,0)), ('wall',(-15,-17,0))]:
    bpy.ops.import_scene.gltf(filepath=str(out/(key+'.glb')), merge_vertices=True)
    if key == 'keep':
        parts = list(bpy.context.selected_objects)
        assert len(parts) == 9
        for part in parts:
            assert part.type == 'MESH' and len(part.data.color_attributes)
            part.location.y += position[1]
        continue
    obj, = bpy.context.selected_objects
    assert obj.type == 'MESH' and len(obj.data.materials) == 2
    assert len(obj.data.color_attributes) and len(obj.data.uv_layers)
    obj.name = obj.data.name = key
    obj.location = position
    if key == 'tower':
        positions = [(30,-17,0)]
    elif key == 'wall':
        positions = [(-25,-17,0),(15,-17,0),(25,-17,0)]
    else:
        positions = []
    for location in positions:
        copy = obj.copy()
        scene.collection.objects.link(copy)
        copy.location = location
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        space = area.spaces.active
        space.shading.color_type = 'VERTEX'
        space.region_3d.view_distance = 88
        space.region_3d.view_location = (0,0,13)
assert len(scene.objects) == 16 and len(bpy.data.scenes) == 1
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'citadel.blend'),compress=True)
