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

package org.apache.hertzbeat.ai.gateway.metrics;

import com.fasterxml.jackson.databind.node.TextNode;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Checks the language represented by a proposed row. Unaccounted clauses require clarification. */
record MetricAskQuestion(String measure, String aggregation, List<String> groups, List<String> filters) {
    private static final Pattern CLAUSE = Pattern.compile("(?i)\\s+(grouped by|group by|broken down by|split by|by|for|where|with|in|from)\\s+");
    private static final Pattern CLAUSE_COMMA = Pattern.compile("(?i),\\s*(?=(?:grouped by|group by|broken down by|split by|by|for|where|with|in|from)\\s)");
    private static final Pattern FIELD_SEPARATOR = Pattern.compile("(?i)\\s*=\\s*|\\s+(?:(?:is|equals)\\s+)?");
    private static final Pattern UNSUPPORTED = Pattern.compile(
            "\\b(or|except|excluding|without|versus)\\b|\\b(greater|less) than\\b|\\b(top|bottom) [0-9]+\\b|[<>]|\\s[+*/-]\\s",
            Pattern.CASE_INSENSITIVE);
    private static final Map<String, String> AGGREGATIONS = Map.ofEntries(
            Map.entry("total", "sum"), Map.entry("sum", "sum"), Map.entry("average", "avg"), Map.entry("avg", "avg"),
            Map.entry("mean", "avg"), Map.entry("maximum", "max"), Map.entry("highest", "max"), Map.entry("max", "max"),
            Map.entry("minimum", "min"), Map.entry("lowest", "min"), Map.entry("min", "min"), Map.entry("count", "count"));

    static boolean outsideRowGrammar(String question) {
        return UNSUPPORTED.matcher(question).find();
    }

    static MetricAskQuestion parse(String question) {
        String text = question.strip()
                .replaceFirst("(?i)^(please\\s+)?(show( me)?|give me|what(['’]s| is| are)|plot|graph|display|group|split|break down)\\s+", "")
                .replaceFirst("(?i)^the\\s+", "").strip();
        text = CLAUSE_COMMA.matcher(text).replaceAll(" ");
        var clauses = CLAUSE.matcher(text);
        List<String> groups = new ArrayList<>();
        List<String> filters = new ArrayList<>();
        int start = 0;
        String measure = null;
        List<String> target = null;
        while (clauses.find()) {
            String phrase = text.substring(start, clauses.start()).strip();
            if (target == null) {
                measure = phrase;
            } else {
                addPhrases(target, phrase);
            }
            target = clauses.group(1).toLowerCase(Locale.ROOT).endsWith("by") ? groups : filters;
            start = clauses.end();
        }
        if (target != null) {
            addPhrases(target, text.substring(start));
            target.set(target.size() - 1, endOfQuestion(target.getLast(), target == filters));
        } else {
            measure = endOfQuestion(text, false);
        }
        measure = measure.toLowerCase(Locale.ROOT);
        String first = measure.split("\\s+", 2)[0];
        String aggregation = AGGREGATIONS.get(first);
        if (aggregation != null) {
            measure = measure.substring(first.length()).strip().replaceFirst("^(of\\s+)?(the\\s+)?", "");
        }
        return new MetricAskQuestion(measure, aggregation, groups, filters);
    }

    private static String endOfQuestion(String phrase, boolean filter) {
        String sentence = phrase.replaceFirst("[?!.]+$", "");
        // Terminal punctuation can belong to an explicitly assigned value, e.g. domain=example.net.
        return filter && phrase.contains("=") && !sentence.endsWith("\"") ? phrase : sentence;
    }

    private static void addPhrases(List<String> target, String phrase) {
        target.addAll(Arrays.asList(phrase.strip().split("(?i)\\s+and\\s+|\\s*,\\s*", -1)));
    }

    boolean refersToCurrent() {
        return Set.of("it", "this", "this metric", "this series", "selected metric", "current metric").contains(measure);
    }

    boolean matchesMetric(String name, String description, String current) {
        if (refersToCurrent()) {
            return name.equals(current);
        }
        var words = new HashSet<>(Arrays.asList(words(name + " " + (description == null ? "" : description)).split(" ")));
        String wanted = words(measure);
        return !wanted.isEmpty() && words.containsAll(Arrays.asList(wanted.split(" ")));
    }

    boolean accepts(MetricAskProposal.Row row, Map<String, List<String>> observed) {
        if (!Objects.equals(aggregation, row.aggregation()) || row.groupBy() == null || row.filters() == null
                || row.groupBy().size() != groups.size() || row.filters().size() != filters.size()
                || new HashSet<>(row.groupBy()).size() != groups.size()) {
            return false;
        }
        for (int i = 0; i < groups.size(); i++) {
            String key = row.groupBy().get(i);
            String group = words(groups.get(i));
            var matchingKeys = matchingGroups(group, observed);
            if (matchingKeys.size() != 1 || !matchingKeys.getFirst().equals(key)) {
                return false;
            }
        }
        Set<String> seen = new HashSet<>();
        for (String phrase : filters) {
            var matches = matchingFilters(phrase, observed);
            if (matches.size() != 1 || !row.filters().entrySet().contains(matches.getFirst()) || !seen.add(matches.getFirst().getKey())) {
                return false;
            }
        }
        return true;
    }

    boolean ambiguousLabels(Map<String, List<String>> observed) {
        return groups.stream().anyMatch(group -> matchingGroups(words(group), observed).size() > 1)
                || filters.stream().anyMatch(filter -> matchingFilters(filter, observed).size() > 1);
    }

    private static List<String> matchingGroups(String group, Map<String, List<String>> observed) {
        return observed.keySet().stream().filter(key -> names(key).contains(group)).toList();
    }

    private static List<Map.Entry<String, String>> matchingFilters(String phrase, Map<String, List<String>> observed) {
        return observed.entrySet().stream().flatMap(entry -> entry.getValue().stream()
                .filter(value -> covers(phrase, entry.getKey(), value)).map(value -> Map.entry(entry.getKey(), value))).toList();
    }

    List<String> groupChoices(Set<String> observed) {
        return observed.stream().filter(key -> groups.stream().anyMatch(group -> names(key).contains(words(group)))).toList();
    }

    List<String> filterKeys(List<String> keys) {
        var result = new LinkedHashSet<String>();
        for (String phrase : filters) {
            String requested = filterPhrase(phrase);
            var named = keys.stream().filter(key -> productionServices(requested, key)
                    || !namedValues(requested, key).isEmpty()).toList();
            if (named.isEmpty()) {
                return keys;
            }
            result.addAll(named);
        }
        return List.copyOf(result);
    }

    private static String filterPhrase(String phrase) {
        return phrase.replaceFirst("(?i)^(the|my)\\s+", "");
    }

    static boolean covers(String phrase, String key, String value) {
        String requested = filterPhrase(phrase);
        var literals = namedValues(requested, key);
        if (!literals.isEmpty()) {
            return literals.stream().anyMatch(literal -> matchesLiteral(literal, value));
        }
        return !requested.contains("=") && matchesLiteral(requested, value)
                || productionServices(requested, key) && Set.of("prod", "production").contains(value.toLowerCase(Locale.ROOT));
    }

    private static List<String> namedValues(String requested, String key) {
        var aliases = names(key);
        var values = new ArrayList<String>();
        var separators = FIELD_SEPARATOR.matcher(requested);
        while (separators.find()) {
            String left = requested.substring(0, separators.start());
            String right = requested.substring(separators.end());
            if (aliases.contains(words(left))) {
                values.add(right);
            }
            if (separators.group().isBlank() && aliases.contains(words(right))) {
                values.add(left);
            }
        }
        return values;
    }

    private static boolean matchesLiteral(String literal, String value) {
        if (literal.startsWith("\"")) {
            return literal.equals(TextNode.valueOf(value).toString());
        }
        return !literal.isEmpty() && literal.equals(value);
    }

    private static boolean productionServices(String phrase, String key) {
        return "deployment_environment_name".equals(key) && "production services".equalsIgnoreCase(phrase);
    }

    static List<String> names(String key) {
        return switch (key) {
            case "service_name" -> List.of("service name", "service", "services");
            case "deployment_environment_name" -> List.of("deployment environment name", "environment", "env");
            case "host_name" -> List.of("host name", "host", "hosts");
            default -> List.of(words(key));
        };
    }

    static String words(String value) {
        return value.toLowerCase(Locale.ROOT).replaceAll("[_.\\s-]+", " ").strip();
    }
}
