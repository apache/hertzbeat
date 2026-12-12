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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionCredentialResolver;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class ManagedCredentialServiceTest {

    private final DriverManagerDataSource source = PublicB200Schema.fresh("credentials");

    private ManagedCredentialService service() throws Exception {
        return new ManagedCredentialService(new JdbcTemplate(source),
                new TransactionTemplate(new DataSourceTransactionManager(source)), new CredentialCipher(() -> "synthetic-key-12"));
    }

    @Test
    void encryptsAndVersionsWithoutReturningSecretAndRejectsWrongTarget() throws Exception {
        var service = service();
        var write = new ManagedCredentialService.Write("Synthetic account", "WEB_LOGIN", "http://127.0.0.1:18765",
                "fixture-user", "fixture-password", 0);
        var first = service.save("admin-test", null, write);
        assertFalse(first.toString().contains("fixture-password"));
        assertFalse(first.toString().contains("fixture-user"));
        assertFalse(write.toString().contains("fixture-password"));
        var stored = new JdbcTemplate(source).queryForObject("select encrypted_payload from hzb_managed_credential_revision", String.class);
        assertFalse(stored.contains("fixture-password"));
        assertEquals("fixture-user", service.resolve(first.reference(), "http://127.0.0.1:18765/login", "test-run").username());
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(first.reference(), "http://127.0.0.1:18766/login", "test-run"));
        var next = service.save("admin-test", first.id(), new ManagedCredentialService.Write(
                "Renamed", "WEB_LOGIN", first.targetOrigin(), null, null, 1));
        assertEquals(2, next.version());
        assertEquals("Synthetic account", service.revision(first.reference()).name());
        assertFalse(service.revision(first.reference()).revoked());
        var resolver = new BrowserInspectionCredentialResolver(new BrowserRuntimeProperties(), service);
        var fields = JsonParser.parseString("{\"usernameLabel\":\"Account\",\"passwordLabel\":\"Password\",\"submitLabel\":\"Sign in\",\"readyText\":\"Welcome\"}").getAsJsonObject();
        var login = resolver.resolve(next.reference(), first.targetOrigin(), fields, "synthetic-run");
        org.junit.jupiter.api.Assertions.assertNull(login.password());
        assertEquals("fixture-password", login.release(first.targetOrigin()).password());
        assertEquals("Account", login.usernameLabel());
        assertFalse(login.toString().contains("fixture-password"));
        assertEquals("fixture-password", service.resolve(next.reference(), first.targetOrigin(), "test-run").password());
        assertThrows(ManagedCredentialService.CredentialException.class, () -> service.save("admin-test", first.id(), write));
        service.revoke("admin-test", first.id(), 2);
        org.junit.jupiter.api.Assertions.assertTrue(service.revision(first.reference()).revoked());
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(first.reference(), first.targetOrigin(), "test-run"));
    }

    @Test
    void sharesOneRevisionThroughExplicitBindingsWithoutExpandingLegacyOrFrozenGrants() throws Exception {
        var service = service();
        var credential = service.save("admin-test", null, new ManagedCredentialService.Write(
                "Shared synthetic", "WEB_LOGIN", null, "fixture-user", "fixture-password", 0));
        var sql = new JdbcTemplate(source);
        String original = sql.queryForObject("select encrypted_payload from hzb_managed_credential_revision", String.class);
        var a = service.bindTarget("admin-test", credential.reference(), "http://127.0.0.1:18765/login");
        var b = service.bindTarget("admin-test", credential.reference(), "http://localhost:18766/login");
        assertEquals(original, sql.queryForObject("select encrypted_payload from hzb_managed_credential_revision", String.class));
        assertEquals(1, sql.queryForObject("select count(*) from hzb_managed_credential_revision", Integer.class));
        assertEquals(a.reference(), service.bindTarget("admin-test", credential.reference(), a.targetOrigin()).reference());
        assertEquals(2, service.revision(credential.reference()).bindings().size());
        assertEquals("fixture-user", service.resolve(credential.reference(), a.reference(), a.targetOrigin(), "run-a").username());
        assertEquals("fixture-user", service.resolve(credential.reference(), b.reference(), b.targetOrigin(), "run-b").username());
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(credential.reference(), a.reference(), b.targetOrigin(), "redirect"));
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(credential.reference(), "http://127.0.0.1:18765", "legacy-run"));
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.bindTarget("", credential.reference(), "https://third.invalid"));
        var next = service.save("admin-test", credential.id(), new ManagedCredentialService.Write(
                "Shared synthetic", "WEB_LOGIN", null, null, "rotated-fixture", 1));
        assertEquals("fixture-password", service.resolve(credential.reference(), a.reference(), a.targetOrigin(), "frozen").password());
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(next.reference(), a.reference(), a.targetOrigin(), "wrong-revision"));
        service.revokeTarget("admin-test", credential.reference(), a.reference());
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(credential.reference(), a.reference(), a.targetOrigin(), "revoked"));
        assertEquals("fixture-password", service.resolve(credential.reference(), b.reference(), b.targetOrigin(), "still-b").password());
        service.revoke("admin-test", credential.id(), 2);
        assertThrows(ManagedCredentialService.CredentialException.class,
                () -> service.resolve(credential.reference(), b.reference(), b.targetOrigin(), "revoked-all"));
    }

    @Test
    void pendingLoginRechecksGrantAndCredentialRevocationBeforeReleasingSecret() throws Exception {
        var service = service();
        var credential = service.save("admin-test", null, new ManagedCredentialService.Write(
                "Deferred synthetic", "WEB_LOGIN", null, "fixture-user", "fixture-password", 0));
        var grant = service.bindTarget("admin-test", credential.reference(), "https://fixture.invalid/login");
        var resolver = new BrowserInspectionCredentialResolver(new BrowserRuntimeProperties(), service);
        var fields = JsonParser.parseString("{\"mode\":\"ai\",\"readyText\":\"Workspace\"}").getAsJsonObject();
        var pending = resolver.resolve(credential.reference(), grant.reference(), grant.targetOrigin(), fields, "pending-grant");
        org.junit.jupiter.api.Assertions.assertNull(pending.password());
        service.revokeTarget("admin-test", credential.reference(), grant.reference());
        assertEquals("CREDENTIAL_BINDING_REVOKED", assertThrows(ManagedCredentialService.CredentialException.class,
                () -> pending.release(grant.targetOrigin())).getMessage());
        var replacement = service.bindTarget("admin-test", credential.reference(), grant.targetOrigin());
        var second = resolver.resolve(credential.reference(), replacement.reference(), grant.targetOrigin(), fields, "pending-credential");
        service.revoke("admin-test", credential.id(), 1);
        assertEquals("CREDENTIAL_REVOKED", assertThrows(ManagedCredentialService.CredentialException.class,
                () -> second.release(grant.targetOrigin())).getMessage());
        assertEquals(0, new JdbcTemplate(source).queryForObject(
                "select count(*) from hzb_managed_credential_audit where action='RESOLVED'", Integer.class));
        assertFalse(pending.toString().contains("fixture-password"));
    }

    @Test
    void ciphertextCannotBeMovedToAnotherRevisionAndMissingKeyFailsClosed() {
        var cipher = new CredentialCipher(() -> "synthetic-key-12");
        var encrypted = cipher.encrypt("credential@1", "fixture-password");
        assertEquals("fixture-password", cipher.decrypt("credential@1", encrypted));
        assertThrows(ManagedCredentialService.CredentialException.class, () -> cipher.decrypt("credential@2", encrypted));
        var unavailable = new CredentialCipher(() -> null);
        assertFalse(unavailable.available());
        assertThrows(ManagedCredentialService.CredentialException.class, () -> unavailable.encrypt("id", "fixture-password"));
    }
}
