import { Button, Dialog, Portal, Text } from '@chakra-ui/react'

type Props = {
  open: boolean
  /** 確認の見出し（例：「チケットを公開しますか？」） */
  title: string
  /** 何が起きるかの説明 */
  description: string
  /** 確かめて進めるボタンの文字（例：「公開にする」） */
  confirmLabel: string
  /** 確かめて進めるボタンの色（既定は teal。取り消しにくい操作は red など） */
  confirmColorPalette?: 'teal' | 'red'
  /** 閉じたいとき（キャンセル・ダイアログの外のクリック・Esc） */
  onClose: () => void
  /** 確かめて進めるボタンを押したとき */
  onConfirm: () => void
  /** 閉じたあとにフォーカスを戻す先 */
  finalFocusEl: () => HTMLElement | null
}

/**
 * チケット詳細の操作の前に確かめるダイアログ（公開にする・担当解除）。
 * 操作の結果、元に戻せないことがあるものだけで使う
 */
export const TicketConfirmDialog = ({
  open,
  title,
  description,
  confirmLabel,
  confirmColorPalette = 'teal',
  onClose,
  onConfirm,
  finalFocusEl,
}: Props) => (
  <Dialog.Root
    role="alertdialog"
    open={open}
    onOpenChange={(details) => {
      if (!details.open) {
        onClose()
      }
    }}
    lazyMount
    unmountOnExit
    finalFocusEl={finalFocusEl}
  >
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header>
            <Dialog.Title>{title}</Dialog.Title>
          </Dialog.Header>
          <Dialog.Body>
            <Dialog.Description asChild>
              <Text>{description}</Text>
            </Dialog.Description>
          </Dialog.Body>
          <Dialog.Footer>
            <Button type="button" variant="outline" onClick={onClose}>
              キャンセル
            </Button>
            <Button type="button" colorPalette={confirmColorPalette} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>
)
