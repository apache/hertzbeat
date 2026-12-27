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

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.math.BigDecimal;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.apache.hertzbeat.observability.ingestion.redaction.OtlpIngestionRedactionService;

/** An ordered operation on typed OTLP record attributes. */
public record LogPipelineProcessor(String type, String source, String target, String format,
                                   @JsonProperty("preserveSource") Boolean keepSource, boolean overrideTarget, List<String> fallbackSources,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) String expression,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) String template,
                                   @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean replaceMissing,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) List<LogCategory> categories,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) String operation,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) String filter,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) String valueToExtract,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) String keyToExtract,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) List<LogArrayMap.Step> processors,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) LogLookup lookup,
                                   @JsonInclude(JsonInclude.Include.NON_NULL) LogGrok grok) {
    private static final Pattern KEY = Pattern.compile("[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,199}");
    private static final Set<String> FORMATS = Set.of("auto", "string", "integer", "double");
    private static final OtlpIngestionRedactionService REDACTION = new OtlpIngestionRedactionService();

    public LogPipelineProcessor {
        if ("grok".equals(type) && source == null) {
            source = "message";
        }
        if (keepSource == null) {
            keepSource = "array_map".equals(type);
        }
    }

    public LogPipelineProcessor(String type, String source, String target, String format, Boolean keepSource, boolean overrideTarget,
                                List<String> fallbackSources, String expression, String template, boolean replaceMissing, List<LogCategory> categories,
                                String operation, String filter, String valueToExtract, String keyToExtract, List<LogArrayMap.Step> processors) {
        this(type, source, target, format, keepSource, overrideTarget, fallbackSources, expression, template, replaceMissing,
                categories, operation, filter, valueToExtract, keyToExtract, processors, null, null);
    }

    public boolean preserveSource() {
        return keepSource;
    }

    public LogPipelineProcessor(String type, String source, String target, String format, boolean preserveSource,
                                boolean overrideTarget, List<String> fallbackSources, String expression, String template, boolean replaceMissing) {
        this(type, source, target, format, preserveSource, overrideTarget, fallbackSources, expression, template, replaceMissing,
                null);
    }

    public LogPipelineProcessor(String type, String source, String target, String format, boolean preserveSource, boolean overrideTarget,
                                List<String> fallbackSources, String expression, String template, boolean replaceMissing, List<LogCategory> categories) {
        this(type, source, target, format, preserveSource, overrideTarget, fallbackSources, expression, template, replaceMissing, categories,
                null, null, null, null, null);
    }

    public LogPipelineProcessor(String type, String source, String target, String format, boolean preserveSource, boolean overrideTarget) {
        this(type, source, target, format, preserveSource, overrideTarget, null);
    }

    public LogPipelineProcessor(String type, String source, String target, String format,
                                boolean preserveSource, boolean overrideTarget, List<String> fallbackSources) {
        this(type, source, target, format, preserveSource, overrideTarget, fallbackSources, null, null, false);
    }

    LogPipeline.Transform compile(Function<LogLookup.Reference, Map<String, String>> tables) {
        if (grok != null && !"grok".equals(type)) {
            throw new IllegalArgumentException("Unexpected Grok rules");
        }
        if (lookup != null && !"lookup".equals(type)) {
            throw new IllegalArgumentException("Unexpected lookup options");
        }
        if ("array".equals(type) || "array_map".equals(type)) {
            if (categories != null) {
                throw new IllegalArgumentException("Unexpected log categories");
            }
            var transform = LogArrayProcessor.compile(this);
            return (record, assigned, project) -> transform.apply(record);
        }
        if (operation != null || filter != null || valueToExtract != null || keyToExtract != null || processors != null) {
            throw new IllegalArgumentException("Unexpected array options");
        }
        if ("category".equals(type)) {
            checkKey(target);
            if (source != null || format != null || keepSource || overrideTarget || fallbackSources != null
                    || expression != null || template != null || replaceMissing) {
                throw new IllegalArgumentException("Unexpected category processor options");
            }
            var classify = LogCategory.compile(categories);
            return (record, assigned, project) -> withTarget(record, classify.apply(project.apply(record)));
        }
        if (categories != null) {
            throw new IllegalArgumentException("Unexpected log categories");
        }
        if ("grok".equals(type)) {
            if (grok == null || target != null || format != null || keepSource || overrideTarget || fallbackSources != null
                    || expression != null || template != null || replaceMissing) {
                throw new IllegalArgumentException("Invalid Grok options");
            }
            return grok.compile(source);
        }
        if ("lookup".equals(type)) {
            if (lookup == null || keepSource || overrideTarget || format != null || fallbackSources != null
                    || expression != null || template != null || replaceMissing) {
                throw new IllegalArgumentException("Invalid lookup options");
            }
            return lookup.compile(this, tables);
        }
        boolean numeric = "arithmetic".equals(type);
        if (numeric || "string_builder".equals(type)) {
            checkKey(target);
            if (source != null || format != null || keepSource || overrideTarget
                    || fallbackSources != null && !fallbackSources.isEmpty() || (numeric ? template != null : expression != null)) {
                throw new IllegalArgumentException("Unexpected calculated processor options");
            }
            var calculate = numeric ? LogIngestionArithmetic.compile(expression, replaceMissing) : LogStringTemplate.compile(template, replaceMissing);
            return (record, assigned, project) -> withTarget(record, calculate.apply(record));
        }
        validate();
        return (record, assigned, project) -> apply(record, assigned);
    }

    boolean remapsService() {
        return "service_remapper".equals(type);
    }

    void validate() {
        if (expression != null || template != null || replaceMissing) {
            throw new IllegalArgumentException("Unexpected calculation settings");
        }
        checkKey(source);
        var field = LogFieldRemapper.forType(type);
        if (field != null || remapsService() || "url".equals(type)) {
            validateFallbacks();
        } else if (fallbackSources != null && !fallbackSources.isEmpty()) {
            throw new IllegalArgumentException("Attribute processor takes one source");
        }
        if (field != null || remapsService()) {
            boolean acceptsEncoding = field == LogFieldRemapper.TRACE || field == LogFieldRemapper.SPAN;
            boolean validFormat = format == null || (acceptsEncoding && Set.of("auto", "hex", "decimal").contains(format));
            if (target != null || !validFormat || keepSource || overrideTarget) {
                throw new IllegalArgumentException("Invalid record field remapper");
            }
            return;
        }
        if (parsesAttribute()) {
            checkKey(target);
            boolean valid = "url".equals(type) ? format == null : format != null && LogAttributeParser.DECODER_FORMATS.contains(format);
            if (!valid || keepSource || overrideTarget) {
                throw new IllegalArgumentException("Invalid attribute parser");
            }
            return;
        }
        if ("exclude_attribute".equals(type)) {
            if (target != null || format != null || keepSource || overrideTarget) {
                throw new IllegalArgumentException("Attribute exclusion takes only a source");
            }
        } else if ("remapper".equals(type)) {
            checkKey(target);
            if (format != null && !FORMATS.contains(format)) {
                throw new IllegalArgumentException("Unknown attribute conversion");
            }
        } else {
            throw new IllegalArgumentException("Unknown log processor");
        }
    }

    private boolean parsesAttribute() {
        return "decoder".equals(type) || "url".equals(type);
    }

    private void validateFallbacks() {
        if (fallbackSources == null) {
            return;
        }
        if (fallbackSources.size() > 15) {
            throw new IllegalArgumentException("Too many source attributes");
        }
        var seen = new HashSet<>(Set.of(source));
        for (String key : fallbackSources) {
            checkKey(key);
            if (!seen.add(key)) {
                throw new IllegalArgumentException("Duplicate source attribute");
            }
        }
    }

    static void checkKey(String key) {
        if (key == null || !KEY.matcher(key).matches()) {
            throw new IllegalArgumentException("Invalid log attribute");
        }
        String normalized = key.toLowerCase(Locale.ROOT).replace('_', '.').replace('-', '.');
        if (normalized.startsWith("hertzbeat.") || normalized.equals("log.record.uid") || REDACTION.isSensitiveKey(key)) {
            throw new IllegalArgumentException("Governed log attribute");
        }
    }

    LogRecord apply(LogRecord record, EnumSet<LogFieldRemapper> assigned) {
        var field = LogFieldRemapper.forType(type);
        if (field != null) {
            return field.apply(record, source, fallbackSources, format, assigned);
        }
        return applyAttribute(record);
    }

    LogRecord applyAttribute(LogRecord record) {
        var attributes = record.getAttributesList();
        if (parsesAttribute()) {
            var parsed = LogAttributeParser.parse(this, attributes);
            return withTarget(record, parsed);
        }
        KeyValue input = null;
        boolean targetPresent = false;
        for (var attribute : attributes) {
            if (attribute.getKey().equals(source)) {
                input = attribute;
            }
            if (attribute.getKey().equals(target)) {
                targetPresent = true;
            }
        }
        if (input == null) {
            return record;
        }
        boolean exclude = "exclude_attribute".equals(type);
        if (!exclude && (!input.hasValue() || (!source.equals(target) && targetPresent && !overrideTarget))) {
            return record;
        }
        var replacement = exclude ? null : input.toBuilder().setKey(target).setValue(convert(input.getValue(), format)).build();
        return replace(record, replacement, !exclude && keepSource);
    }

    private LogRecord withTarget(LogRecord record, AnyValue value) {
        return value == null ? record : replace(record, KeyValue.newBuilder().setKey(target).setValue(value).build(), true);
    }

    private LogRecord replace(LogRecord record, KeyValue replacement, boolean keepSource) {
        var output = record.toBuilder().clearAttributes();
        boolean replaced = false;
        for (var attribute : record.getAttributesList()) {
            if (replacement != null && attribute.getKey().equals(target)) {
                if (!replaced) {
                    output.addAttributes(replacement);
                    replaced = true;
                }
            } else if (!attribute.getKey().equals(source) || keepSource) {
                output.addAttributes(attribute);
            }
        }
        if (replacement != null && !replaced) {
            output.addAttributes(replacement);
        }
        return output.build();
    }

    static AnyValue convert(AnyValue value, String format) {
        if (format == null || "auto".equals(format)) {
            return value;
        }
        String scalar = switch (value.getValueCase()) {
            case INT_VALUE -> Long.toString(value.getIntValue());
            case DOUBLE_VALUE -> Double.toString(value.getDoubleValue());
            case BOOL_VALUE -> Boolean.toString(value.getBoolValue());
            case STRING_VALUE -> value.getStringValue();
            default -> null;
        };
        if (scalar == null) {
            return value;
        }
        try {
            return switch (format) {
                case "integer" -> AnyValue.newBuilder().setIntValue(new BigDecimal(scalar).longValueExact()).build();
                case "double" -> {
                    double parsed = new BigDecimal(scalar).doubleValue();
                    yield Double.isFinite(parsed) ? AnyValue.newBuilder().setDoubleValue(parsed).build() : value;
                }
                case "string" -> AnyValue.newBuilder().setStringValue(scalar).build();
                default -> value;
            };
        } catch (NumberFormatException | ArithmeticException ignored) {
            return value;
        }
    }
}
