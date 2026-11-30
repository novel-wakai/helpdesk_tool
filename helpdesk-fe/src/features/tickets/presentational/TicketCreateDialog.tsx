import {
  Button,
  Dialog,
  Field,
  HStack,
  Input,
  Portal,
  RadioGroup,
  Stack,
  Text,
  Textarea,
} from '@chakra-ui/react'
import { useId, useRef, useState, type FormEvent } from 'react'

import {
  countChars,
  EMPTY_TICKET_FORM,
  TICKET_DETAIL_MAX_LENGTH,
  TICKET_TITLE_MAX_LENGTH,
  validateTicketForm,
  type TicketFormErrors,
  type TicketFormValues,
} from '../ticketForm'

type Props = {
  open: boolean
  /**
   * ダイアログを開いた回数。開くたびに入力欄を作り直し、前に入力した内容を残さない（受け入れ要件）。
   * 閉じるアニメーションの途中で開き直したときも、確実に空から始めるため
   */
  openCount: number
  /** 閉じたいとき（Cancel・ダイアログの外のクリック・Esc） */
  onClose: () => void
  /** 入力に誤りがないときだけ呼ぶ */
  onSubmit: (values: TicketFormValues) => void
  isSubmitting: boolean
}

const VISIBILITY_OPTIONS = [
  { value: 'public', label: '公開' },
  { value: 'private', label: '非公開' },
] as const

/** 入力欄。ダイアログを開くたびに作り直すため、前に入力した内容は残らない */
const TicketCreateForm = ({
  onClose,
  onSubmit,
  isSubmitting,
}: {
  onClose: Props['onClose']
  onSubmit: Props['onSubmit']
  isSubmitting: boolean
}) => {
  const [values, setValues] = useState<TicketFormValues>(EMPTY_TICKET_FORM)
  // 一度送ろうとするまでは、誤りを出さない（入力の途中で赤くしない）
  const [submitted, setSubmitted] = useState(false)
  const errors: TicketFormErrors = submitted ? validateTicketForm(values) : {}
  const visibilityLegendId = useId()
  const visibilityHelpId = useId()
  const visibilityErrorId = useId()
  const visibilityRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const detailRef = useRef<HTMLTextAreaElement>(null)

  const change = <K extends keyof TicketFormValues>(key: K, value: TicketFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }))

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (isSubmitting) {
      return
    }
    const found = validateTicketForm(values)
    if (Object.keys(found).length > 0) {
      // 最初に誤りのある欄に移る（キーボードや読み上げソフトでも、どこに誤りがあるか分かるように）
      if (found.visibility) {
        visibilityRef.current?.querySelector('input')?.focus()
      } else if (found.title) {
        titleRef.current?.focus()
      } else {
        detailRef.current?.focus()
      }
      return
    }
    onSubmit(values)
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Dialog.Body>
        <Text fontSize="sm" color="fg.muted" mb="4">
          すべての項目を入力してください
        </Text>
        <Stack gap="5">
          {/*
            公開設定のラジオボタンのまとまり。名前・必須・誤り・説明は、まとまり（radiogroup）に直接結び付ける
            （Fieldset を使うと、名前が 2 回読まれたり、自分で付けた id と結び付きが切れたりするため）
          */}
          <Stack gap="1.5">
            <Text id={visibilityLegendId} fontSize="sm" fontWeight="medium">
              公開設定
              <Text as="span" color="fg.error" ms="1" aria-hidden="true">
                *
              </Text>
            </Text>
            <RadioGroup.Root
              ref={visibilityRef}
              aria-labelledby={visibilityLegendId}
              aria-required="true"
              aria-invalid={errors.visibility !== undefined || undefined}
              aria-describedby={
                errors.visibility !== undefined
                  ? `${visibilityHelpId} ${visibilityErrorId}`
                  : visibilityHelpId
              }
              invalid={errors.visibility !== undefined}
              value={values.visibility === '' ? null : values.visibility}
              onValueChange={(details) =>
                change('visibility', details.value as TicketFormValues['visibility'])
              }
              disabled={isSubmitting}
            >
              <HStack gap="6">
                {VISIBILITY_OPTIONS.map((option) => (
                  <RadioGroup.Item key={option.value} value={option.value}>
                    <RadioGroup.ItemHiddenInput />
                    <RadioGroup.ItemIndicator />
                    <RadioGroup.ItemText>{option.label}</RadioGroup.ItemText>
                  </RadioGroup.Item>
                ))}
              </HStack>
            </RadioGroup.Root>
            <Text id={visibilityHelpId} fontSize="xs" color="fg.muted">
              非公開にすると、ほかの社員には表示されません
            </Text>
            {errors.visibility !== undefined && (
              <Text id={visibilityErrorId} fontSize="xs" color="fg.error">
                {errors.visibility}
              </Text>
            )}
          </Stack>

          <Field.Root required invalid={errors.title !== undefined}>
            <Field.Label>
              要件
              <Field.RequiredIndicator />
            </Field.Label>
            <Input
              ref={titleRef}
              value={values.title}
              onChange={(event) => change('title', event.target.value)}
              disabled={isSubmitting}
            />
            <Field.HelperText>
              {countChars(values.title.trim())} / {TICKET_TITLE_MAX_LENGTH} 文字
            </Field.HelperText>
            <Field.ErrorText>{errors.title}</Field.ErrorText>
          </Field.Root>

          <Field.Root required invalid={errors.detail !== undefined}>
            <Field.Label>
              詳細
              <Field.RequiredIndicator />
            </Field.Label>
            {/* 3 行が見える高さにする（受け入れ要件） */}
            <Textarea
              ref={detailRef}
              rows={3}
              value={values.detail}
              onChange={(event) => change('detail', event.target.value)}
              disabled={isSubmitting}
            />
            <Field.HelperText>
              {countChars(values.detail)} / {TICKET_DETAIL_MAX_LENGTH} 文字
            </Field.HelperText>
            <Field.ErrorText>{errors.detail}</Field.ErrorText>
          </Field.Root>
        </Stack>
      </Dialog.Body>
      <Dialog.Footer>
        <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" colorPalette="teal" loading={isSubmitting} loadingText="送信中">
          送信
        </Button>
      </Dialog.Footer>
    </form>
  )
}

/** 新規チケット登録のダイアログ */
export const TicketCreateDialog = ({ open, openCount, onClose, onSubmit, isSubmitting }: Props) => {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(details) => {
        if (!details.open) {
          onClose()
        }
      }}
      // 閉じたら入力欄を片付ける
      lazyMount
      unmountOnExit
      // 送信中は閉じない（閉じても登録は止まらず、登録されたのに閉じたように見えるため）
      closeOnInteractOutside={!isSubmitting}
      closeOnEscape={!isSubmitting}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>新規チケット作成</Dialog.Title>
            </Dialog.Header>
            {/* 入力欄と送信・Cancel のボタンは、同じ form の中に置く */}
            <TicketCreateForm
              key={openCount}
              onClose={onClose}
              onSubmit={onSubmit}
              isSubmitting={isSubmitting}
            />
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
