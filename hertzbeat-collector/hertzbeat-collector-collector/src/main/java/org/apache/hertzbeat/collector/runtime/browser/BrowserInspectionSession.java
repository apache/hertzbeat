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
import com.google.gson.JsonParser;
import java.util.function.Consumer;

/** In-memory execution capability. Never serialize this object to a workflow snapshot or event. */
public final class BrowserInspectionSession {
    private final String loginUrl;
    private final String readyText;
    private final String storageState;
    private final Consumer<String> save;

    public BrowserInspectionSession(String loginUrl, String readyText, String storageState, Consumer<String> save) {
        this.loginUrl = loginUrl;
        this.readyText = readyText;
        this.storageState = storageState;
        this.save = save;
    }

    JsonObject descriptor(String token) {
        var value = new JsonObject();
        value.addProperty("loginUrl", loginUrl);
        value.addProperty("readyText", readyText);
        value.addProperty("releaseToken", token);
        if (storageState != null) value.add("storageState", JsonParser.parseString(storageState));
        return value;
    }

    void save(String origin, String state) {
        if (!BrowserLoginChannel.sameOrigin(loginUrl, origin)) throw new IllegalArgumentException("SESSION_TARGET_MISMATCH");
        save.accept(state);
    }

    @Override public String toString() { return "BrowserInspectionSession[REDACTED]"; }
}
