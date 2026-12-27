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

package org.apache.hertzbeat.warehouse.repository;

/** Time-based SLO evidence with the measured and unobserved portions of the evaluation window. */
public record ServiceObjectiveUptime(long start, long end, Status status, Long upMillis, Long downMillis, Long unknownMillis) {

    /** Evaluation state and coverage are independent of the objective target. */
    public enum Status {
        MEASURED, NO_SAMPLES, UNAVAILABLE
    }

    public static ServiceObjectiveUptime measured(long start, long end, long up, long down) {
        long total = end - start;
        if (start < 0 || total <= 0 || up < 0 || down < 0 || up > total || down > total - up) {
            throw new IllegalArgumentException("Invalid objective duration");
        }
        var status = up == 0 && down == 0 ? Status.NO_SAMPLES : Status.MEASURED;
        return new ServiceObjectiveUptime(start, end, status, up, down, total - up - down);
    }

    public static ServiceObjectiveUptime unavailable(long start, long end) {
        return new ServiceObjectiveUptime(start, end, Status.UNAVAILABLE, null, null, null);
    }
}
