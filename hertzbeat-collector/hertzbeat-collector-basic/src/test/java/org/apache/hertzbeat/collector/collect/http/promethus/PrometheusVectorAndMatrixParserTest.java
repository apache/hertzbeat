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

package org.apache.hertzbeat.collector.collect.http.promethus;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.protocol.HttpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.Test;

/**
 * Unit tests for {@link PrometheusVectorParser} and {@link PrometheusMatrixParser}.
 */
class PrometheusVectorAndMatrixParserTest {

    @Test
    void vectorParserShouldParseIntegerAndDecimalTimestamps() {
        String resp = """
                {
                  "status": "success",
                  "data": {
                    "resultType": "vector",
                    "result": [
                      {
                        "metric": {"instance": "node-1"},
                        "value": [1700000000, "42"]
                      },
                      {
                        "metric": {"instance": "node-2"},
                        "value": [1700000000.5, "43"]
                      }
                    ]
                  }
                }
                """;
        PrometheusVectorParser parser = new PrometheusVectorParser();
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        List<String> aliasFields = List.of("instance", CommonConstants.PROM_TIME, CommonConstants.PROM_VALUE);

        parser.parse(resp, aliasFields, new HttpProtocol(), builder);

        assertEquals(2, builder.getValuesCount());
        CollectRep.ValueRow row0 = builder.getValues(0);
        assertEquals(List.of("node-1", "1700000000000", "42"), row0.getColumnsList());
        CollectRep.ValueRow row1 = builder.getValues(1);
        assertEquals(List.of("node-2", "1700000000500", "43"), row1.getColumnsList());
    }

    @Test
    void vectorParserShouldResetTimeAndValueFlagsPerRow() {
        String resp = """
                {
                  "status": "success",
                  "data": {
                    "resultType": "vector",
                    "result": [
                      {
                        "metric": {"instance": "node-1"},
                        "value": [1700000000.5, "1"]
                      },
                      {
                        "metric": {"instance": "node-2"},
                        "value": ["2"]
                      },
                      {
                        "metric": {"instance": "node-3"},
                        "value": [1700000001]
                      }
                    ]
                  }
                }
                """;
        PrometheusVectorParser parser = new PrometheusVectorParser();
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        List<String> aliasFields = List.of("instance", CommonConstants.PROM_TIME, CommonConstants.PROM_VALUE);

        parser.parse(resp, aliasFields, new HttpProtocol(), builder);

        assertEquals(3, builder.getValuesCount());
        assertEquals(List.of("node-1", "1700000000500", "1"), builder.getValues(0).getColumnsList());
        assertEquals(List.of("node-2", CommonConstants.NULL_VALUE, "2"), builder.getValues(1).getColumnsList());
        assertEquals(List.of("node-3", "1700000001000", CommonConstants.NULL_VALUE), builder.getValues(2).getColumnsList());
    }

    @Test
    void matrixParserShouldParseIntegerAndDecimalTimestamps() {
        String resp = """
                {
                  "status": "success",
                  "data": {
                    "resultType": "matrix",
                    "result": [
                      {
                        "metric": {"instance": "node-1"},
                        "values": [
                          [1700000000, "10"],
                          [1700000060.25, "20"]
                        ]
                      }
                    ]
                  }
                }
                """;
        PrometheusMatrixParser parser = new PrometheusMatrixParser();
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        List<String> aliasFields = List.of("instance", CommonConstants.PROM_TIME, CommonConstants.PROM_VALUE);

        parser.parse(resp, aliasFields, new HttpProtocol(), builder);

        assertEquals(2, builder.getValuesCount());
        assertEquals(List.of("node-1", "1700000000000", "10"), builder.getValues(0).getColumnsList());
        assertEquals(List.of("node-1", "1700000060250", "20"), builder.getValues(1).getColumnsList());
    }
}
