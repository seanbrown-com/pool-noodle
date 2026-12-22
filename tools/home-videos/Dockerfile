FROM python:3.12-slim-bookworm AS dependencies
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && mkdir /index /models && chown 10001:10001 /index /models

FROM dependencies AS api
COPY api.py catalog.py keywords.py titles.py ./
USER 10001:10001
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]

FROM dependencies AS indexer
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir faster-whisper==1.2.1
ENV HF_HOME=/models HF_HUB_DISABLE_TELEMETRY=1
COPY api.py catalog.py keywords.py worker.py scenes.py refine.py titles.py titler.py vision.py ./
USER 10001:10001
ENTRYPOINT ["python", "worker.py"]
