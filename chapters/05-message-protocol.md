# 第 5 章：Message 与对话协议

> 消息是 Agent 与世界交互的唯一通道——理解消息流转就是理解 Agent 如何思考和行动。

## Message Schema

`# 文件: schemas/message.py L242-280`

```python
class Message(BaseMessage):
    id: str = BaseMessage.generate_id_field()
    role: MessageRole = Field(...)
    content: Optional[List[LettaMessageContentUnion]] = Field(None)
    tool_calls: Optional[List[OpenAIToolCall]] = Field(None)
    tool_call_id: Optional[str] = Field(None)
    tool_returns: Optional[List[ToolReturn]] = Field(None)
```

角色在 OpenAI 标准上扩展了 `approval`（人机审批）和 `summary`（压缩摘要）。`content` 支持文本、图片等多模态内容。`tool_calls`、`tool_call_id`、`tool_returns` 三字段构成完整工具调用链。

## MessageCreate

`# 文件: schemas/message.py L136-155`

```python
class MessageCreate(MessageCreateBase):
    role: Literal[MessageRole.user, MessageRole.system,
                  MessageRole.assistant] = Field(...)
    content: Union[str, List[LettaMessageContentUnion]] = Field(...)
    otid: Optional[str] = Field(None)
```

外部只能创建 user/system/assistant 消息。`otid` 用于离线场景的消息追踪。三种创建类型的联合体：

`# 文件: schemas/message.py L207`

```python
MessageCreateUnion = Union[MessageCreate, ApprovalCreate, ToolReturnCreate]
```

## ORM 持久化

`# 文件: orm/message.py L23-89`

```python
class Message(SqlalchemyBase, OrganizationMixin, AgentMixin):
    __tablename__ = "messages"
    __table_args__ = (
        Index("ix_messages_agent_created_at", "agent_id", "created_at"),
        Index("ix_messages_agent_sequence", "agent_id", "sequence_id"),
    )
    sequence_id: Mapped[int] = mapped_column(BigInteger, unique=True)
```

多索引优化查询；`sequence_id` 单调递增保证排序精确（避免时间戳并发冲突）。`text` 和 `content` 并存实现向后兼容：

`# 文件: orm/message.py L101-106`

```python
def to_pydantic(self):
    model = self.__pydantic_model__.model_validate(self)
    if self.text and not model.content:
        model.content = [PydanticTextContent(text=self.text)]
```

## 本章小结

Letta 消息系统在 OpenAI 格式上深度扩展：新增审批和摘要角色、支持多模态、引入离线线程 ID。ORM 层通过序列号保证精确排序，消息同时是 Recall Memory 的核心数据源。
