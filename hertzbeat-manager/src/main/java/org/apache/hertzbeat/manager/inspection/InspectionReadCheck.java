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

package org.apache.hertzbeat.manager.inspection;

import com.google.gson.JsonObject;
import java.math.BigDecimal;
import java.util.Set;
import org.apache.hertzbeat.common.entity.dto.MetricsData;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.apache.hertzbeat.warehouse.service.MetricsDataService;
import org.springframework.stereotype.Service;

/** Admin workflow action over one existing numeric sample; never initiates collection or arbitrary HTTP. */
@Service
public class InspectionReadCheck {
    private static final Set<String> KEYS = Set.of("monitorId", "metrics", "field", "operator", "expected", "maxAgeMs");
    private final MonitorService monitors;
    private final MetricsDataService metrics;

    public InspectionReadCheck(MonitorService monitors, MetricsDataService metrics) {
        this.monitors = monitors;
        this.metrics = metrics;
    }

    static void validate(JsonObject parameters) {
        try {
            if (parameters == null || !parameters.keySet().equals(KEYS)
                    || !parameters.get("monitorId").getAsString().matches("[1-9][0-9]{0,18}")
                    || Long.parseLong(parameters.get("monitorId").getAsString()) <= 0
                    || !parameters.get("metrics").getAsString().matches("[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}")
                    || !parameters.get("field").getAsString().matches("[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}")
                    || !Set.of("eq", "lt", "le", "gt", "ge").contains(parameters.get("operator").getAsString())
                    || !parameters.get("maxAgeMs").getAsString().matches("[0-9]{4,8}")
                    || parameters.get("maxAgeMs").getAsLong() < 1000
                    || parameters.get("maxAgeMs").getAsLong() > 86400000) throw new IllegalArgumentException();
            number(parameters.get("expected").getAsString());
        } catch (RuntimeException invalid) {
            throw new IllegalArgumentException("INVALID_READ_CHECK_PARAMETERS");
        }
    }

    public JsonObject execute(JsonObject parameters, long now) {
        validate(parameters);
        long id = parameters.get("monitorId").getAsLong();
        if (monitors.getMonitor(id) == null) throw new IllegalArgumentException("READ_CHECK_RESOURCE_NOT_FOUND");
        MetricsData sample;
        try {
            sample = metrics.getMetricsData(id, parameters.get("metrics").getAsString());
        } catch (RuntimeException unavailable) {
            return result("UNAVAILABLE", "", 0, now);
        }
        if (sample == null || sample.getValueRows() == null || sample.getValueRows().isEmpty()) return result("MISSING", "", 0, now);
        long time = sample.getTime() == null ? 0 : sample.getTime();
        if (time <= 0 || time > now) return result("TIME_UNAVAILABLE", "", time, now);
        if (now - time > parameters.get("maxAgeMs").getAsLong()) return result("STALE", "", time, now);
        if (sample.getValueRows().size() != 1) return result("AMBIGUOUS", "", time, now);
        int index = -1;
        if (sample.getFields() == null) return result("MISSING", "", time, now);
        for (int i = 0; i < sample.getFields().size(); i++) {
            if (parameters.get("field").getAsString().equals(sample.getFields().get(i).getName())) {
                if (index >= 0) return result("AMBIGUOUS", "", time, now);
                index = i;
            }
        }
        var values = sample.getValueRows().getFirst().getValues();
        if (index < 0 || values == null || index >= values.size() || values.get(index) == null) return result("MISSING", "", time, now);
        String value = values.get(index).getOrigin();
        int compared;
        try {
            compared = number(value).compareTo(number(parameters.get("expected").getAsString()));
        } catch (RuntimeException nonNumeric) {
            return result("NON_NUMERIC", "", time, now);
        }
        boolean passed = switch (parameters.get("operator").getAsString()) {
            case "eq" -> compared == 0;
            case "lt" -> compared < 0;
            case "le" -> compared <= 0;
            case "gt" -> compared > 0;
            case "ge" -> compared >= 0;
            default -> false;
        };
        return result(passed ? "PASSED" : "ASSERTION_FAILED", value, time, now);
    }

    private static BigDecimal number(String text) {
        if (text == null || text.length() > 64 || !text.matches("[+-]?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?")) {
            throw new IllegalArgumentException();
        }
        return new BigDecimal(text);
    }

    private static JsonObject result(String state, String value, long time, long now) {
        JsonObject result = new JsonObject();
        result.addProperty("passed", "PASSED".equals(state));
        result.addProperty("state", state);
        result.addProperty("value", value);
        result.addProperty("sampledAt", time);
        result.addProperty("queriedAt", now);
        result.addProperty("source", "HERTZBEAT_METRICS_DATA_SERVICE");
        return result;
    }
}
