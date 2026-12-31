/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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

import java.util.List;
import org.apache.hertzbeat.common.observability.query.LogCalculatedFormula;

/** Numeric extrema over a single physical JSON attribute. */
final class GreptimeLogCalculatedArray {
    private static final String NUMBER_TOKEN = "[-+0-9.eE]+";

    private GreptimeLogCalculatedArray() { }

    static String document(LogCalculatedFormula.Node node) {
        return switch (node) {
            case LogCalculatedFormula.Raw ignored -> "log_attributes";
            case LogCalculatedFormula.Resource ignored -> "resource_attributes";
            default -> null;
        };
    }

    private static String key(LogCalculatedFormula.Node node) {
        return node instanceof LogCalculatedFormula.Raw raw ? raw.name() : ((LogCalculatedFormula.Resource) node).name();
    }

    static String path(LogCalculatedFormula.Node node) { return "$[\"" + key(node) + "\"]"; }

    static void costs(LogCalculatedFormula.Node node, List<String> result) {
        switch (node) {
            case LogCalculatedFormula.Call call -> {
                var args = call.arguments();
                if (("min".equals(call.name()) || "max".equals(call.name())) && args.size() == 1 && document(args.getFirst()) != null) {
                    var input = args.getFirst();
                    result.add("CASE WHEN " + nonempty(input) + " THEN octet_length(json_to_string(" + document(input) + ")) ELSE 0 END");
                }
                args.forEach(arg -> costs(arg, result));
            }
            case LogCalculatedFormula.Unary unary -> costs(unary.operand(), result);
            case LogCalculatedFormula.Binary binary -> {
                costs(binary.left(), result);
                costs(binary.right(), result);
            }
            default -> { }
        }
    }

    private static String nonempty(LogCalculatedFormula.Node node) {
        return "json_path_exists(" + document(node) + ", " + GreptimeLogCalculatedFormula.quote(path(node) + "[0]") + ")";
    }

    static String reduce(String name, LogCalculatedFormula.Node input, String scalar) {
        // The 1.3 scalar JSON getters cannot return a list. On canonical JSON, turn only complete flat
        // numeric arrays for this key into CSV text, then select the actual root member structurally.
        // A quote inside a string is escaped, so it cannot be the closing quote of this restricted key.
        String pattern = "\"" + key(input).replace(".", "\\.") + "\":\\[(" + NUMBER_TOKEN + "(?:," + NUMBER_TOKEN + ")*)\\]";
        String replacement = "\"" + key(input) + "\":\"$1\"";
        String json = "parse_json(regexp_replace(json_to_string(" + document(input) + "), "
                + GreptimeLogCalculatedFormula.quote(pattern) + ", " + GreptimeLogCalculatedFormula.quote(replacement) + ", 'g'))";
        String csv = "json_get_string(" + json + ", " + GreptimeLogCalculatedFormula.quote(path(input)) + ")";
        return "(CASE WHEN " + nonempty(input) + " THEN array_" + name + "(CAST(string_to_array("
                + csv + ", ',') AS ARRAY<DOUBLE>)) ELSE " + scalar + " END)";
    }
}
