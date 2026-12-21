// Licensed to the Apache Software Foundation (ASF) under one or more
// contributor license agreements.  See the NOTICE file distributed with
// this work for additional information regarding copyright ownership.
// The ASF licenses this file to You under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with
// the License.  You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Package ddsubmissionextension preserves Datadog submission types before OTLP translation.
package ddsubmissionextension

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"

	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/extension"
	"go.opentelemetry.io/collector/extension/extensionmiddleware"
)

// NewFactory registers middleware for the managed Datadog HTTP receiver.
func NewFactory() extension.Factory {
	return extension.NewFactory(component.MustNewType("ddsubmission"),
		func() component.Config { return &struct{}{} },
		func(context.Context, extension.Settings, component.Config) (extension.Extension, error) {
			return middleware{}, nil
		}, component.StabilityLevelAlpha)
}

type middleware struct {
	component.StartFunc
	component.ShutdownFunc
}

func (middleware) GetHTTPHandler(context.Context) (extensionmiddleware.WrapHTTPHandlerFunc, error) {
	return func(_ context.Context, next http.Handler) (http.Handler, error) {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			path := r.URL.Path
			if path != "/api/v1/series" && path != "/api/v2/series" && path != serviceCheckPath && !sketchPath(path) {
				next.ServeHTTP(w, r)
				return
			}
			// confighttp has already enforced the receiver's size limits on the wire and decoded body.
			body, err := io.ReadAll(r.Body)
			if err != nil {
				var tooLarge *http.MaxBytesError
				if errors.As(err, &tooLarge) {
					http.Error(w, "metric payload exceeds request size limit", http.StatusRequestEntityTooLarge)
				} else {
					http.Error(w, "invalid metric payload body", http.StatusBadRequest)
				}
				return
			}
			body, err = annotate(path, r.Header.Get("Content-Type"), body)
			if err != nil {
				http.Error(w, "invalid Datadog metric payload", http.StatusBadRequest)
				return
			}
			request := r.Clone(r.Context())
			request.Body = io.NopCloser(bytes.NewReader(body))
			request.ContentLength = int64(len(body))
			request.Header.Set("Content-Length", strconv.Itoa(len(body)))
			next.ServeHTTP(w, request)
		}), nil
	}, nil
}
