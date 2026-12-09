/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.collector.collect.snmp;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.SnmpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.snmp4j.CommandResponder;
import org.snmp4j.CommandResponderEvent;
import org.snmp4j.PDU;
import org.snmp4j.ScopedPDU;
import org.snmp4j.Snmp;
import org.snmp4j.fluent.SnmpBuilder;
import org.snmp4j.mp.MPv3;
import org.snmp4j.mp.StatusInformation;
import org.snmp4j.security.AuthMD5;
import org.snmp4j.security.PrivDES;
import org.snmp4j.security.SecurityProtocols;
import org.snmp4j.security.UsmUser;
import org.snmp4j.smi.Address;
import org.snmp4j.smi.OID;
import org.snmp4j.smi.OctetString;
import org.snmp4j.smi.UdpAddress;
import org.snmp4j.smi.Variable;
import org.snmp4j.smi.VariableBinding;

/** Loopback SNMPv3 agent that lets a test inspect requests and decide when to answer. */
final class SnmpV3TestAgent implements CommandResponder, AutoCloseable {

    private static final String USER = "test-user";
    private static final String PASSPHRASE = "loopback-test-only";
    private final BlockingQueue<CommandResponderEvent<?>> requests = new LinkedBlockingQueue<>();
    private final Snmp agent;

    SnmpV3TestAgent() throws IOException {
        OctetString engineId = new OctetString(MPv3.createLocalEngineID());
        agent = new SnmpBuilder().udp(new UdpAddress("127.0.0.1/0")).v3(engineId)
                .securityProtocols(SecurityProtocols.SecurityProtocolSet.maxCompatibility).usm(engineId, 1).build();
        OctetString user = new OctetString(USER);
        OctetString key = new OctetString(PASSPHRASE);
        agent.getUSM().addUser(user, new UsmUser(user, AuthMD5.ID, key, PrivDES.ID, key));
        agent.addCommandResponder(this);
        agent.listen();
    }

    @Override
    public <A extends Address> void processPdu(CommandResponderEvent<A> event) {
        if (event.getPDU() instanceof ScopedPDU request && (request.getType() == PDU.GET || request.getType() == PDU.GETBULK)) {
            event.setProcessed(true);
            requests.add(event);
        }
    }

    CommandResponderEvent<?> nextRequest() throws InterruptedException {
        CommandResponderEvent<?> event = requests.poll(5, TimeUnit.SECONDS);
        if (event == null) {
            throw new AssertionError("No request received by the loopback SNMPv3 agent");
        }
        return event;
    }

    static void reply(CommandResponderEvent<?> event, OID oid, Variable value) throws IOException {
        ScopedPDU response = new ScopedPDU((ScopedPDU) event.getPDU());
        response.setType(PDU.RESPONSE);
        response.setErrorStatus(PDU.noError);
        response.setErrorIndex(0);
        response.set(0, new VariableBinding(oid, value));
        event.getMessageDispatcher().returnResponsePdu(event.getMessageProcessingModel(), event.getSecurityModel(),
                event.getSecurityName(), event.getSecurityLevel(), response, event.getMaxSizeResponsePDU(),
                event.getStateReference(), new StatusInformation());
    }

    CollectRep.MetricsData.Builder collect(SnmpCollectImpl collector, String operation, String context, OID oid) {
        UdpAddress listener = (UdpAddress) agent.getMessageDispatcher().getTransportMappings().iterator().next().getListenAddress();
        SnmpProtocol protocol = new SnmpProtocol();
        protocol.setHost("127.0.0.1");
        protocol.setPort(Integer.toString(listener.getPort()));
        protocol.setVersion("3");
        protocol.setUsername(USER);
        protocol.setAuthPassphrase(PASSPHRASE);
        protocol.setPrivPassphrase(PASSPHRASE);
        protocol.setTimeout("10000");
        protocol.setOperation(operation);
        protocol.setContextName(context);
        protocol.setOids(Map.of("value", oid.toDottedString()));
        Metrics metrics = new Metrics();
        metrics.setSnmp(protocol);
        metrics.setAliasFields(List.of("value"));
        CollectRep.MetricsData.Builder result = CollectRep.MetricsData.newBuilder();
        collector.collect(result, metrics);
        return result;
    }

    @Override
    public void close() throws IOException {
        agent.close();
    }
}
