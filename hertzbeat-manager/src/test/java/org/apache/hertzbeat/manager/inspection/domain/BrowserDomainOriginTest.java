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

package org.apache.hertzbeat.manager.inspection.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.junit.jupiter.api.Test;

class BrowserDomainOriginTest {
    @Test
    void canonicalizesExactOriginsWithoutDnsOrSuffixGrants() {
        assertEquals("https://login.example:443", BrowserDomainOrigin.canonical("HTTPS://LOGIN.Example/"));
        assertEquals("https://login.example:443", BrowserDomainOrigin.canonical("HTTPS://LOGIN.Example./"));
        assertEquals("https://xn--bcher-kva.example:8443", BrowserDomainOrigin.canonical("https://b\u00fccher.example:8443"));
        assertEquals("http://127.0.0.1:80", BrowserDomainOrigin.canonical("http://127.0.0.1"));
        assertEquals("http://127.0.0.1:80", BrowserDomainOrigin.canonical("http://127.0.0.1."));
        assertEquals("http://[0:0:0:0:0:0:0:1]:8080", BrowserDomainOrigin.canonical("http://[::1]:8080/"));
        assertEquals("https://a.login.example:443", BrowserDomainOrigin.canonical("https://a.login.example"));
        assertEquals("http://0xg:80", BrowserDomainOrigin.canonical("http://0xg"));
    }

    @Test
    void rejectsTargetUrlsCredentialsAmbiguousHostsAndNonHttpSchemesWithFixedErrors() {
        for (String value : List.of("https://login.example/callback", "https://login.example/?code=synthetic-secret",
                "https://login.example/#synthetic-secret", "https://user:synthetic-secret@login.example", "//login.example",
                "ftp://login.example", "data:text/plain,fixture", "https://*.example", "https://login.example:",
                "https://login.example:0", "https://login.example:65536", "https://login.example:1.5", "https://login.example\\evil",
                "https://%65xample.com", "http://127.1", "http://0177.0.0.1", "http://0x7f000001", "http://2130706433",
                "http://0x", "http://0X", "http://0x.0x.0x.0x", "http://example.0x",
                "http://[fe80::1%25eth0]", "https://fa\u00df.example", "https://login..example", "https://login.example..", " https://login.example", "https://login.example\n")) {
            assertEquals("BROWSER_DOMAIN_ORIGIN_INVALID", assertThrows(IllegalArgumentException.class,
                    () -> BrowserDomainOrigin.canonical(value)).getMessage());
        }
        assertThrows(IllegalArgumentException.class, () -> BrowserDomainOrigin.canonical(null));
        assertThrows(IllegalArgumentException.class, () -> BrowserDomainOrigin.canonical("https://" + "a".repeat(254)));
    }
}
