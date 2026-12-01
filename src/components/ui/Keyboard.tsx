import type { ComponentProps } from 'react';
import { KeyboardAvoidingView as KeyboardAvoidingViewBase } from 'react-native-keyboard-controller';

export { KeyboardAwareScrollView, KeyboardProvider } from 'react-native-keyboard-controller';
export type { KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';

/**
 * Lifts its content above the keyboard on both platforms, following the keyboard frame by frame.
 * Use it where a composer or sheet is pinned to the bottom (chat, tutor, bottom sheets).
 * For long forms use KeyboardAwareScrollView instead; do not nest the two (they would pad twice).
 */
export function KeyboardAvoidingView(props: ComponentProps<typeof KeyboardAvoidingViewBase>) {
  return <KeyboardAvoidingViewBase behavior="padding" {...props} />;
}
