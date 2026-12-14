FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg libass9 libglib2.0-0 libgl1 libsm6 libxext6 libxrender1 \
    fontconfig fonts-dejavu-core tesseract-ocr \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements-cpu.txt .
RUN python -m pip install --upgrade pip && pip install -r requirements-cpu.txt
COPY . .
RUN ffmpeg -hide_banner -filters 2>&1 | grep -q 'subtitles.*Render text subtitles' \
    && fc-match 'DejaVu Sans' | grep -q 'DejaVu Sans'
CMD ["python","-c","import reframe_v2; import caption_renderer; import source_caption_cleanup; print('CPU renderer and caption inspection OK')"]
