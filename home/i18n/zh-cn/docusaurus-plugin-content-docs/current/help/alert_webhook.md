---
id: alert_webhook
title: 告警 Webhook 回调通知
sidebar_label: 告警 Webhook 回调通知
keywords: [告警通知, Webhook, Bearer, JWT, Basic 认证]
---

HertzBeat 通过 HTTP POST 请求向 Webhook 地址发送 JSON 格式的告警。
如果接收服务要求在 `Authorization` 请求头中携带 JWT，请选择 **Bearer**，
在认证令牌中只填写 JWT。HertzBeat 会自动添加 `Bearer` 前缀。

## 配置接收人

1. 打开**通知接收人**，选择**新增接收对象**。
2. 填写接收对象名称，将通知方式设为 **WebHook**，在 **WebHook 地址**中填写接收服务的 HTTPS 地址。
3. 选择**认证方式**，按接收服务的要求填写凭据。

| 认证方式 | **认证令牌**的填写内容 | HertzBeat 发送的请求头 |
| --- | --- | --- |
| `None` | 不显示此字段 | 不发送 `Authorization` 请求头 |
| `Bearer` | 接收服务接受的令牌，例如 JWT | `Authorization: Bearer <token>` |
| `Basic` | 对 `username:password` 进行 Base64 编码后的值 | `Authorization: Basic <encoded-credentials>` |

选择 `Bearer` 或 `Basic` 后，只填写令牌或编码后的值，省略认证方式前缀。
请勿将凭据写入通知模板或分享含有凭据的截图。

## 测试并配置告警发送规则

1. 在接收人编辑窗口中选择**发送告警测试**，确认接收服务接受了测试请求。
2. 保存接收人。打开**通知发送规则**，将该接收人添加到一条已启用且能匹配目标告警的规则中。

测试会直接向接收人发送一条示例通知。使用内置 Webhook 模板时，测试请求的 `alerts` 数组应包含两条告警，
`triggerTimes` 的值分别为 `2` 和 `4`。如果测试成功却收不到实际告警，请检查告警是否已触发，
以及告警标签是否匹配发送规则。

[通知模板](./alert_notification_template.md)决定 JSON 请求体的内容。
默认 Webhook 模板将同组的各条告警放入 `alerts` 数组，可从每个元素读取该条告警的
`labels` 和 `triggerTimes`。告警组的 `status`、`commonLabels` 和
`commonAnnotations` 位于 JSON 顶层。

## 排查认证失败

如果接收服务返回 HTTP 401，请检查令牌是否适用于该服务、是否已过期。
使用 JWT 时，请检查认证令牌中是否重复填写了 `Bearer` 前缀。
更换令牌时，请在编辑窗口中填写新值并保存接收人。将已配置的凭据留空会保留原值。
