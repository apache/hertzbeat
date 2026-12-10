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

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertFalse;

import org.junit.jupiter.api.Test;

class BrowserWorkspaceCommandTest {
    @Test
    void rejectsSensitiveInputAndUnboundedIdentifiersBeforeDispatch() {
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "text", "secret"));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "take", "secret"));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "tap", " "));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("x".repeat(65), "take", null));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "tap", "x".repeat(201)));
    }

    @Test
    void restrictsTransientValuesToOpaqueAuthenticationControlsAndRedactsDiagnostics() {
        String control = "a".repeat(36);
        var command = new BrowserWorkspaceCommand("id", "authInput", control, null, "fixture-private-value");
        assertFalse(command.toString().contains("fixture-private-value"));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "authInput", "Password", null, "value"));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "authInput", control, null, ""));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "tap", "Button", null, "value"));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "resume", null, null, "value"));
    }
}
