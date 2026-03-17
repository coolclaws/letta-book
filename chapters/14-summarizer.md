# 第 14 章：上下文压缩与 Summarizer

> 当对话历史不断增长、逼近 LLM 的上下文窗口极限时，Summarizer 就是那个负责"取舍"的守门人——它决定哪些消息该保留，哪些该被压缩为摘要。

## 14.1 为什么需要上下文压缩

LLM 的上下文窗口是有限的。一个活跃的 Agent 可能在几十轮对话后就会超出 Token 预算。Letta 的解决方案不是简单地截断历史消息，而是通过 `Summarizer` 类智能地压缩上下文——既保留关键信息，又释放 Token 空间。

## 14.2 Summarizer 类的初始化

```python
# 文件: services/summarizer/summarizer.py L36-72
class Summarizer:
    """Handles summarization or trimming of conversation messages based on
    the specified SummarizationMode."""

    def __init__(
        self,
        mode: SummarizationMode,
        summarizer_agent: Optional[Union[EphemeralSummaryAgent, "VoiceSleeptimeAgent"]] = None,
        message_buffer_limit: int = 10,
        message_buffer_min: int = 3,
        partial_evict_summarizer_percentage: float = 0.30,
        agent_manager: Optional[AgentManager] = None,
        message_manager: Optional[MessageManager] = None,
        actor: Optional[User] = None,
        agent_id: Optional[str] = None,
    ):
```

构造器接受两类参数：**策略参数**（mode、buffer 大小、淘汰比例）和**依赖注入**（Manager 实例、actor 身份）。这种设计让 Summarizer 既可以独立测试，又能在运行时灵活配置。

## 14.3 两种摘要模式

摘要模式定义在枚举类中：

```python
# 文件: services/summarizer/enums.py L4-10
class SummarizationMode(str, Enum):
    STATIC_MESSAGE_BUFFER = "static_message_buffer_mode"
    PARTIAL_EVICT_MESSAGE_BUFFER = "partial_evict_message_buffer_mode"
```

`summarize()` 方法根据模式分发：

```python
# 文件: services/summarizer/summarizer.py L75-122
async def summarize(self, in_context_messages, new_letta_messages, force=False, clear=False, ...) -> Tuple[List[Message], bool]:
    if self.mode == SummarizationMode.STATIC_MESSAGE_BUFFER:
        return self._static_buffer_summarization(in_context_messages, new_letta_messages, force=force, clear=clear)
    elif self.mode == SummarizationMode.PARTIAL_EVICT_MESSAGE_BUFFER:
        return await self._partial_evict_buffer_summarization(in_context_messages, new_letta_messages, force=force, ...)
```

### 静态缓冲模式（STATIC_MESSAGE_BUFFER）

这是较简单的策略（L244-343）：当消息总数超过 `message_buffer_limit` 时，保留最近的 `message_buffer_min` 条消息，将其余消息淘汰。

```python
# 文件: services/summarizer/summarizer.py L277-282
if len(all_in_context_messages) <= self.message_buffer_limit and not force:
    return all_in_context_messages, False

retain_count = 0 if clear else self.message_buffer_min
target_trim_index = max(1, len(all_in_context_messages) - retain_count)
```

关键细节是 **trim 边界的处理**：系统会向前搜索直到找到一个 `user` 角色的消息作为切割点（L292-293），确保不会将一轮对话的中间部分割裂。如果第一条保留消息是 `approval` 类型，还会往前回退一条保留关联的 `assistant` 消息（L297-304）。

被淘汰的消息会交给 `summarizer_agent`（如果存在的话）进行后台摘要处理：

```python
# 文件: services/summarizer/summarizer.py L338-341
self.fire_and_forget(
    self.summarizer_agent.step([MessageCreate(role=MessageRole.user, content=[TextContent(text=summary_request_text)])])
)
```

`fire_and_forget` 方法（L124-134）将摘要任务包装为异步 Task，不阻塞主对话流程。这意味着摘要是"尽力而为"的——即使失败也不影响 Agent 的正常运行。

### 部分淘汰模式（PARTIAL_EVICT_MESSAGE_BUFFER）

这是更精细的策略（L136-242），源自原始 MemGPT 的递归摘要设计。它按 `partial_evict_summarizer_percentage`（默认 30%）计算要保留的消息比例，然后调用 LLM 生成摘要文本，将摘要作为新的 `user` 消息插入到系统消息之后的位置：

```python
# 文件: services/summarizer/summarizer.py L241-242
updated_in_context_messages = all_in_context_messages[assistant_message_index:]
return [all_in_context_messages[0], summary_message_obj, *updated_in_context_messages], True
```

这种模式是**同步等待**的——它必须等待 LLM 返回摘要后才能继续，因为摘要文本需要注入到上下文窗口中。

## 14.4 EphemeralSummaryAgent 与 simple_summary

`EphemeralSummaryAgent` 是一个轻量级的临时 Agent，专门用于执行后台摘要任务。它被 `fire_and_forget` 调用，将摘要结果写入 Agent 的 Memory Block。

对于 `partial_evict` 模式，系统使用独立的 `simple_summary` 函数（L452-607）直接调用 LLM：

```python
# 文件: services/summarizer/summarizer.py L472-476
llm_client = LLMClient.create(
    provider_type=llm_config.model_endpoint_type,
    put_inner_thoughts_first=True,
    actor=actor,
)
```

该函数还实现了优雅的降级策略：如果上下文窗口溢出，先尝试截断工具返回值（Fallback A），再尝试中间截断整个 transcript（Fallback B），确保摘要过程尽可能不会失败。

## 14.5 何时触发摘要

Summarizer 本身不会主动触发——它由 Agent 的执行循环（step 方法）在每次完成一步后调用。触发条件取决于：

1. 消息缓冲区是否溢出（`len(messages) > buffer_limit`）
2. 是否被 `force=True` 强制触发
3. 上下文窗口计算器检测到 Token 超限时

这种"被动触发"的设计让 Summarizer 保持无状态，易于测试和替换。

## 本章小结

Summarizer 是 Letta 实现"无限对话"能力的关键组件。静态缓冲模式简单高效，适合大多数场景；部分淘汰模式通过递归摘要保留更多上下文信息，适合需要深度记忆的场景。两种模式都遵循相同的原则：保留系统消息不变、尊重消息边界、优雅降级。`fire_and_forget` 的异步设计则确保摘要过程不会成为对话体验的瓶颈。
