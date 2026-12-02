import { Button, Dialog, Portal, Text } from '@chakra-ui/react'

type Props = {
  open: boolean
  /** 閉じたいとき（キャンセル・ダイアログの外のクリック・Esc） */
  onClose: () => void
  /** 「公開にする」を押したとき */
  onConfirm: () => void
  /** 閉じたあとにフォーカスを戻す先 */
  finalFocusEl: () => HTMLElement | null
}

/**
 * 公開にする前の確認。公開にすると、すべての社員が見られるようになり、見られたことは取り消せないため、
 * 公開にするときだけ確かめる（非公開にするときは確かめない）
 */
export const TicketVisibilityConfirmDialog = ({
  open,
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
            <Dialog.Title>チケットを公開しますか？</Dialog.Title>
          </Dialog.Header>
          <Dialog.Body>
            <Dialog.Description asChild>
              <Text>公開にすると、すべての社員がこのチケットを見られるようになります。</Text>
            </Dialog.Description>
          </Dialog.Body>
          <Dialog.Footer>
            <Button type="button" variant="outline" onClick={onClose}>
              キャンセル
            </Button>
            <Button type="button" colorPalette="teal" onClick={onConfirm}>
              公開にする
            </Button>
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>
)
