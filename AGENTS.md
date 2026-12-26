# AGENTS.md

This file provides repository-wide guidance for AI coding assistants. Read
[CONTRIBUTING.md](CONTRIBUTING.md) first; it defines the contribution process
and AI-assisted contribution requirements.

For work in `web-app/`, follow [web-app/AGENTS.md](web-app/AGENTS.md), which
contains the frontend-specific architecture and verification guidance.

## Compatibility follows published releases

- Check the official Apache release record and the corresponding source or
  binary before keeping an older behavior. Compare it with the target in
  `pom.xml`. A PR, RC, snapshot or preview alone creates no compatibility
  obligation.
- For a feature that has never shipped, maintain a single current
  implementation. Update producers, consumers, entry points, configuration,
  UI, documentation, examples, fixtures and tests together. Remove superseded
  routes, aliases, flags, fallbacks, migrations and compatibility adapters
  introduced only during development. Test rejection of obsolete input when
  it could otherwise be accepted silently.
- Preserve supported upgrade paths from published releases and contracts still
  in use. Verify callers and the owner of each protocol independently. A number
  in an external standard or a different component does not establish an
  earlier HertzBeat release.

## Database versions follow the release cycle

- Before changing any database file, check the latest **published** HertzBeat
  version on the [Apache release page](https://hertzbeat.apache.org/docs/download/)
  or in the [Apache release archive](https://archive.apache.org/dist/hertzbeat/).
  Compare it with the current target in the root pom.xml (`hzb.version`).
  Record both versions. Neither an RC, a snapshot, a local tag list nor the
  highest SQL filename establishes what has been published.
- Use the project's release numbering convention (1.9.1 → 191, 2.0.0 → 200,
  2.0.1 → 201). The current unreleased target is the **only** version for new
  database changes and the upper bound for all database files. Do not advance
  the number until that target has officially shipped and the next target is
  set. If release records and the target disagree, resolve the discrepancy
  before assigning a version. Never infer the next version by adding one.
- For example, with 1.9.1 (191) released and 2.0.0 (200) in development,
  fold every change into 200. No 201 or higher files are allowed. When 2.0.1
  (201) is in development, fold changes into 201. No 202 or higher files are
  allowed until 2.0.1 ships. These are examples, not fixed version numbers.
- Keep H2, MySQL and PostgreSQL baselines and upgrade scripts in sync for
  the same target. Apply the same limit to fixtures, tests, inventories and
  release instructions. Preserve published migrations verbatim. Do not invent
  a migration for a release that shipped without a schema change. Test fresh
  installations and upgrades from the actual previous release on all three
  databases using isolated data.

## Project map

- `hertzbeat-startup/` launches the Spring Boot application;
  `hertzbeat-manager/` contains core APIs and monitoring configuration.
- `hertzbeat-collector/` contains collector modules;
  `hertzbeat-common-core/` and `hertzbeat-common-spring/` provide shared code.
- `hertzbeat-warehouse/`, `hertzbeat-alerter/`, `hertzbeat-observability/`,
  `hertzbeat-ai/`, and `hertzbeat-ai-gateway/` contain storage, alerting,
  observability, and AI capabilities.
- `hertzbeat-plugin/` defines the plugin SPI, including the `PluginRunner`
  interface; `hertzbeat-base/` holds label and general configuration
  persistence. `hertzbeat-push/` receives Prometheus metrics through the
  Push Gateway; `hertzbeat-remoting/` is the Netty remoting layer;
  `hertzbeat-grafana/` integrates Grafana dashboards.
- `hertzbeat-otel-runtime/` is a separate Go runtime supervised by the Java
  collector; it is not a Maven module.
- `web-app/` is the React frontend. `home/` contains the Docusaurus
  documentation site.
- `e2e/` contains the Docker Compose API test environment;
  `hertzbeat-e2e/` contains Maven E2E modules.
- `mcp-servers/` contains MCP servers; `script/` contains build and CI
  support; `hip/` contains HertzBeat Improvement Proposals.

Use the relevant workflow to find CI verification commands and their
prerequisites. See [backend CI](.github/workflows/backend-build-test.yml) for
API and contract checks, and
[hybrid collector release CI](.github/workflows/hybrid-collector-release.yml)
for collector runtime and packaging checks.

## Development and verification

### Backend

Use JDK 25 or newer and run the Maven wrapper from the repository root
(`./mvnw` in Bash or `.\mvnw.cmd` in PowerShell). The Maven Enforcer rule
rejects older JDKs during `validate`.

```bash
# Build without running tests
./mvnw clean install -DskipTests

# Test a module and its required upstream modules
./mvnw -pl hertzbeat-common-core -am test

# Run one existing test class across the reactor
./mvnw -pl hertzbeat-manager -am test \
  -Dtest=UiSessionServiceTest \
  -Dsurefire.failIfNoSpecifiedTests=false

# Run Checkstyle
./mvnw checkstyle:check
```

When using `-Dsurefire.failIfNoSpecifiedTests=false`, confirm that the intended
class actually ran in the target module's `target/surefire-reports/`. The
flag allows zero matches in any module.

Checkstyle is bound to `validate` and includes test sources. Its configuration
is in `script/checkstyle/`. The build also forbids raw JAXP factory usage
through `forbiddenapis`; use Apache Commons Secure XML instead. See `pom.xml`
for the scope of these checks and JaCoCo coverage reporting.

The backend CI builds the frontend, packages the release with Maven tests
skipped and runs image E2E in the same job. A separate job tests every
module except `hertzbeat-e2e`. Schema and Maven E2E checks run separately.
CI uses `mvnd`; these steps are not equivalent to one local Maven
command.

The Maven E2E job runs only the `*E2eTest` classes under `hertzbeat-e2e/`; the
unit tests of the modules it depends on run in the backend test job. Name new
Maven E2E classes `*E2eTest`: the job fails when a class with a default
Surefire test name lacks that suffix. Pull requests confined to `web-app/`
skip backend unit, schema and Maven E2E jobs. Frontend tests and Playwright
configuration alone also skip packaging and image E2E. Other PRs run the
database container tests for schema-related changes. See
`script/ci/pr_scope.py` for the path rules and run
`python3 -B script/ci/test_pr_scope.py` when changing them.

For Java collector changes, use the root Maven wrapper so the build can
include the collector's required modules with `-am`. See the
[collector CI script](script/ci/verify-hybrid-collector-java.sh) for the
module selectors and targeted tests.

For the Go runtime, run `make validate` from `hertzbeat-otel-runtime/` to
build the runtime and validate its test configuration. See the
[runtime README](hertzbeat-otel-runtime/README.md) for prerequisites.

### Frontend

Use Node 22 and pnpm 10.9.0. Follow the frontend startup steps in
`CONTRIBUTING.md` and the checks in `web-app/AGENTS.md`.

### End-to-end and documentation

When adding or updating an API, add or update the corresponding E2E case. Follow
[e2e/README.md](e2e/README.md) for the Docker Compose setup, image build, and
test commands.

Documentation build and validation steps are defined in
`.github/workflows/doc-build-test.yml`. Documentation translations live under
`home/i18n/`; update the relevant translations when a documentation change
requires them.

## Contribution guidance

- Follow the AI-assisted contribution requirements in `CONTRIBUTING.md`.
  Keep the change focused and have a human review and validate the final
  diff. For risky changes, write or update the smallest useful test or
  contract first.
- Review AI-assisted changes against the affected code, tests, or rendered
  output. For each finding, cite the affected file, describe the trigger
  and impact, and mark unverified concerns as questions.
- Report the checks actually run and their results. Follow `.editorconfig`
  and run `git diff --check` before submitting.
- New source files need the Apache license header. Markdown files are excluded
  by `.licenserc.yaml`.
- Follow the commit and PR conventions in `CONTRIBUTING.md`. If AI helped,
  include the requested `AI assistance`, `Human validation`, and `Risk notes`
  in the PR description.
- HIP guidance in `CONTRIBUTING.md` applies to major new features; consult the
  process in `hip/` when the change falls into that scope.
