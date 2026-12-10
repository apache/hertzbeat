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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class BrowserFlowDomainTest {
    // Manager derives the Direct root from the SHA-256 of the canonical fixture origin, http://127.0.0.1:80.
    static final String DIRECT_ROOT = "direct-recording:v1:e79d0b65276c07c71c85449933f964fb160753a704d54eada6f7bd682b7b27da";
    private static final String LEASE = "11111111-1111-4111-8111-111111111111";
    private static final String CONTEXT = "22222222-2222-4222-8222-222222222222";
    private static final String INTENT = "33333333-3333-4333-8333-333333333333";
    private static final BrowserDomainReply.Epoch EPOCH = new BrowserDomainReply.Epoch(CONTEXT, "9223372036854775807", "1");
    @TempDir Path directory;
    private long deadline;

    @Test
    void reportsTheMissingNamespaceBeforeOpeningAnOwnedBrowser() {
        deadline = System.currentTimeMillis() + 30_000;
        var bootstrap = new BrowserDomainBootstrap(binding(), 1, UUID.randomUUID().toString(),
                List.of("https://example.test:443"), EPOCH);
        var runner = new BrowserRuntimeRunner(new BrowserRuntimeProperties());
        assertEquals("BROWSER_EGRESS_REQUIRED", assertThrows(IllegalArgumentException.class,
                () -> runner.openFlow("https://example.test/", deadline, bootstrap)).getMessage());
    }

    @Test
    void privatePolicyCommandsCannotBeGrantedThroughThePublicWorkspaceAction() {
        for (String action : List.of("domainPending", "domainApply", "domainReset", "reattachRecording")) {
            assertEquals("INVALID_WORKSPACE_COMMAND", assertThrows(IllegalArgumentException.class,
                    () -> new BrowserWorkspaceCommand("public-input", action, null)).getMessage());
        }
    }

    @Test
    void successfulProtectedRecordNegotiatesContinuationPrivately() throws Exception {
        try (var process = open("target-screenshot-reattach", 30_000)) {
            assertFalse(process.canReattachRecording());
            hold(process);
            assertFalse(process.canReattachRecording());
            var recorded = process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            assertNull(recorded.error());
            assertFalse(new com.google.gson.Gson().toJsonTree(recorded).getAsJsonObject().has("recordingReattachSupported"));
            assertTrue(process.canReattachRecording());
            assertEquals(deadline - 1, process.reattachRecording());
            assertEquals(0L, process.page(binding(), new BrowserPageCommand("new", "view", null, null)).reply().inputSequence());
        }
    }

    @Test
    void reattachmentAfterDomainRebindRotatesTheObservedLeaseAndResetsInputSequence() throws Exception {
        try (var process = open("target-screenshot-reattach", 30_000)) {
            hold(process);
            process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            var view = new BrowserPageCommand("view", "view", null, null);
            String oldLease = process.page(binding(), view).reply().frame().leaseId();
            var oldInput = blur(oldLease);
            assertEquals(1L, process.page(binding(), oldInput).reply().inputSequence());
            assertEquals("APPLIED", reset(process, binding(), 2).status());
            assertFalse(process.canReattachRecording());
            var replacement = new BrowserDomainReply.Binding(LEASE, UUID.randomUUID().toString(), deadline);
            var policy = new BrowserTargetPolicy(new BrowserTargetPolicy.Binding("fixture", "", DIRECT_ROOT, "direct-recording",
                    "zone", CONTEXT, "1", deadline), List.of());
            assertEquals("APPLIED", process.domainApply(replacement, 3, UUID.randomUUID().toString(), null,
                    List.of("http://127.0.0.1:80"), EPOCH, policy, null, List.of()).status());
            assertTrue(process.canReattachRecording());
            assertEquals(deadline - 1, process.reattachRecording());
            assertEquals("WORKSPACE_STALE_FRAME", process.page(replacement, oldInput).reply().error());
            assertNull(process.workspace(new BrowserWorkspaceCommand("resume-take", "take", null)).error());
            var first = process.page(replacement, view).reply();
            assertNotEquals(oldLease, first.frame().leaseId());
            assertEquals(0L, first.inputSequence());
            assertEquals("WORKSPACE_STALE_FRAME", process.page(replacement, oldInput).reply().error());
            assertEquals(1L, process.page(replacement, blur(first.frame().leaseId())).reply().inputSequence());
            assertEquals(1L, process.page(replacement, view).reply().inputSequence());
            assertTrue(process.canReattachRecording());
        }
    }

    private static BrowserPageCommand blur(String lease) {
        var input = tools.jackson.databind.json.JsonMapper.builder().build().createObjectNode();
        input.put("type", "blur").put("leaseId", lease).put("sequence", 1);
        return new BrowserPageCommand(UUID.randomUUID().toString(), "interact", null, new BrowserPageCommand.Interaction(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"omit", "false", "string", "number", "errored"})
    void onlyLiteralTrueOnSuccessfulRecordOptsIntoReattachment(String advertisement) throws Exception {
        try (var process = open("target-screenshot-reattach", 30_000)) {
            hold(process);
            process.workspace(new BrowserWorkspaceCommand("first", "record", null));
            assertTrue(process.canReattachRecording());
            var next = process.workspace(new BrowserWorkspaceCommand(advertisement, "record", null));
            assertEquals("errored".equals(advertisement) ? "WORKSPACE_RECORDING_UNSUPPORTED" : null, next.error());
            assertFalse(process.canReattachRecording());
            assertEquals("WORKSPACE_HUMAN_CONTROL_REQUIRED", assertThrows(IllegalArgumentException.class, process::reattachRecording).getMessage());
            var recovered = process.transferWorkspaceIfDesktopIdle(true);
            assertNull(recovered.error());
            assertEquals("Next", recovered.steps().getFirst().target());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"target-reattach", "legacy-screenshot-reattach"})
    void anotherTransportCannotNegotiatePageRecordingReattachment(String mode) throws Exception {
        try (var process = open(mode, 30_000, false)) {
            hold(process);
            assertNull(process.workspace(new BrowserWorkspaceCommand("record", "record", null)).error());
            assertFalse(process.canReattachRecording());
        }
    }

    @Test
    void busyKeepsTheNegotiatedRecorderWhileStopReleaseAndRecordingFailuresRetireIt() throws Exception {
        try (var process = open("target-screenshot-reattach", 30_000)) {
            hold(process);
            process.workspace(new BrowserWorkspaceCommand("start", "record", null));
            for (String action : List.of("stop", "frame")) {
                assertEquals("WORKSPACE_BUSY", process.workspace(new BrowserWorkspaceCommand("busy-envelope", action, null)).recordingError());
                assertTrue(process.canReattachRecording());
                assertEquals("WORKSPACE_BUSY", process.workspace(new BrowserWorkspaceCommand("busy", action, null)).error());
                assertTrue(process.canReattachRecording());
            }
            process.workspace(new BrowserWorkspaceCommand("stop", "stop", null));
            assertFalse(process.canReattachRecording());
            process.workspace(new BrowserWorkspaceCommand("start-again", "record", null));
            assertTrue(process.canReattachRecording());
            assertEquals("WORKSPACE_FRAME_UNAVAILABLE", process.workspace(new BrowserWorkspaceCommand("failed-frame", "frame", null)).error());
            assertFalse(process.canReattachRecording());
            process.workspace(new BrowserWorkspaceCommand("new-record", "record", null));
            process.workspace(new BrowserWorkspaceCommand("release", "release", null));
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            assertFalse(process.canReattachRecording());
            process.workspace(new BrowserWorkspaceCommand("new-generation", "record", null));
            assertTrue(process.canReattachRecording());
            process.close();
            assertFalse(process.canReattachRecording());
            assertTrue(process.cleaned());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"missing", "negative", "coerced", "null", "wrong-id", "wrong-kind", "past", "root", "ttl",
            "fraction", "text-expiry", "steps", "image", "interaction", "error", "eof", "timeout", "late"})
    void unconfirmedReattachmentClosesTheWorker(String response) throws Exception {
        try (var process = open("target-screenshot-reattach", "ttl".equals(response) ? 600_000 : 30_000)) {
            hold(process);
            process.workspace(new BrowserWorkspaceCommand(response, "record", null));
            assertTrue(process.canReattachRecording());
            assertEquals("WORKSPACE_ACTION_UNCONFIRMED", assertThrows(IllegalArgumentException.class, process::reattachRecording).getMessage());
            assertFalse(process.canReattachRecording());
            assertTrue(process.cleaned());
        }
    }

    @Test
    void interruptedReattachmentCleansTheWorkerAndPreservesInterruption() throws Exception {
        try (var process = open("target-screenshot-reattach", 30_000)) {
            hold(process);
            process.workspace(new BrowserWorkspaceCommand("timeout", "record", null));
            Thread.currentThread().interrupt();
            try {
                assertEquals("WORKSPACE_ACTION_UNCONFIRMED", assertThrows(IllegalArgumentException.class, process::reattachRecording).getMessage());
                assertTrue(Thread.currentThread().isInterrupted());
            } finally {
                Thread.interrupted();
            }
            assertTrue(process.cleaned());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"reused-lease", "stale-cursor"})
    void firstRotatedViewRequiresNewLeaseAndZeroCursorEvenAfterTake(String response) throws Exception {
        try (var process = open("target-screenshot-reattach", 30_000)) {
            hold(process);
            process.workspace(new BrowserWorkspaceCommand(response, "record", null));
            var view = new BrowserPageCommand("view", "view", null, null);
            assertNull(process.page(binding(), view).reply().error());
            process.reattachRecording();
            process.workspace(new BrowserWorkspaceCommand("resume-take", "take", null));
            assertEquals("WORKSPACE_ACTION_UNCONFIRMED", assertThrows(IllegalArgumentException.class, () -> process.page(binding(), view)).getMessage());
            assertTrue(process.cleaned());
        }
    }

    @Test
    void bootstrapCopiesTheApprovedOriginSnapshotWithoutTargetPathsOrImplicitBaseAllow() {
        deadline = System.currentTimeMillis() + 30_000;
        var origins = new java.util.ArrayList<>(List.of("https://example.test:443"));
        var bootstrap = new BrowserDomainBootstrap(binding(), 1, UUID.randomUUID().toString(), origins, EPOCH);
        origins.clear();
        bootstrap.requireTarget("HTTPS://EXAMPLE.TEST/path?code=synthetic", deadline);
        assertEquals(List.of("https://example.test:443"), bootstrap.allowlist());
        assertTrue(bootstrap.command().has("intentId"));
        assertTrue(bootstrap.command().get("intentId").isJsonNull());
        assertFalse(bootstrap.command().toString().contains("synthetic"));
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> bootstrap.requireTarget("https://other.example.test/", deadline)).getMessage());
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> bootstrap.requireTarget("https://example.test:8443/", deadline)).getMessage());
    }

    @Test
    void protectedScreenshotUsesTheBootstrapBindingWithoutDesktop() throws Exception {
        try (var process = open("target-screenshot", 30_000)) {
            hold(process);
            org.junit.jupiter.api.Assertions.assertNull(process.desktopView("/desktop"));
            assertEquals("WORKSPACE_TRANSPORT_MISMATCH", process.workspace(new BrowserWorkspaceCommand("old-tap", "tap", "Next")).error());
            assertEquals(binding(), pending(process, binding()).binding());
            var foreign = new BrowserDomainReply.Binding(UUID.randomUUID().toString(), CONTEXT, deadline);
            assertEquals("DOMAIN_STALE", assertThrows(IllegalArgumentException.class, () -> pending(process, foreign)).getMessage());
            assertFalse(process.available());
            assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class, process::domainCapability).getMessage());
        }
    }

    @Test
    void pageCannotUpgradeLegacyModesOrAcceptDesktopMetadataOnTheScreenshotTransport() throws Exception {
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class, () -> open("legacy-screenshot", 30_000)).getMessage());
        try (var process = open("legacy-screenshot", 30_000, false)) {
            hold(process);
            assertEquals("WORKSPACE_TRANSPORT_MISMATCH", process.page(binding(), new BrowserPageCommand("p", "view", null, null)).reply().error());
        }
        try (var process = open("target-screenshot-desktop", 30_000)) {
            assertEquals("WORKSPACE_ACTION_UNCONFIRMED", assertThrows(IllegalArgumentException.class, () -> hold(process)).getMessage());
            assertFalse(process.available());
        }
    }

    @Test
    void protectedScreenshotRequiresManualOpenAndPinsTheAcknowledgedNetworkFingerprint() throws Exception {
        try (var process = open("target-screenshot-realm-change", 30_000)) {
            var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"open\",\"steps\":[]}").getAsJsonObject();
            assertEquals("WORKSPACE_MANUAL_ONLY", assertThrows(IllegalArgumentException.class,
                    () -> process.execute(task, null, null, null, 2000, () -> false)).getMessage());
            hold(process);
            assertEquals("DOMAIN_STALE", assertThrows(IllegalArgumentException.class, () -> pending(process, binding())).getMessage());
            assertFalse(process.available());
        }
    }

    @Test
    void expiredScreenshotControlCannotBeRenewedByPollingThePage() throws Exception {
        try (var process = open("target-screenshot-short-lease", 30_000)) {
            hold(process);
            long expiry = process.workspace(new BrowserWorkspaceCommand("retake", "take", null)).leaseExpiresAt();
            Thread.sleep(Math.max(1, expiry - System.currentTimeMillis() + 1));
            var result = process.page(binding(), new BrowserPageCommand("poll", "view", null, null));
            assertEquals("WORKSPACE_HUMAN_CONTROL_REQUIRED", result.reply().error());
            org.junit.jupiter.api.Assertions.assertNull(result.leaseExpiresAt());
            assertEquals("BROWSER_FLOW_CLOSED", assertThrows(IllegalArgumentException.class,
                    () -> process.workspace(new BrowserWorkspaceCommand("checkpoint", "frame", null))).getMessage());
            assertFalse(process.available());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"interact", "view"})
    void rejectsContradictoryInputReceiptsAndReconnectCursorsOnTheHeldLease(String badReply) throws Exception {
        try (var process = open("target-screenshot-cursor", 30_000)) {
            hold(process);
            var initial = process.page(binding(), new BrowserPageCommand("first", "view", null, null)).reply();
            assertEquals(0L, initial.inputSequence());
            var fields = tools.jackson.databind.json.JsonMapper.builder().build().readTree(
                    "{\"type\":\"blur\",\"sequence\":1,\"leaseId\":\"" + initial.frame().leaseId() + "\"}");
            var input = new BrowserPageCommand(badReply, "interact", null, new BrowserPageCommand.Interaction(fields));
            BrowserPageCommand suspect;
            if ("view".equals(badReply)) {
                assertNull(process.page(binding(), input).reply().error());
                suspect = new BrowserPageCommand("reconnect", "view", null, null);
            } else {
                suspect = input;
            }
            assertEquals("WORKSPACE_ACTION_UNCONFIRMED", assertThrows(IllegalArgumentException.class,
                    () -> process.page(binding(), suspect)).getMessage());
            assertFalse(process.available());
        }
    }

    @Test
    void passedOpenRequiresTheExactPrivateBootstrapAcknowledgement() throws Exception {
        for (String mutation : List.of("bootstrap-missing", "bootstrap-nonce", "bootstrap-unverified", "bootstrap-binding",
                "bootstrap-oversize", "bootstrap-synced", "bootstrap-stale")) {
            try (var process = open(mutation, 30_000)) {
                assertThrows(IllegalArgumentException.class, () -> hold(process), mutation);
                assertFalse(process.available(), mutation);
            }
        }
    }

    @Test
    void identifiesRootDnsFailureBeforeTheBrowserIsAdmitted() throws Exception {
        try (var process = open("target-root-dns-failure", 30_000)) {
            assertEquals("BROWSER_TARGET_DNS_UNRESOLVED", assertThrows(IllegalArgumentException.class,
                    () -> hold(process)).getMessage());
            assertFalse(process.available());
            org.junit.jupiter.api.Assertions.assertNull(process.rootAdmission());
        }
    }

    @Test
    void operatorModeCannotUpgradeLegacyScopeWithoutTrustedBootstrap() throws Exception {
        try (var process = open("", 30_000, false)) {
            hold(process);
            assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
            assertTrue(process.available());
        }
    }

    @Test
    void canonicalOriginsExcludeTargetUrlsAndNormalizeOnlyHostIdentityWithoutDns() {
        assertEquals("https://example.test:443", BrowserDomainReply.canonicalOrigin("https://example.test:443"));
        assertEquals("https://example.test:443", BrowserDomainReply.canonicalOrigin("https://example.test.:443"));
        assertEquals("http://[2001:db8:0:0:0:0:0:1]:80", BrowserDomainReply.canonicalOrigin("http://[2001:db8::1]:80"));
        for (String origin : List.of("https://example.test", "https://example.test:443/", "https://user@example.test:443",
                "https://example.test:443/path", "https://example.test:443?code=private", "https://example.test:443#token",
                "http://127.1:80", "http://127.0.0.1.:80", "http://0177.0.0.1:80", "http://0x7f000001:80", "https://EXAMPLE.test:443",
                "https://example.test:0443", "https://example.test:65536", "http://[fe80::1%25local]:80")) {
            assertEquals("DOMAIN_INVALID", assertThrows(IllegalArgumentException.class,
                    () -> BrowserDomainReply.canonicalOrigin(origin)).getMessage());
        }
    }

    @Test
    void onlyAnAlreadyAdmittedManualHumanLeaseCanUseThePrivateChannel() throws Exception {
        try (var process = open("", 30_000)) {
            assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
            assertTrue(process.available());
        }
        try (var process = open("", 30_000)) {
            var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"open\",\"manualOnly\":true,\"steps\":[]}").getAsJsonObject();
            process.execute(task, null, null, null, 2000, () -> false);
            assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
        }
    }

    @Test
    void nativeAcknowledgementsBindExactEpochAndGenerationWithoutReplayingRecordedSteps() throws Exception {
        try (var process = open("", 30_000)) {
            hold(process);
            var first = pending(process, binding());
            assertEquals("VERIFIED", first.capability().status());
            assertEquals("https://example.test:443", first.intents().getFirst().origin());
            process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            var confirmed = process.workspace(new BrowserWorkspaceCommand("stop", "stop", null)).steps();
            String nonce = UUID.randomUUID().toString();
            assertEquals("APPLIED", apply(process, binding(), 2, nonce).status());
            assertEquals("APPLIED", apply(process, binding(), 2, nonce).status());
            assertEquals("APPLIED", reset(process, binding(), 3).status());
            assertEquals("APPLIED", process.domainApply(binding(), 4, UUID.randomUUID().toString(), null,
                    List.of("https://example.test:443"), EPOCH).status());
            assertEquals("Next", confirmed.getFirst().target());
            process.workspace(new BrowserWorkspaceCommand("release", "release", null));
            process.workspace(new BrowserWorkspaceCommand("retake", "take", null));
            var replacement = new BrowserDomainReply.Binding(LEASE, UUID.randomUUID().toString(), deadline);
            assertEquals("VERIFIED", pending(process, replacement).capability().status());
            assertEquals("APPLIED", apply(process, replacement, 5, UUID.randomUUID().toString()).status());
        }
    }

    @Test
    void malformedOrStaleAcknowledgementsCloseAuthorizationButCannotOverwriteConfirmedSteps() throws Exception {
        for (String mutation : List.of("nonce", "seq", "epoch", "binding", "generation", "network", "extra", "steps", "error")) {
            try (var process = open(mutation, 30_000)) {
                hold(process);
                pending(process, binding());
                process.workspace(new BrowserWorkspaceCommand("stop", "stop", null));
                var confirmed = List.of(new BrowserWorkspaceReply.Step("tap", "Previously confirmed"));
                assertThrows(IllegalArgumentException.class, () -> apply(process, binding(), 2, UUID.randomUUID().toString()), mutation);
                assertFalse(process.available(), mutation);
                assertEquals("Previously confirmed", confirmed.getFirst().target());
            }
        }
    }

    @Test
    void staleBindingsAndReusedSequencesCannotAcquireAnotherOwnerGeneration() throws Exception {
        try (var process = open("", 30_000)) {
            hold(process);
            pending(process, binding());
            reset(process, binding(), 2);
            var foreign = new BrowserDomainReply.Binding(LEASE, UUID.randomUUID().toString(), deadline);
            assertEquals("DOMAIN_STALE", assertThrows(IllegalArgumentException.class, () -> pending(process, foreign)).getMessage());
            assertFalse(process.available());
        }
        try (var process = open("", 30_000)) {
            hold(process);
            pending(process, binding());
            apply(process, binding(), 2, UUID.randomUUID().toString());
            assertEquals("DOMAIN_STALE", assertThrows(IllegalArgumentException.class,
                    () -> apply(process, binding(), 2, UUID.randomUUID().toString())).getMessage());
            assertFalse(process.available());
        }
    }

    @Test
    void missingCapabilityNeverBecomesVerifiedAndTimeoutNeverRenewsTheRootDeadline() throws Exception {
        try (var process = open("unverified", 30_000)) {
            hold(process);
            assertEquals("DOMAIN_STALE", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
            assertFalse(process.available());
        }
        try (var process = open("timeout", 1800)) {
            hold(process);
            pending(process, binding());
            assertEquals("DOMAIN_APPLY_FAILED", assertThrows(IllegalArgumentException.class,
                    () -> apply(process, binding(), 2, UUID.randomUUID().toString())).getMessage());
            assertFalse(process.available());
            assertTrue(System.currentTimeMillis() < deadline + 1500);
        }
    }

    @Test
    void slowPolicyAcknowledgementsRetainTheHumanLeaseWithinTheOriginalRootDeadline() throws Exception {
        try (var process = open("slow", 30_000)) {
            hold(process);
            pending(process, binding());
            var confirmed = process.workspace(new BrowserWorkspaceCommand("stop", "stop", null)).steps();
            var desktop = process.desktopView("/same-origin-desktop");
            long started = System.nanoTime();
            assertEquals("APPLIED", apply(process, binding(), 2, UUID.randomUUID().toString()).status());
            assertTrue(java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started) >= 4200);
            started = System.nanoTime();
            assertEquals("APPLIED", reset(process, binding(), 3).status());
            assertTrue(java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started) >= 4200);
            assertEquals(desktop, process.desktopView("/same-origin-desktop"));
            assertTrue(process.available());
            assertEquals("Next", confirmed.getFirst().target());
        }
    }

    @Test
    void rootDeadlineClosesScopeBeforeLatePolicyAcknowledgement() throws Exception {
        try (var process = open("slow", 1800)) {
            hold(process);
            pending(process, binding());
            assertEquals("DOMAIN_APPLY_FAILED", assertThrows(IllegalArgumentException.class,
                    () -> apply(process, binding(), 2, UUID.randomUUID().toString())).getMessage());
            assertFalse(process.available());
            assertTrue(System.currentTimeMillis() < deadline + 1500);
        }
    }

    @Test
    void validatedCancellationReceiptsKeepTheHeldScopeAndConfirmedPrefix() throws Exception {
        for (String status : List.of("SYNCED", "STALE_INTENT")) {
            for (String reason : List.of("back", "closed-popup", "expiry")) {
                try (var process = open(("SYNCED".equals(status) ? "synced-" : "stale-") + reason, 30_000)) {
                    hold(process);
                    pending(process, binding());
                    var confirmed = process.workspace(new BrowserWorkspaceCommand("stop", "stop", null)).steps();
                    var desktop = process.desktopView("/same-origin-desktop");
                    assertEquals(status, apply(process, binding(), 2, UUID.randomUUID().toString()).status());
                    assertTrue(process.available());
                    assertEquals(desktop, process.desktopView("/same-origin-desktop"));
                    assertEquals("Next", confirmed.getFirst().target());
                    assertEquals("Next", process.workspace(new BrowserWorkspaceCommand("still-held", "stop", null)).steps().getFirst().target());
                }
            }
        }
    }

    @Test
    void cancellationReceiptsRequireExactAuthorityAndNonNullContinuationIntent() throws Exception {
        for (String mutation : List.of("synced-nonce", "synced-epoch", "stale-generation", "stale-binding", "stale-network")) {
            try (var process = open(mutation, 30_000)) {
                hold(process);
                pending(process, binding());
                assertThrows(IllegalArgumentException.class, () -> apply(process, binding(), 2, UUID.randomUUID().toString()));
                assertFalse(process.available());
            }
        }
        for (boolean reset : List.of(false, true)) {
            try (var process = open("synced-back", 30_000)) {
                hold(process);
                pending(process, binding());
                assertThrows(IllegalArgumentException.class, () -> {
                    if (reset) reset(process, binding(), 2);
                    else process.domainApply(binding(), 2, UUID.randomUUID().toString(), null, List.of("https://example.test:443"), EPOCH);
                });
                assertFalse(process.available());
            }
        }
    }

    @Test
    void expiredPendingMetadataDoesNotCloseAnOtherwiseCurrentOwnerScope() throws Exception {
        try (var process = open("pending-expired", 30_000)) {
            hold(process);
            var desktop = process.desktopView("/same-origin-desktop");
            assertTrue(pending(process, binding()).intents().isEmpty());
            assertTrue(process.available());
            assertEquals(desktop, process.desktopView("/same-origin-desktop"));
        }
    }

    @Test
    void lateCancellationReceiptsStillFailClosedAtTheOriginalRootDeadline() throws Exception {
        try (var process = open("late-cancellation", 1800)) {
            hold(process);
            pending(process, binding());
            assertEquals("DOMAIN_APPLY_FAILED", assertThrows(IllegalArgumentException.class,
                    () -> apply(process, binding(), 2, UUID.randomUUID().toString())).getMessage());
            assertFalse(process.available());
            assertTrue(System.currentTimeMillis() < deadline + 1500);
        }
    }

    @Test
    void targetPendingAcceptsValidatedReplyBeyondTheLegacyFourSecondBudget() throws Exception {
        try (var process = open("target-slow-pending", 30_000)) {
            hold(process);
            assertEquals("VERIFIED", pending(process, binding()).capability().status());
            assertTrue(process.available());
        }
    }

    @Test
    void legacyPendingRetainsItsFourSecondLimit() throws Exception {
        try (var process = open("slow-pending", 30_000)) {
            hold(process);
            assertEquals("DOMAIN_APPLY_FAILED", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
            assertFalse(process.available());
        }
    }

    @Test
    void targetPendingRootExpiryClosesScopeAndLateReplyCannotBeReused() throws Exception {
        try (var process = open("target-slow-pending", 1800)) {
            hold(process);
            assertEquals("DOMAIN_APPLY_FAILED", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
            assertFalse(process.available());
            assertTrue(System.currentTimeMillis() < deadline + 1500);
            assertEquals("DOMAIN_CLOSED", assertThrows(IllegalArgumentException.class,
                    () -> pending(process, binding())).getMessage());
        }
    }

    @Test
    void delayedTargetReplyStillRequiresExactCorrelation() throws Exception {
        try (var process = open("target-slow-pending-wrong-id", 30_000)) {
            hold(process);
            assertThrows(IllegalArgumentException.class, () -> pending(process, binding()));
            assertFalse(process.available());
        }
    }

    @ParameterizedTest
    @CsvSource({
        "DOMAIN_INVALID,false,RUNTIME_POLICY_INVALID,STEP",
        "BROWSER_TARGET_DNS_UNRESOLVED,false,BROWSER_TARGET_DNS_UNRESOLVED,STEP",
        "DOMAIN_INVALID,true,RUNTIME_CANCELLED,CANCELLED"
    })
    void failedApprovalQueryKeepsItsCauseUnlessTheCallerCancels(String code, boolean cancel, String expectedCause,
                                                                 String expectedStage) throws Exception {
        try (var process = open("target-rejected-poll-" + code, 30_000)) {
            var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"open\",\"steps\":[]}").getAsJsonObject();
            assertTrue(process.execute(task, null, null, null, 5_000, () -> false).passed());
            task.addProperty("phase", "ready");
            var execution = new java.util.concurrent.FutureTask<>(() -> process.execute(task, null, null, null, 10_000,
                    () -> cancel && Files.exists(directory.resolve("poll-rejected"))));
            Thread.startVirtualThread(execution);
            long limit = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(5);
            while (!Files.exists(directory.resolve("action-started")) && System.nanoTime() < limit) Thread.sleep(10);
            assertTrue(Files.exists(directory.resolve("action-started")));
            assertEquals(code, assertThrows(IllegalArgumentException.class, () -> pending(process, binding())).getMessage());
            var result = execution.get(5, java.util.concurrent.TimeUnit.SECONDS);
            assertEquals(expectedCause, result.failureKind());
            assertEquals(expectedStage, result.stage());
            assertEquals("PASSED", result.steps().getFirst().status());
            assertTrue(process.cleaned());
        }
    }

    private BrowserDomainReply.Binding binding() { return new BrowserDomainReply.Binding(LEASE, CONTEXT, deadline); }

    private static BrowserDomainReply pending(BrowserFlowProcess process, BrowserDomainReply.Binding binding) {
        return process.domainPending(binding);
    }

    private static BrowserDomainReply apply(BrowserFlowProcess process, BrowserDomainReply.Binding binding, long sequence, String nonce) {
        return process.domainApply(binding, sequence, nonce, INTENT, List.of("https://example.test:443"), EPOCH);
    }

    private static BrowserDomainReply reset(BrowserFlowProcess process, BrowserDomainReply.Binding binding, long sequence) {
        return process.domainReset(binding, sequence, UUID.randomUUID().toString(), EPOCH);
    }

    static void hold(BrowserFlowProcess process) {
        var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"open\",\"manualOnly\":true,\"steps\":[]}").getAsJsonObject();
        assertTrue(process.execute(task, null, null, null, 2000, () -> false).passed());
        task.addProperty("phase", "ready");
        assertTrue(process.execute(task, null, null, null, 2000, () -> false).passed());
        process.workspace(new BrowserWorkspaceCommand("take", "take", null));
    }

    private BrowserFlowProcess open(String mutation, long duration) throws Exception {
        return open(mutation, duration, true);
    }

    static void writeWorker(Path directory, String mutation) throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                import {randomUUID} from 'node:crypto';
                import { fileURLToPath } from 'node:url';
                const mutation='%s', generation='44444444-4444-4444-8444-444444444444';
                let scenario, pageLease=randomUUID(), cursor=0, oldExpiry, rootDeadline;
                const mode=process.env.HERTZBEAT_BROWSER_EGRESS_MODE, portable=mode==='chromium-proxy';
                if (portable && process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT!=='screenshot') throw Error('Portable transport');
                if (portable && (process.env.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY !== fileURLToPath(new URL('./fixture-proxy', import.meta.url))
                    || process.env.HERTZBEAT_BROWSER_EGRESS_CONFIG !== fileURLToPath(new URL('./fixture-policy.json', import.meta.url)))) throw Error('Portable configuration');
                const provider=(portable !== (mutation==='target-cross-provider')) ? 'chromium-managed-proxy' : 'linux-managed-chromium';
                const capability={status:'VERIFIED',mode:mutation.startsWith('target-')?'managed-target-v1':'managed-origin-v1',provider,generation,
                  networkPolicyFingerprint:'a'.repeat(64)};
                for await(const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line); let r;
                  if(c.type==='execute') {const q=c.request;
                    if(c.domainBootstrap) {
                      const b=c.domainBootstrap;
                      rootDeadline=b.binding.deadline;
                      if (b.executionMode==='UNATTENDED' && !portable && process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT!=='neko') throw Error('Replay transport');
                      if(mutation==='target-root-dns-failure'){
                        const result={protocolVersion:2,runId:q.runId,taskId:q.task.id,status:'FAILED',
                          stage:'BROWSER_START',failureKind:'BROWSER_TARGET_DNS_UNRESOLVED'};
                        process.stdout.write(JSON.stringify({kind:'result',id:c.id,result})+'\\n');
                        continue;
                      }
                      if(!['namespace','chromium-proxy'].includes(mode) || !Object.hasOwn(b,'intentId') || b.intentId!==null)
                        throw new Error('Invalid private bootstrap');
                      const ack={kind:'domainBootstrap',id:c.id,binding:b.binding,seq:b.seq,nonce:b.nonce,epoch:b.epoch,status:'APPLIED',capability};
                      if(b.targetPolicy)ack.rootAdmission={origin:b.rootAdmission.origin,addresses:['127.0.0.1'],port:80,
                        addressSetFingerprint:'b309a0134773b80571c2f1bc7e563fdcbd3786fa27e00f66ee7aff1ccd6a8a9e',
                        generation:'77777777-7777-4777-8777-777777777777',revision:'1',private:true};
                      if(mutation==='bootstrap-nonce')ack.nonce=generation;
                      if(mutation==='bootstrap-binding')ack.binding={...b.binding,contextId:generation};
                      if(mutation==='bootstrap-unverified')Object.assign(ack,{status:'UNVERIFIED',
                        capability:{...capability,status:'UNVERIFIED',generation:null,networkPolicyFingerprint:null}});
                      if(mutation==='bootstrap-oversize')ack.unexpected='x'.repeat(98304);
                      if(mutation==='bootstrap-synced')ack.status='SYNCED';
                      if(mutation==='bootstrap-stale')ack.status='STALE_INTENT';
                      if(mutation!=='bootstrap-missing')process.stdout.write(JSON.stringify(ack)+'\\n');
                    } else if(q.task.phase==='open' && process.env.HERTZBEAT_BROWSER_EGRESS_MODE!=='disabled')
                      throw new Error('Legacy scope inherited namespace mode');
                    if(mutation.startsWith('target-rejected-poll-') && q.task.phase==='ready'){
                      process.once('SIGTERM',()=>{
                        const result={protocolVersion:2,runId:q.runId,taskId:q.task.id,configRevision:q.configRevision,status:'FAILED',
                          failureKind:'RUNTIME_CANCELLED',stage:'CANCELLED',steps:[{index:0,type:'wait',status:'PASSED',durationMs:1}]};
                        process.stdout.write(JSON.stringify({kind:'result',id:c.id,result})+'\\n',()=>process.exit(0));
                      });
                      (await import('node:fs')).writeFileSync(new URL('./action-started',import.meta.url),'ready');
                      continue;
                    }
                    r={kind:'result',id:c.id,result:{protocolVersion:2,
                    runId:q.runId,taskId:'1',configRevision:q.configRevision,status:'PASSED',durationMs:1,
                    cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}};}
                  else if(c.type==='workspace') {const desktop=process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT==='neko' || mutation==='target-screenshot-desktop';
                    r={kind:'workspace',id:c.id,leaseExpiresAt:Math.min(c.deadline,Date.now()+(mutation==='target-screenshot-short-lease'?250:20000)),
                    ...(desktop && ['take','record','stop'].includes(c.action)?{desktop:{provider:'neko',serverUrl:'http://127.0.0.1:32123',
                      token:'synthetic-private-token-123456',sessionId:'owned-desktop',width:1280,height:720,mediaPort:32124}}:{}),
                    ...(c.action==='stop'?{steps:[{type:'tap',target:'Next'}]}:{})};
                    if (mutation.includes('reattach')) {
                      if (c.action==='take') r.recordingReattachSupported=true; // Cannot negotiate on take.
                      if (c.action==='record') {
                        scenario=c.id;
                        if (scenario!=='omit') r.recordingReattachSupported=({false:false,string:'true',number:1})[scenario] ?? true;
                        if (scenario==='errored') r.error='WORKSPACE_RECORDING_UNSUPPORTED';
                        if (scenario==='late') r.leaseExpiresAt=oldExpiry=Date.now()+500;
                      }
                      if (c.id==='busy-envelope') Object.assign(r,{recordingError:'WORKSPACE_BUSY',steps:[]});
                      if (c.id==='busy' || c.id==='failed-frame') r={kind:'workspace',id:c.id,
                        error:c.id==='busy'?'WORKSPACE_BUSY':'WORKSPACE_FRAME_UNAVAILABLE'};
                      if (c.action==='reattachRecording') {
                        if (Object.keys(c).sort().join(',')!=='action,deadline,id,type' || c.deadline!==rootDeadline
                            || !/^[0-9a-f-]{36}$/.test(c.id)) throw Error('Invalid private command');
                        if (scenario==='eof') process.exit(0);
                        if (scenario==='timeout') continue;
                        if (scenario==='late') await new Promise(done=>setTimeout(done,oldExpiry-Date.now()+50));
                        r.recordingContinues=true;
                        r.leaseExpiresAt=c.deadline-1;
                        if (scenario==='missing') delete r.recordingContinues;
                        if (scenario==='negative') r.recordingContinues=false;
                        if (scenario==='coerced') r.recordingContinues='true';
                        if (scenario==='null') r.recordingContinues=null;
                        if (scenario==='wrong-id') r.id=randomUUID();
                        if (scenario==='wrong-kind') r.kind='result';
                        if (scenario==='past') r.leaseExpiresAt=Date.now()-1;
                        if (scenario==='root') r.leaseExpiresAt=c.deadline+1;
                        if (scenario==='ttl') r.leaseExpiresAt=Date.now()+400000;
                        if (scenario==='fraction') r.leaseExpiresAt+=0.5;
                        if (scenario==='text-expiry') r.leaseExpiresAt=String(r.leaseExpiresAt);
                        if (['steps','image','interaction','error'].includes(scenario)) r[scenario]=null;
                        if (scenario!=='reused-lease') pageLease=randomUUID();
                        cursor=scenario==='stale-cursor'?1:0;
                      }
                      if (c.action==='view') Object.assign(r,{inputSequence:cursor,frame:{id:'surface',leaseId:pageLease,
                        image:'aW1n',sequence:1,width:20,height:20,interactive:true}});
                      if (c.action==='interact') {
                        if (c.interaction.leaseId!==pageLease) throw Error('Retired input reached the private worker');
                        r.inputSequence=cursor=c.interaction.sequence;
                      }
                    }
                    if (mutation==='target-screenshot-cursor' && c.action==='view') Object.assign(r, {inputSequence:0,
                      frame:{id:'surface',leaseId:'66666666-6666-4666-8666-666666666666',image:'aW1n',sequence:1,width:20,height:20,interactive:true}});
                    if (mutation==='target-screenshot-cursor' && c.action==='interact' && c.id==='interact') r.inputSequence=2;
                  }
                  else {const cap=mutation==='unverified'?{...capability,status:'UNVERIFIED',generation:null,networkPolicyFingerprint:null}:capability;
                    r={kind:c.type,id:c.id,binding:c.binding,capability:cap};
                    if(c.type==='domainPending') r.intents=mutation==='unverified'?[]:[{intentId:'%s',origin:'https://example.test:443',
                      navigation:'TOP',expiresAt:mutation==='pending-expired'?Date.now()-1:Math.min(c.binding.deadline,Date.now()+60000)}];
                    else {if(mutation==='timeout')continue;
                      if(mutation==='slow' || mutation==='late-cancellation')await new Promise(resolve=>setTimeout(resolve,4500));
                      Object.assign(r,{seq:c.seq,nonce:c.nonce,epoch:c.epoch,
                      status:mutation==='unverified'?'UNVERIFIED':'APPLIED'});
                      if(mutation.startsWith('synced-'))r.status='SYNCED';
                      if(mutation.startsWith('stale-') || mutation==='late-cancellation')r.status='STALE_INTENT';
                      if(c.type==='domainApply' && !Object.hasOwn(c,'intentId'))throw new Error('Missing explicit intentId');
                      if(mutation==='nonce')r.nonce=generation;if(mutation==='seq')r.seq++;
                      if(mutation==='epoch')r.epoch={...c.epoch,session:'2'};
                      if(mutation==='binding')r.binding={...c.binding,contextId:generation};
                      if(mutation==='generation')r.capability={...capability,generation:'55555555-5555-4555-8555-555555555555'};
                      if(mutation==='network')r.capability={...capability,networkPolicyFingerprint:'b'.repeat(64)};
                      if(mutation==='target-changed-provider')r.capability={...capability,provider:portable?'linux-managed-chromium':'chromium-managed-proxy'};
                      if(mutation==='synced-nonce')r.nonce=generation;
                      if(mutation==='synced-epoch')r.epoch={...c.epoch,session:'2'};
                      if(mutation==='stale-generation')r.capability={...capability,generation:'55555555-5555-4555-8555-555555555555'};
                      if(mutation==='stale-binding')r.binding={...c.binding,contextId:generation};
                      if(mutation==='stale-network')r.capability={...capability,networkPolicyFingerprint:'b'.repeat(64)};
                      if(mutation==='extra')r.url='https://example.test/callback?code=private';
                      if(mutation==='steps')r.steps=[];
                      if(mutation==='error')r={kind:c.type,id:c.id,binding:c.binding,errorCode:'DOMAIN_APPLY_FAILED'};
                    }}
                  if(c.type==='domainPending' && mutation.includes('slow-pending'))await new Promise(resolve=>setTimeout(resolve,4500));
                  if(c.type==='domainPending' && mutation.startsWith('target-')){r.intents=[];r.observations=[];}
                  if(c.type==='domainPending' && mutation==='target-screenshot-realm-change')r.capability={...capability,networkPolicyFingerprint:'b'.repeat(64)};
                  if(c.type==='domainPending' && mutation.endsWith('wrong-id'))r.id=generation;
                  if(c.type==='domainPending' && mutation.startsWith('target-rejected-poll-')){
                    (await import('node:fs')).writeFileSync(new URL('./poll-rejected',import.meta.url),'rejected');
                    r={kind:c.type,id:c.id,binding:c.binding,errorCode:mutation.slice('target-rejected-poll-'.length)};
                  }
                  process.stdout.write(JSON.stringify(r)+'\\n');
                }
                """.formatted(mutation, INTENT));
    }

    private BrowserFlowProcess open(String mutation, long duration, boolean owned) throws Exception {
        writeWorker(directory, mutation);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setAdapter("deterministic-test");
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setRecordingEgressMode("namespace");
        properties.setSmokescreenBinary("/synthetic/guest/smokescreen");
        properties.setWorkspaceTransport(mutation.contains("screenshot") ? "screenshot" : "neko");
        deadline = System.currentTimeMillis() + duration;
        var runner = new BrowserRuntimeRunner(properties);
        if (mutation.startsWith("target-")) {
            boolean screenshot = mutation.startsWith("target-screenshot");
            var target = new BrowserTargetPolicy(new BrowserTargetPolicy.Binding("fixture", "", screenshot ? DIRECT_ROOT : "flow", screenshot ? "direct-recording" : "target",
                    "zone", CONTEXT, "0", deadline), List.of());
            var bootstrap = new BrowserDomainBootstrap(binding(), 1,
                    UUID.randomUUID().toString(), List.of("http://127.0.0.1:80"), EPOCH, target,
                    new BrowserTargetPolicy.RootAdmission("http://127.0.0.1:80", "EXPLICIT_USER_START"), "INTERACTIVE");
            return screenshot ? runner.openRecording("http://127.0.0.1/", deadline, bootstrap) : runner.openFlow("http://127.0.0.1/", deadline, bootstrap);
        }
        return owned ? runner.openRecording("http://127.0.0.1/", deadline, new BrowserDomainBootstrap(binding(), 1,
                UUID.randomUUID().toString(), List.of("http://127.0.0.1:80"), EPOCH))
                : runner.openFlow("http://127.0.0.1/", deadline);
    }
}
