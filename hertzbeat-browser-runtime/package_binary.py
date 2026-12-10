# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements. See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License. You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Assemble an optional native browser runtime on its target host from reviewed input archives."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit
import zipfile


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def host_target():
    system = {"Darwin": "darwin", "Linux": "linux", "Windows": "win"}.get(platform.system())
    cpu = {"arm64": "arm64", "aarch64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(platform.machine().lower())
    if not system or not cpu or (system == "win" and cpu != "x64"):
        raise ValueError("Unsupported native build target")
    return f"{system}-{cpu}"


def pinned_inputs(file):
    pins = json.loads(file.read_bytes())
    if pins["target"] != host_target():
        raise ValueError("The material target must match the build host")
    archives = {}
    for key in ("source", "node", "pnpm", "chromium"):
        archive = (file.parent / pins[key]["file"]).resolve(strict=True)
        if digest(archive) != pins[key]["sha256"]:
            raise ValueError(f"{key} checksum mismatch")
        archives[key] = archive
    return pins, archives


def unpack_node(archive, root, version, target):
    if not re.fullmatch(r"22\.\d+\.\d+", version):
        raise ValueError("Node 22 release required")
    prefix = f"node-v{version}-{target}"
    windows = target.startswith("win-")
    node = root / "bin" / ("node.exe" if windows else "node")
    license_path = root / "third-party/node/LICENSE"
    node.parent.mkdir(parents=True)
    license_path.parent.mkdir(parents=True)
    pairs = [(node.name if windows else "bin/node", node), ("LICENSE", license_path)]
    with (zipfile.ZipFile(archive) if windows else tarfile.open(archive)) as upstream:
        for name, destination in pairs:
            member = f"{prefix}/{name}"
            with (upstream.open(member) if windows else upstream.extractfile(member)) as data, destination.open("xb") as out:
                shutil.copyfileobj(data, out)
    if not windows:
        node.chmod(0o755)
    return node


def invoke(args, cwd, env, capture=False):
    result = subprocess.run([str(a) for a in args], cwd=cwd, env=env, check=True, text=True,
                            stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else None


def build_environment(scratch, go):
    home = scratch / "home"
    home.mkdir()
    env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT") if k in os.environ}
    tools = [str(go.parent)]
    if "SYSTEMROOT" in env:
        tools.extend([str(Path(env["SYSTEMROOT"]) / "System32"), env["SYSTEMROOT"]])
    else:
        tools.extend(os.defpath.split(os.pathsep))
    env.update(HOME=str(home), USERPROFILE=str(home), APPDATA=str(home / "appdata"), LOCALAPPDATA=str(home / "local"),
               TMPDIR=str(scratch), TMP=str(scratch), TEMP=str(scratch), PATH=os.pathsep.join(tools),
               npm_config_userconfig=os.devnull, npm_config_globalconfig=os.devnull, CI="1",
               GOPATH=str(scratch / "gopath"), GOCACHE=str(scratch / "gocache"), GOENV="off",
               GOTOOLCHAIN="local", GOWORK="off", CGO_ENABLED="0")
    return env


def install_dependencies(root, scratch, env, node, pnpm_archive, registry):
    url = urlsplit(registry)
    if (url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None
            or url.query or url.fragment):
        raise ValueError("Supply an HTTPS npm registry without credentials, query or fragment")
    tools = scratch / "pnpm"
    with tarfile.open(pnpm_archive) as archive:
        archive.extractall(tools, filter="data")
    package = json.loads((tools / "package/package.json").read_bytes())
    manager = json.loads((root / "package.json").read_bytes())["packageManager"]
    version = package["version"]
    if package["name"] != "pnpm" or manager != "pnpm@" + version:
        raise ValueError("pnpm archive does not match the source packageManager")
    pnpm = tools / "package/bin/pnpm.cjs"
    lock = root / "pnpm-lock.yaml"
    before = digest(lock)
    invoke([node, pnpm, "install", "--prod", "--frozen-lockfile", "--ignore-scripts", "--config.node-linker=hoisted",
            "--config.package-import-method=copy", "--registry", registry, "--store-dir", scratch / "store"], root, env)
    if digest(lock) != before:
        raise ValueError("Production install changed the source lockfile")
    # pnpm's generated shims and store metadata can refer to the builder's absolute paths.
    modules = root / "node_modules"
    for directory in sorted(modules.rglob(".bin"), reverse=True):
        shutil.rmtree(directory)
    for metadata in (".modules.yaml", ".pnpm-workspace-state-v1.json", ".package-lock.json"):
        (modules / metadata).unlink(missing_ok=True)
    return {"pnpm": version, "lockSha256": before}


def check_browser_pin(locked, supplied):
    if any(not locked.get(k) or locked[k] != supplied.get(k) for k in ("revision", "browserVersion")):
        raise ValueError("Chromium pin does not match the locked Playwright registry")


def unpack_chromium(root, env, node, archive, pin):
    cache = root / "browsers"
    env["PLAYWRIGHT_BROWSERS_PATH"] = str(cache)
    # Use the locked SDK's own registry, host executable layout and zip extractor.
    inspect = """
      const path = require('node:path'), pw = require.resolve('playwright');
      const core = path.dirname(require.resolve('playwright-core/package.json', {paths:[path.dirname(pw)]}));
      const pin = require(path.join(core,'browsers.json')).browsers.find(b => b.name === 'chromium');
      console.log(JSON.stringify({...pin, zip:path.join(core,'lib/zipBundle.js'), executable:require(pw).chromium.executablePath()}));
    """
    locked = json.loads(invoke([node, "-e", inspect], root, env, True))
    check_browser_pin(locked, pin)
    directory = cache / ("chromium-" + locked["revision"])
    directory.mkdir(parents=True)
    extract = """
      const [zip, archive, dir] = process.argv.slice(1);
      require(zip).extract(archive, {dir}).catch(error => { console.error(error); process.exitCode = 1; });
    """
    invoke([node, "-e", extract, locked["zip"], archive, directory], root, env)
    executable = Path(locked["executable"])
    if not executable.is_relative_to(directory) or not executable.is_file():
        raise ValueError("Chromium archive lacks the expected executable for this host")
    if os.name != "nt":
        executable.chmod(0o755)
    return {"revision": locked["revision"], "browserVersion": locked["browserVersion"],
            "sha256": pin["sha256"], "executable": executable.relative_to(root).as_posix()}


def build_proxy(root, env, go):
    native = root / "native"
    proxy = root / "bin" / ("target-proxy.exe" if os.name == "nt" else "target-proxy")
    invoke([sys.executable, native / "build_proxy.py", "--output", proxy], native, env)
    invoke([go, "mod", "verify"], native, env)
    notices = root / "third-party/go"
    notices.mkdir()
    go_root = Path(invoke([go, "env", "GOROOT"], native, env, True))
    go_license = next((p for p in (go_root / "LICENSE", go_root.parent / "LICENSE") if p.is_file()), None)
    if go_license is None:
        raise FileNotFoundError("Go toolchain LICENSE missing")
    shutil.copyfile(go_license, notices / "LICENSE")
    listing = invoke([go, "list", "-deps", "-mod=readonly", "-f",
                      "{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}} {{.Dir}}{{end}}{{end}}", "."], native, env, True)
    for line in sorted(set(listing.splitlines()) - {""}):
        name, version, directory = line.split(" ", 2)
        for file in Path(directory).iterdir():
            if file.is_file() and file.name.upper().startswith(("LICENSE", "COPYING", "NOTICE")):
                dest = notices / (name + "@" + version) / file.name
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, dest)
    return {"go": invoke([go, "version"], native, env, True), "goSumSha256": digest(native / "go.sum"),
            "proxySha256": digest(proxy)}


def normalized(member):
    member.uid = member.gid = member.mtime = 0
    member.uname = member.gname = ""
    member.pax_headers = {}
    return member


def write_archive(root, output):
    if output.exists():
        raise FileExistsError(output)
    for file in root.rglob("*"):
        if os.name == "nt" and file.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Windows runtime contains a reparse point")
        if file.is_symlink() and (Path(os.readlink(file)).is_absolute() or not file.resolve(strict=True).is_relative_to(root)):
            raise ValueError("Package link must resolve inside the runtime")
    # Publish a complete archive exclusively, even when two builds share an output name.
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        pending = Path(tmp) / "package.tar.gz"
        with pending.open("xb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0, compresslevel=4) as zipout:
            with tarfile.open(fileobj=zipout, mode="w") as archive:
                archive.add(root, arcname="browser-runtime", filter=normalized)
        os.link(pending, output)


def build(materials, output, go, registry):
    if output.exists():
        raise FileExistsError(output)
    pins, archives = pinned_inputs(materials)
    go = go.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="hb-native-build-") as directory:
        scratch = Path(directory).resolve()
        env = build_environment(scratch, go)
        found = shutil.which("go", path=env["PATH"])
        if not found or Path(found).resolve() != go:
            raise ValueError("Supply the native Go toolchain executable")
        with tarfile.open(archives["source"]) as source:
            for m in source.getmembers():
                parts = PurePosixPath(m.name).parts
                if not parts or parts[0] != "browser-runtime" or ".." in parts or not (m.isfile() or m.isdir()):
                    raise ValueError("Expected the browser-runtime source packager archive")
            source.extractall(scratch / "source", filter="data")
        root = scratch / "source/browser-runtime"
        invoke([sys.executable, "-B", root / "build_target_gate.py"], root, env)
        node = unpack_node(archives["node"], root, pins["node"]["version"], pins["target"])
        env["PATH"] = str(node.parent) + os.pathsep + env["PATH"]
        identity = invoke([node, "-p", "[process.platform,process.arch,process.versions.node].join(' ')"], root, env, True)
        system, cpu = pins["target"].split("-")
        if identity != " ".join(["win32" if system == "win" else system, cpu, pins["node"]["version"]]):
            raise ValueError("Node executable does not match the pinned native target and version")
        manifest = {"target": pins["target"], "sourceSha256": pins["source"]["sha256"],
                    "node": {"version": pins["node"]["version"], "sha256": pins["node"]["sha256"]}}
        manifest["dependencies"] = install_dependencies(root, scratch, env, node, archives["pnpm"], registry)
        manifest["dependencies"]["pnpmArchiveSha256"] = pins["pnpm"]["sha256"]
        manifest["chromium"] = unpack_chromium(root, env, node, archives["chromium"], pins["chromium"])
        manifest["native"] = build_proxy(root, env, go)
        (root / "build-materials.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        write_archive(root, output)
    return {**manifest, "artifact": output.name, "bytes": output.stat().st_size, "sha256": digest(output)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--materials", type=Path, required=True)
    parser.add_argument("--go", type=Path, required=True)
    parser.add_argument("--registry", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(build(args.materials, args.output.resolve(), args.go, args.registry)))
