# my_agent 项目笔记

这是一个用 TypeScript/Bun 写的 agent 运行时，调用 DeepSeek。

目前能做：tool-calling loop、trace、context 管理、超大结果外置化、versioned memory。

还在探索的方向：把它变成一个本地知识写作助理。

模型路由原则：便宜的 flash 跑高频常规活，贵一点的 pro 跑低频的难任务。
