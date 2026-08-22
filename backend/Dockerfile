FROM python:3.11-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1

COPY . .
RUN pip install --no-cache-dir --upgrade pip && pip install --no-cache-dir -e .

CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
