import type { Control, FieldValues, Path } from 'react-hook-form';
import { useController } from 'react-hook-form';
import { HelperText } from 'react-native-paper';

import { PasswordTextField } from '@/components/ui/password-text-field';
import { PASSWORD_MISMATCH_MESSAGE } from '@/utils/validation';

interface PasswordConfirmationFieldsProps<T extends FieldValues> {
  control: Control<T>;
  passwordName: Path<T>;
  confirmationName: Path<T>;
  passwordLabel?: string;
  confirmationLabel?: string;
}

/**
 * Mot de passe + confirmation. La concordance est vérifiée à chaque caractère
 * dès que la confirmation est commencée, sans attendre la soumission.
 */
export function PasswordConfirmationFields<T extends FieldValues>({
  control,
  passwordName,
  confirmationName,
  passwordLabel = 'Mot de passe',
  confirmationLabel = 'Confirmer le mot de passe',
}: PasswordConfirmationFieldsProps<T>) {
  const password = useController({ control, name: passwordName });
  const confirmation = useController({ control, name: confirmationName });

  const confirmationValue = String(confirmation.field.value ?? '');
  const isMismatch =
    confirmationValue.length > 0 && confirmationValue !== String(password.field.value ?? '');
  const passwordError = password.fieldState.error?.message;
  const confirmationError = isMismatch ? PASSWORD_MISMATCH_MESSAGE : confirmation.fieldState.error?.message;

  return (
    <>
      <PasswordTextField
        label={passwordLabel}
        autoComplete="new-password"
        value={String(password.field.value ?? '')}
        onBlur={password.field.onBlur}
        onChangeText={password.field.onChange}
        error={Boolean(passwordError)}
      />
      <HelperText type="error" visible={Boolean(passwordError)}>
        {passwordError}
      </HelperText>

      <PasswordTextField
        label={confirmationLabel}
        autoComplete="new-password"
        value={confirmationValue}
        onBlur={confirmation.field.onBlur}
        onChangeText={confirmation.field.onChange}
        error={Boolean(confirmationError)}
      />
      <HelperText type="error" visible={Boolean(confirmationError)}>
        {confirmationError}
      </HelperText>
    </>
  );
}
