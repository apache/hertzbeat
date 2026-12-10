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

"""Assemble verified, unchanged Graphon source without its document/ML stack.

This command neither downloads packages nor installs them globally. The caller
provides the official pinned archive and creates the isolated environment from
requirements-core.lock. Generated files are not source-commit candidates.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import tarfile


def prepare(archive, destination):
    module = Path(__file__).resolve().parent
    manifest = json.loads((module / "runtime-source.json").read_text())
    if hashlib.sha256(archive.read_bytes()).hexdigest() != manifest["graphon"]["sha256"]:
        raise ValueError("GRAPHON_ARCHIVE_HASH_MISMATCH")
    if destination.exists():
        raise ValueError("ASSEMBLY_DESTINATION_EXISTS")
    members = []
    total = 0
    with tarfile.open(archive, "r:gz") as source:
        for member in source.getmembers():
            relative = PurePosixPath(member.name)
            if relative.is_absolute() or ".." in relative.parts or member.issym() or member.islnk():
                raise ValueError("UNSAFE_SOURCE_ARCHIVE")
            if not member.isfile():
                continue
            tail = PurePosixPath(*relative.parts[1:])
            if tail.parts[:2] != ("src", "graphon") and str(tail) != "LICENSE":
                continue
            total += member.size
            if total > 10_000_000:
                raise ValueError("SOURCE_ARCHIVE_SIZE")
            members.append((member, tail))
        destination.mkdir(parents=True)
        for member, tail in members:
            target = destination / "vendor" / "graphon" / tail
            target.parent.mkdir(parents=True, exist_ok=True)
            with source.extractfile(member) as incoming, target.open("wb") as outgoing:
                shutil.copyfileobj(incoming, outgoing)
    shutil.copytree(module / "src", destination / "src", ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    for name in ("worker.py", "requirements-core.lock", "runtime-source.json"):
        shutil.copyfile(module / name, destination / name)
    files = {str(p.relative_to(destination)): hashlib.sha256(p.read_bytes()).hexdigest()
             for p in sorted(destination.rglob("*")) if p.is_file()}
    (destination / "assembly-manifest.json").write_text(json.dumps({"source": manifest,
        "coreLockSha256": hashlib.sha256((module / "requirements-core.lock").read_bytes()).hexdigest(),
        "files": files, "distributionStatus": "LOCAL_INTEGRATION_ONLY"}, indent=2) + "\n")
    return len(files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps({"files": prepare(args.archive, args.output), "status": "LOCAL_INTEGRATION_ONLY"}))
