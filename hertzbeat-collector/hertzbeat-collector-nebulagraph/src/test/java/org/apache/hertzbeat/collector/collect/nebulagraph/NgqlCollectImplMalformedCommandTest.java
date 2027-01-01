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

package org.apache.hertzbeat.collector.collect.nebulagraph;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.NgqlProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.Test;
import org.mockito.MockedConstruction;
import org.mockito.Mockito;

class NgqlCollectImplMalformedCommandTest {

    @Test
    void malformedFilterCountCommandFailsWithoutThrowing() {
        NgqlProtocol protocol = NgqlProtocol.builder()
                .host("127.0.0.1")
                .port("9669")
                .username("root")
                .password("123456")
                .timeout("60000")
                .parseType("filterCount")
                .commands(List.of("offline#SHOW HOSTS"))
                .build();
        Metrics metrics = new Metrics();
        metrics.setNgql(protocol);
        metrics.setAliasFields(List.of("offline"));
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();

        try (MockedConstruction<NebulaTemplate> mocked = Mockito.mockConstruction(NebulaTemplate.class,
                (template, context) -> {
                    Mockito.when(template.initSession(protocol)).thenReturn(true);
                    Mockito.when(template.executeCommand(Mockito.anyString())).thenReturn(List.of());
                    Mockito.doNothing().when(template).closeSessionAndPool();
                })) {
            NgqlCollectImpl ngqlCollect = new NgqlCollectImpl();
            ngqlCollect.preCheck(metrics);
            assertDoesNotThrow(() -> ngqlCollect.collect(builder, metrics));

            assertEquals(CollectRep.Code.FAIL, builder.getCode());
            assertEquals(1, builder.getValuesCount());
            assertEquals(CommonConstants.NULL_VALUE, builder.getValues(0).getColumns(0));
        }
    }
}
