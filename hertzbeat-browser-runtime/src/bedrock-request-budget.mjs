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
export const BEDROCK_BUDGET_LIMITS = Object.freeze({ maxOutputTokens:4096, maxImages:4,
  maxImageBytes:8388608, maxImagePixels:8388608, maxTextBytes:131072 });
export function validateRequestBudget(policy) {
  for(const [key,max] of Object.entries(BEDROCK_BUDGET_LIMITS)) {
    if(!Number.isSafeInteger(policy?.[key]) || policy[key]<1 || policy[key]>max)throw new Error('bedrock_request_budget_invalid');
  }
  return Object.fromEntries(Object.keys(BEDROCK_BUDGET_LIMITS).map(k=>[k,policy[k]]));
}
const fail=()=>new Error('bedrock_request_budget_exceeded');
const keys=(value,allowed)=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).every(k=>allowed.includes(k));
/** No remote image URLs, opaque file IDs, image rewrites, or unchecked multimodal inputs. */
export async function budgetBedrockBody(body, config, check=()=>{}) {
  const limits=validateRequestBudget(config);
  // Only the reviewed Chat Completions model contract is supported by this budget adapter.
  if(config.model!=='us.openai.gpt-6.1-sol')throw new Error('bedrock_request_budget_invalid');
  const value=JSON.parse(body);
  if(!keys(value,['model','messages','stream','n','max_completion_tokens','temperature','top_p','seed',
    'response_format','reasoning_effort','frequency_penalty','presence_penalty','stop']) || value.model!==config.model
    || value.stream===true || (value.n!==undefined && value.n!==1)
    || !Array.isArray(value.messages) || value.messages.length<1 || value.messages.length>128)throw fail();
  if(value.max_completion_tokens!==undefined && (!Number.isSafeInteger(value.max_completion_tokens) || value.max_completion_tokens<1))throw fail();
  value.max_completion_tokens=Math.min(value.max_completion_tokens??limits.maxOutputTokens,limits.maxOutputTokens);
  value.n=1;value.stream=false;
  // Serialize non-image material separately; bytes are not claimed to be token counts.
  const projection=structuredClone(value);
  const images=[];
  for(let i=0;i<value.messages.length;i++) {
    const message=value.messages[i];
    if(!keys(message,['role','content']) || !['system','developer','user','assistant'].includes(message.role))throw fail();
    if(typeof message.content==='string')continue;
    if(!Array.isArray(message.content) || message.content.length>128)throw fail();
    for(let j=0;j<message.content.length;j++) {
      const part=message.content[j];
      if(part?.type==='text' && keys(part,['type','text']) && typeof part.text==='string')continue;
      if(part?.type!=='image_url' || !keys(part,['type','image_url']) || !keys(part.image_url,['url','detail'])
        || typeof part.image_url.url!=='string' || (part.image_url.detail!==undefined && !['low','high','auto','original'].includes(part.image_url.detail)))throw fail();
      const match=/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image_url.url);
      if(!match || match[2].length%4!==0)throw fail();
      images.push({format:match[1],encoded:match[2]});
      projection.messages[i].content[j].image_url.url='[bounded-image]';
    }
  }
  if(images.length>limits.maxImages || Buffer.byteLength(JSON.stringify(projection))>limits.maxTextBytes)throw fail();
  let bytes=0,pixels=0;
  for(const image of images) {
    check();
    const data=Buffer.from(image.encoded,'base64');
    if(data.toString('base64')!==image.encoded)throw fail();
    bytes+=data.length;if(bytes>limits.maxImageBytes)throw fail();
    const { default: sharp } = await import('sharp');
    check();
    const decoder=sharp(data,{limitInputPixels:limits.maxImagePixels,failOn:'warning',animated:false});
    const info=await decoder.metadata();check();
    if(info.format!==image.format || (info.pages??1)!==1 || !Number.isSafeInteger(info.width) || !Number.isSafeInteger(info.height)
      || info.width<1 || info.height<1)throw fail();
    pixels+=info.width*info.height;if(!Number.isSafeInteger(pixels) || pixels>limits.maxImagePixels)throw fail();
    // Decode, rather than trusting dimensions from an incomplete/forged header. Never upload the decoded copy.
    await decoder.raw().toBuffer();check();
  }
  check();return JSON.stringify(value);
}
