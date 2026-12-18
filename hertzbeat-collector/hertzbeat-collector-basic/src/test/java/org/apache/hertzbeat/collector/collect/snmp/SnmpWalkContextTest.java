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

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Objects;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.snmp4j.PDU;
import org.snmp4j.ScopedPDU;
import org.snmp4j.smi.Null;
import org.snmp4j.smi.OID;
import org.snmp4j.smi.OctetString;

class SnmpWalkContextTest {

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = "switch-blue")
    void usesConfiguredContextForEveryTableRequest(String context) throws Exception {
        OID column = new OID("1.3.6.1.2.1.2.2.1.2");
        OID row = new OID(column).append(1);
        var executor = Executors.newSingleThreadExecutor();
        try (var agent = new SnmpV3TestAgent()) {
            var result = executor.submit(() -> agent.collect(new SnmpCollectImpl(), "walk", context, column));
            var first = agent.nextRequest();
            ScopedPDU firstPdu = (ScopedPDU) first.getPDU();
            SnmpV3TestAgent.reply(first, row, new OctetString("port-1"));

            var next = agent.nextRequest();
            ScopedPDU nextPdu = (ScopedPDU) next.getPDU();
            SnmpV3TestAgent.reply(next, row, Null.endOfMibView);

            var data = result.get(5, TimeUnit.SECONDS);
            assertEquals(1, data.getValuesCount());
            assertEquals("port-1", data.getValues(0).getColumns(0));
            String expected = Objects.toString(context, "");
            assertEquals(PDU.GETBULK, firstPdu.getType());
            assertEquals(expected, firstPdu.getContextName().toString());
            assertEquals(expected, nextPdu.getContextName().toString());
        } finally {
            executor.shutdownNow();
        }
    }
}
