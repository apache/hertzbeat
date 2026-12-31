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

package org.apache.hertzbeat.ai.gateway.logs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.json.JsonMapper;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class LogAskTest {
    private static final JsonMapper JSON = new JsonMapper();
    private static final String QUESTION = "Show me errors from the payment service";
    private static final String CHOICE = "{\"service\":\"payment\",\"status\":\"ERROR\"}";
    private final LogAskModel model = mock(LogAskModel.class);
    private final LogQueryService logs = mock(LogQueryService.class);
    private final ObservabilityQueryAdmissionService admission = new ObservabilityQueryAdmissionService(1, 1, 1, 1, 0, Duration.ZERO);

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void checksEveryClauseAndPreservesLiteralSpelling() {
        assertEquals("service:\"payment\" AND status:ERROR", LogAskModel.validatedExpression(QUESTION, CHOICE));
        assertEquals("status:WARN AND message:\"rare* event\"", LogAskModel.validatedExpression(
                "Find warnings containing \"rare* event\"", "{\"status\":\"WARN\",\"contains\":\"rare* event\"}"));
        assertEquals("service:\"a*b\"", LogAskModel.validatedExpression("Show logs for service \"a*b\"", "{\"service\":\"a*b\"}"));
        assertNull(LogAskModel.validatedExpression("Show error logs", "{\"service\":\"error\"}"));
        assertNull(LogAskModel.validatedExpression("Show errors from yesterday", "{\"status\":\"ERROR\",\"service\":\"yesterday\"}"));
        assertEquals(List.of("status"), LogAskSelection.promptFields("Find warnings"));
        assertEquals(List.of("service", "contains"), LogAskSelection.promptFields("Find logs from stock containing \"errors\""));
        for (String question : List.of(QUESTION + " yesterday", QUESTION + " except timeouts", "Count errors from the payment service",
                "Errors from payment or orders", "Errors from service Payment", "Show warnings from the payment service")) {
            assertNull(LogAskModel.validatedExpression(question, CHOICE), question);
        }
    }

    @Test
    void refusesIncompleteMalformedAndUnrequestedOutput() {
        for (String answer : List.of("{}", "{\"status\":\"ERROR\"}", "{\"service\":\"payment\"}", "{\"service\":4}",
                CHOICE + "{}", "{\"service\":\"payment\",\"status\":\"WARN\",\"status\":\"ERROR\"}", CHOICE.replace("}", ",\"limit\":10}"))) {
            assertNull(LogAskModel.validatedExpression(QUESTION, answer), answer);
        }
    }

    @Test
    void admissionUsesTheWholeDraftAndTrustedWorkspace() {
        bind("mine");
        when(model.translate(QUESTION)).thenReturn("service:\"payment\" AND status:ERROR");
        when(logs.facetValues(any(), any(), eq(1))).thenAnswer(call -> {
            LogQueryService.FacetQuery query = call.getArgument(0);
            assertEquals("mine", query.workspaceId());
            assertEquals("(message:a OR message:b) AND service:\"payment\" AND status:ERROR", query.search());
            assertEquals("prod", query.environment());
            assertEquals("key=\"v\"", query.attributeFilter());
            assertEquals(10, query.start());
            var window = new LogFacets.Window(10, 100);
            return new LogFacets.Values("ready", window, call.getArgument(1), new LogFacets.FullCoverage("full_window"), 4L, 0L, List.of(), true);
        });
        var api = new LogAskController(model, logs, admission, true);
        var input = request(Map.of("start", "10", "end", "100", "environment", "prod", "attributeFilter", "key=\"v\"",
                "search", "message:a OR message:b", "searchSyntax", "structured-v1"));
        var result = api.propose("external", input).getBody().getData();
        assertEquals("ready", result.state());
        assertEquals(4, result.matchedCount());
    }

    @Test
    void refusesUntrustedScopeAndProtectsExistingLiteral() {
        var api = new LogAskController(model, logs, admission, true);
        var input = request(Map.of("start", "10", "end", "100"));
        assertEquals(403, api.propose("external", input).getStatusCode().value());
        bind("mine");
        AuthTokenRequestContext.bindWorkspaceId("foreign");
        assertEquals(403, api.propose("external", input).getStatusCode().value());
        bind("mine");
        assertEquals("disabled", new LogAskController(model, logs, admission, false).propose("external", input).getBody().getData().state());
        assertEquals("unsupported", api.propose("self", input).getBody().getData().state());
        assertEquals(400, api.propose("external", request(Map.of("start", "10", "end", "100", "workspaceId", "foreign"))).getStatusCode().value());
        assertEquals(400, api.propose("external", request(Map.of("start", 10, "end", "100"))).getStatusCode().value());
        assertEquals("literal", api.propose("external", request(Map.of("start", "10", "end", "100", "search", "status:error"))).getBody().getData().state());
        verifyNoInteractions(model, logs);
    }

    @Test
    void previewsPaymentErrorsWithinTheRequestedQuarterHour() {
        bind("mine");
        when(model.translate(QUESTION)).thenReturn("service:\"payment\" AND status:ERROR");
        when(logs.facetValues(any(), any(), eq(1))).thenAnswer(call -> {
            LogQueryService.FacetQuery q = call.getArgument(0);
            assertEquals(1_100_000L, q.start());
            assertEquals(2_000_000L, q.end());
            var window = new LogFacets.Window(q.start(), q.end());
            return new LogFacets.Values("ready", window, call.getArgument(1), new LogFacets.FullCoverage("full_window"), 2L, 0L, List.of(), true);
        });
        var input = JSON.valueToTree(Map.of("question", QUESTION + " in the last 15 minutes", "scope",
                Map.of("start", "200000", "end", "2000000", "search", "message:rejected", "searchSyntax", "structured-v1")));
        var api = new LogAskController(model, logs, admission, true);
        var response = JSON.valueToTree(api.propose("external", input.toString()).getBody().getData());
        assertEquals("ready_with_time", response.path("state").asText());
        assertEquals("last-15m", response.path("window").path("preset").asText());
        assertEquals(1_100_000L, response.path("window").path("start").asLong());
        assertEquals(2_000_000L, response.path("window").path("end").asLong());
        assertEquals(2, response.path("matchedCount").asInt());
    }

    @Test
    void bindsOnlyCompletePresetSuffixesOutsideQuotedText() {
        for (var entry : Map.of("last 15 minutes", "last-15m", "in the past thirty minutes", "last-30m",
                "over the last hour", "last-1h", "past one hour", "last-1h", "during the past 6 hours", "last-6h",
                "for the last 24 hours?", "last-24h").entrySet()) {
            var parsed = LogAskPeriod.parse(QUESTION + " " + entry.getKey());
            assertEquals(QUESTION, parsed.subject());
            assertEquals(entry.getValue(), parsed.preset());
        }
        String literal = "Show errors containing \"in the last 15 minutes\"";
        assertEquals(literal, LogAskPeriod.parse(literal).subject());
        assertNull(LogAskPeriod.parse(literal).preset());
        for (String suffix : List.of("in the last 17 minutes", "in the last 2 days", "in the last 15 minutes except weekends",
                "in the last 30 minutes and in the last 15 minutes")) {
            var period = LogAskPeriod.parse(QUESTION + " " + suffix);
            assertNull(LogAskModel.validatedExpression(period.subject(), CHOICE), suffix);
        }
    }

    @Test
    void refusesPresetWiderThanTheOriginalWindow() {
        bind("mine");
        when(model.translate(QUESTION)).thenReturn("service:\"payment\" AND status:ERROR");
        var input = JSON.valueToTree(Map.of("question", QUESTION + " in the past 24 hours", "scope",
                Map.of("start", "200000", "end", "2000000")));
        var result = new LogAskController(model, logs, admission, true).propose("external", input.toString()).getBody().getData();
        assertEquals("wider_window", result.state());
        assertNull(result.search());
        assertNull(result.window());
        verifyNoInteractions(logs);
    }

    private static void bind(String workspace) {
        AuthTokenRequestContext.bindWorkspaceId(workspace);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(workspace);
    }

    private static String request(Map<String, ?> scope) {
        return JSON.valueToTree(Map.of("question", QUESTION, "scope", scope)).toString();
    }
}
