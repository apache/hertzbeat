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

package org.apache.hertzbeat.warehouse.db;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.NavigableMap;
import java.util.function.BiFunction;
import org.apache.hertzbeat.warehouse.db.GreptimePercentileFormula.Source;
import org.apache.hertzbeat.warehouse.db.GreptimePercentileWindow.Grid;

/** Evaluates one expression on the requested grid. Only this request shares repeated source reads. */
final class GreptimeFormulaEvaluation {
    private record Read(Source source, Grid grid) { }

    private final BiFunction<Source, Grid, GreptimeFormulaValues> reader;
    private final Map<Read, GreptimeFormulaValues> sources = new HashMap<>();

    GreptimeFormulaEvaluation(BiFunction<Source, Grid, GreptimeFormulaValues> reader) {
        this.reader = reader;
    }

    GreptimeFormulaValues evaluate(GreptimePercentileFormula.Node node, Grid grid) {
        if (Thread.currentThread().isInterrupted()) {
            throw new IllegalStateException("Metric formula evaluation interrupted");
        }
        if (grid.first() > grid.last()) {
            return GreptimeFormulaValues.vector(Map.of());
        }
        if (Math.subtractExact(grid.last(), grid.first()) / grid.step() >= GreptimeFormulaValues.MAX_SAMPLES) {
            throw new IllegalStateException("Metric formula evaluation exceeded the sample budget");
        }
        return switch (node) {
            case GreptimePercentileFormula.Literal literal -> GreptimeFormulaValues.literal(literal.value());
            case Source source -> sources.computeIfAbsent(new Read(source, grid), key -> reader.apply(key.source(), key.grid()));
            case GreptimePercentileFormula.Unary unary -> evaluate(unary.operand(), grid).unary(unary.operator());
            case GreptimePercentileFormula.Binary binary -> evaluate(binary.left(), grid).binary(binary.operator(), evaluate(binary.right(), grid));
            case GreptimePercentileFormula.Window window -> reduce(window, grid);
        };
    }

    private GreptimeFormulaValues reduce(GreptimePercentileFormula.Window window, Grid output) {
        var values = evaluate(window.input(), window.reducer().input(output));
        var groups = new LinkedHashMap<Map<String, String>, NavigableMap<Long, Double>>();
        int remaining = GreptimeFormulaValues.MAX_SAMPLES;
        for (var group : values.groups().entrySet()) {
            var reduced = window.reducer().evaluate(group.getValue(), output, remaining);
            remaining -= reduced.size();
            if (!reduced.isEmpty()) {
                groups.put(group.getKey(), reduced);
            }
        }
        return GreptimeFormulaValues.vector(groups);
    }
}
