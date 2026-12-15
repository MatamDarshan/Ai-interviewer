import base64
import hmac
import json
import os
import selectors
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


LANGUAGES = {"python", "c", "cpp", "java", "javascript"}
MAX_REQUEST_BYTES = 262_144
MAX_OUTPUT_BYTES = 16_384
CASE_SECONDS = 6
SLOTS = threading.BoundedSemaphore(2)
IMAGE = os.environ.get("CODE_SANDBOX_IMAGE", "interviewer-code-sandbox:phase6")
RUNTIME = os.environ.get("CODE_SANDBOX_RUNTIME", "runc")
TOKEN = os.environ.get("CODE_RUNNER_TOKEN", "")


def run_case(language, source, case_input):
    name = f"interviewer-submission-{uuid.uuid4().hex}"
    create = [
        "docker", "create", "--name", name, "--pull=never", "-i",
        "--runtime", RUNTIME, "--network=none", "--ipc=none", "--read-only",
        "--security-opt=no-new-privileges", "--security-opt=seccomp=builtin",
        "--cap-drop=ALL", "--user=65532:65532", "--pids-limit=48", "--cpus=1",
        "--memory=256m", "--memory-swap=256m", "--ulimit=nofile=128:128",
        "--ulimit=core=0:0", "--log-driver=none",
        "--tmpfs=/work:rw,exec,nosuid,nodev,size=16m,mode=1777",
        "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=8m,mode=1777",
        IMAGE, language,
    ]
    try:
        subprocess.run(create, check=True, capture_output=True, timeout=4)
        with tempfile.TemporaryFile() as input_file:
            input_file.write(base64.b64encode(source.encode()) + b"\n" + case_input.encode())
            input_file.seek(0)
            with subprocess.Popen(
                ["docker", "start", "-ai", name], stdin=input_file,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            ) as process:
                try:
                    outcome, output = collect_output(process)
                    if outcome != "EXITED":
                        return outcome, output
                    state = subprocess.run(
                        ["docker", "inspect", "--format={{json .State}}", name],
                        check=True, capture_output=True, timeout=4,
                    )
                    state = json.loads(state.stdout)
                    if state["Error"] or state["Status"] != "exited":
                        raise RuntimeError("Docker could not start the sandbox")
                    if state["OOMKilled"]:
                        return "RESOURCE_LIMIT", b""
                    return {0: "OK", 65: "COMPILE_ERROR"}.get(
                        state["ExitCode"], "RUNTIME_ERROR"
                    ), output
                finally:
                    if process.poll() is None:
                        process.kill()
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=4)


def collect_output(process):
    deadline = time.monotonic() + CASE_SECONDS
    output = bytearray()
    with selectors.DefaultSelector() as selector:
        selector.register(process.stdout, selectors.EVENT_READ)
        while selector.select(max(0, deadline - time.monotonic())):
            chunk = os.read(process.stdout.fileno(), 4096)
            if not chunk:
                try:
                    process.wait(timeout=max(0, deadline - time.monotonic()))
                except subprocess.TimeoutExpired:
                    return "TIME_LIMIT", b""
                return "EXITED", bytes(output)
            output.extend(chunk)
            if len(output) > MAX_OUTPUT_BYTES:
                return "OUTPUT_LIMIT", b""
            if time.monotonic() >= deadline:
                break
    return "TIME_LIMIT", b""


def evaluate(language, source, cases):
    counts = {}
    for case in cases:
        outcome, output = run_case(language, source, case["stdin"])
        if outcome == "OK":
            actual = b" ".join(output.split())
            expected = b" ".join(case["expected"].encode().split())
            outcome = "PASSED" if actual == expected else "WRONG_ANSWER"
        if outcome == "COMPILE_ERROR":
            return {"total": len(cases), "passed": 0, "outcomes": {outcome: len(cases)}}
        counts[outcome] = counts.get(outcome, 0) + 1
    return {"total": len(cases), "passed": counts.get("PASSED", 0), "outcomes": counts}


def validate(value):
    def bounded_string(item, limit):
        return isinstance(item, str) and len(item.encode()) <= limit

    language, source, cases = value["language"], value["source"], value["cases"]
    if language not in LANGUAGES or not bounded_string(source, 100_000) or not source.strip():
        raise ValueError("Invalid submission")
    if not isinstance(cases, list) or not 1 <= len(cases) <= 6:
        raise ValueError("Invalid test cases")
    for case in cases:
        if not bounded_string(case["stdin"], 4096) or not bounded_string(case["expected"], 4096):
            raise ValueError("Invalid test case")
    return language, source, cases


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def do_GET(self):
        if self.path == "/health":
            return self.respond(200, {"status": "ok"})
        return self.respond(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/evaluate":
            return self.respond(404, {"error": "Not found"})
        authorization = self.headers.get("Authorization", "").encode()
        if not hmac.compare_digest(authorization, f"Bearer {TOKEN}".encode()):
            return self.respond(401, {"error": "Unauthorized"})
        if not SLOTS.acquire(blocking=False):
            return self.respond(429, {"error": "Runner busy"})
        try:
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 1 <= length <= MAX_REQUEST_BYTES:
                    raise ValueError("Invalid body size")
                request = validate(json.loads(self.rfile.read(length)))
            except (ValueError, KeyError, TypeError, TimeoutError):
                return self.respond(400, {"error": "Invalid request"})
            try:
                result = evaluate(*request)
            except (OSError, RuntimeError, subprocess.SubprocessError):
                self.log_error("Sandbox execution failed")
                return self.respond(503, {"error": "Runner unavailable"})
            return self.respond(200, result)
        finally:
            SLOTS.release()

    def respond(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    if len(TOKEN) < 32:
        raise SystemExit("CODE_RUNNER_TOKEN must be at least 32 characters")
    ThreadingHTTPServer(("0.0.0.0", 8200), Handler).serve_forever()
