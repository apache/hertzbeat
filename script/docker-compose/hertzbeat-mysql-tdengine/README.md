## Docker-Compose deployment HertzBeat+Mysql+Tdengine Solution

> The docker-compose deployment scheme uses Mysql + Tdengine as the dependent storage service of HertzBeat.
> This solution will start three container services Mysql, Tdengine, HertzBeat

##### Install Docker & Docker-compose

1. Download and install docker environment & docker-compose environment
   Please refer to [Docker official website documentation](https://docs.docker.com/get-docker/), [Compose installation](https://docs.docker.com/compose/install/)
    ```
    $ docker -v
    Docker version 20.10.12, build e91ed57
    ```

##### docker compose deploys hertzbeat and its dependent services

1. Download the hertzbeat-docker-compose installation deployment script file
   The script file is located in `script/docker-compose/hertzbeat-mysql-tdengine` link [script/docker-compose](https://github.com/apache/hertzbeat/tree/master/script/docker-compose/hertzbeat-mysql-tdengine)

2. Optional: add external JDBC driver jars to `ext-lib`

   MySQL-compatible monitoring can use the built-in query engine directly, so `mysql-connector-j` is optional.
   If you want HertzBeat to prefer JDBC after restart, place `mysql-connector-j` in `ext-lib`.
   Oracle and DB2 still require external JDBC jars in `ext-lib`.

3. In the directory containing the Compose file, create two independent, private install-specific secrets. `COMMON_SECRET`
   is a 32-byte AES key that must be identical on Manager and every standalone
   Collector. `CLUSTER_AUTH_ACTIVE_SECRET` is a separate message
   authentication secret. Preserve both across upgrades and do not commit
   `.env`.

   ```shell
   (
     set -eC
     umask 077
     common=$(openssl rand -hex 16)
     cluster=$(openssl rand -hex 32)
     printf 'COMMON_SECRET=%s\nCLUSTER_AUTH_ACTIVE_SECRET=%s\n' "$common" "$cluster" > .env
   )
   ```

4. Start the services from the same directory.

   `docker compose up -d`

5. Enter tdengine to create hertzbeat database

   ```shell
   $ docker exec -it tdengine /bin/bash
   root@tdengine-server:~/TDengine-server-2.4.0.4#
   ```

   Create a database named hertzbeat After entering the container, execute the taos shell client program.
   
   ```bash
   root@tdengine-server:~/TDengine-server-2.4.0.4# taos
   Welcome to the TDengine shell from Linux, Client Version: 2.4.0.4
   Copyright (c) 2020 by TAOS Data, Inc. All rights reserved.
   taos>
   ```

   
   
   Execute the create database command
   
   `taos> show databases;`

   `taos> CREATE DATABASE hertzbeat KEEP 90 DURATION 10 BUFFER 16;`

##### Restart the application

`docker-compose restart hertzbeat`

##### Start exploring HertzBeat

Browser access `localhost:1157` to start, the default account password `admin/hertzbeat`
