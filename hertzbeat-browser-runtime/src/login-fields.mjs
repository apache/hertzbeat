/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Some login forms identify their one-time code only by name or id. Match complete identifiers so
// that fields for unrelated business codes or authenticator configuration never receive a login value.
const codeNames = ['otp', 'totp', 'otpcode', 'totpcode', 'otp_code', 'totp_code', 'totpmfa'];
const codeAttributes = codeNames.flatMap(name => [`[name="${name}" i]`, `[id="${name}" i]`]);
export const verificationCodeSelector = `input:is([autocomplete~="one-time-code" i],${codeAttributes.join(',')})`;
export const loginSecretSelector = `:is(input[type="password" i],${verificationCodeSelector})`;
