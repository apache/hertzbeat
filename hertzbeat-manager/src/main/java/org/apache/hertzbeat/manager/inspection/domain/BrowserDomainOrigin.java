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

import java.net.IDN;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Navigation permission identity: scheme, DNS host without its optional root dot, and effective port; never a target URL. */
public final class BrowserDomainOrigin {
    private BrowserDomainOrigin() { }

    public static String canonical(String origin) {
        try {
            if (origin == null || origin.length() > 1024 || origin.chars().anyMatch(value -> value <= 32)
                    || origin.indexOf('\\') >= 0 || origin.indexOf('%') >= 0) throw invalid();
            var uri = new URI(origin);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!("http".equals(scheme) || "https".equals(scheme)) || uri.isOpaque() || uri.getRawUserInfo() != null
                    || uri.getRawQuery() != null || uri.getRawFragment() != null || uri.getRawAuthority() == null
                    || !("".equals(uri.getRawPath()) || "/".equals(uri.getRawPath()))) throw invalid();
            String authority = uri.getRawAuthority();
            if (authority.indexOf('@') >= 0) throw invalid();
            String host;
            String port = "";
            if (authority.startsWith("[")) {
                int end = authority.indexOf(']');
                if (end < 0 || end + 1 < authority.length() && authority.charAt(end + 1) != ':') throw invalid();
                InetAddress literal = InetAddress.ofLiteral(authority.substring(1, end));
                if (!(literal instanceof Inet6Address)) throw invalid();
                host = "[" + literal.getHostAddress() + "]";
                if (end + 1 < authority.length()) port = authority.substring(end + 2);
            } else {
                int colon = authority.indexOf(':');
                if (colon != authority.lastIndexOf(':')) throw invalid();
                String inputHost = colon < 0 ? authority : authority.substring(0, colon);
                host = IDN.toASCII(inputHost, IDN.USE_STD3_ASCII_RULES).toLowerCase(Locale.ROOT);
                boolean trailingDot = host.endsWith(".");
                if (trailingDot) host = host.substring(0, host.length() - 1);
                if (host.isEmpty() || host.length() > 253) throw invalid();
                if (inputHost.endsWith(".")) inputHost = inputHost.substring(0, inputHost.length() - 1);
                // Reject IDNA2003 deviations rather than approve a different host than a browser using UTS46.
                if (inputHost.chars().anyMatch(value -> value > 127)
                        && !IDN.toUnicode(host).toLowerCase(Locale.ROOT).equals(inputHost.toLowerCase(Locale.ROOT))) throw invalid();
                // Browsers interpret shortened, octal and hexadecimal numeric hosts as IP addresses.
                if (host.matches("(?i)(?:.*\\.)?(?:[0-9]+|0x[0-9a-f]*)")) {
                    String[] octets = host.split("\\.", -1);
                    if (octets.length != 4) throw invalid();
                    for (String octet : octets) {
                        if (!octet.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(octet) > 255) throw invalid();
                    }
                }
                if (colon >= 0) port = authority.substring(colon + 1);
            }
            boolean explicitPort = authority.endsWith(":" + port);
            if (explicitPort && !port.matches("[0-9]{1,5}")) throw invalid();
            int number = port.isEmpty() ? ("https".equals(scheme) ? 443 : 80) : Integer.parseInt(port);
            if (number < 1 || number > 65535) throw invalid();
            return scheme + "://" + host + ":" + number;
        } catch (IllegalArgumentException | URISyntaxException exception) {
            throw invalid();
        }
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_DOMAIN_ORIGIN_INVALID"); }
}
