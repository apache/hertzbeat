---
id: cisco_switch
title: 监控：思科通用交换机
sidebar_label: 思科通用交换机
keywords: [ 开源监控系统, 网络监控, 思科通用交换机监控 ]
---

> 通过 SNMP 协议对思科交换机的通用指标（可用性、系统信息、端口流量等）进行采集监控。

**使用协议：SNMP**

## 监控前操作

请确保思科交换机已启用 SNMP（v1、v2c 或 v3），并且 HertzBeat 采集器所在主机能够访问交换机的 UDP `161` 端口（或自定义 SNMP 端口）。

以 Cisco IOS / IOS-XE 交换机为例：

- **SNMPv2c**：配置只读团体字，例如 `snmp-server community <your-community> RO`。
- **SNMPv3**：配置 SNMPv3 组与用户，并确保认证算法（`MD5`/`SHA1`）和加密算法（`DES`/`AES128`）与 HertzBeat 监控配置保持一致。

## 配置参数

| 参数名称                | 参数帮助描述 |
| ----------------------- | ------------ |
| 目标Host                | 被监控的对端 IPv4、IPv6 或域名。注意：不带协议头（如 `https://`、`http://`）。 |
| 任务名称                | 标识此监控的名称，名称需要保证唯一性。 |
| 端口                    | 目标交换机的 SNMP 端口号，默认为 `161`。 |
| SNMP 版本               | 所使用的 SNMP 协议版本：`SNMPv1`、`SNMPv2c` 或 `SNMPv3`。 |
| SNMP 团体字             | 用于 `SNMPv1` 和 `SNMPv2c` 的认证字符串（监控查询仅需只读团体字）。 |
| SNMP username           | 用于 `SNMPv3` 的安全用户名。 |
| SNMP contextName        | 用于 `SNMPv3`，确定被管理设备的 MIB 视图上下文名称。 |
| SNMP authPassword       | 用于 `SNMPv3` 的认证密码。 |
| authPassword 加密方式   | 用于 `SNMPv3` 的认证加密算法：`MD5` 或 `SHA1`。 |
| SNMP privPassphrase     | 用于 `SNMPv3` 的数据加密密码。 |
| privPassword 加密方式   | 用于 `SNMPv3` 的数据加密算法：`DES` 或 `AES128`。 |
| 超时时间(ms)            | 查询无响应时的超时时间，单位毫秒，默认 `6000`。 |
| 采集间隔                | 监控周期性采集数据的时间间隔，单位为秒，最小间隔为 `30` 秒。 |
| 描述备注                | 用于添加关于监控的额外标识和描述信息。 |

## 采集指标

本文档介绍内置模板 `app-cisco_switch.yml` 中查询的标准 MIB-II 监控指标。

### 指标集合：`system`（系统信息）

| 指标名称     | 指标单位 | 指标帮助描述 |
| ------------ | -------- | ------------ |
| name         | 无       | 交换机主机名称（`sysName`，OID `1.3.6.1.2.1.1.5.0`）。 |
| descr        | 无       | 交换机硬件、操作系统及软件版本描述信息（`sysDescr`，OID `1.3.6.1.2.1.1.1.0`）。 |
| uptime       | 无       | 交换机网络管理部分自上次初始化以来的运行时长（`sysUpTime`，OID `1.3.6.1.2.1.1.3.0`）。 |
| location     | 无       | 交换机物理位置（`sysLocation`，OID `1.3.6.1.2.1.1.6.0`）。 |
| contact      | 无       | 交换机联系人信息（`sysContact`，OID `1.3.6.1.2.1.1.4.0`）。 |
| responseTime | ms       | SNMP 查询响应时间。 |

### 指标集合：`interfaces`（接口详情）

| 指标名称     | 指标单位 | 指标帮助描述 |
| ------------ | -------- | ------------ |
| index        | 无       | 接口唯一编号（`ifIndex`，OID `1.3.6.1.2.1.2.2.1.1`）。 |
| descr        | 无       | 接口名称及描述信息（`ifDescr`，OID `1.3.6.1.2.1.2.2.1.2`）。 |
| mtu          | byte     | 接口最大传输单元大小（`ifMtu`，OID `1.3.6.1.2.1.2.2.1.4`）。 |
| speed        | MB/s     | 接口估计带宽速率（`ifSpeed / 1000 / 1000`，OID `1.3.6.1.2.1.2.2.1.5`）。 |
| in_octets    | MByte    | 接口入方向总流量（`ifInOctets / 1000 / 1000`，OID `1.3.6.1.2.1.2.2.1.10`）。 |
| in_discards  | 无       | 接口入方向无错误但被丢弃的报文数（`ifInDiscards`，OID `1.3.6.1.2.1.2.2.1.13`）。 |
| in_errors    | 无       | 接口入方向因错误无法送往上层协议的报文数（`ifInErrors`，OID `1.3.6.1.2.1.2.2.1.14`）。 |
| out_octets   | MByte    | 接口出方向总流量（`ifOutOctets / 1000 / 1000`，OID `1.3.6.1.2.1.2.2.1.16`）。 |
| out_discards | 无       | 接口出方向无错误但被丢弃的报文数（`ifOutDiscards`，OID `1.3.6.1.2.1.2.2.1.19`）。 |
| out_errors   | 无       | 接口出方向因错误无法发送的报文数（`ifOutErrors`，OID `1.3.6.1.2.1.2.2.1.20`）。 |
| admin_status | 无       | 接口配置管理状态：`up(1)`、`down(2)`、`testing(3)`（`ifAdminStatus`，OID `1.3.6.1.2.1.2.2.1.7`）。 |
| oper_status  | 无       | 接口当前运行状态：`up(1)`、`down(2)`、`testing(3)`、`unknown(4)`、`dormant(5)`、`notPresent(6)`、`lowerLayerDown(7)`（`ifOperStatus`，OID `1.3.6.1.2.1.2.2.1.8`）。 |
