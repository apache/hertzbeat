---
id: milvus
title: 监控 Milvus 向量数据库
sidebar_label: Milvus 向量数据库
keywords: [ 开源监控系统, 开源数据库监控, Milvus 向量数据库监控 ]
---

> 采集和监控 Milvus 向量数据库的通用性能指标。

**使用协议：HTTP（Prometheus 文本格式）**

Milvus 提供兼容 Prometheus 的指标接口。HertzBeat 通过 HTTP 直接抓取该接口，无需 SDK 或 Agent。

**默认地址：** `http://<host>:9091/metrics`

请确保 HertzBeat 采集器可以访问 Milvus 的指标端口（默认 `9091`）。您可以手动检查：

```bash
curl http://<milvus-host>:9091/metrics
```

通过 Helm 部署在 Kubernetes 上的 Milvus 默认暴露该端口，单机部署默认开启。

**参考：** [https://milvus.io/docs/monitor.md](https://milvus.io/docs/monitor.md)

## 配置参数

|  参数名称  |                       参数帮助描述                       |
|--------|----------------------------------------------------|
| 目标Host | 被监控的 IPv4、IPv6 或域名。注意⚠️不带协议头(eg: https://, http://)。 |
| 任务名称   | 标识此监控的名称，名称需要保证唯一性。                                |
| 端口     | Milvus 指标端口，默认为 `9091`。                             |
| 查询超时时间 | 指标请求的超时时间，单位毫秒，默认为 `6000`。                         |
| 采集间隔   | 监控周期性采集数据间隔时间，单位秒，可设置的最小间隔为30秒。                    |
| 是否探测   | 新增监控前是否先探测检查监控可用性，探测成功才会继续新增修改操作。                  |
| 描述备注   | 更多标识和描述此监控的备注信息，用户可以在这里备注信息。                       |

## 采集指标

### 指标集合：milvus_proxy_req_count

*优先级 0，最先采集，用于判断可用性。*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| function_name | | 代理上调用的 RPC 函数名称 |
| status | | 请求结果状态（如 `OK`、`fail`） |
| value | | 请求数 |

### 指标集合：milvus_proxy_slow_query_count

*优先级 1*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| function_name | | 慢查询的 RPC 函数名称 |
| value | | 记录的慢查询数 |

### 指标集合：milvus_proxy_search_vectors_count

*优先级 2*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| value | | 搜索向量累计数 |

### 指标集合：milvus_proxy_insert_vectors_count

*优先级 3*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| value | | 插入向量累计数 |

### 指标集合：milvus_proxy_sq_latency_bucket

*优先级 4，搜索/查询请求延迟直方图分桶。*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| le_label | | 分桶上限，取自 Prometheus 的 `le` 标签（如 `1`、`5`、`+Inf`） |
| value | ms | 该分桶的值：延迟不超过 `le_label` 的请求累计数 |

### 指标集合：milvus_proxy_mutation_latency_bucket

*优先级 5，写入/删除请求延迟直方图分桶。*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| le_label | | 分桶上限，取自 Prometheus 的 `le` 标签 |
| value | ms | 该分桶的值：延迟不超过 `le_label` 的写入请求累计数 |

### 指标集合：milvus_querynode_collection_num

*优先级 6*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| node_id | | 查询节点 ID |
| value | | 该节点当前已加载的集合数 |

### 指标集合：milvus_querynode_entity_num

*优先级 7*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| node_id | | 查询节点 ID |
| value | | 该节点当前已加载的实体数 |

### 指标集合：milvus_rootcoord_collection_num

*优先级 8*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| value | | RootCoord 管理的集合总数 |

### 指标集合：milvus_rootcoord_partition_num

*优先级 9*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| value | | RootCoord 管理的分区总数 |

### 指标集合：milvus_rootcoord_dml_req_count

*优先级 10*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| status | | DML 请求结果状态 |
| value | | DML（插入/删除）请求总数 |

### 指标集合：milvus_rootcoord_ddl_req_count

*优先级 11*

| 指标名称 | 指标单位 | 指标帮助描述 |
|---|---|---|
| status | | DDL 请求结果状态 |
| value | | DDL（Schema/集合）请求总数 |
