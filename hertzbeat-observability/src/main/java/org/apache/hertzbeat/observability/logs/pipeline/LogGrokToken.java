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
import java.math.BigDecimal;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.function.Function;

/** The scalar matcher and conversion vocabulary supported during ingestion. */
record LogGrokToken(String expression, String type) {
    private static final String INTEGER = "[+-]?[0-9]+";
    private static final String NUMBER = "[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)";
    private static final String EXPONENT = "(?:[eE][+-]?[0-9]+)?";
    private static final String DOUBLE_QUOTED = "\"(?:[^\"\\\\]|\\\\.)*\"";
    private static final String SINGLE_QUOTED = "'(?:[^'\\\\]|\\\\.)*'";

    static LogGrokToken matcher(String name) {
        String expression = switch (name) {
            case "word" -> "\\b\\w+\\b";
            case "notSpace" -> "\\S+";
            case "data" -> "(?s:.*)";
            case "integer", "integerStr" -> INTEGER;
            case "number", "numberStr" -> NUMBER;
            case "integerExt", "integerExtStr" -> INTEGER + EXPONENT;
            case "numberExt", "numberExtStr" -> NUMBER + EXPONENT;
            case "boolean" -> "(?i:true|false)";
            case "doubleQuotedString" -> DOUBLE_QUOTED;
            case "singleQuotedString" -> SINGLE_QUOTED;
            case "quotedString" -> "(?:" + SINGLE_QUOTED + "|" + DOUBLE_QUOTED + ")";
            case "uuid" -> "[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}";
            default -> throw new IllegalArgumentException("Unknown Grok matcher or rule");
        };
        String type = switch (name) {
            case "integer", "integerExt" -> "integer";
            case "number", "numberExt" -> "number";
            case "boolean" -> "boolean";
            default -> "string";
        };
        return new LogGrokToken(expression, type);
    }

    static Function<String, AnyValue> filter(String name) {
        return switch (name) {
            case "string" -> LogAttributeParser::text;
            case "uppercase" -> value -> LogAttributeParser.text(value.toUpperCase(Locale.ROOT));
            case "lowercase" -> value -> LogAttributeParser.text(value.toLowerCase(Locale.ROOT));
            case "integer" -> LogGrokToken::integer;
            case "number" -> LogGrokToken::number;
            case "boolean" -> LogGrokToken::bool;
            case "decodeuricomponent" -> LogGrokToken::decode;
            default -> throw new IllegalArgumentException("Unknown Grok filter");
        };
    }

    private static AnyValue integer(String value) {
        try {
            return AnyValue.newBuilder().setIntValue(new BigDecimal(value).longValueExact()).build();
        } catch (NumberFormatException | ArithmeticException invalid) {
            return null;
        }
    }

    private static AnyValue number(String value) {
        try {
            double parsed = new BigDecimal(value).doubleValue();
            return Double.isFinite(parsed) ? AnyValue.newBuilder().setDoubleValue(parsed).build() : null;
        } catch (NumberFormatException invalid) {
            return null;
        }
    }

    private static AnyValue bool(String value) {
        if ("true".equalsIgnoreCase(value) || "false".equalsIgnoreCase(value)) {
            return AnyValue.newBuilder().setBoolValue(Boolean.parseBoolean(value)).build();
        }
        return null;
    }

    private static AnyValue decode(String text) {
        try {
            return LogAttributeParser.text(URLDecoder.decode(text.replace("+", "%2B"), StandardCharsets.UTF_8));
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }
}
