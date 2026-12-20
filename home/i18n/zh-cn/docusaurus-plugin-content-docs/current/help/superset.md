---
id: superset
title: 监控：Apache Superset
sidebar_label: Apache Superset
keywords: [开源监控系统, Apache Superset监控, Superset健康检查]
---

> 采集和监控 Apache Superset 服务的健康状态与版本信息。

## 监控前操作

Superset 内置的 `/health` 和 `/version` 接口无需额外认证。请确保 HertzBeat 可以访问 Superset 的 HTTP 服务。如果 Superset 部署在反向代理之后，需要放行这两个接口，且不要为它们额外增加登录页面。

> `/version` 始终返回发布版本号。Git 提交 SHA 和构建号仅在 Superset 开启 `EXPOSE_BUILD_DETAILS_TO_USERS = True` 或请求由管理员发起时才会返回。HertzBeat 内置模板默认使用未认证请求，因此 `version_sha` 可能为空，`build_number` 的值可能为 `null`。

## 配置参数

| 参数名称 | 参数帮助描述 |
|----------|--------------|
| 目标Host | 被监控的 Superset 服务地址，支持 IPv4、IPv6 或域名。注意不要带 `http://` 或 `https://` 协议头。 |
| 任务名称 | 标识此监控的名称，名称需要保证唯一性。 |
| 端口 | Superset 对外提供的 HTTP 端口，默认值为 `8088`。 |
| 启用HTTPS | 是否通过 HTTPS 访问 Superset。 |
| 超时时间 | 设置连接未响应时的超时时间，单位毫秒，默认值为 `6000` 毫秒。 |
| 采集间隔 | 周期性采集数据的时间间隔，单位秒，可设置的最小间隔为 10 秒。 |
| 是否探测 | 新增监控前是否先探测检查监控可用性，探测成功才会继续新增或修改操作。 |
| 描述备注 | 用于标识和描述此监控的备注信息。 |

## 采集指标

### 指标集合：`superset_health`

该指标集合请求 `/health` 接口并检查服务可用性。Superset 成功时返回纯文本 `OK`，模板会统计响应正文中关键字 `OK` 的出现次数。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| responseTime | 毫秒 | `/health` 接口的响应时间。 |
| keyword | 无 | 响应正文中关键字 `OK` 的匹配次数。值为 `1` 表示返回了预期的健康检查文本。 |
| statusCode | 无 | `/health` 接口返回的 HTTP 状态码。HertzBeat 默认将 HTTP `200` 视为请求成功。 |

### 指标集合：`superset_version`

该指标集合请求 `/version` 接口并解析返回的 JSON 数据。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| version_string | 无 | Apache Superset 的发布版本号，该字段始终返回。 |
| version_sha | 无 | Superset 构建对应的 Git 提交 SHA，构建信息被隐藏时为空。 |
| build_number | 无 | Superset 软件包的构建号，未公开构建信息时值为 `null`。 |

## 常见问题

- 如果监控不可用，请检查目标 Host、端口和 HTTPS 设置，并确认 HertzBeat 采集器能够在不登录的情况下访问 `/health` 和 `/version`。
- 如果 `version_string` 可以正常采集，但 `version_sha` 或 `build_number` 为空，这是 Superset 默认的隐私保护行为，并非监控失败。需要这些构建信息时，可在 Superset 中开启 `EXPOSE_BUILD_DETAILS_TO_USERS`。
