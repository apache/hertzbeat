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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.apache.hertzbeat.common.observability.dto.log.LogAnalysis;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.junit.jupiter.api.Test;

class GreptimeLogHierarchyTest {
    private static final String FIRST = "attribute:zone";
    private static final String SECOND = "attribute:version";
    private final LogAnalysis.Grouping grouping = new LogAnalysis.Grouping(1,
            List.of(new LogAnalysis.Dimension(FIRST, 1), new LogAnalysis.Dimension(SECOND, 1)));

    @Test
    void acceptsMeasuredPrefixWithMoreEventsThanItsTopChild() {
        var parent = group(8, key(FIRST, "east"));
        var child = group(3, key(FIRST, "east"), key(SECOND, "v1"));
        assertEquals(List.of(parent, child), result(parent, child).groups());
    }

    @Test
    void rejectsOrphansExcessCountsMissingValuesAndSiblingOverflow() {
        var parent = group(3, key(FIRST, "east"));
        assertThrows(IllegalArgumentException.class, () -> result(group(2, key(FIRST, "west"), key(SECOND, "v1"))));
        assertThrows(IllegalArgumentException.class, () -> result(parent, group(4, key(FIRST, "east"), key(SECOND, "v1"))));
        assertThrows(IllegalArgumentException.class, () -> result(group(3, key(FIRST, ""))));
        assertThrows(IllegalArgumentException.class, () -> result(parent, group(2, key(FIRST, "west"))));
    }

    private LogAnalysis.Result result(LogAnalysis.Group... groups) {
        return new LogAnalysis.Result(new LogFacets.Window(100, 200), null, "hierarchy",
                1, "count-desc", 1, 12, true, null, List.of(groups), null, grouping);
    }

    private static LogAnalysis.GroupKey key(String field, String value) {
        return new LogAnalysis.GroupKey(field, "value", value);
    }

    private static LogAnalysis.Group group(long count, LogAnalysis.GroupKey... keys) {
        return new LogAnalysis.Group(null, null, count, List.of(), null, List.of(keys));
    }
}
