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

import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.List;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

class BrowserSessionStoreTest {
    private JdbcTemplate sql;
    private BrowserSessionStore store;

    @BeforeEach
    void createDatabase() {
        var source = PublicB200Schema.fresh("session");
        sql = new JdbcTemplate(source);
        store = new BrowserSessionStore(sql, new TransactionTemplate(new DataSourceTransactionManager(source)), new CredentialCipher(() -> "synthetic-key-12"));
    }

    @Test
    void sessionCatalogRetainsBusinessRoutesAndProtectsHistoricOpaqueEntries() {
        String route = "https://fixture.test/workspace?env=prod#/dashboard";
        var session = store.create("operator", new BrowserSessionStore.Write("Dashboard", route, "Ready", List.of(), "", 60));
        assertEquals(route, store.list().getFirst().loginUrl());

        String callback = "https://fixture.test/callback?state=fixture";
        sql.update("update hzb_browser_session set login_url=? where id=?", callback, session.id());
        assertEquals(session.targetOrigin(), store.list().getFirst().loginUrl());
        assertEquals(callback, store.state(session.id(), route).view().loginUrl());
    }

    @Test
    void newSessionsRequireReusableLoginEntries() {
        var write = new BrowserSessionStore.Write("Dashboard", "https://fixture.test/callback?code=fixture",
                "Ready", List.of(), "", 60);
        assertThrows(IllegalArgumentException.class, () -> store.create("operator", write));
        assertEquals(0, sql.queryForObject("select count(*) from hzb_browser_session", Integer.class));
    }

    @Test void sharedCredentialKeepsSeparateSiteStateAndGrantReferences() throws Exception {
        String credential = "cred:" + UUID.randomUUID() + "@1";
        String grantA = "grant:" + UUID.randomUUID();
        String grantB = "grant:" + UUID.randomUUID();
        var a = store.create("operator", new BrowserSessionStore.Write("Site A", "https://a.test/login", "Ready", List.of(), credential, 60, grantA));
        var b = store.create("operator", new BrowserSessionStore.Write("Site B", "https://b.test/login", "Ready", List.of(), credential, 60, grantB));
        String state = "{\"cookies\":[{\"name\":\"session\",\"value\":\"dummy-a\",\"domain\":\"a.test\"}],\"origins\":[]}";
        store.complete("operator", a.id(), 0, state);
        assertEquals(grantA, store.get(a.id()).credentialBindingRef());
        assertEquals(grantB, store.get(b.id()).credentialBindingRef());
        assertNull(store.state(b.id(), "https://b.test/home").storageState());
        assertThrows(IllegalArgumentException.class, () -> store.state(a.id(), "https://b.test/home"));
        assertThrows(IllegalArgumentException.class, () -> store.complete("operator", b.id(), 0, state));
        assertEquals(state, store.state(a.id(), "https://a.test/home").storageState());
    }

    @Test void expiredAutomaticSessionCanReloginButChallengeRequiresHuman() throws Exception {
        var view = store.create("operator", new BrowserSessionStore.Write("Automatic synthetic", "https://fixture.test/login", "Workspace", List.of(), "cred:" + UUID.randomUUID() + "@1", 60));
        String state = "{\"cookies\":[],\"origins\":[]}";
        store.complete("operator", view.id(), 0, state);
        store.invalidate(view.id(), 1, "AUTH_EXPIRED");
        store.invalidate(view.id(), 1, "AUTH_EXPIRED");
        assertEquals("NEEDS_LOGIN", store.get(view.id()).status());
        assertEquals(0, store.get(view.id()).issueSequence());
        assertNull(store.state(view.id(), "https://fixture.test/home").storageState());
        store.complete("inspection:next", view.id(), 1, state);
        store.invalidate(view.id(), 1, "AUTH_EXPIRED");
        assertEquals("READY", store.get(view.id()).status());
        store.invalidate(view.id(), 2, "LOGIN_HUMAN_REQUIRED");
        store.invalidate(view.id(), 2, "LOGIN_HUMAN_REQUIRED");
        assertEquals(1, store.get(view.id()).issueSequence());
        assertThrows(IllegalArgumentException.class, () -> store.state(view.id(), "https://fixture.test/home"));
    }

    @Test void encryptsStateAndDeduplicatesInvalidationWithoutInvalidatingRenewal() throws Exception {
        var view = store.create("operator", new BrowserSessionStore.Write("Synthetic", "https://fixture.test/login", "Workspace", List.of(), "", 60));
        String state = "{\"cookies\":[{\"name\":\"auth\",\"value\":\"fictional-session\",\"domain\":\"fixture.test\"}],\"origins\":[]}";
        assertThrows(IllegalArgumentException.class, () -> store.complete("operator", view.id(), 0,
                state.replace("fixture.test", "other.test")));
        assertThrows(IllegalArgumentException.class, () -> store.revoke("", view.id()));
        store.complete("operator", view.id(), 0, state);
        assertFalse(sql.queryForObject("select encrypted_state from hzb_browser_session", String.class).contains("fictional-session"));
        assertFalse(store.list().toString().contains("fictional-session"));
        assertEquals(state, store.state(view.id(), "https://fixture.test/home").storageState());
        assertThrows(IllegalArgumentException.class, () -> store.state(view.id(), "https://other.test"));
        store.invalidate(view.id(), 1, "AUTH_EXPIRED");
        store.invalidate(view.id(), 1, "AUTH_EXPIRED");
        assertEquals(1, store.get(view.id()).issueSequence());
        assertEquals("AUTH_REQUIRED", store.get(view.id()).status());
        assertThrows(IllegalArgumentException.class, () -> store.state(view.id(), "https://fixture.test"));
        store.complete("operator", view.id(), 1, state);
        store.invalidate(view.id(), 1, "AUTH_EXPIRED");
        assertEquals("READY", store.get(view.id()).status());
        assertEquals(2, store.get(view.id()).generation());
        store.revoke("operator", view.id());
        assertEquals("REVOKED", store.get(view.id()).status());
        assertNull(sql.queryForObject("select encrypted_state from hzb_browser_session", String.class));
    }
}
