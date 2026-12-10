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

import static org.apache.hertzbeat.manager.inspection.InspectionRecordingAuthentication.text;
import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.error;

import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRecordingFill;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService;
import org.springframework.stereotype.Service;

/** Fills the already-associated account in the current writer's authorized live browser. */
@Service
public class InspectionRecordingCredentialFill {
    private final InspectionRecordingStore recordings;
    private final InspectionRecordingRuntime runtime;
    private final BrowserDomainHttpAccess http;
    private final BrowserTargetScopeService domains;
    private final ManagedCredentialService credentials;

    public InspectionRecordingCredentialFill(InspectionRecordingStore recordings, InspectionRecordingRuntime runtime,
            BrowserDomainHttpAccess http, BrowserTargetScopeService domains, ManagedCredentialService credentials) {
        this.recordings = recordings;
        this.runtime = runtime;
        this.http = http;
        this.domains = domains;
        this.credentials = credentials;
    }

    public void fill(InspectionRecordingStore.Owner owner, String id, String client, int revision, BrowserRecordingFill command) {
        runtime.withDomainSession(owner, id, client, access -> http.within(access, () -> {
            var doc = recordings.document(owner, id, client);
            InspectionRecordingStore.revision(doc, revision);
            var content = InspectionRecordingStore.content(doc);
            var recording = content.getAsJsonObject("recording");
            var auth = recording.getAsJsonObject("authentication");
            if (!InspectionRecordingAuthentication.liveDirect(recording) || auth == null || !auth.has("credentialRef")
                    || !"configured".equals(text(auth, "state"))) throw error("RECORDING_FILL_UNAVAILABLE");
            InspectionRecordingAuthentication.validate(recording);
            String target = InspectionRecordingAuthentication.target(content);
            if (!access.namespace() || !target.equals(access.initialTarget())) throw error("RECORDING_FILL_UNAVAILABLE");
            String origin = ManagedCredentialService.origin(target);
            String ref = text(auth, "credentialRef");
            String binding = text(auth, "credentialBindingRef");
            String usernameLabel = text(auth, "usernameLabel");
            String passwordLabel = text(auth, "passwordLabel");
            String submitLabel = text(auth, "submitLabel");
            String readyText = text(auth, "readyText");
            http.requireSession(owner, access.session());
            domains.withCredentialFill(owner, access.session(), access.initialOrigin(), requireAllowed -> {
                credentials.authorize(ref, binding, target);
                var login = BrowserInspectionLogin.deferred(origin, text(auth, "loginMode"), usernameLabel, passwordLabel,
                        submitLabel, readyText, actualOrigin -> {
                            http.requireSession(owner, access.session());
                            requireAllowed.run();
                            InspectionRecordingStore.revision(recordings.document(owner, id, client), revision);
                            if (!origin.equals(ManagedCredentialService.origin(actualOrigin))) throw error("CREDENTIAL_TARGET_MISMATCH");
                            var payload = credentials.resolve(ref, binding, actualOrigin, text(recording, "runId"));
                            requireAllowed.run();
                            return new BrowserInspectionLogin(origin, payload.username(), payload.password(), usernameLabel,
                                    passwordLabel, submitLabel, readyText);
                        });
                access.fillRecordingCredential(id, command, login);
            });
            return null;
        }));
    }
}
