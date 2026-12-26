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

package org.apache.hertzbeat.alert.service;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;

/** Scalar log analysis over the rule owner's workspace. Only the caller supplies the evaluation clock. */
public interface LogWindowReader {
    String DATASOURCE = "log_window";

    void validate(String workspace, String expression);

    Reading read(String workspace, String expression, long end);

    default Reading read(String workspace, String expression, long end, long ruleUpdatedMs) {
        return read(workspace, expression, end);
    }

    /** A complete native series measured for one durable issue. */
    record Issue(String id, String status, String measure, long value, boolean matched) {
        Map<String, Object> thresholdRow() {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("issueId", id);
            row.put("issueMeasure", measure);
            row.put("__value__", matched ? value : null);
            return row;
        }
    }

    /** Measured value and threshold result. An unmeasured interval has no firing or recovery decision. */
    record Reading(LogFacets.Window window, String state, Number value, Boolean matched, List<Issue> issues) {
        public Reading(LogFacets.Window window, String state, Number value, Boolean matched) {
            this(window, state, value, matched, null);
        }

        public static Reading grouped(LogFacets.Window window, List<Issue> issues) {
            long matches = issues.stream().filter(Issue::matched).count();
            return new Reading(window, "ready", matches, matches > 0, List.copyOf(issues));
        }

        public List<Map<String, Object>> thresholdRows() {
            if (issues != null) return issues.stream().map(Issue::thresholdRow).toList();
            return matched == null ? List.of() : List.of(Collections.singletonMap("__value__", matched ? value : null));
        }

        public List<Map<String, Object>> previewRows() {
            if (issues == null || issues.isEmpty()) return List.of(preview());
            return issues.stream().limit(CommonConstants.ALERT_PREVIEW_RESULT_LIMIT).map(issue -> {
                var row = preview();
                row.put("issueId", issue.id());
                row.put("issueStatus", issue.status());
                row.put("issueMeasure", issue.measure());
                row.put("value", issue.value());
                row.put("matched", issue.matched());
                return row;
            }).toList();
        }

        public Map<String, Object> preview() {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("start", window.start());
            row.put("end", window.end());
            row.put("state", state);
            row.put("value", value);
            row.put("matched", matched);
            return row;
        }
    }
}
