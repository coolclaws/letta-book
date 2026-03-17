# 第 1 章：项目概览

> Letta（前身 MemGPT）是一个为 LLM 赋予持久记忆的有状态 Agent 框架，将操作系统的内存管理思想引入 AI 智能体领域。

## 从 MemGPT 到 Letta

2023 年，MemGPT 论文提出了一个颠覆性思路：借鉴操作系统的虚拟内存机制，为 LLM 构建多层级记忆体系。LLM 的上下文窗口类似物理内存——容量有限。MemGPT 通过在上下文窗口与外部存储之间智能调度信息，让 Agent 拥有理论上无限的记忆能力。

README 中这样定位项目：

> "Letta is the platform for building stateful agents: AI with advanced memory that can learn and self-improve over time."

## 核心导出与设计哲学

`# 文件: letta/__init__.py L25-48`

```python
from letta.schemas.agent import AgentState as AgentState
from letta.schemas.block import Block as Block
from letta.schemas.memory import Memory as Memory
from letta.schemas.message import Message as Message
from letta.schemas.tool import Tool as Tool
```

这段顶层导出勾勒了框架五个核心概念。Letta 的设计哲学是 **Agent 即数据库支撑的持久化进程**，体现在三个层面：

### 状态即记录

每个 Agent 的完整状态持久化在数据库中，可随时停止和恢复，如同操作系统中的进程。

### 三层记忆

Core Memory（上下文中）、Recall Memory（历史消息）、Archival Memory（向量存储），Agent 可在三层之间主动搬运信息。

### 工具驱动演化

Agent 通过工具函数读写自身记忆，自主决定"记住什么"和"忘掉什么"。

## 关键特性

`# 文件: letta/__init__.py L4-8`

```python
try:
    __version__ = version("letta")
except PackageNotFoundError:
    __version__ = "0.16.6"
```

项目当前处于 0.16.x 快速迭代阶段，支持 OpenAI、Anthropic 等十余种模型 Provider，提供 Python/TypeScript 双 SDK，支持 MCP 协议扩展，具备 REST API 和 CLI 两种接入方式。

## 本章小结

Letta 将操作系统内存管理思想创造性地应用于 LLM Agent 领域，以"持久化有状态 Agent"为核心构建了完整的生命周期管理平台。后续章节将逐一深入各核心模块的源码实现。
