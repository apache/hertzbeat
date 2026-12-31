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

import org.apache.hertzbeat.observability.logs.service.LogAnalysisIntervalTooSmallException;
import static org.apache.hertzbeat.common.constants.CommonConstants.DETECT_FAILED_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.MONITOR_CONFLICT_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.PARAM_INVALID_CODE;
import java.util.Objects;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.ConstraintViolationException;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.transaction.MetadataWriteAdmissionException;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.support.exception.CommonException;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.logs.query.LogFilterQueryException;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.manager.support.exception.MonitorDatabaseException;
import org.apache.hertzbeat.manager.support.exception.MonitorDetectException;
import org.apache.hertzbeat.manager.support.exception.MonitorMetricsException;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionException;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.util.StringUtils;
import org.springframework.validation.BindException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * controller exception handler
 */
@RestControllerAdvice
@Slf4j
public class GlobalExceptionHandler {

    private static final String CONNECT_STR = "||";
    private static final String UNKNOWN_ERROR_MESSAGE = "unknown error happen";
    private static final String TELEMETRY_STORAGE_UNAVAILABLE_MESSAGE = "telemetry storage unavailable";

    @ExceptionHandler(LogAnalysisIntervalTooSmallException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleLogAnalysisIntervalTooSmall() {
        return ResponseEntity.badRequest().contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                .body(Message.fail(PARAM_INVALID_CODE,
                        LogAnalysisIntervalTooSmallException.ERROR_CODE));
    }

    /** Return an explicit retryable response when a bounded signal-query lane cannot accept work. */
    @ExceptionHandler(ObservabilityQueryAdmissionException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleObservabilityQueryAdmissionException(
            ObservabilityQueryAdmissionException exception) {
        HttpStatus status = exception.getReason() == ObservabilityQueryAdmissionException.Reason.OVERLOADED
                ? HttpStatus.TOO_MANY_REQUESTS
                : HttpStatus.SERVICE_UNAVAILABLE;
        return ResponseEntity.status(status)
                .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                .header(HttpHeaders.RETRY_AFTER, "1")
                .body(Message.fail(FAIL_CODE, exception.getMessage()));
    }

    /**
     * Preserve the difference between a valid empty telemetry query and an unavailable store.
     *
     * @return a stable response that does not expose SQL, credentials, telemetry, or exception details
     */
    @ExceptionHandler(TelemetryStorageUnavailableException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleTelemetryStorageUnavailable() {
        log.warn("[telemetry storage unavailable]");
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                .body(Message.fail(FAIL_CODE, TELEMETRY_STORAGE_UNAVAILABLE_MESSAGE));
    }

    /** Return a stable HTTP error without echoing rejected query content. */
    @ExceptionHandler(LogFilterQueryException.class)
    @ResponseBody
    ResponseEntity<Message<LogFilterQueryException.Detail>> handleLogFilterQueryException(LogFilterQueryException exception) {
        Message<LogFilterQueryException.Detail> message = Message.fail(PARAM_INVALID_CODE, LogFilterQueryException.ERROR_CODE);
        message.setData(exception.detail());
        return ResponseEntity.badRequest().contentType(org.springframework.http.MediaType.APPLICATION_JSON).body(message);
    }

    @ExceptionHandler(ObservabilityQueryRequestException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleObservabilityQueryRequestException() {
        return ResponseEntity.badRequest()
                .body(Message.fail(PARAM_INVALID_CODE, ObservabilityQueryRequestException.ERROR_CODE));
    }

    /** Return a retryable, cache-safe maintenance response without logging private state. */
    @ExceptionHandler(MetadataWriteAdmissionException.class)
    @ResponseBody
    ResponseEntity<MetadataWriteMaintenanceErrorResponse> handleMetadataWriteAdmissionException(
            MetadataWriteAdmissionException exception) {
        return MetadataWriteMaintenanceErrorResponse.httpResponse(exception);
    }

    /**
     * Processing probe failure
     * @param exception Detection anomaly
     * @return response
     */
    @ExceptionHandler(MonitorDetectException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleMonitorDetectException(MonitorDetectException exception) {
        Message<Void> message = Message.fail(DETECT_FAILED_CODE, exception.getMessage());
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(message);
    }

    /**
     * processing database operation exception
     * @param exception Detection anomaly
     * @return response
     */
    @ExceptionHandler(MonitorDatabaseException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleMonitorDatabaseException(MonitorDatabaseException exception) {
        Message<Void> message = Message.fail(MONITOR_CONFLICT_CODE, exception.getMessage());
        return ResponseEntity.ok(message);
    }

    /**
     * handle common exception
     * @param exception common
     * @return response
     */
    @ExceptionHandler(CommonException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleCommonException(CommonException exception) {
        Message<Void> message = Message.fail(FAIL_CODE, exception.getMessage());
        return ResponseEntity.ok(message);
    }

    /**
     * processing parameter error
     * @param exception parameter exception
     * @return response
     */
    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleIllegalArgumentException(IllegalArgumentException exception) {
        Message<Void> message = Message.fail(PARAM_INVALID_CODE, exception.getMessage());
        return ResponseEntity.ok(message);
    }

    @ExceptionHandler(AlertNoticeException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleAlertNoticeException(AlertNoticeException noticeException) {
        Message<Void> message = Message.fail(FAIL_CODE, noticeException.getMessage());
        return ResponseEntity.ok(message);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleUnsupportedMediaType(HttpMediaTypeNotSupportedException exception) {
        return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE)
                .headers(exception.getHeaders())
                .body(Message.fail(PARAM_INVALID_CODE, "Unsupported media type"));
    }

    /**
     * Handle missing or type-mismatched request parameters as client errors.
     * @param exception request parameter binding exception
     * @return bad request response
     */
    @ExceptionHandler({MissingServletRequestParameterException.class, MethodArgumentTypeMismatchException.class})
    @ResponseBody
    ResponseEntity<Message<Void>> handleRequestParameterException(Exception exception) {
        String errorMessage = "Invalid request parameter";
        if (exception instanceof MissingServletRequestParameterException missing) {
            String parameterName = missing.getParameterName();
            if (StringUtils.hasText(parameterName)) {
                errorMessage = "Required request parameter '" + parameterName + "' is missing";
            } else {
                errorMessage = "Required request parameter is missing";
            }
        } else if (exception instanceof MethodArgumentTypeMismatchException mismatch) {
            String parameterName = mismatch.getName();
            if (StringUtils.hasText(parameterName)) {
                errorMessage = "Invalid value for request parameter '" + parameterName + "'";
            }
        }
        log.info("[invalid request parameter]-{}", errorMessage);
        Message<Void> message = Message.fail(PARAM_INVALID_CODE, errorMessage);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(message);
    }

    /**
     * processing parameter error, parameter mapping body error
     * @param exception Parameter mapping body is abnormal
     * @return response
     */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleHttpMessageNotReadableException(HttpMessageNotReadableException exception) {
        try {
            String msg = exception.getCause().getMessage();
            if (msg == null) {
                msg = exception.getMessage();
            }
            Message<Void> message = Message.fail(PARAM_INVALID_CODE, msg);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(message);
        } catch (Exception e) {
            Message<Void> message = Message.fail(PARAM_INVALID_CODE, exception.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(message);
        }
    }

    /**
     * handler the exception thrown for data input verify
     * @param e data input verify exception
     * @return response
     */
    @ExceptionHandler({MethodArgumentNotValidException.class, BindException.class})
    @ResponseBody
    ResponseEntity<Message<Void>> handleInputValidException(Exception e) {
        StringBuffer errorMessage = new StringBuffer();
        if (e instanceof MethodArgumentNotValidException exception) {
            exception.getBindingResult().getAllErrors().forEach(error -> {
                try {
                    String field = Objects.requireNonNull(error.getCodes())[0];
                    errorMessage.append(field).append(":").append(error.getDefaultMessage()).append(CONNECT_STR);
                } catch (Exception e1) {
                    errorMessage.append(error.getDefaultMessage()).append(CONNECT_STR);
                }
            });
        } else if (e instanceof BindException exception) {
            exception.getAllErrors().forEach(error ->
                    errorMessage.append(error.getDefaultMessage()).append(CONNECT_STR));
        }
        String errorMsg = errorMessage.toString();
        if (errorMsg.endsWith(CONNECT_STR)) {
            errorMsg = errorMsg.substring(0, errorMsg.length() - 2);
        }
        if (log.isDebugEnabled()) {
            log.debug("[input argument not valid happen]-{}", errorMsg, e);
        }
        Message<Void> message = Message.fail(PARAM_INVALID_CODE, errorMsg);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(message);
    }

    /**
     * handler the exception thrown for data input verify
     * @param e data input verify exception
     * @return response
     */
    @ExceptionHandler({ConstraintViolationException.class})
    @ResponseBody
    ResponseEntity<Message<Void>> handleInputOtherValidException(ConstraintViolationException e) {
        StringBuffer errorMessage = new StringBuffer();
        e.getConstraintViolations().forEach(error -> {
            try {
                String field = error.getPropertyPath().toString();
                errorMessage.append(field).append(":").append(error.getMessage()).append(CONNECT_STR);
            } catch (Exception e1) {
                errorMessage.append(error.getMessage()).append(CONNECT_STR);
            }
        });
        String errorMsg = errorMessage.toString();
        if (errorMsg.endsWith(CONNECT_STR)) {
            errorMsg = errorMsg.substring(0, errorMsg.length() - 2);
        }
        log.warn("[input argument not valid happen]-{}", errorMsg);
        Message<Void> message = Message.fail(PARAM_INVALID_CODE, errorMsg);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(message);
    }

    /**
     * handler the exception thrown for datastore error
     * @param exception datastore exception
     * @return response
     */
    @ExceptionHandler(DataAccessException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleDataAccessException(DataAccessException exception) {
        String errorMessage = "database error happen";
        String exceptionType = exception == null ? "unknown" : exception.getClass().getName();
        log.warn("[database error happen]-exceptionType={}", exceptionType);
        Message<Void> message = Message.fail(MONITOR_CONFLICT_CODE, errorMessage);
        return ResponseEntity.status(HttpStatus.CONFLICT).body(message);
    }

    /**
     * handle Request method not supported
     * @param exception Request method not supported
     * @return response
     */
    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleMethodNotSupportException(HttpRequestMethodNotSupportedException exception) {
        String errorMessage = "Request method not supported";
        if (exception != null && exception.getMessage() != null) {
            errorMessage = exception.getMessage();
        }
        log.info("[monitor]-[Request method not supported]-{}", errorMessage);
        Message<Void> message = Message.success(errorMessage);
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).body(message);
    }

    /**
     * processing monitor metrics exception
     * @param exception MonitorMetricsException
     * @return response
     */
    @ExceptionHandler(MonitorMetricsException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleMonitorMetricsException(MonitorMetricsException exception) {
        Message<Void> message = Message.fail(PARAM_INVALID_CODE, exception.getMessage());
        return ResponseEntity.ok(message);
    }

    /**
     * handle unsupported operation exception
     * @param exception UnsupportedOperationException
     * @return response
     */
    @ExceptionHandler(UnsupportedOperationException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleUnsupportedOperationException(UnsupportedOperationException exception) {
        String errorMessage = "operation not supported";
        if (exception != null && exception.getMessage() != null) {
            errorMessage = exception.getMessage();
        }
        log.warn("[unsupported operation]-{}", errorMessage, exception);
        Message<Void> message = Message.fail(FAIL_CODE, errorMessage);
        return ResponseEntity.ok(message);
    }

    @ExceptionHandler(NoResourceFoundException.class)
    void ignoreNoResourceFoundException(Exception ex) throws Exception {
        throw ex;
    }

    /**
     * Ignore an async response that the client has already disconnected from.
     * @param exception async response no longer usable
     */
    @ExceptionHandler(AsyncRequestNotUsableException.class)
    void handleAsyncRequestNotUsableException(AsyncRequestNotUsableException exception) {
        log.debug("[monitor]-[async response no longer usable]-exceptionType={}",
                exception.getClass().getName());
    }

    /**
     * Ignore a converter write failure only when an already committed response
     * became unusable after an async client disconnect.
     * @param exception response write failure
     * @param response servlet response
     * @return generic error response for genuine conversion failures
     */
    @ExceptionHandler(HttpMessageNotWritableException.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleHttpMessageNotWritableException(
            HttpMessageNotWritableException exception, HttpServletResponse response) {
        if (response.isCommitted() && exception.contains(AsyncRequestNotUsableException.class)) {
            log.debug("[monitor]-[committed response no longer writable]-exceptionType={}",
                    exception.getClass().getName());
            return null;
        }
        return handleUnknownException(exception);
    }

    /**
     * handler the exception thrown for unCatch and unKnown
     * @param exception UnknownException
     * @return response
     */
    @ExceptionHandler(Exception.class)
    @ResponseBody
    ResponseEntity<Message<Void>> handleUnknownException(Exception exception) {
        String exceptionType = exception == null ? "unknown" : exception.getClass().getName();
        log.error("[monitor]-[unknown error happen]-exceptionType={}", exceptionType);
        Message<Void> message = Message.fail(MONITOR_CONFLICT_CODE, UNKNOWN_ERROR_MESSAGE);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(message);
    }
}
