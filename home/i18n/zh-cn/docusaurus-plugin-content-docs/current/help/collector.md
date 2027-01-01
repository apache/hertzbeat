---
id: collector
title: HertzBeat Collector
sidebar_label: 采集器
keywords: [监控, 可观测性, 采集器, 指标]
---

> HertzBeat Collector 是 Apache HertzBeat 中的轻量级数据采集模块，支持指标采集、高可用部署和云边协同。

## 简介

HertzBeat Collector 是 Apache HertzBeat™ 监控系统中的多功能轻量级指标采集模块。它旨在从各类监控目标采集监控数据，并将采集到的指标发送到 HertzBeat 主服务器，用于处理、告警和可视化。

借助采集器模块，您可以实现：

- **高可用**：部署多个采集器，即使部分采集器实例发生故障，也能持续监控
- **负载均衡**：将监控任务分发到多个采集器，提升性能
- **云边协同**：监控隔离网络中的资源，同时通过中心 HertzBeat 服务器统一管理

## Collector 架构

采集器模块采用模块化设计，便于针对各类监控场景轻松扩展。其架构包括：

1. **Collector 入口**：运行采集器模块的主入口，启动后由该入口执行采集任务。

2. **collector-basic**：包含 HTTP、JDBC、SSH、SNMP 等常见协议的实现。这类采集器通常不需要额外的专有依赖，可满足大多数基础监控需求。

3. **collector-common**：提供通用工具类和方法，例如可供其他模块复用的连接池和缓存机制。

4. **collector-xxx**：针对特定服务或协议的扩展模块（MongoDB、RocketMQ、Kafka、NebulaGraph 等）。这类模块通常需要各自服务相关的特定依赖。

## 支持的协议

HertzBeat Collector 支持丰富的监控协议：

| 协议类别 | 协议                                                                                  |
| -------- | ------------------------------------------------------------------------------------- |
| Web/API  | `http`, `ssl_cert`, `websocket`                                                       |
| 数据库   | `jdbc`, `redis`, `mongodb`, `memcached`                                               |
| 操作系统 | `ssh`, `ipmi`                                                                         |
| 网络     | `icmp` (ping), `telnet`, `snmp`, `modbus`                                             |
| 消息     | `mqtt`, `rocketmq`, `kafka`                                                           |
| 邮件     | `pop3`, `smtp`, `imap`                                                                |
| 云服务   | `prometheus`, `nebulagraph`, `ngql`                                                   |
| 其他     | `jmx`, `dns`, `ftp`, `ntp`, `udp`, `nginx`, `redfish`, `script`, `registry`, `httpsd` |

## 部署方式

您可以根据自身环境和需求，通过多种方式部署 HertzBeat Collector。登录 HertzBeat Web 界面并进入采集器页面后，即可看到可用的部署方式。

参数说明：

- `-e IDENTITY=custom-collector-name`：（可选）为此采集器设置唯一标识，必须在所有采集器中唯一。
- `-e MODE=public`：设置运行模式（public 或 private），用于公共集群模式或私有云边模式。
- `-e MANAGER_HOST=192.168.1.100`：重要！设置 HertzBeat 主服务器的 IP 地址，请替换为实际服务器 IP。
- `-e MANAGER_PORT=1158`：（可选）设置 HertzBeat 主服务器的端口，默认值为 1158。
- `-v $(pwd)/ext-lib:/opt/hertzbeat-collector/ext-lib`：（可选）将外部 JDBC 驱动 jar 挂载到本地采集器。
- `-v $(pwd)/logs:/opt/hertzbeat-collector/logs`：（可选）将日志文件挂载到本地主机。

采集器镜像将 `/opt/hertzbeat-collector` 保持为与版本无关的根路径，因此 `logs` 和 `ext-lib` 挂载在升级前后保持稳定。

## 运行模式

HertzBeat Collector 支持两种运行模式：

### 公共模式（集群模式）

在公共模式下，采集器与 HertzBeat 主服务器组成集群。任务会自动分发到各采集器之间，从而提供高可用和负载均衡。

- 部署采集器时设置 `MODE=public`
- 所有采集器必须能够连接到 HertzBeat 主服务器
- 适合通过横向扩展处理大量监控任务

### 私有模式（云边模式）

在私有模式下，采集器运行在隔离网络中，同时仍向中心 HertzBeat 服务器上报数据。这样可以监控多个独立网络中的资源。

- 部署采集器时设置 `MODE=private`
- 采集器需要具备到 HertzBeat 服务器的出站连接，但不需要入站连接
- 适合跨数据中心、云服务商或网络段监控资源

## 配置参数

| 参数           | 说明                                | 默认值                |
| -------------- | ----------------------------------- | --------------------- |
| `identity`     | 采集器的唯一标识                    | 未设置时自动生成      |
| `mode`         | 运行模式（public/private）          | public                |
| `manager-host` | HertzBeat 服务器的 IP 地址          | IP                    |
| `manager-port` | HertzBeat 服务器的端口              | 1158                  |

## 集群消息认证

Manager 与独立部署的 Collector 使用带版本、绑定连接的 HMAC 信封来认证 Netty 集群消息。独立部署的 Collector 还需要与 Manager 相同的 AES `COMMON_SECRET` 才能处理加密的采集数据。请在两侧配置这两个值，并保持它们相互独立。

```yaml
common:
  secret: ${COMMON_SECRET:}

# Manager application.yml
scheduler:
  server:
    authentication:
      mode: required
      active-key-id: primary
      active-secret: ${CLUSTER_AUTH_ACTIVE_SECRET:}
      previous-key-id: ${CLUSTER_AUTH_PREVIOUS_KEY_ID:}
      previous-secret: ${CLUSTER_AUTH_PREVIOUS_SECRET:}
      max-clock-skew: 5m
      handshake-timeout: 3s

# Standalone Collector application.yml
collector:
  dispatch:
    entrance:
      netty:
        authentication:
          mode: required
          active-key-id: primary
          active-secret: ${CLUSTER_AUTH_ACTIVE_SECRET:}
          previous-key-id: ${CLUSTER_AUTH_PREVIOUS_KEY_ID:}
          previous-secret: ${CLUSTER_AUTH_PREVIOUS_SECRET:}
          max-clock-skew: 5m
          handshake-timeout: 3s
```

在 Manager 上使用 `scheduler.server.authentication` 块，在每个独立 Collector 上使用 `collector.dispatch.entrance.netty.authentication` 块。两侧的环境变量名刻意保持一致。

一次性生成这两个值，并将其保存到部署所用的密钥管理器中：

```shell
export COMMON_SECRET="$(openssl rand -hex 16)"
export CLUSTER_AUTH_ACTIVE_SECRET="$(openssl rand -hex 32)"
```

`openssl rand -hex 16` 会生成 32 个 ASCII 字节，可作为合法的 AES-256 `COMMON_SECRET`；AES 可接受的密钥长度严格为 16、24 或 32 字节。`openssl rand -hex 32` 会另外生成一个 64 字符的认证密钥，不得直接复用为 `COMMON_SECRET`。请在 Manager 和每个独立 Collector 上配置相同的这两个值，并在重启和升级过程中保留它们。空白、已知默认值、过短的认证密钥以及长度不合法的 AES 密钥会在启动时被拒绝。切勿将任一值写入镜像、命令历史或公开配置文件。

### 滚动升级

请按以下顺序操作，以避免中断采集：

1. 在更换二进制文件之前，先保留或建立相同且长度合法的 `COMMON_SECRET`，并在 Manager 和每个 Collector 上配置相同的独立 `CLUSTER_AUTH_ACTIVE_SECRET`。在所有节点上显式设置 `CLUSTER_AUTH_MODE=optional`。旧版本会忽略新增的认证属性。可选模式仅用于混合版本的滚动发布，并非正式发布的稳态默认值。
2. 先升级 Collector。处于可选模式的新 Collector 会对外发流量签名，而旧 Manager 会忽略新增的 protobuf 字段；新 Collector 会暂时接受旧 Manager 的未签名响应。
3. 升级 Manager 实例。可选模式的 Manager 会接受尚未升级的未签名 Collector，并向新 Collector 下发通道绑定质询。
4. 等待 `hertzbeat.cluster.message.authentication.legacy.accepted` 保持为 0，并排查所有 `hertzbeat.cluster.message.authentication.rejected` 原因。
5. 在两侧移除 `CLUSTER_AUTH_MODE=optional` 覆盖（或显式设置 `mode: required`）。强制模式会拒绝未签名的对端，是正式发布的默认值。

在旧 Collector 配置好新密钥和可选模式之前，不要先升级 Manager。前文所述的本地密钥变更会刻意停止 Manager 通过未认证的 Netty 发送加密密钥材料。虽然旧 Collector 可以在可选模式下与新 Manager 完成心跳交互，但该组合在功能上并不兼容：旧 Collector 无法获取 AES 密钥，因而无法解密带凭据的任务。这就是为什么“先升级 Collector”的顺序是强制要求，而不是建议。

### 密钥轮换

活动密钥用于签发新流量，上一密钥仅用于验证，从而实现双密钥过渡：

1. 在所有节点上将下一个密钥部署为 `previous-key-id` 和 `previous-secret`。
2. 逐步将该密钥设为活动密钥，同时保留旧密钥作为上一密钥。
3. 确认所有实例都在使用新的活动密钥后，移除旧密钥。

在轮换到独立的 32 字节认证密钥期间，可以临时将现有的 16 字节 `common.secret` 作为上一密钥提供。密钥 ID 必须互不相同，且不得包含密钥材料。

### 重放与时钟模型

Manager 会为每个 Netty 连接发送一次新的随机质询。该质询会被后续每次签名覆盖，因此从一个连接捕获的消息无法通过另一个 Manager 实例重放，也无法在重连后重放。有界本地缓存会拒绝活动连接上的重复签名，最多保存 65,536 个签名。如果单个进程在配置的重放窗口内接受的唯一消息数超过该上限，缓存淘汰可能使一条较早的重复消息在时间戳离开时钟偏移窗口之前通过。每连接的质询仍可阻止该消息在其他连接上重放。这种连接级绑定使多 Manager 部署无需共享的重放数据库。

认证时间戳使用配置的 `max-clock-skew`。请保持 Manager 与 Collector 的时钟同步。过期、未来、重放、未知密钥、格式错误、通道不匹配以及签名无效的消息，都会计入低基数的拒绝原因指标。

## Collector 管理

您可以通过 HertzBeat Web 界面管理采集器：

1. 进入概览页面查看所有已注册的采集器
2. 监控采集器状态（在线/离线）、指标任务和系统信息
3. 按需启用或停用采集器

## 高可用部署

要使用 HertzBeat 采集器实现高可用：

1. 在不同服务器或容器上部署多个采集器实例
2. 确保所有采集器的 `mode` 设置相同
3. 将所有采集器连接到同一个 HertzBeat 服务器
4. HertzBeat 会自动分发监控任务并处理故障转移

当某个采集器离线时，其任务会重新分配给其他可用的采集器。采集器恢复在线后，会根据当前负载分布接收新任务。

## 云边协同

跨隔离网络进行监控时：

1. 在中心管理网络中部署 HertzBeat Server
2. 在需要监控的每个隔离网络中部署采集器
3. 为采集器配置：
      - `MODE=private`
      - `MANAGER_HOST=` 指向中心 HertzBeat 服务器
4. 确保每个隔离网络都能以出站方式连接到中心服务器
5. 在中心 HertzBeat 控制台管理所有监控任务

## 高级特性

### 自定义协议支持

HertzBeat 的架构支持为采集器扩展自定义协议。开发者可以遵循项目的模块化设计创建新的采集器模块。

### 任务调度

采集器会根据任务优先级、可用资源和当前系统负载自动进行任务调度。任务会按智能优先级处理，确保关键监控优先执行。

### 资源利用

采集器设计轻量、对系统资源占用低，适合从低配边缘设备到高性能服务器的各种硬件部署。
