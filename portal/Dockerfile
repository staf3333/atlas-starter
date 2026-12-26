FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY portal/requirements.txt /app/portal/requirements.txt
RUN pip install --no-cache-dir --timeout 120 -r portal/requirements.txt && useradd --uid 10001 --create-home atlas
COPY portal /app/portal
COPY finance/*.py /app/finance/
USER 10001
CMD ["python", "-m", "portal.worker"]
