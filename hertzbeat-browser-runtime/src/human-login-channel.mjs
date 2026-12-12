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
import { HumanLogin } from './human-login.mjs';

/** A nested private-pipe exchange; the paused login owns the only reader throughout handoff. */
export async function humanLoginChannel(page, config, channel) {
  const auth = await HumanLogin.open(page, config);
  channel.flow.manualPrivacy = auth.privacy;
  channel.flow.cacheIneligible = true;
  channel.send({kind:'human',id:channel.id});
  while (!auth.resumed) {
    const command = await channel.read();
    if (!command || command.type === 'close') throw new Error('runtime_cancelled');
    if (command.type !== 'workspace' || command.deadline !== channel.deadline
      || !/^[a-zA-Z0-9-]{1,64}$/.test(command.id ?? '')) throw new Error('runtime_cancelled');
    if (channel.commands.has(command.id)) {
      channel.send({kind:'workspace',id:command.id,error:'WORKSPACE_COMMAND_REJECTED'}); continue;
    }
    if (channel.commands.size >= 256) throw new Error('runtime_cancelled');
    channel.commands.add(command.id);
    let result;
    try { result = await auth.command(command); }
    catch (error) { result = {error:error.message}; }
    channel.send({kind:'workspace',id:command.id,...result,
      ...(result.error ? {} : {leaseExpiresAt:Math.min(channel.deadline,auth.expiresAt)})});
    if (page.isClosed()) throw new Error('runtime_cancelled');
  }
  await auth.privacy.check();
}
