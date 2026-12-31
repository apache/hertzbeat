/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.traces.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.observability.traces.dto.TraceOperationQueryDecoder;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeTraceQueryRepository;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeSqlQueryContent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;

import tools.jackson.databind.json.JsonMapper;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Production Greptime HTTP row projection and service; transport is synthetic, never a database
 * claim.
 */
class TraceOperationStorageProjectionTest {
    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    @Test
    @SuppressWarnings("unchecked")
    void realHttpRowReaderPreservesPhysicalNameBytesAndTypedNamesNeverEnterSql() {
        AuthTokenRequestContext.bindWorkspaceId("default");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("default");
        var provider = (ObjectProvider<GreptimeSqlQueryExecutor>) mock(ObjectProvider.class);
        var properties = mock(GreptimeProperties.class);
        when(properties.httpEndpoint()).thenReturn("http://synthetic.invalid");
        var transport = mock(RestTemplate.class);
        var sql = new ArrayList<String>();
        String[] physical = {
            " A ",
            "O'Reilly,\\path",
            "__hz_exists__",
            "\u00e9",
            "e\u0301",
            "\uD83D\uDE80",
            "\"quoted\""
        };
        when(transport.exchange(
                        anyString(),
                        eq(HttpMethod.POST),
                        any(HttpEntity.class),
                        eq(GreptimeSqlQueryContent.class)))
                .thenAnswer(
                        invocation -> {
                            String body =
                                    invocation
                                            .getArgument(2, HttpEntity.class)
                                            .getBody()
                                            .toString();
                            String decoded =
                                    URLDecoder.decode(body.substring(4), StandardCharsets.UTF_8);
                            sql.add(decoded);
                            var response = new GreptimeSqlQueryContent();
                            var output = new GreptimeSqlQueryContent.Output();
                            var records = new GreptimeSqlQueryContent.Output.Records();
                            var schema = new GreptimeSqlQueryContent.Output.Records.Schema();
                            List<String> columns =
                                    decoded.startsWith("DESC")
                                            ? List.of("column_name")
                                            : List.of(
                                                    "trace_id",
                                                    "span_id",
                                                    "span_name",
                                                    "service_name",
                                                    "timestamp",
                                                    "duration_nano",
                                                    "span_status_code",
                                                    "span_attributes.span.name");
                            schema.setColumnSchemas(
                                    columns.stream()
                                            .map(
                                                    name ->
                                                            new GreptimeSqlQueryContent.Output
                                                                    .Records.Schema.ColumnSchema(
                                                                    name, "String"))
                                            .toList());
                            records.setSchema(schema);
                            records.setRows(
                                    decoded.startsWith("DESC")
                                            ? List.of(List.of("span_name"))
                                            : List.of(
                                                    List.of(
                                                            "trace-a",
                                                            "span-a",
                                                            physical[0],
                                                            "checkout",
                                                            "1970-01-01T00:00:01.500Z",
                                                            100L,
                                                            "OK",
                                                            "raw-B")));
                            output.setRecords(records);
                            response.setOutput(List.of(output));
                            return ResponseEntity.ok(response);
                        });
        var repository = new GreptimeTraceQueryRepository(provider, properties, transport);
        var service =
                new EntityTraceQueryServiceImpl(
                        repository, mock(ObservabilityWorkspaceQueryGateway.class));
        for (String literal : physical.clone()) {
            physical[0] = literal;
            var wire =
                    Map.of(
                            "contract",
                            "trace-operation-set/v1",
                            "requestId",
                            "storage-1",
                            "shape",
                            "spans",
                            "population",
                            "matched_spans",
                            "window",
                            Map.of("start", 1000, "end", 2000, "endExclusive", true),
                            "scope",
                            Map.of(),
                            "options",
                            Map.of(),
                            "operationSet",
                            Map.of("match", "include", "values", List.of(literal)));
            var result =
                    service.queryOperationSet(
                            TraceOperationQueryDecoder.decode(
                                    JsonMapper.builder().build().writeValueAsBytes(wire)));
            assertEquals("ready", result.evidence().state());
            var data = (TraceAnalytics.SpanPage) result.evidence().data();
            assertEquals(1, data.totalElements());
            assertEquals(literal, data.content().getFirst().operationName());
        }
        assertTrue(sql.stream().anyMatch(value -> value.contains("LIMIT 1501")));
        assertFalse(
                sql.stream()
                        .anyMatch(
                                value ->
                                        value.contains("span_name =")
                                                || value.contains("O'Reilly")
                                                || value.contains("__hz_exists__")));
    }
}
