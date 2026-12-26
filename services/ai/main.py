"""Private single-camera inference worker. No network access: the image already holds the model."""

import base64
import json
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


async def picture(request, authorization):
    """The JPEG of a request that carries the key."""
    permit(authorization)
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
    return frame


def permit(authorization):
    path = os.getenv("VISION_SECRET_FILE")
    key = Path(path).read_text().strip() if path else os.getenv("VISION_SECRET")
    if not key or not secrets.compare_digest(authorization, "Bearer " + key):
        raise HTTPException(403)


@app.post("/detect")
async def inference(request: Request, authorization: str = Header(default=""), confidence: float = 0.45,
                    model: str = "balanced"):
    global previous
    permit(authorization)
    if not 0.1 <= confidence <= 1 or model not in bundled:
        raise HTTPException(400)
    started = perf_counter()
    frame = await picture(request, authorization)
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


# Views of the home, by which the robot knows a place again: up to `most` corners of a picture with
# their positions and descriptors. No picture is kept, and only the server stores the views; it
# hands them back after a restart.
most, record = 600, 65
wide = 640
# Half of the picture's width over the focal length. Shops give the camera's diagonal angle of view
# as 88 degrees, which makes about 75 across.
half_view = np.tan(np.radians(37.7))
# On photos of real rooms these corners were found again in other light far more often than ORB's.
finder = cv2.AKAZE_create(threshold=0.0004)
lighting = cv2.createCLAHE(3, (8, 8))
matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
views = {}


def describe(frame):
    height, width = frame.shape[:2]
    gray = cv2.cvtColor(cv2.resize(frame, (wide, round(wide * height / width)),
                                   interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    corners, found = finder.detectAndCompute(lighting.apply(gray), None)
    if found is None:
        return np.zeros((0, 2), np.float32), np.zeros((0, record - 4), np.uint8)
    # The strongest of every part of the picture first, so that one busy shelf is not all of it.
    taken, rank = {}, []
    for i in np.argsort([-c.response for c in corners], kind="stable"):
        part = tuple(int(v // 40) for v in corners[i].pt)
        taken[part] = taken.get(part, 0) + 1
        rank.append((taken[part], len(rank), i))
    best = [i for *_, i in sorted(rank)[:most]]
    return np.float32([corners[i].pt for i in best]), found[best]


def pack(points, found):
    whole = np.round(points * 32).astype("<u2").view(np.uint8).reshape(-1, 4)
    return base64.b64encode(np.hstack((whole, found)).tobytes()).decode()


def unpack(text):
    raw = base64.b64decode(text, validate=True)
    if len(raw) % record or len(raw) > most * record:
        raise ValueError
    rows = np.frombuffer(raw, np.uint8).reshape(-1, record)
    return rows[:, :4].copy().view("<u2").astype(np.float32) / 32, rows[:, 4:].copy()


def compare(now, then):
    """Whether two views show the same place from nearly the same spot: the matching corners, how far
    the camera is turned to the right of the earlier view, and how much larger things look."""
    if min(len(now[0]), len(then[0])) < 20:
        return None
    pairs = [p[0] for p in matcher.knnMatch(now[1], then[1], k=2)
             if len(p) == 2 and p[0].distance < 0.75 * p[1].distance and p[0].distance < 100]
    if len(pairs) < 20:
        return None
    a = np.float32([then[0][p.trainIdx] for p in pairs])
    b = np.float32([now[0][p.queryIdx] for p in pairs])
    move, inside = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=10)
    if move is None:
        return None
    good = inside.ravel() == 1
    count = int(good.sum())
    scale = float(np.hypot(move[0, 0], move[1, 0]))
    tilt = abs(np.degrees(np.arctan2(move[1, 0], move[0, 0])))
    # Corners in one small spot, such as a logo or a lamp, prove no place.
    if count < 20 or count < 0.4 * len(pairs) or not 0.75 < scale < 1.35 or tilt > 8 \
            or np.ptp(b[good, 0]) < 0.2 * wide:
        return None
    angle = np.arctan((b[good, 0] / (wide / 2) - 1) * half_view) - np.arctan(
        (a[good, 0] / (wide / 2) - 1) * half_view)
    return dict(count=count, turn=round(-float(np.degrees(np.median(angle))), 1), scale=round(scale, 3))


@app.post("/view")
async def view(request: Request, authorization: str = Header(default=""), near: str = ""):
    """Describes a picture and finds the known views it resembles, all of them or those in `near`."""
    try:
        ids = [int(i) for i in near.split(",")] if near else list(views)
    except ValueError:
        raise HTTPException(400)
    now = describe(await picture(request, authorization))
    matches = [dict(id=i, **found) for i in ids if i in views and (found := compare(now, views[i]))]
    matches.sort(key=lambda m: -m["count"])
    return dict(view=pack(*now), corners=len(now[0]), matches=matches[:8], known=len(views))


@app.put("/views")
async def learn(request: Request, authorization: str = Header(default=""), fresh: bool = False):
    """Adds views by their number. With `fresh` they replace what was known."""
    permit(authorization)
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 32_000_000:
            raise HTTPException(413)
    try:
        added = {int(i): unpack(text) for i, text in json.loads(raw).items()}
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(400)
    if fresh:
        views.clear()
    if len(views | added) > 2000:
        raise HTTPException(413)
    views.update(added)
    return dict(known=len(views))
