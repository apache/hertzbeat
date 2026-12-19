---
id: account-modify  
title: 配置修改账户密码和加密密钥        
sidebar_label: 更新账户和密钥
---

## 管理员账号

首次安装时，在设置向导中创建管理员。2.0 管理端只接受角色列表中含有小写 `admin` 的启用账号。用户名可以自定。

升级前，逐个核实需要管理权限的账号。持久化账号以管理数据库中的记录为准。尚未迁入数据库的自定义账号由部署管理员在 `config/sureness.yml` 中显式配置 `role: [admin]`。随后重启服务，重新登录。旧只读和编辑账号须经人工批准才能获得管理员权限。轮换密码及重新签发令牌后，检查所属工作区和作用域。将账号迁入管理数据库后，如果旧会话令牌缺少凭据版本，请重新登录。修改密码后，旧版本凭据签发的管理会话会失效。

下列管理接口规则摘自发布配置。机器接入沿用各自的鉴权规则。

```yaml
resourceRole:
  - /api/account/auth/refresh===post===[admin]
  - /api/apps/**===get===[admin]
  - /api/monitor/**===get===[admin]
  - /api/monitor/**===post===[admin]
  - /api/monitor/**===put===[admin]
  - /api/monitor/**===delete===[admin]
  - /api/monitors/**===get===[admin]
  - /api/monitors/**===post===[admin]
  - /api/monitors/**===put===[admin]
  - /api/monitors/**===delete===[admin]
  - /api/alert/**===get===[admin]
  - /api/alert/**===post===[admin]
  - /api/alert/**===put===[admin]
  - /api/alert/**===delete===[admin]
  - /api/alerts/**===get===[admin]
  - /api/alerts/report===post===[admin,user]
  - /api/alerts/report/*===post===[admin,user]
  - /api/alerts/**===post===[admin]
  - /api/alerts/**===put===[admin]
  - /api/alerts/**===delete===[admin]
  - /api/notice/**===get===[admin]
  - /api/notice/**===post===[admin]
  - /api/notice/**===put===[admin]
  - /api/notice/**===delete===[admin]
  - /api/config/email===get===[admin]
  - /api/config/email===post===[admin]
  - /api/config/sms===get===[admin]
  - /api/config/sms===post===[admin]
  - /api/config/system===get===[admin]
  - /api/config/system===post===[admin]
  - /api/config/timezones===get===[admin]
  - /api/config/oss===get===[admin]
  - /api/config/oss===post===[admin]
  - /api/config/mute===get===[admin]
  - /api/config/mute===post===[admin]
  - /api/config/template===get===[admin]
  - /api/config/template===post===[admin]
  - /api/config/template/*===put===[admin]
  - /api/config/secret===get===[admin]
  - /api/config/secret===post===[admin]
  - /api/config/provider===get===[admin]
  - /api/config/provider===post===[admin]
  - /api/label===get===[admin]
  - /api/label===post===[admin]
  - /api/label===put===[admin]
  - /api/label===delete===[admin]
  - /api/summary/**===get===[admin]
  - /api/summary/**===post===[admin]
  - /api/summary/**===put===[admin]
  - /api/summary/**===delete===[admin]
  - /api/collector===get===[admin]
  - /api/collector/*/runtime-config===get===[admin]
  - /api/collector/**===get===[admin]
  - /api/collector/**===post===[admin]
  - /api/collector/online===put===[admin]
  - /api/collector/offline===put===[admin]
  - /api/collector/*/runtime-config===put===[admin]
  - /api/collector/**===put===[admin]
  - /api/collector===delete===[admin]
  - /api/collector/**===delete===[admin]
  - /api/status/page/**===get===[admin]
  - /api/status/page/**===post===[admin]
  - /api/status/page/**===put===[admin]
  - /api/status/page/**===delete===[admin]
  # OpenAPI 文档包含全部路由、参数与数据模型,等同于一份接口地图,
  # 因此按普通管理类资源收敛到 admin,不再匿名开放
  - /v3/api-docs/**===get===[admin]
  - /v3/api-docs.yaml===get===[admin]
  - /v3/api-docs.yaml/**===get===[admin]
  - /v2/api-docs/**===get===[admin]
  - /swagger-resources/**===get===[admin]
```

## OpenAPI 文档与 Swagger UI

生成的 OpenAPI 文档会列出全部路由、HTTP 方法、参数名与类型，以及所有请求和响应模型，等同于一份现成的攻击面地图，因此 HertzBeat 默认不对外提供：随包发布的 `application.yml` 中 `springdoc.api-docs.enabled` 与 `springdoc.swagger-ui.enabled` 均为 `false`，此时 `/v3/api-docs` 和 `/swagger-ui/index.html` 返回 404。

如果确实需要该文档，更新 `config` 目录下的 `application.yml` 文件显式开启：

```yaml
springdoc:
  api-docs:
    enabled: true
  swagger-ui:
    enabled: true
```

开启之后，文档接口仍然被上面的 `resourceRole` 规则收敛在 `admin` 角色。请先以管理员身份登录 HertzBeat Web 应用，再打开 `/swagger-ui/index.html`；Swagger UI 会在同源的文档请求与 try-it-out 请求中附带 HertzBeat 保存的令牌，页面不会再要求任何输入。

没有该会话时文档同样不会泄露，但页面并非静默失败：`/swagger-ui/index.html` 是静态文件，仍然可以打开，而它请求 `/v3/api-docs/swagger-config` 会得到 `401` 与 `WWW-Authenticate: Digest` 挑战，浏览器因此弹出用户名密码框。在该弹框中输入管理员账号可以正常加载文档；没有 `admin` 角色的账号则会收到 `403`。

也可以直接携带管理员令牌获取文档：

```shell
curl -H "Authorization: Bearer $YOUR_ADMIN_TOKEN" http://localhost:1157/v3/api-docs
```

> ⚠️ 不要把 OpenAPI 路径放回 `excludedResource`，否则完整接口文档会再次匿名开放。

## 更新安全密钥

> 此密钥为账户安全加密管理的密钥，需要更新为相同长度的你自定义密钥串。

更新 `config` 目录下的 `application.yml` 文件，修改 `sureness.jwt.secret` 参数为你自定义的相同长度的密钥串。

```yaml
sureness:
  jwt:
    secret: 'CyaFv0bwq2Eik0jdrKUtsA6bx4sDJeFV643R
             LnfKefTjsIfJLBa2YkhEqEGtcHDTNe4CU6+9
             8tVt4bisXQ13rbN0oxhUZR73M6EByXIO+SV5
             dKhaX0csgOCTlCxq20yhmUea6H6JIpSE2Rwp'
```

**重启 HertzBeat 浏览器访问 [http://ip:1157/](http://ip:1157/) 即可探索使用 HertzBeat**
