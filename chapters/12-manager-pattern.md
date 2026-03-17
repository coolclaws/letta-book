# 第 12 章：Manager 模式与服务层

> Manager 不是简单的 CRUD 封装——它是业务逻辑与数据访问之间的桥梁，也是 Letta 服务化架构的核心。

## 服务层架构

Letta 在 ORM 之上构建了一层 Manager 服务层，位于 `services/` 目录下。每个 Manager 负责一个领域的业务逻辑，典型的有：

| Manager | 文件 | 职责 |
|---------|-----|------|
| AgentManager | `services/agent_manager.py` | Agent 生命周期管理 |
| MessageManager | `services/message_manager.py` | 消息 CRUD 与检索 |
| BlockManager | `services/block_manager.py` | 核心记忆块管理 |
| ToolManager | `services/tool_manager.py` | 工具注册与发现 |
| PassageManager | `services/passage_manager.py` | 向量存储与检索 |

这些 Manager 被 Agent 执行引擎和 REST API 层共同使用，是整个系统的"服务中枢"。

## AgentManager：最复杂的 Manager

`AgentManager`（`services/agent_manager.py` L120）是代码量最大的 Manager，因为 Agent 的创建涉及大量关联数据的协调。

### 构造器与依赖

```python
# 文件: letta/services/agent_manager.py L120-131
class AgentManager:
    """Manager class to handle business logic related to Agents."""

    def __init__(self, block_manager: Optional[BlockManager] = None):
        self.block_manager = block_manager or BlockManager()
        self.tool_manager = ToolManager()
        self.source_manager = SourceManager()
        self.message_manager = MessageManager()
        self.passage_manager = PassageManager()
        self.identity_manager = IdentityManager()
        self.file_agent_manager = FileAgentManager()
        self.archive_manager = ArchiveManager()
        self.conversation_manager = ConversationManager()
```

`AgentManager` 内部组合了 9 个其他 Manager。这种"Manager 组合 Manager"的模式看起来像是上帝对象（God Object），但实际上是合理的——因为 Agent 本身就是 Letta 系统的聚合根（Aggregate Root），它的创建和更新确实需要协调多个子域。

### 异步创建 Agent

`create_agent_async()`（L331）是最关键的方法，展示了 Agent 创建的完整流程：

```python
# 文件: letta/services/agent_manager.py L331-338
@trace_method
async def create_agent_async(
    self,
    agent_create: CreateAgent,
    actor: PydanticUser,
    _test_only_force_id: Optional[str] = None,
    _init_with_no_messages: bool = False,
    ignore_invalid_tools: bool = False,
) -> PydanticAgentState:
```

创建过程涉及：验证 LLM 配置、解析工具集、创建关联的 Block、初始化消息序列、设置工具规则等。这些操作在单个数据库事务中完成，保证了原子性。

### 批量关联表操作

Agent 与 Tool、Block、Source 之间是多对多关系，通过关联表（如 `tools_agents`、`blocks_agents`）维护。`AgentManager` 提供了优化的批量操作：

```python
# 文件: letta/services/agent_manager.py L228-248
@staticmethod
def _bulk_insert_pivot(session, table, rows: list[dict]):
    dialect = session.bind.dialect.name
    if dialect == "postgresql":
        stmt = pg_insert(table).values(rows).on_conflict_do_nothing()
    elif dialect == "sqlite":
        stmt = sa.insert(table).values(rows).prefix_with("OR IGNORE")
```

这里针对 PostgreSQL 和 SQLite 使用了不同的冲突处理语法（`ON CONFLICT DO NOTHING` vs `OR IGNORE`），体现了 Letta 对双数据库后端的完整支持。

`_replace_pivot_rows_async()`（L285-324）更进一步，实现了"全量替换"语义：先插入新行，再删除不在新集合中的旧行。PostgreSQL 版本使用了 `tuple_.in_()` 来高效过滤复合主键。

## BlockManager：带约束的 CRUD

`BlockManager`（`services/block_manager.py`）展示了 Manager 如何在 ORM 之上添加业务约束。创建和更新 Block 时，必须验证字符数限制：

```python
# 文件: letta/services/block_manager.py L33-57
def validate_block_limit_constraint(update_data: dict, existing_block: BlockModel):
    if "limit" in update_data:
        value_to_check = update_data.get("value", existing_block.value)
        limit_to_check = update_data["limit"]
        if value_to_check and limit_to_check < len(value_to_check):
            raise LettaInvalidArgumentError(
                f"Limit ({limit_to_check}) cannot be less than current "
                f"value length ({len(value_to_check)} characters)",
                argument_name="limit",
            )
```

这种验证逻辑放在 Manager 层而非 ORM 层，是因为它属于**业务规则**而非数据完整性约束。ORM 层只关心数据能否写入数据库，Manager 层关心数据是否符合业务语义。

## MessageManager：历史数据修复

`MessageManager`（`services/message_manager.py`）除了标准 CRUD 外，还包含了一个有趣的 `backfill_missing_tool_call_ids()`（L30）函数。这是为了修复 2025 年 10 月 1-6 日期间的一个 bug——当时 tool 类型的消息缺少 `tool_call_id`。

```python
# 文件: letta/services/message_manager.py L30-31
def backfill_missing_tool_call_ids(
    messages: list, agent_id: Optional[str] = None, ...
) -> list:
```

这个函数的存在说明了 Manager 层的另一个职责：**数据迁移和修复**。当底层数据格式变化时，Manager 负责在读取时透明地转换旧数据。

## ToolManager：工具注册

`ToolManager`（`services/tool_manager.py`）管理工具的注册、发现和沙箱执行。它处理 Letta 内置工具、用户自定义工具和 MCP 工具的统一注册。

Modal 沙箱集成（L50-80）展示了工具执行的隔离策略：用户自定义工具可以在 Modal 的远程沙箱中运行，与 Letta 服务进程隔离，防止恶意代码影响系统。

## PassageManager：向量检索

`PassageManager`（`services/passage_manager.py` L43）管理向量存储和相似度检索。它内嵌了一个带缓存的 embedding 函数：

```python
# 文件: letta/services/passage_manager.py L34-40
@async_redis_cache(key_func=lambda text, model, endpoint:
    f"{model}:{endpoint}:{text}")
async def get_openai_embedding_async(
    text: str, model: str, endpoint: str
) -> list[float]:
    client = AsyncOpenAI(api_key=..., base_url=endpoint)
    response = await client.embeddings.create(input=text, model=model)
    return response.data[0].embedding
```

`@async_redis_cache` 装饰器按 `model:endpoint:text` 组合缓存 embedding 结果，避免对相同文本的重复计算。这在 Agent 频繁检索相同查询时能显著降低延迟和成本。

## Manager 模式的设计哲学

为什么不直接让 API 层操作 ORM？这涉及三个考量：

**第一，关注点分离。** API 层只处理 HTTP 协议（参数校验、序列化、错误码映射），Manager 层只处理业务逻辑（权限检查、关联数据协调、约束验证），ORM 层只处理数据访问（SQL 生成、连接管理、事务控制）。

**第二，复用性。** 同一个 Manager 方法可以被 REST API、Agent 执行引擎、后台任务等多个调用方共用。例如 `AgentManager` 同时被 `LettaAgent._step()` 和 REST API 的 `/agents` 端点使用。

**第三，可测试性。** Manager 的依赖都是可替换的（如 `AgentManager` 接受可选的 `block_manager` 参数），便于在测试中注入 Mock 实现。

## 本章小结

Letta 的 Manager 层是连接 API 与 ORM 的服务中枢。`AgentManager` 作为聚合根管理器协调多个子域 Manager，`BlockManager` 在 CRUD 之上添加业务约束，`MessageManager` 处理历史数据修复，`PassageManager` 集成向量检索与缓存。Manager 模式的核心价值在于将业务逻辑从 API 和 ORM 中解耦出来，使得每一层都可以独立演化和测试。
