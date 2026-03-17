# 第 2 章：仓库结构

> 目录结构就是架构的投影——看懂布局，才能读懂设计。

## 顶层目录概览

Letta 核心代码位于 `letta/` 目录下，采用分层架构：

```
letta/
├── schemas/       # 数据模型层（Pydantic）
├── orm/           # 数据库映射层（SQLAlchemy）
├── services/      # 业务逻辑层
├── agents/        # Agent 实现
├── server/        # HTTP/WS 服务
├── llm_api/       # LLM 接口适配
├── functions/     # 工具函数与 Schema 生成
├── prompts/       # 系统提示词模板
└── client/        # SDK 客户端
```

## 依赖分层

### schemas/——数据契约

所有 Pydantic 模型的定义层，包含 `agent.py`、`block.py`、`memory.py`、`message.py`、`tool.py` 等。此层不依赖其他层，可被 SDK 直接复用。

### orm/——持久化映射

将 Schema 映射为数据库表，每个 ORM 模型关联对应的 Pydantic 类：

`# 文件: orm/message.py L23-26`

```python
class Message(SqlalchemyBase, OrganizationMixin, AgentMixin):
    __tablename__ = "messages"
    __pydantic_model__ = PydanticMessage
```

### services/——业务逻辑

最厚的一层，包含 `agent_manager.py`、`block_manager.py`、`message_manager.py`、`tool_manager.py` 等 Manager 类，以及 `tool_executor/`（沙箱执行）、`summarizer/`（上下文压缩）、`mcp/`（MCP 协议）等子模块。

### functions/——工具体系

```
functions/
├── schema_generator.py  # Python 函数 → JSON Schema
├── function_sets/       # 内置函数集（base.py、multi_agent.py）
└── mcp_client/          # MCP 工具客户端
```

## 数据流

一次请求的典型流转：`server/rest_api` 接收请求 → `services/` 加载 Agent 状态 → 构建 Agent 实例 → `llm_api/` 调用 LLM → `functions/` 执行工具 → `orm/` 持久化结果。

## 本章小结

Letta 采用 Schema → ORM → Services → Server 的分层架构，依赖方向自下而上。`schemas/` 是全局数据契约，`services/` 承载核心逻辑，`server/` 作为对外门面。理解这一分层是深入源码的前提。
