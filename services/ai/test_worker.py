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
