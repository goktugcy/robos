"""Private single-camera inference worker. No network access: the image already holds the model."""

import os
import secrets
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np
from fastapi import FastAPI, Header, HTTPException, Request

here = Path(__file__).parent
cv2.setNumThreads(max(1, int(float(os.getenv("VISION_THREADS") or 1))))
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


class Yolox:
    """A bundled YOLOX. Output [1, anchors, 5 + classes], relative to each grid cell."""

    def __init__(self, size=416):
        self.size = size
        steps = [np.full((self.size // s) ** 2, s) for s in (8, 16, 32)]
        self.stride = np.concatenate(steps)[:, None].astype(np.float32)
        self.grid = np.concatenate(
            [np.stack(np.meshgrid(np.arange(n), np.arange(n)), 2).reshape(-1, 2)
             for n in (self.size // s for s in (8, 16, 32))]).astype(np.float32)

    def blob(self, square):
        return cv2.dnn.blobFromImage(square)

    def rows(self, output, count):
        if output.shape != (1, len(self.grid), 5 + count):
            raise HTTPException(422, "Expected YOLOX output [1, anchors, 5 + classes]")
        found = output[0]
        centers = (found[:, :2] + self.grid) * self.stride
        sizes = np.exp(found[:, 2:4]) * self.stride
        return np.hstack((centers, sizes)), found[:, 4:5] * found[:, 5:]


class Yolo:
    """A detector of the user's own. Output [1, 4 + classes, anchors] in pixels."""

    size = 640

    def blob(self, square):
        return cv2.dnn.blobFromImage(square, 1 / 255, swapRB=True)

    def rows(self, output, count):
        if output.ndim != 3 or output.shape[1] != 4 + count:
            raise HTTPException(422, "Expected YOLO detection output [1, 4 + classes, anchors]")
        return output[0].T[:, :4], output[0].T[:, 4:]


# The bundled models by speed: file, picture size and name. The last one finds smaller and more
# distant things, and takes several times as long.
bundled = dict(fast=("yolox_nano.onnx", 416, "YOLOX-Nano"),
               balanced=("yolox_tiny.onnx", 416, "YOLOX-Tiny"),
               accurate=("yolox_s.onnx", 640, "YOLOX-S"))
own = Path(os.getenv("VISION_MODEL") or "/models/detector.onnx")
# None of them while a detector of the user's own is in place.
choices = [] if own.is_file() else [c for c, (file, *_) in bundled.items()
                                    if (here / "model" / file).is_file()]


def load(choice):
    if own.is_file():
        names = own.with_suffix(".txt").read_text().splitlines()
        return cv2.dnn.readNetFromONNX(str(own)), names, Yolo(), own.stem
    if choice in choices:
        file, size, title = bundled[choice]
        names = (here / "coco.txt").read_text().splitlines()
        return cv2.dnn.readNetFromONNX(str(here / "model" / file)), names, Yolox(size), title
    return None, [], None, None


chosen = "balanced"
net, labels, kind, name = load(chosen)
previous = None


def choose(choice):
    """Loads another bundled model. Only one stays in memory."""
    global net, labels, kind, name, chosen
    if choice != chosen and choice in choices:
        net, labels, kind, name = load(choice)
        chosen = choice


def detect(frame, confidence):
    if not net:
        return []
    height, width = frame.shape[:2]
    scale = kind.size / max(height, width)
    small = cv2.resize(frame, (round(width * scale), round(height * scale)),
                       interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    square = np.full((kind.size, kind.size, 3), 114, dtype=np.uint8)
    square[:small.shape[0], :small.shape[1]] = small
    net.setInput(kind.blob(square))
    places, scores = kind.rows(net.forward(), len(labels))
    best = scores.max(axis=1)
    boxes, amounts, classes = [], [], []
    for index in np.flatnonzero(best >= confidence):
        cx, cy, w, h = places[index] / scale
        x1, y1 = max(0, int(cx - w / 2)), max(0, int(cy - h / 2))
        x2, y2 = min(width, int(cx + w / 2)), min(height, int(cy + h / 2))
        if x2 <= x1 or y2 <= y1:
            continue
        boxes.append([x1, y1, x2 - x1, y2 - y1])
        amounts.append(min(1.0, float(best[index])))
        classes.append(int(scores[index].argmax()))
    # One name for one thing: the best class wins where boxes overlap.
    keep = cv2.dnn.NMSBoxes(boxes, amounts, confidence, 0.45) if boxes else []
    results = []
    for i in keep[:32]:
        x, y, w, h = boxes[i]
        results.append(dict(label=labels[classes[i]], score=amounts[i], x=x/width,
                            y=y/height, w=w/width, h=h/height))
    return results


@app.get("/health")
async def health():
    return dict(model=name, labels=labels, models=choices)


@app.post("/detect")
async def inference(request: Request, authorization: str = Header(default=""), confidence: float = 0.45,
                    model: str = "balanced"):
    global previous
    path = os.getenv("VISION_SECRET_FILE")
    key = Path(path).read_text().strip() if path else os.getenv("VISION_SECRET")
    if not key or not secrets.compare_digest(authorization, "Bearer " + key):
        raise HTTPException(403)
    if not 0.1 <= confidence <= 1 or model not in bundled:
        raise HTTPException(400)
    started = perf_counter()
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 2_000_000:
            raise HTTPException(413)
    if not raw.startswith(b"\xff\xd8"):
        raise HTTPException(400)
    try:
        frame = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        # Larger than OPENCV_IO_MAX_IMAGE_PIXELS.
        frame = None
    # The camera's sizes: 640 x 480, 1280 x 720 and 1920 x 1080.
    if frame is None or min(frame.shape[:2]) < 120 or max(frame.shape[:2]) > 1920:
        raise HTTPException(400)
    height, width = frame.shape[:2]
    gray = cv2.cvtColor(cv2.resize(frame, (160, 160 * height // width),
                                   interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    # Another picture size starts over, and is no motion.
    same = previous is not None and previous.shape == gray.shape
    motion = same and np.mean(cv2.absdiff(previous, gray) > 25) > 0.015
    previous = gray
    choose(model)
    objects = detect(frame, confidence)
    return dict(motion=bool(motion), model=bool(net), objects=objects,
                ms=round((perf_counter() - started) * 1000, 1))
