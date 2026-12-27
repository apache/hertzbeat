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

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.apache.hertzbeat.observability.logs.query.LogSearchEvaluator;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;

/** A workspace evaluates each filter against the output of the preceding pipeline. */
public record LogPipeline(String name, String query, Boolean enabled, List<LogPipelineProcessor> processors) {
    record Rule(LogPipeline pipeline, Predicate<LogEntry> matches, List<Operation> operations) { }

    @FunctionalInterface
    interface Transform {
        LogRecord apply(LogRecord record, EnumSet<LogFieldRemapper> assigned, Function<LogRecord, LogEntry> project);
    }

    record Operation(LogPipelineProcessor processor, Transform transform) { }

    /** Number of records matched and changed at this position in the policy. */
    public record Step(String name, boolean enabled, int matched, int changed) { }

    record Result(ExportLogsServiceRequest output, List<Step> steps, boolean serviceChanged) { }

    static List<Rule> compile(List<LogPipeline> pipelines) {
        return compile(pipelines, reference -> { throw new IllegalStateException("Workspace reference reader required"); });
    }

    static List<Rule> compile(List<LogPipeline> pipelines, Function<LogLookup.Reference, Map<String, String>> tables) {
        if (pipelines == null || pipelines.size() > 20) {
            throw new IllegalArgumentException("Expected at most 20 log pipelines");
        }
        var rules = new ArrayList<Rule>();
        var names = new HashSet<String>();
        int inlineBytes = 0;
        for (var pipeline : pipelines) {
            if (pipeline == null || pipeline.name == null || pipeline.name.isBlank() || pipeline.name.length() > 100
                    || !pipeline.name.equals(pipeline.name.strip()) || !names.add(pipeline.name) || pipeline.enabled == null
                    || pipeline.processors == null || pipeline.processors.isEmpty() || pipeline.processors.size() > 20) {
                throw new IllegalArgumentException("Invalid log pipeline");
            }
            var operations = new ArrayList<Operation>();
            for (var processor : pipeline.processors) {
                if (processor == null) {
                    throw new IllegalArgumentException("Missing log processor");
                }
                if (processor.lookup() != null) {
                    inlineBytes += processor.lookup().inlineBytes();
                    if (inlineBytes > LogLookup.MAX_INLINE_BYTES) {
                        throw new IllegalArgumentException("Inline lookup tables exceed the workspace policy limit");
                    }
                }
                operations.add(new Operation(processor, processor.compile(tables)));
            }
            rules.add(new Rule(pipeline, filter(pipeline.query), List.copyOf(operations)));
        }
        return List.copyOf(rules);
    }

    static Predicate<LogEntry> filter(String query) {
        if (query == null || query.isBlank() || query.length() > 1024) {
            throw new IllegalArgumentException("Invalid log pipeline query");
        }
        return query.strip().equals("*") ? entry -> true : LogSearchEvaluator.compile(LogSearchParser.parse(query));
    }

    static Result run(List<Rule> rules, ExportLogsServiceRequest input, OtlpLogProtocolAdapter projection) {
        int[] matched = new int[rules.size()];
        int[] changed = new int[rules.size()];
        var output = input;
        boolean servicesChanged = false;
        if (rules.stream().anyMatch(rule -> rule.pipeline.enabled)) {
            var batch = input.toBuilder().clearResourceLogs();
            for (var resource : input.getResourceLogsList()) {
                if (resource.getScopeLogsCount() == 0) {
                    batch.addResourceLogs(resource);
                    continue;
                }
                var groups = new LogServiceGroups(resource, batch);
                for (int s = 0; s < resource.getScopeLogsCount(); s++) {
                    var scope = resource.getScopeLogs(s);
                    var projections = new IdentityHashMap<ResourceLogs, Function<LogRecord, LogEntry>>();
                    Function<ResourceLogs, Function<LogRecord, LogEntry>> projector = r -> projections.computeIfAbsent(r,
                            key -> projection.governedRecordProjection(key, scope));
                    if (scope.getLogRecordsCount() == 0) {
                        groups.append(resource, s, null);
                    }
                    for (var log : scope.getLogRecordsList()) {
                        var result = processRecord(rules, log, groups, projector, matched, changed);
                        groups.append(result.resource, s, result.log);
                        servicesChanged |= result.resource != resource;
                    }
                }
            }
            output = batch.build();
        }
        var steps = new ArrayList<Step>();
        for (int i = 0; i < rules.size(); i++) {
            var pipeline = rules.get(i).pipeline;
            steps.add(new Step(pipeline.name, pipeline.enabled, matched[i], changed[i]));
        }
        return new Result(output, List.copyOf(steps), servicesChanged);
    }

    private record Processed(ResourceLogs resource, LogRecord log) { }

    private static Processed processRecord(List<Rule> rules, LogRecord record, LogServiceGroups groups,
                                           Function<ResourceLogs, Function<LogRecord, LogEntry>> projector, int[] matched, int[] changed) {
        var assigned = EnumSet.noneOf(LogFieldRemapper.class);
        boolean serviceAssigned = false;
        ResourceLogs resource = groups.original();
        var project = projector.apply(resource);
        LogEntry view = null;
        for (int i = 0; i < rules.size(); i++) {
            var rule = rules.get(i);
            if (!rule.pipeline.enabled) {
                continue;
            }
            if (view == null) {
                view = project.apply(record);
            }
            if (!rule.matches.test(view)) {
                continue;
            }
            matched[i]++;
            var before = record;
            var previousResource = resource;
            for (var step : rule.operations) {
                var processor = step.processor;
                if (processor.remapsService()) {
                    if (!serviceAssigned) {
                        String name = LogServiceGroups.select(record, processor);
                        if (name != null) {
                            resource = groups.forService(name);
                            project = projector.apply(resource);
                            serviceAssigned = true;
                        }
                    }
                } else {
                    record = step.transform.apply(record, assigned, project);
                }
            }
            if (resource != previousResource || !record.equals(before)) {
                changed[i]++;
                view = null;
            }
        }
        return new Processed(resource, record);
    }
}
