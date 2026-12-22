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

package org.apache.hertzbeat.alert.service.impl;

import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedConstruction;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mockConstruction;
import static org.mockito.Mockito.when;

/**
 * Test case for preset notice template loading in {@link NoticeConfigServiceImpl}.
 * The template streams report an {@code available()} value and short reads that the
 * {@link InputStream} contract permits but that a single buffer-sized read does not handle.
 */
class NoticeConfigServiceImplPresetTemplateTest {

    private static final byte TEMPLATE_TYPE = 99;

    private static final String TEMPLATE_LOCATION = "classpath:templates/*.*";

    private static final String TEMPLATE_FILE = TEMPLATE_TYPE + "-CustomTemplate.txt";

    private static final String TEMPLATE_CONTENT = "<p>告警通知: CPU usage exceeded threshold</p>";

    @AfterEach
    void removeTestTemplate() throws ReflectiveOperationException {
        Field field = NoticeConfigServiceImpl.class.getDeclaredField("PRESET_TEMPLATE");
        field.setAccessible(true);
        @SuppressWarnings("unchecked")
        Map<Byte, NoticeTemplate> presetTemplates = (Map<Byte, NoticeTemplate>) field.get(null);
        presetTemplates.remove(TEMPLATE_TYPE);
    }

    @Test
    void loadPresetTemplatesReadsWholeTemplateWhenAvailableUnderReports() throws IOException {
        NoticeTemplate template = loadTemplate(
                templateResource(TEMPLATE_CONTENT.getBytes(StandardCharsets.UTF_8), 1, 3));

        assertEquals(TEMPLATE_CONTENT, template.getContent());
    }

    @Test
    void loadPresetTemplatesReadsWholeTemplateAcrossShortReads() throws IOException {
        byte[] bytes = TEMPLATE_CONTENT.getBytes(StandardCharsets.UTF_8);
        // 2-byte chunks split the 3-byte UTF-8 characters of the template across reads
        NoticeTemplate template = loadTemplate(templateResource(bytes, bytes.length, 2));

        assertEquals(TEMPLATE_CONTENT, template.getContent());
        assertEquals(-1, template.getContent().indexOf('\0'),
                "unread buffer bytes must not be decoded as NUL characters");
    }

    @Test
    void loadPresetTemplatesLoadsEmptyTemplate() throws IOException {
        NoticeTemplate template = loadTemplate(templateResource(new byte[0], 0, 3));

        assertEquals("", template.getContent());
    }

    private static NoticeTemplate loadTemplate(Resource resource) throws IOException {
        NoticeConfigServiceImpl service = new NoticeConfigServiceImpl();
        try (MockedConstruction<PathMatchingResourcePatternResolver> ignored =
                     mockConstruction(PathMatchingResourcePatternResolver.class, (mock, context) ->
                             when(mock.getResources(TEMPLATE_LOCATION)).thenReturn(new Resource[] {resource}))) {
            service.loadPresetTemplates();
        }
        NoticeTemplate template = service.getDefaultNoticeTemplateByType(TEMPLATE_TYPE);
        assertNotNull(template, "preset template " + TEMPLATE_FILE + " was not loaded");
        assertEquals(TEMPLATE_TYPE, template.getType().byteValue());
        assertEquals("CustomTemplate", template.getName());
        assertTrue(template.isPreset());
        return template;
    }

    private static Resource templateResource(byte[] content, int reportedAvailable, int maxChunk) {
        return new AbstractResource() {
            @Override
            public String getDescription() {
                return "test preset template " + TEMPLATE_FILE;
            }

            @Override
            public String getFilename() {
                return TEMPLATE_FILE;
            }

            @Override
            public InputStream getInputStream() {
                return new ShortReadingInputStream(content, reportedAvailable, maxChunk);
            }
        };
    }

    /**
     * Input stream that reports a fixed {@code available()} estimate and returns at most
     * {@code maxChunk} bytes per read, both allowed by the {@link InputStream} contract.
     */
    private static final class ShortReadingInputStream extends InputStream {

        private final byte[] content;
        private final int reportedAvailable;
        private final int maxChunk;
        private int position;

        ShortReadingInputStream(byte[] content, int reportedAvailable, int maxChunk) {
            this.content = content;
            this.reportedAvailable = reportedAvailable;
            this.maxChunk = maxChunk;
        }

        @Override
        public int available() {
            return reportedAvailable;
        }

        @Override
        public int read() {
            if (position >= content.length) {
                return -1;
            }
            return content[position++] & 0xFF;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) {
            if (length == 0) {
                return 0;
            }
            if (position >= content.length) {
                return -1;
            }
            int count = Math.min(Math.min(length, maxChunk), content.length - position);
            System.arraycopy(content, position, buffer, offset, count);
            position += count;
            return count;
        }
    }
}
