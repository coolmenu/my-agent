#!/usr/bin/env bun
/**
 * openai_hello_ts — raw HTTP port of demos/openai_hello/main.ml
 *
 *   bun demos/openai_hello_ts/main.ts
 *   Env: DEEPSEEK_API_KEY (Bun loads repo-root .env)
 */

const BASE_URL = "https://api.deepseek.com";
const MODEL = "deepseek-v4-flash";

const apiKey = Bun.env.DEEPSEEK_API_KEY;
if (!apiKey) {
  console.error("error: DEEPSEEK_API_KEY not set");
  process.exit(2);
}

const body = {
  model: MODEL,
  messages: [
    {
      role: "system",
      content: "You are a concise assistant. Reply in Chinese.",
    },
    {
      role: "user",
      content: "用一句话介绍 TypeScript agent loop 是什么,不要超过 30 个字。",
    },
  ],
  stream: false,
};

const resp = await fetch(`${BASE_URL}/chat/completions`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  },
  body: JSON.stringify(body),
});

const text = await resp.text();
if (!resp.ok) {
  console.error(`HTTP ${resp.status}\n${text}`);
  process.exit(1);
}

const json = JSON.parse(text) as {
  choices: Array<{ message: { content: string } }>;
};
console.log(json.choices[0]!.message.content);

export {};
