<!-- Licensed to the Apache Software Foundation (ASF) under one or more contributor license agreements. -->
# Building a native browser runtime

`package_binary.py` builds a relocatable runtime for its own host OS and CPU. Use Python 3.11.4 or newer, the Go version required by `native/go.mod`, access to the locked public dependencies and a local output filesystem supporting hard links. Run the same recipe separately for each target. The package contains full Playwright Chromium, Node 22, the locked production npm dependencies, the target proxy and the existing runtime sources.

Create the source archive with the existing packager.

The source archive carries the Chromium extension's JavaScript, manifest and detached RSA signature. The binary build recreates the pinned CRX3 from those inputs with Python's standard zlib ZIP encoding and verifies its SHA-256 digest. The manifest retains the extension's public key and identity. Changing either source file requires a signature for the new payload and an updated digest. For a development checkout, run `pnpm run prepare:target-gate` before launching the worker directly.

```sh
python3 package_runtime.py --output "$build_dir/source.tar.gz"
```

Prepare a private materials file with SHA-256 values from independently verified inputs. Paths resolve relative to that file. Use the official Node distribution for the target, the pnpm npm tarball matching the source `packageManager`, and the full Chromium zip for the locked Playwright revision and host. The following shows the schema for a Mac arm64 build.

```json
{
  "target": "darwin-arm64",
  "source": {"file": "source.tar.gz", "sha256": "<source digest>"},
  "node": {"file": "node-v22.23.4-darwin-arm64.tar.xz", "version": "22.23.4", "sha256": "<Node digest>"},
  "pnpm": {"file": "pnpm-10.9.0.tgz", "sha256": "<pnpm digest>"},
  "chromium": {"file": "chromium-mac-arm64.zip", "revision": "1194", "browserVersion": "141.0.7390.37", "sha256": "<Chromium digest>"}
}
```

```sh
python3 package_binary.py --materials "$build_dir/materials.json" \
  --go "$go_executable" --registry "$npm_registry" --output "$build_dir/runtime.tar.gz"
python3 -B -m unittest test_package_binary
```

The build uses a fresh home and dependency store, installs with the frozen lock and disabled install scripts, then runs the source archive's native proxy builder. The final output line contains the artifact digest. Input hashes and relative executable paths are also available in the archive's `build-materials.json`.

## Configure the Collector

Extract the archive as the service user. Set `HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR` to the absolute path of the extracted `browser-runtime/` directory containing `build-materials.json`. The runtime and recording egress are disabled by default. To enable managed Chromium recording, set these variables in the Collector service environment. Supply the absolute path of the existing operator-owned policy file that the service account can read outside the installation.

```sh
export HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR=/absolute/path/to/browser-runtime
export HERTZBEAT_BROWSER_RUNTIME_ENABLED=true
export HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE=chromium-proxy
export HERTZBEAT_BROWSER_EGRESS_CONFIG=/absolute/path/to/executor-target-config.json
```

`chromium-proxy` requires `HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT=screenshot`, the default. Direct recording inherits the workspace transport. If you override it, set `HERTZBEAT_BROWSER_DIRECT_RECORDING_TRANSPORT=screenshot`. Leave `HERTZBEAT_BROWSER_EXECUTABLE_PATH` unset to use the pinned Chromium. The Collector runs the resolved worker with `--probe` under the service account to check browser and egress readiness.

Configure at least one DNS view in the operator policy. The probe queries each view's readiness name through its configured DNS-over-HTTPS endpoint, starts sandboxed Chromium and closes the browser and proxy before reporting `READY`.

Each explicitly configured component path takes precedence over its package-relative default.

| Collector setting | Package-relative default |
| --- | --- |
| `HERTZBEAT_BROWSER_NODE` | `bin/node` |
| `HERTZBEAT_BROWSER_WORKER` | `src/worker.mjs` |
| `HERTZBEAT_BROWSER_PLAYWRIGHT_CACHE` | `browsers` |
| `HERTZBEAT_BROWSER_SMOKESCREEN_BINARY` | `bin/target-proxy` in `chromium-proxy` mode |

Windows executable names end in `.exe`. Source installations that omit the install directory default to `node` on `PATH` and `hertzbeat-browser-runtime/src/worker.mjs` under `HERTZBEAT_HOME`.

Strict Linux namespace deployments select `HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE=namespace` and point `HERTZBEAT_BROWSER_SMOKESCREEN_BINARY` to their separately provisioned guest proxy. They require the host utilities, system libraries and unprivileged user namespaces. [Linux host requirements](NATIVE-LINUX.md)

## Platform acceptance and redistribution

Native package acceptance covered relocation, the runtime probe and a public page on macOS 27.0 arm64. Linux and Windows packages still require acceptance on their respective hosts.

The current dependency closure is suitable for private evaluation. The Mac closure includes a libvips package declaring `LGPL-3.0-or-later`. ASF lists LGPL 3 in Category X. An Apache binary release needs an approved dependency or acquisition arrangement, a reviewed license and notice inventory for the browser and all native libraries, verified publisher inputs, release signing and acceptance on every advertised platform. [ASF third-party licensing policy](https://www.apache.org/legal/resolved.html#category-x)
