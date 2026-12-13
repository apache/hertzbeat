---
id: storm
title: 监控 Apache Storm
sidebar_label: Apache Storm
keywords: [开源监控系统, 开源 Apache Storm 监控, Apache Storm 指标监控]
---

> 通过 Storm UI REST API 采集和监控 Apache Storm 的集群概要指标。

**使用协议：HTTP**

## 监控前操作

HertzBeat 通过 Storm UI REST API 的 `/api/v1/cluster/summary` 接口读取集群概要，因此需要运行 Storm UI 守护进程，并确保 HertzBeat 采集器可以访问它。

1. 在集群的某个节点上启动 Storm UI：

    ```shell
    storm ui
    ```

2. 检查接口是否可以访问。请将地址和端口替换为您的 Storm UI 地址和端口（端口由 `storm.yaml` 中的 `ui.port` 配置，默认为 8080）：

    ```shell
    curl http://<storm-ui-host>:8080/api/v1/cluster/summary
    ```

3. 在 HertzBeat 中添加 Storm 监控，填写 Storm UI 的地址和端口。

## 配置参数

|  参数名称  |                         参数帮助描述                          |
|--------|----------------------------------------------------------|
| 目标Host | Storm UI 的 IPv4、IPv6 或域名。注意⚠️不带协议头(eg: https://, http://)。 |
| 任务名称   | 标识此监控的名称，名称需要保证唯一性。                                      |
| 端口     | Storm UI 的 HTTP 端口，默认为 8080。                               |
| 启动SSL  | 是否通过 HTTPS 访问 Storm UI。                                   |
| 采集间隔   | 监控周期性采集数据间隔时间，单位秒，可设置的最小间隔为30秒。                          |
| 是否探测   | 新增监控前是否先探测检查监控可用性，探测成功才会继续新增修改操作。                        |
| 描述备注   | 更多标识和描述此监控的备注信息，用户可以在这里备注信息。                             |

## 采集指标

### 指标集合：clusterSummary

|          指标名称          | 指标单位 |       指标帮助描述       |
|------------------------|------|--------------------|
| stormVersion           | 无    | Storm 版本           |
| supervisors            | 无    | 监督节点运行数量           |
| topologies             | 无    | 拓扑运行数量             |
| slotsTotal             | 无    | 工作槽总数              |
| slotsUsed              | 无    | 已用工作槽数量            |
| slotsFree              | 无    | 可用工作槽数量            |
| executorsTotal         | 无    | 执行者数量              |
| tasksTotal             | 无    | 任务总数               |
| totalMem               | MB   | 集群中的内存总量           |
| totalCpu               | 无    | 集群中的CPU总量          |
| availMem               | MB   | 集群中的可用内存量          |
| availCpu               | 无    | 集群中的可用CPU数量        |
| memAssignedPercentUtil | %    | 集群中分配的内存资源利用率百分比   |
| cpuAssignedPercentUtil | %    | 集群中分配的CPU资源利用率百分比  |
