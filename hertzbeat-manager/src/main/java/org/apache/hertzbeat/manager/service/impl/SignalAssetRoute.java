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

package org.apache.hertzbeat.manager.service.impl;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.apache.commons.lang3.StringUtils;

/**
 * Local links that a shared query or a panel draft can open in the current web app.
 */
final class SignalAssetRoute {

    private static final int MAX_ROUTE_LENGTH = 2048;

    private SignalAssetRoute() {
    }

    static String normalize(String signal, String route) {
        String value = StringUtils.trimToEmpty(route);
        if (value.isEmpty() || value.length() > MAX_ROUTE_LENGTH || !value.startsWith("/") || value.startsWith("//")) {
            throw new IllegalArgumentException("Expected a local signal route");
        }
        URI uri = URI.create(value);
        if (uri.getRawFragment() != null) {
            throw new IllegalArgumentException("Signal routes cannot contain a fragment");
        }
        if ("alerts".equals(signal)) {
            if ("/alerts".equals(uri.getRawPath())) {
                return value;
            }
        } else if ("/explore".equals(uri.getRawPath())) {
            var signals = Arrays.stream(StringUtils.defaultString(uri.getRawQuery()).split("&"))
                    .map(parameter -> parameter.split("=", 2))
                    .filter(parts -> "signal".equals(URLDecoder.decode(parts[0], StandardCharsets.UTF_8)))
                    .map(parts -> parts.length == 2 ? URLDecoder.decode(parts[1], StandardCharsets.UTF_8) : "")
                    .toList();
            if (signals.size() == 1 && signal.equals(signals.getFirst())) {
                return value;
            }
        }
        throw new IllegalArgumentException("Route does not match signal");
    }
}
