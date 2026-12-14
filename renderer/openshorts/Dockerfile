FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg libass9 libglib2.0-0 libgl1 libsm6 libxext6 libxrender1 \
    fontconfig fonts-dejavu-core tesseract-ocr \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements-cpu.txt .
RUN python -m pip install --upgrade pip && pip install -r requirements-cpu.txt
# ProPainter temporal video-inpainting backend (GPU runtime required).
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 https://github.com/sczhou/ProPainter.git /opt/ProPainter
RUN python -m pip install --no-cache-dir torch==2.1.2 torchvision==0.16.2 --index-url https://download.pytorch.org/whl/cu121
RUN python -m pip install --no-cache-dir addict einops imageio imageio-ffmpeg scipy scikit-image timm pyyaml av
COPY . .
RUN ffmpeg -hide_banner -filters 2>&1 | grep -q 'subtitles.*Render text subtitles' \
    && fc-match 'DejaVu Sans' | grep -q 'DejaVu Sans'
CMD ["python","-c","import reframe_v2; import caption_renderer; print('standalone renderer and ASS captions OK')"]
