import { isAxiosError } from 'axios'

/**
 * チケットを変えられなかった原因が、もう一度保存しても直らないもの（権限がない・見つからない・
 * 解決済みやクローズになっていた）か。そのときは、編集のダイアログを閉じて、チケットを読み直す
 */
export const isUnrecoverableUpdateError = (error: unknown) =>
  isAxiosError(error) && [403, 404, 409].includes(error.response?.status ?? 0)
