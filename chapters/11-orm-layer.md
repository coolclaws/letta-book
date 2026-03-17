# 第 11 章：ORM 层设计

> 数据库操作看似平凡，但在高并发的 Agent 服务中，每一个死锁重试和超时处理都关乎系统的可靠性。

## SqlalchemyBase：ORM 基石

`SqlalchemyBase` 定义于 `orm/sqlalchemy_base.py` L107，是 Letta 所有 ORM 模型的抽象基类。它继承自 SQLAlchemy 的 `Base` 和自定义的 `CommonSqlalchemyMetaMixins`，统一提供了 CRUD 操作、分页查询、访问控制和错误处理。

```python
# 文件: letta/orm/sqlalchemy_base.py L107-112
class SqlalchemyBase(CommonSqlalchemyMetaMixins, Base):
    __abstract__ = True
    __order_by_default__ = "created_at"
    id: Mapped[str] = mapped_column(String, primary_key=True)
```

所有模型默认按 `created_at` 排序，使用字符串类型的主键（而非自增整数）。字符串 ID 的选择是深思熟虑的：它支持分布式生成（如 `f"agent-{uuid4()}"`），且在 API 层面对客户端更友好。

## 异步 list_async：分页查询的标杆实现

`list_async()` 方法（L116-214）是整个 ORM 层最复杂也最重要的方法。它实现了基于游标的分页、日期范围过滤、文本搜索、向量相似度排序和访问控制——全部在一个方法中。

```python
# 文件: letta/orm/sqlalchemy_base.py L116-138
@classmethod
@handle_db_timeout
async def list_async(
    cls,
    *,
    db_session: "AsyncSession",
    before: Optional[str] = None,
    after: Optional[str] = None,
    limit: Optional[int] = 50,
    query_text: Optional[str] = None,
    query_embedding: Optional[List[float]] = None,
    ascending: bool = True,
    actor: Optional["User"] = None,
    access: Optional[List[Literal["read", "write", "admin"]]] = ["read"],
    ...
) -> List["SqlalchemyBase"]:
```

### 游标分页的精妙之处

传统的 offset 分页在大数据集上性能差，且有"幻读"问题。Letta 采用基于 `created_at + id` 的游标分页（L304-346），通过复合条件避免了时间戳相同时的歧义：

```python
# 文件: letta/orm/sqlalchemy_base.py L324-331
conditions.append(
    or_(
        cls.created_at < before_obj.created_at if ascending
            else cls.created_at > before_obj.created_at,
        and_(cls.created_at == before_obj.created_at,
             cls.id < before_obj.id),
    )
)
```

当同时提供 `before` 和 `after` 时，查询取两个游标之间的窗口，并通过 `limit * 2` 预取后在 `_list_postprocess()` 中裁剪，确保结果集不超限。

## 死锁重试机制

高并发场景下，数据库死锁是不可避免的。Letta 在 `create_async()`（L546-598）、`update_async()`（L733-777）、`batch_create_async()`（L599-657）等写操作中都实现了统一的重试逻辑：

```python
# 文件: letta/orm/sqlalchemy_base.py L40-41
_DEADLOCK_MAX_RETRIES = 3
_DEADLOCK_BASE_DELAY = 0.1
```

```python
# 文件: letta/orm/sqlalchemy_base.py L577-597
for attempt in range(_DEADLOCK_MAX_RETRIES):
    try:
        db_session.add(self)
        await db_session.commit()
        return self
    except (DBAPIError, IntegrityError) as e:
        if _is_deadlock_error(e) and attempt < _DEADLOCK_MAX_RETRIES - 1:
            await db_session.rollback()
            await asyncio.sleep(_DEADLOCK_BASE_DELAY * (2**attempt))
            continue
        self._handle_dbapi_error(e)
```

指数退避（`0.1 * 2^attempt`）避免了重试风暴。`_is_deadlock_error()` 函数（L44-54）检查 PostgreSQL 的 `40P01` 错误码，同时兼容 psycopg2、pg8000 和 asyncpg 三种驱动的错误封装格式。

## 超时处理装饰器

`handle_db_timeout`（L57-94）是一个同步/异步双模装饰器，捕获 SQLAlchemy 的 `TimeoutError` 和 asyncpg 的 `QueryCanceledError`，统一转换为 `DatabaseTimeoutError`：

```python
# 文件: letta/orm/sqlalchemy_base.py L57-94
def handle_db_timeout(func):
    if not inspect.iscoroutinefunction(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            try:
                return func(*args, **kwargs)
            except TimeoutError as e:
                raise DatabaseTimeoutError(...)
```

通过 `inspect.iscoroutinefunction()` 在装饰时判断目标函数类型，自动选择同步或异步包装器。这避免了为每种情况编写独立装饰器的冗余。

## 关键 ORM 模型

### Agent 模型

`Agent`（`orm/agent.py` L45）是最核心的模型，包含 20+ 字段和 10+ 关系。关系定义使用了多种加载策略：

```python
# 文件: letta/orm/agent.py L135-144
tools: Mapped[List["Tool"]] = relationship(
    "Tool", secondary="tools_agents", lazy="selectin", passive_deletes=True
)
core_memory: Mapped[List["Block"]] = relationship(
    "Block", secondary="blocks_agents", lazy="selectin",
    passive_deletes=True, back_populates="agents",
)
```

`lazy="selectin"` 表示使用 SELECT IN 加载策略——在查询 Agent 时自动加载关联的 tools 和 blocks，一次子查询即可获取所有关联数据，避免了 N+1 问题。

### Message 模型

`Message`（`orm/message.py` L23）定义了丰富的索引来优化查询性能：

```python
# 文件: letta/orm/message.py L27-35
__table_args__ = (
    Index("ix_messages_agent_created_at", "agent_id", "created_at"),
    Index("ix_messages_agent_sequence", "agent_id", "sequence_id"),
    Index("ix_messages_run_sequence", "run_id", "sequence_id"),
    Index("idx_messages_step_id", "step_id"),
)
```

这些复合索引直接对应了最频繁的查询模式：按 Agent 查历史消息、按 Run 查步骤消息等。

### Block 模型

`Block`（`orm/block.py` L20）使用了乐观锁（`version` 字段，L56-58）来处理并发更新。当两个请求同时修改同一个 Block 时，SQLAlchemy 的 `StaleDataError` 会被捕获并转换为 `ConcurrentUpdateError`（`update_async` L765-766）。

## 访问控制：apply_access_predicate

所有查询都可以通过 `apply_access_predicate()`（L857-888）进行组织级别的数据隔离。它根据 `AccessType` 在查询中注入 `WHERE organization_id = ?` 或 `WHERE user_id = ?` 条件，确保租户数据严格隔离。

## 本章小结

Letta 的 ORM 层以 `SqlalchemyBase` 为基石，统一封装了分页查询、死锁重试、超时处理和访问控制。游标分页解决了大数据集的性能问题，指数退避重试保证了高并发下的可靠性，`selectin` 加载策略避免了 N+1 查询。这些看似底层的设计决策，直接决定了 Letta 在生产环境中的稳定性和可扩展性。
