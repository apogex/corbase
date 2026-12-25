import { ExternalLink, X } from 'lucide-react'
import corbaseSyncQrSvg from '../assets/corbase-sync-qr.svg'
import { useI18n } from '../i18n/context'
import { CORBASE_SYNC_APP_STORE_URL, openExternalUrl } from '../utils/platform'
import { Button, Modal } from './ui'

interface CorbaseSyncQrImageProps {
  size?: number
  className?: string
}

/**
 * Local static SVG QR code for the Corbase Sync iOS App Store page.
 * Always rendered with dark modules on a white backing in both Dark and Light themes.
 */
export function CorbaseSyncQrImage({ size = 132, className = '' }: CorbaseSyncQrImageProps) {
  const { t } = useI18n()
  return (
    <div
      className={`shrink-0 rounded-panel bg-[#ffffff] p-1.5 shadow-sm ring-1 ring-black/5 ${className}`}
    >
      <img
        src={corbaseSyncQrSvg}
        alt={t('corbaseSyncQrAlt')}
        width={size}
        height={size}
        draggable={false}
        className="block select-none"
      />
    </div>
  )
}

interface CorbaseSyncQrModalProps {
  open: boolean
  onClose: () => void
}

/** Centered modal presenting the App Store QR code for Corbase Sync on iPhone. */
export function CorbaseSyncQrModal({ open, onClose }: CorbaseSyncQrModalProps) {
  const { t } = useI18n()
  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-[420px]"
      ariaLabel={t('corbaseSyncModalTitle')}
      className="p-0"
    >
      <div className="flex items-start justify-between gap-3 border-b border-zinc-800/80 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-zinc-100">{t('corbaseSyncModalTitle')}</h2>
          <p className="mt-0.5 text-xs text-zinc-400">{t('corbaseSyncModalSub')}</p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          aria-label="Close"
          className="h-7 w-7 shrink-0 p-0"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex flex-col items-center gap-4 px-6 py-6 text-center">
        <CorbaseSyncQrImage size={168} />
        <p className="max-w-[300px] text-xs leading-relaxed text-zinc-400">
          {t('corbaseSyncModalDesc')}
        </p>
      </div>

      <div className="flex items-center justify-center border-t border-zinc-800/80 px-5 py-4">
        <Button
          variant="primary"
          size="md"
          onClick={() => void openExternalUrl(CORBASE_SYNC_APP_STORE_URL)}
        >
          <span>{t('corbaseSyncOpenAppStore')}</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>
    </Modal>
  )
}
