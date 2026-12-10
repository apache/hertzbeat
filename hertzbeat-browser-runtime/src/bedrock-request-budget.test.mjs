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
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { budgetBedrockBody,validateRequestBudget } from './bedrock-request-budget.mjs';
const config={model:'us.openai.gpt-6.1-sol',maxOutputTokens:1024,maxImages:1,maxImageBytes:4194304,maxImagePixels:2097152,maxTextBytes:65536};
const request=(parts,extra={})=>JSON.stringify({model:config.model,messages:[{role:'user',content:parts}],...extra});
const text=[{type:'text',text:'synthetic'}];
const image=data=>({type:'image_url',image_url:{url:'data:image/png;base64,'+data.toString('base64'),detail:'high'}});
test('missing or zero installation budgets fail closed',()=>{
 for(const key of Object.keys(config).filter(k=>k!=='model')) for(const value of [undefined,0,-1,1.5])assert.throws(()=>validateRequestBudget({...config,[key]:value}),/bedrock_request_budget_invalid/);
});
test('single documented completion-token cap is injected or tightened before signing',async()=>{
 const result=JSON.parse(await budgetBedrockBody(request(text),config));
 assert.equal(result.max_completion_tokens,1024);assert.equal(result.n,1);assert.equal(result.stream,false);
 assert.equal(JSON.parse(await budgetBedrockBody(request(text,{max_completion_tokens:32}),config)).max_completion_tokens,32);
 assert.equal(JSON.parse(await budgetBedrockBody(request(text,{max_completion_tokens:2048}),config)).max_completion_tokens,1024);
 await assert.rejects(budgetBedrockBody(request(text,{max_tokens:50}),config));
});
test('unknown cost-bearing structures, remote images, multiple completions and invalid tokens reject',async()=>{
 for(const body of [request(text,{tools:[]}),request(text,{n:2}),request(text,{max_completion_tokens:0}),request([{type:'input_audio',input_audio:{}}]),request([{type:'image_url',image_url:{url:'https://example.org/a.png'}}])])await assert.rejects(budgetBedrockBody(body,config));
});
test('image limits use real decoded pixels and bytes; accepted image is unchanged',async()=>{
 const png=await sharp({create:{width:20,height:10,channels:3,background:'#fff'}}).png().toBuffer();
 const body=request([...text,image(png)]);const result=JSON.parse(await budgetBedrockBody(body,config));
 assert.equal(result.messages[0].content[1].image_url.url,image(png).image_url.url);
 for(const limits of [{maxImagePixels:199},{maxImageBytes:png.length-1}])await assert.rejects(budgetBedrockBody(body,{...config,...limits}));
 await assert.rejects(budgetBedrockBody(request([image(png),image(png)]),config));
 await assert.rejects(budgetBedrockBody(request([image(png),image(png)]),{...config,maxImages:2,maxImagePixels:399}));
});
test('truncated/forged image and text overflow reject rather than using encoded length as pixel proof',async()=>{
 const png=await sharp({create:{width:20,height:10,channels:3,background:'#fff'}}).png().toBuffer();
 await assert.rejects(budgetBedrockBody(request([image(png.subarray(0,30))]),config));
 await assert.rejects(budgetBedrockBody(request([{...image(png),image_url:{url:image(png).image_url.url.replace('image/png','image/jpeg')}}]),config));
 await assert.rejects(budgetBedrockBody(request(text),{...config,maxTextBytes:10}));
});
test('no credentials or network are needed to validate images and abort after decode',async()=>{
 const png=await sharp({create:{width:2,height:2,channels:3,background:'#fff'}}).png().toBuffer();let calls=0;
 await assert.rejects(budgetBedrockBody(request([image(png)]),config,()=>{if(++calls>1)throw new Error('cancelled');}),/cancelled/);
});
test('unreviewed model parameter contracts fail closed even under a matching deployment',async()=>{
 await assert.rejects(budgetBedrockBody(request(text).replace(config.model,'other-model'),{...config,model:'other-model'}),/bedrock_request_budget_invalid/);
});
test('Midscene JPEG preprocessing output is truly decoded and pixel bounded',async()=>{
 const jpeg=await sharp({create:{width:20,height:10,channels:3,background:'#fff'}}).jpeg().toBuffer();
 const part={type:'image_url',image_url:{url:'data:image/jpeg;base64,'+jpeg.toString('base64')}};
 const result=JSON.parse(await budgetBedrockBody(request([part]),config));
 assert.equal(result.messages[0].content[0].image_url.url,part.image_url.url);
 await assert.rejects(budgetBedrockBody(request([part]),{...config,maxImagePixels:199}));
 await assert.rejects(budgetBedrockBody(request([{...part,image_url:{url:'data:image/jpeg;base64,'+jpeg.subarray(0,40).toString('base64')}}]),config));
});
