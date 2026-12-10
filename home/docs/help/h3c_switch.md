---
id: h3c_switch
title: Monitoring：H3C Switch
sidebar_label: H3C Switch
keywords: [ open source monitoring tool, network monitoring, H3C switch ]
---

> Collect and monitor the general performance metrics (availability, system information, interface traffic, etc.) of H3C switches via SNMP.

**Protocol Use: SNMP**

## Pre-monitoring Operations

Make sure SNMP is enabled on the H3C switch and that the HertzBeat collector host can reach UDP port `161` (or your configured SNMP port) on the switch.

On H3C Comware switches, the SNMP agent is disabled by default and is enabled automatically by any `snmp-agent` command except `snmp-agent calculate-password`. Once the agent is enabled, only SNMPv3 is enabled by default, so enable SNMPv1 or SNMPv2c explicitly if you want to use a community string.
The following commands are based on the [H3C S5560X-EI SNMP configuration guide](https://www.h3c.com/en/Support/Resource_Center/EN/Switches/Catalog/S5560X/S5560X-EI/Technical_Documents/Configure___Deploy/Configuration_Guides/H3C_CG-19048/11/202405/2137932_294551_0.htm). Command options can differ between models and software versions, so check the configuration guide for your device.

- **SNMPv2c**: enable SNMPv2c and create a read-only community.

  ```text
  <H3C> system-view
  [H3C] snmp-agent sys-info version v2c
  [H3C] snmp-agent community read simple <your-community>
  ```

- **SNMPv3**: create an SNMPv3 group with authentication and privacy, then create a user in that group. The authentication algorithm (`md5`/`sha`) and privacy algorithm (`des56`/`aes128`) must match the `MD5`/`SHA1` and `DES`/`AES128` options selected in HertzBeat.

  ```text
  <H3C> system-view
  [H3C] snmp-agent group v3 <your-group> privacy
  [H3C] snmp-agent usm-user v3 <your-username> <your-group> simple authentication-mode sha <auth-password> privacy-mode aes128 <priv-password>
  ```

These examples use VACM mode. A community or group created without a MIB view can read the default view `ViewDefault`, which includes the `system` and `interfaces` objects used by this template. SNMPv1 and SNMPv2c are not supported in FIPS mode.

## Configuration Parameters

| Parameter Name          | Parameter Help Description |
| ----------------------- | -------------------------- |
| Target Host             | Monitored IPv4, IPv6, or domain name. Note: without protocol header (e.g., `https://`, `http://`). |
| Task Name               | Unique name identifying this monitoring task. |
| Port                    | SNMP port of the target switch. Default is `161`. |
| SNMP Version            | SNMP protocol version to use: `SNMPv1`, `SNMPv2c`, or `SNMPv3`. |
| SNMP Community          | Community string used for authentication in `SNMPv1` and `SNMPv2c` (a read-only community is sufficient for monitoring). |
| SNMP username           | Security username for `SNMPv3`. |
| SNMP contextName        | `SNMPv3` context name to query on the managed device. |
| SNMP authPassword       | Authentication passphrase for `SNMPv3`. |
| authPassword Encryption | Authentication algorithm for `SNMPv3`: `MD5` or `SHA1`. |
| SNMP privPassphrase     | Privacy (encryption) passphrase for `SNMPv3`. |
| privPassword Encryption | Privacy (encryption) algorithm for `SNMPv3`: `DES` or `AES128`. |
| Timeout(ms)             | Query timeout in milliseconds when the device does not respond. Default is `6000`. |
| Collection interval     | Interval for periodic metric collection in seconds. Minimum is `10` seconds. |
| Description             | Additional notes to identify and describe this monitoring task. |

## Collection Metrics

This document introduces the standard MIB-II metrics queried by the built-in `app-h3c_switch.yml` template.

### Metric Set: `system`

| Metric Name  | Metric Unit | Metric Help Description |
| ------------ | ----------- | ----------------------- |
| name         | none        | Administratively assigned host name of the switch (`sysName`, OID `1.3.6.1.2.1.1.5.0`). |
| descr        | none        | Textual description of the switch hardware, operating system, and software version (`sysDescr`, OID `1.3.6.1.2.1.1.1.0`). |
| uptime       | none        | Time since the network management portion of the switch was last re-initialized (`sysUpTime`, OID `1.3.6.1.2.1.1.3.0`). |
| location     | none        | Physical location of the switch (`sysLocation`, OID `1.3.6.1.2.1.1.6.0`). |
| contact      | none        | Contact person for the switch (`sysContact`, OID `1.3.6.1.2.1.1.4.0`). |
| responseTime | ms          | Response time of the SNMP query. |

### Metric Set: `interfaces`

| Metric Name  | Metric Unit | Metric Help Description |
| ------------ | ----------- | ----------------------- |
| index        | none        | Unique interface index (`ifIndex`, OID `1.3.6.1.2.1.2.2.1.1`). |
| descr        | none        | Textual description of the interface (`ifDescr`, OID `1.3.6.1.2.1.2.2.1.2`). |
| mtu          | byte        | Maximum Transmission Unit size that can be sent or received on the interface (`ifMtu`, OID `1.3.6.1.2.1.2.2.1.4`). |
| speed        | MB/s        | Estimated current bandwidth of the interface (`ifSpeed / 1000 / 1000`, OID `1.3.6.1.2.1.2.2.1.5`). `ifSpeed` is in bit/s, so the value is in Mbit/s although the template labels the unit as `MB/s`. |
| in_octets    | MByte       | Total inbound traffic received on the interface (`ifInOctets / 1000 / 1000`, OID `1.3.6.1.2.1.2.2.1.10`). |
| in_discards  | none        | Number of inbound packets discarded even though no errors were detected (`ifInDiscards`, OID `1.3.6.1.2.1.2.2.1.13`). |
| in_errors    | none        | Number of inbound packets containing errors preventing delivery to a higher-layer protocol (`ifInErrors`, OID `1.3.6.1.2.1.2.2.1.14`). |
| out_octets   | MByte       | Total outbound traffic transmitted out of the interface (`ifOutOctets / 1000 / 1000`, OID `1.3.6.1.2.1.2.2.1.16`). |
| out_discards | none        | Number of outbound packets discarded even though no errors were detected (`ifOutDiscards`, OID `1.3.6.1.2.1.2.2.1.19`). |
| out_errors   | none        | Number of outbound packets that could not be transmitted because of errors (`ifOutErrors`, OID `1.3.6.1.2.1.2.2.1.20`). |
| admin_status | none        | Desired administrative state of the interface: `up(1)`, `down(2)`, or `testing(3)` (`ifAdminStatus`, OID `1.3.6.1.2.1.2.2.1.7`). |
| oper_status  | none        | Current operational state of the interface: `up(1)`, `down(2)`, `testing(3)`, `unknown(4)`, `dormant(5)`, `notPresent(6)`, or `lowerLayerDown(7)` (`ifOperStatus`, OID `1.3.6.1.2.1.2.2.1.8`). |
