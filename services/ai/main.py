"""Private single-camera inference worker. No network access or model downloads."""

import os
import secrets
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np
from fastapi import FastAPI, Header, HTTPException, Request

cv2.setNumThreads(1)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
model_path = Path(os.getenv("VISION_MODEL", "/models/detector.onnx"))
net = cv2.dnn.readNetFromONNX(str(model_path)) if model_path.is_file() else None
labels = model_path.with_suffix(".txt").read_text().splitlines() if net else []
previous = None


def detect(frame, confidence):
    if not net:
        return []
    height, width = frame.shape[:2]
    side = max(height, width)
    square = np.full((side, side, 3), 114, dtype=np.uint8)
    square[:height, :width] = frame
    net.setInput(cv2.dnn.blobFromImage(square, 1 / 255, (640, 640), swapRB=True))
    output = net.forward()
    if output.ndim != 3 or output.shape[1] != 4 + len(labels):
        raise HTTPException(422, "Expected YOLO detection output [1, 4 + classes, anchors]")
    rows = output[0].T
    scores = rows[:, 4:].max(axis=1)
    boxes, amounts, classes = [], [], []
    for index in np.flatnonzero(scores >= confidence):
        cx, cy, w, h = rows[index, :4] * side / 640
        x1, y1 = max(0, int(cx - w / 2)), max(0, int(cy - h / 2))
        x2, y2 = min(width, int(cx + w / 2)), min(height, int(cy + h / 2))
        if x2 <= x1 or y2 <= y1:
            continue
        boxes.append([x1, y1, x2 - x1, y2 - y1])
        amounts.append(float(scores[index]))
        classes.append(int(rows[index, 4:].argmax()))
    keep = cv2.dnn.NMSBoxesBatched(boxes, amounts, classes, confidence, 0.45) if boxes else []
    results = []
    for i in keep[:32]:
        x, y, w, h = boxes[i]
        results.append(dict(label=labels[classes[i]], score=amounts[i], x=x/width,
                            y=y/height, w=w/width, h=h/height))
    return results


@app.post("/detect")
async def inference(request: Request, authorization: str = Header(default=""), confidence: float = 0.45):
    global previous
    path = os.getenv("VISION_SECRET_FILE")
    key = Path(path).read_text().strip() if path else os.getenv("VISION_SECRET")
    if not key or not secrets.compare_digest(authorization, "Bearer " + key):
        raise HTTPException(403)
    if not 0.1 <= confidence <= 1:
        raise HTTPException(400)
    started = perf_counter()
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 2_000_000:
            raise HTTPException(413)
    if not raw.startswith(b"\xff\xd8"):
        raise HTTPException(400)
    frame = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if frame is None or frame.shape[:2] != (720, 1280):
        raise HTTPException(400)
    gray = cv2.cvtColor(cv2.resize(frame, (160, 90)), cv2.COLOR_BGR2GRAY)
    # Ignore clock and heading burn-in regions of the simulator test camera.
    gray[:9, 125:] = 0
    gray[46:54, 74:87] = 0
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    motion = previous is not None and np.mean(cv2.absdiff(previous, gray) > 25) > 0.015
    previous = gray
    objects = detect(frame, confidence)
    return dict(motion=bool(motion), model=bool(net), objects=objects,
                ms=round((perf_counter() - started) * 1000, 1))
