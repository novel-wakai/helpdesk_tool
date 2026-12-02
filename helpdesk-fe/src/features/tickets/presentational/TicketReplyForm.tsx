import { Button, Field, HStack, Spinner, Stack, Textarea } from '@chakra-ui/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { countChars, TICKET_COMMENT_MAX_LENGTH, validateReply } from '../ticketForm'

export type ReplyFormProps = {
  /** 入力中の内容。この欄の外で持つ（チケットの読み直しで欄が一時的に消えても、なくさないため） */
  content: string
  onChange: (content: string) => void
  /** 入力に誤りがないときだけ呼ぶ */
  onSubmit: (content: string) => void
  onCancel: () => void
  isSubmitting: boolean
  /** 返信先の対応者の名前（読み上げで、どのコメントへの返信か分かるように） */
  targetName: string
  /**
   * 入力欄にフォーカスを移すか（「返信」ボタンを押したときだけ true）。移したら onFocused を呼ぶ。
   * 対応履歴の読み直しで欄が出直したときなどに、フォーカスを勝手に奪わないため
   */
  shouldFocus: boolean
  onFocused: () => void
}

/** 質疑応答への返信を入力する欄（返信先のコメントのすぐ下に出す） */
export const TicketReplyForm = ({
  content,
  onChange,
  onSubmit,
  onCancel,
  isSubmitting,
  targetName,
  shouldFocus,
  onFocused,
}: ReplyFormProps) => {
  // 一度送ろうとするまでは、誤りを出さない（入力の途中で赤くしない）
  const [submitted, setSubmitted] = useState(false)
  const error = submitted ? validateReply(content) : undefined
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // 「返信」ボタンを押したら、すぐ入力できるように入力欄に移る
  useEffect(() => {
    if (shouldFocus) {
      textareaRef.current?.focus()
      onFocused()
    }
  }, [shouldFocus, onFocused])

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (isSubmitting) {
      return
    }
    setSubmitted(true)
    if (validateReply(content) !== undefined) {
      textareaRef.current?.focus()
      return
    }
    onSubmit(content)
  }

  return (
    <form onSubmit={handleSubmit} noValidate aria-label={`${targetName} への返信`}>
      <Stack gap="2">
        <Field.Root required invalid={error !== undefined}>
          <Field.Label>
            返信の内容
            <Field.RequiredIndicator />
          </Field.Label>
          {/* 3 行が見える高さ。送信中は書き換えられないようにする（disabled だとフォーカスが外れるため） */}
          <Textarea
            ref={textareaRef}
            rows={3}
            resize="vertical"
            value={content}
            onChange={(event) => onChange(event.target.value)}
            readOnly={isSubmitting}
          />
          <Field.HelperText>
            {countChars(content)} / {TICKET_COMMENT_MAX_LENGTH} 文字
          </Field.HelperText>
          <Field.ErrorText>{error}</Field.ErrorText>
        </Field.Root>
        <HStack justify="end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={isSubmitting ? undefined : onCancel}
            aria-disabled={isSubmitting}
          >
            キャンセル
          </Button>
          {/* 送信中も disabled にはしない（フォーカスが外れるため）。2 回目の送信はフォームの側で止める */}
          <Button
            type="submit"
            size="sm"
            colorPalette="teal"
            aria-disabled={isSubmitting}
            aria-busy={isSubmitting}
          >
            {isSubmitting && <Spinner size="xs" aria-hidden="true" />}
            送信
          </Button>
        </HStack>
      </Stack>
    </form>
  )
}
