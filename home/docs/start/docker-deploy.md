---
id: docker-deploy  
title: Install HertzBeat via Docker   
sidebar_label: Install via Docker
---

:::tip
Using Docker to start HertzBeat with the minimum available environment, no external service dependencies, easy to experience quickly.
But it is not recommended to use in production environment, it is recommended to use Docker Compose deployment, installation package deployment, Kubernetes deployment in production environment.
:::

:::note
It is necessary to have Docker environment in your environment. If not installed, please refer to [Docker official document](https://docs.docker.com/get-docker/)
:::

## Deploy HertzBeat Server

1. Generate two independent install-specific secrets, preserve the private
   `.env` across upgrades, and execute the following command. The 32-character
   `COMMON_SECRET` produced by `rand -hex 16` is a valid 32-byte AES key;
   `CLUSTER_AUTH_ACTIVE_SECRET` is separate and must not be reused as that AES
   key.

   ```shell
   (
     set -eC
     umask 077
     common=$(openssl rand -hex 16)
     cluster=$(openssl rand -hex 32)
     printf 'COMMON_SECRET=%s\nCLUSTER_AUTH_ACTIVE_SECRET=%s\n' "$common" "$cluster" > .env
   )
   $ docker run -d --env-file .env -p 1157:1157 -p 1158:1158 \
       -e HERTZBEAT_COLLECTOR_MYSQL_QUERY_ENGINE=auto \
       -v $(pwd)/data:/opt/hertzbeat/data \
       -v $(pwd)/logs:/opt/hertzbeat/logs \
       -v $(pwd)/application.yml:/opt/hertzbeat/config/application.yml \
       -v $(pwd)/sureness.yml:/opt/hertzbeat/config/sureness.yml \
       --restart=always \
       --name hertzbeat apache/hertzbeat
   ```

   > Command parameter explanation

   - `docker run -d` : Run a container in the background via Docker
   - `--env-file .env` : Supply the private AES and cluster authentication secrets. Use the same file for Manager and standalone Collectors, and do not commit it.
   - `-p 1157:1157 -p 1158:1158`  : Mapping container ports to the host, 1157 is web-ui port, 1158 is cluster port.
   - `-v $(pwd)/data:/opt/hertzbeat/data` : (optional, data persistence) Important, Mount the H2 database file to the local host, to ensure that the data is not lost due to creating or deleting container.
   - `-v $(pwd)/logs:/opt/hertzbeat/logs` : (optional) Mount the log file to the local host to facilitate viewing.
   - `-v $(pwd)/application.yml:/opt/hertzbeat/config/application.yml`  : (optional) Mount the configuration file to the container (please ensure that the file exists locally). [Download](https://github.com/apache/hertzbeat/raw/master/script/application.yml)
   - `-v $(pwd)/sureness.yml:/opt/hertzbeat/config/sureness.yml`  : (optional) Mount the account configuration file to the container (please ensure that the file exists locally). [Download](https://github.com/apache/hertzbeat/raw/master/script/sureness.yml)
   - `-v $(pwd)/ext-lib:/opt/hertzbeat/ext-lib` : (optional) Mount external third-party JAR packages when you need runtime JDBC extension. `mysql-jdbc` is only needed if you explicitly want the JDBC path for MySQL-compatible monitoring; [oracle-jdbc](https://repo1.maven.org/maven2/com/oracle/database/jdbc/ojdbc8/23.4.0.24.05/ojdbc8-23.4.0.24.05.jar) and [oracle-i18n](https://repo1.maven.org/maven2/com/oracle/database/nls/orai18n/21.5.0.0/orai18n-21.5.0.0.jar) are still required for Oracle monitoring.
   - `-e HERTZBEAT_COLLECTOR_MYSQL_QUERY_ENGINE=auto` : (optional) Override the MySQL-compatible monitoring query path used by the built-in collector. Supported values: `auto`, `jdbc`, `r2dbc`.
   - `--name hertzbeat` : (optional) Naming container name hertzbeat
   - `--restart=always` : (optional) Configure the container to restart automatically.
   - `apache/hertzbeat` : Use the [official application mirror](https://hub.docker.com/r/apache/hertzbeat) to start the container, if the network times out, use `quay.io/tancloud/hertzbeat` instead.
   - `--network host` : (optional) Use the host network mode to start Docker, namely making Docker container and hosting share network. `docker run -d --network host .....`

   :::tip

   - Marked as optional parameters, non-mandatory items, if not needed, delete them.
   - This maps the 1157,1158 ports of the container to the 1157,1158 ports of the host. If the port on the host is already occupied, you need to modify the host mapping port.
   - When mounting files, the first parameter is your custom local file address, and the second parameter is the container file address. Make sure you have this file locally when mounting.
   - You can execute `docker update --restart=always hertzbeat` to configure the container to restart automatically.
   - If you want to use the host network mode to start Docker, you can use `docker run -d --network host .....`

   :::

2. Start to explore HertzBeat  
   Access [http://ip:1157/](http://ip:1157/) using browser. You can explore HertzBeat with default account `admin/hertzbeat` now!

### Authentication modes

The default image enables Basic and JWT authentication. The Web UI signs in through the form endpoint and then uses JWT, while Basic remains available for API clients. Use TLS whenever credentials or tokens cross an untrusted network.

Digest authentication is disabled by default. To change the enabled methods, download the complete [`application.yml`](https://github.com/apache/hertzbeat/raw/master/script/application.yml), edit its `sureness.auths` list, and mount the complete file as shown above. For example, enable Digest explicitly with:

```yaml
sureness:
  container: jakarta_servlet
  auths:
    - digest
    - basic
    - jwt
```

When Digest is enabled, an unauthenticated request to a protected API returns a `WWW-Authenticate: Digest` challenge. Opening such an API in a browser may therefore display the browser's native username/password dialog; this is an HTTP authentication prompt, not a TLS or certificate error. To use JWT only, set `auths` to a single `jwt` entry. Restart the container after changing the file.

### Deploy HertzBeat Collector Cluster(Optional)

:::note
HertzBeat Collector is a lightweight data collector used to collect and send data to HertzBeat Server.
By deploying multiple HertzBeat Collectors, high availability, load balancing, and cloud-edge collaboration of data can be achieved.
:::

![HertzBeat](/img/docs/cluster-arch.png)

1. Execute the following command

   ```shell
   $ docker run -d --env-file .env \
       -e IDENTITY=custom-collector-name \
       -e MODE=public \
       -e MANAGER_HOST=127.0.0.1 \
       -e MANAGER_PORT=1158 \
       -e HERTZBEAT_COLLECTOR_MYSQL_QUERY_ENGINE=auto \
       --name hertzbeat-collector apache/hertzbeat-collector
   ```

   > Command parameter explanation

   - `docker run -d` : Run a container in the background via Docker
   - `--env-file .env` : Supply the same valid-length `COMMON_SECRET` and the same independent `CLUSTER_AUTH_ACTIVE_SECRET` used by Manager.
   - `-e IDENTITY=custom-collector-name`  : (optional) Set the collector unique identity name. Attention the clusters collector name must unique.
   - `-e MODE=public` : set the running mode(public or private), public cluster or private
   - `-e MANAGER_HOST=127.0.0.1` : Important, Set the main hertzbeat server ip host, must use the server host instead of 127.0.0.1.
   - `-e MANAGER_PORT=1158` :  (optional) Set the main hertzbeat server port, default 1158.
   - `-e HERTZBEAT_COLLECTOR_MYSQL_QUERY_ENGINE=auto` : (optional) Override the MySQL-compatible monitoring query path. Supported values: `auto`, `jdbc`, `r2dbc`.
   - `-v $(pwd)/ext-lib:/opt/hertzbeat-collector/ext-lib` : (optional) Mount external JDBC driver jars to the collector.
   - `-v $(pwd)/logs:/opt/hertzbeat-collector/logs` : (optional) Mount the log file to the local host to facilitate viewing.
   - `--name hertzbeat-collector` : Naming container name hertzbeat-collector
   - `apache/hertzbeat-collector` : Use the [official application mirror](https://hub.docker.com/r/apache/hertzbeat-collector) to start the container, if the network times out, use `quay.io/tancloud/hertzbeat-collector` instead.
   - `--network host` : (optional) Use the host network mode to start Docker, namely making Docker container and hosting share network. `docker run -d --network host .....`

   :::tip

   - Marked as optional parameters, non-mandatory items, if not needed, delete them.
   - The `127.0.0.1` in `MANAGER_HOST` needs to be replaced with the external IP address of the HertzBeat Server.
   - When mounting files, the first parameter is your custom local file address, and the second parameter is the container file address. Make sure you have this file locally when mounting.
   - The collector keeps `/opt/hertzbeat-collector` as the stable container root path across upgrades.
   - You can execute `docker update --restart=always hertzbeat-collector` to configure the container to restart automatically.
   - If you want to use the host network mode to start Docker, you can use `docker run -d --network host .....`

   :::

2. Access `http://localhost:1157` and you will see the registered new collector in dashboard.

**HAVE FUN**

----

### FAQ

**The most common problem is network problems, please check in advance**

1. MYSQL, TDENGINE, IoTDB and HertzBeat are deployed on the same host by Docker,HertzBeat use localhost or 127.0.0.1 connect to the database but fail
   The problems lies in Docker container failed to visit and connect localhost port. Because the docker default network mode is Bridge mode which can't access local machine through localhost.

   > Solution A：Configure application.yml. Change database connection address from localhost to external IP of the host machine.  
   > Solution B：Use the Host network mode to start Docker, namely making Docker container and hosting share network. `docker run -d --network host .....`

2. According to the process deploy，visit [http://ip:1157/](http://ip:1157/) no interface
   Please refer to the following points to troubleshoot issues：

   > 1：If you switch to dependency service MYSQL database，check whether the database is created and started successfully.  
   > 2：Check whether dependent services, IP account and password configuration is correct in HertzBeat's configuration file `application.yml`.  
   > 3：`docker logs hertzbeat` Check whether the container log has errors. If you haven't solved the issue, report it to the communication group or community.  

3. Historical monitoring charts have been missing data for a long time

   > 1：Check whether you configure victoria-metrics or Tdengine or IoTDB. No configuration means no historical chart data.  
   > 2: Check whether IP account and password configuration is correct in HertzBeat's configuration file `application.yml`.

4. If the history chart on the monitoring page is not displayed，popup [please configure time series database]

   > As shown in the popup window，the premise of history chart display is that you need install and configure hertzbeat's dependency service database.  
   > Installation and initialization this database, please refer to [Using victoria-metrics to store metrics data](victoria-metrics-init)

5. The time series database is installed and configured, but the page still displays a pop-up [Unable to provide historical chart data, please configure dependent time series database]

   > Please check if the configuration parameters are correct  
   > Is time-series database enable set to true  
   > Note⚠️If both hertzbeat and time-series database are started under the same host for docker containers, 127.0.0.1 cannot be used for communication between containers by default, and the host IP is changed  
   > You can check the startup logs according to the logs directory

6. What is the purpose of application.yml

   > This file is the configuration file of HertzBeat, used to configure various parameters of HertzBeat, such as database connection information, time series database configuration, etc.
   > Download `application.yml` file to the host directory, for example: $(pwd)/application.yml
   > Download source [github/script/application.yml](https://github.com/apache/hertzbeat/raw/master/script/application.yml)
   > You can modify the configuration yml file according to your needs.
   >
   > - `spring.mail` is optional. Omit it if you do not use email notify. If you need email alarms, configure `spring.mail` in `application.yml` (or set the mail server in the UI)
   > - **Recommended** If you need to use an external Mysql database to replace the built-in H2 database, you need to replace the `spring.datasource` parameter in `application.yml` For specific steps, see [Using Mysql to replace H2 database](mysql-change)
   > - **Recommended** If you need to use the time series database victoria-metrics to store metric data, you need to replace the `warehouse.store.victoria-metrics` parameter in `application.yml` for specific steps, see [Using victoria-metrics to store metrics data](victoria-metrics-init)

7. What is the purpose of sureness.yml

   > This file is the user configuration file of HertzBeat, used to configure user information of HertzBeat, such as account password, etc.  
   > HertzBeat default built-in three user accounts, respectively `admin/hertzbeat tom/hertzbeat guest/hertzbeat`  
   > If you need update account or password, configure `sureness.yml`. Ignore this step without this demand.  
   > Download and config `sureness.yml` in the host directory，eg:`$(pwd)/sureness.yml`  
   > Download from [github/script/sureness.yml](https://github.com/apache/hertzbeat/raw/master/script/sureness.yml)  
   > For detail steps, please refer to [Configure Account Password](account-modify)
