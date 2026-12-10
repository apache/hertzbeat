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
import java.net.URI;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Administrator-managed credentials. Public views never contain decrypted values. */
@Service
public class ManagedCredentialService {

    private static final Gson JSON = new Gson();

    private final JdbcTemplate sql;

    private final TransactionTemplate transactions;

    private final CredentialCipher cipher;

    public ManagedCredentialService(JdbcTemplate sql, TransactionTemplate transactions, CredentialCipher cipher) {
        this.sql = sql;
        this.transactions = transactions;
        this.cipher = cipher;
    }

    public Catalog list() {
        List<View> entries = sql.query("select c.id,c.current_version,c.revoked,r.name,r.kind,r.target_origin,r.account_mask,r.created_at "
                        + "from hzb_managed_credential c join hzb_managed_credential_revision r on r.credential_id=c.id and r.version=c.current_version order by r.name",
                (row, index) -> new View(row.getString("id"), row.getInt("current_version"), row.getString("name"),
                        row.getString("kind"), row.getString("target_origin"), row.getString("account_mask"), row.getBoolean("revoked"), row.getLong("created_at")));
        var grants = new java.util.HashMap<String, List<TargetBinding>>();
        sql.query("select b.* from hzb_credential_target_binding b join hzb_managed_credential_revision r on r.reference=b.credential_ref "
                + "join hzb_managed_credential c on c.id=r.credential_id and c.current_version=r.version order by b.created_at,b.reference", row -> {
                    grants.computeIfAbsent(row.getString("credential_ref"), ignored -> new java.util.ArrayList<>())
                            .add(new TargetBinding(row.getString("reference"), row.getString("target_origin"), row.getBoolean("revoked")));
                });
        return new Catalog(cipher.available(), entries.stream().map(view -> new View(view.id(), view.version(), view.name(), view.kind(),
                view.targetOrigin(), view.accountMask(), view.revoked(), view.updatedAt(), grants.getOrDefault(view.reference(), List.of()))).toList());
    }

    /** Metadata for a pinned historical revision, including current revocation state. */
    public View revision(String reference) {
        if (reference == null || !reference.matches("cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}")) throw error("INVALID_CREDENTIAL_REFERENCE");
        return sql.query("select r.credential_id,r.version,r.name,r.kind,r.target_origin,r.account_mask,r.created_at,c.revoked "
                        + "from hzb_managed_credential_revision r join hzb_managed_credential c "
                        + "on c.id=r.credential_id where r.reference=?",
                (row, index) -> new View(row.getString("credential_id"), row.getInt("version"), row.getString("name"),
                        row.getString("kind"), row.getString("target_origin"), row.getString("account_mask"), row.getBoolean("revoked"), row.getLong("created_at")), reference)
                .stream().findFirst().map(this::withBindings).orElseThrow(() -> error("CREDENTIAL_NOT_FOUND"));
    }

    public View save(String actor, String id, Write write) {
        requireActor(actor);
        if (write == null || write.name() == null || write.name().isBlank() || write.name().length() > 100
                || !"WEB_LOGIN".equals(write.kind())) throw error("INVALID_CREDENTIAL");
        String target = write.targetOrigin() == null
                ? id == null ? "" : revision(reference(id, write.expectedVersion())).targetOrigin()
                : write.targetOrigin().isBlank() ? "" : origin(write.targetOrigin());
        return transactions.execute(status -> {
            String credentialId = id == null ? UUID.randomUUID().toString() : requireId(id);
            int version = write.expectedVersion() + 1;
            if (version < 1 || version > 1_000_000) throw error("INVALID_CREDENTIAL");
            Payload prior = null;
            if (id != null) {
                var current = sql.queryForList("select current_version,revoked from hzb_managed_credential where id=? for update", id);
                if (current.isEmpty()) throw error("CREDENTIAL_NOT_FOUND");
                if (((Number) current.getFirst().get("current_version")).intValue() != write.expectedVersion()) throw error("CREDENTIAL_VERSION_CONFLICT");
                if (Boolean.TRUE.equals(current.getFirst().get("revoked"))) throw error("CREDENTIAL_REVOKED");
                prior = read(reference(id, write.expectedVersion()));
            } else if (write.expectedVersion() != 0) throw error("CREDENTIAL_VERSION_CONFLICT");
            String username = write.username() == null ? prior == null ? null : prior.username() : write.username();
            String password = write.password() == null ? prior == null ? null : prior.password() : write.password();
            if (!validSecret(username) || !validSecret(password)) throw error("CREDENTIAL_VALUE_REQUIRED");
            String ref = reference(credentialId, version);
            String encrypted = cipher.encrypt(ref, JSON.toJson(new Payload(username, password)));
            long now = System.currentTimeMillis();
            if (id == null) sql.update("insert into hzb_managed_credential(id,current_version,revoked) values(?,?,false)", credentialId, version);
            else sql.update("update hzb_managed_credential set current_version=? where id=?", version, credentialId);
            String mask = username.substring(0, 1) + "***";
            sql.update("insert into hzb_managed_credential_revision(reference,credential_id,version,name,kind,target_origin,account_mask,encrypted_payload,created_at) values(?,?,?,?,?,?,?,?,?)",
                    ref, credentialId, version, write.name().strip(), write.kind(), target, mask, encrypted, now);
            audit(actor, ref, "SAVED", null);
            return new View(credentialId, version, write.name().strip(), write.kind(), target, mask, false, now);
        });
    }

    public void revoke(String actor, String id, int version) {
        requireActor(actor);
        transactions.executeWithoutResult(status -> {
            if (sql.update("update hzb_managed_credential set revoked=true where id=? and current_version=? and revoked=false", requireId(id), version) != 1) {
                throw error("CREDENTIAL_VERSION_CONFLICT");
            }
            audit(actor, reference(id, version), "REVOKED", null);
        });
    }

    /** Target grants are immutable, revision-pinned metadata; adding one never decrypts or copies a secret. */
    public TargetBinding bindTarget(String actor, String reference, String targetUrl) {
        requireActor(actor);
        String target = origin(targetUrl);
        return transactions.execute(status -> {
            var view = revision(reference);
            sql.queryForList("select id from hzb_managed_credential where id=? for update", view.id());
            if (revision(reference).revoked()) throw error("CREDENTIAL_REVOKED");
            var existing = bindings(reference).stream().filter(binding -> !binding.revoked() && target.equals(binding.targetOrigin())).findFirst();
            if (existing.isPresent()) return existing.get();
            String binding = "grant:" + UUID.randomUUID();
            sql.update("insert into hzb_credential_target_binding(reference,credential_ref,target_origin,revoked,created_at) values(?,?,?,false,?)",
                    binding, reference, target, System.currentTimeMillis());
            audit(actor, reference, "TARGET_AUTHORIZED", binding);
            return new TargetBinding(binding, target, false);
        });
    }

    public void revokeTarget(String actor, String reference, String binding) {
        requireActor(actor);
        transactions.executeWithoutResult(status -> {
            revision(reference);
            if (sql.update("update hzb_credential_target_binding set revoked=true where reference=? and credential_ref=?", binding, reference) != 1) {
                throw error("CREDENTIAL_BINDING_NOT_FOUND");
            }
            audit(actor, reference, "TARGET_REVOKED", binding);
        });
    }

    /** Metadata-only admission. Missing bindings retain exactly the historical single-origin permission. */
    public void authorize(String reference, String binding, String targetUrl) {
        var view = revision(reference);
        if (view.revoked()) throw error("CREDENTIAL_REVOKED");
        String target = origin(targetUrl);
        if (binding == null || binding.isBlank()) {
            if (!target.equals(view.targetOrigin())) throw error("CREDENTIAL_TARGET_MISMATCH");
            return;
        }
        if (!binding.matches("grant:[a-f0-9-]{36}")) throw error("INVALID_CREDENTIAL_BINDING");
        var grant = view.bindings().stream().filter(item -> binding.equals(item.reference())).findFirst()
                .orElseThrow(() -> error("CREDENTIAL_BINDING_NOT_FOUND"));
        if (grant.revoked()) throw error("CREDENTIAL_BINDING_REVOKED");
        if (!target.equals(grant.targetOrigin())) throw error("CREDENTIAL_TARGET_MISMATCH");
    }

    public Payload resolve(String ref, String targetUrl, String runId) { return resolve(ref, "", targetUrl, runId); }

    /** Trusted browser adapter only, after admin workflow admission and current frame/origin verification. */
    public Payload resolve(String ref, String binding, String targetUrl, String runId) {
        if (runId == null || runId.length() > 100) throw error("INVALID_CREDENTIAL_REFERENCE");
        return transactions.execute(status -> {
            var metadata = revision(ref);
            sql.queryForList("select id from hzb_managed_credential where id=? for update", metadata.id());
            if (binding != null && !binding.isBlank()) {
                sql.queryForList("select reference from hzb_credential_target_binding where reference=? for update", binding);
            }
            authorize(ref, binding, targetUrl);
            Payload payload = read(ref);
            audit("inspection-runtime", ref, "RESOLVED", runId);
            return payload;
        });
    }

    private List<TargetBinding> bindings(String reference) {
        return sql.query("select reference,target_origin,revoked from hzb_credential_target_binding where credential_ref=? order by created_at,reference",
                (row, index) -> new TargetBinding(row.getString("reference"), row.getString("target_origin"), row.getBoolean("revoked")), reference);
    }

    private View withBindings(View view) {
        return new View(view.id(), view.version(), view.name(), view.kind(), view.targetOrigin(), view.accountMask(), view.revoked(), view.updatedAt(), bindings(view.reference()));
    }

    private Payload read(String ref) {
        String encrypted = sql.queryForObject("select encrypted_payload from hzb_managed_credential_revision where reference=?", String.class, ref);
        try { return JSON.fromJson(cipher.decrypt(ref, encrypted), Payload.class); }
        catch (RuntimeException failure) { throw error("CREDENTIAL_UNAVAILABLE"); }
    }

    private void audit(String actor, String reference, String action, String runId) {
        sql.update("insert into hzb_managed_credential_audit(id,actor,credential_ref,action,run_id,created_at) values(?,?,?,?,?,?)",
                UUID.randomUUID().toString(), actor, reference, action, runId, System.currentTimeMillis());
    }

    public static String origin(String value) {
        try {
            URI uri = URI.create(value);
            if (!Set.of("http", "https").contains(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null) throw error("INVALID_CREDENTIAL_TARGET");
            int port = uri.getPort() < 0 ? ("https".equals(uri.getScheme()) ? 443 : 80) : uri.getPort();
            if (port < 1 || port > 65535) throw error("INVALID_CREDENTIAL_TARGET");
            return uri.getScheme() + "://" + uri.getHost().toLowerCase(java.util.Locale.ROOT) + ":" + port;
        } catch (RuntimeException failure) { throw error("INVALID_CREDENTIAL_TARGET"); }
    }

    private static boolean validSecret(String value) { return value != null && !value.isBlank() && value.length() <= 500; }

    private static String requireId(String id) {
        if (id == null || !id.matches("[a-f0-9-]{36}")) throw error("INVALID_CREDENTIAL_REFERENCE");
        return id;
    }

    private static void requireActor(String actor) { if (actor == null || actor.isBlank() || actor.length() > 256) throw error("CREDENTIAL_ADMIN_REQUIRED"); }

    private static String reference(String id, int version) { return "cred:" + id + "@" + version; }

    private static CredentialException error(String code) { return new CredentialException(code); }

    /** Public metadata or a typed internal boundary. */
    public record Write(String name, String kind, String targetOrigin, String username, String password, int expectedVersion) {
        @Override public String toString() { return "CredentialWrite[redacted]"; }
    }

    /** Public metadata or a typed internal boundary. */
    public record View(String id, int version, String name, String kind, String targetOrigin, String accountMask, boolean revoked,
                       long updatedAt, List<TargetBinding> bindings) {
        public View(String id, int version, String name, String kind, String targetOrigin, String accountMask, boolean revoked, long updatedAt) {
            this(id, version, name, kind, targetOrigin, accountMask, revoked, updatedAt, List.of());
        }

        public String reference() { return ManagedCredentialService.reference(id, version); }

        @com.fasterxml.jackson.annotation.JsonProperty("reference")
        public String publicReference() { return reference(); }
    }

    /** Immutable target permission metadata; revocation applies to frozen consumers too. */
    public record TargetBinding(String reference, String targetOrigin, boolean revoked) { }

    /** Public metadata or a typed internal boundary. */
    public record Catalog(boolean encryptionReady, List<View> items) { }

    /** Public metadata or a typed internal boundary. */
    public record Payload(String username, String password) {
        @Override public String toString() { return "CredentialPayload[redacted]"; }
    }

    /** Public metadata or a typed internal boundary. */
    public static class CredentialException extends RuntimeException { public CredentialException(String code) { super(code); } }
}
