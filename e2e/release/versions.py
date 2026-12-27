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

"""Verify native runners and provenance. No selection of a fallback release."""

import hashlib
import itertools
import json
import os
import platform
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TARGETS = {"amd64": ("x86_64", "X64", 62), "arm64": ("aarch64", "ARM64", 183)}
GO = "1.27.5"
OTEL = "0.167.0"
STABLE = "1.73.0"
GREPTIME = "1.3.2"
REQUIRED = {"go": GO, "core": OTEL, "contrib": OTEL, "greptime": GREPTIME}
CORE = "go.opentelemetry.io/collector/"
CONTRIB = "github.com/open-telemetry/opentelemetry-collector-contrib/receiver/"
DEPS = {
    CORE + "component": STABLE,
    CORE + "receiver/otlpreceiver": STABLE,
    CORE + "exporter/otlphttpexporter": OTEL,
    **{CONTRIB + n + "receiver": OTEL for n in ("prometheus", "hostmetrics", "filelog")},
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def save(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def text(*cmd):
    return subprocess.check_output(cmd, stderr=subprocess.STDOUT, text=True, timeout=20).strip()


def elf(path, arch):
    with path.open("rb") as f:
        header = f.read(20)
    require(
        header[:6] == b"\x7fELF\x02\x01" and int.from_bytes(header[18:20], "little") == TARGETS[arch][2],
        "Expected a native Linux " + arch + " executable",
    )


def native(arch):
    machine, runner, _ = TARGETS[arch]
    cpu = Path("/proc/cpuinfo").read_text()
    check = "CPU implementer" if arch == "arm64" else "vendor_id"
    require(
        platform.system() == "Linux"
        and os.uname().machine == machine
        and re.search(r"^" + check + r"\s*:", cpu, re.MULTILINE),
        "Linux runner architecture mismatch",
    )
    require(os.environ.get("RUNNER_ARCH", runner) == runner, "Actions runner architecture mismatch")
    elf(Path("/proc/self/exe"), arch)
    return {"arch": arch, "machine": machine, "runner": runner, "kernel": platform.release()}


def source():
    directory = ROOT / "hertzbeat-otel-runtime"
    manifest = json.loads((directory / "runtime-manifest.json").read_text())
    version = re.search(r"^go (\S+)", (directory / "go.mod").read_text(), re.MULTILINE)[1]
    return {
        "go": version,
        "core": manifest["otelCoreVersion"],
        "contrib": manifest["otelContribVersion"],
        "runtime": manifest["runtimeVersion"],
        "manifest": sha(directory / "runtime-manifest.json"),
    }


def modules(report, arch):
    rows = report.splitlines()
    require(rows[0].endswith(": go" + GO), "Unexpected Go build version")
    actual = {}
    for previous, line in itertools.pairwise(rows):
        values = line.split()
        if len(values) >= 3 and values[0] == "dep" and values[1] in DEPS:
            actual[values[1]] = values[2]
        if values and values[0] == "=>":
            require(
                len(previous.split()) < 2 or previous.split()[1] not in DEPS, "Replaced receiver or exporter"
            )
    for key, version in DEPS.items():
        require(actual.get(key) == "v" + version, "Unexpected or missing runtime module " + key)
    for build in ("GOARCH=" + arch, "GOOS=linux", "CGO_ENABLED=0"):
        require("\tbuild\t" + build in rows, "Wrong binary build settings")
    return actual


def revision(report):
    rows = report.splitlines()
    require("\tbuild\tvcs=git" in rows and "\tbuild\tvcs.modified=false" in rows, "Missing clean Git stamp")
    (sha1,) = re.findall(r"^\tbuild\tvcs\.revision=([0-9a-f]{40})$", report, re.MULTILINE)
    return sha1


def runtime(binary, arch, manifest):
    elf(binary, arch)
    report = text("go", "version", "-m", str(binary))
    actual = modules(report, arch)
    version = text(binary, "--version")
    require(manifest["otelCoreVersion"] == manifest["otelContribVersion"] == OTEL, "Incorrect OTel manifest")
    require(
        version == "hertzbeat-otel-runtime version " + manifest["runtimeVersion"],
        "Binary/manifest version mismatch",
    )
    return {
        "revision": revision(report),
        "modules": actual,
        "goVersion": GO,
        "version": version,
        "sha256": sha(binary),
    }


def candidate(arch, sha1):
    require(
        re.fullmatch("[a-f0-9]{40}", sha1) and sha1 == text("git", "rev-parse", "HEAD"),
        "Candidate SHA mismatch",
    )
    info = {
        **native(arch),
        "sha": sha1,
        "source": source(),
        "required": dict(REQUIRED),
    }
    return info


def policy(info):
    require(info["required"] == REQUIRED, "Build uses a different release lock")
    for key in ("go", "core", "contrib"):
        require(
            info["source"][key] == info["required"][key],
            f"Candidate {key} version {info['source'][key]} differs from the release lock {info['required'][key]}",
        )


if __name__ == "__main__":
    import sys

    _, arch, sha1, output = sys.argv
    identity = candidate(arch, sha1)
    save(Path(output), identity)
    print(json.dumps(identity))
    policy(identity)
