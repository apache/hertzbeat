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

"""Parse copied service drop-ins in a disposable filesystem. No daemon or service is started."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path

from versions import elf, native, require, sha
from workload import NODE_PRELOAD, OTLP_OVERRIDES, digest

MODES = {"systemd", "fpm", "apache"}
ANALYZE = Path("/usr/bin/systemd-analyze")
STUB = Path("/usr/bin/true")
VERSION = r"systemd \d+(?: \([A-Za-z0-9. _+~:-]+\))?"
SHELL = ("configure_service_file", "configure_dropin", "send_launch")


def launcher(recipe, path, profile="server-direct"):
    text = "[Service]\nEnvironmentFile=" + path
    text += "".join("\nUnsetEnvironment=" + keys for keys in OTLP_OVERRIDES)
    if profile == "external-none":
        require(recipe == "swift_sdk", "Unexpected anonymous systemd recipe")
        return text + "\nUnsetEnvironment=OTEL_EXPORTER_OTLP_HEADERS"
    require(profile == "server-direct", "Unknown systemd profile")
    if recipe.startswith("nodejs_"):
        text += "\nEnvironmentFile=" + path.removesuffix("otel.env") + "node.env"
    return text


def php_guard(unit, scope, action, claim=False):
    first = """if [ ! -e "$dir" ]; then
  drop=/etc/systemd/system/$unit.d/90-hertzbeat.conf
  sudo test ! -e "$drop" || stop 'Check the existing drop-in.'
  read -r -p "Dedicated site only. Type $unit to confirm: " answer
  test "$answer" = "$unit" || stop 'Use one unit per site.'
  sudo install -d -m 755 /etc/hertzbeat
  sudo mkdir -m 755 "$dir" || exit 1
  sudo mkdir -m 755 "$owner"
fi
""" if claim else ""
    body = f"""set -eu
unit={unit}
dir=/etc/hertzbeat/$unit
stop() {{ echo "Stop. $1" >&2; exit 1; }}
test -f composer.json || stop 'Run in the site directory.'
id=$(systemctl show -p Id --value "$unit")
test "$id" = "$unit" || stop 'Use the canonical unit name.'
scope={scope}
project=$(pwd -P | sha256sum)
owner="$dir/site-$scope-${{project%% *}}"
{first}sudo test -d "$owner" || stop 'Conflict. Check the site and unit.'
{action}"""
    return "(\n" + textwrap.indent(body, "  ") + "\n)"


def php_commands(unit, scope):
    prepare = (
        'sudo install -d -m 755 "/etc/systemd/system/$unit.d"\n'
        'sudo touch "$dir/otel.env"\n'
        'sudo chmod 600 "$dir/otel.env"\n'
        'sudoedit "$dir/otel.env"'
    )
    restart = (
        'sudo systemctl daemon-reload &&\n'
        'sudo systemctl restart "$unit" &&\n'
        'systemctl is-active "$unit"'
    )
    return (
        php_guard(unit, scope, prepare, claim=True),
        php_guard(unit, scope, 'sudoedit "/etc/systemd/system/$unit.d/90-hertzbeat.conf"'),
        php_guard(unit, scope, restart),
    )


def keys(recipe, mode):
    selected = {*SHELL, "configure_launcher", "configure_exporter"}
    if mode in ("apache", "fpm"):
        selected.add("configure_pool" if mode == "fpm" else "configure_vhost")
    if recipe.startswith("dotnet_"):
        selected.add("configure_dotnet_service")
    return selected


def check_instructions(recipe, service, mode, unit, blocks, profile="server-direct"):
    require(mode in MODES and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._@-]{0,90}\.service", unit), "Invalid unit")
    require(recipe.startswith("php_") == (mode in ("fpm", "apache")), "Wrong PHP unit mode")
    require(set(blocks) == keys(recipe, mode), "Missing or unexpected unit instructions")
    directory = "/etc/hertzbeat/" + unit
    path = directory + "/otel.env"
    drop = "/etc/systemd/system/" + unit + ".d"
    lines = [f"sudo install -d -m 755 {directory} {drop}"]
    if recipe.startswith("java_"):
        lines.append("sudo install -m 644 opentelemetry-javaagent.jar " + directory + "/")
    lines.extend(["sudo touch " + path, "sudo chmod 600 " + path, "sudoedit " + path])
    prepare = "\n".join(lines)
    edit = "sudoedit " + drop + "/90-hertzbeat.conf"
    restart = f"sudo systemctl daemon-reload && sudo systemctl restart {unit} && systemctl is-active {unit}"

    # Never pass a live credential to the parser, even through a temporary environment file.
    exporter = blocks["configure_exporter"]
    grpc = "OTEL_EXPORTER_OTLP_PROTOCOL=grpc" in exporter.splitlines()
    settings = {
        "OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:" + ("19487" if grpc else "19480/api/otlp"),
        "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc" if grpc else "http/protobuf",
        "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer" + (" " if recipe == "elixir_sdk" else "%20")
        + "${HERTZBEAT_TOKEN}",
        "OTEL_SERVICE_NAME": service["name"],
        "OTEL_RESOURCE_ATTRIBUTES": (
            f"service.namespace={service['namespace']},deployment.environment.name={service['environment']},"
            f"service.instance.id={service['serviceInstanceId']}"
        ),
    }
    if profile == "external-none":
        require(recipe == "swift_sdk" and mode == "systemd" and not grpc, "Unexpected anonymous unit")
        settings["OTEL_EXPORTER_OTLP_ENDPOINT"] = "http://127.0.0.1:4318"
        del settings["OTEL_EXPORTER_OTLP_HEADERS"]
    if recipe.startswith("java_"):
        settings["JAVA_TOOL_OPTIONS"] = f"-javaagent:{directory}/opentelemetry-javaagent.jar"
    if recipe.startswith("nodejs_"):
        prepare = (
            "(\nset -eu\n" + NODE_PRELOAD + "\n" + prepare
            + "\nprintf \"NODE_OPTIONS='--require %s'\\n\" \"$preload\" | sudo tee " + directory + "/node.env >/dev/null\n)"
        )
    if recipe.startswith("dotnet_"):
        require(blocks["configure_dotnet_service"] == '. "$HOME/.otel-dotnet-auto/instrument.sh"', "Missing .NET hook")
    if recipe.startswith("php_"):
        template = "\n".join(f"{key}={value}" for key, value in settings.items())
        scope = digest("\0".join((mode, template, service.get("endpoint") or "")))
        prepare, edit, restart = php_commands(unit, scope)
        settings["OTEL_PHP_AUTOLOAD_ENABLED"] = "true"
    require(
        blocks["configure_launcher"] == launcher(recipe, path, profile)
        and blocks["configure_service_file"] == prepare
        and blocks["configure_dropin"] == edit
        and blocks["send_launch"] == restart,
        "Different unit, site guard, environment file permissions, preload or restart instructions",
    )
    require(exporter == "\n".join(f"{k}={v}" for k, v in settings.items()), "Invalid unit environment")
    if mode == "fpm":
        expected = "\n".join(f"env[{k}] = $" + k for k in settings)
        require(blocks["configure_pool"] == expected, "Missing PHP-FPM pool environment")
    if mode == "apache":
        require(blocks["configure_vhost"] == "\n".join("PassEnv " + k for k in settings), "Missing Apache environment")
    return path


def parse(root, unit, path, blocks, profile="server-direct"):
    # The stub exists solely for systemd's ExecStart path check. Use no host unit files or generators.
    stub = root / "usr/bin/true"
    service = root / "etc/systemd/system" / unit
    drop = service.with_name(unit + ".d") / "90-hertzbeat.conf"
    settings = root / path.removeprefix("/")
    for directory in (stub.parent, drop.parent, settings.parent):
        directory.mkdir(parents=True)
    shutil.copyfile(STUB, stub)
    stub.chmod(0o755)
    original = "[Unit]\nDefaultDependencies=no\n[Service]\nExecStart=/usr/bin/true\n"
    anonymous = profile == "external-none"
    if anonymous:
        original += "Environment=OTEL_EXPORTER_OTLP_HEADERS=fixture\nEnvironmentFile=/etc/inherited.env\n"
        (root / "etc/inherited.env").write_text("OTEL_EXPORTER_OTLP_HEADERS=previous\n")
    service.write_text(original)
    drop.write_text(blocks["configure_launcher"])
    settings.write_text(blocks["configure_exporter"])
    settings.chmod(0o600)
    node = settings.with_name("node.env")
    if "/node.env" in blocks["configure_launcher"]:
        node.write_text("NODE_OPTIONS='--require \"/srv/orders/node_modules/register.js\"'\n")
    env = {"HOME": str(root), "PATH": "/usr/bin:/bin", "LC_ALL": "C", "SYSTEMD_LOG_LEVEL": "debug"}
    for key in SHELL:
        subprocess.run(["/bin/bash", "-n"], cwd=root, env=env, input=blocks[key], text=True, capture_output=True,
                       timeout=5, check=True)
    command = [ANALYZE, "--root=" + str(root), "--man=no", "--generators=no", "--recursive-errors=no",
               "verify", "/etc/systemd/system/" + unit]
    result = subprocess.run(command, cwd=root, env=env, text=True, capture_output=True, timeout=10, check=False)
    diagnostic = result.stdout + "\n" + result.stderr
    resets = [key for group in OTLP_OVERRIDES for key in group.split()]
    if anonymous:
        resets.append("OTEL_EXPORTER_OTLP_HEADERS")
    directives = [key for line in diagnostic.splitlines() if line.strip().startswith("UnsetEnvironment:")
                  for key in line.strip().removeprefix("UnsetEnvironment:").split()]
    require(
        result.returncode == 0
        and "Fragment Path: " + str(service) in diagnostic and "DropIn Path: " + str(drop) in diagnostic
        and "EnvironmentFile: " + path in diagnostic
        and directives == resets
        and (not anonymous or ("Environment: OTEL_EXPORTER_OTLP_HEADERS=fixture" in diagnostic
                               and "EnvironmentFile: /etc/inherited.env" in diagnostic))
        and (not node.exists() or "EnvironmentFile: " + path.removesuffix("otel.env") + "node.env" in diagnostic),
        "Parser did not load the copied drop-in",
    )


def verify(data, arch, scratch):
    launch, recipe, blocks = data["launch"], data["recipe"], data["blocks"]
    mode, unit = launch["mode"], launch["target"]
    profile = data.get("intakeProfileId", "server-direct")
    path = check_instructions(recipe, data["service"], mode, unit, blocks, profile)
    result = {
        "arch": arch, "unit": unit, "started": False, "verification": "offline", "intakeProfileId": profile,
        "hashes": {k: digest(value) for k, value in blocks.items()},
    }
    if not all(p.is_file() and os.access(p, os.X_OK) for p in (ANALYZE, STUB)):
        return dict(result, status="unavailable", reason="missing-systemd-analyze-or-true")
    try:
        native(arch)
        elf(ANALYZE, arch)
        elf(STUB, arch)
        version = subprocess.check_output([ANALYZE, "--version"], env={"LC_ALL": "C"}, text=True,
                                          stderr=subprocess.DEVNULL, timeout=5).splitlines()[0]
        require(re.fullmatch(VERSION, version), "Unrecognized systemd version")
        result.update(version=version, executable=sha(ANALYZE))
    except (OSError, ValueError, subprocess.SubprocessError, IndexError):
        return dict(result, status="unavailable", reason="native-systemd-analyze-unavailable")
    try:
        with tempfile.TemporaryDirectory(prefix="unit-", dir=scratch) as directory:
            parse(Path(directory).resolve(), unit, path, blocks, profile)
    except (OSError, ValueError, subprocess.SubprocessError):
        return dict(result, status="failed", reason="offline-drop-in-verification-failed")
    return dict(result, status="verified")


def check_proof(row, receipt, arch, profile="server-direct"):
    hashes = {key: row["hashes"][key] for key in keys(row["recipe"], row["mode"])}
    unit = row["launch"]["target"]
    require(
        receipt["status"] == "verified" and receipt["verification"] == "offline" and receipt["started"] is False
        and receipt["arch"] == arch and receipt["unit"] == unit
        and receipt["intakeProfileId"] == profile
        and hashes["configure_launcher"] == digest(launcher(row["recipe"], f"/etc/hertzbeat/{unit}/otel.env", profile))
        and re.fullmatch(VERSION, receipt["version"]) and re.fullmatch("[a-f0-9]{64}", receipt["executable"])
        and receipt["hashes"] == hashes,
        "Missing or mismatched native systemd verification",
    )


if __name__ == "__main__":
    require(os.getuid() != 0 and os.environ.get("HB_RELEASE_DISPOSABLE") == "1", "Expected a disposable runner")
    output = verify(json.load(sys.stdin), os.environ["HB_RELEASE_ARCH"], Path(os.environ["HB_RELEASE_SCRATCH"]))
    print(json.dumps(output))
