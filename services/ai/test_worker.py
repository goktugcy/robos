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


def test_loads_another_model_only_when_it_is_chosen(post, monkeypatch):
    loads = []
    monkeypatch.setattr(main, "choices", ["fast", "balanced", "accurate"])
    monkeypatch.setattr(main, "chosen", "balanced")
    monkeypatch.setattr(main, "load", lambda choice: loads.append(choice) or (None, [], None, choice))
    for model in ["balanced", "accurate", "accurate", "fast"]:
        assert post(picture(0), "?model=" + model).status_code == 200
    assert loads == ["accurate", "fast"]
    assert post(picture(0), "?model=other").status_code == 400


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
