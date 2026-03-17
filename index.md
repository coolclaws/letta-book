---
layout: home

hero:
  name: Letta 源码解析
  text: 有状态 LLM Agent 框架
  tagline: 持久记忆与 MemGPT 架构演进
  image:
    src: /logo.png
    alt: Letta
  actions:
    - theme: brand
      text: 开始阅读
      link: /chapters/01-overview
    - theme: alt
      text: 查看目录
      link: /contents

features:
  - icon:
      src: /icons/architecture.svg
    title: 架构解析
    details: 从 MemGPT 论文到 Letta 框架，深入剖析有状态 Agent 的设计哲学与核心抽象
  - icon:
      src: /icons/memory.svg
    title: 三层记忆
    details: Core Memory、Recall Memory、Archival Memory 三级存储体系，实现 LLM 的持久化记忆
  - icon:
      src: /icons/engine.svg
    title: 执行引擎
    details: 同步/异步双执行模式，支持工具调用链、上下文压缩与流式输出
  - icon:
      src: /icons/api.svg
    title: 服务化部署
    details: FastAPI REST 服务、多租户隔离、沙箱工具执行与多 LLM 提供商适配
---
