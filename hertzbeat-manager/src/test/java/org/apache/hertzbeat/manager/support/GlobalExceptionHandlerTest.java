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

package org.apache.hertzbeat.manager.support;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.http.MediaType.TEXT_EVENT_STREAM_VALUE;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.transaction.MetadataWriteAdmissionException;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

class GlobalExceptionHandlerTest {

    private static final String PRIVATE_DISCONNECT_DETAIL = "private client disconnect detail";
    private static final String PRIVATE_SERIALIZATION_DETAIL = "private serialization failure detail";

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(new DisconnectController())
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void asyncResponseNotUsableDoesNotWriteJsonOrLogAnError() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        Level previousLevel = logger.getLevel();
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(Level.DEBUG);
        try {
            mockMvc.perform(MockMvcRequestBuilders.get("/sse-disconnect"))
                    .andExpect(status().isOk())
                    .andExpect(content().string(""));

            assertFalse(appender.list.stream().anyMatch(event -> event.getLevel() == Level.ERROR));
            assertFalse(appender.list.stream()
                    .map(ILoggingEvent::getFormattedMessage)
                    .anyMatch(message -> message.contains(PRIVATE_DISCONNECT_DETAIL)));
        } finally {
            logger.detachAppender(appender);
            logger.setLevel(previousLevel);
            appender.stop();
        }
    }

    @Test
    void committedWriteFailureCausedByAsyncDisconnectDoesNotWriteJsonOrLogPrivateDetail() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        Level previousLevel = logger.getLevel();
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(Level.DEBUG);
        try {
            mockMvc.perform(MockMvcRequestBuilders.get("/committed-write-disconnect"))
                    .andExpect(status().isOk())
                    .andExpect(content().string(""));

            assertFalse(appender.list.stream().anyMatch(event -> event.getLevel() == Level.ERROR));
            assertFalse(appender.list.stream()
                    .map(ILoggingEvent::getFormattedMessage)
                    .anyMatch(message -> message.contains(PRIVATE_DISCONNECT_DETAIL)));
        } finally {
            logger.detachAppender(appender);
            logger.setLevel(previousLevel);
            appender.stop();
        }
    }

    @Test
    void genuineDtoSerializationFailureRemainsServerError() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            mockMvc.perform(MockMvcRequestBuilders.get("/serialization-failure"))
                    .andExpect(status().isInternalServerError());

            assertTrue(appender.list.stream().anyMatch(event -> event.getLevel() == Level.ERROR));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test
    void uncommittedWriteFailureWithAsyncCauseRemainsServerError() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            mockMvc.perform(MockMvcRequestBuilders.get("/uncommitted-write-failure"))
                    .andExpect(status().isInternalServerError());

            assertTrue(appender.list.stream().anyMatch(event -> event.getLevel() == Level.ERROR));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test
    void telemetryStorageFailureIsAnExplicitSafeUnavailableResponse() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.get("/telemetry-storage-unavailable"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(content().string(containsString("telemetry storage unavailable")))
                .andExpect(content().string(not(containsString(PRIVATE_SERIALIZATION_DETAIL))));
    }

    @Test
    void invalidObservabilityQueryReturnsStableBadRequest() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.get("/invalid-observability-query"))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(containsString(ObservabilityQueryRequestException.ERROR_CODE)))
                .andExpect(content().string(not(containsString(PRIVATE_SERIALIZATION_DETAIL))));
    }

    @Test
    void metadataWriteAdmissionFailureIsStableNoStoreServiceUnavailable() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.post("/metadata-write-maintenance"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.errorCode").value("metadata_writes_paused"))
                .andExpect(jsonPath("$.message").value("Metadata writes are temporarily unavailable"))
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("operation-private"))));
    }

    @Test
    void missingRequestParameterReturnsBadRequestInsteadOfServerError() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        Level previousLevel = logger.getLevel();
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(Level.DEBUG);
        try {
            mockMvc.perform(MockMvcRequestBuilders.get("/missing-request-param"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.PARAM_INVALID_CODE))
                    .andExpect(jsonPath("$.msg").value(containsString("name")));
            assertFalse(appender.list.stream().anyMatch(event -> event.getLevel() == Level.ERROR));
        } finally {
            logger.detachAppender(appender);
            logger.setLevel(previousLevel);
            appender.stop();
        }
    }

    @Test
    void invalidRequestParameterTypeReturnsBadRequestWithoutEchoingValue() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        Level previousLevel = logger.getLevel();
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(Level.DEBUG);
        try {
            mockMvc.perform(MockMvcRequestBuilders.get("/typed-request-param")
                            .param("limit", "not-a-number-secret"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.PARAM_INVALID_CODE))
                    .andExpect(jsonPath("$.msg").value(containsString("limit")))
                    .andExpect(content().string(not(containsString("not-a-number-secret"))));
            assertFalse(appender.list.stream().anyMatch(event -> event.getLevel() == Level.ERROR));
        } finally {
            logger.detachAppender(appender);
            logger.setLevel(previousLevel);
            appender.stop();
        }
    }

    @Test
    void missingParameterWithoutNameFallsBackToStableMessage() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.get("/missing-request-param-null-name"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value((int) CommonConstants.PARAM_INVALID_CODE))
                .andExpect(jsonPath("$.msg").value("Required request parameter is missing"));
    }

    @RestController
    private static final class DisconnectController {

        @GetMapping(value = "/sse-disconnect", produces = TEXT_EVENT_STREAM_VALUE)
        void disconnect() throws AsyncRequestNotUsableException {
            throw new AsyncRequestNotUsableException(PRIVATE_DISCONNECT_DETAIL);
        }

        @GetMapping("/committed-write-disconnect")
        void committedWriteDisconnect(HttpServletResponse response) throws Exception {
            response.flushBuffer();
            throw wrappedDisconnectFailure();
        }

        @GetMapping("/uncommitted-write-failure")
        void uncommittedWriteFailure() {
            throw wrappedDisconnectFailure();
        }

        @GetMapping("/serialization-failure")
        SerializationFailureDto serializationFailure() {
            return new SerializationFailureDto();
        }

        @GetMapping("/telemetry-storage-unavailable")
        void telemetryStorageUnavailable() {
            throw new TelemetryStorageUnavailableException();
        }

        @GetMapping("/invalid-observability-query")
        void invalidObservabilityQuery() {
            throw new ObservabilityQueryRequestException();
        }

        @org.springframework.web.bind.annotation.PostMapping("/metadata-write-maintenance")
        void metadataWriteMaintenance() {
            throw MetadataWriteAdmissionException.metadataWritesPaused();
        }

        @GetMapping("/missing-request-param")
        void missingRequestParam(@RequestParam("name") String name) {
        }

        @GetMapping("/typed-request-param")
        void typedRequestParam(@RequestParam("limit") int limit) {
        }

        @GetMapping("/missing-request-param-null-name")
        void missingRequestParamNullName() throws MissingServletRequestParameterException {
            throw new MissingServletRequestParameterException(null, "String");
        }

        private HttpMessageNotWritableException wrappedDisconnectFailure() {
            return new HttpMessageNotWritableException(
                    PRIVATE_DISCONNECT_DETAIL,
                    new IllegalStateException(
                            "write failure wrapper",
                            new AsyncRequestNotUsableException(PRIVATE_DISCONNECT_DETAIL)));
        }
    }

    private static final class SerializationFailureDto {

        public String getValue() {
            throw new IllegalStateException(PRIVATE_SERIALIZATION_DETAIL);
        }
    }
}
