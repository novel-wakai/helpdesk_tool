import { isAxiosError } from 'axios'

/**
 * チケット（要件・詳細・ステータス）を変えられなかった原因が、もう一度送っても直らないもの
 * （権限がない・見つからない・今の状態では変えられない）か。そのときは、チケットを読み直す
 */
export const isUnrecoverableUpdateError = (error: unknown) =>
  isAxiosError(error) && [403, 404, 409].includes(error.response?.status ?? 0)
