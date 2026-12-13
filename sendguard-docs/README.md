# SendGuard 文档仓库

本目录用于集中管理 SendGuard 的产品文档，与 Chrome Extension 源代码分开组织。

## 目录

```text
sendguard-docs/
└── product/
    ├── prd/
    │   └── SendGuard-V1-current-state.md
    └── todo/
        └── SendGuard-product-backlog.md
```

- `product/prd/`：只描述当前已经实现并可验证的产品行为。当前对应版本 0.3.0（Gmail 发送前疏忽检查）。
- `product/todo/`：存放尚未实现的需求、待验证事项、已知缺口、待决策问题，以及已放弃的方向。

## 维护规则

1. PRD 中使用“当前会做什么”的事实表达，不混入未来方案。
2. 尚未进入实现的想法先进入待办；开发完成并验收后，再同步到现况 PRD。
3. 提示词、触发条件和验收结果应以当前代码及实际测试为准。
4. 不在文档中记录用户邮件正文、剪贴板原文或其他敏感内容。
