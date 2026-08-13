FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PADDLE_PDX_MODEL_SOURCE=BOS

WORKDIR /app
RUN apt-get update \
  && apt-get install --no-install-recommends -y libgl1 libglib2.0-0 libgomp1 \
  && rm -rf /var/lib/apt/lists/*
COPY apps/ocr/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY apps/ocr/app ./app
COPY apps/ocr/tests ./tests
RUN python -m unittest discover -s tests

RUN useradd --system --create-home --user-group ocr \
  && mkdir -p /home/ocr/.paddlex/temp \
  && chown -R ocr:ocr /home/ocr/.paddlex
USER ocr
EXPOSE 8088
HEALTHCHECK --interval=20s --timeout=5s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8088/health')" || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8088"]
