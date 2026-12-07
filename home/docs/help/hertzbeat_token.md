---
id: hertzbeat_token
title: Monitoring HertzBeat (Token)
sidebar_label: HertzBeat (Token)
keywords: [open source monitoring tool, HertzBeat monitoring, HertzBeat self-monitoring, token]
---

> Monitor the monitor summary, internal queues, JVM threads, and JVM memory of a HertzBeat server. The monitor logs in with a username and password first and uses the returned token for the other requests.

## Prerequisites

- The collector assigned to this monitor must be able to access the target HertzBeat server.
- Prepare an account with the `admin` role on the target server. `/api/metrics` and `/actuator/**` only allow the `admin` role.
- If HTTPS is enabled on the target server, enable SSL in the monitor and use the corresponding HTTPS port.

## How it works

1. The `Auth` metric set sends the configured body with `POST` to `/api/account/auth/form` and reads `token` and `refreshToken` from `$.data` of the response.
2. All other metric sets call the HertzBeat APIs with the header `Authorization: Bearer <token>`:
   - `/api/summary`
   - `/api/metrics`
   - `/actuator/metrics/jvm.threads.states`
   - `/actuator/metrics/jvm.memory.used`

A new token is requested on every collection.

## Configuration parameters

| Parameter name      | Parameter description                                                                                                     |
|---------------------|---------------------------------------------------------------------------------------------------------------------------|
| Target Host         | IPv4 address, IPv6 address, or domain name of the HertzBeat server. Do not include `http://` or `https://`.               |
| Monitoring name     | Unique name used to identify this monitor.                                                                                |
| Port                | Port of the HertzBeat server. The default port is `1157`.                                                                 |
| SSL                 | Whether to access the target server through HTTPS.                                                                        |
| Content-Type        | Content type of the login request. Use `application/json`.                                                                |
| BODY                | Body of the login request, for example `{"type": 1, "identifier": "admin", "credential": "your-password"}`. `identifier` is the username and `credential` is the password. |
| Collector           | Collector used to schedule data collection for this monitor.                                                              |
| Collection interval | Interval between data collections, in seconds. The minimum interval is 30 seconds.                                        |
| Bind tags           | Tags used to categorize and manage the monitored resource.                                                                |
| Description         | Additional information about the monitor.                                                                                 |

## Collection metrics

### Metric set: Auth

Logs in to the target server. This is the availability metric set (priority 0), and the other metric sets use the token it returns.

| Metric name  | Unit | Description                            |
|--------------|------|----------------------------------------|
| token        | None | Access token returned by the login.    |
| refreshToken | None | Refresh token returned by the login.   |

### Metric set: Summary

Provides an overview of the monitor types managed by the target HertzBeat server, one row per monitor type.

| Metric name   | Unit | Description                                                                                                     |
|---------------|------|-----------------------------------------------------------------------------------------------------------------|
| app           | None | Monitor type.                                                                                                   |
| category      | None | Category of the monitor type.                                                                                   |
| status        | None | `/api/summary` does not set a status for each monitor type, so this field does not show availability. Use `availableSize` and `Size` instead. |
| Size          | None | Total number of monitors of this type.                                                                          |
| availableSize | None | Number of available monitors of this type.                                                                      |

### Metric set: Inner Queue

Provides the current sizes of HertzBeat internal data queues.

| Metric name               | Unit | Description                                          |
|---------------------------|------|------------------------------------------------------|
| responseTime              | ms   | Response time of the internal metrics endpoint.      |
| metricsDataToAlertQueue   | None | Metrics waiting to be processed by the alerter.      |
| metricsDataToStorageQueue | None | Metrics waiting to be written to storage.            |
| logEntryQueue             | None | Log entries waiting to be processed by the alerter.  |
| logEntryToStorageQueue    | None | Log entries waiting to be written to storage.        |

The queue sizes are only reported when the target server uses the in-memory data queue (`common.queue.type: memory`, the default). With the Kafka or Redis queue, `/api/metrics` returns no queue sizes and these fields stay empty.

### Metric set: Threads

Provides the number of JVM threads in each thread state.

| Metric name | Unit | Description                      |
|-------------|------|----------------------------------|
| state       | None | JVM thread state.                |
| number      | None | Number of threads in this state. |

### Metric set: Memory Used

Provides JVM memory usage for each memory space.

| Metric name | Unit | Description                |
|-------------|------|----------------------------|
| space       | None | JVM memory space name.     |
| mem_used    | MB   | Memory used in this space. |

## Troubleshooting

- If the `Auth` metric set returns no token, check the BODY and Content-Type parameters and the username and password in the BODY.
- If the Inner Queue, Threads or Memory Used metric sets fail with `403`, the account does not have the `admin` role.
- When using a remote collector, do not use `localhost` unless HertzBeat is running on the same host as that collector.
