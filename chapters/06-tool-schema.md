# 第 6 章：Tool 与 Schema 体系

> 工具赋予 Agent 行动能力——没有工具只能说，有了工具才能做。

## Tool 数据模型

`# 文件: schemas/tool.py L35-57`

```python
class Tool(BaseTool):
    id: str = BaseTool.generate_id_field()
    tool_type: ToolType = Field(ToolType.CUSTOM)
    name: Optional[str] = Field(None)
    source_code: Optional[str] = Field(None)
    json_schema: Optional[Dict] = Field(None)
    return_char_limit: int = Field(FUNCTION_RETURN_CHAR_LIMIT)
```

**source_code + json_schema 双轨制**：Schema 给 LLM 理解接口，源码在沙箱执行。

## ToolType 分类

`# 文件: schemas/enums.py L209-222`

```python
class ToolType(str, Enum):
    CUSTOM = "custom"
    LETTA_CORE = "letta_core"
    LETTA_MEMORY_CORE = "letta_memory_core"
    LETTA_MULTI_AGENT_CORE = "letta_multi_agent_core"
    LETTA_FILES_CORE = "letta_files_core"
    EXTERNAL_MCP = "external_mcp"
```

内置工具每次实例化动态生成 Schema（保证与代码一致），自定义工具创建时一次性生成：

`# 文件: schemas/tool.py L74-93`

```python
def refresh_source_code_and_json_schema(self):
    if self.tool_type in {ToolType.LETTA_CORE}:
        self.json_schema = get_json_schema_from_module(
            module_name=LETTA_CORE_TOOL_MODULE_NAME, function_name=self.name)
```

## 类型转换引擎

`# 文件: functions/schema_generator.py L78-194`

```python
def type_to_json_schema_type(py_type) -> dict:
    if is_optional(py_type):
        return type_to_json_schema_type(get_args(py_type)[0])
    type_map = {int: "integer", str: "string",
                bool: "boolean", float: "number"}
    return {"type": type_map[py_type]}
```

递归将 Python 类型转为 JSON Schema，支持 Optional、List、Literal、Pydantic Model。`generate_schema` 从 Google 风格 docstring 提取描述，自动过滤 `agent_state` 等保留参数。

## 内置工具集

`# 文件: functions/function_sets/base.py L71-84`

```python
def send_message(self: "Agent", message: str) -> Optional[str]:
    """Sends a message to the human user."""
    self.interface.assistant_message(message)
    return None
```

核心工具包括 `send_message`（用户通信）、`conversation_search`（Recall Memory 混合搜索）、`archival_memory_insert/search`（Archival Memory 操作）。Agent 所有输出都必须通过工具调用。

工具注册流程：用户提交 `ToolCreate` → 从源码生成 Schema → 校验 docstring → 持久化 → 关联到 Agent。

## 本章小结

Tool 体系用"源码 + Schema"双轨设计，`schema_generator.py` 通过反射完成类型转换，ToolType 提供差异化 Schema 策略。内置工具集构成 Agent 与世界交互的基础能力。
