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
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.Domain;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.Field;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.Nested;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.NestedBoolean;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.NestedChild;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.NestedNull;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.NestedNumber;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.NestedText;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.NumericCollection;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.TextCollection;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.web.client.RestTemplate;

@EnabledIfEnvironmentVariable(named = "HERTZBEAT_TEST_GREPTIME_HTTP", matches = ".+")
class GreptimeLogNestedNativeTest {
    private static final Field PEERS = new Field(Domain.ATTRIBUTE, "network.peers");
    private static final String SOURCE = """
            WITH scoped AS (SELECT id, parse_json(doc) AS log_attributes, parse_json(resource) AS resource_attributes
            FROM (VALUES
              (1,'{"network.peers":[{"ip":"a","role":"b","code":299.5,"flag":false,"nil":null,"text":"","dot.key":"x[''q]"}],"v":"","codes":299.5}',NULL),
              (2,'{"network.peers":[{"ip":"a","role":"y"},{"ip":"z","role":"b"}],"v":[""],"codes":[300]}',NULL),
              (3,'{"network.peers":{"ip":"a","role":"b"},"v":false,"codes":[[300]]}',NULL),
              (4,'{"network.peers":[[{"ip":"a","role":"b"}]],"v":0,"codes":[[100,450]]}',NULL),
              (5,'{"network.peers":[{"ip":["a"],"role":["b"],"code":[299.5],"flag":[false],"nil":[null],"text":[""]}],"v":null,"codes":[100,450]}',NULL),
              (6,'{"network.peers":[{"ip":{"k":"a"},"code":"299.5","flag":"false","nil":"null","text":false}],"v":" "}',NULL),
              (7,'{"network.peers":[null,2,{"ip":"a","role":"b","code":300,"dot.key":"x[[''q]]"}],"v":["z",[""]]}',NULL),
              (8,'{"network.peers":[]}','{"network.peers":[{"ip":"a","role":"b"}]}'),
              (9,'{}',NULL), (10,NULL,NULL)
            ) AS logs(id,doc,resource))
            """;

    @Test
    void matchesOnlyTheImmediateObjectAndScalarTypes() {
        var ip = new NestedText("ip", "a");
        var role = new NestedText("role", "b");
        var together = nested(ip, role);
        String endpoint = System.getenv("HERTZBEAT_TEST_GREPTIME_HTTP");
        var properties = new GreptimeProperties(true, "", endpoint, "public", null, null, null);
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(10), Duration.ofMillis(100))) {
            var executor = new GreptimeSqlQueryExecutor(properties, new RestTemplate(), guard);
            assertEquals(List.of(1, 7), ids(executor, together));
            assertEquals(List.of(2, 3, 4, 5, 6, 8, 9, 10), ids(executor, new LogSearchExpression.Not(together)));
            assertEquals(List.of(1, 2, 7), ids(executor, new LogSearchExpression.And(List.of(nested(ip), nested(role)))));
            assertEquals(List.of(1, 7), ids(executor, nested(new NestedNumber("code", 299, 300))));
            assertEquals(List.of(7), ids(executor, nested(new NestedNumber("code", 300, 300))));
            assertEquals(List.of(1), ids(executor, nested(new NestedBoolean("flag", false))));
            assertEquals(List.of(1), ids(executor, nested(new NestedNull("nil"))));
            assertEquals(List.of(1), ids(executor, nested(new NestedText("text", ""))));
            assertEquals(List.of(1), ids(executor, nested(new NestedText("dot.key", "x['q]"))));
            assertEquals(List.of(7), ids(executor, nested(new NestedText("dot.key", "x[['q]]"))));
            assertEquals(List.of(8), ids(executor, new Nested(new Field(Domain.RESOURCE, PEERS.key()), List.of(ip, role))));
            assertEquals(List.of(1, 2), ids(executor, new TextCollection(new Field(Domain.ATTRIBUTE, "v"), "")));
            assertEquals(List.of(1, 2), ids(executor, new NumericCollection(new Field(Domain.ATTRIBUTE, "codes"), 299, 300)));
            assertEquals(List.of(1), ids(executor, new TextCollection(PEERS, "x['q]", List.of("dot.key"))));
        }
    }

    private static Nested nested(NestedChild... conditions) {
        return new Nested(PEERS, List.of(conditions));
    }

    private static List<Integer> ids(GreptimeSqlQueryExecutor executor, LogSearchExpression expression) {
        return executor.executeStrict(SOURCE + "SELECT id FROM scoped WHERE "
                + GreptimeStructuredLogPredicate.compile(expression) + " ORDER BY id").stream()
                .map(row -> ((Number) row.get("id")).intValue()).toList();
    }
}
