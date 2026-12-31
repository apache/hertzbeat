/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import java.util.Map;

/** Durations measured at each end of an observed dependency. Messaging counts are scoped to the selected edge. */
public record ServiceCallMeasurements(Double senderP95Ms, long senderSamples, Double receiverP95Ms,
                                      long receiverSamples, long deliveries, long publishes) {

    public static ServiceCallMeasurements fromRow(Map<String, Object> row) {
        if (!(row.get("sender_samples") instanceof Number sender) || !(row.get("receiver_samples") instanceof Number receiver)) {
            return null;
        }
        return new ServiceCallMeasurements(percentile(row, "sender_p95_ms", sender), sender.longValue(),
                percentile(row, "receiver_p95_ms", receiver), receiver.longValue(),
                ((Number) row.get("deliveries")).longValue(), ((Number) row.get("publishes")).longValue());
    }

    private static Double percentile(Map<String, Object> row, String key, Number samples) {
        return samples.longValue() > 0 && row.get(key) instanceof Number value ? value.doubleValue() : null;
    }
}
