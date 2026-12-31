---
id: mysql_account_expiry
title: MySQL 账号密码有效期监控
sidebar_label: MySQL 账号密码有效期
---

`account_expiry` 指标集从 `mysql.user` 读取数据，每个 MySQL 账号对应一行。
请结合 `user` 和 `host` 区分同名账号。

## 账号密码有效期指标

| 指标 | 说明 |
| --- | --- |
| `user` | MySQL 用户名。 |
| `host` | MySQL 账号名中的主机部分。 |
| `days_left` | 密码有效天数减去自上次修改密码以来经过的自然日数。 |
| `password_expired` | `mysql.user` 表中 `password_expired` 列的原始值。 |

查询使用 `password_lifetime` 和 `password_last_changed` 计算 `days_left`，这两个字段不会作为独立指标返回。
如果任一字段为 `NULL`，查询返回的 `days_left` 也为 `NULL`。空值不代表密码今天到期。
