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

"""Run copied VM examples on loopback. Execute only reviewed commands, files and arguments."""

import contextlib
import fcntl
import hashlib
import http.client
import json
import os
import re
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from assets import pin as asset_pin
from versions import ROOT, native, require, sha

NODE_PRELOAD = r"""test -f package.json || { echo 'Run from the Node.js project directory.' >&2; exit 1; }
preload=$(node -e "
  const file = require.resolve('@opentelemetry/auto-instrumentations-node/register');
  if (file.startsWith(process.cwd() + '/node_modules/') === false || /['\\r\\n]/.test(file)) {
    throw new Error('Expected the local Node.js instrumentation package in this project.');
  }
  console.log(JSON.stringify(file));
")"""

SAMPLES = Path(__file__).with_name("samples")
GUIDES = ROOT / "hertzbeat-observability/src/main/resources/instrumentation/examples"
START = {
    "java": "java -javaagent:./opentelemetry-javaagent.jar -jar checkout.jar",
    "node": "node --require @opentelemetry/auto-instrumentations-node/register checkout.js",
    "php": "OTEL_PHP_AUTOLOAD_ENABLED=true php orders.php",
    "python": "opentelemetry-instrument --logs_exporter otlp python app.py",
    "django": "opentelemetry-instrument --logs_exporter otlp python manage.py runserver --noreload",
    "dotnet": '. "$HOME/.otel-dotnet-auto/instrument.sh"\ndotnet Application.dll',
    "go": "go run ./cmd/application",
}
FAMILY = {
    "spring": "java",
    "express": "node",
    "laravel": "php",
    "django": "python",
    "flask": "python",
}


OTLP_OVERRIDES = tuple(
    " ".join(f"OTEL_EXPORTER_OTLP_{signal}_{key}" for key in ("ENDPOINT", "PROTOCOL", "HEADERS"))
    for signal in ("TRACES", "METRICS", "LOGS")
)
CLEAR_OVERRIDES = "".join(f"unset {keys}\n" for keys in OTLP_OVERRIDES)


def exported(block, service, token, grpc, lang=None, *, anonymous=False):
    if anonymous:
        reset = "unset OTEL_EXPORTER_OTLP_HEADERS\n"
        require(lang == "swift" and not grpc and token == "", "Unexpected anonymous exporter")
        require(block.startswith(reset), "Anonymous Swift requires a header reset as its first line")
        block = block[len(reset):]
    require(block.startswith(CLEAR_OVERRIDES), "Expected the exact signal-specific OTLP resets before exports")
    block = block[len(CLEAR_OVERRIDES):]
    actual = {}
    for line in block.splitlines():
        directive, assignment = shlex.split(line)
        key, value = assignment.split("=", 1)
        require(directive == "export" and key not in actual, "Invalid exporter assignment")
        actual[key] = value
    expected = {
        "OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:19487"
        if grpc
        else "http://127.0.0.1:19480/api/otlp",
        "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc" if grpc else "http/protobuf",
        "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer" + (" " if lang == "elixir" else "%20") + token,
        "OTEL_SERVICE_NAME": service["name"],
        "OTEL_RESOURCE_ATTRIBUTES": f"service.namespace={service['namespace']},deployment.environment.name={service['environment']},service.instance.id={service['serviceInstanceId']}",
    }
    if lang == "django":
        expected["DJANGO_SETTINGS_MODULE"] = "checkout.settings"
    if anonymous:
        del expected["OTEL_EXPORTER_OTLP_HEADERS"]
        expected["OTEL_EXPORTER_OTLP_ENDPOINT"] = "http://127.0.0.1:4318"
    else:
        require(token, "Missing exporter token")
    require(actual == expected, "Copied exporter does not match this case")
    for line, (key, value) in zip(block.splitlines(), actual.items(), strict=True):
        quoted = value if key == "OTEL_SERVICE_NAME" else "'" + value + "'"
        require("'" not in value and line == "export " + key + "=" + quoted, "Invalid shell quoting")
    return actual


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def save_example(case, blocks, name, filename, resource=None, pin=None):
    text = blocks["example_" + name]
    expected = pin or sha(GUIDES / (resource or filename))
    require(digest(text) == expected, "Unreviewed example source: " + name)
    target = case / filename
    target.write_text(text)
    require(sha(target) == expected, "Example changed while saving")


@contextlib.contextmanager
def psr_endpoint(case, blocks, env):
    """Only the explicit PSR-18 example supplies a router and a second command."""
    require(blocks.get("example_serve") == "php -S 127.0.0.1:19520 router.php" and "example_router" in blocks,
            "Missing the PHP example peer")
    save_example(case, blocks, "router", "router.php")
    with subprocess.Popen(
        shlex.split(blocks["example_serve"]),
        env=env,
        cwd=case,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ) as child:
        try:
            for _ in range(100):
                require(child.poll() is None, "PHP example server stopped")
                try:
                    with socket.create_connection(("127.0.0.1", 19520), timeout=0.2):
                        break
                except OSError:
                    time.sleep(0.05)
            else:
                raise TimeoutError("PHP example server timed out")
            yield
        finally:
            child.terminate()
            child.wait(timeout=5)


def run(args, cwd, env, *, script=None):
    completed = subprocess.run(
        args,
        env=env,
        cwd=cwd,
        timeout=95,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL if script is None else None,
        input=script,
        text=True,
    )
    with (cwd / "client.log").open("a") as stream:
        stream.write(re.sub(r"(?i)(bearer|authorization|password|token).*", "[private]", completed.stdout))
    require(completed.returncode == 0, "Client execution failed")
    return completed.stdout


def java_build_environment(tools, case, env):
    # This private namespace has no network. Resolve the guide's exact pinned
    # jar URLs from the release dependency cache. Both programs verify SHA-256.
    cache = case / "cache"
    cache.mkdir(exist_ok=True)
    curl = cache / "curl"
    curl.write_text(
        "#!/bin/sh\nset -eu\n"
        'case "$1" in\n'
        '  -fL) test "$2" = -o && test "$3" = opentelemetry-javaagent.jar || exit 1\n'
        '       cp "$CLIENTS/java-agent.jar" "$3" ;;\n'
        '  -fsSL) test "$3" = -o && test "$4" = "lib/${2##*/}" || exit 1\n'
        '         cp "$CLIENTS/../manager/$4" "$4" ;;\n'
        "  *) exit 1 ;;\n"
        "esac\n"
    )
    curl.chmod(0o700)
    javabin = tools / "jdk/bin"
    return dict(env, CLIENTS=str(tools), PATH=f"{cache}:{javabin}:" + env["PATH"])


def java(tools, case, env, blocks, framework, *, existing=None):
    jar = case / "opentelemetry-javaagent.jar"
    agent_digest = sha(tools / "java-agent.jar")
    install = blocks["install_install_and_verify_command"]
    require(
        install
        == "curl -fL -o opentelemetry-javaagent.jar https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/download/v2.34.0/opentelemetry-javaagent.jar\n"
        f"echo '{agent_digest}  opentelemetry-javaagent.jar' | sha256sum -c -",
        "Agent version or digest changed",
    )
    require(
        agent_digest == "da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d",
        "Java Agent mismatch",
    )
    build = java_build_environment(tools, case, env)
    if existing:
        require(not any(k.startswith("example_") for k in blocks), "Unexpected Java example")
    else:
        save_example(case, blocks, "source", "Checkout.java")
        if framework == "spring":
            save_example(case, blocks, "spring", "SpringCheckout.java")
        setup = blocks["example_setup"]
        require(
            digest(setup) == "f1a4338871f1987b6db890957e091727d2410ec0f4c003e8eb511c7014ff09e7",
            "Unreviewed Java build program",
        )
        run(["/bin/bash", "-euc", setup], case, build)
    run(["/bin/bash", "-euc", install], case, build)
    require(sha(jar) == agent_digest, "Java agent not installed")
    return java_version(tools, case, env, existing or "checkout.jar")


def java_version(tools, case, env, entry="checkout.jar"):
    javabin = tools / "jdk/bin"
    agent_digest = sha(case / "opentelemetry-javaagent.jar")
    require(agent_digest == sha(tools / "java-agent.jar"), "Unexpected Java agent")
    return {
        "applicationSHA256": sha(case / entry),
        "agent": "2.34.0",
        "agentSHA256": agent_digest,
        "dependencies": sorted("lib/" + path.name for path in (case / "lib").glob("*.jar")),
        "runtime": run([javabin / "java", "-version"], case, env).splitlines()[0],
    }, javabin


def go_example(tools, case, env, blocks):
    # Only compile reviewed guide code. The service-specific values are passed through the exporter.
    for field, digest in [
        ("start_sdk_initialization", "d381cea2e1251bb1c269898e22d4eafc107d52f19f81f5751d57d0dfc1fb0d21"),
        ("start_application_startup", "ebc78d3776e7f2b648894d8243734572c35e733e681656cd1be119e872177845"),
        ("install_install_command", "8028600b228aa1621cc18d565882610b23c6431d2dbca6483dcff60c3c6f3500"),
    ]:
        require(
            hashlib.sha256(blocks[field].encode()).hexdigest() == digest, "Unexpected Go example: " + field
        )
    setup = blocks["example_setup"]
    require(
        setup == "go mod init example.invalid/checkout && mkdir -p cmd/application", "Unexpected Go setup"
    )
    env.update(
        GOPATH=str(tools / "gopath"),
        GOCACHE=str(tools / "gocache"),
        GOPROXY="off",
        GOTOOLCHAIN="local",
        GOENV="off",
        GOMAXPROCS="2",
        CGO_ENABLED="0",
    )
    run(["/bin/bash", "-euc", setup], case, env)
    app = case / "cmd/application"
    main = app / "main.go"
    save_example(
        app, blocks, "main", "main.go", pin="67d927876629fb2a6497fb20d350e28dcab23ac9fc07b13f8c641ed0ac0bdda4"
    )
    save_example(app, blocks, "source", "order.go")
    deps = shlex.split(blocks["install_install_command"])
    run(deps, case, env)
    require("all modules verified" in run(["go", "mod", "verify"], case, env), "Module integrity failure")
    mod = (case / "go.mod").read_text()
    require(all(dep.replace("@", " ") in mod for dep in deps[2:]), "Go module selection changed")
    runtime = run(["go", "version"], case, env).strip()
    require("go1.27.5 linux/" + os.environ["HB_RELEASE_ARCH"] in runtime, "Wrong compiler")
    return {"runtime": runtime, "modules": deps[2:], "value": main.stat().st_size, "sha256": sha(main)}, None


def php_ini(tools, case, env, command):
    """The lab mounts its own file at the CLI default. Never edit an unrelated installation."""
    require(command == "php --ini" and not {"PHPRC", "PHP_INI_SCAN_DIR"}.intersection(env),
            "Use the default PHP CLI configuration")
    require((tools / "bin/php").is_file(), "Missing staged PHP CLI")
    if env["PATH"].split(":")[0] != str(tools / "bin"):
        env["PATH"] = str(tools / "bin") + ":" + env["PATH"]
    output = run(shlex.split(command), case, env)
    loaded = re.search(r"^Loaded Configuration File:[ \t]+(/[^\r\n]+)$", output, re.MULTILINE)
    scratch = os.environ.get("HB_RELEASE_SCRATCH")
    require(loaded and scratch, "No private PHP CLI configuration")
    private = Path(scratch).parent / "php-cli.ini"
    require(not private.is_symlink() and private.is_file() and private.stat().st_uid == os.getuid()
            and private.stat().st_nlink == 1 and private.stat().st_mode & 0o777 == 0o600
            and Path(loaded[1]).is_file() and Path(loaded[1]).samefile(private), "The lab must bind its own php-cli.ini at the CLI default")
    return private


def configure_php(tools, case, env, blocks, grpc):
    ini = php_ini(tools, case, env, blocks["install_php_ini"])
    require(ini.read_text() == f"extension_dir={tools / 'ext'}\n", "Expected a fresh staged CLI")
    before = run(["php", "-m"], case, env).splitlines()
    require("opentelemetry" not in before and "grpc" not in before, "Extension already enabled")
    with ini.open("a") as file:
        file.write(blocks["install_php_extension"] + "\n")
    for command in blocks["install_php_check"].split(" && "):
        run(shlex.split(command), case, env)
    after = run(["php", "-m"], case, env).splitlines()
    require("opentelemetry" in after and ("grpc" in after) == grpc, "Wrong PHP extensions")
    return sha(ini)


@contextlib.contextmanager
def php_session(tools, case, env, blocks, *, restart, entry):
    """Keep the direct installation for its script restart. Restore only the lab's private file."""
    ini = php_ini(tools, case, env, blocks["install_php_ini"])
    baseline = f"extension_dir={tools / 'ext'}\n"
    expected = baseline + blocks["install_php_extension"] + "\n"
    with ini.open("r+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(lock.read() == (expected if restart else baseline), "Unexpected active PHP installation")
        keep = False
        try:
            yield
            keep = bool(entry)
        finally:
            if not keep and ini.read_text() == expected:
                lock.seek(0)
                lock.write(baseline)
                lock.truncate()


def install_dotnet(tools, case, env, script):
    require(
        digest(script) == "b966cc970769bf2276b7368d4a729ed086375c64eb74c1aaacc37e4ded41f025",
        "Unreviewed .NET install program",
    )
    pin = asset_pin("dotnet-agent", os.environ["HB_RELEASE_ARCH"])
    archive = tools / "downloads/dotnet-agent"
    require(sha(archive) == pin["sha256"], "Unexpected .NET agent package")
    dest = case / ".otel-dotnet-auto"
    require(not dest.exists(), "Agent must not be installed ahead of time")
    cache = case / "cache"
    cache.mkdir()
    curl = cache / "curl"
    curl.write_text(
        "#!/bin/sh\nset -eu\n"
        'test "$#" = 4 && test "$1" = -fsSL && test "$2" = "$URL" && test "$3" = -o || exit 1\n'
        'cp "$ARCHIVE" "$4"\n'
    )
    curl.chmod(0o700)
    staged = dict(env, URL=pin["url"], ARCHIVE=str(archive), PATH=str(cache) + ":" + env["PATH"])
    run(["/bin/bash", "-e", "-s"], case, staged, script=script)
    version = dotnet_agent(dest)
    return {"agent": version, "archive": sha(archive), "install": digest(script)}


def resolved_dependencies(path):
    """Compare installed packages, including transitive pins, across independent project roots."""
    packages = json.loads(path.read_text())["packages"]
    if isinstance(packages, dict):  # npm lockfile v3 records the project itself under the empty key.
        packages.pop("")
    require(packages, "Empty application dependency graph")
    return digest(json.dumps(packages, sort_keys=True))


def node_versions(case, framework, env):
    project = json.loads((case / "package.json").read_text())
    direct = {"@opentelemetry/api": "1.10.0", "@opentelemetry/auto-instrumentations-node": "0.84.1"}
    if framework == "express":
        direct["express"] = "5.3.0"
    require(set(project["dependencies"]) == set(direct), "Unexpected Node dependencies")
    for name, version in direct.items():
        installed = case / "node_modules" / name / "package.json"
        require(
            installed.resolve().is_relative_to(case)
            and json.loads(installed.read_text())["version"] == version,
            "Node dependency not installed from this project",
        )
    return {
        **direct,
        "runtime": run(["node", "--version"], case, env).strip(),
        "packageLock": sha(case / "package-lock.json"),
        "dependenciesSHA256": resolved_dependencies(case / "package-lock.json"),
    }


def dotnet_agent(dest):
    version = (dest / "VERSION").read_text().splitlines()[0]
    require(version == "1.20.0" and (dest / "instrument.sh").is_file(), "Wrong .NET installation")
    return version


def dotnet_runtime(sdk, case, env):
    return run([sdk / "dotnet", "--list-runtimes"], case, env).splitlines()[0].split(" [")[0]


def php_dependencies(vendor):
    packages = json.loads((vendor / "composer/installed.json").read_text())["packages"]
    return {pkg["name"]: pkg["version"].lstrip("v") for pkg in packages}


def php_runtime(phpbin, case, env, grpc):
    version = run(
        [phpbin / "php", "-r", 'echo PHP_VERSION," ",phpversion("opentelemetry");'], case, env
    ).strip()
    hook = run(
        [
            phpbin / "php",
            "-r",
            r'require "vendor/autoload.php";echo get_class(\OpenTelemetry\SDK\SdkAutoloader::getHookManager())," ",phpversion("grpc");',
        ],
        case,
        env,
    ).strip()
    require(
        hook
        == r"OpenTelemetry\API\Instrumentation\AutoInstrumentation\ExtensionHookManager"
        + (" 1.86.1" if grpc else ""),
        "Disabled PHP auto-instrumentation or wrong gRPC extension",
    )
    require(version.endswith(" 1.5.0"), "Wrong PHP extension")
    return version, hook


PYTHON_PACKAGES = (
    "opentelemetry-distro",
    "opentelemetry-exporter-otlp",
    "opentelemetry-instrumentation-logging",
)


def python_versions(venv, framework, case, env):
    return json.loads(
        run(
            [
                venv / "bin/python",
                "-c",
                "from importlib.metadata import version;import sys,json;print(json.dumps({k:version(k) for k in sys.argv[1:]}))",
                *PYTHON_PACKAGES,
                framework,
            ],
            case,
            env,
        )
    )


def prepare(framework, family, case, tools, env, blocks, *, existing=None):
    if family == "go":
        return go_example(tools, case, env, blocks)
    if family == "java":
        return java(tools, case, env, blocks, framework, existing=existing)
    install = blocks["install_install_command"]
    if family == "node":
        expected = "npm init -y" + (
            " && npm install --save-exact express@5.3.0" if framework == "express" else ""
        )
        if not existing:
            require(blocks["example_setup"] == expected, "Wrong Node example dependencies")
        require(
            install
            == "npm install --save @opentelemetry/api@1.10.0 @opentelemetry/auto-instrumentations-node@0.84.1",
            "Unexpected Node install",
        )
        cli = dict(
            env,
            npm_config_cache=str(tools / "node-cache"),
            npm_config_offline="true",
            npm_config_audit="false",
            npm_config_fund="false",
            npm_config_update_notifier="false",
        )
        require(not (case / "node_modules").exists(), "Node dependencies already installed")
        if not existing:
            run(["/bin/bash", "-e", "-s"], case, cli, script=blocks["example_setup"])
            pin = (
                "ed9231d51be3c66f9b976f1f99b698507f1ad74ee35c502f24f737b3f9af5754"
                if framework == "express"
                else None
            )
            save_example(case, blocks, "source", "checkout.js", "app.js", pin)
        run(["/bin/bash", "-e", "-s"], case, cli, script=install)
        return {**node_versions(case, framework, env), "npmInstall": digest(install)}, None
    if family == "php":
        grpc = "OTEL_EXPORTER_OTLP_PROTOCOL='grpc'" in blocks["configure_exporter"]
        root = tools / "grpc" if grpc else tools
        phpbin = tools / "bin"
        vendor = case / "vendor"
        require(not vendor.exists(), "Unexpected preinstalled PHP packages")
        auto = "laravel:1.12.0" if framework == "laravel" else "psr18:1.5.0"
        guard = (
            "php -r 'if (PHP_VERSION_ID >= 80600) { fwrite(STDERR, \"grpc 1.86.1 "
            "requires PHP < 8.6. Select OTLP HTTP/protobuf.\\n\"); exit(1); }'"
        )
        pecl = "pecl install opentelemetry-1.5.0"
        if grpc:
            pecl = guard + " &&\n" + pecl + " &&\npecl install grpc-1.86.1"
        require(
            blocks["install_pecl"] == pecl
            and blocks["install_php_ini"] == "php --ini"
            and blocks["install_php_check"]
            == "php --ri opentelemetry" + (" && php --ri grpc" if grpc else "")
            and install
            == "composer config --no-plugins allow-plugins.tbachert/spi true\n"
            + "composer require open-telemetry/sdk:1.19.0 open-telemetry/exporter-otlp:1.7.0 open-telemetry/opentelemetry-auto-"
            + auto
            + (" open-telemetry/transport-grpc:1.4.0 grpc/grpc:1.86.1" if grpc else ""),
            "Unexpected PHP install",
        )
        require(
            blocks["install_php_extension"]
            == "[opentelemetry]\nextension=opentelemetry.so" + ("\nextension=grpc.so" if grpc else ""),
            "PHP extension missing",
        )
        active_ini = configure_php(tools, case, env, blocks, grpc)
        commands = blocks["example_setup"].splitlines() if not existing else []
        dependency = "laravel/framework:13.48.0" if framework == "laravel" else "guzzlehttp/guzzle:8.8.1"
        require(
            existing or commands[:2]
            == [
                "composer init --no-interaction --name=sample/checkout --require=" + dependency,
                "composer config --no-plugins allow-plugins.php-http/discovery false",
            ],
            "Wrong Composer project",
        )
        composer = case / "bin"
        composer.mkdir(exist_ok=True)
        wrapper = composer / "composer"
        wrapper.write_text('#!/bin/sh\nexec php "' + str(tools / "downloads/composer") + '" "$@"\n')
        wrapper.chmod(0o700)
        cache = case / ".composer/cache"
        shutil.copytree(root / framework / ".composer/cache", cache)
        cli = dict(
            env,
            PATH=str(composer) + ":" + env["PATH"],
            COMPOSER_HOME=str(case / ".composer"),
            COMPOSER_DISABLE_NETWORK="1",
            COMPOSER_NO_INTERACTION="1",
        )
        layout = (
            ["mkdir -p bootstrap/cache storage/framework/views storage/logs config"]
            if framework == "laravel"
            else []
        )
        if not existing:
            require(commands[2:] == layout, "Unexpected framework directory layout")
            run(["/bin/bash", "-e", "-s"], case, cli, script=blocks["example_setup"])
        project = json.loads((case / "composer.json").read_text())
        require(
            project["require"].get(dependency.split(":")[0]) == dependency.split(":")[1],
            "The guided Composer project selected another application version",
        )
        run(["/bin/bash", "-e", "-s"], case, cli, script=install)
        require(vendor.is_dir() and not vendor.is_symlink(), "Missing local Composer installation")
        deps = php_dependencies(vendor)
        require(
            deps["guzzlehttp/guzzle"] == "8.8.1"
            and (framework != "laravel" or deps["laravel/framework"] == "13.48.0"),
            "Unexpected sample application version",
        )
        for package in install.splitlines()[-1].split()[2:]:
            name, version = package.split(":")
            require(deps[name] == version, "Unexpected PHP package")
        if not existing:
            save_example(case, blocks, "source", "orders.php", "application.php")
        version, hook = php_runtime(phpbin, case, env, grpc)
        return {
            "runtime": version,
            "hookManager": hook,
            "ini": digest(blocks["install_php_extension"]),
            "phpIniSHA256": active_ini,
            "phpRuntime": "private-default-ini-staged-extensions",
            "install": digest(install),
            "composerLock": sha(case / "composer.lock"),
            "dependenciesSHA256": resolved_dependencies(case / "composer.lock"),
            "packages": {
                n: v
                for n, v in deps.items()
                if n.startswith(("open-telemetry/", "laravel/", "guzzlehttp/", "tbachert/", "grpc/"))
            },
        }, None
    if family == "python":
        venv = tools / "py-sdk"
        env.update(VIRTUAL_ENV=str(venv), PYTHONNOUSERSITE="1")
        if framework == "django":
            run([venv / "bin/python", "-m", "django", "startproject", "checkout", "."], case, env)
            shutil.copyfile(SAMPLES / "django_urls.py", case / "checkout/urls.py")
        else:
            shutil.copyfile(SAMPLES / "app.py", case / "app.py")
        values = python_versions(venv, framework, case, env)
        wanted = " ".join(n + "==" + values[n] for n in PYTHON_PACKAGES)
        require(install == f"python -m pip install {wanted}\nopentelemetry-bootstrap -a install",
                "Python install differs from the pinned guide")
        # Dependencies come from the offline, hash-verified environment staged by clients.sh.
        cli = dict(env, PATH=str(venv / "bin") + ":" + env["PATH"], PIP_NO_INDEX="1")
        result = run(["/bin/bash", "-e", "-s"], case, cli, script=install)
        require("ERROR:" not in result and "returned non-zero exit status" not in result,
                "Python bootstrap could not install the framework instrumentor")
        run([venv / "bin/python", "-m", "pip", "check"], case, env)
        runtime = run([venv / "bin/python", "--version"], case, env).strip()
        return dict(values, runtime=runtime, install=digest(install)), venv / "bin"
    if family == "dotnet":
        sdk = tools / "dotnet-sdk"
        env.update(DOTNET_ROOT=str(sdk), DOTNET_CLI_TELEMETRY_OPTOUT="1", DOTNET_NOLOGO="1")
        if not existing:
            save_example(case, blocks, "project", "Application.csproj")
            save_example(case, blocks, "source", "Program.cs")
            require(blocks["example_setup"] == PUBLISH + " && cd out", "Wrong .NET build command")
            dotnet_publish(tools, case, env, blocks["example_setup"])
        return {
            **install_dotnet(tools, case, env, install),
            "runtime": dotnet_runtime(sdk, case, env),
        }, sdk
    raise ValueError("Unknown application")


def wait_for_check():
    """Block at the same point where a user clicks the wizard's signal check."""
    ready = time.time_ns() // 1_000_000
    print("guide-prepared", file=sys.stderr, flush=True)
    require(sys.stdin.readline() == "send\n", "Missing browser signal check")
    return {"preparedAt": ready, "launchedAt": time.time_ns() // 1_000_000}


def django_request(proc, marker):
    path = "/orders/" + marker
    for _ in range(300):
        require(proc.poll() is None, "Django exited before serving the first order")
        connection = http.client.HTTPConnection("127.0.0.1", 8000, timeout=8)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            value = response.read().decode()
            require(response.status == 200 and value == marker, "Wrong Django order response")
            return f"order {value} HTTP {response.status}"
        except ConnectionRefusedError:
            time.sleep(0.1)
        finally:
            connection.close()
    raise TimeoutError("Django did not start at the displayed development address")


def django_server(program, case, env):
    require(not {"PYTHONPATH", "DJANGO_SETTINGS_MODULE"}.intersection(env), "Hidden Django settings")
    with tempfile.TemporaryFile(mode="w+t") as output:
        process = subprocess.Popen(
            ["/bin/bash", "-e", "-s"], cwd=case, env=env, stdin=subprocess.PIPE, stdout=output,
            stderr=subprocess.STDOUT, text=True, start_new_session=True,
        )
        try:
            process.stdin.write(program + "\n")
            process.stdin.close()
            return django_request(process, case.name)
        finally:
            # Stop the foreground development server as a user would and let providers flush on exit.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGINT)
            try:
                process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=5)
                raise
            finally:
                output.seek(0)
                with (case / "client.log").open("a") as log:
                    for line in output:
                        log.write(re.sub(r"(?i)(bearer|authorization|password|token).*", "[private]", line))


def launch(blocks, command, case, env, token):
    """Run both reviewed clipboard blocks in the same shell without credentials in argv."""
    require(not any(k.startswith("OTEL_") for k in env) and not {"PHPRC", "PHP_INI_SCAN_DIR"}.intersection(env),
            "Out-of-band exporter setting")
    exporter = blocks["configure_exporter"]
    normalized = exporter.replace(token, "${HERTZBEAT_TOKEN}") if token else exporter
    program = exporter + "\n" + blocks[command]
    timing = wait_for_check()
    if blocks[command] == START["django"]:
        output = django_server(program, case, env)
    else:
        output = run(["/bin/bash", "-e", "-s"], case, env, script=program)
    return output, {
        **timing,
        "commands": {"configure_exporter": digest(normalized), command: digest(blocks[command])},
    }


def startup_script(case, blocks, framework):
    command = """JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} '-javaagent:$PWD/opentelemetry-javaagent.jar'" ./start.sh"""
    require(framework == "spring" and blocks["start_script_command"] == command, "Unexpected wrapper")
    require((case / "start.sh").resolve() == case / "bin/run-orders.sh"
            and (case / "start.sh").read_text() == existing_script("java", "spring", None),
            "Missing original Spring Boot launcher")


def existing_program(case, framework, family):
    paths = {
        "node": ["checkout.js"], "php": ["orders.php"], "dotnet": ["out/Application.dll"],
        "python": ["manage.py", "checkout/urls.py", "checkout/settings.py"] if framework == "django" else ["app.py"],
    }[family]
    if family != "python":
        return sha(case / paths[0])
    return digest("\n".join(sha(case / name) for name in paths))


def existing_environment(case, framework, family, tools, env, entry=None):
    """Locate the installed application and its original runtime, without preloading instrumentation."""
    versions = json.loads((case / "installed.json").read_text())
    program = sha(case / entry) if entry else existing_program(case, framework, family)
    require(versions["applicationSHA256"] == program, "Different application")
    if family == "java":
        current, binary = java_version(tools, case, env, entry)
        require(current == versions, "Different Java installation on restart")
        return current, binary
    extra = None
    if family == "php":
        require(sha(php_ini(tools, case, env, "php --ini")) == versions["phpIniSHA256"],
                "Different PHP CLI configuration on restart")
        packages = php_dependencies(case / "vendor")
        require(all(packages.get(name) == pin for name, pin in versions["packages"].items()),
                "Different Composer installation on restart")
        runtime, hook = php_runtime(tools / "bin", case, env, False)
        current = {"composerLock": sha(case / "composer.lock"), "runtime": runtime, "hookManager": hook}
    elif family == "dotnet":
        extra = tools / "dotnet-sdk"
        env.update(DOTNET_ROOT=str(extra), DOTNET_CLI_TELEMETRY_OPTOUT="1", DOTNET_NOLOGO="1")
        current = {"agent": dotnet_agent(case / ".otel-dotnet-auto"), "runtime": dotnet_runtime(extra, case, env)}
    elif family == "node":
        current = node_versions(case, framework, env)
    elif family == "python":
        venv = tools / "py-sdk"
        current = python_versions(venv, framework, case, env)
        current["runtime"] = run([venv / "bin/python", "--version"], case, env).strip()
    else:
        raise ValueError("Unexpected restart family")
    require(all(versions.get(name) == value for name, value in current.items()),
            "Different runtime or dependencies on restart")
    return versions, extra


def existing_script(family, framework, tools):
    """Create the application's own launcher. No agent, exporter or credentials are included."""
    if framework == "spring":
        return "#!/bin/sh\nset -eu\ncd run\nexec java -jar ../checkout.jar\n"
    command = {
        "java": "java -jar warehouse.jar",
        "php": "php warehouse.php",
        "node": 'node "$entry"',
        "dotnet": "dotnet Application.dll",
        "python": "python manage.py runserver --noreload" if framework == "django" else "python app.py",
    }[family]
    preamble = {
        "node": 'entry="$PWD/warehouse.cjs"\ncd /\n',
        "dotnet": "cd out\n",
        "python": ". " + shlex.quote(str(tools / "py-sdk/bin/activate")) + "\n",
    }.get(family, "")
    return "#!/bin/bash\nset -e\n" + preamble + "exec " + command + "\n"


def edit_script(case, family, original, snippet, prefix, relative):
    suffix = {
        "java": "export JAVA_TOOL_OPTIONS=\"${JAVA_TOOL_OPTIONS:-} '-javaagent:$otel_dir/opentelemetry-javaagent.jar'\"",
        "node": 'IFS= read -r hb_preload < "$otel_dir/node.preload" || exit 1\n'
                'test -n "$hb_preload" || exit 1\n'
                'export NODE_OPTIONS="${NODE_OPTIONS:-} --require $hb_preload"',
        "php": "export OTEL_PHP_AUTOLOAD_ENABLED=true",
        "dotnet": '. "$HOME/.otel-dotnet-auto/instrument.sh"',
    }.get(family)
    load = f'otel_dir="$HOME/.config/hertzbeat/{relative}"\n. "$otel_dir/otel.env"'
    require(snippet == (load + "\n" + suffix if suffix else load), "Unexpected persistent script")
    expected = "opentelemetry-instrument --logs_exporter otlp" if family == "python" else None
    require(prefix == expected, "Missing or unexpected Python launch prefix in the guide")
    wrapper = case / "bin/run-orders.sh"
    body = wrapper.read_text()
    require(body == original and body.count("\nexec ") == 1, "Different or ambiguous launcher")
    wrapper.write_text(body.replace("\nexec ", "\n" + snippet + "\nexec " + (prefix + " " if prefix else "")))


def replay_script(case, blocks, env, token, original, *, family="sdk", framework="", prefix=None):
    """Load the clipboard configuration in a fresh shell, with no parent exporter or agent."""
    require(env.get("HOME") == str(case) and not any(k.startswith("OTEL_") for k in env)
            and not {"DJANGO_SETTINGS_MODULE", "PYTHONPATH", "NODE_OPTIONS", "CORECLR_ENABLE_PROFILING",
                     "PHPRC", "PHP_INI_SCAN_DIR"}.intersection(env)
            and env.get("JAVA_TOOL_OPTIONS") == ("-Dspring.profiles.active=wrapper" if framework == "spring" else None),
            "Not a clean launch")
    snippet = blocks["configure_launcher"]
    command = blocks["send_launch"]
    require(command == "./bin/run-orders.sh", "Wrong launch target")
    exporter = blocks["configure_exporter"]
    template = exporter.replace(token, "${HERTZBEAT_TOKEN}") if token else exporter
    relative = case.name + "/" + digest(template)[:16]
    edit_script(case, family, original, snippet, prefix, relative)
    directory = case / ".config/hertzbeat" / relative
    prepare_file = blocks["configure_private_file"]
    install = 'install -m 600 opentelemetry-javaagent.jar "$dir/"\n  ' if family == "java" else ""
    if family == "node":
        install = (NODE_PRELOAD.replace("\n", "\n  ") + '\n  printf \'%s\\n\' "$preload" > "$dir/node.preload"'
                   + '\n  chmod 600 "$dir/node.preload"\n  ')
    require(prepare_file == f"""(
  set -eu
  umask 077
  dir="$HOME/.config/hertzbeat/{relative}"
  mkdir -p "$dir"
  chmod 700 "$dir"
  {install}touch "$dir/otel.env"
  chmod 600 "$dir/otel.env"
  "${{EDITOR:-vi}}" "$dir/otel.env"
)""", "Unreviewed environment setup")
    # Noninteractive editor for an exact paste. The generated shell alone chooses the file and permissions.
    paste = case / "paste"
    paste.write_text('#!/bin/sh\nset -eu\ncat > "$1"\n')
    paste.chmod(0o700)
    saved = directory / "otel.env"
    require(not saved.exists(), "Stale configuration")
    try:
        run(["/bin/bash", "-c", prepare_file], case, {**env, "EDITOR": str(paste)}, script=exporter)
        agent = "opentelemetry-javaagent.jar"
        if family == "java":
            require(sha(directory / agent) == sha(case / agent), "Installed agent differs")
        if family == "node":
            preload = directory / "node.preload"
            resolved = run(["node", "-p", "require.resolve('@opentelemetry/auto-instrumentations-node/register')"],
                           case, env).strip()
            require(Path(resolved).resolve(strict=True).is_relative_to(case / "node_modules")
                    and preload.read_text() == json.dumps(resolved, ensure_ascii=False) + "\n"
                    and preload.stat().st_mode & 0o777 == 0o600, "Incorrect local Node preload")
        require(directory.stat().st_mode & 0o777 == 0o700, "Unsafe settings directory")
        require(saved.read_text() == exporter and saved.stat().st_mode & 0o777 == 0o600, "Incorrect saved settings")
        timing = wait_for_check()
        output = django_server(command, case, env) if framework == "django" else run([command], case, env)
    finally:
        saved.unlink(missing_ok=True)
    return output, {
        **timing,
        "cleanRestart": True,
        "script": True,
        "pythonPrefix": prefix,
        "commands": {
            "configure_exporter": digest(template),
            "configure_private_file": digest(prepare_file),
            "configure_launcher": digest(snippet),
            "send_launch": digest(command),
        },
    }


# The business project lives outside the directory where the UI example runs.
# Its entry, source, dependencies and original launcher are present before its guide is used.
EXISTING_ENTRY = {"java": "warehouse.jar", "node": "warehouse.cjs", "php": "warehouse.php", "dotnet": "out/Application.dll"}
PUBLISH = "dotnet publish Application.csproj -c Release --disable-build-servers -p:AssemblyName=Application -o out"
PHP_WORKER = r"""<?php
$listener = stream_socket_server('tcp://127.0.0.1:0');
echo stream_socket_get_name($listener, false) . PHP_EOL;
fflush(STDOUT);
$client = stream_socket_accept($listener, 10);
if (!$client) {
    exit(1);
}
stream_set_timeout($client, 10);
$headers = stream_get_line($client, 16384, "\r\n\r\n");
if (!preg_match('~^GET /warehouse/orders/(hb-[a-z0-9-]+) HTTP/~', $headers, $order) ||
    !preg_match('/^traceparent:\s*[\da-f]{2}-([\da-f]{32})-/mi', $headers, $parent)) {
    exit(2);
}
$body = $order[1] . ' trace-id ' . $parent[1];
fwrite($client, "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: " . strlen($body) . "\r\n\r\n" . $body);
fclose($client);
"""
PHP_ORDER = r"""<?php
require __DIR__ . '/vendor/autoload.php';
$id = getenv('OTEL_SERVICE_NAME');
$path = '/warehouse/orders/' . $id;
$worker = proc_open([PHP_BINARY, __DIR__ . '/warehouse-worker.php'],
    [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => STDERR], $pipes, __DIR__, []);
if (!is_resource($worker)) {
    throw new RuntimeException('Cannot run the warehouse worker');
}
try {
    stream_set_timeout($pipes[1], 10);
    $address = trim((string) fgets($pipes[1]));
    if (!preg_match('/^127\.0\.0\.1:\d+$/', $address)) {
        throw new RuntimeException('Invalid warehouse address');
    }
    $client = new GuzzleHttp\Client(['connect_timeout' => 5, 'timeout' => 10]);
    $response = $client->sendRequest(new GuzzleHttp\Psr7\Request('GET', 'http://' . $address . $path));
    $body = (string) $response->getBody();
} finally {
    fclose($pipes[1]);
    $status = proc_close($worker);
}
if ($status !== 0 || $response->getStatusCode() !== 200 || !str_starts_with($body, $id . ' trace-id ')) {
    throw new RuntimeException('Invalid warehouse response');
}
echo 'warehouse order ' . $body . PHP_EOL;
"""


def business_sources(framework, entry):
    """Generate an independent order route from repository fixtures, never from clipboard blocks."""
    family = FAMILY.get(framework, framework)
    require(entry == EXISTING_ENTRY[family] or (framework == "spring" and entry == "checkout.jar"),
            "Wrong business entry")

    def source(name):
        return (GUIDES / name).read_text()

    def orders(text):
        marker = "'order " if family == "node" else '"order '
        require(text.count("/orders/") == 1 and text.count(marker) == 1, "Unexpected order fixture")
        return text.replace("/orders/", "/warehouse/orders/").replace(marker, marker[0] + "warehouse order ")

    if family == "java":
        files = {"Checkout.java": orders(source("Checkout.java"))}
        if framework == "spring":
            files["SpringCheckout.java"] = source("SpringCheckout.java")
        build = source("build-java.sh")
        require(digest(build.replace("@entry@", "checkout.jar")) ==
                "f1a4338871f1987b6db890957e091727d2410ec0f4c003e8eb511c7014ff09e7", "Unreviewed business build")
        return files, build.replace("@entry@", entry)
    if family == "dotnet":
        return {"Application.csproj": source("Application.csproj"), "Program.cs": orders(source("Program.cs"))}, PUBLISH
    if family == "node":
        code = orders(source("app.js"))
        deps = {}
        if framework == "express":
            code = code.replace("useExpress = false", "useExpress = true")
            deps["express"] = "5.3.0"
        project = {"name": "warehouse", "version": "1.0.0", "private": True, "dependencies": deps}
        return {entry: code, "package.json": json.dumps(project)}, ""
    require(family == "php", "Unknown business fixture")
    code = PHP_ORDER
    deps = {"guzzlehttp/guzzle": "8.8.1"}
    if framework == "laravel":
        deps = {"laravel/framework": "13.48.0"}
        template = source("application.php")
        kernel, sep, other = template.partition("} else {")
        require(sep and "19520" in other, "Unexpected PHP template")
        code = kernel + "} else {\n    throw new RuntimeException('Laravel is required');\n}\n" + other.split("\n}\n", 1)[1]
        code = code.replace("/orders/", "/warehouse/orders/").replace("echo 'order ", "echo 'warehouse order ")
    project = {"name": "warehouse/orders", "require": deps, "config": {"allow-plugins": {"php-http/discovery": False}}}
    files = {entry: code, "composer.json": json.dumps(project)}
    if framework == "php":
        files["warehouse-worker.php"] = PHP_WORKER
    return files, ""


def business_identity(framework, entry, program):
    files, build = business_sources(framework, entry)
    kind = {"php": "php-proc-loopback", "laravel": "laravel-kernel"}.get(framework, "loopback")
    return {
        "origin": "release-business-fixture",
        "framework": framework,
        "entrypoint": entry,
        "sourceSHA256": {name: digest(text) for name, text in files.items()},
        "buildSHA256": digest(build) if build else None,
        "applicationSHA256": program,
        "request": kind,
        "springProfile": "wrapper" if framework == "spring" and entry == "checkout.jar" else None,
    }


def dotnet_publish(tools, case, env, command):
    sdk = tools / "dotnet-sdk"
    (case / "NuGet.Config").write_text(
        "<configuration><packageSources><clear /></packageSources></configuration>"
    )
    run(["/bin/bash", "-euc", command], case, dict(env, PATH=str(sdk) + ":" + env["PATH"],
        DOTNET_ROOT=str(sdk), DOTNET_CLI_TELEMETRY_OPTOUT="1", DOTNET_NOLOGO="1"))


def build_business(framework, entry, case, tools, env):
    files, build = business_sources(framework, entry)
    for name, text in files.items():
        with (case / name).open("x") as output:
            output.write(text)
    family = FAMILY.get(framework, framework)
    if family == "java":
        run(["/bin/bash", "-euc", build], case, java_build_environment(tools, case, env))
    elif family == "dotnet":
        dotnet_publish(tools, case, env, build)
    elif framework == "laravel":
        for path in ("bootstrap/cache", "storage/framework/views", "storage/logs", "config"):
            (case / path).mkdir(parents=True)
    if framework != "spring" or entry == "checkout.jar":
        wrapper = case / "bin/run-orders.sh"
        wrapper.parent.mkdir(exist_ok=True)
        wrapper.write_text(existing_script(family, framework, tools))
        wrapper.chmod(0o700)
        if framework == "spring":
            (case / "start.sh").symlink_to("bin/run-orders.sh")
            (case / "run").mkdir()
    identity = business_identity(framework, entry, sha(case / entry))
    (case / "business.json").write_text(json.dumps(identity))
    return identity


def installed_business(case, framework, entry):
    program = case / entry
    require(program.is_file() and not program.is_symlink() and program.stat().st_nlink == 1
            and program.resolve().is_relative_to(case.resolve()), "Unexpected installed application")
    identity = business_identity(framework, entry, sha(program))
    require(json.loads((case / "business.json").read_text()) == identity, "Unexpected installed application")
    for name, expected in identity["sourceSHA256"].items():
        # The guided package install updates the manifest, never the application or its worker.
        if name in {"package.json", "composer.json"} and (case / "installed.json").is_file():
            continue
        source = case / name
        require(source.is_file() and not source.is_symlink() and source.stat().st_nlink == 1
                and sha(source) == expected, "Wrong business source")
    return identity


def order_trace(result, tag, family, business):
    if family in EXISTING_ENTRY:
        orders = re.findall(r"^(warehouse )?order " + re.escape(tag) + r" trace-id ([0-9a-f]{32})$", result, re.M)
        require(len(orders) == 1 and bool(orders[0][0]) == business and int(orders[0][1], 16),
                "Missing unique business trace propagation")
        return orders[0][1]
    match = re.search(r"order " + re.escape(tag) + r" trace-id ([0-9a-f]{32})", result)
    require((match and int(match[1], 16)) or (family == "python" and "order " + tag + " HTTP 200" in result),
            "Missing trace propagation")
    return match[1] if match else None


def check_existing(case, framework, entry, blocks):
    family = FAMILY.get(framework, framework)
    require(entry == EXISTING_ENTRY[family], "Unexpected installed application")
    require(not any(key.startswith("example_") for key in blocks), "Unexpected example in an existing application")
    require(blocks["start_start_command"] == START[family].rsplit(" ", 1)[0] + " " + entry,
            "Unexpected application entry")
    return installed_business(case, framework, entry)


def application_mode(framework, blocks, grpc, script, restart, entry):
    family = FAMILY.get(framework, framework)
    if script:
        require(framework == "spring" and not grpc and not entry, "Invalid Spring Boot script choice")
    if entry:
        require(not (script or restart or grpc) and family in EXISTING_ENTRY, "Invalid direct application mode")
    if restart:
        require(not grpc and family != "go" and (framework != "spring" or script), "Previous HTTP launch required")
        require("start_start_command" not in blocks, "Conflicting launcher")
    elif not entry:
        expected = START["django"] if framework == "django" else START[family]
        require(blocks["start_start_command"] == expected, "Unexpected invocation")
    if family not in EXISTING_ENTRY:
        return None
    own = script or restart or entry
    if own:
        require(not any(k.startswith("example_") for k in blocks), "Existing applications must not use example blocks")
        return "checkout.jar" if script else EXISTING_ENTRY[family]
    expected = {"example_source", "example_setup"}
    if framework == "spring":
        expected.add("example_spring")
    elif framework == "php":
        expected.update(["example_router", "example_serve"])
    elif framework == "dotnet":
        expected.add("example_project")
    require({k for k in blocks if k.startswith("example_")} == expected
            and not any(k.startswith("start_script_") for k in blocks), "Missing example or unexpected startup script")
    return None


def main(data):
    tag, framework, blocks = data["service"]["name"], data["framework"], data["blocks"]
    family = FAMILY.get(framework, framework)
    require(
        os.getuid() != 0
        and socket.if_nameindex() == [(1, "lo")]
        and os.getenv("HB_RELEASE_DISPOSABLE") == "1",
        "Need isolated services",
    )
    require(re.fullmatch("hb-[a-z0-9-]+", tag) and family in START, "Wrong case")
    arch = os.environ["HB_RELEASE_ARCH"]
    native(arch)
    tools = Path(os.environ["HB_RELEASE_CLIENTS"])
    case = Path(os.environ["HB_RELEASE_SCRATCH"]) / tag
    script = data.get("startScript") is True
    restart = data.get("restart") is True
    entry = data.get("entrypoint")
    grpc = data["grpc"]
    existing = application_mode(framework, blocks, grpc, script, restart, entry)
    exporter = exported(blocks["configure_exporter"], data["service"], data["token"], grpc, framework)
    env = {
        "HOME": str(case),
        "PATH": os.environ["PATH"],
        "LANG": "C.UTF-8",
        "TZ": "UTC",
        "NO_PROXY": "*",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    fixture = None
    if restart or entry:
        require(case.is_dir(), "Previous HTTP launch required")
        if entry:
            fixture = check_existing(case, framework, entry, blocks)
        elif existing:
            fixture = installed_business(case, framework, existing)
    elif family in EXISTING_ENTRY:
        if not grpc:
            case.mkdir(mode=0o700)
            fixture = build_business(framework, existing or EXISTING_ENTRY[family], case, tools, env)
        if not existing:
            case = case.parent / "examples" / tag
            case.mkdir(mode=0o700, parents=True)
            env["HOME"] = str(case)
    else:
        case.mkdir(mode=0o700)

    php = (php_session(tools, case, env, blocks, restart=restart, entry=entry)
           if family == "php" else contextlib.nullcontext())
    with php:
        if restart:
            versions, extra = existing_environment(case, framework, family, tools, env, existing)
        else:
            versions, extra = prepare(framework, family, case, tools, env, blocks, existing=existing)
            if family not in {"java", "go"}:
                versions["applicationSHA256"] = (sha(case / existing) if existing
                                                 else existing_program(case, framework, family))
            if existing or family == "python":
                (case / "installed.json").write_text(json.dumps(versions))
            if family == "python" and not grpc:
                wrapper = case / "bin/run-orders.sh"
                wrapper.parent.mkdir(exist_ok=True)
                wrapper.write_text(existing_script(family, framework, tools))
                wrapper.chmod(0o700)
        if fixture:
            require((versions["applicationSHA256"] == fixture["applicationSHA256"]) == bool(existing),
                    "Wrong application selected or sample reused")
        if extra:
            env["PATH"] = str(extra) + ":" + env["PATH"]
        if family == "dotnet" and not existing:
            case = case / "out"  # Only the example publish block ends with cd out.
        if script:
            if not restart:
                startup_script(case, blocks, framework)
            env["JAVA_TOOL_OPTIONS"] = "-Dspring.profiles.active=" + fixture["springProfile"]
        command = "start_script_command" if script else "start_start_command"
        peer = framework == "php" and not existing
        with psr_endpoint(case, blocks, env) if peer else contextlib.nullcontext():
            if restart:
                result, timing = replay_script(case, blocks, env, data["token"], existing_script(family, framework, tools),
                                               family=family, framework=framework, prefix=data.get("pythonPrefix"))
            else:
                result, timing = launch(blocks, command, case, env, data["token"])
        # A failed order must not leave a PHP installation reserved for a restart.
        trace = order_trace(result, tag, family, bool(existing))
    if fixture:
        timing["existingApplication"] = fixture
    if family in EXISTING_ENTRY:
        timing["applicationOrigin"] = "release-business-fixture" if existing else "wizard-example"
        timing["orderMarker"] = "warehouse order" if existing else "order"
    if entry:
        timing["entrypoint"] = entry
    if script:
        require('active: "wrapper"' in result, "Lost pre-existing JVM options")
        require(result.count("opentelemetry-javaagent - version: 2.34.0") == 1, "Expected one Java agent")
        timing["script"] = True
    if family == "go":
        require(f"bytes {versions['value']} sha256 {versions['sha256']}" in result, "Go response mismatch")
    return {
        "tag": tag,
        **timing,
        "arch": arch,
        "framework": framework,
        "versions": versions,
        "examples": {key: digest(text) for key, text in blocks.items() if key.startswith("example_")},
        "traceId": trace,
        "protocol": exporter["OTEL_EXPORTER_OTLP_PROTOCOL"],
    }


if __name__ == "__main__":
    print(json.dumps(main(json.loads(sys.stdin.readline()))))
