# 第 4 章：Memory 模型与 Block 体系

> Letta 的记忆系统是 MemGPT 论文的工程实现——将 OS 内存层级映射为 Agent 可自主管理的三层记忆。

## 三层记忆

Core Memory（Block，始终在上下文中）、Recall Memory（历史消息检索）、Archival Memory（向量搜索长期知识）。LLM 上下文窗口有限，Agent 需在三层间智能搬运信息。

## Memory 类

`# 文件: schemas/memory.py L67-79`

```python
class Memory(BaseModel, validate_assignment=True):
    blocks: List[Block] = Field(...)
    file_blocks: List[FileBlock] = Field(default_factory=list)
    git_enabled: bool = Field(False)
```

## Block：记忆原子

`# 文件: schemas/block.py L15-46`

```python
class BaseBlock(LettaBase, validate_assignment=True):
    value: str = Field(...)
    limit: int = Field(CORE_MEMORY_BLOCK_CHAR_LIMIT)
    label: Optional[str] = Field(None)
    read_only: bool = Field(False)
```

`limit` 防止撑爆上下文，`read_only` 保护关键信息。校验在赋值时自动触发：

`# 文件: schemas/block.py L69-90`

```python
@model_validator(mode="before")
def verify_char_limit(cls, data):
    if len(value) > limit:
        raise ValueError(f"Exceeds {limit} character limit")
```

预定义类型：`Human`（label="human"）、`Persona`（label="persona"）、`FileBlock`（文件映射）。

## XML 渲染

`# 文件: schemas/memory.py L142-172`

```python
def _render_memory_blocks_standard(self, s: StringIO):
    s.write("<memory_blocks>\n...")
    for block in renderable:
        s.write(f"<{label}>\n")
        s.write(f"<metadata>\n- chars_current={chars_current}\n- chars_limit={limit}\n</metadata>\n")
        s.write(f"<value>\n{value}\n</value>\n</{label}>\n")
```

用 XML 而非 JSON，因其更适合嵌入提示词。`metadata` 暴露字符用量让 Agent 感知记忆余量。

## 记忆操作

`# 文件: schemas/memory.py L584-617`

```python
def core_memory_append(agent_state, label, content):
    new_value = agent_state.memory.get_block(label).value + "\n" + content
    agent_state.memory.update_block_value(label=label, value=new_value)

def core_memory_replace(agent_state, label, old_content, new_content):
    current = agent_state.memory.get_block(label).value
    agent_state.memory.update_block_value(label=label, value=current.replace(old_content, new_content))
```

暴露给 LLM 作为工具，Agent 自主管理核心记忆。

## 本章小结

Block 通过字符限制和只读保护确保记忆可控，Memory 将 Block 渲染为上下文中的 XML 结构，三层架构让 Agent 在有限上下文中拥有无限记忆能力。
