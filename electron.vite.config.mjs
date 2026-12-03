import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()] },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    // base 相对路径：Electron file:// 与官网 /demo/ 子路径托管同源可用（在线体验产物直接复用渲染器构建）
    base: './',
    plugins: [
      vue(),
      react({
        // React 岛仅用于 easyui 组件层（docs/11 §头红线），业务视图仍是 Vue
        include: [/src\/easyui\/.*\.(tsx?|jsx)$/, /node_modules\/framer-motion/]
      })
    ]
  }
})
