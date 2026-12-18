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

package org.apache.hertzbeat.alert.notice.impl;

import java.util.ArrayList;
import java.util.List;
import java.util.function.IntUnaryOperator;

/** Size of the rendered content field accepted in one notification request. */
enum AlertMessageLimit {
    TELEGRAM_TEXT(4096, codePoint -> 1),
    DISCORD_DESCRIPTION(4096, Character::charCount),
    WECOM_APP(2048, AlertMessageLimit::utf8Bytes),
    WECOM_ROBOT(4096, AlertMessageLimit::utf8Bytes);

    private final int limit;
    private final IntUnaryOperator width;

    AlertMessageLimit(int limit, IntUnaryOperator width) {
        this.limit = limit;
        this.width = width;
    }

    /** Prefer complete lines and keep supplementary characters together. */
    List<String> split(String content) {
        List<String> parts = new ArrayList<>();
        int start = 0;
        do {
            int end = start;
            int lastLineEnd = start;
            int size = 0;
            while (end < content.length()) {
                int codePoint = content.codePointAt(end);
                size += width.applyAsInt(codePoint);
                if (size > limit) {
                    break;
                }
                end += Character.charCount(codePoint);
                if (codePoint == '\n') {
                    lastLineEnd = end;
                }
            }
            if (end < content.length() && lastLineEnd > start) {
                end = lastLineEnd;
            }
            parts.add(content.substring(start, end));
            start = end;
        } while (start < content.length());
        return parts;
    }

    private static int utf8Bytes(int codePoint) {
        if (codePoint <= 0x7f) {
            return 1;
        }
        if (codePoint <= 0x7ff) {
            return 2;
        }
        return Character.isSupplementaryCodePoint(codePoint) ? 4 : 3;
    }
}
