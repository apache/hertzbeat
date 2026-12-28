---
id: coreos
title: "Monitoring: CoreOS Operating System"
sidebar_label: CoreOS
keywords: [open source coreos monitoring, open source coreos monitor, fedora coreos monitoring]
---

HertzBeat can monitor the CoreOS (Fedora CoreOS) operating system via SSH. It collects general performance metrics such as CPU, memory, disk, network interface and process information from the target host.

## Configuration Parameters

| Parameter Name | Parameter Help Description |
| --- | --- |
| host | Target host IP or hostname, required |
| port | SSH port, required, default 22, range [0, 65535] |
| timeout | Timeout in milliseconds, optional, default 6000, range [400, 200000] |
| reuseConnection | Whether to reuse the SSH connection, required, default true |
| useProxy | Whether to use a proxy, required, default false |
| username | SSH username, required |
| password | SSH password, optional, use either password or private key |
| privateKey | SSH private key, optional, use either password or private key |
| privateKeyPassphrase | Passphrase of the private key, optional |
| proxyHost | Proxy host IP or hostname, optional, used when useProxy is true |
| proxyPort | Proxy SSH port, optional, default 22, range [0, 65535] |
| proxyUsername | Proxy SSH username, optional |
| proxyPassword | Proxy SSH password, optional |
| proxyPrivateKey | Proxy SSH private key, optional |

### Data Collection Metrics

#### Metric Set: basic

| Metric Name | Metric Description |
| --- | --- |
| hostname | Host Name |
| version | System Version |
| uptime | Uptime |

#### Metric Set: cpu

| Metric Name | Metric Description |
| --- | --- |
| info | Info |
| cores | Cores |
| interrupt | Interrupt |
| load | Load |
| context_switch | Context Switch |
| usage | Usage (%) |

#### Metric Set: memory

| Metric Name | Metric Description |
| --- | --- |
| total | Total Memory (Mb) |
| used | User Program Memory (Mb) |
| free | Free Memory (Mb) |
| buff_cache | Buff Cache Memory (Mb) |
| available | Available Memory (Mb) |
| usage | Memory Usage (%) |

#### Metric Set: disk

| Metric Name | Metric Description |
| --- | --- |
| disk_num | Disk Num |
| partition_num | Partition Num |
| block_write | Block Write |
| block_read | Block Read |
| write_rate | Write Rate (iops) |

#### Metric Set: interface

| Metric Name | Metric Description |
| --- | --- |
| interface_name | Interface Name |
| receive_bytes | Receive Bytes (Mb) |
| transmit_bytes | Transmit Bytes (Mb) |

#### Metric Set: disk_free

| Metric Name | Metric Description |
| --- | --- |
| filesystem | Filesystem |
| used | Used (Mb) |
| available | Available (Mb) |
| usage | Usage (%) |
| mounted | Mounted |

#### Metric Set: top_cpu_process

| Metric Name | Metric Description |
| --- | --- |
| pid | PID |
| cpu_usage | CPU Usage (%) |
| mem_usage | Memory Usage (%) |
| command | Command |

#### Metric Set: top_mem_process

| Metric Name | Metric Description |
| --- | --- |
| pid | PID |
| mem_usage | Memory Usage (%) |
| cpu_usage | CPU Usage (%) |
| command | Command |
