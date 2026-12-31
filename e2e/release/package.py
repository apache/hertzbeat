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

"""Tie the generated binary, Linux assembly, server, UI and test job to a single commit."""

import json
import os
import re
import shutil
import sys
import tarfile
from pathlib import Path

from versions import ROOT, candidate, elf, policy, require, runtime, save, sha, text


def extract(archive, directory):
    directory.mkdir()
    with tarfile.open(archive, "r:gz") as tar:
        roots = {Path(m.name).parts[0] for m in tar}
        require(len(roots) == 1, "Unexpected assembly root")
        tar.extractall(directory, filter="data")
    (child,) = directory.iterdir()
    require(child.is_dir() and not child.is_symlink(), "Invalid package")
    child.rename(directory.parent / (directory.name + "-root"))
    directory.rmdir()
    (directory.parent / (directory.name + "-root")).rename(directory)


def build(work, ident):
    arch = ident["arch"]
    dist = ROOT / "dist"
    out = work / "output"
    (server,) = (
        f
        for f in dist.glob("apache-hertzbeat-*-bin.tar.gz")
        if re.fullmatch(r"apache-hertzbeat-[0-9][0-9.]*-bin\.tar\.gz", f.name)
    )
    (edge,) = dist.glob(f"apache-hertzbeat-collector-*-bin-linux_{arch}.tar.gz")
    folder = ROOT / "hertzbeat-otel-runtime/dist" / ("linux-" + arch)
    generated = folder / "hertzbeat-otel-runtime"
    manifest = folder / "runtime-manifest.json"
    require(sha(manifest) == ident["source"]["manifest"], "Wrong runtime manifest")
    binary = runtime(generated, arch, json.loads(manifest.read_text()))
    require(binary["revision"] == ident["sha"], "Go runtime built from another checkout")
    assets = {"edge.tar.gz": edge, "manager.tar.gz": server, "runtime": generated}
    record = {
        **ident,
        "fresh": binary,
        "index": sha(ROOT / "web-app/dist/index.html"),
        "inputs": {name: sha(file) for name, file in assets.items()},
        "archives": [edge.name, server.name],
        "tools": json.loads((work / "proof/downloads.json").read_text()),
    }
    for name, file in assets.items():
        shutil.copyfile(file, out / name)
    save(out / "build.json", record)
    save(work / "proof/build.json", record)


def verify_fonts(manager):
    dist = manager / "dist"
    license_index = (manager / "LICENSE").read_text()
    for name, pattern in [("geist", "assets/fonts/geist/*.woff2"), ("inter", "assets/inter-*.woff*")]:
        if not any(dist.glob(pattern)):
            continue
        path = f"dist/assets/licenses/LICENSE-{name}.txt"
        reference = ROOT / "web-app" / "public" / "assets" / "licenses" / f"LICENSE-{name}.txt"
        require(path in license_index, "Missing font entry for " + name)
        require((manager / path).is_file() and sha(manager / path) == sha(reference), "Wrong OFL text for " + name)


def verify(work, ident):
    inputs = work / "input"
    record = json.loads((inputs / "build.json").read_text())
    for key in ("sha", "arch", "source", "required"):
        require(record[key] == ident[key], "Mismatched candidate field " + key)
    for name in ("manager.tar.gz", "edge.tar.gz", "runtime"):
        require(sha(inputs / name) == record["inputs"][name], "Changed package input " + name)
    arch = ident["arch"]
    extract(inputs / "manager.tar.gz", work / "manager")
    extract(inputs / "edge.tar.gz", work / "edge")
    directory = work / "edge/runtime" / ("linux-" + arch)
    require(sha(directory / "runtime-manifest.json") == record["source"]["manifest"], "Changed manifest")
    require(sha(work / "manager/dist/index.html") == record["index"], "Wrong UI")
    verify_fonts(work / "manager")
    elf(work / "edge/java/bin/java", arch)
    binary = directory / "hertzbeat-otel-runtime"
    require(os.access(binary, os.X_OK), "Go runtime must be executable")
    require(sha(binary) == record["fresh"]["sha256"] == sha(inputs / "runtime"), "Go runtime mismatch")
    embedded = runtime(binary, arch, json.loads((directory / "runtime-manifest.json").read_text()))
    require(embedded["revision"] == ident["sha"], "Packaged runtime SHA mismatch")
    require(record["fresh"] == embedded, "Unverified runtime build")
    os.chdir(directory)
    text("sha512sum", "--check", "SHA512SUMS")
    save(work / "proof/build.json", record)


if __name__ == "__main__":
    _, action, path, cpu, commit = sys.argv
    identity = candidate(cpu, commit)
    policy(identity)
    {"build": build, "verify": verify}[action](Path(path).resolve(), identity)
