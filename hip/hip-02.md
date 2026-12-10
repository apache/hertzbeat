# HIP-02: Visual inspection workflows

## Background knowledge

HertzBeat monitors report the state of services and infrastructure. Operators also need to know whether an allowed user can finish a business task in a browser. A page can return HTTP 200 while a status table is empty or a chart shows the wrong result. A visual inspection records the steps of that task and evaluates an explicit business assertion.

## Motivation

An on-call operator should be able to open a test site, record a short interaction, check a visible result and see which step failed. A second operator needs enough evidence to distinguish a failed business check from an unavailable browser, an expired login or a model that could not interpret the page.

## Goals

Support recording, editing, trying and publishing a versioned inspection. A trial can run a text or element check without a model. Visual assertions can use a selected vision model when they depend on the rendered image. Operators can inspect a run, return to its workflow and schedule an accepted version.

## High Level Design

The web workbench provides a recorder and a FlowGram editor. The operator reviews recorded steps and their replay scope before importing them into a draft. Manager owns workflow versions, schedules, authorization, execution records and retained artifacts. A restricted Graphon worker evaluates a frozen workflow graph. A Collector with the optional browser runtime performs the authorized page actions using Playwright and the selected Midscene capabilities.

## Detailed Design

### Workflow lifecycle

1. Select an authorized target, configure a login session if necessary and record a task in an executor-owned browser. Choose an assertion and review the recorded steps.
2. Edit the draft, including its inputs and expected results. Try the draft and inspect the outcome before publishing. A published version freezes its referenced child workflows and model profiles.
3. Execute a specific version manually or on a schedule. Record each invocation, result and available evidence so the operator can trace a failure through a child workflow.

### Runtime and evidence

The graph worker communicates over a versioned local standard-input/output protocol. It admits a finite set of node types, validates inputs and outputs and supports bounded child invocation. The host supervises process deadlines and cancellation. Browser actions and model calls run in their designated adapters.

An assertion can pass or fail as a business condition. Runtime errors, interrupted work and uncertain delivery have distinct outcomes. The proposed results view presents the run trajectory, step timing and authorized screenshot or report artifacts. Retention and access checks apply when someone reopens evidence.

### Public-facing changes

The proposal adds a Visual Inspections area, workflow and run APIs, and management pages for the resources those workflows use. Browser execution is an optional Collector capability. Existing monitor checks keep their current installation path. The implementation PRs will document the configuration, schema changes and platform support they introduce.

## Security Considerations

Operators select approved target origins and grant access to the required login resource. The host resolves credentials in the trusted execution path. Recorded steps and reports contain references or redacted evidence. Executions that require human sign-in return a distinct status. Installing a browser executor requires an explicit deployment decision and a dedicated low-privilege account.

## Backward & Forward Compatibility

Version the worker protocol and published graph format. Introduce storage migrations with the component that uses them. Disabling new schedules and the optional workers stops new inspections. Preserve existing execution history when rolling back a deployment. A release that changes storage must document and verify its restore procedure against that version.

## Validation

Use a controlled site with a stable business assertion. Run a passing assertion, deliberately change the expected result, and verify the failing step and retained evidence. Also exercise an expired login, a cancelled trial, a missing runtime and reopening a frozen run after editing the draft. Qualify each distributed runtime on its advertised operating systems.

## Links

Mailing-list discussion and vote links can be added when the respective threads exist.
