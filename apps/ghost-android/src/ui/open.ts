import { Linking } from 'react-native';

/** Opens an https link in the browser; false when nothing could open it. */
export async function openUrl(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
