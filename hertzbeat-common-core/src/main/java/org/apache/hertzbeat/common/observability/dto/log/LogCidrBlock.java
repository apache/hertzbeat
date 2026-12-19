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

package org.apache.hertzbeat.common.observability.dto.log;

import com.google.common.net.InetAddresses;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.List;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/** Numeric IPv4 or IPv6 network with host bits cleared and a family-specific prefix length. */
public record LogCidrBlock(String network, int prefixLength) {
    private static final Pattern ADDRESS = Pattern.compile("[0-9A-Fa-f:.]{2,45}");
    private static final Pattern PREFIX = Pattern.compile("[0-9]{1,3}");

    public LogCidrBlock {
        byte[] bytes = addressBytes(network);
        if (bytes == null || prefixLength < 0 || prefixLength > bytes.length * Byte.SIZE) {
            throw new IllegalArgumentException("Invalid CIDR block");
        }
        int whole = prefixLength / Byte.SIZE;
        if (whole < bytes.length) {
            bytes[whole] &= (byte) prefixMask(prefixLength);
            Arrays.fill(bytes, whole + 1, bytes.length, (byte) 0);
        }
        try {
            InetAddress base = bytes.length == 4 ? InetAddress.getByAddress(bytes) : Inet6Address.getByAddress(null, bytes, -1);
            network = InetAddresses.toAddrString(base);
        } catch (UnknownHostException impossible) {
            throw new IllegalArgumentException("Invalid CIDR address width", impossible);
        }
    }

    public static LogCidrBlock parse(String literal) {
        int slash = literal.indexOf('/');
        if (slash < 0 || !PREFIX.matcher(literal.substring(slash + 1)).matches()) {
            throw new IllegalArgumentException("Invalid CIDR prefix");
        }
        return new LogCidrBlock(literal.substring(0, slash), Integer.parseInt(literal.substring(slash + 1)));
    }

    public String cidr() {
        return network + "/" + prefixLength;
    }

    public boolean ipv6() {
        return network.indexOf(':') >= 0;
    }

    /** Compile once per subscription and share each candidate's bytes across the subnet checks. */
    public static Predicate<String> matcher(List<LogCidrBlock> blocks) {
        var prefixes = blocks.stream().map(LogCidrBlock::prefixMatcher).toList();
        return text -> {
            byte[] candidate = addressBytes(text);
            return candidate != null && prefixes.stream().anyMatch(prefix -> prefix.test(candidate));
        };
    }

    private Predicate<byte[]> prefixMatcher() {
        byte[] base = addressBytes(network);
        int whole = prefixLength / Byte.SIZE;
        int mask = prefixMask(prefixLength);
        return candidate -> candidate.length == base.length && Arrays.equals(base, 0, whole, candidate, 0, whole)
                && (mask == 0 || ((base[whole] ^ candidate[whole]) & mask) == 0);
    }

    private static int prefixMask(int bits) {
        return (0xff << (Byte.SIZE - bits % Byte.SIZE)) & 0xff;
    }

    private static byte[] addressBytes(String text) {
        if (text == null || !ADDRESS.matcher(text).matches() || !InetAddresses.isInetAddress(text)) {
            return null;
        }
        byte[] bytes = InetAddresses.forString(text).getAddress();
        if (bytes.length == 4 && text.indexOf(':') >= 0) {
            // Java represents mapped IPv6 literals as Inet4Address. Restore their original address family.
            byte[] mapped = new byte[16];
            mapped[10] = (byte) 0xff;
            mapped[11] = (byte) 0xff;
            System.arraycopy(bytes, 0, mapped, 12, bytes.length);
            return mapped;
        }
        return bytes;
    }
}
