"""Упаковка экспортов Blender MCP в пустом фоновом процессе."""
import bpy
from pathlib import Path
assert bpy.app.background
out=Path(__file__).parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.name='Медный якорь · зал и лестница'
for key,x,z,y,angle in [('bar',-1.65,-2.27,0,0),('backbar',-1.65,-4.43,0,0),
                        ('door',1.50,-1.35,0,0),('wall',4.30,-1.35,0,0),
                        ('hearth',5.23,1.75,0,1.57079633),('chandelier',-1.62,1.12,3.07,0),
                        ('stairs',0,0,0,0),('floor',0,0,0,0)]:
    name='copper_'+key
    bpy.ops.import_scene.gltf(filepath=str(out/(name+'.glb')),merge_vertices=True)
    obj,=bpy.context.selected_objects
    assert obj.type=='MESH' and len(obj.data.color_attributes) and len(obj.data.uv_layers)
    obj.name=obj.data.name=name
    obj.location=(x,-z,y)
    obj.rotation_euler.z=angle
    if key=='floor':
        obj.hide_set(True)
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.shading.color_type='VERTEX'
        area.spaces.active.region_3d.view_distance=14
        area.spaces.active.region_3d.view_location=(0,0,2)
assert len(scene.objects)==8
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'copper-anchor.blend'),compress=True)
