---
id: hertzbeat_token
title: 监控：HertzBeat (Token)
sidebar_label: HertzBeat (Token)
keywords: [开源监控系统, HertzBeat监控, HertzBeat自监控, token]
---

> 监控 HertzBeat 服务的监控概要、内部队列、JVM 线程和 JVM 内存。该监控先用用户名和密码登录，再用返回的令牌访问其他接口。

## 监控前提

- 为监控任务分配的采集器必须能够访问目标 HertzBeat 服务。
- 准备一个在目标服务上拥有 `admin` 角色的账号。`/api/metrics` 和 `/actuator/**` 只允许 `admin` 角色访问。
- 如果目标服务启用了 HTTPS，请在监控配置中开启 SSL，并填写对应的 HTTPS 端口。

## 工作方式

1. `认证` 指标集合以 `POST` 方式把配置的请求 BODY 发送到 `/api/account/auth/form`，并从响应的 `$.data` 中读取 `token` 和 `refreshToken`。
2. 其他指标集合在请求头中携带 `Authorization: Bearer <token>`，访问以下接口：
   - `/api/summary`
   - `/api/metrics`
   - `/actuator/metrics/jvm.threads.states`
   - `/actuator/metrics/jvm.memory.used`

每次采集都会重新获取令牌。

## 配置参数

| 参数名称 | 参数帮助描述 |
|----------|--------------|
| 目标Host | HertzBeat 服务的 IPv4、IPv6 地址或域名。请勿包含 `http://` 或 `https://`。 |
| 任务名称 | 标识此监控的唯一名称。 |
| 端口 | HertzBeat 服务端口，默认端口为 `1157`。 |
| 启动SSL | 是否通过 HTTPS 访问目标服务。 |
| Content-Type | 登录请求的内容类型，请填写 `application/json`。 |
| 请求BODY | 登录请求的 BODY，例如 `{"type": 1, "identifier": "admin", "credential": "your-password"}`。`identifier` 为用户名，`credential` 为密码。 |
| 采集器 | 调度此监控任务进行数据采集的采集器。 |
| 采集间隔 | 周期性采集数据的时间间隔，单位为秒，最小间隔为 30 秒。 |
| 绑定标签 | 用于分类和管理监控资源的标签。 |
| 描述备注 | 此监控的补充说明。 |

## 采集指标

### 指标集合：认证

登录目标服务。这是可用性指标集合（优先级 0），其他指标集合使用它返回的令牌。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| token | 无 | 登录返回的访问令牌。 |
| refreshToken | 无 | 登录返回的刷新令牌。 |

### 指标集合：概要信息

展示目标 HertzBeat 服务所管理的各类监控概况，每种监控类型一行。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| app | 无 | 监控类型。 |
| category | 无 | 监控类型所属类别。 |
| status | 无 | `/api/summary` 不会为每种监控类型设置状态，因此该字段不表示可用性。请使用 `availableSize` 和 `Size`。 |
| Size | 无 | 此类型的监控总数。 |
| availableSize | 无 | 此类型中可用的监控数量。 |

### 指标集合：内部队列

展示 HertzBeat 内部数据队列当前的长度。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| responseTime | ms | 内部指标接口的响应时间。 |
| metricsDataToAlertQueue | 无 | 等待告警模块处理的指标数量。 |
| metricsDataToStorageQueue | 无 | 等待写入存储的指标数量。 |
| logEntryQueue | 无 | 等待告警模块处理的日志条目数量。 |
| logEntryToStorageQueue | 无 | 等待写入存储的日志条目数量。 |

只有当目标服务使用内存数据队列（`common.queue.type: memory`，默认值）时才会返回队列长度。使用 Kafka 或 Redis 队列时，`/api/metrics` 不返回队列长度，这些指标为空。

### 指标集合：线程

展示各 JVM 线程状态对应的线程数量。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| state | 无 | JVM 线程状态。 |
| number | 无 | 处于此状态的线程数量。 |

### 指标集合：内存使用

展示各 JVM 内存空间的内存使用量。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| space | 无 | JVM 内存空间名称。 |
| mem_used | MB | 此空间已使用的内存。 |

## 常见问题

- 如果 `认证` 指标集合没有返回令牌，请检查请求 BODY 和 Content-Type 参数，以及 BODY 中的用户名和密码。
- 如果内部队列、线程或内存使用指标集合返回 `403`，说明该账号没有 `admin` 角色。
- 使用远程采集器时，除非 HertzBeat 与该采集器运行在同一主机上，否则不要使用 `localhost`。
