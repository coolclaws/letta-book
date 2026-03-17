# 第 18 章：多租户与权限模型

> 在生产环境中，一个 Letta 实例往往服务多个组织和用户。多租户架构确保每个组织的数据完全隔离，actor 模型则为每个操作提供身份追踪和权限边界。

## 18.1 Organization：租户的根节点

`Organization` 是 Letta 对象树的最高层级——所有实体都属于且仅属于一个 Organization：

```python
# 文件: orm/organization.py L31-37
class Organization(SqlalchemyBase):
    """The highest level of the object tree. All Entities belong to one and only one Organization."""

    __tablename__ = "organizations"
    __pydantic_model__ = PydanticOrganization

    name: Mapped[str] = mapped_column(doc="The display name of the organization.")
    privileged_tools: Mapped[bool] = mapped_column(doc="Whether the organization has access to privileged tools.")
```

`privileged_tools` 字段控制组织级别的工具权限。Organization 通过级联关系管理其下属的所有资源：

```python
# 文件: orm/organization.py L41-81
users: Mapped[List["User"]] = relationship("User", back_populates="organization", cascade="all, delete-orphan")
agents: Mapped[List["Agent"]] = relationship("Agent", back_populates="organization", cascade="all, delete-orphan")
tools: Mapped[List["Tool"]] = relationship("Tool", back_populates="organization", cascade="all, delete-orphan")
blocks: Mapped[List["Block"]] = relationship("Block", back_populates="organization", cascade="all, delete-orphan")
source_passages: Mapped[List["SourcePassage"]] = relationship(...)
archival_passages: Mapped[List["ArchivalPassage"]] = relationship(...)
```

`cascade="all, delete-orphan"` 确保删除 Organization 时，其下属的所有 User、Agent、Tool 等实体都会被级联删除。这是数据隔离的最后一道防线——不会有"孤儿"数据残留。

## 18.2 User：操作的身份凭证

```python
# 文件: orm/user.py L13-29
class User(SqlalchemyBase, OrganizationMixin):
    """User ORM class"""

    __tablename__ = "users"
    __pydantic_model__ = PydanticUser

    name: Mapped[str] = mapped_column(nullable=False, doc="The display name of the user.")

    # relationships
    organization: Mapped["Organization"] = relationship("Organization", back_populates="users")
    jobs: Mapped[List["Job"]] = relationship("Job", back_populates="user", cascade="all, delete-orphan")
```

`User` 通过 `OrganizationMixin` 混入了 `organization_id` 外键。每个 User 严格归属一个 Organization。User 模型本身很精简——它的核心角色不是权限管理，而是作为 `actor`（操作者身份）贯穿整个系统。

## 18.3 Actor 模式：贯穿全栈的身份追踪

在 Letta 的 Service 层中，几乎每个方法都接受一个 `actor: PydanticUser` 参数。以 `OrganizationManager` 为例：

```python
# 文件: services/organization_manager.py L23-27
async def get_organization_by_id_async(self, org_id: str) -> PydanticOrganization:
    async with db_registry.async_session() as session:
        organization = await OrganizationModel.read_async(db_session=session, identifier=org_id)
        return organization.to_pydantic()
```

而在 `IdentityManager` 中，actor 的 `organization_id` 直接用于数据过滤：

```python
# 文件: services/identity_manager.py L51-52
async with db_registry.async_session() as session:
    filters = {"organization_id": actor.organization_id}
```

这就是 `org_id` 在整个系统中的流动方式：

1. **API 层**：从请求头或认证 Token 中提取 User 身份
2. **Service 层**：将 User 作为 `actor` 参数传递给 Manager 方法
3. **Manager 层**：用 `actor.organization_id` 过滤查询，确保数据隔离
4. **ORM 层**：`OrganizationMixin` 自动添加 `organization_id` 外键

这种"显式传递 actor"的模式比"全局 Context"更安全——每个函数调用都有明确的身份来源，不存在上下文丢失或污染的风险。

## 18.4 Identity：用户端的身份映射

```python
# 文件: orm/identity.py L18-50
class Identity(SqlalchemyBase, OrganizationMixin, ProjectMixin):
    __tablename__ = "identities"

    identifier_key: Mapped[str] = mapped_column(nullable=False, doc="External, user-generated identifier key.")
    name: Mapped[str] = mapped_column(nullable=False)
    identity_type: Mapped[str] = mapped_column(nullable=False)
    properties: Mapped[List["IdentityProperty"]] = mapped_column(JSON, nullable=False, default=list)

    # relationships
    agents: Mapped[List["Agent"]] = relationship("Agent", secondary="identities_agents", ...)
    blocks: Mapped[List["Block"]] = relationship("Block", secondary="identities_blocks", ...)
```

`Identity` 代表的不是 Letta 系统内部的用户，而是与 Agent 对话的**终端用户**。通过唯一约束 `(identifier_key, project_id, organization_id)`，同一个外部用户在同一个项目中只有一个 Identity 记录。

Identity 可以关联到多个 Agent 和 Block（通过多对多关联表），这样系统就能追踪"哪个终端用户与哪些 Agent 交互过"，并为不同用户维护独立的 Memory Block。

## 18.5 Conversation：对话级的数据分组

```python
# 文件: orm/conversation.py L21-55
class Conversation(SqlalchemyBase, OrganizationMixin):
    __tablename__ = "conversations"

    agent_id: Mapped[str] = mapped_column(String, ForeignKey("agents.id", ondelete="CASCADE"))
    summary: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    isolated_blocks: Mapped[List["Block"]] = relationship(
        "Block", secondary="blocks_conversations", lazy="selectin",
        doc="Conversation-specific blocks that override agent defaults for isolated memory.",
    )
```

`Conversation` 支持同一个 Agent 同时进行多个独立对话。`isolated_blocks` 允许每个对话拥有自己的 Memory Block 副本，实现对话级的记忆隔离。这对于一个 Agent 同时服务多个终端用户的场景至关重要。

## 18.6 OrganizationManager：租户管理的业务逻辑

```python
# 文件: services/organization_manager.py L12-95
class OrganizationManager:
    async def create_organization_async(self, pydantic_org: PydanticOrganization):
        try:
            org = await self.get_organization_by_id_async(pydantic_org.id)
            return org  # 幂等：如果已存在则直接返回
        except NoResultFound:
            return await self._create_organization_async(pydantic_org=pydantic_org)

    async def delete_organization_by_id_async(self, org_id: str):
        async with db_registry.async_session() as session:
            organization = await OrganizationModel.read_async(db_session=session, identifier=org_id)
            await organization.hard_delete_async(session)  # 硬删除，级联清除所有数据
```

`create_organization_async` 是幂等的——重复创建相同 ID 的组织不会报错。而 `delete_organization_by_id_async` 使用**硬删除**（`hard_delete_async`），配合 ORM 层的 `cascade="all, delete-orphan"`，确保组织删除后不残留任何数据。

## 本章小结

Letta 的多租户架构以 Organization 为隔离边界，通过 actor 模式将身份信息贯穿全栈。`OrganizationMixin` 自动为所有实体添加 `organization_id` 外键，Service 层的 `actor` 参数确保每次查询都带有组织级过滤。Identity 和 Conversation 则在更细的粒度上实现了终端用户追踪和对话级记忆隔离。这种"从上到下层层隔离"的设计，让 Letta 能安全地在单一实例上服务多个独立的组织和用户群体。
