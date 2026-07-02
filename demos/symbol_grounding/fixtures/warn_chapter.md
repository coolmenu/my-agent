# warn-path fixture

This sentence cites `OpenAI.Chat.Completions`, a real type path that appears in
`packages/agent-core/src/openai-chat-client.ts` but is NOT in the file this
fixture's trace claims to have read. It must land in the `warn` bucket: real
symbol, ungrounded by the read set.
