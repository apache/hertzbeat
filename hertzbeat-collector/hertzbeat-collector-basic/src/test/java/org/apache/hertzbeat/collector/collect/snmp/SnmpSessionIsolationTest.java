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

import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.snmp4j.smi.OID;
import org.snmp4j.smi.OctetString;

class SnmpSessionIsolationTest {

    @Test
    void finishingOneCollectionDoesNotCloseAnotherPendingRequest() throws Exception {
        SnmpCollectImpl collector = new SnmpCollectImpl();
        OID oid = new OID("1.3.6.1.2.1.1.5.0");
        var executor = Executors.newFixedThreadPool(2);
        try (var firstAgent = new SnmpV3TestAgent(); var secondAgent = new SnmpV3TestAgent()) {
            var first = executor.submit(() -> firstAgent.collect(collector, "get", "", oid));
            var heldRequest = firstAgent.nextRequest();

            // Finish the second collection while the first still needs its transport.
            var second = executor.submit(() -> secondAgent.collect(collector, "get", "", oid));
            try {
                SnmpV3TestAgent.reply(secondAgent.nextRequest(), oid, new OctetString("second"));
                var secondData = second.get(5, TimeUnit.SECONDS);
                assertEquals(1, secondData.getValuesCount());
                assertEquals("second", secondData.getValues(0).getColumns(0));
            } finally {
                SnmpV3TestAgent.reply(heldRequest, oid, new OctetString("first"));
            }
            var firstData = first.get(5, TimeUnit.SECONDS);
            assertEquals(1, firstData.getValuesCount());
            assertEquals("first", firstData.getValues(0).getColumns(0));
        } finally {
            executor.shutdownNow();
        }
    }
}
