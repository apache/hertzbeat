# Inspection workflow editor adapter

The inspection editor mounts FlowGram `@flowgram.ai/free-layout-editor@0.1.8`
inside the existing React route. FlowGram provides graph editing only. Manager
owns independent workflow drafts, immutable releases, permission checks and run
journals; the optional restricted Graphon process schedules graph nodes. Typed
browser actions pass through the in-process Collector gateway to Midscene.

The editor is canvas-first: the node library adds action-group and assertion
nodes by drag, nodes connect through their ports, and target URL, timeout,
credential reference, ordered `wait`/`tap` operations, and assertion text are
edited inside their corresponding nodes. Supported nodes include a start/session,
connected browser action groups and assertions, fixed pass/fail conditions,
independent child-workflow references, language-model actions, JSON reports,
managed saves and test-mail receipts. No arbitrary code node is available.

The UUID editor uses `/api/inspection-workflows`. Publishing freezes child and
model revisions; running records the snapshot and typed host-action receipts.
Screenshots and JSON reports are served through authenticated artifact endpoints.
Legacy numeric routes and `/api/browser-inspections/plans` still exist pending
data reconciliation and replacement coverage. They are not a second supported
long-term architecture. Automatic scheduling remains disabled in the local proof.

Credential values are never part of a plan. The canvas session node starts
without an account reference. If a plan includes a credential reference,
the Collector resolves its owner-only, origin-bound file reference and performs
the bounded login before model interaction. Synthetic accounts alone have been
tested. Saving/publishing does not visit a target or call a model.

Child nodes load the exact selected release's input schema, not its latest draft.
Public text inputs can be bound inline to public start-node variables. Bindings
store selectors, never resolved values. Parent-variable removal is shown as an
unavailable binding; existing API-authored upstream selectors are preserved.
Non-text inputs are explicitly unsupported by this editor; runtime typed schema
validation remains authoritative. This is not the full FlowGram variable system.

The FlowGram root is mounted outside the application-wide React StrictMode
subtree. In local development, FlowGram 0.1.8's DOM-managed canvas portals were
detached by StrictMode's development remount. The isolation is local to the
canvas; the application-wide StrictMode remains enabled.

The editor definition tests do not invoke a browser or model. The separate
Collector `deterministic-test` adapter launches a real local Chromium context,
visits only the explicit localhost fixture, performs exact-text wait/click/text
checks, captures a page screenshot, and persists the pass/fail branch and cleanup
states. Such tests are not model acceptance. Separately, real Midscene synthetic
login/click/assert runs have passed through the UUID workflow path, including a
parent calling a frozen independent child and producing JSON/PNG evidence plus a
local test-mail receipt. No real email was sent; HTML reports are not implemented.
Local success does not establish release or unrestricted production readiness.

## Official UI reference

The editor shell is adapted to the [official Free Layout Best Practice](https://flowgram.ai/examples/free-layout/free-feature-overview.html)
and the corresponding [demo-free-layout source](https://github.com/bytedance/flowgram.ai/tree/main/apps/demo-free-layout).
The reviewed source declares React 18 and free-layout-editor 0.1.8. The relevant
patterns are `components/base-node`, `form-components/form-header`,
`form-components/form-content`, `components/tools`, and `components/node-panel`.
HertzBeat retains its own controls, locale catalog, plan persistence, and Collector
execution gateway; it does not import the demo's browser runtime or arbitrary code
nodes. The node form adapter uses `formMeta`, the shared node-render context, and
FlowGram form-value APIs, including change history. It has not adopted the full
demo variable/form-materials system. Saving reads the current document snapshot
rather than an intermediate graph-change notification.

The bottom dock uses installed editor tools and history services. The library
opens on demand and permits drag creation of action and assertion nodes. Node
headers collapse their inline fields without opening a separate parameter page.
A fixed business condition keeps its distinct pass/fail anchors visible.

Known scope gaps: richer typed input/output authoring, artifact retention,
dozens-of-checks scaling, durable pause/resume and release packaging remain.
Legacy-plan data reconciliation is a separate blocker: the prior three plans
and their history are absent, and no verified pre-loss recovery source has been
found. Do not delete legacy APIs or claim a completed migration based on the new
workflow's successful tests.
