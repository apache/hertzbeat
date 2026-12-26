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

"""Add the copied Go and C++ snippets to a small pre-existing application."""

import json
import os
import shlex
import shutil
import tempfile
from pathlib import Path

from sdk_project import OUTPUT, PROJECTS, check_output, replace, save_project
from versions import elf, require, sha
from workload import GUIDES, SAMPLES, digest, exported, launch, run

PINS = json.loads(Path(__file__).with_name("native-projects.json").read_text())
ORIGINAL = {"cpp": PROJECTS / "cpp/inventory.cc", "go": PROJECTS / "go/main.go"}
ENTRY = {"cpp": "./build-hertzbeat/inventory-api", "go": "./inventory-api"}


def original_hash(name):
    main = ORIGINAL[name]
    if name == "cpp":
        return digest("\n".join(sha(main.parent / path) for path in ("CMakeLists.txt", main.name, "src/stock.cc")))
    return sha(main)


def write_project(name, case, blocks):
    hashes = {key: digest(value) for key, value in blocks.items() if key != "configure_exporter"}
    require(hashes == PINS[name], "Unexpected native SDK instructions")
    source = ORIGINAL[name]
    text = source.read_text()
    require("opentelemetry" not in text.lower(), "Expected uninstrumented application")
    case.mkdir(mode=0o700)
    if name == "go":
        shutil.copyfile(source.with_name("go.mod"), case / "go.mod")
        (case / "telemetry.go").write_text(blocks["start_sdk_initialization"])
        text = replace(text, "func main() {", "func main() {\n\t" + blocks["start_application_startup"])
        anchor = "func reserveStock(quantity int) int {"
        text = replace(text, anchor, anchor + "\n\t" + blocks["go_operation"])
    else:
        cmake = source.with_name("CMakeLists.txt").read_text()
        # The business function is compiled by stock. Uncomment only the optional line from the guide.
        link = "target_link_libraries(stock PRIVATE inventory-api_hertzbeat_otel)"
        instructions = replace(blocks["cpp_link"], "# " + link, link)
        (case / "CMakeLists.txt").write_text(cmake + instructions)
        (case / "hertzbeat_otel.hpp").write_text(blocks["cpp_header"])
        shutil.copyfile(source, case / source.name)
        source = source.parent / "src/stock.cc"
        (case / "src").mkdir()
        text = source.read_text()
        require("opentelemetry" not in text.lower(), "Expected uninstrumented business library")
        anchor = "int reserveStock(int quantity) {"
        text = replace(text, anchor, blocks["cpp_include"] + "\n" + anchor + "\n    " + blocks["cpp_operation"])
    (case / source.relative_to(PROJECTS / name)).write_text(text)
    return hashes


def check_go_sample(case, build):
    # Exercise the exact sample copied earlier with names that cannot be used as release directory names.
    sample = case.with_name(case.name.removesuffix("-project")) / "cmd/application/order.go"
    require(sha(sample) == sha(GUIDES / "order.go"), "Different Go sample")
    with tempfile.TemporaryDirectory(dir=case) as tmp:
        source, test = Path(tmp) / "order.go", Path(tmp) / "order_test.go"
        shutil.copyfile(sample, source)
        shutil.copyfile(SAMPLES / test.name, test)
        output = run(["go", "test", "-mod=readonly", "-count=1", "-v", str(source), str(test)], case, build)
        require("--- PASS: TestCheckoutServiceName " in output, "Go checkout route was not exercised")


def prepare(name, case, tools, blocks):
    from sdk import SDK, environment

    env = environment(name, case, tools, blocks, project=True)
    if name == "cpp":
        version = run(["g++", "--version"], case, env).strip()
        run(["/bin/bash", "-e", "-s"], case, env, script=blocks["cpp_build"])
        return env, {"runtime": version, "sdk": SDK[name]}

    # This cache only supplies the reviewed modules. No flags or telemetry settings
    # are added to the project's usual build or run command.
    build = dict(env, GOPATH=str(tools / "gopath"), GOCACHE=str(tools / "gocache"),
                 GOPROXY="off", GOTOOLCHAIN="local", GOENV="off")
    runtime = run(["go", "version"], case, build).strip()
    modules = shlex.split(blocks["install_install_command"])[2:]
    run(["/bin/bash", "-e", "-s"], case, build, script=blocks["install_install_command"])
    require("all modules verified" in run(["go", "mod", "verify"], case, build), "Module verification failed")
    mod = (case / "go.mod").read_text()
    require(all(dep.replace("@", " ") in mod for dep in modules), "Pinned Go dependency changed")
    check_go_sample(case, build)
    run(["go", "build", "."], case, build)
    return env, {"runtime": runtime, "modules": modules}


def run_project(data, case, tools):
    name, blocks, service = data["framework"], data["blocks"], data["service"]
    arch, grpc = os.environ["HB_RELEASE_ARCH"], data.get("grpc") is True
    require(name in ENTRY and not data.get("anonymous"), "Unexpected native project")
    require(not grpc or name == "go", "Unsupported native protocol")
    exported(blocks["configure_exporter"], service, data["token"], grpc, name)
    hashes = write_project(name, case, blocks)
    env, versions = prepare(name, case, tools, blocks)
    elf(case / ENTRY[name], arch)
    output, timing = launch({**blocks, "entry": ENTRY[name]}, "entry", case, env, data["token"])
    check_output(name, output)
    result = {
        "tag": service["name"], "arch": arch, "framework": name, "anonymous": False,
        "protocol": "grpc" if grpc else "http/protobuf", "versions": versions,
        "original": original_hash(name), "entry": ENTRY[name], "output": OUTPUT,
        "commands": {**hashes, "configure_exporter": timing["commands"]["configure_exporter"]},
        "preparedAt": timing["preparedAt"], "launchedAt": timing["launchedAt"],
    }
    return save_project(case, name, result, env)
