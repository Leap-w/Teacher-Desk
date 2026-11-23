/**
 * 登录失败的界面文案（v3.9.2）。
 *
 * 底层仍按 CloudBase 的错误码判断，界面不再把英文码摆给教师看。
 * 只处理登录弹窗这一处：工具箱/同步状态里的错误文案保留原始线索，方便排查。
 */

/** 这些码代表同一件事：账号或密码不对。判断留在底层，这里只负责翻成人话。 */
const INVALID_CREDENTIALS = 'INVALID_USERNAME_OR_PASSWORD'

/** 从对象字段或消息文本里认出「账号密码不对」 */
function hasInvalidCredentialsCode(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const code = (error as { code?: unknown; errorCode?: unknown }).code
  const errorCode = (error as { code?: unknown; errorCode?: unknown }).errorCode
  return [code, errorCode].some((value) => value === INVALID_CREDENTIALS)
}

/** 去掉 `（INVALID_XXX）` / `（code=XXX）` 这类英文码，不动中文原因本身 */
function stripCodes(text: string): string {
  return text
    .replace(/（(?:code=)?[A-Z][A-Z0-9_]{2,}）/g, '')
    .replace(/\((?:code=)?[A-Z][A-Z0-9_]{2,}\)/g, '')
    .trim()
}

/** 登录失败提示：认得的错误码给固定中文，其余保留云端原因但不展示英文码 */
export function loginErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (hasInvalidCredentialsCode(error) || raw.includes(INVALID_CREDENTIALS)) {
    return '用户名或密码不正确，请检查后重试。'
  }
  const cleaned = stripCodes(raw)
  return cleaned !== '' ? cleaned : '登录没成功，请检查账号与密码'
}
