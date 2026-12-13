---
id: emqx
title: Monitoring EMQX MQTT
sidebar_label: EMQX MQTT
keywords: [open source monitoring tool, open source EMQX monitoring tool, monitoring EMQX MQTT metrics]
---

> Collect and monitor the general metrics of the EMQX MQTT message server 5.0+ through its REST API.

**Protocol Used: HTTP**

## Pre-monitoring Operations

HertzBeat reads the EMQX REST API (`/api/v5`) served on the Dashboard listener, port 18083 by default. The API authenticates with an API key: HertzBeat sends the API Key and Secret Key as the username and password of HTTP Basic Auth.

1. Create an API key in the EMQX Dashboard and keep its API Key and Secret Key.
2. Check that the API responds with that key pair:

    ```shell
    curl -u <api-key>:<secret-key> "http://<emqx-host>:18083/api/v5/status?format=json"
    ```

3. Add the EMQX monitor in HertzBeat with the host, port and key pair.

## Configuration Parameters

| Parameter Name      | Parameter Help Description                                                                                                                                       |
|---------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Target Host         | The IPv4, IPv6 or domain name of the EMQX node. Note ⚠️ Without protocol header (eg: https://, http://).                                                         |
| Task Name           | The name that identifies this monitoring, and the name needs to be unique.                                                                                       |
| Port                | The port of the EMQX REST API. Default: 18083.                                                                                                                   |
| HTTPS               | Whether to use HTTPS to access the REST API. Default: false.                                                                                                     |
| Auth Type           | The authentication method of the REST API. Only Basic Auth is available.                                                                                         |
| API Key             | The API Key of the EMQX API key, used as the Basic Auth username.                                                                                                |
| Secret Key          | The Secret Key of the EMQX API key, used as the Basic Auth password.                                                                                             |
| Collection Interval | Interval time for monitoring periodic data collection, in seconds. The minimum interval that can be set is 30 seconds.                                          |
| Whether to Detect   | Whether to detect and check the availability of monitoring before adding monitoring. The add or modify operation continues only after the detection is successful. |
| Description Remarks | More remark information to identify and describe this monitoring.                                                                                                |

## Collection Metrics

### Metrics Set: summary

Collected from `/api/v5/status?format=json`.

|  Metric Name  | Metric Unit | Metric Help Description |
|---------------|-------------|-------------------------|
| version       | None        | Version                 |
| node_name     | None        | Node name               |
| broker_status | None        | Broker status           |
| app_status    | None        | App status              |

### Metrics Set: metrics

Collected from `/api/v5/metrics?aggregate=true`. Each metric is mapped from the EMQX key with the dotted name, for example `client_connected` from `client.connected`.

|     Metric Name     | Metric Unit | Metric Help Description |
|---------------------|-------------|-------------------------|
| client_connected    | None        | Client connected        |
| client_disconnected | None        | Client disconnected     |
| packets_sent        | None        | Packets sent            |
| packets_received    | None        | Packets received        |
| bytes_sent          | None        | Bytes sent              |
| bytes_received      | None        | Bytes received          |
| messages_sent       | None        | Messages sent           |
| messages_acked      | None        | Messages acked          |
| messages_delayed    | None        | Messages delayed        |
| authorization_deny  | None        | Authorization deny      |
| client_authorize    | None        | Client authorize        |
| session_created     | None        | Session created         |
| session_discarded   | None        | Session discarded       |

### Metrics Set: stats

Collected from `/api/v5/stats?aggregate=true`. Each metric is mapped from the EMQX key with the dotted name, for example `subscriptions_shared_count` from `subscriptions.shared.count`.

|        Metric Name         | Metric Unit |  Metric Help Description   |
|----------------------------|-------------|----------------------------|
| channels_count             | None        | Channels count             |
| channels_max               | None        | Channels max               |
| connections_count          | None        | Connections count          |
| connections_max            | None        | Connections max            |
| delayed_count              | None        | Delayed count              |
| delayed_max                | None        | Delayed max                |
| live_connections_count     | None        | Live connections count     |
| live_connections_max       | None        | Live connections max       |
| retained_count             | None        | Retained count             |
| retained_max               | None        | Retained max               |
| sessions_count             | None        | Sessions count             |
| sessions_max               | None        | Sessions max               |
| suboptions_count           | None        | Suboptions count           |
| suboptions_max             | None        | Suboptions max             |
| subscribers_count          | None        | Subscribers count          |
| subscribers_max            | None        | Subscribers max            |
| subscriptions_count        | None        | Subscriptions count        |
| subscriptions_max          | None        | Subscriptions max          |
| subscriptions_shared_count | None        | Subscriptions shared count |
| subscriptions_shared_max   | None        | Subscriptions shared max   |
| topics_count               | None        | Topics count               |
| topics_max                 | None        | Topics max                 |
