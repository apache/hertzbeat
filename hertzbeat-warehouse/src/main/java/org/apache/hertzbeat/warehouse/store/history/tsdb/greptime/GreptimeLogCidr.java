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

import static org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeStructuredLogPredicate.literal;

import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.common.observability.dto.log.LogCidrBlock;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;

/** CIDR membership on native JSONB log attributes within the same scoped read as the result. */
final class GreptimeLogCidr {
    private static final String OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])";
    private static final String IPV4 = "(?:" + OCTET + "[.]){3}" + OCTET;
    private static final String HEX = "[0-9A-Fa-f]{1,4}";
    private static final String IPV6 = ipv6Pattern();

    private GreptimeLogCidr() { }

    static String predicate(LogSearchExpression.Cidr cidr, String scopedSource) {
        String column = cidr.field().domain() == LogSearchExpression.Domain.RESOURCE ? "resource_attributes" : "log_attributes";
        String path = "$[\"" + cidr.field().key() + "\"]";
        String documents = "SELECT DISTINCT " + column + " AS doc FROM " + scopedSource;
        // The JSONPath comparator implicitly unwraps arrays. Double each array so a nested array still contains
        // a container after two explicit wildcards select the immediate members. Brackets inside JSON strings
        // remain in strings and cannot occur in a valid field key or address.
        String json = "json_to_string(doc)";
        String arrayDoc = "CASE WHEN json_path_exists(doc, " + literal(path + "[0]") + ") THEN "
                + "parse_json(replace(replace(" + json + ", '[', '[['), ']', ']]')) END";
        String arrays = "SELECT doc, " + arrayDoc + " AS array_doc FROM (" + documents + ") cidr_docs";
        // JSONB has no typed array projection. The tokens only supply candidates for the structural comparison.
        String candidates = "SELECT doc, array_doc, unnest(CASE WHEN array_doc IS NOT NULL THEN string_to_array("
                + json + ", '\"') ELSE make_array(json_get_string(doc, " + literal(path) + ")) END) AS ip FROM (" + arrays + ") cidr_arrays";
        var projections = new ArrayList<String>();
        var addresses = new ArrayList<String>();
        var ranges = new ArrayList<String>();
        for (boolean ipv6 : List.of(false, true)) {
            String address = ipv6 ? "ipv6" : "ipv4";
            List<LogCidrBlock> blocks = cidr.blocks().stream().filter(block -> block.ipv6() == ipv6).distinct().toList();
            if (blocks.isEmpty()) {
                continue;
            }
            // Both range UDFs abort the entire query for an invalid or opposite-family input. Typed NULL is safe.
            projections.add("CASE WHEN regexp_like(ip, " + literal("^(?:" + (ipv6 ? IPV6 : IPV4) + ")$")
                    + ") THEN ip END AS " + address);
            addresses.add(address);
            blocks.forEach(block -> ranges.add(address + "_in_range(" + address + ", " + literal(block.cidr()) + ")"));
        }
        String valid = "SELECT doc, array_doc, " + String.join(", ", projections) + " FROM (" + candidates + ") cidr_candidates";
        String ip = addresses.size() == 1 ? addresses.getFirst() : "COALESCE(ipv4, ipv6)";
        String member = "json_path_exists(array_doc, " + literal(path + "[*][*] ? (@ == \"")
                + " || " + ip + " || " + literal("\")") + ")";
        return "COALESCE(" + column + " IN (SELECT doc FROM (" + valid + ") cidr_addresses WHERE ("
                + String.join(" OR ", ranges) + ") AND (array_doc IS NULL OR " + member + ")), false)";
    }

    /** RFC 3986 IPv6address: eight words, or one :: replacing at least one word. A dotted tail occupies two words. */
    private static String ipv6Pattern() {
        String lastTwo = "(?:" + HEX + ":" + HEX + "|" + IPV4 + ")";
        var layouts = new ArrayList<String>();
        layouts.add("(?:" + HEX + ":){6}" + lastTwo);
        for (int right = 0; right <= 7; right++) {
            int left = 7 - right;
            String prefix = left == 0 ? "" : "(?:" + HEX + "(?::" + HEX + "){0," + (left - 1) + "})?";
            String suffix = switch (right) {
                case 0 -> "";
                case 1 -> HEX;
                default -> "(?:" + HEX + ":){" + (right - 2) + "}" + lastTwo;
            };
            layouts.add(prefix + "::" + suffix);
        }
        return String.join("|", layouts);
    }
}
