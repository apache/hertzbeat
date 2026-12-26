# Linux telemetry acceptance

Use a disposable native Linux machine with the wizard, SDK examples, runtime
manifest and acceptance suite at the same commit. Production deployments
must never be a test target. The local procedure below uses verified
archives and native processes. It does not publish release assets.

## Check the test plan

For local contract checks run these commands from the repository root.

```sh
python3 -B -m unittest discover -v -s e2e/release
python3 -B e2e/release/plan.py critical
python3 -B e2e/release/plan.py full
python3 -B e2e/release/plan.py coverage > /tmp/hertzbeat-telemetry-matrix.json
```

`plan.py` assigns every source, recipe, signal, target and architecture.
Its unexecuted matrix is a test plan. Only `proof.py aggregate` reads the
actual evidence. It checks each job against the native build artifact and
reports missing, mismatched, skipped and incomplete evidence.

For GreptimeDB, the embedded JRE, Contrib and the standalone Linux tools,
`downloads.json` records both the archive checksum and the SHA-256 of the
executable in that archive. When updating a release, check the official
archive digest first, then hash its executable for each supported CPU.
The evidence reader compares the process to this second checksum and
checks SDK and agent versions separately. Reading an archive on another
CPU provides no runtime evidence for that architecture.

## Scope

M, L and T mean metrics, logs and traces. Each active case runs twice with
fresh browser contexts, tokens and service identities. The runs use the
wizard's Linux host (`vm`) guides. Check `uname -m` on the sender, select
its platform in the form, then verify the render request and detection
response. For a single-platform source, check its visible restriction.
The two blank-server cases record the checked platform for each scope.
Missing or mismatched platforms fail the aggregate even if the signal
checks passed. The UI may offer additional deployments.
Docker and Kubernetes require separate tests before any support decision.

The directory and each copied guide must agree with the signal levels for
the selected platform. Django and Flask still advertise metrics and traces
with preview logs. Their auto-instrumentation requires prerelease Python
packages, so even a successful run records all three as compatibility
evidence only. A log promotion or a missing preview signal fails the check.

| Group | Path and exercised operations | Signals | Native Linux runners |
| --- | --- | --- | --- |
| critical | Java starts the packaged Go child. Send HTTP, recover the child, send gRPC, then restart the package | M L T | amd64 and arm64 |
| critical | Host metrics and a local Prometheus endpoint, including an empty and an unreachable scrape target | M | amd64 and arm64 |
| critical | File log delivery, offline append, persisted offsets, no duplicates, permission denial and recovery | L | amd64 and arm64 |
| critical | Reject unsupported platform and deployment combinations during render and detection | control | amd64 and arm64 |
| negative | Browser offline and retry in the original window, no traffic, partial results, incorrect scope or time, revoked token, unreachable endpoint, desktop and narrow directory navigation | control | amd64 and arm64 |
| external | Start from an empty intake configuration. Exercise minimal and full service scope. Run standalone Contrib and direct telemetrygen over HTTP and gRPC | M L T | amd64 and arm64 |
| web | Java JAR and Spring Boot, Node.js and Express, each over HTTP and gRPC | Java M L T, Node M T | amd64 and arm64 |
| application | ASP.NET Core and Go SDK over HTTP and gRPC | M L T | amd64 and arm64, L preview on amd64 |
| php | PHP with PSR-18 and Laravel over HTTP and gRPC | T | amd64 and arm64 |
| python | Django and Flask with upstream prerelease auto-instrumentation | M L T | amd64 and arm64, compatibility only |
| logs | NGINX access logs through Hybrid, Vector archive installation and restart | NGINX L, Vector L | arm64 |
| relay | Syslog, Fluent Bit, Fluentd and a Logstash JVM through a separate Contrib exporter over HTTP and gRPC | L | arm64 |
| ruby, rust, cpp, swift | Compile or run the wizard example with its actual SDK over HTTP | M L T | arm64 |
| swift | Header-free Swift SDK to loopback Contrib with a separate authenticated server exporter | M L T | arm64 |
| ui-signals | Bind monitor history to a dashboard, investigate orders, check time windows, paginate a service map and register an observed service | console | amd64 and arm64 |
| ui-alerts | Investigate a probe alert, edit grouping, inhibition and silence policies and verify a disabled delivery rule | console | amd64 and arm64 |
| ui-settings | Lock and unlock a session, restore locale and load current deep links | console | amd64 and arm64 |
| ui-collector | Verify runtime identity across restart and change file and Prometheus sources on a running collector | console | amd64 and arm64 |
| ui-guides | Configure 95 launcher, application and collector variants. Check relevant fields, invalid inputs, output, download integrity, troubleshooting and an empty detection window. | browser only | amd64 and arm64 |


The runner column describes native execution coverage. The 11 Linux host
recipes with `previewPlatforms` also generate AMD64 guides. The `unsupported`
case verifies both configurations, their precise signal levels, and rejection
of container deployments and unknown architectures for those recipes.
The directory also checks that removed sources cannot be found by name or
alias. The render and detection APIs must reject a removed recipe on both
Linux platforms.
Promoting AMD64 requires its own native tool pins, positive tests and catalog update.
The generic SDK guide, kernel-dependent Go eBPF and non-Linux native installations
receive no promotion from the release matrix. The desktop directory test
also checks both Go eBPF container guides, including the PID namespace
prerequisite, the executable path and the copied instructions. The evidence
explicitly marks kernel attachment as untested. Sending OTLP from a remote
client does not verify a Hybrid deployment on the client's platform.

### Guided onboarding in the 2.0 release check

The full run covers 28 guided Linux VM paths across 27 recipes. Swift direct
and Swift through a separate Collector have different credentials and
different cases. The matrix schedules all 28 on ARM64 and 16 on AMD64.
The Django case uses a standard project and the default `manage.py` entry.
The wizard supplies `DJANGO_SETTINGS_MODULE` before auto-instrumentation.
The runner supplies neither that setting nor `PYTHONPATH`. Python log
collection remains in preview.
`plan.py` derives the guide rows and shards from the same route list. The
critical group includes both the operator-supplied Prometheus endpoint
and the Python 3 target selected in the wizard. The build script also runs the
instrumentation UI tests and the Java guide and intake-profile tests.

The separate `ui-guides` job reads `launch.json`. Its eight browser cases
cover 95 additional choices across 27 recipes, including previews. They
exercise existing scripts, system services, application servers, process
managers, SDK integration, Docker, Compose, Kubernetes and configuration
merges. Each case uses an isolated scope, checks the copied and downloaded
content against the guide, confirms an empty receipt and revokes its token.
Every additional choice must match the launch options in the UI. Each
browser selects its runner's actual platform, including for preview
templates. Only a live sender on the selected native CPU can qualify it.
The job contributes no signal or platform support claims.

On each native Linux runner, 16 of these 95 choices also exercise
`systemd-analyze verify` per round. They cover 12 system services, two
PHP-FPM pools and two Apache deployments. The test uses the copied drop-in
in an isolated filesystem and checks which unit and `EnvironmentFile`
the parser loaded. It also verifies the file permissions in the instructions
and the variables passed to PHP. Each `*-unit.json` records the runner
architecture, parser version and executable digest, copied block digests,
`verification: offline` and `started: false`. A missing or incompatible
native parser records `unavailable` and fails the case.

Live systemd restart evidence is separate. It requires a running system
manager in an isolated Linux guest, the application's own service and
the guide's drop-in. Verify two successful invocations with different
systemd invocation IDs, process IDs and trace IDs. Check the same program
digest and service identity across both launches. Each signal must match
the operation in GreptimeDB and Explore within its own detection window.
Record the guest architecture and transport with the result. The Actions
parser check starts no services and cannot establish this coverage.

The Java JAR, Spring Boot, Node.js, Express, ASP.NET Core, PHP and Laravel
HTTP cases prepare a warehouse application from repository fixtures in its
own directory. The browser first selects the example and runs it in a fresh
directory. It then selects **Use my application** and enters the warehouse
entry path. This guide must omit all example files and commands. The two
programs must have different digests and the same runtime, agent and resolved
dependency versions. Each has its own source and build record. A project
may have a different lock file from the example.

The trace inspector must show the exact successful order span. The example
requests `/orders/<tag>` and the warehouse program requests
`/warehouse/orders/<tag>` with the same service scope. Each launch needs
its own receipt window and trace ID. The release check matches each path
and HTTP 200 status to that span in GreptimeDB.

The Java JAR, Node.js, Express, ASP.NET Core, Django, Flask, PHP and
Laravel HTTP cases also switch to a saved startup script. The separate
Spring Boot script case first uses a wrapper that changes directory
and preserves JVM options. In each case the browser edits the launch
selection and enters a relative script path. The generated commands create
a private environment file. The editor fixture pastes the copied settings
verbatim. A new process runs the displayed script with no inherited exporter
settings. The gate compares the saved business program, its installed
dependencies and lock files with the preceding direct launch. Each launch
must produce a distinct trace and every expected
signal must match in both GreptimeDB and Explore.

The Django application is a real `manage.py` project. The operator enters
`checkout.settings` in the guide. The test passes neither `PYTHONPATH` nor
`DJANGO_SETTINGS_MODULE` to the client. The selected guide supplies the
settings module and Python launch prefix. Both Python cases run the copied
installer against the isolated environment prepared from the pinned package
list and verify dependencies with `python -m pip check`.

The directory tests cover the catalog separately. At 1440 px they open each
source and host template, including previews, and check the transport,
active fields, examples, copied blocks and downloaded files against the
render response. At 390 px they check the progression, search and keyboard
navigation. These template checks provide no runtime or architecture
qualification. Use the per-signal results of the guided cases for that.

The Java gRPC case uses the product's dark-theme switch. The HTTP case
keeps the default theme. The Hybrid file case starts from an empty sample
created by the copied command alongside a file with existing content. It
checks that only the first short line is added, then verifies exactly one
copy of each line written before, during and after the Collector restart.
The permission case selects application logs in the browser, checks that both
sample commands disappear and runs the copied preflight in a directory with
mode `0500`. It expects `OK (read only)`, a genuine permission error for an
unreadable file, exactly one new record from a readable sibling and no sample
file. Each JVM start records the digest of the checks copied from the page.

The live Hybrid cases also open the existing-collector flow. The file
case adds a second profile to the same installation. Host metrics, OTLP,
Prometheus and NGINX each start with a working file receiver. The browser
reuses the destination and token, downloads the new fragment and copies
the environment and preflight commands. The gate verifies the merged file,
the new JVM and Go child, new samples in GreptimeDB and Explore, and the
original stream across downtime without duplicates. The file and NGINX
cases reject conflicting shared resource attributes. The host case
also protects an active host service name. OTLP keeps the existing
listeners and defaults while testing a distinct incoming service scope.
Prometheus uses the target instance, preserving the old file instance.
The preflight checks the Java runtime selected by the packaged launcher.
The Collector requires Java 25 or newer, independently of the application JVM.
The existing Collector runs the copied startup commands under plain Bash. The
test checks that an incompatible scope or listener stops that script
before startup without relying on a test-provided `set -e`. The generated
`otel.env` may contain Bash checks and cannot be a systemd `EnvironmentFile`.

For Contrib, Vector, Fluent Bit, Fluentd, Logstash and Syslog, the tests
run an existing sender before the change and restart it with the merged
configuration. They require both the original output and new delivery
through the selected exporter. Syslog uses a private journal socket in
the disposable mount namespace. The case fails if it cannot verify the
isolation before launching rsyslogd or invoking the copied logger command.

For every authenticated merge, the tests run the copied Bash commands
with a missing file, an empty file and a failed load after a partial
export. In each case a launcher must stop before starting the process.
An interactive shell must remain open without the old or partial token.
The successful run gets its credential only from the copied export.

Each guided case opens the catalog, configures a real service and destination
in the browser, refreshes the list and checks the sender and downstream
receiver. The operator copies the selected endpoint with the keyboard.
The copied address, the confirmation step and the generated target must
agree for the selected protocol. An intentionally unreachable endpoint
must be saved and visible before testing the no-data path.
The case inspects the preparation and send instructions, checks the
source-specific help and copies the blocks. The checks compare file names and
digests against the browser copy. Operators enter application paths, manager
addresses, file and scrape settings in the form. Test code must not repair
the YAML, change a listener, append launch flags or replace an application
example. Install inputs and build dependencies are staged before network
isolation. This verifies pinned tools and local execution, not public registry
availability. Use the wizard's `go install` from an empty directory with a
local module cache and verify the generator module checksum. The Node and
PHP examples run npm and Composer in fresh projects. PHP uses a successful
order URL and its exact span in the trace inspector. A matching service
name in a Composer path cannot satisfy this check. CI compiles the pinned
PECL sources in isolation. The runner binds a private CLI configuration at
PHP's default path in the isolated mount namespace. The application enables
the extensions with the copied INI fragment. The warehouse CLI program
uses its own loopback worker and Laravel uses its own kernel. Only the
standalone PHP example uses the peer from the example guide.
The Contrib and Vector guides install
their own executables in empty directories.
Download each complete configuration or example file in the browser, check
its name and compare every byte with the clipboard. The sender consumes
the downloaded content. A download button on a credential or append-only
fragment, a missing file, or a mismatched digest fails the case.
The guide checks the confirmation controls beside the disabled signal check,
saves a masked screenshot on the narrow viewport and verifies the clipboard
against the issued token in memory. The anonymous Swift hop must not have
this control. The Contrib hop carries the upstream credential. The download cache accepts only
the expected release URL and the checks compare the installed executable to
the native process. Each managed guide must show the exact archive name
in the build record. Offline downloads of Java and .NET assets come from
the pinned cache. The checks compare the .NET URL and native archive digest.
The JVM reads the copied YAML and the same shell receives the unmodified
exports and startup command. No address-family or OTLP binding override is
passed to the JVM. The 120-second receipt starts after preparation. Use the same
identity, window and marker to compare the receipt, GreptimeDB and Explore.

A single metric can open directly when it matches the receipt. With multiple
metrics, select a named entry in the scoped Explore catalog and capture the
selection. Never append a missing query to the link. Check logical CPU count
and memory bytes separately before and after restarting the packaged Collector.
For an empty check, wait for the final server response at or beyond the
deadline and confirm the UI still offers no Explore link.
When only logs and traces have arrived, keep the trace link in view through a
live poll before clicking. Match the popup's initial navigation and API query
to the exact receipt at that instant. Check both SQL windows for the same
sample. The service, start time and pending metric must stay unchanged.

`matrix.json` includes `guides` with each CPU's expected signals, cases and
result. `matrix.md` shows the same paths above the case table. A missing
protocol, recovery check, probe or second round blocks the affected path.
A critical PR run leaves other in-scope paths marked `not-run`.
`preview-not-run` identifies a guide without a native sender job on this CPU.
It remains outside the promotion count. Unsupported deployments and
preview-only evidence cannot confer support.

## Verify the installed console

The full plan runs 15 console scenarios across four groups. Each case gets
two independent rounds with distinct test IDs. `services.inventory` checks
all Playwright tags before selection. `proof.validate_operation` requires
the corresponding screenshots and recorded identities. These scenarios
provide no SDK support claims. The critical plan stays unchanged.

- `ui-signals` checks three monitor metrics after saving and reloading a
  dashboard. A checkout workload verifies raw values and IDs across signals.
  Clearing HTTP status must keep the checkout service and its matching
  spans. A separate batch sends 26 callers to cross a service-map page
  boundary. The first caller starts before the selected time window.
  Other cases verify daylight-saving transitions and the service scope
  before and after resource registration.
- `ui-alerts` follows a loopback failure through investigation, acknowledgement
  and resolution. Policy and notification operations use disabled test
  records. The delivery case deletes its rule before its dependencies.
- `ui-settings` runs only on the disposable instance. It checks session
  lock, logout, locale restoration and direct loads of the wizard,
  notification tabs and all three signals.
- `ui-collector` matches a stopped and restarted collector to its registration,
  verifies that a disabled gateway stays unavailable and checks live source
  revisions against process IDs, persisted data and browser readback.

## Reproduce one complete group

Use a disposable native Ubuntu 24.04 machine, a fresh Git checkout, Node
22.24.0 and pnpm 10.9.0. Preparation downloads public packages and installs
test dependencies on the machine. Network and mount namespaces need
passwordless sudo. Use a non-root account. Leave enough temporary space for
the Maven and Go caches, the browser and the selected client. Set `arch`
to the actual host architecture. Keep the temporary directory private and
outside the checkout.

```bash
set -euo pipefail
umask 077
arch=arm64
group=critical
sha=$(git rev-parse HEAD)
root=$(mktemp -d)
run="local-$arch-$group-$(date +%s)"
export PLAYWRIGHT_BROWSERS_PATH="$root/browsers"
mkdir "$root/build" "$root/test"
bash e2e/release/build.sh "$root/build" "$arch" "$sha"
cp -a "$root/build/output" "$root/test/input"
bash e2e/release/prepare.sh "$root/test" "$arch" "$sha" "$group"
outcome=failure
bash e2e/release/isolate.sh "$root/test" "$arch" "$group" "$run" && outcome=success
python3 -B e2e/release/proof.py collect "$root/test" "$arch" "$group" "$sha" "$run" "$outcome"
```

Reuse `build/output` only within that candidate and architecture. Each group
needs its own fresh test directory and run ID. A filtered case list after
the run ID is useful for debugging but cannot satisfy the full group's
evidence check.

## Evidence and isolation

* The lock uses [Go 1.27.5](https://go.dev/dl/),
  [Core 0.167.0](https://github.com/open-telemetry/opentelemetry-collector/releases/tag/v0.167.0)
  with stable modules 1.73.0, [Contrib 0.167.0](https://github.com/open-telemetry/opentelemetry-collector-contrib/releases/tag/v0.167.0)
  and [GreptimeDB 1.3.2](https://github.com/GreptimeTeam/greptimedb/releases/tag/v1.3.2).
  Review `downloads.json`, client dependencies, the wizard templates and
  `versions.py` together when bumping a version. A checksum or build stamp
  mismatch fails the job.
* The test namespace exposes only loopback. Java, its Go child, local
  senders and the browser share that namespace. No listener overrides are
  needed. A private log mount supplies the actual paths used by the guides.
  Each job boots its own server, metadata store and GreptimeDB. It rejects
  escaped origins and surviving test tokens.
* The browser compares generated blocks and clipboard contents. Preparation
  caches public installation inputs before isolation. Inside the namespace,
  tests validate the copied commands, use the copied configuration and run
  the real tools. Each positive result requires a scoped receipt, matching
  rows from GreptimeDB, a click into Explore and the same data in the
  resulting query and rendered page. The runtime checks include the actual
  parent PID and four binary digests from the build, archive, installation
  and running executable.
* The build output contains the two assemblies and fresh runtime. Evidence
  includes version and digest records, case results, typed diagnostics,
  scoped SQL records, Explore query details, response hashes and masked
  screenshots. Keep raw local directories private. They can contain
  transient test credentials.
* Open `matrix.md` for case results, `matrix.csv` for source and signal
  coverage and `matrix.json` for machine-readable details. A successful
  critical run establishes only its own scope. A release decision requires
  complete full-run evidence for the specific platform, deployment,
  transport and signal. A compatibility pass alone never changes the UI.
