---
id: docker-compose-deploy
title: 通过 Docker Compose 方式安装 HertzBeat
sidebar_label: Docker Compose方式安装
---

:::tip
推荐使用 Docker Compose 方式一键部署 HertzBeat 及其依赖服务。
:::

:::note
需您的环境中已经拥有 Docker 环境 和 Docker Compose 环境 ，若未安装请参考 [Docker官网文档](https://docs.docker.com/compose/install/)
执行命令 `docker compose version` 检查是否拥有 Docker Compose 环境。
:::

1. 下载启动脚本包

   从 [下载地址](/docs/download) 下载安装脚本包 `apache-hertzbeat-xxx-docker-compose.tar.gz`

2. 选择使用 HertzBeat + PostgreSQL + VictoriaMetrics 方案

   :::tip

   - `apache-hertzbeat-${version}-docker-compose.tar.gz` 解压后包含多个部署方案，这里我们推荐选择 `hertzbeat-postgresql-victoria-metrics` 方案。
   - 其它部署方式请详细阅读各个部署方案的 README.md 文件, MySQL 方案需要自行准备 MySQL 驱动包。

   :::

   - 解压脚本包

   ```shell
   tar zxvf apache-hertzbeat-${version}-docker-compose.tar.gz
   ```

   - 进入解压目录, 选择 `HertzBeat + PostgreSQL + VictoriaMetrics` 一键部署

   ```shell
   cd apache-hertzbeat-${version}-docker-compose
   cd hertzbeat-postgresql-victoria-metrics
   ```

   - 创建 `.env` 文件并设置数据库密码

   > `POSTGRES_PASSWORD` 为必填项，未设置时 `docker compose up` 会直接报错退出。

   ```shell
   cp .env.example .env
   # 编辑 .env，将 POSTGRES_PASSWORD 设置为你自己的强密码
   ```

   - 一键启动

   > 在 `hertzbeat-postgresql-victoria-metrics` 目录下执行以下命令

   ```shell
   docker-compose up -d
   ```

   - 查看服务状态

   > 查看各个容器的运行状态，up 为正常运行状态

   ```shell
   docker-compose ps
   ```

3. 开始探索 HertzBeat
   浏览器访问 [http://localhost:1157/](http://localhost:1157/) 即可开始探索使用，默认账户密码 admin/hertzbeat。

   :::note

   快速启动方案默认将所有宿主机端口绑定到 `127.0.0.1`，因此 Web 页面只能在运行 Docker 的本机访问。如需从其他主机访问，请在 `.env` 中把 `HERTZBEAT_BIND_ADDRESS` 设置为其他主机可达的地址（建议通过 TLS 反向代理开放，而不是直接使用 `0.0.0.0` 这类通配地址），然后执行 `docker compose config` 检查最终端口映射，再重新执行 `docker compose up -d`。该变量同时会开放 `1158` 供远程 Collector 连接；`14317`（OTLP/gRPC）由独立的 `HERTZBEAT_OTLP_BIND_ADDRESS` 控制。详见部署方案目录下的 `README.md`。

   :::

**HAVE FUN**

----

## 部署常见问题

**最多的问题就是容器网络问题，请先提前排查**

### 为什么打开 API Keys 页面会返回 404？

在浏览器开发者工具的“网络”面板中查看返回 404 的请求。HertzBeat 1.9.0 使用
`GET /api/account/token` 获取令牌列表。如果页面请求的是 `/api/account/api-key/list`，
请检查前端静态文件和服务端是否来自同一版本。

1. 使用隐私窗口打开同一站点并重新登录。如果请求路径发生变化，请刷新该站点缓存的静态文件。
2. 在部署目录执行 `docker compose images`，核对 HertzBeat 容器的镜像版本。如果通过反向代理提供页面，
   请检查代理使用的静态文件和 API 上游服务。
3. 如果正确的路径仍返回 404，请检查代理转发时是否保留了 `/api` 前缀。
   反馈问题时请附上镜像标签、请求路径和状态码，避免包含 Cookie 和令牌。
