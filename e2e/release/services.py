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

"""Boot one disposable installation from assembled artifacts, then run Playwright."""

import contextlib
import hashlib
import http.cookiejar
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from plan import FIRST_RUN_SCOPES, ROUNDS, browser_cases, catalog_gaps, groups
from versions import GREPTIME, ROOT, elf, native, require, save, sha, text

WEB = ROOT / "web-app"
IP = "127.0.0.1"
BASE = f"http://{IP}:19480"
OTLP = {
    "publicBaseUrl": None,
    "serverOtlpHttpEndpoint": BASE + "/api/otlp",
    "serverOtlpGrpcEndpoint": f"http://{IP}:19487",
}
PORTS = {"HTTP": 19480, "MANAGER": 19481, "SQL": 19482, "GRPC": 19487}
GT_CONFIG = """enable_telemetry = false
default_timezone = "UTC"
[http]
addr = "127.0.0.1:19482"
enable_cors = false
[grpc]
bind_addr = "127.0.0.1:19483"
[mysql]
enable = false
[postgres]
enable = true
addr = "127.0.0.1:19485"
[logging]
enable_otlp_tracing = false
"""


@contextlib.contextmanager
def running(root, cmd, env, ready):
    with (root / "private.log").open("xb") as logfile:
        proc = subprocess.Popen(
            cmd, cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=logfile, stderr=subprocess.STDOUT
        )
        try:
            for _ in range(300):
                require(proc.poll() is None, "Startup failed in " + root.name)
                try:
                    with urllib.request.urlopen(ready, timeout=2) as r:
                        if r.status == 200 and root.name == "database":
                            break
                        if r.status == 200 and json.load(r).get("phase") == "complete":
                            with urllib.request.urlopen(BASE + "/api/ui/session", timeout=3) as session:
                                if json.load(session).get("data", {}).get("authenticated") is False:
                                    break
                except (OSError, ValueError):
                    pass
                time.sleep(1)
            else:
                raise TimeoutError("No readiness from " + root.name)
            yield proc
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=25)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)


def client(admin, password, index):
    cookies = http.cookiejar.CookieJar()
    session = urllib.request.build_opener(
        urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(cookies)
    )
    with session.open(urllib.request.Request(BASE + "/", headers={"Accept": "text/html"}), timeout=15) as r:
        require(
            hashlib.sha256(r.read()).hexdigest() == sha(index), "UI did not come from the selected package"
        )

    def call(path, body=None):
        headers = {
            "Origin": BASE,
            "Referer": BASE + "/monitors",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        for cookie in cookies:
            if cookie.name == "hb_ui_csrf":
                headers["X-HertzBeat-CSRF"] = urllib.parse.unquote(cookie.value)
        data = json.dumps(body).encode() if body is not None else None
        with session.open(
            urllib.request.Request(BASE + "/api/" + path, data=data, headers=headers), timeout=35
        ) as r:
            result = json.load(r)
            require(r.status == 200 and result.get("code") == 0, "Failed setup call " + path)
            return result.get("data")

    require(
        call("ui/session", {"type": 0, "identifier": admin, "credential": password})["authenticated"],
        "Login failed",
    )
    return call


def server(root, java, group):
    (jar,) = root.glob("apache-hertzbeat-*.jar")
    args = [
        "-Xms256m",
        "-Xmx2600m",
        "-XX:ActiveProcessorCount=3",
        "-Duser.timezone=UTC",
        "-Djava.net.preferIPv4Stack=true",
        "-Dfile.encoding=UTF-8",
        "-Doracle.jdbc.timezoneAsRegion=false",
        "--add-opens=java.base/java.nio=org.apache.arrow.memory.core,ALL-UNNAMED",
        "-Duser.home=" + str(root),
        "-Djava.io.tmpdir=" + str(root / "tmp"),
        "-Dlogging.path=" + str(root / "logs"),
        "-Dlogging.config=" + str(root / "config/logback-spring.xml"),
        "-Dspring.config.location=" + str(root / "config") + "/",
        "-Dserver.address=" + IP,
        "-Dserver.port=19480",
        "-Dscheduler.server.enabled=true",
        "-Dscheduler.server.port=19481",
        "-Dhertzbeat.otlp.grpc.enabled=true",
        "-Dhertzbeat.otlp.grpc.host=" + IP,
        "-Dhertzbeat.otlp.grpc.port=19487",
        "-Dwarehouse.store.greptime.query.repeated-errors-jdbc-url=jdbc:postgresql://127.0.0.1:19485/public?sslmode=disable",
    ]
    if group == "swift":
        prop = "-Dhertzbeat.instrumentation.external-otel-collector."
        args.extend(
            [
                prop + "profile-id=external-none",
                prop + "otlp-http-endpoint=http://127.0.0.1:4318",
                prop + "authentication=none",
            ]
        )
    return [
        java,
        *args,
        "-cp",
        f"{jar}:{root}/lib/*:{root}/ext-lib/*",
        "org.apache.hertzbeat.startup.HertzBeatApplication",
    ]


def initialize(root, admin):
    for name in ("administrator", "metadata"):
        (root / name).write_text("X1!" + secrets.token_hex(16) + "z")
    # Keep the contract in sync with the unattended path in e2e/docker-compose.yml.
    settings = {
        "UNATTENDED_ENABLED": "true",
        "METADATA_KIND": "h2",
        "METADATA_JDBC_URL": "jdbc:h2:./data/hertzbeat;MODE=MYSQL",
        "METADATA_USERNAME": "sa",
        "METADATA_PASSWORD_FILE": str(root / "metadata"),
        "TELEMETRY_GRPC_ENDPOINTS": IP + ":19483",
        "TELEMETRY_HTTP_ENDPOINT": "http://" + IP + ":19482",
        "TELEMETRY_DATABASE": "public",
        "ADMINISTRATOR_USERNAME": admin,
        "ADMINISTRATOR_PASSWORD_FILE": str(root / "administrator"),
        "UNATTENDED_ACKNOWLEDGED_WARNINGS": "h2_non_production",
    }
    # The packaged Collector needs the same installation keys before its first
    # manager handshake. Keep them outside the browser environment and proof tree.
    cluster = {"COMMON_SECRET": secrets.token_hex(16), "CLUSTER_AUTH_ACTIVE_SECRET": secrets.token_hex(32)}
    with (root / "cluster.json").open("x") as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(cluster, stream)
    return {"HERTZBEAT_SETUP_" + k: v for k, v in settings.items()} | cluster


def test_env(work, arch, run, name, password):
    tools = work / "tools"
    env = {
        "ARCH": arch,
        "RUN": run,
        "USER": name,
        "PASSWORD": password,
        "DISPOSABLE": "1",
        "COLLECTOR": work / "edge",
        "RUNTIME": work / "input" / "runtime",
        "SCRATCH": work / "cases",
        "LOG_ROOT": work / "var-log",
        "CLIENTS": tools,
        "PYTHON": work / "python/bin/python",
        "AGENT_PATH": str(tools / "bin") + ":/usr/local/bin:/usr/bin:/bin",
        "CONTRIB_ARCHIVE": tools / "downloads/contrib",
        "VECTOR_ARCHIVE": tools / "downloads/vector",
        "LOGSTASH": tools / "logstash/bin/logstash",
        "NGINX": tools / "nginx/usr/sbin/nginx",
        "FLUENT_BIT": tools / "bin/fluent-bit",
        "FLUENTD": tools / "bin/fluentd",
        **{k + "_PORT": str(v) for k, v in PORTS.items()},
    }
    return {"HB_RELEASE_" + key: str(value) for key, value in env.items()}


def inventory(work, environment):
    def walk(suite):
        for spec in suite.get("specs", []):
            tags = spec["tags"]
            require(
                len(tags) == 1 and re.fullmatch("[a-z0-9_-]+", tags[0]) and len(spec["tests"]) == 1,
                "Each release test needs a single unique case tag",
            )
            yield tags[0]
        for child in suite.get("suites", []):
            yield from walk(child)

    # Discover parameterized cases too. A grep filter must never hide missing or unassigned tests.
    output = subprocess.check_output(
        [
            WEB / "node_modules/.bin/playwright",
            "test",
            "--config",
            "playwright.release.config.ts",
            "--list",
            "--reporter=json",
            "--repeat-each=1",
        ],
        cwd=WEB,
        env=environment,
        timeout=60,
    )
    discovered = sorted(walk(json.loads(output)))
    save(work / "proof/inventory.json", discovered)
    require(discovered == browser_cases(), "Playwright inventory differs from the release matrix")


def first_run_results(report, arch):
    suites = [s for file in report["suites"] for s in file["suites"]]
    require(not report["errors"] and len(suites) == len(FIRST_RUN_SCOPES), "Incomplete first-run suite")
    statuses = {}
    for suite in suites:
        name = suite["title"]
        require(name in FIRST_RUN_SCOPES and name not in statuses, "Unexpected first-run scope")
        results = [result for spec in suite["specs"] for test in spec["tests"] for result in test["results"]]
        require(len(results) == 1, "Missing or retried first-run case")
        result = results[0]
        if result["status"] != "passed" or result["retry"] != 0:
            error = result.get("error", {})
            line = error.get("location", {}).get("line")
            if type(line) is not int:
                match = re.search(r"telemetry-onboarding\.live\.ts:(\d{1,5}):\d+", error.get("stack", ""))
                line = int(match[1]) if match else None
            location = " at line " + str(line) if line else ""
            raise ValueError("First-run failed in " + name + location)
        platforms = [
            entry.get("description")
            for entry in result.get("annotations", [])
            if entry.get("type") == "sender-platform"
        ]
        require(platforms == ["linux_" + arch], "Missing or mismatched first-run sender platform")
        statuses[name] = {"status": result["status"], "platform": platforms[0]}
    return statuses


def first_run(work, name, password, call, arch):
    """Exercise a blank server before provisioning the rest of the external sender group."""
    blank = dict.fromkeys(OTLP)
    require(call("config/public-access") == blank, "Expected a new intake profile")
    environment = dict(
        os.environ,
        HB_TELEMETRY_DISPOSABLE="1",
        HB_TELEMETRY_TEST_PORT=str(PORTS["HTTP"]),
        HB_TELEMETRY_TEST_USER=name,
        HB_TELEMETRY_TEST_PASSWORD=password,
        HB_TELEMETRY_TOOLS=str(work / "tools"),
    )
    command = [
        str(WEB / "node_modules/.bin/playwright"),
        "test",
        "--config",
        "playwright.telemetry.config.ts",
        "--reporter=json",
    ]
    # stdout can include copied commands, response bodies and locator diagnostics.
    # Retain only known scope names, native platforms and outcomes.
    process = subprocess.run(command, cwd=WEB, env=environment, timeout=245, capture_output=True)
    results = first_run_results(json.loads(process.stdout), arch)
    require(process.returncode == 0, "First-run browser job failed")
    require(call("config/public-access") == blank and call("account/token") == [], "Leaked first-run state")
    save(work / "proof/first-run.json", results)


def recipe_evidence(recipe):
    fields = ("id", "platforms", "environments", "signals")
    evidence = {key: recipe[key] for key in fields}
    if "previewPlatforms" in recipe:
        evidence["previewPlatforms"] = recipe["previewPlatforms"]
    return evidence


def main(work, arch, group, run, *focus):
    native(arch)
    require(os.getuid() != 0 and os.geteuid() != 0, "Never start an installation as root")
    require(
        [n for _, n in socket.if_nameindex()] == ["lo"] and os.path.samefile(work / "var-log", "/var/log"),
        "Isolate the Linux network and log mount first",
    )
    require(re.fullmatch("[a-z0-9-]{1,80}", run), "Invalid run identifier")
    os.umask(0o077)
    expected = groups(arch)[group]
    if focus:
        require(set(focus) <= set(expected), "Case not in this shard")
        expected = list(focus)

    sql = work / "tools/greptime/greptime"
    elf(sql, arch)
    require("version: " + GREPTIME in text(sql, "--version").splitlines(), "Wrong GreptimeDB release")
    java = work / "edge/java/bin/java"
    elf(java, arch)
    main = work / "manager"
    db = work / "database"
    for p in (work / "cases", db, main / "tmp", main / "data", main / "logs"):
        p.mkdir()
    (db / "local.toml").write_text(GT_CONFIG)
    gt = [
        sql,
        "standalone",
        "start",
        "--config-file",
        db / "local.toml",
        "--data-home",
        db / "data",
        "--log-dir",
        db / "logs",
        "--log-level",
        "warn",
    ]
    environment = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "TZ": "UTC", "HOME": str(work / "home")}
    name = "hbtest" + secrets.token_hex(4)
    properties = initialize(work, name)
    password = (work / "administrator").read_text()
    with (
        running(db, gt, environment, "http://127.0.0.1:19482/health") as gtproc,
        running(
            main, server(main, java, group), {**environment, **properties}, BASE + "/api/setup/status"
        ) as hb,
    ):
        index = main / "dist/index.html"
        call = client(name, password, index)
        require(call("account/token") == [], "Expected a new database")
        if group == "external" and not focus:
            first_run(work, name, password, call, arch)
        call("config/public-access", OTLP)
        require(call("config/public-access") == OTLP, "OTLP server endpoints changed")
        catalog = call("instrumentation/catalog")
        save(
            work / "proof/services.json",
            {
                "greptime": GREPTIME,
                "greptimeSHA256": sha(Path(f"/proc/{gtproc.pid}/exe")),
                "java": text(java, "-version").splitlines()[0],
                "managerJavaSHA256": sha(Path(f"/proc/{hb.pid}/exe")),
                "index": sha(index),
                "recipes": [recipe_evidence(r) for r in catalog["recipes"]],
                "sources": [{"id": s["id"], "recipeIds": s["recipeIds"]} for s in catalog["sources"]],
            },
        )
        gaps = catalog_gaps(catalog)
        require(not gaps, "Unaccounted telemetry catalog entries " + str(gaps))
        environment = {**os.environ, **test_env(work, arch, run, name, password)}
        inventory(work, environment)
        cmd = [
            str(WEB / "node_modules/.bin/playwright"),
            "test",
            "--config",
            "playwright.release.config.ts",
            "--repeat-each",
            str(ROUNDS),
            "--grep",
            r"(?:^|\s)@(?:" + "|".join(map(re.escape, expected)) + r")(?:\s|$)",
        ]
        p = subprocess.run(cmd, cwd=WEB, env=environment, timeout=2700, check=False)
        require(hb.poll() is None and gtproc.poll() is None, "Lost a required service")
        require(call("config/public-access") == OTLP, "Temporary endpoint was not restored")
        require(call("account/token") == [], "An issued credential survived a test")
        return p.returncode


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]).resolve(), *sys.argv[2:]))
