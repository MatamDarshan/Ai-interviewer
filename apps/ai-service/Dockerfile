FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app/apps/ai-service

COPY apps/ai-service/pyproject.toml ./
RUN pip install --no-cache-dir -e .

COPY apps/ai-service/app ./app

# Bake the default embedding model into the image. Without this the first
# interview request downloads ~90 MB from Hugging Face, which can exceed the
# API client timeout on a cold container.
ARG EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
RUN python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='${EMBEDDING_MODEL}')"

EXPOSE 8100
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]
