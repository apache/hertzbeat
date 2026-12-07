---
id: redfish
title: Monitoring Redfish Servers
sidebar_label: Redfish
keywords: [open source monitoring tool, open source server monitoring tool, Redfish monitoring, BMC monitoring]
---

> Collect and monitor the chassis, battery and fan status of servers whose BMC provides a Redfish service.

**Protocol Used: Redfish**

## Pre-monitoring Operations

HertzBeat connects to the Redfish service of the server's BMC over HTTPS. It creates a session by sending the username and password to `/redfish/v1/SessionService/Sessions`, then reads these resources with the session token:

| Metrics Set | Redfish Resource                                                                                                                                         |
|-------------|----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Chassis     | Members of `/redfish/v1/Chassis`                                                                                                                         |
| Battery     | Members of `/redfish/v1/Chassis/{ChassisId}/PowerSubsystem/Batteries`                                                                                    |
| Fan         | Members of `/redfish/v1/Chassis/{ChassisId}/ThermalSubsystem/Fans`, or the `Fans` array of `/redfish/v1/Chassis/{ChassisId}/Thermal` when the BMC does not provide `ThermalSubsystem` |

1. Make sure the Redfish service of the BMC is enabled and its HTTPS port is reachable from the HertzBeat collector.
2. Prepare a BMC account that is allowed to log in to Redfish and read these resources.
3. Add the Redfish monitor in HertzBeat with the BMC address, port and account.

## Configuration Parameters

| Parameter Name      | Parameter Help Description                                                                                                                                       |
|---------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Target Host         | The IPv4, IPv6 or domain name of the BMC. Note ⚠️ Without protocol header (eg: https://, http://).                                                               |
| Task Name           | The name that identifies this monitoring, and the name needs to be unique.                                                                                       |
| Port                | The HTTPS port of the Redfish service. Default: 443.                                                                                                             |
| Username            | The BMC account used to create the Redfish session.                                                                                                              |
| Password            | The password of the BMC account.                                                                                                                                 |
| Query Timeout       | Hidden parameter. Timeout of Redfish requests, in milliseconds. Default: 6000.                                                                                   |
| Collection Interval | Interval time for monitoring periodic data collection, in seconds. The minimum interval that can be set is 30 seconds.                                          |
| Whether to Detect   | Whether to detect and check the availability of monitoring before adding monitoring. The add or modify operation continues only after the detection is successful. |
| Description Remarks | More remark information to identify and describe this monitoring.                                                                                                |

## Collection Metrics

The Redfish Property column shows the property of each resource that the metric is read from.

### Metrics Set: Chassis

| Metric Name | Metric Unit |  Metric Help Description  | Redfish Property |
|-------------|-------------|---------------------------|------------------|
| id          | None        | Chassis unique identifier | `@odata.id`      |
| name        | None        | Chassis name              | `Name`           |
| type        | None        | Chassis type              | `ChassisType`    |
| state       | None        | Chassis state             | `Status.State`   |
| health      | None        | Chassis health            | `Status.Health`  |

### Metrics Set: Battery

| Metric Name   | Metric Unit |  Metric Help Description  | Redfish Property |
|---------------|-------------|---------------------------|------------------|
| id            | None        | Battery unique identifier | `@odata.id`      |
| name          | None        | Battery name              | `Name`           |
| state         | None        | Battery state             | `Status.State`   |
| health        | None        | Battery health            | `Status.Health`  |
| charge_status | None        | Battery charge status     | `ChargeState`    |

### Metrics Set: Fan

| Metric Name | Metric Unit |    Metric Help Description    |    Redfish Property     |
|-------------|-------------|-------------------------------|-------------------------|
| id          | None        | Fan unique identifier         | `@odata.id`             |
| name        | None        | Fan name                      | `Name`                  |
| state       | None        | Fan state                     | `Status.State`          |
| health      | None        | Fan health                    | `Status.Health`         |
| temperature | %           | Fan speed as a percentage     | `SpeedPercent.Reading`  |
| speed       | RPM         | Fan speed                     | `SpeedPercent.SpeedRPM` |

For fans read from the legacy `Thermal` resource, `speed` comes from `Reading` when `ReadingUnits` is `RPM`, and `temperature` is empty.
