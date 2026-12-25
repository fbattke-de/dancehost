/** Stand-ins for the native modules, for the tests in this folder (see run.mjs). */
type Fn = (...a: any[]) => any;

export const device = {
  os: 'android' as 'android' | 'ios' | 'web',
  store: new Map<string, string>(),
  secrets: new Map<string, string>(),
  /** Storage keys whose next reads fail (key: how many times). */
  failReads: new Map<string, number>(),
  awake: false,
  service: false,
  appState: new Set<(s: string) => void>(),
  /** The Spotify app on the phone (null: not installed, so playback goes through the Web API). */
  remote: null as null | Record<string, Fn>,
};
export function resetDevice() {
  Object.assign(device, { os: 'android', awake: false, service: false, remote: null });
  device.store.clear();
  device.secrets.clear();
  device.failReads.clear();
  device.appState.clear();
}

export const Platform = {
  get OS() {
    return device.os;
  },
  Version: 36,
};
export const AppState = {
  addEventListener: (_: string, fn: (s: string) => void) => {
    device.appState.add(fn);
    return { remove: () => device.appState.delete(fn) };
  },
};
// Screen elements: plain tags in the test tree, with the props the app gave them.
export const View = 'View';
export const Text = 'Text';
export const TextInput = 'TextInput';
export const Pressable = 'Pressable';
export const ActivityIndicator = 'ActivityIndicator';
export const Image = 'Image';
export const ScrollView = 'ScrollView';
export const Modal = 'Modal';
export const Switch = 'Switch';
export const StyleSheet = { create: <T>(s: T) => s, hairlineWidth: 1 };
export const Linking = { openURL: async () => undefined };
export const Alert = { alert: () => undefined };
export const PermissionsAndroid = { request: async () => 'granted' };

export const activateKeepAwakeAsync = async () => void (device.awake = true);
export const deactivateKeepAwake = async () => void (device.awake = false);

export const getItemAsync = async (k: string) => device.secrets.get(k) ?? null;
export const setItemAsync = async (k: string, v: string) => void device.secrets.set(k, v);
export const deleteItemAsync = async (k: string) => void device.secrets.delete(k);

export class AuthRequest {}
export const ResponseType = { Code: 'code' };
export const maybeCompleteAuthSession = () => undefined;

/** The module's functions, looked up when called: a test can put another Spotify app in place. */
export const requireOptionalNativeModule = () =>
  new Proxy(
    {},
    {
      get: (_, name: string) => device.remote?.[name] ?? (() => (name.startsWith('is') ? false : undefined)),
    },
  );

export default {
  // Storage
  getItem: async (k: string) => {
    const n = device.failReads.get(k) ?? 0;
    if (n > 0) {
      device.failReads.set(k, n - 1);
      throw new Error('read failed');
    }
    return device.store.get(k) ?? null;
  },
  setItem: async (k: string, v: string) => void device.store.set(k, v),
  removeItem: async (k: string) => void device.store.delete(k),
  // Background service
  isRunning: () => device.service,
  start: async () => void (device.service = true),
  stop: async () => void (device.service = false),
  updateNotification: async () => undefined,
};
