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

package org.apache.hertzbeat.manager.service.entity;

import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.JsonNode;

/** Native sample weights and the decoded positions of frames from one profile. */
public record ServiceProfileFlameGraph(long total, List<Frame> frames) {
    private static final int MAX_LEVELS = 256;
    private static final int MAX_FRAMES = 4096;
    private static final int TUPLE_SIZE = 4;

    /** Sample positions use the same unit as the upstream profile. */
    public record Frame(String name, int depth, long start, long total, long self) {
    }

    static ServiceProfileFlameGraph parse(JsonNode response) {
        JsonNode graph = response.path("flamegraph");
        JsonNode names = graph.path("names");
        JsonNode levels = graph.path("levels");
        if (!graph.isObject() || !names.isArray() || names.size() > MAX_FRAMES || !levels.isArray()
                || levels.size() > MAX_LEVELS) {
            throw invalid();
        }
        long total = graph.has("total") ? count(graph.path("total")) : 0;
        List<Frame> frames = new ArrayList<>();
        for (int depth = 0; depth < levels.size(); depth++) {
            decodeLevel(levels.get(depth).path("values"), names, total, depth, frames);
        }
        if (total > 0 && (frames.isEmpty() || frames.getFirst().depth() != 0
                || frames.getFirst().start() != 0 || frames.getFirst().total() != total)) {
            throw invalid();
        }
        return new ServiceProfileFlameGraph(total, List.copyOf(frames));
    }

    private static void decodeLevel(JsonNode values, JsonNode names, long total, int depth, List<Frame> frames) {
        if (!values.isArray() || values.size() % TUPLE_SIZE != 0 || values.size() / TUPLE_SIZE > MAX_FRAMES - frames.size()) {
            throw invalid();
        }
        long end = 0;
        for (int i = 0; i < values.size(); i += TUPLE_SIZE) {
            long gap = count(values.get(i));
            long weight = count(values.get(i + 1));
            long self = count(values.get(i + 2));
            long nameIndex = count(values.get(i + 3));
            if (gap > total - end || weight > total - end - gap || self > weight || nameIndex >= names.size()) {
                throw invalid();
            }
            JsonNode name = names.get((int) nameIndex);
            if (!name.isTextual() || name.asString().isBlank() || name.asString().length() > 4096) {
                throw invalid();
            }
            // Each delta is relative to the end of the preceding frame at this depth.
            long start = end + gap;
            end = start + weight;
            if (weight > 0) {
                frames.add(new Frame(name.asString(), depth, start, weight, self));
            }
        }
    }

    private static long count(JsonNode value) {
        if (!value.isIntegralNumber() && !value.isTextual()) {
            throw invalid();
        }
        long count = Long.parseLong(value.asString());
        if (count < 0) {
            throw invalid();
        }
        return count;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid profile flame graph");
    }
}
