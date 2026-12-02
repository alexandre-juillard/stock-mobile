import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { IconButton, TextInput } from 'react-native-paper';

import { formatDate } from '@/utils/format';

interface DateFieldProps {
  label: string;
  /** Date au format ISO AAAA-MM-JJ, ou chaîne vide. */
  value: string;
  onChange: (value: string) => void;
  error?: boolean;
  minimumDate?: Date;
}

function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function fromIsoDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : new Date();
}

/** Champ de date en lecture seule : ouvre le calendrier natif au toucher, effaçable. */
export function DateField({ label, value, onChange, error, minimumDate }: DateFieldProps) {
  const { t } = useTranslation();
  const [isPickerVisible, setIsPickerVisible] = useState(false);

  const handlePickerChange = (event: DateTimePickerEvent, selectedDate?: Date) => {
    setIsPickerVisible(Platform.OS === 'ios');
    if (event.type === 'set' && selectedDate) {
      onChange(toIsoDate(selectedDate));
    }
  };

  return (
    <View>
      <View style={styles.row}>
        <Pressable
          style={styles.field}
          onPress={() => setIsPickerVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={label}>
          <View pointerEvents="none">
            <TextInput
              mode="outlined"
              label={label}
              value={value ? (formatDate(value) ?? value) : ''}
              editable={false}
              error={error}
              right={<TextInput.Icon icon="calendar" />}
            />
          </View>
        </Pressable>
        {value ? (
          <IconButton icon="close" accessibilityLabel={t('common.clear')} onPress={() => onChange('')} />
        ) : null}
      </View>
      {isPickerVisible ? (
        <DateTimePicker
          value={value ? fromIsoDate(value) : new Date()}
          mode="date"
          display="default"
          minimumDate={minimumDate}
          onChange={handlePickerChange}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  field: {
    flex: 1,
  },
});
