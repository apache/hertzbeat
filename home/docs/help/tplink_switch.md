---
id: tplink_switch
title: "Monitoring: TP-LINK switch"
sidebar_label: TP-LINK switch
keywords: [open source monitoring tool, network monitoring, TP-LINK switch]
---

Collect availability, system information, and per-interface counters from SNMP-enabled TP-LINK switches.

**Protocol: SNMP** (see [SNMP protocol custom monitoring](../advanced/extend-snmp.md)).

## Configuration parameters

Enable SNMP on the monitored switch, ensure the collector can reach its SNMP port, and configure read-only SNMP access. Select **New TP-LINK Switch** in HertzBeat and enter the settings that match the switch.

| Parameter | Description |
|-----------|-------------|
| Target Host | IPv4 address, IPv6 address, or hostname of the switch, without a URL scheme. |
| Port | SNMP port, default 161. |
| SNMP Version | SNMPv1, SNMPv2c, or SNMPv3, as configured on the switch. |
| SNMP Community | Read community string for SNMPv1 or SNMPv2c. |
| SNMP username | Username for SNMPv3. |
| SNMP contextName | SNMPv3 context name, if configured on the switch. |
| SNMP authPassword | Authentication passphrase for SNMPv3, if required. |
| authPassword Encryption | SNMPv3 authentication algorithm: MD5 or SHA1. Match the switch configuration. |
| SNMP privPassphrase | Privacy passphrase for SNMPv3, if required. |
| privPassword Encryption | SNMPv3 privacy algorithm: DES or AES128. Match the switch configuration. |
| Timeout(ms) | SNMP collection timeout in milliseconds, default 6000. |

## Collected metrics

### Metric set: system

The system group is collected first and determines monitor availability. Interface metrics are scheduled after successful system collection.

| Metric | Description |
|--------|-------------|
| `name` | System name. |
| `descr` | System description. |
| `uptime` | Time since the network management portion of the system was last initialized. |
| `location` | Configured system location. |
| `contact` | Configured system contact. |
| `responseTime` | SNMP response time in milliseconds. |

### Metric set: interfaces

| Metric | Description |
|--------|-------------|
| `index` | Interface index. |
| `descr` | Interface description, used as a metric label. |
| `mtu` | Maximum transmission unit, in bytes. |
| `speed` | Reported interface link speed (from ifSpeed). |
| `in_octets` | Total received octets, converted to decimal megabytes. |
| `in_discards` | Count of inbound packets discarded without errors. |
| `in_errors` | Count of inbound packets containing errors. |
| `out_octets` | Total transmitted octets, converted to decimal megabytes. |
| `out_discards` | Count of outbound packets discarded without errors. |
| `out_errors` | Count of outbound packets that could not be transmitted because of errors. |
| `admin_status` | Configured administrative status of the interface. |
| `oper_status` | Current operational status of the interface. |

The octet metrics are cumulative counters, not instantaneous traffic rates.

## Troubleshooting

If the monitor is unavailable, check reachability of the SNMP port from the collector, the SNMP version, access settings, and timeout. If system information is available but interface data is missing, check that the configured read access permits the switch's interface table.
