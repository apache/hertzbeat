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

package org.apache.hertzbeat.manager.service.logs;

import java.util.HashMap;
import java.util.Map;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository;
import org.apache.hertzbeat.warehouse.store.history.tsdb.LogIssuePopulation;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class LogErrorIssueTest {
    private static LogEntry crash(String message, String trace, String version) {
        return LogEntry.builder().severityNumber(21).timeUnixNano(123000000L)
                .resource(Map.of("service.name", "invoice", "service.namespace", "billing", "service.version", version))
                .attributes(new HashMap<>(Map.of("exception.type", "LookupError", "exception.stacktrace", trace, "exception.message", message)))
                .body("Worker crashed").build();
    }

    @Test
    void groupsPythonCrashesAcrossReleasesAndSeparatesCausesAndThrowSites() {
        var first = crash("Invoice missing for 'R-17'", "  File \"/v1/main.py\", line 2, in start\n  File \"/v1/app.py\", line 12, in dispatch", "1");
        var later = crash("Invoice missing for 'R-99'", "  File \"/v2/worker.py\", line 3, in start\n  File \"/v2/app.py\", line 23, in dispatch", "2");
        var key = LogIssueFingerprint.identify(first).key();
        assertEquals(key, LogIssueFingerprint.identify(later).key());
        later.getAttributes().put("exception.message", "Invoice closed for 'R-99'");
        assertNotEquals(key, LogIssueFingerprint.identify(later).key());
        later.getAttributes().put("exception.message", "Invoice missing for 'R-17'");
        later.getAttributes().put("exception.stacktrace", "  File \"/v2/app.py\", line 23, in export");
        assertNotEquals(key, LogIssueFingerprint.identify(later).key());
    }

    @Test
    void usesExactCustomStringInsideTheServiceAndTracksUnidentifiedUsers() {
        var item = crash("a", "unparsed", "v1");
        assertNull(LogIssueFingerprint.identify(item));
        item.getAttributes().put("error.fingerprint", " Manual ");
        var key = LogIssueFingerprint.identify(item).key();
        item.getAttributes().put("exception.message", "b");
        assertEquals(key, LogIssueFingerprint.identify(item).key());
        item.getAttributes().put("error.fingerprint", "Manual");
        assertNotEquals(key, LogIssueFingerprint.identify(item).key());
        item.getAttributes().put("error.fingerprint", " Manual ");
        item.setResource(Map.of("service.name", "other", "service.namespace", "billing"));
        assertNotEquals(key, LogIssueFingerprint.identify(item).key());
        item.getAttributes().put("usr.id", "42");
        item.getAttributes().put("user.id", "43");
        assertNull(LogIssueFingerprint.user(item));
    }

    @Test
    void distinguishesNestedCausesAndIgnoresReleaseLineNumbers() {
        String wrapper = "RuntimeException: dispatch failed\n    at Job.run(Job.java:13)\nCaused by: java.lang.IllegalStateException: ";
        String closed = wrapper + "invoice closed\n    at Ledger.check(Ledger.java:18)";
        String missing = closed.replace("invoice closed", "invoice missing");
        var one = LogIssueFingerprint.identify(crash("dispatch failed", closed, "1"));
        assertEquals("invoice closed", one.message());
        assertEquals("Ledger.java · Ledger.check", one.frame());
        assertNotEquals(one.key(), LogIssueFingerprint.identify(crash("dispatch failed", missing, "1")).key());
        assertEquals(one.key(), LogIssueFingerprint.identify(crash("dispatch failed", closed.replace(":18", ":33"), "2")).key());
    }

    @Test
    void prefersTypedTracebackMessagesOverWrapperText() {
        String trace = "Traceback (most recent call last):\n  File \"worker.py\", line 12, in send\nLookupError: closed";
        var entry = crash("unused", trace, "1");
        entry.getAttributes().remove("exception.message");
        var issue = LogIssueFingerprint.identify(entry);
        assertEquals("closed", issue.message());
        entry.getAttributes().put("exception.stacktrace", trace.replace(": closed", ": missing"));
        assertNotEquals(issue.key(), LogIssueFingerprint.identify(entry).key());
    }

    @Test
    void resolvesElidedJvmFramesAcrossNestedCauses() {
        String stack = "Exception: dispatch failed\n\tat Job.run(Job.java:13)\n\tat Job.main(Job.java:16)"
                + "\nCaused by: Exception: loading\n\tat Store.load(Store.java:5)\n\t... 1 more"
                + "\nCaused by: IllegalArgumentException: invoice missing\n\t... 1 more";
        var cause = LogIssueFingerprint.identify(crash("dispatch failed", stack, "1"));
        assertEquals("invoice missing", cause.message());
        assertEquals("Job.java · Job.main", cause.frame());
        assertNull(LogIssueFingerprint.identify(crash("dispatch failed", stack.replace("1 more", "9 more"), "1")));
    }

    @Test
    void recognizesJavascriptFramesAndExactLongOverrides() {
        var item = crash("invoice missing", "Error: invoice missing\n    at lookup (/srv/v1/invoice.js:10:8)", "1");
        var first = LogIssueFingerprint.identify(item);
        assertEquals("invoice.js · lookup", first.frame());
        item.getAttributes().put("exception.stacktrace", "lookup@/srv/v2/invoice.js:22:4");
        assertEquals(first.key(), LogIssueFingerprint.identify(item).key());
        String exact = "case ".repeat(60) + "A";
        item.getAttributes().put("error.fingerprint", exact);
        assertEquals(exact, LogIssueFingerprint.identify(item).explicitFingerprint());
        String key = LogIssueFingerprint.identify(item).key();
        item.getAttributes().put("error.fingerprint", exact.toLowerCase(java.util.Locale.ROOT));
        assertNotEquals(key, LogIssueFingerprint.identify(item).key());
    }

    @Test
    void excludesConflictingFlatAndNestedIdentityClaims() {
        var item = crash("cause", "trace", "1");
        item.getAttributes().put("user", Map.of("id", "a"));
        item.getAttributes().put("user.id", "b");
        assertNull(LogIssueFingerprint.user(item));
        item.getAttributes().put("user.id", "a");
        assertEquals("a", LogIssueFingerprint.user(item));
        item.setBody(Map.of("usr", Map.of("id", "different"), "session", Map.of("id", "real-session")));
        assertNull(LogIssueFingerprint.user(item));
        assertEquals("real-session", LogIssueFingerprint.session(item));
    }

    @Test
    void allowsStartupWithNoNativeInvestigationReader() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean(LogQueryService.class, () -> mock(LogQueryService.class));
            context.registerBean(LogIssueCatalog.class, () -> new LogIssueCatalog(new JdbcTemplate()));
            context.registerBean(LogIssueLifecycle.class, () -> mock(LogIssueLifecycle.class));
            context.register(LogErrorIssueService.class);
            context.refresh();
            assertNotNull(context.getBean(LogErrorIssueService.class));
        }
    }

    @Test
    void keepsAnUnaddressableContributorWhenAnotherRecordClaimsItsLabel() {
        var row = crash("missing", "at Invoice.lookup(Invoice.java:8)", "1");
        row.getAttributes().put("log", Map.of("record", Map.of("uid", "other-record")));
        var logs = mock(LogQueryService.class);
        var catalog = mock(LogIssueCatalog.class);
        var reader = mock(InvestigationQueryRepository.class);
        var dependencies = new DefaultListableBeanFactory();
        dependencies.registerSingleton("reader", reader);
        var service = new LogErrorIssueService(logs, catalog, mock(LogIssueLifecycle.class), dependencies.getBeanProvider(InvestigationQueryRepository.class));
        var query = mock(LogQueryService.FacetQuery.class);
        when(query.start()).thenReturn(122L);
        when(query.end()).thenReturn(124L);
        UUID id = UUID.randomUUID();
        when(query.workspaceId()).thenReturn("default");
        when(catalog.fingerprint("default", "external", id)).thenReturn(LogIssueFingerprint.identify(row).key());
        when(logs.errorIssueRecords(query, null)).thenReturn(new LogIssuePopulation(false, List.of(row)));
        var detail = service.detail(query, "external", null, id, 0);
        assertEquals(1, detail.occurrences());
        assertNull(detail.items().getFirst().uid());
        assertEquals("unresolved", detail.items().getFirst().destination());
        verifyNoInteractions(reader);
    }
}
