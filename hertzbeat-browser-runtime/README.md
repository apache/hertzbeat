# HertzBeat Browser Runtime (experimental)

An optional Node.js 22 worker for running bounded browser checks from a
Collector-owned process. It uses Playwright Chromium and the Midscene Playwright
SDK; it is separate from ordinary collection and does not require a browser for
the Collector to start.

## Recorded browser inspections

Start with the target URL in **Inspections**. Use the remote desktop to record the
operator's actions, review the captured steps and their destination, then import
the draft. The linear editor lets the operator set readiness conditions, edit
steps, add checks and run the draft. The canvas also supports branched workflows.

The Collector keeps the same browser open across a workflow's open, login,
readiness and check phases. Recorded clicks, input and navigation use Playwright
semantic locators. Readiness can wait for visible text, a visible element and
a completed request on the current page. Choose a business check for the result.

| Check | Pass condition |
| --- | --- |
| Text | The requested text is visible. |
| Element | A visible element matches the CSS selector. |
| Request | The current page observed the path finish with the selected HTTP status, or with a 2xx status when none was specified. |
| Visual assertion | Midscene evaluates the masked screenshot against the assertion using the selected visual model. |

The first three checks and semantic replay run without a model profile. The
trajectory reports the step outcome, failure category and available screenshot.
The managed Linux workspace uses a sandboxed Chromium, a separate network
namespace, the target proxy and explicit origin approvals. Target access and
credential grants are distinct. For installation, readiness checks, interactive
capacity and media connectivity, follow the [native Linux guide](NATIVE-LINUX.md).

### Compatibility tasks

The single-request worker also accepts bounded, typed Midscene operations
(`assert`, `wait`, `tap`, `input` and `extract`) from existing task definitions.
The worker uses the configured Chat Completions endpoint with TLS verification
and a bounded request deadline. A model assertion passes only on an explicit
positive result. The worker awaits agent cleanup and records `FLUSHED_NO_HTML`
when Midscene finishes with its HTML export disabled.

Real inspection runs headless by default using Playwright's `channel: 'chromium'` (full bundled Chromium, not headless shell), with `chromiumSandbox: true` and a fresh context
for every run. Human renewal and readiness use the same explicit sandbox setting; readiness proves launch on that
host, not full executor isolation. Worker screenshots are capped at 2 MiB. The current graph path
copies its output to Manager-owned `InspectionActionStore`: 2 MiB per PNG, 12 MiB per HTML report and 512 KiB per JSON/EML artifact,
64 MiB total, owner-only files, and authenticated run-bound reads. Newly written
files expire after seven days by default; hourly cleanup skips active runs and
pre-existing files without an expiry marker. Reads reject expired files before
cleanup. Historical evidence is not silently enrolled in this retention policy.
No page content, screenshot bytes, model requests, cookies or storage state are
written to ordinary worker logs.

## Trust boundary

Administrators authorize targets, credentials and networks and assess website trust. Legitimate internal services
and cross-origin assets are normal dependencies. Prefer dedicated least-privilege, read-only accounts: once a
credential is filled into a page, its scripts can access and potentially forward it. The platform must still
protect the host and other credentials.

Node shares Java's OS user and has no independent filesystem/mount isolation. Chromium receives an explicit
OS/proxy environment allowlist that excludes model/platform keys and Node injection options; Node still receives
the run's model key. Private directories and fresh contexts do not replace an independently
restricted executor. Deploy with a separate low-privilege identity, minimal mounts and network access that protects
the control plane, cloud metadata and unrelated credentials while permitting authorized internal targets.

Automatic login verifies the target's document and frame origins. In a managed
workspace, subresources and XHR/fetch also pass through the executor's network policy. Credential document/frame origin checks and navigation/secret-URL guards remain in force;
there is no icon-provider exception. The selected frame must show the configured success marker with no visible password
control. A separate business assertion checks the resulting page. Historical block diagnostics remain readable. This does not add
OS isolation. The [native Linux guide](NATIVE-LINUX.md) covers executor setup and diagnosis.

## Current workflow integration

The UUID-based FlowGram workbench publishes independent immutable workflow
versions. Java owns model-profile revisions, workflow snapshots, admission,
run/action records and protected files. Graphon is the only graph node scheduler;
its browser action calls the same local Collector gateway as readiness. Node and
Midscene execute bounded typed browser steps. The current UI provides public text
variables, explicit child-flow input bindings, conditions and report/save/email
nodes. Platform reports have JSON and HTML forms; external mail is disabled by
default and local test delivery is separately configured. A visual check can request `aiString` extraction into a
typed text output, limited to 4096 UTF-8 bytes. Arbitrary object/array binding and
Midscene HTML/PDF output are not accepted capabilities.

The session node owns interval settings. **Apply schedule** explicitly publishes
and pins a version; ordinary save does not change its live timer. Intervals range
from one minute to 30 days. First execution waits a full interval, missed ticks
are skipped, an active run blocks overlapping manual/timed admission, and an
uncertain interrupted dispatch is not replayed. Pausing prevents future claims;
cancel an already accepted run separately. This is a single-Manager scheduler,
disabled by default with `hertzbeat.inspection.schedule.enabled=false`.

Only the colocated Collector is supported by this new path. The old Monitor
metric protocol no longer executes inspections. With
`hertzbeat.inspection.graph.enabled=true`, old numeric-plan save/run APIs return
HTTP 410 `LEGACY_INSPECTION_READ_ONLY` before side effects; old history/artifact
reads and cancellation remain. Numeric-route UI remains pending data
reconciliation. The old model settings UI redirects to the shared catalog and
its PUT returns 410; read-only metadata and explicit import remain for migration.
New UUID workflows never call
the legacy plan executor. Do not enable a parallel legacy execution path.

For the scope of a runtime probe and the requirements for a model-backed check, see
[validation](#validation-boundary).

### Managed credential references and login sessions

Administration manages encrypted, versioned web credentials and explicit website
grants. A workflow freezes `credentialRef` and `credentialBindingRef`; several
websites can refer to one credential revision. Old references without a grant
retain only their original single-origin authorization. Rotation creates a new
revision; revocation is checked again before deferred secret release.

The model can select bounded candidate elements on a blank login page. The
trusted DOM adapter checks the current origin/frame and POST form, then releases
and fills the secret without a model call. Sensitive fields, cookies and session
state do not enter workflow definitions, model context, reports or ordinary logs.
A challenge that needs a person ends the scheduled inspection and releases its
slot; the operator renews an executor-owned session from Administration. Sessions
remain separate per target, and server-side invalidation is checked on reuse.
See [human login and session renewal](#bounded-human-login).

Legacy owner-only credential files remain a compatibility reader, not the primary
credential service. No automatic import, re-encryption or expansion of their
single-origin permission occurs. New deployments use the managed references.

The platform supplies authenticated PNG/JSON/HTML reports. Midscene's own HTML
export remains disabled: `FLUSHED_NO_HTML` does not denote a native SDK report.
Only synthetic accounts/sites have been exercised; arbitrary SSO, independent
windows and cross-origin iframe login are not claimed as supported.

Enable the Collector runtime with `HERTZBEAT_BROWSER_RUNTIME_ENABLED=true` and
set `HERTZBEAT_BROWSER_WORKER` to this package's `src/worker.mjs`. Graph nodes that use a model reference immutable revisions in the shared
**Model center**, also used by the AI workspace. A complete resolved profile is passed privately for that run; it must
not be mixed with legacy environment defaults. The old local model snapshot is
retained for explicit import/compatibility, not used as a mutable global override
for graph-bound profiles. Keys are never returned by public configuration APIs
or included in workflow definitions and receipts.

Each run has a total deadline from the task's `timeoutMs`, capped at 120 seconds,
plus a bounded report/process cleanup grace period. The Midscene 1.9.8 worker
sets SDK request retries to zero. Actual model requests are counted, but there
is no fixed count quota. The compatibility field `modelRequestBudget: 0` means
no count limit. Tap/input/wait operations can perform several model calls; the
hard run deadline and cancellation still bound their lifetime.

For the legacy compatibility path, model settings can still be supplied
through the Collector configuration and
`HERTZBEAT_BROWSER_MODEL_API_KEY_FILE` pointing to an administrator-managed
secret file. Do not place secrets in monitor parameters.
The worker runs with a private runtime `HOME`; install Chromium into a
dedicated browser cache and set `HERTZBEAT_BROWSER_PLAYWRIGHT_CACHE` to that
path. This avoids loading Playwright or Midscene settings from an operator's
personal home directory.

## Development

Requires Node.js 22 and pnpm 10. Install the pinned dependencies, then install
Linux Chromium through Playwright's browser installer. Provide the model's base
URL, model name, family, and API key through a secret-backed, process-scoped
environment. Never put model secrets in authored workflow definitions or repository files.

```sh
pnpm install --frozen-lockfile
pnpm run prepare:target-gate
PLAYWRIGHT_BROWSERS_PATH=/path/to/private/browser-cache pnpm exec playwright install chromium
pnpm test
```

### Neko-equivalent Chromium acceptance

Default headless launches now select the pinned **full Chromium** through
Playwright's `channel: 'chromium'`, matching the engine used by headed Neko rather
than headless shell. Install the full `chromium` browser, not only `--only-shell`.
If it is missing, launch fails; there is no headless-shell fallback.
The runtime package still does not bundle or download browsers.
An explicit executable override remains available for acceptance:


```sh
export HERTZBEAT_BROWSER_EXECUTABLE_PATH="$(node --input-type=module -e 'import { chromium } from "playwright"; console.log(chromium.executablePath())')"
test -x "$HERTZBEAT_BROWSER_EXECUTABLE_PATH"
printf 'Acceptance browser: %s\n' "$HERTZBEAT_BROWSER_EXECUTABLE_PATH"
node --test src/interactive-workspace.browser.test.mjs
pnpm test
```

The executable path must identify the full `chromium-1194` installation for
the currently pinned Playwright 1.56.1, not `chromium_headless_shell-1194`.
For example, on macOS its suffix is
`chromium-1194/chrome-mac/Chromium.app/Contents/MacOS/Chromium`; use the
installer-resolved absolute path above rather than another user's cache path.
An explicit executable takes precedence over the default channel. Namespace egress
still requires its prepared wrapper and never selects this unrestricted channel;
headed Neko launch options remain unchanged.
Tests remain headless with `chromiumSandbox: true`; do not add
`--no-sandbox` or relax target/egress policy. Matching the browser binary does
not replace the separate headed Neko end-to-end acceptance.

Headless-shell limitation (confirmed 2026-11-14): on macOS, the pinned headless shell loses iframe
execution-context notifications after a separate CDP session enables Runtime,
detaches, and the page reloads. The original interactive recording/replay test
then times out at the iframe label. This also reproduces with unmodified
Playwright core, without the runtime's dependency patch. The same test and
minimal CDP reproduction pass with full Chromium 1194. The default channel avoids that shell-specific failure; a full-Chromium pass
is not evidence that headless shell was fixed.
Do not remove the reload/iframe assertions or retain unowned CDP sessions to
hide this limitation.

The deterministic adapter in tests is only a protocol/fixture adapter. It does
not exercise Midscene or represent visual model capability.

For a local-only UI proof, an operator can explicitly set
`HERTZBEAT_BROWSER_ADAPTER=deterministic-test` in an isolated development
instance. This mode launches Chromium only for local fixture targets,
supports exact visible-text `wait`/`tap` plus a body-text assertion, and does not
read the saved model configuration or pass a model key to Node. The UI labels
every result `DETERMINISTIC_TEST`; it is not AI or visual-model evidence.
`web-app/src/features/inspection/fixtures/inspection-page.html` links to a local
result page so the real worker can verify navigation, an exact text assertion,
the pass/fail condition, screenshot capture, run persistence, and history view.
Production defaults remain `midscene`. Never use the test switches in a
production deployment.

## Distribution boundary

This package is optional and is not included in the normal Manager binary
assembly. Midscene being MIT does not make its complete native dependency tree
permissively licensed: the installed Sharp/libvips package declares
LGPL-3.0-or-later. Do not bundle this local node_modules/browser cache into an
Apache release. Operators can build a runtime for their host using the
[native build guide](BINARY-RUNTIME.md).

### Optional read-only locator cache

The Flow page's **Read-only locator cache** option is off by default. It applies only to explicit `tap` locations in unauthenticated, read-only navigation. Login, saved sessions and input disable it. Do not enable it for form submission or mutating actions. Assertions, extraction and waiting still query the current page; no `aiAct` plan is replayed. A changed DOM uses the SDK's fresh-location fallback, never a whole-run retry.

Manager supplies the frozen workflow reference and node ID. Collector owns the private deployment directory; the key also includes the expanded target/steps, immutable model profile revision, pinned Midscene/Playwright and actual Chromium/Node major version. Republished versions miss intentionally. There is no invented multi-tenant workspace isolation claim.

Only bounded locator snapshots are persisted under the Collector artifact directory's `.locator-cache`
namespace (0700 directory / 0600 files). Prompt hashes replace prompt text; plans, outputs, images, cookies
and credentials are excluded. Form/input locators and page-derived literal values are not retained. A hashed
element fingerprint invalidates a reused XPath when its label, role or target has changed. The pinned SDK runs
its locator cache in memory using `read-only`; HertzBeat writes one complete JSON snapshot by atomic rename.
Concurrent same-key writers may lose an optimization update, never combine partial files. Corrupt,
unavailable, incompatible or expired snapshots fall back to fresh location. Failed/cancelled runs do not
publish their cache.

Retention uses the Collector's seven-day access TTL and opportunistic cleanup on cache reads/writes, with a separate 32 MiB namespace quota and 128 KiB per snapshot. An idle Collector can retain expired files until the next cache operation; this is not a seven-day physical-deletion guarantee. Cache storage is disposable and is not a backup or run artifact. `LOADED` means a compatible snapshot was loaded, not that every locator was a hit.

The current single-page SDK adapter normalizes same-origin popups into the active page. Cross-origin iframe/navigation and independent windows are explicitly incomplete (`FRAME_ORIGIN_NOT_ALLOWED`, `NAVIGATION_ORIGIN_NOT_ALLOWED`, `UNSUPPORTED_POPUP`) instead of returning a passing assertion on the parent page. This does not add multi-window SSO support or broaden credential release scope.

### Reproducible optional source archive

Release builders can compile the target proxy from the extracted archive with
`python3 native/build_proxy.py --output <binary>` and Go 1.25 or later.
Go's `GOOS` and `GOARCH` select the target. The server release targets are
Linux and macOS on amd64 and arm64, and Windows on amd64 (use an `.exe`
output name). For Windows the build adjusts one Unix daemon signal in a
temporary copy of pinned Smokescreen v0.1.0. HertzBeat uses its proxy library
and manages its own shutdown. Managed browser sessions additionally require
the browser, target policy and an isolated execution environment.

Runtime integrations can start the helper with `--browser-stdio` using private
stdin and stdout pipes. Its first reply supplies the ephemeral loopback proxy port
and session credentials. The parent uses the same pipes for target inspection,
grant updates and revocation. Closing stdin releases the proxy. Keep its startup
reply in process memory.

From the repository root:

```sh
python3 hertzbeat-browser-runtime/package_runtime.py --output /tmp/browser-runtime-source.tar.gz
```

The exclusive output contains only owned runtime modules, the pinned pnpm lock,
package manifest, README, LICENSE, NOTICE and the [native installation guide](BINARY-RUNTIME.md#configure-the-collector). It excludes tests, fixtures, local
proof scripts, logs, credentials, `node_modules` and browser binaries. Metadata is
normalized, so identical input bytes produce an identical archive. npm's ordinary
`pack` strips root lockfiles and is not the deployment archive.

Extract into a new operator-owned directory, then install dependencies explicitly:

```sh
pnpm install --prod --frozen-lockfile --ignore-scripts --registry=https://registry.npmjs.org
python3 -B build_target_gate.py
PLAYWRIGHT_BROWSERS_PATH=/path/to/private/browser-cache pnpm exec playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=/path/to/private/browser-cache node src/worker.mjs --probe
```

The probe loads the locked SDKs, starts and closes Chromium, and makes no page or
model request. Native dependencies remain separately installed optional components;
this source archive is not a standalone runtime or an approved Apache release.

## Experimental Flow workspace protocol

`flow-worker.mjs` accepts bounded `workspace` commands on the existing Collector
pipe. They use the executor's retained page/context, not the separate
credential-renewal `OperatorSession`. Commands carry an ID and the original
absolute deadline. The ordinary actions are `take`, `frame`, `record`, `tap`,
`input`, `stop` and `release`. Snapshot clicks accept exact button/link names and
a short-lived `frameId`; ordinary input requires that frame ID and its opaque
field handle. Input discovery sends labels and handles, never current field
values. Duplicate command IDs are rejected, never replayed. An uncertain action
closes the scope instead of silently retrying it.

### Interactive page recording

The `chromium-proxy` provider runs the pinned Playwright Chromium and an
authenticated target proxy on the Collector host. Operators use the same
recording workbench from their desktop browser. Set these Collector properties
for page recording and managed graph replay.

```sh
export HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE=chromium-proxy
export HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT=screenshot
export HERTZBEAT_BROWSER_DIRECT_RECORDING_TRANSPORT=screenshot
export HERTZBEAT_BROWSER_SMOKESCREEN_BINARY=/absolute/path/to/hertzbeat-target-proxy
export HERTZBEAT_BROWSER_EGRESS_CONFIG=/absolute/path/to/executor-target-config.json
```

Use the target proxy built from this runtime's `native` directory and the
executor target configuration described in [Native deployment](NATIVE-LINUX.md).
Run `scripts/doctor.sh` from the unpacked runtime with those settings. A
successful probe reports `egressMode=chromium-proxy`, `egressReady=true` and
`egressStopped=true`. From **Inspections**, start a recording, enter the URL and
choose the ready executor. The server opens a fresh browser profile and checks
the target before returning page frames to that workbench.

On a protected Linux Collector with verified `namespace` egress, set
`HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT=neko` for managed graph replay, session
renewal and protected session export. For Direct recording on the same Collector,
set `HERTZBEAT_BROWSER_DIRECT_RECORDING_TRANSPORT=screenshot`. The operator sees
headless Chromium page frames and sends keyboard and pointer input in the recording
workbench. Only the desktop transport needs a Neko room and media ports. When the
Direct setting is empty or unset, recording inherits the workspace transport.
The Direct executor picker probes the selected recording transport.

The authenticated recording writer requests live frames and sends input with
`POST /api/inspection-workflows/recordings/{id}/page`. A view returns a masked
JPEG, CSS viewport dimensions, a frame ID, a control lease and the last accepted
input sequence. After reconnecting, the client fetches a fresh view before sending
the next input. The recording commands endpoint still owns start, stop and
checkpoints. The Manager sends page responses with `Cache-Control: no-store`.

### Page images

Live workspace snapshots are transient, authenticated views of the rendered page.
Retained automated-login traces preserve the existing secret-phase protection:
prefilled fields are not captured, pre-secret diagnostic captures mask content,
and secret-phase captures are withheld. The worker's final and shutdown evidence
sink also refuses captures when its authentication state is sensitive. Existing
image size limits, private artifact permissions, retention, authenticated access
and `Cache-Control: no-store` remain in force.

Cancellation has one SIGTERM owner. Executor launches leave SIGTERM handling to
that owner, so the driver and Flow input-loop finalizer cannot close Chromium
before evidence capture. It reuses an in-progress/completed phase capture or
tries a non-sensitive screenshot for at most 900 ms, allows 250 ms for report finalization
and 800 ms for browser closure, then exits within a 2400 ms hard bound. Repeated
signals join the same operation and do not extend its budget. Agent destruction
is shared with normal finalization rather than started twice.

Collector keeps the existing 3-second graceful process-tree deadline, preserves
protocol streams until the worker's final frame is consumed, then forcibly
reaps remaining processes with a bounded cleanup wait. Caller interruption is
restored after cleanup; it neither resets nor prematurely skips that grace.
Only identity-bound final evidence and the expected private image path are
accepted. A valid image from an interrupted phase has `PARTIAL` artifact status;
an unavailable image has `MISSING` and no screenshot reference. Cancellation or
timeout remains failed even when its image is available. Failed browser phases
can retain their image in the existing action receipt/artifact store.

Images are best effort: a closed or unresponsive page, forced kill, unavailable
protocol frame or file failure can leave no image. Cancelling between phases
closes the retained browser without overwriting earlier phase evidence; there
is no new active-phase image in that case. Screenshot attempts cannot postpone
the original run deadline or prevent bounded resource cleanup.

The drawer shows the same page image during a human-login pause. Login frames
are read-only; inputs and submit use the explicit login controls. Ordinary
snapshot button handles still check page identity, URL, age, label and bounds.
Unsupported credential recording does not hide the image. Closing a drawer or
losing its scope clears stale client images; this is lifecycle behavior rather
than image-content filtering.

### Reviewed recording import

The restricted recorder captures up to 11 ordinary input, button/link click and
same-origin, same-tab navigation actions. It attaches a replaceable adapter to
the executor's existing Chromium page through public Playwright CDP sessions;
stopping removes its own document hooks and detaches that session without
closing the page or context. No private Playwright recorder, generated code,
DOM snapshot or extra recording browser is used.

Steps retain finite exact role/name, label or test-ID locators. Adjacent input
events for the same field collapse to the final value, including an empty value.
A click-triggered navigation becomes the click's expected arrival path; direct
navigation is a separate action. Replay uses strict public Playwright locators
for these steps; existing natural-language assertions still use the configured
inspection adapter. Arbitrary selectors and executable page code are not part
of the wire contract.

Replay waits for a recorded target to attach within the action's existing
timeout. Waiting, type checks, actionability and expected arrival share that
same budget; strict locators reject ambiguous matches. An explicit navigation
always performs document navigation, including when its URL equals the current
URL, so refresh and document-state reset are preserved.

In executable workspaces, known account/password/code/token fields and credential
forms are rejected before reading input values. They require existing credential
references and explicit login steps. Direct manual-only recordings instead skip
those controls and their forms without reading their values; the human may log
in and continue recording ordinary business actions on the same Page. This is
control classification, not a guarantee that
arbitrary text entered into an otherwise ordinary field contains no secrets.
Operator snapshots mask recognized verification-code inputs. Stored evidence
and images sent for visual assertions also mask recognized credential fields.
Native selection, checkboxes,
plain contenteditable input, bounded scrolling, Enter and drag/drop retain finite
semantic actions. Same-origin frame locators retain their complete frame path.
Ambiguous controls, author shadow roots, cross-origin frames, popups, downloads,
dialogs, uploads and input-triggered submission are unsupported. The strict
workspace recorder also rejects navigation with a query, fragment or another origin. Such actions,
interrupted capture or an exceeded action limit invalidate the entire recording;
no prefix is offered as a complete draft.

Direct recording can follow public routes on the starting origin. For example,
clicking `href="#"` keeps recording, and a destination such as
`/orders?tab=metrics&env=prod#/dashboard` is saved and replayed exactly.
The route may contain one to three views from `dashboard`, `overview`, `list`,
`details`, `metrics`, `logs`, `traces` and `services`. The query before or
inside the hash can carry a view in `tab`, a page from 1 to 9999 in `page`,
and `dev`, `development`, `test`, `qa`, `stage`, `staging`, `prod` or
`production` in `env`. Each key may occur once. An unrecognized suffix or
authentication callback opens the recording privacy boundary. The recorder
omits these URL values from steps. Cross-origin capture still requires its
own domain approval.

Each compiled check permits 12 total steps, including existing action groups,
its mandatory assertion and optional extraction. The compiler rejects an
oversized import atomically; Manager also validates step semantics and rejects
oversized definitions before save or execution.

The editable drawer supports **Start recording**, **Stop and review** and
explicit **Insert into draft** before a selected check. The draft version and
complete canvas signature must still match. Existing node positions are
preserved and undo requires the import result to remain unchanged. Import does
not save, publish, start a run or change the frozen running flow. A stopped
recording can be reviewed after release; active capture is discarded across
transport/session interruptions. Supported semantic values, locators and expected
navigation remain editable and survive draft persistence and compilation.
Exact locator replay on arbitrary sites is not claimed.

### Optional Neko desktop transport

For a reproducible operator installation, dependency checks and service start/stop,
see [Native Linux deployment and doctor](NATIVE-LINUX.md). The owned source archive
includes its non-secret configuration example and `scripts/doctor.sh`.

Optional recording navigation enforcement uses operator property
`HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE=namespace` and a separately installed
`HERTZBEAT_BROWSER_SMOKESCREEN_BINARY`; its default is `disabled`. The Collector's
private bootstrap prepares a one-browser Linux namespace owner before launch.
Requested enforcement never falls back to unrestricted Chromium. See the native
deployment guide for the process/filesystem boundary, document-policy ACK and
the distinct public-resource network policy.

Ready flow workspaces can use the external Neko 3.2.0 server and official client
SDK for desktop video and native input. Each flow process starts its own Xvfb
display, Xauthority cookie and Neko process before launching its existing
Chromium headed on that display. The executor, semantic recorder and
semantic replay retain the same Page and context. Chromium keeps
`chromiumSandbox: true`; this mode adds no sandbox-disabling argument.

This is an opt-in Linux deployment dependency. Install Neko, its native runtime
dependencies, Xvfb, xauth and xclip separately. Neko server binaries, images and OS
packages are not included in the HertzBeat runtime/source archive.

| Environment variable | Meaning |
| --- | --- |
| `HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT` | `neko` enables the desktop; unset or `screenshot` retains the existing transport. |
| `HERTZBEAT_BROWSER_NEKO_BINARY` | Absolute path to the externally installed Neko server. |
| `HERTZBEAT_BROWSER_EXECUTABLE_PATH` | Optional absolute path to a compatible sandboxed Chromium. |
| `HERTZBEAT_BROWSER_NEKO_NAT_IP` | Media candidate IP; defaults to `127.0.0.1` for a local deployment. |
| `HERTZBEAT_BROWSER_NEKO_HTTP_PORT` | Optional dedicated loopback HTTP port; otherwise an unused port is selected. |
| `HERTZBEAT_BROWSER_NEKO_MEDIA_PORT` | Optional dedicated WebRTC TCP port; otherwise an unused port is selected. |

HTTP is bound to loopback. Its private API uses a dedicated direct HTTP agent,
ignores environment proxies, rejects redirects, and bounds responses to 64 KiB
and 500 ms. Model and browser proxy settings retain their existing behavior.
The private pipe returns a `desktop` object on
`take`, `frame`, `record` and `stop`: `provider: "neko"`, `serverUrl`, `sessionId`,
`token`, `width: 1280`, `height: 720` and `mediaPort`. Neko `frame` responses carry
that descriptor and recording progress, rather than another screenshot stream.
The Manager must retain the token privately and expose an authenticated,
same-origin HTTP/WebSocket proxy bound to the existing actor, client, run and
scope lease. The public descriptor contains the proxy URL and session identity;
it must not contain the upstream token, passwords or API credential. The official
SDK uses `autologin: false` and authenticates through that proxy. Credentials must
not enter browser storage, WebSocket query parameters or normal logs.

Neko implicit hosting and merciful reconnect stay disabled. The authenticated
proxy must close signaling normally and revoke the matching workspace generation
on uncertain loss; configuration alone does not guarantee immediate revocation
of an abnormal upstream disconnect. The client can request controls after it
is authenticated, connected, its own session is connected and no host exists.
The server still validates control ownership. Release locks controls, resets
held native input, deletes the viewer session and verifies that its old token
receives 401 before allowing execution. A failed revocation closes the dedicated
desktop and blocks execution. Takeover after release creates a new session.
Normal close, cancellation and failed flow setup also dispose of the desktop.
Audio is silent and the Chromium is muted so a shared host audio sink cannot
mix different workspace scopes.

The proxy may keep an authorized connected viewer alive with the private pipe
message `{ "type": "keepalive", "id": "<command-id>", "deadline": <original-deadline> }`.
Only a held Neko workspace whose current session is connected can renew its idle
lease. The reply has `kind: "keepalive"`, the same `id` and `leaseExpiresAt`.
This does not consume the input-command deduplication limit or extend the root
deadline. It preserves an authorized connection, rather than proving user
activity. The proxy must stop renewal on disconnect or lease revocation.
Read-only `frame` checkpoints do not consume the 256 mutating-command budget.

For VM development, forward each workspace's private HTTP and media ports
separately. A media tunnel must target the VM interface that Neko advertises,
even when the browser-facing candidate uses a host loopback address. Browser
proofs must load their viewer from a real local HTTP origin; intercepting its
main document can change Chromium's local-network address-space checks.

Neko becomes available after initial DOM readiness. A private direct-recording
task may set `manualOnly: true` when opening its scope. This flag stays latched:
only model-free open and initial readiness may execute, and subsequent automated
steps, login phases, model calls and locator-cache reuse are prohibited for that
Page, including after human control is released. The human may use its native
login controls; credential controls and forms produce no recording steps and
their values are never read by the recorder. Saving a Flow does not transfer the
browser session; running it opens a separate ordinary execution scope.

Manual-only scopes do not install the whole-page native privacy policy. Unsupported
semantic actions may invalidate a recording, while the human retains desktop
control. Executable scopes retain the existing policy: credential-backed/sensitive
pages cannot grant native control, and newly appearing credential forms or
unsupported author shadow roots revoke it. That document policy sends only a
constant failure marker and never reads input values.
Foreign frame navigations are blocked before loading; opaque sandbox and
credentialless frames also revoke control because the policy cannot prove their
default-world coverage. Same-origin requests retain the existing request guards.
Document redirect responses are checked before following their arrival URL.
Additional pages or popups revoke control because the desktop covers the entire
display while the retained executor scope owns one Page.
The affected scope becomes non-executable even after release; the operator must
close it. Browser user-agent shadow roots used by ordinary input/select controls
remain supported. Every native grant also disables locator-cache reuse.

Automated Flow login continues to use the bounded private input channel below.
Manual-only native login does not supply a reusable credential reference or add
multi-window SSO support. Control classification cannot determine
whether arbitrary text entered into an ordinary field contains a secret.

### Bounded human login

A configured `browserLogin` can pause on a human challenge within the same
executor process. A single nested pipe reader serves `take`, `frame`,
`authInput`, `authSubmit`, `resume` and `release`; normal execution remains paused.
The admin route binds an authenticated principal and client-tab lease. Only
opaque, short-lived control handles and generic roles leave form discovery.
Transient input does not become Flow steps, graph variables, normal log fields
or model requests, and DTO diagnostics are redacted. The panel clears each input
before sending; password controls retain normal password entry behavior.

This path supports one visible main-frame, same-origin native POST form with
standard account/password/one-time-code fields and one submit control. Stale
controls, GET or new-window submission, image CAPTCHA, QR, iframe/SSO, passkeys
and unconfigured manual login are unsupported. Recording and arbitrary taps are
unavailable during login, while its actual page image remains available.

The discovery Agent is destroyed before private input. Model requests stay
blocked during entry; verified success, used-control cleanup and known-value
checks are required before model execution resumes. These model/data checks do
not gate operator or artifact images. Release clears used input controls but
keeps login paused. Original phase/root deadlines and cancellation still close
the context, and input does not extend that deadline. Locator caching remains
disabled for the human-login flow. Saved credential/session renewal remains a
separate workflow.

### Validation boundary

Local proofs use owned native Chromium pages, synthetic input, deterministic or
stubbed inspection operations and zero live model calls. A local UI bridge uses
real controllers/H2/Collector/browser with test authentication and synthetic run
metadata. The saved edited definition has also been executed by the actual
Graphon process with a local fixture host adapter, including a false business
assertion. This does not prove the production HTTP/auth-filter/host-service
stack, remote Collector routing, real-account/model behavior or arbitrary CAPTCHA.
Local cancellation proofs also cover the actual Graphon driver, production host
adapter, H2 action receipts and Collector/Chromium, including node timeout and a
hung renderer. Synthetic run/profile metadata and semantic-only native actions
make zero model requests. This is not production HTTP/auth-filter or live-model
acceptance, and does not promise an image for every cancellation. Private
Playwright recorder APIs have not been integrated. Playwright remains pinned to
1.56.1; no dependency upgrade
or extra recording browser is introduced. The adapter isolates Chromium/CDP
dependence and must pass native lifecycle, event, locator and credential-field
regressions before either dependency or browser upgrades. No third-party recorder
code or dependency was added; official recorder concepts informed the design.
