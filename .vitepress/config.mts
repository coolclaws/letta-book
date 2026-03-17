import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'Letta 源码解析',
  description: '有状态 LLM Agent 框架，持久记忆与 MemGPT 架构演进',
  lang: 'zh-CN',
  base: '/',

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: '/logo.png' }],
  ],

  themeConfig: {
    logo: { src: '/logo.png', alt: 'Letta' },
    nav: [
      { text: '开始阅读', link: '/chapters/01-overview' },
      { text: '目录', link: '/contents' },
      { text: 'GitHub', link: 'https://github.com/coolclaws/letta-book' },
    ],
    sidebar: [
      {
        text: '第一部分：宏观认知',
        items: [
          { text: '01 - 项目概览', link: '/chapters/01-overview' },
          { text: '02 - 仓库结构', link: '/chapters/02-repo-structure' },
        ],
      },
      {
        text: '第二部分：核心抽象',
        items: [
          { text: '03 - AgentState 与生命周期', link: '/chapters/03-agent-state' },
          { text: '04 - Memory 模型与 Block', link: '/chapters/04-memory-model' },
          { text: '05 - Message 与对话协议', link: '/chapters/05-message-protocol' },
          { text: '06 - Tool 与 Schema 体系', link: '/chapters/06-tool-schema' },
        ],
      },
      {
        text: '第三部分：执行引擎',
        items: [
          { text: '07 - Agent.step() 同步执行', link: '/chapters/07-sync-step' },
          { text: '08 - LettaAgent 异步引擎', link: '/chapters/08-async-engine' },
          { text: '09 - LLM Client 多模型适配', link: '/chapters/09-llm-client' },
          { text: '10 - 流式响应与 Streaming', link: '/chapters/10-streaming' },
        ],
      },
      {
        text: '第四部分：持久化与存储',
        items: [
          { text: '11 - ORM 层设计', link: '/chapters/11-orm-layer' },
          { text: '12 - Manager 模式与服务层', link: '/chapters/12-manager-pattern' },
          { text: '13 - 向量检索与 Archival Memory', link: '/chapters/13-archival-memory' },
        ],
      },
      {
        text: '第五部分：高级特性',
        items: [
          { text: '14 - 上下文压缩与 Summarizer', link: '/chapters/14-summarizer' },
          { text: '15 - 工具执行与沙箱隔离', link: '/chapters/15-tool-execution' },
          { text: '16 - Prompt 工程与系统提示', link: '/chapters/16-prompt-engineering' },
        ],
      },
      {
        text: '第六部分：生态与集成',
        items: [
          { text: '17 - REST API 与 FastAPI 服务', link: '/chapters/17-rest-api' },
          { text: '18 - 多租户与权限模型', link: '/chapters/18-multi-tenancy' },
        ],
      },
      {
        text: '附录',
        items: [
          { text: '附录 A - 推荐阅读路径', link: '/chapters/appendix-a-reading-path' },
          { text: '附录 B - 核心类型速查', link: '/chapters/appendix-b-type-reference' },
          { text: '附录 C - 名词解释', link: '/chapters/appendix-c-glossary' },
        ],
      },
    ],
    outline: { level: [2, 3], label: '本页目录' },
    search: { provider: 'local' },
    footer: {
      message: '基于 MIT 协议发布',
      copyright: 'Copyright © 2025-present',
    },
  },

  markdown: { lineNumbers: true },
})
