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

import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.DEPLOYMENT_ENVIRONMENT_NAME;
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAME;
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAMESPACE;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Selector;
import org.apache.hertzbeat.observability.ingestion.redaction.OtlpIngestionRedactionService;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;

/** Fills missing telemetry tags using an ordered policy with explicit value sources. */
public final class OtlpTagRules {

    private static final Pattern TAG_KEY = Pattern.compile("[a-z][a-z0-9]*(\\.[a-z][a-z0-9]*){1,4}");
    private static final OtlpIngestionRedactionService REDACTION = new OtlpIngestionRedactionService();
    private static final Set<String> RESERVED_PREFIXES = Set.of("hertzbeat.", "service.", "deployment.", "host.",
            "k8s.", "process.", "container.", "cloud.", "telemetry.", "greptime.");
    private static final OtlpTagRules EMPTY = new OtlpTagRules(List.of());
    private static final Evaluation NO_TAGS = new Evaluation(List.of(), Map.of());

    /** Admitted OTLP signal kinds. */
    public enum Signal {
        METRICS, LOGS, TRACES
    }

    /** Source of a tag value. */
    public enum Source {
        FIXED, ATTRIBUTE, CATALOG
    }

    /** A saved rule selects a resource and supplies one missing tag. */
    public record Rule(String id, boolean enabled, Selector selector, String key, Source source, String value, Set<Signal> signals) {
    }

    /** Service identity used to retrieve metadata within the admitted workspace. */
    public record Service(String name, String namespace, String environment) {
        static Service from(Map<String, String> attributes) {
            return new Service(attributes.get(SERVICE_NAME), attributes.get(SERVICE_NAMESPACE),
                    attributes.get(DEPLOYMENT_ENVIRONMENT_NAME));
        }
    }

    /** Loads metadata for a batch of effective service identities. */
    @FunctionalInterface
    public interface Catalog {
        Map<Service, Map<String, String>> attributes(Set<Service> services);
    }

    /** Enrichment evidence recorded with the resulting value. */
    public record Change(String key, String value, String ruleId, Source source) {
    }

    /** Added tags and the selected resource tags the metrics store should retain as labels. */
    public record Evaluation(List<Change> added, Map<String, String> labels) {
    }

    private final List<Rule> rules;

    private OtlpTagRules(List<Rule> rules) {
        this.rules = List.copyOf(rules);
    }

    public static OtlpTagRules compile(List<Rule> definitions) {
        if (definitions == null || definitions.isEmpty()) {
            return EMPTY;
        }
        if (definitions.size() > 100) {
            throw new IllegalArgumentException("otlp_tag_rules_count");
        }
        var seen = new HashSet<String>();
        var enabled = new ArrayList<Rule>();
        for (var rule : definitions) {
            if (rule == null || !text(rule.id(), 128) || !seen.add(rule.id()) || !destination(rule.key())
                    || rule.source() == null || !text(rule.value(), 256) || rule.signals() == null || rule.signals().isEmpty()
                    || rule.signals().stream().anyMatch(signal -> signal == null)
                    || rule.source() == Source.ATTRIBUTE && !safeSourceKey(rule.value())) {
                throw new IllegalArgumentException("otlp_tag_rule_invalid");
            }
            if (rule.enabled()) {
                enabled.add(new Rule(rule.id(), true, rule.selector(), rule.key(), rule.source(), rule.value(), Set.copyOf(rule.signals())));
            }
        }
        return new OtlpTagRules(enabled);
    }

    public boolean isEmpty() {
        return rules.isEmpty();
    }

    boolean needsCatalog(Map<String, String> effective, Set<String> present, Signal signal) {
        return StringUtils.isNotBlank(effective.get(SERVICE_NAME)) && rules.stream().anyMatch(rule ->
                rule.source() == Source.CATALOG && !present.contains(rule.key()) && matches(rule, effective, signal));
    }

    private static boolean matches(Rule rule, Map<String, String> effective, Signal signal) {
        return rule.signals().contains(signal) && (rule.selector() == null || rule.selector().matches(effective));
    }

    public Evaluation evaluate(Map<String, String> effective, Set<String> present, Signal signal, Map<String, String> metadata) {
        if (rules.isEmpty()) {
            return NO_TAGS;
        }
        var occupied = new HashSet<>(present);
        var added = new ArrayList<Change>();
        var labels = new LinkedHashMap<String, String>();
        for (var rule : rules) {
            if (!matches(rule, effective, signal)) {
                continue;
            }
            if (occupied.contains(rule.key())) {
                retainMetricTag(labels, signal, rule.key(), effective.get(rule.key()));
                continue;
            }
            String value = switch (rule.source()) {
                case FIXED -> rule.value();
                case ATTRIBUTE -> effective.get(rule.value());
                case CATALOG -> metadata.get(rule.value());
            };
            String safe = REDACTION.redactText(value);
            if (safeTagValue(safe)) {
                added.add(new Change(rule.key(), safe, rule.id(), rule.source()));
                retainMetricTag(labels, signal, rule.key(), safe);
                occupied.add(rule.key());
            }
        }
        return new Evaluation(List.copyOf(added), Map.copyOf(labels));
    }

    private static void retainMetricTag(Map<String, String> labels, Signal signal, String key, String value) {
        if (signal == Signal.METRICS && safeTagValue(value)) {
            labels.putIfAbsent(key, value);
        }
    }

    private static boolean safeTagValue(String value) {
        return text(value, 256) && !value.contains(OtlpIngestionRedactionService.REDACTED);
    }

    private static boolean destination(String key) {
        return text(key, 64) && TAG_KEY.matcher(key).matches() && safeSourceKey(key)
                && RESERVED_PREFIXES.stream().noneMatch(key::startsWith);
    }

    private static boolean safeSourceKey(String key) {
        return !REDACTION.isSensitiveKey(key) && !key.startsWith("hertzbeat.")
                && !OtlpResourceSemanticAttributes.HERTZBEAT_WORKSPACE_ID_KEYS.contains(key)
                && !OtlpResourceSemanticAttributes.HERTZBEAT_COLLECTOR_ID_KEYS.contains(key);
    }

    private static boolean text(String value, int max) {
        return StringUtils.isNotBlank(value) && value.length() <= max && value.codePoints().noneMatch(Character::isISOControl);
    }
}
