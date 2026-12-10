<!-- Licensed to the Apache Software Foundation (ASF) under one or more contributor license agreements. -->
# Native Linux browser workspaces

This optional path runs the existing HertzBeat Collector, Node, Neko and Chromium
on the same Linux host, under the Collector's non-root service account. The
Collector, Node and Neko share the host network namespace; the optional recording
egress mode below places only Chromium in a private child namespace. Each Flow owns a separate Xvfb display, Xauthority cookie, Neko
process and the Chromium Page used by execution and recording. A separately
running Neko room or browser is not a replacement for that Page.

## Install the operator-owned dependencies

HertzBeat supplies this source, configuration example and doctor. It does not
install or include Neko binaries, container images, Chromium, operating-system
packages or installed npm dependencies. Obtain and review those components
separately. This is an owned native adapter recipe, not an upstream Neko native
installer or a declaration that its complete dependency closure is Apache licensed.

1. Install Node **22** and pnpm **10** from their official distributions. Confirm
   `node --version` begins with `v22.`; configure an absolute Node path if necessary.
2. Obtain Neko **3.2.0** from the [official fixed source release](https://github.com/m1k1o/neko/releases/tag/v3.2.0)
   or an independently reviewed binary provider. That release publishes source,
   not standalone Linux binary assets. To build the core executable, install Go
   **1.25+** and use the [versioned upstream build instructions](https://github.com/m1k1o/neko/blob/v3.2.0/webpage/docs/developer-guide/build.md).
   On an already authorized Debian host the explicit operator steps are:

   ```sh
   sudo apt-get install git pkg-config libx11-dev libxrandr-dev libxtst-dev \
     libgtk-3-dev libxcvt-dev libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev
   git clone --branch v3.2.0 --depth 1 https://github.com/m1k1o/neko.git neko-3.2.0
   cd neko-3.2.0/server
   ./build core
   sudo install -d /opt/neko/3.2.0/bin
   sudo install -m 0755 bin/neko /opt/neko/3.2.0/bin/neko
   ```

   Verify source/binary provenance and integrity according to the deployment
   policy. This upstream build and its Go/native dependencies are obtained by the
   operator; HertzBeat does not execute it or include the resulting server.
   Follow the upstream component's license obligations. The server and optional
   native/codecs retain their own licensing; this archive does not redistribute them.
3. Install Xvfb, xauth, xclip, compatible Chromium and the Neko executable's native
   GTK/X11/GStreamer dependencies through the host's package management. For an
   already authorized Debian 13 host, a starting package set is:

   ```sh
   sudo apt-get install xvfb xauth xclip chromium fontconfig fonts-noto-cjk libgtk-3-0t64 \
     libgstreamer1.0-0 libgstreamer-plugins-base1.0-0 \
     gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
     gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly
   ```

   Chromium renders text on the Collector's Linux desktop before Neko streams
   the frame. For Chinese pages, run these glyph coverage checks as the
   Collector service account. Each command must find an installed font.

   ```sh
   test -n "$(fc-list ':lang=zh-cn:charset=4e2d' family)"
   test -n "$(fc-list ':lang=zh-tw:charset=9ad4' family)"
   ```

   If a recording was open during font installation, save its steps and start
   a new recording so Chromium loads the updated font list.

   On a fresh 1280×720 interactive Neko desktop at 100% scale, HertzBeat can
   dismiss Chromium's English automation notice before the first navigation.
   The optional Debian packages are `python3`, `tesseract-ocr`,
   `tesseract-ocr-eng`, `libx11-6` and `libxtst6`. The initial page must be
   the sole, empty `about:blank` tab. Chromium must report only the automation
   infobar, and the helper must recognize its complete caption and close
   button on the private display. If a check or dependency is missing, the
   notice stays visible and recording continues. Headless workers and unattended
   runs skip this step.

   The exact binary's ABI/codec requirements still apply; consult its
   [versioned upstream native dependency list](https://github.com/m1k1o/neko/blob/v3.2.0/runtime/Dockerfile).
   Do not adopt the upstream browser image's sandbox-disabling launch flags.
4. Extract the owned source archive into a new operator-controlled directory.
   Place the extracted `browser-runtime` directory at `/opt/hertzbeat-browser-runtime`
   to use the example paths, or edit the example to match its real location.
   From that directory install the pinned Node dependencies and build the signed
   target gate from the included sources:

   ```sh
   pnpm install --prod --frozen-lockfile --ignore-scripts
   python3 -B build_target_gate.py
   ```

   Use the installed system Chromium in the example below. Alternatively install
   the pinned Playwright Chromium separately with `pnpm exec playwright install chromium`
   and configure the shared, service-readable browser cache. No dependency is
   downloaded by the doctor itself.

The [official Neko installation documentation](https://neko.m1k1o.net/docs/v3/installation)
primarily describes upstream Docker deployments. This integration does not launch
those images, install their full GUI, CDM or extensions, or attach to an arbitrary
server URL. Release packaging and operator acquisition remain separate decisions.

## Configure and run the doctor

Copy `config/native-linux.env.example` to an operator-managed file such as
`/etc/hertzbeat/browser-runtime.env`. Set paths for this installation and keep
model keys, website credentials and session data out of that file. The example
uses the same `HERTZBEAT_*` variables as the Collector configuration. Java maps
`HERTZBEAT_BROWSER_PLAYWRIGHT_CACHE` to the child's `PLAYWRIGHT_BROWSERS_PATH`;
the doctor applies that mapping too.

Run as the same identity that runs the Collector, with Node 22 available:

```sh
HERTZBEAT_BROWSER_NODE=/usr/bin/node sh scripts/doctor.sh /etc/hertzbeat/browser-runtime.env
# Or use variables already provided by your service environment:
node src/worker.mjs --probe
```

The script uses Node's environment-file parser; it does not source shell code.
The example file is only configuration and must be edited before use. Dependencies
must be readable/executable by the service identity. Chromium must successfully
launch with `chromiumSandbox: true`; no sandbox fallback is provided.

For `transport=neko`, `READY` requires actual private desktop startup, a headed
sandboxed Chromium page that renders a local synthetic document, successful Neko
session creation/revocation, browser close and removal of the owned desktop's
private files. The response includes:

```json
{"status":"READY","workspaceTransport":"neko","desktopReady":true,"desktopStopped":true,"chromiumStarted":true,"chromiumSandbox":true,"cleanupStatus":"COMPLETE"}
```

The full response also reports Node version, SDK-load checks and elapsed time.
It contains no tokens, passwords, upstream URLs, private paths or model output.
A successful screenshot-only probe does not establish Neko readiness. With the
transport unset or `screenshot`, Neko is not a dependency and the browser probe
retains its existing headless behavior. The doctor makes no website or model call. It validates configured port syntax but
uses separate automatically allocated probe ports, leaving any Flow port overrides
available for their real owners.

| Error code | Action |
| --- | --- |
| `NODE_MISSING` / `NODE_VERSION_UNSUPPORTED` | Install/select Node 22. |
| `NODE_DEPENDENCY_MISSING` | Install the archive's pinned dependencies. |
| `NEKO_UNSUPPORTED_PLATFORM` | Run this transport on Linux; macOS and Windows cannot supply its X11 desktop. |
| `NEKO_BINARY_MISSING` | Configure an installed executable at an absolute Neko path. |
| `NEKO_XVFB_MISSING` / `NEKO_XAUTH_MISSING` / `NEKO_XCLIP_MISSING` | Install the named command and include its directory in the service PATH. |
| `NEKO_CONFIGURATION_INVALID` | Correct the transport, binary, media IP or port configuration. |
| `NEKO_START_FAILED` | Check the installed Neko binary's native libraries and compatibility with 3.2.0. |
| `CHROMIUM_UNAVAILABLE` | Check the executable/cache, native dependencies and sandbox support for the service identity. |
| `NEKO_CLEANUP_FAILED` | Do not admit browser work until the owned desktop can stop cleanly. |

The standalone probe has a 17-second total deadline, including CDP calls; its
existing bounded shutdown completes within the Collector's 20-second probe limit.
A timeout returns `RUNTIME_START_FAILED` with `probeTimedOut: true`, triggers the
same owned-resource cleanup and exits unsuccessfully. Interruption is also a
failed probe. The runtime's signal
cleanup owns only its allocated browser/desktop children; it never discovers or
stops other Neko rooms by name or port.

## Start and stop through the existing Collector service

The in-process Collector reserves two interactive workspaces for recording and
login renewal. Workflow replay has eight separate workspace slots. Set
`HERTZBEAT_BROWSER_MAX_INTERACTIVE_WORKSPACES` and
`HERTZBEAT_BROWSER_MAX_REPLAY_WORKSPACES` to values from 1 through 8 to match
the host's browser memory budget. A workflow waiting in the graph execution
queue does not occupy a browser slot. A browser keeps its slot until the
Collector confirms process cleanup. A human takeover uses the browser already
owned by that run. Use automatic Neko ports for concurrent workspaces.

There is no extra shared Neko daemon to start. Load the environment file into your
existing HertzBeat service. For an existing systemd unit named `hertzbeat.service`,
a drop-in can contain:

```ini
[Service]
EnvironmentFile=/etc/hertzbeat/browser-runtime.env
KillMode=mixed
```

Retain the unit's existing non-root identity and OS sandbox policy. Keep its stop
grace sufficient for the Collector's existing three-second worker cleanup.
After the doctor succeeds, use the normal service lifecycle:

```sh
sudo systemctl daemon-reload
sudo systemctl start hertzbeat.service
sudo systemctl stop hertzbeat.service
```

Change the unit name to the installation's real service. `KillMode=mixed` lets
the Collector receive TERM first and confines final forced cleanup to that
service's remaining processes. Do not replace it with global
`pkill`, display cleanup or port-based killing. Individual Flow cancellation and
scope close use the existing Java/Node lifecycle; normal release revokes its Neko
viewer before execution resumes. The doctor starts and stops only its own probe
resources and does not stop an existing Collector or workspace.

## Media and platform boundary

The doctor proves local launch/API/cleanup, not remote WebRTC media reachability,
a successful model assertion, native human login, full host isolation or release
approval. Neko's HTTP API remains loopback-only behind HertzBeat's authenticated
lease proxy. A viewer must also reach the advertised media candidate. The default
`127.0.0.1` is only appropriate for a same-host viewer or an already supported
media tunnel; select a reachable address and authorized routing for remote viewers.
Consult the [upstream WebRTC configuration](https://neko.m1k1o.net/docs/v3/configuration/webrtc).
No host firewall, kernel, capability or TLS configuration is changed by these scripts.

For a developer browser on the host and a Collector in a Linux VM, forward the
media TCP port to the **guest interface where Neko receives ICE traffic**.
The authenticated web/API forward is separate. A working web login, HTTP 200
from the desktop identity endpoint and HTTP 101 from signaling can all precede
an ICE timeout. A TCP socket opening alone also does not prove that the peer
can receive video.

For example, a single-workspace local test can set
`HERTZBEAT_BROWSER_NEKO_MEDIA_PORT=46772` and
`HERTZBEAT_BROWSER_NEKO_NAT_IP=127.0.0.1`. Start the media forward on the
host before starting the desktop. Replace the example guest address and SSH
alias with the ones from that VM.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:46772:192.0.2.10:46772 linux-collector
```

Each concurrent desktop needs its own media port. Verify the connection in
the operator's browser with a playing target frame, visible input and a
reconnection to the same recording. Keep the existing domain authorization
and browser isolation in place.

A macOS/Windows UI may connect to an appropriately deployed Linux HertzBeat
instance. Running the native workspace beside a macOS/Windows Collector needs a
separate product-level remote execution design; this package supplies no VM or
SSH bridge and does not claim arbitrary remote Neko services are interchangeable.

## Optional recording egress enforcement

The default `HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE=disabled` preserves the
existing workspace path. A matching Manager, Collector and runtime can opt in
to `namespace`; a Flow or public workspace request cannot select an executable,
proxy or launch command. The Collector passes the internal
`HERTZBEAT_BROWSER_EGRESS_MODE` selector only with its private bootstrap.

Build the owned native target proxy from the archive's `native` directory with
Go **1.25+**. Its module and checksum lock pin Smokescreen **v0.1.0** at the
[reviewed upstream revision](https://github.com/stripe/smokescreen/tree/609eb8931420453daf5893509be0b25b21bd9edb).
On the target Linux architecture, run:

```sh
cd native
go mod verify
python3 build_proxy.py --output ../hertzbeat-target-proxy
../hertzbeat-target-proxy --capabilities
```

Set `HERTZBEAT_BROWSER_SMOKESCREEN_BINARY` to this executable's absolute,
service-readable path. The capability response must declare `managed-target-v1`
and `target-bound-v1`. The configured binary and module hashes, normalized DNS
policy and helper hashes, operator realm and control-plane exclusions determine
the network profile fingerprint. Use an operator-managed executable that is
protected from group/world writes. Operators build and provision it before startup.

Real target sessions also require the operator-owned file selected by
`HERTZBEAT_BROWSER_EGRESS_CONFIG`. Use its canonical absolute path, service-owner
identity, mode `0600` and a single hard link. Its exact schema is
`{version:"executor-target-config-v1",realm:{id,version},protectedAddresses,dns}`.
Declare the actual Manager, Collector and other control-plane peers in
`protectedAddresses`, and configure the approved DNS views, names and alias edges
in `dns`. Realm IDs and versions use bounded ASCII identifiers. Change the realm
version whenever an enterprise network or DNS view is reassigned. Interfaces,
routes and private IPs alone cannot identify every external network change.
The configured realm, normalized interface and route signature, DNS profile and
helper hashes are included in the stable network fingerprint. Unknown realm
configuration prevents real target admission. A standalone unconfigured probe
reports an isolated deny-all profile with no target DNS capability.

For interactive document allowlists, the existing public DNS view may explicitly
set `discovery: "public-only"`. Keep its fixed HTTPS DoH endpoint and readiness
probe. Newly encountered origins then obtain bounded public-address evidence
without per-domain operator edits; resolution does not grant document access.
The user still chooses allow or deny before navigation proceeds. Existing views
without this field keep their exact `queryNames`/`cnameEdges` scope.

Discovery rejects private, metadata, reserved and mixed address answers and
retains complete, acyclic CNAME chains with an eight-edge limit. Configured
enterprise names and aliases never fall back to the public view. Unknown names
not declared as enterprise may be sent to the fixed public provider; this mode
classifies returned addresses, not whether a name is confidential. No system-DNS
fallback, arbitrary resolver, or broader network grant is introduced.

Direct recordings can remember document decisions for the current authenticated
owner/workspace, initial origin, collector zone and executor realm. Allowed IP
sets must still match. The recording-start dialog can review and revoke these
decisions without starting a browser, including after a remembered denial blocks
startup. Static public resources retain their existing separate policy.

This mode requires a non-root Linux account, permitted unprivileged user
namespaces, a modern merged-`/usr` filesystem layout, native Chromium and the
installed `unshare`, `setpriv` (including `--pdeathsig`), `ip`, `socat`, `mount`,
`pivot_root`, `umount`, `chroot`, shell and coreutils. An unsupported or restricted
host fails closed. Choose a supported host instead of disabling Chromium's
sandbox or changing host security policy. On Debian, `/usr/bin/chromium` is
resolved to its installed native executable so global shell snippets are not
imported into the private filesystem.

Chromium receives its own network, mount, IPC and PID namespaces with only
loopback. It reaches the separately owned proxy through one private Unix socket.
Node retains model/API access outside this namespace, and Neko retains its own
display/media lifecycle. Playwright CDP descriptors 3/4 cross the executable
wrapper; background relays close those descriptors. The browser sees its own
profile, bounded temporary/work directories, read-only OS software and selected
Chromium assets, public CA certificates/fonts, one X11 socket and its private
Xauthority. Other home, temporary and runtime scopes are absent. The old root is
detached, capabilities are dropped and `NoNewPrivs` is set before Chromium. Its
own namespace sandbox remains enabled. The fresh private proc mount permits
Chromium's child UID/GID maps; it does not expose the worker, Neko or other scopes.

The proxy starts with an empty target grant set. Its private owner channel binds
each effective grant to the principal, workspace, root Flow, target, collector
zone, browser session, policy revision and expiry. Plain HTTP absolute URLs must
agree with Host and port. CONNECT authorities receive the same canonical origin
and numeric-port checks. Private grants authorize exact numeric IP and port
pairs. Loopback, self, metadata, link-local, reserved and control-plane endpoints
remain hard exclusions. Every dial uses the checked numeric endpoint, and mixed
or changed DNS answers return a bounded approval event.

Public resource admission remains separate from document permission. Document
navigation (top page, iframe, popup and redirect) uses its exact-origin browser
policy and server authorization/epoch ACK. Policy updates revoke changed or
removed targets and cancel old in-flight dials before acknowledgement. Connections
whose owner, origin, actual numeric peer and classification remain authorized may
continue through an unrelated resource addition. The operator-approved DNS name
and alias scope stays fixed during these grant updates.

HTTPS remains end-to-end. The proxy checks the CONNECT authority and numeric
peer; encrypted request paths and purposes remain opaque. Chromium runs with
HTTP/2 and QUIC disabled to prevent cross-origin connection coalescing. The
browser policy must also verify its trusted request gate before admission.
WebSocket admission requires separately verified native browser enforcement.
A response-header command acknowledgement alone does not establish coverage;
the candidate remains unavailable while that browser gate is unverified.
Revoking a target closes its enclosing tunnel; purpose revocation can close that
origin's existing tunnels while retaining a document transport pin. Proxy logs
and metrics are excluded from the Flow protocol.

Run the existing doctor with the same operator environment file. In namespace
mode, READY additionally requires `egressMode: "namespace"`, `egressReady: true`
and `egressStopped: true`, following actual preparation, sandbox/CDP launch and
cleanup. The Neko readiness and cleanup fields still apply. This proves local
launching and cleanup; a live Flow still needs its private document-policy ACK
and lease binding. A legacy READY without those fields cannot verify this mode.
Cancellation and timeout terminate only the owned broker/proxy/browser tree;
they do not kill other displays, ports or processes by name.

### Acknowledged writer reset

Managed target owners require the native `pendingResetProtocol` capability
`ack-reset-cutover-v1`; an older helper cannot verify the owner. This descriptor
is included in the network profile fingerprint. It adds no grants or RPC types.
After the initial target bootstrap ACK, an empty reset's final network phase
on the existing private apply command uses
`pendingReset: {phase: "ARM", generation}` and the captured `expectedRevision`.
ARM retains failed observations. Only after DNR, native and document ACKs and
retirement of the old outer context may the first fresh context send CUTOVER
with the captured reset generation and revision. Native validates and consumes
that one-use epoch under its publication lock, retiring the preceding pending
interval while preserving new observations. Ordinary updates, including empty
ones, retain their existing pruning behavior and invalidate an unused ticket.

The typed ARMED receipt names the new reset epoch. The CONSUMED receipt names
that captured reset epoch, while the apply reply's top-level generation and
revision name the newly published epoch. Neither is the stable Node owner
generation. Omitted lifecycle input remains an ordinary apply; explicit null,
malformed, stale or reused lifecycle input is rejected. A failed ACK/barrier
cannot enable a writer handoff. These fields are private runtime authority and
cannot be supplied by a Flow, page request, or Manager target-policy body.
