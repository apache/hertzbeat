---
id: alert_bark
title: 告警 Bark 通知
sidebar_label: 告警 Bark 通知
keywords: [开源监控, 开源告警, Bark 通知, iOS 推送通知]
---

> 阈值触发后，通过 [Bark](https://bark.day.app) 将告警推送到 iPhone 或 iPad。

## 操作步骤

### 获取 Bark 设备密钥

1. 在 iOS 设备上安装 **Bark** 应用，并允许通知。
2. 打开应用，可以看到形如 `https://api.day.app/<设备密钥>/...` 的示例地址，服务器地址后面的第一段路径就是设备密钥。
3. 如果使用自建的 [bark-server](https://github.com/Finb/bark-server)，请先在应用中添加该服务器，并记下服务器地址和在它上面注册得到的设备密钥。

### 在 HertzBeat 添加接收人

1. **告警通知 -> 新增接收人 -> Bark**。
2. **Bark 设备密钥**：粘贴设备密钥，按密钥保存。
3. **Bark 服务地址**：留空则使用官方服务器 `https://api.day.app`；使用自建 bark-server 时填写其地址，例如 `https://bark.example.com`。只填服务器地址，不要带设备密钥。以后修改该地址时需要重新填写设备密钥，已保存的密钥只用于保存时的服务器。
4. **新增通知策略并关联该接收人**。只新增接收人不会生效，还必须用策略指定哪些告警发给它。

> HertzBeat 通过 `POST <服务地址>/push` 发送告警，设备密钥放在 JSON 请求体中，不会出现在请求地址里。

### 通知级别

HertzBeat 会根据告警设置 Bark 的中断级别：

| 告警 | Bark 级别 |
| --- | --- |
| 触发中，级别为 `emergency` 或 `critical` | `timeSensitive` |
| 触发中，其他级别 | `active` |
| 非触发状态，例如已恢复 | `passive` |

如果 HertzBeat 配置了控制台地址，点击通知会打开该地址。

### 常见问题

设备没有收到通知：

- 确认告警中心已经触发告警。
- 确认设备密钥正确，且与 **Bark 服务地址** 中的服务器对应。在官方服务器注册的密钥不能用于自建服务器，反之亦然。
- 确认 HertzBeat 所在网络可以访问 Bark 服务器。
- 如果自建的 Bark 服务器使用内网或回环地址（例如 `192.168.1.10` 或 `localhost`），HertzBeat 会拒绝该地址，除非在 `application.yml` 的 `alerter.internal-url-allowlist` 中列出该主机。
- 确认通知策略已关联该接收人。
