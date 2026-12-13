---
id: emqx
title: 监控 EMQX MQTT 消息服务器
sidebar_label: EMQX MQTT
keywords: [开源监控系统, 开源消息中间件监控, EMQX MQTT 消息服务器监控]
---

> 通过 REST API 采集和监控 EMQX MQTT 消息服务器 5.0+ 版本的通用指标。

**使用协议：HTTP**

## 监控前操作

HertzBeat 读取 EMQX 在 Dashboard 监听器上提供的 REST API（`/api/v5`），默认端口为 18083。该 API 使用 API 密钥认证：HertzBeat 将 API Key 和 Secret Key 作为 HTTP Basic 认证的用户名和密码发送。

1. 在 EMQX Dashboard 中创建 API 密钥，并记录其 API Key 和 Secret Key。
2. 使用该密钥检查 API 是否可以访问：

    ```shell
    curl -u <api-key>:<secret-key> "http://<emqx-host>:18083/api/v5/status?format=json"
    ```

3. 在 HertzBeat 中添加 EMQX 监控，填写地址、端口和密钥。

## 配置参数

|    参数名称    |                         参数帮助描述                          |
|------------|----------------------------------------------------------|
| 目标Host     | EMQX 节点的 IPv4、IPv6 或域名。注意⚠️不带协议头(eg: https://, http://)。   |
| 任务名称       | 标识此监控的名称，名称需要保证唯一性。                                      |
| 端口         | EMQX REST API 的端口，默认为 18083。                              |
| 启用HTTPS    | 是否通过 HTTPS 访问 REST API，默认为 false。                         |
| 认证方式       | REST API 的认证方式，目前仅支持 Basic Auth。                          |
| API Key    | EMQX API 密钥的 API Key，作为 Basic 认证的用户名。                     |
| Secret Key | EMQX API 密钥的 Secret Key，作为 Basic 认证的密码。                   |
| 采集间隔       | 监控周期性采集数据间隔时间，单位秒，可设置的最小间隔为30秒。                          |
| 是否探测       | 新增监控前是否先探测检查监控可用性，探测成功才会继续新增修改操作。                        |
| 描述备注       | 更多标识和描述此监控的备注信息，用户可以在这里备注信息。                             |

## 采集指标

### 指标集合：summary

从 `/api/v5/status?format=json` 采集。

|     指标名称      | 指标单位 |  指标帮助描述   |
|---------------|------|-----------|
| version       | 无    | 系统版本      |
| node_name     | 无    | 节点名称      |
| broker_status | 无    | Broker 状态 |
| app_status    | 无    | 应用状态      |

### 指标集合：metrics

从 `/api/v5/metrics?aggregate=true` 采集。每个指标由 EMQX 中对应的点分名称映射而来，例如 `client_connected` 来自 `client.connected`。

|        指标名称         | 指标单位 | 指标帮助描述 |
|---------------------|------|--------|
| client_connected    | 无    | 客户端连接  |
| client_disconnected | 无    | 客户端断开  |
| packets_sent        | 无    | 发送数据包  |
| packets_received    | 无    | 接收数据包  |
| bytes_sent          | 无    | 发送字节   |
| bytes_received      | 无    | 接收字节   |
| messages_sent       | 无    | 发送消息   |
| messages_acked      | 无    | 消息确认   |
| messages_delayed    | 无    | 延迟消息   |
| authorization_deny  | 无    | 授权拒绝   |
| client_authorize    | 无    | 客户端授权  |
| session_created     | 无    | 会话创建   |
| session_discarded   | 无    | 会话丢弃   |

### 指标集合：stats

从 `/api/v5/stats?aggregate=true` 采集。每个指标由 EMQX 中对应的点分名称映射而来，例如 `subscriptions_shared_count` 来自 `subscriptions.shared.count`。

|            指标名称            | 指标单位 |  指标帮助描述  |
|----------------------------|------|----------|
| channels_count             | 无    | 通道数      |
| channels_max               | 无    | 通道最大数    |
| connections_count          | 无    | 连接数      |
| connections_max            | 无    | 最大连接数    |
| delayed_count              | 无    | 延迟数      |
| delayed_max                | 无    | 最大延迟数    |
| live_connections_count     | 无    | 活动连接数    |
| live_connections_max       | 无    | 最大活动连接数  |
| retained_count             | 无    | 保留数      |
| retained_max               | 无    | 最大保留数    |
| sessions_count             | 无    | 会话数      |
| sessions_max               | 无    | 最大会话数    |
| suboptions_count           | 无    | 订阅选项数    |
| suboptions_max             | 无    | 最大订阅选项数  |
| subscribers_count          | 无    | 订阅者数     |
| subscribers_max            | 无    | 最大订阅者数   |
| subscriptions_count        | 无    | 订阅数      |
| subscriptions_max          | 无    | 最大订阅数    |
| subscriptions_shared_count | 无    | 共享订阅数    |
| subscriptions_shared_max   | 无    | 最大共享订阅数  |
| topics_count               | 无    | 主题数      |
| topics_max                 | 无    | 最大主题数    |
