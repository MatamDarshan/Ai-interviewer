FROM python:3.11-slim AS sandbox
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc g++ libc6-dev default-jdk-headless nodejs \
    && rm -rf /var/lib/apt/lists/*
COPY execute.sh /usr/local/bin/execute-submission
USER 65532:65532
WORKDIR /work
ENTRYPOINT ["/usr/bin/timeout", "--signal=KILL", "7s", "/bin/bash", "/usr/local/bin/execute-submission"]

FROM docker:29-cli AS docker-cli
FROM python:3.11-slim AS broker
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY broker.py .
ENTRYPOINT ["python", "-u", "broker.py"]
