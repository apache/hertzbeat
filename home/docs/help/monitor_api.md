---
id: monitor_api
title: Add Monitors Through the REST API
sidebar_label: Add Monitors via API
keywords: [REST API, API token, automation, AI agent, add monitor]
---

Everything the web UI does when you add a monitor goes through the HertzBeat REST API, so a script, a CI job or an AI agent can do the same with `curl` and `jq`. This page walks through registering a MySQL instance; other monitor types differ only in their parameters.

AI agents can follow the same steps from the [skill at the end of this page](#skill-for-ai-agents).

## What the caller is allowed to do

Reading monitors is open to every role. Adding one requires the `user` or `admin` role, and deleting one requires `admin`. A request authenticates with a bearer token, and there are two kinds:

| Token | How to get it | Lifetime | Acts as |
| --- | --- | --- | --- |
| Session token | Sign in with an account | One hour | That account |
| API token | Created by an administrator | Until it expires or is revoked | The administrator who created it |

An API token also has a scope. `api-admin`, the default, allows every request the administrator may make, including creating more API tokens. `readonly-query` allows read requests only. Adding a monitor needs `api-admin`.

:::caution
A REST call made with a token is not subject to the workspace, target authorization, approval and audit controls of the Agent Gateway. An agent holding an `api-admin` token can do whatever the administrator who created it can do. Prefer the session token of a non-admin account when the caller only has to add monitors; otherwise give the API token an expiry and revoke it when the work is done.
:::

## Prepare the credentials

```shell
export HERTZBEAT_URL=http://localhost:1157
```

Get a token in one of three ways. The two commands read the account from exported environment variables. Use HTTPS when HertzBeat is not on the same machine.

- Create an API token in Settings in the web UI and put it in `HERTZBEAT_TOKEN`.
- Sign in for a session token:

  ```shell
  HERTZBEAT_TOKEN=$(jq -n '{type: 0, identifier: $ENV.HERTZBEAT_USER, credential: $ENV.HERTZBEAT_PASSWORD}' |
    curl -fsS -X POST "$HERTZBEAT_URL/api/account/auth/form" -H 'Content-Type: application/json' -d @- |
    jq -er .data.token)
  ```

- Exchange an administrator's session token for an API token:

  ```shell
  HERTZBEAT_TOKEN=$(printf 'Authorization: Bearer %s\n' "$HERTZBEAT_TOKEN" |
    curl -fsS -X POST -H @- "$HERTZBEAT_URL/api/account/token/generate?name=provisioning&expireSeconds=86400" |
    jq -er .data.token)
  ```

Then store the request header in a file that only you can read. This keeps the token out of command lines, where other users of the machine can read it from the process list. Write the file again whenever the token changes.

```shell
export HERTZBEAT_AUTH="$HOME/.hertzbeat-auth"

(umask 077; printf 'Authorization: Bearer %s\n' "$HERTZBEAT_TOKEN" > "$HERTZBEAT_AUTH")
```

The API token is shown once. Without `expireSeconds`, or with `expireSeconds=-1`, it does not expire. `GET /api/account/token` lists API tokens and `DELETE /api/account/token/{id}` revokes one.

## Check the HTTP status and the `code` field

A request has succeeded only when the HTTP status is 2xx and the `code` field of the body is `0`.

- A request that HertzBeat understands but rejects, such as an invalid parameter or a duplicate name, returns HTTP 200 with a non-zero `code` and the reason in `msg`:

  ```json
  {"code":1,"data":null,"msg":"Params field enableSshTunnel is required."}
  ```

- A missing, expired or wrong-scope token returns HTTP 401, an insufficient role returns 403, and a body that is malformed or breaks a field constraint returns 400. The body of these answers is not always JSON.

The commands on this page use `curl -f`, which fails on HTTP 4xx and 5xx, and `jq -e`, which fails when the expected field is absent.

## Add a MySQL monitor

### 1. Find the monitor type

The `app` of a monitor is the name of its monitoring template. List the available ones:

```shell
curl -fsS -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/apps/defines?lang=en-US" |
  jq -r '.data | to_entries[] | "\(.key)\t\(.value)"'
```

### 2. Read the parameter definitions

```shell
curl -fsS -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/apps/mysql/params" |
  jq -r '.data[] | [.field, .type, .required, .defaultValue] | @tsv'
```

```text
host                host      true
port                number    true   3306
timeout             number    false  6000
database            text      false
username            text      false
password            password  false
url                 text      false
enableSshTunnel     boolean   true
...
```

### 3. Create the monitor

Send every field of the definition, including the optional ones you leave empty. A field that is absent from the request is not filled in when the monitor is created, and the template placeholder that refers to it stays unresolved. The monitor is still created, but its collection can fail: with the built-in MySQL query engine, a monitor created without the optional `url` field does.

The command below takes the values you set, falls back to `defaultValue`, sends an empty string for an optional field, and stops when a required field has neither a value nor a default.

```shell
export MYSQL_PASSWORD

curl -fsS -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/apps/mysql/params" |
jq --arg name mysql-orders-db '
  {host: "10.0.0.5", port: "3306", username: "hzb_monitor", password: $ENV.MYSQL_PASSWORD, enableSshTunnel: "false"} as $values
  | {monitor: {name: $name, app: "mysql", intervals: 60},
     params: [.data[] | {field, paramValue: (
       $values[.field] // .defaultValue
       // (if .required then error("no value for required field " + .field) else "" end)
       | tostring)}]}' |
curl -fsS -X POST -H @"$HERTZBEAT_AUTH" -H 'Content-Type: application/json' -d @- "$HERTZBEAT_URL/api/monitor"
```

```json
{"code":0,"data":null,"msg":"Add success"}
```

- Every `paramValue` is a string, also for numbers and booleans.
- `intervals` is the collection interval in seconds.
- The password is stored encrypted, and later reads of the monitor return it as `******`.

### 4. Confirm availability

The response does not contain the id of the new monitor. Look it up by name. `search` is a fuzzy match on name and host, so select the exact name from the result:

```shell
curl -fsS -G -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/monitors" \
  --data-urlencode app=mysql --data-urlencode search=mysql-orders-db --data-urlencode pageSize=100 |
jq -c '.data.content[] | select(.name == "mysql-orders-db") | {id, name, app, instance, status}'
```

```json
{"id":716040703725568,"name":"mysql-orders-db","app":"mysql","instance":"10.0.0.5:3306","status":1}
```

| `status` | Meaning |
| --- | --- |
| `0` | Paused |
| `1` | Up |
| `2` | Down: the availability check failed |
| `3` | Waiting for the first result |

A new monitor starts at `3`. Query again after one collection interval.

## Running the same request twice

Monitor names are unique, so repeating a request, for example after a timeout, does not create a second monitor:

```json
{"code":1,"data":null,"msg":"Monitoring name already exists!"}
```

Look the name up as in step 4. When `app` and `instance` are the ones you sent, the monitor is already registered. When they differ, the name belongs to another monitor and you need a different one.

Uniqueness is by name only. The same host under a different name is accepted as a second monitor, and two requests with the same name sent at the same moment can both be created. A name also cannot be the name of a monitor type, such as `mysql`.

## Remove a monitor

```shell
curl -fsS -X DELETE -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/monitors?ids=716040703725568"
```

## Skill for AI agents

Save the following as `hertzbeat-add-monitor/SKILL.md` in the skills directory of your agent. Provide `HERTZBEAT_URL` and `HERTZBEAT_AUTH` in its environment as described in [Prepare the credentials](#prepare-the-credentials), and do not paste tokens or passwords into the conversation.

````markdown
---
name: hertzbeat-add-monitor
description: Register a service (database, host, website, middleware) in Apache HertzBeat for monitoring through its REST API. Use after setting up a service that should be monitored, or when asked to add a monitor to HertzBeat.
---
# Add a monitor to HertzBeat

Requires `curl`, `jq`, and two environment variables: `HERTZBEAT_URL`, and `HERTZBEAT_AUTH`, the path of a file holding the `Authorization` header. Pass it to every request as `curl -fsS -H @"$HERTZBEAT_AUTH"`. If either is missing, stop and ask for it. Never read, print or copy the content of that file.

A request succeeded only if the HTTP status is 2xx and the JSON body has `code == 0`. Rejected requests often return HTTP 200 with a non-zero `code` and the reason in `msg`. On any other outcome, stop and report `msg`; do not guess a fix. The only exception is the duplicate-name answer handled in step 7.

1. Pick the monitor type. `GET /api/apps/defines?lang=en-US` returns a map whose keys are the `app` names (for example `mysql`, `redis`, `linux`).
2. Read its parameters with `GET /api/apps/{app}/params`. Each entry has `field`, `type`, `required` and `defaultValue`.
3. Decide a value for every field:
   - a value you know, else the `defaultValue`;
   - for a `required` field with neither, stop and ask; never send an empty string for it;
   - for an optional field with neither, send `""`. Do not leave any field out: omitted fields break collection even though the request succeeds.
4. Choose a unique, descriptive monitor name that is not the name of a monitor type.
5. `POST /api/monitor` with header `Content-Type: application/json` and body `{"monitor": {"name": ..., "app": ..., "intervals": 60}, "params": [{"field": ..., "paramValue": ...}]}`.
   - Every `paramValue` is a string, also for numbers and booleans.
   - Build the body with `jq` and pipe it to `curl -d @-`. Take passwords from environment variables inside `jq` (`$ENV.NAME`) or from files. Never put them in command arguments and never echo them.
6. Find the monitor with `GET /api/monitors?app={app}&search={name}&pageSize=100` (URL-encode the values with `curl -G --data-urlencode`) and select the entry whose `name` matches exactly.
7. If step 5 answered `"Monitoring name already exists!"`, compare `app` and `instance` (`host:port`) of that entry with what you sent. If they match, the monitor is already registered: continue. If they differ, stop and report the name conflict.
8. Read `status`: `1` up, `2` down, `3` waiting for the first result, `0` paused. On `3`, query again after one interval, at most three times.
9. Report the monitor name, id and status. On `2`, or if `3` persists, report that the monitor exists but is not available, and check host, port and credentials before changing anything.

Do not delete or modify existing monitors unless asked to.
````
