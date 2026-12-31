---
id: tplink_switch
title: 监控：TP-LINK 通用交换机
sidebar_label: TP-LINK 通用交换机
keywords: [开源监控系统, 网络监控, TP-LINK 交换机监控]
---

采集支持 SNMP 的 TP-LINK 交换机的可用性、系统信息及各接口的计数器指标。

**使用协议：SNMP**（参见 [SNMP 协议自定义监控](../advanced/extend-snmp.md)）。

## 配置参数

在目标交换机上启用 SNMP，确保采集器能够访问其 SNMP 端口，并配置只读 SNMP 访问权限。在 HertzBeat 中选择 **新建 TP-LINK通用交换机**，填写与交换机配置相匹配的参数。

| 参数名称 | 参数帮助描述 |
|----------|--------------|
| 目标Host | 被监控交换机的 IPv4 地址、IPv6 地址或主机名，不带协议头。 |
| 端口 | SNMP 端口，默认 161。 |
| SNMP 版本 | SNMPv1、SNMPv2c 或 SNMPv3，与交换机配置一致。 |
| SNMP 团体字 | SNMPv1 或 SNMPv2c 的只读团体字。 |
| SNMP username | SNMPv3 用户名。 |
| SNMP contextName | SNMPv3 上下文名称（若交换机已配置）。 |
| SNMP authPassword | SNMPv3 认证密码（按需配置）。 |
| authPassword 加密方式 | SNMPv3 认证算法：MD5 或 SHA1，与交换机配置一致。 |
| SNMP privPassphrase | SNMPv3 隐私保护密码（按需配置）。 |
| privPassword 加密方式 | SNMPv3 隐私保护算法：DES 或 AES128，与交换机配置一致。 |
| 超时时间(ms) | SNMP 采集超时时间，单位为毫秒，默认 6000。 |

## 采集指标

### 指标集合：system

系统信息优先采集，用于判断监控可用性。系统信息采集成功后，再调度接口指标的采集。

| 指标名称 | 指标帮助描述 |
|----------|--------------|
| `name` | 系统名称。 |
| `descr` | 系统描述。 |
| `uptime` | 系统网络管理部分自上次初始化以来的时长。 |
| `location` | 配置的系统位置。 |
| `contact` | 配置的系统联系人。 |
| `responseTime` | SNMP 响应时间，单位为毫秒。 |

### 指标集合：interfaces

| 指标名称 | 指标帮助描述 |
|----------|--------------|
| `index` | 接口索引。 |
| `descr` | 接口描述，作为指标标签。 |
| `mtu` | 最大传输单元，单位为字节。 |
| `speed` | 接口报告的链路速率（来自 ifSpeed）。 |
| `in_octets` | 接收的累计字节数，转换为十进制 MB。 |
| `in_discards` | 未发生错误但被丢弃的入方向数据包数。 |
| `in_errors` | 发生错误的入方向数据包数。 |
| `out_octets` | 发送的累计字节数，转换为十进制 MB。 |
| `out_discards` | 未发生错误但被丢弃的出方向数据包数。 |
| `out_errors` | 因错误无法发送的出方向数据包数。 |
| `admin_status` | 接口配置的管理状态。 |
| `oper_status` | 接口当前的运行状态。 |

字节指标为累计计数器，并非实时流量速率。

## 故障排查

若监控不可用，请检查采集器到 SNMP 端口的连通性、SNMP 版本、访问配置和超时时间。若系统信息正常但缺少接口数据，请确认只读访问权限允许查询交换机的接口表。
