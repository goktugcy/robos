# syntax=docker/dockerfile:1
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
WORKDIR /worker
COPY services/ai/pyproject.toml services/ai/uv.lock ./
RUN uv sync --frozen --no-dev
# YOLOX-Tiny by Megvii with its licence, Apache 2.0. See NOTICE.md. The mode also
# applies to the new directory, which the worker's user has to enter.
ADD --chmod=755 --checksum=sha256:427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7 \
  https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx model/
ADD --chmod=755 --checksum=sha256:577c03d505ec80f667ebf96ebd0cc4f6825c817ca1088ee348c48aaabd51bd92 \
  https://raw.githubusercontent.com/Megvii-BaseDetection/YOLOX/0.1.1rc0/LICENSE model/
COPY services/ai/main.py services/ai/smoke.py services/ai/coco.txt ./
USER 1000:1000
ENV PATH=/worker/.venv/bin:$PATH
# A picture of 1920 x 1080 and no more.
ENV OPENCV_IO_MAX_IMAGE_PIXELS=2100000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["python","-c","import urllib.request;urllib.request.urlopen('http://127.0.0.1:8100/health',timeout=4)"]
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8100","--no-access-log"]
