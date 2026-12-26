---
id: h3c_switch
title: 监控：华三通用交换机
sidebar_label: 华三通用交换机
keywords: [ 开源监控系统, 网络监控, 华三通用交换机监控, H3C ]
---

> 通过 SNMP 协议对华三（H3C）交换机的通用指标（可用性、系统信息、端口流量等）进行采集监控。

**使用协议：SNMP**

## 监控前操作

请确保华三交换机已启用 SNMP，并且 HertzBeat 采集器所在主机能够访问交换机的 UDP `161` 端口（或自定义 SNMP 端口）。

在华三 Comware 交换机上，SNMP Agent 默认关闭，执行任意一条 `snmp-agent` 开头的命令（`snmp-agent calculate-password` 除外）后会自动开启。启用 SNMP Agent 后，默认仅启用 SNMPv3，如果要使用团体字，需要手动启用 SNMPv1 或 SNMPv2c。
以下命令参考 [H3C S5560X-EI SNMP 配置指导（英文）](https://www.h3c.com/en/Support/Resource_Center/EN/Switches/Catalog/S5560X/S5560X-EI/Technical_Documents/Configure___Deploy/Configuration_Guides/H3C_CG-19048/11/202405/2137932_294551_0.htm)。不同型号和软件版本的命令参数可能有差异，请以设备对应的配置指导为准。

- **SNMPv2c**：启用 SNMPv2c，并创建只读团体字。

  ```text
  <H3C> system-view
  [H3C] snmp-agent sys-info version v2c
  [H3C] snmp-agent community read simple <your-community>
  ```

- **SNMPv3**：创建带认证和加密的 SNMPv3 组，再在该组下创建用户。认证算法（`md5`/`sha`）和加密算法（`des56`/`aes128`）需要与 HertzBeat 中选择的 `MD5`/`SHA1` 和 `DES`/`AES128` 保持一致。

  ```text
  <H3C> system-view
  [H3C] snmp-agent group v3 <your-group> privacy
  [H3C] snmp-agent usm-user v3 <your-username> <your-group> simple authentication-mode sha <auth-password> privacy-mode aes128 <priv-password>
  ```

以上示例为 VACM 模式。未指定 MIB 视图的团体字或 SNMPv3 组可以读取默认视图 `ViewDefault`，其中包含本模板用到的 `system` 和 `interfaces` 节点。FIPS 模式下不支持 SNMPv1 和 SNMPv2c。

## 配置参数

| 参数名称                | 参数帮助描述 |
| ----------------------- | ------------ |
| 目标Host                | 被监控的对端 IPv4、IPv6 或域名。注意：不带协议头（如 `https://`、`http://`）。 |
| 任务名称                | 标识此监控的名称，名称需要保证唯一性。 |
| 端口                    | 目标交换机的 SNMP 端口号，默认为 `161`。 |
| SNMP 版本               | 所使用的 SNMP 协议版本：`SNMPv1`、`SNMPv2c` 或 `SNMPv3`。 |
| SNMP 团体字             | 用于 `SNMPv1` 和 `SNMPv2c` 的认证字符串（监控查询仅需只读团体字）。 |
| SNMP username           | 用于 `SNMPv3` 的安全用户名。 |
| SNMP contextName        | 用于 `SNMPv3`，指定要在被管理设备上查询的上下文名称。 |
| SNMP authPassword       | 用于 `SNMPv3` 的认证密码。 |
| authPassword 加密方式   | 用于 `SNMPv3` 的认证算法：`MD5` 或 `SHA1`。 |
| SNMP privPassphrase     | 用于 `SNMPv3` 的数据加密密码。 |
| privPassword 加密方式   | 用于 `SNMPv3` 的数据加密算法：`DES` 或 `AES128`。 |
| 超时时间(ms)            | 查询无响应时的超时时间，单位毫秒，默认 `6000`。 |
| 采集间隔                | 监控周期性采集数据的时间间隔，单位为秒，最小间隔为 `10` 秒。 |
| 描述备注                | 用于添加关于监控的额外标识和描述信息。 |

## 采集指标

本文档介绍内置模板 `app-h3c_switch.yml` 中查询的标准 MIB-II 监控指标。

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
| descr        | 无       | 接口描述信息（`ifDescr`，OID `1.3.6.1.2.1.2.2.1.2`）。 |
| mtu          | byte     | 接口最大传输单元大小（`ifMtu`，OID `1.3.6.1.2.1.2.2.1.4`）。 |
| speed        | MB/s     | 接口估计带宽速率（`ifSpeed / 1000 / 1000`，OID `1.3.6.1.2.1.2.2.1.5`）。`ifSpeed` 的单位是 bit/s，因此该值实际为 Mbit/s，模板中显示的单位为 `MB/s`。 |
| in_octets    | MByte    | 接口入方向总流量（`ifInOctets / 1000 / 1000`，OID `1.3.6.1.2.1.2.2.1.10`）。 |
| in_discards  | 无       | 接口入方向无错误但被丢弃的报文数（`ifInDiscards`，OID `1.3.6.1.2.1.2.2.1.13`）。 |
| in_errors    | 无       | 接口入方向因错误无法送往上层协议的报文数（`ifInErrors`，OID `1.3.6.1.2.1.2.2.1.14`）。 |
| out_octets   | MByte    | 接口出方向总流量（`ifOutOctets / 1000 / 1000`，OID `1.3.6.1.2.1.2.2.1.16`）。 |
| out_discards | 无       | 接口出方向无错误但被丢弃的报文数（`ifOutDiscards`，OID `1.3.6.1.2.1.2.2.1.19`）。 |
| out_errors   | 无       | 接口出方向因错误无法发送的报文数（`ifOutErrors`，OID `1.3.6.1.2.1.2.2.1.20`）。 |
| admin_status | 无       | 接口配置状态：`up(1)`、`down(2)` 或 `testing(3)`（`ifAdminStatus`，OID `1.3.6.1.2.1.2.2.1.7`）。 |
| oper_status  | 无       | 接口当前运行状态：`up(1)`、`down(2)`、`testing(3)`、`unknown(4)`、`dormant(5)`、`notPresent(6)` 或 `lowerLayerDown(7)`（`ifOperStatus`，OID `1.3.6.1.2.1.2.2.1.8`）。 |
