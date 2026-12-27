"""Checks a running worker and its bundled models with YOLOX's own example picture.

python smoke.py PICTURE [URL]    the key comes from VISION_SECRET_FILE or VISION_SECRET
"""

import json
import os
import sys
from pathlib import Path
from statistics import median
from urllib.request import Request, urlopen

picture = Path(sys.argv[1]).read_bytes()
url = sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:8100"
path = os.getenv("VISION_SECRET_FILE")
key = Path(path).read_text().strip() if path else os.environ["VISION_SECRET"]
with urlopen(url + "/health", timeout=10) as response:
    health = json.load(response)
assert health["models"] == ["fast", "balanced", "accurate", "wide"] and len(health["labels"]) == 80, health
# The wide model is not in the image. What runs it is, and has to load on this host.
import onnxruntime  # noqa: E402
print("onnxruntime", onnxruntime.__version__)
for model in health["models"][:3]:
    times = []
    for _ in range(11):
        request = Request(url + "/detect?model=" + model, picture, {"Authorization": "Bearer " + key})
        with urlopen(request, timeout=30) as response:
            result = json.load(response)
        times.append(result["ms"])
    found = {o["label"]: round(o["score"], 2) for o in result["objects"]}
    print(model, found, f"{median(times)} ms a picture")
    assert "bicycle" in found and found.keys() & {"car", "truck"}, found
    # The small models waver between dog and cat for the animal at the lower left.
    [animal] = [o for o in result["objects"] if o["label"] in ("dog", "cat")]
    assert animal["x"] + animal["w"] / 2 < 0.45 and animal["y"] + animal["h"] / 2 > 0.5, animal
