# 第 10 章：流式响应与 Streaming Interface

> 流式处理不只是"边生成边展示"，更是在碎片化的 token 流中重建结构化语义的过程。

## 流式架构概览

Letta 的流式处理分为三个层次：CLI 级别的 `StreamingCLIInterface`、OpenAI 协议的 `OpenAIStreamingInterface`、Anthropic 协议的 `AnthropicStreamingInterface`。它们各自处理不同格式的流式事件，但最终都要解决同一个核心问题：**如何从逐 token 到达的碎片中提取出内心独白和工具调用**。

## StreamingCLIInterface：终端流式输出

`StreamingCLIInterface` 定义于 `streaming_interface.py` L75，是最简单的流式实现。它维护一个 `streaming_buffer_type` 状态变量来追踪当前正在接收的数据类型：

```python
# 文件: letta/streaming_interface.py L104-159
def process_chunk(self, chunk: ChatCompletionChunkResponse, ...):
    message_delta = chunk.choices[0].delta
    if message_delta.content is not None:
        self.streaming_buffer_type = "content"
        print(message_delta.content, end="", flush=True)
    elif message_delta.tool_calls is not None:
        self.streaming_buffer_type = "tool_calls"
        function_call = message_delta.tool_calls[0].function
        if function_call and function_call.name:
            print(f"{function_call.name}(", end="", flush=True)
        if function_call and function_call.arguments:
            print(function_call.arguments, end="", flush=True)
```

设计上假设 delta 是有序到达的：一旦 `content` 停止，就不会再出现。这个假设在 `stream_end()` 中体现为自动补全括号（L168-169）。虽然简单，但对 CLI 调试场景已经足够。

## OpenAIStreamingInterface：生产级流式处理

`OpenAIStreamingInterface`（`interfaces/openai_streaming_interface.py` L75）是真正面向生产的流式接口，复杂度远超 CLI 版本。

### 初始化与状态管理

```python
# 文件: letta/interfaces/openai_streaming_interface.py L82-150
class OpenAIStreamingInterface:
    def __init__(
        self,
        use_assistant_message: bool = False,
        put_inner_thoughts_in_kwarg: bool = True,
        requires_approval_tools: list = [],
        ...
    ):
        self.optimistic_json_parser = OptimisticJSONParser()
        self.function_args_reader = JSONInnerThoughtsExtractor(
            wait_for_first_key=put_inner_thoughts_in_kwarg
        )
        self.assistant_message_json_reader = FunctionArgumentsStreamHandler(
            json_key=self.assistant_message_tool_kwarg
        )
        self._function_name_parts: list[str] = []
        self._function_args_buffer_parts: list[str] | None = None
```

它初始化了三个关键组件：`OptimisticJSONParser` 用于解析不完整的 JSON，`JSONInnerThoughtsExtractor` 用于从工具参数中分离内心独白，`FunctionArgumentsStreamHandler` 用于提取 `send_message` 的消息内容。

### 为什么用列表而非字符串拼接？

注意 `_function_name_parts` 和 `_function_args_buffer_parts` 都是 `list[str]` 类型（L111-112）。代码注释明确说明这是为了"避免 O(n^2) 的字符串增长"。在 Python 中，反复执行 `s += delta` 会每次创建新字符串并复制旧内容，时间复杂度为 O(n^2)。使用列表收集碎片，最后一次 `"".join()` 才是 O(n) 的。

### Token 计数回退

当 OpenAI API 不返回 usage 信息时（某些流式模式下），接口使用 tiktoken 的 `cl200k-base` 编码器进行本地估算（L98，L131-133）。这保证了即使在信息不完整的情况下，系统仍能追踪 token 消耗。

## AnthropicStreamingInterface：处理思维块

`AnthropicStreamingInterface`（`interfaces/anthropic_streaming_interface.py` L63）处理 Anthropic 特有的流式事件格式。Anthropic 的流式协议与 OpenAI 有本质不同：它使用 `content_block_start/delta/stop` 事件，并且有专门的 thinking 和 redacted_thinking 块。

```python
# 文件: letta/interfaces/anthropic_streaming_interface.py L56-60
class EventMode(Enum):
    TEXT = "TEXT"
    TOOL_USE = "TOOL_USE"
    THINKING = "THINKING"
    REDACTED_THINKING = "REDACTED_THINKING"
```

### 内心独白的处理差异

Anthropic 模型原生支持 thinking block，这意味着内心独白不需要像 OpenAI 那样嵌入到工具参数的 `inner_thoughts` 字段中。`AnthropicStreamingInterface` 通过 `anthropic_mode` 状态变量追踪当前是在处理文本、工具调用还是思维内容。

### 空响应检测

Anthropic 的某些模型（如 Opus 4.6）偶尔会返回空响应。接口通过 `has_content` 标志（L110）追踪是否产生了任何内容，最终在流结束时抛出 `LLMEmptyResponseError`。

```python
# 文件: letta/interfaces/anthropic_streaming_interface.py L108-110
# Track whether any content was produced (text or tool calls)
# Used to detect empty responses from models like Opus 4.6
self.has_content = False
```

## JSONInnerThoughtsExtractor：流式 JSON 分离器

`JSONInnerThoughtsExtractor`（`streaming_utils.py` L7）是流式处理中最精巧的组件。它解决的问题是：在 JSON 参数还没有完全到达时，如何实时地将 `inner_thoughts` 字段的值分离出来？

```python
# 文件: letta/streaming_utils.py L7-51
class JSONInnerThoughtsExtractor:
    def __init__(self, inner_thoughts_key=INNER_THOUGHTS_KWARG,
                 wait_for_first_key=False):
        self.state = "start"
        self.in_string = False
        self.escaped = False
        self.current_key = ""
        self.is_inner_thoughts_value = False
        self.hold_main_json = wait_for_first_key
```

它实现了一个**手写的流式 JSON 解析器**，逐字符处理输入，维护解析状态（`start` → `key` → `colon` → `value` → `comma_or_end`）。当识别到 `inner_thoughts` 键时，将后续的值路由到独立的缓冲区。

`wait_for_first_key` 参数控制是否在内心独白处理完之前阻塞主 JSON 输出。这是因为 Letta 将 `inner_thoughts` 放在参数的第一个位置，如果不等待它处理完就输出主 JSON，客户端会看到残缺的数据。

## FunctionArgumentsStreamHandler

`FunctionArgumentsStreamHandler` 的作用更专注：它只从 `send_message` 工具调用的参数中提取 `message` 字段的值，用于在流式场景下实时展示 Agent 的回复内容。

## 本章小结

Letta 的流式处理体系从简单的 CLI 打印到生产级的结构化语义提取，层层递进。核心挑战在于从碎片化的 token 流中重建结构化信息——内心独白与工具调用的分离、不完整 JSON 的乐观解析、多提供商事件格式的适配。`JSONInnerThoughtsExtractor` 的手写流式解析器和列表拼接优化，体现了在性能敏感场景下对细节的极致追求。
