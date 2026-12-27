'use client';

import { useId, useState, type FormEvent } from 'react';
import { Modal } from '@/components/common/Modal';

/** Audit 3.9 : une liste reçoit son nom à la création, au lieu d'un nom par défaut. */
export function NameListDialog({
  open,
  busy,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [missing, setMissing] = useState(false);
  const formId = useId();
  const errorId = `${formId}-error`;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setMissing(true);
      return;
    }
    onSubmit(trimmed);
  }

  return (
    <Modal
      open={open}
      title="Nommer la liste"
      onOpenChange={onOpenChange}
      footer={
        <>
          <button type="button" className="ghost-button" onClick={() => onOpenChange(false)}>Annuler</button>
          <button type="submit" form={formId} className="primary-button" disabled={busy}>
            {busy ? 'Création…' : 'Créer la liste'}
          </button>
        </>
      }
    >
      <form id={formId} className="name-list" onSubmit={submit} noValidate>
        <label className="field-block">
          Nom de la liste
          <input
            className="name-list__input"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setMissing(false);
            }}
            placeholder="Ex. Week-end en famille"
            aria-invalid={missing}
            aria-describedby={missing ? errorId : undefined}
          />
        </label>
        {missing && <p id={errorId} className="form-error" role="alert">Donnez un nom à la liste.</p>}
      </form>
    </Modal>
  );
}
