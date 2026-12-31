# Application Instrumentation API

HertzBeat exposes one public application-instrumentation route family. The
paths are unversioned; internal implementation package names are not alternate
API surfaces. Every response uses the ordinary HertzBeat `Message<T>` envelope.

## Public endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/instrumentation/catalog` | Discover source groups, sources, and selectable recipes |
| `GET` | `/api/instrumentation/intake-profiles` | Discover non-secret OTLP intake destinations and transport requirements |
| `POST` | `/api/instrumentation/render` | Render structured onboarding blocks for a recipe and intake profile |
| `POST` | `/api/instrumentation/detect` | Detect scoped Metrics, Logs, and Traces reception |

There are no public path-version aliases. Clients must not prepend a version
segment or construct paths from implementation class or package names.

## Authorization

Catalog and intake-profile discovery are available to `admin`, `user`, and
`guest` roles. Rendering and detection require `admin` or `user`. Shipped
Sureness configurations enumerate the four paths explicitly so authorization
does not imply a second route family.

## Wire compatibility

The `schemaVersion` field guards the payload format. Use version 2 on the
public routes above. In 2.0 the wizard accepts Linux targets only. Discover
`linux_arm64` and `linux_amd64` on each recipe. Use `vm` for a Linux host or
choose an advertised Linux container deployment (`docker` or `kubernetes`).
The optional `previewPlatforms` list identifies targets with a guide awaiting
native verification. On these targets the renderer marks every offered signal
as preview and leaves unavailable signals unsupported. A recipe that has a
preview platform also returns conservative signal levels when a non-application
request omits the platform. Applications require an explicit platform.
Refresh a saved selection against the current catalog. An obsolete platform,
a wildcard or a deployment outside the recipe's list fails with
`instrumentation_v2_selection_invalid`. Check the message code even when the
transport returns HTTP 200.

- Catalog data contains `schemaVersion`, `groups`, `sources`, and `recipes`.
- Intake-profile discovery returns explicit non-secret destinations,
  transports, authentication requirements, and availability state.
- Render requests require the selected `sourceKind` and `recipeId` from
  the catalog, the intake profile and the service identity. An application
  selection also specifies the environment and platform. Language, framework
  and method alone cannot identify a recipe. Responses contain structured
  blocks and declared secret placeholders. They never return token values.
- Detection requests carry the same selection and identity scope. Omit
  `startedAt` to open a window. For polls and retries, send the returned
  `context.startedAt` unchanged. Responses distinguish `waiting`, `received`, `unsupported`,
  `unavailable`, and `error`, and return bounded polling and typed query-jump
  context.

Clients should consume server-provided catalog choices and intake profiles
rather than inventing endpoints, package coordinates, health states, or signal
support. Unknown or unavailable data must remain distinguishable from healthy
or zero-valued data.

### Installation inputs

`setup` belongs only to the render request. Select a `transport` offered by
the profile and recipe (`http_protobuf` or `grpc`). The service identity and
profile stay independent of the command used to start a process. For example,
this fragment configures a Prometheus scrape on the Collector host.

```json
{
  "setup": {
    "transport": "http_protobuf",
    "hybrid": {
      "identity": "shop-edge",
      "managerHost": "manager.example.org",
      "managerPort": 1158,
      "intervalSeconds": 10,
      "timeoutSeconds": 3,
      "metricsUrl": "http://127.0.0.1:19512/metrics"
    }
  }
}
```

| Selection | Render fields |
| --- | --- |
| New Hybrid Collector | `setup.hybrid` with a unique Collector `identity`, `managerHost` (DNS name or IPv4), `managerPort` and optional advertised IPv4 `collectorIp` |
| Existing Hybrid Collector | Set `setup.launch.mode` to `merge`. Supply `setup.hybrid` with just the source-specific fields, or `{}` for OTLP. Omit all four registration fields so the existing Collector keeps its identity. |
| Host metrics and Prometheus | Add `intervalSeconds` from 10 to 300 |
| Prometheus | Add `metricsUrl` and `timeoutSeconds` from 1 to 60, up to the interval. An existing endpoint never starts a local server. |
| File logs | Add `pathProfile` and an absolute `logPath` under a subdirectory of `/var/log`, such as `/var/log/orders/*.log` |
| NGINX | An optional `requestUrl` selects a safe test endpoint for the local request |
| Python | `setup.entrypoint` selects a project-relative `.py` file. Flask defaults to `app.py`. Django defaults to `manage.py` with the local development command `runserver --noreload`. A custom Python script must start the service itself. |
| Django | Every deployment requires `setup.djangoSettingsModule`. Use the dotted import name from the deployed launcher, `manage.py` or `wsgi.py`, such as `orders.settings.production`. The guide sets `DJANGO_SETTINGS_MODULE` before auto-instrumentation imports Django. For a nested `manage.py`, the command or image uses its parent directory. Other recipes reject this field. |
| Go eBPF preview | `setup.entrypoint` must be the absolute Linux path of the target executable as seen by the instrumentation process. This trace-only preview requires kernel support and approval to access the target. |
| Java, Node.js, .NET or PHP | `setup.entrypoint` names a relative file ending in `.jar`, `.js` or `.cjs`, `.dll` or `.php` respectively |

Keep secrets out of setup fields. URLs accept HTTP or HTTPS without credentials,
queries or fragments. Only run generated commands for trusted hosts and test
URLs safe to request. Commands run on the operator's host. The render API does
not fetch the URL or install a package.

For a new packaged Hybrid Collector, use the deployment secret store to supply
the Manager's `COMMON_SECRET` (16, 24 or 32 UTF-8 bytes) in the startup
environment. If the Manager uses `CLUSTER_AUTH_ACTIVE_SECRET`, supply the same
independent signing key (at least 32 UTF-8 bytes) and matching key ID.
Keep the existing installation keys when adding a receiver. The local
preflight checks the exported lengths for a fresh package. Only a successful
connection confirms a matching installation. Keep installation keys out of
the wizard, the render request and the OTLP token field.

### Launching an existing application or collector

Choose how the application normally starts. Omit `setup.launch` for a direct
command, a standalone SDK example or a new collector. For an existing Spring
Boot script on a Linux host, use the project-relative path of the script.

```json
{
  "setup": {
    "transport": "http_protobuf",
    "launch": { "mode": "script", "target": "bin/run-orders.sh" }
  }
}
```

Save the rendered exporter settings as the account that runs the script.
The generated directory includes a short fingerprint of the exporter template,
so two instances with different identities can share a Linux account. The
template contains a placeholder for the token. Rotating only the token keeps
the path stable. If you change the service attributes, intake or file format,
save the new file and update the matching loader in the startup script.
Insert the generated load block before the script starts the JVM. Keep the
existing working directory, JVM options and JAR arguments. Each invocation
loads the private file and uses an absolute agent path. An `export` in an
interactive shell is inherited by its child processes. A fresh login or a
service supervisor has its own environment. Copy the whole block, including
any `unset` lines. These clear a previous guide's resource attributes when
you leave them blank and its OTLP headers when you switch to an anonymous
receiver.

Use a dedicated shell or service for this single destination. The shell
block, systemd drop-in and PM2 setup clear inherited endpoint, protocol and
header overrides for traces, metrics and logs. Check startup options, code,
images and deployment settings first. For example, an existing
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` can take precedence over the shared
destination and receive the new token. Container environment files use
literal `KEY=value` lines and cannot remove inherited settings. If you route
signals to different destinations, review each endpoint and its credentials
before continuing.

Use only modes offered for the selected recipe and deployment. The render
request accepts `setup.entrypoint` alongside a launch mode for Docker, Compose
and the host examples listed below.
Keep `launch.namespace` and `launch.container` exclusive to Kubernetes.

| `setup.launch.mode` | `setup.launch.target` and related fields |
| --- | --- |
| `sample` | Use `vm` and omit the target. Set `setup.entrypoint` to `checkout.jar` for Java or Spring Boot, `checkout.js` for Node.js or Express, `orders.php` for PHP or Laravel, or `Application.dll` for ASP.NET Core. For the local Python Prometheus exporter, omit the entry point and set `setup.hybrid.metricsUrl` to `http://127.0.0.1:19512/metrics`. |
| `script`, `systemd` | Relative startup script path or full unit name ending in `.service` |
| `tomcat`, `jboss` | Absolute server home containing the startup files under `bin/` |
| `npm`, `pm2` | Package script name or a single PM2 process name |
| `flask`, `gunicorn` | Importable module and callable such as `orders.wsgi:application` |
| `fpm`, `apache` | Canonical PHP-FPM or Apache unit name ending in `.service`, dedicated to this site |
| `artisan`, `queue`, `integrate` | Omit the target for Laravel commands and existing SDK integrations |
| `docker`, `compose` | Docker image reference or Compose service name |
| `kubernetes` | Deployment name, with the Kubernetes namespace and container name in `launch.namespace` and `launch.container` |
| `merge` | Existing input ID for Vector, matching tag for Fluent Bit or syslog, otherwise omit the target |

Run the Node.js install and setup commands in the project directory containing
`package.json` and the local instrumentation package. For an existing script,
npm or PM2, setup saves the absolute preload path in `node.preload` next to
`otel.env`. The launcher reads it on startup, even from a different working
directory. For systemd, setup writes the preload option to `node.env`.
Repeat setup after moving the project or reinstalling dependencies. Merge
existing `NODE_OPTIONS` and restart only the selected process. PM2 requires
Node.js 20.12 or later and a CommonJS ecosystem file.
The Node.js and Express examples read the W3C `traceparent` header on a
loopback request. If the example reports missing trace context, check the
`--require` preload and `OTEL_SDK_DISABLED`. Keep `tracecontext` in
`OTEL_PROPAGATORS` alongside any propagators your application needs.

PHP-FPM pools and Apache virtual hosts can inherit the same parent environment.
Use a separate systemd unit per site. From the site's Composer directory,
verify the canonical unit name and type it when prompted on first setup.
The commands check the site and configuration before editing or restarting
the unit. On a conflict, check the project directory, service identity and
receiver. Keep the previous site's files intact and use a dedicated unit.

## Choosing a Linux guide

Use **Choose source** to search by language, framework or tool. Select the
framework and deployment when the source offers a choice. A single recipe
opens **Source settings** directly. Enter the service name that should
appear in Explore. Set the namespace, environment and instance when they
identify your workload. **Destination & access** shows where the data
will go and which protocols that receiver accepts. **Send & verify** uses
the current settings to build the instructions and check for new data.

On the Linux machine that runs the sender or collector, run `uname -m`.
Select AMD64 for `x86_64` and ARM64 for `aarch64`.
The browser and server may be on different architectures.
When installing a collector, select
the receiver it should forward to. A previously registered collector can
be a downstream receiver. Read the full route to distinguish it from the
collector you are installing. After changing public endpoints, refresh
the list. Copy the address for the selected protocol and verify it from
the sending host. A loopback address only reaches a receiver in the
sender's network namespace. For another host or a separate container,
configure a reachable address before generating a token. A saved setting confirms the configuration was stored.
Check the address again before generating a token, then send data and
verify each signal to confirm delivery.

When merging a new source into a running collector, save the environment
file and its matching loader together. The generated path distinguishes
the service, recipe, identity fields and receiver profile. Token rotation
alone keeps the path stable. Hybrid sources share resource attributes.
If an existing namespace or environment conflicts with the form, including
when you left the field empty, the generated script stops. Copy the value
from the existing collector, regenerate and repeat the preflight.

For an upstream application feeding an OpenTelemetry Collector, compare
the displayed resource fields with the values leaving the last processor.
The wizard cannot set attributes in a running application. A blank
namespace or environment matches an absent attribute. Use an endpoint
filter only when your application actually emits the matching route.

For an existing app, enter its actual entry point under **Use my application**.
For a host guide that offers **Run the example first**, select it before
generating the guide. Start in an empty private directory. When you select
**Use my application**, the guide omits the sample sources and build steps
even if your application's file name matches the example. The Java example
builds `checkout.jar` and makes one request that produces a log, a trace and
a request count. Switching back to your application restores its entry point.

Quick start and standalone application or SDK examples label the receipt
as demo data. A link from that receipt identifies the demo in Explore
without adding a filter to the signal query. The receipt offers no service
registration action. To verify your own service, select its real launch
method, start a new check and send fresh traffic from the application.

For SDKs that offer **Add the SDK to an existing project**, keep your
application entry point. Merge the dependencies and instrument a function
you can call on demand. For C++, enter the target from `add_executable` in
`CMakeLists.txt`, include the generated header and add the operation inside
the function. If a separate library compiles the function, uncomment the
last link instruction and replace `stock` with the library target name.
Rebuild the executable and call the function.

The Swift project reads the HTTP endpoint and optional headers at startup.
To move the same binary between a direct receiver and an anonymous Collector,
replace the entire exporter configuration, update the loader path if it
changed and restart the process. Check the Collector's upstream credentials
separately.

For Docker and Compose, finish the build or pull before starting the
two-minute check. Keep the credential file outside the build context.
**Existing Kubernetes Deployment** assumes the image is already instrumented.
Check the cluster context, namespace and target container. The commands
check for missing values, run a server-side dry run against the Deployment,
apply a Secret and update the selected container. Resolve any field ownership
conflicts in the workload configuration before retrying. A separate field
manager for each container removes only the references this guide previously
managed when the new configuration has fewer keys. The Secret name includes
the Deployment, container and a fingerprint of the exporter template before
token substitution. Changing the scope, endpoint or keys creates a new Secret.
Retain earlier Secrets while a running replica or rollback can use them.
Rotating only the token updates the same Secret and triggers a rolling restart.
Check application
startup logs before sending a request. A Django project using SQLite needs
access to its database directory. Laravel needs write access to
`bootstrap/cache` when generating the package manifest.

Prepare the files under the names shown on the page. For plain text files,
use **Download file** or
copy the contents. Move nested files into their displayed directories.
Blocks that contain a credential and fragments to append to an existing
PHP configuration are excluded from file downloads. If you generated a token,
save it in a private credential store and confirm next to the signal check.
On a narrow screen use **Go to signal check** to find these controls.
Copy one block at a time and follow its shell or
file label. Keep environment exports in the same shell as the process that
needs them. Treat the filled clipboard as a secret. Never paste credentials
in a support ticket.

Start the signal check after installation and compilation. Immediately run
the send step or issue a new application request. For an automatic source
leave the Collector running through the next sampling interval. Follow each
received signal into Explore. If one is missing, open the troubleshooting
section for that source before trying again.

For a persistent install, repeat the check after a restart from the normal
launcher. Use a fresh terminal for a script. Trigger a new request or append
a new log line after starting the check. Confirm the service, namespace,
environment and time window in Explore. If the first run worked and the
second did not, check the service account's read access, the file loaded by
the launcher and whether the running process was restarted after the edit.
Avoid printing token values while diagnosing the process.

The catalog summarizes the best verified signal set. Read the rendered
guide's `signals` for the chosen deployment and check the component versions.
A source can have both supported and preview methods. An unavailable source
has no runnable guide.

### Java-managed Hybrid Collector

Use the exact HertzBeat Collector distribution shown for the host architecture.
Verify the signature or checksum from the release channel and extract it in an
empty directory. For an unreleased build, obtain the matching Collector from
the administrator who supplied the server. Enter
the Collector name and the manager's registration host and port in the form.
This port is distinct from the web UI and intake ports. Save `wizard.yml`
in the extracted distribution directory. Copy the environment block and run
the startup command from that directory. It passes the absolute YAML path
in `SPRING_CONFIG_ADDITIONAL_LOCATION` to `bash bin/startup.sh`. A service using a different
working directory can set `HERTZBEAT_HOME` to the distribution root.
The Java process starts and supervises the packaged
[Go runtime](../hertzbeat-otel-runtime/README.md). The current build uses Go
1.27.5 with Collector Core and Contrib 0.167.0. The OTLP receiver follows
the Core module version 1.73.0.

- Send OTLP/gRPC to `127.0.0.1:4317` or OTLP/HTTP protobuf to
  `http://127.0.0.1:4318` from the **same network namespace** as the
  Collector. For containers this requires a shared namespace, for example a
  sidecar in the same pod. A different host, a separate Docker bridge
  container or a different pod has its own loopback address. Keep the
  upstream bearer token on the Collector. The managed export uses OTLP/HTTP.
- Enable host metrics with the host recipe. The other recipes explicitly
  disable them so that host data cannot satisfy the forwarding check.
  Host visibility depends on the Collector's filesystem and namespaces.
- For Prometheus, supply the metrics URL, interval and timeout in the
  marked fields. Entering an existing URL generates only the scrape setup,
  including when it matches the local example. To try the local target,
  select the Python 3 sample on the page (`setup.launch.mode` is `sample`),
  run the Python 3 example in a separate shell on the Collector host and
  stop it after the check. Use the scrape target's instance identity when
  specifying one. A failed scrape or a successful scrape containing only scrape
  diagnostics keeps the check waiting. Look for an application metric.
- For file logs, supply the approved directory and path profile, grant the
  service read access and persist its checkpoint directory across restarts.
  For a safe test in a writable directory, use the suggested `*.log` path
  and run the checks from the extracted Collector directory. After the checks
  print `OK`, create the empty sample file and start the Collector. Run the
  guide's checkpoint command as the Collector account until the timestamp
  advances twice. Then start the signal check and append the generated line
  once. If you see `OK (read only)`,
  select **Use application logs and skip sample writes**. Start the Collector
  and confirm the checkpoint is advancing before starting the signal check.
  Then have the application append a new line to a
  matching file. A single-file path always uses this procedure. The Collector
  needs read access to the logs and write access to its own checkpoint directory.
  The first read starts at the end of an existing file. See the [log source profiles](../hertzbeat-otel-runtime/config/log-sources/README.md)
  for timestamp and record ID handling.
- For NGINX on a Linux host, make `/var/log/nginx/access.log`
  readable by the Collector service. Wait for the checkpoint timestamp to
  advance twice, as for file logs. Send a fresh request with a unique
  path after starting the check. This file profile excludes `error.log`
  and rotated files. It supplies logs only.

### External senders and tools

The following processes run separately from the managed runtime. The pinned
Vector, Logstash, Fluent Bit, Fluentd and Syslog guides target
Linux hosts. Like the NGINX profile, these guides have native ARM64 evidence
and remain in preview on AMD64. The Vector and Contrib installers use
`uname` locally to select a pinned archive and verify its SHA-256.

The standalone Collector and the four log forwarding guides install
OpenTelemetry Collector Contrib 0.167.0 in the working directory. Run the
first block with Bash, curl, tar and sha256sum in an empty directory. It
checks the native archive before extracting `.hertzbeat-contrib/otelcol-contrib`.
Keep that directory open for the configuration and launch blocks.
Use separate terminals for the sender and the upstream credential.

- **Vector 0.64.0** exports logs over HTTP. Use glibc, curl, tar, sha256sum
  and `/usr/bin/python3`. The installer verifies the upstream archive. The
  secret provider reads the environment at runtime. Keep the private working
  directory, `.hertzbeat-vector/state` and the input file across restarts.
  The [upstream OTLP sink](https://vector.dev/docs/reference/configuration/sinks/opentelemetry/)
  is beta. A normal restart with the same file does not establish delivery
  guarantees for rotation, truncation or a crash.
- **Logstash 9.6.0** sends JSON lines to `127.0.0.1:2256` on a separate
  OpenTelemetry Collector Contrib 0.167.0 in the same network namespace.
  Start Contrib first, with its own metrics port 8888 available and the
  bearer token in its environment. Start Logstash with the bundled JVM in a
  second shell and enter a line on standard input. The bridge exports logs
  over HTTP or gRPC. The loopback TCP connection is plaintext.
- **Fluent Bit 5.2.2** and **Fluentd 1.20.1** tail the sample file.
  On Ubuntu 24.04 ARM64, the release check uses the standard
  [fluent-package 6.1.1](https://www.fluentd.org/blog/fluent-package-v6.1.1-has-been-released)
  build `6.1.1-1`. Run `fluentd --version` to confirm `fluentd 1.20.1`.
  Run the separate Contrib 0.167.0 configuration first. Its Forward
  receiver listens on `127.0.0.1:24224`. Use one receiver at a time.
  Keep `fluent-bit-offset.db` or `fluentd.pos` and the Fluentd buffer
  in a persistent writable directory. Keep
  `retain_metadata_in_forward_mode: false` in Fluent Bit so the receiver
  can decode its records.
- **Syslog** uses RFC 5424 over TCP to the separate Contrib receiver at
  `127.0.0.1:15514`. Send a unique line with `logger`. All three sources
  export logs from Contrib over OTLP/HTTP or gRPC. The plaintext sender
  and receiver must share the network namespace.
- Select `opentelemetry_collector` for a standalone Contrib process. Save the
  complete configuration and try the local probes in the same network
  namespace. Use a free pair of listener ports by stopping any other test
  Collector first. Review existing pipelines before merging changes to them.
- Quick start sends demo data. telemetrygen 0.167.0 sends a metric, a log and
  a trace to the selected receiver. Use a distinct service name. Check the
  matching records in Explore, then select your application or collector
  to verify its own signals. Cleanup removes the local demo tool and leaves
  received data in storage.

### Application signal coverage

Use HTTP/protobuf or gRPC, exercise the application and allow time for
the exporter to flush. A successful installation is insufficient to verify
that the service is receiving data.

- Java JARs and Spring Boot use the Java agent 2.34.0 for all three signals.
  Verify the downloaded JAR against the guide's SHA-256 before startup.
- Node.js and Express use API 1.10.0 and auto-instrumentations 0.84.1 for
  metrics and traces.
- PHP and Laravel automatic instrumentation supplies traces. Install
  the OpenTelemetry extension 1.5.0, SDK 1.19.0 and exporter 1.7.0.
  Use PHP CLI and Composer with `unzip` or the ZIP extension. Use `php --ini`
  before editing the CLI settings and check each extension with `php --ri`.
  Enable the `tbachert/spi` Composer plugin in the application so the
  hooks are registered. Use PSR-18 instrumentation 1.5.0 or Laravel
  instrumentation 1.12.0. New examples use Guzzle 8.8.1 and Laravel 13.48.0.
  For gRPC install the gRPC extension and `grpc/grpc` 1.86.1 and
  `open-telemetry/transport-grpc` 1.4.0. This extension fails to compile
  with PHP 8.6.0 at `XtOffsetOf` in `channel_credentials.h`. On that runtime,
  select HTTP/protobuf and regenerate the instructions before installing.
  Restart PHP after installing extensions.
- ASP.NET Core uses .NET automatic instrumentation 1.20.0 on glibc Linux.
  Install curl, sha256sum and Python 3. The Bash block selects the native
  archive, checks its SHA-256 and extracts it under `~/.otel-dotnet-auto`.
  It leaves existing installations in place. Check the installed version
  before continuing. Use the same user and shell to start the application.
  Keep the host running through the export interval.
- Go uses SDK 1.48.0 and autoexport 0.73.0. Register the logger provider
  through `otel.SetLoggerProvider` and shut down all three providers.
- Django and Flask use the pinned OpenTelemetry distribution 0.64b0 and
  SDK 1.43.0. Both the distribution and the 0.64b0 logging instrumentation
  are prereleases. Logs stay in preview on every Linux target, including
  ARM64 hosts. A successful test of this pinned combination records compatibility.

The ASP.NET Core and Go guides distinguish host logs on Linux ARM64
from preview logs on AMD64 and in containers. Check the
[Linux acceptance matrix](../e2e/release/README.md) for the tested
transport and deployment. A platform appearing in the catalog does not
establish verification on that CPU.

The dedicated SDK guides below target **Linux hosts with OTLP/HTTP
protobuf**. The table records ARM64 results. AMD64 is in preview pending
native runs. These guides install dependencies in the application. Keep lockfiles and
follow the versioned sample. Each sample reads its own source file and prints
the byte count and trace ID. For three-signal samples compare the
`checkout_source_size` metric, the read log and the `checkout-<service>` span.
Only the specified integration and signals have been verified. Upstream API
maturity and other framework integrations can differ.

| Guide | Runtime and SDK | Verified signals and prerequisites |
| --- | --- | --- |
| Ruby | Ruby 4.0.10, SDK 1.14.0 | All three. Pin the separate log and metric gems. Both APIs are in development upstream. |
| Rust | Rust 1.100.1, SDK 0.33.1 | All three. Keep `Cargo.lock`. The upstream trace API is beta. |
| C++ | C++17, SDK 1.30.0 | All three. Install the SDK with OTLP/HTTP, libcurl and Protobuf. Use CMake 3.20 or later. |
| Swift | Swift 6.4.3, SDK 2.6.0 | All three. Use SwiftPM and retain `Package.resolved`. Log and metric APIs are in development upstream. |
| Elixir | Elixir 1.20.5, OTP 29.2, SDK 1.7.0, exporter 1.11.0 | Traces only. Use Hex and Rebar3. Preserve the literal space in the bearer header. |

**Generic OTLP (instrumented applications)** is a preview for applications
that already have a working SDK and OTLP exporter. Apply the environment
variables in the application process, restart it and generate a new event.
The guide assumes your code already emits the signals you want to check.
Go eBPF 0.25.0 also remains preview for traces. It needs a compatible privileged
Linux environment, kernel support, permission to instrument the target
process and synchronized clocks. Review the
[upstream maintenance notice](https://github.com/open-telemetry/opentelemetry-go-instrumentation/blob/v0.25.0/README.md)
and the [compatibility list](https://github.com/open-telemetry/opentelemetry-go-instrumentation/blob/v0.25.0/COMPATIBILITY.md)
before trying it. The [upstream build](https://github.com/open-telemetry/opentelemetry-go-instrumentation/blob/v0.25.0/CONTRIBUTING.md)
needs Git, Go, make, GCC, Clang, LLVM and libbpf headers on Linux.
Run the foreground command from the cloned repository. In a new shell,
reload the exporter variables first. Check that the local sudo policy
allows the named OTEL variables in the generated command. If the policy
rejects them, use the Go SDK. The container guides assume an
authorized probe environment with access to the target executable and PID
namespace. They do not create a sidecar. Building the executable alone
cannot demonstrate kernel access or span delivery. The Go SDK is the default path.

## Observation and troubleshooting

The first check opens a fixed 120-second window on the server. Its
`context.startedAt` equals the first `detectedAt` in epoch milliseconds.
The browser clock plays no part in the calculation. The service checks the
selected identity from that start through the earlier of `detectedAt` and
`context.windowEndAt`, inclusive. An explicit start must be a positive integer
no later than the server time. A null value is invalid.

If the first request fails before a valid response arrives, retry without
`startedAt`. Once a response confirms the start, reuse it even after a network
interruption or expiry. Retrying never extends the deadline. Automatic polling
stops on completion, error, unavailability or expiry. To check fresh traffic,
start a new check without `startedAt` and then generate traffic. Editing the
selection clears the previous receipt and cancels polling. Check each signal
independently.

For a missing signal, confirm that the producer emitted a new event and that
its pipeline is enabled. Then check listener reachability from the sender's
network namespace, protocol, credentials, resource fields and clock. If the
store reports an error, check its health and retry the query before changing
the emitter. A successful process start alone cannot confirm delivery.

A `received` result reports evidence in that window. It does not mean an emitter
is still running. Start a new check after stopping an application; old data stays
queryable. Distinguish an unsupported catalog signal from an empty observation,
a store that cannot answer and a failed query. Inspect actual exporter HTTP/gRPC
errors for rejected credentials; absence of data alone is not proof of an
authentication failure.

Use a distinct service name, namespace, deployment environment and instance
for each observation. Open Explore from a received signal and compare the
same time bounds and resource fields. Open a metric directly only if the
complete scoped inventory contains that metric alone and its last sample
matches the receipt. With several metrics, choose one in Explore. Instruments
in the same collection can have slightly different timestamps. For example,
you can open CPU count and memory use from the same host receipt. The initial
receipt view uses raw samples so a previous aggregation bucket cannot hide
a new value. For logs and traces
compare the test marker and trace ID. Signals without a resolved entity
remain queryable.

## Query delta exponential histograms

Use the [native distribution Compose profile](../script/docker-compose/hertzbeat-postgresql-greptimedb/README.md#receive-otlp-delta-exponential-histograms) for a fresh installation receiving OTLP exponential histograms with delta temporality. The profile pins a GreptimeDB 1.4 preview with raw interval support. The base 1.3.1 and 1.3.2 providers accept cumulative exponential histograms and reject direct delta exponential histograms.

Select the Server intake profile and use its workspace credential. Submit OTLP/HTTP protobuf or JSON to `/api/otlp/v1/metrics`, or use the advertised OTLP/gRPC endpoint. A forwarding Collector can send the same input. A Collector configured for delta-to-cumulative conversion sends cumulative snapshots, which need cumulative queries.

Send the instrument unit, resource attributes and each interval’s start and end timestamps, scale, signed buckets and zero bucket. The native profile supports recorded scales −4 through 8. HertzBeat rejects recorded points outside this range to preserve the submitted bucket boundaries. For a mixed batch, inspect the OTLP partial-success response for the rejected count. An omitted sum remains unknown. A stale marker carries no measured population.

In Metrics Explore, select the exported delta metric. Use time **Sum** over the desired interval and space **Sum** across the selected hosts to inspect count, sum and buckets. For P95, keep the time sum and select **Histogram P95**. The native percentile interpolates within the merged exponential bucket. The sum and percentile use the observation unit. The count is a number of observations.

For example, a signed-in `GET /api/ingestion/otlp/metrics/console` with the following parameters returns the P95 for a delta instrument named `checkout.interval` with unit `ms`. Supply the service identity and Unix millisecond query bounds for the export.

```text
query=checkout_interval_milliseconds
serviceName=orders
serviceNamespace=distribution
environment=proof
aggregation=histogram_p95
temporalAggregation=rollup_sum_120
step=120
start=<startMs>
end=<endMs>
```

With a 120-second time sum, each evaluation at `t` includes samples with interval ends in `(t − 120 s, t]`. A gap without observations yields an empty window. Raw mode uses the provider’s instantaneous lookback. Use a delta-only series selection when a metric name carries both temporalities. The native label is `otlp_aggregation_temporality="delta"`.

Each interval uses its original series identity and nanosecond end timestamp. Replay an identical interval with the same identity and timestamp. Intervals may arrive out of order, and a producer can restart after a gap. Keep the Greptime volume across restarts. The embedded histogram start-time metadata has millisecond precision.
