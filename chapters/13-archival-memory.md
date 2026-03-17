# 第 13 章：向量检索与 Archival Memory

> Archival Memory 是 Letta 的长期记忆核心——它让 Agent 拥有"无限容量"的持久化知识存储，并通过向量检索实现语义级的信息召回。

## 13.1 两种 Passage：SourcePassage 与 ArchivalPassage

在 Letta 的 ORM 层，Passage（文本片段）被拆分为两个具体子类，它们共享同一个抽象基类 `BasePassage`。

```python
# 文件: orm/passage.py L21-46
class BasePassage(SqlalchemyBase, OrganizationMixin):
    """Base class for all passage types with common fields"""
    __abstract__ = True

    text: Mapped[str] = mapped_column(doc="Passage text content")
    embedding_config: Mapped[Optional[dict]] = mapped_column(EmbeddingConfigColumn, nullable=True)
    metadata_: Mapped[dict] = mapped_column(JSON, doc="Additional metadata")
    tags: Mapped[Optional[List[str]]] = mapped_column(JSON, nullable=True)

    if settings.database_engine is DatabaseChoice.POSTGRES:
        from pgvector.sqlalchemy import Vector
        embedding = mapped_column(Vector(MAX_EMBEDDING_DIM), nullable=True)
    else:
        embedding = Column(CommonVector, nullable=True)
```

为什么要区分两种 Passage？设计意图非常明确：

- **SourcePassage**（`orm/passage.py L48-73`）：来自外部文件/数据源的文本片段。它混入了 `FileMixin` 和 `SourceMixin`，关联到具体的文件和数据源。表名为 `source_passages`。
- **ArchivalPassage**（`orm/passage.py L76-104`）：Agent 主动写入的归档记忆。它混入了 `ArchiveMixin`，通过 `archive_id` 关联到特定的 Archive。表名为 `archival_passages`。

这种分离让系统能精确区分"用户上传的文档知识"和"Agent 自主积累的记忆"，在权限控制和数据生命周期管理上各自独立。

## 13.2 PassageManager：统一的 Passage 管理服务

`PassageManager`（`services/passage_manager.py L43`）是所有 Passage 操作的入口。它封装了创建、查询、删除等核心逻辑。

创建 Agent Passage 的流程值得关注：

```python
# 文件: services/passage_manager.py L134-195
async def create_agent_passage_async(self, pydantic_passage: PydanticPassage, actor: PydanticUser) -> PydanticPassage:
    if not pydantic_passage.archive_id:
        raise ValueError("Agent passage must have archive_id")

    # 向量维度填充——pgvector 要求所有向量维度一致
    embedding = data["embedding"]
    if embedding:
        np_embedding = np.array(embedding)
        if np_embedding.shape[0] != MAX_EMBEDDING_DIM:
            embedding = np.pad(np_embedding, (0, MAX_EMBEDDING_DIM - np_embedding.shape[0]), mode="constant").tolist()

    passage = ArchivalPassage(**common_fields, **agent_fields)
    async with db_registry.async_session() as session:
        passage = await passage.create_async(session, actor=actor)
        # 双重存储：JSON 列 + junction table
        if tags:
            await self._create_tags_for_passage(...)
        return passage.to_pydantic()
```

这里有两个关键设计决策：

1. **Embedding 维度填充**：所有向量统一填充至 `MAX_EMBEDDING_DIM`，用零填充短向量。这是为了兼容 pgvector 的固定维度要求——虽然牺牲了一点存储效率，但极大简化了查询逻辑。
2. **Tag 双重存储**（`_create_tags_for_passage`，L49-85）：Tags 同时存在 JSON 列（快速读取）和 `PassageTag` 关联表（高效查询和去重）。这是典型的读写分离优化。

## 13.3 Embedding 生成与异步缓存

Passage 的向量嵌入通过 OpenAI 兼容接口生成：

```python
# 文件: services/passage_manager.py L34-40
@async_redis_cache(key_func=lambda text, model, endpoint: f"{model}:{endpoint}:{text}")
async def get_openai_embedding_async(text: str, model: str, endpoint: str) -> list[float]:
    client = AsyncOpenAI(api_key=model_settings.openai_api_key, base_url=endpoint, max_retries=0)
    response = await client.embeddings.create(input=text, model=model)
    return response.data[0].embedding
```

`@async_redis_cache` 装饰器确保相同文本不会重复调用 Embedding API。缓存键由模型名、端点和文本内容三元组确定，这样不同模型的 Embedding 不会混淆。

## 13.4 archival_memory_search 与 archival_memory_insert

Agent 通过两个核心工具与 Archival Memory 交互，定义在 `LettaCoreToolExecutor` 的 `function_map` 中：

```python
# 文件: services/tool_executor/core_tool_executor.py L41-46
function_map = {
    "archival_memory_search": self.archival_memory_search,
    "archival_memory_insert": self.archival_memory_insert,
    # ... 其他工具
}
```

`archival_memory_insert` 将文本转化为向量并存入数据库；`archival_memory_search` 则通过向量相似度检索最相关的 Passage 片段返回给 Agent。整个流程对 Agent 完全透明——它只需调用工具函数，底层的 Embedding 计算、维度填充、数据库写入全部由 `PassageManager` 协调完成。

## 13.5 向量数据库的多后端支持

Letta 在向量存储层面支持多种后端。从 `BasePassage` 的条件分支可以看到，PostgreSQL 使用 pgvector 扩展，SQLite 使用自定义的 `CommonVector` 列类型。此外，通过 `should_use_tpuf()` 判断还支持 Turbopuffer 和 Pinecone 等外部向量数据库服务。这种设计让 Letta 既能在本地开发中使用轻量级 SQLite，也能在生产环境使用专业的向量搜索引擎。

## 本章小结

Archival Memory 系统的设计体现了几个核心理念：通过 `SourcePassage` / `ArchivalPassage` 的分离实现数据来源的精确追踪；通过 `PassageManager` 统一管理 Passage 生命周期；通过 Redis 缓存避免重复的 Embedding 计算开销；通过 Tag 双重存储在查询性能和数据一致性之间取得平衡。对于 Agent 而言，Archival Memory 就是一个"写入即可检索"的长期知识库——简单的接口背后是精心设计的存储和检索管道。
