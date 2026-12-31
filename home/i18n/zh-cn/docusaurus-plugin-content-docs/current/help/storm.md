---
id: storm
title: 监控：Storm
sidebar_label: Storm 监控
keywords: [开源监控系统, 开源 Storm 监控]
---

> 对 Apache Storm 的通用集群指标进行采集和监控。

## 配置参数

| 参数名称 | 参数帮助描述 |
| --- | --- |
| 监控Host | 被监控的对端 IPv4、IPv6 或域名。注意不要带协议头，例如 https:// 或 http://。 |
| 任务名称 | 标识此监控的名称，名称需要保证唯一性。 |
| 端口 | Storm UI 的访问端口，默认值为 8080。 |
| SSL | 是否对 Storm UI 连接开启 SSL，默认关闭。 |
| 采集间隔 | 监控周期性采集数据的间隔时间，单位为秒，最小可设置间隔为 10 秒。 |
| 是否探测 | 新增或修改监控前是否先探测检查监控可用性，探测成功才会继续操作。 |
| 描述备注 | 更多标识和描述此监控的备注信息，用户可以在这里备注信息。 |

## 快速开始

1. 在 HertzBeat 中选择新建 Apache Storm 监控。
2. 填写 Storm UI 的监控 Host 和端口。
3. 如果 Storm UI 使用 HTTPS，请开启 SSL。
4. 设置采集间隔并保存监控。
5. 进入监控详情页面查看集群概要指标。

### 采集指标

#### 指标集合：集群概要

| 指标名称 | 指标单位 | 指标帮助描述 |
| --- | --- | --- |
| stormVersion | 文本 | Apache Storm 版本。 |
| supervisors | 个 | 当前运行的 Supervisor 节点数量。 |
| topologies | 个 | 当前运行的 Topology 数量。 |
| slotsTotal | 个 | 工作槽总数。 |
| slotsUsed | 个 | 已使用的工作槽数量。 |
| slotsFree | 个 | 当前可用的工作槽数量。 |
| executorsTotal | 个 | Executor 总数。 |
| tasksTotal | 个 | Task 总数。 |
| totalMem | MB | 集群内存总量。 |
| totalCpu | CPU 单位 | 集群 CPU 资源总量。 |
| availMem | MB | 集群可用内存量。 |
| availCpu | CPU 单位 | 集群可用 CPU 资源量。 |
| memAssignedPercentUtil | % | 集群已分配内存资源的使用率。 |
| cpuAssignedPercentUtil | % | 集群已分配 CPU 资源的使用率。 |

> 指标来自 Apache Storm 的集群概要接口 `/api/v1/cluster/summary`。
