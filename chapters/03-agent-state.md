# 第 3 章：AgentState 与 Agent 生命周期

> AgentState 完整记录了重建一个持久化 Agent 所需的全部信息。

## AgentState 核心定义

`# 文件: schemas/agent.py L67-84`

```python
class AgentState(OrmMetadataBase, validate_assignment=True):
    __id_prefix__ = PrimitiveType.AGENT.value
    id: str = Field(...)
    name: str = Field(...)
    agent_type: AgentType = Field(...)
    llm_config: LLMConfig = Field(...)
    model: Optional[str] = Field(None)
```

`agent_type` 枚举定义了不同行为模式：

`# 文件: schemas/agent.py L38-49`

```python
class AgentType(str, Enum):
    memgpt_agent = "memgpt_agent"      # 经典 MemGPT
    letta_v1_agent = "letta_v1_agent"  # 简化循环
    react_agent = "react_agent"        # 无记忆工具
    sleeptime_agent = "sleeptime_agent"# 后台记忆管理
```

### 记忆与工具

`# 文件: schemas/agent.py L110-116`

```python
memory: Memory = Field(...)
blocks: List[Block] = Field(...)
tools: List[Tool] = Field(...)
```

三个字段构成 Agent 的"能力三角"。

## BaseAgent 与 Agent

`# 文件: agent.py L79-93`

```python
class BaseAgent(ABC):
    @abstractmethod
    def step(self, input_messages: List[MessageCreate],
    ) -> LettaUsageStatistics:
        raise NotImplementedError
```

`# 文件: agent.py L96-148`

```python
class Agent(BaseAgent):
    def __init__(self, interface, agent_state: AgentState, user: User, ...):
        self.agent_state = agent_state
        self.tool_rules_solver = ToolRulesSolver(tool_rules=agent_state.tool_rules)
        self.block_manager = BlockManager()
        self.message_manager = MessageManager()
```

Agent 对象是短暂的运行时实例，AgentState 才是持久化"真身"。初始化分四阶段：加载状态、构建规则引擎、创建 Manager、恢复上下文。

## CreateAgent

`# 文件: schemas/agent.py L206-226`

```python
class CreateAgent(BaseModel):
    name: str = Field(default_factory=create_random_username)
    agent_type: AgentType = Field(default_factory=lambda: AgentType.letta_v1_agent)
    include_base_tools: bool = Field(True)
```

默认值设计体现"开箱即用"：名字自动生成，默认包含基础工具集。

## 本章小结

AgentState 封装 Agent 的身份、配置、记忆和工具。Agent 通过 `step` 最小接口保证扩展性。理解"状态 → 实例 → 状态"的循环是理解 Letta 架构的关键。
