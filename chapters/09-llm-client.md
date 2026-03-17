# 第 9 章：LLM Client 工厂与多模型适配

> 一个工厂方法，十几个提供商，统一的接口——这就是 Letta 多模型适配的核心思路。

## LLMClient 工厂模式

`LLMClient` 定义于 `llm_api/llm_client.py` L10，是一个纯粹的**静态工厂类**。它只有一个方法 `create()`，根据 `ProviderType` 枚举值返回对应的客户端实例：

```python
# 文件: letta/llm_api/llm_client.py L10-18
class LLMClient:
    """Factory class for creating LLM clients based on the model endpoint type."""

    @staticmethod
    def create(
        provider_type: ProviderType,
        put_inner_thoughts_first: bool = True,
        actor: Optional["User"] = None,
    ) -> Optional[LLMClientBase]:
```

为什么不用注册表或配置文件？因为 Letta 使用了 Python 3.10 的 `match/case` 语法（L32-131），将提供商映射硬编码在代码中。每个 `case` 分支采用**延迟导入**（在分支内部 `from ... import`），避免在启动时加载所有提供商的 SDK。

### 支持的提供商一览

当前工厂支持 14 种提供商类型：

| 提供商 | 客户端类 | 特殊说明 |
|--------|---------|---------|
| OpenAI | `OpenAIClient` | 也作为 OpenRouter 和默认兜底 |
| Anthropic | `AnthropicClient` | 支持 extended thinking |
| Google AI | `GoogleAIClient` | Gemini 系列 |
| Google Vertex | `GoogleVertexClient` | 企业级部署 |
| Azure | `AzureClient` | Azure OpenAI Service |
| Bedrock | `BedrockClient` | AWS 托管模型 |
| Together | `TogetherClient` | 开源模型聚合 |
| Groq | `GroqClient` | 高速推理 |
| xAI | `XAIClient` | Grok 系列 |
| DeepSeek | `DeepseekClient` | DeepSeek 系列 |

默认分支（`case _`）回退到 `OpenAIClient`，因为许多第三方提供商（如 vLLM、Ollama）都兼容 OpenAI API 格式。

## LLMClientBase 抽象基类

所有客户端都继承自 `LLMClientBase`（`llm_api/llm_client_base.py` L26）。这个抽象基类定义了统一的接口契约：

```python
# 文件: letta/llm_api/llm_client_base.py L26-40
class LLMClientBase:
    """Abstract base class for LLM clients, formatting the request objects,
    handling the downstream request and parsing into chat completions response format"""

    def __init__(
        self,
        put_inner_thoughts_first: Optional[bool] = True,
        use_tool_naming: bool = True,
        actor: Optional["User"] = None,
    ):
        self.actor = actor
        self.put_inner_thoughts_first = put_inner_thoughts_first
```

`put_inner_thoughts_first` 参数控制内心独白在工具调用参数中的位置。Letta 的实验表明，将 `inner_thoughts` 放在 JSON 参数的第一个键时，模型的推理质量更高——因为模型在生成后续键值之前，已经"想清楚了"。

基类还内置了遥测上下文（`set_telemetry_context()`，L53-80），用于记录每次 LLM 调用的 Agent ID、Run ID、计费信息等元数据。

## OpenAIClient：最复杂的实现

`OpenAIClient`（`llm_api/openai_client.py` L171）是代码量最大的客户端实现，因为它需要处理 OpenAI 生态系统的各种边界情况。

### 推理模型的特殊处理

OpenAI 的 o1/o3/o4/gpt-5 系列是"推理模型"，有独特的 API 约束：

```python
# 文件: letta/llm_api/openai_client.py L70-75
def is_openai_reasoning_model(model: str) -> bool:
    is_reasoning = (model.startswith("o1") or model.startswith("o3")
                    or model.startswith("o4") or model.startswith("gpt-5"))
    return is_reasoning
```

推理模型不支持 `temperature` 参数、不支持并行工具调用，并且使用 `developer` 角色替代 `system`。`OpenAIClient` 通过一系列辅助函数（`supports_temperature_param()`、`supports_parallel_tool_calling()`、`accepts_developer_role()` 等）来检测并适配这些差异。

### Prompt Cache 优化

对于支持扩展缓存的模型（gpt-4.1 和 gpt-5 系列），`OpenAIClient` 会设置 `prompt_cache_retention` 为 24 小时（L282-299）。由于 Letta Agent 的系统提示是独特的，OpenAI 默认的哈希路由已经能提供良好的缓存亲和性，因此代码有意**不设置** `prompt_cache_key`。

## AnthropicClient：Extended Thinking

`AnthropicClient`（`llm_api/anthropic_client.py` L63）展示了另一种适配策略。Anthropic 的 API 通过 Beta Header 来启用实验性功能：

```python
# 文件: letta/llm_api/anthropic_client.py L70-111
betas: list[str] = []
if llm_config.enable_reasoner:
    if llm_config.model.startswith("claude-opus-4-6") or \
       llm_config.model.startswith("claude-sonnet-4-6"):
        betas.append("adaptive-thinking-2026-01-28")
    else:
        betas.append("interleaved-thinking-2025-05-14")

if llm_config.strict and _supports_structured_outputs(llm_config.model):
    betas.append("structured-outputs-2025-11-13")
```

这些 Beta 功能包括：自适应思维（adaptive thinking）、交错思维（interleaved thinking）、1M 上下文窗口、Effort 参数控制等。代码通过模型名称前缀判断来精确匹配可用功能，体现了对 Anthropic API 演进的紧密跟踪。

## 统一响应格式

无论底层调用的是哪个提供商，所有客户端最终都返回 Letta 自定义的 `ChatCompletionResponse` 对象。这个统一的响应格式定义了标准的 `choices`、`usage` 等字段，使得上层的 Agent 循环无需关心具体的提供商差异。

## 本章小结

Letta 的 LLM Client 层通过工厂模式和抽象基类实现了对 14+ 提供商的统一适配。`LLMClient.create()` 负责路由，`LLMClientBase` 定义契约，各具体客户端处理提供商特有的 API 差异（推理模型约束、Beta 功能、缓存策略等）。延迟导入策略避免了启动时的依赖开销，而统一的响应格式则屏蔽了上层对提供商差异的感知。
