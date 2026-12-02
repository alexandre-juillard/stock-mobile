import type { PropsWithChildren, ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from 'react-native-paper';

import { spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';

interface ScreenShellProps extends PropsWithChildren {
  title: string;
  subtitle?: string;
  /** Contenu défilant et remonté au-dessus du clavier (formulaires). */
  scrollable?: boolean;
  /** Éléments superposés hors défilement (ex. Snackbar), en mode `scrollable`. */
  overlay?: ReactNode;
}

export function ScreenShell({ title, subtitle, scrollable = false, overlay, children }: ScreenShellProps) {
  const styles = useStyles();

  const header = (
    <>
      <Text variant="headlineMedium" style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      {scrollable ? (
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
            {header}
            {children}
          </ScrollView>
          {overlay}
        </KeyboardAvoidingView>
      ) : (
        <View style={[styles.flex, styles.container]}>
          {header}
          {children}
          {overlay}
        </View>
      )}
    </SafeAreaView>
  );
}

const useStyles = makeStyles(({ colors }) => ({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
  title: {
    color: colors.onBackground,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.onSurfaceVariant,
  },
}));