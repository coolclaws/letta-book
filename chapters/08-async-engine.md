# 第 8 章：LettaAgent 异步执行引擎

> 从同步到异步，不仅是 API 的变化，更是架构理念从"单次请求"到"流式服务"的跃迁。

## LettaAgent 的定位

`LettaAgent` 定义于 `agents/letta_agent.py` L82，是 Letta 新一代异步执行引擎。相比上一章介绍的同步 `Agent`，它完全基于 `async/await` 构建，原生支持流式响应、审批请求和取消机制。

```python
# 文件: letta/agents/letta_agent.py L82-106
class LettaAgent(BaseAgent):
    def __init__(
        self,
        agent_id: str,
        message_manager: MessageManager,
        agent_manager: AgentManager,
        block_manager: BlockManager,
        job_manager: JobManager,
        passage_manager: PassageManager,
        actor: User,
        step_manager: StepManager = NoopStepManager(),
        telemetry_manager: TelemetryManager = NoopTelemetryManager(),
        ...
    ):
```

### 依赖注入式初始化

与同步 `Agent` 在构造器中自行创建依赖不同，`LettaAgent` 采用**依赖注入**模式：所有 Manager（`MessageManager`、`BlockManager`、`PassageManager` 等）都通过构造参数传入。这样做有两个好处：一是便于测试时替换为 Mock 对象；二是在服务端可以复用 Manager 实例，减少数据库连接开销。

注意 `StepManager` 和 `TelemetryManager` 都提供了 Noop 默认实现（L92-93），这是**空对象模式**的典型应用——当不需要某个功能时，无需特殊判断，调用 Noop 实现即可。

## 异步 step() 方法

`LettaAgent.step()` 定义于 L174，是非流式异步执行的入口：

```python
# 文件: letta/agents/letta_agent.py L174-211
async def step(
    self,
    input_messages: list[MessageCreateBase],
    max_steps: int = DEFAULT_MAX_STEPS,
    run_id: str | None = None,
    use_assistant_message: bool = True,
    ...
) -> Union[LettaResponse, dict]:
    agent_state = await self.agent_manager.get_agent_by_id_async(
        agent_id=self.agent_id,
        include_relationships=["tools", "memory", ...],
        actor=self.actor,
    )
    result = await self._step(agent_state=agent_state, ...)
```

它首先异步加载 Agent 状态（包括工具、记忆等关联数据），然后委托给内部 `_step()` 方法。`_step()` 的结构与同步版本类似，但有几个关键区别。

### 与同步 Agent 的核心差异

**第一，LLM Client 延迟创建。** 在 `_step()` 内部（L577），每次执行都通过工厂方法创建新的 `LLMClient`，而非在构造器中持有：

```python
# 文件: letta/agents/letta_agent.py L577-581
llm_client = LLMClient.create(
    provider_type=agent_state.llm_config.model_endpoint_type,
    put_inner_thoughts_first=True,
    actor=self.actor,
)
```

**第二，显式的 StepProgression 状态机。** 异步引擎使用 `StepProgression` 枚举（START → RESPONSE_RECEIVED → STEP_LOGGED → FINISHED）来追踪每一步的执行进度。这对错误恢复至关重要——当某一步在中途失败时，`finally` 块可以根据进度状态决定如何清理。

**第三，运行取消支持。** 每一步开始前，系统会检查当前 Run 是否被取消（L285-289）：

```python
# 文件: letta/agents/letta_agent.py L285-289
if await self._check_run_cancellation():
    stop_reason = LettaStopReason(
        stop_reason=StopReasonType.cancelled.value
    )
    break
```

这在同步 `Agent` 中完全不存在，因为同步调用无法被外部中断。

## 流式执行：step_stream_no_tokens()

`step_stream_no_tokens()` 定义于 L214，是 Letta 异步引擎最核心的方法。它使用 `async generator` 逐步向客户端推送消息：

```python
# 文件: letta/agents/letta_agent.py L214-247
async def step_stream_no_tokens(
    self,
    input_messages: list[MessageCreateBase],
    max_steps: int = DEFAULT_MAX_STEPS,
    ...
):
    for i in range(max_steps):
        # ... 构建请求、调用 LLM、处理响应
        for message in letta_messages:
            yield f"data: {message.model_dump_json()}\n\n"
```

"no_tokens" 的含义是不逐 token 推送，而是在每一步完成后推送完整的 Letta 消息。这是一种折中设计：比非流式快（不用等所有步骤完成），比全 token 流简单（不用处理碎片化的 delta）。

### 审批请求机制

当工具被标记为需要审批时，`_handle_ai_response()` 会创建一个 `approval` 角色的消息，而非直接执行工具。客户端收到审批请求后，可以通过 `input_messages[0].approve` 字段返回决定（L263-266）。

```python
# 文件: letta/agents/letta_agent.py L248-266
if in_context_messages[-1].role == "approval":
    approval_request_message = in_context_messages[-1]
    persisted_messages, should_continue, stop_reason = await self._handle_ai_response(
        ...
        is_approval=input_messages[0].approve,
        is_denial=input_messages[0].approve == False,
        denial_reason=input_messages[0].reason,
    )
```

这个"人在回路"设计让 Agent 在执行敏感操作前必须获得人类确认，是 AI 安全性的重要保障。

## Summarizer 集成

`LettaAgent` 的构造器中初始化了一个 `Summarizer` 对象（L141-153），支持多种摘要模式：`static_buffer` 和 `partial_evict`。当启用摘要功能且配置了 OpenAI API Key 时，还会创建一个 `EphemeralSummaryAgent`——一个专门用于生成对话摘要的轻量级 Agent。

```python
# 文件: letta/agents/letta_agent.py L131-153
if enable_summarization and model_settings.openai_api_key:
    self.summarization_agent = EphemeralSummaryAgent(...)
self.summarizer = Summarizer(
    mode=summarizer_mode,
    summarizer_agent=self.summarization_agent,
    message_buffer_limit=message_buffer_limit,
    ...
)
```

## 本章小结

`LettaAgent` 是 Letta 面向生产环境的异步执行引擎。它通过依赖注入实现松耦合，通过 `StepProgression` 状态机保证错误恢复的可靠性，通过审批机制引入人类监督，通过流式生成器实现渐进式响应。与同步 `Agent` 相比，`LettaAgent` 不只是 `async` 化，更是在架构上为可观测性、可取消性和安全性做了全面升级。
