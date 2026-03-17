# 目录

## 第一部分：宏观认知

- [第 1 章：项目概览](/chapters/01-overview) — Letta/MemGPT 的起源、定位与设计哲学
- [第 2 章：仓库结构](/chapters/02-repo-structure) — 目录组织、模块划分与依赖关系

## 第二部分：核心抽象

- [第 3 章：AgentState 与生命周期](/chapters/03-agent-state) — Agent 状态模型与创建到执行的完整生命周期
- [第 4 章：Memory 模型与 Block 体系](/chapters/04-memory-model) — 三层记忆架构与 Block 抽象
- [第 5 章：Message 与对话协议](/chapters/05-message-protocol) — 消息格式、角色定义与工具调用协议
- [第 6 章：Tool 与 Schema 体系](/chapters/06-tool-schema) — 工具注册、类型推导与 JSON Schema 生成

## 第三部分：执行引擎

- [第 7 章：Agent.step() 同步执行循环](/chapters/07-sync-step) — 核心执行循环、函数调用链与心跳机制
- [第 8 章：LettaAgent 异步执行引擎](/chapters/08-async-engine) — 异步 Agent 实现与 Manager 协作
- [第 9 章：LLM Client 工厂与多模型适配](/chapters/09-llm-client) — 多提供商抽象与工厂模式
- [第 10 章：流式响应与 Streaming](/chapters/10-streaming) — 流式接口、分块处理与内心独白提取

## 第四部分：持久化与存储

- [第 11 章：ORM 层设计](/chapters/11-orm-layer) — SqlalchemyBase 基类、异步查询与死锁重试
- [第 12 章：Manager 模式与服务层](/chapters/12-manager-pattern) — 服务层抽象与 CRUD 操作封装
- [第 13 章：向量检索与 Archival Memory](/chapters/13-archival-memory) — 长期记忆存储与嵌入向量检索

## 第五部分：高级特性

- [第 14 章：上下文压缩与 Summarizer](/chapters/14-summarizer) — 上下文窗口管理与对话摘要
- [第 15 章：工具执行与沙箱隔离](/chapters/15-tool-execution) — 工具执行器类型与安全沙箱
- [第 16 章：Prompt 工程与系统提示生成](/chapters/16-prompt-engineering) — 系统提示组装与模板引擎

## 第六部分：生态与集成

- [第 17 章：REST API 与 FastAPI 服务](/chapters/17-rest-api) — HTTP 接口设计与路由组织
- [第 18 章：多租户与权限模型](/chapters/18-multi-tenancy) — 组织隔离、用户身份与访问控制

## 附录

- [附录 A：推荐阅读路径](/chapters/appendix-a-reading-path) — 按经验水平的阅读建议
- [附录 B：核心类型速查](/chapters/appendix-b-type-reference) — 关键 Pydantic 模型与 ORM 类型一览
- [附录 C：名词解释](/chapters/appendix-c-glossary) — Letta 生态常用术语
