FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app/apps/ai-service

COPY apps/ai-service/pyproject.toml ./
RUN pip install --no-cache-dir -e .

COPY apps/ai-service/app ./app

EXPOSE 8100
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]
