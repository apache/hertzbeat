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

import com.google.re2j.Matcher;
import com.google.re2j.Pattern;
import com.google.re2j.PatternSyntaxException;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;

/** Immutable ordered rules shared by intake and impact preview. */
public final class OtlpRenameRules {
    private static final int MAX_RULES = 100;
    private static final int MAX_EXPRESSION = 5_000;
    private static final java.util.regex.Pattern REFERENCES =
            java.util.regex.Pattern.compile("\\$\\$|\\$([0-9]+)|\\$\\{([A-Za-z0-9_]+)\\}");

    /** The telemetry field a rename rule changes. */
    public enum Kind {
        SERVICE(128),
        ENVIRONMENT(128),
        RESOURCE(512);

        private final int limit;

        Kind(int limit) {
            this.limit = limit;
        }
    }

    /** Null dimensions match all values. Explicit empty dimensions match unreported values. */
    public record Selector(String service, String namespace, String environment, Map<String, String> tags) {
        public Selector {
            tags = tags == null ? Map.of() : Map.copyOf(tags);
        }

        boolean matches(Map<String, String> attributes) {
            return matchesDimension(service, attributes, OtlpResourceSemanticAttributes.SERVICE_NAME)
                    && matchesDimension(namespace, attributes, OtlpResourceSemanticAttributes.SERVICE_NAMESPACE)
                    && matchesDimension(environment, attributes, OtlpResourceSemanticAttributes.DEPLOYMENT_ENVIRONMENT_NAME)
                    && tags.entrySet().stream().allMatch(tag -> tag.getValue().equals(attributes.get(tag.getKey())));
        }

        private static boolean matchesDimension(String required, Map<String, String> attributes, String key) {
            return required == null || required.equals(attributes.getOrDefault(key, ""));
        }
    }

    /** A saved rule definition, including its place in the evaluation order. */
    public record Rule(String id, Kind kind, boolean enabled, Selector selector, String pattern, String replacement) {
    }

    /** The final value and the rule responsible for it. */
    public record Rewrite(String value, String ruleId) {
    }

    private record ReplacementPart(String literal, int group) {
        String expand(Matcher matcher) {
            return group < 0 ? literal : Objects.toString(matcher.group(group), "");
        }
    }

    private record CompiledRule(Rule rule, Pattern pattern, List<ReplacementPart> replacement) {
        Rewrite apply(Matcher matcher) {
            StringBuilder result = new StringBuilder();
            for (ReplacementPart part : replacement) {
                result.append(part.expand(matcher));
                if (result.length() > rule.kind().limit) {
                    return null;
                }
            }
            String value = result.toString();
            return value.isBlank() || value.codePoints().anyMatch(Character::isISOControl)
                    ? null : new Rewrite(value, rule.id());
        }
    }

    private final Map<Kind, List<CompiledRule>> rules;

    private OtlpRenameRules(List<CompiledRule> definitions) {
        var byKind = new EnumMap<Kind, List<CompiledRule>>(Kind.class);
        for (var rule : definitions) {
            byKind.computeIfAbsent(rule.rule().kind(), ignored -> new ArrayList<>()).add(rule);
        }
        byKind.replaceAll((kind, orderedRules) -> List.copyOf(orderedRules));
        this.rules = Map.copyOf(byKind);
    }

    public static OtlpRenameRules compile(List<Rule> definitions) {
        if (definitions == null || definitions.size() > MAX_RULES) {
            throw new IllegalArgumentException("otlp_rename_rules_count");
        }
        var ids = new HashSet<String>();
        var rules = new ArrayList<CompiledRule>();
        for (Rule rule : definitions) {
            if (rule == null || rule.kind() == null || !valid(rule.id(), 128) || !ids.add(rule.id())
                    || !valid(rule.pattern(), MAX_EXPRESSION) || !valid(rule.replacement(), MAX_EXPRESSION)) {
                throw new IllegalArgumentException("otlp_rename_rule_invalid");
            }
            var pattern = compilePattern(rule.pattern());
            var replacement = compileReplacement(rule.replacement(), pattern);
            if (rule.enabled()) {
                rules.add(new CompiledRule(rule, pattern, replacement));
            }
        }
        return new OtlpRenameRules(rules);
    }

    public boolean isEmpty() {
        return rules.isEmpty();
    }

    public boolean hasRules(Kind kind) {
        return rules.containsKey(kind);
    }

    /** A rule applies to the entire field. The first match owns the outcome even if its value is unusable. */
    public Optional<Rewrite> rewrite(Kind kind, String value, Map<String, String> attributes) {
        if (value == null || value.isEmpty() || value.length() > MAX_EXPRESSION) {
            return Optional.empty();
        }
        for (CompiledRule candidate : rules.getOrDefault(kind, List.of())) {
            Rule rule = candidate.rule();
            if (rule.selector() != null && !rule.selector().matches(attributes)) {
                continue;
            }
            Matcher matcher = candidate.pattern().matcher(value);
            if (matcher.matches()) {
                return Optional.ofNullable(candidate.apply(matcher)).filter(change -> !value.equals(change.value()));
            }
        }
        return Optional.empty();
    }

    private static Pattern compilePattern(String expression) {
        try {
            return Pattern.compile(expression);
        } catch (PatternSyntaxException ex) {
            throw new IllegalArgumentException("otlp_rename_rule_pattern", ex);
        }
    }

    private static List<ReplacementPart> compileReplacement(String input, Pattern pattern) {
        var parts = new ArrayList<ReplacementPart>();
        var references = REFERENCES.matcher(input);
        int start = 0;
        while (references.find()) {
            if (references.start() > start) {
                parts.add(new ReplacementPart(input.substring(start, references.start()), -1));
            }
            if ("$$".equals(references.group())) {
                parts.add(new ReplacementPart("$", -1));
            } else {
                String reference = Objects.requireNonNullElse(references.group(1), references.group(2));
                int group = groupNumber(reference, pattern);
                if (group < 0 || group > pattern.groupCount()) {
                    throw new IllegalArgumentException("otlp_rename_rule_group");
                }
                parts.add(new ReplacementPart("", group));
            }
            start = references.end();
        }
        parts.add(new ReplacementPart(input.substring(start), -1));
        return List.copyOf(parts);
    }

    private static int groupNumber(String reference, Pattern pattern) {
        if (Character.isDigit(reference.charAt(0))) {
            try {
                return Integer.parseInt(reference);
            } catch (NumberFormatException ex) {
                return -1;
            }
        }
        return pattern.namedGroups().getOrDefault(reference, -1);
    }

    private static boolean valid(String value, int limit) {
        return value != null && !value.isBlank() && value.length() <= limit
                && value.codePoints().noneMatch(Character::isISOControl);
    }
}
