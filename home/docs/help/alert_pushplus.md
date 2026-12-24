---
id: alert_pushplus
title: Alert PushPlus Notifications
sidebar_label: Alert PushPlus Notification
keywords: [open source monitoring tool, open source alerter, pushplus notification]
---

> Send a threshold alert message to WeChat or another configured PushPlus channel.

## Steps

### Get a PushPlus token

1. Sign in at [PushPlus](https://www.pushplus.plus/) and open the token page.
2. Copy your user token or a message token. HertzBeat uses the token as the `token` field when calling the PushPlus send API.

### Add a HertzBeat receiver

1. Go to **Alarm notification -> Add receiver -> PushPlus**.
2. Enter the PushPlus token and select **OK**.
3. Create a notification policy and associate this receiver. A receiver does not receive alerts until a policy selects it.

### Notification behavior

HertzBeat sends a JSON `POST` request to `https://www.pushplus.plus/send` with the token, alert title, rendered alert content, and the `html` template. The token is stored as a secret and is not returned by the receiver API.

PushPlus accepts the request when the response JSON has `code = 200`. According to the PushPlus API, this means the service accepted the request and processes delivery asynchronously. A non-200 response code or a non-200 HTTP status is treated as a HertzBeat notification failure.

## FAQ

The message was not received:

- Confirm the alert was triggered in the alert center.
- Confirm the token is valid and the PushPlus channel is available.
- Confirm the notification policy is associated with this receiver.
- Check the HertzBeat alerter log for a PushPlus error response.
