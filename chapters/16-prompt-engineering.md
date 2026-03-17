# 第 16 章：Prompt 工程与系统提示生成

> 系统提示（System Prompt）是 Agent 的"灵魂"——它决定了 Agent 如何思考、如何使用工具、如何管理记忆。PromptGenerator 负责将分散在各处的信息碎片组装成一个完整的系统提示。

## 16.1 PromptGenerator 的核心职责

```python
# 文件: prompts/prompt_generator.py L22-23
class PromptGenerator:
    # TODO: This code is kind of wonky and deserves a rewrite
```

尽管开发者自己留下了重构的 TODO 注释，`PromptGenerator` 的设计思路是清晰的：它是一个纯静态的工具类，不持有任何状态，所有方法都是 `@staticmethod`。这种无状态设计意味着 Prompt 生成过程是完全确定性的——给定相同的输入，永远产生相同的输出。

## 16.2 Memory 元数据块的编译

`compile_memory_metadata_block` 方法（L26-83）生成一个 XML 风格的元数据块，告知 Agent 当前的记忆状态：

```python
# 文件: prompts/prompt_generator.py L26-83
@staticmethod
def compile_memory_metadata_block(
    memory_edit_timestamp: datetime,
    timezone: str,
    previous_message_count: int = 0,
    archival_memory_size: Optional[int] = 0,
    archive_tags: Optional[List[str]] = None,
) -> str:
    metadata_lines = [
        "<memory_metadata>",
        f"- The current system date is: {get_local_time_fast(timezone)}",
        f"- System prompt last recompiled: {timestamp_str}",
        f"- {previous_message_count} previous messages between you and the user are stored in recall memory",
    ]
    if archival_memory_size is not None and archival_memory_size > 0:
        metadata_lines.append(f"- {archival_memory_size} total memories you created are stored in archival memory")
    if archive_tags:
        metadata_lines.append(f"- Available archival memory tags: {', '.join(archive_tags)}")
    metadata_lines.append("</memory_metadata>")
```

为什么要将这些元数据显式地告诉 Agent？因为 LLM 本身没有"观察"外部状态的能力。通过在系统提示中嵌入当前时间、消息数量和 Archival Memory 大小等信息，Agent 才能做出合理的决策——比如知道自己有 156 条归档记忆时，会主动使用 `archival_memory_search` 去检索。

## 16.3 safe_format：安全的模板渲染

```python
# 文件: prompts/prompt_generator.py L15-19
class PreserveMapping(dict):
    """Used to preserve (do not modify) undefined variables in the system prompt"""
    def __missing__(self, key):
        return "{" + key + "}"
```

```python
# 文件: prompts/prompt_generator.py L85-97
@staticmethod
def safe_format(template: str, variables: dict) -> str:
    # First escape any empty {} by doubling them
    escaped = template.replace("{}", "{{}}")
    # Now use format_map with our custom mapping
    return escaped.format_map(PreserveMapping(variables))
```

这段代码解决了一个微妙但重要的问题：用户自定义的系统提示中可能包含 `{}` 语法（比如 JSON 示例或代码片段），标准 Python 的 `str.format()` 会将它们误解为格式化占位符并抛出异常。

`PreserveMapping` 通过覆写 `__missing__` 方法，让未知的变量名原样保留。`safe_format` 先将空花括号 `{}` 转义为 `{{}}`，再用 `format_map` 渲染。这样既完成了变量替换，又不破坏原始模板中的非变量花括号。

## 16.4 系统消息的完整组装流程

`get_system_message_from_compiled_memory`（L100-167）是最终的组装方法：

```python
# 文件: prompts/prompt_generator.py L101-167
@staticmethod
def get_system_message_from_compiled_memory(
    system_prompt: str,
    memory_with_sources: str,
    in_context_memory_last_edit: datetime,
    timezone: str,
    ...
) -> str:
    # 1. 编译 Memory 元数据块
    memory_metadata_string = PromptGenerator.compile_memory_metadata_block(
        memory_edit_timestamp=in_context_memory_last_edit,
        previous_message_count=previous_message_count,
        archival_memory_size=archival_memory_size,
        timezone=timezone,
        archive_tags=archive_tags,
    )

    # 2. 拼接 Memory 内容 + 元数据
    full_memory_string = memory_with_sources + "\n\n" + memory_metadata_string

    # 3. 注入到系统提示模板中
    variables[IN_CONTEXT_MEMORY_KEYWORD] = full_memory_string

    # 4. 如果模板中没有 {CORE_MEMORY} 占位符，追加到末尾
    if memory_variable_string not in system_prompt:
        system_prompt += "\n\n" + memory_variable_string
```

第 4 步的"追加"逻辑是一个防御性设计：即使用户提供的系统提示模板忘记包含 Memory 变量，系统也会自动将 Memory 信息附加到末尾，确保 Agent 始终能"看到"自己的记忆内容。

## 16.5 异步编译：compile_system_message_async

更高层的 `compile_system_message_async`（L170-210）负责协调整个编译过程：

```python
# 文件: prompts/prompt_generator.py L170-210
@staticmethod
async def compile_system_message_async(
    system_prompt, in_context_memory, in_context_memory_last_edit,
    timezone, tool_rules_solver=None, sources=None, ...
) -> str:
    # 编译工具规则提示
    tool_constraint_block = None
    if tool_rules_solver is not None:
        tool_constraint_block = tool_rules_solver.compile_tool_rule_prompts()

    # 编译 Memory（包含 sources 和工具规则）
    memory_with_sources = in_context_memory.compile(
        tool_usage_rules=tool_constraint_block, sources=sources, ...
    )

    return PromptGenerator.get_system_message_from_compiled_memory(...)
```

这里的调用链展示了系统提示的三个组成部分如何汇聚：

1. **基础系统提示**：定义 Agent 的角色和行为准则
2. **In-Context Memory**：当前的核心记忆内容（编译后包含工具规则和数据源信息）
3. **Memory 元数据**：告知 Agent 其记忆系统的当前状态

`ToolRulesSolver` 的规则也被编织进 Memory 编译结果中，这样 Agent 在阅读记忆时就能同时看到工具使用约束。

## 本章小结

Prompt 工程在 Letta 中不是一次性的文本编写，而是一个动态的编译过程。`PromptGenerator` 通过 `compile_memory_metadata_block` 注入运行时状态，通过 `safe_format` 安全地渲染模板变量，通过 `compile_system_message_async` 将 Memory、工具规则和基础提示融合为一个完整的系统消息。这种"编译式"的 Prompt 生成方式，让 Agent 的每一次对话都能基于最新的上下文信息做出响应。
