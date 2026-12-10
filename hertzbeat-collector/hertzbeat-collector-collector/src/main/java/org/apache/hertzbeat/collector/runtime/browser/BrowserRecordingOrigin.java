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

package org.apache.hertzbeat.collector.runtime.browser;

import java.net.URI;
import java.util.Locale;
import java.util.Set;

/** Canonical public metadata only. This validation never grants network or capture access. */
public final class BrowserRecordingOrigin {
    private BrowserRecordingOrigin() { }

    /** Derive replay context from the independent workflow target, never from a step. */
    public static String fromTargetUrl(String value) {
        try {
            if (value == null || value.isBlank()) return null;
            var uri = new URI(value.trim());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!Set.of("http", "https").contains(scheme) || uri.getHost() == null || uri.getRawUserInfo() != null) return null;
            int port = uri.getPort();
            return require(scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT)
                    + (port == -1 || port == ("https".equals(scheme) ? 443 : 80) ? "" : ":" + port));
        } catch (Exception invalid) { return null; }
    }

    public static String require(String value) {
        try {
            if (value == null || value.length() > 2048 || !value.chars().allMatch(c -> c > 32 && c < 127)) throw new IllegalArgumentException();
            var uri = new URI(value);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            int port = uri.getPort();
            if (!Set.of("http", "https").contains(scheme == null ? "" : scheme) || host == null || host.isEmpty()
                    || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                    || !uri.getRawPath().isEmpty() || port == 0 || port > 65535) throw new IllegalArgumentException();
            String canonical = scheme + "://" + host.toLowerCase(Locale.ROOT)
                    + (port == -1 || port == ("https".equals(scheme) ? 443 : 80) ? "" : ":" + port);
            if (!canonical.equals(value)) throw new IllegalArgumentException();
            return value;
        } catch (Exception invalid) {
            throw new IllegalArgumentException("INVALID_RECORDING_ORIGIN");
        }
    }
}
