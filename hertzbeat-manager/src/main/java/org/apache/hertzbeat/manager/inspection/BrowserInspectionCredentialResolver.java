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

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;
import org.springframework.beans.factory.annotation.Autowired;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Set;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.springframework.stereotype.Component;

/** Resolves an explicitly pinned managed credential or legacy file for its exact target origin. */
@Component
public class BrowserInspectionCredentialResolver {

    private static final Set<PosixFilePermission> PRIVATE_PERMISSIONS = Set.of(
            PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
    private static final Set<PosixFilePermission> PRIVATE_DIRECTORY_PERMISSIONS = Set.of(
            PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE);
    private final Path directory;
    private final ManagedCredentialService managed;

    public BrowserInspectionCredentialResolver(BrowserRuntimeProperties properties) { this(properties, null); }

    @Autowired
    public BrowserInspectionCredentialResolver(BrowserRuntimeProperties properties, ManagedCredentialService managed) {
        this.managed = managed;
        directory = properties.getHome().toAbsolutePath().normalize().resolve("data/browser-runtime/credentials");
    }

    /** Graphon supplies only the reference and non-secret locators; decrypted values stay in the browser pipe. */
    public BrowserInspectionLogin resolve(String reference, String targetUrl, JsonObject locators, String runId) {
        return resolve(reference, "", targetUrl, locators, runId);
    }

    public void authorize(String reference, String binding, String targetUrl) {
        if (managed == null) throw invalid("CREDENTIAL_UNAVAILABLE");
        managed.authorize(reference, binding, targetUrl);
    }

    public BrowserInspectionLogin resolve(String reference, String binding, String targetUrl, JsonObject locators, String runId) {
        if (reference == null || !reference.startsWith("cred:")) {
            if (binding != null && !binding.isBlank()) throw invalid("INVALID_CREDENTIAL_BINDING");
            return resolve(reference, targetUrl);
        }
        if (managed == null) throw invalid("CREDENTIAL_UNAVAILABLE");
        try {
            String mode = locators != null && locators.has("mode") ? locators.get("mode").getAsString() : "manual";
            if (!Set.of("manual", "ai").contains(mode)) throw invalid("INVALID_LOGIN_CONFIGURATION");
            String username = "ai".equals(mode) ? "" : label(locators, "usernameLabel");
            String password = "ai".equals(mode) ? "" : label(locators, "passwordLabel");
            String submit = "ai".equals(mode) ? "" : label(locators, "submitLabel");
            String ready = label(locators, "readyText");
            managed.authorize(reference, binding, targetUrl);
            return BrowserInspectionLogin.deferred(targetUrl, mode, username, password, submit, ready, actualOrigin -> {
                if (!ManagedCredentialService.origin(targetUrl).equals(ManagedCredentialService.origin(actualOrigin))) throw invalid("CREDENTIAL_TARGET_MISMATCH");
                var payload = managed.resolve(reference, binding, actualOrigin, runId);
                return new BrowserInspectionLogin(actualOrigin, payload.username(), payload.password(), username, password, submit, ready);
            });
        } catch (ManagedCredentialService.CredentialException failure) {
            throw invalid(failure.getMessage());
        }
    }

    private String label(JsonObject locators, String key) {
        if (locators == null || !locators.has(key) || !locators.get(key).isJsonPrimitive()
                || !locators.get(key).getAsJsonPrimitive().isString() || !valid(locators.get(key).getAsString())) throw invalid("LOGIN_LOCATOR_REQUIRED");
        return locators.get(key).getAsString();
    }

    public BrowserInspectionLogin resolve(String reference, String targetUrl) {
        if (reference == null || reference.isBlank()) return null;
        if (!reference.matches("[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}")) throw invalid("INVALID_CREDENTIAL_REFERENCE");
        Path file = directory.resolve(reference + ".json");
        try {
            for (Path path = directory; path != null && !path.equals(directory.getParent().getParent().getParent());
                    path = path.getParent()) {
                if (Files.isSymbolicLink(path)) throw invalid("CREDENTIAL_PERMISSIONS_UNSAFE");
            }
            if (Files.isSymbolicLink(directory) || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
                throw invalid("CREDENTIAL_NOT_FOUND");
            }
            if (!PRIVATE_PERMISSIONS.containsAll(Files.getPosixFilePermissions(file, LinkOption.NOFOLLOW_LINKS))
                    || !PRIVATE_DIRECTORY_PERMISSIONS.containsAll(
                            Files.getPosixFilePermissions(directory, LinkOption.NOFOLLOW_LINKS))) {
                throw invalid("CREDENTIAL_PERMISSIONS_UNSAFE");
            }
            if (Files.size(file) > 8_192) throw invalid("CREDENTIAL_DOCUMENT_INVALID");
            BrowserInspectionLogin login = new Gson().fromJson(Files.readString(file), BrowserInspectionLogin.class);
            if (login == null || !valid(login.username()) || !valid(login.password()) || !valid(login.usernameLabel())
                    || !valid(login.passwordLabel()) || !valid(login.submitLabel()) || !valid(login.readyText())) {
                throw invalid("CREDENTIAL_DOCUMENT_INVALID");
            }
            if (!origin(targetUrl).equals(origin(login.origin()))) throw invalid("CREDENTIAL_ORIGIN_MISMATCH");
            return login;
        } catch (BrowserInspectionPlanAdapter.PlanValidationException rejected) {
            throw rejected;
        } catch (IOException | RuntimeException unavailable) {
            // Never expose a JSON parse excerpt, file path, or credential value in an API error.
            throw invalid("CREDENTIAL_UNAVAILABLE");
        }
    }

    private static boolean valid(String value) {
        return value != null && !value.isBlank() && value.length() <= 500;
    }

    private static String origin(String value) {
        URI uri = URI.create(value);
        if (!Set.of("https", "http").contains(uri.getScheme()) || uri.getHost() == null
                || uri.getUserInfo() != null) throw invalid("CREDENTIAL_DOCUMENT_INVALID");
        int port = uri.getPort() < 0 ? ("https".equals(uri.getScheme()) ? 443 : 80) : uri.getPort();
        return uri.getScheme() + "://" + uri.getHost().toLowerCase(java.util.Locale.ROOT) + ":" + port;
    }

    private static BrowserInspectionPlanAdapter.PlanValidationException invalid(String code) {
        return new BrowserInspectionPlanAdapter.PlanValidationException(code);
    }
}
