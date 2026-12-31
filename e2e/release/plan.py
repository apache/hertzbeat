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

"""Single source for the Actions shards, expected evidence and coverage table."""

import argparse
import json
from dataclasses import dataclass
from pathlib import Path

RUNNERS = {"amd64": "ubuntu-24.04", "arm64": "ubuntu-24.04-arm"}
SIGNALS = {"M": "metrics", "L": "logs", "T": "traces"}
ROUNDS = 2
FIRST_RUN_SCOPES = ("Required service name only", "All service attributes")


@dataclass(frozen=True)
class Route:
    recipe: str
    source: str
    path: str
    signals: str
    group: str
    cases: tuple[str, ...]
    amd64_preview: bool = False

    @property
    def guide_key(self):
        if not self.cases:
            return None
        name = self.cases[0].removesuffix("-http")
        return {
            "otlp": "hybrid",
            "prometheus": "scrape",
            "contrib": "collector",
            "fluent_bit": "fluentBit",
            "swift-external": "swiftRelay",
        }.get(name, name)

    def has_sender_job(self, arch):
        return not self.amd64_preview or arch == "arm64"

    @property
    def host_only(self):
        return self.group in {"logs", "relay", "ruby", "rust", "elixir", "swift", "cpp"} or self.source == "quick_start"

    def rendered(self, arch, deployment):
        if self.amd64_preview and arch == "amd64":
            return self.signals.lower()
        # Only the Linux ARM64 VM recipes currently offer logs for these integrations.
        if self.source in ("dotnet", "go") and (arch != "arm64" or deployment != "vm"):
            return self.signals.replace("L", "l")
        return self.signals

    def statuses(self, arch, deployment):
        offered = self.rendered(arch, deployment)
        return {
            name: "supported" if k in offered else "preview" if k.lower() in offered else "unsupported"
            for k, name in SIGNALS.items()
        }


def both(name):
    return name + "-http", name + "-grpc"


HYBRID = "Java + packaged Go"
DIRECT = "External SDK"
CONTRIB = "External Contrib"
NATIVE = "Linux tool"
ROUTES = (
    Route("hertzbeat_hybrid_collector", "hertzbeat_hybrid_collector", HYBRID, "MLT", "critical", ("otlp",)),
    Route("hertzbeat_host_metrics", "hertzbeat_host_metrics", HYBRID, "M", "critical", ("host",)),
    Route(
        "hertzbeat_prometheus",
        "hertzbeat_prometheus",
        HYBRID,
        "M",
        "critical",
        ("prometheus", "prometheus-sample"),
    ),
    Route("hertzbeat_file_logs", "hertzbeat_file_logs", HYBRID, "L", "critical", ("file", "permission")),
    Route("nginx", "nginx", HYBRID, "L", "logs", ("nginx",), True),
    Route("opentelemetry_collector", "opentelemetry_collector", CONTRIB, "MLT", "external", both("contrib")),
    Route("opentelemetry_telemetrygen", "quick_start", NATIVE, "MLT", "external", both("quick")),
    Route("vector", "vector", NATIVE, "L", "logs", ("vector",), True),
    *(
        Route(i, i, CONTRIB, "L", "relay", both(i), True)
        for i in ("logstash", "fluent_bit", "fluentd", "syslog")
    ),
    Route("java_java_jar_zero_code", "java", DIRECT, "MLT", "web", both("java")),
    Route(
        "java_spring_boot_zero_code", "java", DIRECT, "MLT", "web", (*both("spring"), "spring-script-http")
    ),
    Route("nodejs_nodejs_zero_code", "nodejs", DIRECT, "MT", "web", both("node")),
    Route("nodejs_express_zero_code", "nodejs", DIRECT, "MT", "web", both("express")),
    Route("dotnet_aspnet_core_zero_code", "dotnet", DIRECT, "MLT", "application", both("dotnet")),
    Route("go_go_generic_sdk", "go", DIRECT, "MLT", "application", both("go")),
    Route("php_php_generic_zero_code", "php", DIRECT, "T", "php", both("php")),
    Route("php_laravel_zero_code", "php", DIRECT, "T", "php", both("laravel")),
    *(
        Route(i + "_sdk", i, DIRECT, "T" if i == "elixir" else "MLT", i, (i,), True)
        for i in ("ruby", "rust", "elixir", "cpp", "swift")
    ),
    # No promotion from protocol-only evidence or pre-release SDKs.
    *(
        Route("python_" + i + "_zero_code", "python", DIRECT, "MlT", "python", both(i))
        for i in ("django", "flask")
    ),
    Route("go_ebpf_preview", "go", "Kernel", "t", "", ()),
    Route("generic_generic_sdk_preview", "other_languages", DIRECT, "mlt", "", ()),
)
# The same recipe can have a distinct trust boundary and forwarding process.
VIA_COLLECTOR = "External SDK through external Contrib"
PATHS = (*ROUTES, Route("swift_sdk", "swift", VIA_COLLECTOR, "MLT", "swift", ("swift-external",), True))

UI_SCENARIOS = {
    "ui-signals": ("monitor-dashboard", "signal-route", "time-window", "service-map", "resource-scope"),
    "ui-alerts": ("alert-scope", "policy-group", "policy-inhibit", "policy-silence", "notice-flow"),
    "ui-settings": (
        "session-roundtrip",
        "system-locale",
        "route-ownership",
    ),
    "ui-collector": ("collector-state", "managed-config"),
}

# Installer choices run separately from sender and operation checks.
LAUNCHES = json.loads(Path(__file__).with_name("launch.json").read_text())
CONTROLS = {
    **UI_SCENARIOS,
    "ui-guides": tuple(LAUNCHES),
    "critical": ("unsupported",),
    "negative": ("mismatch", "revoked", "unreachable", "idle", "directory-390", "directory-1440"),
}


def groups(arch):
    if arch not in RUNNERS:
        raise ValueError("Unsupported architecture")
    result = {group: list(items) for group, items in CONTROLS.items()}
    for route in PATHS:
        if route.group and route.has_sender_job(arch):
            result.setdefault(route.group, []).extend(route.cases)
    return result


def browser_cases():
    return sorted({case for arch in RUNNERS for ids in groups(arch).values() for case in ids})


def jobs(scope):
    if scope not in ("critical", "full"):
        raise ValueError("Unknown scope")
    return [
        {"runner": host, "arch": arch, "group": group}
        for arch, host in RUNNERS.items()
        for group in groups(arch)
        if scope == "full" or group == "critical"
    ]


def catalog_gaps(catalog):
    """A newly visible source, recipe or signal must not escape release accounting."""
    routes = {r.recipe: r for r in ROUTES}
    recipes = {r["id"]: r for r in catalog["recipes"]}
    sources = {s["id"]: s["recipeIds"] for s in catalog["sources"]}
    gaps = []
    if set(routes) != set(recipes) or len(recipes) != len(catalog["recipes"]):
        gaps.append("recipe set")
    if set(sources) != {r.source for r in ROUTES} or len(sources) != len(catalog["sources"]):
        gaps.append("source set")
    for key, ids in sources.items():
        if sorted(ids) != sorted(r.recipe for r in ROUTES if r.source == key):
            gaps.append("source recipes")
    for key in routes.keys() & recipes.keys():
        r = routes[key]
        template = recipes[key]
        platforms = sorted("linux_" + arch for arch in RUNNERS)
        preview = ["linux_amd64"] if r.amd64_preview else []
        deployments = ["vm"] if r.host_only else ["docker", "kubernetes", "vm"]
        if (
            sorted(template["platforms"]) != platforms
            or template.get("previewPlatforms", []) != preview
            or sorted(template["environments"]) != deployments
        ):
            gaps.append(key + " deployment")
        # The directory shows the most capable variant. Also check the actual platform in each guide.
        if template["signals"] != r.statuses("arm64", "vm"):
            gaps.append(key + " signals")
    return sorted(gaps)


def wires(route, results, arch):
    if not route.cases or not route.has_sender_job(arch):
        return {}
    if route.cases == ("otlp",):
        # A single recovery journey sends both; neither qualifies on an incomplete journey.
        return {wire: results.get((arch, "otlp"), "not-run") for wire in ("http", "grpc")}
    return {case: results.get((arch, case), "not-run") for case in route.cases}


def guide_results(results):
    """One row per guided Linux VM path and CPU. Preserve gaps in a critical-only run."""
    for route in PATHS:
        if not route.guide_key:
            continue
        for arch in RUNNERS:
            offered = route.has_sender_job(arch)
            cases = {k: results.get((arch, k), "not-run") for k in route.cases} if offered else {}
            state = next((status for status in cases.values() if status != "passed"), "passed")
            signals = route.rendered(arch, "vm") if offered else ""
            yield {
                "guide": route.guide_key,
                "recipe": route.recipe,
                "path": route.path,
                "arch": arch,
                "deployment": "vm",
                "signals": [name for k, name in SIGNALS.items() if k in signals],
                "cases": cases,
                "state": state if offered else "preview-not-run",
            }


def coverage(results):
    for route in PATHS:
        for arch in RUNNERS:
            for env in ("vm", "docker", "kubernetes"):
                for key, signal in SIGNALS.items():
                    claim = route.rendered(arch, env)
                    # No row is promoted from render/detect rejection, omitted tests or another architecture.
                    expected = list(route.cases)
                    if env != "vm" and route.host_only:
                        state = "unsupported-deployment"
                    elif key not in claim.upper():
                        state = "unsupported-signal"
                    elif not route.has_sender_job(arch):
                        state = "preview-not-run"
                    elif route.recipe == "go_ebpf_preview":
                        state = "preview-kernel"
                    elif not route.group:
                        state = "preview-generic"
                    elif env != "vm":
                        state = "untested-deployment"
                    else:
                        codes = [results.get((arch, case), "not-run") for case in expected]
                        state = next((item for item in codes if item != "passed"), "passed")
                        if state == "passed" and (key.lower() in claim or route.source == "python"):
                            state = "preview-only"
                    yield {
                        "recipe": route.recipe,
                        "source": route.source,
                        "guide": route.guide_key,
                        "path": route.path,
                        "arch": arch,
                        "deployment": env,
                        "signal": signal,
                        "state": state,
                        "caseResults": wires(route, results, arch) if env == "vm" else {},
                        "cases": expected if env == "vm" and route.has_sender_job(arch) else [],
                    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("scope", choices=("critical", "full", "coverage"))
    args = parser.parse_args()
    print(
        json.dumps(
            list(coverage({})) if args.scope == "coverage" else {"include": jobs(args.scope)},
            separators=(",", ":"),
        )
    )
