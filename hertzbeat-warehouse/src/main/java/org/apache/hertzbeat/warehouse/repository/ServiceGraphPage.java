/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import java.util.List;
import java.util.Map;

/** A bounded keyset scan over aggregate relationships. Reported calls precede inferred peers. */
public record ServiceGraphPage(List<Map<String, Object>> rows, String nextKey) {
    static final int BATCH = 1500;
    private static final String COMMON = "source_service_name,source_namespace,source_environment,target_service_name,target_environment";

    static String query(String aggregate, boolean peer, String after, int count) {
        String[] fields = (COMMON + (peer ? ",peer_technology,peer_basis" : ",target_namespace")).split(",");
        String parts = java.util.Arrays.stream(fields).map(f -> "encode(COALESCE(" + f + ",''),'hex')")
                .collect(java.util.stream.Collectors.joining(","));
        if (peer) {
            // concat_ws skips NULL, keeping the cursor of an unqualified peer stable.
            parts += ",encode(NULLIF(target_namespace,''),'hex')";
        }
        String key = "encode(sha256(concat_ws('|'," + parts + ")),'hex')";
        String select = "SELECT grouped.*, CAST(first_seen AS BIGINT) AS first_seen_ns, "
                + "CAST(last_seen AS BIGINT) AS last_seen_ns, " + key + " AS walk_key FROM (" + aggregate + ") grouped";
        return "SELECT * FROM (" + select + ") ordered" + (after.isEmpty() ? "" : " WHERE walk_key > '" + after + "'")
                + " ORDER BY walk_key LIMIT " + count;
    }

    static ServiceGraphPage finish(List<Map<String, Object>> rows, int direct) {
        if (rows.size() <= BATCH) {
            return new ServiceGraphPage(rows, null);
        }
        return new ServiceGraphPage(List.copyOf(rows.subList(0, BATCH)),
                (direct >= BATCH ? "d" : "p") + rows.get(BATCH - 1).get("walk_key"));
    }
}
