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

package org.apache.hertzbeat.observability.metrics.reference;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;

/** Looks up only the grouping keys actually returned by the scoped metric query. */
@FunctionalInterface
public interface MetricReferenceLookup {
    Projection resolve(String workspace, MetricReferenceJoin join, Set<String> keys);

    /** A table removed or never created in this workspace. */
    final class MissingTable extends ResponseStatusException {
        public MissingTable() {
            super(HttpStatus.NOT_FOUND, "metric_reference_table_missing");
        }
    }

    /** A present key with no projected cells is still a match for an inner join. */
    record Projection(UUID revision, Map<String, Map<String, String>> matches) { }
}
