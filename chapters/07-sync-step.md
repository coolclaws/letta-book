# 第 7 章：Agent.step() 同步执行循环

> 理解 Agent 的心跳，就是理解 Letta 如何将一次用户消息转变为多轮自主推理。

## step() 方法：循环的起点

`Agent.step()` 是同步 Agent 的核心入口，定义于 `agent.py` L753。它接收一组输入消息，在一个 `while True` 循环中反复调用 `inner_step()`，直到满足停止条件。

```python
# 文件: letta/agent.py L753-761
def step(
    self,
    input_messages: List[MessageCreate],
    chaining: bool = True,
    max_chaining_steps: Optional[int] = None,
    put_inner_thoughts_first: bool = True,
    **kwargs,
) -> LettaUsageStatistics:
```

为什么要设计成循环而非单次调用？因为 Letta Agent 的核心理念是**自主多步推理**：Agent 可能需要先搜索记忆，再更新核心记忆，最后才回复用户。每一步都是一次 LLM 调用，而 `step()` 负责将它们串联起来。

### 链式执行与停止条件

循环的控制逻辑位于 L800-849。每次 `inner_step()` 返回后，系统检查三个信号：

```python
# 文件: letta/agent.py L800-849
if not chaining:
    break
elif max_chaining_steps is not None and counter > max_chaining_steps:
    break
elif token_warning:
    next_input_messages = [...]  # 内存压力警告
    continue
elif function_failed:
    next_input_messages = [...]  # 函数失败心跳
    continue
elif heartbeat_request:
    next_input_messages = [...]  # 正常心跳继续
    continue
else:
    break
```

这里体现了一个精妙的设计：当函数调用失败或 Agent 主动请求心跳时，系统不会中断，而是注入一条"心跳消息"，让 Agent 有机会自我修正或继续推理。

## inner_step()：单步执行的六个阶段

`inner_step()` 定义于 L857，执行一次完整的 LLM 交互，分为六个阶段：

1. **更新核心记忆**（L879-885）：从数据库读取最新的 Block 数据，确保共享记忆的一致性
2. **组装消息序列**（L891-892）：获取上下文内消息，拼接新输入
3. **调用 LLM**（L902-910）：通过 `_get_ai_reply()` 发送请求
4. **处理响应**（L927-933）：通过 `_handle_ai_response()` 解析函数调用
5. **检查内存压力**（L945-977）：计算 token 占用，必要时触发摘要
6. **持久化消息**（L1002-1004）：将所有新消息写入数据库

### 上下文溢出与自动摘要

当 token 用量超过上下文窗口的警告阈值时，系统会自动触发 `summarize_messages_inplace()`（L1042）。如果摘要后仍然溢出，会重试最多 `max_summarizer_retries` 次，最终抛出 `ContextWindowExceededError`。

```python
# 文件: letta/agent.py L1037-1053
if summarize_attempt_count <= summarizer_settings.max_summarizer_retries:
    self.summarize_messages_inplace()
    return self.inner_step(
        messages=messages,
        summarize_attempt_count=summarize_attempt_count + 1,
    )
```

这种递归重试设计保证了即使在极端情况下，Agent 也能优雅地处理上下文膨胀问题。

## step_user_message()：用户消息的便捷入口

`step_user_message()` 定义于 L1074，是一个面向用户的简化接口。它将原始字符串包装为带有时间戳和元数据的 JSON 格式，然后传递给 `inner_step()`。

```python
# 文件: letta/agent.py L1074-1105
def step_user_message(self, user_message_str: str, **kwargs):
    user_message_json_str = package_user_message(
        user_message_str, self.agent_state.timezone
    )
    user_message = validate_json(user_message_json_str)
    cleaned_user_message_text, name = strip_name_field_from_user_message(user_message)
```

## 函数调用与错误处理

`_handle_ai_response()` 负责解析 LLM 返回的 tool_call，执行对应函数，并将结果包装为消息。当函数执行出错时，`_handle_function_error_response()` 会构造一条包含错误信息的 tool 角色消息，并将 `function_failed` 标记为 `True`。

```python
# 文件: letta/agent.py L619-629
tool_execution_result = self.execute_tool_and_persist_state(
    function_name, function_args, target_letta_tool
)
if tool_execution_result and tool_execution_result.status == "error":
    messages = self._handle_function_error_response(...)
    return messages, False, True  # 强制心跳让 Agent 处理错误
```

这个 `return messages, False, True` 返回的三元组中，最后一个 `True` 表示函数失败，会在外层 `step()` 循环中触发心跳续链，给 Agent 一次自我修正的机会。

### Heartbeat 与 ToolRulesSolver

心跳机制不仅由函数失败触发，还受 `ToolRulesSolver` 控制（L737-747）。如果当前调用的工具有子工具（`has_children_tools`），系统强制续链；如果是终端工具（`is_terminal_tool`），则强制停止。这使得工具调用的编排可以通过声明式规则灵活定制。

## 本章小结

`Agent.step()` 是 Letta 同步执行引擎的核心，通过 `while True` 循环和心跳机制实现多步自主推理。`inner_step()` 封装了从记忆更新到 LLM 调用再到消息持久化的完整流程，而上下文溢出保护和 ToolRulesSolver 则确保了执行的健壮性和可编排性。理解这个循环，是深入 Letta Agent 架构的关键一步。
