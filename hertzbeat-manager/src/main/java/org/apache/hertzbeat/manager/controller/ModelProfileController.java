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

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.Collection;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.model.ModelProfileRevision;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Shared model catalog API. Publication freezes metadata and a private credential revision. */
@RestController
@RequestMapping("/api/models/profiles")
public class ModelProfileController {
    private final ModelProfileService profiles;

    public ModelProfileController(ModelProfileService profiles) {
        this.profiles = profiles;
    }

    @GetMapping
    public Message<List<ModelProfileRevision.View>> list() {
        requireAdmin();
        return Message.success(profiles.list());
    }

    @GetMapping("/revisions/{revisionId}")
    public Message<ModelProfileRevision.View> revision(@PathVariable String revisionId) {
        requireAdmin();
        return Message.success(profiles.view(revisionId));
    }

    @GetMapping("/visual-families")
    public Message<List<String>> visualFamilies() {
        requireAdmin();
        return Message.success(profiles.visualFamilies());
    }

    @PostMapping
    public Message<ModelProfileRevision.View> create(@RequestBody ModelProfileService.Publish write) {
        requireAdmin();
        return Message.success(profiles.publish(null, write));
    }

    @PostMapping("/{profileId}/revisions")
    public Message<ModelProfileRevision.View> publish(@PathVariable String profileId,
                                                     @RequestBody ModelProfileService.Publish write) {
        requireAdmin();
        return Message.success(profiles.publish(profileId, write));
    }

    @PostMapping("/revisions/{revisionId}/revoke")
    public Message<ModelProfileRevision.View> revoke(@PathVariable String revisionId) {
        requireAdmin();
        profiles.revoke(revisionId);
        return Message.success(profiles.view(revisionId));
    }

    static void requireAdmin() {
        SubjectSum subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !(subject.getRoles() instanceof Collection<?> roles)
                || roles.stream().map(String::valueOf).noneMatch(role -> "admin".equalsIgnoreCase(role))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "MODEL_ADMIN_REQUIRED");
        }
    }
}
