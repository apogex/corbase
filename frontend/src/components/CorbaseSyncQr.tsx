import { ExternalLink, X } from 'lucide-react'
import corbaseSyncQrSvg from '../assets/corbase-sync-qr.svg'
import { useI18n } from '../i18n/context'
import { CORBASE_SYNC_APP_STORE_URL, openExternalUrl } from '../utils/platform'
import { Button, FOCUS_RING_CLS, Modal } from './ui'

interface CorbaseSyncQrImageProps {
  size?: number
  quietZone?: 'md' | 'lg'
  className?: string
}

/**
 * Local static SVG QR code for the Corbase Sync iOS App Store page.
 * Always rendered with dark modules on a white backing in both Dark and Light themes.
 */
export function CorbaseSyncQrImage({
  size = 140,
  quietZone = 'md',
  className = '',
}: CorbaseSyncQrImageProps) {
  const { t } = useI18n()
  return (
    <div
      className={`shrink-0 rounded-panel bg-[#ffffff] ${
        quietZone === 'lg' ? 'p-3' : 'p-2.5'
      } shadow-sm ring-1 ring-black/5 ${className}`}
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
      <div className="flex items-center justify-between gap-3 border-b border-subtle/80 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-primary">{t('corbaseSyncModalTitle')}</h2>
          <p className="mt-0.5 text-xs text-secondary">{t('corbaseSyncModalSub')}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('aboutClose')}
          className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-col items-center gap-4 px-6 py-6 text-center">
        <CorbaseSyncQrImage size={228} quietZone="lg" />
        <p className="max-w-[300px] text-xs leading-relaxed text-secondary">
          {t('corbaseSyncModalDesc')}
        </p>
      </div>

      <div className="flex items-center justify-center border-t border-subtle/80 px-5 py-4">
        <Button
          variant="primary"
          size="md"
          onClick={() => void openExternalUrl(CORBASE_SYNC_APP_STORE_URL).catch(() => {})}
        >
          <span>{t('corbaseSyncOpenAppStore')}</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>
    </Modal>
  )
}
