import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { glob } from 'astro/loaders';

export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
  // Starlight UI 字符串自定义（内置 zh-CN 已可用，此处仅消除空集合警告，后续可按 key 覆盖）
  i18n: defineCollection({ loader: glob({ pattern: '**/*.json', base: './src/content/i18n' }) }),
};

