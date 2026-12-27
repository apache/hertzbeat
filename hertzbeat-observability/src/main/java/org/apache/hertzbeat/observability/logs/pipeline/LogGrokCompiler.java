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
import com.google.re2j.PatternSyntaxException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Expands definitions in declaration order and compiles one complete record match with RE2. */
final class LogGrokCompiler {
    private static final String CALL = "[A-Za-z0-9_.]+(?:\\((?:\"(?:[^\"\\\\]|\\\\.)*\"|[^\"(){}])*\\))?";
    private static final Pattern TOKEN = Pattern.compile("%\\{(" + CALL + ")(?::([A-Za-z0-9_.-]*)(?::(" + CALL + "))?)?\\}");
    private final Map<String, String> definitions;
    private final List<LogGrok.Capture> captures = new ArrayList<>();
    private final StringBuilder expression = new StringBuilder();
    private int tokens;

    LogGrokCompiler(Map<String, String> definitions) {
        this.definitions = definitions;
    }

    LogGrok.Rule compile(String body) {
        expand(body);
        Pattern pattern;
        try {
            pattern = Pattern.compile(expression.toString());
        } catch (PatternSyntaxException invalid) {
            throw new IllegalArgumentException("Invalid Grok expression", invalid);
        }
        if (pattern.namedGroups().size() != captures.size()) {
            throw new IllegalArgumentException("Use Grok tokens for named captures");
        }
        return new LogGrok.Rule(pattern, List.copyOf(captures));
    }

    private void expand(String body) {
        int start = 0;
        int next;
        while ((next = body.indexOf("%{", start)) >= 0) {
            append(body.substring(start, next));
            var token = TOKEN.matcher(body.substring(next));
            if (++tokens > 128 || !token.lookingAt()) {
                throw new IllegalArgumentException("Invalid or oversized Grok token expression");
            }
            expandToken(token.group(1), token.group(2), token.group(3));
            start = next + token.end();
        }
        append(body.substring(start));
    }

    private void expandToken(String name, String target, String filter) {
        var helper = definitions.get(name);
        var matcher = helper == null ? LogGrokToken.matcher(name) : null;
        if (target == null || target.isEmpty()) {
            if (filter != null) {
                throw new IllegalArgumentException("A Grok scalar filter needs a target");
            }
            append("(?:");
        } else {
            LogArrayAttributes.check(target);
            String group = "g" + captures.size();
            String type = matcher == null ? "string" : matcher.type();
            var convert = LogGrokToken.filter(filter == null ? type : filter);
            captures.add(new LogGrok.Capture(group, target, convert));
            append("(?P<" + group + ">");
        }
        if (helper == null) {
            append(matcher.expression());
        } else {
            expand(helper);
        }
        append(")");
    }

    private void append(String part) {
        if (expression.length() + part.length() > 8192) {
            throw new IllegalArgumentException("Expanded Grok expression is too long");
        }
        expression.append(part);
    }
}
