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
export const acceptedBusinessPaths = [
  '/#',
  '/orders#',
  '/orders?page=1#',
  '/orders?tab=metrics&env=prod',
  '/#/dashboard',
  '/orders#/list?page=1',
  '/orders#/dashboard?env=staging&tab=logs',
  '/orders?env=test#/dashboard/metrics?page=2',
  '/orders?tab=list#/services/overview/details?page=9999&env=qa',
  '/orders?env=dev&page=2&tab=dashboard#',
  ...['dev', 'development', 'test', 'qa', 'stage', 'staging', 'prod', 'production'].map(env => `/orders?env=${env}`),
  ...['dashboard', 'overview', 'list', 'details', 'metrics', 'logs', 'traces', 'services'].map(
    view => `/orders#/${view}?tab=${view}`
  )
];

export const rejectedBusinessPaths = [
  '/orders?#',
  '/orders?env=',
  '/orders?env=preview',
  '/orders?env=PROD',
  '/orders?tab=account',
  '/orders?Tab=logs',
  '/orders?tab=metrics=logs',
  '/orders?tab=logs&',
  '/orders?tab=logs&&env=prod',
  '/orders?%74ab=logs',
  '/orders?tab=lo%67s',
  '/orders?tab=logs%26env=prod',
  '/orders?tab=logs+',
  '/orders?tab=l\togs',
  '/orders?env=test#/list?env=test',
  '/orders?page=2#/logs?tab=logs&page=1',
  '/orders?tab=logs&env=prod#/dashboard?page=1&tab=metrics',
  '/orders?tab=logs#opaque',
  '/orders##',
  '/orders#/',
  '/orders#/?page=1',
  '/orders#/list?',
  '/orders#/list/',
  '/orders#/list//logs',
  '/orders#/dashboard/metrics/logs/traces',
  '/orders#/dashboard/callback',
  '/orders#/dashboard/example',
  '/orders#/dashboard%2Fmetrics',
  '/orders#/list?env=prod?tab=logs',
  '/orders#/logs?page=0',
  '/orders#/logs?env=dev#',
  '/orders#/logs?token=fixture',
  '/callback#',
  '/auth?tab=overview',
  '/login#/dashboard',
  '/a%2Fb#'
];

export const acceptedSuffixTargets = [
  'https://example.test/?page=1',
  'https://example.test/orders?page=9999',
  'https://example.test:8443/orders?page=20#/list',
  'http://127.0.0.1:4200/.tmp/fixture.html#/overview',
  'https://example.test/orders/42#/details',
  'https://example.test/authors?page=2',
  'https://oauthors.example.test/orders#/list',
  ...acceptedBusinessPaths.map(path => `https://example.test${path}`)
];
export const rejectedSuffixTargets = [
  'https://example.test/?',
  'https://example.test/orders?page=',
  'https://example.test/orders?page=0',
  'https://example.test/orders?page=01',
  'https://example.test/orders?page=10000',
  'https://example.test/orders?PAGE=1',
  'https://example.test/orders?page=1&page=2',
  'https://example.test/orders?page=1&q=x',
  'https://example.test/orders?q=x&page=1',
  'https://example.test/orders?page=%31',
  'https://example.test/orders?page=1%23/list',
  'https://example.test/orders?page=1#/list#/details',
  'https://example.test/orders#/List',
  'https://example.test/orders#/settings',
  'https://example.test/orders#overview',
  'https://example.test/orders#/overview/',
  'https://example.test/orders#/list?code=synthetic-code',
  'https://example.test/orders?token=synthetic-token#/list',
  'https://example.test/a%20b?page=1',
  'https://example.test/a%2Fb#/list',
  'https://example.test/%61uth?page=2',
  'https://example.test//orders?page=1',
  'https://example.test/login?page=1',
  'https://example.test/Sign-In#/list',
  'https://example.test/account/sign_in?page=2',
  'https://example.test/account/signin#/overview',
  'https://example.test/oauth/clients?page=1',
  'https://example.test/apps/authorize#/details',
  'https://example.test/sso.callback?page=1',
  'https://example.test/api/OTP#/overview',
  'https://example.test/settings/password?page=3',
  'https://example.test/auth-logout#/list',
  'https://example.test/user/auth?page=1#/list',
  'https://auth.example.test/orders?page=2',
  'https://login.example.test/#/list',
  'https://sso.example.test/orders#/overview',
  'https://example.test.auth/orders?page=1',
  'https://login.example.test/orders#',
  'https://auth.example.test/orders?env=prod',
  'https://user@example.test/orders?page=1',
  'https://user:synthetic@example.test/orders?page=1',
  'https://:synthetic@example.test/orders#/list',
  'file:///orders?page=1',
  'ftp://example.test/orders?page=1',
  `https://example.test/${'a'.repeat(2040)}?page=1`,
  ...rejectedBusinessPaths.map(path => `https://example.test${path}`)
];
