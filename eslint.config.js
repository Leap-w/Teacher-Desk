import js from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import { defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'

export default defineConfigWithVueTs(
  {
    name: 'teacherdesk/ignores',
    // `.tmp-*` 是交付前自检的临时脚本与产物（§11.4 要求交付前删除）：
    // 它们跑在 Node 里，本来就会踩到「no-undef」这类浏览器侧规则，与源码无关
    // `.claude/**` 是工作树（agent 用的仓库副本），里面有一整份 src 与 dist：
    // 不排除的话 `npm run lint` 会把副本里的每个文件都报一遍，真源码的问题淹没在里面
    // `scripts/**` 是 Node 侧的工具脚本（如 scripts/audit/ 的体检脚本，直接 `node` 执行）：
    // 与浏览器/TS 侧源码不是一套环境，同 `.tmp-*` 的理由排除
    ignores: [
      'dist/**',
      'dev-dist/**',
      'node_modules/**',
      'docs/**',
      'scripts/**',
      '.tmp-*',
      '.claude/**',
      // WorkBuddy 会话本地数据与实验归档（已 gitignore，不进构建 / 测试 / 发布）
      '.workbuddy/**',
      // macOS Widget 工程的构建产物（macos/Tools/verify.sh 生成）：同 dist 的理由
      'macos/.build/**',
    ],
  },
  js.configs.recommended,
  pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,
  skipFormatting,
  {
    name: 'teacherdesk/rules',
    files: ['**/*.{js,mjs,cjs,ts,mts,vue}'],
    rules: {
      'vue/multi-word-component-names': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Service Worker 侧脚本：跑在 worker 全局里，只有这几个 Web API 可用，
    // 不声明的话会被 no-undef 全报一遍（v3.7.8 新增 public/sw-navigation.js）
    name: 'teacherdesk/service-worker',
    files: ['public/sw-navigation.js'],
    languageOptions: {
      globals: {
        self: 'readonly',
        caches: 'readonly',
        fetch: 'readonly',
        Headers: 'readonly',
        Response: 'readonly',
      },
    },
  },
)
