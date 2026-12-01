import { useState, type ReactNode } from 'react';
import { RefreshControl, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFloatingBar } from '@/components/ui/FloatingBar';
import { useTheme } from '@/design/theme';
import { useLayout } from '@/hooks/useLayout';
import { KeyboardAwareScrollView } from '@/components/ui/Keyboard';

/** Space the floating tab bar takes at the bottom of a tab screen. */
export function useTabInset(): number {
  return useFloatingBar().inset;
}

type Props = {
  children: ReactNode;
  /** Fixed header above the scroll area (NavBar). */
  header?: ReactNode;
  /** Leaves room for the tab bar. */
  tabs?: boolean;
  /** Content is inside a modal sheet: no top safe-area inset. */
  sheet?: boolean;
  /** Use the wider tablet dashboard column (for 2-column screens like Home, Insights, Learn, Profile). */
  wide?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  scroll?: boolean;
  /** Overlays (sheets, toasts) rendered above the scroll view. */
  overlay?: ReactNode;
  /** Enables pull-to-refresh; the spinner shows until the promise settles. */
  onRefresh?: () => Promise<unknown>;
};

/** Canvas + safe areas + a centered, responsive max-width column. */
export function Screen({
  children,
  header,
  tabs,
  sheet,
  wide = false,
  contentStyle,
  scroll = true,
  overlay,
  onRefresh,
}: Props) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const tabInset = useTabInset();
  const { contentMaxWidth, formMaxWidth, gutter, cardGap } = useLayout();
  const maxWidth = wide ? contentMaxWidth : formMaxWidth;
  const bottom = tabs ? tabInset : Math.max(insets.bottom, 16) + 24;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    if (!onRefresh) return;
    setRefreshing(true);
    onRefresh()
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  const columnStyle = [
    styles.content,
    { paddingHorizontal: gutter, gap: cardGap, maxWidth, paddingBottom: bottom },
    contentStyle,
  ];
  return (
    <View style={[styles.root, { backgroundColor: c.bg, paddingTop: sheet ? 0 : insets.top }]}>
      {header}
      {scroll ? (
        <KeyboardAwareScrollView
          bottomOffset={24}
          style={styles.root}
          contentContainerStyle={columnStyle}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={c.accent} colors={[c.accent]} />
            ) : undefined
          }
        >
          {children}
        </KeyboardAwareScrollView>
      ) : (
        <View style={[styles.root, columnStyle]}>{children}</View>
      )}
      {overlay}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { width: '100%', alignSelf: 'center' },
});
