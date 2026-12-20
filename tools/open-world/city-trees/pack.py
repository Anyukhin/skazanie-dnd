"""Упаковка шести экспортов Blender MCP в отдельном пустом процессе Blender."""
import bpy
from pathlib import Path

assert bpy.app.background
out = Path(__file__).parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = 'Штормберг · деревья'
for i, species in enumerate(('oak', 'crown', 'pine')):
    for j, suffix in enumerate('ab'):
        name = species + '-' + suffix
        bpy.ops.import_scene.gltf(filepath=str(out/(name+'.glb')), merge_vertices=True)
        tree, = bpy.context.selected_objects
        assert tree.type == 'MESH' and len(tree.data.materials) == 1
        assert len(tree.data.color_attributes) and len(tree.data.loop_triangles) <= 1300
        tree.name = tree.data.name = name
        tree.location = ((i-1)*11, (j-.5)*11, 0)
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        space = area.spaces.active
        space.shading.color_type = 'VERTEX'
        space.region_3d.view_distance = 36
        space.region_3d.view_location = (0, 0, 5)
assert len(scene.objects) == 6 and len(bpy.data.scenes) == 1
bpy.ops.wm.save_as_mainfile(filepath=str(out/'city-trees.blend'), compress=True)
