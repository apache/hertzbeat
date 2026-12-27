# GreptimeDB service map reads

The service map requests node profiles from `/api/entities/services/observations/map` and edges from `/api/topology/relations`. The two reads can run concurrently. Both use the workspace authorized by the server.

## Overview

`GreptimeTraceQueryRepository` dispatches an unfocused first page to `GreptimeServiceOverview`. The reader queries [GreptimeDB semantic relationships](https://docs.greptime.com/user-guide/semantic-layer/semantic-graph/) for observed service calls. This experimental view computes relationships when queried. It still scans spans and pairs them in the database.

* GreptimeDB 1.3.2 groups calls into 60-second buckets by client start time. Only whole buckets inside the inclusive HertzBeat window qualify. HertzBeat checks the receiving span's exact timestamp and includes calls from partial minutes using scoped evidence.
* The view can pair spans from different trace tables and has no HertzBeat workspace column. `GreptimeMapWindow` checks the trace declaration, the active database, the requested interval and eligible servers from five minutes before through one hour after the client buckets. It rechecks the input after the read. An inaccessible or unlabelled service cannot supply counts. Internal names may be excluded only when the graph excludes both incident endpoints.
* A native name pair can supply totals only when its population agrees with the scoped service, namespace and environment. Each aggregate can be used once. Scope changes, ambiguous populations, duplicate spans, integration inputs, message links, historical parents and pagination use scoped aggregation as needed. Unsupported semantic tables use the existing reader. Query failures propagate.
* The separate optional entity overlay accepts only a verified single source and owned input. Catalogue membership alone cannot establish ownership of an aggregate. GreptimeDB can union hand-declared edges from a physical table that has no entry in `information_schema.table_semantics`. Before and after reading the overlay, HertzBeat checks `information_schema.tables` independently for `greptime_private.semantic_relationships_declared`. Its presence disables that optional overlay, even when both endpoint names are local. The service-call overview still verifies computed calls against the spans.
* Node profiles use observed spans with workspace, deployment and resource metadata. A unique trace/span population skips ranking the JSON documents. Re-deliveries and concurrent changes use the existing conflict resolution.

## Counts and drill-down

[GreptimeDB's paired call](https://github.com/GreptimeTeam/greptimedb/blob/v1.3.2/src/operator/src/statement/semantic_graph/relationships.rs) measures server errors and durations. HertzBeat adds an error for a failed caller only when the receiver did not fail. A call with two failures contributes one error. Service nodes still measure received requests. HertzBeat preserves caller and receiver P95, sample IDs and times, and handles short-form status codes.

Inferred database and remote peers retain their HertzBeat identity, evidence basis and child suppression. Never add `unmatched_count` to native requests. The populations can overlap. Focused queries, two-hop exploration, trends, endpoint flows and trace samples use workspace-scoped spans.

## Resource limits and verification

`GreptimeMapReads` shares identical in-flight reads within an authorized database and workspace. Each pane admits one distinct overview at a time. A completed response is never reused. A two-second admission timeout and a 20-second follower timeout bound waiting. The existing Greptime query guard still controls each statement.

The overview probes for the 250,001st physical input row before expensive joins or ranking. If a parent or linked producer extends the read, the probe uses the same time and trace predicates as the span ranking. Each wider retry gets its own check. When the trace IDs cannot be inlined, the probe counts the physical window rows and the referenced rows outside the window together. Repeated deliveries count before deduplication. Unrelated historical traces do not consume this budget. Exceeding the budget produces an explicit failure with no partial graph. The limit applies to physical inputs across workspaces sharing a table. Row counts cannot bound arbitrary payload widths, so retain database query, scan, spill and container memory limits.

Run `GreptimeServiceOverviewTest`, `GreptimeSemanticGraphQueryRepositoryTest`, `GreptimeServiceObservationRepositoryTest` and `TraceCallTopologyQueryServiceTest` for the routing and safety contracts. `GreptimeServiceMapNativeTest` uses `HERTZBEAT_TEST_GREPTIME_HTTP` with read-only fixtures. `GreptimeServiceRelationsPublicApiE2eTest` uses an isolated GreptimeDB container and authenticated HTTP calls to cover errors, workspace collisions, pagination, linked producers and drill-down.

For performance comparisons use identical stored spans, retention, time windows, visibility and engine limits. Measure both APIs separately and concurrently. Compare response data, application codes and cursors, and sample process RSS, query and scan pools, rejections and cgroup OOM counters. Keep repository timings separate from authenticated API timings.
