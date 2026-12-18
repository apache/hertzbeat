---
id: api_code
title: 监控：API 业务状态码
sidebar_label: API 业务状态码
keywords: [开源监控系统, HTTP API监控, API业务状态码]
---

> 调用 HTTP API，并从 JSON 响应中读取业务状态码，例如 `{"code": 0, "msg": "success"}` 中的 `code` 字段。这是 API 自定义的状态码，不是 HTTP 状态码。

## 工作方式

每次采集发送一次 HTTP 请求，并把响应体解析为 JSON。

- 如果 HTTP 状态码不是 `200`、`201`、`202`、`300`、`301` 或 `302`，本次采集失败，并返回该状态码。
- 否则，配置的 JsonPath 对应的值写入 `code` 字段，请求耗时写入 `responseTime`。

如需在 API 返回错误码时告警，请为 `code` 字段配置阈值规则。

## 配置参数

| 参数名称 | 参数帮助描述 |
|----------|--------------|
| 目标Host | API 服务的 IPv4、IPv6 地址或域名。请勿包含 `http://` 或 `https://`。 |
| 任务名称 | 标识此监控的唯一名称。 |
| 端口 | API 服务端口，默认端口为 `80`。 |
| 请求方式 | HTTP 请求方法：`GET`、`POST`、`PUT` 或 `DELETE`。 |
| 相对路径 | 不含主机和端口的 API 路径，例如 `/v2/book/bar`。 |
| 启用HTTPS | 是否通过 HTTPS 调用 API。开启后请把端口改为 HTTPS 端口，通常为 `443`。 |
| JsonPath解析状态码路径 | 响应中业务状态码的 JsonPath，默认值为 `$.code`。请使用以 `$.` 开头的路径，例如 `$.result.status`。 |
| 采集器 | 调度此监控任务进行数据采集的采集器。 |
| 采集间隔 | 周期性采集数据的时间间隔，单位为秒，最小间隔为 30 秒。 |
| 绑定标签 | 用于分类和管理监控资源的标签。 |
| 描述备注 | 此监控的补充说明。 |

### 高级参数

| 参数名称 | 参数帮助描述 |
|----------|--------------|
| 超时时间(ms) | 等待响应的最长时间，单位为毫秒。 |
| 请求Headers | HTTP 请求头。 |
| 查询Params | HTTP 查询参数。 |
| Content-Type | 请求体的内容类型。 |
| 请求BODY | 请求体，仅在请求方式为 `POST` 或 `PUT` 时显示。 |
| 认证方式 | 认证方式：Basic Auth、Digest Auth 或 Bearer Token。 |
| 用户名 | Basic Auth 或 Digest Auth 的用户名。 |
| 密码 | Basic Auth 或 Digest Auth 的密码。 |
| 认证Token | Bearer Token 认证使用的令牌。 |
| 计数关键字 | 此监控类型不使用该参数，`状态` 指标集合没有关键字计数字段。 |

## 采集指标

### 指标集合：状态

| 指标名称 | 指标单位 | 指标帮助描述 |
|----------|----------|--------------|
| responseTime | ms | API 的响应时间。 |
| code | 无 | 按配置的 JsonPath 从响应中读取的业务状态码。路径不匹配时为空。 |

## 示例

假设 `https://api.example.com/v1/health` 返回：

```json
{"result": {"status": "OK"}, "message": "healthy"}
```

将目标Host设置为 `api.example.com`，端口设置为 `443`，开启 HTTPS，相对路径设置为 `/v1/health`，JsonPath解析状态码路径设置为 `$.result.status`。`code` 字段将显示 `OK`。
