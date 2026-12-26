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

"""Apply the two wizard fragments without constructing any runtime settings."""

import hashlib
import subprocess
from pathlib import Path
from urllib.parse import quote


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def sections(text):
    """Keep the emitted YAML verbatim and split only at named collection boundaries."""
    head, roots = text.split("\n    file-log-allow-roots:\n")
    roots, profiles = roots.split("\n    file-log-profiles:\n")
    profiles, files = profiles.split("\n    file-log-sources:\n")
    return head, roots, profiles, files


FILES = "hertzbeat_file_logs"
HYBRID = "hertzbeat_hybrid_collector"
HOST = "hertzbeat_host_metrics"
PROM = "hertzbeat_prometheus"
EXTRA = {FILES: set(), HOST: set(), PROM: set(), "nginx": {"send_nginx"},
         HYBRID: {"install_telemetrygen", "probe_http", "probe_grpc"}}


def combine(tag, current, fragment, recipe=FILES):
    interval = "\n    host-metrics-interval: ${HERTZBEAT_OTEL_HOST_METRICS_INTERVAL}"
    if current.endswith(interval):
        if recipe not in (PROM, HYBRID):
            raise ValueError("Only append a new target or OTLP listener to an existing host")
        header = current.removesuffix(interval)
    else:
        header, roots, profiles, files = sections(current)
    flag = "\n    host-metrics-enabled: ${HERTZBEAT_OTEL_HOST_METRICS_ENABLED}"
    common = header.replace(flag, "")
    new = tag + "-more"
    if flag not in header:
        raise ValueError("Missing original host setting")
    if recipe in (HYBRID, HOST, PROM):
        prefix = header if recipe == HOST else common
        expected = {
            HYBRID: "    otlp-grpc-endpoint: ${HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT}\n"
                    "    otlp-http-endpoint: ${HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT}",
            HOST: "    host-metrics-interval: ${HERTZBEAT_OTEL_HOST_METRICS_INTERVAL}",
            PROM: f'    prometheus-targets:\n      - name: "{new}"\n'
                  "        endpoint: 'http://127.0.0.1:19502/metrics'\n        interval: 10s\n        timeout: 5s",
        }
        if fragment != prefix + "\n" + expected[recipe]:
            raise ValueError("Unexpected host, OTLP or Prometheus fragment")
        return current + fragment[len(prefix):]
    nginx = recipe == "nginx"
    shared, more_roots, more_profiles, more_files = sections(fragment.rstrip())
    if shared != common:
        raise ValueError("Merge would replace a shared export or host setting")
    extra_root, path, profile = ("nginx", "access.log", "nginx-access") if nginx else (new, "active.log", "'billing'")
    if (roots, more_roots) != ("      - /var/log/" + tag, "      - /var/log/" + extra_root):
        raise ValueError("Unexpected file roots")
    if (profiles, more_profiles) != (
        f"      'orders':\n        - /var/log/{tag}/*.log",
        f"      {profile}:\n        - /var/log/{extra_root}/{path}",
    ):
        raise ValueError("Unexpected path profile, glob or reused path")
    if (files, more_files) != (
        f"""      - name: "{tag}"\n        path-profile: 'orders'""",
        f'      - name: "{new}"\n        path-profile: {profile}',
    ):
        raise ValueError("Unexpected or repeated file source")
    return (current.replace(roots, roots + "\n" + more_roots, 1)
            .replace(profiles, profiles + "\n" + more_profiles, 1)
            .replace(files, files + "\n" + more_files, 1))


def merge_directory(service, recipe, profile_id):
    fields = ("namespace", "environment", "serviceInstanceId", "endpoint")
    scope = "\0".join([*(service.get(k) or "" for k in fields), profile_id])
    return f"{service['name'].replace('/', '@')}/{recipe}/{digest(scope)[:16]}"


def private_file(directory):
    return f"""(
  set -eu
  umask 077
  dir="$HOME/.config/hertzbeat/{directory}"
  mkdir -p "$dir"
  chmod 700 "$dir"
  touch "$dir/otel.env"
  chmod 600 "$dir/otel.env"
  "${{EDITOR:-vi}}" "$dir/otel.env"
)"""


SHARED = ["service.namespace", "deployment.environment.name", "service.instance.id"]
SCOPE_HINT = " is set. Edit the guide, enter the existing value and regenerate."
SOCKETS = {"HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT": 4317, "HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT": 4318}
TOKEN_CHECKS = ["missing", "empty", "failed"]


def guarded_load(source, variable="HERTZBEAT_OTLP_TOKEN"):
    return f"""unset {variable}
if ! . {source} || [[ -z "${{{variable}:-}}" ]]; then
  unset {variable}
  echo 'FAIL: check otel.env for {variable}' >&2
  case $- in *i*) return 1 2>/dev/null ;; *) exit 1 ;; esac
fi"""


def startup_line(directory, variable="HERTZBEAT_OTLP_TOKEN"):
    return guarded_load(f'"$HOME/.config/hertzbeat/{directory}/otel.env"', variable)


def validate_saved_environment(form, variable):
    directory = merge_directory(form["service"], form["recipe"], form["intakeProfileId"])
    copied = form["hashes"]
    if (copied["configure_load"] != digest(startup_line(directory, variable))
            or copied["configure_private_file"] != digest(private_file(directory))):
        raise ValueError("Missing scoped environment file or guard against starting with a failed load")


def shared_keys(recipe, requested):
    if recipe == HYBRID:
        return [key for key, field in zip(SHARED[:2], ("namespace", "environment")) if not requested.get(field)]
    if recipe == PROM or not requested.get("serviceInstanceId"):
        return SHARED[:2]
    return SHARED


def rejected_controls(recipe, requested):
    keys = shared_keys(recipe, requested)
    if recipe == HYBRID:
        return keys + list(SOCKETS)
    return keys + (["active host service.name"] if recipe == HOST else [])


def environment(tag, previous, recipe, requested):
    """Validate the exact paste before allowing the packaged launcher to source it."""
    exports, attributes = previous.split("export OTEL_RESOURCE_ATTRIBUTES=")
    common = exports[exports.index("export HERTZBEAT_OTEL_RUNTIME_ENABLED="):]
    active = "export HERTZBEAT_OTEL_HOST_METRICS_ENABLED=true\n"
    if active in common:
        assert recipe in (PROM, HYBRID)
        attributes, interval = attributes.split("\n")
        assert interval == "export HERTZBEAT_OTEL_HOST_METRICS_INTERVAL=10s"
        common = common.replace(active, "")
    else:
        common = common.replace("export HERTZBEAT_OTEL_HOST_METRICS_ENABLED=false\n", active if recipe == HOST else "")
    source, *previous_scope = attributes.split(",")
    assert source == "service.name=" + tag
    keys = [item.split("=")[0] for item in previous_scope]
    assert keys == [key for key in SHARED if key in keys]
    assert requested["name"] == tag + "-more"
    values = (requested.get("namespace"), requested.get("environment"), requested.get("serviceInstanceId"))
    supplied = {key: quote(v, safe="*").replace("~", "%7E") for key, v in zip(SHARED, values) if v}
    fallback = "service.name=" + requested["name"] + "".join(f",{key}={v}" for key, v in supplied.items())
    lines = ['export OTEL_RESOURCE_ATTRIBUTES="${OTEL_RESOURCE_ATTRIBUTES:-' + fallback + '}"']
    if recipe == HYBRID:
        for key, port in SOCKETS.items():
            lines.extend([
                f'case "${{{key}:-127.0.0.1:{port}}}" in',
                f"  127.0.0.1:{port}) ;;",
                f"  *) echo 'FAIL: {key}' >&2; return 1 ;;",
                "esac",
            ])
            common += f"export {key}=127.0.0.1:{port}\n"
    scope = shared_keys(recipe, requested)
    for key in scope:
        if key not in supplied:
            lines.extend([
                f'if [[ ,$OTEL_RESOURCE_ATTRIBUTES =~ ,[[:space:]]*"{key}"[[:space:]]*=[[:space:]]*[^,[:space:]] ]]; then',
                f"  echo 'FAIL: shared OTEL_RESOURCE_ATTRIBUTES {key}{SCOPE_HINT}' >&2",
                "  return 1",
                "fi",
            ])
    for key, value in supplied.items():
        if key not in scope:
            continue
        lines.extend([
            'case ",$OTEL_RESOURCE_ATTRIBUTES," in',
            f'  *,"{key}={value}",*) ;;',
            f"  *) echo 'FAIL: shared OTEL_RESOURCE_ATTRIBUTES {key}' >&2; return 1 ;;",
            "esac",
        ])
    if recipe == HOST:
        lines.extend([
            'case ",$OTEL_RESOURCE_ATTRIBUTES," in',
            f"  *,service.name={tag}-more,*) ;;",
            "  *)",
            """    [ "${HERTZBEAT_OTEL_HOST_METRICS_ENABLED:-}" = false ] || { echo 'FAIL: active host service.name' >&2; return 1; }""",
            '    IFS=, read -ra hb_merge_attrs <<< "$OTEL_RESOURCE_ATTRIBUTES"',
            f"    OTEL_RESOURCE_ATTRIBUTES=service.name={tag}-more",
            '    for hb_attr in "${hb_merge_attrs[@]}"; do',
            """      case "$hb_attr" in service.name=*|'') ;; *) OTEL_RESOURCE_ATTRIBUTES="$OTEL_RESOURCE_ATTRIBUTES,$hb_attr" ;; esac""",
            "    done",
            "    unset hb_merge_attrs hb_attr ;;",
            "esac",
        ])
        common += "export HERTZBEAT_OTEL_HOST_METRICS_INTERVAL=10s\n"
    return "\n".join(lines + [common.rstrip()]), attributes, scope


def verify_scope(home, env, load, recipe, tag, attributes, scope):
    def source(extra):
        return subprocess.run(["bash", "-c", load + '\nprintf "%s" "$OTEL_RESOURCE_ATTRIBUTES"'], cwd=home,
                              env={**env, **extra}, text=True, capture_output=True, timeout=10)

    rejected = []
    for key in scope:
        entries = dict(item.split("=", 1) for item in attributes.split(","))
        entries[key] = entries.get(key, "") + "-wrong"
        control = source({"OTEL_RESOURCE_ATTRIBUTES": ",".join(f"{k}={v}" for k, v in entries.items())})
        assert control.returncode == 1 and not control.stdout
        assert control.stderr.splitlines()[0].removesuffix(SCOPE_HINT) == "FAIL: shared OTEL_RESOURCE_ATTRIBUTES " + key
        rejected.append(key)
    if recipe == HYBRID:
        for key in SOCKETS:
            bad = source({key: "127.0.0.1:19599"})
            assert bad.returncode == 1 and bad.stderr.splitlines()[0] == "FAIL: " + key
            rejected.append(key)
    prior = "region=test," + attributes
    expected = prior
    if recipe == HOST:
        bad = source({"OTEL_RESOURCE_ATTRIBUTES": prior, "HERTZBEAT_OTEL_HOST_METRICS_ENABLED": "true"})
        assert bad.returncode == 1 and bad.stderr.splitlines()[0] == "FAIL: active host service.name"
        rejected.append("active host service.name")
        expected = "service.name=" + tag + "-more,region=test" + attributes.removeprefix("service.name=" + tag)
        same = source({"OTEL_RESOURCE_ATTRIBUTES": expected, "HERTZBEAT_OTEL_HOST_METRICS_ENABLED": "true"})
        assert same.returncode == 0 and same.stdout == expected
    result = source({"OTEL_RESOURCE_ATTRIBUTES": prior, "HERTZBEAT_OTEL_HOST_METRICS_ENABLED": "false"})
    assert result.returncode == 0 and result.stdout == expected
    return rejected


def check_missing_token(home, env, load, paste):
    """A plain launcher must stop. An interactive shell must survive with no stale or partial token."""
    checked = []
    for name, fixture in zip(TOKEN_CHECKS, [None, "", "export HERTZBEAT_OTLP_TOKEN=partial\nreturn 1"]):
        if fixture is not None:
            paste(fixture)
        for interactive in (False, True):
            options = ["--noprofile", "--norc", "-ic"] if interactive else ["-c"]
            command = load + '\nprintf "continued:%s" "${HERTZBEAT_OTLP_TOKEN:+set}"'
            result = subprocess.run(["bash", *options, command], cwd=home, stdin=subprocess.DEVNULL,
                                    env={**env, "HERTZBEAT_OTLP_TOKEN": "stale"}, text=True,
                                    capture_output=True, timeout=5)
            assert "FAIL: check otel.env for HERTZBEAT_OTLP_TOKEN" in result.stderr
            assert (result.returncode, result.stdout) == ((0, "continued:") if interactive else (1, ""))
        checked.append(name)
    return checked


def configure(home, env, tag, blocks, merge, token, recipe, requested):
    expected = {"configure_private_file", "configure_environment", "configure_load", "merge_source", "preflight"}
    assert set(merge) == expected | EXTRA[recipe]
    current = blocks["configure_source"]
    assert token not in current and token not in merge["merge_source"]
    assert current == (home / "wizard.yml").read_text()
    updated = combine(tag, current, merge["merge_source"], recipe)
    prepare, load = merge["configure_private_file"], merge["configure_load"]
    text, attributes, scope = environment(tag, blocks["configure_environment"], recipe, requested)
    # Both managed merge flows assert the server-direct profile before passing the copied blocks here.
    directory = merge_directory(requested, recipe, "server-direct")
    assert prepare == private_file(directory) and merge["configure_environment"] == text
    assert load == startup_line(directory)
    output = Path(env["HOME"]) / ".config/hertzbeat" / directory / "otel.env"
    assert not output.exists()

    def paste(contents):
        # tee stands in for the interactive paste. The wizard owns the path and permissions.
        subprocess.run(["bash", "-c", prepare], cwd=home, env={**env, "EDITOR": "tee"},
                       input=contents, text=True, stdout=subprocess.DEVNULL, check=True, timeout=10)

    missing = check_missing_token(home, env, load, paste)
    paste(merge["configure_environment"])
    assert output.read_text() == merge["configure_environment"]
    assert output.stat().st_mode & 0o777 == 0o600 and output.parent.stat().st_mode & 0o777 == 0o700
    rejected = verify_scope(home, env, load, recipe, tag, attributes, scope)
    (home / "wizard.yml").write_text(updated)
    blocks["configure_source"] = updated
    blocks["preflight"] = merge["preflight"]
    hashes = {k: digest(v.replace(token, '${HERTZBEAT_TOKEN}')) for k, v in merge.items() if k != "preflight"}
    return {"base": current, "fragment": merge["merge_source"], "hashes": hashes, "rejected": rejected,
             "fileMode": "0600", "directoryMode": "0700", "tokenChecks": missing}


def expected_setup(tag, recipe):
    return {
        "launch": {"mode": "merge"},
        "transport": "http_protobuf",
        "hybrid": {
            FILES: {"logPath": f"/var/log/{tag}-more/active.log", "pathProfile": "billing"},
            HOST: {"intervalSeconds": 10},
            HYBRID: {},
            PROM: {"metricsUrl": "http://127.0.0.1:19502/metrics", "intervalSeconds": 10, "timeoutSeconds": 5},
            "nginx": {"requestUrl": f"http://127.0.0.1:19503/{tag}-more-access"},
        }[recipe],
    }


def provenance(tag, original, form, process, recipe=FILES, target=None):
    """Verify each copied input before deriving the exact expected on-disk SHA."""
    service = {**(target or original["service"]), "name": tag + "-more"}
    if (form["service"] != service or form["recipe"] != recipe or original["recipe"] != FILES
            or any(form[k] != original[k] for k in ("platform", "intakeProfileId"))):
        raise ValueError("The second source must retain the existing instance scope")
    if form["setup"] != expected_setup(tag, recipe) or process.get("preflight_result") != "OK":
        raise ValueError("Unexpected receiver settings or preflight")
    receipt, copied = process["merge"], form["hashes"]
    if receipt.get("tokenChecks") != TOKEN_CHECKS:
        raise ValueError("Missing stale-token and failed environment controls")
    if receipt["rejected"] != rejected_controls(recipe, form["service"]):
        raise ValueError("Missing shared resource attribute negative controls")
    if receipt["fileMode"] != "0600" or receipt["directoryMode"] != "0700":
        raise ValueError("Environment file permissions")
    if receipt["hashes"] != copied or set(copied) != {
        "configure_private_file", "configure_environment", "configure_load", "merge_source"
    } | EXTRA[recipe]:
        raise ValueError("Loaded different merge instructions")
    validate_saved_environment(form, "HERTZBEAT_OTLP_TOKEN")
    fragment = receipt["fragment"]
    if (digest(fragment) != copied["merge_source"] or form["downloads"]["merge_source"] != copied["merge_source"]
            or (recipe == FILES and form["fragment"] != fragment)):
        raise ValueError("Changed fragment after download")
    if digest(receipt["base"]) != original["hashes"]["configure_source"]:
        raise ValueError("The original file configuration changed")
    merged = combine(tag, receipt["base"], fragment, recipe)
    return {
        "steps": {"checks": form["preflight"]},
        "hashes": {**original["hashes"], "configure_source": digest(merged)},
    }


def check_positions(tag, positions, start, received):
    expected = {
        "before": sorted(tag + "-" + stage for stage in ("initial", "offline", "resumed", "merge-offline", "merge-online")),
        "after": [tag + "-more-new"],
    }
    for name, bodies in expected.items():
        data = positions[name]
        if data["range"]["start"] != start or data["range"]["end"] < received:
            raise ValueError("The merge query omits a restart")
        if sorted(r["body"] for r in data["rows"]) != bodies:
            raise ValueError("File replay, cross-delivery or a missing line after merge")
