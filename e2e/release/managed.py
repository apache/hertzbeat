# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

"""Exercise the packaged JVM supervisor in a private Linux network and mount namespace."""

import hashlib
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import file_merge
from versions import elf, native, sha
from versions import runtime as inspect_runtime


def emit(**data):
    record = json.dumps(dict(action=action, tag=tag, at=time.time_ns() // 1_000_000, **data))
    assert token not in record
    print(record)


def wait_for(condition, seconds):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        result = condition()
        if result:
            return result
        time.sleep(0.15)
    raise TimeoutError("Collector state transition timed out")


def started(pid):
    try:
        fields = Path(f"/proc/{pid}/stat").read_text().split()
        if fields[2] != "Z":
            return fields[21]
    except (FileNotFoundError, ProcessLookupError):
        return None


def exe(pid):
    return Path(f"/proc/{pid}/exe")


def children(pid):
    for record in Path(f"/proc/{pid}/task").glob("*/children"):
        try:
            for item in record.read_text().split():
                if started(int(item)) and exe(item).readlink() == home / runtime:
                    yield int(item)
        except (FileNotFoundError, ProcessLookupError):
            continue


def supervisors():
    for folder in Path("/proc").iterdir():
        if folder.name.isdigit():
            try:
                if (folder / "cwd").readlink() == home and (
                    folder / "exe"
                ).readlink() == home / "java/bin/java":
                    yield int(folder.name)
            except OSError:
                continue


def supervisor_record():
    # The startup script can return before /proc shows a single live JVM.
    candidates = list(supervisors())
    if len(candidates) != 1:
        return None
    pid = candidates[0]
    stamp = started(pid)
    if stamp:
        return {"java": pid, "javaStart": stamp}
    return None


def opened(port, host="127.0.0.1"):
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except OSError:
        return False


def assignment(line):
    literal = re.fullmatch(r"export ([A-Z_]+)=('[a-zA-Z0-9./:_%-]+'|[a-zA-Z0-9.,~=_:%-]+)", line)
    if not literal:
        raise ValueError("Expected one literal exporter assignment")
    return literal[1], literal[2].strip("'")


def variables():
    fields = {}
    clear, *exports = request["blocks"]["configure_environment"].splitlines()
    assert clear == "unset MANAGER_IP"
    for line in exports:
        key, value = assignment(line)
        assert key not in fields
        fields[key] = value
    assert fields["IDENTITY"] == "edge-" + tag
    assert fields["MODE"] == "public"
    assert fields["MANAGER_PORT"] == os.environ["HB_RELEASE_MANAGER_PORT"]
    assert fields["MANAGER_HOST"] == fields["COLLECTOR_IP"] == "127.0.0.1"
    assert set(fields) <= {
        "IDENTITY",
        "MODE",
        "MANAGER_HOST",
        "MANAGER_PORT",
        "COLLECTOR_IP",
        "HERTZBEAT_OTEL_RUNTIME_ENABLED",
        "HERTZBEAT_OTEL_HOST_METRICS_ENABLED",
        "HERTZBEAT_OTLP_HTTP_ENDPOINT",
        "HERTZBEAT_OTLP_TOKEN",
        "HERTZBEAT_OTEL_HOST_METRICS_INTERVAL",
        "HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT",
        "HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT",
        "OTEL_RESOURCE_ATTRIBUTES",
    }
    if request["recipe"] == "hertzbeat_hybrid_collector":
        assert fields["HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT"] == "127.0.0.1:4317"
        assert fields["HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT"] == "127.0.0.1:4318"
    assert fields["HERTZBEAT_OTLP_TOKEN"] == token
    assert fields["HERTZBEAT_OTEL_RUNTIME_ENABLED"] == "true"
    port = os.environ["HB_RELEASE_HTTP_PORT"] if not request.get("bad") else "19599"
    assert fields["HERTZBEAT_OTLP_HTTP_ENDPOINT"] == f"http://127.0.0.1:{port}/api/otlp"
    return fields


def install_file(source, destination):
    # Share immutable libraries of the same job only. Keep the launcher, Go
    # executable, configuration, logs and state private to each installation.
    path = Path(source).relative_to(archive)
    if (path.parts[0] == "lib" and path.suffix == ".jar") or path.parts[:2] == ("java", "lib"):
        os.link(source, destination)
        return destination
    return shutil.copy2(source, destination)


def prepare():
    assert archive.is_absolute() and (archive / runtime).is_file()
    assert not any(opened(port) for port in (4317, 4318, 1159, 8888))
    if home.exists():
        assert (home / "wizard.yml").read_text() == request["blocks"]["configure_source"]
        return
    shutil.copytree(
        archive, home, copy_function=install_file, ignore=shutil.ignore_patterns("logs", "data", "temp")
    )
    for name in ["logs", "data", "temp", "home"]:
        (home / name).mkdir(exist_ok=True)
    config = request["blocks"]["configure_source"]
    assert token not in config and "<" not in config
    assert "0.0.0.0" not in config and "runtime-binary:" not in config
    if request["recipe"] in ("hertzbeat_file_logs", "nginx"):
        assert "/var/log" in {
            line.split()[4] for line in Path("/proc/self/mountinfo").read_text().splitlines()
        }
        assert os.path.samefile(os.environ["HB_RELEASE_LOG_ROOT"], "/var/log")
    (home / "wizard.yml").write_text(config)
    assert sha(home / "config/application.yml") == sha(archive / "config/application.yml")


def command(*args):
    return subprocess.check_output(args, stderr=subprocess.STDOUT, text=True, timeout=10).strip()


def check(pid, old=None, preflight_result=None, merged=None):
    def ready():
        assert started(pid), "The packaged JVM stopped before readiness"
        candidates = [p for p in children(pid) if p != old]
        if len(candidates) == 1 and all(opened(port) for port in (4317, 4318, 1159)):
            return candidates[0]

    child = wait_for(ready, 62)
    assert list(supervisors()) == [pid]
    parent = int(re.search(r"PPid:\s+(\d+)", Path(f"/proc/{child}/status").read_text())[1])
    assert parent == pid and exe(pid).readlink() == home / "java/bin/java"
    assert exe(child).readlink() == home / runtime
    env = Path(f"/proc/{pid}/environ").read_bytes().decode().split("\0")
    installation = cluster_environment(archive.parent)
    assert all(key + "=" + value in env for key, value in installation.items())
    loaded = variables()
    if request.get("merge"):
        loaded.update(assignment(line) for line in request["merge"]["configure_environment"].splitlines()
                      if line.startswith("export HERTZBEAT_"))
        if request["mergeRecipe"] == file_merge.HOST:
            loaded["OTEL_RESOURCE_ATTRIBUTES"] = loaded["OTEL_RESOURCE_ATTRIBUTES"].replace(
                "service.name=" + tag + ",", "service.name=" + tag + "-more,", 1
            )
    assert all(f"{key}={value}" in env for key, value in loaded.items())
    assert not any(value.startswith("MANAGER_IP=") for value in env)
    assert "SPRING_CONFIG_ADDITIONAL_LOCATION=file:" + str(home / "wizard.yml") in env
    assert (home / "wizard.yml").read_text() == request["blocks"]["configure_source"]
    assert not any(key.startswith("HERTZBEAT_OTEL_RUNTIME_BINARY=") for key in env)
    hashes = [
        sha(path)
        for path in (Path(os.environ["HB_RELEASE_RUNTIME"]), archive / runtime, home / runtime, exe(child))
    ]
    assert len(set(hashes)) == 1
    elf(exe(pid), arch)
    manifest = json.loads((home / runtime.parent / "runtime-manifest.json").read_text())
    binary = inspect_runtime(exe(child), arch, manifest)
    assert sha(exe(pid)) == sha(archive / "java/bin/java")
    listeners = sorted(
        line.split()[3].replace("[::ffff:127.0.0.1]", "127.0.0.1")
        for line in command("ss", "-Hlnpt").splitlines()
        if f"pid={child}," in line
    )
    assert {"127.0.0.1:4317", "127.0.0.1:4318"}.issubset(listeners)
    assert not any(opened(port, "127.0.0.2") for port in (4317, 4318))
    record = {"java": pid, "go": child, "javaStart": started(pid), "goStart": started(child)}
    pid_record.write_text(json.dumps(record))
    emit(
        **record,
        **({"merge": merged} if merged else {}),
        native_arch=arch,
        ppid=parent,
        hashes=hashes,
        manifest=manifest,
        listeners=listeners,
        **binary,
        jvm=command(str(exe(pid)), "-version").splitlines()[0],
        jvm_sha256=sha(exe(pid)),
        launcher_sha256=sha(home / "bin/startup.sh"),
        preflight=hashlib.sha256(request["blocks"]["preflight"].encode()).hexdigest(),
        preflight_result=preflight_result,
        wizard=sha(home / "wizard.yml"),
        environment=hashlib.sha256(
            request["blocks"]["configure_environment"].replace(token, "${HERTZBEAT_TOKEN}").encode()
        ).hexdigest(),
        launcher=hashlib.sha256(request["blocks"]["start_collector"].encode()).hexdigest(),
        defaults=sha(home / "config/application.yml"),
    )


def preflight(env):
    def require(command, label):
        return "  " + command + " || { echo 'FAIL: " + label + "'; exit 1; }"

    checks = [
        "(",
        require("test -r bin/startup.sh", "bin/startup.sh"),
        require("command -v netstat", "netstat (net-tools)"),
        "  jvm=java",
        "  if test -f ./java/bin/java; then jvm=./java/bin/java; fi",
        require("command -v awk", "awk"),
        """  major=$("$jvm" -XshowSettings:properties -version 2>&1 | awk '$1=="java.specification.version" {print $3}')""",
        require("[[ $major =~ ^[0-9]+$ && $major -ge 25 ]]", "Java 25+"),
        '  case "$(uname -m)" in',
        '    aarch64) runtime=runtime/linux-arm64/hertzbeat-otel-runtime ;;',
        '    x86_64) runtime=runtime/linux-amd64/hertzbeat-otel-runtime ;;',
        '    *) echo "FAIL: unsupported CPU"; exit 1 ;;',
        "  esac",
        '  test -x "$runtime" || { echo "FAIL: $runtime"; exit 1; }',
    ]
    if not request.get("merge"):
        checks.extend([
            require(
                "LC_ALL=C bash -c '[[ -v COMMON_SECRET && ${#COMMON_SECRET} =~ ^(16|24|32)$ ]]'",
                "COMMON_SECRET (16, 24 or 32 bytes)",
            ),
            require(
                "LC_ALL=C bash -c '[[ ! -v CLUSTER_AUTH_ACTIVE_SECRET || "
                "${#CLUSTER_AUTH_ACTIVE_SECRET} == 0 || ${#CLUSTER_AUTH_ACTIVE_SECRET} -ge 32 ]]'",
                "CLUSTER_AUTH_ACTIVE_SECRET (at least 32 bytes when set)",
            ),
            require("listeners=$(netstat -tln)", "netstat -tln"),
            "  for port in 1159 4317 4318 8888 13133; do",
            '    if grep -Eq ":$port[[:space:]]" <<<"$listeners"; then echo "FAIL: TCP $port in use"; exit 1; fi',
            "  done",
        ])
    final = "  echo OK"
    status = "OK"
    source = request.get("mergeRecipe", request["recipe"])
    if source == "hertzbeat_file_logs":
        directory = f"/var/log/{tag}" + ("-more" if request.get("merge") else "")
        checks.append(require(f"test -x '{directory}' && test -r '{directory}'", f"read {directory}"))
        if request.get("merge"):
            path = directory + "/active.log"
            checks.append(require(f"test -f '{path}' && test -r '{path}'", f"read {path}"))
        else:
            final = f"  if test -w '{directory}'; then echo OK; else echo 'OK (read only)'; fi"
            if not os.access(directory, os.W_OK):
                status = "OK (read only)"
    if source == "nginx":
        path = "/var/log/nginx/access.log"
        directory = "/var/log/nginx"
        checks.append(require("command -v curl", "curl"))
        checks.append(require(f"test -x '{directory}' && test -r '{directory}'", f"read {directory}"))
        checks.append(require(f"test -f '{path}' && test -r '{path}'", f"read {path}"))
    script = request["blocks"]["preflight"]
    assert script == "\n".join([*checks, final, ")"])
    if not request.get("merge"):
        for key in ("COMMON_SECRET", "CLUSTER_AUTH_ACTIVE_SECRET"):
            invalid = dict(env)
            if key == "COMMON_SECRET":
                del invalid[key]
            else:
                invalid[key] = "short"
            rejected = subprocess.run(
                ["bash", "-s"], cwd=home, env=invalid, input=script, text=True, capture_output=True, timeout=10
            )
            assert rejected.returncode == 1 and rejected.stdout.splitlines()[-1].startswith("FAIL: " + key + " ")
            assert all(value not in rejected.stdout + rejected.stderr for value in cluster_environment(archive.parent).values())
    result = subprocess.run(
        ["bash", "-s"], cwd=home, env=env, input=script, text=True, capture_output=True, check=True, timeout=10
    )
    assert all(value not in result.stdout + result.stderr for value in cluster_environment(archive.parent).values())
    measured = result.stdout.splitlines()[-1]
    assert measured == status
    return measured


def cluster_environment(root):
    path = root / "cluster.json"
    assert path.is_file() and not path.is_symlink()
    assert path.stat().st_uid == os.getuid() and path.stat().st_mode & 0o777 == 0o600
    cluster = json.loads(path.read_text())
    return {key: cluster[key] for key in ("COMMON_SECRET", "CLUSTER_AUTH_ACTIVE_SECRET")}


def start():
    prepare()
    assert not list(supervisors())
    pid_record.unlink(missing_ok=True)
    env = dict(
        HOME=str(home / "home"),
        TMPDIR=str(home / "temp"),
        LANG="C.UTF-8",
        TZ="UTC",
        PATH=os.environ.get("HB_RELEASE_AGENT_PATH", "/usr/bin:/bin"),
        JAVA_TOOL_OPTIONS="-Xms64m -Xmx700m -XX:ActiveProcessorCount=2"
        f" -Duser.home={home}/home -Djava.io.tmpdir={home}/temp",
        GOMAXPROCS="2",
    )
    variables()
    exports = request["blocks"]["configure_environment"]
    merged = None
    if request.get("merge"):
        assert request["recipe"] == "hertzbeat_file_logs" and not request.get("bad")
        merged = file_merge.configure(home, env, tag, request["blocks"], request["merge"], token,
                                      request["mergeRecipe"], request["mergeService"])
        exports += "\n" + request["merge"]["configure_load"]
    env.update(cluster_environment(archive.parent))
    status = preflight(env)
    start = request["blocks"]["start_collector"]
    assert start == 'SPRING_CONFIG_ADDITIONAL_LOCATION="file:$PWD/wizard.yml" bash bin/startup.sh'
    with (case / "startup.log").open("ab") as log:
        subprocess.run(
            ["bash", "-s"] if merged else ["bash", "-e", "-s"],
            cwd=home,
            env=env,
            input=(exports + "\n" + start + "\n").encode(),
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            timeout=55,
            check=True,
        )
    record = wait_for(supervisor_record, 6)
    pid_record.write_text(json.dumps(record))
    check(record["java"], preflight_result=status, merged=merged)


def stop():
    # A launcher failure can precede PID registration. Never use a port or
    # process name to choose a target. supervisors() matches this private
    # installation by both working directory and executable.
    record = None
    if pid_record.exists():
        record = json.loads(pid_record.read_text())
    elif (case / "startup.log").is_file():
        record = supervisor_record()
    if record:
        pid = record["java"]
        current = list(supervisors())
        if pid in current:
            assert current == [pid] and record["javaStart"] and started(pid) == record["javaStart"]
            os.kill(pid, signal.SIGTERM)
            wait_for(lambda: not started(pid), 42)
        if "go" in record:
            assert started(record["go"]) != record["goStart"]
    assert not list(supervisors()) and not any(opened(p) for p in (4317, 4318, 1159))
    for path in (home / "logs").rglob("*.log"):
        private = (token, *cluster_environment(archive.parent).values())
        data = path.read_bytes()
        assert all(value.encode() not in data for value in private)
    emit(stopped=True)


if __name__ == "__main__":
    if not __debug__ or os.getuid() == 0 or os.environ.get("HB_RELEASE_DISPOSABLE") != "1":
        raise RuntimeError("A disposable unprivileged test environment is required")
    if [name for _, name in socket.if_nameindex()] != ["lo"]:
        raise RuntimeError("Only the loopback interface may be present")
    os.umask(0o077)
    request = json.load(sys.stdin)
    tag, action = request["tag"], request["action"]
    assert re.fullmatch(r"hb-[a-z0-9-]+", tag)
    case = Path(os.environ["HB_RELEASE_SCRATCH"]) / tag
    assert case.is_dir() and not case.is_symlink()
    home = case / "edge"
    archive = Path(os.environ["HB_RELEASE_COLLECTOR"]).resolve(strict=True)
    arch = os.environ["HB_RELEASE_ARCH"]
    native(arch)
    runtime = Path(f"runtime/linux-{arch}/hertzbeat-otel-runtime")
    pid_record = case / "children.json"
    token = request["token"]
    assert re.fullmatch(r"[a-zA-Z0-9.~_-]{8,4096}", token)
    assert request["recipe"] in (
        "nginx",
        "hertzbeat_host_metrics",
        "hertzbeat_file_logs",
        "hertzbeat_prometheus",
        "hertzbeat_hybrid_collector",
    )

    if action == "start":
        start()
    elif action == "stop":
        stop()
    elif action == "reconfigured":
        record = json.loads(pid_record.read_text())
        pid, child = record["java"], record["go"]
        assert pid in list(supervisors()) and started(pid) == record["javaStart"]
        assert started(child) != record["goStart"]
        check(pid, child)
    elif action == "recover":
        record = json.loads(pid_record.read_text())
        pid, child = record["java"], record["go"]
        assert pid in list(supervisors()) and started(pid) == record["javaStart"]
        assert child in set(children(pid)) and started(child) == record["goStart"]
        os.kill(child, signal.SIGKILL)
        check(pid, child)
    else:
        raise ValueError("Unknown lifecycle action")
