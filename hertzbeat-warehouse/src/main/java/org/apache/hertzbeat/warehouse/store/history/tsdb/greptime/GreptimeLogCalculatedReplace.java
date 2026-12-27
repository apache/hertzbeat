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

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.hertzbeat.common.observability.query.LogCalculatedFormula;

/** Zero-based replacement start and maximum match count using Greptime's native regex engine. */
final class GreptimeLogCalculatedReplace {

    private GreptimeLogCalculatedReplace() { }

    static String sql(List<LogCalculatedFormula.Node> args, String input) {
        String pattern = GreptimeLogCalculatedFormula.quote(((LogCalculatedFormula.Text) args.get(1)).value());
        String replacement = LogCalculatedFormula.replacement(args).template();
        String template = GreptimeLogCalculatedFormula.quote(replacement);
        int start = args.size() >= 4 ? LogCalculatedFormula.integerLiteral(args.get(3)) : 0;
        int limit = args.size() == 5 ? LogCalculatedFormula.integerLiteral(args.get(4)) : 1;
        String subject = start == 0 ? input : "substr(" + input + ", " + (start + 1L) + ")";
        String result = switch (limit) {
            case 0 -> replace(subject, pattern, template, true);
            case 1 -> replace(subject, pattern, template, false);
            default -> limited(subject, pattern, template, limit, marker(args.getFirst(), subject, replacement, template));
        };
        return start == 0 ? result : "(CASE WHEN length(" + input + ") < " + start + " THEN " + input
                + " ELSE left(" + input + ", " + start + ") || " + result + " END)";
    }

    private static String limited(String subject, String pattern, String template, int limit, String marker) {
        // Annotate full native matches in two passes. Both prefixes end at the same original match, even
        // for zero-width patterns, captures, or a replacement that itself matches the pattern.
        String consumed = prefix(subject, pattern, "'$0'", marker, limit);
        String rendered = prefix(subject, pattern, template, marker, limit);
        return "(" + rendered + " || substr(" + subject + ", 1 + length(" + consumed + ")))";
    }

    private static String prefix(String subject, String pattern, String replacement, String marker, int limit) {
        String marked = replace(subject, pattern, "(" + replacement + " || " + marker + ")", true);
        return "replace(substring_index(" + marked + ", " + marker + ", " + limit + "), " + marker + ", '')";
    }

    private static String marker(LogCalculatedFormula.Node input, String subject, String replacement, String template) {
        // Greptime materializes this scalar subquery even on the chr(1) fast path. Size the alphabet to the
        // admitted operand. Each distinct supplementary character in the input consumes at least four bytes.
        int bytes = switch (input) {
            case LogCalculatedFormula.Text text -> text.value().getBytes(StandardCharsets.UTF_8).length;
            case LogCalculatedFormula.Raw ignored -> GreptimeLogCalculatedAdmission.SOURCE_LIMIT;
            case LogCalculatedFormula.Resource ignored -> GreptimeLogCalculatedAdmission.SOURCE_LIMIT;
            case LogCalculatedFormula.Reserved ignored -> GreptimeLogCalculatedAdmission.SOURCE_LIMIT;
            default -> GreptimeLogCalculatedAdmission.REGEX_INPUT_LIMIT;
        };
        long extra = replacement.codePoints().filter(Character::isSupplementaryCodePoint).count();
        long end = Character.MIN_SUPPLEMENTARY_CODE_POINT + bytes / 4 + extra + 1;
        String alphabet = "(SELECT string_agg(chr(cp), '' ORDER BY cp) FROM (SELECT unnest(range(65536, " + end + ")) AS cp) alphabet)";
        String used = "(" + subject + " || " + template + ")";
        return "(CASE WHEN strpos(" + used + ", chr(1)) = 0 THEN chr(1) ELSE left(translate("
                + "left(" + alphabet + ", 1 + octet_length(" + used + ") / 4), " + used + ", ''), 1) END)";
    }

    private static String replace(String subject, String pattern, String replacement, boolean all) {
        return "regexp_replace(" + subject + ", " + pattern + ", " + replacement + (all ? ", 'g')" : ")");
    }
}
