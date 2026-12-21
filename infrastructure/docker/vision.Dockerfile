FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
WORKDIR /worker
COPY services/ai/pyproject.toml services/ai/uv.lock ./
RUN uv sync --frozen --no-dev
COPY services/ai/main.py .
USER 1000:1000
ENV OPENCV_IO_MAX_IMAGE_PIXELS=1000000
CMD ["/worker/.venv/bin/uvicorn","main:app","--host","0.0.0.0","--port","8100","--no-access-log"]
