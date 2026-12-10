---
id: mysql  
title: Monitoring：MySQL database monitoring       
sidebar_label: MySQL database   
keywords: [open source monitoring tool, open source database monitoring tool, monitoring mysql database metrics]
---

> Collect and monitor the general performance Metrics of MySQL database. Support MYSQL5+.

## Driver selection

HertzBeat now supports two MySQL query paths:

- If `mysql-connector-j` is present in `ext-lib`, the JVM collector or built-in server collector automatically prefers JDBC.
- If `mysql-connector-j` is absent, HertzBeat automatically uses the built-in MySQL query engine. No extra JAR is required.
- Restart HertzBeat or the standalone JVM collector after adding or removing a JAR in `ext-lib`.
- The automatic decision only checks `ext-lib`. If you want to force one path, set `hertzbeat.collector.mysql.query-engine=jdbc`, `r2dbc`, or `auto`.

:::important Collector package selection
MySQL monitoring supports both JVM and native deployment now.

- Built-in server collector or JVM collector package: automatically prefers JDBC when `mysql-connector-j` exists in `ext-lib`
- Native collector package: supported when you do not rely on `ext-lib` and want the built-in MySQL query engine
- If you explicitly need runtime `ext-lib` JDBC loading, choose the JVM collector package
:::

### Configuration parameter

|   Parameter name    |                                                                        Parameter help description                                                                         |
|---------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Monitoring Host     | Monitored IPV4, IPV6 or domain name. Note⚠️Without protocol header (eg: https://, http://)                                                                                |
| Monitoring name     | Identify the name of this monitoring. The name needs to be unique                                                                                                         |
| Port                | Port provided by the database. The default is 3306                                                                                                                        |
| Query timeout       | Set the timeout time when SQL query does not respond to data, unit: ms, default: 3000ms                                                                                   |
| Database name       | Database instance name, optional                                                                                                                                          |
| Username            | Database connection user name, optional                                                                                                                                   |
| Password            | Database connection password, optional                                                                                                                                    |
| URL                 | Database connection URL，optional，If configured, the database name, user name, password and other parameters in the URL will overwrite the above configured parameters     |
| Collection interval | Interval time of monitor periodic data collection, unit: second, and the minimum interval that can be set is 30 seconds                                                   |
| Whether to detect   | Whether to detect and check the availability of monitoring before adding monitoring. Adding and modifying operations will continue only after the detection is successful |
| Description remarks | For more information about identifying and describing this monitoring, users can note information here                                                                    |

### Collection Metric

#### Metric set：basic

|   Metric name   | Metric unit |      Metric help description       |
|-----------------|-------------|------------------------------------|
| version         | none        | Database version                   |
| port            | none        | Database exposure service port     |
| datadir         | none        | Database storage data disk address |
| max_connections | none        | Database maximum connections       |

#### Metric set：status

|    Metric name    | Metric unit |     Metric help description      |
|-------------------|-------------|----------------------------------|
| threads_created   | none        | MySql created total connections  |
| threads_connected | none        | MySql connected connections      |
| threads_cached    | none        | MySql current cached connections |
| threads_running   | none        | MySql current active connections |

#### Metric set：innodb

|     Metric name     | Metric unit |               Metric help description                |
|---------------------|-------------|------------------------------------------------------|
| innodb_data_reads | — | File read operations |
| innodb_data_writes | — | File write operations |
| innodb_data_read | KB | Data read from files |
| innodb_data_written | KB | Data written to files |
| innodb_buffer_pool_pages_total | — | Total pages in the pool |
| innodb_buffer_pool_pages_data | — | Pages currently holding data |
| innodb_buffer_pool_pages_dirty | — | Modified pages not yet flushed |
| innodb_buffer_pool_pages_free | — | Pages currently available for use |
| innodb_buffer_pool_pages_misc | — | Pages in use for administrative overhead |
| innodb_buffer_pool_bytes_data | B | Bytes of data currently in the pool |
| innodb_buffer_pool_bytes_dirty | B | Bytes in modified pages awaiting flush |
| innodb_buffer_pool_read_requests | — | Logical read requests served by InnoDB |
| innodb_buffer_pool_reads | — | Logical reads that required a disk read |
| innodb_buffer_pool_read_ahead | — | Pages loaded by read-ahead |
| innodb_buffer_pool_read_ahead_evicted | — | Read-ahead pages evicted without being accessed |
| innodb_buffer_pool_read_ahead_rnd | — | Random read-aheads initiated by InnoDB |
| innodb_buffer_pool_write_requests | — | Requests to write to the buffer pool |
| innodb_buffer_pool_pages_flushed | — | Requests to flush buffer pool pages |
| innodb_buffer_pool_wait_free | — | Times InnoDB had to wait for a page to be flushed before it could read or create a page |

Free and dirty page counts are snapshots, not cumulative totals. Use differences between consecutive counter samples to measure activity over an interval; discard intervals containing a counter reset.
