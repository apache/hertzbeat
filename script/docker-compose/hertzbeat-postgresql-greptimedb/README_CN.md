##  docker-compose部署 HertzBeat+Postgresql+Greptime 方案   

- 如果想自己本地快速部署的话，可以参考下面进行操作。

> docker-compose 部署方案使用了 PostgreSQL + GreptimeDB 作为 HertzBeat 依赖存储服务。   
> 此方案会启动三个容器服务 PostgreSQL, GreptimeDB, HertzBeat   

##### 安装Docker & Docker-compose

1. 下载安装 docker 环境 & docker-compose 环境
   请参考 [Docker官网文档](https://docs.docker.com/get-docker/), [Compose安装](https://docs.docker.com/compose/install/)       
   ```
   $ docker -v
   Docker version 20.10.12, build e91ed57
   ```

##### docker compose部署hertzbeat及其依赖服务     

1. 下载hertzbeat-docker-compose安装部署脚本文件  
   脚本文件位于代码仓库下`script/docker-compose/hertzbeat-postgresql-greptimedb` 链接 [script/docker-compose](https://github.com/apache/hertzbeat/tree/master/script/docker-compose/hertzbeat-postgresql-greptimedb)   


2. 可选：向 `ext-lib` 添加外部 JDBC 驱动 jar
   MySQL 兼容监控现在可以直接使用内置查询引擎，所以 `mysql-connector-j` 不是必需项。
   如果你希望 HertzBeat 在重启后优先走 JDBC，可以把 `mysql-connector-j` 放到 `ext-lib`。
   Oracle、DB2 这类场景仍然需要把外部 JDBC 驱动放到 `ext-lib`。

3. 在 Compose 文件所在目录创建两份相互独立且仅供本次安装使用的密钥。`COMMON_SECRET` 是 Manager
   与所有独立 Collector 必须完全相同的 32 字节 AES 密钥；
   `CLUSTER_AUTH_ACTIVE_SECRET` 是另一份消息认证密钥。升级时必须保留两者，
   并且不要将 `.env` 提交到版本库。

   ```shell
   (
     set -eC
     umask 077
     common=$(openssl rand -hex 16)
     cluster=$(openssl rand -hex 32)
     printf 'COMMON_SECRET=%s\nCLUSTER_AUTH_ACTIVE_SECRET=%s\n' "$common" "$cluster" > .env
   )
   ```

4. 在同一目录启动服务。

   `docker compose up -d`

##### 监听地址与远程 Collector

快速启动方案默认将所有宿主机端口绑定到 `127.0.0.1`：

- `1157` 是 HertzBeat Web UI 和 API 端口。
- `1158` 是 Manager 与 Collector 的通信端口。
- `14317` 是 OTLP/gRPC 遥测写入端口。它使用独立的监听地址变量，避免仅为
  远程 Collector 开放网络时同时暴露遥测写入。
- `15432`、`14000`–`14003` 是 PostgreSQL 和 GreptimeDB 的开发调试端口。
  容器之间通过内部 `hertzbeat` 网络访问，所以这些端口始终只监听本机。

普通本地使用不需要修改配置。如果其他主机上的 Collector 需要连接 Manager，
请将 `.env.example` 复制为 `.env`，并把 `HERTZBEAT_BIND_ADDRESS` 修改为
Collector 可以访问的 Manager 地址：

```shell
cp .env.example .env
# 修改 HERTZBEAT_BIND_ADDRESS，然后检查最终端口映射。
docker compose config
```

只允许 Collector 所在的来源网络访问 `1158`。如需远程访问 Web/API，建议通过
TLS 反向代理开放 `1157`。如果必须设置为 `0.0.0.0`，请先替换所有内置/默认凭证，
通过防火墙或安全组限制来源并配置 TLS。`HERTZBEAT_BIND_ADDRESS` 不会开放
OTLP、PostgreSQL 或 GreptimeDB 端口。

如果需要远程 OTLP/gRPC 写入，请单独设置 `HERTZBEAT_OTLP_BIND_ADDRESS`，并只允许
可信遥测来源访问 `14317`。建议先通过具备认证和 TLS 的 Collector 或网关，再把流量
转发到 HertzBeat。

远程 Collector 应配置 Manager 的可达地址和 `1158` 端口；除非 Manager 与
Collector 位于同一主机，否则不能使用 `127.0.0.1`。

##### 开始探索HertzBeat   

浏览器访问 `localhost:1157` 即可开始，默认账号密码 `admin/hertzbeat`  

---   

怎么样是不是很简单，只要几分钟就可以部署完成，赶紧试试吧！
