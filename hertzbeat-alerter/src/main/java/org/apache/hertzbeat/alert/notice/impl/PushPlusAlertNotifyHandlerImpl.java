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

package org.apache.hertzbeat.alert.notice.impl;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.alert.util.NoticeReceiverMaskUtil;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

/**
 * Send alert notifications through PushPlus.
 * Success requires HTTP 200 and a response JSON body with {@code code == 200}.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class PushPlusAlertNotifyHandlerImpl extends AbstractAlertNotifyHandlerImpl {

    private static final int PUSH_PLUS_SUCCESS_CODE = 200;
    private static final String HTML_TEMPLATE = "html";

    @Override
    public void send(NoticeReceiver receiver, NoticeTemplate noticeTemplate, GroupAlert alert)
            throws AlertNoticeException {
        String rawToken = receiver == null ? null : receiver.getPushPlusToken();
        String token = StringUtils.trimToNull(rawToken);
        try {
            if (token == null) {
                throw new AlertNoticeException("PushPlus token (pushPlusToken) is required");
            }
            PushPlusNotifyDto notifyDto = new PushPlusNotifyDto();
            notifyDto.setToken(token);
            notifyDto.setTitle(bundle.getString("alerter.notify.title"));
            notifyDto.setContent(renderContent(noticeTemplate, alert));
            notifyDto.setTemplate(HTML_TEMPLATE);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<PushPlusNotifyDto> httpEntity = new HttpEntity<>(notifyDto, headers);
            String webhookUrl = alerterProperties.getPushPlusWebhookUrl();
            ResponseEntity<CommonRobotNotifyResp> responseEntity =
                    restTemplate.postForEntity(webhookUrl, httpEntity, CommonRobotNotifyResp.class);
            if (responseEntity.getStatusCode() == HttpStatus.OK) {
                CommonRobotNotifyResp body = responseEntity.getBody();
                if (body != null && body.getCode() != null && body.getCode() == PUSH_PLUS_SUCCESS_CODE) {
                    log.debug("Send PushPlus notification success");
                } else {
                    String msg = body == null ? "empty response body"
                            : (body.getMsg() != null ? body.getMsg() : "code=" + body.getCode());
                    String safeMsg = redactMessage(msg, receiver, token);
                    log.warn("Send PushPlus notification failed: {}", safeMsg);
                    throw new AlertNoticeException("PushPlus response code is not 200: " + safeMsg);
                }
            } else {
                log.warn("Send PushPlus notification failed with status {}", responseEntity.getStatusCode());
                throw new AlertNoticeException("Http StatusCode " + responseEntity.getStatusCode());
            }
        } catch (Exception e) {
            String message = StringUtils.defaultIfBlank(e.getMessage(), "Unknown error");
            message = redactMessage(message, receiver, token);
            throw new AlertNoticeException("[PushPlus Notify Error] " + message);
        }
    }

    private String redactMessage(String message, NoticeReceiver receiver, String effectiveToken) {
        String redacted = redactSecrets(message, receiver);
        if (StringUtils.isNotBlank(effectiveToken)) {
            redacted = StringUtils.replace(redacted, effectiveToken, NoticeReceiverMaskUtil.SECRET_MASK);
        }
        return redacted;
    }

    @Override
    public byte type() {
        return 18;
    }

    @Data
    @JsonInclude(JsonInclude.Include.NON_NULL)
    protected static class PushPlusNotifyDto {
        private String token;
        private String title;
        private String content;
        private String template;
    }
}
