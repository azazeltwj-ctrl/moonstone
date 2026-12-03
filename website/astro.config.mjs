// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// S4 建库后统一替换为真实 repo 地址（与 src/config.ts 保持一致）
const REPO_URL = 'https://github.com/moonstone-ops/moonstone';

export default defineConfig({
  // 域名待定（见计划 §8），先占位
  site: 'https://moonstone.example.com',
  integrations: [
    starlight({
      title: 'Moonstone',
      description: 'Local-first Elasticsearch desktop console',
      // 英文为默认（根路由 /docs/），中文挂 /zh/docs/
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        zh: { label: '简体中文', lang: 'zh-CN' },
      },
      social: [{ icon: 'github', label: 'GitHub', href: REPO_URL }],
      sidebar: [
        {
          label: 'Start',
          translations: { 'zh-CN': '开始' },
          items: [
            { label: 'Introduction', link: '/docs/', translations: { 'zh-CN': '简介' } },
            { label: 'FAQ', link: '/docs/faq/', translations: { 'zh-CN': '常见问题' } },
            { label: 'Compatibility', link: '/docs/compatibility/', translations: { 'zh-CN': '兼容性' } },
          ],
        },
      ],
    }),
  ],
});
