import { useEffect, useRef } from 'react';
import { createTranslator } from '../lib/i18n.js';

export default function ConfirmDialog({ dialog, lang = 'en', onClose }) {
  const t = createTranslator(lang);
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (dialog && !el.open) {
      el.showModal();
    } else if (!dialog && el.open) {
      el.close();
    }
  }, [dialog]);

  return (
    <dialog
      ref={ref}
      className="confirm-sheet"
      aria-labelledby="confirmSheetTitle"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {dialog && (
        <>
          <h2 id="confirmSheetTitle" className="confirm-sheet-title">
            {dialog.title}
          </h2>
          {dialog.message && (
            <p className="confirm-sheet-msg">{dialog.message}</p>
          )}
          <div className="confirm-sheet-actions">
            <button
              type="button"
              className={`big ${dialog.danger ? 'danger-filled' : ''}`}
              onClick={() => {
                const action = dialog.onConfirm;
                onClose();
                action?.();
              }}
            >
              {dialog.confirmLabel || t('confirmItemBtn')}
            </button>
            <button
              type="button"
              className="big secondary"
              onClick={onClose}
            >
              {t('cancelBtn')}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
