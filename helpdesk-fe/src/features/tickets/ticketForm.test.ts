import { describe, expect, it } from 'vitest'

import { isUnrecoverableUpdateError } from '../../api/ticketErrors'
import { httpError, networkError } from '../../test/axiosError'
import {
  countChars,
  EMPTY_TICKET_FORM,
  ticketCommentErrorReason,
  ticketCommentSentMessage,
  ticketCreatedMessage,
  ticketStatusChangedMessage,
  ticketStatusChangeErrorReason,
  ticketCreateErrorReason,
  ticketUpdatedMessage,
  ticketUpdateErrorReason,
  toCreateRequest,
  toUpdateRequest,
  validateComment,
  validateReply,
  ticketReplySentMessage,
  validateTicketForm,
  validateTicketText,
  type TicketFormValues,
} from './ticketForm'

const valid: TicketFormValues = { visibility: 'public', title: '要件', detail: '詳細' }

describe('入力の確認', () => {
  it('すべて入力されていれば、誤りはない', () => {
    expect(validateTicketForm(valid)).toEqual({})
  })

  it('何も入力していなければ、3 つの欄すべてに誤りを出す（公開設定は最初は選ばれていない）', () => {
    expect(Object.keys(validateTicketForm(EMPTY_TICKET_FORM)).sort()).toEqual(
      ['detail', 'title', 'visibility'].sort(),
    )
  })

  it.each([
    ['空白だけ', ' 　 ', '要件を入力してください'],
    ['101 文字', 'あ'.repeat(101), '要件は 100 文字以内で入力してください'],
    ['改行を含む', '1 行目\n2 行目', '要件に改行や使えない文字が含まれています'],
    ['タブを含む', 'タブ\tあり', '要件に改行や使えない文字が含まれています'],
    ['制御文字を含む', '制御\u0000文字', '要件に改行や使えない文字が含まれています'],
    ['NEL（C1 の制御文字）を含む', 'C1\u0085文字', '要件に改行や使えない文字が含まれています'],
    ['C1 の制御文字を含む', 'C1\u009f文字', '要件に改行や使えない文字が含まれています'],
    ['行区切りを含む', '行\u2028区切り', '要件に改行や使えない文字が含まれています'],
    ['段落区切りを含む', '段落\u2029区切り', '要件に改行や使えない文字が含まれています'],
    [
      '端に改行がある（取り除かずに知らせる）',
      '要件\n',
      '要件に改行や使えない文字が含まれています',
    ],
    ['端に行区切りがある', '\u2028要件', '要件に改行や使えない文字が含まれています'],
    [
      '右から左への上書き（U+202E）を含む',
      '請求書\u202efdp.exe',
      '要件に改行や使えない文字が含まれています',
    ],
    ['U+202A を含む', '向き\u202a埋め込み', '要件に改行や使えない文字が含まれています'],
    ['U+2066 を含む', '向き\u2066分離', '要件に改行や使えない文字が含まれています'],
    ['U+2069 を含む', '向き\u2069分離の終わり', '要件に改行や使えない文字が含まれています'],
    ['対になっていないサロゲートを含む', 'a\ud800b', '要件に改行や使えない文字が含まれています'],
    ['LRM を含む', '向き\u200e目印', '要件に改行や使えない文字が含まれています'],
    ['RLM を含む', '向き\u200f目印', '要件に改行や使えない文字が含まれています'],
    ['ALM を含む', '向き\u061c目印', '要件に改行や使えない文字が含まれています'],
    ['幅のない文字だけ', '\u200b\u2060\u00ad', '要件を入力してください'],
    ['空白とゼロ幅スペースだけ', ' \u200b ', '要件を入力してください'],
  ])('要件が%sときは誤り', (_, title, message) => {
    expect(validateTicketForm({ ...valid, title }).title).toBe(message)
  })

  it.each([
    ['100 文字', 'あ'.repeat(100)],
    ['絵文字 100 文字（BE と同じく 1 文字と数える）', '😀'.repeat(100)],
    ['前後に空白があり、取り除くと 100 文字', `  ${'あ'.repeat(100)}  `],
    ['幅のない文字を含む組み合わせた絵文字（目に見える文字がある）', '👨\u200d👩\u200d👧'],
  ])('要件が%sなら正しい', (_, title) => {
    expect(validateTicketForm({ ...valid, title }).title).toBeUndefined()
  })

  it.each([
    ['空白と改行だけ', ' \n\t　', '詳細を入力してください'],
    ['1001 文字', 'あ'.repeat(1001), '詳細は 1000 文字以内で入力してください'],
    ['制御文字を含む', '制御\u0000文字', '詳細に使えない文字が含まれています'],
    ['DEL を含む', '削除\u007f文字', '詳細に使えない文字が含まれています'],
    ['NEL を含む', 'C1\u0085文字', '詳細に使えない文字が含まれています'],
    ['NEL だけ', '\u0085', '詳細に使えない文字が含まれています'],
    ['行区切りを含む', '行\u2028区切り', '詳細に使えない文字が含まれています'],
    ['右から左への上書きを含む', '詳細\u202e逆向き', '詳細に使えない文字が含まれています'],
    ['対になっていないサロゲートを含む', 'a\udc00b', '詳細に使えない文字が含まれています'],
    ['幅のない文字と改行だけ', '\u200b\n\u200b', '詳細を入力してください'],
    ['RLM を含む', '詳細\u200f目印', '詳細に使えない文字が含まれています'],
  ])('詳細が%sときは誤り', (_, detail, message) => {
    expect(validateTicketForm({ ...valid, detail }).detail).toBe(message)
  })

  it.each([
    ['1000 文字', 'あ'.repeat(1000)],
    ['絵文字 1000 文字', '😀'.repeat(1000)],
    ['改行とタブを含む', '1 行目\r\n2 行目\tタブ'],
  ])('詳細が%sなら正しい', (_, detail) => {
    expect(validateTicketForm({ ...valid, detail }).detail).toBeUndefined()
  })

  it('絵文字なども 1 文字と数える', () => {
    expect(countChars('😀あa')).toBe(3)
  })
})

describe('送る内容', () => {
  it('要件の前後の空白を取り除き、詳細はそのまま送る', () => {
    expect(
      toCreateRequest({ visibility: 'private', title: '  要件  ', detail: ' 詳細\n' }),
    ).toEqual({ title: '要件', detail: ' 詳細\n', is_public: false })
    expect(toCreateRequest(valid).is_public).toBe(true)
  })
})

describe('知らせる文言', () => {
  it('登録できたときは、要件が分かる形で知らせる', () => {
    expect(ticketCreatedMessage('プリンターが使えない')).toBe(
      'チケット：プリンターが使えない が新規登録されました',
    )
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['403', httpError(403), 'チケットを登録する権限がありません'],
    ['422', httpError(422), '入力内容に誤りがあります'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
    ['Axios 以外のエラー（画面の不具合など）', new Error('boom'), 'エラーが起きました'],
  ])('登録できなかったとき（%s）は、原因が分かる言葉にする', (_, error, expected) => {
    const reason = ticketCreateErrorReason(error)
    expect(reason).toContain(expected)
    // 内部の情報（エラーの中身）は出さない
    expect(reason).not.toMatch(/status code|Network Error|boom/)
  })

  it('401（ログインが切れた）は知らせない（ログイン画面に移るため）', () => {
    expect(ticketCreateErrorReason(httpError(401))).toBeNull()
  })
})

describe('質疑応答', () => {
  it.each([
    ['空', '', '質疑応答を入力してください'],
    ['空白と改行だけ', ' \n\t　', '質疑応答を入力してください'],
    ['幅のない文字と改行だけ', '\u200b\n\ufeff', '質疑応答を入力してください'],
    ['1001 文字', 'あ'.repeat(1001), '質疑応答は 1000 文字以内で入力してください'],
    ['制御文字を含む', '制御\u0000文字', '質疑応答に使えない文字が含まれています'],
    ['NEL を含む', 'C1\u0085文字', '質疑応答に使えない文字が含まれています'],
    ['行区切りを含む', '行\u2028区切り', '質疑応答に使えない文字が含まれています'],
    ['右から左への上書きを含む', '逆\u202e向き', '質疑応答に使えない文字が含まれています'],
    ['RLM を含む', '目印\u200f', '質疑応答に使えない文字が含まれています'],
    ['対になっていないサロゲートを含む', 'a\ud800b', '質疑応答に使えない文字が含まれています'],
  ])('%sときは誤り', (_, content, message) => {
    expect(validateComment(content)).toBe(message)
  })

  it.each([
    ['1000 文字', 'あ'.repeat(1000)],
    ['絵文字 1000 文字', '😀'.repeat(1000)],
    ['改行とタブを含む', '1 行目\r\n2 行目\tタブ'],
  ])('%sなら正しい', (_, content) => {
    expect(validateComment(content)).toBeUndefined()
  })

  it('送れたときは、チケットの ID が分かる形で知らせる', () => {
    expect(ticketCommentSentMessage('1234')).toBe('ID:1234 質疑応答を送信しました')
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['403', httpError(403), '質疑応答を送信する権限がありません'],
    ['404', httpError(404), 'チケットが見つかりません'],
    ['422', httpError(422), '入力内容に誤りがあります'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
    ['Axios 以外のエラー', new Error('boom'), 'エラーが起きました'],
  ])('送れなかったとき（%s）は、原因が分かる言葉にする', (_, error, expected) => {
    const reason = ticketCommentErrorReason(error)
    expect(reason).toContain(expected)
    expect(reason).not.toMatch(/status code|Network Error|boom/)
  })

  it('401 は知らせない（ログイン画面に移るため）', () => {
    expect(ticketCommentErrorReason(httpError(401))).toBeNull()
  })

  it('チケットの登録では、404 も「サーバーでエラー」として扱う（今までどおり）', () => {
    expect(ticketCreateErrorReason(httpError(404))).toContain('サーバーでエラーが起きました')
  })
})

describe('チケットの変更', () => {
  it('要件と詳細は、登録と同じ決まりで確かめる（公開設定は確かめない）', () => {
    expect(validateTicketText({ title: '要件', detail: '詳細' })).toEqual({})
    expect(validateTicketText({ title: ' ', detail: 'あ'.repeat(1001) })).toEqual({
      title: '要件を入力してください',
      detail: '詳細は 1000 文字以内で入力してください',
    })
    expect(validateTicketText({ title: '改行\nあり', detail: '詳細' }).title).toBe(
      '要件に改行や使えない文字が含まれています',
    )
  })

  it('要件の前後の空白を取り除き、詳細はそのまま送る', () => {
    expect(toUpdateRequest({ title: '  要件 ', detail: ' 詳細\n' })).toEqual({
      title: '要件',
      detail: ' 詳細\n',
    })
  })

  it('変えられたときは、チケットの ID が分かる形で知らせる', () => {
    expect(ticketUpdatedMessage('1234')).toBe('ID:1234 チケットを更新しました')
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['403', httpError(403), 'チケットを変更する権限がありません'],
    ['404', httpError(404), 'チケットが見つかりません'],
    ['409', httpError(409), '解決済み・クローズのチケットは変更できません'],
    ['422', httpError(422), '入力内容に誤りがあります'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])('変えられなかったとき（%s）は、原因が分かる言葉にする', (_, error, expected) => {
    expect(ticketUpdateErrorReason(error)).toContain(expected)
  })

  it('401 は知らせない', () => {
    expect(ticketUpdateErrorReason(httpError(401))).toBeNull()
  })

  it.each([
    [403, true],
    [404, true],
    [409, true],
    [422, false],
    [500, false],
  ])('%i は、もう一度保存しても直らないものか：%s', (status, expected) => {
    expect(isUnrecoverableUpdateError(httpError(status))).toBe(expected)
  })

  it('接続できないときは、もう一度保存すれば直るかもしれない', () => {
    expect(isUnrecoverableUpdateError(networkError())).toBe(false)
  })

  it('ほかの操作では、409 を「サーバーでエラー」として扱う（今までどおり）', () => {
    expect(ticketCommentErrorReason(httpError(409))).toContain('サーバーでエラーが起きました')
  })
})

describe('返信', () => {
  it('決まりは質疑応答と同じで、言葉だけ「返信」にする', () => {
    expect(validateReply('返信')).toBeUndefined()
    expect(validateReply(' \n')).toBe('返信を入力してください')
    expect(validateReply('あ'.repeat(1001))).toBe('返信は 1000 文字以内で入力してください')
    expect(validateReply('あ'.repeat(1000))).toBeUndefined()
    expect(validateReply('制御\u0000')).toBe('返信に使えない文字が含まれています')
  })

  it('送れたときは、チケットの ID が分かる形で知らせる', () => {
    expect(ticketReplySentMessage('1234')).toBe('ID:1234 返信を送信しました')
  })
})

describe('ステータスの変更', () => {
  it('変えたときは、チケットの ID と変えた先が分かる形で知らせる', () => {
    expect(ticketStatusChangedMessage('1234', '対応中')).toBe(
      'ID:1234 ステータスを「対応中」に変更しました',
    )
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['403', httpError(403), 'ステータスを変更する権限がありません'],
    ['404', httpError(404), 'チケットが見つかりません'],
    ['409', httpError(409), '今のステータスからは、そのステータスに変更できません'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])('変えられなかったとき（%s）は、原因が分かる言葉にする', (_, error, expected) => {
    const reason = ticketStatusChangeErrorReason(error)
    expect(reason).toContain(expected)
    expect(reason).not.toMatch(/status code|Network Error/)
  })

  it('401 は知らせない', () => {
    expect(ticketStatusChangeErrorReason(httpError(401))).toBeNull()
  })
})
