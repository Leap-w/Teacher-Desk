/**
 * 登录弹窗文案与密码显隐守约（v3.9.2）。
 *
 * 文案逐字守在这里：这些句子是需求方明确指定的，改动必须是有意的；
 * 显隐切换是源码级断言（仓库的 Vitest 没有 jsdom，组件行为靠结构守卫 +
 * `loginErrorMessage` 纯函数测试覆盖）。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { loginErrorMessage } from '@/utils/loginError'

const modal = readFileSync('src/components/layout/LoginModal.vue', 'utf8')
const input = readFileSync('src/components/ui/AppInput.vue', 'utf8')

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

const code = stripComments(modal)

describe('登录弹窗文案', () => {
  it('删掉了登录说明与账号框占位文字', () => {
    expect(code).not.toContain('登录后，本机数据与你的云端账号自动对齐')
    expect(code).not.toContain('控制台建的用户名')
    expect(code).not.toContain('placeholder=')
  })

  it('登录按钮与状态提示换成指定文案', () => {
    expect(code).toContain('>登录</AppButton>')
    expect(code).not.toContain('登录并同步')
    expect(code).toContain('>登录成功</p>')
    expect(code).not.toContain('已经登录了，不需要再登录')
  })

  it('保留了登录链路的结构性约束', () => {
    expect(code).toContain('id="login-form"')
    expect(code).toContain('form="login-form"')
    expect(code).toContain('type="text"')
    expect(code).not.toContain('type="email"')
  })
})

describe('密码显示/隐藏', () => {
  it('密码框默认 password，且挂上显隐开关', () => {
    expect(code).toContain('type="password"')
    expect(code).toContain('password-toggle')
    expect(code).toContain('autocomplete="current-password"')
  })

  it('输入框只在呈现层切换 type，不动 modelValue', () => {
    expect(input).toContain('passwordToggle')
    expect(input).toContain("props.passwordToggle && revealed.value ? 'text' : props.type")
    expect(input).toContain("revealed ? '隐藏密码' : '显示密码'")
    expect(input).toContain('EyeOff')
    expect(input).toContain('<Eye v-else')
  })
})

describe('登录失败提示', () => {
  it('错误码认得出时给固定中文，不展示英文码', () => {
    const coded = { code: 'INVALID_USERNAME_OR_PASSWORD', message: 'invalid username or password' }
    expect(loginErrorMessage(coded)).toBe('用户名或密码不正确，请检查后重试。')
    expect(
      loginErrorMessage(new Error('用户名或密码不正确。（INVALID_USERNAME_OR_PASSWORD）')),
    ).toBe('用户名或密码不正确，请检查后重试。')
  })

  it('其它失败保留中文原因，但剥掉英文错误码', () => {
    expect(loginErrorMessage(new Error('账号被锁定（USER_LOCKED）'))).toBe('账号被锁定')
    expect(loginErrorMessage(new Error('云端暂时不可用'))).toBe('云端暂时不可用')
  })

  it('空原因退回兜底文案', () => {
    expect(loginErrorMessage(new Error('（NETWORK_ERROR）'))).toBe('登录没成功，请检查账号与密码')
    expect(loginErrorMessage(null)).toBe('登录没成功，请检查账号与密码')
  })
})
