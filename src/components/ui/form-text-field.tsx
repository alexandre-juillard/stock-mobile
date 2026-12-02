import { type ComponentProps } from 'react';
import { TextInput } from 'react-native-paper';

import { radius } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';

type FormTextFieldProps = Omit<ComponentProps<typeof TextInput>, 'label' | 'mode'> & {
  label: string;
};

/**
 * Champ de formulaire au label flottant (le libellé sert de placeholder puis
 * remonte avec une animation au focus), identique aux champs de l'écran Profil.
 */
export function FormTextField({ label, style, ...textInputProps }: FormTextFieldProps) {
  const styles = useStyles();

  return (
    <TextInput
      mode="outlined"
      label={label}
      accessibilityLabel={label}
      outlineStyle={styles.outline}
      style={[styles.input, style]}
      {...textInputProps}
    />
  );
}

const useStyles = makeStyles(({ colors }) => ({
  input: {
    backgroundColor: colors.background,
  },
  outline: {
    borderRadius: radius.input,
  },
}));