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

package org.apache.hertzbeat.collector.collect.prometheus;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.job.protocol.PrometheusProtocol;
import org.apache.http.Header;
import org.apache.http.client.methods.HttpUriRequest;
import org.junit.jupiter.api.Test;

/**
 * Test case for {@link PrometheusAutoCollectImpl}
 */
class PrometheusAutoCollectImplTest {

    @Test
    void customHeadersReplaceDefaultHeadersAndKeepSpaces() {
        PrometheusProtocol protocol = PrometheusProtocol.builder()
                .host("127.0.0.1")
                .port("9090")
                .path("/metrics")
                .headers(Map.of("user-agent", "Order Monitor/1.0", "Accept", "application/xml", "Authorization", "Bearer token"))
                .build();

        HttpUriRequest request = PrometheusAutoCollectImpl.getInstance().createHttpRequest(protocol);

        assertEquals(List.of("Order Monitor/1.0"), headerValues(request, "User-Agent"));
        assertEquals(List.of("application/xml"), headerValues(request, "Accept"));
        assertEquals(List.of("Bearer token"), headerValues(request, "Authorization"));
        assertEquals(List.of("Keep-Alive"), headerValues(request, "Connection"));
    }

    private static List<String> headerValues(HttpUriRequest request, String name) {
        return Arrays.stream(request.getHeaders(name)).map(Header::getValue).toList();
    }
}
