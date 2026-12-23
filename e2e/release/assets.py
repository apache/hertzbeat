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

"""Fetch only public artifacts named in the release lock, before the network is isolated."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path
from zipfile import ZipFile, is_zipfile

from versions import native, require, save

LOCK = json.loads(Path(__file__).with_name("downloads.json").read_text())


# Both the preparation step and the evidence reader use this list.
PACKAGES = {
    "build": ("go", "jdk", "jre"),
    "ui-signals": (),
    "ui-guides": (),
    "ui-alerts": (),
    "ui-settings": (),
    "ui-collector": (),
    "critical": (),
    "negative": (),
    "logs": ("nginx", "vector"),
    "relay": ("contrib", "fluent-bit", "fluentd", "libpq5", "logstash"),
    "external": ("contrib",),
    "application": ("dotnet", "dotnet-agent"),
    "web": ("java-agent", "jdk"),
    "php": ("php-extension", "grpc-extension", "composer"),
    "python": (),
    "ruby": ("ruby",),
    "rust": ("cargo", "rustc", "rust-std"),
    "elixir": ("otp", "elixir"),
    "swift": ("swift", "contrib"),
    "cpp": (),
}


def pin(name, arch):
    options = LOCK[name]
    return options["any"] if "any" in options else options[arch]


def expected(arch, group):
    names = (() if group == "build" else ("greptime", "go")) + PACKAGES[group]
    items = {name: pin(name, arch) for name in names}
    return {name: item.get("sha512") or item["sha256"] for name, item in items.items()}


def fetch(base, arch, name):
    item = pin(name, arch)
    url = item["url"]
    archive = base / "downloads" / name
    archive.parent.mkdir(exist_ok=True, parents=True)
    if not archive.exists():
        subprocess.run(
            [
                "curl",
                "--fail",
                "--location",
                "--silent",
                "--show-error",
                "--retry",
                "3",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--max-time",
                "420",
                "--output",
                archive,
                url,
            ],
            check=True,
        )
    key = "sha512" if "sha512" in item else "sha256"
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, key).hexdigest()
        require(digest == item[key], "Archive mismatch for " + name)
    return archive, digest


def unpack(archive, target, strip=0):
    target.mkdir()
    if is_zipfile(archive):
        with ZipFile(archive) as z:
            z.extractall(target)
    else:
        args = ["tar", "--no-same-owner", "--no-same-permissions", "-xzf", archive, "-C", target]
        subprocess.run([*args, "--strip-components=" + str(strip)], check=True)


def install(base, arch, name):
    archive, digest = fetch(base, arch, name)
    target = base / name
    if name in ("libpq5", "fluent-bit", "fluentd", "nginx"):
        subprocess.run(["dpkg-deb", "-x", archive, target], check=True)
    elif name in (
        "vector",
        "composer",
        "dotnet-agent",
        "php-extension",
        "grpc-extension",
        "rustc",
        "rust-std",
        "cargo",
    ):
        pass
    elif name == "java-agent":
        shutil.copyfile(archive, target.with_suffix(".jar"))
    elif name == "greptime":
        target.mkdir()
        with tarfile.open(archive) as tar:
            (file,) = (m for m in tar if m.isfile() and Path(m.name).name == "greptime")
            with tar.extractfile(file) as src, (target / "greptime").open("xb") as dest:
                shutil.copyfileobj(src, dest)
            (target / "greptime").chmod(0o700)
    else:
        unpack(archive, target, int(name in ("go", "jdk", "jre", "logstash", "swift", "otp", "ruby")))
        if name == "elixir":
            for file in (target / "bin").iterdir():
                if file.is_file():
                    file.chmod(0o700)
    return digest


if __name__ == "__main__":
    os.umask(0o077)
    _, work, arch, group = sys.argv
    names = expected(arch, group)
    native(arch)
    path = Path(work)
    base = path / "tools"
    inventory = {name: install(base, arch, name) for name in names}
    require(inventory == names, "Tool set differs from the release lock")
    save(path / "proof/downloads.json", inventory)
