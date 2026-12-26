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

"""Verify the actions and files behind each browser journey in the release matrix."""

import hashlib
import re

from plan import CONTRIB, HYBRID, SIGNALS, VIA_COLLECTOR
from versions import GO, require

CAUSES = ["producer", "network", "credentials", "scope", "storage"]
RESTART_CASES = frozenset({
    "java-http", "spring-script-http", "node-http", "express-http", "dotnet-http",
    "django-http", "flask-http", "php-http", "laravel-http",
})
APPS = {
    "java": "checkout.jar",
    "spring": "checkout.jar",
    "php": "orders.php",
    "laravel": "orders.php",
    "node": "checkout.js",
    "express": "checkout.js",
    "dotnet": "Application.dll",
    "go": None,
}
FILES = {
    "java": {"example_source": "Checkout.java"},
    "spring": {"example_source": "Checkout.java", "example_spring": "SpringCheckout.java"},
    "dotnet": {"example_source": "Program.cs", "example_project": "Application.csproj"},
    "go": {"example_source": "cmd/application/order.go", "example_main": "cmd/application/main.go"},
    "php": {
        "example_source": "orders.php",
        "example_router": "router.php",
        "install_php_extension": "php.ini",
    },
    "laravel": {"example_source": "orders.php", "install_php_extension": "php.ini"},
    "collector": {"configure_source": "collector.yaml"},
    "vector": {"configure_source": "vector.yaml"},
    "logstash": {"configure_source": "otel-logstash.yaml", "configure_logstash": "logstash.conf"},
    "syslog": {"configure_source": "otel-logs.yaml"},
    "fluentBit": {"configure_source": "otel-logs.yaml", "configure_sender": "fluent-bit.yaml"},
    "fluentd": {"configure_source": "otel-logs.yaml", "configure_sender": "fluentd.conf"},
}
REQUIRED = {
    "hybrid": "install_telemetrygen probe_http probe_grpc",
    "collector": "install_telemetrygen probe_http probe_grpc",
    "quick": "install_telemetrygen send_metrics send_logs send_traces cleanup_telemetrygen",
    "file": "create_sample append_sample",
    "nginx": "send_nginx",
    "vector": "install_vector create_sample start_vector append_sample",
    "logstash": "start_logstash sample_line",
    "syslog": "send_syslog sample_line",
    "fluentBit": "create_sample start_sender append_sample",
    "fluentd": "create_sample start_sender append_sample",
    "php": "install_pecl install_php_ini install_php_check",
    "laravel": "install_pecl install_php_ini install_php_check",
    "go": "start_sdk_initialization start_application_startup",
}


def inputs(route, guide, case):
    tag = guide["service"]["name"]
    key = route.guide_key
    expected = {"transport": "grpc" if case.endswith("-grpc") else "http_protobuf"}
    if APPS.get(key):
        expected["entrypoint"] = APPS[key]
        if case != "spring-script-http":
            expected["launch"] = {"mode": "sample"}
    if key == "django":
        expected.update(entrypoint="manage.py", djangoSettingsModule="checkout.settings")
    if key == "flask":
        expected["entrypoint"] = "app.py"
    if route.path == HYBRID:
        hybrid = {
            "identity": "edge-" + tag,
            "managerHost": "127.0.0.1",
            "managerPort": 19481,
            "collectorIp": "127.0.0.1",
        }
        if key in ("host", "scrape"):
            hybrid["intervalSeconds"] = 10
        if key == "scrape":
            port = 19512 if case == "prometheus-sample" else 19502
            hybrid.update(metricsUrl=f"http://127.0.0.1:{port}/metrics", timeoutSeconds=3)
            if case == "prometheus-sample":
                expected["launch"] = {"mode": "sample"}
        if key == "nginx":
            hybrid.update(requestUrl=f"http://127.0.0.1:19503/{tag}-access")
        if key == "file":
            hybrid.update(logPath=f"/var/log/{tag}/*.log", pathProfile="orders")
        expected["hybrid"] = hybrid
    require(guide["setup"] == expected, "Wizard parameters missing or altered")
    profile = "external-none" if route.path == VIA_COLLECTOR else "server-direct"
    require(guide["intakeProfileId"] == profile, "Wrong trust boundary")


def destination(route, case, guide):
    item = guide["steps"]["destination"]
    wire = guide["setup"]["transport"]
    endpoint = "http://127.0.0.1:" + ("19487" if wire == "grpc" else "19480/api/otlp")
    if case == "unreachable":
        endpoint = "http://127.0.0.1:19599/api/otlp"
    if route.path == VIA_COLLECTOR:
        endpoint = "http://127.0.0.1:4318"
    require(
        item["refreshed"] is True
        and item["copied"] == item["endpoint"] == endpoint
        and item["transport"] == wire,
        "Wrong displayed or copied intake address",
    )
    source = {
        "quick_start": "telemetrygen",
        "fluent_bit": "Fluent Bit",
        "cpp": "C++",
        "dotnet": ".NET",
        "nodejs": "Node.js",
        "php": "PHP",
    }.get(route.source, route.source.capitalize())
    if route.path == HYBRID:
        source = ("NGINX → " if route.source == "nginx" else "") + "HertzBeat Hybrid Collector"
    if route.path == CONTRIB:
        source = (
            "" if route.source == "opentelemetry_collector" else source + " → "
        ) + "OpenTelemetry Collector"
    if route.path == VIA_COLLECTOR:
        source += " → existing OpenTelemetry Collector"
    require(item["route"] == source + " → HertzBeat Server", "Wrong forwarding path")


def files(route):
    key = route.guide_key
    if route.path == HYBRID:
        return {"configure_source": "wizard.yml"}
    if key in ("node", "express"):
        return {"example_source": APPS[key]}
    if key in ("swift", "swiftRelay", "elixir", "cpp", "rust", "ruby"):
        from sdk import FILES as SDK_FILES

        setup, source = SDK_FILES[route.source][:2]
        return {"sdk_example": source, **({"sdk_setup": setup} if setup else {})}
    return FILES.get(key, {})


def blocks(route, guide):
    key = route.guide_key
    steps = guide["steps"]
    expected_files = files(route)
    if key == "scrape":
        local = guide["setup"].get("launch") == {"mode": "sample"}
        require(("start_demo_target" in guide["hashes"]) == local and ("demo" in steps["navigation"]) == local,
                "Only an explicit local sample may start an exporter")
    if key in APPS and key != "go":
        sample = guide["setup"].get("launch") == {"mode": "sample"}
        if not sample:
            expected_files = {k: v for k, v in expected_files.items() if not k.startswith("example_")}
        expected_examples = {k for k in expected_files if k.startswith("example_")}
        if sample:
            expected_examples.add("example_setup")
            if key == "php":
                expected_examples.add("example_serve")
        require({k for k in guide["hashes"] if k.startswith("example_")} == expected_examples
                and steps["navigation"] == (["example"] if sample else []) + ["install", "configure", "send"]
                and ("example" in steps["optional"]) == sample,
                "Example steps must belong to an explicitly selected sample")
    require(steps["files"] == expected_files, "Wrong file target in guide")
    downloadable = set(expected_files) - {"install_php_extension"}
    require(not downloadable.intersection(steps["protectedIds"]), "Secret included in a file")
    require(
        steps["downloads"] == {k: guide["hashes"][k] for k in downloadable},
        "Missing, extra or modified file download",
    )
    required = set(REQUIRED.get(key, "").split()) | set(expected_files)
    if route.path == CONTRIB:
        required.add("install_contrib")
    if "configure_source" in required:
        required.add("configure_environment")
        if key != "vector":
            required.add("start_collector")
    if key in APPS:
        required.update(["start_start_command", "configure_exporter"])
        if key == "go":
            required.add("example_setup")
            require("example" in steps["optional"], "Sample was not opened")
        else:
            required.add("install_install_and_verify_command" if key in ("java", "spring") else "install_install_command")
    if key in {"django", "flask"}:
        required.update(["install_install_command", "start_start_command", "configure_exporter"])
        require("example" not in steps["optional"], "Expected an existing Python application")
    if key == "go":
        require(steps["navigation"] == ["example", "install", "configure", "send"], "Missing Go module setup")
    if "sdk_example" in required:
        required.update(["sdk_setup", "sdk_run", "configure_exporter"])
        if key != "ruby":
            required.add("sdk_build")
    hashes = set(guide["hashes"])
    require(required <= hashes and steps["phases"].keys() == hashes, "Missing copy action")
    for name, phase in steps["phases"].items():
        if name.startswith("example_"):
            require(phase == "example", "Ungrouped sample")
        if name.startswith(("probe_", "send_")) or name in (
            "sdk_run",
            "append_sample",
            "sample_line",
            "start_start_command",
            "start_script_command",
            "start_script_persistent",
        ):
            require(phase == "send", "Data sent before signal check")
        if name in (
            "sdk_build",
            "configure_source",
            "configure_exporter",
            "install_telemetrygen",
            "install_contrib",
        ):
            require(phase == "prepare", "Late setup")
    require(
        steps["credential"] == ("anonymous" if route.path == VIA_COLLECTOR else "confirmed"),
        "Token confirmation does not match the trust boundary",
    )
    protected = set(steps["protectedIds"])
    require(
        protected <= hashes and bool(protected) == (route.path != VIA_COLLECTOR), "Token boundary missing"
    )


def instructions(route, guide, case):
    """Both existing projects and examples must have a scoped destination and recovery steps."""
    destination(route, case, guide)
    details = guide["steps"]
    help_info = details["help"]
    require(details["key"] == route.guide_key, "Misrouted source instructions")
    for value in (details["startHint"], details["prepare"], details["send"], help_info["source"]):
        require(
            len(value.strip()) > 12 and not re.search(r"instrumentation\.|\{\{", value),
            "Untranslated guidance",
        )
    require(help_info["causes"] == CAUSES, "Missing troubleshooting action")
    missing = [name for name in SIGNALS.values() if guide["signals"][name] != "unsupported"]
    require(help_info["missing"] == missing, "Misleading signal help")


def steps(route, guide, case):
    inputs(route, guide, case)
    instructions(route, guide, case)
    details = guide["steps"]
    scripts = {"start_script_command", "start_script_persistent"}
    if case == "spring-script-http":
        require("script" in details["optional"] and scripts <= guide["hashes"].keys(), "Missing script example")
    else:
        require(scripts.isdisjoint(guide["hashes"])
                and (route.guide_key not in APPS or route.guide_key == "go" or "script" not in details["optional"]),
                "Script shown outside existing Java setup")
    blocks(route, guide)


def application(guide, runtime, window, case=None, *, restarted=False):
    require(
        0 < runtime["preparedAt"] <= window["startedAt"] <= runtime["launchedAt"] < window["windowEndAt"],
        "Application ran outside the browser check",
    )
    launch = "sdk_run" if "sdk_example" in guide["hashes"] else "start_start_command"
    if restarted or case == "spring-script-http":
        require(runtime.get("script") is True, "Missing existing script")
        require(bool(runtime.get("cleanRestart")) == restarted, "Wrong launch environment")
        launch = "send_launch" if restarted else "start_script_command"
    keys = ("configure_exporter", launch) + (("configure_launcher", "configure_private_file") if restarted else ())
    expected = {key: guide["hashes"][key] for key in keys}
    require(runtime["commands"] == expected, "Different exporter or startup program")
    examples = {k: v for k, v in guide["hashes"].items() if k.startswith("example_")}
    if examples:
        require(runtime["examples"] == examples, "Application did not use the copied examples")
    if case == "spring-script-http":
        require(not examples, "An existing Spring script must not use examples")
        business_receipt(runtime, "spring", "checkout.jar")
    elif case and case.split("-")[0] + "-http" in EXISTING_APPS:
        framework = case.split("-")[0]
        require(examples and runtime.get("applicationOrigin") == "wizard-example" and runtime.get("orderMarker") == "order"
                and guide["setup"].get("launch") == {"mode": "sample"}, "Missing explicitly selected example")
        if case in EXISTING_APPS:
            business_receipt(runtime, framework, EXISTING_APPS[case], prepared_only=True)
        else:
            require("existingApplication" not in runtime, "Unexpected existing application in the protocol sample")
    if guide.get("steps", {}).get("key") in {"node", "express"}:
        require(
            runtime["versions"]["npmInstall"] == guide["hashes"]["install_install_command"],
            "Node install differs from the copied command",
        )
    if guide.get("steps", {}).get("key") in {"dotnet", "php", "laravel", "django", "flask"}:
        require(
            runtime["versions"]["install"] == guide["hashes"]["install_install_command"],
            "Agent installation differs from the browser",
        )
    if "install_php_extension" in guide["hashes"]:
        require(
            runtime["versions"]["ini"] == guide["hashes"]["install_php_extension"]
            and runtime["versions"].get("phpRuntime") == "private-default-ini-staged-extensions"
            and re.fullmatch("[a-f0-9]{64}", runtime["versions"].get("phpIniSHA256", "")),
            "Different PHP configuration",
        )
    if "sdk_example" in guide["hashes"]:
        require(runtime["code"] == guide["hashes"]["sdk_example"], "Different SDK source")


EXISTING_APPS = {
    "java-http": "warehouse.jar",
    "spring-http": "warehouse.jar",
    "node-http": "warehouse.cjs",
    "express-http": "warehouse.cjs",
    "dotnet-http": "out/Application.dll",
    "php-http": "warehouse.php",
    "laravel-http": "warehouse.php",
}


def business_receipt(runtime, framework, entry, *, prepared_only=False):
    from workload import business_identity

    identity = runtime.get("existingApplication", {})
    program = identity.get("applicationSHA256", "")
    actual = runtime.get("versions", {}).get("applicationSHA256", "")
    require(runtime.get("framework") == framework and re.fullmatch("[a-f0-9]{64}", program)
            and re.fullmatch("[a-f0-9]{64}", actual) and identity == business_identity(framework, entry, program)
            and identity["sourceSHA256"].get(entry, program) == program, "Unproven existing application")
    if prepared_only:
        require(program != actual and runtime.get("applicationOrigin") == "wizard-example"
                and runtime.get("orderMarker") == "order", "The example must be a different program")
    else:
        require(program == actual and runtime.get("applicationOrigin") == "release-business-fixture"
                and runtime.get("orderMarker") == "warehouse order" and runtime.get("examples") == {},
                "The selected business program did not produce this order")


def related_installations(first, current):
    """Independent manifests have different locks. Compare every installed version and agent pin."""
    framework = first["framework"]
    project = {"applicationSHA256"}
    lock = {"node": "packageLock", "express": "packageLock", "php": "composerLock", "laravel": "composerLock"}.get(framework)
    if lock:
        require(all(re.fullmatch("[a-f0-9]{64}", item["versions"].get(field, ""))
                    for item in (first, current) for field in (lock, "dependenciesSHA256")),
                "Missing project lock or resolved dependencies")
        project.add(lock)

    def dependencies(item):
        return {key: value for key, value in item["versions"].items() if key not in project}

    require(first["existingApplication"] == current["existingApplication"]
            and dependencies(first) == dependencies(current), "Different business application or dependencies")


def existing_app(case, guide, first, client, receipt, window, direct):
    """Check the existing-program branch independently of both the example and the saved script."""
    entry = EXISTING_APPS[case]
    framework = case.removesuffix("-http")
    business_receipt(first, framework, entry, prepared_only=True)
    business_receipt(client, framework, entry)
    related_installations(first, client)
    phase = direct["phases"]
    hashes = direct["hashes"]
    require(
        direct["service"] == guide["service"] and direct["setup"] == {"transport": "http_protobuf", "entrypoint": entry}
        and phase.keys() == hashes.keys() and not any(key.startswith("example_") for key in hashes)
        and {k: v for k, v in hashes.items() if k.startswith("install_")}
        == {k: v for k, v in guide["hashes"].items() if k.startswith("install_")}
        and phase.get("start_start_command") == "send" and phase.get("configure_exporter") == "prepare"
        and hashes["configure_exporter"] == guide["hashes"]["configure_exporter"]
        and hashes["start_start_command"] != guide["hashes"]["start_start_command"],
        "Expected an existing application with a different entry point and the same scope",
    )
    require(
        not client.get("script") and not client.get("cleanRestart") and client["entrypoint"] == entry
        and not client["examples"], "Unexpected direct application mode",
    )
    application(direct, client, window)
    require(
        receipt["detectedAt"] < window["startedAt"] and client["traceId"] != first["traceId"],
        "Existing application must produce a fresh order",
    )


def restart(guide, first, second, receipt, window, launcher):
    framework = first["framework"]
    setup = {"transport": "http_protobuf", "launch": {"mode": "script", "target": "bin/run-orders.sh"}}
    if framework == "django":
        setup["djangoSettingsModule"] = "checkout.settings"
    if framework in {"django", "flask"}:
        require(launcher.get("pythonPrefix") == second.get("pythonPrefix") == "opentelemetry-instrument --logs_exporter otlp",
                "Missing Python launch prefix in the visible guide")
    install = {key: value for key, value in guide["hashes"].items() if key.startswith("install_")}
    require(
        launcher["setup"] == setup
        and launcher["service"] == guide["service"]
        and "start_start_command" not in launcher["hashes"]
        and not any(k.startswith("example_") for k in launcher["hashes"])
        and launcher["hashes"]["configure_exporter"] == guide["hashes"]["configure_exporter"]
        and all(launcher["hashes"].get(key) == value for key, value in install.items())
        and (framework != "spring" or launcher["hashes"]["configure_launcher"] == guide["hashes"]["start_script_persistent"]),
        "Restart must use the saved guide and original scope",
    )
    application(launcher, second, window, restarted=True)
    require(
        second.get("cleanRestart") is True and receipt["detectedAt"] < window["startedAt"]
        and framework == second["framework"]
        and (framework in {"django", "flask"} or first["traceId"] != second["traceId"]),
        "Restart must produce a new trace after the previous check",
    )
    if framework == "spring":
        business_receipt(first, framework, "checkout.jar")
        business_receipt(second, framework, "checkout.jar")
        require(first["existingApplication"] == second["existingApplication"], "Changed Spring Boot fixture")
    if framework != "spring" and framework + "-http" in EXISTING_APPS:
        entry = EXISTING_APPS[framework + "-http"]
        business_receipt(first, framework, entry, prepared_only=True)
        business_receipt(second, framework, entry)
        related_installations(first, second)
    else:
        require(first["versions"] == second["versions"], "Different program or dependencies on restart")
    require(re.fullmatch(r"[a-f0-9]{64}", first["versions"].get("applicationSHA256", "")), "Missing program digest")
    if framework in {"java", "spring"}:
        require(re.fullmatch(r"[a-f0-9]{64}", first["versions"].get("agentSHA256", "")), "Missing Java agent digest")


def configuration(guide, process, key="configure_source"):
    require(
        process["file"] == guide["steps"]["files"][key] and process["config"] == guide["hashes"][key],
        "Runtime configuration differs from the browser copy",
    )


def generator(guide, result):
    identity = (
        "mod\tgithub.com/open-telemetry/opentelemetry-collector-contrib/cmd/telemetrygen"
        "\tv0.167.0\th1:T31eoqKETrEvVDfNBz3G8oOxUwRJk5Jb7UoVM5YnZQY="
    )
    require(
        result["command"] == guide["hashes"]["install_telemetrygen"]
        and result["go"] == "go" + GO
        and result["module"] == identity
        and re.fullmatch(r"[a-f0-9]{64}", result["sha256"]),
        "Wrong generator installation",
    )


def probes(guide, case, tag, matches, read):
    generator(guide, read("telemetrygen"))
    wires = ("http", "grpc") if case == "otlp" else (case.split("-")[-1],)
    for wire in wires:
        phase = "probe-" + wire
        probe = read(phase)
        require(
            probe == {"wire": wire, "sha256": guide["hashes"]["probe_" + wire]}, "Changed local test command"
        )
        for signal in SIGNALS.values():
            require((signal, tag + "-" + phase) in matches, "Missing probe signal")
            sample = read(f"{phase}-{signal}-explore")["sample"]
            if signal == "metrics":
                require(sample.get("metric") == "gen" and sample.get("value") == 0, "Wrong probe metric")
            else:
                marker = "the message" if signal == "logs" else "lets-go"
                require(sample["marker"] == marker, "Wrong probe event")
        window = read(phase + "-receipt")["context"]
        require(window["windowEndAt"] == window["startedAt"] + 120_000, "Invalid probe time window")



def launch_files(row):
    """Return each non-secret configuration file that this branch must offer for download."""
    mode = row["mode"]
    if row["recipe"] == "go_go_generic_sdk" and mode in ("integrate", "docker", "compose"):
        return {"start_sdk_initialization"}
    if mode == "integrate":
        return {"cpp_header" if row["recipe"] == "cpp_sdk" else "sdk_example"}
    if mode in ("npm", "gunicorn", "flask", "artisan", "queue"):
        return {"configure_wrapper"}
    if mode in ("docker", "compose") and row["recipe"] == "dotnet_aspnet_core_zero_code":
        return {"install_dotnet_image"}
    if mode == "merge":
        relay = row["recipe"] in ("syslog", "logstash", "fluent_bit", "fluentd")
        return {"configure_source" if relay else "merge_source"}
    return set()


def container_launch(row):
    """A cold image build must finish before the two-minute first-data check."""
    mode, hashes = row["mode"], row["hashes"]
    build = not row["recipe"].startswith("generic_")
    target = row["launch"]["target"]
    validate = "docker compose config --quiet && "
    if build:
        command = validate + "docker compose build " + target if mode == "compose" else "docker build -t " + target + " ."
        require("configure_pull" not in hashes, "Pulling over an instrumented build")
        require(hashes.get("configure_build") == hashlib.sha256(command.encode()).hexdigest(), "Missing image preparation")
    else:
        require("configure_build" not in hashes, "Rebuilding an instrumented image")
        command = (
            validate + "docker compose pull --policy missing " + target if mode == "compose"
            else f"docker image inspect {target} >/dev/null 2>&1 || docker pull {target}"
        )
        require(hashes.get("configure_pull") == hashlib.sha256(command.encode()).hexdigest(), "Missing image check")
    if mode == "compose":
        policy = "never" if build else "missing"
        send = f"docker compose up -d --no-build --pull {policy} --no-deps --force-recreate {target}"
        require(hashes.get("send_compose") == hashlib.sha256(send.encode()).hexdigest(), "Wrong Compose launch")


def launch_steps(row):
    """Check that clipboard, presentation order, and downloads describe the same selected launcher."""
    mode, recipe = row["mode"], row["recipe"]
    hashes = row["hashes"]
    phases = row["phases"]
    required = {"configure_environment" if mode == "merge" else "configure_exporter"}
    if recipe == "go_go_generic_sdk":
        if mode == "integrate":
            required.add("install_install_command")
        elif mode in ("script", "systemd"):
            require("install_install_command" not in hashes, "Go module install on a deployment host")
    if mode == "integrate":
        if recipe == "go_go_generic_sdk":
            required.update(("start_sdk_initialization", "start_application_startup", "go_operation"))
        elif recipe == "cpp_sdk":
            required.update(("cpp_install", "cpp_link", "cpp_header", "cpp_include", "cpp_operation", "cpp_build"))
        else:
            required.update(("sdk_setup", "sdk_example", "sdk_call"))
            if recipe in ("swift_sdk", "elixir_sdk"):
                required.add("sdk_target")
        require(hashes.keys() == required, "Wrong instructions for an existing project")
    elif mode == "merge":
        required.update(("configure_load", "configure_private_file"))
        require(any(key.startswith("merge_") for key in hashes), "Missing merge fragment")
        require(not {"create_sample", "start_sender"}.intersection(hashes), "Destructive sample in merge")
    elif mode in ("docker", "compose", "kubernetes"):
        required.update(("configure_private_file", "send_" + mode))
        if mode != "kubernetes":
            container_launch(row)
        if mode == "compose":
            required.add("configure_compose")
        if mode != "kubernetes" and recipe == "go_go_generic_sdk":
            required.update(("install_install_command", "start_sdk_initialization", "start_application_startup", "go_operation"))
            require("configure_image" not in hashes, "Replaced the existing Go build target")
        elif mode != "kubernetes" and not recipe.startswith("generic_"):
            required.add("configure_image")
            if recipe.startswith("php_"):
                # The HTTP launch gate copies an official PHP Dockerfile and its
                # checksum-verified extension source before applying the environment.
                require(
                    hashes.get("install_install_and_verify_command")
                    == "18be2bc94472a9f6a2b9f5015f9cebc0c37b5d8b35d210e4fa341a8bd9c5e448"
                    and hashes.get("configure_image")
                    == "28ecb20dca4046502afa44ba37caa0c996415e043d91bf31836aa27c337ea4b2"
                    and hashes.get("install_install_command")
                    == {
                        "php_php_generic_zero_code": "7cc7a5a3f8184c45e483dc6f5c8bc857db8090e54d70463f7a4660fe3544bbd6",
                        "php_laravel_zero_code": "1975a2b892722f9b06e28219562ff91c744a9d729adae83bda29ae0a92b4c6ba",
                    }.get(recipe)
                    and "install_pecl" not in hashes,
                    "Unverified PHP image instructions",
                )
    else:
        required.add("send_launch")
        if mode in ("systemd", "fpm", "apache"):
            required.update(("configure_service_file", "configure_dropin", "configure_launcher"))
        else:
            required.add("configure_private_file")
        if mode in ("script", "tomcat", "jboss"):
            required.add("configure_launcher")
        if mode == "pm2":
            required.add("configure_ecosystem")
    require(required <= hashes.keys(), "Missing launch instructions")
    require(
        hashes.keys() == phases.keys()
        and all(re.fullmatch("[a-f0-9]{64}", digest) for digest in hashes.values())
        and not {"start_script_command", "start_start_command"}.intersection(hashes),
        "Incomplete copy evidence",
    )
    for key, phase in phases.items():
        expected = "send" if key.startswith(("send_", "probe_")) else "prepare"
        require(phase == expected, "Wrong instruction phase")
    require(
        row["downloads"].keys() == launch_files(row) and row["downloads"].items() <= hashes.items(),
        "Missing or changed launch download",
    )
