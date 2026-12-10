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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserOperatorProcessTest {
    @TempDir
    Path directory;

    static void writeWorker(Path directory) throws Exception {
        writeWorker(directory, "");
    }

    static void writeWorker(Path directory, String switchProviderOn) throws Exception {
        Files.writeString(directory.resolve("operator-worker.mjs"), """
                import { createInterface } from 'node:readline';
                import { createHash, randomUUID } from 'node:crypto';
                import { fileURLToPath } from 'node:url';
                const generation = randomUUID();
                const addresses = ['127.0.0.1'];
                const portable = process.env.HERTZBEAT_BROWSER_EGRESS_MODE === 'chromium-proxy';
                if (portable && process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT !== 'screenshot') throw Error('Portable transport');
                if (portable && (process.env.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY !== fileURLToPath(new URL('./fixture-proxy', import.meta.url))
                    || process.env.HERTZBEAT_BROWSER_EGRESS_CONFIG !== fileURLToPath(new URL('./fixture-policy.json', import.meta.url)))) throw Error('Portable configuration');
                const provider = portable ? 'chromium-managed-proxy' : 'linux-managed-chromium';
                const otherProvider = portable ? 'linux-managed-chromium' : 'chromium-managed-proxy';
                const capability = { status: 'VERIFIED', mode: 'managed-target-v1', provider,
                    generation, networkPolicyFingerprint: 'a'.repeat(64) };
                for await (const line of createInterface({ input: process.stdin })) {
                    const command = JSON.parse(line);
                    const { id, type } = command;
                    let reply;
                    if (type === 'desktop') {
                        if (process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT !== 'neko' || process.env.HERTZBEAT_BROWSER_EGRESS_MODE !== 'namespace') {
                            throw Error('Renewal transport');
                        }
                        reply = { id, ok: true, desktop: { provider: 'neko', serverUrl: 'http://127.0.0.1:48000',
                            token: 'fixture-neko-desktop-token', sessionId: 'fixture-screen', width: 1280, height: 720, mediaPort: 48001 } };
                    } else if (type === 'frame') {
                        reply = { id, ok: Object.keys(command).sort().join(',') === 'id,type' };
                    } else {
                        const opening = type === 'open';
                        const data = opening ? command.domainBootstrap : command;
                        const { binding, seq, nonce, epoch } = data;
                        const domainReply = { kind: opening ? 'domainBootstrap' : type, id, binding, seq, nonce, epoch,
                            status: 'APPLIED', capability: type === '%s' ? {...capability,provider:otherProvider} : capability };
                        if (opening) domainReply.rootAdmission = { origin: data.rootAdmission.origin, addresses, port: 80,
                            addressSetFingerprint: createHash('sha256').update(JSON.stringify(addresses)).digest('hex'),
                            generation: randomUUID(), revision: '1', private: true };
                        reply = { id, ok: data.intentId === null && data.intentDecision === null, domainReply };
                    }
                    if (!reply.ok) reply.error = 'INVALID_PROTOCOL_FIELDS';
                    process.stdout.write(JSON.stringify(reply) + '\\n');
                }
                """.formatted(switchProviderOn));
    }

    @Test
    void sendsExplicitNullIntentsOnlyOnDomainCommands() throws Exception {
        writeWorker(directory);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setRecordingEgressMode("namespace");
        properties.setWorkspaceTransport("neko");
        properties.setSmokescreenBinary("fixture");
        var binding = new BrowserDomainReply.Binding(uuid(), uuid(), System.currentTimeMillis() + 60_000);
        var epoch = new BrowserDomainReply.Epoch(uuid(), "0", "0");
        var target = new BrowserTargetPolicy(new BrowserTargetPolicy.Binding("fixture", "", "flow", "target", "zone",
                binding.contextId(), "0", binding.deadline()), List.of());
        var root = new BrowserTargetPolicy.RootAdmission("http://127.0.0.1:80", "EXPLICIT_USER_START");
        var origins = List.of(root.origin());
        var bootstrap = new BrowserDomainBootstrap(binding, 1, uuid(), origins, epoch, target, root, "INTERACTIVE");
        try (var process = new BrowserRuntimeRunner(properties).openOperator(Map.of(), bootstrap)) {
            var opened = process.bootstrapReply();
            assertEquals("APPLIED", opened.status());
            assertNotEquals(opened.capability().generation(), opened.rootAdmission().generation());
            var applied = process.domainApply(binding, 2, uuid(), epoch, origins, target, List.of(), List.of(), null, null);
            assertEquals("APPLIED", applied.status());
            assertEquals(opened.capability(), applied.capability());
            var frame = new HashMap<String, Object>();
            frame.put("type", "frame");
            frame.put("text", null);
            assertTrue(process.exchange(frame).get("ok").getAsBoolean());
            assertThrows(IllegalArgumentException.class, () -> process.exchange(Map.of("type", "desktop")));
            var view = process.openDesktop("/api/session-proxy");
            assertEquals("fixture-screen", view.sessionId());
            assertEquals("/api/session-proxy", view.serverUrl());
            assertEquals(view, process.openDesktop("/api/session-proxy"));
            assertThrows(IllegalArgumentException.class, () -> process.exchange(frame));
            assertTrue(!process.desktopPayloadSafe(view.sessionId(), "fixture-neko-desktop-token".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            assertThrows(IllegalArgumentException.class, () -> process.desktopPayloadSafe("retired-screen", new byte[0]));
        }
    }

    private static String uuid() {
        return UUID.randomUUID().toString();
    }
}
