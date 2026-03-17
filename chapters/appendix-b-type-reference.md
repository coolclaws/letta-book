# 附录 B：核心类型速查

> 本附录汇总了 Letta 源码中最常用的核心类型，方便在阅读和开发过程中快速查阅。

## Pydantic Schema 类型

| 类型 | 文件路径 | 关键字段 | 说明 |
|------|----------|----------|------|
| `AgentState` | `schemas/agent.py` | `id`, `name`, `memory`, `llm_config`, `embedding_config`, `tools`, `tool_rules`, `message_ids`, `system` | Agent 的完整状态快照，包含重建 Agent 所需的一切信息 |
| `Memory` | `schemas/memory.py` | `blocks` (List[Block]) | 内存模型，管理多个 Block 的集合，提供 `compile()` 方法 |
| `Block` | `schemas/block.py` | `id`, `label`, `value`, `limit`, `is_template` | 核心记忆单元，每个 Block 有标签、文本内容和容量限制 |
| `Message` | `schemas/message.py` | `id`, `role`, `content`, `tool_calls`, `agent_id`, `step_id`, `created_at` | 对话消息，支持多种角色和内容类型 |
| `Tool` | `schemas/tool.py` | `id`, `name`, `source_code`, `source_type`, `tool_type`, `json_schema`, `return_char_limit` | 工具定义，包含源码、类型和 JSON Schema |
| `LLMConfig` | `schemas/llm_config.py` | `model`, `model_endpoint_type`, `context_window`, `put_inner_thoughts_in_kwargs`, `enable_reasoner` | LLM 连接与生成参数配置 |
| `EmbeddingConfig` | `schemas/embedding_config.py` | `embedding_endpoint_type`, `embedding_model`, `embedding_dim`, `embedding_chunk_size` | 向量嵌入模型配置 |
| `Passage` | `schemas/passage.py` | `id`, `text`, `embedding`, `embedding_config`, `archive_id`, `source_id`, `tags` | 文本片段，用于 Archival Memory 和文件索引 |
| `User` | `schemas/user.py` | `id`, `name`, `organization_id` | 系统用户，作为 `actor` 贯穿全栈 |
| `Organization` | `schemas/organization.py` | `id`, `name`, `privileged_tools` | 多租户的根节点 |
| `Identity` | `schemas/identity.py` | `id`, `identifier_key`, `name`, `identity_type`, `properties`, `agent_ids`, `block_ids` | 终端用户身份，支持关联 Agent 和 Block |
| `ToolRule` | `schemas/tool_rule.py` | `tool_name`, 规则类型（`InitToolRule`, `TerminalToolRule`, `ChildToolRule` 等） | 工具调用顺序约束规则 |
| `ToolExecutionResult` | `schemas/tool_execution_result.py` | `status`, `func_return`, `agent_state`, `stdout`, `stderr` | 工具执行的返回结果 |
| `SandboxConfig` | `schemas/sandbox_config.py` | `sandbox_type`, `config` (LocalSandboxConfig / E2BSandboxConfig) | 沙箱环境配置 |

## ORM 模型类型

| 类型 | 文件路径 | 对应表名 | 说明 |
|------|----------|----------|------|
| `Agent` | `orm/agent.py` | `agents` | Agent 的数据库模型，包含所有关联关系 |
| `Block` | `orm/block.py` | `blocks` | Block 的数据库模型，支持版本追踪 |
| `SourcePassage` | `orm/passage.py` | `source_passages` | 来自外部文件的文本片段 |
| `ArchivalPassage` | `orm/passage.py` | `archival_passages` | Agent 写入的归档记忆 |
| `Organization` | `orm/organization.py` | `organizations` | 组织模型，对象树的根 |
| `User` | `orm/user.py` | `users` | 用户模型，包含 OrganizationMixin |
| `Identity` | `orm/identity.py` | `identities` | 终端用户身份模型 |
| `Conversation` | `orm/conversation.py` | `conversations` | 对话模型，支持隔离的 Memory Block |
| `Message` | `orm/message.py` | `messages` | 消息的数据库模型 |
| `Step` | `orm/step.py` | `steps` | Agent 执行步骤记录 |
| `Run` | `orm/run.py` | `runs` | Agent 运行记录 |

## Service / Manager 类型

| 类型 | 文件路径 | 说明 |
|------|----------|------|
| `AgentManager` | `services/agent_manager.py` | Agent 的 CRUD 与状态管理 |
| `BlockManager` | `services/block_manager.py` | Block 的 CRUD 与版本管理 |
| `MessageManager` | `services/message_manager.py` | 消息的持久化与检索 |
| `PassageManager` | `services/passage_manager.py` | Passage 的创建与向量检索 |
| `OrganizationManager` | `services/organization_manager.py` | 组织的生命周期管理 |
| `ToolExecutionManager` | `services/tool_executor/tool_execution_manager.py` | 工具执行的入口与编排 |
| `Summarizer` | `services/summarizer/summarizer.py` | 上下文压缩与消息淘汰 |
| `PromptGenerator` | `prompts/prompt_generator.py` | 系统提示的编译与渲染 |

## 枚举类型

| 类型 | 文件路径 | 关键值 | 说明 |
|------|----------|--------|------|
| `AgentType` | `schemas/enums.py` | `memgpt_agent`, `letta_v1_agent`, `sleeptime_agent`, `react_agent` 等 | Agent 类型枚举 |
| `ToolType` | `schemas/enums.py` | `LETTA_CORE`, `LETTA_BUILTIN`, `EXTERNAL_MCP` 等 | 工具类型，决定执行器分发 |
| `MessageRole` | `schemas/enums.py` | `user`, `assistant`, `system`, `tool` | 消息角色 |
| `SummarizationMode` | `services/summarizer/enums.py` | `STATIC_MESSAGE_BUFFER`, `PARTIAL_EVICT_MESSAGE_BUFFER` | 摘要策略模式 |
| `SandboxType` | `schemas/enums.py` | `LOCAL`, `E2B` | 沙箱运行环境类型 |
