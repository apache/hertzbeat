---
id: monitor_api
title: 通过 REST API 添加监控
sidebar_label: 通过 API 添加监控
keywords: [REST API, API 令牌, 自动化, AI agent, 添加监控]
---

在页面上添加监控时，界面调用的就是 HertzBeat 的 REST API，所以脚本、CI 任务或 AI agent 用 `curl` 和 `jq` 也能做同样的事。本页以登记一个 MySQL 实例为例；其他监控类型只是参数不同。

AI agent 可以直接使用[本页末尾的技能文件](#给-ai-agent-的技能文件)。

## 调用方能做什么

所有角色都能读取监控。添加监控需要 `user` 或 `admin` 角色，删除监控需要 `admin`。请求用 Bearer 令牌认证，令牌有两种：

| 令牌 | 获取方式 | 有效期 | 以谁的身份行事 |
| --- | --- | --- | --- |
| 会话令牌 | 用账号登录 | 一小时 | 该账号 |
| API 令牌 | 由管理员创建 | 到期或被吊销为止 | 创建它的管理员 |

API 令牌还带有范围。默认的 `api-admin` 允许该管理员能发出的所有请求，包括再创建 API 令牌；`readonly-query` 只允许读取请求。添加监控需要 `api-admin`。

:::caution
用令牌发出的 REST 调用不受 Agent Gateway 的工作区、目标授权、审批和审计控制约束。持有 `api-admin` 令牌的 agent 能做创建该令牌的管理员能做的任何事。调用方只需要添加监控时，优先使用非管理员账号的会话令牌；否则给 API 令牌设置有效期，用完后吊销。
:::

## 准备凭据

```shell
export HERTZBEAT_URL=http://localhost:1157
```

用下面三种方式之一拿到令牌。两条命令都从已导出的环境变量读取账号。HertzBeat 不在本机时请使用 HTTPS。

- 在页面"设置"里创建 API 令牌，放进 `HERTZBEAT_TOKEN`。
- 登录获取会话令牌：

  ```shell
  HERTZBEAT_TOKEN=$(jq -n '{type: 0, identifier: $ENV.HERTZBEAT_USER, credential: $ENV.HERTZBEAT_PASSWORD}' |
    curl -fsS -X POST "$HERTZBEAT_URL/api/account/auth/form" -H 'Content-Type: application/json' -d @- |
    jq -er .data.token)
  ```

- 用管理员的会话令牌换取 API 令牌：

  ```shell
  HERTZBEAT_TOKEN=$(printf 'Authorization: Bearer %s\n' "$HERTZBEAT_TOKEN" |
    curl -fsS -X POST -H @- "$HERTZBEAT_URL/api/account/token/generate?name=provisioning&expireSeconds=86400" |
    jq -er .data.token)
  ```

然后把请求头存进只有你能读的文件。这样令牌不会出现在命令行里，否则同一台机器上的其他用户能从进程列表读到它。令牌变了就重新写一次这个文件。

```shell
export HERTZBEAT_AUTH="$HOME/.hertzbeat-auth"

(umask 077; printf 'Authorization: Bearer %s\n' "$HERTZBEAT_TOKEN" > "$HERTZBEAT_AUTH")
```

API 令牌只显示这一次。不传 `expireSeconds` 或传 `expireSeconds=-1` 时令牌不过期。`GET /api/account/token` 列出 API 令牌，`DELETE /api/account/token/{id}` 吊销令牌。

## 同时检查 HTTP 状态码和 `code` 字段

只有 HTTP 状态码是 2xx、并且响应体的 `code` 字段为 `0`，请求才算成功。

- HertzBeat 能理解但拒绝的请求，比如参数不合法或名字重复，返回 HTTP 200，`code` 不为 0，原因在 `msg` 里：

  ```json
  {"code":1,"data":null,"msg":"Params field enableSshTunnel is required."}
  ```

- 令牌缺失、过期或范围不符返回 HTTP 401，角色权限不足返回 403，请求体格式错误或违反字段约束返回 400。这些响应的内容不一定是 JSON。

本页的命令使用 `curl -f`（遇到 HTTP 4xx 和 5xx 即失败）和 `jq -e`（期望的字段不存在即失败）。

## 添加一个 MySQL 监控

### 1. 找到监控类型

监控的 `app` 就是监控模板的名字。列出可用的类型：

```shell
curl -fsS -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/apps/defines?lang=zh-CN" |
  jq -r '.data | to_entries[] | "\(.key)\t\(.value)"'
```

### 2. 读取参数定义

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

### 3. 创建监控

请求里要带上定义中的每一个字段，包括留空的可选字段。请求里没有的字段在创建监控时不会被补上，模板里引用它的占位符就一直得不到替换。监控照样创建成功，但采集可能失败：使用内置 MySQL 查询引擎时，不带可选字段 `url` 创建的监控就会采集失败。

下面的命令先用你给的值，没有就用 `defaultValue`；可选字段再没有就传空字符串，必填字段既没有值也没有默认值时则直接停止。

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

- 每个 `paramValue` 都是字符串，数字和布尔值也一样。
- `intervals` 是采集间隔，单位为秒。
- 密码会加密存储，之后读取该监控时返回 `******`。

### 4. 确认可用性

响应里没有新监控的 id，要按名字查。`search` 对名字和主机做模糊匹配，需要从结果里选出名字完全相同的那一条：

```shell
curl -fsS -G -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/monitors" \
  --data-urlencode app=mysql --data-urlencode search=mysql-orders-db --data-urlencode pageSize=100 |
jq -c '.data.content[] | select(.name == "mysql-orders-db") | {id, name, app, instance, status}'
```

```json
{"id":716040703725568,"name":"mysql-orders-db","app":"mysql","instance":"10.0.0.5:3306","status":1}
```

| `status` | 含义 |
| --- | --- |
| `0` | 已暂停 |
| `1` | 正常 |
| `2` | 异常：可用性检查失败 |
| `3` | 等待第一次结果 |

新建的监控从 `3` 开始，过一个采集间隔后再查。

## 同一个请求发两次

监控名唯一，所以重复发送同一个请求（比如超时后重试）不会建出第二个监控：

```json
{"code":1,"data":null,"msg":"Monitoring name already exists!"}
```

按第 4 步用名字查一次。`app` 和 `instance` 与你发送的一致时，说明监控已经登记；不一致时，这个名字属于另一个监控，需要换一个名字。

唯一性只看名字。同一个主机换个名字会被当作第二个监控接受；同一时刻发出的两个同名请求可能都创建成功。名字也不能与监控类型同名，比如 `mysql`。

## 删除监控

```shell
curl -fsS -X DELETE -H @"$HERTZBEAT_AUTH" "$HERTZBEAT_URL/api/monitors?ids=716040703725568"
```

## 给 AI agent 的技能文件

把下面的内容保存为 agent 技能目录下的 `hertzbeat-add-monitor/SKILL.md`。按[准备凭据](#准备凭据)一节在它的环境里提供 `HERTZBEAT_URL` 和 `HERTZBEAT_AUTH`，不要把令牌或密码粘贴到对话里。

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
