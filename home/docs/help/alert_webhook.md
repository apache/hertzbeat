---
id: alert_webhook
title: Webhook alert notifications
sidebar_label: Webhook notifications
keywords: [alert notifications, webhook, Bearer, JWT, Basic authentication]
---

HertzBeat sends alerts to your webhook URL as HTTP POST requests with a JSON body.
If the receiving service expects a JWT in the `Authorization` header, select **Bearer**
and enter only the JWT. HertzBeat adds the `Bearer` prefix.

## Configure the receiver

1. Open **Notification receivers** and select **New receiver**.
2. Enter a receiver name, choose **WebHook** as the notification method and enter the
   receiving service's HTTPS endpoint in **WebHook URL**.
3. Choose **Authentication** and enter the credential required by the receiving service.

| Authentication | What to enter in **Authentication token** | Header sent by HertzBeat |
| --- | --- | --- |
| `None` | The field is hidden. | No `Authorization` header |
| `Bearer` | The token issued for the receiving service, such as a JWT | `Authorization: Bearer <token>` |
| `Basic` | The Base64 encoding of `username:password` | `Authorization: Basic <encoded-credentials>` |

For both authenticated modes, omit the scheme name from the token field.
Keep credentials out of the notification template and any screenshots you share.

## Test and route alerts

1. In the receiver editor, select **Send alert test**. Check that your endpoint accepts the test request.
2. Save the receiver. Under **Notification delivery rules**, add the receiver to an enabled rule
   that matches the alerts you want to forward.

The test sends a sample notification directly to the receiver. With the built-in webhook
template, look for two entries in the `alerts` array with `triggerTimes` values of `2` and `4`.
If the test succeeds but real alerts do not arrive, check that the alert fired and that
its labels match the delivery rule.

The [notification template](./alert_notification_template.md) controls the JSON body.
The default template puts each alert's `labels` and `triggerTimes` in its own array entry.
The group's `status`, `commonLabels` and `commonAnnotations` are top-level fields.

## Troubleshoot authentication

If the endpoint returns HTTP 401, check that the token is valid for that service and has
not expired. For a JWT, check that the token field does not already start with `Bearer`.
When rotating a token, enter the replacement in the editor and save the receiver.
Leaving a saved credential blank keeps its previous value.
