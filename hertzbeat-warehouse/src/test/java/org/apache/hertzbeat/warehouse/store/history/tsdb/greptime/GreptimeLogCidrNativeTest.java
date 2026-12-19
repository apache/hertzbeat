/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *   https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Duration;
import java.util.List;
import org.apache.hertzbeat.common.observability.dto.log.LogCidrBlock;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.web.client.RestTemplate;

/** A read-only native VALUES query against the same JSONB functions used for historical logs. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_TEST_GREPTIME_HTTP", matches = ".+")
class GreptimeLogCidrNativeTest {
    @Test
    void matchesOnlyScalarOrImmediateIpRegardlessOfMemberOrder() {
        String records = """
                WITH scoped AS (SELECT id, parse_json(doc) AS log_attributes FROM (VALUES
                  (1, '{"net.ip":"13.255.255.255"}'),
                  (2, '{"net.ip":[["13.0.0.1"], null, "bad", "2001:db8::1"]}'),
                  (3, '{"net.ip":[["13.0.0.1"]],"other":"2001:db8::1"}'),
                  (4, '{"net.ip":[{"addr":"13.0.0.1"},"013.0.0.1","::ffff:13.0.0.1"]}'),
                  (5, '{"net.ip":["13.0.0.0", ["13.0.0.1"]],"[field]":"[value]"}'),
                  (6, '{"net.ip":13}'), (7, '{}'), (8, NULL)
                ) AS logs(id,doc))
                """;
        var field = new LogSearchExpression.Field(LogSearchExpression.Domain.ATTRIBUTE, "net.ip");
        var subnet = new LogSearchExpression.Cidr(field, List.of(LogCidrBlock.parse("13.1.2.3/8"), LogCidrBlock.parse("2001:db8::/32")));
        String endpoint = System.getenv("HERTZBEAT_TEST_GREPTIME_HTTP");
        var properties = new GreptimeProperties(true, "", endpoint, "public", null, null, null);
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(10), Duration.ofMillis(100))) {
            var executor = new GreptimeSqlQueryExecutor(properties, new RestTemplate(), guard);
            assertEquals(List.of(1, 2, 5), ids(executor, records, subnet));
            assertEquals(List.of(3, 4, 6, 7, 8), ids(executor, records, new LogSearchExpression.Not(subnet)));
        }
    }

    private static List<Integer> ids(GreptimeSqlQueryExecutor executor, String records, LogSearchExpression expression) {
        String where = GreptimeStructuredLogPredicate.compile(expression, "scoped");
        return executor.executeStrict(records + "SELECT id FROM scoped WHERE " + where + " ORDER BY id").stream()
                .map(row -> ((Number) row.get("id")).intValue()).toList();
    }
}
