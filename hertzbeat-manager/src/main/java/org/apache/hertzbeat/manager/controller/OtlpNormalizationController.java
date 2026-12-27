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


package org.apache.hertzbeat.manager.controller;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import jakarta.servlet.http.HttpServletResponse;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.entity.IntegrationOverrideAssets;
import org.apache.hertzbeat.observability.ingestion.normalization.IntegrationOverrides.Name;
import org.apache.hertzbeat.manager.service.entity.OtlpNormalizationPolicyStore;
import org.apache.hertzbeat.manager.service.entity.OtlpNormalizationPolicyStore.Policy;
import org.apache.hertzbeat.manager.service.entity.OtlpNormalizationPreview;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.repository.GreptimeIntegrationOverrides;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;

/** Workspace administrator access to OTLP normalization policy. */
@RestController
@RequestMapping("/api/ingestion/otlp/normalization")
@RequiredArgsConstructor
public class OtlpNormalizationController {

    private final OtlpNormalizationPolicyStore store;
    private final OtlpNormalizationPreview preview;
    private final ObjectProvider<GreptimeIntegrationOverrides> overrides;
    private final ObservabilityQueryAdmissionService admission;
    private final IntegrationOverrideAssets assets;

    @ModelAttribute
    void privateResponse(HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    @GetMapping
    public Message<Policy> policy() {
        return Message.success(store.read(workspace()));
    }

    @GetMapping("/integration-overrides")
    public Message<GreptimeIntegrationOverrides.Page> integrationOverrides(@RequestParam long start, @RequestParam long end,
            @RequestParam(required = false) String search, @RequestParam(required = false) String environment,
            @RequestParam(defaultValue = "0") int page) {
        String id = workspace();
        var reader = overrides.getIfAvailable();
        if (reader == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "otlp_rename_preview_unavailable");
        }
        return Message.success(admission.execute("topology", () -> reader.read(id, start, end, search, environment, page)));
    }

    @GetMapping("/integration-overrides/assets")
    public Message<IntegrationOverrideAssets.Assets> assets(@RequestParam String baseService, @RequestParam String overrideService) {
        return Message.success(assets.inspect(workspace(), new Name(baseService, overrideService)));
    }

    @PutMapping
    public Message<Policy> save(@RequestBody Policy input) {
        return Message.success(store.save(workspace(), input));
    }

    @PostMapping("/preview")
    public Message<OtlpNormalizationPreview.Result> preview(@RequestBody OtlpNormalizationPreview.Request input) {
        return Message.success(preview.preview(workspace(), input));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Message<Void>> invalid(IllegalArgumentException failure) {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, failure.getMessage()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Message<Void>> invalidBody() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "otlp_rename_policy_invalid"));
    }

    @ExceptionHandler({DataAccessException.class, JacksonException.class})
    ResponseEntity<Message<Void>> unavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Message.fail(FAIL_CODE, "otlp_rename_policy_unavailable"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> status(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, failure.getReason()));
    }

    private String workspace() {
        String authenticated = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (authenticated == null || !Objects.equals(authenticated, AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "otlp_rename_policy_scope");
        }
        return authenticated;
    }
}
