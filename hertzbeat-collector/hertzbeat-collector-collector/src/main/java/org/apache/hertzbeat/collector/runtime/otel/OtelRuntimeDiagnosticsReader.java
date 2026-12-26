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

package org.apache.hertzbeat.collector.runtime.otel;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode;

/** Reads only a bounded Runtime diagnostic tail and emits stable categories or redacted summaries. */
public class OtelRuntimeDiagnosticsReader {

    private static final int MAXIMUM_TAIL_BYTES = 64 * 1024;
    private static final int MAXIMUM_STATUS_MESSAGE_LENGTH = 512;
    private static final Pattern AUTHORIZATION = Pattern.compile(
            "(?i)authorization\\s*[:=]\\s*(?:bearer\\s+)?[^\\s,;}]+"
    );
    private static final Pattern BEARER = Pattern.compile("(?i)bearer\\s+[^\\s,;}]+");
    private static final Pattern CERTIFICATE = Pattern.compile(
            "-----BEGIN [^-]+-----.*?-----END [^-]+-----", Pattern.DOTALL);
    private static final Pattern SIGNAL = Pattern.compile("\"otelcol\\.signal\"\\s*:\\s*\"(metrics|logs|traces)\"");
    private static final int CHECK_BYTES = 64;
    private final OtelRuntimeFailureClassifier classifier;

    public OtelRuntimeDiagnosticsReader(OtelRuntimeFailureClassifier classifier) {
        this.classifier = classifier;
    }

    // A short checksum, not log text, lets us detect copy/truncate even if the file has already grown back.
    record Cursor(long offset, int checksum) {
        static final Cursor START = new Cursor(0, 0);
    }

    record Diagnostics(Cursor end, FailureCode latest, Map<String, FailureCode> signals, boolean storageFull) {
        FailureCode failureFor(String signal) {
            return signals.getOrDefault(signal, signals.getOrDefault("", FailureCode.NONE));
        }
    }

    static Cursor mark(Path file) {
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.READ)) {
            return cursor(channel, channel.size());
        } catch (IOException error) {
            return Cursor.START;
        }
    }

    Diagnostics read(OtelRuntimeProperties properties, Cursor start) {
        Path file = OtelRuntimeConfigRenderer.resolve(properties.getHome(), properties.getLog());
        if (!Files.isRegularFile(file)) {
            return new Diagnostics(start, FailureCode.NONE, Map.of(), false);
        }
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.READ)) {
            long size = channel.size();
            long offset = size >= start.offset() && cursor(channel, start.offset()).equals(start) ? start.offset() : 0;
            long from = Math.max(offset, size - MAXIMUM_TAIL_BYTES);
            byte[] bytes = readBytes(channel, from, size);
            int end = bytes.length;
            while (end > 0 && bytes[end - 1] != '\n') {
                end--;
            }
            // A writer may be in the middle of an exporter diagnostic. Consume complete lines only.
            return classify(new String(bytes, 0, end, StandardCharsets.UTF_8), cursor(channel, from + end));
        } catch (IOException error) {
            return new Diagnostics(start, FailureCode.NONE, Map.of(), false);
        }
    }

    private Diagnostics classify(String tail, Cursor end) {
        Map<String, FailureCode> signals = new HashMap<>();
        FailureCode latest = FailureCode.NONE;
        boolean storageFull = false;
        for (String line : tail.split("\\R")) {
            FailureCode code = classifier.classify(line);
            if (code == FailureCode.NONE || code == FailureCode.UNKNOWN) {
                continue;
            }
            latest = code;
            // Export retries in the same batch must not hide a failed persistent queue write.
            storageFull |= code == FailureCode.STORAGE_FULL;
            if (code == FailureCode.BACKEND_UNAVAILABLE || code == FailureCode.AUTHENTICATION_FAILED) {
                Matcher signal = SIGNAL.matcher(line);
                signals.put(signal.find() ? signal.group(1) : "", code);
            }
        }
        return new Diagnostics(end, latest, Map.copyOf(signals), storageFull);
    }

    private static Cursor cursor(FileChannel channel, long end) throws IOException {
        if (end == 0) {
            return Cursor.START;
        }
        return new Cursor(end, Arrays.hashCode(readBytes(channel, Math.max(0, end - CHECK_BYTES), end)));
    }

    private static byte[] readBytes(FileChannel channel, long start, long end) throws IOException {
        ByteBuffer buffer = ByteBuffer.allocate(Math.toIntExact(end - start));
        channel.position(start);
        while (buffer.hasRemaining()) {
            if (channel.read(buffer) < 0) {
                throw new IOException("Runtime log changed while reading");
            }
        }
        return buffer.array();
    }

    public String sanitize(String diagnostic, OtelRuntimeProperties properties) {
        if (diagnostic == null || diagnostic.isBlank()) {
            return "";
        }
        String withoutCertificate = CERTIFICATE.matcher(diagnostic).replaceAll("[REDACTED_CERTIFICATE]");
        String sanitized = withoutCertificate.lines().findFirst().orElse("");
        sanitized = AUTHORIZATION.matcher(sanitized).replaceAll("[REDACTED_CREDENTIAL]");
        sanitized = BEARER.matcher(sanitized).replaceAll("[REDACTED_CREDENTIAL]");
        for (String secret : secrets(properties)) {
            sanitized = sanitized.replace(secret, "[REDACTED]");
        }
        return sanitized.length() <= MAXIMUM_STATUS_MESSAGE_LENGTH
                ? sanitized
                : sanitized.substring(0, MAXIMUM_STATUS_MESSAGE_LENGTH);
    }

    private List<String> secrets(OtelRuntimeProperties properties) {
        List<String> secrets = new ArrayList<>();
        addSecret(secrets, properties.getToken());
        addSecret(secrets, properties.getOtlpGatewayBearerToken());
        if (properties.getPrometheusHeaderSecrets() != null) {
            properties.getPrometheusHeaderSecrets().values().forEach(secret -> addSecret(secrets, secret));
        }
        return secrets;
    }

    private void addSecret(List<String> secrets, String secret) {
        if (secret != null && secret.length() >= 4) {
            secrets.add(secret);
        }
    }
}
