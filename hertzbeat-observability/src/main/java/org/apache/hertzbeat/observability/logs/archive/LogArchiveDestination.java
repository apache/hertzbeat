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

package org.apache.hertzbeat.observability.logs.archive;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.S3Exception;

/** Deployment-owned destination. An archive rule never supplies endpoint, bucket or credentials. */
@Component
@ConditionalOnProperty(prefix = "hertzbeat.logs.archive", name = "bucket")
class LogArchiveDestination {
    private static final Pattern PREFIX = Pattern.compile("[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)*");
    private final String bucket;
    private final String prefix;
    private final S3Client client;

    LogArchiveDestination(@Value("${hertzbeat.logs.archive.bucket}") String bucket,
                          @Value("${hertzbeat.logs.archive.prefix:hertzbeat/log-archives}") String prefix,
                          @Value("${hertzbeat.logs.archive.region:us-east-1}") String region,
                          @Value("${hertzbeat.logs.archive.endpoint:}") String endpoint) {
        if (!bucket.matches("[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]") || !PREFIX.matcher(prefix).matches() || prefix.length() > 160) {
            throw new IllegalArgumentException("Invalid log archive bucket or prefix");
        }
        this.bucket = bucket;
        this.prefix = prefix + "/v1/";
        var builder = S3Client.builder().region(Region.of(region))
                .httpClientBuilder(UrlConnectionHttpClient.builder().connectionTimeout(Duration.ofSeconds(3)).socketTimeout(Duration.ofSeconds(6)))
                .overrideConfiguration(c -> c.apiCallTimeout(Duration.ofSeconds(12)).apiCallAttemptTimeout(Duration.ofSeconds(6)));
        if (!endpoint.isBlank()) {
            var uri = URI.create(endpoint);
            if (uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null
                    || !Set.of("", "/").contains(uri.getPath()) || !("https".equals(uri.getScheme())
                    || ("http".equals(uri.getScheme()) && Set.of("127.0.0.1", "[::1]", "localhost").contains(uri.getHost())))) {
                throw new IllegalArgumentException("Expected an HTTPS archive endpoint or loopback HTTP endpoint");
            }
            builder.endpointOverride(uri).forcePathStyle(true);
        }
        this.client = builder.build();
    }

    String location() {
        return "s3://" + bucket + "/" + prefix;
    }

    String key(String workspace, LogArchiveBatch.Partition partition, String identity) {
        return archivePrefix(workspace, partition.rule()) + partition.hour() + "/" + identity + ".json.gz";
    }

    private String archivePrefix(String workspace, String archive) {
        String tenant = Base64.getUrlEncoder().withoutPadding().encodeToString(workspace.getBytes(StandardCharsets.UTF_8));
        return prefix + "workspace=" + tenant + "/archive=" + archive + "/";
    }

    record ArchiveObject(String key, long bytes, String etag) { }

    List<ArchiveObject> partitions(String workspace, String archive, long start, long end) {
        String directory = archivePrefix(workspace, archive);
        String first = directory + LogArchiveBatch.hour(Instant.ofEpochMilli(start)) + "/";
        String last = directory + LogArchiveBatch.hour(Instant.ofEpochMilli(end - 1)) + "/";
        var request = ListObjectsV2Request.builder().bucket(bucket).prefix(directory).startAfter(first)
                .maxKeys(LogArchiveSearch.MAX_OBJECTS + 1).build();
        List<ArchiveObject> objects = new ArrayList<>();
        long bytes = 0;
        for (var page : client.listObjectsV2Paginator(request)) {
            for (var object : page.contents()) {
                String key = object.key();
                if (key.compareTo(last) > 0 && !key.startsWith(last)) {
                    return objects;
                }
                if (!key.startsWith(directory) || key.compareTo(first) <= 0 || !key.endsWith(".json.gz")) {
                    continue;
                }
                if (object.size() == null || object.size() <= 0 || object.eTag() == null) {
                    throw new IllegalStateException("Incomplete log archive object metadata");
                }
                if (objects.size() == LogArchiveSearch.MAX_OBJECTS || object.size() > LogArchiveSearch.MAX_COMPRESSED - bytes) {
                    throw LogArchiveSearch.limit();
                }
                bytes += object.size();
                objects.add(new ArchiveObject(key, object.size(), object.eTag()));
            }
        }
        return objects;
    }

    byte[] read(ArchiveObject object, int remainingBytes) {
        try (var response = client.getObject(r -> r.bucket(bucket).key(object.key()).ifMatch(object.etag()))) {
            if (!Long.valueOf(object.bytes()).equals(response.response().contentLength())) {
                throw new IllegalStateException("Archive object changed during read");
            }
            try (var gzip = new GZIPInputStream(response)) {
                byte[] bytes = gzip.readNBytes(remainingBytes + 1);
                if (bytes.length > remainingBytes) {
                    throw LogArchiveSearch.limit();
                }
                return bytes;
            }
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }

    String put(String key, String identity, byte[] bytes) {
        try {
            client.putObject(r -> r.bucket(bucket).key(key).ifNoneMatch("*").contentType("application/json")
                    .contentEncoding("gzip").metadata(Map.of("otlp-sha256", identity)), RequestBody.fromBytes(bytes));
            return "written";
        } catch (S3Exception ex) {
            if (ex.statusCode() != 412) {
                throw ex;
            }
            var existing = client.headObject(r -> r.bucket(bucket).key(key));
            if (!identity.equals(existing.metadata().get("otlp-sha256")) || existing.contentLength() <= 0) {
                throw new IllegalStateException("Existing archive object has an incompatible identity");
            }
            return "already_present";
        }
    }

    static String failureReason(RuntimeException error) {
        if (error instanceof S3Exception s3) {
            return switch (s3.statusCode()) {
                case 401, 403 -> "access_denied";
                case 404 -> "destination_not_found";
                case 409 -> "concurrent_write";
                default -> "provider_error";
            };
        }
        return "delivery_unavailable";
    }

    @PreDestroy
    void close() {
        client.close();
    }
}
