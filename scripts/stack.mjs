// 公開リポジトリの依存関係ファイルから、使っている主要なフレームワークやツールを見つける。
// 表示する候補を増やすには CATALOG に1行足す。ロゴは icons.json (Simple Icons, CC0) にあれば使う。

// npm / python はパッケージ名、file はファイル名のパターン。並び順は、使用数が同じときの優先順。
export const CATALOG = [
  { name: 'Next.js', icon: 'nextdotjs', npm: ['next'] },
  { name: 'React', icon: 'react', npm: ['react'] },
  { name: 'Vue.js', icon: 'vuedotjs', npm: ['vue'] },
  { name: 'Nuxt', icon: 'nuxt', npm: ['nuxt'] },
  { name: 'Svelte', icon: 'svelte', npm: ['svelte'] },
  { name: 'Angular', icon: 'angular', npm: ['@angular/core'] },
  { name: 'Astro', icon: 'astro', npm: ['astro'] },
  { name: 'Remix', icon: 'remix', npm: ['@remix-run/react'] },
  { name: 'Hono', icon: 'hono', npm: ['hono'] },
  { name: 'Express', icon: 'express', npm: ['express'] },
  { name: 'NestJS', icon: 'nestjs', npm: ['@nestjs/core'] },
  { name: 'FastAPI', icon: 'fastapi', python: ['fastapi'] },
  { name: 'Django', icon: 'django', python: ['django'] },
  { name: 'Flask', icon: 'flask', python: ['flask'] },
  { name: 'LangChain', icon: 'langchain', npm: ['langchain', '@langchain/core'], python: ['langchain'] },
  { name: 'Streamlit', icon: 'streamlit', python: ['streamlit'] },
  { name: 'Tailwind CSS', icon: 'tailwindcss', npm: ['tailwindcss'] },
  { name: 'Chakra UI', icon: 'chakraui', npm: ['@chakra-ui/react'] },
  { name: 'MUI', icon: 'mui', npm: ['@mui/material'] },
  { name: 'TanStack Query', icon: 'reactquery', npm: ['@tanstack/react-query', 'react-query'] },
  { name: 'Redux', icon: 'redux', npm: ['redux', '@reduxjs/toolkit'] },
  { name: 'Prisma', icon: 'prisma', npm: ['prisma', '@prisma/client'] },
  { name: 'Storybook', icon: 'storybook', npm: ['storybook', '@storybook/react'] },
  { name: 'Vite', icon: 'vite', npm: ['vite'] },
  { name: 'Vitest', icon: 'vitest', npm: ['vitest'] },
  { name: 'Jest', icon: 'jest', npm: ['jest'] },
  { name: 'Playwright', icon: 'playwright', npm: ['@playwright/test', 'playwright'], python: ['playwright'] },
  { name: 'Cypress', icon: 'cypress', npm: ['cypress'] },
  { name: 'AWS Amplify', icon: 'awsamplify', npm: ['aws-amplify', '@aws-amplify/backend'] },
  { name: 'Terraform', icon: 'terraform', file: /\.tf$/ },
  { name: 'Docker', icon: 'docker', file: /(^|\/)(Dockerfile|(docker-)?compose\.ya?ml)$/ },
];

const MANIFEST = /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Pipfile)$/;
const IGNORED = /(^|\/)(node_modules|vendor|dist|\.next|\.venv|venv)\//;

const list = (paths) => paths.filter((p) => !IGNORED.test(p));
export const manifests = (paths) => list(paths).filter((p) => MANIFEST.test(p));

// files: { パス: 中身 }
export function detect(paths, files) {
  const npm = new Set(), python = new Set();
  for (const [path, text] of Object.entries(files)) {
    if (path.endsWith('package.json')) {
      let json;
      try { json = JSON.parse(text); } catch { continue; }
      for (const key of ['dependencies', 'devDependencies']) for (const n of Object.keys(json?.[key] ?? {})) npm.add(n);
    } else {
      // 行頭、または pyproject.toml の配列の中にある名前を拾う
      for (const m of text.matchAll(/(?:^|["'])\s*([A-Za-z][\w.-]*)(?=\s*(?:[=<>~!;[,"'\s]|$))/gm)) python.add(m[1].toLowerCase().replace(/_/g, '-'));
    }
  }
  const all = list(paths);
  return CATALOG.filter((c) =>
    c.npm?.some((n) => npm.has(n)) || c.python?.some((n) => python.has(n)) || (c.file && all.some((p) => c.file.test(p))),
  ).map((c) => c.name);
}

// perRepo: リポジトリごとの検出結果。多くのリポジトリで使っている順に返す
export function rank(perRepo, limit = 12) {
  return CATALOG.map((c) => ({ name: c.name, icon: c.icon, repos: perRepo.filter((names) => names.includes(c.name)).length }))
    .filter((c) => c.repos).sort((a, b) => b.repos - a.repos).slice(0, limit);
}
