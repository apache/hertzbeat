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

"""Compile the ARM64 SDK recipes copied in the browser in a fresh application directory."""

import hashlib
import json
import os
import re
import shutil
import socket
import sys
from pathlib import Path

from versions import ROOT, native, require, sha
from workload import SAMPLES, exported, launch, run

LOCKS = SAMPLES / "locks"
EXAMPLES = json.loads(Path(__file__).with_name("examples.json").read_text())
# setup file, source file, tool that reports the runtime version, lockfile
FILES = {
    "ruby": (None, "checkout.rb", ["ruby", "--version"], "gems.sha256"),
    "elixir": ("mix.exs", "checkout.exs", ["elixir", "--version"], "mix.lock"),
    "swift": ("Package.swift", "Sources/checkout/main.swift", ["swift", "--version"], "Package.resolved"),
    "cpp": ("CMakeLists.txt", "checkout.cc", ["g++", "--version"], None),
    "rust": ("Cargo.toml", "src/main.rs", ["rustc", "-Vv"], "Cargo.lock"),
}
SDK = {"ruby": "1.14.0", "elixir": "1.7.0", "swift": "2.6.0", "cpp": "1.30.0", "rust": "0.33.1"}
VERSIONS = {
    "ruby": "ruby 4.0.10",
    "elixir": "Elixir 1.20.5",
    "swift": "Swift version 6.4.3",
    "rust": "rustc 1.100.1",
    "cpp": "g++",
}


def write_examples(name, case, blocks, example="example"):
    manifest, source, _, lock = FILES[name]
    # Validate the setup and all code before invoking a compiler or package manager.
    for item in ("setup", "example"):
        value = blocks["sdk_" + item]
        require(
            hashlib.sha256(value.encode()).hexdigest()
            == EXAMPLES[name][example if item == "example" else item],
            "Unreviewed " + name + " " + item,
        )
    require(blocks.get("sdk_build") == EXAMPLES[name].get("build"), "Unexpected SDK build command")
    require(blocks["sdk_run"] == EXAMPLES[name]["run"], "Unexpected launch command")
    case.mkdir(mode=0o700)
    if lock:
        shutil.copyfile(LOCKS / lock, case / lock)
    if manifest:
        (case / manifest).write_text(blocks["sdk_setup"])
    (case / source).parent.mkdir(exist_ok=True, parents=True)
    (case / source).write_text(blocks["sdk_example"])
    return case / source


def prefetch(name, case):
    # Warm dependencies without credentials or a running server. The actual run always
    # uses the clipboard, and must match the same reviewed setup and example.
    path = (
        ROOT
        / "hertzbeat-observability/src/main/java/org/apache/hertzbeat/observability/instrumentation/v2/service/LinuxSdkExamples.java"
    )
    text = path.read_text()
    blocks = {"sdk_run": EXAMPLES[name]["run"], "sdk_build": EXAMPLES[name].get("build")}
    for item in ("setup", "example"):
        start = text.split((name + "_" + item).upper() + ' = """\n', 1)[1]
        block = start.split('            """;', 1)[0]
        blocks["sdk_" + item] = "\n".join(line[12:] for line in block.split("\n")).replace("\\\\", "\\")
    if name == "swift":
        # Only the dependency prefetch uses this text. Both live examples must come from the UI.
        blocks["sdk_example"] = blocks["sdk_example"].replace(
            "let headers = %s", 'let headers = pairs("OTEL_EXPORTER_OTLP_HEADERS")'
        )
    return write_examples(name, case, blocks)


def environment(name, case, tools, blocks, *, project=False):
    env = {"HOME": str(case), "LANG": "C.UTF-8", "TZ": "UTC", "NO_PROXY": "*"}
    base = tools / name
    programs = [base / "bin"]
    if name == "elixir":
        programs.append(tools / "otp/bin")
        env.update(HOME=str(base / "home"), ERL_FLAGS="+S 2:2 +A 2", HEX_OFFLINE="1")
    if name == "rust":
        env.update(
            CARGO_HOME=str(base / "deps"),
            CARGO_TARGET_DIR=str(base / "target"),
            CARGO_PROFILE_DEV_DEBUG="0",
            CARGO_INCREMENTAL="0",
            CARGO_BUILD_JOBS="3",
            CARGO_NET_OFFLINE="true",
        )
    if name == "cpp":
        # Match the guide's user-local SDK installation. Use its actual CMake invocation.
        prefix = case / ".local/opentelemetry-cpp-1.30.0"
        prefix.parent.mkdir()
        prefix.symlink_to((base / "home" / ".local" / prefix.name).resolve(strict=True), target_is_directory=True)
    if name == "swift":
        programs.insert(0, base / "usr/bin")
        # Clang's precompiled modules embed their absolute path. Keep HOME and scratch space local.
        scratch = case / ".swift-tmp"
        scratch.mkdir(mode=0o700)
        env["TMPDIR"] = str(scratch)
        shutil.copytree(base / "checkout/.build", case / ".build", symlinks=True)
    if name == "ruby":
        lib = base / "lib"
        env.update(
            LD_LIBRARY_PATH=str(lib),
            RUBYLIB=str(lib / "ruby/4.0.0") + ":" + str(lib / "ruby/4.0.0/aarch64-linux"),
            GEM_HOME=str(case / "gems"),
            GEM_PATH=str(case / "gems") + ":" + str(lib / "ruby/gems/4.0.0"),
        )
    env["PATH"] = ":".join(map(str, [*programs, tools / "bin", "/usr/local/bin", "/usr/bin", "/bin"]))
    if name == "ruby":
        for line in (case / "gems.sha256").read_text().splitlines():
            digest, gem = line.split()
            require(sha(base / "gems" / gem) == digest, "Unverified gem")
            shutil.copyfile(base / "gems" / gem, case / gem)
        if not project:
            output = run(["/bin/bash", "-e", "-s"], case, env, script=blocks["sdk_setup"])
            require("opentelemetry-sdk-1.14.0" in output, "Ruby installation failed")
    return env


def execute(data):
    tag, lang, blocks = data["service"]["name"], data["framework"], data["blocks"]
    project = data.get("project") is True
    host = os.environ["HB_RELEASE_ARCH"]
    native(host)
    require(
        os.getuid() != 0
        and (host == "arm64" or (project and lang == "go" and host == "amd64"))
        and socket.if_nameindex() == [(1, "lo")]
        and os.environ["HB_RELEASE_DISPOSABLE"] == "1",
        "SDK cases require an isolated native Linux runner",
    )
    require(re.fullmatch("hb-[a-z0-9-]+", tag) and (lang in FILES or (project and lang == "go")),
            "Unknown application")
    tools = Path(os.environ["HB_RELEASE_CLIENTS"])
    case = Path(os.environ["HB_RELEASE_SCRATCH"]) / tag
    anonymous = data.get("anonymous") is True
    require(not anonymous or lang == "swift", "Unexpected profile")
    if lang == "cpp" and not data.get("restart"):
        installer = ROOT / "hertzbeat-observability/src/main/resources/instrumentation/examples/install-cpp.sh"
        require(blocks.get("cpp_install") == installer.read_text(), "C++ setup differs from the staged installation")
    if project:
        from sdk_project import restart_project, run_project

        if data.get("restart") is True:
            return restart_project(data, case, tools)
        if lang in {"cpp", "go"}:
            from project_native import run_project as native_project

            return native_project(data, case, tools)
        return run_project(data, case, tools)
    require(not data.get("restart"), "Expected a project before replaying a launcher")
    example = "anonymous" if anonymous else "example"
    source = write_examples(lang, case, blocks, example)
    env = environment(lang, case, tools, blocks)
    version = run(FILES[lang][2], case, env).strip()
    require(VERSIONS[lang] in version, "Wrong language runtime")
    if lang == "elixir":
        require("Erlang/OTP 29" in version, "Wrong BEAM")
    if "sdk_build" in blocks:
        run(["/bin/bash", "-e", "-s"], case, env, script=blocks["sdk_build"])
    exported(blocks["configure_exporter"], data["service"], data["token"], False, lang, anonymous=anonymous)
    output, timing = launch(blocks, "sdk_run", case, env, data["token"])
    match = re.search(r"trace-id ([0-9a-fA-F]{32}) bytes ([1-9][0-9]*)", output)
    require(match and int(match[1], 16) and int(match[2]) == source.stat().st_size, "Wrong source readback")
    lock = FILES[lang][-1]
    if lock:
        require(sha(case / lock) == sha(LOCKS / lock), "Dependency lock changed")
    require(sha(source) == EXAMPLES[lang][example], "Example changed on disk")
    return {
        "tag": tag,
        **timing,
        "arch": "arm64",
        "framework": lang,
        "protocol": "http/protobuf",
        "traceId": match[1].lower(),
        "value": int(match[2]),
        "versions": {"runtime": version, "sdk": SDK[lang]},
        "anonymous": anonymous,
        "code": sha(source),
        "lock": sha(case / lock) if lock else None,
    }


if __name__ == "__main__":
    if len(sys.argv) == 3:
        prefetch(sys.argv[1], Path(sys.argv[2]))
    else:
        print(json.dumps(execute(json.loads(sys.stdin.readline()))))
