# NETZERO as one service: FastAPI serves the API and the compiled React site.

# ---- Stage 1: build the site ----
FROM node:24-slim AS site
WORKDIR /site
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: the application ----
FROM python:3.14-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOME=/app \
    OMP_THREAD_LIMIT=1 \
    HOST=0.0.0.0 \
    PUBLIC_DEMO=true \
    DATABASE_URL=sqlite:////data/netzero.db

RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --user-group --no-create-home netzero

WORKDIR /app/backend
COPY backend/requirements.txt backend/constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt -c constraints.txt

COPY backend/app ./app
COPY backend/sample_data ./sample_data
COPY --from=site /site/dist /app/frontend/dist
RUN mkdir -p data uploads /data && chown netzero:netzero data uploads /data

# A mounted volume belongs to root, so it is handed over first. The server itself then runs as
# the unprivileged "netzero" user, as one process. The port comes from PORT (8000 if unset).
CMD ["sh", "-c", "chown -R netzero:netzero /data && exec setpriv --reuid=netzero --regid=netzero --init-groups --no-new-privs python -m app"]
