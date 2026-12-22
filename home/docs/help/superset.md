---
id: superset
title: "Monitoring: Apache Superset"
sidebar_label: Apache Superset
keywords: [open source monitoring system, Apache Superset monitoring, Superset health check]
---

> Collect Apache Superset service health and, on supported releases, version information.

## Verified Version Range

This template was checked against upstream Apache Superset source tags `5.0.0`, `6.0.0`, `6.1.0`, and `7.0.0rc1`.

| Capability | Verified upstream behavior |
|------------|----------------------------|
| `/health` | Available in `5.0.0`, `6.0.0`, and `6.1.0`; returns the plain-text body `OK`. |
| `/version` | Added in `6.1.0`. It is not exposed by `5.0.0` or `6.0.0`. |
| Build-detail visibility gate | Present in `7.0.0rc1` and current upstream master. It is not present in `6.1.0`, which returns `get_version_metadata()` without redaction. |

## Pre-monitoring operations

Make sure HertzBeat can access the Superset HTTP service. If Superset is behind a reverse proxy, expose `/health`, and expose `/version` when the installed release provides it, without adding an extra login page. The built-in health endpoints do not require additional authentication.

### Superset releases without `/version`

HertzBeat checks the HTTP status before parsing a JSON response. On upstream Superset `5.0.0` and `6.0.0`, `GET /version` is not exposed and returns HTTP `404`, so the `superset_version` metric set is reported as failed rather than as an empty version. Because `superset_health` is a priority-0 availability metric and succeeds, the monitor remains available and subsequent collection cycles continue to collect `/health`. Full version metrics should only be expected on Superset `6.1.0` or later.

> **Build detail visibility:** On upstream `7.0.0rc1` and current master, the release version is always returned, while the Git commit SHA and build number are only exposed when Superset is configured with `EXPOSE_BUILD_DETAILS_TO_USERS = True` or when the request is made by an administrator. Superset `6.1.0` does not implement this visibility gate and returns the full `get_version_metadata()` response. HertzBeat's template uses unauthenticated requests, so on newer releases `version_sha` may be empty and `build_number` may be `null` unless the deployment explicitly exposes them.

## Configuration Parameters

| Parameter Name | Parameter Help Description |
|----------------|----------------------------|
| Target Host | IP address, IPv4, IPv6, or domain name of the Superset service. Do not include the protocol prefix, such as `http://` or `https://`. |
| Task Name | Name that identifies this monitoring task. The name must be unique. |
| Port | HTTP port exposed by Superset. The default is `8088`. |
| HTTPS | Whether to access Superset over HTTPS. |
| Timeout | Timeout for an unresponsive connection, in milliseconds. The default is `6000` ms. |
| Collection Interval | Interval for periodic data collection, in seconds. The minimum interval is 10 seconds. |
| Probed | Whether to check availability before creating the monitor. |
| Description Notes | Additional information used to identify and describe this monitor. |

## Collected Metrics

### Metric Set: `superset_health`

This metric set requests `/health` and checks service availability. Superset returns the plain-text body `OK`. The template counts occurrences of the keyword `OK` in the response body.

| Metric Name | Metric Unit | Metric Help Description |
|-------------|-------------|-------------------------|
| responseTime | ms | Response time of the `/health` endpoint. |
| keyword | None | Number of matches for the keyword `OK` in the response body. A value of `1` indicates that the expected health text was returned. |
| statusCode | None | HTTP status code returned by the `/health` endpoint. HertzBeat treats HTTP `200` as a successful request by default. |

### Metric Set: `superset_version`

This metric set requests `/version` and parses its JSON response. It is available starting with Superset `6.1.0`; on earlier releases the metric set fails because the endpoint returns HTTP `404`.

| Metric Name | Metric Unit | Metric Help Description |
|-------------|-------------|-------------------------|
| version_string | None | Release version of Apache Superset. |
| version_sha | None | Git commit SHA of the Superset build. Superset `6.1.0` returns the metadata directly; newer releases with the visibility gate may leave this value empty for unauthenticated requests. |
| build_number | None | Build number of the Superset package. Superset `6.1.0` returns the metadata directly; newer releases with the visibility gate may return `null` for unauthenticated requests. |

## Troubleshooting

- If the monitor is unavailable, verify the target host, port, and HTTPS setting, and make sure `/health` can be reached from the HertzBeat collector without authentication.
- On Superset `5.0.0` and `6.0.0`, a failed `superset_version` metric set is expected because `/version` does not exist. Health data remains usable; version collection requires Superset `6.1.0` or later.
- On releases that implement `EXPOSE_BUILD_DETAILS_TO_USERS`, if `version_string` is available but `version_sha` or `build_number` is empty, enable that Superset setting when the build details are needed. This redaction behavior does not apply to Superset `6.1.0`.
