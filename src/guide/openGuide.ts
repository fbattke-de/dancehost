import { router } from 'expo-router';
import { Platform } from 'react-native';

/** Opens the user guide: a new browser tab on the web, the in-app guide screen on phones. */
export function openGuide(): void {
  if (Platform.OS === 'web') {
    window.open('/guide.html', '_blank', 'noopener');
    return;
  }
  router.push('/guide');
}
