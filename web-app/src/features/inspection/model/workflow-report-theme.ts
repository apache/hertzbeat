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
type ReportPalette = {
  colorBgContainer: string;
  colorText: string;
  colorTextSecondary: string;
  colorBorderSecondary: string;
  colorSuccess: string;
  colorError: string;
};
/** Preview inherits application tokens; the downloaded evidence remains unchanged. */
export function themedReport(html: string, token: ReportPalette) {
  const colors = [
    token.colorBgContainer,
    token.colorText,
    token.colorTextSecondary,
    token.colorBorderSecondary,
    token.colorSuccess,
    token.colorError
  ];
  if (colors.some(value => !/^[#a-zA-Z0-9(),.%\s/-]+$/.test(value))) return html;
  const css = `body{background:${token.colorBgContainer};color:${token.colorText}}
    .muted{color:${token.colorTextSecondary}}
    .counts,details,th,td{border-color:${token.colorBorderSecondary}}
    .pass{color:${token.colorSuccess}}.fail{color:${token.colorError}}`;
  return html.replace('</style>', `${css}</style>`);
}
