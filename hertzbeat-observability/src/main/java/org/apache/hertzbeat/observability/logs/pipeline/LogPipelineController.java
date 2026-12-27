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

package org.apache.hertzbeat.observability.logs.pipeline;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import com.google.protobuf.InvalidProtocolBufferException;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.observability.ingestion.service.OtlpGrpcIngestionService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Workspace policy authoring and side-effect-free sample processing. */
@RestController
@RequestMapping("/api/logs/pipelines")
public class LogPipelineController {
    /** The persisted policy and its authenticated workspace. */
    public record View(String workspace, long revision, List<LogPipeline> pipelines) { }

    /** Unsaved rules and the original OTLP JSON sample. */
    public record Draft(List<LogPipeline> pipelines, String sample) { }

    /** Per-pipeline counts and the typed output of the draft. */
    public record Preview(String workspace, List<LogPipeline.Step> steps, String output) { }

    private final LogPipelineService pipelines;
    private final OtlpGrpcIngestionService intake;

    public LogPipelineController(LogPipelineService pipelines, OtlpGrpcIngestionService intake) {
        this.pipelines = pipelines;
        this.intake = intake;
    }

    @GetMapping
    public Message<View> read() {
        String workspace = workspace(false);
        return view(workspace, pipelines.read(workspace));
    }

    @PutMapping
    public Message<View> replace(@RequestBody LogPipelineService.Policy change) {
        String workspace = workspace(true);
        return view(workspace, pipelines.replace(workspace, change));
    }

    @PostMapping("/preview")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Message<Preview> preview(@RequestBody Draft draft) throws InvalidProtocolBufferException {
        String workspace = workspace(true);
        if (draft == null) {
            throw new IllegalArgumentException("Missing pipeline draft");
        }
        var input = intake.prepareLogPipelineSample(LogPipelineSample.parse(draft.sample));
        var result = pipelines.preview(workspace, draft.pipelines, input);
        return Message.success(new Preview(workspace, result.steps(), LogPipelineSample.print(result.output())));
    }

    private static Message<View> view(String workspace, LogPipelineService.Policy policy) {
        return Message.success(new View(workspace, policy.revision(), policy.pipelines()));
    }

    private static String workspace(boolean writing) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        var subject = SurenessContextHolder.getBindSubject();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())
                || subject == null || !subject.hasRole("admin")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "pipeline_admin_required");
        }
        var scope = subject.getPrincipalMap() == null ? null : subject.getPrincipalMap().getPrincipal(AuthTokenScopes.CLAIM_TOKEN_SCOPE);
        if (writing && scope != null && !AuthTokenScopes.API_ADMIN.equals(scope) && !AuthTokenScopes.UI_SESSION.equals(scope)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "pipeline_admin_required");
        }
        return workspace;
    }

    @ExceptionHandler(InvalidProtocolBufferException.class)
    public ResponseEntity<Message<Void>> invalidSample() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "invalid_pipeline_sample"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> failure(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, failure.getReason()));
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalidPolicy() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "invalid_log_pipeline"));
    }
}
