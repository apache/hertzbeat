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
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.times;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.List;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.dto.PromVectorOrMatrix;
import org.apache.hertzbeat.common.entity.job.protocol.HttpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.slf4j.LoggerFactory;

/**
 * Unit tests for {@link PrometheusVectorParser} and {@link PrometheusMatrixParser}.
 */
class PrometheusVectorAndMatrixParserTest {

    private static final String VECTOR = """
            {"status":"success","data":{"resultType":"vector","result":[
              {"metric":{"instance":"a"},"value":[1730000000,"7"]}]}}""";
    private static final String MATRIX = """
            {"status":"success","data":{"resultType":"matrix","result":[
              {"metric":{"instance":"a"},"values":[[1730000000,"7"],[1730000015,"8"]]}]}}""";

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

    /**
     * Run the parser chain and check how many times the full response is deserialized
     */
    private static List<List<String>> handle(String resp, int expectedDeserializations) {
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        try (MockedStatic<JsonUtil> jsonUtil = mockStatic(JsonUtil.class, CALLS_REAL_METHODS)) {
            PrometheusParseCreator.getPrometheusParse()
                    .handle(resp, List.of("instance", CommonConstants.PROM_VALUE), new HttpProtocol(), builder);
            jsonUtil.verify(() -> JsonUtil.fromJson(anyString(), eq(PromVectorOrMatrix.class)),
                    times(expectedDeserializations));
        }
        return builder.getValuesList().stream().map(row -> List.copyOf(row.getColumnsList())).toList();
    }

    @Test
    void chainShouldDeserializeResponseOnce() {
        assertEquals(List.of(List.of("a", "7")), handle(VECTOR, 1));
        assertEquals(List.of(List.of("a", "7"), List.of("a", "8")), handle(MATRIX, 1));
    }

    @Test
    void chainShouldRejectTrailingContentAfterValidSamples() {
        assertEquals(List.of(), handle(VECTOR + " trailing", 1));
        assertEquals(List.of(), handle(MATRIX + " trailing", 1));
    }

    @Test
    void chainShouldRejectConflictingResultTypes() {
        assertEquals(List.of(), handle("""
                {"status":"success","data":{"resultType":"vector","resultType":"matrix","result":[
                  {"metric":{"instance":"a"},"values":[[1730000000,"7"]]}]}}""", 1));
        assertEquals(List.of(), handle("""
                {"status":"success","data":{"resultType":"matrix","resultType":"vector","result":[
                  {"metric":{"instance":"a"},"values":[[1730000000,"7"]]}]}}""", 1));
    }

    @Test
    void chainShouldWarnOnlyForConflictingResultTypes() {
        Logger logger = (Logger) LoggerFactory.getLogger(AbstractPrometheusParse.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            handle(VECTOR, 1);
            handle(MATRIX, 1);
            assertEquals(List.of(), appender.list);
            handle("""
                    {"status":"success","data":{"resultType":"vector","resultType":"matrix","result":[]}}""", 1);
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
        assertEquals(1, appender.list.size());
        assertEquals(Level.WARN, appender.list.get(0).getLevel());
        assertEquals("prometheus response has conflicting result types: vector and matrix, ignore its result",
                appender.list.get(0).getFormattedMessage());
    }

    @Test
    void chainShouldSupportResultTypeAfterResult() {
        assertEquals(List.of(List.of("a", "7")), handle("""
                {"data":{"result":[{"metric":{"instance":"a","resultType":"scalar"},"value":[1730000000,"7"]}],
                  "resultType":"vector"},"status":"success"}""", 1));
        assertEquals(List.of(List.of("a", "7")), handle("""
                {"data":{"result":[{"metric":{"instance":"a"},"values":[[1730000000,"7"]]}],
                  "resultType":"matrix"},"status":"success"}""", 1));
    }

    @Test
    void chainShouldProduceNoRowForBrokenResult() {
        for (String type : List.of("vector", "matrix")) {
            String head = "{\"status\":\"success\",\"data\":{\"resultType\":\"" + type + "\",\"result\":";
            assertEquals(List.of(), handle(head + "[{\"metric\":", 1));
            assertEquals(List.of(), handle(head + "\"x\"}}", 1));
            assertEquals(List.of(), handle(head + "null}}", 1));
        }
    }

    @Test
    void chainShouldProduceNoRowWithoutResultType() {
        for (String resp : List.of("", "not json", "[]", "null", "{}", "{\"data\":null}",
                "{\"status\":\"error\",\"errorType\":\"bad_data\",\"error\":\"parse error\"}",
                "{\"status\":\"success\",\"data\":{\"resultType\":null,\"result\":[]}}")) {
            assertEquals(List.of(), handle(resp, 0), resp);
        }
        assertEquals(List.of(), handle(null, 0));
    }
}
