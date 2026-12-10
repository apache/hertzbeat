# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements. See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License. You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Package only owned browser sources and pinned install inputs; no dependencies or runtime data."""
import argparse
import gzip
import hashlib
from pathlib import Path
import tarfile

from build_target_gate import CRX_SHA256, gate_bytes
from native.build_proxy import source_files


def check_target_gate(root):
    assets = root / "target-gate"
    pins = {
        "source/manifest.json": "bdf6419a7db441ae5806cc0d9b9617305bc41cd54247866e517b5980f514d463",
        "source/gate.js": "a07ec05968c32752e7e71b3859184870251c4e0b19fa48f52cf1e3e1463e5852",
    }
    try:
        entries = sorted(p.name for p in assets.iterdir())
        if assets.resolve() != assets or entries not in (["source"], ["source", "target-gate.crx"]):
            raise ValueError()
        if "target-gate.crx" in entries:
            pins["target-gate.crx"] = CRX_SHA256
        if (assets / "source").resolve() != assets / "source" or sorted(p.name for p in (assets / "source").iterdir()) != ["gate.js", "manifest.json"]:
            raise ValueError()
        for name, digest in pins.items():
            path = assets / name
            if path.is_symlink() or not path.is_file() or path.stat().st_nlink != 1 or path.stat().st_mode & 0o022:
                raise ValueError()
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError()
        gate_bytes(root)
    except (OSError, ValueError):
        raise ValueError("PACKAGE_TARGET_GATE_REJECTED") from None


def package(output):
    root = Path(__file__).resolve().parent
    check_target_gate(root)
    files = [root / name for name in ("package.json", "pnpm-lock.yaml", "LICENSE", "NOTICE", "README.md", "BINARY-RUNTIME.md",
                                      "NATIVE-LINUX.md", "scripts/doctor.sh", "scripts/browser-egress.sh", "scripts/neko-automation-infobar.py", "config/native-linux.env.example",
                                      "patches/playwright-core@1.56.1.patch")]
    files.extend(p for p in (root / "src").glob("*.mjs") if not p.name.endswith(".test.mjs"))
    files.extend(source_files(root / "native"))
    files.extend(root / name for name in ("native/build_proxy.py", "build_target_gate.py", "target-gate-signature.txt"))
    files.extend(root / "target-gate/source" / name for name in ("manifest.json", "gate.js"))
    for path in files:
        if path.is_symlink() or not path.is_file():
            raise ValueError("PACKAGE_INPUT_MISSING_OR_SYMLINK")
    # Exclusive creation prevents overwriting evidence. Normalized metadata makes the same input reproducible.
    with output.open("xb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            # Explicit asset directories retain the strict verifier's permissions under any installer umask.
            for name in ("target-gate", "target-gate/source"):
                info = tarfile.TarInfo("browser-runtime/" + name)
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = ""
                archive.addfile(info)
            for path in sorted(files):
                info = archive.gettarinfo(str(path), "browser-runtime/" + str(path.relative_to(root)))
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = ""
                info.mode = 0o755 if path.suffix == ".sh" else 0o644
                with path.open("rb") as source:
                    archive.addfile(info, source)
    return len(files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    print(f"Packaged {package(parser.parse_args().output)} source files; dependencies must be installed separately.")
