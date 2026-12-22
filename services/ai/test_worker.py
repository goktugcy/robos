import secrets

import cv2
import numpy as np
from fastapi.testclient import TestClient

import main


def test_motion_and_auth(monkeypatch):
    key = secrets.token_hex()
    monkeypatch.setenv("VISION_SECRET", key)
    monkeypatch.delenv("VISION_SECRET_FILE", raising=False)
    client = TestClient(main.app)
    assert client.post("/detect").status_code == 403
    headers = {"Authorization": "Bearer " + key}
    assert client.post("/detect", headers=headers, content=b"bad").status_code == 400
    # Synthetic test frames only.
    for level, expected in [(0, False), (0, False), (255, True)]:
        frame = np.full((720, 1280, 3), level, dtype=np.uint8)
        data = cv2.imencode(".jpg", frame)[1].tobytes()
        response = client.post("/detect", headers=headers, content=data)
        assert response.status_code == 200
        assert response.json()["motion"] == expected


def test_detector_postprocessing_with_synthetic_outputs(monkeypatch):
    class SyntheticNet:
        def setInput(self, batch):
            assert batch.shape == (1, 3, 640, 640)

        def forward(self):
            # Two overlapping cups, one low-confidence cup, one separate ball.
            rows = [[160, 90, 64, 40, 0.92, 0.05],
                    [162, 91, 64, 40, 0.86, 0.04],
                    [300, 240, 64, 40, 0.55, 0.03],
                    [400, 230, 40, 30, 0.09, 0.91]]
            return np.array(rows, dtype=np.float32).T[None, :, :]

    monkeypatch.setattr(main, "net", SyntheticNet())
    monkeypatch.setattr(main, "labels", ["cup", "ball"])
    objects = main.detect(np.zeros((720, 1280, 3), dtype=np.uint8), 0.8)
    assert [o["label"] for o in objects] == ["cup", "ball"]
    assert objects[0]["w"] == 0.1
    assert all(0 < o["x"] + o["w"] <= 1 for o in objects)
