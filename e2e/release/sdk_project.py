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

"""Add reviewed browser snippets to an existing inventory app. Called inside sdk.execute's isolated runner."""

import json
import re
import shutil
from pathlib import Path
from textwrap import indent

from versions import elf, require, sha
from workload import SAMPLES, digest, exported, launch, replay_script, run

PROJECTS = SAMPLES / "inventory"
PINS = json.loads(Path(__file__).with_name("sdk-projects.json").read_text())
ORIGINAL = {
    "ruby": PROJECTS / "ruby/inventory.rb",
    "rust": PROJECTS / "rust/src/main.rs",
    "elixir": PROJECTS / "elixir/lib/inventory.ex",
    "swift": PROJECTS / "swift/Sources/inventory/main.swift",
}
ENTRY = {
    "ruby": "ruby -S bundle exec ruby inventory.rb",
    "rust": "./target/debug/inventory",
    "elixir": "mix run --no-compile run.exs",
    "swift": "./.build/debug/inventory",
}
OUTPUT = "reserved 1, remaining 2"
PROGRAM = {
    "ruby": "inventory.rb",
    "rust": "target/debug/inventory",
    "elixir": "run.exs",
    "swift": ".build/debug/inventory",
    "cpp": "build-hertzbeat/inventory-api",
    "go": "inventory-api",
}
RUNTIME_ENV = {
    "PATH", "LANG", "TZ", "NO_PROXY", "LD_LIBRARY_PATH", "TMPDIR",
    "RUBYLIB", "GEM_HOME", "GEM_PATH", "ERL_FLAGS", "HEX_OFFLINE",
}


def replace(text, anchor, fragment):
    require(text.count(anchor) == 1, "Inventory merge point changed")
    return text.replace(anchor, fragment)


def reviewed_fragments(name, blocks, anonymous):
    """Verify the entire clipboard before creating any files or invoking a package manager."""
    require(name in ORIGINAL and (not anonymous or name == "swift"), "Unknown project")
    expected = PINS[name]
    require(set(blocks) == {*expected, "configure_exporter"}, "Unexpected project instructions")
    hashes = {k: digest(blocks[k]) for k in expected}
    require(hashes == expected, "Unreviewed project fragments")
    return hashes


def write_project(name, case, blocks, anonymous):
    hashes = reviewed_fragments(name, blocks, anonymous)
    case.mkdir(mode=0o700)
    source = PROJECTS / name

    def write(path, text):
        dest = case / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text)

    business = ORIGINAL[name].read_text()
    setup, code, call = blocks["sdk_setup"], blocks["sdk_example"], blocks["sdk_call"]
    if name == "ruby":
        write("Gemfile", (source / "Gemfile").read_text() + setup)
        write("stock_telemetry.rb", code)
        write("inventory.rb", replace(business, "\nreserve_stock\n", "\n" + call))
    elif name == "rust":
        write("Cargo.toml", (source / "Cargo.toml").read_text() + setup)
        write("src/stock_telemetry.rs", code)
        write("src/main.rs", replace(business, "    reserve_stock();\n", indent(call, "    ")))
    elif name == "elixir":
        manifest = (source / "mix.exs").read_text()
        write("mix.exs", replace(manifest, "deps: []", "deps: [\n" + indent(setup, "        ") + "      ]"))
        write("config/runtime.exs", blocks["sdk_target"])
        write("lib/inventory.ex", business)
        write("lib/stock_telemetry.ex", code)
        write("run.exs", replace((source / "run.exs").read_text(), "Inventory.reserve_stock()\n", call))
    elif name == "swift":
        manifest = (source / "Package.swift").read_text()
        packages = "dependencies: [\n" + indent(setup, "        ") + "    ],"
        products = "dependencies: [\n" + indent(blocks["sdk_target"], "            ") + "        ])"
        manifest = replace(manifest, "dependencies: [],", packages)
        write("Package.swift", replace(manifest, "dependencies: [])", products))
        write("Sources/inventory/StockTelemetry.swift", code)
        write("Sources/inventory/main.swift", replace(business, "\nreserveStock()\n", "\n" + call))
    return hashes


def prepare(name, case, tools, blocks):
    """Reuse the sample's pinned tools and offline dependency cache, never its application source."""
    from sdk import FILES, LOCKS, VERSIONS, environment

    _, _, version_command, lock = FILES[name]
    locked = (LOCKS / lock).read_text()
    if name == "rust":
        # Cargo records the application name in its lock alongside its dependencies.
        locked = replace(locked, 'name = "checkout"', 'name = "inventory"')
    (case / lock).write_text(locked)
    env = environment(name, case, tools, blocks, project=True)
    version = run(version_command, case, env).strip()
    require(VERSIONS[name] in version, "Unexpected inventory toolchain")
    if name == "ruby":
        # The hosted Ruby toolcache has been relocated. -S uses its actual Ruby interpreter.
        cache = case / "vendor/cache"
        cache.mkdir(parents=True)
        for gem in case.glob("*.gem"):
            gem.rename(cache / gem.name)
        run(["ruby", "-S", "bundle", "install", "--local"], case, env)
    elif name == "rust":
        env["CARGO_TARGET_DIR"] = str(case / "target")
        run(["cargo", "build", "--locked"], case, env)
    elif name == "elixir":
        require("Erlang/OTP 29" in version, "Wrong BEAM")
        run(["mix", "deps.get", "--check-locked"], case, env)
        run(["mix", "compile"], case, env)
    elif name == "swift":
        run(["swift", "build", "--product", "inventory", "-j", "2"], case, env)
    if name in {"swift", "rust"}:
        elf(case / ENTRY[name], "arm64")
    require((case / lock).read_text() == locked, "Inventory dependencies changed")
    return env, version


def check_output(name, output):
    lines = output.splitlines()
    require(lines.count(OUTPUT) == 1, "Expected exactly one reservation")
    if name not in ENTRY:
        return None  # The Go and C++ inventory applications do not print a trace ID.
    traces = [line for line in lines if line.lstrip().startswith("trace-id")]
    require(len(traces) == 1, "Expected one trace for the reservation")
    match = re.fullmatch(r"trace-id ([0-9a-fA-F]{32})", traces[0])
    require(match and int(match[1], 16), "Invalid reservation trace")
    return match[1].lower()


def run_project(data, case, tools):
    from sdk import SDK

    name, blocks, service = data["framework"], data["blocks"], data["service"]
    tag, token = service["name"], data["token"]
    anonymous = data.get("anonymous", False)
    require(data.get("project") is True and name in ORIGINAL, "Expected an existing SDK project")
    require(isinstance(anonymous, bool) and (not anonymous or name == "swift"), "Unexpected project profile")
    require(re.fullmatch("hb-[a-z0-9-]+", tag) and case.name == tag, "Unexpected inventory case")
    require("configure_exporter" in blocks, "Missing exporter")
    exported(blocks["configure_exporter"], service, token, False, name, anonymous=anonymous)
    switch = data.get("switchProfile") is True
    if switch:
        require(name == "swift" and not anonymous and not data.get("grpc") and not data.get("restart")
                and tag.endswith("-project-direct"), "Expected an HTTP Swift profile switch")
        hashes = reviewed_fragments(name, blocks, anonymous)
        case = case.with_name(tag.removesuffix("-direct"))
        state, env, files, _ = saved_project(case, name, True)
        require(files["Sources/inventory/StockTelemetry.swift"] == hashes["sdk_example"], "Different Swift source")
        version = state["versions"]["runtime"]
    else:
        hashes = write_project(name, case, blocks, anonymous)
        sources = {path: sha(path) for path in case.rglob("*") if path.is_file()}
        env, version = prepare(name, case, tools, blocks)
        require(all(sha(path) == expected for path, expected in sources.items()), "Project changed during build")

    # Only the existing app's normal command is supplied here. launch reads the wizard exporter
    # exactly as copied and blocks on the same browser signal check as the SDK sample.
    output, timing = launch({**blocks, "entry": ENTRY[name]}, "entry", case, env, token)
    trace_id = check_output(name, output)
    result = {
        "traceId": trace_id,
        "framework": name,
        "tag": tag,
        "arch": "arm64",
        "protocol": "http/protobuf",
        "anonymous": anonymous,
        "versions": {"runtime": version, "sdk": SDK[name]},
        "preparedAt": timing["preparedAt"],
        "launchedAt": timing["launchedAt"],
        "commands": {**hashes, "configure_exporter": timing["commands"]["configure_exporter"]},
        "original": sha(ORIGINAL[name]),
        "output": OUTPUT,
        "entry": ENTRY[name],
    }
    if switch:
        require(project_files(case, name) == files, "Switch modified the inventory build")
        launcher = sha(case / "bin/run-orders.sh")
        require(launcher == state["originalLauncher"], "Switch modified the inventory launcher")
        return {**result, "program": state["program"], "originalLauncher": launcher,
                "launcher": launcher, "switchProfile": True}
    return save_project(case, name, result, env)


def original_script(entry):
    return '#!/bin/sh\nset -eu\ncd "$(dirname "$0")/.."\nexec ' + entry + "\n"


def project_files(case, name):
    extra = {
        "ruby": ("Gemfile", "Gemfile.lock", "stock_telemetry.rb"),
        "swift": (
            "Package.swift", "Package.resolved", "Sources/inventory/main.swift", "Sources/inventory/StockTelemetry.swift",
        ),
        "elixir": (
            "config/runtime.exs", "mix.lock", "lib/stock_telemetry.ex", "lib/inventory.ex",
            "_build/dev/lib/inventory/ebin/Elixir.StockTelemetry.beam",
            "_build/dev/lib/inventory/ebin/Elixir.Inventory.beam",
        ),
    }
    return {f: sha(case / f) for f in (PROGRAM[name], *extra.get(name, ()))}


def save_project(case, name, result, env):
    """Retain the regular launcher and runtime paths, never the OTLP environment or token."""
    require(not any(k.startswith("OTEL_") for k in env), "Unexpected exporter in build environment")
    files = project_files(case, name)
    launcher = case / "bin/run-orders.sh"
    launcher.parent.mkdir(exist_ok=True)
    with launcher.open("x") as stream:
        stream.write(original_script(result["entry"]))
    launcher.chmod(0o700)
    result.update(program=files[PROGRAM[name]], launcher=sha(launcher), originalLauncher=sha(launcher))
    state = {k: result[k] for k in (
        "framework", "tag", "arch", "protocol", "anonymous", "versions",
        "original", "entry", "program", "originalLauncher",
    )}
    state["env"] = {k: env[k] for k in RUNTIME_ENV.intersection(env)}
    state["files"] = files
    state["exporter"] = result["commands"]["configure_exporter"]
    with (case / "inventory-state.json").open("x") as stream:
        json.dump(state, stream)
    return result


def saved_project(case, name, anonymous):
    """Verify the executable, project files and unmodified launcher before a fresh process starts."""
    state = json.loads((case / "inventory-state.json").read_text())
    require(state["framework"] == name and state["tag"] == case.name and state["anonymous"] is anonymous,
            "Restart is for a different project")
    grpc = state["protocol"] == "grpc"
    require(state["protocol"] == "http/protobuf" or (grpc and name == "go"), "Invalid restart protocol")
    files = project_files(case, name)
    require(state.pop("files") == files and state["program"] == files[PROGRAM[name]], "Different inventory build")
    if name in ENTRY:
        entry = ENTRY[name]
    else:
        from project_native import ENTRY as native_entry

        entry = native_entry[name]
    original = original_script(entry)
    require(state["entry"] == entry and state["originalLauncher"] == digest(original), "Different startup command")
    env = state.pop("env")
    require(set(env) <= RUNTIME_ENV, "Unexpected restart environment")
    env["HOME"] = str(case)
    require(sha(case / "bin/run-orders.sh") == state["originalLauncher"], "Different inventory launcher")
    return state, env, files, original


def restart_project(data, case, tools):
    """Run the very same build from a new shell, using the browser's script guide."""
    name, blocks, service = data["framework"], data["blocks"], data["service"]
    tag, token, anonymous = service["name"], data["token"], data.get("anonymous", False)
    require(data.get("project") is True and data.get("restart") is True and name in PROGRAM, "Not a project restart")
    require(re.fullmatch("hb-[a-z0-9-]+", tag) and case.name == tag, "Unexpected inventory case")
    require(set(blocks) == {"configure_private_file", "configure_exporter", "configure_launcher", "send_launch"},
            "Unexpected restart instructions")
    state, env, files, original = saved_project(case, name, anonymous)
    grpc = state["protocol"] == "grpc"
    exporter = blocks["configure_exporter"]
    exported(exporter, service, token, grpc, name, anonymous=anonymous)
    masked = exporter.replace(token, "${HERTZBEAT_TOKEN}") if token else exporter
    require(digest(masked) == state.pop("exporter"), "Exporter changed on restart")
    if name == "elixir":
        # Mix must still find Hex and Rebar3 when the service gets its own private HOME.
        shutil.copytree(tools / "elixir/home/.mix", case / ".mix")
    output, timing = replay_script(case, blocks, env, token, original)
    trace_id = check_output(name, output)
    require(project_files(case, name) == files, "Restart modified the inventory build")
    result = {**state, **timing, "output": OUTPUT, "launcher": sha(case / "bin/run-orders.sh")}
    if trace_id is not None:
        result["traceId"] = trace_id
    return result
