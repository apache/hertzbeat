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

package practice_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/apache/hertzbeat/browser-target-proxy/practice"
	"golang.org/x/net/html"
)

const origin = "http://" + practice.Host
const sampleUser = "oncall-demo"
const samplePassword = "Practice-Only-42!"

func request(t *testing.T, method, path, body string, cookie *http.Cookie, headers ...string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, origin+path, strings.NewReader(body))
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	practice.Serve(w, req)
	h := w.Header()
	if h.Get("Cache-Control") != "no-store" || h.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("%s %s: missing privacy headers", method, path)
	}
	directives := strings.Split(h.Get("Content-Security-Policy"), "; ")
	for _, want := range []string{"default-src 'none'", "connect-src 'none'", "form-action 'self'", "frame-ancestors 'none'"} {
		if !slices.Contains(directives, want) {
			t.Fatalf("%s %s: missing directive %s", method, path, want)
		}
	}
	for _, plaintext := range []string{sampleUser, samplePassword, "attempted-private-value"} {
		if strings.Contains(w.Body.String(), plaintext) || strings.Contains(h.Get("Location"), plaintext) || strings.Contains(h.Get("Set-Cookie"), plaintext) {
			t.Fatal("response disclosed a submitted value")
		}
	}
	return w
}

func attr(n *html.Node, name string) string {
	for _, a := range n.Attr {
		if a.Key == name {
			return a.Val
		}
	}
	return ""
}

func textOf(n *html.Node) string {
	var b strings.Builder
	for c := range n.Descendants() {
		if c.Type == html.TextNode {
			b.WriteString(c.Data)
		}
	}
	return strings.TrimSpace(b.String())
}

// Match one element so duplicate accessible targets fail the recorder contract.
func one(t *testing.T, root *html.Node, tag, key, value string) *html.Node {
	t.Helper()
	var found *html.Node
	for n := range root.Descendants() {
		if n.Type == html.ElementNode && n.Data == tag && (key == "" || attr(n, key) == value) {
			if found != nil {
				t.Fatalf("duplicate <%s> with %s=%q", tag, key, value)
			}
			found = n
		}
	}
	if found == nil {
		t.Fatalf("missing <%s> with %s=%q", tag, key, value)
	}
	return found
}

func document(t *testing.T, w *httptest.ResponseRecorder, lang string) *html.Node {
	t.Helper()
	if w.Header().Get("Content-Language") != lang || w.Header().Get("Content-Type") != "text/html; charset=utf-8" {
		t.Fatal("incorrect document language or media type")
	}
	doc, err := html.Parse(strings.NewReader(w.Body.String()))
	if err != nil {
		t.Fatal(err)
	}
	if attr(one(t, doc, "html", "", ""), "lang") != lang {
		t.Fatal("incorrect HTML language")
	}
	for n := range doc.Descendants() {
		if n.Type == html.ElementNode && slices.Contains([]string{"script", "iframe", "link", "img", "object", "embed", "base"}, n.Data) {
			t.Fatalf("unexpected <%s>", n.Data)
		}
	}
	return doc
}

func TestLocalizedLoginAndInspection(t *testing.T) {
	for _, lang := range []string{"en-US", "zh-CN", "zh-TW", "ja-JP", "pt-BR"} {
		slug := strings.ToLower(lang)
		t.Run(slug, func(t *testing.T) {
			base := "/" + slug + "/"
			raw, err := os.ReadFile("locales/" + slug + ".json")
			if err != nil {
				t.Fatal(err)
			}
			var label struct{ UsernameLabel, PasswordLabel, Filled, SubmitLabel, ReadyText, DisplayName, InvalidLogin, SampleCaption string }
			if err := json.Unmarshal(raw, &label); err != nil {
				t.Fatal(err)
			}
			for _, path := range []string{"overview", "monitors"} {
				for _, method := range []string{"GET", "HEAD"} {
					w := request(t, method, base+path, "", nil)
					if w.Code != 303 || w.Header().Get("Location") != base || w.Body.Len() != 0 {
						t.Fatalf("fresh context reached %s", path)
					}
				}
			}
			entry := request(t, "GET", base, "", nil)
			failed := request(t, "POST", base+"login", "username=attempted-private-value&password=attempted-private-value", nil)
			if entry.Code != 200 || failed.Code != 401 || !strings.Contains(failed.Body.String(), label.InvalidLogin) || len(failed.Result().Cookies()) != 0 {
				t.Fatal("expected retryable inline login failure")
			}
			formValues := url.Values{"username": {sampleUser}, "password": {samplePassword}}
			for _, page := range []*httptest.ResponseRecorder{entry, failed} {
				if strings.Contains(page.Body.String(), label.ReadyText) || strings.Contains(page.Body.String(), "edge-gateway") {
					t.Fatal("unauthenticated page disclosed a later checkpoint")
				}
				doc := document(t, page, lang)
				form := one(t, doc, "form", "", "")
				if attr(form, "method") != "post" || attr(form, "action") != base+"login" || !strings.Contains(textOf(doc), label.DisplayName) {
					t.Fatal("wrong form destination or missing fictional account")
				}
				for _, field := range []struct{ name, kind, label string }{{"username", "text", label.UsernameLabel}, {"password", "password", label.PasswordLabel}} {
					input := one(t, form, "input", "name", field.name)
					if attr(input, "type") != field.kind || attr(input, "value") != "" || textOf(one(t, form, "label", "for", attr(input, "id"))) != field.label {
						t.Fatalf("incorrect %s control or accessible name", field.name)
					}
					status := one(t, input.Parent, "span", "class", "filled")
					if attr(input, "placeholder") != " " || attr(status, "aria-hidden") != "true" || label.Filled == "" || textOf(status) != label.Filled {
						t.Fatalf("incorrect public fill indicator for %s", field.name)
					}
				}
				submit := one(t, form, "button", "", "")
				if attr(submit, "type") != "submit" || attr(submit, "id") != "training-sign-in" || textOf(submit) != label.SubmitLabel {
					t.Fatal("incorrect submit control")
				}
				proof := one(t, form, "input", "type", "hidden")
				formValues.Set(attr(proof, "name"), attr(proof, "value"))
			}
			login := request(t, "POST", base+"login", formValues.Encode(), nil, "Origin", "null")
			cookies := login.Result().Cookies()
			if login.Code != 303 || login.Header().Get("Location") != base+"overview" || login.Body.Len() != 0 || len(cookies) != 1 {
				t.Fatal("expected an empty 303 and one session cookie")
			}
			session := cookies[0]
			if !session.HttpOnly || session.Secure || session.SameSite != http.SameSiteStrictMode || session.Domain != "" || session.Path != base ||
				session.MaxAge != 0 || !session.Expires.IsZero() || session.Value == "" {
				t.Fatal("incorrect session cookie scope")
			}
			again := request(t, "POST", base+"login", formValues.Encode(), nil, "Origin", origin)
			reissued := again.Result().Cookies()
			if again.Code != 303 || len(reissued) != 1 || reissued[0].Value != session.Value {
				t.Fatal("expected the proxy's fixed value for this locale")
			}
			otherBase := "/en-us/"
			if base == otherBase {
				otherBase = "/zh-cn/"
			}
			if w := request(t, "GET", otherBase+"overview", "", session); w.Code != 303 {
				t.Fatal("one locale accepted another locale's cookie")
			}
			overview := request(t, "GET", login.Header().Get("Location"), "", session)
			link := one(t, document(t, overview, lang), "a", "", "")
			if overview.Code != 200 || attr(link, "id") != "training-open-monitors" || textOf(link) != label.ReadyText ||
				attr(link, "href") != base+"monitors" || strings.Contains(overview.Body.String(), "edge-gateway") {
				t.Fatal("incorrect signed-in overview")
			}
			list := request(t, "GET", attr(link, "href"), "", session)
			doc := document(t, list, lang)
			row := one(t, doc, "th", "id", "training-monitor-name")
			if list.Code != 200 || attr(row, "scope") != "row" || textOf(row) != "edge-gateway" ||
				textOf(one(t, doc, "caption", "", "")) != label.SampleCaption || strings.Contains(list.Body.String(), label.ReadyText) {
				t.Fatal("incorrect sample list or non-unique ready checkpoint")
			}
			for path, get := range map[string]*httptest.ResponseRecorder{"": entry, "overview": overview, "monitors": list} {
				var cookie *http.Cookie
				if path != "" {
					cookie = session
				}
				head := request(t, "HEAD", base+path, "", cookie)
				if head.Code != get.Code || head.Body.Len() != 0 || !reflect.DeepEqual(head.Header(), get.Header()) {
					t.Fatalf("HEAD differs from GET for %s", path)
				}
			}
			restart := request(t, "GET", base, "", session)
			cleared := restart.Result().Cookies()
			if len(cleared) != 1 || cleared[0].Name != session.Name || cleared[0].Path != base || cleared[0].MaxAge >= 0 {
				t.Fatal("returning to the entry must clear its previous practice session")
			}
			session.Value += "x"
			if w := request(t, "GET", base+"overview", "", session); w.Code != 303 {
				t.Fatal("altered session accepted")
			}
		})
	}
}

func TestRequestBoundaries(t *testing.T) {
	for _, path := range []string{"/", "/fr-fr/", "/en-US/", "/en-us", "/en-us/extra", "/en-us/monitors/", "/en-us//overview",
		"/en-us/./overview", "/en-us/%6fverview", "/en-us%2Flogin", "/en-us/?", "/en-us/overview?sample=private", "/en-us/login?"} {
		if got := request(t, "GET", path, "", nil); got.Code != 404 || got.Body.Len() != 0 {
			t.Errorf("unexpected response to %s", path)
		}
	}
	for _, path := range []string{"/en-us/", "/en-us/overview", "/en-us/monitors", "/en-us/login"} {
		allow := "GET, HEAD"
		if path == "/en-us/login" {
			allow = "POST"
		}
		for _, method := range []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
			if slices.Contains(strings.Split(allow, ", "), method) {
				continue
			}
			if got := request(t, method, path, "", nil); got.Code != 405 || got.Header().Get("Allow") != allow || got.Body.Len() != 0 {
				t.Errorf("unexpected %s %s response", method, path)
			}
		}
	}
	tunnel := httptest.NewRecorder()
	practice.Serve(tunnel, httptest.NewRequest("CONNECT", practice.Host+":80", nil))
	if tunnel.Code != 404 || tunnel.Body.Len() != 0 {
		t.Fatal("accepted an authority-form CONNECT")
	}
	for _, tc := range []struct {
		body    string
		headers []string
		code    int
	}{
		{strings.Repeat("x", 4096), nil, 413},
		{"username=%", nil, 400},
		{"username=a&username=b", nil, 400},
		{"username=a&extra=b", nil, 400},
		{"{}", []string{"Content-Type", "application/json"}, 415},
		{"", []string{"Origin", "https://outside.invalid"}, 403},
		{"", []string{"Origin", "null"}, 403},
		{"", []string{"Sec-Fetch-Site", "cross-site"}, 403},
	} {
		if w := request(t, "POST", "/en-us/login", tc.body, nil, tc.headers...); w.Code != tc.code || len(w.Result().Cookies()) != 0 {
			t.Errorf("expected rejection %d, got %d", tc.code, w.Code)
		}
	}
	w := httptest.NewRecorder()
	practice.Serve(w, httptest.NewRequest("GET", "http://outside.invalid/en-us/", nil))
	if w.Code != 404 || w.Body.Len() != 0 {
		t.Fatal("accepted another host")
	}
}
