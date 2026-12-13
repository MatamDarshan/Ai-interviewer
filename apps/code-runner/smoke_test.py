"""Run against the local coding broker after building and starting both images."""

import json
import os
import urllib.error
import urllib.request


URL = os.environ.get("CODE_RUNNER_URL", "http://127.0.0.1:8200")
TOKEN = os.environ["CODE_RUNNER_TOKEN"]


def grade(language, source, stdin="2 3\n", expected="5", token=TOKEN):
    payload = {"language": language, "source": source, "cases": [{"stdin": stdin, "expected": expected}]}
    req = urllib.request.Request(
        f"{URL}/evaluate", json.dumps(payload).encode(),
        {"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=25) as response:
        return json.load(response)


def check(language, source, outcome, stdin="2 3\n", expected="5"):
    result = grade(language, source, stdin, expected)
    assert result == {"total": 1, "passed": int(outcome == "PASSED"), "outcomes": {outcome: 1}}, result
    print(f"{language}: {outcome}")


if __name__ == "__main__":
    try:
        grade("python", "print(5)", token="wrong-token")
    except urllib.error.HTTPError as error:
        assert error.code == 401, error
    else:
        raise AssertionError("Unauthenticated execution was accepted")

    check("python", "print(sum(map(int, input().split())))", "PASSED")
    check("javascript", "console.log(require('fs').readFileSync(0,'utf8').trim().split(/\\s+/).map(Number).reduce((a,b)=>a+b));", "PASSED")
    check("c", '#include <stdio.h>\nint main(void){int a,b; if(scanf("%d %d",&a,&b)!=2) return 1; printf("%d",a+b);}', "PASSED")
    check("cpp", '#include <iostream>\nint main(){int a,b;if(!(std::cin>>a>>b)) return 1; std::cout<<a+b;}', "PASSED")
    check("java", "import java.util.Scanner; public class Main { public static void main(String[] args) { Scanner s = new Scanner(System.in); System.out.println(s.nextInt()+s.nextInt()); }}", "PASSED")
    check("python", "print(4)", "WRONG_ANSWER")
    check("c", "not valid C;", "COMPILE_ERROR")
    check("python", "raise ValueError('program failed')", "RUNTIME_ERROR")
    check("python", "while True: pass", "TIME_LIMIT")
    check("python", "print('x' * 20000)", "OUTPUT_LIMIT")
    check("python", "bytearray(350 * 1024**2)", "RESOURCE_LIMIT")
    check("python", """
import errno, os, socket
from pathlib import Path
assert os.getuid() == 65532
assert not Path('/var/run/docker.sock').exists()
assert 'CODE_RUNNER_TOKEN' not in os.environ
try:
    Path('/etc/phase6-test').write_text('blocked')
except OSError as exc:
    assert exc.errno == errno.EROFS
else:
    raise AssertionError('writable root filesystem')
Path('/work/phase6-test').write_text('ok')
assert {name for _, name in socket.if_nameindex()} == {'lo'}
with socket.socket() as sock:
    sock.settimeout(1)
    assert sock.connect_ex(('192.0.2.1', 80)) != 0
cgroup = Path('/sys/fs/cgroup')
assert int((cgroup / 'memory.max').read_text()) == 256 * 1024**2
assert int((cgroup / 'pids.max').read_text()) == 48
quota, period = (cgroup / 'cpu.max').read_text().split()
assert quota == period
print('isolated')
""", "PASSED", stdin="", expected="isolated")
