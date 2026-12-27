'use client';

import * as React from 'react';
import { Input, type InputProps } from '@/components/ui/input';

interface PasswordInputProps extends Omit<InputProps, 'type'> {
  /** Complète le nom du bouton : « Afficher le mot de passe ». */
  subject?: string;
}

/** Champ mot de passe relisible sans le retaper (audit 3.15). Sans vérification
 *  orthographique : un mot de passe affiché ne doit partir chez aucun service. */
export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ subject = 'le mot de passe', id, disabled, ...props }, ref) => {
    const [visible, setVisible] = React.useState(false);
    return (
      <div className="auth-password">
        <Input
          {...props}
          ref={ref}
          id={id}
          disabled={disabled}
          type={visible ? 'text' : 'password'}
          spellCheck={false}
          autoCapitalize="none"
        />
        <button
          type="button"
          className="auth-password__toggle"
          aria-controls={id}
          aria-label={`${visible ? 'Masquer' : 'Afficher'} ${subject}`}
          disabled={disabled}
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? 'Masquer' : 'Afficher'}
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = 'PasswordInput';
