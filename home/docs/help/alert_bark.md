---
id: alert_bark
title: Alert Bark Notifications
sidebar_label: Alert Bark Notification
keywords: [open source monitoring tool, open source alerter, bark notification, ios push notification]
---

> Send an alarm message after the threshold is triggered, and push it to an iPhone or iPad through [Bark](https://bark.day.app).

## Steps

### Get the Bark device key

1. Install the **Bark** app on the iOS device and allow notifications.
2. Open the app. It shows example URLs such as `https://api.day.app/<device key>/...`. The path segment right after the server address is the device key.
3. If you run your own [bark-server](https://github.com/Finb/bark-server), add it in the app and note its address and the device key registered on it.

### Add a HertzBeat receiver

1. **Alarm notification -> Add receiver -> Bark**.
2. **Bark device key**: paste the device key. It is stored as a secret.
3. **Bark server URL**: leave it empty to use the official server `https://api.day.app`, or enter the address of your own bark-server, for example `https://bark.example.com`. Enter the server address only, without the device key. If you change this address later, enter the device key again: a saved key is only used with the server it was saved for.
4. **Add a notification policy and associate the receiver**. A receiver does not receive alerts until a policy selects it.

> HertzBeat sends the alert with `POST <server>/push` and puts the device key in the JSON body, so the key does not appear in the request URL.

### Notification level

HertzBeat sets the Bark interruption level from the alert:

| Alert | Bark level |
| --- | --- |
| Firing, severity `emergency` or `critical` | `timeSensitive` |
| Firing, any other severity | `active` |
| Not firing, for example recovered | `passive` |

When the console URL is configured in HertzBeat, tapping the notification opens it.

### FAQ

The device did not receive the notification:

- Confirm the alert was triggered in the alert center.
- Confirm the device key is correct and belongs to the server set in **Bark server URL**. A key registered on the official server does not work on a self-hosted server, and the other way around.
- Confirm HertzBeat can reach the Bark server over the network.
- If a self-hosted Bark server is on a private or loopback address (for example `192.168.1.10` or `localhost`), HertzBeat rejects the URL unless its host is listed under `alerter.internal-url-allowlist` in `application.yml`.
- Confirm the notification policy is associated with this receiver.
