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

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.log.LogCidrBlock;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;
import org.apache.hertzbeat.observability.logs.sse.LogSseFilterCriteria;
import org.junit.jupiter.api.Test;

class LogSearchCidrTest {
    @Test
    void documentedClientNetworkMatchesTheSelectedAddress() {
        var predicate = LogSearchEvaluator.compile(LogSearchParser.parse("CIDR(@network.client.ip,13.0.0.0/8)"));
        assertTrue(predicate.test(LogEntry.builder().attributes(Map.of("network.client.ip", "13.255.255.255")).build()));
    }

    @Test
    void normalizesNetworkBitsAndKeepsRawFieldDomainsDistinct() {
        var parsed = assertInstanceOf(LogSearchExpression.Cidr.class,
                LogSearchParser.parse("CIDR(resource.network.destination.ip, 192.0.2.129/25, 2001:0DB8:0:0:ffff::/65)"));
        assertEquals(new LogSearchExpression.Field(LogSearchExpression.Domain.RESOURCE, "network.destination.ip"), parsed.field());
        assertEquals(List.of("192.0.2.128/25", "2001:db8:0:0:8000::/65"), parsed.blocks().stream().map(LogCidrBlock::cidr).toList());
        var predicate = LogSearchEvaluator.compile(parsed);
        assertTrue(predicate.test(LogEntry.builder().resource(Map.of("network.destination.ip", "2001:db8::8000:0:0:0")).build()));
        assertFalse(predicate.test(LogEntry.builder().resource(Map.of("network.destination.ip", "2001:db8::7fff:ffff:ffff:ffff"))
                .attributes(Map.of("network.destination.ip", "192.0.2.128")).build()));
        assertFalse(predicate.test(LogEntry.builder().resource(Map.of("network", Map.of("destination", Map.of("ip", "192.0.2.128")))).build()));
    }

    @Test
    void includesImmediateStringMembersAndBothSubnetEndpoints() {
        var include = addresses("CIDR(@ip, 192.0.2.5/30,2001:db8::ff/128)");
        for (Object member : List.of("192.0.2.4", "192.0.2.7", List.of(false, "2001:DB8:0:0:0:0:0:FF"), new String[]{"bad", "192.0.2.6"})) {
            assertTrue(include.test(member));
        }
        for (Object value : List.of("192.0.2.3", "192.0.2.8", "2001:db8::fe", "2001:db8::100", 3221225989L, true,
                List.of(List.of("192.0.2.4")), Map.of("ip", "192.0.2.4"), List.of(Map.of("ip", "192.0.2.4")), new int[]{1, 2, 3, 4})) {
            assertFalse(include.test(value));
        }
    }

    @Test
    void keepsDefaultRoutesExactHostsAndMappedIpv6InTheirOwnAddressFamilies() {
        var v4 = addresses("CIDR(@ip, 203.0.113.1/0)");
        var v6 = addresses("CIDR(@ip, 2001:db8::1/0)");
        assertTrue(v4.test("0.0.0.0"));
        assertTrue(v4.test("255.255.255.255"));
        assertFalse(v4.test("::ffff:192.0.2.1"));
        assertTrue(v6.test("::"));
        assertTrue(v6.test("::ffff:192.0.2.1"));
        assertFalse(v6.test("0.0.0.0"));
        var mapped = addresses("CIDR(@ip, ::ffff:192.0.2.1/128)");
        assertTrue(mapped.test("0:0:0:0:0:ffff:c000:0201"));
        assertFalse(mapped.test("192.0.2.1"));
        assertFalse(mapped.test("::192.0.2.1"));
        var one = addresses("CIDR(@ip, 0.0.0.0/32)");
        assertTrue(one.test("0.0.0.0"));
        assertFalse(one.test("0.0.0.1"));
    }

    @Test
    void rejectsNonnumericCandidatesBeforeBooleanNegation() {
        var any = addresses("CIDR(@ip, 0.0.0.0/0, ::/0)");
        for (String text : List.of("example.org", "127.1", "010.0.0.1", "10.0.0.1:443", " 10.0.0.1", "[::1]", "fe80::1%en0",
                "10.0.0.1/32", "260.1.1.1", "2001:::1", "::ffff:192.00.2.1", "\uFF11.0.0.1")) {
            assertFalse(any.test(text), text);
        }
        assertFalse(any.test(null));
        var missing = LogEntry.builder().attributes(Map.of("other", "::1")).build();
        assertTrue(LogSearchEvaluator.compile(LogSearchParser.parse("NOT(CIDR(@ip,::/0))")).test(missing));
    }

    @Test
    void combinesOriginAndDestinationWithExistingServiceFiltersAndOuterWorkspace() {
        String query = "(service:orders OR service:returns) NOT(CIDR(@network.client.ip, 13.0.0.0/8)) CIDR(@network.destination.ip,15.0.0.0/8)";
        var live = new LogSseFilterCriteria();
        live.setSearchSyntax(LogSearchParser.SYNTAX);
        live.setWorkspaceId("blue");
        live.setLogContent(query);
        var predicate = live.snapshot().matcher();
        assertTrue(predicate.test(row("blue", "orders", "12.0.0.1", "15.0.0.1")));
        assertFalse(predicate.test(row("blue", "orders", "13.0.0.1", "15.0.0.1")));
        assertFalse(predicate.test(row("blue", "returns", "12.0.0.1", "14.0.0.1")));
        assertFalse(predicate.test(row("blue", "other", "12.0.0.1", "15.0.0.1")));
        assertFalse(predicate.test(row("green", "orders", "12.0.0.1", "15.0.0.1")));
    }

    @Test
    void pinpointsMalformedArgumentsAndKeepsLegacyPunctuationLiteral() {
        String prefix = "\"\uD83D\uDE00\" CIDR(@ip, ";
        for (String bad : List.of("10.0.0.1", "10.0.0.1/-1", "10.0.0.1/33", "::/129", "example.org/16", "[::1]/128",
                "10.0.0.1/8/3", "192.0.2/24", "10.0.0.1 /8", "fe80::1%en0/64", "10.0.0.1/8 OR true")) {
            var error = assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(prefix + bad + ")"));
            assertEquals("unexpected_token", error.detail().syntaxIssue());
            assertEquals(prefix.length(), error.detail().start());
            assertEquals(prefix.length() + bad.length(), error.detail().end());
        }
        assertEquals("missing_value", assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse("CIDR(@ip,::/0,)")).detail().syntaxIssue());
        assertEquals("unclosed_group", assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse("CIDR(@ip,::/0")).detail().syntaxIssue());
        for (String field : List.of("message", "#calc", "@workspace.id", "resource.hertzbeat_workspace_id", "@", "@ip[*]")) {
            assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parseCalculated("CIDR(" + field + ", ::/0)"));
        }
        assertTrue(addresses("@ip:a,b").test("a,b"));
        assertTrue(addresses("@ip:\"CIDR(12.0.0.1/8)\"").test("CIDR(12.0.0.1/8)"));
    }

    @Test
    void boundsAllBlocksInTheExistingPredicateBudget() {
        String hundred = "CIDR(@ip," + String.join(",", Collections.nCopies(100, "::/128")) + ")";
        assertInstanceOf(LogSearchExpression.Cidr.class, LogSearchParser.parse(hundred));
        assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(hundred + " AND @status:ok"));
        assertThrows(LogFilterQueryException.class, () -> LogSearchParser.parse(hundred.replace(")", ",::/0)")));
    }

    @Test
    void calculatedRequestsCanCombineRawCidrWithAnExistingDerivedTerm() {
        String request = """
                {"version":2,"parameters":{"start":"1","end":"1000","searchSyntax":"structured-v2",
                "search":"CIDR(@network.client.ip,::1/128) AND #duration_seconds:>1"},
                "calculatedFields":{"version":2,"fields":[
                {"id":"c1","kind":"formula","name":"duration_seconds","expression":"@duration_ms / 1000"}]},
                "operation":{"kind":"page","pageIndex":0,"pageSize":10,"sort":{"field":"timestamp","direction":"desc"}}}
                """;
        var expression = assertInstanceOf(LogSearchExpression.And.class, LogCalculatedParser.query(request).search());
        assertInstanceOf(LogSearchExpression.Cidr.class, expression.children().getFirst());
        assertThrows(LogFilterQueryException.class, () -> LogCalculatedParser.query(request.replace("@network.client.ip", "#duration_seconds")));
    }

    private static Predicate<Object> addresses(String query) {
        var compiled = LogSearchEvaluator.compile(LogSearchParser.parse(query));
        return value -> compiled.test(LogEntry.builder().attributes(Collections.singletonMap("ip", value)).build());
    }

    private static LogEntry row(String workspace, String service, String client, String destination) {
        return LogEntry.builder().attributes(Map.of("network.client.ip", client, "network.destination.ip", destination))
                .resource(Map.of("service.name", service, "hertzbeat.workspace_id", workspace)).build();
    }
}
