---
id: coreos
title: "监控：CoreOS 操作系统"
sidebar_label: CoreOS
keywords: [开源 coreos 监控, 开源 coreos 监控工具, fedora coreos 监控]
---

HertzBeat 可以通过 SSH 监控 CoreOS（Fedora CoreOS）操作系统，采集目标主机的 CPU、内存、磁盘、网络接口和进程等通用性能指标。

## 配置参数

| 参数名称 | 参数帮助描述 |
| --- | --- |
| host | 目标主机 IP 或主机名，必填 |
| port | SSH 端口，必填，默认 22，范围 [0, 65535] |
| timeout | 超时时间（毫秒），选填，默认 6000，范围 [400, 200000] |
| reuseConnection | 是否复用 SSH 连接，必填，默认 true |
| useProxy | 是否使用代理，必填，默认 false |
| username | SSH 用户名，必填 |
| password | SSH 密码，选填，与私钥二选一 |
| privateKey | SSH 私钥，选填，与密码二选一 |
| privateKeyPassphrase | 私钥口令，选填 |
| proxyHost | 代理主机 IP 或主机名，选填，useProxy 为 true 时使用 |
| proxyPort | 代理 SSH 端口，选填，默认 22，范围 [0, 65535] |
| proxyUsername | 代理 SSH 用户名，选填 |
| proxyPassword | 代理 SSH 密码，选填 |
| proxyPrivateKey | 代理 SSH 私钥，选填 |

### 数据采集指标

#### 指标集：basic

| 指标名称 | 指标描述 |
| --- | --- |
| hostname | 主机名称 |
| version | 操作系统版本 |
| uptime | 启动时间 |

#### 指标集：cpu

| 指标名称 | 指标描述 |
| --- | --- |
| info | 型号 |
| cores | 核数 |
| interrupt | 中断数 |
| load | 负载 |
| context_switch | 上下文切换 |
| usage | 使用率（%） |

#### 指标集：memory

| 指标名称 | 指标描述 |
| --- | --- |
| total | 总内存容量（Mb） |
| used | 用户程序内存量（Mb） |
| free | 空闲内存容量（Mb） |
| buff_cache | 缓存占用内存（Mb） |
| available | 剩余可用内存（Mb） |
| usage | 内存使用率（%） |

#### 指标集：disk

| 指标名称 | 指标描述 |
| --- | --- |
| disk_num | 磁盘总数 |
| partition_num | 分区总数 |
| block_write | 写磁盘块数 |
| block_read | 读磁盘块数 |
| write_rate | 磁盘写速率（iops） |

#### 指标集：interface

| 指标名称 | 指标描述 |
| --- | --- |
| interface_name | 网卡名称 |
| receive_bytes | 入站数据流量（Mb） |
| transmit_bytes | 出站数据流量（Mb） |

#### 指标集：disk_free

| 指标名称 | 指标描述 |
| --- | --- |
| filesystem | 文件系统 |
| used | 已使用量（Mb） |
| available | 可用量（Mb） |
| usage | 使用率（%） |
| mounted | 挂载点 |

#### 指标集：top_cpu_process

| 指标名称 | 指标描述 |
| --- | --- |
| pid | 进程ID |
| cpu_usage | CPU占用率（%） |
| mem_usage | 内存占用率（%） |
| command | 执行命令 |

#### 指标集：top_mem_process

| 指标名称 | 指标描述 |
| --- | --- |
| pid | 进程ID |
| mem_usage | 内存占用率（%） |
| cpu_usage | CPU占用率（%） |
| command | 执行命令 |
