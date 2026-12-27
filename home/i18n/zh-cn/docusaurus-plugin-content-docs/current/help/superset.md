---
id: superset
title: 监控：Apache Superset
sidebar_label: Apache Superset
keywords: [开源监控系统, Apache Superset监控, Superset健康检查]
---

> 采集 Apache Superset 服务健康状态，并在支持的版本上采集版本信息。

## 已验证版本范围

本模板已对照 Apache Superset 上游源码标签 `5.0.0`、`6.0.0`、`6.1.0` 和 `7.0.0rc1` 进行核对。

| 能力 | 已验证的上游行为 |
|------|------------------|
| `/health` | `5.0.0`、`6.0.0`、`6.1.0` 均提供，返回纯文本 `OK`。 |
| `/version` | `6.1.0` 新增；`5.0.0` 和 `6.0.0` 未提供该接口。 |
| 构建信息可见性控制 | 存在于 `7.0.0rc1` 和当前上游 master；`6.1.0` 不存在该控制，会直接返回未脱敏的 `get_version_metadata()`。 |

## 监控前操作

请确保 HertzBeat 可以访问 Superset 的 HTTP 服务。如果 Superset 部署在反向代理之后，需要放行 `/health`；安装版本提供 `/version` 时也应放行该接口，且不要为它们额外增加登录页面。Superset 内置健康检查接口无需额外认证。

### 未提供 `/version` 的 Superset 版本

HertzBeat 会先检查 HTTP 状态码，再解析 JSON。在上游 Superset `5.0.0` 和 `6.0.0` 中，`GET /version` 未提供并返回 HTTP `404`，因此 `superset_version` 指标集合会显示采集失败，而不会显示为空的版本结果。由于 `superset_health` 是优先级为 0 的可用性指标且采集成功，监控任务仍保持可用，后续采集周期会继续采集 `/health`。完整版本指标应仅在 Superset `6.1.0` 或更高版本上使用。

> **构建信息可见性：** 在上游 `7.0.0rc1` 和当前 master 中，发布版本号始终返回，而 Git 提交 SHA 和构建号仅在开启 `EXPOSE_BUILD_DETAILS_TO_USERS = True` 或请求由管理员发起时才会返回。Superset `6.1.0` 没有实现该可见性控制，会直接返回完整的 `get_version_metadata()` 响应。HertzBeat 模板使用未认证请求，因此在较新版本上，除非部署明确公开相关信息，否则 `version_sha` 可能为空，`build_number` 的值可能为 `null`。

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

该指标集合请求 `/version` 接口并解析返回的 JSON 数据。该接口自 Superset `6.1.0` 起提供；较早版本中接口返回 HTTP `404`，因此该指标集合会采集失败。

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| version_string | 无 | Apache Superset 的发布版本号。 |
| version_sha | 无 | Superset 构建对应的 Git 提交 SHA。Superset `6.1.0` 直接返回该信息；具有可见性控制的较新版本可能对未认证请求隐藏该值。 |
| build_number | 无 | Superset 软件包的构建号。Superset `6.1.0` 直接返回该信息；具有可见性控制的较新版本可能对未认证请求返回 `null`。 |

## 常见问题

- 如果监控不可用，请检查目标 Host、端口和 HTTPS 设置，并确认 HertzBeat 采集器能够在不登录的情况下访问 `/health`。
- 在 Superset `5.0.0` 和 `6.0.0` 中，`superset_version` 指标集合失败属于预期现象，因为 `/version` 不存在；健康数据仍然可用，版本采集需要 Superset `6.1.0` 或更高版本。
- 在实现 `EXPOSE_BUILD_DETAILS_TO_USERS` 的版本中，如果 `version_string` 可正常采集，但 `version_sha` 或 `build_number` 为空，可在需要时开启该配置。Superset `6.1.0` 不适用这一脱敏行为。
