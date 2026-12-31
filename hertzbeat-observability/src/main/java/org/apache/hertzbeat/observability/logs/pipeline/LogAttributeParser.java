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

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.observability.ingestion.redaction.OtlpIngestionRedactionService;

/** Computes a typed target from the first usable source. Producers keep their original attributes. */
final class LogAttributeParser {
    static final Set<String> DECODER_FORMATS = Set.of("base64", "hex_utf8", "hex_integer");
    private static final OtlpIngestionRedactionService REDACTION = new OtlpIngestionRedactionService();

    private LogAttributeParser() { }

    static AnyValue parse(LogPipelineProcessor processor, List<KeyValue> attributes) {
        var result = parseValue(processor, find(attributes, processor.source()));
        if (result == null && processor.fallbackSources() != null) {
            for (String source : processor.fallbackSources()) {
                result = parseValue(processor, find(attributes, source));
                if (result != null) {
                    break;
                }
            }
        }
        return result;
    }

    // OTLP uses both literal dotted keys and structured maps. Prefer the most specific literal key.
    static KeyValue closest(List<KeyValue> attributes, String path, boolean arrays) {
        KeyValue parent = null;
        for (int i = attributes.size() - 1; i >= 0; i--) {
            var item = attributes.get(i);
            String key = item.getKey();
            if (path.equals(key)) {
                return item;
            }
            if (!key.isEmpty() && (item.getValue().hasKvlistValue() || arrays && item.getValue().hasArrayValue())
                    && path.startsWith(key + ".")
                    && (parent == null || key.length() > parent.getKey().length())) {
                parent = item;
            }
        }
        return parent;
    }

    static AnyValue find(List<KeyValue> attributes, String path) {
        var match = closest(attributes, path, false);
        if (match == null || match.getKey().equals(path)) {
            return match == null ? null : match.getValue();
        }
        return match.getValue().hasKvlistValue()
                ? find(match.getValue().getKvlistValue().getValuesList(), path.substring(match.getKey().length() + 1)) : null;
    }

    private static AnyValue parseValue(LogPipelineProcessor processor, AnyValue value) {
        if (value == null || !value.hasStringValue() || value.getStringValue().isBlank()) {
            return null;
        }
        String source = value.getStringValue().strip();
        try {
            return "url".equals(processor.type()) ? LogUrlParser.details(source) : decode(source, processor.format());
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private static AnyValue decode(String source, String format) {
        byte[] bytes;
        if ("base64".equals(format)) {
            String text = source.replace("\r", "").replace("\n", "");
            // A truncated final sextet contains no complete byte. Validate it before dropping it.
            if (text.length() % 4 == 1 && text.indexOf('=') < 0 && isBase64Digit(text.charAt(text.length() - 1))) {
                text = text.substring(0, text.length() - 1);
            }
            bytes = Base64.getDecoder().decode(text);
        } else {
            if (!source.chars().allMatch(HexFormat::isHexDigit)) {
                return null;
            }
            if ("hex_integer".equals(format)) {
                return AnyValue.newBuilder().setIntValue(Long.parseLong(source, 16)).build();
            }
            bytes = HexFormat.of().parseHex(source, 0, source.length() - source.length() % 2);
        }
        var decoded = ByteString.copyFrom(bytes);
        return !decoded.isEmpty() && decoded.isValidUtf8() ? text(decoded.toStringUtf8()) : null;
    }

    private static boolean isBase64Digit(char value) {
        return value >= 'A' && value <= 'Z' || value >= 'a' && value <= 'z' || value >= '0' && value <= '9' || value == '+' || value == '/';
    }

    static AnyValue text(String value) {
        return AnyValue.newBuilder().setStringValue(REDACTION.redactText(value)).build();
    }

    static AnyValue queryValue(String key, String value) {
        return REDACTION.isSensitiveKey(key) ? text(OtlpIngestionRedactionService.REDACTED) : text(value);
    }
}
