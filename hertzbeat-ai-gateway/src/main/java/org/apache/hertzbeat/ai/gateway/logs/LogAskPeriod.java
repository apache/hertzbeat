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

package org.apache.hertzbeat.ai.gateway.logs;

import java.util.Locale;
import java.util.regex.Pattern;

/** An explicit trailing time preset in an English log question. */
record LogAskPeriod(String subject, String preset, long millis) {
    private static final Pattern SUFFIX = Pattern.compile(
            "(?iu)\\s+(?:(?:in|over|during|for)\\s+)?(?:the\\s+)?(?:last|past)\\s+"
                    + "(?:(\\d+|fifteen|thirty|one|six|twenty-four)\\s+)?(minutes?|hours?)[?.!]?$");

    static LogAskPeriod parse(String question) {
        String text = question.strip();
        var match = SUFFIX.matcher(text);
        if (match.find()) {
            String count = match.group(1) == null ? "1" : match.group(1).toLowerCase(Locale.ROOT);
            String amount = count + " " + match.group(2).toLowerCase(Locale.ROOT);
            String subject = text.substring(0, match.start());
            return switch (amount) {
                case "15 minutes", "fifteen minutes" -> new LogAskPeriod(subject, "last-15m", 900_000L);
                case "30 minutes", "thirty minutes" -> new LogAskPeriod(subject, "last-30m", 1_800_000L);
                case "1 hour", "one hour" -> new LogAskPeriod(subject, "last-1h", 3_600_000L);
                case "6 hours", "six hours" -> new LogAskPeriod(subject, "last-6h", 21_600_000L);
                case "24 hours", "twenty-four hours" -> new LogAskPeriod(subject, "last-24h", 86_400_000L);
                default -> new LogAskPeriod(text, null, 0);
            };
        }
        return new LogAskPeriod(text, null, 0);
    }
}
