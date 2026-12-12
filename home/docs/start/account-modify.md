---
id: account-modify  
title: Modify Account Username Password And Secret        
sidebar_label: Update Account Secret
---

## Administrator accounts

Create the first administrator in the setup wizard. Management requires an enabled account with the exact lowercase role `admin`. Choose a username appropriate to your deployment.

Before upgrading, review each account that needs management access.
The management database takes precedence for persisted identities.
For a custom identity still provided by `config/sureness.yml`, the deployment administrator explicitly assigns `role: [admin]`, restarts the server and verifies a fresh sign-in.
Grant administrator access individually.
Check the workspace and scope when replacing credentials or reissuing tokens.
After migrating an account to the management database, sign in again if a legacy session token predates credential versioning.
Changing the password invalidates management sessions from earlier credential versions.

These management rules are an excerpt from the release policy. Machine ingestion retains its endpoint-specific authentication.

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
  # The OpenAPI document is a map of every route, parameter and model, so it is
  # scoped like any other administrative resource instead of being anonymous
  - /v3/api-docs/**===get===[admin]
  - /v3/api-docs.yaml===get===[admin]
  - /v3/api-docs.yaml/**===get===[admin]
  - /v2/api-docs/**===get===[admin]
  - /swagger-resources/**===get===[admin]
```

## OpenAPI Document And Swagger UI

The generated OpenAPI document lists every route, http method, parameter name and type, and every request and response model. It is a ready made map of the attack surface, so HertzBeat does not serve it by default: `springdoc.api-docs.enabled` and `springdoc.swagger-ui.enabled` are both `false` in the shipped `application.yml`, which makes `/v3/api-docs` and `/swagger-ui/index.html` return 404.

If you need the document, opt in by updating the `application.yml` file in the `config` directory:

```yaml
springdoc:
  api-docs:
    enabled: true
  swagger-ui:
    enabled: true
```

Once enabled, the document endpoints are still scoped to the `admin` role by the `resourceRole` rules above. Sign in to the HertzBeat web application as an administrator before opening `/swagger-ui/index.html`; the Swagger UI attaches the stored HertzBeat token to its same-origin document and try-it-out requests, and the page loads without asking for anything.

Without that session the document is not exposed, but the page does not fail silently either. `/swagger-ui/index.html` is a static file and still loads; its request for `/v3/api-docs/swagger-config` is answered with `401` and a `WWW-Authenticate: Digest` challenge, so the browser asks for a username and password. Administrator credentials entered there let the document through, and an account without the `admin` role is answered with `403`.

The document can also be fetched directly with an administrator token:

```shell
curl -H "Authorization: Bearer $YOUR_ADMIN_TOKEN" http://localhost:1157/v3/api-docs
```

> ⚠️ Do not move the OpenAPI paths into `excludedResource`; doing so makes the complete document anonymous again.

## Update Security Secret

> This secret is the key for account security encryption management and needs to be updated to your custom key string of the same length.

Update the `application.yml` file in the `config` directory, modify the `sureness.jwt.secret` parameter to your custom key string of the same length.

```yaml
sureness:
  jwt:
    secret: 'CyaFv0bwq2Eik0jdrKUtsA6bx4sDJeFV643R
             LnfKefTjsIfJLBa2YkhEqEGtcHDTNe4CU6+9
             8tVt4bisXQ13rbN0oxhUZR73M6EByXIO+SV5
             dKhaX0csgOCTlCxq20yhmUea6H6JIpSE2Rwp'
```

**Restart HertzBeat, access [http://ip:1157/](http://ip:1157/) to explore**
