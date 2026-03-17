# 第 15 章：工具执行与沙箱隔离

> 工具（Tool）是 Agent 与外部世界交互的桥梁。Letta 的工具执行系统不仅要保证功能正确，还要通过多层沙箱隔离确保安全——一个失控的工具不应该破坏 Agent 的状态或危及宿主系统。

## 15.1 工具执行的分层架构

Letta 的工具执行采用三层架构：`ToolExecutionManager` → `ToolExecutorFactory` → 具体 `ToolExecutor` 实现。

```python
# 文件: services/tool_executor/tool_execution_manager.py L69-93
class ToolExecutionManager:
    def __init__(self, message_manager, agent_manager, block_manager,
                 run_manager, passage_manager, actor, agent_state=None,
                 sandbox_config=None, sandbox_env_vars=None):
        self.message_manager = message_manager
        self.agent_manager = agent_manager
        # ...
```

`ToolExecutionManager` 是工具执行的入口。它持有所有必要的 Manager 依赖，并负责执行后的结果处理（截断过长的返回值、异常捕获等）。

## 15.2 ToolExecutor 基类与工厂模式

```python
# 文件: services/tool_executor/tool_executor_base.py L16-47
class ToolExecutor(ABC):
    """Abstract base class for tool executors."""
    def __init__(self, message_manager, agent_manager, block_manager,
                 run_manager, passage_manager, actor):
        # 依赖注入所有 Manager

    @abstractmethod
    async def execute(self, function_name, function_args, tool, actor,
                      agent_state=None, sandbox_config=None, sandbox_env_vars=None
    ) -> ToolExecutionResult:
        """Execute the tool and return the result."""
```

所有执行器都继承 `ToolExecutor` 抽象基类，通过工厂模式按 `ToolType` 分发：

```python
# 文件: services/tool_executor/tool_execution_manager.py L33-58
class ToolExecutorFactory:
    _executor_map: ClassVar[Dict[ToolType, Type[ToolExecutor]]] = {
        ToolType.LETTA_CORE: LettaCoreToolExecutor,
        ToolType.LETTA_MEMORY_CORE: LettaCoreToolExecutor,
        ToolType.LETTA_SLEEPTIME_CORE: LettaCoreToolExecutor,
        ToolType.LETTA_MULTI_AGENT_CORE: LettaMultiAgentToolExecutor,
        ToolType.LETTA_BUILTIN: LettaBuiltinToolExecutor,
        ToolType.LETTA_FILES_CORE: LettaFileToolExecutor,
        ToolType.EXTERNAL_MCP: ExternalMCPToolExecutor,
    }

    @classmethod
    def get_executor(cls, tool_type, ...):
        executor_class = cls._executor_map.get(tool_type, SandboxToolExecutor)
        return executor_class(...)
```

注意最后的 **fallback 逻辑**：任何不在映射表中的工具类型都会使用 `SandboxToolExecutor`。这是一个重要的安全决策——未知工具默认在沙箱中执行。

## 15.3 LettaCoreToolExecutor：核心工具的直接执行

核心工具（如 `send_message`、`archival_memory_search`）不需要沙箱隔离，因为它们是 Letta 内部实现的受信任代码：

```python
# 文件: services/tool_executor/core_tool_executor.py L26-76
class LettaCoreToolExecutor(ToolExecutor):
    async def execute(self, function_name, function_args, tool, actor, agent_state=None, ...):
        function_map = {
            "send_message": self.send_message,
            "conversation_search": self.conversation_search,
            "archival_memory_search": self.archival_memory_search,
            "archival_memory_insert": self.archival_memory_insert,
            "core_memory_append": self.core_memory_append,
            "core_memory_replace": self.core_memory_replace,
            "memory_replace": self.memory_replace,
            "memory_insert": self.memory_insert,
            "memory_apply_patch": self.memory_apply_patch,
            "memory_str_replace": self.memory_str_replace,
            "memory_str_insert": self.memory_str_insert,
            "memory_rethink": self.memory_rethink,
            "memory_finish_edits": self.memory_finish_edits,
            "memory": self.memory,
        }
        function_response = await function_map[function_name](agent_state, actor, **function_args_copy)
```

`function_map` 是一个函数名到方法的映射字典。这种设计的优点是：新增核心工具只需添加一个方法和一个映射条目。每个方法都接收 `agent_state` 和 `actor`，直接操作 Agent 的状态。

## 15.4 SandboxToolExecutor：用户自定义工具的沙箱隔离

对于用户自定义工具，安全隔离是首要考量：

```python
# 文件: services/tool_executor/sandbox_tool_executor.py L24-148
class SandboxToolExecutor(ToolExecutor):
    async def execute(self, function_name, function_args, tool, actor, agent_state=None, ...):
        # 保存原始 Memory 状态用于完整性校验
        if agent_state:
            orig_memory_str = agent_state.memory.compile(llm_config=agent_state.llm_config)

        # 创建 Agent 状态的深拷贝，移除工具引用防止嵌套执行
        agent_state_copy = self._create_agent_state_copy(agent_state)
```

沙箱执行的关键安全措施：

1. **状态深拷贝**（L167-173）：`_create_agent_state_copy` 创建 `agent_state` 的深拷贝，并清空 `tools` 和 `tool_rules`，防止沙箱中的代码触发嵌套工具调用。
2. **Memory 完整性验证**（L136-138）：执行后对比原始 Memory 字符串，确保沙箱代码没有非法修改 Agent 的记忆状态。
3. **多后端沙箱**：支持三种运行环境——Modal（云端沙箱）、E2B（远程沙箱）和 Local（本地沙箱），按优先级降级：

```python
# 文件: services/tool_executor/sandbox_tool_executor.py L77-130
# 优先尝试 Modal
if tool_requests_modal and modal_configured:
    sandbox = AsyncToolSandboxModal(...)
    tool_execution_result = await sandbox.run(agent_state=agent_state_copy)

# Fallback 到 E2B 或 LOCAL
if tool_execution_result is None:
    if tool_settings.sandbox_type == SandboxType.E2B:
        sandbox = AsyncToolSandboxE2B(...)
    else:
        sandbox = AsyncToolSandboxLocal(...)
```

4. **凭证隔离**：通过 `SandboxCredentialsService` 获取工具所需的凭证，与主系统凭证分离。

## 15.5 ToolExecutionManager 的执行流程

整体执行流程在 `execute_tool_async`（L96-161）中编排：

```python
# 文件: services/tool_executor/tool_execution_manager.py L96-130
async def execute_tool_async(self, function_name, function_args, tool, step_id=None):
    executor = ToolExecutorFactory.get_executor(tool.tool_type, ...)

    async with AsyncTimer(callback_func=_metrics_callback):
        result = await executor.execute(function_name, function_args, tool, ...)

    # 截断过长的返回值
    return_str = json.dumps(result.func_return) if isinstance(result.func_return, dict) else str(result.func_return)
    if len(return_str) > tool.return_char_limit:
        result.func_return = FUNCTION_RETURN_VALUE_TRUNCATED(return_str, len(return_str), tool.return_char_limit)
```

每次工具执行都会被 `AsyncTimer` 计时并上报 Metrics，同时通过 `MetricRegistry` 记录执行成功/失败的计数器。这些遥测数据对于生产环境的监控和调优至关重要。

## 本章小结

Letta 的工具执行系统通过工厂模式实现了类型安全的分发，通过抽象基类保证了接口统一。核心工具直接执行以保证性能，自定义工具在沙箱中隔离以保证安全。状态深拷贝、Memory 完整性校验和多后端降级是三道关键防线。这种"信任分级"的设计理念——对自己的代码信任、对用户的代码谨慎——是构建可靠 Agent 系统的重要模式。
