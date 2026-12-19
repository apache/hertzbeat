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
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;
import java.util.function.UnaryOperator;

final class LogArrayMap {
    private static final int ELEMENT_LIMIT = 50;

    @JsonInclude(JsonInclude.Include.NON_DEFAULT)
    record Step(String type, String source, String target, String format, boolean preserveSource, boolean overrideTarget,
                String expression, String template, boolean replaceMissing, List<LogCategory> categories, List<String> fallbackSources) { }

    private record Source(Function<LogArrayElement, AnyValue> read, String moved) { }

    private LogArrayMap() { }

    static UnaryOperator<LogRecord> compile(LogPipelineProcessor p) {
        LogArrayAttributes.check(p.target());
        if (p.processors() == null || p.processors().isEmpty() || p.processors().size() > 20 || p.overrideTarget()
                || p.operation() != null || p.filter() != null || p.keyToExtract() != null || p.valueToExtract() != null) {
            throw new IllegalArgumentException("Invalid array map");
        }
        boolean inPlace = p.source().equals(p.target());
        var steps = p.processors().stream().map(step -> compileStep(step, inPlace)).toList();
        return record -> {
            var parent = LogArrayAttributes.object(record.getAttributesList());
            var source = LogArrayAttributes.get(parent, p.source());
            var target = LogArrayAttributes.get(parent, p.target());
            if (source == null || !source.hasArrayValue() || target != null && !target.hasArrayValue()) {
                return record;
            }
            var output = target == null ? ArrayValue.newBuilder() : target.getArrayValue().toBuilder();
            var inputs = source.getArrayValue();
            boolean produced = inputs.getValuesCount() == 0;
            for (int i = 0; i < Math.min(ELEMENT_LIMIT, inputs.getValuesCount()); i++) {
                var existing = i < output.getValuesCount() ? output.getValues(i) : null;
                var initial = new LogArrayElement(parent, inputs.getValues(i), existing);
                var element = initial;
                for (var step : steps) {
                    element = step.apply(element);
                }
                if (element != initial && element.output() != null) {
                    produced = true;
                    if (i < output.getValuesCount()) {
                        output.setValues(i, element.output());
                    } else {
                        // Empty AnyValue represents a missing positional result before a later successful element.
                        while (output.getValuesCount() < i) {
                            output.addValues(AnyValue.getDefaultInstance());
                        }
                        output.addValues(element.output());
                    }
                }
            }
            if (!produced) {
                return record;
            }
            var value = AnyValue.newBuilder().setArrayValue(output).build();
            var updated = LogArrayAttributes.move(parent, p.source(), p.target(), value, p.preserveSource());
            return LogArrayAttributes.record(record, parent, updated);
        };
    }

    private static UnaryOperator<LogArrayElement> compileStep(Step step, boolean inPlace) {
        if (step == null || step.type == null) {
            throw new IllegalArgumentException("Missing array sub-processor");
        }
        String target = LogArrayElement.suffix(step.target, LogArrayElement.OUTPUT);
        boolean remap = step.type.equals("remapper");
        boolean arithmetic = step.type.equals("arithmetic");
        boolean builder = step.type.equals("string_builder");
        boolean category = step.type.equals("category");
        if (remap != (step.source != null) || !remap && (step.format != null || step.preserveSource || step.overrideTarget || step.fallbackSources != null)
                || arithmetic != (step.expression != null) || builder != (step.template != null)
                || category != (step.categories != null) || !arithmetic && !builder && step.replaceMissing) {
            throw new IllegalArgumentException("Invalid array sub-processor options");
        }
        if (remap) {
            return remapper(step, target, inPlace);
        }
        Function<LogArrayElement, AnyValue> calculate = switch (step.type) {
            case "arithmetic", "string_builder" -> LogArrayElement.calculation(step.expression, step.template, step.replaceMissing);
            case "category" -> LogCategory.compile(step.categories, query -> LogArrayElement.filter(query, false));
            default -> throw new IllegalArgumentException("Unknown array sub-processor");
        };
        return element -> write(element, target, calculate.apply(element), null, inPlace);
    }

    private static LogArrayElement write(LogArrayElement element, String target, AnyValue value, String moved, boolean inPlace) {
        if (value == null) {
            return element;
        }
        var out = element.output();
        // A primitive input can be mapped in place to an object with a named field.
        if (!target.isEmpty() && out != null && !out.hasKvlistValue()) {
            out = null;
        }
        var written = LogArrayAttributes.put(out, target, value);
        if (!value.equals(LogArrayAttributes.get(written, target))) {
            return element;
        }
        var input = element.input();
        if (moved != null) {
            input = LogArrayAttributes.put(input, moved, null);
            if (inPlace && !moved.isEmpty() && !target.isEmpty() && !moved.equals(target)
                    && !target.startsWith(moved + ".") && !moved.startsWith(target + ".")) {
                written = LogArrayAttributes.put(written, moved, null);
            }
        }
        return new LogArrayElement(element.parent(), input, written);
    }

    private static UnaryOperator<LogArrayElement> remapper(Step step, String target, boolean inPlace) {
        if (step.format != null && !Set.of("auto", "integer", "double", "string").contains(step.format)) {
            throw new IllegalArgumentException("Invalid array remapper format");
        }
        var refs = new ArrayList<String>();
        refs.add(step.source);
        if (step.fallbackSources != null) {
            refs.addAll(step.fallbackSources);
        }
        if (refs.size() > 16 || new HashSet<>(refs).size() != refs.size() || refs.contains(null)) {
            throw new IllegalArgumentException("Invalid array remapper sources");
        }
        var sources = refs.stream().map(ref -> new Source(LogArrayElement.reader(ref),
                !step.preserveSource && ref.startsWith(LogArrayElement.INPUT) ? LogArrayElement.suffix(ref, LogArrayElement.INPUT) : null)).toList();
        return ctx -> {
            if (!step.overrideTarget && LogArrayAttributes.get(ctx.output(), target) != null) {
                return ctx;
            }
            for (var source : sources) {
                var value = source.read.apply(ctx);
                if (value != null) {
                    return write(ctx, target, LogPipelineProcessor.convert(value, step.format), source.moved, inPlace);
                }
            }
            return ctx;
        };
    }

}
