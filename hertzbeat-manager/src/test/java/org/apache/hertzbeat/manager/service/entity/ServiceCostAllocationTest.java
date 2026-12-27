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

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.math.BigDecimal;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ServiceCostAllocationTest {
    private static final Scope SCOPE = new Scope("default", 1_000, 3_000, null, "prod", "checkout", "shop");
    private static final String ALLOCATION = """
            {"code":200,"data":[{"checkout/worker":{
              "properties":{"cluster":"local","namespace":"shop","container":"worker",
                            "labels":{"app_kubernetes_io_name":"checkout","deployment_environment_name":"prod"}},
              "window":{"start":"1970-01-01T00:00:01Z","end":"1970-01-01T00:00:03Z"},
              "totalCost":0.0012,"cpuCost":0.001,"cpuCostAdjustment":-0.0001,"ramCost":0.0003
            }}]}
            """;
    private final JsonMapper json = new JsonMapper();

    @Test
    void preservesTheSourceTotalAndSignedComponents() {
        var allocation = read(ALLOCATION);
        assertEquals(1, allocation.containerCount());
        assertEquals("USD", allocation.currency());
        assertEquals(0, allocation.total().compareTo(new BigDecimal("0.0012")));
        assertEquals(0, allocation.breakdown().get("cpu").compareTo(new BigDecimal("0.0009")));
        assertEquals(0, allocation.breakdown().get("memory").compareTo(new BigDecimal("0.0003")));
    }

    @Test
    void distinguishesMeasuredZeroFromMissingAllocations() {
        assertNull(read("{\"code\":200,\"data\":[]}").total());
        var free = read(ALLOCATION.replace("0.0012", "0").replace("0.001,", "0,")
                .replace("-0.0001", "0").replace("0.0003", "0"));
        assertEquals(0, free.total().signum());
        assertEquals(1, free.containerCount());
    }

    @Test
    void rejectsForeignAllocationAndUnexpectedRange() {
        assertThrows(IllegalArgumentException.class, () -> read(ALLOCATION.replace("prod", "stage")));
        assertThrows(IllegalArgumentException.class, () -> read(ALLOCATION.replace("00:00:03Z", "00:00:03.100Z")));
        assertThrows(IllegalArgumentException.class, () -> read(ALLOCATION.replace("0.0012", "null")));
    }

    private ServiceCostAllocation read(String response) {
        return ServiceCostAllocation.read(json.readTree(response), SCOPE, "local", "USD", 1, 3);
    }
}
