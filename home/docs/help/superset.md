---
id: superset
title: "Monitoring: Apache Superset"
sidebar_label: Apache Superset
keywords: [open source monitoring system, Apache Superset monitoring, Superset health check]
---

> Collect and monitor Apache Superset service health and version information.

## Pre-monitoring operations

The built-in `/health` and `/version` endpoints do not require additional authentication. Make sure HertzBeat can access the Superset HTTP service. If Superset is behind a reverse proxy, expose both endpoints without an extra login page.

> The release version is always returned by `/version`. The Git commit SHA and build number are only exposed when Superset is configured with `EXPOSE_BUILD_DETAILS_TO_USERS = True` or when the request is made by an administrator. HertzBeat's built-in template uses unauthenticated requests, so `version_sha` may be empty and `build_number` may be `null`.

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

This metric set requests `/health` and checks the service availability. Superset returns the plain-text body `OK`. The template counts occurrences of the keyword `OK` in the response body.

| Metric Name | Metric Unit | Metric Help Description |
|-------------|-------------|-------------------------|
| responseTime | ms | Response time of the `/health` endpoint. |
| keyword | None | Number of matches for the keyword `OK` in the response body. A value of `1` indicates that the expected health text was returned. |
| statusCode | None | HTTP status code returned by the `/health` endpoint. HertzBeat treats HTTP `200` as a successful request by default. |

### Metric Set: `superset_version`

This metric set requests `/version` and parses its JSON response.

| Metric Name | Metric Unit | Metric Help Description |
|-------------|-------------|-------------------------|
| version_string | None | Release version of Apache Superset. This value is always returned. |
| version_sha | None | Git commit SHA of the Superset build. This value is empty when build details are redacted. |
| build_number | None | Build number of the Superset package. This value is `null` when build details are not exposed. |

## Troubleshooting

- If the monitor is unavailable, verify the target host, port, and HTTPS setting, and make sure `/health` and `/version` can be reached from the HertzBeat collector without authentication.
- If `version_string` is available but `version_sha` or `build_number` is empty, this is the expected privacy protection in Superset rather than a monitoring failure. Enable `EXPOSE_BUILD_DETAILS_TO_USERS` in Superset when these build details are needed.
