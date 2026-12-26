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

package org.apache.hertzbeat.collector.collect.s7;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.net.URI;
import java.util.List;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.S7Protocol;
import org.apache.plc4x.java.s7.readwrite.configuration.S7Configuration;
import org.apache.plc4x.java.spi.configuration.ConfigurationFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * Test case for {@link S7CollectImpl}
 */
class S7CollectImplTest {

    private final S7CollectImpl s7Collect = new S7CollectImpl();

    @ParameterizedTest
    @CsvSource({"0, 2", "1, 3"})
    void shouldPassTheConfiguredRackAndSlotToTheDriver(String rackId, String slotId) {
        S7Configuration configuration = driverConfiguration(rackId, slotId);

        assertEquals(Integer.parseInt(rackId), configuration.getRemoteRack());
        assertEquals(Integer.parseInt(slotId), configuration.getRemoteSlot());
        assertEquals("S7_300", configuration.getControllerType());
    }

    @Test
    void shouldUseRackZeroAndSlotZeroWhenTheyAreNotConfigured() {
        S7Configuration configuration = driverConfiguration(null, "");

        assertEquals(0, configuration.getRemoteRack());
        assertEquals(0, configuration.getRemoteSlot());
    }

    /**
     * Reads the connection string through the driver's own parser. The driver skips an option it does not
     * recognize without reporting it, so checking the text alone would not show that a setting takes effect.
     */
    private S7Configuration driverConfiguration(String rackId, String slotId) {
        Metrics metrics = Metrics.builder()
                .s7(S7Protocol.builder()
                        .host("127.0.0.1")
                        .port("102")
                        .driverName("s7")
                        .addressSyntax("holding-register")
                        .rackId(rackId)
                        .slotId(slotId)
                        .controllerType("S7_300")
                        .registerAddresses(List.of("%DB1.DBW0:INT"))
                        .build())
                .aliasFields(List.of("responseTime", "holding-register:0"))
                .build();
        s7Collect.preCheck(metrics);

        String options = URI.create(s7Collect.getConnectionString(metrics)).getQuery();
        return new ConfigurationFactory().createConfiguration(S7Configuration.class, "s7", "tcp", "", options);
    }
}
