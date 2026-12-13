---
id: redfish
title: 监控 Redfish 服务器
sidebar_label: Redfish
keywords: [开源监控系统, 开源服务器监控, Redfish 监控, BMC 监控]
---

> 对 BMC 提供 Redfish 服务的服务器，采集和监控其机箱、电池和风扇状态。

**使用协议：Redfish**

## 监控前操作

HertzBeat 通过 HTTPS 连接服务器 BMC 的 Redfish 服务。它先将用户名和密码发送到 `/redfish/v1/SessionService/Sessions` 创建会话，再使用会话令牌读取以下资源：

| 指标集合    | Redfish 资源                                                                                                                 |
|---------|----------------------------------------------------------------------------------------------------------------------------|
| Chassis | `/redfish/v1/Chassis` 的成员                                                                                                  |
| Battery | `/redfish/v1/Chassis/{ChassisId}/PowerSubsystem/Batteries` 的成员                                                             |
| Fan     | `/redfish/v1/Chassis/{ChassisId}/ThermalSubsystem/Fans` 的成员；BMC 不提供 `ThermalSubsystem` 时，读取 `/redfish/v1/Chassis/{ChassisId}/Thermal` 的 `Fans` 数组 |

1. 确认 BMC 已启用 Redfish 服务，且 HertzBeat 采集器可以访问其 HTTPS 端口。
2. 准备一个可以登录 Redfish 并读取上述资源的 BMC 账号。
3. 在 HertzBeat 中添加 Redfish 监控，填写 BMC 地址、端口和账号。

## 配置参数

|  参数名称  |                       参数帮助描述                        |
|--------|------------------------------------------------------|
| 目标Host | BMC 的 IPv4、IPv6 或域名。注意⚠️不带协议头(eg: https://, http://)。 |
| 任务名称   | 标识此监控的名称，名称需要保证唯一性。                                  |
| 端口     | Redfish 服务的 HTTPS 端口，默认为 443。                         |
| 用户名    | 用于创建 Redfish 会话的 BMC 账号。                              |
| 密码     | BMC 账号的密码。                                           |
| 查询超时时间 | 隐藏参数。Redfish 请求的超时时间，单位毫秒，默认为 6000。                  |
| 采集间隔   | 监控周期性采集数据间隔时间，单位秒，可设置的最小间隔为30秒。                      |
| 是否探测   | 新增监控前是否先探测检查监控可用性，探测成功才会继续新增修改操作。                    |
| 描述备注   | 更多标识和描述此监控的备注信息，用户可以在这里备注信息。                         |

## 采集指标

Redfish 属性列表示每个指标读取的资源属性。

### 指标集合：Chassis

|  指标名称  | 指标单位 |  指标帮助描述  |   Redfish 属性    |
|--------|------|----------|-----------------|
| id     | 无    | 机箱唯一标识符  | `@odata.id`     |
| name   | 无    | 机箱名称     | `Name`          |
| type   | 无    | 机箱类型     | `ChassisType`   |
| state  | 无    | 机箱状态     | `Status.State`  |
| health | 无    | 机箱健康状态   | `Status.Health` |

### 指标集合：Battery

|     指标名称      | 指标单位 |  指标帮助描述  |   Redfish 属性    |
|---------------|------|----------|-----------------|
| id            | 无    | 电池唯一标识符  | `@odata.id`     |
| name          | 无    | 电池名称     | `Name`          |
| state         | 无    | 电池状态     | `Status.State`  |
| health        | 无    | 电池健康状态   | `Status.Health` |
| charge_status | 无    | 电池充电状态   | `ChargeState`   |

### 指标集合：Fan

|    指标名称     | 指标单位 |  指标帮助描述  |       Redfish 属性        |
|-------------|------|----------|-------------------------|
| id          | 无    | 风扇唯一标识符  | `@odata.id`             |
| name        | 无    | 风扇名称     | `Name`                  |
| state       | 无    | 风扇状态     | `Status.State`          |
| health      | 无    | 风扇健康状态   | `Status.Health`         |
| temperature | %    | 风扇转速百分比  | `SpeedPercent.Reading`  |
| speed       | RPM  | 风扇转速     | `SpeedPercent.SpeedRPM` |

对于从旧版 `Thermal` 资源读取的风扇，当 `ReadingUnits` 为 `RPM` 时，`speed` 取自 `Reading`，`temperature` 为空。
