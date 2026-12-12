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

package org.apache.hertzbeat.manager.inspection;

import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.error;

import com.google.gson.Gson;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.manager.credential.BrowserSessionStore;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Explicit capture creates a new encrypted target session; browser state never enters public recording replies. */
@Service
public class InspectionRecordingSessions {
    private final InspectionRecordingStore recordings;
    private final InspectionRecordingRuntime runtime;
    private final BrowserSessionStore sessions;
    private final BrowserDomainPolicyService domains;
    private final BrowserDomainHttpAccess httpAccess;
    private final TransactionTemplate transactions;

    public InspectionRecordingSessions(InspectionRecordingStore recordings, InspectionRecordingRuntime runtime,
            BrowserSessionStore sessions, BrowserDomainPolicyService domains, TransactionTemplate transactions, BrowserDomainHttpAccess httpAccess) {
        this.recordings = recordings;
        this.runtime = runtime;
        this.sessions = sessions;
        this.domains = domains;
        this.httpAccess = httpAccess;
        this.transactions = transactions;
    }

    public InspectionRecordingStore.View save(InspectionRecordingStore.Owner owner, String id, Save write) {
        validate(write);
        return runtime.exclusive(id, () -> {
            var current = recordings.document(owner, id, write.clientId());
            var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
            var authentication = recording.has("authentication") ? recording.getAsJsonObject("authentication") : null;
            String fingerprint = fingerprint(write);
            if (authentication != null && authentication.has("sessionId")) {
                if (!write.requestId().equals(InspectionRecordingDraft.text(authentication, "sessionRequestId"))
                        || !authentication.has("sessionFingerprint")
                        || !MessageDigest.isEqual(fingerprint.getBytes(StandardCharsets.US_ASCII),
                        InspectionRecordingDraft.text(authentication, "sessionFingerprint").getBytes(StandardCharsets.US_ASCII))) {
                    throw error("RECORDING_SESSION_REQUEST_CONFLICT");
                }
                return recordings.get(owner, id);
            }
            InspectionRecordingStore.revision(current, write.expectedRevision());
            if (!Set.of("idle", "review").contains(InspectionRecordingDraft.text(recording, "phase"))
                    || authentication == null || !"complete".equals(InspectionRecordingDraft.text(authentication, "state"))) {
                throw error("RECORDING_AUTHENTICATION_REQUIRED");
            }
            if (!sessions.encryptionReady()) throw error("CREDENTIAL_ENCRYPTION_UNAVAILABLE");
            String target = InspectionRecordingAuthentication.target(InspectionRecordingStore.content(current));
            return runtime.withDomainSession(owner, id, write.clientId(), access -> httpAccess.within(access, () -> {
                requireLive(owner, access);
                if (!target.equals(access.initialTarget())) throw error("RECORDING_SESSION_TARGET_MISMATCH");
                String state = access.sessionSnapshot(write.readyText());
                requireLive(owner, access);
                return transactions.execute(status -> {
                    var latest = recordings.document(owner, id, write.clientId());
                    InspectionRecordingStore.revision(latest, write.expectedRevision());
                    var fresh = InspectionRecordingStore.content(latest).getAsJsonObject("recording");
                    if (!authentication.equals(fresh.get("authentication"))) throw error("RECORDING_DRAFT_CONFLICT");
                    requireLive(owner, access);
                    var profile = sessions.create(owner.principal(), new BrowserSessionStore.Write(write.name(), target,
                            write.readyText(), List.of(), "", write.retentionMinutes()));
                    sessions.complete(owner.principal(), profile.id(), profile.generation(), state);
                    var saved = sessions.get(profile.id());
                    var view = recordings.update(owner, id, write.clientId(), write.expectedRevision(), value -> {
                        var metadata = value.getAsJsonObject("authentication");
                        metadata.addProperty("sessionId", saved.id());
                        metadata.addProperty("sessionGeneration", saved.generation());
                        metadata.addProperty("sessionRequestId", write.requestId());
                        metadata.addProperty("sessionName", saved.name());
                        metadata.addProperty("readyText", saved.readyText());
                        metadata.addProperty("sessionFingerprint", fingerprint);
                    });
                    requireLive(owner, access);
                    return view;
                });
            }));
        });
    }

    private void requireLive(InspectionRecordingStore.Owner owner, InspectionBrowserFlows.DomainAccess access) {
        access.requireOwner(owner);
        access.checkNative();
        var session = access.session();
        var snapshot = domains.snapshot(owner, session);
        if (!access.namespace() || !domains.revalidate(owner, session, access.initialOrigin(), snapshot.epoch())) {
            throw error("BROWSER_DOMAIN_EGRESS_UNVERIFIED");
        }
    }

    private static void validate(Save write) {
        if (write == null || write.expectedRevision() < 1 || write.name() == null || write.name().isBlank()
                || write.name().length() > 100 || write.readyText() == null || write.readyText().isBlank()
                || write.readyText().length() > 500 || write.retentionMinutes() < 1 || write.retentionMinutes() > 1440
                || org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps.containsParameterizedUrl(write.name())
                || org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps.containsParameterizedUrl(write.readyText())) {
            throw error("INVALID_RECORDING_SESSION");
        }
        InspectionRecordingDraft.uuid(write.clientId());
        InspectionRecordingDraft.uuid(write.requestId());
    }

    private static String fingerprint(Save write) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(new Gson().toJson(write).getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException unavailable) { throw new IllegalStateException("SESSION_SAVE_DENIED"); }
    }

    /** Explicit public metadata only; the browser supplies authentication state over its private channel. */
    public record Save(String clientId, int expectedRevision, String requestId, String name, String readyText, int retentionMinutes) {
        @Override public String toString() { return "RecordingSessionSave[redacted]"; }
    }
}
