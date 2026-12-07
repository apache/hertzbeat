---
id: api_code
title: Monitoring API Code
sidebar_label: API Code
keywords: [open source monitoring tool, monitoring http api, api business status code]
---

> Call an HTTP API and read the business status code from its JSON response, for example the `code` field in `{"code": 0, "msg": "success"}`. This is the code defined by the API, not the HTTP status code.

## How it works

The monitor sends one HTTP request per collection and parses the response body as JSON.

- If the HTTP status code is not one of `200`, `201`, `202`, `300`, `301` or `302`, the collection fails with that status code.
- Otherwise, the value at the configured JsonPath becomes the `code` field, and the request time becomes `responseTime`.

To be alerted when the API returns an error code, add a threshold rule on the `code` field.

## Configuration parameters

| Parameter name       | Parameter description                                                                                                       |
|----------------------|-----------------------------------------------------------------------------------------------------------------------------|
| Target Host          | IPv4 address, IPv6 address, or domain name of the API server. Do not include `http://` or `https://`.                       |
| Monitoring name      | Unique name used to identify this monitor.                                                                                  |
| Port                 | Port of the API server. The default port is `80`.                                                                           |
| Method               | HTTP method of the request: `GET`, `POST`, `PUT` or `DELETE`.                                                               |
| URI                  | Path of the API without host and port, for example `/v2/book/bar`.                                                          |
| HTTPS                | Whether to call the API through HTTPS. When enabled, change the port to the HTTPS port, usually `443`.                      |
| JsonPath Parse Code  | JsonPath of the business status code in the response. The default value is `$.code`. Use a path that starts with `$.`, for example `$.result.status`. |
| Collector            | Collector used to schedule data collection for this monitor.                                                                |
| Collection interval  | Interval between data collections, in seconds. The minimum interval is 30 seconds.                                          |
| Bind tags            | Tags used to categorize and manage the monitored resource.                                                                  |
| Description          | Additional information about the monitor.                                                                                   |

### Advanced parameters

| Parameter name | Parameter description                                                                                                  |
|----------------|------------------------------------------------------------------------------------------------------------------------|
| Timeout(ms)    | Maximum time in milliseconds to wait for the response.                                                                 |
| Headers        | HTTP request headers.                                                                                                  |
| Params         | HTTP query parameters.                                                                                                 |
| Content-Type   | Content type of the request body.                                                                                      |
| BODY           | Request body. Only shown when the method is `POST` or `PUT`.                                                           |
| Auth Type      | Authentication type: Basic Auth, Digest Auth or Bearer Token.                                                          |
| Username       | Username for Basic Auth or Digest Auth.                                                                                |
| Password       | Password for Basic Auth or Digest Auth.                                                                                |
| Access Token   | Token for Bearer Token authentication.                                                                                 |
| Keyword        | Not used by this monitor type. The `status` metric set has no keyword count field.                                     |

## Collection metrics

### Metric set: Status

| Metric name  | Unit | Description                                                                                         |
|--------------|------|-----------------------------------------------------------------------------------------------------|
| responseTime | ms   | Response time of the API.                                                                           |
| code         | None | Business status code read from the response with the configured JsonPath. Empty if the path does not match. |

## Example

For an API at `https://api.example.com/v1/health` that returns:

```json
{"result": {"status": "OK"}, "message": "healthy"}
```

set Target Host to `api.example.com`, Port to `443`, enable HTTPS, set URI to `/v1/health` and JsonPath Parse Code to `$.result.status`. The `code` field then shows `OK`.
