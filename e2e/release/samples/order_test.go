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
package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCheckoutServiceName(t *testing.T) {
	const sample = "order"
	handler := orderHandler([]byte(sample))
	for _, name := range []string{"shop", "shop/orders", "shop//orders", "shop/../orders", "shop/"} {
		t.Setenv("OTEL_SERVICE_NAME", name)
		req := httptest.NewRequest(http.MethodGet, "http://example.invalid"+checkoutPath(), nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || rec.Body.String() != sample ||
			req.Pattern != "GET /checkout/{id}" || req.PathValue("id") != name {
			t.Errorf("checkout lost service %q (status %d, pattern %q, id %q)", name, rec.Code, req.Pattern, req.PathValue("id"))
		}
	}
}
