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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import com.google.gson.JsonObject;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserInspectionCredentialResolverTest {

    @TempDir
    Path home;

    @Test
    void aiDescriptorDoesNotDecryptUntilWorkerOriginAdmission() {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var service = new ManagedCredentialService(null, null, null) {
            @Override public View revision(String ref) {
                return new View("synthetic", 1, "Synthetic", "WEB_LOGIN", "https://fixture.example:443", "s***", false, 1);
            }

            @Override public Payload resolve(String ref, String binding, String target, String run) {
                calls.incrementAndGet();
                assertEquals("https://fixture.example", target);
                return new Payload("synthetic-user", "synthetic-password");
            }
        };
        var properties = new BrowserRuntimeProperties();
        properties.setHome(home);
        var resolver = new BrowserInspectionCredentialResolver(properties, service);
        var locators = new JsonObject();
        locators.addProperty("mode", "ai");
        locators.addProperty("readyText", "Workspace");
        var descriptor = resolver.resolve("cred:00000000-0000-4000-8000-000000000001@1", "https://fixture.example/login", locators, "run");
        assertEquals(0, calls.get());
        assertNull(descriptor.username());
        assertEquals("ai", descriptor.mode());
        assertEquals("synthetic-user", descriptor.release("https://fixture.example").username());
        assertEquals(1, calls.get());
        assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class, () -> descriptor.release("https://other.example"));
        assertEquals(1, calls.get());
    }

    @Test
    void resolvesOnlyTheExplicitReferenceAndOriginWithoutDiagnosticDisclosure() throws Exception {
        writeCredential();
        var resolver = resolver();
        assertNull(resolver.resolve("", "https://fixture.example/"));
        var login = resolver.resolve("synthetic", "https://fixture.example/path");
        assertEquals("synthetic-user", login.username());
        assertEquals("BrowserInspectionLogin[REDACTED]", login.toString());
        assertEquals("CREDENTIAL_ORIGIN_MISMATCH", assertThrows(
                BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> resolver.resolve("synthetic", "https://other.example/")).code());
    }

    @Test
    void rejectsPathTraversalPublicPermissionsAndSymlinks() throws Exception {
        Path file = writeCredential();
        var resolver = resolver();
        assertEquals("INVALID_CREDENTIAL_REFERENCE", assertThrows(
                BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> resolver.resolve("../synthetic", "https://fixture.example/")).code());
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-r--r--"));
        assertEquals("CREDENTIAL_PERMISSIONS_UNSAFE", assertThrows(
                BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> resolver.resolve("synthetic", "https://fixture.example/")).code());
        Files.createSymbolicLink(file.resolveSibling("linked.json"), file);
        assertEquals("CREDENTIAL_NOT_FOUND", assertThrows(
                BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> resolver.resolve("linked", "https://fixture.example/")).code());
    }

    private BrowserInspectionCredentialResolver resolver() {
        var properties = new BrowserRuntimeProperties();
        properties.setHome(home);
        return new BrowserInspectionCredentialResolver(properties);
    }

    private Path writeCredential() throws Exception {
        Path file = home.resolve("data/browser-runtime/credentials/synthetic.json");
        Files.createDirectories(file.getParent());
        Files.setPosixFilePermissions(file.getParent(), PosixFilePermissions.fromString("rwx------"));
        Files.writeString(file, """
                {"origin":"https://fixture.example","username":"synthetic-user","password":"synthetic-password",
                 "usernameLabel":"Test username","passwordLabel":"Test password","submitLabel":"Sign in",
                 "readyText":"Account overview"}
                """);
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        return file;
    }
}
