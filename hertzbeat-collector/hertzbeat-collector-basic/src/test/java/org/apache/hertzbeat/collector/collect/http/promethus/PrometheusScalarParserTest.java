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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.protocol.HttpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

/**
 * Test case for {@link PrometheusScalarParser} and the PromQL parser chain
 */
class PrometheusScalarParserTest {

    private static final String SCALAR = """
            {"status":"success","data":{"resultType":"scalar","result":[1730000000,"42"]}}""";

    private final PrometheusScalarParser parser = new PrometheusScalarParser();

    private static CollectRep.MetricsData.Builder handle(String resp, List<String> aliasFields) {
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        PrometheusParseCreator.getPrometheusParse().handle(resp, aliasFields, new HttpProtocol(), builder);
        return builder;
    }

    @Test
    void testCheckType() {
        assertTrue(parser.checkType("scalar"));
        assertFalse(parser.checkType("vector"));
        assertFalse(parser.checkType("matrix"));
        assertFalse(parser.checkType(null));
    }

    @Test
    void testReadResultType() {
        assertEquals("scalar", AbstractPrometheusParse.readResultType(SCALAR));
        assertEquals("vector", AbstractPrometheusParse.readResultType("""
                {"status":"success","data":{"resultType":"vector","result":[
                  {"metric":{"kind":"scalar"},"value":[1730000000,"1"]}]}}"""));
        assertNull(AbstractPrometheusParse.readResultType("[\"scalar\"]"));
        assertNull(AbstractPrometheusParse.readResultType("not json"));
        assertNull(AbstractPrometheusParse.readResultType(""));
        assertNull(AbstractPrometheusParse.readResultType(null));
    }

    /**
     * Run the chain and collect the ERROR logs it writes on the test thread
     */
    private static CollectRep.MetricsData.Builder handleCapturingErrors(String resp, List<String> aliasFields,
                                                                         List<ILoggingEvent> errors) {
        Logger root = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        Thread testThread = Thread.currentThread();
        ListAppender<ILoggingEvent> appender = new ListAppender<>() {
            @Override
            protected void append(ILoggingEvent event) {
                if (Thread.currentThread() == testThread && event.getLevel().isGreaterOrEqual(Level.ERROR)) {
                    super.append(event);
                }
            }
        };
        appender.start();
        root.addAppender(appender);
        try {
            return handle(resp, aliasFields);
        } finally {
            root.detachAppender(appender);
            appender.stop();
            errors.addAll(appender.list);
        }
    }

    @Test
    void testScalarThroughChainWithoutErrorLog() {
        List<ILoggingEvent> errors = new ArrayList<>();
        CollectRep.MetricsData.Builder builder = handleCapturingErrors(SCALAR, List.of("timestamp", "value"), errors);
        assertEquals(1, builder.getValuesCount());
        assertEquals(List.of("1730000000000", "42"), builder.getValues(0).getColumnsList());
        assertTrue(errors.isEmpty(), () -> "unexpected error logs: " + errors);
    }

    @Test
    void testEscapedScalarResultType() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"result":[1730000000,"42"],"resultType":"sc\\u0061lar"}}""",
                List.of("timestamp", "value"));
        assertEquals(1, builder.getValuesCount());
        assertEquals(List.of("1730000000000", "42"), builder.getValues(0).getColumnsList());
    }

    @Test
    void testReadResultTypeStopsBeforeTruncatedResult() {
        assertEquals("scalar", AbstractPrometheusParse.readResultType("""
                {"status":"success","data":{"resultType":"scalar","result":[1730000000,"""));
        assertEquals("vector", AbstractPrometheusParse.readResultType("""
                {"status":"success","data":{"resultType":"vector","result":[{"metric":"""));
        assertEquals("matrix", AbstractPrometheusParse.readResultType("""
                {"status":"success","data":{"resultType":"matrix","result":[{"metric":"""));
    }

    @Test
    void testConflictingScalarResultTypeProducesNoRow() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"resultType":"scalar","resultType":"vector",
                  "result":[1730000000,"42"]}}""", List.of("timestamp", "value"));
        assertEquals(0, builder.getValuesCount());
    }

    @Test
    void testTruncatedScalarProducesNoRowWithoutErrorLog() {
        List<ILoggingEvent> errors = new ArrayList<>();
        CollectRep.MetricsData.Builder builder = handleCapturingErrors("""
                {"status":"success","data":{"resultType":"scalar","result":[1730000000,""",
                List.of("timestamp", "value"), errors);
        assertEquals(0, builder.getValuesCount());
        // the malformed body is reported once as a warn, not as an error
        assertTrue(errors.isEmpty(), () -> "unexpected error logs: " + errors);
    }

    @Test
    void testVectorWithScalarLabelValue() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"resultType":"vector","result":[
                  {"metric":{"kind":"scalar"},"value":[1730000000.5,"7"]}]}}""",
                List.of("kind", "value"));
        assertEquals(1, builder.getValuesCount());
        assertEquals(List.of("scalar", "7"), builder.getValues(0).getColumnsList());
    }

    @Test
    void testUnknownResultTypeFallsThrough() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"resultType":"string","result":[1730000000,"x"]}}""",
                List.of("value"));
        assertEquals(0, builder.getValuesCount());
    }

    @Test
    void testFractionalTimestamp() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"resultType":"scalar","result":[1730000000.123,"1"]}}""",
                List.of("timestamp", "value"));
        assertEquals("1730000000123", builder.getValues(0).getColumns(0));
    }

    @Test
    void testMetricValueAliasAndUnknownField() {
        CollectRep.MetricsData.Builder builder = handle(SCALAR, List.of("instance", "metric_value"));
        assertEquals(List.of(CommonConstants.NULL_VALUE, "42"), builder.getValues(0).getColumnsList());
    }

    @Test
    void testSpecialValues() {
        for (String special : List.of("NaN", "+Inf", "-Inf")) {
            CollectRep.MetricsData.Builder builder = handle(
                    "{\"status\":\"success\",\"data\":{\"resultType\":\"scalar\",\"result\":[1730000000,\"" + special + "\"]}}",
                    List.of("value"));
            assertEquals(special, builder.getValues(0).getColumns(0));
        }
    }

    @Test
    void testMalformedResult() {
        for (String result : List.of("[]", "null", "{}", "[1730000000]",
                "[1730000000,true]", "[null,\"42\"]", "[\"1730000000\",\"42\"]", "[1730000000,42]",
                "[1730000000,null]")) {
            CollectRep.MetricsData.Builder builder = handle(
                    "{\"status\":\"success\",\"data\":{\"resultType\":\"scalar\",\"result\":" + result + "}}",
                    List.of("timestamp", "value"));
            assertEquals(0, builder.getValuesCount(), result);
        }
    }

    @Test
    void testVectorRegression() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"resultType":"vector","result":[
                  {"metric":{"instance":"a"},"value":[1730000000.5,"7"]}]}}""",
                List.of("instance", "value"));
        assertEquals(1, builder.getValuesCount());
        assertEquals(List.of("a", "7"), builder.getValues(0).getColumnsList());
    }

    @Test
    void testMatrixRegression() {
        CollectRep.MetricsData.Builder builder = handle("""
                {"status":"success","data":{"resultType":"matrix","result":[
                  {"metric":{"instance":"a"},"values":[[1730000000.5,"7"],[1730000015.5,"8"]]}]}}""",
                List.of("instance", "value"));
        assertEquals(2, builder.getValuesCount());
        assertEquals(List.of("a", "7"), builder.getValues(0).getColumnsList());
        assertEquals(List.of("a", "8"), builder.getValues(1).getColumnsList());
    }
}
