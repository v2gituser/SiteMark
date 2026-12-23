import { useEffect, useRef, useState } from 'react';
import { createTranslator } from '../lib/i18n.js';

export default function PartEditorDialog({ part, lang = 'en', onSave, onClose }) {
  const t = createTranslator(lang);
  const dialogRef = useRef(null);
  const [qty, setQty] = useState('');
  const [model, setModel] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (part) {
      setQty(part.qty ?? '');
      setModel(part.model || '');
      setError('');
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [part]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const num = Number(qty);
    if (!qty || !Number.isInteger(num) || num < 1) {
      setError(t('enterQtyError'));
      return;
    }
    onSave(part.entry_id, num, model.trim() || null);
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="partEditorTitle" onCancel={onClose}>
      <form onSubmit={handleSubmit}>
        <h2 id="partEditorTitle">
          {t('editPartTitle')}
          {part ? ` · ${part.name}` : ''}
        </h2>
        <div className="edit-fields">
          <label>
            {t('quantityLabel')}
            <input
              type="number"
              min="1"
              step="1"
              required
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
          <label>
            {t('optionalModelLabel')}
            <input value={model} onChange={(e) => setModel(e.target.value)} />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button type="submit">{t('saveBtn')}</button>
          <button type="button" className="secondary" onClick={onClose}>
            {t('cancelBtn')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
