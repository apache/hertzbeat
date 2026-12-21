---
id: alert_pushplus
title: 告警 PushPlus 通知
sidebar_label: 告警 PushPlus 通知
keywords: [开源监控, 开源告警, PushPlus 通知]
---

> 阈值触发后，通过 PushPlus 将告警消息发送到微信等已配置渠道。

## 操作步骤

### 获取 PushPlus 令牌

1. 登录 [PushPlus 官网](https://www.pushplus.plus/)，进入令牌页面。
2. 复制用户令牌或消息令牌。HertzBeat 调用 PushPlus 消息接口时会将其作为 `token` 字段发送。

### 在 HertzBeat 添加接收人

1. 进入 **告警通知 -> 新增接收人 -> PushPlus**。
2. 填写 PushPlus 令牌并点击**确定**。
3. 新增通知策略并关联该接收人。只新增接收人不会生效，还必须通过通知策略指定哪些告警发送给它。

### 通知行为

HertzBeat 向 `https://www.pushplus.plus/send` 发送 JSON `POST` 请求，请求包含令牌、告警标题、渲染后的告警内容和 `html` 消息模板。令牌作为密钥保存，接收人接口不会返回令牌明文。

PushPlus 返回 JSON 中的 `code = 200` 表示服务端已接收请求。根据 PushPlus 接口说明，消息随后会异步处理。响应码不是 200，或 HTTP 状态不是 200 时，HertzBeat 会将本次通知记为失败。

## 常见问题

没有收到消息：

- 确认告警中心已经触发告警。
- 确认 PushPlus 令牌有效且对应渠道可用。
- 确认通知策略已关联该接收人。
- 查看 HertzBeat 告警日志中的 PushPlus 错误响应。
