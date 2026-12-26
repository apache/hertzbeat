---
id: docker-compose-deploy
title: Install HertzBeat via Docker Compose
sidebar_label: Install via Docker Compose
---

:::tip
Suggest to use Docker Compose to deploy HertzBeat and its dependent services.
:::

:::note
This document assumes that you already have Docker and Docker Compose installed in your environment. If not, please refer to the [Docker official documentation](https://docs.docker.com/compose/install/).
Run the `docker compose version` command to check if you have a Docker Compose environment.
:::

1. Download the startup script package

   Download the installation script package `apache-hertzbeat-xxx-docker-compose.tar.gz` from the [download](/docs/download)

2. Choose to use the HertzBeat + PostgreSQL + VictoriaMetrics solution

   :::tip

   - `apache-hertzbeat-${version}-docker-compose.tar.gz` contains multiple deployment solutions after decompression. Here we recommend choosing the `hertzbeat-postgresql-victoria-metrics` solution.
   - Other deployment methods, please read the README.md file of each deployment solution in detail. The MySQL solution requires you to prepare the MySQL driver package yourself.

   :::

   - Unzip the script package

   ```shell
   tar zxvf apache-hertzbeat-${version}-docker-compose.tar.gz
   ```

   - Enter the decompression directory and select `HertzBeat + PostgreSQL + VictoriaMetrics` for one-click deployment

   ```shell
   cd apache-hertzbeat-${version}-docker-compose
   cd hertzbeat-postgresql-victoria-metrics
   ```

   - Create the `.env` file and set the database password

   > `POSTGRES_PASSWORD` is required. `docker compose up` refuses to start without it.

   ```shell
   umask 077
   cp -n .env.example .env
   # Edit .env and set POSTGRES_PASSWORD to a strong password of your own
   ```

   - Set `COMMON_SECRET` and `CLUSTER_AUTH_ACTIVE_SECRET` in the same private
     file. For a new installation generate separate values with
     `openssl rand -hex 16` and `openssl rand -hex 32` respectively. Preserve
     existing values during an upgrade. Standalone Collectors need both values.

   - Start the services

   > Run script in `hertzbeat-postgresql-victoria-metrics` directory

   ```shell
   docker-compose up -d
   ```

   - View service status

      > View the running status of each container, up is the normal running status

      ```shell
      docker-compose ps
      ```

3. Start exploring HertzBeat
   Access [http://localhost:1157/](http://localhost:1157/) in the browser to start exploring and using it. The default account password is admin/hertzbeat.

   :::note

   The quick-start stack publishes every host port on `127.0.0.1` by default, so the web UI is reachable only from the machine running Docker. To open it to other hosts, set `HERTZBEAT_BIND_ADDRESS` in `.env` to an address those hosts can reach (a TLS reverse proxy is preferred over a wildcard address such as `0.0.0.0`), then run `docker compose config` to inspect the final port bindings and restart with `docker compose up -d`.

   This setting also opens `1158` for remote Collectors; `14317` (OTLP/gRPC) is controlled separately by `HERTZBEAT_OTLP_BIND_ADDRESS`. See the `README.md` of the deployment solution for details.

   The supplied `conf/application.yml` enables Basic and JWT authentication by default, and the Web UI uses JWT. Digest is opt-in. If you add `digest` to `sureness.auths`, unauthenticated protected APIs return a `WWW-Authenticate: Digest` challenge and a browser may display its native username/password dialog. Restart the HertzBeat container after changing the configuration. See [Authentication modes](docker-deploy#authentication-modes) for examples and TLS guidance.

   :::

**HAVE FUN**

----

## FAQ

**The most common problem is network problems, please check in advance**
