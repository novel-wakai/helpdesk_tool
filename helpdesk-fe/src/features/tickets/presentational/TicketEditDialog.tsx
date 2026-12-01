import { Button, Dialog, Field, Input, Portal, Stack, Textarea } from '@chakra-ui/react'
import { useRef, useState, type FormEvent } from 'react'

import {
  countChars,
  TICKET_DETAIL_MAX_LENGTH,
  TICKET_TITLE_MAX_LENGTH,
  validateTicketText,
  type TicketTextValues,
} from '../ticketForm'

type Props = {
  open: boolean
  /**
   * ダイアログを開いた回数。開くたびに入力欄を作り直し、そのときのチケットの内容から始める
   * （前に開いたときに入力して、保存しなかった内容は残さない）
   */
  openCount: number
  /** 開いたときに入れておく、今の要件と詳細 */
  initialValues: TicketTextValues
  /** 閉じたいとき（キャンセル・ダイアログの外のクリック・Esc） */
  onClose: () => void
  /** 入力に誤りがないときだけ呼ぶ */
  onSubmit: (values: TicketTextValues) => void
  isSubmitting: boolean
  /** 閉じたあとにフォーカスを戻す先 */
  finalFocusEl: () => HTMLElement | null
}

const TicketEditForm = ({
  initialValues,
  onClose,
  onSubmit,
  isSubmitting,
}: Omit<Props, 'open' | 'openCount' | 'finalFocusEl'>) => {
  const [values, setValues] = useState<TicketTextValues>(initialValues)
  // 一度保存しようとするまでは、誤りを出さない（入力の途中で赤くしない）
  const [submitted, setSubmitted] = useState(false)
  const errors = submitted ? validateTicketText(values) : {}
  const titleRef = useRef<HTMLInputElement>(null)
  const detailRef = useRef<HTMLTextAreaElement>(null)

  const change = (key: keyof TicketTextValues, value: string) =>
    setValues((current) => ({ ...current, [key]: value }))

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (isSubmitting) {
      return
    }
    setSubmitted(true)
    const found = validateTicketText(values)
    if (found.title !== undefined) {
      // 最初に誤りのある欄に移る（キーボードや読み上げソフトでも、どこに誤りがあるか分かるように）
      titleRef.current?.focus()
      return
    }
    if (found.detail !== undefined) {
      detailRef.current?.focus()
      return
    }
    onSubmit(values)
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Dialog.Body>
        <Stack gap="5">
          <Field.Root required invalid={errors.title !== undefined}>
            <Field.Label>
              要件
              <Field.RequiredIndicator />
            </Field.Label>
            {/* 保存中は書き換えられないようにする（disabled だとフォーカスが外れるため readOnly） */}
            <Input
              ref={titleRef}
              value={values.title}
              onChange={(event) => change('title', event.target.value)}
              readOnly={isSubmitting}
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
            {/* 登録と同じく、3 行が見える高さにする */}
            <Textarea
              ref={detailRef}
              rows={3}
              value={values.detail}
              onChange={(event) => change('detail', event.target.value)}
              readOnly={isSubmitting}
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
          キャンセル
        </Button>
        <Button type="submit" colorPalette="teal" loading={isSubmitting} loadingText="保存中">
          保存
        </Button>
      </Dialog.Footer>
    </form>
  )
}

/** チケットの要件・詳細を変えるダイアログ（起票した本人だけが開ける） */
export const TicketEditDialog = ({
  open,
  openCount,
  onClose,
  finalFocusEl,
  ...formProps
}: Props) => (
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
    // 保存中は閉じない（閉じても保存は止まらず、保存されたのに閉じたように見えるため）
    closeOnInteractOutside={!formProps.isSubmitting}
    closeOnEscape={!formProps.isSubmitting}
    finalFocusEl={finalFocusEl}
  >
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header>
            <Dialog.Title>チケットの編集</Dialog.Title>
          </Dialog.Header>
          <TicketEditForm key={openCount} onClose={onClose} {...formProps} />
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>
)
