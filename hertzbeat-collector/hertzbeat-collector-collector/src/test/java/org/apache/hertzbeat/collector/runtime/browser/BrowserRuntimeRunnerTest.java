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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

class BrowserRuntimeRunnerTest {

    @TempDir
    Path tempDir;

    private BrowserRuntimeProperties properties;

    @BeforeEach
    void setUp() {
        properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(tempDir);
        properties.setArtifacts(tempDir.resolve("artifacts"));
        properties.setNode("node");
        properties.setAdapter("fixture");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void rejectedInspectionKeepsTargetHostOutOfLogs(CapturedOutput output) throws Exception {
        var result = JsonParser.parseString("""
                {"protocolVersion":2,"runId":"sample","taskId":"1","configRevision":"profile","status":"REJECTED",
                 "stage":"PRECHECK","failureKind":"INVALID_TARGET_URL",
                 "diagnostic":{"targetHost":"shop.example.test","addressClass":"private"}}
                """).getAsJsonObject();
        var rejected = new BrowserRuntimeRunner(properties).flowResult("sample", "profile", result);
        assertEquals("PRECHECK", rejected.stage());
        assertTrue(output.getAll().contains("stage=PRECHECK"));
        assertFalse(output.getAll().contains("shop.example.test"));
    }

    @Test
    void explicitProfileReachesWorkerOnlyForInitialOriginOrdinaryInput() throws Exception {
        properties.setAdapter("deterministic-test");
        Path worker = tempDir.resolve("profile-worker.mjs");
        Files.writeString(worker, """
                let input='';for await(const chunk of process.stdin)input+=chunk;
                const r=JSON.parse(input);
                if(r.task.replayProfile!=='authorized-site-v1')throw new Error('missing profile');
                process.stdout.write(JSON.stringify({protocolVersion:2,taskId:r.task.id,configRevision:r.configRevision,
                  runId:r.runId,status:'PASSED',durationMs:1,steps:[]}));
                """);
        properties.setWorker(worker);
        var step = BrowserSemanticSteps.parse(JsonParser.parseString("""
                {"type":"input","target":"Search","value":"ordinary","locator":{"kind":"id","name":"Search"},"sourceOrigin":"https://example.test"}
                """).getAsJsonObject(), false);
        var runner = new BrowserRuntimeRunner(properties);
        assertTrue(runner.runInspection(1, "ordinary", "https://example.test/", java.util.List.of(step),
                null, null, null, null, "authorized-site-v1", 5000, () -> false).passed());
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", runner.runInspection(1, "foreign", "https://foreign.test/", java.util.List.of(step),
                null, null, null, null, "authorized-site-v1", 5000, () -> false).failureKind());
        assertEquals("INVALID_REPLAY_PROFILE", runner.runInspection(1, "unknown", "https://example.test/", java.util.List.of(step),
                null, null, null, null, "unknown", 5000, () -> false).failureKind());
    }

    @Test
    void rejectsOriginAwareTrustedInputBeforeLaunchingWorker() throws Exception {
        Path worker = tempDir.resolve("must-not-launch.mjs");
        Files.writeString(worker, "throw new Error('Draft-only input reached the worker');");
        properties.setWorker(worker);
        var step = BrowserSemanticSteps.parse(com.google.gson.JsonParser.parseString("""
                {"type":"input","target":"Search","value":"ordinary","locator":{"kind":"id","name":"Search"},
                 "sourceOrigin":"https://example.test"}
                """).getAsJsonObject(), false);
        var result = new BrowserRuntimeRunner(properties).runInspection(1, "draft-only", "https://example.test/",
                java.util.List.of(step), 5000, () -> false);
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", result.failureKind());
    }

    @Test
    void rejectsForeignSelectBeforeLaunchingWorker() throws Exception {
        Path worker = tempDir.resolve("must-not-launch.mjs");
        Files.writeString(worker, "throw new Error('Foreign select reached the worker');");
        properties.setWorker(worker);
        var step = BrowserSemanticSteps.parse(JsonParser.parseString("""
                {"type":"select","target":"Region","value":"west","locator":{"kind":"id","name":"Region"},
                 "sourceOrigin":"https://foreign.test"}
                """).getAsJsonObject(), false);
        var result = new BrowserRuntimeRunner(properties).runInspection(1, "draft-only", "https://example.test/",
                java.util.List.of(step), 5000, () -> false);
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", result.failureKind());
    }

    @Test
    void cacheScopeUsesFrozenIdentityAndNeverAccompaniesInput() throws Exception {
        properties.setAdapter("deterministic-test");
        Path worker = tempDir.resolve("cache-worker.mjs");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                import { join } from 'node:path';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                await writeFile(join(process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR, 'cache-observed.json'),
                  JSON.stringify(request.task.cache ?? null));
                process.stdout.write(JSON.stringify({ protocolVersion: 2, taskId: request.task.id,
                  configRevision: request.configRevision, runId: request.runId, status: 'PASSED',
                  durationMs: 1, steps: [], locatorCacheStatus: request.task.cache ? 'MISS' : 'OFF' }));
                """);
        properties.setWorker(worker);
        var cache = new BrowserInspectionCache("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@3", "check");
        var runner = new BrowserRuntimeRunner(properties);
        var result = runner.runInspection(1, "cache-proof", "https://synthetic.invalid",
                java.util.List.of(BrowserInspectionStep.tap("Open metrics")), null, null, null, cache, 5000, () -> false);
        assertEquals("MISS", result.locatorCacheStatus());
        var observed = properties.resolveArtifacts().resolve("1/cache-observed.json");
        assertTrue(Files.readString(observed).contains(cache.workflowRef()));
        runner.runInspection(1, "cache-input", "https://synthetic.invalid",
                java.util.List.of(new BrowserInspectionStep("input", "Name", "synthetic")), null, null, null, cache, 5000, () -> false);
        assertEquals("null", Files.readString(observed));
    }

    @Test
    void cancelledQueuedInspectionNeverStartsWorkerOrLoadsModel() {
        var result = new BrowserRuntimeRunner(properties).runInspection(1, "cancel-before-start", "http://example.test",
                java.util.List.of(new BrowserInspectionStep("assert", "Synthetic result", null)), 1000, () -> true);
        assertEquals("RUNTIME_CANCELLED", result.failureKind());
        assertEquals("COMPLETE", result.cleanupStatus());
        assertEquals("CANCELLED", result.stage());
    }

    @Test
    void cancellationPreservesOnlyIdentityBoundObservedImageEvidence() throws Exception {
        properties.setAdapter("deterministic-test");
        for (String mode : java.util.List.of("valid", "wrong-revision", "missing")) {
            Path ready = tempDir.resolve(mode + "-image-ready");
            Path worker = tempDir.resolve(mode + "-image.mjs");
            Files.writeString(worker, """
                    import {writeFileSync} from 'node:fs';import {join} from 'node:path';
                    let input='';for await(const chunk of process.stdin)input+=chunk;
                    const request=JSON.parse(input);const timer=setInterval(()=>{},1000);
                    process.on('SIGTERM',()=>{
                      if('MODE'!=='missing')writeFileSync(join(process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR,
                        request.task.id+'-'+request.runId.replaceAll('-','')+'.png'),Buffer.from([137,80,78,71,13,10,26,10]));
                      process.stdout.write(JSON.stringify({protocolVersion:2,runId:request.runId,taskId:request.task.id,
                        configRevision:'MODE'==='wrong-revision'?'other':request.configRevision,status:'FAILED',
                        artifactStatus:'PARTIAL',screenshot:'/untrusted/path.png',failureKind:'RUNTIME_CANCELLED',
                        reportStatus:'NOT_STARTED',modelRequestsUsed:0,steps:[]}));clearInterval(timer);
                    });writeFileSync('READY','ready');
                    """.replace("MODE", mode).replace("READY", ready.toString()));
            properties.setWorker(worker);
            var result = new BrowserRuntimeRunner(properties).runInspection(1, "cancel-image-" + mode,
                    "http://127.0.0.1/", java.util.List.of(BrowserInspectionStep.assertion("Ready")),
                    5000, () -> Files.exists(ready));
            assertEquals("RUNTIME_CANCELLED", result.failureKind());
            assertEquals("valid".equals(mode), result.screenshotAvailable());
            assertEquals("valid".equals(mode) ? "PARTIAL" : "MISSING", result.artifactStatus());
            assertEquals("COMPLETE", result.cleanupStatus());
        }
    }

    @Test
    void cancellationKeepsOnlyIdentityBoundAttemptCountsAfterProcessExit() throws Exception {
        properties.setAdapter("deterministic-test");
        for (String mode : java.util.List.of("valid", "wrong-revision", "fractional-count", "silent")) {
            Path ready = tempDir.resolve(mode + ".pid");
            Path worker = tempDir.resolve(mode + ".mjs");
            Files.writeString(worker, """
                    import { writeFileSync } from 'node:fs';
                    let input = '';
                    for await (const chunk of process.stdin) input += chunk;
                    const request = JSON.parse(input);
                    const timer = setInterval(() => {}, 1000);
                    process.once('SIGTERM', () => {
                      if ('MODE' !== 'silent') process.stdout.write(JSON.stringify({
                        protocolVersion: 2, runId: request.runId, taskId: request.task.id,
                        configRevision: 'MODE' === 'wrong-revision' ? 'another@1' : request.configRevision,
                        status: 'FAILED', modelRequestsUsed: 'MODE' === 'fractional-count' ? 3.5 : 3, modelRequestBudget: 0,
                        steps: [{index:-100,type:'login-submit',status:'CANCELLED',durationMs:12,
                          failureKind:'RUNTIME_CANCELLED',evidence:{startedAt:1,challenge:'UNKNOWN',screenshotStatus:'SECRET_PHASE',controls:[]}}],
                        reportStatus: 'FLUSH_TIMEOUT', cleanupStatus: 'PARTIAL'
                      }));
                      clearInterval(timer);
                    });
                    writeFileSync('READY', String(process.pid));
                    """.replace("MODE", mode).replace("READY", ready.toString()));
            properties.setWorker(worker);
            var result = new BrowserRuntimeRunner(properties).runInspection(7, "cancel-" + mode,
                    "https://synthetic.invalid", java.util.List.of(BrowserInspectionStep.assertion("Synthetic")),
                    5_000, () -> Files.exists(ready));
            assertEquals("RUNTIME_CANCELLED", result.failureKind());
            assertEquals("COMPLETE", result.cleanupStatus());
            assertFalse(ProcessHandle.of(Long.parseLong(Files.readString(ready))).map(ProcessHandle::isAlive).orElse(false));
            if ("valid".equals(mode)) {
                assertEquals(3, result.modelRequestsUsed());
                assertEquals("login-submit", result.steps().getFirst().type());
                assertEquals("SECRET_PHASE", result.steps().getFirst().evidence().screenshotStatus());
                assertEquals("FLUSH_TIMEOUT", result.reportStatus());
            } else {
                assertNull(result.modelRequestsUsed());
                assertEquals("fractional-count".equals(mode) ? "FLUSH_TIMEOUT" : "UNKNOWN", result.reportStatus());
            }
        }
    }

    @Test
    void startsWorkerWithLimitedEnvironmentAndStoresValidatedRunEvidence() throws Exception {
        Path worker = tempDir.resolve("worker.mjs");
        Files.writeString(worker, """
                import { mkdir, writeFile } from 'node:fs/promises';
                import { join } from 'node:path';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                const directory = process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR;
                await mkdir(directory, { recursive: true });
                const screenshot = join(directory, `${request.runId}.png`);
                await writeFile(screenshot, 'fixture image');
                await writeFile(join(directory, 'environment.json'), JSON.stringify({
                  identity: process.env.IDENTITY ?? null,
                  token: process.env.HERTZBEAT_OTLP_TOKEN ?? null,
                  origin: process.env.HERTZBEAT_BROWSER_ALLOWED_ORIGINS ?? null,
                  home: process.env.HOME ?? null,
                }));
                process.stdout.write(JSON.stringify({ runId: request.runId, status: 'PASSED', durationMs: 12, screenshot }));
                """);
        properties.setWorker(worker);
        Path expiredArtifact = properties.resolveArtifacts().resolve("314/expired.png");
        Files.createDirectories(expiredArtifact.getParent());
        Files.writeString(expiredArtifact, "expired");
        Files.setLastModifiedTime(expiredArtifact, FileTime.from(Instant.now().minus(Duration.ofDays(8))));
        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                314, "http://127.0.0.1:4200/", "Account overview", 5_000, () -> false);

        assertTrue(result.passed());
        assertTrue(result.screenshotAvailable());
        assertEquals(12, result.durationMs());
        assertTrue(Files.isRegularFile(properties.resolveArtifacts().resolve("314").resolve(result.runId() + ".png")));
        assertFalse(Files.exists(expiredArtifact));
        String environment = Files.readString(properties.resolveArtifacts().resolve("314/environment.json"));
        assertTrue(environment.contains("\"identity\":null"));
        assertTrue(environment.contains("\"token\":null"));
        assertTrue(environment.contains("\"origin\":null"));
        assertTrue(environment.contains("\"home\":\"" + properties.resolveArtifacts().resolve(".runtime-home") + "\""));
    }

    @Test
    void cancelledDeferredWorkerNeverReleasesCredential() throws Exception {
        Path ready = tempDir.resolve("deferred-cancel.pid");
        Path worker = tempDir.resolve("deferred-cancel.mjs");
        Files.writeString(worker, """
                import { writeFileSync } from 'node:fs';
                import { createInterface } from 'node:readline';
                const lines = createInterface({ input: process.stdin });
                await lines[Symbol.asyncIterator]().next();
                writeFileSync('READY', String(process.pid));
                setInterval(() => {}, 1000);
                """.replace("READY", ready.toString()));
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");
        var login = BrowserInspectionLogin.deferred("https://fixture.invalid", "ai", "", "", "", "Workspace", origin -> {
            throw new AssertionError("cancelled worker cannot release credentials");
        });
        var result = new BrowserRuntimeRunner(properties).runInspection(7, "deferred-cancel", "https://fixture.invalid/login",
                java.util.List.of(BrowserInspectionStep.assertion("Synthetic")), login, null, 5_000, () -> Files.exists(ready));
        assertEquals("RUNTIME_CANCELLED", result.failureKind());
        assertEquals("COMPLETE", result.cleanupStatus());
        assertFalse(ProcessHandle.of(Long.parseLong(Files.readString(ready))).map(ProcessHandle::isAlive).orElse(false));
    }

    @Test
    void deferredLoginUsesPrivateHandshakeAfterWorkerAdmission() throws Exception {
        Path worker = tempDir.resolve("login-channel.mjs");
        Files.writeString(worker, """
                import { createInterface } from 'node:readline';
                const lines = createInterface({ input: process.stdin });
                const iterator = lines[Symbol.asyncIterator]();
                const request = JSON.parse((await iterator.next()).value);
                if ('username' in request.task.login || 'password' in request.task.login) process.exit(4);
                process.stderr.write('HB_LOGIN:' + JSON.stringify({ runId: request.runId,
                  releaseToken: request.task.login.releaseToken, origin: 'https://fixture.invalid',
                  frameOrigin: 'https://fixture.invalid' }) + '\\n');
                const response = JSON.parse((await iterator.next()).value);
                const valid = response.username === 'synthetic-user' && response.password === 'synthetic-password';
                process.stdout.write(JSON.stringify({ protocolVersion: 2, runId: request.runId, taskId: request.task.id,
                  configRevision: request.configRevision, status: valid ? 'PASSED' : 'FAILED', stage: 'COMPLETE', durationMs: 2,
                  steps: [{ index: -1, type: 'login', status: 'PASSED', durationMs: 1 }],
                  artifactStatus: 'MISSING', reportStatus: 'NOT_STARTED', cleanupStatus: 'COMPLETE', modelRequestsUsed: 0 }));
                lines.close(); process.stdin.destroy();
                """);
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");
        var releases = new java.util.concurrent.atomic.AtomicInteger();
        var login = BrowserInspectionLogin.deferred("https://fixture.invalid/login", "ai", "", "", "", "Workspace", origin -> {
            releases.incrementAndGet();
            return new BrowserInspectionLogin(origin, "synthetic-user", "synthetic-password", "", "", "", "Workspace");
        });
        var result = new BrowserRuntimeRunner(properties).runInspection(7, "login-handshake", "https://fixture.invalid/login",
                java.util.List.of(BrowserInspectionStep.assertion("Synthetic")), login, null, 5_000, () -> false);
        assertTrue(result.passed());
        assertEquals(1, releases.get());
    }

    @Test
    void dispatchesTypedInspectionWithBoundRunAndConfigurationRevision() throws Exception {
        Path worker = tempDir.resolve("typed-worker.mjs");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                import { join } from 'node:path';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                const artifactRunId = `${request.task.id}-${request.runId.replaceAll('-', '')}`;
                const screenshot = join(process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR, `${artifactRunId}.png`);
                await writeFile(screenshot, 'fixture screenshot');
                await writeFile(join(process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR, 'model-env.json'), JSON.stringify({
                  apiKey: process.env.MIDSCENE_MODEL_API_KEY ?? null, revision: request.configRevision
                }));
                process.stdout.write(JSON.stringify({ protocolVersion: 2, runId: request.runId,
                  taskId: request.task.id, configRevision: request.configRevision, status: 'PASSED',
                  failureKind: null, stage: 'COMPLETE', durationMs: 19,
                  steps: [{ index: 0, type: 'assert', status: 'PASSED', durationMs: 8, failureKind: null }],
                  artifactStatus: 'COMPLETE', reportStatus: 'FLUSHED_NO_HTML', cleanupStatus: 'COMPLETE' }));
                """);
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");
        Path modelConfig = tempDir.resolve("data/browser-runtime/model-config.json");
        Files.createDirectories(modelConfig.getParent());
        Files.writeString(modelConfig, "deliberately-invalid-fixture-config");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).runInspection(323,
                "12345678-1234-1234-1234-123456789012", "http://127.0.0.1:18765/fixture",
                java.util.List.of(BrowserInspectionStep.assertion("fixture is ready")), 5_000, () -> false);

        assertTrue(result.passed());
        assertEquals("deterministic-test", result.configRevision());
        assertEquals("COMPLETE", result.stage());
        assertEquals("FLUSHED_NO_HTML", result.reportStatus());
        assertEquals("COMPLETE", result.cleanupStatus());
        assertEquals("323-12345678123412341234123456789012", result.screenshotRunId());
        assertEquals(1, result.steps().size());
        String modelEnvironment = Files.readString(properties.resolveArtifacts().resolve("323/model-env.json"));
        assertTrue(modelEnvironment.contains("\"apiKey\":null"));
        assertTrue(modelEnvironment.contains("\"revision\":\"deterministic-test\""));
    }

    @Test
    void explicitProfileUsesFrozenConfigurationWithoutReadingLocalFallback() throws Exception {
        Path worker = tempDir.resolve("profile-worker.mjs");
        Files.writeString(worker, """
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                const matches = process.env.MIDSCENE_MODEL_NAME === 'profile-model'
                  && process.env.MIDSCENE_MODEL_API_KEY === 'synthetic-profile-key'
                  && request.configRevision === 'profile@2';
                process.stdout.write(JSON.stringify({ protocolVersion: 2, status: 'FAILED',
                  runId: request.runId, taskId: request.task.id, configRevision: request.configRevision,
                  failureKind: matches ? 'BUSINESS_ASSERTION_FAILURE' : 'MODEL_NOT_CONFIGURED',
                  stage: 'MODEL', durationMs: 1, steps: [], artifactStatus: 'MISSING',
                  reportStatus: 'NOT_STARTED', cleanupStatus: 'COMPLETE' }));
                """);
        properties.setWorker(worker);
        properties.setAdapter("midscene");
        Path fallback = tempDir.resolve("data/browser-runtime/model-config.json");
        Files.createDirectories(fallback.getParent());
        Files.writeString(fallback, "invalid-local-fallback");
        var model = new BrowserRuntimeRunner.ModelSnapshot("https://model.example/v2", "profile-model",
                "qwen3.6", "synthetic-profile-key", "profile@2");
        assertFalse(model.toString().contains("synthetic-profile-key"));
        var result = new BrowserRuntimeRunner(properties).runInspection(123,
                "12345678-1234-1234-1234-123456789012", "https://target.example",
                java.util.List.of(BrowserInspectionStep.assertion("Ready")), null, model, 5_000, () -> false);
        assertEquals("BUSINESS_ASSERTION_FAILURE", result.failureKind());
        assertEquals("profile@2", result.configRevision());
    }

    @Test
    void preservesIdentityBoundWorkerRejectionAndSafeFailureStage() throws Exception {
        Path worker = tempDir.resolve("rejected-worker.mjs");
        Files.writeString(worker, """
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                process.stdout.write(JSON.stringify({ protocolVersion: 2, status: 'REJECTED',
                  runId: request.runId, taskId: request.task.id, configRevision: request.configRevision,
                  failureKind: 'INVALID_TARGET_URL', stage: 'PRECHECK', durationMs: 0,
                  steps: [], artifactStatus: 'MISSING', reportStatus: 'NOT_STARTED',
                  cleanupStatus: 'COMPLETE', modelRequestsUsed: 0, modelRequestBudget: 0 }));
                process.exitCode = 2;
                """);
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).runInspection(323,
                "12345678-1234-1234-1234-123456789012", "https://example.test/",
                java.util.List.of(BrowserInspectionStep.assertion("fixture is ready")), 5_000, () -> false);

        assertFalse(result.passed());
        assertEquals("INVALID_TARGET_URL", result.failureKind());
        assertEquals("PRECHECK", result.stage());
        assertEquals(0, result.modelRequestsUsed());
        assertEquals(0, result.modelRequestBudget());
        assertEquals("deterministic-test", result.configRevision());
    }

    @Test
    void preservesSafeChromiumNavigationCodeWithoutRawDiagnosticText() throws Exception {
        Path worker = tempDir.resolve("rejected-worker.mjs");
        Files.writeString(worker, """
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                process.stdout.write(JSON.stringify({ protocolVersion: 2, status: 'REJECTED',
                  runId: request.runId, taskId: request.task.id, configRevision: request.configRevision,
                  failureKind: 'NAVIGATION_ERR_CONNECTION_REFUSED', stage: 'PRECHECK', durationMs: 0,
                  steps: [], artifactStatus: 'MISSING', reportStatus: 'NOT_STARTED',
                  cleanupStatus: 'COMPLETE', modelRequestsUsed: 0, modelRequestBudget: 0 }));
                process.exitCode = 2;
                """);
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).runInspection(323,
                "12345678-1234-1234-1234-123456789012", "https://example.test/",
                java.util.List.of(BrowserInspectionStep.assertion("fixture is ready")), 5_000, () -> false);

        assertFalse(result.passed());
        assertEquals("NAVIGATION_ERR_CONNECTION_REFUSED", result.failureKind());
        assertEquals("PRECHECK", result.stage());
        assertEquals(0, result.modelRequestsUsed());
        assertEquals(0, result.modelRequestBudget());
        assertEquals("deterministic-test", result.configRevision());
    }

    @Test
    void rejectsWorkerFailureWithoutMatchingIdentityAsProtocolError() throws Exception {
        Path worker = tempDir.resolve("unbound-rejected-worker.mjs");
        Files.writeString(worker, """
                process.stdout.write(JSON.stringify({ protocolVersion: 2, status: 'REJECTED',
                  failureKind: 'TARGET_NOT_ALLOWED', stage: 'PRECHECK' }));
                process.exitCode = 2;
                """);
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).runInspection(323,
                "12345678-1234-1234-1234-123456789012", "https://example.test/",
                java.util.List.of(BrowserInspectionStep.assertion("fixture is ready")), 5_000, () -> false);

        assertEquals("WORKER_PROTOCOL_ERROR", result.failureKind());
        assertEquals("RESULT", result.stage());
    }

    @Test
    void appliesDeadlineAndNoRetryWithoutRequestCountCap() throws Exception {
        Path worker = tempDir.resolve("budget-worker.mjs");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                import { join } from 'node:path';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                await writeFile(join(process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR, 'budget.json'), JSON.stringify({
                  budget: process.env.HERTZBEAT_BROWSER_MODEL_REQUEST_BUDGET,
                  timeout: process.env.MIDSCENE_MODEL_TIMEOUT,
                  retries: process.env.MIDSCENE_MODEL_RETRY_COUNT,
                  insightRetries: process.env.MIDSCENE_INSIGHT_MODEL_RETRY_COUNT,
                  planningRetries: process.env.MIDSCENE_PLANNING_MODEL_RETRY_COUNT,
                }));
                process.stdout.write(JSON.stringify({ protocolVersion: 2, runId: request.runId,
                  taskId: request.task.id, configRevision: request.configRevision, status: 'PASSED',
                  failureKind: null, stage: 'COMPLETE', durationMs: 10, steps: [],
                  artifactStatus: 'MISSING', reportStatus: 'FLUSHED_NO_HTML', cleanupStatus: 'COMPLETE',
                  modelRequestsUsed: 2, modelRequestBudget: Number(process.env.HERTZBEAT_BROWSER_MODEL_REQUEST_BUDGET) }));
                """);
        properties.setWorker(worker);
        properties.setAdapter("midscene");
        Path modelConfig = tempDir.resolve("data/browser-runtime/model-config.json");
        Files.createDirectories(modelConfig.getParent());
        Files.writeString(modelConfig, """
                {"baseUrl":"https://model.fixture.invalid/v1","modelName":"fixture",
                 "modelFamily":"openai","apiKey":"isolated-test-key","revision":"fixture-r1"}
                """);

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).runInspection(322,
                "12345678-1234-1234-1234-123456789012", "https://fixture.example/",
                java.util.List.of(BrowserInspectionStep.assertion("fixture is ready")), 6_000, () -> false);

        assertTrue(result.passed());
        assertEquals(2, result.modelRequestsUsed());
        assertEquals(0, result.modelRequestBudget());
        String budget = Files.readString(properties.resolveArtifacts().resolve("322/budget.json"));
        assertTrue(budget.contains("\"budget\":\"0\""));
        assertTrue(budget.contains("\"timeout\":\"5000\""));
        assertTrue(budget.contains("\"retries\":\"0\""));
        assertTrue(budget.contains("\"insightRetries\":\"0\""));
        assertTrue(budget.contains("\"planningRetries\":\"0\""));
    }

    @Test
    void reportsMissingModelConfigurationWithoutStartingTheWorker() throws Exception {
        Path worker = tempDir.resolve("worker.mjs");
        Files.writeString(worker, "throw new Error('must not start');");
        properties.setWorker(worker);
        properties.setAdapter("midscene");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                316, "https://example.test/", "Account overview", 5_000, () -> false);

        assertFalse(result.passed());
        assertEquals("MODEL_NOT_CONFIGURED", result.failureKind());
    }

    @Test
    void passesEndpointAndKeyFromOneAtomicConfigurationSnapshotToWorker() throws Exception {
        Path worker = tempDir.resolve("snapshot-worker.mjs");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                import { join } from 'node:path';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                await writeFile(join(process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR, 'model-environment.json'),
                  JSON.stringify({ endpoint: process.env.MIDSCENE_MODEL_BASE_URL,
                    model: process.env.MIDSCENE_MODEL_NAME, key: process.env.MIDSCENE_MODEL_API_KEY }));
                process.stdout.write(JSON.stringify({ runId: request.runId, status: 'PASSED', durationMs: 1 }));
                """);
        properties.setWorker(worker);
        properties.setAdapter("midscene");
        Path modelDirectory = tempDir.resolve("data/browser-runtime");
        Files.createDirectories(modelDirectory);
        Files.writeString(modelDirectory.resolve("model-config.json"), """
                {"baseUrl":"https://model-a.example/v1","modelName":"model-a","modelFamily":"family-a",
                 "apiKey":"fixture-key-a"}
                """);

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                319, "https://example.test/", "fixture-only assertion", 5_000, () -> false);

        assertTrue(result.passed());
        String observed = Files.readString(properties.resolveArtifacts().resolve("319/model-environment.json"));
        assertTrue(observed.contains("\"endpoint\":\"https://model-a.example/v1\""));
        assertTrue(observed.contains("\"model\":\"model-a\""));
        assertTrue(observed.contains("\"key\":\"fixture-key-a\""));
    }

    @Test
    void dispatchesConfiguredLoopbackWithoutResolverOverrides() throws Exception {
        Path worker = tempDir.resolve("worker.mjs");
        Files.writeString(worker, """
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                if (process.env.HERTZBEAT_BROWSER_DNS_SERVER || process.env.HERTZBEAT_BROWSER_ALLOWED_CIDRS) process.exit(3);
                const request = JSON.parse(input);
                process.stdout.write(JSON.stringify({ runId: request.runId, status: 'PASSED', durationMs: 4 }));
                """);
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                318, "http://127.0.0.1:18765/fixture", "Fixture health panel", 5_000, () -> false);

        assertTrue(result.passed());
        assertEquals("DETERMINISTIC_TEST", result.executionMode());
    }

    @Test
    void rejectsNonHttpSchemeWithoutStartingWorker() throws Exception {
        Path worker = tempDir.resolve("worker.mjs");
        Files.writeString(worker, "throw new Error('worker must not start');");
        properties.setWorker(worker);
        properties.setAdapter("deterministic-test");

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).runInspection(
                320, "12345678-1234-1234-1234-123456789012", "file:///tmp/private",
                java.util.List.of(BrowserInspectionStep.assertion("heading")), 5_000, () -> false);

        assertFalse(result.passed());
        assertEquals("INVALID_TARGET_URL", result.failureKind());
        assertEquals("DETERMINISTIC_TEST", result.executionMode());
        assertFalse(result.screenshotAvailable());
    }

    @Test
    void normalizesBareHostnameToHttpsBeforeWorkerDispatch() throws Exception {
        Path worker = tempDir.resolve("normalized-url-worker.mjs");
        Path observed = tempDir.resolve("normalized-url.json");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                await writeFile('OBSERVED_PATH', request.task.url);
                process.stdout.write(JSON.stringify({ runId: request.runId, status: 'PASSED', durationMs: 2 }));
                """.replace("OBSERVED_PATH", observed.toString().replace("\\", "\\\\").replace("'", "\\'")));
        properties.setWorker(worker);
        properties.setAdapter("midscene");
        Path modelDirectory = tempDir.resolve("data/browser-runtime");
        Files.createDirectories(modelDirectory);
        Files.writeString(modelDirectory.resolve("model-config.json"), """
                {"baseUrl":"https://model.example/v1","modelName":"test","modelFamily":"openai",
                 "apiKey":"test-key"}
                """);

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                321, "www.baidu.com", "search box", 5_000, () -> false);

        assertTrue(result.passed());
        assertEquals("https://www.baidu.com", Files.readString(observed));
        assertEquals("REAL_MODEL", result.executionMode());
    }

    @Test
    void reportsNonSecretRuntimeReadinessWithoutParsingModelSnapshot() throws Exception {
        Path worker = tempDir.resolve("worker.mjs");
        Files.writeString(worker, "");
        properties.setWorker(worker);
        properties.setNode(Path.of(System.getProperty("java.home"), "bin", "java").toString());
        Path modelSnapshot = tempDir.resolve("data/browser-runtime/model-config.json");
        Files.createDirectories(modelSnapshot.getParent());
        Files.writeString(modelSnapshot, "not parsed by readiness diagnostics");

        BrowserRuntimeRunner.RuntimeStatus status = new BrowserRuntimeRunner(properties)
                .runtimeStatus("main-default-collector");

        assertEquals("main-default-collector", status.collectorIdentity());
        assertEquals("fixture", status.adapter());
        assertTrue(status.enabled());
        assertTrue(status.workerPresent());
        assertTrue(status.nodeAvailable());
        assertTrue(status.modelSnapshotPresent());
    }

    @Test
    void deletesRemoteScreenshotAfterTransfer() throws Exception {
        BrowserRuntimeRunner runner = new BrowserRuntimeRunner(properties);
        String runId = "317-0123456789abcdef0123456789abcdef";
        Path screenshot = properties.resolveArtifacts().resolve("317").resolve(runId + ".png");
        Files.createDirectories(screenshot.getParent());
        Files.writeString(screenshot, "fixture image");

        runner.deleteScreenshot(317, runId);

        assertFalse(Files.exists(screenshot));
        assertNull(runner.readScreenshot(317, "../secret"));
    }

    @Test
    void cancelsWorkerWithinDeadlineWithoutLeakingProcess() throws Exception {
        Path worker = tempDir.resolve("slow-worker.mjs");
        Path workerPid = tempDir.resolve("worker.pid");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                await writeFile('WORKER_PID_PATH', String(process.pid));
                await new Promise(resolve => setTimeout(resolve, 30000));
                """.replace("WORKER_PID_PATH", workerPid.toString().replace("\\", "\\\\").replace("'", "\\'")));
        properties.setWorker(worker);
        AtomicLong started = new AtomicLong();
        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                315, "http://127.0.0.1/", "Account overview", 30_000,
                () -> started.updateAndGet(previous -> previous == 0 ? System.nanoTime() : previous)
                        != 0 && System.nanoTime() - started.get() > Duration.ofMillis(500).toNanos());

        assertFalse(result.passed());
        assertEquals("RUNTIME_FAILURE", result.failureKind());
        assertTrue(result.durationMs() < 3_000);
        long workerProcessId = Long.parseLong(Files.readString(workerPid));
        assertTrue(ProcessHandle.of(workerProcessId).map(process -> waitForExit(process, 2)).orElse(true));
    }

    @Test
    void disabledRunnerReportsSpecificReadinessFailure() {
        properties.setEnabled(false);
        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                316, "http://127.0.0.1/", "Fixture", 1000, () -> false);

        assertEquals("RUNTIME_DISABLED", result.failureKind());
        assertEquals("UNAVAILABLE", result.executionMode());
    }

    @Test
    void missingWorkerReportsSpecificReadinessFailure() {
        properties.setWorker(tempDir.resolve("missing-worker.mjs"));
        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                316, "http://127.0.0.1/", "Fixture", 1000, () -> false);

        assertEquals("WORKER_MISSING", result.failureKind());
    }

    @Test
    void missingNodeReportsSpecificReadinessFailure() throws Exception {
        Path worker = tempDir.resolve("worker.mjs");
        Files.writeString(worker, "");
        properties.setWorker(worker);
        properties.setNode(tempDir.resolve("missing-node").toString());
        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                316, "http://127.0.0.1/", "Fixture", 1000, () -> false);

        assertEquals("NODE_MISSING", result.failureKind());
    }

    @Test
    void sendsEachNonEmptyExpectationLineAsAnIndependentAssertionStep() throws Exception {
        Path worker = tempDir.resolve("steps-worker.mjs");
        Path observed = tempDir.resolve("steps.json");
        Files.writeString(worker, """
                import { writeFile } from 'node:fs/promises';
                let input = '';
                for await (const chunk of process.stdin) input += chunk;
                const request = JSON.parse(input);
                await writeFile('OBSERVED_PATH', JSON.stringify(request.task.steps));
                process.stdout.write(JSON.stringify({ runId: request.runId, status: 'PASSED', durationMs: 3 }));
                """.replace("OBSERVED_PATH", observed.toString().replace("\\", "\\\\").replace("'", "\\'")));
        properties.setWorker(worker);

        BrowserVisualResult result = new BrowserRuntimeRunner(properties).run(
                320, "http://127.0.0.1/fixture", "Heading is visible\nWelcome text is visible", 5_000, () -> false);

        assertTrue(result.passed());
        var steps = JsonParser.parseString(Files.readString(observed)).getAsJsonArray();
        assertEquals(2, steps.size());
        assertEquals("Heading is visible", steps.get(0).getAsJsonObject().get("expectation").getAsString());
        assertEquals("Welcome text is visible", steps.get(1).getAsJsonObject().get("expectation").getAsString());
    }

    private static boolean waitForExit(ProcessHandle process, int timeoutSeconds) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        while (process.isAlive() && System.nanoTime() < deadline) {
            try {
                Thread.sleep(25);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return !process.isAlive();
    }
}
