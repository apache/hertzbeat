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

import java.util.function.Function;

/** Ephemeral origin-bound login material; never part of a persisted plan or a diagnostic. */
public final class BrowserInspectionLogin {
    private final String origin;
    private final String username;
    private final String password;
    private final String usernameLabel;
    private final String passwordLabel;
    private final String submitLabel;
    private final String readyText;
    private final String mode;
    private final transient Function<String, BrowserInspectionLogin> resolver;

    public BrowserInspectionLogin(String origin, String username, String password, String usernameLabel,
                                  String passwordLabel, String submitLabel, String readyText) {
        this(origin, username, password, usernameLabel, passwordLabel, submitLabel, readyText, "manual", null);
    }

    private BrowserInspectionLogin(String origin, String username, String password, String usernameLabel,
                                   String passwordLabel, String submitLabel, String readyText, String mode,
                                   Function<String, BrowserInspectionLogin> resolver) {
        this.origin = origin;
        this.username = username;
        this.password = password;
        this.usernameLabel = usernameLabel;
        this.passwordLabel = passwordLabel;
        this.submitLabel = submitLabel;
        this.readyText = readyText;
        this.mode = mode;
        this.resolver = resolver;
    }

    /** A capability confined to this Java invocation; Gson cannot serialize its resolver. */
    public static BrowserInspectionLogin deferred(String origin, String mode, String usernameLabel, String passwordLabel,
                                                   String submitLabel, String readyText,
                                                   Function<String, BrowserInspectionLogin> resolver) {
        return new BrowserInspectionLogin(origin, null, null, usernameLabel, passwordLabel, submitLabel, readyText, mode, resolver);
    }

    public boolean deferred() { return resolver != null; }

    public BrowserInspectionLogin release(String actualOrigin) { return resolver.apply(actualOrigin); }

    public String origin() { return origin; }

    public String username() { return username; }

    public String password() { return password; }

    public String usernameLabel() { return usernameLabel; }

    public String passwordLabel() { return passwordLabel; }

    public String submitLabel() { return submitLabel; }

    public String readyText() { return readyText; }

    public String mode() { return mode; }

    @Override public String toString() { return "BrowserInspectionLogin[REDACTED]"; }
}
