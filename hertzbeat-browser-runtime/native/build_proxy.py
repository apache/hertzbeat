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
"""Build the target proxy for GOOS/GOARCH using the locked Go module."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


def source_files(native):
    practice = native / "practice"
    files = [native / "go.mod", native / "go.sum", practice / "page.html"]
    for directory in (native, practice):
        files.extend(path for path in directory.glob("*.go") if not path.name.endswith("_test.go"))
    files.extend(practice / "locales" / (lang + ".json") for lang in ("en-us", "zh-cn", "zh-tw", "ja-jp", "pt-br"))
    if any(not path.is_file() or path.resolve() != path for path in files):
        raise ValueError("Proxy source is missing or linked")
    return files


def build(output):
    source = Path(__file__).resolve().parent
    env = {**os.environ, "CGO_ENABLED": "0", "GOWORK": "off"}
    target = subprocess.check_output(["go", "env", "GOOS"], cwd=source, env=env, text=True).strip()
    flags = ["-buildvcs=false", "-trimpath", "-o", str(output.resolve()), "."]
    if target != "windows":
        subprocess.run(["go", "build", "-mod=readonly", *flags], cwd=source, env=env, check=True)
        return

    # Smokescreen v0.1.0 also compiles its standalone Unix daemon into the library.
    # HertzBeat calls BuildProxy and owns its listener and shutdown lifecycle.
    with tempfile.TemporaryDirectory(prefix="hb-proxy-build-") as directory:
        work = Path(directory)
        for path in source_files(source):
            copy = work / path.relative_to(source)
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, copy)
        subprocess.run(["go", "mod", "vendor"], cwd=work, env=env, check=True)
        subprocess.run(["go", "mod", "verify"], cwd=work, env=env, check=True)
        daemon = work / "vendor/github.com/stripe/smokescreen/pkg/smokescreen/smokescreen.go"
        original = daemon.read_bytes()
        if hashlib.sha256(original).hexdigest() != "56ff3796b1475bb4956054b28bd59d057023a1aef8bc9cae8bcfdfc19f370ef4":
            raise ValueError("Smokescreen daemon source changed; review Windows signal handling")
        daemon.write_bytes(original.replace(b"syscall.SIGUSR2", b"os.Interrupt", 1))
        subprocess.run(["go", "build", "-mod=vendor", *flags], cwd=work, env=env, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    build(parser.parse_args().output)
