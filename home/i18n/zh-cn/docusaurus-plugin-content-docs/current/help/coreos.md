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
| hostname | 主机名 |
| os | 操作系统 |
| version | CoreOS 版本 |
| kernel | 内核版本 |
| cpu_model | CPU 型号 |
| num_cpus | CPU 核数 |
| processor_frequency | 主频 |
| total_memory | 内存总量 |
| used_memory | 已用内存 |
| free_memory | 空闲内存 |
| swap_total | 交换分区总量 |
| swap_free | 交换分区空闲量 |
| cache_memory | 缓存大小 |
| buffer_memory | buffer 大小 |
| run_time | 运行时间 |
| process_count | 进程数 |
| boot_time | 启动时间 |
| load_average_1min | 1 分钟平均负载 |
| load_average_5min | 5 分钟平均负载 |
| load_average_15min | 15 分钟平均负载 |

#### 指标集：cpu

| 指标名称 | 指标描述 |
| --- | --- |
| usage | 使用率 |
| user | 使用率-用户空间 |
| system | 使用率-系统空间 |
| nice | nice 进程使用率 |
| idle | 空闲率 |
| iowait | 等待率 |
| irq | 硬中断 |
| softirq | 软中断 |
| steal | steal 率 |
| guest | guest 率 |
| guest_nice | guest nice 率 |

#### 指标集：memory

| 指标名称 | 指标描述 |
| --- | --- |
| usage | 内存使用率 |
| swap_usage | 交换分区使用率 |

#### 指标集：disk

| 指标名称 | 指标描述 |
| --- | --- |
| device_name | 设备名称 |
| usage | 磁盘使用率 |
| total | 总空间 |
| used | 已用空间 |
| free | 空闲空间 |
| avail | 可用空间 |
| percent | 挂载点使用率 |
| io_counters_read_bytes | 磁盘读取字节数 |
| io_counters_write_bytes | 磁盘写入字节数 |
| io_counters_read_time | 磁盘读取时间 |
| io_counters_write_time | 磁盘写入时间 |

#### 指标集：interface

| 指标名称 | 指标描述 |
| --- | --- |
| device_name | 接口名称 |
| mac_address | MAC 地址 |
| ipv4_address | IPv4 地址 |
| ipv6_address | IPv6 地址 |
| speed | 接口速率 |
| state | 接口状态 |
| bytes_recv | 接收字节数 |
| bytes_sent | 发送字节数 |
| packets_recv | 接收包数 |
| packets_sent | 发送包数 |
| errin | 接收错误包数 |
| errout | 发送错误包数 |
| dropin | 接收丢包数 |
| dropout | 发送丢包数 |

#### 指标集：disk_free

| 指标名称 | 指标描述 |
| --- | --- |
| device_name | 设备名称 |
| total | 总空间 |
| used | 已用空间 |
| free | 空闲空间 |
| percent | 使用率 |
| mount_point | 挂载点 |
| file_system | 文件系统类型 |

#### 指标集：top_cpu

| 指标名称 | 指标描述 |
| --- | --- |
| user | 用户 |
| pid | 进程 ID |
| cpu_percent | CPU 使用率 |
| mem_percent | 内存使用率 |
| command | 命令 |

#### 指标集：top_mem

| 指标名称 | 指标描述 |
| --- | --- |
| user | 用户 |
| pid | 进程 ID |
| cpu_percent | CPU 使用率 |
| mem_percent | 内存使用率 |
| command | 命令 |
