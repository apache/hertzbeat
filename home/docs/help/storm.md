---
id: storm
title: Monitoring Storm
sidebar_label: Storm
keywords: [open source monitoring tool, open source storm monitoring tool]
---

> Collect and monitor the general performance metrics of Apache Storm.

## Configuration parameter

| Parameter Name | Parameter Help Description |
| --- | --- |
| Monitor Host | The monitored peer IPv4, IPv6, or domain name. Do not include protocol headers such as https:// or http://. |
| Task Name | Identifier for this monitoring task. The name must be unique. |
| Port | Storm UI port. The default value is 8080. |
| SSL | Whether to enable SSL for the Storm UI connection. The default is off. |
| Collection Interval | Interval for periodic data collection, in seconds. The minimum settable interval is 10 seconds. |
| Whether to detect | Whether to check monitoring availability before adding or modifying the monitor. The operation continues only when the probe succeeds. |
| Description Remarks | Additional identifiers and descriptions for this monitor. |

## Quick Start

1. Open HertzBeat and choose **New Apache Storm**.
2. Enter the Storm UI host and port.
3. Enable SSL when the Storm UI is served over HTTPS.
4. Set the collection interval and save the monitor.
5. Open the monitor details page to view the cluster summary metrics.

### Collection Metrics

#### Metrics Set: Cluster Summary

| Metric Name | Metric Unit | Metric Help Description |
| --- | --- | --- |
| stormVersion | Text | Apache Storm version. |
| supervisors | Units | Number of supervisor nodes currently running. |
| topologies | Units | Number of topologies currently running. |
| slotsTotal | Units | Total number of worker slots. |
| slotsUsed | Units | Number of worker slots currently used. |
| slotsFree | Units | Number of worker slots currently available. |
| executorsTotal | Units | Total number of executors. |
| tasksTotal | Units | Total number of tasks. |
| totalMem | MB | Total memory available in the cluster. |
| totalCpu | CPU units | Total CPU resources available in the cluster. |
| availMem | MB | Available memory in the cluster. |
| availCpu | CPU units | Available CPU resources in the cluster. |
| memAssignedPercentUtil | % | Percentage of assigned memory resources used in the cluster. |
| cpuAssignedPercentUtil | % | Percentage of assigned CPU resources used in the cluster. |

> The metrics are collected from the Apache Storm cluster summary API at `/api/v1/cluster/summary`.
