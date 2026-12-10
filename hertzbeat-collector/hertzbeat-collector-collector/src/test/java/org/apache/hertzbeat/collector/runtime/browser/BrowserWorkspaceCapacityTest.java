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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserWorkspaceCapacityTest {
    private static final String TARGET = "https://example.test/";
    @TempDir
    Path directory;

    private BrowserRuntimeProperties properties() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), "process.stdin.resume();");
        Files.writeString(directory.resolve("operator-worker.mjs"), """
                import {createInterface} from 'node:readline';
                for await (const line of createInterface({input: process.stdin})) {
                    const {id} = JSON.parse(line);
                    process.stdout.write(JSON.stringify({id, ok: true}) + '\\n');
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setWorker(directory.resolve("worker.mjs"));
        return properties;
    }

    @Test
    void replayWorkspacesCannotExceedTheExistingEightWorkspaceBudget() throws Exception {
        var runner = new BrowserRuntimeRunner(properties());
        long deadline = System.currentTimeMillis() + 60_000;
        var active = new ArrayList<BrowserFlowProcess>();
        try {
            for (int i = 0; i < 8; i++) active.add(runner.openFlow(TARGET, deadline));
            var busy = assertThrows(IllegalArgumentException.class, () -> {
                try (var excess = runner.openFlow(TARGET, deadline)) {
                    assertTrue(excess.available());
                }
            });
            assertEquals("BROWSER_SCOPE_BUSY", busy.getMessage());
        } finally {
            active.forEach(BrowserFlowProcess::close);
        }
        try (var next = runner.openFlow(TARGET, deadline)) {
            assertTrue(next.available());
        }
    }

    @Test
    void recordingAndRenewalShareReservedCapacityWhileReplayUsesItsOwnProcesses() throws Exception {
        var properties = properties();
        properties.setMaxInteractiveWorkspaces(1);
        properties.setMaxReplayWorkspaces(1);
        var runner = new BrowserRuntimeRunner(properties);
        long deadline = System.currentTimeMillis() + 60_000;
        try (var replay = runner.openFlow(TARGET, deadline)) {
            assertEquals("BROWSER_SCOPE_BUSY", assertThrows(IllegalArgumentException.class, () -> runner.openFlow(TARGET, deadline)).getMessage());
            try (var recording = runner.openRecording(TARGET, deadline, null)) {
                assertEquals("SESSION_BUSY", assertThrows(IllegalArgumentException.class, () -> runner.openOperator(Map.of())).getMessage());
                assertTrue(recording.available());
            }
            try (var renewal = runner.openOperator(Map.of())) {
                assertEquals("BROWSER_SCOPE_BUSY", assertThrows(IllegalArgumentException.class,
                        () -> runner.openRecording(TARGET, deadline, null)).getMessage());
                assertTrue(renewal.alive());
            }
            assertTrue(replay.available());
        }
    }

    @Test
    void failedLaunchAndRepeatedCleanupLeaveExactlyOneSlot() throws Exception {
        var properties = properties();
        properties.setMaxInteractiveWorkspaces(1);
        var runner = new BrowserRuntimeRunner(properties);
        long deadline = System.currentTimeMillis() + 60_000;
        properties.setNode(directory.resolve("missing-node").toString());
        assertThrows(IllegalArgumentException.class, () -> runner.openRecording(TARGET, deadline, null));
        properties.setNode("node");
        var first = runner.openRecording(TARGET, deadline, null);
        first.close();
        assertTrue(first.retryCleanup());
        try (var second = runner.openOperator(Map.of())) {
            first.close();
            assertEquals("BROWSER_SCOPE_BUSY", assertThrows(IllegalArgumentException.class,
                    () -> runner.openRecording(TARGET, deadline, null)).getMessage());
            assertTrue(second.alive());
        }
    }
}
