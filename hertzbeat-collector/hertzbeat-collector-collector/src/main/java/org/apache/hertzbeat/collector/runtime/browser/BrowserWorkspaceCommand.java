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

import java.util.Set;

/** Finite commands; transient authentication values travel only to the paused executor. */
public record BrowserWorkspaceCommand(String id, String action, String target, String frameId, String value,
                                      Boolean originAware, String origin, String documentId) {
    public BrowserWorkspaceCommand(String id, String action, String target, String frameId, String value) {
        this(id, action, target, frameId, value, null, null, null);
    }

    public BrowserWorkspaceCommand(String id, String action, String target) { this(id, action, target, null, null); }

    public BrowserWorkspaceCommand(String id, String action, String target, String frameId) { this(id, action, target, frameId, null); }

    public BrowserWorkspaceCommand {
        if (originAware != null && !"record".equals(action)
                || ("captureOrigin".equals(action) ? origin == null || documentId == null
                || !documentId.matches("[a-zA-Z0-9-]{1,64}") : origin != null || documentId != null)) {
            throw new IllegalArgumentException("INVALID_WORKSPACE_COMMAND");
        }
        if (origin != null) BrowserRecordingOrigin.require(origin);
        if (id == null || !id.matches("[a-zA-Z0-9-]{1,64}") || action == null
                || !Set.of("take", "release", "record", "stop", "tap", "input", "frame", "authInput", "authSubmit", "resume", "captureOrigin").contains(action)
                || (frameId != null && (!Set.of("tap", "input").contains(action) || !frameId.matches("[a-zA-Z0-9-]{1,64}")))
                || ("input".equals(action) && frameId == null)
                || !validTarget(action, target)
                || (Set.of("authInput", "input").contains(action) ? value == null || value.length() > 500
                    || "authInput".equals(action) && value.isEmpty() : value != null)) {
            throw new IllegalArgumentException("INVALID_WORKSPACE_COMMAND");
        }
    }

    private static boolean validTarget(String action, String target) {
        return switch (action) {
            case "tap" -> target != null && !target.isBlank() && target.length() <= 200
                    && target.chars().noneMatch(character -> character < 32);
            case "authInput", "input" -> target != null && target.matches("[a-f0-9-]{36}");
            default -> target == null;
        };
    }

    @Override public String toString() { return "BrowserWorkspaceCommand[action=" + action + ", redacted]"; }
}
