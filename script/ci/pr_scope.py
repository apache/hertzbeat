#!/usr/bin/env python3

# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements.  See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License.  You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Select expensive checks from the PR merge diff, including both sides of renames."""

import os
import re
import subprocess
from pathlib import Path
from typing import NamedTuple


class Checks(NamedTuple):
    backend: bool
    schema: bool
    webkit: bool
    policy: bool


def schema_input(path):
    if path.startswith("web-app/"):
        return False
    if path.endswith(("pom.xml", ".sql")) or path.startswith((".mvn/", "script/ci/", ".github/workflows/backend-")):
        return True
    schema_paths = ("/entity/", "/setup/", "/resources/db/", "/test/resources/",
                    "/resources/application", "/migration/", "/persistence/")
    if any(part in path for part in schema_paths):
        return True
    # The database test scans every package, including entities outside entity/.
    source = Path(path)
    if path.endswith(".java") and not source.is_symlink() and source.is_file():
        return bool(re.search(rb"@(jakarta\.persistence\.)?(Entity|Embeddable|MappedSuperclass|Converter)\b",
                              source.read_bytes()))
    return False


def browser_input(path):
    if path == ".github/workflows/frontend-build-test.yml":
        return True
    if not path.startswith("web-app/"):
        return False
    return (not path.startswith("web-app/src/features/")
            or path.endswith((".css", ".scss", ".less"))
            or any(word in path.lower() for word in ("browser", "webkit", "safari", "compat")))


def policy_input(path):
    return (path.startswith(("hertzbeat-otel-runtime/", "script/", ".mvn/", ".github/workflows/"))
            or path.endswith("pom.xml")
            or "/runtime/" in path or "OtelRuntime" in path or "RuntimeConfig" in path)


def scope(paths):
    if not paths or "script/ci/pr_scope.py" in paths:
        return Checks(True, True, True, True)
    return Checks(any(not path.startswith("web-app/") for path in paths),
                  any(map(schema_input, paths)), any(map(browser_input, paths)), any(map(policy_input, paths)))


def changed_lines(pattern, *paths):
    return bool(subprocess.check_output(["git", "diff", "--name-only", "--no-renames",
                                         "-G" + pattern, "HEAD^1", "HEAD", "--", *paths]))


def merge_scope():
    # GitHub checks out a synthetic merge with the target branch as its first parent.
    if subprocess.run(["git", "rev-parse", "--quiet", "--verify", "HEAD^2"], stdout=subprocess.DEVNULL).returncode:
        return scope([])
    changes = subprocess.check_output(["git", "diff", "--no-renames", "--ignore-submodules=none",
                                       "--name-only", "-z", "HEAD^1", "HEAD"]).split(b"\0")
    paths = [os.fsdecode(path) for path in changes[:-1]]
    checks = scope(paths)
    # A deleted class or removed mapping is invisible in the checked-out sources.
    if not checks.schema and any(path.endswith(".java") for path in paths):
        mapping = "@(jakarta[.]persistence[.])?(Entity|Embeddable|MappedSuperclass|Converter)"
        checks = checks._replace(schema=changed_lines(mapping, "*.java"))
    if not checks.webkit and any(path.startswith("web-app/") for path in paths):
        compatibility = "([Ww]eb[Kk]it|[Ss]afari|navigator[.]|CSS[.]supports|matchMedia|userAgent)"
        checks = checks._replace(webkit=changed_lines(compatibility, "web-app/"))
    return checks


if __name__ == "__main__":
    checks = merge_scope() if os.environ["GITHUB_EVENT_NAME"] == "pull_request" else scope([])
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        for name, enabled in checks._asdict().items():
            print(f"{name}={str(enabled).lower()}", file=output)
