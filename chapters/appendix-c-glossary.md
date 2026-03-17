# 附录 C：名词解释

> 本附录整理了 Letta 源码和文档中频繁出现的核心术语，按字母顺序排列，方便快速查阅。

## A

**Actor**
操作者身份。在 Letta 的 Service 层中，几乎每个方法都接受一个 `actor: User` 参数，代表当前执行操作的用户。Actor 的 `organization_id` 用于数据隔离过滤，确保多租户安全。

**Agent**
Letta 系统的核心实体。一个 Agent 拥有独立的记忆（Memory）、工具集（Tools）、LLM 配置和系统提示。Agent 通过 `step()` 方法处理用户消息，并将状态持久化到数据库中。

**Agent Step**
Agent 处理一次用户输入的完整执行单元。一个 Step 包含：接收消息、构建 LLM 请求、解析响应、执行工具调用、更新状态等环节。参见第 6 章。

**Archival Memory**
归档记忆。Agent 可以通过 `archival_memory_insert` 工具主动写入的长期记忆存储。基于向量嵌入实现语义检索，容量不受上下文窗口限制。参见第 13 章。

## B

**Block**
核心记忆的基本单元。每个 Block 有一个标签（label，如 `human`、`persona`）、文本内容（value）和容量限制（limit）。多个 Block 组成一个 Memory 对象。参见第 5 章。

## C

**Compaction**
消息压缩，即 Summarization 的另一种叫法。当上下文窗口接近满载时，通过摘要或裁剪来减少消息数量。

**Conversation**
对话。一个 Agent 可以同时进行多个独立的 Conversation，每个 Conversation 可以拥有隔离的 Memory Block。

**Core Memory**
核心记忆。指 Agent 的 In-Context Memory，由一组 Block 组成，直接嵌入到系统提示中。Agent 可以通过 `core_memory_append`、`core_memory_replace` 等工具修改核心记忆。

## E

**Embedding**
向量嵌入。将文本转化为高维向量的过程。Letta 使用 Embedding 实现 Archival Memory 和文件的语义检索。通过 `EmbeddingConfig` 配置嵌入模型和维度。

**EphemeralSummaryAgent**
临时摘要 Agent。一个轻量级的 Agent 实例，专门用于后台执行消息摘要任务，将摘要结果写入 Memory Block。参见第 14 章。

## F

**fire_and_forget**
"发射即忘"模式。将异步任务包装为后台 Task，不等待其完成。常用于 Summarizer 的后台摘要任务，避免阻塞主对话流程。

## H

**Heartbeat**
心跳机制。在早期 MemGPT 设计中，Agent 可以通过心跳请求获得额外的执行步骤。现代 Letta 中的 `letta_v1_agent` 已简化了这一机制，但概念仍保留在工具设计中。

## I

**Identity**
终端用户身份。不同于系统内部的 User，Identity 代表与 Agent 对话的外部用户。通过 `identifier_key` 与外部系统关联，可绑定多个 Agent 和 Block。

**In-Context Memory**
上下文内记忆。直接包含在 LLM 的上下文窗口中的记忆信息，由 Core Memory 的 Block 内容和 Memory 元数据组成。参见第 5 章和第 16 章。

## L

**Letta**
本项目的名称，前身为 MemGPT。Letta 是一个为 LLM Agent 提供持久化记忆和工具调用能力的框架。

## M

**Manager**
管理器。Letta 的 Service 层核心模式，每种实体类型都有对应的 Manager（如 `AgentManager`、`BlockManager`、`PassageManager` 等），负责该实体的业务逻辑和数据持久化。

**MemGPT**
Letta 的前身项目名称，源自 2023 年的学术论文"MemGPT: Towards LLMs as Operating Systems"。论文提出了将 LLM 上下文管理类比为操作系统虚拟内存的思想。

**Memory**
记忆模型。包含一组 Block 的容器，提供 `compile()` 方法将所有 Block 编译为字符串注入系统提示。

## O

**Organization**
组织。多租户架构中的隔离单元。所有实体（User、Agent、Tool 等）都归属于一个 Organization，通过 `organization_id` 实现数据隔离。

## P

**Passage**
文本片段。Archival Memory 和文件索引的基本存储单元。分为 `SourcePassage`（来自外部文件）和 `ArchivalPassage`（Agent 写入的记忆）两种类型。

**PromptGenerator**
提示生成器。负责将系统提示模板、Memory 内容、元数据和工具规则编译为最终的系统消息。参见第 16 章。

## R

**Recall Memory**
回忆记忆。指存储在数据库中的完整对话历史。Agent 可以通过 `conversation_search` 工具检索历史消息，但这些消息不直接出现在上下文窗口中。

## S

**Sandbox**
沙箱。用户自定义工具的隔离执行环境。支持 Local（本地进程隔离）、E2B（远程沙箱）和 Modal（云端沙箱）三种后端。参见第 15 章。

**Summarizer**
摘要器。负责在上下文窗口接近满载时压缩消息历史。支持静态缓冲（裁剪）和部分淘汰（摘要）两种模式。参见第 14 章。

**SyncServer**
同步服务器。Letta 的服务端主类，在 FastAPI 的生命周期中初始化，管理默认组织和用户的创建。

## T

**Tool**
工具。Agent 可以调用的函数。包含源代码、JSON Schema 和工具类型。按类型分为 Core（核心）、Builtin（内置）、MCP（外部协议）和 Custom（自定义）等。

**Tool Executor**
工具执行器。根据工具类型选择执行策略的组件。核心工具直接执行，自定义工具在沙箱中隔离执行。参见第 15 章。

**ToolRule**
工具规则。控制工具调用顺序的约束条件，如初始工具规则、终止工具规则和子工具规则。由 `ToolRulesSolver` 编译为提示文本注入系统消息。
