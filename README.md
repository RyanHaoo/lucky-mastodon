# Lucky Mastodon

基于 Next.js App Router 的起始应用，已配置 TypeScript、Biome、shadcn/ui、lucide-react 与 Spec Kit。

## 启动

```powershell
npm install
npm run dev
```

访问 `http://localhost:3000`。

## 质量检查

```powershell
npm run precommit
```

提交前钩子会自动格式化、执行 Biome 的安全修复，并完成 TypeScript 检查。
