import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from 'react-native-paper';

import { FormTextField } from '@/components/ui/form-text-field';

type PasswordTextFieldProps = Omit<ComponentProps<typeof FormTextField>, 'right' | 'secureTextEntry'>;

/** Champ mot de passe avec bouton « œil » pour afficher/masquer la saisie. */
export function PasswordTextField({ autoComplete = 'password', ...props }: PasswordTextFieldProps) {
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const { t } = useTranslation();

  return (
    <FormTextField
      autoCapitalize="none"
      {...props}
      autoComplete={autoComplete}
      secureTextEntry={!isPasswordVisible}
      right={
        <TextInput.Icon
          icon={isPasswordVisible ? 'eye-off' : 'eye'}
          accessibilityLabel={isPasswordVisible ? t('auth.hidePassword') : t('auth.showPassword')}
          onPress={() => setIsPasswordVisible((currentValue) => !currentValue)}
        />
      }
    />
  );
}