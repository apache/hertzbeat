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

// Package practice serves the fictional on-call website inside the managed browser proxy.
package practice

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"html/template"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
)

const (
	// Host is the fixed synthetic hostname authorized by the parent proxy.
	Host        = "practice.hertzbeat.invalid"
	origin      = "http://" + Host
	cookieName  = "hb_practice_session"
	maxFormSize = 2048
)

//go:embed page.html locales/*.json
var assets embed.FS

var (
	formProof = rand.Text()
	sites     = loadSites()
)

type site struct {
	base, language, session string
	pages                   map[string][]byte
}

func loadSites() map[string]*site {
	tmpl := template.Must(template.New("page.html").Option("missingkey=error").ParseFS(assets, "page.html"))
	result := make(map[string]*site)
	for _, lang := range []string{"en-US", "zh-CN", "zh-TW", "ja-JP", "pt-BR"} {
		slug := strings.ToLower(lang)
		raw, err := assets.ReadFile("locales/" + slug + ".json")
		if err != nil {
			panic(err)
		}
		var labels map[string]string
		if err := json.Unmarshal(raw, &labels); err != nil {
			panic(err)
		}
		s := &site{base: "/" + slug + "/", language: lang, session: rand.Text(), pages: make(map[string][]byte)}
		for _, page := range []string{"entry", "retry", "overview", "monitors"} {
			view := struct {
				Base, Language, Page, FormProof string
				Text                            map[string]string
			}{s.base, lang, page, formProof, labels}
			var body bytes.Buffer
			if err := tmpl.Execute(&body, view); err != nil {
				panic(err)
			}
			s.pages[page] = body.Bytes()
		}
		result[s.base] = s
	}
	return result
}

func practiceHost(authority string) bool {
	return authority == Host || authority == Host+":80"
}

// Serve handles the fixed practice origin after the parent proxy authorizes it.
func Serve(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")

	base, step := path.Split(r.URL.EscapedPath())
	s := sites[base]
	if s == nil || !practiceHost(r.Host) || r.TLS != nil || (r.URL.Host != "" && !practiceHost(r.URL.Host)) ||
		(r.URL.Scheme != "" && r.URL.Scheme != "http") || r.URL.User != nil || r.URL.RawQuery != "" || r.URL.ForceQuery {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	switch step {
	case "login":
		if r.Method != http.MethodPost {
			h.Set("Allow", "POST")
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		s.login(w, r)
	case "", "overview", "monitors":
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			h.Set("Allow", "GET, HEAD")
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if step == "" {
			// A replay starting at the entry must sign in even in a reused browser context.
			if r.Method == http.MethodGet {
				s.clearSession(w, r)
			}
			s.writePage(w, r, "entry", http.StatusOK)
			return
		}
		if !s.signedIn(r) {
			h.Set("Location", s.base)
			w.WriteHeader(http.StatusSeeOther)
			return
		}
		s.writePage(w, r, step, http.StatusOK)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (s *site) login(w http.ResponseWriter, r *http.Request) {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/x-www-form-urlencoded" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return
	}
	if r.Body == nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxFormSize+1))
	if len(body) > maxFormSize {
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		return
	}
	values, parseErr := url.ParseQuery(string(body))
	if err != nil || parseErr != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	for key, entries := range values {
		if len(entries) != 1 || (key != "username" && key != "password" && key != "formProof") {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
	}
	if !sameOriginForm(r, values) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if values.Get("username") != "oncall-demo" || values.Get("password") != "Practice-Only-42!" {
		s.clearSession(w, r)
		s.writePage(w, r, "retry", http.StatusUnauthorized)
		return
	}
	http.SetCookie(w, s.cookie(s.session))
	w.Header().Set("Location", s.base+"overview")
	w.WriteHeader(http.StatusSeeOther)
}

func sameOriginForm(r *http.Request, values url.Values) bool {
	switch r.Header.Get("Sec-Fetch-Site") {
	case "", "none", "same-origin":
	default:
		return false
	}
	switch r.Header.Get("Origin") {
	case "", origin, origin + ":80":
		return true
	case "null":
		// Browsers can redact a form POST's Origin under the no-referrer policy.
		return subtle.ConstantTimeCompare([]byte(values.Get("formProof")), []byte(formProof)) == 1
	default:
		return false
	}
}

func (s *site) signedIn(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	return err == nil && subtle.ConstantTimeCompare([]byte(c.Value), []byte(s.session)) == 1
}

func (s *site) cookie(value string) *http.Cookie {
	return &http.Cookie{Name: cookieName, Value: value, Path: s.base, HttpOnly: true, SameSite: http.SameSiteStrictMode}
}

func (s *site) clearSession(w http.ResponseWriter, r *http.Request) {
	if _, err := r.Cookie(cookieName); err == nil {
		c := s.cookie("")
		c.MaxAge = -1
		http.SetCookie(w, c)
	}
}

func (s *site) writePage(w http.ResponseWriter, r *http.Request, page string, status int) {
	body := s.pages[page]
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Language", s.language)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}
