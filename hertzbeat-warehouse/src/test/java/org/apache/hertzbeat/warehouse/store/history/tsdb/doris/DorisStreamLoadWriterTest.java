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

package org.apache.hertzbeat.warehouse.store.history.tsdb.doris;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.sql.Timestamp;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.TimeZone;
import org.apache.http.HttpEntity;
import org.apache.http.StatusLine;
import org.apache.http.client.methods.CloseableHttpResponse;
import org.apache.http.client.methods.HttpPut;
import org.apache.http.client.methods.HttpUriRequest;
import org.apache.http.entity.StringEntity;
import org.apache.http.impl.client.CloseableHttpClient;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * Test for {@link DorisStreamLoadWriter}.
 */
class DorisStreamLoadWriterTest {

    private static final Instant SAMPLE_INSTANT = Instant.parse("2026-01-01T00:00:00Z");

    @Test
    void formatsTimestampsWithConfiguredTimeZoneAndFallsBackToJvmDefault() {
        TimeZone originalTimeZone = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"));
            DorisStreamLoadWriter defaultWriter = createWriter("");
            assertEquals("2026-01-01 08:00:00.000",
                    defaultWriter.formatRecordTime(Timestamp.from(SAMPLE_INSTANT)));
            assertEquals("2026-01-01 08:00:00.000", defaultWriter.formatEpochNanos(toEpochNanos(SAMPLE_INSTANT)));

            TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
            DorisStreamLoadWriter shanghaiWriter = createWriter("Asia/Shanghai");
            assertEquals("2026-01-01 08:00:00.000",
                    shanghaiWriter.formatRecordTime(Timestamp.from(SAMPLE_INSTANT)));
            assertEquals("2026-01-01 08:00:00.000", shanghaiWriter.formatEpochNanos(toEpochNanos(SAMPLE_INSTANT)));

            DorisStreamLoadWriter blankWriter = createWriter("   ");
            assertEquals("2026-01-01 00:00:00.000",
                    blankWriter.formatRecordTime(Timestamp.from(SAMPLE_INSTANT)));
            assertEquals("2026-01-01 00:00:00.000", blankWriter.formatEpochNanos(toEpochNanos(SAMPLE_INSTANT)));
        } finally {
            TimeZone.setDefault(originalTimeZone);
        }
    }

    @Test
    void resolvesDorisSpecificTimeZoneAliases() {
        assertEquals(ZoneId.of("Asia/Shanghai"), DorisStreamLoadWriter.resolveDorisTimeZone("CST"));
        assertEquals(ZoneId.of("Asia/Shanghai"), DorisStreamLoadWriter.resolveDorisTimeZone("cst"));
        assertEquals(ZoneId.of("Asia/Shanghai"), DorisStreamLoadWriter.resolveDorisTimeZone("asia/shanghai"));
        assertEquals(ZoneOffset.UTC, DorisStreamLoadWriter.resolveDorisTimeZone("Z"));
        assertEquals(ZoneOffset.UTC, DorisStreamLoadWriter.resolveDorisTimeZone("z"));
        assertEquals(ZoneId.of("UTC"), DorisStreamLoadWriter.resolveDorisTimeZone("UTC"));
        assertEquals(ZoneId.of("UTC"), DorisStreamLoadWriter.resolveDorisTimeZone("utc"));
        assertEquals(ZoneId.of("GMT"), DorisStreamLoadWriter.resolveDorisTimeZone("GMT"));
        assertEquals(ZoneId.of("GMT"), DorisStreamLoadWriter.resolveDorisTimeZone("gmt"));
        assertEquals(ZoneOffset.ofHoursMinutes(8, 0), DorisStreamLoadWriter.resolveDorisTimeZone("+08:00"));
        assertEquals(ZoneOffset.ofHoursMinutes(-5, 0), DorisStreamLoadWriter.resolveDorisTimeZone("-05:00"));
        assertEquals(ZoneId.of("Asia/Shanghai"), DorisStreamLoadWriter.resolveDorisTimeZone("Asia/Shanghai"));
    }

    @Test
    void rejectsUnsupportedTimeZoneId() {
        assertThrows(DateTimeException.class, () -> DorisStreamLoadWriter.resolveDorisTimeZone("Not/AZone"));
    }

    @Test
    void formatsWithCstAsShanghaiInsteadOfChicago() throws Exception {
        TimeZone originalTimeZone = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
            DorisStreamLoadWriter cstWriter = createWriter("CST");
            assertEquals("2026-01-01 08:00:00.000",
                    cstWriter.formatRecordTime(Timestamp.from(SAMPLE_INSTANT)));
            HttpPut httpPut = executeSingleBatchAndCaptureRequest(cstWriter);
            assertEquals("Asia/Shanghai", httpPut.getFirstHeader("timezone").getValue());

            DorisStreamLoadWriter lowerCaseCstWriter = createWriter("cst");
            assertEquals("2026-01-01 08:00:00.000",
                    lowerCaseCstWriter.formatRecordTime(Timestamp.from(SAMPLE_INSTANT)));
            HttpPut lowerCaseHttpPut = executeSingleBatchAndCaptureRequest(lowerCaseCstWriter);
            assertEquals("Asia/Shanghai", lowerCaseHttpPut.getFirstHeader("timezone").getValue());
        } finally {
            TimeZone.setDefault(originalTimeZone);
        }
    }

    @Test
    void streamLoadOmitsTimeZoneHeaderWhenNotConfigured() throws Exception {
        DorisStreamLoadWriter writer = createWriter("");
        HttpPut httpPut = executeSingleBatchAndCaptureRequest(writer);

        assertNull(httpPut.getFirstHeader("timezone"));
    }

    @Test
    void streamLoadSendsConfiguredTimeZoneHeader() throws Exception {
        DorisStreamLoadWriter writer = createWriter(" Asia/Shanghai ");
        HttpPut httpPut = executeSingleBatchAndCaptureRequest(writer);

        assertEquals("Asia/Shanghai", httpPut.getFirstHeader("timezone").getValue());
    }

    @Test
    void streamLoadSendsCanonicalTimeZoneHeaderForCaseInsensitiveInput() throws Exception {
        HttpPut utcPut = executeSingleBatchAndCaptureRequest(createWriter("utc"));
        assertEquals("UTC", utcPut.getFirstHeader("timezone").getValue());

        HttpPut offsetPut = executeSingleBatchAndCaptureRequest(createWriter("-05:00"));
        assertEquals("-05:00", offsetPut.getFirstHeader("timezone").getValue());

        HttpPut lowerCaseZonePut = executeSingleBatchAndCaptureRequest(createWriter("asia/shanghai"));
        assertEquals("Asia/Shanghai", lowerCaseZonePut.getFirstHeader("timezone").getValue());
    }

    private HttpPut executeSingleBatchAndCaptureRequest(DorisStreamLoadWriter writer) throws Exception {
        CloseableHttpClient httpClient = mock(CloseableHttpClient.class);
        CloseableHttpResponse response = mock(CloseableHttpResponse.class);
        StatusLine statusLine = mock(StatusLine.class);
        HttpEntity responseEntity = new StringEntity("{\"Status\":\"Success\"}");
        when(statusLine.getStatusCode()).thenReturn(200);
        when(response.getStatusLine()).thenReturn(statusLine);
        when(response.getEntity()).thenReturn(responseEntity);
        when(httpClient.execute(any(HttpUriRequest.class))).thenReturn(response);
        ReflectionTestUtils.setField(writer, "httpClient", httpClient);

        Boolean result = ReflectionTestUtils.invokeMethod(
                writer, "writeSingleBatch", 1, "[]", "label", "[]", "columns");

        assertTrue(Boolean.TRUE.equals(result));
        ArgumentCaptor<HttpUriRequest> requestCaptor = ArgumentCaptor.forClass(HttpUriRequest.class);
        verify(httpClient).execute(requestCaptor.capture());
        return (HttpPut) requestCaptor.getValue();
    }

    private DorisStreamLoadWriter createWriter(String timezone) {
        DorisProperties.StreamLoadConfig config = new DorisProperties.StreamLoadConfig(
                ":8030", 60, 10485760, 0.1, false, timezone, "", "", 0, 2);
        return new DorisStreamLoadWriter(
                "hertzbeat", "hzb_history", "jdbc:mysql://127.0.0.1:9030", "user", "password", config);
    }

    private long toEpochNanos(Instant instant) {
        return instant.toEpochMilli() * 1_000_000L;
    }
}
