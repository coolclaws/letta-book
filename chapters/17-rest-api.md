# 第 17 章：REST API 与 FastAPI 服务

> Letta 通过 FastAPI 构建了一套完整的 REST API 服务，将 Agent 的能力暴露给外部客户端。从应用启动到请求路由，从流式响应到错误处理，每一层都经过精心设计。

## 17.1 应用创建与生命周期

整个 FastAPI 应用的入口在 `create_application`（`server/rest_api/app.py L283`）：

```python
# 文件: server/rest_api/app.py L131-132
interface: type = StreamingServerInterface
server = SyncServer(default_interface_factory=lambda: interface())

# 文件: server/rest_api/app.py L400-409
app = FastAPI(
    title="Letta",
    summary="Create LLM agents with long-term memory and custom tools",
    version=letta_version,
    lifespan=lifespan,
    default_response_class=SafeORJSONResponse,
)
```

两个关键设计选择：

1. **SafeORJSONResponse**（L87-107）：使用 orjson 替代标准 JSON 序列化，性能提升约 10 倍。同时处理了 LLM 返回内容中可能包含的 UTF-8 代理字符问题。
2. **SyncServer 单例**：在模块级创建，所有请求共享。`lifespan` 上下文管理器（L176-280）负责初始化数据库、调度器和 Pinecone 索引等基础设施。

生命周期的启动阶段还包括 NLTK 数据预下载、事件循环看门狗启动等防御性初始化。

## 17.2 路由注册架构

所有 v1 API 路由集中注册：

```python
# 文件: server/rest_api/routers/v1/__init__.py L33-66
ROUTERS = [
    agents_router,
    tools_router,
    blocks_router,
    conversations_router,
    groups_router,
    identities_router,
    health_router,
    # ... 共 30+ 路由模块
]
```

```python
# 文件: server/rest_api/app.py L833-838
for route in v1_routes:
    app.include_router(route, prefix=API_PREFIX)
    app.include_router(route, prefix="/latest", include_in_schema=False)
```

每个路由模块都被挂载两次：一次在 `/v1` 前缀下（正式文档化的路径），一次在 `/latest` 下（非文档化，始终指向最新版本）。管理端点（users、organizations）使用独立的 `ADMIN_PREFIX`。

## 17.3 Agent 路由：CRUD 与消息处理

`agents.py`（`server/rest_api/routers/v1/agents.py`）是最核心的路由模块：

```python
# 文件: server/rest_api/routers/v1/agents.py L73
router = APIRouter(prefix="/agents", tags=["agents"])
```

路由文件中定义了 Agent 的完整 CRUD 操作和消息发送端点。请求参数通过 Pydantic 模型严格校验：

```python
# 文件: server/rest_api/routers/v1/agents.py L79-120
class GenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=1)
    system_prompt: Optional[str] = Field(None)
    override_model: Optional[str] = Field(None)
    response_schema: Optional[Dict[str, Any]] = Field(None)

    @field_validator("prompt")
    @classmethod
    def validate_prompt_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("prompt cannot be empty or whitespace-only")
        return v
```

## 17.4 QueuingInterface 与流式响应

`QueuingInterface`（`server/rest_api/interface.py L41`）是早期设计遗留的同步消息缓冲接口：

```python
# 文件: server/rest_api/interface.py L41-47
class QueuingInterface(AgentInterface):
    """Messages are queued inside an internal buffer and manually flushed"""
    def __init__(self, debug=True):
        self.buffer = queue.Queue()
        self.debug = debug
```

然而，现代的流式响应使用的是 `StreamingServerInterface`，它继承自 `AgentChunkStreamingInterface`，支持 SSE（Server-Sent Events）和 WebSocket 两种流式传输方式。`QueuingInterface` 已被标记为废弃（`# TODO strip from code / deprecate`），但仍保留用于某些同步场景。

## 17.5 中间件与安全层

应用层叠了多个中间件：

```python
# 文件: server/rest_api/app.py L786-798
app.add_middleware(LoggingMiddleware)
app.add_middleware(RequestIdMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
```

中间件的顺序很重要（ASGI 中间件栈是 LIFO）：

1. **CORSMiddleware**：最外层，处理跨域请求
2. **RequestIdMiddleware**：提取 `x-api-request-log-id` 头，设置到 Context Variable 中用于日志追踪
3. **LoggingMiddleware**：丰富日志上下文并记录异常
4. **CheckPasswordMiddleware**（可选）：安全模式下的密码验证

## 17.6 错误处理的分级策略

Letta 实现了精细的 HTTP 错误码映射（L533-593）：

```python
# 文件: server/rest_api/app.py L546-591
# 400 Bad Request
app.add_exception_handler(LettaInvalidArgumentError, _error_handler_400)
# 404 Not Found
app.add_exception_handler(NoResultFound, _error_handler_404)
# 409 Conflict
app.add_exception_handler(UniqueConstraintViolationError, _error_handler_409)
app.add_exception_handler(ConversationBusyError, _error_handler_409)
# 429 Rate Limit
app.add_exception_handler(LLMRateLimitError, llm_rate_limit_error_handler)
# 503 Service Unavailable
app.add_exception_handler(OperationalError, _error_handler_503)
```

特别值得注意的是数据库锁相关的处理：`DatabaseLockNotAvailableError` 和 `DatabaseDeadlockError` 都返回 409 并附带 `Retry-After: 1` 头（L594-610），引导客户端短暂等待后重试。LLM 相关错误则区分了超时（504）、认证失败（401）、余额不足（402）和速率限制（429），让客户端能针对性地处理。

## 17.7 可观测性集成

应用支持 OpenTelemetry 和 Datadog 两种可观测性方案：

```python
# 文件: server/rest_api/app.py L801-814
if otlp_endpoint and not settings.disable_tracing:
    setup_tracing(endpoint=otlp_endpoint, app=app, service_name=service_name)
    setup_metrics(endpoint=otlp_endpoint, app=app, service_name=service_name)
```

OpenTelemetry 提供分布式追踪和 Metrics 采集，而 Datadog 集成（L299-394）则通过 `ddtrace.patch_all()` 自动插桩 FastAPI、HTTP 和数据库操作。

## 本章小结

Letta 的 REST API 层通过 FastAPI 提供了高性能的 HTTP 服务。SafeORJSONResponse 解决了序列化性能和编码安全问题；多层中间件实现了日志追踪、认证和跨域支持；精细的错误码映射让客户端能正确处理各种异常场景。30 多个路由模块覆盖了 Agent、Memory、Tool、Identity 等所有核心资源的 CRUD 操作，构成了 Letta 对外暴露能力的完整界面。
