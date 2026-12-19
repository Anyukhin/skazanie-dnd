"""Сохранение уже экспортированных MCP деталей без доступа к рабочей сцене."""
import bpy
import sys
from pathlib import Path

if not bpy.app.background or '--factory-startup' not in sys.argv:
    raise RuntimeError('Нужен отдельный процесс Blender с заводскими настройками')

folder = Path(sys.argv[sys.argv.index('--')+1]).resolve(strict=True)
files = sorted((folder/'armor-atelier').glob('*/*/*.glb'))
if len(files) != 26:
    raise ValueError('Ожидаются 13 предметов в двух размерах')
for source in files:
    target = source.with_suffix('.blend')
    if target.exists():
        continue
    if not source.resolve().is_relative_to(folder):
        raise FileExistsError(target)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if 'FINISHED' not in bpy.ops.import_scene.gltf(filepath=str(source)):
        raise ValueError(source)
    parts = list(bpy.context.scene.objects)
    if not parts or any(not obj.get('anchor') or obj.type != 'MESH' for obj in parts):
        raise ValueError('Неверные детали '+source.name)
    if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True, check_existing=True):
        raise RuntimeError(target)
