import { StyleSheet, View } from 'react-native';

import { HouseLine } from '@/components/ui/icons';
import { PillButton, Text } from '@/components/ui';
import { useTheme } from '@/design/theme';

type Props = {
  name: string;
  /** Plain-language status under the name, e.g. "Linked". */
  status: string;
  action: { label: string; onPress: () => void; busy?: boolean; kind?: 'neutral' | 'secondary' | 'destructive' };
};

/**
 * One guardian: icon, name and status on the left, a single action on the right.
 * Everything shares one vertical centre so the button never drifts or overlaps the status.
 */
export function GuardianLinkRow({ name, status, action }: Props) {
  const { c } = useTheme();
  return (
    <View style={styles.row}>
      <View style={styles.icon}>
        <HouseLine size={20} weight="fill" color={c.success} />
      </View>
      <View style={styles.text}>
        <Text variant="body" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="caption" color="textSecondary" numberOfLines={1}>
          {status}
        </Text>
      </View>
      <PillButton
        label={action.label}
        kind={action.kind ?? 'neutral'}
        size="sm"
        disabled={action.busy}
        onPress={action.onPress}
        accessibilityLabel={`${action.label}: ${name}`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingHorizontal: 18, paddingVertical: 10, gap: 12 },
  icon: { width: 24, alignItems: 'center' },
  text: { flex: 1, minWidth: 0, gap: 2 },
});
