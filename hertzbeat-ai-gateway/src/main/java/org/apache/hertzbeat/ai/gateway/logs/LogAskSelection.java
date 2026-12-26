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

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Checks that every requested clause is represented before composing literal log predicates. */
record LogAskSelection(String service, String status, String contains) {
    private static final String LOGS = "(?:logs?|log (?:entries|records)|events?|messages?)";
    private static final String FROM = " (?:from|for|in|of|on) (?:the )?";
    private static final String LEVEL = " (?:with|at) (?:a |the )?(?:(?:severity|level|status)(?: of)? )?";
    private static final Pattern PREFIX = Pattern.compile("(?i)^(?:please )?(?:show(?: me)?|find|list|get|display|give me|search for) (?:all )?(?:the )?");
    private static final Map<String, String> SEVERITIES = Map.of(
            "TRACE", "traces?", "DEBUG", "debug", "INFO", "(?:info|informational)", "WARN", "warn(?:ing)?s?",
            "ERROR", "errors?", "FATAL", "fatals?");

    private static final String ALL_LEVELS = "(?:" + String.join("|", SEVERITIES.values()) + ")";
    private static final Pattern LEVEL_WORD = Pattern.compile("(?iu)\\b" + ALL_LEVELS + "\\b");
    private static final Pattern MESSAGE_CLAUSE = Pattern.compile("(?i) containing \"");
    private static final Pattern SERVICE_WORD = Pattern.compile("(?iu)\\b(?:from|for|service|in|of|on)\\b");
    private static final Pattern AMBIGUOUS_NAME = Pattern.compile("(?iu)" + ALL_LEVELS + "|today|yesterday|tomorrow|now|all");

    /** Limit the completion schema to the types of clauses in the question. The final check covers every word. */
    static List<String> promptFields(String question) {
        var message = MESSAGE_CLAUSE.matcher(question);
        boolean hasMessage = message.find();
        String subject = hasMessage ? question.substring(0, message.start()) : question;
        boolean severity = LEVEL_WORD.matcher(subject).find();
        var fields = new ArrayList<String>();
        String noun = PREFIX.matcher(subject.strip()).replaceFirst("");
        if (SERVICE_WORD.matcher(subject).find() || severity && !noun.matches("(?iu)(?:" + ALL_LEVELS + "(?: " + LOGS + ")?|" + LOGS + LEVEL + ALL_LEVELS + ")[?.!]?")) {
            fields.add("service");
        }
        if (severity) {
            fields.add("status");
        }
        if (hasMessage) {
            fields.add("contains");
        }
        return fields;
    }

    String expression(String question) {
        String severity = status == null ? null : SEVERITIES.get(status.toUpperCase(Locale.ROOT));
        if (status != null && severity == null) {
            return null;
        }
        String input = PREFIX.matcher(question.strip()).replaceFirst("");
        String message = contains == null ? "" : " containing " + exact(quote(contains));
        String grammar = grammar(severity);
        if (grammar == null || !input.matches("(?iu)(?:" + grammar + ")" + message + "[?.!]?")) {
            return null;
        }
        var clauses = new ArrayList<String>();
        if (service != null) {
            clauses.add("service:" + quote(service));
        }
        if (status != null) {
            clauses.add("status:" + status.toUpperCase(Locale.ROOT));
        }
        if (contains != null) {
            clauses.add("message:" + quote(contains));
        }
        return String.join(" AND ", clauses);
    }

    private String grammar(String severity) {
        String levelLogs = severity == null ? LOGS : severity + "(?: " + LOGS + ")?";
        if (service == null) {
            if (severity != null) {
                return levelLogs + "|" + LOGS + LEVEL + severity;
            }
            return contains == null ? null : LOGS;
        }
        String literal = exact(quote(service));
        if (service.matches("[\\p{L}\\p{N}_.:-]+")) {
            literal = "(?:" + exact(service) + "|" + literal + ")";
        }
        String suffix = AMBIGUOUS_NAME.matcher(service).matches() ? " service" : "(?: service)?";
        String named = "(?:service (?:named |called )?" + literal + "|" + literal + suffix + ")";
        String subject = levelLogs + FROM + named + "|" + named + " " + levelLogs;
        return severity == null ? subject : subject + "|" + LOGS + FROM + named + LEVEL + severity;
    }

    private static String exact(String value) {
        // Identifiers and phrases retain the spelling typed by the operator.
        return "(?-i:" + Pattern.quote(value) + ")";
    }

    private static String quote(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
}
