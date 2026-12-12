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

import com.google.gson.JsonObject;

/** Explicit ordinary-site contract. Absence preserves legacy and protected-draft behavior. */
public final class BrowserReplayProfile {
    public static final String AUTHORIZED_SITE = "authorized-site-v1";

    private BrowserReplayProfile() { }

    public static String require(String value) {
        if (value != null && !AUTHORIZED_SITE.equals(value)) throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
        return value;
    }

    public static String read(JsonObject object) {
        if (object == null || !object.has("replayProfile")) return null;
        var value = object.get("replayProfile");
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
        }
        return require(value.getAsString());
    }
}
