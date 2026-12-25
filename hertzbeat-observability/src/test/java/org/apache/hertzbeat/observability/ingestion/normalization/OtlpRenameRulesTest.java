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


package org.apache.hertzbeat.observability.ingestion.normalization;

import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind.ENVIRONMENT;
import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind.RESOURCE;
import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind.SERVICE;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Rewrite;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Rule;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Selector;
import org.junit.jupiter.api.Test;

class OtlpRenameRulesTest {

    @Test
    void appliesFirstEnabledRuleToTheFullFieldWithoutChaining() {
        var rules = OtlpRenameRules.compile(List.of(
                new Rule("disabled", SERVICE, false, null, "legacy", "disabled"),
                new Rule("first", SERVICE, true, null, "legacy", "checkout"),
                new Rule("second", SERVICE, true, null, "legacy", "incorrect"),
                new Rule("would-chain", SERVICE, true, null, "checkout", "other")));

        assertEquals(new Rewrite("checkout", "first"), rules.rewrite(SERVICE, "legacy", Map.of()).orElseThrow());
        assertTrue(rules.rewrite(SERVICE, "legacy-sibling", Map.of()).isEmpty());
        assertTrue(rules.rewrite(ENVIRONMENT, "legacy", Map.of()).isEmpty());
    }

    @Test
    void distinguishesUnreportedDimensionsAndMatchesExactTagValues() {
        var selector = new Selector("checkout", "store", "", Map.of("team.name", "Platform"));
        var rules = OtlpRenameRules.compile(List.of(new Rule("scoped", RESOURCE, true, selector,
                "GET /orders/[0-9]+", "GET /orders/{id}")));
        var input = Map.of("service.name", "checkout", "service.namespace", "store", "team.name", "Platform");

        assertEquals(new Rewrite("GET /orders/{id}", "scoped"),
                rules.rewrite(RESOURCE, "GET /orders/42", input).orElseThrow());
        assertTrue(rules.rewrite(RESOURCE, "GET /orders/42", Map.of("service.name", "checkout")).isEmpty());
        assertTrue(rules.rewrite(RESOURCE, "GET /orders/42", Map.of(
                "service.name", "checkout", "service.namespace", "store", "team.name", "platform")).isEmpty());
        assertTrue(rules.rewrite(RESOURCE, "GET /orders/42", Map.of(
                "service.name", "checkout", "service.namespace", "store", "team.name", "Platform",
                "deployment.environment.name", "prod")).isEmpty());
    }

    @Test
    void expandsNamedAndNumberedCapturesAndLiteralDollars() {
        var rules = OtlpRenameRules.compile(List.of(new Rule("captures", SERVICE, true, null,
                "(?P<team>[a-z]+)-([a-z]+)(-[0-9]+)?", "$2-$${literal}-${team}$3")));

        assertEquals(new Rewrite("checkout-${literal}-retail-12", "captures"),
                rules.rewrite(SERVICE, "retail-checkout-12", Map.of()).orElseThrow());
        assertEquals(new Rewrite("checkout-${literal}-retail", "captures"),
                rules.rewrite(SERVICE, "retail-checkout", Map.of()).orElseThrow());
    }

    @Test
    void acceptsBracedCaptureBeforeDigit() {
        var rules = OtlpRenameRules.compile(List.of(new Rule("braces", RESOURCE, true, null,
                "(GET) /orders/[0-9]+", "${1}2 /orders/{id}")));

        assertEquals(new Rewrite("GET2 /orders/{id}", "braces"),
                rules.rewrite(RESOURCE, "GET /orders/53", Map.of()).orElseThrow());
    }

    @Test
    void rejectsInvalidPatternsCapturesAndDuplicateIds() {
        assertThrows(IllegalArgumentException.class, () -> OtlpRenameRules.compile(List.of(
                new Rule("invalid", RESOURCE, true, null, "(?<=GET )/orders", "replacement"))));
        assertThrows(IllegalArgumentException.class, () -> OtlpRenameRules.compile(List.of(
                new Rule("missing", RESOURCE, true, null, "(orders)", "$2"))));
        assertThrows(IllegalArgumentException.class, () -> OtlpRenameRules.compile(List.of(
                new Rule("duplicate", SERVICE, true, null, "old", "new"),
                new Rule("duplicate", ENVIRONMENT, false, null, "prod", "production"))));
    }

    @Test
    void preservesInputWhenTheFirstMatchingOutputIsUnusable() {
        var rules = OtlpRenameRules.compile(List.of(
                new Rule("too-long", SERVICE, true, null, "(.*)", "$1$1"),
                new Rule("later", SERVICE, true, null, ".*", "fallback")));
        assertTrue(rules.rewrite(SERVICE, "x".repeat(65), Map.of()).isEmpty());
    }
}
