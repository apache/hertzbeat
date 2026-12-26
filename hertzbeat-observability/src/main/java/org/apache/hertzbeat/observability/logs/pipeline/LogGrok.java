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

import com.google.re2j.Pattern;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** Ordered ingestion rules and reusable named patterns for one Grok processor. */
public record LogGrok(String matchRules, String supportRules) {
    private static final int MAX_RULE_TEXT = 8192;
    private static final int MAX_RULES = 32;
    private static final Pattern DEFINITION = Pattern.compile("([a-zA-Z0-9][a-zA-Z0-9_.]*)[\\t ]+(.+)");

    LogPipeline.Transform compile(String source) {
        LogArrayAttributes.check(source);
        var definitions = new LinkedHashMap<String, String>();
        readRules(supportRules, definitions);
        var rules = readRules(matchRules, definitions);
        if (rules.isEmpty()) {
            throw new IllegalArgumentException("Grok requires a match rule");
        }
        return (record, assigned, project) -> {
            var value = "message".equals(source) ? record.getBody() : LogAttributeParser.find(record.getAttributesList(), source);
            if (value != null && value.hasStringValue()) {
                for (var rule : rules) {
                    var result = rule.match(record, value.getStringValue());
                    if (result != null) {
                        return result;
                    }
                }
            }
            return record;
        };
    }

    private static List<Rule> readRules(String document, Map<String, String> definitions) {
        if (document == null) {
            return List.of();
        }
        if (document.length() > MAX_RULE_TEXT) {
            throw new IllegalArgumentException("Grok rules are too long");
        }
        var rules = new ArrayList<Rule>();
        for (String line : document.lines().toList()) {
            if (line.isBlank()) {
                continue;
            }
            var definition = DEFINITION.matcher(line.stripLeading());
            if (!definition.matches() || definitions.size() == MAX_RULES || definitions.containsKey(definition.group(1))) {
                throw new IllegalArgumentException("Invalid or duplicate Grok rule name");
            }
            String expression = definition.group(2);
            rules.add(new LogGrokCompiler(definitions).compile(expression));
            definitions.put(definition.group(1), expression);
        }
        return List.copyOf(rules);
    }

    record Capture(String group, String target, Function<String, AnyValue> convert) { }

    record Rule(Pattern pattern, List<Capture> captures) {
        LogRecord match(LogRecord input, String text) {
            var match = pattern.matcher(text);
            if (!match.matches()) {
                return null;
            }
            var original = LogArrayAttributes.object(input.getAttributesList());
            var result = original;
            for (var capture : captures) {
                String raw = match.group(capture.group);
                if (raw != null && !raw.isEmpty()) {
                    AnyValue value = capture.convert.apply(raw);
                    if (value != null) {
                        result = LogArrayAttributes.put(result, capture.target, value);
                    }
                }
            }
            return LogArrayAttributes.record(input, original, result);
        }
    }
}
