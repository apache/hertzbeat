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

package org.apache.hertzbeat.observability.logs.query;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;
import org.apache.hertzbeat.observability.logs.sse.LogSseFilterCriteria;
import org.junit.jupiter.api.Test;

class LogSearchNestedTest {
    private static final String SAME = "NESTED(@network.peers, @ip:\"192.0.2.4\" AND @role:\"origin\")";
    private static final String INDEPENDENT = "@network.peers[][\"ip\"][]:\"192.0.2.4\" AND @network.peers[][\"role\"][]:\"origin\"";

    @Test
    void requiresBothScalarChildrenOnOneImmediateObject() {
        var same = peers(List.of(Map.of("ip", "192.0.2.4", "role", "origin"), Map.of("ip", "198.51.100.3", "role", "relay")));
        var cross = peers(List.of(Map.of("ip", "192.0.2.4", "role", "relay"), Map.of("ip", "198.51.100.3", "role", "origin")));
        var independent = predicate(INDEPENDENT);
        assertTrue(independent.test(same));
        assertTrue(independent.test(cross));
        var nested = predicate(SAME);
        assertTrue(nested.test(same));
        assertFalse(nested.test(cross));
    }

    @Test
    void preservesParentDomainAndLiteralDottedKeys() {
        String query = "NESTED(resource.network.peers,@peer.role:\"a,b\" AND @port:[-2 TO 4])";
        var parsed = assertInstanceOf(LogSearchExpression.Nested.class, LogSearchParser.parse(query));
        assertEquals(new LogSearchExpression.Field(LogSearchExpression.Domain.RESOURCE, "network.peers"), parsed.field());
        assertEquals(List.of(new LogSearchExpression.NestedText("peer.role", "a,b"),
                new LogSearchExpression.NestedNumber("port", -2, 4)), parsed.children());
        var match = LogSearchEvaluator.compile(parsed);
        var good = List.of(Map.of("peer.role", "a,b", "port", 4));
        assertTrue(match.test(LogEntry.builder().resource(Map.of("network.peers", good)).build()));
        assertFalse(match.test(peers(good)));
        assertFalse(match.test(LogEntry.builder().resource(Map.of("network", Map.of("peers", good))).build()));
        assertFalse(match.test(LogEntry.builder().resource(Map.of("network.peers",
                List.of(Map.of("peer", Map.of("role", "a,b"), "port", 4)))).build()));
    }

    @Test
    void recognizesTheSeparatorOnlyInTheFunctionHeader() {
        var expected = new LogSearchExpression.Nested(new LogSearchExpression.Field(LogSearchExpression.Domain.ATTRIBUTE, "peer:list"),
                List.of(new LogSearchExpression.NestedText("peer:role", "one,two")));
        for (var separator : List.of(",", ", ", " ,", " , ")) {
            assertEquals(expected, LogSearchParser.parse("NESTED(@peer\\:list" + separator + "@peer\\:role:\"one,two\")"));
        }
        assertIssue("unexpected_token", "NESTED(@peers\\, @x:true)");
        var missing = assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse("NESTED(@peers @x:true)"));
        assertEquals(14, missing.detail().start());
        assertEquals(16, missing.detail().end());
    }

    @Test
    void skipsNonobjectsWithoutFlatteningParentOrChildContainers() {
        var match = predicate(SAME);
        var good = Map.of("ip", "192.0.2.4", "role", "origin");
        assertTrue(match.test(peers(new Object[]{null, List.of(good), "other", good})));
        assertFalse(match.test(peers(good)));
        assertFalse(match.test(peers(List.of(List.of(good), Map.of("sibling", good)))));
        assertFalse(match.test(peers(List.of(Map.of("ip", List.of("192.0.2.4"), "role", "origin")))));
        assertFalse(match.test(peers(List.of())));
        assertFalse(match.test(LogEntry.builder().attributes(Map.of("other", List.of(good))).build()));
    }

    @Test
    void distinguishesNumbersStringsBooleansAndPresentNull() {
        var number = predicate("NESTED(@network.peers,@n:[-2 TO 2])");
        for (var value : List.of(-2, -0.5, 2L)) {
            assertTrue(number.test(peers(List.of(Map.of("n", value)))));
        }
        for (var value : List.of("2", false, 3, List.of(2), Double.NaN, Double.POSITIVE_INFINITY)) {
            assertFalse(number.test(peers(List.of(Map.of("n", value)))));
        }
        var exact = predicate("NESTED(@network.peers,@n:9007199254740992)");
        assertTrue(exact.test(peers(List.of(Map.of("n", 9007199254740992L)))));
        assertFalse(exact.test(peers(List.of(Map.of("n", 9007199254740993L)))));
        var text = predicate("NESTED(@network.peers,@n:\"2\" AND @enabled:false)");
        assertTrue(text.test(peers(List.of(Map.of("n", "2", "enabled", false)))));
        assertFalse(text.test(peers(List.of(Map.of("n", 2, "enabled", false)))));
        assertFalse(text.test(peers(List.of(Map.of("n", "2", "enabled", "false")))));
        var explicitNull = predicate("NESTED(@network.peers,@value:null)");
        assertTrue(explicitNull.test(peers(List.of(Collections.singletonMap("value", null)))));
        for (var child : List.of(Map.of(), Map.of("value", ""), Map.of("value", "null"), Map.of("value", false))) {
            assertFalse(explicitNull.test(peers(List.of(child))));
        }
        assertTrue(predicate("NESTED(@network.peers,@value:\"\")").test(peers(List.of(Map.of("value", "")))));
    }

    @Test
    void composesWithOuterBooleanAndLiveWorkspaceScope() {
        var criteria = new LogSseFilterCriteria();
        criteria.setSearchSyntax(LogSearchParser.SYNTAX);
        criteria.setLogContent("(service:orders OR service:cart) AND NOT " + SAME);
        criteria.setWorkspaceId("blue");
        var match = criteria.snapshot().matcher();
        assertTrue(match.test(scoped("blue", "cart", List.of(Map.of("ip", "192.0.2.4"), Map.of("role", "origin")))));
        assertFalse(match.test(scoped("blue", "cart", List.of(Map.of("ip", "192.0.2.4", "role", "origin")))));
        assertTrue(match.test(scoped("blue", "orders", List.of())));
        assertFalse(match.test(scoped("green", "orders", List.of())));
        assertFalse(match.test(scoped("blue", "other", List.of())));
    }

    @Test
    void identifiesMalformedNestedArgumentsAtTheirOriginalUtf16Offsets() {
        String prefix = "\"\uD83D\uDE00\" AND NESTED(@network.peers, ";
        for (var invalid : List.of("resource.role", "#role", "@workspace.id")) {
            var error = assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(prefix + invalid + ":true)"));
            assertEquals("unexpected_token", error.detail().syntaxIssue());
            assertEquals(prefix.length(), error.detail().start());
            assertEquals(prefix.length() + invalid.length(), error.detail().end());
        }
        for (var literal : List.of("maybe", "01", "1e3", "1.5", "*", "9007199254740993", "\\true")) {
            String head = prefix + "@value:";
            var error = assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(head + literal + ")"));
            assertEquals(head.length(), error.detail().start());
            assertEquals(head.length() + literal.length(), error.detail().end());
        }
        assertIssue("missing_value", "NESTED(@peers,)");
        assertIssue("missing_value", "NESTED(@peers,@value:)");
        assertIssue("incomplete_range", "NESTED(@peers,@value:[2 TO 1])");
        assertIssue("unclosed_group", "NESTED(@peers,@value:true");
        assertIssue("unexpected_token", "NESTED(@peers,@x:true OR @y:false)");
        assertIssue("unexpected_token", "NESTED(@peers,@x:true @y:false)");
        assertIssue("unexpected_token", "NESTED(service,@x:true)");
        assertIssue("unexpected_token", "NESTED(@workspace.id,@x:true)");
        assertIssue("unexpected_token", "NESTED(@peers[] ,@x:true)");
        assertIssue("unexpected_token", "NESTED(@peers,@x:1 AND NESTED(@y,@z:2))");
    }

    @Test
    void observesGlobalBudgetsAndKeepsSavedOrdinaryValuesLiteral() {
        String full = "NESTED(@p," + String.join(" AND ", Collections.nCopies(100, "@x:true")) + ")";
        assertInstanceOf(LogSearchExpression.Nested.class, LogSearchParser.parse(full));
        assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(full + " AND @x:true"));
        assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse("(".repeat(15) + SAME + ")".repeat(15)));
        assertEquals("a,b", assertInstanceOf(LogSearchExpression.Term.class, LogSearchParser.parse("@old:a,b")).value());
        assertEquals(LogSearchParser.parse("@old:\"NESTED\" (one,two)"), LogSearchParser.parse("@old:NESTED (one,two)"));
        assertEquals(LogSearchParser.parse("@old:(\"NESTED\" (one,two))"), LogSearchParser.parse("@old:(NESTED (one,two))"));
        assertEquals("NESTED(@a,@b:1)", assertInstanceOf(LogSearchExpression.Term.class,
                LogSearchParser.parse("@old:\"NESTED(@a,@b:1)\"")).value());
        assertEquals(SAME, assertInstanceOf(LogSearchExpression.Term.class,
                LogSearchParser.parse("@old:\"" + SAME.replace("\"", "\\\"") + "\"")).value());
    }

    @Test
    void validatesTheTypedNodeAndMixedCalculatedSearch() {
        var field = new LogSearchExpression.Field(LogSearchExpression.Domain.ATTRIBUTE, "p");
        var children = new ArrayList<LogSearchExpression.NestedChild>();
        children.add(new LogSearchExpression.NestedBoolean("active", true));
        var node = new LogSearchExpression.Nested(field, children);
        children.clear();
        assertEquals(1, node.children().size());
        assertThrows(IllegalArgumentException.class, () -> new LogSearchExpression.Nested(field, List.of()));
        assertThrows(IllegalArgumentException.class, () -> new LogSearchExpression.Nested(field, List.of(new LogSearchExpression.NestedNull("workspace_id"))));
        assertThrows(IllegalArgumentException.class, () -> new LogSearchExpression.NestedNumber("n", 5, 4));
        String body = """
                {"version":2,"parameters":{"start":"1","end":"1000","searchSyntax":"structured-v2",
                "search":"NESTED(@network.peers,@active:true) AND #duration_seconds:>1"},
                "calculatedFields":{"version":2,"fields":[
                {"id":"c1","kind":"formula","name":"duration_seconds","expression":"@duration_ms / 1000"}]},
                "operation":{"kind":"page","pageIndex":0,"pageSize":10,"sort":{"field":"timestamp","direction":"desc"}}}
                """;
        var search = assertInstanceOf(LogSearchExpression.And.class, LogCalculatedParser.query(body).search());
        assertInstanceOf(LogSearchExpression.Nested.class, search.children().getFirst());
        assertThrows(LogFilterQueryException.class, () -> LogCalculatedParser.query(body.replace("@network.peers", "#duration_seconds")));
    }

    private static void assertIssue(String issue, String query) {
        var error = assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(query));
        assertEquals(issue, error.detail().syntaxIssue(), query);
    }

    private static LogEntry scoped(String workspace, String service, List<?> children) {
        return LogEntry.builder().resource(Map.of("hertzbeat.workspace_id", workspace, "service.name", service))
                .attributes(Map.of("network.peers", children)).build();
    }

    private static Predicate<LogEntry> predicate(String query) {
        return LogSearchEvaluator.compile(LogSearchParser.parse(query));
    }

    private static LogEntry peers(Object value) {
        return LogEntry.builder().attributes(Map.of("network.peers", value)).build();
    }
}
