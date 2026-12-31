---
id: mysql_account_expiry
title: "Monitoring: MySQL Account Expiry"
sidebar_label: "MySQL Account Expiry"
keywords:
  - mysql account expiry
  - mysql password expiration
  - mysql security monitoring
---

The `account_expiry` metric set reads one row per MySQL account from `mysql.user`.
Use both `user` and `host` to identify an account.

## Account expiry metrics

| Metric | Description |
| --- | --- |
| `user` | MySQL user name. |
| `host` | Host part of the MySQL account name. |
| `days_left` | Password lifetime in days minus the number of calendar days since the last password change. |
| `password_expired` | Value of the `password_expired` column in `mysql.user`. |

The query uses `password_lifetime` and `password_last_changed` to calculate `days_left`.
It does not return them as separate metrics. If either is `NULL`, the query returns
`NULL` for `days_left`. This does not mean that the password expires today.
