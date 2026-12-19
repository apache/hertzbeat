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

package org.apache.hertzbeat.observability.logs.pipeline;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.logs.query.LogSearchEvaluator;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;

/** Compiles element references once, keeping the parent, input and output in distinct scopes. */
record LogArrayElement(AnyValue parent, AnyValue input, AnyValue output) {
    static final String INPUT = "$sourceElem";
    static final String OUTPUT = "$targetElem";
    private static final Pattern FORMULA = Pattern.compile(
            "(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?|([a-zA-Z_$][a-zA-Z0-9_.$-]*)");
    private static final Pattern PLACEHOLDER = Pattern.compile("%\\{([^}]*)}");
    private static final Pattern QUERY_FIELD = Pattern.compile(
            "\"(?:\\\\.|[^\"\\\\])*\"|(?<![\\w@.$-])@?([A-Za-z0-9_$][A-Za-z0-9_.$-]*)(?=\\s*:)");

    static String suffix(String ref, String base) {
        if (ref == null || !(ref.equals(base) || ref.startsWith(base + ".") && ref.length() > base.length() + 1)) {
            throw new IllegalArgumentException("Invalid array element reference");
        }
        if (ref.equals(base)) {
            return "";
        }
        String path = ref.substring(base.length() + 1);
        LogArrayAttributes.check(path);
        return path;
    }

    private static String scoped(String ref) {
        if (ref.startsWith("$")) {
            String base = ref.startsWith(INPUT) ? INPUT : OUTPUT;
            String path = suffix(ref, base);
            return (INPUT.equals(base) ? "input" : "output") + (path.isEmpty() ? "" : "." + path);
        }
        LogArrayAttributes.check(ref);
        return "parent." + ref;
    }

    static Function<LogArrayElement, AnyValue> reader(String ref) {
        String path = scoped(ref);
        int dot = path.indexOf('.');
        String key = dot < 0 ? "" : path.substring(dot + 1);
        return switch (dot < 0 ? path : path.substring(0, dot)) {
            case "input" -> ctx -> LogArrayAttributes.get(ctx.input, key);
            case "output" -> ctx -> LogArrayAttributes.get(ctx.output, key);
            default -> ctx -> LogArrayAttributes.get(ctx.parent, key);
        };
    }

    private record Aliases(String input, String output) {
        static Aliases unusedIn(String source) {
            for (int i = 0; ; i++) {
                var aliases = new Aliases("i" + i, "o" + i);
                if (!source.contains(aliases.input) && !source.contains(aliases.output)) {
                    return aliases;
                }
            }
        }

        String resolve(String ref) {
            if (!ref.startsWith("$")) {
                LogArrayAttributes.check(ref);
                return ref;
            }
            String base = ref.startsWith(INPUT) ? INPUT : OUTPUT;
            String path = suffix(ref, base);
            return (INPUT.equals(base) ? input : output) + (path.isEmpty() ? "" : "." + path);
        }

        boolean shadows(String key) {
            return key.equals(input) || key.equals(output) || key.startsWith(input + ".") || key.startsWith(output + ".");
        }
    }

    static Function<LogArrayElement, AnyValue> calculation(String expression, String template, boolean missing) {
        String source = expression != null ? expression : template;
        if (source.length() > (expression != null ? 1024 : 2048)) {
            throw new IllegalArgumentException("Array calculation exceeds the processor limit");
        }
        // Keep parent attribute names intact so binding element references does not inflate the formula or template.
        var aliases = Aliases.unusedIn(source);
        Function<LogRecord, AnyValue> calculate;
        if (expression != null) {
            String formula = FORMULA.matcher(expression).replaceAll(m -> Matcher.quoteReplacement(
                    m.group(1) == null ? m.group() : aliases.resolve(m.group(1))));
            calculate = LogIngestionArithmetic.compile(formula, missing);
        } else {
            String text = PLACEHOLDER.matcher(template).replaceAll(m -> Matcher.quoteReplacement("%{" + aliases.resolve(m.group(1)) + "}"));
            calculate = LogStringTemplate.compile(text, missing);
        }
        return ctx -> {
            var row = LogRecord.newBuilder();
            for (var field : ctx.parent.getKvlistValue().getValuesList()) {
                if (!aliases.shadows(field.getKey())) {
                    row.addAttributes(field);
                }
            }
            add(row, aliases.input, ctx.input);
            add(row, aliases.output, ctx.output);
            return calculate.apply(row.build());
        };
    }

    static Predicate<LogArrayElement> filter(String filter, boolean select) {
        if (filter == null || filter.isBlank() || filter.length() > 1024) {
            throw new IllegalArgumentException("Invalid array filter");
        }
        var fields = new ArrayList<Function<LogArrayElement, AnyValue>>();
        String query = QUERY_FIELD.matcher(filter).replaceAll(match -> {
            String ref = match.group(1);
            if (ref == null) {
                return Matcher.quoteReplacement(match.group());
            }
            fields.add(reader(select ? INPUT + "." + ref : ref));
            return "@v" + (fields.size() - 1);
        });
        var predicate = LogSearchEvaluator.compile(LogSearchParser.parse(query));
        return ctx -> {
            var attrs = new HashMap<String, Object>();
            for (int i = 0; i < fields.size(); i++) {
                var value = fields.get(i).apply(ctx);
                if (value != null) {
                    attrs.put("v" + i, queryValue(value));
                }
            }
            return predicate.test(LogEntry.builder().attributes(attrs).build());
        };
    }

    private static Object queryValue(AnyValue v) {
        return switch (v.getValueCase()) {
            case INT_VALUE -> v.getIntValue();
            case DOUBLE_VALUE -> v.getDoubleValue();
            case BOOL_VALUE -> v.getBoolValue();
            case STRING_VALUE -> v.getStringValue();
            case ARRAY_VALUE -> v.getArrayValue().getValuesList().stream().map(LogArrayElement::queryValue).toList();
            case KVLIST_VALUE -> {
                var map = new HashMap<String, Object>();
                v.getKvlistValue().getValuesList().forEach(kv -> map.put(kv.getKey(), queryValue(kv.getValue())));
                yield map;
            }
            default -> null;
        };
    }

    private static void add(LogRecord.Builder row, String key, AnyValue v) {
        if (v != null) {
            row.addAttributes(KeyValue.newBuilder().setKey(key).setValue(v));
        }
    }
}
