---
id: memcached
title: 监控 Memcached
sidebar_label: Memcached
keywords: [ 开源监控工具, 开源 Memcached 监控工具, 监控 memcached 指标 ]
---

> 收集并监控 Memcached 的一般性能指标。

**协议使用：Memcached**

```text
默认的 YML 配置适用于 Memcached 的版本为 1.4.15。
您需要使用 stats 命令查看您的 Memcached 可以监控的参数。
```

**1、通过 stats、stats setting、stats settings 等命令获取可用的参数指标。**

```shell
# telnet ip port
[root@server ~]# telnet localhost 11211
Trying ::1...
Connected to localhost.
Escape character is '^]'.
stats
STAT pid 15168
STAT uptime 11691
STAT time 1702569246
STAT version 1.4.15
...
```

[Memcached 统计指标参考](https://github.com/memcached/memcached/blob/1.4.15/doc/protocol.txt)

## 配置参数

| 参数名称 |                      参数帮助描述                       |
|------|---------------------------------------------------|
| 监控主机 | 被监控的 IPV4、IPV6 或域名。注意⚠️不带协议头（例如：https://，http://） |
| 监控名称 | 标识此监控的名称。名称需要唯一                                   |
| 端口   | Memcached 提供的端口                                   |
| 采集间隔 | 监控周期性数据采集的间隔时间，单位：秒，最小可设置间隔为 30 秒                 |
| 是否检测 | 添加监控前是否检测并检查可用性。仅在检测成功后才会继续添加和修改操作                |
| 描述备注 | 有关标识和描述此监控的更多信息，用户可以在此备注信息                        |

### 采集指标

#### 指标集：server_info

|       指标名称       | 指标单位 |      指标帮助描述       |
|------------------|------|-------------------|
| pid              | 无    | Memcache 服务器进程 ID |
| uptime           | s    | 服务器已运行的秒数         |
| version          | 无    | Memcache 版本       |
| curr_connections | 无    | 当前连接数             |
| auth_errors      | 无    | 认证失败次数            |
| threads          | 无    | 当前线程数             |
| item_size        | byte | 条目大小              |
| item_count       | 无    | 条目数量              |
| curr_items       | 无    | 当前存储的数据总数         |
| total_items      | 无    | 自启动以来存储的数据总数      |
| bytes            | byte | 当前存储占用的字节数        |
| cmd_get          | 无    | Get 命令请求数         |
| cmd_set          | 无    | Set 命令请求数         |
| cmd_flush        | 无    | Flush 命令请求数       |
| get_misses       | 无    | Get 命令未命中次数       |
| delete_misses    | 无    | Delete 命令未命中次数    |
| get_hits | 无 | 读取请求找到的键数 |
| delete_hits | 无 | 成功删除条目的请求数 |
| incr_hits | 无 | 成功递增的次数 |
| incr_misses | 无 | 因键不存在而失败的递增次数 |
| decr_hits | 无 | 成功递减的次数 |
| decr_misses | 无 | 因键不存在而失败的递减次数 |
| cas_hits | 无 | 比较并交换（CAS）更新成功的次数 |
| cas_misses | 无 | 因键不存在而失败的 CAS 次数 |
| cas_badval | 无 | 因读取后条目已变化、令牌不匹配而失败的 CAS 次数 |
| cmd_touch | 无 | 更新条目过期时间的请求数 |
| touch_hits | 无 | 成功更新过期时间的条目数 |
| touch_misses | 无 | 因条目不存在而失败的过期时间更新次数 |
| auth_cmds | 无 | 已处理的认证命令数，包括失败的命令 |
| total_connections | 无 | 建立过的连接数，包括已关闭的连接 |
| conn_yields | 无 | 连接达到单次事件的请求上限后让出处理机会的次数 |
| bytes_read | byte | 从客户端接收的字节数 |
| bytes_written | byte | 发送给客户端的字节数 |
| connection_structures | 无 | 服务端当前分配的连接结构数 |

计算一段时间内的读取命中率时，使用 `get_hits` 的增量除以 `get_hits` 和 `get_misses` 的增量之和。不要使用 `cmd_get` 作为分母：一次读取请求可以查询多个键。计数器重置或区间内没有读取时，不计算该区间的命中率。
