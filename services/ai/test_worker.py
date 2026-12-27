import secrets

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

import main


@pytest.fixture
def post(monkeypatch):
    key = secrets.token_hex()
    monkeypatch.setenv("VISION_SECRET", key)
    monkeypatch.delenv("VISION_SECRET_FILE", raising=False)
    monkeypatch.setattr(main, "previous", None)
    # The model has its own check, smoke.py.
    monkeypatch.setattr(main, "net", None)
    client = TestClient(main.app)
    assert client.post("/detect").status_code == 403
    return lambda content, query="": client.post("/detect" + query, headers={"Authorization": "Bearer " + key}, content=content)


def picture(level, width=1280, height=720):
    # Synthetic test frames only.
    return cv2.imencode(".jpg", np.full((height, width, 3), level, dtype=np.uint8))[1].tobytes()


def test_motion_and_auth(post):
    assert post(b"bad").status_code == 400
    for level, expected in [(0, False), (0, False), (255, True)]:
        response = post(picture(level))
        assert response.status_code == 200
        assert response.json()["motion"] == expected


def test_takes_every_size_of_the_camera(post):
    # A change of size alone is no motion.
    for level, (width, height) in enumerate([(640, 480), (1280, 720), (640, 480), (1920, 1080)]):
        response = post(picture(level % 2 * 255, width, height))
        assert response.status_code == 200
        assert response.json()["motion"] is False or (width, height) == (1920, 1080)
    assert post(picture(0, 2560, 1440)).status_code == 400
    assert post(picture(0, 64, 48)).status_code == 400


def test_health_names_the_model(monkeypatch):
    monkeypatch.setattr(main, "name", "YOLOX-Tiny")
    monkeypatch.setattr(main, "labels", ["cup", "ball"])
    assert TestClient(main.app).get("/health").json() == {
        "model": "YOLOX-Tiny", "labels": ["cup", "ball"], "models": main.choices}
    monkeypatch.setattr(main, "choices", ["balanced", "wide"])
    client = TestClient(main.app)
    known = {m: client.get("/health?model=" + m).json() for m in main.choices}
    assert [k["model"] for k in known.values()] == ["YOLOX-Tiny", "D-FINE-S Objects365"]
    assert [len(k["labels"]) for k in known.values()] == [80, 365]
    # Rules and filters keep working when the model changes: the same thing has the same name.
    assert set(known["balanced"]["labels"]) - set(known["wide"]["labels"]) == {"teddy bear"}


def test_loads_another_model_only_when_it_is_chosen(post, monkeypatch):
    loads = []
    monkeypatch.setattr(main, "choices", ["fast", "balanced", "accurate"])
    monkeypatch.setattr(main, "chosen", "balanced")
    monkeypatch.setattr(main, "load", lambda choice: loads.append(choice) or (None, [], None, choice))
    for model in ["balanced", "accurate", "accurate", "fast"]:
        assert post(picture(0), "?model=" + model).status_code == 200
    assert loads == ["accurate", "fast"]
    assert post(picture(0), "?model=other").status_code == 400


def test_wide_model_comes_from_the_server(post, monkeypatch):
    client = TestClient(main.app)
    head = {"Authorization": "Bearer " + main.os.environ["VISION_SECRET"]}
    monkeypatch.setattr(main, "choices", [])
    assert client.put("/model", headers=head, content=b"model").status_code == 409
    monkeypatch.setattr(main, "choices", ["balanced", "wide"])
    monkeypatch.setattr(main, "chosen", "balanced")
    monkeypatch.setattr(main, "wide_net", None)
    monkeypatch.setattr(main, "labels", [])
    monkeypatch.setattr(main, "kind", None)
    monkeypatch.setattr(main, "name", None)
    load = main.load
    monkeypatch.setattr(main, "load", lambda c: load(c) if c == "wide" else (None, [], None, c))
    assert post(picture(0), "?model=wide").status_code == 409
    assert client.put("/model", content=b"model").status_code == 403
    assert client.delete("/model").status_code == 403
    assert client.put("/model", headers=head, content=b"no model").status_code == 400

    class SyntheticSession:
        def __init__(self, model):
            assert model == b"model"

        def setInput(self, batch):
            assert batch.shape == (1, 3, 480, 480) and batch.max() <= 1

        def forward(self):
            logits, boxes = np.full((1, 3, 366), -9, np.float32), np.zeros((1, 3, 4), np.float32)
            boxes[0] = [[0.5, 0.25, 0.2, 0.1], [0.5, 0.25, 0.21, 0.1], [0.1, 0.9, 0.1, 0.1]]
            # The first is for nothing at all.
            logits[0, 0, 1 + main.names("wide").index("trash can")] = 2
            logits[0, 1, 1 + main.names("wide").index("bucket")] = 1
            logits[0, 2, 0] = 5
            return logits, boxes

    monkeypatch.setattr(main, "Session", SyntheticSession)
    assert client.put("/model", headers=head, content=b"model").status_code == 200
    [found] = post(picture(0), "?model=wide").json()["objects"]
    assert found["label"] == "trash can" and found["score"] == pytest.approx(0.88, abs=0.01)
    assert [found[k] for k in "xywh"] == pytest.approx([0.4, 0.2, 0.2, 0.1], abs=0.002)
    # The way to something that the balanced model knows is its work.
    assert post(picture(0), "?model=wide&target=person").json()["objects"] == []
    assert main.chosen == "balanced"
    assert len(post(picture(0), "?model=wide&target=trash can").json()["objects"]) == 1
    assert client.delete("/model", headers=head).status_code == 200
    assert main.chosen == "balanced" and main.wide_net is None
    assert post(picture(0), "?model=wide").status_code == 409


def test_own_detector_postprocessing_with_synthetic_outputs(monkeypatch):
    class SyntheticNet:
        def setInput(self, batch):
            assert batch.shape == (1, 3, 640, 640)
            assert batch.max() <= 1

        def forward(self):
            # Two overlapping cups, one low-confidence cup, one separate ball.
            rows = [[160, 90, 64, 40, 0.92, 0.05],
                    [162, 91, 64, 40, 0.86, 0.04],
                    [300, 240, 64, 40, 0.55, 0.03],
                    [400, 230, 40, 30, 0.09, 0.91]]
            return np.array(rows, dtype=np.float32).T[None, :, :]

    monkeypatch.setattr(main, "net", SyntheticNet())
    monkeypatch.setattr(main, "kind", main.Yolo())
    monkeypatch.setattr(main, "labels", ["cup", "ball"])
    objects = main.detect(np.zeros((720, 1280, 3), dtype=np.uint8), 0.8)
    assert [o["label"] for o in objects] == ["cup", "ball"]
    assert objects[0]["w"] == 0.1
    assert all(0 < o["x"] + o["w"] <= 1 for o in objects)


@pytest.mark.parametrize("size", [(480, 640), (720, 1280), (1080, 1920)])
def test_yolox_grid_and_scale(monkeypatch, size):
    class SyntheticNet:
        def setInput(self, batch):
            assert batch.shape == (1, 3, 416, 416)
            # The padding below the picture, in the model's own scale of 0 to 255.
            assert batch[0, 0, -1, 0] == 114

        def forward(self):
            rows = np.zeros((1, 3549, 7), dtype=np.float32)
            # Cell column 10, row 5 of the 26 x 26 grid of stride 16, four strides wide, two high.
            rows[0, 52 * 52 + 5 * 26 + 10] = [0.5, 0.25, np.log(4), np.log(2), 0.9, 0.1, 0.8]
            return rows

    monkeypatch.setattr(main, "net", SyntheticNet())
    monkeypatch.setattr(main, "kind", main.Yolox())
    monkeypatch.setattr(main, "labels", ["cup", "ball"])
    height, width = size
    [found] = main.detect(np.zeros((height, width, 3), dtype=np.uint8), 0.5)
    assert found["label"] == "ball"
    assert found["score"] == pytest.approx(0.72)
    center = found["x"] + found["w"] / 2, found["y"] + found["h"] / 2
    assert center == pytest.approx((168 / 416, 84 / 416 * width / height), abs=0.005)
    assert (found["w"], found["h"]) == pytest.approx((64 / 416, 32 / 416 * width / height), abs=0.005)
    assert main.detect(np.zeros((height, width, 3), dtype=np.uint8), 0.75) == []


def room(shift=0, scale=1.0, seed=1):
    """A made-up wall full of things, seen from a little beside or nearer."""
    rng = np.random.default_rng(seed)
    wall = np.full((900, 1600, 3), 200, dtype=np.uint8)
    for _ in range(160):
        x, y = int(rng.integers(0, 1500)), int(rng.integers(0, 850))
        w, h = (int(v) for v in rng.integers(15, 110, 2))
        cv2.rectangle(wall, (x, y), (x + w, y + h), rng.integers(0, 255, 3).tolist(), -1)
    w, h = 640 / scale, 480 / scale
    x, y = 800 - w / 2 + shift, 450 - h / 2
    corners = np.float32([[x, y], [x + w, y], [x, y + h]])
    move = cv2.getAffineTransform(corners, np.float32([[0, 0], [640, 0], [0, 480]]))
    noise = rng.normal(0, 4, (480, 640, 3))
    seen = np.clip(cv2.warpAffine(wall, move, (640, 480)) + noise, 0, 255).astype(np.uint8)
    return cv2.imencode(".jpg", seen)[1].tobytes()


def test_knows_a_view_again(monkeypatch):
    monkeypatch.setenv("VISION_SECRET", "k" * 32)
    monkeypatch.delenv("VISION_SECRET_FILE", raising=False)
    monkeypatch.setattr(main, "views", {})
    client = TestClient(main.app)
    head = {"Authorization": "Bearer " + "k" * 32}
    look = lambda content, query="": client.post("/view" + query, headers=head, content=content).json()
    assert client.post("/view", content=room()).status_code == 403
    assert client.put("/views", json={}).status_code == 403
    first, other = look(room()), look(room(seed=2))
    assert first["matches"] == [] and first["corners"] > 200
    assert client.put("/views", headers=head, json={"7": first["view"], "8": other["view"]}).json() == {"known": 2}
    [same] = look(room())["matches"]
    assert same["id"] == 7 and abs(same["turn"]) < 1 and same["scale"] == pytest.approx(1, abs=0.02)
    # Turned to the right, things move to the left.
    [right] = look(room(shift=100))["matches"]
    assert right["id"] == 7 and 10 < right["turn"] < 18
    [left] = look(room(shift=-100))["matches"]
    assert -18 < left["turn"] < -10
    [nearer] = look(room(scale=1.2))["matches"]
    assert nearer["scale"] == pytest.approx(1.2, abs=0.05)
    # Another place, an empty wall and views left out are not taken for it.
    assert look(room(seed=3))["matches"] == []
    assert look(picture(120, 640, 480))["matches"] == []
    assert look(room(), "?near=8")["matches"] == []
    assert client.post("/view?near=a", headers=head, content=room()).status_code == 400
    assert client.put("/views", headers=head, json={"9": "AAAA"}).status_code == 400
    assert client.put("/views?fresh=true", headers=head, json={}).json() == {"known": 0}
