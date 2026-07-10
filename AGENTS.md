# Lucky Mastodon 开发说明

## 技术栈

- Next.js 16，App Router，TypeScript，Tailwind CSS 4。
- 代码质量由 Biome 管理；组件使用 shadcn/ui，图标使用 lucide-react。
- Spec Kit 已初始化，PowerShell 工作流位于 `.specify/`。

## 常用命令

```powershell
npm run dev
npm run format
npm run lint
npm run typecheck
npm run precommit
```

Git 提交前钩子会依次执行格式化、Biome lint 的安全修复与 TypeScript 检查。无需执行或处理 `npm audit`。

## 开发约定

- 使用 App Router；页面与布局放在 `app/`。
- 优先使用 shadcn/ui 组件和 Lucide 图标，避免重复造基础组件。
- 文档、README 与新增说明统一使用中文。
- 需要外部文档时，先查本地 skill；缺少时使用 Context7；仍无结果才进行网络搜索。若使用 Context7 查询常用库，须将对应 library ID 记录在本文件。当前未记录任何 Context7 library ID。

## Supabase

- 项目 `lucky-mastodon` 位于 `ap-southeast-1`；公开连接变量保存在未提交的 `.env.local`，变量模板见 `.env.example`。
- 浏览器组件使用 `lib/supabase/client.ts` 的 `createClient`；服务端组件、Server Action 与 Route Handler 使用 `lib/supabase/server.ts` 的 `createClient`。
- `lib/supabase/admin.ts` 仅限可信服务端代码使用。先在 `.env.local` 手动填写 `SUPABASE_SECRET_KEY`，绝不可使用 `NEXT_PUBLIC_` 前缀或提交此值。
