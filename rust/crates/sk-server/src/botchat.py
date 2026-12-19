"""Точка входа локальной озвучки. Встраивается в сервер, не запускает Discord."""
import importlib.util
import json
import os
from pathlib import Path
import sys


def offline(event, args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto", "socket.bind"}:
        raise PermissionError("Только локальная озвучка")


sys.addaudithook(offline)
root = Path.cwd().resolve()
spec = importlib.util.spec_from_file_location("character_voices", root / "character_voices.py")
voices = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voices)
if sys.argv[1] == "--catalog":
    catalog = []
    if voices.installed("aidar"):
        for item in voices.catalog():
            key = item["ShortName"]
            direct = key in voices.SILERO_VOICES
            if not direct:
                model, index = voices.voice_files(key)
                if any(path and not path.resolve().is_relative_to(root / "models" / "characters")
                       for path in (model, index)):
                    continue
            catalog.append(dict(id=key, name=item["FriendlyName"],
                                gender=item["Gender"].lower(), direct=direct))
    print(json.dumps(catalog))
elif sys.argv[1] == "--worker":
    if "SK_LOCAL_MODEL" in os.environ:
        # Указываем ровно один проверенный файл, без поиска соседних индексов.
        local_id = os.environ.pop("SK_LOCAL_ID")
        local_path = Path(os.environ.pop("SK_LOCAL_MODEL"))
        original_files = voices.voice_files

        def voice_files(key):
            return (local_path, "") if key == local_id else original_files(key)

        voices.voice_files = voice_files
    voices.worker()
