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
| hostname | Host name |
| os | Operating system |
| version | CoreOS version |
| kernel | Kernel version |
| cpu_model | CPU model |
| num_cpus | Number of CPUs |
| processor_frequency | Processor frequency |
| total_memory | Total memory |
| used_memory | Used memory |
| free_memory | Free memory |
| swap_total | Total swap |
| swap_free | Free swap |
| cache_memory | Cache memory |
| buffer_memory | Buffer memory |
| run_time | Running time |
| process_count | Number of processes |
| boot_time | Boot time |
| load_average_1min | Load average in 1 minute |
| load_average_5min | Load average in 5 minutes |
| load_average_15min | Load average in 15 minutes |

#### Metric Set: cpu

| Metric Name | Metric Description |
| --- | --- |
| usage | CPU usage |
| user | CPU usage in user space |
| system | CPU usage in system space |
| nice | CPU usage of niced processes |
| idle | CPU idle rate |
| iowait | CPU iowait rate |
| irq | CPU hard interrupt rate |
| softirq | CPU soft interrupt rate |
| steal | CPU steal rate |
| guest | CPU guest rate |
| guest_nice | CPU guest nice rate |

#### Metric Set: memory

| Metric Name | Metric Description |
| --- | --- |
| usage | Memory usage |
| swap_usage | Swap usage |

#### Metric Set: disk

| Metric Name | Metric Description |
| --- | --- |
| device_name | Device name |
| usage | Disk usage |
| total | Total space |
| used | Used space |
| free | Free space |
| avail | Available space |
| percent | Mount point usage percent |
| io_counters_read_bytes | Bytes read from disk |
| io_counters_write_bytes | Bytes written to disk |
| io_counters_read_time | Disk read time |
| io_counters_write_time | Disk write time |

#### Metric Set: interface

| Metric Name | Metric Description |
| --- | --- |
| device_name | Interface name |
| mac_address | MAC address |
| ipv4_address | IPv4 address |
| ipv6_address | IPv6 address |
| speed | Interface speed |
| state | Interface state |
| bytes_recv | Bytes received |
| bytes_sent | Bytes sent |
| packets_recv | Packets received |
| packets_sent | Packets sent |
| errin | Error packets received |
| errout | Error packets sent |
| dropin | Dropped packets received |
| dropout | Dropped packets sent |

#### Metric Set: disk_free

| Metric Name | Metric Description |
| --- | --- |
| device_name | Device name |
| total | Total space |
| used | Used space |
| free | Free space |
| percent | Usage percent |
| mount_point | Mount point |
| file_system | File system type |

#### Metric Set: top_cpu

| Metric Name | Metric Description |
| --- | --- |
| user | User |
| pid | Process ID |
| cpu_percent | CPU usage percent |
| mem_percent | Memory usage percent |
| command | Command |

#### Metric Set: top_mem

| Metric Name | Metric Description |
| --- | --- |
| user | User |
| pid | Process ID |
| cpu_percent | CPU usage percent |
| mem_percent | Memory usage percent |
| command | Command |
