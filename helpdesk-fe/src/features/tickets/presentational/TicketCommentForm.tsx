import { Button, Field, Heading, HStack, Spinner, Stack, Textarea } from '@chakra-ui/react'
import { useId, useRef, useState, type FormEvent } from 'react'

import { countChars, TICKET_COMMENT_MAX_LENGTH, validateComment } from '../ticketForm'

type Props = {
  /**
   * 入力中の内容。この欄の外（TicketDetailContainer）で持つ
   * （チケットの読み直しに失敗して、この欄が一時的に消えても、入力した内容をなくさないため）
   */
  content: string
  onChange: (content: string) => void
  /**
   * 入力に誤りがないときだけ呼ぶ。送れたら、呼び出し側で入力を空にし、onSent を呼んでもらう
   * （送れなかったときは、入力した内容を残す。書き直さなくて済むように）
   */
  onSubmit: (content: string, onSent: () => void) => void
  isSubmitting: boolean
}

/** 質疑応答（質問・返信）を入力して送る欄 */
export const TicketCommentForm = ({ content, onChange, onSubmit, isSubmitting }: Props) => {
  // 一度送ろうとするまでは、誤りを出さない（入力の途中で赤くしない）
  const [submitted, setSubmitted] = useState(false)
  const error = submitted ? validateComment(content) : undefined
  const headingId = useId()
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (isSubmitting) {
      return
    }
    setSubmitted(true)
    if (validateComment(content) !== undefined) {
      // 誤りのある欄に移る（キーボードや読み上げソフトでも、どこに誤りがあるか分かるように）
      textareaRef.current?.focus()
      return
    }
    // 送れて入力が空になったあと、「入力してください」を出さない
    onSubmit(content, () => setSubmitted(false))
  }

  return (
    <Stack
      as="section"
      aria-labelledby={headingId}
      gap="3"
      bg="white"
      borderWidth="1px"
      rounded="md"
      p="6"
    >
      <Heading as="h3" size="sm" id={headingId}>
        質疑応答
      </Heading>
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="3">
          <Field.Root required invalid={error !== undefined}>
            <Field.Label>
              質問・返信の内容
              <Field.RequiredIndicator />
            </Field.Label>
            {/*
              3 行が見える高さにし、それを超えたら欄の中でスクロールする（受け入れ要件）。
              送信中は書き換えられないようにする（disabled にすると、キーボードのフォーカスが外れるため readOnly）
            */}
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
            {/*
              送信中も disabled にはしない（キーボードのフォーカスが外れるため）。
              押せないことは aria-disabled で知らせ、2 回目の送信はフォームの側で止める
            */}
            <Button
              type="submit"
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
    </Stack>
  )
}
