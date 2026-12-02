import { describe, expect, it } from 'vitest'

import type { TicketStatus } from '../../api/tickets'
import {
  formatQuestionDate,
  formatQuestionDateTime,
  isValidTicketId,
  publicLabel,
  TICKET_STATUS_LABELS,
  ticketDetailPath,
  ticketStatusLabel,
  UNKNOWN_STATUS_LABEL,
} from './ticketDisplay'

describe('ステータスの表記', () => {
  it.each<[TicketStatus, string]>([
    ['new', '新規質問'],
    ['assigned', '担当者割り当て済み'],
    ['in_progress', '対応中'],
    ['resolved', '解決済み'],
    ['closed', 'クローズ'],
  ])('%s は「%s」', (status, label) => {
    expect(ticketStatusLabel(status)).toBe(label)
  })

  it('5 つのステータスすべてに表記がある（ほかのステータスはない）', () => {
    expect(Object.keys(TICKET_STATUS_LABELS).sort()).toEqual(
      ['assigned', 'closed', 'in_progress', 'new', 'resolved'].sort(),
    )
  })

  it.each(['reopened', '', 'toString', '__proto__'])(
    '知らないコード（%s）は、英字のまま出さずに「不明」にする',
    (status) => {
      expect(ticketStatusLabel(status)).toBe(UNKNOWN_STATUS_LABEL)
    },
  )
})

describe('公開設定の表記', () => {
  it('公開は「公開」、非公開は「非公開」', () => {
    expect(publicLabel(true)).toBe('公開')
    expect(publicLabel(false)).toBe('非公開')
  })
})

describe('質問日の表記', () => {
  it('UTC の日時を、日本時間の日付（年/月/日）にする', () => {
    expect(formatQuestionDate('2026-03-02T06:30:00.123456Z')).toBe('2026/03/02')
  })

  it('日本時間で日付が変わる時刻（UTC の 15 時）の前後で、日付が変わる', () => {
    expect(formatQuestionDate('2026-03-01T14:59:59.999999Z')).toBe('2026/03/01')
    expect(formatQuestionDate('2026-03-01T15:00:00.000000Z')).toBe('2026/03/02')
  })

  it('読めない値は「-」にする', () => {
    expect(formatQuestionDate('not-a-date')).toBe('-')
  })
})

describe('詳細画面の URL と ID', () => {
  it('詳細画面の URL は /tickets/{ID}', () => {
    expect(ticketDetailPath(42)).toBe('/tickets/42')
  })

  it.each(['1', '42', '2147483647'])('%s は正しい ID', (value) => {
    expect(isValidTicketId(value)).toBe(true)
  })

  it.each([
    undefined,
    '',
    '0',
    '01',
    '-1',
    '+1',
    '1.0',
    '1e3',
    'abc',
    ' 1',
    '2147483648',
    '9'.repeat(11),
  ])('%s は正しくない ID', (value) => {
    expect(isValidTicketId(value)).toBe(false)
  })
})

describe('質問日と時刻の表記（詳細画面）', () => {
  it('UTC の日時を、日本時間の日付と時刻（24 時間）にする', () => {
    expect(formatQuestionDateTime('2026-03-02T06:05:00.123456Z')).toBe('2026/03/02 15:05')
    expect(formatQuestionDateTime('2026-03-01T15:00:00.000000Z')).toBe('2026/03/02 00:00')
  })

  it('読めない値は「-」にする', () => {
    expect(formatQuestionDateTime('not-a-date')).toBe('-')
  })
})
