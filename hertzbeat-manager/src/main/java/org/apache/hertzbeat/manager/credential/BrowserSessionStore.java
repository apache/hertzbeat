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

package org.apache.hertzbeat.manager.credential;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Session state is an encrypted credential. Only metadata is returned by public controllers. */
@Service
public class BrowserSessionStore {
    private static final Gson JSON = new Gson();
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;
    private final CredentialCipher cipher;

    public BrowserSessionStore(JdbcTemplate sql, TransactionTemplate transactions, CredentialCipher cipher) {
        this.sql = sql;
        this.transactions = transactions;
        this.cipher = cipher;
    }

    public boolean encryptionReady() { return cipher.available(); }

    public List<View> list() {
        return sql.query("select * from hzb_browser_session order by updated_at desc", BrowserSessionStore::view)
                .stream().map(View::publicMetadata).toList();
    }

    private static View view(java.sql.ResultSet row, int index) throws java.sql.SQLException {
        return new View(
                row.getString("id"), row.getString("name"), row.getString("login_url"), row.getString("target_origin"),
                row.getString("ready_text"), List.of(JSON.fromJson(row.getString("auth_origins"), String[].class)),
                row.getString("credential_ref"), row.getInt("retention_minutes"), row.getInt("generation"),
                row.getString("status"), row.getObject("checked_at", Long.class), row.getObject("valid_until", Long.class),
                row.getInt("issue_sequence"), row.getString("issue_code"), row.getString("credential_binding_ref"));
    }

    public View get(String id) {
        return sql.query("select * from hzb_browser_session where id=?", BrowserSessionStore::view, id)
                .stream().findFirst().orElseThrow(() -> error("SESSION_NOT_FOUND"));
    }

    public View create(String actor, Write write) {
        requireActor(actor);
        if (write == null || write.name() == null || write.name().isBlank() || write.name().length() > 100
                || write.readyText() == null || write.readyText().isBlank() || write.readyText().length() > 500
                || write.loginUrl() == null || write.loginUrl().length() > 2048 || write.retentionMinutes() < 1
                || write.retentionMinutes() > 1440 || write.authOrigins() == null || write.authOrigins().size() > 8
                || write.credentialRef() == null || !write.credentialRef().matches("|cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}")) throw error("INVALID_SESSION");
        String binding = write.credentialBindingRef() == null ? "" : write.credentialBindingRef();
        if (!binding.matches("|grant:[a-f0-9-]{36}") || (!binding.isBlank() && write.credentialRef().isBlank())) throw error("INVALID_SESSION");
        String origin = ManagedCredentialService.origin(write.loginUrl());
        if (!BrowserSemanticSteps.validRecordingTarget(write.loginUrl())) throw error("INVALID_SESSION");
        var authOrigins = write.authOrigins().stream().map(ManagedCredentialService::origin).toList();
        String id = UUID.randomUUID().toString();
        sql.update("insert into hzb_browser_session(id,name,login_url,target_origin,ready_text,auth_origins,credential_ref,credential_binding_ref,"
                + "retention_minutes,generation,status,issue_sequence,updated_at)"
                + " values(?,?,?,?,?,?,?,?,?,0,'NEEDS_LOGIN',0,?)", id, write.name().strip(), write.loginUrl(), origin,
                write.readyText(), JSON.toJson(authOrigins), write.credentialRef(), binding, write.retentionMinutes(), System.currentTimeMillis());
        audit(actor, id, "CREATED");
        return get(id);
    }

    public State state(String id, String target) {
        return sql.query("select * from hzb_browser_session where id=?", (row, index) -> {
            var view = view(row, index);
            if (!view.targetOrigin().equals(ManagedCredentialService.origin(target))) throw error("SESSION_TARGET_MISMATCH");
            if (List.of("REVOKED", "AUTH_REQUIRED").contains(view.status())) throw error("SESSION_AUTH_REQUIRED");
            String encrypted = row.getString("encrypted_state");
            boolean expired = view.validUntil() != null && view.validUntil() <= System.currentTimeMillis();
            return new State(view, encrypted == null || expired ? null : cipher.decrypt(binding(id, view.generation()), encrypted));
        }, id).stream().findFirst().orElseThrow(() -> error("SESSION_NOT_FOUND"));
    }

    public void complete(String actor, String id, int generation, String state) {
        requireActor(actor);
        if (state == null || state.length() > 262144) throw error("SESSION_STATE_LIMIT");
        var object = JsonParser.parseString(state).getAsJsonObject();
        if (!object.has("cookies") || !object.has("origins")) throw error("INVALID_SESSION_STATE");
        transactions.executeWithoutResult(transaction -> {
            var view = get(id);
            validateScope(object, view.targetOrigin());
            String encrypted = cipher.encrypt(binding(id, generation + 1), state);
            long now = System.currentTimeMillis();
            if (sql.update("update hzb_browser_session set generation=generation+1,status='READY',encrypted_state=?,checked_at=?,valid_until=?,issue_code=null,updated_at=?"
                    + " where id=? and generation=? and status<>'REVOKED'", encrypted, now, now + view.retentionMinutes() * 60000L, now, id, generation) != 1) throw error("SESSION_VERSION_CONFLICT");
            audit(actor, id, "ESTABLISHED");
        });
    }

    private static void validateScope(com.google.gson.JsonObject state, String target) {
        if (!state.get("cookies").isJsonArray() || !state.get("origins").isJsonArray()) throw error("INVALID_SESSION_STATE");
        String host = java.net.URI.create(target).getHost();
        for (var cookie : state.getAsJsonArray("cookies")) {
            if (!cookie.isJsonObject() || !cookie.getAsJsonObject().has("domain")
                    || !host.equalsIgnoreCase(cookie.getAsJsonObject().get("domain").getAsString().replaceFirst("^\\.", ""))) {
                throw error("SESSION_TARGET_MISMATCH");
            }
        }
        for (var origin : state.getAsJsonArray("origins")) {
            if (!origin.isJsonObject() || !origin.getAsJsonObject().has("origin")
                    || !target.equals(ManagedCredentialService.origin(origin.getAsJsonObject().get("origin").getAsString()))) {
                throw error("SESSION_TARGET_MISMATCH");
            }
        }
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 60_000)
    public void expireState() {
        sql.update("update hzb_browser_session set encrypted_state=null where encrypted_state is not null and valid_until<=?", System.currentTimeMillis());
    }

    public void checked(String id, int generation) {
        sql.update("update hzb_browser_session set checked_at=? where id=? and generation=? and status='READY'", System.currentTimeMillis(), id, generation);
    }

    public void invalidate(String id, int generation, String code) {
        String reason = "AUTH_EXPIRED".equals(code) ? code : "AUTH_REQUIRED";
        boolean automatic = "AUTH_EXPIRED".equals(code) && !get(id).credentialRef().isBlank();
        String status = automatic ? "NEEDS_LOGIN" : "AUTH_REQUIRED";
        // Expiry permits one login in a new run; the interrupted graph and its deliveries are never replayed.
        sql.update("update hzb_browser_session set status=?,encrypted_state=null,issue_sequence=issue_sequence+?,issue_code=?,checked_at=?,updated_at=?"
                + " where id=? and generation=? and status not in ('AUTH_REQUIRED','REVOKED')"
                + " and (status<>? or issue_code is null or issue_code<>?)", status, automatic ? 0 : 1, reason,
                System.currentTimeMillis(), System.currentTimeMillis(), id, generation, status, reason);
    }

    public void revoke(String actor, String id) {
        requireActor(actor);
        sql.update("update hzb_browser_session set status='REVOKED',generation=generation+1,encrypted_state=null,updated_at=? where id=?", System.currentTimeMillis(), id);
        audit(actor, id, "REVOKED");
    }

    private void audit(String actor, String id, String action) {
        requireActor(actor);
        sql.update("insert into hzb_browser_session_audit(id,session_id,actor,action,created_at) values(?,?,?,?,?)", UUID.randomUUID().toString(), id, actor, action, System.currentTimeMillis());
    }

    private static void requireActor(String actor) {
        if (actor == null || actor.isBlank()) throw error("SESSION_OWNER_REQUIRED");
    }

    private static String binding(String id, int generation) { return "session:" + id + "@" + generation; }

    private static IllegalArgumentException error(String code) { return new IllegalArgumentException(code); }

    /** Public metadata or a private execution boundary. */
    public record Write(String name, String loginUrl, String readyText, List<String> authOrigins, String credentialRef, int retentionMinutes,
                        String credentialBindingRef) {
        public Write(String name, String loginUrl, String readyText, List<String> authOrigins, String credentialRef, int retentionMinutes) {
            this(name, loginUrl, readyText, authOrigins, credentialRef, retentionMinutes, "");
        }

        @Override public String toString() { return "BrowserSessionWrite[REDACTED]"; }
    }

    /** Public metadata or a private execution boundary. */
    public record View(String id, String name, String loginUrl, String targetOrigin, String readyText, List<String> authOrigins,
                       String credentialRef, int retentionMinutes, int generation, String status, Long checkedAt, Long validUntil,
                       int issueSequence, String issueCode, String credentialBindingRef) {
        public View(String id, String name, String loginUrl, String targetOrigin, String readyText, List<String> authOrigins,
                    String credentialRef, int retentionMinutes, int generation, String status, Long checkedAt, Long validUntil,
                    int issueSequence, String issueCode) {
            this(id, name, loginUrl, targetOrigin, readyText, authOrigins, credentialRef, retentionMinutes, generation, status,
                    checkedAt, validUntil, issueSequence, issueCode, "");
        }

        /** Older profiles can have a private entry URL. Renewal still uses its original value internally. */
        public View publicMetadata() {
            if (BrowserSemanticSteps.validRecordingTarget(loginUrl)) return this;
            return new View(id, name, targetOrigin, targetOrigin, readyText, authOrigins, credentialRef, retentionMinutes,
                    generation, status, checkedAt, validUntil, issueSequence, issueCode, credentialBindingRef);
        }

        @Override public String toString() { return "BrowserSessionView[id=" + id + ", status=" + status + "]"; }
    }

    /** Public metadata or a private execution boundary. */
    public record State(View view, String storageState) {
        @Override public String toString() { return "BrowserSessionState[REDACTED]"; }
    }
}
