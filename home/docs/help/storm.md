---
id: storm
title: Monitoring Apache Storm
sidebar_label: Apache Storm
keywords: [open source monitoring tool, open source Apache Storm monitoring tool, monitoring Apache Storm metrics]
---

> Collect and monitor the cluster summary of Apache Storm through the Storm UI REST API.

**Protocol Used: HTTP**

## Pre-monitoring Operations

HertzBeat reads the cluster summary from the Storm UI REST API at `/api/v1/cluster/summary`, so the Storm UI daemon must be running and reachable from the HertzBeat collector.

1. Start the Storm UI on a node of the cluster:

    ```shell
    storm ui
    ```

2. Check that the endpoint responds. Replace the host and port with those of your Storm UI (the port is set by `ui.port` in `storm.yaml`, 8080 by default):

    ```shell
    curl http://<storm-ui-host>:8080/api/v1/cluster/summary
    ```

3. Add the Storm monitor in HertzBeat with the host and port of the Storm UI.

## Configuration Parameters

| Parameter Name      | Parameter Help Description                                                                                                                                       |
|---------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Target Host         | The IPv4, IPv6 or domain name of the Storm UI. Note ⚠️ Without protocol header (eg: https://, http://).                                                          |
| Task Name           | The name that identifies this monitoring, and the name needs to be unique.                                                                                       |
| Port                | The HTTP port of the Storm UI. Default: 8080.                                                                                                                    |
| SSL                 | Whether to use HTTPS to access the Storm UI.                                                                                                                     |
| Collection Interval | Interval time for monitoring periodic data collection, in seconds. The minimum interval that can be set is 30 seconds.                                          |
| Whether to Detect   | Whether to detect and check the availability of monitoring before adding monitoring. The add or modify operation continues only after the detection is successful. |
| Description Remarks | More remark information to identify and describe this monitoring.                                                                                                |

## Collection Metrics

### Metrics Set: clusterSummary

| Metric Name            | Metric Unit | Metric Help Description                                         |
|------------------------|-------------|-----------------------------------------------------------------|
| stormVersion           | None        | Storm version                                                   |
| supervisors            | None        | Number of supervisors running                                   |
| topologies             | None        | Number of topologies running                                    |
| slotsTotal             | None        | Total number of available worker slots                          |
| slotsUsed              | None        | Number of worker slots used                                     |
| slotsFree              | None        | Number of worker slots available                                |
| executorsTotal         | None        | Total number of executors                                       |
| tasksTotal             | None        | Total tasks                                                     |
| totalMem               | MB          | The total amount of memory in the cluster                       |
| totalCpu               | None        | The total amount of CPU in the cluster                          |
| availMem               | MB          | The amount of available memory in the cluster                   |
| availCpu               | None        | The amount of available CPU in the cluster                      |
| memAssignedPercentUtil | %           | The percent utilization of assigned memory resources in cluster |
| cpuAssignedPercentUtil | %           | The percent utilization of assigned CPU resources in cluster    |
