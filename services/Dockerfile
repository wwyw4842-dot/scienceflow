FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SF_SERVER_DATA=/data SF_PACKAGES=/packages
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd -u 10001 -m scienceflow && \
    install -d -m 700 -o scienceflow /data /packages
COPY __init__.py services/
COPY common/*.py services/common/
COPY auth/*.py services/auth/
COPY auth_fake/*.py services/auth_fake/
COPY vault/*.py services/vault/
COPY files/*.py services/files/
COPY relay/*.py services/relay/
COPY gateway/*.py gateway/page.html services/gateway/
USER scienceflow
ENTRYPOINT ["python","-m","uvicorn","--host","0.0.0.0","--no-access-log","--no-proxy-headers"]
